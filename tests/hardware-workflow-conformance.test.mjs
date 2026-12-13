/**
 * TWO CLEAN SETUPS (#165, owner 2026-09-14: "now we can have two clean
 * setups... this way we can test them and know if dgx configs are being
 * respected vs the 5090 machines").
 *
 * lib/system/hardware/workflow-hosts.json declares which machine runs each
 * workflow package; every other package runs everywhere. This file runs the
 * whole catalog as each first-party machine and holds: the declaration names
 * real packages with their real templates; every default a machine resolves
 * runs on it; every choice a picker offers runs on it and every choice it does
 * not offer is refused with a reason; the LTX pin gate agrees; Doctor requires
 * exactly the models of the packages the machine runs; and the 5090's own
 * workflow set is pinned, so a DGX change that leaks into it fails here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";

const REPO = process.cwd();
const HOSTS = await import("@/lib/system/hardware/workflow-hosts");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const LTX = await import("@/lib/comfy/ltx-package-selection");
const T = await import("@/lib/projects/storyboard-board-types");
const E = await import("@/lib/projects/still-engine");
const STILL = await import("@/lib/projects/project-keyframe-artist-workflow-package-contract");
const EFFECTS = await import("@/lib/projects/clip-effects");
const { readHostScope, templateModelRequirements } = await import("../scripts/doctor-template-models.mjs");

const MACHINES = ["rtx5090", "dgx-spark"];
const catalogById = new Map(WORKFLOW_CATALOG_MANIFEST.map((entry) => [entry.id, entry]));

test("the declaration names catalogued packages by their own templates, and nothing is scoped to a machine that does not exist", () => {
  const templates = new Set(readdirSync(path.join(REPO, "templates")));
  for (const entry of HOSTS.scopedWorkflowPackages()) {
    const catalogued = catalogById.get(entry.packageId);
    assert.ok(catalogued, `${entry.packageId} is a catalogued Workflow Package`);
    assert.equal(catalogued.relativePath, entry.template, `${entry.packageId} names its own template`);
    assert.ok(templates.has(entry.template), `${entry.template} ships`);
    assert.ok(entry.profiles.length > 0 && entry.profiles.every((profile) => ["rtx5090", "dgx-spark", "generic-nvidia"].includes(profile)));
    assert.ok(entry.why.trim().length > 20, `${entry.packageId} says why`);
  }
});

for (const machine of MACHINES) {
  test(`as ${machine}: every default runs here, every offered choice runs here, and every choice not offered is refused with a reason`, () => {
    /* Defaults */
    assert.ok(HOSTS.workflowPackageRunsOn(LTX.resolveLtxPackageId({ hardwareProfileId: machine }), machine), "the unpinned LTX package runs here");
    const quick = T.STORYBOARD_SKETCH_ENGINES.find((entry) => entry.id === T.STORYBOARD_SKETCH_ENGINE_DEFAULT);
    assert.ok(quick.packages.every((id) => HOSTS.workflowPackageRunsOn(id, machine)), "the default sketch engine runs here");
    /*
     * THE ENGINE A SHOT IS BORN WITH HERE must run here — that is the real
     * default, applied at shot creation by `defaultStillEngineOn`.
     *
     * The old assertion passed `engine: undefined` and required ITS package to
     * run, which on the Spark meant requiring Qwen-Image-Edit to run. That is
     * the opposite of the contract: Qwen is the 5090's still engine, the Spark
     * has klein, and the owner's measured verdict is that klein wins (13.2 min
     * a keyframe against 4 min 21 s, with better skin texture and a truer depth
     * of field). An engine-less shot WITH images must therefore be REFUSED here
     * rather than silently drawn on Qwen — which is what happened twice,
     * 2026-09-19 and 2026-09-23, both times caught by eye.
     */
    const born = E.defaultStillEngineOn(machine);
    for (const count of [0, 1, 2]) {
      const pkg = STILL.projectKeyframeArtistPackageFor({ engine: born ?? undefined, direction: { inputs: Array.from({ length: count }) } });
      assert.ok(HOSTS.workflowPackageRunsOn(pkg.artifactId, machine),
        `the still a new shot is born with for ${count} image(s) runs here (${pkg.artifactId}, engine ${born ?? "none"})`);
    }
    for (const count of [1, 2]) {
      const fallback = STILL.projectKeyframeArtistPackageFor({ engine: undefined, direction: { inputs: Array.from({ length: count }) } });
      const runs = HOSTS.workflowPackageRunsOn(fallback.artifactId, machine);
      if (born) {
        assert.equal(runs, false,
          `on a machine that draws with ${born}, an engine-less ${count}-image shot must be REFUSED rather than fall through to ${fallback.artifactId}`);
      } else {
        assert.ok(runs, `the engine-less ${count}-image fallback runs here (${fallback.artifactId})`);
      }
    }
    /* Sketch engines */
    const offered = new Set(T.storyboardSketchEnginesOn(machine));
    for (const engine of T.STORYBOARD_SKETCH_ENGINES) {
      const runs = engine.packages.every((id) => HOSTS.workflowPackageRunsOn(id, machine));
      assert.equal(offered.has(engine.id), runs, `${engine.id} is offered exactly when its packages run here`);
      const refusal = T.storyboardSketchEngineHardwareRefusal(engine.id, machine);
      assert.equal(refusal === null, runs, `${engine.id} is refused exactly when its packages do not run here`);
      if (!runs) assert.match(refusal, /runs only on the DGX Spark|runs only on the RTX 5090/);
    }
    /* Still models */
    const stills = new Set(E.stillEnginesOn(machine));
    for (const engine of E.STILL_ENGINES) {
      const runs = engine.packages.every((id) => HOSTS.workflowPackageRunsOn(id, machine));
      assert.equal(stills.has(engine.id), runs, `${engine.id} is offered exactly when its packages run here`);
      assert.equal(E.stillEngineHardwareRefusal(engine.id, machine) === null, runs);
      for (const count of [0, 1, 2]) {
        const pkg = STILL.projectKeyframeArtistPackageFor({ direction: { inputs: Array.from({ length: count }) }, engine: engine.id });
        assert.ok(engine.packages.includes(pkg.artifactId), `${engine.id} declares the package it resolves for ${count} image(s)`);
      }
    }
    /* Clip effects */
    const effects = new Set(EFFECTS.clipEffectsOn(machine));
    for (const effect of EFFECTS.CLIP_EFFECTS) {
      const runs = HOSTS.workflowPackageRunsOn(effect.packageId, machine);
      assert.equal(effects.has(effect.id), runs, `${effect.id} is offered exactly when its package runs here`);
      assert.equal(EFFECTS.clipEffectHardwareRefusal(effect.id, machine) === null, runs, `${effect.id} is refused exactly when its package does not run here`);
      assert.ok(catalogById.has(effect.packageId), `${effect.id} names a catalogued package`);
    }
    /* LTX pins */
    for (const id of LTX.LTX_PACKAGE_IDS) {
      assert.equal(LTX.ltxPackageHardwareRefusal(id, machine) === null, HOSTS.workflowPackageRunsOn(id, machine), `${id} pin gate agrees with the declaration`);
    }
  });

  test(`as ${machine}: Doctor requires exactly the models of the packages this machine runs`, () => {
    const scope = readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json"));
    const { required, elsewhere } = templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: scope, hostId: machine });
    for (const entry of WORKFLOW_CATALOG_MANIFEST) {
      const runs = HOSTS.workflowPackageRunsOn(entry.id, machine);
      for (const [model, users] of required) if (users.includes(entry.relativePath)) assert.ok(runs || users.some((template) => HOSTS.workflowPackageRunsOn(WORKFLOW_CATALOG_MANIFEST.find((e) => e.relativePath === template)?.id ?? "", machine)), `${model} is required here only for packages that run here`);
      for (const [model, detail] of elsewhere) if (detail.templates.includes(entry.relativePath)) assert.equal(runs, false, `${model} is reported as elsewhere only for packages that do not run here`);
    }
  });
}

test("the 5090's workflow set is pinned: a DGX change that leaks into it fails here", () => {
  const on5090 = WORKFLOW_CATALOG_MANIFEST.filter((entry) => HOSTS.workflowPackageRunsOn(entry.id, "rtx5090")).map((entry) => entry.id).sort();
  assert.deepEqual(on5090, [
    "ltx25-i2v",
    "ltx25-i2v-two-stage",
    "ltx25-i2v-two-stage-temporal",
    "ltx25-ingredients",
    "ltx25-ingredients-reference-only",
    "ltx25-msr-i2v",
    "ltx25-msr-two-stage",
    "qwen-image-edit",
    "qwen-image-edit-2511-official-full",
    "qwen-image-edit-2511-official-full-three-reference",
    "qwen-image-edit-2511-official-full-two-reference",
    "qwen-image-edit-2511-project-keyframe",
    "qwen-image-edit-2511-project-keyframe-two-reference",
    "z-image-turbo",
  ].filter((id) => catalogById.has(id)).sort());
  assert.equal(LTX.resolveLtxPackageId({ hardwareProfileId: "rtx5090" }), LTX.LTX_TWO_STAGE_PACKAGE_ID);
  assert.deepEqual(T.storyboardSketchEnginesOn("rtx5090"), ["quick", "reference"]);
  assert.deepEqual(E.stillEnginesOn("rtx5090"), []);
  assert.deepEqual(EFFECTS.clipEffectsOn("rtx5090"), [], "the 5090 has no clip effects");
});
