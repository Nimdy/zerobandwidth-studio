import type { Shot } from "./types";

/**
 * Timeline drag-reorder, planned as pure data. The rule matches the audio
 * remap: SLOTS own the timeline. Each shot's current time range (in index
 * order) is a fixed slot; reordering re-flows the shots through those slots,
 * so a shot dragged into a 4s slot becomes a 4s shot and the montage still
 * tiles the song. Positions without a range (silent projects, appended B-roll)
 * carry the shot's own duration instead.
 */

export class ReorderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReorderError";
  }
}

/**
 * THE STORED KEY A PLAY POSITION WRITES: 1-based, the same key `addShot` gives a Shot it builds.
 *
 * Every reorder writer used to store the 0-based position itself, so a project that was ever reordered numbered its
 * first Shot 0 while a built one numbered it 1. A writer stores `shotIndexAt(position)`; the plans below (and the
 * proposals that record them) keep speaking in positions, which is what their recorded previews hold. Old projects
 * whose keys start at 0 are not rewritten: the key only sorts, and the number shown is `shotNumber` (shot-number.ts).
 */
export function shotIndexAt(position: number): number {
  return position + 1;
}

export interface ReorderPatch {
  shotId: string;
  /** The Shot's 0-based POSITION in the new order (what a recorded preview holds); the store writes `shotIndexAt` of it. */
  index: number;
  audioStart: number | null;
  audioEnd: number | null;
  durationSeconds: number;
  sceneNumber?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Plan re-flowing `shots` through their existing slots in `orderedIds` order. */
export function planShotReorder(shots: Shot[], orderedIds: string[], editMode?: { version: 1; fps: number }): ReorderPatch[] {
  const byIndex = [...shots].sort((a, b) => a.index - b.index);
  const byId = new Map(shots.map((s) => [s.id, s]));

  if (orderedIds.length !== shots.length) {
    throw new ReorderError(
      `Order lists ${orderedIds.length} shots but the project has ${shots.length}.`,
    );
  }
  const seen = new Set<string>();
  for (const id of orderedIds) {
    if (!byId.has(id)) throw new ReorderError(`Unknown shot id: ${id}.`);
    if (seen.has(id)) throw new ReorderError(`Shot listed twice: ${id}.`);
    seen.add(id);
  }

  // The slot grid: each position keeps the time range it has today.
  const slots = byIndex.map((s) =>
    s.audioStart != null && s.audioEnd != null && s.audioEnd > s.audioStart
      ? { start: s.audioStart, end: s.audioEnd, scene: s.sceneNumber }
      : null,
  );

  return orderedIds.map((shotId, i) => {
    const shot = byId.get(shotId)!;
    const slot = slots[i];
    if (editMode) {
      return { shotId, index: i, audioStart: shot.audioStart, audioEnd: shot.audioEnd, durationSeconds: shot.durationSeconds, sceneNumber: shot.sceneNumber };
    }
    if (slot) {
      return {
        shotId,
        index: i,
        audioStart: round2(slot.start),
        audioEnd: round2(slot.end),
        durationSeconds: round2(slot.end - slot.start),
        sceneNumber: slot.scene,
      };
    }
    // Unscored position: the shot keeps its own length and scene.
    return {
      shotId,
      index: i,
      audioStart: null,
      audioEnd: null,
      durationSeconds: shot.durationSeconds,
      sceneNumber: shot.sceneNumber,
    };
  });
}

/**
 * Rebuild an id order from a saved snapshot: deleted shots drop out, shots
 * created after the snapshot append at the end in their current order.
 */
export function planRestoreOrder(shots: Shot[], originalOrder: string[]): string[] {
  const byId = new Map(shots.map((s) => [s.id, s]));
  const restored = originalOrder.filter((id) => byId.has(id));
  const inSnapshot = new Set(restored);
  const appended = [...shots]
    .sort((a, b) => a.index - b.index)
    .filter((s) => !inSnapshot.has(s.id))
    .map((s) => s.id);
  return [...restored, ...appended];
}

export interface SceneReorderPlan {
  /** old sceneNumber → new sceneNumber (1-based, following orderedSceneNumbers). */
  remap: Map<number, number>;
  /** every shot id in the new play order: by new scene, ungrouped (0) last, within-scene by index. */
  orderedShotIds: string[];
}

/**
 * Plan a SCENE reorder. `orderedSceneNumbers` is the existing scene numbers in their new order
 * (e.g. [2,1,3] moves scene 2 to the front). Returns the old→new renumber map + the full shot
 * order that follows. Pure: the store renumbers each shot's sceneNumber, re-flows the timeline
 * through `orderedShotIds` (planShotReorder), and re-keys the per-scene maps with `remap`.
 */
export function planSceneReorder(shots: Shot[], orderedSceneNumbers: number[]): SceneReorderPlan {
  const current = Array.from(
    new Set(shots.map((s) => s.sceneNumber ?? 0).filter((n) => n > 0)),
  ).sort((a, b) => a - b);
  if (
    orderedSceneNumbers.length !== current.length ||
    new Set(orderedSceneNumbers).size !== orderedSceneNumbers.length ||
    !orderedSceneNumbers.every((n) => current.includes(n))
  ) {
    throw new ReorderError("Scene order must be a permutation of the existing scenes.");
  }
  const remap = new Map<number, number>();
  orderedSceneNumbers.forEach((old, i) => remap.set(old, i + 1));
  const newScene = (s: Shot) => {
    const sn = s.sceneNumber ?? 0;
    return sn > 0 ? (remap.get(sn) ?? sn) : Infinity; // ungrouped shots sort last
  };
  const orderedShotIds = [...shots]
    .sort((a, b) => newScene(a) - newScene(b) || a.index - b.index)
    .map((s) => s.id);
  return { remap, orderedShotIds };
}

/** Re-key a sceneNumber-keyed map (sceneCharacters/Locations/Looks/…) by a scene remap. */
export function remapSceneRecord<T>(
  rec: Record<string, T> | undefined,
  remap: Map<number, number>,
): Record<string, T> | undefined {
  if (!rec) return rec;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(rec)) out[String(remap.get(Number(k)) ?? Number(k))] = v;
  return out;
}
