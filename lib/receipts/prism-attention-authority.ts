import { parseAttentionSelection } from "@/lib/lab/prism-attention-selection";
export { parseAttentionSelection } from "@/lib/lab/prism-attention-selection";
import { assertTemplateParity, sha256Hex, stableJsonSha256, type TemplateSlot } from '@/lib/comfy/template-parity';
import { attentionNeed as need, attentionSame as same, type AttentionAuthority, type AttentionRuntimePins, type AttentionStage } from './prism-attention';

/** Supplied by the supported exact-revision owner, NEVER from HTTP or a raw descriptor. */
export interface AttentionPackageDeclaration {
 version:1;packageId:string;revisionId:string;rawSourceSha256:string;sourceGraph:Record<string,unknown>;outputRole:string;
 slotPaths:{name:string;path:(string|number)[]}[];
 runtime:AttentionRuntimePins;
}
export interface AttentionReceiptEvent {runId:string;eventKey:string;link:string;state:string;eventId:string;payloadSha256:string;payload:unknown}
export interface AttentionRunIdentity {id:string;promptId:string|null}
export interface AttentionModelAuthority {
 /** Production caller uses the existing graph/manifest/verification owner. */
 assertModels(manifest:unknown,graph:Record<string,unknown>,verification:unknown):void;
 /** Existing Lab source binding owner; no mutable adapter/library lookup. */
 assertSourceBindings(source:unknown,slots:readonly TemplateSlot[],declaration:AttentionPackageDeclaration):void;
}
const object=(v:unknown):Record<string,unknown>|null=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null;
const sha=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const integer=(v:unknown,min=0,max=Number.MAX_SAFE_INTEGER):v is number=>Number.isSafeInteger(v)&&Number(v)>=min&&Number(v)<=max;
function literalPath(graph:unknown,path:readonly(string|number)[]):unknown{let value=graph;for(const key of path){need(value!==null&&typeof value==='object'&&Object.hasOwn(value,key),'missing graph literal');value=(value as Record<string|number,unknown>)[key];}return value;}
function inputs(graph:Record<string,unknown>,id:string,kind:string):Record<string,unknown>{const row=object(graph[id]),value=object(row?.inputs);need(row?.class_type===kind&&value,`wrong ${id} class/inputs`);return value;}
/** Reconstructs graph authority without reading current project, style, model or UI state. */
export function prismAttentionAuthorityFromReceipt(history:readonly AttentionReceiptEvent[],run:AttentionRunIdentity,declaration:AttentionPackageDeclaration,models:AttentionModelAuthority):Record<AttentionStage,AttentionAuthority>{
 need(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(run.id)&&run.promptId===run.id,'Run/prompt binding is unavailable');
 need(declaration.version===1&&/^[a-z][a-z0-9-]+$/.test(declaration.packageId)&&sha(declaration.rawSourceSha256)&&declaration.revisionId===`${declaration.packageId}@sha256:${declaration.rawSourceSha256}`&&/^[a-z][a-z0-9-]*$/.test(declaration.outputRole),'trusted package declaration is malformed');
 const template=declaration.sourceGraph;need(object(template),'trusted template is not a graph');
 const take=(link:string,key?:string)=>{const matches=history.filter(e=>e.runId===run.id&&e.link===link&&e.state==='present'&&(!key||e.eventKey===key));need(matches.length===1,`missing or duplicate ${key??link}`);const e=matches[0],payload=object(e.payload);need(payload&&sha(e.eventId)&&sha(e.payloadSha256)&&stableJsonSha256(payload)===e.payloadSha256,'receipt payload identity differs');return{event:e,payload};};
 const pkg=take('workflow-package','initial:workflow-package'),submitted=take('submitted-graph','submitted-graph:accepted'),executed=take('executed-graph','executed-graph:terminal'),bindings=take('declared-bindings','initial:declared-bindings'),output=take('output-artifact');
 const p=pkg.payload,s=submitted.payload,x=executed.payload,resource=object(p.resource),source=object(resource?.sourceSnapshot),manifest=object(p.modelManifest),graph=object(s.graph);
 need(p.packageId===declaration.packageId&&p.revisionId===declaration.revisionId&&p.rawSourceSha256===declaration.rawSourceSha256&&p.sourceGraphSha256===stableJsonSha256(template),'receipt package differs from supported exact revision');
 need(resource?.type==='lab-run'&&resource.id===run.id&&source?.kind==='lab-run'&&source.runId===run.id&&(source.version===1||source.version===2)&&source.packageId===p.packageId&&source.expectedRevision===p.revisionId&&sha(resource.sourceSha256)&&resource.sourceSha256===stableJsonSha256(source),'resource source differs');
 need(manifest&&sha(manifest.manifestSha256)&&s.promptId===run.id&&x.promptId===run.id&&graph&&sha(s.graphSha256)&&s.graphSha256===stableJsonSha256(graph)&&same(s.graph,x.graph)&&s.graphSha256===x.graphSha256,'accepted/executed graph differs');
 need(Array.isArray(bindings.payload.slots)&&bindings.payload.slots.length===declaration.slotPaths.length,'declared slot count differs');
 const slots=bindings.payload.slots as TemplateSlot[];need(new Set(slots.map(v=>v.name)).size===slots.length,'duplicate declared slot');
 for(const slot of slots){const known=declaration.slotPaths.find(v=>v.name===slot.name);need(known&&same(known.path,slot.path)&&same(literalPath(graph,slot.path),slot.expected),'declared slot path/value differs');}
 assertTemplateParity(template,graph,slots);
 models.assertSourceBindings(source,slots,declaration);
 models.assertModels(manifest,graph,s.modelVerification);
 const op=output.payload,producer=object(op.producer),locator=object(op.locator),derived=object(op.derivedFrom),outputBinding=`output:${declaration.outputRole}:0`;
 need(output.event.eventKey===`artifact:${outputBinding}:present`&&op.contractVersion===2&&op.bindingId===outputBinding&&op.role===declaration.outputRole&&op.ordinal===0&&sha(op.sha256)&&op.artifactId===`sha256:${op.sha256}`&&integer(op.byteLength,1)&&op.mediaKind==='video'&&producer?.state==='present'&&producer.runId===run.id&&producer.bindingId===outputBinding&&locator?.type==='output'&&typeof locator.filename==='string'&&typeof locator.subfolder==='string'&&derived?.state==='not-applicable'&&Array.isArray(source.inputs)&&source.inputs.length===0,'output producer/Run/role/source identity differs');
 // Runtime implementation version is closed and distinct from the v1 evidence schema.
 // This dispatch is external to the old declaration so its stored SHA stays exact.
 const nodeClasses=declaration.runtime.name==='cockpit-attention-v1'
  ? {encoder:'CockpitAttentionEncodeV1',conditioner:'CockpitAttentionConditioningV1',guider:'CockpitAttentionGuiderV1',manifest:'CockpitAttentionManifestV1'}
  : declaration.runtime.name==='cockpit-attention-v2'
   ? {encoder:'CockpitAttentionEncodeV2',conditioner:'CockpitAttentionConditioningV2',guider:'CockpitAttentionGuiderV2',manifest:'CockpitAttentionManifestV2'}
   : declaration.runtime.name==='cockpit-attention-v3'
    ? {encoder:'CockpitAttentionEncodeV3',conditioner:'CockpitAttentionConditioningV3',guider:'CockpitAttentionGuiderV3',manifest:'CockpitAttentionManifestV3'}
    : declaration.runtime.name==='cockpit-attention-v4'
     ? {encoder:'CockpitAttentionEncodeV4',conditioner:'CockpitAttentionConditioningV4',guider:'CockpitAttentionGuiderV4',manifest:'CockpitAttentionManifestV4'} : null;
 need(nodeClasses,'unsupported attention runtime family');
 const encoder=inputs(graph,'1007',nodeClasses.encoder),negative=inputs(graph,'1008','CLIPTextEncode'),conditioner=inputs(graph,'1006',nodeClasses.conditioner),manifestNode=inputs(graph,'1230',nodeClasses.manifest);
 need(typeof encoder.text==='string'&&encoder.text===source.prompt&&same(encoder.clip,['1005',0])&&same(negative.clip,['1005',0])&&negative.text===(source.negativePrompt??''),'exact positive/negative source differs');
 need(same(conditioner.positive,['1007',0])&&same(conditioner.negative,['1008',0])&&same(conditioner.ticket,['1007',1])&&same(conditioner.frame_rate,['1011',0]),'conditioner graph edge differs');
 const fpsWrapper=inputs(graph,'1011','PrimitiveFloat'),fpsNode=inputs(graph,'1014','PrimitiveFloat'),sourceSlots=object(source.slotValues);
 need(same(fpsWrapper.value,['1014',0])&&typeof fpsNode.value==='number'&&Number.isFinite(fpsNode.value)&&fpsNode.value>0&&fpsNode.value<=1000&&fpsNode.value===sourceSlots?.fps,'FPS binding differs');
 need(manifestNode.expected_sidecar_sha256===declaration.runtime.sha256&&manifestNode.expected_parent_sha256===declaration.runtime.parentPackSha256&&same(manifestNode.samples,['1111',0]),'manifest declaration/dependency differs');
 const result={}as Record<AttentionStage,AttentionAuthority>;
 for(const[stage,guiderId,samplerId,tapId]of[['stage1','1022','1023','1201'],['stage2','1110','1111','1202']]as const){
  const guider=inputs(graph,guiderId,nodeClasses.guider),sampler=inputs(graph,samplerId,'SamplerCustomAdvanced'),tap=inputs(graph,tapId,'CockpitLatentTap');
  need(guider.label===stage&&guider.cfg===1&&guider.real_pass==='alone'&&same(guider.positive,['1006',0])&&same(guider.negative,['1006',1])&&same(guider.ticket,['1007',1])&&same(sampler.guider,[tapId,0])&&tap.label===stage&&same(tap.guider,[guiderId,0]),'guider/sampler/ticket topology differs');
  const selection=parseAttentionSelection(encoder.text,encoder.spans_json,guider);
  const ref=(e:AttentionReceiptEvent)=>({eventId:e.eventId,payloadSha256:e.payloadSha256});
  result[stage]={runId:run.id,promptId:run.id,packageId:declaration.packageId,revisionId:declaration.revisionId,sourceSha256:resource.sourceSha256,modelManifestSha256:manifest.manifestSha256,accepted:ref(submitted.event),executed:ref(executed.event),packageEvent:ref(pkg.event),submittedGraphSha256:s.graphSha256,executedGraphSha256:s.graphSha256,outputSha256:op.sha256,output:{eventId:output.event.eventId,payloadSha256:output.event.payloadSha256,bindingId:outputBinding,artifactId:op.artifactId,byteLength:op.byteLength,locator:{filename:locator.filename,subfolder:locator.subfolder,type:'output'}},stage,samplerNode:samplerId,encoderNode:'1007',conditionerNode:'1006',prompt:encoder.text,fps:fpsNode.value,selection,runtime:structuredClone(declaration.runtime),declarationSha256:stableJsonSha256(declaration)};
 }
 return result;
}
