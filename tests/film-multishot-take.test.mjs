/**
 * SHOOT 2-4 SHOTS OF ONE SCENE AS ONE TAKE (2026-12-09, DGX Spark only). Held here: the plan places each next shot's
 * still after the one before by its lead-in, its slot and a 2.5 s spare stretch on the 8-frame grid (§8ee), so every
 * piece ends before the 2 s in which the model makes its change; it refuses by name anything but 2-4 consecutive Film
 * shots of one scene with a still, clip words and one frame rate, and a take past the model's 20 s; the paragraph is
 * each shot's own clip words joined by the vendor's cut sentence and nothing else; the payload binds exactly its
 * snapshot; off the Spark nothing is read; a real admission creates ONE Run scoped to the first shot and changes no
 * shot; the split waits for the Run to succeed, cuts each shot's piece once (held to the frames the take really has),
 * and never puts anything in the cut; a piece becomes its own shot's take only on the artist's press, and only when its
 * bytes are the ones the cut recorded from a proven take.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const REPO = path.resolve(import.meta.dirname, "..");
const M = await import("@/lib/projects/film-multishot");
const C = await import("@/lib/projects/film-multishot-take-contract");
const SERVER = await import("@/lib/projects/film-multishot-take-server");
const LAB_PKG = await import("@/lib/comfy/ltx25-lab-multishot-packages");
const store = await import("@/lib/projects/store");
const ingredients = await import("@/lib/projects/ingredients-store");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const HOSTS = await import("@/lib/system/hardware/workflow-hosts");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { SHOT_CLIP_EFFECT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER: ADAPTER } = await import("@/lib/projects/workflow-package-resource-adapter");
const { readWorkflowPackageRuntimeCheckpoint } = await import("@/lib/receipts/workflow-package-runtime");

const templatesDir = path.join(REPO, "templates");

async function withProfile(profileId, fn) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = profileId;
  resetRuntimePolicyCache();
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.COCKPIT_HARDWARE_PROFILE; else process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  }
}

/* ─────────────────────────────── the plan (pure) ─────────────────────────────── */

const row = (i, over = {}) => ({
  id: `s${i}`, index: i, label: `Beat ${i}`, prompt: `Still words ${i}.`, motionPrompt: `She crosses to door ${i}.`,
  durationSeconds: 4, fps: 24, width: 1920, height: 1088, status: "completed", sceneNumber: 2, film: { version: 1 },
  keyframe: { filename: `k${i}.png`, subfolder: "img/test", type: "output" }, ...over,
});
const graphFrames = (seconds, fps) => 1 + Math.floor((fps * seconds) / 8) * 8;

test("two 4 s shots: shot 1's still at frame 0, shot 2's after its lead-in, slot and 2.5 s spare on the 8-frame grid; each piece is its slot plus the handle", () => {
  const plan = M.planFilmMultishot([row(1), row(2)], ["s2", "s1"]);
  assert.deepEqual(plan.pieces.map((p) => [p.shotId, p.startFrame, p.inFrame, p.outFrame]), [["s1", 0, 14, 122], ["s2", 176, 179, 287]]);
  assert.equal(plan.frames, 297, "the last piece's end, 8 frames of margin, on the grid");
  assert.equal(plan.durationSeconds, 12.354167);
  assert.equal(graphFrames(plan.durationSeconds, 24), plan.frames, "the graph draws exactly the planned frames from the seconds it is asked for");
  assert.equal(plan.paragraph, "She crosses to door 1. A hard cut transitions to the next shot: She crosses to door 2.");
  assert.equal(M.FILM_MULTISHOT_RESULT_WORDS, "The take comes back as one candidate take per shot, each cut from its own part of the take. Nothing is put in the cut and no take is chosen: each shot's take stack offers its piece, and Use it there is the press.");
  assert.equal(M.filmMultishotStillLine(plan.pieces[1], 24), "02 · Beat 2: its still at frame 176 (7.33 s); its take is 4.50 s from 7.46 s.");
});

test("three shots fit in 20 s; four 4 s shots do not and are refused with the reason, never shortened", () => {
  const three = M.planFilmMultishot([row(1), row(2), row(3)], ["s1", "s2", "s3"]);
  assert.deepEqual(three.pieces.map((p) => p.startFrame), [0, 176, 352]);
  assert.deepEqual([three.pieces[2].inFrame, three.pieces[2].outFrame, three.frames], [355, 463, 473]);
  const four = M.planFilmMultishot([row(1), row(2), row(3), row(4)], ["s1", "s2", "s3", "s4"]);
  assert.match(four.refusal, /^These 4 shots need a 27 s take: .* The model makes at most 20 s in one take\. Shoot fewer shots together, or shorter ones\.$/);
});

test("every piece ends at least 2 s before the next still, where §8ee saw the change begin, and starts past the jump", () => {
  for (const seconds of [[3, 5.5], [2, 2, 2, 2], [3, 2, 4], [5.5, 2.25]]) {
    const shots = seconds.map((s, i) => row(i + 1, { durationSeconds: s }));
    const plan = M.planFilmMultishot(shots, shots.map((s) => s.id));
    assert.ok(!("refusal" in plan), `${seconds} plans`);
    for (const [k, piece] of plan.pieces.entries()) {
      assert.equal(piece.startFrame % 8, 0);
      assert.equal(piece.outFrame - piece.inFrame, Math.ceil((piece.slotSeconds + 0.5) * 24 - 1e-9), "slot plus the half-second handle");
      if (k > 0) {
        assert.equal(piece.inFrame, piece.startFrame + M.FILM_MULTISHOT_JUMP_FRAMES);
        assert.ok(plan.pieces[k - 1].outFrame <= piece.startFrame - 2 * 24, `${seconds}: piece ${k} ends before the change window`);
      }
    }
    assert.ok(plan.pieces.at(-1).outFrame + M.FILM_MULTISHOT_END_MARGIN_FRAMES <= plan.frames);
  }
  const mixed = M.planFilmMultishot([row(1, { durationSeconds: 3 }), row(2, { durationSeconds: 5.5 })], ["s1", "s2"]);
  assert.deepEqual(mixed.pieces.map((p) => [p.startFrame, p.inFrame, p.outFrame]), [[0, 14, 98], [152, 155, 299]]);
  assert.equal(mixed.frames, 313);
});

test("anything but 2-4 consecutive Film shots of one scene with a still, clip words and one frame rate is refused by name", () => {
  const plan = (shots, ids) => M.planFilmMultishot(shots, ids).refusal ?? "";
  assert.match(plan([row(1), row(2)], ["s1"]), /2 to 4 different shots of one scene; 1 were chosen/);
  assert.match(plan([row(1), row(2)], ["s1", "s1"]), /2 to 4 different shots/);
  assert.match(plan([row(1), row(2)], ["s1", "nope"]), /not in this film/);
  assert.match(plan([row(1), row(2), row(3)], ["s1", "s3"]), /follow each other in the film: 02 · Beat 2 comes between 01 · Beat 1 and 03 · Beat 3/);
  assert.match(plan([row(1), row(2, { film: undefined })], ["s1", "s2"]), /02 · Beat 2 is not a Film shot/);
  assert.match(plan([row(1, { sceneNumber: 0 }), row(2)], ["s1", "s2"]), /01 · Beat 1 belongs to no scene/);
  assert.match(plan([row(1), row(2, { sceneNumber: 3 })], ["s1", "s2"]), /01 · Beat 1 is in Scene 2 and 02 · Beat 2 in Scene 3\. A scene change is a cut the Editor makes\./);
  assert.match(plan([row(1), row(2, { status: "rendering" })], ["s1", "s2"]), /02 · Beat 2 is rendering now/);
  assert.match(plan([row(1), row(2, { keyframe: null })], ["s1", "s2"]), /02 · Beat 2 has no still yet/);
  assert.match(plan([row(1), row(2, { prompt: " ", motionPrompt: null })], ["s1", "s2"]), /02 · Beat 2 has no clip words yet/);
  assert.match(plan([row(1), row(2, { fps: 25 })], ["s1", "s2"]), /One take has one frame rate: 01 · Beat 1 is 24 fps and 02 · Beat 2 25 fps/);
  assert.match(plan([row(1), row(2, { width: 1088, height: 1920 })], ["s1", "s2"]), /One take has one picture size/);
  /* A blank clip-words field falls back to the still's words, exactly as the shot's clip binds them. */
  assert.equal(M.planFilmMultishot([row(1, { motionPrompt: "   " }), row(2)], ["s1", "s2"]).pieces[0].words, "Still words 1.");
});

test("a shot's number is the one the Editor shows: a Film built from its board counts its shots from index 0, and its first shot is still 01", () => {
  /* The Last Relay's first shot is index 0 (live, 2026-12-10); the card said "00 · Climbing the Spiral" while the Editor said 01. */
  const film = [row(0, { label: "Climbing the Spiral" }), row(1, { label: "Stepping onto the Platform" }), row(2, { label: "Loading the Brazier" })];
  const plan = M.planFilmMultishot(film, ["s0", "s1"]);
  assert.deepEqual(plan.pieces.map((p) => p.number), ["01", "02"]);
  assert.equal(M.filmMultishotStillLine(plan.pieces[0], 24), "01 · Climbing the Spiral: its still at frame 0 (0.00 s); its take is 4.50 s from 0.58 s.");
  assert.match(M.planFilmMultishot(film, ["s0", "s2"]).refusal, /02 · Stepping onto the Platform comes between 01 · Climbing the Spiral and 03 · Loading the Brazier/);
  assert.deepEqual(["s0", "s1", "s2", "missing"].map((id) => M.filmShotNumber(film, id)), ["01", "02", "03", "??"]);
  /* A piece older than 1 keeps counting from its own first shot. */
  assert.deepEqual([1, 2].map((i) => M.filmShotNumber([row(1), row(2)], `s${i}`)), ["01", "02"]);
});

test("the groups a shot is offered stay inside its scene: this shot first when the scene has room, else the run ending at it", () => {
  const shots = [row(1), row(2), row(3), row(4, { sceneNumber: 3 })];
  assert.deepEqual(M.filmMultishotGroupsFor(shots, "s3").map((g) => g.shotIds), [["s2", "s3"], ["s1", "s2", "s3"]]);
  assert.deepEqual(M.filmMultishotGroupsFor(shots, "s1").map((g) => g.shotIds), [["s1", "s2"], ["s1", "s2", "s3"]]);
  assert.deepEqual(M.filmMultishotGroupsFor(shots, "s4"), [], "a scene of one shot offers nothing");
  assert.deepEqual(M.filmMultishotGroupsFor(shots, "missing"), []);
});

/* ─────────────────────────────── request and payload ─────────────────────────────── */

test("a take request needs a paragraph and a whole seed; the paragraph is kept exactly as typed", () => {
  const words = "  She crosses.\nA hard cut transitions to the next shot: She stops.\n";
  assert.deepEqual(C.assertFilmMultishotTakeRequest({ paragraph: words, seed: 7 }), { paragraph: words, seed: 7 });
  assert.throws(() => C.assertFilmMultishotTakeRequest({ paragraph: "  ", seed: 7 }), /the paragraph is empty/);
  assert.throws(() => C.assertFilmMultishotTakeRequest({ paragraph: "x".repeat(4001), seed: 7 }), /limited to 4000 characters/);
  assert.throws(() => C.assertFilmMultishotTakeRequest({ paragraph: "walk", seed: -1 }), /non-negative whole number/);
  assert.throws(() => C.assertFilmMultishotTakeRequest({ paragraph: "walk", seed: 2.5 }), /non-negative whole number/);
});

const RUN = "5c1e0f0a-2222-4222-8222-222222222222";
const still = (hex) => ({ filename: `still-${hex}.png`, subfolder: "img/proj", type: "output", sha256: hex.repeat(64), byteLength: 100, extension: "png" });
const snapshot = (over = {}) => ({
  projectId: "proj-1", shotId: "shot-1", candidateId: RUN, packageId: "ltx25-lab-i2v-multishot-2",
  shots: [
    { shotId: "shot-1", still: still("a"), startFrame: 0, inFrame: 14, outFrame: 122 },
    { shotId: "shot-2", still: still("b"), startFrame: 176, inFrame: 179, outFrame: 287 },
  ],
  paragraph: "She crosses to door 1. A hard cut transitions to the next shot: She crosses to door 2.",
  seed: 42, width: 1920, height: 1088, fps: 24, frames: 297, durationSeconds: 12.354167,
  outputPrefix: "video/proj/beat-1_ltx_multishot", ...over,
});

test("a take's payload binds exactly its snapshot on the pinned §8ee package and refuses every tampered fact", () => {
  const payload = C.createFilmMultishotTakePayload(C.filmMultishotTakeSourceSnapshot(snapshot()));
  const bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual([...bound.keys()], [
    "prompt", "negativePrompt", "referenceImage", "seed", "width", "height", "durationSeconds", "fps", "keyframeStrength",
    "inputCompression", "referenceLongestSide", "outputPrefix", "shot2Image", "shot2ReferenceLongestSide", "shot2StartFrame", "shot2StartFrameStage2",
  ]);
  assert.equal(bound.get("prompt"), snapshot().paragraph, "the artist's paragraph, nothing added");
  assert.equal(bound.get("negativePrompt"), "");
  assert.equal(bound.get("referenceImage"), `zerobandwidth-runs/${RUN}/start-image-0-${"a".repeat(64)}.png`);
  assert.equal(bound.get("shot2Image"), `zerobandwidth-runs/${RUN}/shot-2-image-0-${"b".repeat(64)}.png`);
  assert.deepEqual(
    ["seed", "width", "height", "durationSeconds", "fps", "keyframeStrength", "inputCompression", "referenceLongestSide", "shot2ReferenceLongestSide", "shot2StartFrame", "shot2StartFrameStage2"].map((slot) => bound.get(slot)),
    [42, 1920, 1088, 12.354167, 24, 0.8, 18, 1920, 1920, 176, 176],
    "the §8ee bindings: strength 0.8, compression 18, the start picture's resize rule, the still at its frame on both stages",
  );
  assert.deepEqual([payload.package.artifactId, payload.package.expectedRevisionId], ["ltx25-lab-i2v-multishot-2", `ltx25-lab-i2v-multishot-2@sha256:${LAB_PKG.LTX25_LAB_MULTISHOT_2_SOURCE_SHA256}`]);
  assert.deepEqual([payload.resource.type, payload.resource.id, payload.recipe.id, payload.engine], ["ltx-clip-candidate", RUN, "film-multishot-take", "ltx"]);
  assert.equal(C.isFilmMultishotTakePayload(payload), true);
  assert.equal(C.assertFilmMultishotTakePayload(structuredClone(payload)).resource.id, RUN);

  const tamper = (mutate, pattern) => {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(() => C.assertFilmMultishotTakePayload(copy), pattern);
  };
  const binding = (copy, slot) => copy.bindings.find((entry) => entry.slotId === slot);
  tamper((copy) => { binding(copy, "prompt").value += " Cinematic lighting."; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "shot2StartFrame").value = 184; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "keyframeStrength").value = 1; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "negativePrompt").value = "blur"; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "shot2Image").value = binding(copy, "shot2Image").value.replace(RUN, randomUUID()); }, /not this Run's own input selector/);
  tamper((copy) => { copy.bindings = copy.bindings.filter((entry) => entry.slotId !== "shot2StartFrameStage2"); }, /each derived from its source snapshot/);
  tamper((copy) => { copy.resource.sourceSnapshot.paragraph = "She runs."; }, /does not match its SHA-256/);
  tamper((copy) => { copy.resource.sourceSnapshot.shots[1].startFrame = 180; }, /not a plan the model's frame grid makes/);
  tamper((copy) => { copy.resource.sourceSnapshot.shots[1].inFrame = 120; }, /not a plan the model's frame grid makes/);
  tamper((copy) => { copy.resource.sourceSnapshot.frames = 305; }, /not a plan the model's frame grid makes/);
  tamper((copy) => { copy.resource.sourceSnapshot.packageId = "ltx25-lab-i2v-multishot-3"; }, /malformed/);
  tamper((copy) => { copy.package = { artifactId: "ltx25-lab-i2v-multishot-3", expectedRevisionId: `ltx25-lab-i2v-multishot-3@sha256:${LAB_PKG.LTX25_LAB_MULTISHOT_3_SOURCE_SHA256}` }; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.recipe.version = "2"; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.intent = { extra: "words" }; }, /carries no intent/);
});

/* ─────────────────────────────── admission, on the ledger ─────────────────────────────── */

/** A Film scene of `count` shots, each with a still on disk; the store's shots carry no Film metadata, so the read adds it. */
async function filmScene(count = 2, over = {}) {
  const project = await store.createProject({ name: `Multishot ${randomUUID().slice(0, 6)}` });
  const shots = [];
  for (let i = 1; i <= count; i += 1) {
    const shot = await store.addShot(project.id, {
      label: `Beat ${i}`, prompt: `Still words ${i}.`, motionPrompt: `She crosses to door ${i}.`, sceneNumber: 2, durationSeconds: 4, fps: 24, ...(over[i] ?? {}),
    });
    const bytes = Buffer.from(`isolated still ${i} ${project.id}`);
    const ref = { filename: `${shot.id}_still_00001_.png`, subfolder: "img/multishot-test", type: "output" };
    await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
    await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), bytes);
    await store.updateShot(project.id, shot.id, { keyframe: ref });
    shots.push({ id: shot.id, still: ref, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length });
  }
  return { projectId: project.id, slug: project.slug, shots };
}

const filmProject = async (projectId) => {
  const project = await store.getProject(projectId);
  return project && { ...project, shots: project.shots.map((shot) => ({ ...shot, film: { version: 1 } })) };
};

function sparkDependencies(runId, extra = {}) {
  return {
    hardwareProfileId: () => "dgx-spark",
    newRunId: () => runId,
    getProject: filmProject,
    compile: (request) => compileWorkflowPackage(request, { workflowsDir: templatesDir }),
    ensureWorker() {},
    ...extra,
  };
}

const noRead = (name) => async () => { throw new Error(`${name} must not be reached off the Spark`); };

test("the multi-shot packages run only on the DGX Spark; off it a take is refused by name before anything is read, and the panel reads nothing", async () => {
  for (const id of LAB_PKG.LTX25_LAB_MULTISHOT_PACKAGE_ID_LIST) assert.deepEqual(HOSTS.workflowPackageHosts(id), ["dgx-spark"]);
  assert.equal(SERVER.filmMultishotHostRefusal("dgx-spark"), null);
  for (const machine of ["rtx5090", "generic-nvidia", null]) {
    assert.match(SERVER.filmMultishotHostRefusal(machine) ?? "", /"Shoot as one take" runs only on the DGX Spark/, `${machine} refuses by name`);
  }
  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: "p", shotIds: ["a", "b"], paragraph: "walk", seed: 1 }, {
      hardwareProfileId: () => "rtx5090", getProject: noRead("getProject"), identify: noRead("identify"), compile: noRead("compile"), stageInput: noRead("stageInput"),
    }),
    (error) => error instanceof SERVER.FilmMultishotTakeError && error.status === 409 && /runs only on the DGX Spark/.test(error.message),
  );
  const scene = await filmScene();
  const quiet = await SERVER.projectFilmMultishot({ projectId: scene.projectId, shotId: scene.shots[0].id }, { hardwareProfileId: () => "rtx5090", getProject: filmProject, listRenders: noRead("listRenders") });
  assert.match(quiet.hostRefusal, /runs only on the DGX Spark/);
  assert.deepEqual([quiet.groups, quiet.takes, quiet.running], [[], [], false]);
});

test("on the DGX Spark the panel offers the scene's groups with their plans and paragraphs", async () => {
  const scene = await filmScene(3);
  const projection = await SERVER.projectFilmMultishot({ projectId: scene.projectId, shotId: scene.shots[0].id }, sparkDependencies(randomUUID()));
  assert.equal(projection.hostRefusal, null);
  assert.deepEqual(projection.groups.map((group) => [group.shotIds.length, group.refusal, group.plan?.frames]), [[2, null, 297], [3, null, 473]]);
  assert.equal(projection.groups[0].plan.paragraph, "She crosses to door 1. A hard cut transitions to the next shot: She crosses to door 2.");
  assert.deepEqual([projection.takes, projection.running], [[], false]);
});

test("a take admits ONE Run scoped to the first shot, on each still's exact bytes, records the whole take's candidate, and changes no shot", async () => {
  const scene = await filmScene(2);
  const runId = randomUUID();
  const paragraph = "She crosses to door 1. A hard cut transitions to the next shot: She stops at door 2.";
  const shotIds = scene.shots.map((shot) => shot.id);
  const projection = await SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds, paragraph, seed: 42 }, sparkDependencies(runId));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.deepEqual([job.kind, job.resourceType, job.resourceId, job.projectId, job.shotId, job.stage], ["workflow-package", "ltx-clip-candidate", runId, scene.projectId, shotIds[0], "clip"]);
  const source = job.payload.resource.sourceSnapshot;
  assert.deepEqual(source.shots.map((shot) => [shot.shotId, shot.startFrame, shot.inFrame, shot.outFrame, shot.still.sha256]), [
    [shotIds[0], 0, 14, 122, scene.shots[0].sha256],
    [shotIds[1], 176, 179, 287, scene.shots[1].sha256],
  ]);
  assert.deepEqual([source.frames, source.durationSeconds, source.seed, source.packageId], [297, 12.354167, 42, "ltx25-lab-i2v-multishot-2"]);
  assert.equal(source.outputPrefix, `video/${scene.slug}/beat-1_ltx_multishot`);
  assert.equal(job.payload.bindings.find((b) => b.slotId === "prompt").value, paragraph, "the edited paragraph, exactly as pressed");
  for (const [slot, index] of [["referenceImage", 0], ["shot2Image", 1]]) {
    const staged = path.join(process.env.COMFY_INPUT_DIR, job.payload.bindings.find((b) => b.slotId === slot).value);
    assert.equal(createHash("sha256").update(await fs.readFile(staged)).digest("hex"), scene.shots[index].sha256, `${slot} reads a frozen copy of the shot's still`);
  }
  const receipt = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  assert.equal(receipt.packageId, "ltx25-lab-i2v-multishot-2");
  assert.equal(receipt.inputs.length, 2);
  const candidate = await ingredients.getRenderById(runId);
  assert.deepEqual(
    [candidate.lane, candidate.candidateKind, candidate.projectId, candidate.shotId, candidate.status, candidate.promptId, candidate.prompt, candidate.seed],
    ["ltx-clip-candidate", "multishot-take", scene.projectId, shotIds[0], "rendering", runId, paragraph, 42],
  );
  assert.deepEqual(projection.takes.map((take) => [take.id, take.state, take.shotIds, take.pieces.map((p) => p.candidateId)]), [[runId, "queued", shotIds, [null, null]]]);
  assert.equal(projection.running, true);
  const after = await store.getProject(scene.projectId);
  for (const shot of after.shots) assert.deepEqual([shot.clip ?? null, shot.clipRunId ?? null, shot.promptId ?? null], [null, null, null], "no shot is touched");
  /* The second shot's panel lists the same take. */
  const second = await SERVER.projectFilmMultishot({ projectId: scene.projectId, shotId: shotIds[1] }, sparkDependencies(randomUUID()));
  assert.deepEqual(second.takes.map((take) => take.id), [runId]);

  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds, paragraph, seed: 43 }, sparkDependencies(randomUUID())),
    (error) => error.status === 409 && /Another render owns Beat 1 right now/.test(error.message),
    "the ledger keeps a second Run off the first shot while this one is active",
  );
});

test("a group that is not a plan, an empty paragraph or unnamed shots are refused before anything is staged", async () => {
  const scene = await filmScene(3, { 2: { sceneNumber: 5 } });
  const touched = [];
  const guard = { stageInput: async () => { touched.push("stage"); throw new Error("must not stage"); }, createAdmitting: () => { touched.push("ledger"); throw new Error("must not admit"); } };
  const ids = scene.shots.map((shot) => shot.id);
  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds: [ids[0], ids[1]], paragraph: "walk", seed: 1 }, sparkDependencies(randomUUID(), guard)),
    (error) => error.status === 409 && /is in Scene 2 and 02 · Beat 2 in Scene 5/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds: [ids[0], ids[2]], paragraph: "walk", seed: 1 }, sparkDependencies(randomUUID(), guard)),
    (error) => error.status === 409 && /follow each other in the film/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds: [ids[0], ids[1]], paragraph: " ", seed: 1 }, sparkDependencies(randomUUID(), guard)),
    (error) => error.status === 400 && /the paragraph is empty/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds: ids[0], paragraph: "walk", seed: 1 }, sparkDependencies(randomUUID(), guard)),
    (error) => error.status === 400 && /Name the shots/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitFilmMultishotTake({ projectId: "missing", shotIds: ids, paragraph: "walk", seed: 1 }, sparkDependencies(randomUUID(), guard)),
    (error) => error.status === 404,
  );
  assert.deepEqual(touched, []);
});

test("the clip candidate adapter reads the take's Recipe: claims, settles and prepares only its own candidate, and refuses the GPU off the Spark", async () => {
  const scene = await filmScene(2);
  const runId = randomUUID();
  await SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds: scene.shots.map((s) => s.id), paragraph: "She crosses.", seed: 3 }, sparkDependencies(runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  assert.equal(payload.recipe.id, "film-multishot-take");
  ADAPTER.assertRunIdentity(payload, run);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, shotId: scene.shots[1].id }), /does not match/);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, id: randomUUID() }), /does not match/);
  assert.equal(ADAPTER.sourceName(payload), `2 shots as one take from shot ${scene.shots[0].id.slice(0, 8)}`);
  assert.equal(ADAPTER.telemetry(payload).kind, "workflow-package-multishot-take");
  await withProfile("rtx5090", async () => {
    assert.throws(() => ADAPTER.enginePreparation(payload), /"Shoot as one take" runs only on the DGX Spark/);
  });
  await withProfile("dgx-spark", async () => {
    const preparation = ADAPTER.enginePreparation(payload);
    assert.deepEqual([preparation.engine, preparation.forceUnload], ["ltx", true]);
  });
  assert.equal((await ADAPTER.claim({ payload, run })).outcome, "already-owned");
  assert.equal((await ADAPTER.claim({ payload, run: { ...run, id: randomUUID() } })).outcome, "busy");
  const output = { filename: "beat-1_ltx_multishot_00001_.mp4", subfolder: `video/${scene.slug}`, type: "output" };
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "adopted");
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "already-adopted");
  assert.equal((await ingredients.getRenderById(runId)).status, "completed");
  /* The Run is not succeeded yet (the worker frees the GPU first): the panel says it is cutting, with no error. */
  const projection = await SERVER.projectFilmMultishot({ projectId: scene.projectId, shotId: scene.shots[0].id }, sparkDependencies(randomUUID()));
  assert.deepEqual([projection.takes[0].state, projection.takes[0].error, projection.running], ["cutting", null, true]);
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed', finished_at = ? WHERE id = ?").run(new Date().toISOString(), runId);
  for (const shot of (await store.getProject(scene.projectId)).shots) assert.equal(shot.clip ?? null, null, "settling never promotes a shot");
});

/* ─────────────────────────────── split and use ─────────────────────────────── */

async function settledTake(frames = 297) {
  const scene = await filmScene(2);
  const runId = randomUUID();
  const shotIds = scene.shots.map((s) => s.id);
  await SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds, paragraph: "She crosses.", seed: 5 }, sparkDependencies(runId));
  const output = { filename: `beat-1_ltx_multishot_${runId.slice(0, 8)}_.mp4`, subfolder: `video/${scene.slug}`, type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, output.subfolder, output.filename), `take ${runId}`);
  await ingredients.settleLtxClipCandidateRender({ id: runId, runId, shotId: shotIds[0], candidateKind: "multishot-take", sourceClip: scene.shots[0].still, video: output });
  const succeed = (ref = output, role = "generated-clip") => cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?")
    .run(new Date().toISOString(), JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role, mediaKind: "video", cardinality: "one", ref, sha256: "e".repeat(64), byteLength: 99 } }), runId);
  const cuts = [];
  const cpu = {
    ...sparkDependencies(runId),
    countFrames: async (ref, clipRunId) => ({ ref, clipRunId, sha256: "e".repeat(64), byteLength: 99, frameCount: frames, fpsNumerator: 24, fpsDenominator: 1 }),
    hasAudio: async () => true,
    cutPiece: async (input) => {
      cuts.push({ inFrame: input.inFrame, frames: input.frames, withAudio: input.withAudio, output: input.output, source: input.source.filename });
      await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, input.output.subfolder), { recursive: true });
      await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, input.output.subfolder, input.output.filename), `piece ${runId} ${input.inFrame}`);
    },
  };
  return { scene, runId, shotIds, output, succeed, cuts, cpu };
}

test("a take is cut into its shots only once its Run succeeded with exactly this video; each piece is a candidate of its own shot and no shot changes", async () => {
  const { scene, runId, shotIds, output, succeed, cuts, cpu } = await settledTake(285);
  const split = () => SERVER.splitFilmMultishotTake({ candidateId: runId, projectId: scene.projectId }, cpu);
  await assert.rejects(split(), (error) => error.status === 409 && /Only a finished multi-shot take/.test(error.message), "not while the Run is still running");
  succeed({ ...output, filename: "another.mp4" });
  await assert.rejects(split(), /Only a finished multi-shot take/, "the Run must have recorded exactly this take");
  succeed(output, "source-video");
  await assert.rejects(split(), /Only a finished multi-shot take/, "and recorded it as its generated clip");
  succeed();
  await assert.rejects(SERVER.splitFilmMultishotTake({ candidateId: runId, projectId: "another-project" }, cpu), (error) => error.status === 404);

  assert.deepEqual(await split(), { pieces: 2, cut: 2 });
  const folder = `video/${scene.slug}/multishot-pieces/${runId}`;
  assert.deepEqual(cuts, [
    { inFrame: 14, frames: 108, withAudio: true, output: { filename: "shot-1.mp4", subfolder: folder, type: "output" }, source: output.filename },
    { inFrame: 179, frames: 106, withAudio: true, output: { filename: "shot-2.mp4", subfolder: folder, type: "output" }, source: output.filename },
  ], "shot 2's piece is held to the 285 frames the take really has");
  assert.deepEqual(await split(), { pieces: 2, cut: 0 }, "cutting again cuts nothing already recorded");
  assert.equal(cuts.length, 2);

  for (const [index, shotId] of shotIds.entries()) {
    const piece = await ingredients.getRenderById(`${runId}-shot${index + 1}`);
    assert.deepEqual(
      [piece.lane, piece.candidateKind, piece.projectId, piece.shotId, piece.status, piece.promptId, piece.multishotPiece.parentId, piece.multishotPiece.shot],
      ["ltx-clip-candidate", "multishot-piece", scene.projectId, shotId, "completed", piece.id, runId, index + 1],
    );
  }
  assert.equal((await ingredients.getRenderById(`${runId}-shot2`)).multishotPiece.outFrame, 285);
  for (const shot of (await store.getProject(scene.projectId)).shots) {
    assert.deepEqual([shot.clip ?? null, shot.clipRunId ?? null], [null, null], "nothing is put in the cut and no take is chosen");
  }
  const projection = await SERVER.projectFilmMultishot({ projectId: scene.projectId, shotId: shotIds[1] }, cpu);
  assert.deepEqual(projection.takes[0].pieces.map((p) => [p.shotId, p.candidateId, p.inUse]), [[shotIds[0], `${runId}-shot1`, false], [shotIds[1], `${runId}-shot2`, false]]);
  assert.equal(projection.takes[0].state, "completed");
  assert.equal(projection.running, false);
});

test("the split started when the worker settles a take waits for the Run to succeed, and leaves a failed Run alone", async () => {
  const waiting = await settledTake();
  let waits = 0;
  await SERVER.kickFilmMultishotSplit(waiting.runId, { ...waiting.cpu, wait: async () => { waits += 1; if (waits === 2) waiting.succeed(); } });
  assert.equal(waits, 2, "it polled until the Run was marked succeeded");
  assert.equal(waiting.cuts.length, 2);

  const failed = await settledTake();
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed', finished_at = ? WHERE id = ?").run(new Date().toISOString(), failed.runId);
  await SERVER.kickFilmMultishotSplit(failed.runId, { ...failed.cpu, wait: async () => { throw new Error("a failed Run is not waited on"); } });
  assert.deepEqual(failed.cuts, []);

  /* A succeeded take whose split nothing is running (the app restarted between) says so instead of spinning. */
  const orphan = await settledTake();
  orphan.succeed();
  const projection = await SERVER.projectFilmMultishot({ projectId: orphan.scene.projectId, shotId: orphan.shotIds[0] }, orphan.cpu);
  assert.deepEqual([projection.takes[0].state, projection.takes[0].error, projection.running], ["cutting", "Its pieces are not cut yet.", false]);
});

test("a piece becomes its own shot's take only on the press, only with the bytes the cut recorded; the old clip is kept as a past take", async () => {
  const { scene, runId, shotIds, succeed, cpu } = await settledTake();
  succeed();
  await SERVER.splitFilmMultishotTake({ candidateId: runId, projectId: scene.projectId }, cpu);
  const use = (shotId, candidateId) => SERVER.useFilmMultishotPiece({ projectId: scene.projectId, shotId, candidateId }, cpu);

  await assert.rejects(use(shotIds[0], `${runId}-shot2`), (error) => error.status === 404 && /does not belong to this shot/.test(error.message));
  await assert.rejects(use(shotIds[0], runId), (error) => error.status === 404, "the whole take is not a piece");

  const earlier = { filename: "earlier_take.mp4", subfolder: "video/multishot-test", type: "output" };
  await store.updateShot(scene.projectId, shotIds[1], { clip: earlier, clipRunId: "run-earlier", status: "completed", stage: "done" });
  const used = await use(shotIds[1], `${runId}-shot2`);
  assert.deepEqual(used.shot.clip, { filename: "shot-2.mp4", subfolder: `video/${scene.slug}/multishot-pieces/${runId}`, type: "output" });
  assert.equal(used.shot.clipRunId ?? null, null, "a piece is a derivative of the take: the shot records no Run");
  assert.deepEqual(used.shot.takes.at(-1).clip, earlier, "the replaced clip is a past take");
  assert.deepEqual(used.takes[0].pieces.map((p) => p.inUse), [false, true]);
  const first = (await store.getProject(scene.projectId)).shots.find((shot) => shot.id === shotIds[0]);
  assert.equal(first.clip ?? null, null, "using one shot's piece puts nothing on the other");

  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, `video/${scene.slug}/multishot-pieces/${runId}`, "shot-1.mp4"), "replaced bytes");
  await assert.rejects(use(shotIds[0], `${runId}-shot1`), (error) => error.status === 409 && /not the bytes the cut recorded/.test(error.message));
});

test("a used piece names the one take and Run it was cut from in the take stack, with that Run's receipt, instead of 'no receipt'", async () => {
  const { takeStack, takeOriginWords } = await import("@/lib/projects/take-stack");
  const { editSequenceSourceCandidates } = await import("@/lib/projects/edit-sequence-authority");
  const { scene, runId, shotIds, succeed, cpu } = await settledTake();
  const read = (shotId, deps = cpu) => SERVER.readShotTakePieces(scene.projectId, shotId, deps);
  succeed();
  assert.deepEqual(await read(shotIds[1]), [], "no piece before the split");
  await SERVER.splitFilmMultishotTake({ candidateId: runId, projectId: scene.projectId }, cpu);
  const receipts = { ...cpu, hasReceipt: (id) => id === runId };
  const [piece] = await read(shotIds[1], receipts);
  assert.deepEqual([piece.candidateId, piece.takeCandidateId, piece.takeRunId, piece.takeReceipt, piece.shotIds, piece.position],
    [`${runId}-shot2`, runId, runId, true, shotIds, 2]);
  assert.deepEqual(piece.ref, { filename: "shot-2.mp4", subfolder: `video/${scene.slug}/multishot-pieces/${runId}`, type: "output" });
  assert.deepEqual(await SERVER.readShotTakePieces("another-project", shotIds[1], receipts), [], "another project's shot reads none");

  const used = (await SERVER.useFilmMultishotPiece({ projectId: scene.projectId, shotId: shotIds[1], candidateId: `${runId}-shot2` }, cpu)).shot;
  const bare = takeStack(used, []).clips.find((entry) => entry.mark === "selected");
  assert.deepEqual([bare.receipt, bare.origin], [false, null], "without its pieces the stack cannot know (the old 'no receipt')");
  const joined = takeStack(used, [], { pieces: await read(shotIds[1], receipts) }).clips.find((entry) => entry.mark === "selected");
  assert.deepEqual([joined.runId, joined.receipt, joined.origin?.takeRunId, joined.sha256], [null, true, runId, piece.sha256], "the piece records no Run; its receipt is its take's");
  const shots = (await store.getProject(scene.projectId)).shots;
  assert.equal(takeOriginWords(joined.origin, shots), `Cut from the one take of shots 01–02 (this shot's piece is 02), Run ${runId.slice(0, 8)}; its receipt is that Run's.`);
  assert.match(takeOriginWords({ ...joined.origin, takeReceipt: false }, shots), /that Run has no receipt\.$/);

  /* A take whose Run did not succeed proves no piece: the stack stays as it was. */
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'failed' WHERE id = ?").run(runId);
  assert.deepEqual(await read(shotIds[1], receipts), []);

  /* The cut's source bin marks the piece whole, and only when its records are read; the bin without them is unchanged. */
  const project = await store.getProject(scene.projectId);
  const pieces = await ingredients.listMultishotPieceRefs(scene.projectId);
  /* Both sides sorted the same way: the shots' ids are random, so an unsorted expectation failed whenever the second sorted first. */
  assert.deepEqual(pieces.map((row) => [row.shotId, row.ref.filename]).sort(), [[shotIds[0], "shot-1.mp4"], [shotIds[1], "shot-2.mp4"]].sort());
  const marked = editSequenceSourceCandidates(project, pieces).filter((row) => row.wholeTake);
  assert.deepEqual(marked.map((row) => [row.shotId, row.ref.filename, row.takeRunId]), [[shotIds[1], "shot-2.mp4", null]], "the shot's piece, the one it holds");
  assert.ok(editSequenceSourceCandidates(project).every((row) => !("wholeTake" in row)), "never written unless true, so the cut's identity does not move");
});

test("stopping a take asks only its own active Run to stop", async () => {
  const scene = await filmScene(2);
  const runId = randomUUID();
  const deps = sparkDependencies(runId);
  await SERVER.admitFilmMultishotTake({ projectId: scene.projectId, shotIds: scene.shots.map((s) => s.id), paragraph: "She crosses.", seed: 9 }, deps);
  const stops = [];
  await SERVER.stopFilmMultishotTake({ projectId: scene.projectId, shotId: scene.shots[1].id, candidateId: runId }, { ...deps, requestStop: (id) => { stops.push(id); return null; } });
  assert.deepEqual(stops, [runId]);
  await SERVER.stopFilmMultishotTake({ projectId: scene.projectId, shotId: scene.shots[0].id, candidateId: runId }, deps);
  assert.equal(getJob(runId).stopRequested, true);
  await assert.rejects(SERVER.stopFilmMultishotTake({ projectId: "another", shotId: scene.shots[0].id, candidateId: runId }, deps), (error) => error.status === 404);
});
