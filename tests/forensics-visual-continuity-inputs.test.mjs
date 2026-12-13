import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson, forensicHash, forensicByteHash } from "@/lib/forensics/canonical";
import { forensicAnalyzerResources } from "@/lib/forensics/analyzer-registry";
import { getForensicReceipt, getExperimentSpec } from "@/lib/forensics/store";
import { readArtifactBytes } from "@/lib/forensics/storage";
import { assertVisualContinuityInputBinding, continuityParentInputs, parseVisualContinuityResolvedParameters,
  revalidateVisualContinuityInputs, resolveVisualContinuityInputs } from "@/lib/forensics/visual-continuity-inputs";
import { adoptedContinuityParent } from "./fixtures/visual-continuity-adopted.mjs";

const policy = { version: "visual-continuity/v1" };
function specification(parent, resolved, change = () => {}) {
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: parent.caseRecord.id,
    inputs: structuredClone(resolved.inputs), analyzer: { id: "visual-continuity", version: "1", implementationSha256: "8".repeat(64), environmentSha256: "9".repeat(64) },
    parameters: structuredClone(resolved.parameters), parametersSha256: forensicHash(resolved.parameters),
    resources: forensicAnalyzerResources("visual-continuity"), createdAt: new Date().toISOString() };
  change(material);
  material.parametersSha256 = forensicHash(material.parameters);
  return { ...material, specSha256: forensicHash(material) };
}
function resealReceipt(parent, mutate) {
  const material = JSON.parse(parent.receiptMaterialJson);
  mutate(material);
  parent.receiptMaterialJson = canonicalForensicJson(material);
  parent.receiptSha256 = forensicByteHash(parent.receiptMaterialJson);
}

test("F7.3 resolves one actual adopted/sealed F7.2 parent, preserving the whole exact output closure and original spec", async () => {
  const parent = await adoptedContinuityParent();
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy);
  const parsed = parseVisualContinuityResolvedParameters(resolved.parameters);
  assert.equal(parsed.parent.receiptSha256, parent.receipt.receiptSha256);
  assert.equal(parsed.parent.specSha256, parent.specification.specSha256);
  const { receiptSha256, ...receiptMaterial } = parent.receipt;
  const { specSha256, ...specMaterial } = parent.specification;
  assert.equal(parsed.parent.receiptMaterialJson, canonicalForensicJson(receiptMaterial));
  assert.equal(parsed.parent.specMaterialJson, canonicalForensicJson(specMaterial));
  assert.deepEqual(parsed.parent.nativeArtifacts, parent.nativeArtifacts);
  assert.deepEqual(parsed.parent.displayArtifacts, parent.displayArtifacts);
  assert.deepEqual(resolved.inputs, continuityParentInputs(parsed));
  assert.deepEqual(resolved.inputs.map(i => i.role), ["inspection-report", "inspection-native-frame", "inspection-native-frame",
    "inspection-display-frame", "inspection-display-frame", ...parsed.parent.supportArtifacts.map(() => "inspection-support")]);
  assert.deepEqual(resolved.inputs.map(i => i.ordinal), resolved.inputs.map((_, i) => i));
  assert.ok(resolved.inputs.every(i => i.evidenceId === parent.evidence.id && i.artifact.storage === "derived"));
  assert.equal(resolved.inputs.some(i => i.artifact.id === parent.evidence.original.id), false);
  assert.deepEqual(new Set(resolved.inputs.map(i => i.artifact.id)), new Set(parent.receipt.outputs.map(a => a.id)));
  const spec = specification(parent, resolved);
  assert.deepEqual(assertVisualContinuityInputBinding(spec), parsed);
  const view = await revalidateVisualContinuityInputs(spec);
  assert.equal(view.receipt.receiptSha256, parent.receipt.receiptSha256);
});

test("F7.3 rejects zero/multiple/cross-case receipts, non-complete parents and caller-supplied descriptor policy", async () => {
  const parent = await adoptedContinuityParent();
  for (const ids of [[], [parent.receipt.id, parent.receipt.id]])
    await assert.rejects(resolveVisualContinuityInputs(parent.caseRecord.id, ids, policy));
  await assert.rejects(resolveVisualContinuityInputs(randomUUID(), [parent.receipt.id], policy), /not found/);
  await assert.rejects(resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], { ...policy, parent: {} }));
  for (const completion of ["partial", "failed"]) {
    const incomplete = await adoptedContinuityParent({ completion });
    await assert.rejects(resolveVisualContinuityInputs(incomplete.caseRecord.id, [incomplete.receipt.id], policy), /complete/);
  }
});

test("F7.3 reaches the unchanged F7.2 command and preview gates instead of trusting receipt completion", async () => {
  const parent = await adoptedContinuityParent({ executionChange: execution => { execution.commands[2].arguments.push("-ss", "12"); } });
  await assert.rejects(resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy), /recipe/);
  assert.equal(getForensicReceipt(parent.receipt.id).receiptSha256, parent.receipt.receiptSha256);
});

test("F7.3 frozen grants refuse original access, reordered/wrong-role/wrong-frame inputs and cross-case specs after valid rehashing", async () => {
  const parent = await adoptedContinuityParent();
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy);
  for (const change of [
    m => { m.inputs[0].artifact = parent.evidence.original; },
    m => { [m.inputs[1].artifact, m.inputs[2].artifact] = [m.inputs[2].artifact, m.inputs[1].artifact]; },
    m => { m.inputs[1].role = "native-frame"; },
    m => { m.inputs[1].artifact = { ...m.inputs[1].artifact, id: randomUUID() }; },
    m => { m.caseId = randomUUID(); },
    m => { m.inputs.pop(); },
  ]) assert.throws(() => assertVisualContinuityInputBinding(specification(parent, resolved, change)));
});

test("F7.3 parent parsing refuses material tampering, unknown fields, omitted/reused outputs and any original grant", async () => {
  const parent = await adoptedContinuityParent();
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy);
  for (const change of [
    p => { p.parent.receiptMaterialJson += " "; },
    p => { p.parent.specMaterialJson = p.parent.specMaterialJson.replace("video-inspection", "video-timing"); },
    p => { p.parent.evidenceId = randomUUID(); },
    p => { p.parent.receiptId = randomUUID(); },
    p => { p.parent.supportArtifacts.pop(); },
    p => { p.parent.nativeArtifacts[1] = p.parent.nativeArtifacts[0]; },
    p => { p.parent.nativeArtifacts[0] = parent.evidence.original; },
    p => { p.parent.parent = {}; },
    p => { p.policy.threshold = 1; },
  ]) {
    const changed = structuredClone(resolved.parameters); change(changed);
    assert.throws(() => parseVisualContinuityResolvedParameters(changed));
  }
});

test("F7.3 revalidation rejects a coherent caller reconstruction that differs from the stored sealed parent", async () => {
  const parent = await adoptedContinuityParent();
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy);
  const forged = structuredClone(resolved);
  resealReceipt(forged.parameters.parent, material => { material.execution.reconstructed = "caller supplied"; });
  const forgedSpec = specification(parent, forged);
  assertVisualContinuityInputBinding(forgedSpec);
  await assert.rejects(revalidateVisualContinuityInputs(forgedSpec), /stored parent/);
  assert.equal(getForensicReceipt(parent.receipt.id).receiptSha256, parent.receipt.receiptSha256);
});

test("F7.3 output and material bounds refuse expansion and retain original support order", async () => {
  const parent = await adoptedContinuityParent();
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy);
  const reordered = structuredClone(resolved.parameters);
  reordered.parent.supportArtifacts.reverse();
  assert.throws(() => parseVisualContinuityResolvedParameters(reordered), /order/);
  const oversized = structuredClone(resolved.parameters), p = oversized.parent;
  while (1 + p.nativeArtifacts.length + p.displayArtifacts.length + p.supportArtifacts.length <= 64)
    p.supportArtifacts.push({ id: randomUUID(), sha256: "a".repeat(64), objectKey: "a".repeat(64), byteLength: 1, storage: "derived", role: "analysis-report" });
  resealReceipt(p, material => { material.outputs = [p.reportArtifact, ...p.nativeArtifacts, ...p.displayArtifacts, ...p.supportArtifacts]; });
  assert.throws(() => parseVisualContinuityResolvedParameters(oversized), /every exact parent output|bound/);
  const tooLarge = structuredClone(resolved.parameters);
  tooLarge.parent.receiptMaterialJson = "x".repeat(131073);
  assert.throws(() => parseVisualContinuityResolvedParameters(tooLarge), /bound/);
});

test("F7.3 resolves/revalidates without changing original bytes, sealed parent records or F7.2 specification", async () => {
  const parent = await adoptedContinuityParent();
  const beforeReceipt = canonicalForensicJson(getForensicReceipt(parent.receipt.id));
  const beforeSpec = canonicalForensicJson(getExperimentSpec(parent.specification.id));
  const original = await readArtifactBytes(parent.evidence.original, 1000);
  const resolved = await resolveVisualContinuityInputs(parent.caseRecord.id, [parent.receipt.id], policy);
  await revalidateVisualContinuityInputs(specification(parent, resolved));
  assert.equal(canonicalForensicJson(getForensicReceipt(parent.receipt.id)), beforeReceipt);
  assert.equal(canonicalForensicJson(getExperimentSpec(parent.specification.id)), beforeSpec);
  assert.deepEqual(await readArtifactBytes(parent.evidence.original, 1000), original);
});
