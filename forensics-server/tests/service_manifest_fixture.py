"""CPU bridge through the actual Service.execute manifest writer, never a GPU."""
import base64
import copy
import hashlib
import json
import pathlib
import sys
import tempfile
import threading
import types
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import server
from authority_store import AdmissionStore
from protocol import canonical, digest


def normalized_context(value, directory):
    """Real pinned files and stored modeled authority; no numerical execution."""
    if value['context'] is None:
        return None
    directory.mkdir(mode=0o700)

    def source(name, content):
        raw = canonical(content).encode() if isinstance(content, dict) else content
        path = directory / name
        path.write_bytes(raw); path.chmod(0o600)
        return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}

    initial = source('initial.npz', b'modeled initialization; no numeric assertion')
    scope = copy.deepcopy(value['context']['d1cScope']); scope['initialSha256'] = initial['sha256']
    admission = copy.deepcopy(value['context']['d1cAdmission'])
    selectors = [state + '-view-' + str(i) for state in ('initial', '500', '1000') for i in range(7)] + ['zero-visible', 'cluster-multi-batch']
    catalog = {'schema': 'forensic-spatial-d1c-gate-catalog/v1', 'cases': [
        {'sourceSha256': gate['sourceSha256'], 'request': {'action': 'spatial-d1c-gate', 'gpuBudgetBytes': 8589934592,
         'parameters': {'version': 'forensic-spatial-d1c-gate/v1', 'selector': selector}}}
        for gate, selector in zip(admission['gates'], selectors, strict=True)]}
    descriptor = {'schema': 'forensic-spatial-d1c-capsule/v1',
                  'oracle': source('spatial_d1c.py', b'# modeled oracle'),
                  'bootstrap': source('spatial_gsplat_probe.py', b'# modeled bootstrap'),
                  'criteria': source('criteria.json', {'modeled': 'criteria'}),
                  'buildManifest': source('build.json', {'modeled': 'build'}),
                  'diagnosticExtension': source('spatial_d1c_native.so', b'modeled native; never loaded'),
                  'catalog': source('catalog.json', catalog), 'scope': source('scope.json', scope),
                  'inputs': [initial], 'trainingCapsules': []}
    reads = [row for row in descriptor.values() if isinstance(row, dict)] + [initial]
    production = source('production.so', b'modeled separate production native; never loaded')
    capsules = {}
    for mode in ('atomic', 'deterministic'):
        capsule = {**copy.deepcopy(value['tool']), 'd1c': {**copy.deepcopy(descriptor), 'phase': mode},
                   'prebuiltExtension': production, 'readFiles': copy.deepcopy(reads)}
        source(mode + '-capsule.json', capsule)
        capsules[mode] = capsule
    admission['scope'] = scope
    for key in ('scope', 'catalog', 'criteria', 'buildManifest'):
        admission[key + 'Sha256'] = descriptor[key]['sha256']
    admission['trainingEnvironments'] = {mode: {'environmentSha256': digest(capsule), 'descriptor': capsule['d1c']}
                                        for mode, capsule in capsules.items()}
    mode = value['context']['d1cDescriptor']['phase']; capsule = capsules[mode]
    value['tool'] = capsule
    environment = digest(capsule)
    value['request']['analyzer']['environmentSha256'] = environment
    value['spec']['analyzer']['environmentSha256'] = environment
    return {'d1cDescriptor': capsule['d1c'], 'd1cScope': scope, 'd1cAdmission': admission}


def produce(value):
    calls = []

    class Runner:
        def __init__(self, inventory, request, output, cancel, checkpoint):
            calls.append('runner-created')
            self.candidate_runtime = value['candidateRuntime']
            self.commands = value['commands']

        def outputs(self):
            calls.append('outputs-read')
            return value['outputs']

    def analyze(runner, source):
        calls.append('analyzer-modeled')
        runner.scope_checkpoint(copy.deepcopy(value['gpuScope']))
        if value.get('analyzerFailure'):
            raise server.Refusal('modeled-analysis-failed', 'Modeled post-runtime parser failure')
        return [], ['Modeled computation; actual service manifest writer and durable state.']

    with tempfile.TemporaryDirectory(prefix='service-manifest-boundary-') as directory:
        root = pathlib.Path(directory)
        context = normalized_context(value, root / 'capsules')
        server.atomic(root / 'scene-execution-admission.json', value['historicalAdmission'])
        historical_bytes = (root / 'scene-execution-admission.json').read_bytes()
        # A modeled qualification is appended through the real immutable store.
        # Real admit()/23-gate checks are covered by the Service qualify tests.
        if context is not None:
            AdmissionStore(root).append(context['d1cAdmission'])
        gpu = types.SimpleNamespace(scene_admission=None, tool=value['tool'],
                                    environment=value['request']['analyzer']['environmentSha256'])
        inventory = types.SimpleNamespace(gpu=gpu, implementation=value['request']['analyzer']['implementationSha256'],
                                          unchanged=lambda: calls.append('inventory-checked'))
        with patch.object(server, 'Inventory', return_value=inventory):
            service = server.Service(directory, 'modeled-capsule')
        assert gpu.scene_admission == value['historicalAdmission']
        if context is not None:
            assert gpu.d1c_admission == context['d1cAdmission']
            context['d1cAdmission'] = copy.deepcopy(gpu.d1c_admission)
        request = value['request']
        for item, payload in zip(request['inputs'], value['inputBytes'], strict=True):
            path = service.root / item['storage'] / item['sha256'][:2] / item['sha256']
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(base64.b64decode(payload, validate=True))
        row = {'attemptId': request['attemptId'], 'leaseToken': 'modeled-private-lease',
               'specSha256': request['specSha256'], 'request': request, 'launchedAt': 1,
               'status': 'launching', 'process': None, 'manifest': None}
        if context is not None:
            row['d1cContext'] = context
            row['authorityGeneration'] = service.admission_store.binding(context['d1cAdmission'],
                context['d1cDescriptor']['phase'], inventory.implementation, gpu.environment, context['d1cDescriptor'])
        service.active = row['attemptId']
        with patch.object(server, 'Runner', Runner), patch.object(server, 'analyze', analyze), \
             patch('spatial_gpu_runtime.host_fingerprint', return_value=value['host']), \
             patch('spatial_gpu_runtime.scope_settled', return_value=True):
            service.execute(row, threading.Event())
        retained = json.loads((service.state / (row['attemptId'] + '.json')).read_bytes())
        assert retained == row and row['status'] == ('failed' if value.get('analyzerFailure') else 'succeeded'), row
        expected = ['runner-created', 'analyzer-modeled'] + ([] if value.get('analyzerFailure') else ['inventory-checked']) + ['outputs-read']
        assert calls == expected, calls
        assert service.active is None
        assert service.public(retained)['manifest'] == retained['manifest']
        assert (root / 'scene-execution-admission.json').read_bytes() == historical_bytes
        return {'manifest': retained['manifest'], 'calls': calls, 'durablyRetained': True,
                'context': context, 'spec': value['spec']}


if __name__ == '__main__':
    print(json.dumps(produce(json.load(sys.stdin))))
