import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  currentRuntimePolicy,
  resetRuntimePolicyCache,
  runtimePolicyForProfileId,
  SPARK_COMFY_LAUNCH_FLAGS,
} from "@/lib/system/hardware/profiles";
import { shouldSkipResidentUnload } from "@/lib/projects/model-residency";

test("5090 still unloads between engines; Spark keeps models resident", () => {
  assert.equal(runtimePolicyForProfileId("rtx5090").keepModelsResident, false);
  assert.equal(shouldSkipResidentUnload(runtimePolicyForProfileId("rtx5090")), false);
  assert.equal(runtimePolicyForProfileId("dgx-spark").keepModelsResident, true);
  assert.equal(shouldSkipResidentUnload(runtimePolicyForProfileId("dgx-spark")), true);
});

test("the CPU suite pin still resolves the 5090 guardian", () => {
  resetRuntimePolicyCache();
  assert.equal(process.env.COCKPIT_HARDWARE_PROFILE, "rtx5090");
  assert.equal(shouldSkipResidentUnload(), false);
});

test("COCKPIT_HARDWARE_PROFILE env pin wins and restores the 5090 pin after", () => {
  const prev = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
  resetRuntimePolicyCache();
  try {
    const spark = currentRuntimePolicy();
    assert.equal(spark.id, "dgx-spark");
    assert.equal(spark.keepModelsResident, true);
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = prev;
    resetRuntimePolicyCache();
  }
  assert.equal(currentRuntimePolicy().id, "rtx5090");
});

test("System Comfy install probe honors COMFY_DIR so Spark sibling Comfy counts", () => {
  const src = readFileSync("lib/system/services.ts", "utf8");
  assert.match(src, /process\.env\.COMFY_DIR \|\| path\.join\(os\.homedir\(\), "ComfyUI"\)/);
});

test("Spark STUDIO Comfy launcher uses --gpu-only and does not disable dynamic VRAM", () => {
  const launcher = readFileSync("scripts/spark/start-comfy.sh", "utf8");
  assert.match(launcher, /POLICY=\"\$\{ZB_COMFY_VRAM_POLICY:-studio\}\"/);
  assert.match(launcher, /flags\+=\(--gpu-only\)/);
  const joined = SPARK_COMFY_LAUNCH_FLAGS.join(" ");
  assert.match(joined, /--gpu-only/);
  assert.doesNotMatch(joined, /--lowvram/);
  assert.doesNotMatch(joined, /--disable-dynamic-vram/);
  /* No CORS flag on the Spark: it would replace ComfyUI's own cross-site check (2026-11-23). */
  assert.doesNotMatch(joined, /--enable-cors-header/);
});
