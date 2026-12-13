import "server-only";
/**
 * r15: WHEN A PLANNING-PHASE TURN IS READ BY THE 35B (PLANNING-CONTRACTS section 5.2, 2026-11-29).
 *
 * A Film with no Shots whose story is adopted or whose planning has begun keeps every path rounds S1–P3 established: the
 * operational server reply with no model, records and recall answers, the typed planning grammar and its refusals, creative
 * answers. Live-233 read those turns first and broke 24 required cells (every operational and records check counts Room Pass
 * rows, and the reading opens one). So the reading may only DISPLACE A TURN THAT WOULD OTHERWISE GO TO THE MODEL, and the route
 * asks this predicate at the one place every such turn passes, just before its final conversation answer: every deterministic
 * owner has had the turn by position. The clauses below decide the rest, each one a contract the live check holds:
 *  1. the switches (`ZB_DIRECTOR_SEMANTIC=on`, `ZB_DIRECTOR_SEMANTIC_PLANNING` not `off`), a request this attempt claimed, no
 *     command and no retry, and none of the early gate's exclusions (a bound card, an edit binding, a motion draft, focused
 *     feedback, a production phrase, the Editor's entry);
 *  2. the planning phase: a Film, no Shots, and an adopted story or a planning record;
 *  3. a planning question waits, the turn replies to it, and no story draft is pending (the composer then replies to the draft);
 *  4. no operational request (C1, C2, C5, C7, C8, C10, C12, C13 keep the server's reply, no Room Pass, F1 producible);
 *  5. no records request, read exactly as the conversation answer reads one first (C6, C14);
 *  6. not a question or any other intent that is not a request or statement (C3, C9: the model answers, no extra call), and
 *     not question-form at all: `directorMessageIntent` reads a polite ask ("Can you export the film with subtitles?", C9) as
 *     a request, so a message ending in a question mark is the model's too ("Can we go with B?" stays a model turn this round).
 * Pure: it reads only its input and the words (no store, no model).
 */
import type { Project } from "@/lib/projects/types";
import type { DirectorConversationSnapshot } from "./conversation-types";
import type { DirectorQuestionRoute, DirectorQuestionRouteContext } from "./question-route";
import { directorOperationalRequest } from "./operation-catalogue";
import { directorTurnRecords } from "./conversation-server";
import { directorMessageIntent, type DirectorMessageIntentKind } from "./message-intent";

/** The message intents a planning-phase reading may take (clause 6): never a question, a recall, a how-to, an explanation,
    a correction of the Director's guidance or a considered (negated, deferred, hedged, conditional) request. */
export const DIRECTOR_PLANNING_READ_INTENTS: ReadonlySet<DirectorMessageIntentKind> = new Set<DirectorMessageIntentKind>(["request", "statement", "mixed", "change-elsewhere", "edit", "none"]);

export interface DirectorPlanningReadingInput {
  /** `process.env.ZB_DIRECTOR_SEMANTIC` and `process.env.ZB_DIRECTOR_SEMANTIC_PLANNING`, as read by the route. */
  readonly semanticSwitch: string | undefined;
  readonly planningSwitch: string | undefined;
  /** This attempt claimed its request on the ledger, and the request has a stable id. */
  readonly claimed: boolean;
  readonly requestId: boolean;
  /** Every closed parser read the words and declined them (no command object, no retry). */
  readonly closedParsersDeclined: boolean;
  /** The early gate's exclusions: a bound card, an edit binding, a motion draft, focused feedback, a production phrase, the Editor. */
  readonly excluded: boolean;
  readonly project: Project;
  /** The conversation snapshot the closed parsers read (null when none was read). */
  readonly snapshot: DirectorConversationSnapshot | null;
  readonly replyToMessageId: string | undefined;
  readonly text: string;
  readonly routeContext: DirectorQuestionRouteContext;
  /** The turn's question route, as the conversation answer will use it. */
  readonly questionRoute: DirectorQuestionRoute | null;
  /** r16 (SET16 t09): a planning card the Director offered for this question is waiting for its press (`directorPlanningCardWaiting`). */
  readonly cardWaiting?: boolean;
  /** r17: a typed correction of the question waiting, read only for the earlier requests that still apply (its operation is the closed parser's). */
  readonly typed?: boolean;
}

/** Whether this planning-phase turn is read by the 35B (all six clauses hold). */
export function planningReadingApplies(input: DirectorPlanningReadingInput): boolean {
  /* 1. The switches, a claimed first attempt with a stable id, every closed parser declined, none of the early exclusions. */
  if (input.semanticSwitch !== "on" || input.planningSwitch === "off" || !input.claimed || !input.requestId || !input.closedParsersDeclined || input.excluded) return false;
  /* 2. The planning phase: a Film with no Shots, its story adopted or its planning begun. */
  const { project, snapshot } = input;
  if (project.kind !== "visual" || project.song || project.shots.length > 0 || !snapshot || !(project.directorStoryAdoption || snapshot.state.artifacts.length > 0)) return false;
  /* 3. A question waits and the turn replies to it; no story draft is pending (the composer would reply to that draft). */
  const question = snapshot.question, story = snapshot.state.story;
  const storyPending = !!story?.proposal && story.adoption?.proposalMessageId !== story.proposal.binding.messageId;
  /* A turn with no binding answers the question waiting just as the chat's own binding does (r15 SET15: an API client that
     sends none was never read); a reply bound to anything else (a story draft, another card) keeps its own path. */
  if (!question || input.replyToMessageId !== undefined && input.replyToMessageId !== question.binding.messageId || storyPending) return false;
  /* r17: a typed correction has its operation already (the closed parser's, resolved against the records); it is read only for
     what earlier turns still want, whatever its form. */
  if (input.typed) return true;
  /* 4. No operational request: the server's reply, no model and no Room Pass. */
  if (directorOperationalRequest(input.text, input.routeContext) !== null) return false;
  /* 5. No records request, read as the conversation answer reads one first. */
  if (directorTurnRecords({ project, text: input.text, focusShot: null, route: input.questionRoute, production: snapshot }).request !== null) return false;
  /* 6. A request or a statement, never a question nor question-form (a question is the model's, with no extra call). */
  /* r16 (SET15 s10): a NEGATED statement ("shot 4 shouldn't be a close-up, and don't drop the jetty ending") is read too: a
     word-level negation is often a correction or a keep, and the reading's acts now say which (a deferral or a condition
     offers nothing: `directorIntentGate`). A request taken back ("Go with B. Actually, not now.") and deferred, hedged,
     conditional and attributed requests keep the model's answer (review r16, finding 2). */
  const intent = directorMessageIntent(input.text);
  /* r16 (SET16 t09: "ok do it" is a question to the word classifier): while a card the Director offered waits, every turn that
     does not end in a question mark is read, so the reading decides whether it agrees to the card, changes it or is something
     else (the gate then holds what it may offer). */
  if (input.cardWaiting) return !/\?\s*$/.test(input.text);
  return !/\?\s*$/.test(input.text) && (DIRECTOR_PLANNING_READ_INTENTS.has(intent.kind) || intent.kind === "considered" && intent.mood === "negated" && !intent.retracted);
}
