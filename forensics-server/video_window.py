"""Owned F7.4 exact long-video window observations beyond F7.2's decoder-output ordinal 8191; no editing/authenticity verdict.

The selected stream is decoded from source start and never seeked, three times:
  census      ffmpeg decodes decoder-output frames 0..E-1 (E = window end) and logs every frame's ordinal, PTS, picture
              type, key flag, geometry and its seed-zero Adler-32 (whole frame and per plane); no frame is retained
  probe       ffprobe independently enumerates the same stream's decoded frames with their PTS, packet DTS,
              best-effort timestamp and duration, joined to the census ordinal by ordinal
  extraction  a second ffmpeg decode reproduces the census rows 0..E-1 exactly and retains only frames S..E-1 as full
              native planes
The stdlib-only child (this file run as a script) receives the retained observations, frames and display stills, never the
encoded original. It recomputes each retained frame's Adler-32 (whole and per plane) from its bytes and requires it to
equal the census checksum at its declared ordinal, and recomputes the complete report. Codecs, containers, native layouts,
the decoded-prefix pixel volume and every retained size are bounded; anything outside them is refused with its reason.
"""
import copy
import hashlib
import json
import os
import pathlib
import re
import stat
import sys
import zlib
from fractions import Fraction

METHOD = 'video-window-inspection/v1'
SCHEMA = 'forensic-video-window-inspection/v1'
INPUT_SCHEMA = 'forensic-video-window-inspection-input/v1'
SCIENTIFIC_STATUS = 'DESCRIPTIVE_ONLY — NOT AN EDITING, MANIPULATION OR AUTHENTICITY VERDICT'
VERSION_OUTPUT = METHOD + '; owned stdlib-only exact long-video window identity and timing observations'
NAMES = {'header': 'command-01.stdout', 'frameProbe': 'command-02.stdout', 'censusLog': 'command-03.stderr',
         'extractLog': 'command-04.stderr', 'config': 'video-window-input.json', 'report': 'report.json'}
FRAME_NAME, PREVIEW_NAME = 'frame-%03d.raw', 'preview-%03d.png'
LIMITS = {'maxInputBytes': 134217728, 'maxPixels': 4194304, 'minDimension': 16, 'maxDimension': 4096,
          'minSelectedFrames': 1, 'maxSelectedFrames': 16, 'maxDecodedOrdinal': 65535, 'maxPrefixDecodedPixels': 34359738368,
          'probePacketMargin': 64, 'maxHeaderBytes': 1048576, 'maxProbeBytes': 33554432, 'maxCensusLogBytes': 50331648,
          'maxExtractLogBytes': 50331648, 'maxNativeBytes': 134217728, 'maxPreviewBytes': 1048576, 'maxPreviewLongSide': 512,
          'maxReportBytes': 4194304, 'maxConfigBytes': 131072, 'maxTimingLocations': 32, 'maxScratchBytes': 268435456,
          'maxRamBytes': 2147483648, 'threads': 1, 'timeoutSeconds': 900, 'gpu': False}
DECODER = {'ffmpegSha256': 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',
           'ffprobeSha256': '94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',
           'ffmpegVersionFirstLine': 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
           'ffprobeVersionFirstLine': 'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers',
           'order': 'decoder-output-frame-order', 'decodeOrder': 'UNKNOWN', 'threads': 1,
           'conversionPath': 'software decode; full native raw planes; no seek, autorotation, resize or colour conversion'}
# Accepted fixed native layouts (as F7.2): pixel format -> (bit depth, scalar bytes, planes as (log2 chroma w, h) or None for packed, packed bytes/pixel)
FORMATS = {'gray': (8, 1, None, 1), 'gray16le': (16, 2, None, 2), 'gray16be': (16, 2, None, 2), 'rgb24': (8, 1, None, 3), 'rgba': (8, 1, None, 4),
           'rgb48le': (16, 2, None, 6), 'rgb48be': (16, 2, None, 6), 'rgba64le': (16, 2, None, 8), 'rgba64be': (16, 2, None, 8),
           'yuv420p': (8, 1, (1, 1), 1), 'yuvj420p': (8, 1, (1, 1), 1), 'yuv420p10le': (10, 2, (1, 1), 2),
           'yuv422p': (8, 1, (1, 0), 1), 'yuvj422p': (8, 1, (1, 0), 1), 'yuv422p10le': (10, 2, (1, 0), 2),
           'yuv444p': (8, 1, (0, 0), 1), 'yuvj444p': (8, 1, (0, 0), 1), 'yuv444p10le': (10, 2, (0, 0), 2)}
# Software decoders of the pinned FFmpeg exercised by the F7.4 controls; any other codec is refused, never approximated.
CODECS = ('h264', 'hevc', 'vp9', 'ffv1', 'mpeg4')
CONTAINERS = ('mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'avi')
PICTURES = ('I', 'P', 'B', 'S', 'i', 'p', 'b', '?')
STRATEGY = {'coordinate': 'absolute-decoder-output-ordinal-from-source-start', 'seek': 'none',
            'census': 'decode-0..E-1;trim-end-frame-before-showinfo;seed-zero-adler32-whole-and-per-plane;no-frames-retained',
            'probe': 'independent-ffprobe-frame-enumeration;first-E-records-joined-by-ordinal',
            'extraction': 'second-decode-from-source-start;showinfo-rows-0..E-1-equal-census;select-S..E-1;full-native-planes',
            'reconciliation': 'adler32-whole-and-per-plane-recomputed-from-retained-bytes-equal-census-at-declared-ordinal;sha256-identifies-retained-bytes'}
INFERENCES = {key: 'UNKNOWN' for key in ('deletedFrames', 'insertedFrames', 'editing', 'manipulation', 'aiGeneration', 'authenticity',
                                         'provenance', 'captureTime', 'cameraIdentity', 'decodeOrder', 'physicalReconstruction')}
MISSING_PTS = 'FFprobe frame.pts is unavailable; no fallback timestamp is substituted.'
LIMITATIONS = [
    'Only the selected contiguous window is measured. Frames 0..S-1 are decoded twice, and enumerated once more by FFprobe, solely to establish absolute decoder-output ordinals; they are not inspected and remain unexamined.',
    'Ordinals are decoder/filter output order counted from source start through the pinned FFmpeg software decoder, not bitstream decode order or capture order. Identity is established relative to that decoder: independently known pixels exist only for constructed controls.',
    'Each retained frame is tied to its ordinal by equality of its recomputed seed-zero Adler-32 (whole frame and each plane) with the census row of that ordinal, which a second decode reproduced exactly. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.',
    'Primary timing uses only FFprobe frame.pts. Best-effort, packet-DTS, duration and FFmpeg filter timestamps are separate observations and never substitute for an unavailable primary PTS. Timestamp ambiguity over the decoded prefix is counted, not repaired.',
    'Decoder/demuxer timestamps are not authenticated capture times. Variable frame rate, repeated or missing timestamps and codec reordering occur legitimately and do not establish missing, deleted, inserted or manipulated frames.',
    'Equal native bytes can describe a legitimate static scene. A frame difference does not establish editing; a decoder refusal does not establish malicious content; a successful decode does not establish authenticity.',
    'PNG previews are separate RGB24 display derivatives that fit within 512 pixels with bilinear downscaling, no upscaling, square pixels and no autorotation. Measurements use the full native bytes only.',
    'Only the listed codecs, containers and fixed native layouts are accepted, with a bounded decoded-prefix pixel volume. A stream whose native geometry or pixel format changes before the window end is refused, as is any decoder error.',
]


class VideoWindowError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='video-window-refused'):
    if not ok:
        raise VideoWindowError(code, message)


def closed(value, keys, name):
    require(type(value) is dict and set(value) == set(keys), name + ' has missing/unknown fields')
    return value


def integer(value, low, high, code='video-window-refused'):
    require(type(value) is int and low <= value <= high, 'Integer exceeds the fixed video window domain', code)
    return value


def rational(value):
    value = Fraction(value)
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def tick(value):
    """A raw timestamp in signed 64-bit ticks, or None when unavailable."""
    if value is None or value in ('N/A', 'NOPTS'):
        return None
    if type(value) is int:
        value = str(value)
    require(type(value) is str and re.fullmatch(r'-?(0|[1-9][0-9]{0,18})', value) is not None and value != '-0', 'Invalid integer timestamp')
    require(-(2 ** 63) <= int(value) < 2 ** 63, 'Timestamp outside signed 64-bit range')
    return value


def validate_policy(value):
    closed(value, ('version', 'streamIndex', 'startOrdinal', 'frameCount'), 'Video window policy')
    require(value['version'] == METHOD, 'Unsupported video window method')
    integer(value['streamIndex'], 0, 31); integer(value['startOrdinal'], 0, LIMITS['maxDecodedOrdinal'])
    integer(value['frameCount'], LIMITS['minSelectedFrames'], LIMITS['maxSelectedFrames'])
    require(value['startOrdinal'] + value['frameCount'] - 1 <= LIMITS['maxDecodedOrdinal'], 'Requested window end exceeds decoder-output ordinal %d' % LIMITS['maxDecodedOrdinal'])
    return value


def source_record():
    path = pathlib.Path(__file__).resolve(); raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, script_record):
    require(script_record == source_record(), 'Video window owned-source pin differs')
    require(type(template) is dict and all(k in template for k in ('executable', 'readFiles', 'readDirs')), 'Missing pinned Python recipe')
    excluded = {template[k]['path'] for k in ('script', 'library') if isinstance(template.get(k), dict)}
    tool = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:
            tool[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    tool.update(script=dict(script_record), versionOutput=VERSION_OUTPUT)
    return tool


def json_value(raw, maximum):
    require(type(raw) is bytes and 0 < len(raw) <= maximum, 'Missing or oversized retained JSON')
    def pairs(items):
        keys = [k for k, _ in items]
        require(len(keys) == len(set(keys)), 'Duplicate retained JSON key')
        return dict(items)
    def constant(name):
        raise VideoWindowError('video-window-refused', 'Nonfinite retained JSON number')
    try:
        return json.loads(raw.decode('utf8', errors='strict'), object_pairs_hook=pairs, parse_constant=constant,
                          parse_int=lambda text: int(text) if abs(int(text)) <= 9007199254740991 else text)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise VideoWindowError('video-window-refused', 'Retained JSON is malformed') from error


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()


def record(name, raw):
    return {'basename': name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def planes(fmt, width, height):
    """Each native plane's (bytes per row, rows), in rawvideo/showinfo order."""
    _, scalar, chroma, packed = FORMATS[fmt]
    if chroma is None:
        return [(width * packed, height)]
    cw, ch = -(-width // (1 << chroma[0])), -(-height // (1 << chroma[1]))
    return [(width * scalar, height), (cw * scalar, ch), (cw * scalar, ch)]


def frame_bytes(fmt, width, height):
    return sum(row * rows for row, rows in planes(fmt, width, height))


def preview_dimensions(width, height):
    side = max(width, height); scale = min(side, LIMITS['maxPreviewLongSide'])
    return max(1, width * scale // side), max(1, height * scale // side)


def end_exclusive(policy):
    return policy['startOrdinal'] + policy['frameCount']


def header_arguments(path):
    return ['-v', 'error', '-threads', '1', '-max_alloc', '67108864', '-max_pixels', '4194304', '-protocol_whitelist', 'file,pipe',
            '-show_format', '-show_streams', '-of', 'json', str(path)]


def probe_arguments(path, policy):
    validate_policy(policy)
    return ['-v', 'error', '-threads', '1', '-max_alloc', '67108864', '-max_pixels', '4194304', '-protocol_whitelist', 'file,pipe',
            '-select_streams', str(policy['streamIndex']), '-read_intervals', '%%+#%d' % (end_exclusive(policy) + LIMITS['probePacketMargin']),
            '-show_frames', '-show_entries', 'frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,duration,pict_type,width,height,pix_fmt,interlaced_frame,top_field_first',
            '-of', 'json=compact=1', str(path)]


def _decode_common(path, policy):
    return ['-nostdin', '-hide_banner', '-nostats', '-y', '-v', 'info', '-xerror', '-err_detect', 'explode', '-max_alloc', '67108864',
            '-max_pixels', '4194304', '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1', '-copyts', '-noautorotate',
            '-noauto_conversion_filters', '-protocol_whitelist', 'file,pipe', '-i', str(path), '-map', '0:' + str(policy['streamIndex']), '-an', '-sn', '-dn']


def census_arguments(path, policy):
    validate_policy(policy)
    return _decode_common(path, policy) + ['-vf', 'trim=end_frame=%d,showinfo@census' % end_exclusive(policy), '-fps_mode', 'passthrough', '-f', 'null', '-']


def extract_arguments(path, directory, policy, fmt):
    validate_policy(policy)
    first, last = policy['startOrdinal'], end_exclusive(policy) - 1
    return _decode_common(path, policy) + ['-vf', 'trim=end_frame=%d,showinfo@extract,select=between(n\\,%d\\,%d)' % (last + 1, first, last),
                                           '-frames:v', str(policy['frameCount']), '-fps_mode', 'passthrough', '-c:v', 'rawvideo', '-threads:v', '1',
                                           '-pix_fmt', '+' + fmt, '-f', 'image2', '-start_number', '0', str(pathlib.Path(directory) / FRAME_NAME)]


def preview_arguments(directory, policy, fmt, width, height):
    pw, ph = preview_dimensions(width, height); count = str(policy['frameCount'])
    return ['-nostdin', '-hide_banner', '-y', '-v', 'error', '-max_alloc', '67108864', '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1',
            '-f', 'image2', '-c:v', 'rawvideo', '-pixel_format', fmt, '-video_size', '%dx%d' % (width, height), '-framerate', '1', '-start_number', '0',
            '-start_number_range', '1', '-pattern_type', 'sequence', '-i', str(pathlib.Path(directory) / FRAME_NAME), '-an', '-sn', '-dn',
            '-vf', 'scale=%d:%d:flags=bilinear,setsar=1,format=rgb24' % (pw, ph), '-frames:v', count, '-fps_mode', 'passthrough',
            '-c:v', 'png', '-threads:v', '1', '-pix_fmt', 'rgb24', '-f', 'image2', '-start_number', '0', str(pathlib.Path(directory) / PREVIEW_NAME)]


def header_plan(header, policy):
    """The selected stream's fixed native domain from the retained header; anything outside it is refused with its reason."""
    validate_policy(policy)
    streams = header.get('streams') if type(header) is dict else None
    require(type(streams) is list and len(streams) <= 64, 'Unbounded or missing stream inventory')
    video = [s for s in streams if type(s) is dict and s.get('index') == policy['streamIndex'] and s.get('codec_type') == 'video']
    require(len(video) == 1, 'Selected absolute stream %d is not exactly one video stream' % policy['streamIndex'], 'unsupported-video-stream')
    v = video[0]; fmt_info = header.get('format') if type(header.get('format')) is dict else {}
    disposition = v.get('disposition') if type(v.get('disposition')) is dict else {}
    require(disposition.get('attached_pic', 0) == 0, 'Selected stream %d is an attached picture, not a decoded video sequence' % policy['streamIndex'], 'unsupported-video-stream')
    codec, container = v.get('codec_name'), fmt_info.get('format_name')
    require(codec in CODECS, 'F7.4 decodes only %s. The selected stream is %s; exact decoder-output frames are not established for it, so no window is measured.'
            % (', '.join(CODECS), codec if type(codec) is str else 'an undeclared codec'), 'video-window-unsupported-codec')
    require(container in CONTAINERS, 'F7.4 accepts only MP4/QuickTime, Matroska/WebM and AVI containers. This source is %s.'
            % (container if type(container) is str else 'an undeclared container'), 'video-window-unsupported-container')
    fmt, width, height = v.get('pix_fmt'), v.get('width'), v.get('height')
    require(fmt in FORMATS, 'Native pixel format %s is not one of the fixed accepted layouts' % (fmt if type(fmt) is str else 'undeclared'), 'video-window-unsupported-format')
    require(type(width) is int and type(height) is int and LIMITS['minDimension'] <= width <= LIMITS['maxDimension'] and LIMITS['minDimension'] <= height <= LIMITS['maxDimension']
            and width * height <= LIMITS['maxPixels'], 'Native geometry must be %d-%d pixels per side and at most %d pixels' % (LIMITS['minDimension'], LIMITS['maxDimension'], LIMITS['maxPixels']), 'video-window-pixel-limit')
    base = v.get('time_base')
    require(type(base) is str and re.fullmatch(r'[1-9][0-9]{0,9}/[1-9][0-9]{0,9}', base) is not None, 'Invalid stream time base', 'video-window-timebase')
    tb = Fraction(*map(int, base.split('/')))
    end = end_exclusive(policy); volume = end * width * height
    require(volume <= LIMITS['maxPrefixDecodedPixels'], 'Decoding frames 0-%d at %dx%d is %d pixels, above the fixed %d-pixel decoded-prefix bound for one inspection'
            % (end - 1, width, height, volume, LIMITS['maxPrefixDecodedPixels']), 'video-window-prefix-limit')
    size = frame_bytes(fmt, width, height)
    require(size * policy['frameCount'] <= LIMITS['maxNativeBytes'], 'Selected native frames exceed %d bytes' % LIMITS['maxNativeBytes'], 'video-window-native-limit')
    bits, scalar, chroma, packed = FORMATS[fmt]
    return {'codecName': codec, 'containerFormat': container, 'pixelFormat': fmt, 'bitDepth': bits, 'width': width, 'height': height,
            'planes': [{'bytesPerRow': row, 'rows': rows} for row, rows in planes(fmt, width, height)], 'rawByteLengthPerFrame': size,
            'streamTimeBase': rational(tb), 'endExclusive': end, 'prefixDecodedPixels': volume}


def declarations(header, policy):
    v = [s for s in header['streams'] if s.get('index') == policy['streamIndex']][0]; fmt = header.get('format', {})
    text = lambda value: value if type(value) is str and 0 < len(value) <= 256 and not any(ord(c) < 32 for c in value) else None
    number = lambda value: str(value) if type(value) is int else text(value)
    return {'containerFormat': text(fmt.get('format_name')), 'formatDuration': text(fmt.get('duration')), 'codecName': text(v.get('codec_name')),
            'codecLongName': text(v.get('codec_long_name')), 'profile': text(v.get('profile')), 'pixelFormat': text(v.get('pix_fmt')),
            'width': number(v.get('width')), 'height': number(v.get('height')), 'timeBase': text(v.get('time_base')), 'rFrameRate': text(v.get('r_frame_rate')),
            'avgFrameRate': text(v.get('avg_frame_rate')), 'startPts': number(v.get('start_pts')), 'durationTs': number(v.get('duration_ts')),
            'nbFrames': number(v.get('nb_frames')), 'hasBFrames': number(v.get('has_b_frames')), 'fieldOrder': text(v.get('field_order')),
            'colorRange': text(v.get('color_range')), 'colorSpace': text(v.get('color_space'))}


# showinfo pads its fields (pts_time is left-justified), so every separator is a whitespace run.
ROW = re.compile(r'\[showinfo@(census|extract) @ [^\]]+\] n:\s*([0-9]+)\s+pts:\s*(\S+)\s+pts_time:\S+\s+duration:\s*(\S+)\s+duration_time:\S+\s+fmt:(\S+)\s+'
                 r'(?:cl:\S+\s+)?sar:([0-9]+)/([0-9]+)\s+s:([0-9]+)x([0-9]+)\s+i:([PTB?])\s+iskey:([01])\s+type:(\S)\s+checksum:([0-9A-Fa-f]{8})\s+plane_checksum:\[([0-9A-Fa-f ]+)\]')
CONFIG = re.compile(r'\[showinfo@(census|extract) @ [^\]]+\] config in time_base: ([0-9]+)/([0-9]+), frame_rate: ([0-9]+)/([0-9]+)')


def parse_rows(raw, which, plan, maximum_bytes):
    """Every labelled showinfo row of one decode, in order: ordinals 0.. consecutive, fixed native layout."""
    require(type(raw) is bytes and 0 < len(raw) <= maximum_bytes, 'Missing or oversized decoder observations', 'video-window-native-identity')
    try:
        text = raw.decode('utf8', errors='strict')
    except UnicodeDecodeError as error:
        raise VideoWindowError('video-window-native-identity', 'Decoder observations are not UTF-8') from error
    rows, configs = [], []
    for line in text.splitlines():
        config = CONFIG.search(line)
        if config and config[1] == which:
            # FFmpeg rebuilds the filter graph when decoded geometry or format changes, which also restarts its counters.
            if configs:
                raise VideoWindowError('video-window-native-format-change', 'The decoder filter input was reconfigured after decoder-output ordinal %d (a native geometry or pixel format change); a fixed-layout window is not established' % (len(rows) - 1))
            configs.append(config.groups()[1:])
        row = ROW.search(line)
        if not row or row[1] != which:
            continue
        n, pts, duration, fmt, sar_n, sar_d, width, height, interlace, key, picture, checksum, plane_list = row.groups()[1:]
        if (fmt, int(width), int(height)) != (plan['pixelFormat'], plan['width'], plan['height']):
            raise VideoWindowError('video-window-native-format-change', 'Native geometry or pixel format changes at decoder-output ordinal %d (%s %sx%s, declared %s %dx%d); a fixed-layout window is not established'
                                   % (len(rows), fmt, width, height, plan['pixelFormat'], plan['width'], plan['height']))
        require(len(rows) <= LIMITS['maxDecodedOrdinal'], 'Decoder output exceeds the fixed ordinal bound', 'video-window-frame-limit')
        require(int(n) == len(rows), 'Decoder-output ordinals are not consecutive from source start', 'video-window-native-identity')
        require(picture in PICTURES, 'Unknown picture type', 'video-window-native-identity')
        sums = plane_list.split()
        require(len(sums) == len(plan['planes']), 'Plane checksum count differs from the native layout', 'video-window-native-identity')
        rows.append({'pts': tick(pts), 'duration': tick(duration), 'sar': '%d/%d' % (int(sar_n), int(sar_d)), 'interlace': interlace, 'keyFrame': key == '1',
                     'pictureType': picture, 'checksum': checksum.upper(), 'planeChecksums': [s.upper() for s in sums]})
    require(len(configs) == 1, 'Ambiguous or reconfigured decoder filter input', 'video-window-native-identity')
    num, den, rate_n, rate_d = map(int, configs[0])
    require(num > 0 and den > 0, 'Invalid decoder filter time base', 'video-window-timebase')
    require(Fraction(num, den) == Fraction(*map(int, plan['streamTimeBase'].values())), 'Decoder filter and stream time bases differ', 'video-window-timebase')
    return rows, {'timeBase': rational(Fraction(num, den)), 'frameRate': '%d/%d' % (rate_n, rate_d)}


def census_rows(census_raw, plan, policy):
    rows, base = parse_rows(census_raw, 'census', plan, LIMITS['maxCensusLogBytes'])
    end = plan['endExclusive']
    require(len(rows) <= end, 'Census decoded beyond the requested window end', 'video-window-native-identity')
    if len(rows) < end:
        raise VideoWindowError('video-window-incomplete', 'Requested frames %d-%d do not exist: the selected stream decoded to %d frames (ordinals 0-%d) before end of stream'
                               % (policy['startOrdinal'], end - 1, len(rows), len(rows) - 1))
    return rows, base


def probe_rows(probe_raw, plan, policy):
    value = json_value(probe_raw, LIMITS['maxProbeBytes'])
    require(type(value) is dict and set(value) <= {'frames'} and type(value.get('frames', [])) is list, 'Frame probe output differs', 'video-window-probe-join')
    frames = value.get('frames', []); end = plan['endExclusive']
    require(len(frames) <= end + LIMITS['probePacketMargin'] * 2, 'Frame probe exceeds its packet-bounded record limit', 'video-window-probe-join')
    require(all(type(f) is dict and f.get('media_type') == 'video' and f.get('stream_index') == policy['streamIndex'] for f in frames), 'Frame probe contains another stream', 'video-window-probe-join')
    require(len(frames) >= end, 'FFprobe enumerated %d frames from the first %d packets; it cannot join decoder-output ordinals 0-%d' % (len(frames), end + LIMITS['probePacketMargin'], end - 1), 'video-window-probe-join')
    return frames[:end], len(frames)


def join(census, probe, plan):
    """Census ordinal n and FFprobe record n must describe the same decoded frame: picture type, key flag, field order,
    geometry, and a best-effort timestamp equal to the filter PTS when FFprobe has one."""
    for n, (c, p) in enumerate(zip(census, probe)):
        interlace = 'P' if p.get('interlaced_frame') == 0 else 'T' if p.get('top_field_first') == 1 else 'B'
        best = tick(p.get('best_effort_timestamp'))
        if ((p.get('pix_fmt'), p.get('width'), p.get('height')) != (plan['pixelFormat'], plan['width'], plan['height']) or p.get('pict_type', '?') != c['pictureType']
                or p.get('key_frame') not in (0, 1) or (p['key_frame'] == 1) != c['keyFrame'] or interlace != c['interlace'] or (best is not None and best != c['pts'])):
            raise VideoWindowError('video-window-probe-join', 'FFprobe record %d and census ordinal %d describe different decoded frames' % (n, n))


def adler(data, seed=0):
    return '%08X' % (zlib.adler32(data, seed) & 0xffffffff)


def plane_sums(data, plan):
    sums, offset = [], 0
    for plane in plan['planes']:
        length = plane['bytesPerRow'] * plane['rows']; sums.append(adler(data[offset:offset + length])); offset += length
    return sums


def inspect_png(data):
    require(type(data) is bytes and 45 <= len(data) <= LIMITS['maxPreviewBytes'], 'Preview is not a bounded PNG', 'video-window-preview')
    require(data[:8] == b'\x89PNG\r\n\x1a\n' and data[8:16] == b'\0\0\0\rIHDR', 'Preview PNG signature/IHDR differ', 'video-window-preview')
    width, height = int.from_bytes(data[16:20], 'big'), int.from_bytes(data[20:24], 'big')
    require(1 <= width <= LIMITS['maxPreviewLongSide'] and 1 <= height <= LIMITS['maxPreviewLongSide'] and data[24:29] == bytes([8, 2, 0, 0, 0]), 'Preview must be a noninterlaced RGB8 PNG within 512', 'video-window-preview')
    require(data[-12:] == b'\0\0\0\0IEND\xaeB`\x82', 'Preview PNG end marker differs', 'video-window-preview')
    return width, height


def prefix_timing(probe):
    """Timestamp ambiguity across the decoded prefix 0..E-1, counted and located, never repaired."""
    def where(ordinals):
        return {'count': len(ordinals), 'firstOrdinals': ordinals[:LIMITS['maxTimingLocations']], 'truncated': len(ordinals) > LIMITS['maxTimingLocations']}
    raw = [tick(p.get('pts')) for p in probe]; groups = {}
    for n, value in enumerate(raw):
        if value is not None:
            groups.setdefault(value, []).append(n)
    repeated = sorted(n for ordinals in groups.values() if len(ordinals) > 1 for n in ordinals[1:])
    decreasing = [n + 1 for n, (a, b) in enumerate(zip(raw, raw[1:])) if a is not None and b is not None and int(b) < int(a)]
    return {'frames': len(probe), 'missingPrimaryPts': where([n for n, v in enumerate(raw) if v is None]),
            'missingPacketDts': where([n for n, p in enumerate(probe) if tick(p.get('pkt_dts')) is None]),
            'missingBestEffortTimestamp': where([n for n, p in enumerate(probe) if tick(p.get('best_effort_timestamp')) is None]),
            'repeatedPrimaryPts': where(repeated), 'decreasingPrimaryPts': where(decreasing), 'order': 'decoder-output-order;not-sorted'}


def window_timing(frames, tb):
    intervals, values, counts, missing, decreasing, groups = [], [], {}, [], [], {}
    for f in frames:
        if f['rawPts'] is None:
            missing.append(f['outputOrdinal'])
        else:
            groups.setdefault(f['rawPts'], []).append(f['outputOrdinal'])
    for left, right in zip(frames, frames[1:]):
        a, b = left['rawPts'], right['rawPts']; delta = None if a is None or b is None else (int(b) - int(a)) * tb
        kind = 'UNKNOWN' if delta is None else 'POSITIVE' if delta > 0 else 'ZERO' if delta == 0 else 'NEGATIVE'
        intervals.append({'fromOrdinal': left['outputOrdinal'], 'toOrdinal': right['outputOrdinal'], 'deltaSeconds': None if delta is None else rational(delta),
                          'classification': kind, 'sameNativeBytes': left['sha256'] == right['sha256'], 'samePrimaryPts': None if delta is None else a == b})
        if delta is not None:
            values.append(delta); counts[delta] = counts.get(delta, 0) + 1
            if delta < 0:
                decreasing.append([left['outputOrdinal'], right['outputOrdinal']])
    mean = sum(values, Fraction(0)) / len(values) if values else None
    summary = {'status': 'NOT_APPLICABLE' if not intervals or not values else 'COMPLETE' if len(values) == len(intervals) else 'PARTIAL',
               'eligiblePairs': len(values), 'unavailablePairs': len(intervals) - len(values),
               'histogram': [{'deltaSeconds': rational(k), 'count': c} for k, c in sorted(counts.items())],
               'minimumSeconds': rational(min(values)) if values else None, 'maximumSeconds': rational(max(values)) if values else None,
               'meanSeconds': rational(mean) if mean is not None else None,
               'populationVarianceSecondsSquared': rational(sum((v - mean) ** 2 for v in values) / len(values)) if values else None,
               'missingPrimaryPtsOrdinals': missing, 'repeatedPrimaryPtsGroups': [v for v in groups.values() if len(v) > 1], 'decreasingPairs': decreasing}
    return intervals, summary


def build_report(config, header_raw, probe_raw, census_raw, extract_raw, raws, pngs, check=lambda: None):
    """The complete report, recomputed from the retained observations, native frames and display stills alone."""
    closed(config, ('schema', 'input', 'policy', 'decoder', 'methodSourceSha256'), 'Video window configuration')
    require(config['schema'] == INPUT_SCHEMA and config['decoder'] == DECODER, 'Video window configuration differs')
    policy = validate_policy(config['policy']); header = json_value(header_raw, LIMITS['maxHeaderBytes']); plan = header_plan(header, policy)
    census, base = census_rows(census_raw, plan, policy); check()
    probe, records = probe_rows(probe_raw, plan, policy); join(census, probe, plan); check()
    extracted, extract_base = parse_rows(extract_raw, 'extract', plan, LIMITS['maxExtractLogBytes'])
    require(extract_base == base and extracted == census, 'The extraction decode did not reproduce census ordinals 0-%d exactly' % (plan['endExclusive'] - 1), 'video-window-native-identity')
    first, count, size = policy['startOrdinal'], policy['frameCount'], plan['rawByteLengthPerFrame']
    require(type(raws) is list and len(raws) == count and type(pngs) is list and len(pngs) == count, 'Retained frame or still count differs from the window', 'video-window-native-identity')
    tb = Fraction(*map(int, plan['streamTimeBase'].values())); origin = tick(probe[0].get('pts')); preview_size = preview_dimensions(plan['width'], plan['height'])
    frames, previews, groups = [], [], {}
    for i, (data, png) in enumerate(zip(raws, pngs)):
        check(); n = first + i; row, p = census[n], probe[n]
        require(type(data) is bytes and len(data) == size, 'Retained native frame %d has the wrong length' % n, 'video-window-native-identity')
        require(adler(data) == row['checksum'] and plane_sums(data, plan) == row['planeChecksums'],
                'Retained native frame %s is not census decoder-output ordinal %d: its recomputed Adler-32 differs' % (FRAME_NAME % i, n), 'video-window-native-identity')
        digest = hashlib.sha256(data).hexdigest(); group = groups.setdefault(digest, [])
        if group:
            require(data == raws[group[0]], 'Equal SHA-256 without equal bytes', 'video-window-native-identity')
        group.append(i)
        pts = tick(p.get('pts'))
        frames.append({'outputOrdinal': n, 'selectedIndex': i, 'basename': FRAME_NAME % i, 'sha256': digest, 'byteLength': size,
                       'adler32': row['checksum'], 'planeAdler32': row['planeChecksums'], 'pictureType': row['pictureType'], 'keyFrame': row['keyFrame'],
                       'interlace': row['interlace'], 'sampleAspectRatio': row['sar'], 'rawPts': pts, 'bestEffortTimestamp': tick(p.get('best_effort_timestamp')),
                       'pktDts': tick(p.get('pkt_dts')), 'probeDuration': tick(p.get('duration')), 'filterPts': row['pts'], 'filterDuration': row['duration'],
                       'presentationTime': None if pts is None else rational(int(pts) * tb),
                       'sourceRelativeTime': None if pts is None or origin is None else rational((int(pts) - int(origin)) * tb),
                       'timestampStatus': 'AVAILABLE' if pts is not None else 'UNKNOWN', 'timestampReason': None if pts is not None else MISSING_PTS})
        width, height = inspect_png(png)
        require((width, height) == preview_size, 'Preview geometry differs from the fixed conversion', 'video-window-preview')
        previews.append({'outputOrdinal': n, 'selectedIndex': i, 'nativeSha256': digest, **record(PREVIEW_NAME % i, png), 'width': width, 'height': height,
                         'conversion': 'ffmpeg-native-to-rgb24-png/v1', 'ffmpegSha256': DECODER['ffmpegSha256'], 'displayOnly': True})
    intervals, cadence = window_timing(frames, tb)
    keys = [n for n, r in enumerate(census) if r['keyFrame']]; types = {}
    for r in census:
        types[r['pictureType']] = types.get(r['pictureType'], 0) + 1
    last = first + count - 1
    report = {'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': config['methodSourceSha256'], 'applicability': 'APPLICABLE',
              'scientificStatus': SCIENTIFIC_STATUS, 'input': config['input'], 'policy': policy, 'decoder': dict(DECODER),
              'declarations': declarations(header, policy), 'native': {**plan, 'filterTimeBase': base['timeBase'], 'filterFrameRate': base['frameRate']},
              'strategy': dict(STRATEGY),
              'census': {'decodedPrefixFrames': len(census), 'firstOrdinal': 0, 'lastOrdinal': len(census) - 1,
                         'frameChecksumsSha256': hashlib.sha256(encoded([r['checksum'] for r in census])).hexdigest(),
                         'planeChecksumsSha256': hashlib.sha256(encoded([r['planeChecksums'] for r in census])).hexdigest(),
                         'filterPtsSha256': hashlib.sha256(encoded([r['pts'] for r in census])).hexdigest(), 'pictureTypeCounts': dict(sorted(types.items())),
                         'keyFrameCount': len(keys), 'lastKeyFrameAtOrBeforeStart': max((n for n in keys if n <= first), default=None),
                         'extractionReproducedCensus': True, 'endOfStream': 'NOT_OBSERVED'},
              'probe': {'packetReadLimit': plan['endExclusive'] + LIMITS['probePacketMargin'], 'frameRecords': records, 'joinedFrames': len(probe),
                        'join': 'pict_type,key_frame,field-order,geometry,best-effort-equals-filter-pts-when-available'},
              'coverage': {'requestedStartOrdinal': first, 'requestedFrameCount': count, 'actualFirstOrdinal': first, 'actualLastOrdinal': last,
                           'actualFrameCount': count, 'selectionComplete': True, 'contiguous': True, 'decodedPrefixNotInspected': [0, first - 1] if first else None,
                           'outsideSelection': 'uninspected', 'sourceEndOfStream': 'UNKNOWN'},
              'frames': frames, 'previews': previews,
              'timing': {'streamTimeBase': plan['streamTimeBase'], 'sourceFirstRawPts': origin, 'primaryClock': 'ffprobe-frame-pts',
                         'adjacentIntervals': intervals, 'cadenceSummary': cadence, 'prefix': prefix_timing(probe), 'captureTime': 'UNKNOWN'},
              'duplicateGroups': [{'nativeSha256': k, 'ordinals': [first + i for i in v]} for k, v in groups.items() if len(v) > 1],
              'retained': {'header': record(NAMES['header'], header_raw), 'frameProbe': record(NAMES['frameProbe'], probe_raw),
                           'censusLog': record(NAMES['censusLog'], census_raw), 'extractLog': record(NAMES['extractLog'], extract_raw)},
              'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS)}
    require(len(encoded(report)) <= LIMITS['maxReportBytes'], 'Report exceeds its bound', 'video-window-report-limit')
    return report


def read_unchanged(path, maximum):
    """A bounded independent regular leaf that does not change while it is read (as F10.2)."""
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 <= before.st_size <= maximum, 'Input is not a bounded independent regular leaf')
        chunks, length = [], 0
        while True:
            part = os.read(fd, min(1048576, maximum + 1 - length))
            if not part:
                break
            chunks.append(part); length += len(part); require(length <= maximum, 'Retained input grew beyond its bound')
        after, current = os.fstat(fd), os.stat(path, follow_symlinks=False)
        identity = lambda row: (row.st_dev, row.st_ino, row.st_size, row.st_mtime_ns, row.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and length == before.st_size, 'Retained input changed during read')
        return b''.join(chunks)
    finally:
        os.close(fd)


def main():
    """argv: config header frame-probe census-log extract-log frame-000.raw .. preview-000.png .."""
    try:
        require(len(sys.argv) >= 8 and (len(sys.argv) - 6) % 2 == 0, 'Expected configuration, four retained observations, frames and stills')
        config, header, probe, census, extract = sys.argv[1:6]; count = (len(sys.argv) - 6) // 2
        config_value = json_value(read_unchanged(config, LIMITS['maxConfigBytes']), LIMITS['maxConfigBytes'])
        report = build_report(config_value, read_unchanged(header, LIMITS['maxHeaderBytes']), read_unchanged(probe, LIMITS['maxProbeBytes']),
                              read_unchanged(census, LIMITS['maxCensusLogBytes']), read_unchanged(extract, LIMITS['maxExtractLogBytes']),
                              [read_unchanged(p, LIMITS['maxNativeBytes']) for p in sys.argv[6:6 + count]],
                              [read_unchanged(p, LIMITS['maxPreviewBytes']) for p in sys.argv[6 + count:]])
        sys.stdout.buffer.write(encoded(report)); sys.stdout.buffer.flush()
    except (VideoWindowError, OSError, ValueError, KeyError, TypeError, ZeroDivisionError) as error:
        print(json.dumps({'code': getattr(error, 'code', 'video-window-child-failed'), 'message': str(error)[:1000]}, sort_keys=True), file=sys.stderr)
        raise SystemExit(2)


if __name__ == '__main__':
    main()
