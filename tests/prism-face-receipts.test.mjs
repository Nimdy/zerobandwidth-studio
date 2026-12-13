import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {randomUUID} from 'node:crypto';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'prism-face-ledger-'));
process.env.COCKPIT_DB_PATH=path.join(tmp,'cockpit.db');
for(const [key,name]of Object.entries({ZB_TEST_PROJECT_DATA_DIR:'projects',ZB_TEST_INGREDIENTS_DATA_DIR:'ingredients',COMFY_INPUT_DIR:'input',COMFY_OUTPUT_DIR:'output',COMFY_MODELS_DIR:'models'})){process.env[key]=path.join(tmp,name);fs.mkdirSync(process.env[key]);}
const previousFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('No network in receipt contract tests');};
after(()=>{globalThis.fetch=previousFetch;fs.rmSync(tmp,{recursive:true,force:true});});
const {cockpitDb,cockpitDbPath}=await import('@/lib/server/sqlite');assert.equal(cockpitDbPath(),path.join(tmp,'cockpit.db'),'DB owner must resolve inside disposable scratch before initialization');
const {stableJsonSha256}=await import('@/lib/comfy/template-parity');
const {initializeGenerationReceipt,appendGenerationReceiptEvidence}=await import('@/lib/receipts/ledger');
const {readGenerationReceipt}=await import('@/lib/receipts/read');
const {assertPrismFaceObservation,prismFaceAuthorityFromReceipt,prismFaceEventKey}=await import('@/lib/receipts/prism-face-observation');
const {prismFaceFixture}=await import('./prism-face-fixtures.mjs');
const {WORKFLOW_CATALOG_MANIFEST}=await import('@/lib/comfy/workflow-catalog-manifest');
const {createRecipeQualificationRecord}=await import('@/lib/qualification/recipe-qualification-record');
const {insertRecipeQualificationRecordWithinTransaction,readRecipeQualificationRecordFromDb}=await import('@/lib/qualification/recipe-qualification-store');
const {executionMemoryFixture}=await import('./execution-memory-fixtures.mjs');
const {executionMemoryEventKey}=await import('@/lib/receipts/execution-memory');
const epoch='prism-face-receipt-fixture-v1',at='2026-09-30T10:00:00.000Z',outputSha='9'.repeat(64),db=cockpitDb();
const append=(runId,key,link,payload,state='present')=>appendGenerationReceiptEvidence({runId,evidenceEpoch:readGenerationReceipt(runId).evidenceEpoch,eventKey:key,link,state,payload,recordedAt:at});
async function fixture(status='failed'){
 const f=await prismFaceFixture(),entry=WORKFLOW_CATALOG_MANIFEST.find(p=>p.id===f.authority.packageId);assert.ok(entry.modelManifest);
 const {admitLabRuns}=await import('@/lib/lab/lab-run-server'),{parseLabRunRequest}=await import('@/lib/lab/lab-run-contract');
 const [admitted]=await admitLabRuns(parseLabRunRequest({mode:'t2v',packageId:entry.id,expectedRevision:`${entry.id}@sha256:${entry.expectedRawSha256}`,prompt:'Synthetic receipt test only.',inputs:[],slotValues:{width:1920,height:1088,durationSeconds:5,fps:24},seeds:[77],earlyFaceObservation:f.source.earlyFaceObservation}),{ensureWorker(){},hardwareProfileId:()=> 'dgx-spark'});
 const runId=admitted.runId,initial=readGenerationReceipt(runId),evidenceEpoch=initial.evidenceEpoch;
 assert.equal(initial.status,'available',initial.message);
 // Use the real frozen source and compiled graph; all execution/output facts below are synthetic.
 const pack=initial.links['workflow-package'].latestEvent.payload,graph=initial.links['submitted-graph'].latestEvent.payload.candidateGraph;
 db.prepare('UPDATE cockpit_jobs SET status=?,prompt_id=? WHERE id=?').run(status,runId,runId);
 const graphPayload={contractVersion:1,promptId:runId,graph,graphSha256:stableJsonSha256(graph)};
 const accepted=appendGenerationReceiptEvidence({runId,evidenceEpoch,eventKey:'submitted-graph:accepted',link:'submitted-graph',state:'present',payload:graphPayload,recordedAt:at});
 const receipt=readGenerationReceipt(runId);assert.equal(receipt.status,'available',receipt.message);
 const authority=prismFaceAuthorityFromReceipt(receipt.history,receipt.run);
 const observation=(index=1)=>{const r=f.record(index);r.authority=structuredClone(authority);Object.assign(r.tiny.source,{runId,promptId:runId});Object.assign(r.faces.source,{runId,promptId:runId,packageId:authority.packageId,revisionId:authority.revisionId,submittedGraphSha256:authority.submittedGraphSha256});return {...r,bundle:null};};
 return{...f,runId,evidenceEpoch,pack,graph,authority,accepted,graphPayload,observation};
}
function qualify(f,extra={}){
 const executed=append(f.runId,'executed-graph:fixture','executed-graph',f.graphPayload).event;
 const output=append(f.runId,'output:fixture','output-artifact',{contractVersion:1,artifactId:`sha256:${outputSha}`,role:'generated-video',ordinal:0,mediaKind:'video',sha256:outputSha,byteLength:1024,locator:{filename:'synthetic.mp4',subfolder:f.runId,type:'output'}}).event;
 const verdict=append(f.runId,'human:fixture','human-verdict',{contractVersion:1,artifactSha256:outputSha,verdict:'pass',disposition:'approved',actor:'synthetic-fixture'}).event;
 const intent=append(f.runId,'qualification:experiment','intent',{contractVersion:1,rawIntent:{runDiscipline:'experiment'}}).event;
 const history=readGenerationReceipt(f.runId).history,find=key=>history.find(e=>e.eventKey===key);
 const scope={seed:77},settings={outputRole:'generated-video'};
 return createRecipeQualificationRecord({scope:{id:'prism-face-test',statement:'Synthetic receipt guard fixture only.',constraints:scope,constraintsSha256:stableJsonSha256(scope),limitations:['No visual or runtime qualification is claimed.']},evidenceEpoch:f.evidenceEpoch,recipe:{id:'prism-face-test',version:'1'},workflowPackage:{artifactId:f.pack.packageId,revisionId:f.pack.revisionId,rawSourceSha256:f.pack.rawSourceSha256,sourceGraphSha256:f.pack.sourceGraphSha256},modelManifest:f.pack.modelManifest,declaredSettings:{snapshot:settings,snapshotSha256:stableJsonSha256(settings)},requiredInputs:[],promptAuthorship:'guided',evidenceCriteria:[{id:'synthetic-fixture',version:'1',statement:'Exercises the real SQL and TS receipt guard.'}],qualifyingRuns:[{runId:f.runId,intentEventId:intent.eventId,workflowPackageEventId:find('initial:workflow-package').eventId,declaredBindingsEventId:find('initial:declared-bindings').eventId,submittedGraphEventId:f.accepted.event.eventId,executedGraphEventId:executed.eventId,outputArtifactEventId:output.eventId,outputArtifactSha256:outputSha,measurementsEventId:null,measurementSetSha256:null,instrumentManifestSha256:null,humanVerdictEventId:verdict.eventId,humanVerdictPayloadSha256:verdict.payloadSha256,verdict:'pass',disposition:'approved',...extra}],issuedBy:'synthetic-fixture',issuedAt:at});
}
function direct(record){return db.prepare(`INSERT INTO recipe_qualification_records(schema_version,qualification_id,qualification_sha256,policy_id,policy_version,scope_id,scope_constraints_sha256,evidence_epoch,recipe_id,recipe_version,workflow_package_revision,model_manifest_sha256,declared_settings_sha256,prompt_authorship,issued_by,issued_at,record_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(record.version,record.qualificationId,record.qualificationSha256,record.policy.id,record.policy.version,record.scope.id,record.scope.constraintsSha256,record.evidenceEpoch,record.recipe.id,record.recipe.version,record.workflowPackage.revisionId,record.modelManifest.manifestSha256,record.declaredSettings.snapshotSha256,record.promptAuthorship,record.issuedBy,record.issuedAt,JSON.stringify(record));}
function rawEvent(f,payload,key=prismFaceEventKey(payload),state='present'){
 const eventId=stableJsonSha256({id:randomUUID(),payload}),sha=stableJsonSha256(payload);
 db.prepare(`INSERT INTO generation_receipt_events(schema_version,event_id,event_key,run_id,evidence_epoch,link,state,payload_sha256,payload_json,recorded_at) VALUES(1,?,?,?,?,'measurements',?,?,?,?)`).run(eventId,key,f.runId,f.evidenceEpoch,state,sha,JSON.stringify(payload),at);return{eventId,payloadSha256:sha};
}
for(const status of ['failed','stopped','succeeded'])test(`advisory facts on ${status} Run survive without output and exact retries append once`,async()=>{
 const f=await fixture(status),p=f.observation(),first=append(f.runId,prismFaceEventKey(p),'measurements',p),before=readGenerationReceipt(f.runId);
 assert.equal(first.inserted,true);assert.equal(append(f.runId,prismFaceEventKey(p),'measurements',structuredClone(p)).inserted,false);assert.equal(before.status,'available',before.message);assert.equal(before.run.status,status);assert.equal(before.links['output-artifact'].state,'not-run');assert.deepEqual(before.faceObservations,[p]);assert.deepEqual(before.memoryObservations,[]);
 const changed=structuredClone(p);changed.reason='different';changed.status='unavailable';assert.throws(()=>append(f.runId,prismFaceEventKey(changed),'measurements',changed),/different|conflict|already|immutable/i);
 assert.equal(readGenerationReceipt(f.runId).history.length,before.history.length);
});
for(const [name,mutate]of [
 ['wrong pixel width',p=>p.faces.frames[0].width=959],['wrong pixel height',p=>p.faces.frames[1].height=543],['foreign source',p=>p.faces.source.runId=randomUUID()],['face model pin',p=>p.faces.instrument.models['det_10g.onnx']='0'.repeat(64)],['tiny weight pin',p=>p.tiny.weightsSha256='0'.repeat(64)],['tiny extra key',p=>p.tiny.extra='hidden'],['runtime extra key',p=>p.tiny.runtime.extra='hidden'],['tap SHA',p=>p.tap.sha256='0'.repeat(64)],['index SHA',p=>p.tap.indexSha256='0'.repeat(64)],['pack SHA',p=>p.tap.packSha256='0'.repeat(64)],['callback mapping',p=>p.samplerStep=3],['bundle digest',p=>p.bundle={manifestSha256:'0'.repeat(64),manifest:{version:1,recordSha256:'0'.repeat(64),images:[]}}],
])test(`closed face evidence refuses ${name} before append`,async()=>{const f=await fixture(),p=f.observation();mutate(p);assert.throws(()=>append(f.runId,prismFaceEventKey(p),'measurements',p));assert.deepEqual(readGenerationReceipt(f.runId).faceObservations,[]);});
for(const field of ['sourceSha256','acceptedEventId','acceptedPayloadSha256','submittedGraphSha256','modelManifestSha256'])test(`reader refuses a self-consistent report with foreign ${field}`,async()=>{
 const f=await fixture(),p=f.observation();p.authority[field]='0'.repeat(64);if(field==='submittedGraphSha256')p.faces.source.submittedGraphSha256=p.authority[field];
 append(f.runId,prismFaceEventKey(p),'measurements',p);const r=readGenerationReceipt(f.runId);assert.equal(r.status,'unavailable');assert.equal(r.unavailableReason,'receipt-corrupt');assert.deepEqual(r.faceObservations,[]);
});
test('accepted sampler/tap boundary must be exact even if its new graph hash is coherent',async()=>{const f=await prismFaceFixture();for(const mutate of [g=>g['1023'].inputs.guider=['1022',0],g=>g['1201'].inputs.label='stage2',g=>g['1022'].inputs.real_pass='batched']){const h=structuredClone(f.history),e=h.find(e=>e.eventKey==='submitted-graph:accepted');mutate(e.payload.graph);e.payload.graphSha256=stableJsonSha256(e.payload.graph);e.payloadSha256=stableJsonSha256(e.payload);assert.throws(()=>prismFaceAuthorityFromReceipt(h,{id:f.runId,promptId:f.runId}));}});
for(const directWrite of [false,true])test(`${directWrite?'direct SQL':'TS'} qualification ignores a valid face report but does not use it as output measurement`,async()=>{
 const f=await fixture('succeeded'),p=f.observation();append(f.runId,prismFaceEventKey(p),'measurements',p);const q=qualify(f);if(directWrite)direct(q);else insertRecipeQualificationRecordWithinTransaction(db,q);assert.deepEqual(readRecipeQualificationRecordFromDb(db,q.qualificationId),q);assert.equal(q.qualifyingRuns[0].measurementsEventId,null);
});
for(const directWrite of [false,true])test(`${directWrite?'direct SQL':'TS'} rejects an explicit advisory measurementsEventId`,async()=>{
 const f=await fixture('succeeded'),p=f.observation(),e=append(f.runId,prismFaceEventKey(p),'measurements',p).event,q=qualify(f,{measurementsEventId:e.eventId,measurementSetSha256:'1'.repeat(64),instrumentManifestSha256:'2'.repeat(64)});
 assert.throws(()=>directWrite?direct(q):insertRecipeQualificationRecordWithinTransaction(db,q),/advisory|malformed|Measurement/i);assert.equal(readRecipeQualificationRecordFromDb(db,q.qualificationId),null);
});
for(const scenario of ['malformed-face','foreign-authority','unknown-face-version','failed-face-state','ordinary-output','malformed-memory'])test(`both qualification writers refuse ${scenario} when measurements are omitted`,async()=>{
 const f=await fixture('succeeded'),p=f.observation(),q=qualify(f);let payload=p,key=prismFaceEventKey(p),state='present';
 if(scenario==='malformed-face')p.faces.frames[0].width=111;
 if(scenario==='foreign-authority')p.authority.acceptedEventId='0'.repeat(64);
 if(scenario==='unknown-face-version')key=key.replace(':v1:',':v2:');
 if(scenario==='failed-face-state')state='failed';
 if(scenario==='ordinary-output'){payload={contractVersion:1,artifactSha256:outputSha,measurements:[{instrument:{id:'fixture',version:'1'},name:'fixtureValue',value:1,visibilityLimits:null}]};key='measurements:output';}
 if(scenario==='malformed-memory'){payload=executionMemoryFixture(f.runId,f.runId,f.authority.submittedGraphSha256);key='measurements:execution-memory:v1:'+'0'.repeat(64);}
 rawEvent(f,payload,key,state);assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,q));assert.throws(()=>direct(q),/malformed or unreceipted/);assert.equal(readRecipeQualificationRecordFromDb(db,q.qualificationId),null);
});
test('valid legacy memory and output measurements retain their independent receipt projection',async()=>{
 const f=await fixture(),memory=executionMemoryFixture(f.runId,f.runId,f.authority.submittedGraphSha256);append(f.runId,executionMemoryEventKey(memory),'measurements',memory);
 const old={contractVersion:1,artifactSha256:outputSha,measurements:[{instrument:{id:'fixture',version:'1'},name:'fixtureValue',value:1,visibilityLimits:null}]};append(f.runId,'measurements:legacy','measurements',old);const r=readGenerationReceipt(f.runId);assert.equal(r.status,'available',r.message);assert.deepEqual(r.faceObservations,[]);assert.deepEqual(r.memoryObservations,[memory]);assert.deepEqual(r.links.measurements.latestEvent.payload,old);
});


test('both callbacks retain distinct attempt identity; reusing a token makes the receipt unavailable',async()=>{
 for(const duplicate of [false,true]){const f=await fixture(),first=f.observation(1),second=f.observation(2);if(duplicate)second.attempt.token=first.attempt.token;
  append(f.runId,prismFaceEventKey(first),'measurements',first);append(f.runId,prismFaceEventKey(second),'measurements',second);
  const receipt=readGenerationReceipt(f.runId);assert.equal(receipt.status,duplicate?'unavailable':'available');assert.equal(receipt.faceObservations.length,duplicate?0:2);
 }
});
test('unavailable and cancelled facts remain explicit nulls, and a complete bundle binds the original record',async()=>{
 for(const status of ['unavailable','cancelled']){const f=await fixture('stopped'),p=f.observation();Object.assign(p,{status,reason:'Explicit fixture cancellation.',tap:null,tiny:null,faces:null});p.attempt.startedAt=null;append(f.runId,prismFaceEventKey(p),'measurements',p);assert.deepEqual(readGenerationReceipt(f.runId).faceObservations,[p]);}
 const f=await fixture(),p=f.observation(),{bundle,...record}=p;
 const manifest={version:1,recordSha256:stableJsonSha256(record),images:p.tiny.frames};p.bundle={manifestSha256:stableJsonSha256(manifest),manifest};assert.doesNotThrow(()=>assertPrismFaceObservation(p,f.runId));
 append(f.runId,prismFaceEventKey(p),'measurements',p);assert.deepEqual(readGenerationReceipt(f.runId).faceObservations,[p]);
 p.attempt.completedAt='2026-09-30T10:00:02.000Z';assert.throws(()=>assertPrismFaceObservation(p,f.runId));
});
