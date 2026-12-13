import "server-only";
import { readLocalArtifactWithIdentity } from "../local-artifact-identity";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { adoptFilmPlacePicture, createLocation, listLocations } from "../location-store";
import { withLibraryDestructiveMaintenance } from "../destructive-admission";
import { getProject } from "../store";
import type { Project } from "../types";
import { currentAcceptedPlanningArtifact, listPlanningArtifactVersions } from "./artifact-store";
import { writtenFromPicture } from "./finding-stops";
import { filmLookConcept } from "./film-look-proofs";
import { chosenFilmPitch } from "./film-look-types";
import { FILM_ARTIFACT_KINDS } from "./film-types";
import { refusalText } from "@/lib/server/refusal-text";

/**
 * A PLACE IS WRITTEN FROM THE PICTURE IT WAS CHOSEN BY (owner's film, 2026-12-04). The artist approved each season by its
 * look's picture. The place was then written with no picture, so the Director added a dock, a cave and an iron gate, and the
 * place was drawn from those words: three of four came back as somewhere else. A film place now has its Canvas location, with
 * that picture, before it is written; `film-design-place@7` lists what the picture shows and lets the place name nothing else.
 */
const pitchOf = (projectId: string) => { const look = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.look, ""); return look ? chosenFilmPitch(look.content) : null; };

/** The library location a place of the chosen look is written from: the one the look bound, else the one made from its picture. */
export async function filmPlaceHome(project: Pick<Project, "id"> & Partial<Pick<Project, "storyboardBoard">>, place: { readonly id: string; readonly locationId?: string }): Promise<string | undefined> {
  if (place.locationId) return place.locationId;
  const home = (await listLocations()).find((row) => row.image && row.filmPlace?.projectId === project.id && row.filmPlace.placeId === place.id);
  if (!home) return undefined;
  /* Another look was chosen since: its own picture is the one to write from. */
  const concept = filmLookConcept((project.storyboardBoard ?? (await getProject(project.id))?.storyboardBoard)?.concepts ?? undefined, pitchOf(project.id), place.id);
  return concept?.id === home.filmPlace!.conceptId ? home.id : undefined;
}

export interface FilmPlaceHomes { readonly places: readonly string[]; readonly failed: string | null }
/**
 * Gives every place of the chosen look its location and picture. `accepted`: also the places already accepted from their own
 * words, which the artist asked to have written again; without it those are left exactly as they are.
 */
export async function ensureFilmPlaceHomes(projectId: string, options: { readonly accepted?: boolean; readonly project?: typeof getProject; readonly maintain?: typeof withLibraryDestructiveMaintenance } = {}): Promise<FilmPlaceHomes> {
  const project = await (options.project ?? getProject)(projectId), pitch = pitchOf(projectId), places: string[] = [];
  if (!project || !pitch) return { places, failed: null };
  const kept = new Map(pitch.places.flatMap((place) => {
    const id = (currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.place, place.id)?.content as { locationId?: unknown } | null | undefined)?.locationId;
    return typeof id === "string" ? [[place.id, id] as const] : [];
  }));
  let failed: string | null = null;
  for (const place of pitch.places) {
    if (place.locationId || kept.has(place.id) && !options.accepted) continue;
    const concept = filmLookConcept(project.storyboardBoard?.concepts ?? undefined, pitch, place.id);
    if (!concept?.art?.ref) continue;
    try {
      const library = await listLocations(), home = library.find((row) => row.filmPlace?.projectId === projectId && row.filmPlace.placeId === place.id) ?? library.find((row) => row.id === kept.get(place.id));
      if (home?.image && home.filmPlace?.conceptId === concept.id) continue;
      const picture = await readLocalArtifactWithIdentity(concept.art.ref), frame = pitch.keyFrames.find((entry) => entry.placeId === place.id);
      const description = [place.oneLine, frame?.words].filter(Boolean).map((text) => `${text!.trim().replace(/[.!?]?$/, "")}.`).join(" ");
      const id = home?.id ?? (await createLocation({ name: place.name, description })).id;
      const adopt = async () => adoptFilmPlacePicture(id, { description, siblings: [...kept.values()].filter((other) => other !== id),
        image: await saveOutputFile(`location-library/${id}`, `look-${Date.now()}${/\.[a-z0-9]+$/i.exec(concept.art!.ref.filename)?.[0] ?? ".png"}`, picture.bytes),
        filmPlace: { projectId, placeId: place.id, conceptId: concept.id, pictureSha256: picture.sha256 } });
      /* A record made just now is in nobody's hands; one the film already uses is changed only while nothing renders from it. */
      const adopted = home ? await (options.maintain ?? withLibraryDestructiveMaintenance)(id, "Use a place's picture from its look", adopt) : await adopt();
      if (adopted) places.push(place.id); else failed ??= `${place.name} is being drawn`;
    } catch (error) { failed ??= refusalText(error, "the detail is in the server log", "Giving a film place its look's picture failed"); }
  }
  return { places, failed };
}
/** Whether a library location was made for one of this film's places, from its look's picture. */
export const isFilmPlaceHome = async (projectId: string, locationId: string): Promise<boolean> => (await listLocations()).some((row) => row.id === locationId && row.filmPlace?.projectId === projectId);
/**
 * Places with their look's picture whose newest words were not written from it: a rewrite that could not start, or was stopped,
 * left them saying "Written" with nothing in the queue and nothing to press (owner's film, 2026-12-04).
 */
export async function filmPlacesNotFromPicture(projectId: string): Promise<string[]> {
  const pitch = pitchOf(projectId), locations = await listLocations(), out: string[] = [];
  for (const place of pitch?.places ?? []) {
    const home = locations.find((row) => row.image && row.filmPlace?.projectId === projectId && row.filmPlace.placeId === place.id);
    const newest = listPlanningArtifactVersions(projectId, FILM_ARTIFACT_KINDS.place, place.id).filter((row) => row.status === "draft" || row.status === "accepted").sort((a, b) => b.version - a.version)[0];
    if (home && newest && !writtenFromPicture(newest.findings)) out.push(place.id);
  }
  return out;
}
