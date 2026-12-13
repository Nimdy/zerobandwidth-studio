import { ForensicRecordError } from "./record-error";
/** Recorded observations only. No media decoder or inferred frame clock lives here. */
export const VIDEO_INSPECTION_POLICY = Object.freeze({ version: "video-inspection/v1", streamIndex: 0, startOrdinal: 0, frameCount: 8 });
export const VIDEO_INSPECTION_LIMITS = Object.freeze({ maxInputBytes: 134217728, maxPixels: 4194304, minDimension: 16, maxDimension: 4096, maxSelectedFrames: 16, maxDecodedOrdinal: 8191, maxNativeBytes: 134217728, maxProbePackets: 16384, maxProbeFrameRecords: 16384, maxProbeBytes: 16777216, maxReportBytes: 1048576, maxPreviewBytes: 1048576, maxPreviewLongSide: 512 });
export interface ExactVideoRational { numerator: string; denominator: string }
export interface VideoInspectionParameters { version: "video-inspection/v1"; streamIndex: number; startOrdinal: number; frameCount: number }
export interface VideoInspectionFrame {
  outputOrdinal: number; selectedIndex: number; rawPts: string | null; bestEffortTimestamp: string | null; pktDts: string | null; filterPts: string | null;
  presentationTime: ExactVideoRational | null; sourceRelativeTime: ExactVideoRational | null; timestampStatus: "AVAILABLE" | "UNKNOWN"; timestampReason: string | null;
  pictureType: "I" | "P" | "B" | "S" | "SI" | "SP" | "BI" | "?"; keyFrame: boolean; basename: string; outputSha256: string; rawByteLength: number;
}
export interface VideoInspectionInterval { fromOrdinal: number; toOrdinal: number; deltaSeconds: ExactVideoRational | null; classification: "POSITIVE" | "ZERO" | "NEGATIVE" | "UNKNOWN"; sameNativeBytes: boolean; samePrimaryPTS: boolean | null }
export interface VideoInspectionPreview {
  outputOrdinal: number; selectedIndex: number; nativeSha256: string; basename: string; sha256: string; byteLength: number; width: number; height: number;
  conversion: "ffmpeg-native-to-rgb24-png/v1"; ffmpegSha256: string; displayOnly: true;
}
export interface VideoInspectionSelection {
  coordinate: "absolute-decoder-output-ordinal"; strategy: "sequential-from-source-start-no-seek";
  requestedStartOrdinal: number; requestedFrameCount: number; actualFirstOrdinal: number; actualLastOrdinal: number;
  decodedPrefixFirstOrdinal: 0; absoluteOrdinalBasis: "continuous-decoder-output-from-source-start";
  sourceFirstRawPts: string | null; captureTime: "UNKNOWN"; timestampOrder: "preserved-not-sorted";
}
export interface VideoInspectionReport {
  schema: "forensic-video-inspection/v1"; method: "video-inspection/v1"; methodSourceSha256: string;
  input: { evidenceId: string; sha256: string; byteLength: number }; policy: VideoInspectionParameters;
  sourceEncoding: { formatName: string | null; codecName: string | null; codecLongName: string | null; pixelFormatDeclaration: string | null; timeBase: ExactVideoRational; rFrameRate: string | null; avgFrameRate: string | null; startPts: string | null; durationTs: string | null; nbFrames: string | null };
  decoder: { ffmpegSha256: string; ffprobeSha256: string; order: "decoder-output-frame-order"; decodeOrder: "UNKNOWN"; conversionPath: string[] };
  nativeLayout: { nativePixelFormat: string; bitDepth: number; width: number; height: number; rawByteLengthPerFrame: number };
  retained: Record<"header" | "frameProbe" | "decoderLog", { basename: string; sha256: string; byteLength: number }>;
  coverage: { requestedStartOrdinal: number; requestedFrameCount: number; observedFrameCount: number; firstOrdinal: number; lastOrdinal: number; contiguous: true; selectionComplete: true; probePacketLimit: 16384; probeFrameRecords: number; decodedPrefixLastOrdinal: number; outsideInterval: "uninspected"; sourceEndOfStream: "UNKNOWN"; stopReason: "requested-count" };
  selection: VideoInspectionSelection; previews: VideoInspectionPreview[];
  frames: VideoInspectionFrame[]; adjacentIntervals: VideoInspectionInterval[];
  cadenceSummary: { status: "COMPLETE" | "PARTIAL" | "NOT_APPLICABLE"; eligiblePairs: number; unavailablePairs: number; histogram: { deltaSeconds: ExactVideoRational; count: number }[]; minimumSeconds: ExactVideoRational | null; maximumSeconds: ExactVideoRational | null; meanSeconds: ExactVideoRational | null; populationVarianceSecondsSquared: ExactVideoRational | null; missingPTSOrdinals: number[]; repeatedPTSGroups: number[][]; decreasingPairs: number[][] };
  duplicateGroups: { nativeSha256: string; ordinals: number[] }[];
  inferences: { deletedFrames: "UNKNOWN"; insertedFrames: "UNKNOWN"; tampering: "UNKNOWN"; captureTime: "UNKNOWN"; decodeOrder: "UNKNOWN" };
  limits: typeof VIDEO_INSPECTION_LIMITS; limitations: string[];
}
const invalid = (message: string): never => { throw new ForensicRecordError(`Recorded video inspection report: ${message}`); };
function record(v: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v) || Object.keys(v).sort().join("\0") !== [...keys].sort().join("\0")) return invalid("Missing or unknown fields.");
  return v as Record<string, unknown>;
}
function integer(v: unknown, max: number, min = 0): number { if (!Number.isSafeInteger(v) || Object.is(v, -0) || (v as number) < min || (v as number) > max) invalid("Integer outside bounds."); return v as number; }
function text(v: unknown, max = 2048): string { if (typeof v !== "string" || !v.trim() || v.length > max || /[\u0000-\u001f\u007f]/.test(v)) return invalid("Invalid text."); return v; }
function sha(v: unknown): string { if (typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v)) return invalid("Missing SHA-256 identity."); return v; }
function list(v: unknown, max: number): unknown[] { if (!Array.isArray(v) || v.length > max) return invalid("List outside bounds."); return v; }
function dec(v: unknown, maxDigits = 96): bigint { if (typeof v !== "string" || v.length > maxDigits || !/^(?:0|-?[1-9][0-9]*)$/.test(v)) return invalid("Invalid exact integer."); return BigInt(v); }
const zero = BigInt(0), one = BigInt(1);
function tick(v: unknown): bigint | null { if (v === null) return null; const n = dec(v, 20); if (n < -(one << BigInt(63)) || n >= (one << BigInt(63))) invalid("Timestamp exceeds signed 64-bit ticks."); return n; }
function gcd(a: bigint, b: bigint): bigint { a = a < zero ? -a : a; while (b !== zero) [a, b] = [b, a % b]; return a; }
function rational(n: bigint, d: bigint): ExactVideoRational { if (d <= zero) invalid("Nonpositive denominator."); const g = gcd(n, d); return { numerator: String(n / g), denominator: String(d / g) }; }
function parseR(v: unknown): ExactVideoRational { const r = record(v, ["numerator", "denominator"]), n = dec(r.numerator), d = dec(r.denominator); const normalized = rational(n, d); if (r.numerator !== normalized.numerator || r.denominator !== normalized.denominator) invalid("Rational is not canonical and reduced."); return normalized; }
function same(a: unknown, b: unknown): boolean {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  const ak = Object.keys(a).sort(), bk = Object.keys(b).sort(); return same(ak, bk) && ak.every(k => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
const add = (a: ExactVideoRational, b: ExactVideoRational) => rational(BigInt(a.numerator) * BigInt(b.denominator) + BigInt(b.numerator) * BigInt(a.denominator), BigInt(a.denominator) * BigInt(b.denominator));
const multiply = (a: ExactVideoRational, b: ExactVideoRational) => rational(BigInt(a.numerator) * BigInt(b.numerator), BigInt(a.denominator) * BigInt(b.denominator));
const compare = (a: ExactVideoRational, b: ExactVideoRational) => { const n = BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator); return n < zero ? -1 : n > zero ? 1 : 0; };
export function parseVideoInspectionParameters(value: unknown): { [key: string]: string | number } {
  const p = record(value, ["version", "streamIndex", "startOrdinal", "frameCount"]);
  if (p.version !== VIDEO_INSPECTION_POLICY.version) invalid("Unknown policy."); integer(p.streamIndex, 31); const start = integer(p.startOrdinal, 8190), count = integer(p.frameCount, 16, 2);
  if (start + count > 8192) invalid("Selected interval exceeds ordinal 8191."); return { version: "video-inspection/v1", streamIndex: p.streamIndex as number, startOrdinal: start, frameCount: count };
}
/** Recheck the closed report and all exact arithmetic, without decoding evidence. */
export function parseVideoInspectionReport(value: unknown): VideoInspectionReport {
  if (JSON.stringify(value)?.length > VIDEO_INSPECTION_LIMITS.maxReportBytes) invalid("Report exceeds bound.");
  const r = record(value, ["schema", "method", "methodSourceSha256", "input", "policy", "sourceEncoding", "decoder", "nativeLayout", "retained", "coverage", "frames", "adjacentIntervals", "cadenceSummary", "duplicateGroups", "inferences", "limits", "limitations", "selection", "previews"]);
  if (r.schema !== "forensic-video-inspection/v1" || r.method !== VIDEO_INSPECTION_POLICY.version) invalid("Unknown report version."); sha(r.methodSourceSha256);
  const input = record(r.input, ["evidenceId", "sha256", "byteLength"]); if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(text(input.evidenceId))) invalid("Invalid evidence UUID."); sha(input.sha256); integer(input.byteLength, VIDEO_INSPECTION_LIMITS.maxInputBytes, 1);
  const policy = parseVideoInspectionParameters(r.policy), start = policy.startOrdinal as number, count = policy.frameCount as number;
  if (!same(r.limits, VIDEO_INSPECTION_LIMITS)) invalid("Limits differ from method.");
  const inference = record(r.inferences, ["deletedFrames", "insertedFrames", "tampering", "captureTime", "decodeOrder"]); if (Object.values(inference).some(v => v !== "UNKNOWN")) invalid("Unsupported inference.");
  const limitations = list(r.limitations, 64); if (!limitations.length) invalid("Missing limitations."); limitations.forEach(v => text(v));
  const encoding = record(r.sourceEncoding, ["formatName", "codecName", "codecLongName", "pixelFormatDeclaration", "timeBase", "rFrameRate", "avgFrameRate", "startPts", "durationTs", "nbFrames"]);
  for (const [k, v] of Object.entries(encoding)) if (k !== "timeBase" && v !== null) text(v);
  const tb = parseR(encoding.timeBase); if (BigInt(tb.numerator) <= zero || BigInt(tb.numerator) > BigInt(2147483647) || BigInt(tb.denominator) > BigInt(2147483647)) invalid("Time base outside domain.");
  const decoder = record(r.decoder, ["ffmpegSha256", "ffprobeSha256", "order", "decodeOrder", "conversionPath"]); sha(decoder.ffmpegSha256); sha(decoder.ffprobeSha256);
  if (decoder.order !== "decoder-output-frame-order" || decoder.decodeOrder !== "UNKNOWN" || !same(decoder.conversionPath, ["software decode", "full native raw planes; no autorotation/no resize/no color conversion"])) invalid("Decoder policy differs.");
  const layout = record(r.nativeLayout, ["nativePixelFormat", "bitDepth", "width", "height", "rawByteLengthPerFrame"]), fmt = text(layout.nativePixelFormat, 64);
  const w = integer(layout.width, 4096, 16), h = integer(layout.height, 4096, 16); if (w * h > VIDEO_INSPECTION_LIMITS.maxPixels) invalid("Pixel count exceeds bounds.");
  const planar = /^(yuvj?(420|422|444)p|yuv(420|422|444)p10le)$/.exec(fmt);
  const packed: Record<string, [number, number]> = { gray: [8, 1], gray16le: [16, 2], gray16be: [16, 2], rgb24: [8, 3], rgba: [8, 4], rgb48le: [16, 6], rgb48be: [16, 6], rgba64le: [16, 8], rgba64be: [16, 8] };
  const bits = planar ? fmt.endsWith("10le") ? 10 : 8 : packed[fmt]?.[0];
  const chroma = planar ? fmt.includes("420") ? Math.ceil(w / 2) * Math.ceil(h / 2) : fmt.includes("422") ? Math.ceil(w / 2) * h : w * h : 0;
  const rawSize = planar ? (w * h + 2 * chroma) * (bits === 10 ? 2 : 1) : w * h * (packed[fmt]?.[1] ?? 0);
  if (!bits || layout.bitDepth !== bits || layout.rawByteLengthPerFrame !== rawSize || rawSize * count > VIDEO_INSPECTION_LIMITS.maxNativeBytes) invalid("Native layout/aggregate exceeds domain.");
  const retained = record(r.retained, ["header", "frameProbe", "decoderLog"]), names = new Set<string>();
  for (const v of Object.values(retained)) { const a = record(v, ["basename", "sha256", "byteLength"]), name = text(a.basename, 120); if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(name) || names.has(name) || /^(?:frame-\d+\.raw|report\.json|inspection-input\.json)$/.test(name)) invalid("Invalid retained artifact name."); names.add(name); sha(a.sha256); integer(a.byteLength, VIDEO_INSPECTION_LIMITS.maxProbeBytes, 1); }
  const c = record(r.coverage, ["requestedStartOrdinal", "requestedFrameCount", "observedFrameCount", "firstOrdinal", "lastOrdinal", "contiguous", "selectionComplete", "probePacketLimit", "probeFrameRecords", "decodedPrefixLastOrdinal", "outsideInterval", "sourceEndOfStream", "stopReason"]);
  if (c.requestedStartOrdinal !== start || c.requestedFrameCount !== count || c.observedFrameCount !== count || c.firstOrdinal !== start || c.lastOrdinal !== start + count - 1 || c.contiguous !== true || c.selectionComplete !== true || c.probePacketLimit !== 16384 || c.outsideInterval !== "uninspected" || c.sourceEndOfStream !== "UNKNOWN" || c.stopReason !== "requested-count") invalid("Coverage does not describe exact requested window.");
  integer(c.probeFrameRecords, 16384, start + count); if (c.decodedPrefixLastOrdinal !== start + count - 1) invalid("Captured prefix must end at the exact requested last output; post-window observations are unavailable.");
  const selection = record(r.selection, ["coordinate", "strategy", "requestedStartOrdinal", "requestedFrameCount", "actualFirstOrdinal", "actualLastOrdinal", "decodedPrefixFirstOrdinal", "absoluteOrdinalBasis", "sourceFirstRawPts", "captureTime", "timestampOrder"]);
  if (selection.coordinate !== "absolute-decoder-output-ordinal" || selection.strategy !== "sequential-from-source-start-no-seek" || selection.requestedStartOrdinal !== start || selection.requestedFrameCount !== count || selection.actualFirstOrdinal !== start || selection.actualLastOrdinal !== start + count - 1 || selection.decodedPrefixFirstOrdinal !== 0 || selection.absoluteOrdinalBasis !== "continuous-decoder-output-from-source-start" || selection.captureTime !== "UNKNOWN" || selection.timestampOrder !== "preserved-not-sorted") invalid("Requested/actual selection identity differs.");
  const origin = tick(selection.sourceFirstRawPts);
  const frames = list(r.frames, 16); if (frames.length !== count) invalid("Frame count differs.");
  const times: (ExactVideoRational | null)[] = [], ptsGroups = new Map<string, number[]>(), byteGroups = new Map<string, number[]>(), missing: number[] = [];
  frames.forEach((raw, i) => {
    const f = record(raw, ["outputOrdinal", "selectedIndex", "rawPts", "bestEffortTimestamp", "pktDts", "filterPts", "presentationTime", "sourceRelativeTime", "timestampStatus", "timestampReason", "pictureType", "keyFrame", "basename", "outputSha256", "rawByteLength"]), ordinal = start + i;
    if (f.outputOrdinal !== ordinal || f.selectedIndex !== i || f.basename !== `frame-${String(i).padStart(3, "0")}.raw` || f.rawByteLength !== rawSize || !["I", "P", "B", "S", "SI", "SP", "BI", "?"].includes(String(f.pictureType)) || typeof f.keyFrame !== "boolean") invalid("Native frame order/layout differs.");
    const pts = tick(f.rawPts); tick(f.bestEffortTimestamp); tick(f.pktDts); tick(f.filterPts); const hash = sha(f.outputSha256);
    const t = pts === null ? null : rational(pts * BigInt(tb.numerator), BigInt(tb.denominator)); times.push(t);
    const relative = pts === null || origin === null ? null : rational((pts - origin) * BigInt(tb.numerator), BigInt(tb.denominator));
    if (!same(f.sourceRelativeTime, relative)) invalid("Source-relative time differs from observed first-frame raw PTS.");
    if (ordinal === 0 && f.rawPts !== selection.sourceFirstRawPts) invalid("Source origin differs from selected first frame.");
    if (t) { parseR(f.presentationTime); if (f.timestampStatus !== "AVAILABLE" || f.timestampReason !== null || !same(t, f.presentationTime)) invalid("PTS/timebase arithmetic differs."); const key = String(pts); ptsGroups.set(key, [...(ptsGroups.get(key) ?? []), ordinal]); }
    else { if (f.presentationTime !== null || f.timestampStatus !== "UNKNOWN" || f.timestampReason !== "FFprobe frame.pts is unavailable; no fallback timestamp is substituted.") invalid("Unavailable PTS acquired a fallback."); missing.push(ordinal); }
    byteGroups.set(hash, [...(byteGroups.get(hash) ?? []), ordinal]);
  });
  const intervals = list(r.adjacentIntervals, 15); if (intervals.length !== count - 1) invalid("Adjacent support differs.");
  const deltas: ExactVideoRational[] = [], decreasing: number[][] = [];
  intervals.forEach((raw, i) => { const a = record(raw, ["fromOrdinal", "toOrdinal", "deltaSeconds", "classification", "sameNativeBytes", "samePrimaryPTS"]), from = start + i, t0 = times[i], t1 = times[i + 1];
    const delta = t0 && t1 ? add(t1, { numerator: String(-BigInt(t0.numerator)), denominator: t0.denominator }) : null;
    const sign = delta ? compare(delta, rational(zero, one)) : null, classification = sign === null ? "UNKNOWN" : sign > 0 ? "POSITIVE" : sign < 0 ? "NEGATIVE" : "ZERO";
    if (a.fromOrdinal !== from || a.toOrdinal !== from + 1 || a.classification !== classification || a.samePrimaryPTS !== (sign === null ? null : sign === 0) || a.sameNativeBytes !== ((frames[i] as VideoInspectionFrame).outputSha256 === (frames[i + 1] as VideoInspectionFrame).outputSha256) || !same(a.deltaSeconds, delta)) invalid("Adjacent exact arithmetic differs.");
    if (delta) { parseR(a.deltaSeconds); deltas.push(delta); if (sign! < 0) decreasing.push([from, from + 1]); }
  });
  const sorted = [...deltas].sort(compare), histogram: { deltaSeconds: ExactVideoRational; count: number }[] = [];
  for (const d of sorted) { const last = histogram[histogram.length - 1]; if (last && compare(last.deltaSeconds, d) === 0) last.count++; else histogram.push({ deltaSeconds: d, count: 1 }); }
  const mean = deltas.length ? multiply(deltas.reduce(add, rational(zero, one)), rational(one, BigInt(deltas.length))) : null;
  const variance = mean ? multiply(deltas.map(d => { const v = add(d, { numerator: String(-BigInt(mean.numerator)), denominator: mean.denominator }); return multiply(v, v); }).reduce(add, rational(zero, one)), rational(one, BigInt(deltas.length))) : null;
  const expected = { status: deltas.length === count - 1 ? "COMPLETE" : deltas.length ? "PARTIAL" : "NOT_APPLICABLE", eligiblePairs: deltas.length, unavailablePairs: count - 1 - deltas.length, histogram, minimumSeconds: sorted[0] ?? null, maximumSeconds: sorted[sorted.length - 1] ?? null, meanSeconds: mean, populationVarianceSecondsSquared: variance, missingPTSOrdinals: missing, repeatedPTSGroups: [...ptsGroups.values()].filter(v => v.length > 1), decreasingPairs: decreasing };
  if (!same(r.cadenceSummary, expected)) invalid("Cadence summary/support differs from exact observations.");
  const groups = [...byteGroups.entries()].filter(([, v]) => v.length > 1).map(([nativeSha256, ordinals]) => ({ nativeSha256, ordinals }));
  if (!same(r.duplicateGroups, groups)) invalid("Repeated native groups differ from frame identities.");
  const previews = list(r.previews, 16); if (previews.length !== count) invalid("Every selected frame requires one explicit display derivative.");
  const side = Math.max(w, h), scaledSide = Math.min(side, 512), displayWidth = Math.max(1, Math.floor(w * scaledSide / side)), displayHeight = Math.max(1, Math.floor(h * scaledSide / side));
  previews.forEach((raw, i) => {
    const p = record(raw, ["outputOrdinal", "selectedIndex", "nativeSha256", "basename", "sha256", "byteLength", "width", "height", "conversion", "ffmpegSha256", "displayOnly"]);
    if (p.outputOrdinal !== start + i || p.selectedIndex !== i || p.nativeSha256 !== (frames[i] as VideoInspectionFrame).outputSha256 || p.basename !== `preview-${String(i).padStart(3, "0")}.png` || p.width !== displayWidth || p.height !== displayHeight || p.conversion !== "ffmpeg-native-to-rgb24-png/v1" || p.ffmpegSha256 !== decoder.ffmpegSha256 || p.displayOnly !== true) invalid("Display derivative changed native/source/frame/conversion identity.");
    sha(p.sha256); integer(p.byteLength, VIDEO_INSPECTION_LIMITS.maxPreviewBytes, 45);
  });
  return structuredClone(r) as unknown as VideoInspectionReport;
}
export interface VideoInspectionComparison { comparable: boolean; reason: string | null; sameInputBytes: boolean; rows: { field: string; a: unknown; b: unknown; equal: boolean }[]; limitations: string[] }
export function compareVideoInspectionReports(a: VideoInspectionReport, b: VideoInspectionReport): VideoInspectionComparison {
  const domain = (r: VideoInspectionReport) => [r.method, r.methodSourceSha256, r.decoder, r.nativeLayout];
  const comparable = same(domain(a), domain(b));
  const fields: [string, unknown, unknown][] = [["Selected output interval", [a.coverage.firstOrdinal, a.coverage.lastOrdinal], [b.coverage.firstOrdinal, b.coverage.lastOrdinal]], ["Time base", a.sourceEncoding.timeBase, b.sourceEncoding.timeBase], ["Declared average rate", a.sourceEncoding.avgFrameRate, b.sourceEncoding.avgFrameRate], ["Timing support", a.cadenceSummary.status, b.cadenceSummary.status], ["Mean interval (seconds)", a.cadenceSummary.meanSeconds, b.cadenceSummary.meanSeconds], ["Population variance (seconds²)", a.cadenceSummary.populationVarianceSecondsSquared, b.cadenceSummary.populationVarianceSecondsSquared], ["Unavailable PTS ordinals", a.cadenceSummary.missingPTSOrdinals, b.cadenceSummary.missingPTSOrdinals], ["Repeated native groups", a.duplicateGroups.map(g => g.ordinals), b.duplicateGroups.map(g => g.ordinals)]];
  return { comparable, reason: comparable ? null : "Method, pinned decoder or native layout differs; no common decoded-content domain.", sameInputBytes: a.input.sha256 === b.input.sha256 && a.input.byteLength === b.input.byteLength, rows: fields.map(([field, av, bv]) => ({ field, a: av, b: bv, equal: same(av, bv) })), limitations: ["Recorded sequences have independent axes. No synchronized capture, registration or matched-content assumption is made.", "Equal native images can occur legitimately in static or frozen video. Irregular timing can occur legitimately in variable-rate media.", "No deleted/inserted frame, tampering, physical capture time or codec decode-order inference is established."] };
}
