import "server-only";
import { refusalText } from "@/lib/server/refusal-text";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  BRAIN_RESERVE_MARGIN_TOKENS,
  brainChat,
  brainContextTokens,
  brainHealth,
  brainPromptTokens,
  type BrainChatOptions,
} from "@/lib/brain/client";
import type { ChatMsg } from "@/lib/brain/prompts";
import { startRoomPass, type RoomPass, type RoomPassDependencies, type RoomPassFinish } from "@/lib/brain/room-pass";
import { DIRECTOR_ADVISOR_ONLY_MESSAGE, DIRECTOR_AUTHORITY } from "@/lib/director/authority";
import { detectInventions } from "@/lib/director/capabilities";
import {
  buildDirectorContextPack,
  directorPackBudgetTokens,
  directorProjectCounts,
  type DirectorContextPack,
  type DirectorTurn,
  DirectorReadingError,
} from "@/lib/director/context-pack";
import type { DirectorProgram, DirectorPlanningView } from "@/lib/director/program";
import { directorProgramFromReads, readDirectorFilmStep, type DirectorFilmStepReading } from "@/lib/director/film-step-server";
import { FILM_PATH, filmStepWords } from "@/lib/director/film-next-step";
import { listCharacters } from "@/lib/projects/character-store";
import { storyboardStaleSketchPanelIds } from "@/lib/projects/storyboard-panel-workflow-package-server";
import { readPlanningStageTable } from "@/lib/projects/planning/planning-route-server";
import { previewStoryboardBuild } from "@/lib/projects/storyboard-build-server";
import { readDirectorConversation } from "@/lib/director/project-conversation-server";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { directorRecordChanges } from "./record-changes";
import { directorDiagnosticNote } from "./turn-trace-server";
import { directorTraceNote } from "./turn-trace-hook";
import { directorAnswerDeadline, type DirectorAnswerDeadline, type DirectorAnswerDeadlineTimers } from "./answer-deadline";
import { DIRECTOR_ANSWER_BUDGETS, directorAnswerOperation } from "./answer-budgets";
import { directorAnswerProvenance, directorProvenanceRecords, directorWithheldBy, type DirectorProvenanceInput } from "./answer-provenance";
import { directorRoutedCalls, selectDirectorModel, type DirectorModelSelection } from "./model-routing";
import type { DirectorModelRoutingLane } from "./model-routing-mode";
import type { DirectorConversationMessage, DirectorConversationSnapshot, DirectorModelBasis } from "@/lib/director/conversation-types";
import { DIRECTOR_SOURCE_CHANGED_NOTE, type DirectorAnswerDeadlineReading, type DirectorAnswerProvenance, type DirectorConversationExecution, type DirectorConversationReading } from "@/lib/director/conversation-types";
import { DIRECTOR_RECORDS_LEAD, directorCapabilityQuestion, directorCreativeRequest, directorFactRequest, directorFallbackFactRequest, directorFactSources, directorFilmKeyState, directorStoryStatusWords,
  readDirectorFacts, renderDirectorFacts } from "./project-facts";
import { planningCardStageOf, planningStageName } from "@/lib/projects/planning/planning-card-model";
import { directorCheckedModelText, directorCheckedNote, directorObservedShots, directorRemovedKinds, directorResidualClaimOptions, directorReplyWithoutClaims, directorStaleClaimIssues, validateDirectorFactClaims, type DirectorClaimLedger,
  type DirectorCheckedModelText, type DirectorFactClaimIssue, type DirectorRecordedClaims } from "./fact-claims";
import { directorAvailableOperationAreas } from "./operation-areas";
import { directorCraftCitationIssues } from "./craft-facts";
import { DIRECTOR_PLAIN_WITHHELD, directorCountHit, directorCountRecordLead, directorCountMismatches, directorCountValidation, directorIdentitiesAsked, directorInstructionPieces,
  directorPackVocabulary, directorPlainAnswer, directorWithheldLead, type DirectorInstruction } from "./plain-names";
import type { PlanningStageRow } from "@/lib/api-client";
import type { Character, Location, Project, Shot } from "@/lib/projects/types";
import type { LtxI2vPromptCandidate } from "@/lib/projects/prompt-authorship";
import { buildDirectorAwareness, directorAwarenessBinding, type DirectorAwareness, type DirectorAwarenessMachine } from "./awareness";
import { readDirectorAwarenessMachine } from "./awareness-machine-server";
import { recordDirectorAwareness } from "./awareness-store-server";
import { directorRecordsAnswer, directorRecordsAspects, directorRecordsPlaceNames, type DirectorRecordsAspect } from "./records-answer";
import { DIRECTOR_RECORDS_HISTORY_ASPECTS, directorAdviceAsked, directorHistoryFactAsked, directorJudgmentAsked, directorQuestionShape } from "./records-history";
import { readShotTakeRuns } from "@/lib/projects/take-stack-server";
import type { TakeStackRun } from "@/lib/projects/take-stack";
import { DIRECTOR_AWARENESS_ENTITY, directorAnswerEvidence, directorAwarenessEvidence, type DirectorAspectUses } from "./evidence-view";
import { directorQuestionRoute, directorRouteAnswer, directorRouteDisposition, directorRouteProvenance, directorRouteRecords, type DirectorQuestionRoute, type DirectorRouteAnswer,
  type DirectorRouteDisposition, type DirectorRouteProvenance } from "./question-route";
import type { DirectorFactRequest } from "./project-facts";
import type { FilmNextStepView } from "./film-next-step";
import { directorMotionDraftRequested, directorMotionProposalRequested } from "./motion-proposal";
import type { DirectorStarterReply } from "./conversation-types";
import { extractJson } from "@/lib/brain/prompts";
import { listLocations } from "@/lib/projects/location-store";
import { planningCastDigest, planningCastableDigest } from "@/lib/projects/planning/sources";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { filmCompletionOwnerWords } from "@/lib/projects/project-cut-state";
import { DIRECTOR_PLAIN_STAGES, DIRECTOR_STARTER_ACTIONS, directorFirstConversationApplies, directorLibraryNamesIn, directorStarterActions,
  directorStarterSchema, directorStarterText, parseDirectorStarterAnswer, type DirectorStarterAction,
  directorAnsweredQuestions, directorStarterWithoutAnswered, directorTappedQuestion, directorTypedReplyQuestions, directorStarterWithoutAskedAgain,
  directorIdeaMessages, directorModelWindowMessages, directorUndeliveredReply, directorRecordedDeliveries, directorIdeaLengthMismatch, directorLengthClock, directorDraftUnchangedLead, directorDraftReviseClosing,
  directorStarterAskedQuestions } from "./first-conversation";

/**
 * THE SIDEBAR DIRECTOR ANSWERS (#154). A question or a conversational turn
 * reads authoritative records for factual questions and uses the existing
 * brain for creative discussion. Everything else stays advisor-only: no field
 * written, no render reached.
 *
 * The call is recorded as a room pass ("director"), the pack whole, so the
 * artist can open exactly what the Director read and answered. The reply
 * goes through the header chat's own `detectInventions` guard before anyone
 * sees it; a reply naming a setting that does not exist is withheld, the
 * same rule, not a second copy of it.
 *
 * A brain that is offline, fails or is withheld never produces an error
 * bubble: the scripted guidance takes its place, which is the program's
 * current step and ask plus the exact stored fields the route read.
 */

export type DirectorConversationSource = "facts" | "director" | "withheld" | "offline" | "failed";

export interface DirectorConversationAnswer {
  readonly text: string;
  readonly source: DirectorConversationSource;
  /** The recorded pass when a brain call was made, answered or not. */
  readonly roomPassId: string | null;
  /** Provenance lines for the Director ledger row of this turn. */
  readonly evidence: readonly string[];
  readonly reading?: DirectorConversationReading;
  /** Existing immutable manual preview; neither Shot acceptance nor GPU authority. */
  readonly motionCandidate?: LtxI2vPromptCandidate;
  readonly motionProposalError?: string;
  /** The structured first reply on an empty Film (`first-conversation.ts`); options are answers the artist may tap. */
  readonly starter?: DirectorStarterReply;
  /**
   * A reply with no model answer in it (failed, offline, withheld): the reply's own opening, which says why there is no
   * model answer. Kept when the records change during the turn (`settleDirectorAnswer`), where the guidance after it is
   * read again; absent on a model answer and a records answer.
   */
  readonly lead?: string;
  /**
   * The turn's awareness contract, whole, IN MEMORY ONLY (awareness v1): recorded once under its sha by the turn
   * (`recordDirectorAwareness`), carried on the reading as its binding, and never written into a message or a request.
   */
  readonly awareness?: DirectorAwareness;
  /**
   * The server's statement leading a model reply some of whose sentences were removed (V1 closeout, claims): what went, by
   * kind, and what the records hold. It is the opening of `text`; the route records it as the reply's server-written lead.
   */
  readonly checkedLead?: string;
}

export interface DirectorConversationInput {
  readonly project: Project;
  readonly text: string;
  /** r13: see `DirectorContextPackInput.focusAnchor`; set only by the route's semantic discussion focus. */
  readonly focusAnchor?: string | null;
  /**
   * The model answers part of an OPERATIONAL turn (the route's rest of an operational request, or its qualifier; P2 recheck
   * HIGH): every model reply is then also read for a claim that something was done (`action-claim`), whatever the route
   * called its words. Absent on every other turn, which is read exactly as before.
   */
  readonly operationalTurn?: boolean;
  readonly focusShot: Shot | null;
  /** The saved transcript read BEFORE this message was appended, oldest first. */
  readonly turns: readonly DirectorTurn[];
  /** The exact stored fields the route read, shown whole in scripted guidance. */
  readonly fieldSummary: string;
  /** Grounded milestone/decision state from the canonical conversation read. */
  readonly productionSummary?: string;
  readonly production?: DirectorConversationSnapshot;
  readonly recordTimings?: Readonly<Record<string, number>>;
  readonly onExecution?: (observation: Partial<DirectorConversationExecution>) => void;
  /** The Start-page idea opening an empty Film: always the first-conversation reply, never a records answer. */
  readonly opening?: boolean;
  /**
   * The saved conversation `turns` was read from, each reply with its reading (story-identity U5). A model's window is
   * drawn from it: no records-answered turn, no fixed reply's text and, for a general answer, no planning milestone
   * (`directorModelWindowMessages`). Absent, the window is `turns` as given.
   */
  readonly history?: readonly DirectorConversationMessage[];
  /**
   * The turn's question route (unit A, `question-route.ts`), read once by the Director route before its read paths;
   * absent, it is read here from the words. Null: the turn carries a command object and is never routed. Its read time
   * is `recordTimings.routeMs` when the route read it.
   */
  readonly route?: DirectorQuestionRoute | null;
}

/**
 * A saved message as a model turn: its role and words, and a starter reply's structure so a tapped answer keeps its question.
 * Its saved time and its authority key ride along only so the pack can show a run of identical replies once
 * (`collapsedRepeats`, round 6 S6 RT16) without merging replies that came from different writers, sources or events.
 */
export function directorTurn(message: DirectorConversationMessage): DirectorTurn {
  const undelivered = directorUndeliveredReply(message);
  return { role: message.role, text: message.text, ...(message.role === "assistant" && message.conversation?.starter ? { starter: message.conversation.starter } : {}),
    ...(typeof message.ts === "string" ? { ts: message.ts } : {}), authority: directorTurnAuthority(message), ...(undelivered ? { undelivered } : {}) };
}
/** What wrote a saved message and on what authority, as one comparable key: never shown, never stored. */
function directorTurnAuthority(message: DirectorConversationMessage): string {
  const conversation = message.conversation, reading = conversation?.reading;
  return JSON.stringify([message.role, message.action ?? null, message.shotId ?? null, conversation?.kind ?? "reply", conversation?.source ?? null, conversation?.historical ?? null,
    conversation?.jobId ?? null, conversation?.artifactId ?? null, conversation?.qualityReview?.requestId ?? conversation?.qualityReviewOmitted?.requestId ?? null,
    reading?.mode ?? null, reading?.answeredFrom ?? null, reading?.modelInvoked ?? null, reading?.provenance?.path ?? null,
    (reading?.sources ?? []).map(row => `${row.kind}:${row.id}:${row.version ?? ""}`)]);
}

export interface DirectorConversationDependencies {
  readonly health: () => Promise<boolean>;
  readonly contextTokens: () => Promise<number>;
  readonly countTokens: (messages: readonly ChatMsg[]) => Promise<number>;
  readonly brain: RoomPassDependencies["brain"];
  readonly startPass: (input: { readonly pass: "director"; readonly projectId: string }, deps: RoomPassDependencies) => RoomPass;
  readonly listCharacters: () => Promise<readonly Character[]>;
  readonly staleSketchPanelIds: (project: Project) => Promise<readonly string[]>;
  readonly planningTable?: typeof readPlanningStageTable;
  readonly planningBuild?: typeof previewStoryboardBuild;
  /** The Canvas places a first conversation may mention by name; defaults to the location store. */
  readonly listLocations?: () => Promise<readonly Location[]>;
  /** The Film card's own step for a records answer (FR1); defaults to `readDirectorFilmStep`. */
  readonly filmStep?: (project: Project, snapshot: DirectorConversationSnapshot | undefined) => Promise<DirectorFilmStepReading | null>;
  /** The answer deadline's clock (PT2); defaults to the global timers. */
  readonly deadlineTimers?: DirectorAnswerDeadlineTimers;
  /** The model for a turn in its lane (wave 2 U6); defaults to `selectDirectorModel`, null while the routing is off. */
  readonly selectModel?: (lane: DirectorModelRoutingLane) => Promise<DirectorModelSelection | null>;
  /** The machine reading the turn's awareness contract takes once, in process (awareness v1); defaults to `readDirectorAwarenessMachine`. */
  readonly machine?: (projectId: string) => DirectorAwarenessMachine | null;
  /** Where the turn's contract is recorded, once under its sha; defaults to `recordDirectorAwareness`. */
  readonly recordAwareness?: (awareness: DirectorAwareness) => void;
  /**
   * One Shot's take stack for a records answer that asks the `takes` aspect (round 2): read on demand, only for the Shots
   * the question names (bounded otherwise); defaults to `readShotTakeRuns`, the owner GET …/shots/:shotId/takes serves.
   */
  readonly shotTakes?: (projectId: string, shotId: string) => { readonly runs: readonly TakeStackRun[] };
}

/**
 * WHAT A TURN READ, FOR ITS AWARENESS CONTRACT (awareness v1, 2026-11-25). The machine is read once, when the turn
 * starts; the Film card's step, the program and the model routing's basis are noted as the turn reads them, never read
 * again for this. The contract is built once, from those and the turn's own snapshot, and recorded once under its sha
 * (`recordDirectorAwareness`); the turn's reading and its Room Pass carry only its binding. It changes nothing the turn
 * does: no model reads it, and a contract that cannot be built or recorded is left off, never a failed turn.
 */
interface DirectorTurnReads { filmStep?: FilmNextStepView | null; program?: DirectorProgram | null; plannerBasis?: DirectorModelBasis | null;
  /** The records path asked an aspect the records cannot answer, so the model answers (records answers from awareness). */
  recordsDeclined?: DirectorRecordsDeclined | null }
interface DirectorTurnAwareness {
  readonly reads: DirectorTurnReads;
  /** The contract, built once from the turn's reads and recorded under its sha. */
  readonly awareness: () => DirectorAwareness | null;
  /** The contract from what the turn has read so far, neither kept nor recorded: what a records answer reads its aspects from. */
  readonly peek: () => DirectorAwareness | null;
}
function directorTurnAwareness(input: DirectorConversationInput, deps: DirectorConversationDependencies, machine?: DirectorAwarenessMachine | null): DirectorTurnAwareness {
  let read: DirectorAwarenessMachine | null = null;
  if (machine !== undefined) read = machine;
  else try { read = (deps.machine ?? readDirectorAwarenessMachine)(input.project.id); } catch { read = null; }
  const reads: DirectorTurnReads = {};
  let built: DirectorAwareness | null | undefined;
  const build = () => buildDirectorAwareness({ project: input.project, snapshot: input.production, message: input.text,
    history: input.history ?? input.turns.map((turn, at) => ({ id: `turn-${at}`, role: turn.role, text: turn.text })),
    filmStep: reads.filmStep ?? null, program: reads.program ?? null, machine: read, plannerBasis: reads.plannerBasis ?? null,
    hardwareProfileId: currentRuntimePolicy().id });
  return { reads, peek: () => {
    try { return build(); } catch (error) { console.error("director awareness: the contract could not be built", error); return null; }
  }, awareness: () => {
    if (built !== undefined) return built;
    try {
      built = build();
      /* Recorded as it is built, so a binding never names a contract that was not stored. */
      (deps.recordAwareness ?? recordDirectorAwareness)(built);
    } catch (error) {
      console.error("director awareness: the contract could not be built or recorded", error);
      built = null;
    }
    return built;
  } };
}
/**
 * A RECORDS QUESTION THE RECORDS DECLINED (records answers from awareness): it asked an aspect the records cannot answer,
 * so the model path answered it exactly as it answers any question, and its provenance says why.
 */
interface DirectorRecordsDeclined { readonly topics: readonly string[]; readonly aspects: readonly DirectorRecordsAspect[]; readonly reason: string }
function withRecordsDeclined(answer: DirectorConversationAnswer, declined: DirectorRecordsDeclined | null | undefined): DirectorConversationAnswer {
  const provenance = answer.reading?.provenance;
  if (!declined || !provenance) return answer;
  return { ...answer, reading: { ...answer.reading!, provenance: { ...provenance,
    why: `a records question (${declined.topics.join(", ")}) asking ${declined.aspects.join(", ")}, which the records cannot answer (${declined.reason}), so it was not answered from them; ${provenance.why}`,
    aspects: { asked: [...declined.aspects], answered: [], declined: declined.reason } } } };
}
/** The contract's binding on the answer's reading, and the contract in memory; an answer with no reading, or no contract, is returned as it was. */
function withAwareness(answer: DirectorConversationAnswer, awareness: DirectorAwareness | null): DirectorConversationAnswer {
  return awareness && answer.reading ? { ...answer, awareness, reading: { ...answer.reading, awareness: directorAwarenessBinding(awareness) } } : answer;
}
/** What a Room Pass records of the contract: its binding, the same as the turn's reading carries. */
function awarenessBinding(awareness: DirectorAwareness | null): Record<string, unknown> {
  return awareness ? { awareness: directorAwarenessBinding(awareness) } : {};
}

const DEPENDENCIES: DirectorConversationDependencies = {
  health: () => brainHealth(),
  contextTokens: brainContextTokens,
  countTokens: (messages) => brainPromptTokens(messages),
  brain: brainChat,
  startPass: startRoomPass,
  listCharacters,
  staleSketchPanelIds: (project) => storyboardStaleSketchPanelIds(project, project.storyboardBoard ?? null),
  planningTable: readPlanningStageTable,
  planningBuild: previewStoryboardBuild,
};

/* Each operation's own output limit (`answer-budgets.ts`); the temperature is shared. */
const CALL: BrainChatOptions = { temperature: 0.6 };

/** The deadline's part of a brain call: its abort signal, and the client's own timeout as a backstop that never fires first. */
function deadlineCall(deadline: DirectorAnswerDeadline): Pick<BrainChatOptions, "signal" | "timeoutMs"> {
  return { signal: deadline.signal, timeoutMs: deadline.bounds.clientTimeoutMs };
}
/** What the deadline saw and its bounds, as the reading and the Room Pass record them. */
function deadlineReading(deadline: DirectorAnswerDeadline): DirectorAnswerDeadlineReading {
  const { clientTimeoutMs: _client, ...bounds } = deadline.bounds;
  return { ...deadline.observed(), bounds };
}
/** The turn's model (wave 2 U6), its reading timed only when the routing chose one. */
async function directorTurnModel(deps: DirectorConversationDependencies, timings: Record<string, number | null>, lane: DirectorModelRoutingLane): Promise<DirectorModelSelection | null> {
  const at = performance.now(), selection = await (deps.selectModel ?? selectDirectorModel)(lane);
  if (selection) timings.modelSelectMs = performance.now() - at;
  return selection;
}
/**
 * The turn's calls on its model, inside its one deadline: when the 35B gives way or goes away, the deadline gives the 4B
 * a fresh first word within what remains of the turn (`retry`), and what the call heard starts again.
 */
function directorTurnCalls(selection: DirectorModelSelection | null, pass: RoomPass, deadline: DirectorAnswerDeadline,
  heard: { model: string | null; pieces: number | null; reasoning: number | null; truncated: boolean | null }, timings: Record<string, number | null>) {
  return directorRoutedCalls({ selection, call: pass.chat, beforeFallback: () => {
    if (!deadline.retry()) return false;
    heard.model = null; heard.pieces = null; heard.reasoning = null; heard.truncated = null; timings.firstTokenMs = null;
    return {};
  } });
}

export async function readProgram(project: Project, deps: DirectorConversationDependencies): Promise<DirectorProgram | null> {
  try {
    const [characters, stale] = await Promise.all([deps.listCharacters(), deps.staleSketchPanelIds(project)]);
    let planningStages: readonly PlanningStageRow[] | null = null;
    let planningBuild: DirectorPlanningView["planningBuild"] = null;
    let planningError: string | null = null;
    if (filmPlanningApplies(project)) {
      try {
        const [table,build] = await Promise.all([
          (deps.planningTable ?? readPlanningStageTable)(project.id),
          (deps.planningBuild ?? previewStoryboardBuild)(project.id),
        ]);
        planningStages = table.body.stages as PlanningStageRow[];
        if (build.outcome === "ready") planningBuild = {approved:build.approved,builtPanelIds:build.builtPanelIds,plan:build.plan};
      } catch (error) { planningError = error instanceof Error ? error.message : "The Film planning state could not be read."; }
    }
    return directorProgramFromReads(project, characters, { staleSketchPanelIds: stale, planningStages, planningBuild, planningError });
  } catch {
    return null;
  }
}

function scriptedGuidance(lead: string, program: DirectorProgram | null, fieldSummary: string, productionSummary?: string): string {
  const current = program?.current ?? null;
  const step = current
    ? productionSummary
      ? `Next step: ${current.label}. You can review the current proposal and answer its question or request a correction in this conversation.`
      : [`Next step: ${current.label}.`, ...current.say, current.ask].join(" ")
    : program
      ? `${program.done === program.total ? "Every step is done." : "The film's production steps are done; its planning steps never ran."} Watch the cut, or go back to any Shot.`
      : "The step list could not be read.";
  return `${scriptedLead(lead)}\n\n${step}\n\n${fieldSummary}`;
}
/**
 * What a story turn (disposition `story`) says when its model reply is unavailable: why, never a word of the records nor a
 * promise of scripted guidance. A withheld story reply keeps the guard's own reason (`directorWithheldLead`, `story`).
 */
export const DIRECTOR_STORY_UNAVAILABLE = "The Director could not answer this just now. Ask again in a moment.";
/** The opening of a scripted reply: the sentence that says why there is no model answer. */
const scriptedLead = (lead: string) => `${DIRECTOR_ADVISOR_ONLY_MESSAGE} No action was applied. ${lead}`;

function packResult(pack: DirectorContextPack, context: number, input: DirectorConversationInput, program: DirectorProgram | null): Record<string, unknown> {
  return {
    contextTokens: context,
    budgetTokens: pack.budgetTokens,
    promptTokens: pack.promptTokens,
    focusShotId: input.focusShot?.id ?? null,
    programStep: program?.current?.id ?? null,
    sections: pack.sections,
    stateSourceSha:input.production?.state.retrieval?.sourceSha ?? null,
  };
}

function packEvidence(pack: DirectorContextPack): string[] {
  return [
    `context pack: ${pack.promptTokens} of ${pack.budgetTokens} prompt tokens`,
    ...pack.sections.filter((section) => section.note).map((section) => `pack ${section.note}`),
  ];
}

/**
 * THE TURN'S RECORDS REQUEST, FROM ITS QUESTION ROUTE (unit A, 2026-11-25). The answer and its settling read the same one.
 *
 * Deploy 204's request is the records router's (`directorFactRequest`), or null for a question about what the app can do
 * (FR4: K1, K2, K5 were answered as record dumps for a noun in them; those are left to the catalogue's fixed replies and
 * the model). The route (`question-route.ts`) then chooses, and only among read-only answers:
 *   - records: a records answer that answers the routed aspects first, even when the router read no topic in the words
 *     ("whats left") or took it for a capability question ("can I start the clips yet"); the router's own request, when it
 *     read one, is kept whole, so the status after the aspects is the one deploy 204 gave;
 *   - model: no records answer, for a request to change something and for creative work, which are never a status;
 *   - current: deploy 204's request and the aspects its words choose, exactly (an abstention is always this).
 * The Start-page idea is never routed: it is the first conversation's.
 */
export interface DirectorTurnRecords {
  readonly request: DirectorFactRequest | null;
  /** The routed aspects, or null when the words choose them as before. */
  readonly aspects: readonly DirectorRecordsAspect[] | null;
  readonly route: DirectorRouteProvenance | null;
  /** The route's disposition (`directorRouteDisposition`), which every records-entry path of the turn obeys; null when unrouted. */
  readonly disposition: DirectorRouteDisposition | null;
}
/**
 * `recorded`: the disposition the turn already recorded on its provenance (the settling reread). The reread obeys it, never a
 * disposition read again from the changed project: a turn the route gave the Director never becomes a records answer.
 */
export function directorTurnRecords(input: Pick<DirectorConversationInput, "opening" | "text" | "focusShot" | "project" | "route" | "recordTimings" | "production">,
  recorded?: DirectorRouteDisposition | null): DirectorTurnRecords {
  if (input.opening) return { request: null, aspects: null, route: null, disposition: null };
  const current = directorCapabilityQuestion(input.text) ? null : directorFactRequest(input.text, input.focusShot);
  /* A turn that carries a command object is never routed: deploy 204's request, exactly. */
  if (input.route === null) return { request: current, aspects: null, route: null, disposition: null };
  const film = filmPlanningApplies(input.project), started = performance.now();
  const route = input.route ?? directorQuestionRoute(input.text, { film, projectName: input.project.name, records: directorRouteRecords(input.project) });
  const ms = input.route ? input.recordTimings?.routeMs ?? null : performance.now() - started;
  const empty: DirectorFactRequest = { topics: [], letter: null, latest: false, historical: false };
  const wordsAspects = directorRecordsAspects(input.text, current ?? empty, { projectName: input.project.name, placeNames: directorRecordsPlaceNames(input.production?.state),
    shotLabels: input.project.shots.map(shot => shot.label ?? "") });
  let answer = directorRouteAnswer(route, { film, unlabelled: wordsAspects });
  /*
   * AN EMPTY FILM'S FIRST CONVERSATION IS NEVER DISPLACED by a records answer for a question that names no record of the
   * production (review of 56f72d19: twelve story questions lost it). Deploy 204's own records request still answers.
   */
  if (answer.kind === "records" && !current && !route.anchored && !input.focusShot && directorFirstConversationApplies(input.project, input.production?.state)) {
    answer = { kind: "current", why: "an empty Film's first conversation answers a question that names no record of the production" };
  }
  /* The recorded disposition holds over a route read again from changed records (settling). */
  if (recorded && recorded !== directorRouteDisposition(answer)) answer = recordedAnswer(recorded, answer);
  const provenance = directorRouteProvenance(route, answer, ms), disposition = directorRouteDisposition(answer);
  /*
   * A RECORD'S HISTORY ASKED WITH NO RECORDS TOPIC (round 2, B4 class 3): "what was the last thing the Planner did", "did I
   * ever knock back any of the bridge versions". Deploy 206's own reading of the words chose a records aspect a Film's
   * records answer reads (a step's versions, its passes, a Shot's takes, the quality review, the latest work), but its
   * records router read no topic, so the model, which holds none of that history, answered: 0 of 30 right. Its own words'
   * aspects now answer it from the records. The route's disposition is unchanged (deploy 206's path), and a question the
   * route gave the Director (`story`) never reaches here.
   */
  if (answer.kind === "current" && !current && film && DIRECTOR_HISTORY_ASKED_FORM.test(input.text) && directorHistoryFactAsked(input.text) && (!directorCreativeRequest(input.text) || wordsAspects.includes("change")) && !DIRECTOR_JUDGMENT_ASKED.test(input.text)
    && wordsAspects.some(aspect => aspect === "versions" || (DIRECTOR_RECORDS_HISTORY_ASPECTS as readonly string[]).includes(aspect))
    && !directorFirstConversationApplies(input.project, input.production?.state)) {
    return { request: { ...empty }, aspects: null, route: provenance, disposition };
  }
  /* ADVICE OR A JUDGMENT NAMING A RECORD (recheck of ac9b9706): "Did the planner do a good job on the notes?" read the topic
     "jobs" and got the status rundown. A message asking the Director's opinion or an evaluation (`directorJudgmentAsked`) is
     the Director's reasoning, not a records answer; advice by a modal too, unless it asks the steps ("should I start the stills" is the steps answer). */
  if (answer.kind === "current" && current && film && !wordsAspects.includes("steps") && (directorJudgmentAsked(input.text) || directorAdviceAsked(input.text) || directorQuestionShape(input.text) === "judgment" && !wordsAspects.length)) return { request: null, aspects: null, route: provenance, disposition };
  if (answer.kind === "current") return { request: current, aspects: null, route: provenance, disposition };
  if (answer.kind === "model") return { request: null, aspects: null, route: provenance, disposition };
  /* A routed records answer to an evaluation or the Director's opinion ("is the latest still the strongest take?") would be a
     status in a judgment's place: the Director's reasoning answers it. */
  if (film && directorJudgmentAsked(input.text) && !answer.aspects.includes("steps")) return { request: null, aspects: null, route: provenance, disposition };
  /* Deploy 204's request is kept whole when it read one, so the status after the aspects is the one it always gave. */
  return { request: current ?? { ...empty, topics: [...answer.topics] }, aspects: answer.aspects, route: provenance, disposition };
}
/** Asked, not stated: a question, or a request to be told ("show me", "remind me", "pick up from where we stopped"). "The style lock versions should all be warmer" is neither. */
const DIRECTOR_HISTORY_ASKED_FORM = /[?]|^\s*(?:(?:so|and|but|ok(?:ay)?),?\s+)?(?:what|which|who|whose|where|when|how|why|is|are|was|were|has|have|had|did|does|do|tell|show|read|list|explain|summari[sz]e|remind|pick|walk|give|go\s+over)\b/i;
/** A judgment asked of the Director ("how does version 2 read to you"): the model's, whatever records it names. */
const DIRECTOR_JUDGMENT_ASKED = /\b(?:reads?\s+to\s+you|how\s+(?:does|do|did|would)\b[^?.!]{0,40}\b(?:read|look|feel|sound|work|play|land)s?\b|what\s+do\s+you\s+(?:think|make\s+of)|your\s+(?:take|opinion|view|read)\b|do\s+you\s+like|(?:is|are)\s+(?:it|they|this|that)\s+(?:good|any\s+good|working|better|worse)|which\s+(?:is|was)\s+better)\b/i;
/** The answer a recorded disposition allows: `story` the model, `abstain` deploy 206's own reading, `records` only as routed. */
function recordedAnswer(recorded: DirectorRouteDisposition, answer: DirectorRouteAnswer): DirectorRouteAnswer {
  if (recorded === "story") return { kind: "model", why: "the turn's recorded disposition is the Director's: never a records answer" };
  return { kind: "current", why: `the turn's recorded disposition (${recorded}) holds: deploy 206's own reading` };
}
/** The route on the answer's provenance, whatever path answered; an answer with no provenance is returned as it was. */
function withRoute(answer: DirectorConversationAnswer, route: DirectorRouteProvenance | null): DirectorConversationAnswer {
  const provenance = answer.reading?.provenance;
  return route && provenance && !provenance.route ? { ...answer, reading: { ...answer.reading!, provenance: { ...provenance, route } } } : answer;
}

/**
 * A records answer: the facts the owners hold, rendered without a model, health or tokenizer call. When the question asks
 * an aspect of the film (`directorRecordsAnswer`), that aspect is answered first, from the turn's awareness contract, and
 * the status the records answer always gave follows it; when the records cannot answer the aspect asked, the answer is
 * declined (`{ declined }`) and the turn goes to the model path. A question that asks none is answered as it always was.
 */
async function answerFromRecords(input: DirectorConversationInput, records: DirectorTurnRecords & { readonly request: DirectorFactRequest },
  deps: DirectorConversationDependencies, context: { readonly facts: ReturnType<typeof readDirectorFacts>; readonly timings: Record<string, number | null>;
    readonly authority: string; readonly started: number; readonly reads?: DirectorTurnReads; readonly turn?: DirectorTurnAwareness }): Promise<DirectorConversationAnswer | { readonly declined: DirectorRecordsDeclined }> {
  const { facts, timings, authority, started } = context;
  const factual = records.request;
  const sources = directorFactSources(facts);
  const stateEvidence = facts.retrieval ? { stateSourceSha: facts.retrieval.sourceSha } : {};
  let phase = performance.now();
  let library: readonly Character[] | null = null;
  const film = filmPlanningApplies(input.project);
  if (factual.topics.includes("identities") || factual.topics.includes("cast") && !film) {
    phase=performance.now();library=await deps.listCharacters().catch(()=>null);timings.libraryReadMs=performance.now()-phase;
  }
  /* THE CARD'S OWN STEP, ONCE PER RECORDS TURN (FR3): a Film's "next" and "what has been made" are read the way its card
     reads them, so a records answer can never name another step. The fallbacks below never read it. */
  let filmStep: DirectorFilmStepReading | null = null;
  /* The aspects the question asks (records answers from awareness); a Film's step is read for them as for "next". */
  const aspectsContext = { projectName: input.project.name, placeNames: directorRecordsPlaceNames(input.production?.state), shotLabels: input.project.shots.map(shot => shot.label ?? "") };
  const asking = context.turn ? records.aspects ?? directorRecordsAspects(input.text, factual, aspectsContext) : [];
  if (film && (factual.topics.some(topic => topic === "next" || topic === "rendered") || asking.length)) {
    phase=performance.now();
    filmStep=await (deps.filmStep ?? readDirectorFilmStep)(input.project,input.production).catch(()=>null);
    timings.filmStepReadMs=performance.now()-phase;
    if (context.reads) context.reads.filmStep = filmStep?.step ?? null;
  }
  phase=performance.now();
  /* THE ASKED ASPECT FIRST, from the contract the turn records; then the status this answer has always given. */
  const contract = asking.length ? context.turn!.peek() : null;
  /* A Shot's take stack, read only when the takes aspect asks for it, per Shot, and kept for the answer's evidence. */
  const takesRead: { shotId: string; index: number; runs: readonly TakeStackRun[] }[] = [];
  const shotTakes = deps.shotTakes ?? ((projectId: string, shotId: string) => ({ runs: readShotTakeRuns(projectId, shotId) }));
  const takes = (shotId: string): readonly TakeStackRun[] | null => {
    const shot = input.project.shots.find(row => row.id === shotId);
    if (!shot) return null;
    const started = performance.now();
    try {
      const runs = shotTakes(input.project.id, shotId).runs;
      takesRead.push({ shotId, index: shot.index, runs });
      return runs;
    } catch { return null; } finally { timings.takesReadMs = (timings.takesReadMs ?? 0) + performance.now() - started; }
  };
  const aspect = contract ? directorRecordsAnswer({ text: input.text, request: factual, awareness: contract, facts, filmStep: filmStep?.step ?? null,
    history: input.history ?? [], recorded: asking.includes("correction") ? directorRecordedClaims(input.project, facts) : null, takes,
    ...(records.aspects ? { aspects: records.aspects } : {}) }) : { kind: "none" as const };
  if (aspect.kind === "declined") return { declined: { topics: factual.topics, aspects: aspect.aspects, reason: aspect.reason } };
  /* A DECISION ASKED ABOUT IS NEVER ANSWERED WITH THE GENERIC STATUS RUNDOWN (V1 closeout, B3): once an aspect answered a
     recall (`decisions` asked), the status after it keeps what the question's topics ask (acceptances, the step, the cut)
     and leaves out the Shot-by-Shot rundown (the `production`/`review` topics), which answers no decision. */
  const recalled = aspect.kind === "answered" && aspect.asked.includes("decisions") && aspect.aspects.length > 0;
  const statusRequest = recalled ? { ...factual, topics: factual.topics.filter(topic => topic !== "production" && topic !== "review") } : factual;
  /* A history question with no records topic (round 2) has no status after it: its aspects are the whole answer. */
  const status=(recalled || aspect.kind === "answered") && !statusRequest.topics.length ? "" : renderDirectorFacts(facts,statusRequest,library,{film:filmStep,identities:directorIdentitiesAsked(input.text),...(aspect.kind === "answered" ? { lead: false } : {})});
  /* An aspect whose record was not read says so in its owner's sentence, once: not again when the status already does. */
  const unread = aspect.kind === "answered" ? aspect.unread.map(row => row.paragraph).filter(row => !status.includes(row)) : [];
  const text = aspect.kind === "answered" ? [DIRECTOR_RECORDS_LEAD, ...aspect.paragraphs, ...unread, status].filter(part => part.trim()).join("\n\n") : status;
  /* THE RECORDS EACH ANSWERED ASPECT USED (#290 P2): the contract's items those aspects named, and no other; the
     contract is the one this turn records, so the references are bound to its sha. Pure; nothing is read again. */
  const evidence = aspect.kind === "answered" && contract ? directorAnswerEvidence(contract, directorAwarenessEvidence(contract,
    { snapshot: input.production, messages: input.history, adoption: input.project.directorStoryAdoption, shots: shotsCited(input.project, aspect.evidence),
      takes: takesRead.map(row => ({ shotId: row.shotId, index: row.index, runs: row.runs })), rows: rowsCited(input.history ?? [], aspect.evidence) }), aspect.evidence) : null;
  const answerSources=filmStep?.step ? [...sources,{kind:"film-step",id:input.project.id,label:`This film's step · ${filmStepWords(filmStep.step)} · ${filmStep.step.title}`}] : sources;
  timings.verificationMs=performance.now()-phase;timings.answerMs=performance.now()-started;
  const provenance = directorAnswerProvenance({ path: "records",
    why: aspect.kind === "answered" && aspect.aspects.length ? `a records question (${factual.topics.join(", ")}) asking ${aspect.aspects.join(", ")}, answered first from the turn's awareness contract, then from the project records`
      : aspect.kind === "answered" ? `a records question (${factual.topics.join(", ")}) asking ${aspect.asked.join(", ")}, whose records were not read, so the answer says that and then gives the project records`
      : `a records question (${factual.topics.join(", ")}), answered from the project records`,
    model: null, stateSourceSha: facts.retrieval?.sourceSha ?? null, records: directorProvenanceRecords(answerSources, facts.retrieval, facts.snapshot?.state.artifacts),
    timings, delivered: true, ...(aspect.kind === "answered" ? { aspects: { asked: aspect.asked, answered: aspect.aspects, declined: null, unread: aspect.unread.map(row => row.aspect) } } : {}),
    ...(records.route ? { route: records.route } : {}) });
  return { text, source:"facts", roomPassId:null,
    evidence:[authority,"director reading: authoritative project records; no model, health or tokenizer call",...answerSources.map(row=>`${row.label}: ${row.id}`)],
    reading:{mode:"records",answeredFrom:"records",sources:answerSources,timings,modelInvoked:false,validation:[],status:"completed",...stateEvidence,provenance,
      ...(evidence ? { evidence } : {})} };
}

/** The saved conversation rows a records answer cited by time (round 2, the latest work): only those are projected as evidence. */
function rowsCited(history: readonly DirectorConversationMessage[], uses: readonly DirectorAspectUses[]): { id: string; role: string; ts: string }[] {
  const ids = new Set(uses.flatMap(row => row.uses).flatMap(use => use.kind === DIRECTOR_AWARENESS_ENTITY.conversationRow && use.id ? [use.id] : []));
  return ids.size ? history.filter(row => ids.has(row.id) && row.ts).map(row => ({ id: row.id, role: row.role, ts: row.ts })) : [];
}
/** The project's own Shots a records answer cited by their decision records (#290 P3): only those are projected as evidence. */
function shotsCited(project: DirectorConversationInput["project"], uses: readonly DirectorAspectUses[]): DirectorConversationInput["project"]["shots"] {
  const ids = new Set(uses.flatMap(row => row.uses).flatMap(use => use.kind === DIRECTOR_AWARENESS_ENTITY.shotDecision && use.id ? [use.id.slice(0, use.id.lastIndexOf(":"))] : []));
  return ids.size ? project.shots.filter(shot => ids.has(shot.id)) : [];
}

export async function answerDirectorConversation(
  input: DirectorConversationInput,
  deps: DirectorConversationDependencies = DEPENDENCIES,
): Promise<DirectorConversationAnswer> {
  /* The machine, read once as the turn starts (awareness v1); the contract is recorded on whatever this turn answers. */
  const turn = directorTurnAwareness(input, deps);
  /* The turn's question route, read once (unit A): every path's provenance records it. */
  const records = directorTurnRecords(input);
  const answer = await answerDirectorConversationTurn(input, deps, turn, records);
  return withAwareness(withRoute(withRecordsDeclined(answer, turn.reads.recordsDeclined), records.route), turn.awareness());
}

async function answerDirectorConversationTurn(input: DirectorConversationInput, deps: DirectorConversationDependencies,
  turn: DirectorTurnAwareness, turnRecords: DirectorTurnRecords): Promise<DirectorConversationAnswer> {
  const started = performance.now();
  const motionReading = directorMotionProposalRequested(input.project,input.focusShot,input.text);
  /* The operation this answer is and its own output limit (owner requirement 4): a structured plan is not cut at 600. */
  const operation = directorAnswerOperation(input.text, { motionReading }), answerTokens = DIRECTOR_ANSWER_BUDGETS[operation];
  const timings: Record<string,number|null> = { ...input.recordTimings, factReadMs:0, libraryReadMs:0, programReadMs:0,
    healthReadMs:0, contextBuildMs:0, packTokenizeMs:0, metadataReadMs:0, tokenizeMs:0, budgetWaitMs:0,
    completionHeadersMs:0, firstTokenMs:null, generationMs:0, inferenceMs:0, verificationMs:0, roomWriteMs:0 };
  const authority = `${DIRECTOR_AUTHORITY.mode} authority: ${DIRECTOR_ADVISOR_ONLY_MESSAGE}`;
  const observe = (patch:Partial<DirectorConversationExecution>) => {try {input.onExecution?.(patch);} catch {/* an observer never changes the answer */}};
  observe({phase:"reading-context"});
  let phase = performance.now();
  const facts = readDirectorFacts(input.project,input.production);
  const factual = turnRecords.request;
  timings.factReadMs = performance.now()-phase;
  const sources = directorFactSources(facts);
  const stateEvidence=facts.retrieval ? {stateSourceSha:facts.retrieval.sourceSha} : {};
  /* WHERE THIS ANSWER CAME FROM (owner requirement 5): one record per answer, on its reading. */
  const records = directorProvenanceRecords(sources, facts.retrieval, facts.snapshot?.state.artifacts);
  const provenance = (fields: Omit<DirectorProvenanceInput, "path" | "why" | "records" | "stateSourceSha" | "timings"> & { readonly why?: string }) => directorAnswerProvenance({
    path: "general", why: `a ${operation} answer: no records topic and no fixed reply applied, so the model answers from the context pack`,
    records, stateSourceSha: facts.retrieval?.sourceSha ?? null, timings, ...fields });
  // Renderer drafting belongs only to the canonical source-bound planning job.
  // A direct conversation caller must never spend the 4B as a fallback.
  if (directorMotionDraftRequested(input.text)) return {
    text:"Prepare this motion draft through the Director’s existing specialist planning request. The conversational model was not called and no instruction was saved.",
    source:"failed",roomPassId:null,evidence:[authority,"Explicit motion drafting requires the canonical source-bound specialist planning owner."],
    reading:{mode:"creative",sources,timings,modelInvoked:false,status:"failed",error:"The specialist planning request was not used.",validation:[],...stateEvidence,
      provenance:provenance({why:"an explicit motion draft belongs to the specialist planning request, so no model was asked here",model:null,delivered:false})},
  };
  if (factual) {
    const records = await answerFromRecords(input, { ...turnRecords, request: factual }, deps, { facts, timings, authority, started, reads: turn.reads, turn });
    if (!("declined" in records)) return records;
    /* The records cannot answer the aspect asked: the model path answers it exactly as it does any question, and says why. */
    turn.reads.recordsDeclined = records.declined;
  }
  /*
   * An idea on an empty Film gets a short structured reply in plain words, not the production pack. A records question
   * the records declined is a question, never an idea: it is the general answer's (review of 9f7daa01: the first
   * conversation kept such a question as the film's idea text).
   */
  if (!input.focusShot && !turn.reads.recordsDeclined && directorFirstConversationApplies(input.project, input.production?.state)) {
    return answerDirectorFirstConversation(input, deps, { timings, sources, stateEvidence, authority, observe, started, facts, turn });
  }
  // Share this existing owner read with the program and the grounded chat pack.
  phase=performance.now();
  const characters = deps.listCharacters();
  /*
   * A Film's step as its card says it, read beside the program as a records answer reads it (gap analysis P1a): the pack
   * states the film's step from it, and takes the program it was read with, so the step, the program and the open
   * stages all come from the one stage table in this conversation's reading.
   */
  const [program, filmStep] = await Promise.all([
    readProgram(input.project, { ...deps, listCharacters: () => characters }),
    filmPlanningApplies(input.project) && input.production
      ? (deps.filmStep ? deps.filmStep(input.project, input.production) : readDirectorFilmStep(input.project, input.production, { listCharacters: () => characters })).catch(() => null)
      : Promise.resolve(null),
  ]);
  const packProgram = filmStep?.program ?? program;
  turn.reads.filmStep = filmStep?.step ?? null; turn.reads.program = packProgram;
  const libraryCharacters = await characters.catch(() => null);
  timings.programReadMs=performance.now()-phase;
  const mediaRead = !!facts.retrieval?.shots.some(shot=>shot.still || shot.clip);
  /* A turn the route gave the Director (disposition `story`) is never answered from the records, by a fallback either: when
     its model reply is offline, fails or is withheld, the artist sees why, and no status in its place. */
  const storyTurn = turnRecords.disposition === "story";
  const failureLead = (legacyLead:string) => scriptedLead(storyTurn ? DIRECTOR_STORY_UNAVAILABLE : mediaRead ? "A model reply is unavailable; the current project records were read." : legacyLead);
  const failureGuidance = (legacyLead:string) => storyTurn ? failureLead(legacyLead) : mediaRead
    ? `${failureLead(legacyLead)}\n\n${renderDirectorFacts(facts,{topics:["project","next"],letter:null,latest:false,historical:false})}`
    : scriptedGuidance(legacyLead,program,input.fieldSummary,input.productionSummary);
  phase=performance.now();
  const online = await deps.health().catch(() => false);
  timings.healthReadMs=performance.now()-phase;
  if (!online) {
    const offline = "The Director cannot read the project right now, so this is the scripted guidance.";
    return {
      text: failureGuidance(offline),
      lead: failureLead(offline),
      source: "offline",
      roomPassId: null,
      evidence: [authority, "director reading: offline; scripted guidance, no call made"],
      reading:{mode:"creative",sources,timings,modelInvoked:false,status:"failed",error:"The conversational model is offline.",validation:[],...stateEvidence,
        provenance:provenance({model:null,delivered:false})},
    };
  }

  /* What a reply's state claims are checked against: this answer's, and every earlier reply in the model's window (P2). */
  const recorded: DirectorRecordedClaims = { ...directorRecordedClaims(input.project, facts, filmStep?.step ?? null),
    /* The conversation's own delivery records (r9): a sentence about an earlier withheld or failed reply is read against them. */
    ...(input.history ? { deliveries: { read: true, undelivered: directorRecordedDeliveries(input.history) } } : {}) };
  let pack: DirectorContextPack;
  let context: number;
  try {
    phase=performance.now();
    context = await deps.contextTokens();
    pack = await buildDirectorContextPack(
      {
        project: input.project,
        focusShot: input.focusShot,
        program: packProgram,
        filmStep: filmStep?.step ?? null,
        turns: input.history ? directorModelWindowMessages(input.history, { withoutStaleClaims: reply => directorReplyWithoutClaims(reply, directorStaleClaims(reply, recorded)) }).map(directorTurn) : input.turns,
        message: input.text,
        ...(input.focusAnchor ? { focusAnchor: input.focusAnchor } : {}),
        /* The Director must speak about THIS machine. Before 2026-09-17 it
         * recited every motion method regardless of rig, so a 5090 artist was
         * told to use Cinemagraph, whose weights live only on the Spark. */
        hardwareProfileId: currentRuntimePolicy().id,
        productionSummary: input.productionSummary,
        production: input.production,
        libraryCharacters,
        motionReading,
      },
      { countTokens: async messages => {const at=performance.now();try{return await deps.countTokens(messages);}finally{timings.packTokenizeMs=(timings.packTokenizeMs ?? 0)+performance.now()-at;}}, budgetTokens: directorPackBudgetTokens(context, answerTokens, BRAIN_RESERVE_MARGIN_TOKENS, { role: "chat", hardwareProfileId: currentRuntimePolicy().id }) },
    );
    timings.contextBuildMs=performance.now()-phase;
    if (motionReading && pack.sections.find(section => section.id === "focus")?.status !== "whole") {
      throw new DirectorReadingError("The complete focused Shot and following-shot continuity did not fit this reading. No motion advice was generated.");
    }
  } catch (error) {
    const unread = "The Director could not finish reading the project, so this is the scripted guidance.";
    return {
      text: failureGuidance(unread),
      lead: failureLead(unread),
      source: "failed",
      roomPassId: null,
      evidence: [authority, `director reading: the pack could not be built (${refusalText(error, "an internal error, logged on the server", "director reading: the pack could not be built").slice(0, 200)}); scripted guidance`],
      reading:{mode:"creative",sources,timings,modelInvoked:false,status:"failed",error:`The project context could not be prepared: ${refusalText(error, "an internal error stopped it; the detail is in the server log.", "director reading: pack build")}`,validation:[],...stateEvidence,
        provenance:provenance({model:null,delivered:false})},
    };
  }

  /* WHICH MODEL (wave 2 U6), chosen after the pack, which is the same for either; null runs the turn exactly as before. */
  const selection = await directorTurnModel(deps, timings, "general");
  turn.reads.plannerBasis = selection?.basis ?? null;
  const pass = deps.startPass({ pass: "director", projectId: input.project.id }, { brain: deps.brain });
  observe({phase:"reading-context",roomPassId:pass.id});
  /* What the model was given, as its owners say: the pack's messages, its instruction lines and the artist's own words. */
  const plainVocabulary = directorPackVocabulary({ messages: pack.messages, instructions: pack.instructions, artistText: input.text });
  /* A reply being written is not cut off at 180 s (PT2): the deadline's three bounds, recorded as the reading's and the Room's. */
  const deadline = directorAnswerDeadline({ promptTokens: pack.promptTokens, ...(deps.deadlineTimers ? { timers: deps.deadlineTimers } : {}) });
  const result: Record<string,unknown> = { ...packResult(pack, context, input, packProgram), operation, answerTokens, timings, ...awarenessBinding(turn.awareness()) };
  const finish = (outcome: RoomPassFinish) => {const at=performance.now();result.answerDeadline=deadlineReading(deadline);pass.finish(outcome);timings.roomWriteMs=performance.now()-at;};
  /* What the call reported about itself: the endpoint's model, the pieces streamed, its reasoning tokens and whether it was cut. */
  const heard: { model: string | null; pieces: number | null; reasoning: number | null; truncated: boolean | null } = { model: null, pieces: null, reasoning: null, truncated: null };
  const routed = directorTurnCalls(selection, pass, deadline, heard, timings);
  /* The measured facts the pack cited in words keep their register ids here, in the answer's sources (plain names). */
  const packSources = [...sources, ...pack.measured.filter(fact => !sources.some(row => row.kind === "rnd-finding" && row.id === fact.finding))
    .map(fact => ({ kind: "rnd-finding", id: fact.finding, label: `R&D finding · ${fact.reference}` }))];
  const packRecords = directorProvenanceRecords(packSources, facts.retrieval, facts.snapshot?.state.artifacts);
  const modelProvenance = (delivered: boolean, withheldBy: readonly string[] = [], renamed: DirectorProvenanceInput["renamed"] = []) => directorAnswerProvenance({
    path: "general", why: `a ${operation} answer: no records topic and no fixed reply applied, so the model answers from the context pack`,
    records: packRecords, stateSourceSha: facts.retrieval?.sourceSha ?? null, timings,
    model: routed.model(heard.model), operation: { kind: operation, maxTokens: answerTokens },
    sections: pack.sections, tokens: { prompt: pack.promptTokens, answerPieces: heard.pieces, reasoning: heard.reasoning },
    firstWordAfterWaitMs: deadline.observed().firstWordMs, delivered, withheldBy, stoppedBy: deadline.stoppedBy(), truncated: heard.truncated, renamed });
  const reading = (validation: readonly string[], renamed: DirectorProvenanceInput["renamed"] = []): DirectorConversationReading => ({mode:"creative",sources:packSources,timings,modelInvoked:true,validation,status:"completed",...stateEvidence,
    answerDeadline:deadlineReading(deadline),provenance:modelProvenance(validation.length === 0,directorWithheldBy(validation),renamed)});
  const fallback = () => renderDirectorFacts(facts,directorFallbackFactRequest(facts,input.text));
  let answer: string;
  const inferenceStarted=performance.now();
  try {
    const raw = await routed.chat([...pack.messages], {...CALL,maxTokens:answerTokens,...deadlineCall(deadline),
      onTiming: observation => { Object.assign(timings,observation); if (observation.budgetWaitMs !== undefined) deadline.reservationGranted(); },
      onCapacityWait:()=>{ deadline.capacityWait(); observe({phase:"waiting-capacity"}); },
      onResult: brainResult => { heard.model = brainResult.model ?? heard.model; heard.reasoning = brainResult.reasoningTokens; heard.truncated = brainResult.truncated !== null; },
      onProgress: progress => {
        deadline.onPieces(progress.pieces + (progress.thinkingPieces ?? 0));
        heard.pieces = progress.pieces; if (progress.model) heard.model = progress.model;
        if (progress.pieces>0 && timings.firstTokenMs===null) timings.firstTokenMs=performance.now()-inferenceStarted;
        /* Progress only (S1 delivery): no word of the answer is written where a client reads it before its checks and settling
           pass; the finished, checked answer is the turn's message. */
        observe({phase:progress.pieces>0 ? "generating" : "model-processing",answerPieces:progress.pieces,
          answerChars:progress.answerText?.length ?? 0,answerPreview:"",...(progress.model !== undefined ? {model:progress.model} : {})});
      },
    });
    deadline.dispose();
    timings.inferenceMs=performance.now()-inferenceStarted;
    timings.generationMs=timings.firstTokenMs===null ? null : (timings.inferenceMs ?? 0)-timings.firstTokenMs;
    answer = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!answer) throw new DirectorReadingError("The model returned an empty answer.");
  } catch (error) {
    deadline.dispose();
    /* Only a typed refusal's words reach the turn, its record and the evidence (P0 #18): a socket or runtime failure is
     * logged on the server and read as a fixed sentence. A deadline stop says which bound it was, whatever the client
     * made of the abort ("The brain's answer broke off."). */
    const message = deadline.reason() ?? refusalText(error, "The language model did not answer.", "director reading: model call failed");
    timings.inferenceMs=performance.now()-inferenceStarted;
    timings.generationMs=timings.firstTokenMs===null ? null : (timings.inferenceMs ?? 0)-timings.firstTokenMs;
    timings.answerMs=performance.now()-started;
    observe({phase:"failed",error:message});
    finish({ status: "failed", summary: `no answer: ${message.slice(0, 200)}`, result });
    const lead = `Model request failed: ${message} No model answer was accepted. You can retry this exact message without repeating a production action.`;
    return {
      text: `${lead}\n\n${failureGuidance("The Director could not finish reading the project, so this is the scripted guidance.")}`,
      lead,
      source: "failed",
      roomPassId: pass.id,
      evidence: [authority, `director reading: failed (${message.slice(0, 200)}); scripted guidance`, ...packEvidence(pack), `room pass ${pass.id}`],
      reading:{...reading([]),status:"failed",error:message,provenance:modelProvenance(false)},
    };
  }

  /* The header chat's guard, applied here too: an invented setting withholds the whole reply. */
  phase=performance.now();
  const grant=facts.grants.find(row=>row.artifactId===facts.look?.id);
  /* The pack's own project counts are recorded values, so quoting one with its true value is not an invented setting. */
  const counts = Object.fromEntries(Object.entries(directorProjectCounts(input.project)).map(([key,value]) => [key,[value]]));
  const supplied = { ...counts, ...(facts.look ? {artistAccepted:[recorded.artistAccepted],chosen:[facts.chosen]} : {}),
    ...(grant ? {maxNewRuns:[grant.maxNewRuns],usedRuns:[grant.usedRuns],remainingNewRuns:[grant.remainingNewRuns ?? Math.max(0,(grant.effectiveMaxNewRuns ?? grant.maxNewRuns)-grant.usedRuns)],
      ...(grant.completedImages===undefined ? {} : {completedImages:[grant.completedImages]}),...(grant.reusedImages===undefined ? {} : {reusedImages:[grant.reusedImages]})} : {}) };
  const scopedBudgets=facts.retrieval?.budgets ?? [];
  const budgetSupplied=scopedBudgets.length ? {...supplied,maxNewRuns:scopedBudgets.map(row=>row.maxNewRuns),usedRuns:scopedBudgets.map(row=>row.usedRuns),
    remainingNewRuns:scopedBudgets.map(row=>row.remainingNewRuns)} : supplied;
  /*
   * A COUNT is checked only as "name: number", in the pack's words ("video clips made: 5") or under its record key,
   * against its recorded value (review of d1104688): as an ordinary setting key, "shots" read "Shots: the jetty could
   * hold…" as an invented setting. A wrong count is withheld as a wrong count, never as a setting that does not exist.
   */
  /*
   * OPERATIONAL STATEMENTS ARE THE SERVER'S (V1 closeout, claims; `directorCheckedModelText`): a sentence saying the Director
   * did something, a session, a promoted suggestion, work under way, or a standing or decision the records do not hold is
   * left out, and the server's statement of what went and what the records hold leads the reply. Every check below reads
   * the words that are left; a reply with none of its own left is withheld like any other.
   */
  /* The artist's recorded earlier messages, without this turn's own: what an attributed past exchange or session is checked against (round 5, I16). */
  const priorArtist = (input.history ?? []).filter(row => row.role === "user").map(row => row.text);
  const lastSame = priorArtist.lastIndexOf(input.text);
  const artistTurns = lastSame >= 0 ? priorArtist.filter((_, at) => at !== lastSame) : priorArtist;
  const checked = directorCheckedModelText(answer, recorded, { ...(input.operationalTurn ? { operationalTurn: true } : {}), artistTurns });
  /* The existing checks still read the words as written: what they find in a removed sentence is recorded with it. */
  const flagged = directorFlaggedInRemoved(answer, checked, recorded, { creativeRequest: directorCreativeRequest(input.text) || motionReading });
  /* The invented-setting and count checks read the words as written: a setting the model made up withholds the reply even
     when the clause that held it was trimmed (round 2: clause trimming must not hide one). */
  const written = answer;
  if (checked.removed.length && checked.substantive) answer = checked.text;
  const unsupportedOnly = checked.removed.length > 0 && !checked.substantive;
  const wrongCounts = directorCountMismatches(written, directorProjectCounts(input.project));
  const invented = detectInventions(written,budgetSupplied).filter(hit => !directorCountHit(hit));
  /* The action check on an operational turn's words was decided sentence by sentence above (`directorResidualClaimOptions`). */
  const contradictory = validateDirectorFactClaims(answer,recorded,directorResidualClaimOptions({creativeRequest:directorCreativeRequest(input.text) || motionReading,
    ...(input.operationalTurn ? {operationalTurn:true} : {})}));
  /* A measured fact is cited only from what the pack carried (cap-craft-facts): an invented section or finding is withheld.
     What the pack carried is every message the model read, the saved turns included: a camera reply earlier in the
     conversation cites its sections, and a follow-up that repeats one was withheld when only the system text counted. */
  const citations = directorCraftCitationIssues(answer, pack.messages.map(message => message.content).join("\n\n"));
  /*
   * PLAIN NAMES (owner requirement, 2026-11-24): an answer never shows the artist the pack's own structure. A heading, a
   * data key or a step id the model repeated is replaced by its artist words, recorded on the provenance; a record id, a
   * hash or a run copied from the instructions has none, so the answer is withheld below, saying why. The checks above
   * read the model's own words, unchanged.
   */
  const plain = directorPlainAnswer(answer, plainVocabulary);
  const leakKinds = [...new Set(plain.withheld.map(row => row.class))];
  const issues=[...invented.map(value=>`Unsupported or contradictory setting/value: ${value}`),...wrongCounts.map(directorCountValidation),...contradictory.map(issue=>`${issue.kind}: ${issue.reason}`),
    ...citations.map(reason=>`craft-citation: ${reason}`),...leakKinds.map(kind => `${DIRECTOR_PLAIN_WITHHELD[kind].kind}: ${DIRECTOR_PLAIN_WITHHELD[kind].reason}`),
    ...unsupportedOnly ? [DIRECTOR_OPERATIONAL_STATEMENT_VALIDATION] : []];
  /* The private diagnostic sink (off unless its environment names a directory; `turn-trace-server.ts`): never read back. */
  directorDiagnosticNote({ stage: "general-model", raw: written, removed: checked.removed.map(row => ({ kind: row.kind, sentence: row.sentence })), checkNote: checked.note, issues });
  timings.verificationMs=performance.now()-phase;timings.answerMs=performance.now()-started;
  if (issues.length > 0) {
    const list = [...invented, ...wrongCounts.map(row => `${row.label}: ${row.said} (record ${row.recorded})`)].join(", ");
    finish({
      status: "thin",
      summary: `answer withheld: ${issues.length} unsupported or contradictory claims`,
      result,
      dropped: issues.map(reason=>({what:"the answer",reason})),
    });
    const lead = directorWithheldLead({ invented, counts: wrongCounts, leaks: leakKinds, claims: contradictory.length + citations.length > 0 || unsupportedOnly, story: storyTurn,
      completion: contradictory.some(issue=>issue.kind==="completion-claim") ? filmCompletionOwnerWords(input.project) : null,
      /* A capability the Studio has, denied: where the Studio does it, in the catalogue's words (capability-denial). */
      capability: contradictory.find(issue=>issue.kind==="capability-denial")?.reason ?? null });
    /* What a withheld state claim was about, read from its owner instead: the current checks, the cut and its completion. */
    const ownerTopics = [...contradictory.some(issue=>issue.kind==="stale-finding") ? ["findings" as const] : [],
      ...contradictory.some(issue=>issue.kind==="completion-claim" || issue.kind==="duration-claim") ? ["cut" as const, "length" as const] : []];
    return {
      text: storyTurn ? scriptedLead(lead) : facts.retrieval?.shots.some(shot=>shot.still || shot.clip)
        ? `${lead}\n\n${renderDirectorFacts(facts,{topics:["project","production","review","next",...ownerTopics],letter:null,latest:false,historical:false})}`
        : input.production && !input.focusShot && facts.look ? `${lead}\n\n${fallback()}` : scriptedGuidance(lead, program, input.fieldSummary, input.productionSummary),
      lead: storyTurn ? scriptedLead(lead) : facts.retrieval?.shots.some(shot=>shot.still || shot.clip) || input.production && !input.focusShot && facts.look ? lead : scriptedLead(lead),
      source: "withheld",
      roomPassId: pass.id,
      evidence: [authority, `director reading: online but WITHHELD; ${list ? `invented ${list}` : [...new Set(issues.map(issue => issue.split(":")[0]))].join(", ") || "a reply check"}`,
        ...packEvidence(pack), `room pass ${pass.id}`],
      reading:reading(issues),
    };
  }

  /* The model's own words stay in the Room Pass; the artist reads them with the pack's names in plain words. */
  if (plain.renamed.length) result.plainNames = plain.renamed;
  /* Removed sentences are the pass's dropped items (read back by kind and hash), so its raw answer reads as trimmed. */
  finish({ status: "ok", summary: `answered from a ${pack.promptTokens}-token pack`, result, ...directorCheckedDropped(checked) });
  return {
    text: checked.note ? `${checked.note}\n\n${plain.text}` : plain.text,
    ...(checked.note ? { checkedLead: checked.note } : {}),
    source: "director",
    roomPassId: pass.id,
    evidence: [authority, "director reading: answered from the context pack", ...packEvidence(pack), ...directorCheckedEvidence(checked), `room pass ${pass.id}`],
    reading:directorCheckedReading(reading([], plain.renamed.map(({ name, label, count }) => ({ name, label, count }))), checked, flagged),
  };
}

/**
 * WHAT THE EXISTING CHECKS FOUND IN THE SENTENCES REMOVED (claims follow-up): the checks read the model's words as written,
 * and an issue whose clause lies in a removed sentence is recorded beside the removal by its kind (a length the records do
 * not hold, `duration-claim`, still reads as one), so the sentence was caught by both and shown by neither.
 */
export function directorFlaggedInRemoved(written: string, checked: DirectorCheckedModelText, recorded: DirectorRecordedClaims, options: { readonly creativeRequest?: boolean }): DirectorFactClaimIssue[] {
  if (!checked.removed.length) return [];
  const removed = [...new Set(checked.removed.map(row => row.sentence))];
  return validateDirectorFactClaims(written, recorded, options).filter(issue => removed.some(sentence => sentence.includes(issue.claim.trim().slice(0, 60))));
}
/** The validation line of a reply every sentence of which stated an operation, a session or a standing the records do not hold. */
export const DIRECTOR_OPERATIONAL_STATEMENT_VALIDATION = "operational-statement: Every sentence of the reply stated an action, a session, work under way or something about a record that the records could not confirm; the Studio states those from the records.";
/** A checked reply's removed sentences as Room Pass dropped items: each by its kind; a read serves its words as a hash. */
export function directorCheckedDropped(checked: DirectorCheckedModelText): { readonly dropped?: { readonly what: string; readonly reason: string }[] } {
  if (!checked.removed.length) return {};
  const seen = new Set<string>();
  return { dropped: checked.removed.filter(row => !seen.has(row.sentence) && !!seen.add(row.sentence))
    .map(row => ({ what: `answer ${row.sentence}`, reason: `operational-statement (${row.kind}), not what the records hold; removed before delivery.` })) };
}
/** The ledger line of a checked reply: the kinds and counts removed, never the words. */
export function directorCheckedEvidence(checked: DirectorCheckedModelText): string[] {
  const kinds = directorRemovedKinds(checked.removed);
  return kinds.length ? [`director reading: ${kinds.map(row => `${row.count} ${row.kind} sentence${row.count === 1 ? "" : "s"}`).join(", ")} removed before delivery; the server's statement leads the reply`] : [];
}
/** The reading of a checked reply: what was removed, by kind and count. */
export function directorCheckedReading(reading: DirectorConversationReading, checked: DirectorCheckedModelText, flagged: readonly DirectorFactClaimIssue[] = []): DirectorConversationReading {
  const removed = [...directorRemovedKinds(checked.removed), ...[...new Set(flagged.map(issue => issue.kind))].map(kind => ({ kind, count: flagged.filter(issue => issue.kind === kind).length }))];
  return removed.length ? { ...reading, removed } : reading;
}

/**
 * THE CHECKS ONLY AN EARLIER VERSION CARRIED (authoritative-facts audit): for each planning step and key, the gate and block
 * findings of versions before its newest draft or accepted one that the newest does not carry, by code and words.
 */
/** What a reply's state claims are checked against, read from the owners: the general answer and the first reply's answer read one set. */
export function directorRecordedClaims(project: Project, facts: ReturnType<typeof readDirectorFacts>, filmStep?: FilmNextStepView | null): DirectorRecordedClaims {
  const grant=facts.grants.find(row=>row.artifactId===facts.look?.id);
  return {
    artistAccepted:facts.look ? facts.look.status==="accepted" : null,currentChoice:facts.chosen,
    pitchTitles:Object.fromEntries(facts.pitches.map(row=>[row.letter,row.title])),
    validPitchLetters:facts.snapshot?.question?.options.filter(row=>row.blockers.length===0).map(row=>row.value) ?? [],
    currentProofs:Object.fromEntries(Object.entries(facts.counts).map(([letter,row])=>[letter,row.current])),
    historicalProofs:Object.fromEntries(Object.entries(facts.counts).map(([letter,row])=>[letter,row.historical])),
    // This flag is concept-proof review only; current production verdicts are hash-bound in retrieval.
    currentGrantReusedImages:grant?.reusedImages ?? null,findings:facts.findings,storyText:facts.source.text,reviewVerdictsRead:false,retrieval:facts.retrieval,
    /* The owners a reply's state facts are checked against (authoritative-facts audit): checks only an earlier version
       carried, and the film's recorded lengths. */
    historicalFindings:directorHistoricalFindings(facts.snapshot),lengths:directorRecordedLengths(project,facts.retrieval?.cut ?? facts.snapshot?.state.production?.cut),
    /* Whichever owner finishes this piece: the Editor's "Mark film complete…", or the shot-order master's FINAL CUT card. */
    completionOwnerWords:filmCompletionOwnerWords(project),
    /* Director grounding B: zero counts in words, the Shots whose pictures someone recorded looking at, and what this piece's Studio does, by area. */
    countsInWords:true,observedShots:directorObservedShots(facts.retrieval,facts.snapshot?.state.qualityReview),operationAreas:directorAvailableOperationAreas(project),
    /* V1 closeout (claims): each owner's standing, what a model sentence's operational statement is checked against. */
    ledger:directorClaimLedger(project,facts,filmStep),
  };
}

/* "hh:mm" (UTC) of a recorded decision time, or null. */
const clockOf = (iso: string | null | undefined) => iso && /T(\d{2}):(\d{2})/.exec(iso) ? `${/T(\d{2}):(\d{2})/.exec(iso)![1]}:${/T(\d{2}):(\d{2})/.exec(iso)![2]}` : null;
/**
 * THE RECORDS' STANDING, FOR CHECKING A MODEL SENTENCE (V1 closeout, claims; `DirectorClaimLedger` in fact-claims.ts). Read from
 * the turn's facts only: the planning stage table and its artifacts and jobs, the story reading, the accepted look's choice,
 * the cut, and the project's jobs. Each step's words are the card's own (`directorFilmKeyState`). Pure over the facts.
 */
export function directorClaimLedger(project: Project, facts: ReturnType<typeof readDirectorFacts>, filmStep?: FilmNextStepView | null): DirectorClaimLedger {
  const snapshot = facts.snapshot, artifacts = snapshot?.state.artifacts ?? [];
  const stages = (snapshot?.state.planningStages ?? []).filter(row => row.applicable !== false).map(row => {
    const label = planningStageName(row.stage), own = artifacts.filter(artifact => artifact.kind === row.kind);
    const keys = row.keys.filter(key => !key.orphaned);
    const name = label.toLowerCase().replace(/^(?:three\s+)?(?:film\s+)?/, "").trim();
    const names = [...new Set([name, ...(/pitches/.test(name) ? ["look"] : []), ...(name === "shots" ? ["shot list"] : [])].filter(Boolean))];
    const accepted = keys.flatMap(key => { const version = key.acceptedVersion ?? own.find(artifact => artifact.id === key.acceptedId)?.version ?? null; return key.acceptedId && version !== null ? [version] : []; });
    const words = keys.length === 1 ? directorFilmKeyState(facts, keys[0]) : keys.length ? keys.map(key => `${key.label ?? key.key}: ${directorFilmKeyState(facts, key)}`).join("; ") : "nothing recorded yet";
    return { stage: row.stage, label, names, accepted, everAccepted: own.filter(artifact => artifact.status === "accepted" || artifact.status === "superseded").map(artifact => artifact.version),
      drafts: own.filter(artifact => artifact.status === "draft" && !artifact.stale && !accepted.includes(artifact.version)).map(artifact => artifact.version),
      versions: own.map(artifact => artifact.version),
      /* Who wrote each version, as the planning owner records it: the planner (brain, code, vlm), or the artist's own edit. */
      generated: own.filter(artifact => artifact.origin !== "artist-edit" && artifact.origin !== "import").map(artifact => artifact.version),
      rejected: own.filter(artifact => artifact.status === "rejected").map(artifact => artifact.version),
      stale: keys.some(key => !!key.acceptedId && key.stale),
      running: keys.some(key => key.jobs.some(job => job.status === "queued" || job.status === "running")),
      decidedAt: own.flatMap(artifact => clockOf(artifact.decidedAt) ?? []), createdAt: own.flatMap(artifact => clockOf(artifact.createdAt) ?? []), words };
  });
  const story = snapshot?.state.story;
  const adopted = story?.adoption && story.adoptedProposal ? story.adoptedProposal.binding.revision : null;
  const look = facts.acceptedLook, choice = facts.acceptedChoice ?? null;
  const cut = facts.retrieval?.cut ?? snapshot?.state.production?.cut, sequence = cut?.sequence ?? null;
  const approved = !!cut?.master?.approved || sequence?.releaseApproval === "approved", complete = !!sequence?.filmComplete?.standing;
  const exported = !!sequence?.exports.length;
  const renderJobs = facts.retrieval?.jobsRead ? facts.retrieval.jobs.filter(job => /queued|running|pending|starting/i.test(job.status)).length : null;
  const passes = snapshot ? facts.jobs.filter(job => job.status === "queued" || job.status === "running").length : null;
  return {
    stages,
    story: story ? { adopted, drafts: story.proposal && story.proposal.binding.revision !== adopted ? [story.proposal.binding.revision] : [],
      decidedAt: [clockOf(project.directorStoryAdoption?.adoptedAt)].flatMap(time => time ?? []), words: directorStoryStatusWords(project, story) } : null,
    pitch: look ? { chosen: choice, words: choice ? `Pitches: pitch ${choice}${facts.pitches.find(row => row.letter === choice) ? ` (“${facts.pitches.find(row => row.letter === choice)!.title}”)` : ""} is the one chosen, on Film pitches version ${look.version}${look.stale ? ", which is out of date" : ""}.`
      : "Pitches: no pitch is chosen yet." } : facts.look ? { chosen: null, words: "Pitches: no pitch is chosen yet." } : null,
    cut: cut ? { master: !!cut.master, approved, exported, complete,
      words: `The cut: ${complete ? "you marked the film complete" : "the film is not marked complete"}; ${approved ? "a release approval is recorded" : "no release approval is recorded"}; ${exported ? `${sequence!.exports.length} export${sequence!.exports.length === 1 ? "" : "s"} recorded` : "no export is recorded"}.` } : null,
    jobs: renderJobs === null && passes === null ? null : { active: (renderJobs ?? 0) + (passes ?? 0) > 0,
      words: (renderJobs ?? 0) + (passes ?? 0) > 0 ? `Queued or running for this project now: ${[passes ? `${passes} planning pass${passes === 1 ? "" : "es"}` : "", renderJobs ? `${renderJobs} render job${renderJobs === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")}.`
        : `Nothing is queued or running for this project${renderJobs === null ? " in its planning (its render jobs were not read)" : ""}.` },
    artistWords: [...(snapshot?.messages ?? []).filter(message => message.role === "user").map(message => message.text), facts.source.text].join("\n"),
    /* The Film's step as its card reads it (claims follow-up): its name, and the names of the planning steps on its tab. */
    step: filmStep ? { number: filmStep.step.number, of: filmStep.step.of,
      names: [filmStep.step.name, filmStep.title, ...(snapshot?.state.planningStages ?? []).filter(row => planningCardStageOf(row.stage) === filmStep.tab).map(row => planningStageName(row.stage))],
      path: FILM_PATH.map(row => row.name) } : null,
  };
}

/**
 * THE FULL RECORDED-CLAIMS SET, READ NOW (S1 checker coverage, docs/DIRECTOR_FOUNDATION.md): the same set the general answer
 * is checked against, read from the owners for a surface that has no turn snapshot of its own (the Editor's clarification,
 * the header chat). `validateDirectorFactClaims` stays the one checker; this only reads what it checks against.
 */
export async function readDirectorRecordedClaims(project: Project): Promise<DirectorRecordedClaims> {
  return directorRecordedClaims(project, readDirectorFacts(project, await readDirectorConversation(project)));
}

/* The claims an earlier reply may not carry into the window (Director grounding B, P2): `directorStaleClaimIssues`'s. */
export function directorStaleClaims(reply: string, recorded: DirectorRecordedClaims): string[] {
  return directorStaleClaimIssues(reply, recorded).map(issue => issue.claim);
}

export function directorHistoricalFindings(snapshot: DirectorConversationSnapshot | undefined): { code: string; message: string; version: number }[] {
  const finding = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) && ["gate", "block"].includes(String((value as Record<string, unknown>).severity))
    && typeof (value as Record<string, unknown>).code === "string" && typeof (value as Record<string, unknown>).message === "string"
    ? { code: String((value as Record<string, unknown>).code), message: String((value as Record<string, unknown>).message) } : null;
  const rows = snapshot?.state.artifacts ?? [], out: { code: string; message: string; version: number }[] = [];
  const keys = new Set(rows.map(row => `${row.kind}\u0000${row.key}`));
  for (const key of keys) {
    const versions = rows.filter(row => `${row.kind}\u0000${row.key}` === key);
    const newest = versions.filter(row => row.status === "draft" || row.status === "accepted").sort((a, b) => b.version - a.version)[0];
    if (!newest) continue;
    const current = new Set(newest.findings.map(finding).filter(Boolean).map(row => `${row!.code}\u0000${row!.message}`));
    for (const row of versions.filter(entry => entry.version < newest.version)) for (const value of row.findings) {
      const read = finding(value);
      if (read && !current.has(`${read.code}\u0000${read.message}`) && !out.some(seen => seen.code === read.code && seen.message === read.message)) out.push({ ...read, version: row.version });
    }
  }
  return out;
}
/** The film's lengths as their owners record them: the saved target, the cut's own lengths and the stored Shots' total. */
export function directorRecordedLengths(project: Project, cut: { readonly sequence?: { readonly seconds: number | null } | null; readonly edit: { readonly seconds: number | null };
  readonly master: { readonly seconds: number | null } | null } | undefined): { readonly target: number | null; readonly recorded: readonly number[] } {
  const shots = project.shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0);
  return { target: projectTargetDurationSeconds(project), recorded: [cut?.sequence?.seconds ?? null, cut?.edit.seconds ?? null, cut?.master?.seconds ?? null, shots || null]
    .filter((value): value is number => typeof value === "number" && value > 0) };
}

/**
 * AN ANSWER WRITTEN WHILE THE RECORDS CHANGED (wave 2 step 3, PT1; the Director evaluation's A13, A7 and K5b). The route
 * reads the project again after the answer, and when its source differs from the one the answer read:
 *   - a records answer is read again from the current records (no model, health or tokenizer call), with a note saying so;
 *   - a reply with no model answer in it (failed, offline, withheld) keeps its own opening and shows the current records
 *     after it, without the records' lead: a timeout still says it timed out;
 *   - a model answer is withheld, as before, because it was written from the earlier records. It says at most two things
 *     that changed and is retryable.
 * Equal sources return the answer itself. What counts as a change is the retrieval's sourceSha, unchanged.
 *
 * ONLY A CHANGE TO THE PROJECT COUNTS (review, 2026-11-24). The sourceSha also moves with this machine's facts (ComfyUI's
 * model listing, the memory policy, the switch hold), the words of a read that failed, and the Director's own internal
 * specialist passes (a motion draft, critic conflict 15), none of which is a project record. When the two readings'
 * `recordsSha` (the project's own records only) is equal and no record change is named, the answer is shown exactly as
 * it was written ("records-unchanged"), whatever its source.
 */
export type DirectorAnswerSettled = "kept" | "re-read" | "lead-kept" | "withheld" | "records-unchanged";
export interface DirectorSettledAnswer {
  readonly answer: DirectorConversationAnswer;
  readonly settled: DirectorAnswerSettled;
  /** The turn's execution: failed (a retry is offered when `retryable`) or complete. */
  readonly failed: boolean;
  readonly retryable: boolean;
  readonly withheld?: "source-changed";
}
export const DIRECTOR_REREAD_NOTE = "Read again: the project records changed while this answer was prepared.";
/** A settled answer's validation line when the project could not be read again after it (P2 freshness). */
export const DIRECTOR_RECORDS_UNREAD_NOTE = "Not read again: the project records could not be read after this answer was written.";
export const DIRECTOR_WAITED_NOTE = "Read again: the project records changed while I was waiting; the records shown are the current ones.";
const retryableToday = (answer: DirectorConversationAnswer) => answer.source === "offline" || answer.source === "failed" && answer.roomPassId !== null;

export async function settleDirectorAnswer(settle: {
  readonly answer: DirectorConversationAnswer;
  /** What the answer was made from; `production` is the reading taken before it. */
  readonly input: DirectorConversationInput;
  /** The project and its reading taken after the answer; null when the project could not be read. */
  readonly current: { readonly project: Project | null; readonly reading: DirectorConversationSnapshot | null };
}, deps: DirectorConversationDependencies = DEPENDENCIES): Promise<DirectorSettledAnswer> {
  const { answer, input, current } = settle;
  /* The disposition the turn recorded, read from its provenance, never routed again: a story turn is never read from records. */
  const recorded = answer.reading?.provenance?.route?.disposition ?? null, storyTurn = recorded === "story";
  const before = input.production?.state.retrieval?.sourceSha ?? null, after = current.reading?.state.retrieval?.sourceSha ?? null;
  /*
   * WHAT SETTLING COMPARED (r8; observation only, `turn-trace-hook.ts`): the two readings' source and records shas, the record
   * changes it names, and that the comparison is project-wide (every project record, not the answer's own dependencies). Built
   * from the readings already in hand; nothing is read for it.
   */
  directorTraceNote(() => {
    const recordsBefore = input.production?.state.retrieval?.recordsSha ?? null, recordsAfter = current.reading?.state.retrieval?.recordsSha ?? null;
    const changes = current.reading && before !== after ? directorRecordChanges(input.production, current.reading) : [];
    return { node: "settle", kind: "settle.compared", status: before === null || before === after ? "ok" : "info", owner: "lib/director/conversation-server.ts",
      label: before === null ? "No earlier reading to compare: the answer is kept." : before === after ? "The project reading is the same as when the answer started."
        : !current.reading || !current.project ? "The project could not be read again after the answer." : recordsBefore !== null && recordsBefore === recordsAfter && !changes.length
          ? "Only machine facts moved (the project's records are the same)." : `The project's records changed while the answer was written (${changes.length} change${changes.length === 1 ? "" : "s"} named).`,
      rule: "project-wide: retrieval sourceSha, then recordsSha and named record changes",
      data: { scope: "project-wide", sourceBefore: before?.slice(0, 12) ?? null, sourceAfter: after?.slice(0, 12) ?? null, recordsBefore: recordsBefore?.slice(0, 12) ?? null,
        recordsAfter: recordsAfter?.slice(0, 12) ?? null, recordsEqual: recordsBefore !== null && recordsBefore === recordsAfter, reread: !!current.reading,
        /* How many changes it named; their words can carry titles, so they stay in the reply and are not copied here. */
        changesNamed: changes.length } };
  });
  const failed = answer.source === "failed" || answer.source === "offline";
  if (before === null || before === after) return { answer, settled: "kept", failed, retryable: retryableToday(answer) };
  const records = { before: input.production?.state.retrieval?.recordsSha ?? null, after: current.reading?.state.retrieval?.recordsSha ?? null };
  if (current.project && records.before !== null && records.before === records.after && !directorRecordChanges(input.production, current.reading).length) {
    return { answer: answer.reading ? { ...answer, reading: { ...answer.reading, ...settledProvenance(answer.reading.provenance, "records-unchanged") } } : answer,
      settled: "records-unchanged", failed, retryable: retryableToday(answer) };
  }
  const withheld = (): DirectorSettledAnswer => {
    /* Not read again (P2 freshness): nothing is known of the records now, so nothing is said of a change, of no change, or of them. */
    if (!current.project || !current.reading) {
      const text = `The project records could not be read again after this answer was written, so I withheld it: it could not be checked against the current records${answer.roomPassId ? ", and it stays in its recorded Room Pass" : ""}. No production action was repeated.`;
      return { answer: { text, source: answer.source, roomPassId: answer.roomPassId, evidence: answer.evidence,
        ...(answer.reading ? { reading: { ...withoutEvidence(answer.reading), validation: [...answer.reading.validation ?? [], DIRECTOR_RECORDS_UNREAD_NOTE],
          ...settledProvenance(answer.reading.provenance, "withheld", { delivered: false, withheld: "records-unread" }) } } : {}) },
        settled: "withheld", failed: true, retryable: true };
    }
    const changes = directorRecordChanges(input.production, current.reading);
    /* A records answer that cannot be read again has no Room Pass to keep it (review, 2026-11-24). */
    /* A story turn's words never speak of the records (R′): the project changed, the answer was withheld, ask again. */
    const text = storyTurn
      ? `The project changed while I was answering, so I withheld that answer${answer.roomPassId ? "; it stays in its recorded Room Pass" : ""}. ${current.project ? "Ask again for a fresh answer. " : ""}No production action was repeated.`
      : [`The project records changed while I was answering, so I withheld that answer: it was written from the earlier records${answer.roomPassId ? ", and it stays in its recorded Room Pass" : ""}.`,
        changes.length ? `Since you asked, ${changes.join(", and ")}.` : "",
        current.project ? "Retry this message for an answer from the current records. No production action was repeated." : "No production action was repeated."].filter(Boolean).join(" ");
    return { answer: { text, source: answer.source, roomPassId: answer.roomPassId, evidence: answer.evidence,
      ...(answer.reading ? { reading: { ...withoutEvidence(answer.reading), validation: [...answer.reading.validation ?? [], DIRECTOR_SOURCE_CHANGED_NOTE],
        ...settledProvenance(answer.reading.provenance, "withheld", { delivered: false, withheld: "source-changed" }) } } : {}) },
      settled: "withheld", failed: true, retryable: !!current.project, withheld: "source-changed" };
  };
  if (!current.project || !current.reading) return withheld();
  const now = { ...input, project: current.project, production: current.reading,
    focusShot: input.focusShot ? current.project.shots.find(shot => shot.id === input.focusShot!.id) ?? null : null };
  if (answer.source === "facts" && !storyTurn) {
    const records = directorTurnRecords(now, recorded);
    const factual = records.request;
    if (!factual) return withheld();
    const started = performance.now(), timings: Record<string, number | null> = { ...input.recordTimings, factReadMs: 0 };
    const facts = readDirectorFacts(now.project, now.production);
    timings.factReadMs = performance.now() - started;
    /* Read again from the current records, so its contract is too; the machine reading is the turn's own, not read again. */
    const turn = directorTurnAwareness(now, deps, answer.awareness?.fields.running.machine ?? null);
    const reread = await answerFromRecords(now, { ...records, request: factual }, deps, { facts, timings, started, reads: turn.reads, turn,
      authority: `${DIRECTOR_AUTHORITY.mode} authority: ${DIRECTOR_ADVISOR_ONLY_MESSAGE}` });
    /* The current records cannot answer what it asked: it is not a records answer any more, and cannot be read again. */
    if ("declined" in reread) return withheld();
    return { answer: withAwareness({ ...reread, reading: { ...reread.reading!, validation: [...reread.reading?.validation ?? [], DIRECTOR_REREAD_NOTE],
      ...settledProvenance(reread.reading?.provenance, "re-read") } }, turn.awareness()),
      settled: "re-read", failed: false, retryable: false };
  }
  /* A story turn whose model reply failed or was withheld keeps its own words: no current records are put after them. */
  if ((answer.source === "failed" || answer.source === "offline" || answer.source === "withheld") && storyTurn) {
    return { answer: answer.reading ? { ...answer, reading: { ...answer.reading, ...settledProvenance(answer.reading.provenance, "lead-kept") } } : answer,
      settled: "lead-kept", failed, retryable: retryableToday(answer) };
  }
  if ((answer.source === "failed" || answer.source === "offline" || answer.source === "withheld") && !storyTurn) {
    const facts = readDirectorFacts(now.project, now.production);
    const filmStep = filmPlanningApplies(now.project) ? await (deps.filmStep ?? readDirectorFilmStep)(now.project, now.production).catch(() => null) : null;
    const records = renderDirectorFacts(facts, { topics: ["project", "next"], letter: null, latest: false, historical: false }, null, { film: filmStep, lead: false });
    const reading = answer.reading ? { ...answer.reading, validation: [...answer.reading.validation ?? [], DIRECTOR_WAITED_NOTE],
      ...(facts.retrieval ? { stateSourceSha: facts.retrieval.sourceSha } : {}),
      ...settledProvenance(answer.reading.provenance, "lead-kept", { stateSourceSha: facts.retrieval?.sourceSha ?? null }) } : undefined;
    return { answer: { ...answer, text: `${answer.lead ?? answer.text}\n\nThe project records changed while I was waiting. The current records:\n\n${records}`,
      ...(reading ? { reading } : {}) }, settled: "lead-kept", failed, retryable: retryableToday(answer) };
  }
  return withheld();
}

/* A withheld answer's words are not the records answer's any more, so it cites none of that answer's records (#290 P2). */
function withoutEvidence(reading: DirectorConversationReading): DirectorConversationReading {
  const { evidence: _evidence, ...rest } = reading;
  return rest;
}
/* The settling, in the answer's own provenance: what it now shows was read from, and whether the change withheld it. */
function settledProvenance(provenance: DirectorAnswerProvenance | undefined, settled: NonNullable<DirectorAnswerProvenance["delivery"]["settled"]>,
  change: { readonly delivered?: boolean; readonly withheld?: string; readonly stateSourceSha?: string | null } = {}): { readonly provenance?: DirectorAnswerProvenance } {
  if (!provenance) return {};
  return { provenance: { ...provenance,
    ...(change.stateSourceSha !== undefined ? { context: { ...provenance.context, stateSourceSha: change.stateSourceSha } } : {}),
    delivery: { ...provenance.delivery, ...(change.delivered !== undefined ? { delivered: change.delivered } : {}),
      withheldBy: change.withheld ? [...provenance.delivery.withheldBy, change.withheld] : provenance.delivery.withheldBy, settled } } };
}

/* What changed between two readings (`record-changes.ts`), re-exported where its readers have always imported it. */
export { directorRecordChanges };

const STARTER_CALL: BrainChatOptions = { maxTokens: DIRECTOR_ANSWER_BUDGETS.starter, temperature: 0.6 };
const STARTER_TURNS = 8, STARTER_TURN_CHARS = 1200;
/**
 * The first reply's whole prompt: what to return, the film in the user's own stage names, and the library
 * assets the artist's words named. No planning ids, records or production pack, and no house style.
 */
/** The structured reply of the last Director turn, which the artist's newest words answer (`directorTypedReplyQuestions`). */
function lastStarter(turns: readonly DirectorTurn[]): unknown {
  const last = turns.at(-1);
  return last?.role === "assistant" ? last.starter : undefined;
}
/**
 * THE FIRST REPLY'S RULES, as its builder emits them: the instruction text of `directorStarterMessages`, and the only text a
 * copied run counts from when its reply is read (review of d1104688). The film, its brief and the answered questions
 * that follow them in the prompt are facts and the artist's words.
 */
function starterRules(allowed: readonly DirectorStarterAction[]): { readonly opening: readonly string[]; readonly schema: readonly string[]; readonly closing: readonly string[] } {
  return {
    opening: [
      "You are the Director in ZeroBandwidth Studio, helping an artist start a new film. The film has no story yet. Read the artist's idea and help them shape it before a first story draft is written.",
    ],
    /* The response schema: the reply's fields and what each holds, an output format (third check, b62e4938). */
    schema: [
      "Reply with JSON only, matching the response schema:",
      /* A direct question gets a direct answer (context fixes, 2026-11-24): the reply had no field for one. */
      "- answer: when the artist's latest message asks you something directly (for example what you can help with, or what the current step is), answer it here in one to three short sentences of plain words, from what this prompt says about the film, where it is and the next steps below. Otherwise return an empty string. Put no question to the artist here.",
      "- reflection: one short sentence that says the artist's idea back in plain words, so they can see you understood it. Use only what they said; add no plot, people, places, genre, mood or look of your own.",
      "- questions: up to three short questions whose answers would most change this film. Give each two to four short answers (a few words each) that the artist can tap. Build the answers from the artist's own idea and offer real alternatives, not one right answer. Do not ask about anything the artist already decided in this conversation. If nothing important is open, return no questions.",
      `- actions: up to three next steps the artist could take now, chosen only from these ids: ${allowed.map(id => `${id} (${DIRECTOR_STARTER_ACTIONS[id].meaning})`).join("; ")}. Return an empty list when none fits. The artist presses them; you start nothing.`,
    ],
    closing: [
      "Write for someone making their first film: everyday words, no production jargon, and never mention internal step names, settings, files or models. There are no shots yet, so never refer to a shot by number. Never say you saved, drafted, generated or started anything; the artist decides when the story is drafted.",
    ],
  };
}
export function directorStarterInstructions(allowed: readonly DirectorStarterAction[]): string[] {
  const rules = starterRules(allowed);
  return [...rules.opening, ...rules.schema, ...rules.closing];
}
/**
 * THE SAME RULES AS THE PLAIN-NAMES GUARD READS THEM: the schema block marked as a format, so all of it is a directive,
 * and the actions' meanings (what each press does) left out as facts.
 */
export function directorStarterReadingInstructions(allowed: readonly DirectorStarterAction[]): DirectorInstruction[] {
  const rules = starterRules(allowed), meanings = allowed.map(id => DIRECTOR_STARTER_ACTIONS[id].meaning);
  return [...directorInstructionPieces(rules.opening.join("\n"), meanings),
    ...directorInstructionPieces(rules.schema.join("\n"), meanings).map(format => ({ format })),
    ...directorInstructionPieces(rules.closing.join("\n"), meanings)];
}

export function directorStarterMessages(input: { readonly project: Project; readonly text: string; readonly turns: readonly DirectorTurn[];
  readonly draftTitle: string | null; readonly library: { readonly characters: readonly string[]; readonly locations: readonly string[] };
  readonly actions?: readonly DirectorStarterAction[];
  /** The model's window, without records questions and fixed replies (U5); absent, `turns`. Answered questions read `turns`. */
  readonly window?: readonly DirectorTurn[] }): ChatMsg[] {
  const allowed = input.actions ?? directorStarterActions(input.project);
  const [first, ...rest] = DIRECTOR_PLAIN_STAGES;
  const brief = input.project.brief?.trim() ?? "";
  const answered = directorAnsweredQuestions(input.turns, input.text);
  const typedTo = directorTypedReplyQuestions(lastStarter(input.turns), input.text);
  const listed = new Set([...answered.map(row => row.question), ...typedTo.map(row => row.question)]);
  const askedBefore = directorStarterAskedQuestions(input.turns, input.text).filter(row => !listed.has(row.question));
  const named = [input.library.characters.length ? `characters: ${input.library.characters.join(", ")}` : "",
    input.library.locations.length ? `places: ${input.library.locations.join(", ")}` : ""].filter(Boolean).join("; ");
  /* THE SAVED LENGTH IS A SETTING, AND IT IS SAID SO (story-identity U4): A2b's reply called the brief's 30 s the film's
     length beside "about 3 minutes long". A length the artist's words state differently is named as theirs, not the film's. */
  const saved = projectTargetDurationSeconds(input.project);
  const filmLine = saved === null
    ? `THE FILM: ${JSON.stringify(input.project.name)}. No length is saved yet; the artist sets it on the Brief step.`
    : `THE FILM: ${JSON.stringify(input.project.name)}. Its saved length is ${directorLengthClock(saved)} (${Math.round(saved)} seconds), which the artist changes on the Brief step.`;
  const mismatch = directorIdeaLengthMismatch(input.project, [input.project.brief ?? "",
    ...(input.window ?? input.turns).filter(turn => turn.role === "user").map(turn => turn.text), input.text]);
  const system = [
    ...directorStarterInstructions(allowed),
    "",
    filmLine,
    ...(mismatch ? [`The artist's words mention about ${directorLengthClock(mismatch.stated)}, which is not the saved length; never call either one the film's length.`] : []),
    `WHERE IT IS: ${first}, with no story yet. After the story come ${rest.slice(0, -1).join(", ")} and ${rest.at(-1)}.`,
    ...(brief ? [`THE ARTIST'S BRIEF, their own words when they started this film (quoted data, part of their idea): ${JSON.stringify(brief.length > STARTER_TURN_CHARS * 2
      ? `${brief.slice(0, STARTER_TURN_CHARS * 2)} (first ${STARTER_TURN_CHARS * 2} of ${brief.length} characters)` : brief)}`] : []),
    ...(input.draftTitle ? [`A first story draft, ${JSON.stringify(input.draftTitle)}, is waiting for the artist's review; nothing is adopted.`] : []),
    ...(named ? [`The artist's words mention these existing library assets, which the story can use as they are: ${named}.`] : []),
    ...(answered.length ? [`ALREADY ANSWERED in this conversation. These are decided: build on them, and never ask them again or offer them as answers: ${answered.map(row => `${JSON.stringify(row.question)} → ${JSON.stringify(row.answer)}`).join("; ")}.`] : []),
    ...(typedTo.length ? [`THE ARTIST ANSWERED YOUR LAST QUESTIONS IN THEIR OWN WORDS (their latest message): ${typedTo.map(row => JSON.stringify(row.question)).join("; ")}. Read their words as those answers, build on them, and never ask those questions again in any wording.`] : []),
    /* Every question already asked here, answered or not, beyond the two lists above (context fixes, 2026-11-24). */
    ...(askedBefore.length ? [`ALREADY ASKED in this conversation: ${askedBefore.map(row => JSON.stringify(row.question)).join("; ")}. Never ask them again in any wording; ask something new or nothing.`] : []),
  ].join("\n");
  // A tapped answer reaches the model with the question it answers, never as a bare phrase.
  const words = (text: string, previous: unknown) => {
    const question = directorTappedQuestion(previous, text);
    return question ? `My answer to ${JSON.stringify(question)}: ${text}` : text;
  };
  /* A withheld or failed stand-in is the Studio's words (r9, `directorUndeliveredReply`): never a model's previous turn. */
  const windowTurns = (input.window ?? input.turns).filter(turn => !turn.undelivered);
  const recent = windowTurns.slice(-STARTER_TURNS);
  const turns = recent.map((turn, index) => {
    const before = windowTurns[windowTurns.length - recent.length + index - 1];
    const text = turn.role === "user" ? words(turn.text, before?.role === "assistant" ? before.starter : undefined) : turn.text;
    return { role: turn.role, content: text.length > STARTER_TURN_CHARS ? `${text.slice(0, STARTER_TURN_CHARS)} (first ${STARTER_TURN_CHARS} of ${text.length} characters)` : text };
  });
  const last = input.turns.at(-1);
  return [{ role: "system", content: system }, ...turns, { role: "user", content: words(input.text, last?.role === "assistant" ? last.starter : undefined) }];
}

/** The plain, structured first reply on an empty Film. Offline or unusable answers still leave the draft action. */
async function answerDirectorFirstConversation(input: DirectorConversationInput, deps: DirectorConversationDependencies, context: {
  readonly timings: Record<string, number | null>; readonly sources: DirectorConversationReading["sources"]; readonly stateEvidence: { stateSourceSha?: string };
  readonly authority: string; readonly observe: (patch: Partial<DirectorConversationExecution>) => void; readonly started: number;
  readonly facts: ReturnType<typeof readDirectorFacts>;
  readonly turn: DirectorTurnAwareness;
}): Promise<DirectorConversationAnswer> {
  const { timings, sources, stateEvidence, authority, observe, started, facts, turn } = context;
  const evidence = [authority, "director reading: first conversation on an empty Film; structured plain-language reply, no production pack"];
  const firstProvenance = (fields: Omit<DirectorProvenanceInput, "path" | "why" | "records" | "stateSourceSha" | "timings">) => directorAnswerProvenance({
    path: "first-conversation", why: "an idea on a Film with no story yet: the first conversation's structured reply, without the production pack",
    records: directorProvenanceRecords(sources, input.production?.state.retrieval), stateSourceSha: input.production?.state.retrieval?.sourceSha ?? null, timings, ...fields });
  const empty: DirectorStarterReply = { version: 1, reflection: null, questions: [] };
  let phase = performance.now();
  const [characters, places] = await Promise.all([deps.listCharacters().catch(() => [] as readonly Character[]),
    (deps.listLocations ?? listLocations)().catch(() => [] as readonly Location[])]);
  timings.libraryReadMs = performance.now() - phase;
  /* The idea's words and the model's window leave out records questions and fixed replies (U5); answered questions do not. */
  const ideaWindow = input.history ? directorIdeaMessages(input.history).map(directorTurn) : input.turns;
  const words = [input.project.brief ?? "", ...ideaWindow.filter(turn => turn.role === "user").map(turn => turn.text), input.text].join("\n");
  const castable = planningCastableDigest(input.project, planningCastDigest(characters)).characters.map(row => row.name);
  const library = { characters: directorLibraryNamesIn(words, castable), locations: directorLibraryNamesIn(words, places.map(row => row.name)) };
  const story = input.production?.state.story, proposal = story?.proposal ?? null;
  const draftTitle = proposal && story?.adoption?.proposalMessageId !== proposal.binding.messageId ? proposal.content.title : null;
  /* A DRAFT WAITING IS SAID UNCHANGED, AND HOW TO CHANGE IT (wave 2 corr-8): this reply changes no draft, whatever it says. */
  const pending = draftTitle && proposal && !story?.stale ? proposal.binding : null;
  const draftLead = pending ? directorDraftUnchangedLead(pending.revision) : undefined, draftClosing = pending ? directorDraftReviseClosing(pending.revision) : undefined;
  const withDraft = (reply: DirectorStarterReply): DirectorStarterReply => pending ? { ...reply, draftRevision: { binding: pending } } : reply;
  phase = performance.now();
  const online = await deps.health().catch(() => false);
  timings.healthReadMs = performance.now() - phase;
  if (!online) {
    timings.answerMs = performance.now() - started;
    const text = pending ? `${draftLead} The Director’s language model is offline right now, so I can’t reply to your words yet. They are saved in this conversation. ${draftClosing}`
      : "The Director’s language model is offline right now, so I can’t reply to your idea yet. Your words are saved in this conversation. Retry this message once the model is running, or press “Draft the story from this” then.";
    return { text, lead: text,
      source: "offline", roomPassId: null, starter: withDraft(empty), evidence: [...evidence, "offline; no call made"],
      reading: { mode: "creative", sources, timings, modelInvoked: false, status: "failed", error: "The conversational model is offline.", validation: [], ...stateEvidence,
        provenance: firstProvenance({ model: null, delivered: false }) } };
  }
  /* Film notes read the brief, not the draft: never offered while a draft waits (corr-8). */
  const allowed = directorStarterActions(input.project).filter(action => !pending || action !== "run-film-notes");
  const messages = directorStarterMessages({ project: input.project, text: input.text, turns: input.turns, window: ideaWindow, draftTitle, library, actions: allowed });
  const selection = await directorTurnModel(deps, timings, "first-conversation");
  turn.reads.plannerBasis = selection?.basis ?? null;
  const pass = deps.startPass({ pass: "director", projectId: input.project.id }, { brain: deps.brain });
  observe({ phase: "reading-context", roomPassId: pass.id });
  /* The same deadline as a general answer (PT2). The starter's prompt is not counted here; at three characters a token it
     is overestimated, which only lengthens the first-word bound (a first-conversation prompt is about 600-1,500 tokens). */
  const deadline = directorAnswerDeadline({ promptTokens: Math.ceil(messages.reduce((sum, message) => sum + message.content.length, 0) / 3),
    ...(deps.deadlineTimers ? { timers: deps.deadlineTimers } : {}) });
  const result: Record<string, unknown> = { stage: "first-conversation", library, draftTitle, timings, stateSourceSha: input.production?.state.retrieval?.sourceSha ?? null,
    ...awarenessBinding(turn.awareness()) };
  const finish = (outcome: RoomPassFinish) => { const at = performance.now(); result.answerDeadline = deadlineReading(deadline); pass.finish(outcome); timings.roomWriteMs = performance.now() - at; };
  const heard: { model: string | null; pieces: number | null; reasoning: number | null; truncated: boolean | null } = { model: null, pieces: null, reasoning: null, truncated: null };
  const routed = directorTurnCalls(selection, pass, deadline, heard, timings);
  const modelProvenance = (delivered: boolean, withheldBy: readonly string[] = [], renamed: DirectorProvenanceInput["renamed"] = []) => firstProvenance({ model: routed.model(heard.model),
    operation: { kind: "starter", maxTokens: DIRECTOR_ANSWER_BUDGETS.starter }, tokens: { prompt: null, answerPieces: heard.pieces, reasoning: heard.reasoning },
    firstWordAfterWaitMs: deadline.observed().firstWordMs, delivered, withheldBy, stoppedBy: deadline.stoppedBy(), truncated: heard.truncated, renamed });
  const reading = (validation: readonly string[], renamed: DirectorProvenanceInput["renamed"] = []): DirectorConversationReading => ({ mode: "creative", sources, timings, modelInvoked: true, validation, status: "completed", ...stateEvidence,
    answerDeadline: deadlineReading(deadline), provenance: modelProvenance(validation.length === 0, validation.length ? [/^Unsupported or invented setting/.test(validation[0]) ? "invented-setting"
      /* A plain-names kind, a wrong count or a fact claim's own kind; anything else is the reply's format. */
      : /^([a-z][a-z-]+):\s/.exec(validation[0])?.[1] ?? "starter-format"] : [], renamed) });
  const inferenceStarted = performance.now();
  let raw: string;
  try {
    raw = await routed.chat([...messages], { ...STARTER_CALL, ...deadlineCall(deadline), json: true, jsonSchema: directorStarterSchema(allowed),
      onTiming: observation => { Object.assign(timings, observation); if (observation.budgetWaitMs !== undefined) deadline.reservationGranted(); },
      onCapacityWait: () => { deadline.capacityWait(); observe({ phase: "waiting-capacity" }); },
      onResult: brainResult => { heard.model = brainResult.model ?? heard.model; heard.reasoning = brainResult.reasoningTokens; heard.truncated = brainResult.truncated !== null; },
      // Progress counts only: the provisional text is JSON, which is not a reply anyone should read.
      onProgress: progress => {
        deadline.onPieces(progress.pieces + (progress.thinkingPieces ?? 0));
        heard.pieces = progress.pieces; if (progress.model) heard.model = progress.model;
        if (progress.pieces > 0 && timings.firstTokenMs === null) timings.firstTokenMs = performance.now() - inferenceStarted;
        observe({ phase: progress.pieces > 0 ? "generating" : "model-processing", answerPieces: progress.pieces, answerChars: progress.answerText?.length ?? 0,
          answerPreview: "", ...(progress.model !== undefined ? { model: progress.model } : {}) });
      } });
    deadline.dispose();
    timings.inferenceMs = performance.now() - inferenceStarted;
    timings.generationMs = timings.firstTokenMs === null ? null : (timings.inferenceMs ?? 0) - timings.firstTokenMs;
  } catch (error) {
    deadline.dispose();
    const message = deadline.reason() ?? refusalText(error, "The language model did not answer.", "director first conversation: model call failed");
    timings.inferenceMs = performance.now() - inferenceStarted; timings.answerMs = performance.now() - started;
    observe({ phase: "failed", error: message });
    finish({ status: "failed", summary: `no first reply: ${message.slice(0, 200)}`, result });
    const text = pending ? `${draftLead} I couldn’t get a reply from the Director’s language model just now (${message}). Your words are saved in this conversation. ${draftClosing}`
      : `I couldn’t get a reply from the Director’s language model just now (${message}). Your words are saved in this conversation. Retry this message, or press “Draft the story from this”.`;
    return { text, lead: text,
      source: "failed", roomPassId: pass.id, starter: withDraft(empty), evidence: [...evidence, `failed (${message.slice(0, 200)})`, `room pass ${pass.id}`],
      reading: { ...reading([]), status: "failed", error: message, provenance: modelProvenance(false) } };
  }
  phase = performance.now();
  let parsed: DirectorStarterReply | null = null;
  try { parsed = parseDirectorStarterAnswer(extractJson(raw), allowed); } catch { parsed = null; }
  const repeated = parsed ? directorStarterWithoutAnswered(parsed, directorAnsweredQuestions(input.turns, input.text)) : null;
  if (parsed && repeated?.dropped.length) parsed = repeated.reply;
  /* Never a question this conversation already asked, answered or not, whatever stood between (context fixes, 2026-11-24). */
  const askedAgain = parsed ? directorStarterWithoutAskedAgain(parsed, [...directorTypedReplyQuestions(lastStarter(input.turns), input.text),
    ...directorStarterAskedQuestions(input.turns, input.text)]) : null;
  if (parsed && askedAgain?.dropped.length) parsed = askedAgain.reply;
  /*
   * OPERATIONAL STATEMENTS ARE THE SERVER'S (V1 closeout, claims): the answer and the reflection, the first reply's prose, are
   * read as a general answer is (`directorCheckedModelText`); a sentence the records do not support goes, and the server's
   * statement of what went opens the answer. Every check below reads the words that are left.
   */
  const starterRecorded = directorRecordedClaims(input.project, facts);
  const starterOptions = input.operationalTurn ? { operationalTurn: true } : {};
  const writtenAnswer = parsed?.answer ?? null;
  const checkedAnswer = parsed?.answer ? directorCheckedModelText(parsed.answer, starterRecorded, starterOptions) : null;
  const checkedReflection = parsed?.reflection ? directorCheckedModelText(parsed.reflection, starterRecorded, starterOptions) : null;
  const starterRemoved = [...checkedAnswer?.removed ?? [], ...checkedReflection?.removed ?? []];
  directorDiagnosticNote({ stage: "first-conversation-model", raw: parsed ? JSON.stringify({ answer: parsed.answer ?? null, reflection: parsed.reflection ?? null }) : null,
    removed: starterRemoved.map(row => ({ kind: row.kind, sentence: row.sentence })) });
  const starterChecked: DirectorCheckedModelText = { text: "", removed: starterRemoved, substantive: true,
    note: starterRemoved.length ? directorCheckedNote(starterRemoved, starterRecorded) : null };
  if (parsed && starterRemoved.length) {
    const { answer: written, ...rest } = parsed;
    const answer = checkedAnswer?.removed.length ? checkedAnswer.substantive ? checkedAnswer.text : undefined : written;
    parsed = { ...rest, ...(answer ? { answer } : {}),
      reflection: checkedReflection?.removed.length ? checkedReflection.substantive ? checkedReflection.text : null : parsed.reflection };
  }
  /*
   * PLAIN NAMES (follow-up, 2026-11-24): the reply's shown words (its reflection, questions and answers) are read against
   * the messages the model was given. A Studio id or a name of the prompt's is replaced by its words and recorded; a copied
   * instruction or a record id withholds the reply, saying so.
   */
  /* Its instruction text is the rules as emitted, the response schema marked as a format, without the actions' meanings (facts). */
  const vocabulary = directorPackVocabulary({ messages, artistText: input.text, instructions: directorStarterReadingInstructions(allowed) });
  /* The invention check reads the model's own words, before any name is put in words (review of d1104688). */
  const originalText = parsed ? directorStarterText(parsed, draftLead, draftClosing) : null;
  /*
   * A DIRECT ANSWER STATES THE FILM'S STATE, SO IT IS CHECKED LIKE ONE (review of f4be472a): the general answer's fact-claim
   * checks, against the same owners (`directorRecordedClaims`), read the answer field in the model's own words. A length,
   * a count, a completion or an acceptance the records do not hold withholds the reply, as it does a general answer.
   */
  const claims = [...parsed?.answer ? validateDirectorFactClaims(parsed.answer, starterRecorded, { creativeRequest: directorCreativeRequest(input.text),
      ...(input.operationalTurn ? { operationalTurn: true } : {}) }) : [],
    /* On an operational turn, every field the first reply shows is read for a claim that something was done (P2 recheck). */
    ...input.operationalTurn && originalText ? validateDirectorFactClaims(originalText, starterRecorded, { operationalTurn: true }).filter(issue => issue.kind === "action-claim") : []];
  const plainNames = new Map<string, { name: string; label: string; count: number }>(), plainLeaks = new Set<"record" | "instruction">();
  const plainField = (field: string) => {
    const plain = directorPlainAnswer(field, vocabulary);
    for (const row of plain.withheld) plainLeaks.add(row.class);
    for (const row of plain.renamed) { const seen = plainNames.get(row.name) ?? { name: row.name, label: row.label, count: 0 }; seen.count += row.count; plainNames.set(row.name, seen); }
    return plain.text;
  };
  if (parsed) parsed = { ...parsed, ...(parsed.answer ? { answer: plainField(parsed.answer) } : {}), reflection: parsed.reflection === null ? null : plainField(parsed.reflection),
    questions: parsed.questions.map(row => ({ question: plainField(row.question), options: row.options.map(plainField) })) };
  /* The server's statement, after the plain-names reading of the model's words: it is the Studio's, and leads the answer. */
  if (parsed && starterChecked.note) parsed = { ...parsed, answer: parsed.answer ? `${starterChecked.note}\n\n${parsed.answer}` : starterChecked.note };
  const renamed = [...plainNames.values()];
  const text = parsed ? directorStarterText(parsed, draftLead, draftClosing) : null;
  // The header chat's own guard: an invented setting withholds the reply, as everywhere else; a wrong count is a wrong count.
  const wrongCounts = originalText ? directorCountMismatches(originalText, directorProjectCounts(input.project)) : [];
  const invented = originalText ? detectInventions(originalText).filter(hit => !directorCountHit(hit)) : [];
  timings.verificationMs = performance.now() - phase; timings.answerMs = performance.now() - started;
  if (!parsed || !text || invented.length || wrongCounts.length || claims.length || plainLeaks.size) {
    const leaks = [...plainLeaks];
    const issue = !parsed ? "The reply did not match the question format." : invented.length ? `Unsupported or invented setting: ${invented.join(", ")}`
      : wrongCounts.length ? directorCountValidation(wrongCounts[0]) : claims.length ? `${claims[0].kind}: ${claims[0].reason}`
      : `${DIRECTOR_PLAIN_WITHHELD[leaks[0]].kind}: ${DIRECTOR_PLAIN_WITHHELD[leaks[0]].reason}`;
    finish({ status: "thin", summary: "first reply withheld", result, dropped: [{ what: "the answer", reason: issue }] });
    const why = parsed && !invented.length && wrongCounts.length ? `I have your idea, but my reply ${directorCountRecordLead(wrongCounts)}.`
      : parsed && !invented.length && claims.length ? "I have your idea, but my reply stated something about this film that its records do not hold."
      : parsed && !invented.length && leaks.length ? `I have your idea, but my reply ${leaks.map(kind => DIRECTOR_PLAIN_WITHHELD[kind].lead).join(" and ")} instead of answering you plainly.`
      : "I have your idea, but my reply came back in a form I can’t show you.";
    const text = directorStarterText(empty, [draftLead, why].filter(Boolean).join(" "), draftClosing);
    return { text, lead: text, source: "withheld", roomPassId: pass.id, starter: withDraft(empty),
      evidence: [...evidence, `withheld: ${issue}`, `room pass ${pass.id}`], reading: reading([issue]) };
  }
  // A step outside the allowed requests, or a question in planning words, is recorded as dropped and never offered.
  const dropped = [...(parsed.droppedActions ?? []).map(action => ({ what: `next step ${action}`, reason: "Not one of the allowed existing requests; not offered." })),
    ...(parsed.droppedQuestions ?? []).map(question => ({ what: `question ${question}`, reason: "Internal planning words or a Shot that does not exist; not shown." })),
    ...(repeated?.dropped ?? []).map(question => ({ what: `question ${question}`, reason: "Already answered in this conversation; not asked again." })),
    ...(askedAgain?.dropped ?? []).map(question => ({ what: `question ${question}`, reason: "Already asked in this conversation; not asked again." })),
    ...(parsed.droppedAnswer ? [{ what: `answer ${parsed.droppedAnswer}`, reason: "Internal planning words; not shown." }] : [])];
  if (renamed.length) result.plainNames = renamed;
  const removedDrops = directorCheckedDropped(starterChecked).dropped ?? [];
  finish({ status: "ok", summary: `first reply with ${parsed.questions.length} question${parsed.questions.length === 1 ? "" : "s"} and ${parsed.actions?.length ?? 0} next step${parsed.actions?.length === 1 ? "" : "s"}`,
    result, ...(dropped.length || removedDrops.length ? { dropped: [...dropped, ...removedDrops] } : {}) });
  return { text, source: "director", roomPassId: pass.id, starter: withDraft(parsed), evidence: [...evidence, ...directorCheckedEvidence(starterChecked), `room pass ${pass.id}`],
    reading: directorCheckedReading(reading([], renamed), starterChecked,
      writtenAnswer && checkedAnswer ? directorFlaggedInRemoved(writtenAnswer, checkedAnswer, starterRecorded, { creativeRequest: directorCreativeRequest(input.text) }) : []) };
}

/** The Editor clarification's closing sentence (`proposeDirectorEditSequence`), which the Studio writes after the model's words. */
export const DIRECTOR_EDIT_NO_PROPOSAL = "No edit proposal was created and no change was saved.";
/**
 * THE EDITOR PROPOSAL MODEL'S CLARIFICATION, AT ITS DELIVERY SEAM (V1 closeout, claims). A clarification is the editor model's
 * own words before the Studio's closing sentence; they are read as a general answer is (`directorCheckedModelText`) against
 * the records read now (`read`, called only for a clarification that was delivered). A proposal, a refusal or a withheld
 * clarification is the Studio's text and is returned as it was; so is a clarification when the records cannot be read (the
 * Editor's own check already read them). Nothing of the model's own left: withheld, saying why.
 */
export async function directorCheckedEditorReply<T extends { readonly text: string; readonly editSequenceReview: unknown; readonly reading: DirectorConversationReading }>(
  result: T, read: () => Promise<DirectorRecordedClaims>): Promise<T & { readonly checkedLead?: string }> {
  if (!result.reading.modelInvoked || result.editSequenceReview || result.reading.validation?.length || !result.text.endsWith(DIRECTOR_EDIT_NO_PROPOSAL)) return result;
  const words = result.text.slice(0, -DIRECTOR_EDIT_NO_PROPOSAL.length).trim();
  if (!words) return result;
  const recorded = await read().catch(() => null);
  if (!recorded) return result;
  const checked = directorCheckedModelText(words, recorded);
  directorDiagnosticNote({ stage: "editor-model", raw: words, removed: checked.removed.map(row => ({ kind: row.kind, sentence: row.sentence })) });
  if (!checked.removed.length) return result;
  if (!checked.substantive) {
    const provenance = result.reading.provenance;
    return { ...result, text: `I withheld my own answer because it stated something the records do not hold. ${DIRECTOR_EDIT_NO_PROPOSAL}`,
      reading: directorCheckedReading({ ...result.reading, validation: [DIRECTOR_OPERATIONAL_STATEMENT_VALIDATION],
        ...(provenance ? { provenance: { ...provenance, delivery: { ...provenance.delivery, delivered: false, withheldBy: [...provenance.delivery.withheldBy, "operational-statement"] } } } : {}) }, checked) };
  }
  return { ...result, text: `${checked.note}\n\n${checked.text}\n\n${DIRECTOR_EDIT_NO_PROPOSAL}`, checkedLead: checked.note!, reading: directorCheckedReading(result.reading, checked) };
}
