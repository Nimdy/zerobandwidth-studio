/**
 * COMPILE COMPOSES THE MANIFEST, AND THE EXACT CHECK STILL BITES
 * (2026-09-28, #181 Phase 3; lib/comfy/workflow-adapter-overlay.ts).
 *
 * An adapter-capable package declares one LoraLoaderModelOnly as its adapter
 * slot. For each compile:
 *
 * - the bound `lora_name` must be a REGISTERED adapter's content-addressed
 *   name; unregistered, revoked, another family's, the template's own
 *   unbound name, and a plain file name are refused before anything else;
 * - the Run's manifest is the catalog's rows plus exactly one row for that
 *   adapter at its declared node, with the registry's byte length and digest
 *   and its content hash recomputed;
 * - the source check leaves out the declared node ONLY: a second, undeclared
 *   LoRA node is still refused;
 * - the worker's byte verification runs on the composed manifest, so one
 *   changed byte in the adapter's copy fails it.
 *
 * Break-tested 2026-09-28, each restored: making graphWithoutAdapterNodes drop
 * every LoraLoaderModelOnly lets the catalog call a graph with an undeclared
 * LoRA verified and sovereign (compile's check of the COMPILED graph still
 * refuses it, which the same test holds, so the node is guarded twice);
 * returning the base manifest from composeAdapterModelManifest fails the
 * manifest-row, refusal and wrong-byte cases; skipping the registry lookup
 * compiles an unregistered adapter; each fails its test here.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { writeSafetensors } from "./adapter-fixtures.mjs";

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { getWorkflowCatalog } = await import("@/lib/comfy/workflow-catalog");
const { assertWorkflowModelDependenciesCurrent } = await import("@/lib/comfy/workflow-model-dependencies");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const store = await import("@/lib/adapters/adapter-store");
const { adapterLocator } = await import("@/lib/adapters/adapter-registry");
const {
  LTX25_LAB_ADAPTER_PACKAGES,
  LTX25_LAB_T2V_ADAPTER_PACKAGE_ID,
} = await import("@/lib/comfy/ltx25-lab-adapter-packages");

const MODELS = process.env.COMFY_MODELS_DIR;

function registered(sha256, overrides = {}) {
  const at = "2026-09-28T12:00:00.000Z";
  return store.insertAdapter({
    sha256,
    byteLength: 327_287_760,
    locator: adapterLocator(sha256),
    subject: "Bandwidth",
    engineFamily: "ltx25-22b",
    baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
    trigger: "bndwdth",
    licence: "ltx-2.x-community",
    state: "candidate",
    stateReason: "imported",
    stateChangedAt: at,
    provenance: { path: "x.safetensors", trainingRunId: null, checkpointStep: null, datasetSha256: null, recipeSha256: null },
    header: { headerLength: 1, tensors: 2, ranks: [32], dtypes: ["BF16"], targets: 1, audioTargets: 0, metadata: {} },
    keyMap: { source: "test", bases: [] },
    importedAt: at,
    ...overrides,
  });
}

const catalog = await getWorkflowCatalog();
const artifact = (id) => catalog.artifacts.find((entry) => entry.id === id);

function bindingsFor(entry, overrides) {
  return entry.declaredSlots.map((slot) => ({
    slotId: slot.id,
    value: Object.hasOwn(overrides, slot.id) ? overrides[slot.id]
      : slot.valueKind === "text" ? "text"
        : slot.valueKind === "number" ? 0.5
          : slot.id === "width" || slot.id === "height" ? 512 : 24,
  }));
}

const compileFork = (id, overrides, options) => {
  const entry = artifact(id);
  return compileWorkflowPackage({ artifactId: id, expectedRevisionId: `${id}@sha256:${entry.rawSha256}`, bindings: bindingsFor(entry, overrides) }, options);
};

test("every adapter fork is a verified sovereign catalog entry declaring one adapter at node 2201", () => {
  for (const pkg of LTX25_LAB_ADAPTER_PACKAGES) {
    const entry = artifact(pkg.packageId);
    assert.ok(entry, pkg.packageId);
    assert.equal(entry.operationalStatus, "sovereign", pkg.packageId);
    assert.equal(entry.revisionVerified, true, pkg.packageId);
    assert.deepEqual(entry.adapterSlots.map((slot) => [slot.nodeId, slot.locatorSlotId, slot.strengthSlotId, slot.engineFamily]), [["2201", "adapter", "adapterStrength", "ltx25-22b"]]);
  }
  assert.deepEqual(catalog.issues.filter((issue) => (issue.artifactId ?? "").endsWith("-adapter")), []);
});

test("compile appends exactly one row for the registered adapter at its node, from the registry, and rehashes the manifest", async () => {
  const sha = "1".repeat(64);
  registered(sha);
  const compiled = await compileFork(LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, { adapter: `cockpit/${sha}.safetensors`, adapterStrength: 0.75 });
  const base = artifact(LTX25_LAB_T2V_ADAPTER_PACKAGE_ID).modelManifest;
  assert.equal(compiled.modelManifest.artifacts.length, base.artifacts.length + 1);
  assert.deepEqual(compiled.modelManifest.artifacts.slice(0, -1), base.artifacts, "the catalog's rows, unchanged and in order");
  assert.deepEqual(compiled.modelManifest.artifacts.at(-1), {
    role: "subject-adapter",
    locator: `loras/cockpit/${sha}.safetensors`,
    byteLength: 327_287_760,
    sha256: sha,
    uses: [{ nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name" }],
  });
  assert.equal(compiled.modelManifest.manifestSha256, stableJsonSha256({ version: 1, artifacts: compiled.modelManifest.artifacts }));
  assert.notEqual(compiled.modelManifest.manifestSha256, base.manifestSha256);
  assert.deepEqual(compiled.workflow["2201"].inputs, { lora_name: `cockpit/${sha}.safetensors`, strength_model: 0.75, model: ["1002", 0] });
  assert.deepEqual(compiled.workflow["1022"].inputs.model, ["2201", 0]);
  assert.deepEqual(compiled.workflow["1110"].inputs.model, ["2201", 0]);
});

test("an unregistered, revoked or foreign adapter, the template's own name and a plain file name are refused", async () => {
  const revoked = "2".repeat(64);
  registered(revoked);
  store.setAdapterState(revoked, "revoked", "bad data");
  const retired = "3".repeat(64);
  registered(retired);
  store.setAdapterState(retired, "retired", "superseded");
  const cases = [
    [`cockpit/${"9".repeat(64)}.safetensors`, /No adapter 999999999999 is registered/],
    [`cockpit/${revoked}.safetensors`, /is revoked; it never renders again/],
    ["cockpit/unbound.safetensors", /not a registered adapter's locator/],
    ["ltx-2.5-22b-lora-slow-motion-control-1.0.safetensors", /not a registered adapter's locator/],
  ];
  for (const [value, pattern] of cases) {
    await assert.rejects(compileFork(LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, { adapter: value }), (error) => {
      assert.equal(error.code, "adapter-unresolved", value);
      assert.match(error.message, pattern);
      return true;
    });
  }
  await assert.rejects(
    compileFork(LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, { adapter: `cockpit/${"4".repeat(64)}.safetensors` }, {
      adapterResolver: (sha256) => ({ sha256, byteLength: 10, state: "available", engineFamily: "flux2-klein-4b" }),
    }),
    /is a flux2-klein-4b adapter; node 2201 loads ltx25-22b adapters/,
  );
  const stillQueued = await compileFork(LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, { adapter: `cockpit/${retired}.safetensors` });
  assert.equal(stillQueued.modelManifest.artifacts.at(-1).sha256, retired, "a retired adapter still compiles for a Run admitted before it retired");
});

/* ---- a tiny package in a sandbox templates directory, whose every byte the sandbox models directory holds ---- */

async function tinyPackage({ extraLora = false } = {}) {
  /* Under the test's own sandbox (tests/setup.mjs), which is removed at exit. */
  const templates = fs.mkdtempSync(path.join(path.dirname(MODELS), "adapter-compile-templates-"));
  const graph = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: "tiny-base.safetensors", weight_dtype: "default" } },
    "2201": { class_type: "LoraLoaderModelOnly", inputs: { lora_name: "cockpit/unbound.safetensors", strength_model: 1, model: ["1", 0] } },
    "3": { class_type: "CFGGuider", inputs: { cfg: 1, model: ["2201", 0] } },
    ...(extraLora ? { "2202": { class_type: "LoraLoaderModelOnly", inputs: { lora_name: "some-other.safetensors", strength_model: 1, model: ["2201", 0] } } } : {}),
  };
  const raw = `${JSON.stringify(graph, null, 2)}\n`;
  fs.writeFileSync(path.join(templates, "tiny-adapter.json"), raw);
  const base = writeSafetensors(path.join(MODELS, "diffusion_models", "tiny-base.safetensors"), [{ name: "w", dtype: "BF16", shape: [4] }], { seed: 5 });
  const baseRow = { role: "ltx-transformer", locator: "diffusion_models/tiny-base.safetensors", byteLength: base.bytes.length, sha256: base.sha256, uses: [{ nodeId: "1", classType: "UNETLoader", input: "unet_name" }] };
  const content = { version: 1, artifacts: [baseRow] };
  const entry = {
    id: "tiny-adapter",
    displayName: "tiny adapter package",
    relativePath: "tiny-adapter.json",
    expectedRawSha256: (await import("node:crypto")).createHash("sha256").update(raw).digest("hex"),
    provenanceClass: "fork",
    format: "api",
    operationalStatus: "sovereign",
    artifactRole: "execution",
    declaredSlots: [
      { id: "adapter", label: "Adapter", path: ["2201", "inputs", "lora_name"], valueKind: "text", description: "the adapter" },
      { id: "adapterStrength", label: "Strength", path: ["2201", "inputs", "strength_model"], valueKind: "number", description: "its strength" },
    ],
    declaredArtifacts: [],
    modelManifest: { ...content, manifestSha256: stableJsonSha256(content) },
    adapterSlots: [{ role: "subject-adapter", nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name", locatorSlotId: "adapter", strengthSlotId: "adapterStrength", engineFamily: "ltx25-22b" }],
    sourceProvenance: { label: "test", verification: "local-only", upstreamUrl: null, upstreamRevision: null },
    publicationTarget: null,
  };
  return { templates, entry, raw };
}

test("the source check skips the declared adapter node only: an undeclared LoRA node is still refused", async () => {
  const sha = "5".repeat(64);
  registered(sha);
  const { templates, entry } = await tinyPackage({ extraLora: true });
  const { scanWorkflowCatalog } = await import("@/lib/comfy/workflow-catalog");
  const scanned = await scanWorkflowCatalog({ templatesRoot: templates, manifest: [entry] });
  assert.ok(scanned.issues.some((issue) => issue.code === "model-manifest-invalid"), "the catalog names the undeclared loader");
  assert.equal(scanned.artifacts.find((artifact) => artifact.id === entry.id).operationalStatus, "quarantined");
  await assert.rejects(
    compileWorkflowPackage({
      artifactId: entry.id,
      expectedRevisionId: `${entry.id}@sha256:${entry.expectedRawSha256}`,
      bindings: [{ slotId: "adapter", value: `cockpit/${sha}.safetensors` }, { slotId: "adapterStrength", value: 1 }],
    }, { templatesRoot: templates, manifest: [entry] }),
    /model dependency manifest|do not exactly match/,
  );
});

test("the worker's byte check runs on the composed manifest: one changed byte in the adapter's copy fails it", async () => {
  const { templates, entry } = await tinyPackage();
  const lora = writeSafetensors(path.join(path.dirname(MODELS), "adapter-bytes.safetensors"), [
    { name: "diffusion_model.x.lora_A.weight", dtype: "BF16", shape: [1, 4] },
    { name: "diffusion_model.x.lora_B.weight", dtype: "BF16", shape: [4, 1] },
  ], { seed: 21 });
  registered(lora.sha256, { byteLength: lora.bytes.length });
  const copy = path.join(MODELS, "loras", "cockpit", `${lora.sha256}.safetensors`);
  fs.mkdirSync(path.dirname(copy), { recursive: true });
  fs.writeFileSync(copy, lora.bytes);
  const compiled = await compileWorkflowPackage({
    artifactId: entry.id,
    expectedRevisionId: `${entry.id}@sha256:${entry.expectedRawSha256}`,
    bindings: [{ slotId: "adapter", value: `cockpit/${lora.sha256}.safetensors` }, { slotId: "adapterStrength", value: 1 }],
  }, { templatesRoot: templates, manifest: [entry] });
  const verified = await assertWorkflowModelDependenciesCurrent(compiled.modelManifest, { modelsDir: MODELS });
  assert.deepEqual(verified.artifacts.map((row) => row.locator), ["diffusion_models/tiny-base.safetensors", `loras/cockpit/${lora.sha256}.safetensors`]);
  const changed = Buffer.from(lora.bytes);
  changed[changed.length - 1] ^= 0xff;
  fs.writeFileSync(copy, changed);
  await assert.rejects(assertWorkflowModelDependenciesCurrent(compiled.modelManifest, { modelsDir: MODELS }), /SHA-256 drifted for loras\/cockpit/);
});

test("the catalog refuses an adapter declaration whose slots do not sit on its loader", async () => {
  const { templates, entry } = await tinyPackage();
  const bad = {
    ...entry,
    adapterSlots: [{ ...entry.adapterSlots[0], strengthSlotId: "adapter" }],
  };
  const { scanWorkflowCatalog } = await import("@/lib/comfy/workflow-catalog");
  const scanned = await scanWorkflowCatalog({ templatesRoot: templates, manifest: [bad] });
  assert.ok(scanned.issues.some((issue) => /adapter strength slot adapter must be a number Declared Slot/.test(issue.message)), JSON.stringify(scanned.issues));
  const onPinned = { ...entry, adapterSlots: [{ ...entry.adapterSlots[0], nodeId: "1" }] };
  const scannedPinned = await scanWorkflowCatalog({ templatesRoot: templates, manifest: [onPinned] });
  assert.ok(scannedPinned.issues.some((issue) => /node 1 already loads a pinned model|must be a text Declared Slot/.test(issue.message)), JSON.stringify(scannedPinned.issues));
});
