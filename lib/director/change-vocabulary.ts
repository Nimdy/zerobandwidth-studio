/**
 * ONE CHANGE VOCABULARY (round 5, I6, 2026-11-28). Three readers each kept their own verb list: the question route's change
 * label (`question-route.ts`), the correction ask (`correction-target.ts`) and the Editor's request reader
 * (`edit-sequence-request.ts`). A verb one of them knew ("move", "turn", "swap", "set") was dropped by another, so one turn
 * was a change to the route, no correction to the planning parser and a clause the Editor could not check. Each reader now
 * takes its verbs from here:
 *   - `DIRECTOR_CHANGE_VERBS`: every verb that leads a change request (the route's change label, as it was);
 *   - `DIRECTOR_CORRECTION_CHANGE_VERB`: the same verbs less the ones that ask for production, a decision or navigation
 *     ("re-render", "undo", "un-approve", "try", "go back"), whose own owners answer them, never a correction;
 *   - `EDIT_OPERATION_WORDS`: the Editor's operation words and the effect each names (moved here unchanged), with
 *     `DIRECTOR_EDIT_SYNONYMS`, the change verbs that name one of those operations in other words ("drop" is "remove").
 * Pure data: nothing here reads a record or decides a route.
 */

/** An effect a request can name that the resulting sequence can show. */
export type EditRequestEffect = "fade" | "shorter" | "longer" | "hold" | "level" | "opacity" | "split" | "move" | "insert" | "delete" | "close-gaps";

/**
 * THE EDITOR'S OPERATION VOCABULARY, one table read two ways: any of these words routes a request to the Editor's model
 * (`directorEditSequenceRequested`, exactly the words it always matched), and, at the head of an imperative clause, the
 * effect it names (refined by its object). Null: the word routes but names nothing a sequence can be checked for, or names
 * an operation the Editor refuses before any model runs (reverse, speed, titles, rotation).
 */
export const EDIT_OPERATION_WORDS: Readonly<Record<string, EditRequestEffect | null>> = Object.freeze({
  trim: "shorter", split: "split", splice: "split", ripple: "close-gaps", fade: "fade", dissolve: "fade", crossfade: "fade", overlay: null, layer: null,
  mute: "level", unmute: "level", lower: "level", raise: "level", insert: "insert", delete: "delete", remove: "delete", place: "move", put: "move", move: "move",
  change: null, hold: "hold", shorten: "shorter", lengthen: "longer", reposition: "move", quieter: "level", louder: "level", reverse: null, retime: null,
  speed: null, slower: null, faster: null, title: null, caption: null, subtitle: null, rotate: null, stabilize: null,
});

/**
 * Every verb (as a regex alternative, base form) that leads a request to change a record. The question route's change
 * label reads exactly this list, as it did before it moved here.
 */
export const DIRECTOR_CHANGE_VERBS: readonly string[] = Object.freeze(["change", "make", "swap", "replace", "remove", "drop", "delete", String.raw`move(?!\s+on\b)`,
  "rewrite", "re-write", "set", "update", "add", "fix", "edit", "shorten", "lengthen", "cut", "put", "turn", "switch", "redo", "re-do", "re-?render", "rerender",
  "regenerate", "undo", String.raw`un-?(?:approve|accept|adopt|choose|pick|reject)`, "correct", "adjust", "extend", "trim", "rename", "reorder", String.raw`take\s+out`,
  String.raw`get\s+rid\s+of`, "pull", "push", "widen", "tighten", "zoom", "crop", "reframe", "darken", "brighten", "lighten", String.raw`slow\s+down`, String.raw`speed\s+up`,
  "try", String.raw`go\s+back`]);
export const DIRECTOR_CHANGE_VERB = String.raw`(?:${DIRECTOR_CHANGE_VERBS.join("|")})`;

/** Change verbs that ask for production, a decision or navigation: their own owners answer them, never a correction. */
const NOT_A_CORRECTION = new Set(["re-?render", "rerender", "regenerate", "undo", String.raw`un-?(?:approve|accept|adopt|choose|pick|reject)`, "try", String.raw`go\s+back`]);
/** The change verbs a correction ask reads (beside its own fix/correct/revise/… and "bring back", "ask for a correction"). */
export const DIRECTOR_CORRECTION_CHANGE_VERB = String.raw`(?:${DIRECTOR_CHANGE_VERBS.filter(verb => !NOT_A_CORRECTION.has(verb)).join("|")})`;

/**
 * Change verbs that name one of the Editor's operations in other words: the Editor's reader reads the clause as that
 * operation ("tighten shot 2" as "shorten shot 2", "switch shots 2 and 3" as a swap, "reorder" as a move). Only words with
 * one reading on a cut: "drop the music" lowers it as often as it removes it, so "drop" claims nothing.
 */
export const DIRECTOR_EDIT_SYNONYMS: Readonly<Record<string, string>> = Object.freeze({ tighten: "shorten", reorder: "move", switch: "swap" });
/** The single-word change verbs, for readers that read a clause's first word. */
export const DIRECTOR_CHANGE_WORDS: readonly string[] = Object.freeze(DIRECTOR_CHANGE_VERBS.filter(verb => /^[a-z]+$/.test(verb)));

/*
 * "CUT" THE VERB ON A RECORD IS NOT THE CUT (review of the round 5 integration, 2026-11-28). "Can we cut the line about the
 * lake from the notes", "Cut the second paragraph of the story" were read as the Editor's cut and answered "This film has no
 * cut yet". The verb with an object, in a turn that names a planning or story record and never the cut as a noun, is a change
 * to that record; "the cut" as a noun, and "cut shot 3", stay the Editor's.
 */
const CUT_NOUN = /\b(?:the|this|that|my|our|your|a|final|rough|first|current|whole|editor['’]s|director['’]s)\s+cut\b|\bcut\s+(?:list|points?|lengths?)\b/i;
const CUT_VERB = /\bcut\s+(?:out\s+|away\s+)?(?:the|a|an|this|that|these|those|her|his|its|their|my|our|it|them|every|each|all)\b/i;
const PLANNING_OR_STORY = /\b(?:film\s+notes|notes|story|stories|drafts?|treatment|outline|brief|shot\s+lists?|pitch(?:es)?|places|props|cast|characters?)\b/i;
export function directorCutVerbOnRecord(text: string): boolean {
  return CUT_VERB.test(text) && !CUT_NOUN.test(text) && PLANNING_OR_STORY.test(text);
}
