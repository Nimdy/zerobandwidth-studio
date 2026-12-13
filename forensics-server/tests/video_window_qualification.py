"""F7.4 native qualification: run a plan through the real service execution (scripts/forensics-corpus/instrument_run.py, the
service's own Inventory, protocol, Runner and analyze()) and check every completed window independently:

  exact             retained native bytes equal video_window_controls.frame(ordinal, ...) of the construction truth
  decoder-relative  retained frames equal, by SHA-256 at the same ordinal, an independent complete decode of the stream by the
                    pinned FFmpeg with a four-thread (frame-threaded) decoder and the framehash muxer; this agreement is relative to
                    that decoder and is not independently known source pixels
  refused:CODE      the attempt is refused with exactly that code and publishes no observation

  run <plan.json> <service-dir> <capsule> <instrument_run.py> <python> <work-dir> <out.json>
Launch inside the scope the Inventory accepts (see instrument_run.py). Media are read in place, never modified.
"""
import hashlib
import json
import subprocess
import sys
import time
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from video_window_controls import frame  # noqa: E402

FFMPEG = '/usr/bin/ffmpeg'


def framehashes(source, stream, fmt):
    """Per-frame SHA-256 of a complete, independently invoked decode in decoder output order."""
    r = subprocess.run([FFMPEG, '-nostdin', '-hide_banner', '-v', 'error', '-threads', '4', '-copyts', '-noautorotate', '-i', str(source), '-map', '0:%d' % stream,
                        '-an', '-sn', '-dn', '-fps_mode', 'passthrough', '-c:v', 'rawvideo', '-threads:v', '1', '-pix_fmt', '+' + fmt, '-f', 'framehash', '-hash', 'sha256', '-'],
                       capture_output=True, timeout=3600)
    assert r.returncode == 0, r.stderr[-500:]
    return [line.split(',')[-1].strip().removeprefix('SHA256=') for line in r.stdout.decode().splitlines() if line and not line.startswith('#')]


def run(plan_path, service, capsule, instrument, python, work, out_path):
    plan = json.loads(Path(plan_path).read_text()); work = Path(work); work.mkdir(mode=0o700, exist_ok=True)
    sys.path.insert(0, service); import protocol  # noqa: E402
    requests = []
    for row in plan['runs']:
        source = Path(row['source']); data = source.read_bytes()
        request = {'analyzer': {'id': 'video-window-inspection', 'version': '1'}, 'resources': protocol.resources('video-window-inspection'),
                   'parameters': {'version': 'video-window-inspection/v1', 'streamIndex': row['stream'], 'startOrdinal': row['start'], 'frameCount': row['count']},
                   'inputs': [{'evidenceId': str(uuid.uuid4()), 'sha256': hashlib.sha256(data).hexdigest(), 'byteLength': len(data), 'role': 'source', 'ordinal': 0}]}
        requests.append({'key': row['key'], 'request': request, 'sourcePath': str(source)})
    (work / 'requests.json').write_text(json.dumps({'requests': requests}, indent=1) + '\n')
    started = time.monotonic()
    done = work / 'instrument.json'
    if not (done.exists() and 'finishedAt' in json.loads(done.read_text())):  # a completed native run is reused, never repeated
      r = subprocess.run([python, '-I', '-B', instrument, '--service-dir', service, '--capsule', capsule, '--requests', str(work / 'requests.json'),
                        '--scratch', str(work / 'scratch'), '--out', str(work / 'instrument.json')], capture_output=True, text=True)
      assert r.returncode == 0, r.stdout[-2000:] + r.stderr[-2000:]
    result = json.loads((work / 'instrument.json').read_text()); runs = {x['key']: x for x in result['runs']}
    checks, cache = [], {}
    for row in plan['runs']:
        x = runs[row['key']]; expect = row['expect']; check = {'key': row['key'], 'expect': expect, 'status': x['status'], 'code': x['code'], 'message': (x['message'] or '')[:300]}
        if expect.startswith('refused:'):
            check['pass'] = x['status'] in ('refused', 'failed') and x['code'] == expect.split(':', 1)[1] and not x['findings']
        elif x['status'] != 'completed':
            check['pass'] = False
        else:
            directory = Path(x['outputsDirectory']); report = json.loads((directory / 'report.json').read_text())
            frames = report['frames']; ordinals = [f['outputOrdinal'] for f in frames]
            raws = [(directory / f['basename']).read_bytes() for f in frames]
            ok = ordinals == list(range(row['start'], row['start'] + row['count'])) and all(hashlib.sha256(b).hexdigest() == f['sha256'] for b, f in zip(raws, frames))
            if expect == 'exact':
                truth = [frame(n, row['width'], row['height'], row.get('variant', 0)) for n in ordinals]
                check['independentlyKnownPixels'] = all(a == b for a, b in zip(raws, truth)); ok = ok and check['independentlyKnownPixels']
            else:
                key = (row['source'], row['stream'])
                if key not in cache:
                    cache[key] = framehashes(row['source'], row['stream'], report['native']['pixelFormat'])
                reference = cache[key]
                check['referenceFrames'] = len(reference)
                check['decoderRelativeAgreement'] = len(reference) > ordinals[-1] and all(reference[n] == f['sha256'] for n, f in zip(ordinals, frames))
                ok = ok and check['decoderRelativeAgreement']
            coverage = [f for f in x['findings'] if f['name'] == 'video-window-selected-frame-count'][0]
            ok = ok and coverage['value'] == row['count'] and coverage['scope']['startOrdinal'] == row['start'] and coverage['scope']['streamIndex'] == row['stream']
            check.update(pass_=None, decodedPrefixFrames=report['census']['decodedPrefixFrames'], pictureTypes=[f['pictureType'] for f in frames],
                         keyFrames=[f['keyFrame'] for f in frames], rawPts=[f['rawPts'] for f in frames], pktDts=[f['pktDts'] for f in frames],
                         prefixTiming={k: v['count'] for k, v in report['timing']['prefix'].items() if isinstance(v, dict)}, codec=report['native']['codecName'],
                         cadence=report['timing']['cadenceSummary']['status'], firstSha256=frames[0]['sha256'])
            check.pop('pass_'); check['pass'] = bool(ok)
        checks.append(check)
    summary = {'schema': 'forensics-video-window-qualification/v1', 'implementationSha256': result['implementationSha256'], 'isolation': result['isolation']['available'],
               'registry': [a for a in result['registry']['analyzers'] if a['id'] == 'video-window-inspection'], 'seconds': round(time.monotonic() - started, 1),
               'passed': sum(c['pass'] for c in checks), 'total': len(checks), 'checks': checks,
               'timings': {k: [(c['tool'], round(c.get('wallSeconds') or 0, 2)) for c in (v.get('execution') or {}).get('commands', [])] for k, v in runs.items()}}
    Path(out_path).write_text(json.dumps(summary, indent=1) + '\n')
    print(json.dumps({'passed': summary['passed'], 'total': summary['total'], 'failed': [c['key'] for c in checks if not c['pass']]}))


if __name__ == '__main__':
    if len(sys.argv) != 9 or sys.argv[1] != 'run':
        raise SystemExit(__doc__)
    run(*sys.argv[2:])
