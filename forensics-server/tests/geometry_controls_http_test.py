"""Whole-main rehearsal of calibrated controls; HTTP intercepted, temporary data only."""
import contextlib
import copy
import importlib.util
import io
import json
import math
import pathlib
import tempfile
import unittest
import urllib.parse
from unittest.mock import patch

REPO = pathlib.Path(__file__).resolve().parents[2]

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module); return module

helper = load('control_http_helpers', REPO/'forensics-server/tests/geometry_http_qualification_test.py')
driver = load('control_driver', REPO/'scripts/forensics-qualify-geometry-controls.py')
core = driver.core


class HTTP(helper.HTTP):
    def __init__(self, truth, failure=None):
        super().__init__(failure); self.truth = truth; self.receipt_frames = {}; self.raw_calibrations = []; self.geometry_count = 0

    def artifact(self, case, name, value, attempt_id, experiment):
        if name == 'geometry.json':
            self.geometry_count += 1
            truth = self.truth[case['_fixture']]
            frames = []
            for index, identity in enumerate(case['_controlFrames']):
                gt = truth['frames'][index]
                pan = case['_fixture'] == 'pan'
                frames.append({**identity, 'ordering': index, 'state': 'registered',
                    'camera': {'worldToCameraR': gt['worldToCameraR'], 'worldToCameraT': None if pan else gt['worldToCameraT'],
                               'center': None if pan else gt['center']}})
            value = {'schema': 'forensic-geometry/v1', 'chronology': case['_mode'], 'frames': frames,
                     'support': {'connectedComponents': 1, 'rotationOnly': case['_fixture'] == 'pan'}}
            if self.failure == 'repeat-shape' and self.geometry_count == 4:
                value['frames'][2]['camera']['center'] = [0, 3, 0]
                value['frames'][2]['camera']['worldToCameraT'] = [0, -3, 0]
            case['_geometry'] = value
        elif name == 'path-analysis.json':
            unordered = case['_mode'] == 'unordered'
            label = 'insufficient-evidence' if unordered or self.failure == 'wrong-label' else driver.EXPECTED[case['_fixture']]
            value = {'schema': 'forensic-path-analysis/v1', 'sourceGeometrySha256': case['_geometrySha'],
                     'chronology': case['_mode'], 'classification': {'label': label, 'candidate': label,
                     'status': 'insufficient' if label == 'insufficient-evidence' else 'provisional', 'reasons': []},
                     'sensitivity': {'stable': not unordered, 'runs': [{'axis': axis, 'stable': not unordered} for axis in driver.SENSITIVITY_AXES]},
                     'models': {'arc': {'angularSweepDegrees': 64} if case['_fixture'] == 'arc' else None},
                     'rotations': {'increments': []},
                     'observed': [{'frameId': f['id'], 'pts': None if case['_mode'] != 'timed' else str(i),
                                   'timeSeconds': None if case['_mode'] != 'timed' else i/12} for i, f in enumerate(case['_geometry']['frames'])]}
        elif name == 'trajectory.json':
            value = {**value, 'chronology': case['_mode']}
        return super().artifact(case, name, value, attempt_id, experiment)

    def __call__(self, request, timeout=None):
        route = urllib.parse.urlsplit(request.full_url).path
        body = json.loads(request.data) if request.data and request.get_header('Content-type') == 'application/json' else None
        if route.endswith('/evidence') and request.get_method() == 'POST':
            if request.get_header('X-forensic-filename') == 'calibration.json': self.raw_calibrations.append(json.loads(request.data))
        case = None
        if route == '/api/forensics/experiments' and body:
            case = self.cases[body['caseId']]
            case['_fixture'] = case['case']['title'].split('— ')[1].removeprefix('calibrated-').removeprefix('photos-')
            name = body['analyzerId']
            if name == 'frame-selection':
                case['_mode'] = {'video': 'timed', 'ordered-images': 'ordered', 'unordered-images': 'unordered'}[body['parameters']['sourceMode']]
                case['_controlFrames'] = [f for rid in body['sourceReceiptIds'] for f in self.receipt_frames[rid]]
        response = super().__call__(request, timeout)
        if case is None: return response
        value = json.loads(response.getvalue()); response.close()
        name = body['analyzerId']; experiment = case['experiments'][-1]
        if name == 'image-measurements':
            evidence = next(e for e in case['evidence'] if e['id'] == body['evidenceId'])
            self.receipt_frames[body['idempotencyKey']] = [{'id': body['idempotencyKey']+':'+str(i), 'sourceEvidenceId': evidence['id'], 'decodedOrdinal': i} for i in body['parameters']['frameOrdinals']]
        else:
            parents = [a for rid in body['sourceReceiptIds'] for r in case['receipts'] if r['id'] == rid for a in r['outputs']]
            if name == 'scene-geometry':
                parents += [next(e['original'] for e in case['evidence'] if e['id'] == body['parameters']['calibrationEvidenceId'])]
            experiment['inputs'] = [{'evidenceId': case['evidence'][0]['id'], 'artifact': a, 'role': 'source', 'ordinal': i} for i, a in enumerate(parents)]
        experiment['specSha256'] = core.canonical_hash({k: v for k, v in experiment.items() if k != 'specSha256'})
        for receipt in case['receipts']:
            if receipt['id'] == body['idempotencyKey']:
                receipt['inputs'] = [i['artifact'] for i in experiment['inputs']]
                receipt['specSha256'] = experiment['specSha256']
                receipt['receiptSha256'] = core.canonical_hash({k: v for k, v in receipt.items() if k != 'receiptSha256'})
        value['experiment'] = experiment
        return helper.Response(json.dumps(value).encode())


class ControlsMain(unittest.TestCase):
    def preparation(self, root):
        prepared = root/'prepared'; prepared.mkdir(); cases = []; entries = []
        for name in ('pan', 'linear', 'arc'):
            folder = prepared/name; folder.mkdir(); frames = []
            for ordinal in range(6):
                p = ordinal/5; angle = math.radians(-32+64*p)
                center = [0, 0, 0] if name == 'pan' else [5*math.sin(angle), 0, 5-5*math.cos(angle)] if name == 'arc' else [ordinal, 0, 0]
                rotation = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
                data = ('sandbox source '+name+str(ordinal)).encode()*10
                (folder/f'input-{ordinal:03d}.png').write_bytes(data)
                frames.append({'ordinal': ordinal, 'center': center, 'worldToCameraR': rotation,
                    'worldToCameraT': [-c for c in center], 'sha256': core.sha(data), 'byteLength': len(data),
                    'intrinsics': {'model': 'PINHOLE', 'width': 512, 'height': 384, 'params': [430, 430, 256, 192]}})
            video = ('sandbox video '+name).encode()*100; (folder/'input.mkv').write_bytes(video)
            cases.append({'id': name, 'frames': frames})
            entries.append({'id': name, 'video': name+'/input.mkv', 'sha256': core.sha(video), 'byteLength': len(video), 'frameCount': 6, 'groundTruthOrdinals': list(range(6))})
        truth = {'schema': 'forensic-camera-corpus/v1', 'qualificationOnly': True, 'cases': cases}
        core.save(prepared/'ground-truth-qualification-only.json', truth)
        core.save(prepared/'prepared.json', {'driverSha256': core.sha(core.read(core.__file__)),
            'manifestSha256': core.sha(core.read(prepared/'ground-truth-qualification-only.json')), 'cases': entries})
        return prepared, {c['id']: c for c in cases}

    def invoke(self, root, prepared, api, phase='all'):
        output = io.StringIO()
        with patch('urllib.request.OpenerDirector.open', side_effect=api), patch.object(core.time, 'sleep', return_value=None), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            result = driver.main(['--prepared', str(prepared), '--out', str(root/'run'), '--base', 'http://127.0.0.1:3001', '--phase', phase])
        self.assertIn('FORENSIC_F4_CONTROLS_EXIT ', output.getvalue())
        if result == 1 and api.failure is None: self.fail(output.getvalue())
        return result

    def test_whole_main_controls_repeats_photos_replay_and_pose_free_intake(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary); prepared, truth = self.preparation(root); api = HTTP(truth)
            self.assertEqual(self.invoke(root, prepared, api), 0)
            state = core.json_read(root/'run/run.json')
            self.assertEqual(len(state['cases']), 4); self.assertEqual(api.stage_count, 30)
            self.assertTrue(all(c['passed'] for c in state['cases']))
            self.assertEqual(set(api.raw_calibrations[0]), {'schema', 'cameraModel', 'width', 'height', 'params', 'source', 'uncertaintyPixels'})
            self.assertEqual(api.raw_calibrations[0]['params'], [430, 430, 256, 192])
            posts = [b for m, p, b in api.calls if m == 'POST' and p == '/api/forensics/experiments']
            self.assertFalse(any('worldToCamera' in json.dumps(b) or 'center' in json.dumps(b) for b in posts))
            photo_selections = [b for b in posts if b['analyzerId'] == 'frame-selection' and b['parameters']['sourceMode'] != 'video']
            self.assertEqual(photo_selections[0]['sourceReceiptIds'], photo_selections[1]['sourceReceiptIds'])
            self.assertEqual(len(photo_selections[0]['sourceReceiptIds']), 6)
            count = sum(m == 'POST' for m, _, _ in api.calls)
            self.assertEqual(self.invoke(root, prepared, api), 0)
            self.assertEqual(sum(m == 'POST' for m, _, _ in api.calls), count)

    def test_sticky_guards_and_completion_line(self):
        for failure in ('refused', 'cancelled', 'unsealable', 'ambiguous', 'busy', 'unavailable', 'artifact-corrupt'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as temporary:
                root = pathlib.Path(temporary); prepared, truth = self.preparation(root); api = HTTP(truth, failure)
                self.assertEqual(self.invoke(root, prepared, api, 'controls'), 1)
                self.assertLessEqual(api.stage_count, 1)
                count = len(api.calls); self.assertEqual(self.invoke(root, prepared, api, 'controls'), 1); self.assertEqual(len(api.calls), count)

    def test_read_resume_keeps_same_accepted_attempt(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary); prepared, truth = self.preparation(root); api = HTTP(truth, 'get-lost')
            self.assertEqual(self.invoke(root, prepared, api, 'controls'), 1)
            state = core.json_read(root/'run/run.json'); self.assertEqual(state['status'], 'awaiting')
            first = state['cases'][0]['stages']['native']['body']['idempotencyKey']
            api.failure = None; self.assertEqual(self.invoke(root, prepared, api, 'controls'), 0)
            posts = [b for m, p, b in api.calls if m == 'POST' and p == '/api/forensics/experiments' and b['idempotencyKey'] == first]
            self.assertEqual(len(posts), 1)

    def test_measured_and_sealed_failures_remain_failures(self):
        for failure in ('wrong-label', 'repeat-shape', 'failed'):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as temporary:
                root = pathlib.Path(temporary); prepared, truth = self.preparation(root); api = HTTP(truth, failure)
                self.assertEqual(self.invoke(root, prepared, api, 'controls'), 2)
                state = core.json_read(root/'run/run.json')
                self.assertEqual(state['bounds'], driver.BOUNDS); self.assertEqual(state['status'], 'complete-with-failures')
                self.assertEqual(len(state['cases']), 3)
                if failure == 'failed': self.assertEqual(state['cases'][0]['status'], 'analytical-failure')
                if failure == 'repeat-shape': self.assertFalse(state['cases'][1]['repeatability']['gates']['shape'])

    def test_calibration_mismatch_precedes_any_case_intake(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = pathlib.Path(temporary); prepared, truth = self.preparation(root)
            raw = core.json_read(prepared/'ground-truth-qualification-only.json'); raw['cases'][0]['frames'][0]['intrinsics']['params'][0] = 500
            core.save(prepared/'ground-truth-qualification-only.json', raw)
            manifest = core.json_read(prepared/'prepared.json'); manifest['manifestSha256'] = core.sha(core.read(prepared/'ground-truth-qualification-only.json')); core.save(prepared/'prepared.json', manifest)
            api = HTTP(truth, 'bad-calibration'); self.assertEqual(self.invoke(root, prepared, api, 'controls'), 1)
            self.assertFalse(any(m == 'POST' for m, _, _ in api.calls))


if __name__ == '__main__': unittest.main()
