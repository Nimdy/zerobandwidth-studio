import runtimeFixture from './fixtures/prism-attention-runtime-v1.json' with {type:'json'};
import {sha256Hex,stableJsonSha256} from '@/lib/comfy/template-parity';
import {LTX25_LAB_ATTENTION_DECLARATION as declaration} from '@/lib/comfy/ltx25-lab-attention-declaration';
import {labPackageBinding} from '@/lib/lab/lab-package-bindings';
import {labRunBindings} from '@/lib/lab/lab-run-bindings';
import {WORKFLOW_CATALOG_MANIFEST} from '@/lib/comfy/workflow-catalog-manifest';
import {labDerivedSlotIds} from '@/lib/lab/lab-modes';
import {snapshotWorkflowModelDependencyManifest} from '@/lib/comfy/workflow-model-dependencies';
import {prismAttentionAuthoritiesFromHistory} from '@/lib/receipts/prism-attention-fold';
import {parsePrismAttentionRaw,bindPrismAttentionRaw} from '@/lib/receipts/prism-attention';
// Actual final d73 CPU fixture; graph/model/output history below is synthetic authority data, no GPU claim.
const files=runtimeFixture.filesBase64;
const file=name=>Buffer.from(files[name],'base64');
const exact=b=>({utf8:b.toString('utf8'),sha256:sha256Hex(b),byteLength:b.length});
export const rehash=e=>(e.payloadSha256=stableJsonSha256(e.payload),e);
export function attentionReceiptFixture(){
 const d=JSON.parse(file('stage1/picture-text-v1/index.json')),run={id:d.identity.promptId,promptId:d.identity.promptId};
 const result=labPackageBinding('t2v',declaration.packageId);if(!('binding'in result))throw Error(result.refusal);const binding=result.binding;
 const graph=structuredClone(declaration.sourceGraph),slotValues={};const derived=labDerivedSlotIds('t2v');
 for(const slot of binding.declaredSlots){if(['prompt','negativePrompt','seed','outputPrefix',...derived].includes(slot.id))continue;let v=graph;for(const key of slot.path)v=v[key];slotValues[slot.id]=v;}
 Object.assign(slotValues,{fps:25,attentionSpans:JSON.stringify(d.attentionWitness.witness.mapping.groups.map(({text,startUtf16,endUtf16})=>({text,startUtf16,endUtf16}))),attentionStage1Block:0,attentionStage1Callback:0,attentionStage1Rows:'[0,3,5]',attentionStage2Block:0,attentionStage2Callback:0,attentionStage2Rows:'[0,3,5]'});
 const source={version:1,kind:'lab-run',runId:run.id,mode:'t2v',packageId:binding.packageId,expectedRevision:binding.revisionId,prompt:d.attentionWitness.witness.mapping.prompt,negativePrompt:'',inputs:[],slotValues,seed:77,parentRunId:null,relation:null,variedKnob:null};
 const resolved=labRunBindings(source,binding),slots=resolved.map(({slotId,value})=>{const path=binding.declaredSlots.find(s=>s.id===slotId).path;let obj=graph;for(const k of path.slice(0,-1))obj=obj[k];obj[path.at(-1)]=value;return{name:slotId,path:[...path],expected:value};});
 const base=structuredClone(binding.modelManifest);const adapter=graph['2201'];
 if(adapter){const locator='loras/'+adapter.inputs.lora_name;const use={nodeId:'2201',classType:adapter.class_type,input:'lora_name'};if(!base.artifacts.some(a=>a.locator===locator))base.artifacts.push({role:'synthetic-adapter',locator,byteLength:100,sha256:'a'.repeat(64),uses:[use]});else base.artifacts.find(a=>a.locator===locator).uses.push(use);}
 delete base.manifestSha256;const modelManifest=snapshotWorkflowModelDependencyManifest({...base,manifestSha256:stableJsonSha256(base)});
 const modelVerification={manifestSha256:modelManifest.manifestSha256,verifiedAt:'2026-09-30T00:00:00.000Z',artifacts:modelManifest.artifacts.map(({role,locator,byteLength,sha256})=>({role,locator,byteLength,sha256}))};
 const outputSha='b'.repeat(64),bindingId=`output:${declaration.outputRole}:0`;
 const facts=[['workflow-package','initial:workflow-package',{contractVersion:1,packageId:declaration.packageId,revisionId:declaration.revisionId,rawSourceSha256:declaration.rawSourceSha256,sourceGraphSha256:stableJsonSha256(declaration.sourceGraph),declaredArtifacts:WORKFLOW_CATALOG_MANIFEST.find(p=>p.id===declaration.packageId).declaredArtifacts,resource:{type:'lab-run',id:run.id,sourceSnapshot:source,sourceSha256:stableJsonSha256(source)},modelManifest}],['declared-bindings','initial:declared-bindings',{contractVersion:1,slots}],['submitted-graph','submitted-graph:accepted',{contractVersion:1,promptId:run.id,graph,graphSha256:stableJsonSha256(graph),modelVerification}],['executed-graph','executed-graph:terminal',{contractVersion:1,promptId:run.id,graph:structuredClone(graph),graphSha256:stableJsonSha256(graph)}],['output-artifact',`artifact:${bindingId}:present`,{contractVersion:2,bindingId,artifactId:`sha256:${outputSha}`,role:declaration.outputRole,ordinal:0,sha256:outputSha,byteLength:1234,mediaKind:'video',producer:{state:'present',runId:run.id,bindingId},derivedFrom:{state:'not-applicable',reason:'synthetic generated output'},locator:{type:'output',subfolder:'fixture',filename:'synthetic.mp4'}}]];
 const manifest=exact(file('manifest.json')),declarationBytes=exact(file('instrumentation/attention-declaration-v1/index.json'));
 facts.push(['measurements','measurements:cockpit-taps:v1',{contractVersion:1,artifactSha256:outputSha,measurements:[{instrument:{id:'cockpit-taps',version:'1'},name:'tapManifest',value:{schema:'cockpit-taps/v1',session:run.id,cockpitVerified:true,packVerified:true,cockpitProblems:[],packProblems:[],manifest:{path:`${run.id}/manifest.json`,sha256:manifest.sha256,bytes:manifest.byteLength}},visibilityLimits:null}]}]);
 const history=facts.map(([link,eventKey,payload])=>rehash({runId:run.id,link,eventKey,payload,state:'present',eventId:sha256Hex(eventKey)}));
 const authorities=()=>prismAttentionAuthoritiesFromHistory(history,run);
 const observations=()=>{const authority=authorities(),tap=history.find(e=>e.eventKey==='measurements:cockpit-taps:v1');return ['stage1','stage2'].map(stage=>bindPrismAttentionRaw(parsePrismAttentionRaw(file(`${stage}/picture-text-v1/index.json`),declaration.runtime),authority[stage],file(`${stage}/picture-text-v1/picture-text-000.safetensors`),{receipt:{eventId:tap.eventId,payloadSha256:tap.payloadSha256},manifest,declaration:declarationBytes}));};
 const withObservations=()=>[...history,...observations().map(payload=>rehash({runId:run.id,link:'measurements',state:'present',eventKey:`measurements:prism-attention:v1:${payload.authority.stage}`,eventId:sha256Hex(payload.authority.stage),payload}))];
 return{run,source,graph,history,authorities,observations,withObservations,file,declaration,binding};
}
