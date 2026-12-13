"""photo-normalization/v1: one acquired still photograph to a bounded, upright PNG derivative.

F3 lane, CPU only, service interpreter (standard library). The original is read, never written:
the pinned exiftool reads its declared orientation and focal metadata, the pinned FFmpeg decodes
it with -noautorotate, applies the declared EXIF orientation as an exact pixel permutation, and
resamples with the declared area kernel until the long side is within the declared bound. The
owned PNG reader below decodes the PNG it wrote back to rgb24 planes, so the planes that frame
selection measures and the PNG that geometry extracts features from are the same pixels.

Every operation is recorded in order with its parameters, the source and output dimensions,
the exact scale factors and every hash (normalization.json, forensic-photo-normalization/v1).
Declared focal metadata becomes a rescaled DECLARED-METADATA PRIOR, never a calibration; absent
metadata is recorded as unknown and no value is invented. HEIC/HEIF is refused: the pinned FFmpeg
6.1.1 cannot assemble HEIF grid images, so its decode would not be the photograph.
"""
import hashlib
import math
import struct
import zlib
from fractions import Fraction

from protocol import Refusal, closed, integer

METHOD = 'photo-normalization/v1'
SCHEMA = 'forensic-photo-normalization/v1'
POLICY_VERSION = 'photo-normalization-policy/v1'
DEFAULT_POLICY = {'version': POLICY_VERSION, 'maxLongSide': 1024, 'kernel': 'area', 'applyOrientation': True}
# 48 Mi pixels: an 8192 x 6144 still. FFmpeg receives the same bound as -max_pixels.
MAX_PIXELS = 50331648
MAX_INPUT_BYTES = 128 * 1024 ** 2
# Declared bound range: 1024 is the compatibility default (F4 frame selection refuses larger frames);
# up to 2048 per axis is a declared option for scene-geometry-incremental. Neither is claimed better.
MAX_LONG_SIDE = 2048
NAMES = {'png': 'normalized.png', 'planes': 'normalized-rgb24.raw', 'record': 'normalization.json'}
PRIOR_LABEL = 'declared metadata prior, not a calibration'
FULL_FRAME_DIAGONAL_MM = math.hypot(36, 24)
# EXIF/TIFF Orientation 1-8 -> the exact FFmpeg pixel permutation that displays the stored raster upright.
ORIENTATIONS = {
    1: ((), 'stored raster is upright'),
    2: (('hflip',), 'mirror horizontally'),
    3: (('hflip', 'vflip'), 'rotate 180 degrees'),
    4: (('vflip',), 'mirror vertically'),
    5: (('transpose=0',), 'transpose across the main diagonal (mirror horizontally, then rotate 270 degrees clockwise)'),
    6: (('transpose=1',), 'rotate 90 degrees clockwise'),
    7: (('transpose=3',), 'transverse across the anti-diagonal (mirror horizontally, then rotate 90 degrees clockwise)'),
    8: (('transpose=2',), 'rotate 90 degrees counter-clockwise'),
}
HEIF_BRANDS = {b'heic', b'heix', b'heim', b'heis', b'hevc', b'hevx', b'hevm', b'hevs', b'mif1', b'msf1', b'avif', b'avis'}
LIMITATIONS = [
    'The derivative is a resampled, reoriented rendering of the original; it is not a native decode and not evidence of the original pixels.',
    'Orientation is applied only from the declared EXIF IFD0 Orientation; a missing or wrong declaration is not detected from image content.',
    'The area kernel averages source pixels; fine detail, noise and compression structure are not preserved at reduced size.',
    'Alpha, colour profiles and HDR gain maps are not carried into the rgb24 derivative.',
    'A focal prior from FocalLengthIn35mmFormat is a declared metadata claim, not a calibration; digital zoom, crop, stabilisation crop and lens distortion can make it wrong.',
]


class NormalizationError(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def validate_policy(value):
    closed(value, ['version', 'maxLongSide', 'kernel', 'applyOrientation'], 'Photo normalization policy')
    if value['version'] != POLICY_VERSION:
        raise Refusal('invalid-request', 'Unknown photo normalization policy version')
    integer(value['maxLongSide'], 32, MAX_LONG_SIDE)
    if value['kernel'] != 'area':
        raise Refusal('invalid-request', 'Only the declared area resampling kernel is supported')
    if value['applyOrientation'] is not True:
        raise Refusal('invalid-request', 'EXIF orientation is always applied and recorded')
    return value


def source_format(head):
    """The container from the first bytes; never the filename or declared type."""
    if head[:3] == b'\xff\xd8\xff':
        return 'jpeg'
    if head[:8] == b'\x89PNG\r\n\x1a\n':
        return 'png'
    if head[4:8] == b'ftyp' and (head[8:12] in HEIF_BRANDS or any(head[i:i + 4] in HEIF_BRANDS for i in range(16, min(len(head), 64), 4))):
        raise NormalizationError('photo-format-heic', 'HEIC/HEIF photographs are not decoded: the pinned FFmpeg 6.1.1 cannot assemble HEIF grid images, so its output would not be the photograph. '
                                 'Capture or export the photograph as JPEG (on iPhone: Settings > Camera > Formats > Most Compatible) and acquire that file.')
    raise NormalizationError('photo-format', 'Photo normalization accepts JPEG or PNG stills only; this source is neither. Acquire the photograph as JPEG.')


def declared_metadata(raw):
    """Orientation and focal declarations from exiftool -json -G1 -n output; raw values are kept as text-safe JSON."""
    if not isinstance(raw, list) or len(raw) != 1 or not isinstance(raw[0], dict):
        raise NormalizationError('photo-metadata', 'exiftool did not return exactly one metadata record')
    item = raw[0]

    def pick(key):
        value = item.get(key)
        return value if isinstance(value, (int, float, str)) and not isinstance(value, bool) else None
    orientation = pick('IFD0:Orientation')
    others = sorted(k for k in item if k.endswith(':Orientation') and k != 'IFD0:Orientation')
    if orientation is not None and (type(orientation) is not int or orientation not in ORIENTATIONS):
        raise NormalizationError('photo-orientation', 'Declared EXIF orientation is outside 1-8; nothing was guessed')
    focal35 = pick('ExifIFD:FocalLengthIn35mmFormat')
    if focal35 is not None and (type(focal35) not in (int, float) or not math.isfinite(focal35) or focal35 < 0):
        focal35 = None
    focal_mm = pick('ExifIFD:FocalLength')
    return {
        'orientation': {'key': 'IFD0:Orientation', 'value': orientation,
                        'status': 'observed' if orientation is not None else 'unknown',
                        'otherDeclarations': [{'key': k, 'value': item.get(k) if isinstance(item.get(k), (int, str)) else str(item.get(k))} for k in others],
                        'otherDeclarationsApplied': False},
        'focalLengthIn35mmFormat': {'key': 'ExifIFD:FocalLengthIn35mmFormat', 'value': focal35,
                                    'status': 'observed' if focal35 else 'unknown'},
        'focalLengthMm': {'key': 'ExifIFD:FocalLength', 'value': focal_mm if type(focal_mm) in (int, float) else None,
                          'status': 'observed' if type(focal_mm) in (int, float) else 'unknown'},
        'make': pick('IFD0:Make'), 'model': pick('IFD0:Model'),
    }


def oriented_size(width, height, orientation):
    return (height, width) if orientation in (5, 6, 7, 8) else (width, height)


def output_size(width, height, bound):
    """Long side to at most `bound`; the short side rounds half up. Never a crop."""
    long_side, short_side = max(width, height), min(width, height)
    if long_side <= bound:
        return width, height
    scaled_short = max(1, (2 * short_side * bound + long_side) // (2 * long_side))
    return (bound, scaled_short) if width >= height else (scaled_short, bound)


def exact(value):
    return {'numerator': value.numerator, 'denominator': value.denominator, 'value': float(value)}



# Camera-axis change from the stored raster's camera to the upright derivative's camera, per EXIF orientation.
# Pixel maps (continuous coordinates, stored W x H): 2 x'=W-x; 3 x'=W-x,y'=H-y; 4 y'=H-y; 5 x'=y,y'=x;
# 6 x'=H-y,y'=x; 7 x'=H-y,y'=W-x; 8 x'=y,y'=W-x. X_derivative = M @ X_stored. Orientations 2, 4, 5 and 7 are
# mirror images (det -1): a pose solved on such a derivative is a mirrored camera of the stored raster.
CAMERA_AXES = {
    1: ((1, 0, 0), (0, 1, 0), (0, 0, 1)), 2: ((-1, 0, 0), (0, 1, 0), (0, 0, 1)), 3: ((-1, 0, 0), (0, -1, 0), (0, 0, 1)),
    4: ((1, 0, 0), (0, -1, 0), (0, 0, 1)), 5: ((0, 1, 0), (1, 0, 0), (0, 0, 1)), 6: ((0, -1, 0), (1, 0, 0), (0, 0, 1)),
    7: ((0, -1, 0), (-1, 0, 0), (0, 0, 1)), 8: ((0, 1, 0), (-1, 0, 0), (0, 0, 1)),
}


def orient_intrinsics(params, width, height, orientation):
    """PINHOLE [fx, fy, cx, cy] of the stored W x H raster -> the same camera after the EXIF pixel permutation.
    90 and 270 degree cases (and the two diagonal mirrors) swap the focal axes and move the principal point."""
    fx, fy, cx, cy = params
    return {1: [fx, fy, cx, cy], 2: [fx, fy, width - cx, cy], 3: [fx, fy, width - cx, height - cy], 4: [fx, fy, cx, height - cy],
            5: [fy, fx, cy, cx], 6: [fy, fx, height - cy, cx], 7: [fy, fx, height - cy, width - cx], 8: [fy, fx, cy, width - cx]}[orientation or 1]


def scale_intrinsics(params, sx, sy):
    fx, fy, cx, cy = params
    return [fx * sx, fy * sy, cx * sx, cy * sy]


def focal_prior(metadata, source_size, out_size, oriented, orientation=None):
    """A declared-metadata prior from the 35 mm equivalent focal length, built in the stored raster's frame,
    then oriented with the pixels and rescaled with them. Absent metadata is unknown, never a value."""
    focal35 = metadata['focalLengthIn35mmFormat']['value']
    width, height = source_size
    ow, oh = out_size
    if not focal35:
        return {'status': 'unknown', 'label': PRIOR_LABEL,
                'reason': 'ExifIFD:FocalLengthIn35mmFormat is absent or zero; no focal length in pixels can be derived without a sensor size, and none is invented.',
                'model': None, 'params': None, 'formula': None, 'inputs': {'focalLengthIn35mmFormat': focal35, 'focalLengthMm': metadata['focalLengthMm']['value']}}
    stored_focal = focal35 * math.hypot(width, height) / FULL_FRAME_DIAGONAL_MM
    stored = [stored_focal, stored_focal, width / 2, height / 2]
    turned = orient_intrinsics(stored, width, height, orientation)
    sx, sy = Fraction(ow, oriented[0]), Fraction(oh, oriented[1])
    return {'status': 'declared-metadata-prior', 'label': PRIOR_LABEL, 'model': 'PINHOLE',
            'params': scale_intrinsics(turned, float(sx), float(sy)),
            'storedRasterParams': stored, 'orientedParams': turned,
            'formula': 'f_stored_px = FocalLengthIn35mmFormat * hypot(W_stored, H_stored) / hypot(36 mm, 24 mm); stored [f, f, W/2, H/2] '
                       'is permuted with the EXIF orientation (90/270 degrees swap fx/fy and move cx/cy), then fx, cx scale by W_out/W_oriented and fy, cy by H_out/H_oriented',
            'inputs': {'focalLengthIn35mmFormat': focal35, 'storedWidth': width, 'storedHeight': height, 'orientation': orientation,
                       'orientedWidth': oriented[0], 'orientedHeight': oriented[1], 'outputWidth': ow, 'outputHeight': oh,
                       'fullFrameDiagonalMm': FULL_FRAME_DIAGONAL_MM, 'focalLengthMm': metadata['focalLengthMm']['value']},
            'assumptions': ['The 35 mm equivalent focal length matches the diagonal angle of view of the full stored image (CIPA DC-008 definition).',
                            'The stored image is the full imaged frame: no undeclared digital zoom, crop or stabilisation crop.',
                            'Square pixels, principal point at the image centre and no lens distortion (PINHOLE).'],
            'uncertainty': 'Unknown; manufacturers round the declared value and it can describe a different crop than the stored pixels.'}



def read_png_rgb24(data, width, height):
    """Owned, standard-library PNG reader for the exact 8-bit RGB, non-interlaced files FFmpeg writes here.
    Returns the rgb24 planes. Any other layout is refused rather than approximated."""
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise NormalizationError('photo-png', 'Derivative is not a PNG')
    at, header, idat, ended = 8, None, [], False
    while at + 8 <= len(data):
        length, kind = struct.unpack('>I4s', data[at:at + 8])
        body = data[at + 8:at + 8 + length]
        if len(body) != length or zlib.crc32(kind + body) != struct.unpack('>I', data[at + 8 + length:at + 12 + length])[0]:
            raise NormalizationError('photo-png', 'Derivative PNG chunk is truncated or fails its CRC')
        if kind == b'IHDR':
            header = struct.unpack('>IIBBBBB', body)
        elif kind == b'IDAT':
            idat.append(body)
        elif kind == b'IEND':
            ended = True
            break
        at += 12 + length
    if not ended or header != (width, height, 8, 2, 0, 0, 0):
        raise NormalizationError('photo-png', 'Derivative PNG is not the expected 8-bit RGB non-interlaced raster')
    raw = zlib.decompress(b''.join(idat))
    stride = width * 3
    if len(raw) != height * (stride + 1):
        raise NormalizationError('photo-png', 'Derivative PNG scanlines differ from its header')
    out = bytearray(height * stride)
    previous = bytearray(stride)
    for y in range(height):
        kind = raw[y * (stride + 1)]
        line = bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        if kind == 1:
            for i in range(3, stride): line[i] = (line[i] + line[i - 3]) & 255
        elif kind == 2:
            for i in range(stride): line[i] = (line[i] + previous[i]) & 255
        elif kind == 3:
            for i in range(stride): line[i] = (line[i] + ((line[i - 3] if i >= 3 else 0) + previous[i]) // 2) & 255
        elif kind == 4:
            for i in range(stride):
                a = line[i - 3] if i >= 3 else 0; b = previous[i]; c = previous[i - 3] if i >= 3 else 0
                p = a + b - c; pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        elif kind != 0:
            raise NormalizationError('photo-png', 'Unknown PNG scanline filter')
        out[y * stride:(y + 1) * stride] = line
        previous = line
    return bytes(out)


def ffmpeg_arguments(path, output, orientation, out_size, max_pixels=MAX_PIXELS):
    permutation = ORIENTATIONS[orientation or 1][0]
    chain = [*permutation, 'scale=%d:%d:flags=area+accurate_rnd+full_chroma_int' % out_size, 'format=rgb24']
    return ['-nostdin', '-hide_banner', '-y', '-v', 'error', '-max_alloc', '268435456', '-max_pixels', str(max_pixels),
            '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1', '-noautorotate', '-protocol_whitelist', 'file,pipe',
            '-i', str(path), '-map', '0:0', '-an', '-sn', '-dn', '-frames:v', '1', '-vf', ','.join(chain),
            '-c:v', 'png', '-pred', 'none', '-pix_fmt', 'rgb24', '-threads:v', '1', '-f', 'image2', '-update', '1', str(output)], chain


def probe_arguments(path, max_pixels=MAX_PIXELS):
    return ['-v', 'error', '-threads', '1', '-max_alloc', '268435456', '-max_pixels', str(max_pixels), '-protocol_whitelist', 'file,pipe',
            '-show_format', '-show_streams', '-of', 'json', str(path)]


def sha(data): return hashlib.sha256(data).hexdigest()


def source_digest(path):
    """SHA-256 of the scoped original, read only. Called before decode and after every output exists."""
    digest, total = hashlib.sha256(), 0
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1 << 20), b''):
            total += len(block)
            if total > MAX_INPUT_BYTES: raise Refusal('photo-input-limit', 'The original exceeds the photo normalization byte bound')
            digest.update(block)
    return digest.hexdigest()


def normalize(runner, path, load_json, stats, finding):
    """The analyzer body. `runner` is the existing bounded Runner (tests may pass a direct one)."""
    params = runner.request['parameters']
    validate_policy(params)
    source = {key: runner.request['inputs'][0][key] for key in ('evidenceId', 'sha256', 'byteLength')}
    with open(path, 'rb') as stream:
        head = stream.read(64)
    try:
        container = source_format(head)
    except NormalizationError as error:
        raise Refusal(error.code, str(error))
    before = source_digest(path)
    if before != source['sha256']:
        raise Refusal('photo-source-identity', 'The scoped original differs from its acquired SHA-256; nothing was decoded')
    out, _, _ = runner.run('ffprobe', probe_arguments(path), path)
    probe = load_json(out)
    streams = [s for s in probe.get('streams', []) if s.get('index') == 0 and s.get('codec_type') == 'video']
    if len(streams) != 1:
        raise Refusal('photo-stream', 'The still has no decodable image stream 0')
    stream = streams[0]
    width, height = stream.get('width'), stream.get('height')
    if type(width) is not int or type(height) is not int or width < 1 or height < 1 or width * height > MAX_PIXELS:
        raise Refusal('photo-pixel-limit', 'Stored dimensions are absent or exceed %d pixels' % MAX_PIXELS)
    out, _, _ = runner.run('exiftool', ['-config', '', '-json', '-G1', '-n', '-a', str(path)], path)
    try:
        metadata = declared_metadata(load_json(out))
    except NormalizationError as error:
        raise Refusal(error.code, str(error))
    orientation = metadata['orientation']['value']
    applied = orientation or 1
    oriented = oriented_size(width, height, applied)
    out_size = output_size(*oriented, params['maxLongSide'])
    args, chain = ffmpeg_arguments(path, runner.directory / NAMES['png'], orientation, out_size)
    _, _, files = runner.run('ffmpeg', args, path, [NAMES['png']], max_file_bytes=out_size[0] * out_size[1] * 4 + 1048576)
    png = files[0].read_bytes()
    runner.output_roles[NAMES['png']] = 'display-proxy'
    try:
        planes = read_png_rgb24(png, *out_size)
    except NormalizationError as error:
        raise Refusal(error.code, str(error))
    plane_path = runner.allocate(NAMES['planes'])
    plane_path.write_bytes(planes)
    runner.output_roles[NAMES['planes']] = 'other'
    runner.check_budget()
    after = source_digest(path)
    if before != after:
        raise Refusal('photo-source-changed', 'The original changed while it was normalized; nothing is adopted')
    sx, sy = Fraction(out_size[0], oriented[0]), Fraction(out_size[1], oriented[1])
    resampled = out_size != oriented
    ffmpeg = runner.inventory.tools['ffmpeg']; exiftool = runner.inventory.tools['exiftool']
    operations = [
        {'index': 0, 'operation': 'decode', 'tool': 'ffmpeg', 'parameters': {'autorotate': False, 'streamIndex': 0, 'codec': stream.get('codec_name'), 'pixelFormat': stream.get('pix_fmt'), 'maxPixels': MAX_PIXELS},
         'input': {'width': width, 'height': height}, 'output': {'width': width, 'height': height}},
        {'index': 1, 'operation': 'exif-orientation', 'tool': 'ffmpeg', 'parameters': {'declaredOrientation': orientation, 'appliedOrientation': applied, 'filters': list(ORIENTATIONS[applied][0]),
         'meaning': ORIENTATIONS[applied][1], 'cameraAxesDerivativeFromStored': [list(row) for row in CAMERA_AXES[applied]], 'mirrored': applied in (2, 4, 5, 7), 'basis': 'IFD0:Orientation' if orientation is not None else 'no orientation declared; the stored raster order is kept (an assumption, not an observation)'},
         'input': {'width': width, 'height': height}, 'output': {'width': oriented[0], 'height': oriented[1]}},
        {'index': 2, 'operation': 'resample', 'tool': 'ffmpeg', 'parameters': {'kernel': params['kernel'], 'swscaleFlags': 'area+accurate_rnd+full_chroma_int', 'maxLongSide': params['maxLongSide'],
         'applied': resampled, 'rounding': 'short side rounds half up from long side scaled exactly to the bound', 'crop': None},
         'input': {'width': oriented[0], 'height': oriented[1]}, 'output': {'width': out_size[0], 'height': out_size[1]}, 'scale': {'x': exact(sx), 'y': exact(sy)}},
        {'index': 3, 'operation': 'pixel-format', 'tool': 'ffmpeg', 'parameters': {'from': stream.get('pix_fmt'), 'to': 'rgb24', 'alphaDiscarded': any(x in str(stream.get('pix_fmt', '')) for x in ('rgba', 'bgra', 'argb', 'abgr', 'ya8', 'ya16', 'yuva', 'gbrap'))},
         'input': {'width': out_size[0], 'height': out_size[1]}, 'output': {'width': out_size[0], 'height': out_size[1]}},
        {'index': 4, 'operation': 'encode', 'tool': 'ffmpeg', 'parameters': {'codec': 'png', 'prediction': 'none', 'pixelFormat': 'rgb24', 'filterChain': ','.join(chain)},
         'input': {'width': out_size[0], 'height': out_size[1]}, 'output': {'basename': NAMES['png'], 'sha256': sha(png), 'byteLength': len(png)}},
        {'index': 5, 'operation': 'png-decode', 'tool': 'owned-stdlib-png-reader/v1', 'parameters': {'layout': '8-bit RGB, non-interlaced', 'verification': 'zlib CRC and scanline count'},
         'input': {'basename': NAMES['png'], 'sha256': sha(png)}, 'output': {'basename': NAMES['planes'], 'sha256': sha(planes), 'byteLength': len(planes), 'pixelFormat': 'rgb24'}},
    ]
    conversion = ['derived: %s, not a native decode' % METHOD, 'FFmpeg decode -noautorotate of the acquired original %s' % source['sha256'],
                  'EXIF orientation %s applied: %s' % (orientation if orientation is not None else 'absent', ORIENTATIONS[applied][1]),
                  ('area resample %dx%d -> %dx%d (scale x %s, y %s)' % (*oriented, *out_size, sx, sy)) if resampled else 'no resample: long side within %d' % params['maxLongSide'],
                  'swscale conversion to rgb24', 'PNG encode (prediction none)', 'owned PNG decode to rgb24 planes']
    summary = stats(planes, 'rgb24', *out_size, runner.check_budget)
    prior = focal_prior(metadata, (width, height), out_size, oriented, applied)
    frame = {'sourceEvidenceId': source['evidenceId'], 'streamIndex': 0, 'decodedOrdinal': 0, 'pts': '0', 'timeBaseNumerator': '1', 'timeBaseDenominator': '1',
             'nativePixelFormat': 'rgb24', 'bitDepth': 8, 'width': out_size[0], 'height': out_size[1], 'basename': NAMES['planes'], 'outputSha256': sha(planes),
             'decoderBuild': ffmpeg['executable']['sha256'], 'conversionPath': conversion, 'statistics': summary,
             'displayProxy': {'basename': NAMES['png'], 'sha256': sha(png), 'conversion': ['the normalized PNG derivative itself; its pixels equal the rgb24 planes'], 'analysisSource': True},
             'clock': 'none: a photograph has no presentation timestamp; pts 0/1 is a placeholder that photo chronology modes discard'}
    record = {'schema': SCHEMA, 'method': METHOD, 'policy': dict(params),
              'source': {**source, 'container': container, 'codec': stream.get('codec_name'), 'pixelFormat': stream.get('pix_fmt'), 'storedWidth': width, 'storedHeight': height,
                         'unchangedCheck': {'sha256BeforeDecode': before, 'sha256AfterOutputs': after, 'equalToAcquired': before == after == source['sha256']}, 'role': 'encoded-original; never modified or replaced as evidence'},
              'metadata': {**metadata, 'reader': {'tool': 'exiftool', 'executableSha256': exiftool['executable']['sha256'],
                                                  'scriptSha256': exiftool.get('script', {}).get('sha256'), 'version': str(exiftool.get('versionOutput', '')).strip()[:64]}},
              'decoder': {'tool': 'ffmpeg', 'executableSha256': ffmpeg['executable']['sha256'], 'version': str(ffmpeg.get('versionOutput', '')).splitlines()[0][:200] if ffmpeg.get('versionOutput') else None},
              'operations': operations,
              'dimensions': {'source': {'width': width, 'height': height}, 'oriented': {'width': oriented[0], 'height': oriented[1]}, 'output': {'width': out_size[0], 'height': out_size[1]}},
              'scale': {'x': exact(sx), 'y': exact(sy)},
              'outputs': {'png': {'basename': NAMES['png'], 'sha256': sha(png), 'byteLength': len(png), 'role': 'display-proxy'},
                          'planes': {'basename': NAMES['planes'], 'sha256': sha(planes), 'byteLength': len(planes), 'role': 'other', 'pixelFormat': 'rgb24'}},
              'frame': frame, 'intrinsicsPrior': prior,
              'claims': {'observed': ['source bytes and hash', 'stored dimensions', 'declared EXIF fields as read by exiftool', 'output bytes and hashes'],
                         'estimated': [], 'unknown': [k for k, v in (('orientation', metadata['orientation']), ('focalLengthIn35mmFormat', metadata['focalLengthIn35mmFormat'])) if v['status'] == 'unknown'],
                         'hypothetical': ['intrinsicsPrior'] if prior['status'] == 'declared-metadata-prior' else []},
              'limitations': list(LIMITATIONS)}
    runner.json_report(NAMES['record'], record)
    scope = {'sourceSha256': source['sha256'], 'outputSha256': sha(png)}
    findings = [finding('photo-normalization-output-width', out_size[0], 'measurement', 'pixels'), finding('photo-normalization-output-height', out_size[1], 'measurement', 'pixels'),
                finding('photo-normalization-orientation', orientation, 'observation') if orientation is not None else
                finding('photo-normalization-orientation', 'No IFD0 Orientation is declared; the stored raster order was kept.', 'unknown')]
    if prior['status'] == 'declared-metadata-prior':
        fact = finding('photo-normalization-focal-prior', {'fx': prior['params'][0], 'fy': prior['params'][1], 'label': PRIOR_LABEL}, 'hypothesis')
        fact['scope'] = {**scope, 'assumptions': prior['assumptions']}
        findings.append(fact)
    else:
        findings.append(finding('photo-normalization-focal-prior', prior['reason'], 'unknown'))
    for fact in findings:
        fact['method'] = METHOD
        if 'assumptions' not in fact['scope']: fact['scope'] = dict(scope)
    return findings, list(LIMITATIONS)
