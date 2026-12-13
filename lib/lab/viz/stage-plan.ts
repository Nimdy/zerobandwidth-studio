import { labLatentFrames, labLatentPositions } from "@/lib/lab/lab-windows";
import type { LabBench, LabPixelsMeta } from "@/lib/lab/viz/bench-types";
import type { PointGrid } from "@/lib/lab/viz/stage-scene";

/**
 * WHICH GRID THE STAGE DRAWS, AND WHY (pure, client-safe).
 *
 * The points are the Run's latent positions. Their grid is read, in order of
 * preference, from:
 *   1. the receipt: the last stage's grid, evaluated from the graph
 *      (lib/lab/viz/bench-model.ts);
 *   2. the output file: its width and height over 32 and its frames' latent
 *      count, when the graph only learns its size at run time (the x2
 *      upscaler reads it off the source clip).
 * Both are checked against the Lab's own position count (`labLatentPositions`,
 * the function the admission ceiling uses), and against the measured lattice
 * when it has arrived; a disagreement is reported, never averaged away.
 * A stage-1 parent grid exists only when a later stage sits behind a latent
 * upsampler whose factor divides the grid exactly.
 */

export interface StagePlan {
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps: number;
  readonly grid: PointGrid;
  readonly gridSource: "receipt" | "output file";
  readonly parent: { readonly width: number; readonly height: number; readonly factor: number } | null;
  /** The Lab's own count for the output (labLatentPositions at the output's short side). */
  readonly positions: number;
  readonly parentPositions: number | null;
  readonly notes: readonly string[];
}

/** The widest and the narrowest stage: a portrait take is shown on a square stage, a scope wider than 21:9 letterboxed. */
export const STAGE_ASPECT_RANGE = Object.freeze({ min: 1, max: 21 / 9 });

/**
 * The stage's shape: the take's own (Film shows its frame edge to edge), held
 * between a square and 21:9 so a portrait take's block still has room to turn
 * in the develop, and the fitted stage never becomes a column of a picture.
 */
export function stageAspect(plan: Pick<StagePlan, "width" | "height">): number {
  const aspect = plan.width > 0 && plan.height > 0 ? plan.width / plan.height : 16 / 9;
  return Math.min(STAGE_ASPECT_RANGE.max, Math.max(STAGE_ASPECT_RANGE.min, aspect));
}

export function stagePlan(bench: LabBench, meta: LabPixelsMeta | null = null): StagePlan | null {
  const probe = bench.output?.probe ?? null;
  const width = meta?.width ?? probe?.width ?? bench.model.stages.at(-1)?.grid?.pixelWidth ?? null;
  const height = meta?.height ?? probe?.height ?? bench.model.stages.at(-1)?.grid?.pixelHeight ?? null;
  const frames = meta?.frames ?? probe?.frames ?? bench.model.frames ?? null;
  const fps = meta?.fps || probe?.fps || bench.model.createVideo?.fps || null;
  if (!width || !height || !frames || !fps) return null;
  const notes: string[] = [];
  const last = bench.model.stages.at(-1) ?? null;
  let grid: PointGrid;
  let gridSource: StagePlan["gridSource"];
  if (last?.grid) {
    grid = { width: last.grid.width, height: last.grid.height, latentFrames: last.grid.latentFrames };
    gridSource = "receipt";
  } else {
    grid = { width: Math.round(width / 32), height: Math.round(height / 32), latentFrames: labLatentFrames(frames) };
    gridSource = "output file";
    if (bench.model.stages.length > 0) notes.push("The graph learns its latent size at run time; the grid is the output file's size over 32.");
  }
  const positions = labLatentPositions({ width, height, frames }, Math.min(width, height));
  const drawn = grid.width * grid.height * grid.latentFrames;
  if (drawn !== positions) notes.push(`The graph's grid (${drawn.toLocaleString("en-US")} positions) differs from the output's (${positions.toLocaleString("en-US")}).`);
  if (meta && (meta.lattice.gridWidth !== grid.width || meta.lattice.gridHeight !== grid.height || meta.lattice.latentFrames !== grid.latentFrames)) {
    notes.push(`The measured lattice is ${meta.lattice.gridWidth}x${meta.lattice.gridHeight}x${meta.lattice.latentFrames}; the points keep the receipt's grid and are not coloured from it.`);
  }
  let parent: StagePlan["parent"] = null;
  const upsampled = bench.model.stages.find((stage) => stage.upsampler?.factor && stage.after);
  const first = bench.model.stages[0]?.grid ?? null;
  if (upsampled && first && upsampled.upsampler?.factor) {
    const factor = upsampled.upsampler.factor;
    if (first.width * factor === grid.width && first.height * factor === grid.height && first.latentFrames === grid.latentFrames) {
      parent = { width: first.width, height: first.height, factor };
    } else {
      notes.push("The upsampler's factor does not divide the drawn grid; the split is not drawn.");
    }
  }
  return {
    width,
    height,
    frames,
    fps,
    grid,
    gridSource,
    parent,
    positions,
    parentPositions: parent ? parent.width * parent.height * grid.latentFrames : null,
    notes,
  };
}
