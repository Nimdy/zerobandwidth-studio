/**
 * THE CONCEPT LANE (#118): a world concept on the board, drawn once from its
 * own four blocks through a receipted z-image Run. Held: the prompt is the
 * four blocks and nothing else, the digest follows the blocks and the seed
 * and ignores the reasoning, a payload round-trips its own assertion and a
 * tampered one is refused, the board replaces its worlds as a set and
 * refuses to while one is being drawn, and claim, adopt and fail move the
 * concept exactly as they move a panel.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "concept-lane-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const contract = await import("@/lib/projects/storyboard-concept-contract");
const lane = await import("@/lib/projects/storyboard-concept-workflow-package-contract");
const store = await import("@/lib/projects/store");
const { STORYBOARD_CONCEPT_WIDTH, STORYBOARD_CONCEPT_HEIGHT } = await import("@/lib/projects/storyboard-board-types");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const WORLD = {
  title: "Silent Architecture",
  tags: ["Futuristic Architecture", "AI-Generated System", "Early Dawn", "Aerial View"],
  target: ["interlocking crystalline structures", "smooth geometric towers", "dew-covered surfaces"],
  design: "A vast, unbroken landscape of perfectly aligned crystalline towers rises in precise geometric sequences. Each structure pulses with soft internal light, forming a network of intersecting lattices that follow a repeating mathematical pattern under early dawn light.",
  style: ["ultra-wide aerial view from high altitude", "cool blue and silver lighting", "level horizon, no camera tilt"],
  thinking: "A world born of pure algorithmic intention.",
  angle: "the most faithful reading",
  words: "a high tech world designed by AI and robots",
};
const REF = (filename) => ({ filename, subfolder: "x", type: "output" });

test("the prompt is the four blocks and the digest follows the blocks and the seed, never the reasoning", () => {
  const concept = { id: "c1", ...WORLD, seed: 7 };
  const prompt = contract.storyboardConceptPrompt(concept);
  assert.equal(prompt.split("\n").length, 4);
  assert.match(prompt, /^\[Tags\]: Futuristic Architecture, /);
  assert.match(prompt, /\n\[Target\]: interlocking crystalline structures, /);
  assert.match(prompt, /\n\[Design\]: A vast, unbroken landscape/);
  assert.match(prompt, /\n\[Style\]: ultra-wide aerial view/);
  assert.doesNotMatch(prompt, /algorithmic intention/, "the thinking is for the artist, not the image lane");
  const sha = (c) => contract.storyboardConceptSourceSha256(contract.storyboardConceptSourceSnapshot("proj", c));
  assert.equal(sha(concept), sha({ ...concept, thinking: "other thoughts", title: "Other" }), "reasoning and title are outside the digest");
  assert.notEqual(sha(concept), sha({ ...concept, seed: 8 }));
  assert.notEqual(sha(concept), sha({ ...concept, design: `${concept.design} And more.` }));
  assert.notEqual(sha(concept), sha({ ...concept, style: [...concept.style, "film grain"] }));
  const snap = contract.storyboardConceptSourceSnapshot("proj", concept);
  assert.equal(snap.width, STORYBOARD_CONCEPT_WIDTH);
  assert.equal(snap.height, STORYBOARD_CONCEPT_HEIGHT);
});

test("a payload round-trips its own assertion, and a tampered prompt, seed, raster or prefix is refused", () => {
  const concept = { id: "11111111-1111-4111-8111-111111111111", ...WORLD, seed: 424242 };
  const payload = lane.createStoryboardConceptPreviewPayload({ projectId: "22222222-2222-4222-8222-222222222222", concept });
  assert.equal(payload.resource.type, "storyboard-concept");
  assert.equal(payload.resource.id, concept.id);
  assert.deepEqual(payload.intent, {});
  assert.deepEqual(lane.assertStoryboardConceptPreviewPayload(structuredClone(payload)), payload, "a payload survives its own assertion unchanged");
  const bound = (id) => payload.bindings.find((b) => b.slotId === id).value;
  assert.equal(bound("prompt"), contract.storyboardConceptPrompt(concept));
  assert.equal(bound("seed"), 424242);
  assert.equal(bound("outputPrefix"), `storyboard/22222222-2222-4222-8222-222222222222/concepts/${concept.id}`);
  const tamper = (mutate) => {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(() => lane.assertStoryboardConceptPreviewPayload(copy), lane.StoryboardConceptContractError);
  };
  tamper((p) => { p.bindings.find((b) => b.slotId === "prompt").value += " extra"; });
  tamper((p) => { p.bindings.find((b) => b.slotId === "seed").value = 1; });
  tamper((p) => { p.bindings.find((b) => b.slotId === "width").value = 1024; });
  tamper((p) => { p.bindings.find((b) => b.slotId === "outputPrefix").value = "elsewhere"; });
  tamper((p) => { p.resource.sourceSnapshot.design = "changed"; });
  tamper((p) => { p.intent = { seed: 1 }; });
  assert.throws(() => lane.createStoryboardConceptPreviewPayload({ projectId: "../etc", concept }), lane.StoryboardConceptContractError, "an unsafe id never reaches an output prefix");
  assert.throws(() => lane.createStoryboardConceptPreviewPayload({ projectId: "p", concept: { ...concept, seed: -1 } }), lane.StoryboardConceptContractError);
  assert.equal(lane.parseStoryboardConceptPreviewRequest("").constructor, Object);
  assert.throws(() => lane.parseStoryboardConceptPreviewRequest('{"seed": 3}'), lane.StoryboardConceptContractError, "a concept preview takes no settings");
});

test("the board replaces its worlds as a set, and refuses to while one is being drawn", async () => {
  const project = await store.createProject({ name: "Concepts" });
  await store.createStoryboardBoard(project.id, "Board");
  const first = await store.setStoryboardConcepts(project.id, [WORLD, { ...WORLD, title: "Second" }]);
  assert.equal(first.concepts.length, 2);
  assert.ok(first.concepts.every((c) => c.art === null && c.artRunId === null && Number.isInteger(c.seed)));
  assert.equal(first.concepts[0].words, WORLD.words);
  const second = await store.setStoryboardConcepts(project.id, [{ ...WORLD, title: "Only" }]);
  assert.deepEqual(second.concepts.map((c) => c.title), ["Only"], "replaced as a set");
  const concept = second.concepts[0];
  const sha = contract.storyboardConceptSourceSha256(contract.storyboardConceptSourceSnapshot(project.id, concept));
  const claimed = await store.claimStoryboardConceptRender(project.id, concept.id, "run-1", sha);
  assert.equal(claimed.outcome, "claimed");
  await assert.rejects(store.setStoryboardConcepts(project.id, [WORLD]), /being drawn right now/, "a world in flight cannot be replaced under the worker");
  await assert.rejects(store.setStoryboardConcepts(project.id, Array(7).fill(WORLD)), /at most 6/);
});

test("claim, adopt and fail move a concept the way they move a panel: ownership, digest and staleness all checked", async () => {
  const project = await store.createProject({ name: "Concept runs" });
  await store.createStoryboardBoard(project.id, "Board");
  const board = await store.setStoryboardConcepts(project.id, [WORLD]);
  const concept = board.concepts[0];
  const sha = contract.storyboardConceptSourceSha256(contract.storyboardConceptSourceSnapshot(project.id, concept));
  const wrongSha = "f".repeat(64);

  assert.equal((await store.claimStoryboardConceptRender(project.id, "nope", "run-1", sha)).outcome, "missing");
  assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, "run-1", wrongSha)).outcome, "diverged");
  assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, "run-1", sha)).outcome, "claimed");
  assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, "run-1", sha)).outcome, "already-owned");
  assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, "run-2", sha)).outcome, "busy");

  const art = { ref: REF("c.png"), width: STORYBOARD_CONCEPT_WIDTH, height: STORYBOARD_CONCEPT_HEIGHT };
  assert.equal((await store.adoptStoryboardConceptRender(project.id, concept.id, "run-2", sha, art)).outcome, "stale", "another run cannot adopt onto a claimed concept");
  const adopted = await store.adoptStoryboardConceptRender(project.id, concept.id, "run-1", sha, art);
  assert.equal(adopted.outcome, "adopted");
  assert.equal(adopted.concept.art.runId, "run-1");
  assert.equal(adopted.concept.art.sourceSha256, sha);
  assert.equal(adopted.concept.artRunId, null);
  assert.equal((await store.adoptStoryboardConceptRender(project.id, concept.id, "run-1", sha, art)).outcome, "already-adopted");

  const again = await store.claimStoryboardConceptRender(project.id, concept.id, "run-3", sha);
  assert.equal(again.outcome, "claimed");
  const failed = await store.failStoryboardConceptRender(project.id, concept.id, "run-3", "CUDA out of memory");
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.concept.renderError, "CUDA out of memory");
  assert.equal(failed.concept.artRunId, null);
  assert.equal(failed.concept.art.runId, "run-1", "the earlier picture survives a later failure");
  assert.equal((await store.failStoryboardConceptRender(project.id, concept.id, "run-3", "again")).outcome, "already-failed");
  assert.equal((await store.failStoryboardConceptRender(project.id, concept.id, "run-9", "x")).outcome, "stale");
});

test("the ledger's admission trigger admits a concept Run in project scope, and refuses it anywhere else", async () => {
  /*
   * The cockpit_jobs schema carries a trigger that knows every project-scoped
   * resource type by name; a type it does not know must be library-scoped or
   * the INSERT aborts with "malformed Workflow Package Run admission" -- which
   * is exactly how the first live admission of this lane died on 2026-09-02.
   * This holds the branch against the real trigger on a sandbox database.
   */
  const jobs = await import("@/lib/projects/gpu-job-store");
  const project = await store.createProject({ name: "Concept trigger" });
  await store.createStoryboardBoard(project.id, "Board");
  const board = await store.setStoryboardConcepts(project.id, [WORLD, { ...WORLD, title: "Second" }, { ...WORLD, title: "Third" }]);
  const [first, second, third] = board.concepts;
  const payloadFor = (concept) => structuredClone(lane.createStoryboardConceptPreviewPayload({ projectId: project.id, concept }));
  const job = jobs.createWorkflowPackageJobAdmitting({
    resourceType: "storyboard-concept",
    resourceId: first.id,
    projectId: project.id,
    payload: payloadFor(first),
  });
  assert.equal(job.status, "admitting");
  assert.equal(job.resourceType, "storyboard-concept");
  assert.equal(job.projectId, project.id);
  /* Each refusal on its own concept, so the one-active-Run-per-resource rule does not fire first. */
  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({ resourceType: "storyboard-concept", resourceId: second.id, payload: payloadFor(second) }),
    /malformed Workflow Package Run admission/,
    "a concept is a project's, never the library's",
  );
  assert.throws(
    () => jobs.createWorkflowPackageJobAdmitting({ resourceType: "storyboard-concept", resourceId: "another", projectId: project.id, payload: payloadFor(third) }),
    /malformed Workflow Package Run admission/,
    "the payload's concept must be the Run's resource",
  );
});

test("a concept can be drawn by FLUX.2 klein under its own Recipe, and every Z-Image concept's snapshot and digest stay exactly as they were (2026-09-15)", async () => {
  const { createHash } = await import("node:crypto");
  const klein = await import("@/lib/comfy/flux2-klein-4b");
  const concept = { id: "c1", ...WORLD, seed: 7 };
  const zimage = contract.storyboardConceptSourceSnapshot("proj", concept);
  assert.deepEqual(Object.keys(zimage), ["projectId", "conceptId", "composedPrompt", "seed", "width", "height"], "a Z-Image concept keeps its six keys");
  const original = createHash("sha256").update(JSON.stringify({ projectId: "proj", conceptId: "c1", composedPrompt: zimage.composedPrompt, seed: 7, width: STORYBOARD_CONCEPT_WIDTH, height: STORYBOARD_CONCEPT_HEIGHT })).digest("hex");
  assert.equal(contract.storyboardConceptSourceSha256(zimage), original, "and the digest every earlier receipt carries");
  assert.equal(contract.storyboardConceptSourceSha256(contract.storyboardConceptSourceSnapshot("proj", { ...concept, engine: "z-image-turbo" })), original, "naming Z-Image changes nothing");

  const drawnByKlein = { ...concept, engine: "flux2-klein" };
  const payload = lane.createStoryboardConceptPreviewPayload({ projectId: "proj", concept: drawnByKlein });
  assert.deepEqual([payload.package.artifactId, payload.package.expectedRevisionId], [klein.FLUX2_KLEIN_4B_PACKAGE_ID, klein.FLUX2_KLEIN_4B_PACKAGE_REVISION]);
  assert.deepEqual(payload.recipe, { id: lane.STORYBOARD_CONCEPT_KLEIN_RECIPE_ID, version: lane.STORYBOARD_CONCEPT_KLEIN_RECIPE_VERSION });
  assert.equal(payload.modelManifest.manifestSha256, klein.FLUX2_KLEIN_4B_MODEL_MANIFEST.manifestSha256);
  assert.deepEqual([payload.resource.sourceSnapshot.engine, payload.resource.sourceSnapshot.packageRevision], ["flux2-klein", klein.FLUX2_KLEIN_4B_PACKAGE_REVISION]);
  assert.notEqual(payload.resource.sourceSha256, original, "the engine is inside the klein concept's digest");
  assert.deepEqual(lane.storyboardConceptPackageFor(drawnByKlein), { artifactId: klein.FLUX2_KLEIN_4B_PACKAGE_ID, expectedRevisionId: klein.FLUX2_KLEIN_4B_PACKAGE_REVISION });

  const zPayload = lane.createStoryboardConceptPreviewPayload({ projectId: "proj", concept });
  assert.throws(() => lane.assertStoryboardConceptPreviewPayload({ ...payload, modelManifest: zPayload.modelManifest }), /unsupported/, "a klein snapshot under the Z-Image manifest is refused");
  assert.throws(() => lane.assertStoryboardConceptPreviewPayload({ ...zPayload, package: payload.package }), /unsupported/, "a Z-Image snapshot under the klein package is refused");
  const stripped = structuredClone(payload);
  delete stripped.resource.sourceSnapshot.packageRevision;
  assert.throws(() => lane.assertStoryboardConceptPreviewPayload(stripped), /malformed/);

  const server = await import("@/lib/projects/storyboard-concept-workflow-package-server");
  let compiled = null;
  const deps = { getBoard: async () => ({ concepts: [drawnByKlein] }), activeJob: () => null, latestJob: () => null, compile: async (request) => { compiled = request; throw new Error("stop here"); } };
  await assert.rejects(server.admitStoryboardConceptPreview({ projectId: "proj", conceptId: "c1" }, { ...deps, hardwareProfileId: () => "rtx5090" }), (error) => error.status === 409 && /runs only on/.test(error.message));
  assert.equal(compiled, null, "refused before anything compiles");
  await assert.rejects(server.admitStoryboardConceptPreview({ projectId: "proj", conceptId: "c1" }, { ...deps, hardwareProfileId: () => "dgx-spark" }), /unavailable/);
  assert.equal(compiled.artifactId, klein.FLUX2_KLEIN_4B_PACKAGE_ID, "on the Spark it compiles the klein package");
});

test("a pitch proof is a concept like any other to the lane: what it is for stays outside its snapshot, so every earlier concept's digest is untouched (2026-09-25)", async () => {
  const { createHash } = await import("node:crypto");
  const concept = { id: "c1", ...WORLD, seed: 7 };
  const original = createHash("sha256").update(JSON.stringify({ projectId: "proj", conceptId: "c1", composedPrompt: contract.storyboardConceptPrompt(concept), seed: 7, width: STORYBOARD_CONCEPT_WIDTH, height: STORYBOARD_CONCEPT_HEIGHT })).digest("hex");
  const sha = (c) => contract.storyboardConceptSourceSha256(contract.storyboardConceptSourceSnapshot("proj", c));
  assert.equal(sha(concept), original, "a concept written without the new fields keeps its exact digest");
  const proof = { ...concept, role: "pitch", pitchLetter: "B", pitchFrameIndex: 2, castingCardId: null };
  assert.deepEqual(Object.keys(contract.storyboardConceptSourceSnapshot("proj", proof)), ["projectId", "conceptId", "composedPrompt", "seed", "width", "height"], "a Z-Image proof's snapshot has the six keys");
  assert.equal(sha(proof), original, "its role, letter and frame never enter the digest");
  assert.equal(sha({ ...proof, pitchLetter: "C", pitchFrameIndex: 0 }), original);
  const klein = contract.storyboardConceptSourceSnapshot("proj", { ...proof, engine: "flux2-klein" });
  assert.deepEqual(Object.keys(klein).sort(), ["composedPrompt", "conceptId", "engine", "height", "packageRevision", "projectId", "seed", "width"], "a klein proof's has the eight");
  assert.equal(lane.createStoryboardConceptPreviewPayload({ projectId: "proj", concept: proof }).resource.sourceSha256, original, "and the payload the lane admits carries the same digest");
});

/*
 * THE STATUS WINDOW'S FACTS (owner, 2026-09-15: "we cannot leave the user
 * guessing"). The projection a key frame's status reads carries its Run's
 * ledger status and times, and while it waits, how many GPU jobs are ahead in
 * the one-at-a-time ledger: whatever holds the card and every GPU job queued
 * before it. A CPU job, a batch parent and a job queued after it are not ahead.
 */
test("a queued concept's projection says its Run's times and the GPU jobs ahead of it; a drawing one says when it started", async () => {
  const server = await import("@/lib/projects/storyboard-concept-workflow-package-server");
  const concept = { id: "c1", art: null, artRunId: "run-mine", renderError: null };
  const job = (id, over) => ({ id, kind: "workflow-package", jobClass: "gpu", status: "queued", parentId: null, promptId: null, createdAt: "2026-09-15T10:00:05.000Z", startedAt: null, finishedAt: null, ...over });
  const mine = job("run-mine", { createdAt: "2026-09-15T10:00:05.000Z" });
  const ledger = [
    job("holding", { status: "running", createdAt: "2026-09-15T09:59:00.000Z", startedAt: "2026-09-15T09:59:01.000Z" }),
    job("batch", { kind: "render-batch", status: "running", createdAt: "2026-09-15T09:58:00.000Z" }),
    job("describer", { kind: "character-description", jobClass: "cpu", createdAt: "2026-09-15T09:59:30.000Z" }),
    job("earlier", { createdAt: "2026-09-15T10:00:01.000Z" }),
    mine,
    job("later", { createdAt: "2026-09-15T10:00:09.000Z" }),
  ];
  const deps = { getBoard: async () => ({ concepts: [concept] }), activeJob: () => mine, latestJob: () => mine, activeGpuJobs: () => ledger };
  const queued = await server.projectStoryboardConceptPreview("proj", "c1", deps);
  assert.equal(queued.phase, "queued");
  assert.deepEqual(queued.waiting, { ahead: 2, rendering: true }, "the running Run and the one queued before; not the batch parent, the CPU job or the one after");
  assert.deepEqual(queued.run, { id: "run-mine", promptId: null, status: "queued", createdAt: "2026-09-15T10:00:05.000Z", startedAt: null, finishedAt: null });

  const drawing = { ...mine, status: "running", promptId: "prompt-mine", startedAt: "2026-09-15T10:01:00.000Z" };
  const rendering = await server.projectStoryboardConceptPreview("proj", "c1", { ...deps, activeJob: () => drawing, latestJob: () => drawing });
  assert.equal(rendering.phase, "rendering");
  assert.equal(rendering.waiting, null, "a drawing Run waits for nothing");
  assert.equal(rendering.run.startedAt, "2026-09-15T10:01:00.000Z");
  assert.equal(rendering.run.promptId, "prompt-mine", "the prompt the live feed follows");

  const idle = await server.projectStoryboardConceptPreview("proj", "c1", { ...deps, activeJob: () => null, latestJob: () => null, activeGpuJobs: () => { throw new Error("an idle concept never reads the ledger"); } });
  assert.equal(idle.run, null);
  assert.equal(idle.waiting, null);
});
