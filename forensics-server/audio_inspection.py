"""Owned F10.1 exact decoded-audio observations; no editing/authenticity verdict.

The stdlib-only child receives retained PCM and bounded tool observations, never
the encoded original. Native decode/packing is performed by the existing Runner.
"""
import copy
import hashlib
import json
import math
import os
import pathlib
import re
import stat
import struct
import sys
import time
import zlib
from fractions import Fraction

METHOD = 'audio-inspection/v1'
SCHEMA = 'forensic-audio-inspection/v1'
INPUT_SCHEMA = 'forensic-audio-inspection-input/v1'
SCIENTIFIC_STATUS = 'DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT'
VERSION_OUTPUT = METHOD + '; owned stdlib-only exact decoded-audio measurements'
NAMES = {'header': 'command-01.stdout', 'frameProbe': 'command-02.stdout',
         'packetProbe': 'command-03.stdout', 'decoderLog': 'command-04.stderr',
         'prefixRaw': 'audio-01-prefix.raw', 'selectedRaw': 'audio-02-selected.raw',
         'preview': 'audio-03-preview.wav', 'config': 'audio-input.json', 'report': 'report.json'}
LIMITS = {'maxInputBytes': 134217728, 'maxChannels': 8, 'maxSampleRate': 192000,
          'maxSelectedSampleFrames': 262144, 'maxDecodedSampleFrames': 2880000,
          'maxDecodedSeconds': 60, 'maxNativeFrameSamples': 65536,
          'maxNativeFrameRecords': 16384, 'maxProbePackets': 16384,
          'maxPrefixBytes': 92160000, 'maxSelectedBytes': 8388608,
          'maxPreviewBytes': 8388688, 'maxHeaderBytes': 1048576,
          'maxFrameProbeBytes': 8388608, 'maxPacketProbeBytes': 4194304,
          'maxDecoderLogBytes': 4194304, 'maxReportBytes': 4194304,
          'maxConfigBytes': 131072, 'maxIntegerDigits': 256,
          'maxRunLocations': 32, 'maxStepLocations': 32,
          'maxScratchBytes': 268435456, 'maxRamBytes': 2147483648,
          'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
DECODER = {'ffmpegSha256': 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',
           'ffprobeSha256': '94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',
           'ffmpegVersionFirstLine': 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
           'ffprobeVersionFirstLine': 'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers',
           'byteOrder': 'little-endian'}
FORMATS = {'s16': ('s16le', 's16', 16, 32768), 's16p': ('s16le', 's16', 16, 32768),
           's32': ('s32le', 's32', 32, 2147483648), 's32p': ('s32le', 's32', 32, 2147483648),
           'flt': ('f32le', 'flt', 32, 2 ** 149), 'fltp': ('f32le', 'flt', 32, 2 ** 149)}
INFERENCES = {key: 'UNKNOWN' for key in ('editedAudio', 'speakerIdentity', 'voiceCloning',
              'authenticity', 'physicalClipping', 'captureTime', 'captureAvSynchronization',
              'missingAudioCause', 'wholeRecordingVerification')}
LIMITATIONS = [
    'Measurements describe a bounded native decoder-output sample window, not the whole recording or physical capture samples.',
    'Container duration, rate, sample depth, channel names and codec-delay information are retained declarations, not independently verified acquisition facts.',
    'Digital zeros, endpoint/full-volume values and adjacent sample steps do not establish editing, analog clipping, speaker identity, voice cloning or authenticity.',
    'Source frame PTS, best-effort timestamps, DTS, source-filter PTS, packed-filter PTS and cumulative sample ordinals remain distinct; capture time is UNKNOWN.',
    'Adler-32 checks execution consistency of complete native frame planes; cryptographic retained-byte identities use SHA-256. Neither establishes acquisition authenticity.',
    'WAV is a separately identified display derivative with byte-identical selected PCM; playback concatenates decoder-output samples and does not fill timestamp gaps.',
    'Optional first-observed packet PTS difference is not first audible alignment, physical A/V synchronization or an editing verdict.',
    'No seeking, sample-rate conversion, scalar precision change, channel remapping, gain, padding, silence correction, classifier or fitted threshold is used.',
]


class AudioInspectionError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='audio-observation-refused'):
    if not ok:
        raise AudioInspectionError(code, message)


def closed(value, keys, name):
    require(type(value) is dict and set(value) == set(keys), name + ' has missing/unknown fields')
    return value


def integer(value, low, high):
    require(type(value) is int and low <= value <= high, 'Integer exceeds the fixed audio domain')
    return value


def rational(value, denominator=None):
    value = Fraction(value, denominator) if denominator is not None else Fraction(value)
    require(max(len(str(value.numerator)), len(str(value.denominator))) <= 256, 'Exact rational exceeds integer budget')
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def fraction(value):
    return None if value is None else Fraction(int(value['numerator']), int(value['denominator']))


def validate_policy(value):
    closed(value, ('version', 'streamIndex', 'startSample', 'sampleCount', 'videoStreamIndex'), 'Audio policy')
    require(value['version'] == METHOD, 'Unsupported audio method')
    integer(value['streamIndex'], 0, 31); integer(value['startSample'], 0, 2879998)
    integer(value['sampleCount'], 2, 262144)
    if value['videoStreamIndex'] is not None:
        integer(value['videoStreamIndex'], 0, 31)
        require(value['videoStreamIndex'] != value['streamIndex'], 'Audio/video stream indices must differ')
    require(value['startSample'] + value['sampleCount'] <= 2880000, 'Requested sample end exceeds prefix limit')
    return value


def source_record():
    path = pathlib.Path(__file__).resolve(); raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, script_record):
    require(script_record == source_record(), 'Audio owned-source pin differs')
    require(type(template) is dict and all(k in template for k in ('executable', 'readFiles', 'readDirs')), 'Missing pinned Python recipe')
    excluded = {template[k]['path'] for k in ('script', 'library') if isinstance(template.get(k), dict)}
    tool = {key: copy.deepcopy(template[key]) for key in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:
            tool[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    tool.update(script=dict(script_record), versionOutput=VERSION_OUTPUT)
    return tool


def json_value(raw, maximum=4194304):
    require(type(raw) is bytes and 0 < len(raw) <= maximum, 'Retained JSON exceeds byte budget')
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'Duplicate JSON key'); result[key] = value
        return result
    def floating(text):
        value = float(text)
        require(math.isfinite(value) and not (value == 0 and text.startswith('-')), 'Nonfinite/negative-zero JSON')
        return value
    def integral(text):
        require(text != '-0', 'Negative-zero JSON')
        return int(text)
    return json.loads(raw.decode('utf8'), object_pairs_hook=pairs, parse_float=floating,
                      parse_int=integral,
                      parse_constant=lambda _: require(False, 'Nonfinite JSON'))


def encoded(value):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode('utf8')
    require(len(raw) <= LIMITS['maxReportBytes'], 'Audio report exceeds fixed output budget')
    return raw


def record(name, raw):
    return {'basename': name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def tick(value):
    if value is None or value in ('N/A', 'NOPTS', 'AV_NOPTS_VALUE'):
        return None
    require(type(value) in (int, str) and re.fullmatch(r'0|-?[1-9][0-9]{0,18}', str(value)) is not None,
            'Unsupported exact timestamp')
    value = int(value)
    require(-(2 ** 63) < value <= 2 ** 63 - 1, 'Timestamp outside signed native domain')
    return str(value)


def time_base(value):
    if value in (None, 'N/A', '0/0'):
        return None
    require(type(value) is str and re.fullmatch(r'[1-9][0-9]*/[1-9][0-9]*', value), 'Invalid observed timebase')
    result = Fraction(value)
    require(max(result.numerator, result.denominator) <= 2147483647, 'Timebase exceeds native domain')
    return rational(result)


def clock(pts, base, **extras):
    raw = tick(pts)
    return {**extras, 'rawPts': raw, 'timeBase': base,
            'presentationTime': rational(int(raw) * fraction(base)) if raw is not None and base is not None else None}


def declaration(value):
    if value is None:
        return None
    require(type(value) in (str, int) and 0 < len(str(value)) <= 4096, 'Declaration exceeds bounded text domain')
    return str(value)


def layout(value, channels):
    if value is None or value == 'unknown' or re.fullmatch(r'[0-9]+ channels?', str(value)):
        return None
    require(type(value) is str and 0 < len(value) <= 4096 and '\n' not in value, 'Invalid native channel layout')
    return value


def selected_streams(header, policy):
    streams = header.get('streams')
    require(type(streams) is list and len(streams) <= 64, 'Unbounded or missing stream inventory')
    audio = [s for s in streams if s.get('index') == policy['streamIndex'] and s.get('codec_type') == 'audio']
    require(len(audio) == 1, 'Selected absolute stream is not exactly one audio stream', 'unsupported-audio-stream')
    video = None
    if policy['videoStreamIndex'] is not None:
        candidates = [s for s in streams if s.get('index') == policy['videoStreamIndex'] and s.get('codec_type') == 'video']
        require(len(candidates) == 1, 'Selected optional absolute stream is not video', 'unsupported-audio-stream')
        video = candidates[0]
    return audio[0], video


def prefix_plan(header, frame_probe, policy):
    validate_policy(policy); audio, _ = selected_streams(header, policy)
    fmt = audio.get('sample_fmt'); channels = audio.get('channels')
    require(fmt in FORMATS, 'Native audio scalar format is unsupported', 'unsupported-audio-format')
    rate_text = audio.get('sample_rate')
    require(type(rate_text) is str and re.fullmatch('[1-9][0-9]*', rate_text), 'Unknown declared audio sample rate')
    rate = integer(int(rate_text), 1, 192000); integer(channels, 1, 8)
    frames = frame_probe.get('frames')
    require(type(frames) is list and 0 < len(frames) <= 16384, 'Missing/excessive bounded frame observations')
    end = policy['startSample'] + policy['sampleCount']; total = 0; retained = []
    first_layout = layout(audio.get('channel_layout'), channels)
    for index, frame in enumerate(frames):
        require(frame.get('media_type') == 'audio' and frame.get('stream_index') == policy['streamIndex'], 'Frame probe stream identity differs')
        count = integer(frame.get('nb_samples'), 1, 65536)
        require(frame.get('sample_fmt') == fmt and frame.get('channels') == channels
                and layout(frame.get('channel_layout'), channels) == first_layout,
                'Native frame format/rate/channel layout changes', 'unsupported-audio-format')
        if 'sample_rate' in frame:
            require(str(frame['sample_rate']) == str(rate), 'Native sample rate changes', 'unsupported-audio-format')
        retained.append(frame); total += count
        if total >= end:
            break
    require(total >= end, 'Requested sample window is unavailable within observed prefix', 'audio-incomplete-coverage')
    require(total <= min(2880000, 60 * rate), 'Complete covering frame exceeds prefix bound', 'audio-prefix-limit')
    stored, packed, bits, scale = FORMATS[fmt]
    return {'nativeSampleFormat': fmt, 'storedSampleFormat': stored, 'packedFormat': packed,
            'scalarBits': bits, 'sampleRate': rate, 'channelCount': channels,
            'channelLayout': first_layout, 'scalarScaleDenominator': str(scale),
            'frameCount': len(retained), 'sampleCount': total, 'byteLength': total * channels * (bits // 8)}


def probe_arguments(stage, path, policy):
    validate_policy(policy)
    common = ['-v', 'error', '-threads', '1', '-max_alloc', '67108864', '-protocol_whitelist', 'file,pipe']
    if stage == 'header':
        return common + ['-show_format', '-show_streams', '-of', 'json', str(path)]
    if stage == 'frames':
        return common + ['-select_streams', str(policy['streamIndex']), '-read_intervals', '%+#16384', '-show_frames',
                         '-show_entries', 'frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout', '-of', 'json', str(path)]
    require(stage == 'packets', 'Unknown source-owned audio probe stage')
    return common + ['-read_intervals', '%+#16384', '-show_packets', '-show_entries',
                     'packet=stream_index,pts,dts,duration', '-of', 'json', str(path)]


def decode_arguments(path, output, policy, plan):
    validate_policy(policy)
    fmt = plan['nativeSampleFormat']; require(fmt in FORMATS, 'Unsupported packing format')
    packed = FORMATS[fmt][1]
    filter_ = 'ashowinfo@native'
    if fmt.endswith('p'):
        # Only the scalar packing changes. No user/metadata text enters filters.
        filter_ += ',aresample=osf=%s:async=0:dither_method=0' % packed
    filter_ += ',ashowinfo@packed'
    codec = {'s16': 'pcm_s16le', 's32': 'pcm_s32le', 'flt': 'pcm_f32le'}[packed]
    return ['-nostdin', '-hide_banner', '-y', '-v', 'verbose', '-xerror', '-err_detect', 'explode',
            '-max_alloc', '67108864', '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1',
            '-copyts', '-noauto_conversion_filters', '-guess_layout_max', '0', '-protocol_whitelist', 'file,pipe',
            '-i', str(path), '-map', '0:' + str(policy['streamIndex']), '-vn', '-sn', '-dn',
            '-af', filter_, '-frames:a', str(plan['frameCount']), '-c:a', codec, '-threads:a', '1',
            '-sample_fmt', packed, '-f', plan['storedSampleFormat'], str(output)]


def parse_decoder_log(raw):
    require(type(raw) is bytes and 0 < len(raw) <= LIMITS['maxDecoderLogBytes'], 'Missing/excessive decoder observations')
    text = raw.decode('utf8', errors='strict')
    rows = {'native': [], 'packed': []}; bases = []
    source_pattern = re.compile(r'\[graph_[^\]]+\]\s+tb:([0-9]+/[0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)')
    row_pattern = re.compile(r'\[ashowinfo@(native|packed) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[([^\]]*)\]')
    for line in text.splitlines():
        source = source_pattern.search(line)
        if source:
            bases.append((time_base(source[1]), source[2], int(source[3]), source[4]))
        row = row_pattern.search(line)
        if row:
            values = row.groups(); checksums = values[9].split()
            require(all(re.fullmatch('[0-9A-Fa-f]{8}', v) for v in checksums), 'Malformed native plane checksum')
            rows[values[0]].append({'ordinal': int(values[1]), 'pts': tick(values[2]), 'format': values[3],
                                   'channels': int(values[4]), 'layout': layout(values[5], int(values[4])),
                                   'rate': int(values[6]), 'count': int(values[7]), 'checksum': values[8].upper(),
                                   'planes': [v.upper() for v in checksums]})
    # An absent clock is UNKNOWN, never borrowed from probe or sample rate.
    # Ambiguous graph reconfiguration cannot authorize a clock association.
    require(len(bases) <= 1, 'Ambiguous/reconfigured audio buffer-source clock')
    return rows, bases[0] if bases else None


def checksums(data, channels, scalar_bytes, planar):
    if not planar:
        planes = [data]
    else:
        stride = channels * scalar_bytes
        planes = [b''.join(data[offset:offset + scalar_bytes] for offset in range(c * scalar_bytes, len(data), stride))
                  for c in range(channels)]
    combined = 0; result = []
    for plane in planes:
        result.append('%08X' % (zlib.adler32(plane, 0) & 0xffffffff))
        combined = zlib.adler32(plane, combined)
    return '%08X' % (combined & 0xffffffff), result


def interval(a, b, count, rate):
    expected = Fraction(count, rate)
    left, right = fraction(a['presentationTime']), fraction(b['presentationTime'])
    if left is None or right is None:
        return {'deltaSeconds': None, 'expectedSeconds': rational(expected), 'residualSeconds': None, 'classification': 'UNKNOWN'}
    delta = right - left; residual = delta - expected
    return {'deltaSeconds': rational(delta), 'expectedSeconds': rational(expected), 'residualSeconds': rational(residual),
            'classification': 'AGREES' if residual == 0 else 'GAP' if residual > 0 else 'OVERLAP'}


def native_frames(plan, probe, audio, log, prefix, check=lambda: None):
    rows, source = parse_decoder_log(log)
    require(len(rows['native']) == len(rows['packed']) == plan['frameCount'], 'Observed/encoded frame count mismatch', 'audio-native-identity')
    if source:
        require(source[1] == plan['nativeSampleFormat'] and source[2] == plan['sampleRate']
                and layout(source[3], plan['channelCount']) == plan['channelLayout'], 'Buffer source format/domain differs')
    base = time_base(audio.get('time_base')); frames = []; start = 0
    c = plan['channelCount']; scalar_bytes = plan['scalarBits'] // 8; stride = c * scalar_bytes
    require(len(prefix) == plan['byteLength'], 'Serialized prefix length differs from complete native observations', 'audio-native-identity')
    for i in range(plan['frameCount']):
        check(); observed = probe['frames'][i]; native = rows['native'][i]; packed = rows['packed'][i]
        count = observed['nb_samples']; raw = prefix[start * stride:(start + count) * stride]
        for row, fmt in ((native, plan['nativeSampleFormat']), (packed, plan['packedFormat'])):
            require(row['ordinal'] == i and row['format'] == fmt and row['count'] == count
                    and row['rate'] == plan['sampleRate'] and row['channels'] == c
                    and row['layout'] == plan['channelLayout'], 'Native/packed frame metadata differs', 'audio-native-identity')
            digest, planes = checksums(raw, c, scalar_bytes, fmt.endswith('p'))
            require((row['checksum'], row['planes']) == (digest, planes), 'Retained scalar bits differ from native frame checksums', 'audio-native-identity')
        probe_clock = clock(observed.get('pts'), base, bestEffortTimestamp=tick(observed.get('best_effort_timestamp')), packetDts=tick(observed.get('pkt_dts')))
        frames.append({'frameOrdinal': i, 'probeFrameOrdinal': i, 'firstSampleOrdinal': start, 'sampleCount': count,
                       'nativeSampleFormat': plan['nativeSampleFormat'], 'packedSampleFormat': plan['packedFormat'],
                       'sampleRate': plan['sampleRate'], 'channelCount': c, 'channelLayout': plan['channelLayout'],
                       'probeClock': probe_clock, 'sourceFilterClock': clock(native['pts'], source[0] if source else None),
                       'packedFilterClock': clock(packed['pts'], None),
                       'nativeChecksum': native['checksum'], 'nativePlaneChecksums': native['planes'],
                       'packedChecksum': packed['checksum'], 'packedPlaneChecksums': packed['planes'],
                       'prefixByteOffset': start * stride, 'prefixByteLength': len(raw)})
        start += count
    return frames


def timing_and_selection(frames, policy, rate, stride):
    first = policy['startSample']; end = first + policy['sampleCount']; parts = []; selected_bytes = 0
    for frame in frames:
        start = frame['firstSampleOrdinal']; stop = start + frame['sampleCount']
        left, right = max(first, start), min(end, stop)
        if left < right:
            length = (right - left) * stride
            parts.append({'sourceFrameOrdinal': frame['frameOrdinal'], 'firstSelectedSampleOrdinal': left,
                          'offsetInSourceFrame': left - start, 'sampleCount': right - left,
                          'prefixByteOffset': left * stride, 'selectedByteOffset': selected_bytes, 'byteLength': length})
            selected_bytes += length
    require(parts and sum(p['sampleCount'] for p in parts) == policy['sampleCount'], 'Selection is incomplete')
    intervals = [{'fromFrameOrdinal': a['frameOrdinal'], 'toFrameOrdinal': b['frameOrdinal'],
                  'probe': interval(a['probeClock'], b['probeClock'], a['sampleCount'], rate),
                  'sourceFilter': interval(a['sourceFilterClock'], b['sourceFilterClock'], a['sampleCount'], rate)}
                 for a, b in zip(frames, frames[1:])]
    def selected_time(part, which, end=False):
        value = fraction(frames[part['sourceFrameOrdinal']][which]['presentationTime'])
        return None if value is None else value + Fraction(part['offsetInSourceFrame'] + (part['sampleCount'] if end else 0), rate)
    a = selected_time(parts[0], 'probeClock'); b = selected_time(parts[-1], 'probeClock', True)
    c = selected_time(parts[0], 'sourceFilterClock'); d = selected_time(parts[-1], 'sourceFilterClock', True)
    probe_origin = fraction(frames[0]['probeClock']['presentationTime']); filter_origin = fraction(frames[0]['sourceFilterClock']['presentationTime'])
    maybe = lambda v: None if v is None else rational(v)
    timing = {'primaryPts': 'ffprobe-frame-pts;no-best-effort-or-dts-substitution',
              'sourceFilterPts': 'ffmpeg-source-filter-pts;observed-buffer-source-timebase',
              'packedFilterPts': 'separately-recorded;not-a-source-clock-substitute',
              'sampleOrder': 'continuous-decoder-output-sample-order-from-source-start',
              'sourceProbeOrigin': maybe(probe_origin), 'sourceFilterOrigin': maybe(filter_origin),
              'frameIntervals': intervals,
              'selected': {'probeStart': maybe(a), 'probeEndExclusive': maybe(b), 'filterStart': maybe(c), 'filterEndExclusive': maybe(d),
                           'sourceRelativeProbeStart': maybe(a - probe_origin) if a is not None and probe_origin is not None else None,
                           'sourceRelativeFilterStart': maybe(c - filter_origin) if c is not None and filter_origin is not None else None,
                           'occupiedDurationSeconds': rational(policy['sampleCount'], rate), 'captureTime': 'UNKNOWN'}}
    return parts, timing


def scalar_q(data, offset, fmt):
    if fmt.startswith('s16'):
        return struct.unpack_from('<h', data, offset)[0], False
    if fmt.startswith('s32'):
        return struct.unpack_from('<i', data, offset)[0], False
    bits = struct.unpack_from('<I', data, offset)[0]; exponent = (bits >> 23) & 255; mantissa = bits & 0x7fffff
    require(exponent != 255, 'Nonfinite selected float32 sample', 'audio-nonfinite-sample')
    q = mantissa if exponent == 0 else (0x800000 + mantissa) << (exponent - 1)
    return (-q if bits >> 31 else q), bits == 0x80000000


def measure_channels(selected, native, policy, frames, timing, check=lambda: None):
    n = policy['sampleCount']; first = policy['startSample']; c = native['channelCount']; b = native['scalarBits'] // 8
    fmt = native['nativeSampleFormat']; d = int(native['scalarScaleDenominator']); floating = fmt.startswith('flt')
    require(len(selected) == n * c * b, 'Selected raw does not match declared native sample dimensions')
    boundaries = {f['firstSampleOrdinal']: i for i, f in enumerate(frames) if i}
    results = []
    for channel in range(c):
        values = []; negative_zero = 0
        for i in range(n):
            if i % 8192 == 0:check()
            q, neg = scalar_q(selected, (i * c + channel) * b, fmt); values.append(q); negative_zero += neg
        total = sum(values); squares = sum(v * v for v in values); zero_count = sum(v == 0 for v in values)
        runs = []; run_count = longest = 0; i = 0
        while i < n:
            if values[i] != 0:i += 1; continue
            start = i
            while i < n and values[i] == 0:i += 1
            run_count += 1; longest = max(longest, i - start)
            if len(runs) < 32:runs.append({'startSampleOrdinal': first + start, 'sampleCount': i - start,
                                          'openAtWindowStart': start == 0, 'openAtWindowEnd': i == n})
        maximum = max(abs(b_ - a_) for a_, b_ in zip(values, values[1:])); locations = []; occurrences = 0
        for i in range(n - 1):
            if abs(values[i + 1] - values[i]) != maximum:continue
            occurrences += 1
            if len(locations) < 32:
                ordinal = first + i + 1; boundary = boundaries.get(ordinal)
                relation = timing['frameIntervals'][boundary - 1]['sourceFilter']['classification'] if boundary is not None else 'SAME_NATIVE_FRAME'
                locations.append({'fromSampleOrdinal': ordinal - 1, 'toSampleOrdinal': ordinal,
                                  'crossesAVFrameBoundary': boundary is not None, 'timestampRelation': relation})
        limits = {'integerMinimumCodeCount': None if floating else sum(v == -d for v in values),
                  'integerMaximumCodeCount': None if floating else sum(v == d - 1 for v in values),
                  'floatMinusOneCount': sum(v == -d for v in values) if floating else None,
                  'floatPlusOneCount': sum(v == d for v in values) if floating else None,
                  'floatBeyondMinusOneCount': sum(v < -d for v in values) if floating else None,
                  'floatBeyondPlusOneCount': sum(v > d for v in values) if floating else None,
                  'interpretation': 'digital-code-or-full-volume-observations;physical-clipping-UNKNOWN'}
        mean_square = Fraction(squares, n * d * d)
        result = {'channelIndex': channel, 'channelLabel': native['channelLabels'][channel], 'sampleCount': n,
                  'scaleDenominator': str(d), 'minimumQ': str(min(values)), 'maximumQ': str(max(values)),
                  'sumQ': str(total), 'sumSquaresQ': str(squares), 'zeroCount': zero_count, 'negativeZeroCount': negative_zero,
                  'zeroFraction': rational(zero_count, n), 'zeroRuns': {'count': run_count, 'longestSampleCount': longest,
                      'firstLocations': runs, 'locationsTruncated': run_count > len(runs)}, 'digitalLimits': limits,
                  'peakExact': rational(max(abs(min(values)), abs(max(values))), d), 'meanExact': rational(total, n * d),
                  'meanSquareExact': rational(mean_square), 'rmsApprox': math.sqrt(float(mean_square)),
                  'rmsInterpretation': 'approximate-sqrt-of-exact-mean-square;not-acoustic-level',
                  'maximumStep': {'pairCount': n - 1, 'maximumQ': str(maximum), 'maximumExact': rational(maximum, d),
                      'occurrenceCount': occurrences, 'firstLocations': locations, 'locationsTruncated': occurrences > len(locations),
                      'interpretation': 'adjacent-decoder-output-sample-difference;cause-UNKNOWN'}}
        require(all(len(result[k]) <= 256 for k in ('minimumQ', 'maximumQ', 'sumQ', 'sumSquaresQ')), 'Exact integer exceeds bound')
        results.append(result)
    return results


def packet_alignment(header, packet_probe, policy):
    audio, video = selected_streams(header, policy); packets = packet_probe.get('packets')
    require(type(packets) is list and len(packets) <= 16384, 'Excessive/missing bounded packet observations')
    def first(stream):
        if stream is None:return None
        base = time_base(stream.get('time_base'))
        for ordinal, packet in enumerate(packets):
            if packet.get('stream_index') == stream['index']:
                raw = tick(packet.get('pts')); dts = tick(packet.get('dts'))
                return {'streamIndex': stream['index'], 'demuxOrdinal': ordinal, 'rawPts': raw, 'rawDts': dts,
                        'durationDeclaration': tick(packet.get('duration')), 'timeBase': base,
                        'presentationTime': rational(int(raw) * fraction(base)) if raw is not None and base is not None else None,
                        'decodeTime': rational(int(dts) * fraction(base)) if dts is not None and base is not None else None}
        return None
    a = first(audio); v = first(video)
    available = a is not None and v is not None and a['presentationTime'] is not None and v['presentationTime'] is not None
    return {'status': 'AVAILABLE' if available else 'UNAVAILABLE',
            'reason': None if available else 'Explicit video selection or first-observed packet PTS/timebase unavailable within bounded initial sample',
            'audioStreamIndex': policy['streamIndex'], 'videoStreamIndex': policy['videoStreamIndex'],
            'firstAudioPacket': a, 'firstVideoPacket': v,
            'deltaSeconds': rational(fraction(a['presentationTime']) - fraction(v['presentationTime'])) if available else None,
            'observedPacketCount': len(packets), 'completeSource': False,
            'basis': 'first-observed-demuxed-packet-pts;not-audible-or-capture-synchronization'}


def declarations(header, policy):
    a, v = selected_streams(header, policy); container = header.get('format', {})
    def declared(stream, mapping):
        return {target: declaration(stream.get(source)) for target, source in mapping.items()}
    audio = declared(a, {'codecName':'codec_name', 'codecLongName':'codec_long_name', 'sampleFormat':'sample_fmt',
                        'sampleRate':'sample_rate', 'channelLayout':'channel_layout', 'bitsPerRawSample':'bits_per_raw_sample',
                        'timeBase':'time_base', 'startPts':'start_pts', 'startTime':'start_time', 'durationTs':'duration_ts',
                        'duration':'duration', 'nbFrames':'nb_frames'})
    audio.update(streamIndex=policy['streamIndex'], channels=a.get('channels'), bitsPerSample=a.get('bits_per_sample'))
    video = None if v is None else {'streamIndex':policy['videoStreamIndex'], **declared(v, {'codecName':'codec_name',
             'timeBase':'time_base', 'startPts':'start_pts', 'startTime':'start_time', 'durationTs':'duration_ts', 'duration':'duration', 'nbFrames':'nb_frames'})}
    return {'container': declared(container, {'formatName':'format_name', 'startTime':'start_time', 'duration':'duration', 'size':'size'}),
            'audio': audio, 'video': video, 'interpretation':'retained-tool-declarations;not-independent-duration-count-or-capture-verification'}


def make_wav(selected, native, sample_count):
    c = native['channelCount']; bits = native['scalarBits']; rate = native['sampleRate']; block = c * (bits // 8)
    require(len(selected) == sample_count * block and len(selected) <= 8388608, 'WAV native dimensions differ')
    guid = bytes.fromhex('0300000000001000800000aa00389b71' if native['nativeSampleFormat'].startswith('flt') else '0100000000001000800000aa00389b71')
    header = b'RIFF' + struct.pack('<I', 72 + len(selected)) + b'WAVEfmt ' + struct.pack('<IHHIIHHHHI', 40, 65534, c, rate, rate * block, block, bits, 22, bits, 0) + guid
    header += b'fact' + struct.pack('<II', 4, sample_count) + b'data' + struct.pack('<I', len(selected))
    require(len(header) == 80, 'Canonical WAV header length differs')
    return header + selected


def build_report(config, prefix, header_raw, frame_raw, packet_raw, log_raw, check=lambda: None):
    closed(config, ('schema', 'input', 'policy', 'decoder', 'methodSourceSha256'), 'Audio child config')
    require(config['schema'] == INPUT_SCHEMA and config['decoder'] == DECODER, 'Audio schema/native pins differ')
    source = closed(config['input'], ('evidenceId', 'sha256', 'byteLength'), 'Audio original identity')
    require(type(source['evidenceId']) is str and re.fullmatch(r'[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', source['evidenceId'])
            and re.fullmatch('[a-f0-9]{64}', source['sha256']) and type(config['methodSourceSha256']) is str
            and re.fullmatch('[a-f0-9]{64}', config['methodSourceSha256']), 'Missing exact source/method identity')
    integer(source['byteLength'], 1, 134217728); policy = validate_policy(config['policy'])
    header = json_value(header_raw, 1048576); probe = json_value(frame_raw, 8388608); packets = json_value(packet_raw, 4194304)
    plan = prefix_plan(header, probe, policy); audio, _ = selected_streams(header, policy)
    frames = native_frames(plan, probe, audio, log_raw, prefix, check)
    native = {key: value for key, value in plan.items() if key not in ('packedFormat', 'frameCount', 'sampleCount', 'byteLength')}
    native.update(channelLabels=[None] * plan['channelCount'], channelOrder='native-decoder-order', byteOrder='little-endian', conversion='same-width-native-to-packed-le/v1')
    stride = plan['channelCount'] * (plan['scalarBits'] // 8)
    start = policy['startSample']; count = policy['sampleCount']; selected = prefix[start * stride:(start + count) * stride]
    parts, timing = timing_and_selection(frames, policy, plan['sampleRate'], stride)
    channels = measure_channels(selected, native, policy, frames, timing, check)
    wav = make_wav(selected, native, count)
    retained = {key: record(NAMES[key], raw) for key, raw in [('header',header_raw),('frameProbe',frame_raw),('packetProbe',packet_raw),('decoderLog',log_raw),('prefixRaw',prefix),('selectedRaw',selected)]}
    recipe = {'version':'audio-inspection-command-recipe/v1', 'tools':['ffprobe','ffprobe','ffprobe','ffmpeg','audio_inspection'],
              'sourceDecode':'continuous-from-source-start;complete-bounded-prefix;no-seek', 'sourceTimestampPolicy':'copyts;no-start_at_zero;source-filter-clock-retained',
              'implicitConversionFilters':False, 'packing':'planar-to-packed-same-width-rate-channel-order' if plan['nativeSampleFormat'].endswith('p') else 'packed-native-no-scalar-conversion',
              'padding':'none', 'sampleRateConversion':'none', 'precisionConversion':'none', 'channelRemapping':'none',
              'decoderChecksum':'ashowinfo-adler32-seed-zero;whole-native-planes;not-cryptographic-acquisition-proof'}
    result = {'schema':SCHEMA, 'method':METHOD, 'methodSourceSha256':config['methodSourceSha256'], 'applicability':'APPLICABLE', 'reason':None,
              'scientificStatus':SCIENTIFIC_STATUS, 'input':copy.deepcopy(source), 'policy':copy.deepcopy(policy), 'decoder':dict(DECODER),
              'declarations':declarations(header,policy), 'native':native, 'retained':retained,
              'coverage':{'requestedStartSample':start,'requestedSampleCount':count,'actualStartSample':start,'actualSampleCount':count,
                          'decodedPrefixStartSample':0,'decodedPrefixEndSampleExclusive':plan['sampleCount'],'decodedPrefixAVFrameCount':len(frames),
                          'selectionComplete':True,'sourceEndOfStream':'UNKNOWN','outsideSelection':'uninspected','prefixObservation':'identity-and-timing-only;not-selected-sample-measurements'},
              'frames':frames,'selectionMap':parts,'channels':channels,'timing':timing,'packetAlignment':packet_alignment(header,packets,policy),
              'preview':{**record(NAMES['preview'],wav),'container':'RIFF/WAVE_FORMAT_EXTENSIBLE',
                         'scalarSubFormat':'IEEE_FLOAT' if plan['nativeSampleFormat'].startswith('flt') else 'PCM_INTEGER',
                         'sampleRate':plan['sampleRate'],'channelCount':plan['channelCount'],'scalarBits':plan['scalarBits'],
                         'channelMask':0,'dataOffset':80,'dataByteLength':len(selected),'dataSha256':retained['selectedRaw']['sha256'],
                         'sourceSelectedSha256':retained['selectedRaw']['sha256'],'displayOnly':True,'conversion':'byte-identical-selected-pcm-wav-wrapper/v1',
                         'timing':'concatenated-decoder-output-samples;timestamp-gaps-not-filled'},
              'commandRecipe':recipe,'inferences':dict(INFERENCES),'limits':dict(LIMITS),'limitations':list(LIMITATIONS)}
    check(); encoded(result)
    return result, selected, wav


def read_unchanged(path, maximum, check):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 <= before.st_size <= maximum, 'Input is not a bounded independent regular leaf')
        chunks = []; length = 0
        while True:
            check(); part = os.read(fd, min(1048576, maximum + 1 - length))
            if not part:break
            chunks.append(part); length += len(part); require(length <= maximum, 'Retained input grew beyond byte ceiling')
        after = os.fstat(fd); current = os.stat(path, follow_symlinks=False)
        identity = lambda row:(row.st_dev,row.st_ino,row.st_size,row.st_mtime_ns,row.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and length == before.st_size, 'Retained input changed during read')
        return b''.join(chunks)
    finally:os.close(fd)


def write_output(directory, name, raw):
    # Runner preallocates these exact leaves; the child requires no read grant
    # for its outputs and hashes its in-memory bytes before writing them.
    fd = os.open(pathlib.Path(directory) / name, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        st = os.fstat(fd); require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, 'Output is not a preallocated regular leaf')
        view = memoryview(raw)
        while view:
            written = os.write(fd, view); require(written > 0, 'Short native output write'); view = view[written:]
    finally:os.close(fd)


def main():
    try:
        require(len(sys.argv) == 8, 'Expected prefix,config,header,frames,packets,decoderlog,outputs')
        deadline = time.monotonic() + 120
        def check():require(time.monotonic() <= deadline, 'Audio child wall budget exhausted', 'audio-timeout')
        raw = [read_unchanged(path, maximum, check) for path,maximum in zip(sys.argv[1:7], (92160000,131072,1048576,8388608,4194304,4194304))]
        config = json_value(raw[1],131072)
        require(config.get('methodSourceSha256') == source_record()['sha256'], 'Owned measurement script differs from frozen child input')
        result, selected, wav = build_report(config, raw[0], *raw[2:], check)
        write_output(sys.argv[7], NAMES['selectedRaw'], selected); write_output(sys.argv[7], NAMES['preview'], wav)
        check(); sys.stdout.buffer.write(encoded(result))
    except (AudioInspectionError,OSError,ValueError,KeyError,TypeError,ZeroDivisionError,OverflowError) as error:
        print(json.dumps({'code':getattr(error,'code','audio-child-failed'),'message':str(error)[:1000]},sort_keys=True),file=sys.stderr)
        raise SystemExit(2)


if __name__ == '__main__':
    main()
