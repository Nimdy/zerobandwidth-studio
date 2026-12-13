import type { AttentionSelection } from "@/lib/lab/prism-attention-selection";
export type { AttentionSelection } from "@/lib/lab/prism-attention-selection";
import { assertAttentionTapProof, type AttentionTapProof } from './prism-attention-tap-proof';
import { sha256Hex, stableJsonSha256 } from '@/lib/comfy/template-parity';
import { parsePictureTextWitness, parseUnboundPictureTextWitness, type PictureTextWitnessResult, type UnboundPictureTextWitnessResult } from '@/lib/lab/prism-picture-text-witness';
import { parseUnboundPictureTextCapture, type UnboundPictureTextCapture } from '@/lib/lab/prism-picture-text-attention';

export const PRISM_ATTENTION_EVENT_PREFIX = 'measurements:prism-attention:v1:';
export const PRISM_ATTENTION_MAX_DESCRIPTOR_BYTES = 2 * 1024 * 1024;
export const PRISM_ATTENTION_MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
export type AttentionStage = 'stage1'|'stage2';
export interface AttentionRuntimePins {
 name:'cockpit-attention-v1'|'cockpit-attention-v2'|'cockpit-attention-v3'|'cockpit-attention-v4';sha256:string;parentPackSha256:string;files:Record<string,string>;
 conditioningSources:Record<string,string>;
}
export interface AttentionRawDescriptor {
 schema:'cockpit-taps/v1';attentionSchema:'cockpit-attention-sidecar/v1';pack:string;
 sidecar:Omit<AttentionRuntimePins,'conditioningSources'>;
 identity:{runId:null;runBinding:'unresolved-until-receipt';promptId:string;samplerNode:string;stage:AttentionStage};
 encoderOrigin:{promptId:string;nodeId:string;promptSha256:string}|null;
 conditioningBinding?:Record<string,unknown>;
 attentionWitness:UnboundPictureTextWitnessResult;
 label:AttentionStage;stream:'picture-text-v1';complete:boolean;files:NonNullable<UnboundPictureTextCapture['artifact']>[];qualification:string;
}
export interface AttentionRawSnapshot {utf8:string;sha256:string;byteLength:number;descriptor:AttentionRawDescriptor}
export interface AttentionAuthority {
 runId:string;promptId:string;packageId:string;revisionId:string;sourceSha256:string;modelManifestSha256:string;
 accepted:{eventId:string;payloadSha256:string};executed:{eventId:string;payloadSha256:string};packageEvent:{eventId:string;payloadSha256:string};
 submittedGraphSha256:string;executedGraphSha256:string;outputSha256:string;
 output:{eventId:string;payloadSha256:string;bindingId:string;artifactId:string;byteLength:number;locator:{filename:string;subfolder:string;type:'output'}};
 stage:AttentionStage;samplerNode:string;encoderNode:string;conditionerNode:string;
 prompt:string;fps:number;selection:AttentionSelection;runtime:AttentionRuntimePins;declarationSha256:string;
}
export interface AttentionObservation {
 contractVersion:1;scope:'prism-picture-text-research';authority:AttentionAuthority;tapProof:AttentionTapProof;
 raw:{utf8:string;sha256:string;byteLength:number};
 projection:PictureTextWitnessResult;
 meaning:'Sparse contextual attention; no dense heatmap, face, identity or causal verdict';
}
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
/** A descriptor this parser refuses; its message is written for the person reading the evidence (P0 #18). */
export class AttentionDescriptorError extends Error { constructor(message:string){super(message);this.name="AttentionDescriptorError";} }
export function attentionNeed(ok:unknown,message:string):asserts ok{if(!ok)throw new AttentionDescriptorError(`Attention descriptor: ${message}`);}
export const attentionSame=(a:unknown,b:unknown)=>stableJsonSha256(a)===stableJsonSha256(b);
const sha=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const int=(v:unknown,min=0,max=Number.MAX_SAFE_INTEGER):v is number=>Number.isSafeInteger(v)&&Number(v)>=min&&Number(v)<=max;
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v);
function keys(v:unknown,required:string[],optional:string[]=[]):asserts v is Record<string,unknown>{const o=object(v);attentionNeed(o&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k)),'unknown or missing fields');}
function finiteTree(v:unknown,depth=0):void{
 attentionNeed(depth<=32,'JSON nesting exceeds bound');
 if(v===null||typeof v==='boolean'||typeof v==='string')return;
 if(typeof v==='number'){attentionNeed(Number.isFinite(v),'nonfinite JSON number');return;}
 if(Array.isArray(v)){attentionNeed(v.length<=16384,'array exceeds bound');for(let i=0;i<v.length;i++){attentionNeed(Object.hasOwn(v,i),'sparse array');finiteTree(v[i],depth+1);}return;}
 const record=object(v);attentionNeed(record,'plain JSON required');for(const child of Object.values(record))finiteTree(child,depth+1);
}
/** JSON.parse semantics plus duplicate-key refusal; raw UTF-8 remains the stored evidence. */
export function parseAttentionJsonBytes(bytes:Uint8Array,max=PRISM_ATTENTION_MAX_DESCRIPTOR_BYTES):{utf8:string;value:unknown}{
 attentionNeed(bytes.byteLength>0&&bytes.byteLength<=max,'JSON byte bound');
 const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);const value:unknown=JSON.parse(utf8);finiteTree(value);
 let at=0;const ws=()=>{while(/\s/.test(utf8[at]??'')&&at<utf8.length)at++;};
 const string=()=>{const start=at++;while(at<utf8.length){const c=utf8[at++];if(c==='\\'){at++;continue;}if(c==='"')return JSON.parse(utf8.slice(start,at)) as string;}throw Error('Unterminated JSON string');};
 const scan=():void=>{ws();const c=utf8[at];if(c==='"'){string();return;}if(c==='{'){at++;ws();const seen=new Set<string>();if(utf8[at]==='}'){at++;return;}for(;;){ws();const k=string();attentionNeed(!seen.has(k),'duplicate JSON key');seen.add(k);ws();at++;scan();ws();if(utf8[at++]==='}')return;}}
  if(c==='['){at++;ws();if(utf8[at]===']'){at++;return;}for(;;){scan();ws();if(utf8[at++]===']')return;}}
  while(at<utf8.length&&!/[\s,\]}]/.test(utf8[at]))at++;
 };scan();ws();attentionNeed(at===utf8.length,'trailing JSON');return{utf8,value};
}
function identity(v:unknown,stage:AttentionStage,extra=false):asserts v is Record<string,unknown>{
 keys(v,['runId','runBinding','promptId','samplerNode','stage'],extra?['passKind']:[]);
 attentionNeed(v.runId===null&&v.runBinding==='unresolved-until-receipt'&&id(v.promptId)&&id(v.samplerNode)&&v.stage===stage&&(!extra||v.passKind==='real'),'raw execution identity must remain unbound');
}
function tensorStamp(v:unknown):void{
 keys(v,['shape','dtype','sha256','device','stride','offset']);
 attentionNeed(Array.isArray(v.shape)&&v.shape.length>0&&v.shape.length<=4&&v.shape.every(n=>int(n,1,131072))&&Array.isArray(v.stride)&&v.stride.length===v.shape.length&&v.stride.every(n=>int(n))&&int(v.offset)&&sha(v.sha256)&&typeof v.device==='string'&&/^(cpu|cuda(?::\d+)?)$/.test(v.device),'invalid conditioner tensor stamp');
 const widths:Record<string,number>={float16:2,bfloat16:2,float32:4,float64:8,int64:8,int32:4,bool:1};
 attentionNeed(typeof v.dtype==='string'&&widths[v.dtype]&&v.shape.reduce((a,b)=>a*Number(b),1)*widths[v.dtype]<=PRISM_ATTENTION_MAX_CAPTURE_BYTES,'conditioner tensor byte bound');
}
function condition(v:unknown,pins:AttentionRuntimePins):void{
 keys(v,['kind'],['schema','promptId','nodeId','sources','frameRate','input','positiveOutput','negative']);
 if(v.kind==='direct-encoder'){keys(v,['kind']);return;}
 keys(v,['kind','schema','promptId','nodeId','sources','frameRate','input','positiveOutput','negative']);
 attentionNeed(v.kind==='observed-ltxv-conditioning'&&v.schema==='cockpit-ltxv-conditioning/v1'&&id(v.promptId)&&id(v.nodeId)&&attentionSame(v.sources,pins.conditioningSources)&&v.negative==='nonmutation checked; no negative token provenance','conditioner provenance differs');
 const fps=v.frameRate;keys(fps,['type','value']);attentionNeed(['int','float'].includes(String(fps.type))&&typeof fps.value==='number'&&Number.isFinite(fps.value)&&fps.value>=0&&fps.value<=1000&&(fps.type!=='int'||Number.isSafeInteger(fps.value)),'invalid observed FPS');
 const snapshots=[v.input,v.positiveOutput];for(const snapshot of snapshots){keys(snapshot,['entries','embedding','metadata']);attentionNeed(snapshot.entries===1,'conditioner entry count');tensorStamp(snapshot.embedding);keys(snapshot.metadata,['unprocessed_ltxav_embeds'],['pooled_output','frame_rate']);attentionNeed(attentionSame(snapshot.metadata.unprocessed_ltxav_embeds,{bool:true}),'unprocessed flag differs');
  const pooled=snapshot.metadata.pooled_output;if(pooled!==undefined&&!attentionSame(pooled,{null:true}))tensorStamp(pooled);
  if(snapshot.metadata.frame_rate!==undefined){keys(snapshot.metadata.frame_rate,['number']);const n=snapshot.metadata.frame_rate.number;attentionNeed(Array.isArray(n)&&n.length===2&&['int','float'].includes(String(n[0]))&&typeof n[1]==='number'&&Number.isFinite(n[1])&&(n[0]!=='int'||Number.isSafeInteger(n[1])),'invalid old FPS stamp');}
 }
 const a=v.input as Record<string,unknown>,z=v.positiveOutput as Record<string,unknown>,am=a.metadata as Record<string,unknown>,zm=z.metadata as Record<string,unknown>;
 attentionNeed(attentionSame(a.embedding,z.embedding)&&attentionSame({...am,frame_rate:{number:[fps.type,fps.value]}},zm),'conditioner changed more than FPS');
}
function closedMapping(value:unknown):void{
 keys(value,['status','tokenizerClass','tokenizerSha256','prompt','promptSha256','leadingPadding','executedTokenIds','tokens','groups','bosColumns','registerColumns','keyRows','connectorWitness']);
 for(const token of value.tokens as unknown[])keys(token,['column','id','startUtf16','endUtf16']);
 for(const group of value.groups as unknown[])keys(group,['text','startUtf16','endUtf16','columns']);
}
function closedStamp(value:unknown):void{keys(value,['shape','dtype','sha256']);}
function closedWitness(r:UnboundPictureTextWitnessResult,pins:AttentionRuntimePins,outer:AttentionRawDescriptor):void{
 keys(r,r.status==='unresolved'?['status','reason','witness']:['status','witness']);
 if(r.status==='unresolved')return;
 const w=r.witness;
 attentionNeed(w.schema===(pins.name==='cockpit-attention-v4'?'cockpit-picture-text-witness/v2':'cockpit-picture-text-witness/v1'),'runtime witness schema differs');
 keys(w,['schema','identity','sources','bridgeSha256','encoder','mapping','connector','grid','preparedContext','callback','modulePath','qualification',...(pins.name==='cockpit-attention-v4'?['targetContext','contextTransform']:[])],['capture']);identity(w.identity,outer.label);
 attentionNeed(attentionSame(w.identity,outer.identity)&&w.bridgeSha256===pins.files['bridge.py'],'witness identity/code differs');
 closedMapping(w.mapping);keys(w.encoder,['rawShape','projectionType','projectionInputShape','output','attentionMask','tokenizerSerializationSha256']);closedStamp(w.encoder.output);closedStamp(w.encoder.attentionMask);
 keys(w.connector,['input','output','processed','originalRows','keyRows','registerCount','meaning']);for(const stamp of[w.connector.input,w.connector.output,w.connector.processed,w.preparedContext])closedStamp(stamp);
 keys(w.grid,['shape','order','patchSize','latentShape','outputRows','coordinates']);closedStamp(w.grid.coordinates);keys(w.callback,['callbackIndex','evaluationIndices']);
 if(w.capture){
  const c=w.capture;keys(c,['schema','status','reason','identity','target','pack','observerSha256','sources','mapping','actual','actualCallbackIndex','artifact','limits']);identity(c.identity,outer.label,true);const {passKind:_pass,...ci}=c.identity;
  attentionNeed(attentionSame(ci,outer.identity)&&c.observerSha256===pins.files['observer.py']&&attentionSame(c.pack,outer.sidecar),'capture identity/code differs');
  keys(c.target,['modulePath','evaluationIndex','callbackIndex','queryGrid','gridOrder','gridWitness','queryRows']);keys(c.limits,['maxBytes','approximation','meaning','qualification']);closedMapping(c.mapping);
  keys(c.actual,['heads','headDim','queryRowsTotal','keyRows','sourceDtype','scale','backend','budgetBytes','copiedBytes','qSha256','kSha256','massSha256','massShape','allMaskedRows','mask']);keys(c.actual.mask,['kind','shape','sha256']);
  const artifact=c.artifact as unknown as Record<string,unknown>;keys(artifact,['name','path','sha256','bytes','tensors']);attentionNeed(artifact.name===`picture-text-${String(c.target.callbackIndex).padStart(3,'0')}`,'artifact name differs');
  for(const tensor of Object.values(artifact.tensors as Record<string,unknown>))keys(tensor,['shape','dtype']);
 }
}
export function parsePrismAttentionRaw(bytes:Uint8Array,pins:AttentionRuntimePins):AttentionRawSnapshot{
 const {utf8,value}=parseAttentionJsonBytes(bytes);keys(value,['schema','attentionSchema','pack','sidecar','identity','encoderOrigin','attentionWitness','label','stream','complete','files','qualification'],['conditioningBinding']);
 attentionNeed(value.schema==='cockpit-taps/v1'&&value.attentionSchema==='cockpit-attention-sidecar/v1'&&['stage1','stage2'].includes(String(value.label))&&value.stream==='picture-text-v1'&&typeof value.complete==='boolean'&&Array.isArray(value.files)&&value.files.length<=1&&typeof value.qualification==='string'&&value.qualification.length<=2000,'unsupported raw descriptor');
 const stage=value.label as AttentionStage;identity(value.identity,stage);const {conditioningSources:_sources,...pack}=pins;
 attentionNeed(value.pack===pins.parentPackSha256&&attentionSame(value.sidecar,pack),'runtime pack differs');
 if(value.encoderOrigin!==null){keys(value.encoderOrigin,['promptId','nodeId','promptSha256']);attentionNeed(value.encoderOrigin.promptId===value.identity.promptId&&id(value.encoderOrigin.nodeId)&&sha(value.encoderOrigin.promptSha256),'encoder origin differs');}
 if(value.conditioningBinding!==undefined)condition(value.conditioningBinding,pins);
 const result=parseUnboundPictureTextWitness(value.attentionWitness,pins.parentPackSha256);const descriptor=structuredClone(value) as unknown as AttentionRawDescriptor;
 closedWitness(result,pins,descriptor);
 if(result.status==='witnessed'){attentionNeed(value.complete===true&&value.encoderOrigin!==null&&value.conditioningBinding!==undefined,'witness lacks completed origin');attentionNeed(attentionSame(value.files,result.witness.capture?[result.witness.capture.artifact]:[]),'capture file count differs');}
 else attentionNeed((value.files as unknown[]).length===0,'unresolved witness cannot claim tensor');
 return{utf8,sha256:sha256Hex(bytes),byteLength:bytes.byteLength,descriptor};
}
/** Only called after immutable receipt authority is reconstructed by its separate owner. */
function projectPrismAttentionRaw(raw:AttentionRawSnapshot,authority:AttentionAuthority,captureBytes:Uint8Array|null,verifyBytes:boolean):Omit<AttentionObservation,'tapProof'>{
 const checked=parsePrismAttentionRaw(new TextEncoder().encode(raw.utf8),authority.runtime);
 attentionNeed(checked.sha256===raw.sha256&&checked.byteLength===raw.byteLength&&attentionSame(checked.descriptor,raw.descriptor),'raw bytes and parsed snapshot differ');
 attentionNeed(authority.runId===authority.promptId,'Run/prompt binding differs');
 const d=checked.descriptor;attentionNeed(d.identity.promptId===authority.promptId&&d.identity.samplerNode===authority.samplerNode&&d.label===authority.stage,'descriptor belongs to another execution');
 if(d.encoderOrigin!==null)attentionNeed(d.encoderOrigin.nodeId===authority.encoderNode&&d.encoderOrigin.promptSha256===sha256Hex(new TextEncoder().encode(authority.prompt)),'descriptor prompt/encoder differs');
 const projection=structuredClone(d.attentionWitness) as unknown as PictureTextWitnessResult;
 if(projection.status==='witnessed'){
  const binding=d.conditioningBinding!;attentionNeed(binding.kind==='observed-ltxv-conditioning'&&binding.nodeId===authority.conditionerNode&&binding.promptId===authority.promptId&&(binding.frameRate as Record<string,unknown>).value===authority.fps,'accepted conditioner/FPS differs');
  const w=projection.witness,c=w.capture;
  const embedding=(binding.input as Record<string,unknown>).embedding as Record<string,unknown>;attentionNeed(attentionSame(w.encoder.output,{shape:embedding.shape,dtype:embedding.dtype,sha256:embedding.sha256}),'conditioner is detached from encoded tensor');
  attentionNeed(w.mapping.prompt===authority.prompt&&attentionSame(w.mapping.groups.map(({text,startUtf16,endUtf16})=>({text,startUtf16,endUtf16})),authority.selection.spans)&&w.modulePath===`transformer_blocks.${authority.selection.blockIndex}.attn2`&&w.callback.callbackIndex===authority.selection.callbackIndex,'accepted attention selection differs');
  attentionNeed(c&&attentionSame(c.target.queryRows,authority.selection.queryRows),'witness has no exact selected sparse capture');
  const rawCapture=d.attentionWitness.status==='witnessed'?d.attentionWitness.witness.capture:null;
  if(verifyBytes){attentionNeed(rawCapture&&captureBytes!==null,'captured bytes must be verified before detached binding');verifyAttentionCaptureBytes(rawCapture,captureBytes);}
  w.identity={runId:authority.runId,promptId:w.identity.promptId,samplerNode:w.identity.samplerNode,stage:w.identity.stage};
  w.capture={...c,identity:{...w.identity,passKind:'real'}};
 }
 const parsed=parsePictureTextWitness(projection,authority.runtime.parentPackSha256);
 return{contractVersion:1,scope:'prism-picture-text-research',authority:structuredClone(authority),raw:{utf8:checked.utf8,sha256:checked.sha256,byteLength:checked.byteLength},projection:parsed,meaning:'Sparse contextual attention; no dense heatmap, face, identity or causal verdict'};
}
/** Admission requires the actual tensor bytes; receipt replay never re-runs inference. */
export function bindPrismAttentionRaw(raw:AttentionRawSnapshot,authority:AttentionAuthority,captureBytes:Uint8Array|null,tapProof:AttentionTapProof):AttentionObservation{assertAttentionTapProof(tapProof,authority,raw.descriptor);return{...projectPrismAttentionRaw(raw,authority,captureBytes,true),tapProof:structuredClone(tapProof)};}
/** Structural read contract; immutable graph/source authority is checked by the history fold. */
export function assertPrismAttentionObservation(value:unknown,runId:string):asserts value is AttentionObservation{
 keys(value,['contractVersion','scope','authority','raw','projection','meaning','tapProof']);
 const a=value.authority;keys(a,['runId','promptId','packageId','revisionId','sourceSha256','modelManifestSha256','accepted','executed','packageEvent','submittedGraphSha256','executedGraphSha256','outputSha256','output','stage','samplerNode','encoderNode','conditionerNode','prompt','fps','selection','runtime','declarationSha256']);
 attentionNeed(value.contractVersion===1&&value.scope==='prism-picture-text-research'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(runId)&&a.runId===runId&&a.promptId===runId&&typeof a.packageId==='string'&&/^[a-z][a-z0-9-]+$/.test(a.packageId)&&typeof a.revisionId==='string'&&a.revisionId.startsWith(`${a.packageId}@sha256:`)&&sha(a.revisionId.slice(a.packageId.length+8)),'measurement Run/package identity differs');
 for(const key of ['sourceSha256','modelManifestSha256','submittedGraphSha256','executedGraphSha256','outputSha256','declarationSha256'])attentionNeed(sha(a[key]),'measurement SHA missing');
 for(const key of ['accepted','executed','packageEvent']){keys(a[key],['eventId','payloadSha256']);attentionNeed(Object.values(a[key] as Record<string,unknown>).every(sha),'receipt event reference differs');}
 keys(a.output,['eventId','payloadSha256','bindingId','artifactId','byteLength','locator']);attentionNeed(sha(a.output.eventId)&&sha(a.output.payloadSha256)&&typeof a.output.bindingId==='string'&&/^output:[a-z][a-z0-9-]*:0$/.test(a.output.bindingId)&&a.output.artifactId===`sha256:${a.outputSha256}`&&int(a.output.byteLength,1),'output artifact reference differs');
 keys(a.output.locator,['filename','subfolder','type']);attentionNeed(a.output.locator.type==='output'&&typeof a.output.locator.filename==='string'&&typeof a.output.locator.subfolder==='string','output locator differs');
 attentionNeed(['stage1','stage2'].includes(String(a.stage))&&id(a.samplerNode)&&id(a.encoderNode)&&id(a.conditionerNode)&&typeof a.prompt==='string'&&a.prompt.length<=32768&&typeof a.fps==='number'&&Number.isFinite(a.fps)&&a.fps>0&&a.fps<=1000,'execution/selection identity differs');
 keys(a.selection,['spans','blockIndex','callbackIndex','queryRows']);attentionNeed(Array.isArray(a.selection.spans)&&a.selection.spans.length>=1&&a.selection.spans.length<=6&&Array.isArray(a.selection.queryRows)&&a.selection.queryRows.length>=1&&a.selection.queryRows.length<=8&&a.selection.queryRows.every(n=>int(n,0,131071))&&new Set(a.selection.queryRows).size===a.selection.queryRows.length&&int(a.selection.blockIndex,0,63)&&int(a.selection.callbackIndex,0,31),'sparse selection differs');
 for(const span of a.selection.spans){keys(span,['text','startUtf16','endUtf16']);attentionNeed(typeof span.text==='string'&&int(span.startUtf16,0,a.prompt.length)&&int(span.endUtf16,1,a.prompt.length)&&span.startUtf16<span.endUtf16&&a.prompt.slice(span.startUtf16,span.endUtf16)===span.text,'selected words differ');}
 keys(a.runtime,['name','sha256','parentPackSha256','files','conditioningSources']);attentionNeed((a.runtime.name==='cockpit-attention-v1'||a.runtime.name==='cockpit-attention-v2'||a.runtime.name==='cockpit-attention-v3'||a.runtime.name==='cockpit-attention-v4')&&sha(a.runtime.sha256)&&sha(a.runtime.parentPackSha256)&&object(a.runtime.files)&&object(a.runtime.conditioningSources)&&Object.values(a.runtime.files as Record<string,unknown>).every(sha)&&Object.values(a.runtime.conditioningSources as Record<string,unknown>).every(sha),'runtime pins differ');
 keys(value.raw,['utf8','sha256','byteLength']);attentionNeed(typeof value.raw.utf8==='string'&&sha(value.raw.sha256)&&int(value.raw.byteLength,1,PRISM_ATTENTION_MAX_DESCRIPTOR_BYTES),'raw evidence identity differs');
 const raw=parsePrismAttentionRaw(new TextEncoder().encode(value.raw.utf8),a.runtime as unknown as AttentionRuntimePins);attentionNeed(raw.sha256===value.raw.sha256&&raw.byteLength===value.raw.byteLength,'stored raw bytes differ');
 assertAttentionTapProof(value.tapProof,a as unknown as AttentionAuthority,raw.descriptor);const {tapProof:_proof,...core}=value;const expected=projectPrismAttentionRaw(raw,a as unknown as AttentionAuthority,null,false);attentionNeed(attentionSame(core,expected),'detached projection differs from original raw bytes');
}
export function isPrismAttentionMeasurementEvent<T extends {link:string;state:string;eventKey:string;runId:string;payload:unknown}>(event:T):event is T & {payload:AttentionObservation}{
 if(event.link!=='measurements'||!event.eventKey.startsWith('measurements:prism-attention:'))return false;
 assertPrismAttentionObservation(event.payload,event.runId);attentionNeed(event.state==='present'&&event.eventKey===prismAttentionEventKey(event.payload),'reserved attention family/version/state differs');return true;
}
export function prismAttentionEventKey(value:Pick<AttentionObservation,'authority'>):string{return`${PRISM_ATTENTION_EVENT_PREFIX}${value.authority.stage}`;}

/** Byte identity and tensor layout only; no attention visualization or inference. */
export function verifyAttentionCaptureBytes(capture:UnboundPictureTextCapture,bytes:Uint8Array):void{
 parseUnboundPictureTextCapture(capture);
 attentionNeed(capture.status==='captured'&&capture.artifact&&capture.actual,'no captured tensor authority');
 const a=capture.actual,artifact=capture.artifact;attentionNeed(bytes.byteLength===artifact.bytes&&bytes.byteLength<=PRISM_ATTENTION_MAX_CAPTURE_BYTES&&sha256Hex(bytes)===artifact.sha256,'capture file identity differs');
 attentionNeed(bytes.byteLength>=8,'short safetensors');const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),size=Number(view.getBigUint64(0,true));attentionNeed(int(size,2,1024*1024)&&8+size<=bytes.length,'tensor header exceeds bound');
 const {value}=parseAttentionJsonBytes(bytes.subarray(8,8+size),1024*1024);attentionNeed(object(value),'tensor header object required');const header=value as Record<string,unknown>;const metadata=header.__metadata__;keys(metadata,['schema','pack','label','stream','attentionCapture']);attentionNeed(metadata.schema==='cockpit-taps/v1'&&metadata.pack===capture.pack.parentPackSha256&&metadata.label===capture.identity.stage&&metadata.stream==='picture-text-v1'&&typeof metadata.attentionCapture==='string','tensor metadata identity differs');
 const embedded=parseAttentionJsonBytes(new TextEncoder().encode(metadata.attentionCapture)).value;attentionNeed(attentionSame(embedded,{...capture,artifact:null}),'embedded capture metadata differs');delete header.__metadata__;const data=bytes.subarray(8+size),expected=artifact.tensors as Record<string,{shape:number[];dtype:string}>;
 attentionNeed(attentionSame(Object.keys(header).sort(),Object.keys(expected).sort()),'tensor names differ');
 const widths:Record<string,number>={F32:4,F64:8,BOOL:1},names:Record<string,string>={F32:'float32',F64:'float64',BOOL:'bool'};
 const ranges=Object.entries(header).map(([name,value])=>{keys(value,['dtype','shape','data_offsets']);attentionNeed(typeof value.dtype==='string'&&widths[value.dtype]&&Array.isArray(value.shape)&&value.shape.every(n=>int(n,1,131072))&&attentionSame(value.shape,expected[name].shape)&&names[value.dtype]===expected[name].dtype&&Array.isArray(value.data_offsets)&&value.data_offsets.length===2&&value.data_offsets.every(n=>int(n,0,data.length)),'tensor shape/dtype/offset differs');const [start,end]=value.data_offsets as number[];attentionNeed(end-start===value.shape.reduce((n,x)=>n*Number(x),1)*widths[value.dtype],'tensor byte range differs');return{name,start,end};}).sort((a,b)=>a.start-b.start);
 let cursor=0;for(const r of ranges){attentionNeed(r.start===cursor,'tensor gap/overlap');cursor=r.end;const expectedSha=r.name==='selected_queries'?a.qSha256:r.name==='all_keys'?a.kSha256:r.name==='selected_mass'?a.massSha256:a.mask.sha256;attentionNeed(sha256Hex(data.subarray(r.start,r.end))===expectedSha,'tensor content hash differs');}attentionNeed(cursor===data.length,'trailing tensor bytes');
 const tensorView=(name:string)=>{const range=ranges.find(r=>r.name===name)!;return new DataView(data.buffer,data.byteOffset+range.start,range.end-range.start);};
 for(const name of ['selected_queries','all_keys']){const tensor=tensorView(name);for(let i=0;i<tensor.byteLength;i+=4)attentionNeed(Number.isFinite(tensor.getFloat32(i,true)),'nonfinite captured q/k');}
 const mass=tensorView('selected_mass'),groups=capture.mapping.status==='resolved'?capture.mapping.groups.length+2:0;
 let allMaskedRows=0;for(let offset=0;offset<mass.byteLength;offset+=8*groups){let missing=0;for(let column=0;column<groups;column++){const value=mass.getFloat64(offset+8*column,true);if(Number.isNaN(value))missing++;else attentionNeed(Number.isFinite(value)&&value>=-1e-12&&value<=1+1e-12,'invalid attention mass');}attentionNeed(missing===0||missing===groups,'partial unknown attention row');if(missing===groups)allMaskedRows++;}
 attentionNeed(allMaskedRows===a.allMaskedRows&&(a.mask.kind!=='none'||allMaskedRows===0),'unknown attention rows differ; they cannot become zero mass');
 if(a.mask.kind!=='none'){const mask=tensorView('mask');for(let i=0;i<mask.byteLength;i+=a.mask.kind==='boolean-allow'?1:8){const value=a.mask.kind==='boolean-allow'?mask.getUint8(i):mask.getFloat64(i,true);attentionNeed(a.mask.kind==='boolean-allow'?(value===0||value===1):(Number.isFinite(value)||value===-Infinity),'invalid captured mask');}}

 const h=a.heads,d=a.headDim,q=capture.target.queryRows.length,k=a.keyRows,g=capture.mapping.status==='resolved'?capture.mapping.groups.length+2:0,qc=Math.min(q,32),kc=Math.min(k,64);
 const budget=2*1024*1024+12*h*d*(q+k)+12*h*q*k+16*h*q*g+8*h*(qc*d+kc*d+8*qc*kc+6*qc*(g+1));attentionNeed(a.budgetBytes===budget&&budget<=PRISM_ATTENTION_MAX_CAPTURE_BYTES,'capture budget differs');
}
