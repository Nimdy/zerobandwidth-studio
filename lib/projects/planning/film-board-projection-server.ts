import "server-only";
import type { StoryboardPanelV1 } from "@/lib/projects/storyboard-board-types";
import type { Project } from "@/lib/projects/types";
import { hasFilmBoardPanels } from "@/lib/projects/film-board-types";
import { filmBoardProjectErrors } from "@/lib/projects/film-board-sources";
import { acceptedPlanningContentShas, getPlanningArtifact, planningArtifactByContent } from "./artifact-store";
import { filmPlanningSourceShas } from "./film-sources-server";
import { currentPlanningInputShas } from "./sources-server";
import { planningArtifactStaleness, planningSha, PlanningRefusalError, type PlanningArtifact } from "./staleness";
import { FILM_ARTIFACT_KINDS } from "./film-types";
import { recordedFilmShotPlan, filmShotPlanRef } from "./film-plan-server";
import { filmBoardProjectionErrors, filmSectionProjectionErrors, type FilmProjectionRecord } from "./film-board-projection";
import type { PlanningPassContext } from "./registry";

/** Current-use reader only. Historical artifact readers and accepted history remain unchanged. */
export function readCurrentFilmShotProjection(project: Project, artifact: PlanningArtifact, current: ReadonlyMap<string, string>,
  readRecorded: typeof planningArtifactByContent = planningArtifactByContent): FilmProjectionRecord {
  function currentArtifact(row: PlanningArtifact, ref: string): PlanningArtifact {
    const split = ref.indexOf(":");
    if (row.projectId !== project.id || row.kind !== ref.slice(0, split) || row.key !== ref.slice(split + 1) || row.status !== "accepted"
      || current.get(ref) !== row.contentSha || planningSha(row.content) !== row.contentSha) throw new PlanningRefusalError(`The Film input ${ref} is no longer the exact accepted project artifact.`);
    const stale = planningArtifactStaleness(row, current);
    if (stale.stale) throw new PlanningRefusalError(`The accepted Film input ${ref} is stale: ${stale.reasons.map((entry) => entry.input).join(", ")}. Refresh it before projecting or building.`);
    return row;
  }
  if (artifact.kind !== FILM_ARTIFACT_KINDS.shots) throw new PlanningRefusalError("The projection needs a Film shot artifact.");
  const ref = filmShotPlanRef(artifact.key); currentArtifact(artifact, ref);
  const inputs = { ...artifact.inputs, [ref]: artifact.contentSha };
  const context: PlanningPassContext = { project, projectId: project.id, key: artifact.key, stage: "film-board-projection", jobId: "read-only",
    inputs, signal: new AbortController().signal, ensurePlanner: async () => { throw new Error("Projection verification never calls a planner."); },
    readInput: (key) => { const sha = inputs[key], row = key === ref ? artifact : sha ? readRecorded(project.id, key, sha) : null;
      return row ? currentArtifact(row, key) : null; },
  };
  const { material, plan, proposal } = recordedFilmShotPlan(context, artifact.key);
  if (!proposal) throw new PlanningRefusalError("This Film shot plan has no recorded exact preview. Review a new Film shot proposal before writing or building it.");
  return { artifact, material, scenePlan: plan };
}
/** Read-only seam for the forthcoming approval/build/refresh integration and projection writer. No planner or writes. */
export async function filmBoardProjectionErrorsNow(project: Project): Promise<readonly { readonly panelId: string; readonly reason: string }[]> {
  const board = project.storyboardBoard;
  if (!board || !hasFilmBoardPanels(board)) return [];
  const sourceErrors = filmBoardProjectErrors(project); if (sourceErrors.length) return sourceErrors;
  const current = await currentPlanningInputShas(project), records: FilmProjectionRecord[] = [], errors: { panelId: string; reason: string }[] = [];
  for (const id of new Set(board.panels.flatMap((panel) => panel.film ? [panel.film.artifactId] : []))) {
    const panelId = board.panels.find((panel) => panel.film?.artifactId === id)!.id;
    try { const artifact = getPlanningArtifact(id); if (!artifact) throw new PlanningRefusalError("The Film panel's accepted shot artifact cannot be read.");
      records.push(readCurrentFilmShotProjection(project, artifact, current));
    } catch (error) { errors.push({ panelId, reason: error instanceof Error ? error.message : "The Film projection cannot be verified." }); }
  }
  return errors.length ? errors : filmBoardProjectionErrors(project, records);
}

/**
 * Called inside the existing project-store lock, then fenced again by writeDb
 * immediately before its rename. No new transaction/lock or source-write policy.
 * Library digests come from the existing async source owner; the fence rechecks
 * project Film leaves and every recorded artifact's exact accepted identity.
 */
async function prepareFilmProjection(project: Project, panels: readonly StoryboardPanelV1[], sceneNumber?: number): Promise<() => void> {
  const current = await currentPlanningInputShas(project), observed = new Map<string, PlanningArtifact>();
  const readRecorded: typeof planningArtifactByContent = (projectId, ref, sha) => {
    const row = planningArtifactByContent(projectId, ref, sha); if (row) observed.set(row.id, row); return row;
  };
  const ids = new Set(Array.from(panels).map((panel) => panel?.film?.artifactId));
  if (ids.has(undefined) || !ids.size || sceneNumber !== undefined && ids.size !== 1) throw new PlanningRefusalError("Every Film section panel must name its one recorded accepted shot proposal.");
  const records = Array.from(ids).map((id) => {
    const artifact = getPlanningArtifact(id!); if (!artifact) throw new PlanningRefusalError("The Film shot artifact cannot be read.");
    observed.set(artifact.id, artifact); return readCurrentFilmShotProjection(project, artifact, current, readRecorded);
  });
  const errors = sceneNumber === undefined ? filmBoardProjectionErrors(project, records) : filmSectionProjectionErrors(project, sceneNumber, panels, records[0]);
  if (errors.length) throw new PlanningRefusalError(errors.map((row) => row.reason).join(" "));
  const assertCurrent = () => {
    const latest = new Map(current);
    for (const key of latest.keys()) if (!key.startsWith("source.")) latest.delete(key);
    for (const [ref, sha] of acceptedPlanningContentShas(project.id)) latest.set(ref, sha);
    for (const key of latest.keys()) if (key.startsWith("source.film-")) latest.delete(key);
    for (const [ref, sha] of filmPlanningSourceShas(project)) latest.set(ref, sha);
    for (const prior of observed.values()) {
      const row = getPlanningArtifact(prior.id), ref = `${prior.kind}:${prior.key}`;
      if (!row || row.status !== "accepted" || row.projectId !== project.id || row.kind !== prior.kind || row.key !== prior.key
        || row.contentSha !== prior.contentSha || planningSha(row.content) !== prior.contentSha || latest.get(ref) !== prior.contentSha
        || planningArtifactStaleness(row, latest).stale) throw new PlanningRefusalError("The exact accepted Film inputs changed while this board write was being prepared. Review the current proposal and write again.");
    }
  };
  assertCurrent(); return assertCurrent;
}
export function prepareFilmSectionProjection(project: Project, sceneNumber: number, panels: readonly StoryboardPanelV1[]): Promise<() => void> {
  return prepareFilmProjection(project, panels, sceneNumber);
}
/** Complete current authority, used inside approval and later build/refresh owners. */
export async function prepareFilmBoardProjection(project: Project): Promise<(() => void) | undefined> {
  const board = project.storyboardBoard; if (!board || !hasFilmBoardPanels(board)) return undefined;
  return prepareFilmProjection(project, board.panels);
}
