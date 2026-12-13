import { createHash } from "node:crypto";
import { forensicHash } from "@/lib/forensics/canonical";
import { AUDIO_INSPECTION_LIMITS, AUDIO_INSPECTION_INFERENCES, AUDIO_INSPECTION_SCIENTIFIC_STATUS } from "@/lib/forensics/audio-types";
import { jpegId, jpegSha, jpegView } from "./jpeg-structure-contract.mjs";
export const audioId = jpegId, audioSha = jpegSha;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const rational = (n, d = 1) => { n = BigInt(n); d = BigInt(d); let a = n < 0n ? -n : n, b = d; while (b) [a, b] = [b, a % b]; return { numerator: String(n / a), denominator: String(d / a) }; };
const without = (v, key) => Object.fromEntries(Object.entries(v).filter(([k]) => k !== key));
const artifact = (id, bytes, role) => ({ schema: "forensic-artifact/v1", id: audioId(id), sha256: hash(bytes), byteLength: bytes.length, role, storage: role === "encoded-original" ? "originals" : "derived", mediaType: role === "display-proxy" ? "audio/wav" : "application/octet-stream" });
export const audioPrefix = () => { const b = Buffer.alloc(32); for (let i = 0; i < 8; i++) b.writeInt16LE(16384, i * 4 + 2); return b; };
export const audioSelected = () => audioPrefix().subarray(8, 24);
export function audioWav() {
  const data = audioSelected(), b = Buffer.alloc(80 + data.length);
  b.write("RIFF", 0); b.writeUInt32LE(b.length - 8, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(40, 16); b.writeUInt16LE(65534, 20);
  b.writeUInt16LE(2, 22); b.writeUInt32LE(8, 24); b.writeUInt32LE(32, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.writeUInt16LE(22, 36); b.writeUInt16LE(16, 38);
  Buffer.from("0100000000001000800000aa00389b71", "hex").copy(b, 44); b.write("fact", 60); b.writeUInt32LE(4, 64); b.writeUInt32LE(4, 68); b.write("data", 72); b.writeUInt32LE(data.length, 76); data.copy(b, 80); return b;
}
/** Synthetic JSON/client arithmetic fixture, not a native decoder or capture proof. */
export function audioReport() {
  const prefix = audioPrefix(), selected = audioSelected(), wav = audioWav();
  const channel = i => ({ channelIndex: i, channelLabel: null, sampleCount: 4, scaleDenominator: "32768", minimumQ: i ? "16384" : "0", maximumQ: i ? "16384" : "0", sumQ: i ? "65536" : "0", sumSquaresQ: i ? "1073741824" : "0", zeroCount: i ? 0 : 4, negativeZeroCount: 0,
    zeroFraction: rational(i ? 0 : 1), zeroRuns: { count: i ? 0 : 1, longestSampleCount: i ? 0 : 4, firstLocations: i ? [] : [{ startSampleOrdinal: 2, sampleCount: 4, openAtWindowStart: true, openAtWindowEnd: true }], locationsTruncated: false },
    digitalLimits: { integerMinimumCodeCount: 0, integerMaximumCodeCount: 0, floatMinusOneCount: null, floatPlusOneCount: null, floatBeyondMinusOneCount: null, floatBeyondPlusOneCount: null, interpretation: "digital-code-or-full-volume-observations;physical-clipping-UNKNOWN" },
    peakExact: rational(i ? 1 : 0, i ? 2 : 1), meanExact: rational(i ? 1 : 0, i ? 2 : 1), meanSquareExact: rational(i ? 1 : 0, i ? 4 : 1), rmsApprox: i ? 0.5 : 0, rmsInterpretation: "approximate-sqrt-of-exact-mean-square;not-acoustic-level",
    maximumStep: { pairCount: 3, maximumQ: "0", maximumExact: rational(0), occurrenceCount: 3, firstLocations: [2, 3, 4].map(from => ({ fromSampleOrdinal: from, toSampleOrdinal: from + 1, crossesAVFrameBoundary: from === 3, timestampRelation: from === 3 ? "AGREES" : "SAME_NATIVE_FRAME" })), locationsTruncated: false, interpretation: "adjacent-decoder-output-sample-difference;cause-UNKNOWN" } });
  const retained = (basename, bytes) => ({ basename, sha256: hash(bytes), byteLength: bytes.length });
  const frames = [0, 1].map(i => ({ frameOrdinal: i, probeFrameOrdinal: i, firstSampleOrdinal: i * 4, sampleCount: 4, nativeSampleFormat: "s16", packedSampleFormat: "s16", sampleRate: 8, channelCount: 2, channelLayout: null,
    probeClock: { rawPts: String(100 + i * 4), bestEffortTimestamp: String(100 + i * 4), packetDts: String(99 + i * 4), timeBase: rational(1, 8), presentationTime: rational(25 + i, 2) },
    sourceFilterClock: { rawPts: String(200 + i * 4), timeBase: rational(1, 8), presentationTime: rational(50 + i, 2) }, packedFilterClock: { rawPts: String(200 + i * 4), timeBase: null, presentationTime: null },
    nativeChecksum: "00000000", nativePlaneChecksums: ["00000000"], packedChecksum: "00000000", packedPlaneChecksums: ["00000000"], prefixByteOffset: i * 16, prefixByteLength: 16 }));
  const clockInterval = () => ({ deltaSeconds: rational(1, 2), expectedSeconds: rational(1, 2), residualSeconds: rational(0), classification: "AGREES" });
  return { schema: "forensic-audio-inspection/v1", method: "audio-inspection/v1", methodSourceSha256: audioSha("8"), applicability: "APPLICABLE", reason: null, scientificStatus: AUDIO_INSPECTION_SCIENTIFIC_STATUS,
    input: { evidenceId: audioId(1), sha256: audioSha("a"), byteLength: 1000 }, policy: { version: "audio-inspection/v1", streamIndex: 0, startSample: 2, sampleCount: 4, videoStreamIndex: null },
    decoder: { ffmpegSha256: "dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88", ffprobeSha256: "94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c", ffmpegVersionFirstLine: "ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers", ffprobeVersionFirstLine: "ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers", byteOrder: "little-endian" },
    declarations: { container: { formatName: "wav", startTime: "12.5", duration: "999.99", size: "1000" }, audio: { streamIndex: 0, codecName: "pcm_s16le", codecLongName: "PCM signed 16-bit little-endian", sampleFormat: "s16", sampleRate: "8", channels: 2, channelLayout: null, bitsPerSample: 16, bitsPerRawSample: "16", timeBase: "1/8", startPts: "100", startTime: "12.5", durationTs: "7999", duration: "999.99", nbFrames: "999" }, video: null, interpretation: "retained-tool-declarations;not-independent-duration-count-or-capture-verification" },
    native: { nativeSampleFormat: "s16", storedSampleFormat: "s16le", scalarBits: 16, sampleRate: 8, channelCount: 2, channelLayout: null, channelLabels: [null, null], channelOrder: "native-decoder-order", byteOrder: "little-endian", scalarScaleDenominator: "32768", conversion: "same-width-native-to-packed-le/v1" },
    retained: { header: retained("command-01.stdout", Buffer.from("synthetic header")), frameProbe: retained("command-02.stdout", Buffer.from("synthetic frames")), packetProbe: retained("command-03.stdout", Buffer.from("synthetic packets")), decoderLog: retained("command-04.stderr", Buffer.from("synthetic source/packed clocks")), prefixRaw: retained("audio-01-prefix.raw", prefix), selectedRaw: retained("audio-02-selected.raw", selected) },
    coverage: { requestedStartSample: 2, requestedSampleCount: 4, actualStartSample: 2, actualSampleCount: 4, decodedPrefixStartSample: 0, decodedPrefixEndSampleExclusive: 8, decodedPrefixAVFrameCount: 2, selectionComplete: true, sourceEndOfStream: "UNKNOWN", outsideSelection: "uninspected", prefixObservation: "identity-and-timing-only;not-selected-sample-measurements" }, frames,
    selectionMap: [{ sourceFrameOrdinal: 0, firstSelectedSampleOrdinal: 2, offsetInSourceFrame: 2, sampleCount: 2, prefixByteOffset: 8, selectedByteOffset: 0, byteLength: 8 }, { sourceFrameOrdinal: 1, firstSelectedSampleOrdinal: 4, offsetInSourceFrame: 0, sampleCount: 2, prefixByteOffset: 16, selectedByteOffset: 8, byteLength: 8 }], channels: [channel(0), channel(1)],
    timing: { primaryPts: "ffprobe-frame-pts;no-best-effort-or-dts-substitution", sourceFilterPts: "ffmpeg-source-filter-pts;observed-buffer-source-timebase", packedFilterPts: "separately-recorded;not-a-source-clock-substitute", sampleOrder: "continuous-decoder-output-sample-order-from-source-start", sourceProbeOrigin: rational(25, 2), sourceFilterOrigin: rational(25), frameIntervals: [{ fromFrameOrdinal: 0, toFrameOrdinal: 1, probe: clockInterval(), sourceFilter: clockInterval() }], selected: { probeStart: rational(51, 4), probeEndExclusive: rational(53, 4), filterStart: rational(101, 4), filterEndExclusive: rational(103, 4), sourceRelativeProbeStart: rational(1, 4), sourceRelativeFilterStart: rational(1, 4), occupiedDurationSeconds: rational(1, 2), captureTime: "UNKNOWN" } },
    packetAlignment: { status: "UNAVAILABLE", reason: "No video stream selected", audioStreamIndex: 0, videoStreamIndex: null, firstAudioPacket: null, firstVideoPacket: null, deltaSeconds: null, observedPacketCount: 0, completeSource: false, basis: "first-observed-demuxed-packet-pts;not-audible-or-capture-synchronization" },
    preview: { basename: "audio-03-preview.wav", sha256: hash(wav), byteLength: wav.length, container: "RIFF/WAVE_FORMAT_EXTENSIBLE", scalarSubFormat: "PCM_INTEGER", sampleRate: 8, channelCount: 2, scalarBits: 16, channelMask: 0, dataOffset: 80, dataByteLength: selected.length, dataSha256: hash(selected), sourceSelectedSha256: hash(selected), displayOnly: true, conversion: "byte-identical-selected-pcm-wav-wrapper/v1", timing: "concatenated-decoder-output-samples;timestamp-gaps-not-filled" },
    commandRecipe: { version: "audio-inspection-command-recipe/v1", tools: ["ffprobe", "ffprobe", "ffprobe", "ffmpeg", "audio_inspection"], sourceDecode: "continuous-from-source-start;complete-bounded-prefix;no-seek", sourceTimestampPolicy: "copyts;no-start_at_zero;source-filter-clock-retained", implicitConversionFilters: false, packing: "packed-native-no-scalar-conversion", padding: "none", sampleRateConversion: "none", precisionConversion: "none", channelRemapping: "none", decoderChecksum: "ashowinfo-adler32-seed-zero;whole-native-planes;not-cryptographic-acquisition-proof" },
    inferences: { ...AUDIO_INSPECTION_INFERENCES }, limits: { ...AUDIO_INSPECTION_LIMITS }, limitations: ["Synthetic client-control fixture with no independent acquisition or forensic conclusion."] };
}
export function sealAudioView(v) {
  const s = v.specification; s.parametersSha256 = forensicHash(s.parameters); s.specSha256 = forensicHash(without(s, "specSha256"));
  Object.assign(v.receipt, { specSha256: s.specSha256, experimentId: s.id, analyzer: s.analyzer, inputs: s.inputs.map(i => i.artifact) });
  v.receipt.receiptSha256 = forensicHash(without(v.receipt, "receiptSha256")); return v;
}
export function audioView() {
  const base = jpegView(), report = audioReport(), caseId = base.receipt.caseId;
  const prefix = artifact(18, audioPrefix(), "native-decoded"), selected = artifact(19, audioSelected(), "native-decoded"), wav = artifact(20, audioWav(), "display-proxy");
  const out = artifact(21, Buffer.from(JSON.stringify(report)), "analysis-report"), url = a => `/api/forensics/artifacts/${a.id}?caseId=${caseId}`;
  const evidence = { ...base.evidence, originalFilename: "controlled-two-channel.wav", declaredMime: "audio/wav" };
  const specification = { ...base.specification, analyzer: { ...base.specification.analyzer, id: "audio-inspection" }, parameters: { ...report.policy } };
  const receipt = { ...base.receipt, analyzer: specification.analyzer, outputs: [out, prefix, selected, wav] };
  return sealAudioView({ schema: "forensic-audio-inspection-view/v1", evidence, specification, receipt, report, reportArtifact: { ...out, url: url(out) }, nativeArtifacts: { prefix, selected }, preview: { ...report.preview, artifact: wav, url: `${url(wav)}&display=wav&receiptId=${receipt.id}` } });
}
export function audioProps(view = audioView()) {
  return { detail: { case: { id: view.receipt.caseId, title: "F10.1 controlled native audio", status: "open" }, evidence: [view.evidence], receipts: [view.receipt], experiments: [view.specification], attempts: [], acquisitions: [], audit: [] }, analyzers: [{ id: "audio-inspection", available: true, reason: null }], evidenceId: view.evidence.id, refresh: async () => {}, onViewReceipt() {} };
}
