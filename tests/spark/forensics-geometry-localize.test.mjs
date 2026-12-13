import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// scene-geometry-localize/v1 (#18) on the synthetic textured-object-ring/v1 scene, under the pinned geometry interpreter
// (FORENSICS_TEST_PYTHON: pycolmap 3.13.0, NumPy, Pillow): held-back views register close to generator truth against a
// frozen incremental model that never changes; a photograph the mapper saw is refused 'heldout-in-training'; changed
// model keypoints are refused; unrelated, blank and resized queries fail with their reasons while the run succeeds;
// repeat runs are byte-identical. The service adapter runs end to end; only the sandbox is replaced by a direct child.
// SPARK QUALIFICATION LANE (tests/spark/manifest.json, npm run test:spark, 2026-12-12): pycolmap 3.13.0 is pinned for
// linux-aarch64, so this file runs only where that interpreter is; the portable npm test never reaches tests/spark/.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

const EXPECTED = [
  "test_the_frozen_model_registers_every_ring_view_and_keeps_the_unregistrable_mapper_input",
  "test_held_back_views_register_close_to_ground_truth",
  "test_the_record_validates_reports_every_query_in_order_and_is_labelled_registration_not_accuracy",
  "test_the_recorded_thresholds_are_colmaps_mapper_defaults",
  "test_the_model_file_is_byte_identical_and_the_record_says_so",
  "test_unrelated_blank_and_resized_queries_fail_with_reasons_while_the_run_succeeds",
  "test_a_repeat_run_is_byte_identical",
  "test_the_estimated_model_refined_a_different_focal_length_per_camera",
  "test_zoomed_held_back_views_register_with_their_own_focal_refined_from_the_mappers_start",
  "test_a_query_of_another_size_gets_its_own_mapper_initialization",
  "test_the_record_states_the_estimated_rule_validates_and_keeps_the_model_unchanged",
  "test_a_repeat_estimated_run_is_byte_identical",
  "test_colmaps_frame_filter_rejects_a_bogus_refined_camera",
  "test_a_query_the_mapper_saw_is_refused_heldout_in_training_before_the_child_runs",
  "test_a_registered_model_photograph_offered_as_a_query_is_refused",
  "test_changed_model_keypoints_are_refused_as_model_features_differ",
  "test_a_changed_feature_count_is_refused_as_model_features_differ",
  "test_cameras_without_one_shared_calibration_fail_every_query_with_its_reason",
  "test_a_changed_model_file_after_the_child_is_refused",
  "test_the_adapter_refuses_records_that_do_not_match_the_request",
  "test_model_bytes_that_differ_from_their_sealed_identity_or_an_extra_grant_are_refused_before_the_child_runs",
  "test_the_child_itself_refuses_model_bytes_that_differ_from_the_request",
  "test_the_tool_recipe_is_the_pinned_geometry_interpreter_running_the_owned_script_and_its_two_helpers",
  // scene-geometry-localize-da3/v1 (docs/FORENSICS_RECONSTRUCTION_DA3_INIT_GSPLAT_TUM.md): the same registration against
  // a frozen DA3-BASE run; a DA3 input offered as a query is refused before the child runs.
  "test_da3_held_back_views_register_close_to_ground_truth_in_the_run_frame",
  "test_da3_record_binds_all_three_artifacts_unchanged_and_says_registration_not_accuracy",
  "test_da3_thresholds_are_the_incremental_localizations_estimated_mode_thresholds",
  "test_da3_a_run_input_offered_as_a_query_is_refused_before_the_child_runs",
  "test_da3_method_and_model_kind_must_agree",
  "test_da3_a_member_that_differs_from_its_manifest_is_refused_by_the_child",
];

const run = spawnSync(python, ["-I", "-B", "forensics-server/tests/geometry_localize_science.py"], {
  encoding: "utf8", timeout: 900_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
});
const summary = (() => {
  const line = (run.stdout || "").trim().split("\n").pop() || "";
  try { return JSON.parse(line); } catch { return null; }
})();

test("the localization science tests ran, none skipped, and the set of tests is the expected one", () => {
  assert.equal(run.error, undefined, String(run.error));
  assert.ok(summary, `no JSON summary: ${run.stdout}\n${run.stderr}`);
  assert.equal(summary.skipped, 0);
  assert.deepEqual(Object.keys(summary.results).sort(), [...EXPECTED].sort());
  assert.equal(summary.ran, EXPECTED.length);
});

for (const name of EXPECTED) {
  test(`localize: ${name.replace(/^test_/, "").replaceAll("_", " ")}`, () => {
    assert.ok(summary, "the localization tests did not report");
    assert.equal(summary.results[name], "ok", summary.results[name]);
  });
}
