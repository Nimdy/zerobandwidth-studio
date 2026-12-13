/**
 * RETAKE A STRETCH (2026-11-20): the R&D Lab's half of Lightricks' Retake.
 *
 * Held here, against the real code, with no GPU, no ComfyUI and no worker:
 *  - the plan places the stretch as the mask node does (LTXVSetAudioVideoMaskByTime,
 *    the rule stated in lib/lab/lab-retake.ts) frame for frame, half-to-even
 *    rounding included, and refuses each of the vendor's rules in a plain
 *    sentence (break: lower LAB_RETAKE_MIN_SECTION_SECONDS, or drop the 8n+1
 *    check from labRetakeClipRefusal);
 *  - the graph binds the stretch, the mode and the levers into exactly the
 *    nodes their Declared Slots name, the mode reaches the mask's two booleans
 *    through StringContains, and the untouched modality is the source's own;
 *  - a Run whose stretch runs past its clip, or whose clip is off LTX's grid,
 *    is refused at the Lab's door by name before anything is staged, whoever
 *    posts it (break: drop the refuseRetakeOutsideClip call from admitOne);
 *    one that fits is admitted and its receipt records the stretch;
 *  - the plan route reads a stored clip and says what it is;
 *  - the page sends exactly the closed intent `labRetakeRunRequest` builds,
 *    the words as typed, and never lists projects' clips.
 */
import { after, afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { writeClip } from "./lab-media-fixtures.mjs";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const retake = await import("@/lib/lab/lab-retake");
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const runInputs = await import("@/lib/projects/workflow-package-run-inputs");
const { LAB_MODES, labPackageIds } = await import("@/lib/lab/lab-modes");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { labRecipeFromReceipt } = await import("@/lib/lab/lab-recipe");
const { labTakeRetakeWords } = await import("@/lib/lab/lab-take-facts");
const { labTakeLane } = await import("@/lib/lab/lab-take-lanes");
const { workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");
const planRoute = await import("@/app/api/lab/retake/plan/route");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");

const PACKAGE = "ltx25-lab-retake";
const templatesDir = path.resolve(import.meta.dirname, "..", "templates");
const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const COMPILE = { compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }) };
const revision = () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PACKAGE);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
};
/* A Lab take's shape: 1920x1088, 121 frames, 24 fps, with sound. */
const TAKE = { width: 1920, height: 1088, frames: 121, fps: 24, hasAudio: true };
const ask = (startSeconds, endSeconds, mode = "replace_audio_and_video") => ({ startSeconds, endSeconds, mode });

/* ---------------------------------------------------------------- the plan */

test("on a stretch that sits on the latent grid, the pictures regenerated are exactly the frames asked", () => {
  const boundaries = retake.labRetakeBoundaries(TAKE);
  assert.equal(boundaries.length, 17, "121 frames are 16 latent frames, plus the clip's end");
  assert.deepEqual(boundaries.slice(0, 5), [0, 0.0417, 0.375, 0.7083, 1.0417], "frame 0, then every eighth frame from frame 1, in seconds");
  assert.equal(boundaries.at(-1), 5.0417, "the last handle is the clip's end (121 / 24 s)");
  const planned = retake.planLabRetake(TAKE, ask(boundaries[4], boundaries[11]));
  assert.ok("plan" in planned, planned.refusal);
  const { plan } = planned;
  assert.deepEqual(
    { firstLatent: plan.video.firstLatent, endLatent: plan.video.endLatent, firstFrame: plan.video.firstFrame, lastFrame: plan.video.lastFrame, frames: plan.video.frames },
    { firstLatent: 4, endLatent: 11, firstFrame: 25, lastFrame: 80, frames: 56 },
  );
  assert.equal(plan.onGrid, true);
  assert.equal(plan.clip.positions, 60 * 34 * 16, "one pass over the WHOLE clip: 32,640 positions");
  /* The sound: round(1.0417 x 25) = 26 to round(3.375 x 25) + 1 = 85, the node's own +1. */
  assert.deepEqual({ first: plan.audio.firstLatent, end: plan.audio.endLatent }, { first: 26, end: 85 });
  assert.match(retake.labRetakePlanWords(plan), /^Regenerates the pictures of frames 25-80 \(1\.04 s to 3\.38 s, 56 frames\) and the sound from 1\.04 s to 3\.4 s in one 8-step pass over the whole 1920x1088 clip \(32,640 latent positions\)/);
});

test("off the grid, the node rounds the start UP and the end DOWN to latent boundaries, and the plan says so", () => {
  const planned = retake.planLabRetake(TAKE, ask(1.0, 3.5, "replace_video"));
  assert.ok("plan" in planned);
  assert.equal(planned.plan.onGrid, false);
  assert.deepEqual([planned.plan.video.firstFrame, planned.plan.video.lastFrame], [25, 80], "frame 24 rounds up to 25; frame 84 rounds down to the boundary at 81");
  assert.equal(planned.plan.audio, null, "pictures only: no sound is regenerated");
  const sound = retake.planLabRetake(TAKE, ask(1.0, 3.5, "replace_audio"));
  assert.equal(sound.plan.video, null, "sound only: no picture is regenerated");
  assert.deepEqual([sound.plan.audio.firstLatent, sound.plan.audio.endLatent], [25, 89]);
});

/*
 * EXTEND MEASUREMENT 1's PLAN READ (2026-11-20): "The stretch ends at 5.04 s, past the end of the clip at 5.04 s" for
 * end 5.0417 on a 121-frame 24 fps clip (5.041666... s), although the plan's own boundaries offer 5.0417. Broken by
 * comparing the end against the exact seconds again.
 */
test("a stretch ending on the page's own last boundary (the clip's end, rounded to four decimals) ends at the clip's end", () => {
  const boundaries = retake.labRetakeBoundaries(TAKE);
  assert.ok(boundaries.at(-1) > TAKE.frames / TAKE.fps, "121 / 24 rounds UP to 5.0417");
  const planned = retake.planLabRetake(TAKE, ask(boundaries[4], boundaries.at(-1)));
  assert.ok("plan" in planned, planned.refusal);
  assert.deepEqual([planned.plan.video.lastFrame, planned.plan.video.endLatent, planned.plan.onGrid], [120, 16, true], "the mask reads round(5.0417 x 24) = 121, the clip's end");
  assert.match(retake.planLabRetake(TAKE, ask(boundaries[4], 5.0418)).refusal, /The stretch ends at 5\.04 s, past the end of the clip at 5\.04 s\./, "a hair past the page's value is past the clip");
  for (const fps of [24, 25, 30, 23.976]) {
    for (const frames of [73, 121, 241]) {
      const clip = { width: 256, height: 160, frames, fps, hasAudio: true };
      const ends = retake.labRetakeBoundaries(clip);
      const start = ends.find((at) => at <= ends.at(-1) - 2) ?? 0;
      const read = retake.planLabRetake(clip, ask(start, ends.at(-1)));
      assert.ok("plan" in read && read.plan.video.lastFrame === frames - 1, `${frames} frames at ${fps} fps: the last boundary ${ends.at(-1)} is the clip's end (${read.refusal ?? "planned"})`);
    }
  }
});

test("the end rounds half to even, as Python's round() does, which moves a latent boundary", () => {
  assert.deepEqual([0.5, 1.5, 2.5, 8.5, 24.5, 24.4, 24.6].map(retake.labRetakeRoundHalfEven), [0, 2, 2, 8, 24, 24, 25]);
  /* 8 fps, 81 frames: end 3.0625 s is frame 24.5 exactly. Half to even gives 24 (boundary 17); Math.round would give 25 (boundary 25). */
  const clip = { width: 256, height: 160, frames: 81, fps: 8, hasAudio: true };
  const planned = retake.planLabRetake(clip, ask(0, 3.0625, "replace_video"));
  assert.ok("plan" in planned, planned.refusal);
  assert.deepEqual([planned.plan.video.firstFrame, planned.plan.video.lastFrame, planned.plan.video.endLatent], [0, 16, 3]);
});

test("each of the vendor's rules is refused in a plain sentence, and nothing is clamped", () => {
  const refusal = (clip, stretch) => {
    const planned = retake.planLabRetake(clip, stretch);
    assert.ok("refusal" in planned, `expected a refusal for ${JSON.stringify([clip, stretch])}`);
    return planned.refusal;
  };
  const small = { width: 256, height: 160, frames: 121, fps: 24, hasAudio: true };
  assert.match(refusal({ ...small, frames: 120 }, ask(1, 3.5)), /This clip has 120 frames\. LTX encodes a clip of 8n\+1 frames, so a retake takes 113 or 121; cut it to 113 frames first\./);
  assert.match(refusal({ ...small, width: 250 }, ask(1, 3.5)), /This clip is 250x160\. LTX encodes pictures on a 32-pixel grid, so both sides must be multiples of 32 \(224x160 would fit\)/);
  assert.match(refusal({ ...small, frames: 65 }, ask(0, 2.5)), /This clip has 65 frames; a retake needs at least 73, as Lightricks' own Retake does/);
  assert.match(refusal({ ...small, width: 1920, height: 1120 }, ask(1, 3.5)), /more than the 1920x1088 the Spark renders at full size/);
  assert.match(refusal({ ...small, frames: 505 }, ask(1, 3.5)), /This clip is 21\.04 s long\. LTX 2\.5 tells frames apart only up to 20 s/);
  assert.match(refusal({ ...TAKE, frames: 393 }, ask(1, 3.5)), /this one is 102,000 latent positions \(1920x1088, 393 frames\), past the 99,960 the Spark has finished at full size/);
  assert.match(refusal(small, ask(1, 6)), /The stretch ends at 6 s, past the end of the clip at 5\.04 s\./);
  assert.match(refusal(small, ask(3, 3)), /The stretch must end after it starts\./);
  assert.match(refusal(small, ask(-0.5, 2)), /The stretch cannot start before the clip does\./);
  assert.match(refusal(small, ask(1, 2.5)), /A retake regenerates at least 2 s, as Lightricks' own Retake does; this stretch is 1\.5 s\./);
  assert.match(refusal(small, ask(1, 3.5, "replace_everything")), /What is retaken must be one of replace_audio_and_video, replace_video, replace_audio\./);
  assert.match(refusal(small, ask(null, 3.5)), /Choose where the stretch starts and ends/);
  assert.match(refusal({ width: 256, height: 160, frames: 1193, fps: 60, hasAudio: true }, ask(0, 9)), /A retake regenerates at most 505 frames, as Lightricks' own Retake does; this stretch is 540\./);
  /* 4 fps: two seconds are eight frames, and an off-grid stretch can hold no whole latent frame. */
  assert.match(refusal({ width: 256, height: 160, frames: 73, fps: 4, hasAudio: true }, ask(0.5, 2.5, "replace_video")), /holds no whole latent frame/);
  assert.ok("plan" in retake.planLabRetake({ width: 256, height: 160, frames: 73, fps: 4, hasAudio: true }, ask(0.5, 2.5, "replace_audio")), "sound alone needs no whole latent frame of pictures");
});

/* ---------------------------------------------------------------- the registries */

test("the package is a sovereign Lab-only graph on the Spark, offered by the Lab's retake mode alone", () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PACKAGE);
  assert.equal(entry.operationalStatus, "sovereign");
  assert.equal(entry.artifactRole, "execution");
  assert.ok(workflowPackageRunsOn(PACKAGE, "dgx-spark"));
  assert.equal(workflowPackageRunsOn(PACKAGE, "rtx5090"), false, "the 5090 swimlane is not touched");
  assert.deepEqual(LAB_MODES.retake.engines.map((engine) => [engine.id, engine.packagesByInputCount, engine.retake]), [["ltx-retake", [null, PACKAGE], true]]);
  assert.ok(labPackageIds().includes(PACKAGE));
  assert.equal(LAB_MODES.retake.latentCeiling.status, "measured", "an unmeasured ceiling would admit no direct Run at all");
  assert.deepEqual(entry.modelManifest.artifacts.map((artifact) => [artifact.role, artifact.uses[0].nodeId]), [["ltx-transformer", "4010"], ["text-encoder", "4014"], ["audio-vae", "4013"], ["video-vae", "4012"]]);
  assert.deepEqual(labTakeLane("retake", PACKAGE), { lane: "lab", chip: "RETAKE", tone: "accent" });
});

/* ---------------------------------------------------------------- the graph */

const BINDINGS = (overrides = {}) => Object.entries({
  sourceVideo: "lab/inputs/zb-retake-clip.mp4",
  prompt: "  she laughs and turns to the window\n",
  seed: 77,
  startSeconds: 1.0417,
  endSeconds: 3.375,
  retakeMode: "replace_video",
  sampler: "euler",
  saveCrf: 23,
  bitDepth: 8,
  outputPrefix: "video/lab/zb-retake",
  ...overrides,
}).map(([slotId, value]) => ({ slotId, value }));

async function compiled(overrides) {
  return (await compileWorkflowPackage({ artifactId: PACKAGE, expectedRevisionId: revision(), bindings: BINDINGS(overrides) }, { workflowsDir: templatesDir })).workflow;
}

test("the graph binds the stretch, the mode and the words into the nodes their slots name, and only those", async () => {
  const graph = await compiled();
  assert.equal(graph["4036"].class_type, "LTXVSetAudioVideoMaskByTime");
  assert.equal(graph["4036"].inputs.start_time, 1.0417);
  assert.equal(graph["4036"].inputs.end_time, 3.375);
  assert.deepEqual(graph["4036"].inputs.video_fps, ["4002", 2], "the clip's own frame rate, read from the file");
  assert.equal(graph["4033"].inputs.value, "replace_video");
  assert.equal(graph["4020"].inputs.text, "  she laughs and turns to the window\n", "the words as typed, untrimmed");
  assert.equal(graph["4040"].inputs.noise_seed, 77);
  assert.equal(graph["4001"].inputs.file, "lab/inputs/zb-retake-clip.mp4");
  /* Moving one end moves one input and nothing else. */
  const moved = await compiled({ startSeconds: 2.0417 });
  const differing = Object.keys(graph).flatMap((id) => Object.keys(graph[id].inputs).filter((key) => JSON.stringify(graph[id].inputs[key]) !== JSON.stringify(moved[id].inputs[key])).map((key) => `${id}.${key}`));
  assert.deepEqual(differing, ["4036.start_time"]);
  const levers = await compiled({ sampler: "euler_ancestral", saveCrf: 12, bitDepth: 10, retakeMode: "replace_audio" });
  assert.equal(levers["4042"].inputs.sampler_name, "euler_ancestral");
  assert.equal(levers["9"].inputs["codec.encoding.crf"], 12);
  assert.equal(levers["4054"].inputs.bit_depth, 10);
  assert.equal(levers["4033"].inputs.value, "replace_audio");
});

test("the mode reaches the mask's two booleans, and what is not retaken is the source's own", async () => {
  const graph = await compiled();
  assert.deepEqual(graph["4036"].inputs.mask_video, ["4034", 0]);
  assert.deepEqual(graph["4036"].inputs.mask_audio, ["4035", 0]);
  for (const [node, word] of [["4034", "video"], ["4035", "audio"]]) {
    assert.equal(graph[node].class_type, "StringContains");
    assert.deepEqual(graph[node].inputs.string, ["4033", 0]);
    assert.equal(graph[node].inputs.substring, word);
    assert.equal(graph[node].inputs.case_sensitive, true);
  }
  /* StringContains is `substring in string`: each of the three names turns on exactly the modalities the Lab says. */
  for (const mode of retake.LAB_RETAKE_MODES) {
    assert.deepEqual([mode.id.includes("video"), mode.id.includes("audio")], [mode.video, mode.audio], mode.id);
  }
  assert.equal(graph["4036"].inputs.mask_init_value_video, 0, "outside the stretch the mask is 0: held");
  assert.equal(graph["4036"].inputs.mask_init_value_audio, 0);
  /* The pictures: the decode when they are retaken, the clip's own frames when not; the sound likewise. */
  assert.deepEqual([graph["4052"].class_type, graph["4052"].inputs.switch, graph["4052"].inputs.on_true, graph["4052"].inputs.on_false], ["ComfySwitchNode", ["4034", 0], ["4050", 0], ["4002", 0]]);
  assert.deepEqual([graph["4053"].class_type, graph["4053"].inputs.switch, graph["4053"].inputs.on_true, graph["4053"].inputs.on_false], ["ComfySwitchNode", ["4035", 0], ["4055", 0], ["4006", 0]]);
  assert.deepEqual([graph["4054"].inputs.images, graph["4054"].inputs.audio, graph["4054"].inputs.fps], [["4052", 0], ["4053", 0], ["4002", 2]]);
  /* The mask's blend coefficients (outputs 3 and 4) are consumed by nothing, as in every vendor graph. */
  const consumers = Object.values(graph).flatMap((node) => Object.values(node.inputs).filter((value) => Array.isArray(value) && value[0] === "4036").map((value) => value[1]));
  assert.deepEqual([...new Set(consumers)].sort(), [0, 1, 2]);
});

test("one distilled pass, as Lightricks' RetakePipeline samples it", async () => {
  const graph = await compiled();
  assert.equal(graph["4043"].inputs.sigmas, "1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0", "DISTILLED_SIGMA_VALUES, token for token");
  assert.equal(graph["4041"].inputs.cfg, 1);
  assert.deepEqual(graph["4044"].inputs.latent_image, ["4036", 2], "the sampler takes the masked AV latent");
  assert.deepEqual([graph["4041"].inputs.positive, graph["4041"].inputs.negative], [["4036", 0], ["4036", 1]]);
  assert.equal(graph["4010"].inputs.unet_name, "ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors");
  const encode = graph["4030"].inputs;
  assert.deepEqual([graph["4030"].class_type, encode.tile_size, encode.overlap, encode.temporal_size, encode.temporal_overlap, encode.pixels], ["VAEEncodeTiled", 512, 64, 500, 64, ["4002", 0]]);
  assert.deepEqual([graph["4031"].class_type, graph["4031"].inputs.audio], ["VAEEncodeAudio", ["4009", 0]], "the clip's sound, padded at its end");
  assert.deepEqual([graph["4006"].class_type, graph["4006"].inputs.audio1, graph["4006"].inputs.audio2], ["AudioMerge", ["4002", 1], ["4005", 0]]);
  assert.equal(Object.values(graph).some((node) => /Upsampler|Upscale|LatentUpscale/.test(node.class_type)), false, "no second stage and no upscaler");
});

/*
 * RETAKE MEASUREMENT 1 (2026-11-20, Lab Runs bc13ba95 and 5e323f39): both sound arms came back 4.949 s long against the
 * source's 5.013 s and 68-69 ms EARLY against the pictures. ComfyUI's VAEEncodeAudio resamples to 44.1 kHz and
 * VAE.encode crops to whole 4096-sample blocks, centred, so 2,000 samples came off the start. Broken by putting the
 * expression back to "a" (no padding): the crop comes back on every clip.
 */
test("the sound reaches the encoder padded at its END, so ComfyUI's centred crop takes nothing off its start", async () => {
  const measured = retake.labRetakeAudioEncodeStartCrop(240_640, 48_000);
  assert.deepEqual([measured.samples44, measured.cropped], [221_088, 2_000], "the measured take: 2,000 samples at 44.1 kHz came off its start");
  assert.equal(Math.round(measured.seconds * 100_000) / 100, 45.35, "45.35 ms, the defect's share of the measured 68 ms");
  /* And the cropped sound decodes to exactly the measured length: 4.93 s, which AAC frames out to 232 x 1024 samples, 4.9493 s. */
  const decoded = retake.labRetakeAudioDecodedSeconds((measured.samples44 - 2 * measured.cropped) / 44_100);
  assert.equal(decoded, 4.93);
  assert.equal(Math.ceil((decoded * 48_000) / 1024) * 1024 / 48_000, 4.949333333333334);

  const template = JSON.parse(await fs.readFile(path.join(templatesDir, "ltx25-lab-retake.json"), "utf8"));
  const expression = template["4007"].inputs.expression;
  const encodeSeconds = new Function("a", "ceil", "floor", `return (${expression});`);
  for (const fps of [24, 25, 30]) {
    for (const frames of [73, 97, 121, 241, 385, 481]) {
      const clipSeconds = frames / fps;
      if (clipSeconds > retake.LAB_RETAKE_MAX_SECONDS) continue;
      const seconds = encodeSeconds(clipSeconds, Math.ceil, Math.floor);
      for (const rate of [48_000, 44_100, 32_000, 22_050, 16_000]) {
        const merged = retake.labRetakeAudioMergeLength(seconds, rate);
        assert.equal(retake.labRetakeAudioEncodeStartCrop(merged.samples, merged.sampleRate).cropped, 0, `${frames} frames at ${fps} fps, sound at ${rate} Hz: nothing off the start`);
      }
      assert.ok(seconds - clipSeconds >= 4096 / 44100 && seconds - clipSeconds < 2 * 4096 / 44100, `${frames} frames at ${fps} fps: padded by one to two blocks`);
      assert.ok(retake.labRetakeAudioDecodedSeconds(seconds) > clipSeconds, `${frames} frames at ${fps} fps: the decoded sound still covers the clip, so the trim cuts and never comes up short`);
      assert.equal(seconds, retake.labRetakeAudioEncodeSeconds(clipSeconds), "node 4007 is labRetakeAudioEncodeSeconds");
    }
  }

  const graph = await compiled();
  assert.deepEqual([graph["4007"].class_type, graph["4007"].inputs["values.a"]], ["ComfyMathExpression", ["4004", 0]], "from the clip's own seconds");
  assert.deepEqual([graph["4008"].class_type, graph["4008"].inputs.duration, graph["4008"].inputs.sample_rate], ["EmptyAudio", ["4007", 0], 44_100]);
  assert.deepEqual([graph["4009"].class_type, graph["4009"].inputs.audio1, graph["4009"].inputs.audio2, graph["4009"].inputs.merge_method], ["AudioMerge", ["4008", 0], ["4006", 0], "add"], "the padding's silence decides the length; the clip's sound is added at the start");
  /* The decoded sound is cut back to the clip's own seconds from its START; the passthrough is the clip's sound, never the padded one. */
  assert.deepEqual([graph["4055"].class_type, graph["4055"].inputs.audio, graph["4055"].inputs.start_index, graph["4055"].inputs.duration], ["TrimAudioDuration", ["4051", 0], 0, ["4004", 0]]);
  assert.deepEqual(graph["4053"].inputs.on_false, ["4006", 0]);
});

/* ---------------------------------------------------------------- the door */

async function storedTake({ frames = 121, width = 256, height = 160 } = {}) {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "take.mp4", width, height, frames, fps: 24 });
  return inputs.storeLabVideoFile(clip.path, "mp4");
}

const retakeRequest = (sha256, slotValues) => contract.parseLabRunRequest({
  mode: "retake", packageId: PACKAGE, expectedRevision: revision(), prompt: "she laughs",
  inputs: [sha256], slotValues: { startSeconds: 1.0417, endSeconds: 3.375, ...slotValues }, seeds: [42],
});

function staging() {
  const staged = [];
  return { staged, stageInput: async (input) => { staged.push(input); return runInputs.stageWorkflowPackageRunInput(input); } };
}

test("a stretch past the clip, or a clip off LTX's grid, is refused at the Lab's door before anything is staged", async () => {
  const stored = await storedTake();
  const spy = staging();
  const overrides = { ...NO_KICK, ...COMPILE, stageInput: spy.stageInput };
  await assert.rejects(lab.admitLabRuns(retakeRequest(stored.sha256, { endSeconds: 5.5 }), overrides), (error) => {
    assert.equal(error.status, 400);
    assert.match(error.message, /The stretch ends at 5\.5 s, past the end of the clip at 5\.04 s\./);
    return true;
  });
  await assert.rejects(lab.admitLabRuns(retakeRequest(stored.sha256, { startSeconds: 1, endSeconds: 2.5 }), overrides), /at least 2 s/);
  const offGrid = await storedTake({ frames: 120 });
  await assert.rejects(lab.admitLabRuns(retakeRequest(offGrid.sha256, {}), overrides), /This clip has 120 frames\. LTX encodes a clip of 8n\+1 frames/);
  assert.deepEqual(spy.staged, [], "nothing was staged for a refused retake");
  /* The stretch's ends have no default: a retake nobody placed is refused by the mode's rules. */
  await assert.rejects(lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "retake", packageId: PACKAGE, expectedRevision: revision(), prompt: "x", inputs: [stored.sha256], slotValues: { endSeconds: 3 }, seeds: [1],
  }), overrides), /Stretch starts: explicitly choose a value/);
});

test("a retake that fits is admitted, and its receipt records the stretch and the mode", async () => {
  const stored = await storedTake();
  const spy = staging();
  const [admitted] = await lab.admitLabRuns(retakeRequest(stored.sha256, { retakeMode: "replace_video" }), { ...NO_KICK, ...COMPILE, stageInput: spy.stageInput });
  assert.ok(admitted.runId);
  assert.equal(spy.staged.length, 1, "the one clip, frozen into the Run's own lease");
  const job = getJob(admitted.runId);
  const bound = Object.fromEntries(job.payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual(
    [bound.startSeconds, bound.endSeconds, bound.retakeMode, bound.sampler, bound.saveCrf, bound.bitDepth, bound.prompt],
    [1.0417, 3.375, "replace_video", "euler", 23, 8, "she laughs"],
    "House levers are the template's own literals; the stretch and the mode are the artist's",
  );
  const recipe = labRecipeFromReceipt(readGenerationReceipt(admitted.runId));
  assert.deepEqual(labTakeRetakeWords(recipe)?.value, "1.04 s to 3.38 s · pictures only", "the take browser reads the stretch from the receipt");
  /* A request carrying anything but the closed intent is refused by name, so no stretch can arrive by another field. */
  assert.throws(() => contract.parseLabRunRequest({ mode: "retake", packageId: PACKAGE, expectedRevision: revision(), prompt: "x", inputs: [stored.sha256], seeds: [1], range: [1, 3] }), /no field for range/);
});

/* ---------------------------------------------------------------- the plan route */

const post = (body) => new Request("http://sandbox/api/lab/retake/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the plan route reads a stored clip from its file and plans a stretch on it", async () => {
  const stored = await storedTake();
  const bare = await planRoute.POST(post({ inputSha256: stored.sha256 }));
  assert.equal(bare.status, 200);
  const read = await bare.json();
  assert.deepEqual([read.clip.width, read.clip.height, read.clip.frames, read.clip.fps, read.clip.hasAudio], [256, 160, 121, 24, true]);
  assert.equal(read.clipRefusal, null);
  assert.equal(read.boundaries.length, 17);
  assert.equal(read.plan, null, "no stretch was sent, so none is planned");
  const planned = await (await planRoute.POST(post({ inputSha256: stored.sha256, startSeconds: 1.0417, endSeconds: 3.375, retakeMode: "replace_audio" }))).json();
  assert.equal(planned.refusal, null);
  assert.equal(planned.plan.video, null);
  /* Extend measurement 1's plan read: a stretch to the page's last boundary, 5.0417 on this 5.041666... s clip, is to its end. */
  const toEnd = await (await planRoute.POST(post({ inputSha256: stored.sha256, startSeconds: 1.0417, endSeconds: read.boundaries.at(-1) }))).json();
  assert.deepEqual([read.boundaries.at(-1), toEnd.refusal, toEnd.plan?.video.lastFrame], [5.0417, null, 120]);
  const refused = await (await planRoute.POST(post({ inputSha256: stored.sha256, startSeconds: 1, endSeconds: 9 }))).json();
  assert.match(refused.refusal, /past the end of the clip/);
  assert.equal((await planRoute.POST(post({ inputSha256: stored.sha256, range: [1, 3] }))).status, 400);
  assert.equal((await planRoute.POST(post({ inputSha256: "f".repeat(64) }))).status, 404);
});

/* ---------------------------------------------------------------- the page */

const CLIP_SHA = "c".repeat(64);
const REVISION = `${PACKAGE}@sha256:${"e".repeat(64)}`;
const OFFER = {
  mode: "retake", label: "Retake", outputMediaKind: "video",
  engines: [{
    id: "ltx-retake", label: "LTX 2.5 retake · INT8 distilled (Lab)", note: "", encoderDisclosure: "Gemma reads your words.", negativeGuidance: "inert", negativeHint: null, presetFamily: "distilled", offeredHere: true, refusal: null,
    packages: [null, {
      packageId: PACKAGE, revisionId: REVISION, displayName: "retake", derivedSlotIds: [], hasNegativeSlot: false,
      slots: [
        { id: "sampler", rule: {}, description: "", house: "euler" },
        { id: "saveCrf", rule: {}, description: "", house: 23 },
        { id: "bitDepth", rule: {}, description: "", house: 8 },
      ],
    }],
  }],
};
const READ = {
  clip: { sha256: CLIP_SHA, byteLength: 10, ref: { filename: `${CLIP_SHA}.mp4`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1088, frames: 121, fps: 24, seconds: 121 / 24, hasAudio: true, videoCodec: "h264", audioCodec: "aac" },
  clipRefusal: null,
  boundaries: retake.labRetakeBoundaries({ frames: 121, fps: 24 }),
  ceiling: { positions: 99_960, status: "measured", note: "" },
  plan: null,
  refusal: null,
};

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

test("the page sends exactly the closed retake intent, the words as typed, and never lists projects' clips", async () => {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    requests.push({ url: String(url), method: init.method ?? "GET", body });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: CLIP_SHA, byteLength: 10, extension: "mp4", mediaKind: "video", ref: READ.clip.ref, width: 1920, height: 1088 } });
    if (url === "/api/lab/retake/plan" && init.method === "POST") return Response.json(READ);
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: randomUUID(), status: "queued", seed: 7, packageId: PACKAGE }] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/retake-panel", "@/components/rnd/lab/source-picker"] });
  try {
    const { LabRetakePanel } = await runtime.load("@/components/rnd/lab/retake-panel");
    const draw = () => runtime.render(LabRetakePanel, { offer: OFFER, offers: [OFFER] });
    const settle = async () => { for (let pass = 0; pass < 4; pass += 1) { draw(); await runtime.flushEffects(); } };
    await settle();
    const field = (predicate, label) => { const [node] = renderedNodes(draw(), predicate); assert.ok(node, `no ${label}`); return node; };

    const upload = field((node) => node.type === "input" && node.props.type === "file", "file input");
    await upload.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "take.mp4", { type: "video/mp4" })] } });
    await settle();
    assert.ok(requests.some((request) => request.url === "/api/lab/retake/plan" && request.body.inputSha256 === CLIP_SHA), "the clip is read by its digest");

    field((node) => node.props?.["aria-label"] === "Stretch starts", "start handle").props.onChange({ target: { value: "4" } });
    field((node) => node.props?.["aria-label"] === "Stretch ends", "end handle").props.onChange({ target: { value: "11" } });
    const exact = "  she laughs, then turns\nto the window  ";
    field((node) => node.props?.id === "lab-retake-prompt", "prompt box").props.onChange({ target: { value: exact } });
    field((node) => node.props?.id === "lab-retake-seed", "seed field").props.onChange({ target: { value: "7" } });
    const [picturesOnly] = renderedNodes(draw(), (node) => node.type === "button" && renderedText(node).trim() === "Pictures only");
    picturesOnly.props.onClick();
    await settle();

    const tree = draw();
    assert.match(renderedText(tree).replace(/\s+/g, " "), /Regenerates the pictures of frames 25-80 \(1\.04 s to 3\.38 s, 56 frames\) in one 8-step pass over the whole 1920x1088 clip/);
    const [renderButton] = renderedNodes(tree, (node) => node.type === "button" && /^Render the retake/.test(renderedText(node).trim()));
    assert.match(renderedText(renderButton).replace(/\s+/g, " "), /GPU: one 8-step pass, 32,640 positions/, "the GPU cost is on the button");
    await clickRendered(renderButton);
    const posted = requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.ok(posted, "Render POSTs to the Lab admission");
    assert.deepEqual(posted.body, {
      mode: "retake",
      packageId: PACKAGE,
      expectedRevision: REVISION,
      prompt: exact,
      negativePrompt: null,
      inputs: [CLIP_SHA],
      slotValues: { startSeconds: 1.0417, endSeconds: 3.375, retakeMode: "replace_video", sampler: "euler", saveCrf: 23, bitDepth: 8 },
      seeds: [7],
    });
    assert.deepEqual(Object.keys(posted.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.equal(requests.some((request) => request.url.startsWith("/api/lab/sources")), false, "a retake never lists projects' clips");
  } finally {
    runtime.dispose();
  }
});

test("a Lab take handed over is copied in by the use-as-input path, and Load into Draft sends a retake's recipe back as it was", async () => {
  const TAKE_ID = "11111111-2222-4333-8444-555555555555";
  const RUN_ID = "66666666-7777-4888-9999-aaaaaaaaaaaa";
  const OTHER_SHA = "d".repeat(64);
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    requests.push({ url: String(url), method: init.method ?? "GET", body });
    if (String(url).startsWith("/api/lab/runs?")) {
      return Response.json({ runs: [{ runId: RUN_ID, mode: "retake", packageId: PACKAGE, status: "succeeded", prompt: "x", seed: 1, tags: [], output: null, startedAt: null, finishedAt: null }], total: 1 });
    }
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: CLIP_SHA, byteLength: 10, extension: "mp4", mediaKind: "video", ref: READ.clip.ref, width: 1920, height: 1088 } });
    if (url === "/api/lab/retake/plan" && init.method === "POST") return Response.json(READ);
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: randomUUID(), status: "queued", seed: 99, packageId: PACKAGE }] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/retake-panel", "@/components/rnd/lab/source-picker"] });
  try {
    const { LabRetakePanel } = await runtime.load("@/components/rnd/lab/retake-panel");
    let consumed = 0;
    const handoff = { descriptor: { kind: "lab-run", runId: TAKE_ID }, label: "Lab i2v take", mediaKind: "video", preview: null };
    let props = { offer: OFFER, offers: [OFFER], sourceHandoff: handoff, onSourceHandoffConsumed: () => { consumed += 1; props = { ...props, sourceHandoff: null }; } };
    const draw = () => runtime.render(LabRetakePanel, props);
    const settle = async () => { for (let pass = 0; pass < 5; pass += 1) { draw(); await runtime.flushEffects(); } };
    await settle();
    assert.equal(consumed, 1, "the handoff is consumed once");
    const copied = requests.filter((request) => request.url === "/api/lab/inputs");
    assert.deepEqual(copied.map((request) => request.body), [{ fromRunId: TAKE_ID }], "the take is copied in by the use-as-input path, by its Run id");
    assert.ok(requests.some((request) => request.url === "/api/lab/retake/plan" && request.body.inputSha256 === CLIP_SHA), "and read by its digest");

    /* Load into Draft, from the Selected Run: the draft holds a clip, so it asks first. */
    const [result] = renderedNodes(draw(), (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":LabVideoResult"));
    assert.ok(result, "the newest retake is the Selected Run");
    const intent = {
      mode: "retake", packageId: PACKAGE, expectedRevision: REVISION, prompt: "  a loaded line ", negativePrompt: null, inputs: [OTHER_SHA],
      slotValues: { startSeconds: 2.0417, endSeconds: 4.375, retakeMode: "replace_audio", sampler: "euler_ancestral", saveCrf: 12, bitDepth: 10 }, seed: 99,
    };
    result.props.onLoadRecipe(RUN_ID, intent);
    const [replace] = renderedNodes(draw(), (node) => node.type === "button" && renderedText(node).trim() === "Replace my draft");
    assert.ok(replace, "a touched draft is replaced only when the artist says so");
    await clickRendered(replace);
    await settle();
    assert.ok(requests.some((request) => request.url === "/api/lab/retake/plan" && request.body.inputSha256 === OTHER_SHA), "the loaded clip is read by its own digest");
    const [renderButton] = renderedNodes(draw(), (node) => node.type === "button" && /^Render the retake/.test(renderedText(node).trim()));
    await clickRendered(renderButton);
    const posted = requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.deepEqual(posted.body, {
      mode: "retake", packageId: PACKAGE, expectedRevision: REVISION, prompt: "  a loaded line ", negativePrompt: null, inputs: [OTHER_SHA],
      slotValues: { startSeconds: 2.0417, endSeconds: 4.375, retakeMode: "replace_audio", sampler: "euler_ancestral", saveCrf: 12, bitDepth: 10 }, seeds: [99],
    }, "the recipe goes back exactly as it was, its stretch kept through the clip's read");
  } finally {
    runtime.dispose();
  }
});
