import { CONTINUITY } from "@/lib/continuity/config";
import type { ComfyRef, Project, Shot, ShotBoundaryMode } from "@/lib/projects/types";

/**
 * Pure continuity planning — which shot seeds which, where anchors live, and
 * how graphs get their color-match splice. No I/O: the server modules
 * (handoff-server, join-qa-server) wrap these with ffmpeg/ComfyUI plumbing,
 * and the test suite exercises them directly.
 */

const sorted = (project: Pick<Project, "shots">) => [...project.shots].sort((a, b) => a.index - b.index);

/**
 * A shot's scene, as one value.
 *
 * `sceneNumber` has three ways of saying "ungrouped" — absent, `null` (the
 * documented ungroup), and `0` (what the UI stores for Ungrouped) — and these
 * comparisons used the raw field. So two ungrouped shots could be treated as
 * being in DIFFERENT scenes purely because one predated the field and the other
 * was created with an explicit 0, which silently broke the handoff chain between
 * them with nothing to indicate why.
 */
const sceneOf = (shot: Pick<Shot, "sceneNumber">): number => shot.sceneNumber ?? 0;

export function sceneBuilderTransitionBoundaryMode(shot: Shot): ShotBoundaryMode | null {
  const intent = shot.sceneBuilderProvenance?.transition?.intent;
  if (intent === "direct-continuation") return "continue-from-last-frame";
  if (intent === "match-cut") return "match-cut";
  if (intent === "hard-cut" || intent === "scene-start") return "hard-cut";
  return null;
}

export function shotBoundaryMode(project: Project, shot: Shot): ShotBoundaryMode | null {
  return shot.boundaryMode ?? sceneBuilderTransitionBoundaryMode(shot) ?? (project.continuity === "journey" ? "continue-from-last-frame" : null);
}

export function shouldUseJourneyHandoff(project: Project, shot: Shot): boolean {
  return shotBoundaryMode(project, shot) === "continue-from-last-frame";
}

/**
 * The shot this one should LAND ON: its immediate successor in the same scene.
 *
 * The mirror of `journeyPredecessor`, and the end-frame source the bridge lane
 * (#172, `ltx25-i2v-bridge`) was missing. §8at measured first-and-last-frame
 * conditioning landing a wide at 39px against a 37px target and a close-up at
 * 363px against 376px — magnitude was never uncontrollable, only uncontrollable
 * by LANGUAGE — and then recorded the blocker plainly: "the product has nowhere
 * to GET an end frame yet". This is where it gets one.
 *
 * It costs no render and no new storage: the next shot already has a keyframe,
 * and ending exactly on it is what makes a cut continuous rather than abrupt.
 *
 * Asymmetric with the predecessor in ONE way, deliberately. The predecessor
 * needs a finished CLIP to hand over its last frame; a successor needs only a
 * KEYFRAME, because that is the picture the bridge is aiming at and it exists
 * long before that shot is rendered. Requiring a clip here would mean shots had
 * to be rendered backwards.
 */
export function journeySuccessor(project: Project, shot: Shot): Shot | null {
  const next = journeyNextInScene(project, shot);
  return next?.keyframe ? next : null;
}

/**
 * The shot a bridge from `shot` WILL land on, whether or not it has a keyframe
 * yet: its immediate successor in the same scene, or null at a scene boundary
 * or the end of the film.
 *
 * `journeySuccessor` is this plus "and it already has a picture". The render
 * batch needs the structural half on its own, to render a landing's keyframe
 * BEFORE the bridge that lands on it (`selectRenderBatchShotIds`); one owner
 * keeps the batch and the admission agreeing about which shot that is.
 */
export function journeyNextInScene(project: Pick<Project, "shots">, shot: Pick<Shot, "id" | "sceneNumber">): Shot | null {
  const shots = sorted(project);
  const at = shots.findIndex((s) => s.id === shot.id);
  if (at < 0 || at >= shots.length - 1) return null;
  const next = shots[at + 1];
  /* A scene boundary is a hard cut by construction; bridging across one would
   * dissolve the very break the boundary exists to make. */
  if (sceneOf(next) !== sceneOf(shot)) return null;
  return next;
}

const sameRef = (a: ComfyRef | null | undefined, b: ComfyRef | null | undefined): boolean =>
  !!a && !!b && a.filename === b.filename && (a.subfolder ?? "") === (b.subfolder ?? "") && (a.type ?? "output") === (b.type ?? "output");

/**
 * WHY AN ADOPTED BRIDGE CLIP NO LONGER ENDS WHERE THE CUT GOES, or null.
 *
 * A bridge take ends exactly on its successor's keyframe (#172), frozen at
 * admission. The snapshot's divergence check sees a landing still retaken
 * while the Run is queued or in flight; after the clip is adopted nothing did,
 * so a landing retaken, cleared or deleted afterwards left the kept clip ending
 * on a picture the next shot no longer opens on, with no warning, and
 * auto-produce assembled it (review 2026-09-25). This reads the landing the
 * adopted take recorded (`Shot.clipLanding`, only while it is still the shot's
 * clip) against the project now: the landing shot must still exist, still be
 * the next shot in the scene, and still open on the same keyframe.
 *
 * One reader for every surface: the shot's readiness says it, and the render
 * batch and the clips verb take such a shot again (`selectRenderBatchShotIds`,
 * `renderVerbTargets`), landing first.
 */
export function bridgeClipLandingChange(
  project: Pick<Project, "shots">,
  shot: Pick<Shot, "id" | "sceneNumber" | "clip" | "clipRunId" | "clipLanding">,
): string | null {
  const landing = shot.clipLanding;
  if (!landing || !shot.clip || !shot.clipRunId || landing.clipRunId !== shot.clipRunId) return null;
  const successor = project.shots.find((candidate) => candidate.id === landing.shotId);
  if (!successor) {
    return "The shot this bridge landed on is gone, so the clip ends on a picture the cut no longer holds. Render the clip again.";
  }
  if (journeyNextInScene(project, shot)?.id !== successor.id) {
    return `This bridge lands on “${successor.label}”, which no longer follows it in its scene. Render the clip again.`;
  }
  if (!sameRef(successor.keyframe, landing.keyframe)) {
    return `This bridge ends on an earlier still of “${successor.label}”, which has changed since. Render the clip again.`;
  }
  return null;
}

/**
 * The shot a bridge onto `shot` LEAVES FROM, whether or not it has a still or
 * a clip yet: its immediate predecessor by index in the same scene, or null at
 * a scene boundary or the start of the film. The inverse of
 * `journeyNextInScene`, and the one owner of which shot a LANDING's still is
 * edited from (MEASURED_REFERENCE §8bw): the direction binds that shot's
 * accepted still, and the bridge from it lands on this one.
 *
 * `journeyPredecessor` is this plus "and it already has a clip", which a
 * continuation needs and a landing does not.
 */
export function journeyPreviousInScene(project: Pick<Project, "shots">, shot: Pick<Shot, "id" | "sceneNumber">): Shot | null {
  const shots = sorted(project);
  const at = shots.findIndex((s) => s.id === shot.id);
  if (at <= 0) return null;
  const prev = shots[at - 1];
  if (sceneOf(prev) !== sceneOf(shot)) return null;
  return prev;
}

/**
 * THE SHOT THIS ONE STARTS FROM, whether or not that shot has its clip yet (owner, 2026-12-06: "we have the ability to
 * extend shots and continue from a shot... AI director or manual"). A shot set to continue opens on the last frame of
 * the shot before it in its scene, so it needs no still of its own and renders only after that shot's clip exists
 * (`journeyPredecessor` is this plus "and it has its clip"). Null for every other shot, and for a scene's first.
 */
export function shotStartsFrom(project: Project, shot: Shot): Shot | null {
  return shouldUseJourneyHandoff(project, shot) ? journeyPreviousInScene(project, shot) : null;
}

/**
 * WHY A LANDING'S STILL NO LONGER EDITS THE STILL ITS OPENING SHOWS, or null.
 *
 * A landing's still is an edit of the previous shot's still (§8bw), recorded
 * when it is adopted (`Shot.keyframeOpening`, read only while it is still the
 * shot's still). When that opening's still is redrawn, cleared or deleted, or
 * the opening no longer comes before it, the landing shows a change of a
 * picture the cut no longer holds, and the bridge between them would carry
 * every other difference as a dissolve. The mirror of
 * `bridgeClipLandingChange`, one level up: that one stales a bridge CLIP when
 * its landing still moves, this one stales the landing STILL when its opening
 * moves, and a retaken landing then stales the bridge through that one.
 *
 * One reader for every surface: the shot's readiness says it, and the render
 * batch and the stills verb draw such a still again, after its opening.
 */
export function landingStillOpeningChange(
  project: Pick<Project, "shots">,
  shot: Pick<Shot, "id" | "sceneNumber" | "keyframe" | "keyframeRunId" | "keyframeOpening">,
): string | null {
  const opening = shot.keyframeOpening;
  if (!opening || !shot.keyframe || !shot.keyframeRunId || opening.keyframeRunId !== shot.keyframeRunId) return null;
  const source = project.shots.find((candidate) => candidate.id === opening.shotId);
  if (!source) {
    return "The shot this still was edited from is gone, so it changes a picture the cut no longer holds. Draw the still again.";
  }
  if (journeyPreviousInScene(project, shot)?.id !== source.id) {
    return `This still was edited from “${source.label}”, which no longer comes before it in its scene. Draw the still again.`;
  }
  if (!sameRef(source.keyframe, opening.keyframe) || (source.keyframeRunId ?? null) !== opening.runId) {
    return `This still was edited from an earlier still of “${source.label}”, which has been redrawn since. Bind its direction again and draw it again.`;
  }
  return null;
}

/** The shot whose clip seeds `shot` — its immediate predecessor in the same scene. */
export function journeyPredecessor(project: Project, shot: Shot): Shot | null {
  const shots = sorted(project);
  const at = shots.findIndex((s) => s.id === shot.id);
  if (at <= 0) return null;
  const prev = shots[at - 1];
  // A scene boundary resets the chain — scene-first shots keep fresh keyframes.
  if (sceneOf(prev) !== sceneOf(shot)) return null;
  return prev.clip ? prev : null;
}

export type ApiGraph = Record<
  string,
  { class_type?: string; inputs?: Record<string, unknown> }
>;
