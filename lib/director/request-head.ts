/**
 * THE REQUEST HEAD: A TURN'S SCOPE, TARGET, VERSION AND REQUEST CLAUSE, READ ONCE (2026-11-28, docs/notes/director-request-head.md).
 *
 * Protocols 6, 7 and 8 each failed fresh wording the same way: every verb-led reader (`directorCorrectionAsked`, the
 * planning parser's "Fix …", the story parser's draft revision, the question route's request head, the message intent's
 * parts) matched its verbs anchored at the START of the turn and re-derived the target and version on its own, so a
 * leading scope ("On Film shots version 2, change shot 12 …", "In shot list version 4 make Shot 25 a close-up", "For the
 * second draft, have her …", "About shot 3: …") hid the verb from all of them at once, and a trailing one ("Fix the notes
 * in version 3") cut the target out of the correction's head.
 *
 * This reads the turn once and every one of those readers consumes the result:
 *   - THE SCOPE: a phrase that names a record before the request ("on/in/for/within/inside/about/regarding/using/from/with
 *     <record>," up to its comma or colon, or up to the end of a stated version when no comma follows), or a stated version
 *     after it at the end of the first sentence ("… in version 3"). A phrase is a scope only when ALL of it names a record
 *     in the shared vocabularies: a stated version (`directorStatedVersions`, the one version grammar), a planning stage by
 *     its nouns (`directorStageOfNoun`, "shot list" as the Film shots' plan), a Shot by number (`directorShotNumbersNamed`),
 *     a draft or the story, or the cut. "In the rain, …" and "On the second draft of the poster, …" name no record and stay
 *     the artist's words.
 *   - THE REQUEST CLAUSE (`clause`): the turn with its scope removed, and (`request`) without its courtesy lead ("please",
 *     "could you", "I'd like you to": `DIRECTOR_REQUEST_COURTESY`, the question route's own list). A scope is removed only
 *     before a request: a question ("In the second draft, what does the jetty mean to her?", "On shot 4, how could the light
 *     feel warmer?") keeps every word, so it stays a question to every reader.
 *   - THE TARGET and VERSION the scope names, with the stated version's own record (`DirectorStatedVersion`, offsets into
 *     the turn), so a reader that reads versions over the whole turn knows which reference the scope is.
 *   - CONSTRAINTS stated beside the request ("keep the rain", "leave the waves as they are"), as typed. The Editor's request
 *     reader (`directorEditRequestReading`) reads every one against the cut's own sound and enforces it on the proposal,
 *     or says it is not resolved (round 5, I9); the Editor's `protectionOf` stays the owner of what an edit may not touch.
 *   - Round 5: scope headers with no preposition ("Draft 2 - …", "Film Notes (v3): …"), several scopes in a row (combined,
 *     or a `conflict` every owner asks about), and the scope's version attributed to the scope's record for the version
 *     resolvers (`directorRequestScopedVersions`).
 * Each owner keeps its own decisions: a conflict between the scope and the clause asks (the correction resolver), a
 * question starts nothing, the cut stays the Editor's. Nothing here reads a record, starts, writes or calls a model. Pure.
 */
import { directorStageNouns, directorStageOfNoun, directorStatedVersions, type DirectorStatedVersion } from "./stated-version";
import { directorShotNumbersNamed } from "./shot-reference";
import { DIRECTOR_CHANGE_WORDS, EDIT_OPERATION_WORDS } from "./change-vocabulary";
import { directorTraceNote } from "./turn-trace-hook";
import { directorTraceTextKey } from "./turn-trace";

export type DirectorRequestHeadTarget =
  /** A planning stage, by its own nouns ("Film shots", "the notes", "shot list"). */
  | { readonly kind: "stage"; readonly stage: string; readonly said: string }
  /** A Shot by its number (`shot.index`). */
  | { readonly kind: "shot"; readonly index: number; readonly said: string }
  /** A draft: the story's when `story` ("story draft 2", "the story"), else the draft of whatever waits ("the second draft"). */
  | { readonly kind: "draft"; readonly story: boolean; readonly said: string }
  /** The cut (the Editor's). */
  | { readonly kind: "cut"; readonly said: string };
export interface DirectorRequestScope {
  readonly words: string;
  readonly at: "lead" | "tail";
  /** Offsets of the scope phrase (its preposition included) in the turn. */
  readonly start: number;
  readonly end: number;
}
export interface DirectorRequestHead {
  readonly text: string;
  readonly scopes: readonly DirectorRequestScope[];
  /** The record the scope names; null when no scope names one (each owner then reads its own clause, as before). */
  readonly target: DirectorRequestHeadTarget | null;
  /** The version the scope states, as the shared grammar read it over the whole turn; null when none. */
  readonly version: DirectorStatedVersion | null;
  /** The turn without its scope, a lead filler kept ("Okay, change shot 12 …"). The whole turn when it asks a question. */
  readonly clause: string;
  /** The clause without its lead filler and courtesy: where a verb-led reader looks for its verb. A question's words, whole. */
  readonly request: string;
  /** The clause after the scope asks a question: nothing was removed. */
  readonly asking: boolean;
  readonly constraints: readonly string[];
  /**
   * Two scope phrases that cannot both be the request's (round 5, I3): two records ("On the Film Notes, shot list version 2:
   * …"), or two versions of one record ("Draft 2, draft 3: …"). Each owner asks one question naming them and starts nothing
   * (`directorRequestConflictWords`). Null when the scopes agree or combine ("On the story, draft 1: …").
   */
  readonly conflict: { readonly kind: "records" | "versions"; readonly alternatives: readonly string[] } | null;
  /**
   * The target was named by a prepositional phrase closing the first sentence ("Add a heron at dawn to the notes.",
   * "Cut the second paragraph of the story."): the words stay in the clause; only the target is read from them.
   */
  readonly trailing?: true;
}

/** Courtesy before the verb of a request (the question route's request head reads the same list). */
export const DIRECTOR_REQUEST_COURTESY = String.raw`(?:if\s+(?:not|so|possible|you\s+can|it\s+is(?:n't|n’t)?)\s*,?\s*|please\s*,?\s+|(?:can|could|would|will)\s+you\s+(?:please\s+)?|(?:can|could|shall)\s+we\s+|let['’]?s\s+|i\s+(?:want|need|would\s+like)\s+you\s+to\s+|i['’]d\s+like\s+you\s+to\s+|just\s+|only\s+)`;
const FILLER = /^(?:(?:ok(?:ay)?|so|and|also|then|now|right|alright|well|hey|hi|actually|please|great|fine)\b\s*[,:;!.—–-]?\s*)*/i;
const COURTESY = new RegExp(String.raw`^(?:${DIRECTOR_REQUEST_COURTESY})*`, "i");
const PREPOSITION = String.raw`(?:on|in|for|within|inside|about|regarding|re:?|using|from|with|as\s+for|when\s+it\s+comes\s+to)`;
/* A lead scope closed by punctuation: "On Film shots version 2, …", "About shot 3: …". */
const LEAD_PUNCTUATED = new RegExp(String.raw`^(${PREPOSITION})\s+([^,:;.!?—–\n]{1,90}?)\s*(?:[,:;—–]|\s-\s)\s*`, "i");
const LEAD_BARE = new RegExp(String.raw`^(${PREPOSITION})\s+`, "i");
/* A question after the scope: it ends in "?", or opens with a question word or an auxiliary (a polite "could you …" is a request). */
const WH = /^(?:what|what's|which|who|whom|whose|where|where's|when|why|how|how's)\b/i;
/* "Is …", "Did I …", "Has the …"; "do", "have" and the modals ask only before a subject ("have her wait" and "do it" are requests,
   "could you …" and "can we …" polite ones). */
const AUX = /^(?:is|isn't|are|aren't|was|wasn't|were|weren't|does|doesn't|did|didn't|has|hasn't|haven't|hadn't|won't|wouldn't|can't|couldn't|shouldn't)\b|^(?:do|have|had|can|could|will|would|should|shall|may|might|must)\s+(?:i|we|they|he|she|it|there|the|this|that|these|those|my|our|any|anything|something|anyone)\b/i;
const POLITE_ASK = /^(?:can|could|shall)\s+we\b/i;
const DETERMINER = /^(?:(?:the|this|that|my|our|your|its)\s+)+/i;
/* The Film shots' plan by its everyday name ("the shot list"): the noun the question route names it by (`shot-list`). */
const SHOT_LIST = /^(?:film\s+)?shot\s+lists?$/i;
const CUT = /^(?:(?:final|current)\s+)?(?:cut|edit|sequence|timeline|editor(?:\s+sequence)?)$/i;
const DRAFT = /^(?:(?:story\s+)?draft|story)$/i;
const SHOT = /^shot\s*#?\s*[a-z0-9]+$/i;
const CONSTRAINT = /(?:^|[,;]\s*|\s(?:and|but|while)\s+)((?:please\s+)?(?:keep|leave|preserve|don['’]t\s+(?:change|touch)|do\s+not\s+(?:change|touch))\s+(?:the|her|his|their|its|all|every|my)\b[^,.;!?]*)/gi;

/* A POLITE REQUEST IS A REQUEST WHATEVER ITS PUNCTUATION (fix C, `directorEditSequenceRequested`): a courtesy or wish lead
   ("can/could/would/will you …", "please …", "I'd like (you) to …") followed by a verb that acts on a record. An information
   verb ("explain", "tell me", "show me", "describe", "say") or any other continuation leaves it a question. Decided once, here. */
const POLITE_LEAD = /^(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|(?:can|could|shall)\s+we\s+(?:please\s+)?|please\s*,?\s+(?:(?:can|could|would|will)\s+you\s+)?|(?:i|we)(?:['’]d|\s+would)\s+like\s+(?:you\s+)?to\s+|(?:i|we)\s+(?:want|need)\s+(?:you\s+)?to\s+)/i;
/** The verbs that act on a record: the story/draft change verbs, the correction verbs and the Editor's own operation words. */
const ACTION_VERB = new RegExp(String.raw`^(?:have|make|let|get|change|rewrite|revise|rework|adjust|amend|fix|correct|update|redo|end|start|open|close|add|cut|remove|move|turn|shorten|lengthen|${[...new Set([...Object.keys(EDIT_OPERATION_WORDS), ...DIRECTOR_CHANGE_WORDS])].join("|")})\b`, "i");
/** `sentence` is a sentence as typed: its filler ("okay, please …") may itself be the courtesy. */
export const directorPoliteRequest = (sentence: string) => {
  const lead = sentence.replace(FILLER, ""), polite = POLITE_LEAD.exec(lead);
  if (polite) return ACTION_VERB.test(lead.slice(polite[0].length));
  return /\bplease\b/i.test(sentence.slice(0, sentence.length - lead.length)) && ACTION_VERB.test(lead);
};
const firstSentence = (rest: string) => rest.split(/(?<=[.!?])\s+|\n/)[0]?.trim() ?? "";
const asking = (rest: string) => {
  const first = firstSentence(rest);
  const lead = first.replace(FILLER, "");
  if (directorPoliteRequest(first)) return false;
  return /\?["”’)]*$/.test(first) || WH.test(lead) || AUX.test(lead) && !POLITE_ASK.test(lead);
};
/** True when a "?" in the clause's first line asks a question: a polite request's own closing "?" does not ("Could you fix the notes?"). */
export function directorClauseQuestioned(clause: string): boolean {
  const line = clause.split(/\n/)[0], first = firstSentence(line);
  const rest = directorPoliteRequest(first) ? line.replace(first, first.replace(/\?(["”’)]*)$/, "$1")) : line;
  return /\?/.test(rest);
}

/** What a phrase after a preposition names, when ALL of it names a record; null otherwise. Offsets are the phrase's in `text`. */
function readScope(text: string, start: number, end: number, versions: readonly DirectorStatedVersion[]): { target: DirectorRequestHeadTarget | null; version: DirectorStatedVersion | null } | null {
  const phrase = text.slice(start, end), said = phrase.trim();
  if (!said || said.split(/\s+/).length > 9) return null;
  const inside = versions.filter(row => row.at >= start && row.end <= end);
  if (inside.length > 1 || inside.some(row => row.excluded)) return null;
  const version = inside[0] ?? null;
  /* What is left once the version's own words are read: its noun names the record, or the words around it do. */
  /* A version in parentheses ("Film Notes (v2)", "story draft (version 2)") is read as said beside its record. */
  const rest = (version ? `${text.slice(start, version.at)} ${text.slice(version.end, end)}` : phrase).replace(/[()]/g, " ").replace(/\s+/g, " ").trim().replace(DETERMINER, "").replace(/\s+of$/i, "").trim();
  const versionWord = version ? /\bdraft\b/i.test(version.words) ? "draft" : "version" : null;
  /* "version 2 of the shot list", "version 3 of the angles plan": the grammar reads the noun before "list"/"plan"; the phrase is that stage's plan. */
  if (version?.noun && /^(?:list|plan)s?$/i.test(rest)) {
    const stage = /^shots?$/i.test(version.noun) ? "film-shots" : directorStageOfNoun(version.noun, true);
    return stage ? { target: { kind: "stage", stage, said }, version } : null;
  }
  if (!rest) {
    if (!version) return null;
    if (version.noun === "story") return { target: { kind: "draft", story: true, said }, version };
    const stage = version.noun ? directorStageOfNoun(version.noun, true) : null;
    if (stage) return { target: { kind: "stage", stage, said }, version };
    if (version.noun) return null;
    /* A bare version ("version 2", "the second draft"): the waiting record's, which each owner reads as it always did. */
    return { target: versionWord === "draft" ? { kind: "draft", story: false, said } : null, version };
  }
  if (version && version.noun) return null;
  /* "the plan version 2", "plan version 2": the waiting planning record's version, as a bare version is (I4). */
  if (version && /^plan$/i.test(rest)) return { target: null, version };
  if (SHOT_LIST.test(rest)) return { target: { kind: "stage", stage: "film-shots", said }, version };
  /* A stage's plan by its nouns ("the angles plan"), as "version 3 of the angles plan" reads it. */
  const plan = /^(film\s+)?(.+?)\s+plan$/i.exec(rest), planStage = plan ? directorStageOfNoun(plan[2], true) : null;
  if (planStage) return { target: { kind: "stage", stage: planStage, said }, version };
  const named = /^(film\s+)?(.+)$/i.exec(rest)!, stage = directorStageOfNoun(named[2], !!named[1]);
  if (stage) return { target: { kind: "stage", stage, said }, version };
  if (DRAFT.test(rest)) return { target: { kind: "draft", story: /\bstory\b/i.test(rest), said }, version };
  if (version) return null;
  if (CUT.test(rest)) return { target: { kind: "cut", said }, version: null };
  const shots = SHOT.test(rest) ? directorShotNumbersNamed(rest) : [];
  if (shots.length === 1) return { target: { kind: "shot", index: shots[0], said }, version: null };
  return null;
}

const courtesyOff = (clause: string) => { const lead = clause.trimStart().replace(FILLER, ""); return lead.slice(COURTESY.exec(lead)![0].length).trim(); };
const constraintsOf = (clause: string) => [...clause.matchAll(CONSTRAINT)].map(match => match[1].trim()).filter(Boolean);
const unscoped = (text: string, isAsking: boolean, target: DirectorRequestHeadTarget | null = null, version: DirectorStatedVersion | null = null): DirectorRequestHead =>
  ({ text, scopes: [], target, version, clause: text, request: isAsking ? text.trim() : courtesyOff(text), asking: isAsking, constraints: constraintsOf(text), conflict: null });

/** The lead scope: its phrase offsets and where the request after it begins; null when the words open with none. */
function leadScope(text: string, from: number, versions: readonly DirectorStatedVersion[]): { start: number; end: number; scope: NonNullable<ReturnType<typeof readScope>> } | null {
  const body = text.slice(from), punctuated = LEAD_PUNCTUATED.exec(body);
  if (punctuated) {
    const phrase = from + punctuated[0].indexOf(punctuated[2], punctuated[1].length);
    const scope = readScope(text, phrase, phrase + punctuated[2].length, versions);
    if (scope) return { start: from, end: from + punctuated[0].length, scope };
  }
  /* No punctuation: the scope ends where a stated version ends and a word follows ("In shot list version 4 make …"). */
  const bare = LEAD_BARE.exec(body);
  if (!bare) return null;
  const phrase = from + bare[0].length;
  const closing = versions.find(row => row.at >= phrase && row.at - phrase <= 40);
  if (!closing || !/^\s+[a-z]/i.test(text.slice(closing.end)) || /^\s*(?:of|for|in|on|from|to|and|or|lists?|plans?)\b/i.test(text.slice(closing.end))) return null;
  const scope = readScope(text, phrase, closing.end, versions);
  return scope ? { start: from, end: closing.end, scope } : null;
}

/*
 * A SCOPE HEADER WITH NO PREPOSITION (round 5, I1): "Draft 2 - add …", "Shot list - version 2 - make …", "The notes: …",
 * "Film Notes (v2): …". The same rule as a prepositional scope: ALL of the phrase names a record (`readScope`). It closes on a
 * colon, a dash or a semicolon; on a comma only when it states a version ("Draft 2, add …"), since "The ending, …" or
 * "Shot 3, …" with a comma reads as the artist's own sentence as often as a header.
 */
const HEADER = /^([^,:;.!?—–\n]{1,90}?)\s*([,:;—–]|\s-\s)\s*/;
function headerScope(text: string, from: number, versions: readonly DirectorStatedVersion[]): ReturnType<typeof leadScope> {
  const header = HEADER.exec(text.slice(from));
  if (!header) return null;
  const scope = readScope(text, from, from + header[1].length, versions);
  if (!scope) return null;
  /* A comma closes a header with no version only when another scope follows it ("Film Notes, version 3: …"). */
  if (header[2] === "," && !scope.version) {
    const next = from + header[0].length;
    if (!leadScope(text, next, versions) && !headerScope(text, next, versions)) return null;
  }
  /* A lone word before a colon is as often the artist's own heading ("Note: …", "Look: …") as a record: a header names its
     record with a version, a determiner, its app name, or as a draft, the story or the shot list. */
  if (!scope.version && !/^(?:the|this|that|my|our|film)\b/i.test(header[1].trim()) && !/\b(?:draft|story|shot\s+lists?|plan)\b/i.test(header[1])
    /* …or a planning record by its plural noun ("Notes: …", "Scenes: …"); a singular word ("Note:", "Look:") is a heading. */
    && !(scope.target?.kind === "stage" && /s$/i.test(header[1].trim()))) return null;
  return { start: from, end: from + header[0].length, scope };
}
/** The key two scope targets share when they name one record (a draft of the waiting record joins any record's). */
const targetKey = (target: DirectorRequestHeadTarget) => target.kind === "stage" ? `stage:${target.stage}` : target.kind === "shot" ? `shot:${target.index}` : target.kind;

/** The turn's request head. Pure; the same words always give the same head, whichever reader asks. */
export function directorRequestHead(text: string): DirectorRequestHead {
  const head = readRequestHead(text);
  /* The Director Brain's note of what the head read (no words: kinds, numbers and stages only). Observation only. */
  directorTraceNote(() => ({ node: "interpret", kind: "interpret.head", status: head.conflict ? "ambiguous" : "ok", owner: "lib/director/request-head.ts",
    label: head.conflict ? `Two ${head.conflict.kind} named in the scope; every owner asks which.`
      : head.target ? `The request names ${head.target.kind === "stage" ? `the ${head.target.stage} record` : head.target.kind === "shot" ? `Shot ${head.target.index}` : head.target.kind === "draft" ? (head.target.story ? "a story draft" : "a draft") : "the cut"}${head.version ? `, ${versionWords(head.version)}` : ""}.`
      : head.version ? `A version is stated (${versionWords(head.version)}) with no record named.` : head.asking ? "A question; no scope was taken from it." : "No scope, target or version is named.",
    data: { scopes: head.scopes.map(row => row.at), target: head.target ? head.target.kind === "stage" ? `stage:${head.target.stage}` : head.target.kind === "shot" ? `shot:${head.target.index}`
      : head.target.kind === "draft" ? (head.target.story ? "draft:story" : "draft") : "cut" : null, version: head.version ? versionWords(head.version) : null,
      versionNoun: head.version?.noun ?? null, excluded: head.version?.excluded ?? null, asking: head.asking, conflict: head.conflict?.kind ?? null,
      constraints: head.constraints.length, trailing: head.trailing === true, inputKey: directorTraceTextKey(text), inputChars: text.length } }));
  return head;
}
/** A stated version in the trace's words: how it selects, never the artist's own words. */
function versionWords(version: DirectorStatedVersion): string {
  const select = version.select;
  return select.by === "number" ? `version ${select.version}` : select.by === "status" ? `the ${select.status} version` : `the ${select.which} version`;
}
function readRequestHead(text: string): DirectorRequestHead {
  if (!text || text.length > 2000) return unscoped(text ?? "", false);
  const filler = FILLER.exec(text)![0].length;
  const versions = directorStatedVersions(text);
  const scopes: DirectorRequestScope[] = [];
  let target: DirectorRequestHeadTarget | null = null, version: DirectorStatedVersion | null = null, restAt = filler;
  let conflict: DirectorRequestHead["conflict"] = null;
  /*
   * THE LEAD SCOPES, one after another (round 5, I3): "On the story, draft 1: …", "Shot list - version 2 - make …". Scopes
   * that name one record combine (a record and its version; the story and a draft); two records, or two versions, are a
   * conflict every owner asks about. A Shot named after a planning record's scope is that plan's row and stays in the clause.
   */
  const leads: NonNullable<ReturnType<typeof leadScope>>[] = [];
  for (let at = filler; leads.length < 3;) {
    const next = leadScope(text, at, versions) ?? headerScope(text, at, versions);
    if (!next || leads.length && next.scope.target?.kind === "shot") break;
    leads.push(next);
    at = next.end + (/^\s*/.exec(text.slice(next.end))![0].length);
  }
  if (leads.length) {
    const last = leads.at(-1)!;
    restAt = last.end + (/^\s*/.exec(text.slice(last.end))![0].length);
    const rest = text.slice(restAt);
    /* A question after the scope keeps every word: it stays a question to every reader. */
    if (asking(rest)) return unscoped(text, true, leads[0].scope.target, leads[0].scope.version);
    if (!/[a-z]/i.test(rest)) return unscoped(text, false);
    for (const lead of leads) {
      scopes.push({ words: text.slice(lead.start, lead.end).replace(/[\s,:;—–-]+$/, "").trim(), at: "lead", start: lead.start, end: lead.end });
      const said = lead.scope.target, stated = lead.scope.version;
      if (said) {
        if (!target || target.kind === "draft" && !target.story && said.kind === "stage") target = said;
        else if (said.kind === "draft" && !said.story && target.kind === "stage") { /* the record's own draft: its version below */ }
        else if (targetKey(target) !== targetKey(said)) conflict ??= { kind: "records", alternatives: [target.said, said.said] };
        else if (said.kind === "draft" && target.kind === "draft" && said.story && !target.story) target = said;
      }
      if (stated) {
        if (!version) version = stated;
        else if (JSON.stringify(version.select) !== JSON.stringify(stated.select)) conflict ??= { kind: "versions", alternatives: [version.words, stated.words] };
      }
    }
  } else if (asking(text)) return unscoped(text, true);
  /* THE TAIL SCOPE: a stated version that closes the first sentence ("Fix the notes in version 3."), when the lead stated none.
     It names a version (and a stage by its noun, "in version 3 of the notes"), never a draft to revise: "like she did in
     the first draft" is the artist's comparison. */
  const rest = text.slice(restAt), stop = rest.search(/[.!?](?:\s|$)|\n/), sentenceEnd = restAt + (stop < 0 ? rest.length : stop);
  const tail = version ? null : versions.find(row => row.at >= restAt && row.end <= sentenceEnd && !row.excluded && /^[\s"”’)]*$/.test(text.slice(row.end, sentenceEnd)));
  const tailPrep = tail ? /[\s,]+(?:in|on|for|of|from)\s+$/i.exec(text.slice(restAt, tail.at)) : null;
  if (tail && tailPrep) {
    const start = restAt + tailPrep.index, scope = readScope(text, start + tailPrep[0].length, tail.end, versions);
    if (scope && scope.version === tail && /[a-z]/i.test(text.slice(restAt, start))) {
      scopes.push({ words: text.slice(start, tail.end).trim(), at: "tail", start, end: tail.end });
      version = tail;
      if (target === null && scope.target?.kind === "stage") target = scope.target;
    }
  }
  /*
   * THE TRAILING RECORD (review of the round 5 integration, 2026-11-28): "Add a heron at dawn to the notes.", "Move the lamp
   * earlier in the notes.", "Cut the second paragraph of the story.", "… in the shot list", "… in draft 2". A record named
   * by the prepositional phrase that closes the first sentence is the request's target, read by the same rule as a lead
   * scope (`readScope`: all of the phrase names a record), so every owner receives what the scoped form gives it. Only a
   * planning stage, the story or a numbered draft; a comparison ("like she did in the first draft") names none. Its words
   * stay in the clause: the request reads as typed.
   */
  let trailing = false;
  if (target === null && !conflict) {
    const sentence = text.slice(restAt, sentenceEnd).replace(/["”’)\s]+$/, "");
    for (const prep of [...sentence.matchAll(/[\s,]+(?:to|in|into|from|of|on|for|within|inside)\s+/gi)].reverse()) {
      const start = restAt + prep.index! + prep[0].length, end = restAt + sentence.length;
      if (end - start > 60 || !/[a-z]/i.test(text.slice(restAt, restAt + prep.index!))) continue;
      const read = readScope(text, start, end, versions);
      if (!read?.target) continue;
      const said = read.target;
      const draftNamed = said.kind === "draft" && (said.story || !!read.version);
      if ((said.kind === "stage" || draftNamed) && !/\b(?:like|than|similar\s+to|same\s+as|just\s+as)\b/i.test(text.slice(restAt, start))) {
        target = said; trailing = true;
        if (!version && read.version) version = read.version;
      }
      break;
    }
  }
  if (!scopes.length) return trailing ? { ...unscoped(text, false, target, version), trailing: true } : unscoped(text, false);
  /* The clause: the lead filler, then the turn without its scopes. */
  let clause = "", from = 0;
  for (const scope of scopes) { clause += text.slice(from, scope.start); from = scope.end; }
  clause = (clause + text.slice(from)).replace(/\s+([,.;!?])/g, "$1").replace(/\s{2,}/g, " ").trim();
  return { text, scopes, target, version, clause, request: courtesyOff(clause), asking: false, constraints: constraintsOf(clause), conflict, ...(trailing ? { trailing: true as const } : {}) };
}

/**
 * THE ONE QUESTION A CONFLICTING SCOPE GETS (round 5, I3), the same from every owner: it names the alternatives as typed,
 * says nothing was queued or changed, and asks which. Null when the turn's scopes agree, or it asks a question itself.
 */
export function directorRequestConflictWords(text: string): string | null {
  const conflict = directorRequestHead(text.trim()).conflict;
  if (!conflict) return null;
  const [a, b] = conflict.alternatives.map(words => `“${words}”`);
  return conflict.kind === "records"
    ? `Your words scope this request to two records: ${a} and ${b}. A request changes one record at a time. Nothing was queued or changed. Which one do you mean?`
    : `Your words scope this request to two versions: ${a} and ${b}. A request changes one version at a time. Nothing was queued or changed. Which version do you mean?`;
}

/** A version the turn's scope binds to its record, for a resolver that reads versions over the whole turn. */
export interface DirectorScopedVersion {
  readonly at: number;
  readonly end: number;
  /** A noun naming the scope's record ("shots", "notes", "story"). */
  readonly noun: string;
  /** The scope's words for it, the version included ("Shot list version 2"). */
  readonly words: string;
}
/**
 * THE SCOPE'S VERSION BELONGS TO THE SCOPE'S RECORD (round 5, I5). "Shot list - version 2 - make Shot 3 wide" states "version
 * 2" with no noun of its own; read over the whole turn, a resolver bound to the waiting Notes question would take it as Notes
 * version 2. With this, the resolvers (`resolveDirectorStatedVersions`) read it as the scope's record's version. Empty when
 * the scope's version names its own noun, the scope names no record (a bare "version 2" stays the waiting record's), or the
 * scopes conflict.
 */
export function directorRequestScopedVersions(text: string): DirectorScopedVersion[] {
  const head = directorRequestHead(text);
  if (!head.version || head.version.noun !== null || head.conflict || !head.target) return [];
  const noun = head.target.kind === "stage" ? directorStageNouns(head.target.stage)[0] : head.target.kind === "draft" && head.target.story ? "story" : null;
  if (!noun) return [];
  const words = head.target.said.toLowerCase().includes(head.version.words.toLowerCase()) ? head.target.said : `${head.target.said} ${head.version.words}`;
  return [{ at: head.version.at, end: head.version.end, noun, words }];
}
