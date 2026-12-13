import { ltxPackageBindsEndImage, resolveLtxPackageId } from "@/lib/comfy/ltx-package-selection";
import {
  bridgeClipLandingChange,
  journeyNextInScene,
  journeyPreviousInScene,
  landingStillOpeningChange,
} from "@/lib/continuity/plan";
import { parseStillDirection } from "@/lib/projects/artist-still-direction";
import { storyboardPlannedLanding, storyboardTrustedPanelPlan } from "@/lib/projects/storyboard-board-types";
import type { Project, Shot } from "@/lib/projects/types";

/**
 * generate-all: render every un-done shot. finalize-high: re-render keyframed
 * shots at high quality. auto-produce: generate-all, then assemble + finishing
 * pass into the final MP4 — the one-click "song in, video out".
 */
export type RenderBatchMode = "generate-all" | "keyframes-only" | "finalize-high" | "auto-produce";

export type RenderBatchPhase =
  | "idle"
  | "running"
  | "stopping"
  | "assembling" // auto-produce: renders done, finishing pass + stitch running
  | "stopped"
  | "completed"
  | "failed";

export interface RenderBatchState {
  id: string;
  projectId: string;
  mode: RenderBatchMode;
  phase: RenderBatchPhase;
  currentShotId: string | null;
  currentStage: "keyframe" | "clip" | null;
  currentPromptId?: string | null;
  done: number;
  failed: number;
  total: number;
  error: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
}

function orderedShots(project: Project) {
  return [...project.shots].sort((a, b) => a.index - b.index);
}

export function isShotInFlight(shot: Project["shots"][number]): boolean {
  return shot.status === "queued" || shot.status === "rendering";
}

/* -------------------------------------------------------------------------- *
 * DERIVED LANDINGS (MEASURED_REFERENCE §8bw): a landing's still is an EDIT of
 * the still of the shot before it, so that still is drawn first, the landing's
 * still second, and the bridge clip between them last.
 * -------------------------------------------------------------------------- */

/**
 * The Director planned this shot as a LANDING: its panel's plan, while the
 * build still trusts it (the words are the Director's), records a well-formed
 * landing. Its still is bound as an edit of the opening's still
 * (`bindDirectorStills`) and is never drawn from its words.
 */
export function shotPlannedLanding(project: Pick<Project, "storyboardBoard">, shot: Pick<Shot, "storyboardPanelId">): boolean {
  if (!shot.storyboardPanelId) return false;
  const panel = project.storyboardBoard?.panels.find((candidate) => candidate.id === shot.storyboardPanelId);
  const plan = panel ? storyboardTrustedPanelPlan(panel) : null;
  return !!plan && storyboardPlannedLanding(plan.landing) !== null;
}

/** This shot's still is, or is to be, an edit of the still before it: planned as a landing, or accepted as one. */
export function shotIsDerivedLanding(project: Pick<Project, "storyboardBoard">, shot: Pick<Shot, "storyboardPanelId" | "stillDirection">): boolean {
  if (shotPlannedLanding(project, shot)) return true;
  const composition = parseStillDirection(shot.stillDirection)?.inputs.find((input) => input.role === "composition");
  return composition?.origin.kind === "landing";
}

/** A still this batch has to draw: none yet, or a landing's still whose opening was redrawn since (`landingStillOpeningChange`). */
export function batchShotNeedsStill(project: Pick<Project, "shots">, shot: Shot): boolean {
  return !shot.keyframe || landingStillOpeningChange(project, shot) !== null;
}

function shotBindsEndImage(project: Project, shot: Shot, hardwareProfileId: string | null | undefined): boolean {
  return ltxPackageBindsEndImage(resolveLtxPackageId({
    shotPackageId: shot.ltxPackageId,
    projectPackageId: project.ltxPackageId,
    hardwareProfileId,
  }));
}

/**
 * AN EVENT BRIDGE: this shot's clip is a bridge (it binds an end image) and the
 * shot it lands on is a derived landing, an edit of this shot's still with one
 * change (§8bw). Its take IS a change of light and matter, so the clip gate
 * does not judge its colour as a defect (`clipQaVerdict`).
 */
export function batchClipIsEventBridge(
  project: Project,
  shot: Shot,
  hardwareProfileId: string | null | undefined,
): boolean {
  if (!shotBindsEndImage(project, shot, hardwareProfileId)) return false;
  const landing = journeyNextInScene(project, shot);
  return !!landing && shotIsDerivedLanding(project, landing);
}

/**
 * A BRIDGE CLIP THAT WAITS FOR ITS LANDING'S STILL, later in this batch. A
 * bridge ends on the next shot's still and is refused while there is none
 * (`journeySuccessor`), and a derived landing's still can only be drawn once
 * this shot's still exists, so in a chain the batch walks forward
 * (`landingsFirst`) this shot's clip is taken after its landing's still
 * (`batchBridgeClipReleasedBy`) rather than refused now. Also waits when the
 * landing's still is out of date and will be drawn again: a bridge onto it
 * would carry every other difference as a dissolve (§8bw).
 */
export function batchBridgeClipWaitsForLanding(
  project: Project,
  shotId: string,
  targetIds: readonly string[],
  hardwareProfileId: string | null | undefined,
): boolean {
  const shot = project.shots.find((candidate) => candidate.id === shotId);
  if (!shot || !shotBindsEndImage(project, shot, hardwareProfileId)) return false;
  const landing = journeyNextInScene(project, shot);
  if (!landing) return false;
  return targetIds.indexOf(landing.id) > targetIds.indexOf(shotId) && batchShotNeedsStill(project, landing);
}

/**
 * THE BRIDGE CLIP A STILL JUST DRAWN IN THIS BATCH RELEASES: the shot before
 * it in its scene, when that shot is an earlier target of the batch, bridges
 * onto this one, has a still and still needs its clip (none, or one whose
 * landing changed). Asked only right after this shot's still was drawn in
 * this pass, which is exactly when that bridge was waiting for it
 * (`batchBridgeClipWaitsForLanding`); an approved or in-flight shot is left
 * alone. Null when there is no such clip.
 */
export function batchBridgeClipReleasedBy(
  project: Project,
  shotId: string,
  targetIds: readonly string[],
  hardwareProfileId: string | null | undefined,
): string | null {
  const shot = project.shots.find((candidate) => candidate.id === shotId);
  const opening = shot ? journeyPreviousInScene(project, shot) : null;
  if (!shot || !opening) return null;
  const at = targetIds.indexOf(shotId);
  const openingAt = targetIds.indexOf(opening.id);
  if (openingAt < 0 || openingAt >= at) return null;
  if (!shotBindsEndImage(project, opening, hardwareProfileId)) return null;
  if (!opening.keyframe || isShotInFlight(opening) || opening.status === "approved") return null;
  if (opening.clip && bridgeClipLandingChange(project, opening) === null) return null;
  return opening.id;
}

/**
 * LANDINGS FIRST: each chain of bridges in its own scene, emitted in reverse.
 *
 * The batch renders keyframe then clip INSIDE each shot. A bridge clip lands on
 * the NEXT shot's keyframe and is refused at admission when that keyframe does
 * not exist yet ("there is nothing to land on"), so in timeline order every
 * bridge a batch reached would fail and silently drop out of the film.
 *
 * A chain is a maximal run of consecutive targets in which every shot but the
 * last binds an end image and each next target is the shot it lands on
 * (`journeyNextInScene`, the owner admission reads through
 * `journeySuccessor`). Reversed, the landing renders -- keyframe, keyframe-QA
 * retakes and all -- before the bridge that lands on it is admitted. A landing
 * that is not a target (already done, approved or in flight) keeps its own
 * keyframe, and the bridges in front of it still render back to front.
 * Everything that is not a bridge keeps timeline order.
 *
 * EXCEPT A CHAIN WITH A DERIVED LANDING IN IT (§8bw), which walks FORWARD. A
 * derived landing's still is an edit of the still before it, so reversed it
 * would be drawn before its opening had a still and refused. Forward, each
 * still is drawn after the one it edits, and each bridge clip waits for its
 * landing's still and is taken right after it (`batchBridgeClipWaitsForLanding`,
 * `batchBridgeClipReleasedBy`): opening still, landing still, bridge clip.
 */
function landingsFirst(
  project: Project,
  targetIds: readonly string[],
  hardwareProfileId: string | null | undefined,
): string[] {
  const byId = new Map(project.shots.map((shot) => [shot.id, shot]));
  const bridges = (shotId: string): boolean => {
    const shot = byId.get(shotId);
    return !!shot && ltxPackageBindsEndImage(resolveLtxPackageId({
      shotPackageId: shot.ltxPackageId,
      projectPackageId: project.ltxPackageId,
      hardwareProfileId,
    }));
  };
  const derived = (shotId: string): boolean => {
    const shot = byId.get(shotId);
    return !!shot && shotIsDerivedLanding(project, shot);
  };
  const out: string[] = [];
  let start = 0;
  while (start < targetIds.length) {
    let end = start;
    while (end + 1 < targetIds.length && bridges(targetIds[end])) {
      const here = byId.get(targetIds[end])!;
      if (journeyNextInScene(project, here)?.id !== targetIds[end + 1]) break;
      end += 1;
    }
    const chain = targetIds.slice(start, end + 1);
    /* Every shot after the first is a landing of the one before it. */
    out.push(...(chain.slice(1).some(derived) ? chain : chain.reverse()));
    start = end + 1;
  }
  return out;
}

/**
 * Which shots a server-owned render batch should process, in the order it
 * processes them. Pure and testable. The order is persisted with the batch, so
 * a resumed batch keeps it.
 */
export function selectRenderBatchShotIds(
  project: Project,
  mode: RenderBatchMode,
  hardwareProfileId?: string | null,
): string[] {
  const shots = orderedShots(project).filter((shot) => !isShotInFlight(shot));
  if (mode === "finalize-high") {
    return shots.filter((shot) => shot.keyframe).map((shot) => shot.id);
  }
  if (mode === "keyframes-only") {
    // The storyboard-review pass: render + QA-gate every keyframe, animate
    // nothing. The board gets reviewed before a second batch spends GPU-minutes
    // per shot on clips.
    return shots
      .filter((shot) => shot.prompt.trim() && shot.status !== "approved"
        && (shot.stage !== "done" || landingStillOpeningChange(project, shot) !== null))
      .map((shot) => shot.id);
  }
  // auto-produce renders the same set as generate-all (already-done shots keep
  // their clips and go straight into the assembly). Both render clips, so both
  // put each bridge's landing first.
  //
  // A done shot whose BRIDGE clip no longer ends on the still the next shot
  // opens on is not done: its landing was retaken, cleared or moved after the
  // clip was kept (`bridgeClipLandingChange`), and assembled as it stands it
  // would cut from a picture that is not there. It renders again, after its
  // landing; the old take is kept in its takes. An approved shot is the
  // artist's verdict and stays; its readiness says the landing moved.
  //
  // Nor is a done LANDING whose still edits an opening still redrawn since
  // (`landingStillOpeningChange`, §8bw): its still is drawn again, after its
  // opening's, and its clip with it.
  return landingsFirst(
    project,
    shots
      .filter((shot) => shot.prompt.trim() && shot.status !== "approved"
        && (shot.stage !== "done" || bridgeClipLandingChange(project, shot) !== null
          || landingStillOpeningChange(project, shot) !== null))
      .map((shot) => shot.id),
    hardwareProfileId,
  );
}

export function resolveRenderBatchTerminal(
  state: Pick<RenderBatchState, "phase" | "failed" | "total">,
): Pick<RenderBatchState, "phase" | "error"> {
  if (state.phase === "stopping") {
    return { phase: "stopped", error: state.failed ? `${state.failed} shot(s) failed before stop.` : null };
  }
  if (state.failed > 0) {
    return {
      phase: "failed",
      error:
        state.failed === state.total
          ? `All ${state.total} shot(s) failed.`
          : `${state.failed} of ${state.total} shot(s) failed.`,
    };
  }
  return { phase: "completed", error: null };
}
