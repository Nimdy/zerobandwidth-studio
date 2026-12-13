import "server-only";
import { filmStyleRefusalsStanding } from "./film-style-acknowledged";
import type { Project } from "@/lib/projects/types";
import { createStoryboardBoard, getProject, updateStoryboardBoardStyleContract } from "@/lib/projects/store";
import { storyboardBoardSketchEngine, storyboardBoardSketchMedium, storyboardBoardSketchFidelity, storyboardBoardSketchFigures, storyboardBoardStyleContract, storyboardSketchEngineHardwareRefusal, storyboardSketchSettingsWords } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { acceptedPlanningContentShas, getPlanningArtifact } from "./artifact-store";
import { currentFilmStageContext } from "./film-stage-kit";
import { planningInputShas, currentPlanningInputShas } from "./sources-server";
import { filmPlanningSourceShas } from "./film-sources-server";
import { recordedFilmDesign, FILM_DESIGN_REFS as R } from "./film-design-server";
import { PLANNING_SOURCE_REFS } from "./sources";
import { parseFilmDesignStyleV1 } from "./film-design";
import { deriveStoryboardStyleContract } from "./contract-derivation";
import { planningArtifactStaleness, planningJsonValue, planningSha } from "./staleness";
import type { PlanningProjectionContext, PlanningProjectionWrites } from "./registry";
const refs=[R.words,R.notes,R.look,PLANNING_SOURCE_REFS.cast,PLANNING_SOURCE_REFS.castable,PLANNING_SOURCE_REFS.styles];
const equal=(a:unknown,b:unknown)=>planningSha(planningJsonValue(a))===planningSha(planningJsonValue(b));
/** Current exact style authority, re-read inside the existing project lock and fenced before writeDb rename. */
export async function prepareFilmStyleProjection(project:Project,artifactId:string,confirm:readonly string[]) {
  const artifact=getPlanningArtifact(artifactId);
  if(!artifact||artifact.projectId!==project.id||artifact.kind!=="film.design.style"||artifact.key!==""||artifact.status!=="accepted"||acceptedPlanningContentShas(project.id).get(R.style)!==artifact.contentSha)throw new Error("The exact current accepted Film style is required.");
  const context=await currentFilmStageContext(project,"","film-design-style",(project)=>planningInputShas(project,refs),artifact);
  const {pitch}=recordedFilmDesign(context),parsed=parseFilmDesignStyleV1(artifact.content);if(!parsed.ok)throw new Error(parsed.error);const style=parsed.value;
  if(!style.sketch)throw new Error("The Film style needs explicit sketch settings.");
  const hardware=storyboardSketchEngineHardwareRefusal(style.sketch.engine,currentRuntimePolicy().id);if(hardware)throw new Error(hardware);
  if(style.sketch.engine==="reference"&&!project.storyboardBoard?.sketchAnchor)throw new Error("Choose a Film sketch engine that can draw without a missing reference sheet.");
  const places=pitch.places.map(place=>({id:place.id,name:place.name,kind:place.kind,paragraph:place.oneLine,practicalLights:[],furniture:[],timeOfDay:place.timeOfDay,paletteGroupId:place.paletteGroup,surfaces:["dry" as const],allowedSections:[],facets:[]}));
  const derived=deriveStoryboardStyleContract({style,places,casting:project.storyboardBoard?.casting??[]});
  const standing=filmStyleRefusalsStanding(derived.refusals,artifact);
  if(standing.length)throw new Error(standing.map(row=>`${row.code} ${row.message}`).join(" "));
  const board=project.storyboardBoard,current=board?storyboardBoardStyleContract(board):null;
  const same=!!board&&equal(current,derived.contract)&&storyboardBoardSketchEngine(board)===style.sketch.engine&&storyboardBoardSketchMedium(board)===style.sketch.medium&&storyboardBoardSketchFidelity(board)===style.sketch.fidelity&&storyboardBoardSketchFigures(board)===style.sketch.figures;
  const hand=board?.panels.filter(panel=>!panel.plan).length??0;
  if(!same&&current&&hand&&!confirm.includes("style-contract"))throw new Error("Confirm replacing this artist board's style contract and sketch settings; its drawings will become stale.");
  const capturedCurrent=await currentPlanningInputShas(project);
  if(Object.entries(context.inputs).some(([ref,sha])=>capturedCurrent.get(ref)!==sha))throw new Error("The Film inputs moved while preparing the style.");
  const observed=[artifact,...refs.filter(ref=>!ref.startsWith("source.")).map(ref=>context.readInput(ref)!)];
  const assertCurrent=()=>{
    // External libraries retain the explicit captured snapshot boundary, as in Film panel projection.
    const latest=new Map(capturedCurrent);for(const ref of latest.keys())if(!ref.startsWith("source."))latest.delete(ref);for(const [ref,sha]of acceptedPlanningContentShas(project.id))latest.set(ref,sha);
    for(const ref of latest.keys())if(ref.startsWith("source.film-"))latest.delete(ref);for(const [ref,sha]of filmPlanningSourceShas(project))latest.set(ref,sha);
    for(const row of observed){const exact=getPlanningArtifact(row.id),ref=`${row.kind}:${row.key}`;
      if(!exact||exact.status!=="accepted"||exact.contentSha!==row.contentSha||planningSha(exact.content)!==row.contentSha||latest.get(ref)!==row.contentSha||planningArtifactStaleness(exact,latest).stale)throw new Error("The accepted Film style inputs changed before the board write. Review the current version.");}
  };
  assertCurrent();return {contract:derived.contract,sketch:style.sketch,same,assertCurrent};
}
/** Artist acceptance only. The existing style writer owns active sketches and the atomic contract/settings write. */
export async function projectFilmStyle({projectId,artifact,confirm}:PlanningProjectionContext):Promise<PlanningProjectionWrites>{
  const project=await getProject(projectId);if(!project)throw new Error("The project no longer exists.");
  const prepared=await prepareFilmStyleProjection(project,artifact.id,confirm);if(prepared.same)return {writes:[]};
  const created=!project.storyboardBoard;
  if(!project.storyboardBoard&&!await createStoryboardBoard(projectId,project.name))throw new Error("The board could not be created.");
  const {sketch}=prepared,result=await updateStoryboardBoardStyleContract(projectId,prepared.contract,sketch.fidelity,sketch.medium,sketch.engine,sketch.figures,{filmStyleArtifactId:artifact.id,confirm});
  if(result.outcome==="busy")throw new Error("The board is sketching. Write this accepted Film style again when the active sketches finish.");
  if(result.outcome==="missing")throw new Error("The board disappeared before the Film style write.");
  /* What it wrote (wave 2 PT5), said in the Director's accept reply. */
  /* Its sketch settings by their menu labels, never their ids (fix round part 2, finding 4). */
  return {writes:[...(created?["Created the film's board."]:[]),`Wrote this style onto the board: its rules, and sketches ${storyboardSketchSettingsWords(sketch)}.`]};
}
