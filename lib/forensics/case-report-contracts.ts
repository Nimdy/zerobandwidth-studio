import "server-only";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, parseEvidenceItem, parseExperimentSpec,
  parseForensicAudit, parseForensicCase, parseForensicReceipt, type ForensicAuditEvent } from "./contracts";
import { parseKnownLineageEvent, parseKnownLineageJson } from "./known-lineage-contracts";
import { CASE_REPORT_LIMITATIONS, CASE_REPORT_LIMITS as L, CASE_REPORT_SCHEMA, CASE_REPORT_SCOPE, CASE_REPORT_SELECTION_SCHEMA,
  type CaseReportAuditContext, type CaseReportEventSelection, type CaseReportNoteView, type CaseReportSelection,
  type CaseReportSnapshot } from "./case-report-types";

function invalid(message: string, status = 409): never { throw new ForensicError(`Case report: ${message}`, status, "case-report-integrity"); }
export const sameCaseReportValue = (a: unknown, b: unknown): boolean => canonicalForensicJson(a) === canonicalForensicJson(b);
const same = sameCaseReportValue;
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || value.includes("\0") || /[\uD800-\uDFFF]/u.test(value)) return invalid("Text is missing, ill-formed or exceeds its fixed limit.", 400);
  return value;
}
function array(value: unknown, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) return invalid("Selection or context exceeds its fixed count limit.", 413);
  return value;
}
function unique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) invalid(`${label} contains duplicate identities.`, 400);
}
function ids(value: unknown, maximum: number): string[] {
  const result = array(value, maximum).map(value => { forensicId(value); return value; }); unique(result, "Identifiers"); return result;
}
function findingIds(value: unknown): string[] {
  const result = array(value, L.maxSelectedFindings).map(v => text(v, 200)); unique(result, "Finding selection"); return result;
}
function eventSelections(value: unknown, maximum: number): CaseReportEventSelection[] {
  const result = array(value, maximum).map(value => {
    const r = forensicRecord(value, ["eventId", "eventSha256"], "Case report event selection");
    forensicId(r.eventId); forensicSha(r.eventSha256); return { eventId: r.eventId, eventSha256: r.eventSha256 };
  }); unique(result.map(row => row.eventId), "Event selection"); return result;
}
export function parseCaseReportSelection(value: unknown): CaseReportSelection {
  const r = forensicRecord(value, ["schema", "caseId", "title", "receipts", "notes", "knownTransformations", "includeOriginals"], "Case report selection");
  if (r.schema !== CASE_REPORT_SELECTION_SCHEMA || typeof r.includeOriginals !== "boolean") return invalid("Unsupported schema or missing explicit original-inclusion choice.", 400);
  forensicId(r.caseId); const title = text(r.title, L.maxTitleCharacters);
  const receipts = array(r.receipts, L.maxReceipts).map(value => {
    const row = forensicRecord(value, ["receiptId", "receiptSha256", "findingIds"], "Case report receipt selection");
    forensicId(row.receiptId); forensicSha(row.receiptSha256); return { receiptId: row.receiptId, receiptSha256: row.receiptSha256, findingIds: findingIds(row.findingIds) };
  });
  if (!receipts.length) return invalid("Select at least one sealed receipt.", 400);
  unique(receipts.map(row => row.receiptId), "Receipt selection");
  if (receipts.reduce((sum, row) => sum + row.findingIds.length, 0) > L.maxSelectedFindings) return invalid("More than 64 selected findings is unsupported.", 413);
  const notes = eventSelections(r.notes, L.maxNotes), knownTransformations = eventSelections(r.knownTransformations, L.maxKnownTransformations);
  unique([...notes, ...knownTransformations].map(row => row.eventId), "Ordinary and typed event selection");
  const result: CaseReportSelection = { schema: CASE_REPORT_SELECTION_SCHEMA, caseId: r.caseId, title, receipts, notes, knownTransformations, includeOriginals: r.includeOriginals };
  if (Buffer.byteLength(canonicalForensicJson(result), "utf8") > L.maxRequestBytes) return invalid("Selection exceeds its 32 KiB bound.", 413);
  return result;
}
/** Strict UTF-8 and duplicate-key refusal reuse the existing inert JSON owner. */
export function parseCaseReportSelectionJson(bytes: Uint8Array): CaseReportSelection {
  return parseCaseReportSelection(parseKnownLineageJson(bytes, L.maxRequestBytes));
}
export function parseCaseReportNoteEvent(value: unknown): ForensicAuditEvent {
  const event = parseForensicAudit(value);
  if (event.actor !== "local-analyst" || !["human-note", "supersession"].includes(event.kind)) return invalid("Only existing analyst-note events may enter note context.");
  const details = forensicRecord(event.details, ["note", "supersedes"], "Case report note details"); text(details.note, 8000);
  if (details.supersedes !== null) forensicId(details.supersedes);
  if (event.kind !== (details.supersedes === null ? "human-note" : "supersession") || event.subjectId !== (details.supersedes ?? event.caseId)) return invalid("Note subject or supersession identity differs.");
  return event;
}
export function caseReportContextCategory(event: ForensicAuditEvent): CaseReportAuditContext["category"] {
  return parseKnownLineageEvent(event) === null ? "ANALYST_NOTE" : "TYPED_DECLARATION";
}
export function caseReportNoteView(event: ForensicAuditEvent, context: readonly ForensicAuditEvent[]): CaseReportNoteView {
  const parsed = parseCaseReportNoteEvent(event);
  const supersededBy = context.filter(row => row.kind === "supersession" && row.details.supersedes === event.id).map(row => row.id);
  return { event: parsed, eventSha256: forensicHash(parsed), status: supersededBy.length ? "SUPERSEDED" : "CURRENT", supersededBy };
}
/** This checks the frozen data only, without DB access, media execution or
 * treating an included declaration as measurement input authority. */
export function parseCaseReportSnapshot(value: unknown): CaseReportSnapshot {
  const r = forensicRecord(value, ["schema", "id", "createdAt", "case", "scope", "statusScope", "selection", "selectionSha256", "receipts", "sources", "notes", "knownTransformations", "relatedAudit", "limitations"], "Case report snapshot");
  if (r.schema !== CASE_REPORT_SCHEMA || r.scope !== CASE_REPORT_SCOPE || r.statusScope !== "EXPORTED_CONTEXT_ONLY" || typeof r.createdAt !== "string" || !Number.isFinite(Date.parse(r.createdAt))) return invalid("Unsupported report schema, scope or recorded creation time.");
  forensicId(r.id); forensicSha(r.selectionSha256);
  const caseRecord = parseForensicCase(r.case), selection = parseCaseReportSelection(r.selection);
  if (caseRecord.id !== selection.caseId || r.selectionSha256 !== forensicHash(selection) || !same(r.limitations, CASE_REPORT_LIMITATIONS)) return invalid("Case, frozen selection or mandatory limitations differ.");
  const receipts = array(r.receipts, L.maxReceipts);
  if (receipts.length !== selection.receipts.length) return invalid("Receipt count differs from the ordered selection.");
  const expectedSources = new Map<string, Set<string>>(), exactOriginals = new Map<string, unknown>();
  function requireSource(evidenceId: string, role: string, original?: unknown): void {
    forensicId(evidenceId); const roles = expectedSources.get(evidenceId) ?? new Set<string>(); roles.add(role); expectedSources.set(evidenceId, roles);
    if (original !== undefined) { if (exactOriginals.has(evidenceId) && !same(exactOriginals.get(evidenceId), original)) return invalid("One source evidence ID names conflicting original identities."); exactOriginals.set(evidenceId, original); }
  }
  receipts.forEach((value, index) => {
    const row = forensicRecord(value, ["receipt", "specification", "receiptMaterialJson", "specMaterialJson", "findingMaterials", "sourceEvidenceIds", "selectedFindingIds", "contextFindingIds", "coverage"], "Report receipt snapshot");
    const receipt = parseForensicReceipt(row.receipt), spec = parseExperimentSpec(row.specification), chosen = selection.receipts[index];
    if (receipt.caseId !== caseRecord.id || spec.caseId !== caseRecord.id || receipt.id !== chosen.receiptId || receipt.receiptSha256 !== chosen.receiptSha256
      || receipt.experimentId !== spec.id || receipt.specSha256 !== spec.specSha256 || !same(receipt.analyzer, spec.analyzer)
      || receipt.environmentSha256 !== spec.analyzer.environmentSha256 || !same(receipt.inputs, spec.inputs.map(input => input.artifact))) return invalid("Receipt, specification, case or requested seal was substituted.");
    unique(receipt.findings.map(finding => finding.id), "Recorded finding IDs");
    const { receiptSha256: _receiptSeal, ...receiptMaterial } = receipt;
    const { specSha256: _specSeal, ...specMaterial } = spec;
    if (row.receiptMaterialJson !== canonicalForensicJson(receiptMaterial) || row.specMaterialJson !== canonicalForensicJson(specMaterial)
      || !same(row.findingMaterials, receipt.findings.map(finding => ({ findingId: finding.id, materialJson: canonicalForensicJson(finding), valueJson: canonicalForensicJson(finding.value), scopeJson: canonicalForensicJson(finding.scope) })))) return invalid("Retained canonical receipt/specification/finding materials differ.");
    if (!same(row.selectedFindingIds, chosen.findingIds) || chosen.findingIds.some(id => !receipt.findings.some(finding => finding.id === id))) return invalid("A selected finding does not belong to its exact sealed receipt.");
    const contextIds = receipt.findings.filter(finding => ["unknown", "inference", "hypothesis"].includes(finding.kind)).map(finding => finding.id);
    if (!same(row.contextFindingIds, contextIds)) return invalid("Recorded UNKNOWN, inference or hypothesis context was removed.");
    const sourceIds = [...new Set(spec.inputs.map(input => input.evidenceId))];
    if (!same(row.sourceEvidenceIds, sourceIds)) return invalid("Receipt source order differs from the frozen specification.");
    for (const input of spec.inputs) requireSource(input.evidenceId, "RECEIPT_SOURCE", input.artifact.storage === "originals" ? input.artifact : undefined);
    const coverage = forensicRecord(row.coverage, ["status", "requestedParameters", "selectedFindingScopes", "independentlyVerifiedWholeSourceCoverage"], "Report coverage");
    const scopes = chosen.findingIds.map(findingId => ({ findingId, scope: receipt.findings.find(finding => finding.id === findingId)!.scope }));
    if (coverage.status !== "RECORDED_FINDING_SCOPES_ONLY" || coverage.independentlyVerifiedWholeSourceCoverage !== "UNKNOWN"
      || !same(coverage.requestedParameters, spec.parameters) || !same(coverage.selectedFindingScopes, scopes)) return invalid("Requested parameters, actual recorded scopes or UNKNOWN whole-source coverage differ.");
  });
  const notes = array(r.notes, L.maxNotes), known = array(r.knownTransformations, L.maxKnownTransformations), related = array(r.relatedAudit, L.maxContextEvents);
  if (notes.length !== selection.notes.length || known.length !== selection.knownTransformations.length || notes.length + known.length + related.length > L.maxContextEvents) return invalid("Selected documentation or combined audit context exceeds its fixed bound.");
  const events = new Map<string, ForensicAuditEvent>();
  function includeEvent(value: unknown, expectedSha: unknown): ForensicAuditEvent {
    const event = parseCaseReportNoteEvent(value); forensicSha(expectedSha);
    if (event.caseId !== caseRecord.id || expectedSha !== forensicHash(event) || events.has(event.id)) return invalid("Audit event hash/case differs or context is duplicated.");
    events.set(event.id, event); return event;
  }
  notes.forEach((value, index) => {
    const row = forensicRecord(value, ["event", "eventSha256", "status", "supersededBy"], "Report selected note"), expected = selection.notes[index];
    const event = includeEvent(row.event, row.eventSha256);
    if (event.id !== expected.eventId || row.eventSha256 !== expected.eventSha256 || caseReportContextCategory(event) !== "ANALYST_NOTE") return invalid("Typed declarations must remain separate from ordinary selected notes.");
  });
  known.forEach((value, index) => {
    const row = forensicRecord(value, ["event", "declaration", "eventSha256", "status", "supersededBy", "verification"], "Report selected declaration"), expected = selection.knownTransformations[index];
    const event = includeEvent(row.event, row.eventSha256), typed = parseKnownLineageEvent(event);
    if (!typed || event.id !== expected.eventId || row.eventSha256 !== expected.eventSha256 || !same(row.declaration, typed.declaration) || row.verification !== "SELECTED_ARTIFACTS_REVERIFIED") return invalid("Selected supplied declaration differs or was not reverified through its owner.");
    for (const endpoint of [typed.declaration.source, typed.declaration.target, ...(typed.declaration.manifest ? [typed.declaration.manifest.endpoint] : [])]) requireSource(endpoint.evidenceId, "DECLARED_REFERENCE", endpoint.artifact);
  });
  related.forEach(value => {
    const row = forensicRecord(value, ["event", "eventSha256", "category"], "Related audit context"), event = includeEvent(row.event, row.eventSha256);
    if (row.category !== caseReportContextCategory(event)) return invalid("Related typed documentation was relabeled as an ordinary note.");
  });
  const roots = new Set([...selection.notes, ...selection.knownTransformations].map(row => row.eventId));
  for (const selected of [...roots]) {
    const seen = new Set<string>(); let cursor: ForensicAuditEvent | undefined = events.get(selected);
    while (cursor) {
      if (seen.has(cursor.id)) return invalid("Audit correction cycle refused."); seen.add(cursor.id); roots.add(cursor.id);
      const parentId = cursor.details.supersedes; if (parentId === null) break;
      if (typeof parentId !== "string") return invalid("Invalid supersession parent identity.");
      const parent = events.get(parentId); if (!parent || Date.parse(parent.at) > Date.parse(cursor.at)) return invalid("Missing correction ancestor or correction predates its parent."); cursor = parent;
    }
  }
  for (const event of events.values()) {
    if (!roots.has(event.id) && !(event.kind === "supersession" && typeof event.details.supersedes === "string" && roots.has(event.details.supersedes))) return invalid("Unrelated audit context was inserted.");
    if (event.details.supersedes !== null) {
      const parent = events.get(event.details.supersedes as string);
      if (!parent || Date.parse(parent.at) > Date.parse(event.at)) return invalid("Missing correction parent or correction predates its parent.");
      const childTyped = parseKnownLineageEvent(event), parentTyped = parseKnownLineageEvent(parent);
      if (childTyped && (!parentTyped || !same(childTyped.declaration.source, parentTyped.declaration.source)
        || !same(childTyped.declaration.target, parentTyped.declaration.target))) return invalid("Typed correction context changed its ordered source/target endpoints.");
    }
  }
  const allEvents = [...events.values()];
  for (const value of [...notes, ...known]) {
    const row = value as CaseReportNoteView, expected = caseReportNoteView(row.event, allEvents);
    if (row.status !== expected.status || !same(ids(row.supersededBy, L.maxContextEvents).sort(), [...expected.supersededBy].sort())) return invalid("Selected note or declaration status differs within the explicit exported context.");
  }
  const sources = array(r.sources, 2048); if (sources.length !== expectedSources.size) return invalid("Acquired-source closure differs.");
  const sourceOrder = [...expectedSources.keys()];
  sources.forEach((value, index) => {
    const row = forensicRecord(value, ["evidence", "acquisition", "roles"], "Report source"), evidence = parseEvidenceItem(row.evidence);
    const acquisition = forensicRecord(row.acquisition, ["id", "caseId", "receivedAt", "state", "complete", "identity", "error"], "Report acquisition");
    if (evidence.caseId !== caseRecord.id || evidence.id !== sourceOrder[index] || !same(row.roles, [...expectedSources.get(evidence.id)!])
      || acquisition.id !== evidence.id || acquisition.caseId !== caseRecord.id || acquisition.receivedAt !== evidence.receivedAt || acquisition.state !== "available" || acquisition.complete !== true || acquisition.error !== null
      || !same(acquisition.identity, { sha256: evidence.original.sha256, byteLength: evidence.original.byteLength })
      || exactOriginals.has(evidence.id) && !same(exactOriginals.get(evidence.id), evidence.original)) return invalid("Acquired source identity, role or availability was substituted.");
  });
  if (Buffer.byteLength(canonicalForensicJson(value), "utf8") > L.maxMetadataBytes) return invalid("Report metadata exceeds its 2 MiB bound.", 413);
  return structuredClone(value) as CaseReportSnapshot;
}
