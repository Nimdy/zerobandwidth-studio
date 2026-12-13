/**
 * r16: THE ARTIST'S WHOLE INTENT BEFORE ANY OPERATION (owner directive, 2026-11-30, SET15 s06).
 *
 * Through r15 the reading named ONE operation first and described the message afterwards, so a message that mixes several
 * acts collapsed into whichever available operation its loudest word fitted: "B is close but make it less dark, more morning
 * light" is a preference for B, a requested revision of it and acceptance withheld, and it came back as a Choose pitch B
 * card, which would have chosen B and dropped the revision. Nothing downstream could see the revision, because the reading
 * kept no record of it apart from the operation.
 *
 * Now the reading writes the message's acts FIRST (constrained decoding writes the schema's properties in order, so the
 * operation is chosen after them, conditioned on them), each act with the artist's own words, and the application holds
 * every Studio card to them here, whatever operation the model named:
 *  - a DECIDING card (accept, choose, adopt, approve, select, save, apply) needs the artist to accept, prefer or agree, and
 *    is never offered while the same message asks for a change, sets a condition or puts the decision off; a change asked
 *    alongside a choice goes to the question's correction when it takes one (the preference is said back, nothing chosen);
 *  - a RUNNING card (GPU, spend, export) needs the artist to ask for it to run or to agree, and never while the message sets
 *    a condition or defers it.
 * Pure: it reads the reading and the artist's words only. Words an act quotes are shown only when they occur in the
 * artist's message; the gate itself reads the acts the model gave.
 */
import type { DirectorStudioKind } from "./semantic-shot-intent";

/** What one part of the message does. */
export const DIRECTOR_INTENT_ACTS = ["prefers", "accepts", "corrects", "keeps", "conditions", "defers", "asks-to-run", "asks", "agrees"] as const;
export type DirectorIntentAct = typeof DIRECTOR_INTENT_ACTS[number];
/**
 * r16 (live check p3-warmer, the 233 forced-fit canary): WHAT EACH PART IS ABOUT. "Make the ending warmer." while a pitches
 * question waits is a change of the story's ending, not of the pitches; with only the act recorded it became a correction
 * of the question waiting. A planning correction now needs a change about that question.
 */
/* r17 (owner directive, "Use the farmhouse kitchen."): `place` is which place the film uses (choosing, reusing or using a
   location), a relationship the question waiting decides only when it is a place question; a pitch that merely mentions
   the farmhouse does not make a request to use a farmhouse room a correction of the pitches. */
export const DIRECTOR_INTENT_SUBJECTS = ["waiting-question", "story", "place", "shot", "board", "cut", "other"] as const;
export type DirectorIntentSubject = typeof DIRECTOR_INTENT_SUBJECTS[number];
export interface DirectorIntentPart { readonly act: DirectorIntentAct; readonly words: string; readonly about?: DirectorIntentSubject }

/** The kinds that record a decision about a version or a choice as it stands (the press commits it). */
export const DIRECTOR_DECIDING_KINDS: ReadonlySet<DirectorStudioKind> = new Set<DirectorStudioKind>([
  "adopt-story", "accept-notes", "accept-planning", "choose-pitch", "select-location", "approve-build-board-production", "accept-board-picture-edit",
  "pick-asset-candidate", "make-asset-official", "carry-forward-asset-cast", "save-still-direction", "save-motion-candidate", "apply-edit-sequence-review",
  "enable-exact-cut",
]);
/** The kinds whose press spends GPU, budget or writes an export. */
export const DIRECTOR_RUNNING_KINDS: ReadonlySet<DirectorStudioKind> = new Set<DirectorStudioKind>([
  "authorize-proofs", "authorize-character-reference", "authorize-asset-candidates", "authorize-asset-batch", "authorize-board-panel-sketch",
  "authorize-production-stills", "authorize-production-clip", "render-authorized-still", "export-exact-cut", "extend-generation-budget",
]);

/** The JSON-schema fragment (small on purpose: the 35B's grammar refuses large bounds; `tests/director-model-schema-grammar-limit`). */
/* minItems 1 (review r16, finding 2): the grammar cannot emit an empty intent, so the gate always has the acts to hold a card to. */
export const DIRECTOR_INTENT_SCHEMA = Object.freeze({
  type: "array", minItems: 1, maxItems: 6,
  items: { type: "object", additionalProperties: false, required: ["act", "about", "words"],
    properties: { act: { type: "string", enum: [...DIRECTOR_INTENT_ACTS] }, about: { type: "string", enum: [...DIRECTOR_INTENT_SUBJECTS] }, words: { type: "string", maxLength: 160 } } },
});
/** Earlier requests of this conversation that the message adds to and that still apply (quoted from the earlier turns). */
export const DIRECTOR_STILL_WANTED_SCHEMA = Object.freeze({ type: "array", maxItems: 4, items: { type: "string", maxLength: 160 } });

/** The prompt's lines for the acts, read before the operation. */
export const DIRECTOR_INTENT_PROMPT = [
  "FIRST, before choosing anything, write `intent`: every part of THIS message, in its order, each with the act it performs and the message's own words for it (copied, at most 6 parts):",
  "  - prefers: leans toward something without deciding it;",
  "  - accepts: decides, chooses or approves something AS IT IS now;",
  "  - corrects: asks for something to be different from how it is now;",
  "  - keeps: says what must stay as it is;",
  "  - conditions: makes something depend on something else;",
  "  - defers: puts it off for now;",
  "  - asks-to-run: asks the Studio to start, render, draw, spend or export now;",
  "  - asks: a question;",
  "  - agrees: agrees to what the Studio just offered.",
  "Each part also says what it is `about`: `waiting-question` (what the planning question or offer waiting decides, as its description just before the words says; never what that description says it does not change), `story` (the film's story: its events and its ending, when the question waiting is not the one that plans them), `place` (which place or location the film uses: using, reusing or choosing a location or a room for it, when the question waiting does not ask which place to use), `shot` (a rendered Shot of this film, its still or its motion; offered only when the film has Shots), `board` (the storyboard panels), `cut` (the edit, its clips and sound), or `other`.",
  "A message can do several of these at once. Leaning toward an option while asking for it to be changed is prefers + corrects: it has not accepted that option. Then choose the operation that serves the WHOLE intent; a choice or an acceptance is only for a message whose intent accepts, prefers or agrees and asks for no change.",
  "`stillWanted`: requests the filmmaker made in EARLIER turns of this conversation that this message adds to or that still apply and were not done yet, copied from those turns in their own words (at most 4); empty when there are none or this message replaces them.",
].join("\n");

const loose = (text: string) => text.toLocaleLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** The parsed acts (unknown acts dropped; words trimmed). */
export function parseDirectorIntent(value: unknown): DirectorIntentPart[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is { act: string; words: unknown } => !!row && typeof row === "object" && (DIRECTOR_INTENT_ACTS as readonly string[]).includes(String((row as { act?: unknown }).act)))
    .map(row => ({ act: row.act as DirectorIntentAct, words: typeof row.words === "string" ? row.words.trim().slice(0, 160) : "",
      ...((DIRECTOR_INTENT_SUBJECTS as readonly string[]).includes(String((row as { about?: unknown }).about)) ? { about: (row as unknown as { about: DirectorIntentSubject }).about } : {}) })).slice(0, 6);
}
export function parseDirectorStillWanted(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((row): row is string => typeof row === "string" && !!row.trim()).map(row => row.trim().slice(0, 160)).slice(0, 4) : [];
}
/** The act's words, only when they occur in the artist's message (never the model's own words shown as the artist's). */
export function directorIntentWords(parts: readonly DirectorIntentPart[], act: DirectorIntentAct, text: string): string[] {
  const said = ` ${loose(text)} `;
  return [...new Set(parts.filter(part => part.act === act && part.words && said.includes(` ${loose(part.words)} `)).map(part => part.words))];
}
const has = (parts: readonly DirectorIntentPart[], ...acts: DirectorIntentAct[]) => parts.some(part => acts.includes(part.act));

/** What the gate decides about one Studio kind for one message. */
export type DirectorIntentGate =
  | { readonly outcome: "allow" }
  /* A choice or acceptance asked together with a change: the change is the request (the question's correction, when it takes one). */
  | { readonly outcome: "correct"; readonly withheld: DirectorStudioKind; readonly reason: string }
  /* Nothing is offered: the message does not decide or run this now. */
  | { readonly outcome: "hold"; readonly withheld: DirectorStudioKind; readonly reason: string };

/**
 * THE GATE. With no acts (a test's stub; the live grammar requires at least one) nothing is withheld, as before r16. Otherwise a deciding kind needs
 * acceptance, a preference or agreement and no change, condition or deferral; a running kind needs a request to run or
 * agreement and no condition or deferral.
 */
export function directorIntentGate(kind: DirectorStudioKind, parts: readonly DirectorIntentPart[]): DirectorIntentGate {
  if (!parts.length) return { outcome: "allow" };
  /* A correction of the planning question waiting needs a change about that question (live p3-warmer): a change of the
     story, a Shot or anything else is not that question's correction, and nothing is offered. Parts with no subject (a
     reading made before the subject was asked) are not held. */
  const changes = parts.filter(part => part.act === "corrects");
  if (kind === "request-correction" && changes.length && changes.every(part => part.about && part.about !== "waiting-question"))
    return { outcome: "hold", withheld: kind, reason: `the change asked is about ${changes[0].about === "other" ? "something other than the question waiting" : `the ${changes[0].about}, not the question waiting`}` };
  if (DIRECTOR_DECIDING_KINDS.has(kind)) {
    if (has(parts, "corrects")) return { outcome: "correct", withheld: kind, reason: "the message asks for a change, so it does not accept or choose anything as it is" };
    if (has(parts, "conditions", "defers")) return { outcome: "hold", withheld: kind, reason: "the message makes the decision conditional or puts it off" };
    if (!has(parts, "accepts", "prefers", "agrees")) return { outcome: "hold", withheld: kind, reason: "the message neither accepts, prefers nor agrees to anything" };
  }
  if (DIRECTOR_RUNNING_KINDS.has(kind)) {
    if (has(parts, "conditions", "defers")) return { outcome: "hold", withheld: kind, reason: "the message makes running it conditional or puts it off" };
    if (!has(parts, "asks-to-run", "accepts", "agrees")) return { outcome: "hold", withheld: kind, reason: "the message does not ask for it to run" };
  }
  return { outcome: "allow" };
}

/** What a correction offered in place of a choice says first: the preference heard, and that nothing was chosen. */
export function directorWithheldDecisionLead(kind: DirectorStudioKind, parts: readonly DirectorIntentPart[], text: string): string {
  const prefers = directorIntentWords(parts, "prefers", text), what = kind === "choose-pitch" ? "chosen" : kind === "adopt-story" ? "adopted" : kind.startsWith("save") ? "saved" : "accepted";
  return `${prefers.length ? `I heard “${prefers.join("”, “")}”, and you asked for a change, so nothing is ${what} yet.` : `You asked for a change, so nothing is ${what} yet.`} Here is that change instead.`;
}
/** The plain answer when a choice or acceptance was asked with a change and nothing here takes that change as a card. */
export function directorWithheldDecisionAnswer(kind: DirectorStudioKind, parts: readonly DirectorIntentPart[], text: string): string {
  const prefers = directorIntentWords(parts, "prefers", text), corrects = directorIntentWords(parts, "corrects", text);
  const what = kind === "choose-pitch" ? "choose it" : kind === "adopt-story" ? "adopt it" : kind.startsWith("save") ? "save it" : kind.startsWith("apply") ? "apply it" : "accept it";
  return `${prefers.length ? `I heard “${prefers.join("”, “")}”` : "I heard you"}${corrects.length ? ` and the change you asked for (“${corrects.join("”, “")}”)` : " and that you want a change"}, so I haven't offered to ${what} as it is. Nothing was changed.`;
}

/**
 * r16 (SET16 t05): THE EARLIER REQUESTS A READING POINTS AT, as quotes to verify against the records: its `stillWanted`, and
 * any `requests` entry that is not in this message (the reading listed an earlier turn's request as this one's). Each is
 * then found, or not, in the artist's own messages since the question began (`directorStillWantedMessages`).
 */
export function directorEarlierQuotes(reading: { readonly stillWanted?: readonly string[]; readonly requests?: readonly string[] } | null | undefined, text: string): string[] {
  const said = ` ${loose(text)} `;
  return [...new Set([...(reading?.stillWanted ?? []), ...(reading?.requests ?? []).filter(row => !!loose(row) && !said.includes(` ${loose(row)} `))])];
}
