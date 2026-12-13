/**
 * RETAKE A STRETCH OF A SHOT'S TAKE (2026-12-08, DGX Spark only, pictures only). Held here: the production graph is the
 * R&D Lab's Retake byte for byte except its default output prefix, pinned, catalogued sovereign and declared DGX-only,
 * and in none of the three still-to-clip shot-lane registries; the stretches a take is offered are the Lab's latent
 * grid, at least 2 s, the opening always kept, "fix" strictly inside the take and "end" running to its end; every other
 * machine refuses by name before anything is read and again before the worker prepares the GPU; a "fix" binds the
 * shot's own words only as they stand; the payload binds exactly its snapshot, the pictures-only mode and the House
 * sampler on every Run; a real admission creates one Shot-scoped Run on the clip's exact bytes through the clip
 * candidate ledger; the shared clip candidate adapter reads the retake's Recipe; a result becomes the shot's take only
 * when its Run recorded exactly that clip, with the old clip kept as a past take; and a discard removes only a settled
 * candidate that is not the shot's take.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const REPO = path.resolve(import.meta.dirname, "..");
const T = await import("@/lib/projects/shot-retake-take");
const C = await import("@/lib/projects/shot-retake-take-contract");
const SERVER = await import("@/lib/projects/shot-retake-take-server");
const PKG = await import("@/lib/comfy/ltx25-retake-package");
const LAB_PKG = await import("@/lib/comfy/ltx25-lab-retake-package");
const store = await import("@/lib/projects/store");
const ingredients = await import("@/lib/projects/ingredients-store");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const HOSTS = await import("@/lib/system/hardware/workflow-hosts");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { SHOT_CLIP_EFFECT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER: ADAPTER } = await import("@/lib/projects/workflow-package-resource-adapter");
const { readWorkflowPackageRuntimeCheckpoint } = await import("@/lib/receipts/workflow-package-runtime");
const { LTX_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");
const { ACCEPTED_LTX_PACKAGE_IDS } = await import("@/lib/receipts/ltx-accepted-packages");
const { ltxCandidateRecipe } = await import("@/lib/projects/run-evidence");
const { editAiTakeKind, EDIT_AI_UNAVAILABLE } = await import("@/lib/projects/edit-ai-operations");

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

const withoutPrefix = (graph) => {
  const copy = structuredClone(graph);
  const prefixes = [];
  for (const node of Object.values(copy)) {
    if (node?.inputs && "filename_prefix" in node.inputs) {
      prefixes.push(node.inputs.filename_prefix);
      delete node.inputs.filename_prefix;
    }
  }
  return { copy, prefixes };
};

test("the shot's retake graph is the Lab Retake graph with only its default prefix changed, pinned, sovereign, DGX-only and in no still-to-clip registry", async () => {
  const raw = await fs.readFile(path.join(templatesDir, "ltx25-retake.json"));
  const labRaw = await fs.readFile(path.join(templatesDir, "ltx25-lab-retake.json"));
  assert.equal(createHash("sha256").update(raw).digest("hex"), PKG.LTX25_RETAKE_SOURCE_SHA256, "the template matches its pin");
  assert.equal(createHash("sha256").update(labRaw).digest("hex"), LAB_PKG.LTX25_LAB_RETAKE_SOURCE_SHA256, "the Lab graph is untouched");
  assert.notEqual(PKG.LTX25_RETAKE_SOURCE_SHA256, LAB_PKG.LTX25_LAB_RETAKE_SOURCE_SHA256, "two catalog rows never share one revision");
  const shot = withoutPrefix(JSON.parse(raw.toString("utf8")));
  const lab = withoutPrefix(JSON.parse(labRaw.toString("utf8")));
  assert.deepEqual(shot.copy, lab.copy, "every node and input but the prefix is the Lab's");
  assert.deepEqual(shot.prefixes, ["video/shots/retake"]);
  assert.deepEqual(lab.prefixes, ["video/lab/retake"]);

  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PKG.LTX25_RETAKE_PACKAGE_ID);
  assert.ok(entry, "catalogued");
  assert.equal(entry.expectedRawSha256, PKG.LTX25_RETAKE_SOURCE_SHA256);
  assert.equal(entry.operationalStatus, "sovereign", "routable: the wiring axis, not a verdict");
  assert.equal(entry.modelManifest.manifestSha256, LAB_PKG.LTX25_LAB_RETAKE_MODEL_MANIFEST.manifestSha256, "no model dependency added");
  assert.deepEqual(
    entry.declaredSlots.map(({ id, path: slotPath, valueKind }) => ({ id, slotPath, valueKind })),
    LAB_PKG.LTX25_LAB_RETAKE_DECLARED_SLOTS.map(({ id, path: slotPath, valueKind }) => ({ id, slotPath, valueKind })),
  );
  assert.deepEqual(HOSTS.workflowPackageHosts(PKG.LTX25_RETAKE_PACKAGE_ID), ["dgx-spark"]);
  assert.equal(T.shotRetakeHostRefusal("dgx-spark"), null);
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(T.shotRetakeHostRefusal(machine) ?? "", /"Retake a stretch" runs only on the DGX Spark/, `${machine} refuses by name`);
  }

  /* A clip-to-clip candidate, like the longer take: none of the three registries a still-to-clip render walks through. */
  assert.ok(!LTX_PACKAGE_IDS.includes(PKG.LTX25_RETAKE_PACKAGE_ID));
  assert.ok(!ACCEPTED_LTX_PACKAGE_IDS.includes(PKG.LTX25_RETAKE_PACKAGE_ID));
  assert.throws(() => ltxCandidateRecipe(PKG.LTX25_RETAKE_PACKAGE_ID), /No LTX candidate Recipe/);

  /* The editor names a retaken take by its lane, and its unbuilt timeline gesture points at the shot's panel. */
  assert.equal(editAiTakeKind("ltx25-retake"), "a retaken stretch");
  assert.match(EDIT_AI_UNAVAILABLE.find((row) => row.id === "range-retake").instead, /Retake a stretch on the shot's own take/);
});

/* A 5 s take at full size: 121 frames at 24 fps, latent boundaries every 8 frames after the first. */
const clip = (frames = 121, over = {}) => ({ width: 1920, height: 1088, fps: 24, frames, hasAudio: true, ...over });
const END = 5.0417;

test("a take is offered stretches on its latent grid: fix strictly inside it, end running to its end, at least 2 s, the opening kept", () => {
  const fixStarts = T.shotRetakeStartOptions(clip(), "fix");
  assert.equal(fixStarts[0], 0.0417, "never the first frame: the opening is kept");
  assert.equal(fixStarts.at(-1), 2.7083, "the last start with 2 s before the last inner boundary");
  assert.ok(fixStarts.every((start) => T.shotRetakeEndOptions(clip(), "fix", start).every((end) => end < END && end - start >= 2 - 1e-6)));
  assert.deepEqual(T.shotRetakeEndOptions(clip(), "fix", 1.375), [3.375, 3.7083, 4.0417, 4.375, 4.7083], "inner ends only, never the take's end");

  const endStarts = T.shotRetakeStartOptions(clip(), "end");
  assert.equal(endStarts.at(-1), 3.0417, "2 s before the end");
  assert.ok(endStarts.every((start) => start > 0));
  assert.deepEqual(T.shotRetakeEndOptions(clip(), "end", 1.375), [END], "an end stretch ends at the take's end");

  assert.deepEqual(T.shotRetakeDefaultStretch(clip(), "fix"), { startSeconds: 1.375, endSeconds: 3.375 }, "2 s about the middle");
  assert.deepEqual(T.shotRetakeDefaultStretch(clip(), "end"), { startSeconds: 3.0417, endSeconds: END });

  const fix = T.planShotRetake(clip(), { intent: "fix", startSeconds: 1.375, endSeconds: 3.375 });
  assert.deepEqual(
    [fix.stretch.intent, fix.stretch.startSeconds, fix.stretch.endSeconds, fix.stretch.firstFrame, fix.stretch.lastFrame, fix.stretch.frames, fix.stretch.minutes],
    ["fix", 1.375, 3.375, 33, 80, 48, 5],
  );
  assert.equal(fix.plan.mode, "replace_video", "pictures only");
  assert.equal(fix.plan.audio, null, "no sound is retaken");
  assert.match(T.shotRetakeWords(fix.stretch), /^Redraws the pictures from 1\.38 s to 3\.38 s \(frames 33-80\) with the shot's own words, keeping its action; what comes before and after is kept, and the sound stays the take's own\. About 5 min to render\.$/);

  const end = T.planShotRetake(clip(), { intent: "end", startSeconds: 3.0417 });
  assert.deepEqual([end.stretch.endSeconds, end.stretch.firstFrame, end.stretch.lastFrame], [END, 73, 120]);
  assert.deepEqual(T.planShotRetake(clip(), { intent: "end", startSeconds: 3.0417, endSeconds: END }).stretch, end.stretch, "the end may be named, exactly");
  assert.match(T.shotRetakeWords(end.stretch), /from 3\.04 s to the end \(frames 73-120\) following these words/);

  /* About five minutes for a 5 s full-size take; a 10 s one about twice that. */
  assert.equal(T.shotRetakeMinutes(clip()), 5);
  assert.equal(T.shotRetakeMinutes(clip(241)), 10);
});

test("the door refuses every stretch it would otherwise move, in the artist's words", () => {
  const refuse = (ask, pattern) => assert.match(T.planShotRetake(clip(), ask).refusal ?? "", pattern, JSON.stringify(ask));
  refuse({ intent: "middle", startSeconds: 1.375, endSeconds: 3.375 }, /fix a stretch inside the take or to redo its end/);
  refuse({ intent: "fix", startSeconds: 0, endSeconds: 2.0417 }, /opening is kept/);
  refuse({ intent: "end", startSeconds: 0 }, /opening is kept/);
  refuse({ intent: "fix", startSeconds: 1.4, endSeconds: 3.375 }, /starts from the take's frame grid/);
  refuse({ intent: "fix", startSeconds: "1.375", endSeconds: 3.375 }, /starts from the take's frame grid/);
  refuse({ intent: "fix", startSeconds: 1.375, endSeconds: 3.4 }, /ends from the take's frame grid/);
  refuse({ intent: "fix", startSeconds: 1.375 }, /ends from the take's frame grid/);
  refuse({ intent: "fix", startSeconds: 1.375, endSeconds: END }, /A fixed stretch ends before the take does/);
  refuse({ intent: "end", startSeconds: 1.375, endSeconds: 4.7083 }, /runs the stretch to the take's end, 5\.04 s/);
  refuse({ intent: "fix", startSeconds: 1.375, endSeconds: 3.0417 }, /at least 2 s/);
  refuse({ intent: "end", startSeconds: 3.375 }, /at least 2 s/);

  assert.match(T.shotRetakeClipRefusal(clip(65)) ?? "", /a stretch can be retaken in a take of at least 3 s \(73 frames\)/);
  assert.match(T.shotRetakeClipRefusal(clip(120)) ?? "", /^This take has 120 frames\. LTX retakes a clip of 8n\+1 frames/);
  assert.match(T.shotRetakeClipRefusal(clip(121, { width: 1900 })) ?? "", /32-pixel grid/);
  assert.match(T.shotRetakeClipRefusal(clip(121, { fps: 0 })) ?? "", /frame rate could not be read/);
  assert.match(T.shotRetakeClipRefusal(clip(433)) ?? "", /latent positions/, "the Lab's one-pass ceiling (99,960 positions) holds");
  assert.deepEqual(T.shotRetakeStartOptions(clip(120), "fix"), []);
  assert.equal(T.shotRetakeDefaultStretch(clip(120), "end"), null);
});

test("a retake request needs words and a whole seed; the words are kept exactly as typed", () => {
  const words = "  She turns to look over her shoulder.\n";
  assert.deepEqual(C.assertShotRetakeTakeRequest({ instruction: words, seed: 9 }), { instruction: words, seed: 9 });
  assert.throws(() => C.assertShotRetakeTakeRequest({ instruction: "   ", seed: 9 }), /Say what happens in the stretch/);
  assert.throws(() => C.assertShotRetakeTakeRequest({ instruction: "x".repeat(4001), seed: 9 }), /limited to 4000 characters/);
  assert.throws(() => C.assertShotRetakeTakeRequest({ instruction: "walk", seed: -1 }), /non-negative whole number/);
  assert.throws(() => C.assertShotRetakeTakeRequest({ instruction: "walk", seed: 1.5 }), /non-negative whole number/);
});

const RUN = "5c1e0f0a-2222-4222-8222-222222222222";
const snapshot = (over = {}) => ({
  projectId: "proj-1", shotId: "shot-1", candidateId: RUN, packageId: "ltx25-retake",
  sourceClip: { filename: "take_00001_.mp4", subfolder: "video/proj", type: "output", clipRunId: "run-take", sha256: "b".repeat(64), byteLength: 1234, extension: "mp4" },
  clip: { width: 1920, height: 1088, frames: 121, fps: 24 },
  intent: "fix", startSeconds: 1.375, endSeconds: 3.375, stretchFrames: { first: 33, last: 80 },
  instruction: "A figure walks the neon walkway.", seed: 42, saveCrf: 23, outputPrefix: "video/proj/shot_ltx_retake", ...over,
});

test("a retake payload binds exactly its snapshot, pictures only, and refuses every tampered fact", () => {
  const payload = C.createShotRetakeTakePayload(C.shotRetakeTakeSourceSnapshot(snapshot()));
  const bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual([...bound.keys()], ["sourceVideo", "prompt", "seed", "startSeconds", "endSeconds", "retakeMode", "sampler", "saveCrf", "bitDepth", "outputPrefix"]);
  assert.equal(bound.get("sourceVideo"), `zerobandwidth-runs/${RUN}/source-video-0-${"b".repeat(64)}.mp4`, "the Run-owned copy named by the clip's hash");
  assert.equal(bound.get("prompt"), "A figure walks the neon walkway.", "the words, nothing added");
  assert.deepEqual(
    [bound.get("seed"), bound.get("startSeconds"), bound.get("endSeconds"), bound.get("retakeMode"), bound.get("sampler"), bound.get("saveCrf"), bound.get("bitDepth"), bound.get("outputPrefix")],
    [42, 1.375, 3.375, "replace_video", "euler", 23, 8, "video/proj/shot_ltx_retake"],
  );
  assert.deepEqual([payload.package.artifactId, payload.package.expectedRevisionId], ["ltx25-retake", PKG.LTX25_RETAKE_REVISION_ID]);
  assert.equal(payload.engine, "ltx");
  assert.deepEqual([payload.resource.type, payload.resource.id, payload.recipe.id], ["ltx-clip-candidate", RUN, "shot-retake-take"]);
  assert.equal(C.isShotRetakeTakePayload(payload), true);
  assert.equal(C.assertShotRetakeTakePayload(structuredClone(payload)).resource.id, RUN);
  /* An "end" snapshot records the take's end as its end. */
  assert.equal(C.shotRetakeTakeSourceSnapshot(snapshot({ intent: "end", startSeconds: 3.0417, endSeconds: END, stretchFrames: { first: 73, last: 120 } })).endSeconds, END);

  const tamper = (mutate, pattern) => {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(() => C.assertShotRetakeTakePayload(copy), pattern);
  };
  const binding = (copy, slot) => copy.bindings.find((entry) => entry.slotId === slot);
  tamper((copy) => { binding(copy, "retakeMode").value = "replace_audio_and_video"; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "retakeMode").value = "replace_audio"; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "prompt").value = "She runs."; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "seed").value = 43; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "startSeconds").value = 1.0417; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "endSeconds").value = END; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sampler").value = "euler_ancestral"; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "saveCrf").value = 12; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sourceVideo").value = binding(copy, "sourceVideo").value.replace("b".repeat(64), "c".repeat(64)); }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sourceVideo").value = binding(copy, "sourceVideo").value.replace(RUN, randomUUID()); }, /not this Run's own input selector/);
  tamper((copy) => { copy.bindings = copy.bindings.filter((entry) => entry.slotId !== "retakeMode"); }, /retake/);
  tamper((copy) => { copy.resource.sourceSnapshot.instruction = "She runs."; }, /does not match its SHA-256/);
  tamper((copy) => { copy.resource.sourceSnapshot.endSeconds = END; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.startSeconds = 0; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.stretchFrames = { first: 33, last: 81 }; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.clip.frames = 120; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.intent = "end"; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.intent = "both"; }, /malformed/);
  tamper((copy) => { copy.resource.sourceSnapshot.saveCrf = 18; }, /malformed/);
  tamper((copy) => { copy.resource.sourceSnapshot.packageId = "ltx25-lab-retake"; }, /malformed/);
  tamper((copy) => { copy.package = { artifactId: LAB_PKG.LTX25_LAB_RETAKE_PACKAGE_ID, expectedRevisionId: `${LAB_PKG.LTX25_LAB_RETAKE_PACKAGE_ID}@sha256:${LAB_PKG.LTX25_LAB_RETAKE_SOURCE_SHA256}` }; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.engine = "z-image"; }, /retake/);
  tamper((copy) => { copy.recipe.version = "2"; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.intent = { mode: "replace_audio" }; }, /carries no intent/);
});

const SHOT_WORDS = "A figure walks the neon walkway.";

async function shotWithClip() {
  const project = await store.createProject({ name: `Retake ${randomUUID().slice(0, 6)}` });
  const shot = await store.addShot(project.id, { label: "Walkway", prompt: SHOT_WORDS });
  const bytes = Buffer.from(`isolated clip bytes ${project.id}`);
  const ref = { filename: `${shot.id}_take_00001_.mp4`, subfolder: "video/retake-test", type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), bytes);
  await store.updateShot(project.id, shot.id, { clip: ref, clipRunId: "run-take", status: "completed", stage: "done" });
  return { projectId: project.id, shotId: shot.id, clip: ref, slug: project.slug, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
}

function sparkDependencies(fixture, runId, extra = {}) {
  const frames = extra.frames ?? 121;
  delete extra.frames;
  return {
    hardwareProfileId: () => "dgx-spark",
    newRunId: typeof runId === "function" ? runId : () => runId,
    probe: async () => ({ seconds: frames / 24, width: 1920, height: 1088, fps: 24, audioSha256: "d".repeat(64) }),
    countFrames: async (ref, clipRunId) => ({ ref, clipRunId, sha256: fixture.sha256, byteLength: fixture.byteLength, frameCount: frames, fpsNumerator: 24, fpsDenominator: 1 }),
    compile: (request) => compileWorkflowPackage(request, { workflowsDir: templatesDir }),
    ensureWorker() {},
    ...extra,
  };
}

const fixRequest = { intent: "fix", startSeconds: 1.375, endSeconds: 3.375, instruction: SHOT_WORDS, seed: 42 };
const endRequest = { intent: "end", startSeconds: 3.0417, instruction: "She stops and turns to face the city.", seed: 7 };
const noRead = (name) => async () => { throw new Error(`${name} must not be reached off the Spark`); };

test("off the DGX Spark a retake is refused by name before the shot, the clip or the catalog is read, and the panel reads nothing", async () => {
  await assert.rejects(
    SERVER.admitShotRetakeTake({ projectId: "p", shotId: "s", ...fixRequest }, {
      hardwareProfileId: () => "rtx5090",
      getProject: noRead("getProject"), identify: noRead("identify"), probe: noRead("probe"), countFrames: noRead("countFrames"),
      compile: noRead("compile"), stageInput: noRead("stageInput"),
    }),
    (error) => error instanceof SERVER.ShotRetakeTakeError && error.status === 409 && /"Retake a stretch" runs only on the DGX Spark/.test(error.message),
  );
  const fixture = await shotWithClip();
  const quiet = await SERVER.projectShotRetakeTakes(fixture, {
    hardwareProfileId: () => "rtx5090", listCandidates: noRead("listCandidates"), identify: noRead("identify"), probe: noRead("probe"),
  });
  assert.match(quiet.hostRefusal, /runs only on the DGX Spark/);
  assert.deepEqual([quiet.candidates, quiet.clip, quiet.minutes], [[], null, null], "the 5090 is offered nothing and reads nothing");
  assert.equal(await SERVER.projectShotRetakeTakes({ projectId: fixture.projectId, shotId: "missing" }, { hardwareProfileId: () => "rtx5090" }), null);
});

test("on the DGX Spark the panel reads the take's facts, the rough time and the shot's own words", async () => {
  const fixture = await shotWithClip();
  const projection = await SERVER.projectShotRetakeTakes(fixture, sparkDependencies(fixture, randomUUID()));
  assert.equal(projection.hostRefusal, null);
  assert.equal(projection.clipRefusal, null);
  assert.deepEqual(
    [projection.clip.width, projection.clip.height, projection.clip.frames, projection.clip.fps, projection.clip.seconds],
    [1920, 1088, 121, 24, 121 / 24],
  );
  assert.equal(projection.minutes, 5);
  assert.equal(projection.words, SHOT_WORDS);
  assert.deepEqual([projection.busy, projection.running, projection.candidates], [false, false, []]);
});

test("on the DGX Spark a fix admits one Shot-scoped Run on the clip's exact bytes, pictures only, and records its candidate; a second is refused", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  const projection = await SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.deepEqual([job.kind, job.resourceType, job.resourceId, job.projectId, job.shotId, job.stage], ["workflow-package", "ltx-clip-candidate", runId, fixture.projectId, fixture.shotId, "clip"]);
  const source = job.payload.resource.sourceSnapshot;
  assert.deepEqual([source.sourceClip.sha256, source.sourceClip.byteLength, source.sourceClip.clipRunId], [fixture.sha256, fixture.byteLength, "run-take"], "the exact source take");
  assert.deepEqual(source.clip, { width: 1920, height: 1088, frames: 121, fps: 24 }, "the counted frames");
  assert.deepEqual([source.intent, source.startSeconds, source.endSeconds, source.stretchFrames, source.seed, source.saveCrf], ["fix", 1.375, 3.375, { first: 33, last: 80 }, 42, 23]);
  assert.equal(source.outputPrefix, `video/${fixture.slug}/walkway_ltx_retake`);
  const bound = (slot) => job.payload.bindings.find((b) => b.slotId === slot).value;
  assert.deepEqual([bound("prompt"), bound("retakeMode"), bound("sampler")], [SHOT_WORDS, "replace_video", "euler"]);
  const staged = path.join(process.env.COMFY_INPUT_DIR, bound("sourceVideo"));
  assert.equal(createHash("sha256").update(await fs.readFile(staged)).digest("hex"), fixture.sha256, "the Run reads a frozen copy of the clip's exact bytes");
  const receipt = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  assert.equal(receipt.packageId, "ltx25-retake");
  assert.equal(receipt.inputs.length, 1);
  const candidate = await ingredients.getRenderById(runId);
  assert.deepEqual(
    [candidate.lane, candidate.candidateKind, candidate.projectId, candidate.shotId, candidate.status, candidate.promptId, candidate.prompt, candidate.seed],
    ["ltx-clip-candidate", "retake-stretch", fixture.projectId, fixture.shotId, "rendering", runId, SHOT_WORDS, 42],
  );
  assert.deepEqual(projection.candidates.map((c) => [c.id, c.state, c.intent, c.startSeconds, c.endSeconds, c.fromCurrentClip]), [[runId, "queued", "fix", 1.375, 3.375, true]]);
  assert.equal(projection.running, true);
  const shot = (await store.getProject(fixture.projectId)).shots[0];
  assert.deepEqual([shot.clip.filename, shot.clipRunId], [fixture.clip.filename, "run-take"], "the Shot is untouched");

  /* The ledger keeps a second Run off the Shot while this one is active. */
  await assert.rejects(
    SERVER.admitShotRetakeTake({ ...fixture, ...endRequest }, sparkDependencies(fixture, randomUUID())),
    (error) => error.status === 409 && /Another render owns this shot right now; wait for it to finish\./.test(error.message),
  );
});

test("redoing the end binds the artist's words and runs the stretch to the take's end", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotRetakeTake({ ...fixture, ...endRequest }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const source = job.payload.resource.sourceSnapshot;
  assert.deepEqual([source.intent, source.startSeconds, source.endSeconds, source.stretchFrames, source.instruction, source.seed], ["end", 3.0417, END, { first: 73, last: 120 }, endRequest.instruction, 7]);
  assert.equal(job.payload.bindings.find((b) => b.slotId === "endSeconds").value, END);
});

test("a fix binds the shot's own words only exactly as they stand: other words, or words the shot has since changed, are refused before anything is read", async () => {
  const fixture = await shotWithClip();
  const touched = [];
  const guard = {
    identify: async () => { touched.push("identify"); throw new Error("must not read"); },
    stageInput: async () => { touched.push("stage"); throw new Error("must not stage"); },
  };
  await assert.rejects(
    SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest, instruction: "She waves both hands." }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 409 && /A fixed stretch keeps the shot's own words/.test(error.message),
  );
  await store.updateShot(fixture.projectId, fixture.shotId, { motionPrompt: "She walks faster." });
  await assert.rejects(
    SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 409 && /not the shot's words as they stand now/.test(error.message),
    "the words the panel showed before the shot changed are not bound",
  );
  assert.deepEqual(touched, []);
  /* The shot's current words are admitted. */
  const runId = randomUUID();
  await SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest, instruction: "She walks faster." }, sparkDependencies(fixture, runId));
  assert.equal(getJob(runId).payload.resource.sourceSnapshot.instruction, "She walks faster.");
});

test("a stretch the take does not admit, bad words, an unknown intent or no clip are refused before anything is staged", async () => {
  const fixture = await shotWithClip();
  const staged = [];
  const guard = { stageInput: async () => { staged.push(1); throw new Error("must not stage"); }, createAdmitting: () => { staged.push("ledger"); throw new Error("must not admit"); } };
  const refused = async (request, pattern, status = 409, extra = {}) => assert.rejects(
    SERVER.admitShotRetakeTake({ ...fixture, ...request }, sparkDependencies(fixture, randomUUID(), { ...guard, ...extra })),
    (error) => error.status === status && pattern.test(error.message),
    JSON.stringify(request),
  );
  await refused({ ...fixRequest, startSeconds: 1.4 }, /starts from the take's frame grid/);
  await refused({ ...fixRequest, endSeconds: END }, /A fixed stretch ends before the take does/);
  await refused({ ...fixRequest, startSeconds: 0 }, /opening is kept/);
  await refused({ ...endRequest, startSeconds: 3.375 }, /at least 2 s/);
  await refused({ ...endRequest, endSeconds: 4.7083 }, /runs the stretch to the take's end/);
  await refused({ ...fixRequest }, /^This take has 120 frames/, 409, { frames: 120 });
  await refused({ ...endRequest, instruction: " " }, /Say what happens in the stretch/, 400);
  await refused({ ...fixRequest, intent: "both" }, /intent "fix"/, 400);
  await refused({ ...fixRequest }, /changed while it was being read/, 409, { countFrames: async (ref) => ({ ref, sha256: "f".repeat(64), byteLength: fixture.byteLength, frameCount: 121, fpsNumerator: 24, fpsDenominator: 1 }) });
  const project = await store.createProject({ name: "No clip" });
  const empty = await store.addShot(project.id, { label: "Empty", prompt: "Nothing yet." });
  await assert.rejects(
    SERVER.admitShotRetakeTake({ projectId: project.id, shotId: empty.id, ...endRequest }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 409 && /has no clip yet/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitShotRetakeTake({ projectId: project.id, shotId: "missing", ...endRequest }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 404,
  );
  assert.deepEqual(staged, []);
});

test("the clip candidate adapter reads the retake's Recipe: claims, settles and prepares only its own candidate, and refuses the GPU off the Spark", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  assert.equal(payload.recipe.id, "shot-retake-take");
  ADAPTER.assertRunIdentity(payload, run);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, shotId: "other-shot" }), /does not match/);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, id: randomUUID() }), /does not match/);
  assert.equal(ADAPTER.sourceName(payload), `Retake 1.38-3.38 s on shot ${fixture.shotId.slice(0, 8)}`);
  assert.equal(ADAPTER.telemetry(payload).kind, "workflow-package-retake-take");

  await withProfile("rtx5090", async () => {
    assert.throws(() => ADAPTER.enginePreparation(payload), /"Retake a stretch" runs only on the DGX Spark/);
  });
  await withProfile("dgx-spark", async () => {
    const preparation = ADAPTER.enginePreparation(payload);
    assert.equal(preparation.engine, "ltx");
    assert.equal(preparation.forceUnload, true, "resident sketch and still models are unloaded before the LTX load");
  });

  assert.equal((await ADAPTER.claim({ payload, run })).outcome, "already-owned");
  assert.equal((await ADAPTER.claim({ payload, run: { ...run, id: randomUUID() } })).outcome, "busy", "another Run id does not own this candidate");
  const output = { filename: "walkway_ltx_retake_00001_.mp4", subfolder: "video/retake-test", type: "output" };
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "adopted");
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "already-adopted");
  assert.equal((await ADAPTER.fail({ payload, run, reason: "late failure" })).outcome, "stale", "a settled candidate is not failed afterwards");
  assert.equal((await ingredients.getRenderById(runId)).status, "completed");
  assert.equal((await store.getProject(fixture.projectId)).shots[0].clip.filename, fixture.clip.filename, "settling never promotes the Shot");
});

async function settledRetake(fixture, output) {
  const runId = randomUUID();
  await SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  await ADAPTER.adopt({ payload, run, output });
  const settle = (ref, role = "generated-clip") => cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?")
    .run(new Date().toISOString(), JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role, mediaKind: "video", cardinality: "one", ref, sha256: "e".repeat(64), byteLength: 99 } }), runId);
  return { runId, settle };
}

test("using a retake needs its Run's recorded output, then makes it the shot's take and keeps the old clip as a past take", async () => {
  const fixture = await shotWithClip();
  const output = { filename: "walkway_ltx_retake_00002_.mp4", subfolder: "video/retake-test", type: "output" };
  const runId = randomUUID();
  await SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest }, sparkDependencies(fixture, runId));
  const deps = sparkDependencies(fixture, runId);
  const use = () => SERVER.useShotRetakeTake({ ...fixture, candidateId: runId }, deps);
  await assert.rejects(use(), /Only a finished retake/, "a running candidate cannot be used");
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  await ADAPTER.adopt({ payload: ADAPTER.parsePayload(job.payload), run, output });
  await assert.rejects(use(), /Only a finished retake/, "a settled candidate whose Run has not succeeded cannot be used");
  const settle = (ref, role = "generated-clip") => cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?")
    .run(new Date().toISOString(), JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role, mediaKind: "video", cardinality: "one", ref, sha256: "e".repeat(64), byteLength: 99 } }), runId);
  settle({ ...output, filename: "some_other_file.mp4" });
  await assert.rejects(use(), /Only a finished retake/, "the Run must have recorded exactly this clip");
  settle(output, "source-video");
  await assert.rejects(use(), /Only a finished retake/, "and recorded it as its generated clip");
  settle(output);
  await assert.rejects(SERVER.useShotRetakeTake({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }, deps), /does not belong to this shot/);

  const used = await use();
  assert.deepEqual(used.shot.clip, output);
  assert.equal(used.shot.clipRunId, runId);
  assert.deepEqual(used.shot.takes.at(-1).clip, fixture.clip, "the replaced clip is a past take");
  assert.equal(used.shot.takes.at(-1).clipRunId, "run-take");
  assert.equal(used.candidates.find((c) => c.id === runId).inUse, true);
  assert.equal((await use()).shot.takes.length, used.shot.takes.length, "using it again changes nothing");

  /* The shot's take is not discarded here. */
  await assert.rejects(SERVER.discardShotRetakeTake({ ...fixture, candidateId: runId }, deps), (error) => error.status === 409 && /the shot's take now/.test(error.message));
  assert.ok(await ingredients.getRenderById(runId), "the record stays");
});

test("stopping a retake asks only its own active Run to stop; a queued or drawing retake is not discarded", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotRetakeTake({ ...fixture, ...fixRequest }, sparkDependencies(fixture, runId));
  const deps = sparkDependencies(fixture, runId);
  const deletions = [];
  await assert.rejects(
    SERVER.discardShotRetakeTake({ ...fixture, candidateId: runId }, { ...deps, deleteCandidate: async (input) => { deletions.push(input); return { outcome: "deleted", render: null }; } }),
    (error) => error.status === 409 && /stop it before discarding it/.test(error.message),
  );
  assert.deepEqual(deletions, [], "the store is not asked to delete a queued retake");
  const stops = [];
  const projection = await SERVER.stopShotRetakeTake({ ...fixture, candidateId: runId }, { ...deps, requestStop: (id) => { stops.push(id); return null; } });
  assert.deepEqual(stops, [runId]);
  assert.equal(projection.candidates[0].id, runId);
  await SERVER.stopShotRetakeTake({ ...fixture, candidateId: runId }, deps);
  assert.equal(getJob(runId).stopRequested, true, "the real ledger records the stop for the worker");
  await assert.rejects(SERVER.stopShotRetakeTake({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }, deps), /does not belong to this shot/);
});

test("discarding a finished retake that is not the shot's take removes its record and leaves the shot's take", async () => {
  const fixture = await shotWithClip();
  const output = { filename: "walkway_ltx_retake_00003_.mp4", subfolder: "video/retake-test", type: "output" };
  const { runId, settle } = await settledRetake(fixture, output);
  settle(output);
  const deps = sparkDependencies(fixture, runId);
  await assert.rejects(SERVER.discardShotRetakeTake({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }, deps), /does not belong to this shot/);
  const projection = await SERVER.discardShotRetakeTake({ ...fixture, candidateId: runId }, deps);
  assert.deepEqual(projection.candidates, [], "it leaves the panel");
  assert.equal(await ingredients.getRenderById(runId), null);
  const shot = (await store.getProject(fixture.projectId)).shots[0];
  assert.deepEqual([shot.clip, shot.clipRunId], [fixture.clip, "run-take"], "the Shot keeps its take");
  assert.equal(getJob(runId).status, "succeeded", "the Run and its receipt stay");
  await assert.rejects(SERVER.discardShotRetakeTake({ ...fixture, candidateId: runId }, deps), (error) => error.status === 404, "a discarded retake is gone");
});

test("a paused picture picks the stretch: the start is the last grid place at or before it (what is before the start is kept), a fix's end the first at or after it", () => {
  const starts = T.shotRetakeStartOptions(clip(), "end");
  assert.equal(T.shotRetakeStartAtOrBefore(starts, 1.4), 1.375, "never after the paused picture");
  assert.equal(T.shotRetakeStartAtOrBefore(starts, 1.375), 1.375, "on a grid place, that place");
  assert.equal(T.shotRetakeStartAtOrBefore(starts, 0), starts[0], "before the first place, the first");
  assert.equal(T.shotRetakeStartAtOrBefore(starts, 99), starts.at(-1), "past the last place, the last");
  assert.equal(T.shotRetakeStartAtOrBefore([], 2), null);

  const ends = T.shotRetakeEndOptions(clip(), "fix", 1.375);
  assert.equal(T.shotRetakeEndAtOrAfter(ends, 3.5), 3.7083, "never before the paused picture");
  assert.equal(T.shotRetakeEndAtOrAfter(ends, 1), 3.375, "too early, the first admissible end");
  assert.equal(T.shotRetakeEndAtOrAfter(ends, 99), 4.7083, "too late, the last");
  assert.equal(T.shotRetakeEndAtOrAfter([], 2), null);
});
