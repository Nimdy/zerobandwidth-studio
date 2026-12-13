import "server-only";
import { identifyLocalArtifact } from "./local-artifact-identity";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { parseStillDirection, parseStillDirectionDraft, type StillDirection, type StillDirectionDraft, type StillDirectionInput } from "./artist-still-direction";
import { initialStillDirectionDraft, StillDirectionInputError, stillDirectionExpected, stillDirectionInputConflict, stillDirectionOptions, stillDirectionRevision, unresolvedStillDirectionInputs } from "./artist-still-direction-authority";
import { commitStillDirection, freezeBoardLocationDescriptors, getProjectReadOnly, withBoardLocationDescriptorsView } from "./store";
import { validatePromptText } from "./prompt-text";
import type { ComfyRef, Project, Shot } from "./types";
import { defaultStillEngineOn, stillEnginesOn, stillEngineDefaultLabel, stillEngineDefaultHint } from "./still-engine";
import { plannedStillLocationViewFor } from "./still-location-plan-server";
import type { PlannedStillLocationView } from "./still-location-view";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { refusalText } from "@/lib/server/refusal-text";

export class StillDirectionError extends Error {
  readonly status:number;
  constructor(message:string,status=409){super(message);this.name="StillDirectionError";this.status=status;}
}
export interface StillDirectionPreview {
  expected:string;draft:StillDirectionDraft;direction:Omit<StillDirection,"acceptedAt">;
  previewSha256:string;engine:"z-image"|"qwen-image-edit";
}
export interface StillDirectionDependencies {
  getProject:typeof getProjectReadOnly;
  readArtifact:(ref:ComfyRef)=>Promise<{sha256:string;byteLength:number}>;
  commit:typeof commitStillDirection;
  now:()=>string;
  /** The Director's locations plan for one shot: which kept view of its place its draft starts from. */
  plannedLocation:(project:Project,shot:Shot)=>PlannedStillLocationView|null;
}
async function readArtifact(ref:ComfyRef){
  return identifyLocalArtifact(ref);
}
const defaults:StillDirectionDependencies={getProject:getProjectReadOnly,readArtifact,commit:commitStillDirection,now:()=>new Date().toISOString(),plannedLocation:plannedStillLocationViewFor};
/*
 * A read and a preview OBSERVE: official board places without a frozen
 * descriptor are shown as they would be frozen, and nothing is written. Only
 * acceptance, an explicit write under the route's source-mutation maintenance,
 * persists those same additions before it proves the source unchanged. An
 * existing frozen descriptor is never rewritten by either.
 */
async function observe(projectId:string,shotId:string,deps:StillDirectionDependencies,persistLocations=false){
  const live=deps.getProject===defaults.getProject;
  if(live&&persistLocations) await freezeBoardLocationDescriptors(projectId);
  const stored=await deps.getProject(projectId);
  const project=stored&&live?await withBoardLocationDescriptorsView(stored):stored;
  const shot=project?.shots.find(s=>s.id===shotId);
  if(!stored||!project||!shot) throw new StillDirectionError("Project or Shot not found.",404);
  return {project,shot,stored};
}
/**
 * THE SOURCE A PREVIEW WILL CHECK, read the way the preview reads it: the
 * project as a still direction sees it (with what acceptance would freeze),
 * its shot, the source proof, and the Director's planned view of the shot's
 * place. A caller that drafts and previews (the bulk drafter, the Director's
 * bind) starts here, so a place's newly kept angle that the read shows and
 * acceptance freezes cannot make its own proof disagree with the preview's.
 */
export async function observedStillDirectionSource(projectId:string,shotId:string,overrides:Partial<StillDirectionDependencies>={}){
  const deps={...defaults,...overrides};const {project,shot}=await observe(projectId,shotId,deps);
  return {project,shot,expected:stillDirectionExpected(project,shot),plannedLocation:deps.plannedLocation(project,shot)};
}
export async function projectStillDirection(projectId:string,shotId:string,overrides:Partial<StillDirectionDependencies>={}){
  const deps={...defaults,...overrides};const {project,shot,stored}=await observe(projectId,shotId,deps);
  const accepted=parseStillDirection(shot.stillDirection);
  const reason=shot.stillDirection&&!accepted?"Stored direction is invalid. Review a new direction.":accepted?stillDirectionInputConflict(project,shot,accepted):null;
  const plannedLocation=deps.plannedLocation(project,shot);
  // The stored record is returned as stored; only the options, source proof and
  // draft reflect places that acceptance would freeze.
  return {project:stored,shot,accepted,status:reason?"stale" as const:accepted?"ready" as const:"unreviewed" as const,reason,
    expected:stillDirectionExpected(project,shot),options:stillDirectionOptions(project,shot),draft:initialStillDirectionDraft(project,shot,plannedLocation),
    /* Which view of its place the Director's locations plan gives this shot, and why the wide when one is planned (2026-11-17). Only where the plan reaches the shot. */
    ...(plannedLocation?{plannedLocation}:{}),
    /* The still models this machine offers beyond the default (#165); saving and admission still decide. */
    stillEngines:stillEnginesOn(currentRuntimePolicy().id),
    /* And what the DEFAULT is HERE. The picker used to print one frozen string naming Qwen
     * on every machine, including the Spark, which is scoped off every Qwen package. */
    stillEngineDefault:{label:stillEngineDefaultLabel(currentRuntimePolicy().id),hint:stillEngineDefaultHint(currentRuntimePolicy().id),
      /* Whether the picker OFFERS the empty option (2026-09-28): not where a shot is born with a model (klein
       * on the DGX Spark), where clearing it would silently mean Z-Image words only or a refusal. A shot that
       * already has no model still shows it, selected. */
      offered:defaultStillEngineOn(currentRuntimePolicy().id)===null}};
}
function validRequest(value:unknown):{expected:string;draft:StillDirectionDraft;previewSha256?:string}{
  if(!value||typeof value!=="object"||Array.isArray(value)) throw new StillDirectionError("Invalid still direction request.",400);
  const body=value as Record<string,unknown>;
  if(Object.keys(body).some(k=>!["expected","draft","previewSha256"].includes(k)) || typeof body.expected!=="string" || !/^[a-f0-9]{64}$/.test(body.expected)) throw new StillDirectionError("Invalid still direction source proof.",400);
  const draft=parseStillDirectionDraft(body.draft);
  if(!draft) throw new StillDirectionError("Choose valid composition, identity and treatment inputs.",400);
  const invalid=validatePromptText(draft.exactInstruction,"executable");if(invalid) throw new StillDirectionError(invalid,400);
  return {expected:body.expected,draft,...(typeof body.previewSha256==="string"?{previewSha256:body.previewSha256}:{})};
}
async function makePreview(project:Project,shot:Shot,request:ReturnType<typeof validRequest>,deps:StillDirectionDependencies):Promise<StillDirectionPreview>{
  if(stillDirectionExpected(project,shot)!==request.expected) throw new StillDirectionError("The Shot changed while you were editing. Reload its direction and review again.");
  let unresolved:ReturnType<typeof unresolvedStillDirectionInputs>;
  try{unresolved=unresolvedStillDirectionInputs(project,shot,request.draft);}
  catch(error){
    if(error instanceof StillDirectionInputError) throw new StillDirectionError(error.message);
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer (P0 #18). */
    console.error("Resolving a still direction's inputs failed",error);
    throw new StillDirectionError("The chosen inputs are unavailable.");
  }
  const inputs:StillDirectionInput[]=[];
  for(const input of unresolved){
    try{inputs.push({...input,...await deps.readArtifact(input.ref)});}
    catch(error){throw new StillDirectionError(`Cannot read the selected image: ${refusalText(error,"the file could not be read","Reading a still direction input's image failed")}`);}
  }
  const content={version:1 as const,exactInstruction:request.draft.exactInstruction,inputs,treatment:request.draft.treatment,
    compositionText:request.draft.composition.text,subjectText:request.draft.subjectText};
  const direction={...content,revision:stillDirectionRevision(content)};
  const conflict=stillDirectionInputConflict(project,shot,{...direction,acceptedAt:deps.now()});
  if(conflict) throw new StillDirectionError(conflict);
  const engine=inputs.length?"qwen-image-edit" as const:"z-image" as const;
  const previewSha256=stableJsonSha256({expected:request.expected,draft:request.draft,direction,engine});
  return {expected:request.expected,draft:request.draft,direction,engine,previewSha256};
}
export async function previewStillDirection(projectId:string,shotId:string,value:unknown,overrides:Partial<StillDirectionDependencies>={}){
  const deps={...defaults,...overrides};const request=validRequest(value);const {project,shot}=await observe(projectId,shotId,deps);
  const preview=await makePreview(project,shot,request,deps);
  const current=await observe(projectId,shotId,deps);
  if(stillDirectionExpected(current.project,current.shot)!==request.expected) throw new StillDirectionError("The Shot changed during preview. Reload and review again.");
  return {preview};
}
export async function acceptStillDirection(projectId:string,shotId:string,value:unknown,overrides:Partial<StillDirectionDependencies>={}){
  const deps={...defaults,...overrides};const request=validRequest(value);
  if(!request.previewSha256) throw new StillDirectionError("Preview the exact instruction and images before accepting.",400);
  const {project,shot}=await observe(projectId,shotId,deps,true);
  const preview=await makePreview(project,shot,request,deps);
  if(preview.previewSha256!==request.previewSha256) throw new StillDirectionError("The instruction or image bytes differ from the preview. Review the updated direction again.");
  const accepted={...preview.direction,acceptedAt:deps.now()};
  const result=await deps.commit(projectId,shotId,request.expected,accepted,async()=>{
    for(const input of accepted.inputs){
      const artifact=await deps.readArtifact(input.ref);
      if(artifact.sha256!==input.sha256||artifact.byteLength!==input.byteLength) throw new StillDirectionError("An image changed during acceptance. Review its new bytes.");
    }
  });
  if(result.outcome!=="saved") throw new StillDirectionError(result.outcome==="busy"?"Wait for this Shot's active render before accepting new direction.":"The Shot changed before acceptance. Reload and review again.",result.outcome==="missing"?404:409);
  return {project:result.project,shot:result.project.shots.find(s=>s.id===shotId)!,accepted};
}
