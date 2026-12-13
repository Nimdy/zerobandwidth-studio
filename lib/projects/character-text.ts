import { CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH } from "./character-managed-reference-recipe";

/**
 * A CHARACTER'S OWN WORDS ARE REFUSED PAST THEIR LIMIT, NEVER CUT TO IT (#151).
 *
 * The character and look routes sliced a description to 2,000 characters and
 * a name to 80, and answered 200: a producer who pasted a 2,600-character
 * description saved its first 2,000 and was told nothing. The description
 * limit is the managed-reference composer's own -- every view composes the
 * description whole up to that length -- so the record and the composer keep
 * one number, and a longer one is refused with the limit named.
 *
 * Client-safe, so an editor can count against the same numbers.
 */
export const CHARACTER_NAME_MAX_CHARS = 80;
export const CHARACTER_DESCRIPTION_MAX_CHARS = CHARACTER_MANAGED_REFERENCE_SUBJECT_DESCRIPTION_MAX_LENGTH;

const count = (n: number) => n.toLocaleString("en-US");

/**
 * The refusal for a name or description over its limit, measured as it would
 * be stored (trimmed), or null when both fit. `what` names the record:
 * "character" or "look".
 */
export function characterTextError(
  fields: { readonly name?: unknown; readonly description?: unknown },
  what: "character" | "look" = "character",
): string | null {
  if (typeof fields.name === "string" && fields.name.trim().length > CHARACTER_NAME_MAX_CHARS) {
    return `The ${what} name is ${count(fields.name.trim().length)} characters; a name holds at most `
      + `${count(CHARACTER_NAME_MAX_CHARS)}. Shorten it and save again; nothing was saved.`;
  }
  if (typeof fields.description === "string" && fields.description.trim().length > CHARACTER_DESCRIPTION_MAX_CHARS) {
    return `The ${what} description is ${count(fields.description.trim().length)} characters; a description holds at most `
      + `${count(CHARACTER_DESCRIPTION_MAX_CHARS)}, the length every reference view reads whole. Shorten it and save again; nothing was saved.`;
  }
  return null;
}
