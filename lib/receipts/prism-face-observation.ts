import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { parseFaceMeasurements, type FaceMeasurements } from "@/lib/server/face-measurements";
import { parseEarlyFaceObservationPolicy, type EarlyFaceObservationPolicy } from "@/lib/lab/lab-early-face-policy";
import type { TinyCpuPreview } from "@/lib/lab/lab-prism-tiny-decoder-server";
import type { JsonValue } from "@/lib/receipts/types";

export const PRISM_FACE_EVENT_PREFIX = "measurements:prism-face:v1:";
export interface PrismFaceAuthority {
  runId: string; sourceSha256: string; policySha256: string; policy: EarlyFaceObservationPolicy;
  acceptedEventId: string; acceptedPayloadSha256: string; promptId: string; submittedGraphSha256: string;
  packageId: string; revisionId: string; modelManifestSha256: string;
}
export type PrismTinyFacts = Omit<TinyCpuPreview, "frames"> & { frames: { frame: number; sha256: string; byteLength: number }[] };
export interface PrismFaceRecord {
  contractVersion: 1; scope: "prism-early-face"; authority: PrismFaceAuthority;
  callbackIndex: 1 | 2; samplerStep: 2 | 3; stage: "stage1";
  attempt: { token: string; workerGeneration: number; startedAt: string | null; completedAt: string };
  tap: { sha256: string; indexSha256: string; packSha256: string } | null;
  status: "measured" | "unavailable" | "cancelled"; reason: string | null;
  tiny: PrismTinyFacts | null; faces: FaceMeasurements | null;
}
export interface PrismFaceBundleManifest {
  version: 1; recordSha256: string;
  images: { frame: 0 | 60 | 120; sha256: string; byteLength: number }[];
}
export interface PrismFaceObservation extends PrismFaceRecord {
  bundle: { manifestSha256: string; manifest: PrismFaceBundleManifest } | null;
}
const object = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const sha = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const date = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const same = (a: unknown,b: unknown) => stableJsonSha256(a as JsonValue) === stableJsonSha256(b as JsonValue);
function fail(): never { throw new Error("Early face observation has invalid frozen provenance, measurements or bundle identity."); }
function keys(row: Record<string,unknown> | null,names: string[]): asserts row is Record<string,unknown> {
  if (!row || Object.keys(row).sort().join("|") !== [...names].sort().join("|")) fail();
}
export function prismFaceRecordSha256(record: PrismFaceRecord): string { return stableJsonSha256(record as unknown as JsonValue); }
export function prismFaceEventKey(value: Pick<PrismFaceObservation,"authority"|"callbackIndex">): string {
  return `${PRISM_FACE_EVENT_PREFIX}${value.authority.policySha256}:stage1:${value.callbackIndex}`;
}
export function assertPrismFaceObservation(value: unknown,runId: string): asserts value is PrismFaceObservation {
  const row=object(value);keys(row,["contractVersion","scope","authority","callbackIndex","samplerStep","stage","attempt","tap","status","reason","tiny","faces","bundle"]);
  const authority=object(row.authority),attempt=object(row.attempt);keys(authority,["runId","sourceSha256","policySha256","policy","acceptedEventId","acceptedPayloadSha256","promptId","submittedGraphSha256","packageId","revisionId","modelManifestSha256"]);
  keys(attempt,["token","workerGeneration","startedAt","completedAt"]);
  if(row.contractVersion!==1||row.scope!=="prism-early-face"||authority.runId!==runId||!uuid(runId)||authority.promptId!==runId||![1,2].includes(row.callbackIndex as number)||row.samplerStep!==Number(row.callbackIndex)+1||row.stage!=="stage1"
    ||!uuid(attempt.token)||!Number.isSafeInteger(attempt.workerGeneration)||Number(attempt.workerGeneration)<0||!date(attempt.completedAt)||(attempt.startedAt!==null&&(!date(attempt.startedAt)||Date.parse(attempt.startedAt)>Date.parse(attempt.completedAt))))fail();
  for(const key of ["sourceSha256","policySha256","acceptedEventId","acceptedPayloadSha256","submittedGraphSha256","modelManifestSha256"])if(!sha(authority[key]))fail();
  if(typeof authority.packageId!=="string"||!/^[a-z][a-z0-9-]+$/.test(authority.packageId)||typeof authority.revisionId!=="string"||!authority.revisionId.startsWith(`${authority.packageId}@sha256:`)||!sha(authority.revisionId.slice(`${authority.packageId}@sha256:`.length)))fail();
  const policy=parseEarlyFaceObservationPolicy(authority.policy);if(!same(policy,authority.policy)||stableJsonSha256(policy as unknown as JsonValue)!==authority.policySha256)fail();
  if(!["measured","unavailable","cancelled"].includes(String(row.status))||(row.status==="measured"?row.reason!==null:typeof row.reason!=="string"||!row.reason.length||row.reason.length>2000))fail();
  if(row.tap!==null){const tap=object(row.tap);keys(tap,["sha256","indexSha256","packSha256"]);if(!Object.values(tap).every(sha)||attempt.startedAt===null)fail();}
  if(row.tiny===null){if(row.faces!==null||row.bundle!==null||row.status==="measured")fail();return;}
  const tiny=object(row.tiny),tap=object(row.tap);if(!tiny||!tap||!Array.isArray(tiny.frames)||tiny.frames.length!==3)fail();
  keys(tiny,["version","kind","source","manifestSha256","weightsSha256","architecture","runtime","latentShape","decodedShape","temporal","seconds","frames"]);
  const source=object(tiny.source),runtime=object(tiny.runtime);
  keys(runtime,["device","dtype","python","torch","machine","intraOpThreads","interOpThreads","cudaVisibleDevices","requestedNiceness","observedNiceness"]);
  if(!source||tiny.version!==1||tiny.kind!=="tiny-cpu-approximate"||tiny.manifestSha256!==policy.tiny.manifestSha256||tiny.weightsSha256!==policy.tiny.weightsSha256||tiny.architecture!=="taeltx2_3"
    ||!same(tiny.latentShape,policy.latentShape)||!same(tiny.decodedShape,policy.decodedShape)||tiny.temporal!=="full-causal-sequence-trim-first-7"||typeof tiny.seconds!=="number"||!Number.isFinite(tiny.seconds)||tiny.seconds<0
    ||!same(source,{version:1,kind:"verified-prism-stage1-x0",runId,promptId:runId,callbackIndex:row.callbackIndex,requestedNiceness:10,sha256:tap.sha256,packSha256:tap.packSha256,indexSha256:tap.indexSha256})
    ||runtime.device!=="cpu"||runtime.dtype!=="float32"||runtime.cudaVisibleDevices!==""||runtime.intraOpThreads!==2||runtime.interOpThreads!==1||runtime.requestedNiceness!==10||(runtime.observedNiceness!==null&&!Number.isSafeInteger(runtime.observedNiceness))
    ||![runtime.python,runtime.torch,runtime.machine].every(v=>typeof v==="string"&&v.length>0&&v.length<=128))fail();
  const frames=Array.from(tiny.frames).map((value,index)=>{const frame=object(value);keys(frame,["frame","sha256","byteLength"]);if(frame.frame!==[0,60,120][index]||!sha(frame.sha256)||!Number.isSafeInteger(frame.byteLength)||Number(frame.byteLength)<33||Number(frame.byteLength)>2*1024*1024)fail();return frame;});
  if(row.faces!==null){
    const expectedSource={kind:"verified-prism-stage1-tiny",runId,promptId:runId,packageId:authority.packageId,revisionId:authority.revisionId,submittedGraphSha256:authority.submittedGraphSha256,callbackIndex:row.callbackIndex,samplerStep:row.samplerStep,tensorSha256:tap.sha256,packSha256:tap.packSha256,indexSha256:tap.indexSha256,tinyManifestSha256:tiny.manifestSha256,tinyWeightsSha256:tiny.weightsSha256,tinyRuntime:runtime,temporal:tiny.temporal};
    const measured=parseFaceMeasurements(row.faces,{version:1,kind:"bounded-cpu-face-input",codeSha256:policy.face.codeSha256,source:expectedSource as never,frames:frames.map(f=>({frame:f.frame as 0|60|120,sha256:f.sha256 as string,png:""}))});
    if(measured.frames.some(frame=>frame.width!==policy.decodedShape[4]||frame.height!==policy.decodedShape[3]))fail();
    if(measured.instrument.status==="available"&&!same(measured.instrument.models,policy.face.models))fail();
    if(row.status==="measured"&&(measured.instrument.status!=="available"||measured.frames.some(frame=>frame.status!=="measured")))fail();
  }else if(row.status==="measured")fail();
  // Facts can survive an unavailable/evicted cache, but a bundle claim must bind the entire record exactly.
  if(row.bundle!==null){const bundle=object(row.bundle);keys(bundle,["manifestSha256","manifest"]);const manifest=object(bundle.manifest);keys(manifest,["version","recordSha256","images"]);
    const {bundle:_omit,...record}=row;
    if(manifest.version!==1||!sha(bundle.manifestSha256)||stableJsonSha256(manifest as JsonValue)!==bundle.manifestSha256||manifest.recordSha256!==stableJsonSha256(record as JsonValue)||!same(manifest.images,frames))fail();
  }
}

/** No current model/hardware lookup: reconstruct only this immutable receipt's authority. */
export function prismFaceAuthorityFromReceipt(history: readonly {
  eventKey:string;link:string;state:string;runId:string;payload:unknown;eventId?:string;payloadSha256?:string;
}[],run:{id:string;promptId:string|null}):PrismFaceAuthority {
 const packages=history.filter(e=>e.eventKey==="initial:workflow-package"&&e.link==="workflow-package"&&e.state==="present"&&e.runId===run.id);
 const accepted=history.filter(e=>e.eventKey==="submitted-graph:accepted"&&e.link==="submitted-graph"&&e.state==="present"&&e.runId===run.id);
 if(packages.length!==1||accepted.length!==1||run.promptId!==run.id)fail();
 const pack=object(packages[0].payload),submit=object(accepted[0].payload),resource=object(pack?.resource),source=object(resource?.sourceSnapshot),manifest=object(pack?.modelManifest);
 if(!pack||!submit||!resource||!source||!manifest||resource.type!=="lab-run"||resource.id!==run.id||source.version!==2||source.kind!=="lab-run"||source.runId!==run.id||!sha(resource.sourceSha256)||stableJsonSha256(source as JsonValue)!==resource.sourceSha256
   ||source.packageId!==pack.packageId||source.expectedRevision!==pack.revisionId||!sha(manifest.manifestSha256)||submit.promptId!==run.id||!sha(submit.graphSha256)||!object(submit.graph)||stableJsonSha256(submit.graph as JsonValue)!==submit.graphSha256
   ||!sha(accepted[0].eventId)||!sha(accepted[0].payloadSha256)||stableJsonSha256(submit as JsonValue)!==accepted[0].payloadSha256)fail();
 const graph=object(submit.graph)!,sampler=object(graph['1023']),tap=object(graph['1201']),guider=object(graph['1022']);
 const samplerInputs=object(sampler?.inputs),tapInputs=object(tap?.inputs),guiderInputs=object(guider?.inputs);
 if(sampler?.class_type!=="SamplerCustomAdvanced"||tap?.class_type!=="CockpitLatentTap"||tapInputs?.label!=="stage1"||!same(samplerInputs?.guider,["1201",0])||!same(tapInputs?.guider,["1022",0])
   ||guider?.class_type!=="CockpitObservingGuider"||guiderInputs?.label!=="stage1"||guiderInputs?.real_pass!=="alone"||guiderInputs?.cfg!==1)fail();
 const policy=parseEarlyFaceObservationPolicy(source.earlyFaceObservation);
 const authority:PrismFaceAuthority={runId:run.id,sourceSha256:resource.sourceSha256,policySha256:stableJsonSha256(policy as unknown as JsonValue),policy,acceptedEventId:accepted[0].eventId!,acceptedPayloadSha256:accepted[0].payloadSha256!,promptId:run.id,submittedGraphSha256:submit.graphSha256,packageId:String(pack.packageId),revisionId:String(pack.revisionId),modelManifestSha256:manifest.manifestSha256};
 return authority;
}
export function isPrismFaceMeasurementEvent<T extends {link:string;state:string;eventKey:string;runId:string;payload:unknown}>(event:T):event is T&{payload:PrismFaceObservation}{
 if(event.link!=="measurements"||!event.eventKey.startsWith("measurements:prism-face:"))return false;
 assertPrismFaceObservation(event.payload,event.runId);if(event.state!=="present"||event.eventKey!==prismFaceEventKey(event.payload))fail();return true;
}
export function foldPrismFaceObservations(history:Parameters<typeof prismFaceAuthorityFromReceipt>[0],run:Parameters<typeof prismFaceAuthorityFromReceipt>[1]):PrismFaceObservation[]{
 const found:PrismFaceObservation[]=[];let authority:PrismFaceAuthority|null=null;const callbacks=new Set<number>();const attempts=new Set<string>();
 for(const event of history){if(!isPrismFaceMeasurementEvent(event))continue;authority??=prismFaceAuthorityFromReceipt(history,run);
  if(!same(event.payload.authority,authority)||callbacks.has(event.payload.callbackIndex)||attempts.has(event.payload.attempt.token))fail();callbacks.add(event.payload.callbackIndex);attempts.add(event.payload.attempt.token);found.push(event.payload);
 }
 return found;
}
