"""scene-geometry-incremental/v1 service side (stdlib): closed parameters, declared budget, the zero-usable-frame
refusal before any solver runs, and the derived tool recipe."""
import copy
import json
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import protocol  # noqa: E402
import incremental_adapter as adapter  # noqa: E402
import incremental_policy as ip  # noqa: E402
from protocol import Refusal  # noqa: E402

KEEP = []  # temporary directories live until the module ends
UUIDS = ['%08x-0000-4000-8000-%012x' % (n, n) for n in range(1, 400)]


def frame(index, width=640, height=480, record=None, kind='photo-normalization'):
    receipt = UUIDS[index * 4]
    s = {'id': '%s:0' % receipt, 'sourceEvidenceId': UUIDS[index * 4 + 1], 'receiptId': receipt, 'streamIndex': 0, 'decodedOrdinal': 0,
         'pts': '0', 'timeBaseNumerator': '1', 'timeBaseDenominator': '1', 'nativeSha256': '%064x' % (index * 2 + 1), 'displaySha256': '%064x' % (index * 2 + 2),
         'nativeArtifactId': UUIDS[index * 4 + 2], 'displayArtifactId': UUIDS[index * 4 + 3], 'width': width, 'height': height, 'bitDepth': 8,
         'nativePixelFormat': 'rgb24', 'decoderBuild': 'f' * 64, 'conversionPath': ['derived: photo-normalization/v1, not a native decode'], 'displayConversion': [], 'statistics': {}, 'inputOrder': index}
    return {'id': s['id'], 'sourceKind': kind, 'sourceIdentity': s, 'recordSha256': record if record is not None else ('%064x' % (index * 2 + 1000) if kind == 'photo-normalization' else None), 'masks': [], 'inputOrder': index}


def parameters(frames, **policy):
    return {'policy': {**ip.DEFAULT_POLICY, **policy}, 'frames': frames}


class Runner:
    def __init__(self, params):
        self.request = {'parameters': params};self.reports = {}

    def json_report(self, name, value): self.reports[name] = value;return name

    def run(self, *args, **kwargs): raise AssertionError('the solver must not run')


class Files:
    """Scoped input files for prepare(): display PNG stand-ins and normalization records."""
    def __init__(self, frames, prior=None):
        self.tmp = tempfile.TemporaryDirectory();KEEP.append(self.tmp);root = pathlib.Path(self.tmp.name);self.paths = {}
        for f in frames:
            s = f['sourceIdentity'];png = root / (s['displaySha256'] + '.png');png.write_bytes(b'png');self.paths[s['displaySha256']] = png
            if f['recordSha256']:
                rec = root / (f['recordSha256'] + '.json')
                rec.write_text(json.dumps({'schema': 'forensic-photo-normalization/v1', 'outputs': {'png': {'sha256': s['displaySha256']}}, 'frame': {'outputSha256': s['nativeSha256']},
                                           'intrinsicsPrior': prior or {'status': 'unknown', 'label': 'declared metadata prior, not a calibration', 'params': None}}))
                self.paths[f['recordSha256']] = rec


class IncrementalService(unittest.TestCase):
    def test_declared_budget_and_parameter_bounds(self):
        self.assertEqual(protocol.resources('scene-geometry-incremental'), {'ramBytes': 2147483648, 'scratchBytes': 268435456, 'threads': 4, 'timeoutSeconds': 1800, 'gpu': False})
        self.assertEqual(protocol.resources('photo-normalization')['threads'], 1)
        frames = [frame(0), frame(1)]
        self.assertEqual(protocol.parameters('scene-geometry-incremental', parameters(frames))['policy']['maxImageSize'], 1024)
        protocol.parameters('scene-geometry-incremental', parameters(frames, maxImageSize=2048))
        for bad in ({'maxImageSize': 2049}, {'threads': 5}, {'threads': 0}, {'maxFrames': 65}, {'thresholds': 'relaxed'}, {'intrinsicsMode': 'guess'},
                    {'intrinsicsMode': 'analyst-calibration'}, {'guardMaxViewAngleDegrees': 0}):
            with self.assertRaises(Refusal, msg=bad): protocol.parameters('scene-geometry-incremental', parameters(frames, **bad))
        selection = [frame(0, kind='frame-selection', record=None), frame(1, kind='frame-selection', record=None)]
        protocol.parameters('scene-geometry-incremental', parameters(selection))
        with self.assertRaises(Refusal): protocol.parameters('scene-geometry-incremental', parameters(selection, intrinsicsMode='metadata-prior'))
        swapped = copy.deepcopy(frames);swapped[0]['inputOrder'] = 1
        with self.assertRaises(Refusal): protocol.parameters('scene-geometry-incremental', parameters(swapped))
        with self.assertRaises(Refusal): protocol.parameters('scene-geometry-incremental', parameters([frame(i) for i in range(65)]))

    def test_no_usable_frame_is_refused_before_any_solver_runs_with_every_reason(self):
        frames = [frame(0, 2048, 1536), frame(1, 2048, 1536)]
        files = Files(frames);runner = Runner(parameters(frames))
        with self.assertRaises(Refusal) as caught: adapter.analyze_incremental(runner, files.paths)
        self.assertEqual(caught.exception.code, 'geometry-no-usable-frames')
        self.assertIn('fewer than two frames are usable (0 of 2)', str(caught.exception))
        self.assertEqual(str(caught.exception).count('unsupported dimensions: this run declares 32-1024 pixels per axis'), 2)
        self.assertEqual(runner.reports, {}, 'nothing was handed to the child')

    def test_one_usable_frame_is_also_refused_and_the_declared_size_option_admits_larger_frames(self):
        frames = [frame(0, 2048, 1536), frame(1)]
        with self.assertRaises(Refusal) as caught: adapter.analyze_incremental(Runner(parameters(frames)), Files(frames).paths)
        self.assertIn('(1 of 2)', str(caught.exception))
        request, usable = adapter.prepare(parameters(frames, maxImageSize=2048), Files(frames).paths)
        self.assertEqual(usable, 2)

    def test_metadata_prior_mode_rejects_frames_whose_prior_is_unknown_instead_of_inventing_one(self):
        frames = [frame(0), frame(1)]
        request, usable = adapter.prepare(parameters(frames, intrinsicsMode='metadata-prior'), Files(frames).paths)
        self.assertEqual(usable, 0);self.assertTrue(all('metadata prior unknown' in f['rejectionReasons'][0] for f in request['frames']))
        known = {'status': 'declared-metadata-prior', 'label': 'declared metadata prior, not a calibration', 'params': [700., 700., 320., 240.], 'formula': 'f', 'uncertainty': 'u'}
        request, usable = adapter.prepare(parameters(frames, intrinsicsMode='metadata-prior'), Files(frames, known).paths)
        self.assertEqual(usable, 2);self.assertEqual(request['frames'][0]['prior']['params'], [700., 700., 320., 240.])

    def test_a_record_that_does_not_describe_its_frame_is_refused(self):
        frames = [frame(0), frame(1)];files = Files(frames)
        pathlib.Path(files.paths[frames[0]['recordSha256']]).write_text(json.dumps({'schema': 'forensic-photo-normalization/v1', 'outputs': {'png': {'sha256': '0' * 64}}, 'frame': {'outputSha256': '0' * 64}}))
        with self.assertRaises(Refusal): adapter.prepare(parameters(frames), files.paths)

    def test_the_tool_recipe_is_the_pinned_geometry_interpreter_running_the_owned_script(self):
        template = {'executable': {'path': '/env/bin/python', 'sha256': 'a' * 64, 'byteLength': 1}, 'readDirs': ['/env/lib'], 'directoryFiles': [{'path': '/env/lib/x', 'sha256': 'b' * 64, 'byteLength': 1}],
                    'readFiles': [{'path': '/lib/libc.so', 'sha256': 'c' * 64, 'byteLength': 1}], 'script': {'path': '/old/geometry_child.py', 'sha256': 'd' * 64, 'byteLength': 1}, 'versionOutput': 'pycolmap3.13.0 CPU'}
        tool = adapter.derive_tool(template, adapter.source_record())
        self.assertEqual(tool['executable'], template['executable']);self.assertEqual(tool['readDirs'], template['readDirs'])
        self.assertEqual(tool['script'], adapter.source_record());self.assertTrue(tool['script']['path'].endswith('/geometry_incremental.py'))
        self.assertEqual([row['path'] for row in tool['readFiles']], ['/lib/libc.so', str(adapter.HERE / 'geometry_child.py')])
        self.assertIn('scene-geometry-incremental/v1', tool['versionOutput'])
        with self.assertRaises(ValueError): adapter.derive_tool(template, {**adapter.source_record(), 'sha256': '0' * 64})


def execute(analyzer, inputs, params):
    return {'version': 1, 'action': 'execute', 'attemptId': UUIDS[398], 'leaseToken': 'a' * 32, 'specSha256': 'e' * 64,
            'analyzer': {'id': analyzer, 'version': protocol.CURRENT_REVISIONS[analyzer], 'implementationSha256': 'b' * 64, 'environmentSha256': 'c' * 64},
            'inputs': inputs, 'parameters': params, 'resources': protocol.resources(analyzer)}


def photo_inputs(frames):
    """The closure Cockpit builds for normalized photographs: each one's display PNG, then its normalization record."""
    rows = []
    for f in frames:
        s = f['sourceIdentity']
        for sha, role, artifact in ((s['displaySha256'], 'geometry-display-input', s['displayArtifactId']), (f['recordSha256'], 'photo-normalization-record', s['nativeArtifactId'])):
            rows.append({'evidenceId': s['sourceEvidenceId'], 'sha256': sha, 'byteLength': 1000, 'role': role, 'ordinal': len(rows), 'storage': 'derived', 'artifactId': artifact})
    return rows


class StageInputBound(unittest.TestCase):
    """The TUM stop of 2026-12-11: 60 photographs (120 inputs) were refused by a 64-input bound Cockpit never checked."""
    def test_the_declared_photograph_limit_fits_the_stage_bound_with_every_record(self):
        self.assertEqual(ip.MAX_INPUTS, 3 * ip.MAX_FRAMES + 1)
        for count in (60, ip.MAX_FRAMES):
            frames = [frame(i) for i in range(count)];inputs = photo_inputs(frames)
            self.assertEqual(len(inputs), 2 * count)
            request = execute('scene-geometry-incremental', inputs, parameters(frames))
            self.assertEqual(protocol.request(copy.deepcopy(request)), request)
        # 65 photographs, each with every input and record it brings, are refused: the limit is the photographs'.
        frames = [frame(i) for i in range(ip.MAX_FRAMES + 1)]
        with self.assertRaisesRegex(Refusal, 'One to 64 source frames'):
            protocol.request(execute('scene-geometry-incremental', photo_inputs(frames), parameters(frames)))

    def test_the_incremental_bound_is_exact_and_no_other_stage_is_widened(self):
        frames = [frame(i) for i in range(2)];inputs = photo_inputs(frames)
        over = inputs + [dict(inputs[0], ordinal=n) for n in range(len(inputs), ip.MAX_INPUTS + 1)]
        with self.assertRaisesRegex(Refusal, 'registered stage bound'): protocol.request(execute('scene-geometry-incremental', over, parameters(frames)))
        # At the bound the count check passes and the request reaches its next check (parameters are valid, so it is accepted).
        protocol.request(execute('scene-geometry-incremental', over[:ip.MAX_INPUTS], parameters(frames)))
        self.assertEqual(protocol.STAGE_MAX_INPUTS, 64)
        for analyzer in ('frame-selection', 'scene-geometry', 'arc-analysis'):
            rows = [dict(inputs[0], ordinal=n) for n in range(protocol.STAGE_MAX_INPUTS + 1)]
            with self.assertRaisesRegex(Refusal, 'registered stage bound', msg=analyzer): protocol.request(execute(analyzer, rows, {}))


if __name__ == '__main__':
    unittest.main()
