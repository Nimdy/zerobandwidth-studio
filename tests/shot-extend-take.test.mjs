/**
 * MAKE A SHOT'S TAKE LONGER (2026-12-06, DGX Spark only). Held here: the production graph is the R&D Lab's Extend byte
 * for byte except its default output prefix, pinned, catalogued sovereign and declared DGX-only; the lengths a clip is
 * offered are the Lab's grid held to the 481 frames at 1920x1088 the Spark has decoded and saved (§8dw), not the Lab's
 * 385; every other machine refuses by name before anything is read and again before the worker prepares the GPU; the
 * payload binds exactly its snapshot; a real admission creates one Shot-scoped Run on the clip's exact bytes through
 * the clip candidate ledger, so every other Run stays off the Shot; the shared clip candidate adapter reads the longer
 * take's Recipe; and a result becomes the shot's take only when its Run recorded exactly that clip, with the old clip
 * kept as a past take.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const REPO = path.resolve(import.meta.dirname, "..");
const T = await import("@/lib/projects/shot-extend-take");
const C = await import("@/lib/projects/shot-extend-take-contract");
const SERVER = await import("@/lib/projects/shot-extend-take-server");
const PKG = await import("@/lib/comfy/ltx25-extend-package");
const LAB_PKG = await import("@/lib/comfy/ltx25-lab-extend-package");
const LAB = await import("@/lib/lab/lab-extend");
const { LTX25_MAX_SECONDS } = await import("@/lib/comfy/ltx-timing");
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

test("the shot's longer-take graph is the Lab Extend graph with only its default prefix changed, pinned, sovereign and DGX-only", async () => {
  const raw = await fs.readFile(path.join(templatesDir, "ltx25-extend.json"));
  const labRaw = await fs.readFile(path.join(templatesDir, "ltx25-lab-extend.json"));
  assert.equal(createHash("sha256").update(raw).digest("hex"), PKG.LTX25_EXTEND_SOURCE_SHA256, "the template matches its pin");
  assert.equal(createHash("sha256").update(labRaw).digest("hex"), LAB_PKG.LTX25_LAB_EXTEND_SOURCE_SHA256, "the Lab graph is untouched");
  assert.notEqual(PKG.LTX25_EXTEND_SOURCE_SHA256, LAB_PKG.LTX25_LAB_EXTEND_SOURCE_SHA256, "two catalog rows never share one revision");
  const shot = withoutPrefix(JSON.parse(raw.toString("utf8")));
  const lab = withoutPrefix(JSON.parse(labRaw.toString("utf8")));
  assert.deepEqual(shot.copy, lab.copy, "every node and input but the prefix is the Lab's");
  assert.deepEqual(shot.prefixes, ["video/shots/extend"]);
  assert.deepEqual(lab.prefixes, ["video/lab/extend"]);

  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PKG.LTX25_EXTEND_PACKAGE_ID);
  assert.ok(entry, "catalogued");
  assert.equal(entry.expectedRawSha256, PKG.LTX25_EXTEND_SOURCE_SHA256);
  assert.equal(entry.operationalStatus, "sovereign", "routable: the wiring axis, not a verdict");
  assert.equal(entry.modelManifest.manifestSha256, LAB_PKG.LTX25_LAB_EXTEND_MODEL_MANIFEST.manifestSha256, "no model dependency added");
  assert.deepEqual(
    entry.declaredSlots.map(({ id, path: slotPath, valueKind }) => ({ id, slotPath, valueKind })),
    LAB_PKG.LTX25_LAB_EXTEND_DECLARED_SLOTS.map(({ id, path: slotPath, valueKind }) => ({ id, slotPath, valueKind })),
  );
  assert.deepEqual(HOSTS.workflowPackageHosts(PKG.LTX25_EXTEND_PACKAGE_ID), ["dgx-spark"]);
  assert.equal(T.shotExtendHostRefusal("dgx-spark"), null);
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.match(T.shotExtendHostRefusal(machine) ?? "", /"Make this shot longer" runs only on the DGX Spark/, `${machine} refuses by name`);
  }
});

const clip = (frames, over = {}) => ({ width: 1920, height: 1088, fps: 24, frames, hasAudio: true, ...over });

test("a clip is offered 2 s to 20 s on the eight-frame grid, held to the 481 frames at full size the Spark has made (§8dw), not the Lab's 385", () => {
  /* A 5.6 s take: every length up to the 481-frame bound, each with the largest context the one pass holds. */
  const options = T.shotExtendOptions(clip(135));
  assert.equal(options[0].frames, 48, "2 s first");
  assert.equal(options[0].seconds, 2);
  assert.equal(options.at(-1).frames, 344, "135 + 344 = 479 frames, the last stop under 481");
  assert.ok(options.every((option) => option.frames % 8 === 0 && (option.contextFrames - 1) % 8 === 0));
  assert.ok(options.every((option) => 135 + option.frames <= 481));
  const five = T.shotExtendDefaultOption(options);
  assert.deepEqual(
    [five.frames, five.seconds, five.contextFrames, five.contextSeconds, five.outputSeconds, five.minutes],
    [120, 5, 129, 5.375, 10.625, 10],
    "about five seconds first, reading as much of the clip as fits",
  );
  assert.equal(T.shotExtendWords(five), "Adds 5 s that carry on from the end of this clip, so the take becomes 10.6 s. About 10 min to render.");

  /* A 16.7 s take: the Lab refuses it at 385 frames; a shot is held to the measured 481, so it can still add 2 s to 3.3 s. */
  assert.match(LAB.labExtendClipRefusal(clip(400)) ?? "", /385 frames/);
  assert.equal(T.shotExtendClipRefusal(clip(400)), null);
  assert.deepEqual(T.shotExtendOptions(clip(400)).map((option) => option.frames), [48, 56, 64, 72, 80]);
  assert.deepEqual(T.shotExtendOptions(clip(433)).map((option) => option.frames), [48], "433 + 48 = 481, exactly the bound");
  assert.match(T.shotExtendClipRefusal(clip(434)) ?? "", /^This take is already 18\.1 s at 1920x1088\. Even 2 s more would pass the longest clip the Spark has made at full size \(20 s at 1920x1088\)/);
  assert.deepEqual(T.shotExtendOptions(clip(434)), []);

  /* The model's 20 s is the longest addition; the grid never offers past it. */
  assert.ok(T.shotExtendOptions(clip(73)).every((option) => option.seconds <= LTX25_MAX_SECONDS));

  assert.match(T.shotExtendClipRefusal(clip(72)) ?? "", /a take can be carried on from a clip of at least .* \(73 frames\)/);
  assert.match(T.shotExtendClipRefusal(clip(120, { fps: 0 })) ?? "", /frame rate could not be read/);
  assert.match(T.shotExtendClipRefusal(clip(120, { width: 1900 })) ?? "", /32-pixel grid/);
});

test("the door admits exactly an offered length and says why anything else is not one", () => {
  const planned = T.planShotExtend(clip(135), 5);
  assert.equal(planned.option.contextSeconds, 5.375);
  assert.equal(planned.plan.output.frames, 255);
  assert.match(T.planShotExtend(clip(135), 4.9).refusal, /^4\.9 s is not a length this clip can be carried on by: .* On this clip it can add 2 s to 14\.3 s\.$/);
  assert.match(T.planShotExtend(clip(135), 15).refusal, /is not a length this clip can be carried on by/, "past the held bound is refused, never moved to the nearest");
  assert.equal(T.planShotExtend(clip(135), "5").refusal, "Choose how many seconds to add.");
  assert.match(T.planShotExtend(clip(434), 2).refusal, /^This take is already 18\.1 s/);
});

test("a longer take request needs words and a whole seed; the words are kept exactly as typed", () => {
  const words = "  She keeps walking toward the door.\n";
  assert.deepEqual(C.assertShotExtendTakeRequest({ instruction: words, seed: 9 }), { instruction: words, seed: 9 });
  assert.throws(() => C.assertShotExtendTakeRequest({ instruction: "   ", seed: 9 }), /Say what happens in the new seconds/);
  assert.throws(() => C.assertShotExtendTakeRequest({ instruction: "x".repeat(4001), seed: 9 }), /limited to 4000 characters/);
  assert.throws(() => C.assertShotExtendTakeRequest({ instruction: "walk", seed: -1 }), /non-negative whole number/);
  assert.throws(() => C.assertShotExtendTakeRequest({ instruction: "walk", seed: 1.5 }), /non-negative whole number/);
});

const RUN = "5c1e0f0a-1111-4111-8111-111111111111";
const snapshot = (over = {}) => ({
  projectId: "proj-1", shotId: "shot-1", candidateId: RUN, packageId: "ltx25-extend",
  sourceClip: { filename: "take_00001_.mp4", subfolder: "video/proj", type: "output", clipRunId: "run-take", sha256: "b".repeat(64), byteLength: 1234, extension: "mp4" },
  clip: { width: 1920, height: 1088, frames: 135, fps: 24 },
  contextSeconds: 5.375, extendSeconds: 5, instruction: "She keeps walking toward the door.", seed: 42, saveCrf: 23,
  outputPrefix: "video/proj/shot_ltx_extend", ...over,
});

test("a longer take payload binds exactly its snapshot and refuses every tampered fact", () => {
  const payload = C.createShotExtendTakePayload(C.shotExtendTakeSourceSnapshot(snapshot()));
  const bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual([...bound.keys()], ["sourceVideo", "prompt", "seed", "contextSeconds", "extendSeconds", "sampler", "saveCrf", "bitDepth", "outputPrefix"]);
  assert.equal(bound.get("sourceVideo"), `zerobandwidth-runs/${RUN}/source-video-0-${"b".repeat(64)}.mp4`, "the Run-owned copy named by the clip's hash");
  assert.equal(bound.get("prompt"), "She keeps walking toward the door.", "the artist's words, nothing added");
  assert.deepEqual(
    [bound.get("seed"), bound.get("contextSeconds"), bound.get("extendSeconds"), bound.get("sampler"), bound.get("saveCrf"), bound.get("bitDepth"), bound.get("outputPrefix")],
    [42, 5.375, 5, "euler_ancestral", 23, 8, "video/proj/shot_ltx_extend"],
  );
  assert.deepEqual([payload.package.artifactId, payload.package.expectedRevisionId], ["ltx25-extend", PKG.LTX25_EXTEND_REVISION_ID]);
  assert.equal(payload.engine, "ltx");
  assert.deepEqual([payload.resource.type, payload.resource.id, payload.recipe.id], ["ltx-clip-candidate", RUN, "shot-extend-take"]);
  assert.equal(C.isShotExtendTakePayload(payload), true);
  assert.equal(C.assertShotExtendTakePayload(structuredClone(payload)).resource.id, RUN);

  const tamper = (mutate, pattern) => {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(() => C.assertShotExtendTakePayload(copy), pattern);
  };
  const binding = (copy, slot) => copy.bindings.find((entry) => entry.slotId === slot);
  tamper((copy) => { binding(copy, "prompt").value = "She runs."; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "seed").value = 43; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "extendSeconds").value = 6; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "contextSeconds").value = 2.0417; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sampler").value = "euler"; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "saveCrf").value = 12; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sourceVideo").value = binding(copy, "sourceVideo").value.replace("b".repeat(64), "c".repeat(64)); }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sourceVideo").value = binding(copy, "sourceVideo").value.replace(RUN, randomUUID()); }, /not this Run's own input selector/);
  tamper((copy) => { copy.bindings = copy.bindings.filter((entry) => entry.slotId !== "bitDepth"); }, /longer take/);
  tamper((copy) => { copy.resource.sourceSnapshot.instruction = "She runs."; }, /does not match its SHA-256/);
  tamper((copy) => { copy.resource.sourceSnapshot.contextSeconds = 2.0417; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.extendSeconds = 15; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.clip.frames = 434; }, /not this clip's plan/);
  tamper((copy) => { copy.resource.sourceSnapshot.saveCrf = 18; }, /malformed/);
  tamper((copy) => { copy.resource.sourceSnapshot.packageId = "ltx25-lab-extend"; }, /malformed/);
  tamper((copy) => { copy.package = { artifactId: LAB_PKG.LTX25_LAB_EXTEND_PACKAGE_ID, expectedRevisionId: `${LAB_PKG.LTX25_LAB_EXTEND_PACKAGE_ID}@sha256:${LAB_PKG.LTX25_LAB_EXTEND_SOURCE_SHA256}` }; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.engine = "z-image"; }, /longer take/);
  tamper((copy) => { copy.recipe.version = "2"; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.intent = { extra: "words" }; }, /carries no intent/);
});

async function shotWithClip() {
  const project = await store.createProject({ name: `Extend ${randomUUID().slice(0, 6)}` });
  const shot = await store.addShot(project.id, { label: "Walkway", prompt: "A figure walks the neon walkway." });
  const bytes = Buffer.from(`isolated clip bytes ${project.id}`);
  const ref = { filename: `${shot.id}_take_00001_.mp4`, subfolder: "video/extend-test", type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename), bytes);
  await store.updateShot(project.id, shot.id, { clip: ref, clipRunId: "run-take", status: "completed", stage: "done" });
  return { projectId: project.id, shotId: shot.id, clip: ref, slug: project.slug, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length };
}

function sparkDependencies(fixture, runId, extra = {}) {
  const frames = extra.frames ?? 135;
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

const request = { extendSeconds: 5, instruction: "She keeps walking toward the door.", seed: 42 };
const noRead = (name) => async () => { throw new Error(`${name} must not be reached off the Spark`); };

test("off the DGX Spark a longer take is refused by name before the shot, the clip or the catalog is read, and the panel reads nothing", async () => {
  await assert.rejects(
    SERVER.admitShotExtendTake({ projectId: "p", shotId: "s", ...request }, {
      hardwareProfileId: () => "rtx5090",
      getProject: noRead("getProject"), identify: noRead("identify"), probe: noRead("probe"), countFrames: noRead("countFrames"),
      compile: noRead("compile"), stageInput: noRead("stageInput"),
    }),
    (error) => error instanceof SERVER.ShotExtendTakeError && error.status === 409 && /"Make this shot longer" runs only on the DGX Spark/.test(error.message),
  );
  const fixture = await shotWithClip();
  const quiet = await SERVER.projectShotExtendTakes(fixture, {
    hardwareProfileId: () => "rtx5090", listCandidates: noRead("listCandidates"), identify: noRead("identify"), probe: noRead("probe"),
  });
  assert.match(quiet.hostRefusal, /runs only on the DGX Spark/);
  assert.deepEqual([quiet.options, quiet.candidates, quiet.clip], [[], [], null], "the 5090 is offered nothing and reads nothing");
  assert.equal(await SERVER.projectShotExtendTakes({ projectId: fixture.projectId, shotId: "missing" }, { hardwareProfileId: () => "rtx5090" }), null);
});

test("on the DGX Spark the panel offers this clip's lengths, about five seconds first, and the shot's own words", async () => {
  const fixture = await shotWithClip();
  const projection = await SERVER.projectShotExtendTakes(fixture, sparkDependencies(fixture, randomUUID()));
  assert.equal(projection.hostRefusal, null);
  assert.equal(projection.clipRefusal, null);
  assert.deepEqual(projection.clip, { seconds: 135 / 24, width: 1920, height: 1088, fps: 24 });
  assert.equal(projection.suggested.seconds, 5);
  assert.deepEqual(projection.options, T.shotExtendOptions(clip(135)), "the panel offers what the door admits");
  assert.match(projection.words, /figure walks the neon walkway/i);
  assert.deepEqual([projection.busy, projection.running, projection.candidates], [false, false, []]);
});

test("on the DGX Spark a longer take admits one Shot-scoped Run on the clip's exact bytes and records its candidate; a second is refused", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  const projection = await SERVER.admitShotExtendTake({ ...fixture, ...request }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.deepEqual([job.kind, job.resourceType, job.resourceId, job.projectId, job.shotId, job.stage], ["workflow-package", "ltx-clip-candidate", runId, fixture.projectId, fixture.shotId, "clip"]);
  const source = job.payload.resource.sourceSnapshot;
  assert.deepEqual([source.sourceClip.sha256, source.sourceClip.byteLength, source.sourceClip.clipRunId], [fixture.sha256, fixture.byteLength, "run-take"]);
  assert.deepEqual(source.clip, { width: 1920, height: 1088, frames: 135, fps: 24 }, "the counted frames, not the probe's estimate");
  assert.deepEqual([source.extendSeconds, source.contextSeconds, source.seed, source.saveCrf], [5, 5.375, 42, 23]);
  assert.equal(source.outputPrefix, `video/${fixture.slug}/walkway_ltx_extend`);
  assert.equal(job.payload.bindings.find((b) => b.slotId === "prompt").value, request.instruction, "the words exactly as typed");
  const staged = path.join(process.env.COMFY_INPUT_DIR, job.payload.bindings.find((b) => b.slotId === "sourceVideo").value);
  assert.equal(createHash("sha256").update(await fs.readFile(staged)).digest("hex"), fixture.sha256, "the Run reads a frozen copy of the clip's exact bytes");
  const receipt = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  assert.equal(receipt.packageId, "ltx25-extend");
  assert.equal(receipt.inputs.length, 1);
  const candidate = await ingredients.getRenderById(runId);
  assert.deepEqual(
    [candidate.lane, candidate.candidateKind, candidate.projectId, candidate.shotId, candidate.status, candidate.promptId, candidate.prompt, candidate.seed],
    ["ltx-clip-candidate", "extend-take", fixture.projectId, fixture.shotId, "rendering", runId, request.instruction, 42],
  );
  assert.deepEqual(projection.candidates.map((c) => [c.id, c.state, c.addedSeconds, c.outputSeconds, c.fromCurrentClip]), [[runId, "queued", 5, 10.625, true]]);
  assert.equal(projection.running, true);
  const shot = (await store.getProject(fixture.projectId)).shots[0];
  assert.deepEqual([shot.clip.filename, shot.clipRunId], [fixture.clip.filename, "run-take"], "the Shot is untouched");

  /* The ledger keeps a second Run off the Shot while this one is active. */
  await assert.rejects(
    SERVER.admitShotExtendTake({ ...fixture, ...request, extendSeconds: 2 }, sparkDependencies(fixture, randomUUID())),
    (error) => error.status === 409 && /Another render owns this shot right now; wait for it to finish\./.test(error.message),
  );
});

test("with COCKPIT_ENCODE_PROFILE=spark-master a longer take saves at CRF 12", async () => {
  const saved = process.env.COCKPIT_ENCODE_PROFILE;
  process.env.COCKPIT_ENCODE_PROFILE = "spark-master";
  try {
    const fixture = await shotWithClip();
    const runId = randomUUID();
    await SERVER.admitShotExtendTake({ ...fixture, ...request }, sparkDependencies(fixture, runId));
    const job = getJob(runId);
    assert.equal(job.payload.resource.sourceSnapshot.saveCrf, 12);
    assert.equal(job.payload.bindings.find((b) => b.slotId === "saveCrf").value, 12);
  } finally {
    if (saved === undefined) delete process.env.COCKPIT_ENCODE_PROFILE; else process.env.COCKPIT_ENCODE_PROFILE = saved;
  }
});

test("a length the clip does not offer, a take already at the Spark's longest, bad words or no clip are refused before anything is staged", async () => {
  const fixture = await shotWithClip();
  const staged = [];
  const guard = { stageInput: async () => { staged.push(1); throw new Error("must not stage"); }, createAdmitting: () => { staged.push("ledger"); throw new Error("must not admit"); } };
  await assert.rejects(
    SERVER.admitShotExtendTake({ ...fixture, ...request, extendSeconds: 15 }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 409 && /15 s is not a length this clip can be carried on by/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitShotExtendTake({ ...fixture, ...request, extendSeconds: 2 }, sparkDependencies(fixture, randomUUID(), { ...guard, frames: 434 })),
    (error) => error.status === 409 && /This take is already 18\.1 s at 1920x1088/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitShotExtendTake({ ...fixture, ...request, instruction: " " }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 400 && /Say what happens in the new seconds/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitShotExtendTake({ ...fixture, ...request }, sparkDependencies(fixture, randomUUID(), { ...guard, countFrames: async (ref) => ({ ref, sha256: "f".repeat(64), byteLength: fixture.byteLength, frameCount: 135, fpsNumerator: 24, fpsDenominator: 1 }) })),
    (error) => error.status === 409 && /changed while it was being read/.test(error.message),
  );
  const project = await store.createProject({ name: "No clip" });
  const empty = await store.addShot(project.id, { label: "Empty", prompt: "Nothing yet." });
  await assert.rejects(
    SERVER.admitShotExtendTake({ projectId: project.id, shotId: empty.id, ...request }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 409 && /has no clip yet/.test(error.message),
  );
  await assert.rejects(
    SERVER.admitShotExtendTake({ projectId: project.id, shotId: "missing", ...request }, sparkDependencies(fixture, randomUUID(), { ...guard })),
    (error) => error.status === 404,
  );
  assert.deepEqual(staged, []);
});

test("the clip candidate adapter reads the longer take's Recipe: claims, settles and prepares only its own candidate, and refuses the GPU off the Spark", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotExtendTake({ ...fixture, ...request }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  assert.equal(payload.recipe.id, "shot-extend-take");
  ADAPTER.assertRunIdentity(payload, run);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, shotId: "other-shot" }), /does not match/);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, id: randomUUID() }), /does not match/);
  assert.equal(ADAPTER.sourceName(payload), `Longer take (+5 s) on shot ${fixture.shotId.slice(0, 8)}`);
  assert.equal(ADAPTER.telemetry(payload).kind, "workflow-package-extend-take");

  await withProfile("rtx5090", async () => {
    assert.throws(() => ADAPTER.enginePreparation(payload), /"Make this shot longer" runs only on the DGX Spark/);
  });
  await withProfile("dgx-spark", async () => {
    const preparation = ADAPTER.enginePreparation(payload);
    assert.equal(preparation.engine, "ltx");
    assert.equal(preparation.forceUnload, true, "resident sketch and still models are unloaded before the LTX load");
  });

  assert.equal((await ADAPTER.claim({ payload, run })).outcome, "already-owned");
  assert.equal((await ADAPTER.claim({ payload, run: { ...run, id: randomUUID() } })).outcome, "busy", "another Run id does not own this candidate");
  const output = { filename: "walkway_ltx_extend_00001_.mp4", subfolder: "video/extend-test", type: "output" };
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "adopted");
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "already-adopted");
  assert.equal((await ADAPTER.fail({ payload, run, reason: "late failure" })).outcome, "stale", "a settled candidate is not failed afterwards");
  assert.equal((await ingredients.getRenderById(runId)).status, "completed");
  assert.equal((await store.getProject(fixture.projectId)).shots[0].clip.filename, fixture.clip.filename, "settling never promotes the Shot");
});

test("using a longer take needs its Run's recorded output, then makes it the shot's take and keeps the old clip as a past take", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotExtendTake({ ...fixture, ...request }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  const output = { filename: "walkway_ltx_extend_00002_.mp4", subfolder: "video/extend-test", type: "output" };
  const deps = sparkDependencies(fixture, runId);
  const use = () => SERVER.useShotExtendTake({ ...fixture, candidateId: runId }, deps);

  await assert.rejects(use(), /Only a finished longer take/, "a running candidate cannot be used");
  await ADAPTER.adopt({ payload, run, output });
  await assert.rejects(use(), /Only a finished longer take/, "a settled candidate whose Run has not succeeded cannot be used");
  const settle = (ref, role = "generated-clip") => cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?")
    .run(new Date().toISOString(), JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role, mediaKind: "video", cardinality: "one", ref, sha256: "e".repeat(64), byteLength: 99 } }), runId);
  settle({ ...output, filename: "some_other_file.mp4" });
  await assert.rejects(use(), /Only a finished longer take/, "the Run must have recorded exactly this clip");
  settle(output, "source-video");
  await assert.rejects(use(), /Only a finished longer take/, "and recorded it as its generated clip");
  settle(output);
  await assert.rejects(SERVER.useShotExtendTake({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }, deps), /does not belong to this shot/);

  const used = await use();
  assert.deepEqual(used.shot.clip, output);
  assert.equal(used.shot.clipRunId, runId);
  assert.deepEqual(used.shot.takes.at(-1).clip, fixture.clip, "the replaced clip is a past take");
  assert.equal(used.shot.takes.at(-1).clipRunId, "run-take");
  assert.equal(used.candidates.find((c) => c.id === runId).inUse, true);
  assert.equal((await use()).shot.takes.length, used.shot.takes.length, "using it again changes nothing");
});

test("stopping a longer take asks only its own active Run to stop", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotExtendTake({ ...fixture, ...request }, sparkDependencies(fixture, runId));
  const stops = [];
  const deps = sparkDependencies(fixture, runId);
  const projection = await SERVER.stopShotExtendTake({ ...fixture, candidateId: runId }, { ...deps, requestStop: (id) => { stops.push(id); return null; } });
  assert.deepEqual(stops, [runId]);
  assert.equal(projection.candidates[0].id, runId);
  await SERVER.stopShotExtendTake({ ...fixture, candidateId: runId }, deps);
  assert.equal(getJob(runId).stopRequested, true, "the real ledger records the stop for the worker");
  await assert.rejects(SERVER.stopShotExtendTake({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }, deps), /does not belong to this shot/);
});
