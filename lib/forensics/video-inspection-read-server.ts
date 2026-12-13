import "server-only";
import { forensicHash } from "./canonical";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { getEvidence, getExperimentSpec, getAttempt, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { VIDEO_INSPECTION_LIMITS, parseVideoInspectionParameters, parseVideoInspectionReport, type VideoInspectionReport } from "./video-inspection-types";
import type { VideoInspectionView } from "./video-inspection-view-types";
import { refusalText } from "@/lib/server/refusal-text";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "video-inspection-report-integrity"); };
const same = (a: unknown, b: unknown) => forensicHash(a) === forensicHash(b);
function validPolicy(value: unknown): boolean { try { return same(parseVideoInspectionParameters(value), value); } catch { return false; } }

/** Exact normalized command recipe. A seek, shifted selection, alternate raw
 * sequence or display-clock promotion cannot be hidden behind the same pins. */
export function videoInspectionCommandArguments(report: VideoInspectionReport): string[][] {
  const { streamIndex, startOrdinal, frameCount } = report.policy, { width, height, nativePixelFormat } = report.nativeLayout;
  const preview = report.previews[0], count = String(frameCount);
  const probe = ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-max_pixels", "4194304", "-protocol_whitelist", "file,pipe"];
  return [
    [...probe, "-show_format", "-show_streams", "-of", "json", "{source}"],
    [...probe, "-select_streams", String(streamIndex), "-read_intervals", "%+#16384", "-show_frames", "-show_entries", "frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type", "-of", "json", "{source}"],
    ["-nostdin", "-hide_banner", "-y", "-v", "info", "-max_alloc", "67108864", "-max_pixels", "4194304", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-copyts", "-noautorotate", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-map", `0:${streamIndex}`, "-an", "-sn", "-dn", "-vf", `trim=end_frame=${startOrdinal + frameCount},showinfo,select=between(n\\,${startOrdinal}\\,${startOrdinal + frameCount - 1})`, "-frames:v", count, "-fps_mode", "passthrough", "-c:v", "rawvideo", "-threads:v", "1", "-pix_fmt", `+${nativePixelFormat}`, "-f", "image2", "-start_number", "0", "{outputs}/frame-%03d.raw"],
    ["-nostdin", "-hide_banner", "-y", "-v", "error", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-f", "image2", "-c:v", "rawvideo", "-pixel_format", nativePixelFormat, "-video_size", `${width}x${height}`, "-framerate", "1", "-start_number", "0", "-start_number_range", "1", "-pattern_type", "sequence", "-i", "{outputs}/frame-%03d.raw", "-an", "-sn", "-dn", "-vf", `scale=${preview.width}:${preview.height}:flags=bilinear,setsar=1,format=rgb24`, "-frames:v", count, "-fps_mode", "passthrough", "-c:v", "png", "-threads:v", "1", "-pix_fmt", "rgb24", "-f", "image2", "-start_number", "0", "{outputs}/preview-%03d.png"],
    ["-I", "-B", "-S", "{tool-script}", "{source:0}", "{source:1}", "{source:2}", "{source:3}", "{source}", ...Array.from({ length: frameCount * 2 - 1 }, (_, i) => `{source:${i + 4}}`)],
  ];
}

/** A report cannot substitute another acquired source or a derived display. */
export function assertVideoInspectionReportBinding(spec: ExperimentSpec, report: VideoInspectionReport): void {
  if (spec.analyzer.id !== "video-inspection" || spec.analyzer.version !== "1" || spec.resources.gpu !== false
      || !validPolicy(spec.parameters) || spec.inputs.length !== 1) invalid("Video inspection inspection requires its exact CPU policy and one acquired source.");
  const input = spec.inputs[0];
  if (input.ordinal !== 0 || input.role !== "source" || input.artifact.role !== "encoded-original" || input.artifact.storage !== "originals"
      || report.input.evidenceId !== input.evidenceId || report.input.sha256 !== input.artifact.sha256 || report.input.byteLength !== input.artifact.byteLength)
    invalid("Recorded video inspection observations differ from the frozen acquired evidence bytes.");
  if (!same(report.policy, spec.parameters)) invalid("Video inspection window differs from its frozen stream and ordinal policy.");
}

/** Join displayed method/decoder pins to the actual settled CPU command records. */
function assertExecution(spec: ExperimentSpec, report: VideoInspectionReport, value: unknown): void {
  const execution = value as Record<string, unknown> | null;
  if (!execution || execution.isolation !== "landlock-seccomp-cgroup/v1" || execution.network !== "denied" || execution.error !== null
      || !same(execution.resources, spec.resources) || !Array.isArray(execution.commands) || execution.commands.length !== 5)
    return invalid("Inspection report lacks its settled source-bound CPU command records.");
  const commands = execution.commands as Record<string, unknown>[];
  const tools = ["ffprobe", "ffprobe", "ffmpeg", "ffmpeg", "video_inspection"];
  const recipes = videoInspectionCommandArguments(report);
  for (const [i, command] of commands.entries()) if (!command || command.tool !== tools[i] || command.returnCode !== 0 || !same(command.arguments, recipes[i])) invalid("Inspection execution command recipe/order/outcome differs.");
  if (commands[0].executableSha256 !== report.decoder.ffprobeSha256 || commands[1].executableSha256 !== report.decoder.ffprobeSha256
      || commands[2].executableSha256 !== report.decoder.ffmpegSha256 || commands[4].scriptSha256 !== report.methodSourceSha256
      || commands[0].stdout !== report.retained.header.basename || commands[1].stdout !== report.retained.frameProbe.basename
      || commands[2].stderr !== report.retained.decoderLog.basename || commands[3].executableSha256 !== report.decoder.ffmpegSha256) invalid("Inspection method, decoder or retained observations differ from actual execution pins.");
}

function reportArtifact(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): ArtifactRef {
  const matches = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === "report.json");
  if (matches.length !== 1) return invalid("Video inspection inspection must bind exactly one adopted report.json.");
  const derivation = matches[0];
  if (derivation.caseId !== spec.caseId || derivation.experimentId !== spec.id || derivation.evidenceId !== spec.inputs[0]?.evidenceId
      || !same(derivation.analyzer, spec.analyzer) || derivation.parametersSha256 !== spec.parametersSha256
      || !same(derivation.parents, spec.inputs.map(i => i.artifact)) || derivation.output.role !== "analysis-report"
      || !outputs.some(output => same(output, derivation.output))) invalid("Video inspection report adoption differs from the frozen receipt ancestry.");
  return derivation.output;
}

/** Validate every source-bound retained raw/probe artifact, and byte equality.
 * No original decoder or timestamp fallback runs in the application. */
async function validateRetainedObservations(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], report: VideoInspectionReport): Promise<void> {
  async function bytes(name: string, role: ArtifactRef["role"], expected?: { sha256: string; byteLength: number }, parents: readonly ArtifactRef[] = spec.inputs.map(i => i.artifact)): Promise<Buffer> {
    const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId && d.outputName === name);
    if (ds.length !== 1) return invalid("Video inspection output has no unique adopted artifact.");
    const d = ds[0], artifact = d.output;
    if (d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer)
      || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, parents)
      || artifact.role !== role || artifact.storage !== "derived" || expected && (artifact.sha256 !== expected.sha256 || artifact.byteLength !== expected.byteLength)
      || !outputs.some(o => same(o, artifact))) return invalid("Video inspection output differs from its frozen source and receipt ancestry.");
    return Buffer.from(await readArtifactBytes(artifact, role === "native-decoded" ? VIDEO_INSPECTION_LIMITS.maxNativeBytes : VIDEO_INSPECTION_LIMITS.maxProbeBytes));
  }
  const native = new Map<string, Buffer>();
  for (const f of report.frames) {
    const raw = await bytes(f.basename, "native-decoded", { sha256: f.outputSha256, byteLength: f.rawByteLength });
    const previous = native.get(f.outputSha256);
    if (previous && !previous.equals(raw)) invalid("Matching native SHA-256 identities have unequal full bytes.");
    if (!previous) native.set(f.outputSha256, raw);
  }
  for (const p of report.previews) {
    const frame = report.frames[p.selectedIndex];
    const parent = listCaseDerivations(spec.caseId).find(d => d.attemptId === attemptId && d.outputName === frame.basename)?.output;
    if (!parent) return invalid("Preview lacks its exact adopted native-frame parent.");
    const raw = await bytes(p.basename, "display-proxy", p, [parent]);
    if (raw.length < 45 || !raw.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || !raw.subarray(8, 16).equals(Buffer.from([0,0,0,13,73,72,68,82])) || raw.readUInt32BE(16) !== p.width || raw.readUInt32BE(20) !== p.height || !raw.subarray(24, 29).equals(Buffer.from([8,2,0,0,0])) || !raw.subarray(-12).equals(Buffer.from([0,0,0,0,73,69,78,68,174,66,96,130]))) invalid("Preview PNG differs from its explicit RGB display dimensions/conversion.");
  }
  for (const a of Object.values(report.retained)) await bytes(a.basename, "analysis-report", a);
  const rawInput = await bytes("inspection-input.json", "analysis-report");
  let input: Record<string, unknown>;
  try { input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(rawInput)); }
  catch { return invalid("Retained inspection input is not valid JSON."); }
  const keys = ["schema", "input", "policy", "sourceEncoding", "decoder", "nativeLayout", "retained", "coverage", "frames", "selection", "previews"];
  if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).sort().join("\0") !== keys.sort().join("\0") || input.schema !== "forensic-video-inspection-input/v1") invalid("Retained inspection input schema differs.");
  for (const key of ["input", "policy", "sourceEncoding", "decoder", "nativeLayout", "retained", "coverage", "selection", "previews"] as const) if (!same(input[key], report[key])) invalid("Report substituted a retained source/decode/timing observation.");
  const frames = report.frames.map(({ presentationTime: _t, sourceRelativeTime: _relative, timestampStatus: _s, timestampReason: _r, ...frame }) => frame);
  if (!same(input.frames, frames)) invalid("Report frame observations differ from retained decoder input.");
}

async function readReport(artifact: ArtifactRef): Promise<VideoInspectionReport> {
  const bytes = await readArtifactBytes(artifact, VIDEO_INSPECTION_LIMITS.maxReportBytes);
  try { return parseVideoInspectionReport(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch (error) {
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return invalid(refusalText(error, "Recorded video inspection report is invalid.", "Reading a recorded video inspection report failed"));
  }
}

/** Called by the existing worker after adoption and before sealing a result. */
export async function validateVideoInspectionOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], execution: unknown): Promise<void> {
  const report = await readReport(reportArtifact(spec, attemptId, outputs)); assertVideoInspectionReportBinding(spec, report);
  assertExecution(spec, report, execution);
  await validateRetainedObservations(spec, attemptId, outputs, report);
}

/** Read only the exact source/report/specification already sealed in this case.
 * No original media decoder, analyzer execution or new evidence is created. */
export async function readVideoInspection(receiptId: string, caseId: string): Promise<VideoInspectionView> {
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "video-inspection") throw new ForensicError("Video inspection inspection receipt not found in this case.", 404, "video-inspection");
  const receipt = parseForensicReceipt(stored), storedSpec = getExperimentSpec(receipt.experimentId);
  if (!storedSpec) return invalid("Video inspection receipt has no frozen specification.");
  const specification = parseExperimentSpec(storedSpec), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer)
      || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact))
      || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)
      || specification.inputs.length !== 1 || specification.analyzer.version !== "1" || specification.resources.gpu !== false || !validPolicy(specification.parameters))
    return invalid("Video inspection receipt, attempt and specification identities disagree.");
  const evidence = getEvidence(specification.inputs[0].evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Video inspection source evidence is missing or differs from its frozen bytes.");
  if (receipt.completion === "failed") return { schema: "forensic-video-inspection-view/v1", evidence, specification, receipt, report: null, reportArtifact: null, previews: [] };
  const artifact = reportArtifact(specification, receipt.attemptId, receipt.outputs), report = await readReport(artifact);
  assertVideoInspectionReportBinding(specification, report);
  assertExecution(specification, report, receipt.execution.service);
  await validateRetainedObservations(specification, receipt.attemptId, receipt.outputs, report);
  return { schema: "forensic-video-inspection-view/v1", evidence, specification, receipt, report,
    reportArtifact: { ...artifact, url: `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}` },
    previews: report.previews.map(p => {
      const display = listCaseDerivations(caseId).find(d => d.attemptId === receipt.attemptId && d.outputName === p.basename)!.output;
      return { ...p, artifact: display, url: `/api/forensics/artifacts/${display.id}?caseId=${caseId}&display=png` };
    }) };
}
