"""Mutation proof for the provider's guards: each mutation disables one guard in a scratch copy, and the named test
must then fail. Run on the DGX Spark with the test interpreter:
    $FORENSICS_TEST_PYTHON -I -B forensics-server/providers/da3_base/mutation_check.py
Prints one JSON line {mutations: [{id, test, caught}], allCaught}. Nothing in the repository is modified.
"""
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent

MUTATIONS = [
    ('deny-list-loses-evo', 'import_guard.py', "    'evo',\n", '', 'test_guard_refuses_planted_deny_listed_imports'),
    ('restricted-import-is-an-ImportError', 'import_guard.py', 'class RestrictedImport(Exception):', 'class RestrictedImport(ImportError):',
     'test_guard_refuses_planted_deny_listed_imports'),
    ('refusals-not-audited', 'import_guard.py', "    for name, reason in guard.refused:\n", "    for name, reason in []:\n",
     'test_guard_refuses_planted_deny_listed_imports'),
    ('da3-closure-not-enforced', 'import_guard.py', "and fullname not in self.da3_allowed:", "and False:",
     'test_da3_module_outside_the_reviewed_closure_is_refused'),
    ('allow-list-not-enforced', 'import_guard.py', "        elif category is None:\n            violations.append",
     "        elif category is None and False:\n            violations.append", 'test_unexpected_module_refuses_the_run'),
    ('file-check-disabled', 'import_guard.py', "    for as_named in module_names_for_file(file, roots):\n",
     "    for as_named in []:\n", 'test_denied_file_loaded_under_another_name_refuses'),
    ('late-install-allowed', 'import_guard.py', "    if early:\n        raise GuardRefusal", "    if False:\n        raise GuardRefusal",
     'test_guard_installed_after_a_restricted_import_refuses'),
    ('allow-list-may-name-denied', 'import_guard.py', "    if bad:\n        raise GuardRefusal", "    if False:\n        raise GuardRefusal",
     'test_allowlist_naming_a_denied_module_is_refused'),
    ('static-trace-skips-functions', 'static_closure.py', "            visit(child, ctx)\n",
     "            if ctx != 'function':\n                visit(child, ctx)\n", 'test_static_closure_follows_function_and_try_imports'),
    ('approval-not-required', 'da3_provider.py', "    if not path:\n        raise ProviderRefusal('no approval record",
     "    if not path:\n        return {}\n        raise ProviderRefusal('no approval record", 'test_forward_pass_needs_the_owner_approval_record'),
    ('cli-skips-approval', 'da3_cli.py', "    approval = dp.check_approval(args.approval, args.plan_sha, args.set, args.condition)\n",
     "    approval = None\n", 'test_cli_run_refuses_without_approval_before_loading_the_network'),
    ('evaluation-inputs-allowed', 'da3_provider.py', "        if 'evaluation' in parts or not parts or parts[0] != 'inputs' or '..' in parts:",
     "        if False:", 'test_only_plan_inputs_reach_the_network'),
    ('calibration-condition-allowed', 'da3_provider.py', "    if kind != IMAGES_ONLY:\n", "    if False:\n",
     'test_published_calibration_condition_is_refused'),
    ('weights-hash-not-checked', 'da3_provider.py', "    if actual != expected_sha256:\n", "    if False:\n",
     'test_weights_hash_and_size_are_enforced'),
    ('rotation-not-checked', 'da3_provider.py', "        if deviation > MAX_ROTATION_DEVIATION:\n", "        if False:\n",
     'test_non_finite_or_improper_output_is_refused'),
    ('principal-point-not-shifted', 'da3_provider.py', "float(K[0, 2] / sx - 0.5), float(K[1, 2] / sy - 0.5)",
     "float(K[0, 2] / sx), float(K[1, 2] / sy)", 'test_intrinsics_and_depth_map_back_to_source_pixels'),
    ('confidence-unlabelled', 'da3_provider.py', "CONFIDENCE_LABEL = 'model output, not a calibrated probability'",
     "CONFIDENCE_LABEL = 'confidence'", 'test_stub_network_output_is_recon_eval_v1_with_labels'),
    ('claims-metric-scale', 'da3_provider.py', "SCALE = 'relative'", "SCALE = 'metric'", 'test_stub_network_output_is_recon_eval_v1_with_labels'),
    ('cameras-from-the-ray-head', 'da3_provider.py', "'use_ray_pose': False}", "'use_ray_pose': True}",
     'test_retained_outputs_do_not_depend_on_the_absent_checkpoint_tensors'),
    ('keeps-the-ray-confidence', 'da3_provider.py', "('depth_conf', 'conf')", "('ray_conf', 'conf')",
     'test_retained_outputs_do_not_depend_on_the_absent_checkpoint_tensors'),
    ('absent-set-reaches-the-depth-head', 'da3_provider.py', "for level in (1, 2, 3) for p in ('weight', 'bias'))",
     "for level in (1, 2, 3) for p in ('weight', 'bias')) + ('head.scratch.output_conv2.0.weight',)",
     'test_retained_outputs_do_not_depend_on_the_absent_checkpoint_tensors'),
    ('raw-outputs-not-saved', 'da3_provider.py', "        arrays['raw/%s.npy' % name] = np.ascontiguousarray(raw[name])\n",
     "        pass\n", 'test_artifacts_hold_raw_outputs_cameras_maps_and_geometry_with_hashes'),
    ('geometry-ignores-translation', 'da3_provider.py', "return ((cam - np.asarray(t, float)) @ np.asarray(R, float))",
     "return ((cam + np.asarray(t, float)) @ np.asarray(R, float))", 'test_artifacts_hold_raw_outputs_cameras_maps_and_geometry_with_hashes'),
    ('artifact-hash-not-recorded', 'da3_provider.py', "        files[rel] = {'sha256': hashlib.sha256(blobs[rel]).hexdigest(),",
     "        files[rel] = {'sha256': None,", 'test_artifacts_hold_raw_outputs_cameras_maps_and_geometry_with_hashes'),
    ('host-scope-ignores-file', 'import_guard.py', "        return path.suffix == '.py' and (path in files or path.parent in roots)\n",
     "        return True\n", 'test_host_scope_is_by_file_and_never_covers_da3_or_denied'),
    ('host-covers-da3', 'import_guard.py', "        if not file or denied(name) or name == DA3_ROOT or name.startswith(DA3_ROOT + '.'):\n",
     "        if not file:\n", 'test_host_scope_is_by_file_and_never_covers_da3_or_denied'),
    ('host-scope-unused', 'import_guard.py', "        if category is None and is_host(name, file):\n", "        if False:\n",
     'test_host_scope_is_by_file_and_never_covers_da3_or_denied'),
    ('host-scope-shape-unchecked', 'import_guard.py', "    if not isinstance(host, dict) or set(host) != {'roots', 'files'}:\n",
     "    if not isinstance(host, dict):\n", 'test_host_scope_is_by_file_and_never_covers_da3_or_denied'),
    ('render-casts-arrays', 'da3_provider.py', "        np.save(buffer, a, allow_pickle=False)\n",
     "        np.save(buffer, np.asarray(a, dtype=np.float64), allow_pickle=False)\n", 'test_rendered_bytes_are_what_write_outputs_writes'),
    ('write-differs-from-render', 'da3_provider.py', "    (out / 'reconstruction.json').write_bytes(raw)\n",
     "    (out / 'reconstruction.json').write_bytes(json.dumps(json.loads(raw)).encode())\n", 'test_rendered_bytes_are_what_write_outputs_writes'),
]


def main() -> int:
    report = []
    with tempfile.TemporaryDirectory() as tmp:
        for mid, file, old, new, test in MUTATIONS:
            work = pathlib.Path(tmp) / mid
            shutil.copytree(HERE, work, ignore=shutil.ignore_patterns('__pycache__'))
            target = work / file
            text = target.read_text()
            if text.count(old) != 1:
                report.append({'id': mid, 'test': test, 'caught': False, 'error': 'mutation anchor found %d times' % text.count(old)})
                continue
            target.write_text(text.replace(old, new))
            r = subprocess.run([sys.executable, '-I', '-B', str(work / 'test_da3_provider.py')], capture_output=True, text=True, timeout=300)
            try:
                results = json.loads(r.stdout.strip().splitlines()[-1])['results']
            except (ValueError, IndexError, KeyError):
                results = {}
            outcome = results.get(test, 'no result (crash)')
            report.append({'id': mid, 'test': test, 'caught': outcome != 'ok', 'outcome': outcome[:160]})
    caught = all(m['caught'] for m in report)
    print(json.dumps({'mutations': report, 'allCaught': caught}))
    return 0 if caught else 1


if __name__ == '__main__':
    sys.exit(main())
