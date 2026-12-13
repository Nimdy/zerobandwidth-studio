/**
 * WHICH MODEL DRAWS THE STILL (#165): the klein arm of the still comparison.
 * Held here: a Shot with no still model admits exactly the version 1 payload it
 * always did; a FLUX.2 klein model writes a version 2 snapshot naming it and
 * binds the SAME instruction and the SAME ordered image selectors on the klein
 * package for the image count, so only the package differs; the version and
 * the model cannot be mixed or dropped; a klein model is refused off the Spark
 * when it is chosen, before admission compiles or stages anything, and before
 * the worker prepares the GPU; and the shot editor offers it only where the
 * still-direction read lists it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import * as C from "@/lib/projects/project-keyframe-artist-workflow-package-contract";
import * as U from "@/lib/projects/project-keyframe-workflow-package-union";
import * as E from "@/lib/projects/still-engine";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import { admitProjectKeyframeArtistWorkflowPackage } from "@/lib/projects/project-keyframe-artist-workflow-package-server";
import { getJob } from "@/lib/projects/gpu-job-store";
import { readWorkflowPackageRuntimeCheckpoint } from "@/lib/receipts/workflow-package-runtime";
import { resetRuntimePolicyCache } from "@/lib/system/hardware/profiles";
import { PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER as ADAPTER } from "@/lib/projects/workflow-package-resource-adapter";
import { readHostScope, templateModelRequirements } from "../scripts/doctor-template-models.mjs";
import * as store from "@/lib/projects/store";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const shotRoute = await import("@/app/api/projects/[projectId]/shots/[shotId]/route");

const REPO = path.resolve(import.meta.dirname, "..");
const RUN = "51111111-1111-4111-8111-111111111111";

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

function direction(inputs) {
  const content = { version: 1, exactInstruction: "Image 1 is the being. Image 2 is the courtyard. Keep both exactly.", inputs,
    treatment: { mode: "custom", text: "Cel animation" }, compositionText: "courtyard", subjectText: "" };
  return { ...content, revision: stableJsonSha256(content), acceptedAt: "2026-09-14T00:00:00.000Z" };
}
/* The courtyard shape: the composition image is Image 1 when there is one, the identity after it. */
function input(index) {
  return { role: index === 1 ? "composition" : "identity", origin: index === 1 ? { kind: "drawing", panelId: "p1", runId: "drawing-run" } : { kind: "character", characterId: "c1", view: "source" },
    ref: { filename: `source-${index}.png`, subfolder: "art", type: "output" }, sha256: String(index).repeat(64), byteLength: index * 20 };
}
/* The Shot's own snapshot (model included), with the chosen inputs swapped into its direction, as the contract test does. */
function shotWith(inputs, stillEngine) {
  const project = mkProject([{ ...mkShot({ id: "s1", index: 1 }), stillDirection: direction([]), ...(stillEngine !== undefined ? { stillEngine } : {}) }]);
  return C.parseProjectKeyframeArtistSourceSnapshot({ ...C.createProjectKeyframeArtistSourceSnapshot(project, project.shots[0]), direction: direction(inputs) });
}

test("the klein still packages are pinned, share the Qwen fork's slot ids and input roles, and are Spark-only for Doctor", async () => {
  const scope = readHostScope(path.join(REPO, "lib/system/hardware/workflow-hosts.json"));
  const qwenTwo = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "qwen-image-edit-2511-project-keyframe-two-reference");
  for (const id of ["flux2-klein-4b-edit", "flux2-klein-4b-edit-two-reference", "flux2-klein-base-4b-edit", "flux2-klein-base-4b-edit-two-reference"]) {
    const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
    assert.ok(entry, `${id} is catalogued`);
    const raw = await fs.readFile(path.join(REPO, "templates", entry.relativePath));
    assert.equal(createHash("sha256").update(raw).digest("hex"), entry.expectedRawSha256);
    const graph = JSON.parse(raw.toString("utf8"));
    for (const node of Object.values(graph).filter((n) => n.class_type === "CLIPTextEncode")) assert.equal(node.inputs.text, "", `${id}: no text in the graph`);
    const two = id.endsWith("two-reference");
    assert.equal(Object.values(graph).filter((n) => n.class_type === "ReferenceLatent").length, two ? 4 : 2, "each image conditions the positive and the negative");
    assert.deepEqual(entry.declaredArtifacts.filter((a) => a.direction === "input").map((a) => [a.id, a.slotId]),
      two ? qwenTwo.declaredArtifacts.filter((a) => a.direction === "input").map((a) => [a.id, a.slotId]) : [["source-image", "referenceImage"]]);
    assert.deepEqual(scope.get(entry.relativePath), ["dgx-spark"]);
  }
  const on5090 = templateModelRequirements({ templatesDir: path.join(REPO, "templates"), hostScope: scope, hostId: "rtx5090" });
  assert.ok(on5090.elsewhere.has("flux-2-klein-4b.safetensors") && on5090.elsewhere.has("flux2-vae.safetensors"));
});

test("a Shot with no still model admits the version 1 payload it always did; null is the same default", () => {
  for (const inputs of [[], [input(1)], [input(1), input(2)]]) {
    const absent = shotWith(inputs);
    const cleared = shotWith(inputs, null);
    assert.equal(absent.version, 1);
    assert.equal("engine" in absent, false);
    assert.equal(C.projectKeyframeArtistSourceSha256(cleared), C.projectKeyframeArtistSourceSha256(absent));
    const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: absent });
    assert.equal(payload.recipe.version, "1");
    assert.equal(payload.package.artifactId, inputs.length === 0 ? "z-image-turbo" : inputs.length === 1 ? "qwen-image-edit-2511-project-keyframe" : "qwen-image-edit-2511-project-keyframe-two-reference");
    assert.equal(payload.engine, inputs.length ? "qwen-image-edit" : "z-image");
  }
});

test("a klein still binds the same instruction and ordered image selectors on klein's package for the image count; only the package differs", async () => {
  const expected = { "flux2-klein": ["flux2-klein-4b", "flux2-klein-4b-edit", "flux2-klein-4b-edit-two-reference"], "flux2-klein-base": ["flux2-klein-base-4b", "flux2-klein-base-4b-edit", "flux2-klein-base-4b-edit-two-reference"] };
  for (const engine of ["flux2-klein", "flux2-klein-base"]) {
    for (const inputs of [[], [input(1)], [input(1), input(2)]]) {
      const source = shotWith(inputs, engine);
      assert.equal(source.version, 2);
      assert.equal(source.engine, engine);
      const payload = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source });
      const qwen = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: shotWith(inputs) });
      assert.equal(payload.package.artifactId, expected[engine][inputs.length]);
      assert.equal(payload.recipe.version, "2");
      assert.equal(payload.engine, "z-image");
      assert.deepEqual(payload.bindings, qwen.bindings, "the same slot ids and the same values: instruction, selectors, seed, raster, prefix");
      assert.deepEqual(payload.intent, qwen.intent);
      assert.notEqual(payload.resource.sourceSha256, qwen.resource.sourceSha256, "the model is inside the source sha");
      for (const [i, chosen] of inputs.entries()) {
        assert.equal(payload.bindings.find((b) => b.slotId === (i ? "secondReferenceImage" : "referenceImage")).value,
          planWorkflowPackageRunInputLocator({ runId: RUN, role: i ? "second-source-image" : "source-image", ordinal: 0, sha256: chosen.sha256, extension: "png" }).selector);
      }
      const compiled = await compileWorkflowPackage({ ...payload.package, bindings: payload.bindings });
      for (const slot of compiled.receipt.slots) {
        let value = compiled.workflow;
        for (const key of slot.path) value = value[key];
        assert.equal(value, payload.bindings.find((b) => b.slotId === slot.name).value, `${payload.package.artifactId}: ${slot.name} reaches the graph`);
      }
      assert.deepEqual(U.projectKeyframeWorkflowPackageSourceIdentity(payload), { kind: "artist-intent", projectId: source.projectId, shotId: source.shotId });
    }
  }
  assert.notEqual(C.projectKeyframeArtistSourceSha256(shotWith([input(1)], "flux2-klein")), C.projectKeyframeArtistSourceSha256(shotWith([input(1)], "flux2-klein-base")));
});

test("the version and the model cannot be mixed, dropped or invented", () => {
  const klein = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: shotWith([input(1)], "flux2-klein") });
  const dropped = structuredClone(klein);
  const { engine: _engine, ...rest } = dropped.resource.sourceSnapshot;
  dropped.resource.sourceSnapshot = { ...rest, version: 1 };
  assert.throws(() => U.assertProjectKeyframeWorkflowPackagePayload(dropped), /payload differs/, "a klein payload relabelled as version 1 is not the default payload");
  const invented = structuredClone(klein);
  invented.resource.sourceSnapshot = { ...invented.resource.sourceSnapshot, engine: "dall-e" };
  assert.throws(() => U.assertProjectKeyframeWorkflowPackagePayload(invented), /invalid source/);
  const qwenPackage = structuredClone(klein);
  qwenPackage.package = { artifactId: "qwen-image-edit-2511-project-keyframe", expectedRevisionId: C.projectKeyframeArtistPackageFor(shotWith([input(1)])).expectedRevisionId };
  assert.throws(() => U.assertProjectKeyframeWorkflowPackagePayload(qwenPackage), /payload differs/);
  const v1WithEngineKey = structuredClone(C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: shotWith([input(1)]) }));
  v1WithEngineKey.resource.sourceSnapshot = { ...v1WithEngineKey.resource.sourceSnapshot, engine: "flux2-klein" };
  assert.throws(() => U.assertProjectKeyframeWorkflowPackagePayload(v1WithEngineKey), /invalid source/);
  const wrongRecipe = structuredClone(klein);
  wrongRecipe.recipe = { ...wrongRecipe.recipe, version: "1" };
  assert.throws(() => U.assertProjectKeyframeWorkflowPackagePayload(wrongRecipe), /payload differs/);
});

test("only the Spark offers the klein still models", () => {
  assert.deepEqual(E.stillEnginesOn("rtx5090"), []);
  assert.deepEqual(E.stillEnginesOn("dgx-spark"), ["flux2-klein", "flux2-klein-base", "flux2-klein-base-card"]);
  for (const machine of ["rtx5090", "generic-nvidia", null]) assert.match(E.stillEngineHardwareRefusal("flux2-klein-base", machine) ?? "", /only on the DGX Spark/);
  assert.equal(E.stillEngineHardwareRefusal(undefined, "rtx5090"), null, "the default draws everywhere");
  assert.equal(E.stillEngineHardwareRefusal(null, "rtx5090"), null);
});

test("the Shot PATCH refuses a klein still model on the 5090 and writes nothing, saves it on the Spark, and lets the 5090 clear or keep it", async () => {
  const project = await store.createProject({ name: `Still model ${randomUUID().slice(0, 8)}` });
  const shot = await store.addShot(project.id, { label: "s", prompt: "a shot" });
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const before = await fs.readFile(dbFile, "utf8");
  const patch = (body) => shotRoute.PATCH(new Request(`http://local/api/projects/${project.id}/shots/${shot.id}`, { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) });
  const refused = await patch({ stillEngine: "flux2-klein" });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /"FLUX.2 klein 4B" runs only on the DGX Spark/);
  assert.equal(await fs.readFile(dbFile, "utf8"), before, "nothing is written");
  assert.equal((await patch({ stillEngine: "dall-e" })).status, 400);
  const saved = await withProfile("dgx-spark", () => patch({ stillEngine: "flux2-klein" }));
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).shot.stillEngine, "flux2-klein");
  assert.equal((await patch({ stillEngine: "flux2-klein", label: "renamed" })).status, 200, "re-saving the stored model is not a new choice");
  const cleared = await patch({ stillEngine: null });
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).shot.stillEngine, null);
});

async function imageProject(stillEngine) {
  const project = mkProject([{ ...mkShot({ id: `still-${randomUUID().slice(0, 8)}`, index: 1 }), stillEngine }], { id: `still-engine-${randomUUID()}` });
  const shot = project.shots[0];
  const inputs = [];
  project.castDescriptors = {};
  shot.castMemberIds = ["c1", "c2"];
  for (const characterId of shot.castMemberIds) {
    const bytes = Buffer.from(`still engine source ${project.id}/${characterId}`);
    const artifact = { filename: `${project.id}-${characterId}.png`, subfolder: "", type: "output" };
    await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, artifact.filename), bytes);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    inputs.push({ role: "identity", origin: { kind: "character", characterId, view: "source" }, ref: artifact, sha256, byteLength: bytes.length });
    project.castDescriptors[characterId] = { name: characterId, description: "Artist's subject", image: artifact, turnarounds: [],
      sourceArtifact: { ref: artifact, artifactId: `sha256:${sha256}`, artifactSha256: sha256, byteLength: bytes.length, provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-14T00:00:00.000Z" } };
  }
  shot.stillDirection = direction(inputs);
  return project;
}

test("admission refuses a klein still off the Spark before compiling or staging; on the Spark it freezes both images onto klein's two-image package", async () => {
  const project = await imageProject("flux2-klein-base");
  const shotId = project.shots[0].id;
  const refusedRun = randomUUID();
  let compiled = 0;
  let staged = 0;
  const deps = (runId, profile) => ({
    getProject: async () => structuredClone(project), randomUuid: () => runId, hardwareProfileId: () => profile,
    compile: async (request) => { compiled++; return compileWorkflowPackage(request); },
    stageInput: async (request) => { staged++; const { stageWorkflowPackageRunInput } = await import("@/lib/projects/workflow-package-run-inputs"); return stageWorkflowPackageRunInput(request); },
    claimShot: async () => ({ outcome: "claimed", shot: project.shots[0] }), ensureWorker() {},
    project: async () => ({ runId, shot: project.shots[0], phase: "queued" }),
  });
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId }, deps(refusedRun, "rtx5090")),
    (error) => error.code === "source-conflict" && /FLUX.2 klein base 4B" runs only on the DGX Spark/.test(error.message));
  assert.equal(compiled, 0);
  assert.equal(staged, 0);
  assert.equal(getJob(refusedRun), null);

  const runId = randomUUID();
  await admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId }, deps(runId, "dgx-spark"));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.equal(job.payload.package.artifactId, "flux2-klein-base-4b-edit-two-reference");
  assert.equal(job.payload.recipe.version, "2");
  assert.equal(job.payload.engine, "z-image");
  const checkpoint = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  assert.equal(checkpoint.packageId, "flux2-klein-base-4b-edit-two-reference");
  assert.deepEqual(checkpoint.inputs.map((entry) => [entry.role, entry.identity.sha256]).sort(), project.shots[0].stillDirection.inputs.map((entry, i) => [i ? "second-source-image" : "source-image", entry.sha256]).sort());
  assert.equal(checkpoint.slots.find((slot) => slot.name === "prompt").expected, project.shots[0].stillDirection.exactInstruction);
});

test("the worker's last door: a klein still refuses to prepare the GPU off the Spark; the default still and the Spark prepare as before", async () => {
  const klein = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: shotWith([input(1)], "flux2-klein") });
  assert.throws(() => ADAPTER.enginePreparation(klein), /runs only on the DGX Spark/);
  assert.deepEqual(await withProfile("dgx-spark", () => ADAPTER.enginePreparation(klein)), { engine: "z-image", skipFree: false });
  const qwen = C.createProjectKeyframeArtistWorkflowPackagePayload({ runId: RUN, source: shotWith([input(1)]) });
  assert.deepEqual(ADAPTER.enginePreparation(qwen), { engine: "qwen-image-edit", skipFree: false });
});

test("the shot editor offers a still model only where the read lists one, keeps a stored one visible to clear, and saves it through the Shot PATCH", async (t) => {
  const shot = { ...mkShot({ keyframe: ref("art.png") }), keyframeRunId: null, castMemberIds: [] };
  const project = mkProject([shot]);
  /* The DEFAULT is now named per machine by the server, because the picker used to
   * print one frozen string offering "Qwen Image Edit" as the default even on the
   * Spark, which is scoped off every Qwen package. */
  const defaultFor = (profile) => ({ label: E.stillEngineDefaultLabel(profile), hint: E.stillEngineDefaultHint(profile) });
  const projection = (over = {}) => ({ project, shot, accepted: null, status: "unreviewed", reason: null, expected: "a".repeat(64),
    stillEngineDefault: defaultFor("rtx5090"),
    options: { identities: [], drawing: null, plate: null, projectTreatment: "" },
    draft: { version: 1, composition: { source: "words", text: "A room" }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: "A room" }, ...over });
  async function mount(read, shotProp = shot) {
    const requests = [];
    t.mock.method(globalThis, "fetch", async (url, options = {}) => {
      const call = { url: String(url), method: options.method ?? "GET", body: typeof options.body === "string" ? JSON.parse(options.body) : null };
      requests.push(call);
      if (call.method === "GET") return Response.json(read);
      return Response.json({ shot: { ...shotProp, stillEngine: call.body.stillEngine }, project });
    });
    const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/shot-creative-editor"] });
    t.after(() => runtime.dispose());
    const { ShotCreativeEditor } = await runtime.load("@/components/shot-creative-editor");
    const updated = [];
    const draw = () => runtime.render(ShotCreativeEditor, { project, shot: shotProp, onProjectUpdated: () => {}, onShotUpdated: (next) => updated.push(next) });
    draw(); await runtime.flushEffects();
    return { draw, requests, updated };
  }
  const select = (tree) => renderedNodes(tree, (node) => node.props["aria-label"] === "Still model");
  const on5090 = await mount(projection({ stillEngines: [] }));
  assert.equal(select(on5090.draw()).length, 0, "the 5090 shows no still model choice");
  const spark = await mount(projection({ stillEngines: ["flux2-klein", "flux2-klein-base"], stillEngineDefault: defaultFor("dgx-spark") }));
  const tree = spark.draw();
  /* THE SPARK MUST NOT OFFER QWEN BY NAME. Every Qwen package is scoped off it
   * (owner, 2026-09-23), so its default is Z-Image and words only -- and saying
   * "Qwen Image Edit" there was the picker promising a model the machine is
   * forbidden to run. */
  assert.deepEqual(renderedNodes(select(tree)[0], (node) => node.type === "option").map(renderedText), ["Z-Image (words only on this machine)", "FLUX.2 klein 4B", "FLUX.2 klein base 4B"]);
  await select(tree)[0].props.onChange({ target: { value: "flux2-klein" } });
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(spark.requests.filter((r) => r.method === "PATCH").map((r) => [r.url, r.body]), [[`/api/projects/${project.id}/shots/${shot.id}`, { stillEngine: "flux2-klein" }]]);
  assert.equal(spark.updated.at(-1).stillEngine, "flux2-klein");
  const stored = await mount(projection({ stillEngines: [] }), { ...shot, stillEngine: "flux2-klein" });
  const storedTree = stored.draw();
  assert.deepEqual(renderedNodes(select(storedTree)[0], (node) => node.type === "option").map(renderedText), ["Qwen Image Edit (Z-Image for words only)", "FLUX.2 klein 4B"], "a stored model stays visible off the Spark so it can be cleared");
  assert.match(renderedText(storedTree), /DGX Spark only, for the still comparison/);
});
