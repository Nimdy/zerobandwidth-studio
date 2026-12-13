import "server-only";
import { createHash } from "node:crypto";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type Finding, type ForensicJson, type ForensicJsonObject } from "./contracts";
import { getAttempt, getEvidence, getExperimentSpec, getForensicReceipt, listCaseDerivations, listCaseReceipts } from "./store";
import { readArtifactBytes } from "./storage";
import { workerFailureNoticeOf } from "./failure-reasons";
import { AUDIO_INSPECTION_PYTHON_SHA256, sameAudioInspectionValue as same } from "./audio-types";
import { parseAudioRetainedJson } from "./audio-read-server";
import type { VideoWindowNavigationAgreement, VideoWindowView } from "./video-window-view-types";
import { VIDEO_WINDOW_CODECS, VIDEO_WINDOW_CONTAINERS, VIDEO_WINDOW_DECODER as DECODER, VIDEO_WINDOW_INFERENCES, VIDEO_WINDOW_LIMITATIONS, VIDEO_WINDOW_LIMITS as L, VIDEO_WINDOW_METHOD,
  VIDEO_WINDOW_MISSING_PTS, VIDEO_WINDOW_NAMES as N, VIDEO_WINDOW_SCIENTIFIC_STATUS, VIDEO_WINDOW_STRATEGY, VIDEO_WINDOW_VERSION_OUTPUT, parseVideoWindowParameters, videoWindowFrameName, videoWindowPreviewName,
  type VideoWindowCadence, type VideoWindowFrame, type VideoWindowInterval, type VideoWindowLocations, type VideoWindowNative, type VideoWindowParameters, type VideoWindowPreview, type VideoWindowRational, type VideoWindowReport } from "./video-window-types";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "video-window-report-integrity"); };
const CPU = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 900, gpu: false };
const H = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const Z = BigInt(0), ONE = BigInt(1);
type Row = Record<string, unknown>;
// pixel format -> [bit depth, scalar bytes, chroma log2 (w, h) or null when packed, bytes per packed pixel]; as video_window.FORMATS
const FORMATS: Record<string, [number, number, [number, number] | null, number]> = {
  gray: [8, 1, null, 1], gray16le: [16, 2, null, 2], gray16be: [16, 2, null, 2], rgb24: [8, 1, null, 3], rgba: [8, 1, null, 4], rgb48le: [16, 2, null, 6], rgb48be: [16, 2, null, 6], rgba64le: [16, 2, null, 8], rgba64be: [16, 2, null, 8],
  yuv420p: [8, 1, [1, 1], 1], yuvj420p: [8, 1, [1, 1], 1], yuv420p10le: [10, 2, [1, 1], 2], yuv422p: [8, 1, [1, 0], 1], yuvj422p: [8, 1, [1, 0], 1], yuv422p10le: [10, 2, [1, 0], 2],
  yuv444p: [8, 1, [0, 0], 1], yuvj444p: [8, 1, [0, 0], 1], yuv444p10le: [10, 2, [0, 0], 2] };
const PICTURES = ["I", "P", "B", "S", "i", "p", "b", "?"];

/** Exact rationals as reduced [numerator, denominator > 0], the arithmetic of Python's Fraction. */
type Q = [bigint, bigint];
function gcd(a: bigint, b: bigint): bigint { a = a < Z ? -a : a; b = b < Z ? -b : b; while (b) [a, b] = [b, a % b]; return a; }
function q(n: bigint, d: bigint = ONE): Q { if (d === Z) return invalid("Zero denominator."); if (d < Z) { n = -n; d = -d; } const g = gcd(n, d) || ONE; return [n / g, d / g]; }
const qadd = (a: Q, b: Q) => q(a[0] * b[1] + b[0] * a[1], a[1] * b[1]), qsub = (a: Q, b: Q) => q(a[0] * b[1] - b[0] * a[1], a[1] * b[1]);
const qmul = (a: Q, b: Q) => q(a[0] * b[0], a[1] * b[1]), qcmp = (a: Q, b: Q) => { const v = a[0] * b[1] - b[0] * a[1]; return v < Z ? -1 : v > Z ? 1 : 0; };
const out = (v: Q): VideoWindowRational => ({ numerator: String(v[0]), denominator: String(v[1]) });
/** Seed-zero Adler-32, as showinfo writes it; an execution-consistency check, never an identity. */
function adler(bytes: Uint8Array): string {
  let a = 0, b = 0;
  for (let i = 0; i < bytes.length;) { const end = Math.min(bytes.length, i + 5552); while (i < end) { a += bytes[i++]; b += a; } a %= 65521; b %= 65521; }
  return (((b << 16) | a) >>> 0).toString(16).padStart(8, "0").toUpperCase();
}
/** A raw timestamp in signed 64-bit ticks, or null; as video_window.tick. */
function tick(v: unknown): string | null {
  if (v === undefined || v === null || v === "N/A" || v === "NOPTS") return null;
  const s = typeof v === "number" ? (Number.isSafeInteger(v) ? String(v) : invalid("Invalid integer timestamp.")) : v;
  if (typeof s !== "string" || !/^-?(0|[1-9][0-9]{0,18})$/.test(s) || s === "-0") return invalid("Invalid integer timestamp.");
  const n = BigInt(s); if (n < -(ONE << BigInt(63)) || n >= (ONE << BigInt(63))) return invalid("Timestamp outside signed 64-bit range.");
  return s;
}
const lines = (text: string) => text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/); // Python str.splitlines
function planes(fmt: string, width: number, height: number): [number, number][] {
  const [, scalar, chroma, packed] = FORMATS[fmt];
  if (!chroma) return [[width * packed, height]];
  const cw = Math.ceil(width / (1 << chroma[0])), ch = Math.ceil(height / (1 << chroma[1]));
  return [[width * scalar, height], [cw * scalar, ch], [cw * scalar, ch]];
}
function previewDimensions(width: number, height: number): [number, number] {
  const side = Math.max(width, height), scale = Math.min(side, L.maxPreviewLongSide);
  return [Math.max(1, Math.floor(width * scale / side)), Math.max(1, Math.floor(height * scale / side))];
}
type Plan = Omit<VideoWindowNative, "filterTimeBase" | "filterFrameRate">;
const record = (basename: string, bytes: Uint8Array) => ({ basename, sha256: H(bytes), byteLength: bytes.length });

/** The selected stream's fixed native domain from the retained header; mirrors video_window.header_plan. */
function headerPlan(header: Row, policy: VideoWindowParameters): Plan {
  const streams = header.streams as Row[] | undefined;
  if (!Array.isArray(streams) || streams.length > 64) return invalid("Unbounded or missing stream inventory.");
  const video = streams.filter(s => s && typeof s === "object" && s.index === policy.streamIndex && s.codec_type === "video");
  if (video.length !== 1) return invalid("Selected absolute stream is not exactly one video stream.");
  const v = video[0], format = (header.format && typeof header.format === "object" ? header.format : {}) as Row, disposition = (v.disposition && typeof v.disposition === "object" ? v.disposition : {}) as Row;
  const fmt = String(v.pix_fmt), width = v.width as number, height = v.height as number, base = v.time_base;
  if ((disposition.attached_pic ?? 0) !== 0 || !VIDEO_WINDOW_CODECS.includes(String(v.codec_name)) || !VIDEO_WINDOW_CONTAINERS.includes(String(format.format_name)) || !FORMATS[fmt]
    || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < L.minDimension || width > L.maxDimension || height < L.minDimension || height > L.maxDimension || width * height > L.maxPixels
    || typeof base !== "string" || !/^[1-9][0-9]{0,9}\/[1-9][0-9]{0,9}$/.test(base)) return invalid("Retained header is outside the fixed F7.4 decoding domain.");
  const end = policy.startOrdinal + policy.frameCount, volume = end * width * height, rows = planes(fmt, width, height), size = rows.reduce((s, [r, c]) => s + r * c, 0);
  if (volume > L.maxPrefixDecodedPixels || size * policy.frameCount > L.maxNativeBytes) return invalid("Retained window exceeds the decoded-prefix or native byte bounds.");
  const [n, d] = base.split("/").map(BigInt);
  return { codecName: String(v.codec_name), containerFormat: String(format.format_name), pixelFormat: fmt, bitDepth: FORMATS[fmt][0], width, height,
    planes: rows.map(([bytesPerRow, r]) => ({ bytesPerRow, rows: r })), rawByteLengthPerFrame: size, streamTimeBase: out(q(n, d)), endExclusive: end, prefixDecodedPixels: volume };
}
function declarations(header: Row, policy: VideoWindowParameters): Record<string, string | null> {
  const v = (header.streams as Row[]).find(s => s.index === policy.streamIndex)!, f = (header.format ?? {}) as Row;
  const text = (x: unknown) => typeof x === "string" && x.length > 0 && x.length <= 256 && !/[\u0000-\u001f]/.test(x) ? x : null;
  const number = (x: unknown) => typeof x === "number" && Number.isSafeInteger(x) ? String(x) : text(x);
  return { containerFormat: text(f.format_name), formatDuration: text(f.duration), codecName: text(v.codec_name), codecLongName: text(v.codec_long_name), profile: text(v.profile), pixelFormat: text(v.pix_fmt),
    width: number(v.width), height: number(v.height), timeBase: text(v.time_base), rFrameRate: text(v.r_frame_rate), avgFrameRate: text(v.avg_frame_rate), startPts: number(v.start_pts),
    durationTs: number(v.duration_ts), nbFrames: number(v.nb_frames), hasBFrames: number(v.has_b_frames), fieldOrder: text(v.field_order), colorRange: text(v.color_range), colorSpace: text(v.color_space) };
}

const ROW = /\[showinfo@(census|extract) @ [^\]]+\] n:\s*([0-9]+)\s+pts:\s*(\S+)\s+pts_time:\S+\s+duration:\s*(\S+)\s+duration_time:\S+\s+fmt:(\S+)\s+(?:cl:\S+\s+)?sar:([0-9]+)\/([0-9]+)\s+s:([0-9]+)x([0-9]+)\s+i:([PTB?])\s+iskey:([01])\s+type:(\S)\s+checksum:([0-9A-Fa-f]{8})\s+plane_checksum:\[([0-9A-Fa-f ]+)\]/;
const CONFIG = /\[showinfo@(census|extract) @ [^\]]+\] config in time_base: ([0-9]+)\/([0-9]+), frame_rate: ([0-9]+)\/([0-9]+)/;
interface Census { pts: string | null; duration: string | null; sar: string; interlace: string; keyFrame: boolean; pictureType: string; checksum: string; planeChecksums: string[] }
/** Every labelled showinfo row of one decode, in order; mirrors video_window.parse_rows. */
function parseRows(bytes: Buffer, which: "census" | "extract", plan: Plan, maximum: number): { rows: Census[]; base: { timeBase: VideoWindowRational; frameRate: string } } {
  if (bytes.length < 1 || bytes.length > maximum) return invalid("Missing or oversized decoder observations.");
  let text: string; try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return invalid("Decoder observations are not UTF-8."); }
  const rows: Census[] = [], configs: string[][] = [];
  for (const line of lines(text)) {
    const config = CONFIG.exec(line);
    if (config && config[1] === which) { if (configs.length) return invalid("The decoder filter input was reconfigured."); configs.push(config.slice(2)); }
    const r = ROW.exec(line); if (!r || r[1] !== which) continue;
    if (r[5] !== plan.pixelFormat || Number(r[8]) !== plan.width || Number(r[9]) !== plan.height || rows.length > L.maxDecodedOrdinal || Number(r[2]) !== rows.length || !PICTURES.includes(r[12])) return invalid("Decoder-output rows are not consecutive in the fixed native layout.");
    const sums = r[14].split(/\s+/).filter(Boolean); if (sums.length !== plan.planes.length) return invalid("Plane checksum count differs from the native layout.");
    rows.push({ pts: tick(r[3]), duration: tick(r[4]), sar: `${Number(r[6])}/${Number(r[7])}`, interlace: r[10], keyFrame: r[11] === "1", pictureType: r[12], checksum: r[13].toUpperCase(), planeChecksums: sums.map(s => s.toUpperCase()) });
  }
  if (configs.length !== 1) return invalid("Ambiguous decoder filter input.");
  const [n, d, rn, rd] = configs[0].map(BigInt), tb = q(n, d), stream = q(BigInt(plan.streamTimeBase.numerator), BigInt(plan.streamTimeBase.denominator));
  if (n <= Z || d <= Z || qcmp(tb, stream) !== 0) return invalid("Decoder filter and stream time bases differ.");
  return { rows, base: { timeBase: out(tb), frameRate: `${rn}/${rd}` } };
}
function inspectPng(bytes: Buffer): [number, number] {
  if (bytes.length < 45 || bytes.length > L.maxPreviewBytes || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || !bytes.subarray(8, 16).equals(Buffer.from([0, 0, 0, 13, 73, 72, 68, 82]))
    || !bytes.subarray(24, 29).equals(Buffer.from([8, 2, 0, 0, 0])) || !bytes.subarray(-12).equals(Buffer.from([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]))) return invalid("Preview is not a bounded noninterlaced RGB8 PNG.");
  const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20); if (w < 1 || h < 1 || w > L.maxPreviewLongSide || h > L.maxPreviewLongSide) return invalid("Preview exceeds 512 pixels."); return [w, h];
}
function prefixTiming(probe: Row[]): VideoWindowReport["timing"]["prefix"] {
  const where = (o: number[]): VideoWindowLocations => ({ count: o.length, firstOrdinals: o.slice(0, L.maxTimingLocations), truncated: o.length > L.maxTimingLocations });
  const raw = probe.map(p => tick(p.pts)), groups = new Map<string, number[]>();
  raw.forEach((v, n) => { if (v !== null) groups.set(v, [...(groups.get(v) ?? []), n]); });
  const repeated = [...groups.values()].filter(o => o.length > 1).flatMap(o => o.slice(1)).sort((a, b) => a - b);
  const decreasing: number[] = []; for (let n = 0; n + 1 < raw.length; n++) { const a = raw[n], b = raw[n + 1]; if (a !== null && b !== null && BigInt(b) < BigInt(a)) decreasing.push(n + 1); }
  return { frames: probe.length, missingPrimaryPts: where(raw.flatMap((v, n) => v === null ? [n] : [])), missingPacketDts: where(probe.flatMap((p, n) => tick(p.pkt_dts) === null ? [n] : [])),
    missingBestEffortTimestamp: where(probe.flatMap((p, n) => tick(p.best_effort_timestamp) === null ? [n] : [])), repeatedPrimaryPts: where(repeated), decreasingPrimaryPts: where(decreasing), order: "decoder-output-order;not-sorted" };
}
function windowTiming(frames: VideoWindowFrame[], tb: Q): [VideoWindowInterval[], VideoWindowCadence] {
  const intervals: VideoWindowInterval[] = [], values: Q[] = [], missing: number[] = [], decreasing: number[][] = [], groups = new Map<string, number[]>();
  for (const f of frames) { if (f.rawPts === null) missing.push(f.outputOrdinal); else groups.set(f.rawPts, [...(groups.get(f.rawPts) ?? []), f.outputOrdinal]); }
  for (let i = 0; i + 1 < frames.length; i++) {
    const l = frames[i], r = frames[i + 1], delta = l.rawPts === null || r.rawPts === null ? null : qmul(q(BigInt(r.rawPts) - BigInt(l.rawPts)), tb);
    const sign = delta ? qcmp(delta, q(Z)) : null;
    intervals.push({ fromOrdinal: l.outputOrdinal, toOrdinal: r.outputOrdinal, deltaSeconds: delta && out(delta), classification: sign === null ? "UNKNOWN" : sign > 0 ? "POSITIVE" : sign === 0 ? "ZERO" : "NEGATIVE",
      sameNativeBytes: l.sha256 === r.sha256, samePrimaryPts: delta === null ? null : l.rawPts === r.rawPts });
    if (delta) { values.push(delta); if (sign! < 0) decreasing.push([l.outputOrdinal, r.outputOrdinal]); }
  }
  const sorted = [...values].sort(qcmp), histogram: VideoWindowCadence["histogram"] = [];
  for (const v of sorted) { const last = histogram[histogram.length - 1]; if (last && last.deltaSeconds.numerator === String(v[0]) && last.deltaSeconds.denominator === String(v[1])) last.count++; else histogram.push({ deltaSeconds: out(v), count: 1 }); }
  const mean = values.length ? qmul(values.reduce(qadd, q(Z)), q(ONE, BigInt(values.length))) : null;
  const variance = mean ? qmul(values.map(v => { const x = qsub(v, mean); return qmul(x, x); }).reduce(qadd, q(Z)), q(ONE, BigInt(values.length))) : null;
  return [intervals, { status: !intervals.length || !values.length ? "NOT_APPLICABLE" : values.length === intervals.length ? "COMPLETE" : "PARTIAL", eligiblePairs: values.length, unavailablePairs: intervals.length - values.length,
    histogram, minimumSeconds: sorted.length ? out(sorted[0]) : null, maximumSeconds: sorted.length ? out(sorted[sorted.length - 1]) : null, meanSeconds: mean && out(mean),
    populationVarianceSecondsSquared: variance && out(variance), missingPrimaryPtsOrdinals: missing, repeatedPrimaryPtsGroups: [...groups.values()].filter(v => v.length > 1), decreasingPairs: decreasing }];
}

/** The complete report recomputed from retained observations, native frames and stills alone; mirrors video_window.build_report exactly. */
export function rebuildVideoWindowReport(config: unknown, header: Buffer, probeBytes: Buffer, census: Buffer, extract: Buffer, raws: readonly Buffer[], pngs: readonly Buffer[]): VideoWindowReport {
  const cfg = config as Row;
  if (!cfg || Object.keys(cfg).sort().join() !== "decoder,input,methodSourceSha256,policy,schema" || cfg.schema !== "forensic-video-window-inspection-input/v1" || !same(cfg.decoder, DECODER) || typeof cfg.methodSourceSha256 !== "string" || !/^[a-f0-9]{64}$/.test(cfg.methodSourceSha256)) return invalid("Video window configuration differs.");
  const policy = parseVideoWindowParameters(cfg.policy), headerValue = parseAudioRetainedJson(header, L.maxHeaderBytes) as Row, plan = headerPlan(headerValue, policy), end = plan.endExclusive;
  const c = parseRows(census, "census", plan, L.maxCensusLogBytes);
  if (c.rows.length !== end) return invalid("The census does not cover decoder-output ordinals 0 through the window end exactly.");
  const probeValue = parseAudioRetainedJson(probeBytes, L.maxProbeBytes) as Row, records = (probeValue?.frames ?? []) as Row[];
  if (!probeValue || typeof probeValue !== "object" || Object.keys(probeValue).some(k => k !== "frames") || !Array.isArray(records) || records.length > end + 2 * L.probePacketMargin || records.length < end
    || records.some(f => !f || typeof f !== "object" || f.media_type !== "video" || f.stream_index !== policy.streamIndex)) return invalid("Frame probe does not enumerate the selected stream's decoded prefix.");
  const probe = records.slice(0, end);
  probe.forEach((p, n) => {
    const r = c.rows[n], interlace = p.interlaced_frame === 0 ? "P" : p.top_field_first === 1 ? "T" : "B", best = tick(p.best_effort_timestamp);
    if (p.pix_fmt !== plan.pixelFormat || p.width !== plan.width || p.height !== plan.height || (p.pict_type ?? "?") !== r.pictureType || (p.key_frame !== 0 && p.key_frame !== 1) || (p.key_frame === 1) !== r.keyFrame
      || interlace !== r.interlace || best !== null && best !== r.pts) invalid(`FFprobe record ${n} and census ordinal ${n} describe different decoded frames.`);
  });
  const x = parseRows(extract, "extract", plan, L.maxExtractLogBytes);
  if (!same(x.base, c.base) || !same(x.rows, c.rows)) return invalid("The extraction decode did not reproduce the census.");
  const first = policy.startOrdinal, count = policy.frameCount, size = plan.rawByteLengthPerFrame;
  if (raws.length !== count || pngs.length !== count) return invalid("Retained frame or still count differs from the window.");
  const tb = q(BigInt(plan.streamTimeBase.numerator), BigInt(plan.streamTimeBase.denominator)), origin = tick(probe[0].pts), [pw, ph] = previewDimensions(plan.width, plan.height);
  const frames: VideoWindowFrame[] = [], previews: VideoWindowPreview[] = [], groups = new Map<string, number[]>();
  raws.forEach((data, i) => {
    const n = first + i, r = c.rows[n], p = probe[n];
    if (data.length !== size || adler(data) !== r.checksum) invalid(`Retained native frame ${videoWindowFrameName(i)} is not census decoder-output ordinal ${n}.`);
    let offset = 0; plan.planes.forEach((plane, k) => { const length = plane.bytesPerRow * plane.rows; if (adler(data.subarray(offset, offset + length)) !== r.planeChecksums[k]) invalid(`Retained native frame ${videoWindowFrameName(i)} plane ${k} differs from census ordinal ${n}.`); offset += length; });
    const digest = H(data), group = groups.get(digest);
    if (group && !data.equals(raws[group[0]])) invalid("Equal SHA-256 without equal bytes.");
    groups.set(digest, [...(group ?? []), i]);
    const pts = tick(p.pts);
    frames.push({ outputOrdinal: n, selectedIndex: i, basename: videoWindowFrameName(i), sha256: digest, byteLength: size, adler32: r.checksum, planeAdler32: r.planeChecksums, pictureType: r.pictureType, keyFrame: r.keyFrame,
      interlace: r.interlace as VideoWindowFrame["interlace"], sampleAspectRatio: r.sar, rawPts: pts, bestEffortTimestamp: tick(p.best_effort_timestamp), pktDts: tick(p.pkt_dts), probeDuration: tick(p.duration),
      filterPts: r.pts, filterDuration: r.duration, presentationTime: pts === null ? null : out(qmul(q(BigInt(pts)), tb)),
      sourceRelativeTime: pts === null || origin === null ? null : out(qmul(q(BigInt(pts) - BigInt(origin)), tb)), timestampStatus: pts !== null ? "AVAILABLE" : "UNKNOWN", timestampReason: pts !== null ? null : VIDEO_WINDOW_MISSING_PTS });
    const [w, h] = inspectPng(pngs[i]); if (w !== pw || h !== ph) invalid("Preview geometry differs from the fixed conversion.");
    previews.push({ outputOrdinal: n, selectedIndex: i, nativeSha256: digest, ...record(videoWindowPreviewName(i), pngs[i]), width: w, height: h, conversion: "ffmpeg-native-to-rgb24-png/v1", ffmpegSha256: DECODER.ffmpegSha256, displayOnly: true });
  });
  const [adjacentIntervals, cadenceSummary] = windowTiming(frames, tb), keys = c.rows.flatMap((r, n) => r.keyFrame ? [n] : []), types: Record<string, number> = {};
  for (const r of c.rows) types[r.pictureType] = (types[r.pictureType] ?? 0) + 1;
  const atOrBefore = keys.filter(n => n <= first), json = (v: unknown) => Buffer.from(JSON.stringify(v)); // video_window.encoded: compact, unescaped
  const report: VideoWindowReport = { schema: "forensic-video-window-inspection/v1", method: VIDEO_WINDOW_METHOD, methodSourceSha256: cfg.methodSourceSha256 as string, applicability: "APPLICABLE",
    scientificStatus: VIDEO_WINDOW_SCIENTIFIC_STATUS, input: cfg.input as VideoWindowReport["input"], policy, decoder: { ...DECODER }, declarations: declarations(headerValue, policy),
    native: { ...plan, filterTimeBase: c.base.timeBase, filterFrameRate: c.base.frameRate }, strategy: { ...VIDEO_WINDOW_STRATEGY },
    census: { decodedPrefixFrames: c.rows.length, firstOrdinal: 0, lastOrdinal: c.rows.length - 1, frameChecksumsSha256: H(json(c.rows.map(r => r.checksum))),
      planeChecksumsSha256: H(json(c.rows.map(r => r.planeChecksums))), filterPtsSha256: H(json(c.rows.map(r => r.pts))), pictureTypeCounts: types, keyFrameCount: keys.length,
      lastKeyFrameAtOrBeforeStart: atOrBefore.length ? atOrBefore[atOrBefore.length - 1] : null, extractionReproducedCensus: true, endOfStream: "NOT_OBSERVED" },
    probe: { packetReadLimit: end + L.probePacketMargin, frameRecords: records.length, joinedFrames: probe.length, join: "pict_type,key_frame,field-order,geometry,best-effort-equals-filter-pts-when-available" },
    coverage: { requestedStartOrdinal: first, requestedFrameCount: count, actualFirstOrdinal: first, actualLastOrdinal: first + count - 1, actualFrameCount: count, selectionComplete: true, contiguous: true,
      decodedPrefixNotInspected: first ? [0, first - 1] : null, outsideSelection: "uninspected", sourceEndOfStream: "UNKNOWN" },
    frames, previews,
    timing: { streamTimeBase: plan.streamTimeBase, sourceFirstRawPts: origin, primaryClock: "ffprobe-frame-pts", adjacentIntervals, cadenceSummary, prefix: prefixTiming(probe), captureTime: "UNKNOWN" },
    duplicateGroups: [...groups.entries()].filter(([, v]) => v.length > 1).map(([nativeSha256, v]) => ({ nativeSha256, ordinals: v.map(i => first + i) })),
    retained: { header: record(N.header, header), frameProbe: record(N.frameProbe, probeBytes), censusLog: record(N.censusLog, census), extractLog: record(N.extractLog, extract) },
    inferences: { ...VIDEO_WINDOW_INFERENCES } as Record<string, "UNKNOWN">, limits: { ...L }, limitations: [...VIDEO_WINDOW_LIMITATIONS] };
  return report;
}

/** The findings analyzers.py publishes for this report, in order. */
export function videoWindowFindings(report: VideoWindowReport): Finding[] {
  const p = report.policy, scope = { sourceSha256: report.input.sha256, streamIndex: p.streamIndex, startOrdinal: p.startOrdinal, frameCount: p.frameCount }, t = report.timing;
  const finding = (name: string, value: unknown, kind: Finding["kind"] = "observation", unit: string | null = null, limitations: string[] = []): Finding =>
    ({ id: name, kind, name, value: value as ForensicJson, unit, method: VIDEO_WINDOW_METHOD, scope: { ...scope }, supportingEvidence: [], contradictingEvidence: [], limitations });
  const ambiguity = Object.fromEntries((["missingPrimaryPts", "missingPacketDts", "missingBestEffortTimestamp", "repeatedPrimaryPts", "decreasingPrimaryPts"] as const).map(k => [k, t.prefix[k].count]));
  return [finding("video-window-selected-frame-count", p.frameCount, "measurement", "count"), finding("video-window-decoded-prefix-frames", report.census.decodedPrefixFrames, "measurement", "count"),
    finding("video-window-native-frames", report.frames.map(f => ({ outputOrdinal: f.outputOrdinal, sha256: f.sha256, adler32: f.adler32 }))),
    finding("video-window-eligible-adjacent-pairs", t.cadenceSummary.eligiblePairs, "measurement", "count"), finding("video-window-cadence-status", t.cadenceSummary.status),
    finding("video-window-native-equal-groups", report.duplicateGroups.length, "measurement", "count"),
    finding("video-window-prefix-timestamp-ambiguity", ambiguity, "observation", null, ["Missing, repeated or decreasing timestamps occur legitimately and do not establish missing, deleted or inserted frames."]),
    ...Object.keys(VIDEO_WINDOW_INFERENCES).map(key => finding("video-window-" + key, "UNKNOWN", "unknown"))];
}
/** The exact six-command recipe (video_window.py argument builders), with the Runner's normalized placeholders. */
export function videoWindowCommandArguments(report: VideoWindowReport): string[][] {
  const p = report.policy, n = report.native, end = p.startOrdinal + p.frameCount, k = p.frameCount, [pw, ph] = previewDimensions(n.width, n.height);
  const probe = ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-max_pixels", "4194304", "-protocol_whitelist", "file,pipe"];
  const decode = ["-nostdin", "-hide_banner", "-nostats", "-y", "-v", "info", "-xerror", "-err_detect", "explode", "-max_alloc", "67108864", "-max_pixels", "4194304", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1",
    "-copyts", "-noautorotate", "-noauto_conversion_filters", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-map", `0:${p.streamIndex}`, "-an", "-sn", "-dn"];
  return [[...probe, "-show_format", "-show_streams", "-of", "json", "{source}"],
    [...probe, "-select_streams", String(p.streamIndex), "-read_intervals", `%+#${end + L.probePacketMargin}`, "-show_frames", "-show_entries", "frame=media_type,stream_index,key_frame,pts,pkt_dts,best_effort_timestamp,duration,pict_type,width,height,pix_fmt,interlaced_frame,top_field_first", "-of", "json=compact=1", "{source}"],
    [...decode, "-vf", `trim=end_frame=${end},showinfo@census`, "-fps_mode", "passthrough", "-f", "null", "-"],
    [...decode, "-vf", `trim=end_frame=${end},showinfo@extract,select=between(n\\,${p.startOrdinal}\\,${end - 1})`, "-frames:v", String(k), "-fps_mode", "passthrough", "-c:v", "rawvideo", "-threads:v", "1", "-pix_fmt", `+${n.pixelFormat}`, "-f", "image2", "-start_number", "0", "{outputs}/frame-%03d.raw"],
    ["-nostdin", "-hide_banner", "-y", "-v", "error", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-f", "image2", "-c:v", "rawvideo", "-pixel_format", n.pixelFormat, "-video_size", `${n.width}x${n.height}`,
      "-framerate", "1", "-start_number", "0", "-start_number_range", "1", "-pattern_type", "sequence", "-i", "{outputs}/frame-%03d.raw", "-an", "-sn", "-dn", "-vf", `scale=${pw}:${ph}:flags=bilinear,setsar=1,format=rgb24`,
      "-frames:v", String(k), "-fps_mode", "passthrough", "-c:v", "png", "-threads:v", "1", "-pix_fmt", "rgb24", "-f", "image2", "-start_number", "0", "{outputs}/preview-%03d.png"],
    ["-I", "-B", "-S", "{tool-script}", "{source:0}", "{source:1}", "{source:2}", "{source:3}", "{source:4}", "{source}", ...Array.from({ length: 2 * k - 1 }, (_, i) => `{source:${i + 5}}`)]];
}
function execution(spec: ExperimentSpec, report: VideoWindowReport, value: unknown): void {
  const e = value as ForensicJsonObject | null;
  if (!e || e.isolation !== "landlock-seccomp-cgroup/v1" || e.network !== "denied" || e.error !== null || !same(e.resources, spec.resources) || !Array.isArray(e.commands) || e.commands.length !== 6) return invalid("Video window requires its exact settled pinned CPU command records.");
  const args = videoWindowCommandArguments(report), caps = [L.maxHeaderBytes, L.maxProbeBytes, L.maxCensusLogBytes, Math.max(report.native.rawByteLengthPerFrame, L.maxExtractLogBytes), L.maxPreviewBytes, L.maxReportBytes];
  for (const [i, command] of (e.commands as ForensicJsonObject[]).entries()) {
    const tool = ["ffprobe", "ffprobe", "ffmpeg", "ffmpeg", "ffmpeg", "video_window"][i], number = String(i + 1).padStart(2, "0");
    const exe = i < 2 ? DECODER.ffprobeSha256 : i < 5 ? DECODER.ffmpegSha256 : AUDIO_INSPECTION_PYTHON_SHA256, version = i < 2 ? DECODER.ffprobeVersionFirstLine : i < 5 ? DECODER.ffmpegVersionFirstLine : VIDEO_WINDOW_VERSION_OUTPUT;
    if (command.tool !== tool || command.returnCode !== 0 || command.stdout !== `command-${number}.stdout` || command.stderr !== `command-${number}.stderr` || !same(command.arguments, args[i]) || command.fileByteCap !== caps[i]
      || command.executableSha256 !== exe || typeof command.versionOutput !== "string" || command.versionOutput.split("\n")[0] !== version || i === 5 && command.scriptSha256 !== report.methodSourceSha256) return invalid("Video window command order, exact recipe, pins or terminal outcome differ.");
  }
}

async function validate(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings?: readonly Finding[], limitations?: readonly string[]) {
  if (spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "video-window-inspection" || spec.analyzer.version !== "1" || !same(spec.resources, CPU) || spec.inputs.length !== 1) return invalid("Video window inspection requires one immutable original and its fixed CPU profile.");
  const policy = parseVideoWindowParameters(spec.parameters), k = policy.frameCount, closure = 14 + 2 * k;
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  if (outputs.length !== closure || ds.length !== closure || new Set(outputs.map(a => a.id)).size !== closure) return invalid("Video window output closure differs from its exact analyzer revision.");
  async function retained(name: string, role: ArtifactRef["role"] = "analysis-report", parent?: ArtifactRef, maximum: number = L.maxReportBytes): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
    const matches = ds.filter(d => d.outputName === name); if (matches.length !== 1) return invalid("Video window output lacks a unique adopted derivation."); const d = matches[0], artifact = d.output;
    if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256
      || !same(d.parents, parent ? [parent] : spec.inputs.map(i => i.artifact)) || artifact.role !== role || artifact.storage !== "derived" || !outputs.some(o => same(o, artifact))) return invalid("Video window output identity, parentage or role differs.");
    return { artifact, bytes: Buffer.from(await readArtifactBytes(artifact, maximum)) };
  }
  const recorded = await retained(N.report), report = parseAudioRetainedJson(recorded.bytes, L.maxReportBytes) as VideoWindowReport, input = spec.inputs[0];
  if (!report || typeof report !== "object" || !same(policy, report.policy) || input.role !== "source" || input.ordinal !== 0 || input.artifact.storage !== "originals"
    || !same(report.input, { evidenceId: input.evidenceId, sha256: input.artifact.sha256, byteLength: input.artifact.byteLength })) return invalid("Video window report differs from its frozen source and policy.");
  execution(spec, report, actualExecution);
  const config = await retained(N.config), header = await retained(N.header, "analysis-report", undefined, L.maxHeaderBytes), probe = await retained(N.frameProbe, "analysis-report", undefined, L.maxProbeBytes);
  const census = await retained(N.censusLog, "analysis-report", undefined, L.maxCensusLogBytes), extract = await retained(N.extractLog, "analysis-report", undefined, L.maxExtractLogBytes);
  const natives: ArtifactRef[] = [], raws: Buffer[] = [], displays: ArtifactRef[] = [], pngs: Buffer[] = [];
  for (let i = 0; i < k; i++) {
    const raw = await retained(videoWindowFrameName(i), "native-decoded", undefined, L.maxNativeBytes); natives.push(raw.artifact); raws.push(raw.bytes);
    const png = await retained(videoWindowPreviewName(i), "display-proxy", raw.artifact, L.maxPreviewBytes); displays.push(png.artifact); pngs.push(png.bytes);
  }
  const configValue = parseAudioRetainedJson(config.bytes, L.maxConfigBytes) as Row;
  if (!same(configValue, { schema: "forensic-video-window-inspection-input/v1", input: report.input, policy: spec.parameters, decoder: DECODER, methodSourceSha256: report.methodSourceSha256 })) return invalid("Retained video window configuration differs from its exact source and decoder pins.");
  if (!same(report, rebuildVideoWindowReport(configValue, header.bytes, probe.bytes, census.bytes, extract.bytes, raws, pngs))) return invalid("Video window report does not recompute from the retained census, probe, extraction, native frames and stills.");
  const stdout = await retained("command-06.stdout"); if (!same(parseAudioRetainedJson(stdout.bytes, L.maxReportBytes), report)) return invalid("Video window report differs from the owned child's actual stdout.");
  const probeErrors = await retained("command-02.stderr"); if (probeErrors.bytes.length) return invalid("A completed video window cannot carry FFprobe decoding errors.");
  for (let i = 1; i <= 6; i++) for (const extension of ["stdout", "stderr"]) await retained(`command-${String(i).padStart(2, "0")}.${extension}`, "analysis-report", undefined, i === 2 && extension === "stdout" ? L.maxProbeBytes : i >= 3 && i <= 4 && extension === "stderr" ? L.maxCensusLogBytes : L.maxReportBytes);
  if (findings && !same(findings, videoWindowFindings(report)) || limitations && !same(limitations, VIDEO_WINDOW_LIMITATIONS)) return invalid("Published video window findings or limitations differ from the exact report.");
  if (outputs.reduce((s, a) => s + a.byteLength, 0) > spec.resources.scratchBytes) return invalid("Video window outputs exceed the unchanged scratch admission.");
  return { report, artifact: recorded.artifact, natives, displays };
}
export async function validateVideoWindowOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings?: readonly Finding[], limitations?: readonly string[]): Promise<void> { await validate(spec, attemptId, outputs, actualExecution, findings, limitations); }

/** The source's latest complete video-navigation receipt on the same stream and how its provisional enumeration relates to the measured ordinals. */
async function navigationAgreement(caseId: string, evidenceId: string, report: VideoWindowReport): Promise<VideoWindowNavigationAgreement | null> {
  const { readVideoNavigation } = await import("./video-navigation-read-server");
  const candidates = listCaseReceipts(caseId).filter(r => r.analyzer.id === "video-navigation" && r.completion === "complete").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  for (const candidate of candidates) {
    const spec = getExperimentSpec(candidate.experimentId);
    if (!spec || spec.inputs[0]?.evidenceId !== evidenceId) continue;
    const view = await readVideoNavigation(candidate.id, caseId), index = view.sourceIndex;
    if (!view.report || !index || index.streamIndex !== report.policy.streamIndex) continue;
    const frames = report.frames.map(f => {
      const row = index.frames.find(x => x.indexOrdinal === f.outputOrdinal) ?? null;
      return { outputOrdinal: f.outputOrdinal, indexed: !!row, rawPtsAgrees: row && f.rawPts !== null ? row.rawPts === f.rawPts : null, pictureTypeAgrees: row ? row.pictureType === f.pictureType : null, keyFrameAgrees: row ? row.keyFrame === f.keyFrame : null };
    });
    return { receiptId: candidate.id, receiptSha256: candidate.receiptSha256, indexedFrameCount: index.frameCount, sourceOriginPts: view.report.clockMapping.sourceOriginPts,
      originAgrees: report.timing.sourceFirstRawPts === view.report.clockMapping.sourceOriginPts, timeBaseAgrees: same(view.report.clockMapping.sourceTimeBase, report.timing.streamTimeBase), frames };
  }
  return null;
}
export async function readVideoWindowInspection(receiptId: string, caseId: string): Promise<VideoWindowView> {
  const stored = getForensicReceipt(receiptId); if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "video-window-inspection") throw new ForensicError("Video window receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), saved = getExperimentSpec(receipt.experimentId); if (!saved) return invalid("Video window receipt lacks its frozen source experiment.");
  const specification = parseExperimentSpec(saved), attempt = getAttempt(receipt.attemptId), evidence = getEvidence(specification.inputs[0]?.evidenceId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256
    || !same(receipt.inputs, specification.inputs.map(i => i.artifact)) || specification.inputs.length !== 1 || !attempt || attempt.experimentId !== specification.id || !evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Video window receipt differs from its source, specification or attempt.");
  parseVideoWindowParameters(specification.parameters);
  const base = { schema: "forensic-video-window-view/v1" as const, evidence, specification, receipt };
  if (receipt.completion !== "complete") {
    if (receipt.findings.length !== 0 && !workerFailureNoticeOf(receipt)) return invalid("A failed video window inspection cannot publish observations.");
    return { ...base, report: null, reportArtifact: null, natives: [], previews: [], navigation: null };
  }
  const checked = await validate(specification, receipt.attemptId, receipt.outputs, receipt.execution.service, receipt.findings, receipt.limitations);
  return { ...base, report: checked.report, reportArtifact: { ...checked.artifact, url: `/api/forensics/artifacts/${checked.artifact.id}?caseId=${caseId}` }, natives: checked.natives,
    previews: checked.report.previews.map((p, i) => ({ ...p, artifact: checked.displays[i], url: `/api/forensics/artifacts/${checked.displays[i].id}?caseId=${caseId}&display=png` })),
    navigation: await navigationAgreement(caseId, evidence.id, checked.report) };
}
