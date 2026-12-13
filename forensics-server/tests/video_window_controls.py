"""Deterministic long-video controls for F7.4 qualification. Every frame's native bytes are video_window_controls.frame(...),
written to construction.json BEFORE any encoder runs, so the exact decoder output of any window of a lossless control is known
independently of the decoder under test. Lossy and refusal controls are labelled as such.

  generate <dir>   write the controls, their construction truth and controls.json (identities, codecs, expected outcomes)
"""
import hashlib
import json
import subprocess
import sys
from pathlib import Path

FFMPEG = '/usr/bin/ffmpeg'
FFMPEG_SHA = 'dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88'
GLYPHS = {'0': ('111', '101', '101', '101', '111'), '1': ('010', '110', '010', '010', '111'), '2': ('111', '001', '111', '100', '111'),
          '3': ('111', '001', '111', '001', '111'), '4': ('101', '101', '111', '001', '001'), '5': ('111', '100', '111', '001', '111'),
          '6': ('111', '100', '111', '101', '111'), '7': ('111', '001', '010', '010', '010'), '8': ('111', '101', '111', '101', '111'),
          '9': ('111', '101', '111', '001', '111')}


def luma(ordinal, width, height, variant=0):
    """A recognizable, unique luma plane: five ordinal digits, sixteen ordinal bits and a moving block (variant 1 inverts it)."""
    plane = bytearray(40 + 24 * ((x // 8 + y // 8) % 2) for y in range(height) for x in range(width))
    def box(x0, y0, w, h, value):
        for y in range(max(0, y0), min(height, y0 + h)):
            plane[y * width + max(0, x0):y * width + min(width, x0 + w)] = bytes([value]) * (min(width, x0 + w) - max(0, x0))
    if width >= 64 and height >= 48:
        box(2, 2, 60, 14, 20)
        for digit, char in enumerate('%05d' % ordinal):
            for y, row in enumerate(GLYPHS[char]):
                for x, bit in enumerate(row):
                    if bit == '1':
                        box(5 + digit * 11 + x * 2, 4 + y * 2, 2, 2, 235)
        for bit in range(16):
            box(2 + (bit % 8) * 7, 20 if bit < 8 else 28, 5, 6, 235 if ordinal >> (15 - bit) & 1 else 16)
        box(2 + (ordinal * 7) % (width - 8), 38, 6, 6, 200)
    else:
        for bit in range(16):  # tiny frames: one column per ordinal bit in the top half
            box(bit * width // 16, 0, max(1, width // 16), height // 2, 235 if ordinal >> (15 - bit) & 1 else 16)
        box(0, height // 2, width, height - height // 2, 16 + (ordinal * 37) % 220)
    if variant:
        plane = bytearray(255 - v for v in plane)
    return bytes(plane)


def frame(ordinal, width, height, variant=0):
    """yuv420p native bytes: the luma plane and constant mid-grey chroma."""
    return luma(ordinal, width, height, variant) + bytes([128]) * (2 * ((width + 1) // 2) * ((height + 1) // 2))


# name, frames, width, height, codec family, outcome, recipe key
CONTROLS = (
    ('ctl-ffv1-cfr-20000.mkv', 20000, 64, 48, 'ffv1', 'exact', 'ffv1'),
    ('ctl-x264-lossless-bframes-vfr-12000.mkv', 12000, 64, 48, 'h264', 'exact', 'x264vfr'),
    ('ctl-x264-lossless-bframes-12000.avi', 12000, 64, 48, 'h264', 'exact', 'avi'),
    ('ctl-x265-lossless-10000.mp4', 10000, 64, 48, 'hevc', 'exact', 'x265'),
    ('ctl-vp9-lossless-9000.webm', 9000, 64, 48, 'vp9', 'exact', 'vp9'),
    ('ctl-mpeg4-bframes-10000.avi', 10000, 64, 48, 'mpeg4', 'decoder-relative', 'mpeg4'),
    ('ctl-two-streams-9000.mkv', 9000, 64, 48, 'ffv1', 'exact-stream-1-variant', 'two'),
    ('ctl-geometry-change-10000.mkv', 10000, 64, 48, 'h264', 'exact-before-change;refused-after', 'geometry'),
    ('ctl-max-65536.mkv', 65536, 16, 16, 'ffv1', 'exact', 'tiny'),
    ('ctl-av1-unsupported.mkv', 64, 64, 48, 'av1', 'refused:video-window-unsupported-codec', 'av1'),
    ('ctl-truncated-x264-9000.mkv', 9000, 64, 48, 'h264', 'refused', 'truncated'),
    ('ctl-not-video.bin', 0, 0, 0, None, 'refused', 'garbage'),
)
GEOMETRY_CHANGE_AT, GEOMETRY_SECOND = 9000, (96, 48)


def run(argv, log):
    r = subprocess.run(argv, capture_output=True, timeout=3600)
    log.append({'argv': argv, 'returnCode': r.returncode, 'stderrTail': r.stderr.decode('utf8', 'replace')[-500:]})
    if r.returncode:
        raise SystemExit('Construction command failed: ' + ' '.join(argv) + '\n' + r.stderr.decode('utf8', 'replace')[-2000:])
    return r.stdout


def write_raw(path, frames, width, height, variant=0, start=0):
    with open(path, 'wb') as out:
        for n in range(start, start + frames):
            out.write(frame(n, width, height, variant))


def generate(directory):
    directory = Path(directory); directory.mkdir(mode=0o700)
    assert hashlib.sha256(Path(FFMPEG).read_bytes()).hexdigest() == FFMPEG_SHA, 'FFmpeg differs from the qualified pin'
    # Construction truth first: the oracle digest of every lossless control's frames, before any encoder runs.
    truth = {'schema': 'forensics-video-window-construction/v1', 'declaredBeforeEncoding': True, 'frameRecipe': 'video_window_controls.frame(ordinal,width,height,variant)',
             'controls': {}}
    for name, count, width, height, family, outcome, recipe in CONTROLS:
        if outcome.startswith('exact'):
            digest = hashlib.sha256()
            for n in range(count):
                w, h = GEOMETRY_SECOND if recipe == 'geometry' and n >= GEOMETRY_CHANGE_AT else (width, height)
                digest.update(hashlib.sha256(frame(n, w, h, 1 if recipe == 'two' else 0)).digest())
            truth['controls'][name] = {'frames': count, 'width': width, 'height': height, 'frameHashChainSha256': digest.hexdigest()}
    (directory / 'construction.json').write_text(json.dumps(truth, indent=1, sort_keys=True) + '\n')
    work = directory / 'construction'; work.mkdir(); log = []
    common = [FFMPEG, '-nostdin', '-hide_banner', '-y', '-v', 'error', '-threads', '1']
    raw = lambda w, h, rate='25': ['-f', 'rawvideo', '-pixel_format', 'yuv420p', '-video_size', '%dx%d' % (w, h), '-framerate', rate, '-i']
    out_common = ['-an', '-sn', '-dn', '-fps_mode', 'passthrough', '-fflags', '+bitexact', '-flags:v', '+bitexact']
    x264_lossless = ['-c:v', 'libx264', '-qp', '0', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-threads:v', '1',
                     '-x264-params', 'threads=1:bframes=3:b-adapt=0:b-pyramid=normal:keyint=250:min-keyint=25:scenecut=0']  # x264 emits no B-frames when lossless (measured I/P only); exact B-frame reorder is the HEVC control
    for name, count, width, height, family, outcome, recipe in CONTROLS:
        target = directory / name
        if recipe == 'garbage':
            target.write_bytes(b'F7.4 fixed non-video control\x00\xff\x01' * 64); continue
        source = work / (name + '.yuv'); write_raw(source, count, width, height, 1 if recipe == 'two' else 0)
        if recipe in ('ffv1', 'tiny'):
            run([*common, *raw(width, height), str(source), *out_common, '-c:v', 'ffv1', '-level', '3', '-g', '1', '-threads:v', '1', '-pix_fmt', '+yuv420p', str(target)], log)
        elif recipe == 'x264vfr':
            # Irregular presentation times on a 1/1000 clock: 40 ms steps with an extra 20 ms every fifth frame.
            run([*common, *raw(width, height), str(source), '-vf', 'settb=1/1000,setpts=N*40+20*floor(N/5)', '-enc_time_base', '1:1000', *out_common, *x264_lossless, str(target)], log)
        elif recipe == 'avi':
            run([*common, *raw(width, height), str(source), *out_common, *x264_lossless, str(target)], log)
        elif recipe == 'x265':
            run([*common, *raw(width, height), str(source), *out_common, '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-x265-params', 'lossless=1:pools=1:frame-threads=1:bframes=4:keyint=250:log-level=error', str(target)], log)
        elif recipe == 'vp9':
            run([*common, *raw(width, height), str(source), *out_common, '-c:v', 'libvpx-vp9', '-lossless', '1', '-pix_fmt', 'yuv420p', '-auto-alt-ref', '1', '-lag-in-frames', '16', '-g', '250', '-row-mt', '0', '-threads:v', '1', str(target)], log)
        elif recipe == 'mpeg4':
            run([*common, *raw(width, height), str(source), *out_common, '-c:v', 'mpeg4', '-q:v', '4', '-bf', '2', '-g', '120', '-threads:v', '1', str(target)], log)
        elif recipe == 'two':
            base = work / 'two-base.yuv'; write_raw(base, count, width, height, 0)
            run([*common, *raw(width, height), str(base), *raw(width, height), str(source), '-map', '0:v', '-map', '1:v', *out_common, '-c:v', 'ffv1', '-level', '3', '-g', '1', '-threads:v', '1', '-pix_fmt', '+yuv420p', str(target)], log)
        elif recipe == 'geometry':
            first, second = work / 'geo-a.h264', work / 'geo-b.h264'
            write_raw(source, GEOMETRY_CHANGE_AT, width, height)
            run([*common, *raw(width, height), str(source), *out_common, *x264_lossless[:-1], x264_lossless[-1] + ':repeat-headers=1', '-f', 'h264', str(first)], log)
            later = work / 'geo-b.yuv'; write_raw(later, count - GEOMETRY_CHANGE_AT, *GEOMETRY_SECOND, start=GEOMETRY_CHANGE_AT)
            run([*common, *raw(*GEOMETRY_SECOND), str(later), *out_common, *x264_lossless[:-1], x264_lossless[-1] + ':repeat-headers=1', '-f', 'h264', str(second)], log)
            joined = work / 'geo.h264'; joined.write_bytes(first.read_bytes() + second.read_bytes())
            run([*common, '-fflags', '+genpts', '-r', '25', '-f', 'h264', '-i', str(joined), '-map', '0:v:0', '-c:v', 'copy', str(target)], log)
        elif recipe == 'av1':
            run([*common, *raw(width, height), str(source), *out_common, '-c:v', 'libaom-av1', '-cpu-used', '8', '-crf', '40', '-threads:v', '1', str(target)], log)
        elif recipe == 'truncated':
            whole = work / 'whole.mkv'
            run([*common, *raw(width, height), str(source), *out_common, '-c:v', 'libx264', '-crf', '20', '-threads:v', '1', '-x264-params', 'threads=1:keyint=250', str(whole)], log)
            data = whole.read_bytes(); target.write_bytes(data[:len(data) * 6 // 10])
        source.unlink()
    for scratch in work.glob('*.yuv'):
        scratch.unlink()
    controls = {'schema': 'forensics-video-window-controls/v1', 'constructionSha256': hashlib.sha256((directory / 'construction.json').read_bytes()).hexdigest(),
                'ffmpegSha256': FFMPEG_SHA, 'geometryChangeAt': GEOMETRY_CHANGE_AT, 'geometrySecond': list(GEOMETRY_SECOND), 'controls': []}
    for name, count, width, height, family, outcome, recipe in CONTROLS:
        data = (directory / name).read_bytes()
        controls['controls'].append({'basename': name, 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data), 'frames': count,
                                     'width': width, 'height': height, 'codecFamily': family, 'outcome': outcome, 'recipe': recipe})
    (directory / 'controls.json').write_text(json.dumps(controls, indent=1, sort_keys=True) + '\n')
    (work / 'commands.json').write_text(json.dumps(log, indent=1) + '\n')
    print(json.dumps({c['basename']: c['byteLength'] for c in controls['controls']}, indent=1))


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] != 'generate':
        raise SystemExit(__doc__)
    generate(sys.argv[2])
