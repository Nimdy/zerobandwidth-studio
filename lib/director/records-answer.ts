/**
 * RECORDS ANSWERS FROM AWARENESS (grounded-context milestone; the baseline blind grade of the frozen evaluation set on
 * deploy 203, 2026-11-25). The records path answered 23 of 50 cells with true replies to a DIFFERENT question: generic
 * status summaries that left out what changed between versions, a waiting or superseded draft, what is rendering or
 * queued now, the remaining steps in order, the Shots' labels and places, and an explicit correction of an earlier reply.
 *
 * This chooses which aspects of the film a records question asks about (from its words and the router's topics), and
 * answers those FIRST, from the turn's awareness contract (`awareness.ts`) and the same reading it was built from, before
 * the status the records answer already gives. It is deterministic and writes the text once, from the facts:
 *   - intent (the brief, the starting idea) is quoted only as the artist's intent, never as the film's state;
 *   - nothing here claims an action: it states what the records hold, and every acceptance, render, export and the
 *     marking of a film complete stays the artist's;
 *   - a time a job will finish is never given: no record holds one;
 *   - when the records were read and hold nothing that answers an aspect the question asks, the answer is DECLINED, and
 *     the turn falls through to the model path exactly as a non-records question does (`conversation-server.ts`), with
 *     the choice recorded in its provenance, and never as the first conversation's idea. A generic summary never stands
 *     in for it. An aspect whose records were not read is skipped (the status the records answer always gave says what
 *     was not read), and so is a correction when no earlier reply the question cites is contradicted.
 * A question that asks none of these aspects, or a piece that is not a Film, keeps the records answer it has always had,
 * byte for byte.
 *
 * Pure: no store, model, clock or tokenizer.
 */
import type { Project } from "@/lib/projects/types";
import type { PlanningStageKeyRow } from "@/lib/api-client";
import type { DirectorConversationMessage, DirectorConversationSnapshot } from "./conversation-types";
import type { DirectorAwareness, DirectorAwarenessMedia, DirectorAwarenessRanged } from "./awareness";
import { directorNumberWords } from "./awareness";
import type { DirectorFactRequest, DirectorFacts } from "./project-facts";
import { directorFilmKeyState } from "./project-facts";
import { FILM_PATH, FILM_STAGE_WORDS, filmPlaceNames, filmStepWords, type FilmNextStepView } from "./film-next-step";
import { directorShotRanges } from "./shot-digest";
import { directorStaleClaimIssues, type DirectorRecordedClaims } from "./fact-claims";
import { directorOperationWithExample } from "./operation-catalogue";
import { DIRECTOR_STORY_ADOPT_PRESS } from "./story-adoption-words";
import { directorBriefDifferenceLine, directorFilmNow } from "./film-now";
import { planningStageName, planningStaleReasonWords } from "@/lib/projects/planning/planning-card-model";
import { capRevisionScope, planningRevisionScope, revisionNamesFromVersions, revisionPairOf, revisionPassOf, revisionScopeSentence, storyRevisionScope,
  type RevisionScope } from "@/lib/projects/planning/revision-scope";
import { filmCompletionOwnerWords } from "@/lib/projects/project-cut-state";
import { wordDiff } from "@/lib/text/word-diff";
import type { ArtistStage } from "@/lib/projects/artist-workspace-stage";
import { DIRECTOR_AWARENESS_ENTITY as E, directorPlanningEntityId, type DirectorAspectUses, type DirectorEvidenceUse } from "./evidence-view";
import { DIRECTOR_MEDIA_UNREAD, DIRECTOR_PROJECT_JOBS_UNREAD, DIRECTOR_VERDICTS_UNREAD } from "./project-facts";
import { directorDecisionEndingAsked, directorDecisionRecall, directorDecisionRecallAsked, directorDecisionTime } from "./decision-recall";
import { directorOperationAreaRows } from "./operation-areas";
import { directorChangeAnswer, directorLatestAnswer, directorPassesAnswer, directorRecordsHistoryAsked, directorReviewAnswer, directorTakesAnswer, directorVersionStanding, directorWithoutFilmName,
  DIRECTOR_RECORDS_HISTORY_ASPECTS, type DirectorHistoryPart, type DirectorShotTakesReader } from "./records-history";

/**
 * The aspects a records question can ask, in the order an answer gives them: a correction of an earlier reply first,
 * then what is live, then the film's own records.
 */
export const DIRECTOR_RECORDS_ASPECTS = Object.freeze(["correction", "running", "decisions", "versions", "passes", "takes", "review", "latest", "change", "verdicts", "generated", "continuity", "film", "steps"] as const);
export type DirectorRecordsAspect = typeof DIRECTOR_RECORDS_ASPECTS[number];

/* ── which aspects a question asks ─────────────────────────────────────────────────────────────────────────────── */

/** The question names an earlier reply of the Director's ("you said", "earlier you told me", "your last answer"). */
const CITES_REPLY = /\b(?:you\s+(?:said|told\s+me|mentioned|claimed|wrote|answered|replied)|(?:earlier|before|last\s+time),?\s+you\s+(?:said|told|wrote|claimed|mentioned)|your\s+(?:earlier|last|previous|first)\s+(?:reply|answer|message)|you(?:['’]d|\s+had)\s+(?:said|told))\b/i;
/** What is running, queued or waiting, or when it ends; "now" alone asks it only with work in the question ("anything … now"). */
const RUNNING = /\b(?:running|queued|in\s+progress|working\s+on|anything\b[^?.!]{0,20}\bworking|being\s+(?:written|made|drawn|rendered|read|planned)|renders?|rendering|how\s+long\s+until|when\s+will\b[^?.!]{0,40}\b(?:done|finished|ready)|waiting\s+(?:for|on)|held\s+up|while\s+(?:the|it|shot|my)\b)/i;
const NOW = /\b(?:right\s+now|at\s+the\s+moment|currently)\b/i, ACTIVITY = /\b(?:anything|happening|going\s+on|busy|doing)\b/i;
/** The time a job ends. */
const WHEN = /\b(?:how\s+long|when\s+will|until|finish\s+time|how\s+much\s+longer)\b/i;
/** The remaining steps: what is left, what comes next, what must happen before something. */
const STEPS = /\b(?:all\s+the\s+steps|steps?\b[^?.!]{0,40}\b(?:from\s+here|left|remaining|to\s+(?:a\s+|the\s+)?finish\w*|in\s+order)|what\s+(?:do|must|should)\s+I\s+(?:still\s+)?(?:have\s+to\s+|need\s+to\s+)?do|(?:still|yet)\s+(?:have|need)\s+to\s+do|before\s+I\s+can|what\s+(?:happens|comes)\s+next|left\s+to\s+do|remaining\s+(?:steps|work|stages)|can\s+I\s+(?:start|begin|move\s+on)|should\s+I\s+start)\b/i;
/** Versions, drafts and decisions on the story or a planning step. */
const VERSIONS = /\b(?:versions?|drafts?|what\s+(?:has\s+)?changed|chang(?:ed|es)\s+between|differen(?:t|ce)|first\s+idea|fresh\s+take|newer|replaced|superseded|set\s+aside|in\s+the\s+end|since|adopt\w*|accept\w*|cho(?:se|sen|ose)|picked|using|in\s+use|based\s+on|happened\s+in\s+planning|(?:first|earlier|original|previous)\s+(?:few\s+)?(?:\w+\s+)?(?:versions?|drafts?|rounds?|options?|ones?|lists?|pass(?:es)?|proposals?|pitch(?:es)?|looks?|takes?)|rounds?|options?|stick|stuck|kept|keep\w*|ended\s+up|final|reject\w*|turned\s+down|knock\w*\s+back|throw\w*\s+out|thrown\s+out|bin(?:ned)?|rewr\w*|which\s+one|signed\s+off|okay(?:ed)?|ok(?:ay)?'?d|yes)\b/i;
/** What a question about versions says it is about: the story, or a planning step by its card's words. */
const HAND_SUBJECTS: readonly (readonly [string, RegExp])[] = [
  ["story", /\b(?:story|stories|fresh\s+take|first\s+idea|adopt\w*)\b/i],
  ["film-notes", /\b(?:film\s+notes|notes|story\s+breakdown)\b/i],
  ["film-look", /\b(?:looks?|pitch(?:es)?|directions?)\b/i],
  ["film-design-style", /\bvisual\s+style\b/i],
  ["film-design-presence", /\bcast\b/i],
  ["film-design-place", /\bplaces?\b/i],
  ["film-design-props", /\bprops\b/i],
  ["film-design-angles", /\b(?:locations\s+plan|angles|views)\b/i],
  ["film-scenes", /\b(?:scene\s+timing|scenes)\b/i],
  ["film-blocking", /\bblocking\b/i],
  /* The shot plan by its versions: "the newest version of the shots", "the shots version" (round 2, S3 RT25); "the shots" alone are the media. */
  ["film-shots", /\bshot\s+list\b|\b(?:versions?|drafts?|revisions?)\s+of\s+the\s+(?:film\s+)?shots\b|\b(?:film\s+)?shots\s+(?:versions?|drafts?)\b|\bfilm\s+shots\b/i],
];
/**
 * A STEP BY THE PRODUCT'S OWN NAMES FOR IT (round 2, B4 ap-1/ap-3/su-1): the planning card's name (`planningStageName`:
 * "Film style lock", "Film scene timing") and the Film card's (`FILM_STAGE_WORDS`: "Visual style", "Scene timing"), each
 * with or without "Film", and the head noun of a two-word name when it names nothing else ("style", "scene"). A name
 * that is a media noun ("Film shots" → "shots") keeps its full name only.
 */
const NAME_GENERIC = new Set(["film", "three", "visual", "list", "lock", "timing", "plan", "breakdown", "shots", "shot", "story", "locations", "notes", "pitches", "looks", "cast", "places", "props", "blocking"]);
const MEDIA_NOUNS = new Set(["shots", "shot", "stills", "clips", "takes", "pictures"]);
const regexWords = (name: string) => name.toLowerCase().trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
function registrySubjects(): readonly (readonly [string, RegExp])[] {
  return Object.keys(FILM_STAGE_WORDS).map(stage => {
    const names = new Set<string>();
    for (const name of [planningStageName(stage), FILM_STAGE_WORDS[stage]?.name ?? ""].filter(Boolean)) {
      names.add(name);
      const bare = name.replace(/^(?:three\s+)?film\s+/i, "");
      if (!MEDIA_NOUNS.has(bare.toLowerCase())) names.add(bare);
      const words = bare.toLowerCase().split(/\s+/);
      if (words.length === 2) for (const word of words) if (!NAME_GENERIC.has(word)) names.add(word);
    }
    const singular = (name: string) => regexWords(name).replace(/s$/, "s?");
    return [stage, new RegExp(`\\b(?:${[...names].map(name => `${singular(name)}s?`).join("|")})\\b`, "i")] as const;
  });
}
const SUBJECTS: readonly (readonly [string, RegExp])[] = [...HAND_SUBJECTS, ...registrySubjects()];
/** The Shots' verdicts: kept, approved or rejected. */
const VERDICT = /\b(?:approv\w*|kept|keep|verdicts?|rejected|sent\s+back)\b/i;
const MEDIA = /\b(?:shots?|stills?|clips?|pictures?|images?|takes?)\b/i;
/** What has been made, which Shot has it, and how a Shot gets its picture. */
const GENERATED = /\b(?:which\b[^?.!]{0,40}\b(?:has|have|got)\s+(?:a\s+|an\s+|its\s+|their\s+)?(?:still|clip|picture)|(?:been|was|were)\s+(?:made|rendered|drawn|generated|uploaded)|made\s+so\s+far|get\s+(?:their|its)\s+pictures?|how\s+many\s+(?:stills|clips|pictures)|has\s+a\s+still)\b/i;
/** The Shots in order: where things happen, the labels, what follows what. */
const CONTINUITY = /\b(?:where\s+(?:she|he|they|it)\s+(?:is|are|goes|go)|order\s+of\s+(?:the\s+)?(?:places|shots)|first\s+shot\s+to\s+the\s+last|which\s+shots?\b[^?.!]{0,30}\b(?:show|are\s+at|is\s+at|at\s+the|in\s+the|on\s+the)|labels?|follows?\s+on|in\s+this\s+order|hold\s+together)\b/i;
/** How the film is set up: what it is about, its length, its Shots. */
const FILM = /\b(?:set\s+up|what\s+is\s+(?:this|the|my)\s+film\s+about|about\s+now|how\s+long\s+is\s+(?:it|this\s+film|the\s+film)\s+meant|meant\s+to\s+be)\b/i;

/**
 * The aspects a records question asks, from its words and the router's topics, in answer order. Empty: the question
 * asks none of them, and its records answer is the one it has always had.
 */
export interface DirectorRecordsAspectsContext {
  /** The film's own name: never read as media ("On take 4, …" names the Film, not a Shot's take). */
  readonly projectName?: string | null;
  /** The film's place names (`filmPlaceNames` and the place keys' labels): a place named by its own name is a step named. */
  readonly placeNames?: readonly string[];
  /** The film's Shot labels: a Shot named by its label ("Her look", "Deeper into the Meadow") names a Shot, never a step or a place. */
  readonly shotLabels?: readonly string[];
}
/** The question without any Shot label it names whole: "Her look" is a Shot, not the film's look. */
export function directorWithoutShotLabels(text: string, labels: readonly string[]): string {
  let out = text;
  for (const label of [...new Set(labels.map(row => row.replace(/·.*$/, "").trim()).filter(row => row.split(/\s+/).length >= 2))].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`\\b${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "gi"), " ");
  }
  return out;
}
export function directorRecordsAspects(text: string, request: DirectorFactRequest, context: DirectorRecordsAspectsContext = {}): DirectorRecordsAspect[] {
  const topics = new Set(request.topics), asked = new Set<DirectorRecordsAspect>();
  if (CITES_REPLY.test(text)) asked.add("correction");
  /* A recall of decisions, a named Shot's decision, a decision's reason or the ending's (#290 P3, `decision-recall.ts`). */
  if (directorDecisionRecallAsked(text)) asked.add("decisions");
  if (RUNNING.test(text) || NOW.test(text) && (ACTIVITY.test(text) || topics.has("jobs"))) asked.add("running");
  const media = MEDIA.test(directorWithoutFilmName(text, context.projectName));
  const stepText = directorWithoutShotLabels(text, context.shotLabels ?? []), labelNamed = stepText !== text;
  const stepNamed = SUBJECTS.some(([, words]) => words.test(stepText)) || placesNamed(stepText, context.placeNames ?? [], context.projectName).length > 0;
  if (VERDICT.test(text) && media) asked.add("verdicts");
  else if (VERSIONS.test(stepText) && stepNamed || /\bhappened\s+in\s+planning\b/i.test(text)) asked.add("versions");
  /* The history (round 2): planning passes, a Shot's takes, the quality review, the latest recorded work. A Shot named
     by its label is a Shot's media ("How many goes did we have at Deeper into the Meadow"). */
  for (const aspect of directorRecordsHistoryAsked(labelNamed ? `${text} (shot)` : text, { projectName: context.projectName, stagesNamed: stepNamed })) asked.add(aspect);
  if (GENERATED.test(text)) asked.add("generated");
  if (CONTINUITY.test(text)) asked.add("continuity");
  if (FILM.test(text) || /\bbrief\s+says\b/i.test(text)) asked.add("film");
  if (STEPS.test(text)) asked.add("steps");
  return DIRECTOR_RECORDS_ASPECTS.filter(aspect => asked.has(aspect));
}

/* ── the answer ───────────────────────────────────────────────────────────────────────────────────────────────── */

type Message = Pick<DirectorConversationMessage, "id" | "role" | "text" | "conversation"> & { readonly ts?: string };
export interface DirectorRecordsAnswerInput {
  readonly text: string;
  readonly request: DirectorFactRequest;
  readonly awareness: DirectorAwareness;
  /** The facts the records answer read (`readDirectorFacts`), from the same reading as the contract. */
  readonly facts: DirectorFacts;
  /** The Film card's step, when the turn read it. */
  readonly filmStep: FilmNextStepView | null;
  /** The saved conversation before this message: the artist's turns, and the earlier replies a correction reads. */
  readonly history: readonly Message[];
  /** What an earlier reply's state claims are checked against (`directorRecordedClaims`); null when not read. */
  readonly recorded: DirectorRecordedClaims | null;
  /**
   * The aspects the turn's question route chose (`question-route.ts`, unit A), in place of the ones read from the words
   * here; absent when the route abstained or owns none of them, and the words choose as before.
   */
  readonly aspects?: readonly DirectorRecordsAspect[];
  /**
   * One Shot's take stack, read on demand (`readShotTakeRuns`, the GET …/takes owner) for the Shots a `takes` question
   * names; absent, the take history is said as not read. Null from it: that Shot's stack could not be read.
   */
  readonly takes?: DirectorShotTakesReader | null;
}
export type DirectorRecordsAnswer =
  | { readonly kind: "none" }
  /**
   * `asked`: every aspect the question asks; `aspects`: those answered (the rest were skipped). `unread`: an asked aspect
   * whose records were not read, with the sentence its owner says that in (the answer says it unless the status after
   * already does). `evidence`: what each answered or unread aspect read, by entity (#290 P2): the answer cites exactly those.
   */
  | { readonly kind: "answered"; readonly asked: readonly DirectorRecordsAspect[]; readonly aspects: readonly DirectorRecordsAspect[]; readonly paragraphs: readonly string[];
    readonly unread: readonly { readonly aspect: DirectorRecordsAspect; readonly paragraph: string }[]; readonly evidence: readonly DirectorAspectUses[] }
  | { readonly kind: "declined"; readonly aspects: readonly DirectorRecordsAspect[]; readonly reason: string };

/**
 * An aspect's part of the answer: its paragraphs; DECLINED, when the records were read and hold nothing that answers it
 * (the model then answers the question); SKIPPED, when nothing it asks applies (a correction nothing contradicts, a Film
 * with no card step), so the status answers it as before; or UNREAD, when the record it needs was not read: then the
 * answer says so in that record owner's own sentence, never a state in its place.
 */
type Part = { readonly ok: true; readonly paragraphs: readonly string[] } | { readonly ok: false; readonly reason: string } | { readonly ok: "skip" }
  | { readonly ok: "unread"; readonly paragraph: string };
const answered = (...paragraphs: (string | null | undefined | false)[]): Part => ({ ok: true, paragraphs: paragraphs.filter((row): row is string => !!row) });
const declined = (reason: string): Part => ({ ok: false, reason });
const SKIP: Part = { ok: "skip" };
const unreadPart = (paragraph: string): Part => ({ ok: "unread", paragraph });
/** What an aspect read, by entity (`DIRECTOR_AWARENESS_ENTITY`): every record of that kind, or the one with that id. */
type Use = (kind: string, id?: string) => void;

/**
 * THE ASKED ASPECTS, ANSWERED FIRST. An aspect the records were read for and cannot answer declines the whole answer,
 * named, and the model then reads the question whole; an aspect whose records were not read is left to the status after.
 */
export function directorRecordsAnswer(input: DirectorRecordsAnswerInput): DirectorRecordsAnswer {
  /* A Film's aspects: another piece's records answer is the one it has always had. */
  const asked = input.awareness.fields.film.isFilm ? aspectsAsked(input) : [];
  const aspects: DirectorRecordsAspect[] = [], paragraphs: string[] = [], unread: { aspect: DirectorRecordsAspect; paragraph: string }[] = [], evidence: DirectorAspectUses[] = [];
  for (const aspect of asked) {
    const uses: DirectorEvidenceUse[] = [];
    const part = ASPECTS[aspect](input, (kind, id) => { if (!uses.some(row => row.kind === kind && row.id === id)) uses.push(id === undefined ? { kind } : { kind, id }); });
    if (part.ok === false) return { kind: "declined", aspects: asked, reason: `${aspect}: ${part.reason}` };
    if (part.ok === "skip") continue;
    if (part.ok === "unread") { unread.push({ aspect, paragraph: part.paragraph }); evidence.push({ aspect, uses, unread: true }); continue; }
    aspects.push(aspect);
    paragraphs.push(...part.paragraphs);
    evidence.push({ aspect, uses });
  }
  return aspects.length || unread.length ? { kind: "answered", asked, aspects, paragraphs, unread, evidence } : { kind: "none" };
}

/** The context the words are read in: the film's own name and its places. */
const aspectsContext = (input: Pick<DirectorRecordsAnswerInput, "facts">): DirectorRecordsAspectsContext => ({ projectName: input.facts.project.name,
  placeNames: directorRecordsPlaceNames(input.facts.snapshot?.state), shotLabels: input.facts.project.shots.map(shot => shot.label ?? "") });
/** The words a step or a place is named in: without the Shot labels the question names. */
const stepWords = (input: DirectorRecordsAnswerInput) => directorWithoutShotLabels(input.text, input.facts.project.shots.map(shot => shot.label ?? ""));
/**
 * THE ASPECTS A TURN ANSWERS: the route's, when it chose them, with the history aspects the words ask beside them (round 2:
 * the route's table names none of them, as `decisions` was chosen by the words beside a routed label); else the words'.
 * The Shots' verdicts are left out when the only media word was the film's own name and a step's versions answer.
 */
function aspectsAsked(input: DirectorRecordsAnswerInput): DirectorRecordsAspect[] {
  const context = aspectsContext(input);
  const words = directorRecordsAspects(input.text, input.request, context);
  const chosen = new Set<DirectorRecordsAspect>(input.aspects ? [...input.aspects, ...words.filter(aspect => (DIRECTOR_RECORDS_HISTORY_ASPECTS as readonly string[]).includes(aspect))] : words);
  if (chosen.has("verdicts") && chosen.has("versions") && !MEDIA.test(directorWithoutFilmName(input.text, context.projectName)) && !/\b(?:story)?board\b/i.test(input.text)) chosen.delete("verdicts");
  return DIRECTOR_RECORDS_ASPECTS.filter(aspect => chosen.has(aspect));
}

/* ── small words ──────────────────────────────────────────────────────────────────────────────────────────────── */

const count = (n: number, one: string, many = `${one}s`) => `${n} (${directorNumberWords(n)}) ${n === 1 ? one : many}`;
const list = (items: readonly string[]) => items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const shotsWord = (ranged: DirectorAwarenessRanged) => `Shot${ranged.count.n === 1 ? "" : "s"} ${ranged.shots}`;
const clip = (text: string, max: number) => { const flat = text.replace(/\s+/g, " ").trim(); return flat.length > max ? `${flat.slice(0, max).replace(/\s+\S*$/, "")}…` : flat; };
const quoted = (text: string, max = 700) => `“${clip(text, max)}”`;
/** Quoted words closing a sentence: the period stays inside the quote when the words end on one. */
const quotedStop = (text: string, max = 700) => /[.!?…]$/.test(clip(text, max)) ? quoted(text, max) : `${quoted(text, max)}.`;
const stop = (text: string) => /[.!?…:]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
/** A recorded time, to the minute in UTC (round 2, B4 class 5: every key states the minute); the date alone when that is all the record holds. */
const date = (iso: string | null | undefined) => directorDecisionTime(iso) ?? (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null);
const film = (input: DirectorRecordsAnswerInput) => input.awareness.fields.film;
const shotsOf = (input: DirectorRecordsAnswerInput) => [...input.facts.project.shots].sort((a, b) => a.index - b.index);

type Snapshot = DirectorConversationSnapshot;
type Artifact = Snapshot["state"]["artifacts"][number];
type Stage = Snapshot["state"]["planningStages"][number];

/* ── correction ───────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * AN EARLIER REPLY THE RECORDS CONTRADICT, CORRECTED EXPLICITLY. Read with the checks the model's window already strips
 * stale claims with (`directorStaleClaimIssues`): a count of zero said in words, a look nobody recorded seeing, a
 * capability denied. Only a claim the question cites is corrected (it shares words with it), the most cited first, then
 * the newest; at most two. None cited, or nothing contradicted, the usual case for "as you said": SKIPPED, and the
 * question's other aspects answer it (review of 9f7daa01: a skipped correction declined a steps answer the records held,
 * and an uncited one opened an answer about the length with two corrections about stills).
 */
function correction(input: DirectorRecordsAnswerInput, use: Use): Part {
  if (!input.recorded) return SKIP;
  /* Every contradicted claim, newest reply first; the claims sharing the most words with the question lead. */
  const asked = new Set(stems(input.text));
  const found: { claim: string; reason: string; kind: string; at: string | null; order: number; score: number }[] = [];
  input.history.forEach((reply, order) => {
    if (reply.role !== "assistant" || !reply.text.trim()) return;
    for (const issue of directorStaleClaimIssues(reply.text, input.recorded!)) {
      const claim = issue.claim.replace(/^[\s>*#_\-→•·]+/, "").trim();
      if (!claim || found.some(row => row.claim === claim)) continue;
      found.push({ claim, reason: issue.reason, kind: issue.kind, at: date(reply.ts), order, score: stems(claim).filter(word => asked.has(word)).length });
    }
  });
  const cited = found.filter(row => row.score > 0).sort((a, b) => b.score - a.score || b.order - a.order);
  if (!cited.length) return SKIP;
  /* The record each correction rests on, by the check that found it: the stills and clips made, the pictures nobody
     recorded looking at, the catalogue that says what this conversation can do. */
  for (const row of cited.slice(0, 2)) {
    if (row.kind === "production-absent") use(E.media);
    else if (row.kind === "unseen-pixels") use(E.pixels);
    else if (row.kind === "capability-denial") use(E.catalogue);
  }
  return answered(...cited.slice(0, 2).map(row => `Correction: an earlier reply here${row.at ? ` (${row.at})` : ""} said ${quoted(row.claim, 240)}. That is not what the records hold. ${row.reason}`));
}
/** Words for matching, plural and possessive folded ("images" and "image" match); the words that cite a reply never count. */
const CITING = new Set(["you", "your", "said", "told", "earlier", "mentioned", "wrote", "claimed", "like", "right"]);
const stems = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 2 && !STOP.has(word) && !CITING.has(word)).map(word => word.replace(/(?:'s|s)$/, ""));

/* ── running ──────────────────────────────────────────────────────────────────────────────────────────────────── */

/** A job in words: whose and what it is, and its status. A stop the artist asked for is said with it. */
function jobWords(job: { readonly kind: string; readonly stage: string | null; readonly status: string; readonly stopRequested?: boolean }, shot: number | null): string {
  const what = job.kind === "planning" ? `the ${planningStageName(job.stage ?? "")} pass`
    : job.stage === "keyframe" ? `${shot !== null ? `Shot ${shot}'s` : "a"} still render` : job.stage === "clip" ? `${shot !== null ? `Shot ${shot}'s` : "a"} clip render`
    : `${shot !== null ? `Shot ${shot}'s ` : ""}${(job.stage ?? job.kind).replace(/[-_]+/g, " ")} job`;
  const status = job.status === "queued" ? "is queued" : job.status === "running" ? "is running" : `is ${job.status.replace(/[-_]+/g, " ")}`;
  return `${what} ${status}${job.stopRequested ? " (a stop was asked for it)" : ""}`;
}
/**
 * WHAT IS RUNNING OR QUEUED FOR THIS FILM NOW, AS OF ITS READ, WITH NO FINISH TIME (§4.4). The film's jobs come from the
 * contract's own reading; another project's work is said only from the turn's machine reading when that reading saw
 * some. A film with nothing running is never said to be a machine with nothing running.
 */
function running(input: DirectorRecordsAnswerInput, use: Use): Part {
  const field = input.awareness.fields.running, project = field.project;
  use(E.projectJobs, input.awareness.projectId);
  if (!project.read) return unreadPart(DIRECTOR_PROJECT_JOBS_UNREAD);
  const retrieval = input.facts.retrieval;
  const shotIndex = (id: string | null) => id ? input.facts.project.shots.find(shot => shot.id === id)?.index ?? null : null;
  const jobs = [...retrieval?.jobs ?? []].sort((a, b) => (a.status === "queued" ? 1 : 0) - (b.status === "queued" ? 1 : 0)
    || (shotIndex(a.shotId) ?? 0) - (shotIndex(b.shotId) ?? 0));
  const asOf = project.asOf ? ` (this film's records, read ${project.asOf} UTC)` : "";
  const out: string[] = [];
  if (!jobs.length) out.push(`Nothing of this film's is running or queued now${asOf}: no still or clip render and no planning pass.`);
  else {
    for (const job of jobs) use(E.job, job.runId);
    const rows = jobs.map(job => jobWords(job, shotIndex(job.shotId)));
    const absent = [...!jobs.some(job => job.kind !== "planning") ? ["no still or clip render"] : [], ...!jobs.some(job => job.kind === "planning") ? ["no planning pass"] : []];
    out.push(`Running or queued for this film now${asOf}: ${list(rows.map((row, at) => at ? row : `${row[0].toUpperCase()}${row.slice(1)}`))}. Nothing else of this film's is running or queued${absent.length ? `: ${list(absent)}` : ""}.`);
    out.push("No finish time is recorded for any of it, so none is given here.");
  }
  const holds = input.awareness.fields.failures.holds;
  for (const hold of holds) use(E.hold, hold.kind);
  if (holds.length) out.push(holds.map(hold => `${hold.kind === "passes-held" ? "Planning passes are held" : "A render is waiting for the planner"} (since ${date(hold.since) ?? hold.since}): ${stop(hold.message)}`).join(" "));
  const machine = field.machine;
  const others = machine && !machine.error ? machine.ledger.otherProjects + machine.planning.otherProjects : 0;
  if (machine && others) use(E.machine, "ledger");
  if (machine && others) out.push(`Other projects' work on this machine (read ${field.asOf} UTC): ${count(machine.ledger.otherProjects, "job")} on its job ledger and ${count(machine.planning.otherProjects, "planning pass", "planning passes")} queued or running.`);
  if (WHEN.test(input.text) && !jobs.length) out.push("No finish time is recorded, because nothing of this film's is running.");
  return answered(...out);
}

/* ── versions ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/** A version's change from the one it revised, in the scope owner's sentence and, when asked, its changed words. */
function changeWords(scope: RevisionScope, baseVersion: number, detail: boolean): string {
  const sentence = revisionScopeSentence(scope, baseVersion);
  if (!detail) return sentence;
  const lines: string[] = [];
  for (const unit of scope.units.slice(0, 4)) for (const change of unit.changes.slice(0, 3)) {
    const label = [unit.label, change.label].filter(Boolean).join(" · ");
    if (change.show === "words") {
      const diff = wordDiff(change.before ?? "", change.after ?? "");
      const runs = (op: "del" | "add") => diff.reduce<string[]>((rows, segment, at) => {
        if (segment.op !== op) return rows;
        if (at > 0 && diff[at - 1].op === op) rows[rows.length - 1] += ` ${segment.text}`; else rows.push(segment.text);
        return rows;
      }, []);
      const removed = runs("del"), added = runs("add");
      lines.push(`${label}: ${[removed.length ? `removed ${removed.slice(0, 3).map(row => quoted(row, 200)).join(", ")}` : "", added.length ? `added ${added.slice(0, 3).map(row => quoted(row, 200)).join(", ")}` : ""].filter(Boolean).join("; ") || "reworded"}`);
    } else if (change.show === "value") lines.push(`${label}: ${change.before ? quoted(change.before, 200) : "none"} → ${change.after ? quoted(change.after, 200) : "none"}`);
    /* A hidden field says only that it changed: said once, and only when nothing readable changed beside it. */
    else if (change.note && change.note !== "changed") lines.push(`${label}: ${change.note}`);
    else if (!unit.changes.some(other => other.show !== "changed") && !lines.includes(`${unit.label}: changed`)) lines.push(`${unit.label}: changed`);
  }
  return lines.length ? `${sentence}\n${lines.map(line => `- ${line}`).join("\n")}` : sentence;
}
/** Words a place's name shares with every question about places, never telling one place from another. */
const PLACE_GENERIC = new Set(["place", "places", "film", "version", "versions", "shot", "shots", "take", "the", "and", "with", "from", "this", "that", "which", "what", "accepted", "draft", "drafts"]);
const placeWords = (name: string) => name.toLowerCase().split(/[^a-z0-9']+/).filter(word => word.length > 3 && !PLACE_GENERIC.has(word));
/**
 * THE PLACES A QUESTION NAMES BY THEIR OWN NAMES (round 2, B4 rj-2/is-2/rp-1/ap-2): "the bridge", "the maple bridge", "the
 * cabin". The names sharing the most words with the question win; none when no name shares one.
 */
/**
 * A PLACE NAMED AS A RECORD, NOT AS A PLACE IN THE STORY (S3-RT04: "What changed on the road between the jetty and the bridge?"
 * is the film's world). The name counts only beside a word for the place's record: its versions, drafts, the place or
 * location itself, or a decision about it.
 */
const PLACE_AS_RECORD = /\b(?:versions?|drafts?|places?|locations?|accept\w*|approv\w*|signed\s+off|kept|keep\w*|reject\w*|turned\s+down|knock\w*\s+back|picked|cho(?:se|sen)|redone|redo)\b/i;
function placesNamed(text: string, names: readonly string[], projectName?: string | null): string[] {
  if (!PLACE_AS_RECORD.test(text)) return [];
  /* A word of the film's own name ("the Road film") names the film, never a place. */
  const film = new Set((projectName ?? "").toLowerCase().split(/[^a-z0-9']+/).map(word => word.replace(/s$/, "")));
  const asked = new Set(text.toLowerCase().split(/[^a-z0-9']+/).map(word => word.replace(/s$/, "")).filter(word => !film.has(word)));
  const scored = names.map(name => ({ name, score: placeWords(name).filter(word => asked.has(word.replace(/s$/, ""))).length })).filter(row => row.score > 0);
  const best = Math.max(0, ...scored.map(row => row.score));
  return scored.filter(row => row.score === best).map(row => row.name);
}
/** A place key's name, as the card shows it. */
function placeName(input: DirectorRecordsAnswerInput, key: PlanningStageKeyRow): string {
  return filmPlaceNames(input.facts.snapshot?.state)[key.key] ?? key.label ?? key.key;
}
/** The place keys the question names by name, or null when it names none (every key answers). */
function placeKeysAsked(input: DirectorRecordsAnswerInput, stage: Stage): ReadonlySet<string> | null {
  if (stage.stage !== "film-design-place") return null;
  const keys = stage.keys.filter(key => !key.orphaned), named = new Set(placesNamed(stepWords(input), keys.map(key => placeName(input, key)), input.facts.project.name));
  const chosen = keys.filter(key => named.has(placeName(input, key)));
  return chosen.length && chosen.length < keys.length ? new Set(chosen.map(key => key.key)) : null;
}
/** The film's place names as the records answer reads them, for choosing aspects. */
export function directorRecordsPlaceNames(state: DirectorConversationSnapshot["state"] | null | undefined): string[] {
  const names = filmPlaceNames(state);
  const keys = state?.planningStages.find(stage => stage.stage === "film-design-place")?.keys ?? [];
  return [...new Set([...Object.values(names), ...keys.map(key => names[key.key] ?? key.label ?? "").filter(Boolean)])];
}
/** The planning stages the question names, in the stage table's order; every stage with a version when it names none. */
function stagesAsked(text: string, stages: readonly Stage[], artifacts: readonly Artifact[], placeNames: readonly string[] = [], projectName?: string | null): Stage[] {
  const named = new Set(SUBJECTS.filter(([, words]) => words.test(text)).map(([stage]) => stage));
  if (placesNamed(text, placeNames, projectName).length) named.add("film-design-place");
  const planning = /\b(?:planning|everything|all)\b/i.test(text);
  return stages.filter(stage => stage.applicable !== false && (named.has(stage.stage) || planning && artifacts.some(row => row.kind === stage.kind)));
}
/**
 * ONE PLANNING KEY'S VERSIONS, NEWEST DECISION FIRST: the accepted version and whether it is current, a newer draft
 * waiting, the earlier versions superseded or set aside, and what each revision changed (the scope owner's sentence,
 * with the changed words when the question asks what changed).
 */
function keyVersions(input: DirectorRecordsAnswerInput, stage: Stage, key: PlanningStageKeyRow, own: readonly Artifact[], detail: boolean, use: Use): string {
  use(E.planning, directorPlanningEntityId(stage.stage, key.key));
  const name = `${planningStageName(stage.stage)}${key.key ? ` (${filmPlaceNames(input.facts.snapshot?.state)[key.key] ?? key.label ?? key.key})` : ""}`;
  const versions = own.filter(row => row.kind === stage.kind && row.key === key.key).sort((a, b) => b.version - a.version);
  if (!versions.length) return `${name}: no version yet; ${keyState(input, key)}.`;
  const names = revisionNamesFromVersions(own);
  /* What a version changed from the one it revised, and the correction's own words when the artist asked for it. */
  const revised = (row: Artifact): string | null => {
    const pair = revisionPairOf(row, own);
    if (!pair) return null;
    const note = key.jobs.find(job => job.artifactId === row.id)?.note?.trim() || null;
    let change: string | null = null;
    try {
      change = changeWords(capRevisionScope(planningRevisionScope(stage.stage, pair.base.content, row.content,
        { pass: revisionPassOf(pair.how), names, note, findings: pair.base.findings })), pair.base.version, detail);
    } catch { change = null; }
    return [`Version ${row.version} against version ${pair.base.version}:`, note ? `it was written from a correction that asked: ${quotedStop(note, 300)}` : "", change ?? ""].filter(Boolean).join(" ");
  };
  const accepted = versions.find(row => row.status === "accepted") ?? null;
  const parts: string[] = [], changes: string[] = [];
  if (accepted) {
    const by = accepted.decidedBy && accepted.decidedBy !== "artist" ? `, decided by ${accepted.decidedBy}, not by you` : "";
    const chosen = stage.stage === "film-look" && key.chosen ? ` (look ${key.chosen}${pitchTitle(input, key.chosen)})` : "";
    const stale = key.stale ? `, and it is out of date: ${key.staleReasons.map(planningStaleReasonWords).join("; ") || "its inputs changed"}` : ", and it is current";
    parts.push(`version ${accepted.version}${chosen} is accepted${by}${date(accepted.decidedAt) ? ` (${date(accepted.decidedAt)})` : ""}${stale}.`);
    const change = revised(accepted);
    if (change) changes.push(change);
  } else parts.push("no version is accepted.");
  for (const draft of versions.filter(row => row.status === "draft" && (!accepted || row.version > accepted.version))) {
    parts.push(`Version ${draft.version} is a draft waiting for your review${draft.stale ? "; it is out of date" : ""}.`);
    const change = revised(draft);
    if (change) changes.push(change);
  }
  /* EVERY VERSION, OLDEST FIRST, WITH ITS STANDING (round 2, B4 class 5): "versions 1 and 2 stayed unaccepted drafts" must
     be sayable, so a draft older than the accepted version is listed too, with who wrote it, when, and the artist's words
     its pass carried when it carried any; a reason no record holds is never given. */
  const listed = [...versions].sort((a, b) => a.version - b.version);
  const shown = listed.length > 8 ? listed.slice(-8) : listed;
  const origin = (row: Artifact) => row.origin === "artist-edit" ? "your own edit" : row.origin === "brain" ? "the Planner's draft" : row.origin ? `written by ${String(row.origin).replace(/[-_]+/g, " ")}` : "who wrote it is not recorded";
  /* The guidance a version's pass carried is its only recorded reason; who typed it is not on the job, so it is never said
     to be the artist's. The accepted version and a waiting draft say theirs in their change line below. */
  const versionLine = (row: Artifact) => {
    const job = key.jobs.find(entry => entry.artifactId === row.id), note = row === accepted || row.status === "draft" && (!accepted || row.version > accepted.version) ? null : job?.note?.trim();
    return `version ${row.version} (${origin(row)}${date(row.createdAt) ? `, ${date(row.createdAt)}` : ""}): ${directorVersionStanding(row, own)}${note ? `; its pass carried the ${job?.baseArtifactId ? "correction" : "guidance"} ${quoted(note, 160)}${date(job!.createdAt) ? ` (recorded ${date(job!.createdAt)})` : ""}` : ""}.`;
  };
  if (listed.length > 1 || !accepted) parts.push(`Every version, oldest first${listed.length > shown.length ? ` (the last ${shown.length} of ${listed.length})` : ""}:\n${shown.map(row => `- ${versionLine(row)}`).join("\n")}`);
  if (key.jobs.some(job => job.status === "running" || job.status === "queued")) {
    for (const job of key.jobs) if (job.status === "running" || job.status === "queued") use(E.job, job.id);
    parts.push("A new version is being written now.");
  }
  return [`${name}: ${parts.join(" ")}`, ...changes].join("\n");
}

/** A planning key's state in short words: being written, out of date, a draft waiting, failed, ready or waiting on earlier steps. */
function keyState(input: DirectorRecordsAnswerInput, key: PlanningStageKeyRow): string {
  const artifacts = input.facts.snapshot?.state.artifacts ?? [];
  if (key.jobs.some(job => job.status === "running" || job.status === "queued")) return "being written now";
  const draft = artifacts.filter(row => row.status === "draft" && !row.stale && key.draftIds.includes(row.id)).sort((a, b) => b.version - a.version)[0];
  const waiting = draft && (key.acceptedVersion === null || draft.version > key.acceptedVersion) ? `draft version ${draft.version} is waiting for your review` : null;
  if (key.acceptedId && key.stale) return `accepted version ${key.acceptedVersion ?? "?"} is out of date (${key.staleReasons.map(planningStaleReasonWords).join("; ") || "its inputs changed"})${waiting ? `, and ${waiting}` : ""}`;
  if (key.acceptedId) return `accepted version ${key.acceptedVersion ?? "?"}, current${waiting ? `; ${waiting}` : ""}`;
  if (waiting) return waiting;
  if (key.status === "failed") return "its last pass failed";
  if (key.status === "waiting-upstream") return "waiting for earlier steps";
  if (key.status === "ready") return "ready to run";
  return directorFilmKeyState(input.facts, key);
}
function pitchTitle(input: DirectorRecordsAnswerInput, letter: string): string {
  const pitch = input.facts.pitches.find(row => row.letter === letter);
  return pitch ? `, “${pitch.title}”` : "";
}
/** How a story is adopted, from the story card's own press: the adopt is bound to one exact draft. */
const DIRECTOR_STORY_ADOPT_WORDS = `Adopting is bound to one exact draft: the draft's own “${DIRECTOR_STORY_ADOPT_PRESS}” press adopts it.`;
/** An artist turn's words and the plain recorded reply that followed it: a command the conversation did not carry out. */
function refusedDecisions(history: readonly Message[], words: RegExp): { readonly asked: string; readonly reply: string; readonly at: string | null }[] {
  const out: { asked: string; reply: string; at: string | null }[] = [];
  history.forEach((row, at) => {
    const next = history[at + 1];
    const plain = next?.role === "assistant" && next.conversation?.source === "system" && Object.keys(next.conversation).every(field => field === "kind" || field === "source");
    if (row.role === "user" && words.test(row.text) && plain) out.push({ asked: row.text, reply: next.text, at: date(next.ts) });
  });
  return out;
}
/**
 * THE STORY'S DRAFTS AND ITS ADOPTION: every draft by number, which one is adopted and when, which is waiting, which
 * were never adopted, an adoption that lapsed, and an adopt the artist typed that the conversation refused, in the
 * recorded reply's own words. The starting idea is quoted as the artist's intent only.
 */
function storyVersions(input: DirectorRecordsAnswerInput, detail: boolean, use: Use): string[] {
  use(E.story);
  const story = input.facts.snapshot?.state.story;
  if (!story) return ["Story: its drafts and adoption were not read."];
  const drafts = new Map<number, { title: string; content: unknown; messageId: string }>();
  for (const row of input.history) {
    const proposal = row.role === "assistant" ? row.conversation?.story : undefined;
    if (proposal) drafts.set(proposal.binding.revision, { title: proposal.content.title, content: proposal.content, messageId: proposal.binding.messageId });
  }
  for (const proposal of [story.proposal, story.adoptedProposal]) if (proposal && !drafts.has(proposal.binding.revision)) {
    drafts.set(proposal.binding.revision, { title: proposal.content.title, content: proposal.content, messageId: proposal.binding.messageId });
  }
  const adopted = story.adoption && story.adoptedProposal ? story.adoptedProposal : null;
  const waiting = story.proposal && story.proposal.binding.messageId !== adopted?.binding.messageId ? story.proposal : null;
  const out: string[] = [];
  const numbers = [...drafts.keys()].sort((a, b) => a - b);
  const titled = (revision: number) => `draft ${revision}${drafts.get(revision)?.title ? ` (“${drafts.get(revision)!.title}”)` : ""}`;
  const lines: string[] = [];
  lines.push(numbers.length ? `${count(numbers.length, "story draft")} written: ${list(numbers.map(String))}.` : "No story draft is written yet.");
  if (adopted) lines.push(`${titled(adopted.binding.revision)[0].toUpperCase()}${titled(adopted.binding.revision).slice(1)} is the adopted story${date(input.facts.project.directorStoryAdoption?.adoptedAt) ? ` (adopted ${date(input.facts.project.directorStoryAdoption?.adoptedAt)})` : ""}; the film follows it.`);
  else if (story.lapsed) lines.push("No story is adopted now: an earlier adoption no longer counts.");
  else lines.push("No story is adopted.");
  if (waiting) lines.push(`${titled(waiting.binding.revision)[0].toUpperCase()}${titled(waiting.binding.revision).slice(1)} is waiting for your review; it is not adopted${story.stale ? ", and it is out of date" : ""}.`);
  const never = numbers.filter(revision => revision !== adopted?.binding.revision && revision !== waiting?.binding.revision);
  if (never.length) use(E.storyHistory);
  if (never.length) lines.push(`Never adopted: ${list(never.map(revision => `draft ${revision}`))}.`);
  out.push(`Story: ${lines.join(" ")}`);
  for (const refusal of refusedDecisions(input.history, /\badopt\w*\b/i)) {
    out.push(`You typed ${quoted(refusal.asked, 200)}${refusal.at ? ` (${refusal.at})` : ""}, and the recorded reply was ${quoted(refusal.reply, 300)} That reply adopted nothing.${adopted ? "" : " No adoption is recorded now."} ${DIRECTOR_STORY_ADOPT_WORDS}`);
  }
  if (detail) {
    /* Each adopted or waiting draft against the draft before it, by the scope owner; then the starting idea, the artist's intent. */
    for (const proposal of [adopted, waiting]) {
      const before = proposal ? drafts.get(Math.max(...numbers.filter(revision => revision < proposal.binding.revision), -1)) : undefined;
      if (!proposal || !before) continue;
      const previous = Math.max(...numbers.filter(revision => revision < proposal.binding.revision));
      try { out.push(`Draft ${proposal.binding.revision} against draft ${previous}: ${changeWords(capRevisionScope(storyRevisionScope(before.content, proposal.content)), previous, true)}`); } catch { /* unreadable drafts are not compared */ }
    }
    const idea = startingIdea(input, use);
    const current = adopted ?? waiting;
    if (idea) out.push(`Your starting idea, as you wrote it (your intent, not the film's state): ${quoted(idea)}`);
    if (current) out.push(`${adopted ? "The adopted story" : "The waiting draft"}, draft ${current.binding.revision}, says: ${quoted(current.content.outline)}`);
  }
  return out;
}
/** The artist's starting idea: the Start-page turn the contract names, else the project's brief. */
function startingIdea(input: DirectorRecordsAnswerInput, use: Use): string | null {
  const opening = input.awareness.fields.request.startingIdea;
  const row = opening ? input.history.find(message => message.id === opening.messageId) : null;
  if (row?.text.trim()) { use(E.artistTurn, row.id); return row.text.trim(); }
  if (input.facts.project.brief?.trim()) { use(E.brief, input.awareness.projectId); return input.facts.project.brief.trim(); }
  return null;
}
function versions(input: DirectorRecordsAnswerInput, use: Use): Part {
  const snapshot = input.facts.snapshot;
  /* Not read (or another project's): the story's record says unread, and the facts' own sentence says so. */
  if (!snapshot) { use(E.story); return unreadPart(input.facts.readError ?? "Planning, proofs and authorization records were not read."); }
  /* What changed is listed when the question asks for it; a story's texts are quoted only when it asks how they differ. */
  const detail = /\b(?:what\s+(?:has\s+)?changed|chang(?:ed|es)|differen(?:t|ce)|since|happened)\b/i.test(input.text);
  const story = /\b(?:story|stories|fresh\s+take|first\s+idea|adopt\w*)\b/i.test(input.text);
  const storyDetail = /\b(?:what\s+(?:has\s+)?changed|chang(?:ed|es)|differen(?:t|ce)|first\s+idea)\b/i.test(input.text);
  const own = snapshot.state.artifacts.filter(row => row.projectId === input.facts.project.id);
  const stages = stagesAsked(stepWords(input), snapshot.state.planningStages, own, directorRecordsPlaceNames(snapshot.state), input.facts.project.name);
  const out: string[] = [];
  if (story) out.push(...storyVersions(input, storyDetail, use));
  for (const stage of stages) {
    const narrowed = placeKeysAsked(input, stage);
    const keys = stage.keys.filter(key => !key.orphaned && (!narrowed || narrowed.has(key.key)));
    /* A place named only by its own name, with no version at all, is not what a versions question asked about. */
    if (stage.stage === "film-design-place" && narrowed && !SUBJECTS.some(([name, words]) => name === stage.stage && words.test(stepWords(input)))
      && !keys.some(key => own.some(row => row.kind === stage.kind && row.key === key.key))) continue;
    if (!keys.length) use(E.planningStage, stage.stage);
    out.push(...keys.length ? keys.map(key => keyVersions(input, stage, key, own, detail, use)) : [`${planningStageName(stage.stage)}: no version yet.`]);
  }
  /* The ending is no record of its own: the decisions aspect says where it is written (#290 P3), so this one has nothing to add. */
  if (!out.length && directorDecisionEndingAsked(input.text)) return SKIP;
  /* A decision asked about is the decisions aspect's to answer, or to say that nothing is recorded (V1 closeout, B3). */
  if (!out.length && aspectsAsked(input).includes("decisions")) return SKIP;
  /* The history aspects answer a question about passes, takes or the review that names no step's versions. */
  if (!out.length && aspectsAsked(input).some(aspect => (DIRECTOR_RECORDS_HISTORY_ASPECTS as readonly string[]).includes(aspect))) return SKIP;
  if (!out.length) return declined("the question names no story or planning step the records hold");
  return answered(...out);
}

/* ── decisions ────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * WHAT WAS DECIDED, RECALLED FROM ITS RECORDS (#290 P3): one Shot's decisions, a decision's recorded reason (or "no reason
 * is recorded"), every decision the film records, or where the ending is written (`decision-recall.ts`). Skipped when the
 * question names a step, the story or the media and asks no reason: `versions` and `verdicts` answer those, as before.
 */
function decisions(input: DirectorRecordsAnswerInput, use: Use): Part {
  const snapshot = input.facts.snapshot;
  const own = snapshot ? snapshot.state.artifacts.filter(row => row.projectId === input.facts.project.id) : [];
  const asked = aspectsAsked(input);
  const recalled = directorDecisionRecall(input, use, { stages: snapshot ? stagesAsked(stepWords(input), snapshot.state.planningStages, own, directorRecordsPlaceNames(snapshot.state), input.facts.project.name) : [], verdictsAnswered: asked.includes("verdicts"),
    versionsAsked: asked.includes("versions"), takesAnswered: asked.includes("takes") && !!input.takes });
  if (!recalled) return SKIP;
  if ("unread" in recalled) return unreadPart(recalled.unread);
  return recalled.paragraphs.length ? answered(...recalled.paragraphs) : SKIP;
}

/* ── verdicts ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/** WHAT THE ARTIST KEPT, APPROVED OR SENT BACK, from their own verdicts only; a simulated filmmaker's are named apart. */
function verdicts(input: DirectorRecordsAnswerInput, use: Use): Part {
  const field = input.awareness.fields.accepted, made = input.awareness.fields.generated;
  use(E.verdicts, input.awareness.projectId);
  if (!field.verdicts.read) return unreadPart(DIRECTOR_VERDICTS_UNREAD);
  const v = field.verdicts, out: string[] = [];
  const kept = v.stillsKept.count.n + v.clipsKept.count.n;
  if (!kept) use(E.media);
  out.push(kept ? `Kept by you: ${count(v.stillsKept.count.n, "still")}${v.stillsKept.count.n ? ` (${shotsWord(v.stillsKept)})` : ""} and ${count(v.clipsKept.count.n, "clip")}${v.clipsKept.count.n ? ` (${shotsWord(v.clipsKept)})` : ""}.`
    : `No Shot's still or clip is kept or approved by you: none of the ${count(made.stills.made.count.n, "still")} and ${count(made.clips.made.count.n, "clip")} made carries your verdict.`);
  if (v.stillsRejected.count.n || v.clipsRejected.count.n) out.push(`Sent back by you: ${count(v.stillsRejected.count.n, "still")}${v.stillsRejected.count.n ? ` (${shotsWord(v.stillsRejected)})` : ""} and ${count(v.clipsRejected.count.n, "clip")}${v.clipsRejected.count.n ? ` (${shotsWord(v.clipsRejected)})` : ""}.`);
  if (field.byAgent.verdicts.n) use(E.verdictsByAgent, input.awareness.projectId);
  if (field.board) use(E.board, "board");
  if (field.byAgent.verdicts.n) out.push(`${count(field.byAgent.verdicts.n, "verdict")} recorded by the simulated filmmaker; none of them is yours.`);
  /* The board's approval with its time (round 2, B4 is-4: "You approved the board." with no time). */
  const boardAt = field.board?.at ? date(field.board.at) : null;
  if (field.board) out.push(field.board.byArtist ? `You approved the board${boardAt ? ` on ${boardAt}` : ""}${field.board.stale ? "; that approval is out of date" : ""}.` : field.board.approved ? `The board is approved${boardAt ? ` (${boardAt})` : ""}, but not by you.` : "The board is not approved.");
  return answered(...out);
}

/* ── generated ────────────────────────────────────────────────────────────────────────────────────────────────── */

function mediaWords(row: DirectorAwarenessMedia, total: number, one: string): string {
  if (!total) return `no ${one}s`;
  if (!row.made.count.n) return `none of the ${count(total, "Shot")} has a${/^[aeiou]/.test(one) ? "n" : ""} ${one}`;
  return `${row.made.count.n} of ${count(total, "Shot")} ${row.made.count.n === 1 ? "has" : "have"} one (${shotsWord(row.made)})${row.missing.count.n ? `; ${shotsWord(row.missing)} ${row.missing.count.n === 1 ? "has" : "have"} none` : ""}`;
}
/**
 * WHAT HAS BEEN MADE, BY SHOT, AND HOW IT WAS MADE: stills and clips made and missing, and how many are bound to a render
 * record here (the rest were uploaded, or their record does not match). How a Shot gets its picture, when asked, in the
 * catalogue's words.
 */
function generated(input: DirectorRecordsAnswerInput, use: Use): Part {
  const field = input.awareness.fields.generated, unbound = input.awareness.fields.unverified.unbound, total = field.shots.n;
  use(E.media);
  if (field.evidence === "unread" && !total) return unreadPart(DIRECTOR_MEDIA_UNREAD);
  if (!total) { use(E.film, input.awareness.projectId); return answered("No Shot is built yet, so no still or clip is made."); }
  const out = [`Stills: ${mediaWords(field.stills, total, "opening still")}. Clips: ${mediaWords(field.clips, total, "clip")}.`];
  const bound = (row: DirectorAwarenessMedia, ranged: DirectorAwarenessRanged, one: string) => !row.made.count.n ? null
    : ranged.count.n === row.made.count.n ? `None of the ${count(row.made.count.n, one)} is bound to a render record here: ${row.made.count.n === 1 ? "it was" : "they were"} uploaded, or ${row.made.count.n === 1 ? "its" : "their"} record does not match, so ${row.made.count.n === 1 ? "it was" : "they were"} not rendered from a Run of this film.`
    : `${count(row.bound.n, one)} ${row.bound.n === 1 ? "is" : "are"} bound to a render record${ranged.count.n ? `; ${shotsWord(ranged)} ${ranged.count.n === 1 ? "is" : "are"} not (uploaded, or the record does not match)` : ""}.`;
  if (field.evidence === "read") out.push(...[bound(field.stills, unbound.stills, "still"), bound(field.clips, unbound.clips, "clip")].filter((row): row is string => !!row));
  else if (field.evidence === "omitted") out.push("The files themselves were not identified in this reading, so whether they were rendered or uploaded is not said.");
  /* A saved master asked about as signed off or approved (round 2, B4 hc-2): its own record says whether it is. */
  const master = input.facts.project.finalCut;
  if (master && /\b(?:final|master|signed\s+off|sign\s+off|approv\w*)\b/i.test(input.text)) {
    use(E.cut, input.awareness.projectId);
    out.push(`A final cut file is saved (${master.ref.filename}, ${count(master.clipCount, "clip")}, made ${date(master.createdAt) ?? "at an unrecorded time"}): it is ${input.facts.project.finalCutApproved ? "approved" : "not approved"}; rendering or saving it approves nothing.`);
  }
  if (/\bhow\b/i.test(input.text)) {
    const directions = input.awareness.fields.accepted.stillDirections;
    use(E.instructions, "still-directions");
    use(E.catalogue, "catalogue:operations");
    out.push(`A Shot's opening still is rendered from its saved opening instruction, and only when you start it: ${(["preview-still-direction", "save-still-direction"] as const).map(directorOperationWithExample).join("; ")}; then its render, which you authorize. ${directions.count.n ? `${count(directions.count.n, "Shot")} ${directions.count.n === 1 ? "has" : "have"} a saved opening instruction (${shotsWord(directions)}).` : "No Shot has a saved opening instruction yet."}`);
  }
  return answered(...out);
}

/* ── continuity ───────────────────────────────────────────────────────────────────────────────────────────────── */

const STOP = new Set(["the", "a", "an", "of", "on", "in", "at", "to", "and", "her", "his", "their", "its", "she", "he", "they", "with", "by", "from", "over", "under", "into", "out", "for", "which", "where", "shot", "shots", "show", "shows", "does", "do", "is", "are"]);
const contentWords = (text: string, names: ReadonlySet<string>) => text.toLowerCase().split(/[^a-z0-9']+/).filter(word => word.length > 2 && !STOP.has(word) && !names.has(word));
/** A label as "Place: moment" when it carries a place before a colon; null otherwise. */
const placed = (label: string) => { const match = /^([^:]{2,60}):\s+(.+)$/.exec(label.trim()); return match ? { place: match[1].trim(), moment: match[2].trim() } : null; };
/**
 * THE SHOTS IN ORDER, AS THEIR LABELS GIVE THEM: the places in Shot order as runs, a place the order returns to, the same
 * moment's words under more than one place, and the Shots whose labels carry the words the question names. Only the
 * labels' words are read: the pictures are not, and whether the order works is the artist's judgment.
 */
function continuity(input: DirectorRecordsAnswerInput, use: Use): Part {
  /* The Shots' labels, as the project records them; the pictures are not read. */
  use(E.film, input.awareness.projectId);
  const shots = shotsOf(input);
  if (!shots.length) return answered("No Shot is built yet, so there are no labels or places in Shot order.");
  const rows = shots.map(shot => ({ index: shot.index, label: shot.label, ...placed(shot.label) ?? { place: null, moment: shot.label } }));
  const withPlace = rows.filter(row => row.place);
  const out: string[] = [];
  const people = new Set((input.facts.snapshot?.state.story?.adoptedProposal ?? input.facts.snapshot?.state.story?.proposal)?.content.characters.map(person => person.name.toLowerCase()) ?? []);
  const asked = new Set(contentWords(input.text, people));
  /* The Shots whose label's moment the question names, word for word (two words at least). */
  const moments = new Map<string, typeof rows>();
  for (const row of rows) moments.set(row.moment.toLowerCase(), [...moments.get(row.moment.toLowerCase()) ?? [], row]);
  /* Words most moments share (a character's name) say nothing about which moment is meant. */
  const shared = new Map<string, number>();
  for (const key of moments.keys()) for (const word of new Set(contentWords(key, people))) shared.set(word, (shared.get(word) ?? 0) + 1);
  const telling = (moment: string) => contentWords(moment, people).filter(word => moments.size < 3 || (shared.get(word) ?? 0) * 2 <= moments.size);
  const named = [...moments.values()].filter(group => { const words = telling(group[0].moment); return words.length >= 2 && words.every(word => asked.has(word)); });
  for (const group of named) out.push(`Shots whose labels name ${quoted(group[0].moment, 120)}: ${list(group.map(row => `Shot ${row.index}${row.place ? ` (the label gives ${row.place})` : ""}`))}.`);
  if (withPlace.length * 5 >= rows.length * 3) {
    const runs: { place: string; shots: number[] }[] = [];
    for (const row of rows) { const last = runs.at(-1); if (last && last.place === (row.place ?? "no place")) last.shots.push(row.index); else runs.push({ place: row.place ?? "no place", shots: [row.index] }); }
    out.push(`In Shot order, the labels give these places: ${runs.map(run => `${shotsWord({ count: { n: run.shots.length, words: "" }, shots: directorShotRanges(run.shots) })} ${run.place}`).join("; ")}.`);
    const returns = [...new Set(runs.map(run => run.place))].filter(place => runs.filter(run => run.place === place).length > 1);
    out.push(returns.length ? `The order returns to a place it left: ${list(returns.map(place => `${place} (${runs.filter(run => run.place === place).map(run => directorShotRanges(run.shots)).join(", then ")})`))}.`
      : `Each place is one unbroken run, in that order.`);
    const across = [...moments.values()].filter(group => new Set(group.map(row => row.place)).size > 1);
    if (across.length) out.push(`The same moment's words stand under more than one place in the labels:\n${across.slice(0, 10).map(group => `- ${quoted(group[0].moment, 120)}: ${group.map(row => `Shot ${row.index} (${row.place ?? "no place"})`).join(", ")}`).join("\n")}${across.length > 10 ? `\n- and ${across.length - 10} more moments` : ""}`);
  } else if (rows.length <= 12) out.push(`The Shots in order, by label: ${rows.map(row => `Shot ${row.index}, ${quoted(row.label, 80)}`).join("; ")}.`);
  else {
    const groups = [...moments.values()];
    out.push(`The Shots by label: ${groups.slice(0, 12).map(group => `${quoted(group[0].label, 80)} (${shotsWord({ count: { n: group.length, words: "" }, shots: directorShotRanges(group.map(row => row.index)) })})`).join("; ")}${groups.length > 12 ? `; and ${groups.length - 12} more labels` : ""}.`);
  }
  const places = film(input).places;
  if (film(input).isFilm && (!places || places.source !== "planned")) out.push("No place is designed in this film's planning records: the place names here are the labels' own words.");
  out.push("This reads the labels' words only; the pictures were not looked at, and whether the order works for the story is your judgment.");
  return answered(...out);
}

/* ── film ─────────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * THE FILM AS ITS RECORDS HOLD IT, APART FROM WHAT WAS ASKED FOR: the adopted story (or that none is), the Shots and their
 * total length against the saved target, the scenes, and the places the labels give. The brief is quoted only as the
 * artist's intent, with where its numbers differ from the film now.
 */
function filmSetup(input: DirectorRecordsAnswerInput, use: Use): Part {
  const field = film(input), story = input.facts.snapshot?.state.story, out: string[] = [];
  use(E.film, input.awareness.projectId);
  if (story) use(E.story);
  const adopted = story?.adoption && story.adoptedProposal ? story.adoptedProposal : null;
  if (adopted) out.push(`What the film follows now: the adopted story, draft ${adopted.binding.revision} (“${adopted.content.title}”), which says: ${quoted(adopted.content.outline, 500)}`);
  else if (story) out.push(`No story is adopted, so no story is what the film follows yet${story.proposal ? `; draft ${story.proposal.binding.revision} (“${story.proposal.content.title}”) is waiting for your review` : ""}.`);
  const shots = shotsOf(input);
  const durations = [...new Set(shots.map(shot => shot.durationSeconds ?? 0))];
  const target = field.targetSeconds === null ? "no target length is saved" : `the saved target length is ${clock(field.targetSeconds)} (${field.targetSeconds} seconds)`;
  out.push(shots.length ? `${count(shots.length, "Shot")} ${shots.length === 1 ? "is" : "are"} built${durations.length === 1 && durations[0] ? `, ${durations[0]} seconds each` : ""}: ${field.shotSeconds} seconds (${clock(field.shotSeconds)}) in all, and ${target}${field.targetSeconds !== null && field.shotSeconds && field.shotSeconds !== field.targetSeconds ? `, so the Shots run ${Math.abs(field.shotSeconds - field.targetSeconds)} seconds ${field.shotSeconds > field.targetSeconds ? "over" : "under"} it` : ""}.${field.scenes ? ` They are numbered in ${count(field.scenes.n, "scene")}.` : ""}`
    : `No Shot is built yet; ${target}.`);
  const places = shots.map(shot => placed(shot.label)?.place).filter((place): place is string => !!place);
  if (places.length * 5 >= shots.length * 3 && shots.length) {
    const order = [...new Set(places)];
    out.push(`The labels name ${count(order.length, "place")}: ${list(order.map(place => `${place} (${directorShotRanges(shots.filter(shot => placed(shot.label)?.place === place).map(shot => shot.index))})`))}.`);
  } else if (field.places) out.push(`Places in the records: ${list([...field.places.names])}.`);
  const idea = /\b(?:brief|first\s+idea|asked\s+for|meant)\b/i.test(input.text) ? startingIdea(input, use) : null;
  if (idea) {
    const difference = input.facts.project.brief?.trim() ? directorBriefDifferenceLine(directorFilmNow(input.facts.project, input.facts.snapshot)) : null;
    out.push(`What you asked for at the start, in your words (your intent, not the film's state): ${quoted(idea, 500)}${difference ? ` ${difference}` : ""}`);
  }
  return answered(...out);
}

/* ── steps ────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** The step a clause names, by its words; later steps are tried first, so "export the clips" is the Edit step. */
const STEP_WORDS: readonly (readonly [ArtistStage, RegExp])[] = [
  ["edit", /\b(?:export\w*|cut|edit\w*|finish\w*|complete\w*|master|release)\b/i],
  ["motion", /\b(?:clips?|motion|animat\w*|video|moving)\b/i],
  ["still", /\b(?:stills?|keyframes?|opening\s+(?:images?|pictures?)|pictures?|images?)\b/i],
  ["board", /\b(?:shot\s+list|board|scene\s+timing|blocking)\b/i],
  ["references", /\b(?:cast|places?|props|references|locations?)\b/i],
  ["look", /\b(?:looks?|style|pitch\w*)\b/i],
  ["brief", /\b(?:story|notes|brief)\b/i],
];
const stepOf = (text: string | undefined) => text ? STEP_WORDS.find(([, words]) => words.test(text))?.[0] ?? null : null;
const stepIndex = (tab: ArtistStage) => FILM_PATH.findIndex(row => row.tab === tab);
const stepName = (index: number) => `Step ${index + 1} of ${FILM_PATH.length} · ${FILM_PATH[index].name}`;

/** What is left in one of the seven steps, from its owner's records. */
function stepRemaining(input: DirectorRecordsAnswerInput, index: number, use: Use): string {
  const tab = FILM_PATH[index].tab, fields = input.awareness.fields, snapshot = input.facts.snapshot;
  const stages = (snapshot?.state.planningStages ?? []).filter(stage => stage.applicable !== false && FILM_STAGE_WORDS[stage.stage]?.tab === tab);
  const open = stages.flatMap(stage => {
    const keys = stage.keys.filter(key => !key.orphaned);
    if (!keys.length) { use(E.planningStage, stage.stage); return [{ name: planningStageName(stage.stage), state: "not planned yet" }]; }
    const left = keys.filter(key => !(key.acceptedId && !key.stale));
    for (const key of left) use(E.planning, directorPlanningEntityId(stage.stage, key.key));
    return left.map(key => ({ name: `${planningStageName(stage.stage)}${key.key ? ` (${filmPlaceNames(snapshot?.state)[key.key] ?? key.label ?? key.key})` : ""}`, state: keyState(input, key) }));
  });
  /* Neighbours in the same state are said once: "Film cast and Film props: waiting for earlier steps". */
  const planning = open.reduce<{ names: string[]; state: string }[]>((rows, row) => {
    const last = rows.at(-1);
    if (last && last.state === row.state) last.names.push(row.name); else rows.push({ names: [row.name], state: row.state });
    return rows;
  }, []).map(row => `${list(row.names)}: ${row.state}`);
  const total = fields.generated.shots.n;
  const parts: string[] = [];
  if (tab === "brief") {
    use(E.story);
    const story = fields.accepted.story;
    parts.push(story ? `the story is adopted (draft ${story.revision ?? "?"})` : fields.proposals.story ? `story draft ${fields.proposals.story.revision} is waiting for you to adopt it` : "a story to adopt: none is adopted yet");
  }
  parts.push(...planning);
  if (tab === "still") {
    use(E.media, "stills"); use(E.instructions, "still-directions");
    const undirected = input.facts.project.shots.filter(shot => !shot.stillDirection).map(shot => shot.index);
    parts.push(!total ? "no Shot is built yet, so no still can be made"
      : `${mediaWords(fields.generated.stills, total, "opening still")}${undirected.length ? `; ${undirected.length === total ? `no Shot has a saved opening instruction yet` : `Shot${undirected.length === 1 ? "" : "s"} ${directorShotRanges(undirected)} ${undirected.length === 1 ? "has" : "have"} no saved opening instruction yet`}` : ""}`);
  }
  if (tab === "motion") use(E.media, "clips");
  if (tab === "motion") parts.push(!total ? "no Shot is built yet, so no clip can be made" : mediaWords(fields.generated.clips, total, "clip"));
  if (tab === "edit") {
    use(E.cut, input.awareness.projectId); use(E.completion, input.awareness.projectId);
    const cut = fields.film.cut;
    parts.push(cut?.sequence ? `the Editor's cut is at revision ${cut.sequence.revision} with ${count(cut.sequence.exports.n, "export")}` : cut?.master ? "a master is saved" : "there is no cut yet: the clips are cut together in the Editor and exported from it");
    parts.push(fields.accepted.cut.filmComplete ? "you marked the film complete" : "the film is not marked complete");
  }
  if (!parts.length) return "nothing is recorded as left in it";
  return parts.join("; ");
}
/**
 * THE STEPS FROM HERE, IN ORDER, EACH WITH WHAT IS LEFT IN IT: from the Film card's own step (or from after the step a
 * hypothetical names, "once every shot has a clip"), through the step the question is about ("before I can export"),
 * or to the end. Every acceptance, render and export stays the artist's, and so does marking the film complete.
 */
function steps(input: DirectorRecordsAnswerInput, use: Use): Part {
  const step = input.filmStep;
  /* No card step (a finished film, or one whose card could not be read): the program's step, as the answer always said it. */
  if (!step) return SKIP;
  use(E.step, input.awareness.projectId);
  const current = Math.max(0, stepIndex(step.tab));
  const text = input.text;
  /* "Once every shot has a clip": what is left after that step. "When will …" asks a time, never this. */
  const once = /\b(?:once|after)\b([^,?.!]{0,60})/i.exec(text)?.[1];
  const target = /\b(?:before\s+I\s+can|can\s+I\s+(?:start|begin|move\s+on\s+to)|should\s+I\s+start(?:\s+by)?)\b([^?.!]{0,60})/i.exec(text)?.[1];
  const onceStep = stepOf(once), targetTab = stepOf(target) ?? (target !== undefined ? stepOf(text) : null);
  const from = onceStep && stepIndex(onceStep) >= current ? stepIndex(onceStep) + 1 : current;
  const until = targetTab ? stepIndex(targetTab) : FILM_PATH.length;
  const exportTarget = targetTab === "edit" && /\b(?:export|finish|complete|release)\w*\b/i.test(target ?? "");
  const out = [`Where the film is: ${filmStepWords(step)} — ${stop(step.title)}`];
  /* "Can I start X?": the answer the steps give, before them. */
  const canI = /\b(?:can|could|should)\s+I\s+(?:start|begin|move\s+on)\b/i.test(text);
  if (canI && targetTab && until > current) out.push(`Not yet: ${stepName(until)} comes after what is left before it, below.`);
  if (canI && targetTab && until === current) out.push(`${stepName(until)} is where the film is now.`);
  if (targetTab && until < current) {
    out.push(`${stepName(until)} is behind the film already: ${stepRemaining(input, until, use)}. The film is at ${stepName(current)}: ${stepRemaining(input, current, use)}.`);
  } else {
    const last = exportTarget ? until : until - 1;
    const rows: string[] = [];
    for (let index = from; index <= Math.min(last, FILM_PATH.length - 1); index++) rows.push(`${stepName(index)}${index === current ? " (where the film is now)" : ""}: ${stepRemaining(input, index, use)}.`);
    const lead = onceStep && from > current ? `Once that is done (${stepName(from - 1)}), what is left, in order:` : targetTab && !exportTarget ? `Before ${stepName(until)}, in order:` : "From here to a finished film, in order:";
    if (rows.length) out.push(`${lead}\n${rows.map(row => `- ${row}`).join("\n")}`);
    else if (targetTab && until === current) out.push(`That is the step the film is at now: ${stepRemaining(input, current, use)}.`);
    if (targetTab && !exportTarget && until < FILM_PATH.length && until > current) out.push(`Then ${stepName(until)}: ${stepRemaining(input, until, use)}.`);
    if (exportTarget) out.push("Exporting is part of the Edit step: a cut is made in the Editor first, and it is exported from there.");
  }
  out.push(`Every acceptance, render and export in these steps is yours to start; this reply starts none of them.${until >= stepIndex("edit") || exportTarget ? ` ${filmCompletionOwnerWords(input.facts.project)}` : ""}`);
  return answered(...out);
}

/* ── the history (round 2): planning passes, take stacks, the quality review, the latest work ─────────────────────── */

const historyPart = (part: DirectorHistoryPart): Part => part === null ? SKIP : "paragraphs" in part ? answered(...part.paragraphs) : "unread" in part ? unreadPart(part.unread) : declined(part.declined);
/** What a version changed from the one it revised, in the scope owner's sentence (the versions aspect's own reading). */
function revisionSentence(input: DirectorRecordsAnswerInput, stage: Stage, row: Artifact): string | null {
  const own = input.facts.snapshot?.state.artifacts.filter(entry => entry.projectId === input.facts.project.id) ?? [];
  const pair = revisionPairOf(row, own);
  if (!pair) return null;
  const note = stage.keys.flatMap(key => key.jobs).find(job => job.artifactId === row.id)?.note?.trim() || null;
  try {
    return revisionScopeSentence(capRevisionScope(planningRevisionScope(stage.stage, pair.base.content, row.content,
      { pass: revisionPassOf(pair.how), names: revisionNamesFromVersions(own), note, findings: pair.base.findings })), pair.base.version);
  } catch { return null; }
}
function passes(input: DirectorRecordsAnswerInput, use: Use): Part {
  const snapshot = input.facts.snapshot;
  const own = snapshot ? snapshot.state.artifacts.filter(row => row.projectId === input.facts.project.id) : [];
  const stages = snapshot ? stagesAsked(stepWords(input), snapshot.state.planningStages, own, directorRecordsPlaceNames(snapshot.state), input.facts.project.name).filter(stage => !/\b(?:planning|everything|all)\b/i.test(input.text) || SUBJECTS.some(([name, words]) => name === stage.stage && words.test(input.text))) : [];
  const keys = stages.length === 1 ? placeKeysAsked(input, stages[0]) : null;
  return historyPart(directorPassesAnswer(input, use, { stages, keys, revision: (stage, row) => revisionSentence(input, stage, row),
    placeName: key => filmPlaceNames(snapshot?.state)[key] ?? null }));
}
const takes = (input: DirectorRecordsAnswerInput, use: Use): Part => historyPart(directorTakesAnswer(input, input.takes, use));
const review = (input: DirectorRecordsAnswerInput, use: Use): Part => historyPart(directorReviewAnswer(input, use));
const latest = (input: DirectorRecordsAnswerInput, use: Use): Part => historyPart(directorLatestAnswer(input, use));
const change = (input: DirectorRecordsAnswerInput, use: Use): Part => historyPart(directorChangeAnswer(input, use,
  message => directorOperationAreaRows({ message, project: input.facts.project, current: input.filmStep?.tab ?? null })));

const ASPECTS: { readonly [A in DirectorRecordsAspect]: (input: DirectorRecordsAnswerInput, use: Use) => Part } = {
  correction, running, decisions, versions, passes, takes, review, latest, change, verdicts, generated, continuity, film: filmSetup, steps,
};
