/**
 * WHAT STOPS THE ARTIST, AND WHAT IS ONLY A NOTE (owner, 2026-12-04, on a place held because its water was "holding a smooth
 * sheet": "a NEW user is going to think [what,] how did I break something"). The planner is asked again for every gate while it
 * writes. What is left after that was still held against the artist, with no way on but a rewrite, though a block could be
 * accepted with a reason. A note about WORDING no longer stops anyone: it stays on the version, under its details.
 *
 * A block always stops. So does a gate that is not about wording: the plan contradicts itself or its picture, or a name is in
 * words every picture carries, which the shot list refuses for good (RENDER-NAME, W22).
 */
const WORDING_NOTES: ReadonlySet<string> = new Set([
  "HANDS", "PHONE", "COPY", "HALO", "WARDROBE", "PERSON", "COLON", "NEG", "REF", "GRAIN", "MUSICWORD", "SIMILE", "IDENT", "META", "MASS-NOUN",
  "RING-AIR", "CRACKS", "NAME-CLASH", "S7", "S8", "W1", "W2", "W3", "W5", "W6", "W9",
]);

/** Whether a recorded finding holds its version back from being accepted in the conversation. */
export function planningFindingStops(entry: unknown): boolean {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const { severity, code } = entry as { severity?: unknown; code?: unknown };
  return severity === "block" || severity === "gate" && !WORDING_NOTES.has(String(code));
}

/** Whether a place's version was written from its location's picture: the place pass records the link as a finding. */
export const writtenFromPicture = (findings: readonly unknown[] | null | undefined): boolean => (findings ?? []).some((entry) => !!entry && typeof entry === "object" && (entry as { code?: unknown }).code === "LIBRARY-PLACE-LINK");
