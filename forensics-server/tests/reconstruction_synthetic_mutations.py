"""Mutation proof for the synthetic-view guards of the governed reconstruction job (Spark only).

Each mutation disables one guard in a scratch copy of forensics-server/ and the named test must then fail. Tests of
test_reconstruction_policy run on this interpreter (system python3, as the service does); tests of
test_reconstruction_incremental need NumPy and Pillow and run on FORENSICS_TEST_PYTHON (science-interpreter.json).
Nothing in the repository is modified.
    FORENSICS_TEST_PYTHON=... python3 -B forensics-server/tests/reconstruction_synthetic_mutations.py
Prints one JSON line {mutations: [{id, test, caught, outcome}], allCaught}.
"""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
P, C, J, I = 'reconstruction_policy.py', 'reconstruction_gpu_child.py', 'reconstruction_job.py', 'reference_reconstruction/incremental.py'
V, SV = 'research_synthetic_views.py', 'server.py'
S, R, N = 'test_reconstruction_policy.Synthetic.', 'test_reconstruction_policy.RealOnlyDensification.', 'test_reconstruction_incremental.SyntheticViews.'
T = 'test_research_synthetic_views.'
PS, PS2 = 'test_reconstruction_policy.SeedsAndPairedSchedule.', 'test_reconstruction_policy.PairedStrategySteps.'
SCIENCE_MODULES = ('test_reconstruction_incremental',)
MUTATIONS = [
    # Parameters: which configuration may carry a bundle; the service's staging gate.
    ('default-config-takes-bundle', P, "    if synthetic is None and bundle is not None:\n", "    if False:\n", S + 'test_photograph_only_configurations_refuse_a_bundle'),
    ('synthetic-config-runs-without-bundle', P, "    if synthetic is not None and bundle is None:\n", "    if False:\n", S + 'test_the_synthetic_configuration_requires_its_bundle'),
    ('sparse-recipe-takes-bundle', P, "    if bundle is not None and value['recipeId'] != RECIPE_GAUSSIAN_DA3INIT:\n", "    if False:\n",
     S + 'test_the_sparse_recipe_refuses_a_bundle_before_its_configuration'),
    ('bundle-sha-format-open', P, "    if bundle is not None and SHA.fullmatch(bundle) is None:\n", "    if False:\n", S + 'test_the_synthetic_configuration_takes_its_bundle_by_sha'),
    ('service-stages-a-bundle', J, "    if policy.synthetic_block(config) is not None and staging is None:\n        # The bundle may not", "    if False:\n        # The bundle may not",
     S + 'test_the_service_refuses_to_stage_a_bundle'),
    # The registry block.
    ('registry-block-unchecked', P, "        synthetic_block(entry)\n        seed_rule(entry)\n", "        seed_rule(entry)\n",
     S + 'test_a_malformed_synthetic_block_is_refused'),
    ('registry-step-share-open', P, "    require(s['realStepShare'] == SYNTHETIC_REAL_STEP_SHARE,", "    require(True,", S + 'test_a_malformed_synthetic_block_is_refused'),
    ('registry-mask-rule-open', P, " and s['mask'] == 'optional-per-frame'", "", S + 'test_a_malformed_synthetic_block_is_refused'),
    # The bundle's binding, shape and generator declaration.
    ('bundle-sha-unbound', P, "and SHA.fullmatch(manifest_sha) is not None and sha_bytes(manifest_bytes) == manifest_sha):", "and SHA.fullmatch(manifest_sha) is not None):",
     S + 'test_the_bundle_is_bound_by_its_manifest_sha_and_its_da3_run'),
    ('bundle-source-unbound', P, "    if any(source[k] != closure_facts[k] for k in SYNTHETIC_SOURCE_KEYS):\n", "    if False:\n",
     S + 'test_the_bundle_is_bound_by_its_manifest_sha_and_its_da3_run'),
    ('label-unchecked', P, "need(isinstance(label, dict) and label.get('schema') == SYNTHETIC_LABEL_SCHEMA and label.get('synthetic') is True and label.get('evidence') is False,",
     "need(True,", S + 'test_the_bundle_must_be_labelled_synthetic_not_evidence'),
    ('generator-id-unchecked', P, " and isinstance(value['id'], str) and GENERATOR_ID.fullmatch(value['id']) is not None\n", "\n",
     S + 'test_the_generator_is_declared_exactly'),
    ('generator-kind-unchecked', P, "            and value['kind'] in GENERATOR_KINDS and", "            and", S + 'test_the_generator_is_declared_exactly'),
    ('generator-label-count-open', P, " and len(value['labels']) <= GENERATOR_MAX_LABELS", "", S + 'test_the_generator_is_declared_exactly'),
    ('generator-label-length-open', P, "0 < len(v) <= GENERATOR_LABEL_CHARS", "True", S + 'test_the_generator_is_declared_exactly'),
    ('generator-label-replaces-core', P, "    require(not set(value['labels']) & (set(LABELS_DA3) | {'synthetic'}),", "    require(True,",
     S + 'test_the_generator_is_declared_exactly'),
    ('weight-densify-unchecked', P, "need(manifest['weight'] == block['weight'] and manifest['densify'] == block['densify'],", "need(True,",
     S + 'test_the_bundle_matches_the_configuration'),
    ('frame-count-unbounded', P, "1 <= len(frames) <= block['maxFrames']", "1 <= len(frames)", S + 'test_the_frame_count_is_bounded'),
    ('consecutive-unchecked', P, "need(segment + 1 < len(train) and f['fromKey'] == train[segment] and f['toKey'] == train[segment + 1],", "need(True,",
     S + 'test_frames_lie_between_consecutive_training_views'),
    ('endpoint-frames-admitted', P, "need(0 < index < SYNTHETIC_SEGMENT_FRAMES - 1,", "need(True,", S + 'test_pinned_endpoint_frames_are_refused'),
    ('rotation-unchecked', P, "need(_proper_rotation(f['worldToCameraR']) and _finite(f['worldToCameraT'], 3),", "need(_finite(f['worldToCameraT'], 3),",
     S + 'test_cameras_are_designed_proper_finite_pinhole'),
    ('provenance-unchecked', P, "need(f['cameraProvenance'] == 'designed',", "need(True,", S + 'test_cameras_are_designed_proper_finite_pinhole'),
    ('pose-gate-unchecked', P, "need(isinstance(f['poseGate'], dict) and f['poseGate'].get('passed') is True,", "need(True,",
     S + 'test_frames_that_failed_the_pose_gate_are_refused'),
    ('file-table-unchecked', P, "\n             and files.get(f['path']) == {'sha256': f['sha256'], 'bytes': f['bytes']},", ",", S + 'test_frames_are_listed_in_the_file_table'),
    ('file-paths-unchecked', P, "need(SYNTHETIC_FILE_PATH.fullmatch(name) is not None and not {'.', '..', 'evaluation', 'recon-datasets'} & set(name.split('/'))\n             and",
     "need(", S + 'test_frame_paths_and_files_are_relative_and_named'),
    ('mask-path-unbound', P, " and mask['path'] == SYNTHETIC_MASK_PATH % (match.group(1), match.group(2))\n", "\n", S + 'test_masks_are_validated_as_frames_are'),
    ('mask-file-table-unchecked', P, "\n                 and files.get(mask['path']) == {'sha256': mask['sha256'], 'bytes': mask['bytes']},", ",",
     S + 'test_masks_are_validated_as_frames_are'),
    # Leakage, three ways (masks included through the file table).
    ('heldout-named-anywhere', P, "    if any(h in s.lower() for s in _strings(manifest) for h in held):\n", "    if False:\n",
     S + 'test_a_held_back_photograph_anywhere_in_the_bundle_is_refused'),
    ('training-photograph-as-file', P, "    if listed & set(train):\n", "    if False:\n", S + 'test_a_training_photograph_listed_in_the_bundle_is_refused'),
    ('da3-input-as-file', P, "    if listed & {closure_facts[k] for k in (*SYNTHETIC_SOURCE_KEYS, 'localizationSha256')}:\n", "    if False:\n",
     S + 'test_a_da3_run_input_listed_in_the_bundle_is_refused'),
    # Step allocation.
    ('default-takes-synthetic-views', P, "        require(synthetic_count == 0, 'This configuration trains on photographs only', 'synthetic-refused')",
     "        require(True, 'This configuration trains on photographs only', 'synthetic-refused')", S + 'test_default_configurations_keep_the_exact_draw_sequence'),
    ('default-steps-alternate', P, "    if block is None:\n        return 'real'\n", "    if block is None:\n        return 'real' if step % 2 else 'synthetic'\n",
     S + 'test_default_configurations_keep_the_exact_draw_sequence'),
    ('default-steps-alternate-numpy', P, "    if block is None:\n        return 'real'\n", "    if block is None:\n        return 'real' if step % 2 else 'synthetic'\n",
     N + 'test_default_configurations_draw_exactly_as_before_with_numpy'),
    ('alternation-shifted', P, "    return 'real' if (step - 1) % 2 == 0 else 'synthetic'", "    return 'real' if step % 3 else 'synthetic'",
     S + 'test_real_and_synthetic_views_alternate_at_half_the_steps'),
    ('alternation-shifted-numpy', P, "    return 'real' if (step - 1) % 2 == 0 else 'synthetic'", "    return 'real' if step % 3 else 'synthetic'",
     N + 'test_the_synthetic_run_draws_real_views_from_the_same_generator'),
    ('synthetic-draws-from-real-generator', P, "    return 'synthetic', draw_synthetic(synthetic_count)", "    return 'synthetic', draw_real(synthetic_count)",
     N + 'test_the_synthetic_run_draws_real_views_from_the_same_generator'),
    ('synthetic-seed-is-real-seed', P, "    return [config['seed'], 1]", "    return config['seed']", S + 'test_real_and_synthetic_views_alternate_at_half_the_steps'),
    # The trainer's loss and densification decisions.
    ('weight-not-applied', P, "    return real(block['weight'])\n\n\ndef densify_accumulates", "    return 1.0\n\n\ndef densify_accumulates", S + 'test_synthetic_views_weigh_point_three'),
    ('synthetic-accumulates', P, "    require(block['densify'] == 'real-only', 'Unknown synthetic densification rule')\n    return False",
     "    require(block['densify'] == 'real-only', 'Unknown synthetic densification rule')\n    return True", S + 'test_densification_statistics_take_photographs_only'),
    ('mask-target-not-detached', P, "    return mask * target + (1 - mask) * detach(pred)", "    return mask * target + (1 - mask) * pred",
     S + 'test_a_masked_target_is_the_render_where_the_mask_is_zero'),
    ('mask-target-ignores-mask', P, "    return mask * target + (1 - mask) * detach(pred)", "    return target + 0 * detach(pred)",
     N + 'test_the_masked_target_keeps_valid_pixels_and_returns_the_render_elsewhere'),
    ('mask-mode-or-size-open', I, "        if im.mode != 'L' or im.size != (width, height):\n", "        if False:\n", N + 'test_masks_are_eight_bit_l_at_the_frame_size'),
    ('strategy-accumulates-synthetic', C, "            if self.accumulate:\n", "            if True:\n", R + 'test_real_only_strategy_adds_nothing_for_a_synthetic_view'),
    ('strategy-statistics-missing', C, "                    state[key] = params['means'].new_zeros(n)\n", "                    pass\n",
     R + 'test_statistics_exist_as_zeros_when_only_synthetic_views_came_first'),
    ('default-path-wrapped', C, "    return base if bundle is None else real_only_strategy(base)", "    return real_only_strategy(base)",
     R + 'test_the_default_path_trains_with_the_unmodified_strategy'),
    # Seeds and the paired schedule (2026-12-12): the registry rules.
    ('registry-seed-unchecked', P, "        seed_rule(entry)\n        step_schedule(entry)\n", "        step_schedule(entry)\n", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('registry-schedule-unchecked', P, "        seed_rule(entry)\n        step_schedule(entry)\n", "        seed_rule(entry)\n", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('seeds-order-open', P, "\n            and all(a < b for a, b in zip(seeds, seeds[1:])),", ",", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('seeds-both-or-neither', P, "    require(fixed != declared,", "    require(True,", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('schedule-steps-not-doubled', P, "\n            and config.get('steps') == 2 * s['primarySteps'],", ",", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('schedule-extra-densifies', P, "\n            and s['extraDensify'] == 'none' and", "\n            and", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('schedule-weight-open', P, "    require(0 < real(s['extraWeight']) < 1,", "    require(True,", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('schedule-densify-past-primary', P, "    require(0 <= d['start'] < d['stop'] <= s['primarySteps'],", "    require(True,", PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('schedule-synthetic-weight-unmatched', P, "        require(synthetic is not None and synthetic['weight'] == s['extraWeight'],", "        require(True,",
     PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    ('schedule-control-takes-block', P, "        require(synthetic is None, 'A photograph extra view", "        require(True, 'A photograph extra view",
     PS + 'test_a_malformed_seed_or_schedule_is_refused'),
    # The request's seed.
    ('parameters-seed-type-open', P, "    if SEED_PARAMETER in value and type(value[SEED_PARAMETER]) is not int:\n", "    if False:\n",
     PS + 'test_a_seed_outside_the_declared_set_is_refused'),
    ('parameters-fixed-takes-seed', P, "    if kind == 'fixed' and SEED_PARAMETER in value:\n", "    if False:\n", PS + 'test_a_seed_outside_the_declared_set_is_refused'),
    ('parameters-seed-optional', P, "    if kind == 'request' and SEED_PARAMETER not in value:\n", "    if False:\n", PS + 'test_a_seed_outside_the_declared_set_is_refused'),
    ('parameters-seed-undeclared-open', P, "    if kind == 'request' and value[SEED_PARAMETER] not in seeds:\n", "    if False:\n",
     PS + 'test_a_seed_outside_the_declared_set_is_refused'),
    ('parameters-seed-undeclared-open-service', P, "    if kind == 'request' and value[SEED_PARAMETER] not in seeds:\n", "    if False:\n",
     T + 'SeededPaired.test_the_research_action_takes_the_synthetic_v2_configuration_with_its_seed'),
    ('run-seed-ignores-request', P, "    seed = params.get(SEED_PARAMETER)\n", "    seed = value[0]\n", PS + 'test_the_seed_trains_and_is_bound_into_the_request'),
    ('run-seed-fixed-takes-seed', P, "        require(SEED_PARAMETER not in params, 'This configuration fixes its seed; a request names none', 'seed-refused')\n", "",
     PS + 'test_the_seed_trains_and_is_bound_into_the_request'),
    ('extra-seed-not-run-seed', P, "    return [seed, 1]", "    return [config['seeds'][0] if 'seeds' in config else config['seed'], 1]",
     PS + 'test_the_second_generator_is_seeded_from_the_run_seed'),
    ('extra-seed-not-run-seed-numpy', P, "    return [seed, 1]", "    return [config['seeds'][0] if 'seeds' in config else config['seed'], 1]",
     N + 'test_paired_runs_draw_photographs_exactly_as_the_seeded_baseline_with_numpy'),
    ('extra-seed-for-photograph-only', P, "    require(synthetic_block(config) is not None or step_schedule(config) is not None, 'This configuration draws no extra views'",
     "    require(True, 'This configuration draws no extra views'", PS + 'test_the_second_generator_is_seeded_from_the_run_seed'),
    # The per-step plan.
    ('plan-strategy-on-extras', P, "'clock': clock, 'strategy': False, 'accumulate': False}", "'clock': clock, 'strategy': True, 'accumulate': False}",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-extra-accumulates', P, "'clock': clock, 'strategy': False, 'accumulate': False}", "'clock': clock, 'strategy': False, 'accumulate': True}",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-primary-weighted', P, "'extra': False, 'weight': 1.0, 'clock': clock", "'extra': False, 'weight': real(schedule['extraWeight']), 'clock': clock",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-extra-unweighted', P, "            'weight': real(schedule['extraWeight']), 'clock': clock,", "            'weight': 1.0, 'clock': clock,",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-clock-is-step', P, "    clock = schedule_clock(config, step)\n", "    clock = step\n", PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('schedule-clock-is-step', P, "    return step if step_schedule(config) is None else (step + 1) // 2", "    return step",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-extra-draws-real-generator', P, "'index': draw_extra(synthetic_count if synthetic else real_count)", "'index': draw_real(synthetic_count if synthetic else real_count)",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-extra-draws-real-generator-numpy', P, "'index': draw_extra(synthetic_count if synthetic else real_count)", "'index': draw_real(synthetic_count if synthetic else real_count)",
     N + 'test_paired_runs_draw_photographs_exactly_as_the_seeded_baseline_with_numpy'),
    ('plan-extras-first', P, "    if (step - 1) % 2 == 0:\n        return {'view': 'real'", "    if step % 2 == 0:\n        return {'view': 'real'",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-runs-without-bundle', P, "        require(synthetic_count >= 1, 'This research configuration runs only with its bound synthetic bundle', 'synthetic-bundle-required')\n    else:",
     "        pass\n    else:", PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    ('plan-control-takes-bundle', P, "        require(synthetic_count == 0, 'This configuration trains on photographs only; its extra steps are photographs too', 'synthetic-refused')\n",
     "        pass\n", PS + 'test_the_control_matches_the_total_steps_and_schedule_with_photographs_only'),
    ('plan-control-extras-synthetic', P, "    synthetic = schedule['extraView'] == 'synthetic-bundle'\n", "    synthetic = True\n",
     PS + 'test_the_control_matches_the_total_steps_and_schedule_with_photographs_only'),
    ('means-lr-full-horizon', P, "    t = min(step / max(schedule_horizon(config), 1), 1.0)", "    t = min(step / max(config['steps'], 1), 1.0)",
     PS + 'test_synthetic_v2_gives_the_photographs_exactly_30000_updates'),
    # The trainer's strategy calls.
    ('strategy-called-on-extras', C, "    if strategy is None or not plan['strategy']:\n", "    if strategy is None:\n",
     PS2 + 'test_the_strategy_sees_only_photograph_steps_at_photograph_counts'),
    ('strategy-accumulate-not-set', C, "    if bundled:\n        strategy.accumulate = plan['accumulate']\n", "",
     PS2 + 'test_without_a_schedule_every_step_calls_the_strategy_and_synthetic_views_add_nothing'),
    ('strategy-frozen-still-called', C, "    if strategy is None or not plan['strategy']:\n        return None\n", "    if not plan['strategy']:\n        return None\n",
     PS2 + 'test_without_a_schedule_every_step_calls_the_strategy_and_synthetic_views_add_nothing'),
    # The adopted report.
    ('report-seed-unchecked', J, "        require(type(report.get('seed')) is int and report['seed'] == policy.run_seed(config, params),", "        require(True,",
     T + 'SeededPaired.test_the_report_must_record_the_requested_seed_and_every_scheduled_step'),
    ('report-schedule-unchecked', J, "        require(report.get('stepSchedule') == policy.schedule_record(config, config['steps'], config['steps'] - primary),", "        require(True,",
     T + 'SeededPaired.test_the_report_must_record_the_requested_seed_and_every_scheduled_step'),
    # Held-back photographs on the new configurations' paths.
    ('heldout-query-in-learned-run', P, "        raise Refusal('heldout-in-training', 'A held-back photograph was an input to the frozen learned geometry')",
     "        pass", T +'SeededPaired.test_held_back_photographs_stay_refused_under_every_new_configuration'),
    # Labels and the method id.
    ('generator-labels-dropped', P, "        out.update(synthetic_generator(generator)['labels'])\n", "        synthetic_generator(generator)\n", S + 'test_labels_and_method_id'),
    ('method-suffix-dropped', P, "    return '%s+%s-synthetic' % (params['recipeId'], synthetic_generator(generator)['id'])", "    return params['recipeId']",
     S + 'test_labels_and_method_id'),
    # The research synthetic-view splat (research_synthetic_views.py, server.py, reconstruction_job.py): the switch.
    ('switch-not-checked-at-request', V, "    if not enabled(service_root):\n        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')\n    require(isinstance(value, dict)",
     "    if False:\n        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')\n    require(isinstance(value, dict)",
     T + 'Switch.test_switched_off_the_request_is_refused_before_it_is_parsed'),
    ('switch-off-records-a-row', V, "    if not enabled(service_root):\n        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')\n    require(isinstance(value, dict)",
     "    if False:\n        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')\n    require(isinstance(value, dict)",
     T + 'Service.test_switched_off_nothing_is_recorded'),
    ('switch-not-rechecked-at-stage', V, "    if not enabled(service_root):\n        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')\n    research = research_block(research)",
     "    if False:\n        refuse('Research synthetic-view splats are switched off on this service', 'research-synthetic-disabled')\n    research = research_block(research)",
     T + 'Service.test_execute_refuses_when_the_switch_is_removed_after_dispatch'),
    ('switch-mode-open', V, " or st.st_mode & 0o077 or st.st_size", " or st.st_size", T + 'Switch.test_switched_off_unless_the_exact_private_switch_file_is_present'),
    ('switch-link-count-open', V, " or st.st_nlink != 1 or st.st_uid", " or st.st_uid", T + 'Switch.test_switched_off_unless_the_exact_private_switch_file_is_present'),
    ('switch-bytes-open', V, "        return os.read(fd, len(SWITCH_TEXT) + 1) == SWITCH_TEXT\n", "        return True\n",
     T + 'Switch.test_switched_off_unless_the_exact_private_switch_file_is_present'),
    ('switch-follows-link', V, "fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)\n    except OSError:\n        return False",
     "fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC)\n    except OSError:\n        return False",
     T + 'Switch.test_switched_off_unless_the_exact_private_switch_file_is_present'),
    # The request.
    ('request-root-name-open', V, "    require(ROOT_NAME.fullmatch(value['root']) is not None and value['root'] not in ('.', '..'),", "    require(True,",
     T + 'Request.test_names_that_could_leave_the_root_are_refused'),
    ('request-bundle-path-open', V, "    require(1 <= len(parts) <= MAX_BUNDLE_DEPTH and all(COMPONENT.fullmatch(p) is not None and p not in ('.', '..') for p in parts),",
     "    require(True,", T + 'Request.test_names_that_could_leave_the_root_are_refused'),
    ('request-any-configuration', V, "    require(policy.synthetic_block(config) is not None and params.get(policy.SYNTHETIC_PARAMETER) is not None,", "    require(True,",
     T + 'Request.test_only_a_synthetic_configuration_naming_its_bundle'),
    # Root confinement and staging.
    ('root-need-not-be-private', V, "        root = _open_dir(name, fd, private=True)", "        root = _open_dir(name, fd, private=False)",
     T + 'Confinement.test_the_root_is_a_private_directory_of_the_service_user_never_a_link'),
    ('directories-follow-links', V, "fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent_fd)",
     "fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC, dir_fd=parent_fd)", T + 'Confinement.test_no_link_or_shared_directory_on_the_way_to_the_bundle'),
    ('root-follows-link', V, "fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=parent_fd)",
     "fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC, dir_fd=parent_fd)", T + 'Confinement.test_the_root_is_a_private_directory_of_the_service_user_never_a_link'),
    ('base-follows-links', V, "nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=fd)",
     "nxt = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC, dir_fd=fd)", T + 'Confinement.test_the_qualification_base_is_never_a_link'),
    ('shared-directory-admitted', V, " and (writable_by_others_ok or not st.st_mode & 0o022)", "", T + 'Confinement.test_no_link_or_shared_directory_on_the_way_to_the_bundle'),
    ('files-follow-links', V, "leaf = os.open(parts[-1], os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=fd)",
     "leaf = os.open(parts[-1], os.O_RDONLY | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=fd)", T + 'Confinement.test_a_linked_or_hard_linked_file_is_refused'),
    ('hard-links-admitted', V, "stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and ", "stat.S_ISREG(before.st_mode) and ",
     T + 'Confinement.test_a_linked_or_hard_linked_file_is_refused'),
    ('file-path-components-open', V, "    require(all(COMPONENT.fullmatch(p) is not None and p not in ('.', '..') for p in parts), 'A bundle file path", "    require(True, 'A bundle file path",
     T + 'Confinement.test_a_manifest_path_outside_the_frames_directory_is_refused'),
    ('manifest-sha-unbound', V, "        require(sha == manifest_sha, 'The bundle manifest is not the one the request names'", "        require(True, 'The bundle manifest is not the one the request names'",
     T + 'Confinement.test_bytes_must_be_the_ones_the_request_and_manifest_name'),
    ('staged-file-unbound', V, "            require(got == want and len(data) == size,", "            require(True,",
     T + 'Confinement.test_bytes_must_be_the_ones_the_request_and_manifest_name'),
    ('staging-scratch-shared', V, " and not directory.parent.stat().st_mode & 0o077,", ",", T + 'Confinement.test_the_staging_directory_needs_a_private_attempt_scratch'),
    # Binding into the reconstruction.
    ('bind-other-bundle', V, "        require(params.get(policy.SYNTHETIC_PARAMETER) == self.manifest_sha,", "        require(True,",
     T + 'Bind.test_the_staging_must_be_the_bundle_the_request_names'),
    ('bind-not-rehashed', V, "        self.verify()\n        heldout", "        heldout", T + 'Bind.test_staged_bytes_are_hashed_again_at_bind_and_after_the_run'),
    ('bind-extra-files', V, "        require(set(shas) == set(self.files),", "        require(True,", T + 'Bind.test_only_exactly_the_accepted_files_under_their_roles'),
    ('bind-roles-unchecked', V, "        require(all(self.files[sha][1] == role for sha, role in wanted),", "        require(True,",
     T + 'Bind.test_only_exactly_the_accepted_files_under_their_roles'),
    ('bind-input-bound-open', V, "        require(len(inputs) + len(wanted) <= policy.MAX_INPUTS,", "        require(True,", T + 'Bind.test_the_input_bound_holds_with_the_bundle'),
    ('bind-photograph-only-configuration', V, "        require(policy.synthetic_block(config) is not None, 'This configuration trains on photographs only; a staged bundle is refused'",
     "        require(True, 'This configuration trains on photographs only; a staged bundle is refused'", T + 'Plan.test_a_photograph_only_configuration_refuses_a_staged_bundle'),
    ('bind-sparse-run', V, "        require(policy.learned_variant(inputs),", "        require(True,", T + 'Bind.test_bind_refuses_a_sparse_run'),
    ('plan-ignores-staging', J, "    if staging is not None:\n        # The staged bundle", "    if False:\n        # The staged bundle", T + 'Plan.test_plan_binds_the_staged_bundle_under_its_own_roles'),
    ('report-bundle-unchecked', J, "        require(synthetic.get('manifestSha256') == params[policy.SYNTHETIC_PARAMETER] and isinstance", "        require(isinstance",
     T + 'Analyze.test_a_report_that_does_not_name_the_staged_bundle_is_refused'),
    ('report-method-unchecked', J, "\n                and report['methodId'].startswith(params['recipeId'] + '+') and report['methodId'].endswith('-synthetic'),", ",",
     T + 'Analyze.test_a_report_that_does_not_name_the_staged_bundle_is_refused'),
    ('research-label-dropped', J, "        limitations = [*limitations, policy.SYNTHETIC_RUN_LABEL + ': a research artefact trained with synthetic views; never evidence.']",
     "        limitations = list(limitations)", T + 'Analyze.test_findings_and_result_carry_the_research_label'),
    # The service.
    ('row-drops-research-block', SV, "            if research is not None:row['research']=research\n", "", T + 'Service.test_the_research_block_is_recorded_with_the_wrapped_execute_and_is_immutable'),
    ('replay-ignores-research-block', SV, " or old.get('research')!=research:raise Refusal('attempt-conflict'", ":raise Refusal('attempt-conflict'",
     T + 'Service.test_the_research_block_is_recorded_with_the_wrapped_execute_and_is_immutable'),
    ('execute-skips-staging', SV, "            if row.get('research') is not None:\n                from research_synthetic_views import stage,STAGING_DIR",
     "            if False:\n                from research_synthetic_views import stage,STAGING_DIR", T + 'Service.test_execute_stages_the_bundle_into_the_attempt_scratch_before_analysis'),
    ('execute-skips-post-run-hash', SV, "            if getattr(runner,'synthetic_staging',None) is not None:runner.synthetic_staging.verify()\n", "",
     T + 'Service.test_staged_bytes_that_change_during_the_run_fail_the_attempt'),
]


def main():
    report = []
    science = os.environ.get('FORENSICS_TEST_PYTHON')
    with tempfile.TemporaryDirectory() as tmp:
        for mid, rel, old, new, test in MUTATIONS:
            work = pathlib.Path(tmp) / mid
            shutil.copytree(ROOT, work, ignore=shutil.ignore_patterns('__pycache__'))
            target = work / rel
            text = target.read_text()
            if text.count(old) != 1:
                report.append({'id': mid, 'test': test, 'caught': False, 'error': 'mutation anchor found %d times' % text.count(old)})
                continue
            python = science if test.split('.')[0] in SCIENCE_MODULES else sys.executable
            if not python:
                report.append({'id': mid, 'test': test, 'caught': False, 'error': 'FORENSICS_TEST_PYTHON is not set'})
                continue
            target.write_text(text.replace(old, new))
            try:
                r = subprocess.run([python, '-B', '-m', 'unittest', test], cwd=work / 'tests', capture_output=True, text=True, timeout=600)
            except subprocess.TimeoutExpired:
                # a hang is not a catch: report it so the test can be made to fail fast
                report.append({'id': mid, 'file': rel, 'test': test, 'caught': False, 'error': 'test timed out after 600 s'})
                continue
            lines = [line for line in r.stderr.strip().splitlines()
                     if line.startswith(('AssertionError', 'protocol.Refusal', 'FAILED', 'Refusal', 'TypeError', 'KeyError', 'ValueError'))]
            report.append({'id': mid, 'file': rel, 'test': test, 'caught': r.returncode != 0, 'outcome': ' | '.join(lines)[:240]})
    caught = all(m['caught'] for m in report)
    print(json.dumps({'mutations': report, 'allCaught': caught}))
    return 0 if caught else 1


if __name__ == '__main__':
    sys.exit(main())
