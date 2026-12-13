import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
assert.ok(process.env.COCKPIT_DB_PATH?.startsWith('/tmp/'),'disposable DB established before source/adapter imports');
const pkg=await import('@/lib/comfy/ltx25-lab-attention-package');
const {LTX25_LAB_ATTENTION_DECLARATION:declaration}=await import('@/lib/comfy/ltx25-lab-attention-declaration');
const {labPackageBinding,labPackageHouseValues,labModeOffers}=await import('@/lib/lab/lab-package-bindings');
const {resolveLabSlotValues,labEngineForPackage}=await import('@/lib/lab/lab-modes');
const {createLabRunPayload,parseLabRunSourceSnapshot,labRunSourceSha256}=await import('@/lib/lab/lab-run-contract');
const {labRunBindings}=await import('@/lib/lab/lab-run-bindings');
const {insertAdapter}=await import('@/lib/adapters/adapter-store');
const {compileWorkflowPackage}=await import('@/lib/comfy/workflow-package-server');
const {stableJsonSha256,sha256Hex}=await import('@/lib/comfy/template-parity');
const {LAB_PRISM_GATES}=await import('@/lib/comfy/ltx25-lab-prism-packages');
const {deriveAttentionTemplateText}=await import('../scripts/derive-lab-attention-template.mjs');
const ID=pkg.LTX25_LAB_ATTENTION_PACKAGE_ID, entry=pkg.LTX25_LAB_ATTENTION_PACKAGES[0];
const binding=labPackageBinding('t2v',ID).binding;
const prompt='  probe walks\r\n😀  ';
const rawSpans=' [{ "text":"probe", "startUtf16":2,"endUtf16":7 }] ';
const selected={attentionSpans:rawSpans,attentionStage1Block:0,attentionStage1Callback:0,attentionStage1Rows:' [0, 7] ',attentionStage2Block:47,attentionStage2Callback:2,attentionStage2Rows:'[8]'};
const sha='ab'.repeat(32),adapter=`cockpit/${sha}.safetensors`;
insertAdapter({sha256:sha,byteLength:100,locator:`loras/${adapter}`,subject:'synthetic fixture',engineFamily:'ltx25-22b',baseSha256:'2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b',trigger:'probe',licence:'ltx-2.x-community',state:'candidate',stateReason:'test',stateChangedAt:'2026-09-30T00:00:00Z',provenance:{path:'synthetic',trainingRunId:'fixture',checkpointStep:1,datasetSha256:null,recipeSha256:null},header:{headerLength:1,tensors:1,ranks:[1],dtypes:['BF16'],targets:1,audioTargets:0,metadata:{}},keyMap:{source:'fixture',bases:[]},importedAt:'2026-09-30T00:00:00Z'});
const house=labPackageHouseValues('t2v',ID),scope={declaredSlotIds:binding.declaredSlots.map(s=>s.id),engineId:binding.engine.id,houseValues:house,prompt};
const values={width:1920,height:1088,durationSeconds:5,fps:24,adapter,adapterStrength:1,...selected};
const source=(slotValues,extra={})=>({version:1,kind:'lab-run',runId:'11111111-2222-4333-8444-555555555555',mode:'t2v',packageId:ID,expectedRevision:binding.revisionId,prompt,negativePrompt:null,inputs:[],slotValues,seed:77,parentRunId:null,relation:null,variedKnob:null,...extra});
const compile=(payload)=>compileWorkflowPackage({artifactId:payload.package.artifactId,expectedRevisionId:payload.package.expectedRevisionId,bindings:payload.bindings});
function changes(a,b,p=[]){if(JSON.stringify(a)===JSON.stringify(b))return[];if(a&&b&&typeof a==='object'&&typeof b==='object')return [...new Set([...Object.keys(a),...Object.keys(b)])].flatMap(k=>changes(a[k],b[k],[...p,k]));return[p.join('.')];}
test('attention graph is exact pinned parent surgery and independently declared, without changing existing Prism gates',()=>{
 const original=readFileSync(path.resolve('templates/ltx25-lab-prism-t2v-two-stage-adapter.json'),'utf8');
 const actual=readFileSync(path.resolve('templates',entry.relativePath),'utf8');
 assert.equal(actual,deriveAttentionTemplateText(original)); assert.equal(sha256Hex(actual),entry.sourceSha256);assert.equal(stableJsonSha256(JSON.parse(actual)),entry.sourceGraphSha256);
 assert.throws(()=>deriveAttentionTemplateText(original.replace('euler_ancestral','euler')),/parent bytes/);
 assert.deepEqual(changes(JSON.parse(original),JSON.parse(actual)).sort(),['1006.class_type','1006.inputs.ticket','1007.class_type','1007.inputs.spans_json','1022.class_type','1022.inputs.block_index','1022.inputs.callback_index','1022.inputs.query_rows_json','1022.inputs.ticket','1110.class_type','1110.inputs.block_index','1110.inputs.callback_index','1110.inputs.query_rows_json','1110.inputs.ticket','1230.class_type','1230.inputs.expected_parent_sha256','1230.inputs.expected_sidecar_sha256'].sort());
 assert.equal(LAB_PRISM_GATES.some(g=>Object.values(g).includes(ID)),false);
 assert.deepEqual(Object.fromEntries(declaration.slotPaths.filter(x=>x.name.startsWith('attention')).map(x=>[x.name,x.path.join('.')])),{attentionSpans:'1007.inputs.spans_json',attentionStage1Block:'1022.inputs.block_index',attentionStage1Callback:'1022.inputs.callback_index',attentionStage1Rows:'1022.inputs.query_rows_json',attentionStage2Block:'1110.inputs.block_index',attentionStage2Callback:'1110.inputs.callback_index',attentionStage2Rows:'1110.inputs.query_rows_json'});
 assert.equal(declaration.rawSourceSha256,sha256Hex(actual));assert.deepEqual(declaration.sourceGraph,JSON.parse(actual));
 assert.equal(labEngineForPackage('i2v',ID),null);
 for(const host of ['dgx-spark','rtx5090'])assert.equal(labModeOffers(host).find(m=>m.mode==='t2v').engines.find(e=>e.id===binding.engine.id).offeredHere,host==='dgx-spark');
});
test('each selection is mandatory even with populated House literals, and direct source cannot bypass exact prompt/ladder checks',()=>{
 for(const id of Object.keys(selected)){const partial={...values};delete partial[id];assert.match(resolveLabSlotValues('t2v',partial,{...scope,houseValues:{...house,...selected}}).refusal,/explicitly/);}
 const checked=resolveLabSlotValues('t2v',values,scope);assert.ok(checked.values,checked.refusal);
 const s=source(checked.values);assert.equal(parseLabRunSourceSnapshot(s).slotValues.attentionSpans,rawSpans);
 assert.throws(()=>createLabRunPayload({...s,prompt:'x'+prompt}),/exact prompt/);
 assert.throws(()=>createLabRunPayload({...s,slotValues:{...s.slotValues,attentionStage2Callback:31}}),/callback/);
 assert.throws(()=>createLabRunPayload({...s,slotValues:{...s.slotValues,attentionStage1Rows:'[0,0]'}}),/distinct/);
});
test('actual source→payload→compiler retains prompt/JSON/adapter bytes and every selection reaches only its declared graph field',async()=>{
 const checked=resolveLabSlotValues('t2v',values,scope);assert.ok(checked.values,checked.refusal);
 const s=source(checked.values),payload=createLabRunPayload(s),base=(await compile(payload)).workflow;
 assert.equal(base['1007'].inputs.text,prompt);assert.equal(base['1007'].inputs.spans_json,rawSpans);
 assert.equal(base['2201'].inputs.lora_name,adapter);assert.equal(payload.modelManifest.artifacts.at(-1).sha256,sha);
 assert.deepEqual(labRunBindings(s,binding),payload.bindings);
 const edits={attentionSpans:JSON.stringify([{text:'walks',startUtf16:8,endUtf16:13}]),attentionStage1Block:1,attentionStage1Callback:1,attentionStage1Rows:'[1]',attentionStage2Block:46,attentionStage2Callback:1,attentionStage2Rows:'[9]'};
 for(const [id,value] of Object.entries(edits)){const changed=createLabRunPayload({...s,slotValues:{...s.slotValues,[id]:value}}),graph=(await compile(changed)).workflow;assert.deepEqual(changes(base,graph),[entry.declaredSlots.find(slot=>slot.id===id).path.join('.')],id);}
});
test('larger typed spans are scoped to this package; all old slots keep512 and historical source hashes remain exact',()=>{
 const long='q'.repeat(600),span=JSON.stringify([{text:long,startUtf16:0,endUtf16:600}]);
 const checked=resolveLabSlotValues('t2v',{...values,attentionSpans:span},{...scope,prompt:long});assert.ok(checked.values,checked.refusal);
 assert.equal(parseLabRunSourceSnapshot(source(checked.values,{prompt:long})).slotValues.attentionSpans,span);
 assert.throws(()=>parseLabRunSourceSnapshot(source(checked.values,{packageId:'ltx25-lab-prism-t2v-two-stage-adapter',prompt:long})),/slot values/);
 assert.throws(()=>parseLabRunSourceSnapshot(source({...checked.values,other:long},{prompt:long})),/slot values/);
 const old=source({width:1920,height:1088,durationSeconds:5,fps:24},{packageId:'ltx25-lab-t2v-two-stage'});
 assert.deepEqual(parseLabRunSourceSnapshot(old),old);assert.equal(labRunSourceSha256(old),stableJsonSha256(old));
});

test('real ladder planner preserves selected JSON and compiles a one-slot arm; inherited prompt and ladder bounds remain authoritative',async()=>{
 const {register}=await import('node:module');register(`data:text/javascript,${encodeURIComponent('export function resolve(s,c,n){return n(s==="next/server"?"next/server.js":s,c)}')}`,import.meta.url);
 const {planLabLadder,parseLabLadderRequest}=await import('@/lib/lab/lab-ladder-server');
 const checked=resolveLabSlotValues('t2v',values,scope),s=source(checked.values),payload=createLabRunPayload(s);
 const deps={getJob:id=>id===s.runId?{id,kind:'workflow-package',resourceType:'lab-run',status:'succeeded',payload}:null,hardwareProfileId:()=> 'dgx-spark',latentCeiling:()=>null};
 const req=(id,value)=>parseLabLadderRequest({baseRunIds:[s.runId],arms:[{knob:`slot:${id}`,value}],extraSeeds:[],dryRun:true});
 const result=await planLabLadder(req('attentionStage1Rows',' [1, 2] '),deps);
 assert.equal(result.arms[1].value,' [1, 2] ');assert.deepEqual(result.verification[0].differences,['slot:attentionStage1Rows']);
 await assert.rejects(planLabLadder(req('attentionSpans','[{"text":"wrong","startUtf16":2,"endUtf16":7}]'),deps),/exact prompt/);
 await assert.rejects(planLabLadder(req('attentionStage2Callback',31),deps),/between|callback/);
 const large='q'.repeat(600),largeSpan=JSON.stringify([{text:large,startUtf16:0,endUtf16:600}]);
 assert.equal(req('attentionSpans',largeSpan).arms[0].value,largeSpan);
 assert.throws(()=>req('ordinarySlot',large),/named value/);
});

test('actual Lab admission freezes explicit selection and reproduction preserves it; missing fields never enqueue',async()=>{
 const {admitLabRuns,reproduceLabRun}=await import('@/lib/lab/lab-run-server');
 const {parseLabRunRequest}=await import('@/lib/lab/lab-run-contract');
 const jobs=await import('@/lib/projects/gpu-job-store');
 const {cockpitDbPath}=await import('@/lib/server/sqlite');assert.equal(cockpitDbPath(),process.env.COCKPIT_DB_PATH);
 const noKick={hardwareProfileId:()=> 'dgx-spark',ensureWorker:()=>undefined};
 const request=(v)=>parseLabRunRequest({mode:'t2v',packageId:ID,expectedRevision:binding.revisionId,prompt,negativePrompt:null,inputs:[],slotValues:v,seeds:[77]});
 const count=jobs.listActiveWorkflowPackageJobs().length;
 for(const id of Object.keys(selected)){const bad={...values};delete bad[id];await assert.rejects(admitLabRuns(request(bad),noKick),/explicitly/);}
 assert.equal(jobs.listActiveWorkflowPackageJobs().length,count);
 const [admitted]=await admitLabRuns(request(values),noKick),saved=jobs.getJob(admitted.runId).payload.resource.sourceSnapshot;
 assert.equal(saved.slotValues.attentionSpans,rawSpans);assert.equal(saved.prompt,prompt);
 const reproduction=await reproduceLabRun(admitted.runId,noKick),again=jobs.getJob(reproduction.runId).payload.resource.sourceSnapshot;
 assert.deepEqual(again.slotValues,saved.slotValues);assert.equal(again.prompt,saved.prompt);assert.equal(again.seed,saved.seed);
 for(const runId of [admitted.runId,reproduction.runId])jobs.failWorkflowPackageJobAdmission({id:runId,resourceType:'lab-run',resourceId:runId},'isolated test complete');
});
test('the independent attention revision cannot inherit existing Prism video or audio certification',async()=>{
 const {labPrismCertification}=await import('@/lib/lab/prism-parity-verdicts');
 const result=labPrismCertification({packageId:ID,revisionId:binding.revisionId,tapsPackSha256:pkg.LTX25_LAB_ATTENTION_PARENT_PACK_SHA256,tapsVerified:true,arms:[],memoryPolicy:'studio'});
 assert.notEqual(result.video.standing,'observational');assert.notEqual(result.audio.standing,'observational');
});

test('attention uses the existing frozen parent tap adoption owner without acquiring a historical parity gate or passive preview',async()=>{
 const {isLabPrismPackageId,labPrismGateFor}=await import('@/lib/comfy/ltx25-lab-prism-packages');
 const {labPrismTapsLimits}=await import('@/lib/lab/lab-prism-taps-server');
 const {hasLabPrismPreview}=await import('@/lib/lab/lab-prism-preview');
 assert.equal(isLabPrismPackageId(ID),true);assert.equal(isLabPrismPackageId(ID+'-unregistered'),false);assert.equal(labPrismGateFor(ID),null);assert.equal(hasLabPrismPreview(ID),false);
 const limits=labPrismTapsLimits(ID);assert.deepEqual(limits.observationalStreams.video.coveredByScopes,[]);assert.deepEqual(limits.observationalStreams.audio.coveredByScopes,[]);
});
