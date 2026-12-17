/**
 * THE CREATIVE LAB CLIP EFFECTS (2026-09-14, DGX Spark only). Held here: the
 * seven graphs are the official V2V IC-LoRA wiring pinned byte-for-byte and
 * declared DGX-only; every other machine refuses each effect by name, before
 * admission reads anything and again before the worker prepares the GPU; a
 * request with an unfilled draft blank, a size the effect does not offer or a
 * strength out of range is refused; the payload binds exactly its snapshot; a
 * real admission creates one Shot-scoped Run on the clip's exact bytes whose
 * ledger shape keeps every other Run off the Shot; the adapter claims, settles
 * and fails only its own candidate; and a result becomes the Shot's clip only
 * when its Run recorded exactly that clip, with the old clip kept as a take.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const REPO = path.resolve(import.meta.dirname, "..");
const E = await import("@/lib/projects/clip-effects");
const C = await import("@/lib/projects/shot-clip-effect-workflow-package-contract");
const SERVER = await import("@/lib/projects/shot-clip-effect-workflow-package-server");
const P = await import("@/lib/comfy/ltx25-ic-lora-packages");
const I2V = await import("@/lib/comfy/ltx25-i2v-two-stage-package");
const store = await import("@/lib/projects/store");
const ingredients = await import("@/lib/projects/ingredients-store");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const HOSTS = await import("@/lib/system/hardware/workflow-hosts");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { SHOT_CLIP_EFFECT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER: ADAPTER, DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS } = await import("@/lib/projects/workflow-package-resource-adapter");
const { readWorkflowPackageRuntimeCheckpoint } = await import("@/lib/receipts/workflow-package-runtime");

const EFFECT_IDS = ["deblur", "decompression", "colorization", "day-to-night", "clean-plate", "water-simulation", "pixel-upscaler-x2"];
const templatesDir = path.join(REPO, "templates");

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

test("the seven Creative Lab effect graphs are the official V2V wiring pinned byte-for-byte, differing only in their LoRA, and declared DGX-only", async () => {
  assert.deepEqual(P.LTX25_IC_LORA_PACKAGES.map((entry) => entry.effectId), EFFECT_IDS);
  assert.deepEqual(E.CLIP_EFFECTS.map((entry) => entry.id), EFFECT_IDS);
  const normalised = new Set();
  for (const pkg of P.LTX25_IC_LORA_PACKAGES) {
    const raw = await fs.readFile(path.join(templatesDir, pkg.relativePath));
    assert.equal(createHash("sha256").update(raw).digest("hex"), pkg.sourceSha256, `${pkg.relativePath} matches its pin`);
    const graph = JSON.parse(raw.toString("utf8"));
    const lora = pkg.modelManifest.artifacts.find((artifact) => artifact.role === "ic-lora");
    assert.equal(graph["3011"].inputs.lora_name, lora.locator.replace(/^loras\//, ""));
    /* The INT8 transformer and Gemma every finished Spark clip used; the BF16 pair OOM-killed ComfyUI on the first live run. */
    const twoStage = I2V.LTX25_I2V_TWO_STAGE_MODEL_DEPENDENCIES;
    assert.equal(`diffusion_models/${graph["3010"].inputs.unet_name}`, twoStage[0].locator);
    assert.equal(`text_encoders/${graph["3014"].inputs.clip_name}`, twoStage[2].locator);
    assert.deepEqual(pkg.modelManifest.artifacts.find((a) => a.role === "ltx-transformer").sha256, twoStage[0].sha256);
    assert.deepEqual(pkg.modelManifest.artifacts.find((a) => a.role === "text-encoder").sha256, twoStage[2].sha256);
    for (const node of Object.values(graph).filter((n) => n.class_type === "CLIPTextEncode")) assert.equal(node.inputs.text, "", "no words live in the graph");
    /* The official wiring: guide from the loader's own downscale factor, frozen source audio, 8 distilled sigmas at CFG 1, guides cropped. */
    assert.deepEqual(graph["3031"].inputs.latent_downscale_factor, ["3011", 1]);
    assert.deepEqual(graph["3034"].inputs.audio_latent, ["3033", 2]);
    assert.equal(graph["3041"].inputs.cfg, 1);
    assert.equal(graph["3043"].inputs.sigmas, "1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0");
    assert.deepEqual(graph["3050"].inputs.samples, ["3046", 2]);
    assert.equal(stableJsonSha256({ version: pkg.modelManifest.version, artifacts: pkg.modelManifest.artifacts }), pkg.modelManifest.manifestSha256);
    const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === pkg.packageId);
    assert.ok(entry, `${pkg.packageId} is catalogued`);
    assert.equal(entry.expectedRawSha256, pkg.sourceSha256);
    assert.deepEqual(HOSTS.workflowPackageHosts(pkg.packageId), ["dgx-spark"]);
    const copy = structuredClone(graph);
    delete copy["3011"].inputs.lora_name;
    delete copy["3011"]._meta;
    delete copy["9"].inputs.filename_prefix;
    normalised.add(JSON.stringify(copy));
  }
  assert.equal(normalised.size, 1, "the LoRA (and its default prefix) is the only difference between the seven graphs");
  assert.ok(DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve("ltx-clip-candidate"), "the worker has an adapter for the ledger's clip candidate shape");
});

test("only the DGX Spark offers clip effects, and every other machine refuses each by name", () => {
  assert.deepEqual(E.clipEffectsOn("dgx-spark"), EFFECT_IDS);
  for (const machine of ["rtx5090", "generic-nvidia", null, undefined]) {
    assert.deepEqual(E.clipEffectsOn(machine), [], `${machine} offers none`);
    for (const id of EFFECT_IDS) {
      assert.match(E.clipEffectHardwareRefusal(id, machine) ?? "", /runs only on the DGX Spark/, `${id} on ${machine}`);
    }
  }
  assert.equal(E.clipEffectHardwareRefusal("not-an-effect", "dgx-spark"), "That clip effect does not exist.");
});

const good = { effectId: "deblur", instruction: "Reference shows a walkway, heavily out of focus. DEBLUR a walkway.", seed: 42, shortSide: 544, loraStrength: 1 };

test("a clip effect request refuses an unfilled blank, a size the effect does not offer and a strength outside its range", () => {
  assert.deepEqual(C.assertShotClipEffectRequest(good), good);
  const refused = (over, pattern) => assert.throws(() => C.assertShotClipEffectRequest({ ...good, ...over }), pattern);
  refused({ effectId: "sharpen" }, /Choose one of the clip effects/);
  refused({ instruction: "  " }, /needs an instruction/);
  refused({ instruction: `ADD WATER ${E.CLIP_EFFECT_DRAFT_BLANK}.` }, /Fill in \[describe this\]/);
  refused({ shortSide: 720 }, /Deblur offers the sizes 544, 704, 1088/);
  refused({ effectId: "day-to-night", shortSide: 1088 }, /Day to night offers the sizes 448, 544, 704/);
  refused({ loraStrength: 1.6 }, /between 0.5 and 1.5/);
  refused({ loraStrength: Number.NaN }, /between 0.5 and 1.5/);
  refused({ seed: -1 }, /non-negative whole number/);
  refused({ seed: 1.5 }, /non-negative whole number/);
  /* Every draft that needs the artist's words says so with the blank; the ones that do not are admissible as drafted. */
  for (const effect of E.CLIP_EFFECTS) {
    const draft = effect.draft("A figure walks the neon walkway.");
    const needsWords = ["colorization", "day-to-night", "water-simulation"].includes(effect.id);
    assert.equal(draft.includes(E.CLIP_EFFECT_DRAFT_BLANK), needsWords, `${effect.id} draft blank`);
    if (!needsWords) assert.ok(C.assertShotClipEffectRequest({ ...good, effectId: effect.id, shortSide: effect.sizes[0], instruction: draft }));
  }
  assert.match(E.CLIP_EFFECTS[0].draft("A figure walks the neon walkway."), /^Reference shows a figure walks the neon walkway, heavily out of focus/);
  assert.match(E.CLIP_EFFECTS[0].draft("Bandwidth walks on Neon Beach at night."), /^Reference shows Bandwidth walks on Neon Beach at night, heavily out of focus/, "a name keeps its capital");
});

const RUN = "5c1e0f0a-1111-4111-8111-111111111111";
const snapshot = (over = {}) => ({
  projectId: "proj-1", shotId: "shot-1", candidateId: RUN, effectId: "deblur", packageId: "ltx25-ic-lora-deblur",
  sourceClip: { filename: "take_00001_.mp4", subfolder: "video/proj", type: "output", clipRunId: "run-take", sha256: "b".repeat(64), byteLength: 1234, extension: "mp4" },
  instruction: good.instruction, seed: 42, shortSide: 544, loraStrength: 1, outputPrefix: "video/proj/shot_ltx_effect_deblur", ...over,
});

test("a clip effect payload binds exactly its snapshot and refuses every tampered fact", () => {
  const payload = C.createShotClipEffectPayload(C.shotClipEffectSourceSnapshot(snapshot()));
  const bound = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.equal(bound.get("sourceVideo"), `zerobandwidth-runs/${RUN}/source-video-0-${"b".repeat(64)}.mp4`, "the Run-owned copy named by the clip's hash");
  assert.equal(bound.get("prompt"), good.instruction);
  assert.deepEqual([bound.get("seed"), bound.get("shortSide"), bound.get("loraStrength"), bound.get("outputPrefix")], [42, 544, 1, "video/proj/shot_ltx_effect_deblur"]);
  assert.equal(payload.package.artifactId, "ltx25-ic-lora-deblur");
  assert.equal(payload.engine, "ltx");
  assert.equal(payload.resource.type, "ltx-clip-candidate");
  assert.equal(payload.resource.id, RUN);
  assert.equal(C.assertShotClipEffectPayload(structuredClone(payload)).resource.id, RUN);

  const tamper = (mutate, pattern) => {
    const copy = structuredClone(payload);
    mutate(copy);
    assert.throws(() => C.assertShotClipEffectPayload(copy), pattern);
  };
  const binding = (copy, slot) => copy.bindings.find((entry) => entry.slotId === slot);
  tamper((copy) => { binding(copy, "prompt").value = "DEBLUR something else"; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "seed").value = 43; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "shortSide").value = 1088; }, /each derived from its source snapshot/);
  tamper((copy) => { binding(copy, "sourceVideo").value = binding(copy, "sourceVideo").value.replace("b".repeat(64), "c".repeat(64)); }, /each derived from its source snapshot/);
  tamper((copy) => { copy.bindings.push({ slotId: "prompt", value: good.instruction }); }, /payload is malformed/);
  tamper((copy) => { copy.bindings = copy.bindings.filter((entry) => entry.slotId !== "loraStrength"); }, /binds exactly/);
  tamper((copy) => { copy.resource.sourceSnapshot.instruction = "DEBLUR else"; }, /does not match its SHA-256/);
  const colorization = P.ltx25IcLoraPackageFor("colorization");
  tamper((copy) => { copy.package = { artifactId: colorization.packageId, expectedRevisionId: colorization.revisionId }; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.package.artifactId = colorization.packageId; }, /payload is malformed/);
  tamper((copy) => { copy.engine = "z-image"; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.modelManifest = P.ltx25IcLoraPackageFor("colorization").modelManifest; }, /Recipe, package, engine, or output identity/);
  tamper((copy) => { copy.resource.sourceSnapshot.packageId = "ltx25-ic-lora-colorization"; }, /malformed/);
  tamper((copy) => { copy.intent = { extra: "words" }; }, /carries no intent/);
});

async function shotWithClip({ audio = true } = {}) {
  const project = await store.createProject({ name: `Effect ${randomUUID().slice(0, 6)}` });
  const shot = await store.addShot(project.id, { label: "Walkway", prompt: "A figure walks the neon walkway." });
  const bytes = Buffer.from(`isolated clip bytes ${project.id}`);
  const clip = { filename: `${shot.id}_take_00001_.mp4`, subfolder: "video/effects-test", type: "output" };
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder, clip.filename), bytes);
  await store.updateShot(project.id, shot.id, { clip, clipRunId: "run-take", status: "completed", stage: "done" });
  return { projectId: project.id, shotId: shot.id, clip, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, audio };
}

function sparkDependencies(fixture, runId, extra = {}) {
  const frames = extra.frames ?? 120;
  delete extra.frames;
  return {
    hardwareProfileId: () => "dgx-spark",
    newRunId: typeof runId === "function" ? runId : () => runId,
    probe: async () => ({ seconds: frames / 24, width: 1920, height: 1088, fps: 24, audioSha256: fixture.audio ? "d".repeat(64) : null }),
    countFrames: async (ref, clipRunId) => ({ ref, clipRunId, sha256: fixture.sha256, byteLength: fixture.byteLength, frameCount: frames, fpsNumerator: 24, fpsDenominator: 1 }),
    compile: (request) => compileWorkflowPackage(request, { workflowsDir: templatesDir }),
    ensureWorker() {},
    ...extra,
  };
}

const noRead = (name) => async () => { throw new Error(`${name} must not be reached off the Spark`); };

test("off the DGX Spark a clip effect is refused by name before the shot, the clip or the catalog is read", async () => {
  await assert.rejects(
    SERVER.admitShotClipEffect({ projectId: "p", shotId: "s", ...good }, {
      hardwareProfileId: () => "rtx5090",
      getProject: noRead("getProject"), identify: noRead("identify"), probe: noRead("probe"), compile: noRead("compile"), stageInput: noRead("stageInput"),
    }),
    (error) => error instanceof SERVER.ShotClipEffectError && error.status === 409 && /"Deblur" runs only on the DGX Spark/.test(error.message),
  );
  const projection = await SERVER.projectShotClipEffects({ projectId: (await shotWithClip()).projectId, shotId: "missing" }, { hardwareProfileId: () => "rtx5090" });
  assert.equal(projection, null);
  const fixture = await shotWithClip();
  const quiet = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "rtx5090", listCandidates: noRead("listCandidates") });
  assert.deepEqual(quiet.effects, [], "the 5090 is offered nothing and its candidate store is not read");
});

test("on the DGX Spark a clip effect admits one Shot-scoped Run on the clip's exact bytes and records its candidate", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  const projection = await SERVER.admitShotClipEffect({ ...fixture, ...good }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  assert.equal(job.status, "queued");
  assert.deepEqual([job.kind, job.resourceType, job.resourceId, job.projectId, job.shotId, job.stage], ["workflow-package", "ltx-clip-candidate", runId, fixture.projectId, fixture.shotId, "clip"]);
  const source = job.payload.resource.sourceSnapshot;
  assert.deepEqual([source.sourceClip.sha256, source.sourceClip.byteLength, source.sourceClip.clipRunId], [fixture.sha256, fixture.byteLength, "run-take"]);
  assert.equal(job.payload.bindings.find((b) => b.slotId === "prompt").value, good.instruction, "the accepted instruction, byte for byte");
  const staged = path.join(process.env.COMFY_INPUT_DIR, job.payload.bindings.find((b) => b.slotId === "sourceVideo").value);
  assert.equal(createHash("sha256").update(await fs.readFile(staged)).digest("hex"), fixture.sha256, "the Run reads a frozen copy of the clip's exact bytes");
  const receipt = readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch });
  /* With no encode switch the Spark executes the effect's first graph; its CRF-12 revision is opt-in until measured. */
  assert.equal(receipt.packageId, "ltx25-ic-lora-deblur");
  assert.equal(source.packageId, "ltx25-ic-lora-deblur");
  assert.equal(receipt.inputs.length, 1);
  const candidate = await ingredients.getRenderById(runId);
  assert.deepEqual([candidate.lane, candidate.candidateKind, candidate.projectId, candidate.shotId, candidate.status, candidate.promptId], ["ltx-clip-candidate", "clip-effect", fixture.projectId, fixture.shotId, "rendering", runId]);
  assert.deepEqual(projection.candidates.map((c) => [c.id, c.state, c.effectLabel, c.shortSide]), [[runId, "queued", "Deblur", 544]]);
  assert.equal(projection.running, true);
  assert.equal((await store.getProject(fixture.projectId)).shots[0].clip.filename, fixture.clip.filename, "the Shot is untouched");

  /* The ledger keeps a second Run off the Shot while this one is active. */
  await assert.rejects(
    SERVER.admitShotClipEffect({ ...fixture, ...good, effectId: "decompression" }, sparkDependencies(fixture, randomUUID())),
    (error) => error.status === 409 && /Another Run owns this shot/.test(error.message),
  );
});

test("with COCKPIT_ENCODE_PROFILE=spark-master a single-pass effect Run on the Spark executes, and receipts, the CRF-12 revision", async () => {
  const saved = process.env.COCKPIT_ENCODE_PROFILE;
  process.env.COCKPIT_ENCODE_PROFILE = "spark-master";
  try {
    const fixture = await shotWithClip();
    const runId = randomUUID();
    await SERVER.admitShotClipEffect({ ...fixture, ...good }, sparkDependencies(fixture, runId));
    const job = getJob(runId);
    assert.equal(job.payload.resource.sourceSnapshot.packageId, "ltx25-ic-lora-deblur-crf12");
    assert.equal(job.payload.package.artifactId, "ltx25-ic-lora-deblur-crf12");
    assert.equal(readWorkflowPackageRuntimeCheckpoint({ runId, evidenceEpoch: job.payload.evidenceEpoch }).packageId, "ltx25-ic-lora-deblur-crf12");
  } finally {
    if (saved === undefined) delete process.env.COCKPIT_ENCODE_PROFILE; else process.env.COCKPIT_ENCODE_PROFILE = saved;
  }
});

test("a clip larger than one pass at the chosen size is planned in windows, and a size too large for a two-second window is refused before anything is staged", async () => {
  assert.equal(C.shotClipEffectLatentPositions({ width: 1920, height: 1088, frames: 145 }, 544), 9690, "the measured clip that finished");
  assert.equal(C.shotClipEffectLatentPositions({ width: 1920, height: 1088, frames: 385 }, 544), 24990, "the measured clip that froze the Spark");
  assert.equal(C.SHOT_CLIP_EFFECT_MAX_LATENT_POSITIONS, 8236, "15% headroom under the measurement");
  assert.equal(C.shotClipEffectMaxFrames({ width: 1920, height: 1088 }, 544), 121, "the Creative Lab training length");
  assert.equal(C.shotClipEffectLatentPositions({ width: 1088, height: 1920, frames: 145 }, 544), 9690, "portrait reads the same");
  const W = await import("@/lib/projects/clip-effect-windows");
  assert.deepEqual(W.planClipEffectWindows({ totalFrames: 385, windowFrames: 145 }).map((w) => [w.startFrame, w.frames]), [[0, 145], [129, 145], [240, 145]]);
  assert.deepEqual(W.planClipEffectWindows({ totalFrames: 145, windowFrames: 145 }).map((w) => [w.startFrame, w.frames]), [[0, 145]], "a clip that fits is one pass");
  const fixture = await shotWithClip();
  const staged = [];
  await assert.rejects(
    SERVER.admitShotClipEffect({ ...fixture, ...good, shortSide: 1088 }, sparkDependencies(fixture, randomUUID(), {
      stageInput: async () => { staged.push(1); throw new Error("must not stage"); },
      createWindowed: async () => { staged.push("record"); throw new Error("must not record"); },
    })),
    (error) => error.status === 409 && /120 frames; at 1088px one pass fits only 25 frames \(1\.0 s\) with the memory headroom kept, too short to cut it into windows/.test(error.message),
  );
  assert.deepEqual(staged, []);
});

test("a clip without an audio track, or a shot without a clip, is refused by name", async () => {
  const silent = await shotWithClip({ audio: false });
  await assert.rejects(SERVER.admitShotClipEffect({ ...silent, ...good }, sparkDependencies(silent, randomUUID())), /no audio track/);
  const project = await store.createProject({ name: "No clip" });
  const shot = await store.addShot(project.id, { label: "Empty", prompt: "Nothing yet." });
  await assert.rejects(SERVER.admitShotClipEffect({ projectId: project.id, shotId: shot.id, ...good }, sparkDependencies(silent, randomUUID())), /has no clip yet/);
});

test("the clip effect adapter claims, settles and fails only its own candidate, and refuses the GPU off the Spark", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotClipEffect({ ...fixture, ...good }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  ADAPTER.assertRunIdentity(payload, run);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, shotId: "other-shot" }), /does not match/);
  assert.throws(() => ADAPTER.assertRunIdentity(payload, { ...run, stage: null }), /exact project and Shot scope/);

  await withProfile("rtx5090", async () => {
    assert.throws(() => ADAPTER.enginePreparation(payload), /"Deblur" runs only on the DGX Spark/);
  });
  await withProfile("dgx-spark", async () => {
    const preparation = ADAPTER.enginePreparation(payload);
    assert.equal(preparation.engine, "ltx");
    assert.equal(preparation.forceUnload, true, "resident sketch and still models are unloaded before the LTX load");
    assert.equal(preparation.minFreeBytes, undefined, "the INT8 load keeps the engine's own floor");
  });

  assert.equal((await ADAPTER.claim({ payload, run })).outcome, "already-owned");
  assert.equal((await ADAPTER.claim({ payload, run: { ...run, id: randomUUID() } })).outcome, "busy", "another Run id does not own this candidate");
  const output = { filename: "walkway_ltx_effect_deblur_00001_.mp4", subfolder: "video/effects-test", type: "output" };
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "adopted");
  assert.equal((await ADAPTER.adopt({ payload, run, output })).outcome, "already-adopted");
  const failed = await ADAPTER.fail({ payload, run, reason: "late failure" });
  assert.equal(failed.outcome, "stale", "a settled candidate is not failed afterwards");
  assert.equal(failed.exactRunOwnerReleased, true);
  assert.equal((await ingredients.getRenderById(runId)).status, "completed");
  assert.equal((await store.getProject(fixture.projectId)).shots[0].clip.filename, fixture.clip.filename, "settling never promotes the Shot");
});

test("using an effect result needs its Run's recorded output, then swaps it in and keeps the old clip as a past take", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotClipEffect({ ...fixture, ...good }, sparkDependencies(fixture, runId));
  const job = getJob(runId);
  const run = { id: job.id, projectId: job.projectId, shotId: job.shotId, stage: job.stage, resourceType: job.resourceType, resourceId: job.resourceId };
  const payload = ADAPTER.parsePayload(job.payload);
  const output = { filename: "walkway_ltx_effect_deblur_00002_.mp4", subfolder: "video/effects-test", type: "output" };
  const use = () => SERVER.useShotClipEffectCandidate({ ...fixture, candidateId: runId }, { hardwareProfileId: () => "dgx-spark" });

  await assert.rejects(use(), /Only a finished effect result/, "a running candidate cannot be used");
  await ADAPTER.adopt({ payload, run, output });
  await assert.rejects(use(), /Only a finished effect result/, "a settled candidate whose Run has not succeeded cannot be used");

  const settle = (ref) => cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded', finished_at = ?, result_json = ? WHERE id = ?")
    .run(new Date().toISOString(), JSON.stringify({ workflowPackageOutput: { contractVersion: 1, role: "generated-clip", mediaKind: "video", cardinality: "one", ref, sha256: "e".repeat(64), byteLength: 99 } }), runId);
  settle({ ...output, filename: "some_other_file.mp4" });
  await assert.rejects(use(), /Only a finished effect result/, "the Run must have recorded exactly this clip");
  settle(output);
  await assert.rejects(SERVER.useShotClipEffectCandidate({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }), /does not belong to this shot/);

  const used = await use();
  assert.deepEqual(used.shot.clip, output);
  assert.equal(used.shot.clipRunId, runId);
  assert.deepEqual(used.shot.takes.at(-1).clip, fixture.clip, "the replaced clip is a past take");
  assert.equal(used.shot.takes.at(-1).clipRunId, "run-take");
  assert.equal(used.candidates.find((c) => c.id === runId).inUse, true);
  assert.equal((await use()).shot.takes.length, used.shot.takes.length, "using it again changes nothing");
});

test("stopping an effect asks only its own active Run to stop", async () => {
  const fixture = await shotWithClip();
  const runId = randomUUID();
  await SERVER.admitShotClipEffect({ ...fixture, ...good }, sparkDependencies(fixture, runId));
  const stops = [];
  const projection = await SERVER.stopShotClipEffect({ ...fixture, candidateId: runId }, { hardwareProfileId: () => "dgx-spark", requestStop: (id) => { stops.push(id); return null; } });
  assert.deepEqual(stops, [runId]);
  assert.equal(projection.candidates[0].id, runId);
  await SERVER.stopShotClipEffect({ ...fixture, candidateId: runId }, { hardwareProfileId: () => "dgx-spark" });
  assert.equal(getJob(runId).stopRequested, true, "the real ledger records the stop for the worker");
  await assert.rejects(SERVER.stopShotClipEffect({ projectId: fixture.projectId, shotId: "another-shot", candidateId: runId }), /does not belong to this shot/);
});

test("the projection carries the clip's own pixels on the Spark, and none when they cannot be read", async () => {
  const fixture = await shotWithClip();
  const read = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "dgx-spark", clipSize: async () => ({ seconds: 2.7, width: 1216, height: 704 }) });
  const fps = (await store.getProject(fixture.projectId)).shots[0].fps;
  assert.deepEqual(read.clipSize, { width: 1216, height: 704, frames: Math.round(2.7 * fps) });
  const unread = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "dgx-spark" });
  assert.equal(unread.clipSize, null, "the fixture's bytes are not a video: the panel still opens");
  const elsewhere = await SERVER.projectShotClipEffects(fixture, { hardwareProfileId: () => "rtx5090", clipSize: noRead("clipSize") });
  assert.equal(elsewhere.clipSize, null);
});
