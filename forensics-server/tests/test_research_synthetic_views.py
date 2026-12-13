"""Research synthetic-view splats (research_synthetic_views.py): the service-side switch, the closed request, root
confinement and hash-checked staging, the binding into reconstruction_job.plan(), the held-back refusal on this path, and
the service's dispatch and execute. System python3, standard library only."""
import copy
import hashlib
import json
import os
import pathlib
import sys
import tempfile
import threading
import types
import unittest
import uuid
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import protocol
import reconstruction_job as job
import reconstruction_policy as policy
import research_synthetic_views as rsv
import server
import spatial_gpu_runtime
import test_reconstruction_policy as fx

H = lambda raw: hashlib.sha256(raw).hexdigest()
TRAIN_BYTES = (b'training photograph one', b'training photograph two')
HELD_BYTES = (b'held-back photograph one', b'held-back photograph two')
TRAIN, HELD = tuple(H(b) for b in TRAIN_BYTES), tuple(H(b) for b in HELD_BYTES)
ANALYZER = {'id': 'gaussian-reconstruction', 'version': '1', 'implementationSha256': 'd' * 64, 'environmentSha256': 'f' * 64}


def private_dir(path, mode=0o700):
    path.mkdir(parents=True, exist_ok=True)
    os.chmod(path, mode)
    return path


def write(path, raw, mode=0o600):
    path.write_bytes(raw)
    os.chmod(path, mode)
    return path


class Case:
    """A real DA3-BASE run, localization and photographs (every SHA-256 is of real bytes), and a bundle rendered from it."""

    def __init__(self, tmp):
        self.tmp = pathlib.Path(tmp)
        document, manifest, man = fx.learned_run(keys=TRAIN)
        manifest_raw = protocol.canonical(manifest).encode()
        assert H(manifest_raw) == man
        document_raw, arrays_raw = json.dumps(document).encode(), b'learned arrays'
        self.DOC, self.MAN, self.ARR = H(document_raw), man, H(arrays_raw)
        localization_raw = json.dumps(fx.learned_localization(self.DOC, self.MAN, self.ARR, held=HELD)).encode()
        self.LOC = H(localization_raw)
        self.bytes = {self.DOC: document_raw, self.MAN: manifest_raw, self.ARR: arrays_raw, self.LOC: localization_raw,
                      **dict(zip(TRAIN, TRAIN_BYTES)), **dict(zip(HELD, HELD_BYTES))}
        self.inputs = fx.learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC, train=TRAIN, held=HELD)
        for row in self.inputs:
            row['byteLength'] = len(self.bytes[row['sha256']])
        store = private_dir(self.tmp / 'inputs')
        self.paths = [str(write(store / row['sha256'], self.bytes[row['sha256']])) for row in self.inputs]
        self.source = {'learnedDocumentSha256': self.DOC, 'learnedManifestSha256': self.MAN, 'learnedArraysSha256': self.ARR}
        # The research root: a shared qualification base, a private root, a bundle directory inside it.
        self.base = private_dir(self.tmp / 'qualification', 0o755)
        self.root = private_dir(self.base / 'pilot')
        self.service = private_dir(self.tmp / 'service')
        write(self.service / rsv.SWITCH_NAME, rsv.SWITCH_TEXT)
        self.bundle('arm-l')

    def bundle(self, name, frames=(b'synthetic frame one', b'synthetic frame two'), masks=(b'hole mask one',), edit=None):
        """Write a bundle under <root>/bundles/<name>/ and return its manifest SHA-256."""
        manifest = fx.bundle_manifest(self.source, keys=TRAIN, count=len(frames), masks=tuple(range(len(masks))))
        manifest['files'] = {}
        directory = private_dir(private_dir(self.root / 'bundles', 0o755) / name, 0o755)
        private_dir(directory / 'frames', 0o755)
        for f, raw in zip(manifest['frames'], frames):
            f.update(sha256=H(raw), bytes=len(raw))
            manifest['files'][f['path']] = {'sha256': f['sha256'], 'bytes': f['bytes']}
            write(directory / f['path'], raw)
        for f, raw in zip(manifest['frames'], masks):
            f['mask'].update(sha256=H(raw), bytes=len(raw))
            manifest['files'][f['mask']['path']] = {'sha256': f['mask']['sha256'], 'bytes': f['mask']['bytes']}
            write(directory / f['mask']['path'], raw)
        if edit:
            edit(manifest, directory)
        raw = json.dumps(manifest).encode()
        write(directory / rsv.BUNDLE_MANIFEST, raw)
        self.manifest = manifest
        return H(raw)

    def research(self, bundle='bundles/arm-l'):
        return {'root': 'pilot', 'bundle': bundle}

    def execute(self, bundle_sha, attempt=None):
        return {'version': 1, 'action': 'execute', 'attemptId': attempt or str(uuid.uuid4()), 'leaseToken': 'x' * 20, 'specSha256': 'c' * 64,
                'analyzer': dict(ANALYZER), 'inputs': copy.deepcopy(self.inputs), 'parameters': fx.synthetic_params(bundle_sha),
                'resources': protocol.resources('gaussian-reconstruction')}

    def wrapped(self, bundle_sha, research=None, attempt=None):
        return {'version': 1, 'action': rsv.ACTION, 'execute': self.execute(bundle_sha, attempt), 'research': research or self.research()}

    def scratch(self, name='attempt'):
        return private_dir(self.tmp / 'scratch' / name) / rsv.STAGING_DIR

    def stage(self, bundle_sha, research=None, name='attempt'):
        return rsv.stage(research or self.research(), fx.synthetic_params(bundle_sha), self.scratch(name), self.service)

    def runner(self, params, staging):
        namespace = types.SimpleNamespace(request={'parameters': params, 'inputs': copy.deepcopy(self.inputs)}, input_paths=list(self.paths))
        if staging is not None:
            namespace.synthetic_staging = staging
        return namespace


class Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.case = Case(self._tmp.name)
        self.sha = H((self.case.root / 'bundles' / 'arm-l' / rsv.BUNDLE_MANIFEST).read_bytes())
        patcher = patch.object(rsv, 'base', lambda: self.case.base)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self._tmp.cleanup)

    def refused(self, code, fn, *args, **kw):
        with self.assertRaises(protocol.Refusal) as caught:
            fn(*args, **kw)
        self.assertEqual(caught.exception.code, code, caught.exception)


class Switch(Base):
    def test_switched_off_unless_the_exact_private_switch_file_is_present(self):
        path = self.case.service / rsv.SWITCH_NAME
        self.assertTrue(rsv.enabled(self.case.service))
        value = self.case.wrapped(self.sha)
        self.assertEqual(rsv.request(value, self.case.service)[1], self.case.research())

        def missing(): path.unlink()
        def wrong_text(): write(path, b'zb-research-synthetic-views/v1 off\n')
        def same_length(): write(path, b'zb-research-synthetic-views/v1 no\n')
        def trailing(): write(path, rsv.SWITCH_TEXT + b'\n')
        def readable(): os.chmod(path, 0o644)
        def linked():
            target = write(self.case.tmp / 'switch-elsewhere', rsv.SWITCH_TEXT); path.unlink(); path.symlink_to(target)
        def hardlinked(): os.link(path, self.case.tmp / 'second-name')
        self.assertEqual(len(b'zb-research-synthetic-views/v1 no\n'), len(rsv.SWITCH_TEXT))
        for edit in (missing, wrong_text, same_length, trailing, readable, linked, hardlinked):
            with self.subTest(edit=edit.__name__):
                if path.is_symlink() or path.exists():
                    path.unlink()
                for extra in (self.case.tmp / 'second-name',):
                    if extra.exists():
                        extra.unlink()
                write(path, rsv.SWITCH_TEXT)
                edit()
                self.assertFalse(rsv.enabled(self.case.service))
                self.refused('research-synthetic-disabled', rsv.request, value, self.case.service)
                self.refused('research-synthetic-disabled', self.case.stage, self.sha, name='off-' + edit.__name__)

    def test_switched_off_the_request_is_refused_before_it_is_parsed(self):
        (self.case.service / rsv.SWITCH_NAME).unlink()
        self.refused('research-synthetic-disabled', rsv.request, {'anything': 'at all'}, self.case.service)


class Request(Base):
    def test_one_wrapped_reconstruction_execute_and_a_plain_research_block(self):
        value = self.case.wrapped(self.sha)
        execute, research = rsv.request(value, self.case.service)
        self.assertIs(execute, value['execute'])
        self.assertEqual(research, {'root': 'pilot', 'bundle': 'bundles/arm-l'})

    def test_the_request_is_closed(self):
        for edit in (lambda v: v.update(extra=1), lambda v: v.update(version=2), lambda v: v.update(version=True), lambda v: v.pop('research'),
                     lambda v: v['research'].update(path='/etc'), lambda v: v['research'].pop('bundle'), lambda v: v['research'].update(root=7),
                     lambda v: v['execute'].update(action='status')):
            value = self.case.wrapped(self.sha); edit(value)
            with self.subTest(value=value.get('research')), self.assertRaises(protocol.Refusal):
                rsv.request(value, self.case.service)

    def test_names_that_could_leave_the_root_are_refused(self):
        for root, bundle in (('..', 'x'), ('.', 'x'), ('a/b', 'x'), ('.hidden', 'x'), ('', 'x'), ('pilot', '../pilot'), ('pilot', '/abs'),
                             ('pilot', 'a//b'), ('pilot', 'a/./b'), ('pilot', 'a/../b'), ('pilot', ''), ('pilot', 'a/' * 6 + 'b'), ('pilot', 'a\x00b')):
            with self.subTest(root=root, bundle=bundle):
                self.refused('invalid-request', rsv.request, self.case.wrapped(self.sha, {'root': root, 'bundle': bundle}), self.case.service)

    def test_only_a_synthetic_configuration_naming_its_bundle(self):
        value = self.case.wrapped(self.sha); value['execute']['parameters'] = fx.learned_params()
        self.refused('invalid-request', rsv.request, value, self.case.service)


class Confinement(Base):
    def test_every_listed_frame_and_mask_is_staged_hash_checked_and_private(self):
        staging = self.case.stage(self.sha)
        frames = {f['sha256'] for f in self.case.manifest['frames']}
        masks = {f['mask']['sha256'] for f in self.case.manifest['frames'] if 'mask' in f}
        self.assertEqual(set(staging.files), {self.sha} | frames | masks)
        self.assertEqual({sha: role for sha, (_, role, _) in staging.files.items()},
                         {self.sha: policy.ROLE_SYNTHETIC_MANIFEST, **{s: policy.ROLE_SYNTHETIC_FRAME for s in frames}, **{s: policy.ROLE_SYNTHETIC_MASK for s in masks}})
        self.assertEqual(os.stat(staging.directory).st_mode & 0o777, 0o700)
        for sha in staging.files:
            self.assertEqual(H(staging.path(sha).read_bytes()), sha)
            self.assertEqual(os.stat(staging.path(sha)).st_mode & 0o777, 0o600)

    def test_the_root_is_a_private_directory_of_the_service_user_never_a_link(self):
        os.chmod(self.case.root, 0o750)
        self.refused('research-root-refused', self.case.stage, self.sha, name='a')
        os.chmod(self.case.root, 0o700)
        moved = self.case.base / 'pilot-real'; self.case.root.rename(moved); self.case.root.symlink_to(moved, target_is_directory=True)
        self.refused('research-root-refused', self.case.stage, self.sha, name='b')
        self.refused('research-root-refused', self.case.stage, self.sha, {'root': 'absent', 'bundle': 'bundles/arm-l'}, name='c')

    def test_the_qualification_base_is_never_a_link(self):
        real = self.case.tmp / 'real-base'; self.case.base.rename(real); self.case.base.symlink_to(real, target_is_directory=True)
        self.refused('research-root-refused', self.case.stage, self.sha)

    def test_no_link_or_shared_directory_on_the_way_to_the_bundle(self):
        bundles = self.case.root / 'bundles'
        os.chmod(bundles, 0o777)
        self.refused('research-root-refused', self.case.stage, self.sha, name='a')
        os.chmod(bundles, 0o755)
        moved = self.case.root / 'elsewhere'; bundles.rename(moved); bundles.symlink_to(moved, target_is_directory=True)
        self.refused('research-root-refused', self.case.stage, self.sha, name='b')

    def test_a_linked_or_hard_linked_file_is_refused(self):
        frame = self.case.root / 'bundles' / 'arm-l' / self.case.manifest['frames'][0]['path']
        os.link(frame, self.case.tmp / 'second-name')
        self.refused('synthetic-bundle-invalid', self.case.stage, self.sha, name='a')
        (self.case.tmp / 'second-name').unlink()
        raw = frame.read_bytes(); outside = write(self.case.tmp / 'outside.png', raw); frame.unlink(); frame.symlink_to(outside)
        self.refused('synthetic-bundle-invalid', self.case.stage, self.sha, name='b')

    def test_bytes_must_be_the_ones_the_request_and_manifest_name(self):
        self.refused('synthetic-bundle-unbound', self.case.stage, 'e' * 64, name='a')
        frame = self.case.root / 'bundles' / 'arm-l' / self.case.manifest['frames'][1]['path']
        write(frame, b'other bytes of the same length!')
        self.refused('synthetic-bundle-unbound', self.case.stage, self.sha, name='b')

    def test_a_manifest_path_outside_the_frames_directory_is_refused(self):
        # The file the path would reach exists, with the listed bytes: only the path rule stands between it and staging.
        def edit(manifest, directory):
            write(self.case.root / 'outside.png', b'synthetic frame one')
            manifest['frames'][0].update(path='frames/../../../outside.png')
        sha = self.case.bundle('traversal', edit=edit)
        self.refused('synthetic-bundle-invalid', self.case.stage, sha, self.case.research('bundles/traversal'))

    def test_the_staging_directory_needs_a_private_attempt_scratch(self):
        os.chmod(self.case.scratch('shared').parent, 0o755)
        self.refused('scratch-refused', rsv.stage, self.case.research(), fx.synthetic_params(self.sha), self.case.tmp / 'scratch' / 'shared' / rsv.STAGING_DIR, self.case.service)


class Plan(Base):
    def test_plan_binds_the_staged_bundle_under_its_own_roles(self):
        staging = self.case.stage(self.sha)
        params, config, _, inputs, paths, closure = job.plan(self.case.runner(fx.synthetic_params(self.sha), staging))
        extra = inputs[len(self.case.inputs):]
        self.assertEqual(inputs[:len(self.case.inputs)], self.case.inputs)
        self.assertEqual([r['role'] for r in extra], [policy.ROLE_SYNTHETIC_MANIFEST, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_MASK])
        self.assertTrue(all(r['storage'] == 'research-staged' for r in extra))
        self.assertEqual({r['sha256']: paths[r['sha256']] for r in extra}, {r['sha256']: staging.path(r['sha256']) for r in extra})
        self.assertEqual(policy.synthetic_block(config)['weight'], '0.3')

    def test_without_staging_every_reconstruction_plans_exactly_as_before(self):
        params, _, _, inputs, paths, _ = job.plan(self.case.runner(fx.learned_params(), None))
        self.assertEqual(inputs, self.case.inputs)
        self.assertEqual(sorted(paths), sorted(r['sha256'] for r in self.case.inputs))
        self.refused('synthetic-staging-unavailable', job.plan, self.case.runner(fx.synthetic_params(self.sha), None))

    def test_a_photograph_only_configuration_refuses_a_staged_bundle(self):
        self.refused('synthetic-refused', job.plan, self.case.runner(fx.learned_params(), self.case.stage(self.sha)))

    def test_a_held_back_photograph_named_in_the_bundle_is_refused_on_this_path(self):
        for n, (edit, where) in enumerate(((lambda m, d: m.update(provenance={'comparedWith': HELD[0]}), 'provenance'),
                                            (lambda m, d: m['frames'][0]['poseGate'].update(against=HELD[1].upper()), 'pose gate'),
                                            (lambda m, d: m['files'].update({'frames/' + HELD[0] + '.png': {'sha256': 'a' * 64, 'bytes': 1}}), 'file name'))):
            with self.subTest(where=where):
                sha = self.case.bundle('named-%d' % n, edit=edit)
                staging = self.case.stage(sha, self.case.research('bundles/named-%d' % n), name='named-%d' % n)
                self.refused('heldout-in-training', job.plan, self.case.runner(fx.synthetic_params(sha), staging))

    def test_held_back_bytes_injected_as_a_frame_or_mask_are_refused_on_this_path(self):
        for n, (frames, masks) in enumerate((((HELD_BYTES[0], b'synthetic frame two'), (b'hole mask one',)),
                                             ((b'synthetic frame one', b'synthetic frame two'), (HELD_BYTES[1],)))):
            with self.subTest(n=n):
                sha = self.case.bundle('bytes-%d' % n, frames=frames, masks=masks)
                staging = self.case.stage(sha, self.case.research('bundles/bytes-%d' % n), name='bytes-%d' % n)
                self.refused('heldout-in-training', job.plan, self.case.runner(fx.synthetic_params(sha), staging))

    def test_a_training_photograph_as_a_frame_is_refused_on_this_path(self):
        sha = self.case.bundle('train', frames=(TRAIN_BYTES[0], b'synthetic frame two'))
        staging = self.case.stage(sha, self.case.research('bundles/train'), name='train')
        self.refused('synthetic-leakage', job.plan, self.case.runner(fx.synthetic_params(sha), staging))


class Bind(Base):
    def bind(self, staging, params=None):
        runner = self.case.runner(params or fx.synthetic_params(self.sha), staging)
        return job.plan(runner)

    def test_the_staging_must_be_the_bundle_the_request_names(self):
        staging = self.case.stage(self.sha)
        other = rsv.Staging(staging.research, 'e' * 64, staging.directory, staging.files)
        self.refused('synthetic-bundle-unbound', self.bind, other)

    def test_only_exactly_the_accepted_files_under_their_roles(self):
        staging = self.case.stage(self.sha)
        extra = dict(staging.files); write(staging.directory / H(b'stray'), b'stray'); extra[H(b'stray')] = ('frames/stray.png', policy.ROLE_SYNTHETIC_FRAME, 5)
        self.refused('synthetic-bundle-unbound', self.bind, rsv.Staging(staging.research, self.sha, staging.directory, extra))
        missing = {k: v for k, v in staging.files.items() if v[1] != policy.ROLE_SYNTHETIC_MASK}
        self.refused('synthetic-bundle-unbound', self.bind, rsv.Staging(staging.research, self.sha, staging.directory, missing))
        swapped = {k: (v[0], policy.ROLE_SYNTHETIC_MASK if v[1] == policy.ROLE_SYNTHETIC_FRAME else v[1], v[2]) for k, v in staging.files.items()}
        self.refused('synthetic-bundle-unbound', self.bind, rsv.Staging(staging.research, self.sha, staging.directory, swapped))

    def test_staged_bytes_are_hashed_again_at_bind_and_after_the_run(self):
        staging = self.case.stage(self.sha)
        frame = next(sha for sha, v in staging.files.items() if v[1] == policy.ROLE_SYNTHETIC_FRAME)
        path = staging.path(frame); raw = path.read_bytes(); os.chmod(path, 0o600); path.write_bytes(raw[:-1] + b'!')
        self.refused('synthetic-bundle-unbound', staging.verify)
        self.refused('synthetic-bundle-unbound', self.bind, staging)

    def test_the_input_bound_holds_with_the_bundle(self):
        staging = self.case.stage(self.sha)
        with patch.object(policy, 'MAX_INPUTS', len(self.case.inputs) + 3):
            self.refused('synthetic-bundle-invalid', self.bind, staging)

    def test_bind_refuses_a_sparse_run(self):
        staging = self.case.stage(self.sha)
        sparse = fx.inputs(self.case.DOC, self.case.LOC)
        self.refused('synthetic-refused', staging.bind, params=fx.synthetic_params(self.sha), config=policy.registry()['configs'][fx.SYNTH_CONFIG],
                     inputs=sparse, localization={}, train=[])


class Analyze(Base):
    """reconstruction_job.analyze() of a staged run: the child's report must name the staged bundle, and every finding and
    the result carry the research label. The GPU child is replaced by a runner that writes its three records."""

    def runner(self, report_edit=None):
        staging = self.case.stage(self.sha)
        params = fx.synthetic_params(self.sha)
        out = private_dir(self.case.tmp / 'outputs')
        namespace = self.case.runner(params, staging)
        namespace.directory, namespace.output_roles = out, {}

        def json_report(name, value):
            path = out / name; path.write_bytes(protocol.canonical(value).encode()); return path

        def run(name, args, request, outputs=(), max_file_bytes=0, additional_inputs=()):
            namespace.granted = list(additional_inputs)
            ply = b'ply\nformat binary_little_endian 1.0\nend_header\n'
            (out / 'gaussians.ply').write_bytes(ply)
            report = {'schema': policy.REPORT_SCHEMA, 'parameters': params, 'configSha256': params['configSha256'], 'criteriaSha256': params['criteriaSha256'],
                      'termination': 'completed', 'ply': {'sha256': H(ply), 'byteLength': len(ply)}, 'heldOut': {'openedAfterStep': 30000},
                      'gaussians': 7, 'steps': 30000, 'init': {'kind': 'learned-dense', 'points': 2 * policy.dense_grid(640, 480, 5, 2)},
                      'methodId': params['recipeId'] + '+example-generator-synthetic',
                      'syntheticViews': {'manifestSha256': self.sha, 'generator': {'id': 'example-generator', 'kind': 'generative'}}}
            if report_edit:
                report_edit(report)
            (out / 'reconstruction-report.json').write_text(json.dumps(report))
            (out / 'evaluation.json').write_text(json.dumps({'labels': {'appearance': policy.LABELS['appearance']},
                                                             'registrationFailures': [{'displaySha256': fx.SHA('6')}]}))
        namespace.json_report, namespace.run = json_report, run
        return namespace

    def test_findings_and_result_carry_the_research_label(self):
        runner = self.runner()
        findings, limitations = job.analyze(runner)
        label = policy.SYNTHETIC_RUN_LABEL + ': a research artefact trained with synthetic views; never evidence.'
        self.assertEqual(limitations[-1], label)
        self.assertTrue(findings and all(label in f['limitations'] for f in findings))
        self.assertTrue(set(map(str, runner.synthetic_staging.directory.iterdir())) <= set(runner.granted), 'the child is granted the staged files')

    def test_a_report_that_does_not_name_the_staged_bundle_is_refused(self):
        for edit in (lambda r: r['syntheticViews'].update(manifestSha256='e' * 64), lambda r: r.pop('syntheticViews'),
                     lambda r: r.update(methodId=r['parameters']['recipeId']), lambda r: r.update(methodId='other+example-generator-synthetic')):
            with self.subTest(edit=edit):
                self.refused('synthetic-bundle-unbound', job.analyze, self.runner(edit))
                for path in (self.case.tmp / 'outputs').iterdir():
                    path.unlink()
                for path in (self.case.tmp / 'scratch' / 'attempt' / rsv.STAGING_DIR).iterdir():
                    path.unlink()
                (self.case.tmp / 'scratch' / 'attempt' / rsv.STAGING_DIR).rmdir()


class SeededPaired(Base):
    """The seeded and paired configurations (2026-12-12) on this path: the research action takes the synthetic v2
    configuration with its seed; the compute-matched control and the seeded baseline plan as ordinary photograph-only
    reconstructions; held-back photographs stay refused under each; the adopted report must record the requested seed and
    exactly the primary and extra steps the schedule declares."""

    def wrapped_v2(self, seed=4242):
        value = self.case.wrapped(self.sha)
        value['execute']['parameters'] = fx.paired_params(fx.SYNTH_V2, seed, self.sha)
        return value

    def test_the_research_action_takes_the_synthetic_v2_configuration_with_its_seed(self):
        execute, research = rsv.request(self.wrapped_v2(), self.case.service)
        self.assertEqual((execute['parameters']['configId'], execute['parameters']['seed'], research), (fx.SYNTH_V2, 4242, self.case.research()))
        missing = self.wrapped_v2(); missing['execute']['parameters'].pop('seed')
        self.refused('seed-required', rsv.request, missing, self.case.service)
        self.refused('seed-undeclared', rsv.request, self.wrapped_v2(43), self.case.service)
        v1 = self.case.wrapped(self.sha); v1['execute']['parameters']['seed'] = 42
        self.refused('seed-refused', rsv.request, v1, self.case.service)
        control = self.case.wrapped(self.sha); control['execute']['parameters'] = fx.paired_params(fx.CONTROL, 42)
        self.refused('invalid-request', rsv.request, control, self.case.service)

    def test_plan_binds_the_staged_bundle_under_synthetic_v2(self):
        params = fx.paired_params(fx.SYNTH_V2, 424242, self.sha)
        _, config, _, inputs, _, _ = job.plan(self.case.runner(params, self.case.stage(self.sha)))
        self.assertEqual(config['id'], fx.SYNTH_V2)
        self.assertEqual([r['role'] for r in inputs[len(self.case.inputs):]],
                         [policy.ROLE_SYNTHETIC_MANIFEST, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_MASK])
        self.refused('synthetic-staging-unavailable', job.plan, self.case.runner(params, None))

    def test_the_control_and_the_seeded_baseline_plan_as_photograph_only_reconstructions(self):
        for n, params in enumerate((fx.paired_params(fx.CONTROL, 4242), fx.paired_params(fx.G0_V2, 424242))):
            _, _, _, inputs, _, closure = job.plan(self.case.runner(params, None))
            self.assertEqual((inputs, [f['displaySha256'] for f in closure['heldout']]), (self.case.inputs, list(HELD)))
            self.refused('synthetic-refused', job.plan, self.case.runner(params, self.case.stage(self.sha, name='photo-%d' % n)))

    def test_held_back_photographs_stay_refused_under_every_new_configuration(self):
        # A localization that queried a training photograph (failed, so the request's held-back inputs are unchanged).
        leaked = json.dumps(fx.learned_localization(self.case.DOC, self.case.MAN, self.case.ARR, held=HELD, failed=(TRAIN[0],))).encode()
        rows, paths = copy.deepcopy(self.case.inputs), list(self.case.paths)
        index = next(i for i, r in enumerate(rows) if r['role'] == policy.ROLE_LOCALIZATION)
        rows[index].update(sha256=H(leaked), byteLength=len(leaked))
        paths[index] = str(write(self.case.tmp / 'leaked-localization', leaked))
        for n, (params, staged) in enumerate(((fx.paired_params(fx.G0_V2, 42), False), (fx.paired_params(fx.CONTROL, 4242), False),
                                              (fx.paired_params(fx.SYNTH_V2, 424242, self.sha), True))):
            with self.subTest(config=params['configId']):
                runner = types.SimpleNamespace(request={'parameters': params, 'inputs': copy.deepcopy(rows)}, input_paths=list(paths))
                if staged:
                    runner.synthetic_staging = self.case.stage(self.sha, name='leak-%d' % n)
                self.refused('heldout-in-training', job.plan, runner)
        # A synthetic v2 bundle that names a held-back photograph, or carries its bytes, is refused at bind.
        for n, (name, kwargs) in enumerate((('named', {'edit': lambda m, d: m.update(provenance={'comparedWith': HELD[0]})}),
                                            ('bytes', {'frames': (HELD_BYTES[0], b'synthetic frame two')}))):
            sha = self.case.bundle(name, **kwargs)
            staging = self.case.stage(sha, self.case.research('bundles/' + name), name='v2-' + name)
            self.refused('heldout-in-training', job.plan, self.case.runner(fx.paired_params(fx.SYNTH_V2, 42, sha), staging))

    def analyze(self, params, staged, edit=None):
        """reconstruction_job.analyze() with the child replaced by a writer of the report a completed run of `params` writes."""
        config = policy.registry()['configs'][params['configId']]
        out = private_dir(self.case.tmp / ('outputs-%s' % uuid.uuid4().hex[:8]))
        namespace = self.case.runner(params, self.case.stage(self.sha, name='an-' + out.name) if staged else None)
        namespace.directory, namespace.output_roles = out, {}

        def json_report(name, value):
            path = out / name; path.write_bytes(protocol.canonical(value).encode()); return path

        def run(name, args, request, outputs=(), max_file_bytes=0, additional_inputs=()):
            ply = b'ply\nformat binary_little_endian 1.0\nend_header\n'
            (out / 'gaussians.ply').write_bytes(ply)
            steps, primary = config['steps'], config['stepSchedule']['primarySteps']
            report = {'schema': policy.REPORT_SCHEMA, 'parameters': params, 'configSha256': params['configSha256'], 'criteriaSha256': params['criteriaSha256'],
                      'termination': 'completed', 'ply': {'sha256': H(ply), 'byteLength': len(ply)}, 'heldOut': {'openedAfterStep': steps},
                      'gaussians': 7, 'steps': steps, 'seed': params['seed'], 'init': {'kind': 'learned-dense', 'points': 2 * policy.dense_grid(640, 480, 5, 2)},
                      'stepSchedule': policy.schedule_record(config, steps, steps - primary)}
            if staged:
                report.update(methodId=params['recipeId'] + '+example-generator-synthetic',
                              syntheticViews={'manifestSha256': self.sha, 'generator': {'id': 'example-generator', 'kind': 'generative'}})
            if edit:
                edit(report)
            (out / 'reconstruction-report.json').write_text(json.dumps(report))
            (out / 'evaluation.json').write_text(json.dumps({'labels': {'appearance': policy.LABELS['appearance']},
                                                             'registrationFailures': [{'displaySha256': fx.SHA('6')}]}))
        namespace.json_report, namespace.run = json_report, run
        return job.analyze(namespace)

    def test_the_report_must_record_the_requested_seed_and_every_scheduled_step(self):
        for params, staged in ((fx.paired_params(fx.SYNTH_V2, 4242, self.sha), True), (fx.paired_params(fx.CONTROL, 424242), False)):
            with self.subTest(config=params['configId']):
                findings, _ = self.analyze(params, staged)
                self.assertEqual(next(f['value'] for f in findings if f['id'] == 'reconstruction-steps'), 60000)
                for edit in (lambda r: r.update(seed=42), lambda r: r.pop('seed'), lambda r: r.update(seed='4242'),
                             lambda r: r['stepSchedule'].update(primaryStepsDone=15000, extraStepsDone=45000), lambda r: r.pop('stepSchedule'),
                             lambda r: r['stepSchedule'].update(extraView='other')):
                    self.refused('reconstruction-refused', self.analyze, params, staged, edit)


class Inventory:
    reason = None
    implementation = 'd' * 64

    def __init__(self, *args):
        self.gpu = types.SimpleNamespace(tool={}, environment='f' * 64)

    def unchanged(self):
        pass

    def registry(self):
        return {'analyzers': [{**ANALYZER, 'available': True}]}


class Service(Base):
    """The service: dispatch records the research block with the wrapped execute; execute stages before analysis."""

    def service(self):
        started = []
        patches = (patch.object(server, 'Inventory', Inventory), patch.object(threading.Thread, 'start', lambda thread: started.append(thread)),
                   patch.object(job, 'admission_valid', lambda *a: True), patch.object(spatial_gpu_runtime, 'host_fingerprint', lambda: {'host': 'test'}))
        for p in patches:
            p.start(); self.addCleanup(p.stop)
        return server.Service(self.case.service, 'unused'), started

    def rows(self):
        return sorted(p.name for p in (self.case.service / 'service-state').glob('*.json'))

    def test_switched_off_nothing_is_recorded(self):
        service, started = self.service()
        (self.case.service / rsv.SWITCH_NAME).unlink()
        self.refused('research-synthetic-disabled', service.dispatch, self.case.wrapped(self.sha))
        self.assertEqual((self.rows(), started, service.active), ([], [], None))

    def test_the_research_block_is_recorded_with_the_wrapped_execute_and_is_immutable(self):
        service, started = self.service()
        value = self.case.wrapped(self.sha)
        attempt = value['execute']['attemptId']
        self.assertEqual(service.dispatch(value)['status'], 'launching')
        row = json.loads((self.case.service / 'service-state' / (attempt + '.json')).read_text())
        self.assertEqual((row['research'], row['request'], row['executeSha256']), (self.case.research(), value['execute'], protocol.digest(value['execute'])))
        self.assertEqual(len(started), 1)
        self.assertEqual(service.dispatch(copy.deepcopy(value))['attemptId'], attempt, 'an identical replay answers the same attempt')
        moved = copy.deepcopy(value); moved['research']['bundle'] = 'bundles/other'
        self.refused('attempt-conflict', service.dispatch, moved)
        self.refused('attempt-conflict', service.dispatch, value['execute'])
        self.assertEqual(len(started), 1)

    def test_a_plain_execute_carries_no_research_block(self):
        service, _ = self.service()
        execute = self.case.execute(self.sha); execute['parameters'] = fx.learned_params()
        service.dispatch(execute)
        row = json.loads((self.case.service / 'service-state' / (execute['attemptId'] + '.json')).read_text())
        self.assertNotIn('research', row)

    def store(self):
        for row in self.case.inputs:
            directory = private_dir(self.case.service / 'derived' / row['sha256'][:2])
            write(directory / row['sha256'], self.case.bytes[row['sha256']])

    def run_execute(self, value):
        service, started = self.service()
        self.store()
        service.dispatch(value)
        seen = {}

        def analyze(runner, _source):
            seen['staging'] = getattr(runner, 'synthetic_staging', None)
            seen['plan'] = job.plan(runner)
            return [], []
        with patch.object(server, 'analyze', analyze):
            started[0]._target(*started[0]._args)
        attempt = (value.get('execute') or value)['attemptId']
        return service.records[attempt], seen

    def test_execute_stages_the_bundle_into_the_attempt_scratch_before_analysis(self):
        value = self.case.wrapped(self.sha)
        row, seen = self.run_execute(value)
        self.assertIsNone(row['manifest']['execution']['error'], row['manifest']['execution']['error'])
        staged = self.case.service / 'scratch' / value['execute']['attemptId'] / rsv.STAGING_DIR
        self.assertEqual(seen['staging'].directory, staged)
        self.assertEqual(sorted(p.name for p in staged.iterdir()), sorted(seen['staging'].files))
        roles = [r['role'] for r in seen['plan'][3]]
        self.assertEqual(roles.count(policy.ROLE_SYNTHETIC_FRAME), 2)
        self.assertEqual(row['manifest']['inputs'], value['execute']['inputs'], 'the result names the case inputs only; the bundle is research material')

    def test_execute_refuses_when_the_switch_is_removed_after_dispatch(self):
        value = self.case.wrapped(self.sha)
        service, started = self.service()
        self.store()
        service.dispatch(value)
        (self.case.service / rsv.SWITCH_NAME).unlink()
        with patch.object(server, 'analyze', lambda runner, source: self.fail('analysis ran while switched off')):
            started[0]._target(*started[0]._args)
        row = service.records[value['execute']['attemptId']]
        self.assertEqual((row['status'], row['manifest']['execution']['error']['code']), ('failed', 'research-synthetic-disabled'))

    def test_staged_bytes_that_change_during_the_run_fail_the_attempt(self):
        value = self.case.wrapped(self.sha)
        service, started = self.service()
        self.store()
        service.dispatch(value)

        def analyze(runner, _source):
            job.plan(runner)
            staging = runner.synthetic_staging
            frame = next(sha for sha, v in staging.files.items() if v[1] == policy.ROLE_SYNTHETIC_FRAME)
            raw = staging.path(frame).read_bytes(); staging.path(frame).write_bytes(raw[:-1] + b'!')
            return [], []
        with patch.object(server, 'analyze', analyze):
            started[0]._target(*started[0]._args)
        row = service.records[value['execute']['attemptId']]
        self.assertEqual((row['status'], row['manifest']['execution']['error']['code']), ('failed', 'synthetic-bundle-unbound'))

    def test_a_standard_execute_stages_nothing(self):
        execute = self.case.execute(self.sha); execute['parameters'] = fx.learned_params()
        row, seen = self.run_execute(execute)
        self.assertIsNone(seen['staging'])
        self.assertFalse((self.case.service / 'scratch' / execute['attemptId'] / rsv.STAGING_DIR).exists())
        self.assertIsNone(row['manifest']['execution']['error'])


if __name__ == '__main__':
    unittest.main()
