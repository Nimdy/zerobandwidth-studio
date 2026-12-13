/**
 * THE DIRECTOR'S CONTEXT PACK (#154): what the sidebar Director reads before
 * it answers the artist, built to a token budget and honest about every cut.
 *
 * The chat pack before this (`buildProjectPack`) was 9,000 characters cut by
 * length: beats at 80 characters and prompts at 110 with no sign of either,
 * the legacy `Shot.prompt` shown as the keyframe prompt, and no brief,
 * treatment, treatment card, look, official cast or places, or accepted still
 * direction at all. A Director that has not read the brief cannot cite it, and
 * a pack that is silently short reads to the model as complete.
 *
 * So the pack is SECTIONS, in a stable-first order (what changes least leads,
 * so a repeated conversation shares the longest prefix):
 *
 *   capabilities, look, the artist's original brief, the film as it is now,
 *   treatment, treatment card, cast and places, board rows, the focused Shot
 *   in full, the Director program, the project records, what the artist can
 *   do about this question, then the recent conversation turns as messages.
 *
 * The budget fills in a DIFFERENT order, by what an answer needs most: the
 * focused Shot, the program, the look, the brief, the turns, the treatment
 * card, cast and places, the board, the treatment, which is the longest text
 * and the only one the card already reads back, then the film as it is now
 * and the question's operations (the records lead on a reading of the current
 * production). Capabilities are never cut.
 * A section that does not fit whole is shortened or left out, and the
 * section's own heading says so with the counts ("treatment: read 2400 of
 * 5940 characters"). An absent section says the project has none, which is a
 * fact about the project and not an omission.
 *
 * Pure: the token counter is injected (the brain's own tokenizer in the
 * route, with its existing fallback), nothing here reads a store, and nothing
 * here reaches a render. This is Director context only; no word of it is
 * bound to a still or a clip.
 */

import { HELD_FRAMING_PHRASE } from "@/lib/projects/presets";
import { storyboardApprovalState, storyboardBuildRefusals } from "@/lib/projects/board-approval";
import { storyboardBoardFindingsNow } from "@/lib/projects/board-lint-context-server";
import { projectBibleContext, projectBibleSource } from "@/lib/projects/project-bible";
import { VOICE, type ChatMsg } from "@/lib/brain/prompts";
import { LTX25_MEASURED_SAFE_SECONDS } from "@/lib/comfy/ltx-timing";
import { LTX_MOTION_CAPABILITIES, ltxMotionCapabilitiesOn } from "@/lib/comfy/ltx-package-selection";
import { CAMERA_MOVE_EVIDENCE } from "@/lib/projects/camera-move-evidence";
import { directorMotionCraftReading } from "@/lib/director/craft-guidance";
import { DIRECTOR_CAMERA_WORDS, directorCraftFactsCarried, directorCraftFactsReading, type DirectorCraftFact } from "@/lib/director/craft-facts";
import { IDENTITY_FACE_SIZE_EVIDENCE } from "@/lib/studio/kernel/verdict";
import { DIRECTOR_ADVISOR_ONLY_MESSAGE } from "@/lib/director/authority";
import { capabilityVocabularyText } from "@/lib/director/capabilities";
import { DIRECTOR_NO_MODEL_SENTENCE, directorOperationCatalogueText, directorOperationWithExample } from "@/lib/director/operation-catalogue";
import { DIRECTOR_RECORDS_LEAD } from "@/lib/director/project-facts";
import { DIRECTOR_ANSWER_BUDGETS } from "@/lib/director/answer-budgets";
import { DIRECTOR_STEP_ORDER, directorUsesFilmPlanning, type DirectorProgram, type DirectorStep } from "@/lib/director/program";
import { filmCardGoesToProduction, filmCardRows, filmKeyCurrent, filmLiveKeys } from "@/lib/director/film-walk";
import { filmStepWords, type FilmNextStepView } from "@/lib/director/film-next-step";
import { parseStillDirection, type StillDirectionInput, type StillReferenceView } from "@/lib/projects/artist-still-direction";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { LTX_OFFERED_RENDER_BUDGET_IDS, LTX_RENDER_BUDGETS } from "@/lib/projects/ltx-render-budget";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { storyboardBoardStyleContract, storyboardCameraMove } from "@/lib/projects/storyboard-board-types";
import {
  parseStoryboardStyleContract,
  STORYBOARD_STILL_FINISHES,
  storyboardStyleContractIsEmpty,
  type StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";
import { treatmentCardContext } from "@/lib/projects/treatment-card";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { parseFilmPlaceV1, parseFilmPresenceV1 } from "@/lib/projects/planning/film-design";
import { filmPassageWords } from "@/lib/projects/planning/film-interiors";
import { DIRECTOR_MOTION_REPLY_FORMAT, DIRECTOR_MOTION_REPLY_GUIDANCE, DIRECTOR_MOTION_REPLY_RULES } from "./motion-proposal";
import type { DirectorInstruction } from "./plain-names";
import { parseFilmNotesReading } from "@/lib/projects/planning/film-notes";
import type { PlanningArtifact } from "@/lib/projects/planning/staleness";
import type { DirectorConversationSnapshot, DirectorRetrievedMedia, DirectorStateRetrieval } from "@/lib/director/conversation-types";
import type { Character, Project, Shot } from "@/lib/projects/types";
import { stillLocationViewPhrase } from "@/lib/projects/still-location-view";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { DIRECTOR_MEDIA_STATE_WORDS, DIRECTOR_PACK_HEADINGS, DIRECTOR_PLAIN_WORDS, DIRECTOR_PROJECT_COUNT_LABELS, DIRECTOR_RECORDS_DATA_LEAD, directorMachineWords } from "@/lib/director/pack-labels";
import { directorFilmNow, directorFilmNowLines } from "@/lib/director/film-now";
import { directorShotDigest, directorShotDigestLead, directorShotDigestShots } from "@/lib/director/shot-digest";
import { directorOperationAreaRows, directorOperationAreas } from "@/lib/director/operation-areas";
import { directorQualityAsked } from "@/lib/director/question-route";
import { directorMessageIntent } from "@/lib/director/message-intent";
import { directorQualityIncompleteHeadline, directorQualityInspectedFrames, directorQualityStopHeadline } from "@/lib/director/quality-review-stop";

/* The pack's headings and the words its instructions use for them (`pack-labels.ts`, the one table the answer guard reads). */
const H = DIRECTOR_PACK_HEADINGS;
const machineWords = directorMachineWords;

/** A refusal the Director's reading wrote for the artist (the context does not fit, a required section is missing).
 * Typed so the conversation keeps its words; any other failure while reading is logged and answered with a fixed
 * sentence (lib/server/refusal-text.ts). */
export class DirectorReadingError extends Error {
  override name = "DirectorReadingError";
}


/**
 * A still or clip whose current bytes do not match its own render record, as the pack says it (plain names follow-up,
 * 2026-11-24: "not receipt-bound" was repeated to the artist, R020 of the replay).
 */
export const DIRECTOR_UNMATCHED_MEDIA_WORDS = "not matched to its render record";

export type DirectorPackSectionId =
  | "capabilities"
  | "look"
  | "brief"
  | "film-now"
  | "shots"
  | "treatment"
  | "bible"
  | "treatment-card"
  | "cast-places"
  | "board"
  | "focus"
  | "program"
  | "production"
  | "operations"
  | "conversation";

export type DirectorPackSectionStatus = "whole" | "shortened" | "omitted" | "absent";
export type DirectorPackUnit = "section" | "characters" | "entries" | "panels" | "turns";

export interface DirectorPackSection {
  readonly id: DirectorPackSectionId;
  readonly label: string;
  readonly status: DirectorPackSectionStatus;
  readonly unit: DirectorPackUnit;
  readonly shown: number;
  readonly total: number;
  /** Tokens this section cost counted on its own, its framing included. */
  readonly tokens: number;
  /** The omission exactly as the pack states it; null when whole or absent. */
  readonly note: string | null;
  /** Left out with no heading in the prompt: a section that fills last, whose heading did not fit either. */
  readonly silent?: true;
}

export interface DirectorContextPack {
  /** The brain call: the pack as one system message, the kept turns, then the artist's message. */
  readonly messages: readonly ChatMsg[];
  readonly sections: readonly DirectorPackSection[];
  /** The whole prompt, counted once more after assembly. */
  readonly promptTokens: number;
  readonly budgetTokens: number;
  /**
   * The measured facts the pack carried, with their register ids: the pack cites them in words, so their ids reach the
   * artist only as the answer's sources, the provenance the conversation's "Sources and timing" shows.
   */
  readonly measured: readonly DirectorCraftFact[];
  /**
   * The text the pack's instruction builder emitted (the head, and the motion reply guidance when it is appended), line by
   * line: the only text a copied run counts from in the answer guard. Never the facts, the capabilities or the artist's
   * words; the head's own fact line (the project's name, kind and size) is left out (review of d1104688). The motion
   * reply's format block is marked as one (`{ format }`), all of it a directive.
   */
  readonly instructions: readonly DirectorInstruction[];
}

export interface DirectorTurn {
  readonly role: "user" | "assistant";
  readonly text: string;
  /** An assistant turn's recorded first-conversation reply, so a tapped answer can be read with its question. */
  readonly starter?: unknown;
  /**
   * When the turn was saved (its message's `ts`), and what wrote it on what authority as one comparable key (`authority`):
   * set by the conversation's window builder (`directorTurn` in `conversation-server.ts`), absent on turns built elsewhere.
   * Read only to show a run of identical replies once (`collapsedRepeats`); a turn without both is never collapsed.
   */
  readonly ts?: string;
  readonly authority?: string;
  /**
   * A reply whose model words were never delivered (r9, `directorUndeliveredReply`): the stored text is the server's withholding
   * or failure stand-in, so the pack never gives it to a model as the Director's previous speech. The conversation section
   * names the event in the Studio's voice in its system text instead (`conversationSource`). Absent on every other turn.
   */
  readonly undelivered?: { readonly cause: "withheld" | "failed"; readonly by: readonly string[] };
}

export interface DirectorContextPackInput {
  /**
   * r13: a one-line anchor said right before the question when the Director's reading grounded a discussion on a Shot (the
   * route's semantic focus): which Shot, and where its own words place it. Only that path sets it, so every other prompt is
   * byte-for-byte what it was.
   */
  readonly focusAnchor?: string | null;
  readonly project: Project;
  /** The Shot the artist selected or named; null when none. */
  readonly focusShot: Shot | null;
  /** The program as `directorProgram` derives it; null when it could not be read. */
  readonly program: DirectorProgram | null;
  /**
   * A Film's step as its card says it ("Step 6 of 7 · Motion"), read by `readDirectorFilmStep` from the same stage table
   * and program as the rest of this pack; null or absent when it is not a Film or the step could not be read. The pack
   * states the film's step from this alone (`programText`).
   */
  readonly filmStep?: FilmNextStepView | null;
  /** The saved transcript before this message, oldest first. */
  readonly turns: readonly DirectorTurn[];
  readonly message: string;
  readonly productionSummary?: string;
  /** The same project owners the conversation displays, before this turn. Never reconstructed from chat. */
  readonly production?: DirectorConversationSnapshot;
  readonly libraryCharacters?: readonly Character[] | null;
  /** Same-call optional motion preview; never acceptance or render authority. */
  readonly motionProposal?: boolean;
  /** Exact existing unaccepted candidate being revised, read from its authority store. */
  readonly motionRevision?: { readonly messageId: string; readonly candidateId: string; readonly candidateSha256: string;
    readonly fields: unknown; readonly motionPrompt: string };
  /** Focused conversational reading without renderer-field authoring authority. */
  readonly motionReading?: boolean;
  /**
   * Which machine this is. Passed in rather than looked up, because this module
   * reads no store and no environment -- and because a Director that guesses its
   * own hardware would recite capabilities the artist cannot run, which is the
   * exact defect this field was added to fix (2026-09-17: the 5090 was told
   * about Cinemagraph, a Spark-only adapter).
   */
  readonly hardwareProfileId: string;
}

export interface DirectorContextPackOptions {
  /** Counts a message list the way the brain will; `brainPromptTokens` in the route. */
  readonly countTokens: (messages: readonly ChatMsg[]) => Promise<number> | number;
  /** Prompt tokens the pack may spend. */
  readonly budgetTokens: number;
  readonly maxTurns?: number;
}

/** The recent turns a pack may carry, as the header chat's `askBrainDirector` keeps. */
export const DIRECTOR_MAX_TURNS = 8;
function locationCoverageRequest(input: DirectorContextPackInput): boolean {
  return !!input.production && /\b(?:locations?|places?|rooms?)\b/i.test(input.message)
    && /\b(?:how many|count|number|coverage|more|runtime|duration|length|minutes?)\b/i.test(input.message);
}
/** The answer a factual or creative turn asks for; a structured plan asks for more (`answer-budgets.ts`, which owns them). */
export const DIRECTOR_ANSWER_TOKENS = DIRECTOR_ANSWER_BUDGETS.factual;
/** A cast or place description past this is shortened in the pack, with the counts stated. */
export const DIRECTOR_SHORT_DESCRIPTION_CHARS = 240;

/** The brain endpoints that read a Director pack, by their role in `lib/brain/client.ts`: the 4B and the 35B planner. */
export type DirectorPackReader = "chat" | "planner";

/** The endpoint a pack is built for: which brain reads it, on which machine. */
export interface DirectorPackEndpoint {
  readonly role: DirectorPackReader;
  readonly hardwareProfileId: string;
}

/**
 * EACH ENDPOINT'S OWN CAP ON THE PACK (director architecture gap analysis P7, 2026-11-24). The cap was keyed by the
 * machine alone, `hardwareProfileId === "dgx-spark"`, for a reason that is the 4B's: the CPU conversation model can spend
 * its whole reply timeout reading a larger prompt (f5fdc71c, 2026-10-19, no measurement in the commit). Keyed by the
 * machine it bound every reader on the Spark, and the 35B motion specialist carried the same 4,096 as a literal of its
 * own (`motion-planning-server.ts`), so the 4B's limit silently bound a model that reads prompts 11 to 16 times faster.
 *
 * Each entry is one endpoint's, and one line:
 *   - the Spark's `chat` endpoint is the CPU 4B. 4,096 stays, measured: a 3,975-token pack reads at 116.6 tok/s at
 *     `-np 1 -fa off`, a 42.8 s turn, near the state and trivial bar of 45 s (MEASURED_REFERENCE §8dr, phase 2);
 *   - the Spark's `planner` endpoint is the GPU 35B. Held at 4,096, the 4B's value, until a blind ablation on recorded
 *     cells shows a larger pack answers better with no rise in invention (the gap analysis §2.4, which names 4,096
 *     compact against 8,192 operational). Raising it is this line and that measurement, nothing else. Its own client
 *     still refuses a prompt and answer that do not fit its served context, with the numbers.
 * No other machine has an entry, so every other machine keeps half its context less the answer, as before (the RTX
 * 5090's lane is frozen by owner order).
 */
export const DIRECTOR_PACK_ENDPOINT_CAPS: Readonly<Record<string, Readonly<Record<DirectorPackReader, number>>>> = Object.freeze({
  "dgx-spark": Object.freeze({ chat: 4096, planner: 4096 }),
});

/** The cap of the endpoint that reads the pack; null where it has none. Never the machine's alone. */
export function directorPackEndpointCap(endpoint: DirectorPackEndpoint, caps: typeof DIRECTOR_PACK_ENDPOINT_CAPS = DIRECTOR_PACK_ENDPOINT_CAPS): number | null {
  if (!endpoint || typeof endpoint !== "object" || (endpoint.role !== "chat" && endpoint.role !== "planner")) {
    /* A bare machine id is the old key: it would cap every reader on that machine with the 4B's limit. */
    throw new TypeError("A Director pack budget names the endpoint that reads it (its role and its machine), never the machine alone.");
  }
  return caps[endpoint.hardwareProfileId]?.[endpoint.role] ?? null;
}

/**
 * THE PROMPT BUDGET, from the brain's shared context. The brain runs four
 * slots on one KV cache, so a call reserves its prompt, its answer and a
 * margin out of the whole (`reserveBrainTokens`). The sidebar takes at most
 * HALF of it: enough for a full treatment on a normal piece, and a board pass
 * running beside a conversation still has the other half rather than waiting
 * behind it. The endpoint that reads the pack may cap it lower
 * (`DIRECTOR_PACK_ENDPOINT_CAPS`); with no endpoint named there is no cap.
 */
export function directorPackBudgetTokens(contextTokens: number, answerTokens: number, marginTokens: number, endpoint?: DirectorPackEndpoint,
  caps: typeof DIRECTOR_PACK_ENDPOINT_CAPS = DIRECTOR_PACK_ENDPOINT_CAPS): number {
  const reservation = Math.max(0, Math.floor(contextTokens / 2) - answerTokens - marginTokens);
  const cap = endpoint === undefined ? null : directorPackEndpointCap(endpoint, caps);
  return cap === null ? reservation : Math.min(reservation, cap);
}

/** The order the budget is spent in; capabilities are always kept and never listed here. */
/*
 * THE SECTIONS ADDED ON 2026-11-24 FILL LAST (review of f4be472a): filled right behind the records, the film as it is now
 * and its operations took a 40-Shot Film's selected Shot out of the pack, and its treatment and bible on a framing
 * question. Every section the pack carried before keeps its place and its budget; these take what is left.
 */
/*
 * THE SHOTS AT A GLANCE FILL LAST (gap analysis P3, 2026-11-24): they take only the room every other section leaves, as the
 * film as it is now and the operations do. Rebuilt offline on the nineteen recorded model cells of deploys 200 and 198:
 * filled right after the records, the digest was whole in every cell, and cost conversation turns in 5 and 3 cells, the
 * film as it is now in 1 and 3, and the operations in 3 and 3, the length question's own among them; on the 40-Shot scale
 * fixture the first digest shortened the treatment, which keeps its place by an earlier review's rule. Filled last it
 * evicts nothing; in v1's lines it is carried in 11 and 12 of the 19 (whole in 10 on each), but at most one line on the
 * two second-seed plan cells, whose conversation window holds the room. Whether it should outrank anything is for a
 * blind ablation (`ablation-cells-a.json`, arms "all" and "p3-early", measured on v2's words).
 */
const FILL_ORDER: readonly DirectorPackSectionId[] = Object.freeze([
  "focus", "production", "program", "look", "brief", "bible", "conversation", "treatment-card", "cast-places", "board", "treatment", "film-now", "operations", "shots",
]);
/*
 * Until their turn in the fill they cost nothing, and when not even their heading fits after it they say nothing: their
 * omission stays in the pack's sections (`silent`). A left-out heading never spends budget before what outranks it.
 */
const QUIET_WHEN_LEFT_OUT: ReadonlySet<DirectorPackSectionId> = new Set(["film-now", "shots", "operations"]);

const FIT = "to fit the Director's reading budget";

const STAGE_NAME: Record<ArtistStage, string> = {
  brief: "Brief", look: "Look", references: "References", board: "Board", still: "Still", motion: "Motion", edit: "Edit",
};

const VIEW_NAME: Record<StillReferenceView, string> = {
  source: "selected source image", body: "Full Body view", side: "Side view", back: "Back view",
};

interface Rendered {
  readonly system: string;
  readonly messages: readonly ChatMsg[];
  readonly shown: number;
  readonly note: string | null;
}

interface Source {
  readonly id: DirectorPackSectionId;
  readonly label: string;
  readonly unit: DirectorPackUnit;
  /** What the project holds, in units. Zero means the section is absent. */
  readonly total: number;
  /** The most the pack will carry; below `total` only for the turn window. */
  readonly max: number;
  render(shown: number): Rendered;
}

function heading(label: string, note: string | null): string {
  return note ? `## ${label} (${note})` : `## ${label}`;
}

/** Cut at a word when one is near, so a shortened text does not end mid-word; the count reports what is shown. */
function cutAtWord(text: string, length: number): string {
  if (length >= text.length) return text;
  if (length <= 0) return "";
  const cut = text.slice(0, length);
  const space = cut.search(/\s\S*$/);
  return (space > length * 0.8 ? cut.slice(0, space) : cut).trimEnd();
}

function absentSource(id: DirectorPackSectionId, label: string, unit: DirectorPackUnit, absent: string): Source {
  return { id, label, unit, total: 0, max: 0, render: () => ({ system: `${heading(label, null)}\n${absent}`, messages: [], shown: 0, note: null }) };
}

function textSource(id: DirectorPackSectionId, label: string, text: string, absent: string): Source {
  const body = text.trim();
  if (!body) return absentSource(id, label, "characters", absent);
  return {
    id, label, unit: "characters", total: body.length, max: body.length,
    render(shown) {
      if (shown >= body.length) return { system: `${heading(label, null)}\n${body}`, messages: [], shown: body.length, note: null };
      const cut = cutAtWord(body, shown);
      const note = `${id}: read ${cut.length} of ${body.length} characters; the rest was left out ${FIT}`;
      return { system: cut ? `${heading(label, note)}\n${cut}` : heading(label, note), messages: [], shown: cut.length, note };
    },
  };
}

function wholeSource(id: DirectorPackSectionId, label: string, text: string | null, absent: string): Source {
  const body = text?.trim() ?? "";
  if (!body) return absentSource(id, label, "section", absent);
  return {
    id, label, unit: "section", total: 1, max: 1,
    render(shown) {
      if (shown >= 1) return { system: `${heading(label, null)}\n${body}`, messages: [], shown: 1, note: null };
      const note = `${id}: left out, ${body.length} characters ${FIT}`;
      return { system: heading(label, note), messages: [], shown: 0, note };
    },
  };
}

function listSource(
  id: DirectorPackSectionId, label: string, unit: "entries" | "panels", noun: string,
  lead: string, rows: readonly string[], absent: string, empty: string,
): Source {
  if (!lead && rows.length === 0) return absentSource(id, label, unit, absent);
  const top = lead ? [lead] : [];
  return {
    id, label, unit, total: rows.length, max: rows.length,
    render(shown) {
      if (rows.length === 0) return { system: [heading(label, null), ...top, empty].join("\n"), messages: [], shown: 0, note: null };
      const kept = Math.max(0, Math.min(shown, rows.length));
      const note = kept < rows.length ? `${id}: ${kept} of ${rows.length} ${noun} shown; ${rows.length - kept} left out ${FIT}` : null;
      return { system: [heading(label, note), ...top, ...rows.slice(0, kept)].join("\n"), messages: [], shown: kept, note };
    },
  };
}

/**
 * A SAVED DIRECTOR TURN AS THE MODEL READS IT (wave 2, cap-system-voice). The records' lead and a fixed reply's closing
 * "no model was asked" are true of the turns that carry them and false of anything the model writes; with two or three
 * records answers in its window the 4B opened its own answer with the lead (3 of the evaluation's 10 general-pack model
 * answers, 2026-11-23). Both are taken out of the assistant turns it reads, wherever the lead stands (a scripted
 * fallback carries it mid-text), and nothing else changes: the same stored turn always reads the same, so the prompt
 * prefix the brain reuses is unchanged from turn to turn. The artist's own turns are never touched.
 */
export function directorTurnForModel(turn: Pick<DirectorTurn, "role" | "text">): string {
  if (turn.role !== "assistant") return turn.text;
  let text = turn.text.split(`${DIRECTOR_RECORDS_LEAD}\n\n`).join("");
  if (text.endsWith(DIRECTOR_NO_MODEL_SENTENCE)) text = text.slice(0, -DIRECTOR_NO_MODEL_SENTENCE.length).trimEnd();
  return text;
}

/**
 * The project's counts under their record keys. The pack presents them in the artist's words
 * (`directorProjectCountsAsPresented`); the conversation's invention check reads the same values under both forms
 * (`conversation-server.ts`), so a reply that quotes one with its true value, such as "generatedVideoClips: 0" (the 35B's
 * A041 in the 2026-11-23 replay) or "video clips made: 0", is not withheld as an invented setting, while a wrong value
 * still is.
 */
export function directorProjectCounts(project: Pick<Project, "shots">): { readonly shotCount: number; readonly generatedStills: number; readonly generatedVideoClips: number } {
  return { shotCount: project.shots.length, generatedStills: project.shots.filter(shot => !!shot.keyframe).length,
    generatedVideoClips: project.shots.filter(shot => !!shot.clip).length };
}

/**
 * THE SAME COUNTS AS THE PACK PRESENTS THEM (plain names, 2026-11-24): under the artist's words
 * (`DIRECTOR_PROJECT_COUNT_LABELS`), because the model repeats a key it reads ("(generatedVideoClips: 0)", the replay's
 * R016). The values are `directorProjectCounts`'s; the invention check reads both forms.
 */
export function directorProjectCountsAsPresented(project: Pick<Project, "shots">): Readonly<Record<string, number>> {
  return Object.fromEntries(Object.entries(directorProjectCounts(project)).map(([key, value]) => [DIRECTOR_PROJECT_COUNT_LABELS[key as keyof typeof DIRECTOR_PROJECT_COUNT_LABELS], value]));
}

/**
 * A RUN OF IDENTICAL DIRECTOR REPLIES, SHOWN ONCE (round 6, S6 RT16): eight copies of one stale notice filled the whole
 * window, so the artist's own earlier message never reached the model and it truthfully said the history held only
 * notices. Consecutive assistant turns collapse only when they are the same in words AND in what wrote them on what
 * authority (`DirectorTurn.authority`), and each carries its saved time; a starter reply (read with its question) and a
 * turn without both fields never collapse. The one copy shown says how many were saved and when the first and the last
 * were. In the model's window only: the saved conversation is unchanged.
 */
interface ConversationRow { readonly turn: DirectorTurn; readonly repeats: number; readonly lastTs: string | null }
function collapsedRepeats(turns: readonly DirectorTurn[]): ConversationRow[] {
  const out: { turn: DirectorTurn; repeats: number; lastTs: string | null }[] = [];
  for (const turn of turns) {
    const last = out.at(-1), prior = last?.turn;
    if (prior && turn.role === "assistant" && prior.role === "assistant" && prior.text === turn.text && turn.starter === undefined && prior.starter === undefined
      && typeof turn.ts === "string" && typeof prior.ts === "string" && typeof turn.authority === "string" && prior.authority === turn.authority) {
      last.repeats++; last.lastTs = turn.ts; continue;
    }
    out.push({ turn, repeats: 1, lastTs: turn.ts ?? null });
  }
  return out;
}
function conversationRowForModel({ turn, repeats, lastTs }: ConversationRow): string {
  const text = directorTurnForModel(turn);
  return repeats > 1 ? `${text}\n\n(This same reply, from the same source, was saved ${repeats} times in a row, the first at ${turn.ts} and the last at ${lastTs}; it is shown once.)` : text;
}
/**
 * WHAT THE STUDIO DID WITH AN EARLIER REPLY, IN ITS OWN VOICE (r9). A withheld or failed reply's stored words are the server's
 * stand-in; given to a model as an assistant turn, the 35B repeated one as its own answer (trace eabc4449). The event is kept
 * here instead, outside the dialogue and attributed to the Studio, so a follow-up ("why didn't you answer?") can be answered
 * from it: which artist message it answered (its first words), when it was saved, and what became of it, from the delivery
 * record alone. At most three are named, the most recent; the rest are counted. Null when the window holds none.
 */
const STUDIO_EVENTS_NAMED = 3;
const STUDIO_EVENT_EXCERPT_CHARS = 60;
function studioEventsText(rows: readonly ConversationRow[]): string | null {
  const lines = rows.flatMap((row, at) => {
    const undelivered = row.turn.undelivered;
    if (!undelivered) return [];
    const asked = rows.slice(0, at).reverse().find(earlier => earlier.turn.role === "user")?.turn.text.replace(/\s+/g, " ").trim() ?? "";
    const excerpt = asked.length > STUDIO_EVENT_EXCERPT_CHARS ? `${asked.slice(0, STUDIO_EVENT_EXCERPT_CHARS).trimEnd()}…` : asked;
    const why = undelivered.cause === "failed" ? "was not written: the model call did not complete"
      : undelivered.by.includes("source-changed") ? "was withheld by the Studio because the project's records changed while it was being written"
      : undelivered.by.includes("records-unread") ? "was withheld by the Studio because the records could not be read again after it was written"
      : "was withheld by the Studio because its checks left nothing of it to deliver";
    return [`the reply to the artist's message ${excerpt ? JSON.stringify(excerpt) : "before it"}${row.turn.ts ? ` (saved ${row.turn.ts})` : ""} ${why}${row.repeats > 1 ? ` (${row.repeats} times in a row)` : ""}`];
  });
  if (!lines.length) return null;
  const named = lines.slice(-STUDIO_EVENTS_NAMED), earlier = lines.length - named.length;
  return `Studio records, not dialogue (the Studio wrote these; the Director did not say them, and the artist was never shown those replies): ${named.join("; ")}${earlier ? `; and ${earlier} earlier reply${earlier === 1 ? "" : "s"} like them` : ""}.`;
}
function conversationSource(turns: readonly DirectorTurn[], maxTurns: number, artistOnly = false): Source {
  const label = H.conversation.heading;
  if (turns.length === 0) return absentSource("conversation", label, "turns", "This is the first message of the conversation.");
  const readableTurns = collapsedRepeats(artistOnly ? turns.filter(turn => turn.role === "user") : turns);
  return {
    id: "conversation", label, unit: "turns", total: turns.length, max: Math.min(readableTurns.length, maxTurns),
    render(shown) {
      const kept = Math.max(0, Math.min(shown, readableTurns.length));
      const rows = readableTurns.slice(readableTurns.length - kept), covered = rows.reduce((sum, row) => sum + row.repeats, 0);
      /* A withheld or failed stand-in is the Studio's words, never the Director's previous speech (r9): it is no message here,
         and the section's system text names what happened in the Studio's voice (`studioEventsText`). */
      const messages = rows.filter(row => !row.turn.undelivered).map((row): ChatMsg => ({ role: row.turn.role, content: conversationRowForModel(row) }));
      const events = studioEventsText(rows), eventsText = events ? `\n${events}` : "";
      const collapsed = rows.some(row => row.repeats > 1) ? " (a run of identical replies is shown once)" : "";
      /* Coverage is counted in TURNS, the section's unit (round-6 review): a window that carries every saved turn is whole even
         when a run of them is one message, and says so as N turns in M messages; it is never reported as a cut. */
      if (!artistOnly && covered === turns.length) {
        return { system: `${heading(label, null)}\nThe ${covered} saved turn${covered === 1 ? "" : "s"} follow as ${messages.length < covered ? `${messages.length} messages` : "messages"}, oldest first${collapsed}.${eventsText}`, messages, shown: covered, note: null };
      }
      const note = artistOnly
        ? `conversation: ${kept} recent artist turns follow; ${turns.length - covered} other saved turns, including earlier Director answers, are omitted. Current recorded facts govern this new recommendation; saved history is unchanged.`
        : `conversation: the ${covered} most recent of ${turns.length} saved turns follow${messages.length < covered ? ` as ${messages.length} messages${collapsed}` : ""}; ${turns.length - covered} earlier turn${turns.length - covered === 1 ? " is" : "s are"} not in this pack`;
      return { system: `${heading(label, note)}${eventsText}`, messages, shown: covered, note };
    },
  };
}

/**
 * WHAT THIS MACHINE CAN ACTUALLY DO, AND WHAT IT HAS MEASURED.
 *
 * Added 2026-09-17. Until then the Director was blind to both, and the blindness
 * was not theoretical: `capabilitiesText` listed every motion method in
 * `LTX_MOTION_CAPABILITIES` regardless of machine, so a producer on the 5090 was
 * told about Cinemagraph -- a Spark-only adapter whose weights are not on their
 * disk. The advice was refused at the door by `workflowPackagesHostRefusal`, but
 * only after they had been told to go and use it.
 *
 * The same silence covered the measured laws. The Director would happily suggest
 * a push-in on a wide shot, which this rig has watched grow a face inside a
 * chest, because nothing in its pack said so.
 *
 * Both are read from the live registries rather than retyped, so a new Spark-only
 * package or a new owner verdict reaches the Director's mouth automatically
 * instead of leaving a second copy to go stale.
 */
function rigRealityLines(hardwareProfileId: string): readonly string[] {
  const runnable = new Set<string>(ltxMotionCapabilitiesOn(hardwareProfileId));
  const elsewhere = LTX_MOTION_CAPABILITIES
    .filter((capability) => !runnable.has(capability.id))
    .map((capability) => capability.label);
  const faces = IDENTITY_FACE_SIZE_EVIDENCE[hardwareProfileId] ?? null;
  const refuted = Object.values(CAMERA_MOVE_EVIDENCE)
    .filter((entry) => entry.refutedAt !== null)
    .map((entry) => `${entry.vendorTerm} at ${entry.refutedAt} framing or wider (measured on ${entry.measuredOnCast.join(", ")})`);

  return [
    "What THIS machine can do:",
    `- This machine: ${machineWords(hardwareProfileId)}.`,
    elsewhere.length === 0
      ? "- Every motion method offered by the app runs here."
      : `- Not installed here, never suggest them: ${elsewhere.join("; ")}. They run only on another machine and are refused by name at admission.`,
    ...(faces
      ? [`- Identity is a function of FACE SIZE on this rig: a face at or below ${faces.lostAtOrBelow}px of frame height is replaced by a generic one rather than blurred, and holds at or above ${faces.preservedAtOrAbove}px (${faces.provenance}). A clip cannot recover identity its keyframe threw away, so this is a framing decision, not a render setting.`]
      : []),
    ...(refuted.length > 0
      ? [`- Camera moves this rig has watched FAIL, and must not be suggested for the cast they were measured on: ${refuted.join("; ")}. A move is only good or bad AT a framing; the same moves were approved at chest framing.`]
      : []),
  ];
}

/**
 * THE MATCHED AREA'S OPERATIONS, IN THE ALWAYS-CARRIED SECTION, FOR A QUESTION OR GUIDANCE TURN (V1 closeout round 3, C5 inventions
 * 25 to 33). `operationsSource` fills last and a large Film's compact pack is spent before it, so on c5-05, c5-13, c5-15 and c5-19
 * the model never saw the area's operations and invented them or said the Studio cannot. For a turn whose message intent is a
 * question, an explanation, a how-to or guidance, only the rows of the areas the message names are carried here, bounded; the
 * treatment's priority and every other turn's prefix are unchanged.
 */
const GUIDANCE_AREA_KINDS: ReadonlySet<string> = new Set(["how-to", "explain"]);
const GUIDANCE_AREA_CHARS = 900;
export function guidanceOperationAreaLines(message: string, project?: Project): string[] {
  if (!message || !project || !GUIDANCE_AREA_KINDS.has(directorMessageIntent(message).kind)) return [];
  const section = directorOperationAreaRows({ message, project, current: null });
  if (!section) return [];
  const rows: string[] = []; let used = 0;
  for (const row of section.rows) { if (used + row.length > GUIDANCE_AREA_CHARS) break; rows.push(row); used += row.length; }
  return rows.length ? [`What the artist can do about this question: ${section.lead}`, ...rows] : [];
}
/**
 * A CHANGE OF FEEL ASKED OF THE STORY, ANSWERED AS GUIDANCE AND POINTED AT THE OPERATION (round 5, I15). "Make the ending warmer."
 * has no performing verb the Studio runs, so the model read the catalogue's "any other operation is not one the Director can start;
 * name the closest" and replied "I can't change the ending in the current treatment; the closest operation is revise story": a
 * refusal in place of the advice asked for. This reads the message by structure (a request whose target is not the cut, a quality
 * word of the route's own, the story area named) and carries, beside the area's operation rows, the instruction that the
 * quality asked is creative direction: answer from the story text above first, then name the operation that would write it.
 * Description only: nothing here parses a command or starts one, and the Director still changes nothing.
 */
const CREATIVE_CHANGE_KINDS: ReadonlySet<string> = new Set(["request", "change-elsewhere"]);
export function creativeChangeGuidanceLines(message: string, project?: Project): string[] {
  if (!message || !project) return [];
  const intent = directorMessageIntent(message);
  /* A plain change verb on the film's own story: not the cut, not a Director's-writing verb ("Suggest how to make the ending warmer": the model already answers it). */
  if (!CREATIVE_CHANGE_KINDS.has(intent.kind) || intent.parts.some(part => part.target === "cut" || part.target === "creative") || !directorQualityAsked(message)) return [];
  if (!directorOperationAreas(message).some(area => area.id === "story")) return [];
  return [`A change of feel asked of the story (warmer, darker, more tense) is creative direction, not an operation to refuse: first answer from the story text above, saying where it reads against the quality and giving two or three concrete changes of image, action or line; then name the operation that would write it, ${directorOperationWithExample("revise-story")}.`];
}
function capabilitiesText(hardwareProfileId: string, conversationalActions = false, retrieved = false, message = "", project?: Project): string {
  if (retrieved) return [
    `This machine: ${machineWords(hardwareProfileId)}. System/Engines observations in ${H.production.inline} distinguish host eligibility, listed weights and admission; listing a file does not verify its bytes. Never dispatch work to another host.`,
    `You, the Director, only propose; the artist presses. ${DIRECTOR_ADVISOR_ONLY_MESSAGE} The Studio can do every operation below when the artist asks or presses. Claim no action from this reply.`,
    "Accepted instructions, generated images and a person's verdict on an exact image are separate. A saved still uses its exact instruction and ordered inputs; queue time adds no words. Existing authorized serial execution does not require a manual click per image.",
    "Animation performs saved motion; editing joins clips. A suggestion saves no input and grants no GPU budget. Read-only conversation recovery grants no render authority.",
    "Camera words guide direction, not reliable stillness, travel amount or subject retention. Framing and blocking interact; use the cast-scoped measured evidence when supplied. A conditioned last image is a separate selected workflow capability, never a promise made by wording. Positive visible action avoids injected negations and equipment nouns.",
    /* The closed operations (director-architecture U5): read from the command union's catalogue, never retyped; by name only when the message asks outright what can be done, so this first section keeps the shared prefix on an ordinary turn. */
    directorOperationCatalogueText(message, project),
    ...guidanceOperationAreaLines(message, project),
    ...creativeChangeGuidanceLines(message, project),
  ].join("\n");
  const sizes = LTX_OFFERED_RENDER_BUDGET_IDS
    .map((id) => `${LTX_RENDER_BUDGETS[id].label} (${LTX_RENDER_BUDGETS[id].example})`)
    .join(" or ");
  return [
    ...rigRealityLines(hardwareProfileId),
    "What the Director can do here:",
    `- You, the Director, read this pack and propose; the artist presses. ${DIRECTOR_ADVISOR_ONLY_MESSAGE}`,
    "- You do not yourself write the brief, the look, the board, a still direction or motion text, accept anything for the artist, or start, queue or stop a render: the Studio does each of these when the artist asks or presses.",
    conversationalActions
      ? `- You execute nothing yourself: the Studio's existing production owners carry out the artist's explicit Film decisions on an exact version and bounded proof authorizations, before this model is called. Report only the grounded outcomes in ${H.production.inline}; never claim you performed an action. The artist can answer the current question or request a correction in this same conversation.`
      : "- Typed messages run nothing. The one change the Director can prepare is a reorder preview: the artist selects a Shot, presses Propose earlier or Propose later, and the Shot moves only if the artist accepts that preview.",
    "- Asking for a rundown returns a factual snapshot of the Shots.",
    "What the app does:",
    `- The steps, in order: ${DIRECTOR_STEP_ORDER.map((step) => step.label).join(", ")}.`,
    "- A still is made from the Shot's accepted exact instruction and ordered inputs. The supported input count depends on its selected workflow; never infer it from a generic limit. Nothing is added to the words at render time.",
    `- Motion methods available here: ${LTX_MOTION_CAPABILITIES.filter((capability) => ltxMotionCapabilitiesOn(hardwareProfileId).includes(capability.id)).map((capability) => capability.label).join("; ")}. Output sizes: ${sizes}. The longest measured take is ${LTX25_MEASURED_SAFE_SECONDS} seconds; longer takes are unmeasured.`,
    "- Existing governed workflows execute artist-authorized generation, including bounded serial phases; the artist decides whether a result is kept.",
    "- This conversation's read does not establish availability of other tools. Do not infer training, effects, lip-sync, pose transfer or inpainting support from a model name or a different host; use their existing capability owners before recommending execution.",
    capabilityVocabularyText(),
  ].join("\n");
}

function capabilitiesSource(hardwareProfileId: string, conversationalActions = false, retrieved = false, message = "", project?: Project): Source {
  const body = capabilitiesText(hardwareProfileId,conversationalActions,retrieved,message,project);
  const label = H.capabilities.heading;
  return { id: "capabilities", label, unit: "section", total: 1, max: 1, render: () => ({ system: `${heading(label, null)}\n${body}`, messages: [], shown: 1, note: null }) };
}

function lookText(project: Project): string {
  const board = project.storyboardBoard ?? null;
  const seed = project.styleContract ? parseStoryboardStyleContract(project.styleContract) : null;
  const contract: StoryboardStyleContractV1 | null = board
    ? storyboardBoardStyleContract(board)
    : seed && !storyboardStyleContractIsEmpty(seed) ? seed : null;
  const lines: string[] = [];
  if (board?.styleConfirmedCandidate) lines.push(`Confirmed look: ${board.styleConfirmedCandidate}`);
  if (contract) {
    if (!board) lines.push("Locked at setup; it seeds the board when the board is made.");
    const fields: readonly (readonly [string, string])[] = [
      ["World", contract.world], ["Staging", contract.staging], ["Light", contract.light],
      ["Film look", contract.filmLook], ["Genre tags", contract.tags], ["Rendering treatment", contract.styleTags],
    ];
    for (const [name, value] of fields) if (value.trim()) lines.push(`${name}: ${value.trim()}`);
    const finish = STORYBOARD_STILL_FINISHES.find((entry) => entry.id === contract.finish);
    if (finish && finish.id !== "unset") lines.push(`Still finish: ${finish.label}`);
  }
  return lines.join("\n");
}

function short(text: string): string {
  const flat = text.trim().replace(/\s+/g, " ");
  if (flat.length <= DIRECTOR_SHORT_DESCRIPTION_CHARS) return flat;
  const cut = cutAtWord(flat, DIRECTOR_SHORT_DESCRIPTION_CHARS);
  return `${cut} (first ${cut.length} of ${flat.length} characters)`;
}

function castPlaceRows(project: Project): string[] {
  const cards = (project.storyboardBoard?.casting ?? []).filter((card) => card.officialId !== null && card.status !== "dropped");
  const official = new Set(cards.map((card) => card.officialId));
  const rows = cards.map((card) => `${card.name} (${card.kind === "place" ? "place" : "person"}): ${short(`${card.role} ${card.description}`)}`);
  for (const [id, descriptor] of Object.entries(project.castDescriptors ?? {})) {
    if (!official.has(id)) rows.push(`${descriptor.name} (person cast on Shots): ${short(descriptor.description ?? "")}`);
  }
  return rows;
}

function boardSource(project: Project): Source {
  const board = project.storyboardBoard ?? null;
  if (!board) return absentSource("board", H.board.heading, "panels", "No board yet.");
  const panels = [...board.panels].sort((a, b) => a.order - b.order);
  /*
   * Approved by the one validity rule, and never "approved" alone when the build
   * will still refuse it (#175): a legacy approval over missing scenes reads as
   * a board to build unless the refusal is said beside it.
   */
  const approvalState = storyboardApprovalState(project);
  const refusals = approvalState.approved ? storyboardBuildRefusals(storyboardBoardFindingsNow(project), project) : [];
  const approvalWords = !approvalState.approved
    ? "not approved"
    : refusals.length > 0
      ? `approved, but the build refuses it (${refusals.map((finding) => finding.code).join(", ")})`
      : "approved";
  const lead = `"${board.title}": ${panels.length} panel${panels.length === 1 ? "" : "s"}, ${approvalWords}; ${project.shots.length} Shot${project.shots.length === 1 ? "" : "s"} built.`;
  const rows = panels.map((panel) =>
    `panel ${panel.order + 1} | scene ${panel.sceneNumber} | ${storyboardCameraMove(panel.camera).label}` +
    `${typeof panel.holdSeconds === "number" ? ` | hold ${panel.holdSeconds} s` : ""} | ${panel.beat.trim() || "(no beat)"}`,
  );
  return listSource("board", H.board.heading, "panels", "panels", lead, rows, "No board yet.", "No panels yet.");
}

function verbatim(text: string): string {
  return `"""\n${text}\n"""`;
}

function inputLabel(project: Project, input: StillDirectionInput): string {
  const origin = input.origin;
  switch (origin.kind) {
    case "drawing": {
      const panel = project.storyboardBoard?.panels.find((entry) => entry.id === origin.panelId);
      return panel ? `the board drawing of panel ${panel.order + 1} (scene ${panel.sceneNumber})` : "a board drawing no longer on the board";
    }
    case "character": {
      const name = project.castDescriptors?.[origin.characterId]?.name;
      return `${name ?? "a person not in this project's cast"}, ${VIEW_NAME[origin.view]}`;
    }
    case "plate": {
      const shot = project.shots.find((entry) => entry.id === origin.shotId);
      return shot ? `the still of Shot ${shot.index} "${shot.label}"` : "a still from a Shot no longer in the project";
    }
    case "location": {
      const name = project.locationDescriptors?.[origin.locationId]?.name;
      /* A kept angle of the place names itself ("its Closer view", "its Side view toward the mirrored walls"); the wide reads as it always did. */
      const view = origin.view ? `, its ${stillLocationViewPhrase(origin.view, project.locationDescriptors?.[origin.locationId])}` : "";
      return name ? `the place ${name}${view}` : `a place${view}`;
    }
    case "landing": {
      const shot = project.shots.find((entry) => entry.id === origin.shotId);
      return shot ? `the still of Shot ${shot.index} "${shot.label}", edited as this landing` : "a landing's opening still from a Shot no longer in the project";
    }
  }
}

function focusText(project: Project, shot: Shot | null, grounding = true): string | null {
  if (!shot) return null;
  const lines = [
    `Shot ${shot.index} "${shot.label}"${shot.sceneNumber != null ? `, scene ${shot.sceneNumber}` : ""}, ${shot.durationSeconds} s, status ${shot.status}. ` +
      `Still: ${shot.keyframe ? "made" : "not made yet"}. Clip: ${shot.clip ? "made" : "not made yet"}.`,
  ];
  const direction = shot.stillDirection ? parseStillDirection(shot.stillDirection) : null;
  if (direction) {
    lines.push(`Accepted still direction (accepted ${direction.acceptedAt}). The exact instruction, verbatim:`, verbatim(direction.exactInstruction));
    if (direction.inputs.length === 0) lines.push("Ordered images: none; the instruction is words only.");
    else {
      lines.push("Ordered images:");
      direction.inputs.forEach((input, index) => lines.push(`  Image ${index + 1}: ${input.role}, ${inputLabel(project, input)}`));
    }
    if (direction.treatment.mode === "reference") lines.push(`Treatment: keeps the rendering treatment of Image ${direction.treatment.referenceInputIndex + 1}.`);
  } else if (shot.stillDirection) {
    lines.push("A still direction is saved but cannot be read, so it is not shown.");
  } else {
    lines.push("No still direction is accepted yet; the next still needs one.");
    if (shot.prompt.trim()) lines.push("Saved legacy still text (historical; not bound to the next still):", verbatim(shot.prompt));
  }
  if (shot.motionPrompt?.trim()) lines.push("Motion text, verbatim:", verbatim(shot.motionPrompt));
  else lines.push("No motion text is saved.");
  /* r13 (the "lonely here" answer put a wall walk on the jetty): WHICH SOURCE SAYS WHAT. The focused Shot's own words decide
     where it happens and what it shows; the Film's story and places are context for who and why; no clip was watched. */
  if (grounding) {
    lines.push("Its own words above say where it happens; the story says who and why.");
    if (shot.motionPrompt?.includes(HELD_FRAMING_PHRASE)) lines.push(`The sentence “${HELD_FRAMING_PHRASE}” is the Studio's standard framing instruction, not a style choice.`);
  }
  return lines.join("\n");
}

function motionFocusText(input: DirectorContextPackInput): string | null {
  const shot = input.focusShot;
  if (!shot) return null;
  const next = [...input.project.shots].sort((left,right) => left.index-right.index).find(row => row.index > shot.index);
  const cast = input.production?.state.artifacts.filter(artifact => artifact.kind === "film.design.presence" && artifact.status === "accepted" && !artifact.stale)
    .sort((left,right) => right.version-left.version)[0];
  const parsed = cast ? parseFilmPresenceV1(cast.content) : null;
  const forms = parsed?.ok ? parsed.value.people.filter(person => shot.castMemberIds?.includes(person.characterId))
    .map(person => ({name:input.project.castDescriptors?.[person.characterId]?.name ?? null,form:person.form,pronoun:person.pronoun,embodiment:person.embodiment ?? null})) : null;
  return [focusText(input.project,shot),
    ...(input.motionRevision ? [`The current unaccepted motion candidate (revision source, not saved Shot motion):\n${JSON.stringify(input.motionRevision)}`] : []),
    `Accepted cast forms for this Shot: ${forms ? JSON.stringify(forms) : "not read; use the saved instruction's referents without inventing anatomy"}.`,
    next ? `The following Shot, for continuity (read only; do not change it):\n${focusText(input.project,next,false)}` : "No following Shot is recorded.",
  ].join("\n\n");
}

/** Turn-local reading of current owners; no second production state or policy. */
function motionProductionText(input: DirectorContextPackInput): string {
  const read = input.production?.state.retrieval;
  const shot = input.focusShot;
  const current = read?.projectId === input.project.id ? read.shots.find(row => row.shotId === shot?.id) : null;
  const manual = current?.manualReview;
  const note = manual?.status === "current" ? manual.note : null;
  const media = (value: NonNullable<typeof current>["still"]) => value ? {runId:value.runId,sha256:value.sha256,receiptBound:value.receiptBound,
    verdict:value.verdict ? {eventId:value.verdict.eventId,verdict:value.verdict.verdict,actor:value.verdict.actor,note:value.verdict.note} : null,error:value.error} : null;
  const evidence = {project:{id:input.project.id,name:input.project.name,kind:input.project.kind},
    sourceStory:input.project.treatment?.trim() ? {field:"treatment",text:input.project.treatment} : {field:"brief",text:input.project.brief ?? ""},
    focusedShot:current ? {shotId:current.shotId,index:current.index,label:current.label,still:media(current.still),clip:media(current.clip),
      manualReview:manual ? {source:manual.source,status:manual.status,error:manual.error,...(manual.status === "current" ? {
        verdict:manual.verdict,preferenceId:manual.preferenceId,runId:manual.runId,artifactSha256:manual.artifactSha256,
        ...(note ? {noteExcerpt:{text:note.slice(0,700),start:0,total:note.length}} : {}),
      } : {})} : null,
      sourceError:current.sourceError} : {readingError:"Exact production media/review identities were not read."},
    activeJobs:read?.jobsRead ? read.jobs.filter(row => row.status === "running" || row.status === "queued")
      .map(row => ({shotId:row.shotId,kind:row.kind,stage:row.stage,status:row.status,error:row.error})) : null,
    authority:{motionGeneration:"not authorized by this proposal",changesApplied:false,visualApproval:false},
    omittedGroups:["otherShotMediaIdentities","unrelatedPlanningInventory","proofCounts","oldJobs","unrelatedImageBudgets","imagePixels"],
    scope:"Focused current records and exact saved instructions only. Manual clip review is separate from a receipt human verdict. An unread review is not approval. Camera language is guidance, not guaranteed static framing or magnitude. Full owner records remain available in Studio evidence.",
  };
  return `${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify(evidence)}`;
}

const sentenceEnd = (text: string) => /[.!?…:]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;

/*
 * A FILM'S STEP, SAID ONCE (director architecture gap analysis P1a, 2026-11-24). The pack said "2 of 9 steps done.
 * Current step: Motion" beside the card's "Step 6 of 7 · Motion", for a Film that never entered planning (the deploy-200
 * blind grade), and its records listed the style lock and the cast as the next stages over that same Motion step. A
 * Film's step is the card's (`readDirectorFilmStep`), which reads the one decision in `film-walk.ts`. The Director
 * program's nine steps are never a count beside it: a Film being planned lists them as done and not done, under words
 * that say what they count, and a Film that never entered planning says only that no planning stage comes next. A Film
 * whose step was not read says the program's current step, which reads the same decision, and no count. Every other
 * piece keeps the program's own walk, its only one.
 *
 * THE CARD'S TITLE AND BODY STAY, AND YIELD ONLY TO THE OPERATIONS (A2 blind ablation, 2026-11-25). The review of
 * 1bdc03d5 found this section displacing a tight pack's operations, and its compact rewording lost the measured gain:
 * with the card's title and body (v1) 28 of 38 answers were correct, compact (v2) 14, compact with the body put back 22.
 * So these words are v1's, and the compact form (`short`) is used only when the operations would otherwise be cut
 * (`buildDirectorContextPack`).
 */
function programText(input: DirectorContextPackInput, conversationalActions = false, short = false): string | null {
  const { program, project } = input;
  const recorded = `The current artist question and permitted actions are recorded in ${H.production.inline}. Keep the interaction in this conversation.`;
  const ask = (current: DirectorStep) => conversationalActions ? recorded : `The ask: ${current.ask}`;
  if (!directorUsesFilmPlanning(project)) {
    if (!program) return null;
    const current = program.current;
    if (!current) return `All ${program.total} steps are done.`;
    return [
      `${program.done} of ${program.total} steps done. Current step: ${current.label}${current.of ? ` (${current.of.done} of ${current.of.total})` : ""}, worked on the ${STAGE_NAME[current.stage]} stage.`,
      ...current.say, ask(current),
    ].join("\n");
  }
  const step = input.filmStep ?? null;
  if (!program && !step) return null;
  const stages = input.production?.state.planningStages ?? null;
  const neverPlanned = filmCardGoesToProduction(stages, project.shots.length > 0);
  const current = program?.current ?? null;
  /* The program's current step speaks only where it is the card's step: two current steps are never said. */
  const same = current && (!step || step.tab === current.stage) ? current : null;
  const lines: string[] = [];
  if (short) {
    /* The compact form: the step and the planning beside it on one line, no longer than the section the pack had before. */
    const rows = stages ? filmCardRows(stages) : [];
    const planning = neverPlanned ? " Planning never ran; no planning stage is next."
      : rows.length ? ` Accepted planning stages: ${rows.filter(row => filmLiveKeys(row).length > 0 && filmLiveKeys(row).every(filmKeyCurrent)).length} of ${rows.length}.` : "";
    if (step) lines.push(`Film step: ${filmStepWords(step)}.${planning}`);
    else if (current) lines.push(`The film's current step: ${current.label}, worked on the ${STAGE_NAME[current.stage]} stage.${planning}`);
    else if (program) lines.push(program.done === program.total ? "Every step is done." : "The film's production steps are done, and its planning steps never ran.");
    if (same) lines.push(...same.say, ask(same));
    else if (conversationalActions) lines.push(recorded);
    return lines.join("\n");
  }
  if (step) lines.push(`Where the film is: ${filmStepWords(step)} — ${sentenceEnd(step.title)}`, ...(step.body.trim() ? [step.body.trim()] : []));
  else if (current) lines.push(`The film's current step: ${current.label}, worked on the ${STAGE_NAME[current.stage]} stage.`);
  else if (program) lines.push(program.done === program.total ? "Every step is done."
    : "The film's production steps are done, and its planning steps never ran.");
  if (same) lines.push(...same.say);
  /* A film made without planning goes on from its production steps: its planning steps are not listed as open. */
  if (neverPlanned) lines.push("Film planning never ran for this film, so no planning stage comes next.");
  else if (program) {
    const names = (done: boolean) => program.steps.filter(row => row.done === done).map(row => row.label).join("; ") || "none";
    lines.push(`The Director's checklist says what is accepted or made, not where the film is. Done: ${names(true)}. Not done yet: ${names(false)}.`);
  }
  /* The card's body is already the ask of its production step; it is said once. */
  if (conversationalActions) lines.push(recorded);
  else if (same && same.ask.trim() !== step?.body.trim()) lines.push(ask(same));
  return lines.join("\n");
}

const artifactReading = (artifact: PlanningArtifact & { readonly stale: boolean }) => ({
  artifactId: artifact.id, version: artifact.version, status: artifact.status, stale: artifact.stale,
  contentSha: artifact.contentSha, roomPassId: artifact.roomPassId, origin: artifact.origin,
});

/** Dense, whole identity tables; full hashes/inputs remain available on the authoritative GET. */
export function directorRetrievedStateReading(input:DirectorContextPackInput):Record<string,unknown>|null {
  const read=input.production?.state.retrieval;
  if (!read) return null;
  if (read.projectId!==input.project.id) return {readingError:"Retrieved state belongs to another project."};
  /* A Shot with no still or clip says so in words, never a bare null a model reads as "no media" (context fixes, 2026-11-24). */
  const media=(row:typeof read.shots[number]["still"])=>row ? [row.runId,row.sha256,row.receiptBound,
    row.verdict ? [row.verdict.eventId,row.verdict.verdict,row.verdict.actor,row.verdict.note] : null,row.error] : DIRECTOR_MEDIA_STATE_WORDS.notMade;
  const packageIds=new Set([...read.shots.flatMap(shot=>[shot.stillPackageId,shot.motionPackageId].filter((id): id is string=>!!id)),
    ...input.project.shots.flatMap(shot=>shot.ltxPackageId ? [shot.ltxPackageId] : [])]);
  const packages=read.hardware.packages.filter(row=>packageIds.has(row.id));
  const quality = input.production?.state.qualityReview;
  const report = quality?.report;
  const incompleteReview = directorQualityStopHeadline(report) ?? directorQualityIncompleteHeadline(report), inspectedFrames = report ? directorQualityInspectedFrames(report).length : 0;
  const qualityText = (text: string, maximum: number) => {
    const excerpt = cutAtWord(text, maximum);
    return {text:excerpt,shown:excerpt.length,total:text.length,...(excerpt.length < text.length ? {omission:"Remaining characters were not read."} : {})};
  };
  const qualityFindings = report?.findings.slice(0,4) ?? [];
  const requirementIds = new Set(qualityFindings.flatMap(finding=>finding.requirementIds));
  const citedRequirements = report?.requirements.filter(row=>requirementIds.has(row.id)) ?? [];
  const requirements = citedRequirements.slice(0,8);
  const sourceIds = new Set(requirements.map(row=>row.sourceId));
  const frameIds = new Set(qualityFindings.flatMap(finding=>finding.evidenceFrameIds.slice(0,2)));
  const frames = report?.frames.filter(row=>frameIds.has(row.id)) ?? [];
  const feedbackAssessments = quality?.feedback?.assessments.filter(row=>row.findingId === null || qualityFindings.some(finding=>finding.id===row.findingId)).slice(0,6) ?? [];
  const feedbackIds = new Set(feedbackAssessments.flatMap(row=>row.feedbackIds));
  const feedbackEvents = quality?.feedback?.events.filter(row=>feedbackIds.has(row.id)).slice(0,8) ?? [];
  // A completed allowance remains in the owner's history; repeating all its
  // target/Run hashes in every advice prompt eventually evicts current state.
  // Keep every allowance with room, active work or an explicitly named ID.
  // This is a disclosed context projection, never an admission decision.
  const activeRunIds = new Set(read.jobs.filter(row=>["queued","running"].includes(row.status)).map(row=>row.runId));
  const fullHistory = /\b(?:full|complete|all)\b.{0,50}\b(?:allowance|authorization|budget|grant)s?\b/i.test(input.message ?? "");
  const currentBudgets = read.budgets.filter(row=>fullHistory || row.remainingNewRuns > 0
    || row.runIds.some(id=>activeRunIds.has(id)) || (input.message ?? "").includes(row.authorizationId));
  const historicalBudgets = read.budgets.filter(row=>!currentBudgets.includes(row));
  const budgetHistory = {omitted:historicalBudgets.length,groups:[...new Set(historicalBudgets.map(row=>`${row.scope}:${row.status}`))].map(key=>{
    const rows=historicalBudgets.filter(row=>`${row.scope}:${row.status}`===key);
    return {scope:rows[0].scope,status:rows[0].status,count:rows.length,used:rows.reduce((sum,row)=>sum+row.usedRuns,0),remaining:rows.reduce((sum,row)=>sum+row.remainingNewRuns,0)};
  }),meaning:"Only settled history detail is omitted. Remaining allowances and active jobs are read above. No chat read grants permission; exact historical rows remain on the project Director GET."};
  const inspectQuality = input.message === undefined || /\b(?:quality|critic|findings?|defects?|coverage|feedback|evidence|recommendations?|wrong|problems?)\b/i.test(input.message);
  return {projectId:read.projectId,stateSourceSha:read.sourceSha,projectSourceSha:read.projectSourceSha,
    qualityReview:quality && !inspectQuality ? {requestId:quality.requestId,scope:quality.scope,status:quality.status,stale:quality.stale,
      ...(incompleteReview ? {incomplete:incompleteReview} : {}),detailsRead:false,detailOmission:"Quality findings and feedback were not read for this question. Completion or unread observations never mean zero defects, pixel qualification or artist approval."}
      : quality ? {requestId:quality.requestId,sourceSha:quality.sourceSha,scope:quality.scope,status:quality.status,stale:quality.stale,phase:quality.phase,
      ...(incompleteReview ? {incomplete:incompleteReview} : {}),visualInspectionPerformed:inspectedFrames>0,sampledFrameCount:inspectedFrames,
      inspectionMeaning:inspectedFrames ? "Only the recorded sampled frames were inspected; the whole movie is not qualified." : "No visual inspection performed. Story coverage only; zero frames cannot qualify images or footage.",
      feedback:quality.feedback ? {applicable:quality.feedback.applicable,
        usefulness:quality.feedback.usefulness ? {...quality.feedback.usefulness,note:quality.feedback.usefulness.note === null ? null : qualityText(quality.feedback.usefulness.note,500)} : null,
        assessments:feedbackAssessments.map(row=>({...row,reason:qualityText(row.reason,700)})),
        assessmentsRead:{shown:feedbackAssessments.length,total:quality.feedback.assessments.length},
        events:feedbackEvents.map(event=>({id:event.id,findingId:event.findingId,meaning:event.meaning,actor:event.actor,note:qualityText(event.note,500),sourceSha:event.sourceSha,
          reportSha256:event.reportSha256,frameIds:event.frameIds,sourceIds:event.sourceIds,supersedesId:event.supersedesId})),
        eventsRead:{shown:feedbackEvents.length,total:quality.feedback.events.length},
        meaning:"Feedback separately assesses detection and recommendation usefulness. Original model findings remain immutable. Disputed, expected and calibration findings cannot be repeated as current repair recommendations without new cited evidence and explicit reassessment. Reported omissions are unverified; no feedback grants execution or artistic acceptance."} : null,
      findingsRead:{shown:qualityFindings.length,total:report?.findings.length ?? null,omitted:report ? report.findings.length-qualityFindings.length : null},
      findings:qualityFindings.map(row=>({id:row.id,classification:row.classification,shotIds:row.shotIds,runIds:row.runIds,
        assessment:quality.feedback?.assessments.find(item=>item.findingId===row.id) ? (()=>{const assessment=quality.feedback!.assessments.find(item=>item.findingId===row.id)!;return {...assessment,reason:qualityText(assessment.reason,700)};})() : null,
        requirementIds:row.requirementIds,observed:qualityText(row.observed,400),confidence:row.confidence,
        limitations:{items:row.limitations.slice(0,2).map(text=>qualityText(text,180)),shown:Math.min(row.limitations.length,2),total:row.limitations.length},
        originalCorrection:{...row.correction,text:qualityText(row.correction.text,350)},
        correction:quality.stale || quality.feedback?.assessments.some(item=>item.findingId===row.id && !["original-proposal","proposal-only"].includes(item.recommendation)) ? null : {...row.correction,text:qualityText(row.correction.text,350)},evidenceFrameIds:row.evidenceFrameIds,
        evidenceFramesRead:{shown:row.evidenceFrameIds.slice(0,2).filter(id=>frames.some(frame=>frame.id===id)).length,total:row.evidenceFrameIds.length}})),
      requirementsRead:{shown:requirements.length,totalCited:citedRequirements.length,totalRecorded:report?.requirements.length ?? null},
      requirements:requirements.map(row=>({id:row.id,sourceId:row.sourceId,feature:qualityText(row.feature,200),quote:row.quote===null ? null : qualityText(row.quote,400)})),
      sources:report?.sources.filter(row=>sourceIds.has(row.id)).map(row=>({id:row.id,sourcePath:row.sourcePath,sha256:row.sha256})) ?? [],
      frames:frames.map(row=>({id:row.id,shotId:row.shotId,runId:row.runId,sourceFrame:row.sourceFrame,sourceSeconds:row.sourceSeconds,movieSeconds:row.movieSeconds,
        artifactSha256:row.artifactSha256,frameSha256:row.sha256})),
      limitations:{items:report?.limitations.slice(0,3).map(text=>qualityText(text,180)) ?? [],shown:Math.min(report?.limitations.length ?? 0,3),total:report?.limitations.length ?? null},
      omissions:{items:report?.omissions.slice(0,3).map(text=>qualityText(text,180)) ?? [],shown:Math.min(report?.omissions.length ?? 0,3),total:report?.omissions.length ?? null},
      detailOmission:"At most four findings, eight cited requirements and two cited frames per finding are read here; counts disclose unread findings and evidence. Pixels, raw reviewer responses and other approved sources were not read in this conversational context. Unread findings never mean zero defects; the shared evidence card retains the full report.",
      meaning:"A review of its recorded evidence only. Queued/running/failed or an absent report means observations are unavailable, not zero defects. A stale report is historical only. An inconclusive observation, high generic score or completed review never means artist approval or quality qualification. Full frame pixels and exact source citations are displayed in the shared review card; no new visual inspection is performed by this chat reading."} : null,
    artifactColumns:["id","kind","key","version","status","stale","acceptedCurrent"],
    artifacts:read.artifacts.map(row=>[row.id,row.kind,row.key,row.version,row.status,row.stale,row.acceptedCurrent]),
    shotColumns:["id","index","label","still","clip","manualClipReview"],mediaColumns:["runId","sha256","receiptBound","verdict[eventId,verdict,actor,originalReviewNote]","error"],
    shots:read.shots.map(row=>[row.shotId,row.index,row.label,media(row.still),media(row.clip),row.manualReview ? {
      source:row.manualReview.source,status:row.manualReview.status,
      ...(row.manualReview.status === "current" ? {verdict:row.manualReview.verdict,preferenceId:row.manualReview.preferenceId,runId:row.manualReview.runId,artifactSha256:row.manualReview.artifactSha256,
        ...(row.manualReview.note && row.manualReview.note===row.clip?.verdict?.note ? {noteFromClipVerdict:true} : {note:row.manualReview.note})} : {}),
      error:row.manualReview.error,
    } : null]),
    jobsRead:read.jobsRead,jobs:read.jobs.map(row=>({runId:row.runId,shotId:row.shotId,stage:row.stage,status:row.status,stopRequested:row.stopRequested,error:row.error})),
    jobScope:read.jobScope,budgetsRead:read.budgetsRead,
    budgets:currentBudgets.map(row=>({authorizationId:row.authorizationId,scope:row.scope,status:row.status,
      maximum:row.effectiveMaxNewRuns,used:row.usedRuns,remaining:row.remainingNewRuns,targets:row.targets,runIds:row.runIds,error:row.error})),
    budgetHistory,
    ...(read.cut ? {cut:{...read.cut,...(read.cut.sequence ? {sequence:{id:read.cut.sequence.id,historyEntryId:read.cut.sequence.historyEntryId,
      revision:read.cut.sequence.revision,name:read.cut.sequence.name,fps:read.cut.sequence.fps,frames:read.cut.sequence.frames,seconds:read.cut.sequence.seconds,
      sourceSha256:read.cut.sequence.sourceSha256,sourceCount:read.cut.sequence.sources.length,
      sourceScope:"Immutable imported source refs/Run IDs/hashes remain in GET; only current sequence identity and counts are read here.",
      exportCount:read.cut.sequence.exports.length,currentEntryExports:read.cut.sequence.exports.filter(row=>row.sourceMatch==="current").length,
      olderEntryExports:read.cut.sequence.exports.filter(row=>row.sourceMatch==="older-entry").length,releaseApproval:read.cut.sequence.releaseApproval,
      ...(read.cut.sequence.filmComplete ? {filmComplete:read.cut.sequence.filmComplete} : {}),error:read.cut.sequence.error}} : {})}} : {}),
    hardware:{machine:machineWords(read.hardware.profileId),profileSource:read.hardware.profileSource,arch:read.hardware.arch,memoryModel:read.hardware.memoryModel,
      physicalCapacityBytes:read.hardware.physicalCapacityBytes,observedAt:read.hardware.observedAt,modelListingReadable:read.hardware.modelListingReadable,
      memoryPolicy:read.hardware.memoryPolicy,memorySwitch:read.hardware.memorySwitch ?? null,packages,admission:read.hardware.admission,error:read.hardware.error},
    /* The measured camera facts ride with the project records, the last section, whenever the message names the camera,
       with or without a focused Shot; the prompt through the capabilities stays the same on every turn (cap-craft-facts). */
    ...(()=>{
      const motion=(input.motionReading || input.motionProposal || /\b(?:camera|framing|motion|animate|animation)\b/i.test(input.message ?? "")) && input.focusShot;
      const camera=DIRECTOR_CAMERA_WORDS.test(input.message ?? "");
      return motion || camera ? {craft:{...(motion ? directorMotionCraftReading(input.project,input.focusShot) : {}),...(camera ? {cameraFacts:directorCraftFactsReading("camera")} : {})}} : {};
    })(),
    errors:read.errors,
    scope:"Exact current identities, not pixel observations. Null verdict means no matching artist verdict was read. Package eligibility/listed weights do not grant admission. Artifact content/input hashes, unselected package rows and full instructions remain on GET; not read here. Read-only chat retries grant no GPU allowance.",
  };
}

/** A reading of the existing owners, not a memory store or an execution plan. */
export function directorFilmStateReading(input: DirectorContextPackInput, detailed = true): Record<string, unknown> | null {
  const snapshot = input.production;
  if (!snapshot) return null;
  const { project } = input, { state } = snapshot;
  const inspectLocations = /\b(?:locations?|places?|rooms?|canvas|library)\b/i.test(input.message);
  const locationCoverage = locationCoverageRequest(input);
  const recommendLocationSource = inspectLocations && /\b(?:suggest|recommend|which|reuse|compare)\b/i.test(input.message)
    && !locationCoverage;
  const inspectFrames = /\b(?:keyframes?|frames?|composition|coverage|staging|blocking|camera|shot direction)\b/i.test(input.message);
  const inspectFindings = /\b(?:problems?|findings?|risks?|defects?|blocks?|validation|ambiguities|wrong|outstanding)\b/i.test(input.message);
  const inspectNotes = /\b(?:notes?|source|story|brief|treatment|citations?|original)\b/i.test(input.message);
  const inspectIdentities = /\b(?:identit(?:y|ies)|assets?|references?|photos?|photographs?|characters?|cast)\b/i.test(input.message);
  const inspectAuthorization = /\b(?:authoriz\w*|budgets?|grants?|permission|allow(?:ed)?|limits?|spent)\b|\blatest\b[^?!.]{0,40}\b(?:generation|batch|render(?:ing)?)\b/i.test(input.message);
  const inspectProofs = inspectAuthorization || /\b(?:proofs?|images?|pictures?|stills?|generation|generated|render(?:ed|s|ing)?|next|remain(?:s|ing)?)\b/i.test(input.message);
  const inspectProofEvidence = inspectProofs && /\b(?:history|provenance|receipts?|earlier|previous|historical|why|also|latest)\b|\brun\s+(?:ids?|references?)\b/i.test(input.message);
  const inspectDirections = inspectFrames || (!inspectLocations || /\b(?:pitch(?:es)?|directions?|A\/B\/C)\b/i.test(input.message))
    && /\b(?:compare|differ|alternatives?|proposals?|ideas?|visual law|treatments?)\b/i.test(input.message);
  const inspectJobs = /\b(?:jobs?|progress|running|queued|waiting|stopped|failed|retry)\b/i.test(input.message);
  const story = project.treatment?.trim() ? project.treatment : project.brief ?? "";
  const readText = (text: string, max = 1600) => {
    const read = cutAtWord(text, max);
    return { text: read, shown: read.length, total: text.length, ...(read.length < text.length ? { omission: "The remaining characters were not read in this context." } : {}) };
  };
  const projectFacts = {
    id: project.id, name: project.name, kind: project.kind, songAttached: !!project.song, audioDesignDecisionRead: false,
    /* The brief is the artist's original brief, never "the story" of the film as it is now (context fixes, 2026-11-24). */
    story: { field: project.treatment?.trim() ? "treatment" : H.brief.inline, ...readText(story) },
    ...directorProjectCountsAsPresented(project),
    targetDurationSeconds: projectTargetDurationSeconds(project),
  };
  const retrieval=directorRetrievedStateReading(input);
  const jobs = [...new Map(state.planningStages.flatMap(stage => stage.keys.flatMap(key => key.jobs)).map(job => [job.id, job])).values()];
  if (state.error || state.artifacts.some(artifact => artifact.projectId !== project.id)
    || jobs.some(job => job.projectId !== project.id) || snapshot.question && snapshot.question.binding.projectId !== project.id) {
    return { project: projectFacts, readingError: state.error ?? "The supplied planning records belong to a different project.",
      limitation: "The current planning, proof and authorization state could not be verified. Do not infer it from conversation history." };
  }
  const locationChoice = snapshot.question?.locationChoice;
  const locationArtifact = locationChoice ? state.artifacts.find(artifact => artifact.id === snapshot.question!.binding.artifactId
    && artifact.projectId === snapshot.question!.binding.projectId && artifact.version === snapshot.question!.binding.artifactVersion
    && artifact.contentSha === snapshot.question!.binding.contentSha && artifact.kind === "film.design.place"
    && artifact.inputsSha === snapshot.question!.binding.inputsSha
    && artifact.key === snapshot.question!.binding.key) : null;
  const locationDesign = locationArtifact ? parseFilmPlaceV1(locationArtifact.content) : null;
  const locationReading = locationChoice ? {locationChoice:{placeId:locationChoice.placeId,name:locationChoice.name,
    recordedDesign: locationArtifact && locationDesign?.ok ? {artifactId:locationArtifact.id,version:locationArtifact.version,
      contentSha:locationArtifact.contentSha,status:locationArtifact.status,paragraph:readText(locationDesign.value.paragraph),
      facetSubjects:locationDesign.value.facets.map(facet=>facet.subject)} : {readingError:"The exact bound location design was not read. Do not infer its placement or omissions."},
    selected:locationChoice.selected ? {id:locationChoice.selected.id,name:locationChoice.selected.name,description:locationChoice.selected.description,
      sourceSha:locationChoice.selected.sourceSha,hasImage:!!locationChoice.selected.image} : null,
    candidates:locationChoice.candidates.slice(0,3).map(row => ({id:row.id,name:row.name,...(!locationCoverage ? {description:row.description} : {}),sourceSha:row.sourceSha,hasImage:!!row.image})),
    candidateDescriptionsRead:!locationCoverage,
    omittedCandidates:Math.max(0,locationChoice.candidates.length-3),
    scope:"Real library metadata; exact image bindings remain in the question's execution record. Image pixels and connected geography have not been evaluated. Selection saves an unaccepted draft; creation makes a text-only Canvas record and grants no image budget.",
    ...(recommendLocationSource && !inspectDirections ? {replyGuidance:"Briefly recommend one existing source, explain a concrete limitation, and ask whether to reuse it or develop a new location. Ground placement claims in recordedDesign; library descriptions do not prove image visibility, usability or connected geography. Do not repeat the A/B/C pitches. A text match does not qualify the image."} : {})}} : {};
  const current = state.artifacts.filter(artifact => artifact.status === "draft" || artifact.status === "accepted")
    .sort((a, b) => b.version - a.version);
  const latest = (kind: string) => current.find(artifact => artifact.kind === kind && artifact.key === "");
  const notes = current.find(artifact => artifact.kind === "film.notes" && artifact.status === "accepted");
  let notesReading: Record<string, unknown> | null = null;
  if (notes) {
    try {
      const reading = parseFilmNotesReading(notes.content);
      notesReading = { ...(detailed ? artifactReading(notes) : { artifactId: notes.id, version: notes.version, status: notes.status, stale: notes.stale }), sourceSha256: reading.notes.sourceSha256,
        sourceEvidence: reading.notes.scenes.slice(0, 12).map(scene => ({
          ...(detailed ? { sceneId: scene.id, source: scene.source } : { source: { field: scene.source.field, start: scene.source.start, end: scene.source.end } }),
          quote: readText(reading.notes.source[scene.source.field].slice(scene.source.start, scene.source.end)),
          headingSpecified: scene.heading !== null, durationSpecified: scene.duration !== null,
          dialogueCount: scene.dialogue.length,
        })), sceneCount: reading.notes.scenes.length,
        ...(reading.notes.scenes.length > 12 ? { omission: "Source evidence for scenes after the first 12 was not read in this context." } : {}),
        ambiguities: reading.notes.ambiguities };
    } catch {
      notesReading = { ...artifactReading(notes), readingError: "The accepted Film Notes content could not be read." };
    }
  }
  const look = latest("film.look"), parsed = look ? parseFilmLookV1(look.content) : null;
  const acceptedLook = current.find(artifact => artifact.kind === "film.look" && artifact.status === "accepted");
  const acceptedParsed = acceptedLook ? parseFilmLookV1(acceptedLook.content) : null;
  const acceptedDirection = acceptedParsed?.ok ? acceptedParsed.value.pitches.find(pitch => pitch.letter === acceptedParsed.value.chosen) : null;
  const acceptedPlaceDesigns = state.planningStages.filter(stage => stage.stage === "film-design-place" && stage.applicable !== false)
    .flatMap(stage => stage.keys.filter(key => !key.orphaned && !key.stale && key.acceptedId).flatMap(key => {
      const artifact = state.artifacts.find(row => row.id === key.acceptedId && row.kind === "film.design.place"
        && row.key === key.key && row.status === "accepted" && !row.stale);
      const parsed = artifact ? parseFilmPlaceV1(artifact.content) : null;
      return artifact && parsed?.ok ? [{artifact,place:parsed.value}] : [];
    }));
  /* Inside or outside, and the doors between the film's places (owner decision C, 2026-11-23), when their designs state them. */
  const acceptedPlaces = acceptedPlaceDesigns.map(({artifact,place}) => {
    const passages = filmPassageWords(acceptedPlaceDesigns.map(row => row.place),place.id);
    return {artifactId:artifact.id,version:artifact.version,key:artifact.key,name:place.name,status:artifact.status,locationId:place.locationId,
      ...(place.setting ? {setting:place.setting} : {}),...(passages.length ? {passages} : {})};
  });
  const projectPlaces = (project.storyboardBoard?.casting ?? []).filter(card => card.kind === "place" && card.officialId && card.status !== "dropped")
    .map(card => ({libraryId:card.officialId,name:card.name,hasFrozenImage:!!project.locationDescriptors?.[card.officialId!]?.image}));
  const projectWorldIds = new Set(projectPlaces.map(place => locationChoice?.candidates.find(row => row.id === place.libraryId)?.parentId ?? place.libraryId));
  const worlds = locationChoice?.worlds ?? [];
  const projectWorlds = worlds.filter(world => projectWorldIds.has(world.id));
  const shownWorlds = (projectWorlds.length ? projectWorlds : worlds).slice(0,12);
  let remainingRooms = 24;
  const libraryWorlds = shownWorlds.map(world => {
    const ownRecord = locationChoice?.candidates.find(row => row.id === world.id);
    const children = locationChoice?.candidates.filter(row => row.parentId === world.id) ?? [];
    const rooms = children.slice(0,remainingRooms).map(row => ({name:row.name,hasImage:!!row.image}));
    remainingRooms -= rooms.length;
    return {name:world.name,hasImage:ownRecord ? !!ownRecord.image : null,roomCount:children.length,rooms,omittedRooms:children.length-rooms.length};
  });
  const locationScope = {
    targetDurationSeconds:projectFacts.targetDurationSeconds,
    acceptedDirectionPlaces:acceptedDirection?.places ?? null,
    acceptedPlaces,projectPlaces,
    libraryWorlds:locationChoice ? libraryWorlds : null,
    omittedLibraryWorlds:locationChoice ? worlds.length-shownWorlds.length : null,
    libraryScope:locationChoice ? "Only recorded parent-child relationships are grouped. Other worlds are omitted when project worlds are shown. Available metadata is not assigned story coverage or visually qualified geography; images were not viewed. Exact IDs and source bindings remain in the execution question."
      : "The available Canvas library was not read for this decision.",
    capabilities:"References can keep multiple Canvas places; each Shot chooses its board place. Reusing a pictured library record freezes its image and metadata for this project. Creating a new record creates text only. Neither adds story scenes, accepts a design or changes runtime. One image is bound per location; library alternatives do not replace frozen project images.",
    replyGuidance:"When asked how many locations, start with a provisional number or small range and a reason based on requested length, source events and pacing. Do not replace the recommendation with an inventory or acceptance question. Existing story places may suffice; extra rooms need narrative purpose, not a locations-per-minute formula. Distinguish accepted designs, drafts and available rooms. A saved duration is planning input, not a limit on standing authorization: do not call the longer objective unauthorized. Ask to align the target and outline before changing records. Your proposal remains unaccepted; execute nothing.",
  };
  /*
   * THE STAGES STILL OPEN, IN THE CARD'S WALK (gap analysis P1a). They left out the story breakdown and the three looks,
   * so on the story breakdown the style lock and the cast read as "next"; and on a Film that never entered planning they
   * listed planning stages beside its production step. A Film's open stages are the card's rows it does not walk past
   * (`filmCardRows`, `filmKeyCurrent`), and none once the card goes to production (`filmCardGoesToProduction`).
   */
  const film = directorUsesFilmPlanning(project);
  const pendingStages = film
    ? filmCardGoesToProduction(state.planningStages, project.shots.length > 0) ? []
      : filmCardRows(state.planningStages).filter(stage => filmLiveKeys(stage).some(key => !filmKeyCurrent(key)))
    : state.planningStages.filter(stage => stage.applicable !== false && stage.stage !== "film-notes" && stage.stage !== "film-look"
      && stage.keys.some(key => !key.orphaned && key.status !== "accepted"));
  const requested = /\b(?:pitch|direction|option)\s+([ABC])\b|\b([ABC])\s+(?:proofs?|images?)\b/i.exec(input.message);
  const detailLetter = (requested?.[1] ?? requested?.[2])?.toUpperCase() ?? state.preference?.letter ?? (parsed?.ok ? parsed.value.chosen : null);
  const proposalBlockers = (letter: string) => snapshot.question?.binding.artifactId === look?.id
    ? snapshot.question?.options.find(option => option.value === letter)?.blockers ?? null : null;
  const proposals = parsed?.ok ? parsed.value.pitches.map(pitch => detailed ? ({
    letter: pitch.letter, title: pitch.title, logline: pitch.logline, idea: pitch.idea, visualLaw: pitch.visualLaw,
    worldSentence: pitch.worldSentence, medium: pitch.medium, plannedFrames: pitch.keyFrames.length, reviewBlockers: proposalBlockers(pitch.letter),
    ...(pitch.letter === detailLetter ? { cast: pitch.cast, places: pitch.places,
      keyFrames: detailed ? pitch.keyFrames : pitch.keyFrames.map(({ title, presence, words }) => ({ title, presence, words })), risks: pitch.risks }
      : { detailOmission: "Frame and reference proposals for this other direction were not requested in this context." }),
  }) : ({ letter: pitch.letter, title: pitch.title, reviewBlockers: proposalBlockers(pitch.letter),
    ...(pitch.letter === detailLetter ? { idea: pitch.idea, visualLaw: pitch.visualLaw,
      ...(inspectFrames ? { cast: pitch.cast, places: pitch.places, keyFrames: pitch.keyFrames.map(({ title, presence, words }) => ({ title, presence, words })) } : {}) } : {}),
  })) : [];
  const castIds = new Set(parsed?.ok ? parsed.value.pitches.flatMap(pitch => pitch.cast.flatMap(person => "characterId" in person ? [person.characterId] : [])) : []);
  const libraryIdentitySources = input.libraryCharacters === null || input.libraryCharacters === undefined
    ? { readingError: "The character library was not readable in this context." }
    : [...castIds].map(id => {
      const person = input.libraryCharacters!.find(character => character.id === id);
      return person ? { characterId: id, name: person.name, selectedSource: !person.sourceArtifact ? null : detailed ? person.sourceArtifact
        : { artifactSha256: person.sourceArtifact.artifactSha256 },
        binding: detailed ? "Library identity record; concept proofs do not bind this photograph. Chat has not inspected or rehashed its image bytes." : "Metadata only; photograph not bound to concept proofs or viewed by chat." }
        : { characterId: id, readingError: "This proposed identity was not found in the current library." };
    });
  const counts = Object.fromEntries((["A", "B", "C"] as const).map(letter => {
    const proofs = state.proofs.filter(proof => proof.letter === letter);
    return [letter, { planned: parsed?.ok ? parsed.value.pitches.find(pitch => pitch.letter === letter)?.keyFrames.length ?? 0 : null,
      currentCompleted: proofs.filter(proof => proof.current === true && proof.status === "completed").length,
      historicalCompleted: proofs.filter(proof => proof.current === false && proof.status === "completed").length,
      pending: proofs.filter(proof => proof.status === "pending").length, failed: proofs.filter(proof => proof.status === "failed").length }];
  }));
  const relevant = new Map<string, typeof current[number]>();
  for (const artifact of current) if (!relevant.has(`${artifact.kind}:${artifact.key}`)) relevant.set(`${artifact.kind}:${artifact.key}`, artifact);
  const findings = [...relevant.values()].map(artifact => ({
    ...(detailed ? artifactReading(artifact) : { artifactId: artifact.id, version: artifact.version, status: artifact.status, stale: artifact.stale }),
    kind: artifact.kind, findings: detailed ? artifact.findings : artifact.findings.map(finding => {
      if (!finding || typeof finding !== "object" || Array.isArray(finding)) return finding;
      const { code, severity, path, message } = finding as Record<string, unknown>;
      return inspectFindings ? { code, severity, path, message } : { code, severity };
    }),
  }));
  const jobReading = (job: typeof jobs[number]) => ({ jobId: job.id, stage: job.stage, key: job.key,
    status: job.status, artifactId: job.artifactId, error: job.error, updatedAt: job.updatedAt });
  const savedExcerpt = (text: string, max: number) => {
    const read = readText(text,max);
    return {text:read.text,shown:read.shown,total:read.total};
  };
  const productionReview = !snapshot.question && state.production ? {stillCount:state.production.stillCount,
    clipCount:state.production.clipCount,shotCount:state.production.shots.length,nextStep:state.production.nextStep,
    ...(input.hardwareProfileId === "dgx-spark" ? {
      shots:[...project.shots].sort((a,b) => a.index-b.index).map(shot => ({id:shot.id,index:shot.index,label:shot.label,hasStill:!!shot.keyframe,hasClip:!!shot.clip,
        savedStillInstruction:shot.stillDirection ? savedExcerpt(shot.stillDirection.exactInstruction,200) : null,
        savedMotionInstruction:shot.motionPrompt ? savedExcerpt(shot.motionPrompt,140) : null})),
      instructionSources:{savedStillInstruction:"accepted still direction excerpt",savedMotionInstruction:"saved motion prompt excerpt"},
      excerptScope:"Each text is the shown-character prefix of its total saved instruction; the remaining characters were not read. This is input metadata, not image-pixel review.",
      imageReviewVerdictsRead:!!state.retrieval?.shots.some(shot=>shot.still) && state.retrieval.shots.every(shot=>!shot.still || shot.still.sha256!==null && shot.still.receiptBound),
      imageReviewVerdictScope:state.retrieval ? {
        readCurrentRunIds:state.retrieval.shots.flatMap(shot=>shot.still?.receiptBound && shot.still.sha256 && shot.still.runId ? [shot.still.runId] : []),
        unreadCurrentShotIds:state.retrieval.shots.filter(shot=>shot.still && (!shot.still.receiptBound || !shot.still.sha256)).map(shot=>shot.shotId),
        meaning:"Only exact current production Run/image receipt verdicts; separate from concept proofs and pixel review. A null verdict is no matching recorded human decision.",
      } : {meaning:"Current production image verdicts were not read."},
      changesAppliedByThisReply:false,
    } : {}),
  } : null;
  if (!detailed) return {
    project: projectFacts,
    ...(retrieval ? {retrieval} : {}),
    ...(productionReview ? {productionReview} : {}),
    ...(inspectLocations || locationChoice ? {locationScope} : {}),
    notes: notes ? { artifactId: notes.id, version: notes.version, status: notes.status, stale: notes.stale,
      ...(inspectNotes ? notesReading : {}) } : null,
    pitches: look ? { artifactId: look.id, version: look.version, status: look.status, stale: look.stale,
      artistAccepted: look.status === "accepted", chosen: parsed?.ok ? parsed.value.chosen : null,
      acceptedDirection: acceptedLook && acceptedParsed?.ok ? { artifactId: acceptedLook.id, version: acceptedLook.version,
        status: acceptedLook.status, letter: acceptedParsed.value.chosen } : null,
      proposals: proposals.map(proposal => inspectDirections ? proposal : {
        letter: proposal.letter, title: proposal.title, reviewBlockers: proposal.reviewBlockers,
      }), ...(parsed && !parsed.ok ? { readingError: parsed.error } : {}) } : null,
    preference: state.preference ? { letter: state.preference.letter, title: state.preference.title, jobId: state.preference.jobId } : null,
    proofs: { identityPhotosBound: false, visualReview: "not-read-by-chat", artistReviewVerdictsRead: false,
      ...(inspectProofs ? counts : {}),
      ...(inspectProofEvidence ? { sourceEvidence: (["A", "B", "C"] as const).flatMap(letter => [true, false].flatMap(current => {
        const group = state.proofs.filter(proof => proof.letter === letter && proof.current === current && proof.status === "completed");
        return group.length ? [{ letter, current, count: group.length, representativeRunId: group[0].runId }] : [];
      })) } : {}),
    },
    ...(inspectAuthorization ? { authorizations: state.proofAuthorizations.map(authorization => ({
      authorizationId: authorization.authorizationId, artifactId: authorization.artifactId, letters: authorization.letters,
      status: authorization.status, maxNewRuns: authorization.maxNewRuns, usedRuns: authorization.usedRuns,
      effectiveMaxNewRuns:authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns,
      completedImages: authorization.completedImages, reusedImages: authorization.reusedImages,
      remainingNewRuns: authorization.remainingNewRuns ?? Math.max(0, (authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns) - authorization.usedRuns), error: authorization.error,
      scope: "Concept proofs only; no artist acceptance or production generation.",
    })) } : {}),
    ...(inspectIdentities ? { libraryIdentitySources } : {}),
    ...(inspectFindings ? { findings } : {}),
    ...(inspectJobs ? { jobs: { active: jobs.filter(job => job.status === "queued" || job.status === "running").map(jobReading),
      latest: [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 1).map(jobReading) } } : {}),
    currentQuestion: snapshot.question ? { stage: planningStageName(snapshot.question.binding.stage), status: snapshot.question.status,
      blocked: snapshot.question.blocked, allowedCommands: snapshot.question.allowedCommands, nextStep:snapshot.question.nextStep ?? null, ...locationReading } : null,
    nextStages: pendingStages.slice(0, 2)
      .map(stage => ({ stage: planningStageName(stage.stage), keys: stage.keys.map(key => ({ key: key.key, status: key.status })) })),
    omittedGroups: [
      ...(!inspectNotes ? ["notesSourceEvidence"] : []), ...(!inspectDirections ? ["directionDetails"] : []),
      ...(!inspectFrames ? ["frameProposals"] : []), ...(!inspectIdentities ? ["libraryIdentitySources"] : []),
      ...(!inspectProofs ? ["proofCounts"] : []), ...(!inspectProofEvidence ? ["proofProvenance"] : []),
      ...(!inspectAuthorization ? ["authorizations"] : []), ...(!inspectFindings ? ["findings"] : []),
      ...(!inspectJobs ? ["jobs"] : []), "individualProofFiles", "imagePixels", "olderJobHistory", "establishedDesignContent",
    ],
    detailOmission: "Unlisted groups were not read for this question. Do not infer their state from earlier replies.",
  };
  return {
    project: projectFacts, notes: notesReading,
    ...(retrieval ? {retrieval} : {}),
    ...(productionReview ? {productionReview} : {}),
    ...(inspectLocations || locationChoice ? {locationScope} : {}),
    pitches: look ? { ...(detailed ? artifactReading(look) : { artifactId: look.id, version: look.version, status: look.status, stale: look.stale }), artistAccepted: look.status === "accepted", chosen: parsed?.ok ? parsed.value.chosen : null,
      acceptedDirection: acceptedLook && acceptedParsed?.ok ? { ...artifactReading(acceptedLook), letter: acceptedParsed.value.chosen } : null,
      proposals, ...(parsed && !parsed.ok ? { readingError: parsed.error } : {}) } : null,
    preference: state.preference ? { letter: state.preference.letter, title: state.preference.title, jobId: state.preference.jobId,
      meaning: "Recorded creative guidance only. Later neutral corrections do not accept or revoke this preference." } : null,
    libraryIdentitySources,
    proofs: { ...counts, identityPhotosBound: false, visualReview: "not-read-by-chat", artistReviewVerdictsRead: false,
      meaning: "These are concept images, separate from production stills and video. Completed does not mean artist-approved or visually correct.",
      ...(detailed ? { records: state.proofs.map(proof => ({ conceptId: proof.conceptId, letter: proof.letter, frameIndex: proof.frameIndex,
        current: proof.current ?? null, status: proof.status, runId: proof.runId, intentSourceSha256: proof.sourceSha256,
        image: proof.art?.ref ?? null, error: proof.error ?? null })) } : {
        sourceEvidence: (["A", "B", "C"] as const).flatMap(letter => [true, false].flatMap(current => {
          const group = state.proofs.filter(proof => proof.letter === letter && proof.current === current && proof.status === "completed");
          return group.length ? [{ letter, current, count: group.length, representativeRunId: group[0].runId }] : [];
        })),
      }) },
    authorizations: state.proofAuthorizations.map(authorization => ({ ...(detailed ? authorization : {
      authorizationId: authorization.authorizationId, artifactId: authorization.artifactId, letters: authorization.letters, status: authorization.status,
      maxNewRuns: authorization.maxNewRuns, usedRuns: authorization.usedRuns, completedImages: authorization.completedImages, reusedImages: authorization.reusedImages, error: authorization.error,
      effectiveMaxNewRuns:authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns,
    }),
      remainingNewRuns: authorization.remainingNewRuns ?? Math.max(0, (authorization.effectiveMaxNewRuns ?? authorization.maxNewRuns) - authorization.usedRuns),
      scope: "Concept proofs only; this does not accept a pitch, an image, a still checked to show the right person, motion or final production." })),
    jobs: { active: jobs.filter(job => job.status === "queued" || job.status === "running").map(jobReading),
      latest: [...jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, detailed ? 3 : 1).map(jobReading) },
    findings,
    currentQuestion: snapshot.question ? { ...(detailed ? snapshot.question : {
      binding: { artifactId: snapshot.question.binding.artifactId, artifactVersion: snapshot.question.binding.artifactVersion, stage: snapshot.question.binding.stage, key: snapshot.question.binding.key },
      status: snapshot.question.status, blocked: snapshot.question.blocked, allowedCommands: snapshot.question.allowedCommands,
      ...locationReading,
    }), ...locationReading, options: snapshot.question.options.map(({ value, label, blockers }) => ({ value, label, blockers })) } : null,
    establishedDesign: [...relevant.values()].filter(artifact => artifact.kind.startsWith("film.design.") && artifact.status === "accepted")
      .map(artifact => ({ ...artifactReading(artifact), kind: artifact.kind, key: artifact.key, content: readText(JSON.stringify(artifact.content)) })),
    nextStages: pendingStages.slice(0, 2)
      .map(stage => ({ stage: planningStageName(stage.stage), keys: stage.keys.map(key => ({ key: key.key, status: key.status, missingSummary: key.missingSummary, inputsError: key.inputsError })) })),
    ...(!detailed ? { detailOmission: "Individual proof filenames, complete receipt and old-job lists, repeated source bindings and validator measurement references are omitted. Frame proposals and full finding messages are included only when asked about. Counts, source evidence, current direction, finding codes, authorization and next-stage state are retained. Image pixels have not been read." } : {}),
  };
}

/*
 * "OR OFFER" (owner's production turns, 2026-11-28 and 2026-12-01): asked about Shot 11's oversized figure, the general
 * path answered "Would you like me to queue this re-animation now?" and the owner's "yes please" met the fixed refusal
 * that the Director never queues anything. A change is prepared only by the Studio's reading of the artist's own request.
 * Two words in the existing sentences, not a sentence of their own: a whole added sentence (measured 2026-12-01) pushed
 * the tight packs over their reading budget and left out the selected Shot.
 */
function headText(project: Project, conversationalActions = false, retrieved = false): string {
  const target = projectTargetDurationSeconds(project);
  if (retrieved) return [
    `You are the AI Director in the conversation for project ${JSON.stringify(project.name)} (${project.id}), target ${target ?? "unspecified"} seconds.`,
    `Read ${H.production.inline} before answering. Its project, accepted/stale artifacts, exact current outputs, review verdicts with who gave each and their original notes, active jobs and scoped budgets override earlier chat. Missing, unread or null evidence is not approval, success, installation or idle capacity.`,
    "Give a useful creative recommendation when requested, clearly separating proposed changes from saved instructions and image observations. Do not claim, promise or offer to edit, accept, queue or generate anything. Image metadata cannot qualify pixels, identities, geography or timing. Ask for the artist's actual next decision; never invent one.",
    `When ${H.production.inline} carries measured camera facts, say each was measured in this Studio's own test renders, in plain words, and recommend nothing they contradict.`,
    DIRECTOR_PLAIN_WORDS,
    "A bound review verdict applies only to its current Run and image hash, with its recorded actor and original limitations. A simulated filmmaker's agent verdict is not the owner's personal artistic approval. Saved instruction acceptance is separate. GPU authority applies only to its recorded scope and remaining allowance. Read-only recovery does not spend GPU allowance. Answer plainly, usually two to six sentences; use Shot numbers and labels.",
  ].join("\n");
  return [
    conversationalActions ? VOICE.replace("music-video studio", "filmmaking studio") : VOICE,
    "You are the Director in this project's sidebar. You have read the project pack below, and you help the artist with the next decision.",
    "- You only advise. Never say or imply that you changed, saved, accepted, rendered, queued or fixed anything, or offer to.",
    conversationalActions
      ? "- The artist works through this same project conversation. Explain the current question and its blockers plainly. The exact accepted operations come from the existing handlers, never from your prose. Old recommendations are history, not current instructions."
      : "- Typed messages run nothing, so never tell the artist to type a command. Point to the stage where they make the change themselves.",
    "- Ground factual claims in this pack. For a requested recommendation, give a clearly labeled, unaccepted proposal using the artist's requested goal, even if it differs from saved settings. Recommending a different runtime or location count does not require its prior acceptance and applies no change. Keep what is currently recorded separate from what you propose. When the brief, treatment or look informs your reasoning, cite it by name and quote its words.",
    "- Current project records are authoritative. Earlier assistant replies can be wrong; conversation history is not proof of state. Report missing or unread data explicitly.",
    "- Completed or adopted concept proofs are generated review material, never evidence of artist acceptance. This reading contains no image-review verdicts: do not call proofs accepted or approved. Pitch acceptance is the recorded artistAccepted/status, separate from preference and proof authorization. Proof counts do not determine which pitches are valid; use their recorded reviewBlockers.",
    "- No song attached does not establish a silent or mute film. A duration target is not rendered runtime. Follow the recorded next planning stage before proposing Shots or generation.",
    "- When a section below says it was shortened or left out, say that you have not read that part rather than guessing what it holds.",
    conversationalActions ? "- When discussing Film Pitches, present the actual recorded A/B/C choices and their genuine differences; do not invent alternatives or accept a preference as a decision. The creative Planner made these proposals; you explain them. Answer the artist's current question rather than returning to an earlier pitch decision." : "- When a choice is open, offer at most two concrete options and leave the choice to the artist.",
    "- Speak plainly: no model names, package ids, graph nodes or config keys, and never invent a setting.",
    `- ${DIRECTOR_PLAIN_WORDS}`,
    "- Name Shots as Shot N with their label. Two to six sentences unless the artist asks for more.",
    "",
    `PROJECT "${project.name}" (id ${project.id}): ${conversationalActions ? "a Film with no song attached" : project.kind === "visual" ? "a visual piece" : "a music video"}, ${project.aspect} at ${project.fps} fps` +
      `${target ? `, ${Math.round(target)} seconds` : ""}, ${project.shots.length} Shot${project.shots.length === 1 ? "" : "s"}.`,
  ].join("\n");
}

/** In the compact tier, at most this many Shots named in the message keep their identity rows; the rest read compactly. */
export const DIRECTOR_COMPACT_NAMED_IDENTITY_ROWS = 4;
const COMPACT_REVIEW_NOTES = 4;
const COMPACT_NOTE_CHARS = 120;
const COMPACT_STORY_CHARS = 500;

/** Shots the artist names by number ("Shot 12", "shots 3, 5 and 9"); ranges and groups are not expanded. */
function namedShotIndexes(message: string): ReadonlySet<number> {
  const indexes = new Set<number>();
  for (const match of message.matchAll(/\bshots?\s*#?\s*(\d+(?:\s*(?:,|and|&|or)\s*#?\s*\d+)*)/gi)) {
    for (const number of match[1].matchAll(/\d+/g)) indexes.add(Number(number[0]));
  }
  return indexes;
}

function compactExcerpt(text: string, maximum: number): string | { readonly text: string; readonly shown: number; readonly total: number } {
  const read = cutAtWord(text, maximum);
  return read.length < text.length ? { text: read, shown: read.length, total: text.length } : text;
}

type CompactRow = Record<string, unknown>;
const compactRecord = (value: unknown): CompactRow | null => value && typeof value === "object" && !Array.isArray(value) ? value as CompactRow : null;
const compactText = (value: unknown, maximum: number) => {
  const text = typeof value === "string" ? value : typeof compactRecord(value)?.text === "string" ? compactRecord(value)!.text as string : null;
  const total = typeof compactRecord(value)?.total === "number" ? compactRecord(value)!.total as number : text?.length ?? 0;
  if (text === null) return null;
  const read = cutAtWord(text, maximum);
  return read.length < total ? { text: read, shown: read.length, total } : read;
};

/**
 * THE COMPACT PRODUCTION TIER (2026-11-23, director-architecture U1).
 *
 * Measured on the Spark with the Director brain's own tokenizer
 * (`scripts/director-pack-size.mjs`, MEASURED_REFERENCE §8dn): on takes 2 to 7
 * of the Four Seasons Film, 32 to 40 built Shots each, the smallest pack the
 * operational reading allowed was 4,868 to 7,928 tokens, and 13,050 for a
 * quality question, against the 4,096-token Spark budget. So
 * `buildDirectorContextPack` refused every general turn on every built take,
 * and the artist got scripted guidance with no model call. The cost was the
 * per-Shot identity table: three UUIDs a row, and Qwen spends a token on every
 * digit, about 133 tokens a Shot before anyone asks anything.
 *
 * This tier reads every current Shot's number and label, and the state of its
 * still, clip and manual clip review (receipt-bound or not, the verdict and
 * its actor, any error): the most common state once, then every Shot in
 * another state, consecutive ones as a range. The focused Shot and up to four
 * Shots the message names keep their complete operational identity rows.
 * Other Shots' IDs, Run IDs, hashes and event IDs, cut and export hashes,
 * grant targets and the cited quality evidence are NOT read, and the reading
 * says so in `cryptographicDetailRead` and `omittedGroups`; review notes are
 * read up to a stated count and length. Nothing here is an approval or an
 * execution plan; it is the same reading at a smaller resolution, and the
 * refusal below still fires when even this cannot fit.
 */
function compactProductionReading(input: DirectorContextPackInput, operational: CompactRow,
  read: DirectorStateRetrieval): CompactRow {
  const retrieval = operational.retrieval as CompactRow & { readonly shots: readonly (readonly unknown[])[] };
  const ordered = [...read.shots].sort((left, right) => left.index - right.index);
  const named = namedShotIndexes(input.message);
  const namedRows = ordered.filter(row => named.has(row.index) && row.shotId !== input.focusShot?.id);
  const keptNamed = namedRows.slice(0, DIRECTOR_COMPACT_NAMED_IDENTITY_ROWS);
  const identityIds = new Set([...(input.focusShot ? [input.focusShot.id] : []), ...keptNamed.map(row => row.shotId)]);
  /*
   * Each cell opens with whether the still or clip is made: "none" and a bare error read as "no media" (context fixes,
   * 2026-11-24). A made one names its verdict and who gave it when one is recorded, and nothing when none is, which
   * `stateMeaning` says; "made" in place of "no verdict" keeps forty Shots' reading as small as it was.
   */
  const media = (value: DirectorRetrievedMedia | null) => value === null ? DIRECTOR_MEDIA_STATE_WORDS.notMade : [
    DIRECTOR_MEDIA_STATE_WORDS.made,
    ...(value.receiptBound ? [] : [DIRECTOR_UNMATCHED_MEDIA_WORDS]),
    ...(value.verdict ? [`${value.verdict.verdict} by ${value.verdict.actor}`] : []),
    ...(value.error ? [`error: ${cutAtWord(value.error, 120)}`] : []),
  ].join(", ");
  const review = (manual: DirectorStateRetrieval["shots"][number]["manualReview"]) => manual ? [
    manual.status, ...(manual.status === "current" && manual.verdict ? [manual.verdict] : []),
    ...(manual.error ? [`error: ${cutAtWord(manual.error, 120)}`] : []),
  ].join(", ") : null;
  // The most common state is read once; every Shot in another state is listed, consecutive ones as a range.
  // Every Shot keeps its own number and label in `shots`.
  const cellsOf = new Map(ordered.map(row => [row.shotId, [media(row.still), media(row.clip), review(row.manualReview)] as const]));
  const tally = new Map<string, number>();
  for (const cells of cellsOf.values()) tally.set(JSON.stringify(cells), (tally.get(JSON.stringify(cells)) ?? 0) + 1);
  const common = [...tally.entries()].sort((left, right) => right[1] - left[1])[0];
  const exceptions: { first: number; last: number; cells: readonly (string | null)[] }[] = [];
  for (const row of ordered) {
    const cells = cellsOf.get(row.shotId)!;
    if (common && JSON.stringify(cells) === common[0]) continue;
    const previous = exceptions.at(-1);
    if (previous && previous.last + 1 === row.index && JSON.stringify(previous.cells) === JSON.stringify(cells)) previous.last = row.index;
    else exceptions.push({ first: row.index, last: row.index, cells });
  }
  const notes: CompactRow[] = [];
  let notesTotal = 0;
  for (const row of ordered) {
    if (identityIds.has(row.shotId)) continue;
    const manualNote = row.manualReview?.note && row.manualReview.note !== row.clip?.verdict?.note ? row.manualReview.note : null;
    for (const [stage, note] of [["still", row.still?.verdict?.note], ["clip", row.clip?.verdict?.note], ["manualClipReview", manualNote]] as const) {
      if (!note) continue;
      notesTotal += 1;
      if (notes.length < COMPACT_REVIEW_NOTES) notes.push({ shot: row.index, stage, note: compactExcerpt(note, COMPACT_NOTE_CHARS) });
    }
  }
  const indexOf = new Map(ordered.map(row => [row.shotId, row.index]));
  const quality = compactRecord(retrieval.qualityReview);
  const findings = Array.isArray(quality?.findings) ? quality!.findings as readonly unknown[] : null;
  const compactQuality = quality && findings ? {
    scope: quality.scope, status: quality.status, stale: quality.stale, phase: quality.phase, ...(quality.incomplete ? { incomplete: quality.incomplete } : {}),
    visualInspectionPerformed: quality.visualInspectionPerformed, sampledFrameCount: quality.sampledFrameCount,
    inspectionMeaning: quality.inspectionMeaning, findingsRead: quality.findingsRead,
    findings: findings.map(value => {
      const finding = compactRecord(value) ?? {};
      const correction = compactRecord(finding.correction);
      return { classification: finding.classification, confidence: finding.confidence,
        shots: Array.isArray(finding.shotIds) ? finding.shotIds.map(id => indexOf.get(String(id)) ?? "not a current Shot") : [],
        observed: compactText(finding.observed, 160),
        assessment: compactRecord(finding.assessment)?.recommendation ?? null,
        correction: correction ? { kind: correction.kind, proposalOnly: correction.proposalOnly, text: compactText(correction.text, 160) } : null };
    }),
    evidenceRead: { requirements: quality.requirementsRead ?? null, frames: Array.isArray(quality.frames) ? quality.frames.length : 0,
      sources: Array.isArray(quality.sources) ? quality.sources.length : 0, feedback: compactRecord(quality.feedback) ? {
        assessmentsRead: compactRecord(quality.feedback)!.assessmentsRead, eventsRead: compactRecord(quality.feedback)!.eventsRead } : null },
    detailOmission: "Compact reading: each finding's Shots, observation and proposal are read in part; the review and finding IDs, cited requirement text, frame and source identities, run IDs, limitations and feedback events were not read here. Unread findings or evidence never mean zero defects; the shared evidence card keeps the whole report.",
    meaning: quality.meaning,
  } : quality;
  const cut = compactRecord(retrieval.cut);
  const sequence = compactRecord(cut?.sequence), edit = compactRecord(cut?.edit), master = compactRecord(cut?.master);
  const hardware = compactRecord(retrieval.hardware) ?? {};
  const packages = Array.isArray(hardware.packages) ? hardware.packages as readonly CompactRow[] : [];
  const story = input.project.treatment?.trim() ? input.project.treatment : input.project.brief ?? "";
  const storyRead = cutAtWord(story, COMPACT_STORY_CHARS);
  const budgets = Array.isArray(retrieval.budgets) ? retrieval.budgets as readonly CompactRow[] : [];
  return {
    ...operational,
    project: { ...(compactRecord(operational.project) ?? {}), story: { field: input.project.treatment?.trim() ? "treatment" : H.brief.inline, text: storyRead,
      shown: storyRead.length, total: story.length, ...(storyRead.length < story.length ? { omission: "The remaining characters were not read in this context." } : {}) } },
    retrieval: {
      stateSourceSha: retrieval.stateSourceSha,
      ...(quality ? { qualityReview: compactQuality } : {}),
      shotColumns: ["index", "label"], shots: ordered.map(row => [row.index, row.label]),
      stateColumns: ["shots", "still", "clip", "manualClipReview"],
      stateMeaning: `${DIRECTOR_MEDIA_STATE_WORDS.made} or ${DIRECTOR_MEDIA_STATE_WORDS.notMade}; a made one names its verdict and who gave it, if any, and matches its own render record unless marked ${DIRECTOR_UNMATCHED_MEDIA_WORDS}.`,
      commonState: common ? [`every Shot not listed in otherStates (${common[1]})`, ...JSON.parse(common[0]) as readonly unknown[]] : null,
      otherStates: exceptions.map(state => [state.first === state.last ? `${state.first}` : `${state.first}-${state.last}`, ...state.cells]),
      ...(notesTotal ? { reviewNotes: notes, reviewNotesRead: { shown: notes.length, total: notesTotal } } : {}),
      ...(identityIds.size ? { identityColumns: retrieval.shotColumns, identityMediaColumns: retrieval.mediaColumns,
        identityRows: retrieval.shots.filter(row => identityIds.has(String(row[0]))) } : {}),
      ...(namedRows.length > keptNamed.length ? { namedIdentityRowsOmitted: namedRows.length - keptNamed.length } : {}),
      ...(retrieval.craft ? { craft: retrieval.craft } : {}),
      jobsRead: retrieval.jobsRead, jobs: retrieval.jobs, jobScope: retrieval.jobScope,
      budgetsRead: retrieval.budgetsRead,
      budgets: budgets.map(row => ({ authorizationId: row.authorizationId, scope: row.scope, status: row.status, maximum: row.maximum, used: row.used,
        remaining: row.remaining, targetCount: Array.isArray(row.targets) ? row.targets.length : 0, runCount: Array.isArray(row.runIds) ? row.runIds.length : 0, error: row.error })),
      budgetHistory: retrieval.budgetHistory,
      ...(cut ? { cut: {
        ...(sequence ? { sequence: { revision: sequence.revision, name: sequence.name, seconds: sequence.seconds, exportCount: sequence.exportCount,
          currentEntryExports: sequence.currentEntryExports, olderEntryExports: sequence.olderEntryExports, releaseApproval: sequence.releaseApproval, error: sequence.error } } : {}),
        ...(edit ? { edit: { enabled: edit.enabled, fps: edit.fps, seconds: edit.seconds, error: edit.error } } : {}),
        ...(master ? { master: { createdAt: master.createdAt, clipCount: master.clipCount, seconds: master.seconds, approved: master.approved,
          sourceMatch: master.sourceMatch, sourceMatchReason: master.sourceMatchReason, error: master.error } } : {}),
      } } : {}),
      hardware: { machine: hardware.machine, memoryModel: hardware.memoryModel, memoryPolicy: hardware.memoryPolicy,
        memorySwitchHold: compactRecord(hardware.memorySwitch)?.hold ?? null, admission: hardware.admission, error: hardware.error,
        packageColumns: ["id", "operationalStatus", "onThisHost"],
        packages: packages.map(row => [row.id, row.operationalStatus, !row.hostEligible ? cutAtWord(String(row.hostRefusal ?? "refused on this host"), 160)
          : row.installed === false ? "weights missing" : typeof row.runtimeRefusal === "string" ? cutAtWord(row.runtimeRefusal, 160) : "eligible"]) },
      errors: retrieval.errors, scope: retrieval.scope, artifactSummary: retrieval.artifactSummary,
      cryptographicDetailRead: { ...(compactRecord(retrieval.cryptographicDetailRead) ?? {}), otherShotAndRunIds: false,
        meaning: "stateSourceSha binds this read. Only identityRows and jobs carry Shot or Run IDs; the rest stay on the Director GET, unread by this model." },
    },
    omittedGroups: [...(Array.isArray(operational.omittedGroups) ? operational.omittedGroups as readonly string[] : []),
      "nonfocusedShotAndRunIds", "projectSourceSha", "cutAndExportHashes", "budgetTargets", "qualityEvidenceDetail", "storyAfterExcerpt"],
    detailOmission: "Compact reading: every Shot's number, label, media state, verdict and actor, the active work and remaining allowances are read; other Shots' identities, hashes and the listed groups are not. Infer neither them nor any approval.",
  };
}

/**
 * THE FILM AS IT IS NOW (`film-now.ts`): what the records hold beside what the brief asked for, and where they differ,
 * which says the brief's numbers are not the film's state. A few lines, filled after every section the pack carried
 * before it (`FILL_ORDER`); left out, its heading says so only when it fits.
 */
function filmNowSource(input: DirectorContextPackInput): Source {
  return wholeSource("film-now", H["film-now"].heading, directorFilmNowLines(directorFilmNow(input.project, input.production)).join("\n"), "");
}

/**
 * THE SHOTS AT A GLANCE (`shot-digest.ts`, gap analysis P3): the Shots' label ranges, where labels and places disagree,
 * repeated actions and the counts by label, place and scene, counted by the app so the model never counts forty rows.
 * Shown after the film as it is now, filled last (`FILL_ORDER`), one sentence at a time; absent below
 * `DIRECTOR_SHOT_DIGEST_MIN_SHOTS` or without a current owner read.
 */
function shotDigestSource(input: DirectorContextPackInput): Source[] {
  const { project } = input;
  if (!input.production?.state.retrieval) return [];
  const rows = directorShotDigest({ shots: directorShotDigestShots(project, input.production.state), places: directorFilmNow(project, input.production).places?.names ?? null });
  if (!rows.length) return [];
  const label = H.shots.heading, lead = directorShotDigestLead(project.shots.length);
  return [{ id: "shots", label, unit: "entries", total: rows.length, max: rows.length,
    render(shown) {
      const kept = Math.max(0, Math.min(shown, rows.length));
      /* No "shots:" before the counts: "shots: 3" reads as a count of Shots to the answer's claim check. */
      const note = kept < rows.length ? `${kept} of ${rows.length} lines shown; ${rows.length - kept} left out ${FIT}` : null;
      return { system: kept ? [heading(label, note), lead, ...rows.slice(0, kept)].join("\n") : heading(label, note), messages: [], shown: kept, note };
    } }];
}

/**
 * WHAT THE ARTIST CAN DO ABOUT THIS QUESTION (`operation-areas.ts`): the operations of each area the question asks about,
 * by name, and where in the app that work is, one row per area. After the records, so the prompt before it is the same
 * on every turn. Filled last (`FILL_ORDER`), one area at a time: what is left after every other section, the later areas
 * yielding first. Absent when no area applies.
 */
function operationsSource(input: DirectorContextPackInput): Source[] {
  const section = directorOperationAreaRows({ message: input.message, project: input.project, current: input.program?.current?.stage ?? null });
  if (!section) return [];
  const label = H.operations.heading, rows = section.rows;
  return [{ id: "operations", label, unit: "entries", total: rows.length, max: rows.length,
    render(shown) {
      const kept = Math.max(0, Math.min(shown, rows.length));
      const note = kept < rows.length ? `operations: ${kept} of ${rows.length} areas shown; ${rows.length - kept} left out ${FIT}` : null;
      /* With no area shown the lead says nothing of what is here: the heading says what was left out, and the families stay in the capabilities. */
      return { system: kept ? [heading(label, note), section.lead, ...rows.slice(0, kept)].join("\n") : heading(label, note), messages: [], shown: kept, note };
    } }];
}

/** Sections carried whole on every turn, before the budget is spent; never cut. */
const ALWAYS_CARRIED: ReadonlySet<DirectorPackSectionId> = new Set(["capabilities"]);

/** The sections in display order: stable first. */
function directorPackSources(input: DirectorContextPackInput, maxTurns: number, shortSteps = false): Source[] {
  const { project, hardwareProfileId } = input;
  const card = project.storyboardBoard?.treatmentCard ?? null;
  const motionReading = input.motionProposal || input.motionReading;
  const filmState = motionReading ? null : directorFilmStateReading(input);
  const reviewAdvice = hardwareProfileId === "dgx-spark" && input.production?.state.production && !input.production.question
    ? "Saved-input excerpts below are current Shot instructions, not image-pixel observations. The current advisory reply saves no new suggestions. Compare proposed changes against these saved inputs; do not treat a suggestion as an applied edit or replacement image. Reviewing or accepting revised instructions does not render or approve an image. A proposed replacement needs separate rendering authorization and visual review before animation. Animation performs a Shot's saved motion; editing joins generated clips. Metadata does not qualify image appearance, identity or physical geography.\n" : "";
  const production = motionReading ? motionProductionText(input)
    : filmState ? `${reviewAdvice}Authoritative read-only facts from this project's existing records. The creative Planner authored the planning artifacts; this chat explains them.\n${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify(filmState)}` : input.productionSummary;
  const fullProduction = wholeSource("production", H.production.heading, production ?? null, "Current production state was not readable.");
  const relevant = filmState ? directorFilmStateReading(input, false) : null;
  const review = input.production?.state.production;
  const notes = relevant?.notes as Record<string,unknown> | null | undefined;
  const pitches = relevant?.pitches as Record<string,unknown> | null | undefined;
  // A completed planning flow still needs its real production state when a
  // broad question also asks for more optional detail than the CPU read fits.
  // Keep this fallback local to DGX post-planning review. Active artist
  // questions and other hardware retain their established reading tiers.
  const retrieved=directorRetrievedStateReading(input);
  const essential = retrieved && relevant && !relevant.readingError ? {
    project:relevant.project,retrieval:retrieved,
    // Retrieval already carries every current Shot/Run/hash/verdict identity.
    // The larger review repeats those rows plus instruction excerpts; keep it
    // optional so it cannot evict the mandatory identity/authority tables.
    productionReview:review ? {shotCount:review.shots.length,stillCount:review.stillCount,clipCount:review.clipCount,nextStep:review.nextStep} : null,
    notes:notes ? {artifactId:notes.artifactId,version:notes.version,status:notes.status,stale:notes.stale} : null,
    pitches:pitches ? {artifactId:pitches.artifactId,version:pitches.version,status:pitches.status,stale:pitches.stale,artistAccepted:pitches.artistAccepted,
      chosen:pitches.chosen,acceptedDirection:pitches.acceptedDirection} : null,
    currentQuestion:relevant.currentQuestion,nextStages:relevant.nextStages,
    omittedGroups:["fullArtifactContentsAndHashes","frameProposals","savedInstructionExcerpts","duplicatedProductionShotRows","oldChat","oldRuns","imagePixels","unselectedEngineRows"],
    detailOmission:"The compact retrieval identity tables are complete for current records; only the named optional detail is omitted. Suggestions do not change any record.",
  } : hardwareProfileId === "dgx-spark" && relevant && !relevant.readingError && review && !input.production?.question ? {
    project:relevant.project,
    productionReview:{...relevant.productionReview as Record<string,unknown>,shots:
      ((relevant.productionReview as {shots?: readonly Record<string,unknown>[]}).shots ?? []).map(({id: _id,...shot}) => shot)},
    notes:notes ? {artifactId:notes.artifactId,version:notes.version,status:notes.status,stale:notes.stale} : null,
    pitches:pitches ? {artifactId:pitches.artifactId,version:pitches.version,status:pitches.status,stale:pitches.stale,
      artistAccepted:pitches.artistAccepted,chosen:pitches.chosen,acceptedDirection:pitches.acceptedDirection} : null,
    currentQuestion:relevant.currentQuestion,nextStages:relevant.nextStages,
    omittedGroups:["notesSourceEvidence","directionDetails","frameProposals","libraryIdentitySources","proofCounts","proofProvenance","authorizations","findings","jobs","individualProofFiles","imagePixels","olderJobHistory","establishedDesignContent","productionShotIds"],
    detailOmission:"Budget-limited production reading: the listed optional groups, including requested details, were not read. Do not infer them or any image approval or render authorization from history.",
  } : null;
  const currentRead=input.production?.state.retrieval;
  // Advice does not execute against these values. In the smallest DGX tier,
  // retain exact Run/Shot identities, actor-qualified verdicts and review text;
  // leave nonfocused cryptographic detail on the source-bound authoritative GET.
  // A focused Shot still carries its complete identity row. This is explicit
  // omission, not a shortened hash or a reconstructed approval.
  const operational = hardwareProfileId === "dgx-spark" && essential && retrieved && Array.isArray(retrieved.shots)
    && currentRead?.projectId === project.id ? {
    ...essential,
    // The saved cut and master below already carry their actual state. The
    // UI's derived next-step paragraph repeats that state and quality copy;
    // spending the last tier on that paragraph can evict the whole owner read.
    productionReview:review ? {shotCount:review.shots.length,stillCount:review.stillCount,clipCount:review.clipCount,nextStepRead:false} : null,
    notes:essential.notes ? {...essential.notes,artifactId:undefined} : null,
    pitches:essential.pitches ? {...essential.pitches,artifactId:undefined,
      acceptedDirection:essential.pitches.acceptedDirection && typeof essential.pitches.acceptedDirection === "object"
        ? {...essential.pitches.acceptedDirection,artifactId:undefined} : essential.pitches.acceptedDirection} : null,
    retrieval:{...retrieved,
      scope:"The current records only, read from their owners; no pixel observation, artistic approval or permission to start a job.",
      jobScope:"This project's planning and generation ledger only; no global idle or guardian admission claim.",
      budgetHistory:{...(retrieved.budgetHistory as Record<string,unknown>),meaning:undefined},
      artifactColumns:undefined,artifacts:undefined,
      artifactSummary:{count:currentRead.artifacts.length,acceptedCurrent:currentRead.artifacts.filter(row=>row.acceptedCurrent).length,
        stale:currentRead.artifacts.filter(row=>row.stale).length,detailsRead:false},
      mediaColumns:["runId","sha256 (unfocused: not-read)","receiptBound","verdict[eventId (unfocused: not-read),verdict,actor,originalReviewNote]","error"],
      shots:currentRead.shots.map(row=>{
        const full=(retrieved.shots as unknown[][]).find(value=>value[0]===row.shotId)!;
        const manual=full[5] as Record<string,unknown>|null;
        const review=manual ? {...manual,
          ...(manual.runId && manual.runId===row.clip?.runId ? {runId:undefined,runIdFromClip:true} : {}),
        } : null;
        if(row.shotId===input.focusShot?.id)return [...full.slice(0,5),review && manual?.artifactSha256===row.clip?.sha256
          ? {...review,artifactSha256:undefined,artifactSha256FromClip:true} : review];
        const media=(value:typeof row.still)=>value ? [value.runId,"not-read",value.receiptBound,
          value.verdict ? ["not-read",value.verdict.verdict,value.verdict.actor,value.verdict.note] : null,value.error] : DIRECTOR_MEDIA_STATE_WORDS.notMade;
        return [row.shotId,row.index,row.label,media(row.still),media(row.clip),review ? {
          ...review,...("artifactSha256" in review ? {artifactSha256:"not-read"} : {}),
          ...("preferenceId" in review ? {preferenceId:"not-read"} : {}),
        } : null];
      }),
      cryptographicDetailRead:{focusedShotId:input.focusShot?.id ?? null,otherMediaHashes:false,otherVerdictEventIds:false,artifactIds:false,
        meaning:"stateSourceSha binds the fresh owner read. Omitted hashes, event IDs and artifact IDs remain on the Director GET, unread by this model."},
    },
    omittedGroups:[...essential.omittedGroups,"nonfocusedMediaHashes","nonfocusedVerdictEventIds","planningArtifactIds","derivedNextStepParagraph"],
    detailOmission:"Exact Run/Shot identities, verdict actors, original notes, active work and remaining allowances are read. Settled grant details and named omissions are unread; do not infer them or approval.",
  } : null;
  // The smallest tier exists wherever the operational one does: the DGX's budget with a current owner read.
  const compact = operational && currentRead ? compactProductionReading(input, operational, currentRead) : null;
  const fullTier = compact ? 5 : operational ? 4 : essential ? 3 : 2, relevantTier = fullTier - 1;
  // Keep a complete, parseable core when optional per-output detail cannot fit.
  // Truncating JSON or dropping this whole section would lose the actual state.
  const productionSource: Source = filmState ? {
    ...fullProduction, total: fullTier,
    max: /\b(?:full|complete|raw)\b[\s\S]{0,240}\b(?:metadata|records|receipts|evidence)\b/i.test(input.message) ? fullTier : relevantTier,
    render(shown) {
      if (shown >= fullTier) return { ...fullProduction.render(1), shown: fullTier };
      if (shown === 0) return fullProduction.render(0);
      const reduced = essential && shown < relevantTier;
      const smallest = operational && shown === (compact ? 2 : 1);
      const tiniest = compact && shown === 1;
      const note = tiniest ? "production: compact current facts; other Shots' identities and the omitted groups are listed as not read"
        : reduced ? "production: essential current facts; omitted groups are listed" : "production: question-relevant current facts; omitted groups are listed";
      // The compact reading reads other Shots' states, not their identities; its lead must not say identities are read.
      const advice=tiniest && retrieved ? "Shot states and authority are read below; other Shots' identities, instruction excerpts and pixels were not. Do not infer them.\n"
        : reduced && retrieved ? "Current identities and authority are read below. Full saved-instruction excerpts and image pixels were not read; do not infer them.\n" : reviewAdvice;
      return { system: `${heading(H.production.heading, note)}\n${advice}Authoritative read-only current project facts.\n${DIRECTOR_RECORDS_DATA_LEAD}${JSON.stringify(tiniest ? compact : smallest ? operational : reduced ? essential : relevant)}`, messages: [], shown, note };
    },
  } : fullProduction;
  const sources = [
    capabilitiesSource(hardwareProfileId,!!input.productionSummary,!!input.production?.state.retrieval,input.message,input.project),
    textSource("look", H.look.heading, lookText(project), "No look is set yet."),
    textSource("brief", H.brief.heading, project.brief ?? "", "No brief is written yet."),
    filmNowSource(input),
    ...shotDigestSource(input),
    textSource("treatment", H.treatment.heading, project.treatment ?? "", "No treatment is saved."),
    /* The whole manifest's index (#166): every section read, cited by section, ahead of the raw treatment it indexes. */
    textSource("bible", H.bible.heading, projectBibleContext(projectBibleSource(project), project.bible, { maxChars: Number.MAX_SAFE_INTEGER }), "The treatment has not been read section by section yet."),
    wholeSource("treatment-card", H["treatment-card"].heading, card ? treatmentCardContext(card, "panels") : null, "The treatment has not been read back as a card."),
    listSource("cast-places", H["cast-places"].heading, "entries", "entries", "", castPlaceRows(project), "No official people or places yet.", ""),
    boardSource(project),
    wholeSource("focus", H.focus.heading, motionReading ? motionFocusText(input) : focusText(project, input.focusShot), "No Shot is selected or named."),
    wholeSource("program", H.program.heading, programText(input,!!input.productionSummary,shortSteps), "The step list could not be read."),
    ...(production ? [productionSource] : []),
    ...(input.production?.state.retrieval ? operationsSource(input) : []),
    conversationSource(input.turns, maxTurns, locationCoverageRequest(input)),
  ];
  return motionReading ? sources.filter(source => ["capabilities","focus","production","conversation"].includes(source.id)) : sources;
}

/**
 * Build the pack. Every section is counted on its own while the budget is
 * spent, then the assembled prompt is counted once more; a whole that is
 * still over is cut from the lowest priority up. Capabilities are never cut.
 */
export async function buildDirectorContextPack(
  input: DirectorContextPackInput,
  options: DirectorContextPackOptions,
): Promise<DirectorContextPack> {
  const full = await buildDirectorContextPackOnce(input, options, false);
  /*
   * THE OPERATIONS KEEP THEIR ROOM (review of 1bdc03d5, guard 2). A Film's steps section carries the card's title and body,
   * which the A2 blind ablation measured as worth keeping; on a tight pack they took the room the operations fill last.
   * When the operations were cut, the pack is built again with the compact steps (`programText`'s `short`), and that one
   * is used only if it keeps more of them. Otherwise, and whenever the operations were not cut, the pack is the full one.
   */
  const operations = full.sections.find(row => row.id === "operations");
  if (!directorUsesFilmPlanning(input.project) || !operations || operations.status === "absent" || operations.shown >= operations.total) return full;
  const compact = await buildDirectorContextPackOnce(input, options, true);
  const kept = compact.sections.find(row => row.id === "operations");
  return kept && kept.shown > operations.shown ? compact : full;
}

async function buildDirectorContextPackOnce(
  input: DirectorContextPackInput,
  options: DirectorContextPackOptions,
  shortSteps: boolean,
): Promise<DirectorContextPack> {
  const budget = options.budgetTokens;
  // Current planning records carry the source and decisions. Keep this narrow
  // question's artist guidance without replaying superseded Director inventories.
  const maxTurns = Math.min(options.maxTurns ?? DIRECTOR_MAX_TURNS, (input.motionProposal || input.motionReading) ? 2 : locationCoverageRequest(input) ? 4 : DIRECTOR_MAX_TURNS);
  const sources = directorPackSources(input, maxTurns, shortSteps);
  const byId = new Map(sources.map((source) => [source.id, source]));
  const shown = new Map<DirectorPackSectionId, number>(sources.map((source) => [source.id, ALWAYS_CARRIED.has(source.id) ? source.max : 0]));
  // A selected Shot's full technical read must not evict the current review
  // state and action assignments after Film planning has already completed.
  const productionReviewRequired = !!input.production?.state.retrieval || input.hardwareProfileId === "dgx-spark" && !!input.production?.state.production && !input.production.question;
  const fillOrder: readonly DirectorPackSectionId[] = productionReviewRequired && !(input.motionProposal || input.motionReading) ? ["production",...FILL_ORDER.filter(id => id !== "production")] : FILL_ORDER;

  const counted = new Map<string, number>();
  const count = async (messages: readonly ChatMsg[]): Promise<number> => {
    const key = JSON.stringify(messages);
    const known = counted.get(key);
    if (known !== undefined) return known;
    const tokens = await options.countTokens(messages);
    counted.set(key, tokens);
    return tokens;
  };
  /* A quiet section left out says its omission only once its heading has been fitted after everything that outranks it. */
  const stated = new Set<DirectorPackSectionId>();
  const view = (source: Source, units: number): Rendered => {
    const rendered = source.render(units);
    return QUIET_WHEN_LEFT_OUT.has(source.id) && rendered.shown === 0 && !stated.has(source.id) ? { ...rendered, system: "", messages: [] } : rendered;
  };
  const cost = async (source: Source, units: number): Promise<number> => {
    const rendered = view(source, units);
    if (!rendered.system && !rendered.messages.length) return 0;
    return (await count([{ role: "system", content: rendered.system }])) + (rendered.messages.length ? await count(rendered.messages) : 0);
  };

  const baseHead = headText(input.project,!!input.productionSummary,!!input.production?.state.retrieval);
  const head = input.motionProposal ? `${baseHead}\n${DIRECTOR_MOTION_REPLY_GUIDANCE}` : baseHead;
  const user: ChatMsg = { role: "user", content: input.message };
  let used = (await count([{ role: "system", content: head }])) + (await count([user])) + (input.focusAnchor ? await count([{ role: "system", content: input.focusAnchor }]) : 0);
  for (const source of sources) used += await cost(source, shown.get(source.id) ?? 0);

  for (const id of fillOrder) {
    const source = byId.get(id);
    if (!source || source.max === 0) continue;
    const base = await cost(source, 0);
    const fits = async (units: number) => used - base + (await cost(source, units)) <= budget;
    let units = 0;
    if (await fits(source.max)) units = source.max;
    else {
      let low = 1;
      let high = source.max - 1;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        if (await fits(middle)) { units = middle; low = middle + 1; } else high = middle - 1;
      }
    }
    shown.set(id, units);
    used += (await cost(source, units)) - base;
    if (units === 0 && QUIET_WHEN_LEFT_OUT.has(id)) {
      stated.add(id);
      const heading = await cost(source, 0);
      if (used + heading <= budget) used += heading; else stated.delete(id);
    }
  }

  const assemble = (): ChatMsg[] => {
    const rendered = sources.map((source) => view(source, shown.get(source.id) ?? 0));
    return [
      { role: "system", content: [head, ...rendered.map((part) => part.system).filter(Boolean)].join("\n\n") },
      ...rendered.flatMap((part) => part.messages),
      ...(input.focusAnchor ? [{ role: "system" as const, content: input.focusAnchor }] : []),
      user,
    ];
  };
  let messages = assemble();
  let promptTokens = await count(messages);
  /* Over budget once assembled: a quiet section's left-out heading yields before any content does. */
  if (promptTokens > budget && stated.size) {
    stated.clear();
    messages = assemble();
    promptTokens = await count(messages);
  }
  for (const id of [...fillOrder].reverse()) {
    while (promptTokens > budget && (shown.get(id) ?? 0) > 0) {
      shown.set(id, Math.floor((shown.get(id) ?? 0) / 2));
      messages = assemble();
      promptTokens = await count(messages);
    }
    if (promptTokens <= budget) break;
  }
  if (input.hardwareProfileId === "dgx-spark" && promptTokens > budget) {
    throw new DirectorReadingError(`The Director context needs ${promptTokens} prompt tokens after optional sections were omitted, above its ${budget}-token budget. The complete artist message is preserved; shorten or split it before retrying.`);
  }
  if (productionReviewRequired && (shown.get("production") ?? 0) === 0) {
    throw new DirectorReadingError(`The current production review could not fit its ${budget}-token context budget. The complete artist message is preserved; shorten or split it before retrying rather than requesting advice without the current saved inputs.`);
  }

  const sections: DirectorPackSection[] = [];
  for (const source of sources) {
    const rendered = source.render(shown.get(source.id) ?? 0);
    const status: DirectorPackSectionStatus = source.total === 0 ? "absent"
      : rendered.shown >= source.total ? "whole"
        : rendered.shown === 0 ? "omitted" : "shortened";
    const silent = !view(source, shown.get(source.id) ?? 0).system && status === "omitted";
    sections.push({
      id: source.id, label: source.label, status, unit: source.unit, shown: rendered.shown, total: source.total,
      tokens: await cost(source, shown.get(source.id) ?? 0), note: rendered.note, ...(silent ? { silent: true as const } : {}),
    });
  }
  return { messages, sections, promptTokens, budgetTokens: budget, measured: directorCraftFactsCarried(messages[0].content),
    /* The motion reply's format block is marked as one: all of it is a directive to the model (third check, b62e4938). */
    instructions: [...baseHead.split("\n").filter(line => line.trim() && !line.startsWith("PROJECT \"")),
      ...(input.motionProposal ? [...DIRECTOR_MOTION_REPLY_FORMAT.map(format => ({ format })), ...DIRECTOR_MOTION_REPLY_RULES] : [])] };
}
