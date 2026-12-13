import { TRAINING_SET_TARGET } from "@/lib/training/training-next-step";
import type { StarterPackGroup } from "@/lib/training/training-starter-pack";

/**
 * FILL THE SET (owner 2026-11-12: "we need a easy button to genrate the rest and have them doing whatever is
 * best recommendd ... user choice or manaulyl"). Client-safe and pure: which frames of the subject's rendered
 * starter-pack takes to add so the set reaches the target, and which few to keep to test. The Add sheet
 * shows every one before anything is added (frames pre-picked, captions written by the caption writer), so
 * nothing here adds, renders or writes.
 *
 * WHY FRAMES OF THE TAKES, AND NOT NEW PICTURES OF HER IN PLACES (measured on the Spark, 2026-11-12, every
 * result opened): klein base edited her into four of the owner's Matrix Underworld places and she came out
 * whole and recognisable but lit like the grey studio, pasted on; naming each place's light tinted her skin
 * blue; her headshot as the reference gave a giant floating head; and asking LTX, walking her toward the
 * viewer from those stills, to let the room's light fall across her drew glowing eyes. A set of those would
 * teach a pasted-on subject. So the first round is the pack's angles, outfits, movement and expressions, and
 * the next round draws the subject INTO the places with the first LoRA (Text → Video renders the whole scene,
 * light and all), which is what the card offers once a LoRA exists.
 */

/** Poster cells (0..8, cell k is frame round(k·(N−1)/8)) to add from each pack take, best first. Cell 4 is the
 *  sheet's own first pick and cell 0 of an i2v take is only its start picture. */
const CELLS_BY_TAKE: Readonly<Record<string, readonly number[]>> = Object.freeze({
  turnaround: [2, 6, 8, 1, 7],
  "back-to-front": [6, 2, 7, 3],
  "side-to-front": [7, 2, 8],
  laughing: [7, 2, 8],
  talking: [7, 2, 8],
  surprised: [7, 2, 8],
  "over-shoulder": [2, 7, 8],
  arms: [7, 2],
  walking: [7, 2, 8],
  "body-moving": [2, 6],
  "side-moving": [2, 6],
  "close-glow": [2, 7],
});
const LOOK_CELLS: readonly number[] = Object.freeze([2, 6, 8, 1, 7]);
const OTHER_CELLS: readonly number[] = Object.freeze([2, 7, 6]);

const GROUP_BY_TAKE: Readonly<Record<string, StarterPackGroup>> = Object.freeze({
  turnaround: "angles", "back-to-front": "angles", "side-to-front": "angles", "body-moving": "angles", "side-moving": "angles",
  laughing: "expressions", talking: "expressions", surprised: "expressions", "close-glow": "expressions",
  "over-shoulder": "movement", arms: "movement", walking: "movement",
});
/** The order frames are handed out in, a round at a time: angles and outfits first, they teach the most. */
const GROUP_ORDER: readonly StarterPackGroup[] = Object.freeze(["angles", "outfits", "movement", "expressions"]);

/** How many pictures a filled set keeps to test (held out, never trained on). */
export const TRAINING_FILL_HOLD_OUT = 3;

export interface TrainingFillTake {
  readonly runId: string;
  readonly tags: readonly string[];
}

export interface TrainingFillItem {
  readonly role: string;
}

export interface TrainingFillEntry {
  readonly runId: string;
  readonly takeId: string | null;
  /** Cells to pick from, best first; the sheet skips any the set already holds. */
  readonly prefer: readonly number[];
  /** How many of them to pick. */
  readonly count: number;
  /** How many of those (the last picked) to tick "test only". */
  readonly holdOut: number;
}

export interface TrainingFillPlan {
  /** Pictures the set is aiming for: the low target plus the ones kept to test. */
  readonly goal: number;
  /** Pictures in it now (train and held out; dropped ones do not count). */
  readonly current: number;
  /** Frames the plan picks, and how many of them are held out. */
  readonly adding: number;
  readonly holdingOut: number;
  /** What the takes cannot reach: more takes are needed for these. */
  readonly short: number;
  readonly entries: readonly TrainingFillEntry[];
}

/** The pack take a Run is (its take-id tag), or null for a take from elsewhere. */
export function trainingFillTakeId(tags: readonly string[]): string | null {
  return tags.find((tag) => tag in CELLS_BY_TAKE || /^look-\d+$/.test(tag)) ?? null;
}

function groupOf(takeId: string | null): StarterPackGroup | null {
  if (!takeId) return null;
  return /^look-\d+$/.test(takeId) ? "outfits" : GROUP_BY_TAKE[takeId] ?? null;
}

function cellsOf(takeId: string | null): readonly number[] {
  if (!takeId) return OTHER_CELLS;
  return /^look-\d+$/.test(takeId) ? LOOK_CELLS : CELLS_BY_TAKE[takeId] ?? OTHER_CELLS;
}

/**
 * The plan for a set holding `items`, from the subject's finished pack `takes` (newest first, as the Lab lists
 * them). Frames are handed out a round at a time across the takes (angles, outfits, movement, expressions),
 * so every take gives its best frame before any gives its second; the last frame picked from one angles, one
 * expressions and one movement take (as far as those exist) is kept to test, up to TRAINING_FILL_HOLD_OUT
 * held-out pictures in the set.
 */
export function trainingFillPlan({ takes, items, target = TRAINING_SET_TARGET.low, holdOut = TRAINING_FILL_HOLD_OUT }: {
  readonly takes: readonly TrainingFillTake[];
  readonly items: readonly TrainingFillItem[];
  readonly target?: number;
  readonly holdOut?: number;
}): TrainingFillPlan {
  const kept = items.filter((item) => item.role !== "dropped");
  const heldOutNow = kept.filter((item) => item.role === "held-out").length;
  const goal = target + holdOut;
  const needed = Math.max(0, goal - kept.length);
  const ordered = takes
    .map((take, index) => ({ take, index, takeId: trainingFillTakeId(take.tags) }))
    .map((entry) => ({ ...entry, group: groupOf(entry.takeId), prefer: cellsOf(entry.takeId) }))
    .sort((a, b) => (GROUP_ORDER.indexOf(a.group ?? "expressions") - GROUP_ORDER.indexOf(b.group ?? "expressions")) || a.index - b.index);
  const counts = new Map<string, number>();
  let left = needed;
  const rounds = Math.max(0, ...ordered.map((entry) => entry.prefer.length));
  for (let round = 0; round < rounds && left > 0; round += 1) {
    for (const entry of ordered) {
      if (left === 0) break;
      if (round >= entry.prefer.length) continue;
      counts.set(entry.take.runId, (counts.get(entry.take.runId) ?? 0) + 1);
      left -= 1;
    }
  }
  /* Kept to test: the last frame of one take per group, angles first, then any take with frames to spare. */
  let testLeft = Math.min(Math.max(0, holdOut - heldOutNow), needed);
  const holdOuts = new Map<string, number>();
  for (const group of ["angles", "expressions", "movement", "outfits"] as const) {
    if (testLeft === 0) break;
    const pick = ordered.find((entry) => entry.group === group && (counts.get(entry.take.runId) ?? 0) >= 2 && !holdOuts.has(entry.take.runId));
    if (pick) { holdOuts.set(pick.take.runId, 1); testLeft -= 1; }
  }
  for (const entry of ordered) {
    if (testLeft === 0) break;
    if ((counts.get(entry.take.runId) ?? 0) >= 1 && !holdOuts.has(entry.take.runId)) { holdOuts.set(entry.take.runId, 1); testLeft -= 1; }
  }
  const entries = ordered
    .filter((entry) => (counts.get(entry.take.runId) ?? 0) > 0)
    .sort((a, b) => a.index - b.index)
    .map((entry) => Object.freeze({ runId: entry.take.runId, takeId: entry.takeId, prefer: entry.prefer, count: counts.get(entry.take.runId) ?? 0, holdOut: holdOuts.get(entry.take.runId) ?? 0 }));
  const adding = entries.reduce((sum, entry) => sum + entry.count, 0);
  return Object.freeze({
    goal,
    current: kept.length,
    adding,
    holdingOut: entries.reduce((sum, entry) => sum + entry.holdOut, 0),
    short: needed - adding,
    entries: Object.freeze(entries),
  });
}
