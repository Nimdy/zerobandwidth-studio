"""Qualification measurement, not a test: F4 vs scene-geometry-incremental/v1 on textured-object-ring/v1.

Run on the Spark with the geometry interpreter:  python3.12 -B measure_incremental_fixture.py OUTDIR [--quick]
Prints one JSON document. F4 is run at its own cap (16 frames, evenly spaced from the 24-view ring); the new
method runs on all 24 and on the same 16. Repeat runs measure determinism at 1 and at the declared 4 threads.
"""
import hashlib
import json
import math
import pathlib
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent));sys.path.insert(0, str(HERE))

import numpy as np  # noqa: E402
import geometry_child as f4  # noqa: E402
import geometry_incremental as inc  # noqa: E402
from generate_incremental_fixture import generate, write, incremental_request, f4_frames  # noqa: E402
from geometry_qualification_metrics import compare_solution  # noqa: E402


def metrics(view, truth, ordinals):
    m = compare_solution(view, truth, {frame['id']: ordinals[n] for n, frame in enumerate(view['frames'])})
    return {'registered': m['registeredFrames'], 'selected': m['selectedFrames'], 'normalizedCenterRms': (m['trajectoryError'] or {}).get('normalizedRms'),
            'relativeRotationRmsDegrees': m['relativeRotationRmsDegrees'],
            'absoluteRotationMaxDegrees': max(m['absoluteRotationErrorsDegrees']) if m['absoluteRotationErrorsDegrees'] else None}


def run_new(rows, truth, ordinals, width, height, **policy):
    request, paths = incremental_request(rows, width, height, **policy)
    started = time.monotonic();result, details, _ = inc.solve(request, paths);seconds = time.monotonic() - started
    out = {'seconds': seconds, 'digest': hashlib.sha256(inc.encoded(result)).hexdigest(), 'summary': result['summary'],
           'models': [{'index': m['index'], 'status': m['status'], 'registered': m['registeredCount'], 'points': m['pointCount'], 'flagged': m['guardFlaggedFrameIds']} for m in result['models']],
           'components': [len(c) for c in result['matchGraph']['components']]}
    if result['primaryModelIndex'] is not None:
        out['primaryMetrics'] = metrics(result['primaryView'], truth, ordinals)
    return out, result


def run_f4(rows, truth, ordinals, width, height):
    frames = f4_frames(rows, width, height)
    policy = {'version': 'reference-geometry-policy/v1', 'cameraModel': 'PINHOLE', 'intrinsicsMode': 'assumed', 'calibrationEvidenceId': None,
              'focalLengthFactor': 1.2, 'maxFeatures': 1024, 'matchRatio': .8, 'ransacMaxError': 2, 'randomSeed': 7, 'sensitivity': 'bounded-v1'}
    paths = {sha: str(path) for path, sha in rows};arrays = {}
    started = time.monotonic()
    features, descriptors, _ = f4.extraction(frames, paths, policy, arrays)
    result, details = f4.solve(frames, features, descriptors, policy, None, arrays)
    return {'seconds': time.monotonic() - started, 'metrics': metrics(result, truth, ordinals), 'degeneracies': result['support']['degeneracies']}


def main():
    out = pathlib.Path(sys.argv[1]);out.mkdir(parents=True, exist_ok=True);quick = '--quick' in sys.argv
    width, height = 640, 480;report = {'fixture': 'textured-object-ring/v1', 'width': width, 'height': height, 'focal': 1.2 * width}
    images, truth = generate('ring', 24, width, height);(out / 'ring').mkdir(exist_ok=True);rows = write(out / 'ring', images)
    every = list(range(24));sixteen = [round(i * 24 / 16) for i in range(16)]
    report['f4Ring16'] = run_f4([rows[i] for i in sixteen], truth, sixteen, width, height)
    report['newRing24'], _ = run_new(rows, truth, every, width, height)
    report['newRing16'], _ = run_new([rows[i] for i in sixteen], truth, sixteen, width, height)
    if not quick:
        repeats = {}
        for threads in (1, 4):
            digests = [run_new(rows, truth, every, width, height, threads=threads)[0] for _ in range(2)]
            repeats[str(threads)] = {'digests': [d['digest'] for d in digests], 'identical': digests[0]['digest'] == digests[1]['digest'], 'seconds': [d['seconds'] for d in digests],
                                     'registered': [d['summary']['registeredInPrimary'] for d in digests], 'metrics': [d.get('primaryMetrics') for d in digests]}
        report['determinism'] = repeats
        images2, truth2 = generate('two-clusters', 24, width, height);(out / 'two').mkdir(exist_ok=True);rows2 = write(out / 'two', images2)
        report['newTwoClusters24'], _ = run_new(rows2, truth2, every, width, height)
        f4_two = [rows2[i] for i in sixteen]
        report['f4TwoClusters16'] = run_f4(f4_two, truth2, sixteen, width, height)
    print(json.dumps(report, indent=1, default=lambda v: v.tolist() if isinstance(v, np.ndarray) else str(v)))


if __name__ == '__main__':
    main()
