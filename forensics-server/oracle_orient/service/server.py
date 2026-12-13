#!/usr/bin/env python3
"""Private UDS service. Produces untrusted artifacts; never opens Cockpit's DB."""
import argparse,fcntl,json,os,pathlib,socket,socketserver,stat,struct,sys,threading,time
from protocol import MAX_REQUEST,MAX_RESPONSE,Refusal,canonical,request,digest
from runtime import Inventory,Runner,hash_file,process_identity,kill_exact,read_json
from analyzers import analyze
HISTORICAL_EXCLUSIVE_ANALYZERS=('oracle-scale-validate','oracle-init-validate')

def atomic(path,value):
    data=canonical(value).encode();temporary=path.with_suffix('.receiving')
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600)
    try:
        remaining=memoryview(data)
        while remaining:remaining=remaining[os.write(fd,remaining):]
        os.fsync(fd)
    finally:os.close(fd)
    os.replace(temporary,path)
    directory=os.open(path.parent,os.O_RDONLY|os.O_DIRECTORY)
    try:os.fsync(directory)
    finally:os.close(directory)

def secure_root(path):
    p=pathlib.Path(path).absolute()
    for component in [p,*p.parents]:
        if component.exists() and component.is_symlink():raise RuntimeError('Service root contains a symlink')
    p.mkdir(mode=0o700,parents=True,exist_ok=True)
    if p.stat().st_uid!=os.getuid() or p.stat().st_mode&0o077:raise RuntimeError('Service root must be private and owned by service user')
    return p

class Service:
    def __init__(self,root,capsule,runtime_root=None):
        self.runtime_root=secure_root(runtime_root) if runtime_root is not None else None
        self.root=secure_root(root);self.state=secure_root(self.root/'service-state');self.inventory=Inventory(capsule)
        qualification_path=self.root/'gpu-qualification.json'
        if qualification_path.exists() and hasattr(self.inventory,'gpu'):
            try:self.inventory.gpu.qualification=read_json(qualification_path)
            except (OSError,ValueError,Refusal):self.inventory.gpu.qualification=None
        scene_path=self.root/'scene-execution-admission.json'
        if scene_path.exists() and hasattr(self.inventory,'gpu'):
            try:self.inventory.gpu.scene_admission=read_json(scene_path)
            except (OSError,ValueError,Refusal):self.inventory.gpu.scene_admission=None
        from authority_store import AdmissionStore
        self.admission_store=AdmissionStore(self.root)
        if hasattr(self.inventory,'gpu'):
            self.inventory.gpu.d1c_admission=self.admission_store.select(self.inventory.gpu,getattr(self.inventory,'implementation',None))
        self.lock=threading.RLock();self.records={};self.active=None;self.cancellations={}
        for path in self.state.glob('*.json'):
            row=read_json(path)
            request({'version':1,'action':'status','attemptId':row['attemptId'],'leaseToken':row['leaseToken']})
            if path.name!=row['attemptId']+'.json':raise RuntimeError('State filename differs from recorded attempt')
            if row.get('request'):
                req=row['request']
                analyzer=(req.get('analyzer') or {}).get('id')
                if analyzer not in HISTORICAL_EXCLUSIVE_ANALYZERS:
                    request(req)
                if digest(req)!=row['executeSha256'] or req['attemptId']!=row['attemptId'] or req['leaseToken']!=row['leaseToken']:raise RuntimeError('State launch identity differs')
            self.admission_store.verify_row(row)
            from spatial_d3_contract import verify_row as verify_d3_row
            verify_d3_row(self.root,row)
            from spatial_capacity_contract import verify_row as verify_capacity_row
            verify_capacity_row(self.root,row)
            from spatial_topology_contract import verify_row as verify_topology_row
            verify_topology_row(self.root,row)
            from spatial_oracle_orient_contract import verify_row as verify_oracle_row
            verify_oracle_row(self.root,row)
            self.records[row['attemptId']]=row
            if row['status'] in ('launching','running','unknown'):
                # Startup recovery never repeats a launch. A matching live parser retains the hold.
                row['status']='unknown';row['recoveryReason']='Service restarted; explicit status/cancel required'
                if not self.execution_settled(row):self.active=row['attemptId']
                atomic(path,row)
    def save(self,row):atomic(self.state/(row['attemptId']+'.json'),row)
    def execution_settled(self,row):
        if row.get('gpuScope',{}).get('phase')=='process-unresolved':return False
        if row.get('process') and process_identity(row['process']['pid'])==row['process']:return False
        if row.get('gpuScope'):
            from spatial_gpu_runtime import scope_settled
            try:return scope_settled(row['gpuScope'],process_identity)
            except Exception:return False
        return True
    def public(self,row):
        self.admission_store.verify_row(row)
        from spatial_d3_contract import verify_row as verify_d3_row
        verify_d3_row(self.root,row)
        from spatial_capacity_contract import verify_row as verify_capacity_row
        verify_capacity_row(self.root,row)
        from spatial_topology_contract import verify_row as verify_topology_row
        verify_topology_row(self.root,row)
        from spatial_oracle_orient_contract import verify_row as verify_oracle_row
        verify_oracle_row(self.root,row)
        return {k:row.get(k) for k in ('attemptId','leaseToken','specSha256','status','manifest')}
    def dispatch(self,value):
        r=request(value)
        with self.lock:
            if hasattr(self.inventory,'gpu'):
                self.inventory.gpu.d1c_admission=self.admission_store.select(self.inventory.gpu,getattr(self.inventory,'implementation',None))
            if r['action']=='registry':return self.inventory.registry()
            old=self.records.get(r['attemptId'])
            if old and old['leaseToken']!=r['leaseToken']:raise Refusal('lease-mismatch','Attempt token does not match immutable launch owner')
            if r['action']=='qualify':
                if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-d3-scene/v1':raise Refusal('d3-qualification-refused','D3 is a duration experiment, not a new runtime qualification')
                if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-capacity-scene/v1':raise Refusal('capacity-qualification-refused','Capacity is an experiment, not a new runtime qualification')
                if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-oracle-orient-scene/v1':raise Refusal('oracle-orient-qualification-refused','Oracle is a diagnostic, not production qualification')
                if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-topology-scene/v1':raise Refusal('topology-qualification-refused','Topology is an experiment, not a new runtime qualification')
                if not old or old['status']!='succeeded' or old.get('request',{}).get('analyzer',{}).get('id')!='spatial-runtime-probe':raise Refusal('qualification-refused','Only the same successful governed runtime probe can qualify')
                if old.get('gpuProbe',{}).get('purpose')=='spatial-d1c-gate/v1':
                    from spatial_d1c_admission import admit
                    from spatial_gpu_runtime import host_fingerprint
                    self.inventory.unchanged()
                    try:value=admit(self.inventory.gpu,self.inventory.implementation,self.records,old,r,self.execution_settled,host_fingerprint())
                    except ValueError as exc:raise Refusal('d1c-admission-refused',str(exc)) from exc
                    current=getattr(self.inventory.gpu,'d1c_admission',None)
                    if current is not None and current!=value:raise Refusal('d1c-admission-refused','Existing D1c admission differs')
                    for historical in self.records.values():self.admission_store.verify_row(historical)
                    self.admission_store.append(value);self.inventory.gpu.d1c_admission=value
                    return {'qualified':False,'d1cExecutionAdmitted':True,'admission':value}
                if old.get('gpuProbe',{}).get('purpose')=='gsplat-bootstrap/v1' and (self.inventory.gpu.tool or {}).get('sceneCompatibility'):
                    from spatial_scene_admission import admit
                    from spatial_gpu_runtime import host_fingerprint
                    self.inventory.unchanged()
                    value=admit(self.inventory.gpu,self.inventory.implementation,old,r,self.execution_settled(old),host_fingerprint())
                    current=getattr(self.inventory.gpu,'scene_admission',None)
                    if current is not None and current!=value:raise Refusal('scene-admission-refused','Existing source-bound admission differs')
                    if current is None:atomic(self.root/'scene-execution-admission.json',value)
                    from authority_store import sync_directory
                    sync_directory(self.root)
                    self.inventory.gpu.scene_admission=value
                    return {'qualified':False,'sceneExecutionAdmitted':True,'admission':value}
                if old.get('gpuProbe',{}).get('purpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1'):raise Refusal('qualification-refused','Limited bootstrap evidence does not qualify spatial execution')
                manifest=old.get('manifest')
                if not manifest or digest(manifest)!=r['resultManifestSha256'] or manifest['completion']!='complete' or not self.execution_settled(old):raise Refusal('qualification-refused','Probe bytes or GPU settlement differ')
                proof=old.get('gpuProbe')
                from spatial_gpu_runtime import validate_probe,host_fingerprint
                validate_probe(proof,self.inventory.gpu.tool)
                self.inventory.gpu.unchanged()
                if manifest['analyzer']['implementationSha256']!=self.inventory.implementation or manifest['analyzer']['environmentSha256']!=self.inventory.gpu.environment or old.get('gpuHost')!=host_fingerprint():raise Refusal('qualification-refused','Probe belongs to another runtime, driver or device identity')
                from protocol import GPU_PROFILE
                value={'schema':'forensic-gpu-qualification/v1','attemptId':r['attemptId'],'receiptSha256':r['receiptSha256'],'resultManifestSha256':r['resultManifestSha256'],'implementationSha256':manifest['analyzer']['implementationSha256'],'environmentSha256':manifest['analyzer']['environmentSha256'],'profile':GPU_PROFILE,'host':host_fingerprint(),'probe':proof}
                current=getattr(self.inventory.gpu,'qualification',None)
                if current and current.get('attemptId')==r['attemptId'] and current!=value:raise Refusal('qualification-refused','Existing qualification receipt identity differs')
                self.inventory.unchanged();atomic(self.root/'gpu-qualification.json',value);self.inventory.gpu.qualification=value
                return {'qualified':True,'attemptId':r['attemptId'],'receiptSha256':r['receiptSha256'],'resultManifestSha256':r['resultManifestSha256']}
            if r['action']=='status':
                return self.public(old) if old else {'attemptId':r['attemptId'],'leaseToken':r['leaseToken'],'specSha256':None,'status':'unknown','manifest':None}
            if r['action']=='cancel':
                if old is None:
                    old={'attemptId':r['attemptId'],'leaseToken':r['leaseToken'],'specSha256':None,'status':'cancelled','manifest':None,'process':None,'cancelTombstone':True}
                    self.records[r['attemptId']]=old;self.save(old);return self.public(old)
                if old['status'] in ('succeeded','failed','cancelled'):return self.public(old)
                if r['attemptId'] in self.cancellations:self.cancellations[r['attemptId']].set()
                elif not self.execution_settled(old):
                    if old.get('gpuScope'):
                        from spatial_gpu_runtime import stop_scope
                        stop_scope(old['gpuScope'])
                    kill_exact(old.get('process'))
                    # Do not claim terminal until the exact process has disappeared.
                    old['cancelRequested']=True;self.save(old)
                    threading.Thread(target=self.finish_recovered_cancel,args=(old,),daemon=True).start()
                    return self.public(old)
                else:
                    old['status']='cancelled';old['process']=None;old['cancelRequested']=True;self.save(old)
                    if self.active==r['attemptId']:self.active=None
                return self.public(old)
            if old:
                if old.get('executeSha256')!=digest(r):raise Refusal('attempt-conflict','Attempt already has different immutable launch facts or cancellation tombstone')
                return self.public(old)
            if self.active:raise Refusal('service-busy','Another attempt owns this forensic service; no parallel analyzer')
            current=next(x for x in self.inventory.registry()['analyzers'] if x['id']==r['analyzer']['id'])
            if not current['available']:raise Refusal('analyzer-unavailable',current['reason'])
            for key in ('id','version','implementationSha256','environmentSha256'):
                if r['analyzer'][key]!=current[key]:raise Refusal('revision-mismatch','Analyzer capsule differs from frozen experiment')
            self.inventory.unchanged()
            d1c_context=None
            if r['resources']['gpu'] and (self.inventory.gpu.tool or {}).get('probePurpose') in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
                from spatial_d1c_admission import assert_request
                from spatial_d1c_probe import read_scope,selection
                from spatial_gpu_runtime import host_fingerprint
                try:
                    assert_request(self.inventory.gpu,self.inventory.implementation,r,self.records,host_fingerprint())
                    d1c_context={'d1cDescriptor':self.inventory.gpu.tool['d1c'],'d1cScope':read_scope(self.inventory.gpu.tool['d1c'])}
                    if r['analyzer']['id']=='spatial-runtime-probe':d1c_context['d1cSelection']=selection(self.inventory.gpu.tool,r['inputs'][0]['sha256'])
                    else:d1c_context['d1cAdmission']=self.inventory.gpu.d1c_admission
                    d1c_context=json.loads(canonical(d1c_context))
                except ValueError as exc:raise Refusal('d1c-scope-refused',str(exc)) from exc
            d3_context=None
            if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-d3-scene/v1':
                from spatial_d3_contract import assert_request as assert_d3_request,persist_authority,verify_row as verify_d3_row
                from spatial_gpu_runtime import host_fingerprint
                for historical in self.records.values():verify_d3_row(self.root,historical)
                d3_context=assert_d3_request(self.inventory,r,self.records,host_fingerprint())
                d3_file=persist_authority(self.root,d3_context,self.records)
            elif 'd3' in r['parameters']:raise Refusal('d3-authority-refused','D3 request requires its exact service capsule')
            capacity_context=None
            if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-capacity-scene/v1':
                from spatial_capacity_contract import assert_request as assert_capacity_request,persist_authority,verify_row as verify_capacity_row
                from spatial_gpu_runtime import host_fingerprint
                from spatial_d3_contract import verify_row as verify_d3_row
                for historical in self.records.values():
                    verify_d3_row(self.root,historical);verify_capacity_row(self.root,historical)
                capacity_context=assert_capacity_request(self.inventory,r,self.records,host_fingerprint())
                capacity_file=persist_authority(self.root,capacity_context,self.records)
            elif 'capacity' in r['parameters']:raise Refusal('capacity-authority-refused','Capacity request requires its exact service capsule')
            topology_context=None
            if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-topology-scene/v1':
                from spatial_topology_contract import assert_request as assert_topology_request,persist_authority,verify_row as verify_topology_row
                from spatial_gpu_runtime import host_fingerprint
                from spatial_d3_contract import verify_row as verify_d3_row
                for historical in self.records.values():
                    verify_d3_row(self.root,historical);verify_topology_row(self.root,historical)
                    from spatial_capacity_contract import verify_row as verify_capacity_row
                    verify_capacity_row(self.root,historical)
                topology_context=assert_topology_request(self.inventory,r,self.records,host_fingerprint(),root=self.root)
                topology_file=persist_authority(self.root,topology_context,self.records)
            elif 'topology' in r['parameters']:raise Refusal('topology-authority-refused','Topology request requires its exact service capsule')
            oracle_context=None;oracle_preflight=None
            if (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-oracle-orient-scene/v1':
                from spatial_oracle_orient_contract import assert_request as assert_oracle_request,persist_authority,verify_row as verify_oracle_row
                from spatial_gpu_runtime import host_fingerprint
                for historical in self.records.values():verify_oracle_row(self.root,historical)
                oracle_context=assert_oracle_request(self.inventory,r,self.records,host_fingerprint(),root=self.root)
                if r['analyzer']['id']=='gaussian-train' and r['parameters']['oracleOrient']['arm']=='orient':
                    from spatial_oracle_orient_contract import preflight_evidence
                    oracle_preflight=preflight_evidence(self.root,oracle_context)
                oracle_file=persist_authority(self.root,oracle_context,self.records)
            elif 'oracleOrient' in r['parameters']:raise Refusal('oracle-orient-authority-refused','Oracle request requires its exact service capsule')
            row={'attemptId':r['attemptId'],'leaseToken':r['leaseToken'],'specSha256':r['specSha256'],'status':'launching','manifest':None,'process':None,'executeSha256':digest(r),'request':r,'launchedAt':time.time()}
            if d3_context is not None:row.update(d3Context=d3_context,d3AuthorityFile=d3_file)
            if capacity_context is not None:row.update(capacityContext=capacity_context,capacityAuthorityFile=capacity_file)
            if topology_context is not None:row.update(topologyContext=topology_context,topologyAuthorityFile=topology_file)
            if oracle_context is not None:row.update(oracleOrientContext=oracle_context,oracleOrientAuthorityFile=oracle_file,oracleOrientPreflight=oracle_preflight)
            if d1c_context is not None:
                row['d1cContext']=d1c_context
                if 'd1cAdmission' in d1c_context:
                    row['authorityGeneration']=self.admission_store.binding(d1c_context['d1cAdmission'],d1c_context['d1cDescriptor']['phase'],
                        r['analyzer']['implementationSha256'],r['analyzer']['environmentSha256'],d1c_context['d1cDescriptor'])
            self.save(row);self.records[r['attemptId']]=row;self.active=r['attemptId'];cancel=threading.Event();self.cancellations[r['attemptId']]=cancel
            threading.Thread(target=self.execute,args=(row,cancel),daemon=True,name='forensic-attempt').start()
            return self.public(row)
    def finish_recovered_cancel(self,row):
        deadline=time.monotonic()+5
        while not self.execution_settled(row) and time.monotonic()<deadline:time.sleep(0.05)
        with self.lock:
            if not self.execution_settled(row):return
            row['status']='cancelled';row['process']=None;self.save(row)
            if self.active==row['attemptId']:self.active=None
    def execute(self,row,cancel):
        req=row['request'];output=self.root/'scratch'/row['attemptId']/'outputs';runner=None;findings=[];limitations=[];error=None;started=time.monotonic()
        def budget():
            if cancel.is_set():raise Refusal('cancelled','Attempt cancelled')
            if time.monotonic()-started>req['resources']['timeoutSeconds']:raise Refusal('timeout','Attempt wall-clock budget exhausted')
        def checkpoint(identity):
            with self.lock:
                row['process']=identity;row['status']='running';self.save(row)
        def scope_checkpoint(scope):
            with self.lock:
                row['gpuScope']=scope;self.save(row)
        try:
            self.admission_store.verify_row(row)
            from spatial_d3_contract import verify_row as verify_d3_row
            verify_d3_row(self.root,row)
            from spatial_capacity_contract import verify_row as verify_capacity_row
            verify_capacity_row(self.root,row)
            from spatial_topology_contract import verify_row as verify_topology_row
            verify_topology_row(self.root,row)
            from spatial_oracle_orient_contract import verify_row as verify_oracle_row
            verify_oracle_row(self.root,row)
            if req['resources']['gpu']:
                from spatial_gpu_runtime import host_fingerprint
                row['gpuHost']=host_fingerprint();self.save(row)
            sources=[]
            for item in req['inputs']:
                source=self.root/item.get('storage','originals')/item['sha256'][:2]/item['sha256']
                for p in (source,source.parent,source.parent.parent):
                    if p.is_symlink():raise Refusal('input-refused','Evidence object path contains a symlink')
                if hash_file(source,1073741824,budget)!=(item['sha256'],item['byteLength']):raise Refusal('input-identity-mismatch','Input bytes no longer match sealed identity')
                sources.append(str(source))
            runner=Runner(self.inventory,req,output,cancel,checkpoint)
            runner.started=started;runner.input_paths=sources;runner.scope_checkpoint=scope_checkpoint;runner.candidate_state_root=self.runtime_root
            if row.get('d3Context') is not None:runner.d3_context=row['d3Context']
            if row.get('capacityContext') is not None:runner.capacity_context=row['capacityContext']
            if row.get('topologyContext') is not None:runner.topology_context=row['topologyContext']
            if row.get('oracleOrientContext') is not None:
                runner.oracle_orient_context=row['oracleOrientContext'];runner.oracle_orient_preflight=row.get('oracleOrientPreflight')
            if req['analyzer']['id']=='spatial-runtime-probe':
                d1=self.inventory.gpu.tool.get('probePurpose')=='spatial-d1-oracle/v1'
                d1b=self.inventory.gpu.tool.get('probePurpose')=='spatial-d1b-oracle/v1'
                d1c=self.inventory.gpu.tool.get('probePurpose')=='spatial-d1c-gate/v1'
                runner.run('spatial_gpu_probe',['--capsule',os.environ['FORENSICS_SPATIAL_CAPSULE'],'--output',str(output/'gpu-probe.json')],sources[0],
                           outputs=('gpu-probe.json','d1c-gate.json','d1c-gate-0.npz','d1c-gate-1.npz') if d1c else ('gpu-probe.json','d1b-oracle.json','d1b-tensors.npz') if d1b else ('gpu-probe.json','d1-oracle.json','d1-tensors.npz') if d1 else ('gpu-probe.json',),
                           max_file_bytes=32*1024**2 if d1 or d1b or d1c else 4*1024**2)
                proof=read_json(output/'gpu-probe.json')
                from spatial_gpu_runtime import validate_probe,validate_entropy_proof
                if self.inventory.gpu.tool.get('probePurpose')=='cuda-bootstrap/v1':
                    from spatial_cuda_probe import validate
                    validate(proof,self.inventory.gpu.tool,validate_entropy_proof)
                elif self.inventory.gpu.tool.get('probePurpose')=='gsplat-bootstrap/v1':
                    from spatial_gsplat_probe import validate
                    validate(proof,self.inventory.gpu.tool)
                elif d1:
                    from spatial_d1_probe import validate,output_record,OUTPUTS
                    validate(proof,self.inventory.gpu.tool)
                    if proof['d1']['outputs']!=[output_record(output/name) for name in OUTPUTS]:raise Refusal('d1-output-refused','D1 retained output bytes differ from proof')
                elif d1c:
                    from spatial_d1c_probe import validate,output_record,OUTPUTS
                    validate(proof,self.inventory.gpu.tool)
                    if proof['d1c']['outputs']!=[output_record(output/name) for name in OUTPUTS]:raise Refusal('d1c-output-refused','D1c retained bytes differ from proof')
                elif d1b:
                    from spatial_d1b_probe import validate,output_record,OUTPUTS
                    validate(proof,self.inventory.gpu.tool)
                    if proof['d1b']['outputs']!=[output_record(output/name) for name in OUTPUTS]:raise Refusal('d1b-output-refused','D1b retained output bytes differ from proof')
                else:validate_probe(proof,self.inventory.gpu.tool)
                row['gpuProbe']=proof
                limitations=proof['limitations'] if proof.get('purpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else ['GPU profile qualification is not a media finding or a general memory guarantee.','Kernel host-memory bound and observed CUDA allocation budget are different protections.']
            elif req['analyzer']['id']=='oracle-orient-validate':
                from spatial_oracle_orient_scene import analyze_preflight
                findings,limitations=analyze_preflight(runner,{i['sha256']:pathlib.Path(p) for i,p in zip(req['inputs'],sources)})
            else:findings,limitations=analyze(runner,sources[0])
            for item,source in zip(req['inputs'],sources):
                if hash_file(source,1073741824,budget)!=(item['sha256'],item['byteLength']):raise Refusal('input-changed','Input identity changed during analysis')
            self.inventory.unchanged()
            if row.get('oracleOrientContext') is not None:
                from spatial_oracle_orient_contract import descriptor
                descriptor(self.inventory.gpu.tool,verify=True)
            if req['resources']['gpu'] and row['gpuHost']!=host_fingerprint():raise Refusal('gpu-runtime-drift','GPU host identity changed during execution')
        except Exception as exc:
            error={'code':exc.code if isinstance(exc,Refusal) else 'analyzer-failed','message':str(exc)[:2000]}
            limitations.append('Analysis failed: '+error['code']+'; no complete result is asserted.')
        finally:
            with self.lock:
                if not self.execution_settled(row):
                    row['status']='unknown';row['recoveryReason']='Parser or GPU scope/context settlement is unresolved';self.save(row);return
                outputs=[]
                if runner:
                    try:outputs=runner.outputs()
                    except Exception as exc:error={'code':'output-refused','message':str(exc)[:2000]}
                scene_execution={}
                if req['analyzer']['id'] in ('gaussian-train','spatial-render') and runner and getattr(runner,'candidate_runtime',None):
                    scene_execution={'workloadPurpose':'spatial-workload/v1','gsplatIdentity':self.inventory.gpu.tool['gsplatIdentity']}
                    # One execution, one admission contract: the frozen D1c row
                    # selects its authority; historical inventory is no fallback.
                    if row.get('d1cContext') is None and row.get('d3Context') is None and row.get('capacityContext') is None and row.get('topologyContext') is None and row.get('oracleOrientContext') is None:scene_execution['sceneExecutionAdmission']=self.inventory.gpu.scene_admission
                if row.get('d1cContext') is not None:scene_execution.update(row['d1cContext'])
                if row.get('d3Context') is not None:scene_execution.update(row['d3Context'])
                if row.get('capacityContext') is not None:scene_execution.update(row['capacityContext'])
                if row.get('topologyContext') is not None:scene_execution.update(row['topologyContext'])
                if row.get('oracleOrientContext') is not None:scene_execution.update(row['oracleOrientContext'])
                self.admission_store.verify_row(row)
                row['manifest']={'schema':'forensics-result/v1','attemptId':row['attemptId'],'specSha256':row['specSha256'],'analyzer':req['analyzer'],'inputs':req['inputs'],'outputs':outputs,'findings':findings if not error else [],'limitations':limitations,'execution':{'startedAt':row['launchedAt'],'finishedAt':time.time(),'isolation':'landlock-seccomp-gpu-sibling/v1' if req['resources']['gpu'] else 'landlock-seccomp-cgroup/v1','isolationProof':row.get('gpuScope') if req['resources']['gpu'] else getattr(self.inventory,'isolation_proof',None),**({'gpuHost':row.get('gpuHost'),'runtimeEntropy':(self.inventory.gpu.tool or {}).get('runtimeEntropy'),**({'probePurpose':self.inventory.gpu.tool['probePurpose'],**({'gsplatIdentity':self.inventory.gpu.tool['gsplatIdentity'],'gsplatReferenceProbeSha256':self.inventory.gpu.tool['referenceProbe']['sha256']} if self.inventory.gpu.tool['probePurpose'] in ('gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else {})} if req['analyzer']['id']=='spatial-runtime-probe' and (self.inventory.gpu.tool or {}).get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else {})} if req['resources']['gpu'] else {}),**({'d1Descriptor':self.inventory.gpu.tool['d1']} if req['analyzer']['id']=='spatial-runtime-probe' and (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-d1-oracle/v1' else {}),**({'d1bDescriptor':self.inventory.gpu.tool['d1b']} if req['analyzer']['id']=='spatial-runtime-probe' and (self.inventory.gpu.tool or {}).get('probePurpose')=='spatial-d1b-oracle/v1' else {}),**scene_execution,'network':'private-netns-local-unix-only' if runner and getattr(runner,'candidate_runtime',None) else 'denied',**({'candidateRuntime':runner.candidate_runtime} if runner and getattr(runner,'candidate_runtime',None) else {}),'commands':runner.commands if runner else [],'error':error,'resources':req['resources']},'completion':'failed' if error else 'complete'}
                from spatial_d3_contract import verify_row as verify_d3_row
                verify_d3_row(self.root,row)
                from spatial_capacity_contract import verify_row as verify_capacity_row
                verify_capacity_row(self.root,row)
                from spatial_topology_contract import verify_row as verify_topology_row
                verify_topology_row(self.root,row)
                from spatial_oracle_orient_contract import verify_row as verify_oracle_row
                verify_oracle_row(self.root,row)
                # A late cancellation flag cannot rewrite an already-decided result.
                # Actual cancellation is the explicit error recorded by execution.
                row['status']='cancelled' if error and error['code']=='cancelled' else 'failed' if error else 'succeeded';row['process']=None;self.save(row);self.active=None;self.cancellations.pop(row['attemptId'],None)

class Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads=True
    def __init__(self,path,service):
        self.service=service;self.connections=threading.BoundedSemaphore(8);super().__init__(path,Handler)
class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        if not self.server.connections.acquire(blocking=False):return
        try:
            self.request.settimeout(5)
            _pid,uid,_gid=struct.unpack('3i',self.request.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
            if uid!=os.getuid():raise Refusal('peer-refused','Cockpit service UID required')
            data=b''
            while b'\n' not in data:
                block=self.request.recv(min(8192,MAX_REQUEST+1-len(data)))
                if not block:break
                data+=block
                if len(data)>MAX_REQUEST:raise Refusal('request-limit','Request exceeds256KiB')
            if not data.endswith(b'\n') or data.count(b'\n')!=1:raise Refusal('invalid-request','One newline-terminated JSON request required')
            value=json.loads(data.decode('utf-8',errors='strict'));result=self.server.service.dispatch(value)
            reply={'version':1,'ok':True,'result':result}
        except Exception as exc:reply={'version':1,'ok':False,'error':{'code':exc.code if isinstance(exc,Refusal) else 'service-error','message':str(exc)[:2000]}}
        finally:
            try:
                encoded=canonical(reply).encode()+b'\n'
                if len(encoded)>MAX_RESPONSE:encoded=b'{"version":1,"ok":false,"error":{"code":"response-limit","message":"Response exceeds8MiB"}}\n'
                self.request.sendall(encoded)
            except (OSError,UnboundLocalError):pass
            self.server.connections.release()

def controller_cpu_budget(*,cgroup_root=pathlib.Path('/sys/fs/cgroup'),proc_root=pathlib.Path('/proc'),pid=None,get_affinity=None):
    """Keep inherited sched affinity; bound controller bandwidth to one CPU.

    GPU children move to the verified sibling scope before their gate opens.
    CPU children keep their existing one-CPU sandbox. External narrow affinity
    is never reset here or by the GPU allocation resolver.
    """
    from spatial_gpu_runtime import proc_cgroup,_cpu_values
    pid=os.getpid() if pid is None else pid;get_affinity=os.sched_getaffinity if get_affinity is None else get_affinity
    cpus=_cpu_values(get_affinity(pid));group=proc_cgroup(pid,proc_root)
    if not group.endswith('/zb-forensics.service'):raise RuntimeError('Controller must be in its dedicated service cgroup')
    path=cgroup_root/group.lstrip('/')/'cpu.max'
    fields=path.read_text().strip().split()
    if len(fields)!=2 or any(not x.isdecimal() for x in fields) or int(fields[0])<1 or int(fields[0])!=int(fields[1]):
        raise RuntimeError('Controller requires enforced aggregate CPUQuota=100%')
    if proc_cgroup(pid,proc_root)!=group or _cpu_values(get_affinity(pid))!=cpus:raise RuntimeError('Controller CPU allocation changed during startup')
    return {'schema':'forensic-controller-cpu/v1','cgroupVersion':2,'scopePath':group,'quotaMicroseconds':int(fields[0]),'periodMicroseconds':int(fields[1]),
            'inheritedCpus':cpus,'affinityChanged':False,'authority':'kernel-cpu.max-and-process-affinity','scope':'One CPU aggregate bandwidth; inherited scheduling mask is preserved, not a one-CPU affinity restriction.'}

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--root',required=True);parser.add_argument('--socket',required=True);parser.add_argument('--capsule',required=True);args=parser.parse_args()
    print(canonical({'controllerCpuBudget':controller_cpu_budget()}),flush=True)
    socket_path=pathlib.Path(args.socket).absolute();secure_root(socket_path.parent)
    lock=open(str(socket_path)+'.lock','a');fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    if socket_path.exists():
        if not stat.S_ISSOCK(socket_path.lstat().st_mode) or socket_path.lstat().st_uid!=os.getuid():raise RuntimeError('Refuse non-owned/non-socket path')
        socket_path.unlink()
    service=Service(args.root,args.capsule,runtime_root=socket_path.parent)
    with Server(str(socket_path),service) as server:
        socket_path.chmod(0o600);server.serve_forever(poll_interval=0.2)
if __name__=='__main__':main()
