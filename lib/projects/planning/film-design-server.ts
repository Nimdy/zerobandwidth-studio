import "server-only";
import type { ComfyRef, LocationCoverageView, Project } from "@/lib/projects/types";
import { getLocation, locationEstablishingSourceSnapshot } from "@/lib/projects/location-store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { getProject } from "@/lib/projects/store";
import { placeLibraryRecordOnStoryboardCasting } from "@/lib/projects/casting-official-server";
import type { PlanningParse } from "./director-types";
import type { PlanningPassContext, PlanningProjectionContext, PlanningProjectionWrites } from "./registry";
import { acceptedPlanningContentShas, currentAcceptedPlanningArtifact } from "./artifact-store";
import { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS } from "./film-types";
import { filmPlanningSourceShas, recordedFilmNotes } from "./film-sources-server";
import { PLANNING_SOURCE_REFS } from "./sources";
import { chosenFilmPitch, parseFilmLookV1, type FilmPitchV1 } from "./film-look-types";
import { parseFilmPlaceV1 } from "./film-design";
import { currentFilmStageContext } from "./film-stage-kit";
import { filmLookPartShas, planningInputShas } from "./sources-server";
import { planningInputHeld, planningJsonValue, planningSha, PlanningRefusalError, type PlanningArtifact } from "./staleness";

export interface FilmLocationSelection {
  readonly locationId: string;
  readonly sourceSha256: string;
  readonly image: { readonly ref: ComfyRef; readonly sha256: string; readonly byteLength: number } | null;
}

/** The exact existing Canvas source offered to the artist. An earlier project image stays frozen. */
export async function readFilmLocationSelection(project: Pick<Project, "locationDescriptors">, locationId: string): Promise<FilmLocationSelection> {
  const location = await getLocation(locationId);
  if (!location) throw new PlanningRefusalError("The selected place is no longer in the Canvas location library.");
  const frozen = project.locationDescriptors?.[locationId];
  const ref = frozen?.image ?? location.image;
  let image: FilmLocationSelection["image"] = null;
  if (ref) {
    const identity = await identifyLocalArtifact(ref);
    if (identity.byteLength < 1 || frozen?.image && (frozen.artifactSha256 !== identity.sha256 || frozen.byteLength !== identity.byteLength)) {
      throw new PlanningRefusalError("The selected project's frozen location image no longer matches its recorded bytes.");
    }
    image = { ref: { ...ref }, sha256: identity.sha256, byteLength: identity.byteLength };
  }
  return { locationId, sourceSha256: planningSha(planningJsonValue({ source: locationEstablishingSourceSnapshot(location), image })), image };
}

/** The library place a chosen pitch place is bound to, as the place design reads it: quoted words, never a picture. */
export interface FilmPlaceLibraryRecord {
  readonly locationId: string;
  readonly name: string;
  readonly description: string;
  readonly world: string | null;
  readonly worldLook: string | null;
}

/**
 * THE PLACE DESIGN STARTS FROM THE LIBRARY PLACE THE PITCH BOUND (look@6,
 * 2026-11-16). When the chosen pitch's place carries a `locationId`, the place
 * pass's draft is pre-linked to that record through the same selection owner
 * the artist's "select location" uses (`readFilmLocationSelection`), so the
 * draft carries exactly the provenance an artist selection would, and the
 * artist still reviews and accepts it, or selects another. Null when the
 * record or its picture can no longer be read: the draft is then an ordinary
 * unlinked design, never a guess.
 */
export async function filmPlaceLibraryLink(project: Pick<Project, "locationDescriptors">, locationId: string): Promise<FilmPlaceLibraryLinkV1 | null> {
  try {
    const location = await getLocation(locationId);
    if (!location) return null;
    const world = location.parentId ? await getLocation(location.parentId) : null;
    const selection = await readFilmLocationSelection(project, locationId);
    /* The kept views: a legacy slot's (`viewProvenance`), then coverage's, as the still lane reads them. */
    const kept = [...Object.values(location.viewProvenance ?? {}).flatMap((provenance) => provenance ? [{ kind: provenance.kind, provenance }] : []), ...(location.coverage ?? [])];
    return { selection, place: { locationId, name: location.name, description: location.description, world: world?.name ?? null, worldLook: (world ?? location).worldLook ?? null },
      viewSettings: filmLocationViewSettings(kept) };
  } catch {
    return null;
  }
}
/** The library place a Film place links, as the place design reads it: never sent to the planner except `place`. */
export interface FilmPlaceLibraryLinkV1 {
  readonly selection: FilmLocationSelection;
  readonly place: FilmPlaceLibraryRecord;
  /**
   * How its kept side and reverse views were worded (film-design-place@8, LIBRARY-SETTING): "exterior" where the draw
   * stated it, else the measured room wording ("interior", `LOCATION_ANGLE_SETTINGS`). A closer view names no wall or
   * ground in either, so it says nothing. Distinct, in the order the views were kept.
   */
  readonly viewSettings: readonly ("interior" | "exterior")[];
}
/** The settings a location's kept side and reverse views were drawn with (`FilmPlaceLibraryLinkV1.viewSettings`). */
export function filmLocationViewSettings(coverage: readonly Pick<LocationCoverageView, "kind" | "provenance">[]): ("interior" | "exterior")[] {
  return [...new Set(coverage.filter((view) => view.kind !== "closer").map((view) => view.provenance?.setting === "exterior" ? "exterior" as const : "interior" as const))];
}

/**
 * THE LIBRARY PLACE A PLACE PASS BINDS (`film-design-place@6`; the stage's `filmPlaceLink` says why): the one the version
 * it revises was bound to, while that version's recorded selection is still the selection owner's current one (`kept`);
 * nothing when that picture changed since; else the one the chosen pitch bound this place to. One owner, so what a pass
 * is admitted with (its recorded listing of the picture, `film-design-place@7`) and what it gathers are the same place.
 */
export async function filmPlaceRevisionLink(project: Pick<Project, "locationDescriptors">, base: Pick<PlanningArtifact, "content" | "metrics"> | null | undefined, pitchLocationId: string | null | undefined): Promise<(FilmPlaceLibraryLinkV1 & { readonly kept?: true }) | null> {
  const revised = base ? parseFilmPlaceV1(base.content) : null;
  const kept = revised?.ok ? revised.value.locationId : undefined;
  if (kept) {
    const link = await filmPlaceLibraryLink(project, kept), recorded = base!.metrics.locationSelection;
    return link && recorded !== undefined && planningSha(planningJsonValue(recorded)) === planningSha(planningJsonValue(link.selection)) ? { ...link, kept: true } : null;
  }
  return pitchLocationId ? await filmPlaceLibraryLink(project, pitchLocationId) : null;
}

/** Selection is provenance, not acceptance or permission to draw another image. */
export async function verifyFilmLocationSelection(project: Pick<Project, "locationDescriptors">, locationId: string, expected: unknown): Promise<FilmLocationSelection> {
  if (!expected) throw new PlanningRefusalError("Review and select this Canvas location through a versioned place draft before accepting it.");
  const current = await readFilmLocationSelection(project, locationId);
  if (planningSha(planningJsonValue(expected)) !== planningSha(planningJsonValue(current))) {
    throw new PlanningRefusalError("The selected Canvas location or its image changed. Review its current source before deciding.");
  }
  return current;
}

/** Explicit place acceptance reuses the existing official-card and frozen-image writer. */
export async function projectFilmLocation({ projectId, artifact }: PlanningProjectionContext): Promise<PlanningProjectionWrites> {
  const parsed = parseFilmPlaceV1(artifact.content);
  if (!parsed.ok) throw new PlanningRefusalError(parsed.error);
  if (!parsed.value.locationId) return { writes: [] };
  const project = await getProject(projectId);
  if (!project) throw new PlanningRefusalError("The project no longer exists.");
  const current = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.place, artifact.key);
  if (!current || current.id !== artifact.id || current.contentSha !== artifact.contentSha || planningSha(current.content) !== artifact.contentSha) {
    throw new PlanningRefusalError("The exact current accepted Film place is required before placing its Canvas source.");
  }
  await currentFilmStageContext(project, artifact.key, "film-design-place", (value) => planningInputShas(value,
    [FILM_DESIGN_REFS.words, FILM_DESIGN_REFS.notes, FILM_DESIGN_REFS.look, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles, FILM_DESIGN_REFS.style]), artifact);
  const selection = await verifyFilmLocationSelection(project, parsed.value.locationId, artifact.metrics.locationSelection);
  const assertCurrent = (actualProject: Project) => {
    const exact = currentAcceptedPlanningArtifact(projectId, FILM_ARTIFACT_KINDS.place, artifact.key);
    const inputs = new Map(acceptedPlanningContentShas(projectId));
    for (const [input, sha] of filmPlanningSourceShas(actualProject)) inputs.set(input, sha);
    for (const [input, parts] of filmLookPartShas(projectId)) inputs.set(input, parts);
    /* Held the way staleness holds it: a look that differs only in another place's binding leaves this place current. */
    if (!exact || exact.id !== artifact.id || exact.contentSha !== artifact.contentSha || planningSha(exact.content) !== artifact.contentSha
      || Object.entries(artifact.inputs).some(([input]) => (!input.startsWith("source.") || input.startsWith("source.film-"))
        && (!inputs.has(input) || !planningInputHeld(artifact, input, inputs.get(input)!, inputs)))) {
      throw new PlanningRefusalError("The accepted Film place or its source inputs changed before the location write. Review the current version.");
    }
  };
  assertCurrent(project);
  const placed = await placeLibraryRecordOnStoryboardCasting({ projectId, locationId: selection.locationId,
    role: `Film place: ${artifact.key}`, sameNameStands: true, expectedLocationImage: selection.image, assertCurrent });
  if (placed.outcome !== "added" && placed.outcome !== "already-on-the-board") {
    throw new PlanningRefusalError(placed.outcome === "name-on-the-board"
      ? "An existing place design with this name is preserved. Resolve that card before placing the chosen Canvas source."
      : `The chosen library location could not be kept for ${parsed.value.name}: ${placed.outcome === "no-record" ? "its library record no longer exists" : "the project no longer exists"}.`);
  }
  /*
   * WHAT IT WROTE, READ BACK (wave 2 PT5): the card, the picture and the views actually frozen, counted from the project
   * record after the write, never from the preview (a kept file whose bytes changed since is refused by the write).
   */
  const before = project.locationDescriptors?.[selection.locationId];
  /* The write is done; a read-back that fails says so, never "not written" (fix round part 2, finding 7). */
  let after: typeof before;
  try { after = (await getProject(projectId))?.locationDescriptors?.[selection.locationId]; }
  catch { return { writes: [`Kept ${parsed.value.name} in this film's References. Reading back what it kept with it failed, so its picture and views are not counted here.`] }; }
  const views = (descriptor: typeof after) => Object.keys(descriptor?.views ?? {}).length + (descriptor?.coverage ?? []).length;
  const frozen = Math.max(0, views(after) - views(before)), name = after?.name ?? parsed.value.name;
  return { writes: [
    ...(placed.outcome === "added" ? [`Added ${name} to this film's References.`] : []),
    ...(!before?.image && after?.image ? [`Kept ${name}'s picture by its exact bytes.`] : []),
    ...(frozen ? [`Kept the ${frozen} view${frozen === 1 ? "" : "s"} kept for ${name} in earlier films; this film's stills can start from them.`] : []),
  ] };
}

export const FILM_DESIGN_REFS = Object.freeze({
  words: FILM_SOURCE_REFS.words, notes: `${FILM_ARTIFACT_KINDS.notes}:`, look: `${FILM_ARTIFACT_KINDS.look}:`,
  style: `${FILM_ARTIFACT_KINDS.style}:`, presence: `${FILM_ARTIFACT_KINDS.presence}:`, props: `${FILM_ARTIFACT_KINDS.props}:`, angles: `${FILM_ARTIFACT_KINDS.angles}:`,
});
export const filmPlaceRef = (id: string): string => `${FILM_ARTIFACT_KINDS.place}:${id}`;
/** Historical music artifacts are never candidates here, even when their shared schema parses. */
export function acceptedFilmPitch(project: Pick<Project, "id">): FilmPitchV1 | null {
  const artifact = currentAcceptedPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.look, "");
  return artifact ? chosenFilmPitch(artifact.content) : null;
}
/**
 * NO CAST RUN WHILE A NEED IS OPEN (2026-11-16). The cast pass must name exactly the chosen pitch's cast and can never
 * fill a need, so a Run while one is open only comes back blocked ("it cannot substitute a character for an unmet
 * need"). Every way a cast Run is queued (the next step, Try again, Update, a correction, the Director's continuation)
 * passes through the one run admission, which refuses it with this reason. Null when the chosen pitch has no need.
 */
export function filmPresenceOpenNeedRefusal(project: Pick<Project, "id">): string | null {
  const pitch = acceptedFilmPitch(project);
  const needs = pitch ? pitch.cast.flatMap((member) => ("needs" in member ? [member.needs] : [])) : [];
  if (!pitch || !needs.length) return null;
  return `Look ${pitch.letter} still needs ${needs.map((need) => `“${need}”`).join(" and ")}. Make ${needs.length === 1 ? "that character" : "those characters"} with the Director and carry ${needs.length === 1 ? "it" : "them"} into the look first: the cast is never designed around an open need, and no existing character is substituted.`;
}
/**
 * All declared upstream identities are verified, including direct raw words, not merely the current accepted SHA. A
 * dependency is held the way staleness holds it (`planningInputHeld`): a style made from look v3 still reads look v4
 * when v4 differs only in a library binding the style does not read (library-scope.ts), and nothing else is relaxed.
 */
export function recordedFilmDesignInput<T>(context: PlanningPassContext, ref: string, parser: (value: unknown) => PlanningParse<T>, required: readonly string[]): T {
  const artifact = context.readInput(ref), split = ref.indexOf(":");
  if (!artifact || artifact.projectId !== context.projectId || artifact.kind !== ref.slice(0, split) || artifact.key !== ref.slice(split + 1)
    || !context.inputs[ref] || artifact.contentSha !== context.inputs[ref]) throw new PlanningRefusalError(`The exact recorded Film input ${ref} cannot be read.`);
  const parts = required.includes(FILM_DESIGN_REFS.look) || required.includes(FILM_DESIGN_REFS.presence) ? filmLookPartShas(context.projectId) : new Map<string, string>();
  for (const dependency of required) if (!context.inputs[dependency] || !planningInputHeld(artifact, dependency, context.inputs[dependency], parts)) {
    throw new PlanningRefusalError(`The accepted Film input ${ref} was written against a different ${dependency}. Refresh that input before using this source or choice.`);
  }
  const parsed = parser(artifact.content); if (!parsed.ok) throw new PlanningRefusalError(parsed.error); return parsed.value;
}
export function recordedFilmDesign(context: PlanningPassContext) {
  const notes = recordedFilmNotes(context);
  const look = recordedFilmDesignInput(context, FILM_DESIGN_REFS.look, parseFilmLookV1, [FILM_DESIGN_REFS.words, FILM_DESIGN_REFS.notes, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles]);
  const pitch = chosenFilmPitch(look);
  if (!pitch) throw new PlanningRefusalError("The artist has not chosen a Film pitch. Accept A, B or C first.");
  const ids = notes.notes.scenes.map((scene) => scene.id);
  if (JSON.stringify(pitch.story.map((scene) => scene.sceneId)) !== JSON.stringify(ids)) throw new PlanningRefusalError("The chosen Film pitch does not cover this exact accepted scene reading in source order.");
  return { notes, pitch };
}
