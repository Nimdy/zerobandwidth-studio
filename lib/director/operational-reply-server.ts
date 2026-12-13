import "server-only";
/**
 * THE MODEL IS NOT THE AUTHOR OF AN OPERATIONAL REPLY (S1 boundary, owner 2026-11-27; docs/DIRECTOR_FOUNDATION.md).
 *
 * A typed request that the Studio accept, approve, save, queue, render, apply, adopt or export something
 * (`directorOperationalRequest`, read by the operation catalogue) that no closed parser admitted performed nothing. Its
 * reply used to be a model's prose, which could say "Done, accepted" above a Recorded line saying the turn saved nothing.
 * Its reply is now this server-built paragraph, true by construction:
 *   - that the message did not do it, and nothing was changed (no owner is called on this path);
 *   - the target's record state, read by the records answer's own aspects (`directorRecordsAnswer`) from the turn's
 *     reading and its awareness contract, only where those records hold it: the versions of the planning step or story it
 *     names; what is running, for a render, a generation, a queue or an authorization; the verdicts and the board's
 *     approval, for an approval of them;
 *   - the planning question waiting, with its own presses (`directorCurrentQuestionWords`), for a planning operation;
 *   - the way to do it, read from the catalogue (`directorOperationWithExample`).
 * It composes those owners and owns no rule of its own. No model, no write, and no store read beyond the reading the turn
 * already has and the machine reading its awareness contract takes (`readDirectorAwarenessMachine`, read-only).
 *
 * THE PARAGRAPH IS TRUE WHEN IT IS DELIVERED, NOT ONLY WHEN IT WAS BUILT (P2 freshness, owner 2026-11-27). A mixed reply
 * waits on a model for seconds to minutes, and another tab, a planning pass or the artist's own press can accept a version
 * meanwhile; the paragraph built before the wait would then deliver version 1 as current "from the current project
 * records". Every paragraph is therefore settled against the reading the route takes AFTER the answer
 * (`settleDirectorOperationalParagraph`), with the same semantic distinction the model answer's settling uses
 * (`settleDirectorAnswer`): an equal `sourceSha` keeps it; an equal `recordsSha` with no record change named keeps it too
 * (a machine fact or another project moved, not this project's records); otherwise it is REBUILT from the reread
 * (deterministic, no model), saying that the records changed, what changed, and that this turn did not make the change. A
 * reread that failed withholds every current-state sentence and says the records could not be read again. "This turn
 * changed nothing" is about the turn, never about the project.
 */
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { DIRECTOR_ADVISOR_ONLY_MESSAGE, DIRECTOR_AUTHORITY } from "./authority";
import { buildDirectorAwareness, type DirectorAwareness } from "./awareness";
import { readDirectorAwarenessMachine } from "./awareness-machine-server";
import { directorAnswerProvenance, directorProvenanceRecords } from "./answer-provenance";
import type { DirectorConversationAnswer } from "./conversation-server";
import { directorRecordChanges } from "./record-changes";
import { DIRECTOR_OPERATIONAL_WHY_PREFIX } from "./first-conversation";
import type { DirectorConversationMessage, DirectorConversationReading, DirectorConversationSnapshot } from "./conversation-types";
import type { DirectorSettledAnswer } from "./conversation-server";
import { DIRECTOR_OPERATIONS, directorOperationWithExample, directorOperationWithoutExample, type DirectorOperationKind, type DirectorOperationalRequest } from "./operation-catalogue";
import { DIRECTOR_RECORDS_LEAD, directorFactSources, readDirectorFacts } from "./project-facts";
import { directorCurrentQuestionWords } from "./project-conversation-server";
import type { DirectorRouteProvenance } from "./question-route";
import { DIRECTOR_RECORDS_ASPECTS, directorRecordsAnswer, type DirectorRecordsAspect } from "./records-answer";
import type { Project } from "@/lib/projects/types";

/** What the reply reads: the project, the turn's reading of its conversation (taken before the reply), the words and the saved conversation before them. */
export interface DirectorOperationalInput {
  readonly project: Project;
  readonly production?: DirectorConversationSnapshot;
  readonly text: string;
  readonly history?: readonly DirectorConversationMessage[];
}
export interface DirectorOperationalParagraph {
  readonly text: string;
  readonly sources: DirectorConversationReading["sources"];
  readonly records: ReturnType<typeof directorProvenanceRecords>;
  readonly stateSourceSha: string | null;
  /** The records answer's aspects the paragraph read the target's state from. */
  readonly aspects: readonly DirectorRecordsAspect[];
  /** Aspects asked whose records were not read: the paragraph says so in their own words, and never counts them as read (review L2). */
  readonly unread: readonly DirectorRecordsAspect[];
  /** Every aspect the request's verbs asked the records for. */
  readonly asked: readonly DirectorRecordsAspect[];
}
/**
 * How a paragraph stands at delivery (`settleDirectorOperationalParagraph`): built from the reading that is still current
 * (`kept`), still current for this project's records though a machine fact moved (`records-unchanged`), rebuilt from the
 * reread because the records changed (`re-read`), or with no current-state sentence because the reread failed (`unread`).
 */
export type DirectorOperationalSettled = "kept" | "records-unchanged" | "re-read" | "unread";
export interface DirectorDeliveredOperationalParagraph extends DirectorOperationalParagraph {
  readonly settled: DirectorOperationalSettled;
  /** What changed in the records between the two readings, in the card's words (`directorRecordChanges`); empty otherwise. */
  readonly changes: readonly string[];
}
/** Said in place of the records' state when the project could not be read again before delivery. */
export const DIRECTOR_OPERATIONAL_UNREAD = "The project records could not be read again before this reply was delivered, so their current state is not stated here.";
/** Said before a rebuilt paragraph's records: another actor's change is named and never attributed to this turn. */
export function directorOperationalRereadNote(changes: readonly string[]): string {
  return `Read again: the project records changed while this reply was prepared${changes.length ? `; since you asked, ${changes.join(", and ")}` : ""}. This turn did not make that change.`;
}

/** The verbs that start or queue work: what is running is the target's state. */
const STARTING_VERBS: ReadonlySet<string> = new Set(["render", "generate", "queue", "authorize"]);
const VERDICT_KINDS: ReadonlySet<DirectorOperationKind> = new Set(["approve-build-board-production", "record-image-verdict", "record-clip-verdict"]);
function operationalAspects(request: DirectorOperationalRequest): readonly DirectorRecordsAspect[] {
  const asked = new Set<DirectorRecordsAspect>();
  if (request.verbs.some(verb => STARTING_VERBS.has(verb))) asked.add("running");
  if (request.kinds.some(kind => DIRECTOR_OPERATIONS[kind].family === "planning" || DIRECTOR_OPERATIONS[kind].family === "story")) asked.add("versions");
  if (request.kinds.some(kind => VERDICT_KINDS.has(kind))) asked.add("verdicts");
  return DIRECTOR_RECORDS_ASPECTS.filter(aspect => asked.has(aspect));
}
const orWords = (verbs: readonly string[]) => verbs.length < 3 ? verbs.join(" or ") : `${verbs.slice(0, -1).join(", ")} or ${verbs.at(-1)}`;

/* The turn's awareness contract, built as the conversation builds it (`conversation-server.ts`), never recorded: the records
   answer reads its aspects from it. A contract that cannot be built leaves the record state unsaid, never a failed reply. */
function contractOf(input: DirectorOperationalInput): DirectorAwareness | null {
  let machine: ReturnType<typeof readDirectorAwarenessMachine> | null = null;
  try { machine = readDirectorAwarenessMachine(input.project.id); } catch { machine = null; }
  try {
    return buildDirectorAwareness({ project: input.project, snapshot: input.production, message: input.text, history: input.history ?? [], filmStep: null,
      program: null, machine, plannerBasis: null, hardwareProfileId: currentRuntimePolicy().id });
  } catch (error) { console.error("director awareness: the operational reply's contract could not be built", error); return null; }
}

/* The words that open every paragraph: what this turn did, never what the project did. */
const quoted = (words: readonly string[]) => words.map(row => `“${row}”`).join(", ");
function openingWords(request: DirectorOperationalRequest): string {
  const tails = (request.qualifiers ?? []).map(row => row.tail);
  return `This message did not ${orWords(request.verbs)} anything; this turn changed nothing.${tails.length ? ` The words ${quoted(tails)} were not applied either.` : ""}`;
}
function waysWords(request: DirectorOperationalRequest): string {
  /* r14 (SET14 f11/f14): with the semantic Director on, the operation is still named (the live contract), but no phrase to
     type is taught; the artist asks in their own words. (candidate live check: "What it takes:" broke 9 required cells.) */
  if (process.env.ZB_DIRECTOR_SEMANTIC === "on") {
    const ways = request.kinds.slice(0, 3).map(directorOperationWithoutExample);
    return `${ways.length === 1 ? "The way to do it" : "The ways to do it"}: ${ways.join("; ")}. Ask me in your own words, one step at a time; anything that saves or exports comes as a card you press.`;
  }
  const ways = request.kinds.slice(0, 3).map(directorOperationWithExample);
  return `${ways.length === 1 ? "The way to do it" : "The ways to do it"}: ${ways.join("; ")}.`;
}

/** The server's paragraph: that the message did not do it, the target's record state, the question waiting, and the way to do it. */
export function directorOperationalParagraph(input: DirectorOperationalInput, request: DirectorOperationalRequest, note?: string): DirectorOperationalParagraph {
  const facts = readDirectorFacts(input.project, input.production);
  const sources = directorFactSources(facts);
  const aspects = operationalAspects(request), paragraphs: string[] = [], answered: DirectorRecordsAspect[] = [], unread: DirectorRecordsAspect[] = [];
  const unreadWords: string[] = [];
  /* Each aspect alone, so one the records cannot answer leaves the others; none is answered on a piece that is not a Film. */
  const contract = aspects.length && facts.snapshot ? contractOf(input) : null;
  if (contract) for (const aspect of aspects) {
    const part = directorRecordsAnswer({ text: input.text, request: { topics: [], letter: null, latest: false, historical: false }, awareness: contract, facts,
      filmStep: null, history: input.history ?? [], recorded: null, aspects: [aspect] });
    /* Read and answered, or asked and not read: an unread aspect is said as unread (its own sentence), never as read. */
    if (part.kind !== "answered") continue;
    if (part.aspects.includes(aspect)) { paragraphs.push(...part.paragraphs); answered.push(aspect); }
    for (const row of part.unread) { if (!unread.includes(row.aspect)) unread.push(row.aspect); if (!unreadWords.includes(row.paragraph)) unreadWords.push(row.paragraph); }
  }
  const planning = request.kinds.some(kind => DIRECTOR_OPERATIONS[kind].family === "planning");
  const question = planning && input.production ? directorCurrentQuestionWords(input.production) : null;
  const text = [
    openingWords(request),
    note ?? "",
    paragraphs.length || unreadWords.length ? [DIRECTOR_RECORDS_LEAD, ...paragraphs, ...unreadWords].join("\n\n") : "",
    question ?? "",
    waysWords(request),
  ].filter(Boolean).join("\n\n");
  return { text, sources, records: directorProvenanceRecords(sources, facts.retrieval, facts.snapshot?.state.artifacts),
    stateSourceSha: facts.retrieval?.sourceSha ?? null, aspects: answered, unread, asked: contract ? aspects : [] };
}

/** The paragraph when the records could not be read again: no record state, no question waiting, no sources; only what this
 *  turn did (nothing) and the way to do it, which the catalogue says and no record does. */
function unreadParagraph(request: DirectorOperationalRequest): DirectorDeliveredOperationalParagraph {
  return { text: [openingWords(request), DIRECTOR_OPERATIONAL_UNREAD, waysWords(request)].join("\n\n"), sources: [], records: [], stateSourceSha: null, aspects: [], unread: [], asked: [],
    settled: "unread", changes: [] };
}

/** The project and its reading taken after the answer; null when either could not be read. */
export interface DirectorOperationalCurrent {
  readonly project: Project | null;
  readonly reading: DirectorConversationSnapshot | null;
}
/**
 * THE PARAGRAPH AS DELIVERED (see the head of this file): `built` is the paragraph made from `input` (the reading before
 * the answer), settled against `current` (the route's reread after it). Pure over its readings, apart from the read-only
 * awareness machine reading a rebuilt paragraph takes, as every paragraph does.
 */
export function settleDirectorOperationalParagraph(settle: { readonly input: DirectorOperationalInput; readonly request: DirectorOperationalRequest;
  readonly built: DirectorOperationalParagraph; readonly current: DirectorOperationalCurrent }): DirectorDeliveredOperationalParagraph {
  const { input, request, built, current } = settle;
  if (!current.project || !current.reading) return unreadParagraph(request);
  const before = input.production?.state.retrieval?.sourceSha ?? null, after = current.reading.state.retrieval?.sourceSha ?? null;
  /* The model answer's own rule (`settleDirectorAnswer`): no retrieval before (nothing to compare) or the same one, kept;
     never said to have changed when no two readings were compared (review L1). */
  if (before === null || before === after) return { ...built, settled: "kept", changes: [] };
  const records = { before: input.production?.state.retrieval?.recordsSha ?? null, after: current.reading.state.retrieval?.recordsSha ?? null };
  const changes = directorRecordChanges(input.production, current.reading);
  if (records.before !== null && records.before === records.after && !changes.length) return { ...built, settled: "records-unchanged", changes: [] };
  /* Rebuilt from the reread, whole: its state, its question, its sources and the sha it binds are the current ones. */
  const rebuilt = directorOperationalParagraph({ ...input, project: current.project, production: current.reading }, request, directorOperationalRereadNote(changes));
  return { ...rebuilt, settled: "re-read", changes };
}

/** What the ledger row of a reply with an operational paragraph records. */
export const DIRECTOR_OPERATIONAL_EVIDENCE = "An operational request no closed command admitted: its operational reply was built by the server from the operation catalogue and the current records; nothing was started or saved.";
/** The closing sentence of the server-built reply when nothing else in the message was asked: no model wrote any of it. */
export const DIRECTOR_OPERATIONAL_NO_MODEL = "No model was asked.";

/** The ledger line a settled paragraph adds beside `DIRECTOR_OPERATIONAL_EVIDENCE`, or none when it was kept. */
export function directorOperationalSettledEvidence(paragraph: Pick<DirectorDeliveredOperationalParagraph, "settled" | "changes">): readonly string[] {
  if (paragraph.settled === "re-read") return [`The operational paragraph was rebuilt from the records read again after the answer${paragraph.changes.length ? ` (${paragraph.changes.join("; ")})` : ""}; this turn made no change.`];
  if (paragraph.settled === "unread") return ["The project records could not be read again after the answer: the operational paragraph states no current record state."];
  return [];
}
/**
 * The whole reply to an operational request with nothing else asked beside it: the paragraph, and no model. `delivered` is
 * the paragraph already settled against the route's reread (`settleDirectorOperationalParagraph`), as a mixed reply's is;
 * absent (a caller with no reread), the paragraph as built from `input`.
 */
export function answerDirectorOperationalRequest(input: DirectorOperationalInput & { readonly recordTimings?: Readonly<Record<string, number>>; readonly route?: DirectorRouteProvenance;
  readonly delivered?: DirectorDeliveredOperationalParagraph }, request: DirectorOperationalRequest): DirectorConversationAnswer {
  const started = performance.now();
  const paragraph: DirectorDeliveredOperationalParagraph = input.delivered ?? { ...directorOperationalParagraph(input, request), settled: "kept", changes: [] };
  const timings: Record<string, number | null> = { ...input.recordTimings, answerMs: performance.now() - started };
  const why = `${DIRECTOR_OPERATIONAL_WHY_PREFIX}${request.verbs.join(", ")}) that no closed command admitted: built by the server from the operation catalogue`
    + `${paragraph.aspects.length ? ` and the records (${paragraph.aspects.join(", ")})` : ""}${paragraph.unread.length ? `; not read: ${paragraph.unread.join(", ")}` : ""}`
    + "; a model is never the author of an operational reply";
  const settled = paragraph.settled === "re-read" ? "re-read" as const : paragraph.settled === "records-unchanged" ? "records-unchanged" as const : null;
  const provenance = directorAnswerProvenance({ path: "fixed", why, model: null, stateSourceSha: paragraph.stateSourceSha, records: paragraph.records, timings, delivered: true,
    ...(paragraph.asked.length ? { aspects: { asked: paragraph.asked, answered: paragraph.aspects, declined: null, ...(paragraph.unread.length ? { unread: paragraph.unread } : {}) } } : {}),
    ...(paragraph.settled === "unread" ? { withheldBy: ["records-unread"] } : {}), ...(input.route ? { route: input.route } : {}) });
  return { text: `${paragraph.text}\n\n${DIRECTOR_OPERATIONAL_NO_MODEL}`, source: "facts", roomPassId: null,
    evidence: [`${DIRECTOR_AUTHORITY.mode} authority: ${DIRECTOR_ADVISOR_ONLY_MESSAGE}`, DIRECTOR_OPERATIONAL_EVIDENCE, ...directorOperationalSettledEvidence(paragraph),
      `Operations named: ${request.kinds.join(", ")}.`],
    reading: { mode: "records", answeredFrom: "fixed", sources: paragraph.sources, timings, modelInvoked: false, status: "completed",
      validation: paragraph.settled === "re-read" ? [DIRECTOR_OPERATIONAL_REREAD_VALIDATION] : paragraph.settled === "unread" ? [DIRECTOR_OPERATIONAL_UNREAD_VALIDATION] : [],
      ...(paragraph.stateSourceSha ? { stateSourceSha: paragraph.stateSourceSha } : {}),
      provenance: settled ? { ...provenance, delivery: { ...provenance.delivery, settled } } : provenance } };
}
/** The reading's validation line when the paragraph was rebuilt, or could not be. */
export const DIRECTOR_OPERATIONAL_REREAD_VALIDATION = "Read again: the project records changed while this reply was prepared; its operational paragraph was rebuilt from the current records.";
export const DIRECTOR_OPERATIONAL_UNREAD_VALIDATION = "Not read again: the project records could not be read after the answer; the operational paragraph states no current record state.";

/*
 * A MIXED REPLY, BOTH PARTS RECORDED AS WHAT THEY ARE (P2, 2026-11-27). The message text is the server's settled paragraph,
 * then the model part as its own settling left it. The reading stays the model part's (its model, checks, provenance and
 * settling); the sources the conversation shows are the paragraph's first, as delivered, and the model part's only when its
 * words were delivered (a model answer withheld for a records change read the earlier records, and shows none of them).
 * The server part's own record (its sources, the sha it binds, how it was settled) is the message's `operationalLead`
 * (`directorOperationalLead`), and the Recorded line names the two writers apart (`directorTurnTextWriter`).
 */
export function directorMixedOperationalAnswer(paragraph: DirectorDeliveredOperationalParagraph, settled: DirectorSettledAnswer): DirectorConversationAnswer {
  const answer = settled.answer, reading = answer.reading;
  const modelSources = settled.settled === "withheld" ? [] : reading?.sources ?? [];
  const sources = [...paragraph.sources, ...modelSources].filter((row, at, rows) => rows.findIndex(other => other.kind === row.kind && other.id === row.id) === at);
  const note = paragraph.settled === "re-read" ? [DIRECTOR_OPERATIONAL_REREAD_VALIDATION] : paragraph.settled === "unread" ? [DIRECTOR_OPERATIONAL_UNREAD_VALIDATION] : [];
  return { ...answer, text: `${paragraph.text}\n\n${answer.text}`,
    evidence: [...answer.evidence, DIRECTOR_OPERATIONAL_EVIDENCE, ...directorOperationalSettledEvidence(paragraph)],
    ...(reading ? { reading: { ...reading, sources, validation: [...note, ...reading.validation ?? []] } } : {}) };
}
/** The message's record of the server's part of a mixed reply: its exact words (the model window's marker), and what it read. */
export function directorOperationalLead(paragraph: DirectorDeliveredOperationalParagraph): NonNullable<NonNullable<DirectorConversationMessage["conversation"]>["operationalLead"]> {
  return { version: 1, text: paragraph.text, writer: "server", sources: paragraph.sources, stateSourceSha: paragraph.stateSourceSha, settled: paragraph.settled };
}

/**
 * THE REPLY'S SERVER-WRITTEN LEAD WITH THE CLAIM CHECK'S STATEMENT (V1 closeout, claims). When sentences were removed from the
 * model's part (`checkedLead`, the opening of that part), the server's statement is server-written too: it is recorded with
 * the operational paragraph when there is one (the paragraph, then the statement: the message's opening, word for word), or
 * alone, so the Recorded line names a Studio-written status before a model-written reply and a later model window leaves the
 * statement out (`directorModelWindowMessages`). With neither, nothing is recorded.
 */
export function directorLeadWithCheck(lead: NonNullable<NonNullable<DirectorConversationMessage["conversation"]>["operationalLead"]> | null, checked: string | undefined):
  { readonly operationalLead?: NonNullable<NonNullable<DirectorConversationMessage["conversation"]>["operationalLead"]> } {
  if (!checked) return lead ? { operationalLead: lead } : {};
  return { operationalLead: lead ? { ...lead, text: `${lead.text}\n\n${checked}` } : { version: 1, text: checked, writer: "server" } };
}
