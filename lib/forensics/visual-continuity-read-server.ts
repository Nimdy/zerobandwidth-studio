import "server-only";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { getAttempt, getExperimentSpec, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { assertVisualContinuityInputBinding, revalidateVisualContinuityInputs } from "./visual-continuity-inputs";
import { VISUAL_CONTINUITY_LIMITS, parseVisualContinuityReport, sameContinuityValue as same, type VisualContinuityParameters, type VisualContinuityReport } from "./visual-continuity-types";
import type { VisualContinuityView } from "./visual-continuity-view-types";
import type { VideoInspectionView } from "./video-inspection-view-types";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "visual-continuity-report-integrity"); };

/** Same content-addressed file can legitimately occur at several source
 * ordinals. Match the existing Runner's exact last-path normalization. */
export function visualContinuityCommandArguments(parameters: VisualContinuityParameters): string[] {
  const parent = parameters.parent, last = new Map(parent.nativeArtifacts.map((a, i) => [a.sha256, `{source:${i + 1}}`]));
  return ["-I", "-B", "-S", "{tool-script}", "{source:0}", "{source}", ...parent.nativeArtifacts.map(a => a.sha256 === parent.reportArtifact.sha256 ? "{source}" : last.get(a.sha256)!)];
}

export function assertVisualContinuityReportBinding(spec: ExperimentSpec, report: VisualContinuityReport, parent: VideoInspectionView): void {
  const parameters = assertVisualContinuityInputBinding(spec), p = parameters.parent;
  const expected = { caseId: spec.caseId, receiptId: p.receiptId, receiptSha256: p.receiptSha256, specId: p.specId, specSha256: p.specSha256,
    evidenceId: p.evidenceId, sourceArtifact: parent.evidence.original, reportArtifact: p.reportArtifact };
  if (!same(report.parent, expected) || !parent.report || !same(report.inspection, parent.report)
      || parent.receipt.id !== p.receiptId || parent.receipt.receiptSha256 !== p.receiptSha256
      || parent.specification.specSha256 !== p.specSha256) return invalid("Continuity report substituted the parent receipt, original specification, source or retained observations.");
}

function execution(spec: ExperimentSpec, report: VisualContinuityReport, parent: VideoInspectionView, value: unknown): void {
  const e = value as ForensicJsonObject | null, parameters = assertVisualContinuityInputBinding(spec);
  if (!e || e.isolation !== "landlock-seccomp-cgroup/v1" || e.network !== "denied" || e.error !== null || !same(e.resources, spec.resources)
      || !Array.isArray(e.commands) || e.commands.length !== 1) return invalid("Continuity must have exactly one settled CPU measurement command, with no decoder.");
  const command = e.commands[0] as ForensicJsonObject;
  const parentCommands = (parent.receipt.execution.service as ForensicJsonObject).commands as ForensicJsonObject[];
  const pythonSha = parentCommands[4].executableSha256;
  if (command.tool !== "visual_continuity" || command.returnCode !== 0 || command.scriptSha256 !== report.methodSourceSha256
      || typeof pythonSha !== "string" || !/^[a-f0-9]{64}$/.test(pythonSha) || command.executableSha256 !== pythonSha
      || command.stdout !== "command-01.stdout" || command.stderr !== "command-01.stderr"
      || command.versionOutput !== "visual-continuity/v1; owned stdlib-only adjacent native-component measurements"
      || !same(command.arguments, visualContinuityCommandArguments(parameters))) return invalid("Continuity method, Python executable or scoped no-decode command differs from the frozen execution.");
}

async function retained(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], name: string): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === name);
  if (ds.length !== 1) return invalid("Continuity output has no unique adopted artifact.");
  const d = ds[0], artifact = d.output;
  if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId
      || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, spec.inputs.map(i => i.artifact))
      || artifact.role !== "analysis-report" || artifact.storage !== "derived" || !outputs.some(o => same(o, artifact))) return invalid("Continuity output differs from its exact frozen parent closure.");
  return { artifact, bytes: Buffer.from(await readArtifactBytes(artifact, VISUAL_CONTINUITY_LIMITS.maxReportBytes)) };
}

function json(bytes: Buffer): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { return invalid("Retained continuity artifact is not valid JSON."); }
}

async function validate(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, parent: VideoInspectionView): Promise<{ report: VisualContinuityReport; artifact: ArtifactRef }> {
  if (outputs.length !== 4 || new Set(outputs.map(o => o.id)).size !== outputs.length) return invalid("Continuity output closure must contain its config, command logs and report only.");
  const recorded = await retained(spec, attemptId, outputs, "report.json"), report = parseVisualContinuityReport(json(recorded.bytes));
  assertVisualContinuityReportBinding(spec, report, parent); execution(spec, report, parent, actualExecution);
  const input = await retained(spec, attemptId, outputs, "continuity-input.json");
  if (!same(json(input.bytes), { schema: "forensic-visual-continuity-input/v1", parameters: spec.parameters })) return invalid("Retained child input differs from the exact admitted parent materials.");
  const stdout = await retained(spec, attemptId, outputs, "command-01.stdout");
  if (!same(json(stdout.bytes), report)) return invalid("Adopted report differs from the actual native measurement stdout.");
  await retained(spec, attemptId, outputs, "command-01.stderr");
  return { report, artifact: recorded.artifact };
}

/** Existing worker calls this before sealing. Old F7.2 readers and contracts
 * remain unchanged; the new report must join their actual retained evidence. */
export async function validateVisualContinuityOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown): Promise<void> {
  const parent = await revalidateVisualContinuityInputs(spec);
  await validate(spec, attemptId, outputs, actualExecution, parent);
}

export async function readVisualContinuity(receiptId: string, caseId: string): Promise<VisualContinuityView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "visual-continuity") throw new ForensicError("Visual continuity receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), savedSpec = getExperimentSpec(receipt.experimentId);
  if (!savedSpec) return invalid("Continuity receipt lacks its frozen experiment.");
  const specification = parseExperimentSpec(savedSpec), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer)
      || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact))
      || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)) return invalid("Continuity receipt, attempt or frozen parent specification differs.");
  const parent = await revalidateVisualContinuityInputs(specification), base = { evidence: parent.evidence, specification, receipt, parent };
  if (receipt.completion === "failed") return { schema: "forensic-visual-continuity-view/v1", ...base, report: null, reportArtifact: null };
  if (receipt.completion !== "complete") return invalid("Partial continuity output is not a complete measured interval.");
  const { report, artifact } = await validate(specification, receipt.attemptId, receipt.outputs, receipt.execution.service, parent);
  return { schema: "forensic-visual-continuity-view/v1", ...base, report, reportArtifact: { ...artifact, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` } };
}
