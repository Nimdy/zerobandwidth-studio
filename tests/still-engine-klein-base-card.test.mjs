/**
 * THE KLEIN-BASE CARD ENGINE (2026-09-26): klein base at its model card's
 * settings, offered on the DGX Spark beside the engine every Spark shot is born
 * with, and not the default until the owner has seen the two side by side.
 *
 * klein base drew every new Spark still at Comfy-Org's template values -- 20
 * steps, CFG 5 -- and point-sampled every reference to one megapixel with
 * `nearest-exact`. The FLUX.2-klein-base-4B card says 50 steps and guidance 4,
 * and the vendor's diffusers pipeline resamples references with lanczos. None
 * of either set of values was ever measured here.
 *
 * Held here, by behaviour rather than by prose:
 *   - each card graph IS its pinned 20/5 sibling with exactly those values
 *     changed, so the side-by-side compares the settings and nothing else;
 *   - compiled from a shot's accepted direction, the card engine SUBMITS 50
 *     steps, CFG 4 and lanczos on every reference, and a shot born on klein
 *     base still submits 20, 5 and nearest-exact (hashed engines never move);
 *   - a card still carries klein base's weights as its evidence, never Qwen's
 *     (the manifest used to be a ternary over two names that fell through to
 *     Qwen for any third);
 *   - a still direction carrying a drawing and two people reaches the card's
 *     three-image graph through the real admission, images frozen in order;
 *   - the Spark offers it and does not default to it; every other machine
 *     refuses it; the shot picker and the Director's bind can both choose it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import * as C from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import * as E from "@/lib/projects/still-engine";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import { FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST } from "@/lib/comfy/flux2-klein-4b";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { getJob } from "@/lib/projects/gpu-job-store";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import { workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";
import { resetRuntimePolicyCache } from "@/lib/system/hardware/profiles";
import * as store from "@/lib/projects/store";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const bindRoute = await import("@/app/api/projects/[projectId]/director/stills/bind/route");
const tableRoute = await import("@/app/api/projects/[projectId]/planning/route");
const stageRoute = await import("@/app/api/projects/[projectId]/planning/[stage]/route");

const REPO = path.resolve(import.meta.dirname, "..");
const RUN = "61111111-1111-4111-8111-111111111111";
const CARD = "flux2-klein-base-card";
const BASE = "flux2-klein-base";
const PAIRS = [
  ["flux2-klein-base-4b", "flux2-klein-base-4b-card"],
  ["flux2-klein-base-4b-edit", "flux2-klein-base-4b-card-edit"],
  ["flux2-klein-base-4b-edit-two-reference", "flux2-klein-base-4b-card-edit-two-reference"],
  ["flux2-klein-base-4b-edit-three-reference", "flux2-klein-base-4b-card-edit-three-reference"],
];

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

const entry = (id) => {
  const found = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
  assert.ok(found, `${id} is catalogued`);
  return found;
};
const nodesOf = (graph, classType) => Object.entries(graph).filter(([, node]) => node.class_type === classType);

function direction(inputs) {
  const content = { version: 1, exactInstruction: "The courtyard at dusk, lamps coming on. She waits by the gate, her hands in her coat pockets.", inputs,
    treatment: { mode: "custom", text: "" }, compositionText: "courtyard", subjectText: "" };
  return { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-26T00:00:00.000Z" };
}
/* The three shapes a still direction's images take: a composition (drawing, plate or place) first, then up to two people. */
const drawing = { role: "composition", origin: { kind: "drawing", panelId: "p1", runId: "drawing-run" }, ref: { filename: "drawing.png", subfolder: "art", type: "output" }, sha256: "1".repeat(64), byteLength: 10 };
const plate = (shotId) => ({ role: "composition", origin: { kind: "plate", shotId, runId: null }, ref: { filename: "plate.png", subfolder: "art", type: "output" }, sha256: "2".repeat(64), byteLength: 20 });
const person = (characterId, hex) => ({ role: "identity", origin: { kind: "character", characterId, view: "source" }, ref: { filename: `${characterId}.png`, subfolder: "art", type: "output" }, sha256: hex.repeat(64), byteLength: 30 });

/* A Shot's own snapshot for an engine, with the chosen inputs swapped into its direction (as the klein contract test does). */
function sourceFor(inputs, stillEngine) {
  const project = mkProject([{ ...mkShot({ id: "s1", index: 1 }), stillDirection: direction([]), ...(stillEngine !== undefined ? { stillEngine } : {}) }]);
  return C.parseProjectKeyframeArtistSourceSnapshot({ ...C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0]), direction: direction(inputs) });
}
const SHAPES = [[], [person("c1", "a")], [plate("s1"), person("c1", "a")], [drawing, person("c1", "a"), person("c2", "b")]];

test("each card graph is its pinned klein-base sibling with exactly the model card's sampler and lanczos references changed", async () => {
  const changedValues = {
    Flux2Scheduler: { steps: [20, 50] },
    CFGGuider: { cfg: [5, 4] },
    ImageScaleToTotalPixels: { upscale_method: ["nearest-exact", "lanczos"] },
  };
  for (const [pinnedId, cardId] of PAIRS) {
    const pinned = entry(pinnedId);
    const card = entry(cardId);
    const [pinnedRaw, cardRaw] = await Promise.all([pinned, card].map((item) => fs.readFile(path.join(REPO, "templates", item.relativePath))));
    assert.equal(createHash("sha256").update(pinnedRaw).digest("hex"), pinned.expectedRawSha256, `${pinnedId} is still byte-for-byte the graph shots were accepted against`);
    assert.equal(createHash("sha256").update(cardRaw).digest("hex"), card.expectedRawSha256, `${cardId} is pinned`);
    assert.equal(card.operationalStatus, "sovereign", `${cardId} is routable`);
    assert.deepEqual(card.declaredSlots, pinned.declaredSlots, "the same slot ids at the same paths: the direction binds identically");
    assert.deepEqual(card.declaredArtifacts, pinned.declaredArtifacts, "the same input roles, in the same order");
    assert.equal(card.modelManifest.manifestSha256, pinned.modelManifest.manifestSha256, "the same weights, by hash");
    const before = JSON.parse(pinnedRaw.toString("utf8"));
    const after = JSON.parse(cardRaw.toString("utf8"));
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), "the same nodes");
    const slotPaths = new Set(card.declaredSlots.map((slot) => slot.path.join("/")));
    let changed = 0;
    for (const [nodeId, node] of Object.entries(before)) {
      assert.equal(after[nodeId].class_type, node.class_type);
      for (const input of new Set([...Object.keys(node.inputs), ...Object.keys(after[nodeId].inputs)])) {
        /* A Declared Slot's template value is overwritten on every submission (the SaveImage prefix default names its own package). */
        if (slotPaths.has(`${nodeId}/inputs/${input}`)) continue;
        const allowed = changedValues[node.class_type]?.[input];
        if (allowed) {
          assert.deepEqual([node.inputs[input], after[nodeId].inputs[input]], allowed, `${cardId} node ${nodeId} ${input}`);
          changed += 1;
        } else {
          assert.deepEqual(after[nodeId].inputs[input], node.inputs[input], `${cardId} node ${nodeId} ${input} is the pinned graph's`);
        }
      }
    }
    const references = nodesOf(before, "ImageScaleToTotalPixels").length;
    assert.equal(changed, 2 + references, `${cardId}: steps, cfg and one resample per reference, nothing else`);
    for (const [, scale] of nodesOf(after, "ImageScaleToTotalPixels")) {
      assert.equal(scale.inputs.megapixels, 1, "still one megapixel: only the filter differs, never the reference size");
    }
  }
});

test("compiled from a shot's accepted direction, the card engine submits 50 steps, CFG 4 and lanczos on every reference; a shot born on klein base still submits 20, 5 and nearest-exact", async () => {
  for (const inputs of SHAPES) {
    for (const [engine, expected] of [[CARD, { steps: 50, cfg: 4, resample: "lanczos" }], [BASE, { steps: 20, cfg: 5, resample: "nearest-exact" }]]) {
      const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: sourceFor(inputs, engine) });
      const compiled = await compileWorkflowPackage({ ...payload.package, bindings: payload.bindings });
      const graph = compiled.workflow;
      const label = `${engine} with ${inputs.length} image(s)`;
      assert.deepEqual(nodesOf(graph, "Flux2Scheduler").map(([, node]) => node.inputs.steps), [expected.steps], label);
      assert.deepEqual(nodesOf(graph, "CFGGuider").map(([, node]) => node.inputs.cfg), [expected.cfg], label);
      assert.deepEqual(nodesOf(graph, "ImageScaleToTotalPixels").map(([, node]) => node.inputs.upscale_method), inputs.map(() => expected.resample), `${label}: one resample per image`);
      /* The accepted instruction and the ordered images reach the graph unchanged, on either engine. */
      assert.equal(graph["74"].inputs.text, direction(inputs).exactInstruction, `${label}: the artist's words, verbatim`);
      assert.deepEqual(nodesOf(graph, "LoadImage").sort(([a], [b]) => Number(a) - Number(b)).map(([, node]) => node.inputs.image),
        inputs.map((input, index) => planWorkflowPackageRunInputLocator({ runId: RUN, role: ["source-image", "second-source-image", "third-source-image"][index], ordinal: 0, sha256: input.sha256, extension: "png" }).selector),
        `${label}: Image 1, 2 and 3 in the direction's order`);
    }
  }
});

test("choosing the card engine changes the package and the source sha, never the instruction, the images, the seed or the raster; a shot born on klein base keeps its pinned revision", () => {
  for (const inputs of SHAPES) {
    const card = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: sourceFor(inputs, CARD) });
    const base = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: sourceFor(inputs, BASE) });
    assert.equal(card.package.artifactId, PAIRS[inputs.length][1]);
    assert.equal(card.package.expectedRevisionId, `${PAIRS[inputs.length][1]}@sha256:${entry(PAIRS[inputs.length][1]).expectedRawSha256}`);
    assert.equal(base.package.artifactId, PAIRS[inputs.length][0], "the engine a shot was born with resolves the pinned 20-step graph");
    assert.equal(base.package.expectedRevisionId, `${PAIRS[inputs.length][0]}@sha256:${entry(PAIRS[inputs.length][0]).expectedRawSha256}`);
    assert.deepEqual(card.bindings, base.bindings, "the same slot ids and values");
    assert.deepEqual(card.intent, base.intent);
    assert.equal(card.recipe.version, "2");
    assert.notEqual(card.resource.sourceSha256, base.resource.sourceSha256, "the engine is inside the source sha");
    /* The payload re-verifies from its own snapshot; a card payload relabelled onto the 20-step graph does not. */
    assert.doesNotThrow(() => C.assertProjectKeyframeArtistWorkflowPackagePayload(card));
    assert.throws(() => C.assertProjectKeyframeArtistWorkflowPackagePayload({ ...structuredClone(card), package: base.package }), /payload differs/);
  }
});

test("a card still carries klein base's weights as its evidence, never Qwen's, and prepares the GPU as the small klein family", () => {
  for (const inputs of SHAPES) {
    const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: sourceFor(inputs, CARD) });
    assert.equal(payload.modelManifest.manifestSha256, FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST.manifestSha256, `${inputs.length} image(s): klein base's manifest`);
    assert.equal(payload.modelManifest.manifestSha256, entry(payload.package.artifactId).modelManifest.manifestSha256, "the manifest the catalog pins for the package that runs");
    assert.equal(payload.engine, "z-image");
  }
});

test("the Spark offers the card engine and does not default to it; every other machine refuses it by name", () => {
  assert.ok(E.stillEnginesOn("dgx-spark").includes(CARD));
  assert.equal(E.defaultStillEngineOn("dgx-spark"), BASE, "the default flips only after the owner has seen the side-by-side");
  assert.equal(E.isStillEngine(CARD), true);
  for (const machine of ["rtx5090", "generic-nvidia", null]) {
    assert.equal(E.stillEnginesOn(machine).includes(CARD), false);
    assert.match(E.stillEngineHardwareRefusal(CARD, machine) ?? "", /"FLUX\.2 klein base 4B · card settings" runs only on the DGX Spark/);
  }
  for (const [, cardId] of PAIRS) {
    assert.equal(workflowPackageRunsOn(cardId, "dgx-spark"), true);
    assert.equal(workflowPackageRunsOn(cardId, "rtx5090"), false, `${cardId} never reaches the 5090`);
  }
  assert.deepEqual(E.STILL_ENGINES.find((candidate) => candidate.id === CARD).packages, PAIRS.map(([, cardId]) => cardId));
});

async function writeInput(name, text) {
  const bytes = Buffer.from(text);
  const artifact = { filename: name, subfolder: "", type: "output" };
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, name), bytes);
  return { artifact, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
}

test("a still direction carrying the panel's drawing and two people reaches the card's three-image graph through the real admission, images frozen in order", async () => {
  const projectId = `card-${randomUUID()}`;
  const shotId = `card-shot-${randomUUID().slice(0, 8)}`;
  const art = await writeInput(`${projectId}-drawing.png`, `the panel drawing of ${projectId}`);
  const inputs = [{ role: "composition", origin: { kind: "drawing", panelId: "panel-1", runId: "sketch-run-1" }, ref: art.artifact, sha256: art.sha256, byteLength: art.byteLength }];
  const castDescriptors = {};
  for (const characterId of ["c1", "c2"]) {
    const source = await writeInput(`${projectId}-${characterId}.png`, `${characterId} of ${projectId}`);
    inputs.push({ role: "identity", origin: { kind: "character", characterId, view: "source" }, ref: source.artifact, sha256: source.sha256, byteLength: source.byteLength });
    castDescriptors[characterId] = { name: characterId, description: "", image: source.artifact, turnarounds: [],
      sourceArtifact: { ref: source.artifact, artifactId: `sha256:${source.sha256}`, artifactSha256: source.sha256, byteLength: source.byteLength, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-26T00:00:00.000Z" } };
  }
  const project = mkProject([{ ...mkShot({ id: shotId, index: 1 }), stillEngine: CARD, castMemberIds: ["c1", "c2"], storyboardPanelId: "panel-1", stillDirection: direction(inputs) }],
    { id: projectId, storyboardBoard: { panels: [{ id: "panel-1", art: { runId: "sketch-run-1", ref: art.artifact, width: 1024, height: 576 } }], casting: [] } });
  project.castDescriptors = castDescriptors;
  let compiled = 0;
  const deps = (runId, profile) => ({
    getProject: async () => structuredClone(project), randomUuid: () => runId, hardwareProfileId: () => profile,
    compile: async (request) => { compiled += 1; return compileWorkflowPackage(request); },
    stageInput: async (request) => { const { stageWorkflowPackageRunInput } = await import("@/lib/projects/workflow-package-run-inputs"); return stageWorkflowPackageRunInput(request); },
    claimShot: async () => ({ outcome: "claimed", shot: project.shots[0] }), ensureWorker() {},
    project: async () => ({ runId, shot: project.shots[0], phase: "queued" }),
  });

  const refusedRun = randomUUID();
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId, shotId }, deps(refusedRun, "rtx5090")),
    (error) => error.code === "source-conflict" && /card settings" runs only on the DGX Spark/.test(error.message));
  assert.equal(compiled, 0, "refused off the Spark before anything compiles");
  assert.equal(getJob(refusedRun), null);

  const runId = randomUUID();
  await admitProjectKeyframeArtistWorkflowPackage({ projectId, shotId }, deps(runId, "dgx-spark"));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.equal(job.payload.package.artifactId, "flux2-klein-base-4b-card-edit-three-reference");
  assert.equal(job.payload.resource.sourceSnapshot.engine, CARD);
  const checkpoint = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  assert.equal(checkpoint.packageId, "flux2-klein-base-4b-card-edit-three-reference");
  assert.deepEqual(checkpoint.inputs.map((input) => [input.role, input.identity.sha256]).sort(),
    [["source-image", art.sha256], ["second-source-image", inputs[1].sha256], ["third-source-image", inputs[2].sha256]].sort(),
    "the drawing is Image 1, then the two people, by their bytes");
  assert.equal(checkpoint.slots.find((slot) => slot.name === "prompt").expected, direction(inputs).exactInstruction);
});

test("the shot's still-model picker lists the card settings on the Spark and saves the choice through the Shot PATCH", async (t) => {
  const shot = { ...mkShot({ keyframe: ref("art.png") }), keyframeRunId: null, castMemberIds: [], stillEngine: BASE };
  const project = mkProject([shot]);
  const read = { project, shot, accepted: null, status: "unreviewed", reason: null, expected: "a".repeat(64),
    stillEngines: E.stillEnginesOn("dgx-spark"), stillEngineDefault: { label: E.stillEngineDefaultLabel("dgx-spark"), hint: E.stillEngineDefaultHint("dgx-spark") },
    options: { identities: [], drawing: null, plate: null, projectTreatment: "" },
    draft: { version: 1, composition: { source: "words", text: "A room" }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "A room" } };
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const call = { url: String(url), method: options.method ?? "GET", body: typeof options.body === "string" ? JSON.parse(options.body) : null };
    requests.push(call);
    if (call.method === "GET") return Response.json(read);
    return Response.json({ shot: { ...shot, stillEngine: call.body.stillEngine }, project });
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-creative-editor"] });
  t.after(() => runtime.dispose());
  const { ShotCreativeEditor } = await runtime.load("@/components/shot-creative-editor");
  const updated = [];
  const draw = () => runtime.render(ShotCreativeEditor, { project, shot, onProjectUpdated: () => {}, onShotUpdated: (next) => updated.push(next) });
  draw();
  await runtime.flushEffects();
  const select = renderedNodes(draw(), (node) => node.props["aria-label"] === "Still model")[0];
  assert.deepEqual(renderedNodes(select, (node) => node.type === "option").map(renderedText),
    ["Z-Image (words only on this machine)", "FLUX.2 klein 4B", "FLUX.2 klein base 4B", "FLUX.2 klein base 4B · card settings"]);
  assert.equal(select.props.value, BASE, "a shot born on the Spark shows klein base, its birth engine");
  await select.props.onChange({ target: { value: CARD } });
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requests.filter((call) => call.method === "PATCH").map((call) => call.body), [{ stillEngine: CARD }]);
  assert.equal(updated.at(-1).stillEngine, CARD);
});

test("the store saves the card engine on the Spark and refuses it on the 5090 without writing", async () => {
  const project = await store.createProject({ name: `Card ${randomUUID().slice(0, 8)}` });
  const shot = await store.addShot(project.id, { label: "s", prompt: "a shot" });
  await withProfile("rtx5090", () => assert.rejects(store.updateShot(project.id, shot.id, { stillEngine: CARD }), /runs only on the DGX Spark/));
  assert.equal((await store.getProject(project.id)).shots[0].stillEngine ?? null, shot.stillEngine ?? null, "the shot keeps the engine it was born with");
  const saved = await withProfile("dgx-spark", () => store.updateShot(project.id, shot.id, { stillEngine: CARD }));
  assert.equal(saved.stillEngine, CARD);
  await store.deleteProject(project.id);
});

/* ------------------------------------------------------------ the Director's bind */

const flat = (tree) => renderedText(tree).replace(/\s+/g, " ");

async function plannedBoardProject() {
  const project = await store.createProject({ name: `Card bind ${randomUUID().slice(0, 8)}` });
  const board = await store.createStoryboardBoard(project.id, "Card bind");
  const sketchPrompt = "An empty forecourt at night under sodium lamps.";
  const written = await store.replaceStoryboardSection(project.id, 1, [{
    sceneNumber: 1, beat: "Forecourt", sketchPrompt, holdSeconds: 2,
    plan: { artifactId: "plan-1", composerVersion: "1", timing: "bars", slot: 0, placeId: null, facetId: null, composedSha256: sha256Hex(sketchPrompt), presence: { kind: "none" } },
  }], board.updatedAt);
  const panel = written.panels[0];
  await store.addShot(project.id, { label: panel.beat, prompt: panel.sketchPrompt, storyboardPanelId: panel.id, durationSeconds: 2 });
  return store.getProject(project.id);
}

async function mountBoardSteps(t, project) {
  const seen = [];
  const base = `/api/projects/${project.id}`;
  const params = (extra = {}) => ({ params: Promise.resolve({ projectId: project.id, ...extra }) });
  const request = (url, init) => new Request(`http://sandbox${url}`, { method: init.method ?? "GET", headers: { "content-type": "application/json" }, body: init.body });
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const raw = String(url);
    const method = init.method ?? "GET";
    const { pathname } = new URL(raw, "http://sandbox");
    seen.push({ method, path: pathname, body: init.body ? JSON.parse(init.body) : null });
    if (pathname === "/api/gpu/busy") return Response.json({ busy: null });
    if (pathname === `${base}/planning` && method === "GET") return tableRoute.GET(request(raw, init), params());
    const stage = pathname.match(new RegExp(`^${base}/planning/([^/]+)$`));
    if (stage && method === "GET") return stageRoute.GET(request(raw, init), params({ stage: decodeURIComponent(stage[1]) }));
    if (pathname === `${base}/director/stills/bind` && method === "GET") return bindRoute.GET();
    if (pathname === `${base}/director/stills/bind` && method === "POST") return bindRoute.POST(request(raw, init), params());
    throw new Error(`the card asked for a route this test does not answer: ${method} ${pathname}`);
  });
  const runtime = await componentRuntime({
    mountEffects: true,
    clientModules: ["@/components/director/planning-card", "@/components/director/pitch-look-board", "@/components/storyboard/direction-status", "@/components/run-live-status"],
  });
  t.after(() => runtime.dispose());
  const { PlanningCard } = await runtime.load("@/components/director/planning-card");
  const Harness = () => ({ type: PlanningCard, props: { project, characters: [], focus: "board", staleSketchPanelIds: [],
    onProjectUpdated: () => {}, onBoardChanged: () => {}, onStaleIdsChanged: () => {}, onNavigate: () => {}, onPlanningChanged: () => {} }, key: null });
  const steps = () => renderedNodes(runtime.render(Harness, {}), (node) => node.props["aria-label"] === "From the board")[0];
  async function until(pattern) {
    for (let tick = 0; tick < 400; tick += 1) {
      steps();
      await runtime.flushEffects();
      if (pattern.test(flat(steps()))) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.match(flat(steps()), pattern);
  }
  steps();
  await runtime.flushEffects();
  return { seen, steps, until };
}

test("on the Spark the board's bind names the still model its picker shows, klein base by default, and the card settings when chosen; the 5090 shows no picker and names none", async (t) => {
  await withProfile("dgx-spark", async () => {
    const project = await plannedBoardProject();
    const card = await mountBoardSteps(t, project);
    await card.until(/Still model the bound shots draw with/);
    const picker = () => renderedNodes(card.steps(), (node) => node.props["aria-label"] === "Still model for the bound stills")[0];
    assert.deepEqual(renderedNodes(picker(), (node) => node.type === "option").map((node) => node.props.value), ["flux2-klein", BASE, CARD]);
    assert.equal(picker().props.value, BASE, "the Director's default is what the picker starts on");
    await picker().props.onChange({ target: { value: CARD } });
    await card.until(/card settings/);
    await clickRendered(renderedButton(card.steps(), "Bind stills from the board"));
    await card.until(/\d+ bound · \d+ already bound · \d+ skipped · \d+ refused/);
    assert.deepEqual(card.seen.filter((call) => call.method === "POST" && call.path.endsWith("/director/stills/bind")).map((call) => call.body), [{ stillEngine: CARD }]);
    /* The real route ran: the panel has no drawing yet, so its shot is refused by name rather than bound. */
    assert.match(flat(card.steps()), /no drawing yet/);
    await store.deleteProject(project.id);
  });
  await withProfile("rtx5090", async () => {
    const on5090 = await plannedBoardProject();
    const card = await mountBoardSteps(t, on5090);
    await card.until(/Bind stills from the board/);
    assert.equal(renderedNodes(card.steps(), (node) => node.props["aria-label"] === "Still model for the bound stills").length, 0, "no choice where this machine draws with no klein");
    await clickRendered(renderedButton(card.steps(), "Bind stills from the board"));
    await card.until(/\d+ bound · \d+ already bound · \d+ skipped · \d+ refused/);
    assert.deepEqual(card.seen.filter((call) => call.method === "POST" && call.path.endsWith("/director/stills/bind")).map((call) => call.body), [{}]);
    await store.deleteProject(on5090.id);
  });
});

test("the bind route refuses a still model it does not know, and one this machine cannot draw with, before anything binds", async () => {
  const project = await plannedBoardProject();
  const post = (body) => bindRoute.POST(new Request(`http://local/api/projects/${project.id}/director/stills/bind`, { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId: project.id }) });
  const unknown = await post({ stillEngine: "dall-e" });
  assert.equal(unknown.status, 400);
  const offMachine = await withProfile("rtx5090", () => post({ stillEngine: CARD }));
  assert.equal(offMachine.status, 409, "the 5090 cannot draw the card settings");
  assert.match((await offMachine.json()).error, /runs only on the DGX Spark/);
  assert.equal((await store.getProject(project.id)).shots[0].stillDirection ?? null, null, "nothing was bound");
  const choices = await withProfile("rtx5090", async () => (await bindRoute.GET()).json());
  assert.deepEqual(choices, { engines: [], defaultEngine: null });
  const sparkChoices = await withProfile("dgx-spark", async () => (await bindRoute.GET()).json());
  assert.deepEqual(sparkChoices.engines.map((engine) => engine.id), ["flux2-klein", BASE, CARD]);
  assert.equal(sparkChoices.defaultEngine, BASE);
  await store.deleteProject(project.id);
});
