"""Numerical contracts and actual counterexamples to split/metric mistakes."""
import copy
import math
import pathlib
import sys
import tempfile
import unittest
import numpy as np
from PIL import Image

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from spatial_dataset import COORDINATES,freeze_dataset,digest
from spatial_math import camera_matrices,project,unproject,included_mask,measure_images,localize_residual
import spatial_child
import spatial_io


def camera(i=0):
    c,s=math.cos(.4),math.sin(.4);r=np.array([[c,0,s],[0,1,0],[-s,0,c]]);center=np.array([2.+float(i),-1.,.3])
    return {'model':'PINHOLE','params':[40.,45.,16.,16.],'worldToCameraR':r.tolist(),'worldToCameraT':(-r@center).tolist(),'center':center.tolist()}


def fixture():
    frames=[]
    for i in range(6):
        frame={'id':f'frame-{i}','state':'registered','camera':{**camera(i),'trackCount':91,'reprojectionRmsPx':.12,'intrinsicsSource':{'status':'known','source':'test','uncertainty':'test'}},'sourceEvidenceId':'fixture','streamIndex':0,'decodedOrdinal':i,'nativeSha256':f'{i+1:064x}','displayProxySha256':f'{i+11:064x}','pts':str(i),'timeBaseNumerator':'1','timeBaseDenominator':'12','width':32,'height':32,'features':[{'heldoutDerived':'must not escape'}],'reasons':[]}
        frame['sourceIdentity']={k:copy.deepcopy(v) for k,v in frame.items() if k not in ('camera','features','reasons')};frame['sourceIdentity']['statistics']={'heldoutDerived':'must not escape'};frames.append(frame)
    geometry={'schema':'forensic-geometry/v1','coordinateSystem':COORDINATES,'support':{'rotationOnly':False,'staticSceneSupport':'supported','connectedComponents':1,'intrinsicsStable':True,'degeneracies':[]},'frames':frames,'points':[{'xyz':[99,88,77]}]}
    policy={'version':'spatial-dataset-policy/v1','trainFrameIds':['frame-0','frame-1','frame-2'],'validationFrameIds':['frame-3'],'heldOutFrameIds':['frame-4','frame-5'],'seed':41,'masks':[]}
    return geometry,policy


class SpatialScience(unittest.TestCase):
    def test_frozen_training_has_no_all_view_geometry_or_statistics(self):
        geometry,policy=fixture();dataset,training=freeze_dataset(geometry,'a'*64,'receipt',policy)
        self.assertEqual(training['datasetSha256'],digest(dataset));self.assertEqual([f['frameId'] for f in training['frames']],policy['trainFrameIds'])
        self.assertNotIn('points',training);self.assertNotIn('sourceIdentity',training['frames'][0]);self.assertNotIn('statistics',training['frames'][0]);self.assertNotIn('trackCount',training['frames'][0]['camera'])
        # Hold camera solution fixed, change ALL withheld content/metadata and
        # full-view sparse points. Allowed training observation bytes stay exact.
        changed=copy.deepcopy(geometry);changed['frames'][4]['displayProxySha256']='f'*64;changed['frames'][4]['sourceIdentity']['statistics']={'different':True};changed['points']=[{'xyz':[-1,-2,-3]}]
        _,second=freeze_dataset(changed,'b'*64,'receipt',policy)
        for key in ('frames','seed','initialization','coordinateSystem','scope'):self.assertEqual(training[key],second[key])
        self.assertNotEqual(training['datasetSha256'],second['datasetSha256'])

    def test_overlap_omission_and_both_native_and_display_leakage_refuse(self):
        geometry,policy=fixture()
        for mutate in (lambda g,p:p['heldOutFrameIds'].append('frame-0'),lambda g,p:p['heldOutFrameIds'].pop(),lambda g,p:g['frames'][4].update(nativeSha256=g['frames'][0]['nativeSha256']),lambda g,p:g['frames'][4].update(displayProxySha256=g['frames'][0]['displayProxySha256'])):
            g,p=copy.deepcopy(geometry),copy.deepcopy(policy);mutate(g,p)
            with self.assertRaises(ValueError):freeze_dataset(g,'a'*64,'receipt',p)

    def test_uncertain_geometry_is_not_promoted_by_training(self):
        geometry,policy=fixture()
        for update in ({'rotationOnly':True},{'staticSceneSupport':'unknown'},{'connectedComponents':2},{'intrinsicsStable':False},{'degeneracies':['planar']}):
            g=copy.deepcopy(geometry);g['support'].update(update)
            with self.assertRaisesRegex(ValueError,'UNKNOWN'):freeze_dataset(g,'a'*64,'receipt',policy)

    def test_camera_roundtrip_preserves_origin_axes_and_relative_depth(self):
        c=camera();pixels=np.array([[.5,.5],[16.,16.],[31.5,31.5],[20.,7.]])
        depths=np.array([2.,3.,4.,5.]);world=unproject(c,pixels,depths);actual,positive=project(c,world)
        np.testing.assert_allclose(actual,pixels,atol=1e-12);self.assertTrue(positive.all())
        _,v=camera_matrices(c);local=world@v[:3,:3].T+v[:3,3];np.testing.assert_allclose(local[:,2],depths,atol=1e-12)
        self.assertLess(local[0,0],0);self.assertLess(local[0,1],0)
        broken=copy.deepcopy(c);broken['worldToCameraT']=c['center']
        with self.assertRaises(ValueError):camera_matrices(broken)

    def test_metrics_known_constant_and_exact_match_are_finite_json(self):
        source=np.full((32,32,3),51,np.uint8);prediction=np.full_like(source,102)
        metrics,_,_=measure_images(source,prediction,[]);m=metrics['included']
        self.assertAlmostEqual(m['mse'],.04,places=14);self.assertAlmostEqual(m['psnrDb'],-10*math.log10(.04),places=12)
        self.assertAlmostEqual(m['ssim'],(2*.2*.4+.0001)/(.2**2+.4**2+.0001),places=10)
        self.assertAlmostEqual(m['edgeMae'],0,places=14)
        exact,_,_=measure_images(source,source,[]);self.assertTrue(exact['included']['perfect']);self.assertIsNone(exact['included']['psnrDb']);self.assertAlmostEqual(exact['included']['ssim'],1,places=12)

    def test_local_failure_survives_mean_and_mask_windows_do_not_leak(self):
        source=np.zeros((32,32,3),np.uint8);prediction=source.copy();prediction[:8,:8]=255
        metrics,_,mask=measure_images(source,prediction,[{'x':0,'y':0,'width':.25,'height':.25}])
        self.assertEqual(metrics['unmasked']['maxResidual'],1);self.assertTrue(metrics['included']['perfect']);self.assertEqual(metrics['excluded']['mae'],1)
        self.assertEqual(metrics['regions'][0]['unmasked']['mae'],1);self.assertEqual(metrics['regions'][0]['included']['status'],'unavailable')
        self.assertAlmostEqual(metrics['included']['ssim'],1,places=10);self.assertEqual(int(mask.sum()),32**2-64)
        empty,_,_=measure_images(source,prediction,[{'x':0,'y':0,'width':1,'height':1}]);self.assertEqual(empty['included']['status'],'unavailable');self.assertIsNone(empty['included']['mse'])

    def test_mask_pixel_centers_and_model_depth_localization(self):
        mask=included_mask(4,4,[{'x':0,'y':0,'width':.125,'height':1}]);self.assertTrue(mask.all(),'.125 boundary excludes pixel center under half-open convention')
        residual=np.zeros((32,32));residual[15,17]=.7;depth=np.full((32,32),2.);alpha=np.ones((32,32));included=np.ones((32,32),bool)
        result=localize_residual(camera(),residual,included,depth,alpha,.25);self.assertEqual(len(result['cells']),1);self.assertEqual(result['cells'][0]['count'],1)
        world=unproject(camera(),[[17.5,15.5]],[2.])[0];self.assertEqual(result['cells'][0]['key'],np.floor(world/.25).astype(int).tolist())
        alpha[15,17]=.1;result=localize_residual(camera(),residual,included,depth,alpha,.25);self.assertEqual(result['cells'],[]);self.assertEqual(result['unsupportedHighResidualPixels'],1)

    def test_cpu_evaluation_preserves_artifact_bytes_and_repeated_view_is_not_support(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory);inputs=root/'inputs';out=root/'output';inputs.mkdir();out.mkdir()
            source=inputs/'source.png';prediction=inputs/'prediction.png';layers=inputs/'layers.npz'
            a=np.zeros((32,32,3),np.uint8);a[12:20,12:20]=255;Image.fromarray(a).save(source);Image.fromarray(np.zeros_like(a)).save(prediction);np.savez_compressed(layers,depth=np.full((32,32),2,np.float32),alpha=np.ones((32,32),np.float32))
            ref=lambda p,m:spatial_io.blob(p,m)
            source_ref=ref(source,'image/png');prediction_ref=ref(prediction,'image/png');layer_ref=ref(layers,'application/x-npz')
            view={'frameId':'frame-4','split':'held-out','width':32,'height':32,'camera':camera(),'rgb':prediction_ref,'layers':layer_ref}
            render={'schema':'forensic-spatial-render/v1','datasetSha256':'a'*64,'stateSha256':'b'*64,'label':'reconstructed-synthesized-view','gaussianCount':100,'localizationCellSize':.5,'views':[view]}
            render_file=inputs/'render.json';spatial_io.write_json(render_file,render);render_ref=ref(render_file,'application/json')
            paths={r['sha256']:p for r,p in [(source_ref,source),(prediction_ref,prediction),(layer_ref,layers),(render_ref,render_file)]}
            counts={'registered':6,'train':3,'validation':1,'heldOut':2,'rejected':0}
            params={'renderSha256':render_ref['sha256'],'datasetSha256':'a'*64,'policy':{'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4},'datasetCounts':counts,'targets':[{'frameId':'frame-4','targetSha256':source_ref['sha256'],'masks':[]}]}
            spatial_child.evaluate({'parameters':params},paths,out);evaluation=spatial_io.read_json(out/'evaluation.json');v=evaluation['views'][0]
            self.assertEqual(v['targetSha256'],source_ref['sha256']);self.assertEqual(v['predictionSha256'],prediction_ref['sha256']);self.assertEqual(v['metrics']['included']['mae'],1/16)
            for key in ('residual','mask','residualValues','localization'):
                artifact=v[key];self.assertEqual(ref(out/artifact['basename'],artifact['mediaType']),artifact)
            values=spatial_io.load_arrays(out/v['residualValues']['basename']);self.assertEqual(float(values['residual'].max()),1)
            evaluation_ref=ref(out/'evaluation.json','application/json');scene_paths={evaluation_ref['sha256']:out/'evaluation.json',v['localization']['sha256']:out/v['localization']['basename']}
            scene_params={'evaluationSha256s':[evaluation_ref['sha256']],'datasetSha256':'a'*64,'policy':{'version':'scene-consistency-policy/v1','thresholds':'descriptive-v1'}}
            spatial_child.consistency({'parameters':scene_params},scene_paths,out);scene=spatial_io.read_json(out/'consistency.json')
            self.assertEqual(scene['observations']['persistentRegionCount'],0);self.assertEqual(scene['staticScene']['status'],'not-established')
            # A repeated evaluation of the same state/frame cannot manufacture
            # a multi-view persistent region by double counting.
            scene_params['evaluationSha256s'].append(evaluation_ref['sha256'])
            with self.assertRaisesRegex(ValueError,'not independent'):spatial_child.consistency({'parameters':scene_params},scene_paths,out)

    def test_no_counterfactual_truth_and_no_unsafe_npz_deserialization(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory);path=root/'objects.npz';np.savez_compressed(path,objects=np.array([{'payload':'not executed'}],object))
            with self.assertRaises(ValueError):spatial_io.load_arrays(path)
            render={'schema':'forensic-spatial-render/v1','datasetSha256':'a'*64,'label':'reconstructed-synthesized-view','views':[{'frameId':None,'split':'counterfactual'}]};spatial_io.write_json(root/'render.json',render)
            params={'renderSha256':'r','datasetSha256':'a'*64,'policy':{'version':'spatial-evaluation-policy/v1','metrics':'rgb-unit-range-v1','regionGrid':4},'targets':[]}
            with self.assertRaisesRegex(ValueError,'counterfactuals'):spatial_child.evaluate({'parameters':params},{'r':root/'render.json'},root)

if __name__=='__main__':unittest.main()
