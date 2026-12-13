/**
 * WHAT AN EDIT REQUEST ASKS FOR, AND WHETHER A PROPOSAL DOES IT (unit E3, 2026-11-26; the owner: "finish C2E's request
 * completeness"; the lead after review: "precision-first and grammatical, not keyword-based").
 *
 * C2E's held-out set (now development material) found the Editor's 35B proposing edits the whole-sequence validation
 * accepts but that do not do what the artist asked, offered as if they did: "Shorten each winter shot to ten seconds and
 * close up the gaps" closed nothing; "Lower the clip sound to 60% across all the winter shots" lowered the whole A1 track;
 * "Take the three-frame hold off the end of shot 16's picture" opened a 3-frame gap shown as seamless (`TRACE.md` in the
 * E3 builder's evidence). The first reader of this unit read keywords anywhere in the message and refused correct edits
 * ("but don't ripple", "the same as shot 4", "the camera move", "shot 2 to 8 and a half seconds"); this one reads clauses.
 *
 * THE READING, precision first. The message is cut into clauses (sentences, commas, and "and/but/then" before a verb).
 * An effect is REQUESTED only by a positive imperative clause whose head verb is one of the Editor's own operation words
 * (`EDIT_OPERATION_WORDS`, the words that route a request to the Editor at all) or a plain phrasal form of one ("take the
 * hold off", "turn it down", "bring the running time down"), read with its own object: "shorten the dissolve" changes the
 * transition, "lower the opacity" the picture, "mute the overlay track" a track. Each effect is bound to the target in its
 * own clause: Shot numbers there (a duration such as "to 8 and a half seconds" is not a Shot; "shots 3 to 5 except shot 4"
 * leaves 4 out), "it"/"them" from the last Shot named in this or the previous sentence, the Editor selection ("this clip"),
 * the first or last Shots, the Shot after or before a numbered one, a Shot's own label, a group of Shots whose labels
 * share the words ("each winter shot"), every Shot, or a track. A crossfade or dissolve of two Shots is one join. A Shot
 * named as a reference ("the same as shot 4", "to match shot 11", "after shot 5") is not a target. Picture AND sound are paired only when named together ("and its sound", "picture and sound").
 * A clause that is negated or excludes something ("don't ripple", "without moving anything else", "leave the fades as
 * they are", "hold everything else where it is") is an EXCLUSION, never a request; context ("before the fade at the end",
 * "this is the ending") is neither. Anything the reader cannot read with certainty claims nothing: the proposal is offered
 * as C2E offered it, with its before/after consequences.
 *
 * WHOLE SCOPE, PLACE, UNRESOLVED (E4b, 2026-11-27). Only an explicit whole scope ("every shot", "the whole film") covers
 * every clip. "The ending" / "the first second of the film" is a place in the cut: the clips that end or start it. A sound
 * track's own name ("the narration") is that track. A target the words leave UNRESOLVED ("the dusk shots" with no Shot so
 * labelled; an object naming nothing the sequence has) covers NOTHING: a change to whichever clip the draft chose never
 * satisfies it, and what the draft does for it is said first ("Not resolved: …"), before the proposal. Sound the words keep
 * ("leave the Music track alone", "don't touch the sound", "keep shot 3's sound as it is") is resolved to the sequence's own
 * sound tracks and clips (`EditSoundProtection`) and compared on the shared apply result and the shared preview sampler; a
 * proposal that changes it is refused, saying what would have changed.
 *
 * THE CHECK, from the shared plan of the sequence before and after (`planEditSequence`): each requested effect on each
 * of its targets; gaps on the spine and clip-sound track (`editSpineTrackId`, `editClipSoundTrackId`); the cut's length;
 * no whole-track change for a clause about particular Shots; no excluded property changed (property-scoped: "keep shot 30
 * the same length" is broken only by a length change on Shot 30); a label several Shots share is met among them; and a
 * proposal that changes nothing is never an edit. Each miss is said with the artist's own clause, verbatim, and the turn is
 * refused (no repair). EVERY change of the diff the request does not cover is `consequences` ("It also changes: …"),
 * beside the gaps a proposal opens, the clips a ripple carries and a linked partner left out of step that the request did
 * not set apart: shown with the review and bound into its hash, so nothing a proposal changes goes unstated.
 *
 * Words the artist can read: Shot numbers, track labels and seconds, never an instance id. Pure: no store, no model.
 */
import { editActiveTrackIds, planEditSequence, sampleEditSequence, type EditInstance, type EditPlanEntry, type EditSequence, type EditSequenceCommand, type EditSequencePlan, type EditTrack } from "@/lib/projects/edit-sequence";
import { editClipSoundTrackId, editSpineTrackId } from "@/lib/projects/edit-sequence-updates";

import { DIRECTOR_CHANGE_WORDS, DIRECTOR_EDIT_SYNONYMS, EDIT_OPERATION_WORDS, type EditRequestEffect } from "./change-vocabulary";
import { directorRequestHead } from "./request-head";

/* The Editor's operation vocabulary lives with the one change vocabulary (`change-vocabulary.ts`, round 5 I6); re-exported
   so every reader that imported it from here reads the same table. */
export { EDIT_OPERATION_WORDS, type EditRequestEffect };
/** The Editor's topic words: they route a request with no operation word; none of them is a request by itself. */
export const EDIT_TOPIC_WORDS: Readonly<Record<string, null>> = Object.freeze({
  "edit(?:ing|or)?": null, sequence: null, timeline: null, track: null, overlay: null, layer: null, transition: null, volume: null, gain: null,
  opacity: null, ambient: null, ambience: null, soundtrack: null, narration: null, audio: null, solo: null, playhead: null, "second half": null, "first half": null,
});
export const EDIT_OPERATION_PATTERN = new RegExp(`\\b(?:${Object.keys(EDIT_OPERATION_WORDS).join("|")})\\b`, "i");
export const EDIT_TOPIC_PATTERN = new RegExp(`\\b(?:${Object.keys(EDIT_TOPIC_WORDS).join("|")})\\b`, "i");

/* ---------------------------------------------------------------------------------------------- the clause reader */
/** The plain phrasal forms of the vocabulary a clause can open with, beside the vocabulary's own words. */
const PHRASAL = ["take", "cut", "knock", "shave", "turn", "bring", "make", "close", "keep", "leave", "extend", "swap", "add", "set", "silence"];
/* Every change verb of the shared vocabulary heads a clause too (I6): one the Editor has no effect for claims nothing, as
   before, and one that names an Editor operation in other words is read as it (`DIRECTOR_EDIT_SYNONYMS`). */
const HEADS = [...new Set([...Object.keys(EDIT_OPERATION_WORDS), ...PHRASAL, ...DIRECTOR_CHANGE_WORDS])];
const LEAD = /^(?:(?:please|now|then|also|just|and|but|so|plus|ok(?:ay)?|kindly|go ahead and|can you|could you|would you|will you|i'?d like you to|i want you to|let'?s|let us)\s+)+/;
const NEGATION = /^(?:don'?t|do not|never|no need to)\s+/;
const CLAUSE_BREAK = new RegExp(`\\s+(?=(?:and|but|then|plus)\\s+(?:then\\s+|also\\s+|please\\s+|just\\s+)?(?:don'?t\\b|do not\\b|never\\b|without\\b|(?:${HEADS.join("|")})\\b))|\\s+(?=without\\s)`, "i");
const TRANSITION = /\b(?:fade(?:s|-in|-out)?|fade (?:in|out)|dissolves?|crossfades?|transitions?|joins?|overlaps?)\b/;
const GAPS_CLOSED = /\bclos(?:e|ing)\b(?:\s+[a-z']+){0,3}?\s+(?:gaps?|space)\b|\bclos(?:e|ing)\s+(?:it|them|that|those|this|things|everything)\s+up\b|\bwith\s+(?:no|nothing)\s+(?:gaps?|space|between)\b|\bnothing between them\b|\bback to back\b|\bwithout\s+(?:leaving\s+)?(?:a\s+|any\s+)?(?:gaps?|space)\b|\bno gaps?\b|\bgapless\b|\bseamless(?:ly)?\b/;
const BOTH_MEDIA = /\bpictures?\s*(?:and|&|\/|\+|plus|with)\s*(?:(?:its|their|the)\s+)?(?:own\s+)?(?:clip\s+)?(?:sound|audio)\b|\b(?:sound|audio)\s*(?:and|&|\/|\+|plus|with)\s*(?:(?:its|their|the)\s+)?pictures?\b|\bvideo\s*(?:and|&|\/|\+)\s*audio\b|\b(?:and|with|plus)\s+(?:its|their)\s+(?:own\s+)?(?:clip\s+)?(?:sound|audio)\b/;
const KEEP_AS_IS = /\b(?:as (?:it|they) (?:is|are|was|were)|alone|untouched|unchanged|where (?:it|they) (?:is|are)|in place|in (?:its|their) place|the same)\b/;
const OTHERS = /\b(?:anything|everything|all|the rest|other (?:shots|clips)|the other)\b/;
const NOT_A_LABEL = new Set(["last", "first", "very", "next", "previous", "final", "opening", "closing", "other", "same", "whole", "current", "selected", "this", "that", "one", "two", "three", "four", "five", "new", "each", "every", "all", "of"]);

type Target =
  /** `referent`: the words were a bare referent ("it", "that clip") the cut cannot settle alone (more than one clip, none selected). */
  | { readonly kind: "none"; readonly referent?: string }
  | { readonly kind: "shots"; readonly shots: readonly number[]; readonly scoped: boolean; readonly words: string }
  | { readonly kind: "join"; readonly shots: readonly number[] }
  | { readonly kind: "group"; readonly words: string }
  /** Shots matched by a label that more than one Shot shares: the effect must land among `allowed`; `required` are certain. */
  | { readonly kind: "among"; readonly allowed: readonly number[]; readonly required: readonly number[]; readonly words: string }
  | { readonly kind: "all" }
  | { readonly kind: "tracks"; readonly trackIds: readonly string[] }
  /** The start or the end of the cut ("the ending", "the first second of the film"): the clips that start it or end it. */
  | { readonly kind: "position"; readonly at: "start" | "end"; readonly words: string };
/** One positive imperative clause: what it asks, of what, in the artist's own words. */
export interface EditRequestClause {
  readonly text: string;
  readonly effects: readonly EditRequestEffect[];
  readonly target: Target;
  readonly media: "picture" | "sound" | "both" | null;
  readonly cut: "shorter" | "longer" | null;
  /** The one amount of time the clause states ("half a second", "two seconds", "to 3 and a half seconds", "four frames"); null when none or not certain. */
  readonly amount: EditRequestAmount | null;
  /**
   * A part of the cut the clause limits a level to ("during the second half", "from 4 to 9 seconds"); null when none.
   * A level is a whole clip's or track's, so a change reaching outside it is said (E4c: "the score during the second half").
   */
  readonly span: { readonly half: "first" | "second" } | { readonly from: number; readonly to: number } | null;
}
/**
 * AN AMOUNT THE ARTIST STATED (editor2, 2026-11-27): "Trim half a second off the end" asks for 0.5 s, not whatever the
 * draft trimmed. `to` is a resulting length ("trim shot 2 to 3 and a half seconds", "lengthen the fade-out to two
 * seconds"); otherwise a trim's amount is how much comes off or on, and a fade's is its length. Read only when the clause
 * states exactly one amount with its unit and no approximation ("about two seconds") or bare second number ("over two").
 */
export interface EditRequestAmount {
  readonly value: number;
  readonly unit: "seconds" | "frames";
  readonly to: boolean;
  /** The artist's words for it. */
  readonly words: string;
}
/** A property of a clip an exclusion protects ("keep shot 30 the same length" protects its length, nothing else). */
export type EditRequestProperty = "fade" | "level" | "shorter" | "longer" | "move" | "opacity" | "hold";
/** One negated or excluding clause: what must not happen, and to what. */
export interface EditRequestExclusion {
  readonly text: string;
  /** The properties it protects; "any" when it names none ("don't touch shot 6"). */
  readonly kinds: readonly EditRequestProperty[] | "any";
  /** null: anything other than the Shots the request's clauses target ("anything else", "the rest"); else these Shots. */
  readonly shots: readonly number[] | null;
}
/**
 * SOUND THE ARTIST'S WORDS KEEP (E4b, 2026-11-27), resolved to the sequence's own audio model: its sound tracks, the sound
 * clips on them and their properties. "Leave the Music track alone" keeps every clip on A2 and A2's settings; "don't touch
 * the sound" keeps every sound track and clip, every property (level, fades, length, position, what plays); "keep shot 3's
 * sound as it is" keeps Shot 3's own sound clips, every property, and nothing else. A property word narrows it ("don't
 * lower the sound" keeps only the level). Words that name the sound itself are never read as its level alone.
 */
export interface EditSoundProtection {
  /** The artist's words, verbatim. */
  readonly text: string;
  readonly scope: "all-sound" | "tracks" | "shot-sound" | "clips";
  /** The sound tracks whose settings (gain, mute, solo, ducking) reach the kept sound: every one, the named ones, or those carrying the Shots' sound. */
  readonly trackIds: readonly string[];
  /** The Shots whose own sound is kept (shot-sound); empty otherwise. */
  readonly shots: readonly number[];
  /** The sources whose sound is kept (shot-sound: the Shots' takes); null: everything on `trackIds`. */
  readonly sourceIds: readonly string[] | null;
  /** The sound clips kept, in the sequence the words were read against. */
  readonly instanceIds: readonly string[];
  /** "all": every property, compared on what plays; else only these properties of the kept clips and tracks. */
  readonly properties: "all" | readonly EditRequestProperty[];
  /** The clip name the words gave that no clip of the sequence has; such a protection keeps nothing and is said as not resolved. */
  readonly unresolved?: string;
  /** "any": the words named the clip itself ("don't touch the horn"), so its picture is kept as well as its sound. */
  readonly media?: "any";
}
export interface EditRequestReading {
  readonly clauses: readonly EditRequestClause[];
  readonly exclusions: readonly EditRequestExclusion[];
  /** Sound the words keep, as the sequence's own tracks and clips (`EditSoundProtection`). */
  readonly protections: readonly EditSoundProtection[];
  /**
   * Sound the words name to keep that this sequence has no clip or track for ("don't touch the horn's sound" with no clip
   * so labelled): said as not resolved, never widened to all the sound (review MEDIUM-8, 2026-11-27).
   */
  readonly unresolvedKeeps: readonly { readonly text: string; readonly words: string }[];
  /** Words that fit more than one of the cut's sound tracks ("the rain" with Rain Bed and Rain Drops): asked about, never chosen (I8). */
  readonly ambiguousTracks: readonly { readonly words: string; readonly labels: readonly string[] }[];
  /**
   * r15: a bare referent ("that clip", "the clip", "it") with no clip selected, no earlier Shot to point back to, nothing
   * else named, and more than one clip in the cut: asked about once, naming the clips, never chosen.
   */
  readonly ambiguousReferents: readonly { readonly words: string; readonly clips: readonly string[] }[];
}

/** The sequence facts a reading resolves targets against: Shot numbers in spine order and their labels, tracks, selection. */
interface Context {
  readonly spine: readonly number[];
  readonly labels: ReadonlyMap<number, string>;
  readonly tracks: readonly EditTrack[];
  readonly selectedShot: number | null;
  readonly sequence: EditSequence;
  /**
   * r15: the clips a bare referent ("that clip", "the clip", "it") can mean: every Shot on the spine, or null when the
   * request names any Shot, Shot label or track (conflicting evidence), or was not read as a whole. Exactly one is the
   * referent; several are asked about.
   */
  readonly referents: readonly number[] | null;
  /** Each spine Shot as the artist reads it ("Shot 2 (“Market Stalls”)"). */
  readonly titles: ReadonlyMap<number, string>;
}
function readContext(sequence: EditSequence, selection: { readonly selectedInstanceId: string | null } | null, text?: string): Context {
  const plan = planEditSequence(sequence), spineId = editSpineTrackId(sequence), labels = new Map<number, string>(), titles = new Map<number, string>(), spine: number[] = [];
  for (const entry of plan.tracks.find(row => row.track.id === spineId)?.entries ?? []) {
    const number = shotNumber(entry.source.label);
    if (number === null) continue;
    if (!spine.includes(number)) spine.push(number);
    if (!labels.has(number)) labels.set(number, entry.source.label.replace(/^Shot \d+\s*·\s*/, "").toLowerCase());
    if (!titles.has(number)) { const title = entry.source.label.replace(/^Shot \d+\s*·?\s*/, "").trim(); titles.set(number, title ? `Shot ${number} (“${title}”)` : `Shot ${number}`); }
  }
  const selected = selection?.selectedInstanceId ? sequence.instances.find(row => row.id === selection.selectedInstanceId) : null;
  const selectedShot = selected ? shotNumber(sequence.sources.find(row => row.id === selected.sourceId)?.label ?? "") : null;
  /* Conflicting evidence: the request names a Shot, a Shot's label or a track anywhere, so a bare referent is not settled
     by the cut having one clip (the words may mean the one named). */
  const lower = text === undefined ? null : ` ${text.toLowerCase().replace(/[’]/g, "'")} `;
  const conflicting = lower === null || /\bshots?\s*#?\s*\d+\b|#\s*\d+\b|\btracks?\b/.test(lower) || directorEditTrackMentions(lower, sequence.tracks).length > 0
    || sequence.tracks.some(track => new RegExp(`\\b${track.id}\\b`).test(lower))
    || [...labels.values()].some(label => label.length >= 3 && lower.includes(` ${label}`));
  return { spine, labels, tracks: sequence.tracks, selectedShot, sequence, referents: conflicting ? null : spine, titles };
}
/** A track's own name, without its "A2 · " prefix ("music", "narration", "clip sound"); null when too short to be a word. */
const trackName = (track: EditTrack) => { const name = track.label.replace(/^[AV]\d+\s*·\s*/, "").toLowerCase().replace(/[^a-z ]/g, "").trim(); return name.length >= 3 ? name : null; };
/*
 * A SOUND TRACK NAMED BY PART OF ITS NAME (round 5, I8; E4E-11, E4E-08). "the waves" for "A4 · Wave Bed", "the whole wave bed",
 * "the rain" for "A3 · Rain Bed": a phrase after a determiner is a track when every word of it (singular, "track" aside) is a
 * word of that track's own name, and at least one of them is a distinctive word (not "sound", "clip", "bed", …). Tried from
 * the longest phrase down, against the cut's ACTUAL sound tracks. Two tracks sharing the words ("the rain" with Rain Bed and
 * Rain Drops) is AMBIGUOUS: never resolved to either, and asked about once (`ambiguousTracks`).
 */
const singularWord = (word: string) => word.replace(/['’]s$/, "").replace(/ies$/, "y").replace(/(?<=[^s])s$/, "");
const nameWords = (track: EditTrack) => (trackName(track) ?? "").split(/\s+/).filter(Boolean).map(singularWord);
const MENTION = /\b((?:the|my|our|this|that|these|those|both(?:\s+of\s+the)?|all(?:\s+of)?(?:\s+the)?|each|every)\s+(?:(?:whole|entire|full)\s+)?)(?=([a-z][a-z'’-]*(?:\s+[a-z][a-z'’-]*){0,2}))/g;
export interface EditTrackMention {
  /** The artist's words for it ("the waves"). */
  readonly words: string;
  /** The sound tracks the words fit: one is resolved, more than one is ambiguous. */
  readonly trackIds: readonly string[];
}
/** The sound tracks the words resolve to one each (an ambiguous mention resolves none). */
const resolvedTracks = (text: string, tracks: readonly EditTrack[]) => directorEditTrackMentions(text, tracks).flatMap(row => row.trackIds.length === 1 ? row.trackIds : []);
/** Every sound track the words name by its distinctive words, in order. Pure. */
export function directorEditTrackMentions(text: string, tracks: readonly EditTrack[]): EditTrackMention[] {
  const audio = tracks.filter(track => track.kind === "audio" && trackName(track)), out: EditTrackMention[] = [], lower = text.toLowerCase().replace(/[’]/g, "'");
  for (const match of lower.matchAll(MENTION)) {
    const words = match[2].split(/\s+/);
    for (let size = words.length; size >= 1; size--) {
      const phrase = words.slice(0, size).map(singularWord).filter(word => word !== "track");
      if (!phrase.length || phrase.every(word => TRACK_GENERIC.has(word) || TRACK_GENERIC.has(`${word}s`))) continue;
      const fits = audio.filter(track => phrase.every(word => nameWords(track).includes(word)));
      if (!fits.length) continue;
      const exact = fits.filter(track => nameWords(track).join(" ") === phrase.join(" "));
      out.push({ words: `${match[1]}${words.slice(0, size).join(" ")}`.replace(/\s+/g, " "), trackIds: (exact.length === 1 ? exact : fits).map(track => track.id) });
      break;
    }
  }
  return out;
}
/* "The ending", "the end of the film", "the first second of the cut": a place in the cut, not an amount ("off the end"). */
const FILM_WORD = "(?:film|cut|sequence|edit|movie|video|timeline|piece)";
const AT_END = new RegExp(`\\bthe\\s+(?:very\\s+)?ending\\b|(?<!\\b(?:off|from|of)\\s)\\bthe\\s+(?:very\\s+)?(?:end|close|finish)\\b(?:\\s+of\\s+(?:the|this|my|our)\\s+${FILM_WORD}\\b|(?!\\s+of\\b))|\\bthe\\s+(?:last|final|closing)\\s+(?:[a-z0-9-]+\\s+)?(?:seconds?|moments?|frames?)\\s+of\\s+(?:the|this|my|our)\\s+${FILM_WORD}\\b`);
const AT_START = new RegExp(`(?<!\\b(?:off|from|of)\\s)\\bthe\\s+(?:very\\s+)?(?:start|beginning|opening)\\b(?:\\s+of\\s+(?:the|this|my|our)\\s+${FILM_WORD}\\b|(?!\\s+(?:of|shots?|clips?)\\b))|\\bthe\\s+(?:first|opening)\\s+(?:[a-z0-9-]+\\s+)?(?:seconds?|moments?|frames?)\\s+of\\s+(?:the|this|my|our)\\s+${FILM_WORD}\\b`);
const shotNumber = (label: string) => { const match = /^Shot (\d+)\b/.exec(label); return match ? Number(match[1]) : null; };
const wordsIn = (label: string, words: readonly string[]) => words.every(word => new RegExp(`\\b${word.replace(/[^a-z0-9]/g, "")}\\b`).test(label));

/** The verb a gerund is of ("trimming" -> "trim"), among the clause heads. */
const gerundVerb = (gerund: string) => HEADS.find(verb => [`${verb}ing`, `${verb.replace(/e$/, "")}ing`, `${verb}${verb.at(-1)}ing`].includes(gerund)) ?? null;

/** The effects a positive clause's head verb asks, read with its object; empty when not certain. */
function effectsOf(verb: string, object: string): { effects: EditRequestEffect[]; cut: "shorter" | "longer" | null } {
  const has = (pattern: RegExp) => pattern.test(object), none = { effects: [] as EditRequestEffect[], cut: null };
  const timed = (shorter: boolean): EditRequestEffect[] => has(TRANSITION) ? ["fade"] : has(/\bhold\b/) ? ["hold"] : [shorter ? "shorter" : "longer"];
  const cutLength = /^(?:the|this|my|our)\s+(?:whole\s+)?(?:cut|film|sequence|edit|movie|timeline|running time|runtime|length|duration)\b/;
  switch (verb) {
    case "fade": case "dissolve": case "crossfade": return { effects: ["fade"], cut: null };
    case "trim": case "shorten": case "shave": return { effects: timed(true), cut: null };
    case "cut": case "take": case "knock": return has(/\b(?:off|out)\b/) ? { effects: timed(true), cut: null } : none;
    case "lengthen": case "extend": return { effects: timed(false), cut: null };
    case "hold": return has(/\bframe\b|\bfor\s+(?:\d|a|an|one|two|three|four|five|half|another|more)\b/) ? { effects: ["hold"], cut: null } : none;
    case "mute": case "unmute": case "silence": return { effects: ["level"], cut: null };
    case "lower": case "raise": case "quieter": case "louder": return has(/\bopacity\b/) ? { effects: ["opacity"], cut: null } : has(TRANSITION) ? none : { effects: ["level"], cut: null };
    case "turn": return has(/\b(?:down|up|off)\b/) ? has(/\bopacity\b/) ? { effects: ["opacity"], cut: null } : { effects: ["level"], cut: null } : none;
    case "bring": return cutLength.test(object) && has(/\b(?:down|up|shorter|longer)\b/) ? { effects: [], cut: has(/\b(?:down|shorter)\b/) ? "shorter" : "longer" }
      : has(/\b(?:down|up)\b/) && has(/\b(?:sound|audio|volume|level|this|track)\b/) ? { effects: ["level"], cut: null } : none;
    case "make":
      if (cutLength.test(object) && has(/\b(?:shorter|longer)\b/)) return { effects: [], cut: has(/\bshorter\b/) ? "shorter" : "longer" };
      return has(TRANSITION) ? { effects: ["fade"], cut: null } : has(/\b(?:quieter|softer|louder)\b/) ? { effects: ["level"], cut: null }
        : has(/\bshorter\b/) ? { effects: ["shorter"], cut: null } : has(/\blonger\b/) ? { effects: ["longer"], cut: null } : none;
    case "move": case "reposition": return { effects: ["move"], cut: null };
    case "swap": return { effects: ["move"], cut: null };
    case "put": case "place": return has(TRANSITION) ? { effects: ["fade"], cut: null }
      : has(/\b(?:after|before|at the (?:end|start|beginning)|to the (?:end|start|beginning)|first|last|between)\b/) ? { effects: ["move"], cut: null } : none;
    case "split": case "splice": return { effects: ["split"], cut: null };
    case "insert": return { effects: ["insert"], cut: null };
    case "add": return has(TRANSITION) ? { effects: ["fade"], cut: null } : has(/\bhold\b/) ? { effects: ["hold"], cut: null } : none;
    case "set": return has(TRANSITION) ? { effects: ["fade"], cut: null } : has(/\bopacity\b/) ? { effects: ["opacity"], cut: null } : has(/\b(?:gain|volume|level)\b/) ? { effects: ["level"], cut: null } : none;
    case "delete": case "remove": return has(/\b(?:gaps?|space)\b/) ? { effects: ["close-gaps"], cut: null } : has(TRANSITION) ? { effects: ["fade"], cut: null }
      : has(/\bhold\b/) ? { effects: ["hold"], cut: null } : { effects: ["delete"], cut: null };
    case "close": return has(/\b(?:gaps?|space|up)\b/) ? { effects: ["close-gaps"], cut: null } : none;
    case "ripple": return { effects: ["close-gaps"], cut: null };
    case "keep": return has(/\bback to back\b|\btogether\b|\btight\b|\bno gaps?\b|\bnothing between\b/) ? { effects: ["close-gaps"], cut: null } : none;
    default: return none;
  }
}

/** The last singular and plural Shot references before a clause, in this sentence or the one before ("Shot 12 is too loud. Turn it down"). */
interface Refs { readonly it: readonly number[] | null; readonly them: readonly number[] | null }
/** A Shot named as a reference or a place ("the same as shot 4", "after shot 5", "over Shot 1") is not what is edited. */
const withoutReferences = (text: string) => text
  .replace(/\b(?:the same as|same as|to match|matching|just like|like|similar to|as in|than)\s+(?:shot\s*#?\s*\d+|the\s+[a-z' -]+?\s+shot)\b/g, " ")
  .replace(/\b(?:after|before|behind|following|preceding|between|until|till|past|next to|beside|in front of|ahead of|into|onto|over|under|above|below)\s+(?:the\s+)?shots?\s*#?\s*\d+(?:\s*(?:and|&|,)\s*(?:shot\s*)?#?\s*\d+)*/g, " ");
const shotRefs = (text: string): readonly number[] => [...withoutReferences(` ${text} `).matchAll(/\bshots?\s*#?\s*(\d+)\b/g)].map(match => Number(match[1]));

/** The target in a clause's own object; `refs` answers "it" and "them". */
function targetOf(object: string, verb: string, effects: readonly EditRequestEffect[], context: Context, refs: Refs): Target {
  let text = ` ${object} `;
  const shotsTarget = (shots: readonly number[], words: string, scoped = true): Target => ({ kind: "shots", shots: [...new Set(shots)].filter(shot => context.spine.includes(shot)), scoped, words });
  /* A dissolve or crossfade between two Shots is ONE join, its change on the incoming Shot: "from 27 into 28", "between
     shots 3 and 4", "crossfade shots 18 and 19". */
  const transition = effects.includes("fade") && (verb === "crossfade" || verb === "dissolve" || /\b(?:dissolves?|crossfades?|transitions?|joins?)\b/.test(text));
  const join = /\b(?:from\s+)?shot\s*#?\s*(\d+)\s+(?:in)?to\s+shot\s*#?\s*(\d+)/.exec(text) ?? (transition ? /\b(?:between\s+)?shots?\s*#?\s*(\d+)\s*(?:and|&|\/)\s*(?:shot\s*)?#?\s*(\d+)\b/.exec(text) : null);
  if (join && effects.includes("fade")) return { kind: "join", shots: [Number(join[1]), Number(join[2])] };
  /* "the shot after shot 5" is a target; "after shot 5" alone is where something goes. */
  const adjacent = /\bthe\s+(?:shot|clip)\s+(after|before|following|preceding)\s+shot\s*#?\s*(\d+)/.exec(text);
  if (adjacent) {
    const at = context.spine.indexOf(Number(adjacent[2])), next = /after|following/.test(adjacent[1]) ? context.spine[at + 1] : context.spine[at - 1];
    return at >= 0 && next !== undefined ? shotsTarget([next], adjacent[0].trim()) : { kind: "none" };
  }
  text = withoutReferences(text);
  /* "shots 3 to 5 except shot 4": the range without the excepted Shots. */
  const except = [...text.matchAll(/\b(?:except|but not|other than|apart from|excluding|save for)\s+((?:shots?\s*)?#?\s*\d+(?:\s*(?:,|and|&|or)\s*(?:shots?\s*)?#?\s*\d+)*)/g)];
  const excepted = new Set(except.flatMap(match => [...match[1].matchAll(/(\d+)/g)].map(number => Number(number[1]))));
  for (const match of except) text = text.replace(match[0], " ");
  const numbers: number[] = [];
  for (const match of text.matchAll(/\bshot\s*#?\s*(\d+)\b/g)) numbers.push(Number(match[1]));
  for (const match of text.matchAll(/\bshots\s*#?\s*(\d+)((?:\s*(?:,|and|&|to|through|thru|-|–)\s*#?\s*\d+(?!\s*(?:and a half|seconds?|secs?|s\b|frames?|f\b|%|percent|fps|\.\d)))*)/g)) {
    let last = Number(match[1]); numbers.push(last);
    for (const part of match[2].matchAll(/(,|and|&|to|through|thru|-|–)\s*#?\s*(\d+)/g)) {
      const value = Number(part[2]);
      if (/^(?:to|through|thru|-|–)$/.test(part[1]) && value > last && value - last <= 200) for (let n = last + 1; n <= value; n++) numbers.push(n); else numbers.push(value);
      last = value;
    }
  }
  const kept = numbers.filter(shot => !excepted.has(shot));
  if (kept.length) return shotsTarget(kept, `Shot${kept.length > 1 ? "s" : ""} ${[...new Set(kept)].join(", ")}`);
  /* With a clip selected in the Editor, "the clip" alone is that clip (E4c: "Make the clip quieter" with Shot 4's sound selected). */
  const referent = /^\s*this\b(?!\s+is)|\b(?:this|that)\s+(?:clip|shot|one|picture|sound)\b|\bthe selected (?:clip|shot|one)\b/.exec(text)
    ?? /^\s*(?:out\s+|in\s+|down\s+|up\s+)?the\s+(?:clip|shot)\b(?!\s+(?:after|before|at|of|on|in|from|to|that|which|with|beside|next)\b)/.exec(text);
  if (context.selectedShot !== null && referent) return shotsTarget([context.selectedShot], "the selected clip");
  /* r15: with nothing selected and nothing else named, a cut of ONE clip settles it: that clip. Several are asked about. */
  if (referent && context.referents?.length === 1) return shotsTarget(context.referents, "the only clip in the cut");
  const ends = /\bthe\s+(?:very\s+)?(last|first|final|opening)\s+(?:(two|three|four|five|\d+)\s+)?(?:shots?|clips?)\b/.exec(text);
  if (ends) {
    const count = ends[2] ? ({ two: 2, three: 3, four: 4, five: 5 } as Record<string, number>)[ends[2]] ?? Number(ends[2]) : 1;
    const from = /last|final/.test(ends[1]) ? context.spine.slice(-count) : context.spine.slice(0, count);
    return from.length === count ? shotsTarget(from, ends[0].trim()) : { kind: "none" };
  }
  if (/\b(?:every|each)\s+(?:shot|clip)\b|\ball(?:\s+of)?(?:\s+the)?\s+(?:shots|clips)\b|\bthe\s+(?:whole|entire)\s+(?:film|cut|sequence)\b/.test(text)) return { kind: "all" };
  /* A Shot's own label: "the Welcome shot" (exactly one), "each winter shot" / "the winter shots" (every one that shares the words). */
  const group = /\b(?:each|every|all(?:\s+of)?(?:\s+the)?|the)\s+((?:[a-z0-9'’-]+\s+){1,4}?)(shots?|clips?)\b/.exec(text);
  if (group) {
    const words = group[1].trim().split(/\s+/).filter(word => !NOT_A_LABEL.has(word));
    const plural = /s$/.test(group[2]) || /^(?:each|every|all)/.test(group[0]);
    if (words.length && words.length === group[1].trim().split(/\s+/).length) {
      const matches = context.spine.filter(shot => wordsIn(context.labels.get(shot) ?? "", words));
      /* A label that starts with the words is a certain match ("Winter Cabin Return" for "the winter shots"); one that only
         contains them ("Path to the Summer Field" for "the summer shots") may be meant or not. */
      const strong = matches.filter(shot => (context.labels.get(shot) ?? "").startsWith(words.join(" ")));
      if (plural) return !matches.length ? { kind: "group", words: group[0].trim() }
        : strong.length === matches.length ? shotsTarget(matches, group[0].trim()) : { kind: "among", allowed: matches, required: strong, words: group[0].trim() };
      if (matches.length === 1) return shotsTarget(matches, group[0].trim());
      if (matches.length > 1) return { kind: "among", allowed: matches, required: [], words: group[0].trim() };
    }
  }
  /* A track by its id or its name: "the narration track", and a sound track's own name without the word ("the narration",
     "the music"; E4b: a sound track named was read as nothing, so a change to any track satisfied it). */
  const tracks = context.tracks.filter(track => new RegExp(`\\b${track.id}\\b`).test(text)
    || new RegExp(`\\b${track.label.replace(/^[AV]\d\s*·\s*/, "").toLowerCase().replace(/[^a-z ]/g, "")}\\s+track\\b`).test(text)
    || track.kind === "audio" && !!trackName(track) && new RegExp(`\\b(?:the|both(?:\\s+of\\s+the)?|all(?:\\s+of)?(?:\\s+the)?|each|every|these|those|my|our)\\s+${trackName(track)}\\b`).test(text)
    /* …or by its distinctive words, plural or not ("the waves" for Wave Bed), when they fit no other track (I8). */
    || resolvedTracks(text, context.tracks).includes(track.id));
  if (tracks.length) return { kind: "tracks", trackIds: tracks.map(track => track.id) };
  const pronoun = /^\s*(it|its|them|their)\b/.exec(text) ?? /\b(it|them)\s+(?:in|out|up|down|off|over|by|to)\b/.exec(text);
  if (pronoun) {
    const singular = /^(?:it|its)$/.test(pronoun[1]), shots = singular ? refs.it : refs.them;
    if (shots?.length) return shotsTarget(shots, `Shot${shots.length > 1 ? "s" : ""} ${shots.join(", ")}`);
    /* r15: "it" with no Shot named before it and nothing else named: the selected clip, else the cut's only clip; with
       several and none selected it is asked about (`ambiguousReferents`), never chosen. */
    if (singular && context.referents) {
      if (context.selectedShot !== null) return shotsTarget([context.selectedShot], "the selected clip");
      if (context.referents.length === 1) return shotsTarget(context.referents, "the only clip in the cut");
      if (context.referents.length > 1) return { kind: "none", referent: pronoun[1] };
    }
    return { kind: "none" };
  }
  const end = AT_END.exec(text), start = end ? null : AT_START.exec(text);
  if (end || start) return { kind: "position", at: end ? "end" : "start", words: (end ?? start)![0].trim() };
  if (referent && context.referents && context.referents.length > 1) return { kind: "none", referent: referent[0].trim() };
  return { kind: "none" };
}

/** The properties an exclusion's words protect; null when it names none. */
function propertiesOf(rest: string): EditRequestProperty[] | null {
  if (/\b(?:length|duration|long|longer|shorter|trim(?:med)?)\b/.test(rest)) return ["shorter", "longer"];
  if (/\bfades?\b|\bdissolves?\b|\btransitions?\b/.test(rest)) return ["fade"];
  if (/\b(?:sound|audio|levels?|volume|gain)\b/.test(rest)) return ["level"];
  if (/\bopacity\b/.test(rest)) return ["opacity"];
  if (/\bholds?\b/.test(rest)) return ["hold"];
  if (/\b(?:position|place|where|timing|start|order)\b/.test(rest)) return ["move"];
  return null;
}
/**
 * What an exclusion forbids, PROPERTY-SCOPED (the lead, round 3): "keep shot 30 the same length" protects Shot 30's length
 * and nothing else; "don't trim it" its length; "leave the fades as they are" every fade; "hold everything else where it
 * is" the place of everything not asked about. Its Shots: those it names, "it" from the clause before, or everything not
 * asked about ("anything else", "the rest").
 */
function exclusionOf(rest: string, raw: string, verbIsKeep: boolean, refs: Refs): EditRequestExclusion | null {
  const named = [...rest.matchAll(/\bshot\s*#?\s*(\d+)\b/g)].map(match => Number(match[1]));
  const pronoun = /\b(?:it|its)\b/.test(rest) && !/\bafter it\b/.test(rest) ? refs.it ?? null : /\b(?:them|their)\b/.test(rest) ? refs.them ?? null : null;
  const shots: readonly number[] | null = named.length ? named : OTHERS.test(rest) ? null : pronoun?.length ? pronoun : [];
  if (verbIsKeep) {
    const kinds = propertiesOf(rest);
    if (kinds) return { text: raw, kinds, shots };
    if (/\bgaps?\b/.test(rest) || OTHERS.test(rest)) return { text: raw, kinds: ["move"], shots: null };
    return shots?.length ? { text: raw, kinds: "any", shots } : null;
  }
  const verb = /^([a-z]+)/.exec(rest)?.[1] ?? "", base = gerundVerb(verb) ?? verb;
  if (/^(?:ripple|move|shift|slide|push|close)$/.test(base)) return { text: raw, kinds: ["move"], shots: named.length && base !== "close" && base !== "ripple" ? named : null };
  if (/^(?:fade|dissolve|crossfade)$/.test(base)) return { text: raw, kinds: ["fade"], shots };
  if (/^(?:lower|mute|raise|silence|turn)$/.test(base)) return { text: raw, kinds: ["level"], shots };
  if (/^(?:trim|shorten|cut)$/.test(base)) return { text: raw, kinds: ["shorter"], shots };
  if (/^(?:lengthen|extend)$/.test(base)) return { text: raw, kinds: ["longer"], shots };
  if (/^(?:change|touch|alter)$/.test(base)) {
    const kinds = propertiesOf(rest.slice(verb.length));
    return kinds ? { text: raw, kinds, shots } : shots === null || shots.length ? { text: raw, kinds: "any", shots } : null;
  }
  return null;
}

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({ a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30 });
const NUMBER = `(?:\\d+(?:\\.\\d+)?|${Object.keys(NUMBER_WORDS).join("|")})`;
const UNIT = "(seconds?|secs?|frames?)";
/* "a second clip", "a second fade": an ordinal, not an amount. */
const NOT_AMOUNT_NOUN = "(?![\\s-]+(?:clip|shot|fade|track|take|one|time|cut|version|edit|layer|picture|sound|copy|dissolve|transition|half|pass|look|try)s?\\b)";
const APPROXIMATE = /\b(?:about|around|roughly|approximately|almost|nearly|or so|a little|a bit|some|just under|just over|up to|at least|at most|or two)\b/;
/* A second number with no unit ("over a second and its sound over two"): which amount is whose is not certain. */
const BARE_NUMBER = new RegExp(`\\b(?:over|to|by|for)\\s+(?:a\\s+|an\\s+)?(?:\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half)\\b(?!(?:\\s+and\\s+a\\s+half)?[\\s-]+(?:seconds?|secs?|frames?)\\b|\\s+(?:a|an)\\s+(?:second|frame)\\b|%|\\s*percent)`);
const numberValue = (word: string) => NUMBER_WORDS[word] ?? Number(word);
/** The part of the cut a clause names: a half, or a range of seconds. */
function spanOf(words: string): EditRequestClause["span"] {
  const half = /\b(?:during|in|over|for|across|throughout|through)\s+the\s+(first|second|last|latter|later)\s+half\b/.exec(words);
  if (half) return { half: half[1] === "first" ? "first" : "second" };
  const range = /\b(?:from|between)\s+(\d+(?:\.\d+)?)\s*(?:s|secs?|seconds?)?\s+(?:to|and|until|till|through)\s+(\d+(?:\.\d+)?)\s*(?:s|secs?|seconds?)\b/.exec(words);
  return range && Number(range[2]) > Number(range[1]) ? { from: Number(range[1]), to: Number(range[2]) } : null;
}
/** The one amount a clause states, or null (none, several, approximate, or a number without its unit). */
export function directorEditRequestAmount(words: string): EditRequestAmount | null {
  const text = ` ${words.toLowerCase().replace(/[’]/g, "'")} `;
  if (APPROXIMATE.test(text) || BARE_NUMBER.test(text)) return null;
  const found: { start: number; end: number; value: number; unit: "seconds" | "frames"; words: string }[] = [];
  const add = (match: RegExpMatchArray, value: number, unit: string) => {
    const start = match.index!, end = start + match[0].length;
    if (found.some(row => start < row.end && row.start < end)) return;
    found.push({ start, end, value, unit: /^f/.test(unit) ? "frames" : "seconds", words: match[0].trim() });
  };
  for (const match of text.matchAll(new RegExp(`\\bthe\\s+(?:very\\s+)?(?:first|last|final|opening|closing)\\s+(?:(${NUMBER})\\s+)?${UNIT}\\b`, "g")))
    add(match, match[1] ? numberValue(match[1]) : 1, match[2]);
  for (const match of text.matchAll(/\bhalf\s+(?:a|an|one)\s+(second|frame)\b/g)) add(match, 0.5, match[1]);
  for (const match of text.matchAll(new RegExp(`\\b(${NUMBER})(\\s+and\\s+a\\s+half)?[\\s-]+${UNIT}(\\s+and\\s+a\\s+half)?\\b${NOT_AMOUNT_NOUN}`, "g")))
    add(match, numberValue(match[1]) + (match[2] || match[4] ? 0.5 : 0), match[3]);
  for (const match of text.matchAll(/\b(\d+(?:\.\d+)?)(s|f)\b/g)) add(match, Number(match[1]), match[2] === "f" ? "frames" : "seconds");
  if (found.length !== 1) return null;
  const [row] = found;
  return { value: row.value, unit: row.unit, to: /\b(?:down\s+|up\s+)?to\s+$/.test(text.slice(0, row.start)), words: row.words };
}

/** A verb's base from a gerund the clause heads do not list ("touching" -> "touch", "trimming" -> "trim", "changing" -> "change"). */
const verbBase = (word: string) => !/ing$/.test(word) ? word : gerundVerb(word)
  ?? (/([b-df-hj-np-tv-z])\1ing$/.test(word) ? word.slice(0, -4) : /(?:[^aeiou][aeiou][cgsvz]|[cgsuv])ing$/.test(word) ? `${word.slice(0, -3)}e` : word.slice(0, -3));
const SOUND_WORD = /\b(?:sound|sounds|audio|soundtrack)\b/;
/** The properties of sound a protection's words name; null names none, so every property is kept. "Sound" itself is not a level. */
function soundPropertiesOf(words: string): EditRequestProperty[] | null {
  if (/\b(?:length|duration|long|longer|shorter|trim(?:med)?)\b/.test(words)) return ["shorter", "longer"];
  if (/\bfades?\b/.test(words)) return ["fade"];
  if (/\b(?:levels?|volume|gain|loudness|mix)\b/.test(words)) return ["level"];
  if (/\b(?:position|timing|start|sync|place)\b/.test(words) && !/\bin place\b/.test(words)) return ["move"];
  return null;
}
/* Words that name a kind of thing, a property or the whole, never a clip by its label. */
const GENERIC_OBJECT = /^(?:its|their|his|her|my|our|your|own|whole|all|any|every|film|cut|edit|sequence|movie|video|timeline|piece|scene|everything|anything|rest|others?|clips?|shots?|takes?|tracks?|pictures?|sounds?|audio|music|length|duration|fades?|levels?|volume|gain|timing|position|order|gaps?|space|end|ending|start|beginning|opening|transitions?|dissolves?|joins?|cuts?|holds?|speed|frames?|seconds?|way|same)$/;
/**
 * A KEPT CLIP NAMED BY ITS LABEL (MEDIUM-8, recheck #8): resolved against the sequence's own source labels (without their
 * "Shot N · " prefix) to the clips that play them; `media` "any" keeps the clip on every track, else only its sound. A name
 * no source has keeps nothing and is said as not resolved, never widened.
 */
function clipsKept(labelWords: readonly string[], raw: string, properties: "all" | readonly EditRequestProperty[], context: Context, media: "any" | null): EditSoundProtection {
  const sequence = context.sequence, trackKind = (id: string) => sequence.tracks.find(track => track.id === id)?.kind;
  const singular = (word: string) => word.replace(/'s$/, "").replace(/(?<=[^s])s$/, "");
  const sources = sequence.sources.filter(row => labelWords.every(word => new RegExp(`\\b${singular(word).replace(/[^a-z0-9-]/g, "")}`).test(row.label.toLowerCase().replace(/^shot \d+\s*·\s*/, ""))));
  const kept = sequence.instances.filter(row => (media === "any" || trackKind(row.trackId) === "audio") && sources.some(source => source.id === row.sourceId));
  if (!kept.length) return { text: raw, scope: "clips", trackIds: [], shots: [], sourceIds: [], properties, instanceIds: [], unresolved: labelWords.join(" ") };
  return { text: raw, scope: "clips", trackIds: unique(kept.map(row => row.trackId)), shots: unique(kept.flatMap(row => shotNumber(sequence.sources.find(source => source.id === row.sourceId)?.label ?? "") ?? [])),
    sourceIds: unique(kept.map(row => row.sourceId)), properties, instanceIds: kept.map(row => row.id), ...(media ? { media } : {}) };
}
/**
 * THE SOUND A NEGATED OR KEEPING CLAUSE PROTECTS (E4b), or null when it names no sound (the property-scoped exclusion
 * reads it as before). `rest` is the clause after "don't"/"without" (its verb first) or a keep/leave clause's object.
 * Resolved here against the sequence's own sound tracks and clips, so the check compares exactly these.
 */
/** "Everything you can hear", "all the audio", "all of the sound": every audible track and clip. */
const ALL_AUDIBLE = /\b(?:everything|anything|all)\s+(?:that\s+)?(?:(?:you|we|i|one|anyone)\s+(?:can\s+)?hears?|(?:is\s+)?audible|(?:the\s+|of\s+the\s+)?(?:audio|sounds?))\b|\bwhat\s+(?:you|we|i)\s+(?:can\s+)?hear\b|\bthe\s+whole\s+(?:soundtrack|mix)\b/;
const TRACK_GENERIC = new Set(["clip", "clips", "sound", "sounds", "track", "tracks", "audio", "bed", "the"]);
/** A sound track named by the front of its own name ("the rain" for "A4 · Rain Bed"). */
function namedByLeadingWord(track: EditTrack, object: string): boolean {
  const name = trackName(track);
  if (!name) return false;
  const words = name.split(/\s+/).filter(word => !TRACK_GENERIC.has(word));
  return words.length > 0 && new RegExp(`\\b(?:the|my|our)\\s+${words.join("\\s+")}\\b`).test(object);
}
/*
 * A LIST OF THINGS KEPT (round 5, I9; E4E-11 "leave the music and the waves exactly as they are"): each item is resolved on
 * its own (a track, a clip by its label, a Shot's sound, a property), so an item this sequence has nothing for is said as not
 * resolved instead of falling silently out of a list whose other item resolved. One item reads exactly as before.
 */
const KEPT_ITEM = /^(?:the|my|our|this|that|those|these|its|their|her|his)\s+\S/;
const KEEP_TAIL = /\s+(?:(?:exactly|just|completely|entirely)\s+)?(?:alone|untouched|unchanged|intact|as (?:it|they) (?:is|are|was|were)|as is|in place|where (?:it|they) (?:is|are)|the same)\b.*$/;
function protectionOf(rest: string, raw: string, keeping: boolean, refs: Refs, context: Context): { protections: EditSoundProtection[]; exclusions: EditRequestExclusion[] } | null {
  const verb = keeping ? "" : /^[a-z']+\s+/.exec(rest)?.[0] ?? "", body = rest.slice(verb.length);
  const tail = KEEP_TAIL.exec(body)?.[0] ?? "", items = body.slice(0, body.length - tail.length).split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or|&|nor)\s+/).filter(Boolean);
  if (items.length < 2 || !items.every(item => KEPT_ITEM.test(item)) || OTHERS.test(body) || ALL_AUDIBLE.test(body)) {
    const one = protectionOne(rest, raw, keeping, refs, context);
    return one ? { protections: [one], exclusions: [] } : null;
  }
  const protections: EditSoundProtection[] = [], exclusions: EditRequestExclusion[] = [];
  for (const item of items) {
    const words = `${verb}${item}${tail}`, found = protectionOne(words, raw, keeping, refs, context), excluded = found ? null : exclusionOf(words, raw, keeping, refs);
    if (found) protections.push(found);
    else if (excluded) exclusions.push(excluded);
    else protections.push({ text: raw, scope: "clips", trackIds: [], shots: [], sourceIds: [], properties: "all", instanceIds: [], unresolved: item.replace(/^(?:the|my|our|this|that|those|these|its|their|her|his)\s+/, "") });
  }
  return protections.some(row => row.unresolved === undefined) || exclusions.length ? { protections, exclusions } : null;
}
function protectionOne(rest: string, raw: string, keeping: boolean, refs: Refs, context: Context): EditSoundProtection | null {
  const head = keeping ? null : /^([a-z']+)\s*(.*)$/.exec(rest);
  const verb = head ? verbBase(head[1]) : null; let object = head ? head[2] : rest;
  /* "Everything you can hear" is all the audio, whether or not the word "sound" is said (E4D-18). */
  /* A narrowing qualifier ("everything you hear FROM THE VOICEOVER") makes the named track the thing protected, not all sound. */
  const allAudible = ALL_AUDIBLE.exec(object);
  const narrowed = !!allAudible && /^\s+(?:from|in|on|of|by)\s+(?:the\s+|my\s+|our\s+|that\s+|this\s+)?[a-z0-9]/.test(object.slice(allAudible.index + allAudible[0].length));
  if (narrowed) object = object.slice(object.indexOf(allAudible![0]) + allAudible![0].length).replace(/^\s+(?:from|in|on|of|by)\s+/, "");
  if (allAudible && !narrowed && !/\bshots?\s*#?\s*\d/.test(object)) {
    const audio = context.tracks.filter(track => track.kind === "audio"), trackIds = audio.map(track => track.id);
    return { text: raw, scope: "all-sound", trackIds, shots: [], sourceIds: null, properties: soundPropertiesOf(object) ?? "all",
      instanceIds: context.sequence.instances.filter(row => trackIds.includes(row.trackId)).map(row => row.id) };
  }
  if (OTHERS.test(object)) return null;
  const audio = context.tracks.filter(track => track.kind === "audio");
  const named = audio.filter(track => new RegExp(`\\b${track.id}\\b`).test(object) || !!trackName(track) && new RegExp(`\\b${trackName(track)}\\b`).test(object) || namedByLeadingWord(track, object)
    || resolvedTracks(object, context.tracks).includes(track.id));
  const numbered = [...object.matchAll(/\bshots?\s*#?\s*(\d+)\b/g)].map(match => Number(match[1]));
  const shots = numbered.length ? numbered : /\b(?:its|their)\s+(?:own\s+)?(?:clip\s+)?(?:sound|audio)\b/.test(object) ? [...(/\bits\b/.test(object) ? refs.it : refs.them) ?? []] : [];
  let properties: "all" | readonly EditRequestProperty[];
  if (verb === null || /^(?:touch|change|alter|affect|mess|tamper|edit|modify|adjust|disturb)$/.test(verb)) properties = soundPropertiesOf(object) ?? "all";
  else if (/^(?:fade|dissolve|crossfade)$/.test(verb)) properties = ["fade"];
  else if (/^(?:lower|raise|mute|unmute|silence|turn|duck|boost)$/.test(verb)) properties = ["level"];
  else if (/^(?:trim|shorten|cut|clip)$/.test(verb)) properties = ["shorter"];
  else if (/^(?:lengthen|extend)$/.test(verb)) properties = ["longer"];
  else if (/^(?:move|shift|slide|ripple|nudge|offset)$/.test(verb)) properties = ["move"];
  else return null;
  const sequence = context.sequence, trackKind = (id: string) => sequence.tracks.find(track => track.id === id)?.kind;
  const sourceShot = (sourceId: string) => shotNumber(sequence.sources.find(row => row.id === sourceId)?.label ?? "");
  if (named.length && !numbered.length) {
    const trackIds = named.map(track => track.id);
    return { text: raw, scope: "tracks", trackIds, shots: [], sourceIds: null, properties,
      instanceIds: sequence.instances.filter(row => trackIds.includes(row.trackId)).map(row => row.id) };
  }
  const sounded = SOUND_WORD.test(object);
  if (!sounded) {
    /*
     * A CLIP NAMED WITHOUT "SOUND" (recheck #8, 2026-11-27): "don't touch the horn", "leave the ferry horn alone". What the
     * property-scoped exclusion reads keeps that reading ("leave the fades as they are", "don't trim it", "keep shot 30 the
     * same length"); otherwise a plain named object is resolved against the sequence's own source labels and kept whole
     * (picture and sound), or said as not resolved when no clip has the name. Anything else names nothing to keep.
     */
    if (numbered.length || exclusionOf(rest, raw, keeping, refs)) return null;
    const phrase = /^(?:the|this|that|those|these|my|our)\s+((?:[a-z0-9'-]+\s+){0,3}?[a-z0-9'-]+)(?:\s+(?:alone|untouched|unchanged|as (?:it|they) (?:is|are|was|were)|as is|in place|where (?:it|they) (?:is|are)|exactly|either|at all|please))*$/.exec(object.trim())?.[1] ?? null;
    const words = (phrase ?? "").split(/\s+/).filter(word => word && !NOT_A_LABEL.has(word));
    if (!phrase || !words.length || words.some(word => GENERIC_OBJECT.test(word))) return null;
    return clipsKept(words, raw, properties, context, "any");
  }
  if (shots.length) {
    const kept = sequence.instances.filter(row => trackKind(row.trackId) === "audio" && shots.includes(sourceShot(row.sourceId) ?? -1));
    return { text: raw, scope: "shot-sound", trackIds: unique(kept.map(row => row.trackId)), shots: unique(shots), sourceIds: unique(kept.map(row => row.sourceId)), properties,
      instanceIds: kept.map(row => row.id) };
  }
  /*
   * A SOUND NAMED BY ITS CLIP (review MEDIUM-8): "the horn's sound", "the sound of the lantern" names a clip, not all the
   * sound. It is resolved against the sequence's own sources (their labels) to their sound clips; a name no clip has is
   * not resolved and keeps nothing it did not name (`unresolved`), never every sound track.
   */
  /* A modifier names the clip too (recheck #8): "the gull sounds", "the horn audio". */
  const qualifier = /\b(?:the\s+|this\s+|that\s+)?((?:[a-z0-9-]+\s+){0,3}?[a-z0-9-]+)'s\s+(?:own\s+)?(?:clip\s+)?(?:sound|audio)\b/.exec(object)?.[1]
    ?? /\b(?:sound|audio)\s+(?:of|from)\s+(?:the\s+|this\s+|that\s+)?((?:[a-z0-9-]+\s+){0,3}?[a-z0-9-]+)\b/.exec(object)?.[1]
    ?? /\b(?:the|this|that|those|these)\s+((?:[a-z0-9-]+\s+){0,2}?[a-z0-9-]+)\s+(?:sounds?|audio)\b/.exec(object)?.[1] ?? null;
  const labelWords = (qualifier ?? "").split(/\s+/).filter(word => word && !NOT_A_LABEL.has(word) && !/^(?:the|a|an)$/.test(word));
  if (qualifier && labelWords.length && !labelWords.some(word => GENERIC_OBJECT.test(word))) return clipsKept(labelWords, raw, properties, context, null);
  const trackIds = audio.map(track => track.id);
  return { text: raw, scope: "all-sound", trackIds, shots: [], sourceIds: null, properties,
    instanceIds: sequence.instances.filter(row => trackIds.includes(row.trackId)).map(row => row.id) };
}

/** Read a request's positive clauses and exclusions against the sequence it is about. */
export function directorEditRequestReading(text: string, sequence: EditSequence, selection: { readonly selectedInstanceId: string | null } | null = null): EditRequestReading {
  const context = readContext(sequence, selection, text), clauses: EditRequestClause[] = [], exclusions: EditRequestExclusion[] = [], protections: EditSoundProtection[] = [];
  const segments = text.split(/(?<=[.!?;:])\s+|\s+[-–—]\s+|;\s*/).flatMap(sentence => sentence.split(/,\s*(?!\d)/)).flatMap(part => part.split(CLAUSE_BREAK))
    .map(part => part.trim()).filter(Boolean);
  let previous: EditRequestClause | null = null, refs: Refs = { it: null, them: null };
  /* Every Shot a segment names, in any kind of clause, answers a later "it" or "them" (the lead, round 3: D5). */
  const note = (shots: readonly number[], plural: boolean) => { if (shots.length) refs = plural || shots.length > 1 ? { it: refs.it, them: shots } : { it: shots, them: refs.them }; };
  for (const segment of segments) {
    /* The artist's own words, verbatim, without a leading connective or trailing punctuation. */
    const quote = segment.replace(/^(?:(?:and|but|then|plus|also|so)\s+)+/i, "").replace(/[\s.,;:!?]+$/, "");
    let words = quote.toLowerCase().replace(/[’]/g, "'").replace(LEAD, "");
    if (!words) continue;
    /* An appositive or a media phrase belongs to the clause before it ("…, shot 15"; "- picture and sound"). */
    if (previous && /^shots?\s*#?\s*\d+(?:\s*(?:,|and|&)\s*(?:shot\s*)?#?\s*\d+)*$/.test(words)) {
      const added = targetOf(words, "", previous.effects, context, refs);
      if (added.kind === "shots") {
        const clause: EditRequestClause = previous, before: readonly number[] = clause.target.kind === "shots" ? clause.target.shots : [];
        const joined: EditRequestClause = { ...clause, target: { kind: "shots", shots: [...new Set([...before, ...added.shots])], scoped: true, words: added.words } };
        previous = joined; clauses[clauses.length - 1] = joined; note(joined.target.kind === "shots" ? joined.target.shots : [], false);
      }
      continue;
    }
    if (previous && /^(?:both\s+)?(?:pictures?|video)\s*(?:and|&|\/)\s*(?:its\s+)?(?:sound|audio)$|^(?:sound|audio)\s*(?:and|&)\s*pictures?$/.test(words)) {
      previous = { ...previous, media: "both" }; clauses[clauses.length - 1] = previous; continue;
    }
    /* Sound the words keep is read first, as the sequence's own sound (E4b); anything else is the property-scoped exclusion. */
    const keeps = (rest: string, keeping: boolean) => { const found = protectionOf(rest, quote, keeping, refs, context); if (found) { protections.push(...found.protections); exclusions.push(...found.exclusions); } return !!found; };
    if (NEGATION.test(words)) { if (!keeps(words.replace(NEGATION, ""), false)) { const found = exclusionOf(words.replace(NEGATION, ""), quote, false, refs); if (found) exclusions.push(found); } continue; }
    if (/^without\s+/.test(words)) {
      if (GAPS_CLOSED.test(words) && previous) { previous = { ...previous, effects: [...new Set([...previous.effects, "close-gaps" as const])] }; clauses[clauses.length - 1] = previous; }
      else if (!keeps(words.replace(/^without\s+/, ""), false)) { const found = exclusionOf(words.replace(/^without\s+/, ""), quote, false, refs); if (found) exclusions.push(found); }
      continue;
    }
    const head = /^([a-z]+)\b\s*(.*)$/.exec(words);
    const named = shotRefs(words);
    if (!head) { note(named, /\bshots\b/.test(words)); continue; }
    const [, said, object] = head, verb = DIRECTOR_EDIT_SYNONYMS[said] ?? said;
    if ((verb === "leave" || verb === "keep" || verb === "hold") && KEEP_AS_IS.test(object)) {
      if (!keeps(object, true)) { const found = exclusionOf(object, quote, true, refs); if (found) exclusions.push(found); }
      note(named, /\bshots\b/.test(words)); continue;
    }
    if (!HEADS.includes(verb)) { note(named, /\bshots\b/.test(words)); continue; }
    /* "Set the whole wave bed to 25%" (E4E-08): a percentage set on a sound track the words name is its level. */
    const levelSet = verb === "set" && /\d\s*(?:%|percent\b)/.test(object) && (() => { const t = targetOf(object, verb, [], context, refs);
      return t.kind === "tracks" && t.trackIds.every(id => context.tracks.find(track => track.id === id)?.kind === "audio"); })();
    const read = levelSet ? { effects: ["level"] as EditRequestEffect[], cut: null } : effectsOf(verb, object);
    /* "… by trimming one second off …": the way the clause is done is asked too. */
    const method = /\bby\s+([a-z]+ing)\b\s*(.*)$/.exec(object), methodVerb = method ? gerundVerb(method[1]) : null;
    const methodRead = methodVerb ? effectsOf(methodVerb, method![2]) : { effects: [] as EditRequestEffect[], cut: null };
    const effects = [...new Set([...read.effects, ...methodRead.effects, ...(GAPS_CLOSED.test(object) ? ["close-gaps" as const] : [])])];
    const cut = read.cut ?? methodRead.cut;
    if (!effects.length && !cut) { note(named, /\bshots\b/.test(words)); continue; }
    const targetText = method ? `${object.slice(0, method.index)} ${method[2]}` : object;
    const swapped = verb === "swap" ? targetOf(targetText, verb, effects, context, { it: null, them: null }) : null;
    if (swapped && !(swapped.kind === "shots" && swapped.shots.length >= 2)) continue;
    const target = swapped ?? targetOf(targetText, method ? methodVerb ?? verb : verb, effects, context, refs);
    const media = BOTH_MEDIA.test(object) ? "both" : /\b(?:picture|video|image|opacity)\b/.test(object) && !/\b(?:sound|audio)\b/.test(object) ? "picture"
      : /\b(?:sound|audio|ambience|ambient|volume)\b/.test(object) && !/\b(?:picture|video)\b/.test(object) ? "sound" : null;
    previous = { text: quote, effects, target, media, cut, amount: directorEditRequestAmount(quote), span: spanOf(words) };
    clauses.push(previous);
    if (target.kind === "shots") note(target.shots, target.shots.length > 1); else note(named, /\bshots\b/.test(words));
  }
  /*
   * EVERY CONSTRAINT THE REQUEST HEAD READ REACHES THIS CHECK (round 5, I9). The head (`request-head.ts`) reads "keep the
   * rain", "leave the waves as they are", "don't touch the music" beside the request; a constraint none of the clauses above
   * read (a bare "keep the rain" is no keep-as-it-is clause) is read here as what it keeps, against this sequence's own
   * sound, and one that resolves to nothing is said as not resolved: never dropped, never claimed as kept.
   */
  const read = [...clauses.map(row => row.text), ...exclusions.map(row => row.text), ...protections.map(row => row.text)].map(row => row.toLowerCase().replace(/[’]/g, "'").trim()).filter(Boolean);
  const parts = directorRequestHead(text).constraints.flatMap(row => row.split(/\s+(?:and|but|while)\s+(?=(?:please\s+)?(?:keep|leave|preserve|don['’]t|do\s+not)\b)/i)).filter(Boolean);
  for (const constraint of parts) {
    const said = constraint.toLowerCase().replace(/[’]/g, "'").replace(/^please\s+/, "").trim();
    if (read.some(row => row.includes(said) || said.includes(row))) continue;
    const lead = /^(?:keep|leave|preserve)\s+/.exec(said), negated = /^(?:don't|do\s+not)\s+/.exec(said);
    const found = lead ? protectionOf(said.slice(lead[0].length), constraint, true, refs, context) : negated ? protectionOf(said.slice(negated[0].length), constraint, false, refs, context) : null;
    if (found?.protections.length || found?.exclusions.length) { protections.push(...found.protections); exclusions.push(...found.exclusions); continue; }
    const excluded = lead ? exclusionOf(said.slice(lead[0].length), constraint, true, refs) : negated ? exclusionOf(said.slice(negated[0].length), constraint, false, refs) : null;
    if (excluded) { exclusions.push(excluded); continue; }
    protections.push({ text: constraint, scope: "clips", trackIds: [], shots: [], sourceIds: [], properties: "all", instanceIds: [],
      unresolved: said.replace(/^(?:keep|leave|preserve|don't\s+(?:change|touch)|do\s+not\s+(?:change|touch))\s+(?:the|her|his|their|its|my)\s+/, "").replace(KEEP_TAIL, "") });
  }
  const ambiguous = directorEditTrackMentions(text, sequence.tracks).filter(row => row.trackIds.length > 1);
  return { clauses, exclusions, protections: protections.filter(row => row.unresolved === undefined),
    unresolvedKeeps: protections.flatMap(row => row.unresolved === undefined ? [] : [{ text: row.text, words: row.unresolved }]),
    ambiguousTracks: [...new Map(ambiguous.map(row => [row.words, { words: row.words, labels: row.trackIds.map(id => sequence.tracks.find(track => track.id === id)!.label) }])).values()],
    ambiguousReferents: [...new Map(clauses.flatMap(clause => clause.target.kind === "none" && clause.target.referent && context.referents && context.referents.length > 1
      ? [[clause.target.referent.toLowerCase(), { words: clause.target.referent, clips: context.referents.map(shot => context.titles.get(shot) ?? `Shot ${shot}`) }] as const] : [])).values()] };
}

/* ---------------------------------------------------------------------------------------------- the check */
type Kind = Exclude<EditRequestEffect, "close-gaps"> | "other";
interface Change {
  readonly id: string;
  readonly shot: number | null;
  readonly name: string;
  readonly medium: "picture" | "sound";
  readonly track: EditTrack;
  readonly kinds: Set<Kind>;
  /** Moved without a command naming it (a ripple). */
  readonly implicit: boolean;
}
/** One thing the request asked that the result does not do, or that it excluded and the result does. */
export interface DirectorEditRequestGap {
  /** The artist's clause, verbatim; null for a proposal that changes nothing. */
  readonly clause: string | null;
  /** In plain words, the artist's clause first. */
  readonly said: string;
}
export interface DirectorEditRequestCheck {
  /** Any one means the proposal is not offered as doing what was asked. */
  readonly missing: readonly DirectorEditRequestGap[];
  /** What the result changes that the request did not ask, and linked material left out of step, in plain words. */
  readonly consequences: readonly string[];
  /**
   * Each clause whose target the request does not resolve ("the dusk shots" when no Shot's label has the word; an object that
   * names no Shot, track, selection or place in the cut), said with the changes the draft makes for it. Said BEFORE the
   * proposal and never counted as doing what was asked (E4b): a change to some clip does not resolve the words.
   */
  readonly unresolved: readonly string[];
}

const CHANGED: Readonly<Record<Kind, string>> = Object.freeze({
  fade: "the fade", shorter: "the length (shorter)", longer: "the length (longer)", hold: "the hold", level: "the sound level", opacity: "the picture opacity or placement",
  split: "a split", move: "the position", insert: "a new clip", delete: "the removal", other: "the other settings",
});
const shotNames = (names: readonly string[]) => names.length > 8 ? `${list(names.slice(0, 6))} and ${names.length - 6} more` : list(names);
const verbFor = (effect: Exclude<Kind, "other">) => ({ fade: "fades", shorter: "shortens", longer: "lengthens", hold: "changes the hold of", level: "changes the level of",
  opacity: "changes the opacity of", split: "splits", move: "moves", insert: "adds", delete: "removes" } as const)[effect];
const DONE: Readonly<Record<Exclude<Kind, "other">, string>> = Object.freeze({
  fade: "faded", shorter: "shortened", longer: "lengthened", hold: "given the hold change", level: "changed in level", opacity: "changed in opacity",
  split: "split", move: "moved", insert: "added", delete: "removed",
});
const list = (values: readonly string[]) => values.length < 2 ? values.join("") : `${values.slice(0, -1).join(", ")} and ${values.at(-1)}`;
/* A function declaration, not a generic arrow: the GPU worker's compile reads `<T>(` in a .ts file as JSX. */
function unique<T>(values: readonly T[]): T[] { return [...new Set(values)]; }
const shotList = (shots: readonly number[]) => shots.length > 8 ? `${shots.length} Shots (${list(shots.slice(0, 6).map(shot => `Shot ${shot}`))} among them)` : list(shots.map(shot => `Shot ${shot}`));

/**
 * Check a validated proposal against the request: `before` is the sequence the proposal was made from, `after` the shared
 * apply owner's result of its commands, `commands` the canonical commands, `selection` the validated Editor selection.
 */
export function directorEditRequestCheck(input: {
  readonly text: string; readonly before: EditSequence; readonly after: EditSequence; readonly commands: readonly EditSequenceCommand[];
  readonly selection?: { readonly selectedInstanceId: string | null } | null;
  /** r16: a clip the words describe, settled from the Shot records (`edit-described-clip.ts`): a clause naming no target
      whose words contain the description applies to that Shot, as if the words had named it. */
  readonly described?: { readonly words: string; readonly shot: number } | null;
}): DirectorEditRequestCheck {
  const { before, after } = input, fps = before.fps, read = directorEditRequestReading(input.text, before, input.selection ?? null);
  const fold = (value: string) => ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const described = input.described ?? null;
  const request: typeof read = described ? { ...read, clauses: read.clauses.map(clause => clause.target.kind === "none" && fold(clause.text).includes(fold(described.words))
    ? { ...clause, target: { kind: "shots" as const, shots: [described.shot], scoped: true, words: described.words } } : clause) } : read;
  const at = (frames: number) => (frames / fps).toFixed(3);
  const beforePlan = planEditSequence(before), afterPlan = planEditSequence(after);
  const entries = (plan: EditSequencePlan) => new Map(plan.tracks.flatMap(row => row.entries).map(entry => [entry.instance.id, entry] as const));
  const was = entries(beforePlan), is = entries(afterPlan);
  const shotOf = (sequence: EditSequence, instance: EditInstance) => {
    const number = shotNumber(sequence.sources.find(row => row.id === instance.sourceId)?.label ?? "");
    return { shot: number, name: number !== null ? `Shot ${number}` : sequence.sources.find(row => row.id === instance.sourceId)?.label || "a clip" };
  };
  const trackOf = (sequence: EditSequence, id: string) => sequence.tracks.find(row => row.id === id)!;
  const targeted = new Set(input.commands.flatMap(command => "instanceId" in command ? [command.instanceId]
    : command.kind === "insert" ? [command.instance.id] : command.kind === "place" ? command.instances.map(row => row.id) : []));
  const span = (entry: EditPlanEntry) => entry.endFrame - entry.startFrame;
  /* A clip at the start or the end of the cut as it was: it starts at its first frame, or ends on its last. */
  const atPosition = (id: string, place: "start" | "end") => { const entry = was.get(id); return !!entry && (place === "end" ? entry.endFrame === beforePlan.durationFrames : entry.startFrame === 0); };

  /* ---------------------------------------------------------------- what changed, instance by instance */
  const changes: Change[] = [];
  const change = (sequence: EditSequence, instance: EditInstance, kinds: Kind[], implicit = false) => {
    const track = trackOf(sequence, instance.trackId);
    changes.push({ id: instance.id, ...shotOf(sequence, instance), medium: track.kind === "video" ? "picture" : "sound", track, kinds: new Set(kinds), implicit });
  };
  const added = after.instances.filter(row => !was.has(row.id));
  const pieces = new Map<string, string>();
  for (const piece of added) {
    const entry = is.get(piece.id)!;
    const whole = before.instances.find(row => row.sourceId === piece.sourceId && row.trackId === piece.trackId && is.has(row.id)
      && is.get(row.id)!.endFrame === entry.startFrame && was.get(row.id)!.startFrame <= entry.startFrame && entry.endFrame <= was.get(row.id)!.endFrame);
    if (whole) pieces.set(piece.id, whole.id);
  }
  const splitWholes = new Set(pieces.values());
  for (const old of before.instances) {
    const now = after.instances.find(row => row.id === old.id);
    if (!now) { change(before, old, ["delete"]); continue; }
    const from = was.get(old.id)!, to = is.get(old.id)!, audio = trackOf(after, now.trackId).kind === "audio", kinds: Kind[] = [];
    if (old.fadeInFrames !== now.fadeInFrames || old.fadeOutFrames !== now.fadeOutFrames || (old.overlapFrames ?? 0) !== (now.overlapFrames ?? 0)) kinds.push("fade");
    if (old.holdFrames !== now.holdFrames) kinds.push("hold");
    if (span(to) < span(from)) kinds.push("shorter"); else if (span(to) > span(from)) kinds.push("longer");
    if (to.startFrame !== from.startFrame || now.trackId !== old.trackId) kinds.push("move");
    if (audio && old.gain !== now.gain) kinds.push("level");
    if (!audio && (old.opacity !== now.opacity || JSON.stringify(old.transform) !== JSON.stringify(now.transform))) kinds.push("opacity");
    if (splitWholes.has(old.id)) kinds.push("split");
    if (!kinds.length && JSON.stringify(old) !== JSON.stringify(now)) kinds.push("other");
    if (kinds.length) change(before, old, kinds, kinds.every(kind => kind === "move") && !targeted.has(old.id));
  }
  for (const row of added) if (!pieces.has(row.id)) {
    const audio = trackOf(after, row.trackId).kind === "audio";
    /* The same take taken out and put back elsewhere on a track of its kind is a move as well as an insert. */
    const moved = before.instances.some(old => old.sourceId === row.sourceId && !after.instances.some(item => item.id === old.id) && trackOf(before, old.trackId).kind === trackOf(after, row.trackId).kind);
    change(after, row, ["insert", ...(moved ? ["move" as const] : []), ...(row.fadeInFrames || row.fadeOutFrames || row.overlapFrames ? ["fade" as const] : []), ...(row.holdFrames ? ["hold" as const] : []),
      ...(audio && row.gain !== 1 ? ["level" as const] : [])]);
  }
  const trackChanges = before.tracks.flatMap(old => {
    const now = after.tracks.find(row => row.id === old.id);
    const fields = now ? (["gain", "muted", "solo"] as const).filter(key => old[key] !== now[key]) : [];
    return fields.length ? [{ track: now!, fields, clips: before.instances.filter(row => row.trackId === old.id).length }] : [];
  });
  /* A whole-track change: a sound track's level, or a picture track hidden or soloed. */
  const wholeTrack = (effect: Kind) => trackChanges.filter(row => effect === "level" ? row.track.kind === "audio" : effect === "opacity" ? row.track.kind === "video" && row.fields.some(key => key !== "gain") : false);

  /* ---------------------------------------------------------------- gaps on the spine and the clip-sound track */
  const gapTracks = unique([editSpineTrackId(before), editClipSoundTrackId(before)].filter((id): id is string => !!id));
  const gapsOf = (plan: EditSequencePlan, trackId: string) => {
    const group = plan.tracks.find(row => row.track.id === trackId)?.entries ?? [];
    return group.flatMap((entry, index) => {
      const previous = group[index - 1], from = previous ? previous.endFrame : 0;
      return entry.startFrame > from ? [{ from, to: entry.startFrame, after: previous?.instance ?? null, before: entry.instance }] : [];
    });
  };
  /* A gap is new when the clips around it did not bound a gap before, and wider when they bounded a shorter one. */
  const opened = gapTracks.flatMap(trackId => {
    const old = gapsOf(beforePlan, trackId);
    return gapsOf(afterPlan, trackId).flatMap(gap => {
      const known = old.find(row => row.after?.id === gap.after?.id && row.before.id === gap.before.id);
      const frames = gap.to - gap.from - (known ? known.to - known.from : 0);
      return frames > 0 ? [{ ...gap, frames, track: trackOf(after, trackId) }] : [];
    });
  });
  const where = (gap: typeof opened[number]) => gap.after ? `between ${shotOf(after, gap.after).name} and ${shotOf(after, gap.before).name}` : `before ${shotOf(after, gap.before).name}, at the start`;
  /* One line per gap; the same gap on the picture and its sound is one line naming both tracks. */
  const gapWords = (rows: typeof opened) => {
    const groups = new Map<string, { rows: typeof opened; tracks: string[] }>();
    for (const gap of rows) {
      const key = `${gap.to - gap.frames}:${gap.to}`, group = groups.get(key) ?? { rows: [], tracks: [] };
      group.rows.push(gap); group.tracks.push(gap.track.label); groups.set(key, group);
    }
    const words = [...groups.values()].slice(0, 6).map(({ rows: [gap], tracks }) =>
      `${gap.frames} frame${gap.frames === 1 ? "" : "s"} on ${list(tracks)} at ${at(gap.to - gap.frames)}–${at(gap.to)} s (output frames ${gap.to - gap.frames}–${gap.to}), ${where(gap)}`)
      .concat(groups.size > 6 ? [`${groups.size - 6} more`] : []);
    return { count: groups.size, words: words.join("; ") };
  };

  /* ---------------------------------------------------------------- what the request asked that the result does not do */
  const missing: DirectorEditRequestGap[] = [];
  const miss = (clause: string, detail: string) => missing.push({ clause, said: `“${clause}”: ${detail}.` });
  const done = (row: Change, kind: Kind) => row.kinds.has(kind) && !(kind !== "move" && row.implicit);
  const onShot = (shot: number, kind: Kind, media: EditRequestClause["media"]) => {
    const rows = changes.filter(row => row.shot === shot && done(row, kind));
    const exists = (medium: "picture" | "sound") => before.instances.some(row => shotOf(before, row).shot === shot && (trackOf(before, row.trackId).kind === "video") === (medium === "picture"));
    if (kind === "level") return rows.some(row => row.medium === "sound");
    if (kind === "opacity") return rows.some(row => row.medium === "picture");
    if (media === "both" && kind !== "hold") return (["picture", "sound"] as const).every(medium => !exists(medium) || rows.some(row => row.medium === medium));
    if (media === "picture" || media === "sound") return rows.some(row => row.medium === media) || !exists(media);
    return rows.length > 0;
  };
  if (stableJson(before) === stableJson(after)) missing.push({ clause: null, said: "It changes nothing in the sequence." });
  for (const clause of request.clauses) {
    const target = clause.target;
    for (const effect of clause.effects) {
      if (effect === "close-gaps") {
        if (opened.length) { const gaps = gapWords(opened); miss(clause.text, `it leaves ${gaps.count === 1 ? "a gap" : `${gaps.count} gaps`}: ${gaps.words}`); }
        continue;
      }
      if (target.kind === "shots" || target.kind === "all") {
        const shots = target.kind === "all" ? [...requestSpine(before)] : target.shots;
        const allByTrack = target.kind === "all" && effect === "level" && wholeTrack("level").length > 0;
        const left = allByTrack ? [] : shots.filter(shot => !onShot(shot, effect, clause.media));
        if (left.length) miss(clause.text, `${shotList(left)} ${left.length === 1 ? "is" : "are"} not ${DONE[effect]}${clause.media === "both" && effect !== "level" ? " in both picture and sound" : ""}`);
      } else if (target.kind === "among") {
        /* A label several Shots share (the lead, round 3: D6): the effect must land among them; the certain ones must have it. */
        const outside = unique(changes.filter(row => done(row, effect) && row.shot !== null && !target.allowed.includes(row.shot)).map(row => row.shot!));
        const left = target.required.filter(shot => !onShot(shot, effect, clause.media));
        if (outside.length) miss(clause.text, `it ${verbFor(effect)} ${shotList(outside)}, not one of ${target.words} (${shotList(target.allowed)})`);
        else if (!target.allowed.some(shot => onShot(shot, effect, clause.media))) miss(clause.text, `none of ${target.words} (${shotList(target.allowed)}) is ${DONE[effect]}`);
        else if (left.length) miss(clause.text, `${shotList(left)} ${left.length === 1 ? "is" : "are"} not ${DONE[effect]}`);
      } else if (target.kind === "join") {
        if (!target.shots.some(shot => onShot(shot, effect, null))) miss(clause.text, `neither ${list(target.shots.map(shot => `Shot ${shot}`))} is ${DONE[effect]}`);
      } else if (target.kind === "tracks") {
        if (!trackChanges.some(row => target.trackIds.includes(row.track.id)) && !changes.some(row => target.trackIds.includes(row.track.id) && done(row, effect)))
          miss(clause.text, `${list(target.trackIds.map(id => trackOf(before, id).label))} is not ${DONE[effect]}`);
      } else if (target.kind === "position") {
        /* "The ending": a change elsewhere in the cut does not do it (E4b); a clip that starts or ends the cut must have it. */
        if (!changes.some(row => atPosition(row.id, target.at) && done(row, effect)))
          miss(clause.text, `nothing that ${target.at === "end" ? `ends the cut (at ${at(beforePlan.durationFrames)} s)` : "starts the cut"} is ${DONE[effect]}`);
      } else {
        const any = changes.some(row => done(row, effect)) || (effect === "level" || effect === "opacity") && wholeTrack(effect).length > 0;
        if (!any) miss(clause.text, `nothing in it is ${DONE[effect]}`);
        else if (clause.media === "both" && effect !== "hold" && effect !== "level" && effect !== "opacity") {
          const media = unique(changes.filter(row => done(row, effect)).map(row => row.medium));
          if (media.length === 1) miss(clause.text, `only the ${media[0]} is ${DONE[effect]}, not the ${media[0] === "picture" ? "sound" : "picture"}`);
        }
      }
      /* A clause about particular Shots is not done by changing a whole track. */
      if ((target.kind === "shots" && target.scoped || target.kind === "group" || target.kind === "among") && (effect === "level" || effect === "opacity"))
        for (const row of wholeTrack(effect)) miss(clause.text, `it changes the whole ${row.track.label} track (${list(row.fields.map(String))}), so all ${row.clips} clips on it change, not only ${target.words}`);
    }
    if (clause.cut && (clause.cut === "shorter" ? afterPlan.durationFrames >= beforePlan.durationFrames : afterPlan.durationFrames <= beforePlan.durationFrames))
      miss(clause.text, `the cut stays ${at(afterPlan.durationFrames)} seconds (it was ${at(beforePlan.durationFrames)})`);
  }
  /* What the artist excluded, done anyway, on the first proposal too: never offered. Property-scoped (D3): "keep shot 30
     the same length" is broken only by a length change on Shot 30. */
  const asked = new Set(request.clauses.flatMap(clause => clause.target.kind === "shots" || clause.target.kind === "join" ? clause.target.shots
    : clause.target.kind === "among" ? clause.target.allowed
    : clause.target.kind === "position" ? before.instances.filter(row => atPosition(row.id, (clause.target as { at: "start" | "end" }).at)).flatMap(row => shotOf(before, row).shot ?? []) : []));
  for (const exclusion of request.exclusions) {
    const inScope = (row: Change) => exclusion.shots === null ? !(row.shot !== null && asked.has(row.shot)) : exclusion.shots.length ? row.shot !== null && exclusion.shots.includes(row.shot) : true;
    const broken = (row: Change) => exclusion.kinds === "any" ? true : exclusion.kinds.some(kind => row.kinds.has(kind));
    const rows = changes.filter(row => inScope(row) && broken(row));
    const tracks = exclusion.kinds !== "any" && exclusion.kinds.includes("level") && (exclusion.shots === null || !exclusion.shots.length) ? wholeTrack("level") : [];
    if (rows.length || tracks.length) {
      const how = exclusion.kinds === "any" ? "changed" : list(unique(exclusion.kinds.filter(kind => rows.some(row => row.kinds.has(kind))).map(kind => DONE[kind])));
      const what = rows.length ? `${rows.length} clip${rows.length === 1 ? "" : "s"} (${list(unique(rows.map(row => row.name)).slice(0, 6))}) ${rows.length === 1 ? "is" : "are"} ${how}`
        : `the whole ${list(tracks.map(row => row.track.label))} track changes level`;
      missing.push({ clause: exclusion.text, said: `“${exclusion.text}”: ${what} in this proposal.` });
    }
  }

  /*
   * SOUND THE WORDS KEEP (E4b), compared on the sequence's own audio model: the kept sound clips and tracks as the request
   * read them, the shared apply owner's result (`after`), and for every property the shared preview's sampler
   * (`sampleEditSequence`, which the export's mix agrees with) over every frame a kept clip plays, before and after. Any
   * difference refuses the proposal, saying what would have changed; nothing outside the words is protected.
   */
  for (const keep of request.protections) {
    const kept = (sequence: EditSequence, instance: EditInstance | undefined) => !!instance && (keep.media === "any" || sequence.tracks.find(row => row.id === instance.trackId)?.kind === "audio")
      && (keep.sourceIds ? keep.sourceIds.includes(instance.sourceId) : keep.trackIds.includes(instance.trackId));
    const every = keep.properties === "all", properties = every ? [] : keep.properties as readonly Kind[];
    const rows = changes.filter(row => (kept(before, before.instances.find(item => item.id === row.id)) || kept(after, after.instances.find(item => item.id === row.id)))
      && (every || [...row.kinds].some(kind => properties.includes(kind))));
    const levelKept = every || properties.includes("level");
    const settingKeys = levelKept ? (["gain", "muted", "solo", "duck"] as const) : [];
    const settings = keep.trackIds.flatMap(id => {
      const old = before.tracks.find(row => row.id === id), now = after.tracks.find(row => row.id === id);
      const fields = settingKeys.filter(key => JSON.stringify(old?.[key] ?? null) !== JSON.stringify(now?.[key] ?? null));
      return old && fields.length ? [{ id, label: old.label, words: fields.map(key => `${key === "duck" ? "ducking" : key} ${JSON.stringify(old[key] ?? "none")} → ${JSON.stringify(now?.[key] ?? "none")}`) }] : [];
    });
    /* Whether each kept track plays at all (`editActiveTrackIds`, shared by preview and export): soloing another track silences it. */
    const playsBefore = editActiveTrackIds(before.tracks), playsAfter = editActiveTrackIds(after.tracks);
    const silenced = levelKept ? keep.trackIds.filter(id => playsBefore.has(id) !== playsAfter.has(id) && !settings.some(row => row.id === id)) : [];
    const heard: string[] = [];
    if (every) {
      const sounding = (plan: EditSequencePlan, sequence: EditSequence) => plan.tracks.filter(row => row.track.kind === "audio")
        .flatMap(row => row.entries.filter(entry => kept(sequence, entry.instance)).map(entry => [Math.max(0, Math.floor(entry.prerollStartFrame)), Math.ceil(entry.endFrame)] as const));
      const spans = [...sounding(beforePlan, before), ...sounding(afterPlan, after)];
      const keptLayer = (layer: { readonly trackId: string; readonly sourceId: string }) => keep.sourceIds ? keep.sourceIds.includes(layer.sourceId) : keep.trackIds.includes(layer.trackId);
      const playing = (plan: EditSequencePlan, frame: number) => sampleEditSequence(plan, frame).audio.filter(keptLayer)
        .map(layer => `${layer.trackId}|${layer.sourceId}|${layer.sourceFrame.toFixed(6)}|${layer.gain.toFixed(6)}`).sort().join(";");
      let from: number | null = null;
      const last = spans.length ? Math.max(...spans.map(([, end]) => end)) : 0;
      for (let frame = spans.length ? Math.min(...spans.map(([start]) => start)) : 0; frame <= last; frame++) {
        const differs = frame < last && playing(beforePlan, frame) !== playing(afterPlan, frame);
        if (differs && from === null) from = frame;
        if (!differs && from !== null) { heard.push(`${at(from)}–${at(frame)} s`); from = null; }
      }
    }
    const byClip = new Map<string, Set<Kind>>();
    for (const row of rows) { const key = `${row.name} on ${row.track.label}`; byClip.set(key, new Set([...byClip.get(key) ?? [], ...row.kinds])); }
    const words = [...[...byClip].slice(0, 6).map(([clip, kinds]) => `${clip} is ${list(unique([...kinds].filter(kind => every || properties.includes(kind)).map(kind => kind === "other" ? "changed" : DONE[kind])))}`),
      ...(byClip.size > 6 ? [`${byClip.size - 6} more sound clips change`] : []),
      ...settings.map(row => `the ${row.label} track's ${list(row.words)}`),
      ...silenced.map(id => `the ${before.tracks.find(row => row.id === id)!.label} track ${playsAfter.has(id) ? "starts" : "stops"} playing`),
      ...(heard.length ? [`what plays there changes at ${list(heard.slice(0, 4))}${heard.length > 4 ? ` and ${heard.length - 4} more places` : ""}`] : [])];
    const what = every ? keep.media === "any" ? "what" : "the sound" : `the ${list(unique(properties.map(kind => kind === "shorter" || kind === "longer" ? "length" : kind === "move" ? "position" : kind === "fade" ? "fades" : kind)))} of the sound`;
    if (words.length) missing.push({ clause: keep.text, said: `“${keep.text}”: this proposal changes ${what} those words keep: ${words.join("; ")}.` });
  }

  /* ---------------------------------------------------------------- what else it changes, and what stays as it was */
  const consequences: string[] = [];
  const closeAsked = request.clauses.some(clause => clause.effects.includes("close-gaps"));
  if (!closeAsked && opened.length) {
    const gaps = gapWords(opened), them = gaps.count === 1 ? "it" : "them";
    consequences.push(`It leaves ${gaps.count === 1 ? "a gap" : `${gaps.count} gaps`}: ${gaps.words}; nothing after ${them} moves to close ${them}.`);
  }
  /*
   * LINKED PARTNERS LEFT OUT OF STEP, per effect and from the side that changed only: a picture faded whose sound did not
   * change at all, where the two were in step before. Never when the partner changed too (a 1 s picture fade beside a 2 s
   * sound fade is what was asked), and never when the request set one medium apart for that Shot ("shot 5's picture").
   */
  const apart = (shot: number | null) => request.clauses.some(clause => (clause.media === "picture" || clause.media === "sound")
    && (clause.target.kind === "shots" || clause.target.kind === "join" ? shot !== null && clause.target.shots.includes(shot) : true));
  const outOfStep = new Map<string, { partner: string; medium: string; track: string; shots: string[] }>();
  for (const row of changes) {
    const old = before.instances.find(item => item.id === row.id);
    if (!old?.linkedId || apart(row.shot)) continue;
    for (const partner of before.instances.filter(item => item.linkedId === old.linkedId && item.id !== old.id && trackOf(before, item.trackId).kind !== trackOf(before, old.trackId).kind)) {
      const now = after.instances.find(item => item.id === old.id), mate = after.instances.find(item => item.id === partner.id);
      const mateChanged = changes.find(item => item.id === partner.id);
      const words: string[] = [];
      if (!now) { if (mate) words.push("removed"); }
      else if (mate) {
        const a0 = was.get(old.id)!, a1 = is.get(old.id)!, b0 = was.get(partner.id)!, b1 = is.get(partner.id)!;
        if (old.fadeInFrames !== now.fadeInFrames && partner.fadeInFrames === mate.fadeInFrames && old.fadeInFrames === partner.fadeInFrames) words.push("faded in");
        if (old.fadeOutFrames !== now.fadeOutFrames && partner.fadeOutFrames === mate.fadeOutFrames && old.fadeOutFrames === partner.fadeOutFrames) words.push("faded out");
        if (a1.startFrame !== a0.startFrame && b1.startFrame === b0.startFrame && a0.startFrame === b0.startFrame) words.push("moved");
        if (span(a1) !== span(a0) && span(b1) === span(b0) && span(a0) === span(b0) && !mateChanged?.kinds.has("shorter") && !mateChanged?.kinds.has("longer")) words.push(span(a1) < span(a0) ? "trimmed" : "lengthened");
        if (row.kinds.has("split") && !splitWholes.has(partner.id)) words.push("split");
      }
      if (!words.length) continue;
      const medium = trackOf(before, partner.trackId).kind === "video" ? "picture" : "sound", track = trackOf(before, partner.trackId).label;
      const key = `${medium}:${track}:${words.join(", ")}`, group = outOfStep.get(key) ?? { partner: words.join(" or "), medium, track, shots: [] };
      group.shots.push(row.name); outOfStep.set(key, group);
    }
  }
  for (const group of outOfStep.values()) {
    const shots = unique(group.shots);
    consequences.push(`The ${group.medium} of ${list(shots.slice(0, 8))}${shots.length > 8 ? ` and ${shots.length - 8} more` : ""} on ${group.track} is not ${group.partner} with ${shots.length > 1 ? "their" : "its"} ${group.medium === "sound" ? "picture" : "sound"}.`);
  }
  /*
   * EVERY CHANGE IS SAID (the lead, round 3: D2). Each change of the before/after diff that a requested effect covers is the
   * request's; every other one is listed here, so nothing the proposal changes goes unstated in the reply, the card and the
   * hash: a whole-track mute, a gain or opacity change, a fade on another Shot. Clips a ripple carried are said below.
   */
  const kindsOf = (clause: EditRequestClause) => {
    const kinds = new Set<Kind>(clause.effects.filter((effect): effect is Exclude<EditRequestEffect, "close-gaps"> => effect !== "close-gaps"));
    if (clause.effects.includes("close-gaps")) kinds.add("move");
    if (clause.cut) for (const extra of ["shorter", "longer", "move", "delete", "hold"] as const) kinds.add(extra);
    if (kinds.has("hold") || kinds.has("split") || kinds.has("shorter") || kinds.has("longer")) for (const extra of ["shorter", "longer", "hold"] as const) kinds.add(extra);
    if (kinds.has("insert")) kinds.add("move");
    return kinds;
  };
  /* An UNRESOLVED target covers nothing (E4b): "the dusk shots" with no Shot so labelled, or an object naming nothing this
     sequence has, is not done by a change to whichever clip the draft chose. Only an explicit whole scope ("every shot",
     "the whole film") covers every clip, and a place in the cut only the clips that start or end it. */
  const unresolvedTarget = (clause: EditRequestClause) => (clause.target.kind === "none" || clause.target.kind === "group") && clause.effects.some(effect => effect !== "close-gaps");
  const covers = (clause: EditRequestClause, row: Change | null, kind: Kind, trackId: string) => {
    if (!kindsOf(clause).has(kind)) return false;
    const target = clause.target;
    if (target.kind === "none" || target.kind === "group") return !unresolvedTarget(clause);
    if (target.kind === "all") return true;
    if (target.kind === "tracks") return target.trackIds.includes(trackId);
    if (target.kind === "position") return !!row && atPosition(row.id, target.at);
    if (!row || row.shot === null) return false;
    return (target.kind === "among" ? target.allowed : target.shots).includes(row.shot);
  };
  /* What the draft does for each unresolved clause, said before the proposal (`unresolved`), and so not repeated below. */
  const unresolved: string[] = [], stated = new Set<string>();
  for (const clause of request.clauses.filter(unresolvedTarget)) {
    const kinds = kindsOf(clause), items: string[] = [];
    for (const kind of kinds) {
      if (kind === "other") continue;
      const rows = changes.filter(row => !row.implicit && row.kinds.has(kind) && !stated.has(`${row.id}:${kind}`) && !request.clauses.some(other => covers(other, row, kind, row.track.id)));
      for (const row of rows) stated.add(`${row.id}:${kind}`);
      if (rows.length) items.push(`${verbFor(kind)} ${shotNames(unique(rows.map(row => row.name)))} on ${list(unique(rows.map(row => row.track.label)))}`);
    }
    for (const row of trackChanges) if ((kinds.has("level") && row.track.kind === "audio" || kinds.has("opacity") && row.track.kind === "video") && !stated.has(`track:${row.track.id}`)
      && !request.clauses.some(other => (["level", "opacity"] as const).some(kind => covers(other, null, kind, row.track.id)))) {
      stated.add(`track:${row.track.id}`);
      items.push(`changes the whole ${row.track.label} track (${list(row.fields.map(field => `${field} ${JSON.stringify(after.tracks.find(item => item.id === row.track.id)![field])}`))})`);
    }
    if (!items.length) continue;
    const why = clause.target.kind === "group" ? `no Shot's label matches “${clause.target.words}”`
      : input.selection?.selectedInstanceId ? "it names no Shot, Shot label, track or place in the cut that this sequence has, and does not say it means the selected clip"
      : "it names no Shot, Shot label, track or place in the cut that this sequence has, and no clip is selected";
    unresolved.push(`Not resolved: “${clause.text}”: ${why}, so what it applies to is not settled by your words. What the draft does for it, which your words do not name: it ${items.join(", and ")}.`);
  }
  /* Sound the words name to keep that the sequence has no clip or track for: said, and nothing else is kept for it (MEDIUM-8). */
  /*
   * A LEVEL ASKED FOR PART OF THE CUT (E4c): "Lower the score during the second half". A level belongs to a whole clip or
   * track, so a draft that changes it reaches every moment that clip or track plays; what it reaches outside the part the
   * words named is said before the proposal, with the times.
   */
  for (const clause of request.clauses) {
    const part = clause.span;
    if (!part || !(clause.target.kind === "tracks" || clause.target.kind === "all") || !clause.effects.some(effect => effect === "level" || effect === "opacity")) continue;
    const end = beforePlan.durationFrames / fps, [from, to] = "half" in part ? part.half === "first" ? [0, end / 2] : [end / 2, end] : [part.from, part.to];
    const named = "half" in part ? `the ${part.half} half (${from.toFixed(3)}–${to.toFixed(3)} s)` : `${from.toFixed(3)}–${to.toFixed(3)} s`;
    const outside = (a: number, b: number) => [[a, Math.min(b, from)], [Math.max(a, to), b]].filter(([x, y]) => y > x).map(([x, y]) => `${x.toFixed(3)}–${y.toFixed(3)} s`);
    const items: string[] = [];
    for (const row of trackChanges.filter(item => covers(clause, null, item.track.kind === "audio" ? "level" : "opacity", item.track.id))) {
      const spans = afterPlan.tracks.find(item => item.track.id === row.track.id)?.entries ?? [];
      const a = spans.length ? Math.min(...spans.map(entry => entry.prerollStartFrame)) / fps : 0, b = spans.length ? Math.max(...spans.map(entry => entry.endFrame)) / fps : end;
      const out = outside(a, b);
      if (out.length) items.push(`changes the whole ${row.track.label} track (${list(row.fields.map(field => `${field} ${JSON.stringify(after.tracks.find(item => item.id === row.track.id)![field])}`))}), which reaches ${list(out)} too${"half" in part ? ` (the ${part.half === "first" ? "second" : "first"} half)` : ""}`);
    }
    for (const row of changes.filter(item => !item.implicit && [...item.kinds].some(kind => (kind === "level" || kind === "opacity") && covers(clause, item, kind, item.track.id)))) {
      const entry = was.get(row.id) ?? is.get(row.id);
      if (!entry) continue;
      const out = outside(entry.startFrame / fps, entry.endFrame / fps);
      if (out.length) items.push(`changes ${row.name} on ${row.track.label} for all of it (${(entry.startFrame / fps).toFixed(3)}–${(entry.endFrame / fps).toFixed(3)} s), which reaches ${list(out)} too`);
    }
    if (items.length) unresolved.push(`Reaches beyond the words: “${clause.text}” names ${named}, but a level belongs to a whole clip or track, so the draft ${items.join(", and ")}.`);
  }
  for (const keep of request.unresolvedKeeps)
    unresolved.push(`Not resolved: “${keep.text}”: no sound clip or track of this sequence is called “${keep.words}”, so those words keep nothing here; the rest of the sound is not kept for them either.`);
  /*
   * THE AMOUNT THE ARTIST STATED (editor2, 2026-11-27). "Trim half a second off the end of the first clip" was offered as
   * a 5-frame trim (0.208 s at the take's 24 fps). Each clip the clause covers is read from the shared apply result: a
   * trim by how much of the take comes off or on (the clip's own frame rate; or by its length on the cut, for a hold), or
   * by the length it is left with ("to 3 and a half seconds"); a fade by its length. A clip off by more than a frame does
   * not do what was asked, and the proposal is not offered.
   */
  for (const clause of request.clauses) {
    const amount = clause.amount;
    if (!amount || unresolvedTarget(clause) || (!clause.effects.some(effect => effect === "shorter" || effect === "longer" || effect === "fade"))) continue;
    const seconds = amount.unit === "seconds" ? amount.value : amount.value / fps, said = `${seconds.toFixed(3)} s`;
    const wrong: string[] = [];
    const rows = changes.filter(row => !row.implicit && row.kinds.size && [...row.kinds].some(kind => covers(clause, row, kind, row.track.id)));
    if (clause.effects.includes("shorter") || clause.effects.includes("longer")) for (const row of rows.filter(item => item.kinds.has("shorter") || item.kinds.has("longer"))) {
      const old = before.instances.find(item => item.id === row.id), now = after.instances.find(item => item.id === row.id), source = old && before.sources.find(item => item.id === old.sourceId);
      if (!old || !now || !source) continue;
      const lengthNow = span(is.get(row.id)!) / fps, onCut = Math.abs(span(was.get(row.id)!) - span(is.get(row.id)!)) / fps;
      const native = Math.abs((old.outFrame - old.inFrame) - (now.outFrame - now.inFrame)) * source.fpsDenominator / source.fpsNumerator * (old.retimeRepeat ?? 1);
      const frame = source.fpsDenominator / source.fpsNumerator;
      const ok = amount.to ? Math.abs(lengthNow - seconds) < 1 / fps - 1e-9 : Math.abs(native - seconds) < frame / 2 + 1e-9 || Math.abs(onCut - seconds) < 1 / fps - 1e-9;
      if (!ok) wrong.push(amount.to ? `${row.name} on ${row.track.label} is left ${lengthNow.toFixed(3)} s long` : `${row.name} on ${row.track.label} changes by ${(native || onCut).toFixed(3)} s${native ? ` (${Math.round(native * source.fpsNumerator / source.fpsDenominator)} frames of the take)` : ""}`);
    }
    if (clause.effects.includes("fade") && !/\b(?:by|more|longer|shorter|another|extra|less)\b/i.test(clause.text)) {
      const transition = /\b(?:dissolves?|crossfades?|transitions?|joins?)\b/i.test(clause.text), inward = /\bin\b|fade-in/i.test(clause.text), outward = /\bout\b|fade-out/i.test(clause.text);
      const fields = transition ? ["overlapFrames"] as const : inward && !outward ? ["fadeInFrames"] as const : outward && !inward ? ["fadeOutFrames"] as const : ["fadeInFrames", "fadeOutFrames", "overlapFrames"] as const;
      for (const row of rows.filter(item => item.kinds.has("fade"))) {
        const old = before.instances.find(item => item.id === row.id), now = after.instances.find(item => item.id === row.id) ?? old;
        if (!now) continue;
        const changed = fields.filter(field => (old?.[field] ?? 0) !== (now[field] ?? 0) || !old);
        if (!changed.length) continue;
        if (!changed.some(field => Math.abs((now[field] ?? 0) / fps - seconds) < 1 / fps - 1e-9))
          wrong.push(`${row.name} on ${row.track.label} ${transition ? "joins" : "fades"} over ${((now[changed[0]] ?? 0) / fps).toFixed(3)} s`);
      }
    }
    if (wrong.length) miss(clause.text, `${list(unique(wrong).slice(0, 4))}${wrong.length > 4 ? ` and ${wrong.length - 4} more` : ""}, not the ${said} asked (“${amount.words}”)`);
  }
  const unrequested = new Map<string, { kind: Kind; shots: string[]; tracks: string[] }>();
  for (const row of changes.filter(item => !item.implicit)) for (const kind of row.kinds) {
    if (stated.has(`${row.id}:${kind}`) || request.clauses.some(clause => covers(clause, row, kind, row.track.id))) continue;
    const group = unrequested.get(kind) ?? { kind, shots: [], tracks: [] };
    group.shots.push(row.name); group.tracks.push(row.track.label); unrequested.set(kind, group);
  }
  const alsoTracks = trackChanges.filter(row => !stated.has(`track:${row.track.id}`) && !request.clauses.some(clause => (["level", "opacity"] as const).some(kind => covers(clause, null, kind, row.track.id))));
  const also = [...[...unrequested.values()].map(group => `${CHANGED[group.kind]} of ${shotNames(unique(group.shots))} on ${list(unique(group.tracks))}`),
    ...alsoTracks.map(row => `the whole ${row.track.label} track (${list(row.fields.map(field => `${field} ${JSON.stringify(after.tracks.find(item => item.id === row.track.id)![field])}`))})`)];
  if (also.length) consequences.push(`It also changes: ${also.join("; ")}.`);
  /* What moved without a command naming it: a ripple. */
  const shifted = new Map<string, number[]>();
  for (const row of changes.filter(item => item.implicit)) shifted.set(row.track.label, [...shifted.get(row.track.label) ?? [], is.get(row.id)!.startFrame - was.get(row.id)!.startFrame]);
  const shifts = new Map<string, string[]>();
  for (const [track, moves] of shifted) {
    const most = Math.max(...moves.map(Math.abs)), same = moves.every(value => value === moves[0]);
    const how = `${moves.length} clip${moves.length === 1 ? "" : "s"} :${moves[0] < 0 ? "earlier" : "later"} by ${same ? "" : "up to "}${at(most)} s`;
    shifts.set(how, [...shifts.get(how) ?? [], track]);
  }
  for (const [how, tracks] of shifts) {
    const [count, by] = how.split(" :");
    consequences.push(`It moves ${count} that no command names on ${tracks.length > 1 ? "each of " : ""}${list(tracks)} ${by} (what follows the edit ripples).`);
  }
  return { missing, consequences, unresolved };
}

/** The Shots of a sequence in spine order. */
function requestSpine(sequence: EditSequence): number[] { return [...readContext(sequence, null).spine]; }

/** Stable JSON (sorted keys), to tell a proposal that changes nothing. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
}
