"""Actual Runner adapter branches; no subprocess, namespace, service or GPU calls."""
import copy
import base64
import errno
import hashlib
import importlib.util
import inspect
import json
import os
import pathlib
import signal
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT=pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import spatial_candidate_driver as d
import spatial_gpu_runtime as gpu
import runtime
from protocol import Refusal, canonical

class Cancel:
 def __init__(self,env):self.env=env
 def is_set(self):return self.env.mode=='late-cancel' and self.env.step>=2 or self.env.mode=='cancel' and self.env.step>=1
 def wait(self,seconds):return False

class Child:
 def __init__(self,e,pid,role):self.e=e;self.pid=pid;self.role=role;self.returncode=None;self.usage=None;self.exit=None
 def poll(self):
  if self.e.ended:
   self.returncode=0;self.exit={'observedAt':101.,'rawWaitStatus':0,'returnCode':0,'exitCode':0,'signal':None}
  return self.returncode

class Env:
 def __init__(self,root,mode='happy'):
  self.mode=mode;self.step=0;self.ended=False;self.calls=[];self.clock=10.;self.observations=0;self.scope_count=0;self.session=None
  root=pathlib.Path(root);self.runner=types.SimpleNamespace(directory=root/'outputs',started=10.,request={'attemptId':'d01db070-8e58-422c-98a5-55e6c470d6c1','specSha256':'a'*64,'resources':{'gpu':True,'ramBytes':16*1024**3,'scratchBytes':256*1024**2,'threads':2,'timeoutSeconds':120}},commands=[],gpu_scope=None,cancel=Cancel(self))
  self.runner.directory.mkdir();(root/'gpu-probe-controls.json').write_text('{}')
  self.runner.checkpoint=lambda x:self.calls.append(('checkpoint',copy.deepcopy(x)))
  self.runner.scope_checkpoint=lambda x:self.calls.append(('scope-checkpoint',copy.deepcopy(x)))
  def settle():
   self.calls.append(('settle',None));self.runner.gpu_scope['phase']='settled';self.runner.gpu_scope['settlement']={'settled':True}
  self.runner.settle_gpu_scope=settle
  self.runner.command_record=lambda *a:{'executable':'fixed','returnCode':a[5]}
  self.identities={pid:{'pid':pid,'startTicks':pid*100,'bootId':'boot'} for pid in (1001,1002,1003)}
 def now(self):self.clock+=.1;return self.clock
 def identity(self,pid):return None if self.ended else self.identities.get(pid)
 def observe(self,scope,prior):
  self.observations+=1
  if self.mode in ('missing-live','missing-committed','missing-terminal') and self.observations>1:raise FileNotFoundError(errno.ENOENT,'scope gone')
  floor=1 if self.mode in ('low','late-low') and self.observations>1 else 100*1024**3
  return {'hostAvailableBytes':floor,'lastObservedAt':100.+self.observations}
 def session_factory(self,runner,spec,tool,controls,output):
  e=self
  class Session:
   def __init__(self):
    self.complete=False;self.deadline=130.;self.report={'purpose':'cuda-bootstrap/v1','pass':False};self.participant_processes={};self.processes={};self.e=e
   def tick(self,response):
    e.step+=1
    if e.step==1:
     self.processes={role:Child(e,pid,role) for role,pid in (('bootstrap',1001),('helper',1002))}
     self.participant_processes={role:e.identities[child.pid] for role,child in self.processes.items()}
     runner.gpu_scope={'phase':'scope-intent','process':e.identities[1001]}
     return {'kind':'scope-ready-for-owner'}
    if e.step==2:
     self.participant_processes['analyzer']=e.identities[1003]
     if e.mode in ('happy','late-cancel','late-low','missing-committed','missing-terminal'):
      self.report['validatedWaits']={'analyzerWait':{'rawWaitStatus':0,'returnCode':0}}
     return {'kind':'tick','phase':'wrapper-settlement'}
    self.complete=True;self.report['pass']=True;e.ended=True
    return None
   def scope_ready(self,scope):return {'properties':True},{'status':'resolved','appliedCpus':[2,3]}
   def cancel(self,error):
    e.calls.append(('cancel-session',getattr(error,'code',str(error))));e.ended=True;self.complete=True
   def retain(self):
    e.calls.append(('retain',None));outcome=d.evidence_classification(self.report['runtimeSucceeded'],{'completeScan':True,'complete':True},index={'complete':True});return {'pass':outcome['category']=='C','evidenceClassification':outcome}
   def close_sources(self):e.calls.append(('close-sources',None))
  self.session=Session();return self.session
 def create(self,scope,resources,additional_processes):
  self.scope_count+=1;self.calls.append(('create',copy.deepcopy(additional_processes)));scope.update(phase='active',controlGroup='/fixed',unit='fixed')
 def run(self):
  with patch.object(d,'CandidateSession',self.session_factory),patch.object(d.time,'monotonic',self.now),patch.object(d.time,'time',lambda:100.),patch.object(runtime,'process_identity',self.identity),patch.object(gpu,'create_scope',self.create),patch.object(gpu,'wait_scope',lambda scope,*a:scope),patch.object(gpu,'observe_resources',self.observe),patch.object(gpu,'stop_scope',lambda scope:self.calls.append(('stop-scope',None))):
   return d.run_candidate_command(self.runner,{}, {},[],pathlib.Path('/in'),[],pathlib.Path('/out'),pathlib.Path('/err'),[pathlib.Path('/proof')],4096,'spatial_gpu_probe')

class Tests(unittest.TestCase):
 def run_case(self,mode):
  tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);e=Env(tmp.name,mode);error=None
  try:e.run()
  except Refusal as exc:error=exc
  self.assertEqual(e.scope_count,1);self.assertEqual(len(e.runner.commands),1)
  return e,error,e.runner.commands[0]['terminal']
 def test_success_one_scope_contains_two_direct_children_and_analyzer_wait_is_separate(self):
  e,error,t=self.run_case('happy');self.assertIsNone(error);self.assertEqual(t['classification'],'process-succeeded');self.assertEqual(t['exit']['returnCode'],0)
  self.assertEqual(next(x[1] for x in e.calls if x[0]=='create'),[e.identities[1002]])
  self.assertEqual([x['role'] for x in t['scope']['participantProcesses']],['bootstrap','helper','analyzer'])
  self.assertEqual(e.session.report['validatedWaits']['analyzerWait'],{'rawWaitStatus':0,'returnCode':0})
 def test_committed_analyzer_not_rewritten_by_late_cancel_or_floor(self):
  for mode in ('late-cancel','late-low'):
   with self.subTest(mode=mode):
    e,error,t=self.run_case(mode);self.assertIsNone(error);self.assertEqual(t['classification'],'process-succeeded');self.assertIsNone(t['guardianIntervention'])
 def test_before_terminal_cancellation_and_measured_floor_refuse_with_positive_cause(self):
  for mode,code in (('cancel','cancelled'),('low','gpu-memory-refused')):
   with self.subTest(mode=mode):
    e,error,t=self.run_case(mode);self.assertEqual(error.code,code);self.assertEqual(t['guardianIntervention']['reason'],code);self.assertTrue(e.ended)
    if mode=='low':self.assertEqual(t['guardianIntervention']['evidence']['observedHostAvailableBytes'],1)
 def test_missing_sample_distinguishes_live_from_committed_wrapper(self):
  for mode,code in (('missing-live','gpu-accounting-unavailable'),('missing-committed','gpu-settlement-unresolved')):
   with self.subTest(mode=mode):
    e,error,t=self.run_case(mode);self.assertEqual(error.code,code);self.assertNotEqual(t['classification'],'resource-refused')
    if mode=='missing-committed':self.assertEqual(e.session.report['validatedWaits']['analyzerWait']['returnCode'],0);self.assertIsNone(t['guardianIntervention'])
 def test_removing_committed_wait_guard_reclassifies_success_and_is_detected(self):
  source=inspect.getsource(d.run_candidate_command)
  mutant=source.replace('if cancelled and not committed:', 'if cancelled:')
  self.assertNotEqual(source,mutant)
  space=dict(d.__dict__);exec(compile(mutant,'<deliberate-late-cancel-guard-removal>','exec'),space)
  # Use real module globals so the same fake platform patches reach the mutant.
  replacement=types.FunctionType(space['run_candidate_command'].__code__,d.__dict__)
  with patch.object(d,'run_candidate_command',replacement):
   e,error,t=self.run_case('late-cancel')
  self.assertEqual(error.code,'cancelled');self.assertEqual(t['classification'],'cancelled')
  self.assertEqual(e.session.report['validatedWaits']['analyzerWait']['returnCode'],0)
 def test_direct_child_kill_never_calls_popen_reaping_method(self):
  proc=types.SimpleNamespace(pid=123,args=['fixed'],kill=lambda:(_ for _ in ()).throw(AssertionError('Popen.kill can reap')))
  child=d.DirectChild(proc,'bootstrap')
  with patch.object(d.os,'kill') as kill:child.kill();kill.assert_called_once_with(123,signal.SIGKILL)
  child.returncode=0
  with patch.object(d.os,'kill') as kill:child.kill();kill.assert_not_called()

class RetentionTests(unittest.TestCase):
 def test_diagnostic_projection_preserves_unsafe_ns_exactly_without_relaxing_global_codec(self):
  value={'identity':{'mtimeNs':1790905246351126076,'ctimeNs':1790905246351126077},'count':4,'bool':True,'rows':[{'safe':9007199254740991}]}
  with self.assertRaises(Refusal):canonical(value)
  projected=d.diagnostic_projection(value)
  self.assertEqual(projected['identity']['mtimeNs'],'1790905246351126076')
  self.assertEqual(int(projected['identity']['ctimeNs']),value['identity']['ctimeNs'])
  self.assertEqual(json.loads(canonical(projected)),projected)
  self.assertIs(type(projected['count']),int);self.assertIs(projected['bool'],True)
 def test_retention_runs_real_copy_hash_close_and_counts_duplicates(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp)/'runtime';root.mkdir();work=root/'attempt';work.mkdir();out=pathlib.Path(tmp)/'out';out.mkdir()
   source=b'bounded stdout\n';(work/'bootstrap.stdout').write_bytes(source)
   def allocate(name):
    target=out/name
    with target.open('xb'):pass
    return target
   runner=types.SimpleNamespace(directory=out,request={'resources':{'scratchBytes':100000}},allocate=allocate,output_roles={})
   session=d.CandidateSession.__new__(d.CandidateSession);session.root=root;session.label='attempt';session.runner=runner
   session.report={'purpose':'cuda-bootstrap/v1','pass':False,'sourceBundle':{'sha256':'a'*64},'identity':{'mtimeNs':1790905246351126076}}
   summary=session.retain();saved=(out/'candidate-runtime.json').read_bytes();body=json.loads(saved)
   self.assertFalse(summary['pass']);self.assertEqual(hashlib.sha256(saved).hexdigest(),summary['reportSha256'])
   self.assertEqual(body['identity']['mtimeNs'],'1790905246351126076');self.assertEqual((out/'candidate-bootstrap.stdout').read_bytes(),source)
   self.assertEqual(body['retainedOutputs'][0]['sha256'],hashlib.sha256(source).hexdigest())
   self.assertGreaterEqual(session.report['scratchObserved']['ordinaryBytes'],len(saved)+len(source))
 def test_combined_budget_includes_new_retained_copy(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp)/'runtime';root.mkdir();work=root/'attempt';work.mkdir();out=pathlib.Path(tmp)/'out';out.mkdir();(work/'bootstrap.stdout').write_bytes(b'x'*64)
   def allocate(name):
    path=out/name;path.write_bytes(b'');return path
   session=d.CandidateSession.__new__(d.CandidateSession);session.root=root;session.label='attempt';session.runner=types.SimpleNamespace(directory=out,request={'resources':{'scratchBytes':100}},allocate=allocate,output_roles={});session.report={'purpose':'cuda-bootstrap/v1','pass':True,'sourceBundle':{'sha256':'a'*64}}
   summary=session.retain();self.assertEqual(summary['evidenceClassification']['category'],'E');self.assertIn('scratch budget',summary['evidenceClassification']['archiveError']['message'])
   self.assertFalse((out/'candidate-runtime.json').exists())
 def test_scope_settlement_checks_each_original_process_and_device_pid(self):
  boot={'pid':501,'startTicks':3,'bootId':'b'};analyzer={'pid':502,'startTicks':4,'bootId':'b'}
  record={'unit':'scope','process':boot,'participantProcesses':[{'role':'bootstrap','process':boot},{'role':'analyzer','process':analyzer}]}
  props={'LoadState':'not-found','ActiveState':'inactive','ControlGroup':'','InvocationID':''}
  for live,cuda,expected in ((True,'',False),(False,'502',False),(False,'',True)):
   observation={}
   with patch.object(gpu,'manager_properties',return_value=props):result=gpu.scope_settled(record,lambda pid:analyzer if live and pid==502 else None,call=lambda args:cuda,observation=observation)
   self.assertEqual(result,expected);self.assertEqual([r['role'] for r in observation['participantIdentities']],['bootstrap','analyzer'])
   self.assertEqual(observation['participantIdentities'][1]['expectedProcess'],analyzer)
 def test_actual_trace_projection_binds_bytes_and_authoritative_tid(self):
  name=b'cuda-uvmfd--1-3\0';printed='cuda-uvmfd--1-3\\0';raw=(f'500 1790900000.1 socket(AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0) = 15 <0.001>\n500 1790900000.2 bind(15, {{sa_family=AF_UNIX, sun_path=@"{printed}"}}, {3+len(name)}) = 0 <0.001>\n500 1790900000.3 listen(15, 128) = 0 <0.001>\n').encode()
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);target=root/'trace';target.write_bytes(raw);row={'source':'connect-syscalls.strace','basename':'trace','sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
   session=d.CandidateSession.__new__(d.CandidateSession);session.runner=types.SimpleNamespace(directory=root)
   session.report={'pass':True,'analyzerIdentity':{'hostPid':500},'lateTrace':{'argv':['strace','-f','trace='+','.join(d.REQUIRED_SYSCALLS)],'logs':{'connect-syscalls.strace':{'sha256':row['sha256'],'byteLength':len(raw)}}},'brokerSession':{'broker':{'events':[]}}}
   session.reconcile_cuda_trace([row]);self.assertTrue(session.report['cudaTrace']['complete']);self.assertEqual(session.report['cudaTrace']['authoritativeThreadHostPids'],[500])
   bad=copy.deepcopy(row);bad['sha256']='b'*64
   with self.assertRaisesRegex(Refusal,'settled tracer bytes differ'):session.reconcile_cuda_trace([bad])
   session.report['lateTrace']['argv']=['strace','-f','trace=socket,bind,listen']
   with self.assertRaisesRegex(Refusal,'selection differs'):session.reconcile_cuda_trace([row])

def export_report():
 value=json.loads(sys.stdin.buffer.read(8*1024*1024))
 if set(value) not in ({'report','traceUtf8','probe'},{'report','traceUtf8','probe','extraOutputs'}):raise ValueError('closed exporter request required')
 with tempfile.TemporaryDirectory(prefix='candidate-report-bridge-') as tmp:
  root=pathlib.Path(tmp)/'runtime';root.mkdir(mode=0o700);work=root/'attempt';work.mkdir(mode=0o700);out=pathlib.Path(tmp)/'outputs';out.mkdir(mode=0o700)
  fd=os.open(work/'connect-syscalls.strace',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
  try:os.write(fd,value['traceUtf8'].encode())
  finally:os.close(fd)
  def allocate(name):
   target=out/name;fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600);os.close(fd);return target
  runner=types.SimpleNamespace(directory=out,request={'resources':{'scratchBytes':256*1024*1024}},allocate=allocate,output_roles={})
  session=d.CandidateSession.__new__(d.CandidateSession);session.root=root;session.label='attempt';session.runner=runner;session.report=value['report'];session.output=out/'gpu-probe.json'
  if session.report['purpose'] in ('gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1'):
   # Explicit modeled capsule for this exporter. The worker independently joins
   # these retained proof bytes to its manifest's capsule-bound identity.
   p=value['probe'];b=p['bootstrap'] if p['purpose'] in ('spatial-d1-oracle/v1','spatial-d1b-oracle/v1','spatial-d1c-gate/v1') else p
   session.tool={'probePurpose':p['purpose'],'gsplatIdentity':b['gsplatIdentity'],'prebuiltExtension':{'sha256':b['gsplatIdentity']['prebuiltExtensionSha256']},'referenceProbe':{'sha256':b['oracle']['referenceProbeSha256']},'torchVersion':b['runtime']['torch'],'cudaVersion':b['runtime']['cuda'],'runtimeEntropy':b['entropy']['dependency']}
   if p['purpose']=='spatial-d1-oracle/v1':session.tool['d1']=copy.deepcopy(p['d1']['descriptor'])
   if p['purpose']=='spatial-d1b-oracle/v1':
    session.tool['d1b']=copy.deepcopy(p['d1b']['descriptor'])
    session.tool['prebuiltExtension']['path']='/private-production/csrc.so'

   if p['purpose']=='spatial-d1c-gate/v1':
    session.tool['d1c']=copy.deepcopy(p['d1c']['descriptor'])
    session.tool['d1cScope']=copy.deepcopy(p['d1c']['scope'])
    session.tool['d1cSelection']=copy.deepcopy(p['d1c']['selection'])
    desc=session.tool['d1c'];session.tool['readFiles']=[desc[k] for k in ('oracle','bootstrap','criteria','buildManifest','catalog','scope','diagnosticExtension')]+desc['inputs']+desc['trainingCapsules']
    session.tool['prebuiltExtension']['path']='/private-production/csrc.so'

  extras=value.get('extraOutputs',[])
  extra_names={'spatial-d1-oracle/v1':['d1-oracle.json','d1-tensors.npz'],'spatial-d1b-oracle/v1':['d1b-oracle.json','d1b-tensors.npz'],'spatial-d1c-gate/v1':['d1c-gate.json','d1c-gate-0.npz','d1c-gate-1.npz']}
  if extras and [r['basename'] for r in extras]!=extra_names.get(session.report['purpose']):raise ValueError('modeled diagnostic outputs differ')
  for row in extras:
   if set(row)!={'basename','base64'}:raise ValueError('closed modeled D1 output required')
   allocate(row['basename']).write_bytes(base64.b64decode(row['base64'],validate=True))

  fd=os.open(session.output,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
  try:os.write(fd,canonical(value['probe']).encode())
  finally:os.close(fd)
  if session.report['purpose']=='spatial-d1c-gate/v1':
   # Model capsule JSON reads only; retain/validate/index serialization remains real.
   with patch('spatial_d1c_probe.read_scope',return_value=value['probe']['d1c']['scope']),patch('spatial_d1c_probe.selection',return_value=value['probe']['d1c']['selection']):summary=session.retain()
  else:summary=session.retain()
  print(json.dumps({'scope':'actual Python serializer/retainer with modeled report; no native execution','summary':summary,'outputs':[{'basename':p.name,'base64':base64.b64encode(p.read_bytes()).decode()} for p in sorted(out.iterdir())]}))

if __name__=='__main__':
 if sys.argv[1:]==['--export-report']:export_report()
 else:unittest.main(verbosity=2)
