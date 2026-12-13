"""Engineering smoke of the governed reconstruction through the canonical service object (Spark only).

Not a test module and not a product path. It drives the SAME Service.dispatch the socket server calls:
admit-reconstruction (the service constructs its own admission), execute (Runner, candidate GSplat child,
one sibling systemd scope, Landlock/seccomp/device grants, host floor, hard timeout, exact settlement),
status polling (with the durable progress tail) and, in --cancel mode, cancellation and settlement.
The Studio ledger, heavy-work lease and residency guardian are exercised by the node suites; on a live
host they precede this exact service call. Inputs are the procedurally generated fixture
(reconstruction_fixture.py) and the 200-step smoke configuration — never a reconstruction result.

Run inside a private transient user scope with the service interpreter, e.g.
  systemd-run --user --scope -p CPUQuota=100% -p MemoryMax=2G -p MemorySwapMax=0 -p TasksMax=32 \
    --setenv=FORENSICS_SPATIAL_CAPSULE=<new gsplat capsule> <runtime venv python> -B reconstruction_governed_smoke.py \
    --work <private dir> --cpu-capsule <tool-capsule.json> [--cancel-after-step N]
"""
import argparse
import hashlib
import json
import os
import pathlib
import shutil
import sys
import time
import uuid

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE))


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--work', required=True, help='a private directory whose every ancestor is owner-only (candidate evidence rule)'); p.add_argument('--cpu-capsule', required=True)
    p.add_argument('--fixture', required=True, help='directory written by reconstruction_fixture.py (science interpreter)')
    p.add_argument('--cancel-after-step', type=int)
    a = p.parse_args()
    import protocol
    import reconstruction_policy as policy
    from server import Service
    work = pathlib.Path(a.work); fixture_dir = pathlib.Path(a.fixture)
    manifest = {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(fixture_dir.iterdir()) if f.is_file()}
    geometry = json.loads((fixture_dir / 'incremental-geometry.json').read_bytes())
    localization = json.loads((fixture_dir / 'localization.json').read_bytes())
    by_sha = {sha: fixture_dir / name for name, sha in manifest.items()}
    root = work / 'root'; state = work / 'state'
    for d in (root, state):
        d.mkdir(mode=0o700, parents=True, exist_ok=True)
    for sha, path in by_sha.items():
        target = root / 'derived' / sha[:2] / sha
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True); (root / 'derived').chmod(0o700)
        if not target.exists():
            shutil.copyfile(path, target); target.chmod(0o600)
    train = policy.training_frames(geometry)
    held = [f for f in localization['frames'] if f['status'] == 'registered']
    rows = [(manifest['incremental-geometry.json'], policy.ROLE_GEOMETRY), (manifest['localization.json'], policy.ROLE_LOCALIZATION)]
    rows += [(f['displaySha256'], policy.ROLE_TRAIN) for f, _ in train] + [(f['displaySha256'], policy.ROLE_HELDOUT) for f in held]
    inputs = [{'evidenceId': str(uuid.UUID(hashlib.sha256(('e' + s).encode()).hexdigest()[:32], version=4)), 'sha256': s, 'byteLength': by_sha[s].stat().st_size, 'role': r,
               'ordinal': n, 'storage': 'derived', 'artifactId': str(uuid.UUID(hashlib.sha256(('a' + s).encode()).hexdigest()[:32], version=4))} for n, (s, r) in enumerate(rows)]
    reg = policy.registry(); config_id = '3dgs-smoke-synthetic-200/v1'
    params = {'recipeId': policy.RECIPE_GAUSSIAN, 'configId': config_id, 'configSha256': policy.entry_sha(reg['configs'][config_id]),
              'criteriaId': 'reconstruction-evaluation/v1', 'criteriaSha256': policy.entry_sha(reg['criteria']['reconstruction-evaluation/v1'])}
    t0 = time.monotonic()
    service = Service(root, a.cpu_capsule, runtime_root=state)
    out = {'serviceInventoryReason': service.inventory.reason, 'gpuReason': service.inventory.gpu.reason,
           'probePurpose': (service.inventory.gpu.tool or {}).get('probePurpose')}
    registry_sha = hashlib.sha256(policy.REGISTRY_PATH.read_bytes()).hexdigest()
    try:
        admitted = service.dispatch({'version': 1, 'action': 'admit-reconstruction', 'registrySha256': registry_sha})
        out['admission'] = {k: admitted['admission'][k] for k in ('schema', 'implementationSha256', 'environmentSha256', 'registrySha256')}
    except protocol.Refusal as exc:
        out['admissionRefusal'] = {'code': exc.code, 'message': str(exc)}
        print(json.dumps(out, indent=1)); return 2
    entry = next(x for x in service.inventory.registry()['analyzers'] if x['id'] == 'gaussian-reconstruction')
    out['registryEntry'] = {k: entry[k] for k in ('available', 'reason', 'implementationSha256', 'environmentSha256')}
    if not entry['available']:
        print(json.dumps(out, indent=1)); return 2
    attempt, lease = str(uuid.uuid4()), 'smoke' + uuid.uuid4().hex
    request = {'version': 1, 'action': 'execute', 'attemptId': attempt, 'leaseToken': lease,
               'analyzer': {k: entry[k] for k in ('id', 'version', 'implementationSha256', 'environmentSha256')} | {'id': 'gaussian-reconstruction'},
               'inputs': inputs, 'parameters': params, 'resources': protocol.resources('gaussian-reconstruction')}
    request['specSha256'] = hashlib.sha256(protocol.canonical(request).encode()).hexdigest()
    launched = time.monotonic()
    first = service.dispatch(request)
    out['executeStatus'] = first['status']
    progress, cancelled_at = [], None
    while True:
        status = service.dispatch({'version': 1, 'action': 'status', 'attemptId': attempt, 'leaseToken': lease})
        if status.get('progress') and (not progress or status['progress'] != progress[-1]):
            progress.append(status['progress'])
        if a.cancel_after_step is not None and cancelled_at is None and (status.get('progress') or {}).get('step', -1) >= a.cancel_after_step:
            cancelled_at = time.monotonic() - launched
            out['cancelResponse'] = service.dispatch({'version': 1, 'action': 'cancel', 'attemptId': attempt, 'leaseToken': lease})['status']
        if status['status'] in ('succeeded', 'failed', 'cancelled'):
            break
        if time.monotonic() - launched > 900:
            out['harnessTimeout'] = True
            break
        time.sleep(0.5)
    row = service.records[attempt]
    deadline = time.monotonic() + 30
    while not service.execution_settled(row) and time.monotonic() < deadline:
        time.sleep(0.2)
    out.update({'attemptId': attempt, 'finalStatus': status['status'], 'attemptWallSeconds': round(time.monotonic() - launched, 2),
                'cancelRequestedAtSeconds': cancelled_at, 'settled': service.execution_settled(row), 'serviceActive': service.active,
                'gpuScopePhase': (row.get('gpuScope') or {}).get('phase'), 'progressRows': progress[-3:], 'progressCount': len(progress)})
    manifest_out = status.get('manifest') or row.get('manifest') or {}
    execution = manifest_out.get('execution') or {}
    out['manifest'] = {'completion': manifest_out.get('completion'), 'error': execution.get('error'),
                       'outputs': [{k: o[k] for k in ('basename', 'byteLength', 'role')} for o in manifest_out.get('outputs', [])],
                       'findings': [(f['id'], f['value']) for f in manifest_out.get('findings', [])]}
    terminal = next((c.get('terminal') for c in execution.get('commands', []) if c.get('terminal')), None)
    if terminal:
        out['terminal'] = {'classification': terminal.get('classification'), 'intervention': (terminal.get('guardianIntervention') or {}).get('reason'),
                           'lastSample': {k: (terminal.get('lastValidSample') or {}).get(k) for k in ('memoryCurrentBytes', 'kernelMemoryPeakBytes', 'pidsCurrent', 'kernelPidsPeak', 'hostAvailableBytes')}}
    scratch = root / 'scratch' / attempt / 'outputs'
    report_path = scratch / 'reconstruction-report.json'
    if report_path.exists() and report_path.stat().st_size:
        report = json.loads(report_path.read_bytes())
        out['report'] = {k: report.get(k) for k in ('termination', 'steps', 'stepsPlanned', 'gaussians', 'lastLoss', 'runtime', 'ply', 'heldOut', 'init', 'densification')}
    evaluation_path = scratch / 'evaluation.json'
    if evaluation_path.exists() and evaluation_path.stat().st_size:
        ev = json.loads(evaluation_path.read_bytes())
        out['evaluation'] = {'heldOutMeanPsnrDb': ev['appearance']['heldOut']['meanPsnrDb'], 'heldOutMeanSsim': ev['appearance']['heldOut']['meanSsim'],
                             'trainingMeanPsnrDb': ev['appearance']['training']['meanPsnrDb'], 'label': ev['appearance']['heldOut']['label'],
                             'registrationFailures': ev['registrationFailures']}
    journal = scratch / 'candidate-resources.jsonl'
    if journal.exists():
        samples = [json.loads(line) for line in journal.read_text().splitlines() if line.strip()]
        out['scopeResources'] = {'samples': len(samples), 'journalBytes': journal.stat().st_size,
                                 'peakMemoryCurrentBytes': max((s.get('memoryCurrentBytes') or 0) for s in samples) if samples else None,
                                 'kernelMemoryPeakBytes': max((s.get('kernelMemoryPeakBytes') or 0) for s in samples) if samples else None,
                                 'minHostAvailableBytes': min((s.get('hostAvailableBytes') or 0) for s in samples) if samples else None}
    out['scratchFiles'] = {f.name: f.stat().st_size for f in sorted(scratch.iterdir())} if scratch.exists() else {}
    out['totalHarnessSeconds'] = round(time.monotonic() - t0, 2)
    print(json.dumps(out, indent=1, default=str))
    return 0


if __name__ == '__main__':
    sys.exit(main())
