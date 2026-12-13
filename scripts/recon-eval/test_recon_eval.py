"""Tests for recon-eval on synthetic ground truth (no dataset needed). Run on the DGX Spark:
    $FORENSICS_TEST_PYTHON -I -B scripts/recon-eval/test_recon_eval.py
Prints one JSON line {ran, skipped, results{name: ok | FAIL...}}; tests/recon-eval-harness.test.mjs asserts each name.
"""
import hashlib
import io
import json
import math
import pathlib
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import numpy as np  # noqa: E402

import adapters  # noqa: E402
import cli  # noqa: E402
import evalcore as ec  # noqa: E402
import tum  # noqa: E402

W, H = 320, 240
CAM = {'model': 'PINHOLE', 'params': [300.0, 300.0, 160.0, 120.0], 'width': W, 'height': H}
WALL_Z = 4.0
SIM_SCALE = 0.37


def rot(axis, angle):
    axis = np.asarray(axis, float) / np.linalg.norm(axis)
    K = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.eye(3) + math.sin(angle) * K + (1 - math.cos(angle)) * K @ K


Q = rot([0.3, -1.0, 0.5], 0.9)
U = np.array([1.0, -2.0, 0.5])


def world():
    """Eight cameras on a non-collinear arc facing a wall at Z=4; evaluation depth analytic; points on the wall."""
    keys = ['%d.000000' % (100 + i) for i in range(8)]
    cams = {}
    for i, key in enumerate(keys):
        th = -0.6 + 1.2 * i / 7
        C = np.array([0.6 * math.sin(th), 0.2 * math.cos(2 * th), 0.3 * (1 - math.cos(th))])
        Rwc = rot([0, 1, 0], -0.4 * th) @ rot([1, 0, 0], 0.05 * math.sin(3 * th))
        cams[key] = (Rwc, C)
    vs, us = np.mgrid[0:H, 0:W]
    rays = np.stack([(us - 160.0) / 300.0, (vs - 120.0) / 300.0, np.ones_like(us, float)], -1)
    depths = {}
    for key, (Rwc, C) in cams.items():
        d = rays @ Rwc.T
        t = (WALL_Z - C[2]) / d[..., 2]
        depths[key] = np.where(t > 0, t, 0.0)
    rng = np.random.default_rng(3)
    pts = np.column_stack([rng.uniform(-0.6, 0.6, 300), rng.uniform(-0.4, 0.4, 300), np.full(300, WALL_Z)])
    return keys, cams, depths, pts


def gt_frame(key, Rwc, C):
    Rcw = Rwc.T
    return Rcw, -Rcw @ C


def reconstruction(keys, cams, pts, s=SIM_SCALE, Qm=Q, u=U, scale='relative', outlier=True, unsupported=True, depth_dir=None, depths=None,
                   method='synthetic/v1', condition='images-only', set_name='all8', confidence=None):
    frames = []
    for key in keys:
        Rcw, t = gt_frame(key, *cams[key])
        Rm, tm = Rcw @ Qm.T, s * t - Rcw @ Qm.T @ u
        frame = {'key': key, 'role': 'input', 'camera': CAM, 'worldToCameraR': Rm.tolist(), 'worldToCameraT': tm.tolist()}
        if depth_dir is not None:
            np.save(depth_dir / ('%s.npy' % key), depths[key] * s)
            frame['depth'] = {'path': '%s.npy' % key, 'kind': 'camera-z'}
            if confidence is not None:
                np.save(depth_dir / ('%s-c.npy' % key), np.ones((H, W)))
                frame['confidence'] = {'path': '%s-c.npy' % key, 'label': confidence}
        frames.append(frame)
    points = []
    for i, X in enumerate(pts):
        seeing = []
        for key in keys:
            Rcw, t = gt_frame(key, *cams[key])
            uv, z = ec.project(CAM, Rcw, t, X)
            if z[0] > 0 and 0 <= uv[0, 0] < W and 0 <= uv[0, 1] < H:
                seeing.append(key)
        Xm = X.copy()
        if outlier and i == 0:
            Xm = X * np.array([1, 1, 2.5 / WALL_Z])  # planted: pulled off the wall toward the cameras, still "seen"
        if unsupported and i == 1:
            seeing = seeing[:1]
        points.append({'xyz': (s * Qm @ Xm + u).tolist(), 'frames': seeing, 'support': len(seeing)})
    return {'schema': ec.RECONSTRUCTION_SCHEMA, 'methodId': method, 'condition': condition, 'set': set_name, 'scale': scale, 'inputFrames': list(keys),
            'models': [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': points}], 'runRecord': {'wallSeconds': 1.0, 'peakRssBytes': 2 ** 20}}


def plan_for(keys, held=()):
    return {'sets': {'all8': [{'index': i, 'key': k} for i, k in enumerate(keys)]}, 'heldOut': [{'index': 99, 'key': k} for k in held],
            'conditions': {'images-only': {'kind': 'images-only', 'label': 'images only'},
                           'published-calibration': {'kind': 'published-calibration', 'label': 'published calibration'}}}


class Harness(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.keys, cls.cams, cls.depths, cls.pts = world()
        cls.ref = ec.Reference('synthetic', cls.cams, lambda k: cls.depths.get(k))
        cls.plan = plan_for(cls.keys)

    def score(self, recon, base=None):
        return ec.score_reconstruction(ec.load_reconstruction(recon, base), self.plan, self.ref)

    def test_sim3_transform_gives_zero_ate(self):
        row = self.score(reconstruction(self.keys, self.cams, self.pts))
        t = row['models'][0]['trajectory']
        self.assertLess(t['ateSim3']['value'], 1e-9)
        self.assertAlmostEqual(t['ateSim3']['scale'], 1 / SIM_SCALE, places=9)
        self.assertIn('after Sim(3) alignment', t['ateSim3']['frame'])
        for kind in ('rpeConsecutive', 'rpeAllPairs'):
            self.assertLess(t[kind]['rotation']['rmse'], 1e-6)
            self.assertLess(t[kind]['translation']['rmse'], 1e-9)
        self.assertEqual(t['rpeAllPairs']['rotation']['n'], 28)
        self.assertEqual(t['rpeConsecutive']['rotation']['n'], 7)

    def test_perturbed_trajectory_is_not_zero(self):
        recon = reconstruction(self.keys, self.cams, self.pts)
        recon['models'][0]['frames'][3]['worldToCameraT'] = (np.asarray(recon['models'][0]['frames'][3]['worldToCameraT']) + [0.05, 0, 0]).tolist()
        self.assertGreater(self.score(recon)['models'][0]['trajectory']['ateSim3']['value'], 1e-3)

    def test_planted_outlier_is_false_geometry(self):
        p = self.score(reconstruction(self.keys, self.cams, self.pts))['models'][0]['points']
        self.assertEqual(p['falseGeometry']['count'], 1)
        self.assertEqual(p['falseGeometry']['pointIndices'], [0])
        self.assertIn('after Sim(3) alignment', p['falseGeometry']['frame'])
        clean = self.score(reconstruction(self.keys, self.cams, self.pts, outlier=False))['models'][0]['points']
        self.assertEqual(clean['falseGeometry']['count'], 0)

    def test_unsupported_point_is_counted(self):
        p = self.score(reconstruction(self.keys, self.cams, self.pts))['models'][0]['points']
        self.assertEqual(p['unsupported']['count'], 1)
        none = self.score(reconstruction(self.keys, self.cams, self.pts, unsupported=False))['models'][0]['points']
        self.assertEqual(none['unsupported']['count'], 0)

    def test_scale_ambiguity_is_resolved_by_alignment_and_labelled(self):
        with tempfile.TemporaryDirectory() as tmp:
            recon = reconstruction(self.keys, self.cams, self.pts, outlier=False, depth_dir=pathlib.Path(tmp), depths=self.depths)
            m = self.score(recon, pathlib.Path(tmp))['models'][0]
        dense = m['denseDepth']['input']
        self.assertAlmostEqual(dense['pixelCoverage'], 1.0)
        for mode in ('sim3', 'perFrameMedian'):
            self.assertLess(dense['modes'][mode]['absRel'], 1e-9)
            self.assertEqual(dense['modes'][mode]['delta125'], 1.0)
            self.assertLess(m['points']['depth']['modes'][mode]['absRel'], 1e-3)  # nearest-pixel lookup on a slanted wall
        self.assertEqual(dense['modes']['metric']['note'], ec.NOT_APPLICABLE_RELATIVE)
        self.assertEqual(m['points']['depth']['modes']['metric']['note'], ec.NOT_APPLICABLE_RELATIVE)
        self.assertAlmostEqual(m['depthConsistency']['agreeingFraction'], 1.0)
        self.assertEqual(dense['frameCoverage'], 1.0)

    def test_dense_depth_false_share_counts_pixels_past_the_tolerance(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            recon = reconstruction(self.keys, self.cams, self.pts, outlier=False, depth_dir=base, depths=self.depths)
            exact = self.score(recon, base)['models'][0]['denseDepth']['input']
            # A quarter of one frame's rows 50 % too deep: past the 0.10 tolerance, and the per-frame median stays exact.
            key = self.keys[0]
            wrong = self.depths[key] * SIM_SCALE
            wrong[:H // 4] *= 1.5
            np.save(base / ('%s.npy' % key), wrong)
            bent = self.score(recon, base)['models'][0]['denseDepth']['input']
        expected = float((self.depths[key][:H // 4] > 0).sum()) / sum(float((d > 0).sum()) for d in self.depths.values())
        self.assertGreater(expected, 0.0)
        for mode in ('sim3', 'perFrameMedian'):
            self.assertEqual(exact['modes'][mode]['falseShare'], 0.0)
            self.assertAlmostEqual(bent['modes'][mode]['falseShare'], expected, places=12)
        self.assertIn('0.1', bent['falseRule'])

    def test_metric_ate_refused_for_relative_method(self):
        est = np.array([c for _, c in self.cams.values()])
        with self.assertRaises(ec.Refusal):
            ec.metric_ate(est, est, 'relative')
        t = self.score(reconstruction(self.keys, self.cams, self.pts))['models'][0]['trajectory']
        self.assertIsNone(t['ateMetric']['value'])
        self.assertEqual(t['ateMetric']['note'], ec.NOT_APPLICABLE_RELATIVE)
        self.assertEqual(t['rpeConsecutive']['translationMetric']['note'], ec.NOT_APPLICABLE_RELATIVE)

    def test_metric_method_gets_metric_ate_and_wrong_scale_shows(self):
        exact = self.score(reconstruction(self.keys, self.cams, self.pts, s=1.0, scale='metric'))['models'][0]['trajectory']
        self.assertLess(exact['ateMetric']['value'], 1e-9)
        wrong = self.score(reconstruction(self.keys, self.cams, self.pts, s=SIM_SCALE, scale='metric'))['models'][0]['trajectory']
        self.assertLess(wrong['ateSim3']['value'], 1e-9)
        self.assertGreater(wrong['ateMetric']['value'], 0.05)

    def test_held_out_leak_is_refused(self):
        plan = plan_for(self.keys, held=[self.keys[2]])
        with self.assertRaises(ec.Refusal):
            ec.score_reconstruction(ec.load_reconstruction(reconstruction(self.keys, self.cams, self.pts)), plan, self.ref)

    def test_undeclared_condition_is_refused(self):
        with self.assertRaises(ec.Refusal):
            self.score(reconstruction(self.keys, self.cams, self.pts, condition='calibrated-after-the-fact'))

    def test_published_calibration_is_a_separate_labelled_condition(self):
        a = self.score(reconstruction(self.keys, self.cams, self.pts))
        b = self.score(reconstruction(self.keys, self.cams, self.pts, condition='published-calibration'))
        self.assertEqual((a['conditionKind'], b['conditionKind']), ('images-only', 'published-calibration'))

    def test_confidence_must_carry_its_label(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = reconstruction(self.keys, self.cams, self.pts, depth_dir=pathlib.Path(tmp), depths=self.depths, confidence='probability')
            with self.assertRaises(ec.Refusal):
                ec.load_reconstruction(bad, pathlib.Path(tmp))
            good = reconstruction(self.keys, self.cams, self.pts, depth_dir=pathlib.Path(tmp), depths=self.depths, confidence=ec.CONFIDENCE_LABEL)
            m = self.score(good, pathlib.Path(tmp))['models'][0]
            self.assertEqual(m['denseDepth']['input']['modelConfidence']['label'], ec.CONFIDENCE_LABEL)

    def test_methods_stay_in_separate_tables(self):
        rows = [ec.load_reconstruction(reconstruction(self.keys, self.cams, self.pts, method=mid)) for mid in ('method-a/v1', 'method-b/v1')]
        report = ec.score(self.plan, '0' * 64, rows, self.ref)
        self.assertEqual(sorted(report['methods']), ['method-a/v1', 'method-b/v1'])
        text = ec.table(report)
        self.assertEqual(sum(1 for line in text.splitlines() if line.startswith('### ')), 2)
        for line in text.splitlines():
            if line.startswith('| method-'):
                self.assertTrue(line.startswith('| method-a/v1 |') or line.startswith('| method-b/v1 |'))
        self.assertIn('Relative geometry never claims physical dimensions', report['languageRule'])

    def test_plan_selection_is_disjoint_nested_and_sha_checked(self):
        times = [1000 + 0.033 * i for i in range(400)]
        levels, held = tum.select_frames(times, 16, 60)
        self.assertEqual(len(held), 8)
        self.assertFalse(set(held) & set(levels['dense60']))
        self.assertFalse(set(held) & set(levels['sparse16']))
        self.assertTrue(set(levels['sparse2']) <= set(levels['sparse4']) <= set(levels['sparse8']) <= set(levels['sparse16']))
        with tempfile.TemporaryDirectory() as tmp:
            path = pathlib.Path(tmp) / 'plan.json'
            path.write_bytes(ec.canonical_bytes({'sets': {}}))
            sha = cli.plan_sha(path)
            self.assertEqual(cli.verified_plan(path, sha), {'sets': {}})
            with self.assertRaises(ec.Refusal):
                cli.verified_plan(path, '1' * 64)

    def test_adapters_read_incremental_and_f4(self):
        Rcw, t = gt_frame(self.keys[0], *self.cams[self.keys[0]])
        R2, t2 = gt_frame(self.keys[1], *self.cams[self.keys[1]])
        cam = lambda fid, R, tt: {'frameId': fid, 'model': 'PINHOLE', 'params': CAM['params'], 'worldToCameraR': R.tolist(), 'worldToCameraT': tt.tolist()}
        frames = [{'id': 'f%d' % i, 'width': W, 'height': H} for i in range(3)]
        mapping = {'f0': self.keys[0], 'f1': self.keys[1], 'f2': self.keys[2]}
        incremental = {'schema': adapters.INCREMENTAL_SCHEMA, 'method': adapters.INCREMENTAL_METHOD, 'frames': frames,
                       'models': [{'index': 0, 'status': 'kept', 'primary': True, 'cameras': [cam('f0', Rcw, t), cam('f1', R2, t2)],
                                   'points': [{'id': '7', 'xyz': [0, 0, 4], 'frameIds': ['f0', 'f1'], 'trackLength': 2}]},
                                  {'index': 1, 'status': 'discarded-by-colmap-min-model-size', 'primary': False, 'cameras': [], 'points': []}],
                       'primaryView': {'frames': [{'id': 'f0', 'features': [{'pointId': '7', 'xy': [1, 2]}]}]}}
        r = ec.load_reconstruction(adapters.from_incremental(incremental, mapping, 'images-only', 'x'))
        self.assertEqual(r['methodId'], adapters.INCREMENTAL_METHOD)
        self.assertEqual([m['status'] for m in r['models']], ['kept', 'discarded'])
        self.assertEqual(r['models'][0]['points'][0]['frames'], [self.keys[0], self.keys[1]])
        self.assertEqual(list(r['models'][0]['points'][0]['observations']), [self.keys[0]])
        self.assertEqual(r['inputFrames'], [self.keys[0], self.keys[1], self.keys[2]])
        camera = lambda R, tt: {'model': 'PINHOLE', 'params': CAM['params'], 'worldToCameraR': R.tolist(), 'worldToCameraT': tt.tolist()}
        f4 = {'schema': adapters.F4_SCHEMA, 'coordinateSystem': {'scale': 'relative'},
              'frames': [{'id': 'f0', 'state': 'registered', 'width': W, 'height': H, 'camera': camera(Rcw, t), 'features': [{'pointId': '7', 'xy': [1, 2]}]},
                         {'id': 'f1', 'state': 'registered', 'width': W, 'height': H, 'camera': camera(R2, t2), 'features': [{'pointId': '7', 'xy': [3, 4]}]},
                         {'id': 'f2', 'state': 'rejected', 'width': W, 'height': H, 'camera': None, 'features': []}],
              'points': [{'id': '7', 'xyz': [0, 0, 4], 'trackLength': 2}]}
        r4 = ec.load_reconstruction(adapters.from_f4(f4, mapping, 'images-only', 'x'))
        self.assertEqual(r4['methodId'], adapters.F4_METHOD)
        self.assertNotEqual(r4['methodId'], r['methodId'])
        self.assertEqual(len(r4['models'][0]['frames']), 2)
        self.assertEqual(r4['models'][0]['points'][0]['support'], 2)
        with self.assertRaises(ec.Refusal):
            adapters.from_f4(dict(f4, coordinateSystem={'scale': 'metric'}), mapping, 'images-only', 'x')

    def test_focal_estimates_are_summarized_against_a_published_value(self):
        recon = reconstruction(self.keys, self.cams, self.pts)
        recon['models'][0]['frames'][0]['camera'] = dict(CAM, params=[330.0, 330.0, 160.0, 120.0])
        plain = self.score(recon)['models'][0]['intrinsics']
        self.assertEqual((plain['fx']['median'], plain['fx']['min'], plain['fx']['max']), (300.0, 300.0, 330.0))
        self.assertNotIn('againstPublished', plain)
        ref = ec.Reference('synthetic', self.cams, lambda k: self.depths.get(k), focal=(300.0, 300.0), focal_source='synthetic truth')
        i = ec.score_reconstruction(ec.load_reconstruction(recon), self.plan, ref)['models'][0]['intrinsics']
        self.assertEqual(i['againstPublished']['medianRelativeError'], {'fx': 0.0, 'fy': 0.0})
        self.assertAlmostEqual(i['againstPublished']['maxAbsRelativeError'], 0.1)
        self.assertIn('EVALUATION-ONLY', i['againstPublished']['note'])

    def test_accuracy_carries_its_coverage_in_the_same_row(self):
        with tempfile.TemporaryDirectory() as tmp:
            recon = reconstruction(self.keys, self.cams, self.pts, outlier=False, depth_dir=pathlib.Path(tmp), depths=self.depths)
            model = recon['models'][0]
            model['frames'] = model['frames'][:4]  # the method reconstructs half the subset; the other half is unregistered
            kept = {f['key'] for f in model['frames']}
            for p in model['points']:
                p['frames'] = [k for k in p['frames'] if k in kept]
                p['support'] = len(p['frames'])
            r = self.score(recon, pathlib.Path(tmp))
        s = r['summary']['similarityAligned']
        t, d, p = s['trajectory'], s['denseDepth'], s['pointDepth']
        self.assertLess(t['ateRmse'], 1e-9)
        self.assertEqual((t['registered'], t['inputFrames'], t['overFrames']), (4, 8, 4))
        self.assertEqual((t['registeredShare'], t['unregisteredShare']), (0.5, 0.5))
        self.assertLess(d['absRel'], 1e-9)
        self.assertAlmostEqual(d['frameCoverage'], 0.5)
        self.assertLess(d['pixelCoverage'], 0.51)  # the unregistered frames stay in the denominator
        for key in ('points', 'falseRate', 'unsupportedRate', 'pixelCoverage', 'frameCoverage'):
            self.assertIn(key, p)
        self.assertLessEqual(p['frameCoverage'], 0.5)
        row = next(line for line in ec.table({'methods': {'synthetic/v1': {'runs': [r]}}}).splitlines() if line.startswith('| synthetic/v1 | images-only | all8'))
        self.assertIn('over 4/8 registered (unregistered 50.0%)', row)
        self.assertIn('frames 50.0%', row)

    def test_zero_registration_reads_as_coverage_zero(self):
        recon = reconstruction(self.keys, self.cams, self.pts)
        recon['models'] = []
        r = self.score(recon)
        t = r['summary']['similarityAligned']['trajectory']
        self.assertEqual((t['registered'], t['registeredShare'], t['unregisteredShare'], t['ateRmse']), (0, 0.0, 1.0, None))
        self.assertEqual(t['note'], ec.ZERO_COVERAGE)
        self.assertEqual(r['summary']['similarityAligned']['denseDepth']['pixelCoverage'], 0.0)
        report = ec.score(self.plan, '0' * 64, [ec.load_reconstruction(recon)], self.ref)
        self.assertIn('none: 0/8 registered (coverage 0.0%)', ec.comparison(report))
        self.assertIn('| 0/8 | 100.0% | none (coverage 0) |', ec.condition_summary(report))

    def test_absolute_scale_is_a_separate_section_never_omitted(self):
        rel = self.score(reconstruction(self.keys, self.cams, self.pts))['summary']
        self.assertEqual(rel['absoluteScale']['status'], ec.NOT_APPLICABLE_RELATIVE)
        self.assertNotIn('ateMetric', json.dumps(rel['similarityAligned']))
        met = self.score(reconstruction(self.keys, self.cams, self.pts, s=1.0, scale='metric'))['summary']
        self.assertLess(met['absoluteScale']['trajectory']['ateRmse'], 1e-9)
        self.assertEqual(met['absoluteScale']['frame'], ec.METRIC)
        report = ec.score(self.plan, '0' * 64, [ec.load_reconstruction(reconstruction(self.keys, self.cams, self.pts))], self.ref)
        text = ec.table(report)
        self.assertIn('#### Absolute scale', text)
        self.assertIn('| synthetic/v1 | images-only | all8 | 1 | %s |' % ec.NOT_APPLICABLE_RELATIVE, text)

    def test_comparison_pairs_methods_on_the_same_frozen_subset(self):
        plan = plan_for(self.keys)
        plan['sets']['sub4'] = plan['sets']['all8'][:4]
        colmap_all = reconstruction(self.keys, self.cams, self.pts, method='colmap/v1')
        colmap_sub = reconstruction(self.keys[:4], self.cams, self.pts, method='colmap/v1', set_name='sub4')
        colmap_sub['models'] = []
        with tempfile.TemporaryDirectory() as tmp:
            da3_sub = reconstruction(self.keys[:4], self.cams, self.pts, method='da3/v1', set_name='sub4', depth_dir=pathlib.Path(tmp), depths=self.depths)
            da3_sub['models'][0]['points'] = None
            rows = [ec.load_reconstruction(x, pathlib.Path(tmp)) for x in (colmap_all, colmap_sub, da3_sub)]
            report = ec.score(plan, '0' * 64, rows, self.ref)
        lines = ec.comparison(report).splitlines()
        sub = [line for line in lines if line.startswith('| sub4 |')]
        self.assertEqual([line.split(' | ')[2] for line in sub], ['colmap/v1', 'da3/v1'])
        self.assertIn('none: 0/4 registered (coverage 0.0%)', sub[0])
        self.assertIn('over 4/4 registered', sub[1])
        self.assertIn(ec.NOT_APPLICABLE_RELATIVE, sub[1])
        self.assertTrue(any(line.startswith('| all8 | images-only | da3/v1 | no run on this subset') for line in lines))

    def test_confidence_is_a_model_output_with_a_calibration_check(self):
        rng = np.random.default_rng(5)
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            recon = reconstruction(self.keys, self.cams, self.pts, depth_dir=base, depths=self.depths, confidence=ec.CONFIDENCE_LABEL)
            for f in recon['models'][0]['frames']:
                noise = rng.normal(0, 0.1, (H, W))
                np.save(base / f['depth']['path'], self.depths[f['key']] * SIM_SCALE * (1 + noise))
                np.save(base / f['confidence']['path'], 1 / (1 + np.abs(noise)))
            good = self.score(recon, base)
            for f in recon['models'][0]['frames']:
                np.save(base / f['confidence']['path'], rng.random((H, W)))
            blind = self.score(recon, base)
        mc = good['summary']['modelConfidence']
        self.assertEqual(mc['label'], ec.CONFIDENCE_LABEL)
        self.assertIn('not verified physical accuracy', mc['statement'])
        self.assertIn('EVALUATION of the model\'s calibration', mc['calibrationCheck']['what'])
        self.assertLess(mc['calibrationCheck']['spearmanConfidenceVsAbsRelError'], -0.5)
        q = mc['calibrationCheck']['absRelByConfidenceQuartile']
        self.assertGreater(q[0], q[3])
        self.assertLess(abs(blind['summary']['modelConfidence']['calibrationCheck']['spearmanConfidenceVsAbsRelError']), 0.05)
        for section in ('similarityAligned', 'perFrameMedianScaled', 'absoluteScale', 'scaleFree'):
            self.assertNotIn('onfidence', json.dumps(good['summary'][section]))

    def test_da3_provider_document_is_read(self):
        """The exact shape forensics-server/providers/da3_base/da3_provider.reconstruct writes (recon/da3-provider-20261210)."""
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            frames = []
            for key in self.keys:
                Rcw, t = gt_frame(key, *self.cams[key])
                Rm, tm = Rcw @ Q.T, SIM_SCALE * t - Rcw @ Q.T @ U
                (base / 'depth').mkdir(exist_ok=True)
                (base / 'confidence').mkdir(exist_ok=True)
                np.save(base / 'depth' / ('%s.npy' % key), (self.depths[key] * SIM_SCALE).astype(np.float32), allow_pickle=False)
                np.save(base / 'confidence' / ('%s.npy' % key), np.ones((H, W), np.float32), allow_pickle=False)
                frames.append({'key': key, 'role': 'input', 'camera': {'model': 'PINHOLE', 'params': CAM['params'], 'width': W, 'height': H},
                               'worldToCameraR': Rm.tolist(), 'worldToCameraT': tm.tolist(),
                               'depth': {'kind': 'camera-z', 'path': 'depth/%s.npy' % key, 'unit': "relative (the run's own unit)"},
                               'confidence': {'label': ec.CONFIDENCE_LABEL, 'path': 'confidence/%s.npy' % key}, 'rotationDeviation': 0.0})
            doc = {'schema': ec.RECONSTRUCTION_SCHEMA, 'methodId': 'learned-estimate/da3-base@f4a6c9b3c95e41c82048423d3493a81ec3fa810e',
                   'methodKind': 'learned-estimate', 'sourceSchema': 'da3-base-provider/v1', 'condition': 'images-only', 'set': 'all8', 'repeat': 1,
                   'scale': 'relative', 'scaleSource': 'DA3-BASE ... relative scale. No physical dimension is claimed.', 'confidenceLabel': ec.CONFIDENCE_LABEL,
                   'inputFrames': list(self.keys),
                   'models': [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': None, 'gauge': "DA3's own world frame"}],
                   'processing': {'processRes': 504}, 'sourceSha256': 'a' * 64,
                   'runRecord': None}  # reconstruct() leaves it None; write_outputs fills it on a real run
            (base / 'reconstruction.json').write_text(json.dumps(doc, indent=1) + '\n')
            r = self.score(json.loads((base / 'reconstruction.json').read_text()), base)
        m = r['models'][0]
        self.assertLess(m['trajectory']['ateSim3']['value'], 1e-6)
        dense = m['denseDepth']['input']
        self.assertTrue(dense['available'])
        self.assertAlmostEqual(dense['pixelCoverage'], 1.0)
        self.assertLess(dense['modes']['sim3']['absRel'], 1e-6)
        self.assertTrue(m['depthConsistency']['available'])
        self.assertEqual(m['points'], {'available': False, 'note': 'the method supplies no points'})
        self.assertEqual(r['summary']['absoluteScale']['status'], ec.NOT_APPLICABLE_RELATIVE)
        self.assertEqual(r['summary']['modelConfidence']['label'], ec.CONFIDENCE_LABEL)
        self.assertEqual(r['summary']['similarityAligned']['pointDepth']['points'], 0)
        rendered = ec.table({'methods': {doc['methodId']: {'runs': [r]}}})  # runRecord None still renders, wall/peak as '—'
        self.assertIn('none (0 points, px 0.0%, frames 0.0%) | 0.000 / 0.000 | — | — |', rendered)

    def held_frame(self, key, s=SIM_SCALE, shift=None):
        Rcw, t = gt_frame(key, *self.cams[key])
        Rm, tm = Rcw @ Q.T, s * t - Rcw @ Q.T @ U
        if shift is not None:
            tm = tm + np.asarray(shift, float)
        return {'key': key, 'role': 'held-out', 'camera': CAM, 'worldToCameraR': Rm.tolist(), 'worldToCameraT': tm.tolist()}

    def test_held_out_poses_are_scored_through_the_input_alignment(self):
        plan = plan_for(self.keys[:6], held=self.keys[6:])
        plan['sets'] = {'six': plan['sets']['all8'][:6]}
        recon = reconstruction(self.keys[:6], self.cams, self.pts, set_name='six')
        plain = ec.score_reconstruction(ec.load_reconstruction(recon), plan, self.ref)
        recon['models'][0]['frames'] += [self.held_frame(self.keys[6]), self.held_frame(self.keys[7], shift=[0.02, 0, 0])]
        m = ec.score_reconstruction(ec.load_reconstruction(recon), plan, self.ref)['models'][0]
        self.assertEqual(m['trajectory']['ateSim3'], plain['models'][0]['trajectory']['ateSim3'])  # held-out never enters the fit
        h = m['heldOutPoses']
        self.assertEqual((h['localized'], h['heldOutFrames'], h['coverage']), (2, 2, 1.0))
        errors = {f['key']: f for f in h['frames']}
        self.assertLess(errors[self.keys[6]]['positionError'], 1e-9)
        self.assertLess(errors[self.keys[6]]['rotationErrorDegrees'], 1e-6)
        self.assertAlmostEqual(errors[self.keys[7]]['positionError'], 0.02 / SIM_SCALE, places=6)  # model units x the input Sim(3) scale
        self.assertIn('fitted on the input cameras only', h['frame'])
        recon['models'][0]['frames'].pop()  # the second one failed to localize: it stays in the denominator
        r = ec.score_reconstruction(ec.load_reconstruction(recon), plan, self.ref)
        s = r['summary']['similarityAligned']['heldOutPoses']
        self.assertEqual((s['localized'], s['heldOutFrames'], s['coverage']), (1, 2, 0.5))
        self.assertLess(s['positionRmse'], 1e-9)

    def test_localization_record_becomes_held_out_frames(self):
        Rcw, t = gt_frame(self.keys[0], *self.cams[self.keys[0]])
        Rh, th = gt_frame(self.keys[5], *self.cams[self.keys[5]])
        incremental = {'schema': adapters.INCREMENTAL_SCHEMA, 'method': adapters.INCREMENTAL_METHOD, 'frames': [{'id': 'f0', 'width': W, 'height': H}],
                       'models': [{'index': 0, 'status': 'kept', 'primary': True, 'points': [],
                                   'cameras': [{'frameId': 'f0', 'model': 'PINHOLE', 'params': CAM['params'], 'worldToCameraR': Rcw.tolist(), 'worldToCameraT': t.tolist()}]}]}
        mapping = {'f0': self.keys[0], 'a' * 64: self.keys[5], 'b' * 64: self.keys[6], 'c' * 64: self.keys[0]}
        recon = adapters.from_incremental(incremental, mapping, 'images-only', 'x', source_sha='e' * 64)
        loc = {'schema': adapters.LOCALIZATION_SCHEMA, 'method': adapters.LOCALIZATION_METHOD, 'modelMutated': False,
               'model': {'sha256': 'e' * 64, 'sha256After': 'e' * 64},
               'frames': [{'displaySha256': 'a' * 64, 'status': 'registered', 'reason': None, 'params': CAM['params'], 'width': W, 'height': H,
                           'worldToCameraR': Rh.tolist(), 'worldToCameraT': th.tolist()},
                          {'displaySha256': 'b' * 64, 'status': 'failed', 'reason': 'too few inliers', 'params': None, 'width': W, 'height': H,
                           'worldToCameraR': None, 'worldToCameraT': None}]}
        with tempfile.TemporaryDirectory() as tmp:
            base = pathlib.Path(tmp)
            evaluation = {'appearance': {'heldOut': {'views': [{'displaySha256': 'a' * 64, 'index': 0}]}}}
            depth = adapters.heldout_depth_files({'depth_00': np.full((H, W), 2.0, np.float32)}, evaluation, mapping, base)
            out = adapters.add_localization(recon, loc, mapping, depth)
            r = ec.load_reconstruction(out, base)
            held = [f for f in r['models'][0]['frames'] if f['role'] == 'held-out']
            self.assertEqual([f['key'] for f in held], [self.keys[5]])
            self.assertEqual(float(np.load(held[0]['depthPath'])[0, 0]), 2.0)
        self.assertEqual(out['inputFrames'], [self.keys[0]])
        self.assertEqual(out['heldOutLocalization']['failed'], [{'key': self.keys[6], 'reason': 'too few inliers'}])
        self.assertEqual(len(recon['models'][0]['frames']), 1)  # the adapted record is not modified in place
        with self.assertRaises(ec.Refusal):  # made against another model
            adapters.add_localization(recon, dict(loc, model={'sha256': 'f' * 64, 'sha256After': 'f' * 64}), mapping)
        with self.assertRaises(ec.Refusal):  # the localization changed the model
            adapters.add_localization(recon, dict(loc, modelMutated=True), mapping)
        with self.assertRaises(ec.Refusal):  # a held-back photograph that was a method input
            adapters.add_localization(recon, dict(loc, frames=[dict(loc['frames'][0], displaySha256='c' * 64)]), mapping)

    def learned_run(self, base, nan_at=None, tamper=False):
        """A governed DA3-BASE run directory as learned_geometry_job seals it: display-hash keys, a manifest and a stored
        archive of depth, confidence and geometry (the depth back-projected through the run's own cameras)."""
        shas = ['%064x' % (0xd0 + i) for i in range(len(self.keys))]
        mapping = dict(zip(shas, self.keys))
        members, frames, files = {}, [], {}
        vs, us = np.mgrid[0:H, 0:W]
        for sha, key in mapping.items():
            Rcw, t = gt_frame(key, *self.cams[key])
            Rm, tm = Rcw @ Q.T, SIM_SCALE * t - Rcw @ Q.T @ U
            depth = (self.depths[key] * SIM_SCALE).astype(np.float32)
            local = ec.unproject(CAM, np.column_stack([us.ravel(), vs.ravel()]), depth.ravel().astype(float))
            geometry = ((local - tm) @ Rm).reshape(H, W, 3).astype(np.float32)
            if nan_at is not None and sha == shas[0]:
                geometry[nan_at[1], nan_at[0]] = np.nan
            for folder, array in (('depth', depth), ('confidence', np.ones((H, W), np.float32)), ('geometry', geometry)):
                buffer = io.BytesIO(); np.save(buffer, array, allow_pickle=False)
                members['%s/%s.npy' % (folder, sha)] = buffer.getvalue()
            frames.append({'key': sha, 'role': 'input', 'camera': {'model': 'PINHOLE', 'params': CAM['params'], 'width': W, 'height': H},
                           'worldToCameraR': Rm.tolist(), 'worldToCameraT': tm.tolist(),
                           'depth': {'kind': 'camera-z', 'path': 'depth/%s.npy' % sha}, 'confidence': {'label': ec.CONFIDENCE_LABEL, 'path': 'confidence/%s.npy' % sha}})
        for name, data in members.items():
            files[name] = {'sha256': hashlib.sha256(data).hexdigest(), 'bytes': len(data), 'shape': list(np.load(io.BytesIO(data)).shape), 'dtype': '<f4'}
        if tamper:
            name = 'depth/%s.npy' % shas[1]
            members[name] = members[name][:-4] + b'\x00\x00\x80\x3f'
        with zipfile.ZipFile(base / adapters.LEARNED_ARRAYS, 'w', zipfile.ZIP_STORED) as archive:
            for name, data in members.items():
                archive.writestr(name, data)
        manifest = json.dumps({'schema': adapters.LEARNED_MANIFEST_SCHEMA, 'frameOrder': shas, 'rawOutputSha256': 'f' * 64, 'files': files}).encode()
        (base / 'artifacts.json').write_bytes(manifest)
        doc = {'schema': ec.RECONSTRUCTION_SCHEMA, 'methodId': 'learned-estimate/da3-base@f4a6c9b3', 'methodKind': 'learned-estimate', 'sourceSchema': adapters.LEARNED_SOURCE_SCHEMA,
               'condition': 'governed', 'set': 'governed', 'repeat': 1, 'scale': 'relative', 'scaleSource': 'DA3-BASE: relative scale', 'confidenceLabel': ec.CONFIDENCE_LABEL,
               'inputFrames': shas, 'models': [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': None}],
               'sourceSha256': 'f' * 64, 'artifacts': {'manifest': 'artifacts.json', 'sha256': hashlib.sha256(manifest).hexdigest()}, 'runRecord': None}
        raw = json.dumps(doc).encode()
        (base / 'reconstruction.json').write_bytes(raw)
        return doc, mapping, hashlib.sha256(raw).hexdigest(), manifest

    def test_learned_run_is_rekeyed_with_every_array_checked(self):
        with tempfile.TemporaryDirectory() as tmp:
            run, out = pathlib.Path(tmp) / 'run', pathlib.Path(tmp) / 'out'
            run.mkdir(); out.mkdir()
            doc, mapping, sha, manifest = self.learned_run(run)
            recon = adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out)
            self.assertEqual(recon['inputFrames'], self.keys)
            self.assertEqual((recon['sourceSha256'], recon['providerSourceSha256']), (sha, 'f' * 64))
            self.assertEqual(recon['learnedArtifacts']['manifestSha256'], hashlib.sha256(manifest).hexdigest())
            self.assertEqual(recon['models'][0]['frames'][0]['depth']['path'], 'depth/%s.npy' % self.keys[0])
            self.assertEqual(doc['inputFrames'][0], '%064x' % 0xd0, 'the governed document is not modified in place')
            m = self.score(recon, out)['models'][0]
            self.assertLess(m['trajectory']['ateSim3']['value'], 1e-6)
            self.assertLess(m['denseDepth']['input']['modes']['sim3']['absRel'], 1e-5)
            # Re-adapting into the same directory with the same bytes is allowed; other bytes are never overwritten.
            adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out)
            # The command line: the arrays land beside --out; --method-id keeps a trained splat's row apart from DA3's.
            (run / 'map.json').write_text(json.dumps(mapping))
            cli_out = pathlib.Path(tmp) / 'cli'
            cli_out.mkdir()
            argv = ['adapt', '--method', 'learned', '--result', str(run / 'reconstruction.json'), '--frame-map', str(run / 'map.json'),
                    '--condition', 'images-only', '--set', 'all8', '--out', str(cli_out / 'r.json')]
            self.assertEqual(cli.main(argv + ['--method-id', 'splat/v1']), 0)
            written = json.loads((cli_out / 'r.json').read_text())
            self.assertEqual((written['methodId'], written['adaptedMethodId'], written['sourceSha256']), ('splat/v1', doc['methodId'], sha))
            self.assertTrue((cli_out / 'geometry' / ('%s.npy' % self.keys[3])).is_file())
            self.assertEqual(cli.main(['adapt', '--method', 'f4', '--result', str(run / 'reconstruction.json'), '--frame-map', str(run / 'map.json'),
                                       '--condition', 'images-only', '--set', 'all8', '--out', str(cli_out / 'f.json'), '--init-grid', '5,2']), 2)
            np.save(out / 'depth' / ('%s.npy' % self.keys[0]), np.zeros((H, W), np.float32))
            with self.assertRaises(ec.Refusal):
                adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out)
        for change in ('tamper', 'manifest', 'schema'):
            with tempfile.TemporaryDirectory() as tmp:
                run, out = pathlib.Path(tmp) / 'run', pathlib.Path(tmp) / 'out'
                run.mkdir(); out.mkdir()
                doc, mapping, sha, _ = self.learned_run(run, tamper=change == 'tamper')
                if change == 'manifest':
                    doc = dict(doc, artifacts={'manifest': 'artifacts.json', 'sha256': '0' * 64})
                if change == 'schema':
                    doc = dict(doc, sourceSchema='other/v1')
                with self.assertRaises(ec.Refusal):
                    adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out)

    def test_learned_init_points_are_the_runs_own_pixels_scored_as_their_own_method(self):
        with tempfile.TemporaryDirectory() as tmp:
            run, out = pathlib.Path(tmp) / 'run', pathlib.Path(tmp) / 'out'
            run.mkdir(); out.mkdir()
            doc, mapping, sha, _ = self.learned_run(run, nan_at=(3, 3))  # not on the 20/2 grid: ignored
            recon = adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out, init_grid=(20, 2))
            per_view = len(range(2, H, 20)) * len(range(2, W, 20))
            self.assertEqual(recon['methodId'], adapters.INIT_METHOD)
            self.assertEqual((recon['initGrid']['points'], recon['initGrid']['pointsPerView'][self.keys[0]]), (per_view * len(self.keys), per_view))
            first = recon['models'][0]['points'][0]
            self.assertEqual((first['frames'], first['support'], first['observations'][0]['xy']), ([self.keys[0]], 1, [2.0, 2.0]))
            m = self.score(recon, out)['models'][0]
            points = m['points']
            self.assertLess(points['depth']['modes']['sim3']['absRel'], 1e-5)
            self.assertEqual(points['falseGeometry']['count'], 0)
            self.assertLess(points['multiViewConsistency']['reprojectionPx']['median'], 1e-3)
            self.assertGreater(points['multiViewConsistency']['againstOtherViewsDepth']['agreeingFraction'], 0.99)
            self.assertGreater(points['coverage']['pixelCoverage'], 0)
            # The same document is DA3's own row without the grid: the two never share a table.
            self.assertNotEqual(adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out)['methodId'], adapters.INIT_METHOD)
        with tempfile.TemporaryDirectory() as tmp:
            run, out = pathlib.Path(tmp) / 'run', pathlib.Path(tmp) / 'out'
            run.mkdir(); out.mkdir()
            doc, mapping, sha, _ = self.learned_run(run, nan_at=(22, 42))  # on the grid: the frozen rule refuses, never filters
            with self.assertRaises(ec.Refusal):
                adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out, init_grid=(20, 2))
            with self.assertRaises(ec.Refusal):
                adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out, init_grid=(5, 5))

    def test_da3_localization_binds_the_learned_artifacts(self):
        with tempfile.TemporaryDirectory() as tmp:
            run, out = pathlib.Path(tmp) / 'run', pathlib.Path(tmp) / 'out'
            run.mkdir(); out.mkdir()
            keys, held = self.keys[:6], self.keys[6]
            doc, mapping, sha, _ = self.learned_run(run)
            recon = adapters.from_learned(doc, mapping, 'images-only', 'all8', source_sha=sha, source_dir=run, out_dir=out)
            learned = recon['learnedArtifacts']
            Rh, th = gt_frame(held, *self.cams[held])
            mapping = dict(mapping, **{'a' * 64: held})
            loc = {'schema': adapters.LOCALIZATION_SCHEMA, 'method': adapters.LOCALIZATION_METHOD_DA3, 'modelMutated': False,
                   'model': {'sha256': sha, 'sha256After': sha, 'manifestSha256': learned['manifestSha256'], 'manifestSha256After': learned['manifestSha256'],
                             'arraysSha256': learned['arraysSha256'], 'arraysSha256After': learned['arraysSha256']},
                   'frames': [{'displaySha256': 'a' * 64, 'status': 'registered', 'reason': None, 'params': CAM['params'], 'width': W, 'height': H,
                               'worldToCameraR': (Rh @ Q.T).tolist(), 'worldToCameraT': (SIM_SCALE * th - Rh @ Q.T @ U).tolist()}]}
            recon['inputFrames'] = keys  # keep the held-back key out of the inputs for this check
            recon['models'][0]['frames'] = [f for f in recon['models'][0]['frames'] if f['key'] in keys]
            with_held = adapters.add_localization(recon, loc, mapping)
            self.assertEqual(with_held['heldOutLocalization']['method'], adapters.LOCALIZATION_METHOD_DA3)
            self.assertEqual([f['key'] for f in with_held['models'][0]['frames'] if f['role'] == 'held-out'], [held])
            for model in ({'arraysSha256After': '0' * 64}, {'manifestSha256': '0' * 64}, {'sha256': '0' * 64}):
                with self.assertRaises(ec.Refusal):
                    adapters.add_localization(recon, dict(loc, model=dict(loc['model'], **model)), mapping)
            with self.assertRaises(ec.Refusal):  # an incremental localization cannot be attached to a DA3 run
                adapters.add_localization(recon, dict(loc, method=adapters.LOCALIZATION_METHOD), mapping)
            with self.assertRaises(ec.Refusal):  # a held-back photograph that was a DA3 input
                adapters.add_localization(recon, dict(loc, frames=[dict(loc['frames'][0], displaySha256=doc['inputFrames'][0])]), mapping)

    def test_projection_round_trips_with_distortion(self):
        cam = {'model': 'OPENCV', 'params': [500, 505, 320, 240, 0.2, -0.3, 0.001, -0.002], 'width': 640, 'height': 480}
        X = np.array([[0.3, -0.2, 2.0], [-0.5, 0.4, 3.0]])
        uv, z = ec.project(cam, np.eye(3), np.zeros(3), X)
        self.assertTrue(np.allclose(ec.unproject(cam, uv, z), X, atol=1e-9))


if __name__ == '__main__':
    loader = unittest.defaultTestLoader
    suite = loader.loadTestsFromTestCase(Harness)
    names = [t.id().rsplit('.', 1)[-1] for t in suite]
    result = unittest.TestResult()
    suite.run(result)
    failed = {t.id().rsplit('.', 1)[-1]: tb for t, tb in result.failures + result.errors}
    print(json.dumps({'ran': result.testsRun, 'skipped': len(result.skipped),
                      'results': {n: 'ok' if n not in failed else 'FAIL: ' + failed[n][-1200:] for n in names}}))
    sys.exit(0 if result.wasSuccessful() else 1)
