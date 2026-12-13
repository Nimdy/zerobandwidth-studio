import {attentionReceiptFixture,rehash} from './prism-attention-receipt-fixtures.mjs';
import {sha256Hex,stableJsonSha256} from '@/lib/comfy/template-parity';
import {labPackageBinding} from '@/lib/lab/lab-package-bindings';
import {labRunBindings} from '@/lib/lab/lab-run-bindings';
import {WORKFLOW_CATALOG_MANIFEST} from '@/lib/comfy/workflow-catalog-manifest';
import {prismAttentionAuthoritiesFromHistory} from '@/lib/receipts/prism-attention-fold';
import {parsePrismAttentionRaw,bindPrismAttentionRaw} from '@/lib/receipts/prism-attention';

const exact=value=>{const utf8=JSON.stringify(value,null,1)+'\n';return{utf8,sha256:sha256Hex(utf8),byteLength:Buffer.byteLength(utf8)};};
/** Synthetic execution authority; optional original tiny-CPU captures never claim a GPU Run. */
export function unresolvedAttentionVersionFixture(declaration,captureFixture=null){
 const f=attentionReceiptFixture(),source=structuredClone(f.source),history=structuredClone(f.history);
 const file=captureFixture?name=>Buffer.from(captureFixture.filesBase64[name],'base64'):null;
 const actual=file?Object.fromEntries(['stage1','stage2'].map(stage=>[stage,JSON.parse(file(`${stage}/picture-text-v1/index.json`))])):null;
 const run=actual?{id:actual.stage1.identity.promptId,promptId:actual.stage1.identity.promptId}:f.run;
 source.runId=run.id;for(const e of history)e.runId=run.id;
 if(actual){
  source.prompt=actual.stage1.attentionWitness.witness.mapping.prompt;source.slotValues.fps=actual.stage1.conditioningBinding.frameRate.value;
  source.slotValues.attentionSpans=JSON.stringify(actual.stage1.attentionWitness.witness.mapping.groups.map(({text,startUtf16,endUtf16})=>({text,startUtf16,endUtf16})));
  for(const [i,stage]of ['stage1','stage2'].entries()){const c=actual[stage].attentionWitness.witness.capture;source.slotValues[`attentionStage${i+1}Block`]=Number(c.target.modulePath.split('.')[1]);source.slotValues[`attentionStage${i+1}Callback`]=c.target.callbackIndex;source.slotValues[`attentionStage${i+1}Rows`]=JSON.stringify(c.target.queryRows);}
 }
 source.packageId=declaration.packageId;source.expectedRevision=declaration.revisionId;
 const result=labPackageBinding(source.mode,source.packageId);if(!('binding'in result))throw Error(result.refusal);const binding=result.binding;
 const graph=structuredClone(declaration.sourceGraph);
 const slots=labRunBindings(source,binding).map(({slotId,value})=>{const path=binding.declaredSlots.find(s=>s.id===slotId).path;let node=graph;for(const key of path.slice(0,-1))node=node[key];node[path.at(-1)]=value;return{name:slotId,path:[...path],expected:value};});
 const p=history.find(e=>e.link==='workflow-package').payload;
 Object.assign(p,{packageId:declaration.packageId,revisionId:declaration.revisionId,rawSourceSha256:declaration.rawSourceSha256,sourceGraphSha256:stableJsonSha256(declaration.sourceGraph),declaredArtifacts:WORKFLOW_CATALOG_MANIFEST.find(e=>e.id===declaration.packageId).declaredArtifacts,resource:{...p.resource,id:run.id,sourceSnapshot:source,sourceSha256:stableJsonSha256(source)}});
 history.find(e=>e.link==='declared-bindings').payload.slots=slots;
 for(const link of ['submitted-graph','executed-graph'])Object.assign(history.find(e=>e.link===link).payload,{promptId:run.id,graph:structuredClone(graph),graphSha256:stableJsonSha256(graph)});
 history.find(e=>e.link==='output-artifact').payload.producer.runId=run.id;
 history.find(e=>e.eventKey==='measurements:cockpit-taps:v1').payload.measurements[0].value.session=run.id;
 const {conditioningSources:_sources,...sidecar}=declaration.runtime;
 const descriptors=actual??Object.fromEntries(['stage1','stage2'].map((stage,index)=>[stage,{schema:'cockpit-taps/v1',pack:sidecar.parentPackSha256,label:stage,stream:'picture-text-v1',complete:true,files:[],attentionSchema:'cockpit-attention-sidecar/v1',sidecar:structuredClone(sidecar),identity:{runId:null,runBinding:'unresolved-until-receipt',promptId:run.id,samplerNode:index===0?'1023':'1111',stage},encoderOrigin:null,attentionWitness:{status:'unresolved',reason:'encoder ticket unavailable',witness:null},qualification:'Synthetic version-dispatch regression; no actual execution or attention capture.'}]));
 const declarationIndex={schema:'cockpit-taps/v1',pack:sidecar.parentPackSha256,label:'instrumentation',stream:'attention-declaration-v1',complete:true,files:[],attentionDeclaration:{schema:'cockpit-attention-declaration/v1',identity:{runId:null,runBinding:'unresolved-until-receipt',promptId:run.id,nodeId:'1230'},expected:{sidecarSha256:sidecar.sha256,parentPackSha256:sidecar.parentPackSha256},observed:{sidecar:structuredClone(sidecar),parentPackSha256:sidecar.parentPackSha256},status:'matched',reason:null}};
 const stream=value=>{const {files,...rest}=value;return{...rest,fileCount:files.length};};
 const manifest={schema:'cockpit-taps/v1',session:run.id,promptId:run.id,pack:{name:'cockpit-taps',sha256:sidecar.parentPackSha256},verified:true,problems:[],streams:[...Object.values(descriptors).map(stream),stream(declarationIndex)],files:[]};
 const fromBytes=bytes=>({utf8:bytes.toString('utf8'),sha256:sha256Hex(bytes),byteLength:bytes.length});
 const manifestProof=file?fromBytes(file('manifest.json')):exact(manifest),declarationProof=file?fromBytes(file('instrumentation/attention-declaration-v1/index.json')):exact(declarationIndex);
 history.find(e=>e.eventKey==='measurements:cockpit-taps:v1').payload.measurements[0].value.manifest={path:`${run.id}/manifest.json`,sha256:manifestProof.sha256,bytes:manifestProof.byteLength};history.forEach(rehash);
 const authorities=()=>prismAttentionAuthoritiesFromHistory(history,run);
 const observations=()=>{const authority=authorities(),tap=history.find(e=>e.eventKey==='measurements:cockpit-taps:v1');return ['stage1','stage2'].map(stage=>bindPrismAttentionRaw(parsePrismAttentionRaw(file?file(`${stage}/picture-text-v1/index.json`):Buffer.from(exact(descriptors[stage]).utf8),declaration.runtime),authority[stage],file?file(`${stage}/picture-text-v1/picture-text-000.safetensors`):null,{receipt:{eventId:tap.eventId,payloadSha256:tap.payloadSha256},manifest:manifestProof,declaration:declarationProof}));};
 const withObservations=()=>[...history,...observations().map(payload=>rehash({runId:run.id,link:'measurements',state:'present',eventKey:`measurements:prism-attention:v1:${payload.authority.stage}`,eventId:sha256Hex(payload.authority.stage),payload}))];
 return{run,source,history,graph,binding,declaration,descriptors,authorities,observations,withObservations,file};
}
