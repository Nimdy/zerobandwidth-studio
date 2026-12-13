"""Verification run, CPU only, on synthetic data: the six parameter names the DA3-BASE checkpoint lacks cannot change any
output the provider keeps.

The six names are aliases: DualDPT puts one LayerNorm into all four auxiliary projections, and the checkpoint stores it
once, under level 0 (`load_weights` refuses unless each name is that loaded tensor). They resolve to two tensors, the
shared LayerNorm's weight and bias; this check overwrites those two tensors.

    HF_HUB_OFFLINE=1 CUDA_VISIBLE_DEVICES= <root>/env/bin/python -I -B absent_weights_check.py --root <root> --out DIR

This is NOT one of the four approved TUM runs and reads no photograph. The input is a procedural 2-view image pair
(gradient plus seeded noise, 168x126, processed at that size). The network is built from the verified weights on the
CPU, under the import guard. The provider's whole path (`da3_provider.reconstruct`, then `write_outputs`) runs four
times, with the shared weight and bias set to:
  as-loaded         the checkpoint's values, what every run uses;
  zeros             all zeros;
  large-random      N(0, 1) x 1000 from a fixed seed;
  as-loaded-repeat  back to the checkpoint's values (determinism control).
Passes only if:
- every written artifact (raw outputs, depth, confidence, cameras, geometry), the raw-output digest and the
  reconstruction document are byte-identical across all four settings;
- the auxiliary ray output, captured inside the head before DA3 deletes it, differs between as-loaded, zeros and
  large-random (positive control: the perturbed tensors are live, and the comparison could have failed);
- one LayerNorm module sits at all four auxiliary positions, and it executes once per forward pass (through
  output_conv2_aux[-1], model/dualdpt.py:255);
- the import audit allows the run, and CUDA is never initialised.
Writes DIR/absent-weights-check.json and the four output directories. Exit 0 pass, 1 fail, 2 refusal, 3 guard refusal.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import resource
import sys
import time

HERE = pathlib.Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import import_guard  # noqa: E402  (first: nothing from DA3 may load before the guard)

SETTINGS = ('as-loaded', 'zeros', 'large-random', 'as-loaded-repeat')
SOURCE_W, SOURCE_H, PROCESS_RES = 168, 126, 168
SEED = 20261211
LABEL = ('verification run on synthetic data, CPU only: not one of the four approved TUM subsets; no TUM frame or other '
         'photograph was read')


def synthetic_views(np):
    """Two procedural 168x126 RGB views: colour gradients plus seeded noise, the second shifted 6 px with fresh noise."""
    rng = np.random.default_rng(SEED)
    v, u = np.mgrid[0:SOURCE_H, 0:SOURCE_W].astype(np.float64)
    base = np.stack([u / SOURCE_W, v / SOURCE_H, 0.5 + 0.5 * np.sin(u / 9.0) * np.cos(v / 7.0)], -1) * 200.0
    views = []
    for i, shift in enumerate((0, 6)):
        img = np.roll(base, shift, axis=1) + rng.normal(0, 18.0, base.shape)
        views.append(({'key': 'synthetic-%d' % i, 'file': 'synthetic', 'sha256': None},
                      np.clip(img, 0, 255).astype(np.uint8)))
    return views


def digest_tensor(t) -> str:
    return hashlib.sha256(t.detach().float().cpu().contiguous().numpy().tobytes()).hexdigest()


def main(argv=None) -> int:
    os.environ.setdefault('HF_HUB_OFFLINE', '1')
    os.environ['CUDA_VISIBLE_DEVICES'] = ''
    p = argparse.ArgumentParser(prog='absent_weights_check')
    p.add_argument('--root', required=True)
    p.add_argument('--out', required=True)
    p.add_argument('--threads', type=int, default=8)
    args = p.parse_args(argv)
    t0 = time.monotonic()
    guard = import_guard.install(import_guard.load_allowlist(HERE / 'allowlist.json'))
    import numpy as np
    import da3_provider as dp
    import da3_cli
    out = pathlib.Path(args.out)
    if out.exists():
        raise dp.ProviderRefusal('%s exists; a check is never overwritten' % out)
    lock = da3_cli._lock()
    w, config_path, weights_path = da3_cli._weights(pathlib.Path(args.root), lock)
    dp.verify_file(config_path, w['files']['config.json']['sha256'], w['files']['config.json']['bytes'], 'config.json')
    dp.verify_file(weights_path, w['files']['model.safetensors']['sha256'], w['files']['model.safetensors']['bytes'], 'model.safetensors')
    import da3_network
    import torch
    torch.set_num_threads(args.threads)  # no use_deterministic_algorithms: it imports torch._inductor (sympy, triton)
    model = da3_network.build(json.loads(config_path.read_text()))
    model.eval()
    load = da3_network.load_weights(model, weights_path)  # refuses unless every absent name aliases its level-0 twin
    aux = model.head.scratch.output_conv2_aux
    shared_module = all(aux[level][2] is aux[0][2] for level in range(4))
    # The six names resolve to two tensors (the shared LayerNorm's weight and bias); perturb each tensor once.
    absent = {}
    for name in dp.KNOWN_ABSENT:
        t = model.get_parameter(name)
        if not any(t is u for u in absent.values()):
            absent[name] = t
    initial = {name: t.detach().clone() for name, t in absent.items()}
    gen = torch.Generator().manual_seed(SEED)
    values = {
        'as-loaded': initial,
        'zeros': {n: torch.zeros_like(t) for n, t in initial.items()},
        'large-random': {n: torch.randn(t.shape, generator=gen) * 1000.0 for n, t in initial.items()},
        'as-loaded-repeat': initial,
    }

    captured = {}

    def head_hook(module, inputs, output):  # the ray outputs exist here; DepthAnything3Net deletes them afterwards
        captured['ray'] = digest_tensor(output['ray'])
        captured['ray_conf'] = digest_tensor(output['ray_conf'])
        captured['headKeys'] = sorted(output.keys())

    calls = {'sharedAuxLayerNorm': 0}

    def counter(module, inputs):
        calls['sharedAuxLayerNorm'] += 1

    model.head.register_forward_hook(head_hook)
    aux[0][2].register_forward_pre_hook(counter)

    views = synthetic_views(np)
    batch, _ = dp.prepare(views, PROCESS_RES)
    runs = {}
    for setting in SETTINGS:
        with torch.no_grad():
            for name, t in absent.items():
                t.copy_(values[setting][name])
        captured.clear()
        before = dict(calls)
        document, arrays, digest, geometry = dp.reconstruct(
            views, lambda b: da3_network.infer(model, b, 'cpu'), revision=w['revision'],
            condition='synthetic-verification', set_name='synthetic-2view', process_res=PROCESS_RES)
        written = dp.write_outputs(out / setting, document, arrays)
        manifest = json.loads((out / setting / 'artifacts.json').read_text())
        runs[setting] = {
            'absentTensorSha256': {n: digest_tensor(t) for n, t in absent.items()},
            'auxRaySha256': captured.get('ray'), 'auxRayConfSha256': captured.get('ray_conf'), 'headKeys': captured.get('headKeys'),
            'auxLayerNormCalls': {str(k): calls[k] - before[k] for k in calls},
            'rawOutputSha256': digest, 'reconstructionSha256': written['reconstructionSha256'],
            'artifactsSha256': written['artifactsSha256'],
            'artifactFiles': {rel: f['sha256'] for rel, f in manifest['files'].items()},
            'processedSize': geometry['processedSize'],
        }

    base = runs['as-loaded']
    retained_identical = all(r['artifactFiles'] == base['artifactFiles'] and r['rawOutputSha256'] == base['rawOutputSha256']
                             and r['reconstructionSha256'] == base['reconstructionSha256'] for r in runs.values())
    perturbed = len(absent) == 2 and all(len({runs[s]['absentTensorSha256'][n] for s in ('as-loaded', 'zeros', 'large-random')}) == 3
                                         for n in absent)
    ray_live = len({runs[s]['auxRaySha256'] for s in ('as-loaded', 'zeros', 'large-random')}) == 3
    deterministic_ray = runs['as-loaded-repeat']['auxRaySha256'] == base['auxRaySha256']
    calls_ok = all(r['auxLayerNormCalls'] == {'sharedAuxLayerNorm': 1} for r in runs.values())
    families = {rel.split('/')[0] for rel in base['artifactFiles']}
    complete = families == {'raw', 'depth', 'confidence', 'cameras', 'geometry'}
    cuda_untouched = not torch.cuda.is_initialized()
    audit = import_guard.audit(guard)
    checks = {'retainedOutputsByteIdentical': retained_identical, 'absentTensorsReallyChanged': perturbed,
              'positiveControlAuxRayChanged': ray_live, 'asLoadedRepeatDeterministic': deterministic_ray,
              'sharedAuxLayerNormRunsOncePerPass': calls_ok, 'artifactFamiliesComplete': complete,
              'oneLayerNormSharedByAllFourAuxProjections': shared_module, 'cudaNeverInitialised': cuda_untouched,
              'importAuditAllowed': audit['verdict'] == 'allowed'}
    verdict = 'pass' if all(checks.values()) else 'fail'
    record = {
        'schema': 'da3-absent-weights-check/v1', 'label': LABEL, 'verdict': verdict, 'checks': checks,
        'device': 'cpu', 'threads': args.threads,
        'input': {'kind': 'procedural', 'views': 2, 'sourceSize': [SOURCE_W, SOURCE_H], 'processRes': PROCESS_RES, 'seed': SEED,
                  'recipe': 'RGB = 200 x (u/W, v/H, 0.5 + 0.5 sin(u/9) cos(v/7)), view 2 rolled 6 px, + N(0, 18) noise, clipped to uint8',
                  'batchSha256': hashlib.sha256(np.ascontiguousarray(batch).tobytes()).hexdigest()},
        'source': {k: lock['source'][k] for k in ('repository', 'commit', 'tree', 'archiveSha256')},
        'weights': {'repository': w['repository'], 'revision': w['revision'], 'modelSha256': w['files']['model.safetensors']['sha256']},
        'load': load, 'absentNames': list(dp.KNOWN_ABSENT), 'perturbedTensors': sorted(absent), 'forwardOptions': dp.FORWARD_OPTIONS,
        'retainedOutputs': [list(p) for p in dp.RETAINED_OUTPUTS], 'runs': runs, 'importAudit': audit,
        'wallSeconds': round(time.monotonic() - t0, 2), 'peakRssBytes': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024,
    }
    (out / 'absent-weights-check.json').write_text(json.dumps(record, indent=1, default=str) + '\n')
    print(json.dumps({'verdict': verdict, 'checks': checks, 'wallSeconds': record['wallSeconds']}))
    if audit['verdict'] != 'allowed':
        return 3
    return 0 if verdict == 'pass' else 1


if __name__ == '__main__':
    try:
        sys.exit(main())
    except import_guard.GuardRefusal as refusal:
        print('REFUSED (guard): %s' % refusal, file=sys.stderr)
        sys.exit(3)
    except Exception as error:
        if type(error).__name__ in ('ProviderRefusal', 'NetworkRefusal', 'RestrictedImport'):
            print('REFUSED (%s): %s' % (type(error).__name__, error), file=sys.stderr)
            sys.exit(2)
        raise
