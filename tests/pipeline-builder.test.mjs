import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildKeyframe, buildLtxClip, buildQwenKeyframe } from "@/lib/comfy/pipeline-builder";

const load = (id) => JSON.parse(readFileSync(new URL(`../templates/${id}.json`, import.meta.url), "utf8"));

const ltxArgs = {
  prompt: "a wet neon street at night",
  negativePrompt: "blurry",
  seed: 7,
  frames: 121,
  width: 768,
  height: 448,
  referenceImageName: "kf.png",
  outputPrefix: "clip/proj/shot",
};

const findId = (g, ct) => Object.keys(g).find((k) => g[k]?.class_type === ct);

test("buildLtxClip default keeps the joint-AV audio branch intact", () => {
  const g = buildLtxClip(load("ltx25-i2v"), ltxArgs);
  assert.ok(findId(g, "LTXVEmptyLatentAudio"), "empty audio latent present");
  assert.ok(findId(g, "LTXVConcatAVLatent"), "AV concat present");
  assert.ok(findId(g, "LTXVAudioVAEDecode"), "audio decode present");
  const concat = findId(g, "LTXVConcatAVLatent");
  const sampler = findId(g, "SamplerCustomAdvanced");
  assert.deepEqual(g[sampler].inputs.latent_image, [concat, 0]);
  const createVideo = findId(g, "CreateVideo");
  assert.ok(Array.isArray(g[createVideo].inputs.audio), "CreateVideo has an audio track");
});

test("buildLtxClip videoOnly rewires the audio branch out (silent, lower peak VRAM)", () => {
  const g = buildLtxClip(load("ltx25-i2v"), { ...ltxArgs, videoOnly: true });
  for (const ct of [
    "LTXVEmptyLatentAudio",
    "LTXVConcatAVLatent",
    "LTXVSeparateAVLatent",
    "LTXVAudioVAEDecode",
    "LTXVAudioVAELoader",
  ]) {
    assert.equal(findId(g, ct), undefined, `${ct} removed`);
  }
  const sampler = findId(g, "SamplerCustomAdvanced");
  const decode = findId(g, "VAEDecodeTiled");
  // Node id derived, not hardcoded: this asserted "3159", the 2.3 graph's
  // keyframe-conditioned latent. On 2.5 that role is node 1017.
  const conditioned = findId(g, "LTXVImgToVideoInplace");
  assert.deepEqual(g[sampler].inputs.latent_image, [conditioned, 0]);
  assert.deepEqual(g[decode].inputs.samples, [sampler, 0]);
  const createVideo = findId(g, "CreateVideo");
  assert.equal(g[createVideo].inputs.audio, undefined);
  // No input may reference a deleted node.
  for (const node of Object.values(g)) {
    for (const v of Object.values(node.inputs)) {
      if (Array.isArray(v)) assert.ok(g[v[0]], `input ref ${v[0]} still resolves`);
    }
  }
});

test("buildQwenKeyframe patches the Qwen stage + reference; the z-image refine chains after", () => {
  const g = buildQwenKeyframe(load("qwen-image-edit"), {
    prompt: "this exact man on a rooftop", seed: 42, width: 1024, height: 1024,
    outputPrefix: "keyframe/proj/shot", referenceImageName: "vocalist_ref.png", negativePrompt: "blurry",
  });
  // Stage 1 — Qwen (identity + composition)
  assert.equal(g.q_pos.inputs.prompt, "this exact man on a rooftop");
  assert.equal(g.ref.inputs.image, "vocalist_ref.png"); // the identity anchor
  assert.equal(g.q_ks.inputs.seed, 42);
  assert.equal(g.q_lat.inputs.width, 1024);
  assert.equal(g.q_neg.inputs.prompt, "blurry");
  assert.deepEqual(g.q_pos.inputs.image1, ["scale", 0]); // reference grounds identity
  assert.deepEqual(g.scale.inputs.image, ["ref", 0]);
  // Stage 2 — z-image refine chains off the Qwen output, final save is post-refine
  assert.deepEqual(g.z_enc.inputs.pixels, ["q_dec", 0]); // encodes Qwen's decoded image
  assert.deepEqual(g.save.inputs.images, ["z_dec", 0]); // saves the REFINED result
  assert.equal(g.save.inputs.filename_prefix, "keyframe/proj/shot");
});

test("the z-image keyframe graph has no LoRA splice point left", () => {
  /*
   * This proved `injectLora` spliced a trained weight between the z-image
   * UNETLoader (57:28) and its ModelSamplingAuraFlow consumer (57:11), so an
   * active identity LoRA actually patched the sampled model.
   *
   * The whole training stack was deleted on 2026-08-18. It existed to fix MOTION
   * identity across a WAN chain — `recipe.ts` said so in its own words: "z-image
   * LoRA locks the keyframe, but WAN/TI2V animates WITHOUT it, so the face drifts
   * mid-take". On 2.5 identity is the start frame or the reference sheet, and
   * there is no chain to drift across.
   *
   * So the assertion inverts: the builder exposes no splice, and the keyframe
   * graph it produces is the template's own model chain, unpatched.
   */
  const g = buildKeyframe(load("z-image-turbo"), {
    prompt: "x", seed: 1, width: 512, height: 512, outputPrefix: "p/x",
  });
  assert.deepEqual(
    g["57:11"].inputs.model,
    ["57:28", 0],
    "ModelSamplingAuraFlow reads the base UNETLoader directly",
  );
  assert.equal(g.zbwlora, undefined, "no LoRA node is ever added");
});
