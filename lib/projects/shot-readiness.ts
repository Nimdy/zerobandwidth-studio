/**
 * WHERE ONE SHOT STANDS IN PRODUCTION, in the refusing policy's own words.
 *
 * One reading per shot: which artifact it has reached, or which keyframe lane
 * would take it, or -- when neither lane will -- the RAW blocker code and
 * message from the policy that refused. Never a paraphrase, because a
 * paraphrase is how "turn on an ensemble cast" once pointed at a control that
 * did not exist.
 *
 * It lives on the Scenes / Shots tab, which is production (#109). It was born
 * as the projection under the storyboard's Produce mode (#59), a mode the
 * owner withdrew the first time it held a real render: the storyboard plans,
 * and a second, thinner copy of the shot card on the planning surface was
 * "a limp mode of configuration". The reading survived because it decides
 * nothing: `shotKeyframeLane` and the three keyframe policies decide, and this
 * only repeats their answer next to the shot.
 *
 * Read-only. Nothing here writes.
 */

import { shotFeaturesCharacter } from "./prompt";
import { shotKeyframeLane } from "./render-queue-order";
import type { Project, Shot } from "./types";
import { ltxPackageRetirementReason, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import { bridgeClipLandingChange, landingStillOpeningChange } from "@/lib/continuity/plan";

export type ShotReadinessState =
  /** The director signed the clip off. */
  | "approved"
  /** A clip exists and awaits the verdict. */
  | "clip"
  /** A keyframe exists; the clip is next. */
  | "keyframe"
  /** Queued or rendering right now. */
  | "rendering"
  /** The last render failed; the message is ComfyUI's. */
  | "failed"
  /** Neither keyframe lane admits it; the code and message are the policy's own. */
  | "blocked"
  /** No artifact yet, and a lane will take it. */
  | "ready";

export interface ShotReadiness {
  readonly state: ShotReadinessState;
  /** The keyframe lane that would take this shot, or null when neither will. */
  readonly lane: "keyframe-artist" | null;
  /**
   * The refusing policy's own blocker code, verbatim, when blocked; or, on a
   * kept, animated or keyframed shot, `bridge-landing-changed` when its bridge
   * clip no longer ends on the still the next shot opens on
   * (`bridgeClipLandingChange`), else `landing-opening-changed` when its still
   * is a landing edited from an opening still redrawn since
   * (`landingStillOpeningChange`). Null otherwise.
   */
  readonly code: string | null;
  /** The refusing policy's own message, or the render error. Null when there is nothing to say. */
  readonly message: string | null;
}

/** Where one shot stands. Artifacts outrank policy: a shot with a clip is past the keyframe gate. */
export function shotReadiness(project: Project, shot: Shot): ShotReadiness {
  const lane = shotKeyframeLane(project, shot);
  /*
   * A kept bridge clip whose landing still has changed since, or a landing's
   * still whose opening still has: said on the shot, whatever else it is.
   */
  const landing = () => {
    const reason = bridgeClipLandingChange(project, shot);
    if (reason) return { code: "bridge-landing-changed", message: reason };
    const opening = landingStillOpeningChange(project, shot);
    return opening ? { code: "landing-opening-changed", message: opening } : { code: null, message: null };
  };
  if (shot.status === "approved") return { state: "approved", lane, ...landing() };
  if (shot.status === "queued" || shot.status === "rendering") {
    return { state: "rendering", lane, code: null, message: null };
  }
  if (shot.status === "failed") {
    return { state: "failed", lane, code: null, message: shot.error?.trim() || null };
  }
  if (shot.clip) return { state: "clip", lane, ...landing() };
  const retirementReason = ltxPackageRetirementReason(resolveLtxPackageId({ shotPackageId: shot.ltxPackageId, projectPackageId: project.ltxPackageId }));
  if (retirementReason) return { state: "blocked", lane: null, code: "motion-package-retired", message: retirementReason };
  if (shot.keyframe) return { state: "keyframe", lane, ...landing() };
  if (lane) return { state: "ready", lane, code: null, message: null };
  return {
    state: "blocked",
    lane: null,
    code: "still-direction-required",
    message: "Open Still and review this shot's exact direction before rendering.",
  };
}

export interface ReadinessCounts {
  readonly shots: number;
  readonly keyframed: number;
  readonly rendered: number;
  readonly approved: number;
  readonly blocked: number;
}

/**
 * One line for a scene band's header. Counts artifacts, so "keyframed"
 * includes every shot past that gate, and "blocked" is the policy's reading.
 */
export function readinessCounts(project: Project, shots: readonly Shot[]): ReadinessCounts {
  let keyframed = 0;
  let rendered = 0;
  let approved = 0;
  let blocked = 0;
  for (const shot of shots) {
    if (shot.keyframe !== null) keyframed += 1;
    if (shot.clip !== null) rendered += 1;
    const { state } = shotReadiness(project, shot);
    if (state === "approved") approved += 1;
    if (state === "blocked") blocked += 1;
  }
  return { shots: shots.length, keyframed, rendered, approved, blocked };
}

/**
 * THE SHOT BEFORE THIS ONE, IN THE SAME SCENE: the only shot a continuation
 * can open from. Immediate predecessor by index, and only when it shares the
 * scene -- a scene boundary is a cut, never a handoff. One rule, and the shot
 * card's boundary select is its one editor since the Board's frame drawer went
 * with #109.
 */
export function previousSameSceneShot(
  project: Pick<Project, "shots">,
  shot: Pick<Shot, "id" | "sceneNumber">,
): Shot | null {
  const sorted = [...project.shots].sort((a, b) => a.index - b.index);
  const position = sorted.findIndex((candidate) => candidate.id === shot.id);
  if (position <= 0) return null;
  const previous = sorted[position - 1];
  return previous.sceneNumber === shot.sceneNumber ? previous : null;
}

/** A continuation needs the previous same-scene clip to exist; without it there is no frame to open from. */
export function shotCanContinueFromPrevious(
  project: Pick<Project, "shots">,
  shot: Pick<Shot, "id" | "sceneNumber">,
): boolean {
  return Boolean(previousSameSceneShot(project, shot)?.clip);
}
