import BOARD_VOCABULARY from "./board-lint-vocabulary.json" with { type: "json" };
import PLANNING_VOCABULARY from "./planning/planning-vocabulary.json" with { type: "json" };
import type { CharacterCastFormV1 } from "./types";

/**
 * The one reader of a character's recorded cast form (`CharacterCastFormV1`),
 * for the PATCH route that records it and the passes that read it. A form is
 * what render text says in place of the name, so it is held to the same shape
 * the Director's presence reader holds it to: an indefinite noun phrase, short,
 * with no control characters.
 *
 * Pure and client-importable.
 */

export const CHARACTER_CAST_EMBODIMENTS: readonly CharacterCastFormV1["embodiment"][] = ["human", "drawn", "light-being", "other"];
export const CHARACTER_CAST_PRONOUNS: readonly CharacterCastFormV1["pronoun"][] = ["he", "she", "they", "it"];
export const CHARACTER_CAST_FORM_MAX_CHARS = 80;

export type CharacterCastFormParse =
  | { readonly ok: true; readonly value: CharacterCastFormV1 | null }
  | { readonly ok: false; readonly error: string };

/** `null` clears the record; anything else must be a whole, valid cast form. */
export function parseCharacterCastForm(value: unknown): CharacterCastFormParse {
  if (value === null) return { ok: true, value: null };
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "castForm must be an object { embodiment, form, pronoun } or null." };
  }
  const raw = value as Record<string, unknown>;
  if (!CHARACTER_CAST_EMBODIMENTS.includes(raw.embodiment as CharacterCastFormV1["embodiment"])) {
    return { ok: false, error: `castForm.embodiment must be one of ${CHARACTER_CAST_EMBODIMENTS.join(", ")}.` };
  }
  if (!CHARACTER_CAST_PRONOUNS.includes(raw.pronoun as CharacterCastFormV1["pronoun"])) {
    return { ok: false, error: `castForm.pronoun must be one of ${CHARACTER_CAST_PRONOUNS.join(", ")}.` };
  }
  if (typeof raw.form !== "string") return { ok: false, error: "castForm.form must be text such as \"a man\"." };
  const form = raw.form.trim().replace(/\s+/g, " ");
  if (form.length > CHARACTER_CAST_FORM_MAX_CHARS) {
    return { ok: false, error: `castForm.form is ${form.length} characters; the limit is ${CHARACTER_CAST_FORM_MAX_CHARS}.` };
  }
  if (/[\u0000-\u001f\u007f]/.test(form)) return { ok: false, error: "castForm.form contains a control character." };
  if (!/^(?:a|an)\s+\S/i.test(form)) {
    return { ok: false, error: "castForm.form must be an indefinite noun phrase such as \"a man\" or \"a small being of light\"." };
  }
  /*
   * WHAT SOMEONE IS, NEVER WHAT THEY WEAR. The form is composed into every
   * panel the character is in, so "a man in a black denim jacket" would carry
   * a wardrobe into render text without the artist's origin or confirmation
   * (D5; review 2026-09-24). Wardrobe enters only through the presence's edit.
   */
  const worn = wornWordsIn(form);
  if (worn.length > 0) {
    return { ok: false, error: `castForm.form describes clothing or appearance (${worn.join(", ")}). Say what the character is ("a man"); wardrobe is written on the Director's presence step.` };
  }
  return {
    ok: true,
    value: {
      embodiment: raw.embodiment as CharacterCastFormV1["embodiment"],
      form,
      pronoun: raw.pronoun as CharacterCastFormV1["pronoun"],
    },
  };
}

function wornWordsIn(text: string): string[] {
  const lower = text.toLowerCase();
  const bounded = (phrase: string) => new RegExp(`(?<![\\p{L}\\p{N}-])${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}-])`, "u");
  const exceptions = BOARD_VOCABULARY.appearance.exceptions.filter((phrase) => bounded(phrase).test(lower));
  return [...BOARD_VOCABULARY.appearance.words, ...PLANNING_VOCABULARY.bareSkin.words]
    .filter((word) => bounded(word).test(lower) && !exceptions.some((phrase) => phrase.includes(word)));
}

/** The words the reader refuses in a form, from the same vocabulary it checks with (the writer's instructions quote this). */
export function castFormForbiddenWords(): string[] {
  return [...new Set([...BOARD_VOCABULARY.appearance.words, ...PLANNING_VOCABULARY.bareSkin.words])];
}

/** What the writer is told a form is, stated as the reader holds it. One source for the prompt and the agreement test. */
export function castFormWriterRule(): string {
  return `castForm.form says only what the character IS: a short unnamed noun phrase such as "a woman", "an old fisherman" or "a small fox", at most ${CHARACTER_CAST_FORM_MAX_CHARS} characters, with no clothing, hair, body, skin or other appearance. The form is refused if it contains any of these words: ${castFormForbiddenWords().join(", ")}. Put appearance and clothing in the character's design, never in form. The form suits the embodiment, not the design.`;
}

/**
 * For the story parse only: a form refused ONLY for clothing or appearance is split into the head noun phrase (re-read by
 * the unchanged reader) and the whole phrase to keep in the character's design. Returns null when it cannot be split into
 * a valid head; the caller then refuses as before.
 */
export function splitCastFormAppearance(raw: { embodiment: unknown; form: unknown; pronoun: unknown }): { form: { embodiment: unknown; form: string; pronoun: unknown }; moved: string } | null {
  if (typeof raw.form !== "string") return null;
  const full = raw.form.trim().replace(/\s+/g, " ");
  if (wornWordsIn(full).length === 0) return null;
  const at = full.search(/\s*,\s*|\s+(?:with|in|wearing|dressed|whose|who|having)\b/i);
  let head = at > 0 ? full.slice(0, at).trim() : full;
  /* A worn word can only be dropped as a modifier ("a barefoot girl"); one that ends the phrase is the noun itself. */
  const headWords = wornWordsIn(head);
  if (headWords.some((word) => head.toLowerCase().endsWith(word))) return null;
  for (const word of headWords) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    head = head.replace(new RegExp(`(?<![\\p{L}\\p{N}-])${escaped}(?![\\p{L}\\p{N}-])\\s*`, "giu"), "").trim();
  }
  head = head.replace(/\s+/g, " ");
  if (head === full) return null;
  const reread = parseCharacterCastForm({ ...raw, form: head });
  if (!reread.ok || !reread.value) return null;
  return { form: { ...raw, form: reread.value.form }, moved: full };
}
