import "server-only";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type ForensicJsonObject } from "./contracts";
import { getAttempt, getExperimentSpec, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { assertCaptureResidualInputBinding, revalidateCaptureResidualInputs, type CaptureResidualSourceViews } from "./capture-residual-inputs";
import { CAPTURE_RESIDUAL_LIMITS, parseCaptureResidualReport, sameCaptureResidualValue as same, type CaptureResidualParameters, type CaptureResidualReport } from "./capture-residual-types";
import type { CaptureResidualPreview, CaptureResidualView } from "./capture-residual-view-types";
import type { PixelNativeFrame } from "./pixel-types";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "capture-residual-report-integrity"); };
export function captureResidualPreviewDimensions(width: number, height: number): { width: number; height: number } {
  const side = Math.max(width, height), scale = Math.min(side, 512);
  return { width: Math.max(1, Math.floor(width * scale / side)), height: Math.max(1, Math.floor(height * scale / side)) };
}
/** Exact display conversion of one retained native raw. Never a measurement. */
export function captureResidualDisplayArguments(native: Pick<PixelNativeFrame, "nativePixelFormat" | "width" | "height">, index: number, rawPath = "{source}", outputPath?: string): string[] {
  if (index !== 0 && index !== 1) return invalid("Display source index must be zero or one.");
  const p = captureResidualPreviewDimensions(native.width, native.height);
  return ["-nostdin", "-hide_banner", "-y", "-v", "error", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-f", "rawvideo", "-pixel_format", native.nativePixelFormat, "-video_size", `${native.width}x${native.height}`, "-framerate", "1", "-i", rawPath, "-an", "-sn", "-dn", "-vf", `scale=${p.width}:${p.height}:flags=bilinear,setsar=1,format=rgb24`, "-frames:v", "1", "-fps_mode", "passthrough", "-c:v", "png", "-threads:v", "1", "-pix_fmt", "rgb24", "-f", "image2", outputPath ?? `{outputs}/preview-${String(index).padStart(3, "0")}.png`];
}
/** Mirror Runner's last-path normalization for repeated content-addressed raw
 * bytes. Its one primary JPEG report remains {source}. */
export function captureResidualCommandArguments(parameters: CaptureResidualParameters): string[] {
  const [a, b] = parameters.sources;
  const additional = [a.pixel.reportArtifact, a.nativeArtifact, b.jpeg.reportArtifact, b.pixel.reportArtifact, b.nativeArtifact];
  const last = new Map(additional.map((artifact, i) => [artifact.sha256, `{source:${i + 1}}`]));
  return ["-I", "-B", "-S", "{tool-script}", "{source:0}", "{source}", ...additional.map(artifact => artifact.sha256 === a.jpeg.reportArtifact.sha256 ? "{source}" : last.get(artifact.sha256)!)];
}
export function assertCaptureResidualReportBinding(spec: ExperimentSpec, report: CaptureResidualReport, sources: CaptureResidualSourceViews): void {
  const p = assertCaptureResidualInputBinding(spec);
  const expected = p.sources.map((source, index) => {
    const identity = (parent: typeof source.jpeg) => ({ receiptId: parent.receiptId, receiptSha256: parent.receiptSha256, specId: parent.specId, specSha256: parent.specSha256, reportArtifact: parent.reportArtifact });
    return { evidenceId: source.evidenceId, sourceArtifact: sources[index].pixel.evidence.original, jpeg: identity(source.jpeg), pixel: identity(source.pixel), jpegReport: sources[index].jpeg.report, pixelReport: sources[index].pixel.report, nativeArtifact: source.nativeArtifact };
  });
  if (!same(report.sources, expected)) return invalid("Capture residual report substituted the exact originals, retained native inputs, parent reports or sealed receipt/specification identities.");
}
function assertExecution(spec: ExperimentSpec, report: CaptureResidualReport, sources: CaptureResidualSourceViews, value: unknown): void {
  const e = value as ForensicJsonObject | null, p = assertCaptureResidualInputBinding(spec);
  if (!e || e.isolation !== "landlock-seccomp-cgroup/v1" || e.network !== "denied" || e.error !== null || !same(e.resources, spec.resources) || !Array.isArray(e.commands) || e.commands.length !== 3) return invalid("Capture residual requires one measurement and two display-only settled CPU commands.");
  const commands = e.commands as ForensicJsonObject[], command = commands[0];
  const parentPython = sources.map(s => ((s.pixel.receipt.execution.service as ForensicJsonObject).commands as ForensicJsonObject[])[2].executableSha256);
  if (parentPython[0] !== parentPython[1] || command.tool !== "capture_residual" || command.returnCode !== 0 || command.scriptSha256 !== report.methodSourceSha256 || command.executableSha256 !== parentPython[0] || command.stdout !== "command-01.stdout" || command.stderr !== "command-01.stderr" || command.versionOutput !== "capture-residual-repeatability/v1; owned stdlib-only fixed residual arithmetic" || !same(command.arguments, captureResidualCommandArguments(p))) return invalid("Capture residual method, Python executable or no-decode command differs from the frozen execution.");
  for (const [index, source] of sources.entries()) {
    const c = commands[index + 1], number = String(index + 2).padStart(2, "0"), f = source.pixel.report!.nativeFrame;
    if (c.tool !== "ffmpeg" || c.returnCode !== 0 || c.executableSha256 !== f.decoderBuild || c.stdout !== `command-${number}.stdout` || c.stderr !== `command-${number}.stderr` || !same(c.arguments, captureResidualDisplayArguments(f, index))) return invalid("Display derivative changed retained native input, pinned decoder, conversion recipe or command order.");
  }
}
function decodeJson(bytes: Buffer): unknown { try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { return invalid("Retained capture residual artifact is not valid JSON."); } }
async function validate(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, sources: CaptureResidualSourceViews): Promise<{ report: CaptureResidualReport; artifact: ArtifactRef; previews: CaptureResidualPreview[] }> {
  const p = assertCaptureResidualInputBinding(spec), ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  if (outputs.length !== 10 || new Set(outputs.map(o => o.id)).size !== outputs.length || ds.length !== outputs.length) return invalid("Capture residual output closure must contain one config, six command logs, two PNGs and the report.");
  async function retained(name: string, role: ArtifactRef["role"] = "analysis-report", sourceIndex?: number): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
    const matches = ds.filter(d => d.outputName === name); if (matches.length !== 1) return invalid("Capture residual output lacks a unique adopted derivation.");
    const d = matches[0], artifact = d.output, parents = sourceIndex === undefined ? spec.inputs.map(i => i.artifact) : [p.sources[sourceIndex].nativeArtifact], evidenceId = p.sources[sourceIndex ?? 0].evidenceId;
    if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, parents) || artifact.role !== role || artifact.storage !== "derived" || !outputs.some(o => same(o, artifact))) return invalid("Capture residual output differs from its exact source-specific frozen parent lineage.");
    return { artifact, bytes: Buffer.from(await readArtifactBytes(artifact, role === "display-proxy" ? 2097152 : CAPTURE_RESIDUAL_LIMITS.maxReportBytes)) };
  }
  const recorded = await retained("report.json"), report = parseCaptureResidualReport(decodeJson(recorded.bytes));
  assertCaptureResidualReportBinding(spec, report, sources); assertExecution(spec, report, sources, actualExecution);
  const config = await retained("capture-residual-input.json");
  if (!same(decodeJson(config.bytes), { schema: "forensic-capture-residual-input/v1", parameters: spec.parameters })) return invalid("Retained child configuration differs from the exact admitted materials.");
  const stdout = await retained("command-01.stdout"); if (!same(decodeJson(stdout.bytes), report)) return invalid("Adopted report differs from actual native measurement stdout.");
  await retained("command-01.stderr");
  for (const number of ["02", "03"]) { await retained(`command-${number}.stdout`); await retained(`command-${number}.stderr`); }
  const previews: CaptureResidualPreview[] = [];
  for (let i = 0; i < 2; i++) {
    const f = sources[i].pixel.report!.nativeFrame, dims = captureResidualPreviewDimensions(f.width, f.height), preview = await retained(`preview-${String(i).padStart(3, "0")}.png`, "display-proxy", i), b = preview.bytes;
    if (b.length < 45 || !b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || !b.subarray(8, 16).equals(Buffer.from([0, 0, 0, 13, 73, 72, 68, 82])) || b.readUInt32BE(16) !== dims.width || b.readUInt32BE(20) !== dims.height || !b.subarray(24, 29).equals(Buffer.from([8, 2, 0, 0, 0])) || !b.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]))) return invalid("Display PNG differs from its explicitly bounded RGB8 conversion geometry.");
    previews.push({ artifact: preview.artifact, url: `/api/forensics/artifacts/${preview.artifact.id}?caseId=${spec.caseId}&display=png`, sourceNativeSha256: f.outputSha256, ...dims, conversion: "ffmpeg-native-to-rgb24-png/v1", displayOnly: true });
  }
  return { report, artifact: recorded.artifact, previews };
}
export async function validateCaptureResidualOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown): Promise<void> {
  await validate(spec, attemptId, outputs, actualExecution, await revalidateCaptureResidualInputs(spec));
}
export async function readCaptureResidual(receiptId: string, caseId: string): Promise<CaptureResidualView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "capture-residual") throw new ForensicError("Capture residual receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), savedSpec = getExperimentSpec(receipt.experimentId); if (!savedSpec) return invalid("Capture residual receipt lacks its frozen experiment.");
  const specification = parseExperimentSpec(savedSpec), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact)) || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)) return invalid("Capture residual receipt, settled attempt or original frozen experiment differs.");
  const sources = await revalidateCaptureResidualInputs(specification), evidence: CaptureResidualView["evidence"] = [sources[0].pixel.evidence, sources[1].pixel.evidence];
  const base = { evidence, specification, receipt, sources };
  if (receipt.completion === "failed") return { schema: "forensic-capture-residual-view/v1", ...base, report: null, reportArtifact: null, previews: [] };
  if (receipt.completion !== "complete") return invalid("A partial capture residual receipt is not a complete measurement.");
  const { report, artifact, previews } = await validate(specification, receipt.attemptId, receipt.outputs, receipt.execution.service, sources);
  return { schema: "forensic-capture-residual-view/v1", ...base, report, reportArtifact: { ...artifact, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` }, previews };
}
