import copy
"""Closed GPU bootstrap body in the qualified final image. No execution owner."""
import ctypes
import errno
import hashlib
import json
import os
import pathlib
import math
import stat
import sys
import traceback
import types

HERE=pathlib.Path(__file__).absolute().parent
sys.path.insert(0,str(HERE))
import analyzer_cpu as base

PURPOSE='cuda-bootstrap/v1'
PROBE_MODULES={'cuda-bootstrap/v1':'spatial_cuda_probe','gsplat-bootstrap/v1':'spatial_gsplat_probe',
               'spatial-d1-oracle/v1':'spatial_d1_probe','spatial-d1b-oracle/v1':'spatial_d1b_probe','spatial-d1c-gate/v1':'spatial_d1c_probe'}
SCENE_PURPOSE='spatial-workload/v1'
SCENE_ACTIONS={'gaussian-train':1800,'spatial-render':300}
MAX_RUNTIME=16*1024*1024


def runtime_data(config):
    value=config.get('gpuBootstrap')
    base.keys(value,('schema','purpose','affinity','runtime'),'GPU bootstrap descriptor')
    scene=value['schema']=='forensic-candidate-spatial/v1' and value['purpose']==SCENE_PURPOSE
    base.require(scene or value['schema']=='forensic-candidate-cuda/v1' and value['purpose'] in PROBE_MODULES,'wrong probe scope')
    base.validate_record(value['runtime'])
    path=pathlib.Path(value['runtime']['path'])
    base.require(path.parent.parent==HERE and path.name=='gpu-runtime.json','wrong runtime descriptor location')
    raw=base.read_bytes(path,MAX_RUNTIME)
    base.require(len(raw)==value['runtime']['byteLength'] and hashlib.sha256(raw).hexdigest()==value['runtime']['sha256'],'runtime descriptor identity changed')
    data=json.loads(raw)
    base.keys(data,('purpose','capsule','spec','workload') if scene else ('purpose','capsule','controls','spec','probeModule','helperModule'),'approved runtime')
    base.require(data['purpose']==value['purpose'] and (scene or data['capsule']['probePurpose']==value['purpose']),'wrong runtime purpose')
    spec=data['spec']
    base.require(spec['threads']==2 and spec['gpuProfile']['addressSpaceBytes']==1099511627776 and spec['gpuProfile']['maxTasks']==64 and spec['gpuProfile']['deviceMemoryBudgetBytes']==8589934592,'GPU profile changed')
    base.require(spec['executable']==config['executable']['path'] and spec['gpuScope']['controlGroup']==config['scopePath'],'runtime executable/scope changed')
    if scene:validate_scene(data)
    return data


def scene_limits(action,cpu_seconds,file_bytes):
    base.require(action in SCENE_ACTIONS,'unregistered scene action')
    base.require(type(cpu_seconds)is int and 1<=cpu_seconds<=SCENE_ACTIONS[action], 'scene CPU limit exceeds original action policy')
    base.require(type(file_bytes)is int and 1<=file_bytes<=32*1024*1024,'scene file limit exceeds original artifact policy')
    return {'action':action,'cpuSeconds':cpu_seconds,'fileBytes':file_bytes}


def scene_record(value,maximum=1024**3):
    base.keys(value,('path','sha256','byteLength'),'scene file record')
    base.absolute(value['path'])
    base.require(type(value['sha256'])is str and len(value['sha256'])==64 and all(c in '0123456789abcdef' for c in value['sha256']),'invalid scene hash')
    base.require(type(value['byteLength'])is int and 0<=value['byteLength']<=maximum,'invalid scene byte length')


def validate_scene(data):
    w=data['workload'];s=data['spec']
    oracle_orient=w.get('schema')=='forensic-spatial-oracle-orient-workload/v1'
    topology=w.get('schema')=='forensic-spatial-topology-workload/v1'
    capacity=w.get('schema')=='forensic-spatial-capacity-workload/v1'
    d3=w.get('schema')=='forensic-spatial-d3-workload/v1'
    d1c=w.get('schema')=='forensic-spatial-d1c-workload/v1'
    base.keys(w,('schema','action','script','request','inputs','outputs','telemetry','oracleOrient') if oracle_orient else ('schema','action','script','request','inputs','outputs','telemetry','topology') if topology else ('schema','action','script','request','inputs','outputs','telemetry','capacity') if capacity else ('schema','action','script','request','inputs','outputs','telemetry','d3') if d3 else ('schema','action','script','request','inputs','outputs','telemetry','d1c') if d1c else ('schema','action','script','request','inputs','outputs','telemetry'),'scene workload')
    base.require(oracle_orient or topology or capacity or d3 or d1c or w['schema']=='forensic-spatial-workload/v1','unknown scene workload')
    if oracle_orient:
        base.keys(w['oracleOrient'],('descriptor','admission','binding','controllerDescriptorSha256','preflight'),'Oracle candidate authority')
        base.require(w['oracleOrient']['descriptor']==data['capsule']['oracleOrient'] and data['capsule']['probePurpose']=='spatial-oracle-orient-scene/v1','Oracle candidate descriptor differs')
        base.require('freeze' not in w['oracleOrient']['descriptor'],'Full freeze entered candidate')
    if d3:
        base.keys(w['d3'],('descriptor','freeze','admission','binding'),'D3 scene authority')
        base.require(w['d3']['descriptor']==data['capsule']['d3'] and data['capsule']['probePurpose']=='spatial-d3-scene/v1','D3 scene descriptor differs')
    if topology:
        base.keys(w['topology'],('descriptor','freeze','admission','binding'),'Topology scene authority')
        base.require(w['topology']['descriptor']==data['capsule']['topology'] and data['capsule']['probePurpose']=='spatial-topology-scene/v1','Topology scene descriptor differs')
    if capacity:
        base.keys(w['capacity'],('descriptor','freeze','admission','binding'),'Capacity scene authority')
        base.require(w['capacity']['descriptor']==data['capsule']['capacity'] and data['capsule']['probePurpose']=='spatial-capacity-scene/v1','Capacity scene descriptor differs')
    if d1c:
        base.keys(w['d1c'],('descriptor','scope','admission'),'D1c scene authority')
        base.require(w['d1c']['descriptor']==data['capsule']['d1c'] and w['d1c']['descriptor']['phase'] in ('atomic','deterministic'),'D1c scene descriptor differs')
    scene_limits(w['action'],s['cpuSeconds'],s['fileBytes'])
    scene_record(w['script'],1024*1024);scene_record(w['request'],4*1024*1024)
    base.require(pathlib.Path(w['script']['path']).name=='spatial_gpu_child.py','scene must use the frozen scientific child')
    base.require(type(w['inputs'])is list and 1<=len(w['inputs'])<=64,'scene input count differs')
    for rec in w['inputs']:scene_record(rec)
    base.require(sum(r['byteLength'] for r in w['inputs'])<=1024**3,'scene input aggregate exceeds original policy')
    source_paths=[r['path'] for r in w['inputs']]
    hashes=[r['sha256'] for r in w['inputs']]
    base.require(len(source_paths)==len(set(source_paths)) and len(hashes)==len(set(hashes)),'duplicate scene input identity')
    base.require(type(w['outputs'])is list and 1<=len(w['outputs'])<=(28 if oracle_orient else 46 if topology else 17 if capacity else 29 if d3 else 27),'scene output count differs')
    for rec in [*w['outputs'],w['telemetry']]:
        base.keys(rec,('path','basename'),'scene output');p=base.absolute(rec['path'])
        base.require(type(rec['basename'])is str and p.name==rec['basename'] and p.name not in ('.','..'),'scene output basename differs')
    outputs=[r['path'] for r in w['outputs']];writes=[*outputs,w['telemetry']['path']]
    base.require(len(writes)==len(set(writes)) and not set(writes)&set([*source_paths,w['script']['path'],w['request']['path']]),'scene input/output paths overlap')
    base.require(len({str(pathlib.Path(p).parent) for p in writes})==1,'scene outputs must use original Runner destination')
    base.require(type(s['writeFiles'])is list and sorted(s['writeFiles'])==sorted(writes),'scene write grants differ')
    base.require(type(s['readFiles'])is list and all(p in s['readFiles'] for p in [*source_paths,w['script']['path'],w['request']['path'],*outputs]),'scene exact read or self-hash grants missing')
    base.require(w['telemetry']['path'] not in s['readFiles'],'scene telemetry must remain write-only')
    argv=[s['executable'],'-I','-B',w['script']['path'],w['request']['path'],str(pathlib.Path(outputs[0]).parent)]
    for rec in sorted(w['inputs'],key=lambda r:r['sha256']):argv.extend([rec['sha256'],rec['path']])
    base.require(s['argv']==argv,'scene argv differs from exact input/output authority')
    return w


def inherited_rlimits(config):
    runtime=runtime_data(config)
    if runtime['purpose'] not in (SCENE_PURPOSE,'spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):return base.RLIMITS
    import resource
    spec=runtime['spec']
    if runtime['purpose'] in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
        base.require(type(spec['cpuSeconds']) is int and 1<=spec['cpuSeconds']<=120
                     and type(spec['fileBytes']) is int and 1<=spec['fileBytes']<=32*1024*1024,
                     'D1 inherited limits exceed frozen diagnostic bounds')
    return tuple((key,spec['cpuSeconds'] if key==resource.RLIMIT_CPU else spec['fileBytes'] if key==resource.RLIMIT_FSIZE else value) for key,value in base.RLIMITS)


def runtime_environment(config):
    spec=runtime_data(config)['spec']
    return {'PATH':'/usr/bin:/bin','LC_ALL':'C','LANG':'C','OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1','MKL_NUM_THREADS':'1','RAYON_NUM_THREADS':'1','CUDA_VISIBLE_DEVICES':'0','PYTHONNOUSERSITE':'1','PYTHONDONTWRITEBYTECODE':'1','CUDA_HOME':'/nonexistent/forensics-no-compiler','CUDA_MODULE_LOADING':'EAGER','CUDA_CACHE_DISABLE':'1','TORCH_EXTENSIONS_DIR':'/nonexistent/forensics-no-build-cache','TORCHINDUCTOR_CACHE_DIR':spec['runtimeCacheDirectory']['path'],'TRITON_CACHE_DIR':'/nonexistent/forensics-no-build-cache','HOME':'/nonexistent/forensics-no-home','LD_LIBRARY_PATH':':'.join(spec['runtimeLibraryPath']),'TORCHINDUCTOR_FORCE_DISABLE_CACHES':'1'}


def load_verified(name,record):
    base.validate_record(record)
    raw=base.read_bytes(record['path'],1024*1024)
    base.require(len(raw)==record['byteLength'] and hashlib.sha256(raw).hexdigest()==record['sha256'],'probe dependency changed')
    module=types.ModuleType(name);module.__file__=record['path'];module.__package__=''
    exec(compile(raw,record['path'],'exec'),module.__dict__)
    sys.modules[name]=module
    return module


def verify_disabled_cache(spec):
    cache=spec.get('runtimeCacheDirectory')
    base.require(isinstance(cache,dict) and set(cache)=={'path','device','inode','uid','mode','empty'} and cache['empty'] is True,'disabled cache identity missing')
    path=pathlib.Path(cache['path'])
    base.require(path.is_absolute() and str(path) in spec['readDirs'],'disabled cache outside exact inventory')
    # The qualified user namespace maps only host owner 1000 to inner UID0.
    base.require(cache['uid']==1000 and os.getuid()==0 and pathlib.Path('/proc/self/uid_map').read_text().split()==['0','1000','1'],'disabled cache owner mapping changed')
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        base.require((info.st_dev,info.st_ino,info.st_uid,stat.S_IMODE(info.st_mode))==(cache['device'],cache['inode'],0,cache['mode']) and not cache['mode']&0o077 and not os.listdir(fd),'disabled runtime cache changed or is not empty/private')
    finally:os.close(fd)


def install_filesystem(context):
    runtime=context['approvedGpuRuntime'];spec=runtime['spec']
    verify_disabled_cache(spec)
    # Exact previously approved CUDA character nodes. Entropy is READ_FILE only.
    base.require([d['path'] for d in spec['devices']]==['/dev/nvidia0','/dev/nvidiactl','/dev/nvidia-uvm'],'GPU device closure changed')
    for record in spec['devices']:
        st=os.lstat(record['path'])
        base.require(stat.S_ISCHR(st.st_mode) and os.major(st.st_rdev)==record['major'] and os.minor(st.st_rdev)==record['minor'],'CUDA device identity changed')
    entropy=spec['runtimeEntropy']
    base.require(entropy=={'schema':'forensic-runtime-entropy/v1','policySource':'spatial_gpu_runtime.entropy_dependency/v1','getrandom':'existing-allowed','device':{'path':'/dev/urandom','type':'character','major':1,'minor':9,'access':'read-only','landlockAccess':'READ_FILE'}},'entropy dependency changed')
    st=os.lstat('/dev/urandom')
    base.require(stat.S_ISCHR(st.st_mode) and os.major(st.st_rdev)==1 and os.minor(st.st_rdev)==9,'entropy device changed')
    base.require(not any(p=='/' or p=='/dev' or p.startswith('/dev/') for p in spec['readFiles']+spec['readDirs']), 'entropy is sole explicit read-only device dependency')
    base.require(not any(pathlib.Path('/dev/urandom').is_relative_to(p) for p in spec['writeFiles']) and all(d['path']!='/dev/urandom' for d in spec['devices']), 'entropy overlaps writable/device grant')
    read_files=sorted(set([*spec['readFiles'],'/dev/urandom','/proc/self/maps','/proc/self/status']))
    if runtime['purpose']!=SCENE_PURPOSE:
        base.require(runtime['controls']['input']['path'] not in read_files and runtime['controls']['publicReadable']['path'] not in read_files,'denial input accidentally granted')
    context['sandbox'].restrict_filesystem(read_files,spec['readDirs'],spec['executable'],spec['writeFiles'],spec.get('loaders',[]),[d['path'] for d in spec['devices']])


def barrier(context):
    # Same missing-TID denial used by the qualified external status witness.
    libc=context['libc'];ctypes.set_errno(0)
    fd=libc.syscall(ctypes.c_long(56),ctypes.c_int(-100),ctypes.c_char_p(b'/proc/self/task/2147483647/comm'),ctypes.c_uint64(577),ctypes.c_uint64(0o666))
    if fd>=0:
        os.close(fd)
        raise RuntimeError('final-filter witness barrier unexpectedly granted')
    base.require(fd==-1 and ctypes.get_errno()==errno.EPERM,'final-filter witness barrier did not return original EPERM')


def observed_file(record,maximum):
    path=record['path'];fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        before=os.fstat(fd)
        base.require(stat.S_ISREG(before.st_mode) and before.st_nlink==1 and 0<=before.st_size<=maximum,'scene file is not a bounded regular leaf')
        sha=hashlib.sha256();size=0
        while True:
            chunk=os.read(fd,65536)
            if not chunk:break
            size+=len(chunk);base.require(size<=maximum,'scene file exceeds limit');sha.update(chunk)
        def stable(st):return (st.st_dev,st.st_ino,st.st_mode,st.st_uid,st.st_gid,st.st_nlink,st.st_size,st.st_mtime_ns,st.st_ctime_ns)
        base.require(stable(before)==stable(os.fstat(fd))==stable(os.stat(path,follow_symlinks=False)) and size==before.st_size,'scene file changed while hashing')
        result={'path':path,'sha256':sha.hexdigest(),'byteLength':size}
        if 'sha256' in record:base.require(result==record,'scene source bytes differ')
        return result
    finally:os.close(fd)


def finite_json(value,depth=0):
    base.require(depth<=64,'scientific JSON depth exceeded')
    if isinstance(value,float):base.require(math.isfinite(value),'non-finite scientific JSON')
    elif isinstance(value,dict):
        for v in value.values():finite_json(v,depth+1)
    elif isinstance(value,list):
        for v in value:finite_json(v,depth+1)


class SceneObservation:
    """Read-only Python-frame observer; never replaces a scientific operation."""
    def __init__(self,runtime,child,request):
        import time
        self.runtime=runtime;self.child=child;self.request=request;self.started=time.monotonic();self.fd=None
        self.rows=0;self.iterations=0;self.checkpoints=0;self.torch=None;self.reference=None
        self.codes={getattr(child,name).__code__:name for name in ('setup','train','snapshot') if hasattr(child,name)}
    def emit(self,kind,**fields):
        import time
        row={'schema':'forensic-spatial-observation/v1','kind':kind,'action':self.runtime['workload']['action'],
             'requestSha256':self.runtime['workload']['request']['sha256'],'elapsedSeconds':time.monotonic()-self.started,**fields}
        finite_json(row);raw=(json.dumps(row,sort_keys=True,separators=(',',':'),allow_nan=False)+'\n').encode()
        base.require(len(raw)<=16384 and self.rows<5010,'scene observation bound exceeded')
        offset=0
        while offset<len(raw):
            written=os.write(self.fd,raw[offset:]);base.require(written>0,'short scene observation write');offset+=written
        os.fsync(self.fd)
        self.rows+=1
    def trace(self,frame,event,arg):
        name=self.codes.get(frame.f_code)
        if name is None:return None
        if name=='setup' and event=='return' and isinstance(arg,tuple) and len(arg)==3:
            self.torch=arg[0];finite_json(arg[2]);self.reference=json.loads(json.dumps(arg[2],allow_nan=False))
        if name=='train' and event in ('line','return'):
            history=frame.f_locals.get('history',[])
            while self.iterations<len(history):
                row=history[self.iterations]
                base.require(row['iteration']==self.iterations+1 and self.iterations<5000,'scientific history observation lost order')
                cuda=frame.f_locals['torch'].cuda
                self.emit('iteration',iteration=dict(row),torchAllocatedBytes=cuda.memory_allocated(),torchReservedBytes=cuda.memory_reserved(),torchPeakAllocatedBytes=cuda.max_memory_allocated(),torchPeakReservedBytes=cuda.max_memory_reserved())
                self.iterations+=1
        if name=='snapshot' and event=='return' and isinstance(arg,tuple) and len(arg)==2:
            base.require(self.checkpoints<4,'checkpoint observation bound exceeded')
            self.emit('checkpoint',checkpoint=arg[1]);self.checkpoints+=1
        return self.trace
    def run(self,execute=None):
        runtime=self.runtime;w=runtime['workload'];spec=runtime['spec']
        path=w['telemetry']['path'];self.fd=os.open(path,os.O_WRONLY|os.O_APPEND|os.O_NOFOLLOW|os.O_CLOEXEC)
        primary=None;old_argv=sys.argv;old_trace=sys.gettrace()
        try:
            st=os.fstat(self.fd);base.require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_size==0 and stat.S_IMODE(st.st_mode)==0o600,'telemetry must be an empty precreated private leaf')
            self.emit('started');sys.argv=spec['argv'][3:];sys.settrace(self.trace)
            if execute is None:self.child.main()
            else:execute()
            sys.settrace(old_trace);sys.argv=old_argv
            base.require(self.torch is not None and self.reference is not None,'scientific setup reference was not observed')
            if w['action']=='gaussian-train':
                p=self.request['parameters']['policy']
                base.require(self.iterations==p['iterations'] and self.checkpoints==math.ceil(p['iterations']/p['checkpointEvery']),'scientific observation history is incomplete')
            self.torch.cuda.synchronize()
            outputs=[]
            for rec in w['outputs']:
                observed=observed_file(rec,spec['fileBytes']);base.require(observed['byteLength']>0,'scientific output is empty')
                suffix=pathlib.Path(rec['path']).suffix
                if suffix=='.npz' and w.get('schema')=='forensic-spatial-d1c-workload/v1' and rec['basename'] in {f'd1c-diagnostics-{i}.npz' for i in range(4)}:
                    import numpy as np
                    import zipfile
                    with zipfile.ZipFile(rec['path']) as archive:
                        members=archive.infolist()
                        base.require(1<=len(members)<=4096 and sum(x.file_size for x in members)<=128*1024**2 and len({x.filename for x in members})==len(members),'D1c tensor archive exceeds explicit bounds')
                        base.require(all('/' not in x.filename and chr(92) not in x.filename and '..' not in x.filename and x.filename.endswith('.npy') and not x.flag_bits&1 for x in members),'D1c tensor archive path differs')
                    with np.load(rec['path'],allow_pickle=False,max_header_size=4096) as arrays:
                        for key in arrays.files:base.require(arrays[key].dtype.kind in 'fiu' and arrays[key].ndim<=4 and np.isfinite(arrays[key]).all(),'D1c defined diagnostic tensor invalid')
                elif suffix=='.npz':self.child.io.load_arrays(rec['path'])
                elif suffix=='.json':finite_json(json.loads(base.read_bytes(rec['path'],spec['fileBytes'])))
                elif suffix=='.jsonl' and w.get('schema')=='forensic-spatial-d1c-workload/v1' and rec['basename']=='d1c-trajectory.jsonl':
                    rows=base.read_bytes(rec['path'],spec['fileBytes']).splitlines()
                    base.require(len(rows)==1000,'D1c trajectory is incomplete')
                    for line in rows:finite_json(json.loads(line))
                elif suffix=='.png':
                    with self.child.Image.open(rec['path']) as picture:picture.load()
                else:raise RuntimeError('unexpected scientific output type')
                # The audit must not silently describe bytes that changed while decoded.
                base.require(observed_file(rec,spec['fileBytes'])==observed,'scientific output changed during finite audit')
                outputs.append({'basename':rec['basename'],'sha256':observed['sha256'],'byteLength':observed['byteLength']})
            self.emit('completed',outputs=outputs,finiteOutputs=True)
            return {'runtime':self.reference,'cuda':{'synchronized':True},'outputs':outputs,
                    'telemetry':{'basename':w['telemetry']['basename'],'records':self.rows,'iterations':self.iterations,'checkpoints':self.checkpoints,'complete':True}}
        except BaseException as exc:
            primary=exc
            try:self.emit('failed',error={'type':type(exc).__name__,'message':str(exc)[:1000],'errno':getattr(exc,'errno',None)})
            except BaseException as failure:exc.observationError={'type':type(failure).__name__,'message':str(failure)[:1000]}
            raise
        finally:
            sys.settrace(old_trace);sys.argv=old_argv
            if self.fd is not None:
                fd=self.fd;self.fd=None
                try:os.close(fd)
                except BaseException as exc:
                    if primary is None:raise
                    primary.observationCloseError={'type':type(exc).__name__,'message':str(exc)[:1000]}


def scene_body(runtime):
    w=runtime['workload']
    observed_file(w['script'],1024*1024);observed_file(w['request'],4*1024*1024)
    for rec in w['inputs']:observed_file(rec,1024**3)
    request=json.loads(base.read_bytes(w['request']['path'],4*1024*1024))
    base.require(request['action']==w['action'] and request['gpuBudgetBytes']==8589934592,'scene request action/budget differs')
    by_sha={r['sha256']:r for r in w['inputs']};p=request['parameters']
    anchor=p['trainingSha256'] if w['action']=='gaussian-train' else p['stateSha256']
    base.require(anchor in by_sha,'scene primary input missing')
    data=json.loads(base.read_bytes(by_sha[anchor]['path'],4*1024*1024))
    expected={anchor,*(f['displaySha256'] for f in data['frames'])} if w['action']=='gaussian-train' else {anchor,data['tensors']['sha256']}
    base.require(set(by_sha)==expected,'scene input grants differ from train-only manifest or state-only renderer')
    for rec in [*w['outputs'],w['telemetry']]:
        st=os.stat(rec['path'],follow_symlinks=False)
        base.require(stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_size==0 and st.st_uid==os.getuid() and stat.S_IMODE(st.st_mode)==0o600,'scene output must be an empty precreated private leaf')
    child=load_verified('spatial_gpu_child',w['script'])
    observation=SceneObservation(runtime,child,request)
    if w.get('schema')=='forensic-spatial-d3-workload/v1':return d3_scene_body(runtime,child,request,observation,by_sha)
    if w.get('schema')=='forensic-spatial-capacity-workload/v1':return capacity_scene_body(runtime,child,request,observation,by_sha)
    if w.get('schema')=='forensic-spatial-oracle-orient-workload/v1':return oracle_orient_scene_body(runtime,child,request,observation,by_sha)
    if w.get('schema')=='forensic-spatial-topology-workload/v1':return topology_scene_body(runtime,child,request,observation,by_sha)
    if w.get('schema')!='forensic-spatial-d1c-workload/v1' or w['action']=='spatial-render':return observation.run()
    capsule=runtime['capsule'];d=capsule['d1c']
    records=[r for r in capsule['readFiles'] if pathlib.Path(r['path']).name=='spatial_d1c_probe.py']
    base.require(len(records)==1,'D1c transport source pin missing')
    adapter=load_verified('spatial_d1c_probe',records[0]);adapter.descriptor(capsule,verify=True)
    base.require(adapter.read_scope(d)==w['d1c']['scope'],'D1c scope projection differs')
    oracle=load_verified('spatial_d1c',d['oracle'])
    criteria=json.loads(adapter.read_record(d['criteria'],1024**2));build=json.loads(adapter.read_record(d['buildManifest'],1024**2))
    def execute():
        torch,gsplat,reference=child.setup(request)
        diagnostic=adapter.load_diagnostic(d['diagnosticExtension'])
        oracle.run_training(request,{sha:rec['path'] for sha,rec in by_sha.items()},pathlib.Path(w['outputs'][0]['path']).parent,
            diagnostic=diagnostic,criteria=criteria,build_manifest=build,mode=d['phase'],child=child,torch=torch,gsplat=gsplat,reference=reference,initial_path=d['inputs'][0]['path'])
    result=observation.run(execute)
    import numpy as np
    directory=pathlib.Path(w['outputs'][0]['path']).parent
    report=json.loads(base.read_bytes(directory/'d1c-training.json',1024**2))
    rows=[json.loads(line) for line in base.read_bytes(directory/'d1c-trajectory.jsonl',runtime['spec']['fileBytes']).splitlines()]
    from contextlib import ExitStack
    with ExitStack() as stack:
        arrays={f'd1c-diagnostics-{i}.npz':stack.enter_context(np.load(directory/f'd1c-diagnostics-{i}.npz',allow_pickle=False)) for i in range(4)}
        oracle.validate_training_outputs(request,report,arrays,rows)
    adapter.descriptor(capsule,verify=True)
    return result


def d3_scene_body(runtime,child,request,observation,by_sha):
    w=runtime['workload'];capsule=runtime['capsule'];d=capsule['d3']
    observed_file(d['freeze'],1024**2)
    frozen=json.loads(base.read_bytes(d['freeze']['path'],1024**2))
    base.require(frozen==w['d3']['freeze'] and request['parameters']['d3']==w['d3']['binding']
                 and request['parameters']['d3']['freezeSha256']==d['freeze']['sha256'],'D3 frozen authority differs')
    oracle=load_verified('spatial_d3',d['oracle'])
    helpers=[r for r in capsule['readFiles'] if pathlib.Path(r['path']).name=='spatial_d1c_probe.py']
    base.require(len(helpers)==1,'D3 native loader source pin missing')
    adapter=load_verified('spatial_d1c_probe',helpers[0])
    directory=pathlib.Path(w['outputs'][0]['path']).parent
    def execute():
        torch,gsplat,reference=child.setup(request)
        diagnostic=adapter.load_diagnostic(d['diagnosticExtension'])
        kwargs=dict(diagnostic=diagnostic,criteria=frozen['science'],build_manifest=frozen['buildManifest'],child=child,torch=torch,gsplat=gsplat,reference=reference)
        function=oracle.run_training if w['action']=='gaussian-train' else oracle.run_render
        function(request,{sha:rec['path'] for sha,rec in by_sha.items()},directory,**kwargs)
    result=observation.run(execute)
    if w['action']=='gaussian-train':
        report=json.loads(base.read_bytes(directory/'d3-training.json',1024**2))
        rows=json.loads(base.read_bytes(directory/'d3-observations.json',1024**2))
        oracle.validate_training_outputs(request,report,rows)
    else:
        report=json.loads(base.read_bytes(directory/'d3-render.json',1024**2))
        oracle.validate_render_outputs(request,report)
    observed_file(d['freeze'],1024**2)
    return result


def load_capacity_diagnostic(record):
    # A native module must use the extension loader, never the Python source
    # compiler. Hash the exact bounded file both before and after dlopen.
    import importlib.util
    observed_file(record,32*1024**2)
    spec=importlib.util.spec_from_file_location('spatial_capacity_native',record['path'])
    base.require(spec is not None and spec.loader is not None,'Capacity native loader unavailable')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    base.require(module.__file__==record['path'],'Capacity native loader selected another file')
    observed_file(record,32*1024**2)
    return module


def capacity_scene_body(runtime,child,request,observation,by_sha):
    w=runtime['workload'];capsule=runtime['capsule'];d=capsule['capacity']
    observed_file(d['freeze'],1024**2)
    frozen=json.loads(base.read_bytes(d['freeze']['path'],1024**2))
    base.require(frozen==w['capacity']['freeze'] and request['parameters']['capacity']==w['capacity']['binding']
                 and request['parameters']['capacity']['freezeSha256']==d['freeze']['sha256'],'Capacity frozen authority differs')
    oracle=load_verified('spatial_capacity',d['oracle'])
    directory=pathlib.Path(w['outputs'][0]['path']).parent
    def execute():
        torch,gsplat,reference=child.setup(request)
        diagnostic=load_capacity_diagnostic(d['diagnosticExtension'])
        kwargs=dict(diagnostic=diagnostic,criteria=frozen['science'],build_manifest=frozen['buildManifest'],child=child,torch=torch,gsplat=gsplat,reference=reference)
        function=oracle.run_training if w['action']=='gaussian-train' else oracle.run_render
        function(request,{sha:rec['path'] for sha,rec in by_sha.items()},directory,**kwargs)
    result=observation.run(execute)
    if w['action']=='gaussian-train':
        report=json.loads(base.read_bytes(directory/'capacity-training.json',1024**2))
        rows=json.loads(base.read_bytes(directory/'capacity-observations.json',1024**2))
        oracle.validate_training_outputs(request,report,rows)
    else:
        report=json.loads(base.read_bytes(directory/'capacity-render.json',1024**2))
        oracle.validate_render_outputs(request,report)
    observed_file(d['freeze'],1024**2)
    return result


def topology_scene_body(runtime,child,request,observation,by_sha):
    w=runtime['workload'];capsule=runtime['capsule'];d=capsule['topology']
    observed_file(d['freeze'],1024**2)
    frozen=json.loads(base.read_bytes(d['freeze']['path'],1024**2))
    base.require(frozen==w['topology']['freeze'] and request['parameters']['topology']==w['topology']['binding']
                 and request['parameters']['topology']['freezeSha256']==d['freeze']['sha256'],'Topology frozen authority differs')
    oracle=load_verified('spatial_topology',d['oracle'])
    directory=pathlib.Path(w['outputs'][0]['path']).parent
    def execute():
        torch,gsplat,reference=child.setup(request)
        diagnostic=load_capacity_diagnostic(d['diagnosticExtension'])
        kwargs=dict(diagnostic=diagnostic,criteria=frozen['science'],build_manifest=frozen['buildManifest'],child=child,torch=torch,gsplat=gsplat,reference=reference)
        function=oracle.run_training if w['action']=='gaussian-train' else oracle.run_render
        function(request,{sha:rec['path'] for sha,rec in by_sha.items()},directory,**kwargs)
    result=observation.run(execute)
    if w['action']=='gaussian-train':
        report=json.loads(base.read_bytes(directory/'topology-training.json',1024**2))
        event=json.loads(base.read_bytes(directory/'topology-event.json',1024**2))
        rows=[]
        for i in range(10):
            chunk=json.loads(base.read_bytes(directory/('topology-observations-%02d.json'%i),2*1024**2))
            base.require(type(chunk)is list,'Topology observation shard is not a row list')
            rows.extend(chunk)
        import contextlib
        import io
        import numpy as np
        names=[*('topology-window-%02d.npz'%i for i in range(10)),
               'topology-event-before.npz','topology-event-after.npz',
               *('topology-probe-%d.npz'%i for i in range(7))]
        with contextlib.ExitStack() as stack:
            arrays={name:stack.enter_context(np.load(io.BytesIO(base.read_bytes(directory/name,5*1024**2)),allow_pickle=False)) for name in names}
            oracle.validate_training_outputs(request,report,rows,event,arrays)
    else:
        report=json.loads(base.read_bytes(directory/'topology-render.json',1024**2))
        output=json.loads(base.read_bytes(directory/'render.json',1024**2))
        oracle.validate_render_outputs(request,report,output)
    observed_file(d['freeze'],1024**2)
    return result


def oracle_orient_scene_body(runtime,child,request,observation,by_sha):
    w=runtime['workload'];d=runtime['capsule']['oracleOrient'];b=request['parameters']['oracleOrient']
    base.keys(d,('schema','freezeSha256','oracle','bootstrap','trainingProjection','stageProjection','diagnosticExtension','inputs','geometryProjection'),'Oracle candidate descriptor')
    base.require(d['schema']=='forensic-spatial-oracle-orient-candidate/v1' and b==w['oracleOrient']['binding'] and b['freezeSha256']==d['freezeSha256'],'Oracle binding changed')
    observed_file(d['stageProjection'],1024**2);projection=json.loads(base.read_bytes(d['stageProjection']['path'],1024**2))
    base.require(projection['freezeSha256']==b['freezeSha256'] and projection['experimentId']==b['experimentId'],'Oracle TRAIN projection changed')
    use_geometry=b['arm'] in ('control','orient') and w['action']=='gaussian-train'
    use_preflight=b['arm']=='orient' and w['action']=='gaussian-train'
    base.require((d['geometryProjection'] is not None)==use_geometry,'Oracle geometry grant changed')
    oracle=load_verified('spatial_oracle_orient',d['oracle']);directory=pathlib.Path(w['outputs'][0]['path']).parent
    criteria=copy.deepcopy(projection['science'])
    if w['action']=='spatial-render':criteria['allowedViews']=copy.deepcopy(request['parameters']['views'])
    paths={sha:rec['path'] for sha,rec in by_sha.items()}
    if use_geometry:
        observed_file(d['geometryProjection'],1024**2);paths[d['geometryProjection']['sha256']]=d['geometryProjection']['path']
    preflight=w['oracleOrient']['preflight']
    base.require((preflight is not None)==use_preflight,'Oracle preflight dependency scope differs')
    if preflight is not None:
        base.keys(preflight,('scientificSha256','reports'),'Oracle preflight dependency')
        base.require(type(preflight['scientificSha256'])is str and len(preflight['scientificSha256'])==64 and len(preflight['reports'])==2,'Oracle preflight dependency identity differs')
    CONTROL_BRIDGE_SCIENTIFIC_SHA256='f1f370bbb96aa13bf4db2b3a3bc08b375ac42aacb360a4c91abbcc8e2bc843ca'
    def execute():
        torch,gsplat,reference=child.setup(request);diagnostic=load_capacity_diagnostic(d['diagnosticExtension'])
        kwargs=dict(diagnostic=diagnostic,criteria=criteria,build_manifest=projection['buildManifest'],child=child,torch=torch,gsplat=gsplat,reference=reference)
        if w['action']=='gaussian-train':
            kwargs['preflight_scientific_sha256']=preflight['scientificSha256'] if preflight else CONTROL_BRIDGE_SCIENTIFIC_SHA256
        (oracle.run_training if w['action']=='gaussian-train' else oracle.run_render)(request,paths,directory,**kwargs)
    result=observation.run(execute)
    if w['action']=='gaussian-train':
        report=json.loads(base.read_bytes(directory/'oracle-orient-training.json',1024**2));witness=json.loads(base.read_bytes(directory/'oracle-orient-witness.json',6*1024**2));rows=[]
        for i in range(10):rows.extend(json.loads(base.read_bytes(directory/('oracle-orient-observations-%02d.json'%i),2*1024**2)))
        import io
        import numpy as np
        with np.load(io.BytesIO(base.read_bytes(directory/'oracle-orient-arrays.npz',4*1024**2)),allow_pickle=False) as arrays:oracle.validate_training_outputs(request,report,rows,witness,arrays)
    else:
        report=json.loads(base.read_bytes(directory/'oracle-orient-render.json',1024**2));output=json.loads(base.read_bytes(directory/'render.json',1024**2))
        oracle.validate_render_outputs(request,report,output)
    observed_file(d['stageProjection'],1024**2)
    return result


def main(argv=None):
    args=sys.argv[1:] if argv is None else argv
    context=None;phase='arguments';result={'stage':'analyzer-cuda-result','purpose':PURPOSE,'pass':False,'broaderQualification':False}
    try:
        base.require(len(args)==2 and args[0].isdecimal(),'CUDA candidate invocation differs')
        config=json.loads(base.read_bytes(base.absolute(args[1]),65536))
        base.require(config.get('cpuDiagnosticMode')=='cuda-bootstrap','CPU diagnostics cannot select CUDA body')
        phase='runtime-identities';runtime=runtime_data(config)
        actual_purpose=runtime['purpose'];result.update(purpose=actual_purpose,actualPurpose=actual_purpose)
        scene=actual_purpose==SCENE_PURPOSE
        if scene:result.update(stage='analyzer-spatial-result',schema='forensic-spatial-workload-proof/v1',action=runtime['workload']['action'],requestSha256=runtime['workload']['request']['sha256'])
        else:
            load_verified('spatial_gpu_probe',runtime['helperModule'])
            probe=load_verified(PROBE_MODULES[actual_purpose],runtime['probeModule'])
            base.require(probe.PURPOSE==actual_purpose,'loaded probe purpose differs from the capsule')
        phase='final-image';context=base.prepare(config,int(args[0]));context['approvedGpuRuntime']=runtime
        phase='boundary';base.enforce(context)
        def save(proof):
            raw=json.dumps(proof,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
            base.require(len(raw)<=1024*1024,'CUDA proof exceeds bound')
            # Only the Runner's precreated authoritative output has write access.
            fd=os.open(runtime['spec']['writeFiles'][0],os.O_WRONLY|os.O_TRUNC|os.O_CLOEXEC|os.O_NOFOLLOW)
            try:
                offset=0
                while offset<len(raw):
                    written=os.write(fd,raw[offset:]);base.require(written>0,'short proof write');offset+=written
                os.fsync(fd)
            finally:os.close(fd)
        phase='pre-torch-witness';barrier(context)
        phase='spatial-workload' if scene else 'gsplat-bootstrap' if actual_purpose=='gsplat-bootstrap/v1' else 'cuda-bootstrap'
        if scene:result.update(scene_body(runtime))
        elif actual_purpose in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
            prefix='d1b' if actual_purpose=='spatial-d1b-oracle/v1' else 'd1'
            expected=['gpu-probe.json','d1c-gate.json','d1c-gate-0.npz','d1c-gate-1.npz'] if actual_purpose=='spatial-d1c-gate/v1' else ['gpu-probe.json',prefix+'-oracle.json',prefix+'-tensors.npz']
            base.require([pathlib.Path(p).name for p in runtime['spec']['writeFiles']]==expected,
                         'D1 output grants differ')
            base.require(all(p in runtime['spec']['readFiles'] for p in runtime['spec']['writeFiles'][1:]),
                         'D1 exact output self-hash grants missing')
            proof=probe.run(runtime['capsule'],runtime['controls'],save,
                            output_paths=runtime['spec']['writeFiles'][1:]);save(proof)
        else:proof=probe.run(runtime['capsule'],runtime['controls'],save);save(proof)
        phase='post-cuda-witness';barrier(context)
        result['pass']=True
        if not scene:result['proofSha256']=hashlib.sha256(json.dumps(proof,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()
    except BaseException as exc:
        result['failure']={'phase':phase,'type':type(exc).__name__,'message':str(exc),'errno':getattr(exc,'errno',None),'traceback':[{'file':f.f_code.co_filename,'line':line,'function':f.f_code.co_name} for f,line in traceback.walk_tb(exc.__traceback__)]}
        for key in ('observationError','observationCloseError'):
            if hasattr(exc,key):result['failure'][key]=getattr(exc,key)
    finally:
        if context is not None and context.get('transport') is not None:context['transport'].close()
        base.emit(result)
    return 0 if result['pass'] else 1

if __name__=='__main__':raise SystemExit(main())
