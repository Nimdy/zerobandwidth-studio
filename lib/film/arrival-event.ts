/**
 * THE ARRIVAL MAP'S RECEIPT EVENT, AND NOTHING ELSE (a leaf: no imports).
 *
 * The LTX settlement checkpoint (lib/receipts/ltx-reference.ts) must know this
 * key, and it sits in the GPU worker's import graph. `arrival-model.ts`
 * evaluates executed graphs with lib/lab/viz's graph maths, and an edit there
 * would supersede a running render in development
 * (tests/lab-flight-worker-closure.test.mjs), so the worker reads the key from
 * here and the model re-exports it.
 */

/** The receipt event the CPU runner appends to a bridge's clip Run. */
export const FILM_ARRIVAL_EVENT_KEY = "measurements:arrival:v1";
export const FILM_ARRIVAL_INSTRUMENT = Object.freeze({ id: "arrival-map", version: "1" });
/** The measurement's name in that event (no other reader's name). */
export const FILM_ARRIVAL_MEASUREMENT = "arrivalMap";
