"""Engineering smoke of the governed learned-geometry job through the canonical service object (Spark only).

Not a test module and not a product path. It drives the SAME Service.dispatch the socket server calls:
admit-learned-geometry (the service constructs its own admission), execute (Runner, candidate DA3-BASE child, one
sibling systemd scope, Landlock/seccomp/device grants, host floor, hard timeout, exact settlement) and status polling
with the durable progress tail. The Studio ledger, heavy-work lease and residency guardian are exercised by the node
suites; on a live host they precede this exact service call.

Inputs: two synthetic 160x120 PNG photographs generated here with the standard library (a textured plane seen from
two nearby viewpoints) and the `da3-base-smoke-synthetic/v1` configuration: one forward pass, inside the owner's caps.
Never a real photograph, never TUM, never an evaluation.

Run inside a private transient user scope with the service interpreter, e.g.
  systemd-run --user --scope -p MemoryMax=2G -p TasksMax=32 \
    --setenv=FORENSICS_SPATIAL_CAPSULE=<candidate capsule> --setenv=FORENSICS_DA3_CAPSULE=<da3-environment.json> \
    /usr/bin/python3 -B learned_geometry_governed_smoke.py --work <private dir> --cpu-capsule <tool-capsule.json>
"""
import argparse
import hashlib
import json
import math
import pathlib
import struct
import sys
import time
import uuid
import zlib

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent)); sys.path.insert(0, str(HERE))

WIDTH, HEIGHT = 160, 120


def png(width, height, pixel):
    """A minimal RGB8 PNG (standard library only)."""
    rows = b''.join(b'\x00' + bytes(c for x in range(width) for c in pixel(x, y)) for y in range(height))
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b'')


def view(shift):
    """A checkered, shaded plane; the second view is the first seen from a few pixels to the side, slightly rotated."""
    angle = 0.03 * shift
    def pixel(x, y):
        u = (x - WIDTH / 2) * math.cos(angle) - (y - HEIGHT / 2) * math.sin(angle) + WIDTH / 2 + 4 * shift
        v = (x - WIDTH / 2) * math.sin(angle) + (y - HEIGHT / 2) * math.cos(angle) + HEIGHT / 2
        check = (int(u // 12) + int(v // 12)) % 2
        shade = 0.55 + 0.45 * (v / HEIGHT)
        base = (200, 90, 40) if check else (40, 120, 190)
        return tuple(max(0, min(255, int(c * shade + 10 * math.sin(u / 7.0)))) for c in base)
    return png(WIDTH, HEIGHT, pixel)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--work', required=True, help='a private directory whose every ancestor is owner-only (candidate evidence rule)')
    p.add_argument('--cpu-capsule', required=True)
    a = p.parse_args()
    import protocol
    import learned_geometry_policy as policy
    from server import Service
    work = pathlib.Path(a.work)
    root = work / 'root'; state = work / 'state'
    for d in (root, state):
        d.mkdir(mode=0o700, parents=True, exist_ok=True)
    photos = [view(0), view(1)]
    inputs = []
    for n, raw in enumerate(photos):
        sha = hashlib.sha256(raw).hexdigest()
        target = root / 'derived' / sha[:2] / sha
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True); (root / 'derived').chmod(0o700)
        if not target.exists():
            target.write_bytes(raw); target.chmod(0o600)
        inputs.append({'evidenceId': str(uuid.UUID(hashlib.sha256(('e' + sha).encode()).hexdigest()[:32], version=4)), 'sha256': sha,
                       'byteLength': len(raw), 'role': policy.ROLE_IMAGE, 'ordinal': n, 'storage': 'derived',
                       'artifactId': str(uuid.UUID(hashlib.sha256(('a' + sha).encode()).hexdigest()[:32], version=4))})
    config_id = 'da3-base-smoke-synthetic/v1'
    params = {'recipeId': policy.RECIPE, 'configId': config_id, 'configSha256': policy.entry_sha(policy.registry()['configs'][config_id])}
    t0 = time.monotonic()
    service = Service(root, a.cpu_capsule, runtime_root=state)
    learned = getattr(service.inventory, 'learned', None)
    out = {'serviceInventoryReason': service.inventory.reason, 'gpuReason': service.inventory.gpu.reason,
           'probePurpose': (service.inventory.gpu.tool or {}).get('probePurpose'), 'da3Reason': getattr(learned, 'reason', 'missing'),
           'inputs': [{k: i[k] for k in ('sha256', 'byteLength')} for i in inputs], 'serviceStartSeconds': round(time.monotonic() - t0, 2)}
    registry_sha = hashlib.sha256(policy.REGISTRY_PATH.read_bytes()).hexdigest()
    try:
        admitted = service.dispatch({'version': 1, 'action': 'admit-learned-geometry', 'registrySha256': registry_sha})
        out['admission'] = {k: admitted['admission'][k] for k in ('schema', 'implementationSha256', 'environmentSha256', 'candidateEnvironmentSha256', 'registrySha256', 'profile', 'caps')}
    except protocol.Refusal as exc:
        out['admissionRefusal'] = {'code': exc.code, 'message': str(exc)}
        print(json.dumps(out, indent=1)); return 2
    entry = next(x for x in service.inventory.registry()['analyzers'] if x['id'] == policy.ACTION)
    out['registryEntry'] = {k: entry[k] for k in ('available', 'reason', 'implementationSha256', 'environmentSha256', 'resources')}
    if not entry['available']:
        print(json.dumps(out, indent=1)); return 2
    attempt, lease = str(uuid.uuid4()), 'smoke' + uuid.uuid4().hex
    request = {'version': 1, 'action': 'execute', 'attemptId': attempt, 'leaseToken': lease,
               'analyzer': {k: entry[k] for k in ('id', 'version', 'implementationSha256', 'environmentSha256')},
               'inputs': inputs, 'parameters': params, 'resources': protocol.resources(policy.ACTION)}
    request['specSha256'] = hashlib.sha256(protocol.canonical(request).encode()).hexdigest()
    launched = time.monotonic()
    first = service.dispatch(request)
    out['executeStatus'] = first['status']
    progress = []
    while True:
        status = service.dispatch({'version': 1, 'action': 'status', 'attemptId': attempt, 'leaseToken': lease})
        if status.get('progress') and (not progress or status['progress'] != progress[-1]):
            progress.append(status['progress'])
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
                'settled': service.execution_settled(row), 'serviceActive': service.active,
                'gpuScopePhase': (row.get('gpuScope') or {}).get('phase'), 'progressRows': progress})
    manifest_out = status.get('manifest') or row.get('manifest') or {}
    execution = manifest_out.get('execution') or {}
    out['manifest'] = {'completion': manifest_out.get('completion'), 'error': execution.get('error'),
                       'outputs': [{k: o[k] for k in ('basename', 'byteLength', 'role')} for o in manifest_out.get('outputs', [])],
                       'findings': [(f['id'], f['value']) for f in manifest_out.get('findings', [])],
                       'sceneExecutionKeys': sorted(k for k in execution if k in ('workloadPurpose', 'da3Identity', 'learnedGeometryAdmission'))}
    terminal = next((c.get('terminal') for c in execution.get('commands', []) if c.get('terminal')), None)
    if terminal:
        out['terminal'] = {'classification': terminal.get('classification'), 'intervention': (terminal.get('guardianIntervention') or {}).get('reason'),
                           'lastSample': {k: (terminal.get('lastValidSample') or {}).get(k) for k in ('memoryCurrentBytes', 'kernelMemoryPeakBytes', 'pidsCurrent', 'kernelPidsPeak', 'hostAvailableBytes')}}
    candidate = next((c.get('candidateRuntime') for c in execution.get('commands', []) if c.get('candidateRuntime')), None) or execution.get('candidateRuntime')
    if isinstance(candidate, dict):
        out['candidate'] = {k: candidate.get(k) for k in ('pass', 'evidenceClassification', 'qualificationIndexSha256')}
    scratch = root / 'scratch' / attempt / 'outputs'
    report_path = scratch / policy.REPORT
    if report_path.exists() and report_path.stat().st_size:
        report = json.loads(report_path.read_bytes())
        audit = report.get('importAudit') or {}
        out['report'] = {k: report.get(k) for k in ('termination', 'error', 'configId', 'source', 'runtime', 'caps', 'labels', 'outputs')}
        out['report']['importAudit'] = {'verdict': audit.get('verdict'), 'violations': audit.get('violations'),
                                        'loadedThirdPartyDistributions': audit.get('loadedThirdPartyDistributions'),
                                        'loadedDa3Modules': len(audit.get('loadedDa3Modules') or []), 'loadedHostModules': audit.get('loadedHostModules')}
        out['report']['providerNetwork'] = {k: (report.get('provider') or {}).get('network', {}).get(k) for k in ('tensors', 'parameters', 'dtypes')} if (report.get('provider') or {}).get('network') else None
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
