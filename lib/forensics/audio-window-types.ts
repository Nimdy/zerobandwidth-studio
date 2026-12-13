/** F10.2 exact late audio windows (forensics-server/audio_window.py): the frozen policy, limits and report shape.
 * Client-safe: no media decoding, hashing or file access. The server read path recomputes every report. */
export const AUDIO_WINDOW_METHOD = "audio-window-inspection/v1" as const;
export const AUDIO_WINDOW_POLICY = Object.freeze({ version: AUDIO_WINDOW_METHOD, streamIndex: 0, startSample: 0, sampleCount: 262144 });
export const AUDIO_WINDOW_LIMITS = Object.freeze({ maxInputBytes: 134217728, maxChannels: 8, maxSampleRate: 192000,
  maxSelectedSampleFrames: 262144, maxDecodedSampleFrames: 172800000, maxNativeFrameSamples: 65536, maxCensusFrames: 262144, maxCoveringSampleFrames: 393216,
  maxHeaderBytes: 1048576, maxCensusLogBytes: 67108864, maxExtractLogBytes: 4194304, maxCoveringBytes: 12582912, maxSelectedBytes: 8388608, maxPreviewBytes: 8388688,
  maxReportBytes: 4194304, maxConfigBytes: 131072, maxRunLocations: 32, maxStepLocations: 32, maxScratchBytes: 268435456, maxRamBytes: 2147483648, threads: 1, timeoutSeconds: 120, gpu: false });
export const AUDIO_WINDOW_SCIENTIFIC_STATUS = "DESCRIPTIVE_ONLY — NOT AN EDITING OR AUTHENTICITY VERDICT";
export const AUDIO_WINDOW_VERSION_OUTPUT = "audio-window-inspection/v1; owned stdlib-only exact late decoded-audio window measurements";
export const AUDIO_WINDOW_NAMES = Object.freeze({ header: "command-01.stdout", censusLog: "command-02.stderr", censusHash: "audio-01-census.sha256", extractLog: "command-03.stderr",
  coveringRaw: "audio-02-covering.raw", selectedRaw: "audio-03-selected.raw", preview: "audio-04-preview.wav", config: "audio-window-input.json", report: "report.json" });
export const AUDIO_WINDOW_STRATEGY = Object.freeze({ coordinate: "continuous-decoder-output-sample-ordinal-from-source-start", seek: "none",
  census: "whole-selected-stream-decode;ashowinfo-adler32-seed-zero-per-native-frame;sha256-of-all-decoded-pcm;no-samples-retained",
  extraction: "second-decode-from-source-start;aselect-by-decoder-frame-ordinal;whole-covering-frames",
  reconciliation: "extracted-frame-count-order-sample-counts-and-adler32-equal-census;window-offset-from-cumulative-census-sample-counts",
  decoderDelay: "none-pcm", padding: "none-pcm" });
export const AUDIO_WINDOW_INFERENCES = Object.freeze(Object.fromEntries(["editedAudio", "speakerIdentity", "voiceCloning", "authenticity", "physicalClipping", "captureTime", "missingAudioCause", "wholeRecordingVerification"].map(k => [k, "UNKNOWN"])));
export const AUDIO_WINDOW_LIMITATIONS = Object.freeze([
  "Measurements describe one bounded native decoder-output sample window, not the whole recording or physical capture samples.",
  "Sample ordinals count decoder output continuously from source start. The census decodes the whole selected stream; only its frame sample counts, Adler-32 frame checksums and the SHA-256 of all decoded PCM are retained.",
  "The window is cut from whole native frames selected by decoder frame ordinal and proven equal to census frames by count, order, sample count and checksum. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.",
  "Only PCM RIFF/WAVE is accepted. Codecs with decoder delay, priming or padding are refused because their exact decoder-output coordinates are not established here.",
  "Container declarations, channel names and stream timestamps are retained observations, not verified acquisition facts. Occupied sample time is not source PTS; capture time is UNKNOWN.",
  "Digital zeros, endpoint code values and adjacent sample steps do not establish editing, analog clipping, speaker identity, voice cloning or authenticity.",
  "The WAV is a display derivative byte-identical to the selected PCM; playback is not a measurement.",
]);

export interface AudioWindowParameters { version: typeof AUDIO_WINDOW_METHOD; streamIndex: number; startSample: number; sampleCount: number }
const whole = (v: unknown, low: number, high: number): v is number => Number.isSafeInteger(v) && !Object.is(v, -0) && (v as number) >= low && (v as number) <= high;
/** The same closed policy the native protocol validates. */
export function parseAudioWindowParameters(value: unknown): AudioWindowParameters {
  const p = value as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || Array.isArray(p) || Object.keys(p).sort().join("\0") !== ["sampleCount", "startSample", "streamIndex", "version"].join("\0")) throw new Error("Audio window policy has missing or unknown fields.");
  if (p.version !== AUDIO_WINDOW_METHOD) throw new Error("Unknown audio window method.");
  if (!whole(p.streamIndex, 0, 31) || !whole(p.startSample, 0, AUDIO_WINDOW_LIMITS.maxDecodedSampleFrames - 2) || !whole(p.sampleCount, 2, AUDIO_WINDOW_LIMITS.maxSelectedSampleFrames)) throw new Error("Audio window policy is outside its fixed bounds.");
  if ((p.startSample as number) + (p.sampleCount as number) > AUDIO_WINDOW_LIMITS.maxDecodedSampleFrames) throw new Error("Requested sample end exceeds the decoded-stream bound.");
  return { version: AUDIO_WINDOW_METHOD, streamIndex: p.streamIndex as number, startSample: p.startSample as number, sampleCount: p.sampleCount as number };
}

export interface AudioWindowRational { numerator: string; denominator: string }
export interface AudioWindowRetained { basename: string; sha256: string; byteLength: number }
export interface AudioWindowChannel {
  channelIndex: number; sampleCount: number; scaleDenominator: string; minimumQ: string; maximumQ: string; sumQ: string; sumSquaresQ: string;
  zeroCount: number; zeroFraction: AudioWindowRational; peakExact: AudioWindowRational; meanExact: AudioWindowRational; meanSquareExact: AudioWindowRational;
  rmsApprox: number; rmsInterpretation: string; digitalLimits: { integerMinimumCodeCount: number; integerMaximumCodeCount: number };
  maximumStep: { pairCount: number; maximumQ: string; maximumExact: AudioWindowRational; occurrenceCount: number; firstLocations: { fromSampleOrdinal: number; toSampleOrdinal: number }[]; locationsTruncated: boolean };
  zeroRuns: { count: number; longestSampleCount: number; firstLocations: { startSampleOrdinal: number; sampleCount: number; openAtWindowStart: boolean; openAtWindowEnd: boolean }[]; locationsTruncated: boolean };
}
export interface AudioWindowNative { sourcePcmCodec: "pcm_s16le" | "pcm_s24le" | "pcm_s32le"; nativeSampleFormat: "s16" | "s32"; storedSampleFormat: "s16le" | "s32le"; scalarBits: 16 | 32; scaleDenominator: string; sampleRate: number; channelCount: number; channelLayout: string | null; channelOrder: "native-decoder-order"; byteOrder: "little-endian" }
export interface AudioWindowReport {
  schema: "forensic-audio-window-inspection/v1"; method: typeof AUDIO_WINDOW_METHOD; methodSourceSha256: string; applicability: "APPLICABLE"; scientificStatus: string;
  input: { evidenceId: string; sha256: string; byteLength: number }; policy: AudioWindowParameters;
  decoder: { ffmpegSha256: string; ffprobeSha256: string; ffmpegVersionFirstLine: string; ffprobeVersionFirstLine: string; byteOrder: "little-endian" };
  declarations: Record<string, string | number | null>; native: AudioWindowNative; strategy: typeof AUDIO_WINDOW_STRATEGY;
  census: { decodedSampleFrames: number; nativeFrameCount: number; decodedPcmSha256: string; frameSampleCountsSha256: string; frameChecksumsSha256: string; decoderTimeBase: AudioWindowRational; endOfStream: "OBSERVED_TOOL_COMPLETION" };
  coverage: { requestedStartSample: number; requestedSampleCount: number; actualStartSample: number; actualSampleCount: number; coveringFirstFrame: number; coveringLastFrame: number; coveringFirstSample: number; coveringSampleCount: number; offsetInCovering: number; selectionComplete: true; outsideSelection: "uninspected"; sourceEndOfStream: "OBSERVED_TOOL_COMPLETION" };
  frames: { frameOrdinal: number; firstSampleOrdinal: number; sampleCount: number; nativeChecksum: string; pts: string | null; coveringByteOffset: number; coveringByteLength: number }[];
  selectionMap: { sourceFrameOrdinal: number; firstSelectedSampleOrdinal: number; offsetInSourceFrame: number; sampleCount: number; selectedByteOffset: number; byteLength: number }[];
  channels: AudioWindowChannel[];
  timing: { sampleOrder: string; occupiedStartSeconds: AudioWindowRational; occupiedDurationSeconds: AudioWindowRational; firstCoveringFramePts: string | null; ptsRelation: string; captureTime: "UNKNOWN" };
  retained: Record<"header" | "censusLog" | "censusHash" | "extractLog" | "coveringRaw" | "selectedRaw", AudioWindowRetained>;
  preview: AudioWindowRetained & { container: "RIFF/WAVE_FORMAT_EXTENSIBLE"; scalarSubFormat: "PCM_INTEGER"; sampleRate: number; channelCount: number; scalarBits: number; dataOffset: 80; dataByteLength: number; dataSha256: string; displayOnly: true; conversion: "byte-identical-selected-pcm-wav-wrapper/v1" };
  inferences: Record<string, "UNKNOWN">; limits: typeof AUDIO_WINDOW_LIMITS; limitations: string[];
}
