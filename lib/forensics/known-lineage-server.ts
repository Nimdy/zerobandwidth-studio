import "server-only";
import { randomUUID } from "node:crypto";
import { canonicalForensicJson } from "./canonical";
import { ForensicError, forensicId, forensicRecord, type EvidenceItem, type ForensicAuditEvent } from "./contracts";
import { appendForensicAudit, getEvidence, getForensicCase, listCaseAudit, withForensicWriteFence } from "./store";
import { readArtifactBytes, verifyArtifact } from "./storage";
import { KNOWN_LINEAGE_INFERENCES, KNOWN_LINEAGE_LIMITS, KNOWN_LINEAGE_SCHEMA,
  type KnownLineageDeclaration, type KnownLineageEndpoint, type KnownLineageView } from "./known-lineage-types";
import { knownLineageByteIdentity, parseKnownLineageDeclaration, parseKnownLineageEvent, parseKnownLineageInput,
  parseKnownLineageManifestJson, sameKnownLineageValue as same } from "./known-lineage-contracts";

function invalid(message: string, status = 409): never { throw new ForensicError(`Known transformation: ${message}`, status, "known-lineage-integrity"); }
function requireCase(caseId: string, open = false): void {
  forensicId(caseId); const row = getForensicCase(caseId);
  if (!row) return invalid("Case not found.", 404);
  if (open && row.status !== "open") return invalid("New declarations require an open case.");
}
/** Metadata-only custody join; no media is parsed or hashed by list/history. */
function endpoint(caseId: string, value: KnownLineageEndpoint): EvidenceItem {
  const evidence = getEvidence(value.evidenceId);
  if (!evidence || evidence.caseId !== caseId || !same(evidence.original, value.artifact)) return invalid("Endpoint is not the exact available acquired original in this case.");
  return evidence;
}
function endpoints(caseId: string, declaration: KnownLineageDeclaration): void {
  endpoint(caseId, declaration.source); endpoint(caseId, declaration.target);
  if (declaration.manifest !== null) endpoint(caseId, declaration.manifest.endpoint);
}
function orderedEndpoints(a: KnownLineageDeclaration, b: KnownLineageDeclaration): boolean {
  return same(a.source, b.source) && same(a.target, b.target);
}
function directSupersessions(audit: readonly ForensicAuditEvent[], id: string): ForensicAuditEvent[] {
  return audit.filter(event => {
    if (event.kind !== "supersession" || event.details.supersedes !== id) return false;
    forensicRecord(event.details, ["note", "supersedes"], "Supersession note details");
    if (event.subjectId !== id || event.actor !== "local-analyst" || typeof event.details.note !== "string" || event.details.note.length > KNOWN_LINEAGE_LIMITS.maxDeclarationCharacters) return invalid("Supersession note has inconsistent case, actor or subject identity.");
    return true;
  });
}
function metadata(caseId: string): { audit: readonly ForensicAuditEvent[]; views: KnownLineageView[] } {
  requireCase(caseId); const audit = listCaseAudit(caseId); const parsed: NonNullable<ReturnType<typeof parseKnownLineageEvent>>[] = [];
  for (const event of audit) {
    const known = parseKnownLineageEvent(event); if (!known) continue;
    if (known.event.caseId !== caseId) return invalid("Declaration belongs to another case.");
    endpoints(caseId, known.declaration); parsed.push(known);
    if (parsed.length > KNOWN_LINEAGE_LIMITS.maxDeclarations) return invalid("Case exceeds the bounded 128-declaration history.", 413);
  }
  const byId = new Map(parsed.map(row => [row.event.id, row]));
  for (const row of parsed) {
    if (row.declaration.supersedes === null) continue;
    const parent = byId.get(row.declaration.supersedes);
    if (!parent || !orderedEndpoints(row.declaration, parent.declaration) || Date.parse(parent.event.at) > Date.parse(row.event.at)) return invalid("Correction does not name an existing declaration with the same ordered endpoints and nondecreasing recorded timestamp.");
    const seen = new Set<string>(); let cursor: typeof row | undefined = row;
    while (cursor) {
      if (seen.has(cursor.event.id)) return invalid("Declaration correction cycle refused.");
      seen.add(cursor.event.id); if (seen.size > KNOWN_LINEAGE_LIMITS.maxDeclarations) return invalid("Correction ancestry exceeds its bounded history.", 413);
      cursor = cursor.declaration.supersedes === null ? undefined : byId.get(cursor.declaration.supersedes);
    }
  }
  return { audit, views: parsed.map(row => {
    const supersededBy = directSupersessions(audit, row.event.id).map(event => event.id);
    return { ...row, status: supersededBy.length ? "SUPERSEDED" : "CURRENT", supersededBy, verification: "METADATA_ONLY" };
  }) };
}
/** Bounded summaries rejoin record identities without hashing every case file. */
export function listKnownLineages(caseId: string): readonly KnownLineageView[] { return metadata(caseId).views; }

async function verifySelected(declaration: KnownLineageDeclaration): Promise<void> {
  endpoints(declaration.caseId, declaration);
  // Only selected immutable original refs enter the existing storage verifier.
  // Hash equality is a stored-byte observation, never a causal origin proof.
  await verifyArtifact(declaration.source.artifact); await verifyArtifact(declaration.target.artifact);
  if (declaration.manifest !== null) {
    const raw = await readArtifactBytes(declaration.manifest.endpoint.artifact, KNOWN_LINEAGE_LIMITS.maxManifestBytes);
    const actual = parseKnownLineageManifestJson(raw);
    if (!same(actual, declaration.manifest.material)) return invalid("Retained manifest bytes differ from recorded documentation.");
  }
  if (knownLineageByteIdentity(declaration.source, declaration.target) !== declaration.byteIdentity) return invalid("Reverified byte relation differs from the recorded immutable endpoints.");
}
export async function readKnownLineage(caseId: string, eventId: string): Promise<KnownLineageView> {
  forensicId(eventId); const selected = metadata(caseId).views.find(row => row.event.id === eventId);
  if (!selected) return invalid("Recorded declaration not found in this case.", 404);
  await verifySelected(selected.declaration);
  const current = metadata(caseId).views.find(row => row.event.id === eventId);
  if (!current || !same(current.event, selected.event)) return invalid("Immutable declaration identity changed during verification.");
  return { ...current, verification: "SELECTED_ARTIFACTS_REVERIFIED" };
}
/** Exact bounded audit context for exports. It grants no artifact ancestry or
 * access to an ancestor's different documentation artifact. */
export function knownLineageContextEvents(caseId: string, eventId: string): readonly ForensicAuditEvent[] {
  forensicId(eventId); const { audit, views } = metadata(caseId); const byId = new Map(views.map(row => [row.event.id, row]));
  const selected = byId.get(eventId); if (!selected) return invalid("Recorded declaration not found in this case.", 404);
  const ancestors: string[] = []; let cursor: KnownLineageView | undefined = selected;
  while (cursor) {
    if (ancestors.includes(cursor.event.id)) return invalid("Declaration correction cycle refused.");
    if (!orderedEndpoints(selected.declaration, cursor.declaration)) return invalid("Correction context changes the ordered endpoints.");
    ancestors.push(cursor.event.id); cursor = cursor.declaration.supersedes === null ? undefined : byId.get(cursor.declaration.supersedes);
  }
  const ids = new Set(ancestors);
  for (const id of ancestors) for (const event of directSupersessions(audit, id)) ids.add(event.id);
  if (ids.size > KNOWN_LINEAGE_LIMITS.maxContextEvents) return invalid("Selected declaration context exceeds 64 immutable audit events.", 413);
  const result = audit.filter(event => ids.has(event.id));
  for (const event of result) {
    const typed = parseKnownLineageEvent(event);
    if (typed && !orderedEndpoints(selected.declaration, typed.declaration)) return invalid("Correction context changes the ordered endpoints.");
  }
  return result;
}
export async function createKnownLineage(caseId: string, value: unknown): Promise<KnownLineageView> {
  requireCase(caseId, true); const input = parseKnownLineageInput(value);
  endpoint(caseId, input.source); endpoint(caseId, input.target);
  let manifest: KnownLineageDeclaration["manifest"] = null;
  if (input.manifest !== null) {
    endpoint(caseId, input.manifest);
    manifest = { endpoint: input.manifest, material: parseKnownLineageManifestJson(await readArtifactBytes(input.manifest.artifact, KNOWN_LINEAGE_LIMITS.maxManifestBytes)) };
  }
  const declaration = parseKnownLineageDeclaration({ schema: KNOWN_LINEAGE_SCHEMA, caseId, source: input.source, target: input.target,
    operation: input.operation, manifest, support: manifest !== null ? "DOCUMENTED_DECLARATION" : input.operation !== null ? "ANALYST_DECLARATION" : "UNKNOWN",
    byteIdentity: knownLineageByteIdentity(input.source, input.target), inferences: { ...KNOWN_LINEAGE_INFERENCES }, note: input.note, supersedes: input.supersedes });
  await verifyArtifact(input.source.artifact); await verifyArtifact(input.target.artifact);
  const event: ForensicAuditEvent = { id: randomUUID(), caseId, kind: input.supersedes === null ? "human-note" : "supersession",
    actor: "local-analyst", at: new Date().toISOString(), subjectId: input.supersedes ?? caseId,
    details: { note: canonicalForensicJson(declaration), supersedes: input.supersedes } };
  withForensicWriteFence(undefined, () => {
    requireCase(caseId, true); endpoints(caseId, declaration); const current = metadata(caseId).views;
    if (current.length >= KNOWN_LINEAGE_LIMITS.maxDeclarations) return invalid("Case already has 128 declarations.", 413);
    if (input.supersedes !== null) {
      const previous = current.find(row => row.event.id === input.supersedes);
      if (!previous || previous.status !== "CURRENT" || !orderedEndpoints(declaration, previous.declaration)) return invalid("Correction requires one current declaration with the same ordered endpoints.");
    }
    appendForensicAudit(event);
  });
  const recorded = metadata(caseId).views.find(row => row.event.id === event.id);
  if (!recorded) return invalid("New immutable declaration is unavailable.");
  return { ...recorded, verification: "SELECTED_ARTIFACTS_REVERIFIED" };
}
