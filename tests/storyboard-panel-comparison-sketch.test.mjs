/**
 * THE SKETCH COMPARISON ENGINES (#165): FLUX.2 [klein] 4B distilled and base,
 * and Z-Image Base, each drawing the quick lane's exact composed words on its
 * own pinned text-to-image package, on the DGX Spark only. Held here: the
 * three packages are pinned byte-for-byte and scoped to the Spark for Doctor;
 * the engines are refused off the Spark when chosen, before admission compiles
 * anything, and before the worker prepares the GPU; the payload binds the quick
 * words on the engine's own package; switching engines restales drawn panels
 * while the quick and reference fingerprints stay where they were; and the
 * staleness read, admission and the store's claim agree on one fingerprint.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "comparison-sketch-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const REPO = path.resolve(import.meta.dirname, "..");
const C = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const T = await import("@/lib/projects/storyboard-board-types");
const QUICK = await import("@/lib/projects/storyboard-panel-contract");
const SERVER = await import("@/lib/projects/storyboard-panel-workflow-package-server");
const store = await import("@/lib/projects/store");
const KLEIN = await import("@/lib/comfy/flux2-klein-4b");
const ZBASE = await import("@/lib/comfy/z-image-base");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { STORYBOARD_PANEL_WORKFLOW_PACKAGE_RESOURCE_ADAPTER: ADAPTER } = await import("@/lib/projects/workflow-package-resource-adapter");
const { readHostScope, templateModelRequirements } = await import("../scripts/doctor-template-models.mjs");
const boardRoute = await import("@/app/api/projects/[projectId]/storyboard-board/route");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const SPARK_ONLY = ["flux2-klein", "flux2-klein-base", "z-image-base"];
const PACKAGES = {
  "flux2-klein": { id: "flux2-klein-4b", template: "flux2-klein-4b.json", sha: KLEIN.FLUX2_KLEIN_4B_SOURCE_SHA256, manifest: KLEIN.FLUX2_KLEIN_4B_MODEL_MANIFEST, unet: "flux-2-klein-4b.safetensors" },
  "flux2-klein-base": { id: "flux2-klein-base-4b", template: "flux2-klein-base-4b.json", sha: KLEIN.FLUX2_KLEIN_BASE_4B_SOURCE_SHA256, manifest: KLEIN.FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST, unet: "flux-2-klein-base-4b.safetensors" },
  "z-image-base": { id: "z-image-base", template: "z-image-base.json", sha: ZBASE.Z_IMAGE_BASE_SOURCE_SHA256, manifest: ZBASE.Z_IMAGE_BASE_MODEL_MANIFEST, unet: "z_image_bf16.safetensors" },
};

async function withProfile(profileId, fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = profileId;
  resetRuntimePolicyCache();
  try {
    return await fn();
  } finally {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
}

test("each comparison package is pinned byte-for-byte, reads its own weights by hash, carries no prompt or negative text, and is scoped to the Spark for Doctor", async () => {
  const scope = readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json"));
  for (const [engine, pkg] of Object.entries(PACKAGES)) {
    const raw = await fs.readFile(path.join(REPO, "templates", pkg.template));
    assert.equal(createHash("sha256").update(raw).digest("hex"), pkg.sha, `${pkg.template} matches its pin`);
    const graph = JSON.parse(raw.toString("utf8"));
    const loaders = Object.values(graph).filter((node) => node.class_type === "UNETLoader");
    assert.deepEqual(loaders.map((node) => node.inputs.unet_name), [pkg.unet]);
    for (const node of Object.values(graph).filter((n) => n.class_type === "CLIPTextEncode")) {
      assert.equal(node.inputs.text, "", `${pkg.template}: no text lives in the graph; the prompt is bound, the negative is empty`);
    }
    assert.equal(stableJsonSha256({ version: pkg.manifest.version, artifacts: pkg.manifest.artifacts }), pkg.manifest.manifestSha256);
    const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === pkg.id);
    assert.ok(entry, `${pkg.id} is in the catalog`);
    assert.equal(entry.relativePath, pkg.template);
    assert.equal(entry.expectedRawSha256, pkg.sha);
    assert.deepEqual(scope.get(pkg.template), ["dgx-spark"], `${pkg.template} is Spark-only for Doctor`);
    assert.deepEqual(C.storyboardPanelWordsSketchPackageFor(engine).artifactId, pkg.id);
  }
  const on5090 = templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: scope, hostId: "rtx5090" });
  for (const file of ["flux-2-klein-4b.safetensors", "flux-2-klein-base-4b.safetensors", "flux2-vae.safetensors", "z_image_bf16.safetensors"]) {
    assert.ok(on5090.elsewhere.has(file), `the 5090's Doctor does not ask for ${file}`);
  }
  for (const file of ["qwen_3_4b.safetensors", "ae.safetensors", "z_image_turbo_bf16.safetensors"]) {
    assert.ok(on5090.required.has(file), `${file} stays required on the 5090, where Z-Image Turbo reads it`);
  }
});

test("only the Spark draws with the comparison engines; QUICK draws everywhere and REFERENCE is 5090-only, and the picker's list follows", () => {
  /*
   * `reference` is built on the two `qwen-image-edit-2511-project-keyframe`
   * packages, and those were scoped to the 5090 on 2026-09-23 after Qwen drew
   * five cast keyframes on the Spark while every shot carried
   * `stillEngine: flux2-klein-base`. Measured on the Spark, Qwen is 13.2 min a
   * keyframe against klein base at 4 min 21 s, and the owner's instruction is
   * that Qwen does not draw on the DGX. The Spark sketches with klein or
   * z-image-base instead, which is what the comparison engines are for.
   */
  assert.deepEqual(T.STORYBOARD_SKETCH_ENGINES.map((entry) => entry.id), ["quick", "reference", ...SPARK_ONLY]);
  for (const engine of SPARK_ONLY) {
    for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
      assert.match(T.storyboardSketchEngineHardwareRefusal(engine, machine) ?? "", /runs only on the DGX Spark/, `${engine} on ${machine}`);
    }
    assert.equal(T.storyboardSketchEngineHardwareRefusal(engine, "dgx-spark"), null);
  }
  for (const engine of ["quick", "reference", "not-an-engine", undefined]) {
    assert.equal(T.storyboardSketchEngineHardwareRefusal(engine, "rtx5090"), null);
  }
  assert.deepEqual(T.storyboardSketchEnginesOn("rtx5090"), ["quick", "reference"]);
  assert.deepEqual(T.storyboardSketchEnginesOn("dgx-spark"), ["quick", ...SPARK_ONLY],
    "reference is Qwen-backed and does not draw on the Spark");
  assert.equal(T.storyboardBoardSketchEngine({ sketchEngine: "flux2-klein" }), "flux2-klein");
});

const PROJECT = { id: "proj-1", width: 1920, height: 1088, castPolicy: "single", kind: "music-video", shots: [] };
const PANEL = { id: "panel-1", order: 0, sceneNumber: 1, beat: "reaching", camera: "static", sketchPrompt: "Zero reaches into the burst of gold particles.", seed: 7, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" };
const CONTRACT = { version: 3, world: "a signal cosmos of light", staging: "the place alone unless the panel names Zero", light: "the light comes from the beings", filmLook: "neon steelwave", tags: "Cosmic", styleTags: "" };
const ANCHOR = { ref: { filename: "proj-1-anchor-a.PNG", subfolder: "storyboard-anchors", type: "input" }, sha256: "a".repeat(64), byteLength: 1000, width: 1920, height: 1088, label: "sheet.png", uploadedAt: "2026-09-04T00:00:00.000Z" };
const board = (over = {}) => ({ id: "board-1", title: "b", panels: [PANEL], styleContract: CONTRACT, sceneSetting: { 1: "the reaching field" }, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", ...over });
const inputs = (over = {}) => ({ project: PROJECT, projectNobody: false, board: board(), panel: PANEL, referenceCast: null, ...over });

test("a comparison payload binds the quick sketch's exact words, seed and raster on the engine's own package, and every tamper is refused", () => {
  const quick = C.storyboardPanelQuickSourceSnapshotNow(inputs());
  for (const [engine, pkg] of Object.entries(PACKAGES)) {
    const source = C.storyboardPanelWordsSourceSnapshot(quick, engine);
    const payload = C.createStoryboardPanelWordsSketchPayload({ source });
    const bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
    assert.equal(bound.get("prompt"), quick.composedPrompt, "the same words the quick sketch reads, byte for byte");
    assert.equal(bound.get("seed"), 7);
    assert.equal(bound.get("width"), quick.width);
    assert.equal(bound.get("outputPrefix"), "storyboard/proj-1/panel-1");
    assert.equal(payload.package.artifactId, pkg.id);
    assert.equal(payload.modelManifest.manifestSha256, pkg.manifest.manifestSha256);
    assert.equal(payload.recipe.id, C.STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID);
    assert.equal(payload.engine, "z-image", "the guardian's small-model family");
    assert.deepEqual(Object.keys(payload.resource.sourceSnapshot), ["projectId", "panelId", "engine", "packageRevision", "composedPrompt", "sketchStyleVersion", "seed", "width", "height"]);
    assert.equal(C.assertStoryboardPanelSketchPayload(structuredClone(payload)).recipe.id, C.STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID);
  }
  const kleinSource = C.storyboardPanelWordsSourceSnapshot(quick, "flux2-klein");
  assert.notEqual(C.storyboardPanelWordsSourceSha256({ ...kleinSource, packageRevision: `flux2-klein-4b@sha256:${"0".repeat(64)}` }), C.storyboardPanelWordsSourceSha256(kleinSource), "a re-pinned graph restales what the old one drew");
  const good = C.createStoryboardPanelWordsSketchPayload({ source: C.storyboardPanelWordsSourceSnapshot(quick, "flux2-klein") });
  const otherPackage = structuredClone(good);
  otherPackage.package = C.storyboardPanelWordsSketchPackageFor("flux2-klein-base");
  assert.throws(() => C.assertStoryboardPanelSketchPayload(otherPackage), /package, engine, or output identity/);
  const relabelled = structuredClone(good);
  relabelled.resource.sourceSnapshot = { ...relabelled.resource.sourceSnapshot, engine: "z-image-base" };
  assert.throws(() => C.assertStoryboardPanelSketchPayload(relabelled), /names another package/);
  const repinned = structuredClone(good);
  repinned.resource.sourceSnapshot = { ...repinned.resource.sourceSnapshot, packageRevision: `flux2-klein-4b@sha256:${"0".repeat(64)}` };
  assert.throws(() => C.assertStoryboardPanelSketchPayload(repinned), /names another package/);
  const rewritten = structuredClone(good);
  rewritten.bindings.find((binding) => binding.slotId === "prompt").value = "other words";
  assert.throws(() => C.assertStoryboardPanelSketchPayload(rewritten), /composed prompt/);
  const extraKey = structuredClone(good);
  extraKey.resource.sourceSnapshot = { ...extraKey.resource.sourceSnapshot, anchor: null };
  assert.throws(() => C.assertStoryboardPanelSketchPayload(extraKey), /malformed/);
  const quickRecipeOnWords = structuredClone(good);
  quickRecipeOnWords.recipe = { id: C.STORYBOARD_PANEL_SKETCH_RECIPE_ID, version: C.STORYBOARD_PANEL_SKETCH_RECIPE_VERSION };
  assert.throws(() => C.assertStoryboardPanelSketchPayload(quickRecipeOnWords), /unsupported|malformed/, "a comparison snapshot never passes as a quick one");
});

test("the one fingerprint keeps the quick and reference shas where they were, and every engine switch restales a drawn panel", () => {
  const quickSha = QUICK.storyboardPanelSourceSha256(QUICK.storyboardPanelSourceSnapshot(PROJECT, PANEL, CONTRACT, "drawn", T.storyboardBoardSketchMedium(board()), "the reaching field", false));
  assert.equal(C.storyboardPanelSketchSourceSha256Now(inputs()), quickSha, "a board with no engine field hashes exactly the quick sha");
  assert.equal(C.storyboardPanelSketchSourceSha256Now(inputs({ board: board({ sketchEngine: "quick" }) })), quickSha);
  const cast = { sha256: "b".repeat(64), byteLength: 2000, extension: "png", characterId: "char-1", name: "Zero" };
  const referenceSha = C.storyboardPanelReferenceSourceSha256(C.storyboardPanelReferenceSourceSnapshot({
    projectId: PROJECT.id, panelId: PANEL.id,
    composedPrompt: T.composeStoryboardReferenceSketchInstruction({ panelWords: PANEL.sketchPrompt, styleContract: CONTRACT, sceneSetting: "the reaching field", castName: "Zero" }),
    sketchStyleVersion: T.STORYBOARD_SKETCH_STYLE_VERSION, seed: 7, width: 1920, height: 1088,
    anchor: { sha256: ANCHOR.sha256, byteLength: 1000, extension: "png" }, castReference: cast,
  }));
  assert.equal(C.storyboardPanelSketchSourceSha256Now(inputs({ board: board({ sketchEngine: "reference", sketchAnchor: ANCHOR }), referenceCast: cast })), referenceSha, "the anchor's extension is lowercased as before");
  assert.equal(C.storyboardPanelSketchSourceSha256Now(inputs({ board: board({ sketchEngine: "reference" }) })), null, "no anchor, nothing current");
  const shas = ["quick", ...SPARK_ONLY].map((engine) => C.storyboardPanelSketchSourceSha256Now(inputs({ board: board({ sketchEngine: engine }) })));
  assert.equal(new Set(shas).size, shas.length, "every engine draws under its own sha, so a switch restales");
  assert.notEqual(C.storyboardPanelSketchSourceSha256Now(inputs({ board: board({ sketchEngine: "flux2-klein" }), panel: { ...PANEL, sketchPrompt: "Zero turns away from the burst." } })), shas[1], "the words still move the comparison sha");
});

test("the store refuses a Spark-only engine on the 5090 and writes nothing, saves it on the Spark, and lets the 5090 re-save the engine a board already has", async () => {
  const project = await store.createProject({ name: `Cmp ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const dbFile = path.join(dataDir, "db.json");
  const before = await fs.readFile(dbFile, "utf8");
  await assert.rejects(() => store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "flux2-klein"), (error) => error instanceof store.StoryboardSketchEngineHardwareError && /runs only on the DGX Spark/.test(error.message));
  assert.equal(await fs.readFile(dbFile, "utf8"), before, "nothing is written");
  const response = await boardRoute.PATCH(new Request(`http://local/api/projects/${project.id}/storyboard-board`, { method: "PATCH", body: JSON.stringify({ styleContract: CONTRACT, sketchEngine: "z-image-base" }) }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Z-Image Base" runs only on the DGX Spark/);
  const read = await boardRoute.GET(new Request(`http://local/api/projects/${project.id}/storyboard-board`), { params: Promise.resolve({ projectId: project.id }) });
  assert.deepEqual((await read.json()).sketchEngines, ["quick", "reference"], "the 5090's picker is told what it can draw with");
  const saved = await withProfile("dgx-spark", () => store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "flux2-klein"));
  assert.equal(saved.outcome, "saved");
  assert.equal(saved.board.sketchEngine, "flux2-klein");
  const sparkRead = await withProfile("dgx-spark", () => boardRoute.GET(new Request(`http://local/api/projects/${project.id}/storyboard-board`), { params: Promise.resolve({ projectId: project.id }) }));
  assert.deepEqual((await sparkRead.json()).sketchEngines, ["quick", ...SPARK_ONLY],
    "reference is Qwen-backed and the Spark does not draw with Qwen");
  const resaved = await store.updateStoryboardBoardStyleContract(project.id, { ...CONTRACT, light: "a different light" }, "drawn", "zb-filament", "flux2-klein");
  assert.equal(resaved.outcome, "saved", "re-saving the board's own engine is not a new choice");
  const back = await store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "quick");
  assert.equal(back.board.sketchEngine, "quick", "the 5090 can always move a board back to an engine it draws with");
});

async function capturedAdmission(projectId, panelId, profileId) {
  const calls = { compiled: [], captured: null };
  const deps = {
    activeJob: () => null,
    latestJob: () => null,
    hardwareProfileId: () => profileId,
    compile: async (request) => {
      calls.compiled.push(request.artifactId);
      const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
      return compileWorkflowPackage(request);
    },
    createAdmitting: ({ payload }) => { calls.captured = payload; throw new Error("captured; the ledger is not written by this test"); },
  };
  let error = null;
  try {
    await SERVER.admitStoryboardPanelSketch({ projectId, panelId }, deps);
  } catch (caught) {
    error = caught;
  }
  return { calls, error };
}

test("admission refuses a comparison engine off the Spark before compiling; on the Spark it compiles the engine's package, and the store claims under the sha the staleness read derives", async () => {
  const project = await store.createProject({ name: `Cmp ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const panel = await store.addStoryboardPanel(project.id, { sceneNumber: 1, beat: "b", sketchPrompt: "a raised walkway between two towers under a low sky", camera: "static", holdSeconds: 4 });
  await withProfile("dgx-spark", () => store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "flux2-klein-base"));

  const refused = await capturedAdmission(project.id, panel.id, "rtx5090");
  assert.equal(refused.error?.status, 409);
  assert.match(refused.error.message, /FLUX.2 klein base" runs only on the DGX Spark/);
  assert.deepEqual(refused.calls.compiled, [], "nothing is compiled for a machine that cannot draw it");
  assert.equal(refused.calls.captured, null);

  const admitted = await capturedAdmission(project.id, panel.id, "dgx-spark");
  assert.match(admitted.error?.message ?? "", /could not be initialized/, "the stub stops at the ledger write");
  assert.deepEqual(admitted.calls.compiled, ["flux2-klein-base-4b"]);
  const payload = admitted.calls.captured;
  assert.equal(payload.recipe.id, C.STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID);
  assert.equal(payload.resource.sourceSnapshot.engine, "flux2-klein-base");

  const stored = await store.getProject(project.id);
  assert.equal(await SERVER.storyboardPanelCurrentSourceSha256(stored, stored.storyboardBoard, stored.storyboardBoard.panels[0]), payload.resource.sourceSha256, "the staleness read derives the admitted sha");
  const runId = randomUUID();
  const claim = await store.claimStoryboardPanelRender(project.id, panel.id, runId, payload.resource.sourceSha256);
  assert.equal(claim.outcome, "claimed", "the store derives the same sha, so the claim holds");
  await store.failStoryboardPanelRender(project.id, panel.id, runId, "released by the test");

  await withProfile("dgx-spark", () => store.updateStoryboardBoardStyleContract(project.id, CONTRACT, "drawn", "zb-filament", "z-image-base"));
  const moved = await store.claimStoryboardPanelRender(project.id, panel.id, randomUUID(), payload.resource.sourceSha256);
  assert.equal(moved.outcome, "diverged", "a Run prepared for one engine never lands on a board that switched");
});

test("the worker's last door: a comparison Run refuses to prepare the GPU off the Spark; on the Spark, and for the quick lane everywhere, preparation is unchanged", async () => {
  const quick = C.storyboardPanelQuickSourceSnapshotNow(inputs());
  const words = C.createStoryboardPanelWordsSketchPayload({ source: C.storyboardPanelWordsSourceSnapshot(quick, "flux2-klein") });
  assert.throws(() => ADAPTER.enginePreparation(words), /FLUX.2 klein" runs only on the DGX Spark/);
  assert.deepEqual(await withProfile("dgx-spark", () => ADAPTER.enginePreparation(words)), { engine: "z-image", skipFree: false });
  const quickPayload = C.createStoryboardPanelSketchPayload({ projectId: PROJECT.id, panel: PANEL, styleContract: CONTRACT, fidelity: "drawn", medium: T.storyboardBoardSketchMedium(board()), projectWidth: 1920, projectHeight: 1088, sceneSetting: "the reaching field", projectNobody: false });
  assert.deepEqual(ADAPTER.enginePreparation(quickPayload), { engine: "z-image", skipFree: false });
});
