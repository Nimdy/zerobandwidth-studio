/**
 * RECORDS HISTORY (V1 closeout round 2, builder MEMORY; diagnosis of protocol 6, B4 classes 3, 4 and 5).
 *
 * The records answer's aspects read the film as it is NOW. Half of B4 asked how it GOT there, and no aspect read it, so
 * those turns went to the model, which had no history either: 0 of 30 model answers were right. These four aspects read
 * the history from the owners that already hold it, on demand, and say it to the minute:
 *   - `passes`: the planning-job history, failed and superseded passes included (`PlanningJob` rows the turn's planning
 *     stage table already carries: status, error, note, the version it wrote, created/updated times);
 *   - `takes`: a Shot's take stack (`readShotTakeRuns`, the same read GET …/shots/:shotId/takes serves), only for the Shots
 *     the question names (or, when it names none, a bounded count over the film's Shots): every still and clip Run with its
 *     time, which still a clip was made from, and which take is current;
 *   - `review`: the movie quality review row the turn's reading carries (`state.qualityReview`): status, times, findings,
 *     where it stopped, and whether it belongs to earlier sources (stale). It is a model reading, never an approval;
 *   - `latest`: the latest recorded work by time, from the records that carry a time (conversation rows, the board's
 *     approval, the Editor's entries and exports, outfits, saved still instructions), after saying the Studio records
 *     no Director session, so "last session" is never invented.
 * When a record holds no value for what is asked (a reason for a redraw, a session), the answer says so and gives what
 * IS recorded (class 4). NO SECOND MEMORY: no store, ledger or index; every sentence reads an owner the turn already read
 * or the one bounded take-stack read. No model, no clock: a relative day ("yesterday") is answered with the dates.
 *
 * Pure except the injected take reader. Each record read is named to `use`, so the answer cites exactly those items of
 * the evidence contract (`evidence-view.ts`).
 */
import type { TakeStackRun } from "@/lib/projects/take-stack";
import type { Shot } from "@/lib/projects/types";
import type { DirectorConversationSnapshot } from "./conversation-types";
import type { DirectorRecordsAnswerInput } from "./records-answer";
import { directorNumberWords } from "./awareness";
import { directorDecidedBy, directorDecisionTime } from "./decision-recall";
import { DIRECTOR_AWARENESS_ENTITY as E } from "./evidence-view";
import { directorShotNumbersNamed } from "./shot-reference";
import { directorQualityIncompleteHeadline, directorQualityInspectedFrames } from "./quality-review-stop";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";

type Use = (kind: string, id?: string) => void;
type Stage = DirectorConversationSnapshot["state"]["planningStages"][number];
type Artifact = DirectorConversationSnapshot["state"]["artifacts"][number];
type Job = Stage["keys"][number]["jobs"][number];

/** At most this many Shots' take stacks are read for one answer when the question names none. */
export const DIRECTOR_TAKES_SHOTS_MAX = 60;
/** At most this many planning passes are listed in one answer; more are counted. */
export const DIRECTOR_PASSES_LISTED_MAX = 12;
/** At most this many latest records are listed. */
export const DIRECTOR_LATEST_LISTED_MAX = 6;

/* ── the film's own name is never a question's word ─────────────────────────────────────────────────────────────── */

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * THE QUESTION WITHOUT THE FILM'S OWN NAME. "On take 4, which round…" names the Film "Bandwidth: Four Seasons (take 4)",
 * not a take of a Shot; read as media, it chose the verdict counts and skipped the decision (B4 ap-1). The name and each
 * of its parts of two words or more are removed before the words are read for media.
 */
export function directorWithoutFilmName(text: string, projectName: string | null | undefined): string {
  if (!projectName?.trim()) return text;
  const parts = [projectName, ...projectName.split(/[():·—–]|\s-\s/)].map(part => part.trim()).filter(part => part.split(/\s+/).length >= 2 && part.length >= 5);
  let out = text;
  for (const part of [...new Set(parts)].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`\\b${escape(part).replace(/\s+/g, "\\s+")}\\b`, "gi"), " ");
  return out;
}

/* ── which history a question asks ──────────────────────────────────────────────────────────────────────────────── */

export const DIRECTOR_RECORDS_HISTORY_ASPECTS = Object.freeze(["passes", "takes", "review", "latest", "change"] as const);
export type DirectorRecordsHistoryAspect = typeof DIRECTOR_RECORDS_HISTORY_ASPECTS[number];

/** A Shot's media, as takes are made of it. */
const TAKE_MEDIA = /\b(?:stills?|clips?|pictures?|images?|videos?|keyframes?|takes?|animat\w*|shots?)\b/i;
/** A take made again, counted, or traced to what it was made from. */
const TAKE_HISTORY = /\b(?:re-?(?:do(?:ne)?|drawn?|draw|made|make|rendered?|shot|did|tried)|redo\w*|redrew|remade|again|how\s+many\s+(?:times|goes|attempts|tries|takes|stills|clips|pictures|versions)|goes|attempts|tries|earlier\s+(?:takes?|stills?|clips?|pictures?)|take\s+(?:stack|history)|(?:made|came|animated|rendered|drawn)\s+from|(?:before|after)\s+(?:the\s+)?(?:stills?|clips?|pictures?|video)\b|since\s+the\s+(?:video|clip|still|picture)|changed\s+since|(?:still|clip|picture|video)\s+(?:history|takes))\b/i;
/** The Planner's own work: a planning pass, or the Planner doing something. */
const PLANNER_WORK = /\bplanner\b[^?.!]{0,40}\b(?:did|do|does|ran|run|went|work|worked|wrote|tried|fail\w*|came\s+back)\b|\bplanning\s+(?:pass(?:es)?|jobs?|runs?|history)\b|\b(?:first|last|latest|earliest|previous)\s+(?:planning\s+)?pass\b|\bpass(?:es)?\s+(?:failed|ran|history)\b|\bplanner(?:['’]s)?\s+(?:pass(?:es)?|runs?|jobs?|history)\b|\b(?:history|list)\s+of\s+(?:the\s+)?(?:planner['’]s\s+|planning\s+)?pass(?:es)?\b/i;
/** A step's pass going wrong or coming back: asked with the step named. */
const PASS_TROUBLE = /\b(?:fail\w*|went\s+wrong|came\s+back|what\s+happened|errors?|retr(?:y|ied|ies)|broke|crash\w*)\b/i;
/** The movie quality review: by its own name, or a check of the whole movie. */
const REVIEW = /\bquality\s+(?:review|check|report|pass)s?\b|\b(?:review|check)\w*\b[^?.!]{0,30}\bwhole\s+(?:movie|film|cut)\b|\bwhole\s+(?:movie|film|cut)\b[^?.!]{0,30}\b(?:review|check)\w*|\b(?:movie|film)\s+(?:review|check)s?\b|\breview\s+of\s+the\s+(?:movie|film|cut)\b/i;
/** The latest work, or a session, a time of day or a "where we stopped". */
const LATEST = /\b(?:last|previous|our)\s+(?:session|sitting|visit|night)|\bsessions?\b|where\s+(?:we|I)\s+(?:left\s+off|stopped|got\s+to)|pick\s+(?:up|(?:that|it|this)\s+back\s+up)|earlier\s+today|yesterday|this\s+morning|last\s+night|last\s+time|(?:most\s+)?recent(?:ly)?\s+(?:work|thing|change|activity)|\b(?:most\s+)?recently\b|latest\s+(?:work|thing|change|activity)|what\s+did\s+(?:we|I)\s+(?:get\s+(?:through|done)|do|work\s+on)\b/i;

/* ── a fact asked, never advice or a judgment (recheck of ac9b9706) ─────────────────────────────────────────────── */

/** A modal: advice or a hypothetical asked ("should I redo it", "how many takes should it get", "would it help"). The closed class. */
const MODAL = /\b(?:should|shall|would|could|ought|might|must)\b|['’]d\s+(?:you|it)\b|\bhad\s+better\b/i;
/** The Director's own opinion asked for. */
const OPINION = /\b(?:do|did|does|would)\s+you\s+(?:\w+\s+)?(?:think|feel|reckon|recommend|suggest|prefer|advise|like|rate)\b|\byour\s+(?:opinion|view|take|verdict)\b/i;
/**
 * AN EVALUATION OR A COMPARISON (`question-route.ts` EVALUATION, the same rule): a value predicate ("any good", "worth",
 * "an improvement", "better", "the best", "too dark"). Its "works"/"working" are left out here: "when did the planner last
 * work on the notes" asks when work happened, not whether it works. A verdict the artist gave ("marked as good") is the
 * record itself (`MARKED_AS`), and a closing tag ("…, right?") asks to confirm, never to judge.
 */
const EVALUATIVE = /\b(?:right(?!\s+(?:now|away|after|before|here|there|then|at|on|up|back))|wrong|best|worst|better|worse|good|bad|strong(?:er|est)?|weak(?:er|est)?|enough|ideal|worth\w*|improv\w*|too\s+\w+)\b|\b(?:over|under)(?!all\b|lay|ride\b|head\b|line\b)[a-z]{2,}\b|\bor\s+(?:the|a|my|our|this|that)\s+(?:new|other|next|older|newer|earlier|later)\b/i;
/** Asking to confirm a fact, never to judge it: "…, right?", "is that right?", "was it correct?". */
const CONFIRM = /,\s*(?:right|correct|yes|no)\s*\?|\b(?:is|was|isn['’]t|wasn['’]t)\s+(?:that|this|it)\s+(?:right|correct|true)\b/gi;
const MARKED_AS = /\b(?:mark(?:ed)?|flag(?:ged)?|rate[ds]?|tag(?:ged)?|call(?:ed)?|label(?:l?ed)?)\s+(?:\w+\s+){0,3}?as\s+(?:the\s+|a\s+)?\w+/gi;
/**
 * WHETHER A MESSAGE ASKS A PAST OR PRESENT FACT: no clause asks advice (a modal), the Director's opinion, or an evaluation.
 * A history aspect answers only then; advice, a judgment or a recommendation is the Director's reasoning, whatever records it
 * names ("Should I redo shot 3's still again?", "Was the planner's last pass any good?", "What's the best way to pick up
 * from where we stopped?").
 */
/** An evaluation or the Director's opinion asked, modals aside (a records step question may ask "should I start…"). */
export function directorJudgmentAsked(text: string): boolean {
  const words = text.replace(MARKED_AS, " ").replace(CONFIRM, "?");
  return OPINION.test(words) || EVALUATIVE.test(words);
}
/** Advice asked by a modal ("what should we do differently", "would it help"). */
export function directorAdviceAsked(text: string): boolean {
  return MODAL.test(text.replace(MARKED_AS, " ").replace(CONFIRM, "?"));
}
/**
 * A RECORDED EVENT OR STANDING, as the predicate of a question (recheck of eea44ed1: the guard is inverted). The records hold
 * that something was made, drawn, rendered, accepted, kept, rejected, superseded, ran, failed, finished, changed, is current
 * or out of date, said or found, and what exists; they hold no "nailed", "paid off", "turned out", "step forward" or
 * "helpful". Gerunds are left out on purpose ("did redoing the still pay off" has no recorded predicate).
 */
const RECORD_PREDICATE = /\b(?:made|make|drawn|draw|drew|redrawn|redraw|redrew|rendered|render|animated|animate|redone|redo|redid|remade|remake|accepted|accept|approved|approve|adopted|adopt|kept|keep|picked|pick|chose|chosen|choose|rejected|reject|binned|bin|knock(?:ed)?\s+back|turned\s+down|turn\s+down|thrown?\s+out|threw\s+out|sent\s+back|set\s+aside|signed\s+off|sign\s+off|went\s+with|go\s+with|stick|stuck|superseded|replaced|current|stale|out\s+of\s+date|up\s+to\s+date|ran|run|running|queued|failed|fail|finished|finish|started|start|stopped|stop|completed|complete|done|wrote|written|write|saved|save|exported|export|changed|change|happened|happen|come\s+from|came\s+from|in\s+use|used|recorded|said|found|have|has|had|there|exist\w*|gone|lost|deleted|removed|missing|take|took|taken|came\s+out|come\s+out|my\s+yes|work(?:ed)?\s+on|left\s+off|stopped)\b/i;
/** The question heads that ask a fact of the records, at a clause's start (or after "Shot 9," / "Shot 2:"). */
const FACT_HEAD = /^(?:when|what\s+time|how\s+(?:many|often|long|much)|who)\b/i;
const RECORD_HEAD = /^(?:which|why|what|did|didn['’]t|was|wasn['’]t|were|has|hasn['’]t|have|haven['’]t|had|is|isn['’]t|are|does|do)\b/i;
const YES_NO_HEAD = /^(?:did|didn['’]t|was|wasn['’]t|were|has|hasn['’]t|have|haven['’]t|had|is|isn['’]t|are|does|do)\b/i;
const TELL_HEAD = /^(?:show|list|remind|tell\s+me|pick\s+(?:up|\w+\s+back\s+up)|go\s+over|walk\s+me\s+through|give\s+me)\b/i;
/** The clauses of a message, each from its head: sentences, then the part after a comma or colon that opens a question. */
function factClauses(text: string): string[] {
  const bare = (part: string) => part.trim().replace(/^(?:and|but|so|also|then|ok(?:ay)?|now)\b[,\s]*/i, "").trim();
  return text.split(/[?.!;]+/).map(bare).filter(Boolean).flatMap(part => {
    const asked = part.split(/[,:]\s*/).map(bare).filter(head => FACT_HEAD.test(head) || RECORD_HEAD.test(head) || TELL_HEAD.test(head));
    return asked.length ? asked : [part];
  });
}
/**
 * WHETHER A MESSAGE ASKS A PAST OR PRESENT FACT (the guard, inverted after the recheck of eea44ed1): a history aspect answers
 * ONLY an asked-fact shape: when / what time / how many / how often / how long / who; which, why, what or a yes/no question
 * whose predicate is a recorded event or standing ("which still was the clip made from", "did any pass fail", "what
 * happened", "is it still current"); show / list / remind me / pick up from where we stopped; or how to change something.
 * Everything else is the Director's reasoning: a modal (advice), the Director's opinion, an evaluation, or a yes/no question
 * whose predicate the records do not hold ("did the last pass nail the tone", "did redoing the still pay off", "how did the
 * last pass turn out", "is the latest still the strongest take").
 */
export function directorHistoryFactAsked(text: string): boolean {
  return directorQuestionShape(text) === "fact";
}
/**
 * THE QUESTION'S SHAPE: `fact` (an asked-fact shape, above), `judgment` (advice, opinion, an evaluation, or a yes/no
 * question whose predicate no record holds: "was last night's work a step forward?") or `none` (neither: a statement, a
 * where/how question).
 */
export function directorQuestionShape(text: string): "fact" | "judgment" | "none" {
  const words = text.replace(MARKED_AS, " ").replace(CONFIRM, "?");
  if (MODAL.test(words) || OPINION.test(words) || EVALUATIVE.test(words)) return "judgment";
  let fact = false;
  for (const clause of factClauses(words)) {
    const rest = clause.replace(RECORD_HEAD, "");
    if (FACT_HEAD.test(clause) || TELL_HEAD.test(clause) || HOW_CHANGE.test(clause)) { fact = true; continue; }
    if (/^what\s+(?:was|were|is)\s+the\s+(?:very\s+)?(?:first|last|latest|most\s+recent|current|newest)\b|^what\s+(?:did|have|has|had)\s+(?:we|i|you|it|she|he|they|the\s+[\w'’]+)\b/i.test(clause)) { fact = true; continue; }
    /* Where a take came from: "which still is its clip from". */
    if (/^which\b.*\bfrom$/i.test(clause)) { fact = true; continue; }
    if (RECORD_HEAD.test(clause) && RECORD_PREDICATE.test(rest)) { fact = true; continue; }
    /* A yes/no question whose predicate is not a recorded event or standing is a judgment, whatever else is asked. */
    if (YES_NO_HEAD.test(clause)) return "judgment";
  }
  return fact ? "fact" : "none";
}

/**
 * THE HISTORY ASPECTS A QUESTION ASKS, from its words: none unless it asks a fact (`directorHistoryFactAsked`). `stagesNamed`: the question names a planning step (the versions
 * aspect's own reading), so a step's pass that failed or came back is asked about.
 */
export function directorRecordsHistoryAsked(text: string, context: { readonly projectName?: string | null; readonly stagesNamed?: boolean } = {}): DirectorRecordsHistoryAspect[] {
  if (!directorHistoryFactAsked(text)) return [];
  const words = directorWithoutFilmName(text, context.projectName);
  const asked = new Set<DirectorRecordsHistoryAspect>();
  if (PLANNER_WORK.test(words) || context.stagesNamed && PASS_TROUBLE.test(words)) asked.add("passes");
  if (TAKE_MEDIA.test(words) && TAKE_HISTORY.test(words)) asked.add("takes");
  if (REVIEW.test(words)) asked.add("review");
  if (LATEST.test(words)) asked.add("latest");
  if (HOW_CHANGE.test(words)) asked.add("change");
  return DIRECTOR_RECORDS_HISTORY_ASPECTS.filter(aspect => asked.has(aspect));
}

/* ── small words ──────────────────────────────────────────────────────────────────────────────────────────────── */

const count = (n: number, one: string, many = `${one}s`) => `${n} (${directorNumberWords(n)}) ${n === 1 ? one : many}`;
const list = (items: readonly string[]) => items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const flat = (text: string, max: number) => { const one = text.replace(/\s+/g, " ").trim(); return one.length > max ? `${one.slice(0, max).replace(/\s+\S*$/, "")}…` : one; };
const quoted = (text: string, max = 300) => `“${flat(text, max)}”`;
const at = (iso: string | null | undefined) => directorDecisionTime(iso) ?? "an unrecorded time";
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];
const ordinal = (index: number) => ORDINALS[index] ?? `${index + 1}th`;
/** Times on one date said once: "on 2026-11-19 at 07:34, 11:12 and 11:24 UTC". */
function times(isos: readonly string[]): string {
  const rows = isos.map(iso => directorDecisionTime(iso)).filter((row): row is string => !!row);
  if (!rows.length) return "at unrecorded times";
  const byDate = new Map<string, string[]>();
  for (const row of rows) { const [date, clock] = row.split(" "); byDate.set(date, [...byDate.get(date) ?? [], clock]); }
  return list([...byDate].map(([date, clocks]) => `on ${date} at ${list(clocks)} UTC`));
}

/* ── takes ────────────────────────────────────────────────────────────────────────────────────────────────────── */

export type DirectorHistoryPart = { readonly paragraphs: readonly string[] } | { readonly unread: string } | { readonly declined: string } | null;

/** The words of a label a question must carry to name it: its own words, not the scene counter ("· 1 of 8"). */
const LABEL_STOP = new Set(["the", "and", "of", "a", "an", "in", "on", "at", "to", "her", "his", "their", "with", "from", "shot", "into", "over", "under"]);
const labelWords = (label: string) => label.replace(/·.*$/, "").toLowerCase().split(/[^a-z0-9']+/).filter(word => word.length > 2 && !LABEL_STOP.has(word));
/**
 * THE SHOTS A QUESTION NAMES: by number ("Shot 9"), or by its label's own words ("Deep Core, Onward", "the Summer Wheat
 * and Lake shot"). A label several Shots carry names every one of them, and the answer says so.
 */
export function directorShotsNamedInRecords(text: string, shots: readonly Shot[], projectName?: string | null): { readonly shots: readonly Shot[]; readonly shared: readonly { readonly label: string; readonly shots: readonly number[] }[] } {
  const words = directorWithoutFilmName(text, projectName);
  const numbers = directorShotNumbersNamed(words);
  const byNumber = numbers.map(n => shots.find(shot => shot.index === n)).filter((shot): shot is Shot => !!shot);
  if (byNumber.length) return { shots: byNumber, shared: [] };
  const asked = new Set(words.toLowerCase().split(/[^a-z0-9']+/));
  const groups = new Map<string, Shot[]>();
  for (const shot of shots) {
    const own = labelWords(shot.label ?? "");
    if (!own.length || !own.every(word => asked.has(word))) continue;
    const key = own.join(" ");
    groups.set(key, [...groups.get(key) ?? [], shot]);
  }
  /* The label with the most of the question's words wins: "Summer Wheat and Lake" over "Lake". */
  const best = [...groups.entries()].sort((a, b) => b[0].split(" ").length - a[0].split(" ").length)[0];
  if (!best) return { shots: [], shared: [] };
  const named = [...best[1]].sort((a, b) => a.index - b.index);
  return { shots: named, shared: named.length > 1 ? [{ label: flat(named[0].label, 120), shots: named.map(shot => shot.index) }] : [] };
}

/** The reader of one Shot's take stack (`readShotTakeRuns`); null when it could not be read. */
export type DirectorShotTakesReader = (shotId: string) => readonly TakeStackRun[] | null;

/** ONE SHOT'S TAKE HISTORY, oldest first, with which still each clip came from and which take is current. */
function shotTakeHistory(shot: Shot, runs: readonly TakeStackRun[], why: boolean, seeds = false): string {
  const byTime = (a: TakeStackRun, b: TakeStackRun) => a.createdAt.localeCompare(b.createdAt);
  const stills = runs.filter(run => run.kind === "still").sort(byTime), clips = runs.filter(run => run.kind === "clip").sort(byTime);
  const name = `Shot ${shot.index}${shot.label ? ` (“${flat(shot.label, 120)}”)` : ""}`;
  if (!stills.length && !clips.length) return `${name}: its take history holds no still or clip Run (a still or clip it has was uploaded or made before Runs were recorded).`;
  const made = (rows: readonly TakeStackRun[]) => rows.filter(run => run.status === "succeeded");
  const notMade = (rows: readonly TakeStackRun[], one: string) => {
    const other = rows.filter(run => run.status !== "succeeded");
    return other.length ? `; ${count(other.length, `other ${one} Run`)} did not finish (${list(other.map(run => `${run.status.replace(/[-_]+/g, " ")} ${at(run.createdAt)}${run.error ? `: ${quoted(run.error, 120)}` : ""}`))})` : "";
  };
  const okStills = made(stills), okClips = made(clips);
  const lines: string[] = [];
  lines.push(`${name}, its take history: ${count(okStills.length, "still Run")}${okStills.length ? ` (${times(okStills.map(run => run.createdAt))})` : ""}${notMade(stills, "still")}; ${count(okClips.length, "clip Run")}${okClips.length ? ` (${times(okClips.map(run => run.createdAt))})` : ""}${notMade(clips, "clip")}.`);
  const stillWords = (run: TakeStackRun) => { const index = okStills.indexOf(run); return `the ${index === okStills.length - 1 && okStills.length > 1 ? "newest" : ordinal(index)} still (${directorDecisionTime(run.createdAt) ?? "time not recorded"})`; };
  const lab = shot.keyframeLabOrigin && shot.keyframe && shot.keyframeLabOrigin.keyframe.filename === shot.keyframe.filename ? shot.keyframeLabOrigin : null;
  for (const [index, clip] of okClips.entries()) {
    const from = clip.fromStillSha256 ? okStills.find(run => run.sha256 === clip.fromStillSha256) ?? null : null;
    const before = okStills.filter(run => run.createdAt < clip.createdAt).length, after = okStills.length - before;
    const which = okClips.length > 1 ? `The ${ordinal(index)} clip Run (${directorDecisionTime(clip.createdAt) ?? "time not recorded"})` : `The clip Run (${directorDecisionTime(clip.createdAt) ?? "time not recorded"})`;
    const source = from ? `was made from ${stillWords(from)}` : lab && clip.fromStillSha256 === lab.sha256 ? "was made from the Lab still now on the Shot"
      : clip.fromStillSha256 ? "was made from a still that is not in this Shot's take history" : "does not record which still it was made from";
    lines.push(`${which} ${source}${okStills.length ? `; it came after ${count(before, "still Run")}${after ? ` and before ${before ? "the other " : ""}${count(after, "still Run")}` : ""}` : ""}.`);
  }
  /* What is current now: the Shot's own record names its still's and clip's Runs. */
  const current = okStills.find(run => run.runId === shot.keyframeRunId) ?? null;
  const currentClip = shot.clip ? okClips.find(run => run.runId === shot.clipRunId) ?? null : null;
  const now: string[] = [];
  if (current) now.push(`its current still is ${stillWords(current)}`);
  else if (lab) now.push(`its current still was not rendered in this film: it came from the Generation Lab (${lab.from.kind === "take-frame" ? `frame ${lab.from.frame}${lab.from.ptsSeconds !== null ? ` (about ${lab.from.ptsSeconds.toFixed(2)} s)` : ""} of a Lab take` : lab.from.kind === "lab-run-output" ? "a Lab Run's own picture" : "a picture in the Lab's inputs"}${lab.labRunId ? `, Lab Run ${lab.labRunId.slice(0, 8)}` : ""}), sent to the Shot ${at(lab.sentAt)}`);
  else if (shot.keyframe) now.push("its current still is not one of these Runs (uploaded or made outside them)");
  else now.push("it has no current still");
  if (currentClip) {
    const from = currentClip.fromStillSha256 && current?.sha256 === currentClip.fromStillSha256;
    now.push(`its current clip is the clip Run of ${directorDecisionTime(currentClip.createdAt) ?? "an unrecorded time"}${current ? from ? ", made from that current still" : ", made from an earlier still, not the current one" : ""}`);
  } else if (shot.clip) now.push("its current clip is not one of these Runs");
  else now.push(okClips.length ? `it has no current clip: the clip Run${okClips.length === 1 ? "" : "s"} above stay${okClips.length === 1 ? "s" : ""} in the take history` : "it has no clip");
  lines.push(`Now: ${list(now)}.`);
  /* The seed each Run bound, asked for by name (the Run's receipt seed, else the seed it was admitted with). */
  if (seeds) {
    const bound = [...new Set([...okStills, ...okClips].map(run => run.seed).filter((seed): seed is number => seed !== null))];
    lines.push(bound.length === 1 ? `Every one of these Runs used seed ${bound[0]}.` : bound.length ? `Seeds: ${[...okStills, ...okClips].map(run => `${run.kind} ${directorDecisionTime(run.createdAt)?.slice(11) ?? "?"} seed ${run.seed ?? "not recorded"}`).join("; ")}.` : "No Run records its seed.");
  }
  lines.push(why ? "Why any take was made again is not recorded: a Run records when it was made and from which still, never a reason." : "The take history records when each Run was made and from which still; it records no reason for making one again.");
  return lines.join(" ");
}

/**
 * THE TAKES ASPECT: the named Shots' take histories; a label several Shots carry gives each, said as such. A question that
 * names no Shot gets a bounded count over the film's Shots (which Shots were made more than once).
 */
export function directorTakesAnswer(input: DirectorRecordsAnswerInput, reader: DirectorShotTakesReader | null | undefined, use: Use): DirectorHistoryPart {
  const project = input.facts.project, shots = [...project.shots].sort((a, b) => a.index - b.index);
  use(E.film, input.awareness.projectId);
  if (!shots.length) return { paragraphs: ["No Shot is built yet, so no Shot has a take history."] };
  if (!reader) return { unread: "The Shots' take histories were not read for this answer." };
  const why = /\b(?:why|reasons?|unhappy|what\s+was\s+wrong)\b/i.test(input.text);
  const named = directorShotsNamedInRecords(input.text, shots, project.name);
  const missing = directorShotNumbersNamed(directorWithoutFilmName(input.text, project.name)).filter(n => !shots.some(shot => shot.index === n));
  const out: string[] = [];
  for (const group of named.shared) out.push(`${count(group.shots.length, "Shot")} carry the label “${group.label}”: ${list(group.shots.map(n => `Shot ${n}`))}. Each one's history is below; say which one you mean if it is one of them.`);
  if (named.shots.length) {
    for (const shot of named.shots.slice(0, 6)) {
      const runs = reader(shot.id);
      use(E.take, shot.id);
      out.push(runs === null ? `Shot ${shot.index}: its take history could not be read.` : shotTakeHistory(shot, runs, why, /\bseeds?\b/i.test(input.text)));
    }
    if (named.shots.length > 6) out.push(`${count(named.shots.length - 6, "more Shot")} named ${named.shots.length - 6 === 1 ? "is" : "are"} not answered here; ask about ${named.shots.length - 6 === 1 ? "it" : "them"} on ${named.shots.length - 6 === 1 ? "its" : "their"} own.`);
    if (missing.length) out.push(`This film has no Shot ${list(missing.map(String))}: it has ${count(shots.length, "Shot")}.`);
    return { paragraphs: out };
  }
  if (missing.length) return { paragraphs: [`This film has no Shot ${list(missing.map(String))}: it has ${count(shots.length, "Shot")}.`] };
  /* No Shot named: which Shots have more than one still or clip Run, read for at most this many Shots. */
  const read = shots.slice(0, DIRECTOR_TAKES_SHOTS_MAX).map(shot => ({ shot, runs: reader(shot.id) }));
  for (const row of read) use(E.take, row.shot.id);
  const unreadShots = read.filter(row => row.runs === null).map(row => row.shot.index);
  const made = (row: typeof read[number], kind: "still" | "clip") => (row.runs ?? []).filter(run => run.kind === kind && run.status === "succeeded").length;
  const again = (kind: "still" | "clip") => read.filter(row => made(row, kind) > 1).map(row => `Shot ${row.shot.index} (${made(row, kind)})`);
  const stillsAgain = again("still"), clipsAgain = again("clip");
  out.push(`Shots with more than one still Run: ${stillsAgain.length ? list(stillsAgain) : "none"}. Shots with more than one clip Run: ${clipsAgain.length ? list(clipsAgain) : "none"}.${shots.length > DIRECTOR_TAKES_SHOTS_MAX ? ` Only the first ${DIRECTOR_TAKES_SHOTS_MAX} Shots were read.` : ""}${unreadShots.length ? ` The take history of Shot${unreadShots.length === 1 ? "" : "s"} ${list(unreadShots.map(String))} could not be read.` : ""} Name a Shot for its Runs and times.`);
  out.push(why ? "Why any take was made again is not recorded: a Run records when it was made and from which still, never a reason." : "The take history records when each Run was made and from which still; it records no reason for making one again.");
  return { paragraphs: out };
}

/* ── planning passes ──────────────────────────────────────────────────────────────────────────────────────────── */

interface Pass { readonly stage: Stage; readonly key: Stage["keys"][number]; readonly job: Job }
/** Every planning pass the stage table carries, oldest first; each job once. */
export function directorPlanningPasses(stages: readonly Stage[]): Pass[] {
  const seen = new Set<string>(), out: Pass[] = [];
  for (const stage of stages) for (const key of stage.keys) for (const job of key.jobs) {
    if (seen.has(job.id)) continue;
    seen.add(job.id);
    out.push({ stage, key, job });
  }
  return out.sort((a, b) => a.job.createdAt.localeCompare(b.job.createdAt) || a.job.updatedAt.localeCompare(b.job.updatedAt));
}
/** A version's standing now, by its own record: accepted (by whom, when), a draft never accepted, superseded, set aside. */
export function directorVersionStanding(row: Artifact, all: readonly Artifact[]): string {
  if (row.status === "accepted") return `accepted ${directorDecidedBy(row.decidedBy)}${row.decidedAt ? ` on ${at(row.decidedAt)}` : ""}${row.stale ? ", now out of date" : ""}`;
  if (row.status === "superseded") {
    const next = all.filter(other => other.kind === row.kind && other.key === row.key && other.version > row.version && (other.status === "accepted" || other.status === "superseded")).sort((a, b) => a.version - b.version)[0];
    return `accepted${row.decidedAt ? ` on ${at(row.decidedAt)}` : ""} and later superseded${next ? ` by version ${next.version}` : ""}`;
  }
  if (row.status === "rejected") {
    const chosen = typeof row.decisionId === "string" && row.decisionId.startsWith("chosen-as:") ? all.find(other => other.id === row.decisionId!.slice("chosen-as:".length)) ?? null : null;
    return chosen ? `recorded as rejected ${directorDecidedBy(row.decidedBy)}${row.decidedAt ? ` on ${at(row.decidedAt)}` : ""} only because version ${chosen.version} was chosen from it at that moment; nothing else turned it down`
      : `set aside (recorded as rejected) ${directorDecidedBy(row.decidedBy)}${row.decidedAt ? ` on ${at(row.decidedAt)}` : ""}`;
  }
  const newerAccepted = all.find(other => other.kind === row.kind && other.key === row.key && other.status === "accepted" && other.version > row.version);
  return `a draft, never accepted, and not rejected${newerAccepted ? ` (version ${newerAccepted.version} was accepted ${directorDecidedBy(newerAccepted.decidedBy)}${newerAccepted.decidedAt ? ` on ${at(newerAccepted.decidedAt)}` : ""})` : ""}`;
}
const PASS_STATUS: Readonly<Record<string, string>> = { done: "finished", failed: "failed", cancelled: "was cancelled", running: "is running now", queued: "is queued now" };
function passLine(input: DirectorRecordsAnswerInput, pass: Pass, own: readonly Artifact[], revision: ((stage: Stage, row: Artifact) => string | null) | null, placeName: (key: string) => string | null): string {
  const { stage, key, job } = pass;
  const name = `${planningStageName(stage.stage)}${key.key ? ` (${placeName(key.key) ?? key.label ?? key.key})` : ""}`;
  const artifact = job.artifactId ? own.find(row => row.id === job.artifactId) ?? null : null;
  const base = job.baseArtifactId ? own.find(row => row.id === job.baseArtifactId) ?? null : null;
  const status = PASS_STATUS[job.status] ?? job.status;
  const parts = [`${name} pass, started ${at(job.createdAt)}: ${status}${job.status === "done" || job.status === "failed" || job.status === "cancelled" ? ` ${at(job.updatedAt)}` : ""}`];
  if (job.status === "failed") parts.push(`its error: ${quoted(job.error ?? "no error was recorded", 300)}; it wrote no version`);
  else if (artifact) parts.push(`${job.linkedExisting ? "it reused the recorded" : "it wrote"} version ${artifact.version}${base ? `, revising version ${base.version}` : ""}; version ${artifact.version} is ${directorVersionStanding(artifact, own)}`);
  if (job.note?.trim()) parts.push(`it carried the ${base ? "correction" : "guidance"} ${quoted(job.note, 300)}`);
  const change = artifact && revision && job.status === "done" ? revision(stage, artifact) : null;
  return `${parts.join("; ")}.${change ? ` ${change}` : ""}`;
}
/**
 * THE PASSES ASPECT: the planning passes the question asks about, by time: the first or the last ("what was the last
 * thing the Planner did"), a named step's passes (failed ones with their error, and the pass after), or every pass.
 */
export function directorPassesAnswer(input: DirectorRecordsAnswerInput, use: Use, scope: { readonly stages: readonly Stage[]; readonly keys: ReadonlySet<string> | null;
  readonly revision: ((stage: Stage, row: Artifact) => string | null) | null; readonly placeName: (key: string) => string | null }): DirectorHistoryPart {
  const snapshot = input.facts.snapshot;
  if (!snapshot) return { unread: input.facts.readError ?? "Planning, proofs and authorization records were not read." };
  const own = snapshot.state.artifacts.filter(row => row.projectId === input.facts.project.id);
  const all = directorPlanningPasses(snapshot.state.planningStages.filter(stage => stage.applicable !== false));
  if (!all.length) { use(E.film, input.awareness.projectId); return { paragraphs: ["No planning pass is recorded for this film."] }; }
  const words = directorWithoutFilmName(input.text, input.facts.project.name);
  const named = scope.stages.length ? all.filter(pass => scope.stages.some(stage => stage.stage === pass.stage.stage) && (!scope.keys || scope.keys.has(pass.key.key))) : all;
  const first = /\b(?:first|earliest|very\s+(?:start|beginning)|start(?:ed)?\s+with|began\s+with)\b/i.test(words);
  const last = /\b(?:last|latest|most\s+recent(?:ly)?|newest|final)\b/i.test(words);
  const failed = /\b(?:fail\w*|went\s+wrong|came\s+back|errors?|broke|crash\w*|retr\w*)\b/i.test(words);
  const rows: Pass[] = [];
  const lead: string[] = [];
  const pool = named.length ? named : all;
  if (failed) {
    const bad = pool.filter(pass => pass.job.status === "failed");
    if (!bad.length) lead.push(`No ${scope.stages.length ? `${list(scope.stages.map(stage => planningStageName(stage.stage)))} ` : ""}planning pass failed on this film.`);
    for (const pass of bad) {
      rows.push(pass);
      /* What came after it on the same step: the next pass the records hold. */
      const next = all.find(other => other.stage.stage === pass.stage.stage && other.key.key === pass.key.key && other.job.createdAt > pass.job.createdAt);
      if (next && !rows.includes(next)) rows.push(next);
    }
  }
  if (first && !failed) rows.push(pool[0]);
  if (last && !failed) rows.push([...pool].sort((a, b) => a.job.updatedAt.localeCompare(b.job.updatedAt)).at(-1)!);
  if (!rows.length && !lead.length) rows.push(...pool);
  const listed = rows.length > DIRECTOR_PASSES_LISTED_MAX ? rows.slice(-DIRECTOR_PASSES_LISTED_MAX) : rows;
  for (const pass of listed) use(E.planningPass, pass.job.id);
  const which = first && !failed && !last ? "The first planning pass recorded on this film" : last && !failed && !first ? "The last planning pass recorded on this film" : failed ? "The failed planning passes, each with the pass that followed it" : `${count(pool.length, "planning pass", "planning passes")} recorded${scope.stages.length ? ` for ${list(scope.stages.map(stage => planningStageName(stage.stage)))}` : " on this film"}, oldest first`;
  const out = [...lead];
  if (listed.length) out.push(`${which}${rows.length > listed.length ? ` (the last ${listed.length} of ${rows.length})` : ""}:\n${listed.map(pass => `- ${passLine(input, pass, own, listed.length <= 2 ? scope.revision : null, scope.placeName)}`).join("\n")}`);
  return { paragraphs: out };
}

/* ── the movie quality review ─────────────────────────────────────────────────────────────────────────────────── */

/** THE REVIEW ASPECT: the movie quality review row as the reading carries it; a model reading, never an approval. */
export function directorReviewAnswer(input: DirectorRecordsAnswerInput, use: Use): DirectorHistoryPart {
  const state = input.facts.snapshot?.state;
  if (!state) return { unread: input.facts.readError ?? "The quality review was not read." };
  use(E.qualityReview, input.awareness.projectId);
  const review = state.qualityReview ?? null;
  if (!review) return { paragraphs: ["No quality review of the movie is recorded for this film."] };
  const report = review.report;
  const shotIndex = (id: string) => input.facts.project.shots.find(shot => shot.id === id)?.index ?? null;
  const out = [`The movie quality review (requested ${at(review.requestedAt)}${review.completedAt ? `, completed ${at(review.completedAt)}` : ", not completed"}): ${review.status}${review.phase ? ` — ${quoted(review.phase, 200)}` : ""}.`];
  const incomplete = directorQualityIncompleteHeadline(report);
  if (incomplete) out.push(incomplete);
  if (report?.stopped) out.push(`It stopped at pass ${report.stopped.atPass} of ${report.stopped.plannedPasses}: ${quoted(report.stopped.error, 200)}. A stopped review is not a verdict on the movie.`);
  if (report) {
    const findings = report.findings;
    out.push(findings.length ? `It recorded ${count(findings.length, "model finding")}${findings.length > 3 ? ", the first three" : ""}:\n${findings.slice(0, 3).map(finding => { const shots = finding.shotIds.map(shotIndex).filter((n): n is number => n !== null);
      return `- ${shots.length ? `${finding.runIds?.length === 0 ? "Plan of " : ""}Shot ${list(shots.map(String))}: ` : ""}${finding.classification.replace(/[-_]+/g, " ")}: ${quoted(finding.observed, 240)}`; }).join("\n")}`
      : "It recorded no finding.");
    const inspected = directorQualityInspectedFrames(report).length;
    if (inspected) out.push(`It read ${count(inspected, "sampled frame")}; sampling does not qualify the whole movie.`);
  } else if (review.error) out.push(`Its error: ${quoted(review.error, 200)}.`);
  out.push(`It is a model reading of the movie, not your approval${review.stale ? ". It is now out of date: it belongs to earlier project sources, so its evidence is kept, and a review of the current movie must be requested before relying on it." : ", and it was made from the current project sources."}`);
  return { paragraphs: out };
}

/* ── the latest recorded work ─────────────────────────────────────────────────────────────────────────────────── */

const NO_SESSIONS = "The Studio records no Director sessions: each record carries only its own time, so where a “last session” began or ended cannot be read from the records.";
/**
 * THE LATEST ASPECT: no session is recorded, said first; then the latest records by time, newest first, from every owner
 * that carries a time. A relative day is never matched against a clock here: the dates are given instead.
 */
export function directorLatestAnswer(input: DirectorRecordsAnswerInput, use: Use): DirectorHistoryPart {
  const project = input.facts.project;
  use(E.film, input.awareness.projectId);
  const events: { readonly ts: string; readonly what: string }[] = [];
  for (const row of input.history) {
    if (!row.ts || !row.text.trim()) continue;
    if (row.role === "user") { use(E.conversationRow, row.id); events.push({ ts: row.ts, what: `you wrote ${quoted(row.text, 160)}` }); }
    else if (row.role === "assistant" && /^director-(?:planning|accepted|quality)/.test(row.id)) { use(E.conversationRow, row.id); events.push({ ts: row.ts, what: quoted(row.text, 200) }); }
  }
  const board = input.awareness.fields.accepted.board;
  if (board?.approved && board.at) { use(E.board, "board"); events.push({ ts: board.at, what: `the board was approved ${board.byArtist ? "by you" : board.by === null ? "(who approved it is not recorded)" : directorDecidedBy(input.awareness.fields.accepted.byAgent.board && board.by === "artist" ? "agent" : board.by)}` }); }
  if (project.directorStoryAdoption?.adoptedAt) { use(E.story); events.push({ ts: project.directorStoryAdoption.adoptedAt, what: "the story was adopted" }); }
  const editor = project.editor;
  for (const entry of editor?.history ?? []) if (entry.createdAt) { use(E.cut, input.awareness.projectId); events.push({ ts: entry.createdAt, what: `the Editor recorded ${quoted(entry.label ?? "an entry", 80)}` }); }
  for (const row of editor?.exports ?? []) if (row.createdAt) { use(E.cut, input.awareness.projectId); events.push({ ts: row.createdAt, what: "a sequence export was made" }); }
  if (project.finalCut?.createdAt) { use(E.cut, input.awareness.projectId); events.push({ ts: project.finalCut.createdAt, what: "a final cut file was saved" }); }
  for (const outfit of Object.values(project.filmOutfits ?? {})) if (outfit.updatedAt) { use(E.film, input.awareness.projectId); events.push({ ts: outfit.updatedAt, what: "an outfit was set" }); }
  const directions = project.shots.filter(shot => shot.stillDirection?.acceptedAt).sort((a, b) => b.stillDirection!.acceptedAt.localeCompare(a.stillDirection!.acceptedAt));
  if (directions.length) { use(E.instructions, "still-directions"); events.push({ ts: directions[0].stillDirection!.acceptedAt, what: `Shot ${directions[0].index}'s opening instruction was saved${directions.length > 1 ? " (the latest of the saved ones)" : ""}` }); }
  /* The same words recorded again are said once, newest first, with their other times. */
  const grouped = new Map<string, string[]>();
  for (const row of events.filter(entry => directorDecisionTime(entry.ts)).sort((a, b) => b.ts.localeCompare(a.ts))) grouped.set(row.what, [...grouped.get(row.what) ?? [], row.ts]);
  const sorted = [...grouped].map(([what, stamps]) => ({ ts: stamps[0], what, also: stamps.slice(1) }));
  const out = [NO_SESSIONS];
  if (!sorted.length) out.push("No record of this film carries a time.");
  else out.push(`By time, the latest recorded work on this film, newest first:\n${sorted.slice(0, DIRECTOR_LATEST_LISTED_MAX).map(row => `- ${at(row.ts)}: ${row.what}${row.also.length ? ` (the same also at ${list(row.also.slice(0, 3).map(stamp => directorDecisionTime(stamp)!.slice(11)))}${row.also.length > 3 ? ` and ${row.also.length - 3} more times` : ""})` : ""}`).join("\n")}`);
  if (/\b(?:yesterday|today|this\s+morning|last\s+night|tonight)\b/i.test(input.text)) out.push("Which day that was for you is not read here; the dates above are the records' own.");
  out.push("Renders of stills and clips are in each Shot's take history; ask about a Shot for them.");
  return { paragraphs: out };
}

/* ── how to change something (round 2, Builder INTENT's `how-to-change`) ──────────────────────────────────────── */

/** "How do I change …", "where do I make it …", "what would I press to …": asked how, never asked to do it. */
const HOW_CHANGE = /\b(?:how|where)\s+(?:do|can|could|would|should)\s+(?:I|we)\s+(?:go\s+about\s+)?(?:chang\w*|mak\w*|fix\w*|alter\w*|adjust\w*|set\w*|switch\w*|turn\w*|get|swap\w*|redo\w*|edit\w*|tweak\w*|move\w*|shorten\w*|lengthen\w*)\b|\bhow\s+to\s+(?:chang|mak|fix|alter|adjust|set|switch|get|swap|redo|edit|tweak|move|shorten|lengthen)\w*\b|\bwhat\s+(?:do|would|should)\s+I\s+(?:press|click|use|do)\s+to\b|\bwhere\s+(?:is|are)\s+(?:that|this|it|the\s+\w+)\s+(?:changed|set|done|made)\b/i;

type Json = Record<string, unknown>;
const record = (value: unknown): Json | null => value && typeof value === "object" && !Array.isArray(value) ? value as Json : null;
/** A planned shot's frame in plain words, from its own spec (`ShotSpecFrame`). */
function frameWords(frame: unknown): string | null {
  const row = record(frame);
  if (!row) return null;
  if (row.kind === "size" && typeof row.size === "string") return `a ${row.size} shot`;
  if (row.kind === "open" && typeof row.distance === "string") return `an open ${row.distance.replace(/-/g, " ")} shot`;
  if (row.kind === "fill" && typeof row.subject === "string") return `a frame filled by ${row.subject}${typeof row.viewpoint === "string" ? `, seen from ${row.viewpoint === "level" ? "level" : row.viewpoint}` : ""}`;
  if (row.kind === "overhead" && typeof row.subject === "string") return `an overhead view of ${row.subject}`;
  return null;
}
/**
 * ONE SHOT'S PLAN IN THE SHOT LIST ITS BOARD WAS BUILT FROM (`Shot.film`: the shot list version and the planned shot):
 * its framing, its camera move, when it starts and how long it holds; read as recorded, nothing composed.
 */
function shotPlanWords(input: DirectorRecordsAnswerInput, shot: Shot, use: Use): string {
  const film = shot.film;
  const name = `Shot ${shot.index}${shot.label ? ` (“${flat(shot.label, 120)}”)` : ""}`;
  if (!film) return `${name}: no shot-list plan is recorded on it (it was not built from a Film shot list).`;
  const artifact = input.facts.snapshot?.state.artifacts.find(row => row.id === film.artifactId) ?? null;
  if (!artifact) return `${name}: the shot list it was built from was not read.`;
  use(E.planning, `film-shots:${artifact.key}`);
  const content = record(artifact.content), planned = (Array.isArray(content?.shots) ? content!.shots : []).map(record).find(row => row?.id === film.shotId) ?? null;
  const visual = record(planned?.visual), motion = record(visual?.motion);
  const parts: string[] = [];
  const frame = frameWords(visual?.frame);
  if (frame) parts.push(`framed as ${frame}`);
  if (typeof motion?.move === "string" && motion.move.trim()) parts.push(`camera move ${quoted(motion.move, 120)}`);
  const fps = film.fps || 24;
  parts.push(`starts at ${(film.startFrame / fps).toFixed(3)} seconds and holds ${(film.durationFrames / fps).toFixed(3)} seconds`);
  return `${name}, as planned in Film shots version ${artifact.version} (${artifact.status === "accepted" ? "the accepted version" : directorVersionStanding(artifact, input.facts.snapshot!.state.artifacts)}): ${list(parts)}.`;
}
/**
 * THE CHANGE ASPECT: how something is changed, never changing it. The named Shots' plans (what they are now), then the
 * operations for the area the question names and where in the app each is done, read from the catalogue's own areas
 * (`operation-areas.ts`); then that the reply changed nothing.
 */
export function directorChangeAnswer(input: DirectorRecordsAnswerInput, use: Use, rows: (message: string) => { readonly lead: string; readonly rows: readonly string[] } | null): DirectorHistoryPart {
  const project = input.facts.project, shots = [...project.shots].sort((a, b) => a.index - b.index);
  const named = directorShotsNamedInRecords(input.text, shots, project.name);
  const out: string[] = [];
  for (const shot of named.shots.slice(0, 4)) out.push(shotPlanWords(input, shot, use));
  const section = rows(input.text);
  use(E.catalogue, "catalogue:operations");
  if (section) out.push(`${section.lead}\n${section.rows.join("\n")}`);
  else out.push("No operation in this Studio changes what the question names; nothing here can start one.");
  out.push("This reply changed nothing: each change is made by you, where it says above, and is saved only when you accept it there.");
  return { paragraphs: out };
}
