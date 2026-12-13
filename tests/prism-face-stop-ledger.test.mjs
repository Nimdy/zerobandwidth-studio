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
const {OFFERED_EARLY_FACE_STOP_POLICY}=await import('@/lib/lab/lab-early-face-policy');
const {assessPrismFaceStop,prismFaceStopEventKey}=await import('@/lib/receipts/prism-face-stop');
const {WORKFLOW_CATALOG_MANIFEST}=await import('@/lib/comfy/workflow-catalog-manifest');
const {createRecipeQualificationRecord}=await import('@/lib/qualification/recipe-qualification-record');
const {insertRecipeQualificationRecordWithinTransaction,readRecipeQualificationRecordFromDb}=await import('@/lib/qualification/recipe-qualification-store');
const {executionMemoryFixture}=await import('./execution-memory-fixtures.mjs');
const {executionMemoryEventKey}=await import('@/lib/receipts/execution-memory');
const epoch='prism-face-stop-receipt-fixture-v1',at='2026-09-30T10:00:00.000Z',outputSha='9'.repeat(64),db=cockpitDb();
const append=(runId,key,link,payload,state='present')=>appendGenerationReceiptEvidence({runId,evidenceEpoch:readGenerationReceipt(runId).evidenceEpoch,eventKey:key,link,state,payload,recordedAt:at});
async function fixture(status='failed'){
 const f=await prismFaceFixture(),entry=WORKFLOW_CATALOG_MANIFEST.find(p=>p.id===f.authority.packageId);assert.ok(entry.modelManifest);
 const {admitLabRuns}=await import('@/lib/lab/lab-run-server'),{parseLabRunRequest}=await import('@/lib/lab/lab-run-contract');
 const [admitted]=await admitLabRuns(parseLabRunRequest({mode:'t2v',packageId:entry.id,expectedRevision:`${entry.id}@sha256:${entry.expectedRawSha256}`,prompt:'Synthetic receipt test only.',inputs:[],slotValues:{width:1920,height:1088,durationSeconds:5,fps:24},seeds:[77],earlyFaceObservation:OFFERED_EARLY_FACE_STOP_POLICY}),{ensureWorker(){},hardwareProfileId:()=> 'dgx-spark'});
 const runId=admitted.runId,initial=readGenerationReceipt(runId),evidenceEpoch=initial.evidenceEpoch;
 assert.equal(initial.status,'available',initial.message);
 // Use the real frozen source and compiled graph; all execution/output facts below are synthetic.
 const pack=initial.links['workflow-package'].latestEvent.payload,graph=initial.links['submitted-graph'].latestEvent.payload.candidateGraph;
 db.prepare('UPDATE cockpit_jobs SET status=?,prompt_id=? WHERE id=?').run(status,runId,runId);
 const graphPayload={contractVersion:1,promptId:runId,graph,graphSha256:stableJsonSha256(graph)};
 const accepted=appendGenerationReceiptEvidence({runId,evidenceEpoch,eventKey:'submitted-graph:accepted',link:'submitted-graph',state:'present',payload:graphPayload,recordedAt:at});
 const receipt=readGenerationReceipt(runId);assert.equal(receipt.status,'available',receipt.message);
 const authority=prismFaceAuthorityFromReceipt(receipt.history,receipt.run);
 const observation=(index=1)=>{const r=f.record(index);r.authority=structuredClone(authority);Object.assign(r.tiny.source,{runId,promptId:runId});Object.assign(r.faces.source,{runId,promptId:runId,packageId:authority.packageId,revisionId:authority.revisionId,submittedGraphSha256:authority.submittedGraphSha256});r.faces.frames.forEach(frame=>frame.faces=[]);const manifest={version:1,recordSha256:stableJsonSha256(r),images:r.tiny.frames};return {...r,bundle:{manifestSha256:stableJsonSha256(manifest),manifest}};};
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

function decide(f){for(const i of [1,2]){const report=f.observation(i);append(f.runId,prismFaceEventKey(report),'measurements',report);}const receipt=readGenerationReceipt(f.runId);assert.equal(receipt.status,'available',receipt.message);const a=assessPrismFaceStop(receipt.history,receipt.run);assert.equal(a.state,'eligible');const d={contractVersion:1,scope:'prism-face-stop',action:'request-stop',criterion:'six-measured-zero-face-frames',authority:a.authority,decidedAt:at,decisionWorkerGeneration:3,reports:a.reports,counts:a.counts};return d;}
for(const status of ['failed','stopped','succeeded'])
  test(`actual ledger preserves ${status} Stop decision without output and replays exactly once`,async()=>{const f=await fixture(status),d=decide(f),first=append(f.runId,prismFaceStopEventKey(d),'measurements',d);assert.equal(first.inserted,true);assert.equal(append(f.runId,prismFaceStopEventKey(d),'measurements',d).inserted,false);const r=readGenerationReceipt(f.runId);assert.equal(r.status,'available',r.message);assert.deepEqual(r.faceStopDecisions,[d]);assert.equal(r.links['output-artifact'].state,'not-run');assert.equal(r.run.status,status);});
for(const sql of [false,true])
  test(`${sql?'direct SQL':'TS'} valid Stop decisions remain additive and cannot supply output measurement`,async()=>{const f=await fixture('succeeded'),d=decide(f);append(f.runId,prismFaceStopEventKey(d),'measurements',d);const q=qualify(f);(sql?direct:v=>insertRecipeQualificationRecordWithinTransaction(db,v))(q);assert.deepEqual(readRecipeQualificationRecordFromDb(db,q.qualificationId),q);});
for(const sql of [false,true])
  test(`${sql?'direct SQL':'TS'} explicit Stop measurementEventId is refused`,async()=>{const f=await fixture('succeeded'),d=decide(f),e=append(f.runId,prismFaceStopEventKey(d),'measurements',d).event,q=qualify(f,{measurementsEventId:e.eventId,measurementSetSha256:'1'.repeat(64),instrumentManifestSha256:'2'.repeat(64)});assert.throws(()=>sql?direct(q):insertRecipeQualificationRecordWithinTransaction(db,q));assert.equal(readRecipeQualificationRecordFromDb(db,q.qualificationId),null);});
for(const field of ['sourceSha256','acceptedEventId','submittedGraphSha256','modelManifestSha256','policySha256'])
  test(`forged decision ${field} never supplies readiness`,async()=>{const f=await fixture('succeeded'),d=decide(f),q=qualify(f);d.authority[field]='0'.repeat(64);rawEvent(f,d,prismFaceStopEventKey(d));assert.equal(readGenerationReceipt(f.runId).status,'unavailable');assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,q));assert.throws(()=>direct(q));});
for(const scenario of ['count','event','payload','bundle','unknown-version','duplicate','malformed-memory'])
  test(`direct trigger and writer reject ${scenario} alongside decision`,async()=>{const f=await fixture('succeeded'),d=decide(f),q=qualify(f);let key=prismFaceStopEventKey(d);if(scenario==='count')d.counts[0][0]=1;if(scenario==='event')d.reports[0].eventId='0'.repeat(64);if(scenario==='payload')d.reports[0].payloadSha256='0'.repeat(64);if(scenario==='bundle')d.reports[0].bundleManifestSha256='0'.repeat(64);if(scenario==='unknown-version')key=key.replace(':v1:',':v2:');rawEvent(f,d,key);if(scenario==='duplicate')rawEvent(f,d,key+':duplicate');if(scenario==='malformed-memory')rawEvent(f,executionMemoryFixture(f.runId,f.runId,f.authority.submittedGraphSha256),'measurements:execution-memory:v1:'+'0'.repeat(64));assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,q));assert.throws(()=>direct(q));});
