import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { VIDEO_INSPECTION_LIMITS } from "@/lib/forensics/video-inspection-types";
import { jpegView, jpegId, jpegSha } from "./jpeg-structure-contract.mjs";
export const inspectionId = jpegId, inspectionSha = jpegSha;
export const inspectionRaw = i => Buffer.alloc(256, i);
function crc(bytes) { let c = 0xffffffff; for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ 0xffffffff) >>> 0; }
function chunk(name, raw) { const type = Buffer.from(name), body = Buffer.concat([type, raw]), size = Buffer.alloc(4), checksum = Buffer.alloc(4); size.writeUInt32BE(raw.length); checksum.writeUInt32BE(crc(body)); return Buffer.concat([size, body, checksum]); }
export function inspectionPNG(i) { const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 2; const pixels = Buffer.concat(Array.from({length:16}, () => Buffer.concat([Buffer.from([0]),Buffer.alloc(16*3,i)]))); return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(pixels)),chunk("IEND",Buffer.alloc(0))]); }
const hash = b => createHash("sha256").update(b).digest("hex");
export const inspectionRetained = () => ({ header: Buffer.from("{\"fixture\":\"header\"}"), frameProbe: Buffer.from("{\"fixture\":\"frames\"}"), decoderLog: Buffer.from("synthetic decoder observation\n") });
export function inspectionReport() {
  const retained = inspectionRetained(), q = (n, d = "1") => ({ numerator: String(n), denominator: d });
  return { selection: { coordinate: "absolute-decoder-output-ordinal", strategy: "sequential-from-source-start-no-seek", requestedStartOrdinal: 0, requestedFrameCount: 2, actualFirstOrdinal: 0, actualLastOrdinal: 1, decodedPrefixFirstOrdinal: 0, absoluteOrdinalBasis: "continuous-decoder-output-from-source-start", sourceFirstRawPts: "0", captureTime: "UNKNOWN", timestampOrder: "preserved-not-sorted" },
    previews: [0,1].map(i => ({ outputOrdinal: i, selectedIndex: i, nativeSha256: hash(inspectionRaw(i)), basename: `preview-00${i}.png`, sha256: hash(inspectionPNG(i)), byteLength: inspectionPNG(i).length, width: 16, height: 16, conversion: "ffmpeg-native-to-rgb24-png/v1", ffmpegSha256: inspectionSha("c"), displayOnly: true })), schema: "forensic-video-inspection/v1", method: "video-inspection/v1", methodSourceSha256: inspectionSha("a"),
    input: { evidenceId: inspectionId(1), sha256: inspectionSha("b"), byteLength: 1000 }, policy: { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 0, frameCount: 2 },
    sourceEncoding: { formatName: "fixture", codecName: "fixture", codecLongName: null, pixelFormatDeclaration: "gray", timeBase: q(1, "25"), rFrameRate: "25/1", avgFrameRate: "25/1", startPts: "0", durationTs: "2", nbFrames: "2" },
    decoder: { ffmpegSha256: inspectionSha("c"), ffprobeSha256: inspectionSha("d"), order: "decoder-output-frame-order", decodeOrder: "UNKNOWN", conversionPath: ["software decode", "full native raw planes; no autorotation/no resize/no color conversion"] },
    nativeLayout: { nativePixelFormat: "gray", bitDepth: 8, width: 16, height: 16, rawByteLengthPerFrame: 256 },
    retained: Object.fromEntries(Object.entries(retained).map(([key, bytes]) => [key, { basename: `${key}.txt`, sha256: hash(bytes), byteLength: bytes.length }])),
    coverage: { requestedStartOrdinal: 0, requestedFrameCount: 2, observedFrameCount: 2, firstOrdinal: 0, lastOrdinal: 1, contiguous: true, selectionComplete: true, probePacketLimit: 16384, probeFrameRecords: 2, decodedPrefixLastOrdinal: 1, outsideInterval: "uninspected", sourceEndOfStream: "UNKNOWN", stopReason: "requested-count" },
    frames: [0, 1].map(i => ({ outputOrdinal: i, selectedIndex: i, rawPts: String(i), bestEffortTimestamp: String(i), pktDts: String(i), filterPts: String(i), presentationTime: i === 0 ? q(0) : q(1, "25"), sourceRelativeTime: i === 0 ? q(0) : q(1, "25"), timestampStatus: "AVAILABLE", timestampReason: null, pictureType: "I", keyFrame: true, basename: `frame-00${i}.raw`, outputSha256: hash(inspectionRaw(i)), rawByteLength: 256 })),
    adjacentIntervals: [{ fromOrdinal: 0, toOrdinal: 1, deltaSeconds: q(1, "25"), classification: "POSITIVE", sameNativeBytes: false, samePrimaryPTS: false }],
    cadenceSummary: { status: "COMPLETE", eligiblePairs: 1, unavailablePairs: 0, histogram: [{ deltaSeconds: q(1, "25"), count: 1 }], minimumSeconds: q(1, "25"), maximumSeconds: q(1, "25"), meanSeconds: q(1, "25"), populationVarianceSecondsSquared: q(0), missingPTSOrdinals: [], repeatedPTSGroups: [], decreasingPairs: [] },
    duplicateGroups: [], inferences: { deletedFrames: "UNKNOWN", insertedFrames: "UNKNOWN", tampering: "UNKNOWN", captureTime: "UNKNOWN", decodeOrder: "UNKNOWN" }, limits: { ...VIDEO_INSPECTION_LIMITS }, limitations: ["Synthetic contract fixture, not a decoded video or authenticity claim."] };
}
export function inspectionInput(report) {
  const { input, policy, sourceEncoding, decoder, nativeLayout, retained, coverage, selection, previews } = report;
  return { schema: "forensic-video-inspection-input/v1", input, policy, sourceEncoding, decoder, nativeLayout, retained, coverage, selection, previews, frames: report.frames.map(({ presentationTime, sourceRelativeTime, timestampStatus, timestampReason, ...f }) => f) };
}
export function inspectionView() {
  const base = jpegView(), report = inspectionReport();
  base.schema = "forensic-video-inspection-view/v1"; base.report = report; report.input = { evidenceId: base.evidence.id, sha256: base.evidence.original.sha256, byteLength: base.evidence.original.byteLength };
  base.specification.analyzer.id = "video-inspection"; base.receipt.analyzer.id = "video-inspection"; base.specification.parameters = { ...report.policy };
  base.previews = report.previews.map((p,i) => ({ ...p, artifact: { ...base.reportArtifact, id: inspectionId(700+i), role: "display-proxy", sha256: p.sha256, byteLength: p.byteLength, storage: "derived" }, url: `/api/forensics/artifacts/${inspectionId(700+i)}?caseId=${base.evidence.caseId}&display=png` }));
  base.evidence.originalFilename = "inspection-control.mkv"; base.evidence.declaredMime = "video/x-matroska"; return base;
}
