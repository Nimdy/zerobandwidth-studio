/**
 * A SHOT'S NUMBER, AS THE ARTIST READS IT: its 1-based place in the film's play order.
 *
 * `Shot.index` is the ORDER KEY, not the number. Building has always written it 1-based (`addShot`: the highest index
 * plus one), but until 2026-12-12 every reorder writer wrote it 0-based (the timeline drag, a scene reorder, the undo,
 * the song-slot remap, an accepted shot-order proposal), and a deleted Shot leaves a gap. So the stored value on an
 * existing project may start at 0, start at 1, or skip numbers, and those projects are never rewritten to fix it: the
 * key still sorts correctly, which is all it is for.
 *
 * The board and the Editor already numbered Shots by their place ("01" is the first Shot that plays, whatever its
 * stored key); every other surface that showed `Shot.index` itself said "Shot 0" or "00" on a reordered project and
 * skipped a number after a delete. Every surface that SHOWS a Shot's number reads it here, so all of them agree.
 *
 * Not the Director: its chat, its "@Shot N" mentions, its authority grammar and its recorded proposals (a motion test's
 * hashed `shotIndex`, a still review's `shotNumber`) still name a Shot by its stored key, and the words that hand a
 * Shot to the Director ("Revise with Director") say that key too, so what is typed there resolves as before. Moving the
 * Director onto this number would reinterpret recorded conversations and authority, a migration of its own. On every
 * project whose keys run 1..n (each build, and each reorder since 2026-12-12) the two are the same number. Where they
 * differ, the Director panel shows its mention and says this number beside it, as the film's ("@Shot 0 · … · Shot 1 in
 * the film"), and its picker finds a Shot by either (`lib/director/shot-mention.ts`).
 *
 * Ties (two Shots with one key, which no writer makes on purpose) keep the record's array order, exactly as every
 * `[...shots].sort((a, b) => a.index - b.index)` in the Studio orders them. Browser-safe and pure.
 */

export interface NumberedShot {
  readonly id: string;
  readonly index: number;
}

/** Every Shot's number, by id: its 1-based place in play order. */
export function shotNumbers(shots: readonly NumberedShot[]): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>();
  [...shots].sort((a, b) => a.index - b.index).forEach((shot, at) => numbers.set(shot.id, at + 1));
  return numbers;
}

/**
 * One Shot's number among `shots` (the film it plays in). A Shot that is not among them (one in the "Out of the film"
 * bin) has no place in the film; it is shown by its last stored key, as it always was.
 */
export function shotNumber(shot: NumberedShot, shots: readonly NumberedShot[]): number {
  return shotNumbers(shots).get(shot.id) ?? shot.index;
}

/** "07": the two-digit form the board, the Editor and the filmstrip print. */
export function shotNumberLabel(number: number): string {
  return String(number).padStart(2, "0");
}
