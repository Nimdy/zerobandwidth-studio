"""Construct bounded owned F10.1 controls, never independent recording evidence.

Run only inside the reviewed private DGX CPU fence. The two FFmpeg derivatives
use the exact pre-existing pinned executable; no download, install or live data.
The manifest records construction and exact bytes, without attributing a device.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess

FFMPEG_SHA = 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88'
VERSION = 'ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers'
RATE = 8000
COUNT = 16384


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def wav(raw, bits, channels=2, scalar='integer'):
    code = 3 if scalar == 'float' else 1
    stride = channels * bits // 8
    fmt = struct.pack('<HHIIHH', code, channels, RATE, RATE * stride, stride, bits)
    return b'RIFF' + struct.pack('<I', 36 + len(raw)) + b'WAVEfmt ' + struct.pack('<I', 16) + fmt + b'data' + struct.pack('<I', len(raw)) + raw


def construct(output, ffmpeg):
    if os.environ.get('ZB_CPU_DEVICE_FENCE') != 'landlock-device-tools/v2' or os.environ.get('ZB_CPU_TEST_MODE') != '1':
        raise RuntimeError('Inherited private native CPU device/tool fence is required')
    output = Path(output)
    task = Path(os.environ['ZB_AUDIO_NATIVE_TASK_ROOT']).resolve(strict=True)
    if not output.is_absolute() or output.exists() or output.parent.resolve(strict=True) != output.parent or not output.is_relative_to(task):
        raise RuntimeError('A new absolute directory inside the private task is required')
    ffmpeg = Path(ffmpeg).resolve(strict=True)
    if digest(ffmpeg.read_bytes()) != FFMPEG_SHA:
        raise RuntimeError('Pinned FFmpeg executable identity differs')
    version = subprocess.run([str(ffmpeg), '-version'], capture_output=True, check=True, timeout=5).stdout.decode().splitlines()[0]
    if version != VERSION:
        raise RuntimeError('Pinned FFmpeg version differs')
    output.mkdir(mode=0o700)
    controls = []
    s16 = [-32768, 0, 0, 16384, 32767, 0, -1, 1]
    s32 = [-2147483648, 0, 0, 1073741824, 2147483647, 0, -1, 1]
    floats = [0.0, -0.0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5]

    def add(alias, basename, raw, description, expected_native=None, source_pcm=None, commands=None):
        path = output / basename
        with path.open('xb') as stream:
            stream.write(raw)
        record = {'alias': alias, 'basename': basename, 'sha256': digest(raw), 'byteLength': len(raw), 'description': description,
                  'construction': 'owned-deterministic-control;not-independent-physical-capture', 'expectedNativeFormat': expected_native,
                  'sampleRate': RATE, 'sampleFrames': COUNT, 'channels': 2}
        if source_pcm is not None:
            record['originalPackedPCM'] = {'sha256': digest(source_pcm), 'byteLength': len(source_pcm)}
        if commands is not None:
            record['generationCommands'] = commands
        controls.append(record)

    raw16 = b''.join(struct.pack('<hh', s16[(i // 32) % 8], 0 if (i // 1024) % 2 == 0 else s16[(i // 16 + 3) % 8]) for i in range(COUNT))
    raw32 = b''.join(struct.pack('<ii', s32[(i // 32) % 8], s32[(i // 16 + 3) % 8]) for i in range(COUNT))
    raw_float = b''.join(struct.pack('<ff', floats[i % 8], floats[(i + 3) % 8]) for i in range(COUNT))
    bad_float = bytearray(raw_float)
    struct.pack_into('<I', bad_float, 4096 * 8, 0x7fc00001)
    raw_u8 = bytes((i * 17 + c * 31) % 256 for i in range(COUNT) for c in range(2))
    add('s16', 'controlled-s16-stereo.wav', wav(raw16, 16), 'Known integer endpoints, digital silence, isolated channels and adjacent steps; sample-count identity is construction truth.', 's16', raw16)
    add('s32', 'controlled-s32-stereo.wav', wav(raw32, 32), 'Known signed 32-bit carrier codes and endpoints; no hardware precision inference.', 's32', raw32)
    add('float', 'controlled-float-stereo.wav', wav(raw_float, 32, scalar='float'), 'Finite float32 ±0, ±1, half and above-unity values.', 'flt', raw_float)
    add('nonfinite', 'controlled-nonfinite-float.wav', wav(bad_float, 32, scalar='float'), 'One NaN bit pattern at sample frame4096 channel0; selected nonfinite must refuse.', 'flt', bad_float)
    add('unsupported', 'controlled-u8-stereo.wav', wav(raw_u8, 8), 'Valid unsigned 8-bit PCM carrier, unsupported by audio-inspection/v1.', 'u8', raw_u8)
    add('malformed', 'controlled-malformed.bin', b'not-an-audio-container\x00\xff', 'Deliberately malformed encoded source; decoder refusal is expected.')

    base = [str(ffmpeg), '-nostdin', '-n', '-hide_banner', '-loglevel', 'error', '-threads', '1', '-filter_threads', '1', '-filter_complex_threads', '1']
    commands = [
        ('aac', 'controlled-aac.aac', base + ['-i', str(output / 'controlled-s16-stereo.wav'), '-map', '0:a:0', '-c:a', 'aac', '-b:a', '64k', '-threads', '1', '-f', 'adts', str(output / 'controlled-aac.aac')], 'Lossy AAC encoding of the owned S16 control; decoded samples, padding and planar scalar format must be observed, not assumed.'),
        ('av-gap', 'controlled-av-gap.mkv', base + ['-copyts', '-i', str(output / 'controlled-s16-stereo.wav'), '-f', 'lavfi', '-i', 'testsrc=size=32x24:rate=4:duration=2.048', '-filter_complex', '[0:a]asetnsamples=n=1024:p=0,asetpts=PTS+if(gte(N\\,8192)\\,1/TB\\,0)[a]', '-map', '1:v:0', '-map', '[a]', '-c:v', 'ffv1', '-pix_fmt', 'bgr0', '-c:a', 'pcm_s16le', '-threads', '1', '-fps_mode', 'passthrough', str(output / 'controlled-av-gap.mkv')], 'Synthetic video plus owned S16 samples; an intentional one-second audio timestamp offset starts at native sample8192. Observed filter and packet clocks remain distinct.')]
    for alias, basename, command, description in commands:
        completed = subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, timeout=20)
        if completed.returncode != 0:
            (output / (alias + '-construction-failure.json')).write_text(json.dumps({'command': command, 'exitCode': completed.returncode, 'stderr': completed.stderr.decode(errors='replace')}, indent=2))
            raise RuntimeError('Owned derivative construction failed; no automatic retry: ' + alias)
        raw = (output / basename).read_bytes()
        # The FFmpeg-owned file already exists; record it without overwriting.
        record = {'alias': alias, 'basename': basename, 'sha256': digest(raw), 'byteLength': len(raw), 'description': description,
                  'construction': 'owned-pinned-ffmpeg-derivative;not-independent-physical-capture', 'expectedNativeFormat': 'fltp' if alias == 'aac' else 's16',
                  'sampleRate': RATE, 'sampleFrames': None if alias == 'aac' else COUNT, 'channels': 2, 'generationCommands': [command],
                  'parent': {'basename': 'controlled-s16-stereo.wav', 'sha256': controls[0]['sha256']}, 'ffmpegSha256': FFMPEG_SHA}
        controls.append(record)
    manifest = {'schema': 'forensics-audio-controlled-corpus/v1', 'scope': 'owned-deterministic-engineering-controls;no-independent-recording-or-capture-claims',
                'generatorSourceSha256': digest(Path(__file__).read_bytes()), 'ffmpegSha256': FFMPEG_SHA, 'ffmpegVersionFirstLine': VERSION, 'controls': controls}
    with (output / 'manifest.json').open('x') as stream:
        json.dump(manifest, stream, indent=2, sort_keys=True)
    print(json.dumps({'directory': str(output), 'manifestSha256': digest((output / 'manifest.json').read_bytes()), 'controls': len(controls)}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True)
    parser.add_argument('--ffmpeg', required=True)
    args = parser.parse_args()
    construct(args.output, args.ffmpeg)
