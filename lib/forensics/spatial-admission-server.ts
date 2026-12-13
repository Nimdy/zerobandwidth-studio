import "server-only";
import { ForensicError, forensicId, forensicSha, forensicRecord } from "./contracts";
import { canonicalForensicJson } from "./canonical";
import { getForensicReceipt, readExperimentSpec, listCaseAudit } from "./store";
import { verifyArtifact } from "./storage";
import { callForensicService } from "./service-client";
import { parseForensicResultManifest } from "./execution-server";

const defaults = { receipt: getForensicReceipt, spec: readExperimentSpec, audit: listCaseAudit, verify: verifyArtifact, service: callForensicService };
/** Explicit HTTP activation, with no launch, retry or historical receipt write.
 * The service additionally checks its private deployment compatibility closure,
 * exact historical result bytes, native dependencies and current host identity.
 */
export async function admitSpatialExecution(input: {
  receiptId: string; resultManifestSha256: string;
  reconciliationEventId: string; reconciliationSha256: string;
}, overrides: Partial<typeof defaults> = {}) {
  const deps = { ...defaults, ...overrides };
  forensicId(input.receiptId); forensicId(input.reconciliationEventId);
  forensicSha(input.resultManifestSha256); forensicSha(input.reconciliationSha256);
  const receipt = deps.receipt(input.receiptId), spec = receipt && deps.spec(receipt.experimentId);
  if (!receipt || !spec || receipt.analyzer.id !== "spatial-runtime-probe" || receipt.completion !== "failed" || receipt.execution.outcome !== "failed" || receipt.specSha256 !== spec.specSha256) throw new ForensicError("Select the sealed historical runtime receipt with appended reconciliation.", 409, "scene-admission");
  const notes = deps.audit(receipt.caseId), note = notes.find(n => n.id === input.reconciliationEventId);
  if (!note || note.kind !== "human-note" || note.actor !== "local-analyst" || note.subjectId !== receipt.caseId || note.details.supersedes !== null || typeof note.details.note !== "string" || !note.details.note.includes(receipt.id) || !note.details.note.includes(receipt.receiptSha256) || !note.details.note.includes(input.reconciliationSha256) || notes.some(n => n.kind === "supersession" && n.details.supersedes === note.id)) throw new ForensicError("The exact retained reconciliation does not bind this historical receipt.", 409, "scene-admission");
  const launch = forensicRecord(receipt.execution.launch, ["attemptId", "leaseToken", "specSha256", "requestedAt"], "Historical launch");
  forensicId(launch.leaseToken);
  if (launch.attemptId !== receipt.id || launch.specSha256 !== spec.specSha256) throw new ForensicError("Historical launch identity differs.", 409);
  const observed = forensicRecord(await deps.service({ version: 1, action: "status", attemptId: receipt.id, leaseToken: launch.leaseToken }), ["attemptId", "leaseToken", "specSha256", "status", "manifest"], "Historical runtime status");
  if (observed.attemptId !== receipt.id || observed.leaseToken !== launch.leaseToken || observed.specSha256 !== spec.specSha256 || observed.status !== "succeeded") throw new ForensicError("The historical service has no matching successful runtime.", 409);
  const manifest = parseForensicResultManifest(observed.manifest, spec, receipt.id);
  if (manifest.completion !== "complete" || manifest.execution.probePurpose !== "gsplat-bootstrap/v1") throw new ForensicError("The service evidence is not the reconciled gsplat runtime.", 409);
  if (receipt.outputs.length !== manifest.outputs.length) throw new ForensicError("Historical runtime artifacts are incomplete.", 409);
  for (const row of manifest.outputs) {
    const artifact = receipt.outputs.find(a => a.sha256 === row.sha256 && a.byteLength === row.byteLength);
    if (!artifact) throw new ForensicError("A retained runtime artifact differs.", 409);
    await deps.verify(artifact);
  }
  const reply = forensicRecord(await deps.service({ version: 1, action: "qualify", attemptId: receipt.id, leaseToken: launch.leaseToken, receiptSha256: receipt.receiptSha256, resultManifestSha256: input.resultManifestSha256 }), ["qualified", "sceneExecutionAdmitted", "admission"], "Scene execution admission");
  const admission = forensicRecord(reply.admission, ["schema", "purpose", "actions", "scientificQualification", "compatibilitySha256", "implementationSha256", "environmentSha256", "profile", "host", "basis", "reconciliationSha256"], "Scene admission record");
  const basis = { attemptId: receipt.id, receiptSha256: receipt.receiptSha256, resultManifestSha256: input.resultManifestSha256, reconciliationEventId: input.reconciliationEventId };
  if (reply.qualified !== false || reply.sceneExecutionAdmitted !== true || admission.schema !== "forensic-scene-execution-admission/v1" || admission.purpose !== "spatial-workload/v1" || admission.scientificQualification !== false || canonicalForensicJson(admission.actions) !== canonicalForensicJson(["gaussian-train", "spatial-render"]) || canonicalForensicJson(admission.basis) !== canonicalForensicJson(basis) || admission.reconciliationSha256 !== input.reconciliationSha256) throw new ForensicError("Source-bound execution admission acknowledgement differs.", 502);
  for (const key of ["compatibilitySha256", "implementationSha256", "environmentSha256"]) forensicSha(admission[key]);
  // An activation cannot rewrite or relabel the evidence it cites.
  if (deps.receipt(receipt.id)?.receiptSha256 !== receipt.receiptSha256) throw new ForensicError("Historical receipt changed during admission.", 409);
  return reply;
}
