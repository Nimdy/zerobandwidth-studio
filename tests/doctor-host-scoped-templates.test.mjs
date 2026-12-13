/**
 * HOST-SCOPED TEMPLATES (#147 follow-up): a template that runs only on the DGX
 * Spark must not make the 5090's startup Doctor fail for model files the 5090
 * never loads, and must still be required on the Spark itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, chmodSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { readHostScope, templateModelRequirements } from "../scripts/doctor-template-models.mjs";
import { studioHostId } from "../scripts/studio-host.mjs";

const REPO = process.cwd();
const graph = (models) => JSON.stringify(Object.fromEntries(models.map(([key, value], index) => [String(index + 1), { class_type: "Loader", inputs: { [key]: value } }])));

test("a Spark-only template's models are required on the Spark and only reported elsewhere; shared models stay required", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-host-scope-"));
  try {
    writeFileSync(path.join(dir, "everywhere.json"), graph([["unet_name", "int8.safetensors"], ["vae_name", "shared-vae.safetensors"]]));
    writeFileSync(path.join(dir, "spark.json"), graph([["unet_name", "bf16.safetensors"], ["vae_name", "shared-vae.safetensors"]]));
    const hostScope = new Map([["spark.json", ["dgx-spark"]]]);
    for (const host of ["rtx5090", "unknown", "generic-nvidia"]) {
      const { required, elsewhere } = templateModelRequirements({ templatesDir: dir, hostScope, hostId: host });
      assert.deepEqual([...required.keys()].sort(), ["int8.safetensors", "shared-vae.safetensors"], host);
      assert.deepEqual([...elsewhere.keys()], ["bf16.safetensors"], host);
      assert.deepEqual(elsewhere.get("bf16.safetensors").profiles, ["dgx-spark"]);
    }
    const spark = templateModelRequirements({ templatesDir: dir, hostScope, hostId: "dgx-spark" });
    assert.deepEqual([...spark.required.keys()].sort(), ["bf16.safetensors", "int8.safetensors", "shared-vae.safetensors"], "the Spark must have its own weights");
    assert.equal(spark.elsewhere.size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the host-scope file refuses entries without first-party profiles", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-host-scope-file-"));
  try {
    const file = path.join(dir, "scope.json");
    writeFileSync(file, JSON.stringify({ version: 2, packages: { a: { template: "a.json", profiles: ["a100"] } } }));
    assert.throws(() => readHostScope(file), /first-party hardware profiles/);
    writeFileSync(file, JSON.stringify({ version: 2, packages: { a: { template: "a.json", profiles: [] } } }));
    assert.throws(() => readHostScope(file), /non-empty profiles/);
    writeFileSync(file, JSON.stringify({ version: 2, packages: { a: { profiles: ["dgx-spark"] } } }));
    assert.throws(() => readHostScope(file), /needs its template file/);
    writeFileSync(file, JSON.stringify({ version: 1, templates: { "a.json": { profiles: ["dgx-spark"] } } }));
    assert.throws(() => readHostScope(file), /expected \{ version: 2/, "the old template-keyed file is not read as a scope");
    writeFileSync(file, JSON.stringify({ version: 2, packages: { a: { template: "a.json", profiles: ["dgx-spark"], why: "x" } } }));
    assert.deepEqual(readHostScope(file).get("a.json"), ["dgx-spark"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the shipped registry scopes exactly the Spark-only LTX package, and the 5090 needs none of its BF16 files", async () => {
  const { ltxPackageUsesSparkBf16Weights } = await import("@/lib/comfy/ltx-package-selection");
  const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
  const scope = readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json"));
  const templates = new Set(readdirSync(path.join(REPO, "templates")));
  for (const template of scope.keys()) assert.ok(templates.has(template), `${template} is a shipped template`);
  const entries = WORKFLOW_CATALOG_MANIFEST;
  const sparkOnly = entries.filter((entry) => ltxPackageUsesSparkBf16Weights(entry.id)).map((entry) => entry.relativePath);
  assert.ok(sparkOnly.length > 0, "the Spark-only package is in the catalog");
  for (const template of sparkOnly) assert.deepEqual(scope.get(template), ["dgx-spark"], `${template} is declared Spark-only for Doctor`);
  const on5090 = templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: scope, hostId: "rtx5090" });
  assert.ok(on5090.elsewhere.has("ltx-2.5-22b-distilled-transformer-bf16.safetensors"));
  assert.ok(on5090.elsewhere.has("gemma4-12b-with-proj-ltx-2.5-bf16.safetensors"));
  assert.ok(on5090.required.has("ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors"), "the 5090's own INT8 weights stay required");
});

test("the Node host resolver agrees with scripts/studio-host.sh for pins and GPU names", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "zb-host-id-"));
  try {
    const shell = (pin, gpu) => {
      const bin = path.join(dir, `bin-${Math.random().toString(16).slice(2)}`);
      mkdirSync(bin);
      writeFileSync(path.join(bin, "nvidia-smi"), `#!/usr/bin/env bash\necho "${gpu}"\n`);
      chmodSync(path.join(bin, "nvidia-smi"), 0o755);
      const env = { PATH: `${bin}:/usr/bin:/bin`, ...(pin ? { COCKPIT_HARDWARE_PROFILE: pin } : {}) };
      return spawnSync("bash", ["-c", ". ./scripts/studio-host.sh; studio_host_id"], { env, encoding: "utf8", cwd: REPO }).stdout.trim();
    };
    const cases = [[null, "NVIDIA GeForce RTX 5090"], [null, "NVIDIA GB10"], [null, "NVIDIA A100"], ["rtx5090", "NVIDIA GB10"], ["dgx-spark", "NVIDIA GeForce RTX 5090"], ["generic-nvidia", ""], ["RTX5090", ""]];
    for (const [pin, gpu] of cases) {
      assert.equal(studioHostId(pin ? { COCKPIT_HARDWARE_PROFILE: pin } : {}, gpu), shell(pin, gpu), `${pin} / ${gpu}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an adapter slot's placeholder is not a model the Doctor requires, on any host (2026-09-28, #181)", () => {
  /*
   * The adapter-capable Lab forks name `cockpit/unbound.safetensors` at their
   * LoraLoaderModelOnly; a Run binds a registered adapter there. As a template
   * requirement it would be an unclassified missing model, which the Spark's
   * `up-studio.sh --check` Doctor fails on. Break-tested 2026-09-28: without
   * the skip the real templates require it on the Spark and this fails.
   */
  const scope = readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json"));
  for (const host of ["dgx-spark", "rtx5090"]) {
    const { required, elsewhere } = templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: scope, hostId: host });
    assert.equal([...required.keys(), ...elsewhere.keys()].some((model) => model.startsWith("cockpit/")), false, host);
  }
  const spark = templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: scope, hostId: "dgx-spark" });
  assert.ok(spark.required.has("ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors"), "the forks' real weights are still required");
});
