import { test } from "node:test";
import assert from "node:assert/strict";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256,
  LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES,
  LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_SLOTS,
  LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST,
} from "@/lib/comfy/ltx25-ingredients-reference-only-package";

const ID = "ltx25-ingredients-reference-only";
const PROMPT = "  Left: the character. Right: the courtyard.\nShe turns toward the doorway.  ";
const BINDINGS = [
  { slotId: "prompt", value: PROMPT },
  { slotId: "negativePrompt", value: "" },
  { slotId: "referenceSheet", value: "frozen-control-sheet.png" },
  { slotId: "seed", value: 20260908 },
  { slotId: "width", value: 1024 },
  { slotId: "height", value: 576 },
  { slotId: "fps", value: 25 },
  { slotId: "durationSeconds", value: 4 },
  { slotId: "icLoraStrength", value: 1.25 },
  { slotId: "outputPrefix", value: "validation/ingredients-reference-only" },
];

async function compile(bindings = BINDINGS) {
  const source = await readWorkflowCatalogSource(ID);
  // Reconstruct the catalog state recorded by the September 8 Run. Historical
  // slot/graph tests do not grant the current retired package execution authority.
  return compileWorkflowPackage({ artifactId: ID, expectedRevisionId: `${ID}@sha256:${source.rawSha256}`, bindings }, {
    manifest: [{ ...source.manifest, operationalStatus: "sovereign" }],
  });
}

test("the current retired package remains readable but cannot compile for new execution", async () => {
  const source = await readWorkflowCatalogSource(ID);
  assert.equal(source.manifest.operationalStatus, "retired");
  assert.equal(`${ID}@sha256:${source.rawSha256}`, LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION);
  await assert.rejects(compileWorkflowPackage({ artifactId: ID,
    expectedRevisionId: LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION, bindings: BINDINGS,
  }), error => error.code === "not-sovereign-package");
});

function assertReferenceOnly(graph) {
  const images = Object.entries(graph).filter(([, node]) => node.class_type === "LoadImage");
  assert.equal(images.length, 1, "the sheet is the only image input");
  assert.equal(images[0][1].inputs.image, "frozen-control-sheet.png");
  assert.equal(graph["1007"].inputs.text, PROMPT, "the accepted instruction reaches the encoder byte-for-byte");
  const guide = Object.values(graph).find(n => n.class_type === "LTXAddVideoICLoRAGuide");
  assert.equal(graph[guide.inputs.latent[0]].class_type, "EmptyLTXVLatentVideo", "the guide starts with empty video latent");
  assert.ok(!Object.values(graph).some(n => n.class_type === "LTXVImgToVideoInplace"), "no hidden opening-image conditioning");
}

test("the historical Ingredients revision compiles its sheet and exact instruction without an opening still", async () => {
  const { workflow: graph, declaredArtifacts } = await compile();
  assertReferenceOnly(graph);
  assert.deepEqual(declaredArtifacts.filter(a => a.direction === "input").map(a => a.slotId), ["referenceSheet"]);
});

function assertRepeatedGuide(graph) {
  const guide = graph["2002"];
  const repeat = graph[guide.inputs.image[0]];
  assert.equal(repeat.class_type, "RepeatImageBatch", "the sheet must repeat, not enter as one guide frame");
  assert.deepEqual(repeat.inputs.image, ["2000", 0]);
  assert.deepEqual(repeat.inputs.amount, graph["1016"].inputs.length, "guide and video use the same computed frame count");
  assert.deepEqual(graph["1019"].inputs.frames_number, repeat.inputs.amount, "joint audio spans the same requested frame count");
  const frames = graph[repeat.inputs.amount[0]];
  const expression = graph[frames.inputs.value[0]];
  assert.equal(expression.class_type, "ComfyMathExpression");
  assert.equal(expression.inputs.expression, "1 + floor(a*b/8)*8");
  assert.equal(graph[graph[expression.inputs["values.a"][0]].inputs.value[0]].inputs.value, 25);
  assert.equal(graph[graph[expression.inputs["values.b"][0]].inputs.value[0]].inputs.value, 4);
  assert.equal(graph["1016"].inputs.batch_size, 1);
  assert.equal(guide.inputs.frame_idx, 0);
  assert.equal(guide.inputs.strength, 1);
  assert.equal(guide.inputs.latent_downscale_factor, 1);
  assert.equal(guide.inputs.crop, "disabled");
}

test("the compiled sheet guides every requested video frame using the shared audio/video clock", async () => {
  assertRepeatedGuide((await compile()).workflow);
});

function assertOfficialSourceSettings(graph) {
  assert.equal(graph["2001"].inputs.strength_model, 1.3, "the effective official adapter strength is retained");
  assert.equal(graph["1024"].inputs.sampler_name, "euler_ancestral_cfg_pp", "the effective official sampler is retained");
}

test("single-stage output removes guides before tiled decode and retains generated audio", async () => {
  const { workflow: g, modelManifest } = await compile();
  const source = await readWorkflowCatalogSource(ID);
  assertOfficialSourceSettings(source.parsed);
  assert.equal(LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES.icLoraStrength, 1.3);
  const sampler = g["1023"];
  assert.equal(sampler.class_type, "SamplerCustomAdvanced");
  assert.equal(g[sampler.inputs.guider[0]].inputs.cfg, 1);
  assert.equal(g[sampler.inputs.sampler[0]].inputs.sampler_name, "euler_ancestral_cfg_pp");
  assert.equal(g[sampler.inputs.sigmas[0]].inputs.sigmas, "1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0");
  assert.deepEqual(g["1022"].inputs.model, ["2001", 0]);
  assert.deepEqual(g["1022"].inputs.positive, ["2002", 0]);
  assert.deepEqual(g["1020"].inputs.video_latent, ["2002", 2]);
  assert.deepEqual(g["1020"].inputs.audio_latent, ["1019", 0]);
  assert.deepEqual(g["2003"].inputs, { positive: ["2002", 0], negative: ["2002", 1], latent: ["1026", 0] });
  assert.deepEqual(g["1030"].inputs, { tile_size: 512, overlap: 64, temporal_size: 128, temporal_overlap: 32, samples: ["2003", 2], vae: ["1004", 0] });
  assert.deepEqual(g["1028"].inputs.samples, ["1026", 1]);
  assert.deepEqual(g["1029"].inputs.audio, ["1028", 0]);
  assert.deepEqual(g["1001"].inputs.video, ["1029", 0]);
  assert.deepEqual(modelManifest, LTX25_INGREDIENTS_REFERENCE_ONLY_MODEL_MANIFEST);
});

test("all declared bindings reach the graph and backward substitution restores the independent source pin", async () => {
  const { workflow: graph } = await compile();
  for (const slot of LTX25_INGREDIENTS_REFERENCE_ONLY_DECLARED_SLOTS) {
    const [id, section, input] = slot.path;
    assert.equal(graph[id][section][input], BINDINGS.find(b => b.slotId === slot.id).value);
    graph[id][section][input] = LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_SLOT_VALUES[slot.id];
  }
  assert.equal(stableJsonSha256(graph), LTX25_INGREDIENTS_REFERENCE_ONLY_SOURCE_GRAPH_SHA256);
});

test("reference-only contract refuses missing sheet, I2V controls and a wrong revision", async () => {
  await assert.rejects(() => compile(BINDINGS.filter(b => b.slotId !== "referenceSheet")), /missing.*referenceSheet|referenceSheet.*missing/i);
  for (const [slotId, value] of [["referenceImage", "unreviewed.png"], ["keyframeStrength", 0.7], ["inputCompression", 18]]) {
    await assert.rejects(() => compile([...BINDINGS, { slotId, value }]), /undeclared|unknown/i);
  }
  await assert.rejects(() => compileWorkflowPackage({ artifactId: ID, expectedRevisionId: `${ID}@sha256:${"0".repeat(64)}`, bindings: BINDINGS }), /revision mismatch/i);
});

test("historical Ingredients remains separately readable with its unchanged opening-image graph", async () => {
  const legacy = await readWorkflowCatalogSource("ltx25-ingredients");
  /*
   * MOVED 2026-09-18, and ONLY because the Ingredients IC-LoRA weights moved off
   * the 2.3-trained adapter onto Lightricks' released 2.5 one. That is a filename
   * literal, so both digests shift together; the graph is otherwise untouched,
   * which the three assertions below still prove -- this package keeps its
   * opening-image condition, its `referenceImage` slot, and its SINGLE-frame
   * guide (2002 reads image straight from 2000, with no repeat). The
   * reference-only sibling is the one that repeats the sheet, and it is unchanged.
   */
  assert.equal(legacy.rawSha256, "4397d083cf24e7d999632e45ec98f49a6afab19eadfc0faeeeb1b290aad1ca23");
  assert.equal(legacy.structuralSha256, "0ccceadee72b12fbeee75f5e1ff8bb28a4304007733a898ca46b5a0ec44fa6d5");
  assert.ok(legacy.manifest.declaredSlots.some(s => s.id === "referenceImage"));
  assert.deepEqual(legacy.parsed["2002"].inputs.image, ["2000", 0]);
  assert.equal((await compile()).revisionId, LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_REVISION);
});

test("semantic negative controls detect an opening-image condition and a single-frame guide even with valid graph objects", async () => {
  const { workflow: graph } = await compile();
  const source = (await readWorkflowCatalogSource(ID)).parsed;
  const wrongSampler = structuredClone(source);
  wrongSampler["1024"].inputs.sampler_name = "euler_ancestral";
  assert.throws(() => assertOfficialSourceSettings(wrongSampler), /effective official sampler/);
  const wrongStrength = structuredClone(source);
  wrongStrength["2001"].inputs.strength_model = 1;
  assert.throws(() => assertOfficialSourceSettings(wrongStrength), /effective official adapter strength/);
  const single = structuredClone(graph);
  single["2002"].inputs.image = ["2000", 0];
  assert.throws(() => assertRepeatedGuide(single), /sheet must repeat/);
  const fixedCount = structuredClone(graph);
  fixedCount["2004"].inputs.amount = 1;
  assert.throws(() => assertRepeatedGuide(fixedCount), /guide and video use the same/);
  const opening = structuredClone(graph);
  opening["1017"] = { class_type: "LTXVImgToVideoInplace", inputs: { latent: ["1016", 0], image: ["2000", 0] } };
  opening["2002"].inputs.latent = ["1017", 0];
  assert.throws(() => assertReferenceOnly(opening), /guide starts with empty video latent/);
  const rewrite = structuredClone(graph);
  rewrite["1007"].inputs.text += " The background stays sharp.";
  assert.throws(() => assertReferenceOnly(rewrite), /accepted instruction reaches the encoder byte-for-byte/);
});
