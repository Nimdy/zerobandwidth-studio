/**
 * THE WORDS OF A FILM OUTFIT, one rule for every door that writes or draws one (the film-wide outfit, an outfit at a
 * place, the Director's suggestion, the preview). The garments only, on one line: a name in a picture's words is drawn
 * as printed lettering, and a second line is a second instruction.
 */
export const MAX_OUTFIT_CHARACTERS = 400;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `name` as a whole word, in any case, in any script. */
export function namesWord(text: string, name: string | null | undefined): boolean {
  const word = name?.trim();
  return !!word && new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, "iu").test(text);
}

/** Why these garments cannot be a film outfit, or null. `text` is already trimmed. */
export function filmOutfitTextRefusal(text: string, name: string | null | undefined): string | null {
  if (!text || text.length > MAX_OUTFIT_CHARACTERS || /[\r\n]/.test(text)) return `Describe the outfit in one line of at most ${MAX_OUTFIT_CHARACTERS} characters.`;
  if (namesWord(text, name)) return `Describe only the clothes: a name in a picture's words is drawn as printed lettering, so "${name!.trim()}" cannot be part of the outfit.`;
  return null;
}

/** The garments of a Canvas look or a suggestion, tidied of empty list items and end punctuation. */
export const tidyGarments = (text: string) => text.replace(/(?:\s*,\s*)+/g, ", ").replace(/^[\s,;.]+|[\s,;.]+$/g, "");

const SEASON = /\b(spring|summer|autumn|fall|winter)\b/i;
/**
 * THE SEASON A PLACE OF THE FILM IS IN, when its own words say one: its name first, then its line, its palette group and
 * the story told there (the owner's film names a season per place: "Spring · Fjord of Sildal"). Null when none says.
 */
export function filmPlaceSeason(texts: readonly (string | null | undefined)[]): string | null {
  for (const text of texts) {
    const found = text?.match(SEASON)?.[1];
    if (found) { const word = found.toLowerCase() === "fall" ? "autumn" : found.toLowerCase(); return word.charAt(0).toUpperCase() + word.slice(1); }
  }
  return null;
}

/** A place's row label and the name its Canvas Look is saved under: "Spring · Fjord of Sildal", or the name alone. */
export const filmPlaceOutfitLabel = (season: string | null, name: string) => season && !SEASON.test(name) ? `${season} · ${name}` : name;
