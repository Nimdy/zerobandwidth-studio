/**
 * A take's poster sprite, by cell (client-safe): nine cells, cell k showing frame round(k·(N−1)/8),
 * exactly as lib/lab/lab-poster-server.ts draws them (held equal by tests/training-caption-writer.test.mjs).
 * Train's Add sheet picks frames by these cells, so the frame it adds is the frame the cell showed.
 */
export const LAB_POSTER_CELL_COUNT = 9;

export function labPosterCellFrame(cell: number, frames: number): number {
  const last = Math.max(0, Math.floor(frames) - 1);
  return Math.round((cell * last) / (LAB_POSTER_CELL_COUNT - 1));
}
