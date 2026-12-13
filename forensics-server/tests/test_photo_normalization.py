"""photo-normalization/v1 with the real pinned FFmpeg 6.1.1 and the capsule's ExifTool (service share, stdlib only).

Fixtures are made here with the same tools: an FFmpeg test-pattern JPEG, then ExifTool writes the declared
orientation and focal length into a copy. The runner executes the tools directly (no sandbox); the sandboxed path
is the existing Runner, which this analyzer uses unchanged.
"""
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import tempfile
import types
import unittest
import uuid

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import analyzers  # noqa: E402
import photo_normalization as pn  # noqa: E402
from protocol import Refusal  # noqa: E402

FFMPEG, FFPROBE = '/usr/bin/ffmpeg', '/usr/bin/ffprobe'
CAPSULE = pathlib.Path(os.environ.get('FORENSICS_TOOL_CAPSULE', os.path.expanduser('~/.local/share/zerobandwidth/forensics-runtime-v1/tool-capsule.json')))


def exiftool_command():
    """The capsule's pinned ExifTool. A missing capsule fails this module loudly; it is never skipped."""
    tool = json.loads(CAPSULE.read_text())['tools']['exiftool']
    return [tool['executable']['path'], tool['script']['path']], tool


def sha(path): return hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest()


class DirectRunner:
    def __init__(self, directory, source, parameters, mutate_during_ffmpeg=None):
        self.directory = pathlib.Path(directory);self.directory.mkdir(mode=0o700)
        self.request = {'parameters': parameters, 'inputs': [{'evidenceId': str(uuid.uuid4()), 'sha256': sha(source), 'byteLength': pathlib.Path(source).stat().st_size, 'role': 'source', 'ordinal': 0}]}
        self.output_roles = {};self.sequence = 0;self.reports = {};self.mutate = mutate_during_ffmpeg
        command, exiftool = exiftool_command();self.exiftool = command
        self.inventory = types.SimpleNamespace(tools={'ffmpeg': {'executable': {'sha256': sha(FFMPEG)}, 'versionOutput': 'ffmpeg version 6.1.1\n'},
                                                      'ffprobe': {'executable': {'sha256': sha(FFPROBE)}}, 'exiftool': {**exiftool, 'versionOutput': '13.59\n'}})

    def run(self, name, args, input_path, outputs=(), max_file_bytes=None, additional_inputs=()):
        self.sequence += 1
        out = self.directory.parent / ('command-%02d.stdout' % self.sequence);err = self.directory.parent / ('command-%02d.stderr' % self.sequence)
        exe = {'ffmpeg': [FFMPEG], 'ffprobe': [FFPROBE], 'exiftool': self.exiftool}[name]
        with open(out, 'wb') as o, open(err, 'wb') as e: subprocess.run(exe + list(args), stdout=o, stderr=e, check=True)
        if name == 'ffmpeg' and self.mutate: self.mutate()
        return out, err, [self.directory / n for n in outputs]

    def allocate(self, name):
        path = self.directory / name;path.touch(exist_ok=False);return path

    def check_budget(self): pass

    def json_report(self, name, value):
        path = self.allocate(name);path.write_text(json.dumps(value));self.reports[name] = value;self.output_roles[name] = 'analysis-report';return path


def policy(bound=1024): return {'version': pn.POLICY_VERSION, 'maxLongSide': bound, 'kernel': 'area', 'applyOrientation': True}


class PhotoNormalization(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory();self.root = pathlib.Path(self.tmp.name)

    def tearDown(self): self.tmp.cleanup()

    def jpeg(self, name, width, height, **tags):
        plain = self.root / ('plain-' + name)
        subprocess.run([FFMPEG, '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=%dx%d:rate=1' % (width, height), '-frames:v', '1', '-q:v', '2', '-y', str(plain)], check=True)
        if not tags: return plain
        target = self.root / name
        command, _ = exiftool_command()
        subprocess.run(command + ['-config', '', '-n', *('-%s=%s' % kv for kv in tags.items()), '-o', str(target), str(plain)], check=True, capture_output=True)
        return target

    def stored_rgb(self, path, width, height):
        raw = subprocess.run([FFMPEG, '-v', 'error', '-noautorotate', '-i', str(path), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], check=True, capture_output=True).stdout
        self.assertEqual(len(raw), width * height * 3)
        return raw

    def normalize(self, source, bound=1024, mutate=None):
        runner = DirectRunner(self.root / ('out-%s' % uuid.uuid4().hex[:8]), source, policy(bound), mutate)
        findings, limitations = pn.normalize(runner, str(source), analyzers.load_json, analyzers.stats, analyzers.finding)
        return runner, findings

    def test_rotated_jpeg_becomes_upright_with_swapped_dimensions_and_the_original_is_untouched(self):
        source = self.jpeg('six.jpg', 320, 240, **{'IFD0:Orientation': 6, 'ExifIFD:FocalLengthIn35mmFormat': 26, 'ExifIFD:FocalLength': 4.2})
        before = (sha(source), source.stat().st_size, source.stat().st_mtime_ns)
        runner, findings = self.normalize(source)
        record = runner.reports['normalization.json']
        self.assertEqual(record['dimensions'], {'source': {'width': 320, 'height': 240}, 'oriented': {'width': 240, 'height': 320}, 'output': {'width': 240, 'height': 320}})
        self.assertEqual((sha(source), source.stat().st_size, source.stat().st_mtime_ns), before, 'the original is never modified')
        self.assertTrue(record['source']['unchangedCheck']['equalToAcquired'])
        # Orientation 6 displays the stored raster turned 90 degrees clockwise: derivative[y][x] = stored[H-1-x][y].
        stored = self.stored_rgb(source, 320, 240);planes = (runner.directory / 'normalized-rgb24.raw').read_bytes()

        def mean_difference(mapping):
            total = 0;count = 0
            for y in range(0, 320, 7):
                for x in range(0, 240, 7):
                    sy, sx = mapping(x, y);a = (y * 240 + x) * 3;b = (sy * 320 + sx) * 3
                    total += sum(abs(planes[a + c] - stored[b + c]) for c in range(3));count += 3
            return total / count
        clockwise = mean_difference(lambda x, y: (239 - x, y))
        counter = mean_difference(lambda x, y: (x, 319 - y))
        self.assertLess(clockwise, 6, 'upright (the chroma of a transposed 4:2:0 decode differs slightly)')
        self.assertGreater(counter, 4 * clockwise + 10, 'the other rotation does not match')
        self.assertEqual(record['operations'][1]['parameters']['filters'], ['transpose=1'])
        self.assertEqual(record['operations'][1]['parameters']['cameraAxesDerivativeFromStored'], [[0, -1, 0], [1, 0, 0], [0, 0, 1]])
        orientation = next(f for f in findings if f['id'] == 'photo-normalization-orientation')
        self.assertEqual((orientation['kind'], orientation['value']), ('observation', 6))

    def test_focal_prior_is_rotated_and_rescaled_with_the_image_and_labelled_a_claim(self):
        source = self.jpeg('big-six.jpg', 1600, 1200, **{'IFD0:Orientation': 6, 'ExifIFD:FocalLengthIn35mmFormat': 26})
        runner, findings = self.normalize(source)
        record = runner.reports['normalization.json'];prior = record['intrinsicsPrior']
        self.assertEqual(record['dimensions']['output'], {'width': 768, 'height': 1024})
        stored_focal = 26 * 2000 / pn.FULL_FRAME_DIAGONAL_MM
        self.assertEqual(prior['status'], 'declared-metadata-prior');self.assertEqual(prior['label'], 'declared metadata prior, not a calibration')
        self.assertEqual(prior['storedRasterParams'], [stored_focal, stored_focal, 800, 600])
        self.assertEqual(prior['orientedParams'], [stored_focal, stored_focal, 600, 800], 'the principal point moves with the 90 degree turn')
        for got, want in zip(prior['params'], [stored_focal * .64, stored_focal * .64, 384, 512]): self.assertAlmostEqual(got, want, places=9)
        fact = next(f for f in findings if f['id'] == 'photo-normalization-focal-prior')
        self.assertEqual(fact['kind'], 'hypothesis');self.assertTrue(fact['scope']['assumptions'])
        self.assertIn('intrinsicsPrior', record['claims']['hypothetical'])

    def test_a_ninety_degree_turn_swaps_focal_axes_and_maps_camera_coordinates(self):
        """Every orientation: project a point with the stored camera, move the pixel as the EXIF permutation does, and
        compare with the oriented camera projecting the same point in the derivative's camera axes."""
        width, height = 400, 300;stored = [520., 470., 190., 160.]
        points = [(.3, -.2, 2.), (-.5, .4, 3.), (.1, .1, 1.5)]
        pixel_maps = {1: lambda x, y: (x, y), 2: lambda x, y: (width - x, y), 3: lambda x, y: (width - x, height - y), 4: lambda x, y: (x, height - y),
                      5: lambda x, y: (y, x), 6: lambda x, y: (height - y, x), 7: lambda x, y: (height - y, width - x), 8: lambda x, y: (y, width - x)}
        for orientation, move in pixel_maps.items():
            fx, fy, cx, cy = pn.orient_intrinsics(stored, width, height, orientation);axes = pn.CAMERA_AXES[orientation]
            for X in points:
                u, v = stored[0] * X[0] / X[2] + stored[2], stored[1] * X[1] / X[2] + stored[3]
                Y = [sum(axes[r][c] * X[c] for c in range(3)) for r in range(3)]
                expected = move(u, v);got = (fx * Y[0] / Y[2] + cx, fy * Y[1] / Y[2] + cy)
                self.assertAlmostEqual(got[0], expected[0], places=9, msg='orientation %d' % orientation)
                self.assertAlmostEqual(got[1], expected[1], places=9, msg='orientation %d' % orientation)
        self.assertEqual(pn.orient_intrinsics(stored, width, height, 6)[:2], [470., 520.], '90 degrees swaps fx and fy')

    def test_missing_focal_metadata_is_unknown_never_a_value(self):
        source = self.jpeg('plain.jpg', 320, 240)
        runner, findings = self.normalize(source)
        record = runner.reports['normalization.json']
        self.assertEqual(record['intrinsicsPrior']['status'], 'unknown');self.assertIsNone(record['intrinsicsPrior']['params'])
        self.assertIn('focalLengthIn35mmFormat', record['claims']['unknown']);self.assertIn('orientation', record['claims']['unknown'])
        self.assertEqual(next(f for f in findings if f['id'] == 'photo-normalization-focal-prior')['kind'], 'unknown')

    def test_an_over_bound_photo_is_resized_whole_never_cropped_and_the_bound_is_a_declared_parameter(self):
        source = self.jpeg('wide.jpg', 1200, 600)
        for bound, want in ((1024, (1024, 512)), (2048, (1200, 600)), (1000, (1000, 500))):
            runner, _ = self.normalize(source, bound)
            record = runner.reports['normalization.json'];resample = record['operations'][2]
            self.assertEqual((record['dimensions']['output']['width'], record['dimensions']['output']['height']), want)
            self.assertIsNone(resample['parameters']['crop']);self.assertEqual(resample['parameters']['maxLongSide'], bound)
            self.assertEqual(resample['scale']['x'], resample['scale']['y'])
        with self.assertRaises(Refusal): pn.validate_policy(policy(2049))

    def test_the_record_hash_chain_verifies_against_the_written_files(self):
        source = self.jpeg('chain.jpg', 640, 480, **{'IFD0:Orientation': 3})
        runner, _ = self.normalize(source)
        record = runner.reports['normalization.json'];png = runner.directory / 'normalized.png';planes = runner.directory / 'normalized-rgb24.raw'
        self.assertEqual(record['source']['sha256'], sha(source));self.assertEqual(record['source']['unchangedCheck']['sha256AfterOutputs'], sha(source))
        self.assertEqual(record['outputs']['png']['sha256'], sha(png));self.assertEqual(record['outputs']['planes']['sha256'], sha(planes))
        self.assertEqual(record['frame']['outputSha256'], sha(planes));self.assertEqual(record['frame']['displayProxy']['sha256'], sha(png))
        self.assertEqual(record['operations'][4]['output']['sha256'], sha(png));self.assertEqual(record['operations'][5]['input']['sha256'], sha(png))
        self.assertEqual([op['index'] for op in record['operations']], list(range(6)))
        self.assertEqual(runner.output_roles, {'normalized.png': 'display-proxy', 'normalized-rgb24.raw': 'other', 'normalization.json': 'analysis-report'})
        self.assertTrue(record['frame']['conversionPath'][0].startswith('derived: photo-normalization/v1, not a native decode'))

    def test_an_original_that_changes_during_normalization_is_refused(self):
        source = self.jpeg('moving.jpg', 320, 240)
        with self.assertRaises(Refusal) as caught:
            self.normalize(source, mutate=lambda: source.write_bytes(source.read_bytes() + b'\0'))
        self.assertEqual(caught.exception.code, 'photo-source-changed')

    def test_an_original_that_differs_from_its_acquired_hash_is_refused_before_decoding(self):
        source = self.jpeg('swapped.jpg', 320, 240)
        runner = DirectRunner(self.root / 'out-swapped', source, policy())
        source.write_bytes(source.read_bytes() + b'\0')
        with self.assertRaises(Refusal) as caught: pn.normalize(runner, str(source), analyzers.load_json, analyzers.stats, analyzers.finding)
        self.assertEqual((caught.exception.code, runner.sequence), ('photo-source-identity', 0))

    def test_heic_is_refused_with_a_capture_as_jpeg_instruction(self):
        source = self.root / 'photo.heic';source.write_bytes(b'\0\0\0\x18ftypheic\0\0\0\0mif1heic' + b'\0' * 64)
        runner = DirectRunner(self.root / 'out-heic', source, policy())
        with self.assertRaises(Refusal) as caught: pn.normalize(runner, str(source), analyzers.load_json, analyzers.stats, analyzers.finding)
        self.assertEqual(caught.exception.code, 'photo-format-heic');self.assertIn('as JPEG', str(caught.exception));self.assertEqual(runner.sequence, 0)


if __name__ == '__main__':
    unittest.main()
