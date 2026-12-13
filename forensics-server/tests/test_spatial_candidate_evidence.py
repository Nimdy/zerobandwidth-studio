"""Pure event provenance/index behavior; never launches native runtime work."""
import copy,json,pathlib,sys,unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import spatial_candidate_evidence as e


def fixture():
 source={'basename':'gpu-probe.json','sha256':'a'*64,'byteLength':1200}
 owner_source={'basename':'candidate-terminal-status.json','sha256':'b'*64,'byteLength':1500}
 probe={'success':True,'stage':'synchronized-kernel-complete','runtime':{'torch':'2.11.0+cu130','deviceName':'NVIDIA GB10','computeCapability':[12,1]},'cuda':{'deviceCount':1,'synchronized':True,'input':[0,1,2,3],'output':[1,2,5,10]}}
 status={'analyzerHostPid':500,'analyzerWait':{'rawWaitStatus':0,'returnCode':0,'at':123},'tracer':{'tracerReaped':True,'returnCode':0,'tracerPid':501},'scopeSettlement':{'checkedAt':124,'processAbsent':True,'cgroupEmpty':True,'deviceContextAbsent':True},'guardianFinalClassification':{'classification':'process-succeeded','error':None,'intervention':None},'namespaces':{k:k+':[1]' for k in ('user','mnt','net','ipc','pid')},'finalFilterWitnesses':{'complete':True}}
 chain={'fd':10,'hostTid':500,'address':{'nameBytesHex':'00'}}
 for i,k in enumerate(('socket','bind','listen')):
  chain[k]={'startedAt':'123.000'+str(i),'finishedAt':'123.000'+str(i),'line':100+i,'syscall':k,'sourceRanges':[{'line':100+i,'byteOffset':10000+i*100,'byteLength':100,'sha256':'d'*64}]}
 trace={'schema':'forensic-cuda-trace/v2','parserVersion':'cuda-trace-stream/v2','completeScan':True,'complete':True,'status':'complete','raw':{'sha256':'c'*64,'byteLength':5000000,'lineCount':20000},'uvmChains':[chain]}
 return probe,source,status,owner_source,trace

def gsplat_fixture():
 args=list(fixture());probe=args[0]
 probe.update(purpose='gsplat-bootstrap/v1',stage='gsplat-reference-complete',reference={'success':True},
              qualification={'gsplatExecution':True,'spatialTraining':False,'heldOutEvaluation':False},
              oracle={'renderObservations':[{'caseIndex':i%2,'runIndex':i//2} for i in range(4)],
                      'repeatability':{'runs':2,'absoluteTolerance':0,'pass':True}})
 probe['cuda']={'deviceCount':1,'synchronized':True}
 probe['runtime'].update(gsplat='1.6.0',prebuiltExtensionSha256='e'*64)
 return args

class Tests(unittest.TestCase):
 def test_required_index_complete_and_stable_with_distinct_source_authority(self):
  args=fixture();a=e.build_qualification_index(*args);b=e.build_qualification_index(*copy.deepcopy(args))
  self.assertEqual(a,b);self.assertTrue(a['complete']);self.assertLess(len(json.dumps(a)),e.MAX_INDEX_BYTES)
  self.assertEqual([r['event'] for r in a['events']][:12],list(e.REQUIRED_EVENTS))
  rows={r['event']:r for r in a['events']}
  self.assertIsNone(rows['torch-import']['timestamp']);self.assertIsNone(rows['torch-import']['provenance']['trace'])
  self.assertEqual(rows['torch-import']['provenance']['jsonPointers'],['/runtime/torch'])
  self.assertEqual(rows['tracer-exit']['process']['hostPid'],501);self.assertEqual(rows['analyzer-exit']['process']['hostPid'],500)
  self.assertIsNone(rows['scope-settlement']['process']['hostPid']);self.assertIsNone(rows['guardian-final-classification']['process']['hostPid'])
  self.assertEqual(rows['uvm-bind']['timestamp'],'123.0001');self.assertEqual(rows['uvm-bind']['provenance']['trace']['record']['sourceRanges'][0]['byteOffset'],10100)
  self.assertFalse(rows['cuda-context']['observation']['separateContextCheckpoint']);self.assertEqual(rows['cuda-context']['provenance']['kind'],'probe-proof-inference')
 def test_missing_proof_or_scan_never_synthesizes_required_facts(self):
  args=list(fixture());args[0]={};args[1]=None;args[4]['completeScan']=False
  a=e.build_qualification_index(*args);self.assertFalse(a['complete'])
  for row in a['events'][:8]:self.assertEqual(row['status'],'missing')
 def test_historical_guardian_failure_is_preserved_even_with_successful_cuda_facts(self):
  args=list(fixture());args[2]['guardianFinalClassification']={'classification':'unknown-execution-failure','error':{'code':'candidate-runtime-refused'},'intervention':None}
  index=e.build_qualification_index(*args);self.assertEqual(index['events'][11]['observation'],args[2]['guardianFinalClassification'])
  self.assertTrue(index['complete'])
 def test_gsplat_sixteen_events_preserve_authorities_without_cuda_vector_claim(self):
  args=gsplat_fixture();index=e.build_qualification_index(*args,purpose='gsplat-bootstrap/v1')
  self.assertTrue(index['complete']);self.assertEqual(index['schema'],e.GSPLAT_SCHEMA)
  self.assertEqual(index['requiredEvents'],list(e.REQUIRED_EVENTS+e.GSPLAT_EVENTS))
  self.assertEqual([r['event'] for r in index['events']][:16],index['requiredEvents'])
  rows={r['event']:r for r in index['events']}
  self.assertNotIn('input',rows['cuda-kernel-result']['observation']);self.assertNotIn('output',rows['cuda-kernel-result']['observation'])
  self.assertEqual(rows['cuda-kernel-result']['observation']['reference'],args[0]['reference'])
  self.assertEqual(rows['cuda-context']['provenance']['kind'],'probe-proof-inference')
  for name,pointers in [('gsplat-import',['/runtime/gsplat']),('gsplat-extension-load',['/runtime/prebuiltExtensionSha256']),('gsplat-oracle',['/reference','/oracle/renderObservations']),('gsplat-repeatability',['/oracle/repeatability'])]:
   self.assertEqual(rows[name]['provenance']['jsonPointers'],pointers);self.assertIsNone(rows[name]['provenance']['trace'])
 def test_gsplat_missing_or_failed_proof_cannot_fall_back_to_cuda_index(self):
  for mutate in (lambda p:p.clear(),lambda p:p.update(success=False),lambda p:p['oracle']['repeatability'].update(pass_=False,**{'pass':False}),lambda p:p['runtime'].pop('gsplat'),lambda p:p['cuda'].update(synchronized=False)):
   args=gsplat_fixture();mutate(args[0]);index=e.build_qualification_index(*args,purpose='gsplat-bootstrap/v1')
   self.assertFalse(index['complete']);self.assertEqual(len(index['requiredEvents']),16)
  with self.assertRaisesRegex(ValueError,'Unknown'):e.build_qualification_index(*fixture(),purpose='unknown')
 def test_fixed_bound_refuses_inflated_owner_evidence(self):
  args=list(fixture());args[2]['finalFilterWitnesses']['unexpected']='x'*(e.MAX_INDEX_BYTES+1)
  with self.assertRaisesRegex(ValueError,'fixed compact bound'):e.build_qualification_index(*args)

if __name__=='__main__':unittest.main(verbosity=2)
