/**
 * THE STUDIO EVIDENCE CONTRACT (#290 P1, docs/DIRECTOR_FOUNDATION.md "Design" 1).
 *
 * A statement that something was requested, proposed, accepted, queued, running, completed, failed or cancelled, or is
 * current, superseded or observed, is built by server code from canonical records. This file says what such a record
 * looks like once it is read (`EvidenceItem`), how one is decoded strictly at a boundary, how its scope is checked, and
 * which evidence each class of statement needs (`CLAIM_BASIS`, `evidenceSupports`).
 *
 * DOMAIN-NEUTRAL AND PURE. It imports nothing: no Film, Director, model, store, scheduler or filesystem code, no clock
 * and no hashing. Ids are canonical strings built from the item's own identity. A domain adapter (for the Director,
 * `lib/director/evidence-view.ts`) projects its owners' records into items; this file never reads one.
 *
 * Missing, unread, stale, superseded and conflicting are distinct standings. A missing or empty scope never means "all":
 * it matches nothing. A sha is a 64-hex digest the owner recorded or null, never one made up here. Model-origin evidence
 * can never support an acceptance or an execution claim.
 */

export const EVIDENCE_SCHEMA = "studio-evidence-v1" as const;

/** What the evidence IS: the artist's intent, a proposal, a decision, recorded state, an execution record, an observation, a derived assertion or a hypothesis. */
export const EVIDENCE_KINDS = Object.freeze(["intent", "proposal", "decision", "state", "execution", "observation", "derived", "hypothesis"] as const);
export type EvidenceKind = typeof EVIDENCE_KINDS[number];
/** How the evidence stands as read. `unread` (the read failed or was not made) and `missing` (read, and absent) are never "none". */
export const EVIDENCE_STANDINGS = Object.freeze(["current", "superseded", "stale", "missing", "unread", "conflicting", "unverified"] as const);
export type EvidenceStanding = typeof EVIDENCE_STANDINGS[number];
/** Who produced what the record holds, from the owner's own metadata; never a caller's claim. */
export const EVIDENCE_ORIGINS = Object.freeze(["human", "model", "system", "synthetic", "shadow"] as const);
export type EvidenceOrigin = typeof EVIDENCE_ORIGINS[number];

export interface EvidenceScope { readonly domain: string; readonly containerId: string }
export interface EvidenceEntity { readonly kind: string; readonly id: string; readonly version: number | null }
export interface EvidenceSource {
  /** The owner that holds the record ("planning_artifacts", "director_ledger:request", …). */
  readonly owner: string;
  /** The record's id within its owner. */
  readonly ref: string;
  readonly revision: number | null;
  /** A 64-hex sha-256 the owner recorded; null when it keeps none. Never manufactured. */
  readonly sha256: string | null;
}
export interface EvidenceDerivation { readonly algorithm: string; readonly parents: readonly string[] }
export type EvidencePayloadValue = string | number | boolean | null;

export interface EvidenceItem {
  readonly schema: typeof EVIDENCE_SCHEMA;
  readonly id: string;
  readonly scope: EvidenceScope;
  readonly entity: EvidenceEntity;
  readonly kind: EvidenceKind;
  readonly standing: EvidenceStanding;
  readonly origin: EvidenceOrigin;
  /** Who acted, in the owner's words ("artist", "agent", "autopilot"); null when the owner records none. */
  readonly actor: string | null;
  readonly source: EvidenceSource;
  /** When the owner was read (ISO); null when not recorded. */
  readonly readAt: string | null;
  /** When what the record says took effect (ISO): a decision's time, a job's last update; null when not recorded. */
  readonly effectiveAt: string | null;
  readonly derivation: EvidenceDerivation | null;
  /** A bounded typed payload: at most `EVIDENCE_PAYLOAD_MAX_KEYS` keys, strings of at most `EVIDENCE_PAYLOAD_MAX_CHARS`. */
  readonly payload: Readonly<Record<string, EvidencePayloadValue>>;
}

export const EVIDENCE_PAYLOAD_MAX_KEYS = 16;
export const EVIDENCE_PAYLOAD_MAX_CHARS = 240;
/** Every identity string (scope, entity, source, actor) is bounded too. */
export const EVIDENCE_NAME_MAX_CHARS = 200;
const SHA = /^[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

/** An owner's recorded sha as evidence: the 64-hex digest it is, or null. Never derived or padded. */
export function evidenceSha(value: unknown): string | null {
  return typeof value === "string" && SHA.test(value) ? value : null;
}
/** An owner's recorded time as an ISO instant, or null when it is absent or not a time. Reads no clock. */
export function evidenceTime(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (ISO.test(value)) return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

/* ── identity ───────────────────────────────────────────────────────────────────────────────────────────────────── */

const part = (value: string) => encodeURIComponent(value);
const numbered = (value: number | null) => value === null ? "-" : String(value);
/**
 * A deterministic, canonical id: the scope, the entity and its version, the kind, and the source and its revision, each
 * part escaped so no delimiter can be forged inside a name. The same identity always gives the same id.
 */
export function evidenceId(input: { readonly scope: EvidenceScope; readonly entity: EvidenceEntity; readonly kind: EvidenceKind; readonly source: Pick<EvidenceSource, "owner" | "ref" | "revision"> }): string {
  const { scope, entity, kind, source } = input;
  return `ev1:${part(scope.domain)}/${part(scope.containerId)}/${part(entity.kind)}/${part(entity.id)}@${numbered(entity.version)}/${kind}/${part(source.owner)}/${part(source.ref)}@${numbered(source.revision)}`;
}

/* ── strict decoding ────────────────────────────────────────────────────────────────────────────────────────────── */

/** Why a value is not an evidence item. Finite and versioned with the schema. */
export const EVIDENCE_REJECTIONS = Object.freeze(["not-object", "schema", "scope", "entity", "kind", "standing", "origin", "actor", "source", "sha256",
  "time", "derivation", "payload-shape", "payload-overflow", "payload-value", "id"] as const);
export type EvidenceRejection = typeof EVIDENCE_REJECTIONS[number];
export type EvidenceDecoded = { readonly ok: true; readonly item: EvidenceItem } | { readonly ok: false; readonly reason: EvidenceRejection };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const name = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= EVIDENCE_NAME_MAX_CHARS;
const version = (value: unknown): value is number | null => value === null || typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const time = (value: unknown): value is string | null => value === null || typeof value === "string" && ISO.test(value) && !Number.isNaN(Date.parse(value));
const member = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);

/**
 * A value read at a boundary (a stored message, a request), decoded strictly: every field present and of its type, the
 * scope named, the kind, standing and origin known, a sha 64-hex or null, the payload within its bounds, and the id the
 * one its identity gives. Anything else is refused with its reason; nothing is defaulted.
 */
export function decodeEvidenceItem(value: unknown): EvidenceDecoded {
  const fail = (reason: EvidenceRejection): EvidenceDecoded => ({ ok: false, reason });
  if (!record(value)) return fail("not-object");
  if (value.schema !== EVIDENCE_SCHEMA) return fail("schema");
  const scope = value.scope, entity = value.entity, source = value.source, derivation = value.derivation, payload = value.payload;
  if (!record(scope) || !name(scope.domain) || !name(scope.containerId)) return fail("scope");
  if (!record(entity) || !name(entity.kind) || !name(entity.id) || !version(entity.version)) return fail("entity");
  if (!member(EVIDENCE_KINDS, value.kind)) return fail("kind");
  if (!member(EVIDENCE_STANDINGS, value.standing)) return fail("standing");
  if (!member(EVIDENCE_ORIGINS, value.origin)) return fail("origin");
  if (value.actor !== null && !name(value.actor)) return fail("actor");
  if (!record(source) || !name(source.owner) || !name(source.ref) || !version(source.revision)) return fail("source");
  if (source.sha256 !== null && (typeof source.sha256 !== "string" || !SHA.test(source.sha256))) return fail("sha256");
  if (!time(value.readAt) || !time(value.effectiveAt)) return fail("time");
  if (derivation !== null && (!record(derivation) || !name(derivation.algorithm) || !Array.isArray(derivation.parents)
    || derivation.parents.length > EVIDENCE_PAYLOAD_MAX_KEYS || !derivation.parents.every(row => typeof row === "string" && row.length > 0 && row.length <= 1024))) return fail("derivation");
  if (!record(payload)) return fail("payload-shape");
  const entries = Object.entries(payload);
  if (entries.length > EVIDENCE_PAYLOAD_MAX_KEYS) return fail("payload-overflow");
  for (const [key, row] of entries) {
    if (!name(key)) return fail("payload-value");
    if (typeof row === "string" ? row.length > EVIDENCE_PAYLOAD_MAX_CHARS : !(row === null || typeof row === "boolean" || typeof row === "number" && Number.isFinite(row))) return fail("payload-value");
  }
  const item: EvidenceItem = {
    schema: EVIDENCE_SCHEMA, id: "",
    scope: { domain: scope.domain, containerId: scope.containerId },
    entity: { kind: entity.kind, id: entity.id, version: entity.version },
    kind: value.kind, standing: value.standing, origin: value.origin, actor: value.actor as string | null,
    source: { owner: source.owner, ref: source.ref, revision: source.revision, sha256: source.sha256 as string | null },
    readAt: value.readAt, effectiveAt: value.effectiveAt,
    derivation: derivation === null ? null : { algorithm: (derivation as Record<string, unknown>).algorithm as string, parents: [...(derivation as { parents: string[] }).parents] },
    payload: Object.fromEntries(entries) as Record<string, EvidencePayloadValue>,
  };
  const id = evidenceId(item);
  if (value.id !== id) return fail("id");
  return { ok: true, item: { ...item, id } };
}

/** The fields an adapter supplies; `schema` and `id` are the contract's. */
export type EvidenceItemInput = Omit<EvidenceItem, "schema" | "id" | "derivation" | "actor" | "readAt" | "effectiveAt" | "payload"> & {
  readonly actor?: string | null; readonly readAt?: string | null; readonly effectiveAt?: string | null; readonly derivation?: EvidenceDerivation | null;
  readonly payload?: Readonly<Record<string, EvidencePayloadValue | undefined>>;
};
export class EvidenceContractError extends Error {
  readonly reason: EvidenceRejection;
  constructor(reason: EvidenceRejection) { super(`Evidence item refused: ${reason}.`); this.name = "EvidenceContractError"; this.reason = reason; }
}
/**
 * An item built by an adapter, through the same strict decoder. A payload string longer than its bound is cut (marked
 * with "…"), and an undefined payload value dropped; everything else that does not decode is refused with its reason.
 */
export function evidenceItem(input: EvidenceItemInput): EvidenceItem {
  const payload = Object.fromEntries(Object.entries(input.payload ?? {}).filter(([, row]) => row !== undefined)
    .map(([key, row]) => [key, typeof row === "string" && row.length > EVIDENCE_PAYLOAD_MAX_CHARS ? `${row.slice(0, EVIDENCE_PAYLOAD_MAX_CHARS - 1)}…` : row]));
  const draft = { schema: EVIDENCE_SCHEMA, ...input, actor: input.actor ?? null, readAt: input.readAt ?? null, effectiveAt: input.effectiveAt ?? null,
    derivation: input.derivation ?? null, payload };
  const decoded = decodeEvidenceItem({ ...draft, id: evidenceId(draft) });
  if (!decoded.ok) throw new EvidenceContractError(decoded.reason);
  return decoded.item;
}

/* ── scope ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Exact domain and container. A missing or empty scope on either side matches nothing; there is no wildcard. */
export function inScope(item: Pick<EvidenceItem, "scope"> | null | undefined, scope: EvidenceScope | null | undefined): boolean {
  const a = item?.scope, b = scope;
  return !!a && !!b && name(a.domain) && name(a.containerId) && name(b.domain) && name(b.containerId)
    && a.domain === b.domain && a.containerId === b.containerId;
}

/* ── claims ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

export const CLAIM_CLASSES = Object.freeze(["requested", "proposed", "accepted", "queued", "running", "completed", "failed", "cancelled", "current",
  "superseded", "observed", "unchanged", "unknown"] as const);
export type ClaimClass = typeof CLAIM_CLASSES[number];

export interface ClaimRule {
  readonly kinds: readonly EvidenceKind[];
  readonly origins: readonly EvidenceOrigin[];
  readonly standings: readonly EvidenceStanding[];
  /** The payload's `status` must equal this, when set. */
  readonly status?: string;
}
const EXECUTION = (status: string): ClaimRule => ({ kinds: ["execution"], origins: ["system"], standings: ["current"], status });
/**
 * WHAT EACH CLAIM NEEDS. Acceptance is a human decision (a superseded one is history and is said as history). Every
 * execution claim is the system's own record with exactly that status. Synthetic and shadow evidence supports nothing,
 * and model-origin evidence supports no acceptance, execution or "nothing changed" claim.
 */
export const CLAIM_BASIS: Readonly<Record<ClaimClass, ClaimRule>> = Object.freeze({
  requested: { kinds: ["intent"], origins: ["human"], standings: ["current"] },
  proposed: { kinds: ["proposal"], origins: ["model", "human", "system"], standings: ["current"] },
  accepted: { kinds: ["decision"], origins: ["human"], standings: ["current", "superseded", "stale"] },
  queued: EXECUTION("queued"),
  running: EXECUTION("running"),
  completed: EXECUTION("completed"),
  failed: EXECUTION("failed"),
  cancelled: EXECUTION("cancelled"),
  current: { kinds: ["state", "decision"], origins: ["human", "system"], standings: ["current"] },
  superseded: { kinds: ["state", "decision", "proposal"], origins: ["human", "system", "model"], standings: ["superseded"] },
  observed: { kinds: ["observation"], origins: ["system", "human"], standings: ["current", "stale"] },
  /* The turn's own record ("none"), or a comparison the system derived from two of its reads (records equal before and after). */
  unchanged: { kinds: ["execution", "derived"], origins: ["system"], standings: ["current"], status: "none" },
  unknown: { kinds: EVIDENCE_KINDS, origins: ["human", "system", "model"], standings: ["unread", "missing"] },
});

export const EVIDENCE_SUPPORT_FAILURES = Object.freeze(["unknown-claim", "out-of-scope", "no-entity", "conflicting", "kind", "origin", "standing", "status"] as const);
export type EvidenceSupportFailure = typeof EVIDENCE_SUPPORT_FAILURES[number];
export type EvidenceSupport = { readonly ok: true; readonly basis: readonly EvidenceItem[] } | { readonly ok: false; readonly reason: EvidenceSupportFailure };

/**
 * Does this evidence support the claim, in this scope, about this entity (when one is named: its kind and id, and its
 * version unless the subject's is null)? Only items in scope are read. A conflicting item about the subject refuses any
 * claim but `unknown`. The failure named is the furthest any item got through the rule, so it says what is missing.
 */
export function evidenceSupports(claim: ClaimClass, items: readonly EvidenceItem[], scope: EvidenceScope | null | undefined,
  entity?: { readonly kind: string; readonly id: string; readonly version?: number | null } | null): EvidenceSupport {
  const rule = (CLAIM_BASIS as Record<string, ClaimRule | undefined>)[claim];
  if (!rule || !Object.hasOwn(CLAIM_BASIS, claim)) return { ok: false, reason: "unknown-claim" };
  const scoped = items.filter(item => inScope(item, scope));
  if (!scoped.length) return { ok: false, reason: "out-of-scope" };
  const about = entity ? scoped.filter(item => item.entity.kind === entity.kind && item.entity.id === entity.id
    && (entity.version === undefined || entity.version === null || item.entity.version === entity.version)) : scoped;
  if (!about.length) return { ok: false, reason: "no-entity" };
  if (claim !== "unknown" && about.some(item => item.standing === "conflicting")) return { ok: false, reason: "conflicting" };
  const steps: [EvidenceSupportFailure, (item: EvidenceItem) => boolean][] = [
    ["kind", item => rule.kinds.includes(item.kind)],
    ["origin", item => rule.origins.includes(item.origin)],
    ["standing", item => rule.standings.includes(item.standing)],
    ["status", item => rule.status === undefined || item.payload.status === rule.status],
  ];
  let furthest = 0;
  const basis = about.filter(item => {
    const passed = steps.findIndex(([, check]) => !check(item));
    if (passed === -1) return true;
    furthest = Math.max(furthest, passed);
    return false;
  });
  return basis.length ? { ok: true, basis } : { ok: false, reason: steps[furthest][0] };
}
