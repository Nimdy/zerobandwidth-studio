import "server-only";

import {
  addStoryboardPanel,
  createStoryboardBoard,
  deleteStoryboardPanel,
  getProject,
  markSceneBuilderShotPlanApplied,
} from "@/lib/projects/store";
import {
  STORYBOARD_MAX_PANELS,
  clampStoryboardHold,
  storyboardCameraMoveFromText,
  storyboardShotSizeFromText,
  type StoryboardBoardV1,
} from "@/lib/projects/storyboard-board-types";
import type { SceneBuilderShotPlanItemV1 } from "@/lib/projects/scene-builder-studio-types";
import { SceneBuilderStudioRefusalError } from "@/lib/projects/scene-builder-studio";

/**
 * A REVIEWED SCENE BUILDER PLAN BECOMES PANELS, NOT SHOTS (#61).
 *
 * Until 2026-09-01 the Scene Builder's adopt wrote Shots straight onto the
 * project -- the second door into the shot list beside the board processor,
 * and it enforced none of the processor's gates: no board approval, no cast
 * descriptor freeze, no framing warning, keyframe prompts copied raw. The
 * storyboard importer had already been moved onto the board for exactly that
 * reason ("a pasted storyboard becomes panels, not shots"). This does the same
 * for the Scene Builder, so there is ONE writer of shots again, and the Scene
 * Builder owns nothing after adopt: the analysis, the proofs and the receipts
 * stay in the session; the panels belong to the board.
 *
 * WHAT A PLAN ITEM BECOMES. The label is the beat; the keyframe prompt (the
 * opening-frame visual) is the sketch prompt; the timing is the hold; the
 * camera direction and the framing note are matched onto the board's own move
 * and shot-size vocabularies, so a panel arrives with its arrow and its chip.
 * The planner's motion beats are NOT carried: the board writes clip text from
 * each panel's own words with character names removed, because a name in clip
 * text is sung (AGENTS.md section 9). The beats stay readable in the session.
 *
 * SCOPE. A project-scoped plan refuses a board that already has panels unless
 * asked to replace them -- the importer's rule, because appending a second
 * scene 1 onto an existing scene 1 merges bands nobody asked to merge. A
 * scene-scoped plan replaces that scene's panels only.
 */
export type SceneBuilderAdoptOutcome =
  | { readonly outcome: "not-found" }
  | { readonly outcome: "board-not-empty"; readonly panelCount: number }
  | { readonly outcome: "too-many-panels"; readonly panelCount: number }
  | {
    readonly outcome: "adopted";
    readonly board: StoryboardBoardV1;
    readonly panelCount: number;
    readonly notes: readonly string[];
  };

export function sceneBuilderPlanItemToPanel(item: SceneBuilderShotPlanItemV1): {
  readonly beat: string;
  readonly sketchPrompt: string;
  readonly sceneNumber: number;
  readonly holdSeconds?: number;
  readonly camera: ReturnType<typeof storyboardCameraMoveFromText>;
  readonly shotSize?: ReturnType<typeof storyboardShotSizeFromText>;
} {
  const seconds = item.end - item.start;
  return {
    beat: item.label.trim() || `Scene ${item.sceneNumber} · ${item.order}`,
    sketchPrompt: (item.keyframePrompt ?? item.prompt).trim(),
    sceneNumber: item.sceneNumber,
    ...(Number.isFinite(seconds) && seconds > 0 ? { holdSeconds: clampStoryboardHold(seconds) } : {}),
    camera: storyboardCameraMoveFromText(item.camera),
    shotSize: storyboardShotSizeFromText(item.framing),
  };
}

export async function adoptSceneBuilderShotPlanAsPanels(input: {
  readonly projectId: string;
  readonly sessionId: string;
  readonly shotPlanId: string;
  readonly replaceProject: boolean;
}): Promise<SceneBuilderAdoptOutcome> {
  const project = await getProject(input.projectId);
  if (!project) return { outcome: "not-found" };
  const session = project.sceneBuilderStudio?.sessions.find((value) => value.id === input.sessionId);
  const plan = session?.shotPlan;
  const proof = session?.adoptedStyleProof;
  const selection = session?.selectedStyle;
  if (!session || !plan || plan.id !== input.shotPlanId || !proof || !selection) {
    throw new SceneBuilderStudioRefusalError("Reviewed Scene Builder Shot plan not found.");
  }
  if (
    plan.sourceSetSha256 !== session.sourceSetSha256
    || plan.styleConceptSha256 !== selection.conceptSha256
    || plan.styleProofRunId !== proof.runId
    || plan.styleProofArtifactSha256 !== proof.artifactSha256
  ) {
    throw new SceneBuilderStudioRefusalError("The reviewed Shot plan is stale against the current approved style.");
  }
  const concept = session.styleConcepts.find((value) => value.id === selection.conceptId);
  if (!concept || concept.sha256 !== selection.conceptSha256) {
    throw new SceneBuilderStudioRefusalError("The selected style Candidate is no longer exact.");
  }
  const sceneScope = session.scope.kind === "scene" ? session.scope.sceneNumber : null;
  if (sceneScope != null && plan.items.some((item) => item.sceneNumber !== sceneScope)) {
    throw new SceneBuilderStudioRefusalError(`Scene ${sceneScope} plan contains another Scene.`);
  }

  const board = project.storyboardBoard
    ?? await createStoryboardBoard(input.projectId, "Scene Builder board");
  if (!board) return { outcome: "not-found" };

  const items = [...plan.items].sort((a, b) => a.sceneNumber - b.sceneNumber || a.start - b.start || a.order - b.order);
  const replacing = sceneScope != null
    ? board.panels.filter((panel) => panel.sceneNumber === sceneScope)
    : input.replaceProject ? [...board.panels] : [];
  if (sceneScope == null && board.panels.length > 0 && !input.replaceProject) {
    return { outcome: "board-not-empty", panelCount: board.panels.length };
  }
  if (board.panels.length - replacing.length + items.length > STORYBOARD_MAX_PANELS) {
    return { outcome: "too-many-panels", panelCount: board.panels.length - replacing.length + items.length };
  }

  for (const panel of replacing) await deleteStoryboardPanel(input.projectId, panel.id);

  let written = 0;
  let matchedCameras = 0;
  let matchedSizes = 0;
  for (const item of items) {
    const panel = sceneBuilderPlanItemToPanel(item);
    if (!panel.sketchPrompt) continue;
    const stored = await addStoryboardPanel(input.projectId, panel);
    if (!stored) continue;
    written += 1;
    if (panel.camera !== "static") matchedCameras += 1;
    if (panel.shotSize) matchedSizes += 1;
  }
  if (written === 0) return { outcome: "board-not-empty", panelCount: 0 };

  await markSceneBuilderShotPlanApplied({
    projectId: input.projectId, sessionId: session.id, shotPlanId: plan.id,
  });

  const notes: string[] = [
    `${written} panel${written === 1 ? "" : "s"} adopted onto the board: ${matchedCameras} with a camera move `
    + `matched from the plan's words and ${matchedSizes} with a framing chip. Sketch them, approve the board, `
    + "and Build writes the shots -- the Scene Builder owns nothing after this.",
  ];
  if (items.some((item) => item.motionBeats?.length || item.motionPrompt)) {
    notes.push(
      "The plan's motion beats were not carried onto the panels. The board writes clip text from each "
      + "panel's own words with character names removed, because a name in clip text is sung. The beats stay "
      + "readable in the Scene Builder session.",
    );
  }
  const updated = await getProject(input.projectId);
  const finalBoard = updated?.storyboardBoard;
  if (!finalBoard) return { outcome: "not-found" };
  return { outcome: "adopted", board: finalBoard, panelCount: written, notes };
}
