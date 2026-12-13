"""Additive GPU launch owner. Imports no torch/CUDA and starts no claim loop.

Only the existing forensic Runner calls this module, while its Cockpit worker
holds the shared heavy reservation. CPU sandbox code remains the default.
"""
import hashlib,json,os,pathlib,re,stat,subprocess,time
from protocol import GPU_PROFILE,Refusal,UUID,canonical,digest

PROFILE_ID='landlock-seccomp-gpu-sibling/v1'
DEVICE_PATHS=('/dev/nvidia0','/dev/nvidiactl','/dev/nvidia-uvm')
HOST_FLOOR_BYTES=8*1024**3
# Simultaneous 27-output gaussian-train set at N=131072 (seed 7 np.savez_compressed).
# Per-file max is optimizer-*.npz 20213747 < 32 MiB. Total 114307567 < 256 MiB - 4 MiB.
TRAIN_CHECKPOINT_SET_WORST_BYTES=114307567
PTXJIT_SONAME='libnvidia-ptxjitcompiler.so.1'
PTXJIT_CANDIDATES=(
    '/usr/lib/aarch64-linux-gnu/libnvidia-ptxjitcompiler.so.1',
    '/lib/aarch64-linux-gnu/libnvidia-ptxjitcompiler.so.1',
    '/usr/lib/x86_64-linux-gnu/libnvidia-ptxjitcompiler.so.1',
    '/lib/x86_64-linux-gnu/libnvidia-ptxjitcompiler.so.1',
)
PTXJIT_PARENTS=frozenset((
    '/usr/lib/aarch64-linux-gnu','/lib/aarch64-linux-gnu',
    '/usr/lib/x86_64-linux-gnu','/lib/x86_64-linux-gnu',
))

def entropy_dependency():
    """Pinned Torch's CPU generator reads eight bytes from this exact node.

    This is a read-file dependency, never a CUDA device/write/ioctl grant.
    O_PATH observes node identity without consuming or recording entropy.
    """
    path='/dev/urandom'
    fd=os.open(path,os.O_PATH|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        if not stat.S_ISCHR(info.st_mode) or (os.major(info.st_rdev),os.minor(info.st_rdev))!=(1,9):
            raise Refusal('entropy-dependency-refused','Exact /dev/urandom character device 1:9 required')
    finally:os.close(fd)
    return {'schema':'forensic-runtime-entropy/v1','policySource':'spatial_gpu_runtime.entropy_dependency/v1',
            'getrandom':'existing-allowed','device':{'path':path,'type':'character','major':1,'minor':9,'access':'read-only','landlockAccess':'READ_FILE'}}

def verify_runtime_entropy(value):
    expected=entropy_dependency()
    if canonical(value)!=canonical(expected):raise Refusal('entropy-dependency-refused','Runtime entropy dependency differs from the exact read-only policy')
    return expected

def apply_gpu_self_proc(spec):
    """Exact CUDA self procfs. Host /proc/<pid> stays ungranted.

    /proc/self/maps and /proc/self/status match candidate cuda_workload.
    /proc/self/task WRITE_FILE|TRUNCATE is the self thread-name (comm) grant;
    future CUDA worker TIDs appear under this directory. Not a host-proc walk.
    """
    for path in ('/proc/self/maps', '/proc/self/status'):
        if os.path.islink(path):
            raise Refusal('gpu-proc-refused', 'CUDA self proc grant cannot be a symlink')
        if path not in spec['readFiles']:
            spec['readFiles'] = [*spec['readFiles'], path]
    task = '/proc/self/task'
    if os.path.islink(task):
        raise Refusal('gpu-proc-refused', 'CUDA self task grant cannot be a symlink')
    if not pathlib.Path(task).is_dir():
        raise Refusal('gpu-proc-refused', 'CUDA self task directory is missing')
    if task in spec['readFiles'] or any(entry == '/proc' or entry.startswith('/proc/') and entry not in ('/proc/self/maps', '/proc/self/status') and entry != task for entry in spec['readFiles'] + spec['readDirs'] + spec['writeFiles']):
        extra = [entry for entry in spec['readFiles'] + spec['readDirs'] + spec['writeFiles'] if entry == '/proc' or (entry.startswith('/proc/') and entry not in ('/proc/self/maps', '/proc/self/status', task))]
        if extra:
            raise Refusal('gpu-proc-refused', 'CUDA self proc grant overlapped a broader /proc path')
    if task not in spec['writeFiles']:
        spec['writeFiles'] = [*spec['writeFiles'], task]
    return {'maps': '/proc/self/maps', 'status': '/proc/self/status', 'task': task}

def resolve_gpu_ptxjit_compiler(candidates=None, allowed_parents=None):
    """Resolved regular file of the driver PTX JIT compiler.

    GB10 sm_121 needs this inode for cuDNN GET engines and cuBLAS gemm.
    Grant the realpath regular file only. The .so.1 symlink stays unlisted;
    restrict_filesystem refuses symlinks. dlopen of the soname follows to
    this inode. Never a directory, never /tmp, never /proc, never EXECUTE.
    """
    rows=candidates if candidates is not None else PTXJIT_CANDIDATES
    parents=frozenset(allowed_parents) if allowed_parents is not None else PTXJIT_PARENTS
    found=[]
    for raw in rows:
        path=pathlib.Path(raw)
        if not path.exists():
            continue
        resolved=path.resolve()
        if resolved.is_symlink() or not resolved.is_file():
            raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler cannot be a symlink')
        info=resolved.stat()
        if not stat.S_ISREG(info.st_mode):
            raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler must be a regular file')
        if str(resolved.parent) not in parents:
            raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler escaped the driver library directory')
        if not resolved.name.startswith('libnvidia-ptxjitcompiler.so.') and resolved.name!=PTXJIT_SONAME:
            raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler name differs')
        found.append(str(resolved))
    unique=list(dict.fromkeys(found))
    if not unique:
        raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler is required')
    if len(unique)!=1:
        raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler resolved to multiple files')
    return unique[0]

def apply_gpu_ptxjit_compiler(spec, candidates=None, allowed_parents=None):
    """Exact READ_FILE of the driver PTX JIT compiler. No directory grant."""
    path=resolve_gpu_ptxjit_compiler(candidates, allowed_parents)
    if os.path.islink(path):
        raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler cannot be a symlink')
    for entry in spec['writeFiles']:
        if pathlib.Path(path)==pathlib.Path(entry) or pathlib.Path(path).is_relative_to(entry):
            raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler overlapped a writable filesystem scope')
    if any(row.get('path')==path for row in spec.get('devices',[])):
        raise Refusal('gpu-ptxjit-refused','Driver PTX JIT compiler must not receive device write/ioctl rights')
    if path not in spec['readFiles']:
        spec['readFiles']=[*spec['readFiles'],path]
    return {'path':path,'landlockAccess':'READ_FILE','soname':PTXJIT_SONAME}

def apply_runtime_entropy(spec):
    """Add exactly READ_FILE to the GPU launcher; never change CPU analyzers."""
    dependency=verify_runtime_entropy(spec.get('runtimeEntropy'))
    path=dependency['device']['path']
    for entry in spec['writeFiles']:
        if pathlib.Path(path).is_relative_to(entry):raise Refusal('entropy-dependency-refused','Entropy allowance overlaps writable filesystem scope')
    if any(row['path']==path for row in spec.get('devices',[])):
        raise Refusal('entropy-dependency-refused','Entropy must not receive device write/ioctl rights')
    if any(entry=='/dev' or entry.startswith('/dev/') or entry=='/' for entry in spec['readDirs']):
        raise Refusal('entropy-dependency-refused','Runtime entropy does not authorize device enumeration')
    if any(entry=='/dev' or entry.startswith('/dev/') or entry=='/' for entry in spec['readFiles']):
        raise Refusal('entropy-dependency-refused','Entropy must be the sole explicit read-only device dependency')
    spec['readFiles']=[*spec['readFiles'],path]
    return dependency

def _cpu_list(text):
    """Kernel CPU-list syntax, bounded before expanding any range."""
    if not isinstance(text,str) or len(text)>16384:raise ValueError('CPU list exceeds bound')
    text=text.strip()
    if not text:return []
    cpus=set()
    for part in text.split(','):
        if not re.fullmatch(r'[0-9]+(?:-[0-9]+)?',part):raise ValueError('Malformed CPU list')
        ends=[int(x) for x in part.split('-')];first,last=ends[0],ends[-1]
        if first>last or last>1048575 or last-first>=4096:raise ValueError('CPU range exceeds bound')
        values=set(range(first,last+1))
        if cpus&values or len(cpus|values)>4096:raise ValueError('Duplicate or oversized CPU list')
        cpus.update(values)
    return sorted(cpus)

def _cpu_values(values):
    if not isinstance(values,(list,tuple,set)) or not values or len(values)>4096 or any(type(v) is not int or not 0<=v<=1048575 for v in values) or len(set(values))!=len(values):
        raise ValueError('Malformed process CPU allocation')
    return sorted(values)

def resolve_effective_cpu_allocation(scope_path,requested_count,*,pid=None,cgroup_root=None,proc_root=None,get_affinity=None,systemd_effective=None):
    """Read-only allocation discovery. Never resets an inherited sched mask.

    Effective cgroup sets (leaf through root) and an optional already-verified
    systemd EffectiveCPUs observation can only narrow the process's kernel mask.
    A missing cpuset controller file is not a missing allocation. Malformed
    positive evidence or a vanished/replaced scope is never silently bypassed.
    """
    pid=os.getpid() if pid is None else pid
    cgroup_root=pathlib.Path('/sys/fs/cgroup') if cgroup_root is None else cgroup_root
    proc_root=pathlib.Path('/proc') if proc_root is None else proc_root
    get_affinity=os.sched_getaffinity if get_affinity is None else get_affinity
    result={'schema':'forensic-cpu-allocation/v1','status':'unavailable','cgroupVersion':None,'scopePath':scope_path,'processId':pid,
            'requestedCount':requested_count,'hierarchy':[],'processAffinity':{'source':None,'state':'unavailable','cpus':None},
            'systemdAffinity':None,'source':None,'authority':None,'effectiveCpus':[],'effectiveCount':0,'selectedCpus':[],
            'appliedCpus':None,'appliedCount':None,'reason':None}
    def fail(status,reason):
        result['status']=status;result['reason']=reason;return result
    if type(requested_count) is not int or not 1<=requested_count<=64 or type(pid) is not int or pid<1:
        return fail('malformed','Invalid CPU allocation request')
    if not isinstance(scope_path,str) or not scope_path.startswith('/') or '..' in scope_path.split('/') or '//' in scope_path or len(scope_path)>4096:
        return fail('malformed','Invalid scope path')
    root=cgroup_root/scope_path.lstrip('/')
    try:
        if proc_cgroup(pid,proc_root)!=scope_path:return fail('disappeared','Process left its recorded scope')
        result['cgroupVersion']=2
        before=root.stat()
        if not stat.S_ISDIR(before.st_mode):return fail('malformed','Scope is not a directory')
        ancestors=[root]
        while ancestors[-1]!=cgroup_root:
            if len(ancestors)>=64 or cgroup_root not in ancestors[-1].parents:return fail('malformed','Invalid scope hierarchy')
            ancestors.append(ancestors[-1].parent)
        sets=[]
        for directory in ancestors:
            row={'path':str(directory),'state':'missing','cpus':None};result['hierarchy'].append(row)
            try:text=(directory/'cpuset.cpus.effective').read_text()
            except FileNotFoundError:continue
            except PermissionError:row['state']='unreadable';continue
            cpus=_cpu_list(text);row.update(state='present' if cpus else 'empty',cpus=cpus)
            if cpus:sets.append((str(directory/'cpuset.cpus.effective'),set(cpus)))
        try:
            cpus=_cpu_values(get_affinity(pid));source='sched_getaffinity'
        except (OSError,NotImplementedError,AttributeError) as exc:
            if isinstance(exc,ProcessLookupError):
                result['processAffinity']['state']='disappeared'
                return fail('disappeared','Process disappeared during affinity discovery')
            try:text=(proc_root/str(pid)/'status').read_text()
            except FileNotFoundError:
                if proc_cgroup(pid,proc_root)!=scope_path:return fail('disappeared','Process left its recorded scope')
                return fail('unavailable','Process status affinity is unavailable')
            lines=[line.partition(':')[2] for line in text.splitlines() if line.startswith('Cpus_allowed_list:')]
            if len(lines)!=1:return fail('unavailable','Process CPU allocation is not available')
            cpus=_cpu_values(_cpu_list(lines[0]));source='/proc/pid/status'
        result['processAffinity']={'source':source,'state':'present','cpus':cpus}
        effective=set(cpus)
        for _,allowed in sets:effective&=allowed
        if systemd_effective is not None:
            if not isinstance(systemd_effective,dict) or set(systemd_effective)!={'source','scopePath','cpus'} or systemd_effective['source']!='systemd.EffectiveCPUs' or systemd_effective['scopePath']!=scope_path:
                return fail('malformed','Systemd affinity observation is not for this exact scope')
            manager_cpus=_cpu_values(systemd_effective['cpus']);effective&=set(manager_cpus)
            result['systemdAffinity']={**systemd_effective,'cpus':manager_cpus}
        after=root.stat()
        if (before.st_dev,before.st_ino)!=(after.st_dev,after.st_ino) or proc_cgroup(pid,proc_root)!=scope_path:
            return fail('disappeared','Scope identity changed during affinity discovery')
        result.update(source=sets[0][0] if sets else 'systemd.EffectiveCPUs' if systemd_effective is not None else source,
                      authority='kernel-cgroup-and-process-intersection' if sets or systemd_effective is not None else 'kernel-process-affinity',
                      effectiveCpus=sorted(effective),effectiveCount=len(effective))
        if len(effective)<requested_count:return fail('insufficient','Inherited effective CPU allocation is narrower than the declared request')
        result.update(status='resolved',selectedCpus=sorted(effective)[:requested_count])
        return result
    except FileNotFoundError:return fail('disappeared','Process or scope disappeared during affinity discovery')
    except (ValueError,Refusal) as exc:return fail('malformed',str(exc))
    except OSError as exc:return fail('unavailable','CPU allocation observation unavailable: '+str(exc))

def write_cpu_allocation(path,allocation):
    """One precreated controller-owned proof; no analyzer write permission."""
    encoded=canonical(allocation).encode()
    if len(encoded)>65536:raise Refusal('gpu-cpu-unavailable','CPU allocation proof exceeds64KiB')
    fd=os.open(path,os.O_WRONLY|os.O_NONBLOCK|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        before=os.fstat(fd)
        if not stat.S_ISREG(before.st_mode) or before.st_uid!=os.getuid() or stat.S_IMODE(before.st_mode)&0o077 or before.st_size!=0 or before.st_nlink!=1:
            raise Refusal('gpu-cpu-unavailable','CPU allocation proof is not an empty private regular file')
        with os.fdopen(os.dup(fd),'wb') as output:
            output.write(encoded);output.flush();os.fsync(output.fileno())
        current=os.stat(path,follow_symlinks=False)
        if (current.st_dev,current.st_ino,current.st_size)!=(before.st_dev,before.st_ino,len(encoded)):
            raise Refusal('gpu-cpu-unavailable','CPU allocation proof identity changed')
    finally:os.close(fd)

def apply_gpu_sandbox(spec):
    import resource,signal,sandbox
    if spec['gpuProfile']!=GPU_PROFILE:raise Refusal('gpu-profile-refused','Unknown GPU profile')
    scope=spec['gpuScope'];group=proc_cgroup(os.getpid())
    if group!=scope['controlGroup'] or not group.endswith('/app.slice/'+scope_name(scope['attemptId'])):raise Refusal('gpu-scope-refused','Child scope changed before isolation')
    root=pathlib.Path('/sys/fs/cgroup')/group.lstrip('/')
    for key,value in [('memory.max',spec['ramBytes']),('memory.swap.max',0),('pids.max',GPU_PROFILE['maxTasks'])]:
        if (root/key).read_text().strip()!=str(value):raise Refusal('gpu-scope-refused','Child kernel bound changed')
    if device_records()!=spec['devices']:raise Refusal('gpu-device-refused','Exact device nodes changed before launch')
    verify_disabled_cache(spec)
    lib=sandbox.load_seccomp();libc=sandbox._libc()
    if libc.prctl(1,signal.SIGKILL,0,0,0)!=0 or os.getppid()!=spec['parentPid']:raise Refusal('gpu-parent-refused','GPU parent changed')
    if libc.prctl(4,0,0,0,0)!=0:raise Refusal('gpu-scope-refused','Process dump denial failed')
    resource.setrlimit(resource.RLIMIT_CORE,(0,0))
    for key,value in [(resource.RLIMIT_AS,GPU_PROFILE['addressSpaceBytes']),(resource.RLIMIT_CPU,spec['cpuSeconds']),(resource.RLIMIT_FSIZE,spec['fileBytes']),(resource.RLIMIT_NOFILE,128)]:resource.setrlimit(key,(value,value))
    allocation=resolve_effective_cpu_allocation(group,spec['threads'])
    if allocation['status']=='resolved':
        try:
            # Discovery never changes affinity. Enforcement only narrows the
            # inherited mask and records the actual kernel readback before exec.
            if not set(allocation['selectedCpus'])<=os.sched_getaffinity(0):raise ValueError('Inherited affinity narrowed before enforcement')
            os.sched_setaffinity(0,allocation['selectedCpus'])
            applied=sorted(os.sched_getaffinity(0));allocation.update(appliedCpus=applied,appliedCount=len(applied))
            if applied!=allocation['selectedCpus']:raise ValueError('Kernel CPU affinity readback differs')
        except (OSError,ValueError) as exc:allocation.update(status='unavailable',reason=str(exc))
    write_cpu_allocation(spec['affinityProofPath'],allocation)
    if allocation['status']!='resolved':raise Refusal('gpu-cpu-'+allocation['status'],allocation['reason'])
    os.umask(0o077)
    apply_runtime_entropy(spec)
    apply_gpu_self_proc(spec)
    apply_gpu_ptxjit_compiler(spec)
    sandbox.restrict_filesystem(spec['readFiles'],spec['readDirs'],spec['executable'],spec['writeFiles'],spec.get('loaders',[]),[d['path'] for d in spec['devices']])
    sandbox.restrict_gpu_syscalls(lib)

def command(argv):
    """Fixed controller commands only; never receives an analyzer argv."""
    value=subprocess.run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=5,check=False,env={'PATH':'/usr/bin:/bin','LC_ALL':'C','XDG_RUNTIME_DIR':'/run/user/'+str(os.getuid()),'DBUS_SESSION_BUS_ADDRESS':'unix:path=/run/user/'+str(os.getuid())+'/bus'})
    if len(value.stdout)+len(value.stderr)>65536 or value.returncode:raise Refusal('gpu-scope-unavailable','User-manager or device settlement observation failed')
    return value.stdout.decode('utf8',errors='strict')

def scope_name(attempt_id):
    if not isinstance(attempt_id,str) or not UUID.fullmatch(attempt_id):raise Refusal('gpu-scope-refused','Invalid scope attempt identity')
    return 'zb-forensics-gpu-'+attempt_id+'.scope'

def manager_properties(name,call=command):
    if not name.startswith('zb-forensics-gpu-') or not name.endswith('.scope') or not UUID.fullmatch(name[len('zb-forensics-gpu-'):-len('.scope')]):raise Refusal('gpu-scope-refused','Foreign scope')
    fields=('LoadState','ActiveState','ControlGroup','InvocationID','MemoryMax','MemorySwapMax','TasksMax','RuntimeMaxUSec')
    raw=call(['/usr/bin/systemctl','--user','show',name,'--property='+','.join(fields)])
    result={}
    for line in raw.splitlines():
        key,sep,value=line.partition('=')
        if not sep or key not in fields or key in result:raise Refusal('gpu-scope-refused','Malformed user-manager observation')
        result[key]=value
    return result

def create_scope(record,limits,call=command,*,additional_processes=()):
    name=record['unit'];identity=record['process']
    if name!=scope_name(record['attemptId']):raise Refusal('gpu-scope-refused','Scope belongs to a different attempt')
    # No retry: a timeout can mean the manager accepted creation. The child
    # gate stays closed; the caller retains the durable intended scope owner.
    existing=manager_properties(name,call)
    if existing.get('LoadState')!='not-found':raise Refusal('gpu-scope-conflict','Scope name already exists; execution will not be replayed')
    extra=list(additional_processes)
    if len(extra)>1 or any(not isinstance(p,dict) or set(p)!={'pid','startTicks','bootId'} or type(p['pid']) is not int or p['pid']<=1 or p['pid']==identity['pid'] for p in extra):raise Refusal('gpu-scope-refused','Invalid extra trusted participant')
    if extra and record.get('participantProcesses')!=[{'role':'bootstrap','process':identity},{'role':'helper','process':extra[0]}]:raise Refusal('gpu-scope-refused','Candidate scope participants lack exact durable identity binding')
    args=['/usr/bin/busctl','--user','call','org.freedesktop.systemd1','/org/freedesktop/systemd1','org.freedesktop.systemd1.Manager','StartTransientUnit','ssa(sv)a(sa(sv))',name,'fail','7',
          'PIDs','au',str(1+len(extra)),str(identity['pid']),*[str(p['pid']) for p in extra],'Slice','s','app.slice','MemoryMax','t',str(limits['ramBytes']),
          'MemorySwapMax','t','0','TasksMax','t',str(limits['gpuProfile']['maxTasks']),
          'RuntimeMaxUSec','t',str(limits['timeoutSeconds']*1000000),'Description','s','Cockpit forensic GPU attempt '+record['attemptId'],'0']
    call(args)

def proc_cgroup(pid,proc_root=pathlib.Path('/proc')):
    value=(proc_root/str(pid)/'cgroup').read_text().strip()
    if not value.startswith('0::/') or '\n' in value or '..' in value:raise Refusal('gpu-scope-refused','Unified exact process cgroup required')
    return value[3:]

def verify_scope(record,limits,identity_reader,call=command,cgroup_root=pathlib.Path('/sys/fs/cgroup'),proc_root=pathlib.Path('/proc')):
    if identity_reader(record['process']['pid'])!=record['process']:raise Refusal('gpu-scope-refused','Gated child identity changed')
    for participant in record.get('participantProcesses',[]):
        if identity_reader(participant['process']['pid'])!=participant['process']:raise Refusal('gpu-scope-refused','Gated candidate participant identity changed')
    props=manager_properties(record['unit'],call)
    group=props.get('ControlGroup','')
    controller=proc_cgroup(os.getpid(),proc_root)
    if not group.endswith('/app.slice/'+record['unit']) or group.startswith(controller+'/') or group==controller or proc_cgroup(record['process']['pid'],proc_root)!=group:
        raise Refusal('gpu-scope-refused','GPU child is not in its distinct sibling scope')
    for participant in record.get('participantProcesses',[]):
        if proc_cgroup(participant['process']['pid'],proc_root)!=group:raise Refusal('gpu-scope-refused','Candidate participant is outside the exact scope')
    if props.get('ActiveState')!='active' or not re.fullmatch('[a-f0-9]{32}',props.get('InvocationID','')) or set(props['InvocationID'])=={'0'}:raise Refusal('gpu-scope-refused','Scope activation is not verified')
    expected={'memory.max':limits['ramBytes'],'memory.swap.max':0,'pids.max':limits['gpuProfile']['maxTasks']}
    root=cgroup_root/group.lstrip('/')
    for filename,value in expected.items():
        raw=(root/filename).read_text().strip()
        if raw!=str(value):raise Refusal('gpu-scope-refused','Kernel scope resource bound differs: '+filename)
    for key,value in [('MemoryMax',limits['ramBytes']),('MemorySwapMax',0),('TasksMax',limits['gpuProfile']['maxTasks'])]:
        if props.get(key)!=str(value):raise Refusal('gpu-scope-refused','Manager resource bound differs')
    # The manager prints RuntimeMaxUSec as a human-readable duration, so its
    # positive numerical value is separately read through typed D-Bus.
    typed=call(['/usr/bin/busctl','--user','get-property','org.freedesktop.systemd1','/org/freedesktop/systemd1/unit/'+record['unit'].replace('-','_2d').replace('.','_2e'),'org.freedesktop.systemd1.Scope','RuntimeMaxUSec']).strip()
    if typed!='t '+str(limits['timeoutSeconds']*1000000):raise Refusal('gpu-scope-refused','Scope deadline differs')
    for ancestor in root.parents:
        if ancestor==cgroup_root.parent:break
        for filename,value in [('memory.max',limits['ramBytes']),('pids.max',limits['gpuProfile']['maxTasks'])]:
            path=ancestor/filename
            if path.exists():
                raw=path.read_text().strip()
                if raw!='max' and (not raw.isdecimal() or int(raw)<value):raise Refusal('gpu-scope-refused','Ancestor would retain a smaller controller limit')
    return {**record,'phase':'scope-ready','controlGroup':group,'invocationId':props['InvocationID'],'kernel':{'memoryMaxBytes':limits['ramBytes'],'memorySwapMaxBytes':0,'maxTasks':limits['gpuProfile']['maxTasks'],'runtimeMaxUsec':limits['timeoutSeconds']*1000000},'deviceBudgetEnforcement':'application telemetry and guardian watchdog; no kernel VRAM cap claimed'}

def wait_scope(record,limits,identity_reader,deadline_seconds=3):
    deadline=time.monotonic()+deadline_seconds
    while True:
        try:return verify_scope(record,limits,identity_reader)
        except (OSError,Refusal):
            if identity_reader(record['process']['pid'])!=record['process'] or time.monotonic()>=deadline:raise
            # StartTransientUnit's acknowledgement precedes asynchronous job
            # completion. Only exact-unit observations repeat; creation never does.
            time.sleep(.025)

def stop_scope(record,call=command):
    # Killing the whole exact scope is required even if the original PID exited.
    props=manager_properties(record['unit'],call)
    if props.get('LoadState')=='not-found':return
    if record.get('invocationId') and props.get('InvocationID')!=record['invocationId']:raise Refusal('gpu-scope-refused','Scope invocation identity changed')
    call(['/usr/bin/systemctl','--user','kill','--kill-whom=all','--signal=KILL',record['unit']])

def scope_settled(record,identity_reader,call=command,cgroup_root=pathlib.Path('/sys/fs/cgroup'),*,observation=None):
    observed=observation if observation is not None else {}
    observed.update(observedAt=time.time(),manager=None,processIdentity=None,cgroupEvents=None,deviceProcessIds=None,scopeMissing=None,settled=False)
    if not record:observed['settled']=True;return True
    observed['processIdentity']=identity_reader(record['process']['pid'])
    if observed['processIdentity']==record['process']:return False
    if 'participantProcesses' in record:
        observed['participantIdentities']=[]
        for participant in record['participantProcesses']:
            actual=identity_reader(participant['process']['pid'])
            observed['participantIdentities'].append({'role':participant['role'],'expectedProcess':participant['process'],'observedProcess':actual})
        if any(row['observedProcess']==row['expectedProcess'] for row in observed['participantIdentities']):return False
    props=manager_properties(record['unit'],call)
    observed['manager']={key:props.get(key) for key in ('LoadState','ActiveState','ControlGroup','InvocationID')}
    observed['scopeMissing']=props.get('LoadState')=='not-found'
    if props.get('LoadState')!='not-found':
        if record.get('invocationId') and props.get('InvocationID')!=record['invocationId']:return False
        group=props.get('ControlGroup') or record.get('controlGroup')
        if group:
            path=cgroup_root/group.lstrip('/')/'cgroup.events'
            if path.exists():
                observed['cgroupEvents']=path.read_text()
                if 'populated 0' not in observed['cgroupEvents'].splitlines():return False
        if props.get('ActiveState') not in ('inactive','failed'):return False
    # nvidia-smi is an external read by the trusted controller. It is never
    # made available to an analyzer. Missing/unparseable evidence keeps hold.
    pids=call(['/usr/bin/nvidia-smi','--query-compute-apps=pid','--format=csv,noheader,nounits']).strip()
    if any(not line.strip().isdigit() for line in pids.splitlines()):return False
    observed['deviceProcessIds']=[int(line.strip()) for line in pids.splitlines()]
    owned_pids={record['process']['pid'],*[p['process']['pid'] for p in record.get('participantProcesses',[])]}
    observed['settled']=not owned_pids.intersection(observed['deviceProcessIds'])
    return observed['settled']

def host_available_bytes():
    for line in pathlib.Path('/proc/meminfo').read_text().splitlines():
        if line.startswith('MemAvailable:'):
            fields=line.split()
            if len(fields)==3 and fields[1].isdigit() and fields[2]=='kB':return int(fields[1])*1024
    raise Refusal('gpu-memory-unavailable','Unified host memory observation unavailable')

def observe_resources(scope,previous=None,*,cgroup_root=pathlib.Path('/sys/fs/cgroup'),read_host=host_available_bytes,at=None):
    """Bounded aggregates only. Kernel charge is NOT total CUDA/device memory."""
    root=cgroup_root/scope['controlGroup'].lstrip('/');at=time.time() if at is None else at
    def number(name,optional=False):
        try:raw=(root/name).read_text().strip()
        except FileNotFoundError:
            if optional:return None
            raise
        if not raw.isdecimal():raise Refusal('gpu-accounting-unavailable','Malformed kernel accounting: '+name)
        return int(raw)
    current=number('memory.current');peak=number('memory.peak',True);tasks=number('pids.current');task_peak=number('pids.peak',True);host=read_host()
    prior=previous or {};high=lambda key,value: max(prior.get(key) or 0,value) if value is not None else prior.get(key)
    return {'scope':'sampled exact sibling cgroup charges and host MemAvailable; CUDA driver allocations may be outside this cgroup',
            'samples':prior.get('samples',0)+1,'firstObservedAt':prior.get('firstObservedAt',at),'lastObservedAt':at,
            'memoryCurrentBytes':current,'sampledMaxMemoryCurrentBytes':high('sampledMaxMemoryCurrentBytes',current),'kernelMemoryPeakBytes':high('kernelMemoryPeakBytes',peak),
            'pidsCurrent':tasks,'sampledMaxPidsCurrent':high('sampledMaxPidsCurrent',tasks),'kernelPidsPeak':high('kernelPidsPeak',task_peak),
            'hostAvailableBytes':host,'minimumObservedHostAvailableBytes':min(prior.get('minimumObservedHostAvailableBytes',host),host),
            'gpuUtilization':None,'gpuUtilizationReason':'Not measured; no per-iteration nvidia-smi sampling',
            'samplingError':None,
            'lastSampleBeforeScopeDisappearance':False}

def device_records():
    result=[]
    for path in DEVICE_PATHS:
        info=os.lstat(path)
        if not stat.S_ISCHR(info.st_mode):raise Refusal('gpu-device-refused','Required exact CUDA device is not a character node')
        result.append({'path':path,'major':os.major(info.st_rdev),'minor':os.minor(info.st_rdev)})
    return result

def host_fingerprint():
    tools={}
    for name in ('busctl','systemctl','nvidia-smi'):
        path=pathlib.Path('/usr/bin')/name;h=hashlib.sha256()
        with path.open('rb') as source:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):raise Refusal('gpu-controller-refused','Controller executable is not a regular file')
            for block in iter(lambda:source.read(65536),b''):h.update(block)
        tools[name]=h.hexdigest()
    return {'kernel':os.uname().release,'driverVersionSha256':hashlib.sha256(pathlib.Path('/proc/driver/nvidia/version').read_bytes()).hexdigest(),'devices':device_records(),'controllerToolsSha256':tools}

def validate_entropy_proof(entropy,tool):
    required=('urandomWriteDenied','urandomReadWriteDenied','randomWriteDenied','unrelatedDeviceDenied','deviceEnumerationDenied','devMemDenied')
    if not isinstance(entropy,dict) or set(entropy)!={'dependency','observed','checks'} or canonical(entropy.get('dependency'))!=canonical(verify_runtime_entropy(tool.get('runtimeEntropy'))) or canonical(entropy.get('observed'))!=canonical({'getrandomBytes':16,'urandomBytes':8}) or set(entropy.get('checks',{}))!=set(required) or any(entropy['checks'][key] is not True for key in required):
        raise Refusal('qualification-refused','Exact read-only entropy proof is incomplete')

V2_GPU_CHILD_SHA256='b359b24ac85f41b5d762e127f4a8c6ee0caeb28ddc639030035db4241b7bae7f'
V2_TRAIN_HELPER_SHA256='a479849ea39568e39173b041c8d27863eef5e1930a540137e81ca1ecd4ae0583'
V3_GPU_CHILD_SHA256='a36542495e839e9135714aa0ea50e76e5e88d24bffbb5bea2df1ea34d472bd13'
V3_TRAIN_HELPER_SHA256='e0369445aaa329ecbf5655a5bc62709e48c2b194b0f080cab409fed93d350581'
HISTORICAL_V1_GPU_CHILD_SHA256='d5ac04234f8ed11d5d944d71b9fe0cec5d984a523fbaaaf400172aaf812a83e5'
GSPLAT_PIN_COMMIT='512d366b67073d77ca099ede742683c165dfc23b'
GSPLAT_PIN_VERSION='1.6.0'
F5_BOUNDED_RECIPE={
    'recipeId':'f5-bounded-3dgs/v2','policy':'gaussian-train-policy/v2','iterations':7000,
    'initialGaussians':32768,'maxGaussians':131072,'checkpointEvery':2000,'shDegree':0,
    'densification':'default-strategy-bounded-v2','initialization':'train-ray-knn-v2',
    'loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2',
}
F5_BOUNDED_RECIPE_V3={
    'recipeId':'f5-bounded-3dgs/v3','policy':'gaussian-train-policy/v3','iterations':7000,
    'initialGaussians':32768,'maxGaussians':131072,'checkpointEvery':2000,'shDegree':0,
    'densification':'default-strategy-prospective-budget-v3','initialization':'train-ray-knn-v2',
    'loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2',
}
CAPACITY_GPU_CHILD_SHA256='f928e04634c5d0d2cbfa0499631368d8b936df44087824026f8e57a323aa4951'
F5_CAPACITY_RECIPE={
    'recipeId':'f5-capacity-d2/v1','policy':'gaussian-train-policy/v3','iterations':7000,
    'initialGaussians':32768,'maxGaussians':196608,'checkpointEvery':2000,'shDegree':0,
    'densification':'default-strategy-prospective-budget-v3','initialization':'train-ray-knn-v2',
    'loss':'masked-l1-ssim-v2','optimizer':'adam-per-family-v2',
}
V2_PROBE_OPERATIONS=(
    'pythonV2ChildImported','torchImported','cudaInitialized','gb10Visible','gsplatImported',
    'defaultStrategyApi','spatialTrainV2Imported','v2DispatchReachable','v2InitShapes',
    'sh0Accepted','perFamilyOptimizer','maskedL1SsimCallable','boundedDefaultStrategyCallable',
    'rasterBackwardUpdate','finiteState','resourceAccounting','authorizedOutputReread',
)
V3_PROBE_OPERATIONS=(
    'pythonV3ChildImported','torchImported','cudaInitialized','gb10Visible','gsplatImported',
    'defaultStrategyApi','spatialTrainV3Imported','v3DispatchReachable','v3InitShapes',
    'sh0Accepted','perFamilyOptimizer','maskedL1SsimCallable','prospectiveBudgetCallable',
    'rasterBackwardUpdate','finiteState','resourceAccounting','authorizedOutputReread',
    'v3InitializationReachable','deterministicBudgetSelection','hardCapHoldsAfterGrow',
    'optimizerAlignedAfterBoundedGrow','ninetyPercentFreezeReachable','exactGroupedConv2d',
    'stockOpsDuplicateSplitRemove','applyCountCapsAbsent','tinyCudaKernel','ptxJitProductionPath',
    'hostProcDenied','historicalOutputDenied',
)
CAPACITY_PROBE_OPERATIONS=(
    'characterizationChildImported','recipeDiscriminatorSelectsCapacityChild','productionV3SelectsProductionChild',
    'torchImported','cudaInitialized','gb10Visible','gsplatPinned',
    'characterizationPolicyAccepts196608','productionV3Rejects196608','characterizationShapeAcceptsNAbove131072',
    'prospectiveDensificationCallable','ninetyPercentThresholdFromSelectedCap','growStopStep4000',
    'hardCapFromSelectedCap','noPostGrowthTruncation','productionLossCallable','exactGroupedConv2d',
    'raster','backward','optimizerUpdate','outputWrite','outputReread','ptxJitPath','rlimit32MiB',
    'checkpointPreflightAccepts196608','preflightRefuses262144FileByteCap','preflightRefuses524288Envelope',
    'externalNetworkDenied','unixStreamDenied','hostProcDenied','foreignDeviceDenied',
    'unauthorizedSiblingReadDenied','historicalOutputDenied','finiteState',
    'characterizationChildStandaloneUnderPythonI','characterizationChildCapsuleBootstrap','noSysPathBroadening',
    'spatialCapacityPinnedLoad','spatialGpuProductionHelperPinnedLoad','spatialTrainV3PinnedLoad',
)

def validate_probe(proof,tool):
    # CUDA bootstrap evidence never qualifies the spatial execution profile.
    # Preserve the original full-reference reader, including old receipts.
    checks=('networkDenied','unixNetworkDenied','foreignReadDenied','ungrantedInputDenied','compilerExecDenied','cacheWriteDenied','foreignDeviceDenied')
    if not isinstance(proof,dict) or proof.get('schema')!='forensic-gpu-probe/v1' or proof.get('success') is not True:raise Refusal('qualification-refused','GPU probe is not complete')
    if set(proof.get('checks',{}))!=set(checks) or any(proof['checks'][key] is not True for key in checks):raise Refusal('qualification-refused','GPU hostile checks are incomplete')
    validate_entropy_proof(proof.get('entropy',{}),tool)
    runtime=proof.get('runtime',{})
    try:cpus=_cpu_values(runtime.get('cpuAffinity'))
    except ValueError:raise Refusal('qualification-refused','GPU probe CPU affinity is missing or malformed')
    if len(cpus)!=2 or runtime['cpuAffinity']!=cpus:raise Refusal('qualification-refused','GPU probe CPU affinity differs from the declared two CPUs')
    if runtime.get('computeCapability')!=[12,1] or runtime.get('prebuiltExtensionSha256')!=tool['prebuiltExtension']['sha256'] or runtime.get('deviceMemoryBudgetBytes')!=GPU_PROFILE['deviceMemoryBudgetBytes']:raise Refusal('qualification-refused','GPU runtime witness differs from the installed profile')
    for key in ('maxMemoryAllocatedBytes','maxMemoryReservedBytes'):
        if type(runtime.get(key)) is not int or not 0<runtime[key]<=GPU_PROFILE['deviceMemoryBudgetBytes']:raise Refusal('qualification-refused','GPU memory measurement missing or outside budget')
    if not isinstance(proof.get('reference'),dict) or proof['reference'].get('success') is not True:raise Refusal('qualification-refused','Reference forward/gradient proof is incomplete')
    # Extra keys are legal on forensic-gpu-probe/v1. Require the frozen v2
    # identity only when a proof actually carries the v2 PR5 fields. Historical
    # full-reference receipts and stripped limited-bootstrap bases omit them
    # and must keep the original reader. gsplatIdentity is shared by v2 and v3.
    if any(key in proof for key in ('v2Implementation','v2Probe')):
        ident=proof.get('v2Implementation')
        required_ident={'spatialGpuChildSha256':V2_GPU_CHILD_SHA256,'spatialTrainV2Sha256':V2_TRAIN_HELPER_SHA256,'analyzerVersion':'1','gpuProfileId':GPU_PROFILE['id'],**F5_BOUNDED_RECIPE}
        if not isinstance(ident,dict) or any(ident.get(k)!=v for k,v in required_ident.items()):raise Refusal('qualification-refused','v2 implementation identity is missing or differs from the frozen child')
        if ident.get('spatialGpuChildSha256')==HISTORICAL_V1_GPU_CHILD_SHA256:raise Refusal('qualification-refused','Probe bound the historical v1 GPU child')
        gsplat_id=proof.get('gsplatIdentity')
        if not isinstance(gsplat_id,dict) or gsplat_id.get('version')!=GSPLAT_PIN_VERSION or gsplat_id.get('sourceCommit')!=GSPLAT_PIN_COMMIT:raise Refusal('qualification-refused','gsplat identity differs from the frozen pin')
        v2_probe=proof.get('v2Probe')
        ops=v2_probe.get('operations') if isinstance(v2_probe,dict) else None
        if not isinstance(v2_probe,dict) or v2_probe.get('success') is not True or not isinstance(ops,dict) or any(ops.get(key) is not True for key in V2_PROBE_OPERATIONS):raise Refusal('qualification-refused','v2 runtime probe operations are incomplete')
    if any(key in proof for key in ('v3Implementation','v3Probe')):
        ident=proof.get('v3Implementation')
        required_ident={'spatialGpuChildSha256':V3_GPU_CHILD_SHA256,'spatialTrainV3Sha256':V3_TRAIN_HELPER_SHA256,'spatialTrainV2Sha256':V2_TRAIN_HELPER_SHA256,'analyzerVersion':'1','gpuProfileId':GPU_PROFILE['id'],**F5_BOUNDED_RECIPE_V3}
        if not isinstance(ident,dict) or any(ident.get(k)!=v for k,v in required_ident.items()):raise Refusal('qualification-refused','v3 implementation identity is missing or differs from the frozen child')
        if ident.get('spatialGpuChildSha256') in (HISTORICAL_V1_GPU_CHILD_SHA256,V2_GPU_CHILD_SHA256):raise Refusal('qualification-refused','Probe bound a sealed prior GPU child')
        gsplat_id=proof.get('gsplatIdentity')
        if not isinstance(gsplat_id,dict) or gsplat_id.get('version')!=GSPLAT_PIN_VERSION or gsplat_id.get('sourceCommit')!=GSPLAT_PIN_COMMIT:raise Refusal('qualification-refused','gsplat identity differs from the frozen pin')
        v3_probe=proof.get('v3Probe')
        ops=v3_probe.get('operations') if isinstance(v3_probe,dict) else None
        if not isinstance(v3_probe,dict) or v3_probe.get('success') is not True or not isinstance(ops,dict) or any(ops.get(key) is not True for key in V3_PROBE_OPERATIONS):raise Refusal('qualification-refused','v3 runtime probe operations are incomplete')
    if any(key in proof for key in ('capacityImplementation','capacityProbe')):
        ident=proof.get('capacityImplementation')
        required_ident={'spatialGpuCapacityChildSha256':CAPACITY_GPU_CHILD_SHA256,'spatialGpuChildSha256':V3_GPU_CHILD_SHA256,'spatialTrainV3Sha256':V3_TRAIN_HELPER_SHA256,'spatialTrainV2Sha256':V2_TRAIN_HELPER_SHA256,'analyzerVersion':'1','gpuProfileId':GPU_PROFILE['id'],**F5_CAPACITY_RECIPE}
        if not isinstance(ident,dict) or any(ident.get(k)!=v for k,v in required_ident.items()):raise Refusal('qualification-refused','capacity implementation identity is missing or differs from the characterization child')
        if ident.get('spatialGpuChildSha256')!=V3_GPU_CHILD_SHA256:raise Refusal('qualification-refused','capacity probe bound a non-production GPU child as production')
        if ident.get('spatialGpuCapacityChildSha256') in (HISTORICAL_V1_GPU_CHILD_SHA256,V2_GPU_CHILD_SHA256,V3_GPU_CHILD_SHA256):raise Refusal('qualification-refused','capacity probe bound a production or sealed GPU child as the characterization child')
        gsplat_id=proof.get('gsplatIdentity')
        if not isinstance(gsplat_id,dict) or gsplat_id.get('version')!=GSPLAT_PIN_VERSION or gsplat_id.get('sourceCommit')!=GSPLAT_PIN_COMMIT:raise Refusal('qualification-refused','gsplat identity differs from the frozen pin')
        cap_probe=proof.get('capacityProbe')
        ops=cap_probe.get('operations') if isinstance(cap_probe,dict) else None
        if not isinstance(cap_probe,dict) or cap_probe.get('success') is not True or not isinstance(ops,dict) or any(ops.get(key) is not True for key in CAPACITY_PROBE_OPERATIONS):raise Refusal('qualification-refused','capacity runtime probe operations are incomplete')

def verify_disabled_cache(data):
    cache=data.get('runtimeCacheDirectory')
    if not isinstance(cache,dict) or set(cache)!={'path','device','inode','uid','mode','empty'} or cache['empty'] is not True:raise Refusal('tool-drift','Disabled runtime cache identity is missing')
    path=pathlib.Path(cache['path'])
    if not path.is_absolute() or str(path) not in data['readDirs']:raise Refusal('tool-drift','Disabled runtime cache is outside exact directory inventory')
    fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        info=os.fstat(fd)
        actual={'device':info.st_dev,'inode':info.st_ino,'uid':info.st_uid,'mode':stat.S_IMODE(info.st_mode)}
        if actual!={k:cache[k] for k in actual} or info.st_uid!=os.getuid() or actual['mode']&0o077 or os.listdir(fd):raise Refusal('tool-drift','Disabled runtime cache changed or is not empty/private')
    finally:os.close(fd)

class SpatialEnvironment:
    """Read-only startup inventory. No model imports, driver calls or probes."""
    def __init__(self,path,read_json,hash_file):
        self.reason='Spatial GPU environment has not been explicitly provisioned';self.tool=None;self.environment=None;self.checked=[];self.qualification=None;self.scene_admission=None;self.d1c_admission=None;self.research_admission=None
        if not path:return
        try:
            data=read_json(path)
            if not isinstance(data,dict) or data.get('schema')!='forensics-spatial-environment/v1':raise ValueError('Unknown spatial environment schema')
            for key in ('executable','prebuiltExtension','script','probeScript','referenceProbe'):
                rec=data.get(key)
                if not rec or hash_file(rec['path'])!=(rec['sha256'],rec['byteLength']):raise ValueError('Spatial executable, prebuilt extension or script identity is missing/changed')
            records=[data[k] for k in ('executable','prebuiltExtension','script','probeScript','referenceProbe')]+data['readFiles']+data.get('directoryFiles',[])
            for rec in records:
                if hash_file(rec['path'])!=(rec['sha256'],rec['byteLength']):raise ValueError('Spatial capsule file drift')
                self.checked.append((rec['path'],os.stat(rec['path'],follow_symlinks=False)))
            if any(not pathlib.Path(p).is_absolute() or pathlib.Path(p).is_symlink() for p in data['readDirs']):raise ValueError('Spatial read directory is not exact')
            if not isinstance(data.get('runtimeLibraryPath'),list) or not data['runtimeLibraryPath'] or any(p not in data['readDirs'] or ':' in p for p in data['runtimeLibraryPath']):raise ValueError('Spatial runtime library path is outside exact directory inventory')
            verify_disabled_cache(data)
            verify_runtime_entropy(data.get('runtimeEntropy'))
            if 'probePurpose' in data:
                if data['probePurpose'] not in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1','spatial-d1c-scene/v1'):raise ValueError('Unknown restricted probe purpose')
                if data['probePurpose']=='gsplat-bootstrap/v1':
                    from spatial_gsplat_probe import identity
                    identity(data)
                if data['probePurpose']=='spatial-d1-oracle/v1':
                    from spatial_gsplat_probe import identity
                    from spatial_d1_probe import descriptor
                    identity(data);descriptor(data,verify=True)
                if data['probePurpose']=='spatial-d1b-oracle/v1':
                    from spatial_gsplat_probe import identity
                    from spatial_d1b_probe import descriptor
                    identity(data);descriptor(data,verify=True)
                if data['probePurpose'] in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
                    from spatial_gsplat_probe import identity
                    from spatial_d1c_probe import descriptor
                    identity(data);descriptor(data,verify=True)
                from spatial_candidate_bundle import PinnedBundle
                with PinnedBundle(data['candidateRuntime']) as bundle:
                    for name in bundle.records:
                        path=bundle.root/name;self.checked.append((str(path),os.stat(path,follow_symlinks=False)))
                helper=data.get('denialProbeHelpers')
                if not helper or hash_file(helper['path'])!=(helper['sha256'],helper['byteLength']):raise ValueError('Pinned denial helper identity differs')
                self.checked.append((helper['path'],os.stat(helper['path'],follow_symlinks=False)))
            self.tool=data;self.environment=digest(data);self.reason=None
        except (OSError,ValueError,KeyError,TypeError,Refusal) as exc:self.reason=str(exc)
    def unchanged(self):
        if self.tool:
            verify_disabled_cache(self.tool)
            verify_runtime_entropy(self.tool.get('runtimeEntropy'))
            if self.tool.get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
                from spatial_candidate_bundle import PinnedBundle
                with PinnedBundle(self.tool['candidateRuntime']):pass
        for path,old in self.checked:
            now=os.stat(path,follow_symlinks=False)
            if (old.st_dev,old.st_ino,old.st_size,old.st_mtime_ns,old.st_ctime_ns)!=(now.st_dev,now.st_ino,now.st_size,now.st_mtime_ns,now.st_ctime_ns):raise Refusal('tool-drift','Spatial runtime changed')
    def qualified(self,implementation):
        q=self.qualification
        # Historical proof cannot qualify a missing or refused current environment.
        if not isinstance(self.tool,dict) or not self.tool or self.reason is not None or not self.environment or not isinstance(q,dict):return False
        try:
            self.unchanged();validate_probe(q['probe'],self.tool)
            return q.get('environmentSha256')==self.environment and q.get('implementationSha256')==implementation and q.get('profile')==GPU_PROFILE and q.get('host')==host_fingerprint()
        except (OSError,ValueError,KeyError,TypeError,Refusal):return False
    def scene_admitted(self,implementation,action):
        if action not in ('gaussian-train','spatial-render'):return False
        if (self.tool or {}).get('probePurpose') in ('spatial-d1c-gate/v1','spatial-d1c-scene/v1'):
            from spatial_d1c_admission import admitted
            return admitted(self,implementation,action,host_fingerprint())
        # Historical full-profile qualifications keep their original contract.
        if self.qualified(implementation):return True
        try:
            from spatial_scene_admission import admitted
            return admitted(self,implementation,action,host_fingerprint())
        except (OSError,ValueError,KeyError,TypeError,Refusal):return False
    def research_admitted(self,implementation):
        from research_scene import admission_valid
        return admission_valid(self,implementation,host_fingerprint())
