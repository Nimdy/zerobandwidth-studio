/**
 * EXTEND A CLIP (2026-11-20): the R&D Lab's half of Lightricks' Extend.
 *
 * Held here, against the real code, with no GPU, no ComfyUI and no worker:
 *  - the plan reads the context in 8n+1 frames and adds in multiples of 8, and
 *    refuses each of the hosted API's, the model's and the Spark's rules in a
 *    plain sentence (break: drop the 8n+1 context check, the multiple-of-8
 *    check, the 505-frame check or the pictures-held check from planLabExtend);
 *  - the graph binds the two choices into exactly the nodes their Declared
 *    Slots name, and its own arithmetic (evaluated here from the compiled
 *    graph) reads, holds and makes exactly the frames and sound the plan says,
 *    the mask node's placement (the rule in lib/lab/lab-retake.ts) included;
 *  - a Run whose choices do not fit its clip is refused at the Lab's door by
 *    name before anything is staged, whoever posts it (break: drop the
 *    refuseExtendOutsideClip call from admitOne); one that fits is admitted and
 *    its receipt records the two choices;
 *  - the plan route reads a stored clip and says what it is;
 *  - the page sends exactly the closed intent `labExtendRunRequest` builds,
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
const extend = await import("@/lib/lab/lab-extend");
const retake = await import("@/lib/lab/lab-retake");
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const runInputs = await import("@/lib/projects/workflow-package-run-inputs");
const { LAB_MODES, labPackageIds } = await import("@/lib/lab/lab-modes");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { resolveSingleWorkflowPackageOutput } = await import("@/lib/comfy/workflow-package-output");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { labRecipeFromReceipt } = await import("@/lib/lab/lab-recipe");
const { labTakeExtendWords } = await import("@/lib/lab/lab-take-facts");
const { labTakeLane } = await import("@/lib/lab/lab-take-lanes");
const { workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");
const planRoute = await import("@/app/api/lab/extend/plan/route");
const { LAB_RUN_REQUEST_KEYS } = await import("@/lib/lab/lab-run-contract");

const PACKAGE = "ltx25-lab-extend";
const templatesDir = path.resolve(import.meta.dirname, "..", "templates");
const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const COMPILE = { compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }) };
const revision = () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PACKAGE);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
};
/* A Lab take's shape: 1920x1088, 121 frames, 24 fps, with sound. */
const TAKE = { width: 1920, height: 1088, frames: 121, fps: 24, hasAudio: true };
const at = (frames, fps = 24) => retake.labRetakeSecondsAt(frames, fps);
const ask = (contextFrames, extendFrames, fps = 24) => ({ contextSeconds: at(contextFrames, fps), extendSeconds: at(extendFrames, fps) });

/* ---------------------------------------------------------------- the plan */

test("the plan reads the clip's last 8n+1 frames, adds a multiple of 8, and says exactly what the file will be", () => {
  const planned = extend.planLabExtend(TAKE, ask(73, 120));
  assert.ok("plan" in planned, planned.refusal);
  const { plan } = planned;
  assert.deepEqual(plan.context, { frames: 73, seconds: 73 / 24, firstFrame: 48, lastFrame: 120, latentFrames: 10 });
  assert.deepEqual(plan.added, { frames: 120, seconds: 5, latentFrames: 15 });
  assert.deepEqual(plan.window, { frames: 193, seconds: 193 / 24, latentFrames: 25, positions: 60 * 34 * 25 });
  assert.deepEqual(plan.output, { frames: 241, seconds: 241 / 24 }, "the clip's own 121 frames, then the 120 new ones: the context is not repeated");
  assert.deepEqual(plan.audio, { heldLatents: 76, heldSeconds: 3.04, encodeSeconds: (88 * 4096) / 44_100 }, "round(3.0417 x 25) audio latents of the window's sound are held; the sound is encoded padded to 88 whole blocks at 44.1 kHz");
  assert.match(extend.labExtendPlanWords(plan), /^Reads the clip's last 3\.04 s \(frames 48-120, 73 frames\) and adds 5 s \(120 new frames\), pictures and sound, in one 8-step pass over 193 frames at 1920x1088 \(51,000 latent positions\)\. The file is the clip's own frames and sound, then the new ones: 241 frames, 10\.04 s\.$/);
  /* The clip itself needs no 8n+1 length: only its last frames are encoded, and the output keeps its own length plus 8m. */
  assert.ok("plan" in extend.planLabExtend({ ...TAKE, frames: 120 }, ask(73, 120)), "a 120-frame clip extends");
});

test("the handles sit on the model's grid, and the context starts as much as fits, as the hosted API's own default", () => {
  const grid = extend.labExtendGrid(TAKE);
  assert.deepEqual(grid.contexts.map((stop) => stop.frames), [17, 25, 33, 41, 49, 57, 65, 73, 81, 89, 97, 105, 113, 121], "8n+1 from three latent frames to the clip's length");
  assert.deepEqual([grid.extensions[0], grid.extensions.at(-1)], [{ frames: 48, seconds: 2 }, { frames: 480, seconds: 20 }], "multiples of 8 from 2 s to 20 s");
  assert.ok(grid.extensions.every((stop) => stop.frames % 8 === 0));
  /* At 25 fps two seconds are 50 frames, not a multiple of 8: the shortest extension is 56 frames. */
  assert.deepEqual(extend.labExtendGrid({ ...TAKE, fps: 25 }).extensions[0], { frames: 56, seconds: 2.24 });
  assert.deepEqual(extend.labExtendLargestContext(TAKE, 120), { frames: 121, seconds: at(121) }, "a five-second take is read whole");
  /* A 15 s 1280x704 clip: the model's 20 s bounds the window first, so the context stops at 353 frames beside 120 new ones. */
  const long = { width: 1280, height: 704, frames: 361, fps: 24, hasAudio: true };
  assert.deepEqual(extend.labExtendLargestContext(long, 120), { frames: 353, seconds: at(353) });
  assert.ok("refusal" in extend.planLabExtend(long, ask(361, 120)), "one more latent frame of context is past 20 s");
  /* The whole clip as context, named by the page's four-decimal value, is the clip, at every rate (121 / 24 = 5.041666... rounds UP to 5.0417). */
  for (const fps of [24, 25, 30, 23.976]) {
    for (const frames of [73, 121, 241]) {
      const clip = { width: 256, height: 160, frames, fps, hasAudio: true };
      const whole = extend.planLabExtend(clip, { contextSeconds: at(frames, fps), extendSeconds: at(extend.labExtendMinimumFrames(fps), fps) });
      assert.ok("plan" in whole && whole.plan.context.firstFrame === 0, `${frames} frames at ${fps} fps: the whole clip is a context (${whole.refusal ?? "read"})`);
    }
  }
});

test("each of the vendor's, the model's and the Spark's rules is refused in a plain sentence, and nothing is clamped", () => {
  const refusal = (clip, choice) => {
    const planned = extend.planLabExtend(clip, choice);
    assert.ok("refusal" in planned, `expected a refusal for ${JSON.stringify([clip, choice])}`);
    return planned.refusal;
  };
  const small = { width: 256, height: 160, frames: 121, fps: 24, hasAudio: true };
  /* The clip. */
  assert.match(refusal({ ...small, frames: 72 }, ask(17, 48)), /This clip has 72 frames; Extend needs at least 73, as Lightricks' own Extend does/);
  assert.match(refusal({ ...small, width: 250 }, ask(17, 48)), /This clip is 250x160\. LTX encodes pictures on a 32-pixel grid .* \(224x160 would fit\)/);
  assert.match(refusal({ ...small, width: 1920, height: 1120 }, ask(17, 48)), /more than the 1920x1088 the Spark renders at full size/);
  assert.match(refusal({ ...small, fps: 0 }, ask(17, 48)), /frame rate could not be read/);
  assert.match(refusal({ ...TAKE, frames: 345 }, ask(17, 48)), /This clip is 345 frames at 1920x1088\. Extend holds the clip and the new seconds whole as pictures.* even the shortest extension \(48 frames\) would pass it/);
  /* The seconds added. */
  assert.match(refusal(small, { contextSeconds: at(73), extendSeconds: 5.01 }), /An extension of 5\.01 s is 120\.24 frames at 24 fps, not a whole number of frames/);
  assert.match(refusal(small, ask(73, 119)), /LTX adds pictures eight frames at a time: 119 frames \(4\.96 s\) is not a multiple of 8; 112 or 120 frames \(4\.67 s or 5 s\) would be\./);
  assert.match(refusal(small, ask(73, 40)), /Extend adds at least 2 s, as Lightricks' own Extend does; 40 frames is 1\.67 s\. The shortest on this clip is 48 frames \(2 s\)\./);
  assert.match(refusal({ ...small, frames: 600 }, ask(17, 488)), /Extend adds at most 20 s, as Lightricks' own Extend does; 20\.33 s was asked\./);
  /* The context. */
  assert.match(refusal(small, ask(72, 120)), /LTX reads a clip in 8n\+1 frames, so the context is one frame plus a multiple of 8: 72 frames is not; 65 or 73 frames \(2\.71 s or 3\.04 s\) would be\./);
  assert.match(refusal(small, ask(9, 120)), /The context must be at least 17 frames \(three latent frames\), the least Lightricks' own long-video windowing carries/);
  assert.match(refusal(small, ask(129, 120)), /The context is 129 frames \(5\.38 s\), longer than the clip's 121 frames \(5\.04 s\); it is read from inside the clip\./);
  assert.match(refusal({ ...small, frames: 600 }, ask(489, 48)), /Extend reads at most 20 s of context, as Lightricks' own Extend does; 20\.38 s was asked\./);
  /* The two together. */
  assert.match(refusal({ ...small, frames: 600, fps: 30 }, ask(441, 72, 30)), /The context and the new seconds together are 513 frames; Lightricks' own Extend holds them to 505 \(16\.83 s at 30 fps\)\./);
  assert.match(refusal({ ...small, frames: 600 }, ask(361, 120)), /One pass reads the context and the new seconds together, 20\.04 s here, and LTX 2\.5 tells frames apart only up to 20 s/);
  assert.match(refusal({ ...TAKE, frames: 289 }, ask(289, 120)), /One pass reads the context and the new seconds at the clip's own size: 106,080 latent positions \(1920x1088, 409 frames\), past the 99,960 the Spark has finished at full size\./);
  assert.match(refusal({ ...TAKE, frames: 289 }, ask(17, 120)), /Extend holds the clip and the new seconds whole as pictures, 409 frames at 1920x1088 here, and the Lab holds that to the 385 frames at 1920x1088/);
  assert.match(refusal(small, { contextSeconds: null, extendSeconds: 5 }), /Choose how many seconds to add and how much of the clip to read/);
});

/* ---------------------------------------------------------------- the registries */

test("the package is a sovereign Lab-only graph on the Spark, offered by the Lab's extend mode alone", () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PACKAGE);
  assert.equal(entry.operationalStatus, "sovereign");
  assert.equal(entry.artifactRole, "execution");
  assert.ok(workflowPackageRunsOn(PACKAGE, "dgx-spark"));
  assert.equal(workflowPackageRunsOn(PACKAGE, "rtx5090"), false, "the 5090 swimlane is not touched");
  assert.deepEqual(LAB_MODES.extend.engines.map((engine) => [engine.id, engine.packagesByInputCount, engine.extend, engine.retake]), [["ltx-extend", [null, PACKAGE], true, undefined]]);
  assert.ok(labPackageIds().includes(PACKAGE));
  assert.equal(LAB_MODES.extend.latentCeiling.status, "measured", "an unmeasured ceiling would admit no direct Run at all");
  assert.equal(LAB_MODES.extend.latentCeiling.positions, LAB_MODES.retake.latentCeiling.positions, "the window is held to the retake's measured full-size pass");
  assert.deepEqual(entry.modelManifest.artifacts.map((artifact) => [artifact.role, artifact.uses[0].nodeId]), [["ltx-transformer", "5101"], ["text-encoder", "5104"], ["audio-vae", "5103"], ["video-vae", "5102"]]);
  assert.deepEqual(LAB_MODES.extend.artistSlots.map((rule) => [rule.id, rule.requiresExplicitValue ?? false]), [["contextSeconds", true], ["extendSeconds", true], ["sampler", false], ["saveCrf", false], ["bitDepth", false]]);
  assert.deepEqual(labTakeLane("extend", PACKAGE), { lane: "lab", chip: "EXTEND", tone: "accent" });
});

/* ---------------------------------------------------------------- the graph */

const BINDINGS = (overrides = {}) => Object.entries({
  sourceVideo: "lab/inputs/zb-extend-clip.mp4",
  prompt: "  she turns from the window and walks to the door\n",
  seed: 77,
  contextSeconds: at(73),
  extendSeconds: at(120),
  sampler: "euler_ancestral",
  saveCrf: 23,
  bitDepth: 8,
  outputPrefix: "video/lab/zb-extend",
  ...overrides,
}).map(([slotId, value]) => ({ slotId, value }));

async function compiled(overrides) {
  return (await compileWorkflowPackage({ artifactId: PACKAGE, expectedRevisionId: revision(), bindings: BINDINGS(overrides) }, { workflowsDir: templatesDir })).workflow;
}

/** The compiled graph's own arithmetic, evaluated for a clip of `frames` at `fps`: Python's round, ints as ComfyMathExpression's INT output. */
function evaluator(graph, { frames, fps }) {
  const value = (ref) => {
    if (!Array.isArray(ref)) return ref;
    const [id, out] = ref;
    const node = graph[id];
    if (node.class_type === "PrimitiveFloat") return node.inputs.value;
    if (node.class_type === "GetVideoComponents" && out === 2) return fps;
    if (node.class_type === "GetImageSize" && out === 2) return frames;
    if (node.class_type === "ComfyMathExpression") {
      const a = value(node.inputs["values.a"]);
      const b = node.inputs["values.b"] === undefined ? undefined : value(node.inputs["values.b"]);
      const result = { "round(a * b)": () => retake.labRetakeRoundHalfEven(a * b), "-a": () => -a, "a + b": () => a + b, "a / b": () => a / b, "a - 7": () => a - 7, "(ceil(a * 44100 / 4096) + 1) * 4096 / 44100": () => (Math.ceil((a * 44100) / 4096) + 1) * 4096 / 44100 }[node.inputs.expression]();
      return out === 1 ? Math.trunc(result) : result;
    }
    throw new Error(`no value for ${node.class_type}#${id} output ${out}`);
  };
  return value;
}

test("the graph's own arithmetic reads, holds and makes exactly the frames and sound the plan says", async () => {
  const graph = await compiled();
  const { plan } = extend.planLabExtend(TAKE, ask(73, 120));
  const value = evaluator(graph, TAKE);
  /* The context: the clip's last 73 frames, and its last 73/24 s of sound. */
  assert.deepEqual([graph["5012"].class_type, value(graph["5012"].inputs.batch_index), value(graph["5012"].inputs.length)], ["ImageFromBatch", -73, 73]);
  assert.equal(TAKE.frames + value(graph["5012"].inputs.batch_index), plan.context.firstFrame);
  assert.deepEqual([value(graph["5017"].inputs.start_index), value(graph["5017"].inputs.duration)], [-at(73), at(73)]);
  /* The new frames: 15 zero latent frames and silence, then 120 decoded frames after the context's 73 and 5 s of decoded sound from the context's end. */
  const emptyLength = value(graph["5203"].inputs.length);
  assert.equal(Math.floor((emptyLength - 1) / 8) + 1, plan.added.latentFrames, "EmptyLTXVLatentVideo makes ((length - 1) // 8) + 1 latent frames: M / 8");
  assert.deepEqual([value(graph["5403"].inputs.batch_index), value(graph["5403"].inputs.length)], [plan.context.frames, plan.added.frames]);
  assert.deepEqual([graph["5409"].inputs.start_index, value(graph["5409"].inputs.start_index), value(graph["5409"].inputs.duration)], [["5007", 0], at(73), at(120)], "the new sound from the CONTEXT'S END, where its pictures start (measurement 1: the window's tail led them)");
  assert.ok(retake.labRetakeAudioDecodedSeconds(plan.audio.encodeSeconds) > at(73) + at(120), "the decoded sound runs past the window, so the cut never comes up short");
  /*
   * The mask: from the context's seconds to the padded sound's, placed as LTXVSetAudioVideoMaskByTime places it
   * (the rule stated in lib/lab/lab-retake.ts): the first latent frame starting at or after round(start x
   * fps), the last boundary at or before round(end x fps), clamped to the window; the sound from round(start x 25) to
   * round(end x 25) + 1, clamped to its latents.
   */
  const start = value(graph["5207"].inputs.start_time);
  const end = value(graph["5207"].inputs.end_time);
  const xp = retake.labRetakeLatentStarts(plan.window.frames);
  const firstLatent = xp.findIndex((boundary) => boundary >= retake.labRetakeRoundHalfEven(start * TAKE.fps));
  const endLatent = Math.min(xp.filter((boundary) => boundary <= retake.labRetakeRoundHalfEven(end * TAKE.fps)).length - 1, plan.window.latentFrames);
  assert.deepEqual([firstLatent, endLatent, xp[firstLatent], xp[endLatent] - 1], [plan.context.latentFrames, plan.window.latentFrames, plan.context.frames, plan.window.frames - 1], "the mask regenerates exactly the new frames and holds the context");
  assert.equal(endLatent - firstLatent, plan.added.latentFrames);
  assert.equal(retake.labRetakeRoundHalfEven(start * 25), plan.audio.heldLatents, "the sound is held up to the same audio latent");
  assert.equal(end, plan.audio.encodeSeconds, "the mask ends where the padded sound does");
  assert.ok(retake.labRetakeRoundHalfEven(end * 25) + 1 >= Math.floor(Math.ceil(end * 16_000) / 640) + 1, "every audio latent after the context is generated, the padding's too: no held silence follows the new seconds");
  assert.deepEqual([graph["5207"].inputs.av_latent, graph["5207"].inputs.mask_video, graph["5207"].inputs.mask_audio, graph["5207"].inputs.mask_init_value_video, graph["5207"].inputs.mask_init_value_audio], [["5206", 0], true, true, 0, 0]);
  /* The window, as Lightricks starts one: the context's latents, then zeros; its sound, the context's then silence to the padded length. */
  assert.deepEqual([graph["5204"].class_type, graph["5204"].inputs.samples1, graph["5204"].inputs.samples2, graph["5204"].inputs.dim], ["LatentConcat", ["5201", 0], ["5203", 0], "t"]);
  assert.deepEqual([graph["5203"].class_type, graph["5203"].inputs.width, graph["5203"].inputs.height, graph["5203"].inputs.batch_size], ["EmptyLTXVLatentVideo", ["5003", 0], ["5003", 1], 1]);
  assert.deepEqual([graph["5206"].inputs.video_latent, graph["5206"].inputs.audio_latent, graph["5205"].inputs.audio], [["5204", 0], ["5205", 0], ["5021", 0]]);
  assert.deepEqual([graph["5021"].class_type, graph["5021"].inputs.audio1, graph["5021"].inputs.audio2, graph["5021"].inputs.merge_method], ["AudioMerge", ["5020", 0], ["5017", 0], "add"], "the padding's silence decides the length; the context's sound is added at its start");
  assert.deepEqual([graph["5020"].class_type, graph["5020"].inputs.duration, graph["5020"].inputs.sample_rate, value(graph["5020"].inputs.duration)], ["EmptyAudio", ["5019", 0], 44_100, plan.audio.encodeSeconds]);
  assert.deepEqual([graph["5019"].inputs["values.a"], graph["5018"].inputs.expression, graph["5018"].inputs["values.a"], graph["5018"].inputs["values.b"]], [["5018", 0], "a + b", ["5007", 0], ["5008", 0]], "Retake's padding, on the window's seconds");
  /* The context alone is encoded, with Retake's own settings; ComfyUI's tiler holds 497 frames in one temporal tile at 500, and no context the plan admits is longer. */
  const encode = graph["5201"].inputs;
  assert.deepEqual([graph["5201"].class_type, encode.pixels, encode.tile_size, encode.overlap, encode.temporal_size, encode.temporal_overlap], ["VAEEncodeTiled", ["5012", 0], 512, 64, 500, 64]);
  for (const fps of [8, 12, 23.976, 24, 25, 30, 50, 60]) {
    assert.ok(extend.LAB_EXTEND_MAX_WINDOW_FRAMES - extend.labExtendMinimumFrames(fps) <= Math.floor((500 + 7) / 8) * 8 - 7, `at ${fps} fps the longest context is one temporal tile`);
  }
});

/*
 * EXTEND MEASUREMENT 1 (2026-11-20, Lab Runs 4ee64fee, fb04e146, aaaf9770 on revision be1ec66a): ComfyUI's VAEEncodeAudio
 * resamples the window's sound to 44.1 kHz and crops it to whole 4096-sample blocks, CENTRED (found by retake
 * measurement 1, #222), so the first revision lost 27 ms off the 3.04 s + 5 s window's start, and the new sound, cut off
 * the decoded window's end, led its pictures. Broken by putting node 5019's expression back to "a" (no padding).
 */
test("the window's sound reaches the encoder padded at its END, so the centred crop takes nothing off its start, on every admitted window", async () => {
  /* The defect, in the first revision's own lengths: the context's sound (round(3.0417 x 48,000) samples) then 5 s of 44.1 kHz silence resampled up. */
  const oldWindow = (contextSeconds, extendSeconds) => Math.round(contextSeconds * 48_000) + Math.ceil(Math.fround((48_000 * Math.round(extendSeconds * 44_100)) / 44_100));
  assert.equal(retake.labRetakeAudioEncodeStartCrop(oldWindow(at(73), 5), 48_000).cropped, 1_192, "1,192 samples, 27 ms, came off the 3.04 s context's window");
  assert.equal(retake.labRetakeAudioEncodeStartCrop(242_001 + Math.ceil(Math.fround((48_000 * 220_500) / 44_100)), 48_000).cropped, 235, "235 samples, 5 ms, off the whole-clip window");

  const template = JSON.parse(await fs.readFile(path.join(templatesDir, "ltx25-lab-extend.json"), "utf8"));
  const expression = template["5019"].inputs.expression;
  const encodeSeconds = new Function("a", "ceil", "floor", `return (${expression});`);
  /* Every context and extension the Lab admits at these rates: a 20 s clip offers every context the window allows. */
  let windows = 0;
  for (const fps of [24, 25, 30, 23.976, 60]) {
    for (const frames of [1 + 8 * Math.floor((20 * fps - 1) / 8)]) {
      const clip = { width: 256, height: 160, frames, fps, hasAudio: true };
      const grid = extend.labExtendGrid(clip);
      for (const context of grid.contexts) {
        for (const added of grid.extensions) {
          if (!("plan" in extend.planLabExtend(clip, { contextSeconds: context.seconds, extendSeconds: added.seconds }))) continue;
          windows += 1;
          const label = `${frames} frames at ${fps} fps, context ${context.frames}, added ${added.frames}`;
          const windowSeconds = context.seconds + added.seconds;
          const seconds = encodeSeconds(windowSeconds, Math.ceil, Math.floor);
          assert.equal(seconds, extend.labExtendAudioEncodeSeconds(context.seconds, added.seconds), `${label}: node 5019 is labExtendAudioEncodeSeconds`);
          for (const rate of [48_000, 44_100, 32_000, 22_050, 16_000]) {
            const merged = retake.labRetakeAudioMergeLength(seconds, rate);
            assert.equal(retake.labRetakeAudioEncodeStartCrop(merged.samples, merged.sampleRate).cropped, 0, `${label}, sound at ${rate} Hz: nothing off the start`);
          }
          assert.ok(seconds - windowSeconds >= 4096 / 44_100 && seconds - windowSeconds < (2 * 4096) / 44_100, `${label}: padded by one to two blocks`);
          assert.ok(retake.labRetakeAudioDecodedSeconds(seconds) > windowSeconds, `${label}: the decoded sound covers the window, so the new sound is cut whole`);
        }
      }
    }
  }
  assert.ok(windows > 4_000, `checked ${windows} windows`);
});

test("changing a choice moves exactly its slot's input; the output is the clip's own frames and sound, then the new", async () => {
  const graph = await compiled();
  assert.equal(graph["5110"].inputs.text, "  she turns from the window and walks to the door\n", "the words as typed, untrimmed");
  assert.equal(graph["5301"].inputs.noise_seed, 77);
  assert.equal(graph["5001"].inputs.file, "lab/inputs/zb-extend-clip.mp4");
  const differing = (a, b) => Object.keys(a).flatMap((id) => Object.keys(a[id].inputs).filter((key) => JSON.stringify(a[id].inputs[key]) !== JSON.stringify(b[id].inputs[key])).map((key) => `${id}.${key}`));
  const longer = await compiled({ extendSeconds: at(152) });
  assert.deepEqual(differing(graph, longer), ["5008.value"]);
  const value = evaluator(longer, TAKE);
  assert.deepEqual([value(longer["5203"].inputs.length), value(longer["5403"].inputs.length), value(longer["5207"].inputs.end_time), value(longer["5409"].inputs.duration)], [145, 152, extend.labExtendAudioEncodeSeconds(at(73), at(152)), at(152)], "one slot reaches every node that counts the new frames: 19 zero latent frames, 152 kept, the sound padded past them and cut to them");
  const wider = await compiled({ contextSeconds: at(97) });
  assert.deepEqual(differing(graph, wider), ["5007.value"]);
  assert.deepEqual([evaluator(wider, TAKE)(wider["5012"].inputs.length), evaluator(wider, TAKE)(wider["5403"].inputs.batch_index), wider["5207"].inputs.start_time], [97, 97, ["5007", 0]]);
  const levers = await compiled({ sampler: "euler", saveCrf: 12, bitDepth: 10 });
  assert.deepEqual([levers["5303"].inputs.sampler_name, levers["9"].inputs["codec.encoding.crf"], levers["5411"].inputs.bit_depth], ["euler", 12, 10]);
  /* The file: the clip's own frames, then the decoded new ones moved beside them; its own sound at exactly its pictures' length, then the new. */
  assert.deepEqual([graph["5405"].inputs["images.image0"], graph["5405"].inputs["images.image1"], graph["5404"].class_type, graph["5404"].inputs.image], [["5002", 0], ["5404", 0], "ImageToCPU", ["5403", 0]]);
  assert.deepEqual([graph["5006"].inputs.audio1, graph["5006"].inputs.audio2, graph["5005"].inputs.duration, graph["5004"].inputs.expression], [["5005", 0], ["5002", 1], ["5004", 0], "a / b"], "silence of the clip's length first, so the merge keeps exactly that length");
  assert.deepEqual([graph["5410"].inputs.audio1, graph["5410"].inputs.audio2, graph["5411"].inputs.images, graph["5411"].inputs.audio, graph["5411"].inputs.fps], [["5006", 0], ["5409", 0], ["5405", 0], ["5410", 0], ["5002", 2]]);
  assert.deepEqual([graph["5406"].class_type, graph["5406"].inputs.latents, graph["5406"].inputs.noise, graph["5406"].inputs.strength, graph["5407"].inputs.samples], ["InjectNoiseToLatent", ["5401", 1], ["5401", 1], 0, ["5406", 0]], "the sound latent copied to the CPU exactly (noise x 0) before its decode");
  /*
   * ONE saved result (2026-11-20, #220): ComfyUI v0.45's LoadVideo lists the clip it loaded among the prompt's outputs
   * as an "input" reference, which the collector no longer counts; the graph's only output node is SaveVideo#9, so the
   * one declared clip resolves to its file, as ComfyUI would return the two.
   */
  assert.deepEqual(Object.entries(graph).filter(([, node]) => /^(Save|Preview)/.test(node.class_type)).map(([id, node]) => [id, node.class_type]), [["9", "SaveVideo"]]);
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === PACKAGE);
  const declaration = entry.declaredArtifacts.find((artifact) => artifact.direction === "output");
  const saved = { filename: "zb-extend_00001_.mp4", subfolder: "video/lab", type: "output" };
  const collected = resolveSingleWorkflowPackageOutput({
    promptId: "zb-extend",
    declaration,
    history: { "zb-extend": { outputs: { "5001": { images: [{ filename: "source-video-0.mp4", subfolder: "zerobandwidth-runs/zb-extend", type: "input" }], animated: [true] }, "9": { images: [saved], animated: [true] } } } },
  });
  assert.deepEqual([collected.status, collected.output], ["resolved", saved]);
  /* One distilled pass, as Retake's. */
  assert.equal(graph["5304"].inputs.sigmas, "1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0");
  assert.deepEqual([graph["5302"].inputs.cfg, graph["5305"].inputs.latent_image, graph["5303"].inputs.sampler_name], [1, ["5207", 2], "euler_ancestral"]);
  assert.equal(Object.values(graph).some((node) => /Upsampler|Upscale|LatentUpscale/.test(node.class_type)), false, "no second stage and no upscaler");
});

/* ---------------------------------------------------------------- the door */

async function storedTake({ frames = 121, width = 256, height = 160 } = {}) {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "take.mp4", width, height, frames, fps: 24 });
  return inputs.storeLabVideoFile(clip.path, "mp4");
}

const extendRequest = (sha256, slotValues) => contract.parseLabRunRequest({
  mode: "extend", packageId: PACKAGE, expectedRevision: revision(), prompt: "she walks to the door",
  inputs: [sha256], slotValues: { contextSeconds: at(73), extendSeconds: at(120), ...slotValues }, seeds: [42],
});

function staging() {
  const staged = [];
  return { staged, stageInput: async (input) => { staged.push(input); return runInputs.stageWorkflowPackageRunInput(input); } };
}

test("choices that do not fit their clip are refused at the Lab's door before anything is staged", async () => {
  const stored = await storedTake();
  const spy = staging();
  const overrides = { ...NO_KICK, ...COMPILE, stageInput: spy.stageInput };
  await assert.rejects(lab.admitLabRuns(extendRequest(stored.sha256, { contextSeconds: at(129) }), overrides), (error) => {
    assert.equal(error.status, 400);
    assert.match(error.message, /The context is 129 frames \(5\.38 s\), longer than the clip's 121 frames \(5\.04 s\)/);
    return true;
  });
  await assert.rejects(lab.admitLabRuns(extendRequest(stored.sha256, { extendSeconds: at(119) }), overrides), /eight frames at a time: 119 frames/);
  await assert.rejects(lab.admitLabRuns(extendRequest(stored.sha256, { contextSeconds: at(72) }), overrides), /the context is one frame plus a multiple of 8: 72 frames is not/);
  assert.deepEqual(spy.staged, [], "nothing was staged for a refused extension");
  /* The two choices have no default: an extension nobody sized is refused by the mode's rules. */
  await assert.rejects(lab.admitLabRuns(contract.parseLabRunRequest({
    mode: "extend", packageId: PACKAGE, expectedRevision: revision(), prompt: "x", inputs: [stored.sha256], slotValues: { extendSeconds: 5 }, seeds: [1],
  }), overrides), /Context read: explicitly choose a value/);
});

test("an extension that fits is admitted, and its receipt records the two choices", async () => {
  const stored = await storedTake();
  const spy = staging();
  const [admitted] = await lab.admitLabRuns(extendRequest(stored.sha256, {}), { ...NO_KICK, ...COMPILE, stageInput: spy.stageInput });
  assert.ok(admitted.runId);
  assert.equal(spy.staged.length, 1, "the one clip, frozen into the Run's own lease");
  const job = getJob(admitted.runId);
  const bound = Object.fromEntries(job.payload.bindings.map((binding) => [binding.slotId, binding.value]));
  assert.deepEqual(
    [bound.contextSeconds, bound.extendSeconds, bound.sampler, bound.saveCrf, bound.bitDepth, bound.prompt],
    [at(73), 5, "euler_ancestral", 23, 8, "she walks to the door"],
    "House levers are the template's own literals; the two choices are the artist's",
  );
  const recipe = labRecipeFromReceipt(readGenerationReceipt(admitted.runId));
  assert.equal(labTakeExtendWords(recipe)?.value, "+5 s after the clip, reading its last 3.04 s", "the take browser reads the extension from the receipt");
  assert.throws(() => contract.parseLabRunRequest({ mode: "extend", packageId: PACKAGE, expectedRevision: revision(), prompt: "x", inputs: [stored.sha256], seeds: [1], direction: "start" }), /no field for direction/);
});

/* ---------------------------------------------------------------- the plan route */

const post = (body) => new Request("http://sandbox/api/lab/extend/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the plan route reads a stored clip from its file and plans the two choices on it", async () => {
  const stored = await storedTake();
  const bare = await planRoute.POST(post({ inputSha256: stored.sha256 }));
  assert.equal(bare.status, 200);
  const read = await bare.json();
  assert.deepEqual([read.clip.width, read.clip.height, read.clip.frames, read.clip.fps, read.clip.hasAudio], [256, 160, 121, 24, true]);
  assert.equal(read.clipRefusal, null);
  assert.deepEqual([read.grid.contexts.length, read.grid.contexts.at(-1).frames, read.grid.extensions[0].frames], [14, 121, 48]);
  assert.equal(read.plan, null, "no choices were sent, so none is planned");
  const planned = await (await planRoute.POST(post({ inputSha256: stored.sha256, contextSeconds: at(73), extendSeconds: 5 }))).json();
  assert.deepEqual([planned.refusal, planned.plan.output.frames], [null, 241]);
  const refused = await (await planRoute.POST(post({ inputSha256: stored.sha256, contextSeconds: at(129), extendSeconds: 5 }))).json();
  assert.match(refused.refusal, /longer than the clip's 121 frames/);
  assert.equal((await planRoute.POST(post({ inputSha256: stored.sha256, mode: "start" }))).status, 400);
  assert.equal((await planRoute.POST(post({ inputSha256: "f".repeat(64) }))).status, 404);
});

/* ---------------------------------------------------------------- the page */

const CLIP_SHA = "c".repeat(64);
const REVISION = `${PACKAGE}@sha256:${"e".repeat(64)}`;
const OFFER = {
  mode: "extend", label: "Extend", outputMediaKind: "video",
  engines: [{
    id: "ltx-extend", label: "LTX 2.5 extend · INT8 distilled (Lab)", note: "", encoderDisclosure: "Gemma reads your words.", negativeGuidance: "inert", negativeHint: null, presetFamily: "distilled", offeredHere: true, refusal: null,
    packages: [null, {
      packageId: PACKAGE, revisionId: REVISION, displayName: "extend", derivedSlotIds: [], hasNegativeSlot: false,
      slots: [
        { id: "sampler", rule: {}, description: "", house: "euler_ancestral" },
        { id: "saveCrf", rule: {}, description: "", house: 23 },
        { id: "bitDepth", rule: {}, description: "", house: 8 },
      ],
    }],
  }],
};
const READ = {
  clip: { sha256: CLIP_SHA, byteLength: 10, ref: { filename: `${CLIP_SHA}.mp4`, subfolder: "lab/inputs", type: "output" }, width: 1920, height: 1088, frames: 121, fps: 24, seconds: 121 / 24, hasAudio: true, videoCodec: "h264", audioCodec: "aac" },
  clipRefusal: null,
  grid: extend.labExtendGrid(TAKE),
  ceiling: { positions: 99_960, status: "measured", note: "" },
  plan: null,
  refusal: null,
};

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

test("the page sends exactly the closed extend intent, the words as typed, and never lists projects' clips", async () => {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    requests.push({ url: String(url), method: init.method ?? "GET", body });
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [] });
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: CLIP_SHA, byteLength: 10, extension: "mp4", mediaKind: "video", ref: READ.clip.ref, width: 1920, height: 1088 } });
    if (url === "/api/lab/extend/plan" && init.method === "POST") return Response.json(READ);
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: randomUUID(), status: "queued", seed: 7, packageId: PACKAGE }] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/extend-panel", "@/components/rnd/lab/source-picker"] });
  try {
    const { LabExtendPanel } = await runtime.load("@/components/rnd/lab/extend-panel");
    const draw = () => runtime.render(LabExtendPanel, { offer: OFFER, offers: [OFFER] });
    const settle = async () => { for (let pass = 0; pass < 5; pass += 1) { draw(); await runtime.flushEffects(); } };
    await settle();
    const field = (predicate, label) => { const [node] = renderedNodes(draw(), predicate); assert.ok(node, `no ${label}`); return node; };
    const textOf = (attribute) => renderedText(field((node) => node.props?.[attribute] !== undefined, attribute)).replace(/\s+/g, " ");

    const upload = field((node) => node.type === "input" && node.props.type === "file", "file input");
    await upload.props.onChange({ target: { files: [new File([new Uint8Array([1, 2, 3])], "take.mp4", { type: "video/mp4" })] } });
    await settle();
    assert.ok(requests.some((request) => request.url === "/api/lab/extend/plan" && request.body.inputSha256 === CLIP_SHA), "the clip is read by its digest");
    assert.match(textOf("data-lab-extend-added"), /\+5 s · 120 frames/, "the seconds added start at the hosted API's example, 5 s");
    assert.match(textOf("data-lab-extend-context"), /5\.04 s · 121 frames · from frame 0 · as much as fits/, "the context starts as much as fits: the whole take");

    /* The context first (the artist moves it, so it stops following), then the seconds added. */
    field((node) => node.props?.["aria-label"] === "Context read", "context handle").props.onChange({ target: { value: "7" } });
    field((node) => node.props?.["aria-label"] === "Seconds added", "seconds-added handle").props.onChange({ target: { value: "13" } });
    const exact = "  she turns from the window,\nthen walks to the door  ";
    field((node) => node.props?.id === "lab-extend-prompt", "prompt box").props.onChange({ target: { value: exact } });
    field((node) => node.props?.id === "lab-extend-seed", "seed field").props.onChange({ target: { value: "7" } });
    await settle();

    const tree = draw();
    assert.match(renderedText(tree).replace(/\s+/g, " "), /Reads the clip's last 3\.04 s \(frames 48-120, 73 frames\) and adds 6\.33 s \(152 new frames\), pictures and sound, in one 8-step pass over 225 frames at 1920x1088 \(59,160 latent positions\)\. The file is the clip's own frames and sound, then the new ones: 273 frames/);
    const [renderButton] = renderedNodes(tree, (node) => node.type === "button" && /^Render the extension/.test(renderedText(node).trim()));
    assert.match(renderedText(renderButton).replace(/\s+/g, " "), /GPU: one 8-step pass, 59,160 positions/, "the GPU cost is on the button");
    await clickRendered(renderButton);
    const posted = requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.ok(posted, "Render POSTs to the Lab admission");
    assert.deepEqual(posted.body, {
      mode: "extend",
      packageId: PACKAGE,
      expectedRevision: REVISION,
      prompt: exact,
      negativePrompt: null,
      inputs: [CLIP_SHA],
      slotValues: { contextSeconds: 3.0417, extendSeconds: 6.3333, sampler: "euler_ancestral", saveCrf: 23, bitDepth: 8 },
      seeds: [7],
    });
    assert.deepEqual(Object.keys(posted.body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key)), [], "only closed-intent keys");
    assert.equal(requests.some((request) => request.url.startsWith("/api/lab/sources")), false, "Extend never lists projects' clips");
  } finally {
    runtime.dispose();
  }
});

test("a Lab take handed over is copied in by the use-as-input path, and Load into Draft sends an extension's recipe back as it was", async () => {
  const TAKE_ID = "11111111-2222-4333-8444-555555555555";
  const RUN_ID = "66666666-7777-4888-9999-aaaaaaaaaaaa";
  const OTHER_SHA = "d".repeat(64);
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body ?? null;
    requests.push({ url: String(url), method: init.method ?? "GET", body });
    if (String(url).startsWith("/api/lab/runs?")) {
      return Response.json({ runs: [{ runId: RUN_ID, mode: "extend", packageId: PACKAGE, status: "succeeded", prompt: "x", seed: 1, tags: [], output: null, startedAt: null, finishedAt: null }], total: 1 });
    }
    if (url === "/api/lab/inputs" && init.method === "POST") return Response.json({ input: { sha256: CLIP_SHA, byteLength: 10, extension: "mp4", mediaKind: "video", ref: READ.clip.ref, width: 1920, height: 1088 } });
    if (url === "/api/lab/extend/plan" && init.method === "POST") return Response.json(READ);
    if (url === "/api/lab/runs" && init.method === "POST") return Response.json({ runs: [{ runId: randomUUID(), status: "queued", seed: 99, packageId: PACKAGE }] }, { status: 202 });
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/extend-panel", "@/components/rnd/lab/source-picker"] });
  try {
    const { LabExtendPanel } = await runtime.load("@/components/rnd/lab/extend-panel");
    let consumed = 0;
    const handoff = { descriptor: { kind: "lab-run", runId: TAKE_ID }, label: "Lab i2v take", mediaKind: "video", preview: null };
    let props = { offer: OFFER, offers: [OFFER], sourceHandoff: handoff, onSourceHandoffConsumed: () => { consumed += 1; props = { ...props, sourceHandoff: null }; } };
    const draw = () => runtime.render(LabExtendPanel, props);
    const settle = async () => { for (let pass = 0; pass < 5; pass += 1) { draw(); await runtime.flushEffects(); } };
    await settle();
    assert.equal(consumed, 1, "the handoff is consumed once");
    const copied = requests.filter((request) => request.url === "/api/lab/inputs");
    assert.deepEqual(copied.map((request) => request.body), [{ fromRunId: TAKE_ID }], "the take is copied in by the use-as-input path, by its Run id");
    assert.ok(requests.some((request) => request.url === "/api/lab/extend/plan" && request.body.inputSha256 === CLIP_SHA), "and read by its digest");

    /* Load into Draft, from the Selected Run: the draft holds a clip, so it asks first. */
    const [result] = renderedNodes(draw(), (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":LabVideoResult"));
    assert.ok(result, "the newest extension is the Selected Run");
    const intent = {
      mode: "extend", packageId: PACKAGE, expectedRevision: REVISION, prompt: "  a loaded line ", negativePrompt: null, inputs: [OTHER_SHA],
      slotValues: { contextSeconds: at(41), extendSeconds: at(96), sampler: "euler", saveCrf: 12, bitDepth: 10 }, seed: 99,
    };
    result.props.onLoadRecipe(RUN_ID, intent);
    const [replace] = renderedNodes(draw(), (node) => node.type === "button" && renderedText(node).trim() === "Replace my draft");
    assert.ok(replace, "a touched draft is replaced only when the artist says so");
    await clickRendered(replace);
    await settle();
    assert.ok(requests.some((request) => request.url === "/api/lab/extend/plan" && request.body.inputSha256 === OTHER_SHA), "the loaded clip is read by its own digest");
    const [renderButton] = renderedNodes(draw(), (node) => node.type === "button" && /^Render the extension/.test(renderedText(node).trim()));
    await clickRendered(renderButton);
    const posted = requests.find((request) => request.url === "/api/lab/runs" && request.method === "POST");
    assert.deepEqual(posted.body, {
      mode: "extend", packageId: PACKAGE, expectedRevision: REVISION, prompt: "  a loaded line ", negativePrompt: null, inputs: [OTHER_SHA],
      slotValues: { contextSeconds: at(41), extendSeconds: 4, sampler: "euler", saveCrf: 12, bitDepth: 10 }, seeds: [99],
    }, "the recipe goes back exactly as it was, its two choices kept through the clip's read (the context does not snap back to as much as fits)");
  } finally {
    runtime.dispose();
  }
});
