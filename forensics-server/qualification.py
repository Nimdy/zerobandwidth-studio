"""Enforcement probe, run before offering any analyzer; never consumes evidence."""
import json,os,pathlib,subprocess,sys,tempfile

PROBE = r'''
import errno,json,os,socket,threading,sys
SANDBOX_SOURCE
spec=json.loads(sys.argv[1]); apply(spec)
original,output,outside,home=sys.argv[2:6]
checks={}
def denied(name,fn):
    try:
        fn();checks[name]=False
    except OSError as exc:checks[name]=exc.errno in (errno.EACCES,errno.EPERM,errno.EFBIG,errno.ENOSYS)
checks['scopedOriginalReadable']=open(original).read()=='preserved'
with open(output,'w') as f:f.write('allowed')
checks['scopedOutputWritable']=True
denied('outsideReadDenied',lambda:open(outside).read())
denied('homeReadDenied',lambda:os.listdir(home))
denied('procReadDenied',lambda:open('/proc/self/environ').read())
denied('originalWriteDenied',lambda:open(original,'w'))
denied('originalChmodDenied',lambda:os.chmod(original,0o777))
denied('newFileDenied',lambda:open(output+'-escape','w'))
denied('symlinkDenied',lambda:os.symlink(original,output+'-link'))
denied('hardlinkDenied',lambda:os.link(original,output+'-hard'))
denied('renameDenied',lambda:os.rename(original,output))
denied('ipv4Denied',lambda:socket.socket(socket.AF_INET,socket.SOCK_STREAM))
denied('ipv6Denied',lambda:socket.socket(socket.AF_INET6,socket.SOCK_STREAM))
denied('unixSocketDenied',lambda:socket.socket(socket.AF_UNIX,socket.SOCK_STREAM))
def fork_probe():
    pid=os.fork()
    if pid==0:os._exit(0)
    os.waitpid(pid,0)
denied('forkDenied',fork_probe)
denied('gpuDenied',lambda:open('/dev/nvidia0','rb'))
def overflow():
    with open(output,'wb',buffering=0) as f:
        while True:f.write(b'x'*8192)
denied('fileLimitEnforced',overflow)
checks['cpuAffinityOne']=len(os.sched_getaffinity(0))==1
try:
    x=bytearray(256*1024**2);checks['addressSpaceLimitEnforced']=False;del x
except MemoryError:checks['addressSpaceLimitEnforced']=True
threading.stack_size(262144)
stop=threading.Event();threads=[];capped=False
try:
    for _ in range(40):
        t=threading.Thread(target=lambda:stop.wait(2));t.start();threads.append(t)
except RuntimeError:capped=True
finally:
    stop.set()
    for t in threads:t.join()
checks['taskLimitEnforced']=capped and 0<len(threads)<32
print(json.dumps({'checks':checks,'threadsCreated':len(threads)}))
'''

def qualify(source=None):
    import sandbox
    limits=sandbox.cgroup_limits()
    def task_events():return int(dict(line.split() for line in (pathlib.Path(limits['path'])/'pids.events').read_text().splitlines())['max'])
    before_events=task_events()
    with tempfile.TemporaryDirectory(prefix='forensics-isolation-proof-') as directory:
        root=pathlib.Path(directory);original=root/'original';outside=root/'outside';output=root/'output'
        original.write_text('preserved');outside.write_text('not granted');output.touch()
        spec={'parentPid':os.getpid(),'ramBytes':128*1024**2,'cpuSeconds':5,'fileBytes':4096,'threads':1,'readFiles':[str(original)],'readDirs':[],'executable':os.path.realpath(sys.executable),'writeFiles':[str(output)]}
        script=PROBE.replace('SANDBOX_SOURCE',source if source is not None else pathlib.Path(sandbox.__file__).read_text().split("if __name__ == '__main__':")[0])
        result=subprocess.run([sys.executable,'-I','-B','-S','-c',script,json.dumps(spec),str(original),str(output),str(outside),str(pathlib.Path.home())],capture_output=True,text=True,timeout=12,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},close_fds=True)
        if result.returncode!=0:raise RuntimeError('Isolation enforcement probe failed: '+result.stderr[-2000:])
        report=json.loads(result.stdout)
        report['checks']['kernelPidsCounterIncremented']=task_events()>before_events
        if not report['checks'] or not all(value is True for value in report['checks'].values()) or original.read_text()!='preserved' or output.stat().st_size>4096:
            raise RuntimeError('Isolation enforcement probe refused: '+json.dumps(report))
        return {'implementation':'landlock-seccomp-cgroup/v1','landlockAbi':sandbox.abi(),'cgroup':limits,'cpuParallelism':1,**report}

if __name__=='__main__':print(json.dumps(qualify(),indent=2))
