/** Server/pure-contract parsing; kept outside the browser-safe type module. */
import { canonicalForensicJson, forensicHash } from "./canonical";
import { ForensicError, forensicId, forensicRecord, forensicSha, parseArtifactRef, parseForensicAudit,
  type ForensicAuditEvent } from "./contracts";
import { KNOWN_LINEAGE_SCHEMA, KNOWN_LINEAGE_MANIFEST_SCHEMA, KNOWN_LINEAGE_LIMITS, KNOWN_LINEAGE_INFERENCES,
  type KnownLineageEndpoint, type KnownLineageOperation, type KnownLineageManifest, type KnownLineageInput,
  type KnownLineageSupport, type KnownLineageByteIdentity, type KnownLineageDeclaration } from "./known-lineage-types";

const invalid = (message: string): never => { throw new ForensicError(`Known transformation: ${message}`, 409, "known-lineage-integrity"); };
export const sameKnownLineageValue = (a: unknown, b: unknown): boolean => canonicalForensicJson(a) === canonicalForensicJson(b);
function text(value: unknown, maximum: number, empty = false): asserts value is string {
  if (typeof value !== "string" || value.length > maximum || (!empty && !value.trim()) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
    || !value.isWellFormed()) invalid("Text is unavailable, malformed or exceeds its bound.");
}
export function parseKnownLineageEndpoint(value: unknown): KnownLineageEndpoint {
  const r = forensicRecord(value, ["evidenceId", "artifact"], "Known transformation endpoint"); forensicId(r.evidenceId);
  const artifact = parseArtifactRef(r.artifact);
  if (artifact.storage !== "originals" || artifact.role !== "encoded-original") return invalid("Only an acquired immutable original may be an endpoint.");
  return { evidenceId: r.evidenceId, artifact };
}
export function parseKnownLineageOperation(value: unknown): KnownLineageOperation {
  const r = forensicRecord(value, ["name", "tool", "toolVersion", "description"], "Declared transformation");
  text(r.name, KNOWN_LINEAGE_LIMITS.maxOperationName); text(r.description, KNOWN_LINEAGE_LIMITS.maxDescription, true);
  if (r.tool !== null) text(r.tool, KNOWN_LINEAGE_LIMITS.maxTool);
  if (r.toolVersion !== null) text(r.toolVersion, KNOWN_LINEAGE_LIMITS.maxToolVersion);
  return structuredClone(r) as unknown as KnownLineageOperation;
}
function identity(value: unknown): { sha256: string; byteLength: number } {
  const r = forensicRecord(value, ["sha256", "byteLength"], "Manifest byte identity"); forensicSha(r.sha256);
  if (!Number.isSafeInteger(r.byteLength) || (r.byteLength as number) < 0) return invalid("Manifest byte length is outside the exact domain.");
  return { sha256: r.sha256, byteLength: r.byteLength as number };
}
export function parseKnownLineageManifest(value: unknown): KnownLineageManifest {
  const r = forensicRecord(value, ["schema", "source", "target", "operation", "documentation"], "Supplied transformation manifest");
  if (r.schema !== KNOWN_LINEAGE_MANIFEST_SCHEMA) return invalid("Unsupported supplied manifest schema.");
  const source = identity(r.source), target = identity(r.target), operation = parseKnownLineageOperation(r.operation);
  text(r.documentation, KNOWN_LINEAGE_LIMITS.maxDocumentation, true);
  return { schema: KNOWN_LINEAGE_MANIFEST_SCHEMA, source, target, operation, documentation: r.documentation };
}
/** Bounded JSON data only. Never opens paths, follows URLs or evaluates code.
 * Duplicate decoded keys, unsafe numbers and negative zero are refused before
 * closed semantic parsing. Ordinary JSON.parse is not the authority here. */
export function parseKnownLineageJson(bytes: Uint8Array, maximum: number = KNOWN_LINEAGE_LIMITS.maxManifestBytes): unknown {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maximum) return invalid("JSON exceeds its byte bound.");
  let raw: string; try { raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return invalid("JSON is not valid UTF-8."); }
  let at = 0;
  const space = () => { while (at < raw.length && /[\t\n\r ]/.test(raw[at])) at++; };
  function string(): string {
    const start = at++; while (at < raw.length) { const char = raw[at++]; if (char === "\\") { at++; continue; }
      if (char === '"') { try { const parsed: unknown = JSON.parse(raw.slice(start, at)); if (typeof parsed !== "string" || !parsed.isWellFormed()) return invalid("Malformed JSON string."); return parsed; } catch { return invalid("Invalid JSON string."); } } }
    return invalid("Unterminated JSON string.");
  }
  function value(depth: number): unknown {
    if (depth > KNOWN_LINEAGE_LIMITS.maxJsonDepth) return invalid("JSON nesting exceeds its bound."); space();
    if (raw[at] === '"') return string();
    if (raw[at] === "{") {
      at++; space(); const row: Record<string, unknown> = Object.create(null); if (raw[at] === "}") { at++; return row; }
      for (;;) { space(); if (raw[at] !== '"') return invalid("Invalid JSON object key."); const key = string();
        if (Object.hasOwn(row, key)) return invalid("Duplicate decoded JSON key."); space(); if (raw[at++] !== ":") return invalid("Invalid JSON delimiter.");
        row[key] = value(depth + 1); space(); const end = raw[at++]; if (end === "}") return row; if (end !== ",") return invalid("Invalid JSON object terminator."); }
    }
    if (raw[at] === "[") { at++; space(); const rows: unknown[] = []; if (raw[at] === "]") { at++; return rows; }
      for (;;) { rows.push(value(depth + 1)); space(); const end = raw[at++]; if (end === "]") return rows; if (end !== ",") return invalid("Invalid JSON array terminator."); } }
    for (const [token, parsed] of [["true", true], ["false", false], ["null", null]] as const) if (raw.startsWith(token, at)) { at += token.length; return parsed; }
    const token = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?/.exec(raw.slice(at))?.[0];
    if (!token) return invalid("Invalid JSON token."); at += token.length;
    const number = Number(token);
    if (!Number.isFinite(number) || Object.is(number, -0) || Number.isInteger(number) && !Number.isSafeInteger(number)) return invalid("JSON number is nonfinite, negative zero or unsafe.");
    return number;
  }
  const parsed = value(0); space(); if (at !== raw.length) return invalid("Trailing JSON content."); return parsed;
}
export const parseKnownLineageManifestJson = (bytes: Uint8Array): KnownLineageManifest => parseKnownLineageManifest(parseKnownLineageJson(bytes));
export function parseKnownLineageInput(value: unknown): KnownLineageInput {
  const r = forensicRecord(value, ["source", "target", "operation", "manifest", "note", "supersedes"], "Known transformation request");
  const source = parseKnownLineageEndpoint(r.source), target = parseKnownLineageEndpoint(r.target);
  if (source.evidenceId === target.evidenceId) return invalid("Source and target must name distinct acquired evidence records.");
  const operation = r.operation === null ? null : parseKnownLineageOperation(r.operation), manifest = r.manifest === null ? null : parseKnownLineageEndpoint(r.manifest);
  if (manifest !== null && (operation === null || manifest.artifact.byteLength > KNOWN_LINEAGE_LIMITS.maxManifestBytes)) return invalid("A manifest requires a declared operation and bounded JSON artifact.");
  text(r.note, KNOWN_LINEAGE_LIMITS.maxNote, true); if (r.supersedes !== null) forensicId(r.supersedes);
  return { source, target, operation, manifest, note: r.note, supersedes: r.supersedes as string | null };
}
export function knownLineageByteIdentity(source: KnownLineageEndpoint, target: KnownLineageEndpoint): KnownLineageByteIdentity {
  return source.artifact.sha256 === target.artifact.sha256 && source.artifact.byteLength === target.artifact.byteLength ? "SAME_SHA256_AND_LENGTH" : "DIFFERENT_SHA256_OR_LENGTH";
}
export function parseKnownLineageDeclaration(value: unknown): KnownLineageDeclaration {
  const r = forensicRecord(value, ["schema", "caseId", "source", "target", "operation", "manifest", "support", "byteIdentity", "inferences", "note", "supersedes"], "Known transformation declaration");
  if (r.schema !== KNOWN_LINEAGE_SCHEMA) return invalid("Unsupported declaration schema."); forensicId(r.caseId);
  const manifest = r.manifest === null ? null : forensicRecord(r.manifest, ["endpoint", "material"], "Recorded supplied manifest");
  const input = parseKnownLineageInput({ source: r.source, target: r.target, operation: r.operation, manifest: manifest?.endpoint ?? null, note: r.note, supersedes: r.supersedes });
  let recorded: KnownLineageDeclaration["manifest"] = null;
  if (manifest) {
    const endpoint = parseKnownLineageEndpoint(manifest.endpoint), material = parseKnownLineageManifest(manifest.material);
    if (!sameKnownLineageValue(material.operation, input.operation) || !sameKnownLineageValue(material.source, { sha256: input.source.artifact.sha256, byteLength: input.source.artifact.byteLength })
      || !sameKnownLineageValue(material.target, { sha256: input.target.artifact.sha256, byteLength: input.target.artifact.byteLength })) return invalid("Manifest does not bind the exact ordered endpoints and operation.");
    recorded = { endpoint, material };
  }
  const support: KnownLineageSupport = recorded !== null ? "DOCUMENTED_DECLARATION" : input.operation !== null ? "ANALYST_DECLARATION" : "UNKNOWN";
  if (r.support !== support || r.byteIdentity !== knownLineageByteIdentity(input.source, input.target) || !sameKnownLineageValue(r.inferences, KNOWN_LINEAGE_INFERENCES)) return invalid("Declaration support, byte relation or UNKNOWN inferences differ.");
  const declaration: KnownLineageDeclaration = { schema: KNOWN_LINEAGE_SCHEMA, caseId: r.caseId, ...input, manifest: recorded, support, byteIdentity: r.byteIdentity as KnownLineageByteIdentity, inferences: { ...KNOWN_LINEAGE_INFERENCES } };
  if (canonicalForensicJson(declaration).length > KNOWN_LINEAGE_LIMITS.maxDeclarationCharacters) return invalid("Canonical declaration exceeds the retained note bound.");
  return declaration;
}
/** Ordinary unrelated notes remain ordinary notes. A claimed versioned record
 * must pass exact canonical payload/event joins before receiving a typed view. */
export function parseKnownLineageEvent(value: unknown): { event: ForensicAuditEvent; declaration: KnownLineageDeclaration; eventSha256: string } | null {
  const event = parseForensicAudit(value);
  if (!["human-note", "supersession"].includes(event.kind) || typeof event.details.note !== "string") return null;
  let candidate: unknown; try { candidate = JSON.parse(event.details.note); } catch { return null; }
  if (!candidate || typeof candidate !== "object" || (candidate as Record<string, unknown>).schema !== KNOWN_LINEAGE_SCHEMA) return null;
  if (event.details.note.length > KNOWN_LINEAGE_LIMITS.maxDeclarationCharacters) return invalid("Recorded declaration note is oversized.");
  forensicRecord(event.details, ["note", "supersedes"], "Known transformation audit details");
  const declaration = parseKnownLineageDeclaration(parseKnownLineageJson(new TextEncoder().encode(event.details.note), KNOWN_LINEAGE_LIMITS.maxDeclarationCharacters * 4));
  if (event.actor !== "local-analyst" || event.caseId !== declaration.caseId || !sameKnownLineageValue(event.details.supersedes, declaration.supersedes)
    || event.kind !== (declaration.supersedes === null ? "human-note" : "supersession") || event.subjectId !== (declaration.supersedes ?? declaration.caseId)
    || event.details.note !== canonicalForensicJson(declaration)) return invalid("Audit actor, case, subject, canonical text or supersession join differs.");
  return { event, declaration, eventSha256: forensicHash(event) };
}
