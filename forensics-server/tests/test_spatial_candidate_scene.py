"""Scene grants and actual evidence retention; all process/GPU APIs are mocked."""
import base64
import copy
import hashlib
import inspect
import json
import os
import pathlib
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import runtime
import spatial_candidate_driver as d
import spatial_candidate_scene as s
import spatial_gpu_runtime as gpu
from protocol import Refusal, canonical, GPU_PROFILE, resources
from test_spatial_candidate_driver import Env
from test_spatial_candidate_evidence import fixture
from test_spatial_candidate_evidence_pipeline import trace_bytes, ACTUAL_SESSION


class SceneFiles:
 def __init__(self,root,runner,action='gaussian-train'):
  self.root=pathlib.Path(root);self.runner=runner;self.action=action
  self.script=self.root/'spatial_gpu_child.py';self.script.write_text('# Scientific child is never executed by this fixture.\n')
  image=self.root/'train.png';image.write_bytes(b'train-only-image')
  tensor=self.root/'state.npz';tensor.write_bytes(b'frozen-tensors')
  anchor=self.root/'anchor.json'
  if action=='gaussian-train':
   anchor.write_text(json.dumps({'frames':[{'displaySha256':s.file_record(image,1024)['sha256']}]}));inputs=[anchor,image]
   params={'trainingSha256':s.file_record(anchor,4096)['sha256'],'datasetSha256':'b'*64,'policy':{'version':'gaussian-train-policy/v1','seed':42,'iterations':1,'checkpointEvery':1,'initialGaussians':16,'maxGaussians':16,'learningRate':.001,'shDegree':0,'densification':'disabled-v1'}}
  else:
   anchor.write_text(json.dumps({'tensors':{'sha256':s.file_record(tensor,1024)['sha256']}}));inputs=[anchor,tensor]
   frame='00000000-0000-4000-8000-000000000001:0';camera={'model':'PINHOLE','params':[32,32,16,16],'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[0,0,0],'center':[0,0,0]}
   params={'stateSha256':s.file_record(anchor,4096)['sha256'],'datasetSha256':'b'*64,'policy':{'version':'spatial-render-policy/v1','mode':'held-out','frameIds':[frame],'camera':None,'background':[0,0,0]},'views':[{'frameId':frame,'width':32,'height':32,'camera':camera,'split':'held-out'}]}
  runner.request.update(analyzer={'id':action,'version':'1'},parameters=params,inputs=[],resources=resources(action))
  records=sorted((s.file_record(p,4096) for p in inputs),key=lambda r:r['sha256'])
  runner.request['inputs']=[{'sha256':r['sha256'],'byteLength':r['byteLength'],'evidenceId':f'00000000-0000-4000-8000-{i+1:012d}','artifactId':f'00000000-0000-4000-8000-{i+11:012d}','ordinal':i,'storage':'derived','role':'spatial-train-image' if r['path'].endswith('.png') else 'spatial-training' if action=='gaussian-train' else 'spatial-gaussian-tensors' if r['path'].endswith('.npz') else 'spatial-gaussian-state'} for i,r in enumerate(records)]
  self.request=runner.directory/'spatial-request.json';self.request.write_text(canonical({'action':action,'parameters':params,'gpuBudgetBytes':GPU_PROFILE['deviceMemoryBudgetBytes']}))
  self.write=[]
  for name in s.scientific_outputs(action,params):
   path=runner.directory/name;path.touch();self.write.append(path)
  self.tool={'probePurpose':'gsplat-bootstrap/v1','executable':{'path':'/pinned/python'},'script':s.file_record(self.script,4096),
             'gsplatIdentity':{'schema':'forensic-gsplat-identity/v1','version':'1.6.0','sourceCommit':'512d366b67073d77ca099ede742683c165dfc23b','wheelSha256':'e'*64,'installedManifestSha256':'f'*64,'prebuiltExtensionSha256':'d'*64},'prebuiltExtension':{'sha256':'d'*64},'torchVersion':'2.11.0+cu130','cudaVersion':'13.0'}
  self.additional=[r['path'] for r in records]
  self.argv=['/pinned/python','-I','-B',str(self.script),str(self.request),str(runner.directory)]
  for row in records:self.argv.extend([row['sha256'],row['path']])
  self.spec={'cpuSeconds':120,'fileBytes':32*1024**2,'threads':2,'gpuProfile':copy.deepcopy(GPU_PROFILE),
             'readFiles':[str(self.script),str(self.request),*self.additional], 'writeFiles':list(map(str,self.write)), 'argv':self.argv}
 def build(self):
  telemetry=self.runner.directory/'spatial-observations.jsonl';telemetry.touch()
  return s.build_workload(self.runner,self.spec,self.tool,self.argv,self.request,self.additional,self.write,telemetry)
 def complete(self,workload):
  iteration={'iteration':1,'loss':0.0125,'gaussianCount':16,'gradientNorm':0.2,'elapsedSeconds':0.02}
  checkpoint={'iteration':1,'stateSha256':'1'*64,'optimizerSha256':'2'*64}
  for path in self.write:path.write_bytes(b'scientific-output-'+path.name.encode())
  if self.action=='gaussian-train':(self.runner.directory/'training-history.json').write_text(json.dumps({'iterations':[iteration],'checkpoints':[checkpoint]}))
  outputs=[{k:v for k,v in dict(s.file_record(p,32*1024**2),basename=p.name).items() if k!='path'} for p in self.write]
  common={'schema':'forensic-spatial-observation/v1','action':self.action,'requestSha256':workload['request']['sha256']}
  rows=[dict(common,kind='started',elapsedSeconds=0)]
  if self.action=='gaussian-train':
   rows.append(dict(common,kind='iteration',elapsedSeconds=.1,iteration=iteration,torchAllocatedBytes=10,torchReservedBytes=20,torchPeakAllocatedBytes=15,torchPeakReservedBytes=25))
   rows.append(dict(common,kind='checkpoint',elapsedSeconds=.2,checkpoint=checkpoint))
  rows.append(dict(common,kind='completed',elapsedSeconds=.3,outputs=outputs,finiteOutputs=True))
  pathlib.Path(workload['telemetry']['path']).write_text(''.join(json.dumps(r,separators=(',',':'))+'\n' for r in rows))
  proof={'schema':s.PROOF_SCHEMA,'stage':'analyzer-spatial-result','purpose':s.PURPOSE,'actualPurpose':s.PURPOSE,
         'action':self.action,'requestSha256':workload['request']['sha256'],'pass':True,'broaderQualification':False,
         'runtime':{'name':'gsplat','version':'1.6.0','sourceCommit':'512d366b67073d77ca099ede742683c165dfc23b','sourceArchiveSha256':'fdb8a86753104479e41fbcc8eba8085fbf079eb8ba720a017fb0e16b5b987dea','implementationSha256':'d'*64,'torchVersion':'2.11.0+cu130','torchCudaVersion':'13.0','gpuName':'NVIDIA GB10','gpuCapability':[12,1],'pythonVersion':'3.12.3'},
         'cuda':{'synchronized':True},'outputs':outputs,'telemetry':{'basename':'spatial-observations.jsonl','records':len(rows),'iterations':1 if self.action=='gaussian-train' else 0,'checkpoints':1 if self.action=='gaussian-train' else 0,'complete':True}}
  return proof,rows


class SceneEnv(Env):
 def __init__(self,root,mode='happy',action='gaussian-train',scenario='valid'):
  super().__init__(root,mode);self.base=pathlib.Path(root);self.scenario=scenario;self.files=SceneFiles(root,self.runner,action)
  self.runner.output_roles={};self.runner.inventory=types.SimpleNamespace(implementation='i'*64,gpu=types.SimpleNamespace(scene_admitted=lambda *a:True))
  def allocate(name):
   if scenario=='archive' and name=='candidate-runtime.json':raise OSError('modeled archive failure')
   target=self.runner.directory/name;target.touch(exist_ok=False);return target
  self.runner.allocate=allocate
  old=self.runner.settle_gpu_scope
  def settle():old();self.runner.gpu_scope['settlement']={'checkedAt':124,'processAbsent':True,'cgroupEmpty':True,'deviceContextAbsent':True}
  self.runner.settle_gpu_scope=settle
 def observe(self,scope,prior):
  return {**super().observe(scope,prior),'memoryCurrentBytes':1024*1024,'kernelMemoryPeakBytes':2*1024*1024,
          'pidsCurrent':3,'kernelPidsPeak':4}
 def session_factory(self,runner,spec,tool,controls,output,workload=None):
  self.assert_workload=copy.deepcopy(workload)
  session=super().session_factory(runner,spec,tool,controls,output)
  session.runner=runner;session.spec=spec;session.tool=tool;session.workload=workload;session.resource_journal=None;session.resource_records=0
  session.root=self.base/'private';session.root.mkdir();session.label='attempt';work=session.root/session.label;work.mkdir()
  raw=trace_bytes();(work/'connect-syscalls.strace').write_bytes(raw)
  row={'sha256':hashlib.sha256(raw).hexdigest(),'byteLength':len(raw)}
  session.report.update(schema=d.SCHEMA,purpose=s.PURPOSE,qualification={'workloadExecution':False,'scientificQualification':False},
   workload=workload,workloadInputs=copy.deepcopy(runner.request['inputs']),workloadSpecSha256=runner.request['specSha256'],sourceBundle={'sha256':'a'*64},
   analyzerIdentity={'hostPid':1003,'namespaces':fixture()[2]['namespaces']},lateTrace={'targetPid':1003,'tracerPid':1010,'returnCode':0,'tracerReaped':True,'logsSealed':True,'retainedCleanupAuthority':False,'argv':['strace','-f','trace='+','.join(d.REQUIRED_SYSCALLS)],'logs':{'connect-syscalls.strace':row}},brokerSession={'broker':{'events':[]},'finalFilterWitnesses':{'complete':True}})
  for name in ('check_storage','observe_resources','_retain_outputs','_save_evidence','_scene_evidence','evidence_summary','retain','reconcile_cuda_trace'):
   setattr(session,name,types.MethodType(getattr(ACTUAL_SESSION,name),session))
  session._write=ACTUAL_SESSION._write;session._stable_file=ACTUAL_SESSION._stable_file
  old=session.tick
  def tick(response):
   result=old(response)
   if self.step==2:
    proof,_=self.files.complete(workload);session.report['analyzerWait']={'rawWaitStatus':0,'returnCode':0,'at':123};session.report['analyzerStdoutRecords']=[proof]
    if self.scenario=='tampered-output':self.files.write[0].write_bytes(b'tampered after scientific proof')
    if self.scenario=='scientific-failure':
     proof['pass']=False;proof['failure']={'phase':'spatial-workload','type':'ValueError','message':'modeled non-finite checkpoint refusal'}
     session.report['analyzerWait']={'rawWaitStatus':256,'returnCode':1,'at':123};session.report['validatedWaits']['analyzerWait']=copy.deepcopy(session.report['analyzerWait'])
   if session.complete and self.scenario=='scientific-failure':session.report['pass']=False
   return result
  session.tick=tick;return session
 def run(self):
  f=self.files
  parser=d.reconcile_trace_stream
  def parse(stream,*a,**kw):
   if self.scenario!='short':return parser(stream,*a,**kw)
   class Interrupted:
    first=True
    def read(self,n):
     if self.first:self.first=False;return stream.read(min(20,n))
     raise OSError('modeled interrupted trace scan')
   return parser(Interrupted(),*a,**kw)
  with patch.object(d,'reconcile_trace_stream',parse),patch.object(d,'CandidateSession',self.session_factory),patch.object(d.time,'monotonic',self.now),patch.object(d.time,'time',lambda:100.),patch.object(runtime,'process_identity',self.identity),patch.object(gpu,'create_scope',self.create),patch.object(gpu,'wait_scope',lambda scope,*a:scope),patch.object(gpu,'observe_resources',self.observe),patch.object(gpu,'stop_scope',lambda scope:self.calls.append(('stop-scope',None))):
   return d.run_candidate_command(self.runner,f.spec,f.tool,f.argv,f.request,f.additional,self.runner.directory/'out',self.runner.directory/'err',f.write,f.spec['fileBytes'],'spatial_gpu')


class Tests(unittest.TestCase):
 def fixture(self,action='gaussian-train'):
  tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);env=Env(tmp.name);return SceneFiles(tmp.name,env.runner,action)
 def test_exact_output_read_additions_and_write_only_telemetry_for_both_actions(self):
  for action in s.ACTIONS:
   f=self.fixture(action);before=set(f.spec['readFiles']);w=f.build()
   self.assertEqual(set(f.spec['readFiles'])-before,set(map(str,f.write)))
   self.assertNotIn(w['telemetry']['path'],f.spec['readFiles']);self.assertEqual(f.spec['writeFiles'],[*map(str,f.write),w['telemetry']['path']])
   self.assertEqual(s.generated_grants(w,f.spec)['readFileAdditions'],sorted(map(str,f.write)))
 def add_heldout(self,f):
  extra=f.root/'held-out.png';extra.write_bytes(b'held-out-pixels');r=s.file_record(extra,4096)
  f.runner.request['inputs'].append({'sha256':r['sha256'],'byteLength':r['byteLength']});f.additional.append(str(extra))
  pairs=sorted([*zip(f.argv[6::2],f.argv[7::2]),(r['sha256'],str(extra))]);f.argv[6:]=[v for pair in pairs for v in pair]
 def test_actual_input_guard_rejects_heldout_and_guard_removal_is_causal(self):
  f=self.fixture();self.add_heldout(f)
  with self.assertRaisesRegex(Refusal,'computational input boundary'):f.build()
  source=inspect.getsource(s.build_workload);needle="require(set(by_sha)==required,'Train-only or state-only computational input boundary changed')"
  self.assertIn(needle,source);space=dict(s.__dict__);exec(compile(source.replace(needle,'pass'),'<removed-computational-grant-guard>','exec'),space)
  f=self.fixture();self.add_heldout(f)
  with patch.object(s,'build_workload',space['build_workload']):w=f.build()
  self.assertTrue(any(r['path'].endswith('held-out.png') for r in w['inputs']))
 def test_stale_input_nonempty_output_and_wrong_argv_are_refused(self):
  for bad in ('input','output','argv','telemetry-read'):
   f=self.fixture()
   if bad=='input':pathlib.Path(f.additional[0]).write_bytes(b'changed')
   elif bad=='output':f.write[0].write_bytes(b'prior output')
   elif bad=='argv':f.argv[2]='-S'
   else:f.spec['readFiles'].append(str(f.runner.directory/'spatial-observations.jsonl'))
   with self.subTest(bad=bad),self.assertRaises(Refusal):f.build()
 def test_external_limits_require_original_spec_and_exact_kernel_readback(self):
  f=self.fixture();expected=s.expected_limits(f.spec);names={'0':'Max cpu time','1':'Max file size','4':'Max core file size','7':'Max open files','9':'Max address space'}
  raw='\n'.join(f'{name} {expected[key][0]} {expected[key][1]} bytes' for key,name in names.items())
  self.assertEqual(s.verify_limits(f.spec,123,expected,read_text=lambda _:raw)['values'],expected)
  with self.assertRaises(Refusal):s.verify_limits(f.spec,123,{**expected,'0':[121,121]},read_text=lambda _:raw)
  with self.assertRaises(Refusal):s.verify_limits(f.spec,123,expected,read_text=lambda _:raw.replace('Max file size 33554432','Max file size 33554433'))
 def test_observations_join_actual_history_and_output_bytes(self):
  for action in s.ACTIONS:
   f=self.fixture(action);w=f.build();p,rows=f.complete(w)
   self.assertEqual(s.validate_result(p,w,f.runner.directory,f.spec['fileBytes'])['basename'],'spatial-observations.jsonl')
   f.write[0].write_bytes(b'changed')
   with self.assertRaisesRegex(Refusal,'output identities'):s.validate_result(p,w,f.runner.directory,f.spec['fileBytes'])
 def test_missing_history_and_allocator_observation_are_rejected(self):
  for bad in ('history','allocator'):
   f=self.fixture();w=f.build();p,rows=f.complete(w)
   if bad=='history':rows[1]['iteration']['loss']=100
   else:rows[1]['torchAllocatedBytes']=None
   pathlib.Path(w['telemetry']['path']).write_text(''.join(json.dumps(r)+'\n' for r in rows))
   with self.subTest(bad=bad),self.assertRaises(Refusal):s.validate_result(p,w,f.runner.directory,f.spec['fileBytes'])
 def test_actual_dispatch_retainer_trace_index_and_failure_keep_runtime_truth(self):
  for mode,scenario,category in [('happy','valid','C'),('late-cancel','valid','C'),('happy','short','B'),('happy','tampered-output','D'),('happy','archive','E'),('cancel','valid','A')]:
   with self.subTest(mode=mode,scenario=scenario),tempfile.TemporaryDirectory() as root:
    env=SceneEnv(root,mode,scenario=scenario);error=None
    try:env.run()
    except Refusal as exc:error=exc
    self.assertEqual(env.scope_count,1);summary=env.runner.candidate_runtime
    self.assertEqual(summary['purpose'],s.PURPOSE);self.assertEqual(summary['evidenceClassification']['category'],category,summary)
    terminal=env.runner.commands[0]['terminal'];self.assertEqual(terminal['classification'],'cancelled' if mode=='cancel' else 'process-succeeded')
    self.assertEqual(error is None,category=='C');self.assertFalse(env.session.report['qualification']['scientificQualification'])
    if category=='C':
     index=env.session.report['qualificationEventIndex'];self.assertTrue(index['complete']);self.assertEqual(len(index['requiredEvents']),17)
     self.assertEqual(index['schema'],'forensic-spatial-workload-index/v1');self.assertTrue(env.session.report['qualification']['workloadExecution'])
     binding=json.loads((env.runner.directory/'spatial-workload-binding.json').read_text());self.assertEqual(binding['limits']['cpuSeconds'],120)
     self.assertEqual(binding['grants']['readFileAdditions'],sorted(map(str,env.files.write)))
     self.assertGreater(env.session.report['resourceObservationCount'],0)
 def test_render_actual_dispatch_and_scientific_failure_preserve_original_artifacts(self):
  with tempfile.TemporaryDirectory() as root:
   env=SceneEnv(root,action='spatial-render');env.run();self.assertTrue(env.runner.candidate_runtime['pass'])
   self.assertEqual(env.session.report['analyzerStdoutRecords'][0]['telemetry']['iterations'],0)
  with tempfile.TemporaryDirectory() as root:
   env=SceneEnv(root,scenario='scientific-failure')
   with self.assertRaises(Refusal):env.run()
   self.assertEqual(env.runner.candidate_runtime['evidenceClassification']['category'],'A')
   self.assertEqual(env.session.report['analyzerWait']['rawWaitStatus'],256)
   self.assertFalse(env.session.report['qualification']['workloadExecution'])
   retained=json.loads((env.runner.directory/'spatial-workload-proof.json').read_text())
   self.assertEqual(retained['failure']['message'],'modeled non-finite checkpoint refusal')
   self.assertTrue((env.runner.directory/'spatial-observations.jsonl').stat().st_size)
 def test_limited_scene_admission_cannot_fall_back_to_legacy_launcher(self):
  runner=types.SimpleNamespace(request={'analyzer':{'id':'gaussian-train'}},inventory=types.SimpleNamespace(implementation='i',gpu=types.SimpleNamespace(scene_admitted=lambda *a:False)))
  with patch.object(d,'run_candidate_command',side_effect=AssertionError('must refuse before candidate')):
   with self.assertRaisesRegex(Refusal,'admission'):runtime.Runner.run_gpu_command(runner,{}, {'probePurpose':'gsplat-bootstrap/v1'},[],None,[],None,None,[],10,'spatial_gpu')
  runner.inventory.gpu.scene_admitted=lambda *a:True
  with patch.object(d,'run_candidate_command',return_value='candidate') as call:
   self.assertEqual(runtime.Runner.run_gpu_command(runner,{}, {'probePurpose':'gsplat-bootstrap/v1'},[],None,[],None,None,[],10,'spatial_gpu'),'candidate');self.assertEqual(call.call_count,1)


def export_report():
 """Actual retained bytes with explicitly modeled process/science facts."""
 value=json.loads(sys.stdin.buffer.read(16*1024*1024)) if not sys.stdin.isatty() else {}
 with tempfile.TemporaryDirectory(prefix='scene-producer-bridge-') as tmp:
  env=SceneEnv(tmp,action=value.get('action','gaussian-train'));env.run()
  print(json.dumps({'scope':'actual scene dispatch/retainer/parser/index; mocked native process and scientific output values',
    'summary':env.runner.candidate_runtime,'command':env.runner.commands[0], 'request':env.runner.request,
    'outputs':[{'basename':p.name,'base64':base64.b64encode(p.read_bytes()).decode()} for p in sorted(env.runner.directory.iterdir())]}))


if __name__=='__main__':
 if sys.argv[1:]==['--export-report']:export_report()
 else:unittest.main(verbosity=2)
