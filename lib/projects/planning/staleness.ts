import { createHash } from "node:crypto";
import { canonicalReceiptJson } from "@/lib/receipts/types";
import type { JsonValue } from "@/lib/receipts/types";
import { FILM_PART_READS, filmPartsHeld, isLibraryOverrideRef, libraryOverrideTouches, parseFilmLookPartShas, planningLibraryScope, planningLookPartsKey } from "./library-scope";

/**
 * THE PURE HALF OF THE PLANNING RUNTIME (design §3.1): the shapes, the hashes
 * and staleness. Nothing here reads a database or a clock, so staleness can be
 * tested exhaustively and computed on every read instead of being a stored
 * flag that a writer forgets to clear.
 */

/**
 * A planning refusal written for the artist (P0 #18): a request value this module refuses, a Film stage whose inputs
 * moved, a place selection that changed. A boundary keeps its words; an untyped failure is logged and answered with a
 * fixed sentence. Client-safe, like the rest of this module.
 */
export class PlanningRefusalError extends Error {
  constructor(message: string) { super(message); this.name = "PlanningRefusalError"; }
}

export type PlanningArtifactStatus = "draft" | "accepted" | "rejected" | "superseded";
export type PlanningArtifactOrigin = "brain" | "code" | "vlm" | "artist-edit" | "import";
export type PlanningJobStatus = "queued" | "running" | "done" | "failed" | "cancelled";

/**
 * What a pass read, as `"kind:key" -> content_sha` of the ACCEPTED artifact it
 * was given. Only accepted artifacts are inputs: a draft is a proposal, and a
 * plan built on an unaccepted proposal would go stale the moment the artist
 * picked another one.
 */
export type PlanningInputs = Readonly<Record<string, string>>;

export interface PlanningArtifact {
  readonly id: string;
  readonly projectId: string;
  readonly kind: string;
  readonly key: string;
  readonly version: number;
  readonly schemaVersion: number;
  readonly passVersion: string;
  readonly inputs: PlanningInputs;
  readonly inputsSha: string;
  readonly content: JsonValue;
  readonly contentSha: string;
  readonly findings: readonly JsonValue[];
  readonly metrics: { readonly [key: string]: JsonValue };
  readonly origin: PlanningArtifactOrigin;
  readonly model: string | null;
  readonly roomPassId: string | null;
  readonly planningJobId: string | null;
  readonly status: PlanningArtifactStatus;
  readonly locked: boolean;
  readonly decidedBy: string | null;
  readonly decisionId: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
}

export interface PlanningJob {
  readonly id: string;
  readonly projectId: string;
  readonly stage: string;
  readonly key: string;
  readonly inputsSha: string;
  readonly passVersion: string;
  readonly status: PlanningJobStatus;
  readonly runnerId: string | null;
  readonly heartbeatAt: string | null;
  readonly attempts: number;
  readonly artifactId: string | null;
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** The artist asked for a new take: the runner does not link a version that already answers these inputs. */
  readonly fresh?: boolean;
  /** Exact request-scoped artist guidance; null on jobs queued before guidance was frozen. Never approval. */
  readonly note?: string | null;
  /**
   * The recorded version this pass revises (`planningBaseInput`), by id; null on a pass with none and on every job
   * queued before a correction could name one. Frozen at admission, like the note.
   */
  readonly baseArtifactId?: string | null;
}

export const PLANNING_NOTE_MAX_CHARS = 2000;
const PLANNING_GUIDANCE_KIND = "source.planning-guidance";

/** Keep meaningful request bytes intact; whitespace-only requests carry no guidance. */
export function normalizePlanningNote(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new PlanningRefusalError("note must be a string.");
  if (value.length > PLANNING_NOTE_MAX_CHARS) throw new PlanningRefusalError(`note is longer than ${PLANNING_NOTE_MAX_CHARS} characters.`);
  return value.trim() ? value : null;
}

/** An immutable request source, keyed by scoped content so identical notes can reuse a pass. */
export function planningGuidanceInput(stage: string, key: string, note?: string | null): { readonly ref: string; readonly sha: string; readonly text: string } | null {
  const text = normalizePlanningNote(note);
  if (text === null) return null;
  const sha = planningSha({ version: 1, stage, key, text });
  return { ref: planningInputRef(PLANNING_GUIDANCE_KIND, sha), sha, text };
}

/** No note means exactly the old input map and digest; guidance does not masquerade as an accepted artifact. */
export function planningInputsWithGuidance(inputs: PlanningInputs, stage: string, key: string, note?: string | null): PlanningInputs {
  const guidance = planningGuidanceInput(stage, key, note);
  return guidance ? { ...inputs, [guidance.ref]: guidance.sha } : inputs;
}

/**
 * THE VERSION A CORRECTION REVISES, AS A RECORDED INPUT (Four Seasons take 2, 2026-11-19). A correction is a fresh pass;
 * its only view of the draft it corrected was the note, capped at `PLANNING_NOTE_MAX_CHARS`, and a place or a shot list
 * never fitted, so "keep everything else as it is" pointed at nothing and the planner rewrote from scratch (a cabin
 * "fixed" for one finding came back an interior with a fireplace; a 36-shot list's Fix went from 22 blocks to 30).
 *
 * Recorded as `source.planning-base:<artifact id>` -> that version's content sha: a source, not an accepted upstream,
 * because the version revised is usually a draft and an accepted-artifact ref would read the revision stale (or
 * missing) the moment it was written. A recorded version's content never changes, so the input never goes stale; the
 * pass's own declared inputs carry what the revision was written from. No base means exactly the old input map.
 */
const PLANNING_BASE_KIND = "source.planning-base";

export function planningBaseInput(base: { readonly id: string; readonly contentSha: string } | null | undefined): { readonly ref: string; readonly sha: string } | null {
  if (!base) return null;
  if (!base.id || !isContentSha(base.contentSha)) throw new Error("The version being revised needs its id and content sha.");
  return { ref: planningInputRef(PLANNING_BASE_KIND, base.id), sha: base.contentSha };
}

/** Whether a recorded input names a version being revised. */
export function isPlanningBaseRef(ref: string): boolean {
  return ref.startsWith(`${PLANNING_BASE_KIND}:`);
}

/** The inputs with the version being revised recorded; without one, the very same map (and digest). */
export function planningInputsWithBase(inputs: PlanningInputs, base: { readonly id: string; readonly contentSha: string } | null | undefined): PlanningInputs {
  const input = planningBaseInput(base);
  return input ? { ...inputs, [input.ref]: input.sha } : inputs;
}

/** `kind:key`. The kind never contains a colon; the key may. */
export function planningInputRef(kind: string, key = ""): string {
  if (!kind || kind.includes(":")) throw new Error(`A planning kind may not be empty or contain ":" (${JSON.stringify(kind)}).`);
  return `${kind}:${key}`;
}

export function parsePlanningInputRef(ref: string): { kind: string; key: string } | null {
  const colon = ref.indexOf(":");
  if (colon <= 0) return null;
  return { kind: ref.slice(0, colon), key: ref.slice(colon + 1) };
}

const SHA256 = /^[0-9a-f]{64}$/;

export function isContentSha(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}

/**
 * Strict JSON: plain objects, arrays, strings, booleans, null and FINITE
 * numbers. `JSON.stringify` would quietly turn NaN into null and drop an
 * undefined field, and the content sha would then describe something other
 * than what the pass returned.
 */
export function planningJsonValue(value: unknown, label = "content"): JsonValue {
  const visit = (node: unknown, at: string, depth: number): JsonValue => {
    if (depth > 64) throw new PlanningRefusalError(`${label} nests deeper than 64 levels at ${at}.`);
    if (node === null || typeof node === "string" || typeof node === "boolean") return node;
    if (typeof node === "number") {
      if (!Number.isFinite(node)) throw new PlanningRefusalError(`${label} holds a non-finite number at ${at}.`);
      return node;
    }
    if (Array.isArray(node)) return node.map((item, index) => visit(item, `${at}[${index}]`, depth + 1));
    if (typeof node === "object" && Object.getPrototypeOf(node) === Object.prototype) {
      const out: { [key: string]: JsonValue } = {};
      for (const [key, item] of Object.entries(node as Record<string, unknown>)) {
        out[key] = visit(item, `${at}.${key}`, depth + 1);
      }
      return out;
    }
    throw new PlanningRefusalError(`${label} is not JSON at ${at} (${node === undefined ? "undefined" : typeof node}).`);
  };
  return visit(value, "$", 0);
}

/** Key-order-independent JSON text: the bytes every planning sha is taken over. */
export function planningCanonicalJson(value: JsonValue): string {
  return canonicalReceiptJson(value);
}

export function planningSha(value: JsonValue): string {
  return createHash("sha256").update(planningCanonicalJson(value)).digest("hex");
}

/** The identity of what a pass was given: the sha of its canonical input map. */
export function planningInputsSha(inputs: PlanningInputs): string {
  return planningSha({ ...inputs });
}

export interface PlanningStaleReason {
  /** The recorded input, `kind:key`. */
  readonly input: string;
  readonly reason: "changed" | "missing";
  /** The content sha the artifact was made from. */
  readonly recorded: string;
  /** The current accepted content sha, or null when nothing is accepted any more. */
  readonly current: string | null;
}

export interface PlanningStaleness {
  readonly stale: boolean;
  readonly reasons: readonly PlanningStaleReason[];
}

/**
 * AN INPUT A PASS RECORDS NOW THAT ITS OLDER ARTIFACTS DID NOT, and what those
 * older ones read in its place. The look and presence record who the piece may
 * cast (`source.castable`, sources.ts) since 2026-09-25; one made before cast
 * from the whole library, which is exactly what `source.cast` recorded. So an
 * older look or presence is held to `source.castable` as if it had recorded the
 * library's sha there: turning the library off stales it too, as it stales one
 * made today, and nothing else about it moves (the value is the same while the
 * library is on).
 */
const IMPLIED_INPUTS: readonly {
  /** The kinds that read it: the look and presence (`DIRECTOR_KINDS.look`, `DIRECTOR_KINDS.presence`). */
  readonly kinds: readonly string[];
  readonly input: string;
  /** The recorded input an older artifact read in its place. */
  readonly standsIn: string;
}[] = Object.freeze([
  { kinds: Object.freeze(["look", "design.presence"]), input: "source.castable:", standsIn: "source.cast:" },
]);

/** The kinds an implied input is held for, and what it stands in for: for the test that keeps these in line with the stages. */
export function planningImpliedInputs(): readonly { readonly kinds: readonly string[]; readonly input: string; readonly standsIn: string }[] {
  return IMPLIED_INPUTS;
}

/**
 * AN INPUT A PASS RECORDS NOW THAT ITS OLDER ARTIFACTS DID NOT, AND THAT
 * NOTHING STOOD IN FOR: they read none of it. The Film look records the
 * artist's library picks (`source.library-picks:`, 2026-11-16); a look made
 * before picks existed read no picks, which is exactly the digest of an empty
 * pick list. So an older look is held to that empty digest: it stays fresh
 * while the artist has picked nothing, and goes stale the moment they pick a
 * place or a character it never knew about -- which is the point of picking.
 * Distinct from `IMPLIED_INPUTS`, whose stand-in was recorded.
 */
const ABSENT_INPUTS: readonly {
  readonly kinds: readonly string[];
  readonly input: string;
  /** What an artifact that did not record `input` read in its place. */
  readonly digest: JsonValue;
}[] = Object.freeze([
  { kinds: Object.freeze(["film.look"]), input: "source.library-picks:",
    digest: Object.freeze({ version: 1, locations: Object.freeze([]), characters: Object.freeze([]),
      missing: Object.freeze({ locationIds: Object.freeze([]), characterIds: Object.freeze([]) }) }) as unknown as JsonValue },
]);

/** The digest an artifact of `kind` that never recorded `input` is held to; throws for a pair that has none. */
export function planningAbsentInputDigest(kind: string, input: string): JsonValue {
  const rule = ABSENT_INPUTS.find((entry) => entry.input === input && entry.kinds.includes(kind));
  if (!rule) throw new Error(`No absent-input rule holds ${kind} to ${input}.`);
  return structuredClone(rule.digest) as JsonValue;
}

/**
 * What an artifact recorded for `input`, or what it is held to having read
 * when it predates that input (`ABSENT_INPUTS`); undefined when neither. The
 * one reading of a recorded input for code that compares it with a current
 * declaration (`currentFilmStageContext`), so it agrees with staleness.
 */
export function planningRecordedInput(artifact: { readonly inputs: PlanningInputs; readonly kind?: string }, input: string): string | undefined {
  if (Object.hasOwn(artifact.inputs, input)) return artifact.inputs[input];
  const rule = artifact.kind === undefined ? undefined : ABSENT_INPUTS.find((entry) => entry.input === input && entry.kinds.includes(artifact.kind!));
  return rule ? planningSha(rule.digest) : undefined;
}

/**
 * STALE means an input the artifact recorded no longer matches the CURRENT
 * accepted artifact of that `kind:key`: it changed (a new version was
 * accepted, or the artist edited it), or nothing is accepted there any more.
 * An older artifact is also held to an input its pass records now, through
 * what it read in its place (`IMPLIED_INPUTS`), or through having read none of
 * it (`ABSENT_INPUTS`).
 *
 * PRECISE, NOT COARSE, FOR THE FILM'S LIBRARY (2026-11-16, library-scope.ts):
 * a swap or removal in Your world (`source.library-override:`) counts only for
 * a version that binds the changed record or its replacement, whether or not
 * it recorded the override (one that predates it read "no override"); and a
 * later Film stage is held to the accepted look (and the props to the cast
 * design) only through the parts it reads, judged from the versions' stored
 * content by the parts carried in `currentAccepted` (sources-server.ts). A map
 * without those entries reads the exact rule. Nothing recorded is rewritten.
 *
 * `currentAccepted` maps `kind:key` to the accepted content sha. Pure: the
 * caller reads the accepted set once and asks about as many artifacts as it
 * likes. Locking does not enter into it — a locked artifact whose upstream
 * moved IS stale, and says so; the lock only means nothing overwrites it.
 */
export function planningArtifactStaleness(
  artifact: PlanningStalenessSubject,
  currentAccepted: ReadonlyMap<string, string>,
): PlanningStaleness {
  const reasons: PlanningStaleReason[] = [];
  const own = artifact.kind !== undefined ? `${artifact.kind}:${artifact.key ?? ""}` : null;
  const scope = planningLibraryScope(artifact.kind, artifact.content);
  for (const input of Object.keys(artifact.inputs).sort()) {
    const recorded = artifact.inputs[input];
    const current = currentAccepted.get(input) ?? null;
    /* A library override counts only where this version binds the changed record or its replacement (library-scope.ts). */
    if (isLibraryOverrideRef(input)) {
      if (!scope || !libraryOverrideTouches(scope, input)) continue;
      if (current === null) reasons.push({ input, reason: "missing", recorded, current });
      else if (current !== recorded) reasons.push({ input, reason: "changed", recorded, current });
      continue;
    }
    /* A later stage reads only some parts of the look: a look that differs only in parts it does not read leaves it current. */
    if (current !== null && current !== recorded && planningLookPartsEqual(artifact, input, recorded, current, currentAccepted)) continue;
    /*
     * A REVISION IS NOT STALE AGAINST ITSELF. A pass that rewrites its own
     * kind (the text revision rewrites a section's shots, design §3.4 S21)
     * records the version it revised as an input; once the revision is the
     * accepted version, that input's current value IS this artifact, which
     * replaced what it revised rather than going stale behind it. A draft
     * revision still goes stale when a different version is accepted.
     */
    if (input === own && current !== null && current === artifact.contentSha) continue;
    if (current === null) reasons.push({ input, reason: "missing", recorded, current });
    else if (current !== recorded) reasons.push({ input, reason: "changed", recorded, current });
  }
  for (const implied of IMPLIED_INPUTS) {
    if (artifact.kind === undefined || !implied.kinds.includes(artifact.kind)) continue;
    if (Object.hasOwn(artifact.inputs, implied.input) || !Object.hasOwn(artifact.inputs, implied.standsIn)) continue;
    const recorded = artifact.inputs[implied.standsIn];
    const current = currentAccepted.get(implied.input) ?? null;
    if (current !== null && current !== recorded) reasons.push({ input: implied.input, reason: "changed", recorded, current });
  }
  for (const absent of ABSENT_INPUTS) {
    if (artifact.kind === undefined || !absent.kinds.includes(artifact.kind) || Object.hasOwn(artifact.inputs, absent.input)) continue;
    const recorded = planningSha(absent.digest);
    const current = currentAccepted.get(absent.input) ?? null;
    if (current !== null && current !== recorded) reasons.push({ input: absent.input, reason: "changed", recorded, current });
  }
  /*
   * A SWAP OR REMOVAL THIS VERSION NEVER SAW. A version made before the
   * override read the library without it, which is exactly "no override"; it
   * goes out of date on it only when it binds the changed record (an old
   * version is read this way too, so nothing it recorded is rewritten).
   */
  if (scope) {
    for (const input of [...currentAccepted.keys()].filter(isLibraryOverrideRef).sort()) {
      if (Object.hasOwn(artifact.inputs, input) || !libraryOverrideTouches(scope, input)) continue;
      reasons.push({ input, reason: "changed", recorded: PLANNING_NO_OVERRIDE_SHA, current: currentAccepted.get(input)! });
    }
  }
  return { stale: reasons.length > 0, reasons };
}

/** What a version that never recorded a library override is held to having read for it: no override. */
export const PLANNING_NO_OVERRIDE_SHA = planningSha({ version: 1, override: "none" });

/** What staleness reads from a version: its recorded inputs and, for the library rules, its kind, key and content. */
export interface PlanningStalenessSubject {
  readonly inputs: PlanningInputs;
  readonly kind?: string;
  readonly key?: string;
  readonly contentSha?: string;
  /** The version's content: what it binds from the library (`planningLibraryScope`). Absent reads as binding nothing. */
  readonly content?: JsonValue;
}

/**
 * Whether a version that recorded look `recorded` reads the same parts from
 * look `current` (`filmPartsHeld`). The parts' shas ride in the current
 * inputs under `planningLookPartsKey` (sources-server.ts); a map without them
 * holds nothing, so a caller that builds its own map reads the old exact rule.
 */
function planningLookPartsEqual(artifact: PlanningStalenessSubject, input: string, recorded: string, current: string, currentAccepted: ReadonlyMap<string, string>): boolean {
  if (!Object.hasOwn(FILM_PART_READS, input)) return false;
  return filmPartsHeld(input, artifact.kind, artifact.key, parseFilmLookPartShas(currentAccepted.get(planningLookPartsKey(input, recorded))),
    parseFilmLookPartShas(currentAccepted.get(planningLookPartsKey(input, current))));
}

/**
 * THE ONE READING OF "THIS VERSION WAS MADE FROM THAT INPUT" for code that
 * compares a recorded input with a current one outside staleness (a decision
 * on an older version, a later pass's lineage check, a projection's guard), so
 * it agrees with staleness: the exact sha, a look that differs only in parts
 * this kind does not read, an override that does not touch what it binds, or
 * what it is held to having read when it predates the input.
 */
export function planningInputHeld(artifact: PlanningStalenessSubject, input: string, sha: string, currentAccepted: ReadonlyMap<string, string>): boolean {
  if (isLibraryOverrideRef(input)) {
    const scope = planningLibraryScope(artifact.kind, artifact.content);
    if (!scope || !libraryOverrideTouches(scope, input)) return true;
    return Object.hasOwn(artifact.inputs, input) && artifact.inputs[input] === sha;
  }
  if (Object.hasOwn(artifact.inputs, input)) {
    const recorded = artifact.inputs[input];
    return recorded === sha || planningLookPartsEqual(artifact, input, recorded, sha, currentAccepted);
  }
  return planningRecordedInput(artifact, input) === sha;
}

/** Plain-language line for one reason, for the stage table and refusals. */
export function describePlanningStaleReason(reason: PlanningStaleReason): string {
  return reason.reason === "missing"
    ? `${reason.input} has no accepted version any more`
    : `${reason.input} changed since this was made (${reason.recorded.slice(0, 12)} -> ${reason.current?.slice(0, 12)})`;
}
