import { MOTION_PLACEHOLDER_RULE, lintPlanningProse, motionPlaceholdersIn, type PlanningFinding, type PlanningProseOptions } from "@/lib/projects/planning/planning-findings";
import { motionLineForbiddenWord } from "@/lib/projects/planning/director-motion";
import { FILM_SHOT_WORD_RULES, angleWordIn, figureWordIn, insideOutWordIn, stillCameraWordIn, type FilmShotWordRuleCode } from "@/lib/projects/planning/film-shot-render-checks";
import { CONTINUITY_WORD_RULES, frameBodyWordIn, personNamedAt, placeOnlySentenceNames, unseenThingsNamed, type ContinuityWordRuleCode } from "@/lib/projects/planning/film-continuity";
import { FILM_CLIP_WORD_RULES, filmStartPhrasesIn } from "@/lib/projects/planning/film-compose";
import { COMPOSITION_RULES, MOTION_PROMPT_RULES, SUBJECT_MOTION_RULES, locateAdvisories } from "@/lib/projects/prompt-advisories";
import { W22_MEASURED_REF } from "@/lib/projects/board-lint";
import { adapterTriggerSpans, libraryNameSpans } from "@/lib/projects/word-pieces";

/**
 * THE WORD CHECK (issue #241, Tier 1): which of these words do the measured checks already know get drawn?
 *
 * The owner, 2026-11-21: find out which words make the models draw things the artist did not ask for, without
 * guessing. This is the half that needs no GPU: every word or phrase an EXISTING check flags, found in place in the
 * artist's own words, with the check's code, why it is drawn and where that was measured. It asks the checks
 * themselves and copies none of their words:
 *
 *   planning-findings  `lintPlanningProse`, which runs the board's word rules (W1, W2, W5, W6, W9, W22) as a probe
 *                      panel and its own (HANDS, PHONE, COPY, HALO, S7, NEG, SIMILE, MASS-NOUN, ...), every word list
 *                      read from planning-vocabulary.json and board-lint-vocabulary.json
 *   the shot list      FIGURE, ANGLE, STILL-CAMERA (a still) or MOTION-WORD (a clip), film-shot-render-checks.ts, and
 *                      INSIDE-OUT only when the artist says the place is outdoors (what its picture shows is its own)
 *   the continuity     CONT-FRAME-BODY, PLACE-DESCRIBED and CONT-UNSEEN, film-continuity.ts, only when the artist
 *                      says what they need (the still's planned frame; what the place's picture shows and lacks)
 *   the clip rules     a clip only, as advice: what film-compose.ts takes out of its own clip words (a push-in or pull-back
 *                      with someone in frame, a named start) and the shot writer's MOTION-PLACEHOLDER
 *   the advisories     prompt-advisories.ts, the composition rules for a still and the motion rules for a clip
 *
 * NOTHING NEW IS CLAIMED HERE. A word is highlighted only when one of those checks flags it, and a check that is not
 * run (it needs what a prompt alone does not carry) is listed as not run, never guessed at. A check that only quotes
 * the words it matched is located in the text: each quoted word is found where it stands, and where the same words
 * stand more than once, each place is kept only if the check still flags it with the others masked out, so a context
 * rule ("The table, holding a bowl" is no hand) highlights the place it meant. Words a check quoted that cannot be
 * found are returned as unplaced, never dropped.
 *
 * READ SENTENCE BY SENTENCE. The checks are run on each sentence (split where stillWordsSentences splits), which is
 * how a sentence of a shot's words reaches them, and which lets a check that reports only its first match report one
 * per sentence. The advisories, whose patterns carry their own lookaheads, run on the whole text.
 *
 * Pure: no store, no clock, no model, no network. It imports node:crypto through the planning checks, so it runs on
 * the server (POST /api/word-check), and it lives outside lib/lab because the Lab's purity guard keeps every planning
 * check and advisory out of the Lab's admission paths (tests/lab-purity.test.mjs).
 */

export type WordRiskKind = "still" | "motion";
export const WORD_RISK_KINDS: readonly WordRiskKind[] = Object.freeze(["still", "motion"]);
export type WordRiskFrame = "wide" | "medium" | "close";
export const WORD_RISK_FRAMES: readonly WordRiskFrame[] = Object.freeze(["wide", "medium", "close"]);
/** "block" | "gate" | "report" are the Director's severities for that check; "advice" is a prompt advisory, which never blocks. */
export type WordRiskSeverity = "block" | "gate" | "report" | "advice";
export type WordRiskSource = "planning-findings" | "board-lint" | "film-shot-render-checks" | "film-continuity" | "film-compose" | "prompt-advisories";

export const WORD_CHECK_MAX_CHARS = 6_000;
export const WORD_CHECK_MAX_PLACE_THINGS = 40;

export interface WordRisk {
  readonly start: number;
  readonly end: number;
  /** The text at [start, end), exactly as written. */
  readonly text: string;
  readonly code: string;
  readonly severity: WordRiskSeverity;
  /** Why it is drawn, in the check's own words. */
  readonly reason: string;
  /** Where that was measured, as the check records it; null where the check records none. */
  readonly measuredRef: string | null;
  readonly source: WordRiskSource;
}

export interface UnplacedWordRisk extends Omit<WordRisk, "start" | "end" | "text"> {
  /** The words the check quoted, which are not in the text as written. */
  readonly match: string;
}

export interface WordRiskOptions {
  readonly kind: WordRiskKind;
  /** The still's planned frame: CONT-FRAME-BODY is a medium or close still's rule. */
  readonly frame?: WordRiskFrame | null;
  /**
   * The place's picture: what it shows, what it lacks, and whether someone is in this picture (PLACE-DESCRIBED,
   * CONT-UNSEEN); and whether the place is outdoors ("exterior", INSIDE-OUT), as a Film place's design records it.
   */
  readonly place?: {
    readonly shows?: readonly string[];
    readonly lacks?: readonly string[];
    readonly someoneInFrame?: boolean;
    readonly setting?: "interior" | "exterior";
  } | null;
  /**
   * The library's character names, read by the route: W22 flags each one where the words name it, as the board's
   * check does. A name in render words is drawn as a stranger or as lettering, never as the character.
   */
  readonly libraryNames?: readonly string[];
  /** The library's adapter triggers, read by the route: a clip names its person by one ("bndwdth walks to the gate"). */
  readonly adapterTriggers?: readonly string[];
}

export interface WordRiskNotRun {
  readonly code: string;
  readonly why: string;
}

export interface WordRiskReport {
  readonly kind: WordRiskKind;
  /** In text order (then the longer first); several checks may flag the same words, each its own span. */
  readonly spans: readonly WordRisk[];
  readonly unplaced: readonly UnplacedWordRisk[];
  /** Which checks ran on these words. */
  readonly ran: readonly string[];
  /** Which did not, and what each needs that these words do not carry. */
  readonly notRun: readonly WordRiskNotRun[];
}

/** The board's word rules, which reach these words through lintPlanningProse's probe panel. */
const BOARD_WORD_CODES: ReadonlySet<string> = new Set(["W1", "W2", "W5", "W6", "W9", "W22"]);

/* The Lab's words are the artist's own (GRAIN is theirs, reported, never retaken) and every one is render-bound. */
const PROSE_OPTIONS: PlanningProseOptions = Object.freeze({ artistWords: true });

/* The panel editor's own pattern for a camera move written in prose; here it only finds the move. */
const CAMERA_MOVE_RULE = SUBJECT_MOTION_RULES.find((rule) => rule.code === "camera-elsewhere")!;
type FilmClipWordRuleCode = keyof typeof FILM_CLIP_WORD_RULES;

interface Segment { readonly start: number; readonly end: number; readonly text: string }

/** The sentences of the text, where stillWordsSentences splits them (after . ! ? and at line breaks), with where each sits. */
export function wordCheckSentences(text: string): Segment[] {
  const segments: Segment[] = [];
  const boundary = /(?<=[.!?])\s+|\n+/g;
  let from = 0;
  const push = (start: number, end: number) => {
    const raw = text.slice(start, end);
    const lead = raw.length - raw.trimStart().length;
    const trimmed = raw.trim();
    if (trimmed) segments.push({ start: start + lead, end: start + lead + trimmed.length, text: trimmed });
  };
  for (const match of text.matchAll(boundary)) {
    push(from, match.index ?? 0);
    from = (match.index ?? 0) + match[0].length;
  }
  push(from, text.length);
  return segments;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Where these words stand in the text: whole words, case aside; failing that, the way the checks that read a "plain"
 * text match them (apostrophes dropped, hyphens and underscores as spaces: "birds eye" stands in "bird's-eye"); failing
 * that, anywhere, case aside; and each of those again without a leading article, which the plain readers drop from
 * the name they look for ("the fallen trunks" is named by "fallen trunks").
 */
export function wordCheckOccurrences(text: string, words: string): { readonly start: number; readonly end: number }[] {
  const needles = [words.trim(), words.trim().replace(/^(?:the|a|an)\s+/i, "")].filter((needle, index, all) => needle && all.indexOf(needle) === index);
  for (const needle of needles) {
    const spaced = needle.split(/\s+/).map(escapeRegExp).join("\\s+");
    const attempts = [
      new RegExp(`(?<![\\p{L}\\p{N}_-])${spaced}(?![\\p{L}\\p{N}_-])`, "giu"),
      new RegExp(`(?<![\\p{L}\\p{N}])${[...needle.replace(/['’]/g, "").replace(/[-_\s]+/g, " ")].map((character) => character === " " ? "[\\s_-]+" : `${escapeRegExp(character)}['’]?`).join("")}(?![\\p{L}\\p{N}])`, "giu"),
      new RegExp(spaced, "giu"),
    ];
    for (const pattern of attempts) {
      const found = [...text.matchAll(pattern)].map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
      if (found.length) return found;
    }
  }
  return [];
}

function masked(text: string, keep: { start: number; end: number }, all: readonly { start: number; end: number }[]): string {
  let out = text;
  for (const other of all) {
    if (other.start === keep.start && other.end === keep.end) continue;
    out = out.slice(0, other.start) + " ".repeat(other.end - other.start) + out.slice(other.end);
  }
  return out;
}

/**
 * The places in a sentence the check meant: every occurrence when there is one, else those the check still flags when
 * every other occurrence is masked out (all of them when none does on its own, as two together may).
 */
function placesFlagged(sentence: string, words: string, stillFlagged: (maskedSentence: string) => boolean): { start: number; end: number }[] {
  const found = wordCheckOccurrences(sentence, words);
  if (found.length <= 1) return found;
  const kept = found.filter((occurrence) => stillFlagged(masked(sentence, occurrence, found)));
  return kept.length ? kept : found;
}

const plainEqual = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");

/** The words a finding quoted, one by one: the whole match where it is in the sentence as written, else its parts. */
function quotedPieces(finding: Pick<PlanningFinding, "code" | "match">, sentence: string): string[] {
  const match = finding.match ?? "";
  if (!match.trim()) return [];
  if (wordCheckOccurrences(sentence, match).length) return [match];
  const parts = finding.code === "RING-AIR" ? match.split(/;\s+/) : finding.code === "COLON" ? match.split(/(?<=:)\s+/) : match.split(/,\s+/);
  return [...new Set(parts.map((part) => part.trim()).filter(Boolean))];
}

function proseFindings(sentence: string): PlanningFinding[] {
  return lintPlanningProse([{ path: "s", text: sentence, renderBound: true }], PROSE_OPTIONS);
}

/** A planning finding's message, which opens with the probe field's name, read as being about this sentence. */
function proseReason(finding: PlanningFinding, source: WordRiskSource): string {
  return finding.message.replace(/^"s\d*"/, source === "board-lint" ? "These words" : "This sentence");
}

/** Every place a first-match check flags in a sentence: the match, then the same check either side of it. */
function everyFirstMatch(sentence: string, find: (text: string) => string | null): { start: number; end: number; unplaced?: string }[] {
  const out: { start: number; end: number; unplaced?: string }[] = [];
  const walk = (from: number, to: number, depth: number) => {
    if (to <= from || depth > 64) return;
    const piece = sentence.slice(from, to);
    const word = find(piece);
    if (!word) return;
    const at = wordCheckOccurrences(piece, word)[0];
    if (!at) {
      out.push({ start: -1, end: -1, unplaced: word });
      return;
    }
    walk(from, from + at.start, depth + 1);
    out.push({ start: from + at.start, end: from + at.end });
    walk(from + at.end, to, depth + 1);
  };
  walk(0, sentence.length, 0);
  return out;
}

export function labWordRisks(text: string, options: WordRiskOptions): WordRiskReport {
  const kind = options.kind;
  const spans: WordRisk[] = [];
  const unplaced: UnplacedWordRisk[] = [];
  const seen = new Set<string>();
  const add = (risk: WordRisk) => {
    const key = `${risk.code}\0${risk.start}\0${risk.end}`;
    if (seen.has(key)) return;
    seen.add(key);
    spans.push(risk);
  };
  const ran: string[] = [];
  const notRun: WordRiskNotRun[] = [];
  const sentences = wordCheckSentences(text ?? "");

  /* 1. The planning prose checks, with the board's word rules, sentence by sentence. */
  ran.push("planning prose checks (lintPlanningProse), with the board's word rules W1, W2, W5, W6 and W9; S7 reads the place as dry, so a wet word is flagged");
  for (const segment of sentences) {
    for (const finding of proseFindings(segment.text)) {
      const source: WordRiskSource = BOARD_WORD_CODES.has(finding.code) ? "board-lint" : "planning-findings";
      const base = { code: finding.code, severity: finding.severity, reason: proseReason(finding, source), measuredRef: finding.measuredRef ?? null, source };
      const pieces = quotedPieces(finding, segment.text);
      if (!pieces.length) {
        unplaced.push({ ...base, match: finding.match ?? "" });
        continue;
      }
      for (const piece of pieces) {
        const places = placesFlagged(segment.text, piece, (maskedSentence) => proseFindings(maskedSentence)
          .some((again) => again.code === finding.code && quotedPieces(again, maskedSentence).some((other) => plainEqual(other, piece))));
        if (!places.length) {
          unplaced.push({ ...base, match: piece });
          continue;
        }
        for (const place of places) add({ ...base, start: segment.start + place.start, end: segment.start + place.end, text: text.slice(segment.start + place.start, segment.start + place.end) });
      }
    }
  }

  /* 2. The shot list's word rules: FIGURE and ANGLE on both, STILL-CAMERA on a still's words, MOTION-WORD on a clip's;
        INSIDE-OUT on both where the place is outdoors, what its picture shows being its own names (a shot list's are
        the place's furniture and lights, and the shot's props). */
  const shows = [...new Set((options.place?.shows ?? []).map((thing) => thing.trim()).filter(Boolean))];
  const lacks = [...new Set((options.place?.lacks ?? []).map((thing) => thing.trim()).filter(Boolean))];
  const outdoors = options.place?.setting === "exterior";
  const shotRules: readonly [FilmShotWordRuleCode, (sentence: string) => string | null][] = [
    ["FIGURE", figureWordIn],
    kind === "still" ? ["STILL-CAMERA", stillCameraWordIn] : ["MOTION-WORD", motionLineForbiddenWord],
    ["ANGLE", angleWordIn],
    ...(outdoors ? [["INSIDE-OUT", (sentence: string) => insideOutWordIn(sentence, shows)] as [FilmShotWordRuleCode, (sentence: string) => string | null]] : []),
  ];
  ran.push(`the shot list's word rules (${shotRules.map(([code]) => code).join(", ")})`);
  if (!outdoors) notRun.push({ code: "INSIDE-OUT", why: "A rule for a place designed as outdoors: say the place is outdoors to run it." });
  for (const [code, find] of shotRules) {
    const rule = FILM_SHOT_WORD_RULES[code];
    const base = { code, severity: rule.severity, reason: rule.reason, measuredRef: rule.measuredRef, source: "film-shot-render-checks" as const };
    for (const segment of sentences) {
      for (const place of everyFirstMatch(segment.text, find)) {
        if (place.unplaced !== undefined) unplaced.push({ ...base, match: place.unplaced });
        else add({ ...base, start: segment.start + place.start, end: segment.start + place.end, text: text.slice(segment.start + place.start, segment.start + place.end) });
      }
    }
  }

  /* 3. The continuity's word rules, each only when the artist has said what it needs. */
  const continuity = (code: ContinuityWordRuleCode) => {
    const rule = CONTINUITY_WORD_RULES[code];
    return { code, severity: rule.severity, reason: rule.reason, measuredRef: rule.measuredRef, source: "film-continuity" as const };
  };
  if (kind === "still" && (options.frame === "medium" || options.frame === "close")) {
    ran.push(`CONT-FRAME-BODY (a ${options.frame} still)`);
    const base = continuity("CONT-FRAME-BODY");
    for (const segment of sentences) {
      for (const place of everyFirstMatch(segment.text, frameBodyWordIn)) {
        if (place.unplaced !== undefined) unplaced.push({ ...base, match: place.unplaced });
        else add({ ...base, start: segment.start + place.start, end: segment.start + place.end, text: text.slice(segment.start + place.start, segment.start + place.end) });
      }
    }
  } else {
    notRun.push({ code: "CONT-FRAME-BODY", why: kind === "motion" ? "A still's rule: it reads the words a still is drawn from."
      : options.frame === "wide" ? "A medium or close still's rule: a wide still shows the whole person anyway." : "A medium or close still's rule: say the still's planned frame to run it." });
  }
  if (kind === "still" && shows.length && options.place?.someoneInFrame) {
    ran.push("PLACE-DESCRIBED (what the place's picture shows, with someone in the picture)");
    const base = continuity("PLACE-DESCRIBED");
    for (const segment of sentences) {
      if (placeOnlySentenceNames(segment.text, shows)) add({ ...base, start: segment.start, end: segment.end, text: segment.text });
    }
  } else {
    notRun.push({ code: "PLACE-DESCRIBED", why: kind === "motion" ? "A still's rule: it reads the words a still is drawn from."
      : !shows.length ? "Needs what the place's picture shows." : "Applies only with someone in the picture: say so to run it." });
  }
  if (lacks.length) {
    ran.push("CONT-UNSEEN (what the place's picture lacks)");
    const base = continuity("CONT-UNSEEN");
    for (const segment of sentences) {
      for (const thing of unseenThingsNamed(segment.text, shows, lacks)) {
        const places = placesFlagged(segment.text, thing, (maskedSentence) => unseenThingsNamed(maskedSentence, shows, lacks).includes(thing));
        if (!places.length) unplaced.push({ ...base, match: thing });
        for (const place of places) add({ ...base, start: segment.start + place.start, end: segment.start + place.end, text: text.slice(segment.start + place.start, segment.start + place.end) });
      }
    }
  } else {
    notRun.push({ code: "CONT-UNSEEN", why: "Needs what the place's picture lacks." });
  }

  /* 4. The clip rules the Film composer applies to its own words, said of words written by hand: advice, never a refusal. */
  if (kind === "motion") {
    /* A person is named by the continuity's own words, by a character's name, or by an adapter's trigger. */
    const personAt = (sentence: string): number => {
      const places = [personNamedAt(sentence), ...(options.libraryNames ?? []).flatMap((name) => libraryNameSpans(sentence, name).map((span) => span.start)),
        ...(options.adapterTriggers ?? []).flatMap((trigger) => adapterTriggerSpans(sentence, trigger).map((span) => span.start))].filter((place) => place >= 0);
      return places.length ? Math.min(...places) : -1;
    };
    const people = sentences.map((segment) => personAt(segment.text));
    const someone = options.place?.someoneInFrame === true || people.some((place) => place >= 0);
    let unanswered = false;
    sentences.forEach((segment, index) => {
      const person = people[index];
      const advise = (code: FilmClipWordRuleCode, start: number, end: number) =>
        add({ ...FILM_CLIP_WORD_RULES[code], code, severity: "advice", source: "film-compose", start: segment.start + start, end: segment.start + end, text: segment.text.slice(start, end) });
      /* The advisories' own camera-move pattern finds the move. "She pulls back from the edge" is hers, not the view's. */
      const moves = locateAdvisories(segment.text, [CAMERA_MOVE_RULE])
        .filter((move) => /\b(?:push|pull)/i.test(move.match) && (!/^(?:push|pull)/i.test(move.match) || person < 0 || person > move.index))
        .map((move) => ({ start: move.index, end: move.index + (/^[^,;]*?(?=[,;]|[.!?]*$)/.exec(segment.text.slice(move.index))?.[0].length ?? move.match.length), pull: /\bpull/i.test(move.match) }));
      for (const move of moves) {
        if (someone) advise(move.pull ? "pull-back-person" : "push-in-person", move.start, move.end);
        else unanswered = true;
      }
      if (person < 0) return;
      for (const named of filmStartPhrasesIn(segment.text)) {
        if (named.start > person && !moves.some((move) => named.start >= move.start && named.end <= move.end)) advise("start-named", named.start, named.end);
      }
      for (const words of motionPlaceholdersIn(segment.text, shows)) {
        const places = placesFlagged(segment.text, words, (maskedSentence) => motionPlaceholdersIn(maskedSentence, shows).includes(words));
        const base = { ...MOTION_PLACEHOLDER_RULE, code: "MOTION-PLACEHOLDER", severity: "advice" as const, source: "planning-findings" as const };
        if (!places.length) unplaced.push({ ...base, match: words });
        for (const place of places) add({ ...base, start: segment.start + place.start, end: segment.start + place.end, text: segment.text.slice(place.start, place.end) });
      }
    });
    ran.push("the Film composer's clip rules (a push-in or pull-back with someone in frame, a named start) and MOTION-PLACEHOLDER, on the sentences about a person");
    if (unanswered) notRun.push({ code: "push-in-person, pull-back-person", why: "These words move the view and name nobody: say someone is in this picture to run them." });
  }

  /* 5. The prompt advisories, every match on the whole text. */
  const rules = kind === "still" ? COMPOSITION_RULES : MOTION_PROMPT_RULES;
  ran.push(`the prompt advisories (${rules.map((rule) => rule.code).join(", ")})`);
  for (const advisory of locateAdvisories(text ?? "", rules)) {
    add({ start: advisory.index, end: advisory.index + advisory.match.length, text: advisory.match, code: advisory.code, severity: "advice", reason: advisory.message, measuredRef: advisory.measuredRef, source: "prompt-advisories" });
  }

  /* 6. W22, a name in the words, against the library's character names (the route reads them; case-insensitive and
        whole-word, as board-lint matches names: "Zero" is not found in "zerobandwidth"). The matcher is shared with the
        tokenizer view (lib/projects/word-pieces.ts), so the two sections mark the same words as names. */
  const names = [...new Set((options.libraryNames ?? []).map((name) => name.trim()).filter((name) => name.length >= 2))];
  if (names.length) {
    ran.push(`W22 (a name in the words) against your library's ${names.length} character ${names.length === 1 ? "name" : "names"}`);
    for (const name of names) {
      for (const { start, end } of libraryNameSpans(text ?? "", name)) {
        add({ start, end, text: (text ?? "").slice(start, end), code: "W22", severity: "report", measuredRef: W22_MEASURED_REF, source: "board-lint",
          reason: `These words name ${name}, a character in your library. Identity comes from the reference image, and a name in render words is drawn as a stranger or as lettering. Describe the person instead ("the woman … she").` });
      }
    }
  } else {
    notRun.push({ code: "W22", why: "A name in the words is found against your library's character names, and the library has none." });
  }

  notRun.push(
    { code: "S5, S6", why: "They compare words with a board's declared times of day and palette groups, which a prompt alone does not carry." },
    { code: "speed words", why: "Checked only on the slow-motion lane (ltx25-i2v-speed), which this check is not told about." },
  );
  spans.sort((a, b) => a.start - b.start || b.end - a.end || a.code.localeCompare(b.code));
  return Object.freeze({ kind, spans: Object.freeze(spans), unplaced: Object.freeze(unplaced), ran: Object.freeze(ran), notRun: Object.freeze(notRun) });
}

/* ------------------------------------------------------------- the request */

export class WordCheckRequestError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "WordCheckRequestError";
  }
}

const REQUEST_KEYS = ["text", "kind", "frame", "place"];
const PLACE_KEYS = ["shows", "lacks", "someoneInFrame", "setting"];
const PLACE_SETTINGS = ["interior", "exterior"] as const;

function thingList(value: unknown, name: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > WORD_CHECK_MAX_PLACE_THINGS || value.some((thing) => typeof thing !== "string" || thing.length > 200)) {
    throw new WordCheckRequestError(`place.${name} is a list of up to ${WORD_CHECK_MAX_PLACE_THINGS} names.`);
  }
  return value as string[];
}

/** A Word check request: the words, still or motion, and what the continuity rules need. Closed: an unknown key is refused by name. */
export function parseWordCheckRequest(value: unknown): { readonly text: string; readonly options: WordRiskOptions } {
  const body = value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!body) throw new WordCheckRequestError("A Word check request is a JSON object.");
  const unexpected = Object.keys(body).filter((key) => !REQUEST_KEYS.includes(key));
  if (unexpected.length) throw new WordCheckRequestError(`The Word check has no field for ${unexpected.join(", ")}.`);
  if (typeof body.text !== "string" || !body.text.trim()) throw new WordCheckRequestError("There are no words to check.");
  if (body.text.length > WORD_CHECK_MAX_CHARS) throw new WordCheckRequestError(`The words are limited to ${WORD_CHECK_MAX_CHARS} characters.`);
  if (!WORD_RISK_KINDS.includes(body.kind as WordRiskKind)) throw new WordCheckRequestError("kind is still or motion.");
  if (body.frame !== undefined && body.frame !== null && !WORD_RISK_FRAMES.includes(body.frame as WordRiskFrame)) throw new WordCheckRequestError("frame is wide, medium or close.");
  let place: WordRiskOptions["place"] = null;
  if (body.place !== undefined && body.place !== null) {
    const raw = typeof body.place === "object" && !Array.isArray(body.place) ? body.place as Record<string, unknown> : null;
    if (!raw || Object.keys(raw).some((key) => !PLACE_KEYS.includes(key))) throw new WordCheckRequestError("place is { shows, lacks, someoneInFrame, setting }.");
    if (raw.someoneInFrame !== undefined && typeof raw.someoneInFrame !== "boolean") throw new WordCheckRequestError("place.someoneInFrame is true or false.");
    if (raw.setting !== undefined && raw.setting !== null && !PLACE_SETTINGS.includes(raw.setting as (typeof PLACE_SETTINGS)[number])) throw new WordCheckRequestError("place.setting is interior or exterior.");
    const setting = raw.setting === undefined || raw.setting === null ? null : raw.setting as (typeof PLACE_SETTINGS)[number];
    place = { shows: thingList(raw.shows, "shows"), lacks: thingList(raw.lacks, "lacks"), someoneInFrame: raw.someoneInFrame === true, ...(setting ? { setting } : {}) };
  }
  return { text: body.text, options: { kind: body.kind as WordRiskKind, frame: (body.frame ?? null) as WordRiskFrame | null, place } };
}
