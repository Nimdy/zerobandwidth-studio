import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// The reconstruction evaluation harness (scripts/recon-eval/) on synthetic ground truth: a known Sim(3) transform
// scores ATE 0, a planted outlier is false geometry, scale ambiguity is resolved only by labelled alignment, metric ATE
// is refused for relative methods, held-out leaks and undeclared conditions are refused, methods never share a table.
// The pinned geometry environment supplies NumPy; system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

const EXPECTED = [
  "test_sim3_transform_gives_zero_ate",
  "test_perturbed_trajectory_is_not_zero",
  "test_planted_outlier_is_false_geometry",
  "test_unsupported_point_is_counted",
  "test_scale_ambiguity_is_resolved_by_alignment_and_labelled",
  "test_dense_depth_false_share_counts_pixels_past_the_tolerance",
  "test_metric_ate_refused_for_relative_method",
  "test_metric_method_gets_metric_ate_and_wrong_scale_shows",
  "test_held_out_leak_is_refused",
  "test_undeclared_condition_is_refused",
  "test_published_calibration_is_a_separate_labelled_condition",
  "test_confidence_must_carry_its_label",
  "test_methods_stay_in_separate_tables",
  "test_plan_selection_is_disjoint_nested_and_sha_checked",
  "test_adapters_read_incremental_and_f4",
  "test_focal_estimates_are_summarized_against_a_published_value",
  "test_accuracy_carries_its_coverage_in_the_same_row",
  "test_zero_registration_reads_as_coverage_zero",
  "test_absolute_scale_is_a_separate_section_never_omitted",
  "test_comparison_pairs_methods_on_the_same_frozen_subset",
  "test_confidence_is_a_model_output_with_a_calibration_check",
  "test_da3_provider_document_is_read",
  "test_held_out_poses_are_scored_through_the_input_alignment",
  "test_localization_record_becomes_held_out_frames",
  "test_projection_round_trips_with_distortion",
  "test_learned_run_is_rekeyed_with_every_array_checked",
  "test_learned_init_points_are_the_runs_own_pixels_scored_as_their_own_method",
  "test_da3_localization_binds_the_learned_artifacts",
];

const run = spawnSync(python, ["-I", "-B", "scripts/recon-eval/test_recon_eval.py"], {
  encoding: "utf8", timeout: 120_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
});
const summary = (() => {
  const line = (run.stdout || "").trim().split("\n").pop() || "";
  try { return JSON.parse(line); } catch { return null; }
})();

test("the harness's Python tests ran, none skipped, and the set of tests is the expected one", () => {
  assert.equal(run.error, undefined, String(run.error));
  assert.ok(summary, `no JSON summary: ${run.stdout}\n${run.stderr}`);
  assert.equal(summary.skipped, 0);
  assert.deepEqual(Object.keys(summary.results).sort(), [...EXPECTED].sort());
  assert.equal(summary.ran, EXPECTED.length);
});

for (const name of EXPECTED) {
  test(`recon-eval: ${name.replace(/^test_/, "").replaceAll("_", " ")}`, () => {
    assert.ok(summary, "the harness tests did not report");
    assert.equal(summary.results[name], "ok", summary.results[name]);
  });
}
