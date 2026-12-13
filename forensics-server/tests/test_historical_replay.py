"""Startup compatibility against the exact installed v1 policy, without execution.

The public seam is Service construction/status and dispatch. The authority map
below is made from pristine, anonymized launch fixtures before any mutation;
mutated requests never regenerate their expected pins. No private records ship.
"""
import copy
import hashlib
import importlib.util
import json
import pathlib
import sys
import tempfile
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import protocol
import server
import spatial_gpu_runtime as gpu

POLICY_PATH = HERE.parent / 'tests/fixtures/forensics/replay/spatial_policy_current_v1.py'
POLICY_SHA256 = '8165da9cd618e96cdae377472a25ba90c49107762c248d7717007b60d92d7315'
REAL_ATOMIC = server.atomic
REAL_SCOPE_SETTLED = gpu.scope_settled


def uid(number):
    return '00000000-0000-4000-8000-' + str(number).zfill(12)


def source(ordinal, role, spatial=True):
    value = {'evidenceId': uid(100 + ordinal), 'sha256': format(1000 + ordinal, '064x'),
             'byteLength': 100 + ordinal, 'role': role, 'ordinal': ordinal}
    if spatial:
        value.update(storage='derived', artifactId=uid(200 + ordinal))
    return value


def launch(analyzer, attempt):
    return {'version': 1, 'action': 'execute', 'attemptId': uid(attempt),
            'leaseToken': 'anonymized_historical_lease_012345', 'specSha256': 'a' * 64,
            'analyzer': {'id': analyzer, 'version': '1', 'implementationSha256': 'b' * 64,
                         'environmentSha256': 'c' * 64},
            'inputs': [], 'parameters': {}, 'resources': protocol.resources(analyzer)}


def terminal(request, status='succeeded', scope=None):
    failed = status == 'failed'
    execution = {'startedAt': 1000, 'finishedAt': 1001,
                 'isolation': 'landlock-seccomp-gpu-sibling/v1' if scope else 'landlock-seccomp-cgroup/v1',
                 'isolationProof': copy.deepcopy(scope), 'network': 'denied', 'commands': [],
                 'resources': copy.deepcopy(request['resources']),
                 'error': {'code': 'fixture-failure', 'message': 'Anonymized terminal failure'} if failed else None}
    manifest = {'schema': 'forensics-result/v1', 'attemptId': request['attemptId'],
                'specSha256': request['specSha256'], 'analyzer': copy.deepcopy(request['analyzer']),
                'inputs': copy.deepcopy(request['inputs']), 'outputs': [], 'findings': [],
                'limitations': ['Anonymized historical startup fixture; no qualification claim.'],
                'execution': execution, 'completion': 'failed' if failed else 'complete'}
    row = {'attemptId': request['attemptId'], 'leaseToken': request['leaseToken'],
           'specSha256': request['specSha256'], 'status': status, 'manifest': manifest,
           'process': None, 'executeSha256': protocol.digest(request),
           'request': copy.deepcopy(request), 'launchedAt': 1000}
    if scope is not None:
        row['gpuScope'] = copy.deepcopy(scope)
    return row


def historical_evaluation():
    request = launch('spatial-evaluate', 1)
    # Actual historical 17-input ordering: render, four interleaved triples,
    # then state/tensors/coverage/training. Only identities/bytes are synthetic.
    roles = ['spatial-render'] + ['spatial-eval-target', 'spatial-prediction',
             'spatial-render-layers'] * 4 + ['spatial-gaussian-state',
             'spatial-gaussian-tensors', 'spatial-coverage', 'spatial-training']
    request['inputs'] = [source(i, role) for i, role in enumerate(roles)]
    request['parameters'] = {
        'policy': {'version': 'spatial-evaluation-policy/v2',
                   'metrics': 'rgb-unit-range-v1+geometry-coverage-v2', 'regionGrid': 4},
        'renderSha256': request['inputs'][0]['sha256'], 'datasetSha256': 'd' * 64,
        'coverageSha256': request['inputs'][15]['sha256'],
        'trainingSha256': request['inputs'][16]['sha256'],
        'targets': [{'frameId': uid(300 + i) + ':0',
                     'targetSha256': request['inputs'][1 + i * 3]['sha256'], 'masks': []}
                    for i in range(4)],
        'datasetCounts': {'registered': 12, 'train': 7, 'validation': 1, 'heldOut': 4, 'rejected': 0}}
    return terminal(request)


def historical_training():
    request = launch('gaussian-train', 2)
    request['inputs'] = [source(0, 'spatial-training')] + [source(i, 'spatial-train-image') for i in range(1, 8)]
    request['parameters'] = {'policy': {
        'version': 'gaussian-train-policy/v2', 'seed': 7, 'iterations': 7000,
        'initialGaussians': 32768, 'maxGaussians': 131072, 'checkpointEvery': 2000,
        'shDegree': 0, 'initialization': 'train-ray-knn-v2', 'optimizer': 'adam-per-family-v2',
        'loss': 'masked-l1-ssim-v2', 'densification': 'default-strategy-bounded-v2',
        'background': [0.07, 0.07, 0.07]},
        'trainingSha256': request['inputs'][0]['sha256'], 'datasetSha256': 'd' * 64,
        'qualificationAdmissionSha256': 'e' * 64}
    scope = {'attemptId': request['attemptId'], 'unit': gpu.scope_name(request['attemptId']),
             'phase': 'settled', 'process': {'pid': 12345, 'startTicks': 67890, 'bootId': 'fixture-boot'},
             'invocationId': 'fixture-invocation', 'controlGroup': '/fixture/never-opened'}
    return terminal(request, 'failed', scope)


def current_request(attempt=50):
    request = launch('container', attempt)
    request['analyzer']['version'] = protocol.CURRENT_REVISIONS['container']
    request['inputs'] = [source(0, 'source', spatial=False)]
    request['parameters'] = {'maxPackets': 16}
    return request


def pins(row):
    return {'executeSha256': row['executeSha256'], 'specSha256': row['specSha256'],
            'manifestSha256': protocol.digest(row['manifest']),
            'implementationSha256': row['request']['analyzer']['implementationSha256'],
            'environmentSha256': row['request']['analyzer']['environmentSha256'],
            'status': row['status'], 'gpuScopeSha256': protocol.digest(row.get('gpuScope'))}


PRISTINE_CPU = historical_evaluation()
PRISTINE_GPU = historical_training()
PRISTINE_PINS = {row['attemptId']: pins(row) for row in (PRISTINE_CPU, PRISTINE_GPU)}


class Inventory:
    """Model tool/hardware discovery only; no native parser or GPU is launched."""
    def __init__(self, *_):
        pass

    def unchanged(self):
        pass

    def registry(self):
        return {'analyzers': [{'id': name, 'version': '1', 'implementationSha256': 'b' * 64,
                'environmentSha256': 'c' * 64, 'available': True, 'reason': None}
                for name in protocol.ANALYZERS]}


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='forensic-historical-replay-')
        self.addCleanup(self.tmp.cleanup)
        self.root = pathlib.Path(self.tmp.name)
        self.state = self.root / 'service-state'
        self.state.mkdir(mode=0o700)
        raw = POLICY_PATH.read_bytes()
        self.assertEqual(len(raw), 9000)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), POLICY_SHA256)
        spec = importlib.util.spec_from_file_location('replay_installed_policy_fixture', POLICY_PATH)
        policy = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(policy)
        self.identities = {}
        self.device_pids = ''
        self.expected = copy.deepcopy(PRISTINE_PINS)
        for replacement in (
            patch.dict(sys.modules, {'spatial_policy': policy}),
            patch.object(server, 'Inventory', Inventory),
            patch.object(server, '_HISTORICAL_TERMINAL_REPLAY', self.expected, create=True),
            patch.object(server, 'process_identity', side_effect=lambda pid: self.identities.get(pid)),
            patch.object(gpu, 'scope_settled', side_effect=lambda row, reader:
                         REAL_SCOPE_SETTLED(row, reader, call=self.observe_scope,
                                            cgroup_root=self.root / 'absent-cgroups')),
            patch.object(server, 'atomic', side_effect=AssertionError('Settled replay must not write')),
            patch.object(server.Service, 'execute', side_effect=AssertionError('Startup must never execute')),
            patch.object(server.threading.Thread, 'start', side_effect=AssertionError('Startup must never start a thread')),
        ):
            replacement.start()
            self.addCleanup(replacement.stop)

    def observe_scope(self, argv):
        if argv[:3] == ['/usr/bin/systemctl', '--user', 'show']:
            return 'LoadState=not-found\n'
        if argv == ['/usr/bin/nvidia-smi', '--query-compute-apps=pid', '--format=csv,noheader,nounits']:
            return self.device_pids
        raise AssertionError('Unexpected hardware observation: ' + repr(argv))

    def seed(self, rows):
        for path in self.state.glob('*.json'):
            path.unlink()
        for row in rows:
            path = self.state / (row['attemptId'] + '.json')
            path.write_text(protocol.canonical(row))
            path.chmod(0o600)

    def snapshot(self):
        return {path.name: (path.read_bytes(), path.stat().st_ino, path.stat().st_mtime_ns)
                for path in self.state.glob('*.json')}

    def start(self, rows):
        self.seed(rows)
        return server.Service(self.root, 'modeled-tool-discovery-only')

    def assert_start_refused(self, row):
        self.seed([row])
        before = self.snapshot()
        with self.assertRaises((protocol.Refusal, RuntimeError, ValueError, KeyError, TypeError)):
            server.Service(self.root, 'modeled-tool-discovery-only')
        self.assertEqual(self.snapshot(), before)

    def test_exact_installed_parser_rejects_actual_17_input_v2_shape(self):
        row = copy.deepcopy(PRISTINE_CPU)
        self.assertEqual(len(row['request']['inputs']), 17)
        self.assertEqual(row['request']['inputs'][13]['role'], 'spatial-gaussian-state')
        with self.assertRaisesRegex(protocol.Refusal, 'Invalid scoped spatial input'):
            protocol.request(row['request'])

    def test_00_settled_historical_17_input_result_restarts_and_reads_without_rewrite_or_execution(self):
        row = copy.deepcopy(PRISTINE_CPU)
        self.seed([row])
        before = self.snapshot()
        for _ in range(2):
            service = server.Service(self.root, 'modeled-tool-discovery-only')
            self.assertIsNone(service.active)
            self.assertEqual(service.records[row['attemptId']], row)
            for action in ('status', 'cancel'):
                value = service.dispatch({'version': 1, 'action': action,
                    'attemptId': row['attemptId'], 'leaseToken': row['leaseToken']})
                self.assertEqual(value['status'], 'succeeded')
                self.assertEqual(value['manifest'], row['manifest'])
        self.assertEqual(self.snapshot(), before)
        self.assertEqual(sorted(path.name for path in self.root.iterdir()), ['service-state'])

    def test_settled_original_failed_gpu_request_retains_exact_terminal_scope_and_manifest(self):
        row = copy.deepcopy(PRISTINE_GPU)
        service = self.start([row])
        self.assertEqual(service.records[row['attemptId']], row)
        self.assertIsNone(service.active)
        self.assertEqual(row['gpuScope'], row['manifest']['execution']['isolationProof'])

    def test_unrelated_current_terminal_rows_and_cancel_tombstones_still_read(self):
        current = terminal(current_request())
        tombstone = {'attemptId': uid(51), 'leaseToken': 'current_cancel_lease_012345',
                     'specSha256': None, 'status': 'cancelled', 'manifest': None,
                     'process': None, 'cancelTombstone': True}
        service = self.start([copy.deepcopy(PRISTINE_CPU), current, tombstone])
        self.assertEqual(service.records[current['attemptId']], current)
        self.assertEqual(service.records[tombstone['attemptId']], tombstone)
        self.assertEqual(len(service.records), 3)

    def test_new_execute_does_not_use_historical_startup_exception(self):
        row = copy.deepcopy(PRISTINE_CPU)
        service = self.start([row])
        before = self.snapshot()
        with self.assertRaisesRegex(protocol.Refusal, 'Invalid scoped spatial input'):
            service.dispatch(copy.deepcopy(row['request']))
        current = current_request()
        current.update(attemptId=row['attemptId'], leaseToken=row['leaseToken'])
        protocol.request(current)
        with self.assertRaises(protocol.Refusal) as error:
            service.dispatch(current)
        self.assertEqual(error.exception.code, 'attempt-conflict')
        self.assertEqual(self.snapshot(), before)

    def test_invalid_original_storage_uuid_order_role_or_parameters_cannot_gain_replay(self):
        changes = (
            ('storage', lambda r: r['request']['inputs'][0].update(storage='originals')),
            ('evidence UUID', lambda r: r['request']['inputs'][0].update(evidenceId='not-a-uuid')),
            ('artifact UUID', lambda r: r['request']['inputs'][0].update(artifactId='not-a-uuid')),
            ('ordinal', lambda r: r['request']['inputs'][0].update(ordinal=1)),
            ('role', lambda r: r['request']['inputs'][0].update(role='spatial-unapproved-role')),
            ('parameters', lambda r: r['request']['parameters'].update(command='/bin/sh')),
        )
        for name, change in changes:
            with self.subTest(name=name):
                row = copy.deepcopy(PRISTINE_CPU)
                change(row)
                row['executeSha256'] = protocol.digest(row['request'])
                self.assert_start_refused(row)

    def test_correlated_request_execute_and_manifest_rewrite_cannot_redefine_independent_pins(self):
        for change in (
            lambda r: r['request']['inputs'][0].update(sha256='f' * 64),
            lambda r: r['request']['parameters']['policy'].update(metrics='invented-metric'),
            lambda r: r['request']['analyzer'].update(implementationSha256='f' * 64),
            lambda r: r['request']['analyzer'].update(environmentSha256='f' * 64),
        ):
            row = copy.deepcopy(PRISTINE_CPU)
            change(row)
            row['executeSha256'] = protocol.digest(row['request'])
            for field in ('analyzer', 'inputs'):
                row['manifest'][field] = copy.deepcopy(row['request'][field])
            self.assert_start_refused(row)
        self.assertEqual(self.expected, PRISTINE_PINS)

    def test_outer_attempt_lease_spec_status_or_manifest_corruption_refuses(self):
        changes = (
            ('attempt', lambda r: r.update(attemptId=uid(99))),
            ('lease', lambda r: r.update(leaseToken='different_valid_lease_012345')),
            ('spec', lambda r: r.update(specSha256='f' * 64)),
            ('status', lambda r: r.update(status='failed')),
            ('missing execute digest', lambda r: r.pop('executeSha256')),
            ('wrong execute digest', lambda r: r.update(executeSha256='f' * 64)),
            ('missing request', lambda r: r.pop('request')),
            ('missing manifest', lambda r: r.pop('manifest')),
            ('manifest completion', lambda r: r['manifest'].update(completion='failed')),
            ('manifest output', lambda r: r['manifest']['outputs'].append({'name': 'invented-output'})),
        )
        for name, change in changes:
            with self.subTest(name=name):
                row = copy.deepcopy(PRISTINE_CPU)
                change(row)
                self.assert_start_refused(row)

    def test_unknown_history_and_missing_or_wrong_independent_authority_pins_fail_closed(self):
        cases = [('missing source entry', {})]
        for key in PRISTINE_PINS[PRISTINE_CPU['attemptId']]:
            missing = copy.deepcopy(PRISTINE_PINS)
            missing[PRISTINE_CPU['attemptId']].pop(key)
            cases.append(('missing ' + key, missing))
            wrong = copy.deepcopy(PRISTINE_PINS)
            wrong[PRISTINE_CPU['attemptId']][key] = 'failed' if key == 'status' else 'f' * 64
            cases.append(('wrong ' + key, wrong))
        for name, expected in cases:
            with self.subTest(name=name), patch.object(server, '_HISTORICAL_TERMINAL_REPLAY', expected):
                self.assert_start_refused(copy.deepcopy(PRISTINE_CPU))

    def test_historical_pending_or_process_cancel_recovery_fields_never_get_terminal_exception(self):
        changes = (
            ('running', lambda r: r.update(status='running')),
            ('unknown', lambda r: r.update(status='unknown')),
            ('launching', lambda r: r.update(status='launching')),
            ('process even if dead', lambda r: r.update(process={'pid': 45678, 'startTicks': 1, 'bootId': 'old'})),
            ('cancel', lambda r: r.update(cancelRequested=True)),
            ('recovery', lambda r: r.update(recoveryReason='Retained unresolved work')),
            ('CPU extra scope', lambda r: r.update(gpuScope=copy.deepcopy(PRISTINE_GPU['gpuScope']))),
        )
        for name, change in changes:
            with self.subTest(name=name):
                row = copy.deepcopy(PRISTINE_CPU)
                change(row)
                self.assert_start_refused(row)

    def test_historical_gpu_scope_must_match_manifest_and_be_really_settled(self):
        for name, change in (
            ('missing scope', lambda r: r.pop('gpuScope')),
            ('unsettled phase', lambda r: r['gpuScope'].update(phase='process-unresolved')),
            ('different scope', lambda r: r['gpuScope'].update(invocationId='different-invocation')),
            ('different proof', lambda r: r['manifest']['execution']['isolationProof'].update(invocationId='different')),
        ):
            with self.subTest(name=name):
                row = copy.deepcopy(PRISTINE_GPU)
                change(row)
                self.assert_start_refused(row)
        row = copy.deepcopy(PRISTINE_GPU)
        self.device_pids = str(row['gpuScope']['process']['pid']) + '\n'
        self.assert_start_refused(row)

    def test_current_live_process_and_unsettled_gpu_scope_keep_normal_unknown_hold(self):
        identity = {'pid': 34567, 'startTicks': 1, 'bootId': 'live-fixture'}
        current = terminal(current_request())
        current.update(status='running', manifest=None, process=identity)
        self.identities[identity['pid']] = identity
        with patch.object(server, 'atomic', REAL_ATOMIC):
            service = self.start([current])
        self.assertEqual(service.active, current['attemptId'])
        self.assertEqual(service.records[current['attemptId']]['status'], 'unknown')
        self.assertEqual(service.records[current['attemptId']]['process'], identity)

        current = terminal(current_request(52))
        current.update(status='running', manifest=None, process=None,
                       gpuScope=copy.deepcopy(PRISTINE_GPU['gpuScope']))
        self.device_pids = str(current['gpuScope']['process']['pid']) + '\n'
        with patch.object(server, 'atomic', REAL_ATOMIC):
            service = self.start([current])
        self.assertEqual(service.active, current['attemptId'])
        self.assertEqual(service.records[current['attemptId']]['status'], 'unknown')

    def test_existing_admission_owner_still_rejects_unwitnessed_historical_gpu_authority(self):
        row = copy.deepcopy(PRISTINE_GPU)
        row['manifest']['execution']['sceneExecutionAdmission'] = {
            'schema': 'forensic-scene-execution-admission/v1',
            'implementationSha256': row['request']['analyzer']['implementationSha256'],
            'environmentSha256': row['request']['analyzer']['environmentSha256'],
            'purpose': 'spatial-workload/v1', 'actions': ['gaussian-train', 'spatial-render'],
            'compatibilitySha256': 'e' * 64, 'profile': protocol.GPU_PROFILE}
        # This independent fixture deliberately pins an otherwise exact request
        # and manifest. Replay pins must not replace AdmissionStore.verify_row.
        authority_pins = {row['attemptId']: pins(copy.deepcopy(row))}
        with patch.object(server, '_HISTORICAL_TERMINAL_REPLAY', authority_pins):
            self.seed([row])
            with self.assertRaisesRegex(protocol.Refusal, 'Historical scene authority'):
                server.Service(self.root, 'modeled-tool-discovery-only')


if __name__ == '__main__':
    unittest.main()
