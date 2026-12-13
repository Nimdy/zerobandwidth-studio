/**
 * DECISION RECALL FROM THE CANONICAL RECORDS (#290 P3, reconciled onto deploy 211; docs/DIRECTOR_FOUNDATION.md "P3
 * decision memory — reconciliation").
 *
 * "What did I decide about shot 3?", "Why did I accept the notes?", "What have I decided so far?", "What did I decide
 * about the ending?". Deploy 211's records answer already recalls a planning step's and the story's decisions from their
 * owners (the `versions` aspect). This is the `decisions` aspect beside it, for the four shapes it did not answer:
 *   - ONE SHOT: its saved opening and motion instructions, a motion preview drafted and not saved, and the verdicts on its
 *     current still and clip, from the Shot record and the turn's state retrieval (receipt-bound verdicts only);
 *   - WHY: the reason each decision's own record carries (a planning job's note, the artist's own edit, an acceptance
 *     made with its findings acknowledged, the look letter chosen, a verdict's note, a manual review's note), and "no
 *     reason is recorded" when it carries none. Nothing is inferred: a reason is never composed from content or chat;
 *   - NOTHING NAMED: every decision the film records, each with its standing, from the turn's awareness contract;
 *   - THE ENDING: no record holds it by itself, so the answer says so and gives the story and Film notes that do.
 *
 * NO SECOND MEMORY. There is no store, ledger or derived index here: every sentence reads an owner the turn already
 * read (`planning_artifacts`, the story adoption, `storyboardApprovalState`, `Shot.stillDirection`/`promptAuthorship`, the
 * receipts through the state retrieval), so a reconnect or a truncated conversation changes nothing. Who decided is said
 * only as the owner recorded it: `decidedBy: "artist"`, the adopting turn's own source, a receipt actor "human"; any other
 * actor is named and said not to be the artist; an unrecorded one is said as not recorded. A Director suggestion in the
 * chat is never read as a decision. Every sentence states a record; nothing here starts, saves or accepts anything.
 *
 * Pure: no store, model, clock or tokenizer. Each record read is named to `use`, so the answer cites exactly those items
 * of the P2 evidence contract (`evidence-view.ts`, `DIRECTOR_AWARENESS_ENTITY.shotDecision` for the Shot records).
 */
import type { Project, Shot } from "@/lib/projects/types";
import type { DirectorConversationSnapshot, DirectorRetrievedMedia, DirectorStateRetrieval } from "./conversation-types";
import type { DirectorRecordsAnswerInput } from "./records-answer";
import { directorNumberWords } from "./awareness";
import { DIRECTOR_AWARENESS_ENTITY as E, directorPlanningEntityId, directorTurnActor } from "./evidence-view";
import { DIRECTOR_VERDICTS_UNREAD } from "./project-facts";
import { directorShotRanges } from "./shot-digest";
import { planningStageName, planningStaleReasonWords } from "@/lib/projects/planning/planning-card-model";
import { directorShotNumbersNamed } from "./shot-reference";
import { directorQuestionRoute, directorRouteDecisionRecall, directorRouteRecallExcluded, type DirectorQuestionRouteContext } from "./question-route";

type Use = (kind: string, id?: string) => void;
type Stage = DirectorConversationSnapshot["state"]["planningStages"][number];
type Artifact = DirectorConversationSnapshot["state"]["artifacts"][number];
type RetrievedShot = DirectorStateRetrieval["shots"][number];

/** At most this many Shots are answered in one reply; more named are counted, never silently dropped. */
export const DIRECTOR_DECISION_SHOTS_MAX = 6;

/* ── what the question asks ─────────────────────────────────────────────────────────────────────────────────────── */

/** A decision word: what was decided, accepted, kept, sent back. */
const DECIDED = /\b(?:decid\w*|decisions?|approv\w*|accept\w*|adopt\w*|kept|keep|reject\w*|sent\s+back|cho(?:se|sen|ice|ose)|picked|went\s+with|signed\s+off)\b/i;
/** Asked to recall decisions as such: "what did I decide", "my decisions", "so far". */
const RECALL = /\b(?:decid\w*|decisions?)\b|\b(?:approv\w*|accept\w*|kept|chose|decid\w*)\b[^?.!]{0,30}\bso\s+far\b/i;
/** The reason asked for. */
const WHY = /\b(?:why|reasons?|what\s+made\s+(?:me|us)|how\s+come)\b/i;
/** The ending of the film: never "the end of the shot". */
const ENDING = /\b(?:endings?|the\s+end\b(?!\s+of\s+(?:the\s+|this\s+|that\s+)?(?:shot|clip|scene|take|still)))/i;
const BOARD = /\b(?:storyboard|board)\b/i;
const STORY = /\b(?:story|stories|fresh\s+take|first\s+idea|adopt\w*)\b/i;
/** Words naming something of the production other than a step: media, Shots, the cut, places, the cast. */
const OTHER_SUBJECT = /\b(?:shots?|stills?|clips?|takes?|pictures?|images?|cut|edit|export\w*|master|scenes?|places?|cast|outfits?|looks?|pitch(?:es)?|notes|props|angles|blocking|style)\b/i;
/** The Shot numbers the question names, in order, ranges expanded ("shots 2 to 4"); at most a hundred. The one reader of
    Shot numbers in typed words, shared with correction targeting (`shot-reference.ts`). */
export const directorDecisionShotsNamed = directorShotNumbersNamed;

/**
 * WHETHER A RECORDS QUESTION ASKS THE `decisions` ASPECT: a recall of decisions ("what did I decide", "my decisions"), a
 * decision of a named Shot ("did I keep shot 3"), the reason for a decision ("why did I reject…"), or a decision about the
 * ending. Read from the words only, like every other aspect (`directorRecordsAspects`).
 */
export function directorDecisionRecallAsked(text: string, context: DirectorQuestionRouteContext = {}): boolean {
  /* V1 closeout (B3): a decision asked about is read by the question's structure, whatever its verb (`directorRouteDecisionRecall`):
     "did I give the notes the green light", "which pitch did I opt for". Deploy 212's own shapes below are kept. */
  if (directorRouteDecisionRecall(text, context)) return true;
  /* A person deciding inside the film ("did she decide to leave") is the story's, whatever word it uses. */
  if (directorQuestionRoute(text, context).act === "story") return false;
  /* An evaluation, a comparison or an operation on content is not a recall in deploy 212's shapes either ("did I choose the right lens for shot 4"). */
  if (directorRouteRecallExcluded(text)) return false;
  if (!ASKED.test(text) && !OWN_DECISIONS.test(text)) return false;
  if (RECALL.test(text)) return true;
  if (!DECIDED.test(text)) return false;
  return WHY.test(text) || ENDING.test(text) || directorDecisionShotsNamed(text).length > 0;
}
/**
 * A decision ASKED ABOUT, never one asked FOR: the message opens on a question word or a helper ("Is …", "What …"), or
 * asks the artist's own past decision ("did I", "have we") or its reason; so "Approve the darker ending?" and "Accept that
 * the ending is sad and write it." (creative work in a performing verb) stay the model's, while "Did I approve the
 * ending?" is recalled.
 */
const ASKED = /^\s*(?:(?:so|and|but|ok(?:ay)?|then),?\s+)?(?:did|didn['’]t|have|haven['’]t|had|has|was|were|is|are|what|which|why|how\s+come|remind\s+me|list|show\s+me|tell\s+me)\b|\b(?:did|didn['’]t|have|haven['’]t|had)\s+(?:i|we)\b|\bwhy\b/i;
/** "My decisions", "the decisions so far": the artist's own decisions named as such. */
const OWN_DECISIONS = /\b(?:my|our|the)\s+(?:\w+\s+)?decisions\b/i;
/** The ending's decision asked about (`directorDecisionRecallAsked`): the `versions` aspect leaves it to this one. */
export function directorDecisionEndingAsked(text: string): boolean {
  return ENDING.test(text) && directorDecisionRecallAsked(text) && !directorDecisionShotsNamed(text).length;
}

/* ── small words ──────────────────────────────────────────────────────────────────────────────────────────────── */

const count = (n: number, one: string, many = `${one}s`) => `${n} (${directorNumberWords(n)}) ${n === 1 ? one : many}`;
const list = (items: readonly string[]) => items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const flat = (text: string, max: number) => { const one = text.replace(/\s+/g, " ").trim(); return one.length > max ? `${one.slice(0, max).replace(/\s+\S*$/, "")}…` : one; };
const quoted = (text: string, max = 300) => `“${flat(text, max)}”`;
/** A sentence closed once: words ending on a quoted sentence keep its own stop. */
const stopped = (text: string) => /[.!?…]”?$/.test(text) ? text : `${text}.`;
/** A recorded time, to the minute in UTC; null when the record holds none. */
export function directorDecisionTime(iso: string | null | undefined): string | null {
  return iso && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso) ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : null;
}
const on = (iso: string | null | undefined) => { const at = directorDecisionTime(iso); return at ? ` on ${at}` : ""; };
const short = (id: string | null | undefined) => id ? id.slice(0, 8) : null;
const upper = (text: string) => text ? `${text[0].toUpperCase()}${text.slice(1)}` : text;
/**
 * WHO DECIDED, AS THE OWNER RECORDED IT. "artist" (a planning or board record) and "human" (a receipt) are the artist;
 * "agent" is the simulated filmmaker; any other recorded actor (an import, the retired one-shot lane) is named as written
 * and is not the artist; none recorded is said as such.
 */
const ACTORS: Readonly<Record<string, string>> = Object.freeze({ agent: "the simulated filmmaker", import: "an import", autopilot: "the retired autopilot" });
export function directorDecidedBy(actor: string | null | undefined): string {
  if (actor === "artist" || actor === "human") return "by you";
  if (!actor) return "(who decided is not recorded)";
  return `by ${ACTORS[actor] ?? actor} (not you)`;
}

/* ── the answer ───────────────────────────────────────────────────────────────────────────────────────────────── */

export interface DirectorDecisionRecallScope {
  /** The planning stages the question names (`records-answer.ts` `stagesAsked`), in the stage table's order. */
  readonly stages: readonly Stage[];
  /** The `verdicts` aspect answers beside this one: the summary then leaves the verdict counts to it. */
  readonly verdictsAnswered?: boolean;
  /** The `versions` aspect is asked beside this one: a named step or the story is its to answer. */
  readonly versionsAsked?: boolean;
  /** The `takes` aspect reads the named Shots' take stacks beside this one (round 2): the Shot answer does not say it reads current takes only. */
  readonly takesAnswered?: boolean;
}
export type DirectorDecisionRecall = { readonly paragraphs: readonly string[] } | { readonly unread: string } | null;

/**
 * THE DECISIONS ASPECT. Null when the question names a step, the story or the media and asks no reason (the `versions`
 * and `verdicts` aspects answer it, as in deploy 211); `unread` when the record it needs was not read.
 */
export function directorDecisionRecall(input: DirectorRecordsAnswerInput, use: Use, scope: DirectorDecisionRecallScope): DirectorDecisionRecall {
  const text = input.text, project = input.facts.project;
  /* The film's own name is never the media asked about ("On take 4, …" names the Film; round 2, B4 ap-1). */
  const media = MEDIA_NAMED.test(withoutFilmName(text, project.name));
  const shots = directorDecisionShotsNamed(withoutFilmName(text, project.name));
  /* Her outfit for this film (round 2, B4 cw-2): its record, who wrote it and when; nothing earlier is kept. */
  if (OUTFIT.test(text) && !shots.length) return { paragraphs: outfitAnswer(input, use) };
  const why = WHY.test(text);
  const story = STORY.test(text), board = BOARD.test(text), ending = ENDING.test(text);
  /* The ending and a Shot named together: both, each from its own records. */
  if (shots.length) return { paragraphs: [...ending && !why ? endingAnswer(input, use) : [], ...shotsAnswer(input, shots, why, use, !!scope.takesAnswered)] };
  if (why) {
    const out: string[] = [];
    if (scope.stages.length) out.push(...planningReasons(input, scope.stages, use));
    if (story || ending) out.push(storyReason(input, use));
    if (board) out.push(boardReason(project, input, use));
    if (out.length) return { paragraphs: out };
    if (OTHER_SUBJECT.test(text)) return null;
    return { paragraphs: [...summary(input, use, scope), "Reasons are recorded per decision, and only some decisions carry one: name the step, the story, the board or the Shot and I will say what its record holds."] };
  }
  if (ending) return { paragraphs: endingAnswer(input, use) };
  /* A planning step this film records, or the story, is the versions aspect's; the board and the media are the verdicts
     aspect's, when it is asked beside this one. */
  if ((scope.stages.length || story) && scope.versionsAsked || (board || media) && scope.verdictsAnswered) return null;
  /* A decision-bearing object no record of this film holds a decision about ("the music", "the grade", a step this film
     has no card for): said so, with where decisions are recorded (V1 closeout, B3). Nothing is inferred. */
  const object = directorRouteDecisionRecall(text);
  /* The cut's own approvals ARE records (round 2: "has the final cut been approved" was told no record holds one). */
  if (!RECALL.test(text) && (object && CUT_OBJECT.test(object) || CUT_OBJECT.test(text) && DECIDED.test(text) && !object)) return { paragraphs: cutAnswer(input, use) };
  if (object && !object.startsWith("a record") && !RECALL.test(text)) {
    use(E.film, input.awareness.projectId);
    return { paragraphs: [`No record of this film holds a decision about the ${object}. Decisions are recorded on the story, the planning steps, the board, each Shot's saved instructions and verdicts, and the cut's approvals: ask about one of those and I will say what its record holds.`] };
  }
  return { paragraphs: summary(input, use, scope) };
}
/** The media named: a Shot, a still, a clip, a take. */
const MEDIA_NAMED = /\b(?:shots?|stills?|clips?|takes?|pictures?|images?|keyframes?)\b/i;
/** The cut, its master or an export, named as what was decided about. */
const CUT_OBJECT = /\b(?:final\s+(?:cut|video|film|version)|cut|master|exports?|release)\b/i;
/** THE CUT'S APPROVALS, from their owners: a saved master and its approval, the release approval of the Editor's export, the film marked complete. */
function cutAnswer(input: DirectorRecordsAnswerInput, use: Use): string[] {
  const project = input.facts.project, cut = input.awareness.fields.accepted.cut, out: string[] = [];
  use(E.completion, input.awareness.projectId); use(E.cut, input.awareness.projectId);
  const master = project.finalCut;
  if (master) out.push(`A final cut file is saved (${master.ref.filename}, ${count(master.clipCount, "clip")}, made${on(master.createdAt) || " at an unrecorded time"}): it is ${project.finalCutApproved ? "approved" : "not approved"}. Saving or rendering it approves nothing.`);
  out.push(`The Editor's export: ${cut.releaseApproval === "approved" ? "its release is approved" : cut.releaseApproval === "rejected" ? "its release was rejected" : "no release approval is recorded"}; ${cut.masterApproved ? "a master is approved" : "no master is approved"}; ${cut.filmComplete ? "you marked the film complete" : "the film is not marked complete"}.`);
  return out;
}
/** A person's outfit in this film. */
const OUTFIT = /\b(?:outfits?|wardrobe|wearing|wears|clothes|costumes?)\b/i;

/* ── her outfit ───────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * EACH PERSON'S OUTFIT FOR THIS FILM, from `Project.filmOutfits` (one current `FilmOutfitV1` per person): the words, whose
 * they are (the artist's own, or a chosen Canvas look) and when they were set. No earlier outfit is kept, and the answer
 * says so. Asked "before or after", the accepted planning versions' times are given beside it, so the order is read, not inferred.
 */
function outfitAnswer(input: DirectorRecordsAnswerInput, use: Use): string[] {
  use(E.film, input.awareness.projectId);
  const outfits = Object.entries(input.facts.project.filmOutfits ?? {});
  if (!outfits.length) return ["No outfit is set for this film: it has no outfit record. What a Shot's saved instructions say about clothes is in those instructions."];
  const story = input.facts.snapshot?.state.story, people = (story?.adoptedProposal ?? story?.proposal)?.content.characters ?? [];
  const out = outfits.map(([id, outfit]) => {
    const who = people.find(person => person.libraryId === id)?.name ?? "A cast member";
    const source = outfit.source.kind === "artist" ? "in your own words" : `from a Canvas look (${outfit.source.lookId})`;
    return `${who}'s outfit for this film: ${quoted(outfit.text, 300)}, set ${source}${on(outfit.updatedAt)}. Only this current outfit is kept: no earlier outfit is recorded.`;
  });
  if (/\b(?:before|after|when)\b/i.test(input.text)) {
    const decided = [...input.awareness.fields.accepted.planning, ...input.awareness.fields.accepted.byAgent.planning].filter(row => row.decidedAt).sort((a, b) => a.decidedAt!.localeCompare(b.decidedAt!));
    for (const row of decided) use(E.planning, directorPlanningEntityId(row.stage, row.key));
    if (decided.length) out.push(`For the order, the accepted planning versions by time: ${list(decided.slice(-6).map(row => `${row.name} version ${row.version}${on(row.decidedAt)}`))}.`);
    const board = input.awareness.fields.accepted.board;
    if (board?.approved && board.at) { use(E.board, "board"); out.push(`The board was approved${on(board.at)}.`); }
  }
  return out;
}
/** The question without the film's own name (`records-history.ts` `directorWithoutFilmName`, restated: that module imports this one). */
function withoutFilmName(text: string, projectName: string | null | undefined): string {
  if (!projectName?.trim()) return text;
  const parts = [projectName, ...projectName.split(/[():·—–]|\s-\s/)].map(part => part.trim()).filter(part => part.split(/\s+/).length >= 2 && part.length >= 5);
  let out = text;
  for (const part of [...new Set(parts)].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "gi"), " ");
  return out;
}

/* ── one Shot ───────────────────────────────────────────────────────────────────────────────────────────────── */

function mediaVerdict(media: DirectorRetrievedMedia | null, what: string, why: boolean, retrieval: DirectorStateRetrieval | null): { readonly line: string; readonly decided: boolean } {
  if (!retrieval) return { line: `${upper(what)}: ${DIRECTOR_VERDICTS_UNREAD}`, decided: false };
  if (!media) return { line: `${upper(what)}: none is made, so there is no verdict.`, decided: false };
  const detail = [media.ref.filename, media.runId ? `Run ${short(media.runId)}` : null].filter(Boolean).join(", ");
  const named = `${upper(what)} (${detail})`;
  if (media.evidence === "omitted") return { line: `${named}: its file was not identified in this reading, so its verdict was not read.`, decided: false };
  if (!media.receiptBound) return { line: `${named}: its bytes are not bound to a Run receipt, so no verdict can be read for it.`, decided: false };
  const verdict = media.verdict;
  if (!verdict) return { line: `${named}: no verdict is recorded on it; it is not kept or sent back by anyone.`, decided: false };
  const act = verdict.verdict === "approved" ? "kept" : verdict.verdict === "rejected" ? "sent back" : `recorded “${verdict.verdict}”`;
  const reason = verdict.note?.trim() ? ` ${stopped(`The note recorded with it: ${quoted(verdict.note)}`)}` : why ? " No reason is recorded with it." : "";
  return { line: `${named}: ${act} ${directorDecidedBy(verdict.actor)}${on(verdict.recordedAt)}; it is the current verdict on these bytes (receipt event ${short(verdict.eventId)}).${reason}`, decided: true };
}

/**
 * WHETHER A SAVED OPENING INSTRUCTION STILL STANDS, BY ITS OWNER'S CHECK: the state retrieval builds each Shot's still
 * source (`createProjectKeyframeArtistSourceSnapshot`: the direction parsed, then `stillDirectionInputConflict`, the
 * check the still-direction route reports as "stale"), and keeps its refusal as `sourceError`. Unread: never "current".
 */
function directionStanding(retrieval: DirectorStateRetrieval | null, retrieved: RetrievedShot | null): string {
  if (!retrieval || !retrieved) return "whether it still stands was not read this turn";
  return retrieved.sourceError ? `it is out of date (stale): ${stopless(retrieved.sourceError)}` : "it is the Shot's current one";
}
const stopless = (text: string) => flat(text, 240).replace(/[.!]+$/, "");
/** The Shots whose saved opening instruction the owner's check refuses (stale); null when the retrieval was not read. */
function staleDirections(input: DirectorRecordsAnswerInput): number[] | null {
  const retrieval = input.facts.retrieval, project = input.facts.project;
  if (!retrieval || retrieval.projectId !== project.id) return null;
  return project.shots.filter(shot => shot.stillDirection && retrieval.shots.find(row => row.shotId === shot.id)?.sourceError).map(shot => shot.index).sort((a, b) => a - b);
}

function shotAnswer(input: DirectorRecordsAnswerInput, shot: Shot, retrieved: RetrievedShot | null, why: boolean, use: Use, takesAnswered = false): string {
  const retrieval = input.facts.retrieval;
  const lines: string[] = [];
  /* The saved opening and motion instructions: the Shot holds them; no record says who saved them. */
  use(E.shotDecision, `${shot.id}:still-direction`);
  const direction = shot.stillDirection;
  lines.push(direction ? `Opening instruction: saved, accepted${on(direction.acceptedAt)} (revision ${short(direction.revision)}); ${directionStanding(retrieval, retrieved)}, and who saved it is not recorded.`
    : "Opening instruction: none is saved.");
  use(E.shotDecision, `${shot.id}:motion-instruction`);
  const motion = shot.promptAuthorship;
  lines.push(motion ? `Motion instruction: saved, accepted${on(motion.acceptedAt)} (candidate ${short(motion.candidateId)}); it is the Shot's current one, and who saved it is not recorded.`
    : "Motion instruction: none is saved.");
  const previews = input.awareness.fields.proposals.motion.filter(row => row.shot === shot.index);
  if (previews.length) {
    use(E.shotDecision, `${shot.id}:motion-preview`);
    lines.push(`A motion preview I drafted for it is waiting: proposed, not saved${previews.length > 1 ? ` (${count(previews.length, "preview")})` : ""}.`);
  }
  use(E.shotDecision, `${shot.id}:still`);
  lines.push(mediaVerdict(retrieved?.still ?? null, "its current still", why, retrieval).line);
  use(E.shotDecision, `${shot.id}:clip`);
  lines.push(mediaVerdict(retrieved?.clip ?? null, "its current clip", why, retrieval).line);
  const review = retrieved?.manualReview;
  if (review && review.status !== "unverified" && review.verdict) {
    lines.push(`A manual review of the clip is recorded: ${review.verdict}${on(review.recordedAt)}, ${review.status === "current" ? "on the current clip" : "on an earlier clip, so it no longer counts"}${review.note?.trim() ? `; its note: ${quoted(review.note)}` : why ? "; no reason is recorded with it" : ""}${review.note?.trim() && /[.!?…]$/.test(flat(review.note, 300)) ? "" : "."} Who recorded it is not in this reading.`);
  }
  if ((retrieved?.still || retrieved?.clip) && !takesAnswered) lines.push("Earlier takes, and any earlier verdict on these takes, are kept in the Shot's take history; this answer reads the current takes' records only.");
  return `Shot ${shot.index}${shot.label ? ` (“${flat(shot.label, 120)}”)` : ""}:\n${lines.map(line => `- ${line}`).join("\n")}`;
}

function shotsAnswer(input: DirectorRecordsAnswerInput, numbers: readonly number[], why: boolean, use: Use, takesAnswered = false): string[] {
  const project = input.facts.project, retrieval = input.facts.retrieval;
  const shots = [...project.shots].sort((a, b) => a.index - b.index);
  const out: string[] = [];
  const missing = numbers.filter(n => !shots.some(shot => shot.index === n));
  const found = numbers.filter(n => shots.some(shot => shot.index === n));
  for (const n of found.slice(0, DIRECTOR_DECISION_SHOTS_MAX)) {
    const shot = shots.find(row => row.index === n)!;
    /* The retrieval's row for exactly this Shot of this project: another Shot's record is never read for it. */
    const retrieved = retrieval && retrieval.projectId === project.id ? retrieval.shots.find(row => row.shotId === shot.id) ?? null : null;
    out.push(shotAnswer(input, shot, retrieved, why, use, takesAnswered));
  }
  if (found.length > DIRECTOR_DECISION_SHOTS_MAX) out.push(`${count(found.length - DIRECTOR_DECISION_SHOTS_MAX, "more Shot")} named (${list(found.slice(DIRECTOR_DECISION_SHOTS_MAX).map(String))}) ${found.length - DIRECTOR_DECISION_SHOTS_MAX === 1 ? "is" : "are"} not answered here; ask about ${found.length - DIRECTOR_DECISION_SHOTS_MAX === 1 ? "it" : "them"} on ${found.length - DIRECTOR_DECISION_SHOTS_MAX === 1 ? "its" : "their"} own.`);
  if (missing.length) {
    use(E.film, input.awareness.projectId);
    out.push(`This film has no Shot ${list(missing.map(String))}: it has ${count(shots.length, "Shot")}.`);
  }
  return out;
}

/* ── reasons ──────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * WHAT A PLANNING VERSION'S OWN RECORDS SAY ABOUT WHY IT EXISTS OR WAS ACCEPTED: the planning job's note (a correction
 * when the version revises another, guidance otherwise), the artist's own edit, an acceptance made with its open findings
 * acknowledged, the look chosen. Empty when none is recorded.
 */
function recordedReasons(stage: Stage, artifact: Artifact): string[] {
  const key = stage.keys.find(row => row.key === artifact.key);
  const out: string[] = [];
  if (artifact.origin === "artist-edit") out.push("it is your own edit");
  /* The planning job's note: request-scoped guidance frozen on the pass (`PlanningJob.note`), a correction when it revised a
     version. Who typed it is not on the job, so it is never said to be the artist's. */
  const job = key?.jobs.find(row => row.artifactId === artifact.id), note = job?.note?.trim();
  if (note) out.push(`the pass that wrote it carries the ${job?.baseArtifactId ? "correction" : "guidance"} ${quoted(note)}`);
  const acknowledged = typeof artifact.decisionId === "string" && /^acknowledged:/.test(artifact.decisionId) ? artifact.decisionId.slice("acknowledged:".length).trim() : "";
  if (acknowledged) out.push(`it was accepted with its open findings acknowledged, recorded as: ${quoted(acknowledged)}`);
  if (stage.stage === "film-look" && key?.chosen && key.acceptedId === artifact.id) out.push(`look ${key.chosen} was the one chosen`);
  return out;
}
function planningReasons(input: DirectorRecordsAnswerInput, stages: readonly Stage[], use: Use): string[] {
  const snapshot = input.facts.snapshot;
  if (!snapshot) { use(E.story); return [input.facts.readError ?? "Planning, proofs and authorization records were not read."]; }
  const own = snapshot.state.artifacts.filter(row => row.projectId === input.facts.project.id);
  const places = snapshot.state.planningStages.find(stage => stage.stage === "film-design-place");
  const out: string[] = [];
  for (const stage of stages) for (const key of stage.keys.filter(row => !row.orphaned)) {
    use(E.planning, directorPlanningEntityId(stage.stage, key.key));
    const name = `${planningStageName(stage.stage)}${key.key ? ` (${key.label ?? places?.keys.find(row => row.key === key.key)?.label ?? key.key})` : ""}`;
    const accepted = own.find(row => row.kind === stage.kind && row.key === key.key && row.status === "accepted");
    if (!accepted) { out.push(`${name}: no version is accepted, so there is no decision whose reason could be recorded.`); continue; }
    const stale = key.stale ? `, out of date (${key.staleReasons.map(planningStaleReasonWords).join("; ") || "its inputs changed"})` : ", current";
    const reasons = recordedReasons(stage, accepted);
    out.push(`${name}: version ${accepted.version} was accepted ${directorDecidedBy(accepted.decidedBy)}${on(accepted.decidedAt)}${stale}. ${reasons.length
      ? `${stopped(`Its records say: ${list(reasons)}`)} They record nothing more about why.` : "No reason is recorded with it: its record holds the version, who accepted it and when."}`);
  }
  return out;
}
function storyAdopter(input: DirectorRecordsAnswerInput, messageId: string): string {
  const marker = input.facts.project.directorStoryAdoption;
  if (!marker || marker.proposalMessageId !== messageId) return "(who adopted it is not recorded)";
  const actor = directorTurnActor(input.history, marker.userMessageId).actor;
  return actor === "artist" ? "by you" : actor ? directorDecidedBy(actor) : "(who adopted it is not in the conversation this answer read)";
}
function storyReason(input: DirectorRecordsAnswerInput, use: Use): string {
  use(E.story);
  const adopted = input.awareness.fields.accepted.story;
  if (!adopted) return input.awareness.fields.accepted.storyLapsed ? `Story: no adoption counts now (${input.awareness.fields.accepted.storyLapsed}), so there is no current decision whose reason could be recorded.`
    : "Story: no draft is adopted, so there is no decision whose reason could be recorded.";
  return `Story: draft ${adopted.revision ?? "?"} was adopted ${storyAdopter(input, adopted.messageId)}${on(adopted.adoptedAt)}. No reason is recorded with the adoption: its record holds the draft, its sha and the time.`;
}
function boardReason(project: Project, input: DirectorRecordsAnswerInput, use: Use): string {
  use(E.board, "board");
  const board = input.awareness.fields.accepted.board;
  if (!board?.approved) return board?.stale ? "The board: its approval is out of date, so no current decision is recorded." : "The board: it is not approved, so there is no decision whose reason could be recorded.";
  const acknowledged = project.storyboardBoard?.approval?.acknowledged?.length ?? 0;
  const by = board.byArtist ? "by you" : board.by === null ? "(who approved it is not recorded)" : directorDecidedBy(input.awareness.fields.accepted.byAgent.board && board.by === "artist" ? "agent" : board.by);
  return `The board: approved ${by}${on(board.at)}${board.stale ? ", and the approval is out of date" : ""}. ${acknowledged
    ? `It was approved with ${count(acknowledged, "finding")} acknowledged; no other reason is recorded.` : "No reason is recorded with the approval."}`;
}

/* ── the ending ───────────────────────────────────────────────────────────────────────────────────────────────── */

function endingAnswer(input: DirectorRecordsAnswerInput, use: Use): string[] {
  const out = ["No record holds a decision about the ending by itself: what happens at the end is written in the story and the Film notes, as they stand below."];
  use(E.story);
  const story = input.facts.snapshot?.state.story;
  const adopted = story?.adoption && story.adoptedProposal ? story.adoptedProposal : null;
  if (!story) out.push("The story's drafts and adoption were not read.");
  else if (adopted) out.push(`The adopted story, draft ${adopted.binding.revision}${adopted.content.title ? ` (“${flat(adopted.content.title, 120)}”)` : ""}, adopted ${storyAdopter(input, adopted.binding.messageId)}${on(input.facts.project.directorStoryAdoption?.adoptedAt)}, says: ${quoted(adopted.content.outline, 900)}`);
  else if (story.proposal) out.push(`No story is adopted. Draft ${story.proposal.binding.revision} is waiting for your review, proposed and not adopted; it says: ${quoted(story.proposal.content.outline, 900)}`);
  else out.push(story.lapsed ? "No story is adopted now: an earlier adoption no longer counts." : "No story draft is written yet, so none is adopted.");
  const notes = [...input.awareness.fields.accepted.planning, ...input.awareness.fields.accepted.byAgent.planning].find(row => row.stage === "film-notes");
  use(E.planning, directorPlanningEntityId("film-notes", ""));
  out.push(notes ? `Film notes version ${notes.version} is accepted ${directorDecidedBy(notes.decidedBy)}${on(notes.decidedAt)}, ${notes.current ? "current" : "out of date"}.` : "No Film notes version is accepted.");
  return out;
}

/* ── everything decided ───────────────────────────────────────────────────────────────────────────────────────── */

/** EVERY DECISION THE FILM RECORDS, WITH ITS STANDING, from the turn's awareness contract. */
function summary(input: DirectorRecordsAnswerInput, use: Use, scope: DirectorDecisionRecallScope): string[] {
  const a = input.awareness.fields, accepted = a.accepted, rows: string[] = [];
  use(E.story);
  if (accepted.story) rows.push(`The story: draft ${accepted.story.revision ?? "?"} is adopted ${storyAdopter(input, accepted.story.messageId)}${on(accepted.story.adoptedAt)}, and it is the one in force.`);
  else if (accepted.storyLapsed) rows.push(`The story: an earlier adoption no longer counts (${accepted.storyLapsed}); no story is adopted now.`);
  else rows.push("The story: no draft is adopted.");
  if (a.proposals.story) rows.push(`Story draft ${a.proposals.story.revision} is waiting for your review: proposed, not adopted${a.proposals.story.stale ? ", and out of date" : ""}.`);
  const decided = [...accepted.planning, ...accepted.byAgent.planning];
  for (const row of decided) {
    use(E.planning, directorPlanningEntityId(row.stage, row.key));
    rows.push(`${row.name}: version ${row.version} accepted ${directorDecidedBy(row.decidedBy)}${on(row.decidedAt)}, ${row.current ? "current" : "out of date"}.`);
  }
  if (!decided.length) rows.push("No planning version is accepted.");
  if (a.proposals.planning.length) {
    for (const row of a.proposals.planning) use(E.planning, directorPlanningEntityId(row.stage, row.key));
    rows.push(`Waiting for your review, proposed and not accepted: ${list(a.proposals.planning.map(row => `${row.name} version ${row.version}${row.stale ? " (out of date)" : ""}`))}.`);
  }
  const replaced = a.superseded.planning.reduce((sum, row) => sum + row.superseded + row.rejected, 0);
  if (replaced) rows.push(`${count(replaced, "earlier version")} ${replaced === 1 ? "was" : "were"} replaced or set aside: history, not current.`);
  if (accepted.board) {
    use(E.board, "board");
    const board = accepted.board;
    rows.push(!board.approved ? `The board: not approved${board.stale ? "; an earlier approval is out of date" : ""}.`
      : `The board: approved ${board.byArtist ? "by you" : board.by === null ? "(who approved it is not recorded)" : directorDecidedBy(accepted.byAgent.board && board.by === "artist" ? "agent" : board.by)}${on(board.at)}${board.stale ? ", out of date" : ", current"}.`);
  }
  const saved = [[accepted.stillDirections, "opening instruction"], [accepted.motionInstructions, "motion instruction"]] as const;
  use(E.instructions, "still-directions"); use(E.instructions, "motion-instructions");
  const savedWords = saved.filter(([ranged]) => ranged.count.n).map(([ranged, what]) => `${count(ranged.count.n, `Shot`)} with a saved ${what} (${ranged.shots})`);
  if (savedWords.length) {
    /* Out of date by the owner's check (`directionStanding`), or not read: never said current then. */
    const stale = accepted.stillDirections.count.n ? staleDirections(input) : [];
    const standing = stale === null ? "; whether the opening instructions still stand was not read this turn"
      : stale.length ? `; ${count(stale.length, "opening instruction")} ${stale.length === 1 ? "is" : "are"} out of date (stale): Shot${stale.length === 1 ? "" : "s"} ${directorShotRanges(stale)}` : "";
    rows.push(`Saved on the Shots, and who saved them is not recorded: ${list(savedWords)}${standing}.`);
  }
  const v = accepted.verdicts;
  if (scope.verdictsAnswered) { /* the verdicts aspect beside this one gives them */ }
  else if (!v.read) { use(E.verdicts, input.awareness.projectId); rows.push(DIRECTOR_VERDICTS_UNREAD); }
  else {
    use(E.verdicts, input.awareness.projectId);
    const kept = [[v.stillsKept, "still"], [v.clipsKept, "clip"]] as const, back = [[v.stillsRejected, "still"], [v.clipsRejected, "clip"]] as const;
    const words = (set: typeof kept) => set.filter(([ranged]) => ranged.count.n).map(([ranged, one]) => `${count(ranged.count.n, one)} (Shot${ranged.count.n === 1 ? "" : "s"} ${ranged.shots})`);
    const keptWords = words(kept), backWords = words(back);
    rows.push(keptWords.length || backWords.length ? `Your verdicts on the current takes: ${[keptWords.length ? `kept ${list(keptWords)}` : "", backWords.length ? `sent back ${list(backWords)}` : ""].filter(Boolean).join("; ")}.`
      : "No verdict of yours is recorded on a current still or clip.");
  }
  if (accepted.byAgent.verdicts.n && !scope.verdictsAnswered) { use(E.verdictsByAgent, input.awareness.projectId); rows.push(`${count(accepted.byAgent.verdicts.n, "verdict")} recorded by the simulated filmmaker; none of them is yours.`); }
  const cut = accepted.cut;
  use(E.completion, input.awareness.projectId);
  const cutWords = [cut.releaseApproval === "approved" ? "the release is approved" : cut.releaseApproval === "rejected" ? "the release was rejected" : "",
    cut.masterApproved ? "the master is approved" : "", cut.filmComplete ? "the film is marked complete" : ""].filter(Boolean);
  if (cutWords.length) rows.push(`The cut: ${list(cutWords)}.`);
  return [`Decisions recorded in this film, each from its own record (who decided is said only where the record names them):\n${rows.map(row => `- ${row}`).join("\n")}`,
    "Replaced versions are history, not current. Ask about one step, the story or one Shot for its versions and the reasons its records hold."];
}
