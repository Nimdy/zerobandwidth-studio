import { createHash } from "node:crypto";
import { VIDEO_TIMING_LIMITS } from "@/lib/forensics/video-timing-types";
import { jpegView, jpegId, jpegSha } from "./jpeg-structure-contract.mjs";
export const timingId = jpegId, timingSha = jpegSha;
export const timingRaw = i => Buffer.alloc(256, i);
const hash = b => createHash("sha256").update(b).digest("hex");
export const timingRetained = () => ({ header: Buffer.from("{\"fixture\":\"header\"}"), frameProbe: Buffer.from("{\"fixture\":\"frames\"}"), decoderLog: Buffer.from("synthetic decoder observation\n") });
export function timingReport() {
  const retained = timingRetained(), q = (n, d = "1") => ({ numerator: String(n), denominator: d });
  return { schema: "forensic-video-timing/v1", method: "video-timing/v1", methodSourceSha256: timingSha("a"),
    input: { evidenceId: timingId(1), sha256: timingSha("b"), byteLength: 1000 }, policy: { version: "video-timing/v1", streamIndex: 0, startOrdinal: 0, frameCount: 2 },
    sourceEncoding: { formatName: "fixture", codecName: "fixture", codecLongName: null, pixelFormatDeclaration: "gray", timeBase: q(1, "25"), rFrameRate: "25/1", avgFrameRate: "25/1", startPts: "0", durationTs: "2", nbFrames: "2" },
    decoder: { ffmpegSha256: timingSha("c"), ffprobeSha256: timingSha("d"), order: "decoder-output-frame-order", decodeOrder: "UNKNOWN", conversionPath: ["software decode", "full native raw planes; no autorotation/no resize/no color conversion"] },
    nativeLayout: { nativePixelFormat: "gray", bitDepth: 8, width: 16, height: 16, rawByteLengthPerFrame: 256 },
    retained: Object.fromEntries(Object.entries(retained).map(([key, bytes]) => [key, { basename: `${key}.txt`, sha256: hash(bytes), byteLength: bytes.length }])),
    coverage: { requestedStartOrdinal: 0, requestedFrameCount: 2, observedFrameCount: 2, firstOrdinal: 0, lastOrdinal: 1, contiguous: true, selectionComplete: true, probePacketLimit: 512, probeFrameRecords: 2, decodedPrefixLastOrdinal: 1, outsideInterval: "uninspected", sourceEndOfStream: "UNKNOWN", stopReason: "requested-count" },
    frames: [0, 1].map(i => ({ outputOrdinal: i, selectedIndex: i, rawPts: String(i), bestEffortTimestamp: String(i), pktDts: String(i), filterPts: String(i), presentationTime: i === 0 ? q(0) : q(1, "25"), timestampStatus: "AVAILABLE", timestampReason: null, pictureType: "I", keyFrame: true, basename: `frame-00${i}.raw`, outputSha256: hash(timingRaw(i)), rawByteLength: 256 })),
    adjacentIntervals: [{ fromOrdinal: 0, toOrdinal: 1, deltaSeconds: q(1, "25"), classification: "POSITIVE", sameNativeBytes: false, samePrimaryPTS: false }],
    cadenceSummary: { status: "COMPLETE", eligiblePairs: 1, unavailablePairs: 0, histogram: [{ deltaSeconds: q(1, "25"), count: 1 }], minimumSeconds: q(1, "25"), maximumSeconds: q(1, "25"), meanSeconds: q(1, "25"), populationVarianceSecondsSquared: q(0), missingPTSOrdinals: [], repeatedPTSGroups: [], decreasingPairs: [] },
    duplicateGroups: [], inferences: { deletedFrames: "UNKNOWN", insertedFrames: "UNKNOWN", tampering: "UNKNOWN", captureTime: "UNKNOWN", decodeOrder: "UNKNOWN" }, limits: { ...VIDEO_TIMING_LIMITS }, limitations: ["Synthetic contract fixture, not a decoded video or authenticity claim."] };
}
export function timingInput(report) {
  const { input, policy, sourceEncoding, decoder, nativeLayout, retained, coverage } = report;
  return { schema: "forensic-video-timing-input/v1", input, policy, sourceEncoding, decoder, nativeLayout, retained, coverage, frames: report.frames.map(({ presentationTime, timestampStatus, timestampReason, ...f }) => f) };
}
export function timingView() {
  const base = jpegView(), report = timingReport();
  base.schema = "forensic-video-timing-inspection-view/v1"; base.report = report; report.input = { evidenceId: base.evidence.id, sha256: base.evidence.original.sha256, byteLength: base.evidence.original.byteLength };
  base.specification.analyzer.id = "video-timing"; base.receipt.analyzer.id = "video-timing"; base.specification.parameters = { ...report.policy };
  base.evidence.originalFilename = "timing-control.mkv"; base.evidence.declaredMime = "video/x-matroska"; return base;
}
