"""Prospective bounded video overview and display-clock correspondence.

FFprobe frame enumeration is provisional navigation context, never a native
pixel/frame join. Existing F7.2 separately verifies any explicitly requested
native window. The source and display clocks, decoded bytes and capture time
remain distinct. Runs only through the existing pinned CPU Runner.
"""
import copy
from fractions import Fraction
import hashlib
import json
import os
import pathlib
import re
import stat
import sys
import time

METHOD = 'video-navigation/v1'
SCHEMA = 'forensic-video-navigation/v1'
INDEX_SCHEMA = 'forensic-video-navigation-index/v1'
INPUT_SCHEMA = 'forensic-video-navigation-input/v1'
ORDINAL_BASIS = 'ffprobe-observed-frame-enumeration-from-source-start;provisional-not-native-frame-identity'
CONVERSION = 'video-navigation-h264-display/v1'
COMMAND_RECIPE = 'video-navigation-command-recipe/v1'
NAMES = {'sourceProbe': 'command-01.stdout', 'encoderLog': 'command-02.stderr',
         'displayProbe': 'command-03.stdout', 'sourceIndex': 'source-index.json',
         'displayIndex': 'display-index.json', 'display': 'navigation-display.mp4',
         'config': 'navigation-input.json', 'report': 'navigation-report.json'}
LIMITS = {'maxInputBytes': 134217728, 'maxPixels': 4194304, 'minDimension': 16,
          'maxDimension': 4096, 'maxFrames': 16384, 'maxObservedSpanSeconds': 600, 'maxIndexBytes': 8388608,
          'maxProbeBytes': 8388608, 'maxReportBytes': 8388608,
          'maxDisplayBytes': 33554432, 'maxDisplayWidth': 640, 'maxDisplayHeight': 360,
          'maxEncoderLogBytes': 8388608, 'maxScratchBytes': 268435456,
          'maxRamBytes': 2147483648, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
DECODER = {'ffmpegSha256': 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',
           'ffprobeSha256': '94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c'}
VERSION_LINES = {'ffmpeg': 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
                 'ffprobe': 'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers'}
FORMATS = frozenset(('gray', 'gray16le', 'gray16be', 'rgb24', 'rgba', 'rgb48le', 'rgb48be',
    'rgba64le', 'rgba64be', 'yuv420p', 'yuvj420p', 'yuv420p10le', 'yuv422p', 'yuvj422p',
    'yuv422p10le', 'yuv444p', 'yuvj444p', 'yuv444p10le'))
PROBE_ENTRIES = ('format=format_name:stream=index,codec_type,codec_name,pix_fmt,width,height,'
    'time_base,r_frame_rate,avg_frame_rate,start_pts,duration_ts,nb_frames:'
    'frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type')
INFERENCES = {name: 'UNKNOWN' for name in ('captureTime', 'authenticity', 'tampering', 'nativeFrameIdentity')}
LIMITATIONS = [
    'This is selected-stream navigation and a separately encoded display representation, not native pixel measurement or forensic qualification.',
    'Source index ordinals enumerate FFprobe-observed frames from source start. They are provisional until an explicit existing F7.2 native inspection independently verifies its requested window.',
    'Equal source/display frame counts and exact relative PTS establish clock correspondence only. They do not prove a decoded pixel/native-frame join, image equality, capture order or authenticity.',
    'HTML currentTime and browser playback describe only the display derivative. They never substitute for native source PTS, exact native ordinals or hashes.',
    'The display is software encoded H264/yuv420p, bilinear reduced to even dimensions within640x360 without upscaling, square pixels, no autorotation and no audio. Lossy encoding, color/range defaults, alpha removal and quantization are display transformations.',
    'PTS, best-effort timestamps and DTS remain separate. No nominal FPS, sorted timestamp order or best-effort fallback repairs missing/repeated/decreasing primary PTS.',
    'Natural successful tool completion concerns the selected decoded stream. It does not certify all other streams, every trailing byte, recording authenticity or physical capture time.',
    'Observed last-minus-first PTS span is at most600 seconds; it excludes an independently established final exposure duration. Declared duration/frame count/rates remain declarations.',
    'Playback/index coverage is not native forensic inspection coverage. Outside recorded F7.2 windows remains uninspected; its frozen limits remain unchanged.',
]


class NavigationError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='navigation-input'):
    if not ok:
        raise NavigationError(code, message)


def closed(value, keys, label):
    require(type(value) is dict and set(value) == set(keys), label + ' has missing/unknown fields')
    return value


def integer(value, low, high):
    require(type(value) is int and low <= value <= high, 'Integer exceeds fixed navigation bound')
    return value


def sha(value):
    require(type(value) is str and re.fullmatch('[a-f0-9]{64}', value) is not None, 'Missing SHA-256')
    return value


def tick(value, required=False):
    if value is None or value in ('N/A', 'NOPTS'):
        require(not required, 'Primary frame PTS is unavailable; no timing fallback', 'navigation-clock-unavailable')
        return None
    if type(value) is int:
        value = str(value)
    require(type(value) is str and re.fullmatch(r'-?(0|[1-9][0-9]{0,18})', value) is not None and value != '-0', 'Invalid timestamp integer')
    if value == '-9223372036854775808':
        require(not required, 'Primary PTS is AV_NOPTS_VALUE; no fallback clock', 'navigation-clock-unavailable')
        return None
    require(-(2**63) < int(value) < 2**63, 'Timestamp exceeds signed64 bits')
    return value


def rational(value):
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def time_base(value):
    require(type(value) is str and re.fullmatch('[1-9][0-9]*/[1-9][0-9]*', value) is not None, 'Missing positive declared time base', 'navigation-clock-unavailable')
    result = Fraction(value)
    require(result.numerator <= 2147483647 and result.denominator <= 2147483647, 'Clock not representable by frozen encoder/muxer integers', 'navigation-clock-unrepresentable')
    return result


def declaration(value):
    if value is None or value == '':
        return None
    if type(value) is int:
        value = str(value)
    require(type(value) is str and len(value) <= 4096 and not any(ord(c) < 32 for c in value), 'Invalid bounded stream declaration')
    return value


def validate_policy(value):
    closed(value, ('version', 'streamIndex'), 'Navigation policy')
    require(value['version'] == METHOD, 'Unknown navigation method')
    integer(value['streamIndex'], 0, 31)
    return value


def source_record():
    path = pathlib.Path(__file__).resolve()
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, script_record):
    require(script_record == source_record(), 'Navigation script identity differs')
    require(type(template) is dict and all(k in template for k in ('executable', 'readFiles', 'readDirs')), 'Missing pinned stdlib Python recipe')
    excluded = {template[k]['path'] for k in ('script', 'library') if isinstance(template.get(k), dict)}
    tool = {k: copy.deepcopy(template[k]) for k in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:
            tool[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    tool['script'] = dict(script_record)
    tool['versionOutput'] = METHOD + '; owned stdlib-only provisional index/display-clock observations'
    return tool


def encoded(value, maximum=LIMITS['maxIndexBytes']):
    raw = (json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False) + '\n').encode()
    require(len(raw) <= maximum, 'Navigation JSON exceeds frozen byte limit', 'navigation-index-limit')
    return raw


def json_value(raw):
    require(type(raw) is bytes and 0 < len(raw) <= LIMITS['maxProbeBytes'], 'Probe exceeds8MiB', 'navigation-index-limit')
    return json.loads(raw.decode('utf8'), parse_int=lambda s: int(s) if abs(int(s)) <= 9007199254740991 else s,
                      parse_constant=lambda _: require(False, 'Nonfinite probe value'))


def probe_arguments(path, stream_index):
    integer(stream_index, 0, 31)
    # No read_intervals, seek, duration or count trim. Runner success and complete
    # bounded JSON are necessary; output/time exhaustion refuses before adoption.
    return ['-v', 'error', '-threads', '1', '-max_alloc', '67108864', '-max_pixels', '4194304',
        '-protocol_whitelist', 'file,pipe', '-select_streams', str(stream_index), '-show_format',
        '-show_streams', '-show_frames', '-show_entries', PROBE_ENTRIES, '-of', 'json=compact=1', str(path)]


def display_dimensions(width, height):
    integer(width, 16, 4096)
    integer(height, 16, 4096)
    scale = min(Fraction(1), Fraction(640, width), Fraction(360, height))
    w, h = (int(value * scale) // 2 * 2 for value in (width, height))
    require(w >= 2 and h >= 2, 'Source aspect ratio cannot fit even display dimensions', 'navigation-display-geometry')
    return w, h


def display_arguments(source_path, display_path, policy, index):
    validate_policy(policy)
    encoding = index['encoding']
    tb = Fraction(int(encoding['timeBase']['numerator']), int(encoding['timeBase']['denominator']))
    w, h = display_dimensions(encoding['width'], encoding['height'])
    return ['-nostdin', '-hide_banner', '-y', '-v', 'error', '-max_alloc', '67108864', '-max_pixels', '4194304',
        '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1', '-copyts', '-noautorotate',
        '-protocol_whitelist', 'file,pipe', '-i', str(source_path), '-map', '0:' + str(policy['streamIndex']),
        '-an', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-vf',
        f'setpts=PTS-STARTPTS,scale={w}:{h}:flags=bilinear,setsar=1', '-fps_mode', 'passthrough',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-bf', '0', '-threads:v', '1',
        '-pix_fmt', 'yuv420p', '-enc_time_base', f'{tb.numerator}/{tb.denominator}',
        '-video_track_timescale', str(tb.denominator), '-f', 'mp4', str(display_path)]


def build_index(raw, role, stream_index, check=lambda: None):
    require(role in ('source', 'display'), 'Unknown index role')
    value = json_value(raw)
    require(type(value) is dict and type(value.get('streams')) is list and type(value.get('frames')) is list, 'Incomplete probe JSON', 'navigation-probe-incomplete')
    streams = value['streams']
    require(len(streams) == 1 and streams[0].get('index') == stream_index and streams[0].get('codec_type') == 'video', 'Probe must contain exactly the selected video stream', 'navigation-stream')
    stream = streams[0]
    w, h = integer(stream.get('width'), 16 if role == 'source' else 2, 4096), integer(stream.get('height'), 16 if role == 'source' else 2, 4096)
    require(w * h <= LIMITS['maxPixels'] and stream.get('pix_fmt') in FORMATS, 'Unsupported fixed native layout', 'navigation-layout')
    if role == 'display':
        require(stream.get('codec_name') == 'h264' and stream.get('pix_fmt') == 'yuv420p' and w <= 640 and h <= 360 and not w % 2 and not h % 2, 'Display encoding differs from frozen H264 recipe', 'navigation-display-encoding')
        require(value.get('format', {}).get('format_name') == 'mov,mp4,m4a,3gp,3g2,mj2', 'Display container is not MP4', 'navigation-display-encoding')
    tb = time_base(stream.get('time_base'))
    frames = value['frames']
    require(1 <= len(frames) <= LIMITS['maxFrames'], 'Complete source/display frame count exceeds frozen bound', 'navigation-frame-limit')
    origin = None
    rows = []
    previous = None
    for ordinal, frame in enumerate(frames):
        check()
        require(type(frame) is dict and frame.get('media_type') == 'video' and frame.get('stream_index') == stream_index, 'Frame belongs to another stream', 'navigation-stream')
        require((frame.get('width'), frame.get('height'), frame.get('pix_fmt')) == (w, h, stream['pix_fmt']), 'Decoded geometry/layout changed', 'navigation-layout')
        pts = tick(frame.get('pts'), required=True)
        require(previous is None or int(pts) > previous, 'Repeated or decreasing primary PTS; no sorting/repair', 'navigation-clock-unavailable')
        origin = int(pts) if origin is None else origin
        previous = int(pts)
        picture = frame.get('pict_type', '?')
        require(picture in ('I', 'P', 'B', 'S', 'SI', 'SP', 'BI', '?') and type(frame.get('key_frame')) is int and frame['key_frame'] in (0, 1), 'Invalid frame-type/keyframe observation')
        rows.append({'indexOrdinal': ordinal, 'rawPts': pts, 'bestEffortTimestamp': tick(frame.get('best_effort_timestamp')),
            'pktDts': tick(frame.get('pkt_dts')), 'pictureType': picture, 'keyFrame': bool(frame['key_frame']),
            'presentationTime': rational(int(pts) * tb), 'relativeTime': rational((int(pts) - origin) * tb)})
    require((previous-origin)*tb <= LIMITS['maxObservedSpanSeconds'], 'Observed last-minus-first PTS span exceeds600seconds; no partial overview', 'navigation-span-limit')
    encoding = {'formatName': declaration(value.get('format', {}).get('format_name')), 'codecName': declaration(stream.get('codec_name')),
        'pixelFormat': stream['pix_fmt'], 'width': w, 'height': h, 'timeBase': rational(tb),
        'rFrameRate': declaration(stream.get('r_frame_rate')), 'avgFrameRate': declaration(stream.get('avg_frame_rate')),
        'startPts': tick(stream.get('start_pts')), 'durationTs': declaration(stream.get('duration_ts')), 'nbFrames': declaration(stream.get('nb_frames'))}
    result = {'schema': INDEX_SCHEMA, 'role': role, 'ordinalBasis': ORDINAL_BASIS, 'streamIndex': stream_index,
        'encoding': encoding, 'frameCount': len(rows), 'firstRawPts': rows[0]['rawPts'],
        'observedPtsSpan': rows[-1]['relativeTime'], 'endOfStream': 'OBSERVED_TOOL_COMPLETION', 'frames': rows}
    encoded(result)
    return result


def record(name, raw):
    return {'basename': pathlib.Path(name).name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def build_report(config, source_probe, encoder_log, display_probe, display_record, check=lambda: None):
    closed(config, ('schema', 'input', 'policy', 'decoder', 'methodSourceSha256', 'retained', 'display'), 'Navigation input')
    require(config['schema'] == INPUT_SCHEMA and config['decoder'] == DECODER, 'Navigation input/decoder identity differs')
    sha(config['methodSourceSha256'])
    validate_policy(config['policy'])
    closed(config['input'], ('evidenceId', 'sha256', 'byteLength'), 'Source')
    require(type(config['input']['evidenceId']) is str and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', config['input']['evidenceId']), 'Invalid evidence identity')
    sha(config['input']['sha256'])
    integer(config['input']['byteLength'], 1, LIMITS['maxInputBytes'])
    require(encoder_log == b'', 'The -v error encoder log is nonempty; no successful complete display is adopted', 'navigation-display-decode-error')
    require(config['retained'] == {k: record(NAMES[k], raw) for k, raw in (('sourceProbe', source_probe), ('encoderLog', encoder_log), ('displayProbe', display_probe))}, 'Retained parser/encoder bytes differ', 'navigation-retained-identity')
    closed(display_record, ('basename', 'sha256', 'byteLength'), 'Display identity')
    require(config['display'] == display_record and display_record['basename'] == NAMES['display'], 'Display bytes differ', 'navigation-display-identity')
    sha(display_record['sha256'])
    integer(display_record['byteLength'], 12, LIMITS['maxDisplayBytes'])
    source = build_index(source_probe, 'source', config['policy']['streamIndex'], check)
    display = build_index(display_probe, 'display', 0, check)
    require(display_dimensions(source['encoding']['width'], source['encoding']['height']) == (display['encoding']['width'], display['encoding']['height']), 'Display dimensions differ from frozen conversion', 'navigation-display-geometry')
    require(source['frameCount'] == display['frameCount'], 'Source/display counts differ; no one-to-one clock mapping', 'navigation-clock-mismatch')
    require(display['firstRawPts'] == '0', 'Display clock did not start at zero', 'navigation-clock-mismatch')
    for a, b in zip(source['frames'], display['frames']):
        check()
        require(a['relativeTime'] == b['relativeTime'], 'Source/display relative PTS are not exactly representable/equal', 'navigation-clock-mismatch')
    source_bytes, display_bytes = encoded(source), encoded(display)
    report = {'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': config['methodSourceSha256'],
        'input': copy.deepcopy(config['input']), 'policy': copy.deepcopy(config['policy']), 'decoder': dict(DECODER),
        'coverage': {'sourceFrameCount': source['frameCount'], 'displayFrameCount': display['frameCount'],
            'sourceIndexComplete': True, 'displayIndexComplete': True, 'sourceEndOfStream': 'OBSERVED_TOOL_COMPLETION',
            'displayEndOfStream': 'OBSERVED_TOOL_COMPLETION', 'selectedStreamOnly': True, 'nativeMeasurements': 'NONE'},
        'clockMapping': {'status': 'EXACT_RELATIVE_CLOCK_ONLY', 'basis': 'equal-index-count-and-exact-relative-pts;not-pixel-join',
            'sourceOriginPts': source['firstRawPts'], 'sourceTimeBase': source['encoding']['timeBase'],
            'displayOriginPts': display['firstRawPts'], 'displayTimeBase': display['encoding']['timeBase'],
            'frameCount': source['frameCount'], 'nativeFrameIdentity': 'UNVERIFIED_PROVISIONAL_INDEX_ONLY', 'htmlCurrentTime': 'DISPLAY_ONLY'},
        'display': {**display_record, 'width': display['encoding']['width'], 'height': display['encoding']['height'],
            'container': 'mp4', 'codec': 'h264', 'pixelFormat': 'yuv420p', 'audio': False, 'conversion': CONVERSION},
        'indexes': {'source': record(NAMES['sourceIndex'], source_bytes), 'display': record(NAMES['displayIndex'], display_bytes)},
        'retained': copy.deepcopy(config['retained']), 'commandRecipe': COMMAND_RECIPE,
        'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS)}
    encoded(report, LIMITS['maxReportBytes'])
    return report, source_bytes, display_bytes


def file_record(path, maximum, check=lambda: None, mp4=False):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and 0 <= before.st_size <= maximum, 'Input is not a bounded regular file')
        digest = hashlib.sha256()
        count = 0
        while True:
            check()
            chunk = os.read(fd, 1048576)
            if not chunk:
                break
            if mp4 and count == 0:
                require(len(chunk) >= 12 and chunk[4:8] == b'ftyp', 'Display is not an MP4 file', 'navigation-display-encoding')
            count += len(chunk)
            require(count <= maximum, 'Input grew beyond bound')
            digest.update(chunk)
        after = os.fstat(fd)
        require((before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns) and count == before.st_size, 'Input changed while reading')
        return {'basename': pathlib.Path(path).name, 'sha256': digest.hexdigest(), 'byteLength': count}
    finally:
        os.close(fd)


def read_bytes(path, maximum, check):
    before = file_record(path, maximum, check)
    raw = pathlib.Path(path).read_bytes()
    require(record(path, raw) == before, 'Retained observation changed')
    return raw


def main():
    try:
        require(len(sys.argv) == 8, 'Expected config, source probe, encoder log, display probe, MP4 and two output paths')
        deadline = time.monotonic() + LIMITS['timeoutSeconds']
        def check():
            require(time.monotonic() <= deadline, 'Navigation child deadline exceeded', 'navigation-timeout')
        config = json_value(read_bytes(sys.argv[1], LIMITS['maxReportBytes'], check))
        require(config['methodSourceSha256'] == source_record()['sha256'], 'Owned method source differs')
        source = read_bytes(sys.argv[2], LIMITS['maxProbeBytes'], check)
        log = read_bytes(sys.argv[3], LIMITS['maxEncoderLogBytes'], check)
        display = read_bytes(sys.argv[4], LIMITS['maxProbeBytes'], check)
        mp4 = file_record(sys.argv[5], LIMITS['maxDisplayBytes'], check, mp4=True)
        report, source_index, display_index = build_report(config, source, log, display, mp4, check)
        for path, name, raw in ((sys.argv[6], NAMES['sourceIndex'], source_index), (sys.argv[7], NAMES['displayIndex'], display_index)):
            require(pathlib.Path(path).name == name, 'Unexpected fixed index output')
            fd = os.open(path, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(raw)
        check()
        sys.stdout.buffer.write(encoded(report, LIMITS['maxReportBytes']))
    except (NavigationError, OSError, ValueError, KeyError, TypeError, ZeroDivisionError) as error:
        print(json.dumps({'code': getattr(error, 'code', 'navigation-child-failed'), 'message': str(error)[:1000]}, sort_keys=True), file=sys.stderr)
        raise SystemExit(2)


if __name__ == '__main__':
    main()
