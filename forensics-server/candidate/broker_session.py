"""Private C1 session adapter; no execution on import and no new broker grants.

The caller owns the analyzer channel/pidfd and all cancellation/reaping. SCM_RIGHTS
ownership is local until entry into the original Broker constructor. Thereafter
only Broker.serve closes the listener. A stuck daemon is reported, never joined
without a bound or made safe by closing a live listener from another thread.
"""
import array
import errno
import json
import os
import re
import socket
import struct
import threading
import time

MAX_PACKET = 4096
MISSING_INNER_TID = 2147483647
BARRIER_PATH = '/proc/self/task/2147483647/comm'

def detached(value):
    return json.loads(json.dumps(value,allow_nan=False))

def error_record(exc):
    return {'type':type(exc).__name__,'message':str(exc),'errno':getattr(exc,'errno',None)}

class SessionError(RuntimeError):
    def __init__(self,message,*,session=None,evidence=None):
        super().__init__(message)
        self.session=session
        self.evidence=detached(evidence or {})

def require(condition,message):
    if not condition:raise ValueError(message)

def closed_json(data):
    def pairs(rows):
        result={}
        for k,v in rows:
            require(k not in result,'Duplicate listener packet key')
            result[k]=v
        return result
    return json.loads(data.decode('utf-8'),object_pairs_hook=pairs,
                      parse_constant=lambda x:(_ for _ in ()).throw(ValueError('Nonfinite listener packet')))

def qualify_listener(fd,core):
    # Linux v7.0 kernel/seccomp.c:init_listener and fs/anon_inodes.c:dname.
    # ID0 is NOT globally reserved. Before any RECV, no request is SENT, so the
    # read-only ID_VALID check must report ENOENT for this fresh listener.
    def identity():
        row=os.fstat(fd)
        return {'device':row.st_dev,'inode':row.st_ino,'mode':row.st_mode,
                'target':os.readlink('/proc/self/fd/'+str(fd)),
                'statusFlags':core.fcntl.fcntl(fd,core.fcntl.F_GETFL)}
    before=identity()
    require(before['target']=='anon_inode:seccomp notify' and before['mode']&0o170000==0,
            'Transferred FD is not the exact seccomp notify anonymous inode')
    require(before['statusFlags']&os.O_ACCMODE==os.O_RDWR,'Unexpected listener access mode')
    try:core.ioctl(fd,core.ID_VALID,core.ctypes.c_uint64(0))
    except OSError as exc:
        if exc.errno!=errno.ENOENT:raise
        result={'operation':'SECCOMP_IOCTL_NOTIF_ID_VALID','notificationId':'0x0','errno':exc.errno,
                'scope':'Before any RECV in this session; not a claim that0 is globally reserved.'}
    else:raise ValueError('Listener unexpectedly has a valid received notification before handoff')
    require(identity()==before,'Listener descriptor identity changed during qualification')
    return {'identity':before,'readOnlyProbe':result}

def receive_listener(channel,expected_packet,credentials,*,broker_module,timeout=3.0):
    """Return (owned_listener, transfer_proof); close every received FD on refusal."""
    require(type(timeout) in (int,float) and 0<timeout<=3,'Invalid listener deadline')
    require(type(credentials) is dict and set(credentials)=={'pid','uid','gid'} and
            all(type(v) is int and v>=0 for v in credentials.values()) and credentials['pid']>1,
            'Invalid frozen listener credentials')
    fds=[];accepted=False
    proof={'schema':'f5-cpu-broker-transfer/v1','received':False,'ownership':'receiver',
           'closeAttempts':[],'closeErrors':[],'receivedFdNumbers':[]}
    previous=channel.gettimeout()
    try:
        channel.settimeout(timeout)
        # Space for several rights lets us reject (and close) extras explicitly.
        data,ancillary,flags,_=channel.recvmsg(MAX_PACKET+1,
            socket.CMSG_SPACE(16*array.array('i').itemsize)+socket.CMSG_SPACE(struct.calcsize('3i')),
            socket.MSG_CMSG_CLOEXEC)
        proof['received']=True;proof['messageFlags']=flags;proof['byteLength']=len(data)
        credential_rows=[];unknown=[];bad_rights=False
        for level,kind,payload in ancillary:
            if level==socket.SOL_SOCKET and kind==socket.SCM_RIGHTS:
                values=array.array('i');whole=len(payload)//values.itemsize*values.itemsize
                values.frombytes(payload[:whole]);fds.extend(values)
                bad_rights=bad_rights or whole!=len(payload)
            elif level==socket.SOL_SOCKET and kind==socket.SCM_CREDENTIALS:
                if len(payload)!=struct.calcsize('3i'):unknown.append('malformed credentials')
                else:credential_rows.append(dict(zip(('pid','uid','gid'),struct.unpack('3i',payload))))
            else:unknown.append([level,kind])
        proof['receivedFdNumbers']=list(fds);proof['credentials']=credential_rows
        require(not flags&(socket.MSG_TRUNC|socket.MSG_CTRUNC),'Truncated listener transfer')
        require(0<len(data)<=MAX_PACKET,'Listener packet length outside bound')
        require(not bad_rights and len(fds)==1 and fds[0]>=0,'Expected exactly one complete listener descriptor')
        require(not unknown and credential_rows==[credentials],'Wrong listener ancillary credentials or type')
        require(not os.get_inheritable(fds[0]),'Received listener was not CLOEXEC')
        packet=closed_json(data)
        require(type(packet) is dict and type(packet.get('pid')) is int and type(packet.get('ppid')) is int and packet==expected_packet,'Listener packet differs from frozen final-image authority')
        proof['listenerQualification']=qualify_listener(fds[0],broker_module)
        # Restore before transfer: a restoration error must still close local FD.
        channel.settimeout(previous)
        proof['packet']=packet;proof['ownership']='caller';accepted=True
        return fds[0],proof
    except BaseException as exc:
        proof['error']=error_record(exc)
        raise SessionError('Listener transfer refused: '+str(exc),evidence=proof) from exc
    finally:
        if not accepted:
            for fd in dict.fromkeys(fds):
                proof['closeAttempts'].append(fd)
                try:os.close(fd)
                except BaseException as exc:proof['closeErrors'].append({'fd':fd,**error_record(exc)})
            try:channel.settimeout(previous)
            except BaseException as exc:proof['closeErrors'].append({'operation':'restore channel timeout',**error_record(exc)})
            # SessionError was constructed before cleanup; retain final evidence.
            import sys
            current=sys.exception()
            if isinstance(current,SessionError):current.evidence=detached(proof)

def validate_final_filter_configuration(callback, phases):
    require(callback is None or callable(callback),'Invalid trusted final-filter callback')
    require(type(phases) is tuple and phases in (('pre-torch',),('pre-torch','post-cuda')),
            'Invalid trusted final-filter phase sequence')
    require(callback is not None or phases==('pre-torch',),'Witness phases without callback')


def final_filter_broker_class(core):
    """Optional read-only witness over the unchanged core; no C1 label policy.

    Call validate_final_filter_configuration before listener ownership transfer.
    Production may use this wrapper directly; CPU controls add observations below.
    """
    class FinalFilterBroker(core.Broker):
        def __init__(self,*args,final_filter_witness=None,final_filter_phases=('pre-torch',),**kwargs):
            self.final_filter_callback=final_filter_witness
            self.final_filter_phases=final_filter_phases
            self.final_filter_rows=[]
            super().__init__(*args,**kwargs)

        def final_filter_proof(self):
            with self.lock:
                rows=detached(self.final_filter_rows)
            return {'schema':'f5-final-filter-observer/v1',
                    'configuredPhases':list(self.final_filter_phases),'rows':rows,
                    'complete':len(rows)==len(self.final_filter_phases) and all(
                        row['witness'] is not None and row['witness'].get('complete') is True and
                        row['originalDenyCompleted'] is True and row['failure'] is None for row in rows),
                    'scope':'Trusted external status witness before inherited EPERM denial; no new grant or CONTINUE.'}

        def _deny(self,notification_id,event):
            # The inherited core has already validated caller/path/notification.
            # Only configured canonical main-task barriers invoke the callback.
            # All observation I/O is outside the proof lock, preserving owner reads.
            canonical=(event.get('action')=='deny' and event.get('callerHostTid')==self.pid and
                event.get('path')==BARRIER_PATH and event.get('requestedInnerTid')==MISSING_INNER_TID and
                event.get('flags')==577 and event.get('mode')==0o666 and event.get('syscall')==56 and
                event.get('notificationId')==hex(notification_id) and not event.get('responseExpired') and
                'remoteFd' not in event and not event.get('continueUsed'))
            with self.lock:index=len(self.final_filter_rows)
            if self.final_filter_callback is None or not canonical or index>=len(self.final_filter_phases):
                return super()._deny(notification_id,event)
            phase=self.final_filter_phases[index]
            row={'phase':phase,'notificationId':hex(notification_id),'eventBefore':detached(event),
                 'witness':None,'failure':None,'originalDenyCompleted':False,'eventAfter':None}
            with self.lock:self.final_filter_rows.append(row)
            def valid(supplied_id):
                require(supplied_id==hex(notification_id),'Witness requested another notification identity')
                core.ioctl(self.listener,core.ID_VALID,core.ctypes.c_uint64(notification_id))
            try:
                witness=self.final_filter_callback(phase,detached(event),valid)
                with self.lock:row['witness']=detached(witness)
                require(type(witness) is dict and witness.get('schema')=='f5-external-final-seccomp/v1' and
                        witness.get('phase')==phase and witness.get('complete') is True,
                        'External final-filter witness incomplete')
                # No callback may change original response semantics. Recheck the
                # exact pending ID immediately before the inherited denial reply.
                valid(hex(notification_id))
                super()._deny(notification_id,event)
                with self.lock:row['eventAfter']=detached(event)
                require(not event.get('responseExpired'),'Final-filter denial expired before delivery')
                with self.lock:row['originalDenyCompleted']=True
            except BaseException as exc:
                with self.lock:
                    row['failure']=error_record(exc)
                    if getattr(exc,'evidence',None) is not None:row['witness']=detached(exc.evidence)
                    row['eventAfter']=detached(event)
                raise

    return FinalFilterBroker


def observation_broker_class(core):
    """Observation only: inherited _handle/_inject remain the grant authority."""
    class ObservedBroker(final_filter_broker_class(core)):
        def __init__(self,*args,expected_labels,**kwargs):
            self.observations=[];self.pending=None;self.grant_count=0;self.observed_worker=None
            self.observation_labels=tuple(expected_labels)
            super().__init__(*args,**kwargs)

        def task_snapshot(self):
            self._check_analyzer()
            enumfd=os.open('.',os.O_RDONLY|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd)
            rows=[];seen=set()
            try:
                with os.scandir(enumfd) as entries:
                    for entry in entries:
                        require(re.fullmatch(r'[1-9][0-9]{0,9}',entry.name) is not None,'Unexpected observation task entry')
                        require(entry.name not in seen,'Duplicate observation task');seen.add(entry.name)
                        require(len(seen)<=self.max_tasks,'Observation task bound exceeded')
                        fd=os.open(entry.name,os.O_PATH|os.O_DIRECTORY|os.O_CLOEXEC|os.O_NOFOLLOW,dir_fd=self.taskfd)
                        try:
                            identity=self._check_task(fd)
                            require(identity['pid']==int(entry.name),'Observation entry identity mismatch')
                            comm=core.bounded_text(fd,'comm',64)
                            require(comm.endswith('\n') and len(comm.encode('ascii'))<=16,'Invalid bounded comm observation')
                            require(self._check_task(fd)==identity,'Task changed while observing comm')
                            rows.append({'identity':identity,'comm':comm[:-1]})
                        finally:os.close(fd)
                self._check_analyzer()
                require(rows and any(x['identity']['pid']==self.pid for x in rows),'Analyzer missing from observation')
                return sorted(rows,key=lambda r:r['identity']['pid'])
            finally:os.close(enumfd)

        def _handle(self,n):
            before=self.task_snapshot()
            preceding=self.pending
            if preceding is not None:
                old={x['identity']['pid']:x for x in preceding['before']}
                new={x['identity']['pid']:x for x in before}
                row={'grantNotificationId':preceding['notificationId'],'barrierNotificationId':hex(n.id),
                     'targetHostTid':preceding['target']['pid'],'expectedLabel':preceding['label'],
                     'before':preceding['before'],'after':before,'pass':False}
                with self.lock:self.observations.append(row)
                require(set(old)==set(new),'Task set changed before required comm barrier')
                require(all(old[k]['identity']==new[k]['identity'] for k in old),'Task identity changed before comm barrier')
                target=preceding['target']['pid']
                require(new[target]['identity']==preceding['target'],'Granted target differs from observed target')
                require(old[target]['comm']!=preceding['label'] and new[target]['comm']==preceding['label'],'Target comm did not change to frozen label')
                require(all(old[k]['comm']==new[k]['comm'] for k in old if k!=target),'Foreign same-TGID comm changed')
            super()._handle(n)
            with self.lock:event=detached(self.events[-1])
            if preceding is not None:
                require(event['action']=='deny' and event.get('path')==BARRIER_PATH and
                        event.get('requestedInnerTid')==MISSING_INNER_TID and event['flags']==577 and
                        event['mode']==0o666 and event['callerHostTid']==preceding['callerHostTid'] and not event.get('responseExpired'),
                        'Successful write was not followed by a completed missing-TID denial barrier')
                with self.lock:row['barrierEvent']=event;row['pass']=True;self.pending=None
            if event['action']=='atomic-addfd-send':
                require(self.grant_count<len(self.observation_labels),'Unexpected extra C1 grant')
                target=next((x for x in before if x['identity']['pid']==event['target']['pid']),None)
                require(target is not None and detached(target['identity'])==event['target'],'Granted target absent from pre-grant snapshot')
                if self.grant_count==0:
                    require(event['callerHostTid']==self.pid and target['identity']['pid']==self.pid,'First C1 grant must be main self')
                elif self.grant_count==1:
                    require(event['callerHostTid']==target['identity']['pid']!=self.pid,'Second C1 grant must be future worker self')
                else:
                    require(event['callerHostTid']==self.pid and target['identity']==self.observed_worker,'Third C1 grant must be main to the same held worker')
                with self.lock:
                    if self.grant_count==1:self.observed_worker=target['identity']
                    self.pending={'notificationId':event['notificationId'],'target':target['identity'],'callerHostTid':event['callerHostTid'],
                                  'label':self.observation_labels[self.grant_count],'before':before}
                    self.grant_count+=1

        def observation_proof(self):
            with self.lock:
                return detached({'schema':'f5-c1-comm-observation/v1','observations':self.observations,
                    'expectedLabels':self.observation_labels,'grants':self.grant_count,
                    'pending':self.pending,'complete':self.grant_count==len(self.observation_labels) and
                    self.pending is None and len(self.observations)==len(self.observation_labels) and
                    all(x['pass'] for x in self.observations),
                    'scope':'Read-only host observations of pinned same-TGID tasks; no additional grant authority.'})
    return ObservedBroker

def task_cap_broker_class(core):
    """Three observation holds before inherited denial; never adds grant authority."""
    base=observation_broker_class(core)
    class TaskCapBroker(base):
        def __init__(self,*args,**kwargs):
            self.task_release=threading.Event();self.task_abort=None
            self.task_cap={'schema':'f5-c4-broker-holds/v1','holds':[],'failure':None}
            super().__init__(*args,**kwargs)

        def task_cap_proof(self):
            with self.lock:
                result=detached(self.task_cap)
            result['complete']=len(result['holds'])==3 and all(row.get('originalDenyCompleted') is True for row in result['holds']) and result['failure'] is None
            return result

        def release_task_cap(self,notification_id,phase,snapshot_sha256):
            require(type(snapshot_sha256) is str and re.fullmatch(r'[0-9a-f]{64}',snapshot_sha256),'Invalid C4 snapshot digest')
            with self.lock:
                require(self.task_cap['holds'] and self.task_abort is None,'No active C4 hold')
                row=self.task_cap['holds'][-1]
                require(row['notificationId']==notification_id and row['phase']==phase and row['release'] is None and not row['originalDenyCompleted'],'Wrong or repeated C4 release')
                self._check_analyzer()
                core.ioctl(self.listener,core.ID_VALID,core.ctypes.c_uint64(int(notification_id,16)))
                row['release']={'snapshotSha256':snapshot_sha256,'monotonic':time.monotonic(),'validNotification':True}
            self.task_release.set()

        def abort_hold(self):
            with self.lock:
                if self.task_cap['holds'] and not self.task_cap['holds'][-1]['originalDenyCompleted']:
                    self.task_abort='session stopping during C4 hold'
                    self.task_release.set()

        def _deny(self,notification_id,event):
            with self.lock:previous=detached(self.events)
            if len(previous)<13:return super()._deny(notification_id,event)
            try:
                phase_index=len(previous)-13
                require(phase_index in range(3),'Unexpected C4 notification beyond three phases')
                require(self.observation_proof()['complete'] and sum(x['action']=='atomic-addfd-send' for x in previous)==3 and
                        sum(x['action']=='deny' for x in previous)==10+phase_index and not any(x.get('responseExpired') for x in previous),'C4 prefix lacks completed C1/phase denials')
                require(event.get('callerHostTid')==self.pid and event.get('path')==BARRIER_PATH and event.get('requestedInnerTid')==MISSING_INNER_TID and
                        event.get('flags')==577 and event.get('mode')==0o666 and event.get('action')=='deny','C4 barrier is not canonical main missing-TID denial')
                self._check_analyzer();core.ioctl(self.listener,core.ID_VALID,core.ctypes.c_uint64(notification_id))
                self.task_release.clear()
                with self.lock:
                    require(len(self.task_cap['holds'])==phase_index and self.task_abort is None,'Repeated or aborted C4 hold')
                    row={'phase':('baseline','full','joined')[phase_index],'notificationId':hex(notification_id),'callerHostTid':self.pid,
                         'point':'before unchanged core _deny','validBeforeHold':True,'monotonic':time.monotonic(),'maximumHoldSeconds':10,
                         'release':None,'originalDenyCompleted':False}
                    self.task_cap['holds'].append(row)
                if not self.task_release.wait(10):raise RuntimeError('C4 hold deadline')
                if self.task_abort is not None:raise RuntimeError(self.task_abort)
                require(row['release'] is not None,'C4 hold lacks owner snapshot release')
                self._check_analyzer();core.ioctl(self.listener,core.ID_VALID,core.ctypes.c_uint64(notification_id))
                super()._deny(notification_id,event)
                require(not event.get('responseExpired'),'C4 denial expired before delivery')
                with self.lock:row['originalDenyCompleted']=True
            except BaseException as exc:
                with self.lock:self.task_cap['failure']=error_record(exc)
                raise RuntimeError('C4 denial hold refused: '+str(exc)) from exc
    return TaskCapBroker

def lifecycle_broker_class(core, diagnostic_mode):
    """Private test hold only; the inherited core remains every grant's authority."""
    if diagnostic_mode=='c4-task-cap':return task_cap_broker_class(core)
    base=observation_broker_class(core)
    if diagnostic_mode!='c2-caller-expiry':return base
    class ExpiryBroker(base):
        def __init__(self,*args,**kwargs):
            self.hold_release=threading.Event()
            self.lifecycle={'schema':'f5-c2-broker-diagnostic/v1','mode':diagnostic_mode,
                            'hold':None,'release':None,'afterRelease':None,'failure':None}
            self.hold_abort=None
            super().__init__(*args,**kwargs)

        def terminal(self):
            return bool(core.select.select([self.pidfd],[],[],0)[0])

        def release_expired_caller(self,notification_id):
            # Called by the independent owner AFTER its original pidfd is terminal.
            # Recheck this broker's own constructor-pinned duplicate, not a supplied FD.
            with self.lock:
                hold=self.lifecycle['hold']
                require(hold is not None and notification_id==hold['notificationId'] and
                        self.lifecycle['release'] is None and self.hold_abort is None,
                        'Wrong or repeated lifecycle release')
                require(self.terminal(),'Cannot release injection while analyzer is live')
                self.lifecycle['release']={'notificationId':notification_id,'analyzerPidfdTerminal':True,
                                           'monotonic':time.monotonic()}
            self.hold_release.set()

        def abort_hold(self):
            with self.lock:
                if self.lifecycle['hold'] is not None and self.lifecycle['release'] is None:
                    self.hold_abort='session stopping before authorized terminal release'
                    self.hold_release.set()

        def diagnostic_proof(self):
            with self.lock:return detached(self.lifecycle)

        def _inject(self,n,source):
            try:
                with self.lock:
                    require(self.lifecycle['hold'] is None,'Repeated lifecycle injection')
                    previous=detached(self.events)
                require(len(previous)==1 and previous[0]['action']=='deny' and
                        previous[0].get('path')==BARRIER_PATH and
                        previous[0].get('requestedInnerTid')==MISSING_INNER_TID and
                        previous[0]['callerHostTid']==self.pid and previous[0]['flags']==577 and
                        previous[0]['mode']==0o666 and not previous[0].get('responseExpired'),
                        'Lifecycle prefix is not the exact completed missing-TID denial')
                require(n.pid==self.pid and n.data.args[2]==577 and n.data.args[3]==0o666,
                        'Lifecycle injection caller/flags differ')
                raw=os.pread(self.memfd,64,n.data.args[1])
                require(raw.split(b'\0',1)[0]==('/proc/self/task/'+str(self.expected_inner_tgid)+'/comm').encode('ascii') and b'\0' in raw,
                        'Lifecycle injection is not main self')
                self._check_analyzer()
                core.ioctl(self.listener,core.ID_VALID,core.ctypes.c_uint64(n.id))
                info=os.fstat(source)
                with self.lock:
                    self.lifecycle['hold']={'notificationId':hex(n.id),'callerHostTid':n.pid,
                        'analyzerIdentity':detached(self.identity),
                        'sourceIdentity':{'device':info.st_dev,'inode':info.st_ino,'mode':info.st_mode},
                        'validBeforeHold':True,'point':'before unchanged core _inject',
                        'monotonic':time.monotonic(),'maximumHoldSeconds':10}
                if not self.hold_release.wait(10):raise RuntimeError('Lifecycle hold deadline')
                if self.hold_abort is not None:raise RuntimeError(self.hold_abort)
                require(self.lifecycle['release'] is not None and self.terminal(),
                        'Lifecycle release lacks terminal pinned analyzer')
                try:core.ioctl(self.listener,core.ID_VALID,core.ctypes.c_uint64(n.id))
                except OSError as exc:
                    if exc.errno!=errno.ENOENT:raise
                    with self.lock:self.lifecycle['afterRelease']={'notificationId':hex(n.id),
                        'analyzerPidfdTerminal':True,'idValidErrno':exc.errno,'monotonic':time.monotonic()}
                else:raise RuntimeError('Expired caller still has valid notification')
            except BaseException as exc:
                with self.lock:self.lifecycle['failure']=error_record(exc)
                # RuntimeError bypasses the ordinary invalid-request denial path:
                # a test hook failure must never fall through to an FD grant.
                raise RuntimeError('Lifecycle hook refused: '+str(exc)) from exc
            try:return super()._inject(n,source)
            except OSError as exc:
                with self.lock:
                    self.lifecycle['originalInjectError']=error_record(exc)
                    if exc.errno!=errno.ENOENT:self.lifecycle['failure']=error_record(exc)
                raise
    return ExpiryBroker

class BrokerSession:
    @classmethod
    def receive_and_start(cls,channel,*,analyzer_identity,analyzer_pidfd,broker_module,
                          namespaces,source_hashes,expected_labels,timeout=3.0,diagnostic_mode="c1",
                          final_filter_witness=None,final_filter_phases=('pre-torch',)):
        validate_final_filter_configuration(final_filter_witness,final_filter_phases)
        require(diagnostic_mode in ("c1","c2-caller-expiry","c2-event-budget","c4-task-cap"),"Invalid lifecycle diagnostic mode")
        session=cls();session.diagnostic_mode=diagnostic_mode
        session.broker=None;session.thread=None;session.stop_event=threading.Event()
        session.ready=threading.Event();session.started=False;session.pins_closed=False;session.pin_close_attempted=False
        session.errors=[];session.transfer=None;session.start_failure=None
        expected_keys={'hostPid','startTicks','uid','gid','scopePath','pidNamespace','innerTgid'}
        require(type(analyzer_identity) is dict and set(analyzer_identity)==expected_keys,'Invalid closed analyzer identity')
        a=analyzer_identity
        require(all(type(a[k]) is int and a[k]>0 for k in ['hostPid','startTicks','innerTgid']) and
                a['hostPid']>1 and a['innerTgid']>1 and all(type(a[k]) is int and a[k]>=0 for k in ['uid','gid']),
                'Invalid analyzer identifiers')
        require(type(source_hashes) is dict and 1<=len(source_hashes)<=24 and
                all(type(k) is str and re.fullmatch(r'[a-z_]+\.py',k) and type(v) is str and re.fullmatch(r'[0-9a-f]{64}',v) for k,v in source_hashes.items()) and
                'broker_candidate.py' in source_hashes,'Invalid source pins')
        require(type(namespaces) is dict and namespaces and all(type(k) is str and type(v) is str for k,v in namespaces.items()),'Invalid namespace pins')
        require(type(expected_labels) in (list,tuple) and len(expected_labels)==3 and len(set(expected_labels))==3 and
                all(type(x) is str and re.fullmatch(r'[A-Za-z0-9_-]{1,15}',x) for x in expected_labels),'Invalid frozen C1 labels')
        packet={'stage':'analyzer-broker-listener','schema':'f5-cpu-broker-listener/v1',
                'pid':a['innerTgid'],'ppid':1,'namespaces':namespaces,'sourceHashes':source_hashes,
                'brokerSourceSha256':source_hashes['broker_candidate.py']}
        listener,session.transfer=receive_listener(channel,packet,{'pid':a['hostPid'],'uid':a['uid'],'gid':a['gid']},broker_module=broker_module,timeout=timeout)
        klass=lifecycle_broker_class(broker_module,diagnostic_mode)
        session.transfer['ownership']='Broker constructor (transferred on entry, including failure)'
        try:
            session.broker=klass(listener,a['hostPid'],a['startTicks'],a['scopePath'],
                analyzer_pidfd=analyzer_pidfd,expected_pidns=a['pidNamespace'],expected_inner_tgid=a['innerTgid'],
                expected_labels=expected_labels,max_events=512,max_tasks=64,
                final_filter_witness=final_filter_witness,final_filter_phases=final_filter_phases)
        except BaseException as exc:
            session.start_failure=error_record(exc)
            raise SessionError('Broker constructor refused: '+str(exc),session=session,evidence=session.proof()) from exc
        try:
            def run():
                session.ready.set()
                try:session.broker.serve(session.stop_event)
                except BaseException as exc:session.errors.append({'operation':'broker thread','error':error_record(exc)})
            session.thread=threading.Thread(target=run,name='f5-c1-comm-broker',daemon=True)
            session.thread.start();session.started=True
            require(session.ready.wait(timeout),'Broker thread did not reach ready gate')
            require(session.thread.is_alive() and not session.broker.done.is_set() and not session.errors,'Broker exited or failed before readiness acknowledgement')
        except BaseException as exc:
            session.start_failure=error_record(exc)
            if session.thread is not None and (session.thread.ident is not None or session.thread.is_alive()):session.started=True
            session.stop_and_join(timeout=timeout)
            raise SessionError('Broker start refused: '+str(exc),session=session,evidence=session.proof()) from exc
        session.ready_ack={'stage':'broker-ready','schema':'f5-cpu-broker-ready/v1',
                           'pid':a['innerTgid'],'brokerSourceSha256':source_hashes['broker_candidate.py']}
        return session

    def release_expired_caller(self,notification_id):
        require(self.diagnostic_mode=='c2-caller-expiry' and self.broker is not None,'No expiry diagnostic broker')
        self.broker.release_expired_caller(notification_id)

    def observe_task_cap_tasks(self):
        require(self.diagnostic_mode=='c4-task-cap' and self.broker is not None,'No C4 task observer')
        return detached(self.broker.task_snapshot())

    def release_task_cap(self,notification_id,phase,snapshot_sha256):
        require(self.diagnostic_mode=='c4-task-cap' and self.broker is not None,'No C4 diagnostic broker')
        self.broker.release_task_cap(notification_id,phase,snapshot_sha256)

    def proof(self):
        result={'schema':'f5-cpu-broker-session/v1','transfer':self.transfer,
            'started':self.started,'startFailure':self.start_failure,
            'threadAlive':self.thread.is_alive() if self.thread is not None else False,
            'pinsClosed':self.pins_closed,'pinCloseAttempted':self.pin_close_attempted,'errors':self.errors,
            'broker':self.broker.proof() if self.broker is not None else None,
            'observations':self.broker.observation_proof() if self.broker is not None else None}
        if self.broker is not None and self.broker.final_filter_callback is not None:
            result['finalFilterWitnesses']=self.broker.final_filter_proof()
        if self.diagnostic_mode=='c4-task-cap':
            result['taskCap']=self.broker.task_cap_proof() if self.broker is not None else None
        elif self.diagnostic_mode!='c1':
            result['diagnostic']=(self.broker.diagnostic_proof() if self.broker is not None and self.diagnostic_mode=='c2-caller-expiry' else
                {'schema':'f5-c2-broker-diagnostic/v1','mode':self.diagnostic_mode})
        return detached(result)

    def stop_and_join(self,*,timeout=3.0):
        require(type(timeout) in (int,float) and 0<timeout<=3,'Invalid broker join deadline')
        self.stop_event.set()
        if self.broker is None:return self.proof()
        try:
            if self.diagnostic_mode in ('c2-caller-expiry','c4-task-cap'):self.broker.abort_hold()
            if self.started:self.thread.join(timeout)
            elif not self.broker.done.is_set():
                # No thread ever started; serve sees stop immediately, closes its
                # owned listener in the original finally without handling requests.
                self.broker.serve(self.stop_event)
            if (self.thread is not None and self.thread.is_alive()) or not self.broker.done.is_set():
                self.errors.append({'operation':'bounded broker join','error':'Broker remains active; retain owner and pins'})
            elif not self.pin_close_attempted:
                self.pin_close_attempted=True
                self.broker.close();self.pins_closed=True
        except BaseException as exc:self.errors.append({'operation':'broker settlement','error':error_record(exc)})
        return self.proof()
