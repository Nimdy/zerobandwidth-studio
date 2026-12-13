#!/usr/bin/env python3
"""Private CPU-only actual USER_NOTIF/ADDFD feasibility fixture; not production code."""
import array, ctypes, errno, hashlib, importlib.util, json, os, pathlib, platform, re, select, signal, socket, stat, struct, subprocess, sys, threading, time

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


class Broker:
 """Private reference broker. Caller must keep guardian/reaper off this thread.

 On stop/error the listener closes, making pending syscalls fail closed. Kill
 and reap the exact child before joining a potentially pending ADDFD thread.
 Close the pinned descriptors only after serve() has exited.
 """
 def __init__(self,listener,pid,start_ticks,scope_path,max_events=512):
  self.listener=listener;self.pid=pid;self.start_ticks=start_ticks;self.scope_path=scope_path;self.max_events=max_events
  self.events=[];self.error=None;self.done=threading.Event();self.lock=threading.Lock();self.pins=[]
  try:
   assert isinstance(pid,int) and pid>1 and isinstance(start_ticks,int) and start_ticks>0
   assert isinstance(scope_path,str) and scope_path.startswith('/') and '\n' not in scope_path
   assert 1<=max_events<=512
   self.procfd=os.open(f'/proc/{pid}',os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW);self.pins.append(self.procfd)
   self.identity=identity_fd(self.procfd);assert self.identity['pid']==pid and self.identity['tgid']==pid and self.identity['startTicks']==start_ticks
   self._check_scope(self.procfd)
   self.taskfd=os.open('task',os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.procfd);self.pins.append(self.taskfd)
   self.memfd=os.open('mem',os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.procfd);self.pins.append(self.memfd)
  except BaseException:
   for fd in self.pins:os.close(fd)
   os.close(self.listener);self.listener=-1
   raise
 def _check_scope(self,fd):
  cfd=os.open('cgroup',os.O_RDONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=fd)
  try:observed=os.read(cfd,4096).decode()
  finally:os.close(cfd)
  assert observed=='0::'+self.scope_path+'\n','Process left frozen cgroup'
 def _inject(self,n,source):
  ioctl(self.listener,ID_VALID,ctypes.c_uint64(n.id))
  return ioctl(self.listener,ADDFD,Addfd(n.id,2,source,0,0))
 def _handle(self,n):
  event={'notificationId':hex(n.id),'callerTid':n.pid,'syscall':n.data.nr,'flags':n.data.args[2],'mode':n.data.args[3],'action':None}
  callerfd=targetfd=source=-1
  try:
   ioctl(self.listener,ID_VALID,ctypes.c_uint64(n.id))
   assert n.flags==0 and n.data.arch==AUDIT_ARCH and n.data.nr==OPENAT_NR,'Unexpected notification identity'
   assert ctypes.c_int32(n.data.args[0]&0xffffffff).value==-100,'Not AT_FDCWD'
   assert n.data.args[2]==577 and n.data.args[3]==0o666,'Wrong flags or mode'
   assert identity_fd(self.procfd)==self.identity,'Frozen TGID identity changed';self._check_scope(self.procfd)
   callerfd=os.open(str(n.pid),os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd);caller=identity_fd(callerfd)
   assert caller['pid']==n.pid and caller['tgid']==self.pid,'Foreign caller';self._check_scope(callerfd)
   raw=os.pread(self.memfd,64,n.data.args[1]);assert b'\0' in raw,'Unterminated or overlong pathname'
   path=raw.split(b'\0',1)[0].decode('ascii');event['path']=path
   match=re.fullmatch(r'/proc/self/task/([1-9][0-9]{0,9})/comm',path);assert match,'Noncanonical pathname'
   target=int(match[1]);targetfd=os.open(str(target),os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd);target_identity=identity_fd(targetfd)
   assert target_identity['pid']==target and target_identity['tgid']==self.pid,'Foreign target';self._check_scope(targetfd)
   source=os.open('comm',os.O_WRONLY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=targetfd)
   assert stat.S_ISREG(os.fstat(source).st_mode),'Not regular proc inode'
   assert identity_fd(targetfd)==target_identity and identity_fd(callerfd)==caller,'Thread identity changed'
   event['callerStartTicks']=caller['startTicks'];event['targetTid']=target;event['targetStartTicks']=target_identity['startTicks']
   self._check_scope(targetfd);self._check_scope(callerfd)
   remote=self._inject(n,source);event.update(action='atomic-addfd-send',remoteFd=remote,newfdFlags=0)
  except (AssertionError,UnicodeError) as e:
   event.update(action='deny',reason=str(e));self._deny(n.id,event)
  except OSError as e:
   if e.errno==errno.ENOENT:
    try:ioctl(self.listener,ID_VALID,ctypes.c_uint64(n.id))
    except OSError as validity:
     if validity.errno!=errno.ENOENT:raise
     event.update(action='stale',errno=e.errno)
    else:event.update(action='deny',errno=e.errno);self._deny(n.id,event)
   else:event.update(action='deny',errno=e.errno);self._deny(n.id,event)
  finally:
   for fd in (source,callerfd,targetfd):
    if fd>=0:os.close(fd)
  with self.lock:self.events.append(event)
 def _deny(self,notification_id,event):
  try:ioctl(self.listener,SEND,Resp(notification_id,0,-errno.EPERM,0))
  except OSError as e:
   if e.errno!=errno.ENOENT:raise
   event['responseExpired']=True
 def serve(self,stop_event):
  try:
   while not stop_event.is_set():
    if len(self.events)>=self.max_events:raise RuntimeError('notification-budget-exhausted')
    if not select.select([self.listener],[],[],.05)[0]:continue
    n=Notif()
    try:ioctl(self.listener,RECV,n)
    except OSError as e:
     if e.errno in (errno.ENOENT,errno.EINTR):continue
     raise
    if stop_event.is_set():break
    self._handle(n)
  except BaseException as e:
   with self.lock:self.error=repr(e)
  finally:
   os.close(self.listener);self.listener=-1;self.done.set()
 def proof(self):
  with self.lock:return {'schema':'private-thread-comm-broker-proof/v1','pid':self.pid,'startTicks':self.start_ticks,'scopePath':self.scope_path,'maxEvents':self.max_events,'events':json.loads(json.dumps(self.events)),'error':self.error,'done':self.done.is_set(),'continueUsed':False,'atomicAddfdSend':True}
 def close(self):
  assert self.done.is_set(),'Kill/reap child and await broker before closing pinned descriptors'
  for fd in self.pins:os.close(fd)
  self.pins=[]
