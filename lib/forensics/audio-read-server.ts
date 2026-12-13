import "server-only";
import { createHash } from "node:crypto";
import { ForensicError, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec, type Finding, type ForensicJsonObject } from "./contracts";
import { getAttempt, getEvidence, getExperimentSpec, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { workerFailureNoticeOf } from "./failure-reasons";
import { AUDIO_INSPECTION_LIMITS, AUDIO_INSPECTION_PYTHON_SHA256, parseAudioInspectionParameters, parseAudioInspectionReport,
  sameAudioInspectionValue as same, audioInspectionScalarDomain, audioInspectionRational, type AudioInspectionReport, type AudioTimeBase } from "./audio-types";
import type { AudioInspectionView } from "./audio-view-types";
import { AUDIO_ENCODING_ENDPOINTS_ARGUMENTS, AUDIO_ENCODING_ENDPOINTS_VERSION_OUTPUT, reconstructAudioEncodingEndpoints, validateAudioEncodingEndpointFindings, type AudioEncodingEndpointsReport } from "./audio-encoding-endpoints-types";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "audio-inspection-report-integrity"); };
const CPU = { ramBytes: 2147483648, scratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
const H = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
type ObjectRow = Record<string, unknown>;
/** Exact retained JSON for ffprobe int64 tokens. Duplicate keys and nonfinite/
 * negative-zero numbers refuse. Unsafe integer tokens become exact decimal
 * strings, never already-rounded JavaScript Numbers. No media parsing occurs. */
export function parseAudioRetainedJson(bytes: Uint8Array, maximum: number): unknown {
  if (bytes.byteLength < 1 || bytes.byteLength > maximum) return invalid("Retained JSON exceeds its frozen byte bound.");
  let text: string; try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return invalid("Retained JSON is not UTF-8."); }
  let at = 0;
  function space() { while (at < text.length && /[\t\n\r ]/.test(text[at])) at++; }
  function string(): string {
    const start = at++; while (at < text.length) { const c = text[at++]; if (c === "\\") { at++; continue; } if (c === '"') { try { return JSON.parse(text.slice(start, at)); } catch { return invalid("Invalid retained JSON string."); } } }
    return invalid("Unterminated retained JSON string.");
  }
  function value(depth: number): unknown {
    if (depth > 64) return invalid("Retained JSON nesting exceeds its bound."); space();
    if (text[at] === '"') return string();
    if (text[at] === "{") {
      at++; space(); const row: ObjectRow = Object.create(null); if (text[at] === "}") { at++; return row; }
      while (at < text.length) { space(); if (text[at] !== '"') return invalid("Invalid JSON object key."); const key = string(); if (Object.hasOwn(row, key)) return invalid("Duplicate retained JSON key."); space(); if (text[at++] !== ":") return invalid("Invalid JSON object delimiter."); row[key] = value(depth + 1); space(); const end = text[at++]; if (end === "}") return row; if (end !== ",") return invalid("Invalid JSON object terminator."); }
      return invalid("Unterminated JSON object.");
    }
    if (text[at] === "[") { at++; space(); const rows: unknown[] = []; if (text[at] === "]") { at++; return rows; } while (at < text.length) { rows.push(value(depth + 1)); space(); const end = text[at++]; if (end === "]") return rows; if (end !== ",") return invalid("Invalid JSON array terminator."); } return invalid("Unterminated JSON array."); }
    for (const [token, result] of [["true", true], ["false", false], ["null", null]] as const) if (text.startsWith(token, at)) { at += token.length; return result; }
    const token = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?/.exec(text.slice(at))?.[0];
    if (!token) return invalid("Invalid retained JSON token."); at += token.length;
    if (/^-?[0-9]+$/.test(token)) { if (token === "-0") return invalid("Negative-zero JSON integer."); const exact = BigInt(token); return exact > BigInt(Number.MAX_SAFE_INTEGER) || exact < BigInt(Number.MIN_SAFE_INTEGER) ? token : Number(exact); }
    const number = Number(token); if (!Number.isFinite(number) || Object.is(number, -0)) return invalid("Nonfinite or negative-zero JSON number."); return number;
  }
  const result = value(0); space(); if (at !== text.length) return invalid("Trailing retained JSON content."); return result;
}
export function audioInspectionCommandArguments(report: AudioInspectionReport): string[][] {
  const p = report.policy, native = report.native, scalar = audioInspectionScalarDomain(native.nativeSampleFormat);
  const common = ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe"];
  const filter = `ashowinfo@native${native.nativeSampleFormat.endsWith("p") ? `,aresample=osf=${scalar.packed}:async=0:dither_method=0` : ""},ashowinfo@packed`;
  return [
    [...common, "-show_format", "-show_streams", "-of", "json", "{source}"],
    [...common, "-select_streams", String(p.streamIndex), "-read_intervals", "%+#16384", "-show_frames", "-show_entries", "frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout", "-of", "json", "{source}"],
    [...common, "-read_intervals", "%+#16384", "-show_packets", "-show_entries", "packet=stream_index,pts,dts,duration", "-of", "json", "{source}"],
    ["-nostdin", "-hide_banner", "-y", "-v", "verbose", "-xerror", "-err_detect", "explode", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-copyts", "-noauto_conversion_filters", "-guess_layout_max", "0", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-map", `0:${p.streamIndex}`, "-vn", "-sn", "-dn", "-af", filter, "-frames:a", String(report.frames.length), "-c:a", { s16: "pcm_s16le", s32: "pcm_s32le", flt: "pcm_f32le" }[scalar.packed], "-threads:a", "1", "-sample_fmt", scalar.packed, "-f", native.storedSampleFormat, "{outputs}/audio-01-prefix.raw"],
    ["-I", "-B", "-S", "{tool-script}", "{source}", "{source:0}", "{source:1}", "{source:2}", "{source:3}", "{source:4}", "{outputs}"],
  ];
}
export function assertAudioInspectionReportBinding(spec: ExperimentSpec, report: AudioInspectionReport): void {
  if (spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "audio-inspection" || !["1", "2"].includes(spec.analyzer.version) || !same(spec.resources, CPU) || spec.inputs.length !== 1) return invalid("Audio inspection requires one immutable original and its fixed CPU profile.");
  const input = spec.inputs[0];
  if (!same(parseAudioInspectionParameters(spec.parameters), report.policy) || input.role !== "source" || input.ordinal !== 0 || input.artifact.storage !== "originals" || input.artifact.role !== "encoded-original" || report.input.evidenceId !== input.evidenceId || report.input.sha256 !== input.artifact.sha256 || report.input.byteLength !== input.artifact.byteLength) return invalid("Audio report differs from the exact original, stream or requested sample window.");
}
function execution(spec: ExperimentSpec, report: AudioInspectionReport, value: unknown): void {
  const e = value as ForensicJsonObject | null;
  const count = spec.analyzer.version === "2" ? 6 : 5;
  if (!e || e.isolation !== "landlock-seccomp-cgroup/v1" || e.network !== "denied" || e.error !== null || !same(e.resources, spec.resources) || !Array.isArray(e.commands) || e.commands.length !== count) return invalid("Audio requires its exact versioned settled pinned CPU command records.");
  const args = audioInspectionCommandArguments(report), commands = e.commands as ForensicJsonObject[];
  for (const [i, command] of commands.slice(0, 5).entries()) {
    const tool = i < 3 ? "ffprobe" : i === 3 ? "ffmpeg" : "audio_inspection", number = String(i + 1).padStart(2, "0");
    if (command.tool !== tool || command.returnCode !== 0 || command.stdout !== `command-${number}.stdout` || command.stderr !== `command-${number}.stderr` || !same(command.arguments, args[i])) return invalid("Audio command order, exact recipe or terminal outcome differs.");
    const exe = i < 3 ? report.decoder.ffprobeSha256 : i === 3 ? report.decoder.ffmpegSha256 : AUDIO_INSPECTION_PYTHON_SHA256;
    const version = i < 3 ? report.decoder.ffprobeVersionFirstLine : i === 3 ? report.decoder.ffmpegVersionFirstLine : "audio-inspection/v1; owned stdlib-only exact decoded-audio measurements";
    if (command.executableSha256 !== exe || typeof command.versionOutput !== "string" || command.versionOutput.split("\n")[0] !== version || i === 4 && command.scriptSha256 !== report.methodSourceSha256) return invalid("Owned audio method, Python or installed FFmpeg/FFprobe identity differs.");
    if (count === 6 && command.fileByteCap !== [1048576, 8388608, 4194304, Math.max(report.retained.prefixRaw.byteLength, 4194304), 8388688][i]) return invalid("Prospective audio command file envelope differs from the unchanged native recipe.");
  }
  if (count === 6) {
    const command = commands[5];
    if (command.tool !== "audio_encoding_endpoints" || command.returnCode !== 0 || command.stdout !== "command-06.stdout" || command.stderr !== "command-06.stderr" || !same(command.arguments, AUDIO_ENCODING_ENDPOINTS_ARGUMENTS) || command.executableSha256 !== AUDIO_INSPECTION_PYTHON_SHA256 || command.versionOutput !== AUDIO_ENCODING_ENDPOINTS_VERSION_OUTPUT || typeof command.scriptSha256 !== "string" || !/^[a-f0-9]{64}$/.test(command.scriptSha256) || command.fileByteCap !== 1048576) return invalid("Prospective encoded-endpoint child differs from its exact command contract.");
  }
}
/** Seed-zero Adler checks only frame-byte consistency, not acquisition truth. */
function adler(bytes: Uint8Array, seed = 0): number {
  let a = seed & 65535, b = seed >>> 16;
  for (let i = 0; i < bytes.length;) { const end = Math.min(bytes.length, i + 5552); while (i < end) { a += bytes[i++]; b += a; } a %= 65521; b %= 65521; }
  return ((b << 16) | a) >>> 0;
}
function checksum(bytes: Uint8Array, seed = 0): string { return adler(bytes, seed).toString(16).padStart(8, "0").toUpperCase(); }
function nativePlanes(raw: Buffer, channels: number, scalarBytes: number, planar: boolean): Buffer[] {
  if (!planar) return [raw]; const count = raw.length / (channels * scalarBytes);
  return Array.from({ length: channels }, (_, channel) => { const plane = Buffer.alloc(count * scalarBytes); for (let i = 0; i < count; i++) raw.copy(plane, i * scalarBytes, (i * channels + channel) * scalarBytes, (i * channels + channel + 1) * scalarBytes); return plane; });
}
function nativeChecks(report: AudioInspectionReport, prefix: Buffer, selected: Buffer): void {
  const scalarBytes = report.native.scalarBits / 8, stride = scalarBytes * report.native.channelCount;
  const expected = prefix.subarray(report.policy.startSample * stride, (report.policy.startSample + report.policy.sampleCount) * stride);
  if (!selected.equals(expected)) return invalid("Selected native PCM differs from the exact retained prefix slice.");
  for (const frame of report.frames) {
    const raw = prefix.subarray(frame.prefixByteOffset, frame.prefixByteOffset + frame.prefixByteLength), planes = nativePlanes(raw, report.native.channelCount, scalarBytes, report.native.nativeSampleFormat.endsWith("p"));
    let combined = 0; for (const plane of planes) combined = adler(plane, combined);
    if (frame.nativeChecksum !== combined.toString(16).padStart(8, "0").toUpperCase() || !same(frame.nativePlaneChecksums, planes.map(plane => checksum(plane))) || frame.packedChecksum !== checksum(raw) || !same(frame.packedPlaneChecksums, [checksum(raw)])) return invalid("Native plane or packed frame checksums differ from the retained scalar bits.");
  }
  if (report.native.storedSampleFormat === "f32le") for (let i = 0; i < selected.length; i += 4) if (((selected.readUInt32LE(i) >>> 23) & 255) === 255) return invalid("Selected float32 PCM contains a nonfinite scalar.");
  measurementChecks(report, selected);
}
/** Recompute retained sample observations independently of the child JSON.
 * Integers and float32 dyadics never pass through a JavaScript float. */
function measurementChecks(report: AudioInspectionReport, selected: Buffer): void {
  const { native, policy } = report, floating = native.storedSampleFormat === "f32le", width = native.scalarBits / 8, d = BigInt(native.scalarScaleDenominator), n = policy.sampleCount;
  const abs = (q: bigint) => q < BigInt(0) ? -q : q;
  for (let channel = 0; channel < native.channelCount; channel++) {
    const values: bigint[] = []; let negativeZero = 0, sum = BigInt(0), squares = BigInt(0), zeros = 0;
    for (let i = 0; i < n; i++) {
      const offset = (i * native.channelCount + channel) * width;
      let q: bigint;
      if (!floating) q = BigInt(width === 2 ? selected.readInt16LE(offset) : selected.readInt32LE(offset));
      else { const bits = selected.readUInt32LE(offset), exponent = (bits >>> 23) & 255, mantissa = bits & 0x7fffff; if (exponent === 255) return invalid("Nonfinite selected float32 scalar."); q = exponent === 0 ? BigInt(mantissa) : BigInt(0x800000 + mantissa) << BigInt(exponent - 1); if (bits >>> 31) { q = -q; if (exponent === 0 && mantissa === 0) negativeZero++; } }
      values.push(q); sum += q; squares += q * q; if (q === BigInt(0)) zeros++;
    }
    let minimum = values[0], maximum = values[0], runCount = 0, longest = 0, stepQ = BigInt(0), occurrences = 0;
    const runs = [], locations = [];
    for (let i = 0; i < n;) {
      const q = values[i]; if (q < minimum) minimum = q; if (q > maximum) maximum = q;
      if (q !== BigInt(0)) { i++; continue; } const start = i; while (i < n && values[i] === BigInt(0)) i++; runCount++; longest = Math.max(longest, i - start);
      if (runs.length < 32) runs.push({ startSampleOrdinal: policy.startSample + start, sampleCount: i - start, openAtWindowStart: start === 0, openAtWindowEnd: i === n });
    }
    for (let i = 0; i < n - 1; i++) { const q = abs(values[i + 1] - values[i]); if (q > stepQ) stepQ = q; }
    for (let i = 0; i < n - 1; i++) if (abs(values[i + 1] - values[i]) === stepQ) {
      occurrences++; if (locations.length < 32) { const ordinal = policy.startSample + i + 1, boundary = report.frames.findIndex(f => f.firstSampleOrdinal === ordinal); locations.push({ fromSampleOrdinal: ordinal - 1, toSampleOrdinal: ordinal, crossesAVFrameBoundary: boundary > 0, timestampRelation: boundary > 0 ? report.timing.frameIntervals[boundary - 1].sourceFilter.classification : "SAME_NATIVE_FRAME" }); }
    }
    const count = (predicate: (q: bigint) => boolean) => values.reduce((total, q) => total + Number(predicate(q)), 0), measured = report.channels[channel];
    const expected = { minimumQ: String(minimum), maximumQ: String(maximum), sumQ: String(sum), sumSquaresQ: String(squares), zeroCount: zeros, negativeZeroCount: negativeZero,
      zeroRuns: { count: runCount, longestSampleCount: longest, firstLocations: runs, locationsTruncated: runCount > runs.length },
      digitalLimits: { integerMinimumCodeCount: floating ? null : count(q => q === -d), integerMaximumCodeCount: floating ? null : count(q => q === d - BigInt(1)), floatMinusOneCount: floating ? count(q => q === -d) : null, floatPlusOneCount: floating ? count(q => q === d) : null, floatBeyondMinusOneCount: floating ? count(q => q < -d) : null, floatBeyondPlusOneCount: floating ? count(q => q > d) : null, interpretation: measured.digitalLimits.interpretation },
      maximumStep: { pairCount: n - 1, maximumQ: String(stepQ), maximumExact: audioInspectionRational(stepQ, d), occurrenceCount: occurrences, firstLocations: locations, locationsTruncated: occurrences > locations.length, interpretation: measured.maximumStep.interpretation } };
    const actual = Object.fromEntries(Object.keys(expected).map(key => [key, measured[key as keyof typeof measured]]));
    if (!same(actual, expected)) return invalid("Exact audio measurements do not recompute from retained selected native scalar bits.");
  }
}
export function validateAudioWavBytes(wav: Buffer, selected: Buffer, report: AudioInspectionReport): void {
  const n = report.native, stride = n.channelCount * n.scalarBits / 8;
  const guid = Buffer.from(n.storedSampleFormat === "f32le" ? "0300000000001000800000aa00389b71" : "0100000000001000800000aa00389b71", "hex");
  if (wav.length !== selected.length + 80 || wav.length !== report.preview.byteLength || H(wav) !== report.preview.sha256 || wav.toString("ascii", 0, 4) !== "RIFF" || wav.readUInt32LE(4) !== wav.length - 8 || wav.toString("ascii", 8, 16) !== "WAVEfmt " || wav.readUInt32LE(16) !== 40 || wav.readUInt16LE(20) !== 65534 || wav.readUInt16LE(22) !== n.channelCount || wav.readUInt32LE(24) !== n.sampleRate || wav.readUInt32LE(28) !== n.sampleRate * stride || wav.readUInt16LE(32) !== stride || wav.readUInt16LE(34) !== n.scalarBits || wav.readUInt16LE(36) !== 22 || wav.readUInt16LE(38) !== n.scalarBits || wav.readUInt32LE(40) !== 0 || !wav.subarray(44, 60).equals(guid) || wav.toString("ascii", 60, 64) !== "fact" || wav.readUInt32LE(64) !== 4 || wav.readUInt32LE(68) !== report.policy.sampleCount || wav.toString("ascii", 72, 76) !== "data" || wav.readUInt32LE(76) !== selected.length || !wav.subarray(80).equals(selected)) return invalid("Governed WAV header/domain/data is not the exact fixed wrapper of selected native PCM.");
}
function declaration(v: unknown): string | null { if (v === undefined || v === null) return null; if (typeof v !== "string" && !Number.isSafeInteger(v)) return invalid("Unsupported retained declaration."); return String(v); }
function layout(v: unknown): string | null { return v === undefined || v === null || v === "unknown" || /^[0-9]+ channels?$/.test(String(v)) ? null : String(v); }
function tick(v: unknown): string | null { if (v === undefined || v === null || ["N/A", "NOPTS", "AV_NOPTS_VALUE"].includes(String(v))) return null; if (typeof v !== "string" && !Number.isSafeInteger(v) || !/^(0|-?[1-9][0-9]{0,18})$/.test(String(v))) return invalid("Retained timestamp is not an exact native integer."); return String(v); }
function timeBase(v: unknown): AudioTimeBase | null { if (v === undefined || v === null || v === "N/A" || v === "0/0") return null; const m = typeof v === "string" && /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(v); if (!m || BigInt(m[1]) > BigInt(2147483647) || BigInt(m[2]) > BigInt(2147483647)) return invalid("Retained native timebase is invalid."); return audioInspectionRational(BigInt(m[1]), BigInt(m[2])); }
function retainedObservations(report: AudioInspectionReport, headerValue: unknown, frameValue: unknown, packetValue: unknown, decoderLog: Buffer): void {
  if (!headerValue || !frameValue || !packetValue || typeof headerValue !== "object" || typeof frameValue !== "object" || typeof packetValue !== "object") return invalid("Retained audio observations are not records.");
  const header = headerValue as { streams?: ObjectRow[]; format?: ObjectRow }, probe = frameValue as { frames?: ObjectRow[] }, packets = packetValue as { packets?: ObjectRow[] };
  if (!Array.isArray(header.streams) || header.streams.length > 64 || !Array.isArray(probe.frames) || !probe.frames.length || probe.frames.length > 16384 || !Array.isArray(packets.packets) || packets.packets.length > 16384) return invalid("Retained stream/frame/packet coverage exceeds the fixed bounds.");
  const audio = header.streams.filter(s => s.index === report.policy.streamIndex && s.codec_type === "audio"), video = report.policy.videoStreamIndex === null ? [] : header.streams.filter(s => s.index === report.policy.videoStreamIndex && s.codec_type === "video");
  if (audio.length !== 1 || report.policy.videoStreamIndex !== null && video.length !== 1) return invalid("Retained header does not identify the exact selected streams.");
  const stream = audio[0], native = report.native;
  if (stream.sample_fmt !== native.nativeSampleFormat || String(stream.sample_rate) !== String(native.sampleRate) || stream.channels !== native.channelCount || layout(stream.channel_layout) !== native.channelLayout) return invalid("Retained header differs from the observed native scalar domain.");
  const declared = (s: ObjectRow, pairs: [string, string][]) => Object.fromEntries(pairs.map(([to, from]) => [to, declaration(s[from])]));
  const audioDecl = { streamIndex: report.policy.streamIndex, ...declared(stream, [["codecName", "codec_name"], ["codecLongName", "codec_long_name"], ["sampleFormat", "sample_fmt"], ["sampleRate", "sample_rate"], ["channelLayout", "channel_layout"], ["bitsPerRawSample", "bits_per_raw_sample"], ["timeBase", "time_base"], ["startPts", "start_pts"], ["startTime", "start_time"], ["durationTs", "duration_ts"], ["duration", "duration"], ["nbFrames", "nb_frames"]]), channels: stream.channels ?? null, bitsPerSample: stream.bits_per_sample ?? null };
  const videoDecl = video.length ? { streamIndex: report.policy.videoStreamIndex, ...declared(video[0], [["codecName", "codec_name"], ["timeBase", "time_base"], ["startPts", "start_pts"], ["startTime", "start_time"], ["durationTs", "duration_ts"], ["duration", "duration"], ["nbFrames", "nb_frames"]]) } : null;
  if (!same(report.declarations.audio, audioDecl) || !same(report.declarations.video, videoDecl) || !same(report.declarations.container, declared(header.format ?? {}, [["formatName", "format_name"], ["startTime", "start_time"], ["duration", "duration"], ["size", "size"]]))) return invalid("Declared container/audio/video metadata differs from retained native probe bytes.");
  for (const [i, frame] of report.frames.entries()) {
    const observed = probe.frames[i];
    if (!observed || observed.media_type !== "audio" || observed.stream_index !== report.policy.streamIndex || observed.nb_samples !== frame.sampleCount || observed.sample_fmt !== native.nativeSampleFormat || observed.channels !== native.channelCount || layout(observed.channel_layout) !== native.channelLayout || observed.sample_rate !== undefined && String(observed.sample_rate) !== String(native.sampleRate) || tick(observed.pts) !== frame.probeClock.rawPts || tick(observed.best_effort_timestamp) !== frame.probeClock.bestEffortTimestamp || tick(observed.pkt_dts) !== frame.probeClock.packetDts || !same(frame.probeClock.timeBase, timeBase(stream.time_base))) return invalid("Retained audio frame order/sample identity or exact timestamps differ.");
  }
  for (const [expected, index] of [[report.packetAlignment.firstAudioPacket, report.policy.streamIndex], [report.packetAlignment.firstVideoPacket, report.policy.videoStreamIndex]] as const) {
    const ordinal = index === null ? -1 : packets.packets.findIndex(p => p.stream_index === index), row = ordinal < 0 ? null : packets.packets[ordinal];
    if (expected === null ? row !== null : row === null || expected.demuxOrdinal !== ordinal || expected.rawPts !== tick(row.pts) || expected.rawDts !== tick(row.dts) || expected.durationDeclaration !== tick(row.duration) || !same(expected.timeBase, timeBase(index === report.policy.streamIndex ? stream.time_base : video[0]?.time_base))) return invalid("First-observed packet identity differs from its retained demux sample.");
  }
  if (packets.packets.length !== report.packetAlignment.observedPacketCount) return invalid("Reported packet coverage differs from retained probe bytes.");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(decoderLog);
  const rows: { native: RegExpExecArray[]; packed: RegExpExecArray[] } = { native: [], packed: [] };
  const pattern = /\[ashowinfo@(native|packed) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[([^\]]*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) rows[match[1] as "native" | "packed"].push(match);
  if (rows.native.length !== report.frames.length || rows.packed.length !== report.frames.length) return invalid("Retained decoder log lacks exact source and packed frame coverage.");
  for (const [i, frame] of report.frames.entries()) for (const kind of ["native", "packed"] as const) {
    const row = rows[kind][i], expectedFormat = kind === "native" ? frame.nativeSampleFormat : frame.packedSampleFormat, expectedClock = kind === "native" ? frame.sourceFilterClock : frame.packedFilterClock;
    if (Number(row[2]) !== i || tick(row[3]) !== expectedClock.rawPts || row[4] !== expectedFormat || Number(row[5]) !== native.channelCount || layout(row[6]) !== native.channelLayout || Number(row[7]) !== native.sampleRate || Number(row[8]) !== frame.sampleCount || row[9].toUpperCase() !== (kind === "native" ? frame.nativeChecksum : frame.packedChecksum) || !same(row[10].trim().split(/\s+/).filter(Boolean).map(s => s.toUpperCase()), kind === "native" ? frame.nativePlaneChecksums : frame.packedPlaneChecksums)) return invalid("Retained source/packing observations differ from the exact native frame records.");
  }
  const clocks = [...text.matchAll(/\[graph_[^\]]+\]\s+tb:([0-9]+)\/([0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)/g)];
  if (clocks.length > 1) return invalid("Reconfigured or ambiguous source audio-filter timebase.");
  for (const frame of report.frames) {
    const base = clocks.length ? timeBase(clocks[0][1] + "/" + clocks[0][2]) : null;
    if (!same(frame.sourceFilterClock.timeBase, base) || clocks.length && (clocks[0][3] !== native.nativeSampleFormat || Number(clocks[0][4]) !== native.sampleRate || layout(clocks[0][5]) !== native.channelLayout)) return invalid("Source-filter timebase was substituted or invented.");
  }
}
async function validate(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings?: readonly Finding[], limitations?: readonly string[]): Promise<{ report: AudioInspectionReport; artifact: ArtifactRef; prefix: ArtifactRef; selected: ArtifactRef; wav: ArtifactRef; encodingEndpoints: { report: AudioEncodingEndpointsReport; artifact: ArtifactRef } | null }> {
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  const count = spec.analyzer.version === "2" ? 18 : 15;
  if (outputs.length !== count || ds.length !== count || new Set(outputs.map(a => a.id)).size !== count) return invalid("Audio output closure differs from its exact analyzer revision.");
  async function retained(name: string, role: ArtifactRef["role"] = "analysis-report", expected?: { sha256: string; byteLength: number }, parent?: ArtifactRef): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
    const matches = ds.filter(d => d.outputName === name); if (matches.length !== 1) return invalid("Audio output lacks a unique adopted derivation."); const d = matches[0], artifact = d.output;
    if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, parent ? [parent] : spec.inputs.map(i => i.artifact)) || artifact.role !== role || artifact.storage !== "derived" || expected && (artifact.sha256 !== expected.sha256 || artifact.byteLength !== expected.byteLength) || !outputs.some(a => same(a, artifact))) return invalid("Audio output differs from the exact immutable source/selected-native ancestry.");
    const limit = name === "audio-01-prefix.raw" ? AUDIO_INSPECTION_LIMITS.maxPrefixBytes : role === "native-decoded" ? AUDIO_INSPECTION_LIMITS.maxSelectedBytes : role === "display-proxy" ? AUDIO_INSPECTION_LIMITS.maxPreviewBytes : Math.max(AUDIO_INSPECTION_LIMITS.maxFrameProbeBytes, AUDIO_INSPECTION_LIMITS.maxReportBytes);
    return { artifact, bytes: Buffer.from(await readArtifactBytes(artifact, limit)) };
  }
  const recorded = await retained("report.json"), report = parseAudioInspectionReport(parseAudioRetainedJson(recorded.bytes, AUDIO_INSPECTION_LIMITS.maxReportBytes));
  assertAudioInspectionReportBinding(spec, report); execution(spec, report, actualExecution);
  const prefix = await retained(report.retained.prefixRaw.basename, "native-decoded", report.retained.prefixRaw), selected = await retained(report.retained.selectedRaw.basename, "native-decoded", report.retained.selectedRaw);
  nativeChecks(report, prefix.bytes, selected.bytes);
  const wav = await retained(report.preview.basename, "display-proxy", report.preview, selected.artifact); validateAudioWavBytes(wav.bytes, selected.bytes, report);
  const observed: Record<string, Buffer> = {};
  for (const [key, ref] of Object.entries(report.retained)) if (!["prefixRaw", "selectedRaw"].includes(key)) observed[key] = (await retained(ref.basename, "analysis-report", ref)).bytes;
  retainedObservations(report, parseAudioRetainedJson(observed.header, AUDIO_INSPECTION_LIMITS.maxHeaderBytes), parseAudioRetainedJson(observed.frameProbe, AUDIO_INSPECTION_LIMITS.maxFrameProbeBytes), parseAudioRetainedJson(observed.packetProbe, AUDIO_INSPECTION_LIMITS.maxPacketProbeBytes), observed.decoderLog);
  const config = (await retained("audio-input.json")).bytes;
  if (!same(parseAudioRetainedJson(config, AUDIO_INSPECTION_LIMITS.maxConfigBytes), { schema: "forensic-audio-inspection-input/v1", input: report.input, policy: spec.parameters, decoder: report.decoder, methodSourceSha256: report.methodSourceSha256 })) return invalid("Retained audio child configuration differs from its exact source and decoder pins.");
  for (let i = 1; i <= 5; i++) for (const extension of ["stdout", "stderr"]) {
    const name = `command-${String(i).padStart(2, "0")}.${extension}`, data = await retained(name);
    if (i === 5 && extension === "stdout" && !same(parseAudioRetainedJson(data.bytes, AUDIO_INSPECTION_LIMITS.maxReportBytes), report)) return invalid("Audio report differs from actual owned measurement stdout.");
  }
  let encodingEndpoints: { report: AudioEncodingEndpointsReport; artifact: ArtifactRef } | null = null;
  if (spec.analyzer.version === "2") {
    const endpoint = await retained("audio-encoding-endpoints.json"), stdout = await retained("command-06.stdout"), stderr = await retained("command-06.stderr");
    if (endpoint.bytes.length > 1048576 || !endpoint.bytes.equals(stdout.bytes) || stderr.bytes.length !== 0) return invalid("Encoded endpoint output differs from actual child stdout or has diagnostics.");
    const command = (actualExecution as { commands: ForensicJsonObject[] }).commands[5];
    const expected = reconstructAudioEncodingEndpoints(recorded.bytes, observed.header, selected.bytes, String(command.scriptSha256), report, parseAudioRetainedJson(observed.header, AUDIO_INSPECTION_LIMITS.maxHeaderBytes));
    if (!same(parseAudioRetainedJson(endpoint.bytes, 1048576), expected)) return invalid("Encoded endpoint counts do not reconstruct from the actual parent report, header and selected PCM.");
    validateAudioEncodingEndpointFindings(expected, findings, report, limitations);
    encodingEndpoints = { report: expected, artifact: endpoint.artifact };
  }
  if (outputs.reduce((n, a) => n + a.byteLength, 0) > spec.resources.scratchBytes) return invalid("Audio outputs exceed the unchanged scratch admission.");
  return { report, artifact: recorded.artifact, prefix: prefix.artifact, selected: selected.artifact, wav: wav.artifact, encodingEndpoints };
}
export async function validateAudioInspectionOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown, findings?: readonly Finding[], limitations?: readonly string[]): Promise<void> { await validate(spec, attemptId, outputs, actualExecution, findings, limitations); }
export async function readAudioInspection(receiptId: string, caseId: string): Promise<AudioInspectionView> {
  const stored = getForensicReceipt(receiptId); if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "audio-inspection") throw new ForensicError("Audio inspection receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), saved = getExperimentSpec(receipt.experimentId); if (!saved) return invalid("Audio receipt lacks its frozen source experiment.");
  const specification = parseExperimentSpec(saved), attempt = getAttempt(receipt.attemptId), evidence = getEvidence(specification.inputs[0]?.evidenceId);
  if (specification.schema !== "forensic-experiment/v1" || !["1", "2"].includes(specification.analyzer.version) || !same(specification.resources, CPU)) return invalid("Audio receipt differs from its supported versioned CPU domain.");
  if (specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, specification.inputs.map(i => i.artifact)) || specification.inputs.length !== 1 || specification.inputs[0].role !== "source" || specification.inputs[0].artifact.storage !== "originals" || !evidence || evidence.caseId !== caseId || !same(evidence.original, specification.inputs[0].artifact) || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)) return invalid("Audio receipt, settled attempt or immutable source differs.");
  parseAudioInspectionParameters(specification.parameters);
  const base = { evidence, specification, receipt };
  if (receipt.completion !== "complete") {
    if (specification.analyzer.version === "2" && receipt.findings.length !== 0 && !workerFailureNoticeOf(receipt)) return invalid("Failed audio revision2 cannot publish endpoint observations.");
    return { schema: "forensic-audio-inspection-view/v1", ...base, report: null, reportArtifact: null, nativeArtifacts: null, preview: null };
  }
  const checked = await validate(specification, receipt.attemptId, receipt.outputs, receipt.execution.service, receipt.findings, receipt.limitations);
  return { schema: "forensic-audio-inspection-view/v1", ...base, report: checked.report, reportArtifact: { ...checked.artifact, url: `/api/forensics/artifacts/${checked.artifact.id}?caseId=${caseId}` }, nativeArtifacts: { prefix: checked.prefix, selected: checked.selected }, preview: { ...checked.report.preview, artifact: checked.wav, url: `/api/forensics/artifacts/${checked.wav.id}?caseId=${caseId}&display=wav&receiptId=${receipt.id}` }, ...(checked.encodingEndpoints ? { encodingEndpoints: { report: checked.encodingEndpoints.report, artifact: { ...checked.encodingEndpoints.artifact, url: `/api/forensics/artifacts/${checked.encodingEndpoints.artifact.id}?caseId=${caseId}` } } } : {}) };
}
/** One explicit complete receipt owns one selected-native WAV capability.
 * No source, arbitrary proxy or another receipt's derived artifact is playable. */
export async function readGovernedAudioPreview(receiptId: string, caseId: string, artifactId: string): Promise<{ artifact: ArtifactRef; bytes: Buffer }> {
  const view = await readAudioInspection(receiptId, caseId);
  if (view.receipt.completion !== "complete" || !view.report || !view.preview || !view.nativeArtifacts || view.preview.artifact.id !== artifactId) throw new ForensicError("Only this complete audio receipt's exact governed WAV may play inline.", 403, "audio-display-permission");
  return { artifact: view.preview.artifact, bytes: Buffer.from(await readArtifactBytes(view.preview.artifact, AUDIO_INSPECTION_LIMITS.maxPreviewBytes)) };
}
