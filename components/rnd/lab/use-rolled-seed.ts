"use client";

import { useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";

/**
 * A LAB FORM'S STARTING SEED, SHOWN ONLY ONCE THE PAGE HAS HYDRATED.
 *
 * Every Lab form starts on a fresh random seed, and each tab is rendered on
 * the server first. Rolled in `useState(() => randomLabSeed())`, the seed was
 * rolled twice, once in the server's HTML and once in the browser's first
 * render, and the two never agreed. Image → Video, Text → Video and Image print
 * their seeds in the Preview submission, and Ladders prints its extra seeds,
 * so React found a different text node where it hydrated and threw #418
 * (args[]=text) on every load of those tabs (2026-09-27). Video → Video and
 * Prompt only put theirs in the Seed box's `value`, which React re-sets
 * without a word, so the server's number was on the page until it did.
 *
 * So the value is rolled when the form mounts, as before, but reads as `null`
 * wherever the markup has to be the server's: in the server render and in the
 * render that hydrates it. React then renders again with the browser's own
 * roll, the one Render sends. A form mounted after hydration (another tab
 * chosen) sees its value at once. `null` is in the type, so a new place that
 * prints a seed cannot forget the server render.
 *
 * tests/lab-hydration-markup.test.mjs renders every Lab tab's server and
 * hydrating pass with different random numbers and requires the same markup.
 */

const NO_SUBSCRIPTION = () => () => {};
const IN_THE_BROWSER = () => true;
const ON_THE_SERVER = () => false;

/** False in the server render and the render that hydrates it; true after, and at once in a tree mounted later. */
export function useHydrated(): boolean {
  return useSyncExternalStore(NO_SUBSCRIPTION, IN_THE_BROWSER, ON_THE_SERVER);
}

/**
 * The state `roll()` starts, as `useState(roll)` holds it, read as `null` until
 * the page has hydrated. The setter always updates the rolled state, so an
 * updater never sees the `null`.
 */
export function useRolledSeed<T>(roll: () => T): [T | null, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(roll);
  return [useHydrated() ? value : null, setValue];
}
