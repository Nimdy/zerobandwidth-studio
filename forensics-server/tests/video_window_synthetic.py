"""Synthetic F7.4 observations of a known control, in the exact retained formats of the pinned tools (ffprobe JSON, showinfo
rows), so the census/probe/extraction join and its refusals can be tested without decoding anything."""
import base64
import json
import struct
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import video_window as vw  # noqa: E402
from functools import lru_cache  # noqa: E402
from video_window_controls import frame as control_frame  # noqa: E402

frame = lru_cache(maxsize=None)(control_frame)

W, H = 64, 48
EVIDENCE = '11111111-2222-4333-8444-555555555555'


def png(width, height):
    rows = b''.join(b'\0' + bytes([90, 120, 150]) * width for _ in range(height))
    chunk = lambda kind, data: struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')


def config(policy, source=None):
    return {'schema': vw.INPUT_SCHEMA, 'input': source or {'evidenceId': EVIDENCE, 'sha256': 'a' * 64, 'byteLength': 4096}, 'policy': policy,
            'decoder': dict(vw.DECODER), 'methodSourceSha256': 'b' * 64}


def header(codec='h264', container='matroska,webm', fmt='yuv420p', width=W, height=H, time_base='1/25', attached=0, stream=0):
    streams = [{'index': 0, 'codec_type': 'audio', 'codec_name': 'aac'}] if stream == 1 else []
    streams.append({'index': stream, 'codec_type': 'video', 'codec_name': codec, 'codec_long_name': 'synthetic', 'profile': 'High', 'pix_fmt': fmt,
                    'width': width, 'height': height, 'time_base': time_base, 'r_frame_rate': '25/1', 'avg_frame_rate': '25/1', 'has_b_frames': 2,
                    'disposition': {'attached_pic': attached}})
    return json.dumps({'streams': streams, 'format': {'format_name': container, 'duration': '600.000000'}}).encode()


def kinds(n):
    return ('I', True) if n % 12 == 0 else ('B', False) if n % 3 else ('P', False)


@lru_cache(maxsize=None)
def sums(data, fmt, width, height):
    return vw.adler(data), vw.plane_sums(data, {'planes': [{'bytesPerRow': r, 'rows': c} for r, c in vw.planes(fmt, width, height)]})


def row(label, n, data, pts, kind, key, fmt='yuv420p', width=W, height=H):
    whole, planes = sums(data, fmt, width, height)
    shown = 'NOPTS' if pts is None else str(pts)
    return ('[showinfo@%s @ 0xdeadbeef] n:%4d pts:%7s pts_time:%-7s duration:      1 duration_time:0.04    fmt:%s cl:left sar:1/1 s:%dx%d i:P iskey:%d type:%s checksum:%s plane_checksum:[%s] mean:[1 2 3] stdev:[0.0 0.0 0.0]\n'
            % (label, n, shown, 'NOPTS' if pts is None else str(pts / 25), fmt, width, height, 1 if key else 0, kind, whole, ' '.join(planes)))


def observations(policy, total=None, pts=lambda n: n, frames=None, probe_records=None, mutate_extract=None, change_at=None, reconfigure_at=None, variant=0, stream=0, time_base='1/25'):
    """Census, probe and extraction of frames(n) (default: the control's frame n), decoded 0..E-1 or to `total` when shorter."""
    end = policy['startOrdinal'] + policy['frameCount']; decoded = min(end, total) if total is not None else end
    frames = frames or (lambda n: frame(n, W, H, variant))
    def log(label):
        lines = ['[mov,mp4 @ 0x1] stream 0 information\n', '[showinfo@%s @ 0xdeadbeef] config in time_base: %s, frame_rate: 25/1\n' % (label, time_base),
                 '[showinfo@%s @ 0xdeadbeef] config out time_base: 0/0, frame_rate: 0/0\n' % label]
        for n in range(decoded):
            if reconfigure_at is not None and n == reconfigure_at:
                lines.append('[showinfo@%s @ 0xdeadbeef] config in time_base: %s, frame_rate: 25/1\n' % (label, time_base))
            kind, key = kinds(n)
            if change_at is not None and n >= change_at:
                lines.append(row(label, n, frame(n, 80, H), pts(n), kind, key, width=80))
            else:
                lines.append(row(label, n, frames(n), pts(n), kind, key))
            lines.append('[showinfo@%s @ 0xdeadbeef] color_range:tv color_space:bt709 color_primaries:bt709 color_trc:bt709\n' % label)
        return ''.join(lines)
    records = []
    for n in range(decoded + 3 if probe_records is None else probe_records):
        kind, key = kinds(n); value = pts(n)
        record = {'media_type': 'video', 'stream_index': policy['streamIndex'], 'key_frame': 1 if key else 0, 'pkt_dts': n - 2, 'best_effort_timestamp': value,
                  'duration': 1, 'pict_type': kind, 'width': W, 'height': H, 'pix_fmt': 'yuv420p', 'interlaced_frame': 0, 'top_field_first': 0}
        if value is not None:
            record['pts'] = value
        else:
            del record['best_effort_timestamp']
        records.append(record)
    extract = log('extract')
    if mutate_extract:
        extract = mutate_extract(extract)
    count = policy['frameCount']; size = vw.preview_dimensions(W, H)
    return {'header': header(stream=stream, time_base=time_base), 'probe': json.dumps({'frames': records}).encode(), 'census': log('census').encode(), 'extract': extract.encode(),
            'raws': [frames(policy['startOrdinal'] + i) for i in range(count)], 'pngs': [png(*size) for _ in range(count)]}


if __name__ == '__main__':
    # Fixture bridge for the TypeScript contract tests: stdin {policy, input, options} -> report and retained blobs (base64).
    request = json.load(sys.stdin); policy = request['policy']; options = request.get('options', {})
    pts = {'missing': lambda n: None if n % 97 == 5 else n}.get(options.get('pts'), lambda n: n)
    if 'ptsTable' in options:  # explicit primary PTS per ordinal, e.g. to share another receipt's stream clock
        pts = options['ptsTable'].__getitem__
    o = observations(policy, total=options.get('total'), pts=pts, time_base=options.get('timeBase', '1/25'))
    cfg = config(policy, request.get('input'))
    report = vw.build_report(cfg, o['header'], o['probe'], o['census'], o['extract'], o['raws'], o['pngs']); names = vw.NAMES
    blobs = {names['header']: o['header'], names['frameProbe']: o['probe'], names['censusLog']: o['census'], names['extractLog']: o['extract'],
             names['config']: vw.encoded(cfg), names['report']: vw.encoded(report), 'command-06.stdout': vw.encoded(report),
             **{vw.FRAME_NAME % i: raw for i, raw in enumerate(o['raws'])}, **{vw.PREVIEW_NAME % i: png for i, png in enumerate(o['pngs'])}}
    for i in range(1, 7):
        for extension in ('stdout', 'stderr'):
            blobs.setdefault('command-%02d.%s' % (i, extension), b'')
    json.dump({'report': report, 'config': cfg, 'blobs': {k: base64.b64encode(v).decode() for k, v in blobs.items()}}, sys.stdout)
