import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
assert.ok(process.env.COCKPIT_DB_PATH?.startsWith('/tmp/'),'disposable root before registry imports');
const v1=await import('@/lib/comfy/ltx25-lab-attention-package');
const v4=await import('@/lib/comfy/ltx25-lab-attention-v4-package');
const middle=await import('@/lib/comfy/ltx25-lab-attention-v2-package');
const {LTX25_LAB_ATTENTION_V2_DECLARATION:middleDeclaration}=await import('@/lib/comfy/ltx25-lab-attention-v2-declaration');
const previous=await import('@/lib/comfy/ltx25-lab-attention-v3-package');
const {LTX25_LAB_ATTENTION_V3_DECLARATION:previousDeclaration}=await import('@/lib/comfy/ltx25-lab-attention-v3-declaration');
const {LTX25_LAB_ATTENTION_DECLARATION:oldDeclaration}=await import('@/lib/comfy/ltx25-lab-attention-declaration');
const {labPackageBinding,labPackageHouseValues,labModeOffers}=await import('@/lib/lab/lab-package-bindings');
const {resolveLabSlotValues}=await import('@/lib/lab/lab-modes');
const {parseLabRunSourceSnapshot,createLabRunPayload,labRunSourceSha256,parseLabRunRequest}=await import('@/lib/lab/lab-run-contract');
const {labRunBindings}=await import('@/lib/lab/lab-run-bindings');
const {sha256Hex,stableJsonSha256}=await import('@/lib/comfy/template-parity');
const {compileWorkflowPackage}=await import('@/lib/comfy/workflow-package-server');
const {deriveAttentionV4TemplateText}=await import('../scripts/derive-lab-attention-v4-template.mjs');
const {insertAdapter}=await import('@/lib/adapters/adapter-store');
const {isLabAttentionPackageId,attentionSlotStringLimit}=await import('@/lib/lab/lab-attention-slots');
const OLD=v1.LTX25_LAB_ATTENTION_PACKAGE_ID,MIDDLE=middle.LTX25_LAB_ATTENTION_V2_PACKAGE_ID,PREVIOUS=previous.LTX25_LAB_ATTENTION_V3_PACKAGE_ID,NEW=v4.LTX25_LAB_ATTENTION_V4_PACKAGE_ID;
const prompt='  probe walks\r\n😀  ',spans=' [{ "text":"probe", "startUtf16":2,"endUtf16":7 }] ';
const chosen={attentionSpans:spans,attentionStage1Block:0,attentionStage1Callback:0,attentionStage1Rows:' [0, 7] ',attentionStage2Block:47,attentionStage2Callback:2,attentionStage2Rows:'[8]'};
const adapterSha='cf'.repeat(32),adapter=`cockpit/${adapterSha}.safetensors`;
insertAdapter({sha256:adapterSha,byteLength:100,locator:`loras/${adapter}`,subject:'synthetic v4 fixture',engineFamily:'ltx25-22b',baseSha256:'2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b',trigger:'probe',licence:'ltx-2.x-community',state:'candidate',stateReason:'test',stateChangedAt:'2026-09-30T00:00:00Z',provenance:{path:'synthetic',trainingRunId:'fixture',checkpointStep:1,datasetSha256:null,recipeSha256:null},header:{headerLength:1,tensors:1,ranks:[1],dtypes:['BF16'],targets:1,audioTargets:0,metadata:{}},keyMap:{source:'fixture',bases:[]},importedAt:'2026-09-30T00:00:00Z'});
const values={width:1920,height:1088,durationSeconds:5,fps:24,adapter,adapterStrength:1,...chosen};
function fixture(id){const binding=labPackageBinding('t2v',id).binding;assert.ok(binding);const scope={declaredSlotIds:binding.declaredSlots.map(x=>x.id),engineId:binding.engine.id,houseValues:labPackageHouseValues('t2v',id),prompt};const checked=resolveLabSlotValues('t2v',values,scope);assert.ok(checked.values,checked.refusal);return {binding,scope,source:{version:1,kind:'lab-run',runId:'44444444-2222-4333-8444-555555555555',mode:'t2v',packageId:id,expectedRevision:binding.revisionId,prompt,negativePrompt:null,inputs:[],slotValues:checked.values,seed:77,parentRunId:null,relation:null,variedKnob:null}};}
const compile=payload=>compileWorkflowPackage({artifactId:payload.package.artifactId,expectedRevisionId:payload.package.expectedRevisionId,bindings:payload.bindings});
function changes(a,b,p=[]){if(JSON.stringify(a)===JSON.stringify(b))return[];if(a&&b&&typeof a==='object'&&typeof b==='object')return [...new Set([...Object.keys(a),...Object.keys(b)])].flatMap(k=>changes(a[k],b[k],[...p,k]));return[p.join('.')];}

test('v4 is six explicit graph edits beside frozen v1/v2/v3 and pins only its own sidecar',()=>{
 const raw1=readFileSync(path.resolve('templates',v1.LTX25_LAB_ATTENTION_PACKAGES[0].relativePath),'utf8');
 const rawMiddle=readFileSync(path.resolve('templates',middle.LTX25_LAB_ATTENTION_V2_PACKAGES[0].relativePath),'utf8');
 const raw2=readFileSync(path.resolve('templates',previous.LTX25_LAB_ATTENTION_V3_PACKAGES[0].relativePath),'utf8');
 const fresh=readFileSync(path.resolve('templates',v4.LTX25_LAB_ATTENTION_V4_PACKAGES[0].relativePath),'utf8');
 assert.equal(sha256Hex(raw1),'e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476');
 assert.equal(sha256Hex(rawMiddle),'cfb7ad47c54cf1f45c707f32abdb28282c68515c117ac96210f61d204fe54d54');
 assert.equal(sha256Hex(raw2),'4f053085c71d8122c8453bf1779cabcb8e5127dad4aef8283b8d06addc4de0aa');
 for(const [decl,id,raw,name,digest] of [[oldDeclaration,OLD,raw1,'cockpit-attention-v1','d73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd'],[middleDeclaration,MIDDLE,rawMiddle,'cockpit-attention-v2','1ca154ad4cbc4357359395b79acda99882db9a2425304751eaa91527d6106852'],[previousDeclaration,PREVIOUS,raw2,'cockpit-attention-v3','9ae9144dcc4f85dd0e7339e7f5a8b923bfbb2f34ba75201441751992763fca11']]){
  assert.equal(decl.packageId,id);assert.equal(decl.rawSourceSha256,sha256Hex(raw));assert.equal(decl.runtime.name,name);assert.equal(decl.runtime.sha256,digest);
 }
 assert.equal(fresh,deriveAttentionV4TemplateText(raw2));assert.throws(()=>deriveAttentionV4TemplateText(raw2+' '),/parent bytes differ/);assert.throws(()=>deriveAttentionV4TemplateText(raw1),/parent bytes differ/);
 assert.equal(sha256Hex(fresh),v4.LTX25_LAB_ATTENTION_V4_SOURCE_SHA256);assert.equal(stableJsonSha256(JSON.parse(fresh)),v4.LTX25_LAB_ATTENTION_V4_SOURCE_GRAPH_SHA256);
 assert.deepEqual(changes(JSON.parse(raw2),JSON.parse(fresh)).sort(),['1006.class_type','1007.class_type','1022.class_type','1110.class_type','1230.class_type','1230.inputs.expected_sidecar_sha256'].sort());
 for(const [node,role]of [['1007','Encode'],['1006','Conditioning'],['1022','Guider'],['1110','Guider'],['1230','Manifest']])assert.equal(JSON.parse(fresh)[node].class_type,`CockpitAttention${role}V4`);
 assert.equal(JSON.parse(fresh)['1230'].inputs.expected_sidecar_sha256,v4.LTX25_LAB_ATTENTION_V4_SIDECAR_SHA256);assert.notEqual(v4.LTX25_LAB_ATTENTION_V4_SIDECAR_SHA256,previous.LTX25_LAB_ATTENTION_V3_SIDECAR_SHA256);
 assert.equal(JSON.parse(fresh)['1230'].inputs.expected_parent_sha256,v1.LTX25_LAB_ATTENTION_PARENT_PACK_SHA256);
 assert.deepEqual(v4.LTX25_LAB_ATTENTION_V4_PACKAGES[0].declaredSlots,previous.LTX25_LAB_ATTENTION_V3_PACKAGES[0].declaredSlots);
});

test('v1/v2/v3 remain exact-addressable and v4 has an independent DGX-only offered revision',()=>{
 const old=fixture(OLD),prior=fixture(PREVIOUS),fresh=fixture(NEW);assert.notEqual(prior.binding.engine.id,fresh.binding.engine.id);assert.equal(prior.binding.revisionId,`${PREVIOUS}@sha256:4f053085c71d8122c8453bf1779cabcb8e5127dad4aef8283b8d06addc4de0aa`);assert.notEqual(old.binding.engine.id,fresh.binding.engine.id);assert.notEqual(old.binding.revisionId,fresh.binding.revisionId);
 assert.equal(old.binding.revisionId,`${OLD}@sha256:e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476`);
 for(const id of [OLD,MIDDLE,PREVIOUS,NEW])for(const host of ['dgx-spark','rtx5090'])assert.equal(labModeOffers(host).find(x=>x.mode==='t2v').engines.find(e=>e.packages.some(p=>p?.packageId===id)).offeredHere,host==='dgx-spark');
 assert.match(labPackageBinding('i2v',NEW).refusal,/does not offer/);
 assert.throws(()=>createLabRunPayload({...fresh.source,expectedRevision:old.binding.revisionId}),/revision/i);
 assert.throws(()=>createLabRunPayload({...old.source,expectedRevision:fresh.binding.revisionId}),/revision/i);
 assert.equal(isLabAttentionPackageId(OLD),true);assert.equal(isLabAttentionPackageId(NEW),true);assert.equal(isLabAttentionPackageId(NEW+'-foreign'),false);
 assert.equal(attentionSlotStringLimit(NEW+'-foreign','attentionSpans'),512);
});

test('all four exact source versions preserve prompt and seven raw selections through the actual compiler',async()=>{
 for(const id of [OLD,MIDDLE,PREVIOUS,NEW]){const {source,binding}=fixture(id);assert.deepEqual(parseLabRunSourceSnapshot(source),source);assert.equal(labRunSourceSha256(source),stableJsonSha256(source));
 const payload=createLabRunPayload(source),base=(await compile(payload)).workflow;assert.deepEqual(labRunBindings(source,binding),payload.bindings);assert.equal(payload.bindings.length,27);
 assert.equal(base['1007'].inputs.text,prompt);assert.equal(base['1007'].inputs.spans_json,spans);assert.equal(base['2201'].inputs.lora_name,adapter);
 const edits={attentionSpans:'[{"text":"walks","startUtf16":8,"endUtf16":13}]',attentionStage1Block:1,attentionStage1Callback:1,attentionStage1Rows:'[1]',attentionStage2Block:46,attentionStage2Callback:1,attentionStage2Rows:'[9]'};
 for(const [key,value]of Object.entries(edits)){const changed=(await compile(createLabRunPayload({...source,slotValues:{...source.slotValues,[key]:value}}))).workflow;assert.deepEqual(changes(base,changed),[binding.declaredSlots.find(s=>s.id===key).path.join('.')],id+':'+key);}
 }
});

test('v4 direct source and binding boundaries reject missing, stale, over-ladder and invalid Unicode selections',()=>{
 const {source,scope,binding}=fixture(NEW);
 for(const key of Object.keys(chosen)){const partial={...values};delete partial[key];assert.match(resolveLabSlotValues('t2v',partial,{...scope,houseValues:{...scope.houseValues,...chosen}}).refusal,/explicitly/);}
 for(const change of [{attentionSpans:'[{"text":"wrong","startUtf16":2,"endUtf16":7}]'},{attentionStage2Callback:31},{attentionStage1Rows:'[0,0]'}]){const bad={...source,slotValues:{...source.slotValues,...change}};assert.throws(()=>parseLabRunSourceSnapshot(bad));assert.throws(()=>labRunBindings(bad,binding));}
 assert.throws(()=>parseLabRunSourceSnapshot({...source,prompt:'x'+prompt}),/exact prompt/);assert.throws(()=>labRunBindings({...source,prompt:'x'+prompt},binding),/exact prompt/);
 assert.throws(()=>parseLabRunSourceSnapshot({...source,prompt:'\ud800'+prompt}),/Unicode|surrogate/);
 const long='q'.repeat(600),raw=JSON.stringify([{text:long,startUtf16:0,endUtf16:600}]);assert.equal(parseLabRunSourceSnapshot({...source,prompt:long,slotValues:{...source.slotValues,attentionSpans:raw}}).slotValues.attentionSpans,raw);
 assert.throws(()=>parseLabRunSourceSnapshot({...source,prompt:long,slotValues:{...source.slotValues,ordinarySlot:raw}}),/slot values/);
});

test('v4 uses existing tap adoption but cannot inherit a v1 or ordinary Prism certificate',async()=>{
 const {isLabPrismPackageId,labPrismGateFor}=await import('@/lib/comfy/ltx25-lab-prism-packages');const {labPrismCertification}=await import('@/lib/lab/prism-parity-verdicts');const {hasLabPrismPreview}=await import('@/lib/lab/lab-prism-preview');
 for(const id of [OLD,MIDDLE,PREVIOUS,NEW]){assert.equal(isLabPrismPackageId(id),true);assert.equal(labPrismGateFor(id),null);assert.equal(hasLabPrismPreview(id),false);const result=labPrismCertification({packageId:id,revisionId:fixture(id).binding.revisionId,tapsPackSha256:v1.LTX25_LAB_ATTENTION_PARENT_PACK_SHA256,tapsVerified:true,arms:[],memoryPolicy:'studio'});assert.notEqual(result.video.standing,'observational');assert.notEqual(result.audio.standing,'observational');}
});

test('isolated real admission/reproduction retain the selected version and refuse absent controls before enqueue',async()=>{
 const {admitLabRuns,reproduceLabRun}=await import('@/lib/lab/lab-run-server');const jobs=await import('@/lib/projects/gpu-job-store');const {cockpitDbPath}=await import('@/lib/server/sqlite');assert.equal(cockpitDbPath(),process.env.COCKPIT_DB_PATH);
 const noKick={hardwareProfileId:()=> 'dgx-spark',ensureWorker:()=>undefined};const ids=[];
 try{for(const id of [OLD,MIDDLE,PREVIOUS,NEW]){const {binding}=fixture(id);const request=v=>parseLabRunRequest({mode:'t2v',packageId:id,expectedRevision:binding.revisionId,prompt,negativePrompt:null,inputs:[],slotValues:v,seeds:[77]});
 const count=jobs.listActiveWorkflowPackageJobs().length;const bad={...values};delete bad.attentionSpans;await assert.rejects(admitLabRuns(request(bad),noKick),/explicitly/);assert.equal(jobs.listActiveWorkflowPackageJobs().length,count);
 const [admitted]=await admitLabRuns(request(values),noKick);ids.push(admitted.runId);const first=jobs.getJob(admitted.runId).payload.resource.sourceSnapshot;
 const repeated=await reproduceLabRun(admitted.runId,noKick);ids.push(repeated.runId);const saved=jobs.getJob(repeated.runId).payload.resource.sourceSnapshot;
 assert.equal(saved.packageId,id);assert.equal(saved.expectedRevision,binding.revisionId);assert.equal(saved.prompt,prompt);assert.deepEqual(saved.slotValues,first.slotValues);
 }}finally{for(const id of ids)jobs.failWorkflowPackageJobAdmission({id,resourceType:'lab-run',resourceId:id},'isolated fixture complete');}
});

test('public ASCII/astral fixtures are regenerated exactly by the real source/payload/compiler owners',async()=>{
 const saved=JSON.parse(readFileSync(path.resolve('tests/fixtures/prism-attention-v4-compiled.json'),'utf8'));
 assert.equal(saved.version,1);assert.equal(saved.synthetic,true);assert.equal(saved.packageId,NEW);
 assert.deepEqual(saved.cases.map(c=>c.name),['ascii','integral-json-number-spelling','astral-prefix-and-selected-astral','escaped-selected-astral','combining-sequence','repeated-word-second-occurrence']);
 for(const entry of saved.cases){
  const source=parseLabRunSourceSnapshot(entry.sourceSnapshot);assert.deepEqual(source,entry.sourceSnapshot);assert.equal(labRunSourceSha256(source),entry.sourceSha256);
  const binding=labPackageBinding('t2v',source.packageId).binding;assert.equal(saved.revisionId,binding.revisionId);
  const resolved=resolveLabSlotValues('t2v',source.slotValues,{declaredSlotIds:binding.declaredSlots.map(s=>s.id),engineId:binding.engine.id,houseValues:labPackageHouseValues('t2v',NEW),prompt:source.prompt});assert.deepEqual(resolved.values,source.slotValues);
  const payload=createLabRunPayload(source);assert.deepEqual(payload.bindings,entry.bindings);
  const graph=(await compile(payload)).workflow;assert.deepEqual(graph,entry.compiledGraph);assert.equal(stableJsonSha256(graph),entry.compiledGraphSha256);
  assert.equal(graph['1007'].class_type,'CockpitAttentionEncodeV4');assert.equal(graph['1007'].inputs.text,entry.wire.prompt);assert.equal(graph['1007'].inputs.spans_json,entry.wire.spansJson);
  assert.equal(sha256Hex(entry.wire.prompt),entry.wire.promptUtf8Sha256);assert.equal(sha256Hex(entry.wire.spansJson),entry.wire.spansJsonUtf8Sha256);
  for(const span of JSON.parse(entry.wire.spansJson)){assert.deepEqual(Object.keys(span),['text','startUtf16','endUtf16']);assert.equal(source.prompt.slice(span.startUtf16,span.endUtf16),span.text);}
 }
 assert.equal(saved.cases[1].wire.spansJson,' [{ "text":"probe", "startUtf16":4.0,"endUtf16":9e0 }] ');
 assert.deepEqual([...saved.cases[0].wire.prompt.slice(-2)].map(c=>c.charCodeAt(0)),[13,10]);
 assert.deepEqual(JSON.parse(saved.cases[2].wire.spansJson),JSON.parse(saved.cases[3].wire.spansJson));assert.notEqual(saved.cases[2].wire.spansJson,saved.cases[3].wire.spansJson);
 for(const entry of saved.cases) for(const node of ['1022','1110']) {assert.equal(entry.compiledGraph[node].inputs.query_rows_json,'[0.0,3e0,5]');assert.equal(entry.compiledGraph[node].inputs.block_index,0);}
 assert.equal(saved.cases[2].wire.prompt,'😀  probe walks 🎬');assert.equal(JSON.parse(saved.cases[2].wire.spansJson)[1].text,'🎬');
});

test('v4 source preserves equivalent integral JSON spellings while refusing invalid or ambiguous requested indices',()=>{
 const {source,binding}=fixture(NEW);
 const allowed='[0.0,3e0,5,8,16,32,64,131071]';
 const valid={...source,slotValues:{...source.slotValues,attentionStage1Rows:allowed,attentionStage2Rows:allowed}};
 assert.equal(parseLabRunSourceSnapshot(valid).slotValues.attentionStage1Rows,allowed);assert.equal(labRunBindings(valid,binding).find(b=>b.slotId==='attentionStage1Rows')?.value,allowed);
 for(const raw of ['[0,1,2,3,4,5,6,7,8]','[131072]','[-1]','[0.5]','[true]','[null]','[1e309]','[NaN]','[0,0.0]']){
  const bad={...source,slotValues:{...source.slotValues,attentionStage1Rows:raw}};assert.throws(()=>parseLabRunSourceSnapshot(bad),undefined,raw);assert.throws(()=>labRunBindings(bad,binding),undefined,raw);
 }
 for(const raw of ['[{"text":"probe","startUtf16":true,"endUtf16":7}]','[{"text":"probe","startUtf16":2.5,"endUtf16":7}]','[{"text":"probe","startUtf16":2,"endUtf16":1e309}]'])assert.throws(()=>parseLabRunSourceSnapshot({...source,slotValues:{...source.slotValues,attentionSpans:raw}}));
});
