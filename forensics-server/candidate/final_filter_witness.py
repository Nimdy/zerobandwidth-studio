"""External final-filter witness; no policy installation or process control.
The caller retains notification/denial authority and supplies its original pidfd.
Kernel Seccomp/count observations do not expose the contents of installed BPF.
"""
import copy
import hashlib
import os
import pathlib
import re
import select
import stat
import time

BARRIER_PATH = '/proc/self/task/2147483647/comm'
NAMESPACE_NAMES = ('user', 'pid', 'pid_for_children', 'mnt', 'net', 'ipc')
ACTIVE_CAPS = ('CapInh', 'CapPrm', 'CapEff', 'CapAmb')
MAX_STATUS_BYTES = 65536
MAX_SOURCE_BYTES = 1048576

class WitnessError(RuntimeError):
    def __init__(self, message, evidence):
        super().__init__(message)
        self.evidence = copy.deepcopy(evidence)

def require(ok, message):
    if not ok:
        raise ValueError(message)

def integer(value, minimum=0):
    return type(value) is int and value >= minimum

def parse_status(raw):
    require(type(raw) is str and len(raw.encode('ascii')) <= MAX_STATUS_BYTES, 'Unbounded or non-ASCII status')
    values = {}
    for line in raw.splitlines():
        require(':' in line, 'Malformed status line')
        key, value = line.split(':', 1)
        require(key and key not in values, 'Duplicate or empty status field')
        values[key] = value.strip()
    return values

def decimal_field(values, name):
    raw = values.get(name)
    require(type(raw) is str and re.fullmatch(r'[0-9]+', raw) is not None, 'Missing/malformed '+name)
    return int(raw)

def bounded_read(fd, name, maximum):
    leaf = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, dir_fd=fd)
    try:
        require(stat.S_ISREG(os.fstat(leaf).st_mode), 'Nonregular observation leaf')
        blocks = []; total = 0
        while True:
            part = os.read(leaf, min(8192, maximum + 1 - total))
            if not part: break
            blocks.append(part); total += len(part)
            require(total <= maximum, 'Observation exceeds bound')
        return b''.join(blocks)
    finally:
        os.close(leaf)

class LinuxPlatform:
    """Read-only kernel/file observations. Tests replace this entire interface."""
    def clock(self):
        return time.monotonic()
    def pidfd_live(self, fd):
        return not bool(select.select([fd], [], [], 0)[0])
    def open_proc(self, pid):
        return os.open('/proc/'+str(pid), os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    def close_proc(self, fd):
        os.close(fd)
    def identity(self, fd):
        info = os.fstat(fd)
        require(stat.S_ISDIR(info.st_mode), 'Non-directory process anchor')
        raw = bounded_read(fd, 'stat', 65536).decode('ascii')
        end = raw.rfind(')'); start = raw.find(' (')
        require(start > 0 and end > start, 'Malformed proc stat')
        fields = raw[end+2:].split()
        require(len(fields) >= 20 and raw[:start].isdigit() and fields[19].isdigit(), 'Malformed process start identity')
        scope = bounded_read(fd, 'cgroup', 65536).decode('ascii').strip()
        require(scope.startswith('0::/') and '\n' not in scope, 'Expected exact unified cgroup')
        namespaces = {name: os.readlink('ns/'+name, dir_fd=fd) for name in NAMESPACE_NAMES}
        return {'hostPid':int(raw[:start]), 'startTicks':int(fields[19]),
                'procInode':{'device':info.st_dev,'inode':info.st_ino},
                'namespaces':namespaces, 'scope':scope}
    def status(self, fd):
        return bounded_read(fd, 'status', MAX_STATUS_BYTES).decode('ascii')
    def source(self, record):
        path = record['path']
        require(type(path) is str and path.startswith('/') and not path.startswith('//'), 'Expected absolute source path')
        require('..' not in pathlib.PurePosixPath(path).parts, 'Unsafe source path')
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode), 'Filter source is not a regular file')
            require((before.st_dev,before.st_ino,before.st_size) == (record['device'],record['inode'],record['byteLength']), 'Filter source inode/size changed')
            require(0 < before.st_size <= MAX_SOURCE_BYTES, 'Filter source size outside bound')
            digest = hashlib.sha256(); total = 0
            while True:
                block = os.read(fd, min(8192, MAX_SOURCE_BYTES + 1 - total))
                if not block: break
                total += len(block); require(total <= MAX_SOURCE_BYTES, 'Filter source exceeds bound'); digest.update(block)
            after = os.fstat(fd)
            fingerprint = lambda st:(st.st_dev,st.st_ino,st.st_mode,st.st_uid,st.st_gid,st.st_size,st.st_mtime_ns,st.st_ctime_ns)
            require(fingerprint(before) == fingerprint(after) and total == before.st_size, 'Filter source changed while hashing')
            return {'path':path,'sha256':digest.hexdigest(),'byteLength':total,
                    'identity':{'device':before.st_dev,'inode':before.st_ino,'mode':before.st_mode,
                                'uid':before.st_uid,'gid':before.st_gid,'mtimeNs':before.st_mtime_ns,'ctimeNs':before.st_ctime_ns}}
        finally:
            os.close(fd)

def capture(*, analyzer_identity, analyzer_pidfd, prefilter_status, filter_source,
            expected_filter_sha256, phase, notification, validate_notification, platform=None):
    """Called on the trusted side before the original missing-TID denial reply.

    validate_notification(id) must perform the existing listener's ID_VALID ioctl,
    raising on expired/unknown identity. Its return value is not evidence.
    This call neither responds to notifications nor installs/changes a filter.
    The integration retains the completed original denial event separately.
    """
    p = LinuxPlatform() if platform is None else platform
    proof = {'schema':'f5-external-final-seccomp/v1','phase':phase,'complete':False,
             'origin':'trusted external proc observation','sourceBinding':None,
             'identityBefore':None,'identityAfter':None,'kernelStatus':None,
             'notification':copy.deepcopy(notification),'closeError':None,
             'limitation':'Seccomp mode/count establishes kernel filter state, not BPF contents. Source and build pins separately bind the implementation. Original pidfd provenance is owned by the existing launcher.'}
    procfd = None; primary = None
    try:
        require(phase in ('pre-torch','post-cuda'), 'Unknown witness phase')
        require(type(analyzer_identity) is dict and set(analyzer_identity)=={'hostPid','startTicks','procInode','namespaces','scope'}, 'Invalid protected identity shape')
        require(integer(analyzer_identity['hostPid'],1) and integer(analyzer_identity['startTicks'],1), 'Invalid PID/start identity')
        require(type(analyzer_identity['procInode']) is dict and set(analyzer_identity['procInode'])=={'device','inode'} and all(integer(x,1) for x in analyzer_identity['procInode'].values()), 'Invalid process inode')
        require(type(analyzer_identity['namespaces']) is dict and set(analyzer_identity['namespaces'])==set(NAMESPACE_NAMES), 'Incomplete protected namespace vector')
        require(all(type(v) is str and re.fullmatch(r'[a-z_]+:\[[0-9]+\]',v) for v in analyzer_identity['namespaces'].values()), 'Malformed namespace identity')
        require(type(analyzer_identity['scope']) is str and analyzer_identity['scope'].startswith('0::/') and '\n' not in analyzer_identity['scope'], 'Malformed protected scope')
        require(integer(analyzer_pidfd), 'Invalid original pidfd')
        require(type(prefilter_status) is dict, 'Missing external prefilter baseline')
        baseline = decimal_field(prefilter_status,'Seccomp_filters')
        require(decimal_field(prefilter_status,'Seccomp') == 2 and baseline >= 1, 'Prefilter notification filter absent')
        require(type(expected_filter_sha256) is str and re.fullmatch(r'[0-9a-f]{64}',expected_filter_sha256), 'Invalid expected filter hash')
        require(type(filter_source) is dict and set(filter_source)=={'path','device','inode','byteLength'} and all(integer(filter_source[k],1) for k in ('device','inode','byteLength')), 'Invalid source pin')
        require(type(notification) is dict and notification.get('action')=='deny' and notification.get('callerHostTid')==analyzer_identity['hostPid'] and notification.get('path')==BARRIER_PATH and notification.get('requestedInnerTid')==2147483647 and notification.get('flags')==577 and notification.get('mode')==0o666 and notification.get('syscall')==56, 'Not the canonical Spark main-task denial barrier')
        require(type(notification.get('notificationId')) is str and re.fullmatch(r'0x[0-9a-f]{1,16}',notification['notificationId']) and not notification.get('responseExpired') and 'remoteFd' not in notification and not notification.get('continueUsed'), 'Invalid denial notification identity')
        require(callable(validate_notification), 'Missing existing listener validity authority')
        proof['startedMonotonic'] = p.clock()
        proof['sourceBinding'] = p.source(filter_source)
        require(proof['sourceBinding']['sha256']==expected_filter_sha256, 'Filter source hash differs')
        require(p.pidfd_live(analyzer_pidfd), 'Analyzer already terminal')
        validate_notification(notification['notificationId'])
        proof['notificationValidBefore'] = True
        procfd = p.open_proc(analyzer_identity['hostPid'])
        proof['identityBefore'] = p.identity(procfd)
        require(proof['identityBefore']==analyzer_identity, 'Analyzer identity differs before witness')
        raw = p.status(procfd); status = parse_status(raw)
        proof['kernelStatus'] = {'raw':raw,'sha256':hashlib.sha256(raw.encode('ascii')).hexdigest(),
                                 'byteLength':len(raw.encode('ascii')),'fields':status}
        require(decimal_field(status,'Pid')==decimal_field(status,'Tgid')==analyzer_identity['hostPid'], 'External status is another task')
        require(decimal_field(status,'Seccomp')==2, 'Kernel final seccomp mode absent')
        require(decimal_field(status,'Seccomp_filters')==baseline+1, 'Kernel final filter-count delta differs')
        require(decimal_field(status,'NoNewPrivs')==1, 'Kernel NNP absent')
        for name in ACTIVE_CAPS:
            require(type(status.get(name)) is str and re.fullmatch(r'[0-9a-fA-F]{16}',status[name]) and int(status[name],16)==0, 'Kernel active capability differs: '+name)
        proof['identityAfter'] = p.identity(procfd)
        require(proof['identityAfter']==analyzer_identity, 'Analyzer identity changed after witness')
        require(p.pidfd_live(analyzer_pidfd), 'Analyzer exited during witness')
        validate_notification(notification['notificationId'])
        proof['notificationValidAfter'] = True
        proof['prefilter'] = {'Seccomp':2,'Seccomp_filters':baseline}
        proof['observed'] = {'Seccomp':2,'Seccomp_filters':baseline+1,'NoNewPrivs':1}
        proof['expectedFilterSourceSha256'] = expected_filter_sha256
        proof['endedMonotonic'] = p.clock()
    except BaseException as exc:
        primary = exc
        proof['failure'] = {'type':type(exc).__name__,'message':str(exc),'errno':getattr(exc,'errno',None)}
    finally:
        if procfd is not None:
            try: p.close_proc(procfd)
            except BaseException as exc:
                proof['closeError'] = {'type':type(exc).__name__,'message':str(exc),'errno':getattr(exc,'errno',None)}
                if primary is None: primary = exc
    if primary is not None:
        raise WitnessError('External final seccomp witness refused: '+str(primary),proof) from primary
    proof['complete'] = True
    return proof
