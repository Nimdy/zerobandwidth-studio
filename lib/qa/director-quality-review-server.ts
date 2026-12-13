import "server-only";
import {createHash} from "node:crypto";
import {promises as fs} from "node:fs";
import path from "node:path";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import sharp from "sharp";
import type {Project,ComfyRef} from "@/lib/projects/types";
import {OUTPUT_DIR} from "@/lib/comfy/comfy-io";
import {refToPath,resolveFfmpeg} from "@/lib/comfy/ffmpeg";
import {readDecodedClipInfo,startInOrder,type DecodedClipInfoReader} from "./decoded-clip-info";
import {identifyLocalArtifact,readExactLocalArtifactBytes} from "@/lib/projects/local-artifact-identity";
import {identityReadPass} from "@/lib/projects/identity-read-pass";
import {getProjectReadOnly} from "@/lib/projects/store";
import {acceptedPlanningContentShas,currentAcceptedPlanningArtifact} from "@/lib/projects/planning/artifact-store";
import {parsePlanningInputRef} from "@/lib/projects/planning/staleness";
import {readGenerationReceipt} from "@/lib/receipts/read";
import {appendGenerationReceiptEvidence} from "@/lib/receipts/ledger";
import type {GenerationReceiptProjection,GenerationReceiptMeasurement,JsonValue} from "@/lib/receipts/types";
import {withDirectHeavyGpu, type DirectHeavyGpuOptions} from "@/lib/projects/gpu-busy";
import {ensureSceneBuilderVlmReady} from "@/lib/projects/scene-builder-vlm-service";
import {sceneBuilderVisionAvailable} from "@/lib/projects/scene-builder-vision";
import {currentRuntimePolicy} from "@/lib/system/hardware/profiles";
import {readerUnreachable} from "@/lib/brain/reader-failure";
import {storyboardChosenDirection} from "@/lib/projects/directions";
import {projectBibleSource,projectBibleView} from "@/lib/projects/project-bible";
import {parseTimelineEdit,timelineEditMatchesTake,timelineEditDurationFrames} from "@/lib/projects/timeline-edit";
import {reviewDirectorQualityEvidence,parseDirectorQualityVlmResponse,directorQualityVlmTextBudget,directorQualityAuthoredTextBudget,DirectorQualityContextError,type DirectorQualityAuthoredRequest,type DirectorQualityVlmInput,type DirectorQualityVlmResult} from "./vlm-critic";
import {planAuthoredParts,authoredWholeText,AUTHORED_PASS_LIMIT,EARLIER_SHOTS,WHOLE_SEQUENCE_PASSES,type AuthoredShot} from "./director-quality-authored-parts";
import {directorQualityNotReviewed,directorQualityShotList} from "@/lib/director/quality-review-stop";
import type {DirectorQualityReviewPacket,DirectorQualityReview,DirectorQualityScope,DirectorQualitySource,DirectorQualityShot,DirectorQualityFrame,DirectorQualityRequirement,DirectorQualityFinding,DirectorQualityPass,DirectorQualityCheckpoint,DirectorQualityStop,DirectorQualityNotReviewed,DirectorQualityAuthoredCoverage,DirectorQualityEarlierRecord} from "./director-quality-review-types";
export type {DirectorQualityReviewPacket,DirectorQualityReview} from "./director-quality-review-types";

const exec = promisify(execFile);
const INSTRUMENT = "director-quality-review";
/** Part of every source identity. "4" (2026-12-04, #256): a long Film's planned words are read in parts, so a "3" review that skipped them never answers for the movie again. A "4" review that looked at the first 12 Shots only says so and can be finished (#392), so it keeps the number. */
const VERSION = "4";
/** Footage is read this many Shots at a time: their frames are cut, each Shot and each cut is looked at, then the next batch. */
export const FOOTAGE_BATCH_SHOTS = 12;
const MAX_REQUIREMENT_PASSES = 4;
const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const json = (value: unknown): string => JSON.stringify(value);
function record(value: unknown): Record<string,unknown> | null { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : null; }
function clean(value: unknown): JsonValue { return JSON.parse(JSON.stringify(value)) as JsonValue; }
function errorText(error: unknown): string { return error instanceof Error ? error.message : String(error); }
class DirectorQualityReservationRefusalError extends Error {}
export class DirectorQualityDeferredError extends Error { readonly code = "quality-review-busy"; constructor(message: string) {super(message);this.name="DirectorQualityDeferredError";} }
/** An evidence check that stops a quality review; its message is written for the person reading the review (P0 #18). */
export class DirectorQualityEvidenceError extends Error { constructor(message: string) {super(message);this.name="DirectorQualityEvidenceError";} }
/**
 * A REVIEW WAITS FOR THE SLOT; IT DOES NOT FAIL ON IT (Four Seasons take 3, 2026-11-20). The shared heavy-work slot refuses
 * with its holder's words, and the slot's own words ("A protected workload (…) holds the shared heavy-work slot") were
 * not in the wait list, nor were a forensic analysis's or a durable render's recovery. After a restart the review's own
 * earlier lease was still live, the resumed review was refused by it, and it was recorded as failed for good instead of
 * retried once the lease lapsed. Every occupancy refusal is a wait; only an unverifiable ComfyUI queue (and anything
 * not recognised) is a refusal.
 */
const HEAVY_WORK_WAIT = /(queued|in progress|using the GPU|reservation.*held|already.*running|busy|holds the shared heavy-work slot|owns the shared memory reservation|awaiting terminal recovery)/i;
export function directorQualityReservationError(reason: string): Error {
  return HEAVY_WORK_WAIT.test(reason) ? new DirectorQualityDeferredError(reason) : new DirectorQualityReservationRefusalError(`Quality reservation refused: ${reason}`);
}
/**
 * WHEN THE READER IS GONE, THE REVIEW IS OVER (Four Seasons take 6, 2026-11-22): a pass error that says the reader
 * could not be REACHED ends the review; one that says it answered badly does not. A READER THAT IS SLOW IS NOT GONE
 * (take 7): a wait that ran out, undici's or the pass's own, fails that pass and the review goes on. The cause is read
 * from the error's cause chain by lib/brain/reader-failure.ts, which the Lab's vision call reads the same way.
 */
export function directorQualityReaderUnreachable(error:unknown):boolean {return readerUnreachable(error);}
class DirectorQualityReaderNotStartedError extends Error {}
export type DirectorQualityReaderReadiness = {readonly ok:true} | {readonly ok:false;readonly error:string};
/** What starting the reader reads; tests replace them. The memory gate and the start belong to Scene Builder's owner. */
export interface DirectorQualityReaderOwner {
  readonly policyId: ()=>string;
  readonly ensure: typeof ensureSceneBuilderVlmReady;
  readonly available: typeof sceneBuilderVisionAvailable;
}
const READER_OWNER:DirectorQualityReaderOwner={policyId:()=>currentRuntimePolicy().id,ensure:ensureSceneBuilderVlmReady,available:sceneBuilderVisionAvailable};
/**
 * THE READER IS UP BEFORE THE FIRST PASS (Four Seasons take 6, 2026-11-22). After a Spark reboot or a crash nothing
 * restarted the VLM, so a review ran every pass against a dead port. A reader that answers its health probe is used as
 * it is, exactly as before. One that does not is started, on the Spark, through the existing owner,
 * `ensureSceneBuilderVlmReady`: its host-memory gate, then the System service manager's start. (That gate is not
 * applied to a reader already up: the review never had it, and on unified memory a finished clip batch can hold the
 * pool under it while the reader serves.) It runs inside the review's shared heavy-work reservation, the slot Scene
 * Builder's callers hold around it, once a review. Off the Spark nothing is started (the 5090 keeps the VLM down during
 * LTX, and its policy is not this change's). A reader that cannot be made ready ends the review at once.
 */
export async function directorQualityReaderReady(overrides:Partial<DirectorQualityReaderOwner>={}):Promise<DirectorQualityReaderReadiness> {
  const owner={...READER_OWNER,...overrides};
  try {
    if(await owner.available())return {ok:true};
    if(owner.policyId()!=="dgx-spark")return {ok:false,error:"it is not running, and off the DGX Spark a review does not start it"};
    const prepared=await owner.ensure("Director quality review");
    if(prepared.ok)return {ok:true};
    const {code,service}=prepared.body,memory=service.hostMemory,output=service.output?.replace(/\s+/g," ").trim().slice(0,240);
    return {ok:false,error:code==="vlm-host-memory-low"?`${memory?.availableGb==null?"too little":`only ${memory.availableGb.toFixed(1)} GiB of`} host memory is free and it needs ${memory?`${memory.minAvailableGb.toFixed(1)} GiB`:"more"}`
      :code==="vlm-not-installed"?"it is not installed on this machine"
      :code==="vlm-start-failed"?`the System service manager could not start it${output?`: ${output}`:""}`
      :"it did not answer after the System service manager started it"};
  } catch(error) { return {ok:false,error:`it could not be started (${errorText(error)})`}; }
}
function readerStopOmission(stop:DirectorQualityStop):string {
  const tail="Nothing was retried. Start the VLM on the System page, then ask for the review again.";
  if(stop.reason==="cancelled")return `You stopped the review before pass ${stop.atPass} of ${stop.plannedPasses}. ${stop.notRun===1?"1 pass was":`${stop.notRun} passes were`} not run. What was already read is kept.`;
  if(stop.reason==="reader-not-started")return `The picture reader could not be started before pass ${stop.atPass} of ${stop.plannedPasses} (${stop.error}). ${stop.notRun>1?`Passes ${stop.atPass} to ${stop.plannedPasses} were`:`Pass ${stop.atPass} was`} not run. ${tail}`;
  return `The picture reader stopped answering at pass ${stop.atPass} of ${stop.plannedPasses} (${stop.passId}: ${stop.error}). ${stop.notRun===0?"No pass remained.":stop.notRun===1?"The remaining pass was not run.":`The remaining ${stop.notRun} passes were not run.`} ${tail}`;
}
/**
 * A RESUMED REVIEW RENEWS ITS OWN LEASE (deploy 159, 2026-11-20). The owner is one per movie source
 * (`quality-review:<sourceSha>`), and this lifecycle runs one review at a time, so a live lease under that owner is this
 * same review from before a restart. Without the renewal the resumed review was refused by its own dead lease, and the
 * slot sat held for the lease's twenty minutes with the GPU idle and a still render waiting behind it.
 */
export async function reserveDirectorQualitySlot<T>(ownerId: string, action: () => Promise<T>, options: Omit<DirectHeavyGpuOptions, "ownerId" | "renewExistingOwner"> = {}): Promise<T> {
  const admitted = await withDirectHeavyGpu("Director quality review", async () => action(), { ...options, ownerId, renewExistingOwner: true });
  if (!admitted.admitted) throw directorQualityReservationError(admitted.reason);
  return admitted.value;
}

export interface DirectorQualityReviewDependencies {
  readonly getProject: (projectId:string)=>Promise<Project|null>;
  readonly planning: (projectId:string)=>Promise<readonly {id:string;kind:string;key:string;content:unknown;contentSha:string}[]>;
  readonly identify: typeof identifyLocalArtifact;
  /** Decoded duration and banner of a clip whose bytes this preparation hashed; remembered by that content hash. */
  readonly clipInfo: DecodedClipInfoReader;
  readonly receipt: typeof readGenerationReceipt;
  readonly sample: (projectId:string,shot:DirectorQualityShot,sourceSha:string)=>Promise<readonly DirectorQualityFrame[]>;
  readonly image: (source: {readonly id:string;readonly ref:ComfyRef;readonly sha256:string})=>Promise<{id:string;bytes:Uint8Array;width:number;height:number}>;
  readonly pass: (input:DirectorQualityVlmInput)=>Promise<DirectorQualityVlmResult>;
  readonly reserve: <T>(ownerId:string,action:()=>Promise<T>)=>Promise<T>;
  /** Called once a review, inside the reservation, before the first pass that needs the reader. */
  readonly ready: ()=>Promise<DirectorQualityReaderReadiness>;
  readonly append: typeof appendGenerationReceiptEvidence;
  readonly now: ()=>string;
}
export interface DirectorQualityExecuteOptions {
  readonly requestId: string;
  readonly onProgress?: (phase:string)=>void|Promise<void>;
  /** This request's own passes from before it waited or restarted. One that failed is not asked again by the same request. */
  readonly checkpoints?: readonly DirectorQualityCheckpoint[];
  readonly onCheckpoint?: (checkpoint:DirectorQualityCheckpoint)=>void|Promise<void>;
  /** Passes of other requests for these exact sources; the ones that answered keep their answer. */
  readonly earlier?: readonly DirectorQualityPass[];
  /** The incomplete records this review finishes, oldest first. */
  readonly continues?: readonly DirectorQualityEarlierRecord[];
  /** Read before each pass: true once the artist stopped this review. */
  readonly cancelled?: ()=>boolean;
  /** Read between passes: why this review should wait behind other work, or null. */
  readonly giveWay?: ()=>string|null;
}
async function defaultPlanning(projectId:string) {
  return [...acceptedPlanningContentShas(projectId).keys()].sort().flatMap(ref=>{const parsed=parsePlanningInputRef(ref);const artifact=parsed ? currentAcceptedPlanningArtifact(projectId,parsed.kind,parsed.key):null;return artifact?[artifact]:[];});
}
function cvMeasurements(receipt:GenerationReceiptProjection): GenerationReceiptMeasurement[] {
  // Fold instruments independently: a later quality event must not hide a CV instrument or vice versa.
  const values = new Map<string,GenerationReceiptMeasurement>();
  for(const event of receipt.history) {
    if(event.link!=="measurements" || event.state!=="present") continue;
    const payload=record(event.payload);
    for(const value of Array.isArray(payload?.measurements)?payload.measurements:[]) {
      const m=record(value), instrument=record(m?.instrument);
      if(instrument?.id===INSTRUMENT || typeof m?.name!=="string" || typeof instrument?.id!=="string") continue;
      values.set(`${instrument.id}:${m.name}`,value as GenerationReceiptMeasurement);
    }
  }
  return [...values.values()];
}
/** Preserve existing top-level measurement read contracts as well as instrument rows. */
function measurementMetadata(receipt:GenerationReceiptProjection):Record<string,JsonValue> {
  const metadata:Record<string,JsonValue>={};
  for(const event of receipt.history) {
    if(event.link!=="measurements"||event.state!=="present")continue;
    const payload=record(event.payload);if(!payload)continue;
    for(const [key,value] of Object.entries(payload))if(!["contractVersion","artifactSha256","measurements"].includes(key))metadata[key]=clean(value);
  }
  return metadata;
}
/** Historical reader deliberately folds immutable events, not latestEvent. Oldest first; a movie whose review was finished later has both records. */
export function readDirectorQualityReviews(runId:string,receiptReader:typeof readGenerationReceipt=readGenerationReceipt): DirectorQualityReview[] {
  const reviews=new Map<string,DirectorQualityReview>();
  for(const event of receiptReader(runId).history) {
    if(event.link!=="measurements"||event.state!=="present") continue;
    const payload=record(event.payload);
    for(const row of Array.isArray(payload?.measurements)?payload.measurements:[]) {
      const m=record(row),v=record(m?.value),instrument=record(m?.instrument);
      if(instrument?.id===INSTRUMENT&&m?.name==="directorQualityReview"&&v?.schema==="director-quality-review-v1"&&typeof v.sourceSha==="string"&&typeof v.projectId==="string") reviews.set(`${v.sourceSha}:${String(v.requestId)}`,v as unknown as DirectorQualityReview);
    }
  }
  return [...reviews.values()];
}
async function defaultImage(source:{id:string;ref:ComfyRef;sha256:string}) {
  const expected=await identifyLocalArtifact(source.ref);
  if(expected.sha256!==source.sha256)throw new DirectorQualityEvidenceError(`Quality image ${source.id} changed before inspection.`);
  const exact=await readExactLocalArtifactBytes(source.ref,expected);
  if(exact.sha256!==source.sha256) throw new DirectorQualityEvidenceError(`Quality image ${source.id} changed before inspection.`);
  const {data,info}=await sharp(exact.bytes).rotate().resize({width:448,height:448,fit:"inside",withoutEnlargement:true}).png().toBuffer({resolveWithObject:true});
  return {id:source.id,bytes:data,width:info.width,height:info.height};
}
/** The evidence frames of one Shot: at most five, from its retained cut. */
export async function sampleDirectorQualityFrames(projectId:string,shot:DirectorQualityShot,sourceSha:string):Promise<readonly DirectorQualityFrame[]> {
  if(!shot.clip||!shot.runId||!shot.artifactSha256||shot.outFrame===null) return [];
  const folder=path.join("quality-reviews",sha(projectId).slice(0,16),sourceSha,sha(shot.shotId).slice(0,16));
  await fs.mkdir(path.join(OUTPUT_DIR,folder),{recursive:true});
  const final=shot.outFrame-1;
  const indices=[...new Set([shot.inFrame,Math.min(final,shot.inFrame+Math.round(.5*shot.fps)),Math.min(final,shot.inFrame+Math.round(shot.fps)),Math.round((shot.inFrame+final)/2),final])].sort((a,b)=>a-b);
  const frames:DirectorQualityFrame[]=[];
  for(const [i,index] of indices.entries()) {
    // A frame is cut once for these sources: a review that waits, restarts or is finished later reads the same file, and the
    // evidence an earlier record links is never written over. The rename makes a file that exists a whole one.
    const ref:ComfyRef={filename:`retained-${index}.png`,subfolder:folder,type:"output"},file=refToPath(ref);
    if(!await fs.access(file).then(()=>true,()=>false)) {
      const partial=`${file}.partial.png`;
      await exec(await resolveFfmpeg(),["-nostdin","-y","-v","error","-threads","2","-filter_threads","1","-i",refToPath(shot.clip),"-vf",`select=eq(n\\,${index})`,"-fps_mode","passthrough","-frames:v","1",partial],{timeout:120_000,maxBuffer:2_000_000});
      await fs.rename(partial,file);
    }
    const identity=await identifyLocalArtifact(ref),meta=await sharp(refToPath(ref)).metadata();
    if(!meta.width||!meta.height)throw new DirectorQualityEvidenceError("A decoded evidence frame has no measurable dimensions.");
    frames.push({id:`frame-${sha(`${shot.runId}:${shot.artifactSha256}:${index}`).slice(0,24)}`,projectId,shotId:shot.shotId,runId:shot.runId,artifactSha256:shot.artifactSha256,sourceFrame:index,sourceSeconds:index/shot.fps,movieSeconds:shot.movieStartSeconds+(index-shot.inFrame)/shot.fps,ref,sha256:identity.sha256,byteLength:identity.byteLength,width:meta.width,height:meta.height,purpose:i===0?"start":i===indices.length-1?"end":"sample"});
  }
  return frames;
}
/**
 * THE EDITOR'S MASTER IS THE FILM (2026-11-22). A Film's master is exported from Edit (`edit-sequence-server.ts`), which
 * appends a settled record to `project.editor.exports` and never sets `project.finalCut`. The latest settled record is
 * the master the artist watches: the review's source identity binds it, record and bytes, and the export hook asks for
 * a review only while it is still that record. `finalCut` stays the legacy path's master.
 */
export function directorQualityEditorMaster(project:Pick<Project,"editor">) {
  return project.editor?.exports.at(-1)??null;
}
const defaults:DirectorQualityReviewDependencies={getProject:getProjectReadOnly,planning:defaultPlanning,identify:identifyLocalArtifact,clipInfo:readDecodedClipInfo,receipt:readGenerationReceipt,sample:sampleDirectorQualityFrames,image:defaultImage,pass:reviewDirectorQualityEvidence,
  reserve:(ownerId,action)=>reserveDirectorQualitySlot(ownerId,action),ready:()=>directorQualityReaderReady(),append:appendGenerationReceiptEvidence,now:()=>new Date().toISOString()};

export function createDirectorQualityReviewEngine(overrides:Partial<DirectorQualityReviewDependencies>={}) {
  const d={...defaults,...overrides};
  async function prepare(projectId:string,scope:DirectorQualityScope):Promise<DirectorQualityReviewPacket> {
    if(scope!=="coverage"&&scope!=="movie")throw new DirectorQualityEvidenceError("Quality review scope must be coverage or movie.");
    const project=await d.getProject(projectId);if(!project)throw new DirectorQualityEvidenceError("Quality review project was not found.");
    // Each shot names the same cast and location pictures again; one preparation hashes each file once (2026-11-19).
    const identify=identityReadPass(d.identify);
    const sources:DirectorQualitySource[]=[],omissions:string[]=[];
    function text(kind:DirectorQualitySource["kind"],sourcePath:string,value:unknown,shotId:string|null=null,runId:string|null=null) {
      if(value===undefined||value===null||value==="")return;
      const content=typeof value==="string"?value:json(value);sources.push({id:`source-${sha(sourcePath).slice(0,20)}`,kind,sourcePath,text:content,sha256:sha(content),shotId,runId});
    }
    async function image(sourcePath:string,ref:ComfyRef,expected:string|undefined,shotId:string|null,runId:string|null,description:string,outputReceipt?:GenerationReceiptProjection) {
      try {const actual=await identify(ref);if(expected&&actual.sha256!==expected)throw new DirectorQualityEvidenceError("selected bytes differ from the accepted source hash");if(outputReceipt&&(!outputReceipt.run||outputReceipt.run.projectId!==projectId||outputReceipt.run.shotId!==shotId||outputReceipt.run.status!=="succeeded"||!outputReceipt.artifacts.outputs.some(output=>output.identity?.sha256===actual.sha256)))throw new DirectorQualityEvidenceError("current opening bytes do not match the linked completed Run output receipt");sources.push({id:`source-${sha(sourcePath).slice(0,20)}`,kind:"reference",sourcePath,text:description,sha256:actual.sha256,shotId,runId,ref,byteLength:actual.byteLength});}
      catch(error){omissions.push(`${sourcePath}: ${errorText(error)}. This reference was not shown to the critic.`);text("reference",sourcePath,{description,expectedSha256:expected??null,unavailable:true},shotId,runId);}
    }
    text("story","project.treatment",project.treatment);text("story","project.brief",project.brief);text("cut","project.bible.binding",project.bible);
    for(const section of projectBibleView(projectBibleSource(project),project.bible).sections)if(section.entry)text("bible",`project.bible.section.${section.sha256}`,section.entry.digest);
    text("direction","project.storyboardBoard.chosenDirection",storyboardChosenDirection(project.storyboardBoard));
    text("direction","project.storyboardBoard.styleContract",project.storyboardBoard?.styleContract);
    text("board","project.storyboardBoard",project.storyboardBoard);
    for(const panel of project.storyboardBoard?.panels??[])text("board",`project.storyboardBoard.panels.${panel.id}`,{id:panel.id,order:panel.order,sceneNumber:panel.sceneNumber,beat:panel.beat,picture:panel.sketchPrompt,motion:panel.motion??"",builtShotIds:project.shots.filter(shot=>shot.storyboardPanelId===panel.id).map(shot=>shot.id)});
    for(const artifact of await d.planning(projectId))text("planning",`planning:${artifact.kind}:${artifact.key}:${artifact.id}`,{id:artifact.id,kind:artifact.kind,key:artifact.key,contentSha:artifact.contentSha,content:artifact.content});
    text("cut","project.cut",{timelineEditMode:project.timelineEditMode??null,finalCut:project.finalCut??null});
    if(project.finalCut?.ref){try {const identity=await identify(project.finalCut.ref);sources.push({id:"final-cut-bytes",kind:"cut",sourcePath:"project.finalCut.bytes",text:"Exported movie artifact identity; timed samples below come from the retained source cut.",sha256:identity.sha256,byteLength:identity.byteLength,ref:project.finalCut.ref,shotId:null,runId:null});}catch(error){omissions.push(`Exported movie bytes unavailable: ${errorText(error)}`);}}
    const editorMaster=directorQualityEditorMaster(project);
    if(editorMaster){
      const {plan:_plan,...record}=editorMaster;
      text("cut","project.editor.master",record);
      try {const identity=await identify(editorMaster.ref);if(identity.sha256!==editorMaster.sha256||identity.byteLength!==editorMaster.byteLength)throw new DirectorQualityEvidenceError("its bytes no longer match the published export record");sources.push({id:"editor-master-bytes",kind:"cut",sourcePath:"project.editor.master.bytes",text:"Exported Editor master identity. Timed samples below come from each Shot's selected take, not from this file or the Editor's sequence.",sha256:identity.sha256,byteLength:identity.byteLength,ref:editorMaster.ref,shotId:null,runId:null});}
      catch(error){omissions.push(`Exported Editor master bytes unavailable: ${errorText(error)}`);}
    }
    const shots:DirectorQualityShot[]=[];let movieSeconds=0;
    // Decoding is the slow part (2026-11-19): it starts here, three clips at a time in Shot order, and the in-order loop
    // below awaits each answer where it used to probe. The same probe of the same hashed bytes, so the packet is unchanged.
    const decodable=project.timelineEditMode?[]:project.shots.filter(shot=>shot.clip);
    const ahead=startInOrder(decodable,3,async shot=>d.clipInfo(shot.clip!,await identify(shot.clip!)));
    const decoded=new Map(decodable.map((shot,index)=>[shot.id,ahead.results[index]]));
    try {
    for(const shot of project.shots) {
      const before=sources.length,runId=shot.clipRunId??null;
      text("still",`shots.${shot.id}.still`,shot.stillDirection?.exactInstruction??shot.prompt,shot.id,shot.keyframeRunId??null);
      text("cut",`shots.${shot.id}.still-binding`,shot.stillDirection,shot.id,shot.keyframeRunId??null);
      text("motion",`shots.${shot.id}.motion`,shot.motionPrompt??shot.prompt,shot.id,runId);
      text("cut",`shots.${shot.id}.settings`,{direction:shot.direction??null,film:shot.film??null,seed:shot.seed,refineSeed:shot.refineSeed,clipEdit:shot.clipEdit??null},shot.id,runId);
      for(const [i,input]of(shot.stillDirection?.inputs??[]).entries())await image(`shots.${shot.id}.still.inputs.${i}`,input.ref,input.sha256,shot.id,null,json({role:input.role,origin:input.origin,ordinal:i}));
      if(shot.keyframe) {
        const openingReceipt=shot.keyframeRunId?d.receipt(shot.keyframeRunId):undefined;
        text("cut",`shots.${shot.id}.opening-review`,{selectedRunId:shot.keyframeRunId??null,receiptStatus:openingReceipt?.status??"unlinked",recordedVerdict:openingReceipt?.links["human-verdict"]?.latestEvent?.payload??null},shot.id,shot.keyframeRunId??null);
        await image(`shots.${shot.id}.opening`,shot.keyframe,undefined,shot.id,shot.keyframeRunId??null,`Current selected opening composition; linked Run ${shot.keyframeRunId??"unrecorded"}. Selection alone does not establish artist approval.`,openingReceipt);
      }
      for(const id of shot.castMemberIds??[]) {
        const cast=project.castDescriptors?.[id];if(!cast)continue;
        text("cut",`shots.${shot.id}.cast.${id}`,cast,shot.id,null);
        const source=cast.sourceArtifact;if(source)await image(`shots.${shot.id}.cast.${id}.source`,source.ref,source.artifactSha256,shot.id,null,`Frozen selected character source for ${cast.name}.`);
      }
      let artifactSha256:string|null=null,byteLength:number|null=null,totalFrames:number|null=null,inFrame=0,outFrame:number|null=null,fps=shot.fps,retainedSeconds:number|null=null;
      const receipt=runId?d.receipt(runId):null;
      if(receipt) {
        const intent=record(receipt.links.intent.latestEvent?.payload);
        text("cut",`runs.${runId}.intent`,intent,shot.id,runId);
        const actualPrompt=record(record(record(intent?.runEvidence)?.currentInputs)?.bindings)?.prompt;
        if(typeof actualPrompt==="string"&&actualPrompt.trim())text("motion",`runs.${runId}.executed-prompt`,actualPrompt,shot.id,runId);
        else if(scope==="movie")omissions.push(`Shot ${shot.index}: the linked Run has no exact runEvidence.currentInputs.bindings.prompt; current edited text is not substituted as its executed instruction.`);
        text("cut",`runs.${runId}.receipt`,{run:receipt.run,evidenceEpoch:receipt.evidenceEpoch,inputs:receipt.artifacts.inputs,outputs:receipt.artifacts.outputs,bindings:receipt.links["declared-bindings"].latestEvent?.payload??null},shot.id,runId);
      }
      if(shot.clip) {
        try {
          const identity=await identify(shot.clip);artifactSha256=identity.sha256;byteLength=identity.byteLength;
          if(receipt?.run?.projectId!==projectId||receipt.run.shotId!==shot.id||receipt.run.status!=="succeeded")throw new DirectorQualityEvidenceError("Selected clip has no matching completed project/Shot Run receipt.");
          if(!receipt.artifacts.outputs.some(output=>output.identity?.sha256===artifactSha256))throw new DirectorQualityEvidenceError("Selected clip bytes do not match the Run output receipt.");
          const edit=parseTimelineEdit(shot.clipEdit);
          if(project.timelineEditMode) {
            if(!edit||!timelineEditMatchesTake(edit,shot.clip,runId)||edit.source.sha256!==artifactSha256||edit.source.byteLength!==byteLength)throw new DirectorQualityEvidenceError("The retained cut is missing or stale for the selected clip bytes.");
            inFrame=edit.inFrame;outFrame=edit.outFrame;totalFrames=edit.source.frameCount;fps=edit.source.fpsNumerator/edit.source.fpsDenominator;retainedSeconds=timelineEditDurationFrames(edit)/edit.outputFps;
            if(edit.holdFrames)omissions.push(`Shot ${shot.index}: held ending frames are represented by the same terminal source frame; no new action can be inferred during the hold.`);
            if(edit.videoOverlapFrames)omissions.push(`Shot ${shot.index}: overlap is recorded in the cut source; sampled source frames do not inspect the composited dissolve itself.`);
          } else {const info=await (decoded.get(shot.id)??d.clipInfo(shot.clip,identity));totalFrames=Math.round(info.seconds*fps);outFrame=totalFrames;retainedSeconds=info.seconds;omissions.push(`Shot ${shot.index}: no explicit retained frame cut is stored; header-only duration and recorded Shot fps give provisional whole-take sample time, not verified decoded frame count or final-export time. Audio was not decoded.`);}
        }catch(error){omissions.push(`Shot ${shot.index}: ${errorText(error)}`);artifactSha256=null;outFrame=null;}
      } else if(scope==="movie")omissions.push(`Shot ${shot.index} has no selected motion clip; its authored coverage is still reviewed.`);
      shots.push({shotId:shot.id,number:shot.index,label:shot.label,runId,clip:shot.clip,artifactSha256,byteLength,fps,totalFrames,inFrame,outFrame,movieStartSeconds:movieSeconds,retainedSeconds,sourceIds:sources.slice(before).map(s=>s.id),existingMeasurements:receipt?cvMeasurements(receipt):[]});
      movieSeconds+=retainedSeconds??0;
    }
    } finally { await ahead.settle(); }
    const identity={engineVersion:VERSION,projectId,scope,sources,shots:shots.map(({existingMeasurements:_measurements,...shot})=>shot)};
    return {schema:"director-quality-packet-v1",projectId,projectUpdatedAt:project.updatedAt,scope,sourceSha:sha(json(identity)),preparedAt:d.now(),sources,shots,omissions};
  }
  async function execute(packet:DirectorQualityReviewPacket,options:DirectorQualityExecuteOptions):Promise<DirectorQualityReview> {
    if(!options.requestId?.trim())throw new DirectorQualityEvidenceError("Quality review needs its persisted Director request identity.");
    const fresh=await prepare(packet.projectId,packet.scope);
    if(fresh.sourceSha!==packet.sourceSha)throw new DirectorQualityEvidenceError("The quality-review creative source or selected media changed before execution.");
    const selected=packet.shots.filter(s=>s.runId&&s.artifactSha256),continues=options.continues??[];
    // The newest record the Runs hold for these sources answers, unless it is one this review was asked to finish.
    const replay=selected.flatMap(s=>readDirectorQualityReviews(s.runId!,d.receipt)).filter(r=>r.projectId===packet.projectId&&r.sourceSha===packet.sourceSha&&r.scope===packet.scope&&!continues.some(earlier=>earlier.requestId===r.requestId))
      .reduce<DirectorQualityReview|null>((newest,r)=>newest&&newest.completedAt>r.completedAt?newest:r,null);
    if(replay)return replay;
    // Answers this review may keep instead of asking again: its own from before an interruption, then other requests' for these exact sources.
    const answered=[...(options.checkpoints??[]).flatMap(c=>c.sourceSha===packet.sourceSha&&c.state==="complete"&&c.pass?[c.pass]:[]),...(options.earlier??[])].filter(p=>p.status==="complete"&&p.rawResponse);
    const answeredIds=new Set(answered.map(p=>p.id)),earlierPasses=new Set(options.earlier??[]);let asked=0;
    const modelReferenceHashes=new Set<string>();
    const startedAt=d.now(),requirements:DirectorQualityRequirement[]=[],findings:DirectorQualityFinding[]=[],frames:DirectorQualityFrame[]=[],passes:DirectorQualityPass[]=[],omissions=[...packet.omissions];
    const limitations=["Finite decoded samples cannot establish every intervening frame or continuous action. A completed review is not artist acceptance or movie qualification.","Model inspection copies preserve the whole image at no more than 448 pixels per side; small faces, straps, fingers, accessories and occluded mechanisms may be inconclusive. Full-resolution evidence is linked separately.","Existing CV values are advisory observations with their original pose, framing, lighting and sampling limits; human-face values cannot establish nonhuman morphology.","Audio, dialogue audibility and sound continuity are not evaluated by this visual review.","Each bounded visual pass reports at most two material findings and cites at most three evidence frames per finding. Other possible issues remain unqualified; no exhaustive defect inventory is claimed.","The exported movie bytes are hash-bound, but visual samples come from the retained source clips. Composited export finishing, overlays, reframing or dissolve pixels are not separately inspected.","Whole-Run CV may include frames removed from the retained cut. It cannot prove a defect in retained footage without exact in-range sample evidence."];
    let budgetOmission=0;
    // What was never attempted, beside the failed passes: it makes the review incomplete, whatever else it found.
    const notReviewed:DirectorQualityNotReviewed[]=[];
    // The reader is asked to be up once, before the first pass that needs it. Once it is gone the review stops: every
    // later pass, and each Shot's frame extraction, is counted as not run instead of attempted.
    // `halt` is set inside pass(); the cast keeps TypeScript from narrowing it to its initial null out here.
    let readerReady=false,halt=null as Omit<DirectorQualityStop,"plannedPasses"|"notRun">|null;
    const notRun:string[]=[];
    const halted=(id:string)=>{if(!halt&&options.cancelled?.())halt={reason:"cancelled",atPass:passes.length+1,passId:id,error:"You stopped it."};return halt!==null;};
    const stopped=(id:string)=>{if(!halted(id))return false;notRun.push(id);return true;};
    const planned=(shot:DirectorQualityShot)=>!!(shot.clip&&shot.runId&&shot.artifactSha256);
    function excerpt(value:string,max:number):string {
      if(value.length<=max)return value;
      const edge=Math.max(1,Math.floor((max-30)/2));
      return `${value.slice(0,edge)} [middle omitted] ${value.slice(-edge)}`;
    }
    function compactRequirements(values:readonly DirectorQualityRequirement[],limit:number,fullSourceIds:ReadonlySet<string>=new Set()) {
      return values.map(r=>({id:r.id,sourceId:r.sourceId,category:r.category,feature:excerpt(r.feature,limit),...(r.quote===null?{}:fullSourceIds.has(r.sourceId)?{quoteSourceId:r.sourceId}:{quote:excerpt(r.quote,limit)})}));
    }
    function fit(label:string,kind:DirectorQualityPass["kind"],imageCount:number,build:(limit:number)=>unknown):string {
      const budget=directorQualityVlmTextBudget(kind,Array.from({length:imageCount},()=>({width:448,height:448})));
      for(const limit of [1200,800,600,420,300,220,160,100,60]) {
        const value=json(build(limit));
        if(Buffer.byteLength(value)<=budget) {
          if(limit<1200){omissions.push(`${label}: long text fields are structurally excerpted at ${limit} characters each; every Shot, requirement ID, reference ID and frame ID remains. Full text is retained in the report.`);budgetOmission++;}
          return value;
        }
      }
      // Never send a truncated JSON document or silently lose the final Shot.
      omissions.push(`${label}: even compact source identities exceed the installed context; this pass was not invoked.`);budgetOmission++;
      return json({task:"The required source identities exceed this pass's bounded context. Report no findings; this pass cannot qualify the claim.",omittedContext:label});
    }
    /** `seen` is false for a pass that read only the plan's words: it evaluated no Run, whichever Shots it names. */
    function finding(value:import("./vlm-critic").DirectorQualityVlmResponse["findings"][number],passId:string,shotIds:readonly string[],seen=true) {
      const evidence=frames.filter(frame=>value.evidenceFrameIds.includes(frame.id));
      const boundShots=value.shotIds?[...value.shotIds]:[...new Set([...shotIds,...evidence.map(f=>f.shotId),...value.requirementIds.flatMap(id=>requirements.find(r=>r.id===id)?.shotIds??[])])];
      findings.push({...value,id:`finding-${sha(json({sourceSha:packet.sourceSha,passId,value})).slice(0,24)}`,projectId:packet.projectId,shotIds:boundShots,runIds:seen?[...new Set(boundShots.flatMap(id=>packet.shots.find(s=>s.shotId===id)?.runId??[]))]:[]});
    }
    async function pass(id:string,kind:DirectorQualityPass["kind"],text:string,passSources:readonly DirectorQualitySource[],passRequirements:readonly DirectorQualityRequirement[],passFrames:readonly DirectorQualityFrame[],imageSources:readonly {id:string;ref:ComfyRef;sha256:string}[],shotIds:readonly string[],authored?:DirectorQualityAuthoredRequest) {
      const wanted=imageSources.slice(0,8),imageInputs:DirectorQualityPass["imageInputs"][number][]=[],images:DirectorQualityVlmInput["images"][number][]=[];
      /** Everything the answer depends on, and its identity: one hash for an answer about to be asked for and for one already given. */
      const bind=(shownImages:DirectorQualityPass["imageInputs"])=>{
        const shown=new Set(shownImages.map(image=>image.id)),context={kind,text,sources:passSources,shotIds,requirements:passRequirements.filter(r=>r.quote!==null||shown.has(r.sourceId)),frames:passFrames.filter(frame=>shown.has(frame.id)),...(authored?{authored}:{})};
        return {context,inputSha256:sha(json({text,kind,sources:passSources.map(s=>s.id),requirements:context.requirements,frames:context.frames.map(f=>f.id),imageInputs:shownImages}))};
      };
      // AN ANSWER IS ASKED FOR ONCE (#392). It is kept only for the same question about the same pictures, so work that rests
      // on a part read since then (the order of the whole plan, its requirements) is asked again. No picture is read for it.
      for(const kept of answered) {
        if(kept.id!==id||kept.imageInputs.length!==wanted.length||kept.imageInputs.some((image,i)=>image.id!==wanted[i].id||image.sourceSha256!==wanted[i].sha256))continue;
        const bound=bind(kept.imageInputs);if(bound.inputSha256!==kept.inputSha256)continue;
        let value;try {value=parseDirectorQualityVlmResponse(kept.rawResponse!,bound.context);}catch{continue;}
        for(const image of kept.imageInputs)modelReferenceHashes.add(image.sourceSha256);
        passes.push(kept);return value;
      }
      if(stopped(id))return null;
      // Other work of the same worker goes first, between passes; one pass at least is asked each time, so the review ends.
      const ahead=asked?options.giveWay?.():null;if(ahead)throw new DirectorQualityDeferredError(ahead);
      const numbers=shotIds.flatMap(shotId=>packet.shots.find(shot=>shot.shotId===shotId)?.number??[]);
      await options.onProgress?.(kind==="shot"||kind==="cut"?`Looking at ${kind==="cut"?`the cut between Shots ${numbers.join(" and ")}`:`Shot ${numbers[0]}`}; the movie has ${packet.shots.length} Shots`:`Reviewing ${id}`);
      const start=Date.now();let rawResponse:string|null=null;let attemptedInputSha256=sha(json({text,kind,imageInputs}));let unreachable=false;
      try {
        if(record(JSON.parse(text))?.omittedContext)throw new DirectorQualityContextError("Required evidence identities do not fit the local critic context; inference was not invoked.");
        for(const source of imageSources.slice(8))omissions.push(`${id}: image ${source.id} was omitted by the eight-image context bound.`);
        // A pass that cannot be shown all its evidence has not looked at it: it fails, and says which picture.
        for(const source of wanted) {
          let image;try {image=await d.image(source);}catch(error){throw new DirectorQualityEvidenceError(`Evidence ${source.id} could not be read: ${errorText(error)}`);}
          images.push(image);imageInputs.push({id:source.id,sourceSha256:source.sha256,modelSha256:sha(image.bytes),width:image.width,height:image.height});
        }
        const bound=bind(imageInputs),inputSha256=attemptedInputSha256=bound.inputSha256,input:DirectorQualityVlmInput={...bound.context,images};
        const previous=options.checkpoints?.find(c=>c.sourceSha===packet.sourceSha&&c.passId===id&&c.inputSha256===inputSha256);
        if(previous?.state==="complete"&&previous.pass) {
          if(previous.pass.rawResponse)for(const image of previous.pass.imageInputs)modelReferenceHashes.add(image.sourceSha256);
          // Recorded as answered, but the answer no longer reads: it is not one.
          passes.push(previous.pass.status==="complete"?{...previous.pass,status:"failed",error:"Its recorded answer could not be read."}:previous.pass);omissions.push(`${id}: preserved earlier failed/inconclusive completion; no automatic retry.`);return null;
        }
        if(previous?.state==="started") {
          const interrupted:DirectorQualityPass={id,kind,shotIds,status:"inconclusive",durationMs:0,model:null,inputSha256,rawResponse:null,imageInputs,estimatedInputTokens:0,tokenUsage:null,error:"An earlier completion was admitted but its response was not recorded. It was not automatically repeated.",omissions:["Missing response evidence after interruption."]};
          passes.push(interrupted);omissions.push(`${id}: ${interrupted.error}`);
          await options.onCheckpoint?.({sourceSha:packet.sourceSha,passId:id,inputSha256,state:"complete",pass:interrupted,value:null});return null;
        }
        const result=await d.reserve(`quality-review:${packet.sourceSha}`,async()=>{
          if(!readerReady){const ready=await d.ready();if(!ready.ok)throw new DirectorQualityReaderNotStartedError(ready.error);readerReady=true;}
          await options.onCheckpoint?.({sourceSha:packet.sourceSha,passId:id,inputSha256,state:"started"});
          asked++;try {return await d.pass(input);} catch(error) {unreachable=directorQualityReaderUnreachable(error);throw error;}
        });rawResponse=result.rawResponse;
        for(const image of imageInputs)modelReferenceHashes.add(image.sourceSha256);
        const parsed=parseDirectorQualityVlmResponse(result.rawResponse,input);
        const completed:DirectorQualityPass={id,kind,shotIds,status:"complete",durationMs:result.durationMs,model:result.model,inputSha256,rawResponse,imageInputs,estimatedInputTokens:result.estimatedInputTokens,tokenUsage:result.tokenUsage??null,error:null,omissions:[]};
        passes.push(completed);
        await options.onCheckpoint?.({sourceSha:packet.sourceSha,passId:id,inputSha256,state:"complete",pass:completed,value:parsed});
        return parsed;
      } catch(error) {
        if(error instanceof DirectorQualityDeferredError||error instanceof DirectorQualityReservationRefusalError)throw error;
        if(error instanceof DirectorQualityReaderNotStartedError){halt={reason:"reader-not-started",atPass:passes.length+1,passId:id,error:error.message};notRun.push(id);return null;}
        const detail=error as {rawResponse?:unknown;model?:unknown;estimatedInputTokens?:unknown;tokenUsage?:unknown;durationMs?:unknown};
        const usage=record(detail.tokenUsage);
        const count=(value:unknown):number|null=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=0?value:null;
        const tokenUsage=usage?{promptTokens:count(usage.promptTokens),completionTokens:count(usage.completionTokens),totalTokens:count(usage.totalTokens)}:null;
        const failedPass:DirectorQualityPass={id,kind,shotIds,status:"failed",durationMs:count(detail.durationMs)??Date.now()-start,model:typeof detail.model==="string"?detail.model:null,inputSha256:attemptedInputSha256,rawResponse:typeof detail.rawResponse==="string"?detail.rawResponse:rawResponse,imageInputs,estimatedInputTokens:count(detail.estimatedInputTokens)??0,tokenUsage,error:errorText(error),omissions:[],...(error instanceof DirectorQualityContextError?{retry:false as const}:{})};
        if(failedPass.rawResponse)for(const image of imageInputs)modelReferenceHashes.add(image.sourceSha256);
        passes.push(failedPass);
        await options.onCheckpoint?.({sourceSha:packet.sourceSha,passId:id,inputSha256:attemptedInputSha256,state:"complete",pass:failedPass,value:null});
        if(unreachable){halt={reason:"reader-unreachable",atPass:passes.length,passId:id,error:errorText(error)};return null;}
        omissions.push(`${id}: ${errorText(error)} No automatic repair or model reroll was made.`);return null;
      }
    }
    // Requirements are read from the original story first, then the selected direction.
    // Large sources are explicitly chunked, never silently represented by a summary.
    const requirementSources=packet.sources.filter(s=>s.kind==="story"||s.kind==="bible"||s.kind==="direction"&&s.shotId===null);
    const seenStory=new Set<string>();let requirementPasses=0;
    for(const source of requirementSources) {
      if(seenStory.has(source.sha256))continue;seenStory.add(source.sha256);
      for(let offset=0;offset<source.text.length;offset+=3200) {
        if(requirementPasses>=MAX_REQUIREMENT_PASSES){notReviewed.push({area:"story-coverage",what:"some of what the story requires",reason:`${source.sourcePath} is longer than the ${MAX_REQUIREMENT_PASSES} passes that read the requirements.`,retry:false});omissions.push(`${source.sourcePath}: remaining requirements text beyond the ${MAX_REQUIREMENT_PASSES}-pass bound was not inspected.`);break;}
        const part={...source,text:source.text.slice(offset,offset+3200)};requirementPasses++;
        const value=await pass(`requirements-${requirementPasses}`,"requirements",json({task:"Extract required beats, transitions, ending payoff, stated identity/accessories and action from this authoritative source. Do not invent missing story.",sourceId:source.id,sourcePath:source.sourcePath,offset,text:part.text,shotIds:packet.shots.map(s=>s.shotId)}),[part],[],[],[],packet.shots.map(s=>s.shotId));
        if(value)for(const r of value.requirements){const id=`requirement-${sha(json(r)).slice(0,24)}`;if(!requirements.some(v=>v.id===id))requirements.push({...r,id});}
      }
    }
    if(!requirementSources.length){omissions.push("No authoritative story or selected direction was available for requirements extraction; no coverage qualification is possible.");notReviewed.push({area:"story-coverage",what:"what the story requires",reason:"The film has no story text or chosen direction to read it from.",retry:false});}
    for(const source of packet.sources.filter(s=>s.kind==="reference"&&s.ref)) {
      let originKind:unknown=null;try{originKind=record(record(JSON.parse(source.text))?.origin)?.kind;}catch{/* Description-only legacy source: inspect its explicit frozen path below. */}
      const location=originKind==="location",opening=source.sourcePath.endsWith(".opening"),character=originKind==="character"||source.sourcePath.includes(".cast.")&&source.sourcePath.endsWith(".source");
      if(!location&&!opening&&!character)omissions.push(`${source.sourcePath}: reference role is not established; it cannot qualify character, location or action claims.`);
      requirements.push({id:`requirement-${source.id}`,sourceId:source.id,quote:null,feature:location?"Compare this environment's layout, surfaces and practical fixtures only; it establishes neither character identity nor action.":opening?"Compare this selected opening composition and framing only; its recorded approval status is separate.":character?"Compare this character's identity, wardrobe/accessories and distinctive construction only; static pose does not establish action.":"Reference role is unknown. Report uncertainty; do not infer character identity, environment or action authority.",category:location?"environment":character?"identity":"framing",shotIds:source.shotId?[source.shotId]:[]});
    }
    // Executed action and current composition have separate authorities. Global story
    // requirements are exhaustively reviewed in coverage groups, not repeated into
    // every eight-image pass where they could crowd the actual footage out.
    for(const source of packet.sources.filter(source=>source.kind==="still"||source.kind==="motion"&&source.sourcePath.endsWith(".executed-prompt")))requirements.push({id:`requirement-${source.id}`,sourceId:source.id,quote:source.text,feature:source.sourcePath.endsWith(".executed-prompt")?"Evaluate the physical action actually bound to this Run. Later current Shot wording cannot establish a failure of this render.":"Compare the current still composition as direction; distinguish later edits from what the selected Run actually received.",category:source.kind==="still"?"framing":"action",shotIds:source.shotId?[source.shotId]:[]});
    const authored=packet.shots.map(s=>({shotId:s.shotId,number:s.number,label:s.label,sources:packet.sources.filter(v=>v.shotId===s.shotId&&(v.kind==="still"||v.kind==="motion")&&!v.sourcePath.startsWith("runs.")).map(v=>({id:v.id,path:v.sourcePath,text:v.text}))}));
    for(const source of packet.sources.filter(s=>s.kind==="board"&&s.sourcePath.startsWith("project.storyboardBoard.panels."))) {
      const panel=record(JSON.parse(source.text));if(!panel||Array.isArray(panel.builtShotIds)&&panel.builtShotIds.length)continue;
      authored.push({shotId:`board-panel:${String(panel.id)}`,number:Number(panel.order)+1,label:`Unbuilt Board panel: ${String(panel.beat)}`,sources:[{id:source.id,path:source.sourcePath,text:json({picture:panel.picture,motion:panel.motion,sceneNumber:panel.sceneNumber})}]});
    }
    const storyRequirements=requirements.filter(r=>r.quote!==null&&packet.sources.some(source=>source.id===r.sourceId&&(source.kind==="story"||source.kind==="bible"||source.kind==="direction")));
    const coveragePayload=(reqs:readonly DirectorQualityRequirement[])=>({task:"Compare ALL complete authored Shots in order against each story requirement, especially transitions and final payoff. Words that omit a beat are a coverage gap; words cannot prove a rendering defect.",requirements:reqs.map(r=>({id:r.id,sourceId:r.sourceId,category:r.category,feature:r.feature,quote:r.quote})),authored:authored.map(shot=>({...shot,sources:shot.sources.map(source=>({id:source.id,text:source.text}))}))});
    const coverageBudget=directorQualityVlmTextBudget("coverage",[]),coverageGroups:DirectorQualityRequirement[][]=[];
    for(const requirement of storyRequirements) {
      const group=coverageGroups.at(-1);
      if(group&&group.length<6&&Buffer.byteLength(json(coveragePayload([...group,requirement])))<=coverageBudget)group.push(requirement);
      else coverageGroups.push([requirement]);
    }
    if(!coverageGroups.length)coverageGroups.push([]);
    if(storyRequirements.length===0&&requirementSources.length&&!halt)notReviewed.push({area:"story-coverage",what:"what the story requires",reason:"No requirement was read from the story, so none was looked for in the plan.",retry:false});
    let authoredCoverage:Omit<DirectorQualityAuthoredCoverage,"complete">={basis:"planned-words",sequence:authored.map(shot=>shot.shotId),requirements:storyRequirements.map(r=>({requirementId:r.id,shotIds:null}))};
    if(coverageGroups.length<=WHOLE_SEQUENCE_PASSES&&coverageGroups.every(reqs=>Buffer.byteLength(json(coveragePayload(reqs)))<=coverageBudget)) {
      for(const [group,reqs] of coverageGroups.entries()) {
        const coverage=await pass(`authored-coverage-${group+1}`,"coverage",json(coveragePayload(reqs)),packet.sources,reqs,[],[],packet.shots.map(s=>s.shotId));
        if(coverage)for(const f of coverage.findings)finding(f,`authored-coverage-${group+1}`,[],false);
      }
    } else authoredCoverage=await readPlanInParts();
    /** The planned words of a Film too long for one request, read in ordered parts (director-quality-authored-parts.ts). */
    async function readPlanInParts():Promise<Omit<DirectorQualityAuthoredCoverage,"complete">> {
      const value=(sourcePath:string)=>{const source=packet.sources.find(s=>s.sourcePath===sourcePath);try {return source?record(JSON.parse(source.text)):null;}catch{return null;}};
      const panels=packet.sources.filter(s=>s.kind==="board"&&s.sourcePath.startsWith("project.storyboardBoard.panels.")).flatMap(s=>{const panel=record(JSON.parse(s.text));return panel?[panel]:[];}).sort((a,b)=>Number(a.order)-Number(b.order));
      const panelOf=(shotId:string)=>panels.find(panel=>Array.isArray(panel.builtShotIds)&&panel.builtShotIds.includes(shotId))??null;
      const scene=(panel:Record<string,unknown>|null)=>typeof panel?.sceneNumber==="number"?panel.sceneNumber:null;
      const rows=packet.shots.map(shot=>{
        const words=new Map<string,string>(),panel=panelOf(shot.shotId);
        for(const source of packet.sources)if(source.shotId===shot.shotId&&(source.kind==="still"||source.kind==="motion")&&!source.sourcePath.startsWith("runs.")&&![...words.values()].includes(source.text))words.set(source.kind,source.text);
        const film=record(value(`shots.${shot.shotId}.settings`)?.film),spoken=(Array.isArray(film?.dialogue)?film.dialogue:[]).flatMap(line=>{const text=record(record(line)?.line)?.text;return typeof text==="string"?[text]:[];});
        if(spoken.length)words.set("spoken",spoken.join(" "));
        const who=packet.sources.flatMap(source=>{if(source.shotId!==shot.shotId||source.kind!=="cut"||!source.sourcePath.startsWith(`shots.${shot.shotId}.cast.`))return [];const name=value(source.sourcePath)?.name;return typeof name==="string"?[name]:[];});
        return {shotId:shot.shotId,order:panel?Number(panel.order):null,scene:scene(panel),title:shot.label,who,words:Object.fromEntries(words)};
      });
      // A panel no Shot was built from keeps its place in the film: after the last Shot of an earlier panel.
      for(const panel of panels)if(!Array.isArray(panel.builtShotIds)||!panel.builtShotIds.length)rows.splice(rows.findLastIndex(row=>row.order!==null&&row.order<Number(panel.order))+1,0,{shotId:`board-panel:${String(panel.id)}`,order:Number(panel.order),scene:scene(panel),title:String(panel.beat),who:[],words:{planned:String(panel.picture??""),motion:String(panel.motion??"")}});
      const shots:AuthoredShot[]=rows.map((row,index)=>({shotId:row.shotId,ref:`S${index+1}`,scene:row.scene,title:row.title,who:row.who,words:row.words}));
      const shotIdOf=new Map(shots.map(shot=>[shot.ref,shot.shotId])),named=(refs:readonly string[])=>refs.map(ref=>shotIdOf.get(ref)!);
      const asked=storyRequirements.map((r,index)=>({ref:`R${index+1}`,category:r.category,asks:r.feature,quote:r.quote})),requirementOf=(ref:string)=>storyRequirements[Number(ref.slice(1))-1],askedAs=(rows:readonly {readonly ref:string}[])=>rows.map(({ref})=>({...requirementOf(ref),id:ref}));
      const sourcesOf=(part:readonly AuthoredShot[])=>packet.sources.filter(source=>!source.sourcePath.startsWith("runs.")&&(source.kind==="still"||source.kind==="motion"||source.kind==="board")&&part.some(shot=>shot.shotId===source.shotId||source.sourcePath===`project.storyboardBoard.panels.${shot.shotId.slice("board-panel:".length)}`));
      const plan=planAuthoredParts(shots,asked,directorQualityAuthoredTextBudget({shots:[],depicts:["S1"],judge:true}));
      const parts=plan.slice(0,AUTHORED_PASS_LIMIT-1),unread=new Set(plan.slice(parts.length).flatMap(part=>part.requirements.map(r=>r.ref)));
      let whole=parts.length===plan.length;
      if(!whole)notReviewed.push({area:"story-coverage",what:`${plan.length-parts.length} parts of the plan`,reason:`One review reads the plan in at most ${AUTHORED_PASS_LIMIT} passes.`,retry:false});
      const shown=new Map(asked.map(r=>[r.ref,new Set<string>()]));
      for(const [index,part] of parts.entries()) {
        const id=`authored-coverage-${index+1}`,refs=part.shots.map(shot=>shot.ref),first=shots.indexOf(part.shots[0]);
        const answer=await pass(id,"coverage",part.text??json({omittedContext:`The planned words of ${refs.join(", ")}`}),sourcesOf(part.shots),askedAs(part.requirements),[],[],named(refs),{shots:[...shots.slice(Math.max(0,first-EARLIER_SHOTS),first).map(shot=>shot.ref),...refs],depicts:refs,judge:part.judge});
        if(!answer){whole=false;for(const r of part.requirements)unread.add(r.ref);continue;}
        for(const [shot,shows] of Object.entries(answer.depicts??{}))for(const ref of shows)shown.get(ref)!.add(shotIdOf.get(shot)!);
        for(const f of answer.findings)finding({...f,shotIds:named(f.shotIds??[])},id,[],false);
      }
      const inOrder=(ids:ReadonlySet<string>)=>shots.flatMap(shot=>ids.has(shot.shotId)?[shot.shotId]:[]);
      // "No Shot shows this" is concluded only here, for a requirement every part was asked about.
      for(const r of asked)if(!unread.has(r.ref)&&!shown.get(r.ref)!.size&&["story-beat","action","continuity"].includes(r.category))finding({shotIds:[],requirementIds:[requirementOf(r.ref).id],classification:"authored-coverage-gap",confidence:"low",evidenceFrameIds:[],
        observed:`No planned Shot's words were read as showing this requirement: ${r.asks}`,limitations:[`The words of all ${shots.length} planned Shots were read in ${parts.length} parts. No picture or footage was looked at, and a reader can miss words that say it another way.`],
        correction:{kind:"board",proposalOnly:true,text:"Check the plan for this beat; if it is missing, propose a Shot or words that show it."}},"authored-coverage",[],false);
      if(asked.length&&shots.length>1) {
        const id=`authored-coverage-${parts.length+1}`,last:DirectorQualityAuthoredRequest={shots:shots.map(shot=>shot.ref),depicts:[],judge:true};
        if(whole) {
          const text=authoredWholeText(shots,asked.map(r=>({...r,shots:shots.flatMap(shot=>shown.get(r.ref)!.has(shot.shotId)?[shot.ref]:[])})),directorQualityAuthoredTextBudget(last));
          const answer=await pass(id,"coverage",text??json({omittedContext:"The order and ending of the whole plan"}),sourcesOf(shots.slice(-2)),askedAs(asked),[],[],named(last.shots),last);
          if(answer)for(const f of answer.findings)finding({...f,shotIds:named(f.shotIds??[]),requirementIds:f.requirementIds.map(ref=>requirementOf(ref).id)},id,[],false);
        } else if(!stopped(id))notReviewed.push({area:"story-coverage",what:"the order and ending of the whole plan",reason:"It is read after every part of the plan, and one was not read.",retry:false});
      }
      return {basis:"planned-words",sequence:shots.map(shot=>shot.shotId),requirements:asked.map(r=>({requirementId:requirementOf(r.ref).id,shotIds:unread.has(r.ref)?null:inOrder(shown.get(r.ref)!)}))};
    }
    if(packet.scope==="movie") {
      const missing=packet.shots.filter(shot=>!planned(shot)).map(shot=>shot.number);
      if(missing.length)notReviewed.push({area:"footage",what:`the footage of ${directorQualityShotList(missing)}`,reason:"There is no clip there this review could verify.",retry:false});
      const unreadable=new Set<string>(),reviewable=(shot:DirectorQualityShot)=>planned(shot)&&!unreadable.has(shot.shotId);
      /*
       * THE WHOLE MOVIE, A BATCH OF SHOTS AT A TIME (#392). The frames of one batch are cut, its Shots and its cuts are looked
       * at, and only then are the next batch's frames cut. The first cut of a batch joins it to the batch before. Every pass
       * takes the shared reservation for itself, so a long Film never holds it between them.
       */
      for(let from=0;from<packet.shots.length;from+=FOOTAGE_BATCH_SHOTS) {
      const batch=packet.shots.slice(from,from+FOOTAGE_BATCH_SHOTS);
      for(const shot of batch) {
        // A review that has stopped cuts no more frames, except to show what was already answered about them.
        if(!planned(shot)||halted(`shot-${shot.number}`)&&!answeredIds.has(`shot-${shot.number}`))continue;
        try {
          const sampled=await d.sample(packet.projectId,shot,packet.sourceSha);if(!sampled.length)throw new DirectorQualityEvidenceError("No frame was decoded.");
          for(const f of sampled)if(f.sourceFrame<shot.inFrame||shot.outFrame===null||f.sourceFrame>=shot.outFrame||f.runId!==shot.runId||f.artifactSha256!==shot.artifactSha256||f.shotId!==shot.shotId)throw new DirectorQualityEvidenceError("Decoded frame was outside the source-bound retained cut.");
          frames.push(...sampled);
        } catch(error){unreadable.add(shot.shotId);omissions.push(`Shot ${shot.number}: frame extraction failed: ${errorText(error)}`);notReviewed.push({area:"footage",what:`the footage of Shot ${shot.number}`,reason:"Its frames could not be read."});}
      }
      for(const shot of batch) {
        const sampled=frames.filter(f=>f.shotId===shot.shotId);
        if(!reviewable(shot))continue;
        if(!sampled.length||halted(`shot-${shot.number}`)&&!answeredIds.has(`shot-${shot.number}`)){notRun.push(`shot-${shot.number}`);continue;}
        const shotSources=packet.sources.filter(s=>s.shotId===shot.shotId),allRefs=shotSources.filter(s=>s.kind==="reference"&&s.ref),uniqueRefs=allRefs.filter((r,i,a)=>a.findIndex(v=>v.sha256===r.sha256)===i);
        // Bound accepted ordered location/character images first. The opening remains linked even if
        // it is the fourth distinct image and cannot fit beside five timed samples.
        const refs=uniqueRefs.slice(0,3);
        const relevant=requirements.filter(r=>r.shotIds.includes(shot.shotId)&&(r.quote!==null&&packet.sources.some(source=>source.id===r.sourceId&&(source.kind==="still"||source.sourcePath.endsWith(".executed-prompt")))||refs.some(ref=>ref.id===r.sourceId)));
        const executed=shotSources.filter(source=>source.sourcePath.endsWith(".executed-prompt")),fullSourceIds=new Set(executed.map(source=>source.id));
        const sourceText=shotSources.filter(source=>source.kind==="still"||source.kind==="motion"&&(fullSourceIds.has(source.id)||!executed.some(bound=>bound.text===source.text)));
        const text=fit(`Shot ${shot.number} context`,"shot",Math.min(8,sampled.length+refs.length),limit=>({task:"Compare chronological actual frames with exact instructions and references. Assess identity, accessories, nonhuman construction, performed action/contact, extra objects, environment and framing. Approaching an object does not establish a performed action. Static reference/opening state cannot override a state change explicitly authorized by the executed prompt. Occlusion is uncertain.",shot:{id:shot.shotId,number:shot.number,retainedFrames:[shot.inFrame,shot.outFrame],fps:shot.fps},requirements:compactRequirements(relevant,Math.min(limit,180),fullSourceIds),sourceText:sourceText.map(s=>({id:s.id,authority:fullSourceIds.has(s.id)?"EXECUTED RUN PROMPT":s.kind==="motion"?"CURRENT SHOT MOTION (may be a later edit; not proof the Run received it)":"CURRENT STILL DIRECTION",text:fullSourceIds.has(s.id)?s.text:excerpt(s.text,limit)})),frames:sampled.map(f=>({id:f.id,sourceFrame:f.sourceFrame,sourceSeconds:f.sourceSeconds,movieSeconds:f.movieSeconds})),references:refs.map(s=>({id:s.id,description:excerpt(s.text,Math.min(limit,140))})),cv:{scope:"Existing values describe the WHOLE original Run, not necessarily the retained interval. A sample outside retainedFrames cannot prove a defect in this cut. Unknown sample timing cannot qualify retained action/identity; use only the actual bound retained evidence frames.",values:excerpt(json(shot.existingMeasurements),Math.max(80,Math.min(limit,500)))}}));
        const value=await pass(`shot-${shot.number}`,"shot",text,shotSources,relevant,sampled,[...sampled.map(f=>({id:f.id,ref:f.ref,sha256:f.sha256})),...refs.map(s=>({id:s.id,ref:s.ref!,sha256:s.sha256}))],[shot.shotId]);
        if(value)for(const f of value.findings)finding(f,`shot-${shot.number}`,[shot.shotId]);
      }
      for(let i=Math.max(1,from);i<from+batch.length;i++) {
        const a=packet.shots[i-1],b=packet.shots[i],id=`cut-${a.number}-${b.number}`,left=frames.filter(f=>f.shotId===a.shotId).at(-1),right=frames.find(f=>f.shotId===b.shotId);
        if(!reviewable(a)||!reviewable(b))continue;
        if(!left||!right||halted(id)&&!answeredIds.has(id)){notRun.push(id);continue;}
        const pairRefs=packet.sources.filter(source=>source.kind==="reference"&&source.ref&&(source.shotId===a.shotId||source.shotId===b.shotId));
        for(const source of pairRefs.filter(source=>source.sourcePath.endsWith(".opening")))omissions.push(`Cut ${a.number} to ${b.number}: selected opening source ${source.id} (${source.sourcePath}) was omitted as a separate model reference. The actual retained video endpoint frames and unique approved character/location references are used instead; this pass cannot separately qualify that still-opening comparison.`);
        const refs=pairRefs.filter(source=>!source.sourcePath.endsWith(".opening")).filter((source,index,array)=>array.findIndex(candidate=>candidate.sha256===source.sha256)===index).slice(0,6);
        const reqs=requirements.filter(r=>r.quote!==null&&(r.shotIds.includes(a.shotId)||r.shotIds.includes(b.shotId))&&packet.sources.some(source=>source.id===r.sourceId&&(source.kind==="still"||source.sourcePath.endsWith(".executed-prompt")))||refs.some(source=>source.id===r.sourceId));
        const executed=packet.sources.filter(source=>source.sourcePath.endsWith(".executed-prompt")&&(source.shotId===a.shotId||source.shotId===b.shotId)),fullSourceIds=new Set(executed.map(source=>source.id));
        const context=fit(`Cut ${a.number} to ${b.number} context`,"cut",2+refs.length,limit=>({task:"Compare adjacent retained end/opening pixels against authored sequence. Assess location/geography transition, identity/wardrobe/nonhuman form and action state; separate missing authored bridge from rendering mismatch. Do not invent unseen travel. Two samples cannot establish continuous motion. Static reference/opening state cannot override a state change explicitly authorized by the executed prompt.",left:{shotId:a.shotId,frame:left.id,movieSeconds:left.movieSeconds},right:{shotId:b.shotId,frame:right.id,movieSeconds:right.movieSeconds},references:refs.map(source=>({id:source.id,description:excerpt(source.text,140)})),requirements:compactRequirements(reqs,Math.min(limit,180),fullSourceIds),sourceText:executed.map(source=>({id:source.id,shotId:source.shotId,authority:"EXECUTED RUN PROMPT",text:source.text})),authored:authored.filter(shot=>shot.shotId===a.shotId||shot.shotId===b.shotId).map(shot=>({...shot,sources:shot.sources.filter(source=>!executed.some(bound=>bound.shotId===shot.shotId&&bound.text===source.text)).map(source=>({...source,text:excerpt(source.text,limit)}))}))}));
        const value=await pass(`cut-${a.number}-${b.number}`,"cut",context,packet.sources,reqs,[left,right],[{id:left.id,ref:left.ref,sha256:left.sha256},{id:right.id,ref:right.ref,sha256:right.sha256},...refs.map(source=>({id:source.id,ref:source.ref!,sha256:source.sha256}))],[a.shotId,b.shotId]);
        if(value)for(const f of value.findings)finding(f,`cut-${a.number}-${b.number}`,[a.shotId,b.shotId]);
      }
      }
    }
    if(halt) {
      const unseen=packet.shots.filter(shot=>notRun.includes(`shot-${shot.number}`)).map(shot=>shot.number),reason="The review stopped before it.";
      if(notRun.some(id=>!/^(?:shot|cut)-/.test(id)))notReviewed.push({area:"story-coverage",what:"part of what the story requires of the plan",reason});
      if(unseen.length)notReviewed.push({area:"footage",what:`the footage of ${directorQualityShotList(unseen)}`,reason});
      else if(notRun.some(id=>id.startsWith("cut-")))notReviewed.push({area:"footage",what:"some of the cuts between Shots",reason});
    }
    if(packet.scope==="movie"&&!halt)for(const source of packet.sources.filter(source=>source.kind==="reference"&&source.ref))if(!modelReferenceHashes.has(source.sha256))omissions.push(`${source.sourcePath}: this distinct approved image was not shown in any bounded model pass; it cannot be visually qualified by this review.`);
    const after=await prepare(packet.projectId,packet.scope);
    if(after.sourceSha!==packet.sourceSha)omissions.push("Creative sources, retained cut or selected media changed during this review. This is preserved historical evidence for the original source hash, not a review of the replacement source.");
    const failed=passes.filter(p=>p.status==="failed").length;const uncertain=passes.some(p=>p.status==="inconclusive");
    const stop:DirectorQualityStop|null=halt?{...halt,plannedPasses:passes.length+notRun.length,notRun:notRun.length}:null;
    if(stop)omissions.unshift(readerStopOmission(stop));
    const reviewed:DirectorQualityReview={schema:"director-quality-review-v1",projectId:packet.projectId,requestId:options.requestId,scope:packet.scope,sourceSha:packet.sourceSha,status:stop||failed===passes.length&&failed>0?"failed":failed||uncertain||omissions.length||notReviewed.length||!requirements.length||findings.some(f=>f.classification==="inconclusive")?"inconclusive":"complete",startedAt,completedAt:d.now(),requirements,findings,frames,shots:packet.shots,sources:packet.sources,passes,limitations:[...limitations,...(budgetOmission?["Some full authoritative source text exceeds the bounded local model context; omitted text is not evidence of compliance."]:[])],omissions,notReviewed,artistAcceptance:"not-performed",...(stop?{stopped:stop}:{}),...(continues.length?{continues}:{})};
    const review:DirectorQualityReview={...reviewed,authoredCoverage:{...authoredCoverage,complete:!stop&&!directorQualityNotReviewed(reviewed).some(row=>row.area==="story-coverage")}};
    // A review the reader stopped is not evidence about these Runs, and its source-bound event key would refuse the
    // review that follows it: it stays on its request (lib/director/quality-review-server.ts) and off the receipts.
    // A review that finished an earlier one is a new event, on the Runs it looked at itself; the others hold the earlier one.
    const lookedAt=new Set(passes.flatMap(p=>!earlierPasses.has(p)&&(p.kind==="shot"||p.kind==="cut")?p.shotIds:[]));
    if(!stop)for(const shot of selected.filter(row=>!continues.length||lookedAt.has(row.shotId))) {
      const receipt=d.receipt(shot.runId!);if(!receipt.evidenceEpoch)continue;
      const measurement:GenerationReceiptMeasurement={instrument:{id:INSTRUMENT,version:VERSION},name:"directorQualityReview",value:clean(review),visibilityLimits:clean({limitations:review.limitations,omissions:review.omissions,acceptance:"not-performed"})};
      d.append({runId:shot.runId!,evidenceEpoch:receipt.evidenceEpoch,eventKey:`measurements:director-quality-v1:${packet.sourceSha}${continues.length?`:${options.requestId}`:""}`,link:"measurements",state:"present",payload:{...measurementMetadata(receipt),contractVersion:1,artifactSha256:shot.artifactSha256!,measurements:[...cvMeasurements(receipt),measurement]}});
    }
    return review;
  }
  return {prepare,execute};
}
const engine=createDirectorQualityReviewEngine();
export const prepareDirectorQualityReview=engine.prepare;
export const executeDirectorQualityReview=engine.execute;
