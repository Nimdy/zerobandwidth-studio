/** Pure row joins shared by SQL insertion guards and read projections. No authority is granted here. */
import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, parseDerivation, parseExperimentAttempt, parseExperimentSpec, parseForensicReceipt } from "./contracts";
import { parseOracleReconciliationAuthority, parseOracleStageAuthorityBinding, oracleReconciliationLogicalStageKey } from "./oracle-reconciliation-contracts";

const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);
function requireJoin(ok: unknown, message: string): asserts ok { if (!ok) throw new ForensicError(`Oracle storage join: ${message}`, 409, "oracle-storage-join"); }
function jobJoin(value: unknown, ids: { jobId: string; attemptId: string; specId: string; specSha256: string }, inserting = false): void {
  requireJoin(value && typeof value === "object" && !Array.isArray(value), "job missing");
  const j = value as Record<string, unknown>, p = typeof j.payload_json === "string" ? JSON.parse(j.payload_json) : null;
  requireJoin(j.id === ids.jobId && j.kind === "forensic-analysis" && j.resource_type === "forensic-attempt" && j.resource_id === ids.attemptId
    && p?.experimentId === ids.specId && p?.attemptId === ids.attemptId && p?.specSha256 === ids.specSha256, "job identity differs");
  if (inserting) requireJoin(j.status === "queued", "child job is not queued");
}

export function validateOracleReconciliationSubjectJoin(authorityInput: unknown, receiptInput: unknown, specInput: unknown, attemptInput: unknown, derivationsInput: unknown, jobInput: unknown): void {
  const a = parseOracleReconciliationAuthority(authorityInput), s = a.subject;
  const r = parseForensicReceipt(receiptInput), spec = parseExperimentSpec(specInput), at = parseExperimentAttempt(attemptInput);
  requireJoin(r.id === s.originalReceiptId && r.receiptSha256 === s.receiptSha256 && r.attemptId === s.originalAttemptId && r.experimentId === s.trainingSpecId
    && r.completion === "failed" && r.sealedAt === a.originalOutcome.sealedAt && r.caseId === s.caseId, "original FAILED receipt differs");
  requireJoin(at.id === s.originalAttemptId && at.status === "failed" && at.caseId === s.caseId && at.experimentId === s.trainingSpecId && at.jobId === s.originalJobId, "original failed attempt differs");
  requireJoin(spec.id === s.trainingSpecId && spec.specSha256 === s.specSha256 && spec.caseId === s.caseId && r.specSha256 === spec.specSha256
    && same(r.analyzer, spec.analyzer) && spec.analyzer.id === "gaussian-train" && spec.analyzer.implementationSha256 === s.implementationSha256
    && spec.analyzer.environmentSha256 === s.environmentSha256 && r.environmentSha256 === s.environmentSha256
    && same(r.inputs, spec.inputs.map(i => i.artifact)), "original scientific specification differs");
  requireJoin(same(spec.parameters.oracleInit, { experimentId: s.scientificExperimentId, freezeSha256: s.freeze.sha256, stage: "train", arm: "oracle", repeatIndex: 0 }), "original oracle binding differs");
  jobJoin(jobInput, { jobId: s.originalJobId, attemptId: at.id, specId: spec.id, specSha256: spec.specSha256 });
  requireJoin(Array.isArray(derivationsInput), "derivation set missing");
  const derivations = derivationsInput.map(parseDerivation);
  requireJoin(derivations.length === 46 && r.outputs.length === 46, "complete 46-object set required");
  for (const row of a.outputs.inventory) {
    const matches = derivations.filter(d => d.id === row.derivationId);
    requireJoin(matches.length === 1, "derivation absent or duplicate");
    const d = matches[0];
    requireJoin(forensicHash(d) === row.derivationSha256 && d.outputName === row.basename && same(d.output, row.artifact)
      && d.caseId === s.caseId && d.experimentId === spec.id && d.attemptId === at.id && d.evidenceId === row.evidenceId
      && spec.inputs.some(i => i.evidenceId === d.evidenceId) && d.parametersSha256 === spec.parametersSha256 && same(d.analyzer, spec.analyzer)
      && same(d.parents, r.inputs) && forensicHash(d.parents) === row.parentsSha256
      && r.outputs.filter(o => same(o, row.artifact)).length === 1, "adopted object ownership or identity differs");
  }
}

export function validateOracleStageStorageJoin(bindingInput: unknown, authorityInput: unknown, specInput: unknown, attemptInput: unknown, jobInput: unknown, parentReceiptInput: unknown | null, inserting = false): void {
  const b = parseOracleStageAuthorityBinding(bindingInput), a = parseOracleReconciliationAuthority(authorityInput);
  const spec = parseExperimentSpec(specInput), at = parseExperimentAttempt(attemptInput);
  requireJoin(b.caseId === a.subject.caseId && same(b.campaignOrderPrerequisite, { id: a.id, sha256: a.authoritySha256 })
    && same(b.controlPlaneInterpretationRef, { id: a.interpretation.controlPlaneSupplement.id, sha256: a.interpretation.controlPlaneSupplement.supplementSha256 }), "child authority or supplement differs");
  requireJoin(spec.id === b.child.specId && spec.specSha256 === b.child.specSha256 && spec.caseId === b.caseId && at.id === b.child.attemptId
    && at.experimentId === spec.id && at.caseId === b.caseId && at.jobId === b.child.jobId && b.resolvedInputsSha256 === forensicHash(spec.inputs), "child frozen input/specification differs");
  if (inserting) requireJoin(at.status === "queued", "child attempt is not queued");
  jobJoin(jobInput, b.child, inserting);
  const expected = { experimentId: b.scientificExperimentId, freezeSha256: b.freezeSha256, stage: b.stage.stage, arm: b.stage.arm, repeatIndex: b.stage.repeatIndex, ...(b.stage.checkpoint === null ? {} : { checkpoint: b.stage.checkpoint }) };
  const analyzers = { train: "gaussian-train", render: "spatial-render", evaluate: "spatial-evaluate", consistency: "scene-consistency" };
  requireJoin(same(spec.parameters.oracleInit, expected) && spec.analyzer.id === analyzers[b.stage.stage], "child stage binding differs");
  if (b.stage.stage === "render") requireJoin((spec.parameters.policy as Record<string, unknown>)?.mode === b.stage.mode, "render mode differs");
  if (b.stage.stage === "evaluate") requireJoin(Array.isArray(spec.parameters.targets) && spec.parameters.targets.length === (b.stage.mode === "held-out" ? 4 : 1), "evaluation mode differs");
  const p = b.directArtifactParent;
  if (p.kind === "reconciled-oracle-training") {
    requireJoin(same(p.authority, b.campaignOrderPrerequisite) && p.originalReceipt.id === a.subject.originalReceiptId && p.originalReceipt.sha256 === a.subject.receiptSha256
      && p.spec.id === a.subject.trainingSpecId && p.spec.sha256 === a.subject.specSha256 && p.attemptId === a.subject.originalAttemptId
      && same(p.state, a.verifiedComputation.checkpointArtifacts.state) && same(p.tensors, a.verifiedComputation.checkpointArtifacts.gaussians)
      && same(spec.inputs.map(i => i.artifact), [p.state, p.tensors]), "reconciled parent state/lineage differs");
    requireJoin(parentReceiptInput === null, "reconciled parent cannot be a completed receipt");
  } else if (p.kind === "completed-receipt") {
    const r = parseForensicReceipt(parentReceiptInput);
    requireJoin(r.completion === "complete" && r.caseId === b.caseId && r.id === p.receipt.id && r.receiptSha256 === p.receipt.sha256
      && r.experimentId === p.spec.id && r.specSha256 === p.spec.sha256 && r.attemptId === p.attemptId, "complete child-parent receipt differs");
    requireJoin(spec.inputs.some(i => r.outputs.some(o => same(o, i.artifact))), "completed parent supplies no input");
  } else requireJoin(parentReceiptInput === null, "O1 has no O0 artifact parent");
}

/** A conflict-equivalence key, not an admission or new authority. */
export function oracleStoredSpecLogicalStageKey(input: unknown): string | null {
  const spec = parseExperimentSpec(input), b = spec.parameters.oracleInit as Record<string, unknown> | undefined;
  if (!b || b.arm !== "oracle" || typeof b.experimentId !== "string") return null;
  const stage = String(b.stage), mode = stage === "render" ? (spec.parameters.policy as Record<string, unknown>)?.mode : stage === "evaluate" && Array.isArray(spec.parameters.targets) ? (spec.parameters.targets.length === 4 ? "held-out" : spec.parameters.targets.length === 1 ? "validation" : "unknown") : null;
  return oracleReconciliationLogicalStageKey({ scientificExperimentId: b.experimentId, stage: { stage, arm: "oracle", repeatIndex: b.repeatIndex as number, checkpoint: stage === "train" ? null : b.checkpoint as number, mode: mode as string | null } });
}
