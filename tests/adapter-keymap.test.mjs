/**
 * THE CPU KEY-MAP CHECK, AGAINST REAL HEADERS (2026-09-28, #181 Phase 3).
 *
 * lib/adapters/lora-keymap.ts ports ComfyUI v0.34.0's LoRA key mapping so an
 * adapter whose keys would be logged "lora key not loaded" is refused at
 * import instead of rendering the base model and reading as "no effect" (the
 * July false quarantine). A port is only worth something if it agrees with
 * ComfyUI on files ComfyUI is known to load, so the positive control is REAL:
 * the headers of the Lab forks' transformer, of two Lightricks LoRAs the
 * speed and Cinemagraph lanes load on the Spark, and of the G0 smoke
 * checkpoint, read there with Python's json and struct only
 * (tests/fixtures/adapter-keymap).
 *
 * Break-tested 2026-09-28, each restored: dropping the LTXAV branch
 * (lora.py:361-365) fails "the bare module form"; dropping the lora_unet_
 * alias fails "the kohya form"; treating a lone up key as loaded fails the
 * broken-pair case; skipping the shape comparison fails the transposed pair.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { sparkHeaders, tensorsOf } from "./adapter-fixtures.mjs";

const {
  adapterKeyMapCheck,
  comfyDiffusionModelStateDict,
  comfyUnetPrefix,
} = await import("@/lib/adapters/lora-keymap");

const BASE = tensorsOf("base-distilled-int8");

const renamed = (tensors, rename) => new Map([...tensors].map(([key, value]) => [rename(key), value]));

test("the positive control: both Lightricks LoRAs and the G0 smoke checkpoint map every key onto the real INT8 base", () => {
  const expected = {
    "lora-slow-motion-control": { keys: 960, targets: 480, ranks: [64] },
    "lora-cinemagraph": { keys: 768, targets: 384, ranks: [32] },
    "smoke-int8convrot-f1": { keys: 960, targets: 480, ranks: [32] },
  };
  for (const [name, want] of Object.entries(expected)) {
    const report = adapterKeyMapCheck(tensorsOf(name), BASE);
    assert.equal(report.refusal, null, `${name}: ${report.refusal}`);
    assert.equal(report.loraKeys, want.keys, name);
    assert.equal(report.loadedKeys, want.keys, `${name}: every key loads`);
    assert.deepEqual(report.notLoaded, [], name);
    assert.equal(report.targets, want.targets, name);
    assert.deepEqual(report.ranks, want.ranks, name);
    assert.deepEqual(report.dtypes, ["BF16"], name);
    assert.equal(report.audioTargets, 0, `${name} is video-only`);
    assert.deepEqual(report.shapeMismatches, [], name);
  }
  assert.equal(Object.keys(sparkHeaders().files["base-distilled-int8"].tensors).length, 7229, "the whole real header, not a sample");
});

test("ComfyUI's prefix detection strips model.diffusion_model. and names the state dict diffusion_model.*", () => {
  assert.equal(comfyUnetPrefix(BASE.keys()), "model.diffusion_model.");
  assert.equal(comfyUnetPrefix(["a", "b"]), "model.", "five keys or fewer fall back to model.");
  assert.equal(comfyUnetPrefix(["detector.a", "tracker.b"]), "", "SAM3's layout");
  const stateDict = comfyDiffusionModelStateDict(BASE);
  assert.ok(stateDict.has("diffusion_model.transformer_blocks.0.attn1.to_k.weight"));
  assert.equal(stateDict.size, BASE.size, "every key of the file carries the prefix");
});

test("a renamed-key file is refused by name: ComfyUI would patch nothing and render the base model", () => {
  const diffusers = renamed(tensorsOf("smoke-int8convrot-f1"), (key) => key.replace(/^diffusion_model\./, "transformer."));
  const report = adapterKeyMapCheck(diffusers, BASE);
  assert.match(report.refusal ?? "", /would patch nothing/);
  assert.match(report.refusal ?? "", /transformer\.transformer_blocks\.0/);
  assert.equal(report.loadedKeys, 0);
  assert.equal(report.notLoaded.length, 960);
});

test("a file where only some keys miss is refused with the count and the names", () => {
  const partly = renamed(tensorsOf("smoke-int8convrot-f1"), (key) => key.replace(".transformer_blocks.47.ff.", ".transformer_blocks.47.feed_forward."));
  const report = adapterKeyMapCheck(partly, BASE);
  assert.match(report.refusal ?? "", /^4 of 960 keys would not load/);
  assert.match(report.refusal ?? "", /transformer_blocks\.47\.feed_forward\.net\.0\.proj\.lora_A\.weight/);
  assert.equal(report.loadedKeys, 956);
});

test("the kohya form (lora_unet_<underscores>.lora_down/lora_up) and the bare module form both load, as in ComfyUI", () => {
  const kohya = renamed(tensorsOf("smoke-int8convrot-f1"), (key) => {
    const module = key.replace(/^diffusion_model\./, "").replace(/\.lora_([AB])\.weight$/, "");
    const direction = key.endsWith(".lora_A.weight") ? "lora_down" : "lora_up";
    return `lora_unet_${module.replaceAll(".", "_")}.${direction}.weight`;
  });
  const kohyaReport = adapterKeyMapCheck(kohya, BASE);
  assert.equal(kohyaReport.refusal, null, kohyaReport.refusal ?? "");
  assert.equal(kohyaReport.loadedKeys, 960);
  const bare = renamed(tensorsOf("smoke-int8convrot-f1"), (key) => key.replace(/^diffusion_model\./, ""));
  const bareReport = adapterKeyMapCheck(bare, BASE);
  assert.equal(bareReport.refusal, null, "the LTXV/LTXAV branch maps the bare module name");
  assert.equal(bareReport.loadedKeys, 960);
});

test("an up key without its down key is refused (ComfyUI raises at load), and an alpha loads with its pair", () => {
  const lora = new Map(tensorsOf("smoke-int8convrot-f1"));
  lora.delete("diffusion_model.transformer_blocks.3.attn1.to_q.lora_A.weight");
  const report = adapterKeyMapCheck(lora, BASE);
  assert.match(report.refusal ?? "", /no matching down key/);
  assert.deepEqual(report.brokenPairs, ["diffusion_model.transformer_blocks.3.attn1.to_q.lora_B.weight"]);

  const withAlpha = new Map(tensorsOf("smoke-int8convrot-f1"));
  withAlpha.set("diffusion_model.transformer_blocks.3.attn1.to_q.alpha", { dtype: "BF16", shape: [] });
  const alphaReport = adapterKeyMapCheck(withAlpha, BASE);
  assert.equal(alphaReport.refusal, null);
  assert.equal(alphaReport.loadedKeys, 961);
});

test("a pair whose shapes do not fit the weight it patches is refused (ComfyUI would fail on the GPU, not at load)", () => {
  const lora = new Map(tensorsOf("smoke-int8convrot-f1"));
  const key = "diffusion_model.transformer_blocks.0.ff.net.0.proj.lora_A.weight";
  const [rank, inner] = lora.get(key).shape;
  lora.set(key, { dtype: "BF16", shape: [rank, inner * 2] });
  const report = adapterKeyMapCheck(lora, BASE);
  assert.match(report.refusal ?? "", /do not fit the weight they patch/);
  assert.equal(report.shapeMismatches.length, 1);
  assert.match(report.shapeMismatches[0], /transformer_blocks\.0\.ff\.net\.0\.proj\.weight/);
});

test("an audio-branch pair loads and is counted, so the registry can say an adapter touches sound", () => {
  const lora = new Map(tensorsOf("smoke-int8convrot-f1"));
  lora.set("diffusion_model.transformer_blocks.0.audio_attn1.to_q.lora_A.weight", { dtype: "BF16", shape: [32, 2048] });
  lora.set("diffusion_model.transformer_blocks.0.audio_attn1.to_q.lora_B.weight", { dtype: "BF16", shape: [2048, 32] });
  const report = adapterKeyMapCheck(lora, BASE);
  assert.equal(report.refusal, null);
  assert.equal(report.audioTargets, 1);
  assert.equal(report.targets, 481);
});
