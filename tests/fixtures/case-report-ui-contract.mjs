/** Synthetic UI contracts only; these are not native execution/capture evidence. */
import { canonicalForensicJson, forensicHash } from "@/lib/forensics/canonical";
import { lineageDetail, lineageRecord, lineageId, lineageSha } from "./known-lineage-ui-contract.mjs";
export const reportId = lineageId;
export const reportSha = lineageSha;
const date = "2026-10-27T19:00:00.000Z";
function reseal(receipt) { const { receiptSha256: _, ...material } = receipt; return { ...material, receiptSha256: forensicHash(material) }; }
export function reportDetail() {
  const detail = lineageDetail(); detail.case.title = "Controlled media investigator review";
  detail.receipts[0] = reseal({ ...detail.receipts[0], findings: [...detail.receipts[0].findings, { id: "capture-time", kind: "unknown", name: "Physical capture time", value: "UNKNOWN", unit: null, method: "audio-inspection/v1", scope: { absoluteCaptureTime: "UNKNOWN", sourceRelativeTime: "sample-output-order" }, supportingEvidence: [], contradictingEvidence: [], limitations: ["No independent clock or physical capture observation."] }] });
  detail.receipts[1] = reseal({ ...detail.receipts[1], completion: "partial", limitations: ["Only the selected sample window is available; source remainder is uninspected."] });
  detail.receipts.push(reseal({ ...detail.receipts[0], id: lineageId(202), attemptId: lineageId(302), completion: "failed", outputs: [], findings: [{ id: "decode-failure", kind: "unknown", name: "Measurement unavailable", value: "Malformed input: no decoded native samples adopted.", unit: null, method: "audio-inspection/v1", scope: { coverage: "UNAVAILABLE", captureTime: "UNKNOWN" }, supportingEvidence: [], contradictingEvidence: [], limitations: ["A failed decode supplies no sample measurements."] }], limitations: ["The original and terminal failure are preserved; no rescue decode was performed."] }));
  const old = { id: lineageId(910), caseId: detail.case.id, kind: "human-note", actor: "local-analyst", at: date, subjectId: detail.case.id, details: { note: "Earlier analyst note; capture origin remains UNKNOWN.", supersedes: null } };
  const current = { ...old, id: lineageId(911), kind: "supersession", subjectId: old.id, details: { note: "Selected recording window inspected; remainder uninspected. <script>never execute()</script>", supersedes: old.id } };
  const unknown = lineageRecord(detail, { id: 510 }), documented = lineageRecord(detail, { id: 511, support: "DOCUMENTED_DECLARATION" });
  detail.audit = [old, current, unknown.event, documented.event];
  return detail;
}
export function reportOptions(detail = reportDetail()) {
  const notes = detail.audit.filter(e => [lineageId(910), lineageId(911)].includes(e.id)).map((event, i) => ({ event, eventSha256: forensicHash(event), status: i ? "CURRENT" : "SUPERSEDED", supersededBy: i ? [] : [lineageId(911)] }));
  return { caseId: detail.case.id, notes, knownTransformations: [lineageRecord(detail, { id: 510 }), lineageRecord(detail, { id: 511, support: "DOCUMENTED_DECLARATION" })] };
}
export function reportSelection(detail = reportDetail()) {
  const options = reportOptions(detail);
  return { schema: "forensic-case-report-selection/v1", caseId: detail.case.id, title: "Controlled selected observations", receipts: [detail.receipts[0], detail.receipts[2]].map((r, i) => ({ receiptId: r.id, receiptSha256: r.receiptSha256, findingIds: i ? [] : [r.findings[0].id] })), notes: [options.notes[1]].map(v => ({ eventId: v.event.id, eventSha256: v.eventSha256 })), knownTransformations: [options.knownTransformations[1]].map(v => ({ eventId: v.event.id, eventSha256: v.eventSha256 })), includeOriginals: false };
}
export function reportCreated(detail = reportDetail(), selection = reportSelection(detail), n = 800) {
  const options = reportOptions(detail), selectionSha256 = forensicHash(selection), exportId = lineageId(n), id = lineageId(n + 1);
  const receipts = selection.receipts.map(s => { const receipt = detail.receipts.find(r => r.id === s.receiptId), specification = detail.experiments.find(e => e.id === receipt.experimentId); return { receipt, specification, receiptMaterialJson: canonicalForensicJson(Object.fromEntries(Object.entries(receipt).filter(([key]) => key !== "receiptSha256"))), specMaterialJson: canonicalForensicJson(Object.fromEntries(Object.entries(specification).filter(([key]) => key !== "specSha256"))), findingMaterials: receipt.findings.map(f => ({ findingId: f.id, materialJson: canonicalForensicJson(f), valueJson: canonicalForensicJson(f.value), scopeJson: canonicalForensicJson(f.scope) })), sourceEvidenceIds: specification.inputs.map(i => i.evidenceId), selectedFindingIds: s.findingIds, contextFindingIds: receipt.findings.filter(f => ["unknown", "inference", "hypothesis"].includes(f.kind)).map(f => f.id), coverage: { status: "RECORDED_FINDING_SCOPES_ONLY", requestedParameters: specification.parameters, selectedFindingScopes: s.findingIds.map(id => ({ findingId: id, scope: receipt.findings.find(f => f.id === id).scope })), independentlyVerifiedWholeSourceCoverage: "UNKNOWN" } }; });
  const report = { schema: "forensic-case-report/v1", id, createdAt: date, case: detail.case, scope: "EXPLICIT_SELECTED_RECORDS_ONLY", statusScope: "EXPORTED_CONTEXT_ONLY", selection, selectionSha256, receipts, sources: detail.evidence.slice(0, 2).map(evidence => ({ evidence, acquisition: { id: lineageId(950), caseId: detail.case.id, receivedAt: evidence.receivedAt, state: "available", complete: true, identity: { sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }, error: null }, roles: ["RECEIPT_SOURCE"] })), notes: selection.notes.map(s => options.notes.find(v => v.event.id === s.eventId)).filter(Boolean), knownTransformations: selection.knownTransformations.map(s => options.knownTransformations.find(v => v.event.id === s.eventId)).filter(Boolean), relatedAudit: [], limitations: ["Synthetic UI fixture; not native validation. Selected records are not whole-case verification."] };
  const base = `/api/forensics/cases/${detail.case.id}/reports?exportId=${exportId}`;
  return JSON.parse(JSON.stringify({ exportId, record: { id: exportId, caseId: detail.case.id, receiptId: selection.receipts[0].receiptId, createdAt: date, sha256: lineageSha("f"), byteLength: 32768, includeOriginals: selection.includeOriginals }, report, reportSha256: forensicHash(report), selectionSha256, nestedExports: [], htmlUrl: `${base}&format=html`, jsonUrl: `${base}&format=json`, downloadUrl: `/api/forensics/exports/${exportId}` }));
}
export function addReportMarker(detail, result) {
  detail.audit.push({ id: lineageId(990), caseId: detail.case.id, kind: "export-created", actor: "cockpit", at: date, subjectId: result.exportId, details: { schema: "forensic-case-export/v1", receiptId: result.record.receiptId, sha256: result.record.sha256, byteLength: result.record.byteLength, includeOriginals: result.record.includeOriginals, reportId: result.report.id, reportSha256: result.reportSha256, selectionSha256: result.selectionSha256, nestedExportIds: [] } });
  return detail;
}
export function reportProps(detail = reportDetail()) { return { detail, pending: false, onCreateReport: async selection => reportCreated(detail, selection), onViewReceipt() {}, onSelectEvidence() {}, onAnalyzeEvidence() {}, onCompareReceipts() {} }; }
