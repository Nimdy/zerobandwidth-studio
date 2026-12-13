import "server-only";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { ForensicError, forensicId, parseExperimentSpec, parseForensicReceipt, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { getAttempt, getEvidence, getExperimentSpec, getForensicCase, getForensicReceipt, listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { AUDIO_INSPECTION_PYTHON_SHA256 } from "./audio-types";
import { parseAudioRetainedJson } from "./audio-read-server";
import {
  AUDIO_NAVIGATION_DECODER as D, AUDIO_NAVIGATION_LIMITS as L, AUDIO_NAVIGATION_LIMITATIONS,
  AUDIO_NAVIGATION_SPECTROGRAM as S, audioNavigationExpandedFrame, audioNavigationRational as rational,
  audioNavigationSame as same, parseAudioNavigationEnvelope, parseAudioNavigationFrameIndex,
  parseAudioNavigationParameters, parseAudioNavigationReport,
  type AudioNavigationCompactFrame, type AudioNavigationEnvelope, type AudioNavigationFrameIndex,
  type AudioNavigationNative, type AudioNavigationRational, type AudioNavigationRecord,
  type AudioNavigationReport, type AudioNavigationSelectionPart, type AudioNavigationStats, type AudioNavigationWave,
} from "./audio-navigation-types";
import type { AudioNavigationView } from "./audio-navigation-view-types";
import { refusalText } from "@/lib/server/refusal-text";

const CPU = { ramBytes: L.maxRamBytes, scratchBytes: L.maxScratchBytes, threads: 1, timeoutSeconds: 120, gpu: false };
const H = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const invalid = (message: string): never => { throw new ForensicError(message, 409, "audio-navigation-integrity"); };
type Row = Record<string, unknown>;
const object = (value: unknown): Row => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid("Retained audio observation is not an object.");
  return value as Row;
};
function checked<T>(label: string, action: () => T): T {
  try { return action(); } catch (error) {
    if (error instanceof ForensicError) throw error;
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return invalid(`${label}: ${refusalText(error, "invalid retained data", "Reading retained audio navigation data failed")}`);
  }
}
async function checkedAsync<T>(label: string, action: () => Promise<T>): Promise<T> {
  try { return await action(); } catch (error) {
    if (error instanceof ForensicError) throw error;
    /* A record parser's own refusal keeps its words; any other failure's text goes to the server log (P0 #18). */
    return invalid(`${label}: ${refusalText(error, "invalid retained data", "Reading retained audio navigation data failed")}`);
  }
}
function integer(value: unknown, low: number, high: number): number {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || (value as number) < low || (value as number) > high) return invalid("Retained integer exceeds the fixed audio domain.");
  return value as number;
}
function tick(value: unknown): string | null {
  if (value === undefined || value === null || ["N/A", "NOPTS", "AV_NOPTS_VALUE", "-9223372036854775808"].includes(String(value))) return null;
  if (typeof value === "number" && Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== "string" || !/^(?:0|-?[1-9][0-9]{0,18})$/.test(value) || BigInt(value) <= -(BigInt(1) << BigInt(63)) || BigInt(value) >= BigInt(1) << BigInt(63)) return invalid("Retained timestamp is not an available exact int64.");
  return value;
}
function timeBase(value: unknown): AudioNavigationRational | null {
  if (value === undefined || value === null || value === "N/A" || value === "0/0") return null;
  const match = typeof value === "string" && /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(value);
  if (!match) return invalid("Retained native timebase is not positive and exact.");
  const result = rational(BigInt(match[1]), BigInt(match[2]));
  if (BigInt(result.numerator) > BigInt(2147483647) || BigInt(result.denominator) > BigInt(2147483647)) return invalid("Native timebase exceeds the observed rational domain.");
  return result;
}
function declaration(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" && Number.isSafeInteger(value)) value = String(value);
  if (typeof value !== "string" || value.length > 4096 || /[\x00-\x1f]/.test(value)) return invalid("Retained declaration is outside its bounded text domain.");
  return value;
}
function layout(value: unknown): string | null {
  if (value === undefined || value === null || value === "unknown" || /^[0-9]+ channels?$/.test(String(value))) return null;
  const result = declaration(value);
  if (!result) return invalid("Invalid native channel-layout declaration.");
  return result;
}
const record = (basename: string, bytes: Uint8Array): AudioNavigationRecord => ({ basename, sha256: H(bytes), byteLength: bytes.byteLength });
function at(raw: string | null, base: AudioNavigationRational | null): AudioNavigationRational | null {
  return raw === null || base === null ? null : rational(BigInt(raw) * BigInt(base.numerator), BigInt(base.denominator));
}
function plusOffset(value: AudioNavigationRational | null, samples: number, rate: number): AudioNavigationRational | null {
  if (value === null) return null;
  return rational(BigInt(value.numerator) * BigInt(rate) + BigInt(samples) * BigInt(value.denominator), BigInt(value.denominator) * BigInt(rate));
}

/** Parse the actual retained RIFF chunks. The native payload never has an
 * assumed fixed offset and no acquired encoded original is parsed in Next. */
function wave(bytes: Buffer, basename: string, maximum: number): AudioNavigationWave {
  if (bytes.length < 44 || bytes.length > maximum || bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE" || bytes.readUInt32LE(4) + 8 !== bytes.length) return invalid("Recorded WAVE is not one complete bounded RIFF object.");
  type Format = Pick<AudioNavigationWave, "formatTag" | "subFormat" | "sampleRate" | "channelCount" | "byteRate" | "blockAlign" | "scalarBits" | "validBits" | "channelMask">;
  let format: Format | null = null, payload: { dataOffset: number; dataByteLength: number } | null = null, offset = 12;
  const chunks: AudioNavigationWave["chunks"] = [];
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length || chunks.length >= 1024) return invalid("Recorded WAVE has malformed or excessive chunk headers.");
    const idBytes = bytes.subarray(offset, offset + 4), id = idBytes.toString("ascii"), size = bytes.readUInt32LE(offset + 4), dataOffset = offset + 8, padded = size + size % 2;
    if ([...idBytes].some(c => c < 32 || c > 126) || dataOffset + padded > bytes.length) return invalid("Recorded RIFF chunk has an invalid identity or extent.");
    chunks.push({ id, offset, dataOffset, byteLength: size, paddedByteLength: padded });
    if (id === "fmt ") {
      if (format || payload || size < 16) return invalid("Recorded WAVE has duplicate or reordered format chunks.");
      const tag = bytes.readUInt16LE(dataOffset), channels = bytes.readUInt16LE(dataOffset + 2), rate = bytes.readUInt32LE(dataOffset + 4), byteRate = bytes.readUInt32LE(dataOffset + 8), align = bytes.readUInt16LE(dataOffset + 12), bits = bytes.readUInt16LE(dataOffset + 14);
      if (![1, 65534].includes(tag) || ![1, 2].includes(channels) || ![16, 32].includes(bits)) return invalid("Recorded WAVE is outside packed S16/S32 mono/stereo PCM.");
      integer(rate, 1, L.maxSampleRate);
      let validBits = bits, mask: number | null = null;
      if (tag === 65534) {
        if (size !== 40 || bytes.readUInt16LE(dataOffset + 16) !== 22 || !bytes.subarray(dataOffset + 24, dataOffset + 40).equals(Buffer.from("0100000000001000800000aa00389b71", "hex"))) return invalid("Recorded WAVE is not the fixed extensible integer PCM format.");
        validBits = integer(bytes.readUInt16LE(dataOffset + 18), 1, bits); mask = bytes.readUInt32LE(dataOffset + 20);
        if (mask !== 0 && [...mask.toString(2)].filter(bit => bit === "1").length !== channels) return invalid("Recorded WAVE channel mask/count declarations disagree.");
      } else if (![16, 18].includes(size) || size === 18 && bytes.readUInt16LE(dataOffset + 16) !== 0) return invalid("Recorded WAVE has an unsupported PCM extension.");
      if (align !== channels * bits / 8 || byteRate !== rate * align) return invalid("Recorded WAVE scalar/rate/block identities disagree.");
      format = { formatTag: tag, subFormat: "PCM_INTEGER", sampleRate: rate, channelCount: channels, byteRate, blockAlign: align, scalarBits: bits as 16 | 32, validBits, channelMask: mask };
    } else if (id === "data") {
      if (!format || payload || dataOffset > L.maxWaveHeaderBytes || !size || size % format.blockAlign) return invalid("Recorded WAVE has missing, duplicate, late or incomplete PCM data.");
      payload = { dataOffset, dataByteLength: size };
    }
    offset = dataOffset + padded;
  }
  if (!format || !payload || offset !== bytes.length) return invalid("Recorded WAVE lacks complete format/data closure.");
  return { ...record(basename, bytes), container: "RIFF/WAVE", ...format, ...payload,
    sampleFrames: payload.dataByteLength / format.blockAlign, dataSha256: H(bytes.subarray(payload.dataOffset, payload.dataOffset + payload.dataByteLength)), chunks,
    timing: "concatenated-decoder-output-samples;timestamp-gaps-not-filled" };
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let value = n; for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; return value >>> 0; });
function crc32(bytes: Uint8Array): number { let crc = 0xffffffff; for (const value of bytes) crc = crc >>> 8 ^ CRC_TABLE[(crc ^ value) & 255]; return (crc ^ 0xffffffff) >>> 0; }
/** CRC and bounded raster validation for the exact governed display PNG only.
 * No spectral measurement is inferred from its pixels. */
function spectrum(bytes: Buffer): AudioNavigationReport["artifacts"]["spectrogram"] {
  if (bytes.length < 45 || bytes.length > L.maxSpectrogramBytes || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return invalid("Recorded spectrum is not a bounded PNG.");
  let offset = 8, count = 0, header = false, ended = false;
  const image: Buffer[] = [];
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length || count >= 4096) return invalid("Recorded spectrum has malformed/excessive PNG chunks.");
    const length = bytes.readUInt32BE(offset), end = offset + length + 12;
    if (end > bytes.length) return invalid("Recorded spectrum PNG is truncated.");
    const kind = bytes.toString("ascii", offset + 4, offset + 8), data = bytes.subarray(offset + 8, end - 4);
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return invalid("Recorded spectrum PNG CRC differs.");
    if (kind === "IHDR") {
      if (header || offset !== 8 || length !== 13 || data.readUInt32BE(0) !== 1280 || data.readUInt32BE(4) !== 512 || !data.subarray(8).equals(Buffer.from([8, 2, 0, 0, 0]))) return invalid("Recorded spectrum PNG has a substituted RGB8 raster.");
      header = true;
    }
    if (kind === "IDAT") { if (!header || ended) return invalid("Recorded spectrum PNG data is outside its header/end."); image.push(data); }
    if (kind === "IEND") { if (length !== 0 || end !== bytes.length) return invalid("Recorded spectrum PNG has trailing data."); ended = true; }
    offset = end; count++;
  }
  if (!header || !ended || !image.length) return invalid("Recorded spectrum lacks a complete PNG raster.");
  const expected = 512 * (1280 * 3 + 1), compressed = Buffer.concat(image);
  const inflated = checked("Recorded spectrum raster", () => inflateSync(compressed, { maxOutputLength: expected + 1, info: true })) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
  if (!Buffer.isBuffer(inflated.buffer) || inflated.buffer.length !== expected || inflated.engine.bytesWritten !== compressed.length) return invalid("Recorded spectrum compressed raster exceeds its fixed domain.");
  for (let i = 0; i < expected; i += 1280 * 3 + 1) if (inflated.buffer[i] > 4) return invalid("Recorded spectrum has an unsupported PNG row filter.");
  return { ...record("audio-spectrogram.png", bytes), width: 1280, height: 512, bitDepth: 8, colorType: 2, displayOnly: true, recipe: S };
}
function adler(bytes: Uint8Array): string {
  let a = 0, b = 0;
  for (let i = 0; i < bytes.length;) { const end = Math.min(bytes.length, i + 5552); while (i < end) { a += bytes[i++]; b += a; } a %= 65521; b %= 65521; }
  return (((b << 16 | a) >>> 0).toString(16).padStart(8, "0")).toUpperCase();
}

interface SourcePlan { native: AudioNavigationNative; audio: Row; frames: Row[]; sampleFrames: number; stride: number }
function sourcePlan(value: unknown, report: AudioNavigationReport): SourcePlan {
  const probe = object(value), container = object(probe.format);
  if (container.format_name !== "wav" || !Array.isArray(probe.streams) || probe.streams.length !== 1 || !Array.isArray(probe.frames) || probe.frames.length < 1 || probe.frames.length > L.maxNativeFrames) return invalid("Navigation requires complete bounded PCM WAVE stream observations.");
  const audio = object(probe.streams[0]);
  if (audio.index !== report.policy.streamIndex || audio.codec_type !== "audio") return invalid("Probe substituted the selected absolute audio stream.");
  const sourceBits = audio.codec_name === "pcm_s16le" ? 16 : audio.codec_name === "pcm_s24le" ? 24 : audio.codec_name === "pcm_s32le" ? 32 : invalid("Source codec is outside the fixed PCM navigation domain.");
  const fmt = sourceBits === 16 ? "s16" : "s32", bits = sourceBits === 16 ? 16 : 32;
  if (audio.sample_fmt !== fmt || audio.bits_per_sample !== sourceBits || typeof audio.sample_rate !== "string" || !/^[1-9][0-9]*$/.test(audio.sample_rate)) return invalid("Source/native integer PCM domain differs.");
  const rate = integer(Number(audio.sample_rate), 1, L.maxSampleRate), channels = integer(audio.channels, 1, 2), channelLayout = layout(audio.channel_layout), frames: Row[] = [];
  let total = 0;
  for (const raw of probe.frames) {
    const f = object(raw);
    if (f.media_type !== "audio" || f.stream_index !== report.policy.streamIndex || f.sample_fmt !== fmt || f.channels !== channels || layout(f.channel_layout) !== channelLayout || f.sample_rate !== undefined && String(f.sample_rate) !== String(rate)) return invalid("Complete probe frame scalar/channel/stream domain changed.");
    total += integer(f.nb_samples, 1, L.maxFrameSamples); frames.push(f);
  }
  if (total > L.maxDecodedSampleFrames || total > rate * L.maxOccupiedSeconds || report.policy.startSample + report.policy.sampleCount > total) return invalid("Complete native sample coverage or occupied duration exceeds the fixed envelope.");
  const stride = channels * bits / 8, waveUpper = total * stride + L.maxWaveHeaderBytes;
  if (waveUpper > L.maxWaveBytes) return invalid("Complete native WAVE cannot fit its fixed allocation.");
  const native: AudioNavigationNative = { sourcePcmCodec: audio.codec_name as AudioNavigationNative["sourcePcmCodec"], sourceBitsPerSample: sourceBits, nativeSampleFormat: fmt, storedSampleFormat: `${fmt}le`, scalarBits: bits, scaleDenominator: String(BigInt(1) << BigInt(bits - 1)), sampleRate: rate, channelCount: channels, channelLayout, channelOrder: "native-decoder-order", byteOrder: "little-endian" };
  if (!same(native, report.native)) return invalid("Report substituted the retained native PCM domain.");
  const declarations = { containerFormat: declaration(container.format_name), codecName: declaration(audio.codec_name), sampleFormat: declaration(audio.sample_fmt), sampleRate: declaration(audio.sample_rate), channels,
    channelLayout: declaration(audio.channel_layout), bitsPerSample: audio.bits_per_sample ?? null, bitsPerRawSample: declaration(audio.bits_per_raw_sample), timeBase: declaration(audio.time_base), startPts: tick(audio.start_pts), durationTs: declaration(audio.duration_ts), nbFrames: declaration(audio.nb_frames), interpretation: "retained-declarations;not-independent-capture-verification" };
  if (!same(report.declarations, declarations)) return invalid("Declared source properties differ from retained probe bytes.");
  return { native, audio, frames, sampleFrames: total, stride };
}
interface DecoderRow { ordinal: number; pts: string | null; format: string; channels: number; layout: string | null; rate: number; count: number; checksum: string; planes: string[] }
function frameIndex(probe: SourcePlan, waveRecord: AudioNavigationWave, waveBytes: Buffer, log: Buffer, sourceSha: string): AudioNavigationFrameIndex {
  const n = probe.native;
  if (waveRecord.sampleFrames !== probe.sampleFrames || waveRecord.sampleRate !== n.sampleRate || waveRecord.channelCount !== n.channelCount || waveRecord.scalarBits !== n.scalarBits) return invalid("Recorded WAVE differs from complete native sample observations.");
  const text = checked("Decoder log UTF-8", () => new TextDecoder("utf-8", { fatal: true }).decode(log));
  if (!log.length || log.length > L.maxDecoderLogBytes || /Error while|Error (?:decoding|encoding)|Invalid data found|Conversion failed|Packet corrupt|corrupt input|Invalid PCM packet|non monotonically/i.test(text)) return invalid("Native decoder retained a failure or missing log.");
  const rows: Record<"native" | "packed", DecoderRow[]> = { native: [], packed: [] }, bases: Array<{ timeBase: AudioNavigationRational | null; format: string; rate: number; layout: string | null }> = [];
  const graph = /\[graph_[^\]]+\]\s+tb:([0-9]+\/[0-9]+) samplefmt:(\S+) samplerate:([0-9]+) chlayout:(.+)/;
  const entry = /\[ashowinfo@(native|packed) @ [^\]]+\]\s+n:([0-9]+) pts:(\S+) pts_time:\S+ (?:pos:\S+ )?fmt:(\S+) channels:([0-9]+) chlayout:(.*?) rate:([0-9]+) nb_samples:([0-9]+) checksum:([0-9A-Fa-f]{8}) plane_checksums: \[([^\]]*)\]/;
  for (const line of text.split(/\r?\n/)) {
    const g = graph.exec(line); if (g) bases.push({ timeBase: timeBase(g[1]), format: g[2], rate: Number(g[3]), layout: layout(g[4]) });
    const r = entry.exec(line);
    if (r) { const planes = r[10].trim().split(/\s+/).filter(Boolean); if (planes.length !== 1 || !/^[a-fA-F0-9]{8}$/.test(planes[0])) return invalid("Native decoder did not retain exactly one packed checksum plane."); rows[r[1] as "native" | "packed"].push({ ordinal: Number(r[2]), pts: tick(r[3]), format: r[4], channels: Number(r[5]), layout: layout(r[6]), rate: Number(r[7]), count: Number(r[8]), checksum: r[9].toUpperCase(), planes: planes.map(p => p.toUpperCase()) }); }
  }
  if (bases.length > 1 || rows.native.length !== probe.frames.length || rows.packed.length !== probe.frames.length || bases.length && (bases[0].format !== n.nativeSampleFormat || bases[0].rate !== n.sampleRate || bases[0].layout !== n.channelLayout)) return invalid("Probe/decoder complete-frame count or buffer-source domain differs.");
  const probeBase = timeBase(probe.audio.time_base), filterBase = bases[0]?.timeBase ?? null, frames: AudioNavigationCompactFrame[] = [];
  let sample = 0;
  for (const [i, observed] of probe.frames.entries()) {
    const count = observed.nb_samples as number, offset = waveRecord.dataOffset + sample * probe.stride, raw = waveBytes.subarray(offset, offset + count * probe.stride), checksum = adler(raw), a = rows.native[i], b = rows.packed[i];
    for (const r of [a, b]) if (r.ordinal !== i || r.format !== n.nativeSampleFormat || r.channels !== n.channelCount || r.layout !== n.channelLayout || r.rate !== n.sampleRate || r.count !== count || r.checksum !== checksum || !same(r.planes, [checksum])) return invalid("Retained PCM does not join to the exact native frame metadata/checksums.");
    const rawPts = tick(observed.pts), probeAt = at(rawPts, probeBase), filterAt = at(a.pts, filterBase);
    if (a.pts !== b.pts || probeAt !== null && filterAt !== null && !same(probeAt, filterAt)) return invalid("Probe/source-filter or identity packed-filter PTS do not join exactly.");
    frames.push({ frameOrdinal: i, probeFrameOrdinal: i, firstSampleOrdinal: sample, sampleCount: count, rawPts, bestEffortTimestamp: tick(observed.best_effort_timestamp), packetDts: tick(observed.pkt_dts), sourceFilterRawPts: a.pts, packedFilterRawPts: b.pts, nativeChecksum: checksum, nativePlaneChecksums: [checksum], packedChecksum: checksum, packedPlaneChecksums: [checksum], payloadSha256: H(raw), waveByteOffset: offset, waveByteLength: raw.length }); sample += count;
  }
  return parseAudioNavigationFrameIndex({ schema: "forensic-audio-navigation-frame-index/v1", method: "audio-navigation/v1", sourceSha256: sourceSha, waveSha256: waveRecord.sha256, sampleRate: n.sampleRate, channelCount: n.channelCount, frameCount: frames.length, sampleFrames: sample,
    nativeSampleFormat: n.nativeSampleFormat, packedSampleFormat: n.nativeSampleFormat, channelLayout: n.channelLayout, probeTimeBase: probeBase, sourceFilterTimeBase: filterBase, packedFilterTimeBase: null, frames });
}

interface Accumulator { low: bigint | null; high: bigint | null; sum: bigint; squares: bigint; zeros: number }
const empty = (): Accumulator => ({ low: null, high: null, sum: BigInt(0), squares: BigInt(0), zeros: 0 });
function stats(acc: readonly Accumulator[], count: number, scale: bigint): AudioNavigationStats[] {
  return acc.map((a, channelIndex) => { if (a.low === null || a.high === null) return invalid("Empty native sample measurement."); const magnitude = -a.low > a.high ? -a.low : a.high, mean = rational(a.squares, BigInt(count) * scale * scale);
    return { channelIndex, sampleCount: count, minQ: String(a.low), maxQ: String(a.high), sumQ: String(a.sum), sumSquaresQ: String(a.squares), zeroCount: a.zeros, scaleDenominator: String(scale), peakExact: rational(magnitude, scale), meanSquareExact: mean, rmsApprox: Math.sqrt(Number(mean.numerator) / Number(mean.denominator)) }; });
}
function sameStats(actual: readonly AudioNavigationStats[], expected: readonly AudioNavigationStats[]): boolean {
  return actual.length === expected.length && actual.every((s, i) => { const { rmsApprox, ...exact } = s, { rmsApprox: target, ...truth } = expected[i]; return same(exact, truth) && typeof rmsApprox === "number" && Number.isFinite(rmsApprox) && rmsApprox >= 0 && Math.abs(rmsApprox - target) <= 1e-12; });
}
function measurements(bytes: Buffer, w: AudioNavigationWave, n: AudioNavigationNative, sourceSha: string, report: AudioNavigationReport): AudioNavigationEnvelope {
  const channels = n.channelCount, scale = BigInt(n.scaleDenominator), width = n.scalarBits / 8, stride = w.blockAlign, count = Math.min(L.maxEnvelopeBins, w.sampleFrames), whole = Array.from({ length: channels }, empty);
  function accumulate(first: number, end: number): Accumulator[] {
    const acc = Array.from({ length: channels }, empty);
    for (let sample = first; sample < end; sample++) for (let c = 0; c < channels; c++) { const offset = w.dataOffset + sample * stride + c * width, q = BigInt(width === 2 ? bytes.readInt16LE(offset) : bytes.readInt32LE(offset)), a = acc[c]; a.low = a.low === null || q < a.low ? q : a.low; a.high = a.high === null || q > a.high ? q : a.high; a.sum += q; a.squares += q * q; if (q === BigInt(0)) a.zeros++; }
    return acc;
  }
  const bins = [];
  for (let i = 0; i < count; i++) {
    const first = Math.floor(i * w.sampleFrames / count), end = Math.floor((i + 1) * w.sampleFrames / count), acc = accumulate(first, end);
    bins.push({ binIndex: i, startSample: first, endSampleExclusive: end, sampleCount: end - first, channels: stats(acc, end - first, scale) });
    acc.forEach((a, c) => { const total = whole[c]; total.low = total.low === null || a.low! < total.low ? a.low : total.low; total.high = total.high === null || a.high! > total.high ? a.high : total.high; total.sum += a.sum; total.squares += a.squares; total.zeros += a.zeros; });
  }
  if (!sameStats(report.wholeChannels, stats(whole, w.sampleFrames, scale)) || !sameStats(report.selectedChannels, stats(accumulate(report.policy.startSample, report.policy.startSample + report.policy.sampleCount), report.policy.sampleCount, scale))) return invalid("Recorded channel sample quantities do not recompute from the exact retained PCM.");
  return { schema: "forensic-audio-navigation-envelope/v1", method: "audio-navigation/v1", sourceSha256: sourceSha, waveSha256: w.sha256, sampleRate: n.sampleRate, channelCount: channels, scalarBits: n.scalarBits, scaleDenominator: String(scale), sampleFrames: w.sampleFrames, binCount: count, bins };
}
function selection(index: AudioNavigationFrameIndex, report: AudioNavigationReport, waveBytes: Buffer): void {
  const p = report.policy, w = report.artifacts.wave, stride = w.blockAlign, end = p.startSample + p.sampleCount, parts: AudioNavigationSelectionPart[] = [];
  let selectedOffset = 0;
  for (const f of index.frames) {
    const left = Math.max(p.startSample, f.firstSampleOrdinal), right = Math.min(end, f.firstSampleOrdinal + f.sampleCount);
    if (left < right) { const length = (right - left) * stride; parts.push({ sourceFrameOrdinal: f.frameOrdinal, firstSelectedSampleOrdinal: left, offsetInSourceFrame: left - f.firstSampleOrdinal, sampleCount: right - left, waveByteOffset: w.dataOffset + left * stride, selectedByteOffset: selectedOffset, byteLength: length }); selectedOffset += length; }
  }
  if (selectedOffset !== p.sampleCount * stride || !same(parts, report.selectionMap)) return invalid("Selected frame/byte coverage differs from the exact native sample interval.");
  const counts: AudioNavigationReport["timing"]["intervalCounts"] = { probe: { AGREES: 0, GAP: 0, OVERLAP: 0, UNKNOWN: 0 }, sourceFilter: { AGREES: 0, GAP: 0, OVERLAP: 0, UNKNOWN: 0 } };
  for (const f of index.frames) { const expanded = audioNavigationExpandedFrame(index, f); if (expanded.intervalFromPrevious) { counts.probe[expanded.intervalFromPrevious.probe.classification]++; counts.sourceFilter[expanded.intervalFromPrevious.sourceFilter.classification]++; } }
  function point(part: AudioNavigationSelectionPart, kind: "probeClock" | "sourceFilterClock", finish = false): AudioNavigationRational | null {
    return plusOffset(audioNavigationExpandedFrame(index, index.frames[part.sourceFrameOrdinal])[kind].presentationTime, part.offsetInSourceFrame + (finish ? part.sampleCount : 0), index.sampleRate);
  }
  const first = audioNavigationExpandedFrame(index, index.frames[0]);
  const timing: AudioNavigationReport["timing"] = { sampleOrder: "continuous-decoder-output-from-source-start", sourceProbeOrigin: first.probeClock.presentationTime, sourceFilterOrigin: first.sourceFilterClock.presentationTime, intervalCounts: counts,
    selected: { probeStart: point(parts[0], "probeClock"), probeEndExclusive: point(parts[parts.length - 1], "probeClock", true), filterStart: point(parts[0], "sourceFilterClock"), filterEndExclusive: point(parts[parts.length - 1], "sourceFilterClock", true), occupiedStartSeconds: rational(BigInt(p.startSample), BigInt(index.sampleRate)), occupiedDurationSeconds: rational(BigInt(p.sampleCount), BigInt(index.sampleRate)), captureTime: "UNKNOWN" }, playback: "occupied-sample-time;timestamp-gaps-not-filled" };
  if (!same(report.timing, timing)) return invalid("Recorded source/filter/occupied clocks differ; no timing fallback is permitted.");
  // Access uses the independently parsed RIFF data offset, never a fixed header.
  if (w.dataOffset + end * stride > waveBytes.length) return invalid("Selected native bytes escape the complete retained WAVE.");
}
function selectedWave(source: Buffer, w: AudioNavigationWave, p: AudioNavigationReport["policy"]): Buffer {
  const raw = source.subarray(w.dataOffset + p.startSample * w.blockAlign, w.dataOffset + (p.startSample + p.sampleCount) * w.blockAlign), header = Buffer.alloc(68);
  header.write("RIFF", 0, "ascii"); header.writeUInt32LE(60 + raw.length, 4); header.write("WAVEfmt ", 8, "ascii"); header.writeUInt32LE(40, 16); header.writeUInt16LE(65534, 20); header.writeUInt16LE(w.channelCount, 22); header.writeUInt32LE(w.sampleRate, 24); header.writeUInt32LE(w.byteRate, 28); header.writeUInt16LE(w.blockAlign, 32); header.writeUInt16LE(w.scalarBits, 34); header.writeUInt16LE(22, 36); header.writeUInt16LE(w.validBits, 38); header.writeUInt32LE(w.channelMask ?? 0, 40); Buffer.from("0100000000001000800000aa00389b71", "hex").copy(header, 44); header.write("data", 60, "ascii"); header.writeUInt32LE(raw.length, 64);
  return Buffer.concat([header, raw]);
}

const ENTRIES = "format=format_name:stream=index,codec_type,codec_name,sample_fmt,sample_rate,channels,channel_layout,time_base,bits_per_sample,bits_per_raw_sample,start_pts,duration_ts,nb_frames:frame=media_type,stream_index,pts,pkt_dts,best_effort_timestamp,sample_fmt,sample_rate,nb_samples,channels,channel_layout";
export function audioNavigationCommandArguments(report: AudioNavigationReport): string[][] {
  const fmt = report.native.nativeSampleFormat;
  return [
    ["-v", "error", "-threads", "1", "-max_alloc", "67108864", "-protocol_whitelist", "file,pipe", "-select_streams", String(report.policy.streamIndex), "-show_format", "-show_streams", "-show_frames", "-show_entries", ENTRIES, "-of", "json=compact=1", "{source}"],
    ["-nostdin", "-hide_banner", "-y", "-v", "verbose", "-xerror", "-err_detect", "explode", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-copyts", "-noauto_conversion_filters", "-guess_layout_max", "0", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-map", `0:${report.policy.streamIndex}`, "-vn", "-sn", "-dn", "-map_metadata", "-1", "-af", "ashowinfo@native,ashowinfo@packed", "-c:a", fmt === "s16" ? "pcm_s16le" : "pcm_s32le", "-threads:a", "1", "-sample_fmt", fmt, "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "wav", "{outputs}/audio-navigation.wav"],
    ["-nostdin", "-hide_banner", "-y", "-v", "error", "-xerror", "-max_alloc", "67108864", "-threads", "1", "-filter_threads", "1", "-filter_complex_threads", "1", "-protocol_whitelist", "file,pipe", "-i", "{source}", "-filter_complex", S.filter, "-map", "[spectrum]", "-frames:v", "1", "-an", "-sn", "-dn", "-map_metadata", "-1", "-c:v", "png", "-threads:v", "1", "-pix_fmt", "rgb24", "-f", "image2", "{outputs}/audio-spectrogram.png"],
    ["-I", "-B", "-S", "{tool-script}", "{source}", "{source:0}", "{source:1}", "{source:2}", "{source:3}", "{outputs}"],
  ];
}
export function assertAudioNavigationReportBinding(spec: ExperimentSpec, report: AudioNavigationReport): void {
  if (spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "audio-navigation" || spec.analyzer.version !== "1" || !same(spec.resources, CPU) || spec.inputs.length !== 1) return invalid("Audio navigation requires one immutable original and its exact CPU profile.");
  const input = spec.inputs[0];
  if (input.ordinal !== 0 || input.role !== "source" || input.artifact.storage !== "originals" || input.artifact.role !== "encoded-original" || !same(parseAudioNavigationParameters(spec.parameters), report.policy) || !same(report.input, { evidenceId: input.evidenceId, sha256: input.artifact.sha256, byteLength: input.artifact.byteLength })) return invalid("Audio navigation substituted its frozen source or sample window.");
}
const CAPS: Record<string, number> = { "audio-navigation-input.json": L.maxConfigBytes, "audio-navigation-report.json": L.maxReportBytes, "audio-navigation.wav": L.maxWaveBytes, "audio-selected.wav": L.maxSelectedWaveBytes, "audio-frame-index.json": L.maxFrameIndexBytes, "audio-envelope.json": L.maxEnvelopeBytes, "audio-spectrogram.png": L.maxSpectrogramBytes };
for (let i = 1; i <= 4; i++) for (const suffix of ["stdout", "stderr"]) CAPS[`command-0${i}.${suffix}`] = L.maxProbeBytes;
const EXPECTED = Object.keys(CAPS).sort();
function outputRole(name: string): ArtifactRef["role"] { return name === "audio-navigation.wav" ? "native-decoded" : ["audio-selected.wav", "audio-spectrogram.png"].includes(name) ? "display-proxy" : ["audio-navigation-report.json", "audio-frame-index.json", "audio-envelope.json"].includes(name) ? "analysis-report" : "other"; }
async function readOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], actualExecution: unknown) {
  forensicId(attemptId);
  if (spec.inputs.length !== 1 || spec.schema !== "forensic-experiment/v1" || spec.analyzer.id !== "audio-navigation" || spec.analyzer.version !== "1" || !same(spec.resources, CPU)) return invalid("Audio navigation changed its source count, method or CPU profile.");
  const ds = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  if (ds.length !== EXPECTED.length || outputs.length !== EXPECTED.length || new Set(outputs.map(o => o.id)).size !== EXPECTED.length || new Set(ds.map(d => d.output.id)).size !== EXPECTED.length || !same(ds.map(d => d.outputName).sort(), EXPECTED)) return invalid("Audio navigation retained output closure is incomplete or ambiguous.");
  const artifacts = new Map<string, ArtifactRef>();
  for (const d of ds) {
    const a = d.output;
    if (d.caseId !== spec.caseId || d.experimentId !== spec.id || d.evidenceId !== spec.inputs[0].evidenceId || !same(d.analyzer, spec.analyzer) || d.parametersSha256 !== spec.parametersSha256 || !same(d.parents, [spec.inputs[0].artifact]) || a.storage !== "derived" || a.role !== outputRole(d.outputName) || a.byteLength > CAPS[d.outputName] || !outputs.some(o => same(o, a))) return invalid("Audio output substituted case, attempt, original-source ancestry or role.");
    artifacts.set(d.outputName, a);
  }
  if (outputs.reduce((n, a) => n + a.byteLength, 0) > L.maxScratchBytes) return invalid("Audio output closure exceeds the fixed scratch budget.");
  const bytes = (name: string): Promise<Buffer> => readArtifactBytes(artifacts.get(name)!, CAPS[name]);
  const reportArtifact = artifacts.get("audio-navigation-report.json")!;
  const reportBytes = await bytes("audio-navigation-report.json");
  const report = checked("Recorded audio report", () => parseAudioNavigationReport(parseAudioRetainedJson(reportBytes, L.maxReportBytes)));
  function expected(ref: AudioNavigationRecord): ArtifactRef {
    const a = artifacts.get(ref.basename); if (!a || a.sha256 !== ref.sha256 || a.byteLength !== ref.byteLength) return invalid("Report substituted a retained artifact identity."); return a;
  }
  assertAudioNavigationReportBinding(spec, report);
  if (!same(report.limitations, AUDIO_NAVIGATION_LIMITATIONS)) return invalid("Audio scientific limitations differ from the frozen method.");
  const execution = object(actualExecution), commands = execution.commands;
  if (execution.isolation !== "landlock-seccomp-cgroup/v1" || execution.network !== "denied" || execution.error !== null || !same(execution.resources, CPU) || !Array.isArray(commands) || commands.length !== 4) return invalid("Audio navigation lacks exact settled CPU execution boundaries.");
  const args = audioNavigationCommandArguments(report), tools = ["ffprobe", "ffmpeg", "ffmpeg", "audio_navigation"], caps = [L.maxProbeBytes, report.coverage.decodedSampleFrames * report.native.channelCount * report.native.scalarBits / 8 + L.maxWaveHeaderBytes, L.maxSpectrogramBytes, L.maxFrameIndexBytes];
  for (const [i, raw] of commands.entries()) {
    const c = object(raw), tool = tools[i], exe = i === 3 ? AUDIO_INSPECTION_PYTHON_SHA256 : i === 0 ? D.ffprobeSha256 : D.ffmpegSha256, version = i === 3 ? "audio-navigation/v1; owned stdlib-only packed PCM navigation" : i === 0 ? D.ffprobeVersionFirstLine : D.ffmpegVersionFirstLine;
    if (c.tool !== tool || c.returnCode !== 0 || c.stdout !== `command-0${i + 1}.stdout` || c.stderr !== `command-0${i + 1}.stderr` || c.fileByteCap !== caps[i] || !same(c.arguments, args[i]) || c.executableSha256 !== exe || typeof c.versionOutput !== "string" || c.versionOutput.split("\n")[0] !== version || i === 3 && c.scriptSha256 !== report.methodSourceSha256) return invalid("Audio command recipe, decoder/Python pin or terminal outcome differs.");
  }
  for (const name of ["command-01.stderr", "command-02.stdout", "command-03.stdout", "command-03.stderr", "command-04.stderr"]) if ((await bytes(name)).length) return invalid("Unexpected parser/spectrum/owned-child diagnostic prevents complete audio coverage.");
  for (const ref of [...Object.values(report.retained), ...Object.values(report.artifacts)]) expected(ref);
  const probeRaw = await bytes("command-01.stdout"), log = await bytes("command-02.stderr"), wholeBytes = await bytes("audio-navigation.wav"), selectedBytes = await bytes("audio-selected.wav"), png = await bytes("audio-spectrogram.png");
  const wholeWave = wave(wholeBytes, "audio-navigation.wav", L.maxWaveBytes), selected = wave(selectedBytes, "audio-selected.wav", L.maxSelectedWaveBytes);
  if (!same(wholeWave, report.artifacts.wave) || !same(selected, report.artifacts.selectedWave) || !same(spectrum(png), report.artifacts.spectrogram)) return invalid("Recorded native/display bytes differ from their parsed WAVE/PNG identities.");
  const plan = sourcePlan(parseAudioRetainedJson(probeRaw, L.maxProbeBytes), report);
  const required = report.input.byteLength + probeRaw.length + plan.sampleFrames * plan.stride + L.maxWaveHeaderBytes + report.policy.sampleCount * plan.stride + 68 + L.maxDecoderLogBytes + L.maxSpectrogramBytes + L.maxFrameIndexBytes + L.maxEnvelopeBytes + 2 * L.maxReportBytes + L.maxConfigBytes + 8 * 1024 ** 2;
  if (required > L.maxScratchBytes) return invalid("Complete source/output allocation cannot fit the unchanged scratch profile.");
  const indexBytes = await bytes("audio-frame-index.json"), envelopeBytes = await bytes("audio-envelope.json");
  const recordedIndex = checked("Recorded audio frame index", () => parseAudioNavigationFrameIndex(parseAudioRetainedJson(indexBytes, L.maxFrameIndexBytes))), index = checked("Native audio frame join", () => frameIndex(plan, wholeWave, wholeBytes, log, report.input.sha256));
  if (!same(recordedIndex, index)) return invalid("Recorded frame index substituted a retained probe/decoder/native payload observation.");
  const recordedEnvelope = checked("Recorded audio envelope", () => parseAudioNavigationEnvelope(parseAudioRetainedJson(envelopeBytes, L.maxEnvelopeBytes))), envelope = measurements(wholeBytes, wholeWave, plan.native, report.input.sha256, report);
  if (!same({ ...recordedEnvelope, bins: [] }, { ...envelope, bins: [] }) || recordedEnvelope.bins.some((b, i) => !same({ ...b, channels: [] }, { ...envelope.bins[i], channels: [] }) || !sameStats(b.channels, envelope.bins[i].channels))) return invalid("Recorded envelope bins or channel quantities do not recompute from retained PCM.");
  if (!selectedBytes.equals(selectedWave(wholeBytes, wholeWave, report.policy))) return invalid("Governed selected WAVE differs from the exact canonical native sample slice.");
  selection(index, report, wholeBytes);
  const coverage: AudioNavigationReport["coverage"] = { decodedSampleFrames: plan.sampleFrames, decodedAVFrames: plan.frames.length, occupiedDurationSeconds: rational(BigInt(plan.sampleFrames), BigInt(plan.native.sampleRate)), actualStartSample: report.policy.startSample, actualSampleCount: report.policy.sampleCount, sourceEndOfStream: "OBSERVED_TOOL_COMPLETION", selectionComplete: true, outsideSelection: "overview-only;not-selected-inspection" };
  if (!same(report.coverage, coverage)) return invalid("Recorded audio coverage differs from complete native output.");
  const config = { schema: "forensic-audio-navigation-input/v1", input: report.input, policy: report.policy, decoder: D, methodSourceSha256: report.methodSourceSha256, retained: { probe: record("command-01.stdout", probeRaw), decoderLog: record("command-02.stderr", log) }, wave: record("audio-navigation.wav", wholeBytes), spectrogram: record("audio-spectrogram.png", png) };
  if (!same(report.retained, config.retained) || !same(parseAudioRetainedJson(await bytes("audio-navigation-input.json"), L.maxConfigBytes), config) || !same(parseAudioRetainedJson(await bytes("command-04.stdout"), L.maxReportBytes), report)) return invalid("Audio report substituted its actual consumed config, retained observations or child stdout.");
  return { report, reportArtifact, index: recordedIndex, envelope: recordedEnvelope, whole: artifacts.get("audio-navigation.wav")!, selected: artifacts.get("audio-selected.wav")!, spectrogram: artifacts.get("audio-spectrogram.png")! };
}
export async function validateAudioNavigationOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[], execution: unknown): Promise<void> { await checkedAsync("Audio output validation", () => readOutputs(parseExperimentSpec(spec), attemptId, outputs, execution)); }
export async function readAudioNavigation(receiptId: string, caseId: string): Promise<AudioNavigationView> {
  if (!getForensicCase(caseId)) throw new ForensicError("Audio navigation case not found.", 404);
  const stored = getForensicReceipt(receiptId);
  if (!stored || stored.caseId !== caseId || stored.analyzer.id !== "audio-navigation") throw new ForensicError("Audio navigation receipt not found in this case.", 404);
  const receipt = parseForensicReceipt(stored), saved = getExperimentSpec(receipt.experimentId);
  if (!saved) return invalid("Audio navigation receipt has no frozen specification.");
  const specification = parseExperimentSpec(saved), attempt = getAttempt(receipt.attemptId), input = specification.inputs[0];
  if (specification.caseId !== caseId || specification.schema !== "forensic-experiment/v1" || specification.analyzer.id !== "audio-navigation" || specification.analyzer.version !== "1" || !same(specification.resources, CPU) || specification.inputs.length !== 1 || !input || input.role !== "source" || input.ordinal !== 0 || input.artifact.storage !== "originals" || input.artifact.role !== "encoded-original" || receipt.specSha256 !== specification.specSha256 || !same(receipt.analyzer, specification.analyzer) || receipt.environmentSha256 !== specification.analyzer.environmentSha256 || !same(receipt.inputs, [input.artifact]) || !attempt || attempt.caseId !== caseId || attempt.experimentId !== specification.id || ["queued", "running"].includes(attempt.status)) return invalid("Audio receipt, source experiment or terminal attempt identity differs.");
  checked("Frozen audio policy", () => parseAudioNavigationParameters(specification.parameters));
  const evidence = getEvidence(input.evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, input.artifact)) return invalid("Audio navigation acquired source differs from the receipt.");
  const base = { schema: "forensic-audio-navigation-view/v1" as const, evidence, specification, receipt };
  if (receipt.completion !== "complete") return { ...base, report: null, reportArtifact: null, frameIndex: null, envelope: null, whole: null, selection: null, spectrogram: null };
  if (attempt.status !== "succeeded") return invalid("Complete audio navigation has no successful terminal attempt.");
  const found = await checkedAsync("Recorded audio navigation", () => readOutputs(specification, receipt.attemptId, receipt.outputs, receipt.execution.service)), url = (artifact: ArtifactRef, display: "audio-navigation" | "png") => `/api/forensics/artifacts/${artifact.id}?caseId=${caseId}&display=${display}&receiptId=${receipt.id}`;
  return { ...base, report: found.report, reportArtifact: { ...found.reportArtifact, url: `/api/forensics/artifacts/${found.reportArtifact.id}?caseId=${caseId}` }, frameIndex: found.index, envelope: found.envelope, whole: { artifact: found.whole, url: url(found.whole, "audio-navigation") }, selection: { artifact: found.selected, url: url(found.selected, "audio-navigation") }, spectrogram: { artifact: found.spectrogram, url: url(found.spectrogram, "png") } };
}
/** Only this complete same-case receipt grants playback of its two exact WAVE
 * artifacts. Native roles gain no general inline or derived-input permission. */
export async function readGovernedAudioNavigation(receiptId: string, caseId: string, artifactId: string): Promise<ArtifactRef> {
  const view = await readAudioNavigation(receiptId, caseId);
  const artifact = [view.whole?.artifact, view.selection?.artifact].find(a => a?.id === artifactId);
  if (view.receipt.completion !== "complete" || !view.report || !artifact) throw new ForensicError("Only this complete audio navigation receipt's exact whole or selected WAVE may play inline.", 403, "audio-navigation-display-permission");
  return artifact;
}
