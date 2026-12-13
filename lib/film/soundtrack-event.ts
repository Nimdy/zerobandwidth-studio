/**
 * THE SOUNDTRACK'S RECEIPT EVENT, AND NOTHING ELSE (a leaf: no imports).
 *
 * The LTX settlement checkpoint (lib/receipts/ltx-reference.ts) must know this
 * key, and it sits in the GPU worker's import graph. `soundtrack-model.ts` is
 * Film mode's whole view model (placement, needle wording, the verdict line),
 * and in development an edit there would supersede a running render
 * (tests/lab-flight-worker-closure.test.mjs), so the worker reads the key from
 * here and the model re-exports it, as arrival-event.ts does for the Arrival
 * Map (review, 2026-09-27).
 */

/** The receipt event the CPU soundtrack runner appends to a clip Run's `measurements` link. */
export const FILM_SOUNDTRACK_EVENT_KEY = "measurements:soundtrack:v1";
export const FILM_SOUNDTRACK_INSTRUMENT = Object.freeze({ id: "av-sync", version: "1" });
/** The measurement names in that event (never "motionProfile" or another reader's name). */
export const FILM_SOUNDTRACK_CLIP_MEASUREMENT = "soundtrackClip";
export const FILM_SOUNDTRACK_SPECTROGRAM_MEASUREMENT = "soundtrackSpectrogram";
