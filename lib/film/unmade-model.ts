import { filmAttributeSpans, type FilmSpanSource } from "@/lib/film/thread-spans";
import type { FilmThreadText } from "@/lib/film/thread-model";

/**
 * THE UNMADE: the pure half (Visualize v2, row 4). Client-safe.
 *
 * A tree rooted on the made film that grows past it into everything the
 * Director wrote and did not make, for one project: the pitches not chosen,
 * the answers a stage refused (with the refusal, verbatim, and what the repair
 * turn changed), the calls cut off (how much reasoning, where it stopped), the
 * versions written and later replaced or never accepted, the answers a pass
 * wrote and did not keep, and what a pass recorded dropping.
 *
 * Every branch says HOW it hangs where it hangs, and nothing more:
 *
 *   record      a record names it: the made record's room pass, a version of
 *               the same kind and key, the look's `chosen`, the board's
 *               `chosenOptionId`, a pass's own `dropped` list
 *   sha         two sha256 values are equal: a failed pass asked the
 *               byte-identical first prompt as the pass that made the record
 *   exact text  the words are the same words, verbatim: the answer a record
 *               was kept from holds its strings, a slot's words are the made
 *               slot's words
 *   position    the stage kit writes one attempt row per call, in call order;
 *               used only when every row's outcome agrees with its call's
 *               record, and said so
 *   none        not found: drawn where the record puts it (by its pass name),
 *               never attached by likeness
 *
 * and, apart from how, whether the link HOLDS: a sha link whose two sides
 * differ ("sha differs") is broken and drawn in the danger tone, never in the
 * colour of a match.
 *
 * Nothing here says why the Director did anything, and a refused answer is not
 * a worse one: the kit kept answers by counting findings (fewest blocks, then
 * fewest gates, the later on a tie) and the look's pitch was chosen by a person.
 *
 * Sizes are the records' own: UTF-8 bytes of the recorded answer and
 * reasoning text, the reasoning tokens the brain reported, the call's
 * milliseconds. The reasoning's WORDS never enter this view: it carries their
 * size, and the words are fetched one call at a time, on expand, from the
 * same route (`?call=`); nothing here is an export.
 *
 * The server (unmade-view-server.ts) reads the records into an
 * `UnmadeEvidence`; `composeFilmUnmade` turns it into the tree. The selftest
 * (`filmUnmadeSelftest`) runs a fixture intact and tampered.
 */

/* ------------------------------------------------------------- evidence -- */

export interface UnmadeAttemptRow {
  readonly page: number;
  readonly attempt: number;
  readonly repair: number | null;
  readonly outcome: string;
  readonly error: string | null;
  readonly findings: number | null;
  readonly retakeAsked: boolean | null;
}

export interface UnmadeCallEvidence {
  /** The room_passes row id: what `?call=` fetches. */
  readonly id: string;
  readonly callIndex: number;
  readonly ms: number;
  /** sha256 of the prompt messages as the row records them. */
  readonly promptSha256: string | null;
  readonly promptChars: number;
  /** The recorded answer, read with the stage kit's own JSON extractor; null when the call recorded none. */
  readonly answer: { readonly bytes: number; readonly chars: number; readonly json: unknown; readonly jsonError: string | null } | null;
  readonly error: string | null;
  readonly finishReason: string | null;
  /** "length" or "no-done" when the answer stopped short. */
  readonly truncated: string | null;
  /** The size of the model's own reasoning; never its words. */
  readonly reasoning: { readonly bytes: number; readonly chars: number; readonly tokens: number | null } | null;
  readonly model: string | null;
}

export interface UnmadePassEvidence {
  readonly id: string;
  /** The room pass name ("pitches", "shots", "bible"). */
  readonly name: string;
  /** When the pass finished: every call of a pass is written then. */
  readonly endedAt: string;
  readonly status: string;
  readonly summary: string | null;
  /** The stage kit's attempt rows (result_json.attempts), or null for a pass that writes none. */
  readonly attempts: readonly UnmadeAttemptRow[] | null;
  readonly dropped: readonly { readonly what: string; readonly reason: string }[];
  /** A treatment card pass's logline, as its result recorded it. */
  readonly resultLogline: string | null;
  readonly calls: readonly UnmadeCallEvidence[];
}

export interface UnmadeRecordEvidence {
  readonly id: string;
  readonly kind: string;
  readonly key: string;
  readonly version: number;
  readonly status: string;
  readonly passVersion: string;
  readonly roomPassId: string | null;
  readonly decidedBy: string | null;
  readonly decisionId: string | null;
  readonly createdAt: string;
  readonly contentSha256: string;
  /** The content re-hashed now (planningSha). */
  readonly contentShaNow: string | null;
  readonly content: unknown;
  readonly findings: number;
  /** The look only: sha of its pitches alone, so a choice's copy can be told from new pitches. */
  readonly pitchesSha256: string | null;
  /** What the pass that wrote it read: `kind:key` -> the content sha of the accepted record it was given. */
  readonly inputs: Readonly<Record<string, string>>;
}

export interface UnmadeJobEvidence {
  readonly id: string;
  readonly stage: string;
  readonly key: string;
  readonly status: string;
  readonly error: string | null;
  readonly artifactId: string | null;
}

export interface UnmadeShotEvidence {
  readonly id: string;
  readonly index: number;
  /** Its number as the artist reads it (`shotNumber`): its place in the film, not the stored key. Optional so older fixtures still parse. */
  readonly number?: number;
  readonly label: string;
  readonly planArtifactId: string | null;
  readonly slot: number | null;
  /** The panel's plan.composedSha256, and the sha of the plan row's composed words for that slot, hashed now. */
  readonly composedSha256: string | null;
  readonly composedNowSha256: string | null;
  readonly cutIndex: number | null;
}

export interface UnmadeBoardEvidence {
  readonly treatmentCardLogline: string | null;
  readonly directions: { readonly chosenOptionId: string | null; readonly options: readonly { readonly id: string; readonly letter: string; readonly title: string; readonly logline: string }[] } | null;
  /** The project's bible entries, each naming the pass that read it. */
  readonly bible: readonly { readonly passId: string; readonly title: string }[];
}

export interface UnmadeEvidence {
  readonly projectId: string;
  readonly name: string;
  readonly film: { readonly shots: number; readonly seconds: number; readonly exported: boolean };
  readonly passes: readonly UnmadePassEvidence[];
  readonly records: readonly UnmadeRecordEvidence[];
  readonly jobs: readonly UnmadeJobEvidence[];
  readonly shots: readonly UnmadeShotEvidence[];
  readonly board: UnmadeBoardEvidence;
}

/* ----------------------------------------------------------------- view -- */

export type UnmadeFate =
  | "made"
  | "not-chosen"
  | "replaced"
  | "never-accepted"
  | "not-kept"
  | "refused"
  | "cut"
  | "error"
  | "dropped"
  | "beside"
  /** A writers' room pass whose result the project does not hold, and nothing holds another pass's in its place (the Bible entry, the board's card). */
  | "unheld";

export type UnmadeLinkHow = "record" | "sha" | "exact-text" | "position" | "none";

/** Whether the link holds: "broken" when two shas that should agree differ; "missing" when it is not found. */
export type UnmadeLinkState = "linked" | "broken" | "missing";

export interface UnmadeLink {
  readonly how: UnmadeLinkHow;
  readonly state: UnmadeLinkState;
  /** "named by record", "sha match", "sha differs", "exact text", "by position", "by slot number", "by section index", "not found". */
  readonly label: string;
  readonly claim: string;
}

export interface UnmadeSize {
  readonly answerBytes: number | null;
  readonly reasoningBytes: number | null;
  readonly reasoningTokens: number | null;
  readonly ms: number | null;
  readonly promptChars: number | null;
}

export interface UnmadeItem {
  readonly id: string;
  readonly unit: "pitch" | "section" | "slot" | "option" | "whole" | "drop";
  /** The pitch letter, section index or slot number. */
  readonly key: string | null;
  readonly title: string;
  readonly fate: UnmadeFate;
  /** The words, as written (the answer's fields, never normalised). */
  readonly texts: readonly string[];
  /** These words as spans against the made record's same unit: which runs of them the made record holds verbatim. */
  readonly spans: FilmThreadText | null;
  readonly note: string | null;
  /** Shots on the film this unit is a sibling of (its section and slot). */
  readonly shotIds: readonly string[];
  /** How the item itself hangs where it is drawn, when that is not its node's link (a direction option under the pass that wrote it). */
  readonly link: UnmadeLink | null;
}

export type UnmadeNodeKind = "film" | "stage" | "record" | "pass" | "call";

export interface UnmadeCut {
  readonly budgetTokens: number | null;
  /** Inside the reasoning (it used the whole budget), in the answer (the reasoning ended first), or the stream broke. */
  readonly where: "reasoning" | "answer" | "stream" | "unknown";
  readonly claim: string;
}

export interface UnmadeRepair {
  /** The refusal the repair was asked to correct, verbatim. */
  readonly asked: string;
  /** The JSON paths the repair changed in the answer it repaired, as written. */
  readonly changes: readonly { readonly path: string; readonly before: string; readonly after: string }[];
  readonly outcome: string;
}

export interface UnmadeNode {
  readonly id: string;
  readonly parent: string | null;
  readonly depth: number;
  readonly kind: UnmadeNodeKind;
  readonly title: string;
  readonly fate: UnmadeFate;
  readonly link: UnmadeLink;
  readonly claim: string | null;
  readonly provenance: "plan" | "room" | "project";
  readonly size: UnmadeSize | null;
  /** When it ended: a pass's recorded end; a call's derived from it (see `callEnds`). */
  readonly endedAt: string | null;
  readonly refusal: string | null;
  readonly cut: UnmadeCut | null;
  readonly repair: UnmadeRepair | null;
  readonly items: readonly UnmadeItem[];
  /** The room_passes row whose recorded words `?call=` serves on expand. */
  readonly callId: string | null;
  readonly hasReasoning: boolean;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  /** The stage this node belongs to (for the canopy's lanes and the search). */
  readonly stage: string | null;
}

export interface UnmadeCanopyCall {
  readonly nodeId: string;
  readonly stage: string;
  /** Milliseconds after the first call ended. */
  readonly at: number;
  readonly fate: UnmadeFate;
  /** UTF-8 bytes of recorded answer and reasoning together. */
  readonly bytes: number;
}

export interface UnmadeSiblings {
  readonly shotId: string;
  readonly index: number;
  readonly label: string;
  readonly stageId: string | null;
  readonly slot: number | null;
  readonly sectionIndex: number | null;
  readonly made: { readonly texts: readonly string[]; readonly link: UnmadeLink } | null;
  /** Each sibling and how it hangs from this shot: by position only (the same slot number, or section index, elsewhere). */
  readonly siblings: readonly { readonly nodeId: string; readonly itemId: string; readonly link: UnmadeLink }[];
}

export interface UnmadeCounts {
  readonly calls: number;
  readonly answers: number;
  readonly refused: number;
  readonly repairs: number;
  readonly cut: number;
  readonly cutReasoningBytes: number;
  readonly cutReasoningChars: number;
  readonly cutReasoningTokens: number;
  readonly errors: number;
  readonly notKept: number;
  readonly notChosen: number;
  /** Versions of planning records replaced by a later accepted version (writers' room passes are counted apart). */
  readonly replaced: number;
  readonly neverAccepted: number;
  /** Writers' room passes whose card the board holds another pass's (named by exact text) in place of. */
  readonly writersReplaced: number;
  /** Writers' room passes whose result the project does not hold, and nothing names another pass's in its place. */
  readonly writersUnheld: number;
  readonly dropped: number;
  readonly unmadeItems: number;
  readonly reasoningBytes: number;
  readonly answerBytes: number;
}

export interface UnmadeView {
  readonly projectId: string;
  readonly name: string;
  readonly film: UnmadeEvidence["film"];
  readonly nodes: readonly UnmadeNode[];
  readonly canopy: { readonly start: string | null; readonly spanMs: number; readonly stages: readonly { readonly id: string; readonly label: string }[]; readonly calls: readonly UnmadeCanopyCall[] };
  readonly siblings: readonly UnmadeSiblings[];
  readonly counts: UnmadeCounts;
  readonly notes: readonly string[];
}

/* -------------------------------------------------------------- helpers -- */

const SHA256 = /^[0-9a-f]{64}$/;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/** A unit's fields, each once, in order (an action and a motion subject are often the same words). */
function fields(values: readonly unknown[]): string[] {
  return [...new Set(values.map(text).filter((entry): entry is string => entry !== null))];
}

/** How a unit's fields are shown and searched as one text: a separator no phrase runs across. */
export const UNMADE_FIELD_JOIN = " · ";

function short(value: string, max = 160): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Every string leaf of a JSON value, in order. */
export function unmadeStrings(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 32) return out;
  if (typeof value === "string") {
    if (value.trim().length > 0) out.push(value);
  } else if (Array.isArray(value)) {
    for (const entry of value) unmadeStrings(entry, out, depth + 1);
  } else if (value && typeof value === "object") {
    for (const entry of Object.values(value)) unmadeStrings(entry, out, depth + 1);
  }
  return out;
}

function shaEqual(left: string | null | undefined, right: string | null | undefined): boolean {
  return typeof left === "string" && typeof right === "string" && SHA256.test(left) && left === right;
}

export function unmadeKb(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "none";
  return bytes >= 1000 ? `${(bytes / 1000).toFixed(1)} KB` : `${bytes} B`;
}

/* ---------------------------------------------------------------- units -- */

/**
 * The units a record or an answer is made of, per kind: the look's pitches
 * by letter, the section plan's sections by index, a section's shots by slot;
 * every other kind is one whole. What a unit's words ARE is read from its own
 * fields; an answer is read as written, never normalised.
 */
interface Unit {
  readonly unit: UnmadeItem["unit"];
  readonly key: string;
  readonly title: string;
  /** The field two units are compared by, exactly. */
  readonly primary: string | null;
  readonly texts: readonly string[];
  /** A slot the code derives (a bridge's landing): no answer writes its words. */
  readonly derived: boolean;
}

function pitchUnits(value: unknown): Unit[] {
  const pitches = object(value)?.pitches;
  if (!Array.isArray(pitches)) return [];
  return pitches.flatMap((raw, index) => {
    const pitch = object(raw);
    if (!pitch) return [];
    const letter = text(pitch.letter) ?? String.fromCharCode(65 + index);
    const title = text(pitch.title);
    return [{
      unit: "pitch" as const,
      key: letter,
      title: `Pitch ${letter}${title ? ` · ${title}` : ""}`,
      primary: text(pitch.logline),
      texts: fields([pitch.title, pitch.logline, pitch.idea, pitch.worldSentence, pitch.visualLaw]),
      derived: false,
    }];
  });
}

function sectionUnits(value: unknown, names: ReadonlyMap<string, string>): Unit[] {
  const sections = object(value)?.sections;
  if (!Array.isArray(sections)) return [];
  return sections.flatMap((raw) => {
    const section = object(raw);
    if (!section || typeof section.sectionIndex !== "number") return [];
    const key = String(section.sectionIndex);
    const piece = object(section.setPiece);
    const name = text(section.name) ?? names.get(key) ?? `section ${section.sectionIndex + 1}`;
    return [{
      unit: "section" as const,
      key,
      title: `${name}${piece && text(piece.name) ? ` · set piece "${piece.name as string}"` : ""}`,
      primary: text(section.intent),
      texts: fields([section.intent, piece?.name, piece?.idea]),
      derived: false,
    }];
  });
}

function slotUnits(value: unknown): Unit[] {
  const shots = object(value)?.shots;
  if (!Array.isArray(shots)) return [];
  return shots.flatMap((raw) => {
    const shot = object(raw);
    if (!shot || typeof shot.slot !== "number") return [];
    const event = object(shot.event);
    const motion = object(shot.motion);
    const derived = object(shot.landing) !== null || typeof shot.landingOf === "number";
    return [{
      unit: "slot" as const,
      key: String(shot.slot),
      title: `Slot ${shot.slot + 1}${text(shot.beat) ? ` · ${shot.beat as string}` : ""}`,
      primary: text(shot.words),
      texts: fields([shot.words, shot.action, event?.change, motion?.subject]),
      derived,
    }];
  });
}

function wholeUnit(value: unknown, title: string): Unit[] {
  const texts = unmadeStrings(value).filter((entry) => entry.length >= 12);
  return texts.length ? [{ unit: "whole", key: "", title, primary: null, texts, derived: false }] : [];
}

type UnitKind = "pitch" | "section" | "slot" | "whole";

const KIND_UNIT: Readonly<Record<string, UnitKind>> = Object.freeze({
  look: "pitch",
  "plan.sections": "section",
  "plan.shots": "slot",
});

function unitsOf(kind: string, value: unknown, names: ReadonlyMap<string, string>, wholeTitle: string): Unit[] {
  const unit = KIND_UNIT[kind] ?? "whole";
  if (unit === "pitch") return pitchUnits(value);
  if (unit === "section") return sectionUnits(value, names);
  if (unit === "slot") return slotUnits(value);
  return wholeUnit(value, wholeTitle);
}

/** A unit's words as spans against the made unit's: which runs of them the made record holds verbatim. */
function spansAgainst(unit: Unit, made: Unit | null, madeLabel: string): FilmThreadText | null {
  if (!made || unit.texts.length === 0) return null;
  const joined = unit.texts.join(UNMADE_FIELD_JOIN);
  const source: FilmSpanSource = { id: "made", label: madeLabel, order: 1, texts: made.texts };
  const spans = filmAttributeSpans(joined, [source]);
  return { text: joined, spans, sources: spans.some((span) => span.sources.includes("made")) ? [{ id: "made", label: madeLabel, order: 1, fallback: false }] : [] };
}

/* ------------------------------------------------------ the stage kit's -- */

/**
 * THE ATTEMPT ROWS AGAINST THE CALLS. The stage kit writes one row per call,
 * in call order (a call that ends the pass may have none). They are read by
 * position ONLY when every row agrees with its call's own record: a cut row
 * is a cut call, an answered row an answered call, a repair a call with no
 * reasoning (thinking is off for a repair). Otherwise nothing is attributed.
 */
export function alignAttempts(pass: Pick<UnmadePassEvidence, "attempts" | "calls">): { readonly aligned: boolean; readonly reason: string; readonly byCall: ReadonlyMap<number, UnmadeAttemptRow> } {
  const rows = pass.attempts;
  const byCall = new Map<number, UnmadeAttemptRow>();
  if (!rows) return { aligned: false, reason: "this pass writes no attempt rows", byCall };
  const calls = [...pass.calls].sort((left, right) => left.callIndex - right.callIndex);
  if (rows.length > calls.length) return { aligned: false, reason: `${rows.length} attempt rows for ${calls.length} calls`, byCall };
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const call = calls[index];
    const answered = call.answer !== null;
    const agrees = row.outcome === "truncated" ? call.truncated !== null
      : row.outcome === "ok" || row.outcome === "invalid" ? answered
        : row.outcome === "unfit" ? call.error !== null
          : false;
    if (!agrees) return { aligned: false, reason: `attempt row ${index + 1} says "${row.outcome}" where call ${call.callIndex} recorded ${answered ? "an answer" : call.truncated ? `a cut (${call.truncated})` : "an error"}`, byCall: new Map() };
    if (row.repair !== null && (call.reasoning?.chars ?? 0) > 0) return { aligned: false, reason: `attempt row ${index + 1} is a repair (thinking off) where call ${call.callIndex} recorded reasoning`, byCall: new Map() };
    byCall.set(call.callIndex, row);
  }
  for (const call of calls.slice(rows.length)) {
    if (call.answer !== null) return { aligned: false, reason: `call ${call.callIndex} has an answer and no attempt row`, byCall: new Map() };
  }
  return { aligned: true, reason: "one row per call in call order, and every row's outcome agrees with its call's record", byCall };
}

/**
 * WHEN EACH CALL ENDED. A pass writes all its calls when it finishes, so each
 * row carries the pass's end; the calls ran one after another, so call i ended
 * at the pass's end less the recorded milliseconds of the calls after it. The
 * gaps between calls (reading an answer, checking it) are not recorded, so a
 * call's end is placed up to those gaps late.
 */
export function callEnds(pass: Pick<UnmadePassEvidence, "endedAt" | "calls">): Map<number, number> {
  const end = Date.parse(pass.endedAt);
  const out = new Map<number, number>();
  if (!Number.isFinite(end)) return out;
  const calls = [...pass.calls].sort((left, right) => left.callIndex - right.callIndex);
  let after = 0;
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    out.set(calls[index].callIndex, end - after);
    after += Math.max(0, calls[index].ms);
  }
  return out;
}

/** Where a cut call stopped, from its record: the budget as its error states it, its reasoning tokens, how it ended. */
export function cutOf(call: UnmadeCallEvidence): UnmadeCut | null {
  if (!call.truncated) return null;
  const budgetMatch = /(\d[\d,]*)-token budget/u.exec(call.error ?? "");
  const budget = budgetMatch ? Number(budgetMatch[1].replace(/,/gu, "")) : null;
  const tokens = call.reasoning?.tokens ?? null;
  const kb = unmadeKb(call.reasoning?.bytes ?? null);
  if (call.truncated === "no-done") {
    return { budgetTokens: budget, where: "stream", claim: `The stream ended without its [DONE] after ${tokens !== null ? `${tokens.toLocaleString("en-US")} reasoning tokens` : "reasoning of unrecorded length"} (${kb}); no answer was recorded.` };
  }
  if (budget !== null && tokens !== null && tokens >= budget) {
    return { budgetTokens: budget, where: "reasoning", claim: `It stopped inside its reasoning: ${tokens.toLocaleString("en-US")} reasoning tokens used the whole budget of ${budget.toLocaleString("en-US")} (${kb}), before any answer.` };
  }
  if (budget !== null && tokens !== null) {
    return { budgetTokens: budget, where: "answer", claim: `Its reasoning used ${tokens.toLocaleString("en-US")} tokens of a budget of ${budget.toLocaleString("en-US")} (${kb}), leaving ${(budget - tokens).toLocaleString("en-US")} for the answer; the answer was cut there, and a cut answer is never recorded.` };
  }
  return { budgetTokens: budget, where: "unknown", claim: `Cut (${call.truncated}); ${tokens !== null ? `${tokens.toLocaleString("en-US")} reasoning tokens` : "no reasoning tokens"} recorded (${kb}).` };
}

/** What changed between two answers, as JSON paths of the answers as written. */
export function jsonChanges(before: unknown, after: unknown, path = "$", out: { path: string; before: string; after: string }[] = []): { path: string; before: string; after: string }[] {
  if (out.length >= 40) return out;
  const show = (value: unknown) => (value === undefined ? "absent" : short(JSON.stringify(value) ?? "undefined", 140));
  const left = object(before);
  const right = object(after);
  if (left && right) {
    for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) jsonChanges(left[key], right[key], `${path}.${key}`, out);
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    for (let index = 0; index < Math.max(before.length, after.length); index += 1) jsonChanges(before[index], after[index], `${path}[${index}]`, out);
    return out;
  }
  if (JSON.stringify(before) !== JSON.stringify(after)) out.push({ path, before: show(before), after: show(after) });
  return out;
}

/** A unit, named for a sentence: "pitch B", "section 3", "slot 2". */
function unitName(unit: UnmadeItem["unit"], key: string): string {
  if (unit === "pitch") return `pitch ${key}`;
  if (unit === "section") return `section ${Number(key) + 1}`;
  if (unit === "slot") return `slot ${Number(key) + 1}`;
  return "record";
}

interface Kept {
  /** Per call, the keys of the record's units it holds verbatim ("" for a whole record). */
  readonly byCall: ReadonlyMap<number, ReadonlySet<string>>;
  /** A whole record: how many of its strings the keeping answer holds, of how many, and the next answer's count. */
  readonly whole: { readonly held: number; readonly of: number; readonly next: number; readonly tied: number } | null;
  /** A whole record: how many of its strings each answer holds verbatim. */
  readonly scores: ReadonlyMap<number, number>;
}

/**
 * Which of a pass's answers each unit of a record was kept from, BY EXACT
 * TEXT: a keyed unit (a pitch, a section, a slot) is held by an answer whose
 * same unit has the same primary words (logline, intent, words); a whole
 * record by the answer holding the most of its strings verbatim (the stored
 * record is normalised by code, so not every string survives; ties are all
 * named).
 */
export function keptBy(kind: string, content: unknown, calls: readonly UnmadeCallEvidence[], names: ReadonlyMap<string, string>): Kept {
  const byCall = new Map<number, Set<string>>();
  if ((KIND_UNIT[kind] ?? "whole") === "whole") {
    const strings = unmadeStrings(content).filter((entry) => entry.length >= 12);
    const scores = calls.flatMap((call) => {
      if (!call.answer || call.answer.jsonError) return [];
      const own = new Set(unmadeStrings(call.answer.json));
      return [{ call: call.callIndex, held: strings.filter((entry) => own.has(entry)).length }];
    });
    const held = new Map(scores.map((score) => [score.call, score.held]));
    const best = Math.max(0, ...scores.map((score) => score.held));
    if (best === 0) return { byCall, whole: null, scores: held };
    const top = scores.filter((score) => score.held === best);
    for (const score of top) byCall.set(score.call, new Set([""]));
    return { byCall, whole: { held: best, of: strings.length, next: Math.max(0, ...scores.filter((score) => score.held < best).map((score) => score.held)), tied: top.length }, scores: held };
  }
  const made = new Map(unitsOf(kind, content, names, "").map((unit) => [unit.key, unit]));
  for (const call of calls) {
    if (!call.answer || call.answer.jsonError) continue;
    for (const answered of unitsOf(kind, call.answer.json, names, "")) {
      const unit = made.get(answered.key);
      if (!unit || unit.primary === null || answered.primary !== unit.primary) continue;
      const set = byCall.get(call.callIndex) ?? new Set<string>();
      set.add(answered.key);
      byCall.set(call.callIndex, set);
    }
  }
  return { byCall, whole: null, scores: new Map() };
}

/* ------------------------------------------------------------ composing -- */

const PASS_KIND: Readonly<Record<string, string>> = Object.freeze({
  "song-notes": "song.notes",
  pitches: "look",
  "design-style": "design.style",
  "design-presence": "design.presence",
  "design-place": "design.place",
  "design-props": "design.props",
  "section-plan": "plan.sections",
  shots: "plan.shots",
  "revise-panel": "plan.shots",
});

/** A planning job's stage, as the room pass name its calls are recorded under. */
const JOB_PASS: Readonly<Record<string, string>> = Object.freeze({ look: "pitches" });

const KIND_ORDER = ["song.notes", "look", "design.style", "design.presence", "design.place", "design.props", "plan.sections", "plan.shots"];

/** The writers' room: passes no planning record reads. */
const BESIDE = new Set(["bible", "treatment-card", "directions"]);

function kindLabel(kind: string, key: string, records: readonly UnmadeRecordEvidence[], sectionNames: ReadonlyMap<string, string>): string {
  if (kind === "song.notes") return "The song notes";
  if (kind === "look") return "The look";
  if (kind === "design.style") return "The style";
  if (kind === "design.presence") return "Presence";
  if (kind === "design.props") return "The props";
  if (kind === "plan.sections") return "The section plan";
  if (kind === "design.place") {
    const named = records.find((record) => record.kind === kind && record.key === key && record.status === "accepted") ?? records.find((record) => record.kind === kind && record.key === key);
    return `The place · ${text(object(named?.content)?.name) ?? (key || "unnamed")}`;
  }
  if (kind === "plan.shots") {
    const index = Number(key);
    return `Section ${key !== "" && Number.isFinite(index) ? index + 1 : "?"}'s shots${sectionNames.get(key) ? ` · ${sectionNames.get(key)}` : ""}`;
  }
  return `${kind}${key ? `:${key}` : ""}`;
}

type NodeInput = Omit<UnmadeNode, "depth" | "items" | "facts" | "size" | "endedAt" | "refusal" | "cut" | "repair" | "callId" | "hasReasoning" | "claim" | "stage">
  & Partial<Pick<UnmadeNode, "items" | "facts" | "size" | "endedAt" | "refusal" | "cut" | "repair" | "callId" | "hasReasoning" | "claim" | "stage">>;

interface Builder {
  readonly nodes: UnmadeNode[];
  add(node: NodeInput): string;
}

function builder(): Builder {
  const nodes: UnmadeNode[] = [];
  const depth = new Map<string, number>();
  return {
    nodes,
    add(node) {
      const d = node.parent ? (depth.get(node.parent) ?? 0) + 1 : 0;
      depth.set(node.id, d);
      nodes.push({ items: [], facts: [], size: null, endedAt: null, refusal: null, cut: null, repair: null, callId: null, hasReasoning: false, claim: null, stage: null, ...node, depth: d });
      return node.id;
    },
  };
}

const RECORD = (claim: string): UnmadeLink => ({ how: "record", state: "linked", label: "named by record", claim });
const NONE = (claim: string): UnmadeLink => ({ how: "none", state: "missing", label: "not found", claim: `Not found: ${claim}` });
const SHA_MATCH = (claim: string): UnmadeLink => ({ how: "sha", state: "linked", label: "sha match", claim });
const SHA_DIFFERS = (claim: string): UnmadeLink => ({ how: "sha", state: "broken", label: "sha differs", claim });
const EXACT = (claim: string): UnmadeLink => ({ how: "exact-text", state: "linked", label: "exact text", claim });
const POSITION = (label: string, claim: string): UnmadeLink => ({ how: "position", state: "linked", label, claim });

function callSize(call: UnmadeCallEvidence): UnmadeSize {
  return { answerBytes: call.answer?.bytes ?? null, reasoningBytes: call.reasoning?.bytes ?? null, reasoningTokens: call.reasoning?.tokens ?? null, ms: call.ms, promptChars: call.promptChars };
}

function passSize(calls: readonly UnmadeCallEvidence[]): UnmadeSize {
  return {
    answerBytes: calls.reduce((sum, call) => sum + (call.answer?.bytes ?? 0), 0),
    reasoningBytes: calls.reduce((sum, call) => sum + (call.reasoning?.bytes ?? 0), 0),
    reasoningTokens: calls.reduce((sum, call) => sum + (call.reasoning?.tokens ?? 0), 0),
    ms: calls.reduce((sum, call) => sum + call.ms, 0),
    promptChars: calls.reduce((sum, call) => sum + call.promptChars, 0),
  };
}

function byCallIndex(calls: readonly UnmadeCallEvidence[]): UnmadeCallEvidence[] {
  return [...calls].sort((left, right) => left.callIndex - right.callIndex);
}

interface StageContext {
  readonly id: string;
  readonly kind: string;
  readonly key: string;
  readonly label: string;
  /** What an unmade unit is compared with: the made record's same unit (the look: its chosen pitch). */
  readonly madeFor: (unit: Unit) => Unit | null;
  readonly madeLabel: string;
}

/** What a unit of a KEPT answer is when the record does not hold it: not kept. Every other call's units share its fate. */
function itemFate(callFate: UnmadeFate): UnmadeFate {
  return callFate === "made" || callFate === "replaced" || callFate === "never-accepted" ? "not-kept" : callFate;
}

export function composeFilmUnmade(evidence: UnmadeEvidence): UnmadeView {
  const b = builder();
  const notes: string[] = [
    "A refused or unkept answer is not a worse one: the stage kit kept answers by counting findings (fewest blocks, then fewest gates, the later on a tie), and a person chose the look's pitch.",
    "Words are compared exactly. An idea written again in other words is its own branch here, never folded into another.",
    "The reasoning's words are not part of this view: each branch carries its size, and its words are read on expand, one call at a time.",
  ];
  const passes = new Map(evidence.passes.map((pass) => [pass.id, pass]));
  const records = [...evidence.records].sort((left, right) => left.version - right.version);

  /* Section names, from the accepted section plan (a section plan or shots answer carries none). */
  const sectionNames = new Map<string, string>();
  const sectionsMade = records.find((record) => record.kind === "plan.sections" && record.status === "accepted") ?? null;
  const sectionList = object(sectionsMade?.content)?.sections;
  if (Array.isArray(sectionList)) {
    for (const raw of sectionList) {
      const section = object(raw);
      if (section && typeof section.sectionIndex === "number" && text(section.name)) sectionNames.set(String(section.sectionIndex), section.name as string);
    }
  }

  const film = b.add({
    id: "film", parent: null, kind: "film", fate: "made", provenance: "project",
    title: `The film · ${evidence.name}`,
    link: RECORD(`${evidence.film.shots} shots on the film's cut list${evidence.film.exported ? ", exported" : ", not exported"}.`),
    claim: "What was made. Every branch below grows from the record that reached it.",
  });

  /* The shots on the film, by the plan row their panel names. */
  const shotsByRecord = new Map<string, UnmadeShotEvidence[]>();
  for (const shot of evidence.shots) {
    if (shot.planArtifactId) shotsByRecord.set(shot.planArtifactId, [...(shotsByRecord.get(shot.planArtifactId) ?? []), shot]);
  }

  /* The stages: every kind and key a planning record names. */
  const stageKeys = new Map<string, { kind: string; key: string }>();
  for (const record of records) stageKeys.set(`${record.kind}:${record.key}`, { kind: record.kind, key: record.key });

  /* The first prompt of each pass that wrote a record: a pass that stored nothing is placed by an identical one. */
  const promptOwner = new Map<string, { ref: string; passId: string }>();
  for (const record of records) {
    const pass = record.roomPassId ? passes.get(record.roomPassId) : undefined;
    const first = pass ? byCallIndex(pass.calls)[0] : undefined;
    if (pass && first?.promptSha256 && !promptOwner.has(first.promptSha256)) promptOwner.set(first.promptSha256, { ref: `${record.kind}:${record.key}`, passId: pass.id });
  }
  const recordPasses = new Set(records.map((record) => record.roomPassId).filter((id): id is string => Boolean(id)));
  const placed = new Map<string, { ref: string | null; link: UnmadeLink }>();
  for (const pass of evidence.passes) {
    if (recordPasses.has(pass.id) || BESIDE.has(pass.name)) continue;
    const kind = PASS_KIND[pass.name];
    if (!kind) continue;
    const first = byCallIndex(pass.calls)[0];
    const owner = first?.promptSha256 ? promptOwner.get(first.promptSha256) : undefined;
    if (owner) {
      placed.set(pass.id, { ref: owner.ref, link: SHA_MATCH(`Its first prompt is byte-identical to the first prompt of room pass ${owner.passId.slice(0, 8)}, which wrote ${owner.ref} (prompt sha256 ${first!.promptSha256!.slice(0, 12)}).`) });
      continue;
    }
    const jobs = evidence.jobs.filter((job) => job.status === "failed" && PASS_KIND[JOB_PASS[job.stage] ?? job.stage] === kind && pass.summary !== null && pass.summary.length > 0 && (job.error ?? "").startsWith(pass.summary));
    if (jobs.length === 1) {
      const ref = `${kind}:${jobs[0].key}`;
      placed.set(pass.id, { ref, link: EXACT(`Its failure summary opens the error of failed planning job ${jobs[0].id.slice(0, 8)} verbatim, and that job names the key${jobs[0].key ? ` "${jobs[0].key}"` : " (none)"}.`) });
      if (!stageKeys.has(ref)) stageKeys.set(ref, { kind, key: jobs[0].key });
      continue;
    }
    placed.set(pass.id, { ref: null, link: NONE(`no record names this pass, its first prompt is no record pass's, and ${jobs.length ? `${jobs.length} failed jobs share its error` : "no failed job carries its error"}; it is placed by its pass name "${pass.name}" alone, key unknown.`) });
  }

  const orderedStages = [...stageKeys.values()].sort((left, right) => {
    const kinds = KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind);
    if (kinds !== 0) return kinds;
    const numeric = left.key !== "" && right.key !== "" && Number.isFinite(Number(left.key)) && Number.isFinite(Number(right.key));
    return numeric ? Number(left.key) - Number(right.key) : left.key.localeCompare(right.key);
  });

  const canopyStages: { id: string; label: string }[] = [];
  const siblingIndex = new Map<string, { nodeId: string; itemId: string }[]>();
  const addSibling = (stageId: string, unit: string, key: string, nodeId: string, itemId: string) => {
    const at = `${stageId}#${unit}:${key}`;
    siblingIndex.set(at, [...(siblingIndex.get(at) ?? []), { nodeId, itemId }]);
  };

  /** The unmade units of one answer or version, each against the made unit it would have been. */
  const unmadeItems = (stage: StageContext, units: readonly Unit[], skip: ReadonlySet<string> | null, fate: UnmadeFate, prefix: string, nodeId: string): UnmadeItem[] => {
    const items: UnmadeItem[] = [];
    for (const unit of units) {
      if (skip?.has(unit.key)) continue;
      /* A landing's placeholder ({"slot": N+1, "landingOf": N}): code writes a landing's words, the answer writes none. */
      if (unit.derived && unit.texts.length === 0) continue;
      const made = stage.madeFor(unit);
      if (made && made.primary !== null && unit.primary === made.primary && made.key === unit.key) continue;
      const itemId = `${prefix}:${unit.unit}:${unit.key}`;
      items.push({ id: itemId, unit: unit.unit, key: unit.key || null, title: unit.title, fate, texts: unit.texts, spans: spansAgainst(unit, made, stage.madeLabel), note: null, shotIds: [], link: null });
      addSibling(stage.id, unit.unit, unit.key, nodeId, itemId);
    }
    return items;
  };

  /** One pass's calls under `parent`: each call's fate, size, refusal, cut or repair, and the units it wrote that were not made. */
  const callNodes = (stage: StageContext, pass: UnmadePassEvidence, parent: string, passFate: "made" | "replaced" | "never-accepted" | "failed", kept: Kept | null) => {
    const calls = byCallIndex(pass.calls);
    const align = alignAttempts(pass);
    const ends = callEnds(pass);
    calls.forEach((call, index) => {
      const row = align.aligned ? align.byCall.get(call.callIndex) ?? null : null;
      const id = `${parent}:c${call.callIndex}`;
      const facts: { label: string; value: string }[] = [{ label: "call", value: `${call.callIndex + 1} of ${calls.length}` }];
      if (row) facts.push({ label: "attempt row", value: `attempt ${row.attempt}${row.repair ? `, repair ${row.repair}` : ""}: ${row.outcome}${row.findings !== null ? `, ${row.findings} finding${row.findings === 1 ? "" : "s"}` : ""}${row.retakeAsked ? ", asked for a retake" : ""}` });
      if (call.model) facts.push({ label: "model", value: call.model });
      if (call.finishReason) facts.push({ label: "finish", value: call.finishReason });
      const cut = cutOf(call);
      const keys = kept?.byCall.get(call.callIndex) ?? null;
      let fate: UnmadeFate;
      let claim: string;
      let refusal: string | null = null;
      if (call.answer === null) {
        fate = cut ? "cut" : "error";
        claim = cut ? cut.claim : `The call ended with an error and no answer: ${short(call.error ?? "no error recorded", 300)}`;
      } else if (row?.outcome === "invalid") {
        fate = "refused";
        refusal = row.error;
        claim = "The stage's parse refused this answer. Its refusal, as the attempt row keeps it:";
      } else if (keys && keys.size > 0 && passFate !== "failed") {
        fate = passFate;
        const whole = kept?.whole ?? null;
        claim = whole
          ? `${whole.held} of the record's ${whole.of} strings are this answer's own strings, verbatim${whole.tied > 1 ? ` (${whole.tied} answers hold as many)` : whole.next ? `; the next answer holds ${whole.next}` : ""}.`
          : `The record's ${[...keys].sort((left, right) => (Number.isFinite(Number(left)) && Number.isFinite(Number(right)) ? Number(left) - Number(right) : left.localeCompare(right))).map((key) => unitName(KIND_UNIT[stage.kind] ?? "whole", key)).join(", ")} ${keys.size === 1 ? "is" : "are"} this answer's words, verbatim.`;
      } else {
        fate = "not-kept";
        const read = row?.outcome === "ok" ? `The stage read this answer${row.findings !== null ? ` with ${row.findings} finding${row.findings === 1 ? "" : "s"}` : ""}; ` : "";
        const held = kept?.scores.get(call.callIndex);
        const whyNot = passFate === "failed"
          ? "the pass stored nothing"
          : kept?.whole
            ? `the record holds ${held ?? 0} of its strings verbatim, where the answer it was kept from holds ${kept.whole.held}`
            : `no ${unitName(KIND_UNIT[stage.kind] ?? "whole", "0").split(" ")[0]} of the record is this answer's, word for word`;
        claim = `${read ? read : ""}${read ? whyNot : `${whyNot.charAt(0).toUpperCase()}${whyNot.slice(1)}`}.`;
      }
      /* A repair: the refused answer before it, and what the repair changed in it, path by path. */
      let repair: UnmadeRepair | null = null;
      if (row?.repair && index > 0) {
        const previous = calls[index - 1];
        const previousRow = align.byCall.get(previous.callIndex) ?? null;
        if (previousRow?.outcome === "invalid" && previous.answer && !previous.answer.jsonError && call.answer && !call.answer.jsonError) {
          const changes = jsonChanges(previous.answer.json, call.answer.json);
          repair = {
            asked: previousRow.error ?? "the refusal was not recorded",
            changes,
            outcome: changes.length === 0
              ? "It returned the refused answer unchanged."
              : row.outcome === "invalid" ? "Refused again." : `Read${row.findings !== null ? `, with ${row.findings} finding${row.findings === 1 ? "" : "s"}` : ""}.`,
          };
        }
      }
      const units = call.answer && !call.answer.jsonError ? unitsOf(stage.kind, call.answer.json, sectionNames, `${stage.label}, as call ${call.callIndex + 1} wrote it`) : [];
      const items = unmadeItems(stage, units, keys, itemFate(fate), id, id);
      const link: UnmadeLink = row
        ? POSITION("by position", `Attempt row ${index + 1} of the pass, read against call ${call.callIndex + 1} because the rows line up with the calls (see the pass).`)
        : align.aligned || !pass.attempts
          ? RECORD(`Call ${call.callIndex + 1} of room pass ${pass.id.slice(0, 8)}${pass.attempts ? ", the call that ended the pass (it has no attempt row)" : ""}.`)
          : NONE(`the attempt rows do not line up with the calls (${align.reason}), so no row is attributed to this call; only its own record is read.`);
      const end = ends.get(call.callIndex);
      b.add({
        id, parent, kind: "call", title: `Call ${call.callIndex + 1}${row ? ` · attempt ${row.attempt}${row.repair ? `, repair ${row.repair}` : ""}` : ""}`,
        fate, link, claim, provenance: "room", size: callSize(call), endedAt: end !== undefined ? new Date(end).toISOString() : null,
        refusal, cut, repair, items, callId: call.id, hasReasoning: (call.reasoning?.chars ?? 0) > 0, facts, stage: stage.id,
      });
    });
  };

  const passNode = (stage: StageContext, pass: UnmadePassEvidence, parent: string, fate: "made" | "replaced" | "never-accepted" | "failed", link: UnmadeLink, record: UnmadeRecordEvidence | null) => {
    const id = `${parent}:p${pass.id}`;
    b.add({
      id, parent, kind: "pass", provenance: "room", stage: stage.id,
      title: `Room pass ${pass.id.slice(0, 8)} · ${pass.name} · ${pass.status}`,
      fate: fate === "failed" ? "not-kept" : fate, link,
      claim: pass.summary ? `Its summary: ${short(pass.summary, 300)}` : null,
      size: passSize(pass.calls), endedAt: pass.endedAt,
      facts: [
        { label: "calls", value: String(pass.calls.length) },
        { label: "status", value: pass.status },
        { label: "attempt rows", value: pass.attempts ? `${pass.attempts.length}: ${alignAttempts(pass).aligned ? "read by position: " : "NOT read: "}${alignAttempts(pass).reason}` : "none recorded" },
        ...(record ? [] : [{ label: "stored", value: "nothing: no planning record names this pass" }]),
      ],
    });
    callNodes(stage, pass, id, fate, record ? keptBy(record.kind, record.content, pass.calls, sectionNames) : null);
  };

  for (const { kind, key } of orderedStages) {
    const stageId = `stage:${kind}:${key}`;
    const label = kindLabel(kind, key, records, sectionNames);
    canopyStages.push({ id: stageId, label });
    const versions = records.filter((record) => record.kind === kind && record.key === key);
    const made = versions.find((record) => record.status === "accepted") ?? null;
    const madeUnits = new Map((made ? unitsOf(kind, made.content, sectionNames, label) : []).map((unit) => [unit.key, unit]));
    const chosen = kind === "look" && made ? text(object(made.content)?.chosen) : null;
    const chosenUnit = chosen ? madeUnits.get(chosen) ?? null : null;
    const stage: StageContext = {
      id: stageId, kind, key, label,
      /* The look: every pitch is set against the pitch that was made. */
      madeFor: (unit) => (kind === "look" ? chosenUnit : madeUnits.get(unit.key) ?? null),
      madeLabel: made ? (kind === "look" ? `the chosen pitch ${chosen ?? "?"}` : `the made ${kind === "plan.shots" ? "slot" : kind === "plan.sections" ? "section" : "record"} (v${made.version})`) : "the made record",
    };
    const onFilm = made ? [...(shotsByRecord.get(made.id) ?? [])].sort((left, right) => left.index - right.index) : [];
    const facts: { label: string; value: string }[] = [];
    const madeItems: UnmadeItem[] = [];
    if (made) {
      facts.push({ label: "record", value: `${kind}${key ? `:${key}` : ""} v${made.version} (${made.status})` });
      facts.push({ label: "content sha256", value: made.contentSha256 });
      if (made.decidedBy) facts.push({ label: "accepted via", value: `the ${made.decidedBy} route (a route, not a person)${made.decisionId ? `, ${made.decisionId}` : ""}` });
      if (onFilm.length) facts.push({ label: "on the film", value: onFilm.map((shot) => `shot ${shot.number ?? shot.index + 1}`).join(", ") });
      for (const unit of madeUnits.values()) {
        if (unit.derived) facts.push({ label: unitName(unit.unit, unit.key), value: "a bridge's landing: code derives its words from its opening's event; no answer writes them" });
      }
      if (kind === "look") {
        for (const unit of madeUnits.values()) {
          if (unit.key === chosen) continue;
          const itemId = `${stageId}:made:${unit.key}`;
          madeItems.push({ id: itemId, unit: "pitch", key: unit.key, title: unit.title, fate: "not-chosen", texts: unit.texts, spans: spansAgainst(unit, chosenUnit, `the chosen pitch ${chosen ?? "?"}`), note: `The look records "chosen": ${chosen ? `"${chosen}"` : "nothing"}.`, shotIds: [], link: null });
          addSibling(stageId, "pitch", unit.key, stageId, itemId);
        }
      }
    }
    /* A version whose pitches are the made one's (a choice is recorded as a copy with the choice made) is a fact, not an unmade branch. */
    const copies = versions.filter((version) => version !== made && kind === "look" && made && shaEqual(version.pitchesSha256, made.pitchesSha256));
    for (const version of copies) {
      facts.push({ label: `v${version.version} (${version.status})`, value: `the same pitches as v${made!.version} (their sha256 match, ${version.pitchesSha256!.slice(0, 12)})${version.decisionId ? `; decision ${version.decisionId}` : ""}: the version the choice was made from, not an unmade one` });
    }
    /* The accepted records that read it, by its content sha: how it reaches the film. */
    const readers = made ? records.filter((record) => record.status === "accepted" && record !== made && shaEqual(record.inputs[`${kind}:${key}`], made.contentSha256)) : [];
    const shotReaders = readers.filter((record) => record.kind === "plan.shots").length;
    const readerNames = [
      ...[...new Set(readers.filter((record) => record.kind !== "plan.shots").sort((left, right) => KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind)).map((record) => `${record.kind}${record.key ? `:${record.key}` : ""}`))],
      ...(shotReaders ? [`the shots of ${shotReaders} section${shotReaders === 1 ? "" : "s"}`] : []),
    ];
    const madeLink: UnmadeLink = !made
      ? NONE("no version of this record was accepted.")
      : made.contentShaNow !== null && made.contentShaNow !== made.contentSha256
        ? SHA_DIFFERS(`The record's content re-hashes to ${made.contentShaNow.slice(0, 12)}, not its recorded ${made.contentSha256.slice(0, 12)}.`)
        : onFilm.length
          ? RECORD(`${onFilm.length} shot${onFilm.length === 1 ? "'s panel names" : "s' panels name"} this record as their plan row; ${onFilm.filter((shot) => shaEqual(shot.composedSha256, shot.composedNowSha256)).length} of them carry the sha of its composed words (sha match). The content re-hashes to its recorded sha.`)
          : readers.length
            ? SHA_MATCH(`Read by ${readers.length} accepted record${readers.length === 1 ? "" : "s"} by its content sha (${readerNames.join(", ")}); the content re-hashes to its recorded sha.`)
            : RECORD(`The accepted version of ${kind}${key ? `:${key}` : ""}; no accepted record names it as an input by its content sha, and its content re-hashes to its recorded sha.`);
    b.add({
      id: stageId, parent: film, kind: "stage", provenance: "plan", stage: stageId,
      title: made ? `${label} · v${made.version}` : label, fate: made ? "made" : "never-accepted", link: madeLink,
      claim: !made ? "Nothing of this was accepted." : kind === "look" ? `Pitch ${chosen ?? "?"} was chosen; the others were written and stored, and not made.` : null,
      facts, items: madeItems,
    });

    /* The pass that wrote it. */
    const madePass = made?.roomPassId ? passes.get(made.roomPassId) : undefined;
    if (made && madePass) {
      passNode(stage, madePass, stageId, "made", RECORD(`The record names room pass ${madePass.id.slice(0, 8)} as the pass that wrote it.`), made);
    } else if (made) {
      b.add({ id: `${stageId}:nopass`, parent: stageId, kind: "pass", provenance: "plan", stage: stageId, title: "The pass that wrote it", fate: "made", link: NONE(made.roomPassId ? `room pass ${made.roomPassId} is not on this host.` : "the record names no room pass (written by code or by the artist).") });
    }

    /* The other versions: replaced, rejected, never accepted. */
    for (const version of versions) {
      if (version === made || copies.includes(version)) continue;
      const fate: UnmadeFate = version.status === "superseded" ? "replaced" : "never-accepted";
      const versionId = `${stageId}:v${version.version}`;
      const versionUnits = unitsOf(kind, version.content, sectionNames, `${label}, v${version.version}`);
      const items = unmadeItems(stage, versionUnits, null, fate, versionId, versionId);
      b.add({
        id: versionId, parent: stageId, kind: "record", provenance: "plan", stage: stageId,
        title: `v${version.version} · ${version.status}${version.status === "draft" ? " (never accepted)" : ""}`,
        fate, link: RECORD(`Version ${version.version} of ${kind}${key ? `:${key}` : ""}, status "${version.status}"${version.decidedBy ? `, decided via the ${version.decidedBy} route` : ""}${version.decisionId ? ` (${version.decisionId})` : ""}.`),
        claim: `${versionUnits.length} unit${versionUnits.length === 1 ? "" : "s"}: ${versionUnits.length - items.length} word for word the made version's, ${items.length} not.`,
        facts: [{ label: "content sha256", value: version.contentSha256 }, { label: "written", value: version.createdAt }, { label: "findings", value: String(version.findings) }],
        items,
      });
      const versionPass = version.roomPassId ? passes.get(version.roomPassId) : undefined;
      if (versionPass) passNode(stage, versionPass, versionId, fate === "replaced" ? "replaced" : "never-accepted", RECORD(`Version ${version.version} names room pass ${versionPass.id.slice(0, 8)}.`), version);
    }

    /* Passes that stored nothing, placed at this stage. */
    for (const [passId, where] of placed) {
      if (where.ref === `${kind}:${key}`) passNode(stage, passes.get(passId)!, stageId, "failed", where.link, null);
    }
  }

  /* Passes placed by name alone: a stage of their own, key unknown. */
  const unkeyed = new Map<string, string[]>();
  for (const [passId, where] of placed) {
    if (where.ref !== null) continue;
    const kind = PASS_KIND[passes.get(passId)!.name];
    unkeyed.set(kind, [...(unkeyed.get(kind) ?? []), passId]);
  }
  for (const [kind, passIds] of unkeyed) {
    const stageId = `stage:${kind}:?`;
    const label = `${kindLabel(kind, "", records, sectionNames)} · key unknown`;
    b.add({ id: stageId, parent: film, kind: "stage", provenance: "room", stage: stageId, title: label, fate: "not-kept", link: NONE("no record names these passes, and which key they were for is not recorded."), claim: null });
    canopyStages.push({ id: stageId, label });
    const stage: StageContext = { id: stageId, kind, key: "?", label, madeFor: () => null, madeLabel: "" };
    for (const passId of passIds) passNode(stage, passes.get(passId)!, stageId, "failed", placed.get(passId)!.link, null);
  }

  /* Beside the plan: the writers' room passes, which no planning record reads. */
  const besidePasses = evidence.passes.filter((pass) => BESIDE.has(pass.name)).sort((left, right) => left.endedAt.localeCompare(right.endedAt));
  /* The board's direction options, each under the directions pass whose recorded answer holds its words verbatim (else under none). */
  const optionsByPass = new Map<string, UnmadeItem[]>();
  const unplacedOptions: UnmadeItem[] = [];
  const directions = evidence.board.directions;
  if (directions) {
    const directionPasses = besidePasses.filter((pass) => pass.name === "directions");
    for (const option of directions.options) {
      const probe = option.logline.trim() ? { field: "logline", words: option.logline } : option.title.trim() ? { field: "title", words: option.title } : null;
      const holders = probe
        ? directionPasses.flatMap((pass) => {
          const call = byCallIndex(pass.calls).find((entry) => entry.answer && !entry.answer.jsonError && unmadeStrings(entry.answer.json).includes(probe.words));
          return call ? [{ pass, call }] : [];
        })
        : [];
      const chosenOption = directions.chosenOptionId === option.id;
      const home = holders[holders.length - 1] ?? null;
      const item: UnmadeItem = {
        id: `beside:option${option.letter}`, unit: "option", key: option.letter, title: `Direction ${option.letter} · ${option.title}`,
        fate: chosenOption ? "beside" : "not-chosen", texts: [option.title, option.logline].filter((entry) => entry.length > 0), spans: null,
        note: chosenOption ? "The board's chosen direction." : `The board records no choice of it (its chosenOptionId ${directions.chosenOptionId ? `names ${directions.chosenOptionId.slice(0, 8)}` : "is empty"}).`,
        shotIds: [],
        link: home && probe
          ? EXACT(`The board's option ${probe.field} is, verbatim, a string of call ${home.call.callIndex + 1}'s recorded answer in room pass ${home.pass.id.slice(0, 8)}${holders.length > 1 ? `; ${holders.slice(0, -1).map((entry) => `pass ${entry.pass.id.slice(0, 8)}`).join(", ")} ${holders.length === 2 ? "holds" : "hold"} it too` : ""}.`)
          : NONE(probe ? `no directions pass's recorded answer holds this option's ${probe.field} verbatim, so no pass is named as its writer.` : "the option has no words to look for."),
      };
      if (home) optionsByPass.set(home.pass.id, [...(optionsByPass.get(home.pass.id) ?? []), { ...item, id: `beside:p${home.pass.id}:option${option.letter}` }]);
      else unplacedOptions.push(item);
    }
  }
  if (besidePasses.length || unplacedOptions.length) {
    const besideId = b.add({
      id: "beside", parent: film, kind: "stage", provenance: "room", stage: "beside", title: "Beside the plan · the writers' room", fate: "beside",
      link: RECORD("No planning record's inputs name the Bible, the treatment card or the directions: they sit beside the chain of records that made the film."),
      claim: "What these passes kept is on the project and its board; the plan that made the film does not read it.",
    });
    canopyStages.push({ id: "beside", label: "the writers' room" });
    for (const pass of besidePasses) {
      const ends = callEnds(pass);
      const passId = `${besideId}:p${pass.id}`;
      const items: UnmadeItem[] = pass.dropped.map((drop, index) => ({ id: `${passId}:drop${index}`, unit: "drop" as const, key: null, title: drop.what, fate: "dropped" as const, texts: [drop.what], spans: null, note: `The pass recorded dropping it: ${drop.reason}`, shotIds: [], link: null }));
      let fate: UnmadeFate = "beside";
      let link = RECORD(`Room pass ${pass.id.slice(0, 8)} (${pass.name}).`);
      let claim: string | null = pass.summary ? `Its summary: ${short(pass.summary, 240)}` : null;
      if (pass.name === "bible") {
        const entry = evidence.board.bible.find((candidate) => candidate.passId === pass.id);
        link = entry ? RECORD(`The project's Bible entry "${entry.title}" names this pass.`) : NONE("no Bible entry of the project names this pass (whether it was never kept or removed since, nothing records).");
        if (!entry) fate = "unheld";
      } else if (pass.name === "treatment-card") {
        const stored = evidence.board.treatmentCardLogline;
        const mine = pass.resultLogline;
        const logline = `Its logline, as the pass recorded it: ${mine ?? "not recorded"}`;
        if (mine === null) {
          link = NONE("the pass recorded no logline, so its card cannot be compared with the board's.");
        } else if (stored === null) {
          fate = "unheld";
          link = NONE("the board holds no treatment card.");
          claim = `A card the board does not hold. ${logline}`;
        } else if (stored === mine) {
          link = EXACT("The board's treatment card logline is this pass's logline, verbatim.");
        } else {
          /* The board's card is another pass's only where that pass recorded the board's logline, verbatim; a later one replaced this. */
          const holder = besidePasses.find((other) => other !== pass && other.name === "treatment-card" && other.resultLogline === stored) ?? null;
          const later = holder !== null && holder.endedAt.localeCompare(pass.endedAt) > 0;
          if (holder && later) {
            fate = "replaced";
            link = EXACT(`The board's treatment card logline is, verbatim, the logline of room pass ${holder.id.slice(0, 8)}, which ended after this one; it is not this pass's.`);
            claim = `A card written and replaced by pass ${holder.id.slice(0, 8)}'s. ${logline}`;
          } else {
            fate = "unheld";
            link = holder
              ? EXACT(`The board's treatment card logline is, verbatim, the logline of room pass ${holder.id.slice(0, 8)}, which ended before this one; this pass's card is not on the board.`)
              : NONE("the board's card holds other words, and no treatment card pass recorded them as its logline.");
            claim = `A card the board does not hold. ${logline}`;
          }
        }
      }
      items.unshift(...(optionsByPass.get(pass.id) ?? []));
      b.add({ id: passId, parent: besideId, kind: "pass", provenance: "room", stage: "beside", title: `Room pass ${pass.id.slice(0, 8)} · ${pass.name} · ${pass.status}`, fate, link, claim, items, endedAt: pass.endedAt, size: passSize(pass.calls) });
      for (const call of byCallIndex(pass.calls)) {
        const end = ends.get(call.callIndex);
        const cut = cutOf(call);
        b.add({
          id: `${passId}:c${call.callIndex}`, parent: passId, kind: "call", provenance: "room", stage: "beside",
          title: `Call ${call.callIndex + 1}`, fate: call.answer === null ? (cut ? "cut" : "error") : fate,
          link: RECORD(`Call ${call.callIndex + 1} of room pass ${pass.id.slice(0, 8)}.`),
          claim: call.answer === null ? (cut?.claim ?? `No answer: ${call.error ?? "no error recorded"}`) : null,
          size: callSize(call), endedAt: end !== undefined ? new Date(end).toISOString() : null, cut, callId: call.id, hasReasoning: (call.reasoning?.chars ?? 0) > 0,
          facts: call.model ? [{ label: "model", value: call.model }] : [],
        });
      }
    }
    if (unplacedOptions.length) {
      b.add({
        id: "beside:options", parent: besideId, kind: "pass", provenance: "project", stage: "beside", title: "The board's directions · written by no pass on this host", fate: "beside",
        link: NONE("no directions pass's recorded answer holds these options' words verbatim, so they hang from no pass."),
        claim: null, items: unplacedOptions,
      });
    }
  }

  /* Depth-first, in the order built. */
  const children = new Map<string | null, UnmadeNode[]>();
  for (const node of b.nodes) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const ordered: UnmadeNode[] = [];
  const visit = (parent: string | null) => { for (const node of children.get(parent) ?? []) { ordered.push(node); visit(node.id); } };
  visit(null);

  /* Each shot on the film and its unmade siblings: the same slot, and its section, wherever else they were written. */
  const recordById = new Map(records.map((record) => [record.id, record]));
  const siblings: UnmadeSiblings[] = [...evidence.shots].sort((left, right) => (left.cutIndex ?? left.index) - (right.cutIndex ?? right.index)).map((shot) => {
    const record = shot.planArtifactId ? recordById.get(shot.planArtifactId) ?? null : null;
    if (!record || record.kind !== "plan.shots" || shot.slot === null) {
      return { shotId: shot.id, index: shot.index, label: shot.label, stageId: null, slot: shot.slot, sectionIndex: null, made: null, siblings: [] };
    }
    const stageId = `stage:${record.kind}:${record.key}`;
    const madeUnit = unitsOf(record.kind, record.content, sectionNames, "").find((unit) => unit.key === String(shot.slot)) ?? null;
    const named = `The shot's panel names ${record.kind}:${record.key} v${record.version}, slot ${shot.slot + 1}`;
    const madeLink: UnmadeLink = record.contentShaNow !== null && record.contentShaNow !== record.contentSha256
      ? SHA_DIFFERS(`${named}, and that record's content re-hashes to ${record.contentShaNow.slice(0, 12)}, not its recorded ${record.contentSha256.slice(0, 12)}: these made words are read from a record that fails its own hash.`)
      : shaEqual(shot.composedSha256, shot.composedNowSha256)
        ? SHA_MATCH(`${named}, and carries the sha of that slot's composed words (${shot.composedSha256!.slice(0, 12)}).`)
        : shot.composedSha256 && shot.composedNowSha256
          ? SHA_DIFFERS(`${named}, and carries ${shot.composedSha256.slice(0, 12)}; that slot's composed words hash to ${shot.composedNowSha256.slice(0, 12)} now.`)
          : RECORD(`${named}${shot.composedSha256 ? "; the row holds no composed words for that slot, so the sha the panel carries cannot be compared" : "; the panel carries no sha of the composed words"}.`);
    const bySlot = POSITION("by slot number", `It hangs here by its slot number only: slot ${shot.slot + 1} of section ${Number(record.key) + 1}, as another answer or version wrote it. Answers can number their slots differently, so the same number may hold another beat.`);
    const bySection = POSITION("by section index", `It hangs here by its section index only: section ${Number(record.key) + 1}, as another answer or version of the section plan wrote it.`);
    return {
      shotId: shot.id, index: shot.index, label: shot.label, stageId, slot: shot.slot, sectionIndex: Number(record.key),
      made: madeUnit ? { texts: madeUnit.texts, link: madeLink } : null,
      siblings: [
        ...(siblingIndex.get(`${stageId}#slot:${shot.slot}`) ?? []).map((ref) => ({ ...ref, link: bySlot })),
        ...(siblingIndex.get(`stage:plan.sections:#section:${record.key}`) ?? []).map((ref) => ({ ...ref, link: bySection })),
      ],
    };
  });

  /* The canopy: every call at when it ended. */
  const timed = ordered.filter((node) => node.kind === "call" && node.endedAt !== null);
  const times = timed.map((node) => Date.parse(node.endedAt!));
  const start = times.length ? Math.min(...times) : null;
  const canopyCalls: UnmadeCanopyCall[] = timed.map((node) => ({
    nodeId: node.id,
    stage: node.stage ?? "",
    at: Date.parse(node.endedAt!) - (start ?? 0),
    fate: node.fate,
    bytes: (node.size?.answerBytes ?? 0) + (node.size?.reasoningBytes ?? 0),
  }));

  const allCalls = evidence.passes.flatMap((pass) => pass.calls);
  const cutCalls = allCalls.filter((call) => call.truncated);
  const items = ordered.flatMap((node) => node.items);
  const rows = evidence.passes.flatMap((pass) => pass.attempts ?? []);
  const counts: UnmadeCounts = {
    calls: allCalls.length,
    answers: allCalls.filter((call) => call.answer !== null).length,
    refused: rows.filter((row) => row.outcome === "invalid").length,
    repairs: rows.filter((row) => row.repair !== null).length,
    cut: cutCalls.length,
    cutReasoningBytes: cutCalls.reduce((sum, call) => sum + (call.reasoning?.bytes ?? 0), 0),
    cutReasoningChars: cutCalls.reduce((sum, call) => sum + (call.reasoning?.chars ?? 0), 0),
    cutReasoningTokens: cutCalls.reduce((sum, call) => sum + (call.reasoning?.tokens ?? 0), 0),
    errors: allCalls.filter((call) => call.answer === null && !call.truncated).length,
    notKept: ordered.filter((node) => node.kind === "call" && node.fate === "not-kept").length,
    notChosen: items.filter((item) => item.fate === "not-chosen").length,
    replaced: ordered.filter((node) => node.kind === "record" && node.fate === "replaced").length,
    neverAccepted: ordered.filter((node) => node.kind === "record" && node.fate === "never-accepted").length,
    writersReplaced: ordered.filter((node) => node.kind === "pass" && node.stage === "beside" && node.fate === "replaced").length,
    writersUnheld: ordered.filter((node) => node.kind === "pass" && node.stage === "beside" && node.fate === "unheld").length,
    dropped: items.filter((item) => item.fate === "dropped").length,
    unmadeItems: items.filter((item) => item.fate !== "made" && item.fate !== "beside").length,
    reasoningBytes: allCalls.reduce((sum, call) => sum + (call.reasoning?.bytes ?? 0), 0),
    answerBytes: allCalls.reduce((sum, call) => sum + (call.answer?.bytes ?? 0), 0),
  };

  return {
    projectId: evidence.projectId,
    name: evidence.name,
    film: evidence.film,
    nodes: ordered,
    canopy: { start: start !== null ? new Date(start).toISOString() : null, spanMs: times.length ? Math.max(...times) - (start ?? 0) : 0, stages: canopyStages, calls: canopyCalls },
    siblings,
    counts,
    notes,
  };
}

/* ------------------------------------------------------------- selftest -- */

const hex = (seed: string) => seed.repeat(64).slice(0, 64);

function fixtureCall(callIndex: number, options: { json?: unknown; error?: string; truncated?: string; reasoningTokens?: number; reasoningChars?: number; prompt?: string; ms?: number } = {}): UnmadeCallEvidence {
  const answered = options.json !== undefined;
  const chars = options.reasoningChars ?? (options.reasoningTokens ? options.reasoningTokens * 4 : 0);
  return {
    id: `row-${callIndex}-${options.prompt ?? "p"}-${Math.random().toString(36).slice(2, 8)}`,
    callIndex,
    ms: options.ms ?? 1000,
    promptSha256: hex(options.prompt ?? "a"),
    promptChars: 100,
    answer: answered ? { bytes: JSON.stringify(options.json).length, chars: JSON.stringify(options.json).length, json: options.json, jsonError: null } : null,
    error: options.error ?? null,
    finishReason: options.truncated === "length" ? "length" : answered ? "stop" : null,
    truncated: options.truncated ?? null,
    reasoning: chars ? { bytes: chars, chars, tokens: options.reasoningTokens ?? null } : null,
    model: "fixture",
  };
}

const PITCHES = {
  A: { letter: "A", title: "The Chalk Loom", logline: "Ropes and chalk mark the edges of a workshop that keeps its shape." },
  B: { letter: "B", title: "Stained Glass Tides", logline: "Light moves through leaded glass and settles on still water." },
  C: { letter: "C", title: "The Clay Kiln", logline: "Wet clay is pressed and fired into a vessel that holds." },
};

const CARDS = { one: "A loop of light in a glass room.", two: "Two lights settle on still water." };

/** A synthetic project whose records, passes and shots all agree, and the answers they were kept from. */
export function filmUnmadeFixture(): UnmadeEvidence {
  const look = { chosen: "B", pitches: [PITCHES.A, PITCHES.B, PITCHES.C] };
  const other = { pitches: [{ letter: "A", title: "The Rope Aisle", logline: "A rope aisle strung across a barn, lit from one side." }, { ...PITCHES.B, logline: "Light moves through leaded glass and settles on the dark water." }, { letter: "C", title: "Sepia Dust", logline: "Dust hangs in a sepia room where nothing moves." }] };
  const slot0 = { slot: 0, beat: "The nave", words: "The glass nave seen whole, pale daylight gathering behind the glass panels." };
  const slot0v1 = { slot: 0, beat: "The nave", words: "The glass nave from the door, cold light on the iron grids and the water." };
  const slot1 = { slot: 1, landing: { of: 0 }, words: "The glass nave closer, the light settled on the pool." };
  const shotsV2 = { sectionIndex: 0, shots: [slot0, slot1], composed: [{ slot: 0, sketchPrompt: "composed 0" }, { slot: 1, sketchPrompt: "composed 1" }] };
  const shotsV1 = { sectionIndex: 0, shots: [slot0v1, slot1] };
  const presenceV1 = { embodiment: "drawn", nonPerson: [{ name: "the female lead", renderedAs: "a band of crimson light crossing the glass" }] };
  const presenceV2 = { embodiment: "drawn", nonPerson: [{ name: "the female lead", renderedAs: "broad bands of crimson and cobalt light shifting across the water" }] };
  const record = (id: string, kind: string, key: string, version: number, status: string, content: unknown, roomPassId: string, extra: Partial<UnmadeRecordEvidence> = {}): UnmadeRecordEvidence => ({
    id, kind, key, version, status, passVersion: "fixture@1", roomPassId, decidedBy: status === "accepted" ? "artist" : null, decisionId: null, createdAt: "2026-09-27T01:00:00.000Z",
    contentSha256: hex(id.slice(-1)), contentShaNow: hex(id.slice(-1)), content, findings: 0, pitchesSha256: null, inputs: {}, ...extra,
  });
  const attempts = (...rows: [string, number | null, string | null][]): UnmadeAttemptRow[] => rows.map(([outcome, repair, error], index) => ({ page: 0, attempt: index + 1, repair, outcome, error, findings: outcome === "ok" ? 1 : null, retakeAsked: false }));
  return {
    projectId: "project",
    name: "Fixture",
    film: { shots: 2, seconds: 8, exported: true },
    records: [
      record("look-1", "look", "", 1, "rejected", { ...look, chosen: null }, "pass-look", { pitchesSha256: hex("7"), decisionId: "chosen-as:look-2" }),
      record("look-2", "look", "", 2, "accepted", look, "pass-look", { pitchesSha256: hex("7") }),
      record("presence-1", "design.presence", "", 1, "draft", presenceV1, "pass-presence-1"),
      record("presence-2", "design.presence", "", 2, "accepted", presenceV2, "pass-presence-2"),
      record("shots-1", "plan.shots", "0", 1, "superseded", shotsV1, "pass-shots-1"),
      record("shots-2", "plan.shots", "0", 2, "accepted", shotsV2, "pass-shots-2"),
    ],
    passes: [
      {
        id: "pass-look", name: "pitches", endedAt: "2026-09-27T02:00:00.000Z", status: "thin", summary: "A · B · C", dropped: [], resultLogline: null,
        attempts: attempts(["ok", null, null], ["invalid", null, 'The look: look.pitches[2].palette[1].name "sepia" is not a colour in the named vocabulary.'], ["ok", null, null]),
        calls: [fixtureCall(0, { json: look, prompt: "l", reasoningTokens: 900 }), fixtureCall(1, { json: other, prompt: "l", reasoningTokens: 800 }), fixtureCall(2, { json: other, prompt: "l", reasoningTokens: 700 })],
      },
      {
        id: "pass-look-failed", name: "pitches", endedAt: "2026-09-27T01:30:00.000Z", status: "failed", summary: "No usable answer in 3 attempts.", dropped: [], resultLogline: null,
        attempts: attempts(["truncated", null, "cut"], ["invalid", null, "The look: look.pitches[0].cast[0].form is 102 characters; the limit is 80."], ["truncated", null, "broke off"]),
        calls: [
          fixtureCall(0, { prompt: "l", truncated: "length", error: "The planner brain ran out of its 16000-token budget (thinking and answer together) before finishing.", reasoningTokens: 16000 }),
          fixtureCall(1, { json: other, prompt: "l", reasoningTokens: 600 }),
          fixtureCall(2, { prompt: "l", truncated: "no-done", error: "The planner brain's answer broke off.", reasoningTokens: 300 }),
        ],
      },
      { id: "pass-presence-1", name: "design-presence", endedAt: "2026-09-27T02:10:00.000Z", status: "thin", summary: "1 presence", dropped: [], resultLogline: null, attempts: attempts(["ok", null, null]), calls: [fixtureCall(0, { json: presenceV1, prompt: "r" })] },
      { id: "pass-presence-2", name: "design-presence", endedAt: "2026-09-27T02:11:00.000Z", status: "ok", summary: "1 presence", dropped: [], resultLogline: null, attempts: attempts(["ok", null, null]), calls: [fixtureCall(0, { json: presenceV2, prompt: "r" })] },
      { id: "pass-shots-1", name: "shots", endedAt: "2026-09-27T02:20:00.000Z", status: "ok", summary: "section 0", dropped: [], resultLogline: null, attempts: attempts(["ok", null, null]), calls: [fixtureCall(0, { json: { shots: [slot0v1, { slot: 1, landingOf: 0 }] }, prompt: "s", reasoningTokens: 500 })] },
      {
        id: "pass-shots-2", name: "shots", endedAt: "2026-09-27T03:00:00.000Z", status: "ok", summary: "section 0", dropped: [], resultLogline: null,
        attempts: attempts(["invalid", null, 'The shots: shots[0].presence.characterId is "observer-id", not one of the piece\'s cast.'], ["ok", 1, null]),
        calls: [
          fixtureCall(0, { json: { shots: [{ ...slot0, presence: { kind: "cast", characterId: "observer-id" } }] }, prompt: "t", reasoningTokens: 500, ms: 60_000 }),
          fixtureCall(1, { json: { shots: [{ ...slot0, presence: { kind: "none", characterId: null } }] }, prompt: "t", ms: 5_000 }),
        ],
      },
      {
        id: "pass-shots-down", name: "shots", endedAt: "2026-09-27T02:40:00.000Z", status: "failed", summary: "The planner brain is not running.", dropped: [], resultLogline: null,
        attempts: attempts(["truncated", null, "broke off"]),
        calls: [fixtureCall(0, { prompt: "t", truncated: "no-done", error: "The planner brain's answer broke off.", reasoningTokens: 400 }), fixtureCall(1, { prompt: "t", error: "The planner brain is not running." })],
      },
      {
        id: "pass-directions", name: "directions", endedAt: "2026-09-27T01:10:00.000Z", status: "ok", summary: "three directions", resultLogline: null, attempts: null,
        dropped: [{ what: "A: cast Sarah", reason: "the Bible does not name this character" }],
        /* It wrote options A and B; the board's C is in no pass's answer. */
        calls: [fixtureCall(0, { json: { directions: [{ title: "The Shape Remembers", logline: "A loop." }, { title: "Two Lights", logline: "Two lights." }] }, prompt: "d" })],
      },
      /* Two treatment cards: the board holds the later one's logline. */
      { id: "card-one-pass", name: "treatment-card", endedAt: "2026-09-27T01:05:00.000Z", status: "ok", summary: "4 frames", dropped: [], resultLogline: CARDS.one, attempts: null, calls: [fixtureCall(0, { json: { logline: CARDS.one }, prompt: "c" })] },
      { id: "card-two-pass", name: "treatment-card", endedAt: "2026-09-27T01:20:00.000Z", status: "ok", summary: "4 frames", dropped: [], resultLogline: CARDS.two, attempts: null, calls: [fixtureCall(0, { json: { logline: CARDS.two }, prompt: "c" })] },
      /* Two Bible passes: an entry names the first; nothing names the second. */
      { id: "bible-one-pass", name: "bible", endedAt: "2026-09-27T00:50:00.000Z", status: "ok", summary: "section 1", dropped: [], resultLogline: null, attempts: null, calls: [fixtureCall(0, { json: { rules: ["Keep it near."] }, prompt: "b" })] },
      { id: "bible-two-pass", name: "bible", endedAt: "2026-09-27T00:55:00.000Z", status: "ok", summary: "section 2", dropped: [], resultLogline: null, attempts: null, calls: [fixtureCall(0, { json: { rules: ["Stay still."] }, prompt: "b" })] },
    ],
    jobs: [{ id: "job-down", stage: "shots", key: "0", status: "failed", error: "The planner brain is not running. More.", artifactId: null }],
    shots: [
      { id: "shot-1", index: 0, label: "The nave", planArtifactId: "shots-2", slot: 0, composedSha256: hex("c"), composedNowSha256: hex("c"), cutIndex: 0 },
      { id: "shot-2", index: 1, label: "Closer", planArtifactId: "shots-2", slot: 1, composedSha256: hex("d"), composedNowSha256: hex("d"), cutIndex: 1 },
    ],
    board: {
      treatmentCardLogline: CARDS.two,
      directions: { chosenOptionId: null, options: [{ id: "o-a", letter: "A", title: "The Shape Remembers", logline: "A loop." }, { id: "o-b", letter: "B", title: "Two Lights", logline: "Two lights." }, { id: "o-c", letter: "C", title: "The Floor", logline: "A floor." }] },
      bible: [{ passId: "bible-one-pass", title: "The piece" }],
    },
  };
}

export interface FilmUnmadeSelftestResult {
  readonly ok: boolean;
  readonly checks: readonly { readonly name: string; readonly ok: boolean; readonly detail: string }[];
}

/**
 * The instrument's own proof, on a fixture: intact, the answer each record
 * was kept from is found by exact text, the failed pass hangs from the stage
 * whose pass asked it the byte-identical prompt, a cut says where it stopped,
 * a repair lists exactly what it changed; with ONE prompt byte changed the
 * failed pass is no longer placed by sha (it falls to the job's exact text,
 * never to likeness); attempt rows that do not line up with their calls
 * attribute nothing; a kept slot changed by one letter is kept by no call.
 */
export function filmUnmadeSelftest(): FilmUnmadeSelftestResult {
  const checks: { name: string; ok: boolean; detail: string }[] = [];
  const node = (view: UnmadeView, id: string) => view.nodes.find((entry) => entry.id === id) ?? null;
  const fate = (view: UnmadeView, id: string) => node(view, id)?.fate ?? "absent";
  const intact = composeFilmUnmade(filmUnmadeFixture());
  const look = "stage:look:";
  const made = `${look}:ppass-look`;
  checks.push({ name: "the answer the look was kept from is found by exact text", ok: fate(intact, `${made}:c0`) === "made" && fate(intact, `${made}:c2`) === "not-kept", detail: `c0=${fate(intact, `${made}:c0`)} c2=${fate(intact, `${made}:c2`)}` });
  checks.push({ name: "a refused answer carries its refusal verbatim", ok: fate(intact, `${made}:c1`) === "refused" && (node(intact, `${made}:c1`)?.refusal ?? "").includes('"sepia"'), detail: node(intact, `${made}:c1`)?.refusal ?? "none" });
  const notChosen = node(intact, look)?.items.filter((item) => item.fate === "not-chosen").map((item) => item.key).join(",") ?? "";
  checks.push({ name: "the pitches not chosen are the look's other letters", ok: notChosen === "A,C", detail: notChosen });
  checks.push({ name: "a version that only records the choice is a fact, not an unmade branch", ok: node(intact, `${look}:v1`) === null && (node(intact, look)?.facts.some((fact) => fact.label.startsWith("v1")) ?? false), detail: node(intact, `${look}:v1`) ? "v1 drawn as a branch" : "v1 a fact" });
  const failedPass = node(intact, `${look}:ppass-look-failed`);
  checks.push({ name: "a failed pass hangs from the stage whose pass asked the byte-identical first prompt", ok: failedPass !== null && failedPass.link.how === "sha" && failedPass.parent === look, detail: failedPass ? `${failedPass.link.label} under ${failedPass.parent}` : "not drawn" });
  const cuts = intact.nodes.filter((entry) => entry.fate === "cut").map((entry) => entry.cut?.where).join(",");
  checks.push({ name: "a cut says where it stopped: in the reasoning at the budget, or the stream", ok: cuts.includes("reasoning") && cuts.includes("stream"), detail: cuts });
  const shots = "stage:plan.shots:0";
  const repair = node(intact, `${shots}:ppass-shots-2:c1`)?.repair ?? null;
  checks.push({ name: "a repair lists exactly the paths it changed", ok: repair !== null && repair.changes.length === 2 && repair.changes.every((change) => change.path.startsWith("$.shots[0].presence")), detail: repair ? repair.changes.map((change) => change.path).join(" ") : "no repair" });
  checks.push({ name: "the repaired answer is the one the slot was kept from", ok: fate(intact, `${shots}:ppass-shots-2:c1`) === "made", detail: fate(intact, `${shots}:ppass-shots-2:c1`) });
  const shot = intact.siblings.find((entry) => entry.shotId === "shot-1");
  checks.push({ name: "a made shot links to its unmade siblings (the replaced version's slot)", ok: Boolean(shot?.siblings.some((entry) => entry.nodeId === `${shots}:v1`)) && shot?.made?.link.how === "sha", detail: shot ? `${shot.siblings.length} siblings, made ${shot.made?.link.label}` : "no shot" });

  /* One prompt byte changed: the failed look pass is no longer placed by sha, and nothing else places it. */
  const tampered = filmUnmadeFixture();
  const moved = { ...tampered, passes: tampered.passes.map((pass) => (pass.id === "pass-look-failed" ? { ...pass, calls: pass.calls.map((call) => (call.callIndex === 0 ? { ...call, promptSha256: hex("9") } : call)) } : pass)) };
  const movedView = composeFilmUnmade(moved);
  const movedPass = movedView.nodes.find((entry) => entry.kind === "pass" && entry.id.endsWith(":ppass-look-failed")) ?? null;
  checks.push({ name: "one prompt byte changed: the failed pass is not placed by sha, nor by likeness", ok: movedPass !== null && movedPass.link.how !== "sha" && movedPass.parent !== look, detail: movedPass ? `${movedPass.link.label} under ${movedPass.parent}` : "not drawn" });
  checks.push({ name: "the failed shots pass is placed by its job's exact text when its prompt matches nothing", ok: (() => {
    const lost = filmUnmadeFixture();
    const view = composeFilmUnmade({ ...lost, passes: lost.passes.map((pass) => (pass.id === "pass-shots-down" ? { ...pass, calls: pass.calls.map((call) => ({ ...call, promptSha256: hex("8") })) } : pass)) });
    const down = view.nodes.find((entry) => entry.kind === "pass" && entry.id.endsWith(":ppass-shots-down"));
    return down?.link.how === "exact-text" && down.parent === shots;
  })(), detail: "job-down names key 0" });

  /* One attempt row lost: the rows no longer agree with the calls, and nothing is attributed. */
  const short1 = filmUnmadeFixture();
  const misaligned = { ...short1, passes: short1.passes.map((pass) => (pass.id === "pass-look-failed" ? { ...pass, attempts: pass.attempts!.slice(1) } : pass)) };
  const lined = alignAttempts(misaligned.passes.find((pass) => pass.id === "pass-look-failed")!);
  checks.push({ name: "attempt rows that disagree with their calls are not attributed", ok: !lined.aligned, detail: lined.reason });
  const misC1 = node(composeFilmUnmade(misaligned), `${look}:ppass-look-failed:c1`);
  checks.push({ name: "and then no refusal is pinned on a call", ok: misC1 !== null && misC1.refusal === null && misC1.link.how === "none", detail: misC1 ? `${misC1.fate}, ${misC1.link.label}` : "absent" });

  /* One letter changed in the kept slot's words: no call holds the made slot. */
  const lettered = filmUnmadeFixture();
  const edited = {
    ...lettered,
    passes: lettered.passes.map((pass) => (pass.id === "pass-shots-2"
      ? { ...pass, calls: pass.calls.map((call) => ({ ...call, answer: call.answer ? { ...call.answer, json: { shots: [{ slot: 0, words: "The glass nave seen whole, pale daylight gathering behind the glass panes." }] } } : null })) }
      : pass)),
  };
  checks.push({ name: "a slot changed by one letter is kept by no call", ok: fate(composeFilmUnmade(edited), `${shots}:ppass-shots-2:c1`) === "not-kept", detail: fate(composeFilmUnmade(edited), `${shots}:ppass-shots-2:c1`) });

  const counts = intact.counts;
  checks.push({ name: "the counts are the fixture's: 3 cut calls, 3 refused rows, 1 repair, 1 error, 3 directions not chosen + 2 pitches", ok: counts.cut === 3 && counts.refused === 3 && counts.repairs === 1 && counts.errors === 1 && counts.notChosen === 5 && counts.dropped === 1, detail: JSON.stringify({ cut: counts.cut, refused: counts.refused, repairs: counts.repairs, errors: counts.errors, notChosen: counts.notChosen, dropped: counts.dropped }) });

  /* A record that no longer re-hashes to its recorded sha: its link is broken (never drawn as a match), and so is its shots' made link. */
  const rehashed = filmUnmadeFixture();
  const drifted = composeFilmUnmade({ ...rehashed, records: rehashed.records.map((record) => (record.id === "shots-2" ? { ...record, contentShaNow: hex("0") } : record)) });
  const driftedStage = node(drifted, shots)?.link ?? null;
  const driftedMade = drifted.siblings.find((entry) => entry.shotId === "shot-1")?.made?.link ?? null;
  checks.push({ name: "a record whose content re-hashes to another sha is a broken link, and so is the made link of its shots", ok: driftedStage?.state === "broken" && driftedStage.label === "sha differs" && driftedMade?.state === "broken" && driftedMade.label === "sha differs", detail: `stage ${driftedStage?.state}/${driftedStage?.label}, made ${driftedMade?.state}/${driftedMade?.label}` });
  const intactStage = node(intact, shots)?.link ?? null;
  checks.push({ name: "intact, neither is broken", ok: intactStage?.state === "linked" && shot?.made?.link.state === "linked" && shot.made.link.label === "sha match", detail: `stage ${intactStage?.state}, made ${shot?.made?.link.state}/${shot?.made?.link.label}` });
  const recomposed = filmUnmadeFixture();
  const panelDrift = composeFilmUnmade({ ...recomposed, shots: recomposed.shots.map((entry) => (entry.id === "shot-1" ? { ...entry, composedNowSha256: hex("1") } : entry)) }).siblings.find((entry) => entry.shotId === "shot-1")?.made?.link ?? null;
  checks.push({ name: "a panel carrying a sha its slot's composed words no longer hash to is a broken made link, not a record link", ok: panelDrift?.state === "broken" && panelDrift.label === "sha differs", detail: `${panelDrift?.state}/${panelDrift?.label}` });

  /* Siblings hang by position alone, and say so. */
  const siblingLinks = shot?.siblings.map((entry) => `${entry.link.how}:${entry.link.label}`) ?? [];
  checks.push({ name: "every unmade sibling says it hangs by position (its slot number or section index), none by sha", ok: siblingLinks.length > 0 && siblingLinks.every((entry) => entry === "position:by slot number" || entry === "position:by section index"), detail: siblingLinks.join(", ") || "no siblings" });

  /* The writers' room: a card is replaced only by the later pass whose logline the board holds verbatim, named. */
  const beside = (view: UnmadeView, passId: string) => node(view, `beside:p${passId}`);
  const one = beside(intact, "card-one-pass");
  const two = beside(intact, "card-two-pass");
  checks.push({ name: "a treatment card is replaced only by the later pass whose logline the board holds verbatim, and that pass is named", ok: one?.fate === "replaced" && one.link.how === "exact-text" && one.link.claim.includes("card-two") && two?.fate === "beside", detail: `one ${one?.fate} (${one?.link.claim ?? ""}), two ${two?.fate}` });
  const lettered2 = filmUnmadeFixture();
  const noCard = composeFilmUnmade({ ...lettered2, board: { ...lettered2.board, treatmentCardLogline: `${CARDS.two.slice(0, -1)}!` } });
  checks.push({ name: "the board's logline changed by one letter: no card is replaced, neither is held", ok: beside(noCard, "card-one-pass")?.fate === "unheld" && beside(noCard, "card-two-pass")?.fate === "unheld" && beside(noCard, "card-one-pass")?.link.how === "none", detail: `${beside(noCard, "card-one-pass")?.fate}, ${beside(noCard, "card-two-pass")?.fate}` });
  const earlier = filmUnmadeFixture();
  const firstKept = composeFilmUnmade({ ...earlier, board: { ...earlier.board, treatmentCardLogline: CARDS.one } });
  checks.push({ name: "the board holding the EARLIER pass's card: the later card is not held, not replaced", ok: beside(firstKept, "card-two-pass")?.fate === "unheld" && beside(firstKept, "card-one-pass")?.fate === "beside" && (beside(firstKept, "card-two-pass")?.link.claim.includes("ended before this one") ?? false), detail: `${beside(firstKept, "card-one-pass")?.fate}, ${beside(firstKept, "card-two-pass")?.fate}` });
  const bare = filmUnmadeFixture();
  const noBoard = composeFilmUnmade({ ...bare, board: { ...bare.board, treatmentCardLogline: null } });
  checks.push({ name: "a board with no card holds neither card, and says so", ok: [beside(noBoard, "card-one-pass"), beside(noBoard, "card-two-pass")].every((entry) => entry?.fate === "unheld" && entry.link.claim.includes("the board holds no treatment card")), detail: `${beside(noBoard, "card-one-pass")?.fate}` });
  checks.push({ name: "a Bible pass no entry names is not held, never replaced", ok: beside(intact, "bible-two-pass")?.fate === "unheld" && beside(intact, "bible-one-pass")?.fate === "beside", detail: `${beside(intact, "bible-two-pass")?.fate}` });
  checks.push({ name: "versions replaced count planning records only; the writers' room is counted apart", ok: counts.replaced === 1 && counts.writersReplaced === 1 && counts.writersUnheld === 1, detail: JSON.stringify({ replaced: counts.replaced, writersReplaced: counts.writersReplaced, writersUnheld: counts.writersUnheld }) });

  /* The board's direction options, each under the pass whose answer holds its logline verbatim. */
  const directionsPass = beside(intact, "pass-directions");
  const placedOptions = directionsPass?.items.filter((item) => item.unit === "option").map((item) => `${item.key}:${item.link?.how}`).join(",") ?? "";
  const loose = node(intact, "beside:options")?.items.map((item) => `${item.key}:${item.link?.how}`).join(",") ?? "";
  checks.push({ name: "a direction option hangs under the pass whose answer holds its logline verbatim; one no pass wrote hangs under none", ok: placedOptions === "A:exact-text,B:exact-text" && loose === "C:none", detail: `under the pass ${placedOptions}; under none ${loose}` });
  const reworded = filmUnmadeFixture();
  const rewordedView = composeFilmUnmade({ ...reworded, passes: reworded.passes.map((pass) => (pass.id === "pass-directions" ? { ...pass, calls: pass.calls.map((call) => ({ ...call, answer: call.answer ? { ...call.answer, json: { directions: [{ title: "The Shape Remembers", logline: "A lop." }, { title: "Two Lights", logline: "Two lights." }] } } : null })) } : pass)) });
  const rewordedPlaced = beside(rewordedView, "pass-directions")?.items.filter((item) => item.unit === "option").map((item) => item.key).join(",") ?? "";
  checks.push({ name: "one letter changed in the pass's answer: that option no longer hangs under it", ok: rewordedPlaced === "B", detail: rewordedPlaced });
  return { ok: checks.every((check) => check.ok), checks };
}
