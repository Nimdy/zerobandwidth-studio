/** F7.4 exact long-video windows (forensics-server/video_window.py): the frozen policy, limits and report shape.
 * Client-safe: no media decoding, hashing or file access. The server read path recomputes every report. */
export const VIDEO_WINDOW_METHOD = "video-window-inspection/v1" as const;
export const VIDEO_WINDOW_POLICY = Object.freeze({ version: VIDEO_WINDOW_METHOD, streamIndex: 0, startOrdinal: 8192, frameCount: 8 });
export const VIDEO_WINDOW_LIMITS = Object.freeze({ maxInputBytes: 134217728, maxPixels: 4194304, minDimension: 16, maxDimension: 4096,
  minSelectedFrames: 1, maxSelectedFrames: 16, maxDecodedOrdinal: 65535, maxPrefixDecodedPixels: 34359738368,
  probePacketMargin: 64, maxHeaderBytes: 1048576, maxProbeBytes: 33554432, maxCensusLogBytes: 50331648,
  maxExtractLogBytes: 50331648, maxNativeBytes: 134217728, maxPreviewBytes: 1048576, maxPreviewLongSide: 512,
  maxReportBytes: 4194304, maxConfigBytes: 131072, maxTimingLocations: 32, maxScratchBytes: 268435456,
  maxRamBytes: 2147483648, threads: 1, timeoutSeconds: 900, gpu: false });
export const VIDEO_WINDOW_SCIENTIFIC_STATUS = "DESCRIPTIVE_ONLY — NOT AN EDITING, MANIPULATION OR AUTHENTICITY VERDICT";
export const VIDEO_WINDOW_VERSION_OUTPUT = "video-window-inspection/v1; owned stdlib-only exact long-video window identity and timing observations";
export const VIDEO_WINDOW_NAMES = Object.freeze({ header: "command-01.stdout", frameProbe: "command-02.stdout", censusLog: "command-03.stderr", extractLog: "command-04.stderr", config: "video-window-input.json", report: "report.json" });
export const videoWindowFrameName = (i: number) => `frame-${String(i).padStart(3, "0")}.raw`;
export const videoWindowPreviewName = (i: number) => `preview-${String(i).padStart(3, "0")}.png`;
export const VIDEO_WINDOW_DECODER = Object.freeze({ ffmpegSha256: "dbb8cc21c4b4e0e9bbb750cf74f7af6b023199e1b311eb2f6aec31c9722ceb88", ffprobeSha256: "94aeaba8eb9cd72e48310674718fef2a71d0c57c1f592612e90e252c515d9d6c",
  ffmpegVersionFirstLine: "ffmpeg version 6.1.1-3ubuntu5 Copyright (c) 2000-2023 the FFmpeg developers", ffprobeVersionFirstLine: "ffprobe version 6.1.1-3ubuntu5 Copyright (c) 2007-2023 the FFmpeg developers",
  order: "decoder-output-frame-order", decodeOrder: "UNKNOWN", threads: 1, conversionPath: "software decode; full native raw planes; no seek, autorotation, resize or colour conversion" });
export const VIDEO_WINDOW_CODECS = Object.freeze(["h264", "hevc", "vp9", "ffv1", "mpeg4"]);
export const VIDEO_WINDOW_CONTAINERS = Object.freeze(["mov,mp4,m4a,3gp,3g2,mj2", "matroska,webm", "avi"]);
export const VIDEO_WINDOW_STRATEGY = Object.freeze({ coordinate: "absolute-decoder-output-ordinal-from-source-start", seek: "none",
  census: "decode-0..E-1;trim-end-frame-before-showinfo;seed-zero-adler32-whole-and-per-plane;no-frames-retained",
  probe: "independent-ffprobe-frame-enumeration;first-E-records-joined-by-ordinal",
  extraction: "second-decode-from-source-start;showinfo-rows-0..E-1-equal-census;select-S..E-1;full-native-planes",
  reconciliation: "adler32-whole-and-per-plane-recomputed-from-retained-bytes-equal-census-at-declared-ordinal;sha256-identifies-retained-bytes" });
export const VIDEO_WINDOW_INFERENCES = Object.freeze(Object.fromEntries(["deletedFrames", "insertedFrames", "editing", "manipulation", "aiGeneration", "authenticity",
  "provenance", "captureTime", "cameraIdentity", "decodeOrder", "physicalReconstruction"].map(k => [k, "UNKNOWN"])));
export const VIDEO_WINDOW_MISSING_PTS = "FFprobe frame.pts is unavailable; no fallback timestamp is substituted.";
export const VIDEO_WINDOW_LIMITATIONS = Object.freeze([
  "Only the selected contiguous window is measured. Frames 0..S-1 are decoded twice, and enumerated once more by FFprobe, solely to establish absolute decoder-output ordinals; they are not inspected and remain unexamined.",
  "Ordinals are decoder/filter output order counted from source start through the pinned FFmpeg software decoder, not bitstream decode order or capture order. Identity is established relative to that decoder: independently known pixels exist only for constructed controls.",
  "Each retained frame is tied to its ordinal by equality of its recomputed seed-zero Adler-32 (whole frame and each plane) with the census row of that ordinal, which a second decode reproduced exactly. Adler-32 checks execution consistency; retained bytes are identified by SHA-256.",
  "Primary timing uses only FFprobe frame.pts. Best-effort, packet-DTS, duration and FFmpeg filter timestamps are separate observations and never substitute for an unavailable primary PTS. Timestamp ambiguity over the decoded prefix is counted, not repaired.",
  "Decoder/demuxer timestamps are not authenticated capture times. Variable frame rate, repeated or missing timestamps and codec reordering occur legitimately and do not establish missing, deleted, inserted or manipulated frames.",
  "Equal native bytes can describe a legitimate static scene. A frame difference does not establish editing; a decoder refusal does not establish malicious content; a successful decode does not establish authenticity.",
  "PNG previews are separate RGB24 display derivatives that fit within 512 pixels with bilinear downscaling, no upscaling, square pixels and no autorotation. Measurements use the full native bytes only.",
  "Only the listed codecs, containers and fixed native layouts are accepted, with a bounded decoded-prefix pixel volume. A stream whose native geometry or pixel format changes before the window end is refused, as is any decoder error.",
]);

export interface VideoWindowParameters { version: typeof VIDEO_WINDOW_METHOD; streamIndex: number; startOrdinal: number; frameCount: number }
const whole = (v: unknown, low: number, high: number): v is number => Number.isSafeInteger(v) && !Object.is(v, -0) && (v as number) >= low && (v as number) <= high;
/** The same closed policy the native protocol validates. */
export function parseVideoWindowParameters(value: unknown): VideoWindowParameters {
  const p = value as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || Array.isArray(p) || Object.keys(p).sort().join("\0") !== ["frameCount", "startOrdinal", "streamIndex", "version"].join("\0")) throw new Error("Video window policy has missing or unknown fields.");
  if (p.version !== VIDEO_WINDOW_METHOD) throw new Error("Unknown video window method.");
  if (!whole(p.streamIndex, 0, 31) || !whole(p.startOrdinal, 0, VIDEO_WINDOW_LIMITS.maxDecodedOrdinal) || !whole(p.frameCount, VIDEO_WINDOW_LIMITS.minSelectedFrames, VIDEO_WINDOW_LIMITS.maxSelectedFrames)) throw new Error("Video window policy is outside its fixed bounds.");
  if ((p.startOrdinal as number) + (p.frameCount as number) - 1 > VIDEO_WINDOW_LIMITS.maxDecodedOrdinal) throw new Error(`Requested window end exceeds decoder-output ordinal ${VIDEO_WINDOW_LIMITS.maxDecodedOrdinal}.`);
  return { version: VIDEO_WINDOW_METHOD, streamIndex: p.streamIndex as number, startOrdinal: p.startOrdinal as number, frameCount: p.frameCount as number };
}

export interface VideoWindowRational { numerator: string; denominator: string }
export interface VideoWindowRetained { basename: string; sha256: string; byteLength: number }
export interface VideoWindowLocations { count: number; firstOrdinals: number[]; truncated: boolean }
export interface VideoWindowFrame {
  outputOrdinal: number; selectedIndex: number; basename: string; sha256: string; byteLength: number; adler32: string; planeAdler32: string[];
  pictureType: string; keyFrame: boolean; interlace: "P" | "T" | "B" | "?"; sampleAspectRatio: string;
  rawPts: string | null; bestEffortTimestamp: string | null; pktDts: string | null; probeDuration: string | null; filterPts: string | null; filterDuration: string | null;
  presentationTime: VideoWindowRational | null; sourceRelativeTime: VideoWindowRational | null; timestampStatus: "AVAILABLE" | "UNKNOWN"; timestampReason: string | null;
}
export interface VideoWindowPreview extends VideoWindowRetained { outputOrdinal: number; selectedIndex: number; nativeSha256: string; width: number; height: number; conversion: "ffmpeg-native-to-rgb24-png/v1"; ffmpegSha256: string; displayOnly: true }
export interface VideoWindowInterval { fromOrdinal: number; toOrdinal: number; deltaSeconds: VideoWindowRational | null; classification: "POSITIVE" | "ZERO" | "NEGATIVE" | "UNKNOWN"; sameNativeBytes: boolean; samePrimaryPts: boolean | null }
export interface VideoWindowCadence {
  status: "COMPLETE" | "PARTIAL" | "NOT_APPLICABLE"; eligiblePairs: number; unavailablePairs: number; histogram: { deltaSeconds: VideoWindowRational; count: number }[];
  minimumSeconds: VideoWindowRational | null; maximumSeconds: VideoWindowRational | null; meanSeconds: VideoWindowRational | null; populationVarianceSecondsSquared: VideoWindowRational | null;
  missingPrimaryPtsOrdinals: number[]; repeatedPrimaryPtsGroups: number[][]; decreasingPairs: number[][];
}
export interface VideoWindowNative {
  codecName: string; containerFormat: string; pixelFormat: string; bitDepth: number; width: number; height: number; planes: { bytesPerRow: number; rows: number }[];
  rawByteLengthPerFrame: number; streamTimeBase: VideoWindowRational; endExclusive: number; prefixDecodedPixels: number; filterTimeBase: VideoWindowRational; filterFrameRate: string;
}
export interface VideoWindowReport {
  schema: "forensic-video-window-inspection/v1"; method: typeof VIDEO_WINDOW_METHOD; methodSourceSha256: string; applicability: "APPLICABLE"; scientificStatus: string;
  input: { evidenceId: string; sha256: string; byteLength: number }; policy: VideoWindowParameters; decoder: typeof VIDEO_WINDOW_DECODER;
  declarations: Record<string, string | null>; native: VideoWindowNative; strategy: typeof VIDEO_WINDOW_STRATEGY;
  census: { decodedPrefixFrames: number; firstOrdinal: 0; lastOrdinal: number; frameChecksumsSha256: string; planeChecksumsSha256: string; filterPtsSha256: string;
    pictureTypeCounts: Record<string, number>; keyFrameCount: number; lastKeyFrameAtOrBeforeStart: number | null; extractionReproducedCensus: true; endOfStream: "NOT_OBSERVED" };
  probe: { packetReadLimit: number; frameRecords: number; joinedFrames: number; join: string };
  coverage: { requestedStartOrdinal: number; requestedFrameCount: number; actualFirstOrdinal: number; actualLastOrdinal: number; actualFrameCount: number; selectionComplete: true; contiguous: true;
    decodedPrefixNotInspected: [number, number] | null; outsideSelection: "uninspected"; sourceEndOfStream: "UNKNOWN" };
  frames: VideoWindowFrame[]; previews: VideoWindowPreview[];
  timing: { streamTimeBase: VideoWindowRational; sourceFirstRawPts: string | null; primaryClock: "ffprobe-frame-pts"; adjacentIntervals: VideoWindowInterval[]; cadenceSummary: VideoWindowCadence;
    prefix: { frames: number; missingPrimaryPts: VideoWindowLocations; missingPacketDts: VideoWindowLocations; missingBestEffortTimestamp: VideoWindowLocations; repeatedPrimaryPts: VideoWindowLocations; decreasingPrimaryPts: VideoWindowLocations; order: string };
    captureTime: "UNKNOWN" };
  duplicateGroups: { nativeSha256: string; ordinals: number[] }[];
  retained: Record<"header" | "frameProbe" | "censusLog" | "extractLog", VideoWindowRetained>;
  inferences: Record<string, "UNKNOWN">; limits: typeof VIDEO_WINDOW_LIMITS; limitations: string[];
}
