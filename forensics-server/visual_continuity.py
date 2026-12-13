"""Bounded exact adjacent-native-component observations for F7.3.

This owned stdlib-only child consumes retained F7.2 observations and native
frames. It has no decoder, seeker, display-image parser or causal classifier.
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

METHOD = 'visual-continuity/v1'
SCHEMA = 'forensic-visual-continuity/v1'
INPUT_SCHEMA = 'forensic-visual-continuity-input/v1'
MAX_NATIVE = 128 * 1024 ** 2
MAX_REPORT = 1024 ** 2
MAX_PIXELS = 4194304
MIN_DIMENSION = 16
MAX_DIMENSION = 4096
MAX_PARENT_MATERIAL = 131072
MAX_PARAMETERS = 196608
CHUNK_SAMPLES = 65536
# Retained native layouts already admitted by F7.2. Never convert higher bits.
FORMATS = {
    'gray': (8, 1, 1, 1), 'gray16le': (16, 1, 1, 2), 'gray16be': (16, 1, 1, 2),
    'rgb24': (8, 3, 1, 1), 'rgba': (8, 4, 1, 1),
    'rgb48le': (16, 3, 1, 2), 'rgb48be': (16, 3, 1, 2),
    'rgba64le': (16, 4, 1, 2), 'rgba64be': (16, 4, 1, 2),
    'yuv420p': (8, 1, 2, 1), 'yuvj420p': (8, 1, 2, 1), 'yuv420p10le': (10, 1, 2, 2),
    'yuv422p': (8, 1, 3, 1), 'yuvj422p': (8, 1, 3, 1), 'yuv422p10le': (10, 1, 3, 2),
    'yuv444p': (8, 1, 4, 1), 'yuvj444p': (8, 1, 4, 1), 'yuv444p10le': (10, 1, 4, 2),
}
SUPPORTED = tuple(name for name, row in FORMATS.items() if row[0] == 8)
COORDINATES = 'top-left-index(0,0);x-right;y-down;row-major;no-wrap;no-padding'
F72_LIMITS = {
    'maxInputBytes': MAX_NATIVE, 'maxPixels': MAX_PIXELS, 'minDimension': MIN_DIMENSION,
    'maxDimension': MAX_DIMENSION, 'maxSelectedFrames': 16, 'maxDecodedOrdinal': 8191,
    'maxNativeBytes': MAX_NATIVE, 'maxProbePackets': 16384, 'maxProbeFrameRecords': 16384,
    'maxProbeBytes': 16 * 1024 ** 2, 'maxReportBytes': MAX_REPORT,
    'maxPreviewBytes': 1024 ** 2, 'maxPreviewLongSide': 512,
}
LIMITS = {'maxSelectedFrames': 16, 'maxPairs': 15, 'maxPixels': MAX_PIXELS,
          'minDimension': MIN_DIMENSION, 'maxDimension': MAX_DIMENSION,
          'maxNativeBytes': MAX_NATIVE, 'maxReportBytes': MAX_REPORT,
          'maxParentMaterialBytes': MAX_PARENT_MATERIAL, 'maxParameterBytes': MAX_PARAMETERS}
INFERENCES = {key: 'UNKNOWN' for key in ('editing', 'deletedFrames', 'insertedFrames', 'aiGeneration',
              'cameraMotionReconstruction', 'authenticity', 'tampering', 'captureTime', 'decodeOrder')}
LIMITATIONS = [
    'Only consecutive native decoder-output ordinals in one complete sealed F7.2 window are compared. Outside coverage is uninspected; windows and absent frames are never bridged.',
    'Measurements are exact unsigned native 8-bit code-value differences at identical sample coordinates. They are not physical brightness, perceptual similarity or a continuity verdict.',
    'Each native gray, R, G, B, A, Y, U or V component is separate, with its own dimensions and sample count. No colour conversion, alpha compositing, range expansion, registration or motion compensation is performed.',
    'Higher-bit native layouts are NOT_APPLICABLE and are never converted to 8 bits for measurements.',
    'Raw PTS, best-effort timestamps, DTS, filter PTS, source-relative time and unknown capture time are preserved from the parent receipt. Missing, repeated or decreasing PTS never reorder pairs or create a rate of change.',
    'Side-by-side PNGs remain the parent F7.2 display derivatives. This instrument measures retained native frames and does not measure PNG display pixels or decode the original again.',
    'Static scenes, legitimate motion, lighting, processing and compression can change these measurements. No threshold, ranking, anomaly score, editing, AI-generation or authenticity conclusion is produced.',
]
F72_FRAME_KEYS = ('outputOrdinal', 'selectedIndex', 'rawPts', 'bestEffortTimestamp', 'pktDts', 'filterPts',
                  'presentationTime', 'sourceRelativeTime', 'timestampStatus', 'timestampReason',
                  'pictureType', 'keyFrame', 'basename', 'outputSha256', 'rawByteLength')
MISSING_PTS = 'FFprobe frame.pts is unavailable; no fallback timestamp is substituted.'


class ContinuityError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='continuity-input'):
    if not ok:
        raise ContinuityError(code, message)


def closed(value, keys, what):
    require(type(value) is dict and set(value) == set(keys), what + ' has missing or unknown fields')
    return value


def integer(value, low, high):
    require(type(value) is int and low <= value <= high, 'Integer exceeds fixed continuity bounds')
    return value


def sha(value):
    require(type(value) is str and re.fullmatch('[0-9a-f]{64}', value) is not None, 'Missing exact SHA-256')
    return value


def rational(numerator, denominator):
    value = Fraction(numerator, denominator)
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def uuid(value):
    require(type(value) is str and re.fullmatch('[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}', value) is not None,
            'Missing exact version-4 UUID')
    return value


def tick(value):
    if value is None:
        return None
    require(type(value) is str and re.fullmatch('-?(0|[1-9][0-9]{0,18})', value) is not None and value != '-0', 'Invalid retained integer timestamp')
    require(-(2 ** 63) <= int(value) < 2 ** 63, 'Retained timestamp outside signed 64-bit domain')
    return int(value)


def parse_rational(value, positive=False):
    closed(value, ('numerator', 'denominator'), 'Exact rational')
    for key in ('numerator', 'denominator'):
        require(type(value[key]) is str and re.fullmatch('-?(0|[1-9][0-9]{0,95})', value[key]) is not None and value[key] != '-0',
                'Invalid retained rational integer')
    require(int(value['denominator']) > 0, 'Nonpositive retained denominator')
    fraction = Fraction(int(value['numerator']), int(value['denominator']))
    require(value == rational(fraction.numerator, fraction.denominator), 'Retained rational is not reduced')
    if positive:
        require(0 < fraction.numerator <= 2147483647 and fraction.denominator <= 2147483647, 'Time base is outside retained domain')
    return fraction


def json_value(raw):
    require(type(raw) is bytes and len(raw) <= MAX_REPORT, 'Retained JSON exceeds 1 MiB', 'continuity-report-limit')
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'Duplicate retained JSON field')
            result[key] = value
        return result
    return json.loads(raw.decode('utf8'), object_pairs_hook=pairs,
                      parse_constant=lambda _: require(False, 'Non-finite retained JSON'))


def validate_parent_report(report):
    """Recheck the sealed F7.2 observation domain without decoding or seeking."""
    closed(report, ('schema', 'method', 'methodSourceSha256', 'input', 'policy', 'sourceEncoding', 'decoder',
                    'nativeLayout', 'retained', 'coverage', 'frames', 'adjacentIntervals', 'cadenceSummary',
                    'duplicateGroups', 'inferences', 'limits', 'limitations', 'selection', 'previews'), 'F7.2 report')
    require(report['schema'] == 'forensic-video-inspection/v1' and report['method'] == 'video-inspection/v1', 'Parent is not F7.2', 'continuity-parent-identity')
    sha(report['methodSourceSha256'])
    source = closed(report['input'], ('evidenceId', 'sha256', 'byteLength'), 'Parent source')
    uuid(source['evidenceId']); sha(source['sha256']); integer(source['byteLength'], 1, MAX_NATIVE)
    policy = closed(report['policy'], ('version', 'streamIndex', 'startOrdinal', 'frameCount'), 'Parent policy')
    require(policy['version'] == 'video-inspection/v1', 'Unknown parent policy')
    integer(policy['streamIndex'], 0, 31)
    first = integer(policy['startOrdinal'], 0, 8190)
    count = integer(policy['frameCount'], 2, 16)
    require(first + count <= 8192, 'Parent window exceeds ordinal 8191')
    require(report['limits'] == F72_LIMITS, 'Parent limits differ from the accepted method')
    layout = closed(report['nativeLayout'], ('nativePixelFormat', 'bitDepth', 'width', 'height', 'rawByteLengthPerFrame'), 'Parent layout')
    fmt, width, height = layout['nativePixelFormat'], layout['width'], layout['height']
    size = native_size(fmt, width, height)
    require(type(layout['bitDepth']) is int and layout['bitDepth'] == FORMATS[fmt][0]
            and type(layout['rawByteLengthPerFrame']) is int and layout['rawByteLengthPerFrame'] == size,
            'Parent layout identity differs', 'continuity-format')
    require(size * count <= MAX_NATIVE, 'Aggregate parent native bytes exceed 128 MiB', 'continuity-native-limit')
    encoding = closed(report['sourceEncoding'], ('formatName', 'codecName', 'codecLongName', 'pixelFormatDeclaration',
                      'timeBase', 'rFrameRate', 'avgFrameRate', 'startPts', 'durationTs', 'nbFrames'), 'Parent encoding')
    tb = parse_rational(encoding['timeBase'], True)
    for key, value in encoding.items():
        if key != 'timeBase':
            require(value is None or type(value) is str and 0 < len(value) <= 4096 and not any(ord(c) < 32 for c in value), 'Invalid retained encoding declaration')
    decoder = closed(report['decoder'], ('ffmpegSha256', 'ffprobeSha256', 'order', 'decodeOrder', 'conversionPath'), 'Parent decoder')
    sha(decoder['ffmpegSha256']); sha(decoder['ffprobeSha256'])
    require(decoder['order'] == 'decoder-output-frame-order' and decoder['decodeOrder'] == 'UNKNOWN'
            and decoder['conversionPath'] == ['software decode', 'full native raw planes; no autorotation/no resize/no color conversion'], 'Parent decoder convention differs')
    coverage = closed(report['coverage'], ('requestedStartOrdinal', 'requestedFrameCount', 'observedFrameCount', 'firstOrdinal',
                      'lastOrdinal', 'contiguous', 'selectionComplete', 'probePacketLimit', 'probeFrameRecords',
                      'decodedPrefixLastOrdinal', 'outsideInterval', 'sourceEndOfStream', 'stopReason'), 'Parent coverage')
    require(coverage == {'requestedStartOrdinal': first, 'requestedFrameCount': count, 'observedFrameCount': count,
            'firstOrdinal': first, 'lastOrdinal': first + count - 1, 'contiguous': True, 'selectionComplete': True,
            'probePacketLimit': 16384, 'probeFrameRecords': coverage['probeFrameRecords'],
            'decodedPrefixLastOrdinal': first + count - 1, 'outsideInterval': 'uninspected', 'sourceEndOfStream': 'UNKNOWN',
            'stopReason': 'requested-count'} and coverage['contiguous'] is True and coverage['selectionComplete'] is True,
            'Parent is not one complete contiguous window', 'continuity-parent-coverage')
    integer(coverage['probeFrameRecords'], first + count, 16384)
    selection = closed(report['selection'], ('coordinate', 'strategy', 'requestedStartOrdinal', 'requestedFrameCount',
                      'actualFirstOrdinal', 'actualLastOrdinal', 'decodedPrefixFirstOrdinal', 'absoluteOrdinalBasis',
                      'sourceFirstRawPts', 'captureTime', 'timestampOrder'), 'Parent selection')
    require(selection == {'coordinate': 'absolute-decoder-output-ordinal', 'strategy': 'sequential-from-source-start-no-seek',
            'requestedStartOrdinal': first, 'requestedFrameCount': count, 'actualFirstOrdinal': first,
            'actualLastOrdinal': first + count - 1, 'decodedPrefixFirstOrdinal': 0,
            'absoluteOrdinalBasis': 'continuous-decoder-output-from-source-start',
            'sourceFirstRawPts': selection['sourceFirstRawPts'], 'captureTime': 'UNKNOWN', 'timestampOrder': 'preserved-not-sorted'},
            'Parent requested/actual selection differs', 'continuity-parent-identity')
    origin = tick(selection['sourceFirstRawPts'])
    frames = report['frames']
    require(type(frames) is list and len(frames) == count, 'Parent selected frame count differs', 'continuity-parent-coverage')
    for i, frame in enumerate(frames):
        closed(frame, F72_FRAME_KEYS, 'Parent frame')
        require(type(frame['outputOrdinal']) is int and frame['outputOrdinal'] == first + i
                and type(frame['selectedIndex']) is int and frame['selectedIndex'] == i
                and frame['basename'] == 'frame-%03d.raw' % i and type(frame['rawByteLength']) is int and frame['rawByteLength'] == size,
                'Parent has nonadjacent or changed native identities', 'continuity-frame-identity')
        sha(frame['outputSha256'])
        pts = tick(frame['rawPts'])
        for key in ('bestEffortTimestamp', 'pktDts', 'filterPts'):
            tick(frame[key])
        require(frame['pictureType'] in ('I', 'P', 'B', 'S', 'SI', 'SP', 'BI', '?') and type(frame['keyFrame']) is bool, 'Parent picture metadata differs')
        expected_time = None if pts is None else rational(pts * tb.numerator, tb.denominator)
        expected_relative = None if pts is None or origin is None else rational((pts - origin) * tb.numerator, tb.denominator)
        require(frame['presentationTime'] == expected_time and frame['sourceRelativeTime'] == expected_relative
                and frame['timestampStatus'] == ('UNKNOWN' if pts is None else 'AVAILABLE')
                and frame['timestampReason'] == (MISSING_PTS if pts is None else None), 'Parent timing identity changed', 'continuity-timing-identity')
        if first + i == 0:
            require(pts == origin, 'Parent source origin differs from frame zero', 'continuity-timing-identity')
    require(type(report['adjacentIntervals']) is list and len(report['adjacentIntervals']) == count - 1, 'Parent interval coverage differs')
    for i, interval in enumerate(report['adjacentIntervals']):
        closed(interval, ('fromOrdinal', 'toOrdinal', 'deltaSeconds', 'classification', 'sameNativeBytes', 'samePrimaryPTS'), 'Parent interval')
        left, right = frames[i], frames[i + 1]
        lp, rp = tick(left['rawPts']), tick(right['rawPts'])
        delta = None if lp is None or rp is None else (rp - lp) * tb
        require(interval == {'fromOrdinal': first + i, 'toOrdinal': first + i + 1,
                'deltaSeconds': None if delta is None else rational(delta.numerator, delta.denominator),
                'classification': 'UNKNOWN' if delta is None else 'POSITIVE' if delta > 0 else 'ZERO' if delta == 0 else 'NEGATIVE',
                'sameNativeBytes': left['outputSha256'] == right['outputSha256'],
                'samePrimaryPTS': None if delta is None else lp == rp}, 'Parent interval observations changed', 'continuity-timing-identity')
    previews = report['previews']
    require(type(previews) is list and len(previews) == count, 'Parent display derivative coverage differs')
    side = max(width, height); scaled = min(side, 512)
    display_width, display_height = max(1, width * scaled // side), max(1, height * scaled // side)
    for i, preview in enumerate(previews):
        closed(preview, ('outputOrdinal', 'selectedIndex', 'nativeSha256', 'basename', 'sha256', 'byteLength',
                        'width', 'height', 'conversion', 'ffmpegSha256', 'displayOnly'), 'Parent preview')
        require(preview == {'outputOrdinal': first + i, 'selectedIndex': i, 'nativeSha256': frames[i]['outputSha256'],
                'basename': 'preview-%03d.png' % i, 'sha256': preview['sha256'], 'byteLength': preview['byteLength'],
                'width': display_width, 'height': display_height, 'conversion': 'ffmpeg-native-to-rgb24-png/v1',
                'ffmpegSha256': decoder['ffmpegSha256'], 'displayOnly': True} and preview['displayOnly'] is True,
                'Parent preview is not bound to the same native frame', 'continuity-frame-identity')
        sha(preview['sha256']); integer(preview['byteLength'], 45, 1024 ** 2)
    inferences = closed(report['inferences'], ('deletedFrames', 'insertedFrames', 'tampering', 'captureTime', 'decodeOrder'), 'Parent inferences')
    require(all(value == 'UNKNOWN' for value in inferences.values()), 'Parent has unsupported inferences')
    require(type(report['limitations']) is list and 1 <= len(report['limitations']) <= 64
            and all(type(value) is str and 0 < len(value) <= 4096 for value in report['limitations']), 'Parent limitations missing')
    return report


def source_record():
    path = pathlib.Path(__file__).resolve()
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, script_record):
    """Reuse admitted Python/stdlib grants, removing the previous owned script."""
    require(script_record == source_record(), 'Continuity tool source differs from owned implementation')
    require(type(template) is dict and all(k in template for k in ('executable', 'readFiles', 'readDirs')), 'Missing pinned Python template')
    excluded = {template[k]['path'] for k in ('script', 'library') if isinstance(template.get(k), dict)}
    tool = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:
            tool[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    tool['script'] = dict(script_record)
    tool['versionOutput'] = METHOD + '; owned stdlib-only adjacent native-component measurements'
    return tool


def native_size(fmt, width, height):
    require(type(fmt) is str and fmt in FORMATS, 'Unknown retained native layout', 'continuity-format')
    integer(width, MIN_DIMENSION, MAX_DIMENSION)
    integer(height, MIN_DIMENSION, MAX_DIMENSION)
    require(width * height <= MAX_PIXELS, 'Native layout exceeds four megapixels', 'continuity-native-limit')
    _, channels, layout, byte_width = FORMATS[fmt]
    if layout == 1:
        return width * height * channels * byte_width
    chroma_width = width if layout == 4 else (width + 1) // 2
    chroma_height = (height + 1) // 2 if layout == 2 else height
    return (width * height + 2 * chroma_width * chroma_height) * byte_width


def component_layout(fmt, width, height):
    """Offsets/strides address native samples; no RGB/YUV/alpha conversion."""
    native_size(fmt, width, height)
    bits, channels, layout, _ = FORMATS[fmt]
    if bits != 8:
        return None
    if layout == 1:
        names = ('gray',) if channels == 1 else ('R', 'G', 'B') if channels == 3 else ('R', 'G', 'B', 'A')
        return [{'component': name, 'width': width, 'height': height, 'offset': i, 'stride': channels}
                for i, name in enumerate(names)]
    chroma_width = width if layout == 4 else (width + 1) // 2
    chroma_height = (height + 1) // 2 if layout == 2 else height
    chroma_samples = chroma_width * chroma_height
    return [
        {'component': 'Y', 'width': width, 'height': height, 'offset': 0, 'stride': 1},
        {'component': 'U', 'width': chroma_width, 'height': chroma_height, 'offset': width * height, 'stride': 1},
        {'component': 'V', 'width': chroma_width, 'height': chroma_height, 'offset': width * height + chroma_samples, 'stride': 1},
    ]


def full_native_equal(left, right, check=lambda: None):
    """Compare every native byte with bounded cancellation checkpoints."""
    require(type(left) is bytes and type(right) is bytes and len(left) == len(right), 'Native pair byte lengths differ', 'continuity-native-identity')
    equal = True
    for start in range(0, len(left), CHUNK_SAMPLES):
        check()
        if left[start:start + CHUNK_SAMPLES] != right[start:start + CHUNK_SAMPLES]:
            equal = False
    return equal


def component_measurements(left, right, component, check=lambda: None):
    """Exact unsigned code-value C, S and max at identical sample coordinates."""
    width, height = component['width'], component['height']
    count = width * height
    changed = total = maximum = 0
    offset, stride = component['offset'], component['stride']
    for start in range(0, count, CHUNK_SAMPLES):
        check()
        for sample in range(start, min(start + CHUNK_SAMPLES, count)):
            i = offset + sample * stride
            difference = abs(right[i] - left[i])
            changed += difference != 0
            total += difference
            if difference > maximum:
                maximum = difference
    return {
        'component': component['component'], 'width': width, 'height': height,
        'sampleCount': count, 'changedSampleCount': changed,
        'sumAbsoluteDifference': str(total), 'maximumAbsoluteDifference': maximum,
        'changedSampleFraction': rational(changed, count),
        'meanAbsoluteDifference': rational(total, count),
    }


def pair_measurements(left, right, fmt, width, height, check=lambda: None):
    size = native_size(fmt, width, height)
    require(type(left) is bytes and type(right) is bytes and len(left) == len(right) == size,
            'Native pair bytes differ from the fixed layout', 'continuity-native-identity')
    equal = full_native_equal(left, right, check)
    components = component_layout(fmt, width, height)
    return {'sameNativeBytes': equal, 'components': None if components is None else [
        component_measurements(left, right, component, check) for component in components]}


def read_unchanged(path, maximum, check):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 <= before.st_size <= maximum,
                'Input is not a bounded independent regular leaf', 'continuity-native-identity')
        chunks, size = [], 0
        while True:
            check()
            block = os.read(fd, min(1024 ** 2, maximum + 1 - size))
            if not block:
                break
            chunks.append(block)
            size += len(block)
            require(size <= maximum, 'Input grew beyond byte budget', 'continuity-native-limit')
        after = os.fstat(fd)
        current = os.stat(path, follow_symlinks=False)
        identity = lambda s: (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and size == before.st_size,
                'Input changed during bounded read', 'continuity-native-identity')
        return b''.join(chunks)
    finally:
        os.close(fd)


def encoded_report(value):
    raw = (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False) + '\n').encode()
    require(len(raw) <= MAX_REPORT, 'Continuity report exceeds 1 MiB', 'continuity-report-limit')
    return raw


def artifact(value, role=None, storage='derived'):
    closed(value, ('id', 'sha256', 'byteLength', 'role', 'storage', 'objectKey'), 'Bound artifact')
    uuid(value['id']); sha(value['sha256']); integer(value['byteLength'], 0, 9007199254740991)
    require(value['objectKey'] == value['sha256'] and value['storage'] == storage
            and value['role'] in ('encoded-original', 'native-decoded', 'display-proxy', 'analysis-report', 'other')
            and (value['role'] == 'encoded-original') == (storage == 'originals')
            and (role is None or value['role'] == role), 'Artifact role or storage differs', 'continuity-parent-identity')
    return value


def material(raw, expected_sha, what):
    require(type(raw) is str and 0 < len(raw.encode('utf8')) <= MAX_PARENT_MATERIAL, what + ' exceeds fixed material budget')
    sha(expected_sha)
    require(hashlib.sha256(raw.encode('utf8')).hexdigest() == expected_sha, what + ' exact material hash differs', 'continuity-parent-identity')
    # Hash the original JS canonical string: re-serializing floating telemetry
    # with Python could change its decimal spelling and invalidate its identity.
    return json_value(raw.encode('utf8'))


def validate_parameters(parameters, parent_report=None):
    """Admit this analyzer's single closed sealed-parent input capability."""
    closed(parameters, ('policy', 'parent'), 'Continuity parameters')
    require(len(json.dumps(parameters, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()) <= MAX_PARAMETERS,
            'Continuity parameters exceed fixed budget', 'continuity-parent-limit')
    require(closed(parameters['policy'], ('version',), 'Continuity policy')['version'] == METHOD, 'Unknown continuity method')
    parent = closed(parameters['parent'], ('receiptId', 'receiptSha256', 'receiptMaterialJson', 'specId', 'specSha256',
                    'specMaterialJson', 'evidenceId', 'reportArtifact', 'nativeArtifacts', 'displayArtifacts', 'supportArtifacts'), 'Continuity parent')
    for key in ('receiptId', 'specId', 'evidenceId'):
        uuid(parent[key])
    receipt = material(parent['receiptMaterialJson'], parent['receiptSha256'], 'Parent receipt')
    specification = material(parent['specMaterialJson'], parent['specSha256'], 'Parent specification')
    closed(receipt, ('schema', 'id', 'caseId', 'experimentId', 'attemptId', 'specSha256', 'inputs', 'analyzer',
                    'environmentSha256', 'execution', 'outputs', 'findings', 'limitations', 'completion', 'sealedAt'), 'Parent receipt material')
    closed(specification, ('schema', 'id', 'caseId', 'inputs', 'analyzer', 'parameters', 'parametersSha256', 'resources', 'createdAt'), 'Parent specification material')
    require(receipt['schema'] == 'forensic-receipt/v1' and specification['schema'] == 'forensic-experiment/v1'
            and receipt['id'] == parent['receiptId'] and specification['id'] == parent['specId']
            and receipt['experimentId'] == parent['specId'] and receipt['specSha256'] == parent['specSha256']
            and receipt['caseId'] == specification['caseId'] and receipt['completion'] == 'complete',
            'Parent receipt, case and specification identities disagree', 'continuity-parent-identity')
    uuid(receipt['caseId']); uuid(receipt['attemptId'])
    revision = closed(specification['analyzer'], ('id', 'version', 'implementationSha256', 'environmentSha256'), 'Parent analyzer revision')
    require(revision['id'] == 'video-inspection' and revision['version'] == '1' and receipt['analyzer'] == revision
            and receipt['environmentSha256'] == revision['environmentSha256'], 'Parent analyzer identity differs', 'continuity-parent-identity')
    sha(revision['implementationSha256']); sha(revision['environmentSha256'])
    require(specification['resources'] == {'ramBytes': 2147483648, 'scratchBytes': 268435456, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
            and specification['resources']['gpu'] is False, 'Parent resource profile differs')
    require(type(specification['inputs']) is list and len(specification['inputs']) == 1, 'Parent must consume exactly one acquired source')
    source = closed(specification['inputs'][0], ('evidenceId', 'artifact', 'role', 'ordinal'), 'Parent source input')
    source_artifact = artifact(source['artifact'], 'encoded-original', 'originals')
    require(source['evidenceId'] == parent['evidenceId'] and source['role'] == 'source' and type(source['ordinal']) is int
            and source['ordinal'] == 0 and receipt['inputs'] == [source_artifact], 'Parent source evidence was substituted', 'continuity-parent-identity')
    parent_policy = closed(specification['parameters'], ('version', 'streamIndex', 'startOrdinal', 'frameCount'), 'Parent original policy')
    require(parent_policy['version'] == 'video-inspection/v1', 'Parent method was substituted')
    integer(parent_policy['streamIndex'], 0, 31); integer(parent_policy['startOrdinal'], 0, 8190); integer(parent_policy['frameCount'], 2, 16)
    require(parent_policy['startOrdinal'] + parent_policy['frameCount'] <= 8192, 'Parent window exceeds accepted bounds')
    policy_bytes = json.dumps(parent_policy, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    require(hashlib.sha256(policy_bytes).hexdigest() == sha(specification['parametersSha256']), 'Frozen parent policy hash differs', 'continuity-parent-identity')
    report_artifact = artifact(parent['reportArtifact'], 'analysis-report')
    count = parent_policy['frameCount']
    for key in ('nativeArtifacts', 'displayArtifacts'):
        require(type(parent[key]) is list and len(parent[key]) == count, 'Bound native/display coverage differs', 'continuity-parent-coverage')
    for row in parent['nativeArtifacts']:
        artifact(row, 'native-decoded')
    for row in parent['displayArtifacts']:
        artifact(row, 'display-proxy')
    require(type(parent['supportArtifacts']) is list and len(parent['supportArtifacts']) <= 64, 'Parent support closure exceeds bound')
    for row in parent['supportArtifacts']:
        artifact(row)
    admitted = [report_artifact, *parent['nativeArtifacts'], *parent['displayArtifacts'], *parent['supportArtifacts']]
    require(1 <= report_artifact['byteLength'] <= MAX_REPORT, 'Parent report exceeds its fixed byte bound')
    require(all(row['byteLength'] > 0 for row in parent['nativeArtifacts'])
            and sum(row['byteLength'] for row in parent['nativeArtifacts']) <= MAX_NATIVE,
            'Parent native bytes exceed the fixed 128 MiB aggregate')
    require(sum(row['byteLength'] for row in admitted) <= 268435456,
            'Complete retained input closure exceeds its fixed 256 MiB bound')
    ids = [row['id'] for row in admitted]
    require(len(ids) == len(set(ids)), 'A parent artifact was reused in the input closure', 'continuity-parent-identity')
    require(type(receipt['outputs']) is list and 1 <= len(receipt['outputs']) <= 64 and len(admitted) <= 64, 'Parent output closure exceeds bound')
    outputs = receipt['outputs']
    for row in outputs:
        artifact(row)
    output_ids = [row['id'] for row in outputs]
    require(len(output_ids) == len(set(output_ids)) and len(outputs) == len(admitted)
            and {row['id']: row for row in outputs} == {row['id']: row for row in admitted},
            'Input closure differs from the exact sealed parent outputs', 'continuity-parent-identity')
    explicit = {row['id'] for row in admitted if row not in parent['supportArtifacts']}
    require(parent['supportArtifacts'] == [row for row in outputs if row['id'] not in explicit], 'Support closure order changed', 'continuity-parent-identity')
    if parent_report is not None:
        report = validate_parent_report(parent_report)
        require(report['input'] == {'evidenceId': parent['evidenceId'], 'sha256': source_artifact['sha256'], 'byteLength': source_artifact['byteLength']}
                and report['policy'] == parent_policy, 'Parent report substituted source or original selection', 'continuity-parent-identity')
        for i, (frame, preview) in enumerate(zip(report['frames'], report['previews'])):
            native, display = parent['nativeArtifacts'][i], parent['displayArtifacts'][i]
            require(native['sha256'] == frame['outputSha256'] and native['byteLength'] == frame['rawByteLength']
                    and display['sha256'] == preview['sha256'] and display['byteLength'] == preview['byteLength'],
                    'Ordered retained native/display identities differ', 'continuity-frame-identity')
        for row in report['retained'].values():
            closed(row, ('basename', 'sha256', 'byteLength'), 'Retained parent parser artifact')
            sha(row['sha256']); integer(row['byteLength'], 1, 16 * 1024 ** 2)
            require(any(item['role'] == 'analysis-report' and item['sha256'] == row['sha256'] and item['byteLength'] == row['byteLength']
                        for item in parent['supportArtifacts']), 'Parent retained observation is missing from closure', 'continuity-parent-identity')
    return receipt, specification


def build_report(metadata, parent_report_bytes, raws, method_sha, check=lambda: None):
    closed(metadata, ('schema', 'parameters'), 'Continuity child input')
    require(metadata['schema'] == INPUT_SCHEMA, 'Unknown continuity child input')
    sha(method_sha)
    check()
    parent = metadata['parameters']['parent']
    require(type(parent_report_bytes) is bytes and len(parent_report_bytes) <= MAX_REPORT
            and len(parent_report_bytes) == parent['reportArtifact']['byteLength']
            and hashlib.sha256(parent_report_bytes).hexdigest() == parent['reportArtifact']['sha256'],
            'Retained F7.2 report differs from the exact parent artifact', 'continuity-parent-identity')
    inspection = json_value(parent_report_bytes)
    receipt, specification = validate_parameters(metadata['parameters'], inspection)
    frames, layout = inspection['frames'], inspection['nativeLayout']
    require(type(raws) is list and len(raws) == len(frames), 'Selected retained frame count differs', 'continuity-parent-coverage')
    require(sum(len(raw) for raw in raws) <= MAX_NATIVE, 'Aggregate retained native bytes exceed 128 MiB', 'continuity-native-limit')
    by_hash = {}
    for frame, raw in zip(frames, raws):
        check()
        require(type(raw) is bytes and len(raw) == frame['rawByteLength'] and hashlib.sha256(raw).hexdigest() == frame['outputSha256'],
                'Retained native frame bytes differ from frozen identity', 'continuity-native-identity')
        previous = by_hash.get(frame['outputSha256'])
        if previous is not None:
            require(full_native_equal(previous, raw, check), 'Equal SHA-256 identities have unequal native bytes', 'continuity-native-identity')
        else:
            by_hash[frame['outputSha256']] = raw
    applicable = layout['bitDepth'] == 8
    pairs = []
    if applicable:
        for i, (left, right) in enumerate(zip(raws, raws[1:])):
            check()
            measured = pair_measurements(left, right, layout['nativePixelFormat'], layout['width'], layout['height'], check)
            require(measured['sameNativeBytes'] == inspection['adjacentIntervals'][i]['sameNativeBytes'],
                    'Parent native equality changed', 'continuity-native-identity')
            pairs.append({'fromOrdinal': frames[i]['outputOrdinal'], 'toOrdinal': frames[i + 1]['outputOrdinal'],
                          'fromNativeSha256': frames[i]['outputSha256'], 'toNativeSha256': frames[i + 1]['outputSha256'],
                          **measured})
    result = {
        'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': method_sha,
        'applicability': 'APPLICABLE' if applicable else 'NOT_APPLICABLE',
        'reason': None if applicable else 'Native component bit depth ' + str(layout['bitDepth']) + ' is outside the 8-bit domain.',
        'parent': {'caseId': receipt['caseId'], 'receiptId': parent['receiptId'], 'receiptSha256': parent['receiptSha256'],
                   'specId': parent['specId'], 'specSha256': parent['specSha256'], 'evidenceId': parent['evidenceId'],
                   'sourceArtifact': copy.deepcopy(specification['inputs'][0]['artifact']), 'reportArtifact': copy.deepcopy(parent['reportArtifact'])},
        'inspection': copy.deepcopy(inspection),
        'pairCoverage': {'selectedFrameCount': len(frames), 'adjacentPairCount': len(frames) - 1,
                         'measuredPairCount': len(pairs), 'outsideInterval': 'uninspected', 'bridging': 'none'},
        'pairs': pairs, 'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS),
    }
    check()
    encoded_report(result)
    return result


def main():
    try:
        require(5 <= len(sys.argv) <= 19, 'Expected config, exact F7.2 report and 2–16 ordered native frame files')
        deadline = time.monotonic() + 120
        def check():
            require(time.monotonic() <= deadline, 'Continuity child exceeded wall budget', 'continuity-timeout')
        metadata = json_value(read_unchanged(sys.argv[1], MAX_PARAMETERS + 128, check))
        closed(metadata, ('schema', 'parameters'), 'Continuity child input')
        require(metadata['schema'] == INPUT_SCHEMA, 'Unknown continuity child input')
        validate_parameters(metadata['parameters'])
        parent = metadata['parameters']['parent']
        count = len(parent['nativeArtifacts'])
        require(len(sys.argv) == count + 3, 'Wrong exact retained native input count', 'continuity-parent-coverage')
        parent_report_bytes = read_unchanged(sys.argv[2], MAX_REPORT, check)
        raws, total = [], 0
        for path, expected in zip(sys.argv[3:], parent['nativeArtifacts']):
            maximum = integer(expected['byteLength'], 1, MAX_NATIVE)
            total += maximum
            require(total <= MAX_NATIVE, 'Aggregate declared native input exceeds 128 MiB', 'continuity-native-limit')
            raws.append(read_unchanged(path, maximum, check))
        report = build_report(metadata, parent_report_bytes, raws, source_record()['sha256'], check)
        check()
        sys.stdout.buffer.write(encoded_report(report))
    except (ContinuityError, OSError, ValueError, KeyError, TypeError, ZeroDivisionError) as error:
        print(json.dumps({'code': getattr(error, 'code', 'continuity-child-failed'), 'message': str(error)[:1000]}, sort_keys=True), file=sys.stderr)
        raise SystemExit(2)


if __name__ == '__main__':
    main()
