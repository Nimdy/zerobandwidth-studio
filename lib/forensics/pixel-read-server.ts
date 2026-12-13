import "server-only";
import { createHash } from "node:crypto";
import { forensicHash } from "./canonical";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { getEvidence, getExperimentSpec, getAttempt, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { PIXEL_DOMAIN_LIMITS, parsePixelDomainParameters, parsePixelDomainReport, type PixelDomainReport } from "./pixel-types";
import type { PixelInspectionView } from "./pixel-view-types";
import { refusalText } from "@/lib/server/refusal-text";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "pixel-report-integrity"); };
const same = (a: unknown, b: unknown) => forensicHash(a) === forensicHash(b);
function validPolicy(value: unknown): boolean { try { return same(parsePixelDomainParameters(value), value); } catch { return false; } }

/** A report cannot substitute another acquired source or a derived display. */
export function assertPixelReportBinding(spec: ExperimentSpec, report: PixelDomainReport): void {
  if (spec.analyzer.id !== "pixel-domain" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || !validPolicy(spec.parameters) || spec.inputs.length !== 1) invalid("Pixel inspection requires its exact CPU policy and one acquired source.");
  const input = spec.inputs[0];
  if (input.ordinal !== 0 || input.role !== "source" || input.artifact.role !== "encoded-original" || input.artifact.storage !== "originals"
      || report.input.evidenceId !== input.evidenceId || report.input.sha256 !== input.artifact.sha256 || report.input.byteLength !== input.artifact.byteLength)
    invalid("Recorded Pixel observations differ from the frozen acquired evidence bytes.");
  if (report.nativeFrame.sourceEvidenceId !== input.evidenceId || report.nativeFrame.streamIndex !== spec.parameters.streamIndex || report.nativeFrame.decodedOrdinal !== (spec.parameters.frameOrdinals as number[])[0]) invalid("Native frame differs from the frozen stream and ordinal.");
}

function reportArtifact(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): ArtifactRef {
  const matches = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === "report.json");
  if (matches.length !== 1) return invalid("Pixel inspection must bind exactly one adopted report.json.");
  const derivation = matches[0];
  if (derivation.caseId !== spec.caseId || derivation.experimentId !== spec.id || derivation.evidenceId !== spec.inputs[0]?.evidenceId
      || !same(derivation.analyzer, spec.analyzer) || derivation.parametersSha256 !== spec.parametersSha256
      || !same(derivation.parents, spec.inputs.map(i => i.artifact)) || derivation.output.role !== "analysis-report"
      || !outputs.some(output => same(output, derivation.output))) invalid("Pixel report adoption differs from the frozen receipt ancestry.");
  return derivation.output;
}

/** Validate the retained decoder bytes and exact component extraction. This does
 * not decode original media or run a new scientific measurement in Cockpit. */
async function validateNativePlane(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], report: PixelDomainReport): Promise<void> {
  const f = report.nativeFrame;
  const derivations = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === f.basename);
  if (derivations.length !== 1) return invalid("Pixel report has no unique retained native raw output.");
  const d = derivations[0], artifact = d.output;
  if (d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer)
      || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, spec.inputs.map(i => i.artifact))
      || artifact.role !== "native-decoded" || artifact.storage !== "derived" || artifact.sha256 !== f.outputSha256 || artifact.byteLength !== f.rawByteLength
      || !outputs.some(o => same(o, artifact))) return invalid("Pixel native output differs from its adopted source, layout or receipt ancestry.");
  const raw = await readArtifactBytes(artifact, PIXEL_DOMAIN_LIMITS.maxNativeBytes);
  if (report.analysisPlane) {
    const p = report.analysisPlane, stride = f.nativePixelFormat === "rgb24" ? 3 : f.nativePixelFormat === "rgba" ? 4 : 1;
    const component = new Uint8Array(p.sampleCount);
    for (let i = 0; i < component.length; i++) component[i] = raw[i * stride];
    if (createHash("sha256").update(component).digest("hex") !== p.sha256) invalid("Analysis component identity differs from retained native bytes.");
  }
}

async function readReport(artifact: ArtifactRef): Promise<PixelDomainReport> {
  const bytes = await readArtifactBytes(artifact, PIXEL_DOMAIN_LIMITS.maxReportBytes);
  try { return parsePixelDomainReport(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch (error) {
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return invalid(refusalText(error, "Recorded Pixel report is invalid.", "Reading a recorded pixel report failed"));
  }
}

/** Called by the existing worker after adoption and before sealing a result. */
export async function validatePixelOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  const report = await readReport(reportArtifact(spec, attemptId, outputs)); assertPixelReportBinding(spec, report);
  await validateNativePlane(spec, attemptId, outputs, report);
}

/** Read only the exact source/report/specification already sealed in this case.
 * No original image decoder, analyzer execution or new evidence is created. */
export async function readPixelInspection(receiptId: string, caseId: string): Promise<PixelInspectionView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "pixel-domain") throw new ForensicError("Pixel inspection receipt not found in this case.", 404, "pixel-inspection");
  const receipt = parseForensicReceipt(stored), storedSpec = getExperimentSpec(receipt.experimentId);
  if (!storedSpec) return invalid("Pixel receipt has no frozen specification.");
  const specification = parseExperimentSpec(storedSpec), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer)
      || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact))
      || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)
      || specification.inputs.length !== 1 || specification.analyzer.version !== "1" || specification.resources.gpu !== false || !validPolicy(specification.parameters))
    return invalid("Pixel receipt, attempt and specification identities disagree.");
  const evidence = getEvidence(specification.inputs[0].evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Pixel source evidence is missing or differs from its frozen bytes.");
  if (receipt.completion === "failed") return { schema: "forensic-pixel-inspection-view/v1", evidence, specification, receipt, report: null, reportArtifact: null };
  const artifact = reportArtifact(specification, receipt.attemptId, receipt.outputs), report = await readReport(artifact);
  assertPixelReportBinding(specification, report);
  await validateNativePlane(specification, receipt.attemptId, receipt.outputs, report);
  return { schema: "forensic-pixel-inspection-view/v1", evidence, specification, receipt, report,
    reportArtifact: { ...artifact, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` } };
}
