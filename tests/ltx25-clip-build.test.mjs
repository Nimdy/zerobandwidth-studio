import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import { buildLtxClip } from "@/lib/comfy/pipeline-builder";
import { LTX25_I2V } from "@/lib/comfy/pipeline-controls";

const base = {
  prompt: "a slow push in on a still figure",
  negativePrompt: "text, watermark",
  seed: 4242,
  frames: 121,
  width: 960,
  height: 544,
  referenceImageName: "key.png",
  outputPrefix: "video/test/shot",
};

const template = async (file) => JSON.parse(await readFile(file, "utf8"));

test("the 2.5 lane sets duration and fps and never writes a frame count", async () => {
  const g = buildLtxClip(await template("templates/ltx25-i2v.json"), {
    ...base,
    packageId: "ltx25-i2v",
    durationSeconds: 8,
    fps: 24,
  });
  assert.equal(g[LTX25_I2V.durationSeconds.id].inputs.value, 8);
  assert.equal(g[LTX25_I2V.fps.id].inputs.value, 24);
  // The graph derives its own 8n+1 count from those two; the app must not also
  // compute one, or the two definitions drift and the take length silently stops
  // matching what the producer asked for.
  assert.equal(g["1009"].inputs.value[0], "1013", "frame count must stay graph-derived");
});

test("craft dials reach the graph, and absence leaves the template's own value", async () => {
  const wf = await template("templates/ltx25-i2v.json");
  const untouched = buildLtxClip(wf, { ...base, packageId: "ltx25-i2v" });
  assert.equal(untouched[LTX25_I2V.keyframeStrength.id].inputs.strength, 0.7);
  assert.equal(untouched[LTX25_I2V.inputCompression.id].inputs.img_compression, 18);

  const tuned = buildLtxClip(wf, {
    ...base,
    packageId: "ltx25-i2v",
    keyframeStrength: 0.35,
    inputCompression: 30,
  });
  assert.equal(tuned[LTX25_I2V.keyframeStrength.id].inputs.strength, 0.35);
  assert.equal(tuned[LTX25_I2V.inputCompression.id].inputs.img_compression, 30);
});

test("prompt lands on the positive encoder, not the negative one", async () => {
  const g = buildLtxClip(await template("templates/ltx25-i2v.json"), {
    ...base,
    packageId: "ltx25-i2v",
    durationSeconds: 5,
    fps: 24,
  });
  // Both CLIPTextEncode nodes are identical in class and inputs; only
  // LTXVConditioning#1006 distinguishes them. Binding the wrong one swaps prompt
  // and negative and STILL RENDERS, which is why this is asserted through the
  // conditioning node rather than against a remembered id.
  const conditioning = g["1006"].inputs;
  assert.equal(g[conditioning.positive[0]].inputs.text, base.prompt);
  assert.equal(g[conditioning.negative[0]].inputs.text, base.negativePrompt);
});


test("buildLtxClip patches the 2.5 graph without a package argument", async () => {
  // This asserted that patching a 2.5 graph with the 2.3 control map THREW on a
  // missing node. There is one map now, so there is no mismatch to detect — the
  // guarantee moved from "detect the wrong map" to "there is only one".
  const g = await buildLtxClip(await template("templates/ltx25-i2v.json"), base);
  assert.equal(g[LTX25_I2V.prompt.id].inputs.text, base.prompt);
  assert.equal(g[LTX25_I2V.seed.id].inputs.noise_seed, base.seed);
});
