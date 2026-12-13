"""Pinned tool inventory and one-task sandbox launcher."""
import copy,hashlib,json,os,pathlib,signal,stat,subprocess,sys,time
from protocol import ANALYZERS,CAPABILITIES,Refusal,canonical,digest,resources
import sandbox
HERE=pathlib.Path(__file__).resolve().parent

def read_json(path,maximum=8*1024**2):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
    try:
        st=os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_size>maximum:raise Refusal('json-refused','JSON owner file is not a bounded regular file')
        chunks=[];size=0
        while True:
            part=os.read(fd,min(65536,maximum+1-size))
            if not part:break
            size+=len(part)
            if size>maximum:raise Refusal('json-refused','JSON grew beyond bound')
            chunks.append(part)
        after=os.fstat(fd)
        if (st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns)!=(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns):raise Refusal('json-changed','JSON owner file changed during read')
        return json.loads(b''.join(chunks).decode('utf8'))
    finally:os.close(fd)

def hash_file(path, maximum=None,check=None):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK)
    try:
        before=os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or maximum is not None and before.st_size>maximum:raise Refusal('file-refused','Not a bounded regular file')
        h=hashlib.sha256();size=0
        while True:
            if check:check()
            block=os.read(fd,1024*1024)
            if not block:break
            h.update(block);size+=len(block)
            if maximum is not None and size>maximum:raise Refusal('file-refused','File grew beyond bound')
        after=os.fstat(fd)
        if (before.st_dev,before.st_ino,before.st_size,before.st_mtime_ns,before.st_ctime_ns)!=(after.st_dev,after.st_ino,after.st_size,after.st_mtime_ns,after.st_ctime_ns) or size!=before.st_size:raise Refusal('file-changed','File changed during identity read')
        return h.hexdigest(),size
    finally:os.close(fd)

def process_identity(pid):
    try:
        raw=pathlib.Path('/proc/'+str(pid)+'/stat').read_text();fields=raw[raw.rfind(')')+2:].split();ticks=int(fields[19])
        if fields[0]=='Z':return None
        return {'pid':pid,'startTicks':ticks,'bootId':pathlib.Path('/proc/sys/kernel/random/boot_id').read_text().strip()}
    except (FileNotFoundError,ProcessLookupError):return None

def kill_exact(identity):
    if not identity or process_identity(identity['pid'])!=identity:return False
    fd=os.pidfd_open(identity['pid'])
    try:
        if process_identity(identity['pid'])!=identity:return False
        signal.pidfd_send_signal(fd,signal.SIGKILL)
        return True
    finally:os.close(fd)

class Inventory:
    def __init__(self,capsule_path):
        self.reason=None;self.tools={};self.environment=None;self.checked=[]
        from spatial_gpu_runtime import SpatialEnvironment
        self.gpu=SpatialEnvironment(os.environ.get("FORENSICS_SPATIAL_CAPSULE"),read_json,hash_file)
        source_files=sorted(HERE.glob('*.py'))
        implementation_sources={p.name:hash_file(p)[0] for p in source_files}
        if self.gpu.tool and self.gpu.tool.get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1','spatial-d1c-scene/v1','spatial-d3-scene/v1','spatial-capacity-scene/v1','spatial-topology-scene/v1','spatial-oracle-orient-scene/v1'):
            from spatial_candidate_bundle import PinnedBundle
            with PinnedBundle(self.gpu.tool['candidateRuntime']) as bundle:
                for name,row in bundle.records.items():implementation_sources['candidate/'+name]=row['sha256']
        self.implementation=digest(implementation_sources)
        self.checked.extend((str(p),os.stat(p,follow_symlinks=False)) for p in source_files)
        self.source_hashes={str(p):hash_file(p) for p in source_files}
        try:
            sandbox.abi();sandbox.load_seccomp();self.cgroup=sandbox.cgroup_limits()
            from qualification import qualify
            self.isolation_proof=qualify()
            data=read_json(capsule_path)
            if data.get('schema')!='forensics-tool-capsule/v1':raise RuntimeError('Unsupported tool capsule')
            for tool in data['tools'].values():
                records=[tool['executable'],*tool['readFiles'],*tool.get('directoryFiles',[])]
                records += [tool[k] for k in ('script','library') if k in tool]
                for rec in records:
                    if hash_file(rec['path'])!=(rec['sha256'],rec['byteLength']):raise RuntimeError('Tool capsule file drift')
                    self.checked.append((rec['path'],os.stat(rec['path'],follow_symlinks=False)))
            self.tools=data['tools'];self.environment=digest(data)
        except (OSError,ValueError,RuntimeError,Refusal) as e:self.reason=str(e)
    def unchanged(self):
        for path,identity in getattr(self,'source_hashes',{}).items():
            if hash_file(path)!=identity:raise Refusal('tool-drift','Pinned Python source changed; restart explicitly')
        for path,old in self.checked:
            current=os.stat(path,follow_symlinks=False)
            if (old.st_dev,old.st_ino,old.st_size,old.st_mtime_ns,old.st_ctime_ns)!=(current.st_dev,current.st_ino,current.st_size,current.st_mtime_ns,current.st_ctime_ns):raise Refusal('tool-drift','Pinned runtime changed; reprovision and restart explicitly')
    def registry(self):
        needed={'container':['ffprobe'],'metadata':['exiftool'],'c2pa':['c2pa'],'native-frames':['ffprobe','ffmpeg'],'image-measurements':['ffprobe','ffmpeg'],'frame-selection':[],'scene-geometry':['geometry'],'arc-analysis':['geometry'],'spatial-dataset':['spatial_cpu'],'spatial-evaluate':['spatial_cpu'],'scene-consistency':['spatial_cpu'],'oracle-orient-validate':['oracle_orient']}
        entries=[]
        for name in ANALYZERS:
            if name=='oracle-orient-validate' and (getattr(self.gpu,'tool',None) or {}).get('probePurpose')!='spatial-oracle-orient-scene/v1':continue
            from protocol import GPU_ANALYZERS
            if name in GPU_ANALYZERS:
                limited=(getattr(self.gpu,'tool',None) or {}).get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1','spatial-d1c-scene/v1','spatial-d3-scene/v1','spatial-capacity-scene/v1','spatial-topology-scene/v1','spatial-oracle-orient-scene/v1')
                admitted=(self.gpu.scene_admitted(self.implementation,name) if limited and name in ('gaussian-train','spatial-render') else name=='spatial-runtime-probe' or self.gpu.qualified(self.implementation))
                if name=='spatial-runtime-probe' and (getattr(self.gpu,'tool',None) or {}).get('probePurpose') in ('spatial-d1c-scene/v1','spatial-d3-scene/v1','spatial-capacity-scene/v1','spatial-topology-scene/v1','spatial-oracle-orient-scene/v1'):admitted=False
                reason=self.reason or self.gpu.reason or (None if admitted else 'Governed GPU runtime has no matching admission evidence')
                entries.append({'id':name,'version':'1','implementationSha256':self.implementation if not reason else None,'environmentSha256':self.gpu.environment if not reason else None,'available':not reason,'reason':reason,'resources':resources(name),'capabilities':{**CAPABILITIES,'maxTasks':resources(name)['gpuProfile']['maxTasks']}})
                continue
            reason=self.reason or (None if all(t in self.tools for t in needed[name]) else 'Pinned tool unavailable')
            entries.append({'id':name,'version':'1','implementationSha256':self.implementation if not reason else None,'environmentSha256':self.environment if not reason else None,'available':not reason,'reason':reason,'resources':resources(name),'capabilities':CAPABILITIES})
        result={'protocol':'forensics-service/v1','isolation':{'available':not self.reason,'reason':self.reason,'implementation':'landlock-seccomp-cgroup/v1'},'analyzers':entries}
        if (getattr(self.gpu,'tool',None) or {}).get('probePurpose') in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
            from spatial_d1c_admission import public_status
            result['d1c']=public_status(self.gpu)
        if (getattr(self.gpu,'tool',None) or {}).get('probePurpose') == 'spatial-d3-scene/v1':
            from spatial_d3_contract import public_status,STAGES
            result['d3']=public_status(self)
            for row in entries:
                if row['id'] not in STAGES:
                    row.update(available=False,reason='This capsule permits only the frozen D3 experiment',implementationSha256=None,environmentSha256=None)
        if (getattr(self.gpu,'tool',None) or {}).get('probePurpose') == 'spatial-oracle-orient-scene/v1':
            from spatial_oracle_orient_contract import public_status,STAGES
            result['oracleOrient']=public_status(self)
            for row in entries:
                if row['id'] not in STAGES:row.update(available=False,reason='This capsule permits only the frozen Oracle diagnostic',implementationSha256=None,environmentSha256=None)
        if (getattr(self.gpu,'tool',None) or {}).get('probePurpose') == 'spatial-topology-scene/v1':
            from spatial_topology_contract import public_status,STAGES
            result['topology']=public_status(self)
            for row in entries:
                if row['id'] not in STAGES:
                    row.update(available=False,reason='This capsule permits only the frozen Topology experiment',implementationSha256=None,environmentSha256=None)
        if (getattr(self.gpu,'tool',None) or {}).get('probePurpose') == 'spatial-capacity-scene/v1':
            from spatial_capacity_contract import public_status,STAGES
            result['capacity']=public_status(self)
            for row in entries:
                if row['id'] not in STAGES:
                    row.update(available=False,reason='This capsule permits only the frozen Capacity experiment',implementationSha256=None,environmentSha256=None)
        return result

class Runner:
    def __init__(self,inventory,request,output_dir,cancel,checkpoint):
        self.inventory=inventory;self.request=request;self.directory=pathlib.Path(output_dir);self.cancel=cancel;self.checkpoint=checkpoint;self.started=time.monotonic();self.sequence=0;self.commands=[];self.output_roles={};self.gpu_scope=None;self.scope_checkpoint=lambda value:None
        for p in reversed([self.directory,*self.directory.parents]):
            if p.exists():
                if p.is_symlink() or not p.is_dir():raise Refusal('scratch-refused','Scratch ancestor must be a real directory')
            else:p.mkdir(mode=0o700)
        for p in (self.directory,self.directory.parent,self.directory.parent.parent):
            if p.stat().st_uid!=os.getuid() or p.stat().st_mode&0o077:raise Refusal('scratch-refused','Scratch must be private and owned by service UID')
    def remaining(self):return self.request['resources']['scratchBytes']-sum(p.stat().st_size for p in self.directory.iterdir())-4*1024**2
    def check_budget(self):
        if self.cancel.is_set():raise Refusal('cancelled','Attempt cancelled')
        if time.monotonic()-self.started>self.request['resources']['timeoutSeconds']:raise Refusal('timeout','Attempt wall-clock budget exhausted')
    def allocate(self,name):
        if '/' in name or not name or name.startswith('.') or len(list(self.directory.iterdir()))>=64:raise Refusal('output-refused','Output bound exceeded')
        p=self.directory/name;fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600);os.close(fd);return p
    def run(self,name,args,input_path,outputs=(),max_file_bytes=4*1024**2,additional_inputs=()):
        if self.cancel.is_set():raise Refusal('cancelled','Attempt cancelled before parser launch')
        self.inventory.unchanged()
        gpu=self.request['resources']['gpu']
        if gpu != (name in ('spatial_gpu','spatial_gpu_probe')):raise Refusal('gpu-profile-refused','Tool does not match frozen execution profile')
        if gpu:self.inventory.gpu.unchanged()
        tool=dict(self.inventory.gpu.tool) if gpu else self.inventory.tools[name]
        if gpu and tool.get('probePurpose')=='spatial-oracle-orient-scene/v1':
            from spatial_oracle_orient_contract import scoped_tool
            tool=scoped_tool(tool,self.request['parameters']['oracleOrient'])
        if name=='oracle_orient':
            from spatial_oracle_orient_contract import descriptor
            d=descriptor(self.inventory.gpu.tool,verify=True)
            if tool['executable']!=self.inventory.gpu.tool['executable']:raise Refusal('oracle-cpu-environment','Preflight interpreter differs from frozen initializer')
            from spatial_oracle_orient_contract import deny_study_metadata,read_freeze
            deny_study_metadata(tool,d,read_freeze(d))
            for key in ('freeze','geometryProjection'):
                if d[key]['path'] in {r['path'] for r in tool['readFiles']} or any(pathlib.Path(q)==pathlib.Path(d[key]['path']) or pathlib.Path(q) in pathlib.Path(d[key]['path']).parents for q in tool['readDirs']):raise Refusal('oracle-cpu-grants','Controller-only file entered CPU base tool')
        if gpu and name=='spatial_gpu_probe':tool['script']=tool['probeScript']
        self.sequence+=1
        controls_path=None
        if name=='spatial_gpu_probe':
            public='/etc/hostname';public_sha,public_size=hash_file(public,65536,self.check_budget)
            source_sha,source_size=hash_file(input_path,1073741824,self.check_budget)
            denied_device='/dev/nvidia-modeset';device=os.lstat(denied_device)
            if not stat.S_ISCHR(device.st_mode):raise Refusal('qualification-refused','Negative device control must exist as a character node')
            controls={'publicReadable':{'path':public,'sha256':public_sha,'byteLength':public_size},'input':{'path':str(input_path),'sha256':source_sha,'byteLength':source_size},'device':{'path':denied_device,'major':os.major(device.st_rdev),'minor':os.minor(device.st_rdev)}}
            controls_path=self.directory.parent/'gpu-probe-controls.json'
            fd=os.open(controls_path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
            try:os.write(fd,canonical(controls).encode());os.fsync(fd)
            finally:os.close(fd)
            args=[*args,'--controls',str(controls_path)]
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-d3-scene/v1':
            from spatial_d3_contract import TRAIN_OUTPUTS,RENDER_OUTPUTS
            outputs=(*outputs,*(TRAIN_OUTPUTS if self.request['analyzer']['id']=='gaussian-train' else RENDER_OUTPUTS))
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-oracle-orient-scene/v1':
            from spatial_oracle_orient_contract import TRAIN_OUTPUTS,RENDER_OUTPUTS
            outputs=(*outputs,*(TRAIN_OUTPUTS if self.request['analyzer']['id']=='gaussian-train' else RENDER_OUTPUTS))
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-topology-scene/v1':
            from spatial_topology_contract import TRAIN_OUTPUTS,RENDER_OUTPUTS
            outputs=(*outputs,*(TRAIN_OUTPUTS if self.request['analyzer']['id']=='gaussian-train' else RENDER_OUTPUTS))
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-capacity-scene/v1':
            from spatial_capacity_contract import TRAIN_OUTPUTS,RENDER_OUTPUTS
            outputs=(*outputs,*(TRAIN_OUTPUTS if self.request['analyzer']['id']=='gaussian-train' else RENDER_OUTPUTS))
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-d1c-scene/v1' and self.request['analyzer']['id']=='gaussian-train':
            from spatial_d1c_scene import OUTPUTS
            outputs=(*outputs,*OUTPUTS)
        out=self.allocate('command-%02d.stdout'%self.sequence);err=self.allocate('command-%02d.stderr'%self.sequence)
        write=[self.allocate(x) for x in outputs]
        cap=min(max_file_bytes,self.remaining()//(2+len(write)))
        if cap<=0:raise Refusal('scratch-limit','Scratch budget exhausted')
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-topology-scene/v1' and self.request['analyzer']['id']=='gaussian-train':
            if len(write)!=46 or cap<5*1024**2:raise Refusal('topology-output-bound','Frozen topology package does not fit the original per-file allocator')
        if name=='spatial_gpu' and tool.get('probePurpose')=='spatial-oracle-orient-scene/v1' and self.request['analyzer']['id']=='gaussian-train':
            if len(write)!=28 or cap<6*1024**2:raise Refusal('oracle-output-bound','Oracle evidence exceeds original output allocator')
        exe=tool['executable']['path'];argv=[exe]
        if 'script' in tool:argv += ['-I','-B','-S'] if name=='c2pa' else ['-I','-B'] if name in ('geometry','spatial_cpu','spatial_gpu','spatial_gpu_probe','oracle_orient') else [] ;argv += [tool['script']['path']] if 'script' in tool else []
        if name=='c2pa':argv += [tool['library']['path']]
        argv += [str(x) for x in args]
        read=[*([] if name=='spatial_gpu_probe' else [input_path,*additional_inputs]),*[x['path'] for x in tool['readFiles']],*[x['path'] for x in tool.get('directoryFiles',[])]]
        read += [tool[k]['path'] for k in ('script','library') if k in tool]
        if gpu:
            read += [tool[k]['path'] for k in ('prebuiltExtension','probeScript','referenceProbe')]
            if tool.get('probePurpose')!='spatial-oracle-orient-scene/v1':read += [os.environ['FORENSICS_SPATIAL_CAPSULE']]
            if controls_path:read.append(str(controls_path))
        remaining=self.request['resources']['timeoutSeconds']-(time.monotonic()-self.started)
        if remaining<=0:raise Refusal('timeout','Attempt wall-clock budget exhausted')
        spec={'parentPid':os.getpid(),'ramBytes':self.request['resources']['ramBytes'],'cpuSeconds':max(1,int(remaining)),'fileBytes':cap,'threads':self.request['resources']['threads'],'readFiles':list(set(read)),'readDirs':tool['readDirs'],'executable':exe,'writeFiles':[str(p) for p in write],'loaders':[x['path'] for x in tool['readFiles'] if pathlib.Path(x['path']).name.startswith(('ld-linux','ld-'))],'argv':argv}
        if name=='spatial_gpu_probe' and tool.get('probePurpose') in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
            if tool['probePurpose']=='spatial-d1c-gate/v1':from spatial_d1c_probe import OUTPUTS,descriptor
            elif tool['probePurpose']=='spatial-d1b-oracle/v1':from spatial_d1b_probe import OUTPUTS,descriptor
            else:from spatial_d1_probe import OUTPUTS,descriptor
            descriptor(tool,verify=True)
            if [p.name for p in write]!=['gpu-probe.json',*OUTPUTS]:raise Refusal('d1-output-refused','D1 output declaration differs')
            # Only these exact precreated leaves need self-hash reads. No
            # directory, source write or historical output grant is added.
            spec['readFiles']=sorted(set(spec['readFiles'])|set(map(str,write[1:])))
        if gpu:
            from spatial_gpu_runtime import scope_name,proc_cgroup,device_records
            unit=scope_name(self.request['attemptId']);group=proc_cgroup(os.getpid()).rsplit('/',1)[0]+'/'+unit
            spec.update({'gpuProfile':self.request['resources']['gpuProfile'],'gpuScope':{'attemptId':self.request['attemptId'],'controlGroup':group},'devices':device_records(),'runtimeLibraryPath':tool['runtimeLibraryPath'],'runtimeCacheDirectory':tool['runtimeCacheDirectory'],'runtimeEntropy':tool['runtimeEntropy']})
        if gpu:
            return self.run_gpu_command(spec,tool,argv,input_path,additional_inputs,out,err,write,cap,name)
        config=os.memfd_create('forensic-sandbox',os.MFD_CLOEXEC);os.write(config,canonical(spec).encode());os.lseek(config,0,os.SEEK_SET)
        gate_read,gate_write=os.pipe();process=None;identity=None;returncode=None;usage=None;command_start=time.monotonic()
        try:
            with open(out,'wb',buffering=0) as stdout,open(err,'wb',buffering=0) as stderr:
                process=subprocess.Popen([sys.executable,'-I','-B',str(HERE/'sandbox.py'),str(config),str(gate_read)],stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,pass_fds=(config,gate_read),close_fds=True,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','PYTHONDONTWRITEBYTECODE':'1'},start_new_session=True)
                identity=process_identity(process.pid)
                if not identity:raise Refusal('launch-failed','Launcher disappeared')
                self.checkpoint(identity)
                os.write(gate_write,b'G');os.close(gate_write);gate_write=-1
                while True:
                    waited,status,measured=os.wait4(process.pid,os.WNOHANG)
                    if waited:
                        returncode=os.waitstatus_to_exitcode(status);process.returncode=returncode;usage=measured
                        break
                    expired=time.monotonic()-self.started>self.request['resources']['timeoutSeconds']
                    cancelled=self.cancel.wait(0.05)
                    if cancelled or expired:kill_exact(identity)
                self.checkpoint(None)
        finally:
            if process is not None and process.poll() is None:
                kill_exact(identity);process.wait(timeout=5)
            os.close(config);os.close(gate_read)
            if gate_write>=0:os.close(gate_write)
        self.commands.append(self.command_record(name,tool,argv,input_path,additional_inputs,returncode,out,err,cap,command_start,usage))
        if self.cancel.is_set():raise Refusal('cancelled','Attempt cancelled; parser process exited')
        if time.monotonic()-self.started>self.request['resources']['timeoutSeconds']:raise Refusal('timeout','Parser exceeded wall-clock budget')
        if returncode!=0:raise Refusal('parser-failed',name+' exited '+str(returncode)+'; retained stderr: '+err.name)
        return out,err,write
    def run_gpu_command(self,spec,tool,argv,input_path,additional_inputs,out,err,write,cap,name):
        if tool.get('probePurpose') in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1','spatial-d3-scene/v1','spatial-capacity-scene/v1','spatial-topology-scene/v1','spatial-oracle-orient-scene/v1'):
            if name=='spatial_gpu' and not self.inventory.gpu.scene_admitted(self.inventory.implementation,self.request['analyzer']['id']):raise Refusal('d1c-admission-refused','D1c scene admission missing')
            from spatial_candidate_driver import run_candidate_command
            return run_candidate_command(self,spec,tool,argv,input_path,additional_inputs,out,err,write,cap,name)
        if name=='spatial_gpu' and tool.get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1'):
            if not self.inventory.gpu.scene_admitted(self.inventory.implementation,self.request['analyzer']['id']):raise Refusal('qualification-refused','Scene operation lacks source-bound governed admission')
            from spatial_candidate_driver import run_candidate_command
            return run_candidate_command(self,spec,tool,argv,input_path,additional_inputs,out,err,write,cap,name)
        if tool.get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1') and name=='spatial_gpu_probe':
            from spatial_candidate_driver import run_candidate_command
            return run_candidate_command(self,spec,tool,argv,input_path,additional_inputs,out,err,write,cap,name)
        from spatial_gpu_runtime import create_scope,wait_scope,observe_resources,stop_scope,HOST_FLOOR_BYTES,scope_name
        affinity_path=self.allocate('gpu-affinity.json');spec['affinityProofPath']=str(affinity_path)
        config=os.memfd_create('forensic-sandbox',os.MFD_CLOEXEC);os.write(config,canonical(spec).encode());os.lseek(config,0,os.SEEK_SET)
        gate_read,gate_write=os.pipe();process=None;identity=None;returncode=None;usage=None;failure=None;child_pidfd=None
        command_start=time.monotonic();launch_at=time.time();gate_at=None;exit_fact=None;intervention=None;sample_at=0;persist_at=0
        last_valid=None;accounting={'status':'not-observed','error':None};cleanup_error=None
        def reap(flags=os.WNOHANG):
            nonlocal returncode,usage,exit_fact
            if process is None or returncode is not None:return returncode is not None
            waited,status,measured=os.wait4(process.pid,flags)
            if not waited:return False
            returncode=os.waitstatus_to_exitcode(status);process.returncode=returncode;usage=measured
            exit_fact={'observedAt':time.time(),'returnCode':returncode,'exitCode':returncode if returncode>=0 else None,'signal':-returncode if returncode<0 else None}
            return True
        def sample():
            nonlocal last_valid,accounting
            try:
                observed=observe_resources(self.gpu_scope,last_valid)
            except Exception as exc:
                # The scope may vanish between wait4(WNOHANG) and this read.
                # Observe the SAME child again before attributing missing data.
                exited=reap()
                accounting={'status':('scope-disappeared-after-exit' if isinstance(exc,FileNotFoundError) else 'final-sample-unavailable') if exited else 'live-monitoring-unavailable','error':{'type':type(exc).__name__,'message':str(exc)[:500]}}
                if exited:
                    if last_valid is not None:self.gpu_scope['resourcesObserved']=copy.deepcopy(last_valid)
                    return False
                raise Refusal('gpu-accounting-unavailable','Live child resource monitoring unavailable; no measured resource exhaustion is asserted') from exc
            last_valid=copy.deepcopy(observed);self.gpu_scope['resourcesObserved']=copy.deepcopy(observed)
            accounting={'status':'sampled','error':None}
            return True
        def intervene(reason,evidence):
            nonlocal intervention
            intervention={'at':time.time(),'reason':reason,'action':'stop-scope-and-kill-exact','evidence':evidence}
            # Cleanup below performs these actions even if one controller call
            # fails. The action records intent; settlement proves its outcome.
        try:
            with open(out,'wb',buffering=0) as stdout,open(err,'wb',buffering=0) as stderr:
                process=subprocess.Popen([sys.executable,'-I','-B',str(HERE/'sandbox.py'),str(config),str(gate_read)],stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,pass_fds=(config,gate_read),close_fds=True,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','PYTHONDONTWRITEBYTECODE':'1'},start_new_session=True)
                child_pidfd=os.pidfd_open(process.pid)
                identity=process_identity(process.pid)
                if not identity:raise Refusal('launch-failed','Launcher identity unavailable before gate release')
                self.checkpoint(identity)
                self.gpu_scope={'schema':'forensic-gpu-scope/v1','attemptId':self.request['attemptId'],'unit':scope_name(self.request['attemptId']),'process':identity,'phase':'scope-intent'}
                self.scope_checkpoint(self.gpu_scope)
                create_scope(self.gpu_scope,self.request['resources'])
                self.gpu_scope=wait_scope(self.gpu_scope,self.request['resources'],process_identity)
                sample();self.scope_checkpoint(self.gpu_scope)
                if returncode is None and last_valid['hostAvailableBytes']<HOST_FLOOR_BYTES:
                    intervene('gpu-memory-refused',{'observedHostAvailableBytes':last_valid['hostAvailableBytes'],'floorBytes':HOST_FLOOR_BYTES,'sampleObservedAt':last_valid.get('lastObservedAt')})
                    raise Refusal('gpu-memory-refused','Measured host memory crossed protected floor before gate release')
                if returncode is None:
                    os.write(gate_write,b'G');os.close(gate_write);gate_write=-1;gate_at=time.time()
                while returncode is None:
                    if reap():
                        sample() # Optional terminal sample cannot change exit cause.
                        break
                    cancelled=self.cancel.wait(0.05)
                    if reap():
                        sample()
                        break
                    elapsed=time.monotonic()-self.started
                    if cancelled:
                        intervene('cancelled',{'cancelObserved':True});raise Refusal('cancelled','Cancellation requested during execution')
                    if elapsed>self.request['resources']['timeoutSeconds']:
                        intervene('timeout',{'elapsedSeconds':elapsed,'timeoutSeconds':self.request['resources']['timeoutSeconds']});raise Refusal('timeout','Measured parser wall time exceeded budget')
                    if time.monotonic()-sample_at>=.25:
                        sample();sample_at=time.monotonic()
                        if returncode is not None:break
                        if last_valid['hostAvailableBytes']<HOST_FLOOR_BYTES:
                            intervene('gpu-memory-refused',{'observedHostAvailableBytes':last_valid['hostAvailableBytes'],'floorBytes':HOST_FLOOR_BYTES,'sampleObservedAt':last_valid.get('lastObservedAt')})
                            raise Refusal('gpu-memory-refused','Measured host memory crossed protected floor')
                        if sample_at-persist_at>=1:self.scope_checkpoint(self.gpu_scope);persist_at=sample_at
                if returncode!=0:raise Refusal('parser-failed',name+' exited '+str(returncode)+'; retained stderr: '+err.name)
        except Exception as exc:
            failure=exc
            if isinstance(exc,Refusal) and exc.code=='gpu-accounting-unavailable':intervene(exc.code,{'accounting':copy.deepcopy(accounting)})
        finally:
            # Never use Popen.poll/wait here: it would reap without wait4 usage
            # and overwrite the exact exit witness during terminal reconciliation.
            if process is not None and returncode is None:
                try:
                    if not reap():
                        if self.gpu_scope:
                            try:stop_scope(self.gpu_scope)
                            except Exception as exc:cleanup_error={'type':type(exc).__name__,'message':str(exc)[:500]}
                        # This descriptor was acquired for our unreaped child,
                        # before reading /proc identity. It also covers failure
                        # to observe identity without sending a PID-only signal.
                        if child_pidfd is not None:
                            try:signal.pidfd_send_signal(child_pidfd,signal.SIGKILL)
                            except ProcessLookupError:pass
                        else:kill_exact(identity)
                        deadline=time.monotonic()+5
                        while not reap():
                            if time.monotonic()>=deadline:raise Refusal('gpu-settlement-unresolved','Exact child exit remains unresolved')
                            time.sleep(.01)
                except Exception as exc:failure=Refusal('gpu-settlement-unresolved','Exact child cleanup unverified: '+str(exc)[:500])
            if child_pidfd is not None:os.close(child_pidfd)
            os.close(config);os.close(gate_read)
            if gate_write>=0:os.close(gate_write)
            if process is not None and returncode is None:
                self.gpu_scope={**(self.gpu_scope or {}),'schema':'forensic-gpu-scope/v1','attemptId':self.request['attemptId'],'unit':scope_name(self.request['attemptId']),'process':identity,'spawnedPid':process.pid,'phase':'process-unresolved'}
                failure=Refusal('gpu-settlement-unresolved','Spawned child has no verified terminal wait status')
            if self.gpu_scope:
                try:
                    if affinity_path.stat().st_size:
                        proof=read_json(affinity_path,65536)
                        if proof.get('schema')!='forensic-cpu-allocation/v1' or proof.get('processId')!=identity['pid'] or proof.get('scopePath')!=self.gpu_scope.get('controlGroup'):raise Refusal('gpu-affinity-proof-invalid','CPU allocation proof identity differs')
                        self.gpu_scope['cpuAllocation']=proof
                    if failure is None:
                        proof=self.gpu_scope.get('cpuAllocation',{})
                        if proof.get('status')!='resolved' or type(proof.get('appliedCount')) is not int or proof['appliedCount']!=spec['threads'] or not isinstance(proof.get('appliedCpus'),list) or len(proof['appliedCpus'])!=spec['threads'] or any(type(cpu) is not int or cpu<0 for cpu in proof['appliedCpus']) or len(set(proof['appliedCpus']))!=spec['threads'] or proof['appliedCpus']!=proof.get('selectedCpus'):raise Refusal('gpu-affinity-proof-invalid','Successful child lacks exact applied CPU allocation proof')
                except Exception as exc:
                    self.gpu_scope['cpuAllocationError']={'type':type(exc).__name__,'message':str(exc)[:500]}
                    if failure is None:failure=exc
                if self.gpu_scope.get('phase')!='process-unresolved':
                    try:self.settle_gpu_scope()
                    except Exception as exc:failure=exc
            if returncode is not None and (not self.gpu_scope or self.gpu_scope.get('phase')=='settled'):self.checkpoint(None)
            code=failure.code if isinstance(failure,Refusal) else 'unknown-execution-failure' if failure else None
            classification={'gpu-memory-refused':'resource-refused','gpu-accounting-unavailable':'monitoring-failed','gpu-settlement-unresolved':'settlement-unresolved','cancelled':'cancelled','timeout':'timeout','parser-failed':'process-failed'}.get(code,'unknown-execution-failure' if failure else 'process-succeeded')
            terminal={'schema':'forensic-process-terminal/v1','attemptId':self.request['attemptId'],'specSha256':self.request.get('specSha256'),'launch':{'requestedAt':launch_at,'gateReleasedAt':gate_at,'spawnedPid':process.pid if process is not None else None,'process':identity},'policies':copy.deepcopy(self.request['resources']),'exit':exit_fact,'lastValidSample':copy.deepcopy(last_valid),'accounting':accounting,'scope':copy.deepcopy(self.gpu_scope),'guardianIntervention':intervention,'cleanupError':cleanup_error,'classification':classification,'error':{'code':code,'message':str(failure)[:2000]} if failure else None}
            command=self.command_record(name,tool,argv,input_path,additional_inputs,returncode,out,err,cap,command_start,usage)
            command.update({'gpuScope':copy.deepcopy(self.gpu_scope),'terminal':terminal})
            self.commands.append(command)
            # Same immutable terminal record is durably checkpointed once and
            # later copied into the service manifest. No sampler runs afterward.
            if self.gpu_scope:
                self.gpu_scope={**self.gpu_scope,'terminalExecution':copy.deepcopy(terminal)}
                self.scope_checkpoint(self.gpu_scope)
        if failure:raise failure
        return out,err,write
    def command_record(self,name,tool,argv,input_path,additional_inputs,returncode,out,err,cap,command_start,usage):
        scoped_sources={str(path):'{source:%d}'%i for i,path in enumerate(additional_inputs)}
        return {'tool':name,'executableSha256':tool['executable']['sha256'],'versionOutput':tool.get('versionOutput',tool.get('versions',{})),'arguments':[('{source}' if x==input_path else scoped_sources[x] if x in scoped_sources else '{outputs}' if x==str(self.directory) else '{outputs}/'+x[len(str(self.directory))+1:] if x.startswith(str(self.directory)+'/') else '{tool-script}' if x==tool.get('script',{}).get('path') else '{tool-library}' if x==tool.get('library',{}).get('path') else x) for x in argv[1:]],'returnCode':returncode,'stdout':out.name,'stderr':err.name,'fileByteCap':cap,'wallSeconds':time.monotonic()-command_start,'cpuUserSeconds':usage.ru_utime if usage else None,'cpuSystemSeconds':usage.ru_stime if usage else None,'maxResidentBytes':int(usage.ru_maxrss)*1024 if usage else None,'measurementScope':'wait4 for this exact parser process and its threads; excludes service controller'}
    def settle_gpu_scope(self):
        if self.gpu_scope.get('phase')=='settled' and self.gpu_scope.get('settlement'):return
        from spatial_gpu_runtime import scope_settled
        deadline=time.monotonic()+5;observation={}
        while not scope_settled(self.gpu_scope,process_identity,observation=observation):
            if time.monotonic()>=deadline:raise Refusal('gpu-settlement-unresolved','GPU scope or context release is not verified; shared hold must remain')
            time.sleep(0.05)
        self.gpu_scope={**self.gpu_scope,'phase':'settled','terminalObservation':observation,'settlement':{'checkedAt':time.time(),'processAbsent':True,'cgroupEmpty':True,'deviceContextAbsent':True}};self.scope_checkpoint(self.gpu_scope)
    def json_report(self,name,value):
        self.check_budget()
        encoded=canonical(value).encode()
        if len(encoded)>min(self.remaining(),4*1024**2):raise Refusal('report-limit','Report exceeds remaining bounded storage')
        p=self.allocate(name);p.write_bytes(encoded);self.output_roles[name]='analysis-report';return p
    def outputs(self):
        result=[]
        for p in sorted(self.directory.iterdir()):
            sha,size=hash_file(p,self.request['resources']['scratchBytes']);result.append({'basename':p.name,'role':self.output_roles.get(p.name,'analysis-report'),'sha256':sha,'byteLength':size})
        if sum(x['byteLength'] for x in result)>self.request['resources']['scratchBytes']:raise Refusal('scratch-limit','Total output exceeds declared budget')
        return result
