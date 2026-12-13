import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {rmSync,promises as fs} from 'node:fs';
import path from 'node:path';
import runtimeV4 from './fixtures/prism-attention-runtime-v4.json' with {type:'json'};
assert.ok(process.env.NODE_TEST_CONTEXT&&process.env.COCKPIT_DB_PATH,'tests/setup.mjs must isolate all runtime owners');
const {cockpitDb}=await import('@/lib/server/sqlite');
const {sha256Hex,stableJsonSha256}=await import('@/lib/comfy/template-parity');
const {LTX25_LAB_ATTENTION_DECLARATION:v1}=await import('@/lib/comfy/ltx25-lab-attention-declaration');
const {LTX25_LAB_ATTENTION_V2_DECLARATION:v2}=await import('@/lib/comfy/ltx25-lab-attention-v2-declaration');
const {LTX25_LAB_ATTENTION_V3_DECLARATION:v3}=await import('@/lib/comfy/ltx25-lab-attention-v3-declaration');
const {LTX25_LAB_ATTENTION_V4_DECLARATION:v4}=await import('@/lib/comfy/ltx25-lab-attention-v4-declaration');
const {attentionPackageDeclaration}=await import('@/lib/comfy/ltx25-lab-attention-declarations');
const {prismAttentionAuthoritiesFromHistory,foldPrismAttentionObservations,isAttentionPackageRevision}=await import('@/lib/receipts/prism-attention-fold');
const {assertPrismAttentionObservation,parsePrismAttentionRaw}=await import('@/lib/receipts/prism-attention');
const {readGenerationReceipt}=await import('@/lib/receipts/read');
const {readLabPrismTaps}=await import('@/lib/lab/lab-prism-taps-server');
const {labPrismAttentionResponse,recordLabPrismAttention}=await import('@/lib/lab/lab-prism-attention-server');
const {generationReceiptEventContent}=await import('@/lib/receipts/types');
const {seedAttentionReceipt,at,epoch}=await import('./prism-attention-ledger-fixtures.mjs');
const {unresolvedAttentionVersionFixture}=await import('./prism-attention-version-fixtures.mjs');
const {rehash}=await import('./prism-attention-receipt-fixtures.mjs');
const {appendGenerationReceiptEvidence}=await import('@/lib/receipts/ledger');
const {snapshotWorkflowModelDependencyManifest}=await import('@/lib/comfy/workflow-model-dependencies');
const {createRecipeQualificationRecord}=await import('@/lib/qualification/recipe-qualification-record');
const {insertRecipeQualificationRecordWithinTransaction}=await import('@/lib/qualification/recipe-qualification-store');
// Finish asynchronous imports before registering tests/cleanup; slow native imports must not race root after().
const previousFetch=globalThis.fetch;globalThis.fetch=()=>{throw Error('Versioned receipt tests cannot access network or inference');};after(()=>{globalThis.fetch=previousFetch;});
const dbPath=process.env.COCKPIT_DB_PATH;let db;
const rows=runId=>db.prepare('SELECT * FROM generation_receipt_events WHERE run_id=? ORDER BY sequence').all(runId);
async function within(declaration,work){try{db=cockpitDb();const f=seedAttentionReceipt(db,unresolvedAttentionVersionFixture(declaration));await work(f);}finally{if(db){db.close();db=null;}delete globalThis.__zerobandwidthCockpitSqlite;delete globalThis.__zerobandwidthCockpitSqliteSchemaRevision;for(const tail of ['', '-wal','-shm'])rmSync(dbPath+tail,{force:true});}}
function rawEvent(f,payload){const eventKey=`measurements:prism-attention:v1:${payload.authority.stage}`,payloadSha256=stableJsonSha256(payload),content=generationReceiptEventContent({runId:f.run.id,evidenceEpoch:f.epoch,eventKey,link:'measurements',state:'present',payloadSha256});db.prepare('INSERT INTO generation_receipt_events(schema_version,event_id,event_key,run_id,evidence_epoch,link,state,payload_sha256,payload_json,recorded_at) VALUES(1,?,?,?,?,?,?,?,?,?)').run(stableJsonSha256(content),eventKey,f.run.id,f.epoch,'measurements','present',payloadSha256,JSON.stringify(payload),at);}
const changeJson=(proof,edit)=>{const value=JSON.parse(proof.utf8);edit(value);proof.utf8=JSON.stringify(value);proof.byteLength=Buffer.byteLength(proof.utf8);proof.sha256=sha256Hex(proof.utf8);};

test('V1 declaration retains its deployed canonical identity with V4 simultaneously registered',()=>{
 assert.equal(stableJsonSha256(v1),'e2151688c608f7aa647eefe73ba419e6462ccc447fe19c0d313200040ec2bf6b');
 assert.equal(stableJsonSha256(v2),'e032af6d8b4f6e327000eb56679deb952e1d74f8c7d55b3961228fcdca848335');
 assert.equal(stableJsonSha256(v3),'24502031fde3d22232f60d748c2a67095ec16b3e71da0577ce516b52f21a9796');
 assert.equal(v1.runtime.sha256,'d73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd');
 assert.equal(v1.rawSourceSha256,'e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476');
 for(const d of [v1,v2,v3,v4]){assert.equal(attentionPackageDeclaration(d.packageId,d.revisionId),d);assert.equal(isAttentionPackageRevision(d.packageId,d.revisionId),true);}
 for(const pair of [[v2.packageId,v4.revisionId],[v4.packageId,v2.revisionId],[v1.packageId,v4.revisionId],[v4.packageId,v1.revisionId],[v4.packageId,v4.packageId+'@sha256:'+'f'.repeat(64)],[v4.packageId+'-foreign',v4.revisionId],[null,v4.revisionId]]){assert.equal(attentionPackageDeclaration(...pair),null);assert.equal(isAttentionPackageRevision(...pair),false);}
});
for(const d of [v1,v2,v3,v4])test(`${d.runtime.name} real ledger append, private GET and retention retry preserve exact unresolved bytes`,()=>within(d,async f=>{
 const before=rows(f.run.id),expected=f.observations();for(const p of expected)assert.equal(f.append(p).inserted,true);
 const stored=rows(f.run.id),r=readGenerationReceipt(f.run.id);assert.equal(r.status,'available',r.message);assert.deepEqual(r.attentionObservations,expected);assert.deepEqual(stored.slice(0,before.length),before);
 const response=labPrismAttentionResponse(f.run.id);assert.equal(response.status,200);assert.deepEqual((await response.json()).observations,expected);
 for(const p of expected){assert.equal(p.projection.status,'unresolved');assert.equal(p.projection.reason,'encoder ticket unavailable');assert.equal(p.projection.witness,null);assert.deepEqual(JSON.parse(p.raw.utf8).files,[]);assert.equal(JSON.parse(p.raw.utf8).identity.runId,null);assert.equal(p.authority.runtime.sha256,d.runtime.sha256);assert.equal(f.append(structuredClone(p)).inserted,false);}
 const retry=await recordLabPrismAttention(f.run.id,{readMetadata:()=>{throw Error('retention retry must not read files');},identify:()=>{throw Error('retention retry must not read output');}});assert.deepEqual(retry.skipped,[]);assert.equal(retry.recorded.length,2);assert.deepEqual(rows(f.run.id),stored);
}));
for(const d of [v1,v2,v3,v4])test(`${d.runtime.name} rejects coherent unregistered revision instead of selecting current/default declaration`,()=>{
 const f=unresolvedAttentionVersionFixture(d),history=f.withObservations(),p=f.history.find(e=>e.link==='workflow-package').payload;p.revisionId=d.packageId+'@sha256:'+'f'.repeat(64);p.rawSourceSha256='f'.repeat(64);p.resource.sourceSnapshot.expectedRevision=p.revisionId;p.resource.sourceSha256=stableJsonSha256(p.resource.sourceSnapshot);f.history.forEach(rehash);
 assert.throws(()=>f.authorities(),/unsupported exact/);assert.throws(()=>foldPrismAttentionObservations([...f.history,...history.slice(-2)],f.run),/unsupported exact/);
});
for(const d of [v1,v2,v3,v4])test(`${d.runtime.name} a structurally valid altered runtime cannot borrow the registered exact pair`,()=>within(d,f=>{
 const p=f.observations()[0];p.authority.runtime.sha256='f'.repeat(64);
 changeJson(p.raw,value=>value.sidecar.sha256='f'.repeat(64));
 changeJson(p.tapProof.declaration,value=>{value.attentionDeclaration.expected.sidecarSha256='f'.repeat(64);value.attentionDeclaration.observed.sidecar.sha256='f'.repeat(64);});
 changeJson(p.tapProof.manifest,value=>{for(const s of value.streams){if(s.sidecar)s.sidecar.sha256='f'.repeat(64);if(s.attentionDeclaration){s.attentionDeclaration.expected.sidecarSha256='f'.repeat(64);s.attentionDeclaration.observed.sidecar.sha256='f'.repeat(64);}}});
 assertPrismAttentionObservation(p,f.run.id); // Shape and all raw hashes agree: the real history authority must still reject.
 const coherent=structuredClone(f.history),tap=coherent.find(e=>e.eventKey==='measurements:cockpit-taps:v1');
 tap.payload.measurements[0].value.manifest={path:`${f.run.id}/manifest.json`,sha256:p.tapProof.manifest.sha256,bytes:p.tapProof.manifest.byteLength};rehash(tap);p.tapProof.receipt.payloadSha256=tap.payloadSha256;
 const event=rehash({runId:f.run.id,link:'measurements',state:'present',eventKey:`measurements:prism-attention:v1:${p.authority.stage}`,eventId:sha256Hex('detached-runtime'),payload:p});
 assert.throws(()=>foldPrismAttentionObservations([...coherent,event],f.run),/authority/);
 rawEvent(f,p);assert.equal(readGenerationReceipt(f.run.id).status,'unavailable');assert.equal(labPrismAttentionResponse(f.run.id).status,409);
}));
for(const mutation of ['unknown runtime name','V1 classes in V4 graph','expected pack literal'])test(`V4 refuses ${mutation} with recomputed graph/event hashes`,()=>{
 const f=unresolvedAttentionVersionFixture(v4);
 if(mutation==='unknown runtime name'){
  const p=f.observations()[0];p.authority.runtime.name='cockpit-attention-v99';
  changeJson(p.raw,value=>value.sidecar.name='cockpit-attention-v99');
  changeJson(p.tapProof.declaration,value=>value.attentionDeclaration.observed.sidecar.name='cockpit-attention-v99');
  changeJson(p.tapProof.manifest,value=>{for(const stream of value.streams){if(stream.sidecar)stream.sidecar.name='cockpit-attention-v99';if(stream.attentionDeclaration)stream.attentionDeclaration.observed.sidecar.name='cockpit-attention-v99';}});
  assert.throws(()=>assertPrismAttentionObservation(p,f.run.id),/runtime/);return;
 }
 for(const e of f.history.filter(e=>['submitted-graph','executed-graph'].includes(e.link))){if(mutation==='V1 classes in V4 graph')for(const n of ['1007','1006','1022','1110','1230'])e.payload.graph[n].class_type=e.payload.graph[n].class_type.replace(/V4$/,'V1');else e.payload.graph['1230'].inputs.expected_sidecar_sha256=v1.runtime.sha256;e.payload.graphSha256=stableJsonSha256(e.payload.graph);rehash(e);}
 assert.throws(()=>prismAttentionAuthoritiesFromHistory(f.history,f.run));
});
test('V4 exact selection is source-bound and duplicate initial package facts never select one implicitly',()=>{
 const f=unresolvedAttentionVersionFixture(v4);assert.throws(()=>prismAttentionAuthoritiesFromHistory([...f.history,f.history[0]],f.run),/duplicate/);
 const p=f.history[0].payload;p.resource.sourceSnapshot.slotValues.attentionStage1Rows='[1,3,5]';p.resource.sourceSha256=stableJsonSha256(p.resource.sourceSnapshot);rehash(f.history[0]);assert.throws(()=>f.authorities(),/source-derived bindings/);
});

function qualification(f,selected=null){
 const r=readGenerationReceipt(f.run.id),find=key=>r.history.find(e=>e.eventKey===key),pkg=find('initial:workflow-package').payload,out=r.artifacts.outputs[0],output=r.history.find(e=>e.link==='output-artifact'&&e.state==='present');
 const verdict=appendGenerationReceiptEvidence({runId:f.run.id,evidenceEpoch:epoch,eventKey:'human:synthetic',link:'human-verdict',state:'present',recordedAt:at,payload:{contractVersion:1,artifactSha256:output.payload.sha256,verdict:'pass',disposition:'approved',actor:'synthetic-fixture'}}).event;
 const bench=selected??appendGenerationReceiptEvidence({runId:f.run.id,evidenceEpoch:epoch,eventKey:'measurements:output-bench',link:'measurements',state:'present',recordedAt:at,payload:{contractVersion:1,artifactSha256:output.payload.sha256,measurementSetSha256:'c'.repeat(64),instrumentManifestSha256:'d'.repeat(64),measurements:[{instrument:{id:'synthetic',version:'1'},name:'outputProbe',value:1,visibilityLimits:null}]}}).event;
 const constraints={fixture:true},settings={outputRole:out.role};
 return createRecipeQualificationRecord({scope:{id:'attention-fixture',statement:'Receipt readiness guard only.',constraints,constraintsSha256:stableJsonSha256(constraints),limitations:['Synthetic execution/output facts with real pinned tiny CPU captures; no visual or GPU qualification.']},evidenceEpoch:epoch,recipe:{id:'attention-fixture',version:'1'},workflowPackage:{artifactId:pkg.packageId,revisionId:pkg.revisionId,rawSourceSha256:pkg.rawSourceSha256,sourceGraphSha256:pkg.sourceGraphSha256},modelManifest:pkg.modelManifest,declaredSettings:{snapshot:settings,snapshotSha256:stableJsonSha256(settings)},requiredInputs:[],promptAuthorship:'guided',evidenceCriteria:[{id:'fixture',version:'1',statement:'Actual store and SQL guard behavior.'}],qualifyingRuns:[{runId:f.run.id,intentEventId:find('initial:intent').eventId,workflowPackageEventId:find('initial:workflow-package').eventId,declaredBindingsEventId:find('initial:declared-bindings').eventId,submittedGraphEventId:find('submitted-graph:accepted').eventId,executedGraphEventId:find('executed-graph:terminal').eventId,outputArtifactEventId:output.eventId,outputArtifactSha256:output.payload.sha256,measurementsEventId:bench.eventId,measurementSetSha256:'c'.repeat(64),instrumentManifestSha256:'d'.repeat(64),humanVerdictEventId:verdict.eventId,humanVerdictPayloadSha256:verdict.payloadSha256,verdict:'pass',disposition:'approved'}],issuedBy:'isolated-fixture',issuedAt:at});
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

for(const direct of [false,true])test(`V4 ${direct?'SQL':'TS'} exact attention evidence cannot replace output readiness`,()=>within(v4,f=>{const e=f.append(f.observations()[0]).event,q=qualification(f,e);assert.throws(()=>direct?directQualification(q):tsQualification(q));assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipe_qualification_records').get().n,0);}));
for(const direct of [false,true])test(`V4 ${direct?'SQL':'TS'} a separate output measurement remains usable beside attention`,()=>within(v4,f=>{for(const p of f.observations())f.append(p);const q=qualification(f);if(direct)directQualification(q);else tsQualification(q);assert.equal(db.prepare('SELECT COUNT(*) AS n FROM recipe_qualification_records').get().n,1);}));


function compiledWireCaptureFixture(){
 const proof=runtimeV4.wireProof;assert.equal(sha256Hex(proof.utf8),proof.sha256);assert.equal(Buffer.byteLength(proof.utf8),proof.byteLength);
 const exported=JSON.parse(proof.utf8),wire=exported.cases.find(c=>c.name===proof.caseName);assert.ok(wire,'original TS compiled wire case required');
 assert.equal(stableJsonSha256(wire.sourceSnapshot),wire.sourceSha256);assert.equal(stableJsonSha256(wire.compiledGraph),wire.compiledGraphSha256);
 assert.equal(sha256Hex(wire.wire.prompt),wire.wire.promptUtf8Sha256);assert.equal(sha256Hex(wire.wire.spansJson),wire.wire.spansJsonUtf8Sha256);
 const f=unresolvedAttentionVersionFixture(v4,runtimeV4);assert.equal(f.run.id,wire.sourceSnapshot.runId,'CPU writer used actual compiled prompt identity');
 Object.assign(f.source,structuredClone(wire.sourceSnapshot));assert.equal(f.source.expectedRevision,v4.revisionId);assert.equal(f.source.prompt,wire.wire.prompt);assert.equal(f.source.slotValues.attentionSpans,wire.wire.spansJson);
 const graph=structuredClone(wire.compiledGraph),slots=wire.bindings.map(({slotId,value})=>({name:slotId,expected:value,path:[...f.binding.declaredSlots.find(s=>s.id===slotId).path]}));
 for(const key of Object.keys(f.graph))delete f.graph[key];Object.assign(f.graph,structuredClone(graph));
 const base=structuredClone(f.binding.modelManifest),adapter=graph['2201'],locator='loras/'+adapter.inputs.lora_name,use={nodeId:'2201',classType:adapter.class_type,input:'lora_name'};
 if(!base.artifacts.some(a=>a.locator===locator))base.artifacts.push({role:'synthetic-adapter',locator,byteLength:100,sha256:'c'.repeat(64),uses:[use]});else base.artifacts.find(a=>a.locator===locator).uses.push(use);
 delete base.manifestSha256;const manifest=snapshotWorkflowModelDependencyManifest({...base,manifestSha256:stableJsonSha256(base)}),verification={manifestSha256:manifest.manifestSha256,verifiedAt:at,artifacts:manifest.artifacts.map(({role,locator,byteLength,sha256})=>({role,locator,byteLength,sha256}))};
 const p=f.history.find(e=>e.link==='workflow-package').payload;p.resource.sourceSnapshot=f.source;p.resource.sourceSha256=wire.sourceSha256;p.modelManifest=manifest;
 f.history.find(e=>e.link==='declared-bindings').payload.slots=slots;
 for(const e of f.history.filter(e=>['submitted-graph','executed-graph'].includes(e.link))){e.payload.graph=structuredClone(graph);e.payload.graphSha256=wire.compiledGraphSha256;if(e.link==='submitted-graph')e.payload.modelVerification=verification;}
 f.history.forEach(rehash);return{f,wire};
}

test('V4 exact TS UTF16 wire through actual tiny CPU encode/capture reaches real bounded-file adoption and immutable GET',async()=>{
 const {f,wire}=compiledWireCaptureFixture(),outputDir=process.env.COMFY_OUTPUT_DIR,folder=path.join(outputDir,'cockpit-taps',f.run.id);
 let outputFile;
 try{
  for(const [name,b64]of Object.entries(runtimeV4.filesBase64)){const target=path.join(folder,name);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,Buffer.from(b64,'base64'));}
  const output=Buffer.from('Synthetic receipt output; retained actual V4 tiny-CPU attention files are separate.');
  const artifact=f.history.find(e=>e.link==='output-artifact');artifact.payload.sha256=sha256Hex(output);artifact.payload.artifactId=`sha256:${artifact.payload.sha256}`;artifact.payload.byteLength=output.length;rehash(artifact);
  outputFile=path.join(outputDir,artifact.payload.locator.subfolder,artifact.payload.locator.filename);await fs.mkdir(path.dirname(outputFile),{recursive:true});await fs.writeFile(outputFile,output);
  const taps=await readLabPrismTaps(f.run.id,outputDir);assert.equal(taps.cockpitVerified,true,taps.problems.join(';'));
  const tap=f.history.find(e=>e.eventKey==='measurements:cockpit-taps:v1');tap.payload.artifactSha256=artifact.payload.sha256;tap.payload.measurements[0].value=taps.value;rehash(tap);
  db=cockpitDb();seedAttentionReceipt(db,f);const before=rows(f.run.id);
  const result=await recordLabPrismAttention(f.run.id);assert.deepEqual(result.skipped,[]);assert.equal(result.recorded.length,2);
  const read=readGenerationReceipt(f.run.id);assert.equal(read.status,'available',read.message);assert.equal(read.attentionObservations.length,2);
  for(const p of read.attentionObservations){const stage=p.authority.stage;assert.equal(p.raw.utf8,f.file(`${stage}/picture-text-v1/index.json`).toString('utf8'));assert.equal(p.projection.status,'witnessed');assert.equal(p.projection.witness.capture.status,'captured');assert.equal(p.projection.witness.schema,'cockpit-picture-text-witness/v2');assert.deepEqual(p.projection.witness.contextTransform.input,p.projection.witness.preparedContext);assert.deepEqual(p.projection.witness.contextTransform.output,p.projection.witness.targetContext);assert.equal(p.projection.witness.contextTransform.calls,1);assert.equal(p.authority.runtime.sha256,v4.runtime.sha256);assert.equal(p.projection.witness.capture.identity.runId,f.run.id);assert.equal(JSON.parse(p.raw.utf8).identity.runId,null);assert.equal(p.projection.witness.capture.artifact.sha256,sha256Hex(f.file(`${stage}/picture-text-v1/picture-text-000.safetensors`)));assert.equal(p.authority.prompt,wire.wire.prompt);assert.deepEqual(p.authority.selection.spans,JSON.parse(wire.wire.spansJson));assert.deepEqual(p.projection.witness.mapping.groups.map(({text,startUtf16,endUtf16})=>({text,startUtf16,endUtf16})),JSON.parse(wire.wire.spansJson));assert.equal(p.authority.sourceSha256,wire.sourceSha256);assert.equal(p.authority.submittedGraphSha256,wire.compiledGraphSha256);}
  const recorded=rows(f.run.id);assert.deepEqual(recorded.slice(0,before.length),before);
  await fs.rm(folder,{recursive:true,force:true});const response=labPrismAttentionResponse(f.run.id);assert.equal(response.status,200);assert.deepEqual((await response.json()).observations,read.attentionObservations);
  assert.deepEqual((await recordLabPrismAttention(f.run.id)).skipped,[]);assert.deepEqual(rows(f.run.id),recorded);
 }finally{
  if(db){db.close();db=null;}delete globalThis.__zerobandwidthCockpitSqlite;delete globalThis.__zerobandwidthCockpitSqliteSchemaRevision;for(const tail of ['', '-wal','-shm'])rmSync(dbPath+tail,{force:true});await fs.rm(folder,{recursive:true,force:true});if(outputFile)await fs.rm(outputFile,{force:true});
 }
});

for(const direction of ['v1 witness under V4','v2 witness under V3'])test(`runtime schema dispatch refuses ${direction}`,()=>{
 const {f}=compiledWireCaptureFixture(),value=JSON.parse(f.file('stage1/picture-text-v1/index.json').toString('utf8'));assert.equal(value.attentionWitness.status,'witnessed');
 let pins=v4.runtime;
 if(direction==='v1 witness under V4'){
  value.attentionWitness.witness.schema='cockpit-picture-text-witness/v1';delete value.attentionWitness.witness.targetContext;delete value.attentionWitness.witness.contextTransform;
 }else{
  pins=v3.runtime;const {conditioningSources:_,...pack}=pins;value.sidecar=pack;value.attentionWitness.witness.bridgeSha256=pins.files['bridge.py'];value.attentionWitness.witness.capture.pack=pack;value.attentionWitness.witness.capture.observerSha256=pins.files['observer.py'];
 }
 assert.throws(()=>parsePrismAttentionRaw(new TextEncoder().encode(JSON.stringify(value)),pins),/runtime witness schema differs/);
});
