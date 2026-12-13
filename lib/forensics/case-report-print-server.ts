import "server-only";
import { canonicalForensicJson } from "./canonical";
import { ForensicError, type ArtifactRef, type Derivation } from "./contracts";
import { parseCaseReportSnapshot } from "./case-report-contracts";
import { listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { readPhotoPreview } from "./photo-preview-read-server";
import { isPhotoPreviewSpec } from "./photo-preview-types";
import { readVideoInspection } from "./video-inspection-read-server";
import { caseReportPrintIdentity, parseCaseReportPrint } from "./case-report-print-contracts";
import { renderCaseReportPrint } from "./case-report-print-render";
import { CASE_REPORT_PRINT_SCHEMA, CASE_REPORT_PRINT_POLICY, CASE_REPORT_PRINT_DETAIL, CASE_REPORT_PRINT_LIMITS as L,
  type CaseReportPrintOmission, type CaseReportPrintPresentation, type CaseReportPrintVisual, type CaseReportPrintVisualBytes } from "./case-report-print-types";
import type { CaseReportSnapshot } from "./case-report-types";

const same = (a: unknown, b: unknown): boolean => canonicalForensicJson(a) === canonicalForensicJson(b);
function invalid(message: string): never { throw new ForensicError(`Case print: ${message}`, 409, "case-report-print-integrity"); }
/** Only the two existing retained-frame readers confer display eligibility.
 * There is no generic derived-artifact access path and no decoder invocation. */
export async function buildCaseReportPrint(input: CaseReportSnapshot): Promise<{ presentation: CaseReportPrintPresentation; html: string; visuals: CaseReportPrintVisualBytes[] }> {
  const report = parseCaseReportSnapshot(input), derivations = listCaseDerivations(report.case.id), visuals: CaseReportPrintVisualBytes[] = [];
  let photo: CaseReportPrintOmission = "NO_ELIGIBLE_SELECTED_RECEIPT", video: CaseReportPrintOmission = "NO_ELIGIBLE_SELECTED_RECEIPT";
  function derivation(receiptId: string, artifact: ArtifactRef): Derivation {
    const row = report.receipts.find(r => r.receipt.id === receiptId)!;
    const matches = derivations.filter(d => d.attemptId === row.receipt.attemptId && same(d.output, artifact));
    if (matches.length !== 1) return invalid("Selected visual lacks one exact retained derivation."); return matches[0];
  }
  async function retain(metadata: CaseReportPrintVisual): Promise<CaseReportPrintVisualBytes> {
    const bytes = await readArtifactBytes(metadata.displayArtifact, L.maxPngBytes);
    return { ...metadata, bytes: Buffer.from(bytes) };
  }
  for (const row of report.receipts) {
    if (row.receipt.completion !== "complete" || !isPhotoPreviewSpec(row.specification)) continue;
    let view;
    try { view = await readPhotoPreview(row.receipt.id, report.case.id); }
    catch (error) { if (error instanceof ForensicError && error.code === "photo-preview-unavailable") continue; throw error; }
    if (!same(view.receipt, row.receipt) || !same(view.specification, row.specification)) return invalid("Photo reader differs from the selected frozen snapshot.");
    if (view.preview.artifact.byteLength > L.maxPngBytes) { photo = "SELECTED_VISUAL_EXCEEDS_PRINT_BOUND"; break; }
    const { url: _reportUrl, ...reportArtifact } = view.reportArtifact;
    const f = view.frame, p = view.preview;
    visuals.push(await retain({ kind: "PHOTO", path: `visuals/${p.artifact.sha256}.png`, receiptId: row.receipt.id, receiptSha256: row.receipt.receiptSha256,
      evidenceId: view.evidence.id, sourceArtifact: view.evidence.original, nativeArtifact: view.nativeArtifact, displayArtifact: p.artifact, reportArtifact,
      frameMaterialJson: canonicalForensicJson(f), nativeDerivation: derivation(row.receipt.id, view.nativeArtifact), displayDerivation: derivation(row.receipt.id, p.artifact),
      streamIndex: f.streamIndex, outputOrdinal: f.decodedOrdinal, timeBase: {numerator:f.timeBaseNumerator,denominator:f.timeBaseDenominator}, decoderSha256:f.decoderBuild,
      nativeWidth: f.width, nativeHeight: f.height, nativePixelFormat: f.nativePixelFormat,
      width: p.width, height: p.height, conversion: p.conversion, displayOnly: true, ancestry: p.ancestry }));
    photo = "NONE"; break;
  }
  const row = report.receipts.find(r => r.receipt.completion === "complete" && r.specification.analyzer.id === "video-inspection");
  if (row) {
    const view = await readVideoInspection(row.receipt.id, report.case.id);
    if (!same(view.receipt, row.receipt) || !same(view.specification, row.specification) || !view.report || !view.reportArtifact || view.previews.length < 2) return invalid("Video reader differs from the selected complete frozen snapshot.");
    const previews = view.previews.slice(0, 2), native = view.report.nativeLayout;
    if (previews.some(p => p.artifact.byteLength > L.maxPngBytes)) video = "SELECTED_VISUAL_EXCEEDS_PRINT_BOUND";
    else {
      const { url: _reportUrl, ...reportArtifact } = view.reportArtifact;
      for (const p of previews) {
        const f = view.report.frames[p.selectedIndex], nd = derivations.filter(d => d.attemptId === row.receipt.attemptId && d.outputName === f.basename);
        if (nd.length !== 1 || nd[0].output.sha256 !== f.outputSha256) return invalid("Video frame has no unique exact retained native artifact.");
        visuals.push(await retain({ kind: "VIDEO_FRAME", path: `visuals/${p.artifact.sha256}.png`, receiptId: row.receipt.id, receiptSha256: row.receipt.receiptSha256,
          evidenceId: view.evidence.id, sourceArtifact: view.evidence.original, nativeArtifact: nd[0].output, displayArtifact: p.artifact, reportArtifact,
          frameMaterialJson: canonicalForensicJson(f), nativeDerivation: nd[0], displayDerivation: derivation(row.receipt.id, p.artifact),
          streamIndex: view.report.policy.streamIndex, outputOrdinal: f.outputOrdinal, timeBase:view.report.sourceEncoding.timeBase, decoderSha256:view.report.decoder.ffmpegSha256,
          nativeWidth: native.width, nativeHeight: native.height, nativePixelFormat: native.nativePixelFormat,
          width: p.width, height: p.height, conversion: [p.conversion], displayOnly: true, ancestry: "EXACT_RETAINED_NATIVE_FRAME_PARENT" }));
      }
      video = "NONE";
    }
  }
  const material: CaseReportPrintPresentation = { schema: CASE_REPORT_PRINT_SCHEMA, policy: CASE_REPORT_PRINT_POLICY, detailPolicy: CASE_REPORT_PRINT_DETAIL,
    ...caseReportPrintIdentity(report), visuals: visuals.map(({ bytes: _bytes, ...metadata }) => metadata), omissions: { photo, video } };
  const presentation = parseCaseReportPrint(material, report, visuals);
  return { presentation, visuals, html: renderCaseReportPrint(report, presentation, visuals) };
}
