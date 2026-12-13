/**
 * WHERE A TYPED CORRECTION GOES, READ FROM THE RECORDS (#290 P3, corrections reconciled onto deploy 211, 2026-11-27).
 *
 * On deploy 211 a typed "Fix …", "Correct …" or "Revise …" was a planning correction of WHATEVER QUESTION WAITED: with
 * Film Notes version 3 waiting, "Fix shot 3's still: she should face the lake" queued a Planner pass revising the Notes,
 * the composer having sent the waiting question's binding with the turn. "Change the notes so she waits longer" and "the
 * pitch B title is wrong" reached no owner at all and were answered by the model. The held C2/C3 branch built a 4,000-line
 * frame, plan and Editor-room reading for this; it was never qualified, and its route labels and sentence rules predate
 * deploy 211's operational boundary, S2 and the outcome contract. This is the narrow part that closes the gap:
 *
 *   - THE ASK (`directorCorrectionAsked`): an imperative correction verb at the head of the message ("fix", "correct",
 *     "revise", and "change", "update", "rework", "rewrite", "redo", "adjust", "amend"), or a record said to be wrong
 *     ("the pitch B title is wrong", "Shot 3's still needs fixing"). Its HEAD is the noun phrase after the verb, cut at the
 *     first clause boundary (":", " - ", ",", "so", "to", "because" …), or the declarative's subject. A question, a
 *     negation or a condition is no ask: those keep their own paths.
 *   - THE TARGET (`directorCorrectionTarget`), read from the head only, never from the content after it: a Shot's still or
 *     clip ("shot 3's still", "the clip of shot 2", "this shot's still", a bare "the still" with a Shot selected); a pitch
 *     by letter; a planning stage by its app name ("the Film shots", anywhere in the head) or as the whole head ("the
 *     notes", "the scenes", "the pitches"; a counting noun only in the plural: "the scenes", never "the scene"); a stage
 *     noun with a stated version ("the notes version I accepted") only when it is the waiting stage's own noun, has its app
 *     name, or no question waits (S2's lead decision: another stage's bare noun inside a reply is the artist's content);
 *     the story; the cut. Several distinct records named ask which, and start nothing.
 *   - THE RESOLUTION, against the records the caller passes (`directorCorrectionResolve`):
 *       * the waiting question's own stage (`outcome: "question"`): the existing path, unchanged: the closed parser's
 *         reply-binding checks, S2's stated-version resolution (`directorStatedPlanningVersionRefusal`) and
 *         `validateDirectorCommand` at admission, then `request-correction` bound to the question, which queues a
 *         corrected proposal for review and accepts nothing;
 *       * any other planning stage: its key (a place by name when several) and its version, from the recorded versions
 *         (S2's resolver over that stage's own records; a draft and an accepted version with none stated ask which), then a
 *         server reply naming the record and version, that nothing was queued, how the conversation corrects (only the
 *         waiting question's version), and what replacing the version does downstream, read by the planning staleness
 *         owner (`planningArtifactStaleness`) over the recorded inputs of the accepted versions;
 *       * a Shot: by number (`shot.index`, as every Shot command reads it), or the selected Shot, or the film's only Shot;
 *         an unknown number, or no Shot named or selected among several, asks which, naming the Shots. Resolved, the reply
 *         names the Shot and its existing still or motion path, and what each step does to its media, read from the render
 *         lifecycle owners (`correction-consequences.ts`, ported from C2). The artist's words are never composed into an
 *         instruction (AGENTS.md: the bound instruction is the artist's words);
 *       * the story or the cut alone: `none`, their own owners' paths as on deploy 211 (the story parser's revise, the
 *         Editor's proposal).
 *
 * Nothing here runs an owner, writes, reads a store or calls a model. Pure, given its inputs.
 */
import type { PlanningArtifact } from "@/lib/projects/planning/staleness";
import { planningArtifactStaleness, planningInputRef } from "@/lib/projects/planning/staleness";
import { planningStageName } from "@/lib/projects/planning/planning-card-model";
import type { Project } from "@/lib/projects/types";
import type { DirectorDecisionQuestion } from "./conversation-types";
import { DIRECTOR_FILM_PLANNING_STAGES, DIRECTOR_PROPOSAL_NOUNS, directorStageNouns, directorStageOfNoun, directorStatedVersions, resolveDirectorStatedVersions,
  type DirectorVersionRecord } from "./stated-version";
import { directorShotDeicticNamed, directorShotNumbersNamed, directorShotOrdinalsNamed } from "./shot-reference";
import { directorMotionChangeConsequences, directorStillChangeConsequences, type DirectorCorrectionShotMedia } from "./correction-consequences";
import { directorGuidanceObject } from "./message-intent";
import { DIRECTOR_CORRECTION_CHANGE_VERB } from "./change-vocabulary";
import { directorClauseQuestioned, directorRequestHead, directorRequestScopedVersions, type DirectorRequestHeadTarget } from "./request-head";

export type DirectorCorrectionForm = "revise" | "change" | "declarative";
export interface DirectorCorrectionAsk {
  /** "revise": fix/correct/revise (deploy 211's closed parser reads these); "change": the other verbs; "declarative": "… is wrong". */
  readonly form: DirectorCorrectionForm;
  /** The noun phrase the correction is about, as typed. Empty when the verb is followed by a clause (“Revise: …”, “Revise so …”). */
  readonly head: string;
  /**
   * Whether the words say anything beyond the verb and its head besides courtesy or timing ("when you can", "please", "for
   * me"): "Update the notes when you can" says nothing to change (recheck L1), so a new form without it is not entered.
   */
  readonly content: boolean;
  /**
   * The record the turn's scope names ("On Film shots version 2, change …", `request-head.ts`): read once for every reader.
   * A stage scope is the record; a Shot the clause names inside it without a part is that plan's row, not a second record.
   */
  readonly scope?: DirectorRequestHeadTarget | null;
  /**
   * Led by a change verb of the shared vocabulary that the correction did not read before ("move", "swap", "set", "turn", "make",
   * "add", …; round 5 I6). The planning parser admits it where it would have asked about the change's target, never past the
   * Editor's, a creative or a production request.
   */
  readonly extended?: true;
}
export type DirectorCorrectionFacet = "still" | "clip";
/** A record a correction can name. */
export type DirectorCorrectionTarget =
  /** A Shot by number (null: the selected Shot, "this shot"); its facet, or null when the words name none. */
  | { readonly kind: "shot"; readonly index: number | null; readonly facet: DirectorCorrectionFacet | null; readonly said: string }
  | { readonly kind: "stage"; readonly stage: string; readonly letter: string | null; readonly said: string }
  | { readonly kind: "story"; readonly said: string }
  | { readonly kind: "cut"; readonly said: string };
/** A resolved record, by its own identity. */
export type DirectorCorrectionRecord =
  | { readonly kind: "planning"; readonly stage: string; readonly key: string; readonly artifactId: string; readonly version: number; readonly status: string; readonly letter: string | null }
  | { readonly kind: "shot"; readonly shotId: string; readonly index: number; readonly facet: DirectorCorrectionFacet | null };
export type DirectorCorrectionResolution =
  /** Not a correction this reads: the turn keeps deploy 211's path. */
  | { readonly outcome: "none" }
  /** A correction of the Director's own guidance ("Revise your advice: …"): no record is its target, the waiting question's
      included; the turn is the conversation's (V1 closeout, C3). */
  | { readonly outcome: "guidance" }
  /** The waiting question's own stage: the existing correction path decides (reply binding, S2, admission). */
  | { readonly outcome: "question"; readonly letter: string | null }
  /** A server reply: a clarification naming the candidates, or the resolved record with its path and consequences. Nothing starts. */
  | { readonly outcome: "reply"; readonly reply: "ask" | "explain"; readonly about: "shot" | "stage" | "several"; readonly text: string;
      readonly record: DirectorCorrectionRecord | null; readonly candidates: readonly string[] };

const LEAD = /^(?:(?:please|ok(?:ay)?|now|so|then|also|just|right)\b[,\s]*)*/i;
/* A correction is asked by a verb ("Fix …") or by naming it as the thing asked for ("Ask for a correction to the second …", "Request a
   revision of …") or by taking an earlier version back to change it ("Bring back the first notes and add …"). */
const VERB = new RegExp(String.raw`^(fix|correct|revise|change|update|rework|rewrite|redo|adjust|amend|bring\s+back|(?:ask|request)\s+(?:for\s+)?(?:an?\s+|another\s+)?(?:correction|revision|rewrite|change)\s+(?:to|of|on|for|in)|${DIRECTOR_CORRECTION_CHANGE_VERB})\b[,\s]*`, "i");
/* The verbs a correction read before the shared vocabulary (`change-vocabulary.ts`, round 5 I6): an ask led by any other is `extended`. */
const OWN_VERB = /^(?:fix|correct|revise|change|update|rework|rewrite|redo|adjust|amend|bring\s+back|ask|request)\b/i;
const REVISE_VERBS = new Set(["fix", "correct", "revise"]);
const reviseVerb = (verb: string) => REVISE_VERBS.has(verb.toLowerCase()) || /^(?:ask|request)\b.*\b(?:correction|revision)\b/i.test(verb);
/* Where the noun phrase after the verb ends: punctuation, a dash, a new line, or a word that opens a clause or a phrase about it. */
const HEAD_END = /[:;,!?]|\.(?:\s|$)|\s[-–—]\s|\n|(?:^|\s)(?:so|to|because|since|where|when|while|with|by|which|that|until|before|after|instead|rather|but|if|as|into|from|now|please)\b/i;
/* "… is wrong", "… needs fixing": the subject is the record said to be wrong. A critique ("that still looks off") is no
   correction asked: it keeps the conversation (tests/director-motion-planning-route.test.mjs). */
const WRONG = /^(?:(?:the|this|that|my|our)\s+)?(.{1,80}?)\s+(?:(?:is|are)\s+(?:(?:all|still|completely|just|totally)\s+)?(?:wrong|incorrect|not\s+right|broken|mistaken)|needs?\s+(?:fixing|correcting|a\s+fix|a\s+correction|to\s+(?:change|be\s+(?:fixed|corrected|changed))))\b/i;
const COURTESY = /\b(?:please|thanks?|thank\s+you|for\s+(?:me|us)|now|later|soon|today|tonight|asap|again|too|(?:when(?:ever)?|if)\s+you\s+(?:can|could|get\s+(?:a\s+)?(?:chance|minute|moment)|have\s+(?:a\s+)?(?:time|minute|moment)))\b/gi;
const DETERMINER = /^(?:(?:the|my|our|this|that|these|those|its|her|his|their)\s+)+/i;

/**
 * The correction a message asks for, or null: a question, a negation and a condition are none. The verb is read in the
 * turn's request clause (`directorRequestHead`: its scope and courtesy removed), so "On Film shots version 2, change …" and
 * "Could you fix …" are read as "change …" and "fix …"; the scope's record travels with the ask. Pure.
 */
export function directorCorrectionAsked(text: string): DirectorCorrectionAsk | null {
  if (!text.trim() || text.trim().length > 2000) return null;
  const read = directorRequestHead(text.trim()), words = read.request;
  if (!words || read.asking || directorClauseQuestioned(read.clause)) return null;
  const scope = read.target ? { scope: read.target } : {};
  const lead = LEAD.exec(words)![0], verb = VERB.exec(words.slice(lead.length));
  if (verb) {
    const rest = words.slice(lead.length + verb[0].length);
    const end = HEAD_END.exec(rest);
    const head = (end ? rest.slice(0, end.index) : rest).trim(), tail = end ? rest.slice(end.index) : "";
    const own = OWN_VERB.test(verb[1]), said = /[a-z0-9]/i.test(tail.replace(COURTESY, " "));
    /* A shared-vocabulary verb's object is usually what changes ("Swap shots 3 and 4", "Add a heron"), so it says something
       unless it is a record's name alone ("Move the notes"). */
    return { form: reviseVerb(verb[1]) ? "revise" : "change", head, content: said || !own && !!head && !recordOnly(head), ...scope, ...(own ? {} : { extended: true as const }) };
  }
  const wrong = WRONG.exec(words);
  /* A condition or a report is no correction asked: "If the notes are wrong, …", "I think the notes are wrong". */
  return wrong && !/[,;:]/.test(wrong[1]) && !/^(?:if|when|unless|maybe|perhaps|whether|i\s+think|i\s+guess)\b/i.test(wrong[1]) ? { form: "declarative", head: wrong[1].trim(), content: true, ...scope } : null;
}

/** A head that only names a record ("the notes", "the Film shots", "shot 3", "the story", "the cut"). */
function recordOnly(head: string): boolean {
  const part = head.replace(DETERMINER, "").replace(/[.!]+$/, "").trim(), named = /^(film\s+)?(.+)$/i.exec(part);
  return !part || !!named && !!directorStageOfNoun(named[2], !!named[1]) || /^(?:film\s+)?shot\s+lists?$|^shots?\s*#?\s*[a-z0-9]+$|^(?:story(?:\s+draft)?|draft|(?:final\s+)?cut|edit|sequence|timeline)$/i.test(part);
}
const FACETS: Readonly<Record<string, DirectorCorrectionFacet>> = { still: "still", keyframe: "still", picture: "still", image: "still", frame: "still",
  clip: "clip", take: "clip", motion: "clip", video: "clip", camera: "clip" };
const FACET = "(?:opening\\s+)?(still|keyframe|picture|image|frame|clip|take|motion|video|camera(?:\\s+move)?)";
/* A facet said OF a Shot: "shot 3's still", "shot three's clip", "the third shot's still", "this shot's still", "the still of
   shot 3", "the clip in the third shot". */
const FACET_AFTER_SHOT = new RegExp(`\\bshot(?:\\s*#?\\s*[a-z0-9]+)?['’]s\\s+${FACET}\\b`, "gi");
const FACET_BEFORE_SHOT = new RegExp(`\\b${FACET}\\s+(?:of|for|on|in)\\s+(?:the\\s+|this\\s+|that\\s+)?(?:[a-z0-9]+\\s+)?shot\\b`, "gi");
const HEAD_FACET = new RegExp(`\\b${FACET}\\b`, "gi");
const BARE_FACET = /^(?:opening\s+)?(still|keyframe|clip|take)$/i;
const facetOf = (word: string) => FACETS[word.toLowerCase().split(/\s+/)[0]];
/** The stage a noun names, or null (`film`: given its app name): the shared reader (`stated-version.ts`). */
const stageOfNoun = directorStageOfNoun;
const ALL_STAGE_NOUNS = [...new Set(DIRECTOR_FILM_PLANNING_STAGES.flatMap(directorStageNouns))].sort((a, b) => b.length - a.length)
  .map(noun => noun.replace(/ /g, "\\s+"));
const FILM_NOUN = new RegExp(`\\bfilm\\s+(${ALL_STAGE_NOUNS.map(noun => `${noun}(?:e?s)?`).join("|")})\\b`, "gi");

export interface DirectorCorrectionTargetOptions {
  /** The whole message: Shots, pitches and stages by their app name are read anywhere in it, never only in the head. */
  readonly text?: string;
  /** This film's Shots, for their labels. */
  readonly shots?: readonly { readonly index: number; readonly label?: string | null }[];
}
/* A Shot label as whole words, without a leading article or possessives: "The Jetty at Dusk's" -> "jetty at dusk". */
const labelWords = (text: string) => text.toLowerCase().replace(/['’]s\b/g, "").replace(/[^a-z0-9]+/g, " ").trim().replace(/^(?:the|a|an)\s+/, "");

/**
 * EVERY SHOT THE WORDS NAME, ANYWHERE IN THE MESSAGE (#290 P3 recheck HIGH, 2026-11-27). The first version read a Shot only
 * in a few shapes inside the head, and every other shape ("Fix shot 3: …", "Revise shot 3 so …", "Fix shot three's still",
 * "Fix the third shot's still", "Fix her pose in shot 3", "Fix this shot") fell back to the waiting question's binding: a
 * Notes pass carrying Shot words. A Shot is named by its number in any form the shared reader knows (`shot-reference.ts`:
 * digits, number words, ranges, ordinals), as "this/that/the selected shot", by a bare facet head ("Fix the still"), or by
 * its whole label (two words or more, so a one-word label is not read inside the artist's prose). Its facet is the one said
 * of it, or the head's own facet; none, and the reply asks which. The one exception is the shot plan's own question (Film
 * shots, Film blocking): there a Shot named with no facet is that plan's shot, as C2's D1 held.
 */
function directorCorrectionShotTargets(text: string, head: string, ownStage: string | null, shots: readonly { readonly index: number; readonly label?: string | null }[],
  bareFacet: boolean): DirectorCorrectionTarget[] {
  const numbers = [...directorShotNumbersNamed(text), ...directorShotOrdinalsNamed(text)];
  const words = ` ${labelWords(text)} `;
  for (const shot of shots) {
    const label = labelWords(shot.label ?? "");
    if (label.split(" ").length >= 2 && words.includes(` ${label} `)) numbers.push(shot.index);
  }
  const deictic = directorShotDeicticNamed(text) || bareFacet;
  const indexes = [...new Set(numbers)];
  if (!indexes.length && !deictic) return [];
  const facets = new Set<DirectorCorrectionFacet>();
  for (const pattern of [FACET_AFTER_SHOT, FACET_BEFORE_SHOT]) for (const match of text.matchAll(pattern)) facets.add(facetOf(match[1]));
  if (!facets.size) for (const match of head.matchAll(HEAD_FACET)) facets.add(facetOf(match[1]));
  const facet = facets.size === 1 ? [...facets][0] : null;
  /* The shot plan's own question: a Shot named with no facet is that plan's shot (its correction keeps the existing path). */
  if (facet === null && !facets.size && (ownStage === "film-shots" || ownStage === "film-blocking")) return [];
  const said = (index: number | null) => index === null ? "this shot" : `shot ${index}`;
  return [...indexes.map(index => ({ kind: "shot" as const, index, facet, said: said(index) })),
    ...(deictic && !indexes.length ? [{ kind: "shot" as const, index: null, facet, said: bareFacet ? head : said(null) }] : [])];
}

/**
 * The records a correction's head names. `ownStage`: the waiting question's stage, whose bare noun with a version is its
 * own (another stage's bare noun with a version is content while a question waits: S2's lead decision). Pure.
 */
export function directorCorrectionTarget(ask: DirectorCorrectionAsk, ownStage: string | null, options: DirectorCorrectionTargetOptions = {}): DirectorCorrectionTarget[] {
  const head = ask.head, whole = options.text ?? head, found: DirectorCorrectionTarget[] = [];
  let bareFacet = false;
  for (const match of whole.matchAll(/\bpitch\s+([abc])\b/gi)) found.push({ kind: "stage", stage: "film-look", letter: match[1].toUpperCase(), said: match[0] });
  for (const match of whole.matchAll(FILM_NOUN)) {
    const stage = stageOfNoun(match[1], true);
    if (stage) found.push({ kind: "stage", stage, letter: null, said: match[0] });
  }
  for (const raw of head.split(/\s+(?:and|&|plus)\s+/i)) {
    const part = raw.replace(DETERMINER, "").replace(/[.!]+$/, "").trim();
    if (!part) continue;
    if (/^(?:story(?:\s+draft)?|draft\s+story)$/i.test(part)) { found.push({ kind: "story", said: raw.trim() }); continue; }
    if (/^(?:(?:final\s+)?cut|edit|sequence|timeline|editor(?:\s+sequence)?)$/i.test(part)) { found.push({ kind: "cut", said: raw.trim() }); continue; }
    if (BARE_FACET.test(part)) { bareFacet = true; continue; }
    const named = /^(film\s+)?(.+)$/i.exec(part)!, stage = stageOfNoun(named[2], !!named[1]);
    if (stage) { found.push({ kind: "stage", stage, letter: null, said: raw.trim() }); continue; }
    /* A stage noun carrying a stated version ("the notes version I accepted", "the Film shots version 2"). */
    for (const ref of directorStatedVersions(raw.trim())) {
      const named = ref.noun ? stageOfNoun(ref.noun, true) : null;
      if (named && (ref.film || ownStage === null || named === ownStage)) found.push({ kind: "stage", stage: named, letter: null, said: ref.words });
    }
  }
  /* THE TURN'S SCOPE names its record once (`request-head.ts`): a stage scope is the record, and a Shot the clause names in it
     with no part said is that plan's row ("On Film shots version 2, change shot 12 …"), never a second record; a stated
     part ("shot 12's still") is a Shot's media and still asks which. A story draft or the cut keeps its owner's path. */
  const scope = ask.scope ?? null;
  if (scope?.kind === "stage") found.push({ kind: "stage", stage: scope.stage, letter: null, said: scope.said });
  else if (scope?.kind === "draft" && scope.story) found.push({ kind: "story", said: scope.said });
  else if (scope?.kind === "cut") found.push({ kind: "cut", said: scope.said });
  const shots = directorCorrectionShotTargets(whole, head, ownStage, options.shots ?? [], bareFacet);
  found.push(...(scope?.kind === "stage" ? shots.filter(row => row.kind !== "shot" || row.facet !== null) : shots));
  /* One record named twice ("the Film shots" read as a phrase and as the head) is one target. */
  const key = (row: DirectorCorrectionTarget) => row.kind === "shot" ? `shot:${row.index}:${row.facet}` : row.kind === "stage" ? `stage:${row.stage}` : row.kind;
  const kept = new Map<string, DirectorCorrectionTarget>();
  for (const row of found) {
    const previous = kept.get(key(row));
    if (!previous || row.kind === "stage" && row.letter && previous.kind === "stage" && !previous.letter) kept.set(key(row), row);
  }
  return [...kept.values()];
}

/* ── resolution ───────────────────────────────────────────────────────────────────────────────────────────────────── */

type Artifact = Pick<PlanningArtifact, "id" | "kind" | "key" | "version" | "status" | "content" | "contentSha" | "inputs"> & { readonly stale?: boolean };
export interface DirectorCorrectionResolveInput {
  readonly text: string;
  readonly ask: DirectorCorrectionAsk;
  readonly question: Pick<DirectorDecisionQuestion, "binding"> | null;
  /** The waiting question in words with its presses (`directorCurrentQuestionWords`), or null when none waits. */
  readonly questionWords: string | null;
  readonly artifacts: readonly Artifact[];
  /** This film's planning stages and the artifact kind each writes. */
  readonly stages: readonly { readonly stage: string; readonly kind: string }[];
  readonly project: Pick<Project, "shots" | "storyboardBoard"> | null;
  /** The Shot selected with the turn (`shotId`), if any. */
  readonly focusShotId?: string | null;
}
const NOTHING = "Nothing was queued or changed.";
const list = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const placeName = (row: Artifact | undefined) => object(row?.content) && typeof row.content.name === "string" && row.content.name.trim() ? row.content.name.trim() : null;
/** A planning version as the card names it: "Film places · The Hall version 2 (accepted)". */
export function directorPlanningVersionWords(stage: string, row: Artifact, status = true): string {
  const place = stage === "film-design-place" && placeName(row) ? ` · ${placeName(row)}` : "";
  return `${planningStageName(stage)}${place} version ${row.version}${status ? ` (${row.status})` : ""}`;
}
const shotWords = (index: number) => `Shot ${index}`;
const shotList = (indexes: readonly number[]) => indexes.length > 12 ? `Shots ${indexes[0]}–${indexes.at(-1)}` : list(indexes.map(shotWords));

/**
 * WHAT REPLACING A PLANNING VERSION DOES DOWNSTREAM, read by the staleness owner. Every accepted version of another stage
 * is asked `planningArtifactStaleness` against the current accepted set with this stage's accepted content replaced; one
 * whose reasons then name this stage's input reads it, and accepting a corrected version puts it out of date. Its own
 * recorded values stand in for inputs that are not planning versions (the film's words, its clock), which this does not
 * vary. Pure.
 */
export function directorPlanningCorrectionConsequence(artifacts: readonly Artifact[], stages: readonly { readonly stage: string; readonly kind: string }[],
  stage: string, kind: string, key: string): string {
  const name = planningStageName(stage), ref = planningInputRef(kind, key);
  const accepted = artifacts.find(row => row.kind === kind && row.key === key && row.status === "accepted");
  if (!accepted) return `${name} has no accepted version yet, so no later stage reads it: a corrected version puts nothing else out of date.`;
  const current = new Map(artifacts.filter(row => row.status === "accepted").map(row => [planningInputRef(row.kind, row.key), row.contentSha] as const));
  const stageOf = (row: Artifact) => stages.find(item => item.kind === row.kind)?.stage ?? null;
  const reads = artifacts.filter(row => row.status === "accepted" && !(row.kind === kind && row.key === key)).filter(row => {
    const replaced = new Map<string, string>([...Object.entries(row.inputs ?? {}), ...current]);
    replaced.set(ref, "0".repeat(64));
    return planningArtifactStaleness(row as Parameters<typeof planningArtifactStaleness>[0], replaced).reasons.some(reason => reason.input === ref);
  }).map(row => { const own = stageOf(row); return own ? directorPlanningVersionWords(own, row, false) : null; }).filter((row): row is string => !!row);
  const replaces = `Accepting a corrected version replaces the accepted ${directorPlanningVersionWords(stage, accepted, false)}`;
  if (!reads.length) return `${replaces}; no accepted later stage reads it, so nothing else goes out of date.`;
  const parts = stage === "film-look" ? " (a later stage that reads only parts of the pitches the correction leaves unchanged stays current)" : "";
  return `${replaces}, and the planning staleness check then holds these accepted versions that read it out of date${parts}: ${list(reads)}.`;
}

function media(shot: Project["shots"][number]): DirectorCorrectionShotMedia {
  return { index: shot.index, keyframe: shot.keyframe ?? null, clip: shot.clip ?? null, clipRunId: shot.clipRunId ?? null, takes: shot.takes?.length ?? 0 };
}

/** A Shot's still or clip: its existing path and what each step does to its media, said from the owners. */
function shotReply(project: Pick<Project, "shots" | "storyboardBoard">, shot: Project["shots"][number], facet: DirectorCorrectionFacet): string {
  const n = shot.index, name = `${shotWords(n)}${shot.label?.trim() ? ` (“${shot.label.trim()}”)` : ""}`;
  const panels = [...(project.storyboardBoard?.panels ?? [])].sort((a, b) => a.order - b.order);
  /* A panel's number as the board review numbers it (`board-production-commands.ts`: order + 1). */
  const linked = shot.storyboardPanelId ? panels.find(row => row.id === shot.storyboardPanelId) ?? null : null, panel = linked ? linked.order : -1;
  const lead = `That correction is about ${name}'s ${facet === "still" ? "opening still" : "clip and its motion"}. ${NOTHING} Your words were not turned into an instruction or sent to a planner.`;
  if (facet === "still") {
    const board = panel >= 0 ? ` Its board panel ${panel + 1} can be changed instead: “Show me the board.”, then “Replace panel ${panel + 1}'s picture words with these exact words: “…””.` : "";
    const steps = directorStillChangeConsequences(media(shot)).map(row => row.words).join(" ");
    return `${lead} A Shot's still changes through its own opening still words, in your exact words: “Show me ${shotWords(n)}'s exact opening still instruction.”, then “Revise ${shotWords(n)}'s opening still instruction with these exact words: “…””, then “Save this exact opening instruction.”${board} ${steps}`;
  }
  const steps = directorMotionChangeConsequences(media(shot)).map(row => row.words).join(" ");
  return `${lead} A Shot's motion changes through a draft for your review or your exact words: “Prepare a revised motion instruction for ${shotWords(n)}.”, then “Save this motion instruction.” ${steps}`;
}

/** Which part of one Shot a correction is about, asked when the words name none: both paths, named with the Shot's own number. */
function facetQuestion(shot: Project["shots"][number]): string {
  const n = shot.index, name = `${shotWords(n)}${shot.label?.trim() ? ` (“${shot.label.trim()}”)` : ""}`;
  return `That correction is about ${name}. ${NOTHING} Which part of it do you mean: its opening still (“Show me ${shotWords(n)}'s exact opening still instruction.”) or its clip and motion (“Prepare a revised motion instruction for ${shotWords(n)}.”)?`;
}
function shotResolution(input: DirectorCorrectionResolveInput, target: Extract<DirectorCorrectionTarget, { kind: "shot" }>): DirectorCorrectionResolution {
  const shots = [...(input.project?.shots ?? [])].sort((a, b) => a.index - b.index), indexes = shots.map(row => row.index);
  const what = target.facet === "still" ? "still" : target.facet === "clip" ? "clip" : "Shot";
  const whose = target.facet ? `Shot's ${what}` : "Shot";
  if (!input.project) return { outcome: "reply", about: "shot", reply: "ask", record: null, candidates: [],
    text: `That correction names ${target.index === null ? "a Shot" : shotWords(target.index)}, not the question waiting, and this film's Shots were not read for this reply. ${NOTHING}` };
  if (!shots.length) return { outcome: "reply", about: "shot", reply: "ask", record: null, candidates: [],
    text: `That correction names a ${whose}, but this film has no Shots yet. ${NOTHING} The Shots are built from the accepted board.` };
  const resolved = (shot: Project["shots"][number]): DirectorCorrectionResolution => target.facet === null
    ? { outcome: "reply", about: "shot", reply: "ask", record: { kind: "shot", shotId: shot.id, index: shot.index, facet: null }, candidates: ["its opening still", "its clip and motion"], text: facetQuestion(shot) }
    : { outcome: "reply", about: "shot", reply: "explain", record: { kind: "shot", shotId: shot.id, index: shot.index, facet: target.facet }, candidates: [], text: shotReply(input.project!, shot, target.facet) };
  if (target.index !== null) {
    const shot = shots.find(row => row.index === target.index);
    if (!shot) return { outcome: "reply", about: "shot", reply: "ask", record: null, candidates: indexes.map(shotWords),
      text: `This film has no ${shotWords(target.index)}; its Shots are ${shotList(indexes)}. ${NOTHING} Which ${target.facet ? `Shot's ${what}` : "Shot"} do you mean?` };
    return resolved(shot);
  }
  const focus = input.focusShotId ? shots.find(row => row.id === input.focusShotId) ?? null : null;
  const shot = focus ?? (shots.length === 1 ? shots[0] : null);
  if (!shot) return { outcome: "reply", about: "shot", reply: "ask", record: null, candidates: indexes.map(shotWords),
    text: `“${target.said}” names no Shot, and none is selected. ${NOTHING} Which ${target.facet ? `Shot's ${what}` : "Shot"} do you mean: ${shotList(indexes)}?` };
  return resolved(shot);
}

function stageResolution(input: DirectorCorrectionResolveInput, target: Extract<DirectorCorrectionTarget, { kind: "stage" }>): DirectorCorrectionResolution {
  const { stage } = target, name = planningStageName(stage), kind = input.stages.find(row => row.stage === stage)?.kind ?? null;
  const all = kind ? input.artifacts.filter(row => row.kind === kind) : [];
  if (!kind || !all.length) return { outcome: "reply", about: "stage", reply: "explain", record: null, candidates: [],
    text: `That correction is about ${name}, which has no version in this film yet, so there is nothing of it to correct. ${NOTHING}` };
  /* A keyed stage (one place per key): the key the words name by its recorded name, or ask. */
  const keys = [...new Set(all.map(row => row.key))];
  let key = keys.length === 1 ? keys[0] : null;
  if (key === null) {
    const named = keys.filter(candidate => { const place = placeName(all.find(row => row.key === candidate && row.status === "accepted") ?? all.find(row => row.key === candidate));
      return !!place && new RegExp(`(?<![\\p{L}\\p{N}])${place.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(input.text); });
    if (named.length === 1) key = named[0];
    else {
      const candidates = keys.map(candidate => { const row = all.find(item => item.key === candidate && item.status === "accepted") ?? all.find(item => item.key === candidate)!;
        return `${name}${placeName(row) ? ` · ${placeName(row)}` : ` (${candidate})`}`; });
      return { outcome: "reply", about: "stage", reply: "ask", record: null, candidates, text: `${name} holds ${candidates.length} records: ${list(candidates)}. ${NOTHING} Which one do you mean?` };
    }
  }
  const records = all.filter(row => row.key === key).sort((a, b) => a.version - b.version);
  const say = (row: Artifact) => directorPlanningVersionWords(stage, row);
  const draft = [...records].reverse().find(row => row.status === "draft" && !row.stale) ?? null;
  const accepted = records.find(row => row.status === "accepted") ?? null;
  const fallback = (draft ?? accepted ?? records.at(-1))!;
  const versionRecord = (row: Artifact): DirectorVersionRecord => ({ id: row.id, version: row.version, status: row.status });
  const scope = { records: records.map(versionRecord), bound: versionRecord(fallback), ownNouns: [...directorStageNouns(stage), ...DIRECTOR_PROPOSAL_NOUNS],
    otherNouns: DIRECTOR_FILM_PLANNING_STAGES.filter(other => other !== stage).flatMap(directorStageNouns) };
  const stated = resolveDirectorStatedVersions(input.text, scope, directorRequestScopedVersions(input.text));
  let chosen: Artifact | null = null;
  if (stated.outcome === "none") {
    if (draft && accepted && draft.id !== accepted.id) return { outcome: "reply", about: "stage", reply: "ask", record: null, candidates: [say(draft), say(accepted)],
      text: `${name} has two current versions: ${say(draft)} and ${say(accepted)}. ${NOTHING} Which version do you mean?` };
    chosen = fallback;
  } else if (stated.outcome === "match") chosen = fallback;
  else if (stated.outcome === "conflict" && stated.named.length === 1 && !stated.excluded.length && !stated.otherArtifacts.length) chosen = records.find(row => row.id === stated.named[0].id) ?? null;
  if (!chosen) {
    const words = stated.outcome === "none" || stated.outcome === "match" ? [] : stated.stated.map(row => `“${row.words}”`);
    return { outcome: "reply", about: "stage", reply: "ask", record: null, candidates: records.map(say),
      text: `Your words ${words.length ? `name ${list(words)}, which does not settle on one version` : "do not settle on one version"} of ${name}: it has ${list(records.map(say))}. ${NOTHING} Which version do you mean?` };
  }
  /* A pitch by letter: one the chosen version records. */
  const content: unknown = chosen.content;
  const pitches: Record<string, unknown>[] | null = object(content) && Array.isArray(content.pitches) ? (content.pitches as unknown[]).filter(object) : null;
  const pitch = target.letter && pitches ? pitches.find(row => row.letter === target.letter) ?? null : null;
  if (target.letter && pitches && !pitch) {
    const letters = pitches.map(row => String(row.letter)).filter(Boolean);
    return { outcome: "reply", about: "stage", reply: "ask", record: null, candidates: letters.map(letter => `pitch ${letter}`),
      text: `${say(chosen)} has no pitch ${target.letter}${letters.length ? `; it has ${list(letters.map(letter => `pitch ${letter}`))}` : ""}. ${NOTHING} Which pitch do you mean?` };
  }
  const titled = pitch && typeof pitch.title === "string" && pitch.title.trim() ? `, pitch ${target.letter} (“${pitch.title.trim()}”)` : target.letter ? `, pitch ${target.letter}` : "";
  const how = input.questionWords
    ? `The conversation corrects a planning version only as a reply to the question that shows it. ${input.questionWords}`
    : "The conversation corrects a planning version only as a reply to the question that shows it, and no planning question is waiting now.";
  const card = ` ${name}'s card under Director planning can run a new take (“Run again (a new take)”), or open the exact version to edit it.`;
  return { outcome: "reply", about: "stage", reply: "explain", record: { kind: "planning", stage, key: key!, artifactId: chosen.id, version: chosen.version, status: chosen.status, letter: target.letter },
    candidates: [], text: `That correction is about ${say(chosen)}${titled}. ${NOTHING} ${how}${card} ${directorPlanningCorrectionConsequence(input.artifacts, input.stages, stage, kind, key!)}` };
}

const facetWords = (facet: DirectorCorrectionFacet | null) => facet === "still" ? "'s still" : facet === "clip" ? "'s clip" : "";
const targetWords = (row: DirectorCorrectionTarget) => row.kind === "shot" ? row.index === null ? `the selected Shot${facetWords(row.facet)}` : `${shotWords(row.index)}${facetWords(row.facet)}`
  : row.kind === "stage" ? `${planningStageName(row.stage)}${row.letter ? ` (pitch ${row.letter})` : ""}` : row.kind === "story" ? "the story" : "the cut";

/** The resolution of a correction against the records. Pure. */
export function directorCorrectionResolve(input: DirectorCorrectionResolveInput): DirectorCorrectionResolution {
  /* The object read whole when the head reader stops at once ("Correct THAT recommendation": "that" opens a clause there). */
  const words = directorRequestHead(input.text.trim()).request, object = input.ask.head || words.slice(LEAD.exec(words)![0].length).replace(VERB, "");
  if (directorGuidanceObject(object)) return { outcome: "guidance" };
  const ownStage = input.question?.binding.stage ?? null;
  const targets = directorCorrectionTarget(input.ask, ownStage, { text: input.text, shots: input.project?.shots ?? [] });
  if (!targets.length) return { outcome: "none" };
  if (targets.length > 1) {
    const candidates = targets.map(targetWords);
    return { outcome: "reply", about: "several", reply: "ask", record: null, candidates,
      text: `Your words name ${candidates.length} records: ${list(candidates)}. A correction changes one record at a time. ${NOTHING} Which one do you mean?` };
  }
  const target = targets[0];
  if (target.kind === "story" || target.kind === "cut") return { outcome: "none" };
  if (target.kind === "shot") return shotResolution(input, target);
  if (target.stage === ownStage) return { outcome: "question", letter: target.letter };
  return stageResolution(input, target);
}

/* ── the target of any change request, resolved before the model (round 2, diagnosis item (e), class 2) ─────────────── */

/** The words say a record is wrong ("isn't right", "doesn't work", "is off", "broken"). */
const DEFECT_SAID = /\b(?:isn['’]t|is\s+not|not)\s+(?:right|working|good|quite\s+right)\b|\bwrong\b|\bis\s+off\b|\bdoesn['’]t\s+(?:work|look\s+right|feel\s+right)\b|\bbroken\b/i;
const versionList = (rows: readonly { readonly version: number; readonly status: string }[]) => {
  const items = [...rows].sort((a, b) => a.version - b.version).map(row => `version ${row.version} (${row.status})`);
  return items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
};
/**
 * ONE BOUND QUESTION FOR A CHANGE WHOSE TARGET THE RECORDS DO NOT RESOLVE, whatever words ask for it ("Make the Winter Cabin
 * Return shot closer", "Drifting Leaves just isn't right. Sort it out", "In version 6 of the shot list, Shot 20 should pull
 * back", "Put the harbour scene first in version 1 of the Film Notes"). Protocol 6 left these to the model, which picked a
 * Shot silently, forged a correction of a version that does not exist, or argued about the content. Read from the records
 * the turn already has, in this order:
 *   1. a version stated of a planning stage ("version 6 of the shot list"): one the stage does not have is said so, with the
 *      versions it has and their standing; one that is not the waiting question's, while that stage's question waits, is
 *      named beside the version waiting, with both standings;
 *   2. the Shots named (`directorCorrectionShotTargets`: numbers, ordinals, whole labels): a label several Shots share, an
 *      unknown number, several records, or a Shot with no part said, ask through `directorCorrectionResolve` (the same
 *      replies a "Fix …" correction gets).
 * A target the records resolve returns null: the turn keeps its path. Nothing here starts, queues or saves anything. Pure.
 */
export function directorChangeTargetClarification(input: Omit<DirectorCorrectionResolveInput, "ask">): string | null {
  const question = input.question, ownStage = question?.binding.stage ?? null;
  /* The turn's scope (`request-head.ts`): a version stated inside it belongs to the record it names ("In shot list version 4 …"). */
  const read = directorRequestHead(input.text), scopeStage = read.target?.kind === "stage" ? read.target.stage : null;
  const inScope = (ref: { readonly at: number; readonly end: number }) => read.scopes.some(scope => ref.at >= scope.start && ref.end <= scope.end);
  let versionNamed = false;
  for (const ref of directorStatedVersions(input.text)) {
    if (ref.select.by !== "number" || ref.excluded) continue;
    const number = ref.select.version;
    const stage = ref.noun ? stageOfNoun(ref.noun, true) ?? stageOfNoun(ref.noun, ref.film) : scopeStage && inScope(ref) ? scopeStage : ownStage;
    if (!stage) continue;
    const kind = input.stages.find(row => row.stage === stage)?.kind, name = planningStageName(stage);
    const rows = kind ? input.artifacts.filter(row => row.kind === kind) : [];
    if (!rows.length) return `Your words name “${ref.words}”, but ${name} has no version in this film yet. ${NOTHING}`;
    const keys = new Set(rows.map(row => row.key));
    if (keys.size > 1) continue;
    const named = rows.find(row => row.version === number);
    if (!named) return `Your words name “${ref.words}” (version ${number}), which ${name} does not have: it has ${versionList(rows)}. ${NOTHING} Which version do you mean?`;
    versionNamed = true;
    if (question && stage === ownStage && question.binding.artifactId !== named.id) {
      const bound = rows.find(row => row.id === question.binding.artifactId);
      if (bound) return `Your words name ${name} version ${named.version} (${named.status}), but the question waiting is ${name} version ${bound.version} (${bound.status}). A correction revises the version its question shows, and reads only that version. ${NOTHING} Which version do you mean?${input.questionWords ? ` ${input.questionWords}` : ""}`;
    }
  }
  /* A version the records hold names the record the change is about ("In shot list version 4, Shot 6 … I want it wide":
     the plan's Shot): its own owner reads the rest. */
  if (versionNamed) return null;
  const resolution = directorCorrectionResolve({ ...input, ask: { form: "change", head: "", content: true, scope: read.target } });
  if (resolution.outcome !== "reply" || resolution.reply !== "ask") return null;
  /* Shots are planning records here: with none built yet, nothing is said about them (the Editor's cut may still play clips). */
  if (resolution.about === "shot" && !input.project?.shots?.length) return null;
  /* One Shot resolved with no part said asks which part only when the words say it is wrong ("Drifting Leaves just isn't
     right"): "Draft the motion for Shot 4" or "Render Shot 3" belong to their own owners, which read the part themselves. */
  if (resolution.about === "shot" && resolution.record && !DEFECT_SAID.test(input.text)) return null;
  return resolution.text;
}
