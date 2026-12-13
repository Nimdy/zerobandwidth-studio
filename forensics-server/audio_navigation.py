"""Owned bounded PCM WAVE navigation; no physical or authenticity inference.

Native decoder output is retained once inside an actual parsed RIFF/WAVE.
Whole-envelope observations and selected exact integer measurements remain
separate from occupied-sample playback and source/filter timestamp clocks.
"""
import copy
from fractions import Fraction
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

METHOD = 'audio-navigation/v1'
SCHEMA = 'forensic-audio-navigation/v1'
INPUT_SCHEMA = 'forensic-audio-navigation-input/v1'
INDEX_SCHEMA = 'forensic-audio-navigation-frame-index/v1'
ENVELOPE_SCHEMA = 'forensic-audio-navigation-envelope/v1'
NAMES = {'config': 'audio-navigation-input.json', 'decoderLog': 'command-02.stderr', 'envelope': 'audio-envelope.json', 'frameIndex': 'audio-frame-index.json', 'probe': 'command-01.stdout', 'report': 'audio-navigation-report.json', 'selectedWave': 'audio-selected.wav', 'spectrogram': 'audio-spectrogram.png', 'wave': 'audio-navigation.wav'}
LIMITS = {'gpu': False, 'maxChannels': 2, 'maxConfigBytes': 131072, 'maxDecodedSampleFrames': 57600000, 'maxDecoderLogBytes': 8388608, 'maxEnvelopeBins': 2048, 'maxEnvelopeBytes': 4194304, 'maxFrameIndexBytes': 8388608, 'maxFrameSamples': 65536, 'maxInputBytes': 134217728, 'maxNativeFrames': 16384, 'maxOccupiedSeconds': 300, 'maxProbeBytes': 8388608, 'maxRamBytes': 2147483648, 'maxReportBytes': 4194304, 'maxSampleRate': 192000, 'maxScratchBytes': 268435456, 'maxSelectedSampleFrames': 262144, 'maxSelectedWaveBytes': 4194304, 'maxSpectrogramBytes': 8388608, 'maxWaveBytes': 83886080, 'maxWaveHeaderBytes': 65536, 'threads': 1, 'timeoutSeconds': 120}
DECODER = {'byteOrder': 'little-endian', 'ffmpegSha256': 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88', 'ffmpegVersionFirstLine': 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers', 'ffprobeSha256': '94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c', 'ffprobeVersionFirstLine': 'ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers'}
SPECTROGRAM = {'color': 'intensity', 'dynamicRange': '120', 'fftLength': 'UNSPECIFIED_FILTER_IMPLEMENTATION', 'filter': '[0:a:0]aresample=osf=fltp:async=0:dither_method=0,showspectrumpic=s=1280x512:mode=separate:color=intensity:scale=log:fscale=log:win_func=hann:orientation=vertical:gain=1:drange=120:limit=0:legend=disabled[spectrum]', 'frequencyScale': 'log', 'gain': '1', 'interpretation': 'display-only;not-calibrated-spectral-measurement', 'legend': False, 'limit': '0', 'mode': 'separate', 'orientation': 'vertical', 'overlap': 'UNSPECIFIED_FILTER_IMPLEMENTATION', 'scale': 'log', 'size': {'height': 512, 'width': 1280}, 'version': 'audio-navigation-showspectrumpic/v1', 'window': 'hann', 'inputConversion': 'native integer to normalized planar float32; display FFT only; possible s32 precision loss; no rate or channel-order change'}
COMMAND_RECIPE = {'decoderChecksum': 'ashowinfo-adler32-seed-zero;whole-packed-native-frames', 'playbackClock': 'occupied-sample-time;no-gap-fill', 'sampleConversion': 'native-and-WAVE: none; packed-native-s16-or-s32', 'sourceClock': 'copyts;primary-PTS-besteffort-DTS-filter-clocks-separate', 'sourceDecode': 'natural-selected-stream-EOF-from-source-start;no-seek-or-trim', 'spectrogram': {'color': 'intensity', 'dynamicRange': '120', 'fftLength': 'UNSPECIFIED_FILTER_IMPLEMENTATION', 'filter': '[0:a:0]aresample=osf=fltp:async=0:dither_method=0,showspectrumpic=s=1280x512:mode=separate:color=intensity:scale=log:fscale=log:win_func=hann:orientation=vertical:gain=1:drange=120:limit=0:legend=disabled[spectrum]', 'frequencyScale': 'log', 'gain': '1', 'interpretation': 'display-only;not-calibrated-spectral-measurement', 'legend': False, 'limit': '0', 'mode': 'separate', 'orientation': 'vertical', 'overlap': 'UNSPECIFIED_FILTER_IMPLEMENTATION', 'scale': 'log', 'size': {'height': 512, 'width': 1280}, 'version': 'audio-navigation-showspectrumpic/v1', 'window': 'hann', 'inputConversion': 'native integer to normalized planar float32; display FFT only; possible s32 precision loss; no rate or channel-order change'}, 'tools': ['ffprobe', 'ffmpeg', 'ffmpeg', 'audio_navigation'], 'version': 'audio-navigation-command-recipe/v1'}
INFERENCES = {'authenticity': 'UNKNOWN', 'captureAvSynchronization': 'UNKNOWN', 'captureTime': 'UNKNOWN', 'editedAudio': 'UNKNOWN', 'missingAudioCause': 'UNKNOWN', 'physicalClipping': 'UNKNOWN', 'speakerIdentity': 'UNKNOWN', 'voiceCloning': 'UNKNOWN', 'wholeRecordingVerification': 'UNKNOWN'}
PROBE_ENTRIES = 'format=format_name:stream=index,codec_type,codec_name,sample_fmt,sample_rate,channels,channel_layout,time_base,bits_per_sample,bits_per_raw_sample,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout'
PCM_CODECS = {'pcm_s16le': ('s16', 16, 16), 'pcm_s24le': ('s32', 32, 24), 'pcm_s32le': ('s32', 32, 32)}
LIMITATIONS = [
    'Descriptive decoder-output PCM observations and a governed playback/navigation display; no editing, speaker, device or authenticity verdict.',
    'Only the selected supported PCM WAVE stream is decoded to natural completion. This does not certify every other stream, every trailing byte, physical capture or acquisition authenticity.',
    'Whole-envelope measurements cover the retained decoder-output samples; only the explicit selected window has selected-inspection coverage. No whole-recording forensic verification is claimed.',
    'Full WAVE playback concatenates native decoder-output samples. Its occupied-sample time is not source PTS when timestamps are missing, repeated, gapped or overlapping; no gap is filled.',
    'Source frame PTS, best-effort timestamps, DTS, source-filter PTS and packed-filter PTS remain separate. Capture time is UNKNOWN and no clock is borrowed to replace missing primary PTS.',
    'The full RIFF/WAVE stores the same packed native s16/s32 scalar bytes checked against native/packed frame checksums; PCM24 sources are measured in their decoder-output s32 domain.',
    'Selected WAVE is a separately identified byte-exact PCM slice and wrapper. No seeking, resampling, gain, remapping, scalar conversion, silence correction or timestamp repair is used.',
    'Envelope bins use exact integer sample boundaries and per-channel counts/sums. Approximate RMS is the square root of exact normalized mean square, not an acoustic level.',
    'Spectrogram explicitly converts native integer PCM to normalized planar float32 for the display FFT only; s32 precision can be lost. No sample-rate or channel-order change is requested. Recorded showspectrumpic settings are not calibrated spectral measurements; FFT length and overlap are not independently specified.',
    'Adler-32 joins retained complete native frame planes to PCM bytes; cryptographic artifact/payload/frame identities use SHA-256. Neither establishes source authenticity.',
]


class AudioNavigationError(ValueError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


def require(ok, message, code='audio-navigation-refused'):
    if not ok:
        raise AudioNavigationError(code, message)


def closed(value, keys, name):
    require(type(value) is dict and set(value) == set(keys), name + ' has missing/unknown fields')
    return value


def integer(value, low, high):
    require(type(value) is int and low <= value <= high, 'Integer exceeds frozen audio-navigation domain')
    return value


def rational(value, denominator=None):
    v = Fraction(value, denominator) if denominator is not None else Fraction(value)
    return {'numerator': str(v.numerator), 'denominator': str(v.denominator)}


def fraction(value):
    return None if value is None else Fraction(int(value['numerator']), int(value['denominator']))


def tick(value):
    if value is None or value in ('N/A', 'NOPTS', 'AV_NOPTS_VALUE', -9223372036854775808, '-9223372036854775808'):
        return None
    require(type(value) in (int, str) and re.fullmatch(r'0|-?[1-9][0-9]{0,18}', str(value)) is not None, 'Invalid exact native timestamp')
    require(-(2 ** 63) < int(value) < 2 ** 63, 'Timestamp exceeds signed native domain')
    return str(value)


def time_base(value):
    if value in (None, 'N/A', '0/0'):
        return None
    require(type(value) is str and re.fullmatch('[1-9][0-9]*/[1-9][0-9]*', value), 'Invalid observed timebase')
    v = Fraction(value)
    require(max(v.numerator, v.denominator) <= 2147483647, 'Native timebase exceeds exact domain')
    return rational(v)


def clock(value, base, **extra):
    pts = tick(value)
    return {**extra, 'rawPts': pts, 'timeBase': base, 'presentationTime': rational(int(pts) * fraction(base)) if pts is not None and base is not None else None}


def declaration(value):
    if value is None:
        return None
    require(type(value) in (str, int) and len(str(value)) <= 4096 and not any(ord(c) < 32 for c in str(value)), 'Unbounded stream declaration')
    return str(value)


def layout(value):
    if value is None or value == 'unknown' or re.fullmatch(r'[0-9]+ channels?', str(value)):
        return None
    require(type(value) is str and 0 < len(value) <= 4096 and not any(ord(c) < 32 for c in value), 'Invalid channel-layout declaration')
    return value


def validate_policy(value):
    closed(value, ('version', 'streamIndex', 'startSample', 'sampleCount'), 'Audio-navigation policy')
    require(value['version'] == METHOD, 'Unknown audio-navigation version')
    integer(value['streamIndex'], 0, 31)
    integer(value['startSample'], 0, LIMITS['maxDecodedSampleFrames'] - 2)
    integer(value['sampleCount'], 2, LIMITS['maxSelectedSampleFrames'])
    require(value['startSample'] + value['sampleCount'] <= LIMITS['maxDecodedSampleFrames'], 'Requested sample end exceeds fixed domain')
    return value


def source_record():
    path = pathlib.Path(__file__).resolve()
    raw = path.read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def derive_tool(template, record_):
    require(record_ == source_record(), 'Owned navigation source pin differs')
    require(type(template) is dict and all(k in template for k in ('executable', 'readFiles', 'readDirs')), 'Missing existing pinned stdlib recipe')
    excluded = {template[k]['path'] for k in ('script', 'library') if isinstance(template.get(k), dict)}
    tool = {k: copy.deepcopy(template[k]) for k in ('executable', 'readDirs')}
    for key in ('readFiles', 'directoryFiles'):
        if key in template:
            tool[key] = [copy.deepcopy(row) for row in template[key] if row['path'] not in excluded]
    tool.update(script=dict(record_), versionOutput=METHOD + '; owned stdlib-only packed PCM navigation')
    return tool


def encoded(value, maximum=LIMITS['maxReportBytes']):
    raw = json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    require(len(raw) <= maximum, 'Retained JSON exceeds frozen bound', 'audio-navigation-output-limit')
    return raw


def json_value(raw, maximum=LIMITS['maxProbeBytes']):
    require(type(raw) is bytes and 0 < len(raw) <= maximum, 'Retained JSON exceeds fixed byte budget')
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'Duplicate JSON key')
            result[key] = value
        return result
    return json.loads(raw.decode('utf8'), object_pairs_hook=pairs,
        parse_constant=lambda _: require(False, 'Nonfinite JSON'))


def record(name, raw):
    return {'basename': pathlib.Path(name).name, 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


def probe_arguments(path, policy):
    validate_policy(policy)
    return ['-v', 'error', '-threads', '1', '-max_alloc', '67108864', '-protocol_whitelist', 'file,pipe',
        '-select_streams', str(policy['streamIndex']), '-show_format', '-show_streams', '-show_frames',
        '-show_entries', PROBE_ENTRIES, '-of', 'json=compact=1', str(path)]


def source_plan(probe, policy):
    validate_policy(policy)
    require(type(probe) is dict and probe.get('format', {}).get('format_name') == 'wav', 'Only native PCM RIFF/WAVE sources are supported', 'audio-navigation-unsupported')
    streams = probe.get('streams')
    require(type(streams) is list and len(streams) == 1, 'Exactly one selected stream is required')
    audio = streams[0]
    require(audio.get('index') == policy['streamIndex'] and audio.get('codec_type') == 'audio', 'Selected absolute stream is not audio')
    codec = audio.get('codec_name')
    require(codec in PCM_CODECS, 'Only PCM_s16le/PCM_s24le/PCM_s32le are supported', 'audio-navigation-unsupported')
    fmt, bits, source_bits = PCM_CODECS[codec]
    require(audio.get('sample_fmt') == fmt and audio.get('bits_per_sample') == source_bits, 'Source/native PCM declaration differs', 'audio-navigation-unsupported')
    rate_text = audio.get('sample_rate')
    require(type(rate_text) is str and re.fullmatch('[1-9][0-9]*', rate_text), 'Unknown native sample rate')
    rate = integer(int(rate_text), 1, LIMITS['maxSampleRate'])
    channels = integer(audio.get('channels'), 1, 2)
    channel_layout = layout(audio.get('channel_layout'))
    frames = probe.get('frames')
    require(type(frames) is list and 1 <= len(frames) <= LIMITS['maxNativeFrames'], 'Missing/excessive complete native frame observations', 'audio-navigation-frame-limit')
    total = 0
    for frame in frames:
        require(type(frame) is dict and frame.get('media_type') == 'audio' and frame.get('stream_index') == policy['streamIndex'], 'Probe frame stream differs')
        require(frame.get('sample_fmt') == fmt and frame.get('channels') == channels and layout(frame.get('channel_layout')) == channel_layout, 'Native format/layout changed', 'audio-navigation-unsupported')
        if 'sample_rate' in frame:
            require(str(frame['sample_rate']) == str(rate), 'Native sample rate changed', 'audio-navigation-unsupported')
        total += integer(frame.get('nb_samples'), 1, LIMITS['maxFrameSamples'])
    require(total <= LIMITS['maxDecodedSampleFrames'] and Fraction(total, rate) <= 300, 'Occupied decoder duration exceeds300seconds', 'audio-navigation-duration-limit')
    require(policy['startSample'] + policy['sampleCount'] <= total, 'Selected native samples do not exist', 'audio-navigation-incomplete-coverage')
    stride = channels * (bits // 8)
    wave_upper = total * stride + LIMITS['maxWaveHeaderBytes']
    require(wave_upper <= LIMITS['maxWaveBytes'], 'Complete native WAVE cannot fit80MiB', 'audio-navigation-wave-limit')
    native = {'sourcePcmCodec': codec, 'sourceBitsPerSample': source_bits, 'nativeSampleFormat': fmt,
        'storedSampleFormat': fmt + 'le', 'scalarBits': bits, 'scaleDenominator': str(2 ** (bits - 1)),
        'sampleRate': rate, 'channelCount': channels, 'channelLayout': channel_layout,
        'channelOrder': 'native-decoder-order', 'byteOrder': 'little-endian'}
    return {'audio': audio, 'frames': frames, 'native': native, 'sampleFrames': total,
        'frameCount': len(frames), 'stride': stride, 'waveUpperBytes': wave_upper}


def required_scratch(input_bytes, probe_bytes, plan, policy):
    selected = policy['sampleCount'] * plan['stride'] + 68
    require(selected <= LIMITS['maxSelectedWaveBytes'], 'Selected WAVE exceeds fixed ceiling')
    # Count the immutable source as requested, even when it is read in place.
    # Logs, both report copies and every planned output retain explicit bounds.
    return input_bytes + probe_bytes + plan['waveUpperBytes'] + selected + LIMITS['maxDecoderLogBytes'] + LIMITS['maxSpectrogramBytes'] + LIMITS['maxFrameIndexBytes'] + LIMITS['maxEnvelopeBytes'] + 2 * LIMITS['maxReportBytes'] + LIMITS['maxConfigBytes'] + 8 * 1024 ** 2


def decode_arguments(path, output, policy, plan):
    validate_policy(policy)
    fmt = plan['native']['nativeSampleFormat']
    return ['-nostdin', '-hide_banner', '-y', '-v', 'verbose', '-xerror', '-err_detect', 'explode',
        '-max_alloc', '67108864', '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1',
        '-copyts', '-noauto_conversion_filters', '-guess_layout_max', '0', '-protocol_whitelist', 'file,pipe',
        '-i', str(path), '-map', '0:' + str(policy['streamIndex']), '-vn', '-sn', '-dn', '-map_metadata', '-1',
        '-af', 'ashowinfo@native,ashowinfo@packed', '-c:a', 'pcm_s16le' if fmt == 's16' else 'pcm_s32le',
        '-threads:a', '1', '-sample_fmt', fmt, '-fflags', '+bitexact', '-flags:a', '+bitexact', '-f', 'wav', str(output)]


def spectrogram_arguments(path, output):
    return ['-nostdin', '-hide_banner', '-y', '-v', 'error', '-xerror', '-max_alloc', '67108864',
        '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1', '-protocol_whitelist', 'file,pipe',
        '-i', str(path), '-filter_complex', SPECTROGRAM['filter'], '-map', '[spectrum]', '-frames:v', '1',
        '-an', '-sn', '-dn', '-map_metadata', '-1', '-c:v', 'png', '-threads:v', '1', '-pix_fmt', 'rgb24', '-f', 'image2', str(output)]


def inspect_wave(raw, basename, maximum=LIMITS['maxWaveBytes']):
    require(type(raw) is bytes and 44 <= len(raw) <= maximum, 'Native WAVE is missing/oversized', 'audio-navigation-wave-identity')
    require(raw[:4] == b'RIFF' and raw[8:12] == b'WAVE' and struct.unpack_from('<I', raw, 4)[0] + 8 == len(raw), 'Expected one complete ordinary RIFF/WAVE', 'audio-navigation-wave-identity')
    chunks = []; position = 12; fmt = None; data = None
    while position < len(raw):
        require(len(chunks) < 1024 and position + 8 <= len(raw), 'Malformed/excessive RIFF chunk header')
        code = raw[position:position + 4]
        require(all(32 <= value <= 126 for value in code), 'Invalid RIFF chunk identity')
        length = struct.unpack_from('<I', raw, position + 4)[0]
        start = position + 8; end = start + length; padded = length + (length & 1)
        require(end <= len(raw) and start + padded <= len(raw), 'Truncated RIFF chunk', 'audio-navigation-wave-identity')
        chunks.append({'id': code.decode('ascii'), 'offset': position, 'dataOffset': start, 'byteLength': length, 'paddedByteLength': padded})
        if code == b'fmt ':
            require(fmt is None and data is None and length >= 16, 'Missing/duplicate/reordered WAVE fmt chunk')
            tag, channels, rate, byte_rate, block, bits = struct.unpack_from('<HHIIHH', raw, start)
            require(tag in (1, 65534) and channels in (1, 2) and bits in (16, 32), 'Unsupported packed integer WAVE domain')
            valid_bits, mask = bits, None
            if tag == 65534:
                require(length == 40 and struct.unpack_from('<H', raw, start + 16)[0] == 22, 'Unsupported extensible WAVE fmt')
                valid_bits, mask = struct.unpack_from('<HI', raw, start + 18)
                require(raw[start + 24:start + 40] == bytes.fromhex('0100000000001000800000aa00389b71'), 'WAVE is not PCM integer')
                require(mask == 0 or mask.bit_count() == channels, 'WAVE channel mask/count declarations disagree')
            else:
                require(length in (16, 18) and (length == 16 or raw[start + 16:start + 18] == b'\0\0'), 'Unsupported PCM fmt extension')
            integer(rate, 1, LIMITS['maxSampleRate']); integer(valid_bits, 1, bits)
            require(block == channels * (bits // 8) and byte_rate == rate * block, 'WAVE scalar/rate/block identities disagree')
            fmt = {'formatTag': tag, 'subFormat': 'PCM_INTEGER', 'sampleRate': rate, 'channelCount': channels,
                'byteRate': byte_rate, 'blockAlign': block, 'scalarBits': bits, 'validBits': valid_bits, 'channelMask': mask}
        elif code == b'data':
            require(fmt is not None and data is None and start <= LIMITS['maxWaveHeaderBytes'], 'Missing/duplicate/late WAVE data chunk')
            require(length > 0 and length % fmt['blockAlign'] == 0, 'WAVE payload is not complete sample frames')
            data = {'dataOffset': start, 'dataByteLength': length,
                'dataSha256': hashlib.sha256(memoryview(raw)[start:end]).hexdigest(), 'sampleFrames': length // fmt['blockAlign']}
        position = start + padded
    require(position == len(raw) and fmt is not None and data is not None, 'Incomplete WAVE chunk closure')
    return {**record(basename, raw), 'container': 'RIFF/WAVE', **fmt, **data, 'chunks': chunks,
        'timing': 'concatenated-decoder-output-samples;timestamp-gaps-not-filled'}


def make_selected_wave(payload, wave):
    block = wave['blockAlign']; require(len(payload) % block == 0, 'Selected PCM slice is incomplete')
    fmt = struct.pack('<HHIIHHHHI', 65534, wave['channelCount'], wave['sampleRate'], wave['byteRate'], block,
        wave['scalarBits'], 22, wave['validBits'], wave['channelMask'] or 0) + bytes.fromhex('0100000000001000800000aa00389b71')
    result = b'RIFF' + struct.pack('<I', 60 + len(payload)) + b'WAVEfmt ' + struct.pack('<I', 40) + fmt + b'data' + struct.pack('<I', len(payload)) + payload
    require(len(result) == 68 + len(payload) <= LIMITS['maxSelectedWaveBytes'], 'Selected WAVE exceeds bound')
    return result


def inspect_png(raw):
    require(type(raw) is bytes and 45 <= len(raw) <= LIMITS['maxSpectrogramBytes'] and raw[:8] == b'\x89PNG\r\n\x1a\n', 'Spectrogram is not a bounded PNG')
    position = 8; ihdr = None; ended = False; chunks = 0; image_parts = []
    while position < len(raw):
        require(position + 12 <= len(raw) and chunks < 4096, 'Malformed PNG chunk closure')
        size = struct.unpack_from('>I', raw, position)[0]; end = position + 12 + size
        require(end <= len(raw), 'Truncated PNG')
        kind = raw[position + 4:position + 8]; data = raw[position + 8:position + 8 + size]
        require(zlib.crc32(kind + data) & 0xffffffff == struct.unpack_from('>I', raw, end - 4)[0], 'PNG CRC differs')
        if kind == b'IHDR':
            require(ihdr is None and position == 8 and size == 13, 'Invalid PNG IHDR')
            width, height, bits, color, compression, filtering, interlace = struct.unpack('>IIBBBBB', data)
            require((width, height, bits, color, compression, filtering, interlace) == (1280, 512, 8, 2, 0, 0, 0), 'Spectrogram encoding differs from frozen recipe')
            ihdr = {'width': width, 'height': height, 'bitDepth': bits, 'colorType': color}
        if kind == b'IEND':
            require(size == 0 and end == len(raw), 'PNG has trailing bytes')
            ended = True
        if kind == b'IDAT':
            require(ihdr is not None and not ended, 'PNG image data is outside its header/end')
            image_parts.append(data)
        position = end; chunks += 1
    require(ihdr is not None and ended and image_parts, 'Incomplete PNG')
    expected = 512 * (1280 * 3 + 1)
    try:
        inflater = zlib.decompressobj(); pixels = inflater.decompress(b''.join(image_parts), expected + 1)
    except zlib.error as error:
        raise AudioNavigationError('audio-navigation-spectrogram-error', 'Invalid bounded PNG compressed raster') from error
    require(len(pixels) == expected and inflater.eof and not inflater.unused_data and not inflater.unconsumed_tail,
        'Spectrogram PNG compressed raster differs from fixed domain')
    require(all(pixels[i] <= 4 for i in range(0, expected, 1280 * 3 + 1)), 'Unsupported PNG row filter')
    return {**record(NAMES['spectrogram'], raw), **ihdr, 'displayOnly': True, 'recipe': copy.deepcopy(SPECTROGRAM)}


def parse_decoder_log(raw):
    require(type(raw) is bytes and 0 < len(raw) <= LIMITS['maxDecoderLogBytes'], 'Missing/excessive native decoder log')
    text = raw.decode('utf8', errors='strict')
    require(not re.search(r'Error while|Error (?:decoding|encoding)|Invalid data found|Conversion failed|Packet corrupt|corrupt input|Invalid PCM packet|non monotonically', text, re.I), 'Native decoder reported a failure', 'audio-navigation-decode-error')
    source_pattern = re.compile(r'\[graph_[^\]]+\]\s+tb:([0-9]+/[0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)')
    pattern = re.compile(r'\[ashowinfo@(native|packed) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[([^\]]*)\]')
    rows = {'native': [], 'packed': []}; bases = []
    for line in text.splitlines():
        base = source_pattern.search(line)
        if base:
            bases.append((time_base(base[1]), base[2], int(base[3]), layout(base[4])))
        found = pattern.search(line)
        if found:
            v = found.groups(); checksums = v[9].split()
            require(len(checksums) == 1 and re.fullmatch('[0-9A-Fa-f]{8}', checksums[0]), 'Expected one packed native plane')
            rows[v[0]].append({'ordinal': int(v[1]), 'pts': tick(v[2]), 'format': v[3], 'channels': int(v[4]),
                'layout': layout(v[5]), 'rate': int(v[6]), 'count': int(v[7]), 'checksum': v[8].upper(), 'planes': [checksums[0].upper()]})
    require(len(bases) <= 1, 'Ambiguous/reconfigured source-filter clock')
    return rows, bases[0] if bases else None


def interval(left, right, count, rate):
    expected = Fraction(count, rate); a = fraction(left['presentationTime']); b = fraction(right['presentationTime'])
    if a is None or b is None:
        return {'deltaSeconds': None, 'expectedSeconds': rational(expected), 'residualSeconds': None, 'classification': 'UNKNOWN'}
    delta = b - a; residual = delta - expected
    return {'deltaSeconds': rational(delta), 'expectedSeconds': rational(expected), 'residualSeconds': rational(residual),
        'classification': 'AGREES' if residual == 0 else 'GAP' if residual > 0 else 'OVERLAP'}


def build_frame_index(plan, probe, wave, raw, log, source_sha, check):
    rows, source = parse_decoder_log(log); native = plan['native']
    require(len(rows['native']) == len(rows['packed']) == plan['frameCount'], 'Complete probe/decoder frame counts differ', 'audio-navigation-native-identity')
    if source:
        require(source[1:] == (native['nativeSampleFormat'], native['sampleRate'], native['channelLayout']), 'Buffer source native domain differs')
    require(wave['sampleFrames'] == plan['sampleFrames'] and wave['sampleRate'] == native['sampleRate'] and wave['channelCount'] == native['channelCount'] and wave['scalarBits'] == native['scalarBits'], 'Decoded WAVE native layout/count differs', 'audio-navigation-native-identity')
    frames = []; start = 0; base = time_base(plan['audio'].get('time_base')); stride = plan['stride']
    for i, observed in enumerate(plan['frames']):
        check(); count = observed['nb_samples']; offset = wave['dataOffset'] + start * stride
        payload = memoryview(raw)[offset:offset + count * stride]
        checksum = '%08X' % (zlib.adler32(payload, 0) & 0xffffffff)
        a, b = rows['native'][i], rows['packed'][i]
        for row in (a, b):
            require(row['ordinal'] == i and row['format'] == native['nativeSampleFormat'] and row['channels'] == native['channelCount'] and row['layout'] == native['channelLayout'] and row['rate'] == native['sampleRate'] and row['count'] == count, 'Native frame metadata differs', 'audio-navigation-native-identity')
            require(row['checksum'] == checksum and row['planes'] == [checksum], 'Retained PCM differs from complete native/packed frame checksums', 'audio-navigation-native-identity')
        require(a['pts'] == b['pts'], 'Identity packed filter changed PTS', 'audio-navigation-native-identity')
        probe_clock = clock(observed.get('pts'), base, bestEffortTimestamp=tick(observed.get('best_effort_timestamp')), packetDts=tick(observed.get('pkt_dts')))
        filter_clock = clock(a['pts'], source[0] if source else None)
        if probe_clock['presentationTime'] is not None and filter_clock['presentationTime'] is not None:
            require(probe_clock['presentationTime'] == filter_clock['presentationTime'], 'Probe/source-filter PTS do not join exactly', 'audio-navigation-native-identity')
        frames.append({'frameOrdinal': i, 'probeFrameOrdinal': i, 'firstSampleOrdinal': start, 'sampleCount': count,
            'rawPts': probe_clock['rawPts'], 'bestEffortTimestamp': probe_clock['bestEffortTimestamp'], 'packetDts': probe_clock['packetDts'],
            'sourceFilterRawPts': filter_clock['rawPts'], 'packedFilterRawPts': b['pts'],
            'nativeChecksum': a['checksum'], 'nativePlaneChecksums': a['planes'], 'packedChecksum': b['checksum'], 'packedPlaneChecksums': b['planes'],
            'waveByteOffset': offset, 'waveByteLength': len(payload), 'payloadSha256': hashlib.sha256(payload).hexdigest()})
        start += count
    result = {'schema': INDEX_SCHEMA, 'method': METHOD, 'sourceSha256': source_sha, 'waveSha256': wave['sha256'],
        'sampleRate': native['sampleRate'], 'channelCount': native['channelCount'], 'frameCount': len(frames), 'sampleFrames': start,
        'nativeSampleFormat': native['nativeSampleFormat'], 'packedSampleFormat': native['nativeSampleFormat'], 'channelLayout': native['channelLayout'],
        'probeTimeBase': base, 'sourceFilterTimeBase': source[0] if source else None, 'packedFilterTimeBase': None, 'frames': frames}
    encoded(result, LIMITS['maxFrameIndexBytes'])
    return result


def stats(channel, count, minimum, maximum, total, squares, zeros, scale):
    mean_square = Fraction(squares, count * scale * scale)
    return {'channelIndex': channel, 'sampleCount': count, 'minQ': str(minimum), 'maxQ': str(maximum),
        'sumQ': str(total), 'sumSquaresQ': str(squares), 'zeroCount': zeros, 'scaleDenominator': str(scale),
        'peakExact': rational(max(abs(minimum), abs(maximum)), scale), 'meanSquareExact': rational(mean_square), 'rmsApprox': math.sqrt(float(mean_square))}


def measure(values, start, end, channels, scale, check):
    result = []
    for channel in range(channels):
        minimum = maximum = values[start * channels + channel]; total = squares = zeros = 0
        for i in range(start, end):
            if i % 8192 == 0:
                check()
            q = values[i * channels + channel]
            minimum = min(minimum, q); maximum = max(maximum, q); total += q; squares += q * q; zeros += q == 0
        result.append(stats(channel, end - start, minimum, maximum, total, squares, zeros, scale))
    return result


def build_envelope(raw, wave, native, source_sha, check):
    require(sys.byteorder == 'little', 'The pinned DGX PCM observation host must be little-endian')
    values = memoryview(raw)[wave['dataOffset']:wave['dataOffset'] + wave['dataByteLength']].cast('h' if native['scalarBits'] == 16 else 'i')
    n, channels, scale = wave['sampleFrames'], native['channelCount'], int(native['scaleDenominator'])
    count = min(LIMITS['maxEnvelopeBins'], n); bins = []
    for i in range(count):
        check(); start, end = i * n // count, (i + 1) * n // count
        bins.append({'binIndex': i, 'startSample': start, 'endSampleExclusive': end, 'sampleCount': end - start,
            'channels': measure(values, start, end, channels, scale, check)})
    whole = []
    for c in range(channels):
        group = [item['channels'][c] for item in bins]
        whole.append(stats(c, n, min(int(x['minQ']) for x in group), max(int(x['maxQ']) for x in group),
            sum(int(x['sumQ']) for x in group), sum(int(x['sumSquaresQ']) for x in group), sum(x['zeroCount'] for x in group), scale))
    envelope = {'schema': ENVELOPE_SCHEMA, 'method': METHOD, 'sourceSha256': source_sha, 'waveSha256': wave['sha256'],
        'sampleRate': native['sampleRate'], 'channelCount': channels, 'scalarBits': native['scalarBits'], 'scaleDenominator': str(scale),
        'sampleFrames': n, 'binCount': count, 'bins': bins}
    encoded(envelope, LIMITS['maxEnvelopeBytes'])
    return envelope, whole, values


def frame_clock(index, frame, which):
    key, base = {'probe': ('rawPts', 'probeTimeBase'), 'sourceFilter': ('sourceFilterRawPts', 'sourceFilterTimeBase'),
        'packedFilter': ('packedFilterRawPts', 'packedFilterTimeBase')}[which]
    return clock(frame[key], index[base])


def selection_timing(index, policy, wave):
    start, end = policy['startSample'], policy['startSample'] + policy['sampleCount']; rate = wave['sampleRate']; stride = wave['blockAlign']
    parts = []; selected_bytes = 0; frames = index['frames']
    for frame in frames:
        first = frame['firstSampleOrdinal']; left, right = max(first, start), min(first + frame['sampleCount'], end)
        if left < right:
            length = (right - left) * stride
            parts.append({'sourceFrameOrdinal': frame['frameOrdinal'], 'firstSelectedSampleOrdinal': left,
                'offsetInSourceFrame': left - first, 'sampleCount': right - left,
                'waveByteOffset': wave['dataOffset'] + left * stride, 'selectedByteOffset': selected_bytes, 'byteLength': length})
            selected_bytes += length
    require(sum(part['sampleCount'] for part in parts) == policy['sampleCount'], 'Selected native coverage is incomplete')
    counts = {kind: {key: 0 for key in ('AGREES', 'GAP', 'OVERLAP', 'UNKNOWN')} for kind in ('probe', 'sourceFilter')}
    for previous, frame in zip(frames, frames[1:]):
        for kind in counts:
            observed = interval(frame_clock(index, previous, kind), frame_clock(index, frame, kind), previous['sampleCount'], rate)
            counts[kind][observed['classification']] += 1
    def point(part, which, exclusive=False):
        frame = frames[part['sourceFrameOrdinal']]; value = fraction(frame_clock(index, frame, which)['presentationTime'])
        if value is None:
            return None
        return rational(value + Fraction(part['offsetInSourceFrame'] + (part['sampleCount'] if exclusive else 0), rate))
    return parts, {'sampleOrder': 'continuous-decoder-output-from-source-start',
        'sourceProbeOrigin': frame_clock(index, frames[0], 'probe')['presentationTime'], 'sourceFilterOrigin': frame_clock(index, frames[0], 'sourceFilter')['presentationTime'],
        'intervalCounts': counts, 'selected': {'probeStart': point(parts[0], 'probe'), 'probeEndExclusive': point(parts[-1], 'probe', True),
            'filterStart': point(parts[0], 'sourceFilter'), 'filterEndExclusive': point(parts[-1], 'sourceFilter', True),
            'occupiedStartSeconds': rational(start, rate), 'occupiedDurationSeconds': rational(policy['sampleCount'], rate), 'captureTime': 'UNKNOWN'},
        'playback': 'occupied-sample-time;timestamp-gaps-not-filled'}


def build_report(config, probe_raw, log_raw, wave_raw, png_raw, check=lambda: None):
    closed(config, ('schema', 'input', 'policy', 'decoder', 'methodSourceSha256', 'retained', 'wave', 'spectrogram'), 'Audio-navigation input')
    require(config['schema'] == INPUT_SCHEMA and config['decoder'] == DECODER, 'Audio-navigation schema/decoder pins differ')
    source = closed(config['input'], ('evidenceId', 'sha256', 'byteLength'), 'Original')
    require(type(source['evidenceId']) is str and re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}', source['evidenceId']), 'Invalid evidence identity')
    require(re.fullmatch('[a-f0-9]{64}', source['sha256']) and re.fullmatch('[a-f0-9]{64}', config['methodSourceSha256']), 'Invalid source/method SHA-256')
    integer(source['byteLength'], 1, LIMITS['maxInputBytes']); policy = validate_policy(config['policy'])
    require(config['retained'] == {key: record(NAMES[key], value) for key, value in (('probe', probe_raw), ('decoderLog', log_raw))}, 'Retained probe/log identity differs')
    require(config['wave'] == record(NAMES['wave'], wave_raw) and config['spectrogram'] == record(NAMES['spectrogram'], png_raw), 'Retained WAVE/PNG identity differs')
    probe = json_value(probe_raw); plan = source_plan(probe, policy)
    require(required_scratch(source['byteLength'], len(probe_raw), plan, policy) <= LIMITS['maxScratchBytes'], 'Complete input/output closure cannot fit256MiB', 'audio-navigation-scratch-limit')
    wave = inspect_wave(wave_raw, NAMES['wave']); png = inspect_png(png_raw)
    index = build_frame_index(plan, probe, wave, wave_raw, log_raw, source['sha256'], check)
    envelope, whole, values = build_envelope(wave_raw, wave, plan['native'], source['sha256'], check)
    start = policy['startSample']; end = start + policy['sampleCount']
    selected_channels = measure(values, start, end, plan['native']['channelCount'], int(plan['native']['scaleDenominator']), check)
    offset = wave['dataOffset'] + start * plan['stride']; payload = wave_raw[offset:offset + policy['sampleCount'] * plan['stride']]
    selected_raw = make_selected_wave(payload, wave); selected_wave = inspect_wave(selected_raw, NAMES['selectedWave'], LIMITS['maxSelectedWaveBytes'])
    parts, timing = selection_timing(index, policy, wave)
    index_bytes, envelope_bytes = encoded(index, LIMITS['maxFrameIndexBytes']), encoded(envelope, LIMITS['maxEnvelopeBytes'])
    audio = plan['audio']
    declarations = {'containerFormat': declaration(probe['format']['format_name']), 'codecName': declaration(audio.get('codec_name')),
        'sampleFormat': declaration(audio.get('sample_fmt')), 'sampleRate': declaration(audio.get('sample_rate')), 'channels': audio.get('channels'),
        'channelLayout': declaration(audio.get('channel_layout')), 'bitsPerSample': audio.get('bits_per_sample'), 'bitsPerRawSample': declaration(audio.get('bits_per_raw_sample')),
        'timeBase': declaration(audio.get('time_base')), 'startPts': tick(audio.get('start_pts')), 'durationTs': declaration(audio.get('duration_ts')), 'nbFrames': declaration(audio.get('nb_frames')),
        'interpretation': 'retained-declarations;not-independent-capture-verification'}
    report = {'schema': SCHEMA, 'method': METHOD, 'methodSourceSha256': config['methodSourceSha256'], 'input': copy.deepcopy(source),
        'policy': copy.deepcopy(policy), 'decoder': copy.deepcopy(DECODER), 'declarations': declarations, 'native': plan['native'],
        'coverage': {'decodedSampleFrames': plan['sampleFrames'], 'decodedAVFrames': plan['frameCount'], 'occupiedDurationSeconds': rational(plan['sampleFrames'], plan['native']['sampleRate']),
            'actualStartSample': start, 'actualSampleCount': policy['sampleCount'], 'sourceEndOfStream': 'OBSERVED_TOOL_COMPLETION', 'selectionComplete': True, 'outsideSelection': 'overview-only;not-selected-inspection'},
        'timing': timing, 'selectionMap': parts, 'selectedChannels': selected_channels, 'wholeChannels': whole,
        'artifacts': {'wave': wave, 'selectedWave': selected_wave, 'frameIndex': record(NAMES['frameIndex'], index_bytes), 'envelope': record(NAMES['envelope'], envelope_bytes), 'spectrogram': png},
        'retained': copy.deepcopy(config['retained']), 'commandRecipe': copy.deepcopy(COMMAND_RECIPE), 'inferences': dict(INFERENCES), 'limits': dict(LIMITS), 'limitations': list(LIMITATIONS)}
    encoded(report); check()
    return report, selected_raw, index_bytes, envelope_bytes


def read_unchanged(path, maximum, check):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 <= before.st_size <= maximum, 'Input is not a bounded independent regular leaf')
        parts = []; length = 0
        while True:
            check(); data = os.read(fd, 1048576)
            if not data:
                break
            parts.append(data); length += len(data); require(length <= maximum, 'Retained input grew beyond fixed budget')
        after = os.fstat(fd); current = os.stat(path, follow_symlinks=False)
        identity = lambda row: (row.st_dev, row.st_ino, row.st_size, row.st_mtime_ns, row.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and length == before.st_size, 'Retained input changed')
        return b''.join(parts)
    finally:
        os.close(fd)


def write_output(directory, name, raw):
    fd = os.open(pathlib.Path(directory) / name, os.O_WRONLY | os.O_TRUNC | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        st = os.fstat(fd); require(stat.S_ISREG(st.st_mode) and st.st_nlink == 1, 'Output is not preallocated independent regular leaf')
        remaining = memoryview(raw)
        while remaining:
            count = os.write(fd, remaining); require(count > 0, 'Short owned output write'); remaining = remaining[count:]
    finally:
        os.close(fd)


def main():
    try:
        require(len(sys.argv) == 7, 'Expected config,probe,decoder-log,full-WAVE,PNG,outputs')
        deadline = time.monotonic() + LIMITS['timeoutSeconds']
        def check():
            require(time.monotonic() <= deadline, 'Owned audio-navigation child deadline exhausted', 'audio-navigation-timeout')
        config = json_value(read_unchanged(sys.argv[1], LIMITS['maxConfigBytes'], check), LIMITS['maxConfigBytes'])
        require(config['methodSourceSha256'] == source_record()['sha256'], 'Owned method source differs')
        values = [read_unchanged(path, limit, check) for path, limit in zip(sys.argv[2:6], (LIMITS['maxProbeBytes'], LIMITS['maxDecoderLogBytes'], LIMITS['maxWaveBytes'], LIMITS['maxSpectrogramBytes']))]
        report, selected, index, envelope = build_report(config, *values, check)
        for name, value in ((NAMES['selectedWave'], selected), (NAMES['frameIndex'], index), (NAMES['envelope'], envelope)):
            write_output(sys.argv[6], name, value)
        check(); sys.stdout.buffer.write(encoded(report))
    except (AudioNavigationError, OSError, ValueError, KeyError, TypeError, ZeroDivisionError, OverflowError) as error:
        print(json.dumps({'code': getattr(error, 'code', 'audio-navigation-child-failed'), 'message': str(error)[:1000]}, sort_keys=True), file=sys.stderr)
        raise SystemExit(2)


if __name__ == '__main__':
    main()
