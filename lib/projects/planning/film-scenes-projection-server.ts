import "server-only";
import type { Project } from "@/lib/projects/types";
import { getProject, replaceStoryboardSection } from "@/lib/projects/store";
import { acceptedPlanningContentShas, getPlanningArtifact } from "./artifact-store";
import { currentFilmStageContext } from "./film-stage-kit";
import { filmPlanInputRefs, recordedFilmPlanMaterial, FILM_SCENE_PLAN_REF } from "./film-plan-server";
import { validateFilmScenePlanSource } from "./film-plan";
import { planningInputShas, currentPlanningInputShas } from "./sources-server";
import { filmPlanningSourceShas } from "./film-sources-server";
import { planningArtifactStaleness, planningSha, type PlanningArtifact } from "./staleness";
import type { PlanningProjectionContext, PlanningProjectionWrites } from "./registry";

/** A removed scene still uses the existing section writer's hand/built-panel confirmation and active-sketch guard. */
export async function prepareFilmSceneRemoval(project: Project, artifactId: string, sceneNumber: number) {
  const artifact=getPlanningArtifact(artifactId);
  if(!artifact||artifact.projectId!==project.id||artifact.kind!=="film.scenes"||artifact.key!==""||artifact.status!=="accepted"||acceptedPlanningContentShas(project.id).get(FILM_SCENE_PLAN_REF)!==artifact.contentSha)throw new Error("The current accepted Film scene plan is required before clearing obsolete scenes.");
  const context=await currentFilmStageContext(project,"","film-scenes",project=>planningInputShas(project,filmPlanInputRefs(project)),artifact);
  const read=validateFilmScenePlanSource(artifact.content,recordedFilmPlanMaterial(context));if(!read.ok)throw new Error(read.error);
  if(read.value.status!=="ready")throw new Error("Resolve the Film frame budgets before clearing obsolete scenes.");
  if(!Number.isSafeInteger(sceneNumber)||sceneNumber<=read.value.scenes.length)throw new Error("This scene still belongs to the accepted Film plan and cannot be cleared by its projection.");
  const captured=await currentPlanningInputShas(project);
  if(Object.entries(context.inputs).some(([ref,sha])=>captured.get(ref)!==sha))throw new Error("Film inputs moved while preparing the scene removal.");
  const observed=[artifact,...Object.keys(context.inputs).filter(ref=>!ref.startsWith("source.")).map(ref=>context.readInput(ref)!)];
  return ()=>{
    // As with Film panel/style projection, independent libraries retain their captured snapshot boundary.
    const latest=new Map(captured);for(const ref of latest.keys())if(!ref.startsWith("source."))latest.delete(ref);
    for(const [ref,sha]of acceptedPlanningContentShas(project.id))latest.set(ref,sha);
    for(const ref of latest.keys())if(ref.startsWith("source.film-"))latest.delete(ref);
    for(const [ref,sha]of filmPlanningSourceShas(project))latest.set(ref,sha);
    for(const row of observed){const exact=getPlanningArtifact(row.id),ref=`${row.kind}:${row.key}`;
      if(!exact||exact.status!=="accepted"||exact.contentSha!==row.contentSha||planningSha(exact.content)!==row.contentSha||latest.get(ref)!==row.contentSha||planningArtifactStaleness(exact,latest).stale)throw new Error("The current Film plan changed before the obsolete scene write.");}
  };
}
/** Accepted ready scene plan only. Existing Shots/media remain in the project even after their obsolete panel is removed. */
export async function projectFilmScenePlan({projectId,artifact,confirm}:PlanningProjectionContext):Promise<PlanningProjectionWrites>{
  const raw=artifact.content as unknown as {status?:string;scenes?:readonly unknown[]};if(raw.status!=="ready")return {writes:[]};
  const project=await getProject(projectId);if(!project)throw new Error("The project no longer exists.");let board=project.storyboardBoard;if(!board)return {writes:[]};
  const count=raw.scenes?.length??0,obsolete=[...new Set(board.panels.filter(panel=>panel.sceneNumber>count).map(panel=>panel.sceneNumber))].sort((a,b)=>b-a);
  const removed=board.panels.filter(panel=>panel.sceneNumber>count).length;
  for(const scene of obsolete){const written=await replaceStoryboardSection(projectId,scene,[],board.updatedAt,{replaceArtistPanelIds:confirm,filmScenePlanArtifactId:artifact.id});
    if(!written)throw new Error("The board disappeared while its obsolete Film scenes were cleared.");board=written;}
  /* What it wrote (wave 2 PT5), said in the Director's accept reply. */
  return {writes:removed?[`Removed the board's ${removed} panel${removed===1?"":"s"} for scenes the new timing no longer has.`]:[]};
}
/**
 * THE ARTIST'S REARRANGED PLAN, ONTO THE BOARD (spec P2). After one accept records the new timing and every written
 * shot list, the timing's own projection runs, then each unit's section is written again in the plan's order: a shot's
 * panel follows the shot (its id is stored), keeps its sketch for its own source hash to judge, and the Shot built from it
 * keeps pointing at it. The existing section writer repeats every current-source, busy-panel and hand-edit check inside
 * its lock; the accept checked them all before recording anything, so a refusal here is a race, said out loud.
 */
export async function projectFilmPlanChange(projectId: string, scenes: PlanningArtifact, shots: readonly PlanningArtifact[], confirm: readonly string[]): Promise<void> {
  await projectFilmScenePlan({ stage: "film-scenes", projectId, artifact: scenes, confirm });
  const { projectFilmSceneShots } = await import("./film-shots-projection-server");
  for (const artifact of shots) await projectFilmSceneShots({ stage: "film-shots", projectId, artifact, confirm }, { keepDrawings: true });
}
