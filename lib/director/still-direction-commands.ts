import "server-only";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readDirectorMessages, readDirectorMotionDraftRequest } from "@/lib/projects/director";
import { getProjectReadOnly } from "@/lib/projects/store";
import { projectStillDirection, previewStillDirection, acceptStillDirection } from "@/lib/projects/artist-still-direction-server";
import { withShotSourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { stillLocationSummary } from "@/lib/projects/still-location-view";
import { artistAuthoredInstruction, instructionParagraphs } from "@/lib/projects/artist-still-direction";
import { PlanningError } from "@/lib/projects/planning/artifact-store";
import { directorConversationEntry } from "./production-intent";
import { directorSemanticBasisHolds } from "./semantic-basis";
import { proposeDirectorStillInstruction } from "./still-proposal-server";
import type { DirectorStillDirectionBinding, DirectorStillDirectionCommand, DirectorStillDirectionProvenance, DirectorStillDirectionReview, DirectorStillProposal, DirectorStillProposalBasis, DirectorStillProposalRequest } from "./still-direction-types";

export type { DirectorStillDirectionBinding, DirectorStillDirectionCommand, DirectorStillDirectionProvenance, DirectorStillDirectionReview, DirectorStillProposal, DirectorStillProposalRequest } from "./still-direction-types";
export interface DirectorStillDirectionDependencies {
  getProject: typeof getProjectReadOnly;
  messages: typeof readDirectorMessages;
  request: typeof readDirectorMotionDraftRequest;
  projectDirection: typeof projectStillDirection;
  previewDirection: typeof previewStillDirection;
  acceptDirection: typeof acceptStillDirection;
  maintain: typeof withShotSourceMutationMaintenance;
  readArtifact: typeof identifyLocalArtifact;
  /** r15: the Director's proposed words (the local 35B; `still-proposal-server.ts`). */
  propose: typeof proposeDirectorStillInstruction;
}
const defaults:DirectorStillDirectionDependencies={getProject:getProjectReadOnly,messages:readDirectorMessages,request:readDirectorMotionDraftRequest,
  projectDirection:projectStillDirection,previewDirection:previewStillDirection,acceptDirection:acceptStillDirection,maintain:withShotSourceMutationMaintenance,readArtifact:identifyLocalArtifact,
  propose:input=>proposeDirectorStillInstruction(input)};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
function refuse(message:string):never{throw new PlanningError(message,409);}
function clean(text:string){return directorConversationEntry(text).text.trim().replace(/[.!]+$/,"");}
export function parseDirectorStillDirectionBinding(value:unknown):DirectorStillDirectionBinding|null{
  if(!object(value)||Object.keys(value).sort().join()!=="messageId,previewSha256,shotId"||typeof value.messageId!=="string"||!value.messageId
    ||typeof value.shotId!=="string"||!value.shotId||typeof value.previewSha256!=="string"||!/^[a-f0-9]{64}$/.test(value.previewSha256))return null;
  return value as unknown as DirectorStillDirectionBinding;
}
const guidanceLine=(v:unknown)=>typeof v==="string"&&!!v.trim()&&v.length<=160;
/** The Shot's current still direction as a request was read against: its id, its accepted revision (or none) and the sha of its words. */
function parseDirectorStillBasis(basis:unknown):DirectorStillProposalBasis|null{
  if(!object(basis)||Object.keys(basis).sort().join()!=="instructionSha256,revision,shotId"||typeof basis.shotId!=="string"||!basis.shotId
    ||!(basis.revision===null||typeof basis.revision==="string"&&/^[a-f0-9]{64}$/.test(basis.revision))||typeof basis.instructionSha256!=="string"||!/^[a-f0-9]{64}$/.test(basis.instructionSha256))return null;
  return basis as unknown as DirectorStillProposalBasis;
}
/**
 * r15: A DIRECTOR PROPOSAL REQUEST. Bound to the Shot's CURRENT still direction (its accepted revision, or none, and the sha of
 * its exact current words) as the records stood when the request was read; carries the filmmaker's guidance as the reading
 * recorded it (1-6 changes, 0-6 keeps). Exclusive with exact words, a displayed binding and source choices: a proposal never
 * chooses a source.
 */
export function parseDirectorStillProposalRequest(value:unknown):DirectorStillProposalRequest|null{
  /* The shape first (review r15, finding 11): `proposal: null` is a 400 refusal, never a TypeError. */
  if(!object(value))return null;
  const keys=Object.keys(value).sort().join();
  if(keys!=="basis,changes,keep,origin"&&keys!=="basis,changes,keep,origin,request"||value.origin!=="director-proposal")return null;
  if(value.request!==undefined&&(typeof value.request!=="string"||!value.request.trim()||value.request.length>600))return null;
  if(!parseDirectorStillBasis(value.basis))return null;
  if(!Array.isArray(value.changes)||!value.changes.length||value.changes.length>6||!value.changes.every(guidanceLine)
    ||!Array.isArray(value.keep)||value.keep.length>6||!value.keep.every(guidanceLine))return null;
  return value as unknown as DirectorStillProposalRequest;
}
export function parseDirectorStillDirectionCommand(value:unknown):DirectorStillDirectionCommand|null{
  if(!object(value))return null;
  if(value.kind==="preview-still-direction"&&value.proposal!==undefined){
    if(Object.keys(value).sort().join()!=="kind,proposal,shotNumber"||!Number.isSafeInteger(value.shotNumber)||(value.shotNumber as number)<1||!parseDirectorStillProposalRequest(value.proposal))
      throw new PlanningError("A proposed still instruction names one Shot, its current direction and the filmmaker's guidance only.",400);
    return value as unknown as DirectorStillDirectionCommand;
  }
  /* r15 journey: the filmmaker's exact words bound to the Shot's CURRENT direction (read from the records, never from a
     displayed preview); exclusive with a displayed binding and with source choices: the sources stay as they are. */
  if(value.kind==="preview-still-direction"&&value.basis!==undefined){
    if(Object.keys(value).sort().join()!=="basis,exactInstruction,kind,shotNumber"||!Number.isSafeInteger(value.shotNumber)||(value.shotNumber as number)<1
      ||typeof value.exactInstruction!=="string"||!value.exactInstruction.trim()||value.exactInstruction.length>8000||!parseDirectorStillBasis(value.basis))
      throw new PlanningError("Exact words for a Shot's opening still name one Shot, its current direction and the words only.",400);
    return value as unknown as DirectorStillDirectionCommand;
  }
  if(value.kind==="preview-still-direction"){
    if(Object.keys(value).some(k=>!["kind","shotNumber","locationName","identityNames","exactInstruction","binding"].includes(k))||!Number.isSafeInteger(value.shotNumber)||(value.shotNumber as number)<1
      ||value.locationName!==undefined&&(typeof value.locationName!=="string"||!value.locationName.trim()||value.locationName.length>300)
      ||value.identityNames!==undefined&&(!Array.isArray(value.identityNames)||!value.identityNames.length||value.identityNames.length>2||value.identityNames.some(name=>typeof name!=="string"||!name.trim()||name.length>300)||new Set(value.identityNames.map(name=>String(name).toLocaleLowerCase())).size!==value.identityNames.length)
      ||value.exactInstruction!==undefined&&(typeof value.exactInstruction!=="string"||!value.exactInstruction.trim()||value.exactInstruction.length>8000||!parseDirectorStillDirectionBinding(value.binding))
      ||value.binding!==undefined&&(value.exactInstruction===undefined||!parseDirectorStillDirectionBinding(value.binding)))throw new PlanningError("Name one exact Shot, its ordered existing sources, or the displayed preview and exact quoted words.",400);
    return value as unknown as DirectorStillDirectionCommand;
  }
  if(value.kind!=="save-still-direction")return null;
  const binding=parseDirectorStillDirectionBinding(value.binding);
  if(Object.keys(value).sort().join()!=="binding,kind"||!binding)throw new PlanningError("Save needs the exact displayed still-direction binding.",400);
  return {kind:"save-still-direction",binding};
}
export function directorStillDirectionReviewFromMessages(messages:readonly unknown[],binding?:DirectorStillDirectionBinding):DirectorStillDirectionReview|null{
  const row=messages.filter(object).filter(row=>row.role==="assistant"&&(!binding||row.id===binding.messageId)&&object(row.conversation)&&object(row.conversation.stillDirectionReview)).at(-1);
  const review=row?(row.conversation as Record<string,unknown>).stillDirectionReview as DirectorStillDirectionReview:null;
  return review&&review.messageId===row!.id&&(!binding||review.shotId===binding.shotId&&review.preview?.previewSha256===binding.previewSha256)?review:null;
}
export function typedDirectorStillDirectionCommand(text:string,review?:DirectorStillDirectionReview|null):DirectorStillDirectionCommand|null{
  const wording=clean(text);
  const prepare=/(?:^|\n\s*\n)(?:please\s+)?Prepare\s+Shot\s*#?\s*(\d+)(?:['’]s)?\s+exact\s+opening\s+still\s+using\s+([^.!?\n]+?)\s+as\s+the\s+location\s+reference,\s+followed\s+by\s+([^,\n]+?)['’]s\s+selected\s+(?:(?:complete\s+)?(?:clothed\s+)?(?:full-figure|mechanical-body)\s+)?source\s+and\s+([^,\n]+?)['’]s\s+selected\s+(?:(?:complete\s+)?(?:clothed\s+)?(?:full-figure|mechanical-body)\s+)?source,\s+in\s+that\s+order\./i.exec(wording);
  if(prepare)return parseDirectorStillDirectionCommand({kind:"preview-still-direction",shotNumber:Number(prepare[1]),locationName:prepare[2].trim(),identityNames:[prepare[3].trim(),prepare[4].trim()]});
  const quoted=/^(?:please\s+)?(?:preview|revise|replace)\s+(?:the\s+)?Shot\s*#?\s*(\d+)(?:['’]s)?\s+(?:exact\s+)?opening\s+(?:still\s+)?instruction\s+with\s+(?:these\s+)?exact\s+words\s*:\s*([“"])([\s\S]*)$/i.exec(wording);
  if(quoted){
    const at=quoted[3].lastIndexOf(quoted[2]==="“"?"”":'"');
    if(at<0)refuse("Provide the complete exact quoted opening instruction.");
    const suffix=quoted[3].slice(at+1).trim().replace(/^[.!]\s*/,"");
    if(suffix&&!/^Do not (?:save or render|save or generate)(?: anything)?(?: yet)?$/i.test(suffix))refuse("This quoted change prepares a preview only; save and generation require separate exact decisions.");
    if(!review||review.shotNumber!==Number(quoted[1]))refuse("Review this exact Shot's current ordered images before previewing replacement words.");
    return parseDirectorStillDirectionCommand({kind:"preview-still-direction",shotNumber:review.shotNumber,exactInstruction:quoted[3].slice(0,at),binding:{messageId:review.messageId,shotId:review.shotId,previewSha256:review.preview.previewSha256}});
  }
  if(/\?|\b(?:maybe|perhaps|unless|do not|don['’]t|not yet|if|when|once)\b/i.test(wording))return null;
  const show=/^(?:please\s+)?(?:show|preview)(?: me)?\s+(?:the\s+)?[Ss]hot\s*#?\s*(\d+)(?:['’]s)?\s+(?:exact\s+)?opening\s+(?:still\s+)?instruction(?:\s+using\s+(.+))?$/i.exec(wording);
  if(show)return {kind:"preview-still-direction",shotNumber:Number(show[1]),...(show[2]?{locationName:show[2].trim()}: {})};
  const save=/^(?:please\s+)?save\s+(?:this|the)\s+(?:exact\s+)?opening\s+(?:still\s+)?instruction(?:\s+for\s+[Ss]hot\s*#?\s*(\d+))?$/i.exec(wording);
  if(!save){if(/^(?:please\s+)?(?:preview|revise|replace)\b[\s\S]*\bopening\s+(?:still\s+)?instruction\b[\s\S]*\bwords\b/i.test(wording))refuse("Provide the exact quoted opening instruction; no new words were inferred.");return null;}
  if(!review)refuse("Review the exact opening still instruction and ordered images in this conversation before saving.");
  if(save[1]&&Number(save[1])!==review.shotNumber)refuse("That Save names another Shot than the displayed still review.");
  return {kind:"save-still-direction",binding:{messageId:review.messageId,shotId:review.shotId,previewSha256:review.preview.previewSha256}};
}

/** Same preview, byte verification, scoped maintenance and commit authority as Advanced. */
export async function executeDirectorStillDirectionCommand(input:{projectId:string;requestId:string;userMessageId:string;assistantMessageId:string;command:DirectorStillDirectionCommand;recovering?:boolean},overrides:Partial<DirectorStillDirectionDependencies>={}){
  const deps={...defaults,...overrides},command=parseDirectorStillDirectionCommand(input.command);
  if(!command||!input.requestId)refuse("The action needs its stable recorded conversation request.");
  const messages=await deps.messages(input.projectId,1000),artist=messages.find(row=>row.id===input.userMessageId&&row.role==="user");
  const review="binding" in command&&command.binding?directorStillDirectionReviewFromMessages(messages,command.binding):null;
  /* The artist's typed words, or the semantic basis recorded on this same request (r14): it replaces only the re-parse. */
  const semantic=await directorSemanticBasisHolds({projectId:input.projectId,requestId:input.requestId,userMessageId:input.userMessageId,command});
  const parsed=artist&&!semantic?typedDirectorStillDirectionCommand(artist.text,review):null;
  if(!artist||!semantic&&(!parsed||stableJsonSha256(parsed)!==stableJsonSha256(command)))refuse("This operation differs from the actual recorded filmmaker request and displayed review.");
  const project=await deps.getProject(input.projectId);
  if(!project)throw new PlanningError("Project not found.",404);
  if(command.kind==="preview-still-direction"){
    const shot=project.shots.find(row=>row.index===command.shotNumber);
    if(!shot)refuse("That Shot is not in the current project.");
    const projected=await deps.projectDirection(project.id,shot.id);
    if(command.proposal)return previewDirectorProposal({assistantMessageId:input.assistantMessageId,project,shot,projected,request:command.proposal,deps});
    if(command.basis)return previewArtistWords({assistantMessageId:input.assistantMessageId,shot,projected,words:command.exactInstruction!,basis:command.basis,deps,projectId:project.id});
    let draft={...projected.draft,exactInstruction:command.exactInstruction??projected.accepted?.exactInstruction??shot.prompt};
    if(command.binding){
      const request=deps.request(project.id,input.requestId),raw=request?.input as unknown as Record<string,unknown>|undefined;
      const frozen=parseDirectorStillDirectionBinding(raw?.stillDirection),closed=parseDirectorStillDirectionCommand(raw?.command);
      if(!review||review.projectId!==project.id||review.shotId!==shot.id||raw?.text!==artist!.text||!(frozen&&stableJsonSha256(frozen)===stableJsonSha256(command.binding)||closed&&stableJsonSha256(closed)===stableJsonSha256(command)))refuse("The quoted revision does not freeze the exact displayed still preview.");
      if(projected.expected!==review.preview.expected)refuse("The Shot changed after its displayed still preview. Review its current source before revising words.");
      for(const item of review.preview.direction.inputs){const bytes=await deps.readArtifact(item.ref);if(bytes.sha256!==item.sha256||bytes.byteLength!==item.byteLength)refuse("A reviewed image changed before the quoted revision.");}
      draft={...review.preview.draft,exactInstruction:command.exactInstruction!};
    }
    if(command.locationName){
      const matches=projected.options.locations.filter(row=>row.name.toLocaleLowerCase()===command.locationName!.toLocaleLowerCase());
      if(matches.length!==1)refuse("Name one exact frozen board location; no reference was guessed or substituted.");
      draft={...draft,composition:{...draft.composition,source:"location",locationId:matches[0].locationId}};
    }else if(projected.options.locations.length>1&&draft.composition.source==="words")refuse(`Choose the intended location for this Shot: ${projected.options.locations.map(row=>row.name).join(", ")}.`);
    if(command.identityNames){
      const identities=command.identityNames.map(name=>{
        const matches=projected.options.identities.filter(row=>row.name.toLocaleLowerCase()===name.toLocaleLowerCase());
        if(matches.length!==1||!matches[0].views.some(view=>view.view==="source"))refuse("Name each exact frozen cast source once; no named cast source was guessed or substituted.");
        return {characterId:matches[0].characterId,view:"source" as const};
      });
      if(identities.length!==projected.options.identities.length||new Set(identities.map(row=>row.characterId)).size!==identities.length)refuse("Choose the exact selected source for every current cast member, without duplicates or omissions.");
      draft={...draft,identities};
    }
    const {preview}=await deps.previewDirection(project.id,shot.id,{expected:projected.expected,draft});
    const orderedInputLabels=inputLabels(preview,projected);
    const stillDirectionReview:DirectorStillDirectionReview={messageId:input.assistantMessageId,projectId:project.id,shotId:shot.id,shotNumber:shot.index,label:shot.label,preview,engine:shot.stillEngine??"host default",seed:shot.seed,width:shot.width,height:shot.height,orderedInputLabels,
      instructionOrigin:command.exactInstruction!==undefined?"artist-words":"current-instruction"};
    return {stillDirectionReview,shot,text:`Shot ${shot.index} — ${shot.label}: review the exact opening instruction and ${preview.direction.inputs.length} ordered image inputs below. ${command.exactInstruction!==undefined?"Only your exact quoted instruction is proposed; the original Shot words remain unchanged.":"The saved Shot instruction is shown verbatim; no additional staging prose was inferred."} Ask me to save this exact opening still instruction when ready. This preview supplies no GPU authorization and approves no generated image.`};
  }
  if(!review||review.projectId!==project.id||review.messageId!==command.binding.messageId||review.shotId!==command.binding.shotId||review.preview.previewSha256!==command.binding.previewSha256)refuse("The displayed still review changed or belongs to another project.");
  const request=deps.request(project.id,input.requestId),raw=request?.input as unknown as Record<string,unknown>|undefined;
  const frozen=parseDirectorStillDirectionBinding(raw?.stillDirection);
  const closed=parseDirectorStillDirectionCommand(raw?.command);
  if(raw?.text!==artist!.text||!(frozen&&stableJsonSha256(frozen)===stableJsonSha256(command.binding)||closed&&stableJsonSha256(closed)===stableJsonSha256(command)))refuse("The recorded request does not freeze this exact displayed still preview.");
  const shot=project.shots.find(row=>row.id===review.shotId);
  if(!shot)refuse("The reviewed Shot is no longer available.");
  if(shot.stillDirection?.revision===review.preview.direction.revision){
    const current=await deps.projectDirection(project.id,shot.id);
    if(current.status!=="ready")refuse("The saved direction changed or its selected inputs are stale; recovery will not silently save again.");
    for(const item of review.preview.direction.inputs){const bytes=await deps.readArtifact(item.ref);if(bytes.sha256!==item.sha256||bytes.byteLength!==item.byteLength)refuse("A reviewed image changed. No save or retry occurred.");}
    return {shot,replayed:true,stillDirectionProvenance:saveProvenance(review,input.userMessageId),
      text:`Shot ${review.shotNumber}'s exact opening instruction is already saved${review.proposal?" (the Director's proposed words, which you accepted)":""}. No second save or media Run occurred. Next, review its bounded still-generation authorization.`};
  }
  if(input.recovering)refuse("This pending request has no matching saved still direction. Recovery does not infer a fresh approval.");
  const {expected,draft,previewSha256}=review.preview;
  const saved=await deps.maintain(project.id,shot.id,"Save exact Director still instruction",()=>deps.acceptDirection(project.id,shot.id,{expected,draft,previewSha256}));
  return {shot:saved.shot,replayed:false,stillDirectionProvenance:saveProvenance(review,input.userMessageId),
    text:review.proposal?`Shot ${review.shotNumber}'s opening still instruction is saved: the Director's proposed words, which you accepted with this Save. The Director wrote them; they are not your words, and the earlier instruction was “${review.proposal.previousInstruction}”. Its ordered images are unchanged. No image was generated or visually approved. Next, authorize its bounded still render.`
      :`Shot ${review.shotNumber}'s exact opening still instruction and ordered images are saved through the shared authority. No image was generated or visually approved. Next, authorize its bounded still render.`};
}

/* ── r15: the Director's proposed words ─────────────────────────────────────────────────────────────────────────────── */
type Projected=Awaited<ReturnType<typeof projectStillDirection>>;
type Preview=Awaited<ReturnType<typeof previewStillDirection>>["preview"];
function inputLabels(preview:Preview,projected:Projected):string[]{
  return preview.direction.inputs.map(item=>{const origin=item.origin;return origin.kind==="character"?projected.options.identities.find(row=>row.characterId===origin.characterId)?.name??origin.characterId:origin.kind==="location"?(place=>origin.view?stillLocationSummary(place?.name??origin.locationId,origin.view,place):place?.name??origin.locationId)(projected.options.locations.find(row=>row.locationId===origin.locationId)):origin.kind;});
}
/** Who wrote the saved words, and that the filmmaker accepted them by this Save (never the filmmaker as a proposal's author). */
function saveProvenance(review:DirectorStillDirectionReview,userMessageId:string):DirectorStillDirectionProvenance{
  const origin=review.proposal?"director-proposal" as const:review.instructionOrigin??"unrecorded" as const;
  return {version:1,instructionOrigin:origin,instructionAuthor:origin==="director-proposal"?"director":origin==="artist-words"?"artist":origin==="current-instruction"?"unchanged":"unrecorded",
    acceptedBy:"artist",acceptedOnMessageId:userMessageId,reviewMessageId:review.messageId,previewSha256:review.preview.previewSha256,revision:review.preview.direction.revision,
    ...(review.proposal?{model:review.proposal.model,roomPassIds:[...review.proposal.roomPassIds]}:{})};
}
/** What the proposed words cannot carry or promise, from the preview's own facts. */
function proposalLimitations(preview:Preview,labels:readonly string[],kept:readonly {keep:string;words:string}[],unsaved=false):string[]{
  const out=["These are the Director's words, not yours: read them before you save. Saving records you as the one who accepted them, and the Director as their author."];
  const inputs=preview.direction.inputs;
  if(inputs[0]?.role==="composition")out.push(unsaved?`Input 1 (${labels[0]}) is bound as the composition, a default source not saved yet; new words can still move things in a render, and only a render shows whether the layout held.`
    :`Input 1 (${labels[0]}) stays bound as the composition exactly as it is; new words can still move things in a render, and only a render shows whether the layout held.`);
  if(inputs.some(item=>item.role==="identity"))out.push("The people's look comes from their pictures, which stay bound; the words do not describe them again.");
  for(const row of kept)if(!row.words)out.push(`“${row.keep}” is not in the words; only the pictures carry it.`);
  /* Stated, never a block (review r15, finding 9; MEASURED_REFERENCE §8cx, §8df). */
  out.push("Colour and time-of-day words can relight the place picture itself, not only the people: a named colour or a time of day has repainted a place's own colours and turned a night picture to day in this Studio's own test renders.");
  out.push("No still is rendered by this preview or by saving it. A render needs its own authorization, and whether the picture follows the new words is only known by rendering it and looking.");
  return out;
}
async function previewDirectorProposal(input:{assistantMessageId:string;project:NonNullable<Awaited<ReturnType<typeof getProjectReadOnly>>>;shot:Projected["shot"];projected:Projected;
  request:DirectorStillProposalRequest;deps:DirectorStillDirectionDependencies}){
  const {project,shot,projected,request,deps}=input,name=`Shot ${shot.index} (“${shot.label}”)`;
  if(request.basis.shotId!==shot.id)refuse(`${name} is not the Shot your request was read for. Ask again and I'll propose words for its current instruction.`);
  if(projected.status==="stale")refuse(`${name}'s saved still direction is stale (${projected.reason??"its sources changed"}). Review its current sources before asking for new words.`);
  /* THE CURRENT DIRECTION, read here from the records (never from a displayed message): its words and its sources. */
  const accepted=projected.accepted,current=accepted?.exactInstruction??shot.prompt;
  if((accepted?.revision??null)!==request.basis.revision||sha256Hex(current)!==request.basis.instructionSha256)refuse(`${name}'s opening still instruction changed since your request was read. Ask again and I'll propose words for its current instruction.`);
  if(!current.trim())refuse(`${name} has no opening still instruction yet, so there are no words to revise. Tell me the words you want in quotes and I'll preview them.`);
  if(!accepted&&projected.options.locations.length>1&&projected.draft.composition.source==="words")refuse(`Choose the intended location for ${name} first: ${projected.options.locations.map(row=>row.name).join(", ")}.`);
  /* THE STUDIO'S OWN LINES ("Use Image 1 for the place: …", measured as the fix for a subject pasted on the room, §8k) are not
     the model's to touch or to imitate: it is given only the other paragraphs, and those lines are put back as they were,
     before its words (the lines that stood before the first other paragraph) and after them (the rest, in order). */
  const paragraphs=instructionParagraphs(current),firstOwn=paragraphs.findIndex(row=>!row.system);
  if(firstOwn<0)refuse(`${name}'s opening still instruction holds only the Studio's own lines, so there are no words to revise. Tell me the words you want in quotes and I'll preview them.`);
  const own=artistAuthoredInstruction(current);
  const assemble=(words:string)=>[...paragraphs.slice(0,firstOwn).map(row=>row.text),words,...paragraphs.slice(firstOwn).filter(row=>row.system).map(row=>row.text)].join("\n\n");
  const outcome=await deps.propose({projectId:project.id,current:own,changes:request.changes,keep:request.keep,...(request.request?{request:request.request}:{})});
  if(outcome.status==="unavailable")return {shot,text:`I could not write proposed words for ${name}'s opening still: ${outcome.why}. No other model was used. Nothing was saved, and its instruction stays “${current}”. Ask again later, or tell me the exact words you want in quotes and I'll preview them.`};
  if(outcome.status==="refused")return {shot,text:[`The words I wrote for ${name}'s opening still do not do what you asked, so I am not offering them to save:`,
    outcome.failures.map(row=>`- ${row}`).join("\n"),`Current instruction (unchanged): “${current}”`,outcome.attempted?`What my last attempt said: “${outcome.attempted}”`:"",
    "Nothing was saved and nothing renders. Ask me again, or tell me the exact words you want in quotes and I'll preview them."].filter(Boolean).join("\n\n")};
  /* Only the words are proposed: the composition source, the ordered identity images and the treatment stay exactly as they are. */
  const proposed=assemble(outcome.draft.instruction);
  const {preview}=await deps.previewDirection(project.id,shot.id,{expected:projected.expected,draft:{...projected.draft,exactInstruction:proposed}});
  const sources=(row:{inputs:unknown;treatment:unknown;compositionText:unknown;subjectText:unknown})=>stableJsonSha256({inputs:row.inputs,treatment:row.treatment,compositionText:row.compositionText,subjectText:row.subjectText});
  if(accepted&&sources(accepted)!==sources(preview.direction))refuse(`${name}'s images would change with these words, so nothing is offered. Review its current sources.`);
  if(preview.direction.exactInstruction!==proposed)refuse("The previewed words differ from the Director's proposal, so nothing is offered.");
  const labels=inputLabels(preview,projected),assessment=outcome.assessment;
  const proposal:DirectorStillProposal={version:1,origin:"director-proposal",author:"director",model:outcome.model,roomPassIds:[...outcome.roomPassIds],basis:request.basis,
    previousInstruction:current,proposedInstruction:preview.direction.exactInstruction,guidance:{changes:[...request.changes],keep:[...request.keep]},
    changed:outcome.draft.changed.map(row=>({...row})),kept:outcome.draft.keptWords.map(row=>({...row})),
    check:{verdict:assessment.verdict==="satisfies"?"satisfies":"unverified",modelError:assessment.modelError,firstAttemptFailures:outcome.firstAttemptFailures?[...outcome.firstAttemptFailures]:null,
      findings:assessment.model?[...assessment.model.changes.map(row=>`${row.asked}: ${row.how}`),...assessment.model.keeps.map(row=>`kept, ${row.asked}: ${row.how}`)]:[]},
    limitations:proposalLimitations(preview,labels,outcome.draft.keptWords,!accepted)};
  const stillDirectionReview:DirectorStillDirectionReview={messageId:input.assistantMessageId,projectId:project.id,shotId:shot.id,shotNumber:shot.index,label:shot.label,preview,
    engine:shot.stillEngine??"host default",seed:shot.seed,width:shot.width,height:shot.height,orderedInputLabels:labels,instructionOrigin:"director-proposal",proposal};
  return {stillDirectionReview,shot,text:directorStillProposalText(stillDirectionReview,proposal,{still:!!shot.keyframe,clip:!!shot.clip})};
}
/**
 * r15 journey: THE FILMMAKER'S EXACT WORDS, PREVIEWED AGAINST THE SHOT'S CURRENT DIRECTION READ HERE FROM THE RECORDS (owner
 * directive 2026-11-30: never ask the artist to repeat an instruction because the current one had not been shown on screen,
 * where the application can safely retrieve and bind it itself). Bound like a proposal: the basis the request was read
 * against (its accepted revision and the sha of its words) must still be the Shot's, or nothing is previewed. The words are
 * the artist's, verbatim and labelled as theirs; the sources stay exactly as they are; nothing is saved or rendered.
 */
async function previewArtistWords(input:{assistantMessageId:string;projectId:string;shot:Projected["shot"];projected:Projected;words:string;basis:DirectorStillProposalBasis;deps:DirectorStillDirectionDependencies}){
  const {shot,projected,words,basis,deps}=input,name=`Shot ${shot.index} (“${shot.label}”)`;
  if(basis.shotId!==shot.id)refuse(`${name} is not the Shot your words were read for. Say them again and I'll preview them against its current instruction.`);
  if(projected.status==="stale")refuse(`${name}'s saved still direction is stale (${projected.reason??"its sources changed"}). Review its current sources before replacing its words.`);
  const accepted=projected.accepted,current=accepted?.exactInstruction??shot.prompt;
  if((accepted?.revision??null)!==basis.revision||sha256Hex(current)!==basis.instructionSha256)refuse(`${name}'s opening still instruction changed since your words were read, so they were not previewed against it. Say them again and I'll preview them against its current instruction.`);
  if(!accepted&&projected.options.locations.length>1&&projected.draft.composition.source==="words")refuse(`Choose the intended location for ${name} first: ${projected.options.locations.map(row=>row.name).join(", ")}.`);
  const {preview}=await deps.previewDirection(input.projectId,shot.id,{expected:projected.expected,draft:{...projected.draft,exactInstruction:words}});
  const sources=(row:{inputs:unknown;treatment:unknown;compositionText:unknown;subjectText:unknown})=>stableJsonSha256({inputs:row.inputs,treatment:row.treatment,compositionText:row.compositionText,subjectText:row.subjectText});
  if(accepted&&sources(accepted)!==sources(preview.direction))refuse(`${name}'s images would change with these words, so nothing is offered. Review its current sources.`);
  if(preview.direction.exactInstruction!==words)refuse("The previewed words differ from yours, so nothing is offered.");
  const labels=inputLabels(preview,projected);
  const stillDirectionReview:DirectorStillDirectionReview={messageId:input.assistantMessageId,projectId:input.projectId,shotId:shot.id,shotNumber:shot.index,label:shot.label,preview,
    engine:shot.stillEngine??"host default",seed:shot.seed,width:shot.width,height:shot.height,orderedInputLabels:labels,instructionOrigin:"artist-words",replaces:{basis,previousInstruction:current}};
  const images=labels.length?`its ${labels.length} ordered image${labels.length===1?"":"s"} (${labels.join(", ")})`:"its sources";
  const model=`the still model${shot.stillEngine?` (${shot.stillEngine})`:""}`;
  return {stillDirectionReview,shot,text:[`Here are your exact words as ${name}'s opening still instruction, previewed against its current instruction. They are your words, word for word; I did not change them. Nothing is saved until you save them, and no still is rendered.`,
    `Current instruction: “${current}”`,`Your words: “${words}”`,
    accepted?`What stays: ${images} and ${model}, exactly as they are.`:`${directorStillUnsavedSources(name,labels)} ${model[0].toUpperCase()}${model.slice(1)} stays as it is.`,
    "To use them, press Save on the card; whether the picture follows the new words is only known by rendering it and looking."].join("\n\n")};
}
/** r15 recheck: what a preview binds for a Shot with no accepted still direction: its default sources, not saved yet. */
function directorStillUnsavedSources(name:string,labels:readonly string[]):string{
  return labels.length?`${name} has no saved still direction yet, so the preview binds its default sources, not saved yet: ${labels.length} ordered image${labels.length===1?"":"s"} (${labels.join(", ")}). They become its sources when you save.`
    :`${name} has no saved still direction yet, and the preview binds no images; saving makes these words its first still direction.`;
}
/** The Studio's account of a proposal: whose words, before and after, what changes, what stays, what it cannot promise. */
export function directorStillProposalText(review:Pick<DirectorStillDirectionReview,"shotNumber"|"label"|"orderedInputLabels"|"engine">,proposal:DirectorStillProposal,
  media:{readonly still:boolean;readonly clip:boolean}={still:false,clip:false}):string{
  const images=review.orderedInputLabels?.length?`the ${review.orderedInputLabels.length} ordered image${review.orderedInputLabels.length===1?"":"s"} (${review.orderedInputLabels.join(", ")})`:"the Shot's sources";
  /* r15 recheck: with no accepted direction the preview binds the Shot's DEFAULT sources; they are named, not said to stay. */
  const unsaved=proposal.basis.revision===null,name=`Shot ${review.shotNumber} (“${review.label}”)`;
  return [`Here are the Director's proposed words for Shot ${review.shotNumber} (“${review.label}”)'s opening still. I wrote them from your request as I read it; they are a proposal, not your words. Nothing is saved until you save them, and no still is rendered.`,
    `Current instruction: “${proposal.previousInstruction}”`,`Proposed by the Director: “${proposal.proposedInstruction}”`,
    proposal.changed.length?`What changes: ${proposal.changed.map(row=>`${row.asked} (${row.edit})`).join("; ")}.`:`As I read your request, the change is: ${proposal.guidance.changes.join("; ")}.`,
    `What stays: ${[...proposal.kept.map(row=>row.words?`${row.keep}, by “${row.words}”, word for word`:`${row.keep}, carried by the pictures`),unsaved?`the still model${review.engine?` (${review.engine})`:""}, as it is`:`${images} and the still model${review.engine?` (${review.engine})`:""}, exactly as they are`].join("; ")}.`,
    unsaved?directorStillUnsavedSources(name,review.orderedInputLabels??[]):"",
    proposal.check.verdict==="satisfies"?`Checked against your request (the words, not a picture): ${proposal.check.findings.join("; ")}.`:`I could not check these words against your request (${proposal.check.modelError??"the check did not run"}); read them before you save.`,
    proposal.check.firstAttemptFailures?`My first draft was rejected (${proposal.check.firstAttemptFailures.join("; ")}); these words are the one rewrite.`:"",
    `Limitations: ${proposal.limitations.join(" ")}`,
    /* What the Director saw (owner, 2026-12-01: "distinguish what the Director actually observed in the media from what I
       reported and what it inferred"): this path reads the artist's words and the saved instruction, never the picture. */
    media.still?"I have not looked at the current still: the change above is what you reported, and these words are written to ask the still model for it.":"",
    "To use them, press Save on the card; or tell me your own exact words in quotes instead.",
    /* The generation step, never dropped (owner, 2026-12-01: "do not silently discard the regeneration part of my request"):
       saving draws nothing, so the reply names how a new still is drawn and what it does to the Shot's existing media. */
    media.still?[`Saving draws nothing. To see the new words drawn, press “Draw a new variation” beside ${name}'s current still, or ask me to render it; a render from this conversation needs your authorization first.`,
      "The current still stays in its Still takes and can be put back.",
      media.clip?"Its clip was animated from the current still: a new still moves that clip to the Shot's past takes, the cut keeps playing it until you update the cut in Edit, and Re-animate makes a clip from the new still.":""].filter(Boolean).join(" "):""].filter(Boolean).join("\n\n");
}
