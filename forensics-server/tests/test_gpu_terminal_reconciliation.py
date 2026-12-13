"""Actual Runner + real CPU child; modeled scope files, no GPU/systemd job.

The race is synchronized with waitid(WNOWAIT): the first WNOHANG poll sees a
live gated process, then its exit removes accounting before the late sample.
"""
import copy,json,os,pathlib,shutil,signal,subprocess,sys,tempfile,threading,time,types,unittest
from contextlib import ExitStack
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import protocol,runtime,server,spatial_gpu_runtime as gpu

ATTEMPT='19000000-0000-4000-8000-000000000097'
LIMITS=protocol.resources('gaussian-train')

class RunnerFixture:
    def __init__(self,root,mode='exit-race',exit_code=7,request=None):
        self.root=pathlib.Path(root);self.mode=mode;self.exit_code=exit_code
        self.request=copy.deepcopy(request) if request is not None else {'attemptId':ATTEMPT,'specSha256':'c'*64,'leaseToken':'fixture-immutable-lease','resources':copy.deepcopy(LIMITS)}
        self.group='/user.slice/user-1000.slice/user@1000.service/app.slice/'+gpu.scope_name(self.request['attemptId'])
        self.source=self.root/'source';self.source.write_bytes(b'synthetic, never GPU')
        self.capsule=self.root/'capsule';self.capsule.write_text('{}')
        self.child=self.root/'child.py'
        self.child.write_text("""import json,os,pathlib,sys
sys.path.insert(0,sys.argv[5])
import spatial_gpu_runtime as gpu
s=json.load(os.fdopen(int(sys.argv[1])))
assert os.read(int(sys.argv[2]),1)==b'G'
root=pathlib.Path(sys.argv[6]);proc=root/'proc';p=proc/str(os.getpid());p.mkdir(parents=True)
group=sys.argv[7]
(p/'cgroup').write_text('0::'+group+'\\n')
proof=gpu.resolve_effective_cpu_allocation(group,s['threads'],cgroup_root=root/'cgroups',proc_root=proc)
assert proof['status']=='resolved',proof
os.sched_setaffinity(0,proof['selectedCpus']);applied=sorted(os.sched_getaffinity(0))
proof.update(appliedCpus=applied,appliedCount=len(applied))
# This child reads a synthetic kernel-file tree, not a real systemd scope.
# Project its explicit virtual mount to the kernel namespace BEFORE writing
# the witness. Process IDs, CPU sets, timestamps and source content stay actual.
fixture_prefix=str(root/'cgroups')
for item in proof['hierarchy']:
    assert item['path']==fixture_prefix or item['path'].startswith(fixture_prefix+'/')
    item['path']='/sys/fs/cgroup'+item['path'][len(fixture_prefix):]
if proof['source'] and proof['source'].startswith(fixture_prefix+'/'):
    proof['source']='/sys/fs/cgroup'+proof['source'][len(fixture_prefix):]
gpu.write_cpu_allocation(s['affinityProofPath'],proof)
assert os.read(int(sys.argv[3]),1)==b'X'
print('actual short-lived CPU child exit',file=sys.stderr,flush=True)
if int(sys.argv[4])<0:os.kill(os.getpid(),-int(sys.argv[4]))
raise SystemExit(int(sys.argv[4]))
""")
        rec={'path':str(self.child),'sha256':'a'*64,'byteLength':self.child.stat().st_size}
        tool={'executable':{'path':sys.executable,'sha256':'b'*64},'script':rec,'probeScript':rec,'referenceProbe':rec,'prebuiltExtension':rec,'readFiles':[],'directoryFiles':[],'readDirs':[],'runtimeLibraryPath':[],'runtimeCacheDirectory':{'path':str(self.root)},'runtimeEntropy':gpu.entropy_dependency()}
        inventory=types.SimpleNamespace(unchanged=lambda:None,gpu=types.SimpleNamespace(unchanged=lambda:None,tool=tool))
        self.identities=[];self.scope_records=[];self.stops=[];self.samples=0;self.p=None;self.exited=False
        self.runner=runtime.Runner(inventory,self.request,self.root/'scratch'/self.request['attemptId']/'outputs',threading.Event(),self.identities.append)
        self.runner.scope_checkpoint=lambda value:self.scope_records.append(copy.deepcopy(value))
        self.cgroups=self.root/'cgroups';self.leaf=self.cgroups/self.group.lstrip('/');self.leaf.mkdir(parents=True)
        (self.cgroups/'cpuset.cpus.effective').write_text(','.join(map(str,sorted(os.sched_getaffinity(0)))))
        for name,value in [('memory.current',1048576),('memory.peak',1048576),('pids.current',1),('pids.peak',1)]: (self.leaf/name).write_text(str(value))
        self.release_r,self.release_w=os.pipe();self.real_identity=runtime.process_identity;self.real_spawn=subprocess.Popen;self.real_observe=gpu.observe_resources
    def spawn(self,argv,**kwargs):
        if self.mode=='spawn-failure':raise OSError('synthetic launch refused before a process exists')
        kwargs['pass_fds']=(*kwargs['pass_fds'],self.release_r)
        self.p=self.real_spawn([sys.executable,'-I','-B',str(self.child),argv[-2],argv[-1],str(self.release_r),str(self.exit_code),str(runtime.HERE),str(self.root),self.group],**kwargs)
        return self.p
    def observe(self,scope,previous=None):
        self.samples+=1
        if self.samples==2:
            if self.mode in ('exit-race','final-unreadable','final-malformed','missing-affinity'):
                os.write(self.release_w,b'X')
                observed=os.waitid(os.P_PID,self.p.pid,os.WEXITED|os.WNOWAIT)
                assert observed.si_pid==self.p.pid
                self.exited=True;shutil.rmtree(self.leaf)
                if self.mode=='missing-affinity':(self.runner.directory/'gpu-affinity.json').write_bytes(b'')
                if self.mode=='final-unreadable':raise PermissionError('synthetic final accounting read denied')
                if self.mode=='final-malformed':raise protocol.Refusal('gpu-accounting-unavailable','Malformed kernel accounting: memory.current')
            elif self.mode=='live-missing':shutil.rmtree(self.leaf)
        if self.mode=='low-memory' and self.samples==3:
            # A removed floor guard must reach a different real terminal result,
            # not merely hang until the test runner timeout.
            os.write(self.release_w,b'X');os.waitid(os.P_PID,self.p.pid,os.WEXITED|os.WNOWAIT)
        if self.samples==1 and self.mode=='cancel':self.runner.cancel.set()
        if self.samples==1 and self.mode=='timeout':self.runner.started=time.monotonic()-LIMITS['timeoutSeconds']-1
        available=7*1024**3 if self.mode=='low-before-gate' or self.mode=='low-memory' and self.samples>=2 else 49*1024**3
        return self.real_observe(scope,previous,cgroup_root=self.cgroups,read_host=lambda:available,at=time.time())
    def identity(self,pid):
        if self.mode=='identity-unavailable':return None
        return self.real_identity(pid)
    def verify_scope(self,record,*_):
        if self.mode=='scope-refused':raise protocol.Refusal('gpu-scope-refused','Synthetic wrong scope before gate')
        return {**record,'phase':'scope-ready','controlGroup':self.group,'invocationId':'d'*32,'kernel':{'memoryMaxBytes':self.request['resources']['ramBytes'],'memorySwapMaxBytes':0,'maxTasks':64,'runtimeMaxUsec':self.request['resources']['timeoutSeconds']*1000000},'deviceBudgetEnforcement':'application telemetry and guardian watchdog; no kernel VRAM cap claimed'}
    def scope_settled(self,record,identity,observation=None):
        settled=identity(record['process']['pid']) is None
        if observation is not None:observation.update(observedAt=time.time(),manager={'LoadState':'not-found','ActiveState':None,'ControlGroup':None,'InvocationID':None},processIdentity=None if settled else record['process'],cgroupEvents=None,deviceProcessIds=[],scopeMissing=True,settled=settled)
        return settled
    def run(self):
        with ExitStack() as s:
            s.enter_context(patch.dict(os.environ,{'FORENSICS_SPATIAL_CAPSULE':str(self.capsule)}))
            for owner,name,value in [(runtime,'process_identity',self.identity),(runtime.subprocess,'Popen',self.spawn),(gpu,'device_records',lambda:[]),(gpu,'create_scope',lambda *_:None),(gpu,'wait_scope',self.verify_scope),(gpu,'observe_resources',self.observe),(gpu,'scope_settled',self.scope_settled),(gpu,'stop_scope',lambda record:self.stops.append(copy.deepcopy(record)))]:s.enter_context(patch.object(owner,name,value))
            try:self.runner.run('spatial_gpu',[],str(self.source))
            except protocol.Refusal as exc:return exc.code
            return None
    def close(self):
        if self.p is not None and self.p.poll() is None:self.p.kill();self.p.wait(timeout=2)
        os.close(self.release_r);os.close(self.release_w)

class Tests(unittest.TestCase):
    def test_real_child_exit_then_disappearing_accounting_is_not_memory_refusal(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d)
            try:
                self.assertEqual(f.run(),'parser-failed')
                self.assertTrue(f.exited);self.assertEqual(f.p.returncode,7)
                allocation=f.runner.gpu_scope['cpuAllocation']
                self.assertEqual(allocation['hierarchy'][0]['state'],'missing')
                self.assertEqual(allocation['appliedCount'],2)
                self.assertTrue(set(allocation['appliedCpus']) <= set(allocation['processAffinity']['cpus']))
                self.assertEqual(len(f.runner.commands),1)
                command=f.runner.commands[0];self.assertEqual(command['returnCode'],7)
                terminal=command['terminal'];self.assertEqual(terminal['classification'],'process-failed')
                self.assertEqual(terminal['exit']['exitCode'],7);self.assertIsNone(terminal['exit']['signal'])
                self.assertEqual(terminal['lastValidSample']['hostAvailableBytes'],49*1024**3)
                self.assertEqual(terminal['accounting']['status'],'scope-disappeared-after-exit')
                self.assertIsNone(terminal['guardianIntervention']);self.assertFalse(f.stops)
                self.assertTrue(terminal['scope']['settlement']['deviceContextAbsent'])
                self.assertTrue(terminal['scope']['terminalObservation']['scopeMissing'])
                self.assertEqual(terminal['scope']['terminalObservation']['manager']['LoadState'],'not-found')
                frozen=copy.deepcopy(command);f.runner.settle_gpu_scope();self.assertEqual(command,frozen)
            finally:f.close()
    def test_real_normal_exit_is_not_overridden_by_missing_final_sample(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,exit_code=0)
            try:
                self.assertIsNone(f.run());self.assertEqual(f.runner.commands[0]['terminal']['classification'],'process-succeeded')
            finally:f.close()
    def test_live_missing_accounting_stops_but_never_invents_pressure(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'live-missing')
            try:
                self.assertEqual(f.run(),'gpu-accounting-unavailable');self.assertTrue(f.stops)
                terminal=f.runner.commands[0]['terminal'];self.assertEqual(terminal['classification'],'monitoring-failed')
                self.assertEqual(terminal['exit']['signal'],signal.SIGKILL)
                self.assertEqual(terminal['guardianIntervention']['reason'],'gpu-accounting-unavailable')
                self.assertEqual(terminal['lastValidSample']['hostAvailableBytes'],49*1024**3)
            finally:f.close()
    def test_actual_numeric_floor_crossing_remains_explicit_memory_refusal(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'low-memory')
            try:
                self.assertEqual(f.run(),'gpu-memory-refused');self.assertTrue(f.stops)
                terminal=f.runner.commands[0]['terminal'];self.assertEqual(terminal['classification'],'resource-refused')
                self.assertEqual(terminal['guardianIntervention']['evidence']['observedHostAvailableBytes'],7*1024**3)
                self.assertEqual(terminal['guardianIntervention']['evidence']['floorBytes'],8*1024**3)
                self.assertEqual(terminal['lastValidSample']['samples'],2)
            finally:f.close()

    def test_signal_exit_is_retained_without_oom_inference(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,exit_code=-signal.SIGTERM)
            try:
                self.assertEqual(f.run(),'parser-failed')
                terminal=f.runner.commands[0]['terminal'];self.assertEqual(terminal['exit']['signal'],signal.SIGTERM)
                self.assertIsNone(terminal['exit']['exitCode']);self.assertIsNone(terminal['guardianIntervention'])
            finally:f.close()
    def test_post_exit_permission_or_malformed_data_preserves_success_and_marks_unknown_final_sample(self):
        for mode in ('final-unreadable','final-malformed'):
            with self.subTest(mode=mode),tempfile.TemporaryDirectory() as d:
                f=RunnerFixture(d,mode,exit_code=0)
                try:
                    self.assertIsNone(f.run())
                    terminal=f.runner.commands[0]['terminal'];self.assertEqual(terminal['accounting']['status'],'final-sample-unavailable')
                    self.assertEqual(terminal['classification'],'process-succeeded');self.assertFalse(f.stops)
                finally:f.close()
    def test_missing_affinity_proof_cannot_claim_completed_execution(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'missing-affinity',exit_code=0)
            try:
                self.assertEqual(f.run(),'gpu-affinity-proof-invalid')
                self.assertEqual(f.runner.commands[0]['returnCode'],0)
                self.assertEqual(f.runner.commands[0]['terminal']['classification'],'unknown-execution-failure')
            finally:f.close()
    def test_low_memory_before_gate_preserves_unreleased_launch_and_positive_evidence(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'low-before-gate')
            try:
                self.assertEqual(f.run(),'gpu-memory-refused')
                terminal=f.runner.commands[0]['terminal'];self.assertIsNone(terminal['launch']['gateReleasedAt'])
                self.assertEqual(terminal['guardianIntervention']['evidence']['observedHostAvailableBytes'],7*1024**3)
                self.assertEqual(terminal['exit']['signal'],signal.SIGKILL)
            finally:f.close()
    def test_cancel_and_timeout_have_distinct_positive_causes_and_terminal_records(self):
        for mode in ('cancel','timeout'):
            with self.subTest(mode=mode),tempfile.TemporaryDirectory() as d:
                f=RunnerFixture(d,mode)
                try:
                    expected='cancelled' if mode=='cancel' else 'timeout'
                    self.assertEqual(f.run(),expected)
                    terminal=f.runner.commands[0]['terminal'];self.assertEqual(terminal['classification'],expected)
                    self.assertEqual(terminal['guardianIntervention']['reason'],expected)
                    self.assertEqual(terminal['exit']['signal'],signal.SIGKILL)
                    evidence=terminal['guardianIntervention']['evidence']
                    if mode=='cancel':self.assertTrue(evidence['cancelObserved'])
                    else:self.assertGreater(evidence['elapsedSeconds'],evidence['timeoutSeconds'])
                finally:f.close()

    def test_prelaunch_failure_records_unknown_exit_without_fabricated_scope_or_sample(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'spawn-failure')
            try:
                with self.assertRaisesRegex(OSError,'before a process'):f.run()
                self.assertEqual(len(f.runner.commands),1)
                terminal=f.runner.commands[0]['terminal']
                self.assertIsNone(terminal['exit']);self.assertIsNone(terminal['scope']);self.assertIsNone(terminal['lastValidSample'])
                self.assertIsNone(terminal['launch']['process']);self.assertIsNone(terminal['launch']['gateReleasedAt'])
                self.assertEqual(terminal['classification'],'unknown-execution-failure')
            finally:f.close()
    def test_scope_refusal_before_gate_retains_real_killed_child_and_no_invented_memory_cause(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'scope-refused')
            try:
                self.assertEqual(f.run(),'gpu-scope-refused')
                terminal=f.runner.commands[0]['terminal']
                self.assertIsNone(terminal['launch']['gateReleasedAt']);self.assertIsNone(terminal['lastValidSample'])
                self.assertEqual(terminal['exit']['signal'],signal.SIGKILL)
                self.assertEqual(terminal['error']['code'],'gpu-scope-refused')
                self.assertEqual(terminal['scope']['phase'],'settled')
            finally:f.close()

    def test_real_spawn_with_unavailable_identity_is_killed_by_owned_pidfd_and_reaped(self):
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,'identity-unavailable')
            try:
                self.assertEqual(f.run(),'launch-failed')
                terminal=f.runner.commands[0]['terminal']
                self.assertEqual(terminal['launch']['spawnedPid'],f.p.pid)
                self.assertIsNone(terminal['launch']['process']);self.assertIsNone(terminal['launch']['gateReleasedAt'])
                self.assertEqual(terminal['exit']['signal'],signal.SIGKILL)
                self.assertIsNone(terminal['scope']);self.assertIsNone(terminal['lastValidSample'])
                self.assertIsNone(f.real_identity(f.p.pid))
            finally:f.close()

class ServiceTerminalTests(unittest.TestCase):
    def execute_fixture(self,mode):
        from test_service import Inventory,execute_request
        with tempfile.TemporaryDirectory() as d,patch.object(server,'Inventory',Inventory):
            service=server.Service(d,'unused');req=execute_request();payload=b'abc'
            req['inputs'][0]['sha256']=runtime.hashlib.sha256(payload).hexdigest()
            source=service.root/'originals'/req['inputs'][0]['sha256'][:2]/req['inputs'][0]['sha256']
            source.parent.mkdir(parents=True);source.write_bytes(payload)
            starts=[]
            with patch.object(threading.Thread,'start',lambda thread:starts.append(thread)):
                service.dispatch(req)
                row=service.records[req['attemptId']];cancel=service.cancellations[req['attemptId']]
                def analyze(_runner,_source):
                    if mode=='cancel-during-analysis':
                        cancel.set();raise protocol.Refusal('cancelled','Explicit cancellation during analysis')
                    if mode=='failed-before-late-cancel':raise protocol.Refusal('parser-failed','Actual parser failed before late cancellation')
                    return [],['Synthetic analyzer result; no media or GPU claim.']
                real_settled=service.execution_settled
                def settle(record):
                    # Exactly after execute has selected its outcome/error and
                    # entered finally, before manifest/status are constructed.
                    if mode!='cancel-during-analysis':cancel.set()
                    return real_settled(record)
                with patch.object(server,'analyze',analyze),patch.object(service,'execution_settled',settle):service.execute(row,cancel)
                expected='cancelled' if mode=='cancel-during-analysis' else 'failed' if mode=='failed-before-late-cancel' else 'succeeded'
                self.assertEqual(row['status'],expected)
                self.assertEqual(row['manifest']['completion'],'complete' if expected=='succeeded' else 'failed')
                state=service.state/(req['attemptId']+'.json');original=state.read_bytes();manifest_sha=protocol.digest(row['manifest'])
                status={k:req[k] for k in ('version','attemptId','leaseToken')};status['action']='status'
                for _ in range(2):
                    self.assertEqual(service.dispatch(req)['manifest'],row['manifest'])
                    self.assertEqual(service.dispatch(status)['status'],expected)
                    self.assertEqual(state.read_bytes(),original)
                self.assertEqual(len(starts),1,'Terminal execute replay must never start another process')
                restored=server.Service(d,'unused')
                self.assertEqual(restored.dispatch(req)['status'],expected)
                self.assertEqual(protocol.digest(restored.dispatch(status)['manifest']),manifest_sha)
                self.assertEqual(state.read_bytes(),original)
    def test_late_cancel_preserves_committed_success_and_idempotent_terminal_reads(self):self.execute_fixture('late-cancel')
    def test_actual_cancel_during_analysis_stays_cancelled_with_failed_manifest(self):self.execute_fixture('cancel-during-analysis')
    def test_late_cancel_does_not_overwrite_committed_parser_failure(self):self.execute_fixture('failed-before-late-cancel')

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--export-terminal':
        # Private testing adapter only. A TS test supplies its actual synthetic
        # spec+attempt; no relabeling after process execution and no HTTP calls.
        import base64
        request=json.loads(pathlib.Path(sys.argv[2]).read_text())
        mode=sys.argv[3] if len(sys.argv)>3 else 'exit-race'
        with tempfile.TemporaryDirectory() as d:
            f=RunnerFixture(d,mode,exit_code=0 if mode=='exit-race' else 7,request=request)
            try:
                try:code=f.run()
                except Exception as exc:
                    # Mirror Service.execute's outer error while retaining the
                    # already-recorded process terminal cause unchanged. Never
                    # manufacture a terminal witness for a fixture exception.
                    if not f.runner.commands or not f.runner.commands[-1]['terminal']['error']:raise
                    code=exc.code if isinstance(exc,protocol.Refusal) else 'analyzer-failed'
                print(json.dumps({'fixtureMapping':{'scopeAuthority':'synthetic files and manager observations; not an actual systemd/GPU qualification','sourceRoot':str(f.cgroups),'witnessRoot':'/sys/fs/cgroup','mappingApplied':'before write_cpu_allocation; no post-hoc identity or timestamp rewriting'},'scope':f.runner.gpu_scope,'commands':f.runner.commands,'errorCode':code,'outputs':[{'basename':p.name,'bytesBase64':base64.b64encode(p.read_bytes()).decode()} for p in f.runner.directory.iterdir()]},allow_nan=False))
            finally:f.close()
    else:unittest.main()
