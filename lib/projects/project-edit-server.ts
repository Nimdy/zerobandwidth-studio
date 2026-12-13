import "server-only";
import { projectPatchIsPlanningOnly, type ProjectEditSource, type ProjectPatch } from "./contracts";
import type { FinalCutApprovalIdentity } from "./final-cut-approval";
import { withProjectSourceMutationMaintenance } from "./destructive-admission";
import { filmLibraryPicksShapeError } from "./planning/film-library";
import { assertFilmLibraryOverridesValid, assertFilmLibraryPicksExist } from "./planning/film-library-server";
import { getProjectReadOnly, updateProject } from "./store";

/** Shared project PATCH authority: store validation and the existing mutation fence. */
export async function applyProjectEdit(projectId: string, patch: ProjectPatch, options: {
  readonly expectedFinalCut?: FinalCutApprovalIdentity;
  readonly expectedSource?: ProjectEditSource;
} = {}) {
  /* A film's library picks name existing records: an unknown id is refused before anything is written (`FilmLibraryPickError`). */
  /* A malformed list is the store validator's refusal; only a well-formed one is looked up. A record deleted later reads as missing. */
  if (patch.filmLibrary !== undefined && filmLibraryPicksShapeError(patch.filmLibrary) === null) {
    await assertFilmLibraryPicksExist(patch.filmLibrary);
    /* A swap or removal names a record this film uses (adopted or picked) and a replacement it does not use yet. */
    if (patch.filmLibrary.overrides) {
      const project = await getProjectReadOnly(projectId);
      if (project) await assertFilmLibraryOverridesValid(project, patch.filmLibrary);
    }
  }
  const apply = () => updateProject(projectId, patch, options.expectedFinalCut, options.expectedSource);
  if (projectPatchIsPlanningOnly(patch) && options.expectedFinalCut === undefined) return apply();
  return withProjectSourceMutationMaintenance(projectId, "Edit project configuration", apply);
}
