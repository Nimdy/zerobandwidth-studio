"""Frozen F8.1 arithmetic/binding controls; none are physical camera captures.

The JPEG and raw pairs in these unit fixtures are independently constructed
contract inputs, not claims that a real decoder produced the synthetic raws.
Root's native integration separately exercises actual JPEG decode/receipts.
"""
import copy
import hashlib
import json
import pathlib
import sys
import tempfile
import unittest
from fractions import Fraction

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import capture_residual as c
import jpeg_structure as jpeg
import pixel_domain as pixel


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def identity(number):
    return '00000000-0000-4000-8000-%012d' % number


def artifact(number, raw, role, storage='derived'):
    digest = hashlib.sha256(raw).hexdigest()
    return {'id': identity(number), 'sha256': digest, 'byteLength': len(raw),
            'role': role, 'storage': storage, 'objectKey': digest}


def make_parent(number, case_id, evidence_id, original, report_bytes, kind, supports):
    analyzer = {'id': kind, 'version': '1', 'implementationSha256': 'b' * 64, 'environmentSha256': 'c' * 64}
    policy = {'version': 'jpeg-structure/v1'} if kind == 'jpeg-structure' else {'version': 'pixel-domain/v1', 'streamIndex': 0, 'frameOrdinals': [0]}
    spec = {'schema': 'forensic-experiment/v1', 'id': identity(number), 'caseId': case_id,
            'inputs': [{'evidenceId': evidence_id, 'artifact': original, 'role': 'source', 'ordinal': 0}],
            'analyzer': analyzer, 'parameters': policy, 'parametersSha256': hashlib.sha256(canonical(policy).encode()).hexdigest(),
            'resources': dict(c.CPU_RESOURCES), 'createdAt': '2026-10-27T00:00:00Z'}
    spec_material = canonical(spec)
    report = artifact(number + 1, report_bytes, 'analysis-report')
    receipt = {'schema': 'forensic-receipt/v1', 'id': identity(number + 2), 'caseId': case_id,
               'experimentId': spec['id'], 'attemptId': identity(number + 3),
               'specSha256': hashlib.sha256(spec_material.encode()).hexdigest(), 'inputs': [original],
               'analyzer': analyzer, 'environmentSha256': analyzer['environmentSha256'],
               'execution': {} if kind == 'jpeg-structure' else {'service': {
                   'isolation': 'landlock-seccomp-cgroup/v1', 'network': 'denied', 'error': None,
                   'resources': dict(c.CPU_RESOURCES), 'commands': [
                       {'tool': 'ffprobe', 'returnCode': 0},
                       {'tool': 'ffmpeg', 'returnCode': 0, 'executableSha256': 'e' * 64},
                       {'tool': 'pixel_domain', 'returnCode': 0, 'executableSha256': '9' * 64,
                        'versionOutput': 'pixel-domain/v1; owned stdlib-only native-component diagnostics'}]}},
               'outputs': [report, *supports], 'findings': [], 'limitations': ['Synthetic contract; not physical capture evidence.'],
               'completion': 'complete', 'sealedAt': '2026-10-27T00:00:01Z'}
    receipt_material = canonical(receipt)
    return {'receiptId': receipt['id'], 'receiptSha256': hashlib.sha256(receipt_material.encode()).hexdigest(),
            'receiptMaterialJson': receipt_material, 'specId': spec['id'], 'specSha256': receipt['specSha256'],
            'specMaterialJson': spec_material, 'reportArtifact': report, 'supportArtifacts': supports}


def fixture(raws=None, fmt='gray', width=64, height=48):
    """Synthetic sealed parent contracts using fixed owned JPEG syntax controls."""
    corpus = pathlib.Path(__file__).resolve().parents[2] / 'tests/fixtures/forensics/jpeg-structure'
    originals = [(corpus / name).read_bytes() for name in ('original-q50.jpg', 'metadata-comment.jpg')]
    if raws is None:
        plane = bytes(35 + (13 * x + 7 * y) % 160 for y in range(height) for x in range(width))
        suffix = bytes([128]) * (c.native_size(fmt, width, height) - width * height)
        raws = [plane + suffix, plane + suffix]
    groups, jpegs, pixels = [], [], []
    for index, (original_bytes, raw) in enumerate(zip(originals, raws)):
        base = 1000 * (index + 1)
        evidence = identity(base)
        original = artifact(base + 1, original_bytes, 'encoded-original', 'originals')
        j = jpeg.parse_jpeg(original_bytes, evidence, 'd' * 64)
        # The contracts may use an odd dimension for domain checks without
        # pretending the underlying JPEG fixture decodes to that synthetic raw.
        j['frame']['width'], j['frame']['height'] = width, height
        jraw = jpeg.encoded_report(j)
        source = {'evidenceId': evidence, 'sha256': original['sha256'], 'byteLength': original['byteLength']}
        meta = {'schema': pixel.INPUT_SCHEMA, 'input': source,
                'sourceEncoding': {'formatName': 'jpeg_pipe', 'codecName': 'mjpeg', 'codecLongName': 'Motion JPEG',
                                   'pixelFormatDeclaration': fmt, 'bitsPerRawSampleDeclaration': '8'},
                'nativeFrame': {'sourceEvidenceId': evidence, 'streamIndex': 0, 'decodedOrdinal': 0,
                                'pts': '0', 'timeBaseNumerator': '1', 'timeBaseDenominator': '25',
                                'presentationTime': {'numerator': '0', 'denominator': '25'},
                                'nativePixelFormat': fmt, 'bitDepth': 8, 'width': width, 'height': height,
                                'streamColorDeclarations': {key: None for key in c.COLOR_KEYS},
                                'orientation': {'autoRotation': False, 'streamSideDataDeclarations': [], 'perFrameOrientation': 'unmeasured'},
                                'decoderBuild': 'e' * 64, 'conversionPath': ['software decode', 'native ' + fmt + ' raw planes; no autorotation/no resize'],
                                'outputSha256': hashlib.sha256(raw).hexdigest(), 'rawByteLength': len(raw), 'basename': 'frame-000.raw'}}
        p = pixel.build_report(meta, raw, 'f' * 64)
        praw = pixel.encoded_report(p)
        native = artifact(base + 2, raw, 'native-decoded')
        groups.append({'evidenceId': evidence,
                       'jpeg': make_parent(base + 10, identity(1), evidence, original, jraw, 'jpeg-structure', []),
                       'pixel': make_parent(base + 20, identity(1), evidence, original, praw, 'pixel-domain', [native]),
                       'nativeArtifact': native})
        jpegs.append(jraw); pixels.append(praw)
    return {'schema': c.INPUT_SCHEMA, 'parameters': {'policy': {'version': c.METHOD, 'inputKind': c.INPUT_KIND}, 'sources': groups}}, jpegs, pixels, raws


def reseal_receipt(parent, mutate):
    value = json.loads(parent['receiptMaterialJson'])
    mutate(value)
    parent['receiptMaterialJson'] = canonical(value)
    parent['receiptSha256'] = hashlib.sha256(parent['receiptMaterialJson'].encode()).hexdigest()


def rebind_report(metadata, reports, index, kind, mutate):
    report = json.loads(reports[index])
    mutate(report)
    raw = (canonical(report) + '\n').encode()
    parent = metadata['parameters']['sources'][index][kind]
    old = parent['reportArtifact']
    updated = {**old, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw),
               'objectKey': hashlib.sha256(raw).hexdigest()}
    parent['reportArtifact'] = updated
    reseal_receipt(parent, lambda receipt: receipt.update(outputs=[updated if row['id'] == old['id'] else row for row in receipt['outputs']]))
    reports[index] = raw


def oracle(left, right, width, height):
    """Slow independent nine-sample definition; no production helper reused."""
    residuals = []
    for image in (left, right):
        residuals.append([9 * image[y * width + x] - sum(image[(y + dy) * width + x + dx]
                                                      for dy in (-1, 0, 1) for dx in (-1, 0, 1))
                          for y in range(1, height - 1) for x in range(1, width - 1)])
    a, b = residuals
    n = len(a)
    sa, sb = sum(a), sum(b)
    qa, qb, qab = sum(x * x for x in a), sum(x * x for x in b), sum(x * y for x, y in zip(a, b))
    qd = sum((x - y) ** 2 for x, y in zip(a, b))
    return {'N': n, 'SA': str(sa), 'SB': str(sb), 'QA': str(qa), 'QB': str(qb), 'QAB': str(qab), 'QD': str(qd),
            'varianceA': Fraction(n * qa - sa * sa, 81 * n * n),
            'varianceB': Fraction(n * qb - sb * sb, 81 * n * n),
            'covariance': Fraction(n * qab - sa * sb, 81 * n * n),
            'halfDifferenceEnergy': Fraction(n * qd - (sa - sb) ** 2, 162 * n * n)}


class CaptureResidualArithmeticTests(unittest.TestCase):
    def compare(self, left, right, width=16, height=16):
        measured = c.measurements(left, right, width, height)
        expected = oracle(left, right, width, height)
        for key, value in expected.items():
            if isinstance(value, Fraction):
                self.assertEqual(measured[key], {'numerator': str(value.numerator), 'denominator': str(value.denominator)})
            else:
                self.assertEqual(measured[key], value)
        self.assertEqual(measured['endpointCountsA'], {'zero': left.count(0), 'max': left.count(255)})
        self.assertEqual(measured['endpointCountsB'], {'zero': right.count(0), 'max': right.count(255)})
        variance_a = Fraction(int(measured['varianceA']['numerator']), int(measured['varianceA']['denominator']))
        variance_b = Fraction(int(measured['varianceB']['numerator']), int(measured['varianceB']['denominator']))
        covariance = Fraction(int(measured['covariance']['numerator']), int(measured['covariance']['denominator']))
        difference = Fraction(int(measured['halfDifferenceEnergy']['numerator']), int(measured['halfDifferenceEnergy']['denominator']))
        self.assertEqual(difference, (variance_a + variance_b) / 2 - covariance)
        return measured

    def test_constant_and_affine_fields_have_exact_zero_interior_residual(self):
        for left, right in ((bytes([51] * 256), bytes([198] * 256)),
                            (bytes(x + 2 * y for y in range(16) for x in range(16)),
                             bytes(40 + 2 * x + 3 * y for y in range(16) for x in range(16)))):
            result = self.compare(left, right)
            self.assertEqual([result[key] for key in ('SA', 'SB', 'QA', 'QB', 'QAB', 'QD')], ['0'] * 6)
            self.assertEqual(result['repeatabilityInterpretation'], c.UNAVAILABLE_ZERO)

    def test_identical_nonconstant_frames_covariance_equals_variance(self):
        raw = bytes(((x ^ y) * 17) % 256 for y in range(16) for x in range(16))
        result = self.compare(raw, raw)
        self.assertEqual(result['varianceA'], result['varianceB'])
        self.assertEqual(result['covariance'], result['varianceA'])
        self.assertEqual(result['halfDifferenceEnergy'], {'numerator': '0', 'denominator': '1'})
        self.assertEqual(result['repeatabilityInterpretation'], c.UNAVAILABLE_COHORT)

    def test_unclipped_uniform_offset_cancels_without_masking(self):
        left = bytes(50 + ((x * 7 + y * 3) % 100) for y in range(16) for x in range(16))
        right = bytes(value + 11 for value in left)
        result = self.compare(left, right)
        self.assertEqual(result['QA'], result['QB'])
        self.assertEqual(result['QD'], '0')

    def test_single_interior_change_has_known_integer_impulse_energy(self):
        left, right = bytes([100] * 256), bytearray([100] * 256)
        right[8 * 16 + 8] = 107
        result = self.compare(left, bytes(right))
        self.assertEqual(result['SA'], '0')
        self.assertEqual(result['SB'], '0')
        self.assertEqual(result['QB'], str(72 * 49))
        self.assertEqual(result['QAB'], '0')
        self.assertEqual(result['halfDifferenceEnergy'], {'numerator': '1', 'denominator': '9'})

    def test_negative_covariance_is_retained_not_clamped(self):
        left = bytes((x ^ y) * 17 for y in range(16) for x in range(16))
        right = bytes(255 - value for value in left)
        result = self.compare(left, right)
        self.assertLess(int(result['covariance']['numerator']), 0)
        self.assertEqual(result['varianceA'], result['varianceB'])

    def test_one_pixel_border_is_unavailable_as_center_but_neighbors_are_used(self):
        left = bytes([100] * 256)
        right = bytearray(left)
        right[0] = 0
        result = self.compare(left, bytes(right))
        self.assertEqual(result['N'], 196)
        self.assertEqual(result['SB'], '100')
        self.assertEqual(result['QB'], '10000')
        self.assertEqual(result['endpointCountsB']['zero'], 1)

    def test_odd_dimensions_and_known_transformations_match_independent_oracle(self):
        width, height = 17, 19
        left = bytes((x * 11 + y * 17) % 256 for y in range(height) for x in range(width))
        transforms = [left[::-1], bytes(min(255, value + 20) for value in left),
                      bytes((value // 16) * 16 for value in left),
                      bytes(left[y * width + (x - 1) % width] for y in range(height) for x in range(width))]
        for right in transforms:
            self.compare(left, right, width, height)

    def test_large_centered_products_are_arbitrary_precision_reduced_rationals(self):
        n = c.MAX_PIXELS
        product = n * n * 2040 * 2040
        self.assertGreater(product, 2 ** 63)
        self.assertEqual(c.rational(product, 81 * n * n), {'numerator': '462400', 'denominator': '9'})
        self.assertEqual(c.rational(-product, 162 * n * n), {'numerator': '-231200', 'denominator': '9'})
        self.assertEqual(c.rational(0, product), {'numerator': '0', 'denominator': '1'})

    def test_wrong_bytes_dimensions_and_boolean_integer_refuse(self):
        for width, height in ((15, 16), (4097, 16), (4096, 4096), (True, 16)):
            with self.assertRaises(c.CaptureResidualError):
                c.measurements(bytes(256), bytes(256), width, height)
        for left, right in ((bytes(255), bytes(256)), (bytearray(256), bytes(256)), (bytes(256), bytes(257))):
            with self.assertRaises(c.CaptureResidualError):
                c.measurements(left, right, 16, 16)

    def test_cancellation_is_checked_during_rows(self):
        class Cancelled(Exception):
            pass
        calls = []
        def check():
            calls.append(1)
            if len(calls) == 5:
                raise Cancelled()
        with self.assertRaises(Cancelled):
            c.measurements(bytes(256), bytes(256), 16, 16, check)
        self.assertEqual(len(calls), 5)


class CaptureResidualBindingTests(unittest.TestCase):
    def report(self, fixture_data=None):
        metadata, jpegs, pixels, raws = fixture() if fixture_data is None else fixture_data
        return c.build_report(metadata, jpegs, pixels, raws, 'a' * 64)

    def test_closed_complete_parent_report_retains_exact_science_and_coverage(self):
        data = fixture()
        result = self.report(data)
        self.assertEqual(result['scientificStatus'], c.SCIENTIFIC_STATUS)
        self.assertEqual(result['inputKind'], 'CONTROLLED_DEMONSTRATION')
        self.assertEqual(set(result['inferences'].values()), {'UNKNOWN'})
        self.assertEqual(result['coverage'], {'fullSampleCount': 3072, 'measuredSampleCount': 2852,
                                             'unavailableBorderSampleCount': 220,
                                             'border': 'unavailable-one-pixel;no-padding', 'outsideRaster': 'uninspected'})
        for index, source in enumerate(result['sources']):
            self.assertEqual(source['jpegReport'], json.loads(data[1][index]))
            self.assertEqual(source['pixelReport'], json.loads(data[2][index]))
            self.assertEqual(source['nativeArtifact'], data[0]['parameters']['sources'][index]['nativeArtifact'])
        self.assertEqual(c.encoded_report(result), c.encoded_report(self.report(copy.deepcopy(data))))

    def test_native_gray_and_all_planar_y_domains_do_not_measure_chroma(self):
        width, height = 17, 19
        plane = bytes((i * 13) % 256 for i in range(width * height))
        for fmt in c.SUPPORTED:
            size = c.native_size(fmt, width, height)
            raws = [plane + bytes([30]) * (size - len(plane)), plane + bytes([210]) * (size - len(plane))]
            result = self.report(fixture(raws, fmt, width, height))
            self.assertEqual(result['domain']['component'], 'gray' if fmt == 'gray' else 'Y')
            self.assertEqual(result['measurements']['QD'], '0')

    def test_exact_protocol_roles_and_input_closure_have_no_duplicate_native_grant(self):
        data = fixture()
        inputs = c.expected_inputs(data[0]['parameters'])
        self.assertEqual([row['role'] for row in inputs], ['capture-jpeg-report', 'capture-pixel-report', 'capture-native-frame'] * 2)
        self.assertEqual([row['ordinal'] for row in inputs], list(range(6)))
        self.assertEqual(len({row['artifactId'] for row in inputs}), 6)
        self.assertTrue(all(row['storage'] == 'derived' for row in inputs))

    def test_raw_report_and_codec_substitutions_refuse(self):
        data = fixture()
        for which in ('raw', 'jpeg', 'pixel'):
            changed = copy.deepcopy(data)
            slot = 3 if which == 'raw' else 1 if which == 'jpeg' else 2
            changed[slot][0] = bytes([1]) + changed[slot][0][1:]
            with self.subTest(which=which), self.assertRaises(c.CaptureResidualError):
                self.report(changed)
        for fmt in ('rgb24', 'rgba', 'gray16le', 'yuv420p10le', 'nv12'):
            with self.subTest(fmt=fmt), self.assertRaises(c.CaptureResidualError):
                c.native_size(fmt, 16, 16)

    def test_resealed_partial_receipt_wrong_parent_and_wrong_case_refuse(self):
        for mutation in (lambda r: r.update(completion='partial'), lambda r: r.update(caseId=identity(987)),
                         lambda r: r.update(inputs=[]), lambda r: r.update(outputs=[])):
            changed = fixture()
            reseal_receipt(changed[0]['parameters']['sources'][1]['pixel'], mutation)
            with self.assertRaises(c.CaptureResidualError):
                self.report(changed)

    def test_resealed_semantic_report_changes_refuse(self):
        mutations = [
            ('jpeg', lambda r: r.update(trailingBytes=1)),
            ('jpeg', lambda r: r.update(parseComplete=False)),
            ('jpeg', lambda r: r['frame'].update(precision=12)),
            ('jpeg', lambda r: r['frame'].update(width=32)),
            ('pixel', lambda r: r['nativeFrame'].update(decodedOrdinal=1)),
            ('pixel', lambda r: r['nativeFrame'].update(decoderBuild='9' * 64)),
            ('pixel', lambda r: r['nativeFrame'].update(bitDepth=16)),
            ('pixel', lambda r: r['nativeFrame']['streamColorDeclarations'].update(color_range='pc')),
            ('pixel', lambda r: r['analysisPlane'].update(sha256='9' * 64)),
            ('pixel', lambda r: r.update(methodSourceSha256='9' * 64)),
        ]
        for kind, mutate in mutations:
            changed = fixture()
            rebind_report(changed[0], changed[1 if kind == 'jpeg' else 2], 1, kind, mutate)
            with self.subTest(kind=kind, mutation=mutate), self.assertRaises(c.CaptureResidualError):
                self.report(changed)

    def test_parent_policy_limits_and_source_count_are_closed(self):
        changes = [lambda p: p['policy'].update(inputKind='PHYSICAL_REFERENCE'),
                   lambda p: p['policy'].update(threshold=0.9), lambda p: p['sources'].pop(),
                   lambda p: p['sources'].append(copy.deepcopy(p['sources'][0])),
                   lambda p: p['sources'][1].update(evidenceId=p['sources'][0]['evidenceId']),
                   lambda p: p['sources'][0].update(extra=True),
                   lambda p: p['sources'][0]['pixel']['supportArtifacts'].append(copy.deepcopy(p['sources'][0]['nativeArtifact']))]
        for mutate in changes:
            changed = fixture()
            mutate(changed[0]['parameters'])
            with self.assertRaises(c.CaptureResidualError):
                self.report(changed)

    def test_duplicate_json_and_parameter_budget_refuse(self):
        with self.assertRaises(c.CaptureResidualError):
            c.json_value(b'{"a":1,"a":2}')
        changed = fixture()
        changed[0]['parameters']['policy']['extra'] = 'x' * c.MAX_PARAMETERS
        with self.assertRaises(c.CaptureResidualError):
            self.report(changed)

    def test_read_leaf_rejects_symlink_and_hardlink(self):
        with tempfile.TemporaryDirectory() as temp:
            root = pathlib.Path(temp)
            (root / 'input').write_bytes(b'owned control')
            (root / 'sym').symlink_to(root / 'input')
            with self.assertRaises(OSError):
                c.read_unchanged(root / 'sym', 100, lambda: None)
            __import__('os').link(root / 'input', root / 'hard')
            with self.assertRaises(c.CaptureResidualError):
                c.read_unchanged(root / 'hard', 100, lambda: None)


if __name__ == '__main__':
    unittest.main()
