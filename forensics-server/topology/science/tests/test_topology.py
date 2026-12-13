"""CPU-only engineering rehearsal. No CUDA/network/runtime execution or evidence.

The actual frozen numerical child runs under explicit CPU Torch/native facades;
these tests establish wrapper control flow, not native scientific performance.
"""
import contextlib
import copy
import importlib.util
import json
import pathlib
import os
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

ROOT=pathlib.Path(__file__).resolve().parents[3]
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
base=load('topology_capacity_cpu_fixture',ROOT/'capacity/science/tests/test_capacity.py')
d=load('topology_tested',pathlib.Path(__file__).parents[1]/'topology.py')
real=base.real

class Fixture(base.Fixture):
    def __init__(self,directory):
        super().__init__(directory,4096)
        self.criteria.pop('capacityLevels');self.criteria.pop('capacityDiagnosticSha256')
        if os.environ.get('TOPOLOGY_REHEARSAL_PROJECTION'):
            actual=json.loads(pathlib.Path(os.environ['TOPOLOGY_REHEARSAL_PROJECTION']).read_bytes())
            oldids=list(self.criteria['trainFrameIds']);oldsha=self.criteria['trainingSha256']
            for fixture,frame in zip(self.training['frames'],actual['frames']):
                fixture['frameId']=frame['frameId'];fixture['sourceEvidenceId']=frame['sourceEvidenceId']
            self.training_file.write_bytes(d.encoded(self.training));newsha=d.file_sha(self.training_file)
            self.paths.pop(oldsha);self.paths[newsha]=self.training_file;self.criteria['trainingSha256']=newsha
            self.criteria['trainFrameIds']=[f['frameId'] for f in self.training['frames']]
            remap=dict(zip(oldids,self.criteria['trainFrameIds']))
            self.criteria['pairedViewSequence']=[remap[i] for i in self.criteria['pairedViewSequence']]
        if os.environ.get('TOPOLOGY_REHEARSAL_FREEZE'):
            self.criteria['renderViews']=json.loads(pathlib.Path(os.environ['TOPOLOGY_REHEARSAL_FREEZE']).read_bytes())['science']['renderViews']

        self.criteria.update(schema='forensic-spatial-topology-science/v1',experimentId=d.EXPERIMENT_ID,
            topologyDiagnosticSha256=self.native_sha,observationSteps=list(range(1,1001)),historicalObservationSteps=list(d.OBSERVATION_STEPS),
            design={'designId':d.DESIGN_ID,'designSha256':d.DESIGN_SHA,'reportSha256':d.REPORT_SHA})
        original=self.gsplat.rasterization
        self.calls['forward']=0
        def raster(*args,**kwargs):
            self.calls['forward']+=1
            rgb,alpha,metadata=original(*args,**kwargs)
            return rgb,alpha,{'radii':real.ones((1,4096,2),dtype=real.int32)}
        self.gsplat.rasterization=raster
        def reduce(p,w,offsets,order):
            self.calls['reduce']+=1
            return real.from_numpy(self.helper.cpu_reduce(p.numpy(),w.numpy(),offsets.numpy(),order.numpy()))
        self.diagnostic.deterministic_reduce=reduce
    def request(self,arm='fixed',index=0,prefix=None):
        return {'action':'gaussian-train','gpuBudgetBytes':8589934592,'parameters':{'policy':dict(d.POLICY),
            'trainingSha256':self.criteria['trainingSha256'],'datasetSha256':self.criteria['datasetSha256'],
            'topology':{'experimentId':d.EXPERIMENT_ID,'freezeSha256':'f'*64,'stage':'train','arm':arm,'repeatIndex':index,'controlPrefixSha256':prefix}}}
    def patches(self):
        stack=contextlib.ExitStack();stack.enter_context(patch.dict(sys.modules,self.modules))
        for name,value in [('PRODUCTION_SHA',self.native_sha),('DIAGNOSTIC_SHA',self.native_sha),
                           ('WRAPPER_PINS',{name:self.native_sha for name in d.WRAPPER_PINS})]:stack.enter_context(patch.object(d,name,value))
        stack.enter_context(patch.object(d,'helpers',return_value=self.helper));return stack
    def run(self,out,request=None):
        out.mkdir();return d.run_training(request or self.request(),self.paths,out,diagnostic=self.diagnostic,
            criteria=self.criteria,build_manifest=self.build,child=self.child,torch=self.torch,gsplat=self.gsplat,reference=self.reference)


def state():
    result={'ids':np.arange(4096,dtype=np.uint64)}
    for i,name in enumerate(d.GROUPS):
        a=np.zeros(d.SHAPES[name],np.float32)
        if name=='positions':a[:,0]=np.arange(4096,dtype=np.float32)*4
        if name=='rotations':a[:,0]=1
        if name=='opacityLogits':a.fill(np.float32(-2))
        result[name]=a
        result[name+'_exp_avg']=np.arange(a.size,dtype=np.float32).reshape(a.shape)*np.float32(2**-20)
        result[name+'_exp_avg_sq']=np.arange(a.size,dtype=np.float32).reshape(a.shape)*np.float32(2**-18)
        result[name+'_step']=np.asarray(500,np.float32)
    return result

def sigmoid(a):return real.from_numpy(a.copy()).sigmoid().numpy()

def stat():return {'parentScore':np.ones(4096,np.float64),'donorNumerator':np.zeros(4096,np.uint64)}

def outputs(out):
    report=json.loads((out/'topology-training.json').read_bytes())
    rows=[row for i in range(10) for row in json.loads((out/f'topology-observations-{i:02d}.json').read_bytes())]
    event=json.loads((out/'topology-event.json').read_bytes())
    names=[r['basename'] for r in report['windows']+report['probes']+[report['event']['before'],report['event']['after']]]
    arrays={name:dict(np.load(out/name,allow_pickle=False)) for name in names}
    return report,rows,event,arrays

class PureTests(unittest.TestCase):
    def test_golden_transform_ten_replays_and_moment_inheritance(self):
        before=state();old={k:v.copy() for k,v in before.items()};fingerprints=[]
        for _ in range(10):
            after,receipt,candidates=d.propose_event({k:v.copy() for k,v in before.items()},stat(),sigmoid)
            self.assertEqual([r['parentId'] for r in receipt['mapping']],list(range(128)))
            self.assertEqual([r['donorId'] for r in receipt['mapping']],list(range(128,256)))
            np.testing.assert_array_equal(after['positions'][0],[-.5,0,0]);np.testing.assert_array_equal(after['positions'][128],[.5,0,0])
            self.assertEqual(after['logScales'][0,0].tobytes().hex(),'114b13be')
            self.assertEqual(after['opacityLogits'][0].tobytes().hex(),'ab6c2ec0')
            self.assertTrue(d.raw_equal(after['rotations'][0],before['rotations'][0]))
            self.assertTrue(d.raw_equal(after['positions_exp_avg'][128],before['positions_exp_avg'][0]))
            d.validate_transfer(before,after,receipt['mapping']);fingerprints.append(d.digest(receipt))
        self.assertEqual(len(set(fingerprints)),1)
        self.assertTrue(all(d.raw_equal(v,old[k]) for k,v in before.items()))
    def test_nonunit_quaternion_axis_tie_golden_bytes(self):
        before=state();before['positions'][0]=[1.25,-2.5,4];before['rotations'][0]=[1,2,3,4];before['logScales'][0]=[-1,.25,.25]
        c=d.split_candidates(before,sigmoid)
        # Closed scalar graph yields y-axis (y/z raw-scale tie) and the rotation
        # column (-2/15,-1/3,14/15); these binary32 literals are pinned pre-run.
        self.assertEqual(c['candidateCenters'][0].tobytes().hex(),'010b953fc14d12c083a65940fff4aa3f3fb22dc0be2c9340')
        self.assertEqual(c['candidateMajorLogScale'][0].tobytes().hex(),'df69d93d')
        self.assertEqual(c['candidateOpacityLogits'][0].tobytes().hex(),'ab6c2ec0')
        self.assertEqual(c['candidateAxes'][0],1)
        cutoff=np.float32(1)/np.float32(255)
        self.assertEqual(d.split_candidates(before,lambda a:np.full(a.shape,cutoff,np.float32))['candidateEligible'][0],0)
        self.assertEqual(d.split_candidates(before,lambda a:np.full(a.shape,np.nextafter(cutoff,np.float32(1)),np.float32))['candidateEligible'][0],1)
        self.assertEqual(before['rotations'][0].tolist(),[1,2,3,4])
    def test_axes_quaternion_rounding_eligibility_and_fail_closed(self):
        before=state();before['logScales'][0]=[0,1,1]
        cand=d.split_candidates(before,sigmoid);self.assertEqual(cand['candidateAxes'][0],1)
        before['rotations'][0]=[0,0,0,0];self.assertEqual(d.split_candidates(before,sigmoid)['candidateEligible'][0],0)
        before=state();before['positions'][:]=np.float32(1e30)
        with self.assertRaisesRegex(ValueError,'INFEASIBLE'):d.propose_event(before,stat(),sigmoid)
        before=state();before['opacityLogits'][:]=np.float32(-12)
        with self.assertRaisesRegex(ValueError,'INFEASIBLE'):d.propose_event(before,stat(),sigmoid)
        before=state();s=stat();s['parentScore'][:]=0
        with self.assertRaisesRegex(ValueError,'INFEASIBLE'):d.propose_event(before,s,sigmoid)
        before=state();before['positions_exp_avg_sq'][0,0]=-1
        with self.assertRaisesRegex(ValueError,'negative'):d.propose_event(before,stat(),sigmoid)
    def test_statistics_exact_common_denominator_and_survivor_mutation(self):
        views=np.repeat(np.arange(7,dtype=np.int64),d.WINDOW_COUNTS)
        g=np.zeros((250,4096,3),np.float32);g[:,:,0]=2;g[:,:,1]=3;g[:,:,2]=4
        a=np.zeros((250,4096),np.uint16);a[:,0]=6144;a[:,1]=1
        s=d.scores(g,a,views);np.testing.assert_array_equal(s['parentScore'],29)
        self.assertEqual(int(s['donorNumerator'][0]),7*6144*69233010)
        self.assertEqual(int(s['donorNumerator'][1]),7*69233010)
        before=state();after,r,_=d.propose_event(before,s,sigmoid);after['positions'][4095,0]+=1
        with self.assertRaisesRegex(ValueError,'survivor'):d.validate_transfer(before,after,r['mapping'])
        a[0,0]=6145
        with self.assertRaises(ValueError):d.scores(g,a,views)

class WrapperTests(unittest.TestCase):
    def test_full_fixed_adaptive_repeat_render_and_output_guards(self):
        with tempfile.TemporaryDirectory(prefix='topology-cpu-full-') as directory:
            f=Fixture(directory);functions={n:getattr(f.child,n) for n in d.FUNCTIONS};metadata=f.child.dataset_tools,f.child.LIMITATIONS,f.child.io
            results=[]
            with f.patches():
                prefix=None
                for arm,index in [('fixed',0),('adaptive',0),('adaptive',1)]:
                    req=f.request(arm,index,prefix);out=f.directory/(arm+str(index));f.run(out,req)
                    report,rows,event,arrays=outputs(out);results.append((report,rows,event,arrays))
                    self.assertTrue(d.validate_training_outputs(req,report,rows,event,arrays)['complete'])
                    self.assertEqual(len(list(out.iterdir())),46)
                    self.assertEqual(len(rows),1000);self.assertEqual([g['iteration'] for g in report['nativeGates']],[1,501])
                    self.assertEqual(event['controlPrefixMaterial']['observationsSha256'],d.digest(rows[:500]))
                    self.assertTrue(event['identityPreserved']);self.assertEqual(len(event['probeMetadata']),14)
                    self.assertLess(max(p.stat().st_size for p in out.glob('topology-*')),5*1024**2)
                    self.assertEqual(report['pairedViewRngApplied'],False)
                    prefix=report['controlPrefixSha256']
                    self.assertEqual(report['numpyRngAfterInitialization'],report['naturalNumpyRngAfterInitialization'])
                    history=json.loads((out/'training-history.json').read_bytes())
                    self.assertEqual(history['densityHistory'][0]['reason'],'initial-fixed4096')
                    self.assertEqual(history['densityHistory'][1]['split'],128 if arm=='adaptive' else 0)
                    statefile=out/'state-001000.json';sv=json.loads(statefile.read_bytes());tensor=out/sv['tensors']['basename']
                    paths={d.file_sha(statefile):statefile,d.file_sha(tensor):tensor}
                    mode='validation' if index==0 else 'held-out';views=f.criteria['renderViews'][mode]
                    renderreq={'action':'spatial-render','gpuBudgetBytes':8589934592,'parameters':{'stateSha256':d.file_sha(statefile),'datasetSha256':f.criteria['datasetSha256'],'views':views,
                        'policy':{'version':'spatial-render-policy/v1','mode':mode,'frameIds':[v['frameId'] for v in views],'camera':None,'background':[0,0,0]},
                        'topology':{**req['parameters']['topology'],'stage':'render','checkpoint':1000}}}
                    render=f.directory/('render'+arm+str(index));render.mkdir()
                    d.run_render(renderreq,paths,render,criteria=f.criteria,build_manifest=f.build,child=f.child,torch=f.torch,gsplat=f.gsplat,reference=f.reference,diagnostic=f.diagnostic)
                    mutant=copy.deepcopy(event);mutant['controlPrefixMaterial']['observationsSha256']='0'*64
                    with self.assertRaises(ValueError):d.validate_training_outputs(req,report,rows,mutant,arrays)
                self.assertEqual(results[0][1][:500],results[1][1][:500]);self.assertEqual(results[1][1],results[2][1])
                self.assertNotEqual(results[0][1][500]['before'],results[1][1][500]['before'])
                self.assertEqual(f.calls['collect'],3006);self.assertEqual(f.calls['projection'],3000);self.assertEqual(f.calls['raster'],0)
                self.assertEqual(f.calls['forward'],3000+42+6)
                self.assertEqual((f.child.dataset_tools,f.child.LIMITATIONS,f.child.io),metadata)
                self.assertTrue(all(getattr(f.child,n) is v for n,v in functions.items()));self.assertFalse(real.cuda.is_initialized())
                # The earlier fixed4096 wrapper is a separate unchanged observer;
                # comparing its full tensors/sequence proves the new C0 event is observational.
                baseline=f.directory/'unobserved-topology-baseline';baseline.mkdir()
                oldcriteria=copy.deepcopy(f.criteria)
                oldcriteria.update(schema='forensic-spatial-capacity-science/v1',experimentId=base.d.EXPERIMENT_ID,
                    observationSteps=list(base.d.OBSERVATION_STEPS),capacityLevels=list(base.d.CAPACITY_LEVELS),capacityDiagnosticSha256=f.native_sha)
                oldreq={'action':'gaussian-train','gpuBudgetBytes':8589934592,'parameters':{'policy':dict(d.POLICY),
                    'trainingSha256':f.criteria['trainingSha256'],'datasetSha256':f.criteria['datasetSha256'],
                    'capacity':{'experimentId':base.d.EXPERIMENT_ID,'freezeSha256':'f'*64,'stage':'train','gaussianCount':4096,'repeatIndex':0}}}
                with base.Fixture.patches(f):
                    base.d.run_training(oldreq,f.paths,baseline,diagnostic=f.diagnostic,criteria=oldcriteria,build_manifest=f.build,
                        child=f.child,torch=f.torch,gsplat=f.gsplat,reference=f.reference)
                oldrows=json.loads((baseline/'capacity-observations.json').read_bytes())
                self.assertEqual(oldrows,[results[0][1][i-1] for i in d.OBSERVATION_STEPS])
                for name in ['initial.npz',*[f'{kind}-{step:06d}.npz' for step in (500,1000) for kind in ('gaussians','optimizer','rng')]]:
                    with np.load(baseline/name,allow_pickle=False) as a,np.load(f.directory/'fixed0'/name,allow_pickle=False) as b:
                        self.assertEqual(set(a),set(b));self.assertTrue(all(d.raw_equal(a[k],b[k]) for k in a))
                oldhistory=json.loads((baseline/'training-history.json').read_bytes())
                self.assertEqual([{k:r[k] for k in ('iteration','frameId','loss','gaussianCount')} for r in oldhistory['iterations']],
                    [{k:r[k] for k in ('iteration','frameId','loss','gaussianCount')} for r in results[0][1]])
                if os.environ.get('TOPOLOGY_REHEARSAL_OUTPUT'):
                    destination=pathlib.Path(os.environ['TOPOLOGY_REHEARSAL_OUTPUT']);destination.mkdir(parents=True,exist_ok=False)
                    for name in ('fixed0','adaptive0','adaptive1','renderfixed0','renderadaptive0','renderadaptive1'):
                        shutil.copytree(f.directory/name,destination/name)
                    (destination/'MODELED-CPU-PROVENANCE.json').write_bytes(d.encoded({'gpuExecuted':False,'scientificEvidence':False,
                        'description':'Frozen child with modeled CPU raster/projection/reducer; engineering outputs only',
                        'criteria':f.criteria,'buildManifest':f.build,'reference':f.reference,
                        'oracleSha256':d.file_sha(d.__file__),'testSha256':d.file_sha(__file__),
                        'training':f.training,'sources':{name:d.file_sha(getattr(f,name)) for name in ('training_file','native_file')}}))
    def test_prefix_mismatch_stops_before_commit_and_restores(self):
        with tempfile.TemporaryDirectory(prefix='topology-cpu-stop-') as directory:
            f=Fixture(directory);functions={n:getattr(f.child,n) for n in d.FUNCTIONS};out=f.directory/'stopped'
            with f.patches(),self.assertRaisesRegex(ValueError,'BEFORE adaptive'):
                f.run(out,f.request('adaptive',0,'0'*64))
            self.assertTrue((out/'checkpoint-000500.json').exists());self.assertFalse((out/'topology-event.json').exists())
            self.assertEqual(f.calls['collect'],501);self.assertEqual(f.calls['projection'],500)
            self.assertTrue(all(getattr(f.child,n) is v for n,v in functions.items()));self.assertFalse(real.cuda.is_initialized())
    def test_scope_and_nonfinite_guards(self):
        with tempfile.TemporaryDirectory(prefix='topology-cpu-guards-') as directory:
            f=Fixture(directory)
            with f.patches():
                for key,value in [('iterations',2000),('initialGaussians',8192),('seed',8),('learningRate',.01)]:
                    req=f.request();req['parameters']['policy'][key]=value
                    with self.assertRaises(ValueError):d.validate_request(req,f.criteria,'gaussian-train')
                f.fail_nonfinite=True
                with self.assertRaisesRegex(ValueError,'nonfinite|Non-finite|parity'):
                    f.run(f.directory/'nonfinite')
                self.assertFalse((f.directory/'nonfinite/topology-training.json').exists())
                self.assertFalse(real.cuda.is_initialized())

if __name__=='__main__':unittest.main()
