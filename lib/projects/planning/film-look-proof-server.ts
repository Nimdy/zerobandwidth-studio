import "server-only";
import { createStoryboardBoard, ensureStoryboardPitchProofs, getProject } from "@/lib/projects/store";
import type { Project } from "@/lib/projects/types";
import { getPlanningArtifact, acceptedPlanningContentShas, listPlanningArtifactVersions, PlanningError } from "./artifact-store";
import { planningSha, planningArtifactStaleness } from "./staleness";
import { currentPlanningInputShas } from "./sources-server";
import { filmPlanningSourceShas } from "./film-sources-server";
import { currentFilmStageContext } from "./film-stage-kit";
import { filmLookStageDefinition } from "./stages/film-look";
import { parseFilmLookV1 } from "./film-look-types";
import { filmLookCastPolicyError, filmPitchProofBlocks } from "./film-look-proofs";
import { filmCastPolicySource } from "./film-visual";
import { isStoryboardConceptEngine, storyboardConceptEngineDefault, storyboardConceptEngineHardwareRefusal, type StoryboardConceptEngine } from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { worldConceptBlocks } from "@/lib/projects/world-concepts";
import { validatePromptText } from "@/lib/projects/prompt-text";
import { directorStillTextRefusal } from "./director-still";
import { recordedCast } from "./stages/shared";
import { activeWorkflowPackageJobForResource } from "@/lib/projects/gpu-job-store";
import { STORYBOARD_CONCEPT_RESOURCE_TYPE } from "@/lib/projects/storyboard-concept-workflow-package-contract";
export async function prepareFilmLookProof(project:Project,artifactId:string,letter:string){
  const artifact=getPlanningArtifact(artifactId);if(!artifact||artifact.projectId!==project.id||artifact.kind!=="film.look"||!["draft","accepted"].includes(artifact.status))throw new PlanningError("No current draft or accepted Film look has that identity.",404);
  const context=await currentFilmStageContext(project,"","film-look",filmLookStageDefinition.inputs,artifact),read=parseFilmLookV1(artifact.content);if(!read.ok)throw new PlanningError(read.error,422);
  const pitch=read.value.pitches.find(row=>row.letter===letter);if(!pitch)throw new PlanningError("Choose Film pitch A, B or C.",400);
  const policy=filmCastPolicySource(project)!;const problem=filmLookCastPolicyError({...read.value,pitches:[pitch]},policy);if(problem)throw new PlanningError(problem,409);
  const frames=pitch.keyFrames.map((_,at)=>filmPitchProofBlocks(pitch,at)),names=(await recordedCast(context)).characters.map(row=>row.name);
  for(const frame of frames){const prompt=worldConceptBlocks(frame),refused=directorStillTextRefusal(prompt,names,"The Film proof")??validatePromptText(prompt,"executable");if(refused)throw new PlanningError(refused,409);}
  const captured=await currentPlanningInputShas(project);if(Object.entries(context.inputs).some(([ref,sha])=>captured.get(ref)!==sha))throw new PlanningError("The Film proof source moved while preparing it.",409);
  const assertCurrent=()=>{const current=new Map(captured);for(const ref of current.keys())if(!ref.startsWith("source."))current.delete(ref);for(const [ref,sha]of acceptedPlanningContentShas(project.id))current.set(ref,sha);
    for(const ref of current.keys())if(ref.startsWith("source.film-"))current.delete(ref);for(const [ref,sha]of filmPlanningSourceShas(project))current.set(ref,sha);
    const exact=getPlanningArtifact(artifactId);if(!exact||!["draft","accepted"].includes(exact.status)||exact.contentSha!==artifact.contentSha||planningSha(exact.content)!==artifact.contentSha||planningArtifactStaleness(exact,current).stale)throw new PlanningError("The recorded Film proof inputs changed before writing.",409);};
  assertCurrent();return {artifact,pitch,frames,assertCurrent};
}
/** Prepares concepts only; the artist's existing concept preview/render action admits each GPU Run. */
export async function prepareFilmPitchProofs(projectId:string,raw:unknown,overrides:{readonly hardwareProfileId?:string;readonly admitted?:(id:string)=>boolean}={}){
  const project=await getProject(projectId);if(!project)throw new PlanningError("Project not found.",404);
  if(!raw||typeof raw!=="object"||Array.isArray(raw))throw new PlanningError("A Film proof request object is required.",400);const body=raw as Record<string,unknown>;
  if(typeof body.artifactId!=="string"||typeof body.letter!=="string")throw new PlanningError("The exact Film look and letter are required.",400);
  if(body.engine!==undefined&&!isStoryboardConceptEngine(body.engine))throw new PlanningError("Choose an offered proof model.",400);
  if(body.redraw!==undefined&&typeof body.redraw!=="boolean")throw new PlanningError("redraw must be true or false.",400);
  const {pitch,frames}=await prepareFilmLookProof(project,body.artifactId,body.letter),profile=overrides.hardwareProfileId??currentRuntimePolicy().id,engine=(body.engine as StoryboardConceptEngine|undefined)??storyboardConceptEngineDefault(profile),refusal=storyboardConceptEngineHardwareRefusal(engine,profile);if(refusal)throw new PlanningError(refusal,409);
  if(!project.storyboardBoard&&!await createStoryboardBoard(projectId,project.name))throw new PlanningError("The board could not be created.",404);
  const live=listPlanningArtifactVersions(projectId,"film.look","").filter(row=>row.status==="draft"||row.status==="accepted").flatMap(row=>{const parsed=parseFilmLookV1(row.content);return parsed.ok?parsed.value.pitches:[];}).flatMap(candidate=>candidate.keyFrames.map((_,frameIndex)=>({letter:candidate.letter,frameIndex,blocks:filmPitchProofBlocks(candidate,frameIndex)})));
  const ensured=await ensureStoryboardPitchProofs(projectId,{letter:pitch.letter,frames,words:pitch.logline,engine,redraw:body.redraw===true,filmLookArtifactId:body.artifactId,
    admitted:overrides.admitted??((id)=>activeWorkflowPackageJobForResource(STORYBOARD_CONCEPT_RESOURCE_TYPE,id)!==null),live});
  if(!ensured)throw new PlanningError("The board no longer exists.",404);return {body:{conceptIds:ensured.conceptIds,engine,board:ensured.board}};
}
