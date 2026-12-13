/**
 * THE TRAIN TAB'S ADDRESS (Training Studio §4, issue #181). Client-safe and
 * pure.
 *
 *   /rnd?tab=train&subject=<characterId>&stop=brief|set|run|judge|use&run=<runId>&step=<n>&cell=<i>
 *
 * Only the tab's own keys; anything malformed is dropped, never guessed.
 */

export const TRAIN_STOPS = ["brief", "set", "run", "judge", "use"] as const;
export type TrainStop = (typeof TRAIN_STOPS)[number];

export interface TrainLink {
  readonly subject: string | null;
  readonly stop: TrainStop | null;
  readonly run: string | null;
  readonly step: number | null;
  readonly cell: number | null;
}

export const EMPTY_TRAIN_LINK: TrainLink = Object.freeze({ subject: null, stop: null, run: null, step: null, cell: null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function first(value: unknown): string | null {
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === "string" && text.length > 0 ? text : null;
}

function count(value: unknown, max: number): number | null {
  const text = first(value);
  if (text === null || !/^\d{1,7}$/.test(text)) return null;
  const n = Number(text);
  return n <= max ? n : null;
}

export function parseTrainLink(params: Record<string, unknown>): TrainLink {
  const subject = first(params.subject);
  const stop = first(params.stop);
  const run = first(params.run);
  return Object.freeze({
    subject: subject && UUID.test(subject) ? subject : null,
    stop: stop && (TRAIN_STOPS as readonly string[]).includes(stop) ? stop as TrainStop : null,
    run: run && UUID.test(run) ? run : null,
    step: count(params.step, 1_000_000),
    cell: count(params.cell, 64),
  });
}

export function trainHref(link: Partial<TrainLink>): string {
  const params = new URLSearchParams({ tab: "train" });
  if (link.subject) params.set("subject", link.subject);
  if (link.stop) params.set("stop", link.stop);
  if (link.run) params.set("run", link.run);
  if (typeof link.step === "number") params.set("step", String(link.step));
  if (typeof link.cell === "number") params.set("cell", String(link.cell));
  return `/rnd?${params.toString()}`;
}

/**
 * WHICH SET IS IN HAND (2026-11-15). An explicit choice wins. Otherwise the set being prepared next: the newest edit,
 * when it is not the Run's own, was edited after the Run was made, and has no run of its own yet (Bandwidth's round-2
 * set hid behind the last trained set's, so Plan showed the old trigger). Otherwise the Run opens its own set, as
 * before, and with no Run, the newest set. `sets` is newest edit first, as the index lists them.
 */
export function trainingSetInHand(input: {
  readonly sets: readonly { readonly setId: string; readonly updatedAt: string }[];
  readonly chosenSetId: string | null;
  readonly run: { readonly setId: string; readonly createdAt: string } | null;
  /** Sets a training run has used: a trained set is a Run's, not the one being prepared. */
  readonly trainedSetIds: ReadonlySet<string>;
}): string | null {
  const { sets, chosenSetId, run, trainedSetIds } = input;
  const chosen = sets.find((entry) => entry.setId === chosenSetId);
  if (chosen) return chosen.setId;
  const runSet = run ? sets.find((entry) => entry.setId === run.setId) ?? null : null;
  const newest = sets[0] ?? null;
  if (run && newest && newest.setId !== runSet?.setId && newest.updatedAt > run.createdAt && !trainedSetIds.has(newest.setId)) return newest.setId;
  return runSet?.setId ?? newest?.setId ?? null;
}
