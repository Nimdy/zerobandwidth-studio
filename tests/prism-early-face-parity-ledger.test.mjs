import test,{after} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'early-face-parity-ledger-'));process.env.COCKPIT_DB_PATH=path.join(tmp,'cockpit.db');for(const [key,name]of Object.entries({ZB_TEST_PROJECT_DATA_DIR:'projects',ZB_TEST_INGREDIENTS_DATA_DIR:'ingredients',COMFY_INPUT_DIR:'input',COMFY_OUTPUT_DIR:'output',COMFY_MODELS_DIR:'models'})){process.env[key]=path.join(tmp,name);fs.mkdirSync(process.env[key]);}after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const {cockpitDb,cockpitDbPath}=await import('../lib/server/sqlite.ts');assert.equal(cockpitDbPath(),path.join(tmp,'cockpit.db'),'Effective DB must be disposable before initialization');
const {initializeGenerationReceipt,appendGenerationReceiptEvidence}=await import('../lib/receipts/ledger.ts');
const {readGenerationReceipt}=await import('../lib/receipts/read.ts');
const {readWorkflowPackageRuntimeCheckpoint}=await import('../lib/receipts/workflow-package-runtime.ts');
const {earlyFaceParityFixture}=await import('./prism-early-face-parity-fixtures.mjs');
const {ingestPrismParityVerdict}=await import('../lib/lab/prism-parity-intake-server.ts');
const {readCompletedEarlyFacePrismRuntimeRecords}=await import('../lib/lab/prism-early-face-parity-reader.ts');
const {stableJsonSha256}=await import('../lib/comfy/template-parity.ts');
const {prismFaceFixture}=await import('./prism-face-fixtures.mjs');
const {prismFaceAuthorityFromReceipt}=await import('../lib/receipts/prism-face-observation.ts');
const {WORKFLOW_CATALOG_MANIFEST}=await import('../lib/comfy/workflow-catalog-manifest.ts');
const {createRecipeQualificationRecord}=await import('../lib/qualification/recipe-qualification-record.ts');
const {insertRecipeQualificationRecordWithinTransaction,readRecipeQualificationRecordFromDb}=await import('../lib/qualification/recipe-qualification-store.ts');
const epoch='prism-early-face-parity-qualification-fixture',at='2026-09-30T10:00:00.000Z',outputSha='9'.repeat(64),db=cockpitDb();
const append=(runId,key,link,payload,state='present')=>appendGenerationReceiptEvidence({runId,evidenceEpoch:readGenerationReceipt(runId).evidenceEpoch,eventKey:key,link,state,payload,recordedAt:at});
test('v4 uses real ledger SAVEPOINT, exact idempotency/rollback and readonly query, preserving missing-output readiness',async()=>{
 const s=await earlyFaceParityFixture(),db=cockpitDb(),epoch=s.rows[s.runId].receipt.evidenceEpoch,at='2026-09-30T00:00:00Z';
 db.prepare("INSERT INTO cockpit_jobs(id,kind,job_class,status,project_id,payload_json,result_json,created_at,updated_at) VALUES(?,'render-stage','gpu','succeeded','__library__','{}','{}',?,?)").run(s.runId,at,at);initializeGenerationReceipt({runId:s.runId,evidenceEpoch:epoch});
 const {commit,append,...reads}=s.d,first=await ingestPrismParityVerdict(s.runId,s.bytes(),reads);assert.equal(first.inserted,true);assert.equal(db.isTransaction,false);
 const receipt=readGenerationReceipt(s.runId);assert.equal(receipt.status,'available',receipt.message);assert.equal(receipt.links['output-artifact'].state,'not-run');assert.throws(()=>readWorkflowPackageRuntimeCheckpoint({runId:s.runId,evidenceEpoch:epoch}));
 const event=receipt.history.find(e=>e.eventId===first.eventId);assert.equal(event.payload.measurements[0].value.source.content,new TextDecoder().decode(s.bytes()));
 const records=readCompletedEarlyFacePrismRuntimeRecords(s.runId,{...reads,readReceipt:id=>{const r=s.d.readReceipt(id);if(id===s.runId)r.history.push(event);return r;}});assert.equal(records.length,1);assert.equal(records[0].state,'pass');assert.equal(records[0].certifies,false);
 const again=await ingestPrismParityVerdict(s.runId,s.bytes(),reads);assert.equal(again.inserted,false);assert.equal(again.eventId,first.eventId);assert.equal(readGenerationReceipt(s.runId).history.length,receipt.history.length);
 assert.throws(()=>db.prepare('UPDATE generation_receipt_events SET payload_json=? WHERE event_id=?').run('{}',first.eventId),/immutable|append|update|readonly/i);
 const malformed=structuredClone(event.payload);malformed.measurements[0].value.source.content+=' ';assert.throws(()=>appendGenerationReceiptEvidence({runId:s.runId,evidenceEpoch:epoch,eventKey:event.eventKey,link:'measurements',state:'present',payload:malformed}),/content address/);
 const retry=new TextEncoder().encode(new TextDecoder().decode(s.bytes())+' ');await assert.rejects(ingestPrismParityVerdict(s.runId,retry,{...reads,append:input=>{appendGenerationReceiptEvidence(input);throw Error('simulated after append');}}),/simulated after append/);assert.equal(db.isTransaction,false);assert.equal(readGenerationReceipt(s.runId).history.length,receipt.history.length);
 // Even bypassing the TS writer cannot grant a usable receipt from a malformed reserved payload.
 const broken=structuredClone(event.payload);broken.measurements[0].value.version=999;
 const {stableJsonSha256}=await import('../lib/comfy/template-parity.ts');
 db.prepare("INSERT INTO generation_receipt_events(schema_version,event_id,event_key,run_id,evidence_epoch,link,state,payload_sha256,payload_json,recorded_at) VALUES(1,?,?,?,?,'measurements','present',?,?,?)").run('c'.repeat(64),'measurements:prism-parity:v2:'+'d'.repeat(64),s.runId,epoch,stableJsonSha256(broken),JSON.stringify(broken),at);
 const invalid=readGenerationReceipt(s.runId);assert.equal(invalid.status,'unavailable');assert.equal(invalid.unavailableReason,'receipt-corrupt');
});


async function qualificationFixture(status='failed'){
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

test('real TS and direct qualification trigger cannot select v4 workload parity as an output measurement',async()=>{
 const f=await qualificationFixture('succeeded'),s=await earlyFaceParityFixture({observeRunId:f.runId});
 // Sanitary synthetic receipt facts exercise the real reserved-payload contract;
 // generation reads remain injected. No CPU inference or parity measurement is claimed.
 const result=await ingestPrismParityVerdict(s.runId,s.bytes(),s.d),write=s.writes[0];
 const e=append(f.runId,write.eventKey,'measurements',write.payload).event;
 const q=qualify(f,{measurementsEventId:e.eventId,measurementSetSha256:'1'.repeat(64),instrumentManifestSha256:'2'.repeat(64)});
 assert.throws(()=>insertRecipeQualificationRecordWithinTransaction(db,q),/workload parity|measurement readiness/i);
 assert.throws(()=>direct(q),/malformed or unreceipted/);
 assert.equal(readRecipeQualificationRecordFromDb(db,q.qualificationId),null);
 assert.equal(result.scope.concurrency,'not-established');
});
