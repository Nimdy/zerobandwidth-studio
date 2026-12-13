import "server-only";
import { forensicHash } from "./canonical";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { getEvidence, getExperimentSpec, getAttempt, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { VIDEO_TIMING_LIMITS, parseVideoTimingParameters, parseVideoTimingReport, type VideoTimingReport } from "./video-timing-types";
import type { VideoTimingInspectionView } from "./video-timing-view-types";
import { refusalText } from "@/lib/server/refusal-text";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "video-timing-report-integrity"); };
const same = (a: unknown, b: unknown) => forensicHash(a) === forensicHash(b);
function validPolicy(value: unknown): boolean { try { return same(parseVideoTimingParameters(value), value); } catch { return false; } }

/** A report cannot substitute another acquired source or a derived display. */
export function assertVideoTimingReportBinding(spec: ExperimentSpec, report: VideoTimingReport): void {
  if (spec.analyzer.id !== "video-timing" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || !validPolicy(spec.parameters) || spec.inputs.length !== 1) invalid("Video timing inspection requires its exact CPU policy and one acquired source.");
  const input = spec.inputs[0];
  if (input.ordinal !== 0 || input.role !== "source" || input.artifact.role !== "encoded-original" || input.artifact.storage !== "originals"
      || report.input.evidenceId !== input.evidenceId || report.input.sha256 !== input.artifact.sha256 || report.input.byteLength !== input.artifact.byteLength)
    invalid("Recorded video timing observations differ from the frozen acquired evidence bytes.");
  if (!same(report.policy, spec.parameters)) invalid("Video timing window differs from its frozen stream and ordinal policy.");
}

/** Join displayed method/decoder pins to the actual settled CPU command records. */
function assertExecution(spec: ExperimentSpec, report: VideoTimingReport, value: unknown): void {
  const execution = value as Record<string, unknown> | null;
  if (!execution || execution.isolation !== "landlock-seccomp-cgroup/v1" || execution.network !== "denied" || execution.error !== null
      || !same(execution.resources, spec.resources) || !Array.isArray(execution.commands) || execution.commands.length !== 4)
    return invalid("Timing report lacks its settled source-bound CPU command records.");
  const commands = execution.commands as Record<string, unknown>[];
  const tools = ["ffprobe", "ffprobe", "ffmpeg", "video_timing"];
  for (const [i, command] of commands.entries()) if (!command || command.tool !== tools[i] || command.returnCode !== 0) invalid("Timing execution command order/outcome differs.");
  if (commands[0].executableSha256 !== report.decoder.ffprobeSha256 || commands[1].executableSha256 !== report.decoder.ffprobeSha256
      || commands[2].executableSha256 !== report.decoder.ffmpegSha256 || commands[3].scriptSha256 !== report.methodSourceSha256
      || commands[0].stdout !== report.retained.header.basename || commands[1].stdout !== report.retained.frameProbe.basename
      || commands[2].stderr !== report.retained.decoderLog.basename) invalid("Timing method, decoder or retained observations differ from actual execution pins.");
}

function reportArtifact(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): ArtifactRef {
  const matches = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === "report.json");
  if (matches.length !== 1) return invalid("Video timing inspection must bind exactly one adopted report.json.");
  const derivation = matches[0];
  if (derivation.caseId !== spec.caseId || derivation.experimentId !== spec.id || derivation.evidenceId !== spec.inputs[0]?.evidenceId
      || !same(derivation.analyzer, spec.analyzer) || derivation.parametersSha256 !== spec.parametersSha256
      || !same(derivation.parents, spec.inputs.map(i => i.artifact)) || derivation.output.role !== "analysis-report"
      || !outputs.some(output => same(output, derivation.output))) invalid("Video timing report adoption differs from the frozen receipt ancestry.");
  return derivation.output;
}

/** Validate every source-bound retained raw/probe artifact, and byte equality.
 * No original decoder or timestamp fallback runs in the application. */
async function validateRetainedObservations(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], report: VideoTimingReport): Promise<void> {
  async function bytes(name: string, role: ArtifactRef["role"], expected?: { sha256: string; byteLength: number }): Promise<Buffer> {
    const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === name);
    if (ds.length !== 1) return invalid("Video timing output has no unique adopted artifact.");
    const d = ds[0], artifact = d.output;
    if (d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer)
      || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, spec.inputs.map(i => i.artifact))
      || artifact.role !== role || artifact.storage !== "derived" || expected && (artifact.sha256 !== expected.sha256 || artifact.byteLength !== expected.byteLength)
      || !outputs.some(o => same(o, artifact))) return invalid("Video timing output differs from its frozen source and receipt ancestry.");
    return Buffer.from(await readArtifactBytes(artifact, role === "native-decoded" ? VIDEO_TIMING_LIMITS.maxNativeBytes : VIDEO_TIMING_LIMITS.maxProbeBytes));
  }
  const native = new Map<string, Buffer>();
  for (const f of report.frames) {
    const raw = await bytes(f.basename, "native-decoded", { sha256: f.outputSha256, byteLength: f.rawByteLength });
    const previous = native.get(f.outputSha256);
    if (previous && !previous.equals(raw)) invalid("Matching native SHA-256 identities have unequal full bytes.");
    if (!previous) native.set(f.outputSha256, raw);
  }
  for (const a of Object.values(report.retained)) await bytes(a.basename, "analysis-report", a);
  const rawInput = await bytes("timing-input.json", "analysis-report");
  let input: Record<string, unknown>;
  try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawInput)); }
  catch { return invalid("Retained timing input is not valid JSON."); }
  const keys = ["schema", "input", "policy", "sourceEncoding", "decoder", "nativeLayout", "retained", "coverage", "frames"];
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).sort().join("\0") !== keys.sort().join("\0") || input.schema !== "forensic-video-timing-input/v1") invalid("Retained timing input schema differs.");
  for (const key of ["input", "policy", "sourceEncoding", "decoder", "nativeLayout", "retained", "coverage"] as const) if (!same(input[key], report[key])) invalid("Report substituted a retained source/decode/timing observation.");
  const frames = report.frames.map(({ presentationTime: _t, timestampStatus: _s, timestampReason: _r, ...frame }) => frame);
  if (!same(input.frames, frames)) invalid("Report frame observations differ from retained decoder input.");
}

async function readReport(artifact: ArtifactRef): Promise<VideoTimingReport> {
  const bytes = await readArtifactBytes(artifact, VIDEO_TIMING_LIMITS.maxReportBytes);
  try { return parseVideoTimingReport(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch (error) {
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return invalid(refusalText(error, "Recorded video timing report is invalid.", "Reading a recorded video timing report failed"));
  }
}

/** Called by the existing worker after adoption and before sealing a result. */
export async function validateVideoTimingOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], execution: unknown): Promise<void> {
  const report = await readReport(reportArtifact(spec, attemptId, outputs)); assertVideoTimingReportBinding(spec, report);
  assertExecution(spec, report, execution);
  await validateRetainedObservations(spec, attemptId, outputs, report);
}

/** Read only the exact source/report/specification already sealed in this case.
 * No original media decoder, analyzer execution or new evidence is created. */
export async function readVideoTimingInspection(receiptId: string, caseId: string): Promise<VideoTimingInspectionView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "video-timing") throw new ForensicError("Video timing inspection receipt not found in this case.", 404, "video-timing-inspection");
  const receipt = parseForensicReceipt(stored), storedSpec = getExperimentSpec(receipt.experimentId);
  if (!storedSpec) return invalid("Video timing receipt has no frozen specification.");
  const specification = parseExperimentSpec(storedSpec), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer)
      || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact))
      || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)
      || specification.inputs.length !== 1 || specification.analyzer.version !== "1" || specification.resources.gpu !== false || !validPolicy(specification.parameters))
    return invalid("Video timing receipt, attempt and specification identities disagree.");
  const evidence = getEvidence(specification.inputs[0].evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Video timing source evidence is missing or differs from its frozen bytes.");
  if (receipt.completion === "failed") return { schema: "forensic-video-timing-inspection-view/v1", evidence, specification, receipt, report: null, reportArtifact: null };
  const artifact = reportArtifact(specification, receipt.attemptId, receipt.outputs), report = await readReport(artifact);
  assertVideoTimingReportBinding(specification, report);
  assertExecution(specification, report, receipt.execution.service);
  await validateRetainedObservations(specification, receipt.attemptId, receipt.outputs, report);
  return { schema: "forensic-video-timing-inspection-view/v1", evidence, specification, receipt, report,
    reportArtifact: { ...artifact, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` } };
}
