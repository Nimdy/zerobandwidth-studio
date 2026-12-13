/**
 * MARK A CARD IN FLIGHT BEFORE THE ROUND TRIP, NOT AFTER.
 *
 * The playground's Render and Animate buttons disabled themselves by reading an
 * `inFlight` map, and that map was written AFTER `await renderStyleDemo(id)`
 * resolved. A clip admission takes long enough for a second click to land, so
 * the button stayed live for the whole request and a producer who pressed twice
 * queued two clips. Measured 2026-09-01: two Cel Animation clips, about seven
 * minutes each, one of them a duplicate somebody then had to kill.
 *
 * The server refuses the second one now (`admitStyleDemo` reads the job ledger),
 * so this is the lesser half of the fix -- but a control that disables itself
 * only after the work it started has been accepted is racy by construction, and
 * any lag, a second tab or a slow network gets through it again.
 *
 * So: mark first, then call. A failed call clears the mark, because a card
 * left "rendering" after a 409 would need a reload to recover. A successful call
 * leaves it -- the poller owns the mark from then on, and clears it when the Run
 * settles.
 *
 * Pure and dependency-free so it can be tested without React: the property
 * that matters is ORDER, and order is what the test asserts.
 */
export type StyleLane = "preview" | "demo";

export interface StyleLaneFlight {
  /** Show this card as busy on `lane`. */
  mark(id: string, lane: StyleLane): void;
  /** Show this card as idle again. */
  clear(id: string): void;
}

export async function startStyleLane<T>(
  flight: StyleLaneFlight,
  id: string,
  lane: StyleLane,
  call: () => Promise<T>,
): Promise<T> {
  flight.mark(id, lane);
  try {
    return await call();
  } catch (error) {
    flight.clear(id);
    throw error;
  }
}
