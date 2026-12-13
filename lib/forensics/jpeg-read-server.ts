import "server-only";
import { forensicHash } from "./canonical";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { getEvidence, getExperimentSpec, getAttempt, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { JPEG_STRUCTURE_LIMITS, JPEG_STRUCTURE_POLICY, parseJpegStructureReport, type JpegStructureReport } from "./jpeg-types";
import type { JpegInspectionView } from "./jpeg-view-types";
import { refusalText } from "@/lib/server/refusal-text";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "jpeg-report-integrity"); };
const same = (a: unknown, b: unknown) => forensicHash(a) === forensicHash(b);

/** A report cannot substitute another acquired source or a derived display. */
export function assertJpegReportBinding(spec: ExperimentSpec, report: JpegStructureReport): void {
  if (spec.analyzer.id !== "jpeg-structure" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || !same(spec.parameters, JPEG_STRUCTURE_POLICY) || spec.inputs.length !== 1) invalid("JPEG inspection requires its exact CPU policy and one acquired source.");
  const input = spec.inputs[0];
  if (input.ordinal !== 0 || input.role !== "source" || input.artifact.role !== "encoded-original" || input.artifact.storage !== "originals"
      || report.input.evidenceId !== input.evidenceId || report.input.sha256 !== input.artifact.sha256 || report.input.byteLength !== input.artifact.byteLength)
    invalid("Recorded JPEG observations differ from the frozen acquired evidence bytes.");
}

function reportArtifact(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): ArtifactRef {
  const matches = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === "report.json");
  if (matches.length !== 1) return invalid("JPEG inspection must bind exactly one adopted report.json.");
  const derivation = matches[0];
  if (derivation.caseId !== spec.caseId || derivation.experimentId !== spec.id || derivation.evidenceId !== spec.inputs[0]?.evidenceId
      || !same(derivation.analyzer, spec.analyzer) || derivation.parametersSha256 !== spec.parametersSha256
      || !same(derivation.parents, spec.inputs.map(i => i.artifact)) || derivation.output.role !== "analysis-report"
      || !outputs.some(output => same(output, derivation.output))) invalid("JPEG report adoption differs from the frozen receipt ancestry.");
  return derivation.output;
}

async function readReport(artifact: ArtifactRef): Promise<JpegStructureReport> {
  const bytes = await readArtifactBytes(artifact, JPEG_STRUCTURE_LIMITS.maxReportBytes);
  try { return parseJpegStructureReport(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch (error) {
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return invalid(refusalText(error, "Recorded JPEG report is invalid.", "Reading a recorded JPEG report failed"));
  }
}

/** Called by the existing worker after adoption and before sealing a result. */
export async function validateJpegOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  const report = await readReport(reportArtifact(spec, attemptId, outputs)); assertJpegReportBinding(spec, report);
}

/** Read only the exact source/report/specification already sealed in this case.
 * No original image decoder, analyzer execution or new evidence is created. */
export async function readJpegInspection(receiptId: string, caseId: string): Promise<JpegInspectionView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "jpeg-structure") throw new ForensicError("JPEG inspection receipt not found in this case.", 404, "jpeg-inspection");
  const receipt = parseForensicReceipt(stored), storedSpec = getExperimentSpec(receipt.experimentId);
  if (!storedSpec) return invalid("JPEG receipt has no frozen specification.");
  const specification = parseExperimentSpec(storedSpec), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer)
      || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact))
      || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)
      || specification.inputs.length !== 1 || specification.analyzer.version !== "1" || specification.resources.gpu !== false || !same(specification.parameters, JPEG_STRUCTURE_POLICY))
    return invalid("JPEG receipt, attempt and specification identities disagree.");
  const evidence = getEvidence(specification.inputs[0].evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("JPEG source evidence is missing or differs from its frozen bytes.");
  if (receipt.completion === "failed") return { schema: "forensic-jpeg-inspection-view/v1", evidence, specification, receipt, report: null, reportArtifact: null };
  const artifact = reportArtifact(specification, receipt.attemptId, receipt.outputs), report = await readReport(artifact);
  assertJpegReportBinding(specification, report);
  return { schema: "forensic-jpeg-inspection-view/v1", evidence, specification, receipt, report,
    reportArtifact: { ...artifact, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` } };
}
