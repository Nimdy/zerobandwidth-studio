"""Actual service/Runner purpose branches with process and GPU calls replaced."""
import copy,hashlib,inspect,json,pathlib,sys,tempfile,threading,time,types,unittest
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import runtime,server,spatial_gpu_runtime as gpu,spatial_candidate_driver as driver
from authority_store import AdmissionStore
from protocol import Refusal,digest,resources

PURPOSE='gsplat-bootstrap/v1'
ATTEMPT='29000000-0000-4000-8000-000000000001'

class Tests(unittest.TestCase):
 def execute_service(self,refuse=False):
  tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);root=pathlib.Path(tmp.name)
  identity={'schema':'forensic-gsplat-identity/v1','version':'1.6.0','sourceCommit':'a'*40,'wheelSha256':'b'*64,'installedManifestSha256':'c'*64,'prebuiltExtensionSha256':'d'*64}
  tool={'probePurpose':PURPOSE,'runtimeEntropy':{'fixture':True},'gsplatIdentity':identity,'referenceProbe':{'sha256':'e'*64}}
  body={'purpose':PURPOSE,'success':True,'limitations':['tiny execution only']};calls=[]
  class Runner:
   def __init__(self,inventory,request,output,*_):self.output=output;output.mkdir(parents=True);self.commands=[];self.candidate_runtime={'purpose':PURPOSE}
   def run(self,name,*args,**kwargs):
    calls.append(name);(self.output/'gpu-probe.json').write_text(json.dumps(body))
   def outputs(self):return []
  def validate(value,capsule):
   calls.append('validate-gsplat');self.assertEqual(value,body);self.assertEqual(capsule,tool)
   if refuse:raise Refusal('gpu-probe-refused','modeled exact oracle refusal')
  service=server.Service.__new__(server.Service);service.root=root;service.state=root/'service-state';service.state.mkdir();service.runtime_root=root;service.lock=threading.RLock();service.active=ATTEMPT;service.cancellations={}
  service.admission_store=AdmissionStore(root)
  service.inventory=types.SimpleNamespace(gpu=types.SimpleNamespace(tool=tool),unchanged=lambda:calls.append('inventory-unchanged'))
  sha=hashlib.sha256(b'abc').hexdigest();source=root/'originals'/sha[:2]/sha;source.parent.mkdir(parents=True);source.write_bytes(b'abc')
  request={'attemptId':ATTEMPT,'specSha256':'f'*64,'analyzer':{'id':'spatial-runtime-probe'},'inputs':[{'sha256':sha,'byteLength':3}],'resources':resources('spatial-runtime-probe')}
  row={'request':request,'attemptId':ATTEMPT,'specSha256':'f'*64,'leaseToken':'test_token_1234567890','launchedAt':time.time(),'process':None}
  service.records={ATTEMPT:row}
  with patch.object(server,'Runner',Runner),patch.object(gpu,'host_fingerprint',return_value={'fixture':True}),patch.dict(sys.modules,{'spatial_gsplat_probe':types.SimpleNamespace(validate=validate)}),patch.dict(server.os.environ,{'FORENSICS_SPATIAL_CAPSULE':'/pinned/capsule'}),patch.object(gpu,'validate_probe',side_effect=AssertionError('old full qualifier called')):
   service.execute(row,threading.Event())
  return service,row,calls,tool
 def test_actual_service_executes_gsplat_validator_and_binds_capsule_identity(self):
  for refusal in (False,True):
   with self.subTest(refusal=refusal):
    service,row,calls,tool=self.execute_service(refusal)
    self.assertEqual(calls[:2],['spatial_gpu_probe','validate-gsplat'])
    self.assertEqual(row['status'],'failed' if refusal else 'succeeded')
    execution=row['manifest']['execution'];self.assertEqual(execution['probePurpose'],PURPOSE)
    self.assertEqual(execution['gsplatIdentity'],tool['gsplatIdentity']);self.assertEqual(execution['gsplatReferenceProbeSha256'],'e'*64)
    self.assertEqual(execution['network'],'private-netns-local-unix-only')
    self.assertIsNone(service.active)
    self.assertEqual(row['manifest']['completion'],'failed' if refusal else 'complete')
 def test_actual_qualify_route_refuses_successful_limited_gsplat(self):
  service,row,_,_=self.execute_service()
  request={'version':1,'action':'qualify','attemptId':ATTEMPT,'leaseToken':row['leaseToken'],'receiptSha256':'a'*64,'resultManifestSha256':digest(row['manifest'])}
  with self.assertRaisesRegex(Refusal,'does not qualify'):service.dispatch(request)
  self.assertFalse((service.root/'gpu-qualification.json').exists())
 def test_removing_limited_qualification_guard_would_activate_full_profile(self):
  import textwrap
  service,row,_,_=self.execute_service()
  service.inventory.implementation='1'*64;service.inventory.gpu.environment='2'*64
  service.inventory.gpu.unchanged=lambda:None
  row['manifest']['analyzer'].update(implementationSha256='1'*64,environmentSha256='2'*64)
  request={'version':1,'action':'qualify','attemptId':ATTEMPT,'leaseToken':row['leaseToken'],'receiptSha256':'a'*64,'resultManifestSha256':digest(row['manifest'])}
  source=textwrap.dedent(inspect.getsource(server.Service.dispatch));mutant=source.replace("in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1')", "== 'cuda-bootstrap/v1'",1)
  self.assertNotEqual(source,mutant);ns=dict(server.__dict__);exec(compile(mutant,'<gsplat-qualification-guard-removed>','exec'),ns)
  with patch.object(gpu,'validate_probe',return_value=None),patch.object(gpu,'host_fingerprint',return_value={'fixture':True}):
   with self.assertRaisesRegex(Refusal,'does not qualify'):service.dispatch(request)
   self.assertFalse((service.root/'gpu-qualification.json').exists())
   result=ns['dispatch'](service,request)
  self.assertTrue(result['qualified']);self.assertTrue((service.root/'gpu-qualification.json').exists())
 def test_actual_runner_selects_candidate_for_both_limited_purposes(self):
  owner=types.SimpleNamespace(request={'analyzer':{'id':'spatial-runtime-probe'}},allocate=lambda *_:(_ for _ in ()).throw(AssertionError('legacy GPU launcher entered')))
  for purpose in ('cuda-bootstrap/v1',PURPOSE,'spatial-d1-oracle/v1','spatial-d1b-oracle/v1'):
   with patch.object(driver,'run_candidate_command',return_value='candidate') as run:
    result=runtime.Runner.run_gpu_command(owner,{}, {'probePurpose':purpose},[],None,[],None,None,[],4,'spatial_gpu_probe')
   self.assertEqual(result,'candidate');self.assertIs(run.call_args.args[0],owner)
 def test_actual_inventory_accepts_only_complete_gsplat_capsule_identity_before_launch(self):
  from spatial_candidate_bundle import ROOT,SCHEMA
  rows=[{'name':p.name,'byteLength':p.stat().st_size,'sha256':runtime.hash_file(p)[0]} for p in sorted(ROOT.glob('*.py'))]
  with tempfile.TemporaryDirectory() as tmp:
   root=pathlib.Path(tmp);cache=root/'cache';cache.mkdir(mode=0o700);stat=cache.stat()
   path=root/'pinned';path.write_bytes(b'fixed native-free identity bytes');sha,size=runtime.hash_file(path)
   rec={'path':str(path),'sha256':sha,'byteLength':size}
   capsule={'schema':'forensics-spatial-environment/v1','probePurpose':PURPOSE,'readDirs':[str(cache)],'readFiles':[],'runtimeLibraryPath':[str(cache)],'runtimeEntropy':{},'runtimeCacheDirectory':{'path':str(cache),'device':stat.st_dev,'inode':stat.st_ino,'uid':stat.st_uid,'mode':0o700,'empty':True},'candidateRuntime':{'schema':SCHEMA,'root':str(ROOT),'sources':rows},'gsplatIdentity':{'schema':'forensic-gsplat-identity/v1','version':'1.6.0','sourceCommit':'a'*40,'wheelSha256':'b'*64,'installedManifestSha256':'c'*64,'prebuiltExtensionSha256':sha}}
   for key in ('executable','prebuiltExtension','script','probeScript','referenceProbe','denialProbeHelpers'):capsule[key]=rec
   for mutation in (None,lambda c:c['gsplatIdentity'].update(version='other'),lambda c:c['gsplatIdentity'].update(prebuiltExtensionSha256='d'*64),lambda c:c.pop('gsplatIdentity')):
    value=copy.deepcopy(capsule)
    if mutation:mutation(value)
    with patch.object(gpu,'verify_runtime_entropy',return_value={}):environment=gpu.SpatialEnvironment('fixture',lambda _:value,runtime.hash_file)
    if mutation:self.assertIsNone(environment.tool);self.assertIn('gsplat',environment.reason)
    else:self.assertEqual(environment.tool,value);self.assertIsNone(environment.reason)
  self.assertNotIn('torch',sys.modules)
 def test_removing_gsplat_route_is_detected_before_any_legacy_launch(self):
  source=inspect.getsource(runtime.Runner.run_gpu_command);import textwrap
  source=textwrap.dedent(source)
  needle="if tool.get('probePurpose') in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1') and name=='spatial_gpu_probe':"
  self.assertEqual(source.count(needle),1)
  mutant=source.replace(needle,"if tool.get('probePurpose') == 'cuda-bootstrap/v1' and name=='spatial_gpu_probe':")
  self.assertNotEqual(source,mutant);ns=dict(runtime.__dict__);exec(compile(mutant,'<gsplat-route-removed>','exec'),ns)
  owner=types.SimpleNamespace(request={'analyzer':{'id':'spatial-runtime-probe'}},allocate=lambda *_:(_ for _ in ()).throw(AssertionError('legacy GPU launcher entered')))
  with patch.object(driver,'run_candidate_command',return_value='candidate') as run:
   with self.assertRaisesRegex(AssertionError,'legacy GPU launcher'):ns['run_gpu_command'](owner,{}, {'probePurpose':PURPOSE},[],None,[],None,None,[],4,'spatial_gpu_probe')
  run.assert_not_called()

 def test_d1_qualification_refusal_is_the_guard_preventing_activation(self):
  import textwrap
  service,row,_,_=self.execute_service()
  row['gpuProbe']['purpose']='spatial-d1-oracle/v1'
  service.inventory.implementation='1'*64;service.inventory.gpu.environment='2'*64
  service.inventory.gpu.unchanged=lambda:None
  row['manifest']['analyzer'].update(implementationSha256='1'*64,environmentSha256='2'*64)
  request={'version':1,'action':'qualify','attemptId':ATTEMPT,'leaseToken':row['leaseToken'],'receiptSha256':'a'*64,'resultManifestSha256':digest(row['manifest'])}
  source=textwrap.dedent(inspect.getsource(server.Service.dispatch))
  needle="in ('cuda-bootstrap/v1','gsplat-bootstrap/v1','spatial-d1-oracle/v1','spatial-d1b-oracle/v1')"
  self.assertEqual(source.count(needle),1)
  mutant=source.replace(needle,"in ('cuda-bootstrap/v1','gsplat-bootstrap/v1')")
  ns=dict(server.__dict__);exec(compile(mutant,'<d1-qualification-guard-removed>','exec'),ns)
  with patch.object(gpu,'validate_probe',return_value=None),patch.object(gpu,'host_fingerprint',return_value={'fixture':True}):
   with self.assertRaisesRegex(Refusal,'does not qualify'):service.dispatch(request)
   self.assertFalse((service.root/'gpu-qualification.json').exists())
   result=ns['dispatch'](service,request)
  self.assertTrue(result['qualified']);self.assertTrue((service.root/'gpu-qualification.json').exists())

if __name__=='__main__':unittest.main(verbosity=2)
