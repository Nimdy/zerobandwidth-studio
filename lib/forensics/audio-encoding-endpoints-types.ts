/** Prospective supplement; the frozen v1 native-carrier counts keep their meaning. */
import { createHash } from "node:crypto";
import { ForensicError, type Finding, type ForensicJson } from "./contracts";
import { parseAudioInspectionReport, sameAudioInspectionValue as same, type AudioInspectionReport } from "./audio-types";
export const AUDIO_ENCODING_ENDPOINTS_METHOD = "audio-encoding-endpoints/v1";
export const AUDIO_ENCODING_ENDPOINTS_VERSION_OUTPUT = `${AUDIO_ENCODING_ENDPOINTS_METHOD}; owned stdlib-only declared-PCM endpoint counts`;
export const AUDIO_ENCODING_ENDPOINTS_ARGUMENTS = ["-I", "-B", "-S", "{tool-script}", "{source}", "{source:0}", "{source:1}"];
export const AUDIO_ENCODING_ENDPOINTS_PARENT_SHA256 = "4c83d2f64538d121fa82d862434d61a15bfb1800b3cd30aa366543ab5825ec56";
export const AUDIO_ENCODING_ENDPOINTS_LIMITS = { maxParentReportBytes: 4194304, maxHeaderBytes: 1048576, maxSelectedBytes: 8388608, maxReportBytes: 1048576, maxInputBytes: 134217728, maxSelectedSampleFrames: 262144, maxDecodedSampleFrames: 2880000, maxChannels: 8, maxSampleRate: 192000, maxRamBytes: 2147483648, maxScratchBytes: 268435456, threads: 1, timeoutSeconds: 120, gpu: false };
export const AUDIO_ENCODING_ENDPOINTS_LIMITATIONS = [
  "Counts concern only the exact selected decoder-output samples bound to the unchanged audio-inspection/v1 component, not the whole recording.",
  "Source codec and bit-depth fields are declarations. Compatible carrier alignment is observed separately and does not prove physical acquisition precision.",
  "Declared-encoding endpoints and native carrier extrema are separate quantities. Historical v1 carrier counts are preserved, not relabeled or corrected in place.",
  "Endpoint values do not establish physical microphone or analog clipping, editing, speaker identity, voice cloning or authenticity.",
  "Unsupported, missing or conflicting codec/depth information and unmatched scalar alignment yield UNAVAILABLE endpoint counts; no rounding, truncation or inference repairs the domain.",
];
type RecordIdentity = { basename: string; sha256: string; byteLength: number };
export interface AudioEncodingEndpointsReport {
  schema: "forensic-audio-encoding-endpoints/v1"; method: "audio-encoding-endpoints/v1"; methodSourceSha256: string;
  input: AudioInspectionReport["input"]; policy: AudioInspectionReport["policy"];
  parentComponent: { schema: "forensic-audio-inspection/v1"; method: "audio-inspection/v1"; methodSourceSha256: string; report: RecordIdentity };
  retained: { header: RecordIdentity; selectedRaw: RecordIdentity };
  declarations: { codecName: string | null; bitsPerSample: number | null; bitsPerRawSample: string | null; interpretation: string };
  native: Pick<AudioInspectionReport["native"], "nativeSampleFormat" | "storedSampleFormat" | "scalarBits" | "scalarScaleDenominator" | "sampleRate" | "channelCount" | "byteOrder" | "channelOrder">;
  eligibility: { status: "AVAILABLE" | "UNAVAILABLE"; reason: string | null; basis: string };
  encodedDomain: { encodedBits: number; carrierBits: number; leastSignificantZeroBits: number; encodedMinimumCode: string; encodedMaximumCode: string; carrierMinimumQ: string; carrierMaximumQ: string } | null;
  alignment: { status: "UNAVAILABLE" | "NOT_ALIGNED" | "ALIGNED"; requiredZeroLowBits: number | null; inspectedScalarCount: number; misalignedScalarCount: number | null };
  channels: { channelIndex: number; sampleCount: number; nativeCarrierMinimumCodeCount: number | null; nativeCarrierMaximumCodeCount: number | null; misalignedScalarCount: number | null; negativeEncodedEndpointCount: number | null; positiveEncodedEndpointCount: number | null }[];
  coverage: { streamIndex: number; startSample: number; sampleCount: number; selectionComplete: true; outsideSelection: "uninspected" };
  inferences: Record<string, "UNKNOWN">; limits: typeof AUDIO_ENCODING_ENDPOINTS_LIMITS; limitations: string[];
}
const invalid = (message: string): never => { throw new ForensicError(message, 409, "audio-endpoints-integrity"); };
const record = (basename: string, raw: Buffer): RecordIdentity => ({ basename, sha256: createHash("sha256").update(raw).digest("hex"), byteLength: raw.length });
const depth = (v: unknown): number | null => typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^[0-9]{1,3}$/.test(v) ? Number(v) : null;
/** Called only after the complete v1 component has independently passed native,
 * timing, command and byte-lineage checks under the actual revision2 spec. */
export function reconstructAudioEncodingEndpoints(parentRaw: Buffer, headerRaw: Buffer, selected: Buffer, methodSourceSha256: string, actualParent: AudioInspectionReport, actualHeader: unknown): AudioEncodingEndpointsReport {
  if (parentRaw.length < 1 || parentRaw.length > 4194304 || headerRaw.length < 1 || headerRaw.length > 1048576 || selected.length < 1 || selected.length > 8388608 || !/^[a-f0-9]{64}$/.test(methodSourceSha256)) return invalid("Endpoint component exceeds its exact byte/source bounds.");
  const parent = parseAudioInspectionReport(actualParent), n = parent.native, p = parent.policy;
  if (parent.methodSourceSha256 !== AUDIO_ENCODING_ENDPOINTS_PARENT_SHA256 || !same(parent.retained.header, record("command-01.stdout", headerRaw)) || !same(parent.retained.selectedRaw, record("audio-02-selected.raw", selected))) return invalid("Endpoint parent component or retained byte identities differ.");
  const h = actualHeader as { streams?: Record<string, unknown>[] };
  if (!h || !Array.isArray(h.streams)) return invalid("Endpoint retained header is unavailable.");
  const streams = h.streams.filter(s => s.index === p.streamIndex && s.codec_type === "audio");
  if (streams.length !== 1) return invalid("Endpoint selected stream is ambiguous.");
  const s = streams[0];
  if (s.sample_fmt !== n.nativeSampleFormat || s.channels !== n.channelCount || String(s.sample_rate) !== String(n.sampleRate)) return invalid("Endpoint source/native scalar domain differs.");
  const declaration = (v: unknown): string | null => v === undefined || v === null ? null : typeof v === "string" || typeof v === "number" && Number.isSafeInteger(v) ? String(v) : invalid("Unsupported endpoint declaration.");
  const declarations = { codecName: declaration(s.codec_name), bitsPerSample: s.bits_per_sample ?? null, bitsPerRawSample: declaration(s.bits_per_raw_sample) };
  if (!["codecName", "bitsPerSample", "bitsPerRawSample"].every(key => same(parent.declarations.audio[key as keyof typeof parent.declarations.audio], declarations[key as keyof typeof declarations]))) return invalid("Endpoint parent declarations differ from retained source header.");
  const pcm: Record<string, [number, number]> = { pcm_s16le: [16, 16], pcm_s16be: [16, 16], pcm_s24le: [24, 32], pcm_s24be: [24, 32], pcm_s32le: [32, 32], pcm_s32be: [32, 32] };
  const codec = pcm[declarations.codecName ?? ""], floating = n.storedSampleFormat === "f32le", carrier = n.scalarBits, encodedBits = codec?.[0];
  let reason: string | null = !codec ? "Source codec is outside explicitly supported signed PCM16/24/32 declarations." : floating || carrier !== codec[1] ? "Declared PCM codec and actual native integer carrier domain do not agree." : depth(declarations.bitsPerSample) !== encodedBits || declarations.bitsPerRawSample !== null && ![0, encodedBits].includes(depth(declarations.bitsPerRawSample) as number) ? "Source PCM bit-depth declarations are missing, conflicting or unsupported." : encodedBits === 24 && depth(declarations.bitsPerRawSample) !== 24 ? "PCM24 raw-depth declaration is unavailable; alignment alone does not establish source precision." : null;
  const padding = reason === null ? carrier - encodedBits : null, low = -(2 ** (carrier - 1)), high = 2 ** (carrier - 1) - 1;
  const domain = reason !== null ? null : { encodedBits, carrierBits: carrier, leastSignificantZeroBits: padding!, encodedMinimumCode: String(-(2 ** (encodedBits - 1))), encodedMaximumCode: String(2 ** (encodedBits - 1) - 1), carrierMinimumQ: String(low), carrierMaximumQ: String((2 ** (encodedBits - 1) - 1) * 2 ** padding!) };
  const stride = n.channelCount * carrier / 8;
  if (selected.length !== p.sampleCount * stride || !parent.coverage.selectionComplete || parent.coverage.actualStartSample !== p.startSample || parent.coverage.actualSampleCount !== p.sampleCount) return invalid("Endpoint selected coverage differs from exact component samples.");
  let misaligned = 0;
  const channels: AudioEncodingEndpointsReport["channels"] = [];
  for (let c = 0; c < n.channelCount; c++) {
    let minimum = 0, maximum = 0, negative = 0, positive = 0, bad = 0;
    if (!floating) for (let i = 0; i < p.sampleCount; i++) {
      const offset = i * stride + c * carrier / 8, q = carrier === 16 ? selected.readInt16LE(offset) : selected.readInt32LE(offset);
      minimum += Number(q === low); maximum += Number(q === high);
      if (domain) { bad += Number(q % 2 ** padding! !== 0); negative += Number(q === Number(domain.carrierMinimumQ)); positive += Number(q === Number(domain.carrierMaximumQ)); }
    }
    const old = parent.channels[c];
    if (old.channelIndex !== c || old.sampleCount !== p.sampleCount || old.digitalLimits.integerMinimumCodeCount !== (floating ? null : minimum) || old.digitalLimits.integerMaximumCodeCount !== (floating ? null : maximum)) return invalid("Frozen native carrier counts differ from selected scalar bytes.");
    channels.push({ channelIndex: c, sampleCount: p.sampleCount, nativeCarrierMinimumCodeCount: floating ? null : minimum, nativeCarrierMaximumCodeCount: floating ? null : maximum, misalignedScalarCount: domain ? bad : null, negativeEncodedEndpointCount: domain ? negative : null, positiveEncodedEndpointCount: domain ? positive : null }); misaligned += bad;
  }
  if (domain && misaligned) { reason = "Selected native scalars do not match the declared PCM left-alignment; no rounding or truncation is permitted."; for (const c of channels) c.negativeEncodedEndpointCount = c.positiveEncodedEndpointCount = null; }
  return { schema: "forensic-audio-encoding-endpoints/v1", method: AUDIO_ENCODING_ENDPOINTS_METHOD, methodSourceSha256, input: parent.input, policy: p,
    parentComponent: { schema: "forensic-audio-inspection/v1", method: "audio-inspection/v1", methodSourceSha256: AUDIO_ENCODING_ENDPOINTS_PARENT_SHA256, report: record("report.json", parentRaw) }, retained: { header: record("command-01.stdout", headerRaw), selectedRaw: record("audio-02-selected.raw", selected) },
    declarations: { ...declarations, bitsPerSample: declarations.bitsPerSample as number | null, interpretation: "source-codec/depth-declarations;not-physical-sensor-precision" },
    native: { nativeSampleFormat: n.nativeSampleFormat, storedSampleFormat: n.storedSampleFormat, scalarBits: n.scalarBits, scalarScaleDenominator: n.scalarScaleDenominator, sampleRate: n.sampleRate, channelCount: n.channelCount, byteOrder: n.byteOrder, channelOrder: n.channelOrder },
    eligibility: { status: reason === null ? "AVAILABLE" : "UNAVAILABLE", reason, basis: "Pinned decoder component, retained source codec/depth declarations and exact selected scalar alignment; not physical sensor precision." }, encodedDomain: domain,
    alignment: { status: !domain ? "UNAVAILABLE" : misaligned ? "NOT_ALIGNED" : "ALIGNED", requiredZeroLowBits: padding, inspectedScalarCount: domain ? p.sampleCount * n.channelCount : 0, misalignedScalarCount: domain ? misaligned : null }, channels,
    coverage: { streamIndex: p.streamIndex, startSample: p.startSample, sampleCount: p.sampleCount, selectionComplete: true, outsideSelection: "uninspected" },
    inferences: Object.fromEntries(["physicalClipping", "physicalSensorPrecision", "editedAudio", "speakerIdentity", "voiceCloning", "authenticity", "captureTime", "wholeRecordingVerification"].map(key => [key, "UNKNOWN" as const])), limits: { ...AUDIO_ENCODING_ENDPOINTS_LIMITS }, limitations: [...AUDIO_ENCODING_ENDPOINTS_LIMITATIONS] };
}
export function validateAudioEncodingEndpointFindings(report: AudioEncodingEndpointsReport, findings: readonly Finding[] | undefined, parent: AudioInspectionReport, limitations: readonly string[] | undefined): void {
  const old: Finding[] = [], fact = (id: string, value: unknown, kind: Finding["kind"] = "observation", unit: string | null = null, notes: string[] = [], channelIndex?: number): Finding => ({ id, name: id, value: value as ForensicJson, kind, unit, method: "audio-inspection/v1", scope: { ...(channelIndex === undefined ? {} : { channelIndex }), sourceSha256: parent.input.sha256, streamIndex: parent.policy.streamIndex, startSample: parent.policy.startSample, sampleCount: parent.policy.sampleCount }, supportingEvidence: [], contradictingEvidence: [], limitations: notes });
  old.push(fact("audio-selected-sample-frames", parent.policy.sampleCount, "measurement", "sample-frames-per-channel"), fact("audio-channel-count", parent.native.channelCount, "measurement", "count"));
  for (const c of parent.channels) {
    const prefix = `audio-channel-${c.channelIndex}-`, channel = c.channelIndex;
    old.push(fact(prefix + "digital-zero-count", c.zeroCount, "measurement", "count", ["Digital zero code values do not establish physical silence or recording authenticity."], channel), fact(prefix + "peak-exact", c.peakExact, "observation", "normalized-code-value", [], channel), fact(prefix + "mean-square", c.meanSquareExact, "observation", "normalized-code-value-squared", [], channel), fact(prefix + "rms-approx", { value: c.rmsApprox, interpretation: c.rmsInterpretation, exactMeanSquare: c.meanSquareExact }, "observation", "normalized-code-value", [], channel), fact(prefix + "digital-limits", c.digitalLimits, "observation", null, [], channel), fact(prefix + "maximum-adjacent-step", c.maximumStep, "observation", "normalized-code-value", [], channel), fact(prefix + "zero-runs", c.zeroRuns, "observation", null, [], channel));
  }
  for (const key of ["editedAudio", "speakerIdentity", "voiceCloning", "authenticity", "physicalClipping", "captureTime", "captureAvSynchronization", "missingAudioCause", "wholeRecordingVerification"]) old.push(fact("audio-" + key, "UNKNOWN", "unknown"));
  const expected: Finding = { id: "audio-encoding-endpoints", name: "audio-encoding-endpoints", kind: "observation", value: report as unknown as ForensicJson, unit: null, method: AUDIO_ENCODING_ENDPOINTS_METHOD, scope: { sourceSha256: report.input.sha256, streamIndex: report.policy.streamIndex, startSample: report.policy.startSample, sampleCount: report.policy.sampleCount }, supportingEvidence: [], contradictingEvidence: [], limitations: [...report.limitations] };
  if (!findings || !same(findings, [...old, expected]) || !same(limitations, [...parent.limitations, ...report.limitations])) return invalid("Prospective audio findings or limitations differ from the exact component and endpoint reports.");
}
