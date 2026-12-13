"""Governed learned-geometry (DA3-BASE) lane: registry, profile tuple, protocol, admission, candidate final-image
guards and the evidence index (system python3, standard library only; no Torch, no GPU, no DA3 import)."""
import contextlib
import copy
import hashlib
import importlib.util
import json
import os
import pathlib
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import protocol
import learned_geometry_job as job
import learned_geometry_policy as policy
import spatial_candidate_driver as driver
import spatial_candidate_evidence as evidence
import spatial_candidate_scene as scene
import spatial_gpu_runtime  # noqa: F401  (patched below; imported before any os.stat patch)


def _load(name, path):
    """Candidate modules insert their own directory on sys.path; restore it so no sibling is shadowed for other tests."""
    saved = list(sys.path)
    try:
        spec = importlib.util.spec_from_file_location(name, path)
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        return module
    finally:
        sys.path[:] = saved


cuda_workload = _load('_learned_test_cuda_workload', HERE / 'candidate' / 'cuda_workload.py')
proc_cpu = _load('_learned_test_proc_cpu', HERE / 'candidate' / 'proc_cpu.py')

SHA = lambda c: c * 64
GIB = 1024 ** 3


def registered(config_id='da3-base-images-only/v1'):
    return {'recipeId': policy.RECIPE, 'configId': config_id, 'configSha256': policy.entry_sha(policy.registry()['configs'][config_id])}


def inputs(n=2):
    return [{'evidenceId': '00000000-0000-4000-8000-%012d' % i, 'sha256': SHA('%x' % (i + 1)), 'byteLength': 10,
             'role': policy.ROLE_IMAGE, 'ordinal': i, 'storage': 'derived', 'artifactId': '00000000-0000-4000-9000-%012d' % i} for i in range(n)]


def record(path):
    raw = pathlib.Path(path).read_bytes()
    return {'path': str(path), 'sha256': hashlib.sha256(raw).hexdigest(), 'byteLength': len(raw)}


class Registry(unittest.TestCase):
    def test_every_config_carries_the_owner_caps_and_the_locked_provider(self):
        reg = policy.registry()
        lock = json.loads(policy.LOCK_PATH.read_bytes())
        self.assertEqual(policy.CAPS, {'deviceMemoryBytes': 12 * GIB, 'wallSeconds': 600, 'forwardPasses': 1, 'retries': 0})
        for key, entry in reg['configs'].items():
            self.assertEqual(entry['caps'], policy.CAPS, key)
            self.assertEqual(entry['provider'], policy.provider_identity(lock), key)
            self.assertEqual(entry['condition'], 'images-only', key)
        smoke = reg['configs']['da3-base-smoke-synthetic/v1']
        self.assertEqual((smoke['views'], smoke['source']), ({'min': 2, 'max': 2}, {'maxWidth': 160, 'maxHeight': 120}))

    def test_widened_caps_or_other_condition_or_identity_are_refused(self):
        raw = json.loads(policy.REGISTRY_PATH.read_bytes())
        for mutate in (lambda e: e['caps'].__setitem__('deviceMemoryBytes', 16 * GIB), lambda e: e['caps'].__setitem__('retries', 1),
                       lambda e: e['caps'].__setitem__('forwardPasses', 2), lambda e: e['caps'].__setitem__('wallSeconds', 601),
                       lambda e: e.__setitem__('condition', 'calibrated'), lambda e: e['provider'].__setitem__('modelSha256', SHA('0')),
                       lambda e: e['views'].__setitem__('max', 17), lambda e: e.__setitem__('extra', 1)):
            value = copy.deepcopy(raw); mutate(value['configs']['da3-base-images-only/v1'])
            with self.subTest(mutate=mutate), tempfile.NamedTemporaryFile('w', suffix='.json') as f:
                json.dump(value, f); f.flush()
                with self.assertRaises(protocol.Refusal):
                    policy.registry(f.name)

    def test_labels_name_confidence_as_model_output(self):
        self.assertEqual(policy.LABELS['confidence'], 'model output, not physical accuracy')


class Parameters(unittest.TestCase):
    def test_registered_parameters_pass_and_others_are_typed_refusals(self):
        self.assertEqual(policy.parameters(registered()), registered())
        for bad, code in (({**registered(), 'configSha256': SHA('e')}, 'config-undeclared'), ({**registered(), 'configId': 'mine/v1'}, 'config-undeclared'),
                          ({**registered(), 'steps': 1}, 'invalid-request'), ({**registered(), 'recipeId': 'gaussian-3dgs-reference/v1'}, 'invalid-request')):
            with self.assertRaises(protocol.Refusal) as caught:
                policy.parameters(bad)
            self.assertEqual(caught.exception.code, code)

    def test_inputs_are_photographs_only_within_the_config(self):
        smoke = policy.frozen(registered('da3-base-smoke-synthetic/v1'))
        policy.input_roles(inputs(2), smoke)
        for bad in (inputs(1), inputs(3), [dict(inputs(2)[0]), dict(inputs(2)[0], ordinal=1)], [dict(r, role='reconstruction-train') for r in inputs(2)]):
            with self.assertRaises(protocol.Refusal):
                policy.input_roles(bad, smoke)
        with self.assertRaises(protocol.Refusal):
            policy.input_roles(inputs(17))

    def test_source_size_is_one_size_inside_the_config(self):
        smoke = policy.frozen(registered('da3-base-smoke-synthetic/v1'))
        self.assertEqual(policy.source_size([(160, 120), (160, 120)], smoke), (160, 120))
        for sizes in ([(160, 120), (120, 160)], [(161, 120), (161, 120)]):
            with self.assertRaises(protocol.Refusal):
                policy.source_size(sizes, smoke)
        with self.assertRaises(protocol.Refusal):
            policy.png_size(b'GIF89a' + bytes(18))


class Profile(unittest.TestCase):
    def test_own_profile_and_tuple_leave_every_other_lane_unchanged(self):
        r = protocol.resources('learned-geometry')
        self.assertEqual((r['ramBytes'], r['scratchBytes'], r['threads'], r['timeoutSeconds'], r['gpu']), (16 * GIB, 512 * 1024 ** 2, 2, 600, True))
        self.assertEqual(r['gpuProfile'], policy.GPU_PROFILE)
        self.assertEqual(policy.GPU_PROFILE['id'], 'da3-base-cuda/v1')
        self.assertEqual(policy.GPU_PROFILE['deviceMemoryBudgetBytes'], 12 * GIB)
        self.assertEqual(protocol.GPU_PROFILE['deviceMemoryBudgetBytes'], 8 * GIB)
        for other in ('gaussian-train', 'spatial-render', 'research-scene-render', 'gaussian-reconstruction'):
            self.assertEqual(protocol.resources(other)['gpuProfile'], protocol.GPU_PROFILE, other)
        self.assertEqual(cuda_workload.LEARNED_PROFILE, policy.GPU_PROFILE)
        self.assertEqual(cuda_workload.SCENE_BUDGET, protocol.GPU_PROFILE['deviceMemoryBudgetBytes'])

    def test_execute_request_takes_only_the_learned_tuple_and_derived_photographs(self):
        value = {'version': 1, 'action': 'execute', 'attemptId': '11111111-1111-4111-8111-111111111111', 'leaseToken': 'x' * 20,
                 'specSha256': SHA('c'), 'analyzer': {'id': 'learned-geometry', 'version': '1', 'implementationSha256': SHA('d'), 'environmentSha256': SHA('f')},
                 'inputs': inputs(2), 'parameters': registered(), 'resources': protocol.resources('learned-geometry')}
        self.assertIs(protocol.request(value), value)
        for mutate in (lambda v: v['resources'].__setitem__('timeoutSeconds', 601), lambda v: v['resources'].__setitem__('gpuProfile', dict(protocol.GPU_PROFILE)),
                       lambda v: v['inputs'][0].__setitem__('storage', 'originals'), lambda v: v.__setitem__('inputs', inputs(1)),
                       lambda v: v['inputs'][1].__setitem__('role', 'reconstruction-heldout')):
            bad = copy.deepcopy(value); mutate(bad)
            with self.subTest(mutate=mutate), self.assertRaises(protocol.Refusal):
                protocol.request(bad)
        admit = job.admission_request()
        self.assertEqual(set(admit), {'version', 'action', 'registrySha256'})
        self.assertIs(protocol.request(admit), admit)


class Admission(unittest.TestCase):
    def capsules(self):
        gpu = types.SimpleNamespace(reason=None, environment=SHA('e'), tool={'probePurpose': 'gsplat-bootstrap/v1', 'candidateRuntime': {'x': 1}},
                                    unchanged=lambda: None)
        identity = policy.provider_identity(json.loads(policy.LOCK_PATH.read_bytes()))
        learned = types.SimpleNamespace(reason=None, environment=SHA('a'), tool={'da3Identity': identity}, admission=None, unchanged=lambda: None)
        return gpu, learned

    def test_admission_binds_both_capsules_implementation_host_and_sources(self):
        gpu, learned = self.capsules(); host = {'kernel': 'k'}
        learned.admission = job.admission_document(gpu, learned, SHA('b'), host)
        self.assertEqual(learned.admission['caps'], policy.CAPS)
        self.assertEqual(learned.admission['profile'], policy.GPU_PROFILE)
        self.assertTrue(job.admission_valid(gpu, learned, SHA('b'), host))
        self.assertFalse(job.admission_valid(gpu, learned, SHA('c'), host))
        self.assertFalse(job.admission_valid(gpu, learned, SHA('b'), {'kernel': 'other'}))
        for change in (lambda g, l: setattr(g, 'environment', SHA('f')), lambda g, l: setattr(l, 'environment', SHA('f')),
                       lambda g, l: setattr(l, 'tool', {'da3Identity': dict(l.tool['da3Identity'], modelSha256=SHA('0'))}),
                       lambda g, l: setattr(l, 'reason', 'drift')):
            g, l = copy.deepcopy(gpu), copy.deepcopy(learned); change(g, l)
            self.assertFalse(job.admission_valid(g, l, SHA('b'), host))

    def test_changed_source_or_caps_invalidate_admission(self):
        gpu, learned = self.capsules()
        learned.admission = job.admission_document(gpu, learned, SHA('b'), {})
        for mutate in (lambda q: q['sources']['learned_geometry_gpu_child.py'].__setitem__('sha256', SHA('0')),
                       lambda q: q['caps'].__setitem__('retries', 1), lambda q: q.__setitem__('scientificQualification', True),
                       lambda q: q['profile'].__setitem__('deviceMemoryBudgetBytes', 16 * GIB)):
            l = copy.deepcopy(learned); mutate(l.admission)
            self.assertFalse(job.admission_valid(gpu, l, SHA('b'), {}))

    def test_admission_refused_without_either_capsule(self):
        gpu, learned = self.capsules()
        for g, l in ((types.SimpleNamespace(**{**vars(gpu), 'tool': {'probePurpose': 'spatial-d1-oracle/v1', 'candidateRuntime': {'x': 1}}}), learned),
                     (gpu, types.SimpleNamespace(**{**vars(learned), 'reason': 'not provisioned', 'tool': None})), (gpu, None)):
            with self.assertRaises(protocol.Refusal):
                job.admission_document(g, l, SHA('b'), {})

    def test_source_closure_is_the_candidate_closure(self):
        self.assertEqual(tuple(job.SOURCE_NAMES), cuda_workload.LEARNED_SOURCES)
        self.assertEqual(list(policy.OUTPUTS), cuda_workload.LEARNED_OUTPUTS)
        self.assertEqual(policy.MAX_INPUTS, cuda_workload.LEARNED_MAX_INPUTS)


class Environment(unittest.TestCase):
    def test_unprovisioned_capsule_is_a_reason_not_an_error(self):
        self.assertEqual(job.LearnedGeometryEnvironment(None, None, None).reason, 'DA3-BASE environment has not been explicitly provisioned')

    def test_weights_must_be_exact_read_grants_and_match_the_lock(self):
        identity = policy.provider_identity(json.loads(policy.LOCK_PATH.read_bytes()))
        model = {'path': '/w/model.safetensors', 'sha256': identity['modelSha256'], 'byteLength': identity['modelBytes']}
        config = {'path': '/w/config.json', 'sha256': identity['configSha256'], 'byteLength': identity['configBytes']}
        base = {'schema': job.ENVIRONMENT_SCHEMA, 'executable': {'path': '/p', 'sha256': SHA('1'), 'byteLength': 1}, 'readFiles': [model, config],
                'readDirs': ['/w'], 'runtimeLibraryPath': ['/w'], 'runtimeCacheDirectory': {}, 'runtimeEntropy': {}, 'torchVersion': '2.11.0+cu130',
                'cudaVersion': '13.0', 'da3Identity': identity, 'weights': {'model': model, 'config': config}, 'environmentWitness': {},
                'driverFiles': [], 'limitations': []}
        hashes = {r['path']: (r['sha256'], r['byteLength']) for r in [base['executable'], model, config]}
        stat_ok = os.stat(__file__)
        def env(value):
            with patch.object(os, 'stat', lambda *a, **k: stat_ok), patch('spatial_gpu_runtime.verify_disabled_cache', lambda d: None), \
                    patch('spatial_gpu_runtime.verify_runtime_entropy', lambda d: None):
                return job.LearnedGeometryEnvironment('/x', lambda p: copy.deepcopy(value), lambda p: hashes[p])
        self.assertIsNone(env(base).reason)
        for mutate in (lambda v: v.__setitem__('readFiles', [config]), lambda v: v['weights'].__setitem__('model', dict(model, sha256=SHA('0'))),
                       lambda v: v.__setitem__('da3Identity', dict(identity, sourceCommit='0' * 40)), lambda v: v.__setitem__('torchVersion', '2.10.0'),
                       lambda v: v.__setitem__('runtimeLibraryPath', ['/elsewhere']), lambda v: v.__setitem__('extra', 1)):
            value = copy.deepcopy(base); mutate(value)
            self.assertIsNotNone(env(value).reason)


class FinalImage(unittest.TestCase):
    """The candidate final image's own learned-geometry guards (cuda_workload.runtime_data and validate_scene)."""

    def fixture(self, d):
        d = pathlib.Path(d)
        src = d / 'src'; work = d / 'attempt'; out = work / 'outputs'; weights = d / 'weights'
        for p in (src, work, out, weights):
            p.mkdir(parents=True, exist_ok=True)
        sources = {}
        for name in cuda_workload.LEARNED_SOURCES:
            p = src / name; p.parent.mkdir(parents=True, exist_ok=True); p.write_text('# ' + name + '\n')
            sources[name] = record(p)
        (weights / 'model.safetensors').write_bytes(b'weights'); (weights / 'config.json').write_text('{}')
        wrec = {'model': record(weights / 'model.safetensors'), 'config': record(weights / 'config.json')}
        identity = {'sourceCommit': '3' * 40, 'weightsRevision': '4' * 40, 'modelSha256': wrec['model']['sha256']}
        images = []
        for n in range(2):
            p = work / ('image-%d.png' % n); p.write_bytes(b'png-%d' % n); images.append(record(p))
        images.sort(key=lambda r: r['sha256'])
        request = work / 'request.json'; request.write_text(json.dumps({'action': 'learned-geometry', 'gpuBudgetBytes': 12 * GIB}))
        outputs = [{'path': str(out / b), 'basename': b} for b in cuda_workload.LEARNED_OUTPUTS]
        telemetry = {'path': str(out / 'spatial-observations.jsonl'), 'basename': 'spatial-observations.jsonl'}
        ptx = d / 'libnvidia-ptxjitcompiler.so.580.1'; ptx.write_bytes(b'x')
        script = sources['learned_geometry_gpu_child.py']
        argv = ['/pinned/python', '-I', '-B', script['path'], str(request), str(out)]
        for r in images: argv.extend([r['sha256'], r['path']])
        workload = {'schema': cuda_workload.LEARNED_SCHEMA, 'action': 'learned-geometry', 'script': script, 'request': record(request),
                    'inputs': images, 'outputs': outputs, 'telemetry': telemetry,
                    'learned': {'sources': sources, 'roles': {r['sha256']: 'learned-geometry-image' for r in images},
                                'ptxJit': {'path': str(ptx), 'landlockAccess': 'READ_FILE', 'soname': 'libnvidia-ptxjitcompiler.so.1'},
                                'identity': identity, 'weights': wrec}}
        spec = {'threads': 2, 'gpuProfile': dict(cuda_workload.LEARNED_PROFILE), 'executable': '/pinned/python', 'gpuScope': {'controlGroup': '/exact/scope'},
                'cpuSeconds': 590, 'fileBytes': 192 * 1024 ** 2, 'argv': argv, 'devices': [],
                'readFiles': [*(r['path'] for r in sources.values()), *(r['path'] for r in wrec.values()), *(r['path'] for r in images),
                              str(request), *(o['path'] for o in outputs), str(ptx)],
                'writeFiles': [*(o['path'] for o in outputs), telemetry['path']], 'readDirs': []}
        # The descriptor is JSON on disk: capsule and workload never share an object.
        runtime = {'purpose': 'spatial-workload/v1', 'capsule': copy.deepcopy({'da3Identity': identity, 'weights': wrec}), 'workload': workload, 'spec': spec}
        return d, runtime

    def runtime_data(self, d, runtime):
        descriptor = d / 'attempt' / 'gpu-runtime.json'; descriptor.write_text(json.dumps(runtime))
        config = {'executable': {'path': '/pinned/python'}, 'scopePath': '/exact/scope',
                  'gpuBootstrap': {'schema': 'forensic-candidate-spatial/v1', 'purpose': 'spatial-workload/v1', 'affinity': [2, 3], 'runtime': record(descriptor)}}
        original = cuda_workload.reconstruction_ptxjit
        with contextlib.ExitStack() as stack:
            stack.enter_context(patch.object(cuda_workload, 'HERE', d))
            stack.enter_context(patch.object(cuda_workload, 'reconstruction_ptxjit', lambda jit, s: original(jit, s, frozenset((str(d),)))))
            return cuda_workload.runtime_data(config)

    def test_exact_learned_workload_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            d, runtime = self.fixture(tmp)
            self.assertEqual(self.runtime_data(d, runtime)['workload']['action'], 'learned-geometry')

    def test_each_learned_guard_refuses(self):
        def other_source(r, d):
            extra = d / 'src' / 'extra.py'; extra.write_text('x'); r['workload']['learned']['sources']['protocol.py'] = record(extra)
        mutations = {
            'profile-8gib': lambda r, d: r['spec'].__setitem__('gpuProfile', dict(r['spec']['gpuProfile'], deviceMemoryBudgetBytes=8 * GIB)),
            'profile-16gib': lambda r, d: r['spec'].__setitem__('gpuProfile', dict(r['spec']['gpuProfile'], deviceMemoryBudgetBytes=16 * GIB)),
            'profile-renamed': lambda r, d: r['spec'].__setitem__('gpuProfile', dict(r['spec']['gpuProfile'], id='gsplat-cuda/v1')),
            'identity-differs': lambda r, d: r['capsule'].__setitem__('da3Identity', dict(r['capsule']['da3Identity'], sourceCommit='0' * 40)),
            'weights-differ': lambda r, d: r['workload']['learned']['weights'].__setitem__('model', dict(r['workload']['learned']['weights']['model'], sha256=SHA('0'))),
            'weights-not-granted': lambda r, d: r['spec']['readFiles'].remove(r['workload']['learned']['weights']['model']['path']),
            'source-not-granted': lambda r, d: r['spec']['readFiles'].remove(r['workload']['learned']['sources']['providers/da3_base/import_guard.py']['path']),
            'source-missing': lambda r, d: r['workload']['learned']['sources'].pop('providers/da3_base/allowlist.json'),
            'source-ungranted-replacement': other_source,
            'child-differs': lambda r, d: r['workload'].__setitem__('script', r['workload']['learned']['sources']['protocol.py']),
            'role-differs': lambda r, d: r['workload']['learned']['roles'].update({k: 'reconstruction-train' for k in list(r['workload']['learned']['roles'])[:1]}),
            'one-input': lambda r, d: (r['workload'].__setitem__('inputs', r['workload']['inputs'][:1])),
            'outputs-differ': lambda r, d: r['workload']['outputs'].pop(),
            'outputs-reordered': lambda r, d: r['workload']['outputs'].reverse(),
            'other-action': lambda r, d: r['workload'].__setitem__('action', 'gaussian-reconstruction'),
            'train-action-in-its-limits': lambda r, d: (r['workload'].__setitem__('action', 'gaussian-train'), r['spec'].__setitem__('fileBytes', 8 * 1024 ** 2)),
            'cpu-over-cap': lambda r, d: r['spec'].__setitem__('cpuSeconds', 601),
            'file-over-cap': lambda r, d: r['spec'].__setitem__('fileBytes', 192 * 1024 ** 2 + 1),
            'ptx-not-granted': lambda r, d: r['spec']['readFiles'].remove(r['workload']['learned']['ptxJit']['path']),
            'no-binding': lambda r, d: r['workload'].pop('learned'),
        }
        for name, mutate in mutations.items():
            with self.subTest(name=name), tempfile.TemporaryDirectory() as tmp:
                d, runtime = self.fixture(tmp); mutate(runtime, d)
                with self.assertRaises(Exception):
                    self.runtime_data(d, runtime)

    def test_learned_limits_and_proc_rlimits(self):
        self.assertEqual(cuda_workload.scene_limits('learned-geometry', 600, 192 * 1024 ** 2)['fileBytes'], 192 * 1024 ** 2)
        for cpu, size in ((601, 1), (1, 192 * 1024 ** 2 + 1)):
            with self.assertRaises(Exception):
                cuda_workload.scene_limits('learned-geometry', cpu, size)
        limits = dict(proc_cpu.command_rlimits({'action': 'learned-geometry', 'cpuSeconds': 600, 'fileBytes': 192 * 1024 ** 2}))
        self.assertEqual((limits[proc_cpu.resource.RLIMIT_CPU], limits[proc_cpu.resource.RLIMIT_FSIZE]), (600, 192 * 1024 ** 2))
        for bad in ({'action': 'learned-geometry', 'cpuSeconds': 601, 'fileBytes': 1}, {'action': 'learned-geometry', 'cpuSeconds': 1, 'fileBytes': 192 * 1024 ** 2 + 1}):
            with self.assertRaises(ValueError):
                proc_cpu.command_rlimits(bad)
        # The other lanes keep their own bounds.
        self.assertEqual(dict(proc_cpu.command_rlimits({'action': 'gaussian-train', 'cpuSeconds': 1800, 'fileBytes': 32 * 1024 ** 2}))[proc_cpu.resource.RLIMIT_FSIZE], 32 * 1024 ** 2)
        with self.assertRaises(ValueError):
            proc_cpu.command_rlimits({'action': 'gaussian-train', 'cpuSeconds': 1, 'fileBytes': 32 * 1024 ** 2 + 1})


class Observations(unittest.TestCase):
    def test_progress_rows_are_valid_for_learned_geometry(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / 'telemetry.jsonl'
            rows = [{'kind': 'started'}, {'kind': 'progress', 'phase': 'verified'}, {'kind': 'completed', 'finiteOutputs': True, 'outputs': []}]
            for action, ok in (('learned-geometry', True), ('spatial-render', False)):
                body = ''.join(json.dumps({'schema': 'forensic-spatial-observation/v1', 'action': action, 'requestSha256': SHA('a'),
                                           'elapsedSeconds': n, **r}) + '\n' for n, r in enumerate(rows))
                path.write_text(body); os.chmod(path, 0o600)
                rec = scene.file_record(path, 1 << 20)
                proof = {'outputs': [], 'telemetry': {'basename': 'telemetry.jsonl', 'records': 3, 'iterations': 0, 'checkpoints': 0, 'complete': True}}
                workload = {'action': action, 'request': {'sha256': SHA('a')}, 'telemetry': {'basename': 'telemetry.jsonl'}}
                if ok:
                    scene.validate_observations(proof, workload, rec, 1 << 20)
                else:
                    with self.assertRaises(protocol.Refusal):
                        scene.validate_observations(proof, workload, rec, 1 << 20)

    def test_progress_tail_keeps_only_learned_rows(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(job.progress(d))
            rows = [{'kind': 'progress', 'action': policy.ACTION, 'phase': p, 'views': 2, 'elapsedSeconds': n, 'secret': 1}
                    for n, p in enumerate(('verified', 'weights-loaded'))] + [{'kind': 'progress', 'action': 'gaussian-reconstruction', 'step': 9}]
            (pathlib.Path(d) / job.TELEMETRY).write_text(''.join(json.dumps(r) + '\n' for r in rows) + '{"partial')
            self.assertEqual(job.progress(d), {'phase': 'weights-loaded', 'views': 2, 'elapsedSeconds': 1,
                                               'torchPeakAllocatedBytes': None, 'torchPeakReservedBytes': None})


class ChildStdout(unittest.TestCase):
    def test_provider_prints_never_reach_the_candidate_json_stdout(self):
        """Smoke 2026-12-11: DA3's logger printed '[INFO ] using MLP layer as FFN' to stdout, and the candidate's
        JSON-lines event parser refused the run after a completed forward pass."""
        import io
        child = _load('_learned_test_child', HERE / 'learned_geometry_gpu_child.py')
        out, err = io.StringIO(), io.StringIO()
        def provider_like(runtime, emit):
            print('\033[97m[INFO ] using MLP layer as FFN\033[0m', file=sys.stdout)
            return 'done'
        with patch.object(child, '_main', provider_like), patch.object(sys, 'stdout', out), patch.object(sys, 'stderr', err):
            self.assertEqual(child.main({}, None), 'done')
        self.assertEqual(out.getvalue(), '')
        self.assertIn('using MLP layer as FFN', err.getvalue())


class DriverIdentity(unittest.TestCase):
    def test_passing_proof_must_name_the_pinned_da3_runtime(self):
        tool = {'torchVersion': '2.11.0+cu130', 'cudaVersion': '13.0',
                'da3Identity': {'weightsRevision': '4' * 40, 'sourceCommit': '3' * 40, 'modelSha256': SHA('5')}}
        good = {'runtime': {'name': 'da3-base', 'version': '4' * 40, 'sourceCommit': '3' * 40, 'weightsSha256': SHA('5'),
                            'torchVersion': '2.11.0+cu130', 'torchCudaVersion': '13.0', 'gpuName': 'NVIDIA GB10', 'gpuCapability': [12, 1]},
                'cuda': {'synchronized': True}}
        driver.require_learned_runtime(good, tool)
        self.assertTrue(driver.learned_workload({'schema': 'forensic-learned-geometry-workload/v1'}))
        self.assertFalse(driver.learned_workload({'schema': 'forensic-reconstruction-workload/v1'}))
        for key, value in (('name', 'gsplat'), ('version', '0' * 40), ('sourceCommit', '0' * 40), ('weightsSha256', SHA('0')),
                           ('torchVersion', '2.10.0'), ('torchCudaVersion', '12.8'), ('gpuName', 'NVIDIA RTX 5090'), ('gpuCapability', [12, 0])):
            bad = copy.deepcopy(good); bad['runtime'][key] = value
            with self.subTest(key=key), self.assertRaises(protocol.Refusal):
                driver.require_learned_runtime(bad, tool)
        with self.assertRaises(protocol.Refusal):
            driver.require_learned_runtime({**good, 'cuda': {'synchronized': False}}, tool)


class EvidenceIndex(unittest.TestCase):
    def index(self, runtime, action='learned-geometry'):
        return evidence.build_spatial_index({'runtime': runtime}, {'artifact': 'proof'}, {}, None, {}, {'workload': {'action': action}}, {'artifact': 'binding'})

    def status(self, index, name):
        return next(r['status'] for r in index['events'] if r['event'] == name)

    def test_learned_lane_requires_da3_facts_not_gsplat(self):
        self.assertEqual(evidence.LEARNED_EVENTS[:4], ('torch-import', 'gpu-identity', 'da3-import', 'da3-weights-load'))
        self.assertEqual(evidence.LEARNED_EVENTS[4:], evidence.SPATIAL_EVENTS[4:])
        da3 = {'torchVersion': '2.11.0+cu130', 'gpuName': 'NVIDIA GB10', 'gpuCapability': [12, 1], 'name': 'da3-base', 'version': '4' * 40,
               'sourceCommit': '3' * 40, 'weightsSha256': SHA('5')}
        index = self.index(da3)
        self.assertEqual(index['requiredEvents'], list(evidence.LEARNED_EVENTS))
        self.assertEqual((self.status(index, 'da3-import'), self.status(index, 'da3-weights-load')), ('observed', 'observed'))
        gsplat = {**da3, 'name': 'gsplat', 'implementationSha256': SHA('6')}
        gsplat.pop('weightsSha256')
        index = self.index(gsplat)
        self.assertEqual((self.status(index, 'da3-import'), self.status(index, 'da3-weights-load')), ('missing', 'missing'))
        self.assertFalse(index['complete'])
        other = self.index(gsplat, 'gaussian-reconstruction')
        self.assertEqual(other['requiredEvents'], list(evidence.SPATIAL_EVENTS))
        self.assertEqual(self.status(other, 'gsplat-import'), 'observed')


if __name__ == '__main__':
    unittest.main()
