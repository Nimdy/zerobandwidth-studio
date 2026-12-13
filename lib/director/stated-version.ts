import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import { directorTraceNote } from "./turn-trace-hook";

/*
 * THE VERSION THE ARTIST'S WORDS NAME IS RESOLVED BEFORE A VERSIONED COMMAND IS ADMITTED (shared repair S2, 2026-11-26).
 * The composer sends the waiting question's binding with every typed turn (`components/director-chat.tsx`), so a typed
 * "Revise the notes version I accepted, not the new draft - …" on Film H, Notes version 3 waiting and version 2 accepted,
 * was parsed as a correction BOUND TO VERSION 3 and the Planner was queued to revise version 3 (C2's cell c2-24, on deploy
 * 205 and on the C2 candidate). The binding said one version and the words another, and nothing compared them.
 *
 * This module is the closed grammar of a stated version and its resolution against the records the owner passes in: the
 * recorded versions of the bound artifact (their numbers and statuses) and the nouns the app itself names its artifacts by
 * (`planningStageName`, the stage ids, "story", "proposal"). Each owner calls it where it admits a command that already
 * exists (`validateDirectorCommand` and the typed planning parser for a correction; the story owner's executor and typed
 * parser for a revision). It opens no new command: a typed accept or adoption is exactly what it was on deploy 205.
 *
 * WHAT COUNTS AS A REFERENCE (review of 1d6f6d6b, lead's decisions, 2026-11-26):
 * - a numbered version: "version 2", "version-2", "ver. 2", "revision two", "rev 2", "draft 3", "draft two", "v2", "V.2",
 *   "v 2", and "notes 2" / "story 2" (only for that artifact itself); an ordinal ("the second version", "the original
 *   notes", "the second one"); a recorded status ("the accepted notes", "the version I accepted", "what I accepted", "the
 *   notes that were accepted", "the new draft"); the shown, latest or previous version ("this draft", "the latest version",
 *   "the previous notes", "the previous one", "the version before this one", "the last version");
 * - only when it is BARE or QUALIFIED BY THE BOUND ARTIFACT'S OWN KIND ("the notes", "the story", "this proposal").
 *   "version / draft N of <any other noun>", a version qualified by another noun phrase ("the droid V2", "the shot list
 *   draft 2"), a model name in an alphanumeric series ("R2 and V2", "a V8 engine"), and "draft 2 more beats" (the verb)
 *   are the artist's creative content, never a reference. Words inside quotation marks (straight or curly, double or
 *   single) are text, never a reference.
 * - The app's own name of ANOTHER artifact with a version ("the Film shots version 2" on a Notes question) names that
 *   artifact and asks; the same noun without "Film" ("the shots", "the place") is content.
 *
 * THE RULE IS FAIL-SAFE ON PURPOSE. A correction reads only the version it revises, so any other version of the same
 * artifact the words name, as the target or as a source to copy from ("make it like version 1's rain"), is a conflict the
 * artist resolves by answering; that false clarification is the accepted cost. A reference in a negated or excluded
 * construction ("not", "never", "don't …", "do not …", "except", "other than", "anything/everything/all but", "but not", "without", "skip", "leave … alone",
 * "rather than", "instead of") always asks, naming the versions, and never admits. With no version stated, nothing here
 * changes what a command does.
 */

const NUMBER_WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const ORDINAL_WORDS: Readonly<Record<string, number>> = { first: 1, original: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12 };
const NUMBER = `(\\d{1,3}|${Object.keys(NUMBER_WORDS).join("|")})`;
const ORDINAL = `(${Object.keys(ORDINAL_WORDS).join("|")}|\\d{1,2}(?:st|nd|rd|th))`;
const numberOf = (word: string) => NUMBER_WORDS[word.toLowerCase()] ?? Number.parseInt(word, 10);
const ordinalOf = (word: string) => ORDINAL_WORDS[word.toLowerCase()] ?? Number.parseInt(word, 10);

/** The Film planning stages, whose own names (`planningStageName`) and ids name the artifacts a reference may carry. */
export const DIRECTOR_FILM_PLANNING_STAGES = ["film-notes", "film-look", "film-design-style", "film-design-presence", "film-design-place", "film-design-props",
  "film-design-angles", "film-scenes", "film-blocking", "film-shots"] as const;
/** The story draft's own noun. */
export const DIRECTOR_STORY_NOUNS: readonly string[] = ["story"];
/** The waiting question's own word for whatever it shows ("this proposal"). */
export const DIRECTOR_PROPOSAL_NOUNS: readonly string[] = ["proposal"];

/** The nouns a planning stage is named by: its card name without "Film"/"Three Film", and its id without "film-"/"film-design-". */
export function directorStageNouns(stage: string): readonly string[] {
  const name = planningStageName(stage).toLowerCase().replace(/^(?:three\s+)?film\s+/, "").trim();
  const id = stage.replace(/^film-(?:design-)?/, "").replace(/-/g, " ").trim();
  return [...new Set([name, id].filter(Boolean))];
}
/** A noun's singular ("pitches" → "pitch", "places" → "place", "notes" → "note"); its last word only. */
function singular(noun: string): string {
  const word = noun.toLowerCase().replace(/\s+/g, " ").trim();
  return /(?:ch|sh|x)es$/.test(word) ? word.slice(0, -2) : /[^s]s$/.test(word) ? word.slice(0, -1) : word;
}
const plural = (noun: string) => { const one = singular(noun); return /(?:ch|sh|x)$/.test(one) ? `${one}es` : `${one}s`; };
/** Whether two nouns name the same thing, singular or plural ("place"/"places", "pitch"/"pitches"). */
export function directorSameNoun(a: string, b: string): boolean {
  return singular(a) === singular(b);
}
/**
 * The planning stage a noun names, or null (`film`: said with its app name, "Film …"). A noun that also counts the film's
 * own things ("scene", "place", "shot", "prop", "pitch", "angle") names its stage only in the plural or with "Film":
 * "the scenes", "the Film scene timing", never "the scene". Shared by the correction target and the request head.
 */
export function directorStageOfNoun(noun: string, film: boolean): string | null {
  const said = noun.toLowerCase().replace(/\s+/g, " ").trim();
  const item = ITEM_NOUNS.includes(said.replace(/(?:es|s)$/, "")) || ITEM_NOUNS.includes(said.replace(/s$/, ""));
  for (const stage of DIRECTOR_FILM_PLANNING_STAGES) {
    for (const own of directorStageNouns(stage)) {
      if (!directorSameNoun(own, said) || own.split(" ").length !== said.split(" ").length) continue;
      if (!film && item && !/s$/i.test(said)) return null;
      return stage;
    }
  }
  return null;
}
/*
 * The stage nouns that also COUNT THE FILM'S OWN THINGS ("the second scene", "the previous shot", "the first place"): read
 * as an artifact only with a version word or a status, never after an ordinal or "previous" alone.
 */
const ITEM_NOUNS = ["shot", "scene", "place", "prop", "pitch", "angle"];
const ALL_NOUNS = [...new Set([...DIRECTOR_FILM_PLANNING_STAGES.flatMap(directorStageNouns), ...DIRECTOR_STORY_NOUNS, ...DIRECTOR_PROPOSAL_NOUNS])];
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const forms = (nouns: readonly string[]) => [...new Set(nouns.flatMap(noun => [noun, singular(noun), plural(noun)]))].sort((a, b) => b.length - a.length)
  .map(form => escape(form).replace(/ /g, "\\s+")).join("|");
const NOUN = `(?:${forms(ALL_NOUNS)})`;
const WHOLE_NOUN = `(?:${forms(ALL_NOUNS.filter(noun => !ITEM_NOUNS.includes(singular(noun))))})`;
const NOT_DECIMAL = "(?![.,]\\d)";
const NO_NUMBER_AFTER = `(?!\\s*(?:[-#]|no\\.?|number)?\\s*(?:\\d|(?:${Object.keys(NUMBER_WORDS).join("|")})\\b))`;
const STATUS_WORDS = "accepted|approved|adopted|rejected|discarded|declined|chose|picked|signed\\s+off(?:\\s+on)?";
const HEAD = `(?:(film)\\s+)?(?:(?:(${NOUN})\\s+)?(?:version|draft|revision|one)|(${NOUN}))`;

export type DirectorStatedVersionSelect =
  | { readonly by: "number"; readonly version: number }
  | { readonly by: "status"; readonly status: "accepted" | "draft" | "rejected" }
  | { readonly by: "relative"; readonly which: "shown" | "latest" | "previous" | "last" };
/** One reference to a recorded version in the artist's words. */
export interface DirectorStatedVersion {
  /** The exact words, as typed. */
  readonly words: string;
  readonly at: number;
  readonly end: number;
  /** The artifact noun that qualifies it ("notes", "shots", "story"), lowercased; null when it is bare. */
  readonly noun: string | null;
  /** The noun was given its app name, "Film …" ("the Film shots version 2"). */
  readonly film: boolean;
  readonly select: DirectorStatedVersionSelect;
  /** Negated or excluded: "not version 2", "don't touch version 3", "except …", "skip the new draft", "leave … alone". */
  readonly excluded: boolean;
}

interface Read { readonly noun: string | null; readonly film: boolean; readonly select: DirectorStatedVersionSelect; readonly bare?: "full" | "ambiguous" }
interface Found extends Read { readonly at: number; readonly end: number; readonly rank: number }
/* "discarded" and "declined" are the recorded "rejected" status; the rest are "accepted". */
const STATUS = (word: string): "accepted" | "draft" | "rejected" => /^(?:rejected|discarded|declined)$/i.test(word) ? "rejected" : "accepted";
const lower = (value: string | undefined) => value ? value.toLowerCase().replace(/\s+/g, " ") : null;
const TOKENS: readonly { readonly re: RegExp; readonly rank: number; readonly read: (match: RegExpExecArray) => Read | null }[] = [
  /* "version 2", "version-2", "version #2", "version number 2", "revision two", "ver. 2", "rev 2", "draft 3", "draft two" */
  { rank: 3, re: new RegExp(`\\b(version|revision|ver\\.?|rev\\.?|draft)(?:\\s*[-#]\\s*|\\s+(?:no\\.?|number)\\s+|\\s*)${NUMBER}\\b${NOT_DECIMAL}`, "gi"),
    read: match => ({ noun: null, film: false, select: { by: "number", version: numberOf(match[2]) }, bare: /^(?:version|revision)$/i.test(match[1]) ? "full" : "ambiguous" }) },
  /* "v2", "V.2", "v 2" */
  { rank: 3, re: new RegExp(`\\bv(?:\\.\\s?|\\s)?(\\d{1,3})\\b${NOT_DECIMAL}`, "gi"),
    read: match => ({ noun: null, film: false, select: { by: "number", version: Number(match[1]) }, bare: "ambiguous" }) },
  /* "notes 2", "Film Notes 2", "story two": that artifact's own number only */
  { rank: 3, re: new RegExp(`\\b(?:(film)\\s+)?(notes|story)\\s+#?${NUMBER}\\b${NOT_DECIMAL}`, "gi"),
    read: match => ({ noun: lower(match[2]), film: !!match[1], select: { by: "number", version: numberOf(match[3]) } }) },
  /* "the second version", "the original draft", "the 2nd notes version" */
  { rank: 2, re: new RegExp(`\\b(?:(?:the|my|our)\\s+)?${ORDINAL}\\s+(?:(film)\\s+)?(?:(${NOUN})\\s+)?(?:version|draft|revision)\\b`, "gi"),
    read: match => ({ noun: lower(match[3]), film: !!match[2], select: { by: "number", version: ordinalOf(match[1]) } }) },
  /* "the second one", "the original notes", "the first notes" (never "the second scene") */
  { rank: 2, re: new RegExp(`\\b(?:the|my|our)\\s+${ORDINAL}\\s+(?:(film)\\s+)?(one|${WHOLE_NOUN})\\b`, "gi"),
    read: match => ({ noun: /^one$/i.test(match[3]) ? null : lower(match[3]), film: !!match[2], select: { by: "number", version: ordinalOf(match[1]) } }) },
  /* "the third shot list", "the second Film shot list": the Film shots' plan by its everyday name, an app name (round 5, I2) */
  { rank: 2, re: new RegExp(`\\b(?:the|my|our)\\s+${ORDINAL}\\s+(?:film\\s+)?shot\\s+list\\b`, "gi"),
    read: match => ({ noun: "shots", film: true, select: { by: "number", version: ordinalOf(match[1]) } }) },
  /* "the accepted notes", "the last accepted notes", "my approved one", "the adopted story", "the rejected draft" */
  { rank: 1, re: new RegExp(`\\b(?:the|my|our|that|your)\\s+(?:(?:already|previously|currently|earlier|last|latest|most\\s+recently)\\s+)?(accepted|approved|adopted|rejected|discarded|declined)\\s+${HEAD}\\b`, "gi"),
    read: match => ({ noun: lower(match[3] ?? match[4]), film: !!match[2], select: { by: "status", status: STATUS(match[1]) } }) },
  /* "the notes version I accepted", "the one we approved", "the story I adopted", "the notes I signed off on" */
  { rank: 1, re: new RegExp(`\\b(?:the|that)\\s+${HEAD}\\s+(?:(?:that|which)\\s+)?(?:I|we|you)\\s+(?:(?:had|have|['’]ve|already|just|previously|earlier|last)\\s+)*(${STATUS_WORDS})\\b`, "gi"),
    read: match => ({ noun: lower(match[2] ?? match[3]), film: !!match[1], select: { by: "status", status: STATUS(match[4]) } }) },
  /* "the notes that were accepted", "the version which was rejected" */
  { rank: 1, re: new RegExp(`\\b(?:the|that)\\s+${HEAD}\\s+(?:that|which)\\s+(?:was|were|got|has\\s+been|have\\s+been|had\\s+been)\\s+(accepted|approved|adopted|rejected|discarded|declined)\\b`, "gi"),
    read: match => ({ noun: lower(match[2] ?? match[3]), film: !!match[1], select: { by: "status", status: STATUS(match[4]) } }) },
  /* "what I accepted", "what we signed off on" */
  { rank: 1, re: new RegExp(`\\bwhat\\s+(?:I|we|you)\\s+(?:(?:had|have|['’]ve|already|just|previously|earlier|last)\\s+)*(${STATUS_WORDS})\\b`, "gi"),
    read: match => ({ noun: null, film: false, select: { by: "status", status: STATUS(match[1]) } }) },
  /* "the draft", "the new draft", "the latest notes draft" (never "draft 3" or "draft two", read above) */
  { rank: 1, re: new RegExp(`\\bthe\\s+(?:(?:new|newest|latest|current|pending|waiting)\\s+)?(?:(film)\\s+)?(?:(${NOUN})\\s+)?draft\\b${NO_NUMBER_AFTER}`, "gi"),
    read: match => ({ noun: lower(match[2]), film: !!match[1], select: { by: "status", status: "draft" } }) },
  /* "this version", "this draft", "the latest version", "the previous draft", "the last version" */
  { rank: 1, re: new RegExp(`\\b(this|the\\s+(?:current|new|newest|latest|previous|earlier|older|old|prior|last))\\s+(?:(film)\\s+)?(?:(${NOUN})\\s+)?(version|revision|draft)\\b${NO_NUMBER_AFTER}`, "gi"),
    read: match => {
      const said = match[1].toLowerCase().replace(/^the\s+/, "");
      if (match[4].toLowerCase() === "draft" && ["current", "new", "newest", "latest"].includes(said)) return null; // the draft, read above
      const which = said === "this" || said === "current" ? "shown" : said === "last" ? "last" : ["new", "newest", "latest"].includes(said) ? "latest" : "previous";
      return { noun: lower(match[3]), film: !!match[2], select: { by: "relative", which } };
    } },
  /* "this one", "the previous one", "the previous notes", "the earlier notes" (never "the previous scene", "the last one") */
  { rank: 1, re: new RegExp(`\\b(this|the\\s+(?:current|new|newest|latest|previous|earlier|prior))\\s+(?:(film)\\s+)?(one|${WHOLE_NOUN})\\b`, "gi"),
    read: match => {
      const said = match[1].toLowerCase().replace(/^the\s+/, "");
      const which = said === "this" || said === "current" ? "shown" : ["new", "newest", "latest"].includes(said) ? "latest" : "previous";
      return { noun: /^one$/i.test(match[3]) ? null : lower(match[3]), film: !!match[2], select: { by: "relative", which } };
    } },
  /* "the version before this one", "the one from before", "the notes before this draft" */
  { rank: 1, re: new RegExp(`\\bthe\\s+${HEAD}\\s+(?:from\\s+)?before(?:\\s+(?:this|the\\s+(?:new|current|latest))(?:\\s+(?:one|version|draft))?)?\\b`, "gi"),
    read: match => ({ noun: lower(match[2] ?? match[3]), film: !!match[1], select: { by: "relative", which: "previous" } }) },
];
/* An artifact noun right before a numbered version ("the notes version 2", "Film Notes v3"). */
const NOUN_BEFORE = new RegExp(`(?:\\b(?:the|my|our|this|that|these)\\s+)?(?:\\b(film)\\s+)?(?:\\bdesign\\s+)?\\b(${NOUN})\\s+$`, "i");
/* "the plan" or a stage's plan right before a numbered version ("the plan version 2", "the angles plan version 3"). */
const PLAN_BEFORE = new RegExp(`(?:\\b(?:the|my|our|this|that)\\s+)?(?:\\b(film)\\s+)?(?:\\b(${NOUN})\\s+)?\\bplan\\s+$`, "i");
/* "… of <noun phrase>" after a reference: the noun decides whose version it is. */
const OF_AFTER = /^\s+of\s+(?:(?:the|this|these|my|our|her|his|their|its|a|an)\s+)?(?:(film)\s+)?(?:design\s+)?([a-z][a-z’'-]*(?:\s+[a-z][a-z’'-]*)?)/i;
/*
 * THE CLOSED CLASSES THE POSITION RULES READ. A word that is none of these, right before a bare number and itself after a
 * determiner ("the droid V2", "the shot list draft 2", "her dress version 3"), makes a noun phrase that qualifies it: content.
 */
const DETERMINERS = /^(?:a|an|the|her|his|their|its|this|that|these|those|my|our|your|some|another|each|every)$/i;
const FUNCTION_WORDS = new Set(("in on from like than to for with at as into onto about over of by after before between since until against per via "
  + "and or but nor so yet because while when where if then not never no except without skip leave instead rather "
  + "is was are were be been being has have had does did do will would should could can may might must shall "
  + "also just only back again too still please now here there alone untouched unchanged intact it them me us i we you this that these those the my our your "
  + "revise fix correct change edit update rework redo rewrite use keep restore make").split(" "));
const FOLLOW_ALONE = /^\s*(?:$|[:;,.!?)\]}"“”'‘’—–-])/;
const FOLLOW_WORD = /^\s+([a-z][a-z’']*)/i;
const SERIES = /\b(?!v(?:\.\s?|\s)?\d)[a-z]{1,4}\d{1,4}[a-z0-9]*\b/i;
/* Negated or excluded: the closed grammatical class (lead's decision). */
const EXCLUDED_BEFORE = new RegExp(String.raw`(?:\b(?:not|never|don['’]?t|do\s+not|does\s+not|doesn['’]?t|didn['’]?t|did\s+not|won['’]?t|will\s+not)\s+(?:[a-z’']+\s+){0,2}`
  + String.raw`|\b(?:except(?:\s+for)?|other\s+than|(?:anything|everything|all)\s+but|without|skip(?:ping)?|rather\s+than|instead\s+of|leave|leaving|exclude|excluding|apart\s+from|aside\s+from)\s+(?:the\s+)?)$`, "i");
/*
 * QUOTED WORDS ARE TEXT: "…", “…”, ‘…’ and '…' alike. A straight single quote opens a quotation only at a word's start and
 * closes one only at its end, so an apostrophe ("version 1's", "don't") is never a quotation mark.
 */
function withoutQuotes(text: string): string {
  const blank = (quoted: string) => " ".repeat(quoted.length);
  return text.replace(/"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’/g, blank)
    .replace(/(^|[\s(\[{:;,—–-])('[^'\n]*?')(?=$|[\s.,;:!?)\]}—–-])/g, (_, before: string, quoted: string) => before + blank(quoted));
}

/**
 * A bare number qualified by another noun phrase is that thing's number, not a version: right after "a"/"an" ("a V8"),
 * after another number ("scene 2 version 3"), or after a word that is no function word and itself follows a determiner
 * ("the droid V2", "the shot list draft 2", "her dress version 3").
 */
function qualifiedByAnotherNoun(before: string): boolean {
  const words = before.trim().split(/\s+/).filter(Boolean), last = words.at(-1) ?? "";
  /* An opening bracket closes what came before it: "the notes (version 3)" is the notes' own version, said in brackets. */
  if (!last || /[:;,.!?()\[\]{}"“”—–-]$/.test(last)) return false;
  if (/^(?:a|an)$/i.test(last) || /\d$/.test(last)) return true;
  if (FUNCTION_WORDS.has(last.toLowerCase())) return false;
  const one = words.at(-2) ?? "", two = words.at(-3) ?? "";
  return DETERMINERS.test(one) || !FUNCTION_WORDS.has(one.toLowerCase()) && !/[:;,.!?]$/.test(one) && DETERMINERS.test(two);
}

/** Every version the words state, in order. Pure; reads no record. */
export function directorStatedVersions(text: string): DirectorStatedVersion[] {
  const plain = withoutQuotes(text), found: Found[] = [];
  for (const token of TOKENS) {
    for (const match of plain.matchAll(token.re)) {
      const read = token.read(match as RegExpExecArray);
      if (!read) continue;
      let at = match.index!, end = at + match[0].length, noun = read.noun, film = read.film;
      const before = plain.slice(0, at);
      if (read.bare) {
        const qualified = NOUN_BEFORE.exec(before), planned = qualified ? null : PLAN_BEFORE.exec(before);
        if (qualified) { noun = lower(qualified[2]); film = !!qualified[1]; at -= qualified[0].length; }
        /* "the plan version 2" is the waiting plan's; "the angles plan version 3" that stage's (round 5, I4). */
        else if (planned) { noun = lower(planned[2]); film = !!planned[1]; at -= planned[0].length; }
        else if (qualifiedByAnotherNoun(before)) continue;
      }
      const after = plain.slice(end);
      if (!/^\s*[’']s\b/i.test(after)) {
        const of = OF_AFTER.exec(after);
        if (of) {
          /* "… of <noun>": an artifact noun qualifies it; any other noun makes it that thing's version, the artist's content. */
          const head = new RegExp(`^(${NOUN})\\b`, "i").exec(of[2]);
          if (!head) continue;
          noun = lower(head[1]); film = !!of[1]; end += of[0].length - (of[2].length - head[1].length);
        } else if (read.bare === "ambiguous" && !FOLLOW_ALONE.test(after)) {
          /* "draft 2 more beats" (the verb), "a V8 engine": a short form followed by a content word is content. */
          const next = FOLLOW_WORD.exec(after)?.[1]?.toLowerCase();
          if (!next || !(FUNCTION_WORDS.has(next) || new RegExp(`^${NOUN}$`, "i").test(next))) continue;
        }
      }
      /* A model name in an alphanumeric series ("the robot R2 and V2"), never a version. */
      if (read.bare === "ambiguous" && /^v/i.test(plain.slice(match.index!, match.index! + 1))
        && SERIES.test(plain.slice(Math.max(0, match.index! - 30), match.index!) + " " + plain.slice(match.index! + match[0].length, match.index! + match[0].length + 30))) continue;
      found.push({ at, end, noun, film, select: read.select, rank: token.rank });
    }
  }
  /* Overlapping readings of one phrase keep the most specific ("the accepted version 2" is version 2). */
  const kept: Found[] = [];
  for (const row of [...found].sort((a, b) => b.rank - a.rank || (b.end - b.at) - (a.end - a.at) || a.at - b.at)) {
    if (!kept.some(other => row.at < other.end && other.at < row.end)) kept.push(row);
  }
  return kept.sort((a, b) => a.at - b.at).map(row => ({ words: text.slice(row.at, row.end).trim(), at: row.at, end: row.end, noun: row.noun, film: row.film,
    select: row.select, excluded: EXCLUDED_BEFORE.test(plain.slice(0, row.at)) }));
}

/** One recorded version of the bound artifact, by its own identity. */
export interface DirectorVersionRecord {
  readonly id: string;
  readonly version: number;
  /** The record's status ("accepted", "draft", "superseded", "rejected"; a story draft: "accepted" when adopted, else "draft"). */
  readonly status: string;
}
export interface DirectorVersionScope {
  /** Every recorded version of the artifact the binding names. */
  readonly records: readonly DirectorVersionRecord[];
  /** The version the binding names. */
  readonly bound: DirectorVersionRecord;
  /** Nouns naming the bound artifact. */
  readonly ownNouns: readonly string[];
  /** Nouns naming another artifact when given its app name ("the Film shots"); without "Film" they are content. */
  readonly otherNouns: readonly string[];
}
export type DirectorStatedVersionResolution =
  /** No version of this artifact is stated: the command is unchanged. */
  | { readonly outcome: "none" }
  /** Every stated version is the bound one, and none is excluded. */
  | { readonly outcome: "match"; readonly stated: readonly DirectorStatedVersion[] }
  /** The words name another version or artifact, or set a version aside. */
  | { readonly outcome: "conflict"; readonly stated: readonly DirectorStatedVersion[]; readonly named: readonly DirectorVersionRecord[];
      readonly otherArtifacts: readonly string[]; readonly excluded: readonly DirectorVersionRecord[] }
  /** A stated version matches no record, or more than one. */
  | { readonly outcome: "unresolved"; readonly stated: readonly DirectorStatedVersion[]; readonly unresolved: readonly { readonly words: string; readonly candidates: readonly DirectorVersionRecord[]; readonly number?: number }[] };

function recordsFor(select: DirectorStatedVersionSelect, scope: DirectorVersionScope): readonly DirectorVersionRecord[] {
  const records = scope.records, newest = [...records].sort((a, b) => b.version - a.version)[0];
  const previous = [...records].filter(row => row.version < scope.bound.version).sort((a, b) => b.version - a.version)[0];
  if (select.by === "number") return records.filter(row => row.version === select.version);
  if (select.by === "status") return records.filter(row => row.status === select.status);
  if (select.which === "shown") return records.filter(row => row.id === scope.bound.id);
  if (select.which === "latest") return newest ? [newest] : [];
  if (select.which === "previous") return previous ? [previous] : [];
  return [...new Map([newest, previous].filter((row): row is DirectorVersionRecord => !!row).map(row => [row.id, row])).values()];
}

/** The stated versions resolved against the bound artifact's records. */
export function resolveDirectorStatedVersions(text: string, scope: DirectorVersionScope,
  /** Versions the turn's scope binds to its own record (`directorRequestScopedVersions`): read as that record's, by its app name. */
  scoped: readonly { readonly at: number; readonly end: number; readonly noun: string; readonly words: string }[] = []): DirectorStatedVersionResolution {
  const resolution = resolveStated(text, scope, scoped);
  /* The Director Brain's note of the binding (record ids, versions and the outcome; no words). Observation only. */
  directorTraceNote(() => ({ node: "bind", kind: "bind.resolved", status: resolution.outcome === "match" || resolution.outcome === "none" ? "ok" : resolution.outcome === "conflict" ? "rejected" : "ambiguous",
    owner: "lib/director/stated-version.ts",
    label: resolution.outcome === "none" ? `No version of the bound record (v${scope.bound.version}) is stated; the command is unchanged.`
      : resolution.outcome === "match" ? `The stated version is the bound one (v${scope.bound.version}).`
      : resolution.outcome === "conflict" ? `The words name ${[...resolution.named.map(row => `v${row.version}`), ...resolution.otherArtifacts.map(() => "another record"), ...resolution.excluded.map(row => `not v${row.version}`)].join(", ")}, not the bound v${scope.bound.version}; the owner asks and starts nothing.`
      : `A stated version matches ${resolution.unresolved.map(row => `${row.candidates.length} record${row.candidates.length === 1 ? "" : "s"}`).join(", ")} of ${scope.records.length}; the owner asks and starts nothing.`,
    refs: [{ kind: "bound", id: scope.bound.id, version: scope.bound.version, label: scope.bound.status }],
    data: { outcome: resolution.outcome, bound: scope.bound.version, records: scope.records.map(row => `v${row.version}:${row.status}`), stated: "stated" in resolution ? resolution.stated.length : 0,
      named: resolution.outcome === "conflict" ? resolution.named.map(row => row.version) : [], excluded: resolution.outcome === "conflict" ? resolution.excluded.map(row => row.version) : [],
      otherArtifacts: resolution.outcome === "conflict" ? resolution.otherArtifacts.length : 0,
      candidates: resolution.outcome === "unresolved" ? resolution.unresolved.map(row => row.candidates.length) : [] } }));
  return resolution;
}
function resolveStated(text: string, scope: DirectorVersionScope, scoped: readonly { readonly at: number; readonly end: number; readonly noun: string; readonly words: string }[]): DirectorStatedVersionResolution {
  const own = (noun: string) => scope.ownNouns.some(row => directorSameNoun(row, noun));
  const bound = (ref: DirectorStatedVersion): DirectorStatedVersion => {
    const by = ref.noun === null ? scoped.find(row => row.at === ref.at && row.end === ref.end) : undefined;
    return by ? { ...ref, noun: by.noun, film: true, words: own(by.noun) ? ref.words : by.words } : ref;
  };
  const stated = directorStatedVersions(text).map(bound).filter(ref => ref.noun === null || own(ref.noun)
    || ref.film && scope.otherNouns.some(row => directorSameNoun(row, ref.noun!)));
  if (!stated.length) return { outcome: "none" };
  const named = new Map<string, DirectorVersionRecord>(), excluded = new Map<string, DirectorVersionRecord>(), otherArtifacts: string[] = [];
  const unresolved: { words: string; candidates: readonly DirectorVersionRecord[]; number?: number }[] = [];
  for (const ref of stated) {
    if (ref.noun !== null && !own(ref.noun)) { otherArtifacts.push(ref.words); continue; }
    const records = recordsFor(ref.select, scope);
    if (records.length !== 1) { unresolved.push({ words: ref.words, candidates: records, ...(ref.select.by === "number" && Number.isFinite(ref.select.version) ? { number: ref.select.version } : {}) }); continue; }
    if (ref.excluded) excluded.set(records[0].id, records[0]);
    else if (records[0].id !== scope.bound.id) named.set(records[0].id, records[0]);
  }
  const sorted = (rows: Map<string, DirectorVersionRecord>) => [...rows.values()].sort((a, b) => a.version - b.version);
  /*
   * "Revise version 3, not version 2": the target the words name is the bound version and the version set aside is a
   * different one, so the correction enters with the bound version (protocol 3 §1b, lead 2026-11-26). Setting the bound
   * version itself aside, or setting a version aside with no target named, still asks.
   */
  const target = stated.some(ref => !ref.excluded && (ref.noun === null || own(ref.noun)) && recordsFor(ref.select, scope).length === 1
    && recordsFor(ref.select, scope)[0].id === scope.bound.id);
  if (target && !excluded.has(scope.bound.id)) excluded.clear();
  if (named.size || otherArtifacts.length || excluded.size) return { outcome: "conflict", stated, named: sorted(named), otherArtifacts, excluded: sorted(excluded) };
  if (unresolved.length) return { outcome: "unresolved", stated, unresolved };
  return { outcome: "match", stated };
}

/** How an owner says its artifact's versions. */
export interface DirectorStatedVersionSay {
  /** "Film notes", "story". */
  readonly artifact: string;
  /** "version 3", "draft 3". */
  readonly short: (record: DirectorVersionRecord) => string;
  /** "accepted", "draft", "superseded", "adopted". */
  readonly status: (record: DirectorVersionRecord) => string;
  /** "the question waiting", "the draft waiting". */
  readonly waiting: string;
  /** The owner's rule, a full sentence: "A correction revises the version its question shows, and reads only that version." */
  readonly rule: string;
  /** What the artist can do with the bound version, a full sentence. */
  readonly next: string;
}
const list = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/**
 * The clarification for a conflict or an unresolved version: the versions the words name or set aside, the version the
 * binding names, that nothing was queued or changed, and the question. Null when the command may be admitted.
 */
export function directorStatedVersionWords(resolution: DirectorStatedVersionResolution, scope: DirectorVersionScope, say: DirectorStatedVersionSay): string | null {
  if (resolution.outcome === "none" || resolution.outcome === "match") return null;
  const label = (record: DirectorVersionRecord) => `${say.artifact} ${say.short(record)} (${say.status(record)})`;
  const ask = `Nothing was queued or changed. Which version do you mean? ${say.next}`;
  if (resolution.outcome === "conflict") {
    const names = [...resolution.named.map(label), ...resolution.otherArtifacts.map(words => `“${words}”`)];
    const parts = [names.length ? `name ${list(names)}` : "", resolution.excluded.length ? `set aside ${list(resolution.excluded.map(say.short))}` : ""].filter(Boolean);
    const aside = resolution.excluded.length ? " Words that set a version aside are asked about, never read as the choice." : "";
    return `Your words ${parts.join(" and ")}, but ${say.waiting} is ${label(scope.bound)}. ${say.rule}${aside} ${ask}`;
  }
  /* A version stated by its ordinal or number is said as its number too ("the third version" is version 3), so the artist sees which one was read (round 2, S3 VB06). */
  const read = (row: (typeof resolution.unresolved)[number]) => row.number !== undefined && !new RegExp(`\\b${row.number}\\b`).test(row.words) ? ` (${say.short({ version: row.number } as DirectorVersionRecord)})` : "";
  const asked = resolution.unresolved.map(row => row.candidates.length ? `“${row.words}”${read(row)}, which could be ${list(row.candidates.map(say.short))}` : `“${row.words}”${read(row)}, which matches no recorded version`);
  const recorded = [...scope.records].sort((a, b) => a.version - b.version).map(row => `${say.short(row)} (${say.status(row)})`);
  return `Your words name ${list(asked)}. ${say.artifact} has ${recorded.length ? list(recorded) : "no recorded version"}, and ${say.waiting} is ${label(scope.bound)}. ${ask}`;
}
