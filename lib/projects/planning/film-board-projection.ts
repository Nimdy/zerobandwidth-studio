import { filmPanelMetadataForShot } from "./film-panel-metadata";
import type { FilmComposedPanel } from "./film-compose";
import { readFilmShotContent, composeRecordedFilmShotProposal } from "./film-shot-proposal";
import type { StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { Project } from "@/lib/projects/types";
import { parseFilmPanelMetadata, type FilmPanelMetadataV1 } from "@/lib/projects/film-board-types";
import { filmBoardProjectErrors } from "@/lib/projects/film-board-sources";
import { FILM_ARTIFACT_KINDS } from "./film-types";
import { readFilmShotPlan, validateFilmScenePlanSource, type FilmScenePlanV1, type FilmShotPlanV1, type FilmPlanMaterial, type FilmPlannedShotV1 } from "./film-plan";
import { planningJsonValue, planningSha, type PlanningArtifact } from "./staleness";

export type FilmProjectionArtifact = Pick<PlanningArtifact, "id" | "projectId" | "kind" | "key" | "status" | "contentSha" | "content">;
export interface FilmProjectionRecord {
  readonly artifact: FilmProjectionArtifact;
  readonly scenePlan: FilmScenePlanV1;
  readonly material: FilmPlanMaterial;
}
export { filmPanelMetadataForShot } from "./film-panel-metadata";
function same(a: unknown, b: unknown): boolean { try { return planningSha(planningJsonValue(a)) === planningSha(planningJsonValue(b)); } catch { return false; } }
/**
 * Authenticating records/current accepted identities belongs to the server reader.
 * This pure check then verifies every quoted line, speaker binding, frame and cast
 * against those records. Internally consistent edited metadata cannot relabel them.
 */
export function filmBoardProjectionErrors(project: Project, records: readonly FilmProjectionRecord[]): readonly { readonly panelId: string; readonly reason: string }[] {
  const errors = [...filmBoardProjectErrors(project)], board = project.storyboardBoard;
  if (!board || !board.panels.some((panel) => panel.film !== undefined || panel.plan?.timing === "frames")) return errors;
  return [...errors, ...projectionErrors(project, board.panels, records, true)];
}
/** A scene may be projected before its neighbours. Its own complete accepted shot list is still mandatory. */
export function filmSectionProjectionErrors(project: Project, sceneNumber: number, panels: readonly StoryboardPanelV1[], record: FilmProjectionRecord): readonly { readonly panelId: string; readonly reason: string }[] {
  const errors = projectionErrors(project, panels, [record], false);
  if (!panels.length || Array.from(panels).some((panel) => !panel || panel.sceneNumber !== sceneNumber)) errors.push({ panelId: panels[0]?.id ?? "", reason: "The Film section must contain this source scene's complete accepted shot list." });
  return errors;
}
function projectionErrors(project: Project, panels: readonly StoryboardPanelV1[], records: readonly FilmProjectionRecord[], complete: boolean): { panelId: string; reason: string }[] {
  const errors: { panelId: string; reason: string }[] = [];
  const first = panels[0]?.id ?? "", add = (panelId: string, reason: string) => errors.push({ panelId, reason });
  const expected = new Map<string, { metadata: FilmPanelMetadataV1; sceneNumber: number; shot: FilmPlannedShotV1; panel: FilmComposedPanel | null }>();
  const scenePlans = new Map<string, FilmScenePlanV1>(), artifactIds = new Set<string>(), sceneIds = new Set<string>();
  for (const record of Array.from(records)) {
    try {
      const { artifact, scenePlan, material } = record;
      if (artifactIds.has(artifact.id) || artifact.projectId !== project.id || artifact.kind !== FILM_ARTIFACT_KINDS.shots || artifact.status !== "accepted"
        || planningSha(artifact.content) !== artifact.contentSha) throw new Error("The Film shot artifact identity or content is not the accepted project record.");
      artifactIds.add(artifact.id);
      const currentPlan = validateFilmScenePlanSource(scenePlan, material); if (!currentPlan.ok) throw new Error(currentPlan.error);
      if (scenePlan.status !== "ready") throw new Error("The accepted Film scene timeline is unresolved or conflicts with its target duration.");
      const parsed = readFilmShotContent(artifact.content, scenePlan, material); if (!parsed.ok) throw new Error(parsed.error);
      if (!parsed.value.proposal) throw new Error("The Film shot artifact has no recorded exact preview; accept a new proposal before current projection or build.");
      const shots = parsed.value.plan, scene = scenePlan.scenes.find((row) => row.sceneId === shots.sceneId);
      if (!scene || artifact.key !== shots.sceneId || sceneIds.has(shots.sceneId)) throw new Error("The Film board has duplicate or mismatched accepted source scene artifacts.");
      sceneIds.add(shots.sceneId); scenePlans.set(shots.scenePlanSha256, scenePlan);
      const composition = parsed.value.proposal ? composeRecordedFilmShotProposal(parsed.value.proposal, scenePlan, material, artifact.id) : null;
      if (composition && !composition.ok) throw new Error(composition.errors.map((row) => row.message).join(" "));
      for (const shot of shots.shots) {
        if (expected.has(shot.id)) throw new Error("The Film board has duplicate source shot identities.");
        expected.set(shot.id, { metadata: composition?.ok ? composition.shots.find((entry) => entry.shotId === shot.id)!.panel.film : filmPanelMetadataForShot(shots, shot, artifact.id, scenePlan), sceneNumber: scene.sceneNumber, shot, panel: composition?.ok ? composition.shots.find((entry) => entry.shotId === shot.id)!.panel : null });
      }
    } catch (error) { add(first, error instanceof Error ? error.message : "The accepted Film projection record is invalid."); }
  }
  if (scenePlans.size !== 1) add(first, "The Film board must project one complete accepted scene timeline.");
  if (complete) for (const plan of scenePlans.values()) if (plan.scenes.some((scene) => !sceneIds.has(scene.sceneId))) add(first, "An accepted source scene is missing from the Film board. Finish its shot plan and projection before approval.");
  const seen = new Set<string>();
  for (const panel of Array.from(panels)) {
    if (!panel || typeof panel !== "object") { add(first, "The Film section has a missing panel."); continue; }
    const metadata = parseFilmPanelMetadata(panel.film), row = metadata ? expected.get(metadata.shotId) : null;
    if (!row || !metadata || seen.has(metadata.shotId)) { add(panel.id, "The Film panel is missing, duplicating or naming a shot outside the accepted projection."); continue; }
    seen.add(metadata.shotId);
    if (!same(metadata, row.metadata)) add(panel.id, "The Film panel's source dialogue, speaker binding, identity or frame timing differs from its exact accepted shot artifact.");
    if (panel.sceneNumber !== row.sceneNumber) add(panel.id, "The Film panel names another source scene's board band.");
    const visual = row.shot.visual, plan = panel.plan;
    if (!plan || plan.artifactId !== row.metadata.artifactId || plan.slot !== row.shot.slot
      || plan.placeId !== visual.placeId || plan.facetId !== visual.facetId || !same(plan.presence, visual.presence)) {
      add(panel.id, "The Film panel's place or ordered cast differs from its exact accepted shot artifact.");
    }
    const composed = row.panel;
    if (composed && (panel.sketchPrompt !== composed.sketchPrompt || panel.beat !== composed.beat || panel.seed !== composed.seed
      || panel.holdSeconds !== composed.holdSeconds || (panel.camera ?? "static") !== composed.camera
      || (panel.shotSize ?? "unset") !== composed.shotSize || (panel.subjectPlacement ?? "unset") !== composed.subjectPlacement
      || (panel.subjectPosture ?? "unset") !== composed.subjectPosture || (panel.castExcluded === true) !== composed.castExcluded
      || !same(panel.plan, composed.plan) || (panel.subjectArrows ?? []).length > 0 || !!panel.motion || !!panel.cameraDestination)) {
      add(panel.id, "The Film panel's words, seed, picture or motion changed outside its accepted preview. Record and accept that intentional edit in the Film shot proposal before building.");
    }
  }
  if (seen.size !== expected.size) add(first, "The Film board is missing an accepted shot; it cannot silently shorten the source timeline.");
  return errors;
}
