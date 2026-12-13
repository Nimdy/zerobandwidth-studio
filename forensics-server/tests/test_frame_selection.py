import copy
import hashlib
import pathlib
import sys
import tempfile
import unittest
import uuid
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from frame_selection import select_frames
from geometry_policy import parameters
from protocol import Refusal


class SelectionTests(unittest.TestCase):
    def fixture(self, mode='video'):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = pathlib.Path(self.directory.name)
        receipt, evidence = str(uuid.uuid4()), str(uuid.uuid4())
        frames, paths = [], {}
        for i in range(4):
            data = bytes((j * 7 + (i if i != 1 else 0) * 37) % 256 for j in range(32 * 32))
            sha = hashlib.sha256(data).hexdigest(); path = root / sha; path.write_bytes(data); paths[sha] = path
            frames.append({'id': f'{receipt}:{i}', 'sourceEvidenceId': evidence, 'receiptId': receipt,
                'streamIndex': 0, 'decodedOrdinal': i, 'pts': str(2**60+i*(i+1)), 'timeBaseNumerator': '1', 'timeBaseDenominator': '90000',
                'nativeSha256': sha, 'displaySha256': 'a'*64, 'nativeArtifactId': str(uuid.uuid4()), 'displayArtifactId': str(uuid.uuid4()),
                'width': 32, 'height': 32, 'bitDepth': 8, 'nativePixelFormat': 'gray', 'decoderBuild': 'b'*64,
                'conversionPath': [], 'displayConversion': [], 'statistics': {'laplacianVariance': 20+i, 'mean': 100, 'minimum': 0, 'maximum': 255}, 'inputOrder': i})
        policy = {'version': 'frame-selection-policy/v1', 'sourceMode': mode, 'maxFrames': 16, 'minSharpness': 0,
            'duplicateDifference': .002, 'minTemporalDistanceSeconds': 0, 'sceneChangeThreshold': .6, 'sceneSegment': 0, 'excludedFrames': [], 'masks': []}
        class Runner:
            request = {'parameters': {'policy': policy, 'frames': frames}}
            def check_budget(self): pass
            def json_report(self, name, value): self.output = value
        return Runner(), frames, policy, paths

    def test_native_identity_duplicate_and_exact_large_pts(self):
        runner, frames, policy, paths = self.fixture()
        before = copy.deepcopy(frames)
        parameters('frame-selection', runner.request['parameters'])
        select_frames(runner, paths)
        self.assertEqual(frames, before)
        self.assertEqual(runner.output['selectedCount'], 3)
        self.assertIn('duplicate native bytes', runner.output['frames'][1]['rejectionReasons'])
        self.assertEqual(runner.output['frames'][1]['measurements']['temporalDistanceSeconds'], {'numerator': '1', 'denominator': '45000'})
        for actual, source in zip(runner.output['frames'], before):
            self.assertEqual({key: actual[key] for key in source}, source)

    def test_video_sorts_exact_presentation_time_photos_retain_declared_order(self):
        for mode in ('video', 'ordered-images', 'unordered-images'):
            runner, frames, policy, paths = self.fixture(mode)
            frames.reverse(); select_frames(runner, paths)
            self.assertEqual([f['decodedOrdinal'] for f in runner.output['frames']], [0,1,2,3] if mode == 'video' else [3,2,1,0])
            if mode != 'video': self.assertTrue(all(f['measurements']['temporalDistanceSeconds'] is None for f in runner.output['frames']))

    def test_manual_mask_exclusion_and_blur_each_leave_explicit_decisions(self):
        runner, frames, policy, paths = self.fixture()
        policy['excludedFrames'] = [frames[0]['id']]
        policy['minSharpness'] = 22
        policy['masks'] = [{'frameId': frames[3]['id'], 'x': 0, 'y': 0, 'width': 1, 'height': 1, 'reason': 'moving subject fills frame'}]
        select_frames(runner, paths)
        self.assertEqual(runner.output['selectedCount'], 1)
        self.assertIn('manually excluded', runner.output['frames'][0]['rejectionReasons'])
        self.assertIn('insufficient sharpness under declared threshold', runner.output['frames'][1]['rejectionReasons'])
        self.assertIn('dynamic-region policy: entire frame explicitly masked', runner.output['frames'][3]['rejectionReasons'])
        self.assertEqual(runner.output['frames'][3]['masks'], policy['masks'])

    def test_partial_mask_preserves_source_bytes_and_native_identity(self):
        runner, frames, policy, paths = self.fixture()
        policy['masks'] = [{'frameId': frames[0]['id'], 'x': .1, 'y': .2, 'width': .3, 'height': .4, 'reason': 'moving region'}]
        before = {sha: path.read_bytes() for sha, path in paths.items()}
        select_frames(runner, paths)
        self.assertTrue(runner.output['frames'][0]['selected'])
        self.assertEqual({sha: path.read_bytes() for sha, path in paths.items()}, before)

    def test_unknown_inputs_resource_fields_and_outside_masks_refuse(self):
        for mutate in (lambda p: p.update(path='/etc/passwd'), lambda p: p['policy'].update(threads=9),
                       lambda p: p['policy'].update(excludedFrames=[str(uuid.uuid4())+':0']),
                       lambda p: p['policy'].update(masks=[{'frameId':p['frames'][0]['id'],'x':.8,'y':0,'width':.5,'height':1,'reason':'outside'}])):
            runner, frames, policy, paths = self.fixture(); mutate(runner.request['parameters'])
            with self.assertRaises(Refusal): parameters('frame-selection', runner.request['parameters'])

    def test_source_format_size_mismatch_never_guesses_a_decode(self):
        runner, frames, policy, paths = self.fixture()
        paths[frames[0]['nativeSha256']].write_bytes(b'bad')
        with self.assertRaises(Refusal): select_frames(runner, paths)

if __name__ == '__main__': unittest.main()
