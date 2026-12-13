/**
 * THE SHOT LANE'S ADAPTER FORK IS THE SHOT PACKAGE PLUS ONE SPLICE (2026-11-20, #181 Phase 9).
 *
 * `ltx25-i2v-two-stage-adapter` is `ltx25-i2v-two-stage`, the package every Film clip renders on, with the Lab adapter
 * forks' one splice: node 2201 (a LoraLoaderModelOnly on UNETLoader 1002, its lora_name and strength the two new
 * slots), and the model input of both guiders 1022 and 1110, which now read 2201. Held three ways:
 *
 *   - through the catalog compile (`compileWorkflowPackage`, the overlay's own path), fork and parent compiled at the
 *     same values differ by exactly that list;
 *   - through the GUARDED SHOT LANE (`buildLtxReference`, what a shot's clip actually compiles through), the same,
 *     with the adapter slots bound from the Run's frozen adapter, refused without one, and the pinned-source
 *     reconstruction (`assertPinnedLtxReferenceParity`) passing; the parent's own bindings are unchanged;
 *   - the template on disk IS its derivation from the parent's bytes (scripts/derive-lab-adapter-templates.mjs).
 *
 * Break-tested 2026-11-20, restored: dropping the `adapter` group's gate (`bindsAdapter`) from `ltxReferenceSlots`
 * makes the PARENT require an adapter slot it has no path for ('Package "ltx25-i2v-two-stage" declares no path for
 * required slot "adapter"'), failing the guarded-lane test. The derivation is the Lab forks' own function, unchanged;
 * its splice-only-one-guider break-test is recorded in tests/lab-adapter-graph-parity.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { getWorkflowCatalog } = await import("@/lib/comfy/workflow-catalog");
const {
  LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID,
  LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS,
} = await import("@/lib/comfy/ltx25-i2v-two-stage-adapter-package");
const { SHOT_ADAPTER_TEMPLATES, SHOT_ADAPTER_MASTER_ENCODE_TEMPLATES, ADAPTER_TEMPLATES, deriveAdapterTemplateText, deriveMasterEncodeTemplateText } = await import("../scripts/derive-lab-adapter-templates.mjs");
const {
  assertPinnedLtxReferenceParity,
  buildLtxReference,
  ltxLaneParityExpectation,
  ltxReferenceSlots,
} = await import("@/lib/comfy/ltx-reference-lane");

const PARENT = "ltx25-i2v-two-stage";
const FORK = LTX25_I2V_TWO_STAGE_ADAPTER_PACKAGE_ID;
const catalog = await getWorkflowCatalog();
const SHA = "7".repeat(64);
const resolver = (sha256) => ({ sha256, byteLength: 1000, state: "available", engineFamily: "ltx25-22b" });

function difference(fork, parent) {
  const out = [];
  for (const id of [...new Set([...Object.keys(fork), ...Object.keys(parent)])].sort()) {
    if (JSON.stringify(fork[id]) === JSON.stringify(parent[id])) continue;
    if (!parent[id] || !fork[id]) { out.push(`${id}:${parent[id] ? "removed" : "added"}`); continue; }
    for (const field of new Set([...Object.keys(fork[id].inputs), ...Object.keys(parent[id].inputs)])) {
      if (JSON.stringify(fork[id].inputs[field]) !== JSON.stringify(parent[id].inputs[field])) out.push(`${id}.${field}`);
    }
    if (fork[id].class_type !== parent[id].class_type) out.push(`${id}.class_type`);
  }
  return out;
}

function values(entry) {
  return Object.fromEntries(entry.declaredSlots.map((slot) => [slot.id,
    slot.id === "adapter" ? `cockpit/${SHA}.safetensors`
      : slot.id === "adapterStrength" ? 1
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

test("through the catalog compile, the shot fork differs from the shot package by exactly node 2201 and the two guiders' model", async () => {
  const forkEntry = catalog.artifacts.find((artifact) => artifact.id === FORK);
  const parentEntry = catalog.artifacts.find((artifact) => artifact.id === PARENT);
  assert.ok(forkEntry && parentEntry);
  assert.equal(forkEntry.operationalStatus, "sovereign", "a wiring attestation, so the lane is routable");
  assert.deepEqual(forkEntry.adapterSlots, LTX25_I2V_TWO_STAGE_ADAPTER_SLOTS);
  assert.deepEqual(forkEntry.declaredSlots.map((slot) => slot.id).slice(0, -2), parentEntry.declaredSlots.map((slot) => slot.id), "the parent's slots, then the two adapter slots");
  const bound = values(forkEntry);
  const fork = await compiled(FORK, bound);
  const parent = await compiled(PARENT, bound);
  assert.deepEqual(difference(fork.workflow, parent.workflow), ["1022.model", "1110.model", "2201:added"]);
  assert.deepEqual(fork.workflow["2201"], {
    class_type: "LoraLoaderModelOnly",
    inputs: { lora_name: `cockpit/${SHA}.safetensors`, strength_model: 1, model: ["1002", 0] },
  });
  /* The overlay composed this Run's manifest: the parent's rows, then the adapter's one row at node 2201. */
  assert.deepEqual(fork.modelManifest.artifacts.slice(0, -1), parent.modelManifest.artifacts);
  assert.deepEqual(fork.modelManifest.artifacts.at(-1), {
    role: "subject-adapter", locator: `loras/cockpit/${SHA}.safetensors`, byteLength: 1000, sha256: SHA,
    uses: [{ nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name" }],
  });
});

function sourceOf(file) {
  const raw = fs.readFileSync(path.join("templates", file));
  return { graph: JSON.parse(raw.toString("utf8")), rawSha256: createHash("sha256").update(raw).digest("hex") };
}

const PARAMS = {
  prompt: "bndwdth walks to the steel door.",
  negativePrompt: "",
  referenceImageName: "ltx_reference_run.png",
  seed: 4242,
  outputPrefix: "video/project/shot_ltx_reference",
};
const TIMING = { width: 1920, height: 1088, fps: 24, durationSeconds: 5 };

test("through the guarded shot lane, the fork binds the Run's adapter on top of the parent's exact bindings, and refuses without one", () => {
  const fork = sourceOf(`${FORK}.json`);
  const parent = sourceOf(`${PARENT}.json`);
  const adapter = { adapterLoraName: `cockpit/${SHA}.safetensors`, adapterStrength: 1 };
  assert.throws(() => ltxReferenceSlots(PARAMS, TIMING, {}, FORK), /requires slot "adapter"/, "no adapter, no compile: the template's own name is no adapter's");
  const forkBuilt = buildLtxReference(fork.graph, fork.rawSha256, { ...PARAMS, ...adapter }, TIMING, {}, FORK);
  const parentBuilt = buildLtxReference(parent.graph, parent.rawSha256, PARAMS, TIMING, {}, PARENT);
  assert.deepEqual(difference(forkBuilt.workflow, parentBuilt.workflow), ["1022.model", "1110.model", "2201:added"]);
  assert.equal(forkBuilt.workflow["2201"].inputs.lora_name, `cockpit/${SHA}.safetensors`);
  assert.equal(forkBuilt.workflow["2201"].inputs.strength_model, 1);
  const forkSlots = forkBuilt.receipt.slots.map((slot) => slot.name);
  assert.deepEqual(forkSlots.filter((name) => name.startsWith("adapter")), ["adapter", "adapterStrength"]);
  assert.deepEqual(forkSlots.filter((name) => !name.startsWith("adapter")), parentBuilt.receipt.slots.map((slot) => slot.name), "every other binding is the parent's, in the parent's order");
  /* The parent never binds an adapter, even when one is supplied: the group is gated on the package. */
  assert.deepEqual(ltxReferenceSlots({ ...PARAMS, ...adapter }, TIMING, {}, PARENT).map((slot) => slot.name), parentBuilt.receipt.slots.map((slot) => slot.name));
  /* The receipt's pinned-source reconstruction holds on the fork (its own slot literals restore its own graph). */
  assertPinnedLtxReferenceParity(forkBuilt.workflow, ltxReferenceSlots({ ...PARAMS, ...adapter }, TIMING, {}, FORK), FORK);
  const required = ltxLaneParityExpectation(FORK).required.map((slot) => slot.name);
  assert.ok(required.includes("adapter") && required.includes("adapterStrength"), "a settled receipt must carry both");
  assert.ok(!ltxLaneParityExpectation(PARENT).required.some((slot) => slot.name.startsWith("adapter")), "the parent's receipt expectation is unchanged");
});

test("the shot fork's template on disk is its derivation from the shot package's bytes, and the Lab's five are untouched", () => {
  assert.deepEqual(SHOT_ADAPTER_TEMPLATES.map((template) => [template.file, template.parent]), [[`${FORK}.json`, `${PARENT}.json`]]);
  for (const template of SHOT_ADAPTER_TEMPLATES) {
    const parent = fs.readFileSync(path.join("templates", template.parent), "utf8");
    assert.equal(fs.readFileSync(path.join("templates", template.file), "utf8"), deriveAdapterTemplateText(parent, template.consumers), template.file);
  }
  assert.equal(ADAPTER_TEMPLATES.some((template) => template.file === `${FORK}.json`), false, "the shot fork is not one of the Lab's adapter templates");
});

/*
 * ITS CRF-12 REVISION (2026-11-20) is the fork with SaveVideo's codec expanded and nothing else, and the very same bytes
 * as the splice applied to `ltx25-i2v-two-stage-crf12`: the two routes to "adapter shot, saved at CRF 12" agree, so the
 * revision is both the fork's master encode and the master-encoded lane's adapter fork.
 */
test("the shot fork's CRF-12 revision is its derivation, and equals the same splice on the two-stage lane's CRF-12 revision", () => {
  const read = (file) => fs.readFileSync(path.join("templates", file), "utf8");
  assert.deepEqual(SHOT_ADAPTER_MASTER_ENCODE_TEMPLATES.map((template) => [template.file, template.parent]), [[`${FORK}-crf12.json`, `${FORK}.json`]]);
  assert.equal(read(`${FORK}-crf12.json`), deriveMasterEncodeTemplateText(read(`${FORK}.json`)));
  assert.equal(read(`${FORK}-crf12.json`), deriveAdapterTemplateText(read(`${PARENT}-crf12.json`), SHOT_ADAPTER_TEMPLATES[0].consumers));
});
