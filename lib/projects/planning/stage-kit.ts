import "server-only";
import { BrainError, brainChat, type ChatMsg } from "@/lib/brain/client";
import { startRoomPass, type RoomPass, type RoomPassName } from "@/lib/brain/room-pass";
import type { Project } from "@/lib/projects/types";
import type { JsonValue } from "@/lib/receipts/types";
import type { PlanningExecutionProgress, PlanningProvisionalPitch } from "@/lib/api-client";
import { emitTrace } from "@/lib/trace/runtime";
import type { PlanningParse } from "./director-types";
import { isPlanningBaseRef, planningGuidanceInput, planningSha, type PlanningArtifact } from "./staleness";
import { filmFixRemainder, withoutPlannerIds } from "./film-fix-note";
import { jsonStringFields, leakFindings, leakIndex, leakVocabulary, type LeakIndex } from "./leak-check";
import { exemplarLeakSource, libraryWordTexts, otherProjectLeakSources, ownWordTexts } from "./leak-sources-server";
import { repairBlock } from "./prompts/common";
import {
  planningFindingAsksRetake,
  planningFindingWeight,
  planningRetakeLines,
  type PlanningFinding,
} from "./planning-findings";
import {
  registerPlanningPass,
  type PlanningChoiceHook,
  type PlanningArtistEditContext,
  type PlanningGuardContext,
  type PlanningPassContext,
  type PlanningPassResult,
  type PlanningProjectionContext,
  type PlanningProjectionWrites,
  type PlanningRevisionBase,
} from "./registry";

/**
 * THE STAGE CONVENTIONS: how every Director planning pass runs (design §3.1,
 * §3.4, §3.6, §9.5), in one place, so a stage module states only what is its
 * own -- what it reads, what it asks, what it accepts -- and the discipline
 * cannot differ between stages.
 *
 *   1. READ THIS PROJECT ONLY (NO BLEED 1). `gather` builds the stage's
 *      material from `context.project`, its recorded source digests
 *      (`sources.ts`) and its recorded accepted inputs (`context.readInput`),
 *      nothing else: no other project, no house style, no persona, no file.
 *   2. A FRESH REQUEST EVERY CALL (NO BLEED 2). `messages` builds a system and
 *      a user message from that material. A retake is the same prompt with a
 *      list of what the refused answer got wrong; the answer itself is never
 *      sent back, except by a repair (8), and no conversation is carried.
 *   3. THE PLANNER ROLE, RECORDED. Every call is `brainChat` on role
 *      "planner" inside a room pass (`room_passes`: prompt, answer, model,
 *      finish, reasoning), with thinking on or off per stage.
 *   4. NEVER PARSE A TRUNCATED ANSWER. The client raises a cut answer as
 *      `BrainError("truncated")`; it counts as a failed attempt, is recorded,
 *      and nothing of it is read.
 *   5. VALIDATED IN CODE. The answer is one JSON object, read by the stage's
 *      `parse` (a schema error is repaired, then retaken: 8), then `check`ed: prose through the
 *      board checks' vocabulary, the stage's own rules, and the leak check
 *      against the exemplar and every other project (NO BLEED 3).
 *   6. AT MOST TWO RETAKES (§9.5). A finding that asks for one (a block or a
 *      gate; a "once" finding for one retake per pass) earns a retake while
 *      any remain; the best answer -- fewest blocks, then fewest gates, the
 *      later on a tie -- is kept as the draft WITH its findings. An artist
 *      reads what is left; nothing is hidden and nothing auto-accepts.
 *   7. PAGED WHEN IT DOES NOT FIT. A stage may split its material into pages
 *      (`pages`), each answered and retaken on its own, then `merge`d and
 *      checked once. Nothing is cut to fit. A rule only the whole can hold (a
 *      line owned once across pages, a composer that reads only a whole list)
 *      is the merge's: it throws `PlannerPageRefusal` naming each page and
 *      what to correct, and those pages alone are answered again -- their own
 *      answer repaired first (8), then a whole new page told the refusal --
 *      and merged again, at most `PLANNER_MERGE_ROUNDS` times.
 *   8. SCHEMA REFUSALS ARE REPAIRED FIRST. Measured on the Spark 2026-09-26
 *      (project 5e658fe5, look@2 on the 35B): two runs, six attempts, zero
 *      usable answers. Each retake rewrote all three pitches from scratch at
 *      temperature 1.0 and made a NEW single slip ("characterId must be
 *      text", a 102-character form, a key frame casting someone outside the
 *      pitch's cast, "pearl white"), so a retake told only the last slip never
 *      converged. Now, when the stage's `parse` refuses an answer whose JSON
 *      was read, the next call is a REPAIR: the two messages that answer was
 *      written for, byte for byte, with the planner's own JSON and the exact
 *      refusal appended to the user message (`repairBlock`), asking for the
 *      whole object again with only what the refusal names changed. It runs
 *      with thinking off at a low temperature and the stage's base budget
 *      (`PLANNER_REPAIR`), shows only this page's latest refused answer, and
 *      is never a retake: at most three repairs a page, and a repair that
 *      returns the refusal it was asked to fix ends the chain. A cut answer,
 *      or one whose JSON cannot be read, is never repaired, because there is
 *      no answer to show. NOR IS ONE THAT LEAKS (NO BLEED 3): a refused
 *      answer is leak-checked before it is shown back, every string it holds
 *      (`jsonStringFields`), since its schema refused it before its fields
 *      could be read. One that repeats another piece's words would carry them
 *      into this project's prompt with "keep every other field word for word"
 *      (review 2026-09-26), and one that repeats the prompt's example would
 *      come back gated for the same words; either falls back to the whole new
 *      answer, told the refusals and never the words. Nothing is corrected
 *      in code: a repaired answer is parsed, checked, leak-checked and
 *      retaken like any other, and one that is still refused falls back to a
 *      whole new answer told every refusal the chain met (never shown the
 *      answer).
 *
 * A stage registers with `registerPlannerStage`, which hands the runtime the
 * usual pass definition (`registry.ts`). The section plan, the shots and the
 * text revision follow the same conventions; the shots retake only the slots
 * that were refused (`partialRetake`).
 */

export interface PlannerBrainSettings {
  /** Reasoning on for creative passes, off for mechanical ones (design §3.6 item 4, H1). */
  readonly thinking: boolean;
  /** Thinking AND answer. */
  readonly maxTokens: number;
  readonly temperature: number;
}

export type PlannerParse<T> = PlanningParse<T> & { readonly findings?: readonly PlanningFinding[] };

/**
 * The best answer so far, handed to a stage that retakes only what was wrong
 * (`partialRetake`). The stage reads it in CODE -- which parts are kept, which
 * were refused -- and asks the brain only for the refused parts; a retake
 * never sends the old answer back (convention 2). A repair (convention 8)
 * shows the planner only its own refused answer to the prompt built from
 * this, and is parsed against this same `previous`, so the kept parts merge
 * exactly as they would have with the answer it repairs.
 */
export interface PlannerPrevious<T> {
  readonly value: T;
  readonly findings: readonly PlanningFinding[];
  /**
   * Whether a "once" finding in `findings` had already had its retake when
   * THIS retake was asked for: then it is recorded, and does not ask again
   * (`planningFindingAsksRetake`). A stage reading which parts to retake reads
   * it the way the retake lines were written, so a spent once-finding never
   * widens a later retake (review 2026-09-25: a spent whole-section finding
   * rewrote the whole section a second time and threw the kept slots away).
   */
  readonly onceSpent: boolean;
}

export interface PlannerCheckResult<T> {
  /** The value to store: the answer, normalised by code (a colour's hex, a library form, a dropped quote). */
  readonly value: T;
  readonly findings: readonly PlanningFinding[];
}

/** The version a pass revises, as its stage reads it: its content, its recorded findings and the request's words. */
export interface PlannerMergeRevision {
  readonly content: unknown;
  /** The version's recorded findings, and those this pass's own checked answers raised since (a one-page pass's retake). */
  readonly findings: readonly unknown[];
  readonly guidance: string | null;
}
export interface PlannerStageDefinition<Material, Page, T> {
  readonly stage: string;
  readonly kind: string;
  readonly appliesTo?: (project: Project) => boolean;
  readonly passVersion: string;
  readonly order: number;
  readonly roomPass: RoomPassName;
  readonly brain: PlannerBrainSettings;
  /** The thinking-and-answer budget for this material, when it grows with the material; default `brain.maxTokens`. */
  readonly budget?: (material: Material) => number;
  /** Retakes after the first answer; at most 2 (design §9.5). */
  readonly maxRetakes?: number;
  /** `base`: the version a run revises, when it revises one (`PlanningPassDefinition.inputs`). */
  readonly inputs: (project: Project, key: string, base?: PlanningArtifact | null) => Promise<Readonly<Record<string, string | null>>>;
  readonly keys?: (project: Project) => readonly string[] | Promise<readonly string[]>;
  /** List the keys in the order `keys` names them. */
  readonly keysInOrder?: true;
  /** Read-only current-key presentation; never used as source or timing authority. */
  readonly describeKey?: (project: Project, key: string) => { readonly label: string; readonly sceneNumber?: number } | null;
  /** Everything the prompt is built from, read from THIS project's recorded inputs only. */
  readonly gather: (context: PlanningPassContext) => Promise<Material>;
  /** One page, or several when the material does not fit one prompt. Default: one page, `null`. */
  readonly pages?: (material: Material) => readonly Page[];
  readonly messages: (material: Material, page: Page, retake: readonly string[] | null, previous: PlannerPrevious<T> | null) => ChatMsg[];
  /** Optional decoder constraints for this admitted material. Parsers and artist gates still validate every answer. */
  readonly jsonSchema?: (material: Material, page: Page) => Readonly<Record<string, unknown>>;
  /**
   * The schema. A refusal is repaired, then retaken (conventions 5 and 8);
   * its error is shown to the planner verbatim, so it names the field by path
   * and says what the field must be. It may normalise what code owns (an
   * id, a library form, a wardrobe the brain was not asked for) and say what
   * it changed in `findings`, which are kept with the answer.
   */
  readonly parse: (answer: unknown, material: Material, page: Page, previous: PlannerPrevious<T> | null) => PlannerParse<T>;
  /**
   * RETAKE ONLY WHAT WAS WRONG (design §3.4 S19: "offending slots retaken").
   * With this set, a retake after a checked answer hands `messages` and
   * `parse` the best answer so far: the prompt names the parts to write again,
   * and `parse` merges the new parts into the kept ones. Without it (every
   * other stage) a retake is a whole new answer and `previous` is null.
   */
  readonly partialRetake?: boolean;
  /**
   * Pages into one answer; required when `pages` can return more than one. It may throw `PlannerPageRefusal` for
   * what only the whole can check: the pages it names are answered again and merged again (convention 7).
   */
  /**
   * Join a paged pass's pages. `revising` is the version this pass revises and the request's guidance, when it revises
   * one: a stage may keep what the request did not ask to change (the shot list's Fix, 2026-11-20).
   */
  readonly merge?: (parts: readonly T[], material: Material, revising?: PlannerMergeRevision | null) => T;
  /**
   * PAGES A CORRECTION NEED NOT ASK AGAIN (2026-12-04, #230: each Fix of a 36-shot list sent all 8 pages, 25 to 28
   * minutes a round, and threw away every answer for a shot its checks had not named). Per page, the part of the version
   * being revised that stands for its answer, or null to ask the planner. A kept page goes into the merge exactly as
   * recorded; a merge refusal that names it still asks it. Called only when the pass revises a version.
   */
  readonly keptPages?: (material: Material, pages: readonly Page[], revising: PlannerMergeRevision) => readonly (T | null)[];
  /** A one-page pass's answer, with what the request did not ask to change put back as the revised version had it. A paged pass does this in `merge`. */
  readonly keepRevised?: (value: T, material: Material, revising: PlannerMergeRevision) => T;
  /** Normalise and check. The leak check is added by the kit from `leakFields`. */
  readonly check: (value: T, material: Material) => PlannerCheckResult<T>;
  /** The words the leak check holds against the exemplar and other projects. */
  readonly leakFields: (value: T) => readonly { readonly path: string; readonly text: string }[];
  /** This piece's own names (furniture, lights, props): their words are left out of every leak run (`leakIndex`). */
  readonly ownNames?: (material: Material) => readonly string[];
  /** The stored content's schema, for an artist's edit as much as for the pass. */
  readonly validate: (content: JsonValue) => string | null;
  /** One line for the room pass and the activity log. */
  readonly summary: (value: T) => string;
  readonly project?: (context: PlanningProjectionContext) => Promise<void | PlanningProjectionWrites>;
  readonly choose?: PlanningChoiceHook;
  readonly guard?: (context: PlanningGuardContext) => Promise<string | null>;
  readonly artistEdit?: (context: PlanningArtistEditContext) => Promise<{ readonly content: JsonValue; readonly inputs?: Readonly<Record<string,string>> } | { readonly error: string }>;
  /**
   * LIVE PLACEHOLDERS (Film look, 2026-11-16): one reader per planner call,
   * fed the whole answer text so far, returning the pitches it has closed. The
   * kit publishes them as `provisionalPitches` on the live progress, resets them
   * to [] when the next call starts, and never reads them as an answer.
   */
  readonly provisionalPitches?: (material: Material) => (answerText: string) => readonly PlanningProvisionalPitch[];
  /** Extra metrics recorded with the chosen answer (the place design's pre-filled library link). Never the content. */
  readonly resultMetrics?: (value: T, material: Material) => Readonly<Record<string, unknown>>;
  /**
   * WHAT A PAGE SHOWS OF THE VERSION BEING REVISED (`PLANNER_REVISION_BINDING_VERSION`). Default: the recorded content,
   * whole, on every page. A paged stage whose pages are written a part at a time shows each page its own part, so a
   * long version is never sent whole to every page (the shot list: each page sees its own slots).
   */
  readonly revisionView?: (base: JsonValue, material: Material, page: Page, revising?: PlannerMergeRevision | null) => PlannerRevisionView;
}

/** What one page shows the planner of the version being revised. */
export interface PlannerRevisionView {
  readonly content: JsonValue;
  /** The sentence naming the part shown, when it is not the whole version ("This page shows its own shots: slots 8 to 15 of 36."); null when whole. */
  readonly part: string | null;
  /** Whether a finding of that version, by its path, is about the part shown. Default: every finding is. */
  readonly covers?: (path: string | null) => boolean;
}

/** The planner, and nothing else: a pass never falls back to the 4B on its own (D12). */
function plannerBrain(messagesIn: ChatMsg[], options: Parameters<typeof brainChat>[1] = {}): Promise<string> {
  return brainChat(messagesIn, { ...options, role: "planner" });
}

/* ------------------------------------------------------------------ JSON */

/**
 * The one JSON object an answer holds. Tolerates a Markdown fence or a stray
 * line before or after (the prompt forbids both, and the 35B writes them
 * anyway sometimes), never a second object or a cut one. `text` is the object
 * exactly as the planner wrote it, which a repair shows back (convention 8).
 */
export function extractPlannerJson(
  text: string,
): { readonly ok: true; readonly value: unknown; readonly text: string } | { readonly ok: false; readonly error: string } {
  const start = text.indexOf("{");
  if (start < 0) return { ok: false, error: "the answer holds no JSON object" };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        const object = text.slice(start, index + 1);
        try {
          return { ok: true, value: JSON.parse(object), text: object };
        } catch (error) {
          return { ok: false, error: `the JSON object does not parse (${error instanceof Error ? error.message : String(error)})` };
        }
      }
    }
  }
  return { ok: false, error: "the JSON object never closes" };
}

/* ------------------------------------------------------------- one answer */

/**
 * A SCHEMA REFUSAL IS REPAIRED BEFORE IT IS REWRITTEN (convention 8). A
 * repair is a copy of the planner's own answer with what the refusal names
 * corrected, not a new answer: thinking off, so the whole budget holds the
 * answer, and a low temperature, above 0 so a long copy cannot loop greedily.
 * UNMEASURED on the 35B: the temperature, thinking off and the one-call cost
 * (a copy of about 4-6k tokens, against about 5 minutes for a whole pitch set).
 */
export const PLANNER_REPAIR = Object.freeze({
  /** Repair calls on one page, across all its attempts; never counted as retakes. */
  maxPerPage: 3,
  temperature: 0.2,
  thinking: false,
});

interface AttemptRecord {
  readonly page: number;
  /** The written answer this row belongs to: a repair keeps its answer's number. */
  readonly attempt: number;
  /** The page's nth repair call (1 to `PLANNER_REPAIR.maxPerPage`); absent on a written answer. */
  readonly repair?: number;
  /** "unfit" only on a repair: its prompt, which carries the refused answer, does not fit the planner's context. */
  readonly outcome: "ok" | "invalid" | "truncated" | "unfit";
  readonly error?: string;
  readonly findings?: number;
  readonly retakeAsked?: boolean;
  /**
   * An invalid row only: the refused answer repeats this many runs of the
   * prompt's example or of another piece's words, so it was never shown back
   * in a repair (convention 8, NO BLEED 3). The runs are the check's; the
   * words are not recorded here.
   */
  readonly leaks?: number;
  /** Repair rows only: `metrics.thinking` describes the written answers. */
  readonly thinking?: boolean;
  readonly temperature?: number;
}

interface RunState {
  readonly pass: RoomPass;
  /** One row per call, in call order (only a call that ends the pass has none): row i is room_passes call_index i. */
  readonly attempts: AttemptRecord[];
  readonly signal: AbortSignal;
  calls: number;
  /** Written answers cut off at the budget so far: each raises the next written answer's budget (see `budgetFor`). */
  truncations: number;
  readonly guidance: ReturnType<typeof planningGuidanceInput>;
  /** The recorded version this pass revises, checked against the pass's recorded inputs; null when it revises none. */
  readonly base: PlanningRevisionBase | null;
  /** What this pass's own checked answers found, read with the version revised (`revisingOf`). */
  readonly found: PlanningFinding[];
  /** The pages the planner is asked for, in order, by index: every page, or only those a correction changes. */
  readonly asked: number[];
  readonly jobId: string;
  progress: PlanningExecutionProgress;
  lastProgressAt: number;
  /** A fresh live-placeholder reader for each call, when the stage has one (`provisionalPitches`). */
  readonly provisional: (() => (answerText: string) => readonly PlanningProvisionalPitch[]) | null;
}

/** The version this pass revises, as its stage reads it now; null when it revises none. */
function revisingOf(run: RunState): PlannerMergeRevision | null {
  return run.base ? { content: run.base.artifact.content, findings: [...(run.base.artifact.findings ?? []), ...run.found], guidance: run.guidance?.text ?? null } : null;
}

/** Which part a pass is on, among the pages it asks for: a Fix that asks for one page of five is not "part 4 of 5". */
function pageProgress(run: RunState, pageIndex: number): Pick<PlanningExecutionProgress, "page" | "pageCount"> {
  if (!run.asked.includes(pageIndex)) run.asked.push(pageIndex);
  return { page: run.asked.indexOf(pageIndex), pageCount: run.asked.length };
}

/** A recoverable observation in the existing trace history; it owns no job or decision. */
function executionProgress(run: RunState, given: Partial<PlanningExecutionProgress>, force = false): void {
  const patch = { ...given, ...(given.validationError ? { validationError: withoutPlannerIds(given.validationError) } : {}), ...(given.retryReason ? { retryReason: withoutPlannerIds(given.retryReason) } : {}) };
  const now = Date.now();
  const changedPhase = patch.phase !== undefined && patch.phase !== run.progress.phase;
  const changedModel = patch.model !== undefined && patch.model !== run.progress.model;
  run.progress = { ...run.progress, ...patch, updatedAt: new Date(now).toISOString() };
  if (!force && !changedPhase && !changedModel && now - run.lastProgressAt < 2_000) return;
  run.lastProgressAt = now;
  emitTrace({
    source: "planning", kind: "planning.execution", projectId: run.pass.projectId, jobId: run.jobId,
    message: `${run.progress.stage}: ${run.progress.phase}${run.progress.validationError ? ` · ${run.progress.validationError}` : ""}`,
    path: ["writers-room", run.progress.stage], meta: { ...run.progress },
  });
}

function executionFindings(findings: readonly PlanningFinding[]): NonNullable<PlanningExecutionProgress["findings"]> {
  return {
    block: findings.filter((finding) => finding.severity === "block").length,
    gate: findings.filter((finding) => finding.severity === "gate").length,
    report: findings.filter((finding) => finding.severity === "report").length,
  };
}

/** Shared request binding is part of every registered planner pass's version, not an artifact-local cache override. */
export const PLANNER_PROMPT_BINDING_VERSION = "request-guidance@1";
/**
 * `request-guidance@2` (2026-11-20): a run that revises a recorded version (a correction's base) binds that version
 * beside the guidance, as its own delimited block (`withRevisionBase`). It is the registered pass's
 * `revisionPassVersion`; a run that revises nothing binds exactly `@1`'s prompt and records `@1`.
 *
 * `request-guidance@3` (2026-12-04): the Director's Fix binds every finding the version carries (`filmFixRemainder`), and
 * a Fix of a shot list asks only for the pages that hold a flagged shot (`keptPages`), each shown its neighbours. This
 * version is a reuse identity alone: nothing recorded under `@1` or `@2` is read differently, goes out of date or runs again.
 */
export const PLANNER_REVISION_BINDING_VERSION = "request-guidance@3";

/**
 * THE VERSION BEING REVISED, IN FRONT OF THE PLANNER. Before the guidance (whose fix note points at it), in the last
 * user message, so a repair (which repeats the prompt byte for byte) and a retake carry it too. A prompt with no base
 * is returned unchanged.
 */
function withRevisionBase(messages: ChatMsg[], base: PlanningRevisionBase | null, view: PlannerRevisionView | null, guidance: string | null): ChatMsg[] {
  if (!base || !view) return messages;
  const last = messages.map((message) => message.role).lastIndexOf("user");
  if (last < 0) throw new Error("A planner request revising a recorded version needs a user message.");
  /* A Fix's findings that its note had no room for: none is dropped (`filmFixRemainder`). */
  const unsaid = filmFixRemainder(guidance, base.artifact.content, base.artifact.findings ?? [], view.covers);
  const block = [
    `The following is the version being revised: version ${base.artifact.version} of this proposal, recorded before this request${base.artifact.status === "accepted" ? "" : " and not accepted"}. Revise it: change what this request asks for, and keep every other part of it exactly as written, in the answer form this prompt asks for. Where it disagrees with the source above, the source wins. It grants no artistic or production approval.${view.part ? ` ${view.part}` : ""}`,
    "VERSION_BEING_REVISED_JSON: " + JSON.stringify({ version: 1, sourceRef: base.ref, sha256: base.sha, artifactVersion: base.artifact.version, ...(view.part ? { part: view.part } : {}), content: view.content }),
    ...(unsaid.length ? [`The checks also found the following in ${view.covers ? "the part of it shown here" : "it"}, which this request's guidance had no room for. Correct each one as well:`, "CHECKS_ALSO_FOUND_JSON: " + JSON.stringify(unsaid)] : []),
  ].join("\n");
  return messages.map((message, index) => index === last ? { ...message, content: `${message.content}\n\n${block}` } : message);
}

/** What this page shows of the version being revised: the stage's own view, or the recorded content whole. */
function revisionViewFor<Material, Page, T>(def: PlannerStageDefinition<Material, Page, T>, run: RunState, material: Material, page: Page): PlannerRevisionView | null {
  if (!run.base) return null;
  return def.revisionView ? def.revisionView(run.base.artifact.content, material, page, revisingOf(run)) : { content: run.base.artifact.content, part: null };
}

function withRequestGuidance(messages: ChatMsg[], guidance: ReturnType<typeof planningGuidanceInput>): ChatMsg[] {
  if (!guidance) return messages;
  const last = messages.map((message) => message.role).lastIndexOf("user");
  if (last < 0) throw new Error("A planner request with artist guidance needs a user message.");
  const block = [
    "The following is this request's artist guidance for the proposal. It is separate from accepted story/design source, changes no schema or source fact, and grants no artistic or production approval.",
    "ARTIST_REQUEST_GUIDANCE_JSON: " + JSON.stringify({ version: 1, sourceRef: guidance.ref, sha256: guidance.sha, text: guidance.text }),
  ].join("\n");
  return messages.map((message, index) => index === last ? { ...message, content: `${message.content}\n\n${block}` } : message);
}

/** The stage's budget for this material, before any cut grows it; a repair's budget. */
function baseBudget<Material>(
  def: { readonly brain: PlannerBrainSettings; readonly budget?: (material: Material) => number },
  material: Material,
): number {
  return def.budget ? def.budget(material) : def.brain.maxTokens;
}

/**
 * THE BUDGET GROWS AFTER A CUT ANSWER. The budget is thinking AND answer, and
 * "write it SHORTER" does not bound the thinking, so a pass whose reasoning
 * outgrew its budget was cut three times and failed after half an hour
 * (review 2026-09-24; no stage's budget is measured on the 35B yet). Each cut
 * adds half the stage's budget, up to twice it.
 */
function budgetFor<Material>(
  def: { readonly brain: PlannerBrainSettings; readonly budget?: (material: Material) => number },
  material: Material,
  truncations: number,
): number {
  return Math.round(baseBudget(def, material) * Math.min(2, 1 + 0.5 * truncations));
}

/** The prompt a refused answer was written for, as sent, and its JSON object exactly as the planner wrote it. */
interface RefusedAnswer {
  readonly prompt: readonly ChatMsg[];
  readonly json: string;
  /** `json` as read: what the leak check holds before a repair shows it back. */
  readonly value: unknown;
}

/** The leak findings on every string a refused answer holds, against the exemplar and every other piece. */
type RefusedLeakProbe = (value: unknown) => readonly PlanningFinding[];

/**
 * A MERGE SENDS PAGES BACK (convention 7). Each entry names a page (its index in `pages`) and what the whole refused
 * in it, in words the planner can act on, as a parse refusal would say it.
 */
export class PlannerPageRefusal extends Error {
  readonly refusals: readonly { readonly page: number; readonly error: string }[];
  constructor(refusals: readonly { readonly page: number; readonly error: string }[]) {
    super(refusals.map((row) => `page ${row.page + 1}: ${row.error}`).join(" "));
    this.name = "PlannerPageRefusal";
    this.refusals = refusals;
  }
}
/** Times a merge may send pages back before its refusal ends the pass. */
export const PLANNER_MERGE_ROUNDS = 2;

type OneAnswer<T> =
  /* `source`: the prompt and JSON the value was read from, so a merge's refusal can be repaired like a parse's. */
  | { readonly kind: "ok"; readonly value: T; readonly findings: readonly PlanningFinding[]; readonly source: RefusedAnswer }
  /* `refused` only when the stage's parse refused JSON that was read: an unreadable answer has nothing to repair. */
  | { readonly kind: "invalid"; readonly error: string; readonly refused: RefusedAnswer | null }
  | { readonly kind: "truncated"; readonly error: string }
  | { readonly kind: "unfit"; readonly error: string };

type Sent =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "truncated"; readonly error: string }
  | { readonly kind: "unfit"; readonly error: string };

const TRUNCATED_RETAKE = "- The last answer ran past its length limit and was cut off, so it was thrown away unread. Think more briefly and write it again: keep every field to its stated length.";

/** One planner call inside the room pass, so every call is recorded, a repair's as much as a written answer's. */
async function callPlanner(
  run: RunState,
  prompt: readonly ChatMsg[],
  settings: { readonly thinking: boolean; readonly temperature: number; readonly maxTokens: number; readonly jsonSchema?: Readonly<Record<string, unknown>> },
  repair: boolean,
): Promise<Sent> {
  if (run.signal.aborted) throw new Error("The planning pass was cancelled.");
  run.calls += 1;
  run.pass.attempt(run.calls);
  /* Each call starts its placeholders empty: a retake or a repair writes every pitch again. */
  const provisional = run.provisional ? run.provisional() : null;
  const placeholders = (text: string): Partial<PlanningExecutionProgress> => {
    if (!provisional) return {};
    try { return { provisionalPitches: provisional(text) }; } catch { return {}; }
  };
  /* And its thoughts empty: what the live panel shows is always THIS call's thinking, never the refused answer's. */
  executionProgress(run, {
    calls: run.calls, callIndex: run.calls - 1, repair, phase: "reading",
    answerPieces: 0, thinkingPieces: 0, answerChars: 0, answerPreview: "", answerPreviewTruncated: false,
    thinkingPreview: "", thinkingChars: 0,
    validationError: null, ...(provisional ? { provisionalPitches: [] } : {}),
  }, true);
  try {
    const text = await run.pass.chat([...prompt], {
      role: "planner",
      thinking: settings.thinking,
      maxTokens: settings.maxTokens,
      temperature: settings.temperature,
      ...(settings.jsonSchema !== undefined ? { jsonSchema: settings.jsonSchema } : {}),
      /* A cancel from the queue stops the planner writing, not only the next call. */
      signal: run.signal,
      onProgress: (progress) => {
        const text = progress.answerText ?? "";
        const before = run.progress.provisionalPitches?.length ?? 0, closed = placeholders(text);
        executionProgress(run, {
          phase: progress.pieces > 0 ? "writing" : (progress.thinkingPieces ?? 0) > 0 ? "thinking" : "reading",
          answerPieces: progress.pieces, thinkingPieces: progress.thinkingPieces ?? 0,
          answerChars: text.length, answerPreview: text.slice(0, 6_000), answerPreviewTruncated: text.length > 6_000,
          /* The newest thinking rides the same two-second publication as everything else here: no extra rows. */
          thinkingPreview: progress.thinkingText ?? "", thinkingChars: progress.thinkingChars ?? 0,
          ...(progress.model !== undefined ? { model: progress.model } : {}), ...closed,
        /* A pitch that just closed is published at once, not on the next two-second tick. */
        }, (closed.provisionalPitches?.length ?? 0) !== before);
      },
      onResult: (result) => executionProgress(run, { model: result.model }),
    });
    executionProgress(run, {
      phase: "validating", answerChars: text.length, answerPreview: text.slice(0, 6_000), answerPreviewTruncated: text.length > 6_000,
      ...placeholders(text),
    }, true);
    return { kind: "text", text };
  } catch (error) {
    executionProgress(run, { phase: "validating", validationError: error instanceof Error ? error.message.slice(0, 1_000) : String(error).slice(0, 1_000) }, true);
    if (run.signal.aborted) throw new Error("The planning pass was cancelled.");
    /* A cut answer is a failed attempt, never an answer; anything else (the planner down) ends the pass. */
    if (error instanceof BrainError && error.code === "truncated") return { kind: "truncated", error: error.message };
    /*
     * Only a repair's prompt is longer than the stage sized it: it carries the
     * refused answer. One that cannot fit the context falls back to a written
     * answer; it never ends the pass.
     */
    if (repair && error instanceof BrainError && error.status === 413) return { kind: "unfit", error: error.message };
    throw error;
  }
}

function readAnswer<Material, Page, T>(
  def: PlannerStageDefinition<Material, Page, T>,
  text: string,
  prompt: readonly ChatMsg[],
  material: Material,
  page: Page,
  previous: PlannerPrevious<T> | null,
): OneAnswer<T> {
  const json = extractPlannerJson(text);
  if (!json.ok) return { kind: "invalid", error: json.error, refused: null };
  const parsed = def.parse(json.value, material, page, previous), source = { prompt, json: json.text, value: json.value };
  return parsed.ok
    ? { kind: "ok", value: parsed.value, findings: parsed.findings ?? [], source }
    : { kind: "invalid", error: parsed.error, refused: source };
}

/** A written answer: the stage's prompt, its thinking and temperature, and a budget grown by the cuts so far. */
async function answerOnce<Material, Page, T>(
  def: PlannerStageDefinition<Material, Page, T>,
  run: RunState,
  material: Material,
  page: Page,
  retake: readonly string[] | null,
  previous: PlannerPrevious<T> | null,
): Promise<OneAnswer<T>> {
  const prompt = withRequestGuidance(withRevisionBase(def.messages(material, page, retake, previous), run.base, revisionViewFor(def, run, material, page), run.guidance?.text ?? null), run.guidance);
  const sent = await callPlanner(run, prompt, {
    thinking: def.brain.thinking,
    temperature: def.brain.temperature,
    maxTokens: budgetFor(def, material, run.truncations),
    ...(def.jsonSchema ? { jsonSchema: def.jsonSchema(material, page) } : {}),
  }, false);
  if (sent.kind === "truncated") run.truncations += 1;
  if (sent.kind !== "text") return sent;
  return readAnswer(def, sent.text, prompt, material, page, previous);
}

/**
 * A repair (convention 8): the refused answer's own prompt with one repair
 * block appended to its user message, parsed against the SAME `previous` as
 * the answer it repairs. A second repair repeats the ORIGINAL prompt with the
 * latest refused answer, never a block inside a block.
 */
async function repairOnce<Material, Page, T>(
  def: PlannerStageDefinition<Material, Page, T>,
  run: RunState,
  material: Material,
  page: Page,
  previous: PlannerPrevious<T> | null,
  refused: RefusedAnswer,
  refusal: string,
): Promise<OneAnswer<T>> {
  const sent = await callPlanner(run, withRepairBlock(refused.prompt, refused.json, refusal), {
    thinking: PLANNER_REPAIR.thinking,
    temperature: repairTemperature(def),
    /* The base budget: with thinking off it holds the answer alone, and a grown one could outrun the context with the answer shown back. */
    maxTokens: baseBudget(def, material),
    ...(def.jsonSchema ? { jsonSchema: def.jsonSchema(material, page) } : {}),
  }, true);
  /* A cut repair does not grow the next written answer's budget: it had no thinking to outgrow. */
  if (sent.kind !== "text") return sent;
  return readAnswer(def, sent.text, refused.prompt, material, page, previous);
}

/** The same messages, the last user message with the repair block after it; still one system and one user message (NO BLEED 2). */
function withRepairBlock(prompt: readonly ChatMsg[], json: string, refusal: string): ChatMsg[] {
  const last = prompt.map((message) => message.role).lastIndexOf("user");
  if (last < 0) throw new Error("A planner prompt without a user message cannot be repaired.");
  return prompt.map((message, index) => (index === last ? { ...message, content: `${message.content}\n\n${repairBlock(json, refusal)}` } : { ...message }));
}

const refusedLine = (error: string) => `- The last answer could not be used: ${error}`;

function invalidRetake(answer: Exclude<OneAnswer<unknown>, { kind: "ok" }>): string[] {
  return answer.kind === "truncated" ? [TRUNCATED_RETAKE] : [refusedLine(answer.error)];
}

/** A repair is never hotter than the stage's own written answer. */
export function repairTemperature(def: { readonly brain: { readonly temperature: number } }): number {
  return Math.min(PLANNER_REPAIR.temperature, def.brain.temperature);
}

/* A repair row says which repair it was and how it was asked; a written answer's row says nothing more. */
function repairFields(repair: number, temperature: number): Pick<AttemptRecord, "repair" | "thinking" | "temperature"> {
  return repair > 0 ? { repair, thinking: PLANNER_REPAIR.thinking, temperature } : {};
}

interface Candidate<T> {
  readonly value: T;
  readonly findings: readonly PlanningFinding[];
  /** The answer it was read from (absent once a stage's `check` normalised it). */
  readonly source?: RefusedAnswer;
}

/**
 * Answers one page: a schema refusal repaired first (convention 8), then
 * retaken on a refusal the repairs could not clear or would leak, a cut
 * answer, or (with `checked`) a finding that asks for one. `leaks` is held on
 * every page, `checked` or not: a page of a multi-page stage is checked only
 * once merged, but its refused answer would be shown back on its own.
 */
async function answerPage<Material, Page, T>(
  def: PlannerStageDefinition<Material, Page, T>,
  run: RunState,
  material: Material,
  page: Page,
  pageIndex: number,
  checked: ((value: T) => Candidate<T>) | null,
  leaks: RefusedLeakProbe,
  /* A page the merge sent back: its first answer is already a retake, told `retake`, numbered after its earlier ones. */
  again: { readonly retake: readonly string[]; readonly firstAttempt: number } | null = null,
): Promise<Candidate<T>> {
  const maxRetakes = Math.min(2, Math.max(0, def.maxRetakes ?? 2));
  const candidates: Candidate<T>[] = [];
  let retake: string[] | null = again ? [...again.retake] : null;
  let onceSpent = false;
  /* The answer a partial retake builds on: the best checked one so far. */
  let previous: PlannerPrevious<T> | null = null;
  /* Repairs made on this page, across its attempts: bounded, and never a retake. */
  let repairs = 0;
  /* The page's attempts are numbered on from any it had before the merge sent it back. */
  const first = again?.firstAttempt ?? 1, last = first + maxRetakes;
  for (let attempt = first; attempt <= last; attempt += 1) {
    /* A retake starts with no placeholders and no thoughts: the last answer's are never shown under the new attempt number. */
    executionProgress(run, { ...pageProgress(run, pageIndex), attempt, maxAttempts: last, ...(attempt > 1 ? { retakes: run.progress.retakes + 1 } : {}),
      thinkingPreview: "", thinkingChars: 0, ...(run.provisional ? { provisionalPitches: [] } : {}) }, true);
    let answer: OneAnswer<T> = await answerOnce(def, run, material, page, retake, previous);
    /* 0 while the answer is the written one; n once it is the page's nth repair. */
    let repair = 0;
    /* The refusal the current repair was asked to correct. */
    let asked: string | null = null;
    /* Every distinct schema refusal this attempt's chain met: the parsers stop at the first, so a repair can uncover the next. */
    const refusals: string[] = [];
    while (answer.kind !== "ok") {
      /*
       * NO BLEED 3, before anything is shown back: a repair would put this
       * answer's words in the prompt and ask for them kept word for word.
       */
      const leaked = answer.kind === "invalid" && answer.refused ? leaks(answer.refused.value).length : 0;
      run.attempts.push({
        page: pageIndex,
        attempt,
        ...repairFields(repair, repairTemperature(def)),
        outcome: answer.kind,
        error: answer.error.slice(0, 500),
        ...(leaked ? { leaks: leaked } : {}),
      });
      executionProgress(run, { phase: "validating", validationError: answer.error.slice(0, 1_000) }, true);
      /* A cut answer, an unreadable one, or a repair that did not fit: nothing to repair. */
      if (answer.kind !== "invalid" || !answer.refused) break;
      if (!refusals.includes(answer.error)) refusals.push(answer.error);
      /* Another piece's words, or the prompt's example: rewritten from the refusal alone, never repaired. */
      if (leaked) break;
      /* Stalled: the repair left standing the very refusal it was asked to correct. */
      if (answer.error === asked) break;
      if (repairs >= PLANNER_REPAIR.maxPerPage) break;
      asked = answer.error;
      repairs += 1;
      repair = repairs;
      executionProgress(run, { phase: "retrying", repair: true, retryReason: answer.error.slice(0, 1_000) }, true);
      answer = await repairOnce(def, run, material, page, previous, answer.refused, answer.error);
    }
    if (answer.kind !== "ok") {
      /*
       * A whole new answer, as before repairs: told what was refused (every
       * refusal the chain met, never the answer) and, while building on kept
       * parts, what is still owed.
       */
      retake = [
        ...(refusals.length ? refusals.map(refusedLine) : invalidRetake(answer)),
        ...(previous ? planningRetakeLines(previous.findings, previous.onceSpent) : []),
      ];
      if (attempt < last) executionProgress(run, { phase: "retrying", repair: false, retryReason: retake.join("\n").slice(0, 2_000) }, true);
      continue;
    }
    /* A repaired answer is an answer: checked, leak-checked and retaken exactly like a written one. */
    const found = checked ? checked(answer.value) : { value: answer.value, findings: [] };
    const candidate: Candidate<T> = { value: found.value, findings: [...answer.findings, ...found.findings], ...(found.value === answer.value ? { source: answer.source } : {}) };
    candidates.push(candidate);
    const asks = candidate.findings.filter((finding) => planningFindingAsksRetake(finding, onceSpent));
    run.attempts.push({
      page: pageIndex,
      attempt,
      ...repairFields(repair, repairTemperature(def)),
      outcome: "ok",
      findings: candidate.findings.length,
      retakeAsked: asks.length > 0 && attempt < last,
    });
    executionProgress(run, { phase: "validating", findings: executionFindings(candidate.findings), validationError: null }, true);
    if (asks.length === 0) break;
    retake = planningRetakeLines(candidate.findings, onceSpent);
    if (attempt < last) executionProgress(run, { phase: "retrying", repair: false, retryReason: retake.join("\n").slice(0, 2_000) }, true);
    /* The once-findings asking THIS retake are asked by it; after it they are spent. */
    const spentBefore = onceSpent;
    if (asks.some((finding) => finding.retake === "once")) onceSpent = true;
    if (def.partialRetake) previous = { ...bestCandidate(candidates), onceSpent: spentBefore };
  }
  if (candidates.length === 0) {
    const reasons = run.attempts
      .filter((row) => row.page === pageIndex)
      .map((row) => `attempt ${row.attempt}${row.repair ? `, repair ${row.repair}` : ""}: ${row.outcome}${row.error ? ` (${withoutPlannerIds(row.error)})` : ""}`);
    const repaired = repairs ? ` and ${repairs} repair${repairs === 1 ? "" : "s"}` : "";
    throw new Error(`No usable answer in ${maxRetakes + 1} attempts${repaired}. ${reasons.join("; ")}`);
  }
  return bestCandidate(candidates);
}

/**
 * A page the merge refused (convention 7): its own answer repaired first, told what the whole refused (convention 8),
 * then, if the repair is refused, cut or would leak, a whole new page told that refusal. Every call has its row.
 */
async function answerPageAgain<Material, Page, T>(
  def: PlannerStageDefinition<Material, Page, T>,
  run: RunState,
  material: Material,
  page: Page,
  pageIndex: number,
  part: Candidate<T>,
  refusal: string,
  leaks: RefusedLeakProbe,
): Promise<Candidate<T>> {
  const rows = run.attempts.filter((row) => row.page === pageIndex);
  const attempt = Math.max(0, ...rows.map((row) => row.attempt));
  const told = [refusedLine(refusal)];
  if (part.source && !leaks(part.source.value).length) {
    const repair = rows.filter((row) => row.repair !== undefined).length + 1;
    executionProgress(run, { ...pageProgress(run, pageIndex), phase: "retrying", repair: true, retryReason: refusal.slice(0, 1_000) }, true);
    const answer = await repairOnce(def, run, material, page, null, part.source, refusal);
    if (answer.kind === "ok") {
      run.attempts.push({ page: pageIndex, attempt, ...repairFields(repair, repairTemperature(def)), outcome: "ok", findings: answer.findings.length, retakeAsked: false });
      return { value: answer.value, findings: answer.findings, source: answer.source };
    }
    run.attempts.push({ page: pageIndex, attempt, ...repairFields(repair, repairTemperature(def)), outcome: answer.kind, error: answer.error.slice(0, 500) });
    if (answer.kind === "invalid" && answer.error !== refusal) told.push(refusedLine(answer.error));
  }
  return answerPage(def, run, material, page, pageIndex, null, leaks, { retake: told, firstAttempt: attempt + 1 });
}

/* Fewest blocks, then fewest gates; the later answer on a tie (it was told what to fix). */
function bestCandidate<T>(candidates: readonly Candidate<T>[]): Candidate<T> {
  return candidates.reduce((best, next) => (planningFindingWeight(next.findings) <= planningFindingWeight(best.findings) ? next : best));
}

/* ----------------------------------------------------------------- a pass */

export async function runPlannerStage<Material, Page, T>(
  def: PlannerStageDefinition<Material, Page, T>,
  context: PlanningPassContext,
): Promise<PlanningPassResult> {
  const started = Date.now();
  const material = await def.gather(context);
  /*
   * This piece's own words and the library's shared material are quoted, not borrowed (`libraryWordTexts`), and its own
   * names are left out of every run (`leakIndex`).
   */
  const index: LeakIndex = leakIndex([exemplarLeakSource(), ...(await otherProjectLeakSources(context.projectId))], {
    own: [...ownWordTexts(context.project), ...(await libraryWordTexts())],
    vocabulary: leakVocabulary(def.ownNames?.(material) ?? []),
  });
  const checked = (value: T): Candidate<T> => {
    const result = def.check(value, material);
    return { value: result.value, findings: [...result.findings, ...leakFindings(def.leakFields(result.value), index)] };
  };
  /* A one-page correction keeps what its request did not ask to change; what its own answer is then found with may change on the retake. */
  const checkedWhole = (value: T): Candidate<T> => {
    const revising = revisingOf(run), found = checked(def.keepRevised && revising ? def.keepRevised(value, material, revising) : value);
    run.found.push(...found.findings);
    return found;
  };
  /* A refused answer, before a repair shows it back: every string it holds, against the same sources (convention 8). */
  const leaks: RefusedLeakProbe = (value) => leakFindings(jsonStringFields(value), index);
  /*
   * THE PLANNER IS STARTED HERE, OR NOT AT ALL (D6). Before the room pass
   * opens, so a pass held back for renders records no call it never made.
   */
  await context.ensurePlanner();
  const pass = startRoomPass({ pass: def.roomPass, projectId: context.projectId }, { brain: plannerBrain });
  const guidance = planningGuidanceInput(context.stage, context.key, context.note);
  if (guidance && context.inputs[guidance.ref] !== guidance.sha) {
    pass.finish({ status: "failed", summary: "The frozen request guidance does not match this pass's recorded input." });
    throw new Error("The frozen request guidance does not match this pass's recorded input.");
  }
  /*
   * THE VERSION BEING REVISED IS THE ONE RECORDED, AND A RECORDED ONE IS SHOWN. The base must be this stage's own
   * version of this key, in this project, with the content its sha names, recorded in the inputs under its ref; and an
   * input naming a base the pass was not handed would record a revision whose prompt never saw it.
   */
  const base = context.base ?? null;
  const recordedBases = Object.keys(context.inputs).filter(isPlanningBaseRef);
  if (base ? recordedBases.length !== 1 || recordedBases[0] !== base.ref || context.inputs[base.ref] !== base.sha || base.artifact.contentSha !== base.sha
    || planningSha(base.artifact.content) !== base.sha || base.artifact.projectId !== context.projectId || base.artifact.kind !== def.kind || base.artifact.key !== context.key
    : recordedBases.length > 0) {
    pass.finish({ status: "failed", summary: "The frozen version being revised does not match this pass's recorded input." });
    throw new Error("The frozen version being revised does not match this pass's recorded input.");
  }
  const run: RunState = {
    pass, attempts: [], signal: context.signal, calls: 0, truncations: 0, guidance, base, found: [], asked: [], jobId: context.jobId, lastProgressAt: 0,
    provisional: def.provisionalPitches ? () => def.provisionalPitches!(material) : null,
    progress: {
      version: 1, stage: context.stage, key: context.key, roomPassId: pass.id,
      ...(context.jobAttempt !== undefined ? { jobAttempt: context.jobAttempt } : {}),
      page: null, pageCount: null, attempt: null, callIndex: null, calls: 0, retakes: 0, repair: false,
      phase: "preparing", answerPieces: 0, thinkingPieces: 0, answerChars: 0, answerPreview: "", answerPreviewTruncated: false,
      thinkingPreview: "", thinkingChars: 0,
      model: null, updatedAt: new Date().toISOString(), provisional: true,
    },
  };
  try {
    const pages = def.pages ? def.pages(material) : [null as Page];
    /* A correction asks only for the pages it changes; the others stand as the version being revised has them. */
    const revising = revisingOf(run);
    const kept = pages.length > 1 && revising && def.keptPages ? def.keptPages(material, pages, revising) : [];
    const keeps = kept.length === pages.length && kept.some((part) => part === null) ? kept : pages.map(() => null);
    run.asked.push(...pages.flatMap((_page, index) => keeps[index] === null ? [index] : []));
    executionProgress(run, { pageCount: run.asked.length }, true);
    if (pages.length === 0) throw new Error("The pass has nothing to read.");
    let best: Candidate<T>;
    if (pages.length === 1) {
      best = await answerPage(def, run, material, pages[0], 0, checkedWhole, leaks);
    } else {
      if (!def.merge) throw new Error(`${def.stage} split its material into ${pages.length} pages and cannot merge them.`);
      const parts: Candidate<T>[] = [];
      for (let page = 0; page < pages.length; page += 1) {
        const standing = keeps[page];
        parts.push(standing !== null ? { value: standing, findings: [] } : await answerPage(def, run, material, pages[page], page, null, leaks));
      }
      /* A merged answer is checked once and recorded; its pages were each already read whole. */
      for (let round = 0; ; round += 1) {
        let merged: T;
        try {
          merged = def.merge(parts.map((part) => part.value), material, revisingOf(run));
        } catch (error) {
          if (!(error instanceof PlannerPageRefusal) || !error.refusals.length || round >= PLANNER_MERGE_ROUNDS
            || error.refusals.some((row) => !Number.isSafeInteger(row.page) || row.page < 0 || row.page >= pages.length)) throw error;
          for (const row of error.refusals) parts[row.page] = await answerPageAgain(def, run, material, pages[row.page], row.page, parts[row.page], row.error, leaks);
          continue;
        }
        best = checked(merged);
        break;
      }
    }
    const model = [...pass.calls].reverse().find((call) => call.answer !== null)?.brain.model ?? null;
    const repairs = run.attempts.filter((row) => row.repair !== undefined).length;
    const metrics = {
      attempts: run.attempts,
      calls: run.calls,
      /* Written answers past each page's first; a repair is never a retake (convention 8). */
      retakes: run.attempts.length - repairs - run.asked.length,
      repairs,
      pages: pages.length,
      /* Pages a correction left as the revised version had them: never sent to the planner. */
      ...(pages.length > run.asked.length ? { pagesKept: pages.length - run.asked.length } : {}),
      wallMs: Date.now() - started,
      promptChars: pass.calls.reduce((sum, call) => sum + call.messages.reduce((n, m) => n + m.content.length, 0), 0),
      thinking: def.brain.thinking,
      findings: best.findings.length,
    };
    const unresolved = best.findings.some((finding) => finding.severity === "block" || finding.severity === "gate");
    executionProgress(run, { phase: "settling", findings: executionFindings(best.findings), model, validationError: null }, true);
    pass.finish({
      status: unresolved ? "thin" : "ok",
      summary: `${def.summary(best.value)}${best.findings.length ? ` · ${best.findings.length} finding${best.findings.length === 1 ? "" : "s"}` : ""}`,
      result: metrics,
    });
    return { content: best.value, findings: best.findings, metrics: { ...metrics, ...(def.resultMetrics?.(best.value, material) ?? {}) }, model, roomPassId: pass.id };
  } catch (error) {
    executionProgress(run, { phase: context.signal.aborted ? "cancelled" : "failed", validationError: error instanceof Error ? error.message.slice(0, 1_000) : String(error).slice(0, 1_000) }, true);
    pass.finish({ status: "failed", summary: error instanceof Error ? error.message.slice(0, 300) : String(error), result: { attempts: run.attempts, calls: run.calls } });
    throw error;
  }
}

/** Register a Director pass with the planning runtime, under the conventions above. */
export function registerPlannerStage<Material, Page, T>(def: PlannerStageDefinition<Material, Page, T>): () => void {
  return registerPlanningPass(def.stage, {
    kind: def.kind,
    passVersion: `${def.passVersion}#${PLANNER_PROMPT_BINDING_VERSION}`,
    revisionPassVersion: `${def.passVersion}#${PLANNER_REVISION_BINDING_VERSION}`,
    order: def.order,
    inputs: def.inputs,
    ...(def.keys ? { keys: def.keys } : {}),
    ...(def.keysInOrder ? { keysInOrder: def.keysInOrder } : {}),
    ...(def.describeKey ? { describeKey: def.describeKey } : {}),
    ...(def.appliesTo ? { appliesTo: def.appliesTo } : {}),
    run: (context) => runPlannerStage(def, context),
    validate: def.validate,
    ...(def.project ? { project: def.project } : {}),
    ...(def.choose ? { choose: def.choose } : {}),
    ...(def.guard ? { guard: def.guard } : {}),
    ...(def.artistEdit ? { artistEdit: def.artistEdit } : {}),
  });
}

/** The recorded accepted input's content, or a refusal naming it: a pass never runs on an input it cannot read. */
export function requireInputContent(context: PlanningPassContext, ref: string): JsonValue {
  const artifact = context.readInput(ref);
  if (!artifact) throw new Error(`The accepted ${ref} this pass was admitted with can no longer be read.`);
  return artifact.content;
}
