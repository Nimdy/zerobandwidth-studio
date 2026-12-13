import "server-only";
import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, forensicId, type ForensicAuditEvent } from "./contracts";
import { getEvidence, getExperimentSpec, getForensicCase, getForensicReceipt, listCaseAudit, readCaseAcquisitions } from "./store";
import { knownLineageContextEvents, listKnownLineages, readKnownLineage } from "./known-lineage-server";
import { parseKnownLineageEvent } from "./known-lineage-contracts";
import { caseReportContextCategory, caseReportNoteView, parseCaseReportNoteEvent, parseCaseReportSelection,
  parseCaseReportSnapshot, sameCaseReportValue as same } from "./case-report-contracts";
import { CASE_REPORT_LIMITATIONS, CASE_REPORT_LIMITS as L, CASE_REPORT_SCHEMA, CASE_REPORT_SCOPE,
  type CaseReportOptions, type CaseReportSelection, type CaseReportSnapshot, type CaseReportSource } from "./case-report-types";
import type { KnownLineageView } from "./known-lineage-types";
import { isInvestigatorNote } from "./investigator-contracts";

function invalid(message: string, status = 409): never { throw new ForensicError(`Case report: ${message}`, status, "case-report-integrity"); }
function caseRecord(caseId: string) {
  forensicId(caseId); const value = getForensicCase(caseId); if (!value) return invalid("Case not found.", 404); return value;
}
function noteAudit(caseId: string): ForensicAuditEvent[] {
  return listCaseAudit(caseId).filter(event => ["human-note", "supersession"].includes(event.kind)).map(event => {
    const parsed = parseCaseReportNoteEvent(event); if (parsed.caseId !== caseId) return invalid("Audit case differs."); return parsed;
  });
}
/** Only selected ancestors and their actual direct superseders are retained.
 * Equal recorded milliseconds are allowed; UUID order is never chronology. */
function noteContext(audit: readonly ForensicAuditEvent[], selected: readonly string[]): ForensicAuditEvent[] {
  const byId = new Map(audit.map(event => [event.id, event])), roots = new Set<string>();
  for (const selectedId of selected) {
    let cursor = byId.get(selectedId); const seen = new Set<string>();
    if (!cursor) return invalid("Selected analyst note is unavailable.", 404);
    while (cursor) {
      if (seen.has(cursor.id)) return invalid("Note correction cycle refused."); seen.add(cursor.id); roots.add(cursor.id);
      if (roots.size > L.maxContextEvents) return invalid("Note ancestry exceeds the fixed context limit.", 413);
      const parentId = cursor.details.supersedes; if (parentId === null) break;
      if (typeof parentId !== "string") return invalid("Invalid note correction parent.");
      const parent = byId.get(parentId); if (!parent || Date.parse(parent.at) > Date.parse(cursor.at)) return invalid("Missing note ancestor or correction predates its parent."); cursor = parent;
    }
  }
  const ids = new Set(roots);
  for (const event of audit) if (event.kind === "supersession" && typeof event.details.supersedes === "string" && roots.has(event.details.supersedes)) {
    const parent = byId.get(event.details.supersedes)!;
    if (Date.parse(parent.at) > Date.parse(event.at)) return invalid("Note correction predates its parent."); ids.add(event.id);
  }
  if (ids.size > L.maxContextEvents) return invalid("Selected note context exceeds 64 events; nothing was truncated.", 413);
  return audit.filter(event => ids.has(event.id));
}
/** Metadata options never hash all media and never publish an export. */
export function listCaseReportOptions(caseId: string): CaseReportOptions {
  caseRecord(caseId); const audit = noteAudit(caseId), knownTransformations = listKnownLineages(caseId);
  const notes = audit.filter(event => parseKnownLineageEvent(event) === null && !isInvestigatorNote(event.details.note));
  if (notes.length > L.maxOptionNotes) return invalid("More than 128 ordinary note options is unsupported; nothing was truncated.", 413);
  return { caseId, notes: notes.map(event => caseReportNoteView(event, audit)), knownTransformations };
}
function assemble(caseId: string, selection: CaseReportSelection, identity: { id: string; createdAt: string }, verified: readonly KnownLineageView[]): CaseReportSnapshot {
  const forensicCase = caseRecord(caseId), audit = noteAudit(caseId), auditById = new Map(audit.map(event => [event.id, event]));
  if (selection.caseId !== caseId) return invalid("Selected case does not match the route.");
  const receipts = selection.receipts.map(chosen => {
    const receipt = getForensicReceipt(chosen.receiptId);
    if (!receipt || receipt.caseId !== caseId || receipt.receiptSha256 !== chosen.receiptSha256) return invalid("Selected receipt is missing, substituted or belongs to another case.");
    const specification = getExperimentSpec(receipt.experimentId);
    if (!specification || specification.caseId !== caseId || receipt.specSha256 !== specification.specSha256) return invalid("Selected receipt's frozen specification differs.");
    if (new Set(receipt.findings.map(row => row.id)).size !== receipt.findings.length) return invalid("Ambiguous duplicate finding identifiers in a sealed receipt.");
    if (chosen.findingIds.some(id => !receipt.findings.some(finding => finding.id === id))) return invalid("Finding is not in its exact selected receipt.");
    const { receiptSha256: _receiptSeal, ...receiptMaterial } = receipt;
    const { specSha256: _specSeal, ...specMaterial } = specification;
    return { receipt, specification, receiptMaterialJson: canonicalForensicJson(receiptMaterial), specMaterialJson: canonicalForensicJson(specMaterial),
      findingMaterials: receipt.findings.map(finding => ({ findingId: finding.id, materialJson: canonicalForensicJson(finding), valueJson: canonicalForensicJson(finding.value), scopeJson: canonicalForensicJson(finding.scope) })),
      sourceEvidenceIds: [...new Set(specification.inputs.map(input => input.evidenceId))],
      selectedFindingIds: [...chosen.findingIds], contextFindingIds: receipt.findings.filter(finding => ["unknown", "inference", "hypothesis"].includes(finding.kind)).map(finding => finding.id),
      coverage: { status: "RECORDED_FINDING_SCOPES_ONLY" as const, requestedParameters: specification.parameters,
        selectedFindingScopes: chosen.findingIds.map(findingId => ({ findingId, scope: receipt.findings.find(finding => finding.id === findingId)!.scope })),
        independentlyVerifiedWholeSourceCoverage: "UNKNOWN" as const } };
  });
  const notes = selection.notes.map(chosen => {
    const event = auditById.get(chosen.eventId);
    if (!event || forensicHash(event) !== chosen.eventSha256 || parseKnownLineageEvent(event) !== null || isInvestigatorNote(event.details.note)) return invalid("Selected ordinary note hash/case differs or a typed declaration was supplied as a note.");
    return caseReportNoteView(event, audit);
  });
  const knownMetadata = selection.knownTransformations.length ? listKnownLineages(caseId) : [];
  const knownTransformations = selection.knownTransformations.map(chosen => {
    const current = knownMetadata.find(row => row.event.id === chosen.eventId), prior = verified.find(row => row.event.id === chosen.eventId);
    if (!current || current.eventSha256 !== chosen.eventSha256 || !prior || prior.verification !== "SELECTED_ARTIFACTS_REVERIFIED"
      || !same(current.event, prior.event) || !same(current.declaration, prior.declaration)) return invalid("Selected declaration identity differs from the reverified owner record.");
    if (!receipts.some(row => row.sourceEvidenceIds.some(id => id === current.declaration.source.evidenceId || id === current.declaration.target.evidenceId))) return invalid("Selected declaration has no endpoint in any selected receipt's source ancestry.");
    return { ...current, verification: "SELECTED_ARTIFACTS_REVERIFIED" as const };
  });
  const contextIds = new Set(noteContext(audit, notes.map(row => row.event.id)).map(event => event.id));
  for (const view of knownTransformations) for (const event of knownLineageContextEvents(caseId, view.event.id)) contextIds.add(event.id);
  const selectedIds = new Set([...notes.map(row => row.event.id), ...knownTransformations.map(row => row.event.id)]);
  for (const id of selectedIds) contextIds.add(id);
  if (contextIds.size > L.maxContextEvents) return invalid("Combined selected notes/declarations/context exceeds 64 events; nothing was truncated.", 413);
  const relatedAudit = audit.filter(event => contextIds.has(event.id) && !selectedIds.has(event.id)).map(event => ({ event, eventSha256: forensicHash(event), category: caseReportContextCategory(event) }));
  const sources = new Map<string, CaseReportSource>(), acquisitions = new Map(readCaseAcquisitions(caseId).map(row => [row.id, row]));
  function source(id: string, role: CaseReportSource["roles"][number]): void {
    const old = sources.get(id);
    if (old) { if (!old.roles.includes(role)) sources.set(id, { ...old, roles: [...old.roles, role] }); return; }
    const evidence = getEvidence(id), acquisition = acquisitions.get(id);
    if (!evidence || evidence.caseId !== caseId || !acquisition || acquisition.state !== "available" || acquisition.complete !== true || acquisition.error !== null
      || !same(acquisition.identity, { sha256: evidence.original.sha256, byteLength: evidence.original.byteLength })) return invalid("Related acquired original is unavailable or its journal identity differs.");
    sources.set(id, { evidence, acquisition: { ...acquisition, state: "available", complete: true, identity: { sha256: evidence.original.sha256, byteLength: evidence.original.byteLength }, error: null }, roles: [role] });
  }
  for (const row of receipts) for (const id of row.sourceEvidenceIds) source(id, "RECEIPT_SOURCE");
  for (const view of knownTransformations) for (const endpoint of [view.declaration.source, view.declaration.target, ...(view.declaration.manifest ? [view.declaration.manifest.endpoint] : [])]) source(endpoint.evidenceId, "DECLARED_REFERENCE");
  return parseCaseReportSnapshot({ schema: CASE_REPORT_SCHEMA, ...identity, case: forensicCase, scope: CASE_REPORT_SCOPE, statusScope: "EXPORTED_CONTEXT_ONLY",
    selection, selectionSha256: forensicHash(selection), receipts, sources: [...sources.values()], notes, knownTransformations,
    relatedAudit, limitations: [...CASE_REPORT_LIMITATIONS] });
}
/** The caller owns fresh identity/time and immutable package publication. This
 * creates no note, receipt, derivation, job, table row or export. */
export async function buildCaseReport(caseId: string, input: unknown, identity: { id: string; createdAt: string }): Promise<CaseReportSnapshot> {
  forensicId(caseId); forensicId(identity.id); const selection = parseCaseReportSelection(input);
  if (selection.caseId !== caseId) return invalid("Selected case does not match the route."); caseRecord(caseId);
  const verified: KnownLineageView[] = [];
  for (const chosen of selection.knownTransformations) {
    const view = await readKnownLineage(caseId, chosen.eventId);
    if (view.eventSha256 !== chosen.eventSha256) return invalid("Selected declaration hash differs."); verified.push(view);
  }
  return assemble(caseId, selection, identity, verified);
}
/** Synchronous metadata-only rejoin for the existing final publication fence.
 * Artifact hashing stays with selected owners and the ordinary nested exporter. */
export function assertCaseReportCurrent(value: CaseReportSnapshot): void {
  const report = parseCaseReportSnapshot(value), current = assemble(report.case.id, report.selection,
    { id: report.id, createdAt: report.createdAt }, report.knownTransformations);
  if (canonicalForensicJson(current) !== canonicalForensicJson(report)) return invalid("Selected immutable records or current correction context changed before publication.");
}
