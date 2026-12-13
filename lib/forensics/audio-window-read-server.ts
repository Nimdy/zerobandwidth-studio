import "server-only";
import { createHash } from "node:crypto";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type Finding, type ForensicJson, type ForensicJsonObject } from "./contracts";
import { getAttempt, getEvidence, getExperimentSpec, getForensicReceipt, listCaseDerivations, listCaseReceipts } from "./store";
import { readArtifactBytes } from "./storage";
import { workerFailureNoticeOf } from "./failure-reasons";
import { AUDIO_INSPECTION_PYTHON_SHA256, sameAudioInspectionValue as same } from "./audio-types";
import { parseAudioRetainedJson } from "./audio-read-server";
import type { AudioWindowNavigationAgreement, AudioWindowView } from "./audio-window-view-types";
import { AUDIO_WINDOW_INFERENCES, AUDIO_WINDOW_LIMITATIONS, AUDIO_WINDOW_LIMITS as L, AUDIO_WINDOW_METHOD, AUDIO_WINDOW_NAMES as N, AUDIO_WINDOW_SCIENTIFIC_STATUS,
  AUDIO_WINDOW_STRATEGY, AUDIO_WINDOW_VERSION_OUTPUT, parseAudioWindowParameters, type AudioWindowChannel, type AudioWindowNative, type AudioWindowParameters, type AudioWindowRational, type AudioWindowReport } from "./audio-window-types";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "audio-window-report-integrity"); };
const CPU = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const DECODER = { ffmpegSha256: "dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88", ffprobeSha256: "94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c",
  ffmpegVersionFirstLine: "ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers", ffprobeVersionFirstLine: "ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers", byteOrder: "little-endian" } as const;
const PCM: Record<string, [AudioWindowNative["nativeSampleFormat"], AudioWindowNative["storedSampleFormat"], 16 | 32, bigint, number]> = {
  pcm_s16le: ["s16", "s16le", 16, BigInt(32768), 16], pcm_s24le: ["s32", "s32le", 32, BigInt(2147483648), 24], pcm_s32le: ["s32", "s32le", 32, BigInt(2147483648), 32] };
const H = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
type Row = Record<string, unknown>;

function gcd(a: bigint, b: bigint): bigint { a = a < BigInt(0) ? -a : a; b = b < BigInt(0) ? -b : b; while (b) [a, b] = [b, a % b]; return a; }
function rational(n: bigint | number, d: bigint | number = 1): AudioWindowRational { const x = BigInt(n), y = BigInt(d), g = gcd(x, y) || BigInt(1); return { numerator: String(x / g), denominator: String(y / g) }; }
/** Seed-zero Adler-32, as ashowinfo writes it; an execution-consistency check, never an identity. */
function adler(bytes: Uint8Array): string {
  let a = 0, b = 0;
  for (let i = 0; i < bytes.length;) { const end = Math.min(bytes.length, i + 5552); while (i < end) { a += bytes[i++]; b += a; } a %= 65521; b %= 65521; }
  return (((b << 16) | a) >>> 0).toString(16).padStart(8, "0").toUpperCase();
}
function layout(v: unknown): string | null {
  if (v === undefined || v === null || v === "unknown" || /^[0-9]+ channels?$/.test(String(v))) return null;
  if (typeof v !== "string" || !v.length || v.length > 256 || !/^[A-Za-z0-9 ().+_-]+$/.test(v)) return invalid("Invalid native channel layout.");
  return v;
}
const ROW = /\[ashowinfo@(census|extract) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[ ?([0-9A-Fa-f ]*?) ?\]/;
const SOURCE = /\[graph_[^\]]+\]\s+tb:([0-9]+)\/([0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)/;
interface Frame { count: number; checksum: string; pts: string | null }

/** Native-side plan from the retained ffprobe header; mirrors audio_window.header_plan. */
function headerPlan(header: Row, policy: AudioWindowParameters): AudioWindowNative {
  const streams = header.streams as Row[] | undefined;
  if (!Array.isArray(streams) || streams.length > 64) return invalid("Unbounded or missing stream inventory.");
  const audio = streams.filter(s => s && s.index === policy.streamIndex && s.codec_type === "audio"), fmt = (header.format ?? {}) as Row;
  if (audio.length !== 1) return invalid("Selected absolute stream is not exactly one audio stream.");
  const a = audio[0], spec = PCM[String(a.codec_name)];
  if (!spec || fmt.format_name !== "wav" || a.sample_fmt !== spec[0] || typeof a.sample_rate !== "string" || !/^[1-9][0-9]*$/.test(a.sample_rate) || a.bits_per_sample !== spec[4]) return invalid("Retained header is not an accepted PCM RIFF/WAVE stream.");
  const rate = Number(a.sample_rate), channels = a.channels;
  if (rate > L.maxSampleRate || !Number.isSafeInteger(channels) || (channels as number) < 1 || (channels as number) > L.maxChannels) return invalid("Retained header is outside the fixed PCM domain.");
  return { sourcePcmCodec: a.codec_name as AudioWindowNative["sourcePcmCodec"], nativeSampleFormat: spec[0], storedSampleFormat: spec[1], scalarBits: spec[2], scaleDenominator: String(spec[3]),
    sampleRate: rate, channelCount: channels as number, channelLayout: layout(a.channel_layout), channelOrder: "native-decoder-order", byteOrder: "little-endian" };
}
function declarations(header: Row, policy: AudioWindowParameters) {
  const a = (header.streams as Row[]).find(s => s.index === policy.streamIndex)!, fmt = (header.format ?? {}) as Row;
  const text = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 256 ? v : null;
  const tick = (v: unknown) => Number.isSafeInteger(v) || typeof v === "string" ? v as string | number : null;
  return { containerFormat: text(fmt.format_name), codecName: text(a.codec_name), sampleFormat: text(a.sample_fmt), sampleRate: text(a.sample_rate), channels: Number.isSafeInteger(a.channels) ? a.channels as number : null,
    channelLayout: text(a.channel_layout), bitsPerSample: Number.isSafeInteger(a.bits_per_sample) ? a.bits_per_sample as number : null, timeBase: text(a.time_base), startPts: tick(a.start_pts), durationTs: tick(a.duration_ts), formatDuration: text(fmt.duration) };
}
function rows(bytes: Buffer, which: "census" | "extract", native: AudioWindowNative, maximum: number) {
  if (bytes.length < 1 || bytes.length > maximum) return invalid("Missing or oversized decoder observations.");
  let text: string; try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return invalid("Decoder observations are not UTF-8."); }
  const out: Frame[] = [], sources: RegExpExecArray[] = [];
  for (const line of text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/)) { // Python str.splitlines
    const source = SOURCE.exec(line); if (source) sources.push(source);
    const row = ROW.exec(line); if (!row || row[1] !== which) continue;
    if (out.length >= L.maxCensusFrames || Number(row[2]) !== out.length || row[4] !== native.nativeSampleFormat || Number(row[5]) !== native.channelCount || Number(row[7]) !== native.sampleRate || layout(row[6]) !== native.channelLayout) return invalid("Native frame census differs from the PCM domain or is not consecutive.");
    const planes = row[10].split(/\s+/).filter(Boolean);
    if (planes.length !== 1 || planes[0] !== row[9].toUpperCase() && planes[0] !== row[9]) return invalid("Packed PCM frame has other than one plane checksum.");
    const count = Number(row[8]); if (!Number.isSafeInteger(count) || count < 1 || count > L.maxNativeFrameSamples) return invalid("Native frame sample count is outside its bound.");
    out.push({ count, checksum: row[9].toUpperCase(), pts: /^-?[0-9]+$/.test(row[3]) ? row[3] : null });
  }
  if (!out.length || sources.length !== 1 || sources[0][3] !== native.nativeSampleFormat || Number(sources[0][4]) !== native.sampleRate || layout(sources[0][5]) !== native.channelLayout) return invalid("Decoder buffer source is ambiguous or differs from the PCM domain.");
  return { rows: out, timeBase: rational(BigInt(sources[0][1]), BigInt(sources[0][2])) };
}
function measure(selected: Buffer, native: AudioWindowNative, policy: AudioWindowParameters): AudioWindowChannel[] {
  const n = policy.sampleCount, c = native.channelCount, width = native.scalarBits / 8, d = BigInt(native.scaleDenominator), zero = BigInt(0);
  const out: AudioWindowChannel[] = [];
  for (let channel = 0; channel < c; channel++) {
    const q: bigint[] = [];
    for (let i = 0; i < n; i++) { const offset = (i * c + channel) * width; q.push(BigInt(width === 2 ? selected.readInt16LE(offset) : selected.readInt32LE(offset))); }
    let low = q[0], high = q[0], sum = zero, squares = zero, zeros = 0, minimumCodes = 0, maximumCodes = 0;
    for (const v of q) { if (v < low) low = v; if (v > high) high = v; sum += v; squares += v * v; if (v === zero) zeros++; if (v === -d) minimumCodes++; if (v === d - BigInt(1)) maximumCodes++; }
    const runs: AudioWindowChannel["zeroRuns"]["firstLocations"] = []; let runCount = 0, longest = 0;
    for (let i = 0; i < n;) { if (q[i] !== zero) { i++; continue; } const begin = i; while (i < n && q[i] === zero) i++; runCount++; longest = Math.max(longest, i - begin);
      if (runs.length < L.maxRunLocations) runs.push({ startSampleOrdinal: policy.startSample + begin, sampleCount: i - begin, openAtWindowStart: begin === 0, openAtWindowEnd: i === n }); }
    const abs = (v: bigint) => v < zero ? -v : v; let step = zero;
    for (let i = 0; i < n - 1; i++) { const s = abs(q[i + 1] - q[i]); if (s > step) step = s; }
    const where: number[] = []; for (let i = 0; i < n - 1; i++) if (abs(q[i + 1] - q[i]) === step) where.push(i);
    const meanSquare = rational(squares, BigInt(n) * d * d);
    out.push({ channelIndex: channel, sampleCount: n, scaleDenominator: String(d), minimumQ: String(low), maximumQ: String(high), sumQ: String(sum), sumSquaresQ: String(squares), zeroCount: zeros,
      zeroFraction: rational(zeros, n), peakExact: rational(-low > high ? -low : high, d), meanExact: rational(sum, BigInt(n) * d), meanSquareExact: meanSquare,
      rmsApprox: Math.sqrt(Number(meanSquare.numerator) / Number(meanSquare.denominator)), rmsInterpretation: "square root of the exact normalized mean square; not an acoustic level",
      digitalLimits: { integerMinimumCodeCount: minimumCodes, integerMaximumCodeCount: maximumCodes },
      maximumStep: { pairCount: n - 1, maximumQ: String(step), maximumExact: rational(step, d), occurrenceCount: where.length,
        firstLocations: where.slice(0, L.maxStepLocations).map(k => ({ fromSampleOrdinal: policy.startSample + k, toSampleOrdinal: policy.startSample + k + 1 })), locationsTruncated: where.length > L.maxStepLocations },
      zeroRuns: { count: runCount, longestSampleCount: longest, firstLocations: runs, locationsTruncated: runCount > runs.length } });
  }
  return out;
}
function wavBytes(selected: Buffer, native: AudioWindowNative, count: number): Buffer {
  const block = native.channelCount * native.scalarBits / 8, h = Buffer.alloc(80);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(72 + selected.length, 4); h.write("WAVEfmt ", 8, "ascii"); h.writeUInt32LE(40, 16); h.writeUInt16LE(65534, 20); h.writeUInt16LE(native.channelCount, 22);
  h.writeUInt32LE(native.sampleRate, 24); h.writeUInt32LE(native.sampleRate * block, 28); h.writeUInt16LE(block, 32); h.writeUInt16LE(native.scalarBits, 34); h.writeUInt16LE(22, 36); h.writeUInt16LE(native.scalarBits, 38);
  h.writeUInt32LE(0, 40); Buffer.from("0100000000001000800000aa00389b71", "hex").copy(h, 44); h.write("fact", 60, "ascii"); h.writeUInt32LE(4, 64); h.writeUInt32LE(count, 68); h.write("data", 72, "ascii"); h.writeUInt32LE(selected.length, 76);
  return Buffer.concat([h, selected]);
}
const record = (basename: string, bytes: Buffer) => ({ basename, sha256: H(bytes), byteLength: bytes.length });

/** The complete report recomputed from retained observations alone; mirrors audio_window.build_report exactly. */
export function rebuildAudioWindowReport(config: unknown, header: Buffer, census: Buffer, digest: Buffer, extract: Buffer, covering: Buffer): { report: AudioWindowReport; selected: Buffer; wav: Buffer } {
  const cfg = config as Row;
  if (!cfg || Object.keys(cfg).sort().join() !== "decoder,input,methodSourceSha256,policy,schema" || cfg.schema !== "forensic-audio-window-inspection-input/v1" || !same(cfg.decoder, DECODER) || typeof cfg.methodSourceSha256 !== "string" || !/^[a-f0-9]{64}$/.test(cfg.methodSourceSha256)) return invalid("Audio window configuration differs.");
  const policy = parseAudioWindowParameters(cfg.policy), headerValue = parseAudioRetainedJson(header, L.maxHeaderBytes) as Row, native = headerPlan(headerValue, policy);
  const c = rows(census, "census", native, L.maxCensusLogBytes), total = c.rows.reduce((s, r) => s + r.count, 0);
  const start = policy.startSample, end = start + policy.sampleCount;
  if (total > L.maxDecodedSampleFrames || end > total) return invalid("Requested samples do not exist in the census.");
  let first = -1, last = -1, position = 0, coveringFirstSample = 0;
  for (const [i, r] of c.rows.entries()) { if (first < 0 && position + r.count > start) { first = i; coveringFirstSample = position; } if (position + r.count >= end) { last = i; break; } position += r.count; }
  const expected = c.rows.slice(first, last + 1), coveringCount = expected.reduce((s, r) => s + r.count, 0), stride = native.channelCount * native.scalarBits / 8;
  if (coveringCount > L.maxCoveringSampleFrames || !/^SHA256=[0-9a-f]{64}\n$/.test(digest.toString("latin1"))) return invalid("Covering frames or whole-stream digest exceed their contract.");
  const x = rows(extract, "extract", native, L.maxExtractLogBytes);
  if (!same(x.timeBase, c.timeBase) || x.rows.length !== expected.length || x.rows.some((r, i) => r.count !== expected[i].count || r.checksum !== expected[i].checksum || r.pts !== expected[i].pts)) return invalid("Extracted frames are not the census frames that cover the window.");
  if (covering.length !== coveringCount * stride || covering.length > L.maxCoveringBytes) return invalid("Covering PCM length differs from the census frames.");
  const frames: AudioWindowReport["frames"] = []; let offset = 0, sample = coveringFirstSample;
  for (const [i, r] of expected.entries()) {
    const length = r.count * stride; if (adler(covering.subarray(offset, offset + length)) !== r.checksum) return invalid("Covering PCM differs from its census frame checksum.");
    frames.push({ frameOrdinal: first + i, firstSampleOrdinal: sample, sampleCount: r.count, nativeChecksum: r.checksum, pts: r.pts, coveringByteOffset: offset, coveringByteLength: length }); offset += length; sample += r.count;
  }
  const inner = start - coveringFirstSample, selected = Buffer.from(covering.subarray(inner * stride, (inner + policy.sampleCount) * stride));
  if (selected.length !== policy.sampleCount * stride || selected.length > L.maxSelectedBytes) return invalid("Selection is incomplete.");
  const parts: AudioWindowReport["selectionMap"] = []; let written = 0;
  for (const f of frames) { const left = Math.max(start, f.firstSampleOrdinal), right = Math.min(end, f.firstSampleOrdinal + f.sampleCount);
    if (left < right) { parts.push({ sourceFrameOrdinal: f.frameOrdinal, firstSelectedSampleOrdinal: left, offsetInSourceFrame: left - f.firstSampleOrdinal, sampleCount: right - left, selectedByteOffset: written, byteLength: (right - left) * stride }); written += (right - left) * stride; } }
  const wav = wavBytes(selected, native, policy.sampleCount); if (wav.length > L.maxPreviewBytes) return invalid("Display WAV exceeds its bound.");
  const report: AudioWindowReport = { schema: "forensic-audio-window-inspection/v1", method: AUDIO_WINDOW_METHOD, methodSourceSha256: cfg.methodSourceSha256 as string, applicability: "APPLICABLE",
    scientificStatus: AUDIO_WINDOW_SCIENTIFIC_STATUS, input: cfg.input as AudioWindowReport["input"], policy, decoder: { ...DECODER }, declarations: declarations(headerValue, policy), native, strategy: { ...AUDIO_WINDOW_STRATEGY },
    census: { decodedSampleFrames: total, nativeFrameCount: c.rows.length, decodedPcmSha256: digest.toString("latin1").slice(7, 71), frameSampleCountsSha256: H(Buffer.from(JSON.stringify(c.rows.map(r => r.count)))),
      frameChecksumsSha256: H(Buffer.from(JSON.stringify(c.rows.map(r => r.checksum)))), decoderTimeBase: c.timeBase, endOfStream: "OBSERVED_TOOL_COMPLETION" },
    coverage: { requestedStartSample: start, requestedSampleCount: policy.sampleCount, actualStartSample: start, actualSampleCount: policy.sampleCount, coveringFirstFrame: first, coveringLastFrame: last,
      coveringFirstSample, coveringSampleCount: coveringCount, offsetInCovering: inner, selectionComplete: true, outsideSelection: "uninspected", sourceEndOfStream: "OBSERVED_TOOL_COMPLETION" },
    frames, selectionMap: parts, channels: measure(selected, native, policy),
    timing: { sampleOrder: AUDIO_WINDOW_STRATEGY.coordinate, occupiedStartSeconds: rational(start, native.sampleRate), occupiedDurationSeconds: rational(policy.sampleCount, native.sampleRate),
      firstCoveringFramePts: frames[0].pts, ptsRelation: "recorded-separately;not-substituted-for-sample-ordinals", captureTime: "UNKNOWN" },
    retained: { header: record(N.header, header), censusLog: record(N.censusLog, census), censusHash: record(N.censusHash, digest), extractLog: record(N.extractLog, extract), coveringRaw: record(N.coveringRaw, covering), selectedRaw: record(N.selectedRaw, selected) },
    preview: { ...record(N.preview, wav), container: "RIFF/WAVE_FORMAT_EXTENSIBLE", scalarSubFormat: "PCM_INTEGER", sampleRate: native.sampleRate, channelCount: native.channelCount, scalarBits: native.scalarBits,
      dataOffset: 80, dataByteLength: selected.length, dataSha256: H(selected), displayOnly: true, conversion: "byte-identical-selected-pcm-wav-wrapper/v1" },
    inferences: { ...AUDIO_WINDOW_INFERENCES } as Record<string, "UNKNOWN">, limits: { ...L }, limitations: [...AUDIO_WINDOW_LIMITATIONS] };
  return { report, selected, wav };
}
/** Exact equality except the RMS approximations, which must agree with the exact mean square to 1e-12 relative. */
function sameReport(actual: AudioWindowReport, expected: AudioWindowReport): boolean {
  const strip = (r: AudioWindowReport) => ({ ...r, channels: r.channels.map(({ rmsApprox: _rms, ...rest }) => rest) });
  return same(strip(actual), strip(expected)) && actual.channels.every((ch, i) => Number.isFinite(ch.rmsApprox) && Math.abs(ch.rmsApprox - expected.channels[i].rmsApprox) <= 1e-12 * Math.max(Number.MIN_VALUE, expected.channels[i].rmsApprox));
}
/** The findings analyzers.py publishes for this report, in order. */
export function audioWindowFindings(report: AudioWindowReport): Finding[] {
  const p = report.policy, scope = { sourceSha256: report.input.sha256, streamIndex: p.streamIndex, startSample: p.startSample, sampleCount: p.sampleCount };
  const finding = (name: string, value: unknown, kind: Finding["kind"] = "observation", unit: string | null = null, limitations: string[] = [], extra: Record<string, unknown> = {}): Finding =>
    ({ id: name, kind, name, value: value as ForensicJson, unit, method: AUDIO_WINDOW_METHOD, scope: { ...extra, ...scope }, supportingEvidence: [], contradictingEvidence: [], limitations });
  const facts = [finding("audio-selected-sample-frames", p.sampleCount, "measurement", "sample-frames-per-channel"), finding("audio-channel-count", report.native.channelCount, "measurement", "count"),
    finding("audio-window-decoded-sample-frames", report.census.decodedSampleFrames, "measurement", "sample-frames-per-channel"), finding("audio-window-decoded-pcm-sha256", report.census.decodedPcmSha256)];
  for (const ch of report.channels) {
    const k = `audio-channel-${ch.channelIndex}-`, at = { channelIndex: ch.channelIndex };
    facts.push(finding(k + "digital-zero-count", ch.zeroCount, "measurement", "count", ["Digital zero code values do not establish physical silence or recording authenticity."], at),
      finding(k + "peak-exact", ch.peakExact, "observation", "normalized-code-value", [], at), finding(k + "mean-square", ch.meanSquareExact, "observation", "normalized-code-value-squared", [], at),
      finding(k + "rms-approx", { value: ch.rmsApprox, interpretation: ch.rmsInterpretation, exactMeanSquare: ch.meanSquareExact }, "observation", "normalized-code-value", [], at),
      finding(k + "digital-limits", ch.digitalLimits, "observation", null, [], at), finding(k + "maximum-adjacent-step", ch.maximumStep, "observation", "normalized-code-value", [], at), finding(k + "zero-runs", ch.zeroRuns, "observation", null, [], at));
  }
  for (const key of Object.keys(AUDIO_WINDOW_INFERENCES)) facts.push(finding("audio-" + key, "UNKNOWN", "unknown"));
  return facts;
}
export function audioWindowCommandArguments(report: AudioWindowReport): string[][] {
  const p = report.policy, n = report.native, codec = n.nativeSampleFormat === "s16" ? "pcm_s16le" : "pcm_s32le";
  const decode = ["-nostdin", "-hide_banner", "-nostats", "-y", "-v", "verbose", "-xerror", "-err_detect", "explode", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1",
    "-copyts", "-noauto_conversion_filters", "-guess_layout_max", "0", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-map", `0:${p.streamIndex}`, "-vn", "-sn", "-dn"];
  const c = report.coverage;
  return [["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe", "-show_format", "-show_streams", "-of", "json", "{source}"],
    [...decode, "-af", "ashowinfo@census", "-c:a", codec, "-threads:a", "1", "-sample_fmt", n.nativeSampleFormat, "-f", "hash", "-hash", "sha256", `{outputs}/${N.censusHash}`],
    [...decode, "-af", `aselect=between(n\\,${c.coveringFirstFrame}\\,${c.coveringLastFrame}),ashowinfo@extract`, "-frames:a", String(c.coveringLastFrame - c.coveringFirstFrame + 1), "-c:a", codec, "-threads:a", "1", "-sample_fmt", n.nativeSampleFormat, "-f", n.storedSampleFormat, `{outputs}/${N.coveringRaw}`],
    ["-I", "-B", "-S", "{tool-script}", "{source}", "{source:0}", "{source:1}", "{source:2}", "{source:3}", "{source:4}", "{outputs}"]];
}
function execution(spec: ExperimentSpec, report: AudioWindowReport, value: unknown): void {
  const e = value as ForensicJsonObject | null;
  if (!e || e.isolation !== "landlock-seccomp-cgroup/v1" || e.network !== "denied" || e.error !== null || !same(e.resources, spec.resources) || !Array.isArray(e.commands) || e.commands.length !== 4) return invalid("Audio window requires its exact settled pinned CPU command records.");
  const args = audioWindowCommandArguments(report), caps = [L.maxHeaderBytes, L.maxCensusLogBytes, Math.max(report.retained.coveringRaw.byteLength, L.maxExtractLogBytes), L.maxPreviewBytes];
  for (const [i, command] of (e.commands as ForensicJsonObject[]).entries()) {
    const tool = ["ffprobe", "ffmpeg", "ffmpeg", "audio_window"][i], number = String(i + 1).padStart(2, "0");
    const exe = i === 0 ? DECODER.ffprobeSha256 : i < 3 ? DECODER.ffmpegSha256 : AUDIO_INSPECTION_PYTHON_SHA256, version = i === 0 ? DECODER.ffprobeVersionFirstLine : i < 3 ? DECODER.ffmpegVersionFirstLine : AUDIO_WINDOW_VERSION_OUTPUT;
    if (command.tool !== tool || command.returnCode !== 0 || command.stdout !== `command-${number}.stdout` || command.stderr !== `command-${number}.stderr` || !same(command.arguments, args[i]) || command.fileByteCap !== caps[i]
      || command.executableSha256 !== exe || typeof command.versionOutput !== "string" || command.versionOutput.split("\n")[0] !== version || i === 3 && command.scriptSha256 !== report.methodSourceSha256) return invalid("Audio window command order, exact recipe, pins or terminal outcome differ.");
  }
}

async function validate(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings?: readonly Finding[], limitations?: readonly string[]) {
  if (spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "audio-window-inspection" || spec.analyzer.version !== "1" || !same(spec.resources, CPU) || spec.inputs.length !== 1) return invalid("Audio window inspection requires one immutable original and its fixed CPU profile.");
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  if (outputs.length !== 14 || ds.length !== 14 || new Set(outputs.map(a => a.id)).size !== 14) return invalid("Audio window output closure differs from its exact analyzer revision.");
  async function retained(name: string, role: ArtifactRef["role"] = "analysis-report", parent?: ArtifactRef, maximum: number = L.maxReportBytes): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
    const matches = ds.filter(d => d.outputName === name); if (matches.length !== 1) return invalid("Audio window output lacks a unique adopted derivation."); const d = matches[0], artifact = d.output;
    if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256
      || !same(d.parents, parent ? [parent] : spec.inputs.map(i => i.artifact)) || artifact.role !== role || artifact.storage !== "derived" || !outputs.some(o => same(o, artifact))) return invalid("Audio window output identity, parentage or role differs.");
    return { artifact, bytes: Buffer.from(await readArtifactBytes(artifact, maximum)) };
  }
  const recorded = await retained(N.report), report = parseAudioRetainedJson(recorded.bytes, L.maxReportBytes) as AudioWindowReport;
  const input = spec.inputs[0];
  if (!report || typeof report !== "object" || !same(parseAudioWindowParameters(spec.parameters), report.policy) || input.role !== "source" || input.ordinal !== 0 || input.artifact.storage !== "originals"
    || !same(report.input, { evidenceId: input.evidenceId, sha256: input.artifact.sha256, byteLength: input.artifact.byteLength })) return invalid("Audio window report differs from its frozen source and policy.");
  execution(spec, report, actualExecution);
  const config = await retained(N.config), header = await retained(N.header, "analysis-report", undefined, L.maxHeaderBytes), census = await retained(N.censusLog, "analysis-report", undefined, L.maxCensusLogBytes);
  const digest = await retained(N.censusHash, "analysis-report", undefined, 128), extract = await retained(N.extractLog, "analysis-report", undefined, L.maxExtractLogBytes);
  const covering = await retained(N.coveringRaw, "native-decoded", undefined, L.maxCoveringBytes), selected = await retained(N.selectedRaw, "native-decoded", undefined, L.maxSelectedBytes);
  const wav = await retained(N.preview, "display-proxy", selected.artifact, L.maxPreviewBytes);
  const configValue = parseAudioRetainedJson(config.bytes, L.maxConfigBytes) as Row;
  if (!same(configValue, { schema: "forensic-audio-window-inspection-input/v1", input: report.input, policy: spec.parameters, decoder: DECODER, methodSourceSha256: report.methodSourceSha256 })) return invalid("Retained audio window configuration differs from its exact source and decoder pins.");
  const rebuilt = rebuildAudioWindowReport(configValue, header.bytes, census.bytes, digest.bytes, extract.bytes, covering.bytes);
  if (!sameReport(report, rebuilt.report) || !selected.bytes.equals(rebuilt.selected) || !wav.bytes.equals(rebuilt.wav)) return invalid("Audio window report, selected PCM or WAV do not recompute from the retained census, covering frames and observations.");
  const stdout = await retained("command-04.stdout"); if (!sameReport(parseAudioRetainedJson(stdout.bytes, L.maxReportBytes) as AudioWindowReport, report)) return invalid("Audio window report differs from the owned child's actual stdout.");
  for (let i = 1; i <= 4; i++) for (const extension of ["stdout", "stderr"]) await retained(`command-${String(i).padStart(2, "0")}.${extension}`, "analysis-report", undefined, i === 2 && extension === "stderr" ? L.maxCensusLogBytes : L.maxReportBytes);
  // Findings are published from the recorded report, so they equal it exactly (the RMS approximation included).
  if (findings && !same(findings, audioWindowFindings(report)) || limitations && !same(limitations, AUDIO_WINDOW_LIMITATIONS)) return invalid("Published audio window findings or limitations differ from the exact report.");
  if (outputs.reduce((n, a) => n + a.byteLength, 0) > spec.resources.scratchBytes) return invalid("Audio window outputs exceed the unchanged scratch admission.");
  return { report, artifact: recorded.artifact, covering: covering.artifact, selected: selected.artifact, wav: wav.artifact };
}
export async function validateAudioWindowOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings?: readonly Finding[], limitations?: readonly string[]): Promise<void> { await validate(spec, attemptId, outputs, actualExecution, findings, limitations); }

async function navigationAgreement(caseId: string, evidenceId: string, report: AudioWindowReport): Promise<AudioWindowNavigationAgreement | null> {
  const { readAudioNavigation } = await import("./audio-navigation-read-server");
  const candidates = listCaseReceipts(caseId).filter(r => r.analyzer.id === "audio-navigation" && r.completion === "complete").sort((a, b) => b.sealedAt.localeCompare(a.sealedAt));
  for (const candidate of candidates) {
    const spec = getExperimentSpec(candidate.experimentId);
    if (!spec || spec.inputs[0]?.evidenceId !== evidenceId) continue;
    const view = await readAudioNavigation(candidate.id, caseId), nav = view.report;
    if (!nav || nav.policy.streamIndex !== report.policy.streamIndex) continue;
    return { receiptId: candidate.id, receiptSha256: candidate.receiptSha256, decodedSampleFrames: nav.coverage.decodedSampleFrames, pcmSha256: nav.artifacts.wave.dataSha256,
      decodedSampleFramesAgree: nav.coverage.decodedSampleFrames === report.census.decodedSampleFrames, pcmSha256Agrees: nav.artifacts.wave.dataSha256 === report.census.decodedPcmSha256 };
  }
  return null;
}
export async function readAudioWindowInspection(receiptId: string, caseId: string): Promise<AudioWindowView> {
  const stored = getForensicReceipt(receiptId); if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "audio-window-inspection") throw new ForensicError("Audio window receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), saved = getExperimentSpec(receipt.experimentId); if (!saved) return invalid("Audio window receipt lacks its frozen source experiment.");
  const specification = parseExperimentSpec(saved), attempt = getAttempt(receipt.attemptId), evidence = getEvidence(specification.inputs[0]?.evidenceId);
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256
    || !same(receipt.inputs, specification.inputs.map(i => i.artifact)) || specification.inputs.length !== 1 || !attempt || attempt.experimentId !== specification.id || !evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact)) return invalid("Audio window receipt differs from its source, specification or attempt.");
  parseAudioWindowParameters(specification.parameters);
  const base = { schema: "forensic-audio-window-view/v1" as const, evidence, specification, receipt };
  if (receipt.completion !== "complete") {
    if (receipt.findings.length !== 0 && !workerFailureNoticeOf(receipt)) return invalid("A failed audio window inspection cannot publish observations.");
    return { ...base, report: null, reportArtifact: null, nativeArtifacts: null, preview: null, navigation: null };
  }
  const checked = await validate(specification, receipt.attemptId, receipt.outputs, receipt.execution.service, receipt.findings, receipt.limitations);
  return { ...base, report: checked.report, reportArtifact: { ...checked.artifact, url: `/api/forensics/artifacts/${checked.artifact.id}?caseId=${caseId}` }, nativeArtifacts: { covering: checked.covering, selected: checked.selected },
    preview: { artifact: checked.wav, url: `/api/forensics/artifacts/${checked.wav.id}?caseId=${caseId}&display=audio-window&receiptId=${receipt.id}` }, navigation: await navigationAgreement(caseId, evidence.id, checked.report) };
}
/** One complete receipt owns one selected-PCM WAV capability; nothing else plays inline. */
export async function readGovernedAudioWindowPreview(receiptId: string, caseId: string, artifactId: string): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
  const view = await readAudioWindowInspection(receiptId, caseId);
  if (!view.report || !view.preview || view.preview.artifact.id !== artifactId) throw new ForensicError("Only this complete audio window receipt's exact governed WAV may play inline.", 403, "audio-display-permission");
  return { artifact: view.preview.artifact, bytes: Buffer.from(await readArtifactBytes(view.preview.artifact, L.maxPreviewBytes)) };
}
