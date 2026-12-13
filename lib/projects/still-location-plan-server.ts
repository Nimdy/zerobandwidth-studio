import "server-only";
import { currentAcceptedPlanningArtifact } from "./planning/artifact-store";
import { parseFilmAnglesV1, type FilmAngleV1 } from "./planning/film-angles";
import { parseFilmPlaceV1 } from "./planning/film-design";
import { FILM_ARTIFACT_KINDS } from "./planning/film-types";
import { stillLocationOptions } from "./artist-still-direction-authority";
import { setupStillLocationView, spreadStillLocationViews, type PlannedStillLocationView } from "./still-location-view";
import { getPlanningArtifact } from "./planning/artifact-store";
import { blockingSetup } from "./planning/film-continuity";
import { parseFilmPanelMetadata } from "./film-board-types";
import type { FilmShotPlanV1 } from "./planning/film-plan";
import type { Project, Shot } from "./types";

/**
 * The set-up a version-2 (blocked) Film shot is planned from, read off the exact shot list its panel was projected from;
 * null for every other shot, which reads exactly as before.
 */
function blockedSetupOf(project: Project, shot: Shot): { readonly kind: "wide" | "side" | "closer"; readonly toward: string } | null {
  const panel = shot.storyboardPanelId ? project.storyboardBoard?.panels?.find((row) => row.id === shot.storyboardPanelId) ?? null : null;
  const metadata = panel ? parseFilmPanelMetadata(panel.film) : null;
  if (!metadata || (shot.film && shot.film.shotId !== metadata.shotId)) return null;
  const artifact = getPlanningArtifact(metadata.artifactId);
  if (!artifact || artifact.projectId !== project.id || artifact.kind !== FILM_ARTIFACT_KINDS.shots) return null;
  const plan = (artifact.content as { plan?: FilmShotPlanV1 } | null)?.plan;
  if (!plan || plan.version !== 2 || !plan.blocking) return null;
  const setupId = plan.shots.find((row) => row.id === metadata.shotId)?.continuity?.setupId;
  const setup = setupId ? blockingSetup(plan.blocking, setupId) : null;
  return setup ? { kind: setup.kind, toward: setup.toward } : null;
}

/**
 * WHICH VIEW OF ITS PLACE A FILM SHOT'S STILL STARTS FROM, as the Director planned it (2026-11-17), spread across the
 * place's kept views (2026-11-18).
 *
 * A film shot is built from its board panel, whose plan names the film place and the part of it the shot shows
 * (`plan.placeId`, `plan.facetId`; held to the accepted shot list by `film-board-projection`). The accepted film place
 * names the library location it is kept as (`locationId`), which the board holds as a place card with a frozen
 * descriptor; the accepted locations plan (`film.design.angles`) gives each place's parts their angles. This reads
 * those three for every shot of the same library location, in the project's shot order, and hands them to
 * `spreadStillLocationViews`: a shot takes the kept view its part of the place is planned with, and the place's other
 * shots take turns across its wide and its kept coverage views, so consecutive shots do not start from one picture.
 *
 * Null for any shot the plan does not reach: not a film panel, no place, a place kept as no library location, or one
 * not on the board with a frozen picture. A read; it writes nothing and draws nothing.
 */
export function plannedStillLocationViewFor(project: Project, shot: Shot): PlannedStillLocationView | null {
  const places = new Map<string, string | null>();
  const placeLocation = (placeId: string): string | null => {
    if (!places.has(placeId)) {
      const artifact = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.place, placeId);
      const place = artifact ? parseFilmPlaceV1(artifact.content) : null;
      places.set(placeId, place?.ok ? place.value.locationId ?? null : null);
    }
    return places.get(placeId) ?? null;
  };
  /** The shot's place, part and library location, or null when the plan does not reach it. */
  const planOf = (entry: Shot): { placeId: string; facetId: string | null; locationId: string } | null => {
    const panel = entry.storyboardPanelId ? project.storyboardBoard?.panels?.find((row) => row.id === entry.storyboardPanelId) ?? null : null;
    const plan = panel?.plan;
    if (!panel || !plan || !(panel.film !== undefined || plan.timing === "frames") || !plan.placeId) return null;
    /* A shot built from an earlier projection of this panel is not this panel's shot. */
    if (entry.film && panel.film && entry.film.shotId !== panel.film.shotId) return null;
    const locationId = placeLocation(plan.placeId);
    return locationId ? { placeId: plan.placeId, facetId: plan.facetId ?? null, locationId } : null;
  };
  const mine = planOf(shot);
  if (!mine) return null;
  const location = stillLocationOptions(project).find((entry) => entry.locationId === mine.locationId);
  if (!location) return null;
  /* A shot planned from its scene's blocking binds its set-up's kept view as its one angle; the spread never moves it. */
  const setup = blockedSetupOf(project, shot);
  if (setup) return setupStillLocationView({ setup, location });
  const anglesArtifact = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.angles, "");
  const angles = anglesArtifact ? parseFilmAnglesV1(anglesArtifact.content) : null;
  const anglesOf = (placeId: string): readonly FilmAngleV1[] => (angles?.ok ? angles.value.places.find((row) => row.placeId === placeId)?.angles ?? [] : []);
  /* Every shot of this library location, in shot order; this shot is always among them. */
  /* A blocked shot holds its set-up's view and takes no turn, so the place's other shots spread exactly as they did without it. */
  const shots = (Array.isArray(project.shots) ? project.shots : [shot]).flatMap((entry) => {
    const plan = entry.id === shot.id ? mine : planOf(entry);
    return plan && plan.locationId === mine.locationId && (entry.id === shot.id || !blockedSetupOf(project, entry)) ? [{ shotId: entry.id, facetId: plan.facetId, angles: anglesOf(plan.placeId) }] : [];
  });
  if (!shots.some((entry) => entry.shotId === shot.id)) shots.push({ shotId: shot.id, facetId: mine.facetId, angles: anglesOf(mine.placeId) });
  return spreadStillLocationViews({ location, shots }).get(shot.id) ?? null;
}
