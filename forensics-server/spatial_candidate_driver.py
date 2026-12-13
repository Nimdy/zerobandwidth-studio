"""Runner-owned candidate lifecycle. No queue, claim, scope or watchdog loop.

The immutable installed bundle is verified first. Exact bytes are copied to one
private per-attempt tree so the qualified child ROOT constraints remain intact.
Runner owns the generator, both direct children, one GPU scope and settlement.
"""
import copy
import errno
import hashlib
import json
import os
import pathlib
import signal
import stat
import subprocess
import time
import types

from protocol import Refusal, canonical, digest
from spatial_candidate_bundle import PinnedBundle, ROOT
from spatial_candidate_events import events
from spatial_candidate_broker import CandidateBroker
from spatial_candidate_mount import verify_mqueue_overlay
from spatial_candidate_trace import reconcile_trace_stream, REQUIRED_SYSCALLS
from spatial_candidate_evidence import build_qualification_index, evidence_classification, runtime_classification
from index_canonical import INDEX_CANONICAL_VERSION, canonical_index_bytes, canonical_index_sha256
from spatial_candidate_scene import PURPOSE as SCENE_PURPOSE, build_workload, generated_grants, validate_result as validate_scene_result, file_record as scene_file_record, verify_limits

SCHEMA='forensic-candidate-runtime-execution/v3'
PROBE_PURPOSES=('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1')
LEARNED_WORKLOAD_SCHEMA='forensic-learned-geometry-workload/v1'

def learned_workload(workload):
    """The DA3-BASE learned-geometry workload, read from the workload itself (never a separate flag)."""
    return (workload or {}).get('schema')==LEARNED_WORKLOAD_SCHEMA

def require_learned_runtime(proof,tool):
    """A passing DA3-BASE proof names exactly the pinned provider, weights, Torch runtime and GB10, after synchronization."""
    runtime=proof.get('runtime',{});identity=tool['da3Identity']
    require(runtime.get('name')=='da3-base' and runtime.get('version')==identity['weightsRevision']
            and runtime.get('sourceCommit')==identity['sourceCommit'] and runtime.get('weightsSha256')==identity['modelSha256']
            and runtime.get('torchVersion')==tool['torchVersion'] and runtime.get('torchCudaVersion')==tool['cudaVersion']
            and runtime.get('gpuName')=='NVIDIA GB10' and runtime.get('gpuCapability')==[12,1]
            and proof.get('cuda')=={'synchronized':True}, 'Scene runtime identity differs from the pinned DA3-BASE capsule')

def diagnostic_projection(value):
    # Diagnostic nanosecond identities exceed interoperable JSON integer bounds.
    # Preserve exact decimal value; never change the global receipt codec.
    if type(value) is int and abs(value)>9007199254740991:return str(value)
    if isinstance(value,dict):return {key:diagnostic_projection(item) for key,item in value.items()}
    if isinstance(value,(list,tuple)):return [diagnostic_projection(item) for item in value]
    return value

MAX_TREE_ENTRIES=128
MAX_TREE_BYTES=256*1024*1024
RETAINED_LEAF_BYTES=16*1024*1024
# The governed reconstruction runs up to 3 h; its traced CUDA syscalls and logs scale with time.
# Only that one action gets the larger retained leaf; every other action keeps 16 MiB.
RECONSTRUCTION_LEAF_BYTES=64*1024*1024


def leaf_limit(workload):
    return RECONSTRUCTION_LEAF_BYTES if (workload or {}).get('action')=='gaussian-reconstruction' else RETAINED_LEAF_BYTES


def journal_limit(timeout_seconds):
    """One bounded row per 0.25 s sample for the whole hard timeout; 4 MiB stays the floor (≤1800 s actions)."""
    return max(4*1024*1024,(int(timeout_seconds/.25)+16)*512)


def require(value,message):
    if not value:raise Refusal('candidate-runtime-refused',message)


class DirectChild:
    """One wait4 owner shared with the existing Runner, never Popen.poll()."""
    def __init__(self,process,role):
        self.process=process;self.pid=process.pid;self.role=role
        self.returncode=None;self.raw_status=None;self.usage=None;self.exit=None
    def poll(self):
        if self.returncode is None:
            pid,status,usage=os.wait4(self.pid,os.WNOHANG)
            if pid:
                require(pid==self.pid,'wait4 returned another direct child')
                self.raw_status=status;self.usage=usage;self.returncode=os.waitstatus_to_exitcode(status)
                self.process.returncode=self.returncode
                self.exit={'observedAt':time.time(),'rawWaitStatus':status,'returnCode':self.returncode,'exitCode':self.returncode if self.returncode>=0 else None,'signal':-self.returncode if self.returncode<0 else None}
        return self.returncode
    def wait(self,timeout=None):
        deadline=time.monotonic()+(5 if timeout is None else timeout)
        while self.poll() is None:
            if time.monotonic()>=deadline:raise subprocess.TimeoutExpired(self.process.args,timeout)
            time.sleep(.01)
        return self.returncode
    def kill(self):
        # The caller only uses this fallback before pidfd acquisition, while its
        # own Popen child remains unreaped. No arbitrary PID signal is exposed.
        if self.returncode is None:
            try:os.kill(self.pid,signal.SIGKILL)
            except ProcessLookupError:pass


class CandidateSession:
    def __init__(self,runner,spec,tool,controls,output,workload=None):
        self.runner=runner;self.spec=copy.deepcopy(spec);self.tool=copy.deepcopy(tool)
        self.controls=copy.deepcopy(controls);self.output=pathlib.Path(output) if output is not None else None
        self.workload=copy.deepcopy(workload)
        purpose=SCENE_PURPOSE if workload is not None else tool.get('probePurpose')
        self.label='attempt';self.scope_unit=spec['gpuScope']['controlGroup'].rsplit('/',1)[-1]
        self.deadline=runner.started+runner.request['resources']['timeoutSeconds']
        self.initial_affinity=sorted(os.sched_getaffinity(0));self.affinity=None
        self.processes={};self.participant_processes={};self.phase='preflight';self.generator=None;self.pending=None;self.complete=False
        self.bundle=None;self.root=None;self.root_owner=None
        self.report={'schema':SCHEMA,'purpose':purpose,'startedAt':time.time(),'parentHostPid':os.getpid(),'events':[],'mapWrites':[],'samples':[],'pass':False,'analyzerExecuted':False,'scopeOwner':'Runner','qualification':({'diagnosticExecution':False,'scientificQualification':False} if purpose in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else {'workloadExecution':False,'scientificQualification':False} if workload is not None else {'gsplatExecution':False,'spatialTraining':False,'heldOutEvaluation':False} if tool.get('probePurpose')=='gsplat-bootstrap/v1' else {'spatialTraining':False,'gsplat':False,'heldOutEvaluation':False})}
        if workload is not None:
            self.report['workload']=copy.deepcopy(workload)
            self.report['workloadInputs']=copy.deepcopy(runner.request['inputs'])
            self.report['workloadSpecSha256']=runner.request['specSha256']
        self.resource_journal=None;self.resource_records=0
        try:
            require(workload is not None or tool.get('probePurpose') in PROBE_PURPOSES,'capsule does not select limited probe')
            self.bundle=PinnedBundle(tool['candidateRuntime'])
            # Load/compile from verified bytes before introducing mutable runtime
            # entries. No candidate source directory fingerprint is relaxed.
            self.proc=self.bundle.load('proc_cpu')
            for name in ('private_evidence','final_image','trace_attach','broker_session','broker_candidate','broker_controls','final_filter_witness','cuda_workload'):
                self.bundle.load(name)
            private=self.bundle.load('private_evidence')
            require(getattr(runner,'candidate_state_root',None) is not None,'trusted service runtime root is missing')
            parent=private.PrivateDirectory.open_existing(runner.candidate_state_root)
            try:self.root_owner=parent.create_directory('candidate-'+runner.request['attemptId'])
            finally:parent.close()
            self.root=self.root_owner.path
            for name,data in sorted(self.bundle.bytes.items()):
                fd=self.root_owner.create_file(name,access=os.O_WRONLY)
                try:self._write(fd,data)
                finally:os.close(fd)
            self.bundle.verify()
            self.all_source_hashes={name:row['sha256'] for name,row in self.bundle.records.items()}
            analyzer=self.bundle.load('analyzer_cpu')
            names=(*analyzer.SOURCE_NAMES,'cuda_workload.py','candidate_entry.py')
            self.source_hashes={name:self.all_source_hashes[name] for name in names}
            require(len(self.source_hashes)<=24,'listener source closure exceeds qualified bound')
            # Pure verifier globals are relocated to the exact copied source
            # tree. Their code bytes remain the already verified installed bytes.
            for name,module in self.bundle.modules.items():
                module.__file__=str(self.root/(name+'.py'))
                for attr in ('ROOT','HERE'):
                    if isinstance(getattr(module,attr,None),pathlib.Path) and getattr(module,attr)==self.bundle.root:setattr(module,attr,self.root)
            self.proc.ROOT=self.root
            globals_=dict(self.proc.__dict__)
            globals_['__builtins__']=self.proc.__dict__['__builtins__']
            self.generator=types.FunctionType(events.__code__,globals_,'events')(self)
            self.report['sourceBundle']={'schema':self.bundle.record['schema'],'sha256':digest(self.bundle.record),'installedRoot':str(self.bundle.root),'runtimeRoot':str(self.root),'sources':copy.deepcopy(self.bundle.record['sources'])}
        except BaseException as primary:
            try:self.close_sources()
            except BaseException as cleanup:primary.candidateCleanupError=str(cleanup)
            raise
    @staticmethod
    def _write(fd,raw):
        offset=0
        while offset<len(raw):
            count=os.write(fd,raw[offset:]);require(count>0,'short trusted write');offset+=count
        os.fsync(fd)
    def spawn(self,role,args,**kwargs):
        require(role in ('bootstrap','helper') and role not in self.processes,'duplicate candidate participant')
        # The fixed runtime root is also the qualified cwd; no global service
        # chdir is used. Each direct child remains this controller's child.
        if self.workload is not None and role=='bootstrap':
            args=[*args,'--scene-limits',self.workload['action'],str(self.spec['cpuSeconds']),str(self.spec['fileBytes'])]
        elif self.report['purpose'] in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') and role=='bootstrap':
            args=[*args,'--scene-limits',self.report['purpose'].split('/')[0],str(self.spec['cpuSeconds']),str(self.spec['fileBytes'])]
        child=DirectChild(subprocess.Popen(args,cwd=self.root,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','PYTHONDONTWRITEBYTECODE':'1'},**kwargs),role)
        self.processes[role]=child
        from runtime import process_identity
        observed=process_identity(child.pid)
        if observed is None:
            # Popen ownership exists even if /proc identity capture failed. Keep
            # one wait4 owner and settle this gated direct child before refusing.
            failure=Refusal('candidate-runtime-refused','direct candidate identity unavailable')
            try:child.kill();child.wait(timeout=3)
            except BaseException as exc:
                self.report.setdefault('directSpawnCleanupErrors',[]).append({'role':role,'pid':child.pid,'type':type(exc).__name__,'message':str(exc)})
                raise Refusal('gpu-settlement-unresolved','unidentified direct child was not reaped') from failure
            raise failure
        self.participant_processes[role]=observed
        if role=='bootstrap':
            self.runner.checkpoint(observed)
            self.runner.gpu_scope={'schema':'forensic-gpu-scope/v1','attemptId':self.runner.request['attemptId'],'unit':self.scope_unit,'process':observed,'phase':'scope-intent'}
        self.persist_participants()
        return child
    def persist_participants(self):
        if self.runner.gpu_scope:
            self.runner.gpu_scope['participantProcesses']=[{'role':role,'process':self.participant_processes[role]} for role in ('bootstrap','helper','init','mounter','analyzer') if role in self.participant_processes]
            self.runner.scope_checkpoint(self.runner.gpu_scope)
    def record_identity(self,role,observed):
        from runtime import process_identity
        actual=process_identity(observed['hostPid'])
        require(actual is not None and actual['startTicks']==observed['startTicks'],'candidate identity vanished before durable gate')
        require(role not in self.participant_processes or self.participant_processes[role]==actual,'candidate role identity changed')
        self.participant_processes[role]=actual;self.persist_participants()
    def start_broker(self,*args,**kwargs):return CandidateBroker.receive_and_start(*args,**kwargs)
    def payload_configuration(self):
        require(self.affinity is not None,'CPU allocation missing before analyzer configuration')
        # Runtime descriptor is bound by one immutable file record in the small
        # final-image config, rather than trusting unbounded inline JSON there.
        safe_capsule={key:self.tool[key] for key in ('torchVersion','cudaVersion','runtimeCacheDirectory','runtimeEntropy')}
        if self.workload is None:safe_capsule['probePurpose']=self.tool['probePurpose']
        if learned_workload(self.workload):
            # The DA3-BASE capsule's identity and weight records; no gsplat key exists in this lane.
            safe_capsule.update({key:copy.deepcopy(self.tool[key]) for key in ('da3Identity','weights')})
        elif self.workload is not None or self.tool['probePurpose'] in ('gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
            safe_capsule.update({key:self.tool[key] for key in ('prebuiltExtension','referenceProbe','gsplatIdentity')})
        purpose=self.report['purpose']
        if purpose=='spatial-d1-oracle/v1':safe_capsule['d1']=copy.deepcopy(self.tool['d1'])
        if purpose=='spatial-d1b-oracle/v1':safe_capsule['d1b']=copy.deepcopy(self.tool['d1b'])
        if self.tool.get('probePurpose') in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
            safe_capsule.update(probePurpose=self.tool['probePurpose'],d1c=copy.deepcopy(self.tool['d1c']),readFiles=copy.deepcopy(self.tool['readFiles']))
        data=({'purpose':purpose,'capsule':safe_capsule,'spec':self.spec,'workload':self.workload} if self.workload is not None else {'purpose':purpose,'capsule':safe_capsule,'controls':self.controls,'spec':self.spec,'probeModule':self.tool['probeScript'],'helperModule':self.tool['denialProbeHelpers']})
        raw=canonical(data).encode();require(len(raw)<=16*1024*1024,'runtime descriptor exceeds bounded source input')
        case=self.bundle.load('private_evidence').PrivateDirectory.open_existing(self.root/self.label)
        try:
            fd=case.create_file('gpu-runtime.json',access=os.O_WRONLY)
            try:self._write(fd,raw)
            finally:os.close(fd)
        finally:case.close()
        return {'schema':'forensic-candidate-spatial/v1' if self.workload is not None else 'forensic-candidate-cuda/v1','purpose':purpose,'affinity':list(self.affinity),'runtime':{'path':str(self.root/self.label/'gpu-runtime.json'),'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}}

    def outcome_stage(self):
        return 'analyzer-spatial-result' if self.workload is not None else 'analyzer-cuda-result'

    def verify_scene_limits(self, role, event, pid):
        d1=self.report['purpose'] in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1')
        if self.workload is None and not d1:return
        action=self.report['purpose'].split('/')[0] if d1 else self.workload['action']
        if role=='bootstrap':
            require(event.get('executionLimits')=={'action':action,'cpuSeconds':self.spec['cpuSeconds'],'fileBytes':self.spec['fileBytes']},'Bootstrap scene limits differ from original invocation')
        self.report.setdefault('d1cLimits' if self.report['purpose']=='spatial-d1c-gate/v1' else 'd1bLimits' if self.report['purpose']=='spatial-d1b-oracle/v1' else 'd1Limits' if d1 else 'sceneLimits',{})[role]=verify_limits(self.spec,pid,event.get('rlimits'))

    def observe_resources(self, value):
        if self.workload is None:return
        if self.resource_journal is None:
            self.resource_journal=self.runner.allocate('candidate-resources.jsonl')
            self.runner.output_roles[self.resource_journal.name]='analysis-report'
        self.check_storage()
        row={'schema':'forensic-spatial-resource-observation/v1','at':value.get('lastObservedAt'),
             **{k:value.get(k) for k in ('memoryCurrentBytes','kernelMemoryPeakBytes','pidsCurrent','kernelPidsPeak','hostAvailableBytes')},
             'candidateScratchBytes':self.report['scratchObserved']['candidateBytes'],
             'ordinaryScratchBytes':self.report['scratchObserved']['ordinaryBytes'],
             'gpuUtilization':None,'gpuUtilizationReason':'Not measured; Torch allocator observations are retained separately'}
        raw=(canonical(row)+'\n').encode()
        require(self.resource_records<int(self.runner.request['resources']['timeoutSeconds']/.25)+16,
                'Resource observation count exceeds existing execution duration')
        fd=os.open(self.resource_journal,os.O_WRONLY|os.O_APPEND|os.O_NOFOLLOW|os.O_CLOEXEC)
        try:
            st=os.fstat(fd);require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_size+len(raw)<=journal_limit(self.runner.request["resources"]["timeoutSeconds"]),'Resource journal bound exceeded')
            self._write(fd,raw)
        finally:os.close(fd)
        self.resource_records+=1
    def tick(self,response=None):
        require(not self.complete,'candidate generator already settled')
        self.check_storage()
        try:self.pending=self.generator.send(response)
        except StopIteration as end:
            require(end.value is self.report,'candidate report authority differs')
            self.pending=None;self.complete=True
        return self.pending
    def cancel(self,reason):
        if self.complete or self.generator is None:return
        try:
            yielded=self.generator.throw(reason)
            # Cleanup has no yield/admission. Unexpected suspension is unsafe.
            raise Refusal('candidate-settlement-unresolved','candidate cleanup unexpectedly yielded '+str(yielded))
        except StopIteration:self.complete=True;self.pending=None
    def scope_ready(self,scope):
        from spatial_gpu_runtime import resolve_effective_cpu_allocation, manager_properties
        from runtime import process_identity
        allocations={}
        for role,child in self.processes.items():
            identity=process_identity(child.pid)
            require(identity is not None,'scope participant vanished')
            proof=resolve_effective_cpu_allocation(scope['controlGroup'],2,pid=child.pid)
            require(proof['status']=='resolved','candidate CPU allocation unavailable')
            selected=proof['selectedCpus']
            require(set(selected)<=os.sched_getaffinity(child.pid),'candidate affinity would widen')
            os.sched_setaffinity(child.pid,selected)
            applied=sorted(os.sched_getaffinity(child.pid));proof.update(appliedCpus=applied,appliedCount=len(applied))
            require(process_identity(child.pid)==identity and applied==selected and len(applied)==2,'candidate CPU affinity readback changed')
            allocations[role]=proof
        require(allocations['bootstrap']['appliedCpus']==allocations['helper']['appliedCpus'],'candidate participants have different allocations')
        self.affinity=allocations['bootstrap']['appliedCpus'];self.report['cpuAllocations']=allocations
        self.report['scopeIdentity']={k:scope[k] for k in ('attemptId','unit','controlGroup','invocationId','kernel')}
        return manager_properties(scope['unit']),allocations['bootstrap']
    def mqueue_operation(self,report,event,cred,role,*,completed):
        saved=report['mounterIdentity'];current=self.proc.identity(saved['hostPid'],'child-exists')
        require(role=='helper' and cred=={'hostPid':saved['hostPid'],'uid':1000,'gid':1000} and current==saved,'mqueue operation sender lost authority')
        if completed:
            require(report.get('mqueueOperation') and not report.get('mqueueOperationCompleted') and event.get('success') is True,'unexpected mqueue operation completion')
            report['mqueueOperationCompleted']=event
        else:
            require(not report.get('mqueueOperation') and (event.get('source'),event.get('target'),event.get('filesystem'),event.get('flags'),event.get('data'))==('mqueue','/dev/mqueue','mqueue',14,None),'mqueue operation differs from qualified tuple')
            report['mqueueOperation']=event
    def mqueue_witness(self,report,proof,current,*,identity_role):
        require(isinstance(proof,dict) and set(proof)=={'mountinfoBefore','mountinfoAfter','namespaces','pid'} and proof['pid']==current['NSpid'][-1] and proof['namespaces']=={k:current['namespaces'][k] for k in self.bundle.load('trusted_helper').ORDER},'mqueue witness identity differs')
        host_raw=pathlib.Path('/proc/'+str(current['hostPid'])+'/mountinfo').read_text()
        baseline=report['procOverlay']['hostRaw']
        result=verify_mqueue_overlay(self.proc,report['initMountViewBeforeProc'],baseline,host_raw,proof['mountinfoBefore'],proof['mountinfoAfter'])
        report['mqueueOverlay']={'proof':proof,'verified':result,'hostRaw':host_raw}
    def pid1_mqueue_witness(self,report,host_raw,child_raw):
        mq=report['mqueueOverlay'];baseline=report['procOverlay']['hostRaw']
        result=verify_mqueue_overlay(self.proc,report['initMountViewBeforeProc'],baseline,host_raw,mq['proof']['mountinfoBefore'],child_raw)
        require(result['newMount']==mq['verified']['newMount'],'PID1 sees another private mqueue mount')
        report['pid1MqueueOverlay']=result
        new_id=result['newMount']['mountId']
        def strip(raw):return '\n'.join(line for line in raw.splitlines() if int(line.split()[0])!=new_id)+'\n'
        return self.proc.verify_proc_overlay(report['initMountViewBeforeProc'],strip(host_raw),strip(child_raw))
    def check_storage(self):
        if self.root is None:return 0
        total=0;entries=0
        for directory,dirs,files in os.walk(self.root,followlinks=False):
            for name in (*dirs,*files):
                path=pathlib.Path(directory)/name;info=os.stat(path,follow_symlinks=False);entries+=1
                require(entries<=MAX_TREE_ENTRIES and (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)),'candidate scratch contains an unexpected entry')
                if stat.S_ISREG(info.st_mode):
                    require(info.st_nlink==1 and info.st_size<=leaf_limit(getattr(self,'workload',None)),'candidate scratch leaf exceeds retained bound')
                    total+=info.st_size
        ordinary=sum(p.stat().st_size for p in self.runner.directory.iterdir())
        require(total+ordinary<=self.runner.request['resources']['scratchBytes'],'candidate copy/logs exceeded original scratch budget')
        self.report['scratchObserved']={'candidateBytes':total,'ordinaryBytes':ordinary,'limitBytes':self.runner.request['resources']['scratchBytes'],'entries':entries}
        return total
    def _retain_outputs(self):
        self.check_storage()
        # Runtime input descriptor and copied source bytes remain identity-bound
        # in the report; only diagnostic reports/logs become ordinary outputs.
        work=self.root/self.label
        names=('bootstrap.stdout','bootstrap.stderr','helper.stdout','helper.stderr','connect-syscalls.strace','trace.stdout','trace.stderr','stdio-origin.json','analyzer-config.json')
        retained=[]
        for name in names:
            path=work/name
            if not path.exists():continue
            destination=self.runner.allocate('candidate-'+name)
            infd=None;outfd=None;primary=None;close_errors=[]
            try:
                infd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
                outfd=os.open(destination,os.O_WRONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
                before=os.fstat(infd);require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=leaf_limit(getattr(self,'workload',None)),'candidate output is not bounded regular file')
                sha=hashlib.sha256();size=0
                while True:
                    raw=os.read(infd,65536)
                    if not raw:break
                    size+=len(raw);require(size<=before.st_size,'candidate output grew during retention');sha.update(raw);self._write(outfd,raw)
                after=os.fstat(infd)
                require((before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)==(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns) and size==before.st_size,'candidate output changed during retention')
                retained.append({'source':name,'basename':destination.name,'sha256':sha.hexdigest(),'byteLength':size})
                self.check_storage()
            except BaseException as exc:
                primary=exc;raise
            finally:
                for owned in (infd,outfd):
                    if owned is not None:
                        try:os.close(owned)
                        except BaseException as exc:close_errors.append({'fd':owned,'type':type(exc).__name__,'message':str(exc)})
                if close_errors:
                    self.report.setdefault('retentionCloseErrors',[]).extend(close_errors)
                    if primary is None:raise Refusal('candidate-output-close-failed',canonical(close_errors))
        self.report['retainedOutputs']=retained
        self.check_storage()
        return retained
    def _save_evidence(self,name,value):
        raw=canonical(diagnostic_projection(value)).encode()
        require(len(raw)<=4*1024*1024,'candidate JSON evidence exceeds 4 MiB')
        target=self.runner.allocate(name)
        fd=os.open(target,os.O_WRONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
        try:
            info=os.fstat(fd)
            require(stat.S_ISREG(info.st_mode) and info.st_nlink==1 and info.st_size==0,'evidence slot is not empty regular file')
            self._write(fd,raw)
        finally:os.close(fd)
        self.check_storage();self.runner.output_roles[target.name]='analysis-report'
        return {'basename':target.name,'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
    def _probe_evidence(self):
        path=getattr(self,'output',None)
        if path is None or not path.exists():return {},None
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
        try:
            before=os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size<=1024*1024,'probe proof is not bounded regular file')
            chunks=[];size=0;sha=hashlib.sha256()
            while True:
                chunk=os.read(fd,65536)
                if not chunk:break
                size+=len(chunk);require(size<=before.st_size,'probe proof grew');sha.update(chunk);chunks.append(chunk)
            require(size==before.st_size and self._stable_file(before,os.fstat(fd)),'probe proof changed during evidence read')
            require(self._stable_file(before,os.stat(path,follow_symlinks=False)),'probe proof pathname changed')
            if size==0:return {},None
            return json.loads(b''.join(chunks)),{'basename':path.name,'sha256':sha.hexdigest(),'byteLength':size}
        finally:os.close(fd)
    @staticmethod
    def _stable_file(a,b):
        fields=('st_dev','st_ino','st_mode','st_nlink','st_size','st_mtime_ns','st_ctime_ns')
        return all(getattr(a,k)==getattr(b,k) for k in fields)

    def _scene_evidence(self):
        rows=[r for r in self.report.get('analyzerStdoutRecords',[]) if r.get('stage')=='analyzer-spatial-result']
        if not rows:rows=self.report.get('analyzerOutcomes',[])
        require(len(rows)<=1,'Scene emitted multiple outcome records')
        proof=copy.deepcopy(rows[0]) if rows else {}
        source=None
        if proof:
            source=self._save_evidence('spatial-workload-proof.json',proof)
            self.report['workloadProofArtifact']=source
        path=pathlib.Path(self.workload['telemetry']['path'])
        if path.exists():
            record=scene_file_record(path,self.spec['fileBytes'])
            self.report['telemetryArtifact']={'basename':path.name,'sha256':record['sha256'],'byteLength':record['byteLength']}
            self.runner.output_roles[path.name]='analysis-report'
        if self.resource_journal is not None:
            record=scene_file_record(self.resource_journal,journal_limit(self.runner.request["resources"]["timeoutSeconds"]))
            self.report['resourceArtifact']={'basename':self.resource_journal.name,'sha256':record['sha256'],'byteLength':record['byteLength']}
            self.report['resourceObservationCount']=self.resource_records
        if proof:
            validate_scene_result(proof,self.workload,self.runner.directory,self.spec['fileBytes'])
            if proof.get('pass') is True and learned_workload(self.workload):
                require_learned_runtime(proof,self.tool)
                self.report['qualification']['workloadExecution']=True
            elif proof.get('pass') is True:
                runtime=proof.get('runtime',{});gsplat=self.tool['gsplatIdentity']
                require(runtime.get('name')=='gsplat' and runtime.get('version')==gsplat['version']
                        and runtime.get('sourceCommit')==gsplat['sourceCommit']
                        and runtime.get('implementationSha256')==self.tool['prebuiltExtension']['sha256']
                        and runtime.get('torchVersion')==self.tool['torchVersion'] and runtime.get('torchCudaVersion')==self.tool['cudaVersion']
                        and runtime.get('gpuName')=='NVIDIA GB10' and runtime.get('gpuCapability')==[12,1]
                        and proof.get('cuda')=={'synchronized':True}, 'Scene runtime identity differs from pinned environment')
                self.report['qualification']['workloadExecution']=True
        return proof,source
    def evidence_summary(self,descriptor=None):
        index=self.report.get('qualificationEventIndex')
        return {'schema':SCHEMA,'purpose':self.report['purpose'],
            'reportSha256':descriptor['sha256'] if descriptor else None,'reportBasename':'candidate-runtime.json',
            'sourceBundleSha256':self.report['sourceBundle']['sha256'],
            'analyzerWait':copy.deepcopy(self.report.get('analyzerWait')),'pass':self.report.get('pass') is True,
            'broaderQualification':False,'evidenceClassification':copy.deepcopy(self.report['evidenceClassification']),
            'qualificationIndexCanonicalization':INDEX_CANONICAL_VERSION,
            'qualificationIndexSha256':canonical_index_sha256(diagnostic_projection(index)) if index is not None else None}
    def retain(self):
        runtime_succeeded=self.report.get('runtimeSucceeded',self.report.get('pass') is True)
        self.report['runtimeSucceeded']=runtime_succeeded;self.report['pass']=False
        parser_error=None;archive_error=self.report.get('archivePreparationError')
        try:
            retained=self._retain_outputs()
            tracer=self.report.get('lateTrace',{})
            owner_status={'schema':'forensic-cuda-owner-status/v1',
                'runtimeSucceeded':runtime_succeeded,
                'analyzerHostPid':self.report.get('analyzerIdentity',{}).get('hostPid'),
                'analyzerWait':copy.deepcopy(self.report.get('analyzerWait')),
                'tracer':{k:copy.deepcopy(tracer.get(k)) for k in ('targetPid','tracerPid','returnCode','tracerReaped','logsSealed','retainedCleanupAuthority')},
                'scopeSettlement':copy.deepcopy(self.report.get('runnerSettlement')),
                'guardianFinalClassification':copy.deepcopy(self.report.get('guardianFinalClassification')),
                'namespaces':copy.deepcopy(self.report.get('analyzerIdentity',{}).get('namespaces')),
                'finalFilterWitnesses':copy.deepcopy(self.report.get('brokerSession',{}).get('finalFilterWitnesses'))}
            status_source=self._save_evidence('candidate-terminal-status.json',owner_status)
            self.report['terminalStatusArtifact']=status_source
            retained.append({'source':'owner-terminal-status',**status_source})
            binding=None;binding_source=None
            if self.report['purpose']==SCENE_PURPOSE:
                binding={'schema':'forensic-spatial-workload-binding/v1','specSha256':self.report['workloadSpecSha256'],
                         'inputs':self.report['workloadInputs'],'workload':self.workload,
                         'limits':{key:copy.deepcopy(self.spec[key]) for key in ('cpuSeconds','fileBytes','threads','gpuProfile')},
                         'grants':generated_grants(self.workload,self.spec)}
                binding_source=self._save_evidence('spatial-workload-binding.json',binding)
                self.report['workloadBindingArtifact']=binding_source
            try:
                if self.report['purpose']==SCENE_PURPOSE:
                    probe,probe_source=self._scene_evidence()
                elif self.report['purpose'] in ('gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
                    # Retain the observed tiny execution fact even if subsequent
                    # trace interpretation fails; attempt success still requires C.
                    probe,probe_source=self._probe_evidence()
                    if probe.get('success') is True:
                        if self.report['purpose'] in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
                            if self.report['purpose']=='spatial-d1c-gate/v1':from spatial_d1c_probe import validate
                            elif self.report['purpose']=='spatial-d1b-oracle/v1':from spatial_d1b_probe import validate
                            else:from spatial_d1_probe import validate
                            validate(probe,self.tool)
                            self.report['qualification']['diagnosticExecution']=True
                        else:
                            from spatial_gsplat_probe import validate
                            validate(probe,self.tool)
                            self.report['qualification']['gsplatExecution']=True
                self.reconcile_cuda_trace(retained)
                if self.report['purpose'] not in ('gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1',SCENE_PURPOSE):
                    probe,probe_source=self._probe_evidence()
                self.report['qualificationEventIndex']=build_qualification_index(probe,probe_source,owner_status,status_source,self.report.get('cudaTrace'),purpose=self.report['purpose'],workload=binding,workload_source=binding_source)
                # Bound the actual versioned identity bytes after the existing
                # lossless projection of diagnostic integer counters to strings.
                require(len(canonical_index_bytes(diagnostic_projection(self.report['qualificationEventIndex'])))<=256*1024,
                        'Canonical qualification index exceeds its fixed compact bound')
            except OSError as exc:
                archive_error={'type':type(exc).__name__,'message':str(exc)[:1000]}
            except BaseException as exc:
                parser_error={'type':type(exc).__name__,'message':str(exc)[:1000]}
            self.report['evidenceClassification']=evidence_classification(runtime_succeeded,self.report.get('cudaTrace'),parser_error=parser_error,archive_error=archive_error,index=self.report.get('qualificationEventIndex'))
            self.report['pass']=self.report['evidenceClassification']['category']=='C'
            descriptor=self._save_evidence('candidate-runtime.json',self.report)
            return self.evidence_summary(descriptor)
        except BaseException as exc:
            archive_error={'type':type(exc).__name__,'message':str(exc)[:1000]}
            self.report['evidenceClassification']=evidence_classification(runtime_succeeded,self.report.get('cudaTrace'),parser_error=parser_error,archive_error=archive_error,index=self.report.get('qualificationEventIndex'))
            self.report['pass']=False
            return self.evidence_summary()
    def reconcile_cuda_trace(self,retained):
        if not self.report.get('analyzerIdentity'):return
        row=next((r for r in retained if r['source']=='connect-syscalls.strace'),None)
        if row is None:
            require(self.report.get('pass') is not True,'successful candidate has no retained CUDA trace')
            return
        late=self.report.get('lateTrace',{});argv=late.get('argv',[])
        selected=[arg[6:] for arg in argv if isinstance(arg,str) and arg.startswith('trace=')]
        require(len(selected)==1 and '-f' in argv and set(REQUIRED_SYSCALLS)<=set(selected[0].split(',')),'CUDA trace syscall selection differs')
        log=late.get('logs',{}).get('connect-syscalls.strace',{})
        require(log.get('sha256')==row['sha256'] and log.get('byteLength')==row['byteLength'],'settled tracer bytes differ from retained trace')
        analyzer=self.report['analyzerIdentity']['hostPid']
        callers=[]
        for event in self.report.get('brokerSession',{}).get('broker',{}).get('events',[]):
            caller=event.get('caller')
            if event.get('action')=='atomic-addfd-send' and isinstance(caller,dict):
                require(caller.get('pid')==event.get('callerHostTid') and caller.get('tgid')==analyzer,'broker caller identity differs')
                callers.append(caller['pid'])
        self.report['cudaTraceAuthority']={'basis':'pinned-analyzer-and-broker-validated-callers/v1','analyzerHostPid':analyzer,'brokerCallerHostTids':sorted(set(callers))}
        self.report['cudaTraceSyscalls']=sorted(selected[0].split(','))
        path=self.runner.directory/row['basename']
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
        try:
            before=os.fstat(fd)
            if not (stat.S_ISREG(before.st_mode) and before.st_nlink==1 and before.st_size==row['byteLength']):raise OSError(errno.ESTALE,'retained trace identity changed')
            with os.fdopen(fd,'rb',closefd=False) as stream:
                proof=reconcile_trace_stream(stream,analyzer,sorted(set(callers)),expected_sha256=row['sha256'],expected_byte_length=row['byteLength'])
            if not (self._stable_file(before,os.fstat(fd)) and self._stable_file(before,os.stat(path,follow_symlinks=False))):raise OSError(errno.ESTALE,'retained trace changed while scanning')
            if proof.get('completeScan') is True and (proof.get('raw',{}).get('sha256')!=row['sha256'] or proof.get('raw',{}).get('byteLength')!=row['byteLength']):raise OSError(errno.ESTALE,'retained trace full identity differs')
            self.report['cudaTrace']=proof
        finally:os.close(fd)
    def close_sources(self):
        errors=[]
        for owner in (self.root_owner,self.bundle):
            if owner is not None:
                try:owner.close()
                except BaseException as exc:errors.append({'type':type(exc).__name__,'message':str(exc)})
        self.root_owner=None;self.bundle=None
        if errors:raise Refusal('candidate-source-close-failed',canonical(errors))


def run_candidate_command(runner,spec,tool,argv,input_path,additional_inputs,out,err,write,cap,name):
    """The existing Runner's one GPU owner, with a candidate event generator.

    Scope creation is once, then the same cancellation/deadline/host-floor checks
    run between every candidate tick. No candidate owns another scope or claim.
    """
    from runtime import process_identity, read_json
    from spatial_gpu_runtime import create_scope, wait_scope, observe_resources, stop_scope, scope_name, HOST_FLOOR_BYTES
    session=None;process=None;identity=None;usage=None;returncode=None;failure=None;cleanup_error=None
    requested=time.time();started=time.monotonic();gate_at=None;exit_fact=None;last_valid=None
    accounting={'status':'not-observed','error':None};intervention=None;sample_at=0;persist_at=0
    def direct_exit():
        nonlocal returncode,usage,exit_fact
        if process is None:return False
        returncode=process.poll()
        if returncode is None:return False
        usage=process.usage;exit_fact={k:v for k,v in process.exit.items() if k!='rawWaitStatus'}
        return True
    def participants():
        if session is None:return []
        return [{'role':role,'process':session.participant_processes[role]} for role in ('bootstrap','helper','init','mounter','analyzer') if role in session.participant_processes]
    def persist():
        if runner.gpu_scope:
            rows=participants()
            if rows:runner.gpu_scope['participantProcesses']=rows
            runner.scope_checkpoint(runner.gpu_scope)
    def sample():
        nonlocal last_valid,accounting
        try:observed=observe_resources(runner.gpu_scope,last_valid)
        except Exception as exc:
            direct_exit()
            live=[row for row in participants() if process_identity(row['process']['pid'])==row['process']]
            terminal=not live and process is not None and returncode is not None
            accounting={'status':('scope-disappeared-after-exit' if isinstance(exc,FileNotFoundError) else 'final-sample-unavailable') if terminal else 'live-monitoring-unavailable','error':{'type':type(exc).__name__,'message':str(exc)[:500]}}
            if terminal:return False
            if session and session.report.get('validatedWaits',{}).get('analyzerWait'):
                raise Refusal('gpu-settlement-unresolved','Committed analyzer terminal retained; wrapper accounting/settlement unavailable') from exc
            raise Refusal('gpu-accounting-unavailable','Live candidate participant resource monitoring unavailable; no exhaustion is asserted') from exc
        last_valid=copy.deepcopy(observed);runner.gpu_scope['resourcesObserved']=copy.deepcopy(observed);accounting={'status':'sampled','error':None}
        if session is not None and hasattr(session,'observe_resources'):session.observe_resources(observed)
        return True
    def intervene(code,evidence):
        nonlocal intervention
        intervention={'at':time.time(),'reason':code,'action':'stop-scope-and-kill-exact','evidence':evidence}
    try:
        if name=='spatial_gpu':
            research=runner.request['analyzer']['id']=='research-scene-render'
            reconstruction=runner.request['analyzer']['id']=='gaussian-reconstruction'
            learned=runner.request['analyzer']['id']=='learned-geometry'
            if learned:
                from learned_geometry_job import admitted as learned_admitted
                admitted=learned_admitted(runner.inventory)
            elif reconstruction:
                from reconstruction_job import admission_valid as reconstruction_admitted
                from spatial_gpu_runtime import host_fingerprint
                admitted=reconstruction_admitted(runner.inventory.gpu,runner.inventory.implementation,host_fingerprint())
            else:admitted=runner.inventory.gpu.research_admitted(runner.inventory.implementation) if research else runner.inventory.gpu.scene_admitted(runner.inventory.implementation,runner.request['analyzer']['id'])
            require(admitted,'Scene admission is unavailable')
            telemetry=runner.allocate('spatial-observations.jsonl')
            if learned:
                from learned_geometry_job import build_workload as build_learned_workload
                workload=build_learned_workload(runner,spec,tool,argv,input_path,additional_inputs,write,telemetry)
            elif reconstruction:
                from reconstruction_job import build_workload as build_reconstruction_workload
                workload=build_reconstruction_workload(runner,spec,tool,argv,input_path,additional_inputs,write,telemetry)
            elif research:
                from research_scene import build_workload as build_research_workload
                workload=build_research_workload(runner,spec,tool,argv,input_path,additional_inputs,write,telemetry)
            elif tool.get('probePurpose')=='spatial-d1c-scene/v1':
                from spatial_d1c_scene import build_workload as build_d1c_workload
                workload=build_d1c_workload(runner,spec,tool,argv,input_path,additional_inputs,write,telemetry)
            else:workload=build_workload(runner,spec,tool,argv,input_path,additional_inputs,write,telemetry)
            session=CandidateSession(runner,spec,tool,{},None,workload=workload)
        else:
            d1=tool.get('probePurpose') in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1')
            prefix='d1b' if tool.get('probePurpose')=='spatial-d1b-oracle/v1' else 'd1'
            expected=['gpu-probe.json','d1c-gate.json','d1c-gate-0.npz','d1c-gate-1.npz'] if tool.get('probePurpose')=='spatial-d1c-gate/v1' else ['gpu-probe.json',prefix+'-oracle.json',prefix+'-tensors.npz']
            require(name=='spatial_gpu_probe' and ([p.name for p in write]==expected if d1 else len(write)==1),
                    'candidate probe outputs differ from the closed purpose')
            controls=read_json(runner.directory.parent/'gpu-probe-controls.json',65536)
            session=CandidateSession(runner,spec,tool,controls,write[0])
        runner.candidate_session=session
        response=None
        while not session.complete:
            # One owner. The generator itself has no HTTP/guardian/sample loop.
            committed=session.report.get('validatedWaits',{}).get('analyzerWait') is not None
            cancelled=runner.cancel.is_set();elapsed=time.monotonic()-runner.started
            # Once the authenticated analyzer wait exists, cancellation still
            # cancels the enclosing attempt but cannot rewrite that raw wait.
            if cancelled and not committed:
                intervene('cancelled',{'cancelObserved':True});raise Refusal('cancelled','Cancellation requested during candidate execution')
            if committed and time.monotonic()>session.deadline+5:raise Refusal('gpu-settlement-unresolved','Committed analyzer exit retained; wrapper settlement deadline exceeded')
            if elapsed>runner.request['resources']['timeoutSeconds'] and not committed:
                intervene('timeout',{'elapsedSeconds':elapsed,'timeoutSeconds':runner.request['resources']['timeoutSeconds']});raise Refusal('timeout','Measured candidate wall time exceeded budget')
            pending=session.tick(response);response=None
            if process is None and 'bootstrap' in session.processes:
                process=session.processes['bootstrap'];identity=process_identity(process.pid)
                require(identity is not None,'candidate bootstrap identity unavailable')
                runner.checkpoint(identity)
            if pending and pending['kind']=='scope-ready-for-owner':
                require(runner.gpu_scope is not None and runner.gpu_scope['phase']=='scope-intent' and gate_at is None,'candidate requested a second scope')
                helper=session.processes['helper'];helper_identity=process_identity(helper.pid)
                require(helper_identity is not None and process_identity(process.pid)==identity,'candidate direct identity changed before scope')
                runner.gpu_scope={'schema':'forensic-gpu-scope/v1','attemptId':runner.request['attemptId'],'unit':scope_name(runner.request['attemptId']),'process':identity,'phase':'scope-intent','participantProcesses':participants()}
                persist()
                create_scope(runner.gpu_scope,runner.request['resources'],additional_processes=[helper_identity])
                runner.gpu_scope=wait_scope(runner.gpu_scope,runner.request['resources'],process_identity)
                response,allocation=session.scope_ready(runner.gpu_scope)
                runner.gpu_scope['cpuAllocation']=allocation
                sample();persist()
                if last_valid['hostAvailableBytes']<HOST_FLOOR_BYTES:
                    intervene('gpu-memory-refused',{'observedHostAvailableBytes':last_valid['hostAvailableBytes'],'floorBytes':HOST_FLOOR_BYTES,'sampleObservedAt':last_valid['lastObservedAt']})
                    raise Refusal('gpu-memory-refused','Measured host memory crossed protected floor before candidate gate release')
                gate_at=time.time()
            elif runner.gpu_scope and runner.gpu_scope.get('phase')!='scope-intent':
                persist()  # Participant identity enters durable ownership before next gate.
                if time.monotonic()-sample_at>=.25:
                    fresh=sample();sample_at=time.monotonic()
                    committed=session.report.get('validatedWaits',{}).get('analyzerWait') is not None
                    if fresh and not session.complete and not committed and last_valid['hostAvailableBytes']<HOST_FLOOR_BYTES:
                        intervene('gpu-memory-refused',{'observedHostAvailableBytes':last_valid['hostAvailableBytes'],'floorBytes':HOST_FLOOR_BYTES,'sampleObservedAt':last_valid['lastObservedAt']})
                        raise Refusal('gpu-memory-refused','Measured host memory crossed protected floor')
            if pending is not None and pending['kind']=='tick':runner.cancel.wait(.01)
        direct_exit()
        require(session.report.get('pass') is True,'candidate failed; retained participant facts describe the exact failed gate')
        require(returncode==0,'direct bootstrap exit differs from successful candidate result')
        # The actual analyzer terminal fact is separate from the bootstrap wait4.
        wait=session.report.get('validatedWaits',{}).get('analyzerWait')
        require(wait and wait['rawWaitStatus']==0 and wait['returnCode']==0,'successful CUDA probe lacks authenticated analyzer exit0')
    except BaseException as exc:
        failure=exc
        if isinstance(exc,Refusal) and exc.code=='gpu-accounting-unavailable':intervene(exc.code,{'accounting':copy.deepcopy(accounting)})
    finally:
        if session is not None:
            try:
                if not session.complete:session.cancel(failure or Refusal('cancelled','candidate owner is settling'))
            except BaseException as exc:
                cleanup_error={'type':type(exc).__name__,'message':str(exc)[:500]}
                failure=Refusal('gpu-settlement-unresolved','candidate participant cleanup unverified: '+str(exc)[:500])
            if process is None:process=session.processes.get('bootstrap')
            if process is not None and identity is None:identity=session.participant_processes.get('bootstrap') or process_identity(process.pid)
            direct_exit()
        if runner.gpu_scope:
            try:
                persist()
                if any(process_identity(r['process']['pid'])==r['process'] for r in participants()):stop_scope(runner.gpu_scope)
                runner.settle_gpu_scope()
                direct_exit()
            except BaseException as exc:failure=exc
        unresolved_direct=[]
        if session is not None:
            for role,child in session.processes.items():
                try:
                    if child.poll() is None:
                        child.kill();child.wait(timeout=3)
                except BaseException as exc:
                    unresolved_direct.append({'role':role,'pid':child.pid,'type':type(exc).__name__,'message':str(exc)[:500]})
            direct_exit()
            if unresolved_direct:
                session.report['unresolvedDirectChildren']=unresolved_direct
                failure=Refusal('gpu-settlement-unresolved','A Runner-owned direct child was not reaped')
        if process is not None and (returncode is None or unresolved_direct):
            # A direct child without a wait cannot be called settled even if a
            # manager record disappeared. Preserve unknown ownership.
            failure=Refusal('gpu-settlement-unresolved','bootstrap direct wait remains unresolved')
            runner.gpu_scope={**(runner.gpu_scope or {}),'schema':'forensic-gpu-scope/v1','attemptId':runner.request['attemptId'],'unit':scope_name(runner.request['attemptId']),'process':identity,'spawnedPid':process.pid,'phase':'process-unresolved'}
        # Runtime truth is committed before evidence copying/parsing. Later
        # failures affect qualification, never the observed execution cause.
        runtime_failure=failure
        runtime_code=runtime_failure.code if isinstance(runtime_failure,Refusal) else 'unknown-execution-failure' if runtime_failure else None
        runtime_error={'code':runtime_code,'message':str(runtime_failure)[:2000]} if runtime_failure else None
        classification=runtime_classification(runtime_error)
        if session is not None:
            session.report['directWaits']={role:copy.deepcopy(child.exit) for role,child in session.processes.items()}
            session.report['runnerSettlement']=copy.deepcopy(runner.gpu_scope.get('settlement') if runner.gpu_scope else None)
            session.report['runtimeSucceeded']=runtime_failure is None
            session.report['guardianFinalClassification']={'classification':classification,'error':runtime_error,'intervention':copy.deepcopy(intervention)}
            try:session.close_sources()
            except BaseException as exc:
                session.report['archivePreparationError']={'type':type(exc).__name__,'message':str(exc)[:1000]}
            try:
                runner.candidate_runtime=session.retain()
                if runner.candidate_runtime.get('pass') is not True and failure is None:
                    outcome=runner.candidate_runtime['evidenceClassification']
                    failure=Refusal(outcome['code'],outcome['status'])
            except BaseException as exc:
                # Includes unexpected archive writer defects: explicit category E
                # survives even when no final report artifact can be retained.
                session.report['evidenceClassification']=evidence_classification(runtime_failure is None,session.report.get('cudaTrace'),archive_error={'type':type(exc).__name__,'message':str(exc)[:1000]},index=session.report.get('qualificationEventIndex'))
                session.report['pass']=False
                runner.candidate_runtime=session.evidence_summary()
                if failure is None:failure=Refusal('EVIDENCE_ARCHIVE_FAILED',str(exc)[:1000])
        if returncode is not None and (not runner.gpu_scope or runner.gpu_scope.get('phase')=='settled'):runner.checkpoint(None)
        terminal={'schema':'forensic-process-terminal/v1','attemptId':runner.request['attemptId'],'specSha256':runner.request.get('specSha256'),'launch':{'requestedAt':requested,'gateReleasedAt':gate_at,'spawnedPid':process.pid if process else None,'process':identity},'policies':copy.deepcopy(runner.request['resources']),'exit':exit_fact,'lastValidSample':copy.deepcopy(last_valid),'accounting':accounting,'scope':copy.deepcopy(runner.gpu_scope),'guardianIntervention':intervention,'cleanupError':cleanup_error,'classification':classification,'error':runtime_error}
        command=runner.command_record(name,tool,argv,input_path,additional_inputs,returncode,out,err,cap,started,usage)
        command.update(gpuScope=copy.deepcopy(runner.gpu_scope),terminal=terminal,**({'evidenceClassification':copy.deepcopy(runner.candidate_runtime['evidenceClassification'])} if getattr(runner,'candidate_runtime',None) else {}),measurementScope='wait4 for the direct namespace bootstrap; actual analyzer/PID1/helper waits retained separately in candidate-runtime.json')
        runner.commands.append(command)
        if runner.gpu_scope:
            runner.gpu_scope={**runner.gpu_scope,'terminalExecution':copy.deepcopy(terminal)};runner.scope_checkpoint(runner.gpu_scope)
    if failure:raise failure
    return out,err,write
