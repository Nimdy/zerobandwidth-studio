import "server-only";

import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { getProjectReadOnly, readStoredLtxI2vPromptCandidate } from "@/lib/projects/store";
import { readDirectorMessages, readDirectorMotionDraftRequest, bindDirectorMotionDraftRequest, directorRequestId } from "@/lib/projects/director";
import { acceptPromptCandidate, issueLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-server";
import { promptCandidateAcceptanceInput, projectPromptAuthorship } from "@/lib/projects/prompt-authorship";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { withShotSourceMutationMaintenance, DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { resolvedLtxMotionPrompt } from "@/lib/projects/ltx-reference-snapshot";
import { parseDirectorMotionReply } from "./motion-proposal";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import { directorMotionDraftSource } from "./motion-planning-server";
import type { DirectorConversationSnapshot } from "./conversation-types";
import type { Project, Shot } from "@/lib/projects/types";

export interface DirectorMotionCandidateBinding {
  readonly messageId: string;
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly shotId: string;
}
export interface DirectorMotionSaveCommand extends DirectorMotionCandidateBinding {
  readonly kind: "save-motion-candidate";
}
export interface DirectorLiteralMotionCommand {
  readonly kind: "preview-literal-motion";
  readonly shotNumber: number;
  readonly actionText: string;
  readonly cameraText: string;
}
export type DirectorMotionCommand = DirectorMotionSaveCommand | DirectorLiteralMotionCommand;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const id=(value:unknown):value is string=>typeof value==="string"&&value.length>0&&value.length<=300&&value.trim()===value;
const same=(left:DirectorMotionCandidateBinding,right:DirectorMotionCandidateBinding)=>left.messageId===right.messageId&&left.candidateId===right.candidateId&&left.candidateSha256===right.candidateSha256&&left.shotId===right.shotId;
function binding(value:unknown):DirectorMotionCandidateBinding|null {
  if(!object(value)||Object.keys(value).sort().join()!=="candidateId,candidateSha256,messageId,shotId"
    ||!id(value.messageId)||!id(value.candidateId)||!id(value.shotId)||typeof value.candidateSha256!=="string"||!/^[a-f0-9]{64}$/.test(value.candidateSha256))return null;
  return {messageId:value.messageId,candidateId:value.candidateId,candidateSha256:value.candidateSha256,shotId:value.shotId};
}
export function parseDirectorMotionCommand(value:unknown):DirectorMotionCommand|null {
  if(!object(value))return null;
  if(value.kind==="preview-literal-motion"){
    if(Object.keys(value).sort().join()!=="actionText,cameraText,kind,shotNumber"||!Number.isSafeInteger(value.shotNumber)||(value.shotNumber as number)<1
      ||typeof value.actionText!=="string"||!value.actionText.trim()||value.actionText.length>8000
      ||typeof value.cameraText!=="string"||!value.cameraText.trim()||value.cameraText.length>8000)throw new PlanningError("A literal motion preview needs one exact Shot and separate quoted action and framing words.",400);
    return {kind:"preview-literal-motion",shotNumber:value.shotNumber as number,actionText:value.actionText,cameraText:value.cameraText};
  }
  if(value.kind!=="save-motion-candidate")return null;
  const {kind,...rest}=value,parsed=binding(rest);
  if(!parsed)throw new PlanningError("The motion-save command needs its exact displayed proposal identity.",400);
  return {kind,...parsed};
}

/** Recognize explicit artist-authored previews before specialist inference, including malformed requests. */
export function directorLiteralMotionPreviewRequested(text:string):boolean {
  return /^(?:please\s+)?(?:preview|prepare|revise)\s+(?:the\s+)?motion(?:\s+(?:instruction|prompt))?\s+for\s+Shot\s*#?\s*\d+\b[\s\S]*\bexact\s+action\s+words\b/i.test(directorConversationEntry(text).text);
}
function literalMotionCommand(text:string):DirectorLiteralMotionCommand|null {
  if(!directorLiteralMotionPreviewRequested(text))return null;
  const wording=directorConversationEntry(text).text;
  const header=/^(?:please\s+)?(?:preview|prepare|revise)\s+(?:the\s+)?motion(?:\s+(?:instruction|prompt))?\s+for\s+Shot\s*#?\s*(\d+)\s+using\s+(?:these\s+)?exact\s+action\s+words\s*:\s*([“"])/i.exec(wording);
  const refuse=():never=>{throw new PlanningError("Preview one Shot using separate exact action and framing quotations. Saving or rendering requires a separate decision; no words were inferred.",409);};
  if(!header)return refuse();
  const afterHeader=wording.slice(header[0].length),actionEnd=afterHeader.indexOf(header[2]==="“"?"”":"\"");
  if(actionEnd<0)return refuse();
  const actionText=afterHeader.slice(0,actionEnd),remainder=afterHeader.slice(actionEnd+1);
  const framing=/^\s+and\s+(?:these\s+)?exact\s+(?:framing|camera)\s+words\s*:\s*([“"])/i.exec(remainder);
  if(!framing)return refuse();
  const afterFraming=remainder.slice(framing[0].length),cameraEnd=afterFraming.indexOf(framing[1]==="“"?"”":"\"");
  if(cameraEnd<0)return refuse();
  const cameraText=afterFraming.slice(0,cameraEnd),suffix=afterFraming.slice(cameraEnd+1).trim();
  if(!/^(?:[.]\s*)?(?:Do not save or (?:render|generate)[.]?)?$/i.test(suffix))return refuse();
  return parseDirectorMotionCommand({kind:"preview-literal-motion",shotNumber:Number(header[1]),actionText,cameraText}) as DirectorLiteralMotionCommand;
}

/** An explicit Save request; approval, discussion and contextual identity alone do not save. */
export function directorMotionSaveRequested(text:string):boolean {
  const wording=directorConversationEntry(text).text.replace(/[‘’]/g,"'");
  if(wording.includes("?")||/\b(?:maybe|perhaps|if|unless|later|once|when|might|only\s+after)\b/i.test(wording)
    ||/\b(?:do\s+not|don't|never)\s+save\b/i.test(wording))return false;
  return wording.split(/[.!;\n]/).some(clause=>{
    const request=/^\s*(?:(?:yes|ok|okay|approved|agreed)[,\s]+)?(?:please\s+)?save\b\s*/i.exec(clause);
    if(!request)return false;
    const target=clause.slice(request[0].length);
    return !/^(?:(?:the|this|that|my|our|current|exact|approved|proposed|corrected|latest|new)\s+)*(?:shot\s*#?\s*\d+(?:'s)?\s+)?(?:stor(?:y|ies)|stills?|images?|clips?|videos?|animations?|projects?|locations?|characters?|styles?|pitches|pitch|palettes?)\b/i.test(target);
  });
}
function refuseCombinedAction(text:string):void {
  for(const action of text.matchAll(/\b(?:revise|rewrite|fix|edit|change|render|animate|generate)\b/gi)) {
    const before=text.slice(0,action.index).replace(/[‘’]/g,"'").split(/[.!?;\n]/).at(-1)!;
    if(/\b(?:do\s+not|don't|never|no|without)\s*(?:please\s+)?$/i.test(before))continue;
    throw new PlanningError("Save this exact proposal separately from corrections or generation. No instruction was saved and no render was authorized.",409);
  }
}

/** Resolve the current displayed preview; never accept replacement prompt text from chat. */
export function typedDirectorMotionCommand(text:string,snapshot:Pick<DirectorConversationSnapshot,"messages">,focusShotId:string|null=null,
  contextual?:DirectorMotionCandidateBinding,replyToMessageId?:string):DirectorMotionCommand|null {
  const literal=literalMotionCommand(text);
  if(literal)return literal;
  if(!directorMotionSaveRequested(text)){
    // A motion preview can coexist with a Film question. Never let an
    // unqualified yes fall through and approve that different artifact.
    if(contextual&&/^yes[.!]?$/i.test(text.trim()))throw new PlanningError("Please name the decision: save this exact motion instruction, or accept the Film proposal. Your yes could refer to either; no decision was recorded.",409);
    return null;
  }
  refuseCombinedAction(text);
  const supplied=contextual?binding(contextual):null;
  if(contextual&&!supplied)throw new PlanningError("The displayed motion proposal identity is malformed. Reload its review before saving.",400);
  const selectedId=focusShotId??supplied?.shotId;
  const latest=snapshot.messages.filter(row=>row.role==="assistant"&&row.shotId===selectedId&&row.conversation?.motionCandidate).at(-1);
  const candidate=latest?.conversation?.motionCandidate;
  if(!latest||!candidate||(!supplied&&replyToMessageId!==latest.id))throw new PlanningError("Review the current motion proposal for this Shot before saving it. Its exact identity must accompany your approval.",409);
  const current={messageId:latest.id,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,shotId:candidate.shotId};
  if(latest.shotId!==candidate.shotId||supplied&&!same(supplied,current)||focusShotId&&focusShotId!==current.shotId)throw new PlanningError("That Save request names another or older motion proposal. Nothing was rebound.",409);
  return {kind:"save-motion-candidate",...current};
}

function nextText(shot:Shot):string {
  return `Shot ${shot.index}'s exact motion instruction is saved. Next, review a bounded motion-test proposal for this Shot in this conversation. Saving text does not approve its opening image or any clip and supplies no GPU authorization.`;
}

/** Same acceptance owner and scoped maintenance guard as Advanced's Save button. */
export async function executeDirectorMotionCommand(input:{projectId:string;requestId:string;userMessageId:string;command:DirectorMotionCommand},overrides:{issue?:typeof issueLtxI2vPromptCandidate}={}) {
  const command=parseDirectorMotionCommand(input.command);
  if(!command)throw new PlanningError("Unsupported motion conversation action.",400);
  /* The artist's typed words, or the semantic basis recorded on this same request (r14): it replaces only the re-parse
     (literal preview) or the explicit-Save predicate (save); every binding, freeze and source check below still runs. */
  const semantic=await directorSemanticBasisHolds({projectId:input.projectId,requestId:input.requestId,userMessageId:input.userMessageId,command});
  if(command.kind==="preview-literal-motion")return previewLiteralMotion(input,command,overrides.issue??issueLtxI2vPromptCandidate,semantic);
  const request=readDirectorMotionDraftRequest(input.projectId,input.requestId);
  if(!request?.input||!semantic&&!directorMotionSaveRequested(request.input.text))throw new PlanningError("The recorded artist message does not explicitly request saving this motion proposal.",409);
  refuseCombinedAction(request.input.text);
  const contextual="motionCandidate" in request.input?binding(request.input.motionCandidate):null;
  const closed=parseDirectorMotionCommand(request.input.command);
  if(!(contextual&&same(contextual,command)||closed?.kind==="save-motion-candidate"&&same(closed,command)||request.input.replyToMessageId===command.messageId&&request.input.shotId===command.shotId))throw new PlanningError("This request does not freeze the exact motion proposal being saved. No instruction was saved.",409);
  const messages=await readDirectorMessages(input.projectId,1000),artist=messages.find(row=>row.id===input.userMessageId);
  if(artist?.role!=="user"||artist.text.trim()!==request.input.text.trim())throw new PlanningError("The recorded artist approval is unavailable. No instruction was saved.",409);
  const latest=messages.filter(row=>row.role==="assistant"&&row.shotId===command.shotId&&row.conversation?.motionCandidate).at(-1);
  const shown=latest?.conversation?.motionCandidate;
  if(!latest||!shown||latest.id!==command.messageId||shown.id!==command.candidateId||shown.candidateSha256!==command.candidateSha256)throw new PlanningError("The displayed motion candidate changed. Review the current proposal before saving.",409);
  const stored=await readStoredLtxI2vPromptCandidate(command.candidateId),project=await getProjectReadOnly(input.projectId),shot=project?.shots.find(row=>row.id===command.shotId);
  const candidate=stored.candidate;
  if(stored.outcome!=="found"||!candidate||!project||!shot||candidate.projectId!==project.id||candidate.shotId!==shot.id||candidate.candidateSha256!==command.candidateSha256)throw new PlanningError("The exact stored motion proposal is missing or disagrees with its displayed identity.",409);
  for(const mention of request.input.text.matchAll(/\bshot\s*#?\s*(\d+)\b/gi)) {
    if(Number(mention[1])!==shot.index)throw new PlanningError("The Save text names another Shot than the displayed motion proposal. Nothing was rebound.",409);
  }
  const valid=parseDirectorMotionReply(JSON.stringify({reply:"Review this motion instruction.",motionProposal:{fields:candidate.sourceFields}}),project,shot,true);
  if(!valid.fields)throw new PlanningError(valid.error??"This motion proposal is invalid and cannot be saved through the Director.",409);
  let result;
  try{result=await withShotSourceMutationMaintenance(project.id,shot.id,"Save exact Director motion proposal",()=>acceptPromptCandidate(project.id,shot.id,promptCandidateAcceptanceInput(candidate)));}
  catch(error){if(error instanceof DestructiveMaintenanceBusyError)throw new PlanningError(error.message,409);throw error;}
  if("reason" in result)throw new PlanningError(result.reason,result.outcome==="missing"?404:409);
  return {shot:result.shot,outcome:result.outcome,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,
    source:{messageId:latest.id,shotRevision:candidate.shotRevision,sourcePromptSha256:candidate.sourcePromptSha256,sourceFieldsSha256:candidate.sourceFieldsSha256,
      exactPromptSha256:candidate.exactPromptSha256,keyframeSha256:candidate.keyframe.sha256},
    text:nextText(result.shot),nextAction:{kind:"review-bounded-motion-test" as const,shotId:shot.id,requiresGPUAuthorization:true}};
}

/** Artist-authored Guided preview. The existing request and issuer own source CAS and immutable identity. */
async function previewLiteralMotion(input:{projectId:string;requestId:string;userMessageId:string},command:DirectorLiteralMotionCommand,issue:typeof issueLtxI2vPromptCandidate,semantic:boolean){
  const fail=(message:string):never=>{throw new PlanningError(message,409);};
  const request=readDirectorMotionDraftRequest(input.projectId,input.requestId),messages=await readDirectorMessages(input.projectId,1000);
  const artist=messages.find(row=>row.id===input.userMessageId&&row.role==="user"),parsed=artist&&!semantic?literalMotionCommand(artist.text):null;
  if(!request?.input||!artist||artist.text!==request.input.text.trim()||!semantic&&(!parsed||stableJsonSha256(parsed)!==stableJsonSha256(command)))return fail("This literal motion preview differs from the actual recorded artist request. No replacement words were inferred.");
  const project=await getProjectReadOnly(input.projectId),shot=project?.shots.find(row=>row.index===command.shotNumber);
  if(!project||!shot)return fail("That Shot is not in the current project.");
  if(request.input.shotId&&request.input.shotId!==shot.id)return fail("The literal preview names another Shot than the focused recorded request. Nothing was rebound.");
  const fields={initialFraming:{mode:"source-owned" as const},action:{mode:"text" as const,text:command.actionText},interaction:{mode:"not-applicable" as const},
    performance:{mode:"not-applicable" as const},camera:{mode:"text" as const,text:command.cameraText},audio:{mode:"not-applicable" as const},atmosphere:{mode:"source-owned" as const}};
  const candidateId=`${directorRequestId(project.id,input.requestId)}:literal-motion`,stored=await readStoredLtxI2vPromptCandidate(candidateId);
  let candidate;
  if(stored.outcome==="found"){
    candidate=stored.candidate;
    if(!request.motionDraft||request.motionDraft.inference||request.motionDraft.shotId!==shot.id||request.motionDraft.userMessageId!==artist.id
      ||candidate.projectId!==project.id||candidate.shotId!==shot.id||candidate.issuedAt!==artist.ts||stableJsonSha256(candidate.sourceFields)!==stableJsonSha256(fields))return fail("This recorded preview identity disagrees with its immutable artist words or source binding.");
  }else{
    if(stored.outcome!=="missing")return fail("The stored literal motion preview is malformed; its history was preserved.");
    const valid=parseDirectorMotionReply(JSON.stringify({reply:"Review the artist's exact motion words.",motionProposal:{fields}}),project,shot,true);
    if(!valid.fields)return fail(valid.error??"The quoted motion fields are invalid; nothing was issued.");
    const source=await directorMotionDraftSource(project,shot.id);
    const bound=bindDirectorMotionDraftRequest(project.id,input.requestId,{shotId:shot.id,sourceSha:source.sourceSha,userMessageId:artist.id});
    if(bound.inference||bound.sourceSha!==source.sourceSha)return fail("The Shot, opening image bytes, accepted direction or continuity source changed after this request was bound. No preview was rebound.");
    // Compare the same project/Shot/following material under the issuer's lock;
    // the issuer independently verifies exact selected image bytes and revision.
    const material=(current:Project)=>({project:{id:current.id,name:current.name,kind:current.kind,brief:current.brief??null,treatment:current.treatment??null,castDescriptors:current.castDescriptors??null},
      shot:current.shots.find(row=>row.id===shot.id),following:current.shots.find(row=>row.index===shot.index+1)??null});
    const expectedMaterial=stableJsonSha256(material(project));
    const issued=await issue(project.id,shot.id,{fields:valid.fields},{id:candidateId,issuedAt:artist.ts,
      expected:{shotRevision:shot.updatedAt,sourcePrompt:resolvedLtxMotionPrompt(shot),keyframe:shot.keyframe!,keyframeSha256:source.opening.sha256},
      currentSource:current=>stableJsonSha256(material(current))===expectedMaterial});
    if(issued.outcome!=="issued")return fail(issued.reason);
    candidate=issued.candidate;
  }
  return {shot,outcome:"issued" as const,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,motionCandidate:candidate,
    motionCandidateOrigin:{kind:"artist-literal" as const,requestId:input.requestId,userMessageId:artist.id},
    text:`Shot ${shot.index}: review your exact action and framing words below. This immutable preview has not been saved; its source may have changed after issuance. Ask me to save this exact motion instruction when ready. No model completion, visual approval or GPU authorization was used.`};
}

/** Read the accepted pointer and exact current bytes after refresh; this performs no action. */
export async function readDirectorSavedMotionNextStep(project:Project,focusShotId?:string|null,contextual?:DirectorMotionCandidateBinding) {
  const current=await getProjectReadOnly(project.id),selectedId=focusShotId??contextual?.shotId,shot=current?.shots.find(row=>row.id===selectedId);
  if(!shot?.promptAuthorship||shot.promptAuthorship.authorship!=="guided"||!shot.keyframe)return null;
  const stored=await readStoredLtxI2vPromptCandidate(shot.promptAuthorship.candidateId),candidate=stored.candidate;
  if(stored.outcome!=="found"||!candidate||candidate.projectId!==project.id||candidate.shotId!==shot.id
    ||contextual&&(contextual.candidateId!==candidate.id||contextual.candidateSha256!==candidate.candidateSha256||contextual.shotId!==shot.id))return null;
  const provenance=projectPromptAuthorship(shot,candidate);
  if(provenance?.authorship!=="guided"||resolvedLtxMotionPrompt(shot)!==(candidate.motionPrompt||candidate.exactPrompt)
    ||shot.keyframe.filename!==candidate.keyframe.ref.filename||shot.keyframe.subfolder!==candidate.keyframe.ref.subfolder||shot.keyframe.type!==candidate.keyframe.ref.type)return null;
  try{const image=await identifyLocalArtifact(shot.keyframe);if(image.sha256!==candidate.keyframe.sha256||image.byteLength!==candidate.keyframe.byteLength)return null;}catch{return null;}
  return {shot,candidateId:candidate.id,candidateSha256:candidate.candidateSha256,text:nextText(shot),nextAction:{kind:"review-bounded-motion-test" as const,shotId:shot.id,requiresGPUAuthorization:true}};
}
