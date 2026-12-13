"""Governed reconstruction policy, closure, guards and service wiring (system python3, stdlib only)."""
import copy
import json
import os
import pathlib
import sys
import tempfile
import types
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import protocol
import reconstruction_job as job
import reconstruction_policy as policy
import spatial_candidate_driver as driver
import spatial_candidate_scene as scene


def _load_cuda_workload():
    """The candidate module inserts its own directory on sys.path; restore it so no sibling is shadowed for other tests."""
    import importlib.util
    saved = list(sys.path)
    try:
        path = pathlib.Path(__file__).resolve().parents[1] / 'candidate' / 'cuda_workload.py'
        spec = importlib.util.spec_from_file_location('_reconstruction_test_cuda_workload', path)
        module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
        return module
    finally:
        sys.path[:] = saved


cuda_workload = _load_cuda_workload()

SHA = lambda c: c * 64


def registered_params(config_id='3dgs-tum-640x480-30k/v1'):
    reg = policy.registry()
    return {'recipeId': policy.RECIPE_GAUSSIAN, 'configId': config_id, 'configSha256': policy.entry_sha(reg['configs'][config_id]),
            'criteriaId': 'reconstruction-evaluation/v1', 'criteriaSha256': policy.entry_sha(reg['criteria']['reconstruction-evaluation/v1'])}


def geometry():
    frames = [{'id': 'a', 'displaySha256': SHA('1'), 'width': 640, 'height': 480}, {'id': 'b', 'displaySha256': SHA('2'), 'width': 640, 'height': 480},
              {'id': 'u', 'displaySha256': SHA('3'), 'width': 640, 'height': 480}]
    cams = [{'frameId': f, 'params': [500, 500, 320, 240], 'worldToCameraR': [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 'worldToCameraT': [0, 0, 0]} for f in 'ab']
    return {'schema': policy.GEOMETRY_SCHEMA, 'primaryModelIndex': 0, 'frames': frames,
            'models': [{'index': 0, 'primary': True, 'registeredCount': 2, 'cameras': cams, 'points': []}]}


def localization(model_sha, held=(SHA('4'), SHA('5')), failed=(SHA('6'),)):
    rows = [{'displaySha256': s, 'status': 'registered', 'reason': None, 'params': [500, 500, 320, 240],
             'worldToCameraR': [[1, 0, 0], [0, 1, 0], [0, 0, 1]], 'worldToCameraT': [0, 0, 1], 'width': 640, 'height': 480} for s in held]
    rows += [{'displaySha256': s, 'status': 'failed', 'reason': 'too few correspondences'} for s in failed]
    return {'schema': policy.LOCALIZATION_SCHEMA, 'method': policy.LOCALIZE_METHOD, 'model': {'sha256': model_sha, 'sha256After': model_sha},
            'modelMutated': False, 'frames': rows}


def inputs(model_sha, loc_sha, train=(SHA('1'), SHA('2')), held=(SHA('4'), SHA('5'))):
    rows = [(model_sha, policy.ROLE_GEOMETRY), (loc_sha, policy.ROLE_LOCALIZATION)]
    rows += [(s, policy.ROLE_TRAIN) for s in train] + [(s, policy.ROLE_HELDOUT) for s in held]
    return [{'evidenceId': '00000000-0000-4000-8000-%012d' % n, 'sha256': s, 'byteLength': 10, 'role': r, 'ordinal': n, 'storage': 'derived',
             'artifactId': '00000000-0000-4000-9000-%012d' % n} for n, (s, r) in enumerate(rows)]


class Registry(unittest.TestCase):
    def test_frozen_records_and_bounds(self):
        reg = policy.registry()
        tum = reg['configs']['3dgs-tum-640x480-30k/v1']
        self.assertEqual((tum['steps'], tum['seed'], tum['resolution']['width'], tum['resolution']['height']), (30000, 42, 640, 480))
        self.assertLessEqual(tum['densify']['hardMaxGaussians'] * policy.PLY_BYTES_PER_GAUSSIAN + 65536, policy.DERIVED_ARTIFACT_LIMIT)
        self.assertLess(tum['softTimeCapSeconds'], policy.GPU_RESOURCES['timeoutSeconds'])
        smoke = reg['configs']['3dgs-smoke-synthetic-200/v1']
        self.assertLessEqual((smoke['steps'], smoke['softTimeCapSeconds']), (200, 120))

    def test_identity_is_the_canonical_entry(self):
        reg = policy.registry()
        entry = reg['configs']['3dgs-tum-640x480-30k/v1']
        self.assertEqual(policy.entry_sha(entry), policy.sha_bytes(protocol.canonical(entry).encode()))
        changed = copy.deepcopy(entry); changed['steps'] = 29999
        self.assertNotEqual(policy.entry_sha(changed), policy.entry_sha(entry))


class Parameters(unittest.TestCase):
    def test_registered_parameters_pass(self):
        self.assertEqual(policy.parameters(registered_params()), registered_params())

    def test_undeclared_config_and_criteria_are_refused(self):
        for key, value, code in (('configSha256', SHA('e'), 'config-undeclared'), ('configId', 'mine/v1', 'config-undeclared'),
                                 ('criteriaSha256', SHA('e'), 'criteria-undeclared')):
            bad = {**registered_params(), key: value}
            with self.assertRaises(protocol.Refusal) as caught:
                policy.parameters(bad)
            self.assertEqual(caught.exception.code, code)

    def test_extra_or_missing_keys_refused(self):
        for bad in ({**registered_params(), 'steps': 1}, {k: v for k, v in registered_params().items() if k != 'criteriaId'}):
            with self.assertRaises(protocol.Refusal):
                policy.parameters(bad)

    def test_learned_geometry_recipe_is_a_typed_refusal(self):
        with self.assertRaises(protocol.Refusal) as caught:
            policy.parameters({**registered_params(), 'recipeId': policy.RECIPE_DA3})
        self.assertEqual(caught.exception.code, 'recipe-analyzer-mismatch')

    def test_protocol_resources_are_the_separate_reconstruction_tuple(self):
        r = protocol.resources('gaussian-reconstruction')
        self.assertEqual((r['ramBytes'], r['scratchBytes'], r['threads'], r['timeoutSeconds'], r['gpu']), (16 * 1024 ** 3, 1024 ** 3, 2, 10800, True))
        self.assertEqual(r['gpuProfile'], protocol.GPU_PROFILE)
        self.assertEqual(protocol.resources('gaussian-train')['timeoutSeconds'], 1800)
        self.assertEqual(protocol.resources('scene-geometry-localize'), policy.LOCALIZE_RESOURCES)

    def test_protocol_execute_request(self):
        model, loc = SHA('a'), SHA('b')
        value = {'version': 1, 'action': 'execute', 'attemptId': '11111111-1111-4111-8111-111111111111', 'leaseToken': 'x' * 20,
                 'specSha256': SHA('c'), 'analyzer': {'id': 'gaussian-reconstruction', 'version': '1', 'implementationSha256': SHA('d'), 'environmentSha256': SHA('f')},
                 'inputs': inputs(model, loc), 'parameters': registered_params(), 'resources': protocol.resources('gaussian-reconstruction')}
        self.assertIs(protocol.request(value), value)
        swapped = copy.deepcopy(value); swapped['inputs'][2]['role'], swapped['inputs'][4]['role'] = policy.ROLE_HELDOUT, policy.ROLE_TRAIN
        with self.assertRaises(protocol.Refusal):
            protocol.request(swapped)
        original = copy.deepcopy(value); original['inputs'][0]['storage'] = 'originals'
        with self.assertRaises(protocol.Refusal):
            protocol.request(original)
        widened = copy.deepcopy(value); widened['resources']['timeoutSeconds'] = 21600
        with self.assertRaises(protocol.Refusal):
            protocol.request(widened)
        admit = {'version': 1, 'action': 'admit-reconstruction', 'registrySha256': SHA('a')}
        self.assertIs(protocol.request(admit), admit)


class Closure(unittest.TestCase):
    def test_exact_closure(self):
        g = geometry(); model = SHA('a'); loc = localization(model)
        plan = policy.closure(g, model, loc, inputs(model, SHA('b')))
        self.assertEqual([f['id'] for f, _ in plan['train']], ['a', 'b'])
        self.assertEqual([f['displaySha256'] for f in plan['heldout']], [SHA('4'), SHA('5')])
        self.assertEqual([f['reason'] for f in plan['failed']], ['too few correspondences'])

    def test_heldout_that_the_mapper_saw_is_refused(self):
        g = geometry(); model = SHA('a')
        for held in ((SHA('3'), SHA('5')), (SHA('1'), SHA('5'))):  # unregistered mapper input; registered training frame
            with self.assertRaises(protocol.Refusal) as caught:
                policy.closure(g, model, localization(model, held=held), inputs(model, SHA('b'), held=held))
            self.assertEqual(caught.exception.code, 'heldout-in-training')
        with self.assertRaises(protocol.Refusal) as caught:  # a failed query that the mapper saw is refused too
            policy.closure(g, model, localization(model, failed=(SHA('3'),)), inputs(model, SHA('b')))
        self.assertEqual(caught.exception.code, 'heldout-in-training')
        # A disjoint localization record, but the request places a training photograph in the held-back role.
        with self.assertRaises(protocol.Refusal) as caught:
            policy.closure(g, model, localization(model), inputs(model, SHA('b'), held=(SHA('4'), SHA('5'), SHA('1'))))
        self.assertEqual(caught.exception.code, 'heldout-in-training')

    def test_training_and_heldout_sets_are_exact(self):
        g = geometry(); model = SHA('a'); loc = localization(model)
        for bad in (inputs(model, SHA('b'), train=(SHA('1'),)), inputs(model, SHA('b'), held=(SHA('4'),)),
                    inputs(SHA('9'), SHA('b'))):
            with self.assertRaises(protocol.Refusal):
                policy.closure(g, model, loc, bad)

    def test_localization_must_be_against_this_model_and_unmutated(self):
        g = geometry(); model = SHA('a')
        other = localization(SHA('c'))
        mutated = localization(model); mutated['modelMutated'] = True
        reasonless = localization(model); reasonless['frames'][-1]['reason'] = ''
        for loc in (other, mutated, reasonless):
            with self.assertRaises(protocol.Refusal):
                policy.closure(g, model, loc, inputs(model, SHA('b')))

    def test_localize_closure(self):
        g = geometry(); model = SHA('a')
        rows = [{'sha256': model, 'role': policy.LOCALIZE_ROLE_MODEL}, {'sha256': SHA('1'), 'role': policy.LOCALIZE_ROLE_MODEL_FRAME},
                {'sha256': SHA('2'), 'role': policy.LOCALIZE_ROLE_MODEL_FRAME}, {'sha256': SHA('4'), 'role': policy.LOCALIZE_ROLE_QUERY}]
        self.assertEqual(policy.localize_closure(g, model, rows)['queries'], [SHA('4')])
        rows[-1]['sha256'] = SHA('3')
        with self.assertRaises(protocol.Refusal) as caught:
            policy.localize_closure(g, model, rows)
        self.assertEqual(caught.exception.code, 'heldout-in-training')


LEARNED_CONFIG = '3dgs-tum-640x480-30k-da3init/v1'
IDENTITY = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]


def learned_params():
    reg = policy.registry()
    return {'recipeId': policy.RECIPE_GAUSSIAN_DA3INIT, 'configId': LEARNED_CONFIG, 'configSha256': policy.entry_sha(reg['configs'][LEARNED_CONFIG]),
            'criteriaId': 'reconstruction-evaluation-da3init/v1', 'criteriaSha256': policy.entry_sha(reg['criteria']['reconstruction-evaluation-da3init/v1'])}


def learned_run(keys=(SHA('1'), SHA('2'))):
    """The DA3-BASE provider's record and manifest shape (learned_geometry_gpu_child / da3_provider), two input views."""
    frames = [{'key': k, 'role': 'input', 'camera': {'model': 'PINHOLE', 'params': [500, 501, 319.5, 239.5], 'width': 640, 'height': 480},
               'worldToCameraR': IDENTITY, 'worldToCameraT': [n, 0, 0]} for n, k in enumerate(keys)]
    manifest = {'schema': policy.LEARNED_MANIFEST_SCHEMA, 'frameOrder': list(keys), 'rawOutputSha256': SHA('f'),
                'files': {'geometry/%s.npy' % k: {'sha256': SHA('9'), 'bytes': 3686528, 'shape': [480, 640, 3], 'dtype': '<f4'} for k in keys}}
    manifest_sha = policy.sha_bytes(protocol.canonical(manifest).encode())
    document = {'schema': policy.LEARNED_SCHEMA, 'sourceSchema': policy.LEARNED_SOURCE_SCHEMA, 'methodKind': 'learned-estimate',
                'processing': {'intrinsicsMapping': 'scaled to source pixels, principal point shifted by -0.5 (W/2 corner-origin -> integer pixel centres)'},
                'inputFrames': list(keys), 'models': [{'index': 0, 'status': 'kept', 'primary': True, 'frames': frames, 'points': None}],
                'sourceSha256': SHA('f'), 'artifacts': {'manifest': 'artifacts.json', 'sha256': manifest_sha}}
    return document, manifest, manifest_sha


def learned_localization(document_sha, manifest_sha, arrays_sha, **kw):
    record = localization(document_sha, **kw)
    record['method'] = policy.LOCALIZE_METHOD_DA3
    record['model'].update(manifestSha256=manifest_sha, arraysSha256=arrays_sha)
    return record


def learned_inputs(document_sha, manifest_sha, arrays_sha, loc_sha, train=(SHA('1'), SHA('2')), held=(SHA('4'), SHA('5'))):
    rows = [(document_sha, policy.ROLE_LEARNED), (manifest_sha, policy.ROLE_LEARNED_MANIFEST), (arrays_sha, policy.ROLE_LEARNED_ARRAYS), (loc_sha, policy.ROLE_LOCALIZATION)]
    rows += [(s, policy.ROLE_TRAIN) for s in train] + [(s, policy.ROLE_HELDOUT) for s in held]
    return [{'evidenceId': '00000000-0000-4000-8000-%012d' % n, 'sha256': s, 'byteLength': 10, 'role': r, 'ordinal': n, 'storage': 'derived',
             'artifactId': '00000000-0000-4000-9000-%012d' % n} for n, (s, r) in enumerate(rows)]


class Learned(unittest.TestCase):
    """gaussian-reconstruction-da3-init/v1 and scene-geometry-localize-da3/v1 (docs/FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md)."""
    DOC, MAN, ARR, LOC = SHA('a'), None, SHA('c'), SHA('b')

    def setUp(self):
        self.document, self.manifest, self.MAN = learned_run()

    def closure(self, record=None, rows=None):
        record = record or learned_localization(self.DOC, self.MAN, self.ARR)
        return policy.learned_closure(self.document, self.DOC, self.manifest, self.MAN, self.ARR, record, rows or learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC))

    def test_the_learned_configuration_is_the_baseline_but_for_its_initialization(self):
        reg = policy.registry()
        base, mine = reg['configs']['3dgs-tum-640x480-30k/v1'], reg['configs'][LEARNED_CONFIG]
        differ = {k for k in set(base) | set(mine) if base.get(k) != mine.get(k)}
        self.assertEqual(differ, {'id', 'recipeId', 'purpose', 'init'})
        self.assertEqual({k: mine['init'][k] for k in ('opacity', 'scale', 'knn')}, {k: base['init'][k] for k in ('opacity', 'scale', 'knn')})
        self.assertEqual((mine['init']['kind'], mine['init']['stride'], mine['init']['offset'], mine['init']['confidenceFilter']), ('learned-dense', 5, 2, 'none'))
        base_criteria, criteria = reg['criteria']['reconstruction-evaluation/v1'], reg['criteria']['reconstruction-evaluation-da3init/v1']
        self.assertEqual({k for k in base_criteria if base_criteria[k] != criteria[k]}, {'id', 'appearance', 'registration'})
        self.assertEqual({k: v for k, v in criteria['appearance'].items() if k != 'views'}, {k: v for k, v in base_criteria['appearance'].items() if k != 'views'})

    def test_the_dense_rule_samples_12288_points_per_640x480_view(self):
        self.assertEqual(policy.dense_grid(640, 480, 5, 2), 128 * 96)
        self.assertEqual((8 * policy.dense_grid(640, 480, 5, 2), 4 * policy.dense_grid(640, 480, 5, 2)), (98304, 49152))

    def test_a_registry_whose_learned_rule_or_pairing_changed_is_refused(self):
        raw = json.loads(policy.REGISTRY_PATH.read_bytes())
        for edit in (lambda r: r['configs'][LEARNED_CONFIG]['init'].update(confidenceFilter='top-half'),
                     lambda r: r['configs'][LEARNED_CONFIG]['init'].update(offset=5),
                     lambda r: r['configs'][LEARNED_CONFIG]['init'].update(kind='sparse-points'),
                     lambda r: r['configs']['3dgs-tum-640x480-30k/v1']['init'].update(kind='learned-dense')):
            changed = copy.deepcopy(raw); edit(changed)
            with tempfile.TemporaryDirectory() as d:
                path = pathlib.Path(d) / 'r.json'; path.write_text(json.dumps(changed))
                with self.assertRaises(protocol.Refusal):
                    policy.registry(path)

    def test_learned_parameters_pair_recipe_configuration_and_criteria(self):
        self.assertEqual(policy.parameters(learned_params()), learned_params())
        reg = policy.registry()
        with self.assertRaises(protocol.Refusal) as caught:  # the learned recipe with the baseline criteria
            policy.parameters({**learned_params(), 'criteriaId': 'reconstruction-evaluation/v1', 'criteriaSha256': policy.entry_sha(reg['criteria']['reconstruction-evaluation/v1'])})
        self.assertEqual(caught.exception.code, 'criteria-undeclared')
        with self.assertRaises(protocol.Refusal) as caught:  # the baseline recipe naming the learned configuration
            policy.parameters({**learned_params(), 'recipeId': policy.RECIPE_GAUSSIAN})
        self.assertEqual(caught.exception.code, 'config-undeclared')
        with self.assertRaises(protocol.Refusal) as caught:
            policy.parameters({**registered_params(), 'recipeId': policy.RECIPE_GAUSSIAN_DA3INIT})
        self.assertEqual(caught.exception.code, 'config-undeclared')

    def test_the_learned_localization_policy_is_the_incremental_default(self):
        import incremental_policy
        self.assertEqual(policy.DA3_LOCALIZE_POLICY, incremental_policy.DEFAULT_POLICY)
        self.assertEqual(policy.localize_parameters({'version': policy.LOCALIZE_METHOD_DA3}), {'version': policy.LOCALIZE_METHOD_DA3})

    def test_training_cameras_are_das_own_with_gsplat_pixel_centres(self):
        rows = policy.learned_training_frames(self.document)
        self.assertEqual([f['displaySha256'] for f, _ in rows], [SHA('1'), SHA('2')])
        self.assertEqual(rows[0][1]['params'], [500, 501, 320.0, 240.0])
        self.assertEqual((rows[1][1]['worldToCameraR'], rows[1][1]['worldToCameraT']), (IDENTITY, [1, 0, 0]))
        undeclared = copy.deepcopy(self.document); undeclared['processing']['intrinsicsMapping'] = 'scaled'
        with self.assertRaises(protocol.Refusal):
            policy.learned_training_frames(undeclared)

    def test_exact_learned_closure(self):
        plan = self.closure()
        self.assertEqual([f['id'] for f, _ in plan['train']], [SHA('1'), SHA('2')])
        self.assertEqual([f['displaySha256'] for f in plan['heldout']], [SHA('4'), SHA('5')])
        self.assertEqual([f['reason'] for f in plan['failed']], ['too few correspondences'])

    def test_a_held_back_photograph_the_da3_run_was_given_is_refused(self):
        for held in ((SHA('1'), SHA('5')), (SHA('4'), SHA('2'))):  # a registered query that was a DA3 input
            record = learned_localization(self.DOC, self.MAN, self.ARR, held=held)
            with self.assertRaises(protocol.Refusal) as caught:
                self.closure(record, learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC, held=held))
            self.assertEqual(caught.exception.code, 'heldout-in-training')
        with self.assertRaises(protocol.Refusal) as caught:  # a failed query that was a DA3 input
            self.closure(learned_localization(self.DOC, self.MAN, self.ARR, failed=(SHA('2'),)))
        self.assertEqual(caught.exception.code, 'heldout-in-training')
        with self.assertRaises(protocol.Refusal) as caught:  # a disjoint record, but the request holds back a DA3 input
            self.closure(rows=learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC, held=(SHA('4'), SHA('5'), SHA('1'))))
        self.assertEqual(caught.exception.code, 'heldout-in-training')
        with self.assertRaises(protocol.Refusal) as caught:  # localization: a query that was a DA3 input
            rows = [{'sha256': self.DOC, 'role': policy.LOCALIZE_ROLE_LEARNED}, {'sha256': self.MAN, 'role': policy.LOCALIZE_ROLE_LEARNED_MANIFEST},
                    {'sha256': self.ARR, 'role': policy.LOCALIZE_ROLE_LEARNED_ARRAYS}, {'sha256': SHA('1'), 'role': policy.LOCALIZE_ROLE_MODEL_FRAME},
                    {'sha256': SHA('2'), 'role': policy.LOCALIZE_ROLE_QUERY}]
            policy.learned_localize_closure(self.document, self.DOC, self.manifest, self.MAN, rows)
        self.assertEqual(caught.exception.code, 'heldout-in-training')

    def test_learned_localize_closure(self):
        rows = [{'sha256': self.DOC, 'role': policy.LOCALIZE_ROLE_LEARNED}, {'sha256': self.MAN, 'role': policy.LOCALIZE_ROLE_LEARNED_MANIFEST},
                {'sha256': self.ARR, 'role': policy.LOCALIZE_ROLE_LEARNED_ARRAYS}, {'sha256': SHA('1'), 'role': policy.LOCALIZE_ROLE_MODEL_FRAME},
                {'sha256': SHA('2'), 'role': policy.LOCALIZE_ROLE_MODEL_FRAME}, {'sha256': SHA('4'), 'role': policy.LOCALIZE_ROLE_QUERY}]
        plan = policy.learned_localize_closure(self.document, self.DOC, self.manifest, self.MAN, rows)
        self.assertEqual((plan['queries'], plan['arraysSha256']), ([SHA('4')], self.ARR))
        with self.assertRaises(protocol.Refusal):  # model photographs must be exactly the run's inputs, in its order
            policy.learned_localize_closure(self.document, self.DOC, self.manifest, self.MAN, [rows[0], rows[1], rows[2], rows[4], rows[3], rows[5]])

    def test_the_closure_binds_the_record_manifest_and_arrays(self):
        with self.assertRaises(protocol.Refusal):  # localization against other arrays
            self.closure(learned_localization(self.DOC, self.MAN, SHA('d')))
        with self.assertRaises(protocol.Refusal):  # an incremental-method record
            record = learned_localization(self.DOC, self.MAN, self.ARR); record['method'] = policy.LOCALIZE_METHOD
            self.closure(record)
        other = copy.deepcopy(self.manifest); other['frameOrder'].reverse()
        with self.assertRaises(protocol.Refusal):  # a manifest the record does not name
            policy.learned_closure(self.document, self.DOC, other, self.MAN, self.ARR, learned_localization(self.DOC, self.MAN, self.ARR),
                                   learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC))
        for bad in (learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC, train=(SHA('2'), SHA('1'))), learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC, held=(SHA('4'),)),
                    learned_inputs(self.DOC, self.MAN, SHA('e'), self.LOC)):
            with self.assertRaises(protocol.Refusal):
                self.closure(rows=bad)

    def test_roles_name_the_model_kind_and_the_method_must_agree(self):
        rows = learned_inputs(self.DOC, self.MAN, self.ARR, self.LOC)
        self.assertIs(policy.input_roles(policy.ACTION, rows), rows)
        policy.bind_variant(policy.RECIPE_GAUSSIAN_DA3INIT, rows)
        for method, value in ((policy.RECIPE_GAUSSIAN, rows), (policy.RECIPE_GAUSSIAN_DA3INIT, inputs(SHA('a'), SHA('b'))),
                              (policy.LOCALIZE_METHOD, [{'role': policy.LOCALIZE_ROLE_LEARNED}]), (policy.LOCALIZE_METHOD_DA3, [{'role': policy.LOCALIZE_ROLE_MODEL}])):
            with self.assertRaises(protocol.Refusal):
                policy.bind_variant(method, value)
        swapped = copy.deepcopy(rows); swapped[1]['role'], swapped[2]['role'] = swapped[2]['role'], swapped[1]['role']
        with self.assertRaises(protocol.Refusal):
            policy.input_roles(policy.ACTION, swapped)
        value = {'version': 1, 'action': 'execute', 'attemptId': '11111111-1111-4111-8111-111111111111', 'leaseToken': 'x' * 20,
                 'specSha256': SHA('c'), 'analyzer': {'id': 'gaussian-reconstruction', 'version': '1', 'implementationSha256': SHA('d'), 'environmentSha256': SHA('f')},
                 'inputs': rows, 'parameters': learned_params(), 'resources': protocol.resources('gaussian-reconstruction')}
        self.assertIs(protocol.request(value), value, 'the pinned protocol admits the learned variant unchanged')

    def test_labels_name_the_frozen_model_kind(self):
        self.assertEqual(policy.labels(policy.RECIPE_GAUSSIAN), policy.LABELS)
        self.assertEqual(policy.labels(policy.LOCALIZE_METHOD_DA3), policy.LABELS_DA3)
        self.assertEqual(policy.LABELS_DA3['appearance'], policy.LABELS['appearance'])
        self.assertIn('DA3-BASE', policy.LABELS_DA3['registration'])


SYNTH_CONFIG = '3dgs-tum-640x480-30k-da3init-synthetic/v1'
# entry_sha of every record that existed before the synthetic configuration, computed on the Spark from develop
# (01ebe0dd) on 2026-12-11. Adding a configuration must leave each of them byte-identical.
DEVELOP_ENTRY_SHA = {
    ('configs', '3dgs-tum-640x480-30k/v1'): '259da74220e179d0c0e04302f3f6f0c03a37dd72864d1d4fa2345330ed324e23',
    ('configs', '3dgs-smoke-synthetic-200/v1'): '12bb891514f6b5a4be1e760bfc22384506de67a2ce7b3550d96599a0f52e9653',
    ('configs', '3dgs-tum-640x480-30k-da3init/v1'): '8c245085063c704b8fcf618900f05b765444ff8750f9fdb7a6bd8cba0a4ec04a',
    ('criteria', 'reconstruction-evaluation/v1'): '0f7d9b0c0fcce13f8830e303efd308e46ca7a2b7674bc79845832768c2ffd691',
    ('criteria', 'reconstruction-evaluation-da3init/v1'): 'bed6145291fea380405da82b821830efd87d800f6c75103bef691b64c4b54f10',
}
# The seeded photograph-only baseline, the paired synthetic schedule and its compute-matched photograph-only control
# (2026-12-12, a private research comparison), computed on the Spark. New records: every record above is unchanged.
G0_V2, SYNTH_V2, CONTROL = '3dgs-tum-640x480-30k-da3init/v2', '3dgs-tum-640x480-30k-da3init-synthetic/v2', '3dgs-tum-640x480-30k-da3init-compute-matched/v1'
PAIRED_ENTRY_SHA = {
    G0_V2: '3de1950e3ba53f09e5f11a6dc58de5aa3639bf37f7e6f067bd8026bb43f0fa36',
    SYNTH_V2: 'bb0cfff98cfd4e989fe63387ecc2a278a1e54b783502b77242e29e56a16c7e75',
    CONTROL: 'e6b51395d3bf414f3f24c7c6bdbd6d66b0a9d11c3dc921a6b0ad86642dcff761',
}
ROT = [[0.9950041652780258, 0.0, 0.09983341664682815], [0.0, 1.0, 0.0], [-0.09983341664682815, 0.0, 0.9950041652780258]]  # 0.1 rad about y
# Generic generator declarations: the core names no generator; an adapter's own label lines arrive here as data.
GENERATIVE = {'id': 'example-generator', 'kind': 'generative', 'labels': {'generatorTerms': 'Example adapter label line, carried verbatim.'}}
REPROJECTION = {'id': 'warp', 'kind': 'reprojection', 'labels': {}}


def synthetic_params(bundle=SHA('7')):
    reg = policy.registry()
    return {**learned_params(), 'configId': SYNTH_CONFIG, 'configSha256': policy.entry_sha(reg['configs'][SYNTH_CONFIG]), 'syntheticBundleSha256': bundle}


def bundle_manifest(source, keys=(SHA('1'), SHA('2')), generator=GENERATIVE, count=3, masks=()):
    """masks: indices of frames that carry a mask (the reprojection control's hole mask, or a verification mask)."""
    frames = [{'path': 'frames/SYNTH_seg00_%04d.png' % (8 * (n + 1)), 'sha256': '%064x' % (0xd00 + n), 'bytes': 1000 + n,
               'camera': {'model': 'PINHOLE', 'width': 640, 'height': 480, 'params': [500.0, 501.0, 319.5, 239.5]},
               'worldToCameraR': ROT, 'worldToCameraT': [0.1 * n, 0.0, 0.0], 'cameraProvenance': 'designed',
               'poseGate': {'passed': True, 'rotationDeg': 0.4, 'centreFraction': 0.01}, 'fromKey': keys[0], 'toKey': keys[1]} for n in range(count)]
    for n in masks:
        frames[n]['mask'] = {'path': 'frames/MASK_seg00_%04d.png' % (8 * (n + 1)), 'sha256': '%064x' % (0xc00 + n), 'bytes': 200 + n}
    files = {f['path']: {'sha256': f['sha256'], 'bytes': f['bytes']} for f in frames}
    files.update({f['mask']['path']: {'sha256': f['mask']['sha256'], 'bytes': f['mask']['bytes']} for f in frames if 'mask' in f})
    files['segments/seg00/SYNTHETIC.json'] = {'sha256': '%064x' % 0xe00, 'bytes': 300}
    return {'schema': 'synthetic-view-bundle/v1', 'generator': copy.deepcopy(generator), 'weight': '0.3', 'densify': 'real-only',
            'label': {'schema': 'zb-synthetic-view/v1', 'synthetic': True, 'evidence': False, 'label': 'SYNTHETIC: not a photograph'},
            'width': 640, 'height': 480, 'source': dict(source), 'frames': frames, 'files': files}


def encoded(manifest):
    raw = json.dumps(manifest).encode()
    return raw, policy.sha_bytes(raw)


class Synthetic(unittest.TestCase):
    """The synthetic-view configuration: research only, never evidence, generator-independent."""
    DOC, ARR, LOC = SHA('a'), SHA('c'), SHA('b')

    def setUp(self):
        self.document, _, self.MAN = learned_run()
        self.config = policy.registry()['configs'][SYNTH_CONFIG]
        self.source = {'learnedDocumentSha256': self.DOC, 'learnedManifestSha256': self.MAN, 'learnedArraysSha256': self.ARR}
        localization = learned_localization(self.DOC, self.MAN, self.ARR)
        self.facts = policy.synthetic_closure_facts(self.DOC, self.MAN, self.ARR, self.LOC, policy.learned_training_frames(self.document), localization, (SHA('4'), SHA('5')))

    def validate(self, manifest, sha=None):
        raw, digest = encoded(manifest)
        return policy.validate_synthetic_bundle(raw, sha or digest, self.config, self.facts)

    def refused(self, manifest, code, sha=None):
        with self.assertRaises(protocol.Refusal) as caught:
            self.validate(manifest, sha)
        self.assertEqual(caught.exception.code, code, caught.exception)

    def edited(self, edit, **kw):
        m = bundle_manifest(self.source, **kw); edit(m); return m

    # --- registry ---
    def test_every_earlier_record_is_byte_identical_to_develop(self):
        reg = policy.registry()
        self.assertEqual({k: policy.entry_sha(reg[k[0]][k[1]]) for k in DEVELOP_ENTRY_SHA}, DEVELOP_ENTRY_SHA)
        # The seeded and paired configurations (2026-12-12) are new records; SeedsAndPairedSchedule pins them.
        self.assertEqual(set(reg['configs']), {k for kind, k in DEVELOP_ENTRY_SHA if kind == 'configs'} | {SYNTH_CONFIG} | set(PAIRED_ENTRY_SHA))
        self.assertEqual(set(reg['criteria']), {k for kind, k in DEVELOP_ENTRY_SHA if kind == 'criteria'})

    def test_the_synthetic_configuration_is_the_da3init_one_plus_its_block(self):
        reg = policy.registry()
        base, mine = reg['configs'][LEARNED_CONFIG], reg['configs'][SYNTH_CONFIG]
        self.assertEqual({k for k in set(base) | set(mine) if base.get(k) != mine.get(k)}, {'id', 'purpose', 'syntheticViews'})
        self.assertEqual(mine['syntheticViews'], {'bundleSchema': 'synthetic-view-bundle/v1', 'weight': '0.3', 'densify': 'real-only', 'maxFrames': 64,
                                                  'realStepShare': '0.5', 'mask': 'optional-per-frame'})
        self.assertEqual(policy.entry_sha(mine), '3041d9aaa887b393a4713f605d4eacbef1536e7a8210d8e85e57b0817f116965', 'the frozen synthetic record')
        self.assertIsNone(policy.synthetic_block(base))
        self.assertTrue(all(policy.synthetic_block(c) is None for k, c in reg['configs'].items() if k not in (SYNTH_CONFIG, SYNTH_V2)))

    def test_a_malformed_synthetic_block_is_refused(self):
        raw = json.loads(policy.REGISTRY_PATH.read_bytes())
        block = lambda r: r['configs'][SYNTH_CONFIG]['syntheticViews']
        edits = (lambda r: block(r).update(extra=1), lambda r: block(r).update(densify='all'), lambda r: block(r).update(weight='1.0'),
                 lambda r: block(r).update(weight='0'), lambda r: block(r).update(weight=0.3), lambda r: block(r).update(maxFrames=65),
                 lambda r: block(r).update(maxFrames='64'), lambda r: block(r).update(bundleSchema='synthetic-view-bundle/v2'),
                 lambda r: block(r).update(realStepShare='0.25'), lambda r: block(r).update(realStepShare=0.5), lambda r: block(r).pop('realStepShare'),
                 lambda r: block(r).update(mask='required'), lambda r: block(r).pop('mask'), lambda r: block(r).update(arms=['warp']),
                 lambda r: block(r).pop('maxFrames'), lambda r: r['configs'][SYNTH_CONFIG].update(heldOut='opened-any-time'),
                 lambda r: r['configs']['3dgs-tum-640x480-30k/v1'].update(syntheticViews=copy.deepcopy(block(r))))
        for n, edit in enumerate(edits):
            changed = copy.deepcopy(raw); edit(changed)
            with self.subTest(edit=n), tempfile.TemporaryDirectory() as d:
                path = pathlib.Path(d) / 'r.json'; path.write_text(json.dumps(changed))
                with self.assertRaises(protocol.Refusal):
                    policy.registry(path)

    # --- parameters ---
    def test_the_synthetic_configuration_takes_its_bundle_by_sha(self):
        self.assertEqual(policy.parameters(synthetic_params()), synthetic_params())
        for value in (registered_params(), learned_params(), registered_params('3dgs-smoke-synthetic-200/v1')):
            self.assertEqual(policy.parameters(value), value, 'the five-key shape is unchanged for photograph-only configurations')
        for bad in ('7' * 63, 'g' * 64, SHA('a').upper()):
            with self.assertRaises(protocol.Refusal) as caught:
                policy.parameters(synthetic_params(bad))
            self.assertEqual(caught.exception.code, 'invalid-request')
        rows = learned_inputs(SHA('a'), SHA('d'), SHA('c'), SHA('b'))
        value = {'version': 1, 'action': 'execute', 'attemptId': '11111111-1111-4111-8111-111111111111', 'leaseToken': 'x' * 20,
                 'specSha256': SHA('c'), 'analyzer': {'id': 'gaussian-reconstruction', 'version': '1', 'implementationSha256': SHA('d'), 'environmentSha256': SHA('f')},
                 'inputs': rows, 'parameters': synthetic_params(), 'resources': protocol.resources('gaussian-reconstruction')}
        self.assertIs(protocol.request(value), value, 'the pinned protocol delegates the parameter shape to the policy, unchanged')

    def test_photograph_only_configurations_refuse_a_bundle(self):
        for value in (learned_params(), {**learned_params(), 'configId': LEARNED_CONFIG}):
            with self.assertRaises(protocol.Refusal) as caught:
                policy.parameters({**value, 'syntheticBundleSha256': SHA('7')})
            self.assertEqual(caught.exception.code, 'synthetic-refused')

    def test_the_sparse_recipe_refuses_a_bundle_before_its_configuration(self):
        for value in (registered_params(), registered_params('3dgs-smoke-synthetic-200/v1'), {**registered_params(), 'configId': 'mine/v1'}):
            with self.assertRaises(protocol.Refusal) as caught:
                policy.parameters({**value, 'syntheticBundleSha256': SHA('7')})
            self.assertEqual(caught.exception.code, 'synthetic-refused')

    def test_the_synthetic_configuration_requires_its_bundle(self):
        value = synthetic_params(); value.pop('syntheticBundleSha256')
        with self.assertRaises(protocol.Refusal) as caught:
            policy.parameters(value)
        self.assertEqual(caught.exception.code, 'synthetic-bundle-required')
        with self.assertRaises(protocol.Refusal) as caught:  # the sparse recipe naming it is not its pairing
            policy.parameters({**value, 'recipeId': policy.RECIPE_GAUSSIAN, 'criteriaId': 'reconstruction-evaluation/v1',
                               'criteriaSha256': registered_params()['criteriaSha256']})
        self.assertEqual(caught.exception.code, 'config-undeclared')

    def test_the_service_refuses_to_stage_a_bundle(self):
        runner = types.SimpleNamespace(request={'parameters': synthetic_params(), 'inputs': learned_inputs(SHA('a'), SHA('d'), SHA('c'), SHA('b'))}, input_paths=[])
        with self.assertRaises(protocol.Refusal) as caught:
            job.plan(runner)
        self.assertEqual(caught.exception.code, 'synthetic-staging-unavailable')
        for role in (policy.ROLE_SYNTHETIC_MANIFEST, policy.ROLE_SYNTHETIC_FRAME, policy.ROLE_SYNTHETIC_MASK):  # nor does any closure admit a synthetic role
            rows = learned_inputs(SHA('a'), SHA('d'), SHA('c'), SHA('b'))
            rows.append({**rows[-1], 'sha256': SHA('7'), 'role': role, 'ordinal': len(rows)})
            with self.assertRaises(protocol.Refusal):
                policy.input_roles(policy.ACTION, rows)

    # --- the bundle ---
    def test_a_valid_bundle(self):
        bundle = self.validate(bundle_manifest(self.source))
        self.assertEqual((bundle['generator'], bundle['weight'], bundle['densify'], bundle['count'], bundle['masked']), (GENERATIVE, 0.3, 'real-only', 3, 0))
        frame, camera = bundle['frames'][0]
        self.assertEqual((frame['id'], frame['displaySha256'], frame['width'], frame['height'], frame['segment'], frame['index'], frame['mask']),
                         ('frames/SYNTH_seg00_0008.png', '%064x' % 0xd00, 640, 480, 0, 8, None))
        self.assertEqual(camera['params'], [500.0, 501.0, 320.0, 240.0], 'DA3 integer pixel centres shifted +0.5 as learned_training_frames does')
        warp = self.validate(bundle_manifest(self.source, generator=REPROJECTION, masks=(0, 2)))
        self.assertEqual((warp['generator']['id'], warp['generator']['kind'], warp['masked']), ('warp', 'reprojection', 2))
        self.assertEqual(warp['frames'][2][0]['mask'], {'path': 'frames/MASK_seg00_0024.png', 'sha256': '%064x' % 0xc02, 'bytes': 202})
        m = bundle_manifest(self.source); m['provenance'] = {'renderer': 'render_layout.py'}
        self.assertEqual(self.validate(m)['count'], 3)
        same = bundle_manifest(self.source, masks=(0, 1))  # one mask file shared by two frames is allowed
        same['frames'][1]['mask'].update(sha256=same['frames'][0]['mask']['sha256'], bytes=200)
        same['files']['frames/MASK_seg00_0016.png'] = {'sha256': same['frames'][0]['mask']['sha256'], 'bytes': 200}
        self.assertEqual(self.validate(same)['masked'], 2)

    def test_the_generator_is_declared_exactly(self):
        for generator in ({'id': 'Gen', 'kind': 'generative', 'labels': {}}, {'id': 'g', 'kind': 'generative', 'labels': {}},
                          {'id': '-gen', 'kind': 'generative', 'labels': {}}, {'id': 'g' * 49, 'kind': 'generative', 'labels': {}},
                          {'id': 'gen', 'kind': 'diffusion', 'labels': {}}, {'id': 'gen', 'kind': 'generative'},
                          {'id': 'gen', 'kind': 'generative', 'labels': {}, 'extra': 1}, {'id': 'gen', 'kind': 'generative', 'labels': []},
                          {'id': 'gen', 'kind': 'generative', 'labels': {'k%d' % n: 'v' for n in range(9)}},
                          {'id': 'gen', 'kind': 'generative', 'labels': {'note': 'x' * 401}}, {'id': 'gen', 'kind': 'generative', 'labels': {'note': ''}},
                          {'id': 'gen', 'kind': 'generative', 'labels': {'note': 3}}, {'id': 'gen', 'kind': 'generative', 'labels': {'9note': 'x'}},
                          {'id': 'gen', 'kind': 'generative', 'labels': {'synthetic': 'not synthetic'}},
                          {'id': 'gen', 'kind': 'generative', 'labels': {'qualification': 'QUALIFIED'}}, 'gen'):
            self.refused(bundle_manifest(self.source, generator=generator), 'synthetic-bundle-invalid')
        self.refused(self.edited(lambda m: m.pop('generator')), 'synthetic-bundle-invalid')
        for legacy in ({'arm': 'warp'}, {'methodSuffix': '+warp-synthetic'}):  # the removed arm fields are unknown keys now
            self.refused(self.edited(lambda m: m.update(legacy)), 'synthetic-bundle-invalid')
        exact = {'id': 'g' * 48, 'kind': 'reprojection', 'labels': {'k%d' % n: 'x' * 400 for n in range(8)}}
        self.assertEqual(self.validate(bundle_manifest(self.source, generator=exact))['generator'], exact)

    def test_masks_are_validated_as_frames_are(self):
        for edit in (lambda m: m['frames'][0]['mask'].update(path='frames/MASK_seg00_0016.png'), lambda m: m['frames'][0]['mask'].update(path='frames/mask.png'),
                     lambda m: m['files'].pop('frames/MASK_seg00_0008.png'), lambda m: m['files']['frames/MASK_seg00_0008.png'].update(bytes=1),
                     lambda m: m['frames'][0]['mask'].update(sha256='%064x' % 0xc09), lambda m: m['frames'][0]['mask'].update(extra=1),
                     lambda m: m['frames'][0]['mask'].pop('bytes'), lambda m: m['frames'][0].update(mask='frames/MASK_seg00_0008.png')):
            self.refused(self.edited(edit, masks=(0,)), 'synthetic-bundle-invalid')
        borrowed = bundle_manifest(self.source, masks=(0, 1))  # a listed mask, but another frame's: only the path binding refuses it
        borrowed['frames'][0]['mask'] = dict(borrowed['frames'][1]['mask'])
        self.refused(borrowed, 'synthetic-bundle-invalid')
        for held in (SHA('4'), SHA('6')):
            m = bundle_manifest(self.source, masks=(0,)); m['frames'][0]['mask']['sha256'] = held; m['files']['frames/MASK_seg00_0008.png']['sha256'] = held
            self.refused(m, 'heldout-in-training')
        for sha in (SHA('1'), self.DOC, self.LOC):
            m = bundle_manifest(self.source, masks=(0,)); m['frames'][0]['mask']['sha256'] = sha; m['files']['frames/MASK_seg00_0008.png']['sha256'] = sha
            self.refused(m, 'synthetic-leakage')

    def test_the_bundle_is_bound_by_its_manifest_sha_and_its_da3_run(self):
        raw, _ = encoded(bundle_manifest(self.source))
        self.refused(bundle_manifest(self.source), 'synthetic-bundle-unbound', sha=policy.sha_bytes(raw + b' '))
        for key in self.source:
            self.refused(self.edited(lambda m: m['source'].update({key: SHA('e')})), 'synthetic-bundle-unbound')
        with self.assertRaises(protocol.Refusal) as caught:
            policy.validate_synthetic_bundle(raw, policy.sha_bytes(raw), policy.registry()['configs'][LEARNED_CONFIG], self.facts)
        self.assertEqual(caught.exception.code, 'synthetic-refused')

    def test_the_bundle_must_be_labelled_synthetic_not_evidence(self):
        for edit in (lambda m: m['label'].update(synthetic=False), lambda m: m['label'].update(evidence=True), lambda m: m['label'].update(synthetic='true'),
                     lambda m: m['label'].update(schema='zb-synthetic-view/v2'), lambda m: m.update(label='synthetic')):
            self.refused(self.edited(edit), 'synthetic-bundle-invalid')

    def test_the_bundle_matches_the_configuration(self):
        for edit in (lambda m: m.update(weight='0.30'),
                     lambda m: m.update(weight='1.0'), lambda m: m.update(densify='all'), lambda m: m.update(width=1280, height=960),
                     lambda m: m.update(schema='synthetic-view-bundle/v2'), lambda m: m.update(extra=1), lambda m: m.pop('files')):
            self.refused(self.edited(edit), 'synthetic-bundle-invalid')

    def test_the_frame_count_is_bounded(self):
        self.refused(bundle_manifest(self.source, count=0), 'synthetic-bundle-invalid')
        keys = (SHA('1'), SHA('2'), SHA('3'))  # three DA3 views: two segments, room for more than maxFrames distinct frames
        document, _, man = learned_run(keys)
        facts = policy.synthetic_closure_facts(self.DOC, man, self.ARR, self.LOC, policy.learned_training_frames(document),
                                               learned_localization(self.DOC, man, self.ARR), (SHA('4'), SHA('5')))
        template = bundle_manifest(dict(self.source, learnedManifestSha256=man), keys=keys, count=1)
        for count, ok in ((64, True), (65, False)):
            m = copy.deepcopy(template)
            m['frames'] = [dict(template['frames'][0], path='frames/SYNTH_seg%02d_%04d.png' % (n // 63, 1 + n % 63), fromKey=keys[n // 63], toKey=keys[n // 63 + 1],
                                sha256='%064x' % (0xf00 + n)) for n in range(count)]
            m['files'] = {f['path']: {'sha256': f['sha256'], 'bytes': f['bytes']} for f in m['frames']}
            raw, digest = encoded(m)
            if ok:
                self.assertEqual(policy.validate_synthetic_bundle(raw, digest, self.config, facts)['count'], 64)
            else:
                with self.assertRaises(protocol.Refusal) as caught:
                    policy.validate_synthetic_bundle(raw, digest, self.config, facts)
                self.assertEqual(caught.exception.code, 'synthetic-bundle-invalid')

    def test_frames_lie_between_consecutive_training_views(self):
        for edit in (lambda m: m['frames'][0].update(fromKey=SHA('2'), toKey=SHA('1')), lambda m: m['frames'][0].update(toKey=SHA('9')),
                     lambda m: m['frames'][0].update(fromKey=SHA('9'))):
            self.refused(self.edited(edit), 'synthetic-bundle-invalid')
        renamed = self.edited(lambda m: m['frames'][0].update(path='frames/SYNTH_seg01_0008.png'))  # segment 1 does not start at SHA('1')
        renamed['files']['frames/SYNTH_seg01_0008.png'] = renamed['files'].pop('frames/SYNTH_seg00_0008.png')
        self.refused(renamed, 'synthetic-bundle-invalid')

    def test_pinned_endpoint_frames_are_refused(self):
        for index in (0, 64, 65):
            m = bundle_manifest(self.source, count=1)
            old = m['frames'][0]['path']; new = 'frames/SYNTH_seg00_%04d.png' % index
            m['frames'][0]['path'] = new; m['files'][new] = m['files'].pop(old)
            self.refused(m, 'synthetic-bundle-invalid')

    def test_frame_paths_and_files_are_relative_and_named(self):
        for path in ('frames/x.png', '../frames/SYNTH_seg00_0008.png', '/frames/SYNTH_seg00_0008.png', 'frames/SYNTH_seg0_0008.png', 'frames/SYNTH_seg00_0008.jpg'):
            m = bundle_manifest(self.source, count=1); old = m['frames'][0]['path']
            m['frames'][0]['path'] = path; m['files'][path] = m['files'].pop(old)
            self.refused(m, 'synthetic-bundle-invalid')
        for name in ('evaluation/SYNTHETIC.json', 'a/../b.json', 'recon-datasets/x.png', 'a//b'):
            self.refused(self.edited(lambda m: m['files'].update({name: {'sha256': '%064x' % 0xe01, 'bytes': 1}})), 'synthetic-bundle-invalid')

    def test_frames_are_listed_in_the_file_table(self):
        for edit in (lambda m: m['files'].pop('frames/SYNTH_seg00_0008.png'), lambda m: m['files']['frames/SYNTH_seg00_0008.png'].update(sha256='%064x' % 0xe02),
                     lambda m: m['files']['frames/SYNTH_seg00_0008.png'].update(bytes=1), lambda m: m['frames'][1].update(sha256=m['frames'][0]['sha256'])):
            self.refused(self.edited(edit), 'synthetic-bundle-invalid')

    def test_cameras_are_designed_proper_finite_pinhole(self):
        scaled = [[2 * v for v in row] for row in ROT]
        reflected = [ROT[0], ROT[1], [-v for v in ROT[2]]]
        for edit in (lambda m: m['frames'][0]['camera'].update(model='OPENCV'), lambda m: m['frames'][0]['camera'].update(width=1280),
                     lambda m: m['frames'][0]['camera'].update(params=[500, 500, 320]), lambda m: m['frames'][0]['camera'].update(params=[0, 500, 319.5, 239.5]),
                     lambda m: m['frames'][0]['camera'].update(params=[500, 500, 900, 239.5]), lambda m: m['frames'][0].update(worldToCameraR=scaled),
                     lambda m: m['frames'][0].update(worldToCameraR=reflected), lambda m: m['frames'][0].update(worldToCameraT=[0, 0]),
                     lambda m: m['frames'][0].update(cameraProvenance='estimated'), lambda m: m['frames'][0].update(extra=1)):
            self.refused(self.edited(edit), 'synthetic-bundle-invalid')
        raw, _ = encoded(bundle_manifest(self.source))
        nan = raw.replace(b'0.4', b'NaN', 1)
        with self.assertRaises(protocol.Refusal) as caught:
            policy.validate_synthetic_bundle(nan, policy.sha_bytes(nan), self.config, self.facts)
        self.assertEqual(caught.exception.code, 'synthetic-bundle-invalid')

    def test_frames_that_failed_the_pose_gate_are_refused(self):
        for edit in (lambda m: m['frames'][0]['poseGate'].update(passed=False), lambda m: m['frames'][0]['poseGate'].update(passed='true'),
                     lambda m: m['frames'][0].update(poseGate=True)):
            self.refused(self.edited(edit), 'synthetic-bundle-invalid')

    def test_a_held_back_photograph_anywhere_in_the_bundle_is_refused(self):
        for held in (SHA('4'), SHA('5'), SHA('6')):  # registered, registered, and the failed query
            for edit in (lambda m: m['frames'][0].update(sha256=held), lambda m: m['files'].update({'extra.png': {'sha256': held, 'bytes': 1}}),
                         lambda m: m.update(provenance={'note': 'compared with ' + held.upper()}), lambda m: m['frames'][0]['poseGate'].update(against=held),
                         lambda m: m['frames'][0].update(toKey=held)):
                self.refused(self.edited(edit), 'heldout-in-training')

    def test_a_training_photograph_listed_in_the_bundle_is_refused(self):
        for key in (SHA('1'), SHA('2')):
            self.refused(self.edited(lambda m: m['files'].update({'photo.png': {'sha256': key, 'bytes': 1}})), 'synthetic-leakage')
            m = bundle_manifest(self.source, count=1); m['frames'][0]['sha256'] = key; m['files']['frames/SYNTH_seg00_0008.png']['sha256'] = key
            self.refused(m, 'synthetic-leakage')

    def test_a_da3_run_input_listed_in_the_bundle_is_refused(self):
        for sha in (self.DOC, self.MAN, self.ARR, self.LOC):
            self.refused(self.edited(lambda m: m['files'].update({'run.json': {'sha256': sha, 'bytes': 1}})), 'synthetic-leakage')

    # --- the trainer's decisions ---
    @staticmethod
    def draws(config, steps, real_count, synthetic_count, seed=42):
        """Run next_view over `steps` steps with recording generators; returns (views, real-generator draws)."""
        import random
        real_rng, synthetic_rng, real_draws = random.Random(seed), random.Random(seed + 1), []
        def draw_real(n):
            real_draws.append(real_rng.randrange(n)); return real_draws[-1]
        views = [policy.next_view(config, step, real_count, synthetic_count, draw_real, lambda n: ('s', synthetic_rng.randrange(n)))
                 for step in range(1, steps + 1)]
        return views, real_draws

    def test_default_configurations_keep_the_exact_draw_sequence(self):
        import random
        reg = policy.registry()
        for key in (LEARNED_CONFIG, '3dgs-tum-640x480-30k/v1', '3dgs-smoke-synthetic-200/v1'):
            config = reg['configs'][key]
            existing = random.Random(42)
            expected = [('real', existing.randrange(8)) for _ in range(3000)]  # the trainer's existing draw, once per step
            # assertTrue, not assertEqual: a failing long-list diff takes minutes to render
            self.assertTrue(self.draws(config, 3000, 8, 0)[0] == expected, 'the default draw sequence changed for %s' % key)
            self.assertEqual({policy.step_view_kind(config, s) for s in range(1, config['steps'] + 1)}, {'real'})
            with self.assertRaises(protocol.Refusal) as caught:
                policy.next_view(config, 1, 8, 1, lambda n: 0, lambda n: 0)
            self.assertEqual(caught.exception.code, 'synthetic-refused')
            with self.assertRaises(protocol.Refusal):
                policy.synthetic_draw_seed(config)

    def test_real_and_synthetic_views_alternate_at_half_the_steps(self):
        kinds = [policy.step_view_kind(self.config, s) for s in range(1, self.config['steps'] + 1)]
        self.assertEqual((kinds[:4], kinds.count('real'), kinds.count('synthetic')), (['real', 'synthetic', 'real', 'synthetic'], 15000, 15000))
        views, real_draws = self.draws(self.config, 3000, 8, 49)
        default_views, _ = self.draws(policy.registry()['configs'][LEARNED_CONFIG], 1500, 8, 0)
        self.assertTrue(views[0::2] == default_views,'the real views are the default run\'s first draws, from the same generator')
        self.assertEqual(len(real_draws), 1500)
        self.assertTrue(all(kind == 'synthetic' and isinstance(index, tuple) and 0 <= index[1] < 49 for kind, index in views[1::2]))
        self.assertTrue(self.draws(self.config, 3000, 8, 21)[0][0::2] == views[0::2], 'every bundle size gets the same real allocation')
        self.assertEqual(policy.synthetic_draw_seed(self.config), [42, 1])
        with self.assertRaises(protocol.Refusal) as caught:
            policy.next_view(self.config, 1, 8, 0, lambda n: 0, lambda n: 0)
        self.assertEqual(caught.exception.code, 'synthetic-bundle-required')

    def test_a_masked_target_is_the_render_where_the_mask_is_zero(self):
        seen = []
        def detach(value):
            seen.append(value); return value
        self.assertEqual((policy.masked_target(0.25, 0.75, 1.0, detach), policy.masked_target(0.25, 0.75, 0.0, detach), policy.masked_target(0.25, 0.75, 0.5, detach)),
                         (0.75, 0.25, 0.5))
        self.assertEqual(seen, [0.25, 0.25, 0.25], 'the render enters the target only through detach')

    def test_synthetic_views_weigh_point_three(self):
        default = policy.registry()['configs'][LEARNED_CONFIG]
        self.assertEqual((policy.view_loss_weight(default, False), policy.view_loss_weight(self.config, False), policy.view_loss_weight(self.config, True)), (1.0, 1.0, 0.3))
        with self.assertRaises(protocol.Refusal):
            policy.view_loss_weight(default, True)

    def test_densification_statistics_take_photographs_only(self):
        default = policy.registry()['configs'][LEARNED_CONFIG]
        self.assertEqual((policy.densify_accumulates(default, False), policy.densify_accumulates(self.config, False), policy.densify_accumulates(self.config, True)),
                         (True, True, False))
        with self.assertRaises(protocol.Refusal):
            policy.densify_accumulates(default, True)

    def test_labels_and_method_id(self):
        self.assertEqual(policy.labels(policy.RECIPE_GAUSSIAN_DA3INIT), policy.LABELS_DA3, 'photograph-only labels are unchanged')
        core = 'SYNTHETIC VIEWS (machine-generated, never evidence); RESEARCH_RECONSTRUCTION'
        generative, warp = policy.labels(policy.RECIPE_GAUSSIAN_DA3INIT, GENERATIVE), policy.labels(policy.RECIPE_GAUSSIAN_DA3INIT, REPROJECTION)
        self.assertEqual(generative, dict(policy.LABELS_DA3, synthetic=core, generatorTerms='Example adapter label line, carried verbatim.'))
        self.assertEqual(warp, dict(policy.LABELS_DA3, synthetic=core))
        for recipe, generator in ((policy.RECIPE_GAUSSIAN, REPROJECTION), (policy.RECIPE_GAUSSIAN_DA3INIT, dict(GENERATIVE, labels={'model': 'QUALIFIED'})),
                                  (policy.RECIPE_GAUSSIAN_DA3INIT, dict(GENERATIVE, id='Bad'))):
            with self.assertRaises(protocol.Refusal):
                policy.labels(recipe, generator)
        params, default = synthetic_params(), policy.registry()['configs'][LEARNED_CONFIG]
        self.assertEqual(policy.method_id(params, self.config, GENERATIVE), 'gaussian-reconstruction-da3-init/v1+example-generator-synthetic')
        self.assertEqual(policy.method_id(params, self.config, REPROJECTION), 'gaussian-reconstruction-da3-init/v1+warp-synthetic')
        self.assertEqual(policy.method_id(learned_params(), default), 'gaussian-reconstruction-da3-init/v1')
        for config, generator in ((default, REPROJECTION), (self.config, None), (self.config, dict(REPROJECTION, id='w'))):
            with self.assertRaises(protocol.Refusal):
                policy.method_id(params, config, generator)


def paired_params(config_id, seed, bundle=None):
    """Parameters naming one of the seeded configurations (the seed omitted when None)."""
    value = {**learned_params(), 'configId': config_id, 'configSha256': policy.entry_sha(policy.registry()['configs'][config_id])}
    if seed is not None:
        value['seed'] = seed
    if bundle is not None:
        value['syntheticBundleSha256'] = bundle
    return value


class SeedsAndPairedSchedule(unittest.TestCase):
    """A seed the request names from a frozen set, and the paired schedule (2026-12-12): photographs get every update a
    photograph-only run of the same seed makes, at the same schedule clock, plus one extra step each, a synthetic view or,
    in the compute-matched control, another photograph."""
    SEEDS = (42, 4242, 424242)

    def setUp(self):
        reg = policy.registry()
        self.g0v1, self.g0, self.synth_v1, self.synth, self.control = (reg['configs'][k] for k in (LEARNED_CONFIG, G0_V2, SYNTH_CONFIG, SYNTH_V2, CONTROL))

    def refused(self, code, fn, *args):
        with self.assertRaises(protocol.Refusal) as caught:
            fn(*args)
        self.assertEqual(caught.exception.code, code, caught.exception)

    @staticmethod
    def plans(config, real_count=8, synthetic_count=0, seed=42):
        """step_plan over every step of `config` with recording generators: (plans, real draws, extra draws as (n, index))."""
        import random
        real_rng, extra_rng, real_draws, extra_draws = random.Random(seed), random.Random(seed + 1), [], []

        def draw_real(n):
            real_draws.append(real_rng.randrange(n)); return real_draws[-1]

        def draw_extra(n):
            extra_draws.append((n, extra_rng.randrange(n))); return extra_draws[-1][1]
        return [policy.step_plan(config, s, real_count, synthetic_count, draw_real, draw_extra) for s in range(1, config['steps'] + 1)], real_draws, extra_draws

    # --- the records ---
    def test_every_v1_record_is_byte_identical_and_the_new_records_are_frozen(self):
        reg = policy.registry()
        self.assertEqual({k: policy.entry_sha(reg[k[0]][k[1]]) for k in DEVELOP_ENTRY_SHA}, DEVELOP_ENTRY_SHA)
        self.assertEqual(policy.entry_sha(self.synth_v1), '3041d9aaa887b393a4713f605d4eacbef1536e7a8210d8e85e57b0817f116965')
        self.assertEqual({k: policy.entry_sha(reg['configs'][k]) for k in PAIRED_ENTRY_SHA}, PAIRED_ENTRY_SHA)
        for key, config in reg['configs'].items():
            if key not in PAIRED_ENTRY_SHA:
                self.assertEqual((policy.seed_rule(config), policy.step_schedule(config)), (('fixed', 42), None), 'every earlier record fixes seed 42, no schedule: %s' % key)

    def test_each_new_record_differs_from_its_parent_only_where_it_says(self):
        differ = lambda a, b: {k for k in set(a) | set(b) if a.get(k) != b.get(k)}
        self.assertEqual(differ(self.g0v1, self.g0), {'id', 'purpose', 'seed', 'seeds'})
        self.assertEqual((self.g0v1['seed'], self.g0['seeds']), (42, list(self.SEEDS)))
        self.assertEqual(differ(self.g0, self.synth), {'id', 'purpose', 'steps', 'stepSchedule', 'syntheticViews'})
        self.assertEqual(self.synth['syntheticViews'], self.synth_v1['syntheticViews'], 'the bundles that validated under v1 validate under v2')
        self.assertEqual(differ(self.synth, self.control), {'id', 'purpose', 'stepSchedule', 'syntheticViews'})
        self.assertEqual(differ(self.synth['stepSchedule'], self.control['stepSchedule']), {'extraView'})
        self.assertEqual((self.synth['steps'], self.control['steps'], self.synth['stepSchedule']['primarySteps'], self.g0['steps']), (60000, 60000, 30000, 30000))
        self.assertEqual((self.synth['stepSchedule']['extraWeight'], self.synth['stepSchedule']['extraDensify']), ('0.3', 'none'))

    def test_a_malformed_seed_or_schedule_is_refused(self):
        raw = json.loads(policy.REGISTRY_PATH.read_bytes())
        c = lambda r, k: r['configs'][k]
        s = lambda r, k=SYNTH_V2: r['configs'][k]['stepSchedule']
        edits = (lambda r: c(r, G0_V2).update(seed=42), lambda r: c(r, G0_V2).pop('seeds'), lambda r: c(r, G0_V2).update(seeds=[4242, 42]),
                 lambda r: c(r, G0_V2).update(seeds=[42, 42]), lambda r: c(r, G0_V2).update(seeds=[]), lambda r: c(r, G0_V2).update(seeds=list(range(9))),
                 lambda r: c(r, G0_V2).update(seeds=[True]), lambda r: c(r, G0_V2).update(seeds=[42.0]), lambda r: c(r, G0_V2).update(seeds=[-1]),
                 lambda r: c(r, G0_V2).update(seeds=[2 ** 32]), lambda r: c(r, G0_V2).update(seeds='42'), lambda r: c(r, LEARNED_CONFIG).update(seed='42'),
                 lambda r: c(r, LEARNED_CONFIG).update(seed=-1), lambda r: s(r).update(primarySteps=29999), lambda r: c(r, SYNTH_V2).update(steps=30000),
                 lambda r: s(r).update(primarySteps='30000'), lambda r: s(r).update(extraWeight='1.0'), lambda r: s(r).update(extraWeight='0'),
                 lambda r: s(r).update(extraWeight='0.5'), lambda r: s(r).update(extraWeight=0.3),
                 lambda r: s(r, CONTROL).update(extraWeight='1.0'), lambda r: s(r, CONTROL).update(extraWeight='0'),
                 lambda r: s(r, CONTROL).update(extraDensify='real-only'), lambda r: s(r, CONTROL).update(primarySteps=29999), lambda r: s(r).update(extraDensify='real-only'),
                 lambda r: s(r).update(extraView='synthetic'), lambda r: s(r).update(kind='alternate'), lambda r: s(r).update(extra=1),
                 lambda r: s(r).pop('extraDensify'), lambda r: c(r, SYNTH_V2).pop('syntheticViews'),
                 lambda r: c(r, CONTROL).update(syntheticViews=copy.deepcopy(c(r, SYNTH_V2)['syntheticViews'])),
                 lambda r: c(r, CONTROL)['densify'].update(stop=30001), lambda r: c(r, G0_V2).update(stepSchedule=copy.deepcopy(s(r, CONTROL))))
        for n, edit in enumerate(edits):
            changed = copy.deepcopy(raw); edit(changed)
            with self.subTest(edit=n), tempfile.TemporaryDirectory() as d:
                path = pathlib.Path(d) / 'r.json'; path.write_text(json.dumps(changed))
                with self.assertRaises(protocol.Refusal):
                    policy.registry(path)

    # --- the seed ---
    def test_a_seed_outside_the_declared_set_is_refused(self):
        for config_id, bundle in ((G0_V2, None), (SYNTH_V2, SHA('7')), (CONTROL, None)):
            for seed in self.SEEDS:
                value = paired_params(config_id, seed, bundle)
                self.assertEqual(policy.parameters(value), value)
            for seed, code in ((43, 'seed-undeclared'), (0, 'seed-undeclared'), (4242424, 'seed-undeclared'), (-42, 'seed-undeclared'),
                               ('42', 'invalid-request'), (True, 'invalid-request'), (42.0, 'invalid-request'), (None, 'invalid-request')):
                with self.subTest(config=config_id, seed=seed):
                    self.refused(code, policy.parameters, {**paired_params(config_id, 42, bundle), 'seed': seed})
            self.refused('seed-required', policy.parameters, paired_params(config_id, None, bundle))
        # A fixed-seed (v1) configuration refuses a seed, even its own: its request shape is unchanged.
        for value in (learned_params(), registered_params(), registered_params('3dgs-smoke-synthetic-200/v1'), synthetic_params()):
            self.refused('seed-refused', policy.parameters, {**value, 'seed': 42})
            self.assertEqual(policy.parameters(value), value)

    def test_the_seed_trains_and_is_bound_into_the_request(self):
        for seed in self.SEEDS:
            self.assertEqual(policy.run_seed(self.g0, paired_params(G0_V2, seed)), seed)
            self.assertEqual(policy.run_seed(self.control, paired_params(CONTROL, seed)), seed)
        self.assertEqual(policy.run_seed(self.g0v1, learned_params()), 42)
        self.assertEqual(policy.run_seed(self.synth_v1, synthetic_params()), 42)
        self.refused('seed-undeclared', policy.run_seed, self.g0, paired_params(G0_V2, 43))
        self.refused('seed-undeclared', policy.run_seed, self.g0, paired_params(G0_V2, None))
        self.refused('seed-refused', policy.run_seed, self.g0v1, {**learned_params(), 'seed': 42})
        self.assertEqual(len({protocol.canonical(paired_params(G0_V2, seed)) for seed in self.SEEDS}), 3, 'each seed is its own request identity')
        rows = learned_inputs(SHA('a'), SHA('d'), SHA('c'), SHA('b'))
        value = {'version': 1, 'action': 'execute', 'attemptId': '11111111-1111-4111-8111-111111111111', 'leaseToken': 'x' * 20,
                 'specSha256': SHA('c'), 'analyzer': {'id': 'gaussian-reconstruction', 'version': '1', 'implementationSha256': SHA('d'), 'environmentSha256': SHA('f')},
                 'inputs': rows, 'parameters': paired_params(CONTROL, 4242), 'resources': protocol.resources('gaussian-reconstruction')}
        self.assertIs(protocol.request(value), value, 'the pinned protocol admits a seeded request unchanged')
        value['parameters'] = paired_params(CONTROL, 43)
        self.refused('seed-undeclared', protocol.request, value)

    def test_the_second_generator_is_seeded_from_the_run_seed(self):
        self.assertEqual(policy.extra_draw_seed(self.synth_v1, policy.run_seed(self.synth_v1, synthetic_params())), policy.synthetic_draw_seed(self.synth_v1),
                         'a fixed-seed synthetic run draws exactly as before')
        self.assertEqual((policy.extra_draw_seed(self.synth, 4242), policy.extra_draw_seed(self.control, 424242)), ([4242, 1], [424242, 1]))
        self.refused('synthetic-refused', policy.extra_draw_seed, self.g0, 42)
        self.refused('synthetic-refused', policy.extra_draw_seed, self.g0v1, 42)

    # --- the schedule ---
    def test_without_a_schedule_the_plan_is_the_existing_behaviour(self):
        import random
        for config, synthetic_count in ((self.g0v1, 0), (self.g0, 0), (self.synth_v1, 49), (policy.registry()['configs']['3dgs-smoke-synthetic-200/v1'], 0)):
            ra, rb, a, b, expected = random.Random(42), random.Random(43), random.Random(42), random.Random(43), []
            for step in range(1, 3001):
                kind, index = policy.next_view(config, step, 8, synthetic_count, lambda n: ra.randrange(n), lambda n: rb.randrange(n))
                synthetic = kind == 'synthetic'
                expected.append({'view': kind, 'index': index, 'extra': synthetic, 'weight': 0.3 if synthetic else 1.0, 'clock': step, 'strategy': True, 'accumulate': not synthetic})
            got = [policy.step_plan(config, step, 8, synthetic_count, lambda n: a.randrange(n), lambda n: b.randrange(n)) for step in range(1, 3001)]
            self.assertTrue(got == expected, 'the per-step plan changed for %s' % config['id'])
            self.assertEqual((policy.schedule_horizon(config), policy.schedule_clock(config, 777)), (config['steps'], 777))
        for step in (0, 1, 15000, 30000):
            self.assertEqual(policy.means_lr(self.g0, 2.0, step), policy.means_lr(self.g0v1, 2.0, step))

    def test_synthetic_v2_gives_the_photographs_exactly_30000_updates(self):
        plans, real_draws, extra = self.plans(self.synth, synthetic_count=49)
        photos, synthetic = [p for p in plans if p['view'] == 'real'], [p for p in plans if p['view'] == 'synthetic']
        self.assertEqual((len(plans), len(photos), len(real_draws), len(synthetic)), (60000, 30000, 30000, 30000))
        self.assertTrue(all(not p['extra'] and p['weight'] == 1.0 and p['strategy'] and p['accumulate'] for p in photos))
        self.assertTrue(all(p['extra'] and p['weight'] == 0.3 and not p['strategy'] and not p['accumulate'] for p in synthetic))
        self.assertEqual(([p['view'] for p in plans[:4]], [p['clock'] for p in plans[:4]]), (['real', 'synthetic', 'real', 'synthetic'], [1, 1, 2, 2]))
        self.assertTrue([p['clock'] for p in plans if p['strategy']] == list(range(1, 30001)), 'the strategy runs at photograph counts 1..30000, once each')
        g0, _, _ = self.plans(self.g0)
        self.assertTrue([(p['index'], p['clock']) for p in photos] == [(p['index'], p['clock']) for p in g0],
                        'the k-th photograph update draws what the photograph-only run of the same seed draws at its step k')
        self.assertTrue(all(n == 49 for n, _ in extra) and len(extra) == 30000, 'synthetic views come from the second generator')
        d = self.synth['densify']
        self.assertEqual([p['clock'] for p in plans if p['strategy'] and p['clock'] % d['resetEvery'] == 0], list(range(3000, 30001, 3000)),
                         'the strategy sees each reset clock once, at photograph counts, as the photograph-only run does')
        for k in (1, 500, 15000, 30000):
            self.assertEqual(policy.means_lr(self.synth, 2.0, k), policy.means_lr(self.g0, 2.0, k))
        self.assertAlmostEqual(policy.means_lr(self.synth, 2.0, plans[-1]['clock']), 3.2e-6)
        self.assertEqual(policy.schedule_record(self.synth, 60000, len(synthetic)),
                         dict(self.synth['stepSchedule'], primaryStepsDone=30000, extraStepsDone=30000))
        self.refused('synthetic-bundle-required', policy.step_plan, self.synth, 1, 8, 0, lambda n: 0, lambda n: 0)
        for step in (0, 60001):
            self.refused('reconstruction-refused', policy.step_plan, self.synth, step, 8, 49, lambda n: 0, lambda n: 0)

    def test_the_control_matches_the_total_steps_and_schedule_with_photographs_only(self):
        synth, _, _ = self.plans(self.synth, synthetic_count=49)
        control, real_draws, extra = self.plans(self.control)
        self.assertEqual(self.control['steps'], self.synth['steps'])
        shape = lambda plans: [(p['extra'], p['weight'], p['clock'], p['strategy'], p['accumulate']) for p in plans]
        self.assertTrue(shape(control) == shape(synth), 'the same total steps and the same schedule shape, step for step')
        self.assertTrue(all(p['view'] == 'real' for p in control), 'every step is a training photograph')
        self.assertTrue([p['index'] for p in control[0::2]] == [p['index'] for p in synth[0::2]], 'the same primary photograph draws')
        self.assertTrue(len(extra) == 30000 and all(n == 8 for n, _ in extra), 'extra steps draw training photographs from the second generator')
        self.refused('synthetic-refused', policy.step_plan, self.control, 1, 8, 1, lambda n: 0, lambda n: 0)
        self.refused('synthetic-refused', policy.parameters, paired_params(CONTROL, 42, SHA('7')))
        self.refused('synthetic-refused', policy.parameters, paired_params(G0_V2, 42, SHA('7')))


class ToyTensor(list):
    def new_zeros(self, n):
        return ToyTensor([0.0] * n)


class ToyStrategy:
    """The shape of gsplat 1.6.0 DefaultStrategy that the real-only wrapper relies on: step_post_backward calls
    _update_state (the only writer of grad2d/count/radii), then refines on its schedule from those statistics."""
    refine_scale2d_stop_iter = 0
    refine_every = 2

    def __init__(self):
        self.refined = []

    def _update_state(self, params, state, info, packed=False):
        n = len(list(params.values())[0])
        for key in ('grad2d', 'count') + (('radii',) if self.refine_scale2d_stop_iter > 0 else ()):
            if state.get(key) is None:
                state[key] = ToyTensor([0.0] * n)
        for gaussian, grad in info['grads']:
            state['grad2d'][gaussian] += grad; state['count'][gaussian] += 1

    def step_post_backward(self, params, optimizers, state, step, info, packed=False):
        self._update_state(params, state, info, packed=packed)
        if step % self.refine_every == 0:
            self.refined.append((step, list(state['grad2d']), list(state['count'])))
            state['grad2d'] = ToyTensor([0.0] * len(state['grad2d'])); state['count'] = ToyTensor([0.0] * len(state['count']))


class RealOnlyDensification(unittest.TestCase):
    """reconstruction_gpu_child.real_only_strategy, on a toy strategy with gsplat's accumulate-then-refine order."""
    PARAMS = {'means': ToyTensor([0.0] * 3)}
    STEPS = [(1, [(0, 1.0), (1, 2.0)], False), (2, [(1, 4.0), (2, 8.0)], True), (3, [(0, 16.0)], True), (4, [(2, 32.0)], False)]

    def run_toy(self, strategy, synthetic_marks):
        state = {'grad2d': None, 'count': None}
        for step, grads, synthetic in self.STEPS:
            if synthetic_marks:
                strategy.accumulate = not synthetic
            strategy.step_post_backward(self.PARAMS, {}, state, step, {'grads': grads})
        return strategy.refined

    def test_the_default_path_trains_with_the_unmodified_strategy(self):
        import reconstruction_gpu_child as child
        self.assertIs(child.strategy_class(ToyStrategy, None), ToyStrategy)
        self.assertIsNot(child.strategy_class(ToyStrategy, {'generator': REPROJECTION}), ToyStrategy)
        # With every view a photograph the wrapper's decisions equal the unmodified strategy's.
        self.assertEqual(self.run_toy(child.real_only_strategy(ToyStrategy)(), False), self.run_toy(ToyStrategy(), False))

    def test_real_only_strategy_adds_nothing_for_a_synthetic_view(self):
        import reconstruction_gpu_child as child
        refined = self.run_toy(child.real_only_strategy(ToyStrategy)(), True)
        self.assertEqual(refined, [(2, [1.0, 2.0, 0.0], [1.0, 1.0, 0.0]), (4, [0.0, 0.0, 32.0], [0.0, 0.0, 1.0])],
                         'only steps 1 and 4 (photographs) reached the statistics; refinement still ran at steps 2 and 4')
        everything = self.run_toy(ToyStrategy(), False)
        self.assertNotEqual(refined, everything)

    def test_statistics_exist_as_zeros_when_only_synthetic_views_came_first(self):
        import reconstruction_gpu_child as child
        for scale2d in (0, 100):
            strategy = child.real_only_strategy(ToyStrategy)(); strategy.refine_scale2d_stop_iter = scale2d; strategy.accumulate = False
            state = {'grad2d': None, 'count': None, **({'radii': None} if scale2d else {})}
            strategy.step_post_backward(self.PARAMS, {}, state, 2, {'grads': [(0, 5.0)]})
            self.assertEqual(strategy.refined, [(2, [0.0, 0.0, 0.0], [0.0, 0.0, 0.0])])
            if scale2d:
                self.assertEqual(state['radii'], [0.0, 0.0, 0.0])


class PairedStrategySteps(unittest.TestCase):
    """reconstruction_gpu_child.strategy_step over every step of a configuration, driving the toy strategy (refinement
    every 100 calls) as the trainer drives gsplat's: under a paired schedule the strategy is called on exactly the
    photograph steps a photograph-only run of the same seed makes, at the same clock, and an extra step reaches neither
    the statistics nor the refinement clock. Gaussian 2 receives gradient only on extra or synthetic steps."""
    PARAMS = {'means': ToyTensor([0.0] * 3)}

    def run_toy(self, config_id, synthetic_count, bundled):
        import random
        import reconstruction_gpu_child as child
        config = policy.registry()['configs'][config_id]
        strategy = child.strategy_class(ToyStrategy, {'generator': REPROJECTION} if bundled else None)()
        strategy.refine_every = 100
        a, b, state, calls = random.Random(7), random.Random(8), {'grad2d': None, 'count': None}, 0
        for step in range(1, config['steps'] + 1):
            plan = policy.step_plan(config, step, 8, synthetic_count, lambda n: a.randrange(n), lambda n: b.randrange(n))
            at = child.strategy_step(strategy, plan, bundled)
            if at is not None:
                calls += 1
                grads = [(2, 1000.0)] if plan['extra'] else [(plan['index'] % 2, 1.0 + plan['index'])]
                strategy.step_post_backward(self.PARAMS, {}, state, at, {'grads': grads})
        return calls, strategy.refined

    def test_the_strategy_sees_only_photograph_steps_at_photograph_counts(self):
        baseline = self.run_toy(G0_V2, 0, False)
        self.assertEqual((baseline[0], len(baseline[1])), (30000, 300))
        self.assertTrue(all(counts[2] == 0 for _, _, counts in baseline[1]))
        for config_id, synthetic_count, bundled in ((SYNTH_V2, 49, True), (CONTROL, 0, False)):
            with self.subTest(config=config_id):
                self.assertTrue(self.run_toy(config_id, synthetic_count, bundled) == baseline,
                                'the strategy calls, their clocks and the statistics equal the photograph-only run')

    def test_without_a_schedule_every_step_calls_the_strategy_and_synthetic_views_add_nothing(self):
        import reconstruction_gpu_child as child
        calls, refined = self.run_toy(SYNTH_CONFIG, 49, True)
        self.assertEqual((calls, len(refined)), (30000, 300))
        self.assertTrue(all(counts[2] == 0 for _, _, counts in refined), 'a synthetic view reached the densification statistics')
        self.assertIsNone(child.strategy_step(None, {'strategy': True, 'clock': 1}, False), 'a frozen run calls no strategy')


class Guards(unittest.TestCase):
    def setUp(self):
        self.config = policy.registry()['configs']['3dgs-tum-640x480-30k/v1']

    def test_step_guard_terminations(self):
        c = self.config; hard = c['densify']['hardMaxGaussians']
        self.assertIsNone(policy.step_guard(c, elapsed=10, loss_finite=True, gaussians=hard))
        self.assertEqual(policy.step_guard(c, elapsed=10, loss_finite=False, gaussians=1), 'non-finite')
        self.assertEqual(policy.step_guard(c, elapsed=c['softTimeCapSeconds'] + 1, loss_finite=True, gaussians=1), 'time-cap')
        self.assertEqual(policy.step_guard(c, elapsed=10, loss_finite=True, gaussians=hard + 1), 'gaussian-count-bound')
        self.assertEqual(policy.step_guard(c, elapsed=c['softTimeCapSeconds'] + 1, loss_finite=False, gaussians=hard + 1), 'non-finite')

    def test_freeze_and_progress_cadence(self):
        c = self.config
        self.assertFalse(policy.freeze_due(c, c['densify']['freezeAtGaussians'] - 1))
        self.assertTrue(policy.freeze_due(c, c['densify']['freezeAtGaussians']))
        self.assertEqual([s for s in range(1, 30001) if policy.progress_due(c, s)][:3], [1, 100, 200])
        self.assertEqual(sum(policy.progress_due(c, s) for s in range(1, 30001)), 301)

    def test_means_learning_rate_schedule(self):
        c = self.config
        self.assertAlmostEqual(policy.means_lr(c, 2.0, 0), 3.2e-4)
        self.assertAlmostEqual(policy.means_lr(c, 2.0, 30000), 3.2e-6)


class CandidateBounds(unittest.TestCase):
    def test_only_reconstruction_gets_larger_bounds(self):
        self.assertEqual(driver.leaf_limit(None), 16 * 1024 ** 2)
        self.assertEqual(driver.leaf_limit({'action': 'gaussian-train'}), 16 * 1024 ** 2)
        self.assertEqual(driver.leaf_limit({'action': 'gaussian-reconstruction'}), 64 * 1024 ** 2)
        self.assertEqual(driver.journal_limit(1800), 4 * 1024 ** 2)
        self.assertGreaterEqual(driver.journal_limit(10800), (int(10800 / .25) + 16) * 512)
        self.assertEqual(cuda_workload.scene_limits('gaussian-reconstruction', 10800, 512 * 1024 ** 2)['fileBytes'], 512 * 1024 ** 2)
        for action, cpu, size in (('gaussian-train', 1800, 512 * 1024 ** 2), ('gaussian-reconstruction', 10801, 1), ('gaussian-reconstruction', 1, 512 * 1024 ** 2 + 1)):
            with self.assertRaises(Exception):
                cuda_workload.scene_limits(action, cpu, size)

    def test_ptxjit_grant_is_one_exact_read_only_driver_file(self):
        with tempfile.TemporaryDirectory() as d:
            lib = pathlib.Path(d) / 'libnvidia-ptxjitcompiler.so.580.1'
            lib.write_bytes(b'x')
            link = pathlib.Path(d) / 'libnvidia-ptxjitcompiler.so.1'
            link.symlink_to(lib.name)
            spec = {'readFiles': [str(lib)], 'writeFiles': [d + '/out'], 'devices': [{'path': '/dev/nvidia0'}]}
            grant = {'path': str(lib), 'landlockAccess': 'READ_FILE', 'soname': 'libnvidia-ptxjitcompiler.so.1'}
            cuda_workload.reconstruction_ptxjit(grant, spec, frozenset((d,)))
            bad = [
                (dict(grant), spec, frozenset()),                                    # parent outside the driver directories
                ({**grant, 'landlockAccess': 'READ_DIR'}, spec, frozenset((d,))),     # wider access
                ({**grant, 'soname': 'libcuda.so.1'}, spec, frozenset((d,))),
                ({**grant, 'path': str(link)}, {**spec, 'readFiles': [str(link)]}, frozenset((d,))),  # a symlink
                (dict(grant), {**spec, 'readFiles': []}, frozenset((d,))),            # not granted
                (dict(grant), {**spec, 'writeFiles': [str(lib)]}, frozenset((d,))),   # writable
                (dict(grant), {**spec, 'devices': [{'path': str(lib)}]}, frozenset((d,))),
                ({**grant, 'extra': 1}, spec, frozenset((d,))),
            ]
            for value, s, parents in bad:
                with self.assertRaises(Exception):
                    cuda_workload.reconstruction_ptxjit(value, s, parents)
            with self.assertRaises(Exception):
                cuda_workload.reconstruction_ptxjit(grant, spec)             # the production parents only

    def test_progress_rows_are_valid_only_for_reconstruction(self):
        with tempfile.TemporaryDirectory() as d:
            path = pathlib.Path(d) / 'telemetry.jsonl'
            rows = [{'kind': 'started'}, {'kind': 'progress', 'step': 1}, {'kind': 'completed', 'finiteOutputs': True, 'outputs': []}]
            for action, ok in (('gaussian-reconstruction', True), ('spatial-render', False)):
                body = ''.join(json.dumps({'schema': 'forensic-spatial-observation/v1', 'action': action, 'requestSha256': SHA('a'),
                                           'elapsedSeconds': n, **r}) + '\n' for n, r in enumerate(rows))
                path.write_text(body); os.chmod(path, 0o600)
                record = scene.file_record(path, 1 << 20)
                proof = {'outputs': [], 'telemetry': {'basename': 'telemetry.jsonl', 'records': 3, 'iterations': 0, 'checkpoints': 0, 'complete': True}}
                workload = {'action': action, 'request': {'sha256': SHA('a')}, 'telemetry': {'basename': 'telemetry.jsonl'}}
                if ok:
                    scene.validate_observations(proof, workload, record, 1 << 20)
                else:
                    with self.assertRaises(protocol.Refusal):
                        scene.validate_observations(proof, workload, record, 1 << 20)


class Progress(unittest.TestCase):
    def test_latest_progress_row_from_the_tail(self):
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / job.TELEMETRY
            self.assertIsNone(job.progress(d))
            rows = [{'kind': 'progress', 'action': policy.ACTION, 'step': s, 'steps': 30000, 'loss': 0.1, 'gaussians': 10, 'elapsedSeconds': s}
                    for s in (100, 200)] + [{'kind': 'progress', 'action': 'spatial-render', 'step': 999}]
            p.write_text(''.join(json.dumps(r) + '\n' for r in rows) + '{"partial')
            self.assertEqual(job.progress(d)['step'], 200)


class Admission(unittest.TestCase):
    def gpu(self):
        return types.SimpleNamespace(reason=None, environment=SHA('e'), tool={'probePurpose': 'gsplat-bootstrap/v1', 'candidateRuntime': {'x': 1}},
                                     unchanged=lambda: None)

    def test_admission_binds_implementation_host_environment_and_sources(self):
        gpu = self.gpu(); host = {'kernel': 'k'}
        gpu.reconstruction_admission = job.admission_document(gpu, SHA('a'), host)
        self.assertTrue(job.admission_valid(gpu, SHA('a'), host))
        self.assertFalse(job.admission_valid(gpu, SHA('b'), host))
        self.assertFalse(job.admission_valid(gpu, SHA('a'), {'kernel': 'other'}))
        gpu.environment = SHA('f')
        self.assertFalse(job.admission_valid(gpu, SHA('a'), host))

    def test_operator_admission_request_names_only_the_installed_registry(self):
        gpu = self.gpu()
        request = job.admission_request()
        self.assertEqual(set(request), {'version', 'action', 'registrySha256'})
        self.assertEqual(request['action'], 'admit-reconstruction')
        self.assertEqual(request['registrySha256'], job.admission_document(gpu, SHA('a'), {'kernel': 'k'})['registrySha256'])
        self.assertIs(protocol.request(request), request)

    def test_admission_refused_without_the_candidate_gsplat_capsule(self):
        gpu = self.gpu(); gpu.tool = {'probePurpose': 'cuda-bootstrap/v1', 'candidateRuntime': {'x': 1}}
        with self.assertRaises(protocol.Refusal):
            job.admission_document(gpu, SHA('a'), {})
        gpu = self.gpu(); gpu.reconstruction_admission = None
        self.assertFalse(job.admission_valid(gpu, SHA('a'), {}))

    def test_admission_names_both_training_recipes_and_an_older_admission_is_stale(self):
        gpu = self.gpu(); host = {}
        gpu.reconstruction_admission = job.admission_document(gpu, SHA('a'), host)
        self.assertEqual(gpu.reconstruction_admission['recipes'], [policy.RECIPE_GAUSSIAN, policy.RECIPE_GAUSSIAN_DA3INIT])
        self.assertTrue(job.admission_valid(gpu, SHA('a'), host))
        older = copy.deepcopy(gpu.reconstruction_admission); older['recipes'] = [policy.RECIPE_GAUSSIAN]
        gpu.reconstruction_admission = older
        self.assertFalse(job.admission_valid(gpu, SHA('a'), host))

    def test_changed_source_invalidates_admission(self):
        gpu = self.gpu(); host = {}
        gpu.reconstruction_admission = job.admission_document(gpu, SHA('a'), host)
        changed = copy.deepcopy(gpu.reconstruction_admission)
        changed['sources']['reconstruction_gpu_child.py']['sha256'] = SHA('0')
        gpu.reconstruction_admission = changed
        self.assertFalse(job.admission_valid(gpu, SHA('a'), host))


if __name__ == '__main__':
    unittest.main()
