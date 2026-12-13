import "server-only";
import { directorTraceNote } from "./turn-trace-hook";
import { brainChat, brainModelId, brainPromptTokens } from "@/lib/brain/client";
import { readRoomPass, startRoomPass } from "@/lib/brain/room-pass";
import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { getProjectReadOnly, readStoredLtxI2vPromptCandidate } from "@/lib/projects/store";
import { identifyLocalArtifact } from "@/lib/projects/local-artifact-identity";
import { bindDirectorMotionDraftRequest, readDirectorMotionDraftRequest, reserveDirectorMotionDraftInference, readDirectorMessages, type DirectorMotionDraftBinding } from "@/lib/projects/director";
import { issueLtxI2vPromptCandidate } from "@/lib/projects/prompt-candidate-server";
import { compileLtxI2vGuideV1 } from "@/lib/projects/prompt-authorship";
import { HELD_FRAMING_PHRASE } from "@/lib/projects/presets";
import { resolvedLtxMotionPrompt } from "@/lib/projects/ltx-reference-snapshot";
import { createPlanningJob, getPlanningJob } from "@/lib/projects/planning/job-store";
import { getPlanningArtifact, PlanningError } from "@/lib/projects/planning/artifact-store";
import { refusalText } from "@/lib/server/refusal-text";
import { registerPlanningPass, type PlanningPassDefinition, type PlanningPassContext } from "@/lib/projects/planning/registry";
import { normalizePlanningNote, planningInputsSha, planningInputsWithGuidance } from "@/lib/projects/planning/staleness";
import { buildDirectorContextPack, directorPackEndpointCap, type DirectorPackEndpoint } from "./context-pack";
import { directorWithoutOperationalLeads } from "./first-conversation";
import { directorMotionDraftChecks, directorMotionDraftFailures, directorMotionDraftTradeoffs, directorMotionRewriteMessages, directorMotionVerificationComplete, directorMotionDraftSchemaFor, directorMotionDraftVerdict, directorMotionVerifyMessages, parseDirectorMotionVerification,
  DIRECTOR_MOTION_VERIFY_SCHEMA, type DirectorMotionAsked, type DirectorMotionDraftAssessment } from "./motion-draft-check";
import { DIRECTOR_MOTION_DRAFT_REPLY_SCHEMA, directorMotionDraftRequested, directorMotionCandidateRevisionRequested, directorMotionProposalRequested, parseDirectorMotionReply } from "./motion-proposal";
import { readDirectorFacts } from "./project-facts";
import { validateDirectorFactClaims } from "./fact-claims";
import { DIRECTOR_PLAIN_WITHHELD, directorPlainAnswer, type DirectorInstruction } from "./plain-names";
import type { ChatMsg } from "@/lib/brain/prompts";
import { emitTrace, recentTraceReceipts } from "@/lib/trace/runtime";
import type { DirectorConversationAnswer } from "./conversation-server";
import type { DirectorConversationExecution, DirectorConversationSnapshot } from "./conversation-types";
import type { Project, Shot } from "@/lib/projects/types";
import type { PlanningExecutionProgress } from "@/lib/api-client";

export const DIRECTOR_MOTION_DRAFT_STAGE="director-motion-draft";
const KIND="director.motion-draft", VERSION="director-motion-draft@1";
const MODEL=/Qwen3[.]6-35B-A3B/i;
const SOURCE_REF="source.director-motion:", REQUEST_REF="source.director-motion-request:";
const fail=(message:string):never=>{throw new PlanningError(message,409);};
/*
 * THE SPECIALIST'S PACK IS READ BY THE 35B PLANNER, so its budget is the planner endpoint's own entry
 * (`DIRECTOR_PACK_ENDPOINT_CAPS`, gap analysis P7), never a literal here and never the 4B's. The planner's served context
 * is not read for it: the client refuses a prompt and answer that do not fit that context, with the numbers.
 */
export const DIRECTOR_MOTION_SPECIALIST_ENDPOINT:DirectorPackEndpoint=Object.freeze({role:"planner",hardwareProfileId:"dgx-spark"});
const object=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==="object"&&!Array.isArray(value);

const defaults={
  profile:()=>currentRuntimePolicy().id,
  readProject:getProjectReadOnly,
  identify:identifyLocalArtifact,
  brain:brainChat,
  model:()=>brainModelId("planner"),
  tokens:(messages:Parameters<typeof brainPromptTokens>[0])=>brainPromptTokens(messages,"planner"),
  pass:startRoomPass,
  rooms:readRoomPass,
  production:async(project:Project):Promise<DirectorConversationSnapshot|undefined> => (await import("./project-conversation-server")).readDirectorConversation(project),
  wake:()=>{void import("@/lib/projects/planning/runner").then(owner=>owner.ensurePlanningRunner());},
  wait:()=>new Promise<void>(resolve=>setTimeout(resolve,500)),
  issue:issueLtxI2vPromptCandidate,
};
export type DirectorMotionPlanningDependencies=typeof defaults;

function sourceSha(project:Project,shotId:string,opening:{sha256:string;byteLength:number}):string {
  const shot=project.shots.find(row=>row.id===shotId),following=shot?project.shots.find(row=>row.index===shot.index+1)??null:null;
  return stableJsonSha256({project:{id:project.id,name:project.name,kind:project.kind,brief:project.brief??null,treatment:project.treatment??null,castDescriptors:project.castDescriptors??null},
    shot,following,opening:{sha256:opening.sha256,byteLength:opening.byteLength}});
}
/**
 * Review (r10): a semantic admission is checked against its own recorded model call, not merely the Shot: the interpreter's Room
 * Pass for this project must hold a reading of revise-motion for exactly this Shot's number. No Room Pass, no admission.
 */
function semanticReadingHolds(projectId:string,roomPassId:string|null,shot:Pick<Shot,"index">):boolean {
  if(!roomPassId)return false;
  const reading=readRoomPass(projectId,roomPassId).map(row=>row.result?.reading as {operation?:unknown;shot?:unknown}|undefined).find(Boolean);
  return reading?.operation==="revise-motion"&&reading.shot===shot.index;
}
/** Exact selected production inputs, excluding this operation's own job/result. */
export async function directorMotionDraftSource(project:Project,shotId:string,deps:Pick<DirectorMotionPlanningDependencies,"identify">=defaults) {
  const shot=project.shots.find(row=>row.id===shotId);
  if(!shot?.keyframe||!shot.stillDirection) return fail("Review the selected Shot's current opening image and accepted still direction before requesting motion.");
  const opening=await deps.identify(shot.keyframe);
  return {shot,sourceSha:sourceSha(project,shotId,opening),opening};
}

/** Resolve feedback from immutable chat provenance and the existing candidate owner. */
async function revisionSource(project:Project,source:Awaited<ReturnType<typeof directorMotionDraftSource>>,userMessageId:string,expected?:DirectorMotionDraftBinding["revisionOf"]) {
  const messages=await readDirectorMessages(project.id,1000),at=messages.findIndex(row=>row.id===userMessageId);
  if(at<0)return fail("The motion feedback has no recorded artist message. No specialist was called.");
  const latest=messages.slice(0,at).filter(row=>row.role==="assistant"&&row.shotId===source.shot.id&&row.conversation?.motionCandidate).at(-1);
  const shown=latest?.conversation?.motionCandidate;
  if(!latest||!shown)return fail("There is no current motion candidate for this Shot to revise. Select its candidate before requesting changes.");
  const stored=await readStoredLtxI2vPromptCandidate(shown.id),candidate=stored.candidate;
  if(stored.outcome!=="found"||!candidate||candidate.candidateSha256!==shown.candidateSha256||candidate.projectId!==project.id||candidate.shotId!==source.shot.id
    ||candidate.shotRevision!==source.shot.updatedAt||candidate.sourcePrompt!==resolvedLtxMotionPrompt(source.shot)
    ||candidate.keyframe.sha256!==source.opening.sha256||candidate.keyframe.byteLength!==source.opening.byteLength
    ||stableJsonSha256(candidate.keyframe.ref)!==stableJsonSha256(source.shot.keyframe)
    ||source.shot.promptAuthorship?.candidateId===candidate.id)return fail("The displayed motion candidate no longer matches this Shot and its current opening. No revision was rebound.");
  const binding={messageId:latest.id,candidateId:candidate.id,candidateSha256:candidate.candidateSha256};
  if(expected&&stableJsonSha256(binding)!==stableJsonSha256(expected))return fail("The recorded feedback names another motion candidate. No revision was rebound.");
  return {binding,candidate};
}

async function boundSource(projectId:string,requestId:string,deps:DirectorMotionPlanningDependencies) {
  if(deps.profile()!=="dgx-spark")return fail("Specialist motion drafting is available on DGX Spark only. No other model was called.");
  const record=readDirectorMotionDraftRequest(projectId,requestId),binding=record?.motionDraft;
  if(!record?.input||!binding)return fail("The recorded motion request and frozen source binding are unavailable.");
  const project=await deps.readProject(projectId);
  if(!project)return fail("The motion draft project is unavailable.");
  const source=await directorMotionDraftSource(project,binding.shotId,deps);
  const revision=binding.revisionOf?await revisionSource(project,source,binding.userMessageId,binding.revisionOf):null;
  const boundSha=revision?stableJsonSha256({sourceSha:source.sourceSha,revisionOf:revision.binding}):source.sourceSha;
  if(boundSha!==binding.sourceSha)return fail("The Shot, selected image bytes, accepted still, current motion or following Shot changed. No draft was rebound to the newer inputs.");
  const text=record.input.text.trim();
  const feedback=!!revision&&directorMotionCandidateRevisionRequested(text);
  /* The admission basis recorded on the request decides (r10): a validated semantic reading of this Shot, or the typed phrase. */
  const admitted=binding.admittedBy?.kind==="semantic"?semanticReadingHolds(projectId,binding.admittedBy.roomPassId,source.shot):directorMotionProposalRequested(project,source.shot,text,feedback)&&(directorMotionDraftRequested(text)||feedback);
  if(!admitted)return fail("This recorded request does not authorize a motion draft for the selected Shot.");
  return {project,record,binding,text,...source,sourceSha:boundSha,revision};
}

/*
 * CHECKER COVERAGE (S1, docs/DIRECTOR_FOUNDATION.md): the specialist's reply becomes the turn's message, so the one claim
 * checker reads it against the FULL recorded-claims set the general answer is read against (`directorRecordedClaims`), not a
 * reduced copy of it: lengths, the completion owner, the Shots someone looked at, zero counts in words and what this
 * piece's Studio does all apply. A hit REPLACES the explanation, as the plain-names withhold does (S1 review M1): the
 * draft's fields are not the explanation and stay a proposal under their own gate, so a checker hit never fails the job.
 * The kinds are returned for the record; the claim's words are not.
 */
async function claimKinds(reply:string,project:Project,deps:DirectorMotionPlanningDependencies):Promise<string[]> {
  const { directorRecordedClaims }=await import("./conversation-server");
  const issues=validateDirectorFactClaims(reply,directorRecordedClaims(project,readDirectorFacts(project,await deps.production(project))),{creativeRequest:true});
  return [...new Set(issues.map(issue=>issue.kind))];
}
/** The specialist's explanation as the artist reads it: the reply, or a fixed sentence saying why it is not shown. */
const MOTION_CLAIM_WHAT="stated something about the project that its records do not show";
const motionReplyHeld=(whats:readonly string[])=>`Review this proposed motion before saving. Its explanation is not shown because it ${whats.join(" and ")}.`;

/** One existing planning operation: no stage-kit repairs/retakes, projection or acceptance. */
export function createDirectorMotionPlanningPass(overrides:Partial<DirectorMotionPlanningDependencies>={}):PlanningPassDefinition {
  const deps={...defaults,...overrides};
  return {
    internal:true,kind:KIND,passVersion:VERSION,
    inputs:async(project,key)=>{const bound=await boundSource(project.id,key,deps);return {[SOURCE_REF]:bound.sourceSha,[REQUEST_REF]:bound.record.inputSha};},
    guard:async()=>"Review and save this motion instruction through the existing Guided candidate owner; planning acceptance cannot save motion.",
    validate:content=>object(content)&&content.version===1&&typeof content.reply==="string"&&typeof content.sourceSha==="string"&&compileLtxI2vGuideV1(content.fields).ok?null:"The specialist did not return one complete Guided motion draft.",
    run:async(context:PlanningPassContext)=>{
      let bound=await boundSource(context.projectId,context.key,deps);
      if(context.inputs[SOURCE_REF]!==bound.sourceSha||context.inputs[REQUEST_REF]!==bound.record.inputSha||context.note!==bound.text)return fail("The admitted motion request differs from its recorded source or exact artist words.");
      const held=()=>{const job=getPlanningJob(context.jobId);if(context.signal.aborted||job?.status!=="running"||job.attempts!==context.jobAttempt)return fail("The motion planning job no longer owns this attempt. No candidate was issued.");};
      held();
      /* What the specialist was given; a recovered completion keeps its Room Pass's messages, and its instruction lines are not re-derived. */
      let raw:string,roomPassId:string,model:string|null,recovered=false,read:readonly ChatMsg[]=[],instructions:readonly DirectorInstruction[]=[];
      const previous=bound.binding.inference;
      if(previous){
        if(previous.jobId!==context.jobId)return fail("This user request already reserved its one specialist completion.");
        const rows=deps.rooms(context.projectId,previous.roomPassId),answer=rows.find(row=>row.answer!==null);
        if(rows.length!==1||!answer?.answer||answer.error||answer.truncated||answer.finishReason!=="stop"||answer.role!=="planner"||!MODEL.test(answer.model??""))return fail("The previous specialist call was interrupted or unresolved. It was not repeated; no motion candidate is available.");
        raw=answer.answer;roomPassId=previous.roomPassId;model=answer.model;recovered=true;read=rows[0].messages;
      }else{
        await context.ensurePlanner();
        held();bound=await boundSource(context.projectId,context.key,deps);
        model=await deps.model();
        if(!MODEL.test(model??""))return fail("The approved Qwen3.6-35B-A3B Planner is unavailable. No fallback model was called.");
        const production=await deps.production(bound.project),turns=(await readDirectorMessages(context.projectId)).filter(row=>row.id!==bound.binding.userMessageId);
        const pack=await buildDirectorContextPack({project:bound.project,focusShot:bound.shot,program:null,
          /* The Studio's withheld or failed stand-ins and operational leads are not dialogue (r9, the shared owner). */
          turns:directorWithoutOperationalLeads(turns).map(row=>({role:row.role,text:row.text})),message:bound.text,hardwareProfileId:"dgx-spark",production,
          productionSummary:production?.summary,libraryCharacters:[],motionProposal:true,
          ...(bound.revision?{motionRevision:{...bound.revision.binding,fields:bound.revision.candidate.sourceFields,motionPrompt:bound.revision.candidate.motionPrompt}}:{})},{countTokens:deps.tokens,budgetTokens:directorPackEndpointCap(DIRECTOR_MOTION_SPECIALIST_ENDPOINT)??fail("The planner has no Director reading budget on this machine. No specialist call was made.")});
        if(pack.sections.find(row=>row.id==="focus")?.status!=="whole")return fail("The exact focused and following Shot inputs did not fit. No specialist call was made.");
        /* r11 HANDOFF: what the Director read the artist as asking, as the Studio's note (never as the artist's words), so the
           draft addresses the change instead of repeating the saved wording. Recorded in the Room Pass with the rest. */
        const asked=bound.binding.admittedBy?.kind==="semantic"?bound.binding.admittedBy:null;
        /* Measured live (r11): placed first or last, the specialist still copied a saved "walks slowly… steady pace" into its
           fields for "she was moving too fast" (3 of 3 on Shot 11; Shot 6's "breathing slower" was addressed). The draft
           text flags such a copy before Save; the position is unchanged. */
        read=asked&&(asked.changes?.length||asked.keep?.length||asked.camera&&asked.camera!=="unspecified"||asked.pace&&asked.pace!=="unspecified")
          ?[pack.messages[0],{role:"system" as const,content:directorMotionHandoffNote(bound.shot.motionPrompt??null,asked.changes??[],asked.keep??[],{camera:asked.camera,pace:asked.pace,savedCamera:await savedCameraOf(bound.shot)})},...pack.messages.slice(1)]:pack.messages;
        instructions=pack.instructions;
        held();await boundSource(context.projectId,context.key,deps);
        const pass=deps.pass({pass:"director",projectId:context.projectId},{brain:deps.brain});
        const reservation=reserveDirectorMotionDraftInference(context.projectId,context.key,context.jobId,pass.id);
        if(!reservation.claimed)return fail("This request already reserved its one completion. Reconnect to its recorded result; it was not called again.");
        roomPassId=pass.id;
        let lastProgress=0;
        const progress=(patch:Partial<PlanningExecutionProgress>,force=false)=>{
          if(!force&&Date.now()-lastProgress<1500)return;lastProgress=Date.now();
          emitTrace({source:"planning",kind:"planning.execution",projectId:context.projectId,jobId:context.jobId,message:`${DIRECTOR_MOTION_DRAFT_STAGE}: ${patch.phase??"reading"}`,
            path:["writers-room",DIRECTOR_MOTION_DRAFT_STAGE],meta:{version:1,stage:DIRECTOR_MOTION_DRAFT_STAGE,key:context.key,jobAttempt:context.jobAttempt,
              roomPassId,page:0,pageCount:1,attempt:1,callIndex:0,calls:1,retakes:0,repair:false,answerPieces:0,thinkingPieces:0,answerChars:0,answerPreview:"",answerPreviewTruncated:false,
              model,phase:"reading",updatedAt:new Date().toISOString(),provisional:true,...patch}});
        };
        progress({phase:"reading"},true);
        try{
          /* r12: the schema admits only the camera the request allows (`directorMotionDraftSchemaFor`). */
          const draftSchema=asked?directorMotionDraftSchemaFor(asked,await savedCameraOf(bound.shot)):DIRECTOR_MOTION_DRAFT_REPLY_SCHEMA;
          raw=await pass.chat([...read],{role:"planner",jsonSchema:draftSchema,maxTokens:1400,temperature:0.4,thinking:false,signal:context.signal,
            onProgress:row=>progress({phase:row.pieces?"writing":"reading",answerPieces:row.pieces,answerChars:row.answerText?.length??0,model:row.model??model})});
          const actual=pass.calls[0]?.brain;
          if(pass.calls.length!==1||!actual||actual.truncated||actual.finishReason!=="stop"||actual.role!=="planner"||!MODEL.test(actual.model??""))fail("The one specialist answer has incomplete or mismatched model evidence; it was not repeated.");
          model=actual.model;
          held();await boundSource(context.projectId,context.key,deps);
          const parsed=parseDirectorMotionReply(raw,bound.project,bound.shot,true);
          if(!parsed.fields)fail(parsed.error??"The specialist proposal failed existing motion validation.");
          pass.finish({status:"ok",summary:"One unaccepted motion draft; no Shot was saved and no render was authorized.",result:{jobId:context.jobId,sourceSha:bound.sourceSha,promptTokens:pack.promptTokens,calls:1}});
        }catch(error){pass.finish({status:"failed",summary:error instanceof Error?error.message:String(error),result:{jobId:context.jobId,calls:1}});throw error;}
      }
      held();bound=await boundSource(context.projectId,context.key,deps);
      const parsed=parseDirectorMotionReply(raw,bound.project,bound.shot,true);
      if(!parsed.fields)return fail(parsed.error??"The specialist motion draft is invalid; it was not rerolled.");
      const claimed=await claimKinds(parsed.reply,bound.project,deps);
      /* PLAIN NAMES (follow-up, 2026-11-24): the reply the artist reads, against the pack the specialist read. A name is put
         in its words and recorded; a copied instruction or record id fails the draft, saying why. The fields are not touched. */
      /* Scoped to the free text (review of d1104688): valid fields are never failed for the reply's words. A reply the guard
         would withhold is replaced by a plain sentence that says so, and that is recorded. */
      const plain=directorPlainAnswer(parsed.reply,{messages:read,instructions,artistText:bound.text});
      const withheldKinds=[...new Set(plain.withheld.map(row=>row.class))];
      const reply=withheldKinds.length||claimed.length ? motionReplyHeld([...withheldKinds.map(kind=>DIRECTOR_PLAIN_WITHHELD[kind].what),...claimed.length?[MOTION_CLAIM_WHAT]:[]]) : plain.text;
      /* r12: THE DRAFT IS CHECKED AGAINST THE REQUEST before anyone is offered it to save. */
      const askedNow=bound.binding.admittedBy?.kind==="semantic"?bound.binding.admittedBy:null;
      /* A recovered completion skipped the start above; the check needs the planner too (review r12, M7). */
      if(askedNow&&recovered){await context.ensurePlanner();held();}
      const assessment=askedNow?await assessDirectorMotionDraft({projectId:context.projectId,shot:bound.shot,fields:parsed.fields,asked:askedNow,signal:context.signal},deps):null;
      let finalFields=parsed.fields,finalReply=reply,finalAssessment=assessment,retry:{roomPassId:string;firstFailures:string[]}|null=null;
      /* r12: ONE BOUNDED SECOND ATTEMPT on a fresh draft that failed its check, told exactly what was wrong; never more, and
         never on a recovered completion. A second failure is reported to the artist as it is. */
      if(askedNow&&assessment?.verdict==="fails"&&!recovered){
        const failures=directorMotionDraftFailures(assessment),again=deps.pass({pass:"director",projectId:context.projectId},{brain:deps.brain});
        held();
        const first=compileLtxI2vGuideV1(parsed.fields),savedCamera=await savedCameraOf(bound.shot);
        let secondFields:typeof parsed.fields|null=null,secondReply="";
        try{
          const retryRaw=await again.chat(directorMotionRewriteMessages({saved:resolvedLtxMotionPrompt(bound.shot)??null,firstDraft:first.ok?first.motionPrompt:"",failures,asked:askedNow,savedCamera}),
            {role:"planner",jsonSchema:directorMotionDraftSchemaFor(askedNow,await savedCameraOf(bound.shot)),maxTokens:1400,temperature:0.4,thinking:false,signal:context.signal});
          const actual=again.calls[0]?.brain;
          const second=actual&&!actual.truncated&&actual.finishReason==="stop"&&actual.role==="planner"&&MODEL.test(actual.model??"")?parseDirectorMotionReply(retryRaw,bound.project,bound.shot,true):null;
          if(second?.fields){
            again.finish({status:"ok",summary:"A second motion draft after the first failed its check.",result:{jobId:context.jobId,calls:1}});
            secondFields=second.fields;secondReply=second.reply;
          }else again.finish({status:"failed",summary:"The second motion draft was not a valid draft.",result:{jobId:context.jobId,calls:1}});
        }catch(error){again.finish({status:"failed",summary:error instanceof Error?error.message:String(error),result:{jobId:context.jobId,calls:1}});if(context.signal.aborted)throw error;}
        /* Outside the model call's catch: a lost job or a changed source after the second draft is reported, never hidden
           (review r12, L11). */
        if(secondFields){
          held();bound=await boundSource(context.projectId,context.key,deps);
          retry={roomPassId:again.id,firstFailures:failures};finalFields=secondFields;
          finalAssessment=await assessDirectorMotionDraft({projectId:context.projectId,shot:bound.shot,fields:secondFields,asked:askedNow,signal:context.signal},deps);
          const claimedAgain=await claimKinds(secondReply,bound.project,deps),plainAgain=directorPlainAnswer(secondReply,{messages:read,instructions,artistText:bound.text});
          const heldAgain=[...new Set(plainAgain.withheld.map(row=>row.class))];
          finalReply=heldAgain.length||claimedAgain.length?motionReplyHeld([...heldAgain.map(kind=>DIRECTOR_PLAIN_WITHHELD[kind].what),...claimedAgain.length?[MOTION_CLAIM_WHAT]:[]]):plainAgain.text;
        }
      }
      return {content:{version:1,requestId:context.key,shotId:bound.shot.id,sourceSha:bound.sourceSha,reply:finalReply,fields:finalFields,...(finalAssessment?{assessment:finalAssessment}:{}),...(retry?{retry}:{})},
        /* Draft calls and check calls, each counted (review r12, L10). */
        model,roomPassId,metrics:{calls:retry?2:1,checkCalls:(assessment?.roomPassId?1:0)+(retry&&finalAssessment?.roomPassId?1:0),newModelCalls:(recovered?0:retry?2:1)+(assessment?.roomPassId?1:0)+(retry&&finalAssessment?.roomPassId?1:0),recoveredCompletion:recovered,sourceSha:bound.sourceSha,
          ...(plain.renamed.length && !withheldKinds.length && !claimed.length?{plainNames:plain.renamed.map(({name,label,count})=>({name,label,count}))}:{}),
          ...(withheldKinds.length?{plainWithheld:withheldKinds.map(kind=>DIRECTOR_PLAIN_WITHHELD[kind].kind)}:{}),
          ...(claimed.length?{claimWithheld:claimed}:{})}};
    },
  };
}

export function registerDirectorMotionPlanningPass():()=>void{return registerPlanningPass(DIRECTOR_MOTION_DRAFT_STAGE,createDirectorMotionPlanningPass());}

export interface DirectorMotionDraftInput {
  readonly projectId:string;readonly shotId:string;readonly requestId:string;readonly userMessageId:string;readonly text:string;
  readonly revisionOfMessageId?:string;
  /**
   * r10 EXPERIMENT: the request was admitted on the local 35B's reading of the artist's words, validated by the application
   * against the Film's records (`directorSemanticDecision`: this exact Shot, revise-motion), instead of a typed draft phrase.
   * Every source check below still runs (opening still, accepted still direction, frozen source sha, one model completion);
   * only the lexical admission of the words is replaced. The artist's own words stay the specialist's note.
   */
  readonly semantic?:{readonly roomPassId:string|null;readonly model:string|null;readonly changes?:readonly string[];readonly keep?:readonly string[];
    readonly camera?:"still"|"frame-subject"|"move"|"unspecified";readonly pace?:"slower"|"faster"|"unspecified"};
  readonly onExecution?:(value:Partial<DirectorConversationExecution>)=>void;
}
/** Long POST observation only; the existing planning runner owns every claim and model call. */
export async function executeDirectorMotionDraft(input:DirectorMotionDraftInput,overrides:Partial<DirectorMotionPlanningDependencies>={}):Promise<DirectorConversationAnswer&{planningJobId:string}> {
  const deps={...defaults,...overrides};
  if(deps.profile()!=="dgx-spark")return fail("Specialist motion drafting is available on DGX Spark only. No other model was called.");
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(input.requestId))return fail("A motion draft requires a stable Director request ID.");
  const request=readDirectorMotionDraftRequest(input.projectId,input.requestId);
  if(request?.input?.text.trim()!==input.text.trim())return fail("The motion request differs from the recorded artist words.");
  if(!request.motionDraft){
    const project=await deps.readProject(input.projectId);if(!project)return fail("Project unavailable.");
    const source=await directorMotionDraftSource(project,input.shotId,deps);
    /* r10 (found on the frozen set, cell c06): "change it so the camera drifts after her" read lexically as feedback on a candidate
       that does not exist, and the owner refused a request the model had read correctly. A semantic admission is a fresh draft. */
    const feedback=!input.semantic&&directorMotionCandidateRevisionRequested(input.text),revision=feedback?await revisionSource(project,source,input.userMessageId):null;
    if(input.revisionOfMessageId&&revision?.binding.messageId!==input.revisionOfMessageId)return fail("The selected motion candidate changed before revision admission.");
    const admitted=input.semantic?semanticReadingHolds(input.projectId,input.semantic.roomPassId,source.shot):directorMotionProposalRequested(project,source.shot,input.text,!!revision)&&(directorMotionDraftRequested(input.text)||!!revision);
    if(!admitted)return fail("Only a requested motion draft or feedback on its current candidate delegates to the specialist.");
    bindDirectorMotionDraftRequest(input.projectId,input.requestId,{shotId:input.shotId,
      sourceSha:revision?stableJsonSha256({sourceSha:source.sourceSha,revisionOf:revision.binding}):source.sourceSha,userMessageId:input.userMessageId,
      ...(revision?{revisionOf:revision.binding}:{}),...(input.semantic?{admittedBy:{kind:"semantic" as const,roomPassId:input.semantic.roomPassId,model:input.semantic.model,changes:[...input.semantic.changes??[]],keep:[...input.semantic.keep??[]],
      camera:input.semantic.camera??"unspecified",pace:input.semantic.pace??"unspecified"}}:{})});
  }
  const bound=await boundSource(input.projectId,input.requestId,deps),pass=createDirectorMotionPlanningPass(deps);
  const note=normalizePlanningNote(bound.text),declared=await pass.inputs(bound.project,input.requestId);
  let job=createPlanningJob({projectId:input.projectId,stage:DIRECTOR_MOTION_DRAFT_STAGE,key:input.requestId,
    inputsSha:planningInputsSha(planningInputsWithGuidance(declared as Record<string,string>,DIRECTOR_MOTION_DRAFT_STAGE,input.requestId,note)),passVersion:VERSION,note,reuseExisting:true});
  deps.wake();
  while(job.status==="queued"||job.status==="running"){
    const meta=recentTraceReceipts(2,{projectId:input.projectId,jobId:job.id}).find(row=>row.source==="planning"&&row.kind==="planning.execution")?.meta;
    input.onExecution?.({phase:job.status==="queued"?"waiting-capacity":meta?.phase==="writing"?"generating":"model-processing",planningJobId:job.id,
      ...(typeof meta?.roomPassId==="string"?{roomPassId:meta.roomPassId}:{}),...(typeof meta?.model==="string"?{model:meta.model}:{}),
      answerPieces:typeof meta?.answerPieces==="number"?meta.answerPieces:0,answerChars:typeof meta?.answerChars==="number"?meta.answerChars:0,answerPreview:"",retryable:false});
    await deps.wait();job=getPlanningJob(job.id)??fail("The recorded motion planning job is unavailable.");
  }
  const finalRequest=readDirectorMotionDraftRequest(input.projectId,input.requestId),roomPassId=finalRequest?.motionDraft?.inference?.roomPassId??null;
  const failed=(message:string):DirectorConversationAnswer&{planningJobId:string}=>({text:`${message} No motion instruction was saved, no fallback or reroll ran, and no render was authorized.`,source:"failed",roomPassId,planningJobId:job.id,evidence:[`planning job ${job.id}`,...(roomPassId?[`room pass ${roomPassId}`]:[])],motionProposalError:message});
  if(job.status!=="done"||!job.artifactId)return failed(job.error??`The motion draft is ${job.status}.`);
  const artifact=getPlanningArtifact(job.artifactId),content=artifact?.content;
  if(!artifact||artifact.projectId!==input.projectId||artifact.kind!==KIND||artifact.key!==input.requestId||artifact.planningJobId!==job.id||!object(content))return failed("The completed motion result does not match this exact request.");
  try{
    const current=await boundSource(input.projectId,input.requestId,deps);
    if(content.sourceSha!==current.sourceSha||content.shotId!==current.shot.id||content.requestId!==input.requestId)return failed("The completed result source is stale.");
    const parsed=parseDirectorMotionReply(JSON.stringify({reply:content.reply,motionProposal:{fields:content.fields}}),current.project,current.shot,true);
    if(!parsed.fields)return failed(parsed.error??"The recorded motion proposal is invalid.");
    /* r12: A DRAFT THAT FAILS THE REQUEST IS NOT OFFERED TO SAVE. The artist reads what it got wrong and its exact words;
       no candidate is issued, so there is no Save. */
    const assessment=object(content.assessment)?content.assessment as unknown as DirectorMotionDraftAssessment:null;
    if(assessment?.verdict==="fails"){
      const attempted=compileLtxI2vGuideV1(parsed.fields),failures=directorMotionDraftFailures(assessment);
      directorTraceNote(()=>({node:"proposal",kind:"proposal.motion-draft",status:"rejected",owner:"lib/director/motion-draft-check.ts",
        label:`The specialist's draft for Shot ${current.shot.index} does not do what was asked; it was not offered to save.`,
        data:{shotIndex:current.shot.index,failures:failures.slice(0,6),checks:[...assessment.checks],verifyRoomPassId:assessment.roomPassId,model:artifact.model??null,
          modelChecked:!!assessment.model,secondAttempt:object(content.retry)}}));
      return {text:directorMotionDraftRefusedText(current.shot.index,resolvedLtxMotionPrompt(current.shot)??null,attempted.ok?attempted.motionPrompt:null,failures),
        source:"withheld",roomPassId,planningJobId:job.id,motionProposalError:failures[0]??"The draft does not do what was asked.",
        evidence:[`planning job ${job.id}`,`room pass ${roomPassId}`,...(assessment.roomPassId?[`check room pass ${assessment.roomPassId}`]:[]),"The draft failed its check against the request; no candidate was issued."]};
    }
    /* Read again against the records as they are now; a hit replaces the explanation, never the issued draft (S1 review M1). */
    const claimed=await claimKinds(parsed.reply,current.project,deps);
    const issued=await deps.issue(input.projectId,current.shot.id,{fields:parsed.fields},{id:job.id,issuedAt:job.createdAt,
      expected:{shotRevision:current.shot.updatedAt,sourcePrompt:resolvedLtxMotionPrompt(current.shot),keyframe:current.shot.keyframe!,keyframeSha256:current.opening.sha256},
      currentSource:project=>{const held=getPlanningJob(job.id),productionSha=sourceSha(project,current.shot.id,current.opening),boundSha=current.revision?stableJsonSha256({sourceSha:productionSha,revisionOf:current.revision.binding}):productionSha;
        return held?.status==="done"&&held.artifactId===artifact.id&&boundSha===current.sourceSha;}});
    if(issued.outcome!=="issued")return failed(issued.reason);
    /* r11: the artist reads the Studio's account of the draft, never the specialist's prose ("I will generate a new motion clip"
       promised a render a draft is not). The model's reply stays in the draft's record and the Room Pass. */
    const asked=current.binding.admittedBy?.kind==="semantic"?current.binding.admittedBy:null;
    const text=directorMotionDraftText(current.shot.index,issued.candidate,asked?.changes??[],asked?.keep??[],assessment);
    directorTraceNote(()=>({node:"proposal",kind:"proposal.motion-draft",status:"ok",owner:"lib/director/motion-planning-server.ts",
      label:`An unsaved motion instruction was prepared for Shot ${current.shot.index}${issued.candidate.diff.changed ? "" : " (the same as the saved one)"}${assessment ? `; checked against the request: ${assessment.verdict === "satisfies" ? "its words make each requested change" : assessment.verdict}` : ""}; nothing is saved or rendered until the artist does so.`,
      data:{shotIndex:current.shot.index,candidateId:issued.candidate.id,beforeSha:sha256Hex(issued.candidate.diff.before).slice(0,12),afterSha:sha256Hex(issued.candidate.diff.after).slice(0,12),
        changed:issued.candidate.diff.changed,beforeChars:issued.candidate.diff.before.length,afterChars:issued.candidate.diff.after.length,
        changes:asked?.changes?.length??0,keep:asked?.keep?.length??0,camera:issued.candidate.sourceFields.camera?.mode ?? null,
        askedCamera:asked?.camera??null,askedPace:asked?.pace??null,verdict:assessment?.verdict??null,verifyRoomPassId:assessment?.roomPassId??null,model:artifact.model??null,
        modelChecked:!!assessment?.model,secondAttempt:object(content.retry)}}));
    return {text,source:"director",roomPassId,planningJobId:job.id,motionCandidate:issued.candidate,evidence:[`planning job ${job.id}`,`room pass ${roomPassId}`,`source ${current.sourceSha}`,"Qwen3.6-35B-A3B specialist draft; existing Guided preview only. No acceptance or generation.",
      ...(claimed.length?[`explanation withheld: ${claimed.join(", ")}`]:[])]};
  }catch(error){
    /* The answer is saved in the conversation: a typed refusal keeps its words, anything else is logged (P0 #18). */
    return failed(refusalText(error,"The motion draft could not be checked against its current source.","Checking a Director motion draft against its source failed"));
  }
}

/** The specialist's note of what the Director read the artist as asking (r11 handoff). The Studio's words, recorded in the Room Pass. */
export function directorMotionHandoffNote(saved:string|null,changes:readonly string[],keep:readonly string[],
  aspects:{readonly camera?:"still"|"frame-subject"|"move"|"unspecified";readonly pace?:"slower"|"faster"|"unspecified";readonly savedCamera?:string|null}={}):string {
  const pace=aspects.pace??"unspecified",camera=aspects.camera??"unspecified";
  return ["THE DIRECTOR'S READING OF THE ARTIST'S REQUEST (the Studio's note, not the artist's words):",
    saved?`The saved motion instruction now: ${JSON.stringify(saved)}`:"There is no saved motion instruction yet.",
    changes.length?`Change: ${changes.join("; ")}.`:"",keep.length?`Keep as it is: ${keep.join("; ")}.`:"",
    /* r12: the pace and the camera are requirements the draft is checked against, said as such. */
    pace!=="unspecified"?`PACE: ${pace} than the saved instruction. The saved words already describe the current pace, which the artist wants changed; repeating or lightly rewording them changes nothing. Write the subject's movement so the ${pace} pace is visible within the clip: how far the subject gets by the end, the length of steps or pauses. No numbers, settings or speed scores the video model has no control for.`:"",
    camera==="still"?"CAMERA: the artist wants a fixed viewpoint. Return camera as {\"mode\":\"static\"}; the Studio writes its measured framing sentence and tells the artist it keeps the subject framed rather than fixing the viewpoint. Describe no camera or viewpoint movement in any field.":
    camera==="frame-subject"?"CAMERA: keep the subject framed. Return camera as {\"mode\":\"static\"}; the Studio writes its measured framing sentence.":
    camera==="move"?"CAMERA: the artist asked for a camera movement. Describe it in camera.text only, toward something visible in the picture, never camera equipment.":
    aspects.savedCamera?`CAMERA: not part of the request. Keep the saved camera wording exactly (${JSON.stringify(aspects.savedCamera)}) or return static; add no camera movement.`:"CAMERA: not part of the request and the saved instruction has none. Return camera as static; add no camera movement.",
    "Write each sentence once. action is the subject's movement; performance only what action does not already say (breathing, expression), otherwise not-applicable; interaction only physical contact with an object or another person, otherwise not-applicable.",
    "Write the fields so each requested change is actually different from the saved instruction, in concrete, visible terms; keep everything else as saved. Describe what is seen, never camera equipment. Do not promise results or renders."].filter(Boolean).join("\n");
}
/** The saved camera wording of the Shot's accepted Guided instruction, if it has one (a plain instruction has none on record). */
async function savedCameraOf(shot:Shot):Promise<string|null>{
  const id=shot.promptAuthorship?.candidateId;
  if(!id)return null;
  try{const stored=await readStoredLtxI2vPromptCandidate(id),camera=stored.candidate?.sourceFields.camera;return camera?.mode==="text"?camera.text:null;}
  catch{return null;}
}
/**
 * r12: THE DRAFT AGAINST THE REQUEST. Deterministic checks on the exact fields and compiled instruction, then one structured
 * check of the meaning by the same local 35B (its own Room Pass). A failed meaning check is recorded as unverified, never as
 * a pass; no other model is called.
 */
async function assessDirectorMotionDraft(input:{projectId:string;shot:Shot;fields:import("@/lib/projects/prompt-authorship").LtxI2vGuideV1Fields;asked:DirectorMotionAsked;signal:AbortSignal},
  deps:DirectorMotionPlanningDependencies):Promise<DirectorMotionDraftAssessment>{
  const compiled=compileLtxI2vGuideV1(input.fields),saved=resolvedLtxMotionPrompt(input.shot)??null,savedCamera=await savedCameraOf(input.shot);
  if(!compiled.ok)return directorMotionDraftVerdict(["the draft did not compile into an instruction"],null,null,null);
  const checks=directorMotionDraftChecks({fields:input.fields,motionPrompt:compiled.motionPrompt,saved,savedCamera,asked:input.asked});
  const pass=deps.pass({pass:"director",projectId:input.projectId},{brain:deps.brain});
  try{
    /* The meaning check reads the subject's words; a held camera's measured sentence is the Studio's, judged from the field. */
    /* The meaning check reads the FINAL compiled instruction, camera sentence included (review r13, HIGH 1). */
    const proposed=compiled.motionPrompt;
    const raw=await pass.chat(directorMotionVerifyMessages({saved,proposed,asked:input.asked}),
      {role:"planner",jsonSchema:DIRECTOR_MOTION_VERIFY_SCHEMA,maxTokens:700,temperature:0,thinking:false,signal:input.signal});
    const actual=pass.calls[0]?.brain,parsedCheck=parseDirectorMotionVerification(raw),model=parsedCheck&&directorMotionVerificationComplete(parsedCheck,input.asked)?parsedCheck:null;
    if(!actual||actual.truncated||actual.finishReason!=="stop"||actual.role!=="planner"||!MODEL.test(actual.model??"")||!model){
      pass.finish({status:"failed",summary:"The meaning check of the motion draft did not return a usable answer.",result:{calls:1}});
      return directorMotionDraftVerdict(checks,null,"the meaning check did not return a usable answer",pass.id,{asked:input.asked,tradeoffs:directorMotionDraftTradeoffs({fields:input.fields,asked:input.asked})});
    }
    pass.finish({status:"ok",summary:"The motion draft checked against the artist's request.",result:{calls:1}});
    const tradeoffs=directorMotionDraftTradeoffs({fields:input.fields,asked:input.asked,pace:model.pace??null,shotSeconds:input.shot.durationSeconds??null});
    return directorMotionDraftVerdict(checks,model,null,pass.id,{asked:input.asked,tradeoffs});
  }catch(error){
    pass.finish({status:"failed",summary:error instanceof Error?error.message:String(error),result:{calls:1}});
    return directorMotionDraftVerdict(checks,null,"the meaning check could not run",pass.id,{asked:input.asked,tradeoffs:directorMotionDraftTradeoffs({fields:input.fields,asked:input.asked})});
  }
}
/** r12: a draft that failed its check, said plainly: what it got wrong, the words it wrote, and that nothing can be saved from it. */
export function directorMotionDraftRefusedText(shotIndex:number,saved:string|null,attempted:string|null,failures:readonly string[]):string {
  return [`The draft I got back for Shot ${shotIndex} does not do what you asked, so I am not offering it to save:`,
    failures.map(row=>`- ${row}`).join("\n"),
    saved?`Saved now: “${saved}”`:"",attempted?`What the draft said: “${attempted}”`:"",
    "Nothing was saved, and nothing renders. Ask me again and I'll start a fresh draft, or tell me the words you want and I'll put them in a draft for you to save."].filter(Boolean).join("\n\n");
}
/** What LTX does not reliably do, from the measured record (docs/MEASURED_REFERENCE.md §8r, §8v, §8af): said, never hidden. */
function ltxLimits(fields:{readonly camera?:{readonly mode:string}},changed:boolean):string[] {
  const out:string[]=[];
  if(changed)out.push("how fast things move and how far they get is followed only approximately; the clip has to be watched to know");
  return out;
}
/** The Studio's account of a motion draft: a proposal, its before and after, what was asked and what cannot be promised. */
export function directorMotionDraftText(shotIndex:number,candidate:{readonly diff:{readonly before:string;readonly after:string;readonly changed:boolean};readonly sourceFields:{readonly camera?:{readonly mode:string}}},
  changes:readonly string[],keep:readonly string[],assessment:DirectorMotionDraftAssessment|null=null):string {
  const diff=candidate.diff;
  return [`Here is a revised motion instruction for Shot ${shotIndex}. It is a proposal: nothing is saved and nothing renders until you save it and then authorize a take.`,
    `Saved now: “${diff.before}”`,`Proposed: “${diff.after}”`,
    /* r12: what the check of the words found, item by item; never a claim about the clip. */
    assessment?.model&&(assessment.verdict==="satisfies"||assessment.verdict==="partial")?`Checked against your request (the words, not a clip): ${[...assessment.model.changes.map(row=>`${row.asked}: ${row.how}`),...assessment.model.keeps.map(row=>`kept, ${row.asked}: ${row.how}`)].join("; ")}.`:"",
    /* r13: what this draft cannot promise, said as such (never as a met requirement). */
    assessment?.tradeoffs?.length?`What this draft cannot promise: ${assessment.tradeoffs.join("; ")}.`:"",
    candidate.sourceFields.camera?.mode==="static"?`Camera: the Studio's measured framing sentence (“${HELD_FRAMING_PHRASE}”). Measured, it kept a subject who stayed in place at the same size; it keeps a subject framed, it does not fix the viewpoint, and the view drifts.`:"",
    assessment?.verdict==="unverified"?`I could not check this draft against your request (${assessment.modelError??"the check did not run"}); read it before you save.`:"",
    !diff.changed?"The proposal is the same as the saved instruction; ask me to try again if you wanted a change.":"",
    ...(()=>{
      /* The Studio reads the draft it shows (live r11): a proposal that still holds the saved instruction word for word, or
         says one sentence twice, is flagged before Save; it is never silently passed off as the change asked for. */
      const sentences=(text:string)=>text.split(/(?<=[.!?])\s+/).map(row=>row.trim().toLowerCase()).filter(Boolean);
      const after=sentences(diff.after),repeats=after.length!==new Set(after).size,keepsSaved=diff.changed&&!!diff.before.trim()&&diff.after.includes(diff.before.trim());
      return changes.length&&(repeats||keepsSaved)?[`Before you save: the proposal ${keepsSaved?"still contains the saved instruction word for word":""}${keepsSaved&&repeats?" and ":""}${repeats?"repeats a sentence":""}, so it may not change what you asked for. Ask me again, saying what should be different, or edit it yourself.`]:[];
    })(),
    ...(()=>{
      /* A camera move nobody asked for (owner, 2026-11-29, the r11 journey): "she was moving too fast" came back with "The
         camera follows her movement along the wall.", the saved take tracked off the opening still and invented the world
         beyond it. The card names the added move before Save; nothing is removed for the artist. */
      const MOVE=/\b(?:camera|view|framing|pans?|panning|tracks?|tracking|follows?|following|zooms?|push(?:es)? in|pulls? back|dolly|crane|orbits?|arcs?)\b/i;
      if(!diff.changed||changes.some(row=>MOVE.test(row)))return [];
      const before=new Set(diff.before.split(/(?<=[.!?])\s+/).map(row=>row.trim().toLowerCase()));
      const added=diff.after.split(/(?<=[.!?])\s+/).map(row=>row.trim()).filter(row=>row&&!before.has(row.toLowerCase())&&MOVE.test(row));
      return added.length?[`This draft also adds a camera move you did not ask for: “${added.join(" ")}” A moving camera carries the take away from the opening still, and the model invents what lies beyond it. Remove it before you save if the take should stay on the still.`]:[];
    })(),
    changes.length?`I read your request as asking to change: ${changes.join("; ")}. Compare the two instructions above to see what the proposal actually changed.`:"",
    keep.length?`And to keep: ${keep.join("; ")}.`:"",
    ...(()=>{const limits=ltxLimits(candidate.sourceFields,diff.changed);return limits.length?[`What the video model may not follow: ${limits.join("; ")}.`]:[];})()].filter(Boolean).join("\n\n");
}
