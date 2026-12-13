"""Actual Runner finally + retention/parser/index; modeled execution only."""
import copy,errno,hashlib,io,json,pathlib,sys,tempfile,types,unittest
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_candidate_driver as d
from protocol import Refusal
from test_spatial_candidate_driver import Env
from test_spatial_candidate_evidence import fixture,gsplat_fixture
ACTUAL_SESSION=d.CandidateSession


def trace_bytes():
 name=r'cuda-uvmfd--1-3\0';size=3+len(b'cuda-uvmfd--1-3\0')
 return (f'1003 123.1 socket(AF_UNIX, SOCK_SEQPACKET|SOCK_CLOEXEC, 0) = 15 <0.001>\n1003 123.2 bind(15, {{sa_family=AF_UNIX, sun_path=@"{name}"}}, {size}) = 0 <0.001>\n1003 123.3 listen(15, 128) = 0 <0.001>\n').encode()

class PipelineEnv(Env):
 def __init__(self,root,scenario,purpose='cuda-bootstrap/v1'):
  super().__init__(root,'happy');self.scenario=scenario;self.purpose=purpose;self.base=pathlib.Path(root)
  self.runner.output_roles={}
  def allocate(name):
   if scenario=='archive' and name=='candidate-runtime.json':raise OSError(errno.ENOSPC,'modeled archive write failure')
   p=self.runner.directory/name
   with p.open('xb'):pass
   return p
  self.runner.allocate=allocate
  old=self.runner.settle_gpu_scope
  def settle():old();self.runner.gpu_scope['settlement']={'checkedAt':124,'processAbsent':True,'cgroupEmpty':True,'deviceContextAbsent':True}
  self.runner.settle_gpu_scope=settle
 def session_factory(self,*args):
  session=super().session_factory(*args)
  session.tool={'probePurpose':self.purpose}
  session.root=self.base/'private';session.root.mkdir();work=session.root/'attempt';work.mkdir();session.label='attempt';session.runner=self.runner
  raw=trace_bytes();(work/'connect-syscalls.strace').write_bytes(raw)
  probe=(gsplat_fixture() if self.purpose=='gsplat-bootstrap/v1' else fixture())[0];session.report.update(purpose=self.purpose,qualification={'gsplatExecution':False,'spatialTraining':False,'heldOutEvaluation':False} if self.purpose=='gsplat-bootstrap/v1' else {'gsplat':False,'spatialTraining':False,'heldOutEvaluation':False});session.output=self.runner.directory/'gpu-probe.json';session.output.write_text(json.dumps(probe))
  row={'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
  session.report.update(sourceBundle={'sha256':'a'*64},analyzerIdentity={'hostPid':1003,'namespaces':fixture()[2]['namespaces']},lateTrace={'targetPid':1003,'tracerPid':1010,'returnCode':0,'tracerReaped':True,'logsSealed':True,'retainedCleanupAuthority':False,'argv':['strace','-f','trace='+','.join(d.REQUIRED_SYSCALLS)],'logs':{'connect-syscalls.strace':row}},brokerSession={'broker':{'events':[]},'finalFilterWitnesses':{'complete':True}})
  for name in ('check_storage','_retain_outputs','_save_evidence','_probe_evidence','evidence_summary','retain','reconcile_cuda_trace'):
   setattr(session,name,types.MethodType(getattr(ACTUAL_SESSION,name),session))
  session._write=ACTUAL_SESSION._write;session._stable_file=ACTUAL_SESSION._stable_file
  old_tick=session.tick
  def tick(response):
   result=old_tick(response)
   if self.step>=2:
    wait={'rawWaitStatus':0,'returnCode':0,'at':123};session.report['analyzerWait']=wait
    if self.scenario=='runtime':
     session.report['analyzerWait']={'rawWaitStatus':1792,'returnCode':7,'at':123}
     session.report['validatedWaits']={'analyzerWait':copy.deepcopy(session.report['analyzerWait'])}
     if session.complete:session.report['pass']=False
   return result
  session.tick=tick
  return session

class Tests(unittest.TestCase):
 def run_scenario(self,scenario,purpose='cuda-bootstrap/v1'):
  temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);env=PipelineEnv(temp.name,scenario,purpose);error=None
  parser=d.reconcile_trace_stream
  def parse(stream,*a,**kw):
   if scenario=='parser':raise ValueError('deliberate parser failure after runtime success')
   if scenario=='short':
    class Short:
     def __init__(self):self.first=True
     def read(self,n):
      if self.first:self.first=False;return stream.read(min(20,n))
      raise OSError(errno.EIO,'modeled interrupted scan')
    return parser(Short(),*a,**kw)
   return parser(stream,*a,**kw)
  def validate(probe,tool):
   self.assertEqual(tool['probePurpose'],'gsplat-bootstrap/v1')
   if scenario=='oracle':raise ValueError('modeled invalid numerical oracle')
  with patch.object(d,'reconcile_trace_stream',parse),patch('spatial_gsplat_probe.validate',validate):
   try:env.run()
   except Refusal as exc:error=exc
  return env,error,env.runner.commands[0]['terminal']
 def test_five_outcomes_at_actual_driver_boundary_preserve_execution_truth(self):
  expected={'runtime':('A','candidate-runtime-refused'),'short':('B','TRACE_SCAN_INCOMPLETE'),'valid':('C',None),'parser':('D','TRACE_PARSER_FAILED'),'archive':('E','EVIDENCE_ARCHIVE_FAILED')}
  for scenario,(category,code) in expected.items():
   with self.subTest(scenario=scenario):
    env,error,terminal=self.run_scenario(scenario);summary=env.runner.candidate_runtime
    self.assertEqual(summary['evidenceClassification']['category'],category,summary)
    self.assertEqual(error.code if error else None,code)
    self.assertEqual(summary['pass'],category=='C')
    if scenario=='runtime':self.assertEqual(env.session.report['analyzerWait']['returnCode'],7);self.assertNotEqual(terminal['classification'],'process-succeeded')
    else:
     self.assertEqual(terminal['classification'],'process-succeeded');self.assertIsNone(terminal['error']);self.assertIsNone(terminal['guardianIntervention'])
     self.assertEqual(env.session.report['analyzerWait']['rawWaitStatus'],0);self.assertEqual(terminal['exit']['returnCode'],0)
    if category=='C':
     report=json.loads((env.runner.directory/'candidate-runtime.json').read_text());index=report['qualificationEventIndex']
     self.assertTrue(index['complete']);self.assertEqual(len(index['requiredEvents']),12)
     self.assertEqual(report['guardianFinalClassification']['classification'],'process-succeeded')
    if category=='E':self.assertIsNone(summary['reportSha256'])
 def test_gsplat_actual_retention_and_terminal_branch_separates_tiny_execution_from_evidence(self):
  for scenario,category in [('valid','C'),('short','B'),('parser','D'),('archive','E'),('runtime','A'),('oracle','D')]:
   with self.subTest(scenario=scenario):
    env,error,terminal=self.run_scenario(scenario,'gsplat-bootstrap/v1')
    summary=env.runner.candidate_runtime
    self.assertEqual(summary['purpose'],'gsplat-bootstrap/v1')
    self.assertEqual(summary['evidenceClassification']['category'],category)
    self.assertEqual(env.session.report['qualification']['gsplatExecution'],scenario!='oracle')
    self.assertFalse(env.session.report['qualification']['spatialTraining'])
    self.assertFalse(env.session.report['qualification']['heldOutEvaluation'])
    if category=='C':
     index=env.session.report['qualificationEventIndex'];self.assertEqual(len(index['requiredEvents']),16)
     self.assertTrue(index['complete']);self.assertEqual(index['schema'],'forensic-gsplat-qualification-index/v2')
    if scenario!='runtime':self.assertEqual(terminal['classification'],'process-succeeded');self.assertIsNone(terminal['error'])
 def test_raw_trace_is_never_read_with_path_read_bytes(self):
  with patch.object(pathlib.Path,'read_bytes',side_effect=AssertionError('unbounded trace read forbidden')):
   env,error,terminal=self.run_scenario('valid')
  self.assertIsNone(error);self.assertTrue(env.runner.candidate_runtime['pass'])
 def test_restoring_old_terminal_coupling_is_caught(self):
  import inspect
  source=inspect.getsource(d.run_candidate_command)
  needle="'classification':classification,'error':runtime_error"
  mutated=source.replace(needle,"'classification':('unknown-execution-failure' if failure else classification),'error':runtime_error")
  self.assertNotEqual(source,mutated);namespace=dict(d.__dict__);exec(compile(mutated,'<old-evidence-runtime-coupling>','exec'),namespace)
  replacement=types.FunctionType(namespace['run_candidate_command'].__code__,d.__dict__)
  with patch.object(d,'run_candidate_command',replacement):env,error,terminal=self.run_scenario('short')
  self.assertEqual(error.code,'TRACE_SCAN_INCOMPLETE');self.assertNotEqual(terminal['classification'],'process-succeeded')

if __name__=='__main__':unittest.main(verbosity=2)
