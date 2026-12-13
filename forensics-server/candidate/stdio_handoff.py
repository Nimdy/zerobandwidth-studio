"""Private narrow pre-exec stdio rebuild. No work occurs on import.

Only the trusted, single-threaded final-namespace child may call rebuild_stdio.
The host supplies frozen origins and exact existing log paths. No creation,
truncation, mount, namespace, policy, resource or GPU operation is performed.
Failure is terminal for the caller; no fallback to stale descriptors is offered.
"""
import copy
import errno
import fcntl
import hashlib
import os
import re
import socket
import stat


class HandoffRefusal(RuntimeError):
    pass


def require(ok, reason):
    if not ok:
        raise HandoffRefusal(reason)


def absolute(path):
    require(type(path) is str and path.startswith('/') and len(path) <= 4096 and
            not any(c in path for c in ('\x00', '\n', '\r')) and
            all(p not in ('', '.', '..') for p in path.split('/')[1:]), 'noncanonical absolute path')


def read_text(path, maximum=1024*1024):
    with open(path, 'rb') as stream:
        data = stream.read(maximum + 1)
    require(len(data) <= maximum, 'bounded metadata exceeded: ' + path)
    return data.decode('utf-8', errors='strict')


def fdinfo(fd):
    text = read_text('/proc/self/fdinfo/' + str(fd), 65536)
    found = {}
    for line in text.splitlines():
        key, separator, value = line.partition(':')
        if key in ('flags', 'mnt_id', 'ino'):
            require(separator and key not in found, 'duplicate/malformed fdinfo field')
            value = value.strip()
            require(re.fullmatch('[0-7]+' if key == 'flags' else '[0-9]+', value), 'malformed fdinfo value')
            found[key] = int(value, 8 if key == 'flags' else 10)
    require(set(found) == {'flags','mnt_id','ino'} and found['mnt_id'] > 0 and found['ino'] > 0,
            'missing fdinfo identity')
    return found


def namespaces():
    return {name: os.readlink('/proc/self/ns/' + name) for name in ('user','mnt','net','ipc','pid','pid_for_children')}


def mount_rows(raw):
    def unescape(s):
        require(not re.search(r'\\(?![0-7]{3})', s), 'invalid mountinfo escape')
        return re.sub(r'\\([0-7]{3})', lambda m: chr(int(m[1],8)), s)
    rows=[]
    for line in raw.splitlines():
        sides=line.split(' - ')
        require(len(sides)==2,'invalid mountinfo separator')
        left,right=sides[0].split(),sides[1].split()
        require(len(left)>=6 and len(right)==3,'invalid mountinfo row')
        require(all(re.fullmatch('[0-9]+',x) for x in left[:2]),'invalid mount IDs')
        point=unescape(left[4]);require(point.startswith('/'),'invalid mount point')
        rows.append({'mountId':int(left[0]),'parentId':int(left[1]),'device':left[2],
                     'root':unescape(left[3]),'mountPoint':point,'fsType':right[0]})
    require(0 < len(rows) <= 1024 and len({r['mountId'] for r in rows})==len(rows),'invalid mountinfo inventory')
    return rows


def cover(rows, path, mount_id):
    candidates=[r for r in rows if r['mountPoint']=='/' or path==r['mountPoint'] or path.startswith(r['mountPoint'].rstrip('/')+'/')]
    require(candidates,'no final mount covers path')
    deepest=max(len(r['mountPoint']) for r in candidates)
    matching=[r for r in candidates if r['mountId']==mount_id and len(r['mountPoint'])==deepest]
    require(len(matching)==1,'descriptor mount is absent or not a deepest final path cover')
    return matching[0]


def open_nosymlinks(path, flags):
    """Resolve each parent via O_PATH|DIRECTORY|NOFOLLOW, then exact final open.
    Parent/root anchors are temporary and always closed; no directory is granted
    to or retained by the final analyzer. This does not alter any mount.
    """
    absolute(path)
    parts=path.split('/')[1:]
    parent=os.open('/', os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC)
    try:
        for part in parts[:-1]:
            child=os.open(part,os.O_PATH|os.O_DIRECTORY|os.O_NOFOLLOW|os.O_CLOEXEC,dir_fd=parent)
            previous=parent;parent=child;os.close(previous)
        return os.open(parts[-1],flags,dir_fd=parent)
    finally:
        os.close(parent)


def socket_type(fd):
    wrapped=socket.socket(fileno=fd)
    try:
        require(wrapped.family==socket.AF_UNIX,'control is not AF_UNIX')
        kind=wrapped.getsockopt(socket.SOL_SOCKET,socket.SO_TYPE)
        require(kind==socket.SOCK_SEQPACKET,'control is not SOCK_SEQPACKET')
        return kind
    finally:
        wrapped.detach()  # Never close the caller-owned descriptor via wrapper GC.


def record(fd):
    st=os.fstat(fd)  # Deliberately retained: the causal old fstat check is not bypassed.
    info=fdinfo(fd);inheritable=os.get_inheritable(fd)
    require(inheritable == (not bool(info['flags'] & os.O_CLOEXEC)), 'fdinfo/CLOEXEC disagreement')
    require(info['ino']==st.st_ino,'fdinfo/fstat inode disagreement')
    return {'fd':fd,'device':st.st_dev,'inode':st.st_ino,'mode':st.st_mode,
            'mountId':info['mnt_id'],'flags':info['flags'],'inheritable':inheritable,
            'target':os.readlink('/proc/self/fd/'+str(fd)),
            'rdevMajor':os.major(st.st_rdev),'rdevMinor':os.minor(st.st_rdev),
            'socketType':socket_type(fd) if stat.S_ISSOCK(st.st_mode) else None}


def open_fds():
    names=os.listdir('/proc/self/fd')
    require(len(names)<=1024 and all(re.fullmatch('[0-9]+',n) for n in names),'invalid/bounded FD enumeration')
    result=[]
    for fd in sorted(int(n) for n in names):
        try:fcntl.fcntl(fd,fcntl.F_GETFD)
        except OSError as exc:
            if exc.errno==errno.EBADF:continue  # listdir's own now-closed temporary descriptor.
            raise
        result.append(fd)
    require(len(set(result))==len(result),'duplicate FD enumeration')
    return result


def validate_origins(control_fd, origins, logs, expected_ns):
    require(type(control_fd) is int and 3<=control_fd<128,'invalid dedicated control FD')
    require(type(logs) is dict and set(logs)=={'stdout','stderr'},'closed log path contract required')
    for path in logs.values():absolute(path)
    require(logs['stdout']!=logs['stderr'] and all(not p.startswith(('/dev/','/proc/','/sys/')) for p in logs.values()),'invalid evidence log paths')
    require(type(expected_ns) is dict and set(expected_ns)=={'user','mnt','net','ipc','pid','pid_for_children'},'closed namespace contract required')
    for name,value in expected_ns.items():
        prefix='pid' if name=='pid_for_children' else name
        require(type(value) is str and re.fullmatch(prefix+r':\[[1-9][0-9]*\]',value),'invalid namespace identity')
    require(expected_ns['pid']==expected_ns['pid_for_children'],'wrong active PID namespace')
    require(type(origins) is list and 4<=len(origins)<=128,'bounded origin list required')
    by_fd={}
    for origin in origins:
        require(type(origin) is dict and type(origin.get('fd')) is int and 0<=origin['fd']<1048576,'invalid origin FD')
        require(origin['fd'] not in by_fd,'duplicate origin FD')
        for key in ('device','inode','mode','mountId','fdinfoFlags'):
            require(type(origin.get(key)) is int and origin[key]>=0,'invalid origin identity')
        require(origin['mountId']>0 and origin['inode']>0 and type(origin.get('inheritable')) is bool and
                type(origin.get('target')) is str,'incomplete origin identity')
        by_fd[origin['fd']]=origin
    required=[0,1,2,control_fd]
    require(all(fd in by_fd for fd in required),'missing required origin')
    require(by_fd[0]['target']=='/dev/null' and stat.S_ISCHR(by_fd[0]['mode']),'stdin origin is not null')
    for fd,key in [(1,'stdout'),(2,'stderr')]:
        origin=by_fd[fd]
        require(origin['target']==logs[key] and stat.S_ISREG(origin['mode']) and stat.S_IMODE(origin['mode'])==0o600,
                'log origin is not exact private regular file')
    control=by_fd[control_fd]
    require(stat.S_ISSOCK(control['mode']) and re.fullmatch(r'socket:\[[1-9][0-9]*\]',control['target']), 'wrong control origin')
    return by_fd


def _rebuild_stdio(control_fd, origin_records, expected_log_paths, expected_namespaces, result):
    """Rebuild only stdio, retain only the exact dedicated setup control.

    origin_records is the host's initialFdOrigin.fdTable, not analyzer claims.
    expected_log_paths is {'stdout': absolute, 'stderr': absolute}. Caller owns
    authentication, PID/start-tick pins, resource enforcement and terminal exit.
    Returns JSON evidence; does not send any gate or execute the analyzer.
    """
    origins=validate_origins(control_fd,origin_records,expected_log_paths,expected_namespaces)
    before_ns=namespaces();require(before_ns==expected_namespaces,'wrong final namespaces before stdio open')
    result.update({'schema':'f5-stdio-handoff/v1','origins':copy.deepcopy(origin_records),'namespaces':before_ns,
            'namespacePid':os.getpid(),'oldDescriptors':[], 'openOperations':[],'dupOperations':[],
            'closedTemporaryFds':[],'closedExtraFds':[],'fdTable':[]})
    # Free one slot without opening /proc first, even at an exhausted FD limit.
    # readlink/F_GETFD/F_GETFL do not allocate a descriptor. Full fdinfo for this
    # first discarded FD may be unavailable; report that fact, not invented IDs.
    for fd in (0,1,2,control_fd):fcntl.fcntl(fd,fcntl.F_GETFD)
    for fd in range(3,128):
        if fd==control_fd:continue
        try:fdflags=fcntl.fcntl(fd,fcntl.F_GETFD)
        except OSError as exc:
            if exc.errno==errno.EBADF:continue
            raise
        row={'fd':fd,'target':os.readlink('/proc/self/fd/'+str(fd)),
             'flags':fcntl.fcntl(fd,fcntl.F_GETFL),'fdFlags':fdflags,'mountId':None,'inode':None,
             'method':'readlink/fcntl only; first extra closed to reserve metadata FD capacity'}
        os.close(fd);result['closedExtraFds'].append(row);break
    for fd in open_fds():
        if fd not in (0,1,2,control_fd):
            info=fdinfo(fd);target=os.readlink('/proc/self/fd/'+str(fd));os.close(fd)
            result['closedExtraFds'].append({'fd':fd,'target':target,'mountId':info['mnt_id'],'inode':info['ino']})
    status=read_text('/proc/self/status',65536)
    require(re.search(r'^Threads:\s+1\s*$',status,re.M),'stdio handoff must be single threaded')
    raw_mounts=read_text('/proc/self/mountinfo');rows=mount_rows(raw_mounts)
    result.update(mountinfoSha256=hashlib.sha256(raw_mounts.encode()).hexdigest(),finalMountIds=sorted(r['mountId'] for r in rows))
    # FD-only metadata on stale descriptions: fstat is known to be denied there.
    for fd in [0,1,2,control_fd]:
        flags=fcntl.fcntl(fd,fcntl.F_GETFD);info=fdinfo(fd);target=os.readlink('/proc/self/fd/'+str(fd));origin=origins[fd]
        require(info['ino']==origin['inode'] and info['mnt_id']==origin['mountId'] and target==origin['target'], 'inherited FD no longer matches host origin')
        result['oldDescriptors'].append({'fd':fd,'target':target,'mountId':info['mnt_id'],'inode':info['ino'],
                                         'fdinfoFlags':info['flags'],'fdFlags':flags,'method':'fdinfo/readlink/F_GETFD; no stale target fstat'})
    original_control=record(control_fd)
    require(all(original_control[k]==origins[control_fd][k] for k in ('device','inode','mode','mountId','target')), 'dedicated control object changed')
    opened=[]
    try:
        for fd,path,access in [(0,'/dev/null',os.O_RDONLY),(1,expected_log_paths['stdout'],os.O_WRONLY|os.O_APPEND|os.O_NONBLOCK),(2,expected_log_paths['stderr'],os.O_WRONLY|os.O_APPEND|os.O_NONBLOCK)]:
            flags=access|os.O_CLOEXEC|os.O_NOFOLLOW
            operation={'fd':fd,'path':path,'flags':flags,'flagsOctal':oct(flags),'usesCreate':False,'usesTruncate':False,
                       'parents':'component-by-component O_PATH|O_DIRECTORY|O_NOFOLLOW, anchors closed','result':'pending'}
            result['openOperations'].append(operation)
            newfd=open_nosymlinks(path,flags);opened.append(newfd)
            fresh=record(newfd);origin=origins[fd]
            require(fresh['target']==path and all(fresh[k]==origin[k] for k in ('device','inode','mode')), 'reopened object differs from declared host origin')
            require(fresh['mountId']!=origin['mountId'],'reopened descriptor retained stale host mount')
            covering=cover(rows,path,fresh['mountId'])
            require(fresh['flags']&os.O_ACCMODE==access&os.O_ACCMODE and fresh['flags']&os.O_CLOEXEC and
                    fresh['flags']&os.O_NOFOLLOW and (fd==0 or fresh['flags']&os.O_APPEND), 'reopened stream flags differ')
            if fd==0:
                require(stat.S_ISCHR(fresh['mode']) and (fresh['rdevMajor'],fresh['rdevMinor'])==(1,3),'wrong final null device')
            else:
                require(stat.S_ISREG(fresh['mode']) and stat.S_IMODE(fresh['mode'])==0o600,'wrong final log file')
            anchor=open_nosymlinks(path,os.O_PATH|os.O_NOFOLLOW|os.O_CLOEXEC)
            try:
                pinned=record(anchor)
                require(all(pinned[k]==fresh[k] for k in ('device','inode','mode','mountId','target','rdevMajor','rdevMinor')), 'final path anchor/open identity mismatch')
            finally:os.close(anchor)
            operation.update(result='verified',temporaryFd=newfd,opened=fresh,pathAnchor=pinned,coveringMount=covering)
        require(namespaces()==expected_namespaces and read_text('/proc/self/mountinfo')==raw_mounts,'namespace/mount table changed during opens')
        for operation in result['openOperations']:
            fd=operation['fd'];newfd=operation['temporaryFd']
            os.dup2(newfd,fd,inheritable=True)
            actual=record(fd)
            require(all(actual[k]==operation['opened'][k] for k in ('device','inode','mode','mountId','target','rdevMajor','rdevMinor')) and actual['inheritable'], 'dup2 did not preserve declared stream')
            result['dupOperations'].append({'sourceFd':newfd,'targetFd':fd,'inheritable':True,'result':actual})
        for fd in opened:
            os.close(fd);result['closedTemporaryFds'].append(fd)
        opened=[]
        flags=fcntl.fcntl(control_fd,fcntl.F_GETFL)
        fcntl.fcntl(control_fd,fcntl.F_SETFL,flags|os.O_NONBLOCK)
        os.set_inheritable(control_fd,True)
        for fd in open_fds():
            if fd not in (0,1,2,control_fd):
                info=fdinfo(fd);target=os.readlink('/proc/self/fd/'+str(fd))
                os.close(fd)
                result['closedExtraFds'].append({'fd':fd,'target':target,'mountId':info['mnt_id'],'inode':info['ino']})
        require(open_fds()==[0,1,2,control_fd],'unexpected FD survived handoff')
        table=[record(fd) for fd in [0,1,2,control_fd]]
        for fd in (0,1,2):
            require(table[fd]==result['dupOperations'][fd]['result'],'stdio changed before handoff completed')
        control=table[-1]
        require(all(control[k]==original_control[k] for k in ('device','inode','mode','mountId','target','socketType')) and
                control['flags']&os.O_NONBLOCK and control['flags']&os.O_ACCMODE==os.O_RDWR and control['inheritable'], 'control changed or is not nonblocking/inheritable')
        require(namespaces()==expected_namespaces and read_text('/proc/self/mountinfo')==raw_mounts,'namespace/mount table changed during handoff')
        result['fdTable']=table;result['pass']=True
        return result
    except BaseException as exc:
        result['pass']=False;result['failure']={'type':type(exc).__name__,'message':str(exc),'errno':getattr(exc,'errno',None)}
        try:exc.handoffEvidence=result
        except Exception:pass
        raise
    finally:
        for fd in opened:
            try:os.close(fd)
            except OSError as exc:
                if exc.errno!=errno.EBADF:
                    result.setdefault('cleanupErrors',[]).append({'fd':fd,'errno':exc.errno,'message':str(exc)})


def rebuild_stdio(control_fd, origin_records, expected_log_paths, expected_namespaces):
    """Public entry. Every failure retains bounded partial evidence on the exception."""
    evidence={'schema':'f5-stdio-handoff/v1','pass':False,'openOperations':[],'dupOperations':[],
              'closedTemporaryFds':[],'closedExtraFds':[],'fdTable':[]}
    try:
        return _rebuild_stdio(control_fd,origin_records,expected_log_paths,expected_namespaces,evidence)
    except BaseException as exc:
        evidence['pass']=False
        evidence['failure']={'type':type(exc).__name__,'message':str(exc),'errno':getattr(exc,'errno',None)}
        try:exc.handoffEvidence=evidence
        except Exception:pass
        raise
