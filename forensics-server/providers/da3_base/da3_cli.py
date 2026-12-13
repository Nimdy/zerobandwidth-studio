"""DA3-BASE provider command line. Run with the provider environment's interpreter, offline, on the DGX Spark:

    HF_HUB_OFFLINE=1 <root>/env/bin/python -I -B da3_cli.py construct --root <root> --out closure.json
    HF_HUB_OFFLINE=1 <root>/env/bin/python -I -B da3_cli.py run --root <root> --plan P --plan-sha S --dataset D \
        --set sparse16 --condition A --approval APPROVAL.json --out DIR [--device cuda]

`construct` is the dynamic trace: the import guard is installed first, the network is built on the CPU from the local
config and weights (strict load), a forward trip wire is armed, and the full loaded-module list is written. It runs no
forward pass. `run` is the one forward pass of an approved run; it refuses without the owner's approval record, and
is meant to be started by the governed GPU job path (see docs/FORENSICS_RECONSTRUCTION_DA3_GPU_PROPOSAL_TUM.md).
Either command refuses, and writes no reconstruction, when the import audit finds anything outside the allow-list.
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

LOCK = HERE / 'da3-base-lock.json'
ALLOWLIST = HERE / 'allowlist.json'


def _lock():
    return json.loads(LOCK.read_text())


def _weights(root: pathlib.Path, lock: dict):
    w = lock['weights']
    d = root / 'weights' / 'DA3-BASE' / w['revision']
    return w, d / 'config.json', d / 'model.safetensors'


def _write(path, value):
    pathlib.Path(path).write_text(json.dumps(value, indent=1, default=str) + '\n')


def cmd_construct(args) -> int:
    guard = import_guard.install(import_guard.load_allowlist(args.allowlist))
    import da3_provider as dp
    lock = _lock()
    w, config_path, weights_path = _weights(pathlib.Path(args.root), lock)
    dp.verify_file(config_path, w['files']['config.json']['sha256'], w['files']['config.json']['bytes'], 'config.json')
    dp.verify_file(weights_path, w['files']['model.safetensors']['sha256'], w['files']['model.safetensors']['bytes'], 'model.safetensors')
    import da3_network  # noqa: E402  (torch and the DA3 model chain load here, under the guard)
    t0 = time.monotonic()
    _, stats = da3_network.construct(json.loads(config_path.read_text()), weights_path)
    stats['constructSeconds'] = round(time.monotonic() - t0, 2)
    audit = import_guard.audit(guard)
    record = {'schema': 'da3-dynamic-closure/v1', 'what': 'CPU construction and strict weight load; forward trip wire armed; no forward pass',
              'sourceCommit': lock['source']['commit'], 'weightsRevision': w['revision'],
              'weightsSha256': w['files']['model.safetensors']['sha256'], 'configSha256': w['files']['config.json']['sha256'],
              'network': stats, 'importAudit': audit,
              'peakRssKiB': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}
    _write(args.out, record)
    print('construct: %s; %d modules loaded; verdict %s' % (stats, len(audit['loadedModules']), audit['verdict']))
    return 0 if audit['verdict'] == 'allowed' else 3


def cmd_run(args) -> int:
    t0 = time.monotonic()
    guard = import_guard.install(import_guard.load_allowlist(args.allowlist))
    import da3_provider as dp
    lock = _lock()
    root, out = pathlib.Path(args.root), pathlib.Path(args.out)
    plan_raw = pathlib.Path(args.plan).read_bytes()
    if hashlib.sha256(plan_raw).hexdigest() != args.plan_sha:
        raise dp.ProviderRefusal('the plan is not the frozen one')
    plan = json.loads(plan_raw)
    dp.require_images_only(plan, args.condition)
    approval = dp.check_approval(args.approval, args.plan_sha, args.set, args.condition)
    w, config_path, weights_path = _weights(root, lock)
    dp.verify_file(config_path, w['files']['config.json']['sha256'], w['files']['config.json']['bytes'], 'config.json')
    dp.verify_file(weights_path, w['files']['model.safetensors']['sha256'], w['files']['model.safetensors']['bytes'], 'model.safetensors')
    inputs = dp.plan_inputs(plan, args.set)
    views = dp.load_inputs(args.dataset, inputs)
    import da3_network  # noqa: E402
    import torch  # noqa: E402
    model = da3_network.build(json.loads(config_path.read_text()))
    model.eval()
    da3_network.load_weights(model, weights_path)
    cap = None
    if args.device.startswith('cuda'):
        total = torch.cuda.get_device_properties(0).total_memory
        cap = min(1.0, args.max_device_gib * 2 ** 30 / total)
        torch.cuda.set_per_process_memory_fraction(cap)  # an allocator request, not a kernel-enforced limit
        torch.cuda.reset_peak_memory_stats()
    model.to(args.device)
    document, arrays, digest, _ = dp.reconstruct(
        views, lambda batch: da3_network.infer(model, batch, args.device),
        revision=w['revision'], condition=args.condition, set_name=args.set, repeat=args.repeat)
    peak_device = int(torch.cuda.max_memory_allocated()) if args.device.startswith('cuda') else None
    peak_reserved = int(torch.cuda.max_memory_reserved()) if args.device.startswith('cuda') else None
    audit = import_guard.audit(guard)
    out.mkdir(parents=True, exist_ok=True)
    receipt = {'schema': dp.RECEIPT_SCHEMA, 'methodId': document['methodId'], 'condition': args.condition, 'set': args.set,
               'labels': {'method': 'learned estimate', 'scale': 'relative scale', 'confidence': dp.CONFIDENCE_LABEL},
               'source': {k: lock['source'][k] for k in ('repository', 'commit', 'tree', 'archiveSha256')},
               'weights': {'repository': w['repository'], 'revision': w['revision'],
                           'modelSha256': w['files']['model.safetensors']['sha256'], 'configSha256': w['files']['config.json']['sha256']},
               'plan': {'sha256': args.plan_sha}, 'approval': approval,
               'inputs': inputs, 'rawOutputSha256': digest, 'importAudit': audit,
               'device': {'name': args.device, 'requestedCapGiB': args.max_device_gib if cap is not None else None, 'capFraction': cap,
                          'peakAllocatedBytes': peak_device, 'peakReservedBytes': peak_reserved}}
    if audit['verdict'] != 'allowed':
        receipt['verdict'] = 'refused: the import audit found modules outside the reviewed allow-list; no reconstruction written'
        _write(out / 'receipt.json', receipt)
        print(receipt['verdict'], file=sys.stderr)
        return 3
    record = {'wallSeconds': round(time.monotonic() - t0, 3), 'peakRssBytes': resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024,
              'peakDeviceBytes': peak_device, 'exitCode': 0,
              'source': 'the provider process: wall clock from start, getrusage peak RSS, torch peak allocated device bytes'}
    receipt.update(dp.write_outputs(out, document, arrays, record))  # reconstructionSha256, artifactsSha256
    receipt['verdict'] = 'written'
    _write(out / 'receipt.json', receipt)
    print('run: %s %s written to %s' % (args.set, args.condition, out))
    return 0


def main(argv=None) -> int:
    os.environ.setdefault('HF_HUB_OFFLINE', '1')
    p = argparse.ArgumentParser(prog='da3_cli')
    sub = p.add_subparsers(dest='cmd', required=True)
    c = sub.add_parser('construct')
    c.add_argument('--root', required=True)
    c.add_argument('--out', required=True)
    c.add_argument('--allowlist', default=str(ALLOWLIST))
    r = sub.add_parser('run')
    r.add_argument('--root', required=True)
    r.add_argument('--plan', required=True)
    r.add_argument('--plan-sha', required=True)
    r.add_argument('--dataset', required=True)
    r.add_argument('--set', required=True)
    r.add_argument('--condition', required=True)
    r.add_argument('--approval')
    r.add_argument('--out', required=True)
    r.add_argument('--device', default='cuda')
    r.add_argument('--repeat', type=int, default=1)
    r.add_argument('--max-device-gib', type=float, default=12.0)
    r.add_argument('--allowlist', default=str(ALLOWLIST))
    args = p.parse_args(argv)
    try:
        return cmd_construct(args) if args.cmd == 'construct' else cmd_run(args)
    except import_guard.GuardRefusal as refusal:
        print('REFUSED (guard): %s' % refusal, file=sys.stderr)
        return 3
    except Exception as error:  # a provider refusal, or a restricted import surfacing as an exception
        name = type(error).__name__
        if name in ('ProviderRefusal', 'NetworkRefusal', 'RestrictedImport'):
            print('REFUSED (%s): %s' % (name, error), file=sys.stderr)
            return 2
        raise


if __name__ == '__main__':
    sys.exit(main())
