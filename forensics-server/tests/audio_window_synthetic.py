"""Synthetic F10.2 observations with exactly the shape the pinned FFmpeg/FFprobe write (verified against them on the DGX):
an ffprobe header, an ashowinfo census and extraction log, the hash muxer's digest file and the covering PCM. The PCM is a
pure function of (sample ordinal, channel), so every window has an independently known expected value. Not a decode."""
import base64
import hashlib
import json
import math
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import audio_window as aw  # noqa: E402

FORMATS = {16: ('pcm_s16le', 's16', '<h', 2), 24: ('pcm_s24le', 's32', '<i', 4), 32: ('pcm_s32le', 's32', '<i', 4)}


def sample(i, c, bits):
    """The known control: a position ramp plus a 440 Hz tone, scaled to the source depth; s24 decodes to s32 (<< 8)."""
    v = ((i * (c + 3)) % 20000) - 10000 + int(3000 * math.sin(2 * math.pi * 440 * i / 48000))
    return v if bits == 16 else (v << 8) << 8 if bits == 24 else v << 16


def pcm(first, count, channels, bits):
    code = '<%d%s' % (count * channels, 'h' if bits == 16 else 'i')
    return struct.pack(code, *(sample(i, c, bits) for i in range(first, first + count) for c in range(channels)))


def header(rate=8000, channels=2, bits=16, codec=None, container='wav'):
    name, fmt = (codec, 'fltp') if codec else FORMATS[bits][:2]
    return json.dumps({'streams': [{'index': 0, 'codec_type': 'audio', 'codec_name': name, 'sample_fmt': fmt, 'sample_rate': str(rate),
                                    'channels': channels, 'bits_per_sample': bits, 'time_base': '1/%d' % rate, 'duration_ts': 0}],
                       'format': {'format_name': container, 'duration': '150.000000'}}).encode()


def adler(raw):
    return '%08X' % (zlib.adler32(raw, 0) & 0xffffffff)


def frame_line(label, n, pts, raw, rate, channels, count, fmt):
    a = adler(raw)
    return '[ashowinfo@%s @ 0xaaaa] n:%d pts:%d pts_time:%s fmt:%s channels:%d chlayout:%d channels rate:%d nb_samples:%d checksum:%s plane_checksums: [ %s ]' % (
        label, n, pts, pts / rate, fmt, channels, channels, rate, count, a, a)


def observations(policy, rate=8000, channels=2, bits=16, frame=1024, total=8000 * 75 + 333):
    """header, census log, hash file, extraction log and covering PCM for a policy over the known control."""
    fmt = FORMATS[bits][1]; counts = [frame] * (total // frame) + ([total % frame] if total % frame else [])
    source = '[graph_0_in_0_0 @ 0xbbbb] tb:1/%d samplefmt:%s samplerate:%d chlayout:%d channels' % (rate, fmt, rate, channels)
    whole = hashlib.sha256(); census, position = [source], 0
    rows = []
    for n, count in enumerate(counts):
        raw = pcm(position, count, channels, bits); whole.update(raw)
        census.append(frame_line('census', n, position, raw, rate, channels, count, fmt)); rows.append((position, count)); position += count
    start, end = policy['startSample'], policy['startSample'] + policy['sampleCount']
    k = next(i for i, (p, c) in enumerate(rows) if p + c > start); m = next(i for i, (p, c) in enumerate(rows) if p + c >= end) if end <= total else len(rows) - 1
    extract, covering = [source], b''
    for j, (p, c) in enumerate(rows[k:m + 1]):
        raw = pcm(p, c, channels, bits); covering += raw
        extract.append(frame_line('extract', j, p, raw, rate, channels, c, fmt))
    return {'header': header(rate, channels, bits), 'census': ('\n'.join(census) + '\n').encode(), 'hash': ('SHA256=%s\n' % whole.hexdigest()).encode(),
            'extract': ('\n'.join(extract) + '\n').encode(), 'covering': covering}


def config(policy, input_=None):
    return {'schema': aw.INPUT_SCHEMA, 'input': input_ or {'evidenceId': '00000000-0000-4000-8000-000000000001', 'sha256': 'a' * 64, 'byteLength': 64},
            'policy': policy, 'decoder': dict(aw.DECODER), 'methodSourceSha256': aw.source_record()['sha256']}


if __name__ == '__main__':
    # Fixture bridge for the TypeScript contract tests: stdin {policy, input, options} -> report and retained blobs (base64).
    request = json.load(sys.stdin); policy = request['policy']; options = request.get('options', {})
    o = observations(policy, options.get('rate', 8000), options.get('channels', 2), options.get('bits', 16), options.get('frame', 1024), options.get('total', 8000 * 75 + 333))
    cfg = config(policy, request.get('input')); report, selected, wav = aw.build_report(cfg, o['header'], o['census'], o['hash'], o['extract'], o['covering'])
    names = aw.NAMES
    blobs = {names['header']: o['header'], names['censusLog']: o['census'], names['censusHash']: o['hash'], names['extractLog']: o['extract'],
             names['coveringRaw']: o['covering'], names['selectedRaw']: selected, names['preview']: wav, names['config']: aw.encoded(cfg),
             names['report']: aw.encoded(report), 'command-04.stdout': aw.encoded(report)}
    for i in range(1, 5):
        for extension in ('stdout', 'stderr'):
            blobs.setdefault('command-%02d.%s' % (i, extension), b'')
    json.dump({'report': report, 'config': cfg, 'blobs': {k: base64.b64encode(v).decode() for k, v in blobs.items()}}, sys.stdout)
