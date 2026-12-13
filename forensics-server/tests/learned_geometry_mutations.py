"""Mutation proof for the learned-geometry lane's service-side guards (Spark only, system python3).

Each mutation disables one guard in a scratch copy of forensics-server/ and the named test of test_learned_geometry.py
must then fail (for the final-image guards: the named subtest). Nothing in the repository is modified.
    python3 -B forensics-server/tests/learned_geometry_mutations.py
Prints one JSON line {mutations: [{id, test, caught}], allCaught}. The DA3 provider's own guards (import guard host
scope, rendered bytes) are proven by providers/da3_base/mutation_check.py.
"""
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
FINAL = 'FinalImage.test_each_learned_guard_refuses'
MUTATIONS = [
    # The candidate final image (candidate/cuda_workload.py).
    ('final-profile-not-checked', 'candidate/cuda_workload.py', "base.require(not learned or spec['gpuProfile']==LEARNED_PROFILE,", "base.require(True,", FINAL, 'profile-renamed'),
    ('final-identity-not-bound', 'candidate/cuda_workload.py', "base.require(w['learned']['identity']==data['capsule'].get('da3Identity') and w['learned']['weights']==data['capsule'].get('weights'),",
     "base.require(True,", FINAL, 'identity-differs'),
    ('final-weights-not-granted', 'candidate/cuda_workload.py', "scene_record(rec,1024**3);base.require(rec['path'] in s['readFiles'],'DA3 weights were not granted exactly')",
     "scene_record(rec,1024**3)", FINAL, 'weights-not-granted'),
    ('final-sources-not-granted', 'candidate/cuda_workload.py', "scene_record(rec,1024*1024);base.require(rec['path'] in s['readFiles'],'learned-geometry source was not granted exactly')",
     "scene_record(rec,1024*1024)", FINAL, 'source-not-granted'),
    ('final-roles-not-images', 'candidate/cuda_workload.py', " and set(w['learned']['roles'].values())=={'learned-geometry-image'}", "", FINAL, 'role-differs'),
    ('final-output-closure-open', 'candidate/cuda_workload.py', "base.require([r['basename'] for r in w['outputs']]==LEARNED_OUTPUTS,", "base.require(True,", FINAL, 'outputs-reordered'),
    ('final-action-not-coupled', 'candidate/cuda_workload.py', "base.require((w['action']=='learned-geometry')==learned,", "base.require(True,", FINAL, 'train-action-in-its-limits'),
    ('scene-cpu-widened', 'candidate/cuda_workload.py', "'gaussian-reconstruction':10800,'learned-geometry':600}", "'gaussian-reconstruction':10800,'learned-geometry':6000}",
     'FinalImage.test_learned_limits_and_proc_rlimits', None),
    ('scene-file-widened', 'candidate/cuda_workload.py', "'learned-geometry':192*1024*1024}", "'learned-geometry':512*1024*1024}", 'FinalImage.test_learned_limits_and_proc_rlimits', None),
    ('rlimit-cpu-widened', 'candidate/proc_cpu.py', "'learned-geometry':600,'spatial-d1-oracle'", "'learned-geometry':6000,'spatial-d1-oracle'", 'FinalImage.test_learned_limits_and_proc_rlimits', None),
    ('rlimit-file-widened', 'candidate/proc_cpu.py', "'learned-geometry':192}", "'learned-geometry':512}", 'FinalImage.test_learned_limits_and_proc_rlimits', None),
    # Observation, evidence index and the driver's runtime identity.
    ('progress-rows-refused', 'spatial_candidate_scene.py', "workload['action'] in ('gaussian-reconstruction','learned-geometry')", "workload['action'] in ('gaussian-reconstruction',)",
     'Observations.test_progress_rows_are_valid_for_learned_geometry', None),
    ('index-requires-gsplat-events', 'spatial_candidate_evidence.py', "required=LEARNED_EVENTS if learned else SPATIAL_EVENTS", "required=SPATIAL_EVENTS",
     'EvidenceIndex.test_learned_lane_requires_da3_facts_not_gsplat', None),
    ('index-weights-unchecked', 'spatial_candidate_evidence.py', "emit('da3-weights-load',bool(proof_source) and isinstance(runtime.get('weightsSha256'),str),",
     "emit('da3-weights-load',bool(proof_source),", 'EvidenceIndex.test_learned_lane_requires_da3_facts_not_gsplat', None),
    ('driver-weights-unchecked', 'spatial_candidate_driver.py', "and runtime.get('weightsSha256')==identity['modelSha256']", "and True",
     'DriverIdentity.test_passing_proof_must_name_the_pinned_da3_runtime', None),
    ('driver-gpu-unchecked', 'spatial_candidate_driver.py', "            and runtime.get('gpuName')=='NVIDIA GB10' and runtime.get('gpuCapability')==[12,1]\n            and proof.get('cuda')=={'synchronized':True}, 'Scene runtime identity differs from the pinned DA3-BASE capsule')",
     "            and True\n            and True, 'Scene runtime identity differs from the pinned DA3-BASE capsule')", 'DriverIdentity.test_passing_proof_must_name_the_pinned_da3_runtime', None),
    ('child-stdout-not-redirected', 'learned_geometry_gpu_child.py', "    with contextlib.redirect_stdout(sys.stderr):\n        return _main(runtime, emit)",
     "    return _main(runtime, emit)", 'ChildStdout.test_provider_prints_never_reach_the_candidate_json_stdout', None),
    # Registry, parameters and admission.
    ('registry-caps-unchecked', 'learned_geometry_policy.py', "require(entry['caps'] == CAPS,", "require(True,", 'Registry.test_widened_caps_or_other_condition_or_identity_are_refused', None),
    ('registry-condition-unchecked', 'learned_geometry_policy.py', "require(entry['condition'] == 'images-only',", "require(True,", 'Registry.test_widened_caps_or_other_condition_or_identity_are_refused', None),
    ('inputs-any-role', 'learned_geometry_policy.py', "require(all(row['role'] == ROLE_IMAGE for row in inputs),", "require(True,", 'Parameters.test_inputs_are_photographs_only_within_the_config', None),
    ('admission-caps-unbound', 'learned_geometry_job.py', "and q['caps'] == policy.CAPS and", "and", 'Admission.test_changed_source_or_caps_invalidate_admission', None),
    ('admission-candidate-unbound', 'learned_geometry_job.py', "and q['candidateEnvironmentSha256'] == gpu.environment and", "and",
     'Admission.test_admission_binds_both_capsules_implementation_host_and_sources', None),
    ('admission-identity-unbound', 'learned_geometry_job.py', "q['da3Identity'] == learned.tool['da3Identity']", "True",
     'Admission.test_admission_binds_both_capsules_implementation_host_and_sources', None),
    ('environment-weights-not-granted', 'learned_geometry_job.py', "if len(granted) != len(data['readFiles']) or not all(granted.get(rec['path']) == rec for rec in weights.values()):",
     "if False:", 'Environment.test_weights_must_be_exact_read_grants_and_match_the_lock', None),
    ('environment-identity-unlocked', 'learned_geometry_job.py', "if data['da3Identity'] != identity:", "if False:",
     'Environment.test_weights_must_be_exact_read_grants_and_match_the_lock', None),
]


def main():
    report = []
    with tempfile.TemporaryDirectory() as tmp:
        for mid, rel, old, new, test, subtest in MUTATIONS:
            work = pathlib.Path(tmp) / mid
            shutil.copytree(ROOT, work, ignore=shutil.ignore_patterns('__pycache__'))
            target = work / rel
            text = target.read_text()
            if text.count(old) != 1:
                report.append({'id': mid, 'test': test, 'caught': False, 'error': 'mutation anchor found %d times' % text.count(old)})
                continue
            target.write_text(text.replace(old, new))
            r = subprocess.run([sys.executable, '-B', '-m', 'unittest', 'test_learned_geometry.' + test], cwd=work / 'tests',
                               capture_output=True, text=True, timeout=600)
            failed = r.returncode != 0
            named = subtest is None or ("name='%s'" % subtest) in r.stderr
            report.append({'id': mid, 'file': rel, 'test': test, 'subtest': subtest, 'caught': failed and named,
                           'outcome': (r.stderr.strip().splitlines() or [''])[-1][:160]})
    caught = all(m['caught'] for m in report)
    print(json.dumps({'mutations': report, 'allCaught': caught}))
    return 0 if caught else 1


if __name__ == '__main__':
    sys.exit(main())
