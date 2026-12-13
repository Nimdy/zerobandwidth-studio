/**
 * THE DIRECTOR'S QUESTION ROUTE (grounded-intelligence milestone, unit A, 2026-11-25).
 *
 * Deploy 204 chose a typed turn's read path through layered regexes in three places (the rundown and the Editor-cut read
 * in the route, the records router's topics, the records answer's aspects), and every miss was fixed by adding a phrase.
 * On an earlier held-out set 7 of 15 new phrasings of records questions missed the aspect asked: some were taken by the
 * rundown or the Editor-cut read first, the rest matched no aspect and got a generic status.
 *
 * This is ONE bounded route for a typed question: which records answer(s) can answer it directly, or none. It is
 * COMPOSITIONAL, not a list of phrasings: each clause of the message is read for its ACT (asking, requesting a change,
 * asking for creative work, chat) and for a small set of FACETS, each a family of the app's own words (what changed,
 * what is live, what is left, what was decided, what was proposed, a dispute of an earlier reply, how a thing is
 * changed), with the record SUBJECTS it names. Labels come from facets found in an asking clause; every label carries a
 * score, the route a confidence and a margin, and the route ABSTAINS when the evidence is weak or conflicts. An abstained
 * turn runs exactly as deploy 204 ran it, so an abstention can never regress.
 *
 * WHAT IT DECIDES, AND WHAT IT NEVER DOES. It chooses only among read-only answer paths and the model path: a records
 * answer and its aspects, deploy 204's own path, or the model. Closed command parsers run before it and are unchanged;
 * its output never starts, accepts or parses an operation. A change request or a creative request is never answered
 * with a status (`directorRouteAnswerer`).
 *
 * THE LABEL → ANSWERER MAPPING IS HERE, IN ONE PLACE (`DIRECTOR_ROUTE_ANSWERERS`): the records answer's aspects
 * (`records-answer.ts`) for the labels it answers today; deploy 204's path for `suggested` and `how-to-change` until
 * their owners (units B and C) supply better answerers; the model for a change request and for creative work.
 *
 * MEASURED CHOICE: THE DETERMINISTIC STAGE ALONE (director-route-a-20261125, INDEX.md). On two independent sets of fresh
 * phrasings written blind to these rules, a structured classification on the 35B planner labels better (88.6% exact
 * against 71.0% on the untouched set), but at the answer the artist gets it buys little: guarded as a second stage it
 * chose 139 of 176 answer paths right against this stage's 130, and routed 8 to a wrong records answer against 5; it
 * costs about 0.45 s a turn (p95 0.55 s) plus 0.06 to 0.69 s on the 35B answer after it, and exists only while the 35B
 * is loaded and idle. On the 4B a classification evicts the answer's cached prompt (a full re-read, about 20 s for a
 * real pack on the Spark's CPU), so it was not considered. Against deploy 204 on the untouched set, records questions
 * answered on the aspect asked went from 9 to 44 of 75 (none lost) and creative or change requests given a status from
 * 11 to 6 of 52. A miss here falls back to deploy 204's path; precision is kept over recall on purpose.
 *
 * REPAIR R, ROUTING REACH (2026-11-26, version 2). Whether a clause is about the production or the film's own world
 * rests on what its noun phrases RESOLVE to (`clauseWorld`): a record of this film (a Shot, a take, a version, a look or
 * pitch, the cast or outfit, the notes, a place picture, the cut, this film) makes it the production's; a person, a plot
 * event or an outcome in the story ("him alive", "she forgives", "how it ends") keeps it with the model. The story check
 * runs FIRST, ahead of every record and decision word, which is what unit B2's reverted widening got wrong ("did I keep
 * him alive in the end" went to a records status). Reach comes from record references the subject words left out ("the
 * dusk look", "the dusk one", "this one"), from reading a word in a verb's place as no thing of the film ("anything moving
 * right now"), and from a few facet words; and a records word asked of the film's own world now goes to the model instead
 * of deploy 204's path, whose own reading answered several such questions with a status. Measured on the development
 * sets in `director-route-r-20261126` (INDEX.md).
 *
 * Pure: no store, model, clock or tokenizer.
 */
import type { DirectorRecordsAspect } from "./records-answer";
import { DIRECTOR_REQUEST_COURTESY, directorPoliteRequest, directorRequestHead } from "./request-head";
import { DIRECTOR_CHANGE_VERB, directorCutVerbOnRecord } from "./change-vocabulary";
import type { DirectorFactTopic } from "./project-facts";

/** 2: repair R's reading of the production against the film's own world (1: unit A, deploy 205). */
export const DIRECTOR_ROUTE_VERSION = 2 as const;
/** The labels a typed question can carry (multi-label). None of them is "none": an empty label list is none. */
export const DIRECTOR_ROUTE_LABELS = Object.freeze(["changed", "running", "left", "correct-reply", "approved", "suggested", "how-to-change", "change-request"] as const);
export type DirectorRouteLabel = typeof DIRECTOR_ROUTE_LABELS[number];
/**
 * What the message does: asks something, requests a change, asks for creative work, asks about the film's own world with
 * a records word ("did I approve of her decision to leave": repair R, the Director's reasoning, never a status), or only
 * greets or thanks.
 */
export type DirectorRouteAct = "ask" | "request" | "creative" | "story" | "chat";
/** The record subjects a question can name, in the app's own words. */
export type DirectorRouteSubject = "story" | "notes" | "look" | "style" | "cast" | "places" | "props" | "angles" | "scenes" | "blocking"
  | "shot-list" | "board" | "shots" | "stills" | "clips" | "cut" | "film" | "jobs";

export interface DirectorQuestionRoute {
  readonly version: typeof DIRECTOR_ROUTE_VERSION;
  /** "abstain": the evidence was weak or conflicting, and the turn runs exactly as deploy 204 ran it. */
  readonly decision: "route" | "abstain";
  /** The labels found (empty on an abstention, and for a question that asks none of them). */
  readonly labels: readonly DirectorRouteLabel[];
  readonly act: DirectorRouteAct;
  /** 0..1: the weakest chosen label's score; on an abstention, the strongest uncertain one's. */
  readonly confidence: number;
  /** Distance of the decision from its threshold, in score units; small means close to the other answer. */
  readonly margin: number;
  readonly stage: "deterministic";
  /** Why the route abstained; null when it did not. */
  readonly abstain: string | null;
  readonly subjects: readonly DirectorRouteSubject[];
  /** Each facet that fired, with the words it read: an audit of the decision. */
  readonly evidence: readonly string[];
  /**
   * A records label was read in a clause that names a record of the production (a still, the notes, a render, the film…),
   * not only bare words ("whats left"). An empty Film's first conversation keeps every question that is not anchored.
   */
  readonly anchored: boolean;
  /** A decision asked about (`recallOf`): the decision-bearing object it names. The decisions aspect answers it. */
  readonly recall?: string;
}
/**
 * What the route knows of the piece: whether it is a Film (only Films are routed), its name (its words are the
 * production's), and this film's own record names (`directorRouteRecords`, read from the project the route has).
 */
export interface DirectorQuestionRouteContext { readonly film?: boolean; readonly projectName?: string | null; readonly records?: DirectorRouteRecords | null }
/** Longer messages are not read: the route abstains (a pasted brief is not a records question, and the read stays linear). */
export const DIRECTOR_ROUTE_MAX_CHARS = 2000;

/* ── thresholds ─────────────────────────────────────────────────────────────────────────────────────────────────── */

/** Why a turn carrying `correct-reply` abstains (the lead's decision after the blind grade). */
export const DIRECTOR_ROUTE_CORRECT_REPLY_HELD = "correct-reply: deploy 204's path, held after the blind grade 2026-11-25";
/** A label at or above this is chosen. */
export const DIRECTOR_ROUTE_CHOOSE = 0.6;
/** A label between this and `DIRECTOR_ROUTE_CHOOSE` is uncertain evidence: alone, the route abstains. */
export const DIRECTOR_ROUTE_UNCERTAIN = 0.4;
const STRONG = 0.9, MEDIUM = 0.72;

/* ── normalising the words ──────────────────────────────────────────────────────────────────────────────────────── */

/** Chat shorthand, expanded before reading; not phrasings, single tokens. */
const SHORTHAND: Readonly<Record<string, string>> = Object.freeze({
  u: "you", ur: "your", rn: "right now", wat: "what", wats: "what's", whats: "what's", hw: "how", shud: "should", shld: "should", teh: "the",
  pls: "please", plz: "please", thx: "thanks", ty: "thanks", im: "i'm", ive: "i've", dont: "don't", didnt: "didn't", isnt: "isn't", arent: "aren't",
  cant: "can't", wont: "won't", thats: "that's", wheres: "where's", hows: "how's", whos: "who's", r: "are", abt: "about", b4: "before", wht: "what", wich: "which", "wat's": "what's",
});
/**
 * The facet and subject words a typo is folded onto: a token of six or more letters one transposition, one missing or one
 * extra letter away from one of these is read as it (never a substitution: "chance" stays "chance").
 */
const VOCABULARY = ["changed", "change", "different", "difference", "running", "rendering", "render", "queued", "anything", "approved", "approve",
  "accepted", "accept", "adopted", "adopt", "chosen", "chose", "choose", "suggested", "proposed", "recommended", "recommend", "remaining", "finished", "finish",
  "export", "stills", "clips", "story", "notes", "blocking", "places", "scenes", "happening", "waiting", "processing", "rejected", "revised", "revision",
  "updated", "planner", "planning", "something", "correct", "wrong", "double-check", "verify", "missing", "left", "next", "steps", "stages", "working",
  "replace", "remove", "rewrite", "swap", "move", "please", "should", "would", "could", "before", "after", "version", "versions", "which"];
const VOCAB = new Set(VOCABULARY);
function nearVocabulary(token: string): string | null {
  if (token.length < 5 || VOCAB.has(token)) return null;
  for (const word of VOCABULARY) {
    if (Math.abs(word.length - token.length) > 1) continue;
    if (word.length === token.length) {
      /* one transposition of neighbours */
      const at = [...word].findIndex((char, i) => char !== token[i]);
      if (at >= 0 && at < word.length - 1 && word[at] === token[at + 1] && word[at + 1] === token[at] && word.slice(at + 2) === token.slice(at + 2)) return word;
    } else if (token.length >= 6 || word.length >= 6) {
      const [long, short] = word.length > token.length ? [word, token] : [token, word];
      /* Never the last letter: "changes", "stages" and "approved" are inflections of the vocabulary, not typos of it. */
      for (let i = 0; i < long.length - 1; i++) if (long.slice(0, i) + long.slice(i + 1) === short) return word;
    }
  }
  return null;
}
/** The message in lower case, its shorthand expanded and its typos folded onto the vocabulary; punctuation kept. */
export function directorRouteWords(text: string): string {
  return text.replace(/[’‘]/g, "'").replace(/[“”]/g, "\"").replace(/\s+/g, " ").trim().toLowerCase()
    .replace(/[a-z0-9'/-]+/g, token => SHORTHAND[token] ?? nearVocabulary(token) ?? token);
}

/** The words with this film's own name, and each part of it of two words or more, taken out (record subjects only). */
function withoutFilmName(words: string, projectName: string | null | undefined): string {
  if (!projectName?.trim()) return words;
  const name = directorRouteWords(projectName);
  const parts = [name, ...name.split(/[():·—–]|\s-\s/)].map(part => part.trim()).filter(part => part.split(/\s+/).length >= 2 && part.length >= 5);
  let out = words;
  for (const part of [...new Set(parts)].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}\\b`, "g"), " ");
  return out;
}

/* ── clauses ────────────────────────────────────────────────────────────────────────────────────────────────────── */

const WH = String.raw`(?:what(?:'s)?|which|who|whom|whose|where(?:'s)?|when|why|how(?:'s)?)`;
const AUX = String.raw`(?:is|isn't|are|aren't|am|was|were|do|does|did|didn't|has|hasn't|have|haven't|had|can|could|will|would|should|shall|may|might|must|any|anything)`;
/** Words before a clause's verb that change nothing about what it asks or requests. */
const FILLER = String.raw`(?:(?:ok(?:ay)?|so|and|hey|hi|hmm+|wait|um+|right|well|also|then|but|now|quick\s+one|one\s+more\s+thing|oh|earlier|before)[,:\s]+)*`;
/** Asking for records in the imperative: these ask, they do not request a change. */
const INFO_IMPERATIVE = String.raw`(?:tell\s+me|show\s+me|list|remind\s+me|walk\s+me\s+through|compare|explain|give\s+me\s+(?:a|the|an)\s+(?:quick\s+)?(?:rundown|summary|overview|status|list|recap)|recap|summari[sz]e|confirm|check)`;
const FILLER_HEAD = new RegExp(`^${FILLER}`);
const ASKING_HEAD = new RegExp(String.raw`^(?:${WH}|${AUX}|${INFO_IMPERATIVE})\b`);
const SUBORDINATE_LEAD = /^(?:if|once|when|whenever|while|since|before|after|until|as\s+soon\s+as|now\s+that)\b/;
const CLAUSE_JOIN = new RegExp(String.raw`,?\s+(?:and|but|plus|also|or)\s+(?=(?:${WH}|${AUX}|${INFO_IMPERATIVE})\b)|,\s+(?=${WH}\b)`);

interface Clause { readonly text: string; readonly asking: boolean; readonly question: boolean }
/**
 * A message's clauses: its sentences, and a sentence's parts joined by "and"/"but" before a new question word. A clause
 * ASKS when it is a question (it ends in "?", or opens with a question word or an auxiliary) or asks for records in the
 * imperative ("tell me", "list", "remind me").
 */
function clauses(turn: string): Clause[] {
  const out: Clause[] = [];
  /* A scope before a request ("on film shots version 2, change …", "in shot list version 4 make …") is the request's record,
     not a clause of its own: the clauses are read from the request clause (`request-head.ts`); a question keeps every word. */
  const words = directorRequestHead(turn).clause;
  for (const sentence of words.match(/[^.!?;:—–]+[.!?;:—–]*/g) ?? [words]) {
    const question = /\?\s*$/.test(sentence) && !directorPoliteRequest(sentence.trim());
    /* "If I want …, what do I do" and "Once every shot has a clip, what happens next" are one clause: the lead is subordinate. */
    const parts = SUBORDINATE_LEAD.test(sentence.trim().replace(FILLER_HEAD, "")) ? [sentence] : sentence.split(CLAUSE_JOIN);
    parts.forEach((part, at) => {
      const text = part.replace(/[.!?;:—–]+\s*$/, "").trim().replace(FILLER_HEAD, "");
      /* Only the part the question mark closes is a question; an earlier part asks only by its own first word. */
      const closes = question && at === parts.length - 1;
      if (text) out.push({ text, asking: closes || ASKING_HEAD.test(text), question: closes });
    });
  }
  return out;
}

/* ── the facets: families of the app's own words ────────────────────────────────────────────────────────────────── */

const rx = (source: string) => new RegExp(String.raw`\b${source}`);
/** Words that change a record, in their base form: a request when they lead a clause, a how-question after "how do I". The one
    change vocabulary (`change-vocabulary.ts`, round 5 I6), which the correction ask and the Editor's reader read too. */
const CHANGE_VERB = DIRECTOR_CHANGE_VERB;
/** The same operations as a gerund, after "how would I go about". */
const CHANGE_GERUND = String.raw`(?:chang|replac|swapp|remov|delet|mov|rewrit|edit|fix|switch|redo|re-?render|undo|correct|adjust|trimm|renam)ing`;
const LEADING_CHANGE = new RegExp(String.raw`^${CHANGE_VERB}\b`);
/** Leading words that do not make the clause a change request: "give me", "let me", "take a look". */
const NOT_A_CHANGE_LEAD = /^(?:give\s+me|let\s+me|keep\s+(?:going|in\s+mind)|take\s+a\s+look)\b/;
/** Before the verb of a request: politeness, "can you", "let's", "I want you to", "just", "only". */
/* The courtesy list is the request head's (`request-head.ts`), so every verb-led reader strips the same words. */
const REQUEST_HEAD = new RegExp(String.raw`^${FILLER}${DIRECTOR_REQUEST_COURTESY}*`);
/** A wish for a different state: "I want shot 5 wider", "shot 2 needs to change", "it should be night". */
const WISH = /^i(?:\s+(?:want|need|would\s+like)|'d\s+like)\b(?!\s+to\s+(?:know|see|understand|check|ask|hear|find\s+out))|\b(?:needs?|has)\s+to\s+change\b|\bshould\s+(?:be|lie|stay|go|come|look|end|start)\b/;
/** A change's past or finished forms, and the nouns of a revision: what a "what changed" question asks. */
const CHANGED = rx(String.raw`(?:changed|changes|different|difference|differences|differ|differs|diff|compared?|comparison|updated|revised|revisions?|rewrote|rewritten|redone|added|removed|new\s+(?:in|since)|what's\s+new|anything\s+new|last\s+round|this\s+time\s+round|what(?:'s|\s+has)\s+happened|since\s+then|since$|altered|modified|tweaked|moved\s+around|anything\s+(?:change|changed|new|different)|since\s+(?:yesterday|this\s+morning|last\s+\w+|i\s+last|v\d+))\b`);
/** A past change asked through "did" or "has": "what did the planner change", "did anything change". */
const DID_CHANGE = /\b(?:did|has|have)\b[^?]{0,60}\b(?:change|rewrite|add|remove|update|revise|redo)\b|\bdid\b[^?]{0,60}\bdo\s+to\b/;
/** What is live: running, queued, held or happening. "Running on" this machine is hardware, not work. */
/* "Running with" a version is the one used ("had we been running with the first notes"), never work under way. */
const LIVE = rx(String.raw`(?:running(?!\s+on(?:\s+(?:this|a|which|what|my)\b|\s*[?.!]|\s*$)|\s+with\b)|rendering|renders|queued|queue|in\s+progress|working\s+on|busy|happening|held(?:\s+up)?|holding\s+(?:\w+\s+)?up|stuck|processing|lined\s+up|(?<!too\s+much\s)going\s+on|being\s+(?:written|made|drawn|rendered|planned|read|built)|still\s+going|doing\s+anything|how\s+long\s+until|how\s+much\s+longer|waiting\s+(?:for|on)(?!\s+(?:me\b|(?:my|your|the\s+artist's|an?)\s+(?:review|approval|decision|verdict|ok)))|(?:finish|finished|done)\s+(?:rendering|running|writing)|(?:still|now)\s+(?:writing|drawing|making|working|planning)|when\s+will\b[^?]{0,40}\b(?:done|ready|finished|finish)|eta|(?:done|ready|finished)\s+yet|ready$)\b`);
const NOW = rx(String.raw`(?:right\s+now|at\s+the\s+moment|currently|now)\b`);
const ACTIVITY = rx(String.raw`(?:anything|something|happening|going|doing|working|busy|active)\b`);
/** What is left: the remaining steps, the next one, what must happen before something. */
/* …and what stands in the way, or whether it is ready to go out (round 2, S3 RT20/RT21): "what's the holdup", "the blocker", "is it ready to ship". */
const READINESS = /\b(?:ready|good|set|okay|ok|fit)\s+to\s+(?:go(?:\s+out)?|ship|send|release|publish|share|deliver)\b|\bready\s+for\s+(?:release|delivery|export)\b/;
const REMAIN = rx(String.raw`(?:hold-?ups?|blockers?|what(?:'s|\s+is)\s+(?:stopping|blocking)|(?:ready|good|set|okay|ok|fit)\s+to\s+(?:go(?:\s+out)?|ship|send|release|publish|share|deliver)|what(?:'s|\s+is)?\s+left|(?:are|is|steps?|stages?|anything|still)\s+left|left\s+(?:to\s+do|before|until)|remain(?:s|ing)?|what(?:'s|\s+is|\s+comes|\s+happens|\s+should\s+i\s+do|\s+do\s+i\s+do)?\s+next|next\s+steps?|do\s+next|next$|(?:still\s+)?(?:have|need)\s+to\s+(?:do|finish|approve|accept|make|get)|before\s+i\s+can|can\s+i\s+(?:start|begin|move\s+on)|should\s+i\s+start|how\s+far|missing\s+before|from\s+here|(?:all\s+the|remaining|open)\s+(?:steps|stages)|(?:steps|stages)\s+(?:are\s+)?(?:still\s+)?open|what\s+(?:do|should|must)\s+i\s+do(?:\s+now)?|where\s+are\s+we|what\s+(?:comes|happens)\s+(?:after|once)|move\s+on|(?:blocking|stopping|holding)\s+me\s+from|(?:still\s+)?(?:has|have|needs?)\s+to\s+happen|needs?\s+doing|ready\s+for\s+(?:the\s+)?\w+|skip\b[^?]{0,30}\b(?:go|move|jump)|go\s+straight\s+to)\b`);
/** What was decided: approved, accepted, kept, chosen, adopted, rejected; and what the film is using. */
const DECIDED = /\b(?:approv\w*|accept\w*|kept|keep|cho(?:se|sen|ice|ose)|pick(?:ed)?|adopt\w*|decid\w*|sign(?:ed)?\s+off|locked\s+in|using|in\s+use|went\s+with|go\s+with|going\s+with|reject\w*|sent\s+back|verdicts?|built\s+on|based\s+on|(?:the\s+)?live\s+one|current\s+one|(?:which|what)\s+(?:one|version)\s+(?:am\s+i|are\s+we|is\s+it|is\s+the\s+film)\s+on)\b/g;
/** A decision word inside a reference to an earlier decision, not asked about: "the one I accepted", "since I adopted it". */
/* …and a decision still to make, or one not made: "before I can approve it", "should I accept", "haven't accepted" (a proposal). */
const DECIDED_REFERENCE = /(?:^|\s)(?:the\s+one\s+(?:i|we)|since\s+(?:i|we)|after\s+(?:i|we)|once\s+(?:i|we)|than\s+the|from\s+the|i\s+thought\s+i|i\s+never|to|can\s+i|should\s+i|must\s+i|will\s+i|would\s+i|(?:can|could|shall|would|will)\s+(?:we|you)|let's|before\s+i\s+can|(?:have|has|need|needs)\s+to|haven't|hasn't|have\s+not|not|never)\s+(?:\w+\s+)?$/;
/**
 * The decision a clause asks about, read past a reference to an earlier decision (`DECIDED_REFERENCE`) and the words that
 * are not one here: "using" asks what the film uses only of a record, never "using the GPU"; "keep" is a verdict asked
 * after "did I" or "did we" ("can the Studio keep the camera still" is not). The read stays linear: forty characters
 * before each word.
 */
function decisionAt(t: string): RegExpExecArray | null {
  for (const decided of t.matchAll(DECIDED)) {
    const word = decided[0];
    if (DECIDED_REFERENCE.test(t.slice(Math.max(0, decided.index - 40), decided.index))) continue;
    if (word === "using" && !/\b(?:film|we|it|they)\s+(?:\w+\s+)?using\b/.test(t)) continue;
    if (word === "keep" && !/\b(?:did|have|has)\s+(?:i|we)\b/.test(t)) continue;
    return decided as RegExpExecArray;
  }
  return null;
}
const decisionAsked = (t: string): string | null => decisionAt(t)?.[0] ?? null;
/** What was proposed and not (yet) accepted: the Director's suggestions, the planner's proposals, a draft waiting. */
const PROPOSED = rx(String.raw`(?:(?:you|the\s+planner|the\s+director)\s+(?:\w+\s+)?(?:suggested|proposed|recommended|offered|pitched|gave\s+me)|did\s+(?:you|the\s+planner|the\s+director)\s+(?:\w+\s+)?(?:suggest|propose|recommend|offer|pitch)|your\s+(?:\w+\s+)?(?:suggestions?|recommendations?|proposals?|ideas|options|pitch(?:es)?)|options\s+you\s+gave|pitches|proposals|waiting\s+for\s+(?:my|your)\s+review|(?:newer|new|another)\s+(?:draft|version|one)\b[^?]{0,30}\bwaiting|draft\w*\s+(?:is\s+|are\s+)?waiting|not\s+(?:yet\s+)?accepted|(?:haven't|have\s+not|hasn't)\s+(?:\w+\s+)?(?:accepted|adopted|approved|chosen)|other\s+(?:\w+\s+)?drafts|come\s+up\s+with|pending|passed\s+on|turned\s+down)`);
const PROPOSAL_CITED = /\b(?:you|the\s+planner)\s+(?:\w+\s+)?(?:suggested|proposed|recommended|offered|pitched|had\s+an?\s+(?:idea|suggestion|thought))\b/;
const PROPOSED_ONLY_MEDIUM = /\b(?:pitches|proposals|not\s+(?:yet\s+)?accepted)\b/;
/** An earlier reply of the Director's, cited. */
const CITE = rx(String.raw`(?:you\s+(?:just\s+)?(?:said|told\s+me|mentioned|claimed|wrote|answered|replied)|your\s+(?:last|earlier|previous|first|other)\s+(?:reply|answer|message|response))\b`);
const NUMBER = String.raw`(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|no|only)`;
/** A challenge to what was said. */
const CHALLENGE = new RegExp(String.raw`(?:\b(?:is|was)\s+(?:that|this|it)\s+(?:right|true|correct|so)\b|\bare\s+you\s+sure\b|\bnot\s+(?:right|correct|true)\b|\bwrong\b|\bincorrect\b|\bdouble-?check\b|\bcheck\s+(?:again|that)\b|\bverify\b|\bcontradict\w*|\bactually\b|\bbut\b|n't\b|\?\?|\bthere\s+(?:are|is|were)\s+${NUMBER}\b|\bin\s+the\s+records\b|\breally\b|\b(?:is|was|are|were|did|has|have)\s+(?:it|that|this|they|there)\s*(?:[,?]|$)|\bmixed\s+(?:that|it|them)\s+up\b|\bgot\s+(?:it|that|the\s+\w+(?:\s+\w+)?)\s+wrong\b|\bdoesn't\s+match\b|\bnot\s+what\s+you\s+said\b)`, "m");
/** A challenge that stands without a cited reply: "that's wrong", "are you sure", "you were wrong". */
const STRONG_CHALLENGE = /\b(?:(?:that's|that\s+is|it's)\s+(?:not\s+(?:right|true|correct)|wrong|incorrect)|(?:are\s+)?you\s+sure|you(?:\s+were|'re|\s+are)\s+wrong|double-?check\s+(?:that|this)|you\s+(?:mixed|got)\s+\w+\s+(?:up|wrong)|(?:that's\s+)?not\s+what\s+you\s+said|(?:you(?:'ve|\s+have)?\s+)?got\s+the\s+wrong\s+\w+|i\s+don't\s+think\s+(?:that's|that\s+is|it's|this\s+is)\s+(?:right|correct|true)|contradicts?)\b/;
/** Asking to be reminded, not disputing. */
const RECALL = /\b(?:remind\s+me|what\s+(?:did|were|was)|again|list)\b/;
/** How a thing is changed, of the app's operations; the creative "how can we make it feel…" is excluded below. */
const HOW_CHANGE = new RegExp(String.raw`\b(?:how\s+(?:do|can|could|would|should)\s+(?:i|we|you)|how\s+to|is\s+there\s+a\s+way|is\s+it\s+possible\s+to|(?:what's|what\s+is)\s+the\s+(?:right\s+|best\s+)?way\s+to|where\s+(?:do|can)\s+i|can\s+i|could\s+i)\b[^?]{0,50}?\b(?:${CHANGE_VERB}|${CHANGE_GERUND})\b`);
const IF_I_WANT = /\bif\s+i\s+(?:want|need|wanted)\b[^?]{0,200}\bwhat\s+(?:do|should)\s+i\s+do\b/;
/** A quality asked for, not an operation: "how can we make the story feel more hopeful". Length and framing are operations. */
const QUALITY = /\b(?:feel|feels|mood|emotional(?:ly)?|themes?|deepen|tension|dramatic|mysterious|hopeful|dreamier|poetic|warmer|stronger|better|convin\w*|believable|flat|more\s+(?!than\b)\w+)\b/;
/** A property a Shot's picture shows, asked of a numbered Shot ("how can I make shot 3 warmer"), not a feeling ("feel more alive"). */
const VISIBLE_QUALITY = /\b(?:warmer|cooler|colder|darker|brighter|lighter|softer|sharper)\b(?![^?]{0,30}\bfeel)/;
const OPERATION_QUALITY = /\b(?:longer|shorter|wider|tighter)\b/;
/** A creative request: ideas, judgment, taste or new writing rather than a record. */
/**
 * "GIVE ME THREE WAYS TO END THE SCENE" (round 5, I11; S5 RT31): a counted noun the Director is asked to supply, by STRUCTURE
 * and not by a list of nouns: give/show/offer/send me + a count + up to two modifiers + a noun + "to <verb>" or "for/on/about" a
 * thing that is not a record of the production. "Give me three shots", "show me three versions of the notes" and "give me three
 * drafts to review" name records and keep their path; "ways", "approaches", "takes on the opening" are the artist asking for ideas.
 */
const COUNT_WORD = String.raw`(?:a\s+few|a\s+couple(?:\s+of)?|several|some|\d+|one|two|three|four|five|six|seven|eight|nine|ten)`;
const RECORD_NOUN = String.raw`(?:shots?|versions?|drafts?|stills?|clips?|notes?|looks?|pitch(?:es)?|files?|renders?|exports?|cuts?|edits?|jobs?|passes)`;
const COUNTED_FOR_CREATIVE_WORK = String.raw`(?:give|show|offer|send)\s+me\s+${COUNT_WORD}\s+(?:(?!${RECORD_NOUN}\b)[a-z]+\s+){0,2}(?!${RECORD_NOUN}\b)[a-z]+\s+(?:to\s+[a-z]+|(?:for|on|about)\s+(?!(?:the\s+|a\s+|my\s+|our\s+|its\s+)?${RECORD_NOUN}\b))`;
const CREATIVE_IMPERATIVE = String.raw`(?:suggest|recommend|brainstorm|imagine|pitch\s+me|write|draft\s+(?:a|an|me|some)|describe|sketch|think\s+about|help\s+me|give\s+me\s+(?:\w+\s+){0,2}(?:ideas?|options|alternatives?|lines?)|${COUNTED_FOR_CREATIVE_WORK}|tell\s+me\s+(?:a|an|some)\s+(?:story|idea|ideas|joke|line))`;
const CREATIVE_LEAD = new RegExp(String.raw`^${CREATIVE_IMPERATIVE}\b`);
const CREATIVE_ASKED_OF_YOU = new RegExp(String.raw`^(?:can|could|would|will)\s+you\s+(?:please\s+)?${CREATIVE_IMPERATIVE}\b`);
/**
 * A COMPARISON OF FEEL OR MEANING (round 5, I13; S5 must-not-change hs-53): "what is the difference in feel between Shot 2 and
 * Shot 5", "how does Shot 2 differ in mood from Shot 5", "compare the tone of …". The comparison word (the CHANGED family's own)
 * is asked of a quality of the film's work, not of a record's history, so it is the Director's judgment, never a "what changed" status.
 */
const FEEL_WORD = String.raw`(?:feels?|mood|tone|atmosphere|vibe|energy|emotion\w*|meaning|themes?|rhythm|pacing|tension|spirit)`;
const COMPARE_WORD = String.raw`(?:differ\w*|difference|compar\w+|contrast\w*|similar\w*|alike|versus|vs)`;
const FEEL_COMPARE = new RegExp(String.raw`\b${COMPARE_WORD}\b[^?.!]{0,40}\b${FEEL_WORD}\b|\b${FEEL_WORD}\b[^?.!]{0,40}\b${COMPARE_WORD}\b`);
const CREATIVE_QUESTION = /\b(?:what\s+would|how\s+would\s+(?:you|it)|how\s+should|how\s+could|what\s+could|which\b[^?]{0,60}\b(?:best|better|stronger|suit|suits|fit)|(?:do|would)\s+you\s+(?:think|like|feel|prefer)|what\s+do\s+you\s+(?:think|feel|make)|how\s+do\s+you\s+feel|(?:is|are)\s+(?!you\b|anything\b|something\b)[^?]{0,50}\b(?:strong|weak|good|bad|enough|too\s+\w+|(?<!still\s)working(?!\s+on)|right\s+for|interesting|boring)|(?:does|do)\b[^?]{0,60}\bwork\b|could\s+(?:the|it|this|that)\b[^?]{0,60}\bbe\b|what\s+kind\s+of|any\s+ideas|ideas?\s+(?:for|to|on|about)|what\s+mood|if\b[^?]{0,80}\bwhat\s+would|which\b[^?]{0,60}\bwould\s+you\b|if\s+you\s+were\s+me|too\s+(?:much|many|little|few)|should\s+(?:i|we)\s+(?:accept|approve|adopt|choose|pick|keep|go\s+with|use|reject)|what\s+if|^should\s+(?:the|this|that|it|we|she|he|they)\b[^?]{0,60}\bbe\b|(?:do|would|could|can|will)\s+you\s+(?:\w+\s+)?(?:suggest|recommend|propose))\b/;
/**
 * A judgment of what a record lacks, asked yes or no: "does the story still need a twist", "is the cut still missing
 * something", "do the winter shots still lack warmth". What it lacks names no record of the production and no decision
 * ("does shot 5 still need a clip", "does the board need approving" ask the records), so it is creative work: deploy 204's
 * own reading of "still need" answered these with the steps left.
 */
/** "Don't", "doesn't", "didn't": a negated helper. */
const NEGATED = String.raw`(?:don't|doesn't|didn't)`;
const NEED_JUDGED = new RegExp(String.raw`^(?:${AUX}|${NEGATED})\b[^?]{0,60}?\b(?:needs?|lacks?|missing)\s+(?!to\b)(.+)$`);
function needJudged(t: string): string | null {
  const need = NEED_JUDGED.exec(t);
  /* What the ending (a story part) still needs is a judgment, whatever it names: "does the ending still need a final image". */
  const storyPart = need && /^\S+\s+the\s+(?:\w+\s+)?endings?\b/.test(t);
  return need && (storyPart || !recordIn(need[1])) && !decisionAsked(need[1]) && !REMAIN.test(need[1]) && !LIVE.test(need[1]) && !/^(?:anything|nothing)\b/.test(need[1]) ? need[0] : null;
}
/** The next step asked for, with a word between ("the next operational step"): the steps answer's question. */
const NEXT_STEP = /\bnext\s+(?:\w+\s+)?steps?\b/;
/** A thing of the film put to a purpose in it: "to open the film", "to close the movie". */
const FILM_PURPOSE = /\bto\s+(?:open|close|start|begin|end|finish|launch|kick\s+off|bookend)\s+(?:on\s+|with\s+)?(?:the|this|my|our)\s+(?:film|movie|piece)\b/;
/** The artist asking about their own decision: "did I", "have we". */
const ARTIST_ASKS = /\b(?:did|didn't|have|had|do)\s+(?:i|we)\b/;
/** A judgment asked with "should", when no records facet answers the clause: "which shot should be the climax". */
const CREATIVE_SHOULD = /\b(?:which\b[^?]{0,40}\bshould\b|what\s+should\s+(?:the|it|they|she|he|this|that|my|our)\b)/;
/** Greeting, thanks and acknowledgements with nothing else in them. */
const CHAT = /^(?:(?:hi|hello|hey|thanks?|thank\s+you|cheers|ok(?:ay)?|cool|great|nice|good|perfect|got\s+it|sounds\s+good|yes|no|sure|director|there|so\s+much|you|work|job|how\s+are\s+you(?:\s+today)?|on\s+the\s+\w+)[\s,!.?]*)+$/;

const SUBJECTS: readonly (readonly [DirectorRouteSubject, RegExp])[] = [
  ["shot-list", /\bshot\s+lists?\b/],
  ["notes", /\b(?:film\s+notes|notes|breakdown)\b/],
  ["story", /\b(?:story|stories|draft|drafts|treatment|fresh\s+take|idea)\b/],
  ["look", /\b(?:looks?\s+[abc]\b|(?:the|three|which|a|my|our|its|this|that)\s+looks?\b(?!\s+(?:like|at|into|of)\b)|pitch(?:es)?|directions?)/],
  ["style", /\bstyle\b/],
  ["cast", /\b(?:cast|characters?|outfit|wardrobe)\b/],
  ["places", /\b(?:places?|locations?)\b/],
  ["props", /\bprops?\b/],
  ["angles", /\b(?:angles|views|locations\s+plan)\b/],
  ["scenes", /\b(?:scenes?|scene\s+timing)\b/],
  ["blocking", /\bblocking\b/],
  ["board", /\b(?:storyboard|board)\b/],
  ["stills", /\b(?:stills|keyframes?|pictures?|images?|opening\s+image)\b|\b(?:the|a|its|each|every|which|this|that|opening|production)\s+(?:\w+\s+)?still\b(?!\s+(?:going|holding|waiting|running|working|there|here|in|at|on|be|is|has|have|need|needs|want|wants|loves?|feels?)\b)/],
  ["clips", /\b(?:clips?|(?<!fresh\s)takes?(?!\s+(?:a|an|the|it|her|him|them|out|off|over|place|long|time)\b)|video|animation|motion)\b/],
  ["shots", /\bshots?\b(?!\s+lists?\b)/],
  ["cut", /\b(?:cut|edit|editing|editor|export\w*|master|timeline|sequence)\b/],
  ["film", /\b(?:film|movie|project|piece)\b/],
  ["jobs", /\b(?:render\w*|jobs?|pass(?:es)?|queue(?!\s+of\b)\w*|planner|gpu)\b/],
];
/** The planning records a version question can be about (`records-answer.ts` versions); the rest are media or the cut. */
const PLANNING_SUBJECTS: ReadonlySet<DirectorRouteSubject> = new Set(["story", "notes", "look", "style", "cast", "places", "props", "angles", "scenes", "blocking", "shot-list"]);
const MEDIA_SUBJECTS: ReadonlySet<DirectorRouteSubject> = new Set(["shots", "stills", "clips", "board"]);

const hit = (pattern: RegExp, text: string) => pattern.exec(text)?.[0] ?? null;

/* ── what a clause is about: the production, or the film's own world ─────────────────────────────────────────────── */

/** A person in the film: the artist is "I" and the Director "you", so "she" and "he" are people in the story. */
const PERSON = /\b(?:she|he|her|him|his|hers|herself|himself)\b/;
/** A person in the film doing the thing asked about: "is she waiting", "did he add", "she changed", "he's her brother". */
const PERSON_SUBJECT = /\b(?:(?:is|was|are|does|did|has|had|will|would|can|could|should)\s+(?:she|he)|(?:she|he)(?:'s|\s+(?:is|was|has|had|does|did|will|would|can|could|\w+s|\w+ed)))\b/;
/** What a person in the film wears is the production's outfit record, not a story event: "what did I decide she wears". */
const WEARS = /\b(?:(?:is|was|does|did)\s+(?:she|he)\s+(?:wear|wearing)|(?:she|he)(?:'s|\s+(?:is|was))?\s+(?:wears?|wearing|wore))\b/g;
/**
 * A decision about what HAPPENS in the film: "did I decide whether she forgives him", "have I chosen how it ends", "did I
 * decide what happens at the end", "did I choose to have the stream frozen over by winter" (an outcome made to happen). Its complement is an event of the story, so the clause is the film's own world unless
 * the complement names a record of the production other than the story's own events ("did I decide when the export runs").
 */
const PLOT_DECISION = /\b(?:decid\w*|cho(?:se|sen|ose)|pick(?:ed)?|settled?)\s+(?:on\s+)?(?:whether|if|why|how|where|when|who|whom|what|to\s+(have|make|let|keep|get))\b(.*)$/;
/** Where something happens in the film, not a record of it: "in shot 3", "in this scene", "in the story", "what if". */
const DIEGETIC = /\b(?:in|at|on|during|through|into)\s+(?:(?:the|this|that|her|his)\s+)?(?:[a-z]+\s+)?(?:(?:shot|scene)(?:\s+\d+)?(?!\s+(?:timing|timings|list|lists|plan|plans|order|breakdown)\b)|story|world)\b|\bstory-?wise\b|\bwhat\s+if\b/g;
/**
 * "In the story", "in this story": the film's story, a record of the production (its drafts). Read as `DIEGETIC` reads it
 * (no records label of the route's own, as deploy 206), it never makes the turn the story's by itself (R′ review R6): with
 * nothing else of the film's world said, the turn keeps deploy 206's path and its records reading.
 */
/**
 * "On the last shot", "in shot 3", "in this scene": where in the film, read as `DIEGETIC` reads it, but alone it says
 * nothing of the film's world (set S review, 2026-11-26: "did we go with that golden hour warming and the lens flare on
 * the last shot" is a look decision): with nothing else of the world said, deploy 206's path and its records reading.
 */
const SHOT_PLACE = /\b(?:in|at|on|during|through|into)\s+(?:(?:the|this|that|her|his)\s+)?(?:[a-z]+\s+)?(?:shot|scene)(?:\s+\d+)?\b/g;
/**
 * "In the story" BY WHAT IT IS ATTACHED TO (R′ review R7, rule c): a question asked of something of the film's world
 * ("is anything still burning in the story", "what's left of the village in the story", "what happens next in the story")
 * is the story's; one anchored on the artist's own production acts or records — a decision, a change, a version, the
 * notes, a draft, the next step, what is left to do — keeps deploy 206's records reading.
 */
function storyAttached(read: string, outside: string): boolean {
  if (!new RegExp(THE_STORY.source).test(read)) return false;
  return !(decisionAsked(read) || CHANGED.test(read) || DID_CHANGE.test(read) || NEXT_STEP.test(read) || /\b(?:approv\w*|accept\w*|keep|kept|versions?|notes?|drafts?)\b/.test(read)
    || /\bleft\s+(?:to\s+do|before|until)\b|\b(?:what(?:'s|\s+is)|anything|is\s+there\s+anything)\s+(?:still\s+)?left\s*$/.test(outside.trim())
    || SUBJECTS.some(([kind, pattern]) => kind !== "story" && pattern.test(outside)) || MORE_ANCHORS.test(outside));
}
/** "They" doing something after a helper ("what do they still need to find"); not a state, a look or a decision said of them ("are they done", "do they look right", "did they get approved"). */
const THEY_ACT = /\b(?:do|does|did|will|would|can|could|should)\s+they\s+(?!(?:(?:still|ever|really|all|both)\s+)?(?:get|got|be|been|look|looks|seem|need\s+(?:a|an|the|more|another|some)|have\s+(?:a|an|the|any))\b)(?:(?:still|ever|really|all|both)\s+)?[a-z]+/;
/** The object of a decision is a demonstrative ("that moment", "that") with no record kind, and the message told of a person before it. */
function toldMoment(t: string, decided: string, before: string, records: DirectorRouteRecords | null | undefined): boolean {
  const object = /^\s*(?:that|this|those|these)\b(?:\s+([a-z]+))?/.exec(t.slice(t.indexOf(decided) + decided.length));
  if (!object || object[1] && (recordIn(object[1]) || records?.names.has(object[1]) || REFERENCES.some(([, pattern]) => new RegExp(pattern.source).test(`that ${object[1]}`)))) return false;
  const told = asPersons(before, records?.people);
  if (!(PERSON.test(told) || PEOPLE.test(told))) return false;
  /* A told sentence whose subject is a record of the production ("shot 12 shows her opening the gate", "the jetty still has
     her waving", "the clip …"): "that" is the artifact, the production's (R′ review R8). */
  return !before.split(/[.!?;:,]|\s+(?:and|but)\s+/).some(sentence => artifactSubject(sentence));
}
/** The subject of a told sentence — its words before its first verb — is a record: a record kind, "shot 12", "the jetty still". */
function artifactSubject(sentence: string): boolean {
  const words = sentence.trim().match(/[a-z0-9']+/g) ?? [];
  const verb = words.findIndex(word => /^(?:shows?|showed|has|have|had|is|are|was|were|holds?|features?|contains?|keeps?|gets?|opens?|ends?|starts?)$|'s$/.test(word));
  const subject = words.slice(0, verb < 0 ? Math.min(4, words.length) : verb);
  if (!subject.length || /^(?:i|we|you|she|he|they)$/.test(subject[0])) return false;
  const phrase = subject.join(" ");
  /* A Shot label's word alone is the film's world ("the snow is coming down"); with a record kind it is the artifact ("the jetty still"). */
  return productionNounIn(phrase) || productionNounIn(`the ${phrase}`) || recordIn(phrase.replace(/\bstills?\b/g, " "));
}
/**
 * "They" doing something, read as people of the film only by what it does (R′ review R8): a bare "they" with no antecedent
 * is neutral, so the verb decides — a production act ("what do they still need to finish", "to render", "to fix") is the
 * production's; anything else people do ("to find", "to lose") is theirs.
 */
function theyAct(text: string): boolean {
  const act = THEY_ACT.exec(text);
  if (!act) return false;
  /* The time anchor decides first (R′ review R9): "before the winter", "before the snow comes", "in the story" are the film's
     world; "before the export", "before we render" are the production's. */
  const anchor = /\b(?:before|after|until|till|by\s+the\s+time|when|once)\s+(.+)$/.exec(text.slice(act.index))?.[1] ?? (/\bin\s+(?:the|their|this)\s+story\b/.test(text) ? "the story" : null);
  if (anchor !== null) return anchor === "the story" || !(recordIn(anchor.replace(/\bstills?\b/g, " ")) || productionNounIn(anchor) || /\b(?:i|we|you)\b/.test(anchor)
    || /\b(?:render\w*|export\w*|upload\w*|generat\w*|queue\w*|deliver\w*|publish\w*|review\w*|approv\w*|lock\w*|cut|edit\w*|grade|mix\w*|deadline)\b/.test(anchor));
  const verb = /\b(?:need|needs|have|has|want|wants|try|tries)\s+to\s+([a-z]+)/.exec(text.slice(act.index))?.[1] ?? act[0].split(/\s+/).at(-1)!;
  return !/^(?:finish|finished|do|done|complete|render|rerender|export|approve|review|fix|build|make|edit|check|upload|generate|shoot|reshoot|cut|grade|lock|deliver|wrap|redo|retake|sync|mix|master)$/.test(verb);
}
/** People of the film named together ("the two of them", "both of them"): persons, as a pronoun is. */
const PEOPLE = /\b(?:the\s+(?:two|three|four)\s+of\s+them|both\s+of\s+them)\b/;
/** People of the film as the subject after a helper ("did the two of them settle on a place"): as "did she", the story check first. */
const PEOPLE_SUBJECT = new RegExp(String.raw`\b(?:do|does|did|will|would|can|could|should|have|has|had|are|were)\s+${PEOPLE.source}`);
const THE_STORY = /\b(?:in|at|on|during|through|into)\s+(?:the|this|that)\s+(?:[a-z]+\s+)?story\b/g;
/** Said of the story outright: never a records question, whatever record it names. */
const STORY_OUTRIGHT = /\bstory-?wise\b|\bwhat\s+if\b/;
/**
 * A CHARACTER'S story closing the clause ("what's the next step in their story", "in Bandwidth's story"): the film's own
 * world. "The story" is the film's story, a record of the production (its drafts): it never makes a turn the story's by
 * itself (R′ review R6), so "what's the next step in the story" keeps deploy 206's steps answer.
 */
const IN_STORY = /\bin\s+(?:their|her|his|(?!(?:film|movie|project|piece|studio|app)'s\b)[a-z]+'s)\s+story$/;
/** Records of the production beyond the subject words: versions, the steps, the app. */
const MORE_ANCHORS = /\b(?:versions?|v\d+|steps?|stages?|studio|app|brief|planning|design)\b/;
/** Words that say nothing about what a clause is about; a clause left with others, and no record named, is about something else. */
const NEUTRAL = new Set(("i me my mine we us our you your it its this that these those they them their there here anything everything something nothing all any else other "
  + "one ones what which who whom whose where when why how is are am was were be been being do does did doing done have has had having can could will would should shall may "
  + "might must need needs get got go going gone make made start begin share finish finished export render ready yet still again now right moment currently today yesterday "
  + "tonight morning earlier already ever just actually really honestly please hey okay quick bit lot lost think know mean sure looked checked asked said told saw see "
  + "the and but for with from about into onto over under after before until then soon since once while long much many more most less far so very too not no yes "
  + "last first next least also only even back off out up down way thing things work time times part if finishes finishing starts starting ends ending happen happens "
  + "comes coming gets getting").split(" "));
const STRIP = [LIVE, REMAIN, CHANGED, DID_CHANGE, NOW, ACTIVITY, PROPOSED, CITE].map(pattern => new RegExp(pattern.source, "g"));
const STRIP_DECIDED = new RegExp(DECIDED.source, "g");
const INFO_HEAD = new RegExp(String.raw`^${INFO_IMPERATIVE}\b`);
/**
 * RECORD REFERENCES THE SUBJECT WORDS LEAVE OUT (repair R, 2026-11-26): a look named by what it is ("the dusk look", "the
 * two looks"), the ending, an option named by what it is ("the dusk one", "the boat one"), this film ("this one"). They
 * name a record without its kind's own word, so they are read only AFTER the story check, and a clause naming any other
 * thing of the film's own world beside them stays with the model ("did I keep the old one alive"). `subject`: the record
 * kind a reference names, for the answer's aspects (null: an option of any kind).
 */
/** The words that open a reference: "the", "this", "which", "my" … */
const REFERENCE_HEAD = String.raw`\b(?:the|this|that|which|a|an|my|our|its)\s+(?:[a-z]+\s+)?`;
const REFERENCES: readonly (readonly [DirectorRouteSubject | null, RegExp])[] = [
  ["look", new RegExp(String.raw`${REFERENCE_HEAD}looks?\b(?!\s+(?:like|at|into|of)\b)`, "g")],
  /* "The ending" is the story's record when it is chosen ("which ending did I approve") and an event when it is told
     ("did I keep the ending sad"): it is a reference, so a thing of the film beside it keeps the clause with the model. */
  ["story", new RegExp(String.raw`${REFERENCE_HEAD}endings?\b`, "g")],
  ["film", /\bthis\s+one\b/g],
  [null, new RegExp(String.raw`${REFERENCE_HEAD}ones?\b`, "g")],
];
/** Words that come before a thing of the film ("the boat", "her hope"), so the word after them is a thing, not a verb. */
const DETERMINER = /^(?:the|a|an|this|that|my|our|her|his|its|which|what)$/;
/** Words a verb follows ("anything moving", "still don't move"): the word after them is not a thing of the film. */
const VERB_PLACE = new RegExp(String.raw`^(?:i|we|you|they|it|anything|something|can|${NEGATED})$`);
/**
 * The film's own things a clause names once its records, facets and function words are read (`read`: the clause with
 * those words blanked, position for position) — "the boat", "the ice", "her hope". A word in a verb's place in the
 * clause as written ("anything moving", "it's all just sitting there", "still don't move"), and a contraction, is not a
 * thing of the film; a word after a blanked one keeps its own neighbour ("did I keep the old one ALIVE").
 */
function filmThings(clause: string, read: string, projectWords: ReadonlySet<string>): string[] {
  const tokens = [...clause.matchAll(/[a-z']+/g)];
  return tokens.filter((token, at) => {
    const word = token[0], bare = word.replace(/'s$/, ""), before = tokens[at - 1]?.[0] ?? "";
    if (read.slice(token.index, token.index + word.length) !== word) return false;
    if (bare.length < 3 || NEUTRAL.has(bare) || projectWords.has(bare) || /'(?:re|m|ve|d|ll|t)$/.test(word)) return false;
    if (VERB_PLACE.test(before)) return false;
    return !(/^[a-z]{3,}(?:ing|ed)$/.test(bare) && !DETERMINER.test(before));
  }).map(token => token[0]);
}
const blank = (match: string) => " ".repeat(match.length);

/* ── this film's own record names ───────────────────────────────────────────────────────────────────────────────── */

/** The most names the route reads from a project, and the most words it keeps from them: bounded, whatever the film. */
export const DIRECTOR_ROUTE_RECORD_NAMES_MAX = 200;
const RECORD_WORDS_MAX = 600;
/** What the route reads a film's record names from: the project it already has (no store read). */
export interface DirectorRouteRecordSource {
  readonly shots?: readonly { readonly label?: string | null }[] | null;
  readonly locationDescriptors?: Readonly<Record<string, { readonly name?: string | null }>> | null;
  readonly castDescriptors?: Readonly<Record<string, { readonly name?: string | null }>> | null;
}
/**
 * THIS FILM'S OWN RECORD NAMES, as the words the route matches (repair R): its Shots' labels ("Glass Lantern Detail") and
 * its places' names (`names`, word -> the record kind), and its cast's names (`people`: persons in the film, never a
 * record of the production by themselves). Deterministic, linear and bounded (`DIRECTOR_ROUTE_RECORD_NAMES_MAX` names of
 * each kind, `RECORD_WORDS_MAX` words); never recorded on a provenance.
 */
export interface DirectorRouteRecords {
  readonly names: ReadonlyMap<string, DirectorRouteSubject>; readonly people: ReadonlySet<string>;
  /** Each Shot label and place name whole, as `phraseWords` reads it ("dawn at the farmhouse entry"): an exact record name. */
  readonly labels?: ReadonlySet<string>;
}
/** A stretch of words as whole words, possessives read as their noun ("Glass Lantern Detail's" -> "glass lantern detail"). */
const phraseWords = (text: string) => directorRouteWords(text.slice(0, 200)).replace(/'s\b/g, "").split(/[^a-z0-9]+/).filter(Boolean).join(" ");
export function directorRouteRecords(project: DirectorRouteRecordSource): DirectorRouteRecords {
  const names = new Map<string, DirectorRouteSubject>(), people = new Set<string>(), labels = new Set<string>();
  const read = (labels: readonly (string | null | undefined)[], add: (word: string) => void) => {
    for (const label of labels.slice(0, DIRECTOR_ROUTE_RECORD_NAMES_MAX)) for (const word of directorRouteWords((label ?? "").slice(0, 200)).split(/[^a-z]+/)) {
      if (word.length >= 3 && !NEUTRAL.has(word) && names.size + people.size < RECORD_WORDS_MAX) add(word);
    }
  };
  read((project.castDescriptors ? Object.values(project.castDescriptors) : []).map(person => person.name), word => people.add(word));
  read((project.shots ?? []).map(shot => shot.label), word => { if (!people.has(word)) names.set(word, "shots"); });
  read((project.locationDescriptors ? Object.values(project.locationDescriptors) : []).map(place => place.name), word => { if (!people.has(word) && !names.has(word)) names.set(word, "places"); });
  /* A whole label is a record's exact name unless it is only a cast name ("Bandwidth"). */
  for (const label of [...(project.shots ?? []).map(shot => shot.label).slice(0, DIRECTOR_ROUTE_RECORD_NAMES_MAX),
    ...(project.locationDescriptors ? Object.values(project.locationDescriptors) : []).map(place => place.name).slice(0, DIRECTOR_ROUTE_RECORD_NAMES_MAX)]) {
    const whole = phraseWords(label ?? "");
    if (whole && whole.split(" ").some(word => !people.has(word))) labels.add(whole);
  }
  return { names, people, labels };
}
/** A record of the production named in a stretch of words, beside the story's own events ("story", "the ending", "idea"). */
const recordIn = (text: string) => SUBJECTS.some(([subject, pattern]) => subject !== "story" && pattern.test(text)) || MORE_ANCHORS.test(text) || /\bdrafts?\b/.test(text);
/**
 * The clause with this film's cast names read as persons ("she", or "her" before a possession), so that the story check
 * reads a cast member as it reads a pronoun: "did Bandwidth choose the red door" is a person doing the thing, "what did I
 * decide Bandwidth wears" is the outfit. A name before a record word ("the Bandwidth shots") names the records.
 */
function asPersons(t: string, people: ReadonlySet<string> | undefined): string {
  if (!people?.size) return t;
  return t.replace(/[a-z]+(?:'s)?/g, (word, at: number) => {
    if (!people.has(word.replace(/'s$/, ""))) return word;
    return word.endsWith("'s") ? "her" : recordIn(/^\s*([a-z']*)/.exec(t.slice(at + word.length))![1]) ? word : "she";
  });
}
/**
 * A version told by what HAPPENS in it: "did I go with the version where the town floods", "the draft in which the bridge
 * falls", "the one with the bridge collapsing". A grammatical rule, not a word list: after a version, a draft, an option,
 * a take or an ending, a relative clause naming no record of the production whose subject is people ("where they meet")
 * or is followed by an action verb (-s or -ed after where / in which, -ing after with) is an event of the story. A state
 * ("the version where the light is warmer") is not: a copula is no action.
 */
const EVENT_RELATIVE = /\b(?:versions?|drafts?|ones?|takes?|endings?)\s+(where|in\s+which|with)\s+(.+)$/;
function eventRelative(read: string): boolean {
  const relative = EVENT_RELATIVE.exec(read);
  if (!relative || recordIn(relative[2])) return false;
  const tokens = relative[2].match(/[a-z']+/g) ?? [], from = DETERMINER.test(tokens[0] ?? "") ? 1 : 0;
  if (tokens[from] === "they") return true;
  const action = (word: string) => relative[1] === "with" ? /^[a-z]{3,}ing$/.test(word) : /^[a-z]{3,}(?:s|ed)$/.test(word) && !/ss$/.test(word) && !NEUTRAL.has(word);
  return tokens.slice(from + 1, from + 4).some(action);
}
/** The facets besides a decision: a record name resolves only as the object of the artist's own decision, alone. */
const OTHER_FACETS = [LIVE, REMAIN, CHANGED, DID_CHANGE, PROPOSED, CITE];
/**
 * THIS FILM'S RECORD NAMES AS THE OBJECT OF THE ARTIST'S OWN DECISION ("did I approve the lantern close-up", "did we keep
 * the farmhouse one"): each word of the clause that is a word of this film's Shot labels or place names, and not a word of
 * the film's own name, is blanked as a record. Only in a clause that asks the artist's decision
 * and no other facet, so "is the water still running" (a stream in the film) is never read against a Shot's label.
 */
function resolveNames(t: string, rest: string, records: DirectorRouteRecords | null | undefined, projectWords: ReadonlySet<string>): { readonly rest: string; readonly kinds: readonly DirectorRouteSubject[] } {
  if (!records?.names.size || !ARTIST_ASKS.test(t) || !decisionAsked(t) || OTHER_FACETS.some(pattern => pattern.test(t)) || NOW.test(t) && ACTIVITY.test(t)) return { rest, kinds: [] };
  const kinds: DirectorRouteSubject[] = [];
  let out = rest;
  [...t.matchAll(/[a-z']+/g)].forEach(token => {
    const kind = records.names.get(token[0]);
    if (!kind || projectWords.has(token[0]) || out.slice(token.index, token.index + token[0].length) !== token[0]) return;
    out = out.slice(0, token.index) + blank(token[0]) + out.slice(token.index + token[0].length);
    if (!kinds.includes(kind)) kinds.push(kind);
  });
  return { rest: out, kinds };
}
/* ── whose state a records word asks about: its grammatical subject (repair R, round 3) ──────────────────────────── */

/** A word that helps a verb ("is", "did", "has", "anything" …): unit A's own `AUX`, read as one word. */
const AUX_WORD = new RegExp(`^${AUX}$`);
const WH_WORD = new RegExp(`^${WH}$`);
/** A pronoun subject: what the message named before it ("one" stands for a named option: "the jetty one"). */
const PRONOUN = /^(?:it|they|them|one|ones)$/;
/** A word that ends a noun phrase ("the machines IN the core"). */
const PREPOSITION = /^(?:in|on|at|of|by|to)$/;
/** The records word of an asking clause and where it stands: running, left, changed, a decision (`DECIDED`), busy right now. */
function facetAt(t: string): { readonly start: number; readonly end: number; readonly after: boolean; readonly decision: boolean } | null {
  const found = [LIVE, REMAIN, CHANGED].map(pattern => ({ match: pattern.exec(t), after: pattern !== CHANGED, decision: false }))
    .concat([{ match: decisionAt(t), after: false, decision: true }, { match: NOW.test(t) ? ACTIVITY.exec(t) : null, after: true, decision: false }])
    .filter(row => row.match).sort((a, b) => a.match!.index - b.match!.index)[0];
  if (found) return { start: found.match!.index, end: found.match!.index + found.match![0].length, after: found.after, decision: found.decision };
  /* "did the planner change it": the verb ends the match; its subject stands between the helper and the verb. */
  const did = DID_CHANGE.exec(t);
  return did ? { start: did.index + did[0].lastIndexOf(" ") + 1, end: did.index + did[0].length, after: false, decision: false } : null;
}
type Side = "production" | "story" | "open";
/**
 * What a noun phrase is: the production's (a record kind, a reference, this film's Shot label or place name, the film's own
 * name, the artist or the Director); a person or a thing of the film's own world (anything else named); or open (no noun:
 * "what", "anything", "it"). A pronoun ("it", "they", "them") is what the message named before it, or open when it named
 * nothing (it then points at an earlier turn the route cannot read).
 */
function nounSide(phrase: string, before: Antecedent, agent: boolean, projectWords: ReadonlySet<string>, records: DirectorRouteRecords | null | undefined): Side {
  const tokens = phrase.match(/[a-z']+/g) ?? [];
  /* A trailing "still", "ever" or "actually" is the verb's, not the noun's ("is the ferry STILL running"). */
  while (tokens.length && NEUTRAL.has(tokens.at(-1)!) && !PRONOUN.test(tokens.at(-1)!)) tokens.pop();
  /* The noun is what stands before its first preposition ("the MACHINES in the core"); a record kind anywhere in the phrase
     makes it the production's ("the check on the whole MOVIE"). */
  const cut = tokens.findIndex(word => PREPOSITION.test(word)), words = cut >= 0 ? tokens.slice(0, cut) : tokens;
  const phraseRead = tokens.join(" "), own = (word: string) => !NEUTRAL.has(word) && (projectWords.has(word) || !!records?.names.has(word));
  if (!words.length || WH_WORD.test(words[0])) return "open";
  if (/^(?:i|we|you)$/.test(words[0]) || SUBJECTS.some(([, pattern]) => pattern.test(phraseRead)) || MORE_ANCHORS.test(phraseRead)
    || REFERENCES.some(([, pattern]) => new RegExp(pattern.source).test(phraseRead))) return "production";
  if (PERSON.test(words.join(" "))) return "story";
  /* This film's names resolve a noun only whole: every word of it is the film's ("the jetty", not "the old man" for a label "Old Bridge"). */
  const named = words.filter(word => !NEUTRAL.has(word.replace(/'s$/, "")) && !DETERMINER.test(word));
  if (named.length) return named.every(own) ? "production" : "story";
  if (!words.some(word => PRONOUN.test(word))) return "open";
  /* The last subject the message resolved, else a record kind it named ("…the Film Notes. Are THEY locked in"). */
  if (before.side !== "open") return before.side;
  const said = before.text;
  if (SUBJECTS.some(([, pattern]) => pattern.test(said)) || MORE_ANCHORS.test(said)) return "production";
  /* With nothing named before: only people decide beside the artist ("did THEY choose a place to bury him"), and what is
     going on BETWEEN or WITH "them" is theirs; "are they done yet" points at an earlier turn and stays open. */
  return PERSON.test(said) || agent && !words.includes("it") ? "story" : "open";
}
/**
 * WHAT AN OPERATION'S OBJECT NAMES (S1 boundary, 2026-11-27), read by this route's own noun resolution (`nounSide`), for
 * the operation catalogue's reading of an operational request (`directorOperationalRequest`): a record of the production
 * ("the Film Notes", "shot 3", "the next pass", "this one"); a person of the film (a pronoun, or a cast member of this
 * film: "her fate", "Mara"); another thing of the film's own world ("the twist", "a softer tone"); or nothing named
 * ("everything", or a pronoun the words before it do not resolve). `before`: the message's words before the object, a
 * pronoun's antecedent ("…in the story, save IT"). Pure.
 */
export type DirectorRouteObjectSide = "production" | "person" | "world" | "open";
export function directorRouteObjectSide(object: string, before: string, context: DirectorQuestionRouteContext = {}): DirectorRouteObjectSide {
  const words = directorRouteWords(object.slice(0, DIRECTOR_ROUTE_MAX_CHARS)), said = directorRouteWords(before.slice(0, DIRECTOR_ROUTE_MAX_CHARS));
  const projectWords = new Set(directorRouteWords(context.projectName ?? "").split(/[^a-z']+/).filter(Boolean));
  const side = nounSide(words, { text: said, side: "open" }, false, projectWords, context.records);
  if (side === "production") return "production";
  if (side === "open") return "open";
  return PERSON.test(asPersons(words, context.records?.people)) || PEOPLE.test(words) ? "person" : "world";
}
/**
 * WHETHER AN OPERATION'S OBJECT IS A RECORD OF THE PRODUCTION (S1 boundary review M1), read by its HEAD NOUN, the last word
 * of the phrase (an English noun phrase ends on its noun): "the Film Notes", "shot 3", "the next pass", "the board", "the
 * still", "the look"; a version ("version 2", "v3") or a record reference ("the dusk look", "this one", "the dusk one");
 * or this film's own Shot label or place name. A word of the film's own world in that place is no record, whatever
 * modifies it: "a few more shot IDEAS", "the darker ENDING", "this IDEA", "the LAKE", "some TENSION". The story's own
 * events ("the ending") are the film's world here, as the route reads them. Pure.
 */
export function directorRouteObjectRecord(object: string, context: DirectorQuestionRouteContext = {}): boolean {
  const words = directorRouteWords(object.slice(0, DIRECTOR_ROUTE_MAX_CHARS));
  if (MORE_ANCHORS.test(words) || recordNamed(words, context.records)) return true;
  if (REFERENCES.some(([kind, pattern]) => kind !== "story" && new RegExp(pattern.source).test(words))) return true;
  /* The last word itself, a common one included ("the STILL" on shot 2 is a Still). */
  const last = (words.match(/[a-z']+/g) ?? []).map(word => word.replace(/'s$/, "")).filter(word => word.length >= 2).at(-1);
  if (!last) return false;
  return recordIn(last) || recordIn(`the ${last}`) || !!context.records?.names.has(last) && !context.records.people.has(last);
}
/**
 * A QUALIFIER OF AN OPERATIONAL REQUEST IS CREATIVE WORK (P2, 2026-11-27). "Render the scene in watercolor.": the request
 * on the record is answered by the server, and what the artist asked the record to be ("the scene in watercolor") is given
 * to the model (`directorOperationalRemainder`). Its words name a record ("the scene"), so the route alone could read them
 * as a records question and answer with a status; they are the Director's reasoning by construction. The route is read as
 * always and its act is recorded as `creative`, with why, on the provenance it already carries. Pure.
 */
export function directorCreativeQualifierRoute(text: string, context: DirectorQuestionRouteContext = {}): DirectorQuestionRoute {
  const route = directorQuestionRoute(text, context);
  return { ...route, decision: "route", act: "creative", labels: [], abstain: null,
    evidence: [...route.evidence, "a qualifier of an operational request: what the artist asked the record to be, creative work"] };
}
/**
 * THE DIRECTOR'S OWN GUIDANCE ASKED ABOUT OR CORRECTED, WITH AN EDITOR SEQUENCE OPEN (round 2, protocol 6 diagnosis class 1).
 * The message intent read it as a guidance correction or an explanation request (`message-intent.ts`), so it is not an edit;
 * the route held `correct-reply` and abstained, and the abstention kept deploy 206's Editor-cut read, which answered every
 * such question with the cut's status (c4-01..08). The Director's reasoning about its own advice is the model's, from the
 * records and the operation catalogue in its pack, never a records status: recorded as `creative`, with why. Pure.
 */
export function directorGuidanceRoute(text: string, context: DirectorQuestionRouteContext = {}): DirectorQuestionRoute {
  const route = directorQuestionRoute(text, context);
  return { ...route, decision: "route", act: "creative", labels: [], abstain: null,
    evidence: [...route.evidence, "the Director's own guidance asked about or corrected with the Editor open: the Director's reasoning, never the cut's status"] };
}
/**
 * AN OUTCOME MADE TO HAPPEN ("did I choose to have the stream frozen over", "to let the lantern burn out", "to make him
 * stay") is the story's only when its object is someone or an event of the film, and only once this film's own record
 * names have been read: an object that resolves to the production — a record kind, a look or option, the film's own name,
 * a whole Shot label or place name ("did I choose to keep the glass lantern detail") — is the production's, and an object
 * that is neither ("to keep the jetty wide" where no label names the jetty) is left to the other checks.
 */
function outcomeStory(verb: string, complement: string, projectWords: ReadonlySet<string>, records: DirectorRouteRecords | null | undefined): boolean {
  /*
   * ONE FIXED ORDER over the whole object phrase (R′ review R6), so neither a word's position nor one more word flips it:
   *   1. an exact record name — a whole Shot label or place name, or the title read whole — is the production's
   *      ("to keep Bandwidth steps inside", "to keep Dawn at the Farmhouse Entry");
   *   2. so is a record kind named as a noun ANYWHERE in it, wherever a cast name or pronoun stands ("the shot of Bandwidth
   *      opening the door", "the still of her at the window", "the dawn one");
   *   3. a cast member or a pronoun for one, with neither, is someone of the film ("to keep Bandwidth at the door");
   *   4. the production's remaining names (its record kinds and references, the title's and labels' words), as in 206.
   */
  /* 0. A story clause ("let the guard take the last shot", "have the crew cut the rope"): its own nouns are the story's. */
  if (causativeClause(verb, complement)) return true;
  const tokens = [...complement.matchAll(/[a-z']+/g)], title = titleAt(tokens, projectWords, records?.people);
  if (title.size || recordNamed(complement, records)) return false;
  if (productionNounIn(complement)) return false;
  if (personIn(tokens, title, records?.people)) return true;
  if (nounSide(complement, { text: "", side: "open" }, false, projectWords, records) === "production") return false;
  const words = (complement.match(/[a-z']+/g) ?? []).filter(word => !NEUTRAL.has(word) && !DETERMINER.test(word));
  /* Someone in it, a "let" (let it happen), or a participle after its noun ("the stream FROZEN over"): an event. */
  /* …but letting an element of the production happen ("let the music play over the credits") is the production's. */
  return PERSON.test(complement) || verb === "let" && !PRODUCTION_ELEMENT.test(words.slice(0, 2).join(" ")) || words.slice(1).some(word => /^[a-z]{3,}(?:ed|en)$/.test(word));
}
/**
 * A record kind named as a noun in an outcome's object (rule 2): a shot, still, take, clip, version, draft, frame,
 * sequence, cut, card or track after a determiner, a possessive or an ordinal ("the shot of Bandwidth", "Bandwidth's
 * still"), or with its number ("shot 4"); and the reference "the … one(s)" ("the dawn one", "the one where she opens the
 * door"). The same words as verbs or adverbs carry no determiner ("let him cut the rope", "keep her still").
 */
const PRODUCTION_NOUN = /\b(?:(?:the|a|an|this|that|these|those|each|every|which|any|all|both|my|our|first|last|final|opening|closing|\d+|[a-z]+'s)\s+(?:[a-z'-]+\s+)?(?:shots?|stills?|takes?|clips?|versions?|drafts?|frames?|sequences?|cuts?|cards?|tracks?)|(?:shots?|stills?|takes?|clips?|versions?|drafts?|frames?|sequences?|cuts?|cards?|tracks?)\s+\d+|(?:the|this|that|these|those|which)\s+(?:[a-z'-]+\s+)?ones?)\b/;
/** A finite verb after a name: an -s form, not a possessive, a double s or a word that only ends in s. */
const FINITE_VERB = /^(?!(?:always|towards|afterwards|besides|upwards|downwards|backwards|forwards|sideways|perhaps|unless|this|thus|plus|was|has|does|is|as|its|yes|whereas|outdoors|indoors)$)[a-z]{2,}[^s']s$/;
/**
 * A STORY CLAUSE as an outcome's object (R′ review R7, rule a): "let / have / make / get" + an agent + a bare verb with
 * what follows it ("let the guard take the last shot", "have the hunters' shots echo through the valley", "have the crew
 * cut the rope") is something made to happen in the film, so the record kinds inside it are the story's too. Not one:
 * an agent that is the artist, the Director or the app, or a record of the production itself ("make the image warm in
 * the last shot", unless something of the film owns it: "the hunters' shots"); a verb only the production does ("have the
 * clip render again") or a verb of how a thing looks ("make the jetty look colder"); and a participle, a comparative or
 * an adjective or a gerund in place of the verb ("have shot 4 re-rendered", "make the clips longer", "make the sky stormy",
 * "make the bridge crossing the opener").
 */
function causativeClause(verb: string, complement: string): boolean {
  if (!/^(?:have|make|let|get)$/.test(verb)) return false;
  const tokens = complement.match(/[a-z']+/g) ?? [];
  for (let at = 1; at <= Math.min(4, tokens.length - 1); at++) {
    const word = tokens[at], after = tokens[at + 1];
    if (!after || !(DETERMINER.test(after) || PREPOSITION.test(after) || /^(?:through|across|into|onto|over|out|up|down|away|back|off|home|together|again|him|her|them|it|us|me|each|every)$/.test(after))) continue;
    if (!/^[a-z]{2,}$/.test(word) || NEUTRAL.has(word) || DETERMINER.test(word) || PREPOSITION.test(word) || /(?:ed|en|er|est|ly|ing|ful|ous|ic|less|(?<!e)al|(?<!m)ble|[mpdgkz]y)$/.test(word)
      || /[^s]s$/.test(word) || /^(?:re-?)?(?:render|export|generate|upload|queue|shoot|cut|grade|take|do|make)$/.test(word) && !STORY_AGENT(tokens.slice(0, at))
      || /^(?:look|looks|seem|feel|appear|sound|read)$/.test(word)) continue;
    const agent = tokens.slice(0, at);
    if (/^(?:i|we|you|me|us)$/.test(agent[0]) || agent.some(w => /^(?:app|studio|director|cockpit)$/.test(w))) return false;
    return STORY_AGENT(agent);
  }
  return false;
}
/** An agent of the film's world: a person or a thing of the film, never a record of the production unless something of the film owns it ("the hunters' shots"). */
function STORY_AGENT(agent: readonly string[]): boolean {
  const phrase = agent.join(" ");
  if (agent.some(word => /'$|'s$/.test(word) && !recordIn(word.replace(/'s?$/, "").replace(/\bstills?\b/, "")) && !PRODUCTION_ELEMENT.test(word.replace(/'s?$/, "")))) return true;
  return !PRODUCTION_ELEMENT.test(phrase) && !productionNounIn(phrase) && !productionNounIn(`the ${phrase}`) && !recordIn(phrase.replace(/\bstills?\b/g, " ")) && !REFERENCES.some(([kind, pattern]) => kind !== "story" && new RegExp(pattern.source).test(phrase));
}
/**
 * An element of the production, never an agent of the film's world (R′ review R8): "have the titles roll over the last
 * shot", "have the music fade out at the end of the cut", "let the music play over the credits" are the cut's.
 */
const PRODUCTION_ELEMENT = /\b(?:titles?|credits?|music|score|soundtrack|sound|audio|tracks?|fades?|cuts?|clips?|shots?|takes?|camera|framing|frames?|lens|edit|transitions?|captions?|subtitles?|voice-?over|narration|grade|look)\b/;
/**
 * THE ONE PRODUCTION-NOUN DETECTOR (R′ review R9), used by every rule — the object rule, the story clause's agent and the
 * told sentence — so none can drift: a record kind as a noun (`PRODUCTION_NOUN`), where "still" is a Still only as a
 * noun. Before a verb, a participle, a place or a state it is the adverb ("the snow still falls on her", "the war still
 * going", "the guard still waiting"); before what a picture holds it is the Still ("the jetty still has her waving").
 */
const STILL_ADVERB = /\bstill(?=\s+(?!(?:has|have|had|shows?|showed|holds?|features?|contains?|keeps?)\b)(?:[a-z]+(?:ing|ed|en|s)|going|holding|waiting|there|here|in|at|on|be|alive|open|need|fall|run|burn|stand|wait)\b)/g;
function productionNounIn(text: string): boolean {
  return PRODUCTION_NOUN.test(text.replace(STILL_ADVERB, "yet"));
}
/** An exact record name in a stretch of words (rule 1): a whole Shot label or place name of this film. */
function recordNamed(phrase: string, records: DirectorRouteRecords | null | undefined): boolean {
  if (!records?.labels?.size) return false;
  const words = ` ${phraseWords(phrase)} `;
  for (const label of records.labels) if (words.includes(` ${label} `)) return true;
  return false;
}
/**
 * The film's title read whole (rule 1): the words of a run of two or more of its words (its own small words may stand
 * between), one of them no cast name ("Bandwidth Four Seasons"); never a cast name alone ("Bandwidth").
 */
function titleAt(tokens: readonly RegExpExecArray[], projectWords: ReadonlySet<string>, people: ReadonlySet<string> | undefined): ReadonlySet<number> {
  const bare = (at: number) => tokens[at][0].replace(/'s$/, ""), title = new Set<number>();
  for (let at = 0; at < tokens.length; at++) {
    if (NEUTRAL.has(bare(at)) || !projectWords.has(bare(at))) continue;
    let end = at;
    while (end < tokens.length && projectWords.has(bare(end))) end++;
    const run = tokens.slice(at, end).map((_, k) => at + k).filter(k => !NEUTRAL.has(bare(k)));
    if (run.length >= 2 && run.some(k => !people?.has(bare(k)))) for (const k of run) title.add(k);
    at = Math.max(at, end - 1);
  }
  return title;
}
/**
 * A person in an outcome's object (rule 3): a cast name or a pronoun, not a word of the title read whole; a possessive
 * ("Bandwidth's close-up", "his coat") modifies the noun after it. A record kind beside the person is rule 2's.
 */
function personIn(tokens: readonly RegExpExecArray[], title: ReadonlySet<number>, people: ReadonlySet<string> | undefined): boolean {
  return tokens.some((token, at) => {
    /* A possessive modifies the noun after it ("Bandwidth's close-up", "his coat"): that noun is the object, read below. */
    const word = token[0], after = tokens[at + 1]?.[0];
    if (title.has(at) || word.endsWith("'s")) return false;
    /* A cast name before a finite verb ("Bandwidth steps inside", "Bandwidth opens the door") is a sentence, which an
       outcome's object cannot be ("keep her inside", "have Zero meet her"): it names a record, as a Shot label does (rule 1). */
    if (people?.has(word) && after && FINITE_VERB.test(after)) return false;
    const person = people?.has(word) || /^(?:she|he|him|herself|himself)$/.test(word)
      || word === "her" && (!after || PREPOSITION.test(after) || /^[a-z]{3,}(?:ing|ed|en)$/.test(after));
    return person;
  });
}
/** What the message said before a clause, and the side of the last subject it resolved: a pronoun's antecedent. */
interface Antecedent { readonly text: string; readonly side: Side }
/**
 * The subject of a question's records word, by word order: after the helper that opens the question ("is THE FERRY still
 * running", "what did I approve"), else the word or the phrase from its last determiner just before the helper ("when the
 * ice comes THE FERRY is stuck", "list everything I have accepted"; a "which takes" phrase asks rather than names); with no
 * helper, only a phrase that opens with a determiner ("the boat one still going").
 */
function subjectWords(lead: readonly string[]): readonly string[] {
  /* A helper opens the question: the first word, after a lone "what", or after a comma ("…a while ago, IS it …"). */
  const opening = lead.findLastIndex((word, at) => AUX_WORD.test(word) && (at === 0 || lead[at - 1] === "," || at === 1 && WH_WORD.test(lead[0])));
  if (opening >= 0) {
    const rest = lead.slice(opening + 1).filter(word => word !== ","), next = rest.findIndex(word => AUX_WORD.test(word));
    /* "is THAT the same as …": a word standing for a noun (not "that look") is the whole subject; what follows is said of it. */
    const alone = NEUTRAL.has(rest[0] ?? "") && (!DETERMINER.test(rest[0]) || DETERMINER.test(rest[1] ?? "") || NEUTRAL.has(rest[1] ?? ""));
    return alone ? rest.slice(0, 1) : next >= 0 ? rest.slice(0, next) : rest;
  }
  const words = lead.filter(word => word !== ","), helper = words.findIndex(word => AUX_WORD.test(word));
  if (helper < 0) return DETERMINER.test(words[0] ?? "") ? words : [];
  /* "list everything I HAVE accepted": a word standing for a noun just before the helper is its subject. */
  const prior = words[helper - 1] ?? "", from = words.slice(0, helper).findLastIndex(word => DETERMINER.test(word));
  return NEUTRAL.has(prior) && !DETERMINER.test(prior) ? [prior] : from >= 0 ? words.slice(from, helper) : [];
}
/**
 * WHOSE STATE THE RECORDS WORD ASKS ABOUT (lead decision, round 3): its grammatical subject. A records status needs that
 * subject to be the production's: "is the ferry still running", "did the old man ever accept the boy", "what's left of the
 * village" ask about the film's own world and are the model's, whatever deploy 204's reading of "running", "accept" or
 * "left" would answer. The subject is what stands between the clause's helper and the records word ("is THE FERRY still
 * running"), or, when the clause asks "what" of it, what follows "of", "with" or "between" ("what's left OF THE VILLAGE").
 * An elided subject ("what's left before Deep Core is finished") or no noun at all is open: deploy 205's reading stands.
 */
function subjectSide(t: string, before: Antecedent, projectWords: ReadonlySet<string>, records: DirectorRouteRecords | null | undefined): Side {
  const facet = facetAt(t);
  if (!facet) return "open";
  const lead = t.slice(0, facet.start).match(/[a-z']+|,/g) ?? [], verb = t.slice(facet.start, facet.end);
  /* A records word only the production does ("rendering", "queued", "exported": the jobs' and the cut's own record words)
     needs no subject read: no one in the film renders ("is the blue grade still RENDERING"). */
  /* A person's own act as the subject ("is HER TURN still rendering", "his fall") is the film's world, whatever the verb
     (round 2, S3 RT10); a record of hers ("her still", "her clip") is the production's. */
  const subjectPhrase = subjectWords(lead).join(" ").replace(/(?:\s+(?:still|ever|actually|really|now))+\s*$/, "");
  if (/^(?:her|his|their)\s+[a-z]+/.test(subjectPhrase) && !/\b(?:stills?|clips?|shots?|takes?|renders?|keyframes?|pictures?|images?|versions?|drafts?|outfits?|scenes?)\b/.test(subjectPhrase)) return "story";
  if (SUBJECTS.some(([kind, pattern]) => (kind === "jobs" || kind === "cut") && pattern.test(verb))) return "production";
  /* A decision said in the passive names what was decided, not who decided: "has the winter grade BEEN accepted", "did they
     GET approved". */
  if (facet.decision && (/^(?:been|being|got|get\w*)$/.test(lead.at(-1) ?? "") || /^(?:is|are|was|were)$/.test(lead[0] ?? "") && /(?:ed|en)$/.test(verb))) return "open";
  /* A pronoun's antecedent may stand earlier in this very clause ("I hit render on shot 4, is IT doing anything"). */
  const antecedent = { text: `${before.text} ${t.slice(0, facet.start)}`, side: before.side };
  const subject = subjectWords(lead).join(" "), side = nounSide(subject, antecedent, facet.decision, projectWords, records);
  /* "Is the crossing still happening": an event, though a Shot's label holds the word — the subject resolves only by a label
     word, no record kind, so it is the film's event, not that Shot's status (R7, rule d). */
  const noun = subject.replace(/(?:\s+(?:still|ever|actually|really|now))+\s*$/, "");
  if (side === "production" && /\b(?:happening|going\s+on)$/.test(verb) && !recordIn(noun) && !REFERENCES.some(([, pattern]) => new RegExp(pattern.source).test(noun))
    && (noun.match(/[a-z']+/g) ?? []).filter(word => !NEUTRAL.has(word) && !DETERMINER.test(word)).every(word => records?.names.has(word) && !projectWords.has(word))) return "story";
  if (side !== "open" || !facet.after) return side;
  const told = /^\s*(?:of|with|between)\s+(.+)$/.exec(t.slice(facet.end));
  return told ? nounSide(told[1], antecedent, true, projectWords, records) : "open";
}

/**
 * WHETHER A CLAUSE IS ABOUT THE FILM'S OWN WORLD rather than the production, so that no records facet may label it. The
 * test rests on what the clause's noun phrases RESOLVE to (repair R, 2026-11-26):
 *   1. THE STORY CHECK FIRST, ahead of every record and decision word: a person in the film (a pronoun, or a cast member
 *      of this film: `asPersons`) does the thing, the story is named outright, the artist decided what HAPPENS ("did I decide whether
 *      she forgives him"), or a version is told by an event ("the version where the town floods") — what a person wears
 *      is the outfit record and is read as one first;
 *   2. deploy 205's record subjects named outside where things happen in the film: the production;
 *   3. a person, or a place in the film: the story;
 *   4. record references the subject words leave out (`REFERENCES`), and this film's own record names as the object of
 *      the artist's decision (`resolveNames`), when nothing else of the film's own world is named;
 *   5. otherwise any thing of the film the production vocabulary does not hold ("is the boat stuck in the ice").
 * `anchored`: a record of the production is named.
 */
interface ClauseWorld {
  /** The film's own world: "said" when a person, a plot decision, the story or a place in the film is named; "things" when only things of the film the production vocabulary does not hold are. */
  readonly story: "said" | "things" | null;
  readonly anchored: boolean;
  readonly references: readonly DirectorRouteSubject[];
}
function clauseWorld(t: string, projectWords: ReadonlySet<string>, records?: DirectorRouteRecords | null): ClauseWorld {
  let worn = false;
  const persons = asPersons(t, records?.people).replace(WEARS, () => { worn = true; return " outfit "; });
  const read = t.replace(WEARS, " outfit ");
  const decided = PLOT_DECISION.exec(read), plot = decided?.[2];
  const plotStory = plot !== undefined && (decided![1] ? outcomeStory(decided![1], plot, projectWords, records)
    : !(recordIn(plot) || REFERENCES.some(([kind, pattern]) => kind !== "story" && new RegExp(pattern.source).test(plot))));
  if (PERSON_SUBJECT.test(persons) || PEOPLE_SUBJECT.test(read) || STORY_OUTRIGHT.test(read) || IN_STORY.test(read) || plotStory || eventRelative(read)) {
    return { story: "said", anchored: false, references: [] };
  }
  const outside = read.replace(DIEGETIC, " ");
  if (worn || SUBJECTS.some(([, pattern]) => pattern.test(outside)) || MORE_ANCHORS.test(outside)) return { story: null, anchored: true, references: worn ? ["cast"] : [] };
  const placed = read.replace(THE_STORY, " ").replace(SHOT_PLACE, " ");
  if (PERSON.test(read) || PEOPLE.test(read) || placed.replace(DIEGETIC, " ") !== placed || storyAttached(read, outside)) return { story: "said", anchored: false, references: [] };
  /* "What do they still need to find": people doing something, where nothing of the production is named (R7, rule d). */
  if (theyAct(read) && !recordIn(read) && !REFERENCES.some(([kind, pattern]) => kind !== "story" && new RegExp(pattern.source).test(read))) return { story: "said", anchored: false, references: [] };
  if (outside !== read) return { story: "things", anchored: false, references: [] };
  let rest = outside.replace(INFO_HEAD, blank);
  const references: DirectorRouteSubject[] = [];
  let referenced = false;
  for (const [subject, pattern] of REFERENCES) rest = rest.replace(pattern, match => { referenced = true; if (subject && !references.includes(subject)) references.push(subject); return blank(match); });
  const named = resolveNames(outside, rest, records, projectWords);
  rest = named.rest;
  for (const kind of named.kinds) { referenced = true; if (!references.includes(kind)) references.push(kind); }
  for (const pattern of [...STRIP, STRIP_DECIDED]) rest = rest.replace(pattern, blank);
  const things = filmThings(outside, rest, projectWords).length > 0;
  return { story: things ? "things" : null, anchored: !things && referenced, references: things ? [] : references };
}

/* ── the route ──────────────────────────────────────────────────────────────────────────────────────────────────── */

/**
 * THE ROUTE FOR A TYPED QUESTION. Deterministic and bounded: each clause is read once for its act and its facets, and
 * the labels are scored from them. Abstains on weak or conflicting evidence (deploy 204's behaviour for the turn).
 */
export function directorQuestionRoute(text: string, context: DirectorQuestionRouteContext = {}): DirectorQuestionRoute {
  const declined = (abstain: string): DirectorQuestionRoute => ({ version: DIRECTOR_ROUTE_VERSION, stage: "deterministic", subjects: [], decision: "abstain", labels: [],
    act: "ask", confidence: 0, margin: 0, abstain, evidence: [], anchored: false });
  /* Only Films are routed: their records answers are the ones measured; every other piece keeps deploy 204's path. */
  if (context.film === false) return declined("not a Film: deploy 204's path");
  if (text.length > DIRECTOR_ROUTE_MAX_CHARS) return declined(`longer than ${DIRECTOR_ROUTE_MAX_CHARS} characters: not read`);
  const words = directorRouteWords(text);
  const projectWords = new Set(directorRouteWords(context.projectName ?? "").split(/[^a-z']+/).filter(Boolean));
  /* The film's own name is no record of it ("Bandwidth: Four Seasons (take 7)": "take 7" names the film, not a clip). */
  const named = withoutFilmName(words, context.projectName);
  /* "cut" the verb on a planning or story record is no subject "cut" (`directorCutVerbOnRecord`). */
  const subjects = SUBJECTS.filter(([subject, pattern]) => pattern.test(named) && !(subject === "cut" && directorCutVerbOnRecord(named))).map(([subject]) => subject);
  const evidence: string[] = [];
  const score = new Map<DirectorRouteLabel, number>();
  let raised = 0;
  const raise = (label: DirectorRouteLabel, value: number, why: string) => { raised++; if (value > (score.get(label) ?? 0)) score.set(label, value); evidence.push(`${label}: ${why}`); };
  let anchored = false;
  const base = { version: DIRECTOR_ROUTE_VERSION, stage: "deterministic" as const, subjects };
  if (!words || CHAT.test(words) && !STRONG_CHALLENGE.test(words)) return { ...base, decision: "route", labels: [], act: "chat", confidence: STRONG, margin: STRONG - DIRECTOR_ROUTE_CHOOSE, abstain: null, evidence: ["chat: a greeting or an acknowledgement"], anchored };

  /* A DISPUTE OF AN EARLIER REPLY reads the whole message: the cited reply and the challenge are often two sentences. */
  const cite = hit(CITE, words), challenge = hit(CHALLENGE, words), strongChallenge = hit(STRONG_CHALLENGE, words);
  const parts = clauses(words);
  const answered = cite ? parts.findIndex(clause => CITE.test(clause.text)) : -1;
  const restated = answered >= 0 && parts.slice(answered + 1).some(clause => !clause.asking);
  if (cite && (challenge || restated)) raise("correct-reply", STRONG, `"${cite}" … ${challenge ? `"${challenge}"` : "a statement after it"}`);
  else if (strongChallenge) raise("correct-reply", STRONG, `"${strongChallenge}"`);
  else if (cite && RECALL.test(words)) raise("suggested", MEDIUM, `recalls "${cite}"`);
  /* A cited reply with no dispute is not a correction asked for: unless it is creative work, deploy 204's path reads it. */
  const undisputed = cite && !score.size ? `cites "${cite}" without disputing it` : null;

  /* A PROPOSAL CITED in one sentence and asked about in another: "You proposed some moves earlier. What were they?" */
  const cited = hit(PROPOSAL_CITED, words);
  if (cited && parts.some(clause => clause.asking) && !score.has("correct-reply")) raise("suggested", STRONG, `"${cited}" asked about`);
  let creative: string | null = null, request: string | null = null, story: string | null = null, recall: string | null = null;
  let said: Antecedent = { text: "", side: "open" };
  for (const clause of parts) {
    /* What the message said before this clause, and its last subject: a pronoun's antecedent ("…is the ferry still running…, or is it already stuck"). */
    const before = said, side = subjectSide(clause.text, before, projectWords, context.records);
    said = { text: `${said.text} ${clause.text}`, side: side === "open" ? said.side : side };
    const t = clause.text;
    /* Whether an earlier clause of THIS message raised a label: a judgment or a quality asked in this clause is tested on its own (round 5, I12). */
    const raisedBefore = raised;
    /* A DECISION ASKED ABOUT (recall, by structure: `recallOf`), the story check included: the decisions aspect answers it. */
    const recalled = recallOf(t, clause.asking, projectWords, context.records);
    if (recalled) {
      /* The recall is its own reading; deploy 212's decision words label the clause as they always did ("approved"), and no
         other word does (the per-miss words repair R withdrew stay withdrawn). */
      const decided = decisionAsked(t);
      if (decided) raise("approved", /^(?:built|based)/.test(decided) ? MEDIUM : STRONG, `"${decided}"`);
      evidence.push(`recall: a decision about ${recalled} asked about`); recall ??= recalled; anchored = true;
      /* A reference names its record kind without the kind's word ("the dusk look"): the answer's aspects read it as named. */
      for (const subject of clauseWorld(t, projectWords, context.records).references) if (!subjects.includes(subject)) subjects.push(subject);
      continue;
    }
    /* HOW A THING IS CHANGED, of the app's operations; a quality asked for is creative work. */
    const how = hit(HOW_CHANGE, t) ?? hit(IF_I_WANT, t);
    /* How the DIRECTOR would do it, or feels about it ("how do you feel about the pacing of the cut"), is its judgment, not how a record is changed. */
    if (how && /^(?:how\s+(?:do|does|would|could|should|can|might)\s+you\b)/.test(t)) { creative ??= `"${how}" asks the Director's judgment`; continue; }
    if (how) {
      /* A quality asked of no record ("how can we make it feel warmer") is creative work; of a record ("how can I make shot 3 warmer") it is how that record is changed. */
      if (QUALITY.test(t) && !OPERATION_QUALITY.test(t) && !IF_I_WANT.test(t) && !(VISIBLE_QUALITY.test(t) && /\bshots?\s*#?\s*\d+/.test(t))) creative ??= `"${how}" asks for a quality`;
      else raise("how-to-change", STRONG, `"${how}"`);
      continue;
    }
    /* A DIRECT REQUEST TO CHANGE SOMETHING: a change verb leading the clause, or a wish for a different state. */
    const lead = t.replace(REQUEST_HEAD, "");
    const imperative = NOT_A_CHANGE_LEAD.test(lead) ? null : hit(LEADING_CHANGE, lead);
    if (imperative) {
      if (/^(?:make|give)\b/.test(imperative) && /\b(?:ideas?|suggestions?|options)\b/.test(t)) creative ??= `"${imperative}" asks for ideas`;
      else { request ??= `"${imperative}" leads the clause`; raise("change-request", STRONG, request); }
      continue;
    }
    const wish = clause.question ? null : hit(WISH, t);
    if (wish) { request ??= `"${wish}"`; raise("change-request", MEDIUM, request); continue; }
    /* CREATIVE WORK: ideas, judgment, taste or new writing. */
    const feel = READINESS.test(t) ? null : hit(FEEL_COMPARE, t);
    const creativeLead = hit(CREATIVE_LEAD, lead) ?? hit(CREATIVE_ASKED_OF_YOU, t) ?? feel;
    /* Whether the film is ready to go out ("is it good to go") is its records', never a judgment of quality. */
    const creativeAsk = clause.asking && !READINESS.test(t) ? hit(CREATIVE_QUESTION, t) ?? needJudged(t) : null;
    /* "Suggest the next operational step": asking for the next step is the records' steps answer, never creative work;
       the next step "in their story" is the story's. */
    const stepAsked = NEXT_STEP.test(t) && !IN_STORY.test(t);
    if ((creativeLead || creativeAsk) && !stepAsked) creative ??= `"${creativeLead ?? creativeAsk}"`;
    if (!clause.asking) continue;
    /* THE RECORDS FACETS, in an asking clause about the production; never one about the film's own world. */
    const labelled = score.size;
    const world = clauseWorld(t, projectWords, context.records);
    /*
     * A DECISION ASKED OF THE FILM'S OWN CONTENT, PUT TO A PURPOSE IN THE FILM (round 5, I10; S5 RT04): "did I pick the cherry
     * blossoms to open the film, or the meadow?" Here "the film" is where the things go, not the record asked about, and it made
     * the whole clause read as the production's ("pick" raised approved, and a status answered it). Read without that purpose
     * phrase, the clause is a decision between things the production's vocabulary does not hold: the Director's story reading.
     * A record in the object ("did I pick the board to open the film") keeps its labels.
     */
    const bare = t.replace(FILM_PURPOSE, " ");
    if (bare !== t && ARTIST_ASKS.test(t) && decisionAsked(bare) && !recordIn(bare)) {
      const inner = clauseWorld(bare, projectWords, context.records);
      if (inner.story) { story ??= "a decision asked of things of the film, put to a purpose in it"; evidence.push(`story: ${story}`); continue; }
    }
    if (world.story || side === "story") {
      const facet = hit(LIVE, t) ?? hit(REMAIN, t) ?? hit(CHANGED, t) ?? hit(DID_CHANGE, t) ?? decisionAsked(t) ?? hit(NEXT_STEP, t);
      if (facet) evidence.push(`story: "${facet}" is asked of the film's own world`);
      /*
       * The film's own world SAID (a person, a plot decision, an event-told version, the story or a place in the film), with
       * a records word asked of it, or with no record of the production beside it ("where she is from the first shot to the
       * last" keeps deploy 204's records reading). Things alone the production vocabulary does not hold are weaker evidence
       * ("what problems remain", "did I approve the jetty sunset"): those keep deploy 204's path, as in deploy 205.
       */
      /* People of the film as the subject ("did the two of them settle on a place", "what do they still need to find"): theirs, whatever they act on. */
      const peopleAct = theyAct(t) || PEOPLE_SUBJECT.test(t);
      if (world.story === "said" && (facet || !recordIn(t) || peopleAct) || side === "story") story ??= facet ?? "the film's own world is named";
      /* A decision asked of things alone, set against each other ("have I approved the frozen stream under the bridge, OR ONLY the
         crossing"), with no record of the production said: the artist is asking about the film's things, and a status of the
         film's approvals names neither (S4 RT03). A single thing ("did I approve the jetty sunset") keeps deploy 204's path. */
      else if (world.story === "things" && !recordIn(t) && decisionAsked(t) && /\bor\s+(?:(?:only|just)\s+)?(?:the|a|an)\b|\b(?:accept\w*|approv\w*|decid\w*|cho(?:se|sen|ose)|pick\w*|settl\w*|agree\w*|confirm\w*)\s+that\s+(?:the|a|an|her|his|its|it|she|he)\b/.test(t)) story ??= "a decision asked of things of the film, set against each other or stated as a fact of it";
      if (!creative && raised === raisedBefore) { const judged = hit(CREATIVE_SHOULD, t) ?? hit(QUALITY, t); if (judged) creative = `"${judged}"`; }
      continue;
    }
    /* A decision about "that moment" just told of people in the film ("…she finally understands. did I approve that moment"). */
    const decidedOf = decisionAsked(t);
    if (decidedOf && toldMoment(t, decidedOf, before.text, context.records)) {
      story ??= `"${decidedOf}" of what was just told of the film's world`; evidence.push(`story: ${story}`); continue;
    }
    const proposed = hit(PROPOSED, t);
    if (proposed && !/^(?:suggest|recommend|propose)/.test(lead)) raise("suggested", PROPOSED_ONLY_MEDIUM.test(proposed) ? MEDIUM : STRONG, `"${proposed}"`);
    const live = hit(LIVE, t);
    if (live) raise("running", STRONG, `"${live}"`);
    else if (NOW.test(t) && ACTIVITY.test(t)) raise("running", MEDIUM, `"${hit(NOW, t)}" with "${hit(ACTIVITY, t)}"`);
    const remain = hit(REMAIN, t);
    const remainAsked = remain ?? (stepAsked ? hit(NEXT_STEP, t) : null);
    if (remainAsked && (stepAsked || !creativeLead && !creativeAsk)) raise("left", /^where\s+are\s+we$/.test(remainAsked) ? MEDIUM : STRONG, READINESS.test(t) ? `readiness "${remainAsked}"` : `"${remainAsked}"`);
    const changed = hit(CHANGED, t) ?? hit(DID_CHANGE, t);
    if (changed && !creativeAsk && !feel) raise("changed", STRONG, `"${changed}"`);
    const decided = decisionAsked(t);
    if (decided) raise("approved", /^(?:built|based)/.test(decided) ? MEDIUM : STRONG, `"${decided}"`);
    if (score.size > labelled && world.anchored) {
      anchored = true;
      /* A reference names its record kind without the kind's word: the answer's aspects read it as named. */
      for (const subject of world.references) if (!subjects.includes(subject)) subjects.push(subject);
    }
    /* A judgment or a quality, where no records facet answered the message so far, is creative work. */
    if (raised === raisedBefore && !creative) {
      const judged = hit(CREATIVE_SHOULD, t) ?? hit(QUALITY, t);
      if (judged) creative = `"${judged}"`;
    }
  }

  const chosen = DIRECTOR_ROUTE_LABELS.filter(label => (score.get(label) ?? 0) >= DIRECTOR_ROUTE_CHOOSE);
  const uncertain = DIRECTOR_ROUTE_LABELS.filter(label => { const value = score.get(label) ?? 0; return value >= DIRECTOR_ROUTE_UNCERTAIN && value < DIRECTOR_ROUTE_CHOOSE; });
  const records = chosen.filter(label => label !== "change-request" && label !== "how-to-change");
  if (creative) evidence.push(`creative: ${creative}`);
  /*
   * CORRECT-REPLY IS HELD (lead's decision after the blind grade, 2026-11-25: it measured worse at class level on the
   * held-out set, both graders). The label is still read and recorded, but a turn carrying it, alone or with any other
   * label, abstains: exactly deploy 204's path.
   */
  if (chosen.includes("correct-reply")) {
    return { ...base, decision: "abstain", labels: chosen, act: request ? "request" : creative ? "creative" : "ask", confidence: score.get("correct-reply")!, margin: 0,
      abstain: DIRECTOR_ROUTE_CORRECT_REPLY_HELD, evidence, anchored };
  }
  /* A change request is never read for records: the whole turn is the request's (unit C owns its handling). */
  if (request) {
    const value = score.get("change-request")!;
    return { ...base, decision: "route", labels: ["change-request", ...chosen.filter(label => label === "how-to-change")], act: "request", confidence: value,
      margin: value - DIRECTOR_ROUTE_CHOOSE, abstain: null, evidence, anchored };
  }
  /* Creative work beside a records facet: which one the artist wants is not clear, so deploy 204 answers it. */
  if (creative && records.length) {
    return { ...base, decision: "abstain", labels: [], act: "creative", confidence: Math.min(...records.map(label => score.get(label)!)), margin: 0,
      abstain: `creative work (${creative}) beside a records question (${records.join(", ")})`, evidence, anchored };
  }
  if (creative && !chosen.length) return { ...base, decision: "route", labels: [], act: "creative", confidence: MEDIUM, margin: MEDIUM - DIRECTOR_ROUTE_CHOOSE, abstain: null, evidence, anchored };
  /* An earlier reply cited and not disputed: the correction is not asked for; deploy 204's path reads the turn. */
  if (undisputed) return { ...base, decision: "abstain", labels: [], act: "ask", confidence: 0, margin: 0, abstain: undisputed, evidence, anchored };
  /*
   * A RECORDS WORD ASKED OF THE FILM'S OWN WORLD, and no records question beside it (repair R, 2026-11-26): "did I approve
   * of her decision to leave", "what's left of her". Deploy 205 gave these deploy 204's path, whose own reading of the
   * words answered several with a records status; the film's own world is the Director's reasoning, never a status.
   */
  if (story && !chosen.length && !uncertain.length) return { ...base, decision: "route", labels: [], act: "story", confidence: MEDIUM, margin: MEDIUM - DIRECTOR_ROUTE_CHOOSE, abstain: null, evidence, anchored };
  if (!chosen.length && uncertain.length) {
    const top = Math.max(...uncertain.map(label => score.get(label)!));
    return { ...base, decision: "abstain", labels: [], act: "ask", confidence: top, margin: DIRECTOR_ROUTE_CHOOSE - top, abstain: `weak evidence for ${uncertain.join(", ")}`, evidence, anchored };
  }
  if (!chosen.length) return { ...base, decision: "route", labels: [], act: "ask", confidence: MEDIUM, margin: MEDIUM - DIRECTOR_ROUTE_CHOOSE, abstain: null, evidence, anchored, ...(recall ? { recall } : {}) };
  const confidence = Math.min(...chosen.map(label => score.get(label)!));
  const margin = Math.min(confidence - DIRECTOR_ROUTE_CHOOSE, ...uncertain.map(label => DIRECTOR_ROUTE_CHOOSE - score.get(label)!));
  return { ...base, decision: "route", labels: chosen, act: "ask", confidence, margin, abstain: null, evidence, anchored, ...(recall ? { recall } : {}) };
}

/* ── the route's own readers, for the message's intent (`message-intent.ts`): one reading of the words, not a second ── */

/**
 * A QUALITY OF THE FILM'S OWN CONTENT ASKED FOR ("warmer", "darker", "more tense"), by the route's own quality words (round 5, I15):
 * creative direction, which the pack's guidance rows read to answer a change of feel as advice instead of an operation refused.
 * Not a length or a size ("longer", "wider"), which an operation changes.
 */
export function directorQualityAsked(text: string): boolean {
  const words = directorRouteWords(text);
  return (QUALITY.test(words) || VISIBLE_QUALITY.test(words)) && !OPERATION_QUALITY.test(words);
}
/** The route's clauses of a message (sentences, and parts joined before a new question word), each with whether it asks. */
export function directorRouteClauses(text: string): readonly { readonly text: string; readonly asking: boolean; readonly question: boolean }[] {
  return text.length > DIRECTOR_ROUTE_MAX_CHARS ? [] : clauses(directorRouteWords(text));
}
/** The route's readers of a clause, shared with the message's intent so neither drifts: a request's head, how a thing is changed, a cited or disputed reply, a wish. */
export const DIRECTOR_ROUTE_READERS = Object.freeze({ requestHead: REQUEST_HEAD, howChange: HOW_CHANGE, ifIWant: IF_I_WANT, cite: CITE, strongChallenge: STRONG_CHALLENGE,
  wish: WISH, leadingChange: LEADING_CHANGE, notAChangeLead: NOT_A_CHANGE_LEAD, info: INFO_HEAD });

/* ── a decision asked about: recall, by the question's structure (V1 closeout, Builder INTENT, fix round) ───────── */

/*
 * NO DECISION-VERB LIST. Protocol 5's B3 wordings, and a reviewer's 25 fresh ones, showed that any list of decision verbs
 * ("went with", "signed off", "settle on" …) misses the next ordinary wording ("gave the notes the green light", "said yes
 * to look B", "opted for", "voted for"). A recall is read from what the question IS: it asks (or the artist says they cannot
 * remember), it is oriented to the past or to a record's standing now, the artist is its subject or the record's standing
 * is asked in the passive, and it names a decision-bearing object in the product's OWN closed vocabulary (`DECISION_OBJECT`).
 * What the verb is does not matter. It is not a recall when the clause asks the Director to do or judge something, asks
 * advice, belongs to another records facet (what is live, left, changed or proposed), asks about an operation of the
 * production (a render, an export, an upload, a pass) or is about a person inside the film (the route's story check).
 */
/** The artist saying they cannot remember, or asking to be reminded: a question in a statement's form. */
const REMEMBER = /\b(?:do|did|can|could)\s+you\s+(?:remember|recall)\b|\bi\s+(?:forget|forgot|can't\s+remember|cannot\s+remember|don't\s+remember|can't\s+recall|don't\s+recall)\b|\bremind\s+me\b|\bi'm\s+not\s+sure\s+(?:if|whether)\s+(?:i|we)\b/;
/** The Director asked to do something (not to remind, tell or show), or asked for its judgment or advice. */
const ASKED_OF_DIRECTOR = /\b(?:can|could|would|will)\s+you\s+(?!(?:please\s+)?(?:remember|recall|remind|tell|show|list|check|confirm|say)\b)|\b(?:can|could|shall|would)\s+we\b|\blet's\b|\b(?:should|shall|ought|must)\s+(?:i|we)\b|\b(?:i|we)\s+(?:should|ought|might\s+want)\b|\bwhich\b[^?]{0,60}\b(?:should|would)\b|\bwhat\s+would\b|\b(?:do|would)\s+you\s+(?:think|recommend|suggest|prefer|advise|like)\b|\bif\s+you\s+were\b|\bwhat\s+if\b|\bhelp\s+(?:me|us)\b/;
/**
 * AN EVALUATION OR A COMPARISON, NOT A RECORD'S STANDING (final round #1): "the right lens", "the wrong grade", "works better",
 * "too loud", "strong enough", "X or the new draft". A verdict the artist gave ("marked as good", "flagged as the keeper") is the
 * record itself and is read before this.
 */
/* …and a verb of judgment: "overdo", "overcook", "underplay", "rush" (how well it was done, not what was decided). */
const EVALUATION = /\b(?:right|wrong|best|worst|better|worse|good|bad|strong|weak|enough|too\s+\w+|works?|working|rush(?:ed|ing)?)\b|\b(?:over|under)(?!all\b|lay|ride\b|head\b|line\b)[a-z]{2,}\b|\bor\s+(?:the|a|my|our|this|that)\s+(?:new|other|next|older|newer|earlier|later)\b/;
const MARKED_AS = /\b(?:mark(?:ed)?|flag(?:ged)?|rate[ds]?|tag(?:ged)?|call(?:ed)?|label(?:l?ed)?)\s+(?:\w+\s+){0,3}?as\s+(?:the\s+|a\s+)?\w+/;
/**
 * AN OPERATION ON CONTENT, NOT A DECISION (final round #1): the clause's own verb, after its subject ("did I TRIM shot 2", "did we
 * LOSE the lamp", "have I MUTED shot 7"), or its participle in the passive, is one of the production's operations (the Editor's
 * and the Studio's own verbs, every inflection). What was done to the material is its record's, never what was decided.
 */
const OPERATION_LEMMAS = ["trim", "fade", "mute", "unmute", "lower", "raise", "insert", "delete", "remove", "move", "place", "hold", "shorten", "lengthen", "split", "splice",
  "ripple", "dissolve", "crossfade", "cut", "drop", "swap", "reorder", "slide", "shift", "nudge", "extend", "add", "change", "fix", "edit", "render", "rerender", "export",
  "upload", "generate", "draw", "write", "make", "lose", "break", "redo", "reverse", "mix", "replace", "reframe", "crop", "zoom", "loop", "play", "run", "finish", "save",
  "create", "open", "close", "brighten", "darken", "speed", "slow", "retime", "rotate", "stabilize", "title", "caption", "overlay", "layer"];
const OPERATION_IRREGULAR = ["lost", "broke", "broken", "made", "drew", "drawn", "wrote", "written", "held", "ran", "slid", "put", "set"];
const OPERATION_FORMS = new Set([...OPERATION_IRREGULAR, ...OPERATION_LEMMAS.flatMap(lemma => {
  const stem = /[^e]e$/.test(lemma) ? lemma.slice(0, -1) : /^[a-z]*[^aeiou][aeiou][bdgmnprt]$/.test(lemma) && lemma.length <= 4 ? lemma + lemma.at(-1) : lemma;
  return [lemma, /(?:s|sh|ch|x|z|o)$/.test(lemma) ? `${lemma}es` : `${lemma}s`, lemma.endsWith("e") ? `${lemma}d` : `${stem}ed`, `${stem}ing`];
})]);
const CLAUSE_VERB = /\b(?:i|we)\s+(?:(?:already|ever|actually|really|finally|just|even|end(?:ed)?\s+up|go|went|get|got)\s+)*([a-z']+)|\b(?:is|are|was|were|been|get|got)\s+(?:[\w']+\s+){0,6}?([a-z]{3,}(?:ed|en))\b/g;
function operationVerb(t: string): string | null {
  for (const match of t.matchAll(CLAUSE_VERB)) { const verb = match[1] ?? match[2]; if (verb && OPERATION_FORMS.has(verb)) return verb; }
  return null;
}
/** Oriented to the past: a past helper or tense, or a time word that points back. */
const PAST = /\b(?:did|didn't|have|has|had|haven't|hasn't|was|were|wasn't|weren't|happened)\b|\b(?:in\s+the\s+end|so\s+far|yet|ever|already|last\s+time|earlier)\b|\b(?:i|we)\s+(?:[a-z]+ly\s+)?(?:[a-z]{2,}ed|went|gone|chose|chosen|took|kept|gave|said|got|left|sent|threw|stuck|told|thought|saw|ran|won|lost)\b/;
/** Oriented to a record's standing now: the live or current one, in force, in use, "the one we …", "are we still …ing". */
/* …a record given a standing now ("is the blocking signed off", "is the cast locked in"), what the film is using or built on, or the
   artist's own verdict or choice named ("what's my verdict on …"). */
const STANDING = /\b(?:the\s+)?(?:live|current|[a-z]{3,}ed|chosen|kept)\s+one\b|\bin\s+(?:force|use)\b|\bthe\s+one\s+(?:i|we|the\s+film)\b|\b(?:are|is|am)\s+(?:we|i|the\s+film|this\s+film|the\s+movie|it)\s+(?:still\s+|now\s+)?[a-z]{2,}ing\b|\bstill\s+(?:the|our|my)\b|\b(?:is|are)\s+(?:[\w']+\s+){0,6}?[a-z]{3,}(?:ed|en)(?:\s+(?:off|in|through|out|on))?\s*$|\b(?:my|our)\s+(?:verdicts?|decisions?|choices?|calls?|picks?)\b/;
/** The record's standing asked in the passive: "has the shot list been agreed", "was the board ever approved by me". */
const PASSIVE = /\b(?:is|are|was|were|been|being|get|gets|got)\s+(?:[\w']+\s+){0,6}?[a-z]{3,}(?:ed|en)\b/;
const ARTIST = /\b(?:i|we|my|our|me|us)\b/;
/** The production's own decision-bearing objects: its planning records, its media, its cut and its sound. A closed vocabulary of the app. */
const DECISION_OBJECT = /\b(?:anything|everything|so\s+far|notes|pitch(?:es)?|looks?|story|stories|cast|casting|endings?|openings?|shots?|stills|(?:the|a|its|this|that|opening)\s+still|clips?|(?:the|a|an|this|that|which|its|my|our|first|second|last|[a-z]+'s)\s+(?:[a-z]+\s+)?takes?(?!\s+(?:the|a|an|her|his|their|its|it|him|them|over|off|on|up|out|place|away)\b)|music|soundtrack|score|sound|audio|grade|grading|board|storyboard|cut|edit|sequence|master|versions?|drafts?|scenes?|scene\s+timing|blocking|shot\s+list|places?|locations?|props|angles|views|outfits?|wardrobe|costumes?|titles?|title\s+cards?|treatment|style|style\s+lock|directions?|options?|instructions?|verdicts?|palette)\b/;
/** Another facet or an operation owns the clause: what is live, left, changed or proposed; how to change; a render, an export, an upload, a pass. */
const NOT_A_DECISION = /\b(?:render\w*|export\w*|upload\w*|generat\w*|draw(?:n|ing|s)?|drew|queue\w*|finish\w*|creat\w*|wr[io]te|written|play\w*|come\s+out|came\s+out|turn(?:ed)?\s+out|how\s+many|how\s+long|show(?:s|n|ed)?)\b/;
/** A verb, a record and a bare word closing the clause: the record given a quality ("keep the ending sad"), never a version chosen. */
const OBJECT_COMPLEMENT = /\b(?:keep|kept|keeping|make|made|making|leave|left|want|wanted|get|got)\s+(?:the|this|that|my|our|its)\s+(?:[a-z]+\s+)?(?:endings?|story|openings?|looks?|shots?|stills?|clips?|cut|music|grade)\s+(?!(?:for|on|in|of|to|with|at|as|from|by|about|after|before|or|and|so|yet|now|then|version|draft|one)\b)[a-z]+\s*$/;
/** "In the story" closing a phrase (not "the story draft"): deploy 206's own reading (R′ review R6/R7). */
const IN_THE_STORY = /\b(?:in|at|on|during|through|into)\s+(?:the|this|that)\s+(?:[a-z]+\s+)?story\b(?!\s+(?:drafts?|versions?|outline|notes|breakdown))/;
/** A decision named as the record it is ("the verdict on shot 1", "my choice for the look"): its decider is in the record. */
const DECISION_RECORD = /\b(?:verdicts?|decisions?|choices?|approvals?|sign-?offs?|winners?|keepers?|picks?|favou?rites?)\b/;
/** The Director's own act asked about ("the pitches you made", "what did you suggest"): the proposals' facet, never a decision of the artist's. */
const DIRECTORS_ACT = /\byou\s+(?:\w+\s+)?(?:suggested|proposed|recommended|offered|pitched|gave|made|wrote|drew|said|told)\b|\b(?:did|have|had)\s+you\b|\bthe\s+(?:planner|director)\s+(?:\w+\s+)?(?:suggested|proposed|recommended|offered|pitched|gave|wrote|drew|said|told)\b/;
function recallOf(t: string, asking: boolean, projectWords: ReadonlySet<string>, records: DirectorRouteRecords | null | undefined): string | null {
  if (!(asking || REMEMBER.test(t)) || ASKED_OF_DIRECTOR.test(t)) return null;
  /* A request in a question's form ("can we put a title card on the cut?") asks for a change, never what was decided. */
  if (LEADING_CHANGE.test(t.replace(REQUEST_HEAD, ""))) return null;
  if (!(PAST.test(t) || STANDING.test(t))) return null;
  if (!(ARTIST.test(t) || PASSIVE.test(t) || STANDING.test(t) || DECISION_RECORD.test(t) || MARKED_AS.test(t))) return null;
  const named = hit(DECISION_OBJECT, t);
  const object = named ?? (REFERENCES.some(([, pattern]) => new RegExp(pattern.source).test(t)) ? "a record named by what it is" : null)
    ?? (recordNamed(t, records) ? "a record of this film named" : null);
  if (!object) return null;
  /* Another facet's: what is live, left, changed, the Director's own act, a cited reply, how to change, an operation; the
     proposals declined ("the looks I passed on": the proposals facet, `PROPOSED`, beyond its bare nouns); what is going
     on now; "in the story" (deploy 206's own reading, R′ review R6/R7). */
  const proposed = hit(PROPOSED, t), recorded = DECISION_RECORD.test(t) || MARKED_AS.test(t);
  if ([LIVE, REMAIN, CHANGED, DID_CHANGE, DIRECTORS_ACT, CITE, HOW_CHANGE, NOT_A_DECISION, IN_THE_STORY].some(pattern => new RegExp(pattern.source).test(t))
    || proposed && !/^(?:pitches|proposals)$/.test(proposed) || NOW.test(t) && ACTIVITY.test(t)) return null;
  /* An operation done to the material, an evaluation or a comparison is not a decision recalled, unless the decision itself is
     named ("what decision did I make", "what happened with my verdict", "the shots I marked as good"). */
  if (!recorded && (operationVerb(t.replace(/\bma(?:de|ke|king)\s+up\s+(?:my|our)\s+minds?\b/, "decided")) || /\bhappen\w*\b/.test(t))) return null;
  if (EVALUATION.test(t.replace(MARKED_AS, " ")) && !/\b(?:winners?|keepers?)\b/.test(t)) return null;
  const world = clauseWorld(t, projectWords, records);
  if (world.story === "said" || PERSON_SUBJECT.test(asPersons(t, records?.people)) || PEOPLE_SUBJECT.test(t)) return null;
  /* Whose state the clause asks, by its grammatical subject and object (the route's own `subjectSide`): "did I keep the ending SAD" is the story's. */
  if (subjectSide(t, { text: "", side: "open" }, projectWords, records) === "story") return null;
  /* A record named only by a reference beside a thing of the film ("did I keep the old one alive") stays with the story checks,
     and so does a record given a quality as an object complement ("did I keep the ending SAD", "make the opening warm"): what
     it is like in the film, not which version was decided. */
  if (!named && world.story === "things" || OBJECT_COMPLEMENT.test(t)) return null;
  return object;
}
/**
 * WHETHER AN ASKING CLAUSE IS AN EVALUATION, A COMPARISON OR AN OPERATION ON CONTENT and names no decision record ("did I
 * choose the right lens for shot 4", "did I trim shot 2 already"): never a recall, whatever decision word it holds. Decision
 * recall's own older shapes obey it too (`decision-recall.ts`).
 */
export function directorRouteRecallExcluded(text: string): boolean {
  if (!text.trim() || text.length > DIRECTOR_ROUTE_MAX_CHARS) return false;
  return clauses(directorRouteWords(text)).some(({ text: t, asking }) => (asking || REMEMBER.test(t)) && !(DECISION_RECORD.test(t) || MARKED_AS.test(t))
    && (EVALUATION.test(t) && !/\b(?:winners?|keepers?)\b/.test(t) || !!operationVerb(t.replace(/\bma(?:de|ke|king)\s+up\s+(?:my|our)\s+minds?\b/, "decided"))));
}
/**
 * WHETHER A MESSAGE ASKS ABOUT A DECISION ALREADY MADE (recall), and the decision-bearing object it names; null when it does
 * not. By the structure above, never by a decision verb. Pure and linear.
 */
export function directorRouteDecisionRecall(text: string, context: DirectorQuestionRouteContext = {}): string | null {
  if (!text.trim() || text.length > DIRECTOR_ROUTE_MAX_CHARS) return null;
  const projectWords = new Set(directorRouteWords(context.projectName ?? "").split(/[^a-z']+/).filter(Boolean));
  for (const clause of clauses(directorRouteWords(text))) {
    const object = recallOf(clause.text, clause.asking, projectWords, context.records);
    if (object) return object;
  }
  return null;
}

/* ── the label → answerer mapping: ONE place ────────────────────────────────────────────────────────────────────── */

/**
 * Which answer a label gets today. `records`: the records answer, with these aspects (`records-answer.ts`) and these
 * records topics (`project-facts.ts`) for the status that follows them. `current`: deploy 204's own path, unchanged,
 * until the label's owner supplies an answerer (unit B: `suggested`; unit C: `how-to-change`). `model`: the Director's
 * reasoning, never a status (unit C will own the handling of `change-request`).
 */
type Answerer = { readonly kind: "records"; readonly aspects: (subjects: readonly DirectorRouteSubject[], route?: DirectorQuestionRoute) => readonly DirectorRecordsAspect[]; readonly topics: readonly DirectorFactTopic[] }
  | { readonly kind: "current"; readonly owner: string } | { readonly kind: "model"; readonly owner: string };
export const DIRECTOR_ROUTE_ANSWERERS: Readonly<Record<DirectorRouteLabel, Answerer>> = {
  changed: { kind: "records", aspects: () => ["versions"], topics: ["acceptance"] },
  running: { kind: "records", aspects: () => ["running"], topics: ["jobs"] },
  /* Whether the film is ready to go out is also what its quality review recorded (round 2, MEMORY's `review` aspect). */
  left: { kind: "records", aspects: (_subjects, route) => route?.evidence.some(row => row.startsWith("left: readiness")) ? ["steps", "review"] : ["steps"], topics: ["next"] },
  /* Held after the blind grade (2026-11-25): a turn carrying it abstains in `directorQuestionRoute`, so this is never reached by a route. */
  "correct-reply": { kind: "current", owner: "deploy 204 (held after the blind grade 2026-11-25)" },
  /* Until unit B's decision memory: the artist's verdicts on the media, and the planning versions accepted. */
  approved: { kind: "records", topics: ["acceptance", "review"],
    aspects: subjects => {
      const planning = subjects.some(subject => PLANNING_SUBJECTS.has(subject)), media = subjects.some(subject => MEDIA_SUBJECTS.has(subject));
      return planning && media ? ["verdicts", "versions"] : planning ? ["versions"] : ["verdicts"];
    } },
  /* What the Director or the planner proposed (round 2, diagnosis (b)): the decisions answer, beside the versions of a planning
     record (the drafts waiting and set aside are its records); the model never recalls a proposal from the chat. */
  suggested: { kind: "records", topics: ["acceptance"], aspects: subjects => subjects.some(subject => PLANNING_SUBJECTS.has(subject)) ? ["decisions", "versions"] : ["decisions"] },
  /* How a record is changed: the change aspect (MEMORY's `records-history.ts`): the Shot's plan and the operation path. */
  "how-to-change": { kind: "records", aspects: () => ["change"], topics: [] },
  "change-request": { kind: "model", owner: "unit C (scoped corrections)" },
};

/** The aspects deploy 204 reads from the words that no label owns: kept beside a routed records answer. */
/* `decisions` (#290 P3, `decision-recall.ts`) is chosen by the words beside whichever label routed the records answer. */
const UNLABELLED_ASPECTS: ReadonlySet<DirectorRecordsAspect> = new Set(["decisions", "generated", "continuity", "film", "passes", "takes", "review", "latest", "change"]);

export type DirectorRouteAnswer =
  /** A records answer that answers the routed aspects first; `topics` join the records request's for the status after. */
  | { readonly kind: "records"; readonly aspects: readonly DirectorRecordsAspect[]; readonly topics: readonly DirectorFactTopic[]; readonly why: string }
  /** The model answers: no records answer, rundown or Editor-cut read. */
  | { readonly kind: "model"; readonly why: string }
  /** Deploy 204's own path for the turn, exactly. */
  | { readonly kind: "current"; readonly why: string };

/**
 * THE ANSWER A ROUTE GETS ON THIS PIECE. Every label must map to records for a records answer; a label owned elsewhere
 * keeps deploy 204's path; a change request or creative work goes to the model. A records answer applies to a Film only
 * (the records answers' aspects are a Film's); another piece keeps deploy 204's path. `unlabelled`: the aspects deploy
 * 204's words found that no label owns (generated, continuity, film), kept beside the routed ones.
 */
export function directorRouteAnswer(route: DirectorQuestionRoute, context: { readonly film: boolean; readonly unlabelled?: readonly DirectorRecordsAspect[] }): DirectorRouteAnswer {
  if (route.decision === "abstain") return { kind: "current", why: `the route abstained (${route.abstain})` };
  if (route.labels.includes("change-request")) return { kind: "model", why: "a request to change something is never answered with a status" };
  if (route.act === "creative") return { kind: "model", why: "creative work is the Director's reasoning, never a status" };
  if (route.act === "story") return { kind: "model", why: "a question about the film's own world is the Director's reasoning, never a status" };
  /* A decision asked about with none of the labels (V1 closeout, B3): the decisions aspect, beside the versions of a planning
     record and the verdicts of the media it names. */
  if (!route.labels.length && route.recall && context.film) return { kind: "records", aspects: ORDER.filter(aspect => recallAspects(route).has(aspect)), topics: ["acceptance"],
    why: `a decision about ${route.recall} asked about (recall, by the question's structure)` };
  if (!route.labels.length) return { kind: "current", why: route.act === "chat" ? "a greeting or an acknowledgement" : "the question asks none of the routed records labels" };
  const answerers = route.labels.map(label => [label, DIRECTOR_ROUTE_ANSWERERS[label]] as const);
  const elsewhere = answerers.filter(([, answerer]) => answerer.kind !== "records");
  if (elsewhere.length) return { kind: "current", why: `${elsewhere.map(([label, answerer]) => `${label} is ${answerer.kind === "records" ? "" : answerer.owner}'s`).join("; ")}: deploy 204's path until then` };
  if (!context.film) return { kind: "current", why: "the records answers' aspects are a Film's; this piece keeps its path" };
  const aspects = new Set<DirectorRecordsAspect>(), topics = new Set<DirectorFactTopic>();
  for (const [label, answerer] of answerers) if (answerer.kind === "records") {
    /* A decision asked about (V1 closeout, B3): the decisions aspect answers it, beside the versions of a planning record and
       the verdicts of the media it names; never the film-wide verdict counts alone. */
    for (const aspect of label === "approved" && route.recall ? recallAspects(route) : answerer.aspects(route.subjects, route)) aspects.add(aspect);
    for (const topic of answerer.topics) topics.add(topic);
  }
  for (const aspect of context.unlabelled ?? []) if (UNLABELLED_ASPECTS.has(aspect)) aspects.add(aspect);
  return { kind: "records", aspects: ORDER.filter(aspect => aspects.has(aspect)), topics: [...topics], why: `routed ${route.labels.join(", ")} (confidence ${route.confidence.toFixed(2)})` };
}
/** The aspects a recall asks: decisions, and the versions of a planning record or the verdicts of the media it names. */
function recallAspects(route: DirectorQuestionRoute): ReadonlySet<DirectorRecordsAspect> {
  return new Set<DirectorRecordsAspect>(["decisions", ...route.subjects.some(subject => PLANNING_SUBJECTS.has(subject)) ? ["versions" as const] : [],
    ...route.subjects.some(subject => MEDIA_SUBJECTS.has(subject)) ? ["verdicts" as const] : []]);
}
/* The records answer's own order (`DIRECTOR_RECORDS_ASPECTS`), restated so this module imports types only. */
const ORDER: readonly DirectorRecordsAspect[] = ["correction", "running", "decisions", "versions", "passes", "takes", "review", "latest", "change", "verdicts", "generated", "continuity", "film", "steps"];

/**
 * THE ROUTE'S DISPOSITION (R′, 2026-11-26): the one input every records-entry path obeys — the rundown, the Editor-cut
 * read and the Run-settings answer in `route.ts`, the conversation's own records reading (`directorTurnRecords`), its
 * failure and withheld fallbacks, the first conversation and the settling reread (`settleDirectorAnswer`).
 *   - `records`: the route chose a records answer; it may answer from the records.
 *   - `story`: the Director's reasoning — the film's own world, creative work, a change request. NO path answers it from
 *     the records, a fallback or a settling reread included.
 *   - `abstain`: the route did not decide (it abstained, read no records label, or the label's owner is deploy 206's path):
 *     deploy 206's path as today, its own reading of the words included. Recorded apart from `story`.
 * Read from the route's answer once and recorded on the provenance (`DirectorRouteProvenance.disposition`); every path
 * reads it there or from the same route object, never by routing again.
 */
export type DirectorRouteDisposition = "records" | "story" | "abstain";
export function directorRouteDisposition(answer: DirectorRouteAnswer): DirectorRouteDisposition {
  return answer.kind === "records" ? "records" : answer.kind === "model" ? "story" : "abstain";
}

/**
 * THE READ PATHS OF `route.ts`, BY THE DISPOSITION. `story`: no rundown, no Editor-cut read, no Run-settings answer (the
 * conversation answers it, with the model). `records`: the records answer takes the turn from the rundown; the Editor-cut
 * read keeps a records question about the cut itself, except one asking what is left (the steps answer says the Edit step's
 * cut and exports). `abstain`: deploy 206's path keeps all three.
 */
export function directorRouteReadPath(route: DirectorQuestionRoute, context: { readonly film: boolean }): { readonly rundown: boolean; readonly editorCut: boolean; readonly runSettings: boolean } {
  const disposition = directorRouteDisposition(directorRouteAnswer(route, context));
  if (disposition === "abstain") return { rundown: true, editorCut: true, runSettings: true };
  if (disposition === "story") return { rundown: false, editorCut: false, runSettings: false };
  return { rundown: false, editorCut: !route.labels.includes("left") && route.subjects.includes("cut"), runSettings: true };
}

/** What a turn's provenance records of its route: the decision, the labels, how sure, and what it chose. */
export interface DirectorRouteProvenance {
  /** The route's version when the turn was read: 1 on turns deploy 205 recorded, 2 since repair R. */
  readonly version: 1 | typeof DIRECTOR_ROUTE_VERSION;
  readonly decision: DirectorQuestionRoute["decision"];
  readonly labels: readonly DirectorRouteLabel[];
  readonly act: DirectorRouteAct;
  readonly confidence: number;
  readonly margin: number;
  readonly stage: DirectorQuestionRoute["stage"];
  readonly abstain: string | null;
  /** A record of the production was named where a records label was read (`DirectorQuestionRoute.anchored`). */
  readonly anchored: boolean;
  /** What the route chose for the turn: a records answer, the model, or deploy 204's path; and why. */
  readonly answer: DirectorRouteAnswer["kind"];
  /** The disposition every records-entry path obeys (`directorRouteDisposition`); absent on turns recorded before R′. */
  readonly disposition?: DirectorRouteDisposition;
  readonly why: string;
  /** No classifier model runs: the deterministic stage alone was chosen on the evidence (see the module's header). */
  readonly classifier: null;
  readonly ms: number | null;
}
export function directorRouteProvenance(route: DirectorQuestionRoute, answer: DirectorRouteAnswer, ms: number | null = null): DirectorRouteProvenance {
  const round = (value: number) => Math.round(value * 100) / 100;
  return { version: route.version, decision: route.decision, labels: [...route.labels], act: route.act, confidence: round(route.confidence), margin: round(route.margin),
    stage: route.stage, abstain: route.abstain, anchored: route.anchored, answer: answer.kind, disposition: directorRouteDisposition(answer), why: answer.why, classifier: null,
    ms: ms === null ? null : Math.round(ms * 1000) / 1000 };
}
