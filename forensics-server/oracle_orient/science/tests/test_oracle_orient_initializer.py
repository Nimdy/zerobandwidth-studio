"""Toy cameras/pixels only; never load the controlled fixture or initialize CUDA."""
import copy
import importlib.util
import math
import pathlib
import unittest
from unittest.mock import patch
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[3]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


d = load('oracle_orient_initializer_tested', pathlib.Path(__file__).parents[1]/'oracle_orient.py')


def toy():
    child = load('toy_original_child', ROOT/'spatial_gpu_child.py')
    frames = []
    for i, x in enumerate((-1., 0., 1.)):
        frames.append({'frameId':f'toy-train-{i}', 'width':16, 'height':12, 'masks':[],
            'camera':{'model':'PINHOLE', 'params':[12.,12.,8.,6.],
                'center':[x,0.,0.], 'worldToCameraR':np.eye(3).tolist(), 'worldToCameraT':[-x,0.,0.]}})
    images = [np.full((12,16,3), 40+i*50, np.uint8) for i in range(3)]
    policy = {'seed':7,'initialGaussians':16,'shDegree':0,'densification':'disabled-v1'}
    return child, {'frames':frames}, images, policy


class InitializerTests(unittest.TestCase):
    def test_centers_only_and_misses_preserve_original_rng_and_row_order(self):
        child, training, images, policy = toy()
        baseline, rng, record, cell = child.initialization(training, images, policy)
        # One small foreground sheet gives both hit and miss toy rays.
        surfaces = [{'surfaceId':0,'origin':[-1.,-.5,3.],'u':[2.,0.,0.],'v':[0.,1.,0.]}]
        result = d.initialize_centers(child, training, images, policy, surfaces=surfaces)
        actual, actual_rng, _, actual_cell, witness, arrays = result
        self.assertTrue(witness['checks']['shadowInitializationExact'])
        self.assertEqual(actual_rng.bit_generator.state, rng.bit_generator.state)
        self.assertEqual(actual_cell, cell)
        self.assertTrue(all(d.raw_equal(actual[k], baseline[k]) for k in baseline if k != 'positions'))
        hit = arrays['surfaceIds'] >= 0
        self.assertTrue(hit.any()); self.assertTrue((~hit).any())
        self.assertTrue(d.raw_equal(actual['positions'][~hit], baseline['positions'][~hit]))
        self.assertFalse(d.raw_equal(actual['positions'][hit], baseline['positions'][hit]))
        self.assertEqual(arrays['rowIds'].tolist(), list(range(16)))
        self.assertTrue(witness['checks']['independentHitExact'])
        self.assertTrue(witness['checks']['emissionExact'])
        self.assertEqual(witness['schema'], 'forensic-spatial-oracle-init-witness/v1')

    def test_one_primary_and_independent_query_per_row_without_hidden_resampling(self):
        child,training,images,policy=toy()
        surfaces=[{'surfaceId':0,'origin':[-30.,-30.,3.],'u':[60.,0.,0.],'v':[0.,60.,0.]}]
        with patch.object(d.geometry,'first_hit',wraps=d.geometry.first_hit) as primary, patch.object(d.geometry,'axis_first_hit',wraps=d.geometry.axis_first_hit) as independent:
            d.initialize_centers(child,training,images,policy,surfaces=surfaces)
        self.assertEqual(primary.call_count,16)
        self.assertEqual(independent.call_count,16)

    def test_shadow_refuses_changed_family_or_rng_and_misses_cannot_be_resampled(self):
        child,training,images,policy=toy();original=child.initialization
        for mutation in ('colors','rng'):
            def corrupted(*args):
                result=original(*args)
                if mutation=='colors':result[0]['colorLogits'][0,0]+=1
                else:result[1].integers(0,100)
                return result
            with self.assertRaisesRegex(ValueError,'shadow initialization/RNG'):
                d.initialize_centers(child,training,images,policy,original=corrupted)
        away=[{'surfaceId':0,'origin':[-1.,-1.,-5.],'u':[2.,0.,0.],'v':[0.,2.,0.]}]
        with self.assertRaisesRegex(ValueError,'UNRESOLVED.*no-op'):
            d.initialize_centers(child,training,images,policy,surfaces=away)

    def test_original_grouped_rotated_ray_and_emission_are_preserved(self):
        child,training,images,policy=toy();theta=.21
        rotation=np.array([[np.cos(theta),0,np.sin(theta)],[0,1,0],[-np.sin(theta),0,np.cos(theta)]],np.float64)
        for frame in training['frames']:
            camera=frame['camera'];camera['worldToCameraR']=rotation.tolist();camera['worldToCameraT']=(-rotation@np.array(camera['center'])).tolist()
        surfaces=[{'surfaceId':0,'origin':[-30.,-30.,3.],'u':[60.,0.,0.],'v':[0.,60.,0.]}]
        actual,_,_,_,witness,arrays=d.initialize_centers(child,training,images,policy,surfaces=surfaces)
        self.assertTrue(np.all(arrays['surfaceIds']==0))
        for frameindex,frame in enumerate(training['frames']):
            rows=np.flatnonzero(arrays['viewIndices']==frameindex);camera=frame['camera']
            k,v=child.science.camera_matrices(camera)
            rays=np.column_stack([arrays['pixels'][rows],np.ones(len(rows))])@np.linalg.inv(k).T@v[:3,:3]
            self.assertTrue(d.raw_equal(rays,arrays['rayDirections'][rows]))
            emitted=child.science.unproject(camera,arrays['pixels'][rows],arrays['emissionDepths'][rows]).astype(np.float32)
            self.assertTrue(d.raw_equal(emitted,actual['positions'][rows]))
        self.assertTrue(any(any(x!=0 for x in r['roundingDisplacement']) for r in witness['rows']))

    def test_validator_rejects_resealed_false_row_summary_and_array_shape(self):
        child,training,images,policy=toy()
        result=d.initialize_centers(child,training,images,policy,surfaces=[{'surfaceId':0,'origin':[-1.,-.5,3.],'u':[2.,0.,0.],'v':[0.,1.,0.]}],geometry_sha256='a'*64)
        witness,arrays=result[-2:]
        request={'parameters':{'oracleOrient':{'arm':'control'}}}
        def report(w):
            raw=d.encoded(w)
            return {'initialization':{'witness':{'basename':'oracle-orient-witness.json','sha256':d.digest(w),'byteLength':len(raw)},
                'arrays':{'basename':'oracle-orient-arrays.npz','sha256':'1'*64,'byteLength':100},'scientificSha256':d.digest(w)},
                'initializationScientificSha256':d.digest(w),'initial':w['actualInitial'],'baselineInitial':w['baselineInitial'],
                'nonPositionExact':True,'numpyRngAfterInitialization':w['numpyRngAfterInitialization']}
        with patch.object(d,'COUNT',16),patch.object(d,'SHAPES',{k:v.shape for k,v in result[0].items()}):
            d.validate_initialization(request,report(witness),witness,arrays)
            for mutate in (lambda w:w['rows'][0].update(originalDepth=123.),
                           lambda w:w['rows'][0].update(actualCenter=[999,999,999]),
                           lambda w:w['summary'].update(moved=0),
                           lambda w:w['summary']['byView'][0].update(hits=999),
                           lambda w:w.update(geometrySha256=None)):
                changed=copy.deepcopy(witness);mutate(changed)
                with self.assertRaises(ValueError):d.validate_initialization(request,report(changed),changed,arrays)
            changed_arrays={k:v.copy() for k,v in arrays.items()};changed_arrays['rayOrigins']=changed_arrays['rayOrigins'].astype(np.float32)
            changed=copy.deepcopy(witness);changed['arrays']['rayOrigins']=d.array_descriptor(changed_arrays['rayOrigins'])
            with self.assertRaises(ValueError):d.validate_initialization(request,report(changed),changed,changed_arrays)

    def test_independent_checker_catches_corrupt_nearest_hit_and_guard_removal(self):
        child,training,images,policy=toy();surfaces=[{'surfaceId':0,'origin':[-30.,-30.,3.],'u':[60.,0.,0.],'v':[0.,60.,0.]}]
        real=d.geometry.first_hit
        def corrupt(*args):
            h=real(*args);h['depth']+=1;h['point']=tuple(d.geometry.rational(args[0][j])+h['depth']*d.geometry.rational(args[1][j]) for j in range(3));return h
        with patch.object(d.geometry,'first_hit',side_effect=corrupt):
            with self.assertRaisesRegex(ValueError,'independent rational'):d.initialize_centers(child,training,images,policy,surfaces=surfaces)
            require=d.require
            def removed(value,message):
                if message=='independent rational first-hit checker differs':return
                return require(value,message)
            with patch.object(d,'require',side_effect=removed):
                mutated=d.initialize_centers(child,training,images,policy,surfaces=surfaces)
            self.assertTrue(all(row['emissionDepth']==4. for row in mutated[-2]['rows']))

    def test_plus_z_floor_is_identity_and_wall_changes_only_hit_rotations(self):
        child,training,images,policy=toy()
        q_id,k0,flip0=d.quaternion_from_normal((0.,0.,1.))
        self.assertTrue(d.raw_equal(q_id,np.array([1,0,0,0],np.float32)))
        self.assertEqual(k0,0);self.assertEqual(flip0,0)
        n_wall=d.surface_unit_normal({'surfaceId':1,'origin':[0.,-1.,0.],'u':[0.,0.,4.],'v':[0.,2.,0.]})
        self.assertTrue(np.allclose(n_wall,(-1.,0.,0.)))
        q_wall,k_wall,_=d.quaternion_from_normal(n_wall)
        self.assertFalse(d.raw_equal(q_wall,np.array([1,0,0,0],np.float32)))
        R,_=d.rotation_matrix_from_normal(n_wall)
        self.assertTrue(np.allclose(R[:,2],n_wall))
        self.assertAlmostEqual(float(np.linalg.det(R)),1.0,places=9)
        mixed=[{'surfaceId':0,'origin':[-1.,-.5,3.],'u':[2.,0.,0.],'v':[0.,1.,0.]},
               {'surfaceId':1,'origin':[0.,-1.,0.],'u':[0.,0.,4.],'v':[0.,2.,0.]}]
        actual,rng,_,_,witness,arrays=d.initialize_centers(child,training,images,policy,surfaces=mixed,geometry_sha256='a'*64)
        center=d.digest(witness)
        oriented,orient_witness,orient_arrays=d.apply_orientation(actual,arrays,witness,mixed,control_bridge_scientific_sha256=center)
        hit=orient_arrays['surfaceIds']>=0;floor=orient_arrays['surfaceIds']==0;wall=orient_arrays['surfaceIds']==1
        self.assertTrue(hit.any());self.assertTrue((~hit).any());self.assertTrue(floor.any());self.assertTrue(wall.any())
        self.assertEqual(orient_witness['schema'],'forensic-spatial-oracle-orient-witness/v1')
        self.assertEqual(orient_witness['controlBridgeScientificSha256'],center)
        self.assertTrue(d.raw_equal(oriented['positions'],actual['positions']))
        self.assertTrue(d.raw_equal(oriented['logScales'],actual['logScales']))
        self.assertTrue(d.raw_equal(oriented['opacityLogits'],actual['opacityLogits']))
        self.assertTrue(d.raw_equal(oriented['colorLogits'],actual['colorLogits']))
        self.assertTrue(d.raw_equal(oriented['rotations'][~hit],actual['rotations'][~hit]))
        identity=np.array([1,0,0,0],np.float32)
        for i in np.flatnonzero(floor):
            self.assertTrue(d.raw_equal(oriented['rotations'][i],identity))
            self.assertTrue(np.allclose(orient_arrays['unitNormals'][i],[0.,0.,1.]))
        for i in np.flatnonzero(wall):
            expected,_,_=d.quaternion_from_normal(tuple(float(orient_arrays['unitNormals'][i,j]) for j in range(3)))
            self.assertTrue(d.raw_equal(oriented['rotations'][i],expected))
            self.assertTrue(np.allclose(orient_arrays['unitNormals'][i],(-1.,0.,0.)))
            self.assertFalse(d.raw_equal(oriented['rotations'][i],identity))
        request={'parameters':{'oracleOrient':{'arm':'orient'}}}
        def report(w):
            raw=d.encoded(w)
            return {'initialization':{'witness':{'basename':'oracle-orient-witness.json','sha256':d.digest(w),'byteLength':len(raw)},
                'arrays':{'basename':'oracle-orient-arrays.npz','sha256':'1'*64,'byteLength':100},'scientificSha256':d.digest(w)},
                'initializationScientificSha256':d.digest(w),'initial':w['actualInitial'],'baselineInitial':w['baselineInitial'],
                'nonPositionExact':False,'nonPositionExceptRotationsExact':True,'numpyRngAfterInitialization':w['numpyRngAfterInitialization']}
        with patch.object(d,'COUNT',16),patch.object(d,'SHAPES',{k:v.shape for k,v in oriented.items()}):
            d.validate_initialization(request,report(orient_witness),orient_witness,orient_arrays)
        again,_,again_arrays=d.apply_orientation(actual,arrays,witness,mixed,control_bridge_scientific_sha256=center)
        self.assertTrue(d.raw_equal(again['rotations'],oriented['rotations']))
        self.assertTrue(d.raw_equal(again_arrays['unitNormals'],orient_arrays['unitNormals']))
        self.assertEqual(rng.bit_generator.state,child.initialization(training,images,policy)[1].bit_generator.state)

    def test_degenerate_normal_and_missing_surfaces_fail_closed(self):
        child,training,images,policy=toy()
        surfaces=[{'surfaceId':0,'origin':[-1.,-.5,3.],'u':[2.,0.,0.],'v':[0.,1.,0.]}]
        actual,_,_,_,witness,arrays=d.initialize_centers(child,training,images,policy,surfaces=surfaces,geometry_sha256='a'*64)
        center=d.digest(witness)
        with self.assertRaisesRegex(ValueError,'orientation requires ordered surfaces'):
            d.apply_orientation(actual,arrays,witness,None,control_bridge_scientific_sha256=center)
        vanished=[{'surfaceId':0,'origin':[-1.,-.5,3.],'u':[0.,0.,0.],'v':[0.,1.,0.]}]
        with self.assertRaises(ValueError):
            d.surface_unit_normal(vanished[0])
        with self.assertRaisesRegex(ValueError,'UNRESOLVED: orientation treatment is a no-op'):
            with patch.object(d,'CONTROL_BRIDGE_GEOMETRY_SHA','a'*64):
                d.apply_orientation(actual,arrays,witness,surfaces,control_bridge_scientific_sha256=center)


if __name__ == '__main__': unittest.main()
