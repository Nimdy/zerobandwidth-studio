/**
 * WHO A TRAIN PAGE IS ABOUT, IN ITS OWN WORDS (Training Studio §5.1, §5.2;
 * issue #181). Client-safe and pure.
 *
 * `subjectWords` turns a library character's recorded pronoun into the words
 * every Train sentence uses, so a page about Zero never says "her" and a page
 * about a being of light never says "him".
 *
 * `subjectBar` is the bar an adapter of THIS subject has to beat, as far as
 * anything has measured it. Each bar is a recorded result about ONE subject
 * and is keyed by that subject's library id, never offered to another: the
 * before reel of MEASURED_REFERENCE §8ch put Bandwidth in (8 of 8) and is her
 * bar only; §8cg edited the two wisps into LTX frames, close and wide, and is
 * theirs; nothing has drawn Zero with LTX, so he has no bar and no measured
 * tag. A character added later has none either, and its Brief says so rather
 * than borrowing someone else's numbers.
 */

export interface SubjectWords {
  /** she, he, it, they */
  readonly subject: string;
  /** her, him, it, them */
  readonly object: string;
  /** her, his, its, their */
  readonly possessive: string;
  /** Her, His, Its, Their */
  readonly Possessive: string;
}

export function subjectWords(pronoun: string | null | undefined): SubjectWords {
  const subject = pronoun === "she" || pronoun === "he" || pronoun === "it" ? pronoun : "they";
  const object = subject === "she" ? "her" : subject === "he" ? "him" : subject === "it" ? "it" : "them";
  const possessive = subject === "she" ? "her" : subject === "he" ? "his" : subject === "it" ? "its" : "their";
  return Object.freeze({ subject, object, possessive, Possessive: `${possessive[0].toUpperCase()}${possessive.slice(1)}` });
}

/**
 * Why the Train pages ask what a subject is, beside a trigger that already names it (owner, 2026-11-12: "this is
 * confusing because we already have set hband as the trigger why are we setting more"). The trigger is the set's word
 * for the LoRA; the cast form is the character's record that the rest of the Studio writes with
 * (lib/projects/character-cast-form.ts; the Director composes the form where a name would mean nothing to the model).
 */
export function castFormWhy(name: string, trigger: string | null | undefined): string {
  const word = trigger?.trim() ? `"${trigger.trim()}"` : "The trigger";
  return `Not the trigger. ${word} is the made-up word ${name}'s LoRA learns. This says what ${name} is, for the rest of the Studio: picture words say the form ("the woman") because the model does not know the name, the pronoun is used only in a sentence about ${name} alone, and a caption that says the form where the trigger belongs is flagged. It is saved on ${name}'s character, not on this set.`;
}

export interface SubjectBar {
  /** "measured": a recorded result about this subject, with its source; "none": nothing has measured one. */
  readonly kind: "measured" | "none";
  /** The home card's line while the subject has no set. */
  readonly home: string;
  /** The Brief's bar, one paragraph. */
  readonly bar: string;
  /** Where the measurement is recorded, or null. */
  readonly source: string | null;
  /** Why this subject's before reel may not look like the artist's own takes, when that was measured for it; else null. */
  readonly why: string | null;
}

/** The library ids the recorded bars were measured on (GET /api/characters on the Spark, 2026-09-28). */
export const BAR_SUBJECTS = Object.freeze({
  bandwidth: "1ccb94f6-38ce-413e-b65c-d61b46248e0a",
  zero: "253f5c0b-acdb-4a2c-9081-824fa66375db",
  zeroWisp: "0183dc5b-ec49-4a24-a8cf-4f24eee38f23",
  bandwidthWisp: "2a0e566d-a6c1-49d0-940b-3e16f361cde7",
});

const EYE_ONLY = "Judged by eye only: no instrument here can score a faceless being.";

const BARS: Readonly<Record<string, SubjectBar>> = Object.freeze({
  [BAR_SUBJECTS.bandwidth]: Object.freeze({
    kind: "measured" as const,
    home: "before reel: the edit put her in 8 of 8, klein repaints the world, outfit 4 of 8 (§8ch)",
    bar: "Keep her (the edit does, 8 of 8) · keep LTX's own look and light (naming each world's light gets close; klein still repaints the world) · keep her outfit (the edit kept the stranger's in 4 of 8) · keep her face when it is small and wide (the edit loses it).",
    source: "MEASURED_REFERENCE §8ch and its named-light follow-up (2026-09-28): Bandwidth's before reel, 24 Runs and 4",
    why: "Why the before reel may not look like your matrix take: same engine, same route; the words changed. Your matrix take used your words; the reel used a plain measurement template, and one generic light sentence in the edit (naming each world's light fixed most of the pasted look). The Studio makes the test scenes yours.",
  }),
  [BAR_SUBJECTS.zeroWisp]: Object.freeze({
    kind: "measured" as const,
    home: "edit-in works close, not wide (§8cg)",
    bar: `The edit-in route put Zero Wisp into a close LTX frame 4 of 4 (with the preset's "person"); wide, it added a giant wisp beside the man in 3 of 4 instead of replacing him. No words-only before reel yet. ${EYE_ONLY}`,
    source: "MEASURED_REFERENCE §8cg (2026-09-28): Zero Wisp edited into LTX frames, close and wide, 8 Runs",
    why: null,
  }),
  [BAR_SUBJECTS.bandwidthWisp]: Object.freeze({
    kind: "measured" as const,
    home: "a wide edit-in drew it human legs 4 of 4 (§8cg)",
    bar: `The edit-in route put Bandwidth Wisp into a close LTX frame 4 of 4 (with the preset's "person"; "being of light" kept the man in 2 of 4); wide, it drew full human legs 4 of 4 and replaced the man in 1 of 4. No words-only before reel yet. ${EYE_ONLY}`,
    source: "MEASURED_REFERENCE §8cg (2026-09-28): Bandwidth Wisp edited into LTX frames, close and wide, 8 Runs",
    why: null,
  }),
});

export function subjectBar(subject: { readonly id: string; readonly name: string; readonly castForm?: { readonly embodiment?: string; readonly pronoun?: string } | null }): SubjectBar {
  const recorded = BARS[subject.id];
  if (recorded) return recorded;
  const words = subjectWords(subject.castForm?.pronoun);
  const faceless = subject.castForm?.embodiment === "light-being";
  if (subject.id === BAR_SUBJECTS.zero) {
    return Object.freeze({
      kind: "none",
      home: `LTX has never drawn ${words.object}`,
      bar: `LTX has never drawn ${words.object}: no before reel yet, so there is no bar to beat. Pin the words-only takes when there are some; the bar is what today's route does with them.`,
      source: null,
      why: null,
    });
  }
  return Object.freeze({
    kind: "none",
    home: "no before reel measured",
    bar: `No bar is recorded for ${subject.name}: no before reel of ${words.object} has been measured. Pin the words-only takes to make one${faceless ? `, and judge it by eye (${EYE_ONLY.replace(/^Judged by eye only: /, "").replace(/\.$/, "")})` : ""}.`,
    source: null,
    why: null,
  });
}
