import "server-only";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { getAttempt, getEvidence, getExperimentSpec, getForensicReceipt, listCaseDerivations } from "./store";
import { openVerifiedArtifact, readArtifactBytes } from "./storage";
import { assertNavigationIndexes, navigationRational, navigationSame as same, parseVideoNavigationIndex, parseVideoNavigationParameters, parseVideoNavigationReport, VIDEO_NAVIGATION_LIMITS as L, VIDEO_NAVIGATION_ORDINAL_BASIS, type VideoNavigationIndex, type VideoNavigationReport } from "./video-navigation-types";
import type { VideoNavigationView } from "./video-navigation-view-types";
function invalid(s: string): never { throw new ForensicError(s, 409, "video-navigation-integrity"); }
const DECODER = { ffmpegSha256: "dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88", ffprobeSha256: "94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c" };
const ENTRIES = "format=format_name:stream=index,codec_type,codec_name,pix_fmt,width,height,time_base,r_frame_rate,avg_frame_rate,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,pix_fmt,width,height,pict_type";
/** Preserve FFprobe integer literals beyond JS precision before parsing. Strings
 * are matched first and never changed; no exponent/fraction becomes a tick. */
export function parseNavigationJSON(raw: Buffer): unknown {
  if (raw.length > L.maxProbeBytes) invalid("Navigation JSON exceeds its fixed bound.");
  try { const s = new TextDecoder("utf-8", { fatal: true }).decode(raw).replace(/"(?:\\.|[^"\\])*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/g, token => { if (token[0] === '"' || /[.eE]/.test(token)) return token; const value = BigInt(token); return value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER) ? JSON.stringify(token) : token; }); return JSON.parse(s); }
  catch { return invalid("Navigation observation is not bounded exact JSON."); }
}
function obj(v: unknown): Record<string, unknown> { if (!v || typeof v !== "object" || Array.isArray(v)) invalid("Expected an observation object."); return v as Record<string, unknown>; }
function tick(v: unknown, required = false): string | null { if (v === null || v === undefined || v === "N/A" || v === "NOPTS" || v === "-9223372036854775808") { if (required) invalid("Primary PTS is unavailable; no fallback."); return null; } if (typeof v === "number" && Number.isSafeInteger(v)) v = String(v); if (typeof v !== "string" || !/^(?:0|-?[1-9][0-9]{0,18})$/.test(v) || BigInt(v) <= -(BigInt(1) << BigInt(63)) || BigInt(v) >= BigInt(1) << BigInt(63)) invalid("Invalid retained clock tick."); return v as string; }
function declaration(v: unknown): string | null { if (v === null || v === undefined || v === "") return null; if (typeof v === "number" && Number.isSafeInteger(v)) return String(v); if (typeof v !== "string" || v.length > 4096 || /[\x00-\x1f]/.test(v)) invalid("Invalid retained declaration."); return v as string; }
/** Independently reconstruct the exact retained enumeration from actual parser
 * bytes. No decoder, clock repair or original-media parser runs in Next. */
export function navigationIndexFromProbe(raw: Buffer, role: "source" | "display", streamIndex: number): VideoNavigationIndex {
  const p = obj(parseNavigationJSON(raw)); if (!Array.isArray(p.streams) || p.streams.length !== 1 || !Array.isArray(p.frames) || p.frames.length < 1 || p.frames.length > L.maxFrames) invalid("Incomplete or excessive selected-stream traversal.");
  const s = obj(p.streams[0]); if (s.index !== streamIndex || s.codec_type !== "video") invalid("Retained probe substituted its selected stream.");
  const width = s.width, height = s.height, format = s.pix_fmt;
  const formats = ["gray", "gray16le", "gray16be", "rgb24", "rgba", "rgb48le", "rgb48be", "rgba64le", "rgba64be", "yuv420p", "yuvj420p", "yuv420p10le", "yuv422p", "yuvj422p", "yuv422p10le", "yuv444p", "yuvj444p", "yuv444p10le"];
  if (!formats.includes(String(format)) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)) invalid("Unsupported retained fixed layout.");
  const match = typeof s.time_base === "string" && /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(s.time_base); if (!match) return invalid("Missing positive source time base."); const tb = navigationRational(BigInt(match[1]), BigInt(match[2]));
  const first = tick(obj(p.frames[0]).pts, true)!, origin = BigInt(first);
  const frames = p.frames.map((v, i) => { const f = obj(v); if (f.media_type !== "video" || f.stream_index !== streamIndex || f.width !== width || f.height !== height || f.pix_fmt !== format || ![0, 1].includes(f.key_frame as number) || typeof f.key_frame !== "number") invalid("Probe frame layout or stream differs."); const pts = tick(f.pts, true)!; return { indexOrdinal: i, rawPts: pts, bestEffortTimestamp: tick(f.best_effort_timestamp), pktDts: tick(f.pkt_dts), pictureType: f.pict_type ?? "?", keyFrame: f.key_frame === 1, presentationTime: navigationRational(BigInt(pts) * BigInt(tb.numerator), BigInt(tb.denominator)), relativeTime: navigationRational((BigInt(pts) - origin) * BigInt(tb.numerator), BigInt(tb.denominator)) }; });
  const result = parseVideoNavigationIndex({ schema: "forensic-video-navigation-index/v1", role, ordinalBasis: VIDEO_NAVIGATION_ORDINAL_BASIS, streamIndex,
    encoding: { formatName: declaration(obj(p.format ?? {}).format_name), codecName: declaration(s.codec_name), pixelFormat: format, width, height, timeBase: tb, rFrameRate: declaration(s.r_frame_rate), avgFrameRate: declaration(s.avg_frame_rate), startPts: tick(s.start_pts), durationTs: declaration(s.duration_ts), nbFrames: declaration(s.nb_frames) },
    frameCount: frames.length, firstRawPts: first, observedPtsSpan: frames[frames.length - 1].relativeTime, endOfStream: "OBSERVED_TOOL_COMPLETION", frames });
  if (role === "display" && (result.encoding.codecName !== "h264" || result.encoding.pixelFormat !== "yuv420p" || result.encoding.formatName !== "mov,mp4,m4a,3gp,3g2,mj2" || result.encoding.width > 640 || result.encoding.height > 360 || result.encoding.width % 2 || result.encoding.height % 2)) invalid("Retained display is outside the frozen MP4 domain.");
  return result;
}
export function videoNavigationCommandArguments(report: VideoNavigationReport): string[][] {
  const probe = (stream: number) => ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-max_pixels", "4194304", "-protocol_whitelist", "file,pipe", "-select_streams", String(stream), "-show_format", "-show_streams", "-show_frames", "-show_entries", ENTRIES, "-of", "json=compact=1", "{source}"];
  const tb = report.clockMapping.sourceTimeBase;
  return [probe(report.policy.streamIndex),
    ["-nostdin", "-hide_banner", "-y", "-v", "error", "-max_alloc", "67108864", "-max_pixels", "4194304", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-copyts", "-noautorotate", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-map", `0:${report.policy.streamIndex}`, "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1", "-vf", `setpts=PTS-STARTPTS,scale=${report.display.width}:${report.display.height}:flags=bilinear,setsar=1`, "-fps_mode", "passthrough", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-bf", "0", "-threads:v", "1", "-pix_fmt", "yuv420p", "-enc_time_base", `${tb.numerator}/${tb.denominator}`, "-video_track_timescale", tb.denominator, "-f", "mp4", "{outputs}/navigation-display.mp4"],
    probe(0), ["-I", "-B", "-S", "{tool-script}", "{source}", "{source:0}", "{source:1}", "{source:2}", "{source:3}", "{outputs}/source-index.json", "{outputs}/display-index.json"]];
}
function binding(spec: ExperimentSpec, report: VideoNavigationReport): void {
  const i = spec.inputs[0]; if (spec.analyzer.id !== "video-navigation" || spec.analyzer.version !== "1" || spec.resources.gpu || spec.inputs.length !== 1 || i.ordinal !== 0 || i.role !== "source" || i.artifact.storage !== "originals" || i.artifact.role !== "encoded-original" || !same(spec.parameters, parseVideoNavigationParameters(spec.parameters)) || !same(spec.parameters, report.policy) || !same(report.input, { evidenceId: i.evidenceId, sha256: i.artifact.sha256, byteLength: i.artifact.byteLength }) || !same(report.decoder, DECODER)) invalid("Navigation substituted its frozen acquired input, method, decoder or policy.");
}
const EXPECTED = [...Array.from({ length: 4 }, (_, i) => [`command-0${i + 1}.stdout`, `command-0${i + 1}.stderr`]).flat(), "navigation-input.json", "source-index.json", "display-index.json", "navigation-display.mp4", "navigation-report.json"];
function role(name: string): ArtifactRef["role"] { return name === "navigation-display.mp4" ? "display-proxy" : ["source-index.json", "display-index.json", "navigation-report.json"].includes(name) ? "analysis-report" : "other"; }
async function readOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], execution: unknown) {
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  if (ds.length !== EXPECTED.length || outputs.length !== EXPECTED.length || new Set(outputs.map(a => a.id)).size !== EXPECTED.length || !same(ds.map(d => d.outputName).sort(), [...EXPECTED].sort())) invalid("Navigation retained output closure is incomplete or ambiguous.");
  const artifacts = new Map<string, ArtifactRef>();
  for (const d of ds) { const a = d.output; if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, spec.inputs.map(i => i.artifact)) || a.storage !== "derived" || a.role !== role(d.outputName) || !outputs.some(o => same(o, a))) invalid("Navigation output substituted case, receipt or original-source ancestry."); artifacts.set(d.outputName, a); }
  const bytes = async (name: string, cap: number = L.maxProbeBytes): Promise<Buffer> => Buffer.from(await readArtifactBytes(artifacts.get(name)!, cap));
  const reportArtifact = artifacts.get("navigation-report.json")!, report = parseVideoNavigationReport(parseNavigationJSON(await bytes("navigation-report.json"))); binding(spec, report);
  const x = obj(execution); const resources = { ramBytes: L.maxRamBytes, scratchBytes: L.maxScratchBytes, threads: 1, timeoutSeconds: 120, gpu: false };
  if (x.isolation !== "landlock-seccomp-cgroup/v1" || x.network !== "denied" || x.error !== null || !same(x.resources, resources) || !same(spec.resources, resources) || !Array.isArray(x.commands) || x.commands.length !== 4) invalid("Navigation lacks exact settled CPU execution boundaries.");
  const recipes = videoNavigationCommandArguments(report), tools = ["ffprobe", "ffmpeg", "ffprobe", "video_navigation"], caps = [L.maxProbeBytes, L.maxDisplayBytes, L.maxProbeBytes, L.maxReportBytes];
  for (const [i, raw] of x.commands.entries()) { const c = obj(raw); if (c.tool !== tools[i] || c.returnCode !== 0 || !same(c.arguments, recipes[i]) || c.stdout !== `command-0${i + 1}.stdout` || c.stderr !== `command-0${i + 1}.stderr` || c.fileByteCap !== caps[i]) invalid("Navigation command recipe or settlement differs."); if (i < 3 && c.executableSha256 !== (i === 1 ? DECODER.ffmpegSha256 : DECODER.ffprobeSha256) || i === 3 && (c.scriptSha256 !== report.methodSourceSha256 || c.versionOutput !== "video-navigation/v1; owned stdlib-only provisional index/display-clock observations")) invalid("Navigation parser/encoder/method pins differ."); }
  const records = { ...report.retained, ...report.indexes };
  for (const expected of Object.values(records)) { const a = artifacts.get(expected.basename); if (!a || a.sha256 !== expected.sha256 || a.byteLength !== expected.byteLength) invalid("Navigation report differs from retained parser/index bytes."); }
  for (const name of ["command-01.stderr", "command-02.stderr", "command-03.stderr", "command-04.stderr", "command-02.stdout"]) if ((await bytes(name)).length !== 0) invalid("Parser/encoder stderr or unexpected stdout prevents complete coverage.");
  const sourceProbe = await bytes("command-01.stdout"), displayProbe = await bytes("command-03.stdout");
  const sourceIndex = parseVideoNavigationIndex(parseNavigationJSON(await bytes("source-index.json"))), displayIndex = parseVideoNavigationIndex(parseNavigationJSON(await bytes("display-index.json")));
  if (!same(sourceIndex, navigationIndexFromProbe(sourceProbe, "source", spec.parameters.streamIndex as number)) || !same(displayIndex, navigationIndexFromProbe(displayProbe, "display", 0))) invalid("Navigation index substituted a retained source/display observation.");
  assertNavigationIndexes(report, sourceIndex, displayIndex);
  const scale = Math.min(1, 640 / sourceIndex.encoding.width, 360 / sourceIndex.encoding.height), dw = Math.floor(sourceIndex.encoding.width * scale / 2) * 2, dh = Math.floor(sourceIndex.encoding.height * scale / 2) * 2;
  if (report.display.width !== dw || report.display.height !== dh || displayIndex.firstRawPts !== "0") invalid("Display geometry or zero-origin clock differs from the frozen conversion.");
  const config = { schema: "forensic-video-navigation-input/v1", input: report.input, policy: report.policy, decoder: report.decoder, methodSourceSha256: report.methodSourceSha256, retained: report.retained, display: { basename: report.display.basename, sha256: report.display.sha256, byteLength: report.display.byteLength } };
  if (!same(parseNavigationJSON(await bytes("navigation-input.json", 131072)), config) || !same(parseNavigationJSON(await bytes("command-04.stdout")), report)) invalid("Navigation report substituted its actual consumed config or method output.");
  const displayArtifact = artifacts.get("navigation-display.mp4")!;
  if (displayArtifact.byteLength > L.maxDisplayBytes || displayArtifact.sha256 !== report.display.sha256 || displayArtifact.byteLength !== report.display.byteLength) invalid("Display artifact identity differs.");
  const opened = await openVerifiedArtifact(displayArtifact, { start: 0, end: 11 }); const reader = opened.stream.getReader();
  try { const first = await reader.read(); if (!first.value || first.value.length !== 12 || !Buffer.from(first.value).subarray(4, 8).equals(Buffer.from("ftyp"))) invalid("Display bytes are not the source-bound MP4 representation."); } finally { await reader.cancel(); }
  return { reportArtifact, report, sourceIndex, displayIndex, displayArtifact };
}
export async function validateVideoNavigationOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], execution: unknown): Promise<void> { await readOutputs(spec, attemptId, outputs, execution); }
export async function readVideoNavigation(receiptId: string, caseId: string): Promise<VideoNavigationView> {
  const stored = getForensicReceipt(receiptId); if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "video-navigation") throw new ForensicError("Navigation receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), raw = getExperimentSpec(receipt.experimentId); if (!raw) return invalid("Navigation receipt has no frozen specification."); const specification = parseExperimentSpec(raw), attempt = getAttempt(receipt.attemptId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact)) || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status) || specification.inputs.length !== 1) invalid("Navigation receipt/specification/terminal attempt binding differs.");
  const evidence = getEvidence(specification.inputs[0].evidenceId); if (!evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Navigation acquired source differs.");
  const base = { schema: "forensic-video-navigation-view/v1" as const, evidence, specification, receipt };
  if (receipt.completion === "failed") return { ...base, report: null, reportArtifact: null, sourceIndex: null, displayIndex: null, display: null };
  if (attempt.status !== "succeeded") return invalid("Complete navigation receipt has no successful terminal attempt.");
  const found = await readOutputs(specification, receipt.attemptId, receipt.outputs, receipt.execution.service);
  return { ...base, report: found.report, sourceIndex: found.sourceIndex, displayIndex: found.displayIndex, reportArtifact: { ...found.reportArtifact, url: `/api/forensics/artifacts/${found.reportArtifact.id}?caseId=${caseId}` }, display: { artifact: found.displayArtifact, url: `/api/forensics/artifacts/${found.displayArtifact.id}?caseId=${caseId}&display=mp4&receiptId=${receipt.id}` } };
}
export async function readGovernedVideoPreview(receiptId: string, caseId: string, artifactId: string): Promise<ArtifactRef> { const view = await readVideoNavigation(receiptId, caseId); if (!view.display || view.display.artifact.id !== artifactId) return invalid("Only the exact same-case complete navigation display may play inline."); return view.display.artifact; }
