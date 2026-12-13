#!/usr/bin/env python3
"""Unqualified private PID-namespace broker candidate. No fixture execution on import."""
import fcntl, array, ctypes, errno, hashlib, importlib.util, json, os, pathlib, platform, re, select, signal, socket, stat, struct, subprocess, sys, threading, time

LIBC=ctypes.CDLL(None,use_errno=True)
LIBC.syscall.restype=ctypes.c_long
LIBC.ioctl.argtypes=[ctypes.c_int,ctypes.c_ulong,ctypes.c_void_p]
LIBC.ioctl.restype=ctypes.c_int
ARCH=platform.machine()
if ARCH=='aarch64': SECCOMP_NR,OPENAT_NR,AUDIT_ARCH=277,56,0xc00000b7
elif ARCH=='x86_64': SECCOMP_NR,OPENAT_NR,AUDIT_ARCH=317,257,0xc000003e
else: raise RuntimeError('Unqualified prototype architecture')
class Data(ctypes.Structure): _fields_=[('nr',ctypes.c_int32),('arch',ctypes.c_uint32),('ip',ctypes.c_uint64),('args',ctypes.c_uint64*6)]
class Notif(ctypes.Structure): _fields_=[('id',ctypes.c_uint64),('pid',ctypes.c_uint32),('flags',ctypes.c_uint32),('data',Data)]
class Resp(ctypes.Structure): _fields_=[('id',ctypes.c_uint64),('val',ctypes.c_int64),('error',ctypes.c_int32),('flags',ctypes.c_uint32)]
class Addfd(ctypes.Structure): _fields_=[('id',ctypes.c_uint64),('flags',ctypes.c_uint32),('srcfd',ctypes.c_uint32),('newfd',ctypes.c_uint32),('newfd_flags',ctypes.c_uint32)]
class Sizes(ctypes.Structure): _fields_=[('notif',ctypes.c_uint16),('resp',ctypes.c_uint16),('data',ctypes.c_uint16)]
class Filter(ctypes.Structure): _fields_=[('code',ctypes.c_uint16),('jt',ctypes.c_uint8),('jf',ctypes.c_uint8),('k',ctypes.c_uint32)]
class Prog(ctypes.Structure): _fields_=[('len',ctypes.c_ushort),('filter',ctypes.POINTER(Filter))]
RECV,SEND,ID_VALID,ADDFD=0xc0502100,0xc0182101,0x40082102,0x40182103
assert [ctypes.sizeof(x) for x in (Data,Notif,Resp,Addfd,Sizes)]==[64,80,24,24,6]

def checked(value,operation):
 if value<0: raise OSError(ctypes.get_errno(),operation)
 return value

def ioctl(fd,op,record): return checked(LIBC.ioctl(fd,op,ctypes.byref(record)),'ioctl '+hex(op))
def emit(value): os.write(1,(json.dumps(value,sort_keys=True)+'\n').encode())
def status(path='/proc/self/status'):
 return {k:v.strip() for k,v in (x.split(':',1) for x in pathlib.Path(path).read_text().splitlines() if ':' in x)}
def clear_caps():
 class H(ctypes.Structure): _fields_=[('version',ctypes.c_uint),('pid',ctypes.c_int)]
 class D(ctypes.Structure): _fields_=[('effective',ctypes.c_uint),('permitted',ctypes.c_uint),('inheritable',ctypes.c_uint)]
 checked(LIBC.capset(ctypes.byref(H(0x20080522,0)),ctypes.byref((D*2)())),'capset')
def identity_fd(fd):
 def read(name):
  f=os.open(name,os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=fd)
  try:return os.read(f,65536).decode()
  finally:os.close(f)
 raw=read('stat');tail=raw[raw.rindex(')')+2:].split()
 st={k:v.strip() for k,v in (x.split(':',1) for x in read('status').splitlines() if ':' in x)}
 return {'pid':int(raw.split(' ',1)[0]),'startTicks':int(tail[19]),'tgid':int(st['Tgid']),'uid':st['Uid'],'caps':{k:st[k] for k in ('CapInh','CapPrm','CapEff','CapAmb','NoNewPrivs')}}
def make_listener():
 sizes=Sizes();checked(LIBC.syscall(ctypes.c_long(SECCOMP_NR),ctypes.c_uint(3),ctypes.c_uint(0),ctypes.byref(sizes)),'GET_NOTIF_SIZES')
 assert (sizes.notif,sizes.resp,sizes.data)==(80,24,64)
 # Notify exactly openat flags 577, including a zero upper 32-bit word.
 # Every other open remains under unchanged Landlock. No CONTINUE anywhere.
 rules=(Filter*11)(Filter(0x20,0,0,4),Filter(0x15,1,0,AUDIT_ARCH),Filter(0x06,0,0,0x80000000),Filter(0x20,0,0,0),Filter(0x15,0,5,OPENAT_NR),Filter(0x20,0,0,32),Filter(0x15,0,3,577),Filter(0x20,0,0,36),Filter(0x15,0,1,0),Filter(0x06,0,0,0x7fc00000),Filter(0x06,0,0,0x7fff0000))
 return checked(LIBC.syscall(ctypes.c_long(SECCOMP_NR),ctypes.c_uint(1),ctypes.c_uint(8),ctypes.byref(Prog(len(rules),rules))),'NEW_LISTENER')


class Denied(Exception):
 """A request lacks exact authority. No fallback translation is permitted."""


class AuthorityLost(RuntimeError):
 """The armed analyzer anchor changed; broker must terminate, not continue."""


def require(condition, message):
 if not condition:
  raise Denied(message)


def positive_integer(value):
 return type(value) is int and 0 < value <= 2147483647


def bounded_text(directory_fd, name, maximum=65536):
 fd=os.open(name,os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC|os.O_NONBLOCK,dir_fd=directory_fd)
 try:
  require(stat.S_ISREG(os.fstat(fd).st_mode),'Nonregular kernel identity record')
  chunks=[];total=0
  while True:
   part=os.read(fd,min(8192,maximum+1-total))
   if not part:break
   total+=len(part);require(total<=maximum,'Overlong kernel identity record');chunks.append(part)
  return b''.join(chunks).decode('ascii')
 finally:os.close(fd)


def fields(text):
 result={}
 for line in text.splitlines():
  if ':' not in line:continue
  key,value=line.split(':',1)
  require(key not in result,'Duplicate kernel status field: '+key)
  result[key]=value.strip()
 return result


def pid_vector(text):
 parts=text.split()
 require(1<=len(parts)<=32,'Invalid PID namespace depth')
 require(all(re.fullmatch(r'[1-9][0-9]{0,9}',x) for x in parts),'Invalid namespace PID')
 result=tuple(int(x) for x in parts)
 require(all(positive_integer(x) for x in result),'Namespace PID out of range')
 return result


def namespace_record(fd):
 identity=os.fstat(fd)
 # NS_GET_NSTYPE proves this is a PID namespace handle, not an arbitrary inode.
 require(fcntl.ioctl(fd,0xb703)==0x20000000,'Not a PID namespace handle')
 return {'device':identity.st_dev,'inode':identity.st_ino}


def open_pid_namespace(directory_fd):
 # Exactly this kernel magic link is deliberately followed, below a pinned task.
 # The path is constant and is never obtained from analyzer memory.
 fd=os.open('ns/pid',os.O_RDONLY|os.O_CLOEXEC,dir_fd=directory_fd)
 try:return fd,namespace_record(fd)
 except BaseException:
  os.close(fd);raise


def task_identity(directory_fd):
 raw=bounded_text(directory_fd,'stat')
 end=raw.rfind(')');require(end>=0,'Malformed task stat')
 first=raw.split(' ',1)[0];tail=raw[end+2:].split()
 require(first.isdecimal() and len(tail)>19,'Malformed task stat fields')
 require(tail[0] not in ('Z','X','x'),'Dead task')
 status_fields=fields(bounded_text(directory_fd,'status'))
 required=('Pid','Tgid','Uid','Gid','NSpid','NStgid','CapInh','CapPrm','CapEff','CapAmb','CapBnd','NoNewPrivs')
 require(all(x in status_fields for x in required),'Incomplete task authority')
 try:
  pid=int(first);tgid=int(status_fields['Tgid']);ticks=int(tail[19])
  require(positive_integer(pid) and positive_integer(tgid) and ticks>0,'Invalid task identity')
  require(int(status_fields['Pid'])==pid,'Inconsistent task Pid')
  uids=tuple(int(x) for x in status_fields['Uid'].split());gids=tuple(int(x) for x in status_fields['Gid'].split())
  require(len(uids)==len(gids)==4 and all(x>=0 for x in uids+gids),'Invalid credential fields')
  caps={k:int(status_fields[k],16) for k in ('CapInh','CapPrm','CapEff','CapAmb','CapBnd')}
  nnp=int(status_fields['NoNewPrivs'])
 except ValueError as exc:raise Denied('Malformed numerical task authority') from exc
 nspid=pid_vector(status_fields['NSpid']);nstgid=pid_vector(status_fields['NStgid'])
 require(len(nspid)==len(nstgid) and nspid[0]==pid and nstgid[0]==tgid,'Proc mount PID view differs')
 namespace_fd,namespace=open_pid_namespace(directory_fd)
 try:
  inode=os.fstat(directory_fd)
  return {'pid':pid,'tgid':tgid,'startTicks':ticks,'uids':uids,'gids':gids,
          'nspid':nspid,'nstgid':nstgid,'pidNamespace':namespace,
          'caps':caps,'noNewPrivs':nnp,'procInode':{'device':inode.st_dev,'inode':inode.st_ino}}
 finally:os.close(namespace_fd)


class Broker:
 """UNQUALIFIED private candidate; no automatic execution or production adoption.

 The trusted controller supplies final analyzer host identity, its pidfd, and
 the PID namespace identity from setup. The broker remains outside that PID
 namespace. Same-TGID authority is stricter than same namespace/process tree.
 Listener ownership transfers on entry, including constructor failure. The
 analyzer pidfd is duplicated; the caller retains its original descriptor.
 Guardian and reaper MUST run independently of this broker's ADDFD thread.
 """
 def __init__(self,listener,pid,start_ticks,scope_path,*,analyzer_pidfd,
              expected_pidns,expected_inner_tgid,max_events=512,max_tasks=64):
  self.listener=listener;self.pid=pid;self.start_ticks=start_ticks;self.scope_path=scope_path
  self.max_events=max_events;self.max_tasks=max_tasks;self.expected_inner_tgid=expected_inner_tgid
  self.events=[];self.error=None;self.done=threading.Event();self.lock=threading.Lock();self.pins=[]
  try:
   require(positive_integer(pid) and pid>1 and type(start_ticks) is int and start_ticks>0,'Invalid host identity')
   require(positive_integer(expected_inner_tgid) and expected_inner_tgid>1,'Analyzer must be separate from namespace PID 1')
   require(type(scope_path) is str and scope_path.startswith('/') and '\n' not in scope_path and '..' not in scope_path.split('/'),'Invalid frozen scope')
   require(type(max_events) is int and 1<=max_events<=512,'Invalid notification bound')
   require(type(max_tasks) is int and 1<=max_tasks<=64,'Invalid task bound')
   require(type(expected_pidns) is dict and set(expected_pidns)=={'device','inode'} and all(type(v) is int and v>0 for v in expected_pidns.values()),'Invalid trusted namespace witness')
   self.expected_pidns=dict(expected_pidns)
   self.pidfd=os.dup(analyzer_pidfd);self.pins.append(self.pidfd);os.set_inheritable(self.pidfd,False)
   self._check_pidfd_identity()
   self.procfd=os.open(f'/proc/{pid}',os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW);self.pins.append(self.procfd)
   self.identity=task_identity(self.procfd)
   require(self.identity['pid']==self.identity['tgid']==pid and self.identity['startTicks']==start_ticks,'Host analyzer identity changed')
   require(self.identity['pidNamespace']==self.expected_pidns,'Analyzer namespace differs from setup')
   require(self.identity['nspid']==self.identity['nstgid'] and len(self.identity['nspid'])>=2 and self.identity['nspid'][-1]==expected_inner_tgid,'Invalid analyzer namespace mapping')
   self._check_credentials(self.identity)
   ownns=os.open('/proc/self/ns/pid',os.O_RDONLY|os.O_CLOEXEC)
   try:self.receiver_pidns=namespace_record(ownns)
   finally:os.close(ownns)
   require(self.receiver_pidns!=self.expected_pidns,'Broker must remain outside analyzer PID namespace')
   ownproc=os.open('/proc/self',os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC)
   try:
    ownstatus=fields(bounded_text(ownproc,'status'))
    require(pid_vector(ownstatus['NSpid'])[0]==os.getpid(),'Broker proc mount and receiver PID namespace disagree')
   finally:os.close(ownproc)
   self.namespacefd,self.namespace_identity=open_pid_namespace(self.procfd);self.pins.append(self.namespacefd)
   self._check_scope(self.procfd)
   self.taskfd=os.open('task',os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.procfd);self.pins.append(self.taskfd)
   self.memfd=os.open('mem',os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.procfd);self.pins.append(self.memfd)
   require(task_identity(self.procfd)==self.identity,'Analyzer changed while pinning final-mm handles')
   self._check_pidfd_live()
  except BaseException:
   for fd in reversed(self.pins):os.close(fd)
   self.pins=[];os.close(self.listener);self.listener=-1
   raise

 def _check_pidfd_identity(self):
  # This path names the broker's own FD, never a request-supplied path.
  root=os.open('/proc/self/fdinfo',os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC)
  try:info=fields(bounded_text(root,str(self.pidfd)))
  finally:os.close(root)
  require('Pid' in info and info['Pid']==str(self.pid),'Pidfd is not for the frozen analyzer')
  self._check_pidfd_live()

 def _check_pidfd_live(self):
  poll=select.poll();poll.register(self.pidfd,select.POLLIN|select.POLLHUP|select.POLLERR)
  require(not poll.poll(0),'Analyzer pidfd is terminal')

 def _check_credentials(self,identity):
  require(identity['uids']==(os.getuid(),)*4 and identity['gids']==(os.getgid(),)*4,'Unexpected host credentials')
  require(identity['noNewPrivs']==1 and all(identity['caps'][k]==0 for k in ('CapInh','CapPrm','CapEff','CapAmb')),'Analyzer retains setup capabilities or lacks NoNewPrivileges')
  # CapBnd is recorded and compared, not silently described as zero.

 def _check_scope(self,fd):
  require(bounded_text(fd,'cgroup',4096)=='0::'+self.scope_path+'\n','Process left frozen cgroup')

 def _check_task(self,fd):
  identity=task_identity(fd)
  require(identity['tgid']==self.pid,'Foreign task TGID')
  require(identity['pidNamespace']==self.expected_pidns,'Foreign active PID namespace')
  require(identity['nstgid']==self.identity['nstgid'] and len(identity['nspid'])==len(self.identity['nspid']),'Different namespace hierarchy')
  self._check_credentials(identity);self._check_scope(fd)
  return identity

 def _check_analyzer(self):
  try:
   self._check_pidfd_live()
   require(namespace_record(self.namespacefd)==self.expected_pidns,'Pinned namespace witness differs')
   require(task_identity(self.procfd)==self.identity,'Frozen analyzer changed')
   self._check_scope(self.procfd)
  except (Denied,OSError) as exc:
   raise AuthorityLost('Frozen analyzer authority unavailable: '+str(exc)) from exc

 def _resolve_target(self,inner_tid):
  require(positive_integer(inner_tid),'Invalid inner TID')
  enumfd=os.open('.',os.O_RDONLY|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd)
  targetfd=-1;target=None;seen=set()
  try:
   with os.scandir(enumfd) as entries:
    for entry in entries:
     require(re.fullmatch(r'[1-9][0-9]{0,9}',entry.name) is not None,'Unexpected task directory entry')
     require(entry.name not in seen,'Duplicate task during scan');seen.add(entry.name)
     require(len(seen)<=self.max_tasks,'Task scan bound exceeded')
     fd=-1
     try:
      fd=os.open(entry.name,os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd)
      identity=self._check_task(fd)
      require(identity['pid']==int(entry.name),'Task entry host PID differs')
      if identity['nspid'][-1]!=inner_tid:continue
      require(targetfd<0,'Ambiguous inner TID mapping')
      targetfd=fd;fd=-1;target=identity
     except OSError as exc:
      # Only a vanished task is harmless to enumeration. Authority mismatch or
      # any other unreadable record denies this request, never guessed mapping.
      if exc.errno not in (errno.ENOENT,errno.ESRCH):raise
     finally:
      if fd>=0:os.close(fd)
   require(targetfd>=0,'Requested namespace task does not exist')
   return targetfd,target,len(seen)
  except BaseException:
   if targetfd>=0:os.close(targetfd)
   raise
  finally:os.close(enumfd)

 def _inject(self,n,source):
  ioctl(self.listener,ID_VALID,ctypes.c_uint64(n.id))
  return ioctl(self.listener,ADDFD,Addfd(n.id,2,source,0,0))

 def _handle(self,n):
  event={'notificationId':hex(n.id),'callerHostTid':n.pid,'syscall':n.data.nr,
         'flags':n.data.args[2],'mode':n.data.args[3],'action':None}
  callerfd=targetfd=source=-1
  try:
   ioctl(self.listener,ID_VALID,ctypes.c_uint64(n.id))
   require(n.flags==0 and n.data.arch==AUDIT_ARCH and n.data.nr==OPENAT_NR,'Unexpected notification identity')
   require(ctypes.c_int32(n.data.args[0]&0xffffffff).value==-100,'Not AT_FDCWD')
   require(n.data.args[2]==577 and n.data.args[3]==0o666,'Wrong flags or mode')
   self._check_analyzer()
   # n.pid is in receiving broker context; real namespace handoff proof is a
   # prerequisite. This is not the untrusted numeric TID copied from memory.
   callerfd=os.open(str(n.pid),os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd)
   caller=self._check_task(callerfd);require(caller['pid']==n.pid,'Foreign caller')
   raw=os.pread(self.memfd,64,n.data.args[1]);require(b'\0' in raw,'Unterminated or overlong pathname')
   path=raw.split(b'\0',1)[0].decode('ascii');event['path']=path
   match=re.fullmatch(r'/proc/self/task/([1-9][0-9]{0,9})/comm',path)
   require(match is not None,'Noncanonical pathname')
   inner_tid=int(match[1]);event['requestedInnerTid']=inner_tid
   targetfd,target,scanned=self._resolve_target(inner_tid)
   source=os.open('comm',os.O_WRONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=targetfd)
   source_stat=os.fstat(source);require(stat.S_ISREG(source_stat.st_mode),'Not regular proc inode')
   require(self._check_task(targetfd)==target and self._check_task(callerfd)==caller,'Thread identity changed')
   self._check_analyzer()
   event.update(caller=caller,target=target,scannedTasks=scanned,
                commInode={'device':source_stat.st_dev,'inode':source_stat.st_ino})
   remote=self._inject(n,source)
   event.update(action='atomic-addfd-send',remoteFd=remote,newfdFlags=0)
  except (Denied,UnicodeError,ValueError) as exc:
   event.update(action='deny',reason=str(exc));self._deny(n.id,event)
  except OSError as exc:
   if exc.errno==errno.ENOENT:
    try:ioctl(self.listener,ID_VALID,ctypes.c_uint64(n.id))
    except OSError as validity:
     if validity.errno!=errno.ENOENT:raise
     event.update(action='stale',errno=exc.errno)
    else:event.update(action='deny',errno=exc.errno);self._deny(n.id,event)
   else:event.update(action='deny',errno=exc.errno);self._deny(n.id,event)
  finally:
   for fd in (source,callerfd,targetfd):
    if fd>=0:os.close(fd)
  with self.lock:self.events.append(event)

 def _deny(self,notification_id,event):
  try:ioctl(self.listener,SEND,Resp(notification_id,0,-errno.EPERM,0))
  except OSError as exc:
   if exc.errno!=errno.ENOENT:raise
   event['responseExpired']=True

 def serve(self,stop_event):
  try:
   while not stop_event.is_set():
    if len(self.events)>=self.max_events:raise RuntimeError('notification-budget-exhausted')
    if not select.select([self.listener],[],[],.05)[0]:continue
    n=Notif()
    try:ioctl(self.listener,RECV,n)
    except OSError as exc:
     if exc.errno in (errno.ENOENT,errno.EINTR):continue
     raise
    if stop_event.is_set():break
    self._handle(n)
  except BaseException as exc:
   with self.lock:self.error=repr(exc)
  finally:
   os.close(self.listener);self.listener=-1;self.done.set()

 def proof(self):
  with self.lock:
   return json.loads(json.dumps({'schema':'private-pidns-thread-comm-broker-proof/v1',
     'qualified':False,'hostPid':self.pid,'startTicks':self.start_ticks,
     'innerTgid':self.expected_inner_tgid,'pidNamespace':self.expected_pidns,
     'receiverPidNamespace':self.receiver_pidns,'analyzerIdentity':self.identity,
     'scopePath':self.scope_path,'maxEvents':self.max_events,'maxTasks':self.max_tasks,
     'events':self.events,'error':self.error,'done':self.done.is_set(),
     'continueUsed':False,'atomicAddfdSend':True,'authority':'same-analyzer-TGID-only'}))

 def close(self):
  require(self.done.is_set(),'Kill/reap analyzer and await broker before closing pinned descriptors')
  for fd in reversed(self.pins):os.close(fd)
  self.pins=[]
