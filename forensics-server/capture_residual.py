"""F8.1 fixed processed-image residual arithmetic on sealed retained inputs.

This owned stdlib-only child has no original-media decoder, registration,
reference estimator or device classifier. Controlled demonstration inputs are
not independent physical-camera captures. Its scientific status remains open.
"""
import copy
import hashlib
import json
import os
import pathlib
import re
import stat
import sys
import time
from fractions import Fraction

METHOD = 'capture-residual-repeatability/v1'
SCHEMA = 'forensic-capture-residual/v1'
INPUT_SCHEMA = 'forensic-capture-residual-input/v1'
INPUT_KIND = 'CONTROLLED_DEMONSTRATION'
SCIENTIFIC_STATUS = 'NOT_DEMONSTRATED — PHYSICAL REFERENCE COHORT MISSING'
UNAVAILABLE_COHORT = 'UNAVAILABLE — PHYSICAL REFERENCE COHORT MISSING'
UNAVAILABLE_ZERO = 'UNAVAILABLE — ZERO RESIDUAL VARIANCE'
MAX_INPUT = 33554432
MAX_PARENT_REPORT = 1048576
MAX_REPORT = 8388608
MAX_NATIVE = 67108864
MAX_PIXELS = 4194304
MIN_DIMENSION = 16
MAX_DIMENSION = 4096
MAX_PARENT_MATERIAL = 131072
MAX_PARAMETERS = 196608
MAX_CLOSURE = 201326592
LIMITS = {'maxSources': 2, 'maxPixels': MAX_PIXELS, 'minDimension': MIN_DIMENSION,
          'maxDimension': MAX_DIMENSION, 'maxNativeBytes': MAX_NATIVE,
          'maxReportBytes': MAX_REPORT, 'maxParentMaterialBytes': MAX_PARENT_MATERIAL,
          'maxParameterBytes': MAX_PARAMETERS, 'maxInputClosureBytes': MAX_CLOSURE}
CPU_RESOURCES = {'ramBytes': 2147483648, 'scratchBytes': 268435456,
                 'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
COORDINATES = 'top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding'
INFERENCES = {key: 'UNKNOWN' for key in ('sensorContribution', 'prnuIdentification',
              'deviceAttribution', 'authenticity', 'manipulation')}
LIMITATIONS = [
    'Controlled numerical/demonstration inputs are not independently captured physical-camera references. Physical sensor repeatability and device attribution are NOT_DEMONSTRATED.',
    'Measurements use processed native 8-bit gray/Y code values at identical decoded-image coordinates, not sensor photosites, photons or linear scene brightness.',
    'The fixed 3×3 local-mean residual is not a qualified PRNU extractor. Scene, illumination, JPEG processing, demosaicing, sharpening and denoising can produce the observed structure.',
    'Only the entire interior of the two retained matched rasters is measured. The one-pixel border is unavailable, never padded or filled with zero; outside-raster coverage is uninspected.',
    'No original decode, seek, registration, resampling, shift search, ROI choice, fitted threshold, ranking, normalized match score or attribution decision occurs.',
    'Digital endpoint counts cover the full selected component and do not independently measure physical sensor saturation. Missing color declarations and capture information remain UNKNOWN.',
    'Covariance and half centered paired-difference energy describe these filtered code values. They do not isolate physical sensor PRNU or establish temporal-noise variance, editing or authenticity.',
    'Display PNGs are separately governed derivatives and are never measurement inputs. Parent F6.1/F6.2 reports, specifications, raw identities and original-source relationships are retained.',
]
PARENT_KEYS = ('receiptId', 'receiptSha256', 'receiptMaterialJson', 'specId', 'specSha256',
               'specMaterialJson', 'reportArtifact', 'supportArtifacts')
RECEIPT_KEYS = ('schema', 'id', 'caseId', 'experimentId', 'attemptId', 'specSha256',
                'inputs', 'analyzer', 'environmentSha256', 'execution', 'outputs',
                'findings', 'limitations', 'completion', 'sealedAt')
SPEC_KEYS = ('schema', 'id', 'caseId', 'inputs', 'analyzer', 'parameters',
             'parametersSha256', 'resources', 'createdAt')
PIXEL_KEYS = ('schema', 'method', 'applicability', 'reason', 'input', 'methodSourceSha256',
              'sourceEncoding', 'nativeFrame', 'analysisPlane', 'metrics', 'inference', 'limits', 'limitations')
FRAME_KEYS = ('sourceEvidenceId', 'streamIndex', 'decodedOrdinal', 'pts', 'timeBaseNumerator',
              'timeBaseDenominator', 'presentationTime', 'nativePixelFormat', 'bitDepth', 'width', 'height',
              'streamColorDeclarations', 'orientation', 'decoderBuild', 'conversionPath',
              'outputSha256', 'rawByteLength', 'basename')
PLANE_KEYS = ('component', 'bitDepth', 'width', 'height', 'sampleCount', 'sha256', 'byteLength',
              'sourceNativeSha256', 'conversion', 'normalization', 'coordinates')
COLOR_KEYS = ('color_range', 'color_space', 'color_transfer', 'color_primaries', 'chroma_location')
JPEG_KEYS = ('schema', 'method', 'applicability', 'reason', 'input', 'parserSourceSha256', 'encoding',
             'frame', 'markers', 'quantizationTables', 'huffmanTables', 'restartIntervals', 'scans',
             'endOfImageOffset', 'trailingBytes', 'parseComplete', 'inference', 'limits', 'limitations')
PIXEL_LIMITS = {'maxInputBytes': MAX_INPUT, 'maxPixels': MAX_PIXELS, 'minDimension': MIN_DIMENSION,
                'maxDimension': MAX_DIMENSION, 'maxSelectedFrames': 1, 'maxDecodedOrdinal': 255,
                'maxNativeBytes': MAX_INPUT, 'maxReportBytes': MAX_PARENT_REPORT}
SUPPORTED = ('gray', 'yuv420p', 'yuvj420p', 'yuv422p', 'yuvj422p', 'yuv444p', 'yuvj444p')


class CaptureResidualError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='capture-residual-input'):
    if not ok:
        raise CaptureResidualError(code, message)


def closed(value, keys, what):
    require(type(value) is dict and set(value) == set(keys), what + ' has missing or unknown fields')
    return value


def integer(value, low, high):
    require(type(value) is int and low <= value <= high, 'Integer exceeds the fixed domain')
    return value


def sha(value):
    require(type(value) is str and re.fullmatch('[0-9a-f]{64}', value) is not None, 'Missing exact SHA-256')
    return value


def uuid(value):
    require(type(value) is str and re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', value) is not None,
            'Missing exact version-4 UUID')
    return value


def rational(numerator, denominator):
    require(type(numerator) is int and type(denominator) is int and denominator > 0, 'Invalid exact rational')
    value = Fraction(numerator, denominator)
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def json_value(raw, maximum=MAX_PARENT_REPORT):
    require(type(raw) is bytes and 0 < len(raw) <= maximum, 'Retained JSON exceeds fixed byte budget')
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'Duplicate retained JSON field')
            result[key] = value
        return result
    return json.loads(raw.decode('utf8'), object_pairs_hook=pairs,
                      parse_constant=lambda _: require(False, 'Non-finite retained JSON'))


def source_record():
    path = pathlib.Path(__file__).resolve()
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, script_record):
    """Reuse admitted Python/stdlib grants, removing the previous owned script."""
    require(script_record == source_record(), 'Capture residual tool differs from owned implementation')
    require(type(template) is dict and all(k in template for k in ('executable', 'readFiles', 'readDirs')), 'Missing pinned Python template')
    excluded = {template[k]['path'] for k in ('script', 'library') if isinstance(template.get(k), dict)}
    tool = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:
            tool[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    tool['script'] = dict(script_record)
    tool['versionOutput'] = METHOD + '; owned stdlib-only fixed residual arithmetic'
    return tool


def artifact(value, role=None, storage='derived'):
    closed(value, ('id', 'sha256', 'byteLength', 'role', 'storage', 'objectKey'), 'Bound artifact')
    uuid(value['id']); sha(value['sha256']); integer(value['byteLength'], 0, 1073741824)
    require(value['objectKey'] == value['sha256'] and value['storage'] == storage
            and value['role'] in ('encoded-original', 'native-decoded', 'display-proxy', 'analysis-report', 'other')
            and (value['role'] == 'encoded-original') == (storage == 'originals')
            and (role is None or value['role'] == role), 'Artifact role or storage differs', 'capture-residual-parent-identity')
    return value


def material(raw, expected_sha, what):
    require(type(raw) is str and 0 < len(raw.encode('utf8')) <= MAX_PARENT_MATERIAL, what + ' exceeds fixed material budget')
    sha(expected_sha)
    require(hashlib.sha256(raw.encode('utf8')).hexdigest() == expected_sha, what + ' exact material hash differs', 'capture-residual-parent-identity')
    # Keep the original JS canonical bytes: Python serialization can change the
    # spelling of floating resource telemetry in otherwise identical receipts.
    return json_value(raw.encode('utf8'), MAX_PARENT_MATERIAL)


def validate_parent(parent, analyzer_id, evidence_id):
    closed(parent, PARENT_KEYS, 'Sealed parent')
    uuid(parent['receiptId']); uuid(parent['specId'])
    receipt = closed(material(parent['receiptMaterialJson'], parent['receiptSha256'], 'Parent receipt'), RECEIPT_KEYS, 'Parent receipt')
    spec = closed(material(parent['specMaterialJson'], parent['specSha256'], 'Parent specification'), SPEC_KEYS, 'Parent specification')
    require(receipt['schema'] == 'forensic-receipt/v1' and spec['schema'] == 'forensic-experiment/v1'
            and receipt['id'] == parent['receiptId'] and spec['id'] == parent['specId']
            and receipt['experimentId'] == spec['id'] and receipt['specSha256'] == parent['specSha256']
            and receipt['caseId'] == spec['caseId'] and receipt['completion'] == 'complete',
            'Parent receipt/specification is incomplete or substituted', 'capture-residual-parent-identity')
    uuid(receipt['caseId']); uuid(receipt['attemptId'])
    revision = closed(spec['analyzer'], ('id', 'version', 'implementationSha256', 'environmentSha256'), 'Parent analyzer')
    sha(revision['implementationSha256']); sha(revision['environmentSha256'])
    require(revision['id'] == analyzer_id and revision['version'] == '1' and receipt['analyzer'] == revision
            and receipt['environmentSha256'] == revision['environmentSha256'], 'Wrong parent analyzer revision', 'capture-residual-parent-identity')
    require(spec['resources'] == CPU_RESOURCES and spec['resources']['gpu'] is False
            and all(type(spec['resources'][key]) is int for key in CPU_RESOURCES if key != 'gpu'), 'Parent CPU profile differs')
    require(type(spec['inputs']) is list and len(spec['inputs']) == 1, 'Each parent must bind one original')
    source = closed(spec['inputs'][0], ('evidenceId', 'artifact', 'role', 'ordinal'), 'Parent source')
    uuid(source['evidenceId'])
    original = artifact(source['artifact'], 'encoded-original', 'originals')
    integer(original['byteLength'], 1, MAX_INPUT)
    require(source['evidenceId'] == evidence_id and source['role'] == 'source'
            and type(source['ordinal']) is int and source['ordinal'] == 0
            and receipt['inputs'] == [original], 'Parent original source differs', 'capture-residual-parent-identity')
    policy = {'version': 'jpeg-structure/v1'} if analyzer_id == 'jpeg-structure' else {'version': 'pixel-domain/v1', 'streamIndex': 0, 'frameOrdinals': [0]}
    require(spec['parameters'] == policy and (analyzer_id != 'pixel-domain' or type(spec['parameters']['streamIndex']) is int
            and type(spec['parameters']['frameOrdinals']) is list and type(spec['parameters']['frameOrdinals'][0]) is int),
            'Parent selection is not the frozen JPEG still slice')
    policy_bytes = json.dumps(policy, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    require(hashlib.sha256(policy_bytes).hexdigest() == sha(spec['parametersSha256']), 'Parent policy seal differs')
    report = artifact(parent['reportArtifact'], 'analysis-report')
    integer(report['byteLength'], 1, MAX_PARENT_REPORT)
    require(type(parent['supportArtifacts']) is list and len(parent['supportArtifacts']) <= 63,
            'Parent support closure exceeds the fixed bound')
    support = [artifact(row) for row in parent['supportArtifacts']]
    outputs = receipt['outputs']
    require(type(outputs) is list and 1 <= len(outputs) <= 64, 'Parent output closure exceeds bound')
    for row in outputs:
        artifact(row)
    admitted = [report, *support]
    require(len({row['id'] for row in admitted}) == len(admitted)
            and len({row['id'] for row in outputs}) == len(outputs)
            and len(outputs) == len(admitted)
            and {row['id']: row for row in outputs} == {row['id']: row for row in admitted}
            and support == [row for row in outputs if row['id'] != report['id']],
            'Parent output closure or order differs', 'capture-residual-parent-identity')
    return receipt, spec, original, admitted


def validate_parameters(parameters):
    """Closed two-source/four-receipt capability; no generic artifact grant."""
    closed(parameters, ('policy', 'sources'), 'Capture residual parameters')
    require(len(json.dumps(parameters, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()) <= MAX_PARAMETERS,
            'Resolved parameters exceed the fixed request budget')
    require(parameters['policy'] == {'version': METHOD, 'inputKind': INPUT_KIND}, 'Unknown fixed policy or demonstration label')
    sources = parameters['sources']
    require(type(sources) is list and len(sources) == 2, 'Exactly two acquired JPEG sources are required')
    contexts, case_id, all_outputs, receipts = [], None, [], []
    for group in sources:
        closed(group, ('evidenceId', 'jpeg', 'pixel', 'nativeArtifact'), 'Source parent group')
        uuid(group['evidenceId'])
        jpeg = validate_parent(group['jpeg'], 'jpeg-structure', group['evidenceId'])
        pixel = validate_parent(group['pixel'], 'pixel-domain', group['evidenceId'])
        require(jpeg[0]['caseId'] == pixel[0]['caseId'] and jpeg[2] == pixel[2],
                'JPEG and pixel parents do not join the same acquired original', 'capture-residual-parent-identity')
        if case_id is None:
            case_id = jpeg[0]['caseId']
        require(jpeg[0]['caseId'] == case_id, 'Cross-case sources are forbidden', 'capture-residual-parent-identity')
        native = artifact(group['nativeArtifact'], 'native-decoded')
        integer(native['byteLength'], 1, MAX_INPUT)
        require(native in group['pixel']['supportArtifacts']
                and sum(row['role'] == 'native-decoded' for row in group['pixel']['supportArtifacts']) == 1,
                'Pixel parent does not contain exactly its retained native frame', 'capture-residual-native-identity')
        all_outputs.extend(jpeg[3]); all_outputs.extend(pixel[3])
        receipts.extend((jpeg[0]['id'], pixel[0]['id']))
        contexts.append({'jpeg': jpeg, 'pixel': pixel, 'source': jpeg[2], 'caseId': case_id})
    require(sources[0]['evidenceId'] != sources[1]['evidenceId'] and contexts[0]['source']['id'] != contexts[1]['source']['id'],
            'Two distinct acquired evidence identities are required', 'capture-residual-parent-identity')
    require(len(set(receipts)) == 4 and len(all_outputs) <= 64 and len({row['id'] for row in all_outputs}) == len(all_outputs),
            'Parent receipt or output identity was reused', 'capture-residual-parent-identity')
    require(sum(row['byteLength'] for row in all_outputs) <= MAX_CLOSURE,
            'Complete parent closure exceeds the fixed 192 MiB admission bound')
    require(sum(source['nativeArtifact']['byteLength'] for source in sources) <= MAX_NATIVE,
            'Native pair exceeds the fixed 64 MiB aggregate bound')
    return contexts


def expected_inputs(parameters):
    """Exact protocol wire inputs; the named raw ref does not add a grant."""
    validate_parameters(parameters)
    inputs = []
    for source in parameters['sources']:
        for kind in ('jpeg', 'pixel'):
            parent = source[kind]
            rows = [(parent['reportArtifact'], 'capture-' + kind + '-report')]
            rows.extend((row, 'capture-native-frame' if row['role'] == 'native-decoded'
                         else 'capture-' + kind + '-support') for row in parent['supportArtifacts'])
            for row, role in rows:
                inputs.append({'evidenceId': source['evidenceId'], 'sha256': row['sha256'],
                               'byteLength': row['byteLength'], 'role': role, 'ordinal': len(inputs),
                               'storage': row['storage'], 'artifactId': row['id']})
    return inputs


def native_size(fmt, width, height):
    require(type(fmt) is str and fmt in SUPPORTED, 'Unsupported native gray/Y 8-bit domain', 'capture-residual-format')
    integer(width, MIN_DIMENSION, MAX_DIMENSION); integer(height, MIN_DIMENSION, MAX_DIMENSION)
    require(width * height <= MAX_PIXELS, 'Native layout exceeds four megapixels')
    if fmt == 'gray':
        return width * height
    chroma_width = width if '444' in fmt else (width + 1) // 2
    chroma_height = (height + 1) // 2 if '420' in fmt else height
    return width * height + 2 * chroma_width * chroma_height


def validate_reports(group, context, jpeg_report, pixel_report, raw):
    jpeg = closed(jpeg_report, JPEG_KEYS, 'Retained JPEG report')
    pixel = closed(pixel_report, PIXEL_KEYS, 'Retained pixel report')
    source = {'evidenceId': group['evidenceId'], 'sha256': context['source']['sha256'], 'byteLength': context['source']['byteLength']}
    require(jpeg['schema'] == 'forensic-jpeg-structure/v1' and jpeg['method'] == 'jpeg-structure/v1'
            and pixel['schema'] == 'forensic-pixel-domain/v1' and pixel['method'] == 'pixel-domain/v1'
            and jpeg['input'] == pixel['input'] == source, 'Parent reports refer to different sources', 'capture-residual-parent-identity')
    sha(jpeg['parserSourceSha256']); sha(pixel['methodSourceSha256'])
    require(jpeg['applicability'] == pixel['applicability'] == 'APPLICABLE'
            and jpeg['reason'] is None and pixel['reason'] is None,
            'Complete APPLICABLE JPEG/pixel observations are required', 'capture-residual-format')
    require(jpeg['parseComplete'] is True and type(jpeg['trailingBytes']) is int and jpeg['trailingBytes'] == 0,
            'JPEG single-still framing is unavailable or trailing bytes remain', 'capture-residual-format')
    jpeg_frame = closed(jpeg['frame'], ('marker', 'markerOffset', 'precision', 'width', 'height', 'components'), 'JPEG frame')
    require(jpeg_frame['marker'] in ('SOF0', 'SOF2') and type(jpeg_frame['precision']) is int and jpeg_frame['precision'] == 8,
            'Only 8-bit SOF0/SOF2 JPEG stills are supported', 'capture-residual-format')
    require(jpeg['encoding'] == ('BASELINE_DCT' if jpeg_frame['marker'] == 'SOF0' else 'PROGRESSIVE_DCT'), 'JPEG encoding and frame marker differ')
    require(type(jpeg['endOfImageOffset']) is int and jpeg['endOfImageOffset'] + 2 == source['byteLength'],
            'JPEG terminal source boundary differs', 'capture-residual-parent-identity')
    frame = closed(pixel['nativeFrame'], FRAME_KEYS, 'Native frame')
    require(frame['sourceEvidenceId'] == group['evidenceId'] and type(frame['streamIndex']) is int and frame['streamIndex'] == 0
            and type(frame['decodedOrdinal']) is int and frame['decodedOrdinal'] == 0,
            'Pixel frame is not still ordinal zero', 'capture-residual-parent-identity')
    width, height, fmt = frame['width'], frame['height'], frame['nativePixelFormat']
    size = native_size(fmt, width, height)
    require(type(frame['bitDepth']) is int and frame['bitDepth'] == 8
            and frame['rawByteLength'] == size and type(frame['rawByteLength']) is int
            and size <= MAX_INPUT and jpeg_frame['width'] == width and jpeg_frame['height'] == height,
            'JPEG and native dimensions or sample layout differ', 'capture-residual-format')
    for key in ('pts', 'timeBaseNumerator', 'timeBaseDenominator'):
        require(type(frame[key]) is str and re.fullmatch('-?(0|[1-9][0-9]{0,39})', frame[key]) is not None
                and frame[key] != '-0', 'Invalid retained rational timing identity')
    require(int(frame['timeBaseNumerator']) > 0 and int(frame['timeBaseDenominator']) > 0
            and frame['presentationTime'] == {'numerator': str(int(frame['pts']) * int(frame['timeBaseNumerator'])),
                                             'denominator': frame['timeBaseDenominator']}, 'Native timing identity differs')
    sha(frame['decoderBuild']); sha(frame['outputSha256'])
    execution = context['pixel'][0]['execution']
    require(type(execution) is dict and type(execution.get('service')) is dict,
            'Pixel parent lacks its settled native execution record', 'capture-residual-parent-identity')
    service = execution['service']
    require(service.get('isolation') == 'landlock-seccomp-cgroup/v1' and service.get('network') == 'denied'
            and service.get('error') is None and service.get('resources') == CPU_RESOURCES,
            'Pixel parent native isolation or CPU profile differs', 'capture-residual-parent-identity')
    commands = service.get('commands')
    require(type(commands) is list and len(commands) == 3
            and all(type(command) is dict and type(command.get('returnCode')) is int and command['returnCode'] == 0 for command in commands)
            and [command.get('tool') for command in commands] == ['ffprobe', 'ffmpeg', 'pixel_domain'],
            'Pixel parent did not settle its exact native decode/measurement commands', 'capture-residual-parent-identity')
    require(commands[1].get('executableSha256') == frame['decoderBuild']
            and commands[2].get('versionOutput') == 'pixel-domain/v1; owned stdlib-only native-component diagnostics',
            'Pixel parent decoder or owned measurement identity differs', 'capture-residual-parent-identity')
    sha(commands[2].get('executableSha256'))
    require(frame['basename'] == 'frame-000.raw' and frame['conversionPath'] == ['software decode', 'native ' + fmt + ' raw planes; no autorotation/no resize'],
            'Native extraction policy differs')
    colors = closed(frame['streamColorDeclarations'], COLOR_KEYS, 'Color declarations')
    require(all(value is None or type(value) is str and 0 < len(value) <= 4096 for value in colors.values()), 'Invalid color declaration')
    orientation = closed(frame['orientation'], ('autoRotation', 'streamSideDataDeclarations', 'perFrameOrientation'), 'Native orientation')
    require(orientation['autoRotation'] is False and orientation['perFrameOrientation'] == 'unmeasured'
            and type(orientation['streamSideDataDeclarations']) is list, 'Native orientation policy differs')
    require(pixel['limits'] == PIXEL_LIMITS and type(pixel['metrics']) is dict
            and pixel['inference'] == {'resampling': 'UNKNOWN', 'interpolationKernel': 'UNKNOWN', 'manipulation': 'UNKNOWN'},
            'Parent domain or UNKNOWN inferences differ')
    native = group['nativeArtifact']
    require(native['sha256'] == frame['outputSha256'] and native['byteLength'] == size
            and type(raw) is bytes and len(raw) == size and hashlib.sha256(raw).hexdigest() == frame['outputSha256'],
            'Retained native bytes differ from the sealed parent', 'capture-residual-native-identity')
    component = 'gray' if fmt == 'gray' else 'Y'
    plane = raw[:width * height]
    expected_plane = {'component': component, 'bitDepth': 8, 'width': width, 'height': height,
                      'sampleCount': width * height, 'sha256': hashlib.sha256(plane).hexdigest(),
                      'byteLength': len(plane), 'sourceNativeSha256': frame['outputSha256'],
                      'conversion': 'native-component-extraction/v1', 'normalization': 'unsigned-code-value/255', 'coordinates': COORDINATES}
    require(closed(pixel['analysisPlane'], PLANE_KEYS, 'Analysis component') == expected_plane,
            'Retained native component identity differs', 'capture-residual-native-identity')
    return {'nativePixelFormat': fmt, 'component': component, 'width': width, 'height': height, 'bitDepth': 8,
            'coordinates': COORDINATES, 'decoderBuild': frame['decoderBuild'], 'colorDeclarations': copy.deepcopy(colors),
            'orientation': copy.deepcopy(orientation)}, plane


def measurements(left, right, width, height, check=lambda: None):
    """Fixed integer r=9*center-sum3x3; no ROI, masking, padding or fitting."""
    integer(width, MIN_DIMENSION, MAX_DIMENSION); integer(height, MIN_DIMENSION, MAX_DIMENSION)
    require(width * height <= MAX_PIXELS and type(left) is bytes and type(right) is bytes
            and len(left) == len(right) == width * height, 'Invalid bounded unsigned component pair')
    sa = sb = qa = qb = qab = 0
    for y in range(1, height - 1):
        check()
        before, middle, after = (y - 1) * width, y * width, (y + 1) * width
        # Sliding the exact 3×3 integer sum preserves the frozen operator while
        # avoiding allocation of residual maps or data-dependent sample masks.
        window_a = sum(left[row + x] for row in (before, middle, after) for x in range(3))
        window_b = sum(right[row + x] for row in (before, middle, after) for x in range(3))
        for x in range(1, width - 1):
            ra, rb = 9 * left[middle + x] - window_a, 9 * right[middle + x] - window_b
            sa += ra; sb += rb; qa += ra * ra; qb += rb * rb; qab += ra * rb
            if x < width - 2:
                for row in (before, middle, after):
                    window_a += left[row + x + 2] - left[row + x - 1]
                    window_b += right[row + x + 2] - right[row + x - 1]
    check()
    n = (width - 2) * (height - 2)
    qd = qa + qb - 2 * qab
    va, vb = n * qa - sa * sa, n * qb - sb * sb
    difference = n * qd - (sa - sb) * (sa - sb)
    require(va >= 0 and vb >= 0 and qd >= 0 and difference >= 0, 'Exact arithmetic left its nonnegative domain')
    return {'N': n, 'SA': str(sa), 'SB': str(sb), 'QA': str(qa), 'QB': str(qb), 'QAB': str(qab), 'QD': str(qd),
            'varianceA': rational(va, 81 * n * n), 'varianceB': rational(vb, 81 * n * n),
            'covariance': rational(n * qab - sa * sb, 81 * n * n),
            'halfDifferenceEnergy': rational(difference, 162 * n * n),
            'endpointCountsA': {'zero': left.count(0), 'max': left.count(255)},
            'endpointCountsB': {'zero': right.count(0), 'max': right.count(255)},
            'repeatabilityInterpretation': UNAVAILABLE_ZERO if va == 0 or vb == 0 else UNAVAILABLE_COHORT}


def encoded_report(value):
    raw = (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False) + '\n').encode()
    require(len(raw) <= MAX_REPORT, 'Capture residual report exceeds eight MiB', 'capture-residual-report-limit')
    return raw


def build_report(metadata, jpeg_report_bytes, pixel_report_bytes, raws, method_sha, check=lambda: None):
    closed(metadata, ('schema', 'parameters'), 'Capture residual child input')
    require(metadata['schema'] == INPUT_SCHEMA, 'Unknown capture residual child schema')
    sha(method_sha)
    contexts = validate_parameters(metadata['parameters'])
    require(all(type(rows) is list and len(rows) == 2 for rows in (jpeg_report_bytes, pixel_report_bytes, raws)),
            'Exactly two ordered JPEG/pixel/native input groups are required')
    sources, domains, planes, method_sources = [], [], [], []
    for index, (group, context) in enumerate(zip(metadata['parameters']['sources'], contexts)):
        check()
        reports = []
        for kind, raw_report in (('jpeg', jpeg_report_bytes[index]), ('pixel', pixel_report_bytes[index])):
            expected = group[kind]['reportArtifact']
            require(type(raw_report) is bytes and len(raw_report) == expected['byteLength']
                    and hashlib.sha256(raw_report).hexdigest() == expected['sha256'],
                    'Retained parent report identity differs', 'capture-residual-parent-identity')
            reports.append(json_value(raw_report))
        domain, plane = validate_reports(group, context, reports[0], reports[1], raws[index])
        domains.append(domain); planes.append(plane)
        method_sources.append((reports[0]['parserSourceSha256'], reports[1]['methodSourceSha256']))
        def parent_summary(parent):
            return {key: copy.deepcopy(parent[key]) for key in ('receiptId', 'receiptSha256', 'specId', 'specSha256', 'reportArtifact')}
        sources.append({'evidenceId': group['evidenceId'], 'sourceArtifact': copy.deepcopy(context['source']),
                        'jpeg': parent_summary(group['jpeg']), 'pixel': parent_summary(group['pixel']),
                        'jpegReport': copy.deepcopy(reports[0]), 'pixelReport': copy.deepcopy(reports[1]),
                        'nativeArtifact': copy.deepcopy(group['nativeArtifact'])})
    require(domains[0] == domains[1] and method_sources[0] == method_sources[1],
            'Native domains, declarations, decoder or parent method identities differ', 'capture-residual-format')
    domain = domains[0]
    measured = measurements(planes[0], planes[1], domain['width'], domain['height'], check)
    full = domain['width'] * domain['height']
    result = {'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': method_sha,
              'applicability': 'APPLICABLE', 'reason': None, 'scientificStatus': SCIENTIFIC_STATUS,
              'inputKind': INPUT_KIND, 'sources': sources, 'domain': domain,
              'coverage': {'fullSampleCount': full, 'measuredSampleCount': measured['N'],
                           'unavailableBorderSampleCount': full - measured['N'],
                           'border': 'unavailable-one-pixel;no-padding', 'outsideRaster': 'uninspected'},
              'measurements': measured, 'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS)}
    check(); encoded_report(result)
    return result


def read_unchanged(path, maximum, check):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 <= before.st_size <= maximum,
                'Input is not a bounded independent regular leaf', 'capture-residual-native-identity')
        parts, size = [], 0
        while True:
            check()
            part = os.read(fd, min(1048576, maximum + 1 - size))
            if not part:
                break
            parts.append(part); size += len(part)
            require(size <= maximum, 'Input grew beyond its fixed byte budget')
        after = os.fstat(fd); current = os.stat(path, follow_symlinks=False)
        identity = lambda row: (row.st_dev, row.st_ino, row.st_size, row.st_mtime_ns, row.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and size == before.st_size,
                'Input changed during bounded read', 'capture-residual-native-identity')
        return b''.join(parts)
    finally:
        os.close(fd)


def main():
    try:
        require(len(sys.argv) == 8, 'Expected config,JPEG_A,pixel_A,raw_A,JPEG_B,pixel_B,raw_B')
        deadline = time.monotonic() + 120
        def check():
            require(time.monotonic() <= deadline, 'Capture residual child exceeded wall budget', 'capture-residual-timeout')
        metadata = json_value(read_unchanged(sys.argv[1], MAX_PARAMETERS + 128, check), MAX_PARAMETERS + 128)
        closed(metadata, ('schema', 'parameters'), 'Capture residual child input')
        require(metadata['schema'] == INPUT_SCHEMA, 'Unknown capture residual child schema')
        validate_parameters(metadata['parameters'])
        jpegs, pixels, raws = [], [], []
        for index in range(2):
            start = 2 + index * 3
            jpegs.append(read_unchanged(sys.argv[start], MAX_PARENT_REPORT, check))
            pixels.append(read_unchanged(sys.argv[start + 1], MAX_PARENT_REPORT, check))
            raws.append(read_unchanged(sys.argv[start + 2], MAX_INPUT, check))
        result = build_report(metadata, jpegs, pixels, raws, source_record()['sha256'], check)
        check(); sys.stdout.buffer.write(encoded_report(result))
    except (CaptureResidualError, OSError, ValueError, KeyError, TypeError, ZeroDivisionError) as error:
        print(json.dumps({'code': getattr(error, 'code', 'capture-residual-child-failed'), 'message': str(error)[:1000]}, sort_keys=True), file=sys.stderr)
        raise SystemExit(2)


if __name__ == '__main__':
    main()
