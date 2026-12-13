"""Incremental-record training scene, sparse initialization and the lossless PLY (science interpreter: NumPy, Pillow)."""
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE))
import numpy as np
import reconstruction_fixture as fixture
import reconstruction_policy as policy
from reference_reconstruction import incremental as inc


class Scene(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(); cls.out = pathlib.Path(cls.tmp.name)
        cls.geometry, cls.localization, cls.manifest = fixture.build(cls.out, train_views=8)
        cls.paths = {sha: str(cls.out / name) for name, sha in cls.manifest.items()}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_cameras_are_the_record_world_to_camera_pinhole(self):
        train = policy.training_frames(self.geometry)
        cams = inc.training_cameras(train, self.paths, (0, 0, 0))
        self.assertEqual([c.name for c in cams], [f['id'] for f, _ in train])
        for (f, c), cam in zip(train, cams):
            np.testing.assert_allclose(cam.w2c[:3, :3], np.asarray(c['worldToCameraR']))
            np.testing.assert_allclose(cam.center, np.asarray(c['center']), atol=1e-9)
            self.assertEqual((cam.fx, cam.fy, cam.cx, cam.cy), tuple(c['params']))
        self.assertGreater(inc.scene_scale(cams), 3.2)

    def test_sparse_points_take_the_first_observing_frame_colour(self):
        train = policy.training_frames(self.geometry)
        cams = inc.training_cameras(train, self.paths, (0, 0, 0))
        rgb = {f['id']: inc.load_rgb(self.paths[f['displaySha256']]) for f, _ in train}
        points, colours, uncoloured = inc.sparse_points(self.geometry, train, {'cameras': cams, 'rgb': rgb})
        model = self.geometry['models'][0]
        self.assertEqual(points.shape, (len(model['points']), 3)); self.assertEqual(colours.shape, points.shape)
        first = cams[0]
        pix, ok = inc.project_points(first, points[:1].astype(np.float64))
        if ok[0] and 0 <= pix[0, 0] < first.width and 0 <= pix[0, 1] < first.height:
            np.testing.assert_array_equal(colours[0], rgb[first.name][int(pix[0, 1]), int(pix[0, 0])])
        self.assertLess(uncoloured, len(points))
        self.assertTrue(((colours >= 0) & (colours <= 1)).all())

    def test_heldout_cameras_come_from_the_localization_record_only(self):
        held = [f for f in self.localization['frames'] if f['status'] == 'registered']
        cams = inc.heldout_cameras(held, self.paths, (0, 0, 0))
        self.assertEqual([c.split for c in cams], ['test', 'test'])
        self.assertFalse({f['displaySha256'] for f in held} & policy.mapper_frames(self.geometry))


class LearnedInit(unittest.TestCase):
    """gaussian-reconstruction-da3-init/v1: DA3-BASE's own per-pixel points at the frozen stride, coloured by the photograph."""
    INIT = {'kind': 'learned-dense', 'source': 'da3-geometry-per-pixel', 'stride': 5, 'offset': 2, 'colour': 'training-photograph-pixel',
            'confidenceFilter': 'none', 'opacity': '0.1', 'scale': '1.0', 'knn': 3}

    def archive(self, directory, views=2, edit=None, compress=False):
        import io, zipfile
        yy, xx = np.mgrid[0:480, 0:640]
        members, files, train, rgb = {}, {}, [], {}
        for v in range(views):
            key = ('%x' % (v + 1)) * 64
            world = np.stack([xx, yy, np.full_like(xx, v)], -1).astype('<f4')
            if edit: edit(v, world)
            buffer = io.BytesIO(); np.save(buffer, world); raw = buffer.getvalue()
            name = 'geometry/%s.npy' % key
            members[name] = raw
            files[name] = {'sha256': hashlib.sha256(raw).hexdigest(), 'bytes': len(raw), 'shape': [480, 640, 3], 'dtype': '<f4'}
            frame = {'id': key, 'displaySha256': key, 'width': 640, 'height': 480}
            train.append((frame, {'frameId': key, 'params': [500, 500, 320, 240], 'worldToCameraR': [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 'worldToCameraT': [0, 0, 0]}))
            rgb[key] = (np.stack([xx / 640., yy / 480., np.full(xx.shape, v / 2.)], -1)).astype(np.float32)
        path = pathlib.Path(directory) / 'learned-geometry-arrays.npz'
        with zipfile.ZipFile(path, 'w', compression=zipfile.ZIP_DEFLATED if compress else zipfile.ZIP_STORED) as z:
            for name in sorted(members): z.writestr(name, members[name])
        return path, files, train, rgb

    def test_points_are_the_runs_own_pixels_at_the_frozen_stride_coloured_by_the_photograph(self):
        with tempfile.TemporaryDirectory() as d:
            path, files, train, rgb = self.archive(d)
            points, colours, counts = inc.learned_points(path, files, train, rgb, self.INIT)
        self.assertEqual(counts, [policy.dense_grid(640, 480, 5, 2)] * 2)
        self.assertEqual(points.shape, (2 * 12288, 3)); self.assertEqual(points.dtype, np.float32)
        np.testing.assert_array_equal(points[0], [2, 2, 0]); np.testing.assert_array_equal(points[1], [7, 2, 0])
        np.testing.assert_array_equal(points[128], [2, 7, 0]); np.testing.assert_array_equal(points[12288], [2, 2, 1])
        np.testing.assert_array_equal(points[12287], [637, 477, 0])
        np.testing.assert_allclose(colours[1], [7 / 640., 2 / 480., 0], rtol=1e-6)
        np.testing.assert_allclose(colours[12288], [2 / 640., 2 / 480., .5], rtol=1e-6)

    def test_a_member_that_differs_from_its_manifest_or_is_compressed_is_refused(self):
        with tempfile.TemporaryDirectory() as d:
            path, files, train, rgb = self.archive(d)
            tampered = {k: dict(v) for k, v in files.items()}; tampered[next(iter(tampered))]['sha256'] = '0' * 64
            with self.assertRaises(ValueError):
                inc.learned_points(path, tampered, train, rgb, self.INIT)
            reshaped = {k: dict(v, shape=[480, 640, 4]) for k, v in files.items()}
            with self.assertRaises(ValueError):
                inc.learned_points(path, reshaped, train, rgb, self.INIT)
        with tempfile.TemporaryDirectory() as d:
            path, files, train, rgb = self.archive(d, compress=True)
            with self.assertRaises(ValueError):
                inc.learned_points(path, files, train, rgb, self.INIT)

    def test_a_non_finite_sampled_point_refuses_rather_than_filters(self):
        def hole(v, world): world[7, 12] = np.nan  # a sampled pixel (offset 2, stride 5)
        with tempfile.TemporaryDirectory() as d:
            path, files, train, rgb = self.archive(d, edit=hole)
            with self.assertRaises(ValueError):
                inc.learned_points(path, files, train, rgb, self.INIT)
        def unsampled(v, world): world[0, 0] = np.nan  # not on the grid: never read
        with tempfile.TemporaryDirectory() as d:
            path, files, train, rgb = self.archive(d, edit=unsampled)
            self.assertEqual(inc.learned_points(path, files, train, rgb, self.INIT)[2], [12288, 12288])

    def test_learned_training_cameras_load_with_the_gsplat_pixel_centre(self):
        document = {'schema': policy.LEARNED_SCHEMA, 'sourceSchema': policy.LEARNED_SOURCE_SCHEMA, 'methodKind': 'learned-estimate',
                    'processing': {'intrinsicsMapping': 'scaled to source pixels, principal point shifted by -0.5 (W/2 corner-origin -> integer pixel centres)'},
                    'inputFrames': ['1' * 64], 'models': [{'index': 0, 'primary': True, 'frames': [{'key': '1' * 64, 'role': 'input',
                    'camera': {'model': 'PINHOLE', 'params': [554.9, 563.1, 319.5, 239.5], 'width': 640, 'height': 480},
                    'worldToCameraR': [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 'worldToCameraT': [0, 0, 0]}]}]}
        cams = inc.training_cameras(policy.learned_training_frames(document), {'1' * 64: '/nonexistent.png'}, (0, 0, 0))
        self.assertEqual((cams[0].fx, cams[0].fy, cams[0].cx, cams[0].cy), (554.9, 563.1, 320.0, 240.0))


class Ply(unittest.TestCase):
    def arrays(self, n=5):
        rng = np.random.default_rng(1)
        return (rng.normal(size=(n, 3)).astype(np.float32), rng.normal(size=(n, 1, 3)).astype(np.float32), rng.normal(size=(n, 15, 3)).astype(np.float32),
                rng.normal(size=(n,)).astype(np.float32), rng.normal(size=(n, 3)).astype(np.float32), rng.normal(size=(n, 4)).astype(np.float32))

    def test_round_trip_layout_and_hash(self):
        means, sh0, shN, opa, scales, quats = self.arrays()
        rows = inc.ply_rows(means, sh0, shN, opa, scales, quats)
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / 'gaussians.ply'; path.touch(0o600)
            fd = os.open(path, os.O_WRONLY)
            try:
                size = inc.write_ply(fd, rows)
            finally:
                os.close(fd)
            self.assertEqual(size, path.stat().st_size)
            self.assertEqual(size, len(inc.ply_header(5)) + 5 * policy.PLY_BYTES_PER_GAUSSIAN)
            count, back = inc.read_ply(str(path), 1 << 20)
            self.assertEqual(count, 5)
            np.testing.assert_array_equal(back[:, 0:3], means)
            np.testing.assert_array_equal(back[:, 6:9], sh0.reshape(5, 3))
            np.testing.assert_array_equal(back[:, 9:24], shN[:, :, 0])  # f_rest channel-major: all red coefficients first
            np.testing.assert_array_equal(back[:, 54], opa); np.testing.assert_array_equal(back[:, 58:62], quats)
            first = hashlib.sha256(path.read_bytes()).hexdigest()
            fd = os.open(path, os.O_WRONLY | os.O_TRUNC)
            try:
                inc.write_ply(fd, inc.ply_rows(means, sh0, shN, opa, scales, quats))
            finally:
                os.close(fd)
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), first)

    def test_non_finite_or_wrong_layout_is_refused(self):
        means, sh0, shN, opa, scales, quats = self.arrays()
        means[2, 1] = np.nan
        with self.assertRaises(ValueError):
            inc.ply_rows(means, sh0, shN, opa, scales, quats)
        means, sh0, shN, opa, scales, quats = self.arrays()
        with self.assertRaises(ValueError):
            inc.ply_rows(means, sh0, shN[:, :8], opa, scales, quats)

    def test_reader_refuses_truncated_or_foreign_files(self):
        means, sh0, shN, opa, scales, quats = self.arrays()
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / 'g.ply'
            path.write_bytes(inc.ply_header(5) + inc.ply_rows(means, sh0, shN, opa, scales, quats).tobytes()[:-4])
            with self.assertRaises(ValueError):
                inc.read_ply(str(path), 1 << 20)
            path.write_bytes(inc.ply_header(5).replace(b'f_dc_0', b'red') + inc.ply_rows(means, sh0, shN, opa, scales, quats).tobytes())
            with self.assertRaises(ValueError):
                inc.read_ply(str(path), 1 << 20)
            path.write_bytes(inc.ply_header(5) + inc.ply_rows(means, sh0, shN, opa, scales, quats).tobytes())
            with self.assertRaises(ValueError):
                inc.read_ply(str(path), 100)

    def test_psnr_is_finite_for_identical_images(self):
        a = np.zeros((4, 4, 3), np.float32)
        self.assertEqual(inc.psnr(a, a), 120.0)


class SyntheticViews(unittest.TestCase):
    """The trainer's synthetic-view pieces that need NumPy or Pillow: the seeded draws, the mask reader, the masked target."""
    SYNTH = '3dgs-tum-640x480-30k-da3init-synthetic/v1'

    def test_default_configurations_draw_exactly_as_before_with_numpy(self):
        reg = policy.registry()
        for key in ('3dgs-tum-640x480-30k-da3init/v1', '3dgs-tum-640x480-30k/v1'):
            config = reg['configs'][key]
            existing = np.random.default_rng(config['seed'])
            before = [int(existing.integers(0, 8)) for _ in range(config['steps'])]  # the child's draw before synthetic views existed
            rng = np.random.default_rng(config['seed'])
            after = [policy.next_view(config, step, 8, 0, lambda n: int(rng.integers(0, n)), None) for step in range(1, config['steps'] + 1)]
            # assertTrue, not assertEqual: a failing 30,000-item diff takes minutes to render
            self.assertTrue(after == [('real', i) for i in before], 'the default draw sequence changed for %s' % key)

    def test_the_synthetic_run_draws_real_views_from_the_same_generator(self):
        config = policy.registry()['configs'][self.SYNTH]
        default = np.random.default_rng(config['seed'])
        first = [int(default.integers(0, 8)) for _ in range(config['steps'] // 2)]
        rng, other = np.random.default_rng(config['seed']), np.random.default_rng(policy.synthetic_draw_seed(config))
        views = [policy.next_view(config, step, 8, 49, lambda n: int(rng.integers(0, n)), lambda n: int(other.integers(0, n)))
                 for step in range(1, config['steps'] + 1)]
        self.assertTrue([i for kind, i in views if kind == 'real'] == first, "the real draws are not the default run's first draws")
        self.assertEqual(sum(kind == 'synthetic' for kind, _ in views), 15000)
        self.assertEqual(len({i for kind, i in views if kind == 'synthetic'}), 49)

    def test_paired_runs_draw_photographs_exactly_as_the_seeded_baseline_with_numpy(self):
        """The child's generators (np.random.default_rng(seed), and default_rng(extra_draw_seed) for the extra slot): the
        primary steps of the synthetic v2 run and of the compute-matched control draw, in order, exactly the photographs the
        seeded DA3-init baseline draws at the same seed, and the extra slot never touches that generator."""
        reg = policy.registry()['configs']
        baseline = reg['3dgs-tum-640x480-30k-da3init/v2']
        for key, extras in (('3dgs-tum-640x480-30k-da3init-synthetic/v2', 49), ('3dgs-tum-640x480-30k-da3init-compute-matched/v1', 0)):
            config = reg[key]
            for seed in config['seeds']:
                with self.subTest(config=key, seed=seed):
                    g0 = np.random.default_rng(seed)
                    expected = [int(g0.integers(0, 8)) for _ in range(baseline['steps'])]
                    rng, other = np.random.default_rng(seed), np.random.default_rng(policy.extra_draw_seed(config, seed))
                    plans = [policy.step_plan(config, step, 8, extras, lambda n: int(rng.integers(0, n)), lambda n: int(other.integers(0, n)))
                             for step in range(1, config['steps'] + 1)]
                    primary = [p for p in plans if not p['extra']]
                    self.assertTrue([p['index'] for p in primary] == expected, 'the primary draws are not the baseline draws')
                    self.assertTrue([p['clock'] for p in primary] == list(range(1, baseline['steps'] + 1)))
                    self.assertEqual(len({p['index'] for p in plans if p['extra']}), extras or 8)
                    second = np.random.default_rng([seed, 1])
                    self.assertTrue([p['index'] for p in plans if p['extra']] == [int(second.integers(0, extras or 8)) for _ in range(len(primary))],
                                    'the extra slot draws from the generator seeded [run seed, 1]')

    def test_masks_are_eight_bit_l_at_the_frame_size(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as d:
            values = np.zeros((480, 640), np.uint8); values[:, 320:] = 255; values[0, 0] = 128
            path = pathlib.Path(d) / 'MASK_seg00_0008.png'
            Image.fromarray(values, 'L').save(path)
            mask = inc.load_mask(str(path), 640, 480)
            self.assertEqual((mask.shape, mask.dtype, float(mask[0, 0, 0]), float(mask[0, 320, 0]), float(mask[1, 0, 0])),
                             ((480, 640, 1), np.dtype(np.float32), float(np.float32(128) / np.float32(255)), 1.0, 0.0))
            for name, image in (('rgb.png', Image.fromarray(np.zeros((480, 640, 3), np.uint8), 'RGB')), ('small.png', Image.fromarray(values[:240, :320], 'L')),
                                ('alpha.png', Image.fromarray(values, 'L').convert('LA')), ('palette.png', Image.fromarray(values, 'L').convert('P'))):
                image.save(pathlib.Path(d) / name)
                with self.assertRaises(ValueError):
                    inc.load_mask(str(pathlib.Path(d) / name), 640, 480)

    def test_the_masked_target_keeps_valid_pixels_and_returns_the_render_elsewhere(self):
        pred = np.full((2, 2, 3), 0.2, np.float32); target = np.full((2, 2, 3), 0.9, np.float32)
        mask = np.array([[1.0, 0.0], [0.5, 1.0]], np.float32)[..., None]
        out = policy.masked_target(pred, target, mask, lambda t: t.copy())
        np.testing.assert_allclose(out[..., 0], [[0.9, 0.2], [0.55, 0.9]], rtol=1e-6)
        np.testing.assert_allclose(np.abs(out - pred).mean(axis=-1) * (mask[..., 0] == 0), 0, err_msg='no L1 residual where the mask is 0')


if __name__ == '__main__':
    unittest.main()
