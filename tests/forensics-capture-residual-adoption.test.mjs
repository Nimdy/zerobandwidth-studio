import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import * as store from "@/lib/forensics/store";
import { createAttemptScratch } from "@/lib/forensics/storage";
import { forensicHash } from "@/lib/forensics/canonical";
import { assertCaptureResidualInputBinding } from "@/lib/forensics/capture-residual-inputs";
import { sealedCaptureResidual } from "./fixtures/capture-residual-sealed.mjs";

function displayInput(f, index = 1) {
  const source = f.resolved.parameters.sources[index];
  return { caseId: f.spec.caseId, evidenceId: source.evidenceId, experimentId: f.spec.id, attemptId: f.attempt.id, analyzer: f.spec.analyzer, parametersSha256: f.spec.parametersSha256, parents: [source.nativeArtifact], role: "display-proxy" };
}
test("F8.1 only its two fixed PNG leaves can derive directly from the matching source's retained raw", async () => {
  const f = await sealedCaptureResidual(), ds = store.listCaseDerivations(f.spec.caseId);
  for (const index of [0, 1]) assert.equal(store.isCaptureResidualDisplayParent(displayInput(f, index), `preview-00${index}.png`, f.spec, ds), true);
  const input = displayInput(f);
  for (const mutate of [
    i => { i.evidenceId = f.resolved.parameters.sources[0].evidenceId; },
    i => { i.caseId = randomUUID(); },
    i => { i.experimentId = randomUUID(); },
    i => { i.parents = [f.resolved.parameters.sources[0].nativeArtifact]; },
    i => { i.parents = f.spec.inputs.map(x => x.artifact); },
    i => { i.parents[0] = f.evidence[1].original; },
    i => { i.parametersSha256 = "f".repeat(64); },
    i => { i.role = "analysis-report"; },
    i => { i.analyzer = { ...i.analyzer, id: "pixel-domain" }; },
  ]) { const changed = structuredClone(input); mutate(changed); assert.equal(store.isCaptureResidualDisplayParent(changed, "preview-001.png", f.spec, ds), false); }
  for (const name of ["preview-000.png", "preview-002.png", "arbitrary.png", "../preview-001.png", "preview-001.raw"]) assert.equal(store.isCaptureResidualDisplayParent(input, name, f.spec, ds), false);
  for (const mutate of [s => { s.analyzer.id = "pixel-domain"; }, s => { s.parameters.policy.inputKind = "PHYSICAL_REFERENCE"; }, s => { s.inputs = s.inputs.filter(i => i.evidenceId !== input.evidenceId); }]) {
    const changed = structuredClone(f.spec); mutate(changed);
    assert.equal(store.isCaptureResidualDisplayParent(input, "preview-001.png", changed, ds), false);
  }
  const reordered = structuredClone(f.spec); reordered.inputs.reverse(); reordered.inputs.forEach((i, ordinal) => { i.ordinal = ordinal; }); const { specSha256: _old, ...material } = reordered; reordered.specSha256 = forensicHash(material);
  assert.throws(() => assertCaptureResidualInputBinding(reordered), /ordered parent grants/);
  const foreign = ds.map(d => d.output.id === input.parents[0].id ? { ...d, evidenceId: f.evidence[0].id } : d);
  assert.equal(store.isCaptureResidualDisplayParent(input, "preview-001.png", f.spec, foreign), false);
});
test("F8.1 actual adoption refuses cross-source/raw substitutions and preserves successful direct-parent records", async () => {
  const f = await sealedCaptureResidual({ seal: false }), original = store.listCaseDerivations(f.spec.caseId).filter(d => d.attemptId === f.attempt.id);
  assert.equal(original.find(d => d.outputName === "preview-001.png").evidenceId, f.evidence[1].id);
  assert.deepEqual(original.find(d => d.outputName === "preview-001.png").parents, [f.resolved.parameters.sources[1].nativeArtifact]);
  for (const change of [i => { i.evidenceId = f.evidence[0].id; }, i => { i.parents = [f.resolved.parameters.sources[0].nativeArtifact]; }, i => { i.parents = [f.evidence[1].original]; }, i => { i.parents.reverse(); i.parents.push(f.resolved.parameters.sources[0].nativeArtifact); }]) {
    const input = displayInput(f); change(input); await assert.rejects(store.adoptDerivedArtifact(input, "preview-001.png"), /Derived parents/);
  }
  await assert.rejects(store.adoptDerivedArtifact(displayInput(f), "arbitrary.png"), /Derived parents/);
  assert.deepEqual(store.listCaseDerivations(f.spec.caseId).filter(d => d.attemptId === f.attempt.id), original);
});
test("F8.1 display exception does not grant generic derived artifact ancestry to another analyzer", async () => {
  const f = await sealedCaptureResidual(), now = new Date().toISOString();
  const material = { schema: "forensic-experiment/v1", id: randomUUID(), caseId: f.spec.caseId, inputs: f.spec.inputs,
    analyzer: { ...f.spec.analyzer, id: "pixel-domain" }, parameters: { version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] },
    parametersSha256: forensicHash({ version: "pixel-domain/v1", streamIndex: 0, frameOrdinals: [0] }), resources: f.spec.resources, createdAt: now };
  const spec = store.createExperimentSpec({ ...material, specSha256: forensicHash(material) }), attempt = store.createExperimentAttempt({ schema: "forensic-attempt/v1", id: randomUUID(), caseId: spec.caseId, experimentId: spec.id, jobId: randomUUID(), status: "queued", createdAt: now, updatedAt: now, details: {} }); store.transitionAttempt(attempt.id, "queued", "running");
  const scratch = await createAttemptScratch(attempt.id); await writeFile(path.join(scratch.outputs, "preview-001.png"), Buffer.from("not adopted"));
  await assert.rejects(store.adoptDerivedArtifact({ caseId: spec.caseId, evidenceId: f.evidence[1].id, experimentId: spec.id, attemptId: attempt.id, analyzer: spec.analyzer, parametersSha256: spec.parametersSha256, parents: [f.resolved.parameters.sources[1].nativeArtifact], role: "display-proxy" }, "preview-001.png"), /Derived parents/);
  assert.equal(store.listCaseDerivations(spec.caseId).some(d => d.attemptId === attempt.id), false);
});
