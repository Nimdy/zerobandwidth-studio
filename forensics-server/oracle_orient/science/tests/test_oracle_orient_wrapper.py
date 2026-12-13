"""Actual numerical child, toy TRAIN images, explicit CPU/native facades only."""
import contextlib
import copy
import importlib.util
import json
import math
import os
import shutil
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch
import numpy as np

ROOT=pathlib.Path(__file__).resolve().parents[3]
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
base=load('oracle_capacity_fixture',ROOT/'capacity/science/tests/test_capacity.py')
d=load('oracle_wrapper_tested',pathlib.Path(__file__).parents[1]/'oracle_orient.py')
real=base.real


class Fixture(base.Fixture):
    def __init__(self,directory):
        super().__init__(directory,4096)
        self.criteria.pop('capacityLevels');self.criteria.pop('capacityDiagnosticSha256')
        self.geometry={'schema':'forensic-oracle-init-geometry/v1',
            'provenance':{'fixtureId':'controlled-arc-d2/20261002','sceneArtifactId':'88db3f70-8525-4ce7-9d66-a5e0d0819946',
              'sceneDefinitionSha256':'6b33247993e587ce8b439173eab2f2a20693e7cbc900fffc4b1096dea16c9de5'},
            'coordinateConvention':d.COORDINATES,'orderedSurfaces':[{'surfaceId':i,'origin':[-1.,-1.,3.+0.25*i],
                'u':[2.,0.,0.],'v':[0.,-2.,0.]} for i in range(16)]}
        self.geometry_file=self.directory/'toy-geometry.json';self.geometry_file.write_bytes(d.encoded(self.geometry))
        self.geometry_sha=d.file_sha(self.geometry_file)
        self.criteria.update(schema='forensic-spatial-oracle-orient-science/v1',experimentId=d.EXPERIMENT_ID,
            oracleOrientDiagnosticSha256=self.native_sha,geometryImplementationSha256=d.file_sha(d.geometry.__file__),observationSteps=list(range(1,1001)),historicalObservationSteps=list(d.OBSERVATION_STEPS),
            design=d.DESIGN,geometrySha256=self.geometry_sha)
        # Training-only criterion: no evaluation-camera catalogue in its grants.
        self.render_views=self.criteria.pop('renderViews')
        original_raster=self.gsplat.rasterization
        def raster(*args,**kwargs):
            rgb,alpha,_=original_raster(*args,**kwargs)
            return rgb,alpha,{'radii':real.ones((1,4096,2),dtype=real.int32)}
        self.gsplat.rasterization=raster
        def reduce(p,w,offsets,order):
            self.calls['reduce']+=1
            return real.from_numpy(self.helper.cpu_reduce(p.numpy(),w.numpy(),offsets.numpy(),order.numpy()))
        self.diagnostic.deterministic_reduce=reduce
    def request(self,arm='control',index=0,preflight=False):
        req={'action':'oracle-orient-validate' if preflight else 'gaussian-train',
            'parameters':{'policy':dict(d.POLICY),'trainingSha256':self.criteria['trainingSha256'],
                'datasetSha256':self.criteria['datasetSha256'],'oracleOrient':{'experimentId':d.EXPERIMENT_ID,
                    'freezeSha256':'f'*64,'stage':'preflight' if preflight else 'train','arm':arm,'repeatIndex':index}}}
        if not preflight:req['gpuBudgetBytes']=8589934592
        return req
    def paths_for(self,_arm=None):
        return {**self.paths,self.geometry_sha:self.geometry_file}
    def patches(self):
        stack=contextlib.ExitStack();stack.enter_context(patch.dict(sys.modules,self.modules))
        for name,value in [('PRODUCTION_SHA',self.native_sha),('DIAGNOSTIC_SHA',self.native_sha),
                           ('GEOMETRY_SHA',self.geometry_sha),('WRAPPER_PINS',{name:self.native_sha for name in d.WRAPPER_PINS})]:
            stack.enter_context(patch.object(d,name,value))
        stack.enter_context(patch.object(d,'helpers',return_value=self.helper));return stack
    def run(self,out,req=None,preflight=None):
        req=req or self.request();out.mkdir()
        return d.run_training(req,self.paths_for(),out,
            diagnostic=self.diagnostic,criteria=self.criteria,build_manifest=self.build,child=self.child,
            torch=self.torch,gsplat=self.gsplat,reference=self.reference,preflight_scientific_sha256=preflight)


def outputs(out):
    report=json.loads((out/'oracle-orient-training.json').read_bytes())
    witness=json.loads((out/'oracle-orient-witness.json').read_bytes())
    rows=[r for i in range(10) for r in json.loads((out/f'oracle-orient-observations-{i:02d}.json').read_bytes())]
    arrays=dict(np.load(out/'oracle-orient-arrays.npz',allow_pickle=False))
    return report,witness,rows,arrays


class WrapperTests(unittest.TestCase):
    def test_full_toy_preflight_control_orient_repeat_and_renders(self):
        with tempfile.TemporaryDirectory(prefix='oracle-toy-wrapper-') as temp:
            f=Fixture(temp);originals={n:getattr(f.child,n) for n in d.FUNCTIONS};preflights=[];results=[]
            with f.patches():
                for index in range(2):
                    out=f.directory/f'preflight{index}';out.mkdir();req=f.request('orient',index,True)
                    original_read=pathlib.Path.read_bytes;original_open=pathlib.Path.open
                    def forbid_read(path,*args,**kwargs):
                        if path.is_relative_to(out):raise AssertionError('CPU output read is forbidden')
                        return original_read(path,*args,**kwargs)
                    def forbid_open(path,mode='r',*args,**kwargs):
                        if path.is_relative_to(out) and ('r' in mode or '+' in mode):raise AssertionError('CPU output read is forbidden')
                        return original_open(path,mode,*args,**kwargs)
                    with patch.object(pathlib.Path,'read_bytes',forbid_read),patch.object(pathlib.Path,'open',forbid_open):
                        d.run_preflight(req,f.paths_for(),out,criteria=f.criteria,child=f.child)
                    self.assertEqual(len(list(out.iterdir())),3)
                    report=json.loads((out/'oracle-orient-preflight.json').read_bytes());witness=json.loads((out/'oracle-orient-witness.json').read_bytes())
                    arrays=dict(np.load(out/'oracle-orient-arrays.npz',allow_pickle=False))
                    self.assertTrue(d.validate_preflight_outputs(req,report,witness,arrays)['complete']);preflights.append(report)
                    self.assertFalse(report['trainingPerformed']);self.assertEqual(report['completeIterations'],0)
                    self.assertTrue(report['geometryReadThisStage']);self.assertFalse(report['productionInitializationEligible'])
                    self.assertFalse(report['nonPositionExact']);self.assertTrue(report['nonPositionExceptRotationsExact'])
                    self.assertTrue(d.sha(report['controlBridgeScientificSha256']))
                self.assertEqual(preflights[0]['initializationScientificSha256'],preflights[1]['initializationScientificSha256'])
                self.assertEqual((f.directory/'preflight0/oracle-orient-witness.json').read_bytes(),(f.directory/'preflight1/oracle-orient-witness.json').read_bytes())
                fingerprint=preflights[0]['initializationScientificSha256']
                control_bridge=preflights[0]['controlBridgeScientificSha256']
                self.assertNotEqual(fingerprint,control_bridge)
                before_calls=copy.deepcopy(f.calls)
                with patch.object(real.nn,'Parameter',side_effect=AssertionError('Parameter construction occurred')):
                    with self.assertRaisesRegex(ValueError,'BEFORE Parameter creation'):
                        f.run(f.directory/'bad-fingerprint',f.request('orient'),preflight='0'*64)
                self.assertEqual(f.calls,before_calls)
                for arm,index in [('control',0),('orient',0),('orient',1)]:
                    out=f.directory/f'{arm}{index}';req=f.request(arm,index)
                    f.run(out,req,preflight=fingerprint if arm=='orient' else control_bridge)
                    report,witness,rows,arrays=outputs(out);results.append((report,witness,rows,arrays))
                    self.assertTrue(d.validate_training_outputs(req,report,rows,witness,arrays)['complete'])
                    self.assertEqual(len(list(out.iterdir())),28)
                    self.assertTrue(witness['privilegedGeometryUsed'])
                    self.assertFalse(report['productionInitializationEligible'])
                    self.assertTrue(report['geometryReadThisStage'])
                    self.assertIn('arrays',report['initialization'])
                    self.assertEqual([r['iteration'] for r in rows],list(range(1,1001)))
                    self.assertEqual([r['iteration'] for r in report['nativeGates']],[1,501])
                    if arm=='orient':
                        self.assertEqual(report['initializationScientificSha256'],fingerprint)
                        self.assertEqual(witness['schema'],'forensic-spatial-oracle-orient-witness/v1')
                        self.assertFalse(report['nonPositionExact'])
                        self.assertEqual(report['controlBridgeScientificSha256'],control_bridge)
                        self.assertEqual(witness['controlBridgeScientificSha256'],control_bridge)
                    else:
                        self.assertEqual(report['initializationScientificSha256'],control_bridge)
                        self.assertEqual(witness['schema'],'forensic-spatial-oracle-init-witness/v1')
                        self.assertTrue(report['nonPositionExact'])
                    for mode in ('held-out','validation'):
                        statefile=out/'state-001000.json';state=json.loads(statefile.read_bytes());tensor=out/state['tensors']['basename']
                        paths={d.file_sha(statefile):statefile,d.file_sha(tensor):tensor};views=f.render_views[mode]
                        renderreq={'action':'spatial-render','gpuBudgetBytes':8589934592,'parameters':{
                            'stateSha256':d.file_sha(statefile),'datasetSha256':f.criteria['datasetSha256'],'views':views,
                            'policy':{'version':'spatial-render-policy/v1','mode':mode,'frameIds':[v['frameId'] for v in views],'camera':None,'background':[0,0,0]},
                            'oracleOrient':{**req['parameters']['oracleOrient'],'stage':'render','checkpoint':1000}}}
                        render=f.directory/f'render-{arm}{index}-{mode}';render.mkdir()
                        rc={**f.criteria,'allowedViews':views}
                        d.run_render(renderreq,paths,render,criteria=rc,build_manifest=f.build,child=f.child,torch=f.torch,gsplat=f.gsplat,reference=f.reference,diagnostic=f.diagnostic)
                        rr=json.loads((render/'oracle-orient-render.json').read_bytes());primary=json.loads((render/'render.json').read_bytes())
                        self.assertTrue(d.validate_render_outputs(renderreq,rr,primary)['complete'])
                        self.assertFalse(rr['geometryReadThisStage']);self.assertTrue(rr['privilegedGeometryUsed'])
                        self.assertFalse(primary['scientificQualification'])
                self.assertEqual(results[1][2],results[2][2]);self.assertNotEqual(results[0][2][0]['before'],results[1][2][0]['before'])
                self.assertEqual(results[0][0]['numpyRngAfterInitialization'],results[1][0]['numpyRngAfterInitialization'])
                for family in d.GROUPS:
                    if family!='rotations':self.assertEqual(results[0][0]['initial'][family],results[1][0]['initial'][family])
                self.assertNotEqual(results[0][0]['initial']['rotations'],results[1][0]['initial']['rotations'])
                c0,r0=results[0][3],results[1][3];hit=r0['surfaceIds']>=0
                self.assertTrue(hit.any());self.assertTrue((~hit).any())
                self.assertTrue(d.raw_equal(c0['actual_positions'],r0['actual_positions']))
                self.assertTrue(d.raw_equal(c0['actual_logScales'],r0['actual_logScales']))
                for family in d.GROUPS:
                    if family=='rotations':continue
                    self.assertTrue(d.raw_equal(c0['actual_'+family],r0['actual_'+family]))
                    self.assertTrue(d.raw_equal(c0['baseline_'+family],r0['baseline_'+family]))
                self.assertTrue(d.raw_equal(c0['actual_rotations'],c0['baseline_rotations']))
                self.assertTrue(d.raw_equal(c0['actual_rotations'][~hit],r0['actual_rotations'][~hit]))
                self.assertTrue(d.raw_equal(c0['actual_logScales'],c0['baseline_logScales']))
                for i in np.flatnonzero(hit):
                    expected,_,_=d.quaternion_from_normal(tuple(float(r0['unitNormals'][i,j]) for j in range(3)))
                    self.assertTrue(d.raw_equal(r0['actual_rotations'][i],expected))
                    self.assertEqual(int(r0['orientationApplied'][i]),1)
                for name in ['initial.npz',*[f'{kind}-{step:06d}.npz' for step in (500,1000) for kind in ('gaussians','optimizer','rng')]]:
                    with np.load(f.directory/'orient0'/name,allow_pickle=False) as a,np.load(f.directory/'orient1'/name,allow_pickle=False) as b:
                        self.assertEqual(set(a),set(b));self.assertTrue(all(d.raw_equal(a[k],b[k]) for k in a))
                self.assertEqual(f.calls['collect'],3006);self.assertEqual(f.calls['projection'],3000);self.assertEqual(f.calls['raster'],0)
                self.assertTrue(all(getattr(f.child,n) is v for n,v in originals.items()));self.assertFalse(real.cuda.is_initialized())
                if os.environ.get('ORACLE_ORIENT_TOY_OUTPUT'):
                    target=pathlib.Path(os.environ['ORACLE_ORIENT_TOY_OUTPUT']);target.mkdir(parents=True,exist_ok=False)
                    for name in ['preflight0','preflight1','control0','orient0','orient1',*[f'render-{arm}{i}-{mode}' for arm,i in [('control',0),('orient',0),('orient',1)] for mode in ('held-out','validation')]]:
                        shutil.copytree(f.directory/name,target/name)
                    (target/'MODELED-CPU-PROVENANCE.json').write_bytes(d.encoded({'scientificEvidence':False,'gpuExecuted':False,'toyImagesAndGeometry':True,
                        'sourceSha256':d.file_sha(d.__file__),'geometryImplementationSha256':d.file_sha(d.geometry.__file__),
                        'criteria':f.criteria,'buildManifest':f.build,'reference':f.reference,'training':f.training,
                        'geometry':f.geometry}))

    def test_closed_grants_recipe_leak_and_identity_refuse_before_initialization(self):
        with tempfile.TemporaryDirectory(prefix='oracle-toy-guards-') as temp:
            f=Fixture(temp)
            with f.patches():
                for mutate in (lambda c:c.update(renderViews={}),lambda c:c.update(unexpectedField={'frame11':'forbidden'}),lambda c:c.update(geometryImplementationSha256='0'*64),
                               lambda c:c['policy'].update(iterations=1001)):
                    criteria=copy.deepcopy(f.criteria);mutate(criteria)
                    with self.assertRaises(ValueError):d.validate_request(f.request(),criteria,'gaussian-train')
                with self.assertRaisesRegex(ValueError,'read closure'):
                    d.training_inputs(f.paths_for(),f.criteria,f.child,False)
                with self.assertRaisesRegex(ValueError,'read closure'):
                    d.training_inputs(f.paths,f.criteria,f.child,True)
                bad=copy.deepcopy(f.geometry);bad['orderedSurfaces'][0]['textureSeed']=7
                with self.assertRaises(ValueError):d.validate_geometry(bad)
                bad=f.request('control',0,True)
                with self.assertRaises(ValueError):d.validate_request(bad,f.criteria,'oracle-orient-validate')
                self.assertEqual(f.calls['collect'],0);self.assertFalse(real.cuda.is_initialized())


if __name__=='__main__':unittest.main()
