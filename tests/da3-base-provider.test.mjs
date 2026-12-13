import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

// The DA3-BASE provider (forensics-server/providers/da3_base/): its import guard refuses every deny-listed module
// (GPL `evo`, `plyfile` and the DA3 modules that import them) even behind an `except ImportError` fallback, refuses an
// unreviewed module, a denied file loaded under another name and a guard installed too late; its pre/post-processing
// writes recon-eval-reconstruction/v1 with the learned-estimate, relative-scale and confidence labels, maps intrinsics
// and depth back to source pixels, and refuses evaluation inputs, the published-calibration condition and any forward
// pass without the owner's approval record. Every retained output (raw outputs, depth, confidence, cameras, geometry)
// is saved with its hash, and none of them depends on the six tensors the checkpoint lacks. Stubs stand in for the
// network: no torch, no forward pass.
const python = process.env.FORENSICS_TEST_PYTHON || "python3";

const EXPECTED = [
  "test_guard_refuses_planted_deny_listed_imports",
  "test_unexpected_module_refuses_the_run",
  "test_da3_module_outside_the_reviewed_closure_is_refused",
  "test_denied_file_loaded_under_another_name_refuses",
  "test_guard_installed_after_a_restricted_import_refuses",
  "test_host_scope_is_by_file_and_never_covers_da3_or_denied",
  "test_allowlist_naming_a_denied_module_is_refused",
  "test_static_closure_follows_function_and_try_imports",
  "test_processing_size_follows_the_documented_rule",
  "test_stub_network_output_is_recon_eval_v1_with_labels",
  "test_retained_outputs_do_not_depend_on_the_absent_checkpoint_tensors",
  "test_artifacts_hold_raw_outputs_cameras_maps_and_geometry_with_hashes",
  "test_rendered_bytes_are_what_write_outputs_writes",
  "test_intrinsics_and_depth_map_back_to_source_pixels",
  "test_non_finite_or_improper_output_is_refused",
  "test_only_plan_inputs_reach_the_network",
  "test_published_calibration_condition_is_refused",
  "test_forward_pass_needs_the_owner_approval_record",
  "test_cli_run_refuses_without_approval_before_loading_the_network",
  "test_weights_hash_and_size_are_enforced",
];

const run = spawnSync(python, ["-I", "-B", "forensics-server/providers/da3_base/test_da3_provider.py"], {
  encoding: "utf8", timeout: 180_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", OPENBLAS_NUM_THREADS: "1" },
});
const summary = (() => {
  const line = (run.stdout || "").trim().split("\n").pop() || "";
  try { return JSON.parse(line); } catch { return null; }
})();

test("the DA3 provider's Python tests ran, none skipped, and the set of tests is the expected one", () => {
  assert.equal(run.error, undefined, String(run.error));
  assert.ok(summary, `no JSON summary: ${run.stdout}\n${run.stderr}`);
  assert.equal(summary.skipped, 0);
  assert.deepEqual(Object.keys(summary.results).sort(), [...EXPECTED].sort());
  assert.equal(summary.ran, EXPECTED.length);
});

for (const name of EXPECTED) {
  test(`da3-base provider: ${name.replace(/^test_/, "").replaceAll("_", " ")}`, () => {
    assert.ok(summary, "the provider tests did not report");
    assert.equal(summary.results[name], "ok", summary.results[name]);
  });
}
