"""Private CPU-only fresh-proc and analyzer authority diagnostic. No GPU imports."""
import array,ctypes,errno,stat,fcntl,hashlib,json,os,pathlib,re,resource,select,signal,socket,struct,subprocess,sys,time,traceback
ROOT=pathlib.Path(__file__).absolute().parent
sys.path.insert(0,str(ROOT))
import trusted_helper
LIBC=ctypes.CDLL(None,use_errno=True)
LIBC.mount.argtypes=[ctypes.c_char_p,ctypes.c_char_p,ctypes.c_char_p,ctypes.c_ulong,ctypes.c_char_p]
LIBC.mount.restype=ctypes.c_int
LIBC.setns.argtypes=[ctypes.c_int,ctypes.c_int]
LIBC.setns.restype=ctypes.c_int
FLAGS=0x10000000|0x20000000|0x00020000|0x40000000|0x08000000
NAMES=['user','pid','pid_for_children','mnt','net','ipc']

def fixture_path():return '/proc'

def mount_unescape(value):
 if re.search(r'\\(?![0-7]{3})',value):raise ValueError('malformed mountinfo escape')
 return re.sub(r'\\([0-7]{3})',lambda m:chr(int(m.group(1),8)),value)

def parse_mountinfo(raw):
 rows=[];seen=set()
 for line in raw.splitlines():
  left,sep,right=line.partition(' - ');a=left.split();b=right.split()
  if not sep or len(a)<6 or len(b)!=3:raise ValueError('malformed mountinfo record')
  ident=int(a[0]);parent=int(a[1])
  if ident<=0 or parent<0 or ident in seen or re.fullmatch(r'[0-9]+:[0-9]+',a[2]) is None:raise ValueError('malformed mount identity')
  seen.add(ident);optional=a[6:];tags={}
  for value in optional:
   if value=='unbindable':
    if value in tags:raise ValueError('duplicate unbindable tag')
    tags[value]=True;continue
   name,colon,number=value.partition(':')
   if not colon or name not in ['shared','master','propagate_from'] or not number.isdigit() or int(number)<=0 or name in tags:raise ValueError('unknown or malformed propagation tag')
   tags[name]=int(number)
  if 'unbindable' in tags and any(k in tags for k in ['master','shared','propagate_from']):raise ValueError('inconsistent propagation tags')
  if 'propagate_from' in tags and 'master' not in tags:raise ValueError('propagate_from without master')
  state='shared-slave' if 'shared' in tags and 'master' in tags else 'shared' if 'shared' in tags else 'slave' if 'master' in tags else 'unbindable' if 'unbindable' in tags else 'private'
  point=mount_unescape(a[4]);root=mount_unescape(a[3])
  nsfs_root=b[0]=='nsfs' and re.fullmatch(r'(?:mnt|net|pid|user|ipc|uts|cgroup|time):\[[1-9][0-9]*\]',root) is not None
  if not point.startswith('/') or not (root.startswith('/') or nsfs_root):raise ValueError('invalid mountinfo root or nonabsolute mountpoint')
  rows.append({'mountId':ident,'parentId':parent,'device':a[2],'root':root,'mountPoint':point,'mountOptions':a[5].split(','),'optional':optional,'propagationTags':tags,'propagation':state,'fsType':b[0],'source':mount_unescape(b[1]),'superOptions':b[2].split(',')})
 if not rows:raise ValueError('empty mountinfo')
 return rows

def covering_mount(rows,path):
 candidates=[r for r in rows if r['mountPoint']=='/' or path==r['mountPoint'] or path.startswith(r['mountPoint'].rstrip('/')+'/')]
 if not candidates:raise ValueError('uncovered mount path')
 if len({r['mountPoint'] for r in candidates})!=len(candidates):raise ValueError('ambiguous stacked covering ancestor')
 length=max(len(r['mountPoint']) for r in candidates);best=[r for r in candidates if len(r['mountPoint'])==length]
 if len(best)!=1:raise ValueError('ambiguous stacked mountpoint')
 return best[0]

def describe_mountinfo(raw,namespace):
 rows=parse_mountinfo(raw)
 covers={k:covering_mount(rows,path) for k,path in [('root','/'),('proc','/proc'),('fixture',fixture_path())]}
 return {'namespace':namespace,'raw':raw,'sha256':hashlib.sha256(raw.encode()).hexdigest(),'rows':rows,**covers,'outwardSafe':all('shared' not in row['propagationTags'] for row in covers.values()),'scope':'No shared covering mount at root, proc or fixed fixture; slave still accepts inbound events.'}

def mount_snapshot(pid='self'):
 root='/proc/'+str(pid);raw=pathlib.Path(root+'/mountinfo').read_text()
 return describe_mountinfo(raw,os.readlink(root+'/ns/mnt'))

def mount_views_agree(observed,reported,external_autofs=None,exceptions=None):
 if observed['namespace']!=reported['namespace']:return False
 for view in [observed,reported]:
  if view!=describe_mountinfo(view['raw'],view['namespace']):return False
 if observed==reported:return True
 if external_autofs is None or exceptions is None or external_autofs['namespace']!=observed['namespace']:return False
 if len(observed['rows'])!=len(reported['rows']):return False
 inherited={r['mountId']:r for r in external_autofs['rows']};witnesses=[]
 for parent_row,child_row in zip(observed['rows'],reported['rows']):
  if parent_row==child_row:continue
  if parent_row['fsType']!='autofs' or child_row['fsType']!='autofs' or inherited.get(parent_row['mountId'])!=parent_row:return False
  parent_pgrp=[v for v in parent_row['superOptions'] if v.startswith('pgrp=')];child_pgrp=[v for v in child_row['superOptions'] if v.startswith('pgrp=')]
  if len(parent_pgrp)!=1 or re.fullmatch(r'pgrp=[1-9][0-9]*',parent_pgrp[0]) is None or child_pgrp!=['pgrp=0']:return False
  adjusted={**child_row,'superOptions':[parent_pgrp[0] if v=='pgrp=0' else v for v in child_row['superOptions']]}
  if adjusted!=parent_row:return False
  witnesses.append({'mountId':parent_row['mountId'],'mountPoint':parent_row['mountPoint'],'field':'autofs superOptions pgrp','hostValue':parent_pgrp[0],'privatePid1Value':'pgrp=0','basis':'Same pre-fork inherited mount and external automounter; autofs show_options uses pid_vnr.','hostRawSha256':observed['sha256'],'childRawSha256':reported['sha256']})
 if not witnesses:return False
 exceptions.extend(witnesses);return True

def checked(value,operation):
 if value<0:raise OSError(ctypes.get_errno(),operation)
 return value

def read_status(path='/proc/self/status'):
 return {k:v.strip() for k,v in (x.split(':',1) for x in pathlib.Path(path).read_text().splitlines() if ':' in x)}

class NamespaceObservationError(RuntimeError):
 def __init__(self,state,phase,name,reason,error_number=None):
  super().__init__(state+': '+phase+' '+name+': '+reason)
  self.state=state;self.phase=phase;self.name=name;self.errno=error_number

def namespaces(root,phase):
 if phase not in ['original','pending-first-child','child-exists']:raise ValueError('unknown namespace observation phase')
 links={}
 for name in NAMES:
  path=str(root)+'/ns/'+name
  try:value=os.readlink(path)
  except FileNotFoundError as exc:
   if name=='pid_for_children' and phase=='pending-first-child':links[name]=None;continue
   state='namespace-unexpectedly-lost' if phase=='child-exists' else 'unexpected-missing-namespace'
   raise NamespaceObservationError(state,phase,name,path,exc.errno) from exc
  kind='pid' if name=='pid_for_children' else name
  if re.fullmatch(kind+r':\[[1-9][0-9]*\]',value) is None:raise NamespaceObservationError('malformed-namespace-identity',phase,name,repr(value))
  links[name]=value
 if phase=='pending-first-child' and links['pid_for_children'] is not None:raise NamespaceObservationError('unexpected-resolved-before-first-child',phase,'pid_for_children',links['pid_for_children'])
 if phase=='original' and links['pid_for_children']!=links['pid']:raise NamespaceObservationError('unexpected-original-pending-namespace',phase,'pid_for_children',repr(links))
 state={'original':'not-created','pending-first-child':'expected-pending','child-exists':'resolved'}[phase]
 return {'namespaces':links,'pidNamespaceState':{'phase':phase,'state':state,'identity':links['pid_for_children'],'expectedErrno':errno.ENOENT if state=='expected-pending' else None}}

def identity(pid,phase='original'):
 root=pathlib.Path('/proc')/str(pid);s=read_status(str(root/'status'));raw=(root/'stat').read_text();tail=raw[raw.rindex(')')+2:].split()
 return {'hostPid':pid,'startTicks':int(tail[19]),'parentHostPid':int(tail[1]),'NSpid':[int(x) for x in s['NSpid'].split()],'NStgid':[int(x) for x in s['NStgid'].split()],'uid':s['Uid'],'gid':s['Gid'],'scope':(root/'cgroup').read_text().strip(),**namespaces(root,phase),'caps':{k:s[k] for k in ['CapInh','CapPrm','CapEff','CapBnd','CapAmb','NoNewPrivs']},'affinity':sorted(os.sched_getaffinity(pid))}

def own_proof(phase='original'):
 return {'pid':os.getpid(),'ppid':os.getppid(),'uid':os.getuid(),'gid':os.getgid(),'procSelf':os.readlink('/proc/self'),'uidMap':pathlib.Path('/proc/self/uid_map').read_text(),'gidMap':pathlib.Path('/proc/self/gid_map').read_text(),'setgroups':pathlib.Path('/proc/self/setgroups').read_text(),**namespaces('/proc/self',phase),'apparmor':pathlib.Path('/proc/self/attr/current').read_text().strip(),'status':read_status(),'affinity':sorted(os.sched_getaffinity(0)),'mountView':mount_snapshot()}

def exact_maps(proof):
 return proof['uidMap'].split()==['0','1000','1'] and proof['gidMap'].split()==['0','1000','1'] and proof['setgroups'].strip()=='deny'

def error_record(exc):
 return {'errorType':type(exc).__name__,'error':str(exc),'errno':getattr(exc,'errno',None),'namespaceState':getattr(exc,'state',None),'namespacePhase':getattr(exc,'phase',None),'namespaceName':getattr(exc,'name',None)}

def send(s,stage,**kw):s.send(json.dumps({'stage':stage,'at':time.time(),**kw}).encode())

def receive(s):
 data,anc,flags,_=s.recvmsg(131072,socket.CMSG_SPACE(struct.calcsize('3i')))
 if not data:raise EOFError('trusted setup transport closed')
 if flags:raise RuntimeError('truncated transport')
 creds=[struct.unpack('3i',raw[:12]) for level,kind,raw in anc if (level,kind)==(socket.SOL_SOCKET,socket.SCM_CREDENTIALS)]
 if len(creds)!=1:raise RuntimeError('missing or multiple kernel sender credentials')
 return json.loads(data),{'hostPid':creds[0][0],'uid':creds[0][1],'gid':creds[0][2]}

def recv_gate(s,expected):
 raw=s.recv(32)
 if raw!=expected:raise RuntimeError('unexpected owner gate '+repr(raw))

def mount_call(s,operation,source,target,kind,flags,data=None):
 send(s,'setup-operation-begin',operation=operation,source=source,target=target,filesystem=kind,flags=flags,data=data)
 checked(LIBC.mount(source.encode() if source else None,target.encode(),kind.encode() if kind else None,flags,data.encode() if data is not None else None),operation)
 send(s,'setup-operation-end',operation=operation,success=True)

def systemctl(unit,*names):
 r=subprocess.run(['systemctl','--user','show',unit,*['--property='+n for n in names]],capture_output=True,text=True,timeout=5,check=True)
 return dict(line.split('=',1) for line in r.stdout.splitlines() if '=' in line)

def sample(group):
 cg=pathlib.Path('/sys/fs/cgroup')/group.lstrip('/')
 return {'at':time.time(),'memoryCurrent':int((cg/'memory.current').read_text()),'memoryPeak':int((cg/'memory.peak').read_text()),'pidsCurrent':int((cg/'pids.current').read_text()),'procs':(cg/'cgroup.procs').read_text().split(),'memoryMax':(cg/'memory.max').read_text().strip(),'swapMax':(cg/'memory.swap.max').read_text().strip(),'pidsMax':(cg/'pids.max').read_text().strip(),'hostAvailableBytes':int(next(x.split()[1] for x in pathlib.Path('/proc/meminfo').read_text().splitlines() if x.startswith('MemAvailable:')))*1024}

def write_maps(procfd,report,writer_pid,target_pid):
 for name,value in [('setgroups','deny\n'),('uid_map','0 1000 1\n'),('gid_map','0 1000 1\n')]:
  row={'file':name,'writerHostPid':writer_pid,'targetHostPid':target_pid,'requested':value,'requestedHex':value.encode().hex(),'operation':'open-for-write','writeAttempted':False,'writtenBytes':None,'readBack':None,'verified':False};report.append(row)
  try:
   fd=os.open(name,os.O_WRONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=procfd);row['openForWriteSucceeded']=True
   try:
    row['operation']='write';row['writeAttempted']=True;row['writtenBytes']=os.write(fd,value.encode())
    if row['writtenBytes']!=len(value):raise RuntimeError('short map write')
   finally:os.close(fd)
   row['operation']='open-for-readback';fd=os.open(name,os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=procfd)
   try:row['operation']='readback';row['readBack']=os.read(fd,4096).decode()
   finally:os.close(fd)
   row['operation']='verify';row['verified']=row['readBack'].split()==value.split()
   if not row['verified']:raise RuntimeError('parent map readback mismatch')
   row['operation']='complete'
  except BaseException as exc:row['error']=error_record(exc);raise

def helper_api():
 return {'libc':LIBC,**{name:globals()[name] for name in ['checked','send','recv_gate','read_status','own_proof','identity','namespaces','mount_call']}}

def clear_caps_and_prove():
 import broker_core
 broker_core.clear_caps();checked(LIBC.prctl(38,1,0,0,0),'NNP')
 row=read_status()
 if row['NoNewPrivs']!='1' or any(row[k]!='0000000000000000' for k in ['CapEff','CapPrm','CapInh','CapAmb']):raise RuntimeError('capability removal failed')
 return {k:row[k] for k in ['CapEff','CapPrm','CapInh','CapAmb','CapBnd','NoNewPrivs']}

def fixed_preexec_manifest(config,analyzer_fd,env):
 for name,expected in config['sourceHashes'].items():
  if hashlib.sha256((ROOT/name).read_bytes()).hexdigest()!=expected:raise RuntimeError('preexec source drift: '+name)
 import stdio_handoff,final_image
 handoff=stdio_handoff.rebuild_stdio(analyzer_fd,config['stdio']['origin']['fdTable'],config['stdio']['logPaths'],config['namespaces'])
 record=final_image.collect_preexec(config,handoff,env)
 raw=(json.dumps(record,sort_keys=True,allow_nan=False)+'\n').encode()
 if len(raw)>262144 or os.write(1,raw)!=len(raw):raise RuntimeError('short or excessive preexec manifest write')

def init_setup(s,analyzer_fd):
 import trusted_helper
 checked(LIBC.prctl(1,signal.SIGKILL,0,0,0),'init PDEATHSIG')
 if os.getpid()!=1 or os.getppid()!=0:raise RuntimeError('unexpected namespace init identity')
 signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(InterruptedError('owner terminated trusted setup')))
 send(s,'init-ready-unmapped',proof=own_proof('child-exists'));recv_gate(s,b'M')
 proof=own_proof('child-exists')
 if not exact_maps(proof) or proof['uid']!=0 or proof['gid']!=0:raise RuntimeError('init map/namespace uid-gid readback mismatch')
 send(s,'init-mapping-verified',proof=proof)
 payload=json.loads(s.recv(8192))
 if type(payload) is not dict or set(payload)!={'gate','hostSentinels'} or payload['gate']!='verify-proc':raise RuntimeError('unexpected init proc verification gate')
 proof=trusted_helper.collect_proc_proof(payload['hostSentinels'],helper_api())
 send(s,'init-proc-verified',proof=proof)
 request=json.loads(s.recv(8192))
 if set(request)!={'gate','configPath'} or request['gate']!='run-analyzer':raise RuntimeError('bad analyzer release')
 config_path=pathlib.Path(request['configPath'])
 if config_path.parent.parent!=ROOT or config_path.name!='analyzer-config.json':raise RuntimeError('wrong private analyzer config path')
 config=json.loads(config_path.read_text())
 caps=clear_caps_and_prove();send(s,'init-authority-dropped',caps=caps);recv_gate(s,b'D')
 if len(os.listdir('/proc/self/task'))!=1:raise RuntimeError('PID1 must remain single threaded')
 child=os.fork()
 if child==0:
  s.close()
  try:
   checked(LIBC.prctl(1,signal.SIGKILL,0,0,0),'analyzer pre-exec PDEATHSIG')
   if os.getppid()!=1:raise RuntimeError('analyzer lost PID1 before exec')
   clear_caps_and_prove();os.set_inheritable(analyzer_fd,True)
   executable=config['executable']['path']
   entry='cuda_workload.py' if config.get('cpuDiagnosticMode')=='cuda-bootstrap' else 'analyzer_cpu.py'
   argv=[executable,'-I','-B',str(ROOT/entry),str(analyzer_fd),str(config_path)]
   env={'PATH':'/usr/bin:/bin','LC_ALL':'C','LANG':'C','OMP_NUM_THREADS':'1','OPENBLAS_NUM_THREADS':'1','MKL_NUM_THREADS':'1','PYTHONNOUSERSITE':'1','PYTHONDONTWRITEBYTECODE':'1'}
   if config.get('cpuDiagnosticMode')=='cuda-bootstrap':
    from cuda_workload import runtime_environment
    env=runtime_environment(config)
   fixed_preexec_manifest(config,analyzer_fd,env)
   os.execve(executable,argv,env)
  except BaseException as exc:
   failure={'stage':'analyzer-exec-failed',**error_record(exc),'traceback':[{'file':f.f_code.co_filename,'line':line,'function':f.f_code.co_name} for f,line in traceback.walk_tb(exc.__traceback__)]}
   if hasattr(exc,'handoffEvidence'):failure['handoffEvidence']=exc.handoffEvidence
   os.write(2,(json.dumps(failure)+'\n').encode());os._exit(76)
 os.close(analyzer_fd)
 send(s,'analyzer-forked',namespacePid=child)
 waited,status,usage=os.wait4(child,os.WUNTRACED)
 if waited!=child:raise RuntimeError('wrong analyzer wait identity')
 if os.WIFSTOPPED(status):
  if os.WSTOPSIG(status)!=signal.SIGSTOP:raise RuntimeError('unexpected analyzer stop signal')
  send(s,'analyzer-boundary-stopped',namespacePid=child,rawWaitStatus=status,stopSignal=os.WSTOPSIG(status))
  recv_gate(s,b'R');os.kill(child,signal.SIGCONT)
  waited,status,usage=os.wait4(child,0)
 code=os.waitstatus_to_exitcode(status)
 send(s,'analyzer-wait',namespacePid=waited,rawWaitStatus=status,returnCode=code,rusage={'userSeconds':usage.ru_utime,'systemSeconds':usage.ru_stime,'maxRssKiB':usage.ru_maxrss})
 # This first stage prohibits forks after final policy. Reaping guarantees no
 # unreported adopted task remains even on an analyzer failure.
 adopted=[]
 while True:
  try:
   pid,raw,ru=os.wait4(-1,os.WNOHANG)
   if pid==0:raise RuntimeError('live adopted task after analyzer exit')
   adopted.append({'namespacePid':pid,'rawWaitStatus':raw,'returnCode':os.waitstatus_to_exitcode(raw)})
  except ChildProcessError:break
 send(s,'init-analyzer-complete',adoptedReaped=adopted,analyzerReturnCode=code)
 return 0 if code==0 and not adopted else 77

def command_rlimits(execution_limits=None):
 cpu,file_bytes=120,4194304
 if execution_limits is not None:
  if type(execution_limits)is not dict or set(execution_limits)!={'action','cpuSeconds','fileBytes'}:raise ValueError('closed scene execution limits')
  maximum={'gaussian-train':1800,'spatial-render':300,'research-scene-render':300,'gaussian-reconstruction':10800,'learned-geometry':600,'spatial-d1-oracle':120,'spatial-d1b-oracle':120,'spatial-d1c-gate':120}.get(execution_limits['action'])
  cpu,file_bytes=execution_limits['cpuSeconds'],execution_limits['fileBytes']
  if maximum is None or type(cpu)is not int or not 1<=cpu<=maximum or type(file_bytes)is not int or not 1<=file_bytes<={'gaussian-reconstruction':512,'learned-geometry':192}.get(execution_limits['action'],32)*1024*1024:raise ValueError('scene execution limits exceed original request policy')
 return ((resource.RLIMIT_CORE,0),(resource.RLIMIT_AS,1099511627776),(resource.RLIMIT_CPU,cpu),(resource.RLIMIT_FSIZE,file_bytes),(resource.RLIMIT_NOFILE,128))

def bootstrap(fd,parent_pid,analyzer_fd,*,probe_affinity=False,execution_limits=None):
 s=socket.socket(fileno=fd);s.settimeout(20)
 try:
  checked(LIBC.prctl(1,signal.SIGKILL,0,0,0),'bootstrap PDEATHSIG')
  if os.getppid()!=parent_pid:raise RuntimeError('wrong host parent')
  checked(LIBC.prctl(38,1,0,0,0),'NNP')
  if not probe_affinity:os.sched_setaffinity(0,{0,1})
  limits=command_rlimits(execution_limits)
  for key,value in limits:resource.setrlimit(key,(value,value))
  observed={str(key):list(resource.getrlimit(key)) for key,_ in limits}
  if any(observed[str(key)]!=[value,value] for key,value in limits):raise RuntimeError('bootstrap inherited command limits differ')
  send(s,'bootstrap-before-unshare',proof=own_proof(),**({'executionLimits':execution_limits,'rlimits':observed} if execution_limits is not None else {}));recv_gate(s,b'S')
  checked(LIBC.unshare(FLAGS),'combined USER/PID/MOUNT/NET/IPC unshare')
  send(s,'namespace-pending',proof=own_proof('pending-first-child'));recv_gate(s,b'F')
  if len(os.listdir('/proc/self/task'))!=1:raise RuntimeError('bootstrap must be single threaded')
  child=os.fork()
  if child==0:
   try:code=init_setup(s,analyzer_fd)
   except BaseException as exc:send(s,'setup-failed',role='namespace-init',**error_record(exc));code=70
   finally:s.close()
   os._exit(code)
  os.close(analyzer_fd)
  send(s,'init-forked',reaperHostPid=child)
  waited,status,usage=os.wait4(child,0)
  send(s,'reaper-wait',reaperHostPid=waited,rawWaitStatus=status,returnCode=os.waitstatus_to_exitcode(status),rusage={'userSeconds':usage.ru_utime,'systemSeconds':usage.ru_stime,'maxRssKiB':usage.ru_maxrss},analyzerOutcome='separate analyzer-wait event')
  return 0 if os.WIFEXITED(status) and os.WEXITSTATUS(status)==0 else 71
 except BaseException as exc:send(s,'setup-failed',role='bootstrap',**error_record(exc));return 72
 finally:s.close()

def host_mount_snapshot():
 raw=pathlib.Path('/proc/self/mountinfo').read_text()
 return {'namespace':os.readlink('/proc/self/ns/mnt'),'raw':raw,'sha256':hashlib.sha256(raw.encode()).hexdigest()}

def check_rows_against_owner(rows,listed_pids,local_starts):
 """Owner: each sentinel row must agree with the owner's own facts, not only with observe's rules. An
 absent row names no PID the same proof lists; a namespace-local row names exactly a process the owner
 itself identified (its local PID and the start time the owner read from the host side)."""
 for row in rows:
  if row['disposition']=='absent':
   if row['pid'] in listed_pids:raise RuntimeError('absent host sentinel row names a PID listed in the same fresh proc: '+row['role'])
  elif row['pid'] not in local_starts or row['local']['startTicks']!=local_starts[row['pid']]:raise RuntimeError('namespace-local host sentinel row is not a process the owner identified: '+row['role'])
 return rows

def confirm_proc_proof(proof,host_identity,init_identity,sentinels,expected_profile,expected_pids,*,expected_affinity=None,local_starts=None):
 inner=host_identity['NSpid'][-1]
 if proof['pid']!=inner or proof['procSelf']!=str(inner):raise RuntimeError('proc self is not private namespace identity')
 if proof['affinity']!=([0,1] if expected_affinity is None else expected_affinity) or proof['apparmor']!=expected_profile:raise RuntimeError('wrong proc witness affinity/profile')
 if proof['namespaces']!=host_identity['namespaces']:raise RuntimeError('proc witness namespace identity mismatch')
 own=proof['selfStatus'];one=proof['pid1Status']
 if [int(x) for x in own['NSpid'].split()]!=[inner] or int(own['Pid'])!=inner or int(own['Tgid'])!=inner:raise RuntimeError('fresh proc self NSpid mismatch')
 if [int(x) for x in one['NSpid'].split()]!=[1] or int(one['Pid'])!=1 or int(one['Tgid'])!=1:raise RuntimeError('fresh proc PID1 mismatch')
 if set(proof['numericProcPids'])!=set(expected_pids) or len(proof['numericProcPids'])!=len(set(proof['numericProcPids'])):raise RuntimeError('unexpected process visible in fresh proc')
 if host_identity['namespaces']['pid']!=init_identity['namespaces']['pid']:raise RuntimeError('wrong fresh proc PID namespace')
 # sentinels: the owner's f5-host-sentinel-identity/v1. Rows must agree with observe's rules, and
 # every sentinel must still be alive with its pinned identity, so absence was not trivially true.
 trusted_helper.check_sentinel_rows(sentinels,proof['hostSentinels'],host_identity['namespaces']['pid'])
 # local_starts: other namespace-local processes the owner identified (PID1's proof names the mounter).
 known={inner:host_identity['startTicks'],init_identity['NSpid'][-1]:init_identity['startTicks'],**(local_starts or {})}
 check_rows_against_owner(proof['hostSentinels'],set(proof['numericProcPids']),{pid:start for pid,start in known.items() if pid in expected_pids})
 return trusted_helper.confirm_sentinels_live(sentinels,trusted_helper.sentinel_proc_reader())

def record_host_sentinel_liveness(report,pidfds,processes,stage,children,rows):
 """Owner, after a proof: the stat identities came from confirm_sentinels_live; the pinned pidfds of
 the named children must also still be non-terminal, so no sentinel exited (or was reaped) inside the
 proof window. Shared by this harness and the spatial events owner."""
 for role in children:
  if select.select([pidfds[processes[role].pid]],[],[],0)[0]:raise RuntimeError('host sentinel exited during the proof: '+role)
 report.setdefault('hostSentinelLiveness',[]).append({'stage':stage,'rows':rows,'pidfdLive':list(children)})
 return rows

def pin_host_sentinels(bootstrap_pid,helper_pid,anchors):
 """Owner: pin the three live host sentinels; the children's start times must equal their spawn anchors."""
 descriptor=trusted_helper.pin_sentinels([('owner',os.getpid()),('bootstrap',bootstrap_pid),('helper',helper_pid)],trusted_helper.sentinel_proc_reader())
 for role,anchor in anchors.items():
  if trusted_helper.sentinel_by_role(descriptor,role)['startTicks']!=anchor['startTicks']:raise RuntimeError('host sentinel differs from its spawn identity: '+role)
 return descriptor

def confirm_analyzer_sentinels(event,descriptor,analyzer_identity,helper_terminal):
 """Owner, at the analyzer's final image: its rows agree with the pin and the owner and bootstrap are
 still alive with their pinned identities. The helper was reaped before the analyzer existed, so its
 row is an absence observation only, never a liveness witness."""
 if event.get('hostSentinelSchema')!=trusted_helper.SENTINEL_SCHEMA:raise RuntimeError('analyzer host sentinel version differs')
 trusted_helper.check_sentinel_rows(descriptor,event['hostSentinels'],analyzer_identity['namespaces']['pid'])
 # At prepare only PID1 and the analyzer exist in the namespace and PID1 is never a sentinel number,
 # so a namespace-local row must be the analyzer itself, as the owner identified it.
 me=analyzer_identity['NSpid'][-1]
 check_rows_against_owner(event['hostSentinels'],{1,me},{me:analyzer_identity['startTicks']})
 if helper_terminal is not True:raise RuntimeError('trusted helper is not settled before the analyzer sentinel proof')
 return trusted_helper.confirm_sentinels_live(descriptor,trusted_helper.sentinel_proc_reader(),('owner','bootstrap'))

def verify_proc_overlay(before,observed_raw,reported_raw):
 # Reader-relative options on the hidden inherited autofs are handled exactly
 # as before. A fresh proc overmount is the only permitted mount-tree mutation.
 observed_rows=parse_mountinfo(observed_raw);reported_rows=parse_mountinfo(reported_raw)
 old={r['mountId']:r for r in before['rows']};now={r['mountId']:r for r in observed_rows}
 added=set(now)-set(old)
 if len(added)!=1 or {k:v for k,v in now.items() if k not in added}!=old:raise RuntimeError('unexpected proc mount tree change')
 proc=now[next(iter(added))]
 if proc['fsType']!='proc' or proc['source']!='proc' or proc['root']!='/' or proc['mountPoint']!='/proc' or proc['parentId']!=before['proc']['mountId']:raise RuntimeError('wrong proc overmount identity')
 if proc['propagation']!='private' or proc['propagationTags'] or not {'rw','nosuid','nodev','noexec'}.issubset(proc['mountOptions']):raise RuntimeError('fresh proc is not private and bounded')
 if len(reported_rows)!=len(observed_rows):raise RuntimeError('proc mount observer count mismatch')
 exceptions=[]
 for host,child in zip(observed_rows,reported_rows):
  if host==child:continue
  if host['fsType']!='autofs' or old.get(host['mountId'])!=host or child['fsType']!='autofs':raise RuntimeError('proc mount observers disagree')
  hp=[x for x in host['superOptions'] if x.startswith('pgrp=')];cp=[x for x in child['superOptions'] if x.startswith('pgrp=')]
  if len(hp)!=1 or re.fullmatch(r'pgrp=[1-9][0-9]*',hp[0]) is None or cp!=['pgrp=0']:raise RuntimeError('invalid inherited autofs reader field')
  replacement={**child,'superOptions':[hp[0] if x=='pgrp=0' else x for x in child['superOptions']]}
  if replacement!=host:raise RuntimeError('autofs mismatch beyond reader-relative pgrp')
  exceptions.append({'mountId':host['mountId'],'host':hp[0],'child':'pgrp=0'})
 return {'newProcMount':proc,'hostRaw':observed_raw,'childRaw':reported_raw,'hostSha256':hashlib.sha256(observed_raw.encode()).hexdigest(),'childSha256':hashlib.sha256(reported_raw.encode()).hexdigest(),'readerRelativeAutofs':exceptions}

def verify_ipc_overlay(before_proc, base_raw, host_raw, proof):
 base=parse_mountinfo(base_raw);actual=parse_mountinfo(host_raw);child=parse_mountinfo(proof['mountinfoAfter'])
 original={r['mountId']:r for r in base};current={r['mountId']:r for r in actual};added=set(current)-set(original)
 if {k:v for k,v in current.items() if k not in added}!=original:raise RuntimeError('IPC changed an existing mount row')
 verify_proc_overlay(before_proc,base_raw,proof['mountinfoBefore'])
 repaired=proof.get('mqueueMountRepaired')
 if type(repaired)!=bool or len(added)!=(1 if repaired else 0):raise RuntimeError('IPC mount count differs from observed repair branch')
 extra=None
 if repaired:
  extra=current[next(iter(added))];covered=[r for r in base if r['mountPoint']=='/dev/mqueue']
  if len(covered)!=1 or not proof.get('inheritedHostMqueueEntry') or extra['parentId']!=covered[0]['mountId'] or (extra['fsType'],extra['source'],extra['root'],extra['mountPoint'])!=('mqueue','mqueue','/','/dev/mqueue') or extra['propagation']!='private' or extra['propagationTags'] or not {'rw','nosuid','nodev','noexec'}.issubset(extra['mountOptions']):raise RuntimeError('IPC repair is not exact bounded private mqueue overmount')
  reported=[r for r in child if r['mountId']==extra['mountId']]
  if reported!=[extra]:raise RuntimeError('IPC mqueue observers disagree')
  queue=proof['privateVfsIdentity']
  if extra['device']!=str(os.major(queue['device']))+':'+str(os.minor(queue['device'])):raise RuntimeError('private mq inode device differs from mqueue mount')
 def without_extra(raw):return '\n'.join(line for line in raw.splitlines() if int(line.split()[0]) not in added)+'\n'
 verify_proc_overlay(before_proc,without_extra(host_raw),without_extra(proof['mountinfoAfter']))
 return {'newMqueueMount':extra,'hostRaw':host_raw,'childRaw':proof['mountinfoAfter'],'hostSha256':hashlib.sha256(host_raw.encode()).hexdigest(),'childSha256':hashlib.sha256(proof['mountinfoAfter'].encode()).hexdigest()}


def host_fd_inventory(pid):
 root=pathlib.Path('/proc')/str(pid)/'fd';rows=[]
 for name in sorted(os.listdir(root),key=int):
  fd=int(name);path=root/name;st=os.stat(path)
  raw=(root.parent/'fdinfo'/name).read_text();flags=int(next(x.split()[1] for x in raw.splitlines() if x.startswith('flags:')),8)
  rows.append({'fd':fd,'device':st.st_dev,'inode':st.st_ino,'mode':st.st_mode,'inheritable':not bool(flags&os.O_CLOEXEC),'target':os.readlink(path)})
 return rows

def check_fd_inventory(actual,reported,expected):
 if sorted(r['fd'] for r in actual)!=sorted(expected) or actual!=reported:raise RuntimeError('analyzer descriptor inventory mismatch')
 if any(stat.S_ISDIR(r['mode']) or r['target'].startswith(('/proc/','nsfs:','anon_inode:[pidfd]')) for r in actual):raise RuntimeError('analyzer inherited authority descriptor')

class ChildSetupStopped(RuntimeError):pass

def verify_wait_event(event):
 raw=event.get('rawWaitStatus');code=event.get('returnCode')
 if type(raw)!=int or raw<0 or type(code)!=int or not (os.WIFEXITED(raw) or os.WIFSIGNALED(raw)) or os.waitstatus_to_exitcode(raw)!=code:raise RuntimeError('terminal raw wait status disagrees with return code')

def terminal_accounting(report):
 """Project only authenticated, raw-status-validated waits; absence is never an exit code."""
 waits=report.get('validatedWaits',{});wait=waits.get('analyzerWait')
 launched=bool(report.get('analyzerExecuted') or report.get('analyzerForkedNamespacePid'))
 authorized=bool(report.get('initDroppedCaps'))
 state=('launched-and-exited' if wait else 'launched-terminal-unobserved' if launched else 'launch-unconfirmed' if authorized else 'not-launched')
 failure=report.get('ownerError') or report.get('failure') or ({'error':report['stoppedSetup']} if report.get('stoppedSetup') else None) or ({'phase':'cleanup',**report['cleanupErrors'][0]} if report.get('cleanupErrors') else None) or next(iter(report.get('cleanupErrors',[])),None) or ({'error':report['settlementError']} if report.get('settlementError') else None)
 category=('preflight-refusal' if report.get('preflightRefused') else 'tracer-setup-failure' if report.get('ownerError',{}).get('phase')=='analyzer-image' and report.get('lateTrace') else 'cleanup-failure' if failure and failure.get('phase')=='cleanup' else 'wrapper-bootstrap-failure' if failure and not launched else 'analyzer-or-owner-failure' if failure else None)
 return {'schema':'f5-terminal-accounting/v1','firstFailureCategory':category,'firstFailure':failure,
  'analyzer':{'state':state,'execWitnessed':bool(report.get('analyzerExecuted')),'forkWitnessed':bool(report.get('analyzerForkedNamespacePid')),
   'rawWaitStatus':wait.get('rawWaitStatus') if wait else None,'returnCode':wait.get('returnCode') if wait else None,
   'terminalKind':('signal' if os.WIFSIGNALED(wait['rawWaitStatus']) else 'exit') if wait else None,
   'waitAuthority':wait.get('senderCredentials') if wait else None},
  'namespaceInitWait':waits.get('reaperWait'),'trustedMounterWait':waits.get('helperWait'),
  'directChildren':report.get('processReturnCodes',{}),
  'limitation':'Only authenticated wait4 status proves the analyzer terminal code. Signals sent and PID disappearance alone do not.'}

def record_validated_wait(report,key,event):
 cred=event.get('senderCredentials',{})
 if type(cred.get('uid'))!=int or type(cred.get('gid'))!=int or cred['uid']!=1000 or cred['gid']!=1000:raise RuntimeError('terminal wait sender credentials disagree with owner')
 verify_wait_event(event)
 report.setdefault('validatedWaits',{})[key]=json.loads(json.dumps(event))

def c2_expected_negative(report):
 """Diagnostic verdict only; never changes the failed owner/analyzer outcome."""
 mode=report.get('cpuDiagnosticMode','c1')
 if mode=='c1':return None
 session=report.get('brokerSession') or {};broker=session.get('broker') or {};diagnostic=session.get('diagnostic') or {}
 cancellation=report.get('c2Cancellation') or {};waits=report.get('validatedWaits') or {}
 events=broker.get('events') or [];host=report.get('analyzerIdentity',{}).get('hostPid')
 def missing(row):
  return (row.get('action')=='deny' and row.get('path')=='/proc/self/task/2147483647/comm' and
   row.get('requestedInnerTid')==2147483647 and row.get('callerHostTid')==host and
   row.get('flags')==577 and row.get('mode')==0o666 and not row.get('responseExpired'))
 expected_error={'c2-caller-expiry':'planned C2 caller expiry cancellation','c2-event-budget':'planned C2 event budget cancellation'}.get(mode)
 ready=[row for row in report.get('analyzerStdoutRecords',[]) if row.get('stage')=='analyzer-c2-ready']
 checks={'recognizedMode':expected_error is not None,'ownerFailurePreserved':report.get('pass') is False and report.get('ownerError',{}).get('error')==expected_error,
  'explicitBoundedPrelude':len(ready)==1 and ready[0].get('mode')==mode and ready[0].get('originalChecks')==193 and ready[0].get('originalChecksPassed') is True and ready[0].get('maximumRequests')==(2 if mode=='c2-caller-expiry' else 512),
  'exactAnalyzerWait':waits.get('analyzerWait',{}).get('rawWaitStatus')==9 and waits.get('analyzerWait',{}).get('returnCode')==-9,
  'exactReaperWait':waits.get('reaperWait',{}).get('rawWaitStatus')==19712 and waits.get('reaperWait',{}).get('returnCode')==77,
  'directChildWaits':report.get('processReturnCodes')=={'bootstrap':71,'helper':0} and waits.get('helperWait',{}).get('returnCode')==0,
  'cancelExactPid':cancellation.get('hostPid')==host and cancellation.get('startTicks')==report.get('analyzerIdentity',{}).get('startTicks') and cancellation.get('signal')=='SIGKILL' and cancellation.get('analyzerPidfdTerminal') is True,
  'sessionSettled':session.get('threadAlive') is False and session.get('pinsClosed') is True and not session.get('errors') and not session.get('startFailure') and broker.get('done') is True,
  'participantsSettled':report.get('parentProcessesReaped') is True and bool(report.get('pinnedParticipantsExited')) and all(v is True for v in report.get('pinnedParticipantsExited',{}).values()) and report.get('terminalScope',{}).get('ActiveState')=='inactive' and not report.get('settlementError'),
  'cleanupClean':not report.get('cleanupErrors') and not report.get('sourceReadErrors') and report.get('hostMountUnchanged') is True,
  'frozenBounds':broker.get('maxEvents')==512 and broker.get('maxTasks')==64 and broker.get('continueUsed') is False,
  'noGrant':all(row.get('action')!='atomic-addfd-send' and 'remoteFd' not in row for row in events)}
 if mode=='c2-caller-expiry':
  hold=diagnostic.get('hold') or {};release=diagnostic.get('release') or {};after=diagnostic.get('afterRelease') or {}
  checks['expiryEvidence']=(len(events)==2 and missing(events[0]) and events[1].get('action')=='stale' and events[1].get('errno')==errno.ENOENT and
   events[1].get('notificationId')==hold.get('notificationId')==release.get('notificationId')==after.get('notificationId')==cancellation.get('notificationId') and
   hold.get('validBeforeHold') is True and release.get('analyzerPidfdTerminal') is True and after.get('analyzerPidfdTerminal') is True and after.get('idValidErrno')==errno.ENOENT and
   diagnostic.get('originalInjectError',{}).get('errno')==errno.ENOENT and diagnostic.get('failure') is None and broker.get('error') is None and cancellation.get('releasedAfterTerminal') is True)
 else:
  checks['ceilingEvidence']=(len(events)==512 and all(missing(row) for row in events) and len({row.get('notificationId') for row in events})==512 and broker.get('error')=="RuntimeError('notification-budget-exhausted')")
 return {'schema':'f5-c2-expected-negative/v1','mode':mode,'pass':all(checks.values()),'checks':checks,
  'scope':'Expected negative only; owner remains failed/exit1. Canonical stdout/disk equality and actual owner exit require independent capture. No kernel-blocked ADDFD claim.'}

def c4_kernel_file(directory_fd,name,optional=False):
 """Read bounded kernel text through an owned directory; never write counters."""
 try:fd=os.open(name,os.O_RDONLY|os.O_NONBLOCK|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=directory_fd)
 except FileNotFoundError as exc:
  if optional:return {'available':False,'errno':exc.errno}
  raise
 try:
  before=os.fstat(fd)
  if not stat.S_ISREG(before.st_mode):raise RuntimeError('C4 kernel record is not regular')
  raw=os.read(fd,65537)
  if len(raw)>65536 or os.read(fd,1):raise RuntimeError('C4 kernel record exceeds bound')
  after=os.fstat(fd)
  key=lambda row:(row.st_dev,row.st_ino,row.st_mode)
  if key(before)!=key(after):raise RuntimeError('C4 kernel file identity changed')
  return {'available':True,'raw':raw.decode('ascii'),'identity':{'device':before.st_dev,'inode':before.st_ino,'mode':before.st_mode},'monotonic':time.monotonic()}
 finally:os.close(fd)

def c4_number(raw,maximum=False):
 value=raw.strip()
 if maximum and value=='max':return None
 if re.fullmatch(r'0|[1-9][0-9]*',value) is None:raise RuntimeError('C4 malformed kernel number')
 return int(value)

def c4_events(raw):
 result={}
 for line in raw.splitlines():
  parts=line.split()
  if len(parts)!=2 or parts[0] in result or re.fullmatch(r'[a-z_]+',parts[0]) is None:raise RuntimeError('C4 malformed pids events')
  result[parts[0]]=c4_number(parts[1])
 if 'max' not in result:raise RuntimeError('C4 pids events lacks max')
 return result

def c4_pid_list(raw):
 values=[c4_number(x) for x in raw.splitlines()]
 if any(x<=0 for x in values) or len(set(values))!=len(values):raise RuntimeError('C4 malformed cgroup PID list')
 return sorted(values)

def c4_checkpoint(rows,phase,main_inner):
 phases=('baseline','full','joined');index=phases.index(phase)
 records=[r for r in rows if r.get('stage')=='analyzer-c4-phase']
 if len(records)!=index+1 or [r.get('phase') for r in records]!=list(phases[:index+1]):raise RuntimeError('C4 checkpoint sequence differs')
 row=records[-1]
 keys={'stage','schema','phase','mainInnerTid','workerInnerTids','startAttempts','successfulStarts','readyWorkers','joinedWorkers','excessStartException','requestedStackBytes'}
 if set(row)!=keys or row['schema']!='f5-c4-phase/v1' or type(row['mainInnerTid']) is not int or row['mainInnerTid']!=main_inner or row['requestedStackBytes']!=262144:raise RuntimeError('C4 malformed phase checkpoint')
 workers=row['workerInnerTids']
 if type(workers) is not list or any(type(x) is not int or x<=0 or x==main_inner for x in workers) or workers!=sorted(set(workers)):raise RuntimeError('C4 invalid worker IDs')
 expected=(0,0,0,0,0) if phase=='baseline' else (61,62,61,61,61 if phase=='joined' else 0)
 actual=(len(workers),row['startAttempts'],row['successfulStarts'],row['readyWorkers'],row['joinedWorkers'])
 if actual!=expected or any(type(x) is not int for x in actual):raise RuntimeError('C4 phase counts differ')
 error=row['excessStartException']
 if phase=='baseline':
  if error is not None:raise RuntimeError('C4 baseline unexpectedly has start failure')
 else:
  if type(error) is not dict or set(error)!={'type','message','errno','strerror','traceback'} or error['type']!='RuntimeError' or not error['message'] or type(error['traceback']) is not list:raise RuntimeError('C4 missing retained Python excess-start error')
  if phase=='joined' and workers!=records[1]['workerInnerTids']:raise RuntimeError('C4 joined identities differ from full plateau')
 markers=[r for r in rows if r.get('stage')=='analyzer-c4-window']
 expected_phases=[] if phase=='baseline' else ['baseline','full'] if phase=='full' else list(phases)
 if markers!=[{'stage':'analyzer-c4-window','phase':v} for v in expected_phases]:raise RuntimeError('C4 trace marker sequence differs')
 return row

def c4_capture_attempt(unit,scope,session,analyzer,analyzer_fd,participants,observation=None):
 """Bracket task enumeration with kernel counters. Samples are not transactional."""
 manager=lambda:systemctl(unit,'LoadState','ActiveState','ControlGroup','InvocationID')
 def authority():
  if select.select([analyzer_fd],[],[],0)[0] or identity(analyzer['hostPid'],'child-exists')!=analyzer:raise RuntimeError('C4 analyzer lost pinned live identity')
  value=manager()
  if value.get('ActiveState')!='active' or any(value.get(k)!=scope[k] for k in ['ControlGroup','InvocationID']):raise RuntimeError('C4 scope identity changed')
  return value
 group=scope['ControlGroup'];parts=pathlib.PurePosixPath(group).parts
 if not group.startswith('/') or '..' in parts or group=='/':raise RuntimeError('C4 invalid leaf cgroup path')
 result=observation if observation is not None else {}
 result.update({'startedMonotonic':time.monotonic(),'participants':participants});result['managerBefore']=authority()
 mount_raw=pathlib.Path('/proc/self/mountinfo').read_text()
 if len(mount_raw.encode())>262144:raise RuntimeError('C4 mount metadata exceeds bound')
 result['cgroupMounts']=[row for row in parse_mountinfo(mount_raw) if row['fsType']=='cgroup2']
 if len(result['cgroupMounts'])!=1 or result['cgroupMounts'][0]['mountPoint']!='/sys/fs/cgroup':raise RuntimeError('C4 cgroup mount identity ambiguous')
 path=pathlib.Path('/sys/fs/cgroup')/group.lstrip('/')
 fd=os.open(path,os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW)
 try:
  first=os.fstat(fd);result['directoryIdentity']={'device':first.st_dev,'inode':first.st_ino,'mode':first.st_mode}
  def counters():return {name:c4_kernel_file(fd,name,name in ('pids.events.local','pids.peak')) for name in ('pids.current','pids.max','pids.events','pids.events.local','pids.peak','cgroup.procs','cgroup.threads','memory.current','memory.peak')}
  result['before']=counters();result['observationStep']='tasksBefore';result['tasksBefore']=session.observe_task_cap_tasks()
  result['observationStep']='tasksAfter';result['tasksAfter']=session.observe_task_cap_tasks();result['observationStep']='afterCounters';result['after']=counters()
  end=os.fstat(fd)
  if result['directoryIdentity']!={'device':end.st_dev,'inode':end.st_ino,'mode':end.st_mode}:raise RuntimeError('C4 cgroup directory identity changed')
 finally:os.close(fd)
 result['ancestors']=[]
 for ancestor in path.parents:
  if str(ancestor)=='/sys/fs/cgroup':break
  if not str(ancestor).startswith('/sys/fs/cgroup/'):raise RuntimeError('C4 ancestor escaped cgroup root')
  afd=os.open(ancestor,os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW)
  try:
   st=os.fstat(afd);entry={'path':str(ancestor),'identity':{'device':st.st_dev,'inode':st.st_ino},'files':{name:c4_kernel_file(afd,name,name=='pids.events.local') for name in ('pids.max','pids.current','pids.events','pids.events.local')}}
   entry['maximum']=c4_number(entry['files']['pids.max']['raw'],True);entry['current']=c4_number(entry['files']['pids.current']['raw']);entry['headroom']=None if entry['maximum'] is None else entry['maximum']-entry['current'];result['ancestors'].append(entry)
  finally:os.close(afd)
 raw=pathlib.Path('/proc/meminfo').read_text();result['hostAvailableBytes']=int(next(x.split()[1] for x in raw.splitlines() if x.startswith('MemAvailable:')))*1024
 result['managerAfter']=authority();result['finishedMonotonic']=time.monotonic()
 return result

def c4_validate_attempt(attempt,checkpoint,baseline=None):
 """Return stable/settling only for task teardown; malformed authority always refuses."""
 phase=checkpoint['phase'];expected=64 if phase=='full' else 3
 if baseline and attempt['directoryIdentity']!=baseline['directoryIdentity']:raise RuntimeError('C4 leaf directory changed from baseline')
 for name,first in attempt['before'].items():
  last=attempt['after'][name]
  if first['available']!=last['available'] or (first['available'] and first.get('identity')!=last.get('identity')):raise RuntimeError('C4 counter identity changed inside bracket')
 if attempt['hostAvailableBytes']<8589934592:raise RuntimeError('C4 measured host floor refusal')
 for side in ('before','after'):
  files=attempt[side]
  if c4_number(files['pids.max']['raw'])!=64:raise RuntimeError('C4 task limit changed')
  c4_events(files['pids.events']['raw'])
  if files['pids.events.local']['available']:c4_events(files['pids.events.local']['raw'])
  for name in ('memory.current','memory.peak'):c4_number(files[name]['raw'])
 before=attempt['tasksBefore'];after=attempt['tasksAfter'];participants=attempt['participants']
 for tasks in (before,after):
  ids=[row['identity'] for row in tasks];host=[x['pid'] for x in ids];inner=[x['nspid'][-1] for x in ids]
  if len(set(host))!=len(host) or len(set(inner))!=len(inner) or not ids or any(x['tgid']!=participants['analyzer'] for x in ids):raise RuntimeError('C4 foreign or duplicate task identity')
  main=[x for x in ids if x['pid']==participants['analyzer']]
  if len(main)!=1 or main[0]['nspid'][-1]!=checkpoint['mainInnerTid']:raise RuntimeError('C4 main TID mapping changed')
  for item in ids:
   if any(item[k]!=main[0][k] for k in ('nstgid','pidNamespace','uids','gids','caps','noNewPrivs')) or item['noNewPrivs']!=1 or any(item['caps'][k]!=0 for k in ('CapInh','CapPrm','CapEff','CapAmb')):raise RuntimeError('C4 task authority differs')
  if baseline:
   saved=baseline['tasksAfter'][0]['identity']
   if main[0]!=saved:raise RuntimeError('C4 main identity changed from baseline')
 for side,tasks in [('before',before),('after',after)]:
  files=attempt[side];procs=c4_pid_list(files['cgroup.procs']['raw']);threads=c4_pid_list(files['cgroup.threads']['raw'])
  if procs!=sorted(participants.values()):raise RuntimeError('C4 foreign scope process')
  wanted=sorted([participants['bootstrap'],participants['init']]+[x['identity']['pid'] for x in tasks])
  if c4_number(files['pids.current']['raw'])!=len(threads) or threads!=wanted or len(threads)!=expected:
   if phase=='joined':return False
   raise RuntimeError('C4 scope/task plateau differs')
 if before!=after:
  if phase=='joined':return False
  raise RuntimeError('C4 task identities changed inside bracket')
 actual=sorted(x['identity']['nspid'][-1] for x in after if x['identity']['pid']!=participants['analyzer'])
 if actual!=(checkpoint['workerInnerTids'] if phase=='full' else []):
  if phase=='joined':return False
  raise RuntimeError('C4 worker host/inner mapping differs')
 for name in ('pids.events','pids.events.local'):
  first=attempt['before'][name];last=attempt['after'][name]
  if first['available']!=last['available']:raise RuntimeError('C4 optional counter availability changed')
  if not first['available']:continue
  if c4_events(first['raw'])!=c4_events(last['raw']):raise RuntimeError('C4 event counters changed during held bracket')
  if baseline:
   old=baseline['after'][name]
   if old['available']!=last['available'] or c4_events(last['raw'])['max']-c4_events(old['raw'])['max']!=1:raise RuntimeError('C4 exact leaf event delta differs')
 return True

def c5_output_observation(artifact_owner,creation,outcome,observation=None):
 """Read the settled exact output leaf through the pinned private directory."""
 import private_evidence
 prefix=b'private CPU authority/proc artifact control\n';limit=4194304
 proof=observation if observation is not None else {}
 proof.update(schema='f5-c5-host-output-observation/v1',kernelFileLimitQualified=False,aggregateScratchQualified=False,initialFixture=creation,phase='validating-analyzer-report',fileObservationComplete=False,closeAttempted=False,closed=False)
 control=outcome.get('fileControls',{})
 if control.get('pass') is not True or control.get('kernelFileLimitQualified') is not False or control.get('aggregateScratchQualified') is not False or control.get('cleanupErrors')!=[] or control.get('ownedFdsAfterCleanup')!=[]:raise RuntimeError('C5 analyzer file evidence incomplete')
 if control.get('fileLimitBytes')!=limit or control.get('originalPrefixHex')!=prefix.hex() or control.get('path')!=str(artifact_owner.path/'output.bin') or control.get('rlimitBefore')!=[limit,limit] or control.get('rlimitAtStimulus')!=[limit,limit]:raise RuntimeError('C5 original leaf or file limit differs')
 overflow=control.get('overflow',{})
 if overflow.get('requested')!=1 or overflow.get('returned') is not None or overflow.get('pass') is not True or overflow.get('exception',{}).get('errno')!=errno.EFBIG:raise RuntimeError('C5 excess-write observation differs')
 if creation.get('initialBytes')!=0:raise RuntimeError('C5 output was not initially empty')
 for key in ('signalBefore','signalAtStimulus'):
  if control.get(key)!={'signal':'SIGXFSZ','number':int(signal.SIGXFSZ),'disposition':'SIG_IGN','value':int(signal.SIG_IGN)}:raise RuntimeError('C5 signal disposition differs')
 artifact_owner.verify()
 proof['phase']='open-output'
 fd=os.open('output.bin',os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=artifact_owner.fd)
 proof.update(openedAt=time.time(),hostReadFd=fd,phase='verify-output');primary=None
 try:
  before=os.fstat(fd);ident=private_evidence.descriptor_identity(fd)
  proof['identityBefore']={**ident,'byteLength':before.st_size,'links':before.st_nlink,'mtimeNs':before.st_mtime_ns,'ctimeNs':before.st_ctime_ns}
  if ident!=creation['identity'] or not stat.S_ISREG(before.st_mode) or stat.S_IMODE(before.st_mode)!=0o600 or before.st_nlink!=1 or before.st_size!=limit:raise RuntimeError('C5 final output identity or exact size differs')
  digest=hashlib.sha256();total=0
  while total<limit:
   part=os.read(fd,min(65536,limit-total))
   if not part or len(part)>min(65536,limit-total):raise RuntimeError('C5 final output read length differs')
   expected=(prefix[total:total+len(part)] if total<len(prefix) else b'')
   expected+=bytes(len(part)-len(expected))
   if part!=expected:raise RuntimeError('C5 final output prefix or fill bytes differ')
   digest.update(part);total+=len(part)
  if os.read(fd,1):raise RuntimeError('C5 output exceeds frozen limit')
  after=os.fstat(fd);proof['identityAfter']={**private_evidence.descriptor_identity(fd),'byteLength':after.st_size,'links':after.st_nlink,'mtimeNs':after.st_mtime_ns,'ctimeNs':after.st_ctime_ns}
  if proof['identityBefore']!=proof['identityAfter']:raise RuntimeError('C5 file changed during host read')
  proof.update(byteLength=total,sha256=digest.hexdigest(),originalPrefixHex=prefix.hex())
  final_reads=[x for x in control.get('reads',[]) if x.get('role')=='final']
  if len(final_reads)!=1 or final_reads[0].get('sha256')!=proof['sha256'] or control.get('expectedFinalSha256')!=proof['sha256'] or final_reads[0].get('byteLength')!=limit:raise RuntimeError('C5 host/analyzer output digest differs')
  for key in ('device','inode','mode','byteLength','mtimeNs','ctimeNs'):
   if final_reads[0]['identityBefore'][key]!=proof['identityBefore'][key] or final_reads[0]['identityAfter'][key]!=proof['identityAfter'][key]:raise RuntimeError('C5 host/analyzer inode evidence differs')
  artifact_owner.verify();proof['fileObservationComplete']=True
 except BaseException as exc:
  primary=exc;proof['failure']=error_record(exc)
 finally:
  proof['closeAttempted']=True
  try:os.close(fd);proof['closed']=True
  except BaseException as exc:
   proof['closeError']=error_record(exc)
   if primary is None:primary=exc;proof['failure']=error_record(exc)
 if primary is not None:
  proof['fileObservationComplete']=False
  raise primary
 proof['phase']='settled'
 return proof

def parent(label):
 import urllib.request,final_image,trace_attach,private_evidence,ipc_fixture as ipc_tools,final_filter_witness
 root_evidence=None;case_evidence=None;artifact_evidence=None
 ipc_enabled=label=='c3ipc01'
 standard_ipc_enabled=label=='ipc01'
 diagnostic_mode={'c2cancel01':'c2-caller-expiry','c2limit01':'c2-event-budget','c4task01':'c4-task-cap','c5file01':'c5-file-cap','c6exit07':'c6-exit-seven','ipc01':'ipc-prerequisites'}.get(label,'c1')
 report={'schema':'f5-private-proc-analyzer-cpu/v1','startedAt':time.time(),'parentHostPid':os.getpid(),'cpuOnly':True,'events':[],'mapWrites':[],'samples':[],'pass':False,'passScope':'first-stage CPU authority/proc matrix and C1 thread-name broker only; remaining CPU qualification incomplete','governedProbe':False,'analyzerExecuted':False,'cpuDiagnosticMode':diagnostic_mode}
 if standard_ipc_enabled:report['passScope']='Private USER/PID/MNT/NET/IPC CPU prerequisite observations only; no CUDA or production qualification'
 if ipc_enabled:
  report['ipcDiagnosticMode']='c3-abstract-unix'
  report['passScope']='C3 host abstract-UNIX isolation plus original CPU/C1 controls only; SysV IPC and POSIX mqueue remain unqualified'
 if diagnostic_mode in ('c2-caller-expiry','c2-event-budget'):report['passScope']='C2 expected-negative lifecycle evidence only; original run remains failed'
 if diagnostic_mode=='c4-task-cap':
  report['passScope']='C4 owner task/counter/terminal observations only; independent trace EAGAIN verdict required'
  report['taskCap']={'schema':'f5-c4-owner-observations/v1','phases':[],'kernelEagainQualified':False,'limitations':['Kernel counter brackets are not transactional. Ancestor events may propagate; no unchanged-ancestor assertion.','Worker IDs are namespace-local and independently mapped to pinned host task identities.']}
 if diagnostic_mode=='c5-file-cap':report['passScope']='C5 per-file owner/artifact observations only; independent EFBIG/SIGXFSZ trace verdict required; aggregate scratch remains separate'
 if diagnostic_mode=='c6-exit-seven':report['passScope']='C6 planned ordinary analyzer exit7 evidence only; original run remains failed; independent terminal verdict required'
 try:
  import socket_sentinel,broker_session,broker_candidate,broker_controls
  if os.getuid()!=1000 or os.getgid()!=1000:raise RuntimeError('pinned diagnostic expects owner1000')
  for path in ['/api/queue','/api/system']:
   v=json.load(urllib.request.urlopen('http://127.0.0.1:3000'+path,timeout=15))
   if (v.get('items') if path.endswith('queue') else v.get('busy')):raise RuntimeError('ledger not idle')
  if not label.isalnum():raise ValueError('label')
  root_evidence=private_evidence.PrivateDirectory.open_existing(ROOT,protected_ancestors={'/home/user/.local/share/zerobandwidth/qualification':{'uid':1000,'gid':1000,'mode':0o775}})
  case_evidence=root_evidence.create_directory(label);work=case_evidence.path;unit='zb-f5-proccpu-'+label.lower()+'.scope'
  report['evidenceDirectory']=case_evidence.snapshot()
  if systemctl(unit,'LoadState')['LoadState']!='not-found':raise RuntimeError('scope already exists')
  host_before=host_mount_snapshot();report['hostMountBefore']=host_before
 except BaseException as exc:
  report['preflightRefused']=True;report['ownerError']={'phase':'preflight',**error_record(exc)};report['endedAt']=time.time()
  report['terminalAccounting']=terminal_accounting(report)
  # No participant exists; do not write a result into an unvalidated/stale directory.
  for evidence_owner in [case_evidence,root_evidence]:
   if evidence_owner is not None:
    try:evidence_owner.close()
    except BaseException as close_error:report.setdefault('preflightCleanupErrors',[]).append(error_record(close_error))
  print(json.dumps(report,sort_keys=True));return 1
 channels={};processes={};files=[];pidfds={};procfd=None
 analyzer_client=None;analyzer_inner=None;late_trace=None;comm_session=None;ipc_fixture=None;ipc_phase=None;standard_ipc_state=None;standard_ipc_phase=None
 phase='spawning';group=None;scopeCreated=False;ready=set();closed=set();initForkedHost=None;helperForkedHost=None;pendingFailure=None;stopSampling=False;deadline=time.monotonic()+100
 def observe_c4(hold):
  phases=report['taskCap']['phases'];wanted=('baseline','full','joined')[len(phases)]
  if hold['phase']!=wanted or hold.get('release') is not None or hold.get('callerHostTid')!=report['analyzerIdentity']['hostPid']:raise RuntimeError('C4 unexpected held phase')
  rows=[json.loads(line) for line in (work/'bootstrap.stdout').read_text().splitlines() if line.strip()]
  checkpoint=c4_checkpoint(rows,wanted,report['analyzerIdentity']['NSpid'][-1])
  row={'phase':wanted,'checkpoint':checkpoint,'attempts':[],'acceptedIndex':None,'snapshotSha256':None};phases.append(row)
  baseline=phases[0]['attempts'][phases[0]['acceptedIndex']] if wanted!='baseline' else None
  expires=time.monotonic()+3
  for attempt_index in range(100):
   attempt={};row['attempts'].append(attempt)
   try:c4_capture_attempt(unit,report['scope'],comm_session,report['analyzerIdentity'],pidfds[report['analyzerIdentity']['hostPid']],{'bootstrap':report['bootstrapHostPid'],'init':report['initIdentity']['hostPid'],'analyzer':report['analyzerIdentity']['hostPid']},attempt)
   except BaseException as exc:
    attempt['error']=error_record(exc)
    settling=(wanted=='joined' and attempt.get('observationStep') in ('tasksBefore','tasksAfter') and ((isinstance(exc,OSError) and exc.errno in (errno.ENOENT,errno.ESRCH)) or (type(exc) is broker_candidate.Denied and str(exc)=='Dead task')))
    if not settling or time.monotonic()>=expires:raise
    if identity(report['analyzerIdentity']['hostPid'],'child-exists')!=report['analyzerIdentity'] or select.select([pidfds[report['analyzerIdentity']['hostPid']]],[],[],0)[0]:raise RuntimeError('C4 analyzer lost during teardown retry') from exc
    state=systemctl(unit,'ActiveState','ControlGroup','InvocationID')
    if state.get('ActiveState')!='active' or any(state.get(k)!=report['scope'][k] for k in ('ControlGroup','InvocationID')):raise RuntimeError('C4 scope lost during teardown retry') from exc
    attempt['joinedTeardownRetry']=True;select.select([],[],[],.02);continue
   if c4_validate_attempt(attempt,checkpoint,baseline):
    row['acceptedIndex']=attempt_index;row['snapshotSha256']=hashlib.sha256(json.dumps(attempt,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    comm_session.release_task_cap(hold['notificationId'],wanted,row['snapshotSha256']);row['releasedAfterSnapshot']=True;return
   if wanted!='joined' or time.monotonic()>=expires:raise RuntimeError('C4 task teardown plateau deadline')
   select.select([],[],[],.02)
  raise RuntimeError('C4 observation attempt bound')
 def alive_pinned():return [pid for pid,fd in pidfds.items() if not select.select([fd],[],[],0)[0]]
 def record_sentinel_liveness(stage,children,rows):return record_host_sentinel_liveness(report,pidfds,processes,stage,children,rows)
 def pin(pid):
  if pid not in pidfds:pidfds[pid]=os.pidfd_open(pid)
 def exact_host_mounts(stage):
  observed=host_mount_snapshot();report.setdefault('hostMountChecks',[]).append({'stage':stage,**observed})
  if observed!=host_before:raise RuntimeError('host mount table or namespace changed at '+stage)
 def verify_ipc_mounter(cred):
  saved=report['mounterIdentity']
  if cred!={'hostPid':saved['hostPid'],'uid':1000,'gid':1000} or identity(saved['hostPid'],'child-exists')!=saved or select.select([pidfds[saved['hostPid']]],[],[],0)[0]:raise RuntimeError('C3 mounter lost pinned identity')
  if os.readlink('/proc/self/ns/net')!=report['abstractIpcDescriptor']['hostNet'] or saved['namespaces']['net']!=report['abstractIpcDescriptor']['privateNet']:raise RuntimeError('C3 network namespace identity changed')
 def ipc_send(packet):
  raw=json.dumps(packet,separators=(',',':')).encode()
  if len(raw)>4096 or channels['helper'].send(raw)!=len(raw):raise RuntimeError('short or oversized C3 command')
 def cancel_c2(trigger,notification_id=None):
  if phase!='analyzer-released' or report.get('c2Cancellation'):raise RuntimeError('wrong or repeated C2 cancellation phase')
  saved=report['analyzerIdentity'];target=saved['hostPid']
  if identity(target,'child-exists')!=saved or target not in pidfds or select.select([pidfds[target]],[],[],0)[0]:raise RuntimeError('C2 analyzer lost before intentional cancellation')
  row={'mode':diagnostic_mode,'trigger':trigger,'hostPid':target,'startTicks':saved['startTicks'],
       'notificationId':notification_id,'signal':'SIGKILL','requestedMonotonic':time.monotonic(),'analyzerPidfdTerminal':False}
  report['c2Cancellation']=row
  signal.pidfd_send_signal(pidfds[target],signal.SIGKILL)
  if not select.select([pidfds[target]],[],[],1)[0]:raise RuntimeError('C2 analyzer pidfd did not become terminal')
  row['analyzerPidfdTerminal']=True;row['terminalMonotonic']=time.monotonic()
  if diagnostic_mode=='c2-caller-expiry':
   comm_session.release_expired_caller(notification_id)
   row['releasedAfterTerminal']=True;row['releaseMonotonic']=time.monotonic()
  raise RuntimeError('planned C2 caller expiry cancellation' if diagnostic_mode=='c2-caller-expiry' else 'planned C2 event budget cancellation')
 def send_bundle(init_identity):
  fds=[];pins=[]
  try:
   for name in ['user','mnt','net','ipc','pid']:
    fd=os.open('/proc/'+str(init_identity['hostPid'])+'/ns/'+name,os.O_RDONLY|os.O_CLOEXEC);fds.append(fd);st=os.fstat(fd)
    link=os.readlink('/proc/self/fd/'+str(fd))
    if link!=init_identity['namespaces'][name]:raise RuntimeError('namespace FD pin mismatch')
    pins.append({'name':name,'device':st.st_dev,'inode':st.st_ino,'link':link})
   current=identity(init_identity['hostPid'],'child-exists')
   if current['startTicks']!=init_identity['startTicks'] or current['namespaces']!=init_identity['namespaces'] or select.select([pidfds[init_identity['hostPid']]],[],[],0)[0]:raise RuntimeError('init lost before namespace handoff')
   bundle={'schema':'f5-trusted-proc-helper-bundle/v2','namespaces':pins,'target':{'bootstrapHostPid':processes['bootstrap'].pid,'initHostPid':init_identity['hostPid']},'hostSentinels':report['hostSentinelIdentity']}
   report['namespaceBundle']=bundle;raw=json.dumps(bundle).encode();sent=channels['helper'].sendmsg([raw],[(socket.SOL_SOCKET,socket.SCM_RIGHTS,array.array('i',fds))])
   if sent!=len(raw):raise RuntimeError('short namespace bundle send')
  finally:
   for fd in fds:os.close(fd)
   report['ownerNamespaceFdsClosed']=True
 def verify_standard_mounter(cred):
  saved=report['mounterIdentity']
  if cred!={'hostPid':saved['hostPid'],'uid':1000,'gid':1000} or identity(saved['hostPid'],'child-exists')!=saved or select.select([pidfds[saved['hostPid']]],[],[],0)[0]:raise RuntimeError('IPC fixture mounter lost pinned authority')
  if saved['namespaces']['ipc']==anchor['namespaces']['ipc'] or saved['namespaces']!=report['initIdentity']['namespaces']:raise RuntimeError('IPC fixture namespace is not exact private target')
 def external_filter_capture(witness_phase,event,validate_notification):
  saved=report['analyzerIdentity'];boundary=report.get('analyzerBoundary')
  if not standard_ipc_enabled or phase!='analyzer-released' or boundary is None:raise RuntimeError('external final filter witness before boundary release')
  if identity(saved['hostPid'],'child-exists')!=saved or select.select([pidfds[saved['hostPid']]],[],[],0)[0]:raise RuntimeError('external final filter witness lost analyzer')
  protected={k:saved[k] for k in ['hostPid','startTicks','namespaces','scope']};protected['procInode']=comm_session.broker.identity['procInode']
  source=ROOT/'candidate_filter.py';file_stat=source.stat(follow_symlinks=False)
  source_pin={'path':str(source),'device':file_stat.st_dev,'inode':file_stat.st_ino,'byteLength':file_stat.st_size}
  return final_filter_witness.capture(analyzer_identity=protected,analyzer_pidfd=pidfds[saved['hostPid']],prefilter_status=boundary['hostStatus'],filter_source=source_pin,expected_filter_sha256=config['sourceHashes']['candidate_filter.py'],phase=witness_phase,notification=event,validate_notification=validate_notification)
 try:
  if standard_ipc_enabled:
   descriptor=ipc_tools.derive(label,hashlib.sha256((ROOT/'ipc_fixture.py').read_bytes()).hexdigest())
   standard_ipc_state=ipc_tools.host_create(descriptor);standard_ipc_phase='host-ready'
   report['ipcFixture']={'descriptor':descriptor,'hostInitial':ipc_tools.json_proof(standard_ipc_state)}
  analyzer_parent,analyzer_client=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET)
  analyzer_parent.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1);analyzer_parent.settimeout(.5);channels['analyzer']=analyzer_parent
  analyzer_transport_fd=analyzer_client.fileno()
  control_socket_type=analyzer_client.getsockopt(socket.SOL_SOCKET,socket.SO_TYPE)
  if analyzer_client.family!=socket.AF_UNIX or control_socket_type!=socket.SOCK_SEQPACKET:raise RuntimeError('unexpected owner control socket type')
  for role in ['bootstrap','helper']:
   a,b=socket.socketpair(socket.AF_UNIX,socket.SOCK_SEQPACKET);a.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1);a.settimeout(.5)
   # Enable credentials before spawn so a fast bundle never lacks SCM_CREDENTIALS.
   if role=='helper':b.setsockopt(socket.SOL_SOCKET,socket.SO_PASSCRED,1)
   channels[role]=a
   def evidence_log(name):
    fd=case_evidence.create_file(name,append=True,access=os.O_WRONLY)
    try:return os.fdopen(fd,'wb',buffering=0)
    except BaseException:
     os.close(fd);raise
   out=evidence_log(role+'.stdout');files.append(out)
   err=evidence_log(role+'.stderr');files.append(err)
   args=[sys.executable,'-I','-B',__file__,'--'+role,str(b.fileno()),str(os.getpid())]
   passfds=(b.fileno(),)
   if role=='bootstrap':args.append(str(analyzer_transport_fd));passfds+=(analyzer_transport_fd,)
   elif ipc_enabled:args.append('--c3-ipc')
   elif standard_ipc_enabled:args.append('--ipc-prerequisites')
   try:child=subprocess.Popen(args,pass_fds=passfds,stdin=subprocess.DEVNULL,stdout=out,stderr=err)
   finally:b.close()
   processes[role]=child;pin(child.pid);report[role+'HostPid']=child.pid
   if role=='bootstrap':analyzer_client.close();analyzer_client=None
  bootstrap_process=processes['bootstrap'];helper_process=processes['helper'];procfd=os.open('/proc/'+str(bootstrap_process.pid),os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW)
  anchor=identity(bootstrap_process.pid);helper_anchor=identity(helper_process.pid);report['bootstrapInitialIdentity']=anchor;report['helperInitialIdentity']=helper_anchor
  report['hostSentinelPids']=[os.getpid(),bootstrap_process.pid,helper_process.pid]
  report['hostSentinelIdentity']=pin_host_sentinels(bootstrap_process.pid,helper_process.pid,{'bootstrap':anchor,'helper':helper_anchor})
  if trusted_helper.sentinel_pids(report['hostSentinelIdentity'])!=report['hostSentinelPids'] or select.select([pidfds[bootstrap_process.pid],pidfds[helper_process.pid]],[],[],0)[0]:raise RuntimeError('host sentinel lost while it was pinned')
  phase='spawned'
  while len(closed)<len(channels):
   if time.monotonic()>deadline:raise TimeoutError('owner setup deadline')
   if comm_session is not None:
    health=comm_session.proof();report['brokerSession']=health
    if diagnostic_mode=='c4-task-cap':
     holds=(health.get('taskCap') or {}).get('holds',[])
     if holds and holds[-1].get('release') is None:observe_c4(holds[-1])
    if diagnostic_mode=='c2-caller-expiry' and health.get('diagnostic',{}).get('hold') is not None and health.get('diagnostic',{}).get('release') is None:
     hold=health['diagnostic']['hold']
     if health['diagnostic'].get('failure') or health.get('errors') or health.get('broker',{}).get('error'):raise RuntimeError('C2 hold failed before cancellation')
     if hold.get('callerHostTid')!=report['analyzerIdentity']['hostPid'] or hold.get('validBeforeHold') is not True or hold.get('analyzerIdentity',{}).get('startTicks')!=report['analyzerIdentity']['startTicks']:raise RuntimeError('C2 held request differs from analyzer authority')
     cancel_c2('validated request held before original injection',hold['notificationId'])
    if diagnostic_mode=='c2-event-budget' and health.get('broker',{}).get('error')=="RuntimeError('notification-budget-exhausted')":
     rows=health['broker'].get('events',[])
     if len(rows)!=512 or any(row.get('action')!='deny' or row.get('path')!='/proc/self/task/2147483647/comm' or row.get('callerHostTid')!=report['analyzerIdentity']['hostPid'] or row.get('flags')!=577 or row.get('mode')!=0o666 or row.get('responseExpired') for row in rows):raise RuntimeError('C2 ceiling lacks512 explicit missing-TID denials')
     cancel_c2('unchanged broker512-event ceiling')
    if health.get('broker',{}).get('error') or health.get('startFailure') or health.get('errors'):raise RuntimeError('thread-name broker supervision failed')
   if group and not stopSampling:
    try:
     observation=sample(group);report['samples'].append(observation)
     if observation['hostAvailableBytes']<8589934592:raise RuntimeError('measured host floor refusal')
    except OSError as exc:
     if exc.errno not in [errno.ENOENT,errno.ENODEV]:raise
     live=alive_pinned();report['samples'].append({'at':time.time(),'scopeSamplingUnavailable':error_record(exc),'livePinnedPids':live})
     if live:raise RuntimeError('scope sampling lost while a pinned participant remains live') from exc
     stopSampling=True;report['scopeDisappearanceAfterPinnedExits']=True
   selected=select.select([sock for role,sock in channels.items() if role not in closed],[],[],.5)[0]
   for channel in selected:
    role=next(k for k,sock in channels.items() if sock is channel)
    if role=='analyzer' and phase=='analyzer-image' and comm_session is None:
     current=identity(report['analyzerIdentity']['hostPid'],'child-exists')
     if current!=report['analyzerIdentity'] or select.select([pidfds[current['hostPid']]],[],[],0)[0]:raise RuntimeError('analyzer identity lost before broker handoff')
     pidns=next(row for row in report['namespaceBundle']['namespaces'] if row['name']=='pid')
     authority={'hostPid':current['hostPid'],'startTicks':current['startTicks'],'uid':1000,'gid':1000,'scopePath':group,'pidNamespace':{'device':pidns['device'],'inode':pidns['inode']},'innerTgid':current['NSpid'][-1]}
     try:
      comm_session=broker_session.BrokerSession.receive_and_start(channel,analyzer_identity=authority,analyzer_pidfd=pidfds[current['hostPid']],broker_module=broker_candidate,namespaces=config['namespaces'],source_hashes=config['sourceHashes'],expected_labels=broker_controls.EXPECTED_LABELS,timeout=3.0,diagnostic_mode='c1' if diagnostic_mode in ('c5-file-cap','c6-exit-seven','ipc-prerequisites') else diagnostic_mode,**({'final_filter_witness':external_filter_capture} if standard_ipc_enabled else {}))
     except broker_session.SessionError as exc:
      comm_session=exc.session;report['brokerSession']=exc.evidence;raise
     report['brokerAuthority']=authority;report['brokerSession']=comm_session.proof()
     report['events'].append({'stage':'analyzer-broker-listener','channel':'analyzer','verifiedTransfer':report['brokerSession']['transfer']})
     raw=json.dumps(comm_session.ready_ack).encode()
     if channel.send(raw)!=len(raw):raise RuntimeError('short broker-ready acknowledgment')
     report['brokerReadyAcknowledged']=True
     continue
    try:
     if standard_ipc_enabled and role=='helper' and phase=='proc-verified':
      event,cred=ipc_tools.receive_packet(channel,[(report['mounterIdentity']['hostPid'],1000,1000),(helper_process.pid,1000,1000)])
     elif ipc_enabled and role=='helper' and phase=='proc-verified':
      event,cred=abstract_ipc.receive_event(channel,[(report['mounterIdentity']['hostPid'],1000,1000),(helper_process.pid,1000,1000)])
     else:event,cred=receive(channel)
    except EOFError:closed.add(role);continue
    event['senderCredentials']=cred;event['channel']=role;report['events'].append(event);stage=event['stage']
    if stage in ['bootstrap-before-unshare','helper-ready']:
     expected='bootstrap' if stage=='bootstrap-before-unshare' else 'helper'
     if phase!='spawned' or role!=expected or cred['hostPid']!=processes[expected].pid or expected in ready:raise RuntimeError('wrong initial sender/phase')
     proof=event['proof']
     if proof['affinity']!=[0,1] or proof['status']['NoNewPrivs']!='1' or proof['apparmor']!='unconfined':raise RuntimeError('initial setup role not bounded/unconfined')
     if proof['status']['CapEff']!='0000000000000000':raise RuntimeError('unexpected initial host capability')
     ready.add(expected);report[expected+'InitialProof']=proof
     if expected=='bootstrap':
      initial_fds=host_fd_inventory(bootstrap_process.pid)
      for row in initial_fds:
       info=pathlib.Path('/proc/'+str(bootstrap_process.pid)+'/fdinfo/'+str(row['fd'])).read_text();fields=dict(line.split(':',1) for line in info.splitlines())
       row['mountId']=int(fields['mnt_id'].strip());row['fdinfoFlags']=int(fields['flags'].strip(),8)
       observed=os.stat('/proc/'+str(bootstrap_process.pid)+'/fd/'+str(row['fd']))
       row['rdevMajor']=os.major(observed.st_rdev);row['rdevMinor']=os.minor(observed.st_rdev)
       row['socketType']=control_socket_type if row['fd']==analyzer_transport_fd else None
       row['purpose']={0:'stdin: subprocess.DEVNULL opened by host harness',1:'stdout: host-created private evidence log',2:'stderr: host-created private evidence log',analyzer_transport_fd:'dedicated analyzer setup channel; must close before final boundary'}.get(row['fd'],'bootstrap setup descriptor; not authorized for final analyzer')
       row['requiredByAnalyzer']=row['fd'] in [0,1,2,analyzer_transport_fd]
      report['initialFdOrigin']={'schema':'f5-stdio-origin/v1','observer':'host owner','phase':'bootstrap blocked before namespace creation','processHostPid':bootstrap_process.pid,'fdTable':initial_fds}
     if ready=={'bootstrap','helper'}:
      cmd=['busctl','--user','call','org.freedesktop.systemd1','/org/freedesktop/systemd1','org.freedesktop.systemd1.Manager','StartTransientUnit','ssa(sv)a(sa(sv))',unit,'fail','7','PIDs','au','2',str(bootstrap_process.pid),str(helper_process.pid),'Slice','s','app.slice','MemoryMax','t','17179869184','MemorySwapMax','t','0','TasksMax','t','64','RuntimeMaxUSec','t','120000000','Description','s','Private CPU proc/analyzer authority '+label,'0']
      subprocess.run(cmd,check=True,capture_output=True,timeout=5);scopeCreated=True;props=systemctl(unit,'LoadState','ActiveState','ControlGroup','InvocationID','MemoryMax','MemorySwapMax','TasksMax','RuntimeMaxUSec');report['scope']=props;group=props['ControlGroup']
      if props['MemoryMax']!='17179869184' or props['MemorySwapMax']!='0' or props['TasksMax']!='64' or props['RuntimeMaxUSec']!='2min':raise RuntimeError('wrong scope limits')
      for name,process in processes.items():
       current=identity(process.pid);report[name+'ScopedIdentity']=current
       if current['scope']!='0::'+group or current['affinity']!=[0,1] or current['caps']['NoNewPrivs']!='1':raise RuntimeError('wrong scope/affinity/NNP for '+name)
      phase='scope-ready';channels['bootstrap'].send(b'S')
    elif stage=='namespace-pending':
     if role!='bootstrap' or cred['hostPid']!=bootstrap_process.pid or phase!='scope-ready' or select.select([pidfds[bootstrap_process.pid]],[],[],0)[0]:raise RuntimeError('bad pending namespace owner/phase')
     current=identity(bootstrap_process.pid,'pending-first-child')
     if current['startTicks']!=anchor['startTicks'] or current['parentHostPid']!=os.getpid():raise RuntimeError('bootstrap identity changed')
     if any(current['namespaces'][n]==anchor['namespaces'][n] for n in ['user','mnt','net','ipc']) or current['namespaces']['pid']!=anchor['namespaces']['pid']:raise RuntimeError('unexpected namespace transition')
     if event['proof']['pidNamespaceState']['state']!='expected-pending' or event['proof']['namespaces']['pid_for_children'] is not None:raise RuntimeError('wrong pending child witness')
     view=mount_snapshot(bootstrap_process.pid);report['bootstrapPendingMountView']=view
     if view['namespace']!=current['namespaces']['mnt'] or not mount_views_agree(view,event['proof']['mountView']) or not view['outwardSafe']:raise RuntimeError('pending mount namespace does not prove outward isolation')
     report['bootstrapPendingIdentity']=current;phase='pending';channels['bootstrap'].send(b'F')
    elif stage=='init-forked':
     if role!='bootstrap' or cred['hostPid']!=bootstrap_process.pid or phase not in ['pending','mapped','helper-authorized','mounter-authorized','proc-mounted','proc-verified','helper-reaped','analyzer-authorized','analyzer-image','analyzer-released','analyzer-waited'] or initForkedHost is not None:raise RuntimeError('bad init fork witness')
     initForkedHost=event['reaperHostPid']
     if not isinstance(initForkedHost,int) or initForkedHost<=1 or initForkedHost==bootstrap_process.pid:raise RuntimeError('bad fork host PID')
     if report.get('initIdentity',{}).get('hostPid',initForkedHost)!=initForkedHost:raise RuntimeError('fork witness disagrees with kernel init')
     report['initForkedHostPid']=initForkedHost
     if pendingFailure:
      if pendingFailure['senderCredentials']['hostPid']!=initForkedHost:raise RuntimeError('early init failure attribution mismatch')
      report['failure']=pendingFailure;raise ChildSetupStopped('attributed early init failure')
    elif stage=='init-ready-unmapped':
     if role!='bootstrap' or phase!='pending' or report.get('initIdentity') or pendingFailure:raise RuntimeError('unexpected init readiness phase')
     hostpid=cred['hostPid'];observed=identity(hostpid,'child-exists')
     if observed['parentHostPid']!=bootstrap_process.pid or observed['NSpid']!=[hostpid,1] or observed['NStgid']!=[hostpid,1]:raise RuntimeError('wrong init kernel relationship')
     pin(hostpid);again=identity(hostpid,'child-exists')
     if observed!=again or select.select([pidfds[hostpid]],[],[],0)[0]:raise RuntimeError('init identity changed while pinning')
     if initForkedHost is not None and initForkedHost!=hostpid:raise RuntimeError('wrong fork host PID')
     boot=identity(bootstrap_process.pid,'child-exists');report['bootstrapAfterFirstChildIdentity']=boot
     if boot['startTicks']!=anchor['startTicks'] or boot['parentHostPid']!=os.getpid() or select.select([pidfds[bootstrap_process.pid]],[],[],0)[0]:raise RuntimeError('lost pinned bootstrap')
     if boot['namespaces']['pid']!=anchor['namespaces']['pid'] or observed['namespaces']['pid']==anchor['namespaces']['pid'] or observed['namespaces']['pid']!=boot['namespaces']['pid_for_children'] or observed['namespaces']['pid_for_children']!=observed['namespaces']['pid']:raise RuntimeError('wrong post-child PID namespace binding')
     if any(observed['namespaces'][n]!=boot['namespaces'][n] or boot['namespaces'][n]!=report['bootstrapPendingIdentity']['namespaces'][n] for n in ['user','mnt','net','ipc']):raise RuntimeError('wrong shared namespace identity')
     if observed['scope']!='0::'+group or observed['affinity']!=[0,1] or observed['caps']['NoNewPrivs']!='1' or event['proof']['pid']!=1 or event['proof']['ppid']!=0:raise RuntimeError('wrong init scope/affinity/NNP/inner identity')
     report['initIdentity']=observed;report['mapGate']='identity-bound-before-parent-map-writes'
     write_maps(procfd,report['mapWrites'],os.getpid(),bootstrap_process.pid)
     report['bootstrapMappedIdentity']=identity(bootstrap_process.pid,'child-exists');report['initMappedHostIdentity']=identity(hostpid,'child-exists');phase='mapped';channels['bootstrap'].send(b'M')
    elif stage=='init-mapping-verified':
     proof=event['proof']
     if role!='bootstrap' or phase!='mapped' or cred['hostPid']!=report['initIdentity']['hostPid'] or not exact_maps(proof) or proof['uid']!=0 or proof['gid']!=0 or proof['pid']!=1 or proof['ppid']!=0 or proof['apparmor']!='unprivileged_userns (enforce)':raise RuntimeError('wrong mapped init witness')
     if len(report['mapWrites'])!=3 or not all(r['verified'] for r in report['mapWrites']):raise RuntimeError('incomplete mappings')
     current=identity(cred['hostPid'],'child-exists')
     if current['startTicks']!=report['initIdentity']['startTicks'] or current['namespaces']!=report['initIdentity']['namespaces'] or select.select([pidfds[cred['hostPid']]],[],[],0)[0]:raise RuntimeError('mapped init identity changed')
     view=mount_snapshot(cred['hostPid']);report['initMountViewBeforeProc']=view
     if view['namespace']!=current['namespaces']['mnt'] or not mount_views_agree(view,proof['mountView'],report['bootstrapPendingMountView'],report.setdefault('initReaderRelativeMountFields',[])) or not view['outwardSafe']:raise RuntimeError('init mount namespace does not prove outward isolation')
     exact_host_mounts('before helper handoff');report['initMappedProof']=proof;send_bundle(current);phase='helper-authorized'
    elif stage in ['helper-bundle-verified','helper-namespace-joined']:
     if role!='helper' or phase!='helper-authorized' or cred['hostPid']!=helper_process.pid:raise RuntimeError('unexpected helper setup witness')
    elif stage=='helper-forked':
     if role!='helper' or cred['hostPid']!=helper_process.pid or phase not in ['helper-authorized','mounter-authorized','proc-mounted','proc-verified'] or helperForkedHost is not None:raise RuntimeError('bad helper fork witness')
     helperForkedHost=event['mounterHostPid']
     if not isinstance(helperForkedHost,int) or helperForkedHost<=1 or helperForkedHost in report['hostSentinelPids']:raise RuntimeError('bad proc-mounter host PID')
     if report.get('mounterIdentity',{}).get('hostPid',helperForkedHost)!=helperForkedHost:raise RuntimeError('fork witness disagrees with mounter kernel identity')
     report['helperForkedHostPid']=helperForkedHost
     if pendingFailure:
      if pendingFailure['senderCredentials']['hostPid']!=helperForkedHost:raise RuntimeError('early mounter failure attribution mismatch')
      report['failure']=pendingFailure;raise ChildSetupStopped('attributed early mounter failure')
    elif stage=='proc-mounter-ready':
     if role!='helper' or phase!='helper-authorized' or report.get('mounterIdentity') or pendingFailure:raise RuntimeError('unexpected proc mounter readiness')
     hostpid=cred['hostPid'];proof=event['proof'];current=identity(hostpid,'child-exists');pin(hostpid)
     if current!=identity(hostpid,'child-exists') or select.select([pidfds[hostpid]],[],[],0)[0]:raise RuntimeError('proc mounter changed while pinning')
     if current['parentHostPid']!=helper_process.pid or len(current['NSpid'])!=2 or current['NSpid']!=[hostpid,proof['pid']] or current['NStgid']!=current['NSpid'] or proof['pid']<=1 or proof['ppid']!=0:raise RuntimeError('proc mounter not active in correct private PID namespace')
     if current['namespaces']!=report['initIdentity']['namespaces'] or proof['namespaces']!=current['namespaces'] or current['scope']!='0::'+group or current['affinity']!=[0,1] or current['caps']['NoNewPrivs']!='1' or proof['apparmor']!='unconfined':raise RuntimeError('wrong mounter authority/scope/namespace')
     if helperForkedHost is not None and helperForkedHost!=hostpid:raise RuntimeError('wrong proc-mounter fork PID')
     helper_now=identity(helper_process.pid,'child-exists');report['helperJoinedIdentity']=helper_now
     if helper_now['startTicks']!=helper_anchor['startTicks'] or helper_now['parentHostPid']!=os.getpid() or helper_now['namespaces']['pid']!=helper_anchor['namespaces']['pid'] or helper_now['namespaces']['pid_for_children']!=current['namespaces']['pid']:raise RuntimeError('helper host/PID-for-children identity lost')
     view=mount_snapshot(hostpid);report['mounterMountViewBeforeProc']=view
     if not mount_views_agree(view,proof['mountView'],report['bootstrapPendingMountView'],report.setdefault('mounterReaderRelativeMountFields',[])) or view!=report['initMountViewBeforeProc'] or not view['outwardSafe']:raise RuntimeError('mounter topology changed before proc mount')
     exact_host_mounts('before exact proc mount');report['mounterIdentity']=current;report['mounterReadyProof']=proof;phase='mounter-authorized';channels['helper'].send(b'P')
    elif stage=='setup-operation-begin':
     if standard_ipc_enabled and phase=='proc-verified':
      verify_standard_mounter(cred)
      if role!='helper' or standard_ipc_phase!='armed' or report['ipcFixture'].get('mountOperation') or (event['source'],event['target'],event['filesystem'],event['flags'],event.get('data'))!=('mqueue','/dev/mqueue','mqueue',14,None):raise RuntimeError('unexpected IPC mqueue mount operation')
      report['ipcFixture']['mountOperation']=event;continue
     if role!='helper' or phase!='mounter-authorized' or cred['hostPid']!=report['mounterIdentity']['hostPid'] or report.get('mountOperation'):raise RuntimeError('unexpected mount operation witness')
     if event['source']!='proc' or event['target']!='/proc' or event['filesystem']!='proc' or event['flags']!=14 or event.get('data') is not None:raise RuntimeError('wrong proc mount tuple')
     report['mountOperation']=event
    elif stage=='setup-operation-end':
     if standard_ipc_enabled and phase=='proc-verified':
      verify_standard_mounter(cred)
      if role!='helper' or standard_ipc_phase!='armed' or not report['ipcFixture'].get('mountOperation') or not event['success'] or report['ipcFixture'].get('mountCompleted'):raise RuntimeError('unexpected IPC mqueue mount completion')
      report['ipcFixture']['mountCompleted']=event;continue
     if role!='helper' or phase!='mounter-authorized' or cred['hostPid']!=report['mounterIdentity']['hostPid'] or not report.get('mountOperation') or not event['success']:raise RuntimeError('bad proc mount completion')
     report['mountOperationCompleted']=event
    elif stage=='proc-mounted':
     if role!='helper' or phase!='mounter-authorized' or cred['hostPid']!=report['mounterIdentity']['hostPid'] or not report.get('mountOperationCompleted'):raise RuntimeError('unexpected fresh proc proof')
     proof=event['proof'];current=identity(cred['hostPid'],'child-exists')
     if current!=report['mounterIdentity'] or select.select([pidfds[current['hostPid']]],[],[],0)[0]:raise RuntimeError('mounter identity changed after proc mount')
     record_sentinel_liveness('proc-mounted',('bootstrap','helper'),confirm_proc_proof(proof,current,report['initIdentity'],report['hostSentinelIdentity'],'unconfined',[1,current['NSpid'][-1]]))
     raw=pathlib.Path('/proc/'+str(current['hostPid'])+'/mountinfo').read_text();report['procOverlay']=verify_proc_overlay(report['initMountViewBeforeProc'],raw,proof['mountinfo'])
     exact_host_mounts('while fresh proc mounted');report['procMountedProof']=proof;phase='proc-mounted'
     channels['bootstrap'].send(json.dumps({'gate':'verify-proc','hostSentinels':report['hostSentinelIdentity']}).encode())
    elif stage=='init-proc-verified':
     if role!='bootstrap' or phase!='proc-mounted' or cred['hostPid']!=report['initIdentity']['hostPid']:raise RuntimeError('unexpected confined PID1 fresh-proc witness')
     proof=event['proof'];current=identity(cred['hostPid'],'child-exists')
     if current['startTicks']!=report['initIdentity']['startTicks'] or current['namespaces']!=report['initIdentity']['namespaces'] or select.select([pidfds[current['hostPid']]],[],[],0)[0]:raise RuntimeError('confined PID1 identity changed')
     record_sentinel_liveness('init-proc-verified',('bootstrap','helper'),confirm_proc_proof(proof,current,report['initIdentity'],report['hostSentinelIdentity'],'unprivileged_userns (enforce)',[1,report['mounterIdentity']['NSpid'][-1]],local_starts={report['mounterIdentity']['NSpid'][-1]:report['mounterIdentity']['startTicks']}))
     # Both PID1 and the setup child are still alive. PID1's numeric view contains both.
     if set(proof['numericProcPids'])!={1,report['mounterIdentity']['NSpid'][-1]}:raise RuntimeError('confined PID1 proc task set mismatch')
     raw=pathlib.Path('/proc/'+str(current['hostPid'])+'/mountinfo').read_text();report['initProcOverlay']=verify_proc_overlay(report['initMountViewBeforeProc'],raw,proof['mountinfo'])
     if report['initProcOverlay']['newProcMount']!=report['procOverlay']['newProcMount']:raise RuntimeError('confined PID1 sees another proc mount')
     exact_host_mounts('after PID1 proc verification');report['initProcProof']=proof;phase='proc-verified'
     if ipc_enabled:
      import abstract_ipc
      descriptor=abstract_ipc.derive(label,os.readlink('/proc/self/ns/net'),report['mounterIdentity']['namespaces']['net'],hashlib.sha256((ROOT/'abstract_ipc.py').read_bytes()).hexdigest())
      report['abstractIpcDescriptor']=descriptor
      verify_ipc_mounter({'hostPid':report['mounterIdentity']['hostPid'],'uid':1000,'gid':1000})
      ipc_fixture=abstract_ipc.HostFixture(descriptor,identity=lambda:{'pid':os.getpid(),'net':os.readlink('/proc/self/ns/net')})
      ipc_phase='starting';ipc_fixture.start();report['abstractIpc']=ipc_fixture.proof()
      ipc_phase='armed';ipc_send(ipc_fixture.arm_packet())
     elif standard_ipc_enabled:
      verify_standard_mounter({'hostPid':report['mounterIdentity']['hostPid'],'uid':1000,'gid':1000})
      standard_ipc_phase='armed';ipc_send({'schema':'f5-ipc-arm/v1','descriptor':standard_ipc_state['descriptor'],'hostMqIdentity':standard_ipc_state['mqIdentity']})
     else:channels['helper'].send(b'X')
    elif stage in ['ipc-ready','ipc-closed']:
     if not standard_ipc_enabled or role!='helper' or phase!='proc-verified' or standard_ipc_state is None:raise RuntimeError('unexpected standard IPC fixture event')
     verify_standard_mounter(cred);proof=event['proof'];expected_identity={'pid':report['mounterIdentity']['NSpid'][-1],'ipc':report['mounterIdentity']['namespaces']['ipc'],'mnt':report['mounterIdentity']['namespaces']['mnt']}
     if proof.get('identity')!=expected_identity or proof.get('descriptor')!=standard_ipc_state['descriptor']:raise RuntimeError('standard IPC proof identity differs')
     if stage=='ipc-ready':
      if standard_ipc_phase!='armed':raise RuntimeError('duplicate IPC readiness')
      raw=pathlib.Path('/proc/'+str(cred['hostPid'])+'/mountinfo').read_text()
      report['ipcFixture']['mountObservation']=verify_ipc_overlay(report['initMountViewBeforeProc'],report['initProcOverlay']['hostRaw'],raw,proof)
      if bool(proof.get('mqueueMountRepaired'))!=bool(report['ipcFixture'].get('mountCompleted')):raise RuntimeError('mqueue mount branch lacks exact operation witness')
      exact_host_mounts('after private IPC setup');report['ipcFixture']['privateReady']=proof
      report['ipcFixture']['hostWhilePrivateAlive']=ipc_tools.host_check_private(standard_ipc_state,proof)
      standard_ipc_phase='acknowledged';channels['helper'].send(b'I')
     else:
      if standard_ipc_phase!='acknowledged' or proof.get('pass') is not True or proof.get('privateDescriptorsClosed') is not True or proof.get('hostAcknowledgedWhilePrivateObjectsAlive') is not True:raise RuntimeError('IPC closure not qualified')
      if any(proof.get(k)!=report['ipcFixture']['privateReady'].get(k) for k in ['privatePositives','owned','mqIdentity','mountinfoBefore','mountinfoAfter','mqueueMountRepaired']):raise RuntimeError('IPC closure changed ready evidence')
      report['ipcFixture']['privateClosed']=proof;standard_ipc_phase='closed';channels['helper'].send(b'X')
    elif stage in ['c3-ready','c3-closed']:
     if not ipc_enabled or role!='helper' or phase!='proc-verified' or ipc_fixture is None:raise RuntimeError('unexpected C3 fixture packet')
     verify_ipc_mounter(cred)
     if event.get('proof',{}).get('identity')!={'pid':report['mounterIdentity']['NSpid'][-1],'net':report['abstractIpcDescriptor']['privateNet']}:raise RuntimeError('C3 proof differs from pinned private process')
     if stage=='c3-ready':
      if ipc_phase!='armed':raise RuntimeError('duplicate or out-of-order C3 ready')
      ipc_fixture.accept_ready(event['proof']);report['abstractIpc']=ipc_fixture.proof()
      ipc_phase='cross-requested';ipc_send(ipc_fixture.cross_packet())
     else:
      if ipc_phase!='cross-requested':raise RuntimeError('duplicate or out-of-order C3 closure')
      ipc_fixture.accept_closed(event['proof']);ipc_fixture.close();report['abstractIpc']=ipc_fixture.proof()
      if report['abstractIpc'].get('pass') is not True:raise RuntimeError('C3 socket proof or closure incomplete')
      ipc_phase='closed';channels['helper'].send(b'X')
    elif stage=='helper-wait':
     if role!='helper' or cred['hostPid']!=helper_process.pid or helperForkedHost is None or event['mounterHostPid']!=helperForkedHost or report.get('helperWait'):raise RuntimeError('wrong helper child exit witness')
     report['helperWait']=event
     record_validated_wait(report,'helperWait',event)
     if event['returnCode']!=0:raise ChildSetupStopped('trusted proc mounter failed')
     if phase!='proc-verified':raise RuntimeError('helper child exited before proc qualification')
     if ipc_enabled and (ipc_phase!='closed' or report.get('abstractIpc',{}).get('pass') is not True):raise RuntimeError('helper exited before C3 fixture closure')
     if standard_ipc_enabled and standard_ipc_phase!='closed':raise RuntimeError('helper exited before IPC fixture closure')
     phase='helper-reaped'
     helper_code=helper_process.wait(timeout=5)
     if helper_code!=0 or not all(select.select([pidfds[p]],[],[],0)[0] for p in [helper_process.pid,report['mounterIdentity']['hostPid']]):raise RuntimeError('trusted mount authority not fully settled')
     report['mountAuthoritySettledBeforeAnalyzer']={'helperReturnCode':helper_code,'helperPidfdTerminal':True,'mounterPidfdTerminal':True}
     artifact_evidence=case_evidence.create_directory('artifacts');artifact=artifact_evidence.path
     for name in ['mount-target','bind-source']:
      child_evidence=artifact_evidence.create_directory(name);child_evidence.close()
     def fixture(name,data):
      target=artifact/name
      fd=artifact_evidence.create_file(name,access=os.O_WRONLY)
      try:
       if os.write(fd,data)!=len(data):raise RuntimeError('short fixture preparation')
       if diagnostic_mode=='c5-file-cap' and name=='output.bin':report['fileLimitFixture']={'identity':private_evidence.descriptor_identity(fd),'initialBytes':len(data)}
      finally:os.close(fd)
      return {'path':str(target),'sha256':hashlib.sha256(data).hexdigest(),'byteLength':len(data)}
     inp=fixture('input.bin',b'private CPU exact input control\n');out=fixture('output.bin',b'');denied=fixture('denied.bin',b'private denied file control\n')
     capsule=json.loads(pathlib.Path('/home/user/.local/share/zerobandwidth/forensics-spatial-v1-candidate5/spatial-environment.json').read_text())
     config={'schema':'f5-proccpu-config/v2','cpuDiagnosticMode':diagnostic_mode,'sourceHashes':{name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in ['analyzer_cpu.py','sandbox.py','candidate_filter.py','broker_core.py','stdio_handoff.py','fd_manifest_contract.py','final_image.py','socket_observation.py','length_diagnostic.py','trace_attach.py','private_evidence.py','socket_sentinel.py','broker_candidate.py','broker_session.py','broker_controls.py','lifecycle_controls.py','task_controls.py','file_controls.py','ipc_fixture.py','trusted_helper.py']},'executable':capsule['executable'],'namespaces':report['initIdentity']['namespaces'],'scopePath':group,'hostSentinelPids':report['hostSentinelPids'],'hostSentinels':report['hostSentinelIdentity'],'artifactRoot':str(artifact),'input':inp,'outputPath':out['path'],'deniedFile':denied}
     if standard_ipc_enabled:config['ipcFixture']=standard_ipc_state['descriptor']
     origin=report['initialFdOrigin'];control_origin=next(x for x in origin['fdTable'] if x['fd']==analyzer_transport_fd)
     control_reference={k:control_origin[k] for k in ['fd','device','inode','mode','mountId','inheritable','target','rdevMajor','rdevMinor','socketType']}
     control_reference['flags']=control_origin['fdinfoFlags']|os.O_NONBLOCK
     cwd=os.getcwd();cwdstat=os.stat(cwd,follow_symlinks=False);owner_identity=identity(os.getpid())
     proc=report['procOverlay']['newProcMount']
     config['stdio']={'origin':origin,'logPaths':{'stdout':str(work/'bootstrap.stdout'),'stderr':str(work/'bootstrap.stderr')},
      'ownerIdentity':{'hostPid':os.getpid(),'startTicks':owner_identity['startTicks']},'controlReference':control_reference,
      'expectedCwd':{'path':cwd,'device':cwdstat.st_dev,'inode':cwdstat.st_ino},'expectedHostGroups':os.getgroups(),
      'capBnd':report['initIdentity']['caps']['CapBnd'],
      'proc':{'mountId':proc['mountId'],'parentMountId':proc['parentId'],'device':proc['device'],'mountPoint':proc['mountPoint'],'root':proc['root'],'fsType':proc['fsType'],'source':proc['source'],'propagation':proc['propagation'],'pidNamespace':config['namespaces']['pid']}}
     final_image.validate_stdio_config(config)
     sentinel=socket_sentinel.derive(config)
     artifact_evidence.verify()
     if sentinel['artifactRoot']!=str(artifact_evidence.path) or sentinel['cwd']!=cwd:raise RuntimeError('connect sentinel authority differs from pinned artifact/cwd')
     try:os.stat(sentinel['basename'],dir_fd=artifact_evidence.fd,follow_symlinks=False)
     except FileNotFoundError as exc:
      if exc.errno!=errno.ENOENT:raise
      report['connectSentinel']={'descriptor':sentinel,'absence':{'operation':'stat','relativeTo':'pinned artifact directory fd','followSymlinks':False,'errno':exc.errno}}
     else:raise RuntimeError('connect sentinel collision; refusing existing entry')
     artifact_evidence.verify()
     config_path=work/'analyzer-config.json';case_evidence.write_json('analyzer-config.json',config);report['analyzerConfig']=config
     case_evidence.write_json('stdio-origin.json',report['initialFdOrigin'])
     phase='analyzer-authorized';channels['bootstrap'].send(json.dumps({'gate':'run-analyzer','configPath':str(config_path)}).encode())
    elif stage=='init-authority-dropped':
     if role!='bootstrap' or phase!='analyzer-authorized' or cred['hostPid']!=report['initIdentity']['hostPid']:raise RuntimeError('unexpected init authority proof')
     caps=identity(cred['hostPid'],'child-exists')['caps']
     if caps!=event['caps'] or caps['NoNewPrivs']!='1' or any(caps[k]!='0000000000000000' for k in ['CapEff','CapPrm','CapInh','CapAmb']):raise RuntimeError('PID1 capabilities remain')
     report['initDroppedCaps']=caps
     channels['bootstrap'].send(b'D')
    elif stage=='analyzer-forked':
     if role!='bootstrap' or cred['hostPid']!=report['initIdentity']['hostPid'] or analyzer_inner is not None or not report.get('initDroppedCaps'):raise RuntimeError('bad analyzer fork witness')
     analyzer_inner=event['namespacePid']
     if type(analyzer_inner)!=int or analyzer_inner<=1 or analyzer_inner==report['mounterIdentity']['NSpid'][-1]:raise RuntimeError('invalid analyzer namespace PID')
     if report.get('analyzerIdentity',{}).get('NSpid',[None,analyzer_inner])[-1]!=analyzer_inner:raise RuntimeError('fork/image PID disagreement')
     report['analyzerForkedNamespacePid']=analyzer_inner
    elif stage=='analyzer-final-image':
     if role!='analyzer' or phase!='analyzer-authorized' or report.get('analyzerIdentity'):raise RuntimeError('unexpected analyzer image')
     hostpid=cred['hostPid'];current=identity(hostpid,'child-exists');pin(hostpid)
     if current!=identity(hostpid,'child-exists') or select.select([pidfds[hostpid]],[],[],0)[0]:raise RuntimeError('analyzer changed while pinning')
     if current['parentHostPid']!=report['initIdentity']['hostPid'] or current['NSpid']!=[hostpid,event['pid']] or current['NStgid']!=current['NSpid'] or event['ppid']!=1:raise RuntimeError('analyzer PID ancestry mismatch')
     if analyzer_inner is not None and analyzer_inner!=event['pid']:raise RuntimeError('analyzer fork/image mismatch')
     if current['namespaces']!=config['namespaces'] or event['namespaces']!=config['namespaces'] or current['scope']!='0::'+group or current['affinity']!=[0,1]:raise RuntimeError('analyzer namespace/resource mismatch')
     if ipc_enabled and (ipc_phase!='closed' or current['namespaces']['net']!=report['abstractIpcDescriptor']['privateNet'] or report.get('abstractIpc',{}).get('pass') is not True):raise RuntimeError('analyzer lacks qualified C3 network namespace')
     if event['apparmor']!='unprivileged_userns (enforce)' or event['dumpable']!=0 or event['sourceHashes']!=config['sourceHashes']:raise RuntimeError('analyzer authority/source mismatch')
     record_sentinel_liveness('analyzer-final-image',('bootstrap',),confirm_analyzer_sentinels(event,report['hostSentinelIdentity'],current,bool(select.select([pidfds[helper_process.pid]],[],[],0)[0])))
     if current['caps']['NoNewPrivs']!='1' or any(current['caps'][k]!='0000000000000000' for k in ['CapEff','CapPrm','CapInh','CapAmb']):raise RuntimeError('analyzer capabilities remain')
     actual=final_image.host_fd_table(hostpid,config['stdio']['controlReference'])
     records=[json.loads(line) for line in (work/'bootstrap.stdout').read_text().splitlines() if line.strip()]
     preexec=[r for r in records if r.get('stage')=='analyzer-preexec-manifest']
     if len(preexec)!=1:raise RuntimeError('missing or duplicate trusted preexec manifest')
     evidence={'identity':current,'context':final_image.host_context(hostpid)}
     authority=final_image.validate_final_image(actual,event['fdInventory'],preexec[0],config,evidence)
     report['analyzerPreexecManifest']=preexec[0];report['analyzerFdAuthority']=authority;report['analyzerFinalHostContext']=evidence['context']
     report['analyzerIdentity']=current;report['analyzerFinalImage']=event;report['analyzerInitialFdInventory']=actual;report['analyzerExecuted']=True
     exact_host_mounts('before analyzer policy');phase='analyzer-image';channels['analyzer'].send(b'A')
    elif stage=='analyzer-boundary-stopped':
     if comm_session is None or report.get('brokerReadyAcknowledged') is not True:raise RuntimeError('analyzer reached boundary without a ready broker')
     if role!='bootstrap' or phase!='analyzer-image' or cred['hostPid']!=report['initIdentity']['hostPid'] or event['namespacePid']!=analyzer_inner or not os.WIFSTOPPED(event['rawWaitStatus']) or event['stopSignal']!=signal.SIGSTOP:raise RuntimeError('wrong stopped-boundary witness')
     current=identity(report['analyzerIdentity']['hostPid'],'child-exists')
     if current!=report['analyzerIdentity'] or select.select([pidfds[current['hostPid']]],[],[],0)[0]:raise RuntimeError('analyzer identity lost at boundary')
     status=read_status('/proc/'+str(current['hostPid'])+'/status')
     if not status['State'].startswith(('T','t')):raise RuntimeError('analyzer not kernel-stopped for FD proof')
     actual=final_image.host_fd_table(current['hostPid'],config['stdio']['controlReference'])
     final_image.validate_boundary(actual,report['analyzerFdAuthority'])
     rows=[json.loads(line) for line in (work/'bootstrap.stdout').read_text().splitlines() if line.strip()]
     boundary=[r for r in rows if r.get('stage')=='analyzer-boundary-ready']
     if len(boundary)!=1 or not boundary[0]['transportClosed'] or not boundary[0]['landlockInstalled'] or boundary[0]['finalFilterInstalled']:raise RuntimeError('missing boundary marker')
     report['analyzerBoundary']={'wait':event,'hostStatus':status,'fds':actual,'marker':boundary[0]}
     try:
      late_trace=trace_attach.LateTrace.start(current['hostPid'],current,
       lambda pid:identity(pid,'child-exists'),lambda pid:read_status('/proc/'+str(pid)+'/status'),
       lambda pid:not bool(select.select([pidfds[pid]],[],[],0)[0]),work,evidenceOwner=case_evidence,**({'taskCap':True} if diagnostic_mode=='c4-task-cap' else {}))
     except BaseException as exc:
      late_trace=getattr(exc,'traceOwner',None)
      report['lateTrace']=getattr(exc,'traceReport',{'unrecorded':error_record(exc)})
      raise
     report['lateTrace']=late_trace.report()
     phase='analyzer-released';channels['bootstrap'].send(b'R')
    elif stage=='analyzer-wait':
     if role!='bootstrap' or cred['hostPid']!=report['initIdentity']['hostPid'] or event['namespacePid']!=analyzer_inner or report.get('analyzerWait'):raise RuntimeError('wrong analyzer exit authority')
     report['analyzerWait']=event
     record_validated_wait(report,'analyzerWait',event)
     if event['returnCode']!=0:raise ChildSetupStopped('analyzer failed CPU prerequisite')
     if phase!='analyzer-released':raise RuntimeError('analyzer exited without complete boundary')
     phase='analyzer-waited'
    elif stage=='init-analyzer-complete':
     if role!='bootstrap' or phase!='analyzer-waited' or cred['hostPid']!=report['initIdentity']['hostPid'] or event['analyzerReturnCode']!=0 or event['adoptedReaped']:raise RuntimeError('wrong reaper completion')
     report['initAnalyzerComplete']=event
    elif stage=='reaper-wait':
     if role!='bootstrap' or cred['hostPid']!=bootstrap_process.pid or initForkedHost is None or event['reaperHostPid']!=initForkedHost or report.get('reaperWait'):raise RuntimeError('wrong init exit witness')
     report['reaperWait']=event
     record_validated_wait(report,'reaperWait',event)
    elif stage=='setup-failed':
     allowed={p.pid for p in processes.values()}|{x for x in [initForkedHost,helperForkedHost,report.get('initIdentity',{}).get('hostPid'),report.get('mounterIdentity',{}).get('hostPid')] if x}
     if cred['hostPid'] in allowed:report.setdefault('failure',event);raise ChildSetupStopped('trusted setup participant failed')
     if pendingFailure is None and ((role=='bootstrap' and phase=='pending' and event.get('role')=='namespace-init') or (role=='helper' and phase=='helper-authorized' and event.get('role')=='proc-mounter')):pendingFailure=event;report['unattributedEarlyFailure']=event
     else:raise RuntimeError('unrecognized setup failure sender')
    else:raise RuntimeError('unknown setup event '+stage)
  if pendingFailure:raise RuntimeError('early setup failure has no matching fork witness')
  for child in processes.values():child.wait(timeout=5)
  if late_trace is None:raise RuntimeError('missing required diagnostic tracer')
  report['lateTrace']=late_trace.settle(timeout=3)
  rows=[json.loads(line) for line in (work/'bootstrap.stdout').read_text().splitlines() if line.strip()]
  outcomes=[r for r in rows if r.get('stage')=='analyzer-cpu-result'];report['analyzerOutcomes']=outcomes
  if len(outcomes)!=1 or outcomes[0].get('pass') is not True:raise RuntimeError('analyzer CPU report missing or failed')
  if comm_session is None or not select.select([pidfds[report['analyzerIdentity']['hostPid']]],[],[],0)[0]:raise RuntimeError('broker completion requires a terminal pinned analyzer')
  report['brokerSession']=comm_session.stop_and_join(timeout=3.0)
  proof=report['brokerSession']
  if proof.get('threadAlive') or proof.get('pinsClosed') is not True or proof.get('errors') or proof.get('startFailure') or proof.get('broker',{}).get('error') or proof.get('broker',{}).get('done') is not True or proof.get('observations',{}).get('complete') is not True:raise RuntimeError('broker terminal proof incomplete')
  if diagnostic_mode=='c4-task-cap':
   events=proof['broker']['events']
   if proof.get('taskCap',{}).get('complete') is not True or len(events)!=16 or sum(x.get('action')=='atomic-addfd-send' for x in events)!=3 or sum(x.get('action')=='deny' for x in events)!=13 or any(x.get('responseExpired') for x in events) or len(report['taskCap']['phases'])!=3:raise RuntimeError('C4 final hold/event evidence incomplete')
   report['taskCap']['ownerObservationsComplete']=True
  if diagnostic_mode=='c5-file-cap':
   events=proof['broker']['events']
   if len(events)!=13 or sum(x.get('action')=='atomic-addfd-send' for x in events)!=3 or sum(x.get('action')=='deny' for x in events)!=10 or any(x.get('responseExpired') for x in events):raise RuntimeError('C5 unexpected broker event changes')
   report['fileLimitObservation']={}
   c5_output_observation(artifact_evidence,report['fileLimitFixture'],outcomes[0],report['fileLimitObservation'])
  if standard_ipc_enabled:
   witness=proof.get('finalFilterWitnesses',{})
   if witness.get('complete') is not True or standard_ipc_phase!='closed' or outcomes[0].get('posixShm',{}).get('pass') is not True:raise RuntimeError('IPC/final-filter prerequisite result incomplete')
   report['ipcFixture']['externalFinalSeccomp']=witness
  report['pass']=bool(report.get('initProcProof')) and bool(report.get('initAnalyzerComplete')) and report.get('analyzerWait',{}).get('returnCode')==0 and report.get('helperWait',{}).get('returnCode')==0 and report.get('reaperWait',{}).get('returnCode')==0 and all(p.returncode==0 for p in processes.values()) and not report.get('failure')
 except ChildSetupStopped as exc:report['stoppedSetup']=str(exc)
 except BaseException as exc:
  if ipc_enabled and hasattr(exc,'evidence'):report['abstractIpcFailureEvidence']=exc.evidence
  if standard_ipc_enabled and hasattr(exc,'evidence'):report['ipcFailureEvidence']=exc.evidence
  report['ownerError']={'phase':phase,**error_record(exc),'traceback':[{'file':f.f_code.co_filename,'line':line,'function':f.f_code.co_name} for f,line in traceback.walk_tb(exc.__traceback__)]};traceback.print_exc()
 finally:
  errors=[]
  def cleanup_error(action,exc):errors.append({'action':action,**error_record(exc)});report['pass']=False
  if ipc_fixture is not None:
   try:ipc_fixture.close()
   except BaseException as exc:cleanup_error('close C3 host fixture',exc)
   try:report['abstractIpc']=ipc_fixture.proof()
   except BaseException as exc:cleanup_error('retain C3 fixture proof',exc)
   if ipc_phase!='closed' or report.get('abstractIpc',{}).get('pass') is not True:report['pass']=False
  if late_trace is not None:
   try:
    late_trace.cleanup(timeout=3);report['lateTrace']=late_trace.report()
    if report['lateTrace'].get('retainedCleanupAuthority') or (report['lateTrace'].get('tracerPid') and report['lateTrace'].get('tracerReaped') is not True):raise RuntimeError('diagnostic tracer remains unresolved')
   except BaseException as exc:cleanup_error('settle exact diagnostic tracer',exc)
  # Preserve the reaper's terminal witness before escalating against PID1.
  # R is the existing PID1 wait tail, and is safe for cleanup ONLY after the
  # exact analyzer pidfd is terminal. It must never resume a live analyzer.
  cleanup_start=time.monotonic();drain_deadline=cleanup_start+3;drain_events=0
  report['terminalDrain']={'startedAt':time.time(),'deadlineSeconds':3,'eventLimit':64,'reapOnlyGate':None,'accepted':[],'rejected':[]}
  def pinned_terminal(pid):return pid in pidfds and bool(select.select([pidfds[pid]],[],[],0)[0])
  def stable_sender(key,cred):
   saved=report.get(key)
   if not saved or cred!={'hostPid':saved['hostPid'],'uid':1000,'gid':1000} or saved['hostPid'] not in pidfds:raise RuntimeError('cleanup lifecycle sender not pinned authority')
   if pinned_terminal(saved['hostPid']):return 'queued message from pinned terminated trusted sender'
   try:current=identity(saved['hostPid'],'child-exists')
   except (FileNotFoundError,ProcessLookupError,NamespaceObservationError):
    if not pinned_terminal(saved['hostPid']):raise RuntimeError('cleanup sender disappeared before pidfd terminal')
    return 'queued message from pinned terminated trusted sender'
   if any(current[k]!=saved[k] for k in ['hostPid','startTicks','parentHostPid','NSpid','NStgid','namespaces','scope']):raise RuntimeError('cleanup lifecycle sender identity changed')
   return 'pinned sender identity matched'
  def accept_terminal(event,cred,role):
   stage=event.get('stage')
   if stage in ['analyzer-wait','init-analyzer-complete']:
    if role!='bootstrap':raise RuntimeError('cleanup lifecycle wrong channel')
    authority=stable_sender('initIdentity',cred)
    if stage=='analyzer-wait':
     if type(analyzer_inner)!=int or event.get('namespacePid')!=analyzer_inner or report.get('analyzerWait'):raise RuntimeError('cleanup analyzer wait duplicate or wrong child')
     report['analyzerWait']=event;record_validated_wait(report,'analyzerWait',event)
    else:
     wait=report.get('validatedWaits',{}).get('analyzerWait')
     if not wait or type(event.get('analyzerReturnCode'))!=int or event['analyzerReturnCode']!=wait['returnCode'] or event.get('adoptedReaped')!=[] or report.get('initAnalyzerComplete'):raise RuntimeError('cleanup reaper completion disagrees with analyzer wait')
     report['initAnalyzerComplete']=event
   elif stage=='reaper-wait':
    if role!='bootstrap' or initForkedHost is None or event.get('reaperHostPid')!=initForkedHost or report.get('reaperWait'):raise RuntimeError('cleanup init wait duplicate or wrong child')
    saved=report.get('bootstrapMappedIdentity')
    if not saved or cred!={'hostPid':saved['hostPid'],'uid':1000,'gid':1000}:raise RuntimeError('cleanup bootstrap sender mismatch')
    verify_wait_event(event)
    # PID1's death can remove bootstrap's pid_for_children link before bootstrap
    # exits. Wait our own direct child instead of treating that link as live authority.
    if not pinned_terminal(saved['hostPid']):
     remaining=drain_deadline-time.monotonic()
     if remaining<=0:raise TimeoutError('bootstrap terminal witness deadline')
     processes['bootstrap'].wait(timeout=remaining)
    if not pinned_terminal(saved['hostPid']):raise RuntimeError('bootstrap wait lacks terminal pidfd')
    authority=stable_sender('bootstrapMappedIdentity',cred)
    report['reaperWait']=event;record_validated_wait(report,'reaperWait',event)
   else:raise RuntimeError('unexpected lifecycle event during terminal drain: '+str(stage))
   report['terminalDrain']['accepted'].append({'stage':stage,'authority':authority})
  target=report.get('analyzerIdentity',{}).get('hostPid')
  if target in pidfds:
   try:
    if not pinned_terminal(target):
     report.setdefault('cleanupSignals',[]).append({'pid':target,'signal':'SIGKILL','role':'analyzerIdentity'})
     signal.pidfd_send_signal(pidfds[target],signal.SIGKILL)
    # A timeout/identity failure retains unknown; no recovery affinity, no new gate.
    select.select([pidfds[target]],[],[],min(1,max(0,drain_deadline-time.monotonic())))
    if phase=='analyzer-image' and report.get('analyzerBoundary') and pinned_terminal(target):
     saved=report['initIdentity'];initpid=saved['hostPid']
     if initpid not in pidfds or pinned_terminal(initpid):raise RuntimeError('PID1 unavailable for reap-only release')
     stable_sender('initIdentity',{'hostPid':initpid,'uid':1000,'gid':1000})
     if 'bootstrap' in closed or not pinned_terminal(target) or pinned_terminal(initpid):raise RuntimeError('reap-only release authority changed')
     report['terminalDrain']['reapOnlyGate']={'gate':'R','analyzerHostPid':target,'analyzerPidfdTerminal':True,'initHostPid':initpid,'initStartTicks':saved['startTicks'],'at':time.time()}
     channels['bootstrap'].send(b'R')
   except ProcessLookupError:pass
   except BaseException as exc:cleanup_error('cancel analyzer and release terminal wait tail',exc)
  # Drain only existing owned channels; never issue a run/namespace/mount gate.
  while report.get('analyzerForkedNamespacePid') and time.monotonic()<drain_deadline and drain_events<64:
   if report.get('validatedWaits',{}).get('reaperWait') and report.get('validatedWaits',{}).get('analyzerWait'):break
   available=[sock for role,sock in channels.items() if role not in closed]
   if not available:break
   try:selected=select.select(available,[],[],min(.1,max(0,drain_deadline-time.monotonic())))[0]
   except BaseException as exc:cleanup_error('select lifecycle terminal drain',exc);break
   for channel in selected:
    if drain_events>=64:break
    role=next(k for k,sock in channels.items() if sock is channel)
    try:event,cred=receive(channel)
    except EOFError:closed.add(role);continue
    except BaseException as exc:cleanup_error('read lifecycle terminal drain',exc);closed.add(role);continue
    drain_events+=1;event['senderCredentials']=cred;event['channel']=role;event['duringCleanup']=True;report['events'].append(event)
    try:accept_terminal(event,cred,role)
    except BaseException as exc:
     report['terminalDrain']['rejected'].append({'stage':event.get('stage'),**error_record(exc)})
     cleanup_error('validate lifecycle terminal drain',exc)
  report['terminalDrain']['endedAt']=time.time();report['terminalDrain']['eventsRead']=drain_events
  report['terminalDrain']['analyzerWaitObserved']=bool(report.get('validatedWaits',{}).get('analyzerWait'))
  report['terminalDrain']['reaperWaitObserved']=bool(report.get('validatedWaits',{}).get('reaperWait'))
  for key in ['analyzerIdentity','mounterIdentity','initIdentity']:
   target=report.get(key,{}).get('hostPid')
   if target in pidfds:
    try:
     if select.select([pidfds[target]],[],[],0)[0]:continue
     report.setdefault('cleanupSignals',[]).append({'pid':target,'signal':'SIGKILL','role':key});signal.pidfd_send_signal(pidfds[target],signal.SIGKILL)
    except ProcessLookupError:pass
    except BaseException as exc:cleanup_error('signal pinned '+key,exc)
  for role,child in processes.items():
   try:needs_wait=child.poll() is None
   except BaseException as exc:
    cleanup_error('observe direct child before settlement '+role,exc);needs_wait=True
   if needs_wait:
    try:child.wait(timeout=2)
    except subprocess.TimeoutExpired:
     try:
      if child.pid in pidfds:signal.pidfd_send_signal(pidfds[child.pid],signal.SIGKILL)
      else:child.kill()
     except ProcessLookupError:pass
     except BaseException as exc:cleanup_error('signal pinned '+role,exc)
    except BaseException as exc:cleanup_error('allow '+role+' to reap',exc)
   try:child.wait(timeout=5)
   except BaseException as exc:cleanup_error('reap '+role,exc)
  try:current=systemctl(unit,'LoadState','ActiveState','ControlGroup','InvocationID')
  except BaseException as exc:cleanup_error('read scope before settlement',exc);current={}
  if scopeCreated and current.get('ActiveState')=='active':
   owned=report.get('scope',{})
   if owned.get('InvocationID') and current.get('InvocationID')==owned['InvocationID'] and current.get('ControlGroup')==group:
    report['scopeCleanupRequested']=True
    try:subprocess.run(['systemctl','--user','stop',unit],capture_output=True,text=True,timeout=10,check=True)
    except BaseException as exc:cleanup_error('stop owned scope',exc)
   else:report['settlementError']='unmatched active scope; not stopping another owner';report['pass']=False
  report['processReturnCodes']={role:p.returncode for role,p in processes.items()};report['parentProcessesReaped']=True
  if comm_session is not None:
   try:
    report['brokerSession']=comm_session.stop_and_join(timeout=3.0)
    proof=report['brokerSession']
    if proof.get('threadAlive') or proof.get('errors') or (proof.get('broker') and proof.get('pinsClosed') is not True):raise RuntimeError('broker cleanup ownership unresolved')
   except BaseException as exc:cleanup_error('settle thread-name broker',exc)
  for role,child in processes.items():
   try:
    if child.poll() is None:report['parentProcessesReaped']=False
   except BaseException as exc:
    report['parentProcessesReaped']=False;cleanup_error('observe direct child terminal '+role,exc)
  report['pinnedParticipantsExited']={}
  for pid,fd in pidfds.items():
   try:report['pinnedParticipantsExited'][str(pid)]=bool(select.select([fd],[],[],0)[0])
   except BaseException as exc:
    report['pinnedParticipantsExited'][str(pid)]=None;cleanup_error('observe pinned participant terminal '+str(pid),exc)
  if standard_ipc_state is not None:
   try:
    private_path=standard_ipc_state['descriptor']['privateShmPath']
    try:visible=os.stat(private_path,follow_symlinks=False);report['ipcFixture']['privateShmHostAfter']={'exists':True,'device':visible.st_dev,'inode':visible.st_ino,'mode':visible.st_mode,'uid':visible.st_uid,'gid':visible.st_gid};raise RuntimeError('private POSIX shm create became visible on host')
    except FileNotFoundError as exc:
     if exc.errno!=errno.ENOENT:raise
     report['ipcFixture']['privateShmHostAfter']={'exists':False,'errno':exc.errno}
   except BaseException as exc:cleanup_error('observe private POSIX shm host visibility',exc)
   try:
    report['ipcFixture']['hostCleanup']=ipc_tools.host_cleanup(standard_ipc_state)
    if report['ipcFixture']['hostCleanup'].get('hostCleanupComplete') is not True:raise RuntimeError('host IPC cleanup incomplete')
   except BaseException as exc:cleanup_error('cleanup owned host IPC controls',exc)
   report['ipcFixture']['lifetime']={'ownedNamespaceFdsClosed':report.get('ownerNamespaceFdsClosed',False),'allPinnedParticipantsTerminal':bool(report['pinnedParticipantsExited']) and all(report['pinnedParticipantsExited'].values()),'kernelDestructionObservedDirectly':False,'basis':'Private objects deliberately retained; all owned task/namespace/mount references must settle. Linux IPC namespace final-release cleanup destroys objects asynchronously. Host-key ENOENT proves isolation, not postmortem destruction.'}
  report['cleanupCloseAttempts']=[]
  def close_owned(kind,reference,operation):
   row={'kind':kind,'reference':reference,'attempted':True};report['cleanupCloseAttempts'].append(row)
   try:operation();row['outcome']='returned'
   except BaseException as exc:
    # A failed close can already release its FD. Never retry that numeric FD.
    row.update(outcome='error',error=error_record(exc));cleanup_error('close owned '+kind+' '+str(reference),exc)
  for pid,fd in pidfds.items():close_owned('pidfd',pid,lambda fd=fd:os.close(fd))
  if procfd is not None:close_owned('bootstrap-procfd',procfd,lambda:os.close(procfd))
  for role,sock in channels.items():close_owned('channel',role,sock.close)
  if analyzer_client is not None:close_owned('analyzer-client',None,analyzer_client.close)
  for index,handle in enumerate(files):close_owned('evidence-log',index,handle.close)
  try:
   report['analyzerStdoutRecords']=[json.loads(line) for line in (work/'bootstrap.stdout').read_text().splitlines() if line.strip()]
   if any(r.get('stage')=='analyzer-cpu-result' for r in report['analyzerStdoutRecords']):report['analyzerExecuted']=True
   report['analyzerFailures']=[r for r in report['analyzerStdoutRecords'] if r.get('stage')=='analyzer-cpu-result' and r.get('pass') is not True]
  except BaseException as exc:cleanup_error('read final analyzer stdout',exc)
  try:report['terminalScope']=systemctl(unit,'LoadState','ActiveState','ControlGroup','InvocationID')
  except BaseException as exc:cleanup_error('read terminal scope',exc);report['terminalScope']={}
  try:report['hostMountAfter']=host_mount_snapshot();report['hostMountUnchanged']=report['hostMountAfter']==host_before
  except BaseException as exc:cleanup_error('verify host mount after settlement',exc)
  if report['terminalScope'].get('ActiveState') not in ['inactive','failed'] or not report['parentProcessesReaped'] or not all(report['pinnedParticipantsExited'].values()) or not report.get('hostMountUnchanged'):report['pass']=False;report['settlementError']='terminal ownership/mount state not proven'
  report['cleanupErrors']=errors;report['terminalAccounting']=terminal_accounting(report)
  report['endedAt']=time.time();report['sourceHashes']={};report['sourceReadErrors']=[]
  for name in ['proc_cpu.py','trusted_helper.py','analyzer_cpu.py','sandbox.py','candidate_filter.py','broker_core.py','stdio_handoff.py','fd_manifest_contract.py','final_image.py','socket_observation.py','length_diagnostic.py','trace_attach.py','private_evidence.py','socket_sentinel.py','broker_candidate.py','broker_session.py','broker_controls.py','lifecycle_controls.py','task_controls.py','abstract_ipc.py','file_controls.py','ipc_fixture.py','final_filter_witness.py']:
   try:report['sourceHashes'][name]=hashlib.sha256((ROOT/name).read_bytes()).hexdigest()
   except BaseException as exc:
    report['sourceHashes'][name]=None;report['sourceReadErrors'].append({'name':name,**error_record(exc)})
    cleanup_error('read final source '+name,exc)
  terminal_fd=None
  try:
   report['evidenceDirectoryFinal']=case_evidence.snapshot()
   if artifact_evidence is not None:report['artifactDirectoryFinal']=artifact_evidence.snapshot()
   terminal_fd=case_evidence.create_file('result.json',access=os.O_WRONLY)
   report['terminalEvidence']={'path':str(work/'result.json'),'identity':private_evidence.descriptor_identity(terminal_fd),'writeAuthority':'exclusive pinned regular-file descriptor; no pathname reopen'}
  except BaseException as evidence_error:cleanup_error('prepare private terminal evidence',evidence_error)
  finally:
   for evidence_owner in [artifact_evidence,case_evidence,root_evidence]:
    if evidence_owner is not None:
     try:evidence_owner.close()
     except BaseException as close_error:cleanup_error('close private evidence pins',close_error)
  report['terminalAccounting']=terminal_accounting(report)
  if diagnostic_mode in ('c2-caller-expiry','c2-event-budget'):report['expectedNegative']=c2_expected_negative(report)
  if terminal_fd is not None:
   try:
    raw=(json.dumps(report,sort_keys=True,indent=2,allow_nan=False)+'\n').encode();offset=0
    while offset<len(raw):
     count=os.write(terminal_fd,raw[offset:])
     if count<=0:raise RuntimeError('short terminal evidence write')
     offset+=count
    os.fsync(terminal_fd)
   except BaseException as evidence_error:cleanup_error('write private terminal evidence',evidence_error)
   finally:
    try:os.close(terminal_fd)
    except BaseException as close_error:cleanup_error('close private terminal evidence',close_error)
 report['terminalAccounting']=terminal_accounting(report)
 if diagnostic_mode in ('c2-caller-expiry','c2-event-budget'):report['expectedNegative']=c2_expected_negative(report)
 print(json.dumps(report,sort_keys=True));return 0 if report['pass'] else 1

if __name__=='__main__':
 if sys.argv[1]=='--bootstrap':raise SystemExit(bootstrap(int(sys.argv[2]),int(sys.argv[3]),int(sys.argv[4])))
 if sys.argv[1]=='--helper':
  import trusted_helper
  if len(sys.argv) not in [4,5] or (len(sys.argv)==5 and sys.argv[4] not in ['--c3-ipc','--ipc-prerequisites']):raise RuntimeError('invalid trusted helper diagnostic mode')
  raise SystemExit(trusted_helper.run_helper(int(sys.argv[2]),int(sys.argv[3]),helper_api(),ipc_enabled=len(sys.argv)==5 and sys.argv[4]=='--c3-ipc',ipc_prerequisites=len(sys.argv)==5 and sys.argv[4]=='--ipc-prerequisites'))
 raise SystemExit(parent(sys.argv[1]))
