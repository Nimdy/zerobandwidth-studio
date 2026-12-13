import { parsePictureTextCapture, parseUnboundPictureTextCapture, parsePictureTextMapping, PICTURE_TEXT_PARENT_PACK_COMFY_V034, PICTURE_TEXT_PARENT_PACK_COMFY_V045, type PictureTextCapture, type PictureTextMapping, type UnboundPictureTextCapture } from '@/lib/lab/prism-picture-text-attention';

/** Private research lineage. Parsing verifies consistency, not a live execution or GPU parity. */
export const PICTURE_TEXT_WITNESS_SCHEMA = 'cockpit-picture-text-witness/v1' as const;
export const PICTURE_TEXT_WITNESS_V2_SCHEMA = 'cockpit-picture-text-witness/v2' as const;
export const PICTURE_TEXT_TOKENIZER_SERIALIZATION_SHA256 = 'bca34862f49c6a63155300a313b0d3f901ad1c16d619d19c2677ba963449085d';
type Stamp = {shape: number[]; dtype: string; sha256: string};
export interface PictureTextWitnessV1 {
 schema: typeof PICTURE_TEXT_WITNESS_SCHEMA;
 identity: {runId: string; promptId: string; samplerNode: string; stage: 'stage1'|'stage2'};
 sources: Record<string,string>; bridgeSha256: string;
 encoder: {rawShape: number[]; attentionMask: Stamp; projectionInputShape: number[]; projectionType: 'single_linear'|'dual_linear'; output: Stamp; tokenizerSerializationSha256: string};
 mapping: PictureTextMapping;
 connector: {input: Stamp; output: Stamp; processed: Stamp; originalRows: number; keyRows: number; registerCount: number; meaning: string};
 grid: {shape: number[]; order: 't-y-x'; latentShape: number[]; patchSize: number[]; coordinates: Stamp; outputRows: number};
 preparedContext: Stamp; callback: {callbackIndex: number; evaluationIndices: [number]}; modulePath: string;
 qualification: string; capture?: PictureTextCapture;
}
/** Observed selected-block ADaLN. Stamps attest recorded operands, not a replay of tensor arithmetic. */
export interface PictureTextContextTransform {
 kind:'ltx-cross-attention-adaln/v1';
 owner:{className:'BasicAVTransformerBlock';method:'_apply_text_cross_attention';sourcePath:'comfy/ldm/lightricks/av_model.py';sourceSha256:string};
 formula:{symbol:'apply_cross_attention_adaln';sourcePath:'comfy/ldm/lightricks/model.py';sourceSha256:string};
 modulePath:string;evaluationIndex:number;calls:1;rowOrder:'unchanged';
 input:Stamp;promptScaleShiftTable:Stamp;promptTimestep:Stamp;output:Stamp;
}
export interface PictureTextWitnessV2 extends Omit<PictureTextWitnessV1,'schema'> {
 schema:typeof PICTURE_TEXT_WITNESS_V2_SCHEMA;
 targetContext:Stamp;contextTransform:PictureTextContextTransform;
}
export type PictureTextWitness=PictureTextWitnessV1|PictureTextWitnessV2;
export type PictureTextWitnessResult = {status:'witnessed'; witness: PictureTextWitness} | {status:'unresolved'; reason:string; witness:null};
const object = (v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
function need(v:unknown,m:string):asserts v {if(!v)throw new Error(m);}
const int=(v:unknown,min=0,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(v)&&(v as number)>=min&&(v as number)<=max;
const sha=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function shape(v:unknown,n:number,max=131072):number[]{need(Array.isArray(v)&&v.length===n&&v.every(x=>int(x,1,max)),'Invalid witnessed tensor shape');return v as number[];}
function stamp(v:unknown,n:number):Stamp {
 const o=object(v);need(o&&sha(o.sha256)&&typeof o.dtype==='string','Missing witnessed tensor identity');
 const sizes:Record<string,number>={bool:1,int64:8,int32:4,float16:2,bfloat16:2,float32:4,float64:8};
 const dimensions=shape(o.shape,n);need(sizes[o.dtype]&&dimensions.reduce((a,b)=>a*b,1)*sizes[o.dtype]<=16*1024*1024,'Witness tensor exceeds metadata/copy bound');
 return o as Stamp;
}
function exactKeys(value:unknown,required:readonly string[],optional:readonly string[]=[]):asserts value is Record<string,unknown>{
 const o=object(value);need(o&&required.every(k=>Object.hasOwn(o,k))&&Object.keys(o).every(k=>required.includes(k)||optional.includes(k)),'Unknown or missing V2 witness fields');
}
function exactStamp(value:unknown,n:number):Stamp{exactKeys(value,['shape','dtype','sha256']);const result=stamp(value,n);need(Array.from({length:result.shape.length},(_,i)=>Object.hasOwn(result.shape,i)).every(Boolean),'Sparse transform shape');return result;}
function equalStamp(a:Stamp,b:Stamp){return same(a.shape,b.shape)&&a.dtype===b.dtype&&a.sha256===b.sha256;}
function contextTransform(w:Record<string,unknown>,prepared:Stamp,keyRows:number,cb:Record<string,unknown>,pins:Readonly<Record<string,string>>):void {
 exactKeys(w,['schema','identity','sources','bridgeSha256','encoder','mapping','connector','grid','preparedContext','callback','modulePath','qualification','targetContext','contextTransform'],['capture']);
 const tr=w.contextTransform;exactKeys(tr,['kind','owner','formula','modulePath','evaluationIndex','calls','rowOrder','input','promptScaleShiftTable','promptTimestep','output']);
 exactKeys(tr.owner,['className','method','sourcePath','sourceSha256']);exactKeys(tr.formula,['symbol','sourcePath','sourceSha256']);
 need(tr.kind==='ltx-cross-attention-adaln/v1'&&tr.calls===1&&tr.rowOrder==='unchanged'&&tr.modulePath===w.modulePath&&tr.evaluationIndex===(cb.evaluationIndices as number[])[0],'ADaLN owner/target/evaluation differs');
 need(tr.owner.className==='BasicAVTransformerBlock'&&tr.owner.method==='_apply_text_cross_attention'&&tr.owner.sourcePath==='comfy/ldm/lightricks/av_model.py'&&tr.owner.sourceSha256===pins[tr.owner.sourcePath],'ADaLN owner source differs');
 need(tr.formula.symbol==='apply_cross_attention_adaln'&&tr.formula.sourcePath==='comfy/ldm/lightricks/model.py'&&tr.formula.sourceSha256===pins[tr.formula.sourcePath],'ADaLN formula source differs');
 const target=exactStamp(w.targetContext,3),input=exactStamp(tr.input,3),output=exactStamp(tr.output,3),table=exactStamp(tr.promptScaleShiftTable,2),timestep=exactStamp(tr.promptTimestep,3);
 need(equalStamp(input,prepared)&&equalStamp(output,target),'Prepared/target transform stamps disagree');
 need(same(input.shape,[1,keyRows,input.shape[2]])&&same(target.shape,input.shape)&&target.dtype===input.dtype&&same(table.shape,[2,input.shape[2]])&&same(timestep.shape,[1,1,2*input.shape[2]]),'ADaLN changes rows, features or supported broadcast');
 need([input,target,table,timestep].every(v=>['float16','bfloat16','float32'].includes(v.dtype)),'ADaLN operand dtype differs');
}
function readPictureTextWitness(value:unknown,unbound:boolean,parentPackSha256:string|null):PictureTextWitnessResult {
 const result=object(value);need(result,'Missing witness result');
 if(result.status==='unresolved'){need(typeof result.reason==='string'&&result.reason.length>0&&result.witness===null,'Unknown provenance cannot claim a witness');return structuredClone(value) as PictureTextWitnessResult;}
 need(result.status==='witnessed','Unknown witness state');const w=object(result.witness);need(w&&(w.schema===PICTURE_TEXT_WITNESS_SCHEMA||w.schema===PICTURE_TEXT_WITNESS_V2_SCHEMA),'Unknown witness schema');
 const identity=object(w.identity),sources=object(w.sources);
 need(identity&&[identity.promptId,identity.samplerNode].every(x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(x))&&(unbound ? identity.runId===null && identity.runBinding==='unresolved-until-receipt' : typeof identity.runId==='string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(identity.runId))&&['stage1','stage2'].includes(identity.stage as string),'Missing Run/prompt/node/stage authority');
 const pins=pictureTextBridgeSourcePins(parentPackSha256);
 need(sources&&same(Object.keys(sources).sort(),Object.keys(pins).sort())&&Object.entries(pins).every(([p,h])=>sources[p]===h)&&sha(w.bridgeSha256),'Bridge source pins differ');
 const m=parsePictureTextMapping(w.mapping);need(m.connectorWitness==='executed-position-preserved','Synthetic positional assertion is not an executed chain');
 const e=object(w.encoder),c=object(w.connector),g=object(w.grid),cb=object(w.callback);
 need(e&&c&&g&&cb,'Incomplete encoder/connector/grid/callback chain');
 need(e.tokenizerSerializationSha256===PICTURE_TEXT_TOKENIZER_SERIALIZATION_SHA256,'Actual tokenizer configuration differs');
 const raw=shape(e.rawShape,4),mask=stamp(e.attentionMask,2),encoded=stamp(e.output,3),rows=m.executedTokenIds.length;
 need(raw[0]===1&&raw[2]===m.leadingPadding+rows&&same(mask.shape,[1,raw[2]])&&encoded.shape[0]===1&&encoded.shape[1]===rows,'Encoder padding/row lineage differs');
 if(e.projectionType==='dual_linear')need(same(e.projectionInputShape,[1,raw[1],rows,raw[3]]),'Dual projection row axis differs');
 else {need(e.projectionType==='single_linear'&&same(e.projectionInputShape,[1,rows,raw[1]*raw[3]]),'Single projection row axis differs');}
 const ci=stamp(c.input,3),co=stamp(c.output,3),cp=stamp(c.processed,3),prepared=stamp(w.preparedContext,3);
 need(c.originalRows===rows&&c.keyRows===m.keyRows&&int(c.registerCount,1,4096)&&Math.ceil(Math.max(1024,rows)/(c.registerCount as number))*(c.registerCount as number)===m.keyRows,'Connector register expansion differs');
 need(same(ci.shape.slice(0,2),[1,rows])&&same(co.shape.slice(0,2),[1,m.keyRows])&&same(cp.shape.slice(0,2),[1,m.keyRows])&&same(prepared.shape.slice(0,2),[1,m.keyRows]),'Connector/prepared context row lineage differs');
 need(typeof c.meaning==='string'&&c.meaning.length>0,'Contextual interpretation absent');
 const grid=shape(g.shape,3),latent=shape(g.latentShape,5),coords=stamp(g.coordinates,4),total=grid.reduce((a,b)=>a*b,1);
 need(total<=131072&&g.order==='t-y-x'&&same(g.patchSize,[1,1,1])&&latent[0]===1&&same(latent.slice(2),grid)&&g.outputRows===total&&same(coords.shape,[1,3,total,2])&&coords.dtype==='int64','Actual query grid witness differs');
 need(int(cb.callbackIndex)&&Array.isArray(cb.evaluationIndices)&&cb.evaluationIndices.length===1&&int(cb.evaluationIndices[0]),'Callback does not identify exactly one actual evaluation');
 need(typeof w.modulePath==='string'&&/^transformer_blocks\.\d+\.attn2$/.test(w.modulePath)&&typeof w.qualification==='string'&&w.qualification.length>0,'Explicit target/qualification absent');
 if(w.schema===PICTURE_TEXT_WITNESS_V2_SCHEMA)contextTransform(w,prepared,m.keyRows,cb,pins);
 if(w.capture!==undefined){
  const capture=unbound?parseUnboundPictureTextCapture(w.capture):parsePictureTextCapture(w.capture);
  need((capture.pack.parentPackSha256??PICTURE_TEXT_PARENT_PACK_COMFY_V034)===(parentPackSha256??PICTURE_TEXT_PARENT_PACK_COMFY_V034),'Capture and witness belong to different cockpit-taps generations');
  need(capture.status==='captured'&&capture.identity.runId===identity.runId&&capture.identity.promptId===identity.promptId&&capture.identity.samplerNode===identity.samplerNode&&capture.identity.stage===identity.stage,'Capture belongs to another execution');
  if(w.schema===PICTURE_TEXT_WITNESS_V2_SCHEMA)need(capture.actual?.sourceDtype===(w.targetContext as Stamp).dtype,'Target context and captured Q/K dtype differ');
  need(same(capture.mapping,m)&&capture.target.modulePath===w.modulePath&&capture.target.gridWitness==='executed-patchifier'&&same(capture.target.queryGrid,grid)&&capture.actualCallbackIndex===cb.callbackIndex&&capture.target.evaluationIndex===cb.evaluationIndices[0],'Capture disagrees with closed provenance chain');
 }
 return structuredClone(value) as PictureTextWitnessResult;
}

type UnboundWitness<W extends PictureTextWitness> = W extends PictureTextWitness ? Omit<W, "identity"|"capture"> & {
 identity: Omit<W["identity"],"runId"> & {runId:null;runBinding:"unresolved-until-receipt"};
 capture?: UnboundPictureTextCapture;
} : never;
export type UnboundPictureTextWitness = UnboundWitness<PictureTextWitness>;
export type UnboundPictureTextWitnessResult = {status:"witnessed";witness:UnboundPictureTextWitness}|{status:"unresolved";reason:string;witness:null};
/** `parentPackSha256` is the cockpit-taps pack the sidecar ran under (the declared runtime's); null keeps the historical v0.34.0 table. */
export function parsePictureTextWitness(value:unknown,parentPackSha256:string|null=null):PictureTextWitnessResult{return readPictureTextWitness(value,false,parentPackSha256);}
export function parseUnboundPictureTextWitness(value:unknown,parentPackSha256:string|null=null):UnboundPictureTextWitnessResult{return readPictureTextWitness(value,true,parentPackSha256) as unknown as UnboundPictureTextWitnessResult;}

/** No prompt, token IDs, chosen spans or private tensors in this summary. */
export function pictureTextWitnessSummary(value:unknown){
 const r=parsePictureTextWitness(value);if(r.status==='unresolved')return r;
 return {status:r.status,identity:r.witness.identity,callback:r.witness.callback,grid:r.witness.grid.shape,modulePath:r.witness.modulePath,qualification:'unqualified research witness',meaning:'Attention to contextual row positions; not a word-isolation, identity, or causal verdict'};
}

/** The ComfyUI v0.34.0 sources the bridge pinned under cockpit-taps 3cb2c28a. Historical: never edited. */
export const PICTURE_TEXT_BRIDGE_SOURCE_PINS:Readonly<Record<string,string>>=Object.freeze({
  "comfy/ldm/lightricks/av_model.py": "3c3aeb34dea40e333f77bf30e29b5d7ed0ff04ebb7cd2eba1f22903597d7c0f2",
  "comfy/ldm/lightricks/embeddings_connector.py": "5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af",
  "comfy/ldm/lightricks/model.py": "f0292be2a39491d411ad3cf4b58cebd87e62bf2568aafa35814b954828733718",
  "comfy/ldm/lightricks/symmetric_patchifier.py": "e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633",
  "comfy/ldm/modules/attention.py": "e427364dbbca564ae04b035d31363b609b8239bf19a99fb7bec0fccf878880ce",
  "comfy/text_encoders/lt.py": "3dafb59e756cd9d4c51614d7f476de92348ac2ef308c1249f8e1c6f76a12f871",
  "comfy/sd1_clip.py": "cada45bf2cd1e2e20d24a46b959d86fc9f5529953456bb21471735f036e2dc70",
  "comfy/text_encoders/gemma4.py": "cdf42ff35f93a9a651ec4dcb2d6377abfef2825513a047a0d40c4c889ba9228a",
  "comfy/model_base.py": "8a66ec5d6e441303f4a3c22b40d9c4f0d94e2edcdc97d073d1b1cea04c9f3de9",
  "comfy/samplers.py": "a768a33b296c08055925f176e60e004a6f33fa95ecee3df6dd5583dccbc87a88",
  "comfy/k_diffusion/sampling.py": "c9ded1a8a86a8b28325f9f47fbf5ea0a8a13b03016cc03634cbb939c4a352c39",
  "comfy/sd.py": "35ce040db161945c4a3f41bc435c30922b3bad7143f996896fbe5293c99d4f31"
});

/** The ComfyUI v0.45.0 sources the bridge pins under cockpit-taps d51515ad (comfy-nodes/cockpit-attention-v<N>/bridge.py BRIDGE_PINNED_SOURCES, PR #110). */
export const PICTURE_TEXT_BRIDGE_SOURCE_PINS_COMFY_V045:Readonly<Record<string,string>>=Object.freeze({
  "comfy/ldm/lightricks/av_model.py": "6582ee5c9fe1119b0dfa85a7c5e4f6d94a899f3b551b1886546fd787c3799e7d",
  "comfy/ldm/lightricks/embeddings_connector.py": "5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af",
  "comfy/ldm/lightricks/model.py": "61e18e08ea83cc098973d7e957ae9088f95a34e600ae27b2c4b36ab587de6b69",
  "comfy/ldm/lightricks/symmetric_patchifier.py": "e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633",
  "comfy/ldm/modules/attention.py": "2e688c4c96ba10915c7ca847ea692faea3be4b9c2605d74d785b7abb23ee2502",
  "comfy/text_encoders/lt.py": "60dc0e7d5ffe988932dcf9782ec3dd2dc3c5f6c14e4be0391f84a426807f7dca",
  "comfy/sd1_clip.py": "9eb20b561ed3746d760087d3407ce5ce527ff772e94ceae36da43264a88d516e",
  "comfy/text_encoders/gemma4.py": "6b82abcc97d4a59825e46dbe91fbeece3c5c2836a9b1e421a33807fc3b2bbb7d",
  "comfy/model_base.py": "1dc4f68d978cd65f06f02988e1cca7809322555e3fdb49d7659abdfdce017ad6",
  "comfy/samplers.py": "2d2dcdee55ff336ad5920a9af9326694ed8e4512390edaf7bbb12590a4ae002a",
  "comfy/k_diffusion/sampling.py": "cfc4221ed0bc1f84a6f5689d3ec440cad3008c2541ab8f5e2599d1a73fac74ce",
  "comfy/sd.py": "abfeaab4db3898040747a7eed089fb5c74c707479708192dbe073242c4ca8d07"
});

/** The bridge's ComfyUI source pins for the generation that produced the witness, by its parent cockpit-taps pack (2026-11-11). */
export function pictureTextBridgeSourcePins(parentPackSha256:string|null):Readonly<Record<string,string>>{
 if(parentPackSha256===null||parentPackSha256===PICTURE_TEXT_PARENT_PACK_COMFY_V034)return PICTURE_TEXT_BRIDGE_SOURCE_PINS;
 need(parentPackSha256===PICTURE_TEXT_PARENT_PACK_COMFY_V045,'Unknown cockpit-taps generation for bridge source pins');
 return PICTURE_TEXT_BRIDGE_SOURCE_PINS_COMFY_V045;
}
