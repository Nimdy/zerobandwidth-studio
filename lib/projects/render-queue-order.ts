import { resolveMotionEngine } from "@/lib/comfy/ltx-timing";
import type { Project, Shot } from "@/lib/projects/types";
import { parseStillDirection } from "./artist-still-direction";
import { ltxPackageUsesReferenceOnly, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { bridgeClipLandingChange, landingStillOpeningChange, shotStartsFrom } from "@/lib/continuity/plan";
import { shotPlannedLanding } from "./render-batch-plan";

/**
 * What a shot's clip moves from is there: its reference sheet on a reference-only lane, the clip of the shot it starts
 * from when it is set to continue (`shotStartsFrom`: admission opens it on that clip's last frame, and a still of its own
 * would only stand in for a continuation that did not happen), its still otherwise.
 */
export function shotHasClipInput(project: Project, shot: Shot): boolean {
  if (ltxPackageUsesReferenceOnly(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }))) return Boolean(shot.ingredientsReferenceSheet);
  const from = shotStartsFrom(project, shot);
  return from ? Boolean(from.clip) : Boolean(shot.keyframe);
}

/** A shot set to continue from the one before needs no still: it opens on that shot's last frame. */
function needsStill(project: Project, shot: Shot): boolean {
  return !shot.keyframe && !ltxPackageUsesReferenceOnly(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }))
    && !shotStartsFrom(project, shot);
}

/** Saved active status survives tab closure and worker handoff; a local watch does not. */
export function shotRenderInFlight(shot: Pick<Shot, "status">): boolean {
  return shot.status === "queued" || shot.status === "rendering";
}

/** UI bulk verbs share exact unowned targets; explicit IDs also allow retakes. */
export function renderVerbTargets(project: Project, phase: "keyframes" | "clips", shotIds?: readonly string[]): readonly Shot[] {
  const wanted = shotIds ? new Set(shotIds) : null;
  return [...project.shots].sort((a, b) => a.index - b.index).filter((shot) =>
    !shotRenderInFlight(shot) && (wanted
      ? wanted.has(shot.id)
      : phase === "keyframes"
        /* A landing's still edited from an opening redrawn since needs drawing again (`landingStillOpeningChange`); an approved one is the artist's. */
        ? needsStill(project, shot) || (shot.status !== "approved" && landingStillOpeningChange(project, shot) !== null)
        /* A kept bridge clip whose landing still changed since needs its clip again (`bridgeClipLandingChange`); an approved one is the artist's. */
        : shotHasClipInput(project, shot) && (!shot.clip || (shot.status !== "approved" && bridgeClipLandingChange(project, shot) !== null))));
}

/** Group stills by their accepted engine, then clips. Ordering within a model
 * group follows the board; the guardian owns each load and transition. */
export type RenderQueueLane =
  | "keyframe-artist"
  /** The still made FROM the panel's sketch on the Qwen edit package (2026-09-03). */
  | "keyframe-from-sketch"
  | "keyframe-plain"
  | "keyframe-conditioned"
  | "clip"
  /*
   * A shot NO keyframe lane will take. Its own value rather than being filed
   * under `keyframe-plain`, because calling it plain is a lie twice over: the
   * producer is told the wrong thing about why it failed, and the swap count
   * treats a step that loads no model as though it loads one.
   */
  | "unroutable";

export interface RenderQueueStep {
  readonly shot: Shot;
  readonly lane: RenderQueueLane;
}

/** Every current still action uses the accepted artist direction. Historical
 * package kinds remain readable, but do not silently choose the next render. */
export function shotKeyframeLane(_project: Project, shot: Shot): "keyframe-artist" | null {
  return parseStillDirection(shot.stillDirection) ? "keyframe-artist" : null;
}

/**
 * A STILL THE BATCH VERB CAN QUEUE NOW (owner's film, 2026-11-18): its direction is reviewed and accepted, or it is a
 * planned landing the server binds from its opening at queue time. The server refuses every other still with "Review
 * and accept this Shot's still direction before rendering." On a freshly built Film the owner pressed "Generate all
 * stills (17)" and got "Nothing was queued." over seventeen of those sentences; the verb counts these shots only and
 * sends the rest to their own shot's review.
 */
export function stillQueueReady(project: Project, shot: Shot): boolean {
  return shotKeyframeLane(project, shot) === "keyframe-artist" || shotPlannedLanding(project, shot);
}

export type ShotStillLane = "keyframe-artist" | "keyframe-from-sketch" | "keyframe-plain" | "keyframe-conditioned";

/** One reviewed direction and one render action across all producer surfaces. */
export interface ShotStillAction {
  readonly lane: ShotStillLane;
  readonly role: "primary" | "override";
}

export function shotStillActions(project: Project, shot: Shot): readonly ShotStillAction[] {
  const primary = shotKeyframeLane(project, shot);
  return Object.freeze(primary ? [{lane:primary,role:"primary" as const}] : []);
}

/**
 * The whole plan, in the order it should run.
 *
 * A shot needing BOTH a keyframe and a clip appears twice, in different groups,
 * which is the point: its keyframe is rendered with every other keyframe of the
 * same lane, and its clip much later with every other clip.
 *
 * Shots that already have their artifact are omitted, so re-running after a
 * partial pass resumes rather than repeating.
 */
export function planRenderQueue(project: Project): readonly RenderQueueStep[] {
  const ordered = [...project.shots].sort((a, b) => a.index - b.index);

  const plain: RenderQueueStep[] = [];
  const conditioned: RenderQueueStep[] = [];
  const unroutable: RenderQueueStep[] = [];
  for (const shot of ordered) {
    if (!needsStill(project, shot)) continue;
    const lane = shotKeyframeLane(project, shot);
    if (lane === "keyframe-artist" && shot.stillDirection?.inputs.length === 0) plain.push({ shot, lane });
    else if (lane === "keyframe-artist") conditioned.push({ shot, lane });
    else {
      /*
       * Kept in the plan rather than dropped, and placed LAST. The queue admits
       * them so the producer gets the refusal's own words per shot; dropping
       * them here would make a shot that cannot render indistinguishable from
       * one already done.
       */
      unroutable.push({ shot, lane: "unroutable" });
    }
  }

  /*
   * CLIPS ARE PLANNED FROM THE SHOTS THAT ALREADY HAVE A KEYFRAME, which is
   * every shot the keyframe groups above are about to give one to as well. The
   * caller re-plans after the keyframe phase for exactly that reason; this
   * function describes one snapshot of the work, not a promise about the future.
   */
  const clips: RenderQueueStep[] = ordered
    .filter((shot) => shotHasClipInput(project, shot) && !shot.clip)
    .map((shot) => ({ shot, lane: "clip" as const }));

  return [...plain, ...conditioned, ...unroutable, ...clips];
}

/**
 * How many times the working set CHANGES across an order, counting the first as
 * one.
 *
 * Deliberately not called a load count. ComfyUI reloads the model on every
 * prompt regardless of order -- what an alternation costs is a load that misses
 * the OS page cache, about 25s on this rig, rather than a load that would
 * otherwise not have happened.
 *
 * `unroutable` steps are skipped entirely rather than counted: they are refused
 * at admission and load nothing, so counting them would inflate the very number
 * this function exists to compare.
 */
export function renderQueueLaneAlternations(steps: readonly RenderQueueStep[]): number {
  let swaps = 0;
  let previous: string | null = null;
  for (const step of steps) {
    if (step.lane === "unroutable") continue;
    const engine = step.lane === "keyframe-artist"
      ? step.shot.stillEngine ? "z-image" : step.shot.stillDirection?.inputs.length ? "qwen-image-edit" : "z-image"
      : step.lane;
    if (engine !== previous) swaps += 1;
    previous = engine;
  }
  return swaps;
}

/**
 * WHICH CLIP LANE A SHOT TAKES, said once. The tab's render queue and the
 * server's enqueue-many (#111) both admit clips; a rule that lived in the
 * component alone would let the durable verb animate on a different lane
 * than the button. LTX single-take shots ride the template-reference lane;
 * lipsync is not a lane the clip route offers here, so it passes no lane.
 */
export function renderQueueClipLane(shot: Shot): "ltx-template-reference" | undefined {
  return shot.method !== "lipsync"
    && resolveMotionEngine(shot.motionEngine, shot.durationSeconds) === "ltx"
    ? "ltx-template-reference"
    : undefined;
}
