"""Owned numerical/binary installation guards; no solver, network or service."""
import ast
import hashlib
import json
import math
import os
import pathlib
import stat
import tempfile
import unittest
import numpy as np

ROOT=pathlib.Path(__file__).parents[1]
def functions(file,names,scope):
    tree=ast.parse((ROOT/file).read_text());nodes=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in names]
    assert len(nodes)==len(names)
    exec(compile(ast.Module(body=nodes,type_ignores=[]),str(ROOT/file),'exec'),scope);return scope

class Refusal(ValueError):pass

class Calibration(unittest.TestCase):
    def setUp(self):
        self.check=functions('geometry_adapter.py',{'validate_calibration'},{'math':math,'Refusal':Refusal})['validate_calibration']
        self.valid={'schema':'camera-calibration/v1','cameraModel':'PINHOLE','width':512,'height':384,'params':[430,430,256,192],'source':'Analyst fixture claim','uncertaintyPixels':0}
    def test_valid_claim_is_not_rewritten(self):self.assertIs(self.check(self.valid),self.valid)
    def test_malformed_claims_refuse_before_camera_constructor(self):
        cases=[('width',True),('width',31),('height',1025),('params',[float('nan'),430,256,192]),('params',[430,430,float('inf'),192]),('params',[0,430,256,192]),('params',[430,430,1e7,192]),('source',' '),('source','x'*2049),('uncertaintyPixels',-1),('uncertaintyPixels',True),('uncertaintyPixels',float('nan'))]
        for key,value in cases:
            with self.subTest(key=key,value=value),self.assertRaises(Refusal):self.check({**self.valid,key:value})

class Rotations(unittest.TestCase):
    def setUp(self):
        self.space=functions('geometry_child.py',{'rotation_from_homography','residuals','observe_rotations'},{'math':math,'np':np})
        self.space['camera_for']=lambda *args:(None,{})
        self.project=self.space['rotation_from_homography'];self.k=np.array([[430.,0,256],[0,430,192],[0,0,1]])
    def test_scalar_sign_and_scale_do_not_change_exact_rotation(self):
        theta=.15;r=np.array([[math.cos(theta),0,math.sin(theta)],[0,1,0],[-math.sin(theta),0,math.cos(theta)]])
        for scale in (-2.,.01,30.):
            actual,_=self.project(scale*self.k@r@np.linalg.inv(self.k),self.k,self.k)
            np.testing.assert_allclose(actual,r,atol=1e-12);self.assertAlmostEqual(np.linalg.det(actual),1)
    def test_invalid_and_singular_homographies_refuse(self):
        for h in (np.zeros((3,3)),np.full((3,3),np.nan),np.zeros((2,2))):self.assertIsNone(self.project(h,self.k,self.k))
    def test_supported_rotation_never_fabricates_translation_or_points(self):
        class Camera:
            params=[1,1,0,0]
            def calibration_matrix(self):return np.eye(3)
        a=np.array([[1.,2.],[3.,4.],[5.,6.]])
        edges=[(1,2,np.eye(3),a,a.copy(),np.array([[0,0],[1,1],[2,2]]),{})]
        frames=[{'id':'one'},{'id':'two'}];rows=[{'camera':None},{'camera':None}]
        result=self.space['observe_rotations']([1,2],edges,{1:Camera(),2:Camera()},frames,rows,{'ransacMaxError':2})
        self.assertTrue(result['accepted']);self.assertEqual(result['rmsPx'],0)
        for row in rows:
            self.assertIsNone(row['camera']['worldToCameraT']);self.assertIsNone(row['camera']['center']);self.assertEqual(row['camera']['trackCount'],3)
    def test_rotation_fit_rejects_real_pixel_disagreement_without_mutating_frames(self):
        class Camera:
            params=[1,1,0,0]
            def calibration_matrix(self):return np.eye(3)
        a=np.array([[1.,2.],[3.,4.],[5.,6.]])
        edges=[(1,2,np.eye(3),a,a+20,np.array([[0,0],[1,1],[2,2]]),{})]
        frames=[{'id':'one'},{'id':'two'}];rows=[{'camera':None},{'camera':None}]
        result=self.space['observe_rotations']([1,2],edges,{1:Camera(),2:Camera()},frames,rows,{'ransacMaxError':2})
        self.assertFalse(result['accepted']);self.assertGreater(result['rmsPx'],2);self.assertEqual(rows,[{'camera':None},{'camera':None}])

class EnvironmentWitness(unittest.TestCase):
    def setUp(self):
        def record(path):return {'sha256':hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()}
        self.space=functions('provision_geometry.py',{'environment_files','environment_manifest','verify_environment','save_environment_manifest'},{'pathlib':pathlib,'os':os,'stat':stat,'json':json,'record':record})
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup);self.root=pathlib.Path(self.temp.name);self.env=self.root/'env';self.env.mkdir();(self.env/'solver.so').write_bytes(b'pinned solver');self.manifest=self.root/'installed.json'
    def freeze(self):return self.space['save_environment_manifest'](self.env,self.manifest,'a'*64)
    def test_existing_unwitnessed_prefix_refuses_instead_of_repinning(self):
        with self.assertRaisesRegex(RuntimeError,'no trusted'):self.space['verify_environment'](self.env,self.manifest,'a'*64)
    def test_byte_drift_new_file_and_lock_drift_refuse(self):
        self.freeze();verify=self.space['verify_environment'];verify(self.env,self.manifest,'a'*64)
        for change,undo in [(lambda:(self.env/'solver.so').write_bytes(b'changed same version'),lambda:(self.env/'solver.so').write_bytes(b'pinned solver')),(lambda:(self.env/'injected.py').write_bytes(b'x'),lambda:(self.env/'injected.py').unlink())]:
            change()
            with self.assertRaisesRegex(RuntimeError,'differ'):verify(self.env,self.manifest,'a'*64)
            undo()
        with self.assertRaisesRegex(RuntimeError,'differ'):verify(self.env,self.manifest,'b'*64)
    def test_symlink_identity_bound_and_outside_prefix_refused(self):
        os.symlink('solver.so',self.env/'alias.so');self.freeze()
        (self.env/'alias.so').unlink();os.symlink('./solver.so',self.env/'alias.so')
        with self.assertRaisesRegex(RuntimeError,'differ'):self.space['verify_environment'](self.env,self.manifest,'a'*64)
        (self.env/'alias.so').unlink();(self.root/'outside').write_bytes(b'secret');os.symlink('../outside',self.env/'alias.so')
        with self.assertRaisesRegex(RuntimeError,'leaves'):self.space['environment_files'](self.env)
    def test_internal_directory_link_binds_target_and_physical_bytes(self):
        d=self.env/'real';d.mkdir();(d/'module.py').write_bytes(b'original');os.symlink('real',self.env/'alias')
        self.freeze();self.space['verify_environment'](self.env,self.manifest,'a'*64)
        (d/'module.py').write_bytes(b'changed')
        with self.assertRaisesRegex(RuntimeError,'differ'):self.space['verify_environment'](self.env,self.manifest,'a'*64)
        (self.env/'alias').unlink();os.symlink('..',self.env/'alias')
        with self.assertRaisesRegex(RuntimeError,'leaves'):self.space['environment_files'](self.env)
    def test_only_pycache_excluded(self):
        self.freeze();cache=self.env/'__pycache__';cache.mkdir();(cache/'unused.pyc').write_bytes(b'cache')
        self.space['verify_environment'](self.env,self.manifest,'a'*64)
        (self.env/'unexpected.pyc').write_bytes(b'not a cache directory')
        with self.assertRaisesRegex(RuntimeError,'differ'):self.space['verify_environment'](self.env,self.manifest,'a'*64)

if __name__=='__main__':unittest.main()
