/**
 * THE MODALITY FORK IS THE a2v LANE PLUS ONE GUIDANCE NODE ON STAGE 1, AND
 * NOTHING ELSE (2026-11-23, lip-sync U4).
 *
 * `ltx25-lab-a2v-modality` exists to compare Lightricks' one documented
 * lip-sync control, cross-modal (modality) guidance, against our `ltx25-a2v`.
 * A comparison is only as good as its control, so the fork must differ from
 * its parent in exactly the place the vendor's A2VidPipelineTwoStage puts the
 * guidance, and nowhere else:
 *
 *  (a) compiled at the same values, the fork and `ltx25-a2v` differ by exactly
 *      node 2301 (core LTXVModalityGuidance on UNETLoader 1002) and the
 *      stage-1 guider's model; the stage-2 guider keeps the plain transformer;
 *  (b) the scale is a Declared Slot that reaches 2301 and nothing else;
 *  (c) the template on disk is its derivation from the parent's bytes, and the
 *      derivation refuses a parent of another shape by name;
 *  (d) it is in every registry a Lab package needs (the catalog, the Lab's
 *      mode registry, the DGX Spark host scope) and its House scale is the
 *      template's reference default, 3.
 *
 * Break-tested 2026-11-23, each restored: wiring 1110 to 2301 in the
 * derivation (stage 2 guided too) fails (c) on the template; deleting the
 * engine from LAB_MODES fails (d); deleting its workflow-hosts.json entry
 * fails (d) on the host scope.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { getWorkflowCatalog } = await import("@/lib/comfy/workflow-catalog");
const lab = await import("@/lib/comfy/ltx25-lab-packages");
const modes = await import("@/lib/lab/lab-modes");
const bindings = await import("@/lib/lab/lab-package-bindings");
const { workflowPackageHosts, workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");
const derive = await import("../scripts/derive-lab-modality-templates.mjs");

const catalog = await getWorkflowCatalog();
const FORK = lab.LTX25_LAB_A2V_MODALITY_PACKAGE_ID;
const PARENT = "ltx25-a2v";
const entryOf = (id) => catalog.artifacts.find((artifact) => artifact.id === id);

const VALUES = {
  prompt: "She talks to someone just out of frame.",
  negativePrompt: "",
  referenceImage: "start.png",
  seed: 424242,
  width: 1920,
  height: 1088,
  durationSeconds: 5,
  fps: 24,
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1920,
  outputPrefix: "video/lab/x",
  audioReference: "line.wav",
  audioStartSeconds: 0,
};

async function compiled(id, values) {
  const entry = entryOf(id);
  return (await compileWorkflowPackage({
    artifactId: id,
    expectedRevisionId: `${id}@sha256:${entry.rawSha256}`,
    bindings: entry.declaredSlots.map((slot) => ({ slotId: slot.id, value: values[slot.id] })),
  })).workflow;
}

function differences(fork, parent) {
  const found = [];
  for (const id of [...new Set([...Object.keys(fork), ...Object.keys(parent)])].sort()) {
    if (JSON.stringify(fork[id]) === JSON.stringify(parent[id])) continue;
    if (!parent[id] || !fork[id]) { found.push(`${id}:${parent[id] ? "removed" : "added"}`); continue; }
    if (fork[id].class_type !== parent[id].class_type) found.push(`${id}.class_type`);
    for (const field of new Set([...Object.keys(fork[id].inputs), ...Object.keys(parent[id].inputs)])) {
      if (JSON.stringify(fork[id].inputs[field]) !== JSON.stringify(parent[id].inputs[field])) found.push(`${id}.${field}`);
    }
  }
  return found;
}

test("(a) compiled at the same values, the fork is its parent plus node 2301 on the stage-1 guider only", async () => {
  const fork = await compiled(FORK, { ...VALUES, modalityScale: 3 });
  const parent = await compiled(PARENT, VALUES);
  assert.deepEqual(differences(fork, parent), ["1022.model", "2301:added"]);
  assert.deepEqual(fork["2301"], {
    class_type: "LTXVModalityGuidance",
    inputs: { modality_scale: 3, start_percent: 0, end_percent: 1, model: ["1002", 0] },
  });
  assert.deepEqual(fork["1022"].inputs.model, ["2301", 0], "stage 1 samples the guided model");
  assert.deepEqual(fork["1110"].inputs.model, ["1002", 0], "stage 2 stays unguided, as the vendor runs it");
  assert.deepEqual(parent["1022"].inputs.model, ["1002", 0]);
  assert.equal(fork["1022"].inputs.cfg, 1, "the guiders stay at cfg 1: the guidance is a post-CFG patch");
  assert.equal(fork["1110"].inputs.cfg, 1);
  /* The audio is still given and held: the same frozen slice feeds both stages. */
  assert.deepEqual(fork["1020"].inputs.audio_latent, ["1305", 0]);
  assert.deepEqual(fork["1107"].inputs.audio_latent, ["1307", 0]);
  assert.deepEqual(fork["1029"].inputs.audio, ["1301", 0], "the muxed audio is the trimmed waveform itself");
});

test("(b) the scale is a Declared Slot that reaches node 2301 and nothing else", async () => {
  const entry = entryOf(FORK);
  assert.deepEqual(entry.declaredSlots.map((slot) => slot.id), [...entryOf(PARENT).declaredSlots.map((slot) => slot.id), "modalityScale"]);
  assert.deepEqual(entry.declaredSlots.at(-1).path, ["2301", "inputs", "modality_scale"]);
  const base = await compiled(FORK, { ...VALUES, modalityScale: 3 });
  const moved = await compiled(FORK, { ...VALUES, modalityScale: 1.7 });
  assert.deepEqual(differences(moved, base), ["2301.modality_scale"]);
  assert.equal(moved["2301"].inputs.modality_scale, 1.7);
});

test("(c) the template on disk is its derivation, and the derivation refuses another shape by name", () => {
  assert.deepEqual(derive.MODALITY_TEMPLATES.map((entry) => [entry.file, entry.parent]), [["ltx25-lab-a2v-modality.json", "ltx25-a2v.json"]]);
  const parentText = fs.readFileSync(path.join("templates", "ltx25-a2v.json"), "utf8");
  assert.equal(fs.readFileSync(path.join("templates", "ltx25-lab-a2v-modality.json"), "utf8"), derive.deriveModalityTemplateText(parentText));
  assert.equal(entryOf(FORK).rawSha256, lab.LTX25_LAB_A2V_MODALITY_SOURCE_SHA256);
  assert.equal(entryOf(FORK).revisionVerified, true);

  const parent = JSON.parse(parentText);
  const twoStage = JSON.parse(fs.readFileSync(path.join("templates", "ltx25-i2v-two-stage.json"), "utf8"));
  assert.throws(() => derive.deriveModalityGraph(twoStage), /not an audio-to-video graph/, "a graph that invents its audio has nothing to guide toward");
  const thirdUse = structuredClone(parent);
  thirdUse["9999"] = { class_type: "ModelSamplingFlux", inputs: { model: ["1002", 0] } };
  assert.throws(() => derive.deriveModalityGraph(thirdUse), /feeds 1022, 1110, 9999, not exactly 1022 and 1110/);
  const otherGuider = structuredClone(parent);
  otherGuider["1022"] = { ...otherGuider["1022"], class_type: "LTXVDualCFGGuider" };
  assert.throws(() => derive.deriveModalityGraph(otherGuider), /node 1022 is LTXVDualCFGGuider, not a CFGGuider/);
  assert.throws(() => derive.deriveModalityGraph(derive.deriveModalityGraph(parent)), /already has a node 2301/);
});

test("(d) it is a Lab package in every registry a Lab package needs, on the Spark alone, with House at the reference scale", () => {
  const entry = entryOf(FORK);
  assert.equal(entry.operationalStatus, "sovereign");
  assert.equal(entry.artifactRole, "execution");
  assert.equal(entry.format, "api");
  assert.equal(entry.provenanceClass, "fork");
  assert.deepEqual(entry.modelManifest, entryOf(PARENT).modelManifest, "it loads exactly its parent's weights");
  assert.deepEqual(workflowPackageHosts(FORK), ["dgx-spark"]);
  assert.equal(workflowPackageRunsOn(FORK, "rtx5090"), false);
  assert.ok(modes.labPackageIds().includes(FORK));
  const placed = modes.labEngineForPackage("i2v", FORK);
  assert.equal(placed?.engine.id, "ltx-lab-a2v-modality");
  assert.equal(placed.inputCount, 2);
  const bound = bindings.labPackageBinding("i2v", FORK);
  assert.ok("binding" in bound, bound.refusal);
  assert.deepEqual(bound.binding.inputs, bindings.labPackageBinding("i2v", PARENT).binding.inputs, "a start picture, then the song, as its parent binds them");
  assert.equal(bound.binding.guardianEngine, "ltx");
  const rule = modes.labSlotRules("i2v", { declaredSlotIds: entry.declaredSlots.map((slot) => slot.id) }).find((candidate) => candidate.id === "modalityScale");
  assert.deepEqual([rule.min, rule.max, rule.default, rule.group], [1, 10, 3, "knob"]);
  assert.equal(bindings.labPackageHouseValues("i2v", FORK).modalityScale, 3, "House is the template's reference default");
  assert.equal(modes.labSlotRules("i2v", { declaredSlotIds: entryOf(PARENT).declaredSlots.map((slot) => slot.id) }).some((candidate) => candidate.id === "modalityScale"), false, "the production lane shows no such knob");
  const offer = bindings.labModeOffers("dgx-spark").find((candidate) => candidate.mode === "i2v").engines.find((engine) => engine.id === "ltx-lab-a2v-modality");
  assert.equal(offer.offeredHere, true);
  assert.equal(bindings.labModeOffers("rtx5090").find((candidate) => candidate.mode === "i2v").engines.find((engine) => engine.id === "ltx-lab-a2v-modality").offeredHere, false);
});
