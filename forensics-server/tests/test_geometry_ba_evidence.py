"""Actual BA record orchestration with an injected solver mutation, no weights."""
import ast
import hashlib
import json
import math
import pathlib
import types
import unittest
import numpy as np

ROOT=pathlib.Path(__file__).resolve().parents[1]
class Pose:
    rotation=types.SimpleNamespace(matrix=lambda:np.eye(3))
    translation=np.zeros(3)
    def __mul__(self,point):return np.asarray(point)
class Camera:
    model='PINHOLE';width=64;height=64
    def __init__(self):self.params=np.array([10.,10.,0.,0.])
    def img_from_cam(self,point):
        if point[0]==3:return np.array([float('nan'),0])
        return self.params[:2]*point[:2]/point[2]+self.params[2:]
def reconstruction():
    camera=Camera();image=types.SimpleNamespace(camera_id=1,cam_from_world=lambda:Pose(),points2D=[types.SimpleNamespace(xy=np.array([1.,0.])) for _ in range(3)])
    points={i+1:types.SimpleNamespace(xyz=np.array(xyz,float),track=types.SimpleNamespace(elements=[types.SimpleNamespace(image_id=1,point2D_idx=i)])) for i,xyz in enumerate(([1,0,5],[2,0,-1],[3,0,5]))}
    return types.SimpleNamespace(cameras={1:camera},images={1:image},points3D=points,reg_image_ids=lambda:[1])
class BARecord(unittest.TestCase):
    def setUp(self):
        names={'clean','encoded','digest','ba_snapshot','ba','mapper_ba_record'};tree=ast.parse((ROOT/'geometry_child.py').read_text());nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in names]
        self.space={'np':np,'json':json,'hashlib':hashlib,'math':math};exec(compile(ast.Module(body=nodes,type_ignores=[]),str(ROOT/'geometry_child.py'),'exec'),self.space)
    def test_actual_ba_owner_captures_estimated_intrinsics_and_before_after_residuals(self):
        rec=reconstruction();events=[]
        class Config:
            def add_image(self,value):events.append(('image',value))
            def fix_gauge(self,value):events.append(('gauge',value))
        def solve():
            rec.cameras[1].params[:2]=5
            return types.SimpleNamespace(initial_cost=1.,final_cost=0.,termination_type='CONVERGENCE',todict=lambda:{'iterations':1})
        self.space['pc']=types.SimpleNamespace(BundleAdjustmentConfig=Config,BundleAdjustmentGauge=types.SimpleNamespace(TWO_CAMS_FROM_WORLD='two'),create_default_bundle_adjuster=lambda *args:types.SimpleNamespace(solve=solve))
        options=types.SimpleNamespace(loss_function_type='SOFT_L1',refine_focal_length=True,refine_principal_point=False,refine_extra_params=False,refine_rig_from_world=True,refine_sensor_from_rig=False,todict=lambda:{'refine_focal_length':True})
        arrays={};record=self.space['ba'](rec,options,arrays,'case')
        self.assertEqual(record['initialCameras']['1']['params'],[10,10,0,0]);self.assertEqual(record['finalCameras']['1']['params'],[5,5,0,0])
        self.assertNotEqual(record['initialSolutionSha256'],record['finalSolutionSha256'])
        before=record['initialResidualDistribution'];after=record['finalResidualDistribution']
        self.assertEqual(before['count'],1);self.assertEqual(before['missingCount'],2);self.assertEqual(before['rmsPx'],1);self.assertEqual(after['rmsPx'],0)
        self.assertEqual(before['missingReasons']['nonpositive-depth'],1);self.assertEqual(before['missingReasons']['projection-unavailable'],1)
        np.testing.assert_array_equal(arrays[before['arrayPrefix']+'observation_ids'],[[1,0,1]])
        np.testing.assert_allclose(arrays[before['arrayPrefix']+'px'],[1]);np.testing.assert_allclose(arrays[after['arrayPrefix']+'px'],[0])
        self.assertEqual(events,[('image',1),('gauge','two')]);self.assertEqual(record['summary']['iterations'],1)
        material={'cameras':record['initialCameras'],'pointIds':arrays['case_ba_point_ids'].tolist(),'points':arrays['case_ba_initial_points']}
        self.assertEqual(record['initialSolutionSha256'],self.space['digest'](material))
    def test_mapper_wrapper_preserves_single_call_result_and_unavailable_internal_diagnostics(self):
        rec=reconstruction();calls=[]
        def adjust(mapper_options,ba_options):
            calls.append((mapper_options,ba_options));rec.cameras[1].params[:2]=5;return False
        mapper=types.SimpleNamespace(adjust_global_bundle=adjust);options=types.SimpleNamespace(todict=lambda:{'fixed':'settings'});arrays={}
        result=self.space['mapper_ba_record'](mapper,rec,options,options,arrays,'mapper')
        self.assertEqual(calls,[(options,options)]);self.assertIs(result['returnedSuccess'],False)
        self.assertEqual(result['initial']['cameras']['1']['params'][0],10);self.assertEqual(result['final']['cameras']['1']['params'][0],5)
        self.assertEqual(result['initial']['residualDistribution']['rmsPx'],1);self.assertEqual(result['final']['residualDistribution']['rmsPx'],0)
        self.assertIsNone(result['internalDiagnostics']['iterations']);self.assertIsNone(result['internalDiagnostics']['gauge'])
        self.assertEqual(arrays['mapper_initial_point_ids'].tolist(),[1,2,3])
    def test_missing_projections_are_not_zero_residual_measurements(self):
        rec=reconstruction();rec.points3D.pop(1);arrays={};record=self.space['ba_snapshot'](rec,arrays,'case','initial');distribution=record['residualDistribution']
        self.assertEqual(distribution['count'],0);self.assertEqual(distribution['missingCount'],2)
        for key in ('rmsPx','medianPx','p95Px','maxPx'):self.assertIsNone(distribution[key])
        self.assertEqual(arrays[distribution['arrayPrefix']+'px'].size,0);self.assertEqual(arrays[distribution['arrayPrefix']+'missing_ids'].shape,(2,3))

if __name__=='__main__':unittest.main()
