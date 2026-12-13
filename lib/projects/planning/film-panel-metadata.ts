import { parseFilmPanelMetadata, type FilmPanelMetadataV1 } from "@/lib/projects/film-board-types";
import { filmDirectorSceneOf, type FilmScenePlanV1, type FilmShotPlanV1, type FilmPlannedShotV1 } from "./film-plan";
import { planningJsonValue, planningSha } from "./staleness";

/**
 * Called only after the recorded reader verifies the entire shot artifact against its accepted sources.
 *
 * `scenePlan` is the timing the shot artifact was planned against. When it stores its scenes' ids (v2 sequences) the
 * metadata names the Director's scene the shot sits in, so the panel and the Shot built from it carry it; an earlier
 * timing stores none and its metadata stays byte-identical to what it has always projected, so every panel and Shot
 * already written from it still verifies.
 */
export function filmPanelMetadataForShot(plan: FilmShotPlanV1, shot: FilmPlannedShotV1, artifactId: string, scenePlan?: Pick<FilmScenePlanV1, "scenes">): FilmPanelMetadataV1 {
  const scene = scenePlan ? filmDirectorSceneOf(scenePlan, shot.sceneId, shot.slot) : null;
  const metadata: FilmPanelMetadataV1 = {
    version: 1, timing: "frames", sourceSha256: shot.sourceSha256, clockSha256: shot.clockSha256,
    castPolicySha256: shot.castPolicySha256, scenePlanSha256: plan.scenePlanSha256,
    shotPlanSha256: planningSha(planningJsonValue(plan)), artifactId,
    sceneId: shot.sceneId, shotId: shot.id, slot: shot.slot,
    ...(scene?.recorded ? { directorSceneId: scene.id } : {}),
    fps: plan.fps,
    startFrame: shot.startFrame, durationFrames: shot.durationFrames,
    dialogue: shot.dialogue, coverageLineIds: shot.coverageLineIds,
  };
  if (!plan.shots.includes(shot) || !parseFilmPanelMetadata(metadata)) throw new Error("The Film panel cannot be projected from this shot/timing declaration.");
  return metadata;
}
