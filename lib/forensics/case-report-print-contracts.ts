import "server-only";
import { canonicalForensicJson, forensicByteHash, forensicHash } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, parseArtifactRef, parseDerivation, type ArtifactRef } from "./contracts";
import { parseCaseReportSnapshot } from "./case-report-contracts";
import { isPhotoPreviewSpec, PHOTO_PREVIEW_CONVERSION } from "./photo-preview-types";
import { CASE_REPORT_PRINT_SCHEMA, CASE_REPORT_PRINT_POLICY, CASE_REPORT_PRINT_DETAIL, CASE_REPORT_PRINT_LIMITS as L,
  type CaseReportPrintPresentation, type CaseReportPrintVisual, type CaseReportPrintVisualBytes } from "./case-report-print-types";
import type { CaseReportSnapshot } from "./case-report-types";

function invalid(message: string): never { throw new ForensicError(`Case print: ${message}`, 409, "case-report-print-integrity"); }
const same = (a: unknown, b: unknown): boolean => canonicalForensicJson(a) === canonicalForensicJson(b);
function integer(value: unknown, maximum: number, minimum = 0): number {
  if (!Number.isSafeInteger(value) || Object.is(value, -0) || (value as number) < minimum || (value as number) > maximum) return invalid("Integer outside the fixed print bound.");
  return value as number;
}
function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.length || value.length > max) return invalid("Missing or unbounded print text."); return value;
}
export function caseReportPrintIdentity(report: CaseReportSnapshot): Pick<CaseReportPrintPresentation, "caseId" | "reportId" | "reportSha256" | "selectionSha256" | "scope" | "statusScope" | "receiptRefs" | "sourceRefs"> {
  return { caseId: report.case.id, reportId: report.id, reportSha256: forensicHash(report), selectionSha256: report.selectionSha256,
    scope: report.scope, statusScope: report.statusScope,
    receiptRefs: report.receipts.map(row => ({ receiptId: row.receipt.id, receiptSha256: row.receipt.receiptSha256 })),
    sourceRefs: report.sources.map(row => ({ evidenceId: row.evidence.id, artifact: row.evidence.original })) };
}
/** PNG structure is checked without invoking an image parser. Actual display
 * bytes and conversion authority are retained selected-receipt derivatives. */
export function assertCasePrintPng(visual: CaseReportPrintVisual, value: Uint8Array): void {
  const bytes = Buffer.from(value);
  if (bytes.length < 45 || bytes.length > L.maxPngBytes || bytes.length !== visual.displayArtifact.byteLength || forensicByteHash(bytes) !== visual.displayArtifact.sha256
      || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) || !bytes.subarray(8, 16).equals(Buffer.from([0,0,0,13,73,72,68,82]))
      || bytes.readUInt32BE(16) !== visual.width || bytes.readUInt32BE(20) !== visual.height || !bytes.subarray(24, 29).equals(Buffer.from([8,2,0,0,0]))
      || !bytes.subarray(-12).equals(Buffer.from([0,0,0,0,73,69,78,68,174,66,96,130]))) invalid("PNG bytes, RGB24 domain, dimensions or sealed display identity disagree.");
}
function visual(value: unknown, report: CaseReportSnapshot): CaseReportPrintVisual {
  const v = forensicRecord(value, ["kind","path","receiptId","receiptSha256","evidenceId","sourceArtifact","nativeArtifact","displayArtifact","reportArtifact","frameMaterialJson","nativeDerivation","displayDerivation","streamIndex","outputOrdinal","timeBase","decoderSha256","nativeWidth","nativeHeight","nativePixelFormat","width","height","conversion","displayOnly","ancestry"], "Case print visual");
  forensicId(v.receiptId); forensicId(v.evidenceId); forensicSha(v.receiptSha256); forensicSha(v.decoderSha256);
  const clock = forensicRecord(v.timeBase, ["numerator","denominator"], "Visual observed timebase");
  for (const part of [clock.numerator, clock.denominator]) if (typeof part !== "string" || !/^[1-9][0-9]{0,39}$/.test(part)) invalid("Visual timebase is not exact positive observed clock ticks.");
  const source = parseArtifactRef(v.sourceArtifact), native = parseArtifactRef(v.nativeArtifact), display = parseArtifactRef(v.displayArtifact), retainedReport = parseArtifactRef(v.reportArtifact);
  const nd = parseDerivation(v.nativeDerivation), dd = parseDerivation(v.displayDerivation);
  const row = report.receipts.find(row => row.receipt.id === v.receiptId), evidence = report.sources.find(row => row.evidence.id === v.evidenceId)?.evidence;
  if (!row || !evidence || row.receipt.completion !== "complete" || row.receipt.receiptSha256 !== v.receiptSha256 || row.specification.resources.gpu !== false
      || row.specification.inputs.length !== 1 || row.specification.inputs[0].evidenceId !== v.evidenceId || !same(row.specification.inputs[0].artifact, source) || !same(evidence.original, source)
      || source.role !== "encoded-original" || native.role !== "native-decoded" || native.storage !== "derived" || display.role !== "display-proxy" || display.storage !== "derived"
      || retainedReport.role !== "analysis-report" || !row.receipt.outputs.some(a => same(a, retainedReport))
      || !row.receipt.outputs.some(a => same(a, native)) || !row.receipt.outputs.some(a => same(a, display)) || v.path !== `visuals/${display.sha256}.png` || v.displayOnly !== true
      || display.byteLength < 45 || display.byteLength > L.maxPngBytes) return invalid("Visual is not a complete selected source/receipt/native/display closure.");
  const width = integer(v.width, L.maxDisplayDimension, 1), height = integer(v.height, L.maxDisplayDimension, 1);
  integer(v.nativeWidth, 16384, 1); integer(v.nativeHeight, 16384, 1); integer(v.streamIndex, 31); integer(v.outputOrdinal, 8191); text(v.nativePixelFormat, 64);
  if (width * height > L.maxDisplayPixels || (v.nativeWidth as number) * (v.nativeHeight as number) > L.maxDisplayPixels) invalid("Visual exceeds the fixed print pixel bound.");
  for (const [d, artifact] of [[nd, native], [dd, display]] as const) if (d.caseId !== report.case.id || d.evidenceId !== evidence.id || d.experimentId !== row.specification.id
      || d.attemptId !== row.receipt.attemptId || !same(d.analyzer, row.specification.analyzer) || d.parametersSha256 !== row.specification.parametersSha256 || !same(d.output, artifact)) invalid("Visual derivation substituted its sealed execution or source.");
  if (!same(nd.parents, [source])) invalid("Native frame is not bound to its selected immutable original.");
  const material = text(v.frameMaterialJson, 131072); let frame: Record<string, unknown>;
  try { frame = JSON.parse(material) as Record<string, unknown>; if (!frame || Array.isArray(frame) || typeof frame !== "object" || canonicalForensicJson(frame) !== material) return invalid("Frame material is not exact canonical retained object JSON."); }
  catch { return invalid("Frame material is not exact canonical retained object JSON."); }
  if (frame.outputSha256 !== native.sha256 || frame.basename !== nd.outputName) invalid("Visual native frame material substituted its retained raw identity.");
  if (v.kind === "PHOTO") {
    if (!isPhotoPreviewSpec(row.specification) || v.ancestry !== "SAME_SOURCE_STREAM_ORDINAL_SEPARATE_DECODE" || v.streamIndex !== 0 || v.outputOrdinal !== 0
        || nd.outputName !== "frame-000.raw" || dd.outputName !== "frame-000.png" || !same(dd.parents, [source]) || !same(v.conversion, PHOTO_PREVIEW_CONVERSION)
        || frame.sourceEvidenceId !== evidence.id || frame.streamIndex !== 0 || frame.decodedOrdinal !== 0 || frame.width !== v.nativeWidth || frame.height !== v.nativeHeight
        || frame.nativePixelFormat !== v.nativePixelFormat || width !== v.nativeWidth || height !== v.nativeHeight || frame.decoderBuild !== v.decoderSha256
        || frame.timeBaseNumerator !== clock.numerator || frame.timeBaseDenominator !== clock.denominator) invalid("Photo ancestry must retain the same source/ordinal separate native and display decodes.");
  } else if (v.kind === "VIDEO_FRAME") {
    const p = row.specification.parameters;
    if (row.specification.analyzer.id !== "video-inspection" || row.specification.analyzer.version !== "1" || p.version !== "video-inspection/v1" || v.streamIndex !== p.streamIndex
        || v.ancestry !== "EXACT_RETAINED_NATIVE_FRAME_PARENT" || !same(dd.parents, [native]) || !same(v.conversion, ["ffmpeg-native-to-rgb24-png/v1"])
        || frame.outputOrdinal !== v.outputOrdinal || frame.selectedIndex !== (v.outputOrdinal as number) - (p.startOrdinal as number)
        || ![0,1].includes(frame.selectedIndex as number) || nd.outputName !== `frame-${String(frame.selectedIndex).padStart(3,"0")}.raw`
        || dd.outputName !== `preview-${String(frame.selectedIndex).padStart(3,"0")}.png` || Math.max(width,height) > 512) invalid("Video display is not an exact retained native-frame derivative from the first selected pair.");
  } else return invalid("Unsupported print visual kind.");
  return structuredClone(v) as unknown as CaseReportPrintVisual;
}
/** Historical validation consumes only immutable snapshot and archived PNGs.
 * Runtime readers, source decoders, paths and artifact permission grants are absent. */
export function parseCaseReportPrint(value: unknown, input: CaseReportSnapshot, byteRecords: readonly CaseReportPrintVisualBytes[]): CaseReportPrintPresentation {
  const report = parseCaseReportSnapshot(input), r = forensicRecord(value, ["schema","policy","detailPolicy","caseId","reportId","reportSha256","selectionSha256","scope","statusScope","receiptRefs","sourceRefs","visuals","omissions"], "Case print presentation");
  if (r.schema !== CASE_REPORT_PRINT_SCHEMA || r.policy !== CASE_REPORT_PRINT_POLICY || r.detailPolicy !== CASE_REPORT_PRINT_DETAIL) invalid("Unsupported print presentation version.");
  for (const [key, expected] of Object.entries(caseReportPrintIdentity(report))) if (!same(r[key], expected)) invalid("Print source, selection or receipt identity differs from the immutable report.");
  if (!Array.isArray(r.visuals) || r.visuals.length > L.maxVisuals || byteRecords.length !== r.visuals.length) invalid("Visual count exceeds the fixed print budget.");
  const visuals = r.visuals.map(v => visual(v, report));
  const photo = visuals.filter(v => v.kind === "PHOTO"), video = visuals.filter(v => v.kind === "VIDEO_FRAME");
  if (photo.length > 1 || ![0,2].includes(video.length) || !same(visuals, [...photo,...video]) || new Set(visuals.map(v => `${v.kind}/${v.receiptId}/${v.outputOrdinal}`)).size !== visuals.length) invalid("Print visual selection or order differs from its frozen one-photo/two-frame policy.");
  if (video.length && (video[0].receiptId !== video[1].receiptId || video[1].outputOrdinal !== video[0].outputOrdinal + 1
      || report.receipts.find(row => row.receipt.completion === "complete" && row.specification.analyzer.id === "video-inspection")?.receipt.id !== video[0].receiptId)) invalid("Print video pair differs from the first complete selected inspection receipt.");
  const omissions = forensicRecord(r.omissions, ["photo","video"], "Case print visual omissions");
  for (const [key, count] of [["photo", photo.length], ["video", video.length]] as const) if (!["NONE","NO_ELIGIBLE_SELECTED_RECEIPT","SELECTED_VISUAL_EXCEEDS_PRINT_BOUND"].includes(omissions[key] as string) || (omissions[key] === "NONE") !== (count > 0)) invalid("Missing visual is not explicitly and consistently reported.");
  const firstVideo = report.receipts.find(row => row.receipt.completion === "complete" && row.specification.analyzer.id === "video-inspection");
  if (!video.length && firstVideo && (omissions.video !== "SELECTED_VISUAL_EXCEEDS_PRINT_BOUND" || !firstVideo.receipt.outputs.some(a => a.role === "display-proxy" && a.byteLength > L.maxPngBytes))) invalid("A selected complete video pair cannot be silently omitted.");
  if (omissions.photo === "SELECTED_VISUAL_EXCEEDS_PRINT_BOUND" && !report.receipts.some(row => row.receipt.completion === "complete" && isPhotoPreviewSpec(row.specification) && row.receipt.outputs.some(a => a.role === "display-proxy" && a.byteLength > L.maxPngBytes))) invalid("Photo size omission has no selected oversized display artifact.");
  if (omissions.video === "SELECTED_VISUAL_EXCEEDS_PRINT_BOUND" && !firstVideo?.receipt.outputs.some(a => a.role === "display-proxy" && a.byteLength > L.maxPngBytes)) invalid("Video size omission has no selected oversized display artifact.");
  let total = 0; const paths = new Map<string, Buffer>();
  for (const [index, v] of visuals.entries()) {
    const record = byteRecords[index], { bytes, ...metadata } = record;
    if (!same(metadata, v)) invalid("Archive visual bytes have a substituted metadata identity.");
    assertCasePrintPng(v, bytes); total += bytes.byteLength;
    const previous = paths.get(v.path); if (previous && !previous.equals(Buffer.from(bytes))) invalid("Duplicate PNG content paths disagree."); paths.set(v.path, Buffer.from(bytes));
  }
  if (total > L.maxTotalPngBytes || Buffer.byteLength(canonicalForensicJson(r), "utf8") > L.maxMetadataBytes) invalid("Print identity closure exceeds its fixed byte bound.");
  return structuredClone(r) as unknown as CaseReportPrintPresentation;
}
