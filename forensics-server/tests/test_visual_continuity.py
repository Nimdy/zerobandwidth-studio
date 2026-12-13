"""Frozen exact controls for native adjacent-component F7.3 observations."""
import copy
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import visual_continuity as v
import video_inspection as parent_method


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def identity(number):
    return '00000000-0000-4000-8000-%012d' % number


def fixture(raws=None, fmt='gray', width=16, height=16, start=269, timestamps=None):
    """Synthetic sealed F7.2 input; no media decoder or live case access."""
    if raws is None:
        raws = [bytes([40] * v.native_size(fmt, width, height)), bytes([43] * v.native_size(fmt, width, height))]
    count = len(raws)
    source = {'evidenceId': identity(1), 'sha256': 'a' * 64, 'byteLength': 100}
    policy = {'version': 'video-inspection/v1', 'streamIndex': 0, 'startOrdinal': start, 'frameCount': count}
    header = {'streams': [{'index': 0, 'codec_type': 'video', 'width': width, 'height': height, 'pix_fmt': fmt,
                          'time_base': '1/1000', 'codec_name': 'ffv1', 'r_frame_rate': '25/1', 'avg_frame_rate': '25/1'}],
              'format': {'format_name': 'matroska,webm'}}
    records, lines = [], ['[Parsed_showinfo_0] config in time_base: 1/1000, frame_rate: 25/1']
    for n in range(start + count):
        pts = 40 * n if timestamps is None or n not in timestamps else timestamps[n]
        best = 40 * n if pts is None else pts
        records.append({'media_type': 'video', 'stream_index': 0, 'key_frame': 1, 'pts': pts,
                        'best_effort_timestamp': best, 'pkt_dts': pts, 'pix_fmt': fmt, 'width': width, 'height': height, 'pict_type': 'I'})
        lines.append('[Parsed_showinfo_0] n: %d pts: %s pts_time:0 fmt:%s sar:1/1 s:%dx%d i:P iskey:1 type:I checksum:1234' % (n, best, fmt, width, height))
    raw_hashes = [{'basename': 'frame-%03d.raw' % i, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)} for i, raw in enumerate(raws)]
    display_width, display_height = parent_method.preview_dimensions(width, height)
    preview_hashes = [{'basename': 'preview-%03d.png' % i, 'sha256': hashlib.sha256(('preview%d' % i).encode()).hexdigest(),
                       'byteLength': 45, 'width': display_width, 'height': display_height} for i in range(count)]
    decoder = {'ffmpegSha256': '1' * 64, 'ffprobeSha256': '2' * 64, 'order': 'decoder-output-frame-order',
               'decodeOrder': 'UNKNOWN', 'conversionPath': list(parent_method.CONVERSION)}
    retained = {name: {'basename': name + '.json', 'sha256': hashlib.sha256(name.encode()).hexdigest(), 'byteLength': 1}
                for name in ('header', 'frameProbe', 'decoderLog')}
    observed = parent_method.metadata_from_observations(source, policy, header, {'frames': records}, '\n'.join(lines),
                                                        decoder, retained, raw_hashes, preview_hashes)
    report = parent_method.build_report(observed, raws, '3' * 64)
    report_bytes = parent_method.encoded_report(report)
    def artifact(number, sha, byte_length, role, storage='derived'):
        return {'id': identity(number), 'sha256': sha, 'byteLength': byte_length, 'role': role,
                'storage': storage, 'objectKey': sha}
    source_artifact = artifact(2, source['sha256'], source['byteLength'], 'encoded-original', 'originals')
    report_artifact = artifact(10, hashlib.sha256(report_bytes).hexdigest(), len(report_bytes), 'analysis-report')
    natives = [artifact(20 + i, frame['outputSha256'], frame['rawByteLength'], 'native-decoded') for i, frame in enumerate(report['frames'])]
    displays = [artifact(40 + i, preview['sha256'], preview['byteLength'], 'display-proxy') for i, preview in enumerate(report['previews'])]
    support = [artifact(60 + i, row['sha256'], row['byteLength'], 'analysis-report') for i, row in enumerate(retained.values())]
    revision = {'id': 'video-inspection', 'version': '1', 'implementationSha256': '4' * 64, 'environmentSha256': '5' * 64}
    resources = {'ramBytes': 2147483648, 'scratchBytes': 268435456, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
    spec = {'schema': 'forensic-experiment/v1', 'id': identity(3), 'caseId': identity(4),
            'inputs': [{'evidenceId': source['evidenceId'], 'artifact': source_artifact, 'role': 'source', 'ordinal': 0}],
            'analyzer': revision, 'parameters': policy, 'parametersSha256': hashlib.sha256(canonical(policy).encode()).hexdigest(),
            'resources': resources, 'createdAt': '2026-10-26T00:00:00Z'}
    spec_material = canonical(spec)
    spec_sha = hashlib.sha256(spec_material.encode()).hexdigest()
    receipt = {'schema': 'forensic-receipt/v1', 'id': identity(5), 'caseId': spec['caseId'], 'experimentId': spec['id'],
               'attemptId': identity(6), 'specSha256': spec_sha, 'inputs': [source_artifact], 'analyzer': revision,
               'environmentSha256': revision['environmentSha256'], 'execution': {},
               'outputs': [report_artifact, *natives, *displays, *support], 'findings': [], 'limitations': ['Synthetic control.'],
               'completion': 'complete', 'sealedAt': '2026-10-26T00:00:01Z'}
    receipt_material = canonical(receipt)
    parent = {'receiptId': receipt['id'], 'receiptSha256': hashlib.sha256(receipt_material.encode()).hexdigest(),
              'receiptMaterialJson': receipt_material, 'specId': spec['id'], 'specSha256': spec_sha,
              'specMaterialJson': spec_material, 'evidenceId': source['evidenceId'], 'reportArtifact': report_artifact,
              'nativeArtifacts': natives, 'displayArtifacts': displays, 'supportArtifacts': support}
    return {'schema': v.INPUT_SCHEMA, 'parameters': {'policy': {'version': v.METHOD}, 'parent': parent}}, report_bytes, raws


def rebind_parent_report(metadata, report):
    """Control utility: reseal the changed report to test semantic refusal too."""
    raw = parent_method.encoded_report(report)
    parent = metadata['parameters']['parent']
    old = parent['reportArtifact']
    changed = {**old, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw),
               'objectKey': hashlib.sha256(raw).hexdigest()}
    parent['reportArtifact'] = changed
    receipt = json.loads(parent['receiptMaterialJson'])
    receipt['outputs'] = [changed if row['id'] == old['id'] else row for row in receipt['outputs']]
    parent['receiptMaterialJson'] = canonical(receipt)
    parent['receiptSha256'] = hashlib.sha256(parent['receiptMaterialJson'].encode()).hexdigest()
    return raw


class VisualContinuityMeasurementsTests(unittest.TestCase):
    def pair(self, left, right, fmt='gray', width=16, height=16, check=lambda: None):
        return v.pair_measurements(bytes(left), bytes(right), fmt, width, height, check)

    def assert_measurement(self, measurement, count, changed, total, maximum):
        self.assertEqual(measurement['sampleCount'], count)
        self.assertEqual(measurement['changedSampleCount'], changed)
        self.assertEqual(measurement['sumAbsoluteDifference'], str(total))
        self.assertEqual(measurement['maximumAbsoluteDifference'], maximum)
        self.assertEqual(measurement['changedSampleFraction'], v.rational(changed, count))
        self.assertEqual(measurement['meanAbsoluteDifference'], v.rational(total, count))

    def test_identical_native_frames_all_nine_eight_bit_layouts(self):
        self.assertEqual(len(v.SUPPORTED), 9)
        for fmt in v.SUPPORTED:
            with self.subTest(fmt=fmt):
                size = v.native_size(fmt, 17, 19)
                raw = bytes(i % 256 for i in range(size))
                report = self.pair(raw, raw, fmt, 17, 19)
                self.assertTrue(report['sameNativeBytes'])
                for component in report['components']:
                    self.assert_measurement(component, component['width'] * component['height'], 0, 0, 0)

    def test_unclipped_nonzero_uniform_changes_positive_and_negative(self):
        for k in (7, -11):
            with self.subTest(k=k):
                report = self.pair([100] * 256, [100 + k] * 256)
                self.assertFalse(report['sameNativeBytes'])
                self.assert_measurement(report['components'][0], 256, 256, 256 * abs(k), abs(k))

    def test_one_changed_sample_and_unsigned_endpoints(self):
        left, right = bytearray([0] * 256), bytearray([0] * 256)
        right[137] = 255
        self.assert_measurement(self.pair(left, right)['components'][0], 256, 1, 255, 255)
        self.assert_measurement(self.pair(right, left)['components'][0], 256, 1, 255, 255)

    def test_rgb_channels_remain_distinct_and_red_is_not_luminance(self):
        for channel, name in enumerate(('R', 'G', 'B')):
            with self.subTest(component=name):
                left = bytes([30, 50, 70] * 256)
                right = bytearray(left)
                right[3 * 113 + channel] += 13
                result = self.pair(left, right, 'rgb24')
                self.assertEqual([c['component'] for c in result['components']], ['R', 'G', 'B'])
                self.assertFalse(result['sameNativeBytes'])
                for i, component in enumerate(result['components']):
                    self.assert_measurement(component, 256, 1 if i == channel else 0, 13 if i == channel else 0, 13 if i == channel else 0)

    def test_alpha_changes_do_not_change_rgb_or_claim_whole_frame_equal(self):
        left = bytes([20, 40, 60, 90] * 256)
        right = bytearray(left)
        right[4 * 173 + 3] = 50
        result = self.pair(left, right, 'rgba')
        self.assertFalse(result['sameNativeBytes'])
        self.assertEqual([c['component'] for c in result['components']], ['R', 'G', 'B', 'A'])
        for i, component in enumerate(result['components']):
            self.assert_measurement(component, 256, 1 if i == 3 else 0, 40 if i == 3 else 0, 40 if i == 3 else 0)

    def test_odd_subsampled_chroma_dimensions_and_component_isolation(self):
        width, height = 17, 19
        for fmt, cw, ch in (('yuv420p', 9, 10), ('yuvj420p', 9, 10),
                            ('yuv422p', 9, 19), ('yuvj422p', 9, 19),
                            ('yuv444p', 17, 19), ('yuvj444p', 17, 19)):
            for changed_component in ('Y', 'U', 'V'):
                with self.subTest(fmt=fmt, component=changed_component):
                    native = bytes([75] * (width * height + 2 * cw * ch))
                    changed = bytearray(native)
                    offset = 0 if changed_component == 'Y' else width * height if changed_component == 'U' else width * height + cw * ch
                    # Last actual native sample also catches floor/ceil mistakes.
                    count = width * height if changed_component == 'Y' else cw * ch
                    changed[offset + count - 1] = 94
                    result = self.pair(native, changed, fmt, width, height)
                    self.assertFalse(result['sameNativeBytes'])
                    self.assertEqual([(c['component'], c['width'], c['height']) for c in result['components']],
                                     [('Y', width, height), ('U', cw, ch), ('V', cw, ch)])
                    for component in result['components']:
                        hit = component['component'] == changed_component
                        self.assert_measurement(component, component['width'] * component['height'], int(hit), 19 if hit else 0, 19 if hit else 0)

    def test_translated_pattern_has_only_exact_known_sample_differences(self):
        left = bytes([0, 100] + [0] * 14) + bytes(16 * 15)
        right = bytes([0, 0, 100] + [0] * 13) + bytes(16 * 15)
        self.assert_measurement(self.pair(left, right)['components'][0], 256, 2, 200, 100)

    def test_fraction_is_reduced_and_integer_sum_is_exact(self):
        left, right = bytes(256), bytearray(256)
        right[:128] = bytes([3] * 128)
        measurement = self.pair(left, right)['components'][0]
        self.assertEqual(measurement['changedSampleFraction'], {'numerator': '1', 'denominator': '2'})
        self.assertEqual(measurement['meanAbsoluteDifference'], {'numerator': '3', 'denominator': '2'})
        self.assert_measurement(measurement, 256, 128, 384, 3)

    def test_higher_bit_layouts_have_no_converted_component_measurements(self):
        for fmt, row in v.FORMATS.items():
            if row[0] == 8:
                continue
            with self.subTest(fmt=fmt):
                size = v.native_size(fmt, 17, 19)
                native = bytes(size)
                result = self.pair(native, native, fmt, 17, 19)
                self.assertTrue(result['sameNativeBytes'])
                self.assertIsNone(result['components'])
                self.assertIsNone(v.component_layout(fmt, 17, 19))

    def test_wrong_native_lengths_and_unknown_layout_refused(self):
        for left, right in ((bytes(255), bytes(256)), (bytes(256), bytes(255)), (bytes(257), bytes(257))):
            with self.assertRaises(v.ContinuityError):
                self.pair(left, right)
        with self.assertRaises(v.ContinuityError):
            self.pair(bytes(256), bytes(256), 'nv12')

    def test_dimension_and_pixel_limits_refuse_instead_of_widening(self):
        for width, height in ((15, 16), (16, 4097), (4096, 4096), (True, 16)):
            with self.assertRaises(v.ContinuityError):
                v.native_size('gray', width, height)

    def test_cancellation_callback_reached_during_measurement(self):
        class Cancelled(Exception):
            pass
        calls = []
        def check():
            calls.append(1)
            if len(calls) == 6:
                raise Cancelled()
        raw = bytes(512 * 512)
        with self.assertRaises(Cancelled):
            self.pair(raw, raw, 'gray', 512, 512, check)
        self.assertEqual(len(calls), 6)

    def test_owned_tool_recipe_preserves_only_existing_stdlib_grants(self):
        template = {'executable': {'path': '/python', 'sha256': '1' * 64, 'byteLength': 1},
                    'readDirs': ['/stdlib'], 'readFiles': [{'path': '/loader'}, {'path': '/old.py'}, {'path': '/old.so'}],
                    'directoryFiles': [{'path': '/stdlib/encodings.py'}],
                    'script': {'path': '/old.py'}, 'library': {'path': '/old.so'}}
        original = copy.deepcopy(template)
        result = v.derive_tool(template, v.source_record())
        self.assertEqual(template, original)
        self.assertEqual(result['readDirs'], ['/stdlib'])
        self.assertEqual(result['readFiles'], [{'path': '/loader'}])
        self.assertEqual(result['directoryFiles'], [{'path': '/stdlib/encodings.py'}])
        self.assertNotIn('library', result)
        self.assertEqual(result['script'], v.source_record())

    def test_regular_leaf_reads_reject_symlink_hardlink_growth_and_budget(self):
        with tempfile.TemporaryDirectory() as directory:
            original = pathlib.Path(directory) / 'frame.raw'
            original.write_bytes(b'1234')
            self.assertEqual(v.read_unchanged(original, 4, lambda: None), b'1234')
            with self.assertRaises(v.ContinuityError):
                v.read_unchanged(original, 3, lambda: None)
            symbolic = pathlib.Path(directory) / 'symbolic.raw'
            symbolic.symlink_to(original)
            with self.assertRaises(OSError):
                v.read_unchanged(symbolic, 4, lambda: None)
            linked = pathlib.Path(directory) / 'linked.raw'
            os.link(original, linked)
            with self.assertRaises(v.ContinuityError):
                v.read_unchanged(linked, 4, lambda: None)
            linked.unlink()
            changed = []
            def mutate_during_read():
                if not changed:
                    original.write_bytes(b'5678')
                    changed.append(True)
            with self.assertRaises(v.ContinuityError):
                v.read_unchanged(original, 4, mutate_during_read)

    def test_duplicate_retained_json_fields_refuse(self):
        with self.assertRaises(v.ContinuityError):
            v.json_value(b'{"frame":1,"frame":2}')


class VisualContinuityBindingTests(unittest.TestCase):
    def report(self, metadata, parent_bytes, raws):
        return v.build_report(metadata, parent_bytes, raws, '6' * 64)

    def test_one_complete_later_parent_preserved_without_original_decode(self):
        metadata, parent_bytes, raws = fixture()
        report = self.report(metadata, parent_bytes, raws)
        self.assertEqual(report['schema'], v.SCHEMA)
        self.assertEqual(report['method'], v.METHOD)
        self.assertEqual(report['inspection'], json.loads(parent_bytes))
        self.assertEqual(report['parent']['receiptSha256'], metadata['parameters']['parent']['receiptSha256'])
        self.assertEqual(report['pairCoverage'], {'selectedFrameCount': 2, 'adjacentPairCount': 1, 'measuredPairCount': 1,
                                                   'outsideInterval': 'uninspected', 'bridging': 'none'})
        pair = report['pairs'][0]
        self.assertEqual((pair['fromOrdinal'], pair['toOrdinal']), (269, 270))
        self.assertEqual((pair['fromNativeSha256'], pair['toNativeSha256']), tuple(hashlib.sha256(raw).hexdigest() for raw in raws))
        self.assertEqual(pair['components'][0]['sumAbsoluteDifference'], '768')
        self.assertTrue(all(value == 'UNKNOWN' for value in report['inferences'].values()))
        self.assertEqual(v.encoded_report(report), v.encoded_report(copy.deepcopy(report)))

    def test_missing_repeated_and_decreasing_pts_do_not_reorder_or_invent_time(self):
        for timestamps in ({269: None, 270: None}, {270: 40 * 269}, {270: 40 * 268}, {0: None}):
            with self.subTest(timestamps=timestamps):
                metadata, parent_bytes, raws = fixture(timestamps=timestamps)
                report = self.report(metadata, parent_bytes, raws)
                self.assertEqual(report['inspection'], json.loads(parent_bytes))
                self.assertEqual((report['pairs'][0]['fromOrdinal'], report['pairs'][0]['toOrdinal']), (269, 270))
                self.assertEqual(report['pairs'][0]['components'][0]['sumAbsoluteDifference'], '768')
                self.assertNotIn('changePerSecond', report)

    def test_higher_bit_parent_is_not_applicable_with_retained_timing(self):
        metadata, parent_bytes, raws = fixture(fmt='gray16le')
        report = self.report(metadata, parent_bytes, raws)
        self.assertEqual(report['applicability'], 'NOT_APPLICABLE')
        self.assertIn('16', report['reason'])
        self.assertEqual(report['pairs'], [])
        self.assertEqual(report['pairCoverage']['adjacentPairCount'], 1)
        self.assertEqual(report['pairCoverage']['measuredPairCount'], 0)
        self.assertEqual(report['inspection'], json.loads(parent_bytes))

    def test_raw_substitution_reordering_and_missing_frame_refuse(self):
        metadata, parent_bytes, raws = fixture()
        for changed in ([b'X' + raws[0][1:], raws[1]], list(reversed(raws)), raws[:1]):
            with self.subTest(raws=len(changed)):
                with self.assertRaises(v.ContinuityError):
                    self.report(metadata, parent_bytes, changed)

    def test_report_substitution_refuses_even_if_native_frames_match(self):
        metadata, parent_bytes, raws = fixture()
        with self.assertRaises(v.ContinuityError):
            self.report(metadata, parent_bytes + b' ', raws)

    def test_nonadjacent_parent_frame_order_refused_after_report_resealed(self):
        metadata, parent_bytes, raws = fixture()
        parent = json.loads(parent_bytes)
        parent['frames'][1]['outputOrdinal'] = 271
        changed_bytes = rebind_parent_report(metadata, parent)
        with self.assertRaises(v.ContinuityError):
            self.report(metadata, changed_bytes, raws)

    def test_changed_layout_refused_after_report_resealed(self):
        metadata, parent_bytes, raws = fixture()
        parent = json.loads(parent_bytes)
        parent['nativeLayout']['nativePixelFormat'] = 'rgb24'
        changed_bytes = rebind_parent_report(metadata, parent)
        with self.assertRaises(v.ContinuityError):
            self.report(metadata, changed_bytes, raws)

    def test_parent_receipt_spec_case_and_evidence_substitutions_refuse(self):
        for key, changed in (('receiptId', identity(99)), ('specId', identity(99)), ('evidenceId', identity(99)),
                             ('receiptSha256', '0' * 64), ('specSha256', '0' * 64)):
            with self.subTest(field=key):
                metadata, parent_bytes, raws = fixture()
                metadata['parameters']['parent'][key] = changed
                with self.assertRaises(v.ContinuityError):
                    self.report(metadata, parent_bytes, raws)
        metadata, parent_bytes, raws = fixture()
        parent = metadata['parameters']['parent']
        receipt = json.loads(parent['receiptMaterialJson'])
        receipt['caseId'] = identity(99)
        parent['receiptMaterialJson'] = canonical(receipt)
        parent['receiptSha256'] = hashlib.sha256(parent['receiptMaterialJson'].encode()).hexdigest()
        with self.assertRaises(v.ContinuityError):
            self.report(metadata, parent_bytes, raws)

    def test_wrong_native_artifact_from_another_receipt_refuses(self):
        metadata, parent_bytes, raws = fixture()
        metadata['parameters']['parent']['nativeArtifacts'][0] = {**metadata['parameters']['parent']['nativeArtifacts'][0], 'id': identity(99)}
        with self.assertRaises(v.ContinuityError):
            self.report(metadata, parent_bytes, raws)

    def test_unknown_parameters_missing_output_or_reused_artifact_refuse(self):
        for mode in ('unknown', 'missing', 'reused'):
            metadata, parent_bytes, raws = fixture()
            if mode == 'unknown':
                metadata['parameters']['seek'] = True
            elif mode == 'missing':
                metadata['parameters']['parent']['supportArtifacts'].pop()
            else:
                metadata['parameters']['parent']['nativeArtifacts'][1] = metadata['parameters']['parent']['nativeArtifacts'][0]
            with self.subTest(mode=mode):
                with self.assertRaises(v.ContinuityError):
                    self.report(metadata, parent_bytes, raws)

    def test_partial_parent_refused_without_replaying_it(self):
        metadata, parent_bytes, raws = fixture()
        parent = metadata['parameters']['parent']
        receipt = json.loads(parent['receiptMaterialJson'])
        receipt['completion'] = 'partial'
        parent['receiptMaterialJson'] = canonical(receipt)
        parent['receiptSha256'] = hashlib.sha256(parent['receiptMaterialJson'].encode()).hexdigest()
        with self.assertRaises(v.ContinuityError):
            self.report(metadata, parent_bytes, raws)

    def test_material_hash_uses_original_json_bytes_not_python_float_reserialization(self):
        metadata, parent_bytes, raws = fixture()
        parent = metadata['parameters']['parent']
        receipt_json = parent['receiptMaterialJson'].replace('"execution":{}', '"execution":{"telemetry":1e-7}')
        parent['receiptMaterialJson'] = receipt_json
        parent['receiptSha256'] = hashlib.sha256(receipt_json.encode()).hexdigest()
        report = self.report(metadata, parent_bytes, raws)
        self.assertEqual(report['parent']['receiptSha256'], parent['receiptSha256'])


if __name__ == '__main__':
    unittest.main()
