import {test,after} from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import os from 'node:os';import path from 'node:path';
const tmp=mkdtempSync(path.join(os.tmpdir(),'prism-attention-ledger-'));process.env.COCKPIT_DB_PATH=path.join(tmp,'cockpit.db');
const {cockpitDb}=await import('@/lib/server/sqlite');let db;
const {stableJsonSha256,sha256Hex}=await import('@/lib/comfy/template-parity');
const {readWorkflowPackageRuntimeCheckpoint}=await import('@/lib/receipts/workflow-package-runtime');
const {readGenerationReceipt}=await import('@/lib/receipts/read');
const {generationReceiptEventContent}=await import('@/lib/receipts/types');
const {foldPrismAttentionObservations}=await import('@/lib/receipts/prism-attention-fold');
const attentionParsers=await import('@/lib/receipts/prism-attention');
const {assertPrismAttentionObservation}=attentionParsers;
const {seedAttentionReceipt,epoch,at}=await import('./prism-attention-ledger-fixtures.mjs');
const {attentionReceiptFixture,rehash}=await import('./prism-attention-receipt-fixtures.mjs');
const oldFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('No network in attention receipt tests');};
after(()=>{globalThis.fetch=oldFetch;rmSync(tmp,{recursive:true,force:true});});
const within=fn=>{db=cockpitDb();try{return fn(seedAttentionReceipt(db));}finally{db.close();delete globalThis.__zerobandwidthCockpitSqlite;delete globalThis.__zerobandwidthCockpitSqliteSchemaRevision;for(const tail of ['', '-wal', '-shm'])rmSync(path.join(tmp,'cockpit.db'+tail),{force:true});}};
const rows=runId=>db.prepare('SELECT * FROM generation_receipt_events WHERE run_id=? ORDER BY sequence').all(runId);
function rawEvent(f,payload,key='measurements:prism-attention:v1:stage1',state='present'){
 const payloadSha256=stableJsonSha256(payload),content=generationReceiptEventContent({runId:f.run.id,evidenceEpoch:epoch,eventKey:key,link:'measurements',state,payloadSha256});
 db.prepare('INSERT INTO generation_receipt_events(schema_version,event_id,event_key,run_id,evidence_epoch,link,state,payload_sha256,payload_json,recorded_at) VALUES(1,?,?,?,?,?,?,?,?,?)').run(stableJsonSha256(content),key,f.run.id,epoch,'measurements',state,payloadSha256,JSON.stringify(payload),at);
}
const jsonMutate=(proof,name,mutate)=>{const x=JSON.parse(proof[name].utf8);mutate(x);const utf8=JSON.stringify(x);proof[name]={utf8,sha256:sha256Hex(utf8),byteLength:Buffer.byteLength(utf8)};};
test('real append/read preserves original d73 bytes, loaded declaration and immutable two-stage observations',()=>within(f=>{
 const initial=rows(f.run.id);assert.equal(readWorkflowPackageRuntimeCheckpoint({runId:f.run.id,evidenceEpoch:f.epoch}).executed.state,'present');
 const observations=f.observations();for(const p of observations)assert.equal(f.append(p).inserted,true);
 const stored=rows(f.run.id),r=readGenerationReceipt(f.run.id);assert.equal(r.status,'available',r.message);assert.deepEqual(r.attentionObservations,observations);
 for(const p of observations){assert.equal(f.append(structuredClone(p)).inserted,false);assert.ok(p.raw.utf8.includes('25.0'));assert.equal(JSON.parse(p.raw.utf8).identity.runId,null);assert.equal(p.projection.witness.identity.runId,f.run.id);assert.equal(p.authority.runtime.sha256,'d73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd');}
 assert.deepEqual(rows(f.run.id),stored);assert.deepEqual(stored.slice(0,initial.length),initial);assert.equal(readWorkflowPackageRuntimeCheckpoint({runId:f.run.id,evidenceEpoch:f.epoch}).outputs.length,1);
}));
for(const [label,mutate]of[
 ['raw byte hash',p=>p.raw.sha256='0'.repeat(64)],['raw byte length',p=>p.raw.byteLength++],['missing declaration',p=>delete p.tapProof.declaration],['caller claims loaded match',p=>jsonMutate(p.tapProof,'declaration',d=>d.attentionDeclaration.observed.sidecar.sha256='0'.repeat(64))],['unavailable loaded pack',p=>jsonMutate(p.tapProof,'declaration',d=>{d.attentionDeclaration.status='unavailable';d.attentionDeclaration.reason='No loaded module';})],['unknown declaration stream family',p=>jsonMutate(p.tapProof,'manifest',m=>m.streams.push({...m.streams.find(s=>s.stream==='attention-declaration-v1'),stream:'attention-declaration-failed-v1'}))],['missing manifest capture',p=>jsonMutate(p.tapProof,'manifest',m=>m.files=[])],['manifest success false',p=>jsonMutate(p.tapProof,'manifest',m=>m.verified=false)],['capture projection detached',p=>p.projection.witness.capture.actual.queryRowsTotal++],['declared Run inferred',p=>jsonMutate(p.tapProof,'declaration',d=>d.attentionDeclaration.identity.runId=p.authority.runId)],
])test(`writer rejects ${label} before insertion`,()=>within(f=>{const p=f.observations()[0],before=rows(f.run.id);mutate(p);assert.throws(()=>f.append(p));assert.deepEqual(rows(f.run.id),before);}));
for(const [label,key,state]of[['unknown version','measurements:prism-attention:v99:stage1','present'],['unknown stage','measurements:prism-attention:v1:stage3','present'],['failed state','measurements:prism-attention:v1:stage1','failed'],['not-run state','measurements:prism-attention:v1:stage1','not-run'],['missing state','measurements:prism-attention:v1:stage1','missing'],['not-applicable state','measurements:prism-attention:v1:stage1','not-applicable']])test(`writer and reader fail closed for reserved ${label}`,()=>within(f=>{const p=f.observations()[0],before=rows(f.run.id);assert.throws(()=>f.append(p,state,key));assert.deepEqual(rows(f.run.id),before);rawEvent(f,p,key,state);const r=readGenerationReceipt(f.run.id);assert.equal(r.status,'unavailable');assert.equal(r.unavailableReason,'receipt-corrupt');}));
for(const [label,mutate]of[['tap event reference',p=>p.tapProof.receipt.eventId='0'.repeat(64)],['tap payload reference',p=>p.tapProof.receipt.payloadSha256='0'.repeat(64)],['declaration authority',p=>p.authority.declarationSha256='0'.repeat(64)],['exact output authority',p=>{p.authority.outputSha256='0'.repeat(64);p.authority.output.artifactId='sha256:'+'0'.repeat(64);}],['model manifest authority',p=>p.authority.modelManifestSha256='0'.repeat(64)]])test(`reader rejects valid-shaped detached ${label}`,()=>within(f=>{const p=f.observations()[0];mutate(p);assertPrismAttentionObservation(p,f.run.id);rawEvent(f,p);const before=rows(f.run.id),r=readGenerationReceipt(f.run.id);assert.equal(r.status,'unavailable');assert.equal(r.unavailableReason,'receipt-corrupt');assert.deepEqual(rows(f.run.id),before);}));
for(const [label,mutate]of[
 ['source-derived seed',f=>{const e=f.history.find(e=>e.link==='workflow-package');e.payload.resource.sourceSnapshot.seed++;e.payload.resource.sourceSha256=stableJsonSha256(e.payload.resource.sourceSnapshot);rehash(e);}],
 ['source-selected rows',f=>{const e=f.history.find(e=>e.link==='workflow-package');e.payload.resource.sourceSnapshot.slotValues.attentionStage1Rows='[0,2,5]';e.payload.resource.sourceSha256=stableJsonSha256(e.payload.resource.sourceSnapshot);rehash(e);}],
 ['verified model bytes',f=>{const e=f.history.find(e=>e.link==='submitted-graph');e.payload.modelVerification.artifacts[0].sha256='0'.repeat(64);rehash(e);}],
 ['executed graph',f=>{const e=f.history.find(e=>e.link==='executed-graph');e.payload.graph['1007'].inputs.text+=' drift';e.payload.graphSha256=stableJsonSha256(e.payload.graph);rehash(e);}],
 ['output producer',f=>{const e=f.history.find(e=>e.link==='output-artifact');e.payload.producer.runId='19000000-0000-4000-8000-000000000002';rehash(e);}],
])test(`shared adoption/fold authority rejects ${label} with self-consistent rewritten hashes`,()=>{const f=attentionReceiptFixture(),h=f.withObservations();mutate(f);assert.throws(()=>f.authorities());assert.throws(()=>foldPrismAttentionObservations([...f.history,...h.slice(-2)],f.run));});
test('duplicate stages refuse and historical receipt remains byte-identical with empty additive list',()=>within(f=>{const h=f.withObservations();assert.throws(()=>foldPrismAttentionObservations([...h,h.at(-1)],f.run),/duplicate/);const before=rows(f.run.id);assert.deepEqual(readGenerationReceipt(f.run.id).attentionObservations,[]);assert.deepEqual(rows(f.run.id),before);}));
const {appendGenerationReceiptEvidence}=await import('@/lib/receipts/ledger');
const {createRecipeQualificationRecord}=await import('@/lib/qualification/recipe-qualification-record');
const {insertRecipeQualificationRecordWithinTransaction}=await import('@/lib/qualification/recipe-qualification-store');
function qualification(f,selected=null){
 const r=readGenerationReceipt(f.run.id),find=key=>r.history.find(e=>e.eventKey===key),pkg=find('initial:workflow-package').payload,out=r.artifacts.outputs[0],output=r.history.find(e=>e.link==='output-artifact'&&e.state==='present');
 const verdict=appendGenerationReceiptEvidence({runId:f.run.id,evidenceEpoch:epoch,eventKey:'human:synthetic',link:'human-verdict',state:'present',recordedAt:at,payload:{contractVersion:1,artifactSha256:output.payload.sha256,verdict:'pass',disposition:'approved',actor:'synthetic-fixture'}}).event;
 const bench=selected??appendGenerationReceiptEvidence({runId:f.run.id,evidenceEpoch:epoch,eventKey:'measurements:output-bench',link:'measurements',state:'present',recordedAt:at,payload:{contractVersion:1,artifactSha256:output.payload.sha256,measurementSetSha256:'c'.repeat(64),instrumentManifestSha256:'d'.repeat(64),measurements:[{instrument:{id:'synthetic',version:'1'},name:'outputProbe',value:1,visibilityLimits:null}]}}).event;
 const constraints={fixture:true},settings={outputRole:out.role};
 return createRecipeQualificationRecord({scope:{id:'attention-fixture',statement:'Receipt readiness guard only.',constraints,constraintsSha256:stableJsonSha256(constraints),limitations:['Synthetic execution/output facts with real d73 tiny CPU captures; no visual or GPU qualification.']},evidenceEpoch:epoch,recipe:{id:'attention-fixture',version:'1'},workflowPackage:{artifactId:pkg.packageId,revisionId:pkg.revisionId,rawSourceSha256:pkg.rawSourceSha256,sourceGraphSha256:pkg.sourceGraphSha256},modelManifest:pkg.modelManifest,declaredSettings:{snapshot:settings,snapshotSha256:stableJsonSha256(settings)},requiredInputs:[],promptAuthorship:'guided',evidenceCriteria:[{id:'fixture',version:'1',statement:'Actual store and SQL guard behavior.'}],qualifyingRuns:[{runId:f.run.id,intentEventId:find('initial:intent').eventId,workflowPackageEventId:find('initial:workflow-package').eventId,declaredBindingsEventId:find('initial:declared-bindings').eventId,submittedGraphEventId:find('submitted-graph:accepted').eventId,executedGraphEventId:find('executed-graph:terminal').eventId,outputArtifactEventId:output.eventId,outputArtifactSha256:output.payload.sha256,measurementsEventId:bench.eventId,measurementSetSha256:'c'.repeat(64),instrumentManifestSha256:'d'.repeat(64),humanVerdictEventId:verdict.eventId,humanVerdictPayloadSha256:verdict.payloadSha256,verdict:'pass',disposition:'approved'}],issuedBy:'isolated-fixture',issuedAt:at});
}
function directQualification(q){return db.prepare('INSERT INTO recipe_qualification_records(schema_version,qualification_id,qualification_sha256,policy_id,policy_version,scope_id,scope_constraints_sha256,evidence_epoch,recipe_id,recipe_version,workflow_package_revision,model_manifest_sha256,declared_settings_sha256,prompt_authorship,issued_by,issued_at,record_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(q.version,q.qualificationId,q.qualificationSha256,q.policy.id,q.policy.version,q.scope.id,q.scope.constraintsSha256,epoch,q.recipe.id,q.recipe.version,q.workflowPackage.revisionId,q.modelManifest.manifestSha256,q.declaredSettings.snapshotSha256,q.promptAuthorship,q.issuedBy,q.issuedAt,JSON.stringify(q));}
function onlyTsAttentionGuard(work){
 const name='recipe_qualification_records_validate_insert',sql=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?").get(name).sql;
 const begin=sql.indexOf('        OR EXISTS (\n          SELECT 1 FROM generation_receipt_events AS attention'),end=sql.indexOf("        OR (\n          json_type(qualifying.value, '$.measurementsEventId') = 'null'",begin);
 assert.ok(begin>=0&&end>begin,'fixture must locate only added reserved-family history guard');
 const weakened=(sql.slice(0,begin)+sql.slice(end)).replace("AND receipt.event_key NOT LIKE 'measurements:prism-attention:%'",'');
 assert.notEqual(weakened,sql);db.exec(`DROP TRIGGER ${name}; ${weakened}`);
 try{return work();}finally{db.exec(`DROP TRIGGER ${name}; ${sql}`);}
}
const tsQualification=q=>onlyTsAttentionGuard(()=>insertRecipeQualificationRecordWithinTransaction(db,q));
for(const direct of [false,true])test(`${direct?'SQL':'TS'} valid attention stays advisory beside a separately selected output measurement`,()=>within(f=>{for(const p of f.observations())f.append(p);const q=qualification(f);if(direct)directQualification(q);else tsQualification(q);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipe_qualification_records').get().n,1);}));
for(const direct of [false,true])test(`${direct?'SQL':'TS'} explicit attention measurement cannot replace output readiness`,()=>within(f=>{const e=f.append(f.observations()[0]).event,q=qualification(f,e);assert.throws(()=>direct?directQualification(q):tsQualification(q));assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipe_qualification_records').get().n,0);}));
for(const direct of [false,true])for(const state of ['present','missing'])test(`${direct?'SQL':'TS'} selected ordinary output cannot hide malformed attention in ${state} state`,()=>within(f=>{const q=qualification(f);rawEvent(f,{contractVersion:1,artifactSha256:'b'.repeat(64),measurements:[]},'measurements:prism-attention:v99:stage1',state);assert.throws(()=>direct?directQualification(q):tsQualification(q));assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipe_qualification_records').get().n,0);}));

test('writer rejects coherent substituted loaded declaration after both raw JSON hashes are recomputed',()=>within(f=>{
 const p=f.observations()[0];const change=d=>d.attentionDeclaration.observed.sidecar.sha256='0'.repeat(64);
 jsonMutate(p.tapProof,'declaration',change);jsonMutate(p.tapProof,'manifest',m=>change(m.streams.find(s=>s.stream==='attention-declaration-v1')));
 assert.throws(()=>f.append(p),/loaded declaration/);
}));
test('a complete unresolved descriptor stays unknown and carries no invented tensor or zero attention',()=>{
 const f=attentionReceiptFixture(),p=f.observations()[0],d=JSON.parse(p.raw.utf8);
 d.attentionWitness={status:'unresolved',reason:'Synthetic cache-origin control: encoder did not execute in this prompt.',witness:null};d.encoderOrigin=null;delete d.conditioningBinding;d.files=[];
 jsonMutate(p.tapProof,'manifest',m=>{m.streams=m.streams.map(s=>s.label==='stage1'&&s.stream==='picture-text-v1'?{...Object.fromEntries(Object.entries(d).filter(([k])=>k!=='files')),fileCount:0}:s);m.files=m.files.filter(file=>file.label!=='stage1');});
 const tap=f.history.find(e=>e.eventKey==='measurements:cockpit-taps:v1');tap.payload.measurements[0].value.manifest={path:`${f.run.id}/manifest.json`,sha256:p.tapProof.manifest.sha256,bytes:p.tapProof.manifest.byteLength};rehash(tap);p.tapProof.receipt={eventId:tap.eventId,payloadSha256:tap.payloadSha256};
 const {parsePrismAttentionRaw,bindPrismAttentionRaw}=attentionParsers;
 const observation=bindPrismAttentionRaw(parsePrismAttentionRaw(Buffer.from(JSON.stringify(d)),f.declaration.runtime),f.authorities().stage1,null,p.tapProof);
 assert.deepEqual(observation.projection,d.attentionWitness);assert.equal(observation.projection.witness,null);
 const event=rehash({eventId:sha256Hex('unresolved'),eventKey:'measurements:prism-attention:v1:stage1',runId:f.run.id,state:'present',link:'measurements',payload:observation});
 assert.deepEqual(foldPrismAttentionObservations([...f.history,event],f.run),[observation]);
});
