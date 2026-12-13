/** Synthetic video-navigation view, case detail and registry shared by the navigation UI tests. JSON controls only. */
import { inspectionView, inspectionId as id, inspectionSha as sha } from "./video-inspection-contract.mjs";
import { VIDEO_NAVIGATION_LIMITS, VIDEO_NAVIGATION_POLICY, VIDEO_NAVIGATION_ORDINAL_BASIS } from "@/lib/forensics/video-navigation-types";

const q = (n, d = 25) => { let a = BigInt(n), b = BigInt(d), x = a < 0n ? -a : a, y = b; while (y) [x, y] = [y, x % y]; return { numerator: String(a / x), denominator: String(b / x) }; };
const retained = (basename, char, byteLength = 1000) => ({ basename, sha256: sha(char), byteLength });
/** Synthetic JSON control for UI authority. Not decoded media or native evidence. */
export function navigationView() {
  const base = inspectionView(), count = 400;
  const index = role => ({ schema: "forensic-video-navigation-index/v1", role, ordinalBasis: VIDEO_NAVIGATION_ORDINAL_BASIS, streamIndex: 0,
    encoding: { formatName: role === "source" ? "matroska" : "mp4", codecName: role === "source" ? "ffv1" : "h264", pixelFormat: "yuv420p", width: 32, height: 32, timeBase: q(1), rFrameRate: "25/1", avgFrameRate: "25/1", startPts: "0", durationTs: "400", nbFrames: "400" },
    frameCount: count, firstRawPts: "0", observedPtsSpan: q(count - 1), endOfStream: "OBSERVED_TOOL_COMPLETION",
    frames: Array.from({ length: count }, (_, i) => ({ indexOrdinal: i, rawPts: String(i), bestEffortTimestamp: String(i), pktDts: i ? String(i - 1) : null, pictureType: i % 12 ? "P" : "I", keyFrame: i % 12 === 0, presentationTime: q(i), relativeTime: q(i) })) });
  const display = { ...retained("navigation-display.mp4", "8", 512), width: 32, height: 32, container: "mp4", codec: "h264", pixelFormat: "yuv420p", audio: false, conversion: "video-navigation-h264-display/v1" };
  const indexes = { source: retained("source-index.json", "4", 40000), display: retained("display-index.json", "5", 40000) };
  const report = { schema: "forensic-video-navigation/v1", method: "video-navigation/v1", methodSourceSha256: sha("a"), input: { evidenceId: base.evidence.id, sha256: base.evidence.original.sha256, byteLength: base.evidence.original.byteLength }, policy: { ...VIDEO_NAVIGATION_POLICY }, decoder: { ffmpegSha256: sha("c"), ffprobeSha256: sha("d") },
    coverage: { sourceFrameCount: count, displayFrameCount: count, sourceIndexComplete: true, displayIndexComplete: true, sourceEndOfStream: "OBSERVED_TOOL_COMPLETION", displayEndOfStream: "OBSERVED_TOOL_COMPLETION", selectedStreamOnly: true, nativeMeasurements: "NONE" },
    clockMapping: { status: "EXACT_RELATIVE_CLOCK_ONLY", basis: "equal-index-count-and-exact-relative-pts;not-pixel-join", sourceOriginPts: "0", sourceTimeBase: q(1), displayOriginPts: "0", displayTimeBase: q(1), frameCount: count, nativeFrameIdentity: "UNVERIFIED_PROVISIONAL_INDEX_ONLY", htmlCurrentTime: "DISPLAY_ONLY" },
    display, indexes, retained: { sourceProbe: retained("command-01.stdout", "6"), displayProbe: retained("command-03.stdout", "7"), encoderLog: retained("command-02.stderr", "9") }, commandRecipe: "video-navigation-command-recipe/v1", inferences: { captureTime: "UNKNOWN", authenticity: "UNKNOWN", tampering: "UNKNOWN", nativeFrameIdentity: "UNKNOWN" }, limits: { ...VIDEO_NAVIGATION_LIMITS }, limitations: Array.from({ length: 5 }, (_, i) => `Synthetic UI contract limitation ${i}; not native execution.`) };
  const artifact = (n, record, role) => ({ id: id(n), sha256: record.sha256, byteLength: record.byteLength, storage: "derived", role });
  const displayArtifact = artifact(800, display, "display-proxy"), sourceArtifact = artifact(801, indexes.source, "analysis-report"), displayIndexArtifact = artifact(802, indexes.display, "analysis-report");
  base.schema = "forensic-video-navigation-view/v1"; base.evidence.originalFilename = "controlled-long-recording.mkv";
  base.specification.analyzer.id = "video-navigation"; base.receipt.analyzer.id = "video-navigation"; base.specification.parameters = { ...VIDEO_NAVIGATION_POLICY };
  base.receipt.outputs = [base.reportArtifact, sourceArtifact, displayIndexArtifact, displayArtifact];
  delete base.previews;
  return { ...base, report, sourceIndex: index("source"), displayIndex: index("display"), display: { artifact: displayArtifact, url: `/api/forensics/artifacts/${displayArtifact.id}?caseId=${base.evidence.caseId}&display=mp4&receiptId=${base.receipt.id}` } };
}
export function detailFor(view) { return { case: { id: view.evidence.caseId, title: "M1 navigation synthetic UI control", status: "open", createdAt: "2026-10-28T00:00:00.000Z" }, evidence: [view.evidence], receipts: [view.receipt], experiments: [view.specification], attempts: [], audit: [], acquisitions: [] }; }
export const analyzers = () => [
  { id: "video-navigation", label: "Video navigation", description: "Display overview", available: true, reason: null, resources: { gpu: false }, defaultParameters: { ...VIDEO_NAVIGATION_POLICY } },
  { id: "video-inspection", label: "Investigator video timeline", description: "Native video inspection", available: true, reason: null, resources: { gpu: false }, defaultParameters: { version: "video-inspection/v1", streamIndex: 0, startOrdinal: 0, frameCount: 8 } },
  { id: "container", label: "Container", description: "Container", available: true, reason: null, resources: { gpu: false }, defaultParameters: {} },
];
