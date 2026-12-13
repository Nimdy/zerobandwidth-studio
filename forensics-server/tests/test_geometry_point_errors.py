"""Invalid stored point errors (#107), with the pinned reference itself.

COLMAP computes the stored errors here and the exporter is the production module, so nothing stands in
for the defect. It needs pycolmap 3.13.0, so it is in the science share (science-interpreter.json), which
runs under the frozen geometry environment.
"""
import importlib.util
import json
import math
import pathlib
import sys
import unittest

import numpy as np
import pycolmap as pc

ROOT = pathlib.Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location('_geometry_child_under_test', ROOT/'geometry_child.py')
child = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(child)
SENTINEL = math.sqrt(sys.float_info.max)


def reconstruction():
    """Three registered pinhole views. Image 3 faces image 1 from z=10.

    front  (0,0,5)    in front of images 1, 2 and 3; 0.5, 0.6 and 0.7 px off its projections
    behind (0.5,0,-5) behind both of its observers, images 1 and 2 (track length 2, as point 328 in SYN-1b)
    half   (0,0,12)   in front of image 1, which projects it exactly, and behind image 3
    """
    rec = pc.Reconstruction()
    poses = {1: pc.Rigid3d(), 2: pc.Rigid3d(pc.Rotation3d(np.array([0., 0., 0., 1.])), np.array([-1., 0., 0.])),
             3: pc.Rigid3d(pc.Rotation3d(np.array([0., 1., 0., 0.])), np.array([0., 0., 10.]))}
    observed = {1: [(32.3, 24.4), (40., 30.), (32., 24.)], 2: [(22., 24.6), (30., 30.)], 3: [(32., 23.3), (32., 24.)]}
    for i in (1, 2, 3):
        camera = pc.Camera(model='PINHOLE', width=64, height=48, params=[50., 50., 32., 24.]); camera.camera_id = i; rec.add_camera(camera)
        sensor = pc.sensor_t(type=pc.SensorType.CAMERA, id=i)
        rig = pc.Rig(rig_id=i); rig.add_ref_sensor(sensor); rec.add_rig(rig)
        frame = pc.Frame(frame_id=i, rig_id=i); frame.add_data_id(pc.data_t(sensor_id=sensor, id=i)); frame.rig_from_world = poses[i]; rec.add_frame(frame)
        image = pc.Image(name=str(i), camera_id=i, image_id=i); image.frame_id = i
        image.points2D = pc.Point2DList([pc.Point2D(np.array(xy)) for xy in observed[i]]); rec.add_image(image); rec.register_frame(i)

    def point(xyz, *elements):
        track = pc.Track()
        for image_id, index in elements: track.add_element(image_id, index)
        return rec.add_point3D(np.array(xyz, float), track, np.zeros(3, np.uint8))
    ids = {'front': point([0, 0, 5], (1, 0), (2, 0), (3, 0)), 'behind': point([.5, 0, -5], (1, 1), (2, 1)), 'half': point([0, 0, 12], (1, 2), (3, 1))}
    rec.update_point_3d_errors()
    return rec, ids


def export(rec):
    """The exporter keeps COLMAP's own point iteration order (a hash map), so exclusions are compared by ID."""
    observations, angles, rows, excluded = child.sparse_points(rec, set(rec.reg_image_ids()))
    return observations, angles, rows, {e['id']: e for e in excluded}


class StoredPointErrors(unittest.TestCase):
    def test_colmap_stores_sqrt_dbl_max_for_each_observation_behind_its_camera(self):
        rec, ids = reconstruction()
        self.assertEqual(rec.points3D[ids['behind']].error, SENTINEL)
        self.assertEqual(repr(rec.points3D[ids['behind']].error), '1.3407807929942596e+154', 'the value SYN-1b B-estimated recorded for point 328')
        self.assertEqual(rec.points3D[ids['half']].error, SENTINEL/2, 'one observation of two, averaged over the track')
        self.assertAlmostEqual(rec.points3D[ids['front']].error, .6, places=12)

    def test_the_exporter_omits_them_before_any_observation_link_or_ray(self):
        rec, ids = reconstruction(); stored = rec.points3D[ids['front']].error
        observations, angles, rows, excluded = export(rec)
        self.assertEqual([row['id'] for row in rows], [str(ids['front'])])
        self.assertEqual(rows[0]['reprojectionErrorPx'].hex(), stored.hex(), 'a valid stored error is exported bit for bit')
        self.assertEqual(rows[0]['trackLength'], 3)
        self.assertEqual(excluded, {
            str(ids['behind']): {'id': str(ids['behind']), 'reason': 'exceeds-bound', 'storedError': '1.3407807929942596e+154', 'trackLength': 2},
            str(ids['half']): {'id': str(ids['half']), 'reason': 'exceeds-bound', 'storedError': repr(SENTINEL/2), 'trackLength': 2}})
        # Image 1 projects `half` in front of it; that observation is not linked to the omitted point.
        self.assertEqual(sorted(observations), [(1, 0), (2, 0), (3, 0)])
        self.assertEqual({pid for pid, _ in observations.values()}, {str(ids['front'])})
        np.testing.assert_allclose([observations[(i, 0)][1] for i in (1, 2, 3)], [.5, .6, .7], rtol=1e-12)
        self.assertEqual(len(angles), 3, 'only the kept point contributes rays')

    def test_each_invalid_stored_value_is_omitted_and_each_valid_one_kept_exactly(self):
        omitted = {'nan': (math.nan, 'non-finite'), 'inf': (math.inf, 'non-finite'), '-inf': (-math.inf, 'non-finite'),
                   'negative': (-1., 'negative'), 'smallest-negative': (-5e-324, 'negative'),
                   'above-bound': (math.nextafter(1e15, math.inf), 'exceeds-bound'), 'sentinel': (SENTINEL, 'exceeds-bound')}
        kept = {'zero': 0., 'negative-zero': -0., 'bound': 1e15, 'ordinary': .6180339887498949, 'large': 123456789.125}
        for name, value in [*((k, v[0]) for k, v in omitted.items()), *kept.items()]:
            with self.subTest(name):
                rec, ids = reconstruction(); rec.points3D[ids['front']].error = value
                self.assertEqual(repr(rec.points3D[ids['front']].error), repr(value))
                observations, angles, rows, excluded = export(rec)
                front = str(ids['front'])
                if name in kept:
                    self.assertEqual([row['id'] for row in rows], [front])
                    self.assertEqual(rows[0]['reprojectionErrorPx'].hex(), value.hex())
                    self.assertEqual(len(observations), 3)
                else:
                    self.assertEqual(rows, []); self.assertEqual(observations, {}); self.assertEqual(angles, [])
                    self.assertEqual(excluded.pop(front), {'id': front, 'reason': omitted[name][1], 'storedError': repr(value), 'trackLength': 3})
                self.assertEqual(sorted(excluded), sorted([str(ids['behind']), str(ids['half'])]))

    def test_every_solution_records_its_exclusions_through_the_childs_own_writer(self):
        rec, ids = reconstruction(); _, _, rows, excluded = export(rec)
        result, details = {'diagnostics': ['Recovered 3/3 cameras, 1 sparse tracks']}, {}
        child.record_point_exclusions(result, details, [])
        self.assertEqual(details['pointExclusions']['count'], 0); self.assertEqual(details['pointExclusions']['points'], [])
        self.assertEqual(result['diagnostics'], ['Recovered 3/3 cameras, 1 sparse tracks'], 'a solution without exclusions keeps its diagnostics')
        child.record_point_exclusions(result, details, list(excluded.values()))
        record = json.loads(child.encoded(details))['pointExclusions']
        self.assertEqual(record['count'], 2); self.assertEqual(record['boundPx'], 1e15)
        self.assertEqual({p['id']: p['storedError'] for p in record['points']}, {str(ids['behind']): '1.3407807929942596e+154', str(ids['half']): repr(SENTINEL/2)})
        self.assertEqual(len(result['diagnostics']), 2); self.assertTrue(result['diagnostics'][1].startswith('Excluded 2 reconstructed point(s)'))
        # The exported rows still pass the child's finite-JSON writer; the omitted values never reach it as numbers.
        self.assertEqual(json.loads(child.encoded(rows))[0]['id'], str(ids['front']))


if __name__ == '__main__': unittest.main()
