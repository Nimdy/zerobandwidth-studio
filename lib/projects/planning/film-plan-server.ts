import { readFilmShotContent } from "./film-shot-proposal";
import { FILM_CAST_POLICY_REF } from "./film-visual";
import "server-only";
import type { Project } from "@/lib/projects/types";
import type { PlanningPassContext } from "./registry";
import { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS } from "./film-types";
import { PLANNING_SOURCE_REFS } from "./sources";
import { recordedFilmClock, recordedFilmCastPolicy } from "./film-sources-server";
import { recordedFilmDesign, recordedFilmDesignInput, acceptedFilmPitch, FILM_DESIGN_REFS as R, filmPlaceRef } from "./film-design-server";
import { parseFilmDesignStyleV1, parseFilmPresenceV1, parseFilmPlaceV1, parseFilmPropsV1 } from "./film-design";
import { parseFilmScenePlanV1, validateFilmScenePlanSource, readFilmShotPlan, filmDirectorScenes, type FilmPlanMaterial, type FilmScenePlanV1 } from "./film-plan";
import { parseFilmBlocking } from "./film-blocking";
import type { FilmBlocking } from "./film-continuity";

export const FILM_SCENE_PLAN_REF = `${FILM_ARTIFACT_KINDS.scenes}:`;
export const filmShotPlanRef = (sceneId: string): string => `${FILM_ARTIFACT_KINDS.shots}:${sceneId}`;
export const filmBlockingRef = (sceneId: string): string => `${FILM_ARTIFACT_KINDS.blocking}:${sceneId}`;
export const FILM_PLAN_BASE_REFS = [R.words, FILM_SOURCE_REFS.clock, FILM_CAST_POLICY_REF, R.notes, R.look,
  PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles, R.style, R.presence, R.props] as const;
export function filmPlanInputRefs(project: Pick<Project, "id">): readonly string[] {
  return [...FILM_PLAN_BASE_REFS, ...(acceptedFilmPitch(project)?.places.map((place) => filmPlaceRef(place.id)) ?? [])];
}
/** Reads only admitted identities. A stale design cannot be relabeled with a current raw-source or choice digest. */
export function recordedFilmPlanMaterial(context: PlanningPassContext): FilmPlanMaterial {
  const { notes, pitch } = recordedFilmDesign(context), clock = recordedFilmClock(context), castPolicy = recordedFilmCastPolicy(context);
  const designLineage = [R.words, R.notes, R.look, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles];
  // The style is a relevant recorded design identity even though timing does not reinterpret its medium or palette.
  const style = recordedFilmDesignInput(context, R.style, parseFilmDesignStyleV1, designLineage);
  const presence = recordedFilmDesignInput(context, R.presence, parseFilmPresenceV1, designLineage);
  const places = pitch.places.map((place) => recordedFilmDesignInput(context, filmPlaceRef(place.id), parseFilmPlaceV1, [...designLineage, R.style]));
  const props = recordedFilmDesignInput(context, R.props, parseFilmPropsV1, [...designLineage, R.style, R.presence, ...places.map((place) => filmPlaceRef(place.id))]);
  return { notes: notes.notes, clock, castPolicy, pitch, style, presence, places, props };
}
export function recordedFilmScenePlan(context: PlanningPassContext) {
  const material = recordedFilmPlanMaterial(context);
  const refs = [...FILM_PLAN_BASE_REFS, ...material.pitch.places.map((place) => filmPlaceRef(place.id))];
  const declaration = recordedFilmDesignInput(context, FILM_SCENE_PLAN_REF, parseFilmScenePlanV1, refs);
  const verified = validateFilmScenePlanSource(declaration, material); if (!verified.ok) throw new Error(verified.error);
  return { material, plan: verified.value };
}
/**
 * One story unit's accepted blocking, as the shot pass recorded it: written against the same timing, places, cast and
 * props as the shot list it is read for, and compiled again from its owned parts.
 */
export function recordedFilmBlocking(context: PlanningPassContext, material: FilmPlanMaterial, plan: FilmScenePlanV1, sceneId: string): FilmBlocking {
  const unit = plan.scenes.find((scene) => scene.sceneId === sceneId);
  if (!unit) throw new Error("The Film blocking names no scene of the accepted timing.");
  const refs = [...FILM_PLAN_BASE_REFS, ...material.pitch.places.map((place) => filmPlaceRef(place.id)), FILM_SCENE_PLAN_REF];
  return recordedFilmDesignInput(context, filmBlockingRef(sceneId), (value) => parseFilmBlocking(value, { unit, directorScenes: filmDirectorScenes(plan), material }), refs);
}
/** Future projection must call this against the artifact's recorded context, never today's accepted design. */
export function recordedFilmShotPlan(context: PlanningPassContext, sceneId: string) {
  const { material, plan } = recordedFilmScenePlan(context);
  const refs = [...FILM_PLAN_BASE_REFS, ...material.pitch.places.map((place) => filmPlaceRef(place.id)), FILM_SCENE_PLAN_REF];
  const content = recordedFilmDesignInput(context, filmShotPlanRef(sceneId), (value) => readFilmShotContent(value, plan, material), refs);
  const shots = content.plan;
  if (shots.sceneId !== sceneId) throw new Error("The recorded Film shot artifact names another source scene.");
  return { material, plan, shots, proposal: content.proposal };
}
