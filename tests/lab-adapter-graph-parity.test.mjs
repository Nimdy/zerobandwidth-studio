/**
 * EACH ADAPTER FORK IS ITS PARENT PLUS ONE SPLICE (2026-09-28, #181 Phase 3).
 *
 * Compiled at the same values, an adapter-capable Lab fork and its parent
 * differ in exactly: node 2201 (a LoraLoaderModelOnly on UNETLoader 1002, its
 * lora_name and strength the two new slots), and the model input of the two
 * guiders 1022 and 1110, which now read 2201. Every other node, literal and
 * link is the parent's, so a take at strength 0 is the parent's take (ComfyUI
 * returns the model untouched at strength 0) and T0b can compare their
 * decoded planes. And each template on disk IS its derivation from its
 * parent's bytes (scripts/derive-lab-adapter-templates.mjs), so nobody
 * hand-edits one.
 *
 * Break-tested 2026-09-28, each restored: splicing only 1022 in the
 * derivation (stage 2 without the adapter) fails the derivation check (the
 * script refuses a transformer that still feeds another node); a stray
 * literal edit to a fork template (its strength 1 made 0.9) fails both tests,
 * the compile through the catalog's raw pin.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { getWorkflowCatalog } = await import("@/lib/comfy/workflow-catalog");
const { LTX25_LAB_ADAPTER_PACKAGES } = await import("@/lib/comfy/ltx25-lab-adapter-packages");
const { ADAPTER_TEMPLATES, deriveAdapterTemplateText } = await import("../scripts/derive-lab-adapter-templates.mjs");

const catalog = await getWorkflowCatalog();
const SHA = "7".repeat(64);
const resolver = (sha256) => ({ sha256, byteLength: 1000, state: "available", engineFamily: "ltx25-22b" });

function values(entry) {
  return Object.fromEntries(entry.declaredSlots.map((slot) => [slot.id,
    slot.id === "adapter" ? `cockpit/${SHA}.safetensors`
      : slot.id === "adapterStrength" ? 0.8
        : slot.valueKind === "text" ? `text-${slot.id}`
          : slot.valueKind === "number" ? 0.625
            : slot.id === "width" || slot.id === "height" ? 640 : 7]));
}

async function compiled(id, bound) {
  const entry = catalog.artifacts.find((artifact) => artifact.id === id);
  return compileWorkflowPackage({
    artifactId: id,
    expectedRevisionId: `${id}@sha256:${entry.rawSha256}`,
    bindings: entry.declaredSlots.map((slot) => ({ slotId: slot.id, value: bound[slot.id] })),
  }, { adapterResolver: resolver });
}

test("each distilled fork differs from its parent, compiled at the same values, by exactly node 2201 and the two guiders' model", async () => {
  for (const pkg of LTX25_LAB_ADAPTER_PACKAGES.filter((entry) => entry.transformer === "distilled")) {
    const forkEntry = catalog.artifacts.find((artifact) => artifact.id === pkg.packageId);
    const bound = values(forkEntry);
    const fork = (await compiled(pkg.packageId, bound)).workflow;
    const parent = (await compiled(pkg.parentPackageId, bound)).workflow;
    const ids = [...new Set([...Object.keys(fork), ...Object.keys(parent)])].sort();
    const differences = [];
    for (const id of ids) {
      if (JSON.stringify(fork[id]) === JSON.stringify(parent[id])) continue;
      if (!parent[id] || !fork[id]) { differences.push(`${id}:${parent[id] ? "removed" : "added"}`); continue; }
      for (const field of new Set([...Object.keys(fork[id].inputs), ...Object.keys(parent[id].inputs)])) {
        if (JSON.stringify(fork[id].inputs[field]) !== JSON.stringify(parent[id].inputs[field])) differences.push(`${id}.${field}`);
      }
      if (fork[id].class_type !== parent[id].class_type) differences.push(`${id}.class_type`);
    }
    assert.deepEqual(differences, ["1022.model", "1110.model", "2201:added"], pkg.packageId);
    assert.deepEqual(fork["2201"], {
      class_type: "LoraLoaderModelOnly",
      inputs: { lora_name: `cockpit/${SHA}.safetensors`, strength_model: 0.8, model: ["1002", 0] },
    }, pkg.packageId);
    assert.deepEqual(fork["1022"].inputs.model, ["2201", 0]);
    assert.deepEqual(fork["1110"].inputs.model, ["2201", 0]);
    assert.deepEqual(parent["1022"].inputs.model, ["1002", 0]);
    assert.deepEqual(forkEntry.declaredSlots.map((slot) => slot.id).slice(0, -2), catalog.artifacts.find((artifact) => artifact.id === pkg.parentPackageId).declaredSlots.map((slot) => slot.id), "the parent's slots, then the two adapter slots");
  }
});

/*
 * THE DEV FORK (2026-11-13): the same node 2201 on UNETLoader 1002, and every
 * path from the transformer now passes through it. Stage 1 is
 * 1002 -> 2201 -> STG 1115 -> LTXVDualCFGGuider 1022; stage 2 is
 * 1002 -> 2201 -> distilled LoRA 1114 -> CFGGuider 1110, the vendor's
 * TI2VidTwoStagesPipeline (the artist's LoRAs in stage 1, the same plus the
 * distilled LoRA in stage 2). A splice that missed either stage leaves that
 * guider's chain without 2201 and fails the walk below.
 */
test("the dev fork differs from the dev package by exactly node 2201 and what the transformer fed, and both stages pass through it", async () => {
  const dev = LTX25_LAB_ADAPTER_PACKAGES.filter((entry) => entry.transformer === "dev");
  assert.deepEqual(dev.map((entry) => [entry.packageId, entry.parentPackageId]), [["ltx25-lab-dev-t2v-two-stage-adapter", "ltx25-lab-dev-t2v-two-stage"]]);
  const forkEntry = catalog.artifacts.find((artifact) => artifact.id === dev[0].packageId);
  const bound = values(forkEntry);
  const fork = (await compiled(dev[0].packageId, bound)).workflow;
  const parent = (await compiled(dev[0].parentPackageId, bound)).workflow;
  const differences = [];
  for (const id of [...new Set([...Object.keys(fork), ...Object.keys(parent)])].sort()) {
    if (JSON.stringify(fork[id]) === JSON.stringify(parent[id])) continue;
    if (!parent[id] || !fork[id]) { differences.push(`${id}:${parent[id] ? "removed" : "added"}`); continue; }
    for (const field of new Set([...Object.keys(fork[id].inputs), ...Object.keys(parent[id].inputs)])) {
      if (JSON.stringify(fork[id].inputs[field]) !== JSON.stringify(parent[id].inputs[field])) differences.push(`${id}.${field}`);
    }
  }
  assert.deepEqual(differences, ["1114.model", "1115.model", "2201:added"]);
  assert.deepEqual(fork["2201"], {
    class_type: "LoraLoaderModelOnly",
    inputs: { lora_name: `cockpit/${SHA}.safetensors`, strength_model: 0.8, model: ["1002", 0] },
  });
  const chain = (id) => { const seen = []; let at = id; while (at) { seen.push(at); at = fork[at].inputs.model?.[0]; } return seen; };
  assert.deepEqual(chain("1022"), ["1022", "1115", "2201", "1002"], "stage 1: guided, through STG, on the adapter");
  assert.deepEqual(chain("1110"), ["1110", "1114", "2201", "1002"], "stage 2: the distilled LoRA on top of the adapter");
  assert.equal(fork["1114"].inputs.lora_name, parent["1114"].inputs.lora_name, "the distilled LoRA is the parent's");
  assert.deepEqual(forkEntry.declaredSlots.map((slot) => slot.id).slice(0, -2), catalog.artifacts.find((artifact) => artifact.id === dev[0].parentPackageId).declaredSlots.map((slot) => slot.id), "the parent's slots, then the two adapter slots");
});

test("every adapter template on disk is its derivation from its parent's bytes", () => {
  assert.equal(ADAPTER_TEMPLATES.length, LTX25_LAB_ADAPTER_PACKAGES.length);
  for (const template of ADAPTER_TEMPLATES) {
    const parent = fs.readFileSync(path.join("templates", template.parent), "utf8");
    assert.equal(fs.readFileSync(path.join("templates", template.file), "utf8"), deriveAdapterTemplateText(parent, template.consumers), template.file);
    assert.ok(LTX25_LAB_ADAPTER_PACKAGES.some((pkg) => pkg.relativePath === template.file && `${pkg.parentPackageId}.json` === template.parent), template.file);
  }
});
