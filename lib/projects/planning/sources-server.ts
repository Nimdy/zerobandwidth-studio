import "server-only";
import { listCharacters } from "@/lib/projects/character-store";
import { listStyles } from "@/lib/projects/style-store";
import type { Project } from "@/lib/projects/types";
import { acceptedPlanningContentShas, listPlanningArtifactVersions } from "./artifact-store";
import { planningBaseSourceShas, planningGuidanceSourceShas } from "./job-store";
import { filmPlanningSourceShas } from "./film-sources-server";
import { currentFilmAdoptedDesigns, FILM_ADOPTED_DESIGNS_REF, FilmAdoptedDesignSourceError } from "./film-adopted-design-source-server";
import { FILM_LIBRARY_REF, filmEffectiveCastable, filmLibraryOverrideRefs } from "./film-library";
import { filmLibraryOverrideShas, filmLibrarySourceSha } from "./film-library-server";
import { planningLookPartsKey } from "./library-scope";
import { filmLookPartsValue, filmPresencePartsValue } from "./film-library-impact";
import { FILM_SOURCE_REFS } from "./film-types";
import { filmPlaceReadingSourceShas } from "./film-place-reading-server";
import { filmPlaceInventorySourceShas } from "./film-place-inventory-server";
import { planningScopeInputShas } from "./read-scope";
import {
  PLANNING_SOURCE_REFS,
  planningCastableDigest,
  planningCastDigest,
  planningDigestSha,
  planningSongDigest,
  planningStylesDigest,
  planningWordsDigest,
  type PlanningCastDigest,
  type PlanningStylesDigest,
} from "./sources";

/**
 * The project sources a pass may read, as they are NOW, and their shas: what
 * a stage's `inputs()` records and what staleness compares against (see
 * `sources.ts`). Everything is read by this project's id; the two libraries
 * are the install-wide reads, the characters only as far as casting reads
 * them and the styles only as far as a pitch copies them.
 */

export async function planningCastLibrary(): Promise<PlanningCastDigest> {
  return planningCastDigest(await listCharacters());
}

/** The artist's rendering styles as a pitch reads them (`planningStylesDigest`). */
export async function planningStyleLibrary(): Promise<PlanningStylesDigest> {
  return planningStylesDigest(await listStyles());
}

/**
 * Who this project may cast NOW: the library, or only this piece's own
 * officials when the artist turned the library off (`planningCastableDigest`).
 * What a guard holds a chosen pitch or a presence to at accept time.
 */
export async function planningCastableLibrary(project: Pick<Project, "directorCastsLibrary" | "storyboardBoard" | "filmLibrary">): Promise<PlanningCastDigest> {
  return planningCastableDigest(project, await planningCastLibrary());
}

/**
 * WHO THIS FILM MAY CAST NOW, AFTER ITS SWAPS AND REMOVALS
 * (`filmEffectiveCastable`): what a Film guard holds a chosen pitch or a cast
 * design to. A Film pass reads the same through its recorded inputs.
 */
export async function filmCastableLibrary(project: Pick<Project, "directorCastsLibrary" | "storyboardBoard" | "filmLibrary">): Promise<PlanningCastDigest> {
  const library = await planningCastLibrary();
  return filmEffectiveCastable(planningCastableDigest(project, library), library, project);
}

/**
 * THE PARTS OF EVERY FILM LOOK VERSION THIS PROJECT HOLDS (library-scope.ts),
 * by content sha, under `planningLookPartsKey`: what lets staleness hold a
 * later stage to only the parts of the look it reads. Computed from the stored
 * content, so a look version carried forward with a binding replaced is
 * recognised by what it says, not by what it claims. Entries under a key no
 * planning kind can have; nothing records them as an input.
 */
export function filmLookPartShas(projectId: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [kind, ref, value] of [["film.look", "film.look:", filmLookPartsValue], ["film.design.presence", "film.design.presence:", filmPresencePartsValue]] as const) {
    for (const version of listPlanningArtifactVersions(projectId, kind, "")) {
      const key = planningLookPartsKey(ref, version.contentSha);
      if (out.has(key)) continue;
      const parts = value(version.content);
      if (parts) out.set(key, parts);
    }
  }
  return out;
}

/**
 * Each library character's ADOPTED reference sha now, by id: what a wardrobe
 * confirmed against a reference is checked against when it is composed (D5).
 * Not part of the cast digest, so re-adopting a reference drops a confirmed
 * wardrobe from the words without staling every pass that read the cast.
 */
export async function planningReferenceShas(): Promise<Readonly<Record<string, string | null>>> {
  return Object.fromEntries((await listCharacters()).map((character) => [character.id, character.sourceArtifact?.artifactSha256 ?? null]));
}

/** `source.* -> sha` for this project now. The song is absent (not null) while it has not been read. */
export async function planningSourceShas(project: Project): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const song = planningSongDigest(project);
  if (song) out.set(PLANNING_SOURCE_REFS.song, planningDigestSha(song));
  out.set(PLANNING_SOURCE_REFS.words, planningDigestSha(planningWordsDigest(project)));
  const library = await planningCastLibrary();
  out.set(PLANNING_SOURCE_REFS.cast, planningDigestSha(library));
  out.set(PLANNING_SOURCE_REFS.castable, planningDigestSha(planningCastableDigest(project, library)));
  out.set(PLANNING_SOURCE_REFS.styles, planningDigestSha(await planningStyleLibrary()));
  for (const [ref, sha] of filmPlanningSourceShas(project)) out.set(ref, sha);
  /*
   * The artist's library picks for a Film, as the Film look reads them. Every
   * Film has a value (no picks is the empty digest); a library that cannot be
   * read leaves it absent, so a pass that records it waits rather than
   * planning from a library it could not see.
   */
  if (out.has(FILM_SOURCE_REFS.words)) {
    try { out.set(FILM_LIBRARY_REF, await filmLibrarySourceSha(project)); }
    catch { out.delete(FILM_LIBRARY_REF); }
    /*
     * Each swap or removal the artist made in Your world, as its own input
     * (`source.library-override:`). One that cannot be read is absent, so a
     * pass that records it waits, and every version that binds the changed
     * record reads out of date until it is read again.
     */
    if (filmLibraryOverrideRefs(project).length) {
      try { for (const [ref, sha] of await filmLibraryOverrideShas(project)) out.set(ref, sha); }
      catch { /* absent: unreadable, never guessed */ }
    }
  }
  /*
   * Each accepted Film place's reading of its kept wide picture (`source.film-place-reading:<placeId>`, film-blocking@2):
   * present only while a usable reading of the place's current picture and furniture exists, so a blocking that records
   * one waits while there is none and goes out of date when the picture or the furniture changes.
   */
  if (out.has(FILM_SOURCE_REFS.words)) {
    try { for (const [ref, sha] of await filmPlaceReadingSourceShas(project)) out.set(ref, sha); }
    catch { /* absent: unreadable, never guessed */ }
    /*
     * Every recorded listing of a picture (`source.place-inventory:<keySha>`, film-design-place@7): immutable evidence,
     * so a place version that recorded the listing it chose its furniture from stays current on it while the row exists,
     * whichever picture that version binds now. A place pass admitted with no listing waits (its stage's own inputs).
     */
    try { for (const [ref, sha] of filmPlaceInventorySourceShas()) out.set(ref, sha); }
    catch { /* absent: unreadable, never guessed */ }
  }
  if (out.has(FILM_ADOPTED_DESIGNS_REF)) {
    try {
      const adoptedDesigns = await currentFilmAdoptedDesigns(project);
      if (adoptedDesigns) out.set(FILM_ADOPTED_DESIGNS_REF, adoptedDesigns.contentSha);
      else out.delete(FILM_ADOPTED_DESIGNS_REF);
    } catch (error) {
      if (!(error instanceof FilmAdoptedDesignSourceError)) throw error;
      // Words-only Notes/history remain readable; design-consuming stages still require this missing leaf.
      out.delete(FILM_ADOPTED_DESIGNS_REF);
    }
  }
  // Request guidance is immutable history, not a mutable accepted-story leaf.
  // Resolve every frozen request so older artifacts do not become stale merely
  // because a later request was made or the jobs drawer stopped listing it.
  for (const [ref, sha] of planningGuidanceSourceShas(project.id)) out.set(ref, sha);
  // So is every version a correction revised (`planningBaseInput`): its recorded content never changes.
  for (const [ref, sha] of planningBaseSourceShas(project.id)) out.set(ref, sha);
  return out;
}

/**
 * The current value of every input a pass can record: the project's accepted
 * artifacts and its sources. Staleness reads this, so an artifact written
 * from a treatment that has since been edited is stale like one whose
 * upstream artifact moved.
 */
export async function currentPlanningInputShas(project: Project): Promise<Map<string, string>> {
  return planningScopeInputShas(project, () => readCurrentPlanningInputShas(project));
}
async function readCurrentPlanningInputShas(project: Project): Promise<Map<string, string>> {
  const out = new Map(acceptedPlanningContentShas(project.id));
  for (const [ref, sha] of await planningSourceShas(project)) out.set(ref, sha);
  if (out.has(FILM_SOURCE_REFS.words)) for (const [key, parts] of filmLookPartShas(project.id)) out.set(key, parts);
  return out;
}

/** The recorded-input map for the given refs, artifacts and sources alike; null where nothing is there yet. */
export async function planningInputShas(project: Project, refs: readonly string[]): Promise<Record<string, string | null>> {
  const current = await currentPlanningInputShas(project);
  return Object.fromEntries(refs.map((ref) => [ref, current.get(ref) ?? null]));
}
