"""Owned F10.2 exact decoded-audio window observations beyond F10.1's decoded-prefix bound; no editing/authenticity verdict.

The selected stream is decoded twice from source start and never seeked:
  census      every native decoder-output frame (ordinal, sample count, Adler-32 of its packed scalars) and the SHA-256
              of the whole decoded PCM stream; no samples are retained
  extraction  only the whole native frames that cover the requested window, selected by decoder-output frame ordinal
The stdlib-only child (this file run as a script) receives the retained observations and covering frames, never the
encoded original. It proves the extracted frames are census frames K..M (count, order, sample counts and checksums),
places the window at its exact cumulative decoder-output sample ordinal, slices and measures it. Only PCM RIFF/WAVE,
which has no decoder delay, priming or padding, is accepted; any other codec or container is refused because exact
decoder-output coordinates are not established for it.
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
import zlib
from fractions import Fraction

METHOD = 'audio-window-inspection/v1'
SCHEMA = 'forensic-audio-window-inspection/v1'
INPUT_SCHEMA = 'forensic-audio-window-inspection-input/v1'
SCIENTIFIC_STATUS = 'DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT'
VERSION_OUTPUT = METHOD + '; owned stdlib-only exact late decoded-audio window measurements'
NAMES = {'header': 'command-01.stdout', 'censusLog': 'command-02.stderr', 'censusHash': 'audio-01-census.sha256',
         'extractLog': 'command-03.stderr', 'coveringRaw': 'audio-02-covering.raw', 'selectedRaw': 'audio-03-selected.raw',
         'preview': 'audio-04-preview.wav', 'config': 'audio-window-input.json', 'report': 'report.json'}
LIMITS = {'maxInputBytes': 134217728, 'maxChannels': 8, 'maxSampleRate': 192000,
          'maxSelectedSampleFrames': 262144, 'maxDecodedSampleFrames': 172800000,
          'maxNativeFrameSamples': 65536, 'maxCensusFrames': 262144, 'maxCoveringSampleFrames': 393216,
          'maxHeaderBytes': 1048576, 'maxCensusLogBytes': 67108864, 'maxExtractLogBytes': 4194304,
          'maxCoveringBytes': 12582912, 'maxSelectedBytes': 8388608, 'maxPreviewBytes': 8388688,
          'maxReportBytes': 4194304, 'maxConfigBytes': 131072, 'maxRunLocations': 32, 'maxStepLocations': 32,
          'maxScratchBytes': 268435456, 'maxRamBytes': 2147483648, 'threads': 1, 'timeoutSeconds': 120, 'gpu': False}
DECODER = {'ffmpegSha256': 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88',
           'ffprobeSha256': '94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c',
           'ffmpegVersionFirstLine': 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers',
           'ffprobeVersionFirstLine': 'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers',
           'byteOrder': 'little-endian'}
# Source PCM codec -> (decoder-output sample format, stored raw format, scalar bits, scale denominator, source bits)
PCM = {'pcm_s16le': ('s16', 's16le', 16, 32768, 16), 'pcm_s24le': ('s32', 's32le', 32, 2147483648, 24),
       'pcm_s32le': ('s32', 's32le', 32, 2147483648, 32)}
STRATEGY = {'coordinate': 'continuous-decoder-output-sample-ordinal-from-source-start', 'seek': 'none',
            'census': 'whole-selected-stream-decode;ashowinfo-adler32-seed-zero-per-native-frame;sha256-of-all-decoded-pcm;no-samples-retained',
            'extraction': 'second-decode-from-source-start;aselect-by-decoder-frame-ordinal;whole-covering-frames',
            'reconciliation': 'extracted-frame-count-order-sample-counts-and-adler32-equal-census;window-offset-from-cumulative-census-sample-counts',
            'decoderDelay': 'none-pcm', 'padding': 'none-pcm'}
INFERENCES = {key: 'UNKNOWN' for key in ('editedAudio', 'speakerIdentity', 'voiceCloning', 'authenticity',
              'physicalClipping', 'captureTime', 'missingAudioCause', 'wholeRecordingVerification')}
LIMITATIONS = [
    'Measurements describe one bounded native decoder-output sample window, not the whole recording or physical capture samples.',
    'Sample ordinals count decoder output continuously from source start. The census decodes the whole selected stream; only its frame sample counts, Adler-32 frame checksums and the SHA-256 of all decoded PCM are retained.',
    'The window is cut from whole native frames selected by decoder frame ordinal and proven equal to census frames by count, order, sample count and checksum. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.',
    'Only PCM RIFF/WAVE is accepted. Codecs with decoder delay, priming or padding are refused because their exact decoder-output coordinates are not established here.',
    'Container declarations, channel names and stream timestamps are retained observations, not verified acquisition facts. Occupied sample time is not source PTS; capture time is UNKNOWN.',
    'Digital zeros, endpoint code values and adjacent sample steps do not establish editing, analog clipping, speaker identity, voice cloning or authenticity.',
    'The WAV is a display derivative byte-identical to the selected PCM; playback is not a measurement.',
]


class AudioWindowError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='audio-window-refused'):
    if not ok:
        raise AudioWindowError(code, message)


def closed(value, keys, name):
    require(type(value) is dict and set(value) == set(keys), name + ' has missing/unknown fields')
    return value


def integer(value, low, high, code='audio-window-refused'):
    require(type(value) is int and low <= value <= high, 'Integer exceeds the fixed audio window domain', code)
    return value


def rational(value, denominator=1):
    value = Fraction(value, denominator)
    return {'numerator': str(value.numerator), 'denominator': str(value.denominator)}


def validate_policy(value):
    closed(value, ('version', 'streamIndex', 'startSample', 'sampleCount'), 'Audio window policy')
    require(value['version'] == METHOD, 'Unsupported audio window method')
    integer(value['streamIndex'], 0, 31); integer(value['startSample'], 0, LIMITS['maxDecodedSampleFrames'] - 2)
    integer(value['sampleCount'], 2, LIMITS['maxSelectedSampleFrames'])
    require(value['startSample'] + value['sampleCount'] <= LIMITS['maxDecodedSampleFrames'], 'Requested sample end exceeds the decoded-stream bound')
    return value


def source_record():
    path = pathlib.Path(__file__).resolve(); raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, script_record):
    require(script_record == source_record(), 'Audio window owned-source pin differs')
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
        raise AudioWindowError('audio-window-refused', 'Nonfinite retained JSON number')
    try:
        return json.loads(raw.decode('utf8', errors='strict'), object_pairs_hook=pairs, parse_constant=constant,
                          parse_int=lambda text: int(text) if abs(int(text)) <= 9007199254740991 else text)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise AudioWindowError('audio-window-refused', 'Retained JSON is malformed') from error


def encoded(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()


def record(name, raw):
    return {'basename': name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def layout(value, channels):
    """As F10.1: an undeclared layout ("N channels" under -guess_layout_max 0, unknown or absent) is None; a named one is kept."""
    if value is None or value == 'unknown' or re.fullmatch(r'[0-9]+ channels?', str(value)):
        return None
    require(type(value) is str and 0 < len(value) <= 256 and re.fullmatch(r'[A-Za-z0-9 ().+_-]+', value), 'Invalid native channel layout')
    return value


def probe_arguments(path):
    return ['-v', 'error', '-threads', '1', '-max_alloc', '67108864', '-protocol_whitelist', 'file,pipe',
            '-show_format', '-show_streams', '-of', 'json', str(path)]


def header_plan(header, policy):
    """The selected stream's PCM domain from the retained header. Anything but PCM RIFF/WAVE is refused with its reason."""
    validate_policy(policy)
    streams = header.get('streams') if type(header) is dict else None
    require(type(streams) is list and len(streams) <= 64, 'Unbounded or missing stream inventory')
    audio = [s for s in streams if type(s) is dict and s.get('index') == policy['streamIndex'] and s.get('codec_type') == 'audio']
    require(len(audio) == 1, 'Selected absolute stream %d is not exactly one audio stream' % policy['streamIndex'], 'unsupported-audio-stream')
    a = audio[0]; fmt = header.get('format') if type(header.get('format')) is dict else {}
    codec, container = a.get('codec_name'), fmt.get('format_name')
    require(codec in PCM and container == 'wav',
            'F10.2 measures only PCM RIFF/WAVE (pcm_s16le, pcm_s24le, pcm_s32le). The selected stream is %s in %s; exact decoder-output sample coordinates through its decoder delay, priming or padding are not established, so no window is measured.'
            % (codec if type(codec) is str else 'an undeclared codec', container if type(container) is str else 'an undeclared container'), 'audio-window-unsupported-codec')
    native, stored, bits, scale, source_bits = PCM[codec]
    require(a.get('sample_fmt') == native, 'Declared decoder sample format differs from the PCM codec', 'audio-window-unsupported-codec')
    rate_text = a.get('sample_rate')
    require(type(rate_text) is str and re.fullmatch('[1-9][0-9]*', rate_text), 'Unknown declared audio sample rate')
    rate = integer(int(rate_text), 1, LIMITS['maxSampleRate'], 'audio-window-unsupported-codec')
    channels = integer(a.get('channels'), 1, LIMITS['maxChannels'], 'audio-window-unsupported-codec')
    require(a.get('bits_per_sample') == source_bits, 'Declared PCM bits per sample differ from the codec')
    return {'sourcePcmCodec': codec, 'nativeSampleFormat': native, 'storedSampleFormat': stored, 'scalarBits': bits,
            'scaleDenominator': str(scale), 'sampleRate': rate, 'channelCount': channels,
            'channelLayout': layout(a.get('channel_layout'), channels),
            'channelOrder': 'native-decoder-order', 'byteOrder': 'little-endian'}


def declarations(header, policy):
    a = [s for s in header['streams'] if s.get('index') == policy['streamIndex']][0]; fmt = header.get('format', {})
    text = lambda v: v if type(v) is str and 0 < len(v) <= 256 else None
    return {'containerFormat': text(fmt.get('format_name')), 'codecName': text(a.get('codec_name')), 'sampleFormat': text(a.get('sample_fmt')),
            'sampleRate': text(a.get('sample_rate')), 'channels': a.get('channels') if type(a.get('channels')) is int else None,
            'channelLayout': text(a.get('channel_layout')), 'bitsPerSample': a.get('bits_per_sample') if type(a.get('bits_per_sample')) is int else None,
            'timeBase': text(a.get('time_base')), 'startPts': a.get('start_pts') if type(a.get('start_pts')) in (int, str) else None,
            'durationTs': a.get('duration_ts') if type(a.get('duration_ts')) in (int, str) else None, 'formatDuration': text(fmt.get('duration'))}


def _decode_common(path, policy):
    return ['-nostdin', '-hide_banner', '-nostats', '-y', '-v', 'verbose', '-xerror', '-err_detect', 'explode',
            '-max_alloc', '67108864', '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1',
            '-copyts', '-noauto_conversion_filters', '-guess_layout_max', '0', '-protocol_whitelist', 'file,pipe',
            '-i', str(path), '-map', '0:' + str(policy['streamIndex']), '-vn', '-sn', '-dn']


def census_arguments(path, output, policy, plan):
    validate_policy(policy)
    codec = 'pcm_s16le' if plan['nativeSampleFormat'] == 's16' else 'pcm_s32le'
    return _decode_common(path, policy) + ['-af', 'ashowinfo@census', '-c:a', codec, '-threads:a', '1',
                                           '-sample_fmt', plan['nativeSampleFormat'], '-f', 'hash', '-hash', 'sha256', str(output)]


def extract_arguments(path, output, policy, plan, first, last):
    validate_policy(policy)
    integer(first, 0, LIMITS['maxCensusFrames'] - 1); integer(last, first, LIMITS['maxCensusFrames'] - 1)
    codec = 'pcm_s16le' if plan['nativeSampleFormat'] == 's16' else 'pcm_s32le'
    return _decode_common(path, policy) + ['-af', 'aselect=between(n\\,%d\\,%d),ashowinfo@extract' % (first, last),
                                           '-frames:a', str(last - first + 1), '-c:a', codec, '-threads:a', '1',
                                           '-sample_fmt', plan['nativeSampleFormat'], '-f', plan['storedSampleFormat'], str(output)]


ROW = re.compile(r'\[ashowinfo@(census|extract) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[ ?([0-9A-Fa-f ]*?) ?\]')
SOURCE = re.compile(r'\[graph_[^\]]+\]\s+tb:([0-9]+)/([0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)')


def parse_rows(raw, which, plan, maximum_bytes, maximum_rows):
    """Every ashowinfo row of one labelled filter, in order, in the plan's exact domain."""
    require(type(raw) is bytes and 0 < len(raw) <= maximum_bytes, 'Missing or oversized decoder observations')
    try:
        text = raw.decode('utf8', errors='strict')
    except UnicodeDecodeError as error:
        raise AudioWindowError('audio-window-native-identity', 'Decoder observations are not UTF-8') from error
    rows, sources = [], []
    for line in text.splitlines():
        source = SOURCE.search(line)
        if source:
            sources.append(source.groups())
        row = ROW.search(line)
        if row and row[1] == which:
            ordinal, pts, fmt, channels, layout_text, rate, count, checksum, planes = row.groups()[1:]
            require(len(rows) < maximum_rows, 'Native frame census exceeds its bound', 'audio-window-frame-limit')
            require(int(ordinal) == len(rows), 'Native frame ordinals are not consecutive', 'audio-window-native-identity')
            require(fmt == plan['nativeSampleFormat'] and int(channels) == plan['channelCount'] and int(rate) == plan['sampleRate']
                    and layout(layout_text, plan['channelCount']) == plan['channelLayout'], 'Native frame format, rate or layout changes', 'audio-window-native-identity')
            require(planes.split() == [checksum.upper()] or planes.split() == [checksum], 'Packed PCM frame has other than one plane checksum', 'audio-window-native-identity')
            rows.append({'count': integer(int(count), 1, LIMITS['maxNativeFrameSamples'], 'audio-window-native-identity'),
                         'checksum': checksum.upper(), 'pts': pts if re.fullmatch(r'-?[0-9]+', pts) else None})
    require(rows, 'No native frame was observed', 'audio-window-native-identity')
    require(len(sources) == 1, 'Ambiguous or reconfigured decoder buffer source', 'audio-window-native-identity')
    num, den, fmt, rate, layout_text = sources[0]
    require(fmt == plan['nativeSampleFormat'] and int(rate) == plan['sampleRate'] and layout(layout_text, plan['channelCount']) == plan['channelLayout'],
            'Decoder buffer source differs from the declared PCM domain', 'audio-window-native-identity')
    return rows, {'numerator': str(Fraction(int(num), int(den)).numerator), 'denominator': str(Fraction(int(num), int(den)).denominator)}


def census_plan(census_raw, plan, policy):
    """Covering frames K..M of the requested window on the census's cumulative decoder-output sample axis."""
    rows, time_base = parse_rows(census_raw, 'census', plan, LIMITS['maxCensusLogBytes'], LIMITS['maxCensusFrames'])
    total = sum(r['count'] for r in rows)
    require(total <= LIMITS['maxDecodedSampleFrames'], 'Decoded stream exceeds the fixed decoded-sample bound', 'audio-window-frame-limit')
    start, end = policy['startSample'], policy['startSample'] + policy['sampleCount']
    require(end <= total, 'Requested samples %d-%d do not exist: the selected stream decodes to %d sample frames' % (start, end - 1, total), 'audio-window-incomplete-coverage')
    first = last = None; position = 0; covering_first_sample = None
    for i, r in enumerate(rows):
        if first is None and position + r['count'] > start:
            first, covering_first_sample = i, position
        if position + r['count'] >= end:
            last = i; break
        position += r['count']
    covering = sum(r['count'] for r in rows[first:last + 1])
    require(covering <= LIMITS['maxCoveringSampleFrames'], 'Covering native frames exceed their bound', 'audio-window-frame-limit')
    stride = plan['channelCount'] * plan['scalarBits'] // 8
    return {'rows': rows, 'timeBase': time_base, 'decodedSampleFrames': total, 'firstFrame': first, 'lastFrame': last,
            'coveringFirstSample': covering_first_sample, 'coveringSampleCount': covering, 'coveringBytes': covering * stride}


def census_hash(raw):
    require(type(raw) is bytes and re.fullmatch(rb'SHA256=[0-9a-f]{64}\n', raw), 'Whole-stream PCM digest is missing or malformed', 'audio-window-native-identity')
    return raw[7:71].decode()


def adler(data):
    return '%08X' % (zlib.adler32(data, 0) & 0xffffffff)


def measure(selected, plan, policy):
    """Exact integer measurements per native channel; rationals are exact, the RMS approximation is labelled."""
    n, c, width = policy['sampleCount'], plan['channelCount'], plan['scalarBits'] // 8
    d = int(plan['scaleDenominator']); code = '<%d%s' % (n * c, 'h' if width == 2 else 'i')
    values = struct.unpack(code, selected); channels = []
    for channel in range(c):
        q = values[channel::c]
        total = sum(q); squares = sum(v * v for v in q); zeros = q.count(0); low, high = min(q), max(q)
        runs, run_count, longest, i = [], 0, 0, 0
        while i < n:
            if q[i] != 0:
                i += 1; continue
            begin = i
            while i < n and q[i] == 0:
                i += 1
            run_count += 1; longest = max(longest, i - begin)
            if len(runs) < LIMITS['maxRunLocations']:
                runs.append({'startSampleOrdinal': policy['startSample'] + begin, 'sampleCount': i - begin, 'openAtWindowStart': begin == 0, 'openAtWindowEnd': i == n})
        steps = [abs(b - a) for a, b in zip(q, q[1:])]; step = max(steps)
        where = [k for k, s in enumerate(steps) if s == step]
        mean_square = Fraction(squares, n * d * d)
        channels.append({'channelIndex': channel, 'sampleCount': n, 'scaleDenominator': str(d), 'minimumQ': str(low), 'maximumQ': str(high),
                         'sumQ': str(total), 'sumSquaresQ': str(squares), 'zeroCount': zeros, 'zeroFraction': rational(zeros, n),
                         'peakExact': rational(max(-low, high), d), 'meanExact': rational(total, n * d), 'meanSquareExact': rational(squares, n * d * d),
                         'rmsApprox': math.sqrt(mean_square.numerator / mean_square.denominator),
                         'rmsInterpretation': 'square root of the exact normalized mean square; not an acoustic level',
                         'digitalLimits': {'integerMinimumCodeCount': q.count(-d), 'integerMaximumCodeCount': q.count(d - 1)},
                         'maximumStep': {'pairCount': n - 1, 'maximumQ': str(step), 'maximumExact': rational(step, d), 'occurrenceCount': len(where),
                                         'firstLocations': [{'fromSampleOrdinal': policy['startSample'] + k, 'toSampleOrdinal': policy['startSample'] + k + 1} for k in where[:LIMITS['maxStepLocations']]],
                                         'locationsTruncated': len(where) > LIMITS['maxStepLocations']},
                         'zeroRuns': {'count': run_count, 'longestSampleCount': longest, 'firstLocations': runs, 'locationsTruncated': run_count > len(runs)}})
    return channels


def make_wav(selected, plan, count):
    """WAVE_FORMAT_EXTENSIBLE wrapper around the exact selected PCM bytes; 80-byte header."""
    channels, bits, rate = plan['channelCount'], plan['scalarBits'], plan['sampleRate']
    block = channels * bits // 8; guid = bytes.fromhex('0100000000001000800000aa00389b71')
    fmt = struct.pack('<HHIIHHHHI16s', 65534, channels, rate, rate * block, block, bits, 22, bits, 0, guid)
    body = b'WAVE' + b'fmt ' + struct.pack('<I', len(fmt)) + fmt + b'fact' + struct.pack('<II', 4, count) + b'data' + struct.pack('<I', len(selected)) + selected
    return b'RIFF' + struct.pack('<I', len(body)) + body


def build_report(config, header_raw, census_raw, hash_raw, extract_raw, covering_raw, check=lambda: None):
    """The complete report, selected PCM and display WAV, recomputed from retained observations alone."""
    closed(config, ('schema', 'input', 'policy', 'decoder', 'methodSourceSha256'), 'Audio window configuration')
    require(config['schema'] == INPUT_SCHEMA and config['decoder'] == DECODER, 'Audio window configuration differs')
    policy = validate_policy(config['policy']); header = json_value(header_raw, LIMITS['maxHeaderBytes']); plan = header_plan(header, policy)
    census = census_plan(census_raw, plan, policy); whole = census_hash(hash_raw); check()
    rows, first, last = census['rows'], census['firstFrame'], census['lastFrame']
    extracted, extract_base = parse_rows(extract_raw, 'extract', plan, LIMITS['maxExtractLogBytes'], LIMITS['maxCensusFrames'])
    require(extract_base == census['timeBase'], 'Extraction decoder buffer source differs from the census', 'audio-window-native-identity')
    expected = rows[first:last + 1]
    require(len(extracted) == len(expected) and all(a['count'] == b['count'] and a['checksum'] == b['checksum'] and a['pts'] == b['pts'] for a, b in zip(extracted, expected)),
            'Extracted frames are not census frames %d-%d' % (first, last), 'audio-window-native-identity')
    stride = plan['channelCount'] * plan['scalarBits'] // 8
    require(type(covering_raw) is bytes and len(covering_raw) == census['coveringBytes'] <= LIMITS['maxCoveringBytes'], 'Covering PCM length differs from the census frames', 'audio-window-native-identity')
    frames, offset, sample = [], 0, census['coveringFirstSample']
    for i, row in enumerate(expected):
        check(); length = row['count'] * stride; data = covering_raw[offset:offset + length]
        require(adler(data) == row['checksum'], 'Covering PCM differs from census frame %d checksum' % (first + i), 'audio-window-native-identity')
        frames.append({'frameOrdinal': first + i, 'firstSampleOrdinal': sample, 'sampleCount': row['count'], 'nativeChecksum': row['checksum'],
                       'pts': row['pts'], 'coveringByteOffset': offset, 'coveringByteLength': length})
        offset += length; sample += row['count']
    start, count = policy['startSample'], policy['sampleCount']; inner = start - census['coveringFirstSample']
    selected = covering_raw[inner * stride:(inner + count) * stride]
    require(len(selected) == count * stride <= LIMITS['maxSelectedBytes'], 'Selection is incomplete', 'audio-window-native-identity')
    parts, written = [], 0
    for frame in frames:
        left, right = max(start, frame['firstSampleOrdinal']), min(start + count, frame['firstSampleOrdinal'] + frame['sampleCount'])
        if left < right:
            parts.append({'sourceFrameOrdinal': frame['frameOrdinal'], 'firstSelectedSampleOrdinal': left, 'offsetInSourceFrame': left - frame['firstSampleOrdinal'],
                          'sampleCount': right - left, 'selectedByteOffset': written, 'byteLength': (right - left) * stride})
            written += (right - left) * stride
    require(written == len(selected), 'Selection map is incomplete', 'audio-window-native-identity')
    check(); channels = measure(selected, plan, policy); wav = make_wav(selected, plan, count)
    require(len(wav) <= LIMITS['maxPreviewBytes'], 'Display WAV exceeds its bound')
    counts = [r['count'] for r in rows]; checksums = [r['checksum'] for r in rows]
    report = {'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': config['methodSourceSha256'], 'applicability': 'APPLICABLE',
              'scientificStatus': SCIENTIFIC_STATUS, 'input': config['input'], 'policy': policy, 'decoder': dict(DECODER),
              'declarations': declarations(header, policy), 'native': plan, 'strategy': dict(STRATEGY),
              'census': {'decodedSampleFrames': census['decodedSampleFrames'], 'nativeFrameCount': len(rows), 'decodedPcmSha256': whole,
                         'frameSampleCountsSha256': hashlib.sha256(encoded(counts)).hexdigest(), 'frameChecksumsSha256': hashlib.sha256(encoded(checksums)).hexdigest(),
                         'decoderTimeBase': census['timeBase'], 'endOfStream': 'OBSERVED_TOOL_COMPLETION'},
              'coverage': {'requestedStartSample': start, 'requestedSampleCount': count, 'actualStartSample': start, 'actualSampleCount': count,
                           'coveringFirstFrame': first, 'coveringLastFrame': last, 'coveringFirstSample': census['coveringFirstSample'],
                           'coveringSampleCount': census['coveringSampleCount'], 'offsetInCovering': inner, 'selectionComplete': True,
                           'outsideSelection': 'uninspected', 'sourceEndOfStream': 'OBSERVED_TOOL_COMPLETION'},
              'frames': frames, 'selectionMap': parts, 'channels': channels,
              'timing': {'sampleOrder': STRATEGY['coordinate'], 'occupiedStartSeconds': rational(start, plan['sampleRate']),
                         'occupiedDurationSeconds': rational(count, plan['sampleRate']), 'firstCoveringFramePts': frames[0]['pts'],
                         'ptsRelation': 'recorded-separately;not-substituted-for-sample-ordinals', 'captureTime': 'UNKNOWN'},
              'retained': {'header': record(NAMES['header'], header_raw), 'censusLog': record(NAMES['censusLog'], census_raw),
                           'censusHash': record(NAMES['censusHash'], hash_raw), 'extractLog': record(NAMES['extractLog'], extract_raw),
                           'coveringRaw': record(NAMES['coveringRaw'], covering_raw), 'selectedRaw': record(NAMES['selectedRaw'], selected)},
              'preview': {**record(NAMES['preview'], wav), 'container': 'RIFF/WAVE_FORMAT_EXTENSIBLE', 'scalarSubFormat': 'PCM_INTEGER',
                          'sampleRate': plan['sampleRate'], 'channelCount': plan['channelCount'], 'scalarBits': plan['scalarBits'], 'dataOffset': 80,
                          'dataByteLength': len(selected), 'dataSha256': hashlib.sha256(selected).hexdigest(), 'displayOnly': True,
                          'conversion': 'byte-identical-selected-pcm-wav-wrapper/v1'},
              'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS)}
    require(len(encoded(report)) <= LIMITS['maxReportBytes'], 'Report exceeds its bound')
    return report, selected, wav


def read_unchanged(path, maximum):
    """A bounded independent regular leaf that does not change while it is read (as F10.1)."""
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


def write_output(directory, name, raw):
    # The Runner preallocates these exact leaves; the child needs no read grant for its outputs.
    fd = os.open(pathlib.Path(directory) / name, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        st = os.fstat(fd); require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, 'Output is not a preallocated regular leaf')
        view = memoryview(raw)
        while view:
            written = os.write(fd, view); require(written > 0, 'Short native output write'); view = view[written:]
    finally:
        os.close(fd)


def main():
    """argv: covering-raw config header census-log census-hash extract-log output-directory."""
    if len(sys.argv) != 8:
        raise SystemExit(2)
    covering, config, header, census, digest, extract, directory = sys.argv[1:]
    config_value = json_value(read_unchanged(config, LIMITS['maxConfigBytes']), LIMITS['maxConfigBytes'])
    report, selected, wav = build_report(config_value, read_unchanged(header, LIMITS['maxHeaderBytes']), read_unchanged(census, LIMITS['maxCensusLogBytes']),
                                         read_unchanged(digest, 128), read_unchanged(extract, LIMITS['maxExtractLogBytes']), read_unchanged(covering, LIMITS['maxCoveringBytes']))
    write_output(directory, NAMES['selectedRaw'], selected); write_output(directory, NAMES['preview'], wav)
    sys.stdout.buffer.write(encoded(report)); sys.stdout.buffer.flush()


if __name__ == '__main__':
    main()
