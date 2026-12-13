import "server-only";
import { getProjectReadOnly } from "../store";
import type { FilmLibraryPicks, Project } from "@/lib/projects/types";
import { listPlanningArtifactsOfKind, PlanningError } from "./artifact-store";
import { FILM_ARTIFACT_KINDS } from "./film-types";
import { filmLibraryPicksShapeError } from "./film-library";
import { assertFilmLibraryOverridesValid, assertFilmLibraryPicksExist, FilmLibraryPickError, readFilmLibrarySelection } from "./film-library-server";
import { currentPlanningInputShas } from "./sources-server";
import { filmLibraryImpact, filmLookPartsValue, type FilmImpactChange, type FilmImpactVersion, type FilmLibraryImpact } from "./film-library-impact";
import { filmLibraryOnlyStaleness, lookRebindings, recordFacts } from "./film-library-carry-forward-server";
import { carryFilmLookForward } from "./film-library-carry-forward";
import { parseFilmLookV1 } from "./film-look-types";
import { planningArtifactStaleness, planningJsonValue, planningSha } from "./staleness";

const STAGE_OF_KIND: Readonly<Record<string, string>> = Object.freeze({
  [FILM_ARTIFACT_KINDS.notes]: "film-notes", [FILM_ARTIFACT_KINDS.look]: "film-look", [FILM_ARTIFACT_KINDS.style]: "film-design-style",
  [FILM_ARTIFACT_KINDS.presence]: "film-design-presence", [FILM_ARTIFACT_KINDS.place]: "film-design-place", [FILM_ARTIFACT_KINDS.props]: "film-design-props", [FILM_ARTIFACT_KINDS.angles]: "film-design-angles",
  [FILM_ARTIFACT_KINDS.scenes]: "film-scenes", [FILM_ARTIFACT_KINDS.blocking]: "film-blocking", [FILM_ARTIFACT_KINDS.shots]: "film-shots",
});

/**
 * POST /api/projects/[id]/film-library/preview: WHAT A CHANGE TO YOUR WORLD
 * WOULD PUT OUT OF DATE, read before anything is saved. The proposed
 * `filmLibrary` (picks and swaps) is checked exactly as the project PATCH
 * checks it, the current inputs are read now and as they would be with it, and
 * the film's accepted versions are compared (`filmLibraryImpact`). Writes
 * nothing, runs nothing.
 */
export async function previewFilmLibraryChange(projectId: string, rawBody: unknown): Promise<{ readonly impact: FilmLibraryImpact; readonly changes: readonly FilmImpactChange[] }> {
  const project = await getProjectReadOnly(projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  const body = rawBody && typeof rawBody === "object" && !Array.isArray(rawBody) ? rawBody as Record<string, unknown> : null;
  if (!body || !Object.hasOwn(body, "filmLibrary")) throw new PlanningError("Send the proposed filmLibrary to preview.", 400);
  const shape = filmLibraryPicksShapeError(body.filmLibrary);
  if (shape) throw new PlanningError(shape, 400);
  const proposed = body.filmLibrary as FilmLibraryPicks;
  try {
    await assertFilmLibraryPicksExist(proposed);
    await assertFilmLibraryOverridesValid(project, proposed);
  } catch (error) {
    if (error instanceof FilmLibraryPickError) throw new PlanningError(error.message.replace(/ Nothing was saved\.$/, ""), 400);
    throw error;
  }
  const next: Project = { ...project, filmLibrary: proposed };
  const [before, after] = [await currentPlanningInputShas(project), await currentPlanningInputShas(next)];
  const versions = filmAcceptedVersions(project);
  const changes = await proposedChanges(project, next);
  return { impact: filmLibraryImpact({ versions, before, after, changes, carriedLook: await carriedLook(next, versions, after) }), changes };
}

/** The film's accepted versions, each with its stage and, for a place, its name in the chosen look. */
function filmAcceptedVersions(project: Project): FilmImpactVersion[] {
  const out: FilmImpactVersion[] = [];
  let places: Record<string, string> = {};
  for (const [kind, stage] of Object.entries(STAGE_OF_KIND)) {
    for (const row of listPlanningArtifactsOfKind(project.id, kind)) {
      if (row.status !== "accepted") continue;
      if (kind === FILM_ARTIFACT_KINDS.look) {
        const parsed = parseFilmLookV1(row.content), chosen = parsed.ok ? parsed.value.pitches.find((pitch) => pitch.letter === parsed.value.chosen) : undefined;
        places = Object.fromEntries((chosen?.places ?? []).map((place) => [place.id, place.name]));
      }
      out.push({ stage, kind, key: row.key, version: row.version, locked: row.locked, inputs: row.inputs, contentSha: row.contentSha, content: row.content,
        ...(kind === FILM_ARTIFACT_KINDS.place && places[row.key] ? { label: places[row.key] } : {}) });
    }
  }
  return out;
}

/** The swaps and removals the proposal adds or changes, by the records' names now. */
async function proposedChanges(project: Project, next: Project): Promise<FilmImpactChange[]> {
  const [now, then] = [(await readFilmLibrarySelection(project)).selection, (await readFilmLibrarySelection(next)).selection];
  const same = (a: { kind: string; id: string; to: string | null }, b: { kind: string; id: string; to: string | null }) => a.kind === b.kind && a.id === b.id && a.to === b.to;
  const changes: FilmImpactChange[] = then.changed.filter((row) => !now.changed.some((old) => same(old, row)))
    .map((row) => ({ kind: row.kind, id: row.id, name: row.name ?? row.id, to: row.to, toName: row.toName }));
  /* A swap undone reads as the record coming back. */
  for (const old of now.changed) if (!then.changed.some((row) => row.kind === old.kind && row.id === old.id)) {
    changes.push({ kind: old.kind, id: old.to ?? old.id, name: old.toName ?? old.name ?? old.id, to: old.id, toName: old.name });
  }
  return changes;
}

/** The look as Update would carry it forward under the proposal, when it would be carried at all (accepted, unlocked, out of date for library reasons only). */
async function carriedLook(next: Project, versions: readonly FilmImpactVersion[], after: ReadonlyMap<string, string>) {
  const look = versions.find((version) => version.stage === "film-look");
  if (!look || look.locked) return null;
  const staleness = planningArtifactStaleness(look, after);
  if (!staleness.stale || !filmLibraryOnlyStaleness("film-look", staleness.reasons, after)) return null;
  const parsed = parseFilmLookV1(look.content);
  if (!parsed.ok || !parsed.value.chosen) return null;
  let rebindings;
  try { rebindings = lookRebindings(next, staleness.reasons); } catch { return null; }
  const carried = carryFilmLookForward(parsed.value, rebindings, await recordFacts(next));
  if (!carried.ok) return null;
  const accepted = planningJsonValue({ ...carried.value, chosen: parsed.value.chosen });
  const parts = filmLookPartsValue(accepted);
  return parts ? { contentSha: planningSha(accepted), parts } : null;
}
