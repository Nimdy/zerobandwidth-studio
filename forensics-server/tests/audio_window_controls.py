"""Deterministic long PCM WAVE controls for F10.2 qualification, written without FFmpeg. Every stored sample is
audio_window_synthetic.sample(ordinal, channel), so the expected decoder output of any window, and the SHA-256 of the
whole decoded stream, are known independently of the decoder under test.

  generate <dir>   write the controls and controls.json (identities and expected whole-stream digests)
  expect <bits> <channels> <start> <count>   print the expected decoder-output PCM of one window as hex
"""
import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from audio_window_synthetic import sample  # noqa: E402

CONTROLS = (  # name, rate, channels, source bits, seconds, extra samples, format
    ('ctl-48k-s16-stereo-150s.wav', 48000, 2, 16, 150, 777, 'pcm'),
    ('ctl-44k1-s24-mono-150s.wav', 44100, 1, 24, 150, 129, 'pcm'),
    ('ctl-32k-s32-stereo-150s-extensible.wav', 32000, 2, 32, 150, 5, 'extensible'),
    ('ctl-48k-f32-stereo-130s.wav', 48000, 2, 32, 130, 0, 'float'),
)


def stored(i, c, bits, kind):
    v = sample(i, c, 16)  # the 16-bit control value; deeper sources carry it in their top bits
    if kind == 'float':
        return struct.pack('<f', v / 32768.0)
    return struct.pack('<h', v) if bits == 16 else struct.pack('<i', v << 8)[:3] if bits == 24 else struct.pack('<i', v << 16)


def decoded(i, c, bits):
    v = sample(i, c, 16)
    return struct.pack('<h', v) if bits == 16 else struct.pack('<i', v << 16)  # pcm_s24le and pcm_s32le decode to s32


def write(path, rate, channels, bits, total, kind):
    block = channels * bits // 8
    if kind == 'pcm':
        fmt = struct.pack('<HHIIHH', 1, channels, rate, rate * block, block, bits)
    elif kind == 'extensible':
        guid = bytes.fromhex('0100000000001000800000aa00389b71')
        fmt = struct.pack('<HHIIHHHHI16s', 65534, channels, rate, rate * block, block, bits, 22, bits, 3 if channels == 2 else 4, guid)
    else:
        fmt = struct.pack('<HHIIHHH', 3, channels, rate, rate * block, block, bits, 0)
    whole, chunk = hashlib.sha256(), 48000
    with open(path, 'wb') as out:
        data_len = total * block
        out.write(b'RIFF' + struct.pack('<I', 4 + 8 + len(fmt) + 8 + data_len) + b'WAVE' + b'fmt ' + struct.pack('<I', len(fmt)) + fmt + b'data' + struct.pack('<I', data_len))
        for first in range(0, total, chunk):
            frames = range(first, min(total, first + chunk))
            out.write(b''.join(stored(i, c, bits, kind) for i in frames for c in range(channels)))
            if kind != 'float':
                whole.update(b''.join(decoded(i, c, bits) for i in frames for c in range(channels)))
    return whole.hexdigest() if kind != 'float' else None


def expect(bits, channels, start, count):
    return b''.join(decoded(i, c, bits) for i in range(start, start + count) for c in range(channels))


if __name__ == '__main__':
    if sys.argv[1] == 'generate':
        root = Path(sys.argv[2]); root.mkdir(parents=True, exist_ok=True); rows = []
        for name, rate, channels, bits, seconds, extra, kind in CONTROLS:
            total = rate * seconds + extra; digest = write(root / name, rate, channels, bits, total, kind)
            raw = (root / name).read_bytes()
            rows.append({'id': name.rsplit('.', 1)[0], 'file': name, 'kind': 'audio/wav', 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw),
                         'sampleRate': rate, 'channels': channels, 'sourceBits': bits, 'format': kind, 'decodedSampleFrames': total, 'expectedDecodedPcmSha256': digest})
        (root / 'controls.json').write_text(json.dumps({'schema': 'f10-2-audio-window-controls/v1', 'entries': rows}, indent=1) + '\n')
        print(json.dumps([(r['id'], r['decodedSampleFrames'], r['byteLength']) for r in rows]))
    elif sys.argv[1] == 'expect':
        sys.stdout.write(expect(*map(int, sys.argv[2:6])).hex())
