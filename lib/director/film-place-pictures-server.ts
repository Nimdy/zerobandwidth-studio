import "server-only";
import { drawLocationAngle, readLocationAngles } from "@/lib/projects/location-angles-server";
import { filmAngleDraws, filmAngleLocationIds, filmPlaceViews } from "./film-angle-pictures";
import { parseLocationEstablishingWorkflowPackageRequest } from "@/lib/projects/location-workflow-package-contract";
import { admitLocationEstablishingWorkflowPackage } from "@/lib/projects/location-workflow-package-server";
import type { PlanningStageRow } from "@/lib/api-client";
import { refusalText } from "@/lib/server/refusal-text";

/**
 * THE LAST PLACE'S PRESS DRAWS THEM ALL (owner, 2026-12-04: "the AI director should be making them in canvas", and of a draw
 * button beside work already under way: "hate to have a new user clicking [things] and causing dup efforts"). The press says how
 * many it draws. Each picture is the exact request Canvas sends for that place, through the same admission, which refuses a
 * place already being drawn; it waits for a planning pass that is writing.
 */
export interface FilmPlacePictureDependencies {
  readonly reading: typeof readLocationAngles;
  readonly draw: typeof admitLocationEstablishingWorkflowPackage;
}
export interface FilmPlacePictures { readonly started: number; readonly failed: string | null }

/** Draws every accepted place that has no picture, once no place is left to accept; none before that. */
export async function drawFilmPlacePictures(stages: readonly PlanningStageRow[], locationIds: readonly string[], overrides: Partial<FilmPlacePictureDependencies> = {}): Promise<FilmPlacePictures> {
  const deps: FilmPlacePictureDependencies = { reading: readLocationAngles, draw: admitLocationEstablishingWorkflowPackage, ...overrides };
  const places = (stages.find((row) => row.stage === "film-design-place")?.keys ?? []).filter((key) => !key.orphaned);
  if (!places.length || places.some((key) => key.status !== "accepted")) return { started: 0, failed: null };
  let started = 0, failed: string | null = null;
  for (const locationId of new Set(locationIds)) {
    try {
      const need = (await deps.reading(locationId))?.picture;
      if (!need?.request || need.drawing) continue;
      await deps.draw({ locationId, intent: parseLocationEstablishingWorkflowPackageRequest(JSON.stringify(need.request)) });
      started += 1;
    } catch (error) { failed ??= refusalText(error, "the detail is in the server log", "Drawing a place's picture failed"); }
  }
  return { started, failed };
}

/**
 * THE YES TO THE ANGLES DRAWS THEM (owner, 2026-12-04: the plan read as twenty lines, then asked about something else). What the
 * card would draw with the plan accepted, through the same owner, which refuses an angle already being drawn.
 */
export async function drawFilmPlaceAngles(artifacts: Parameters<typeof filmAngleLocationIds>[0], overrides: { readonly reading?: typeof readLocationAngles; readonly draw?: typeof drawLocationAngle } = {}): Promise<FilmPlacePictures> {
  const read = overrides.reading ?? readLocationAngles, draw = overrides.draw ?? drawLocationAngle;
  let started = 0, failed: string | null = null;
  try {
    const readings = Object.fromEntries(await Promise.all(filmAngleLocationIds(artifacts).map(async (id) => [id, await read(id)] as const)));
    for (const { locationId, ...angle } of filmAngleDraws(filmPlaceViews({ artifacts, readings }) ?? [])) {
      try { await draw(locationId, angle); started += 1; }
      catch (error) { failed ??= refusalText(error, "the detail is in the server log", "Drawing a place's angle failed"); }
    }
  } catch (error) { failed ??= refusalText(error, "the detail is in the server log", "Reading the places to draw failed"); }
  return { started, failed };
}
