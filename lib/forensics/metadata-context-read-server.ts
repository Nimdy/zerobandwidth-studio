import "server-only";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type Finding, type ForensicReceipt } from "./contracts";
import { getAttempt, getEvidence, getForensicCase, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { ForensicClassifiedRefusal, workerFailureNoticeOf } from "./failure-reasons";
import { parseAudioRetainedJson } from "./audio-read-server";
import { refusalText } from "@/lib/server/refusal-text";
import { CONTAINER_CONTEXT_LIMITATIONS, METADATA_CONTEXT_CPU, METADATA_CONTEXT_EXIFTOOL, METADATA_CONTEXT_EXIFTOOL_ARGUMENTS, METADATA_CONTEXT_FFPROBE, METADATA_CONTEXT_LIMITATIONS, METADATA_CONTEXT_MAX_JSON, METADATA_CONTEXT_SOURCE_INVOCATION, expectedMetadataContextFindings, metadataContextContainerArguments, metadataContextSame as same, reconstructContainerContextReport, reconstructMetadataContextReport, type MetadataContextProjection } from "./metadata-context-types";
const invalid = (message: string): never => { throw new ForensicError(message, 409, "metadata-context-integrity"); };
function object(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Metadata execution is not a record."); return value as Record<string, unknown>; }
function original(spec: ExperimentSpec) {
 if (spec.schema !== "forensic-experiment/v1" || !["metadata", "container"].includes(spec.analyzer.id) || spec.analyzer.version !== "2" || !same(spec.resources, METADATA_CONTEXT_CPU) || spec.inputs.length !== 1) return invalid("Metadata context requires its exact revision2 CPU/source profile.");
 const i = spec.inputs[0]; if (i.ordinal !== 0 || i.role !== "source" || i.artifact.storage !== "originals" || i.artifact.role !== "encoded-original" || i.artifact.byteLength < 0 || i.artifact.byteLength > 1073741824) return invalid("Metadata context input is not its single bounded acquired original.");
 const evidence = getEvidence(i.evidenceId); if (!getForensicCase(spec.caseId) || !evidence || evidence.caseId !== spec.caseId || !same(evidence.original, i.artifact)) return invalid("Metadata context case/source differs from the frozen experiment.");
 const params = object(spec.parameters);
 if (spec.analyzer.id === "metadata" ? Object.keys(params).length !== 0 : !same(Object.keys(params), ["maxPackets"]) || !Number.isSafeInteger(params.maxPackets) || (params.maxPackets as number) < 1 || (params.maxPackets as number) > 1024) return invalid("Metadata context requested parameters differ from the registered policy.");
 return { evidenceId: i.evidenceId, sha256: i.artifact.sha256, byteLength: i.artifact.byteLength };
}
/** Complete v2 adoption gate. Raw parser output is the witness for both report
 * projections AND public receipt findings; a clean report alone grants nothing. */
export async function validateMetadataContextOutputs(specification: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings: readonly Finding[], limitations: readonly string[]): Promise<void> {
 try {
  const spec = parseExperimentSpec(specification), source = original(spec), metadata = spec.analyzer.id === "metadata", count = metadata ? 1 : 2;
  const expected = ["report.json", ...Array.from({ length: count }, (_, i) => [`command-0${i + 1}.stdout`, `command-0${i + 1}.stderr`]).flat()].sort();
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  if (outputs.length !== expected.length || ds.length !== expected.length || new Set(outputs.map(a => a.id)).size !== expected.length || !same(ds.map(d => d.outputName).sort(), expected) || new Set(ds.map(d => d.output.id)).size !== expected.length) return invalid("Metadata context output closure is incomplete or ambiguous.");
  const named = new Map<string, ArtifactRef>();
  for (const d of ds) { const a = d.output; if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== source.evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, [spec.inputs[0].artifact]) || a.storage !== "derived" || a.role !== "analysis-report" || a.byteLength > METADATA_CONTEXT_MAX_JSON || !outputs.some(value => same(value, a))) return invalid("Metadata context derivation substituted case, source, analyzer, attempt or artifact role."); named.set(d.outputName, a); }
  if (outputs.reduce((total, a) => total + a.byteLength, 0) > spec.resources.scratchBytes) return invalid("Metadata context output allocation exceeds the fixed scratch profile.");
  const execution = object(actualExecution), commands = execution.commands;
  if (execution.isolation !== "landlock-seccomp-cgroup/v1" || execution.network !== "denied" || execution.error !== null || !same(execution.resources, METADATA_CONTEXT_CPU) || !Array.isArray(commands) || commands.length !== count) return invalid("Metadata context lacks exact settled CPU execution.");
  const args = metadata ? [METADATA_CONTEXT_EXIFTOOL_ARGUMENTS] : metadataContextContainerArguments(spec.parameters.maxPackets as number), pin = metadata ? METADATA_CONTEXT_EXIFTOOL : METADATA_CONTEXT_FFPROBE;
  for (const [i, value] of commands.entries()) { const command = object(value); if (command.tool !== (metadata ? "exiftool" : "ffprobe") || command.returnCode !== 0 || command.stdout !== `command-0${i + 1}.stdout` || command.stderr !== `command-0${i + 1}.stderr` || command.fileByteCap !== METADATA_CONTEXT_MAX_JSON || !same(command.arguments, args[i]) || !same(command.sourceInvocation, METADATA_CONTEXT_SOURCE_INVOCATION) || command.executableSha256 !== pin.executableSha256 || typeof command.versionOutput !== "string" || command.versionOutput.split("\n")[0] !== pin.versionFirstLine || metadata && command.scriptSha256 !== METADATA_CONTEXT_EXIFTOOL.scriptSha256) return invalid("Metadata context parser pin, exact recipe or trusted source-relative invocation differs."); }
  const read = async (name: string) => readArtifactBytes(named.get(name)!, METADATA_CONTEXT_MAX_JSON), json = async (name: string) => parseAudioRetainedJson(await read(name), METADATA_CONTEXT_MAX_JSON);
  // Classified: a failed worker receipt may state this reason (its registry sentence, never the stderr itself).
  for (let i = 1; i <= count; i++) if ((await read(`command-0${i}.stderr`)).length) throw new ForensicClassifiedRefusal("metadata-parser-diagnostic", 409, "metadata-context-integrity");
  const projection: MetadataContextProjection = metadata ? reconstructMetadataContextReport(await json("command-01.stdout"), source) : reconstructContainerContextReport(await json("command-01.stdout"), await json("command-02.stdout"), source, spec.parameters.maxPackets as number);
  if (!same(await json("report.json"), projection)) return invalid("Recorded metadata/container projection differs from retained parser observations.");
  if (!same(findings, expectedMetadataContextFindings(projection)) || !same(limitations, metadata ? METADATA_CONTEXT_LIMITATIONS : CONTAINER_CONTEXT_LIMITATIONS)) return invalid("Public receipt findings or limitations differ from the raw-bound metadata context projection.");
 } catch (error) { if (error instanceof ForensicError) throw error;
  /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
  return invalid(refusalText(error, "Invalid retained metadata context.", "Reading retained metadata context failed")); }
}
/** Historical v1 remains on its original generic reader/export contract. */
export async function validateMetadataContextReceipt(stored: ForensicReceipt, saved: ExperimentSpec): Promise<void> {
 if (!["metadata", "container"].includes(stored.analyzer.id) || stored.analyzer.version === "1") return;
 try {
  const receipt = parseForensicReceipt(stored), spec = parseExperimentSpec(saved), attempt = getAttempt(receipt.attemptId); original(spec);
  if (receipt.caseId !== spec.caseId || receipt.experimentId !== spec.id || receipt.specSha256 !== spec.specSha256 || !same(receipt.analyzer, spec.analyzer) || receipt.environmentSha256 !== spec.analyzer.environmentSha256 || !same(receipt.inputs, spec.inputs.map(i => i.artifact)) || !attempt || attempt.caseId !== spec.caseId || attempt.experimentId !== spec.id || ["queued", "running"].includes(attempt.status)) return invalid("Metadata context receipt, frozen source and terminal attempt differ.");
  // A failed receipt publishes no observation. Its only permitted finding is the worker's exact execution-status notice (the offline verifier applies the same rule).
  if (receipt.completion !== "complete") { if (receipt.findings.length && !workerFailureNoticeOf(receipt)) return invalid("Failed metadata context cannot supply public observations."); return; }
  if (attempt.status !== "succeeded") return invalid("Complete metadata context lacks a successful terminal attempt.");
  await validateMetadataContextOutputs(spec, receipt.attemptId, receipt.outputs, receipt.execution.service, receipt.findings, receipt.limitations);
 } catch (error) { if (error instanceof ForensicError) throw error;
  /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
  return invalid(refusalText(error, "Invalid metadata context receipt.", "Reading a metadata context receipt failed")); }
}
