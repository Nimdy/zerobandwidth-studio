import "server-only";
import { createStoryboardBoard, getProject, replaceStoryboardSection } from "@/lib/projects/store";
import { getPlanningArtifact } from "./artifact-store";
import { currentPlanningInputShas } from "./sources-server";
import { readCurrentFilmShotProjection } from "./film-board-projection-server";
import { readFilmShotContent, composeRecordedFilmShotProposal } from "./film-shot-proposal";
import type { PlanningProjectionContext, PlanningProjectionWrites } from "./registry";

/**
 * Explicit acceptance/projection hook owned by the complete Film planning path. `keepDrawings`: the artist's rearranged
 * plan (spec P2) keeps each moved or re-timed panel's sketch, for its own source hash to judge (`keepFilmDrawings`).
 */
export async function projectFilmSceneShots({ projectId, artifact, confirm }: PlanningProjectionContext, options: { readonly keepDrawings?: boolean } = {}): Promise<PlanningProjectionWrites> {
  const project = await getProject(projectId); if (!project) throw new Error("The project no longer exists.");
  const exact = getPlanningArtifact(artifact.id);
  if (!exact || exact.contentSha !== artifact.contentSha) throw new Error("The exact accepted Film shot proposal cannot be read.");
  const record = readCurrentFilmShotProjection(project, exact, await currentPlanningInputShas(project));
  const read = readFilmShotContent(exact.content, record.scenePlan, record.material);
  if (!read.ok || !read.value.proposal) throw new Error(read.ok ? "Review an exact Film shot preview first." : read.error);
  const composed = composeRecordedFilmShotProposal(read.value.proposal, record.scenePlan, record.material, exact.id);
  if (!composed.ok) throw new Error(composed.errors.map((row) => row.message).join(" "));
  const scene = record.scenePlan.scenes.find((row) => row.sceneId === exact.key)!;
  const created = !project.storyboardBoard;
  const board = project.storyboardBoard ?? await createStoryboardBoard(projectId, project.name);
  if (!board) throw new Error("The board could not be created.");
  // The existing writer repeats current-source/artifact checks inside its lock and precommit fence.
  const written = await replaceStoryboardSection(projectId, scene.sceneNumber, composed.shots.map((row) => row.panel), board.updatedAt, { replaceArtistPanelIds: confirm, ...(options.keepDrawings ? { keepFilmDrawings: true } : {}) });
  if (!written) throw new Error("The board disappeared before this Film scene could be written.");
  /* What it wrote (wave 2 PT5), said in the Director's accept reply. */
  const count = composed.shots.length;
  return { writes: [...(created ? ["Created the film's board."] : []), `Wrote ${count} shot${count === 1 ? "" : "s"} onto the board as scene ${scene.sceneNumber}'s panels.`] };
}
