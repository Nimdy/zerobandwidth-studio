#!/usr/bin/env python3
"""Run reference-corpus requests through the real registered native analyzers and sandbox.

execute() is the native service's own execution of one attempt (forensics-server/server.py): the pinned
Inventory and its isolation proof, protocol parameter validation, a private scratch Runner, analyze(), the
input identity re-checked before and after, and the same result fields (outputs, findings, limitations,
execution, completion). There is no socket, server or Cockpit store.

  --plan      docs/forensics/reference-corpus/instrument-plan.json runs, recorded as observed
  --requests  wire requests Cockpit admitted in disposable state (replay-lifecycle.mjs admit); each result is
              then adopted by Cockpit's own worker (replay-lifecycle.mjs adopt)

Launch exactly as `forensics-server.sh qualify` launches its probe, inside a scope the Inventory accepts:
  systemd-run --user --scope -p TasksMax=32 -p MemoryMax=2147483648 -p MemorySwapMax=0 \\
    <runtime>/venv/bin/python -I -B instrument_run.py --service-dir <checkout>/forensics-server \\
    --capsule <runtime>/tool-capsule.json (--plan P --root CORPUS --manifest M | --requests R) --scratch DIR --out OUT
"""
import argparse, json, pathlib, sys, threading, time, traceback, uuid

MAX_VALUE_CHARS = 20000


def bounded(value):
    """A recorded summary keeps values whole up to a bound; a larger one is kept by size only."""
    encoded = json.dumps(value, sort_keys=True)
    return value if len(encoded) <= MAX_VALUE_CHARS else {'omitted': 'value exceeds the recorded bound', 'characters': len(encoded)}


def execute(m, inventory, request, path, directory):
    """One attempt, as server.py executes it; returns the result-manifest fields it would report."""
    started, error, findings, limitations, runner = time.time(), None, [], [], None
    try:
        if m.hash_file(str(path)) != (request['inputs'][0]['sha256'], request['inputs'][0]['byteLength']):
            raise m.Refusal('input-identity-mismatch', 'Input bytes no longer match sealed identity')
        runner = m.Runner(inventory, request, directory, threading.Event(), lambda _: None)
        runner.started, runner.input_paths = time.monotonic(), [str(path)]
        findings, limitations = m.analyze(runner, str(path))
        if m.hash_file(str(path)) != (request['inputs'][0]['sha256'], request['inputs'][0]['byteLength']):
            raise m.Refusal('input-changed', 'Input identity changed during analysis')
        inventory.unchanged()
    except Exception as exc:
        error = {'code': exc.code if isinstance(exc, m.Refusal) else 'analyzer-failed', 'message': str(exc)[:2000]}
        limitations = list(limitations) + ['Analysis failed: ' + error['code'] + '; no complete result is asserted.']
        if not isinstance(exc, m.Refusal):
            error['traceback'] = traceback.format_exc()[-3000:]
    outputs = runner.outputs() if runner and runner.directory.exists() else []
    execution = {'startedAt': started, 'finishedAt': time.time(), 'isolation': 'landlock-seccomp-cgroup/v1', 'isolationProof': inventory.isolation_proof,
                 'network': 'denied', 'commands': runner.commands if runner else [], 'error': {k: v for k, v in error.items() if k != 'traceback'} if error else None,
                 'resources': request['resources']}
    return {'outputs': outputs, 'findings': findings if not error else [], 'limitations': limitations, 'execution': execution,
            'completion': 'failed' if error else 'complete', 'error': error}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    for name in ('--service-dir', '--capsule', '--scratch', '--out'):
        ap.add_argument(name, required=True)
    for name in ('--plan', '--root', '--manifest', '--requests'):
        ap.add_argument(name)
    a = ap.parse_args()
    sys.path.insert(0, a.service_dir)
    import runtime, protocol, analyzers

    class M:  # the service modules execute() uses
        Runner, hash_file, Refusal, analyze = runtime.Runner, runtime.hash_file, protocol.Refusal, analyzers.analyze

    inventory = runtime.Inventory(a.capsule)
    result = {'schema': 'forensics-reference-corpus-instrument-run/v1', 'startedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
              'implementationSha256': inventory.implementation, 'environmentSha256': inventory.environment,
              'isolation': {'available': not inventory.reason, 'reason': inventory.reason, 'proof': inventory.isolation_proof}, 'runs': []}
    out = pathlib.Path(a.out)
    if inventory.reason:
        out.write_text(json.dumps(result, indent=1) + '\n')
        print(json.dumps({'isolation': inventory.reason}))
        return 1
    result['registry'] = inventory.registry()
    scratch = pathlib.Path(a.scratch)
    if a.requests:
        jobs = [(r['key'], r['request'], pathlib.Path(r['sourcePath']), {'key': r['key']}) for r in json.loads(pathlib.Path(a.requests).read_text())['requests']]
    else:
        manifest = {e['id']: e for e in json.loads(pathlib.Path(a.manifest).read_text())['entries']}
        plan, jobs = json.loads(pathlib.Path(a.plan).read_text()), []
        for index, run in enumerate(plan['runs']):
            entry, name = manifest[run['entry']], run['analyzer']
            value = run.get('parameters', plan['defaults'][name])
            request = {'analyzer': {'id': name, 'version': protocol.CURRENT_REVISIONS.get(name, '1')}, 'resources': protocol.resources(name), 'parameters': value,
                       # Exactly Cockpit's wire input (lib/forensics/execution-server.ts wireInputs) for a single-source analyzer.
                       'inputs': [{'evidenceId': str(uuid.uuid4()), 'sha256': entry['sha256'], 'byteLength': entry['byteLength'], 'role': 'source', 'ordinal': 0}]}
            jobs.append((f'{index:02d}-{name}-{entry["id"]}', request, pathlib.Path(a.root) / entry['file'],
                         {'index': index, 'entry': entry['id'], 'analyzer': name, 'question': run['question'], 'sourceSha256': entry['sha256'], 'parameters': value}))
    for key, request, path, row in jobs:
        try:
            request = {**request, 'parameters': protocol.parameters(request['analyzer']['id'], request['parameters'])}
            r = execute(M, inventory, request, path, scratch / key / 'outputs')
        except protocol.Refusal as refusal:  # parameter validation refuses before any execution, as admission does
            r = {'outputs': [], 'findings': [], 'limitations': [], 'execution': None, 'completion': 'refused-before-execution',
                 'error': {'code': refusal.code, 'message': str(refusal)}}
        status = 'completed' if r['completion'] == 'complete' else 'refused' if r['error'] and r['error']['code'] != 'analyzer-failed' else 'failed'
        row.update(status=status, code=(r['error'] or {}).get('code'), message=(r['error'] or {}).get('message'), outputsDirectory=str(scratch / key / 'outputs'),
                   outputs=r['outputs'], limitations=r['limitations'], completion=r['completion'])
        if a.requests:
            row.update(findings=r['findings'], execution=r['execution'])  # the full result, for Cockpit's adoption
        else:
            row['findings'] = [{k: (bounded(f[k]) if k == 'value' else f[k]) for k in ('name', 'kind', 'unit', 'value', 'scope', 'limitations') if k in f} for f in r['findings']]
            row['commands'] = [bounded(c) for c in (r['execution'] or {}).get('commands', [])]
        if r['error'] and r['error'].get('traceback'):
            row['traceback'] = r['error']['traceback']
        result['runs'].append(row)
        print(json.dumps({'key': key, 'status': status, 'code': row['code']}), flush=True)
        out.write_text(json.dumps(result, indent=1) + '\n')
    result['finishedAt'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    out.write_text(json.dumps(result, indent=1) + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
