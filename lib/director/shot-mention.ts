/**
 * HOW THE DIRECTOR SHOWS A SHOT TO THE ARTIST (2026-12-12). The Director names a Shot by its stored order key
 * (`Shot.index`): "@Shot N" and "Shot N" typed in its chat, the tag the panel prepends for the selected Shot, a picked
 * mention, its replies, its authority grammar ("authorize one Run for Shot N", a clip verdict on "Shot N's clip"), and
 * its recorded proposals (a motion test hashes `shotIndex`, a still review records `shotNumber`, a replayed or
 * reattached request is read again from its recorded words). Every other surface numbers a Shot by its place in the
 * film (`shot-number.ts`). On a film whose keys run 1..n (every build, and every reorder since 2026-12-12) the two are
 * the same number and nothing here shows anything new.
 *
 * On a film still keyed from 0, or with a gap a delete left, they differ: The Last Relay's first Shot is "Shot 1" on
 * the board and "@Shot 0" to the Director. Showing "@Shot 1" in the Director would invite the artist to type a number
 * the Director reads as another Shot, and reading typed numbers by place instead would reinterpret every recorded
 * conversation, verdict and proposal hash that names the key. So the Director keeps showing the number it reads, and
 * where the film numbers the Shot differently it says that number beside it, worded as the film's ("Shot 1 in the
 * film"), never as a mention. The picker also finds a Shot by its film number, and inserts the mention that resolves to
 * the Shot picked. Browser-safe and pure.
 */
import { shotNumber, type NumberedShot } from "@/lib/projects/shot-number";

/** "@Shot 0": the mention the Director resolves to this Shot (its stored key, as every Director reader reads it). */
export function directorShotMention(shot: Pick<NumberedShot, "index">): string {
  return `@Shot ${shot.index}`;
}

/** The Shot's number in the film when the Director's mention names it by another number; null when they agree. */
export function directorShotFilmNumber(shot: NumberedShot, shots: readonly NumberedShot[]): number | null {
  const number = shotNumber(shot, shots);
  return number === shot.index ? null : number;
}

/** "Shot 1 in the film", or null when the Director's number is already the film's. */
export function directorShotFilmWords(shot: NumberedShot, shots: readonly NumberedShot[]): string | null {
  const number = directorShotFilmNumber(shot, shots);
  return number === null ? null : `Shot ${number} in the film`;
}

/** The hover text that says why two numbers are shown, or null when there is one. */
export function directorShotNumbersTitle(shot: NumberedShot, shots: readonly NumberedShot[]): string | null {
  const number = directorShotFilmNumber(shot, shots);
  return number === null ? null
    : `The Director names this Shot ${directorShotMention(shot)}, its stored key, and reads typed Shot numbers the same way. The board and the Editor number it ${number}, its place in the film.`;
}

/** Whether the picker's typed query ("@1", "@spiral") finds this Shot: by the Director's number, the film's, or its label. */
export function directorShotPickerMatches(shot: NumberedShot & { readonly label: string }, shots: readonly NumberedShot[], query: string): boolean {
  const q = query.toLowerCase();
  return !q || String(shot.index).includes(q) || String(shotNumber(shot, shots)).includes(q) || shot.label.toLowerCase().includes(q);
}
