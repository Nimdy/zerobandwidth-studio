import "server-only";
import { createHash } from "node:crypto";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { getProjectReadOnly } from "@/lib/projects/store";
import { readDirectorMessages, readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { projectTimelineEditExpected, shotTimelineEditExpected } from "@/lib/projects/timeline-edit-authority";
import { parseTimelineEdit, parseTimelineEditMode, planEditedTimeline, timelineEditMatchesTake } from "@/lib/projects/timeline-edit";
import { verifyTimelineEditSource } from "@/lib/projects/timeline-edit-media";
import { projectExportSource } from "@/lib/projects/export-source";
import { exportProject } from "@/lib/projects/export-server";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import type { Project } from "@/lib/projects/types";
import type { DirectorCutCommand, DirectorCutReview, DirectorCutReviewBinding, DirectorCutExport, DirectorCutSource } from "./cut-types";
export type { DirectorCutCommand, DirectorCutReview, DirectorCutReviewBinding, DirectorCutExport } from "./cut-types";

const OWNERS={getProject:getProjectReadOnly,messages:readDirectorMessages,request:readDirectorMotionDraftRequest,
  previewCut:async(...args:Parameters<typeof import("@/lib/projects/timeline-edit-server").previewProjectTimelineEdit>)=>(await import("@/lib/projects/timeline-edit-server")).previewProjectTimelineEdit(...args),
  enableCut:async(...args:Parameters<typeof import("@/lib/projects/timeline-edit-server").enableProjectTimelineEdit>)=>(await import("@/lib/projects/timeline-edit-server")).enableProjectTimelineEdit(...args),
  saveTrim:async(...args:Parameters<typeof import("@/lib/projects/timeline-edit-server").saveShotTimelineEdit>)=>(await import("@/lib/projects/timeline-edit-server")).saveShotTimelineEdit(...args),
  exportCut:exportProject,verifySource:verifyTimelineEditSource};
export type DirectorCutDependencies=typeof OWNERS;
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==="object"&&!Array.isArray(value);
const hash=(value:unknown):value is string=>typeof value==="string"&&/^[a-f0-9]{64}$/.test(value);
const id=(value:unknown):value is string=>typeof value==="string"&&!!value&&value.length<=300&&value.trim()===value;
const fail=(message:string):never=>{throw new PlanningError(message,409);};
const digest=(value:unknown)=>stableJsonSha256(value);
export function parseDirectorCutReviewBinding(value:unknown):DirectorCutReviewBinding|null{
  return object(value)&&Object.keys(value).sort().join()==="messageId,sourceSha256"&&id(value.messageId)&&hash(value.sourceSha256)
    ? {messageId:value.messageId,sourceSha256:value.sourceSha256}:null;
}
export function parseDirectorCutCommand(value:unknown):DirectorCutCommand|null{
  if(!object(value)||typeof value.kind!=="string")return null;
  const keys:Record<string,string[]>={"review-cut":["kind"],"enable-exact-cut":["kind","reviewMessageId","sourceSha256"],
    "trim-exact-take":["kind","reviewMessageId","sourceSha256","shotId","inFrame","outFrame","holdFrames"],"export-exact-cut":["kind","reviewMessageId","sourceSha256"]};
  const allowed=keys[value.kind];if(!allowed)return null;
  if(Object.keys(value).sort().join()!==[...allowed].sort().join()||value.kind!=="review-cut"&&(!id(value.reviewMessageId)||!hash(value.sourceSha256))
    ||value.kind==="trim-exact-take"&&(!id(value.shotId)||!Number.isSafeInteger(value.inFrame)||(value.inFrame as number)<0||!Number.isSafeInteger(value.outFrame)||(value.outFrame as number)<=(value.inFrame as number)||value.holdFrames!==0)){
    throw new PlanningError("The cut command needs its exact displayed source and valid selected-take boundaries.",400);
  }
  return value as unknown as DirectorCutCommand;
}
export function isDirectorCutCommand(value:{readonly kind:string}):value is DirectorCutCommand{
  return ["review-cut","enable-exact-cut","trim-exact-take","export-exact-cut"].includes(value.kind);
}
function secondsFrame(seconds:string,edit:DirectorCutReview["edits"][number]["edit"]):number{
  const parts=seconds.split("."),scale=BigInt(10)**BigInt(parts[1]?.length??0),numerator=BigInt(parts.join(""))*BigInt(edit.source.fpsNumerator),denominator=scale*BigInt(edit.source.fpsDenominator);
  if(numerator%denominator!==BigInt(0))return fail("That duration is between source frames. Choose an exact frame-aligned duration; nothing was rounded.");
  const frame=Number(numerator/denominator);if(!Number.isSafeInteger(frame)||frame<=0||frame>edit.source.frameCount)return fail("That duration falls outside the verified selected take; no boundary was clamped.");
  return frame;
}
type CutIntent={kind:"review-cut"}|{kind:"enable-exact-cut"}|{kind:"export-exact-cut"}|{kind:"trim-exact-take";number:number;seconds:string};
function cutIntent(text:string):CutIntent|null{
  const clean=directorConversationEntry(text).text.replace(/[.!]+$/,"").trim();
  if(/[?]/.test(clean)||/\b(?:do not|don['’]t|maybe|perhaps|unless|should I|if|when|later)\b/i.test(clean))return null;
  if(/^(?:please\s+)?(?:show|review)(?: me)? (?:the |our |current )*(?:cut|timeline)$/i.test(clean))return {kind:"review-cut"};
  if(/^(?:please\s+)?(?:use|save) (?:this|the) (?:exact |reviewed )?cut$/i.test(clean))return {kind:"enable-exact-cut"};
  if(/^(?:please\s+)?export (?:this|the) (?:exact |reviewed )?(?:(?:new )?provisional )?(?:cut|film)(?: as (?:a )?(?:new )?provisional (?:cut|export))?$/i.test(clean))return {kind:"export-exact-cut"};
  const keep=/^(?:please\s+)?keep(?: only)? (?:the )?first (\d+(?:\.\d{1,9})?) (?:seconds?|secs?) (?:of|from) Shot\s*#?\s*(\d+)(?: at (?:1[×x]|normal speed))?$/i.exec(clean);
  const trim=/^(?:please\s+)?trim Shot\s*#?\s*(\d+) to (?:the )?first (\d+(?:\.\d{1,9})?) (?:seconds?|secs?)(?: at (?:1[×x]|normal speed))?$/i.exec(clean);
  return keep||trim?{kind:"trim-exact-take",number:Number(keep?.[2]??trim?.[1]),seconds:keep?.[1]??trim![2]}:null;
}
/** Recognition and execution share one intent parser; missing context never falls into inference. */
export function directorCutCommandRequested(text:string):boolean{return cutIntent(text)!==null;}
export function typedDirectorCutCommand(text:string,review?:DirectorCutReview|null):DirectorCutCommand|null{
  const intent=cutIntent(text);if(!intent)return null;
  if(intent.kind==="review-cut")return {kind:"review-cut"};
  if(!review)return fail("Show the current cut first so this decision names the exact selected Runs, media bytes and frame boundaries. No cut was changed or exported.");
  const binding={reviewMessageId:review.messageId,sourceSha256:review.sourceSha256};
  if(intent.kind==="enable-exact-cut")return {kind:intent.kind,...binding};
  if(intent.kind==="export-exact-cut"){if(!review.enabled)return fail("Use this exact cut first, then show its saved timing before exporting.");return {kind:intent.kind,...binding};}
  const take=review.edits.find(row=>row.number===intent.number);
  if(!take)return fail("That Shot is absent from the displayed cut. No selected take was guessed.");
  if(!review.enabled)return fail("Use this exact cut first to enable verified frame editing, then review it for a trim.");
  const outFrame=secondsFrame(intent.seconds,take.edit);
  if(!parseTimelineEdit({...take.edit,inFrame:0,outFrame,holdFrames:0}))return fail("This trim is invalid for the exact selected take.");
  return {kind:"trim-exact-take",...binding,shotId:take.shotId,inFrame:0,outFrame,holdFrames:0};
}
function reviewHash(review:Omit<DirectorCutReview,"sourceSha256">):string{return digest(review);}
function sourceOf(project:Project):DirectorCutSource{
  return JSON.parse(JSON.stringify({fps:project.fps,timelineEditMode:project.timelineEditMode??null,shots:[...project.shots].sort((a,b)=>a.index-b.index).map(shot=>({
    id:shot.id,index:shot.index,clip:shot.clip,clipRunId:shot.clipRunId??null,clipEdit:shot.clipEdit??null,durationSeconds:shot.durationSeconds,audioStart:shot.audioStart,audioEnd:shot.audioEnd}))}));
}
/** The existing expected-hash owner reads only these frozen timeline leaves. */
const sourceProject=(source:DirectorCutSource)=>source as unknown as Project;
export function directorCutReviewFromMessages(messages:readonly unknown[],binding?:DirectorCutReviewBinding|null):DirectorCutReview|null{
  const rows=messages.filter(object).filter(row=>row.role==="assistant"&&object(row.conversation)&&object(row.conversation.cutReview));
  const row=rows.filter(row=>!binding||row.id===binding.messageId).at(-1),value=row&&object(row.conversation)?row.conversation.cutReview:null;
  if(!object(value)||value.messageId!==row!.id||!id(value.projectId)||!hash(value.sourceSha256))return null;
  const {sourceSha256,...material}=value;
  try{if(reviewHash(material as unknown as Omit<DirectorCutReview,"sourceSha256">)!==sourceSha256||binding&&binding.sourceSha256!==sourceSha256)return null;}catch{return null;}
  return value as unknown as DirectorCutReview;
}
async function responseBody(response:Response){const body=await response.json();if(!response.ok)throw new PlanningError(typeof body.error==="string"?body.error:"The shared editing owner refused this exact source.",response.status);return body;}
export async function readDirectorCutReview(project:Project,messageId:string,overrides:Partial<DirectorCutDependencies>={}):Promise<DirectorCutReview>{
  const deps={...OWNERS,...overrides},body=await responseBody(await deps.previewCut(project.id)),fresh=await deps.getProject(project.id);
  if(!fresh||body.expected!==projectTimelineEditExpected(fresh))return fail("The selected cut changed while its actual media were being verified. Show the current cut again.");
  const mode=parseTimelineEditMode(body.mode);if(!mode||!Array.isArray(body.edits))return fail("The cut preview has no valid decoded frame map.");
  const ordered=[...fresh.shots].sort((a,b)=>a.index-b.index);
  if(body.edits.length!==ordered.length)return fail("The cut preview omitted a current selected take.");
  const edits=body.edits.map((row:unknown,index:number)=>{
    if(!object(row))return fail("The cut preview contains an invalid take.");
    const shot=ordered[index],edit=parseTimelineEdit(row.edit);
    if(!shot||row.shotId!==shot.id||!edit||edit.outputFps!==mode.fps||!timelineEditMatchesTake(edit,shot.clip,shot.clipRunId))return fail("The cut preview disagrees with its exact current selected take.");
    return {shotId:shot.id,number:shot.index,label:shot.label,expected:shotTimelineEditExpected(shot,fresh.timelineEditMode),edit};
  });
  const plan=planEditedTimeline(ordered.map((shot,index)=>({...shot,clipEdit:edits[index].edit})),mode),totalSeconds=plan.at(-1)!.endFrame/mode.fps;
  if(totalSeconds!==body.totalSeconds)return fail("The cut preview timing disagrees with its verified frame map.");
  const material={messageId,projectId:fresh.id,expected:body.expected as string,mode,source:sourceOf(fresh),edits,totalSeconds,enabled:!!fresh.timelineEditMode,exportSource:projectExportSource(fresh)};
  return {...material,sourceSha256:reviewHash(material)};
}
export function directorCutExportId(projectId:string,requestId:string):string{
  const bytes=createHash("sha256").update(JSON.stringify(["director-cut-export-v1",projectId,requestId])).digest().subarray(0,16);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const value=bytes.toString("hex");return `${value.slice(0,8)}-${value.slice(8,12)}-${value.slice(12,16)}-${value.slice(16,20)}-${value.slice(20)}`;
}
export async function executeDirectorCutCommand(input:{projectId:string;requestId:string;userMessageId:string;assistantMessageId:string;command:DirectorCutCommand;recovering?:boolean},overrides:Partial<DirectorCutDependencies>={}){
  const deps={...OWNERS,...overrides},command=parseDirectorCutCommand(input.command),request=deps.request(input.projectId,input.requestId),raw=request?.input as unknown;
  if(!command||!input.requestId||!object(raw))return fail("The cut operation needs its actual stable recorded conversation request.");
  const messages=await deps.messages(input.projectId,1000),artist=messages.find(row=>row.role==="user"&&row.id===input.userMessageId);
  const binding=command.kind==="review-cut"?null:{messageId:command.reviewMessageId,sourceSha256:command.sourceSha256},review=directorCutReviewFromMessages(messages,binding);
  /* The artist's typed words, or the semantic basis recorded on this same request (r14): it replaces only the re-parse. */
  const semantic=await directorSemanticBasisHolds({projectId:input.projectId,requestId:input.requestId,userMessageId:input.userMessageId,command});
  const parsed=artist&&!semantic?typedDirectorCutCommand(artist.text,review):null;
  if(!artist||typeof raw.text!=="string"||raw.text.trim()!==artist.text||!semantic&&(!parsed||digest(parsed)!==digest(command)))return fail("This cut action differs from the actual persisted filmmaker request. No consent or replacement text was inferred.");
  if(binding){
    const frozen=parseDirectorCutReviewBinding(raw.cutReview),closed=parseDirectorCutCommand(raw.command);
    if(!review||review.projectId!==input.projectId||!(frozen&&digest(frozen)===digest(binding)||closed&&digest(closed)===digest(command)))return fail("The request does not freeze this exact displayed cut review.");
    if(projectTimelineEditExpected(sourceProject(review.source))!==review.expected)return fail("The recorded cut source disagrees with its existing CAS identity.");
  }
  if(command.kind==="review-cut"&&input.recovering){
    const prior=messages.find(row=>row.role==="assistant"&&row.id===input.assistantMessageId);
    if(prior){
      const value=object(prior.conversation)?prior.conversation.cutReview:null;
      const old=object(value)&&hash(value.sourceSha256)?directorCutReviewFromMessages(messages,{messageId:prior.id,sourceSha256:value.sourceSha256}):null;
      if(!old||old.projectId!==input.projectId)return fail("This request's recorded cut review is invalid; its immutable message was preserved.");
      return {cutReview:old,replayed:true,text:prior.text};
    }
  }
  const project=await deps.getProject(input.projectId);if(!project)throw new PlanningError("Project not found.",404);
  if(command.kind==="review-cut"){
    const cutReview=await readDirectorCutReview(project,input.assistantMessageId,deps);
    return {cutReview,text:`Current cut: ${cutReview.edits.length} verified selected takes, ${cutReview.totalSeconds.toFixed(3)} seconds. Review the actual sources below. Ask me to use this exact cut, keep the first stated seconds of a Shot at 1×, or export the saved cut. No clip, visual verdict or release approval was created.`};
  }
  if(!review)return fail("The displayed cut review is unavailable.");
  if(command.kind==="export-exact-cut"){
    if(!review.enabled)return fail("Review and save the exact frame cut before export.");
    for(const row of review.edits)await deps.verifySource(row.edit);
    const exportId=directorCutExportId(project.id,input.requestId),result=await deps.exportCut(project.id,review.exportSource.options,{expectedSource:review.exportSource,exportId,observeOnly:input.recovering===true});
    const exported:DirectorCutExport={projectId:project.id,ref:result.ref,clipCount:result.clipCount,sourceSha256:review.sourceSha256,exportId,actor:directorConversationEntry(artist.text).actor,totalSeconds:review.totalSeconds};
    return {export:exported,text:`The ${review.totalSeconds.toFixed(3)}-second provisional movie is ready to play and review. Its ${result.clipCount} selected takes and earlier exports remain preserved. No owner's visual KEEP or release approval was recorded.`};
  }
  const targetEdits=review.edits.map(row=>({shotId:row.shotId,edit:command.kind==="trim-exact-take"&&row.shotId===command.shotId
    ? parseTimelineEdit({...row.edit,inFrame:command.inFrame,outFrame:command.outFrame,holdFrames:command.holdFrames})!:row.edit}));
  if(targetEdits.some(row=>!row.edit)||command.kind==="trim-exact-take"&&!targetEdits.some(row=>row.shotId===command.shotId))return fail("The trim does not match a verified selected take.");
  const editsById=new Map(targetEdits.map(row=>[row.shotId,row.edit]));
  const targetSource={...review.source,timelineEditMode:review.mode,shots:review.source.shots.map(shot=>({...shot,clipEdit:editsById.get(shot.id)!}))};
  const expectedResult=projectTimelineEditExpected(sourceProject(targetSource)),currentExpected=projectTimelineEditExpected(project);
  if(currentExpected===expectedResult){
    for(const row of targetEdits)await deps.verifySource(row.edit);
    const current=await deps.getProject(project.id);if(!current||projectTimelineEditExpected(current)!==expectedResult)return fail("The selected take changed during recovery. No edit was reapplied.");
    return {project:current,replayed:true,text:"This exact cut edit is already saved against the same selected take bytes. No edit, encoding or visual approval was repeated. Show the current cut before export."};
  }
  if(input.recovering)return fail("This pending request has no exact matching committed cut edit. Recovery cannot reapply it over a later decision.");
  if(currentExpected!==review.expected)return fail("The selected takes or cut changed after review. No trim or conversion was saved.");
  let result;
  if(command.kind==="enable-exact-cut")result=await responseBody(await deps.enableCut(project.id,{action:"enable",expected:review.expected,edits:targetEdits}));
  else{
    if(!project.timelineEditMode)return fail("Use this exact cut before trimming its verified selected take.");
    const row=review.edits.find(row=>row.shotId===command.shotId)!;
    result=await responseBody(await deps.saveTrim(project.id,row.shotId,{expected:row.expected,edit:editsById.get(row.shotId)}));
  }
  const saved=await deps.getProject(project.id);
  if(!saved||projectTimelineEditExpected(saved)!==expectedResult)return fail("The cut changed before its saved result could be confirmed. Its existing records are preserved.");
  return {project:result.project,replayed:false,text:command.kind==="enable-exact-cut"?"The exact reviewed frame cut is saved. Show the current cut before a trim or provisional export.":`Shot ${review.edits.find(row=>row.shotId===command.shotId)!.number} now keeps source frames [${command.inFrame}, ${command.outFrame}) at 1×, with no hold. Original media and Runs remain intact. Show the current cut to review its final timing before export.`};
}
