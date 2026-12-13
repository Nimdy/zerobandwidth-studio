/** Explicit isolated process fixture. No service, HTTP, GPU, or production database. */
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {promises as fs, readFileSync,writeFileSync,chmodSync} from 'node:fs';
import path from 'node:path';
import {cockpitDb,cockpitDbPath} from '@/lib/server/sqlite';
import {forensicRoots} from '@/lib/forensics/storage';
import {openIsolatedOracleReconciliationStore,readOracleReconciliation} from '@/lib/forensics/oracle-reconciliation-store';
import {sealOracleReconciliationAuthority} from '@/lib/forensics/oracle-reconciliation-contracts';
import {oracleInitReceipt} from '@/lib/forensics/oracle-init-inputs';
import {sha} from './oracle-reconciliation.mjs';
import {storedSubject,queuedChild,queuedRetry,storageFixtureCapability,observations,completeModeledChild} from './oracle-reconciliation-store.mjs';
// Literal pre-2026100402 migration fixture, not an alternative production policy.
const oldRetryTrigger=`CREATE TRIGGER forensic_oracle_no_reconciled_training_retry BEFORE INSERT ON forensic_experiments
WHEN json_extract(NEW.payload_json,'$.parameters.oracleInit.arm')='oracle'
 AND json_extract(NEW.payload_json,'$.parameters.oracleInit.stage')='train'
 AND json_extract(NEW.payload_json,'$.parameters.oracleInit.repeatIndex')=0
 AND EXISTS(SELECT 1 FROM forensic_oracle_reconciliations a WHERE a.case_id=NEW.case_id
 AND json_extract(a.payload_json,'$.subject.scientificExperimentId')=json_extract(NEW.payload_json,'$.parameters.oracleInit.experimentId'))
BEGIN SELECT RAISE(ABORT,'reconciled O0 training cannot be retried'); END`;
const mode=process.argv[2],root=path.dirname(cockpitDbPath()),file=path.join(root,'candidate.json');
if(mode==='seed'){
 const x=await storedSubject();await fs.writeFile(file,JSON.stringify(x.authority),{flag:'wx',mode:0o600});process.stdout.write(JSON.stringify({seeded:true,id:x.authority.id})+'\n');
}else{
 const authority=JSON.parse(await fs.readFile(file,'utf8')),store=storageFixtureCapability(openIsolatedOracleReconciliationStore(root)),db=cockpitDb();
 if(mode.startsWith('retry-scope-')){
  const spec=JSON.parse(db.prepare('SELECT payload_json FROM forensic_experiments WHERE id=?').get(authority.subject.trainingSpecId).payload_json);
  const fixture={isolated:store,authority,spec},freshFreeze=sha('modeled separately frozen generation');
  const originalReceipt=()=>db.prepare('SELECT * FROM forensic_receipts WHERE id=?').get(authority.subject.originalReceiptId);
  const before=originalReceipt(),result={mode,scope:'isolated SQL admission; no registry grant or runtime execution'};
  const snapshot=()=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'forensic_%' ORDER BY name").all().map(({name})=>[name,db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]));
  if(!['retry-scope-none','retry-scope-before-publication','retry-scope-migration-open'].includes(mode))await store.commitAuthority(authority,{idempotencyKey:mode});
  if(mode==='retry-scope-migration-prepare'||mode==='retry-scope-migration-cached'){
   const rows=snapshot();db.exec('DROP TRIGGER forensic_oracle_no_reconciled_training_retry');db.exec(oldRetryTrigger);
   if(mode==='retry-scope-migration-prepare'){
    await fs.writeFile(path.join(root,'before-trigger-migration.json'),JSON.stringify(rows),{flag:'wx',mode:0o600});
    result.oldTriggerInstalled=true;
   }else{
    globalThis.__zerobandwidthCockpitSqliteSchemaRevision=2026100401;
    assert.equal(cockpitDb(),db);assert.deepEqual(snapshot(),rows);
    const fresh=queuedRetry(fixture,()=>{},{freezeSha256:freshFreeze});assert.doesNotThrow(fresh.execute);
    assert.throws(queuedRetry(fixture).execute,/cannot be retried/);result.cachedMigrationPreservedRows=true;result.freshAllowedSameFrozenRefused=true;
   }
  }else if(mode==='retry-scope-migration-open'){
   const rows=JSON.parse(await fs.readFile(path.join(root,'before-trigger-migration.json'),'utf8'));
   assert.deepEqual(JSON.parse(JSON.stringify(snapshot())),rows);
   assert.doesNotThrow(queuedRetry(fixture,()=>{},{freezeSha256:freshFreeze}).execute);
   assert.throws(queuedRetry(fixture).execute,/cannot be retried/);result.reopenedMigrationPreservedRows=true;result.freshAllowedSameFrozenRefused=true;
  }else if(mode==='retry-scope-same'){
   const retry=queuedRetry(fixture);assert.throws(retry.execute,/cannot be retried/);
   for(const [table,id]of[['forensic_experiments',retry.spec.id],['forensic_attempts',retry.attemptId],['cockpit_jobs',retry.jobId]])assert.equal(db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id),undefined);
   result.sameFrozenRefusedAtomically=true;
  }else if(mode==='retry-scope-fresh'||mode==='retry-scope-none'||mode==='retry-scope-unrelated'||mode==='retry-scope-failed-parent'||mode==='retry-scope-before-publication'){
   const changes=mode==='retry-scope-unrelated'?{experimentId:randomUUID()}:{freezeSha256:freshFreeze};
   const fresh=queuedRetry(fixture,()=>{},changes);assert.doesNotThrow(fresh.execute);
   assert.equal(JSON.parse(db.prepare('SELECT payload_json FROM forensic_experiments WHERE id=?').get(fresh.spec.id).payload_json).parameters.oracleInit.freezeSha256,fresh.spec.parameters.oracleInit.freezeSha256);
   assert.notEqual(fresh.spec.id,spec.id);assert.notEqual(fresh.attemptId,authority.subject.originalAttemptId);
   result.distinctSpecAdmitted=true;
   if(mode==='retry-scope-none')assert.equal(db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n,0);
   if(mode==='retry-scope-before-publication'){
    await assert.rejects(store.commitAuthority(authority,{idempotencyKey:mode}),/retry|downstream intent/);
    assert.equal(db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n,0);result.firstPublicationConflictPreserved=true;
   }
   if(mode==='retry-scope-failed-parent'){
    const binding={...spec.parameters.oracleInit,stage:'render',checkpoint:1000};
    assert.throws(()=>oracleInitReceipt(authority.subject.originalReceiptId,spec.caseId,'train',binding),/completed gaussian-train receipt/);
    assert.throws(()=>db.prepare("UPDATE forensic_receipts SET payload_json=payload_json WHERE id=?").run(authority.subject.originalReceiptId),/immutable/);
    result.failedParentRefused=true;
   }
  }else throw new Error('unsupported retry scope mode');
  assert.deepEqual(originalReceipt(),before);assert.equal(JSON.parse(before.payload_json).completion,'failed');result.originalReceiptUnchanged=true;
  process.stdout.write(JSON.stringify(result)+'\n');
 }else if(mode==='growing-prefix'){
  await store.commitAuthority(authority,{idempotencyKey:'growing'});
  const spec=JSON.parse(db.prepare('SELECT payload_json FROM forensic_experiments WHERE id=?').get(authority.subject.trainingSpecId).payload_json),fixture={isolated:store,authority,spec};
  const first=queuedChild(fixture);first.execute();const completed0=await completeModeledChild(fixture,first);
  for(const phase of ['launch','resume','seal'])assert.throws(()=>store.assertUse(first.binding,phase,()=>{}),/pending attempt|sealed/);
  const second=queuedChild(fixture,1,{parent:completed0});second.execute();const completed1=await completeModeledChild(fixture,second);
  const third=queuedChild(fixture,2);third.execute();store.assertUse(third.binding,'launch',()=>{});
  assert.equal(completed1.receipt.execution.oracleStageAuthority.reconciliationArtifactAncestors[0].id,authority.id);
  assert.equal(JSON.parse(db.prepare('SELECT payload_json FROM forensic_receipts WHERE id=?').get(authority.subject.originalReceiptId).payload_json).completion,'failed');
  process.stdout.write(JSON.stringify({completedPrefix:2,claims:db.prepare('SELECT count(*) AS n FROM forensic_oracle_stage_claims').get().n,originalFailed:true,sealedRelaunchRefused:true})+'\n');
 }else if(mode==='counts'){
  const counts=Object.fromEntries(['forensic_oracle_reconciliations','forensic_oracle_stage_bindings','forensic_oracle_stage_claims'].map(t=>[t,db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n]));
  process.stdout.write(JSON.stringify({counts,jobs:db.prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE status='queued'").get().n})+'\n');
 }else if(mode==='freshness'){
  for(const field of ['sourceClosure','policy','serviceHistory','unavailable','boolean']){
   let calls=0;
   await assert.rejects(store.commitAuthority(authority,{idempotencyKey:`freshness-${field}`,observeCurrent(){calls++;const observed=observations(authority);if(field==='boolean')return true;if(calls>1){if(field==='unavailable')throw new Error('second observation unavailable');if(field==='sourceClosure')observed.sourceClosure[0].sha256='0'.repeat(64);if(field==='policy')observed.policy.version='changed';if(field==='serviceHistory')observed.serviceHistory.rows=['injected'];}return observed;}}),/Fresh|fresh|observation|boolean/);
   assert.equal(db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n,0);
  }
  process.stdout.write(JSON.stringify({sourceDrift:true,policyDrift:true,rawHistoryDrift:true,secondReadUnavailable:true,booleanRefused:true})+'\n');
 }else if(mode==='commit-only'){
  const result=await store.commitAuthority(authority,{idempotencyKey:'one'});process.stdout.write(JSON.stringify({id:result.authority.id})+'\n');
 }else if(mode==='stage-race'||mode==='retry-race'||mode==='publication-race'){
  const spec=JSON.parse(db.prepare('SELECT payload_json FROM forensic_experiments WHERE id=?').get(authority.subject.trainingSpecId).payload_json);
  const fixture={isolated:store,authority,spec};
  const prepared=mode==='stage-race'?queuedChild(fixture,0,{assertCurrent(){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,75);}}):mode==='retry-race'?queuedRetry(fixture,()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,150)):null;
  process.stdout.write('READY\n');await new Promise(resolve=>process.stdin.once('data',resolve));process.stdin.pause();
  let accepted=false,error=null;
  try{if(prepared)prepared.execute();else await store.commitAuthority(authority,{idempotencyKey:'publication-race',assertCurrent(){Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,75);}});accepted=true;}catch(e){error=String(e.message);}
  const counts=Object.fromEntries(['forensic_oracle_reconciliations','forensic_oracle_stage_bindings','forensic_oracle_stage_claims'].map(t=>[t,db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n]));
  const jobs=db.prepare("SELECT count(*) AS n FROM cockpit_jobs WHERE status='queued'").get().n;
  process.stdout.write(JSON.stringify({accepted,error,counts,jobs})+'\n');
 }else if(mode==='race'){
  const m=structuredClone(authority);delete m.authoritySha256;m.id=randomUUID();m.createdAt=new Date().toISOString();m.verification.runId=randomUUID();const candidate=sealOracleReconciliationAuthority(m);
  process.stdout.write('READY\n');await new Promise(resolve=>process.stdin.once('data',resolve));process.stdin.pause();
  const start=process.hrtime.bigint();let writerAt=null;
  const result=await store.commitAuthority(candidate,{idempotencyKey:`race-${m.id}`,assertCurrent(){writerAt??=Number(process.hrtime.bigint()-start)/1e6;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,125);}});
  process.stdout.write(JSON.stringify({id:result.authority.id,replayed:result.replayed,writerAt,elapsedMs:Number(process.hrtime.bigint()-start)/1e6,authorities:db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n})+'\n');
 }else if(mode==='audit-crash'){
  db.exec("CREATE TRIGGER modeled_publication_crash BEFORE INSERT ON forensic_audit WHEN json_extract(NEW.payload_json,'$.kind')='oracle-reconciliation-published' BEGIN SELECT RAISE(ABORT,'modeled audit crash'); END");
  await assert.rejects(store.commitAuthority(authority,{idempotencyKey:'rollback'}),/modeled audit crash/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n,0);assert.equal(db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliation_requests').get().n,0);assert.equal(readOracleReconciliation(authority.id),null);
  const proof=authority.verification.proofCapsule;assert.equal((await fs.stat(path.join(forensicRoots().root,proof.namespace,proof.sha256.slice(0,2),proof.sha256))).size,proof.byteLength);
  process.stdout.write(JSON.stringify({rollback:true,proofRetained:true,receiptCompletion:JSON.parse(db.prepare('SELECT payload_json FROM forensic_receipts WHERE id=?').get(authority.subject.originalReceiptId).payload_json).completion})+'\n');
 }else if(mode==='file-drift'){
  const artifact=authority.outputs.inventory[0].artifact,target=path.join(forensicRoots().derived,artifact.sha256.slice(0,2),artifact.sha256),bytes=readFileSync(target);
  try{await assert.rejects(store.commitAuthority(authority,{idempotencyKey:'drift',assertCurrent(){chmodSync(target,0o600);writeFileSync(target,Buffer.alloc(bytes.length,33));}}),/changed before commit/);}
  finally{writeFileSync(target,bytes);chmodSync(target,0o400);}
  assert.equal(db.prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n,0);process.stdout.write(JSON.stringify({driftRefused:true,authorities:0})+'\n');
 }else if(mode==='schema-gap'){
  db.exec('DROP TABLE forensic_oracle_stage_claims');assert.throws(()=>readOracleReconciliation(authority.id),/schema is incomplete/);assert.equal(db.prepare("SELECT name FROM sqlite_master WHERE name='forensic_oracle_stage_claims'").get(),undefined);process.stdout.write(JSON.stringify({gapRefused:true,noReadRepair:true})+'\n');
 }else throw new Error('unsupported isolated worker mode');
}
