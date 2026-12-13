"""Closed parameters for scene-geometry-incremental/v1. Stdlib only: the service imports it.

F4 (scene-geometry, reference-geometry-policy/v1) is a separate method; nothing here changes it.
Source frames are resolved by Cockpit from sealed receipts and appended after the public policy.
"""
import math
from protocol import Refusal, closed, integer, SHA, UUID, INCREMENTAL_THREADS

METHOD = 'scene-geometry-incremental/v1'
POLICY_VERSION = 'incremental-geometry-policy/v1'
SCHEMA = 'forensic-geometry-incremental/v1'
THRESHOLDS = 'colmap-3.13-default/v1'
INTRINSICS_MODES = ('assumed', 'metadata-prior', 'estimated', 'analyst-calibration')
MAX_FRAMES = 64
# The registered input bound of this stage (protocol.request): the largest closure Cockpit builds for one run. Each
# frame is at most two scoped inputs (its display PNG and its normalization record), each source receipt adds at most
# one frame-selection report (Cockpit takes at most MAX_FRAMES receipts), and an analyst calibration is one more.
# 64 normalized photographs are 128 inputs. Cockpit pins this value (INCREMENTAL_MAX_INPUTS) and refuses above it.
MAX_INPUTS = 2 * MAX_FRAMES + MAX_FRAMES + 1
# 1024 is the compatibility default shared with F4; 2048 per axis is a declared option, not a claimed improvement.
DEFAULT_IMAGE_SIZE = 1024
MAX_IMAGE_SIZE = 2048
SOURCE_KINDS = ('frame-selection', 'photo-normalization')
FRAME_KEYS = ['id', 'sourceKind', 'sourceIdentity', 'recordSha256', 'masks', 'inputOrder']
# The same exact source identity F4 frames carry (geometry_child.SOURCE_KEYS), so the viewer reads either method.
SOURCE_KEYS = ['id', 'sourceEvidenceId', 'receiptId', 'streamIndex', 'decodedOrdinal', 'pts', 'timeBaseNumerator', 'timeBaseDenominator',
               'nativeSha256', 'displaySha256', 'nativeArtifactId', 'displayArtifactId', 'width', 'height', 'bitDepth', 'nativePixelFormat',
               'decoderBuild', 'conversionPath', 'displayConversion', 'statistics', 'inputOrder']
# The default intrinsics mode is COLMAP's own default: a focal length of focalLengthFactor (1.2) times the larger image
# side with no prior flag, refined by bundle adjustment (ImageReaderOptions.default_focal_length_factor = 1.2,
# IncrementalPipelineOptions.ba_refine_focal_length = true). 'assumed' keeps that focal length frozen and stays available.
DEFAULT_POLICY = {
    'version': POLICY_VERSION, 'cameraModel': 'PINHOLE', 'intrinsicsMode': 'estimated', 'calibrationEvidenceId': None,
    'focalLengthFactor': 1.2, 'maxFeatures': 2048, 'maxImageSize': DEFAULT_IMAGE_SIZE, 'maxFrames': MAX_FRAMES,
    'matchRatio': 0.8, 'ransacMaxError': 4, 'randomSeed': 7, 'threads': INCREMENTAL_THREADS, 'thresholds': THRESHOLDS,
    'guardMinSharedPoints': 30, 'guardMaxViewAngleDegrees': 60,
}


def number(value, low, high):
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high or value == 0 and math.copysign(1, value) < 0:
        raise Refusal('geometry-parameter', 'Numeric policy outside bounds')


def frame_id(value):
    parts = value.split(':') if isinstance(value, str) else []
    if len(parts) != 2 or not UUID.fullmatch(parts[0]) or not parts[1].isdigit() or not 0 <= int(parts[1]) <= 255 or str(int(parts[1])) != parts[1]:
        raise Refusal('geometry-parameter', 'Invalid frame identity')


def validate_policy(p):
    closed(p, list(DEFAULT_POLICY), 'Incremental geometry policy')
    if p['version'] != POLICY_VERSION or p['cameraModel'] != 'PINHOLE' or p['intrinsicsMode'] not in INTRINSICS_MODES or p['thresholds'] != THRESHOLDS:
        raise Refusal('geometry-policy', 'Unsupported incremental geometry policy')
    if (p['intrinsicsMode'] == 'analyst-calibration') != (p['calibrationEvidenceId'] is not None):
        raise Refusal('geometry-calibration', 'Provided calibration requires its acquired calibration evidence identity')
    if p['calibrationEvidenceId'] is not None and (not isinstance(p['calibrationEvidenceId'], str) or not UUID.fullmatch(p['calibrationEvidenceId'])):
        raise Refusal('geometry-calibration', 'Invalid calibration evidence')
    number(p['focalLengthFactor'], .25, 5); integer(p['maxFeatures'], 128, 4096); integer(p['maxImageSize'], 256, MAX_IMAGE_SIZE)
    integer(p['maxFrames'], 2, MAX_FRAMES); number(p['matchRatio'], .5, .95); number(p['ransacMaxError'], .25, 8)
    integer(p['randomSeed'], 0, 2147483647); integer(p['threads'], 1, INCREMENTAL_THREADS)
    integer(p['guardMinSharedPoints'], 5, 1000); number(p['guardMaxViewAngleDegrees'], 5, 180)
    return p


def parameters(value):
    keys = ['policy', 'frames'] + (['calibrationSha256'] if isinstance(value, dict) and 'calibrationSha256' in value else [])
    closed(value, keys, 'Incremental geometry parameters')
    policy = validate_policy(value['policy'])
    if (policy['intrinsicsMode'] == 'analyst-calibration') != ('calibrationSha256' in value):
        raise Refusal('geometry-calibration', 'Calibration identity is incomplete')
    if 'calibrationSha256' in value and (not isinstance(value['calibrationSha256'], str) or not SHA.fullmatch(value['calibrationSha256'])):
        raise Refusal('geometry-source', 'Invalid upstream digest')
    frames = value['frames']
    if not isinstance(frames, list) or not 1 <= len(frames) <= MAX_FRAMES:
        raise Refusal('geometry-frames', 'One to %d source frames are required' % MAX_FRAMES)
    ids = []
    for index, f in enumerate(frames):
        closed(f, FRAME_KEYS, 'Incremental source frame')
        frame_id(f['id']); ids.append(f['id'])
        if f['sourceKind'] not in SOURCE_KINDS: raise Refusal('geometry-frame', 'Unknown source kind')
        s = f['sourceIdentity']
        closed(s, SOURCE_KEYS, 'Incremental source identity')
        if s['id'] != f['id'] or s['inputOrder'] != index or f['inputOrder'] != index: raise Refusal('geometry-frame', 'Frames must be listed in input order under their own identity')
        for key in ('sourceEvidenceId', 'receiptId', 'displayArtifactId', 'nativeArtifactId'):
            if not isinstance(s[key], str) or not UUID.fullmatch(s[key]): raise Refusal('geometry-frame', 'Invalid source UUID')
        for key in ('displaySha256', 'nativeSha256', 'decoderBuild'):
            if not isinstance(s[key], str) or not SHA.fullmatch(s[key]): raise Refusal('geometry-frame', 'Invalid frame digest')
        if f['recordSha256'] is not None and (not isinstance(f['recordSha256'], str) or not SHA.fullmatch(f['recordSha256'])):
            raise Refusal('geometry-frame', 'Invalid normalization record digest')
        if f['sourceKind'] == 'photo-normalization' and f['recordSha256'] is None:
            raise Refusal('geometry-frame', 'A normalized photograph carries its normalization record')
        if policy['intrinsicsMode'] == 'metadata-prior' and f['recordSha256'] is None:
            raise Refusal('geometry-intrinsics', 'The metadata-prior mode needs every frame to come from a photo normalization record')
        integer(s['width'], 1, 16777216); integer(s['height'], 1, 16777216); integer(s['streamIndex'], 0, 31); integer(s['decodedOrdinal'], 0, 255); integer(s['bitDepth'], 8, 16)
        if not isinstance(s['conversionPath'], list) or not all(isinstance(x, str) for x in s['conversionPath']) or not isinstance(s['displayConversion'], list) or not isinstance(s['statistics'], dict) or not isinstance(s['nativePixelFormat'], str):
            raise Refusal('geometry-frame', 'Frame provenance incomplete')
        if not isinstance(f['masks'], list) or len(f['masks']) > 64: raise Refusal('geometry-mask', 'Too many masks')
        for m in f['masks']:
            closed(m, ['frameId', 'x', 'y', 'width', 'height', 'reason'], 'Analyst mask')
            if m['frameId'] != f['id']: raise Refusal('geometry-mask', 'Mask names another frame')
            for key in ('x', 'y'): number(m[key], 0, 1)
            for key in ('width', 'height'): number(m[key], .0001, 1)
            if m['x'] + m['width'] > 1 or m['y'] + m['height'] > 1 or not isinstance(m['reason'], str) or not m['reason'].strip() or len(m['reason']) > 300:
                raise Refusal('geometry-mask', 'Mask has invalid bounds or no reason')
    if len(set(ids)) != len(ids): raise Refusal('geometry-frame', 'Frame IDs must be distinct')
    return value
