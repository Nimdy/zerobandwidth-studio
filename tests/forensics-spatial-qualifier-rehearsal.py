"""Execute the whole F5 main with a faithful in-memory Cockpit HTTP boundary.

All output directories live in TemporaryDirectory. The real canonical owner,
submission journal, settle/download/receipt verification and comparisons run.
"""
import copy
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest
from contextlib import redirect_stdout,redirect_stderr
from unittest.mock import patch

ROOT=pathlib.Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('spatial_driver',ROOT/'scripts/forensics-qualify-spatial.py');driver=importlib.util.module_from_spec(spec);spec.loader.exec_module(driver)
core=driver.core

def uid(n):return '00000000-0000-4000-8000-'+str(n).zfill(12)
def encoded(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
def signed(v,key):return {**v,key:core.canonical_hash(v)}


class FakeCockpit:
    base='http://127.0.0.1:3001'
    def __init__(self):
        self.counter=100;self.files={};self.posts=[];self.gets=[];self.complete=True;self.failure=None;self.corrupt_bytes=False;self.corrupt_receipt=False;self.uncertain=False;self.refuse=False;self.busy=False;self.drift=False
        self.revisions={name:{'id':name,'version':'fixture-v1','implementationSha256':'a'*64,'environmentSha256':'b'*64} for name in driver.STAGES}
        self.detail={'case':{'id':uid(1)},'attempts':[],'experiments':[],'receipts':[],'derivations':[]};self.outputs={}
        self.frames=[]
        for i in range(6):
            proxy=self.artifact('proxy-'+str(i),b'actual-stub-image-'+bytes([i]));camera={'model':'PINHOLE','params':[430,430,256,192],'worldToCameraR':[[1,0,0],[0,1,0],[0,0,1]],'worldToCameraT':[-i,0,0],'center':[i,0,0],'intrinsicsSource':{'status':'known','source':'qualification fixture','uncertainty':'fixed'},'trackCount':20,'reprojectionRmsPx':.1}
            self.frames.append({'id':uid(10)+':'+str(i),'state':'registered','camera':camera,'width':512,'height':384,'displayProxySha256':proxy['sha256'],'sourceIdentity':{'id':uid(10)+':'+str(i),'displaySha256':proxy['sha256'],'displayArtifactId':proxy['id'],'pts':str(i),'timeBaseNumerator':'1','timeBaseDenominator':'12'}})
        self.geometry={'schema':'forensic-geometry/v1','frames':self.frames}
        original=self.artifact('original',b'encoded-fixture'),
        source=self.make('scene-geometry',{'policy':{}},[original[0]],{'geometry.json':self.geometry},source=True)
        self.source=source['receipt'];self.geometry_hash=source['reports']['geometry.json']['sha256']
    def identifier(self):self.counter+=1;return uid(self.counter)
    def artifact(self,name,data):
        artifact={'id':self.identifier(),'sha256':core.sha(data),'byteLength':len(data),'role':'analysis-report','storage':'derived','objectKey':'derived/'+core.sha(data)};self.files[artifact['id']]=data;self.outputs[name]=artifact;return artifact
    def make(self,name,parameters,inputs,reports,source=False):
        attempt_id=self.identifier();revision=self.revisions.get(name,{'id':name,'version':'fixture','implementationSha256':'c'*64,'environmentSha256':'d'*64})
        spec=signed({'schema':'forensic-experiment/v2' if name in ('gaussian-train','spatial-render') else 'forensic-experiment/v1','id':self.identifier(),'caseId':uid(1),'inputs':[{'artifact':a,'evidenceId':uid(2),'role':role if isinstance(role,str) else 'source','ordinal':i} for i,(a,role) in enumerate(inputs if inputs and isinstance(inputs[0],tuple) else [(a,'source') for a in inputs])],'analyzer':revision,'parameters':parameters,'parametersSha256':core.canonical_hash(parameters),'resources':{'gpu':name in ('gaussian-train','spatial-render')},'createdAt':'2026-09-30T20:00:00Z'},'specSha256')
        attempt={'id':attempt_id,'status':'succeeded' if source or self.complete else 'running','experimentId':spec['id'],'caseId':uid(1)};refs={}
        for basename,value in reports.items():
            artifact=self.artifact(basename,value if isinstance(value,bytes) else encoded(value));refs[basename]=artifact
            self.detail['derivations'].append({'attemptId':attempt_id,'outputName':basename,'output':artifact})
        receipt=signed({'schema':'forensic-receipt/v1','id':attempt_id,'attemptId':attempt_id,'experimentId':spec['id'],'caseId':uid(1),'specSha256':spec['specSha256'],'analyzer':revision,'environmentSha256':revision['environmentSha256'],'inputs':[i['artifact'] for i in spec['inputs']],'outputs':list(refs.values()),'completion':'complete','execution':{},'findings':[],'limitations':[],'sealedAt':'2026-09-30T20:00:01Z'},'receiptSha256')
        if not source and self.failure:
            attempt['status']=self.failure;receipt['completion']='failed';receipt=signed({k:v for k,v in receipt.items() if k!='receiptSha256'},'receiptSha256')
        self.detail['experiments'].append(spec);self.detail['attempts'].append(attempt);self.detail['receipts'].append(receipt)
        if not source and self.corrupt_receipt:receipt['caseId']=uid(999)
        return {'experiment':spec,'attempt':attempt,'receipt':receipt,'reports':refs}
    def get(self,path):
        self.gets.append(path)
        if path=='/api/queue':return {'items':[{'active':True}] if self.busy else []}
        if path=='/api/system':return {'busy':None}
        if path=='/api/forensics/analyzers':
            revisions=copy.deepcopy(self.revisions)
            if self.drift and self.posts:revisions['gaussian-train']['implementationSha256']='e'*64
            return {'service':{'available':True},'analyzers':[{'id':k,'available':True,'revision':v} for k,v in revisions.items()]}
        if path=='/api/forensics/cases/'+uid(1):
            result=copy.deepcopy(self.detail)
            if self.complete:
                for attempt in result['attempts']:
                    if attempt['status']=='running':attempt['status']='succeeded'
            return result
        raise AssertionError('unexpected GET '+path)
    def request(self,path,**kwargs):
        if not path.startswith('/api/forensics/artifacts/'):raise AssertionError('unexpected raw request '+path)
        ident=path.split('/')[4].split('?')[0];data=self.files[ident]
        return data+b'changed' if self.corrupt_bytes and self.posts else data
    def post(self,path,body):
        assert path=='/api/forensics/experiments';self.posts.append(copy.deepcopy(body))
        if self.uncertain:raise core.Halt('POST outcome uncertain; fixture disconnect')
        if self.refuse:raise core.Halt('HTTP refusal; no automatic retry')
        name=body['analyzerId'];policy=body['parameters'];upstream=next(r for r in self.detail['receipts'] if r['id']==body['sourceReceiptIds'][0]);parameters={'policy':policy};inputs=[]
        def named(receipt,basename):return next(d['output'] for d in self.detail['derivations'] if d['attemptId']==receipt['attemptId'] and d['outputName']==basename)
        def read(artifact):return json.loads(self.files[artifact['id']])
        if name=='spatial-dataset':
            geometry=named(upstream,'geometry.json');parameters.update(geometrySha256=geometry['sha256'],geometryReceiptId=upstream['id']);inputs=[(geometry,'spatial-geometry')]
            membership={fid:split for key,split in [('trainFrameIds','train'),('validationFrameIds','validation'),('heldOutFrameIds','held-out')] for fid in policy[key]}
            dataset={'sourceGeometrySha256':geometry['sha256'],'sourceGeometryReceiptId':upstream['id'],'policy':policy,'frames':[{'frameId':f['id'],'sourceIdentity':f['sourceIdentity'],'camera':f['camera'],'split':membership[f['id']]} for f in self.frames]}
            training={'datasetSha256':core.sha(encoded(dataset)),'frames':[{'frameId':f['id'],'displaySha256':f['displayProxySha256']} for f in self.frames if membership[f['id']]=='train']}
            reports={'dataset.json':dataset,'training.json':training}
        elif name=='gaussian-train':
            training=named(upstream,'training.json');data=read(training);parameters.update(trainingSha256=training['sha256'],datasetSha256=data['datasetSha256']);inputs=[(training,'spatial-training')]+[(next(a for a in self.outputs.values() if a['sha256']==f['displaySha256']),'spatial-train-image') for f in data['frames']]
            arrays=b'fixture-normalized-NPZ';state={'datasetSha256':data['datasetSha256'],'trainingSha256':training['sha256'],'iteration':policy['iterations'],'tensors':{'sha256':core.sha(arrays)}};history={'finalStateSha256':core.sha(encoded(state)),'policy':policy,'initialization':{'method':'train-camera-frustum-v1','seed':policy['seed']}}
            reports={'state.json':state,'training-history.json':history,'gaussians.npz':arrays}
        elif name=='spatial-render':
            state=named(upstream,'state.json');data=read(state);arrays=named(upstream,'gaussians.npz');parameters.update(stateSha256=state['sha256'],datasetSha256=data['datasetSha256']);inputs=[(state,'spatial-gaussian-state'),(arrays,'spatial-gaussian-tensors')];views=[];reports={}
            for i,fid in enumerate(policy['frameIds']):
                frame=next(f for f in self.frames if f['id']==fid);rgb=b'synthesized-fixture-'+bytes([i]);reports['view-'+str(i)+'.png']=rgb
                views.append({'frameId':fid,'camera':{k:frame['camera'][k] for k in ('model','params','worldToCameraR','worldToCameraT','center')},'width':frame['width'],'height':frame['height'],'rgb':{'sha256':core.sha(rgb)}})
            reports['render.json']={'datasetSha256':data['datasetSha256'],'stateSha256':state['sha256'],'label':'reconstructed-synthesized-view','policy':policy,'views':views}
        elif name=='spatial-evaluate':
            render=named(upstream,'render.json');data=read(render);parameters.update(renderSha256=render['sha256'],datasetSha256=data['datasetSha256']);inputs=[(render,'spatial-render')];views=[]
            for view in data['views']:
                source=next(f for f in self.frames if f['id']==view['frameId']);views.append({'frameId':view['frameId'],'split':policy_mode(self.posts),'targetSha256':source['displayProxySha256'],'predictionSha256':view['rgb']['sha256'],'metrics':{'included':{'status':'measured','psnrDb':20.,'ssim':.8,'mae':.1,'p95Residual':.2,'highResidualFraction':.4}}})
            reports={'evaluation.json':{'datasetSha256':data['datasetSha256'],'renderSha256':render['sha256'],'stateSha256':data['stateSha256'],'policy':policy,'views':views}}
        else:
            evaluation=named(upstream,'evaluation.json');data=read(evaluation);parameters.update(datasetSha256=data['datasetSha256'],evaluationSha256s=[evaluation['sha256']]);inputs=[(evaluation,'spatial-evaluation')];reports={'consistency.json':{'datasetSha256':data['datasetSha256'],'evaluationSha256s':[evaluation['sha256']]}}
        result=self.make(name,parameters,inputs,reports);return {k:result[k] for k in ('experiment','attempt')}


def policy_mode(posts):return next(p['parameters']['mode'] for p in reversed(posts) if p['analyzerId']=='spatial-render')
def plan_for(fake,purpose='held-out-qualification',variants=True):
    ids=[f['id'] for f in fake.frames];dataset={'version':'spatial-dataset-policy/v1','trainFrameIds':ids[:3],'validationFrameIds':ids[3:5],'heldOutFrameIds':ids[5:],'seed':7,'masks':[]}
    base={'id':'baseline','caseId':uid(1),'geometryReceiptId':fake.source['id'],'geometryReceiptSha256':fake.source['receiptSha256'],'geometrySha256':fake.geometry_hash,'datasetPolicy':dataset,'trainingPolicy':{'version':'gaussian-train-policy/v1','seed':7,'iterations':2,'initialGaussians':16,'maxGaussians':16,'checkpointEvery':1,'learningRate':.01,'shDegree':0,'densification':'disabled-v1'},'renderPolicy':{'version':'spatial-render-policy/v1','mode':'held-out' if purpose=='held-out-qualification' else 'validation','frameIds':[ids[5] if purpose=='held-out-qualification' else ids[4]],'camera':None,'background':[0,0,0]},'evaluationPolicy':{'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4},'consistencyPolicy':{'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'},'relation':{'kind':'baseline','baselineRunId':None,'changedFields':[]}}
    runs=[base]
    if variants:
        for name,kind in [('repeat','repeat'),('initializer','initialization-variant'),('split','split-variant')]:
            entry=copy.deepcopy(base);entry['id']=name;entry['relation']={'kind':kind,'baselineRunId':'baseline','changedFields':[]}
            if kind=='initialization-variant':entry['trainingPolicy']['seed']=8;entry['relation']['changedFields']=['trainingPolicy.seed']
            if kind=='split-variant':entry['datasetPolicy']['trainFrameIds']=[ids[0],ids[1],ids[3]];entry['datasetPolicy']['validationFrameIds']=[ids[2],ids[4]];entry['relation']['changedFields']=['datasetPolicy.trainFrameIds','datasetPolicy.validationFrameIds']
            runs.append(entry)
    return {'schema':driver.SCHEMA,'purpose':purpose,'bounds':{'maxRuns':4,'maxIterationsPerRun':2,'maxInitialGaussians':16,'maxViewsPerRender':1,'comparisonAbsoluteTolerance':{m:None for m in driver.METRICS}},'runs':runs}


class Rehearsal(unittest.TestCase):
    def setUp(self):self.temp=tempfile.TemporaryDirectory(prefix='forensic-f5-http-rehearsal-');self.root=pathlib.Path(self.temp.name);self.fake=FakeCockpit();self.plan=self.root/'plan.json';self.out=self.root/'proof';self.write(plan_for(self.fake,variants=False))
    def tearDown(self):self.temp.cleanup()
    def write(self,value):self.plan.write_bytes(core.encoded(value))
    def invoke(self,*flags):
        stdout,stderr=io.StringIO(),io.StringIO()
        with patch.object(core,'Client',return_value=self.fake),patch.object(core.time,'sleep',return_value=None),redirect_stdout(stdout),redirect_stderr(stderr):
            result=driver.main(['--plan',str(self.plan),'--out',str(self.out),'--base',self.fake.base,'--timeout','1',*flags])
        self.assertIn('FORENSIC_F5_QUALIFICATION_EXIT ',stdout.getvalue());return result,stdout.getvalue(),stderr.getvalue()
    def test_all_twenty_stages_and_four_relations_execute_actual_main(self):
        self.write(plan_for(self.fake));code,_,error=self.invoke();self.assertEqual(code,0,error);self.assertEqual(len(self.fake.posts),20)
        state=core.json_read(self.out/'run.json');self.assertEqual(state['status'],'complete');self.assertEqual(len(state['runs']),4)
        self.assertEqual(len(list(self.out.glob('*/*/*/receipt.json'))),24)
        for comparison in state['comparisons']:
            self.assertEqual(comparison['status'],'descriptive-unqualified')
            for view in comparison['views']:
                self.assertTrue(all(v['withinDeclaredTolerance'] is None for v in view['metrics'].values()))
        before=len(self.fake.posts);self.assertEqual(self.invoke('--resume-read-only')[0],0);self.assertEqual(len(self.fake.posts),before)
    def test_calibration_and_heldout_purpose_fence_before_post(self):
        plan=plan_for(self.fake,purpose='train-validation-calibration',variants=False);self.write(plan);self.assertEqual(self.invoke()[0],0)
        other=self.root/'forbidden';self.out=other;plan['runs'][0]['renderPolicy']['mode']='held-out';plan['runs'][0]['renderPolicy']['frameIds']=plan['runs'][0]['datasetPolicy']['heldOutFrameIds'];self.write(plan);before=len(self.fake.posts);self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),before)
    def test_uncertain_and_http_refused_submission_are_sticky_without_retry(self):
        for field in ('uncertain','refuse'):
            with self.subTest(field=field):
                self.out=self.root/field;setattr(self.fake,field,True);before=len(self.fake.posts);self.assertEqual(self.invoke()[0],1);self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),before+1);setattr(self.fake,field,False)
    def test_terminal_refusal_cancel_failure_interrupt_stop_with_preserved_receipt(self):
        for status in ('refused','cancelled','failed','interrupted'):
            with self.subTest(status=status):
                self.fake.failure=status;self.out=self.root/status;before=len(self.fake.posts);self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),before+1);state=core.json_read(self.out/'run.json');stage=state['runs'][0]['stages']['spatial-dataset'];self.assertEqual(stage['receipt']['completion'],'failed');self.assertTrue(stage['artifactsVerified'])
    def test_corrupt_artifact_or_receipt_halts_without_successor(self):
        for field in ('corrupt_bytes','corrupt_receipt'):
            with self.subTest(field=field):
                setattr(self.fake,field,True);self.out=self.root/field;before=len(self.fake.posts);self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),before+1);setattr(self.fake,field,False)
    def test_busy_ledger_and_registry_drift_refuse_next_submission(self):
        self.fake.busy=True;self.assertEqual(self.invoke()[0],1);self.assertEqual(self.fake.posts,[])
        self.fake.busy=False;self.fake.drift=True;self.out=self.root/'drift';self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),1)
    def test_accepted_timeout_is_get_only_recoverable_and_never_readmitted(self):
        self.fake.complete=False
        with patch.object(core.time,'monotonic',side_effect=iter(range(100))):self.assertEqual(self.invoke()[0],2)
        self.assertEqual(len(self.fake.posts),1);self.fake.complete=True;self.assertEqual(self.invoke('--resume-read-only')[0],2);self.assertEqual(len(self.fake.posts),1)
        self.assertEqual(self.invoke()[0],0);self.assertEqual(len(self.fake.posts),5)
    def test_plan_or_source_identity_drift_cannot_repin_cursor(self):
        self.assertEqual(self.invoke()[0],0);before=len(self.fake.posts);plan=core.json_read(self.plan);plan['bounds']['comparisonAbsoluteTolerance']['mae']=.01;self.write(plan);self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),before)
        self.out=self.root/'wrong-source';plan['runs'][0]['geometryReceiptSha256']='f'*64;self.write(plan);self.assertEqual(self.invoke()[0],1);self.assertEqual(len(self.fake.posts),before)
    def test_changed_fields_are_verified_not_documentary(self):
        plan=plan_for(self.fake);plan['runs'][1]['trainingPolicy']['seed']=99;self.write(plan);self.assertEqual(self.invoke()[0],1);self.assertEqual(self.fake.posts,[])


if __name__=='__main__':unittest.main()
