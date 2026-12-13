import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, promises as fs, constants } from 'node:fs';
import path from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import { cockpitDbPath } from '@/lib/server/sqlite';
import { readOracleReconciliation, findOracleReconciliation, readOracleStageBinding, openIsolatedOracleReconciliationStore, readOracleReconciliationProof } from '@/lib/forensics/oracle-reconciliation-store';
import { forensicRoots } from '@/lib/forensics/storage';
import { storedSubject } from './fixtures/oracle-reconciliation-store.mjs';

let fixture;

test('reconciliation reads leave an absent database absent and never grant publication', () => {
  assert.equal(existsSync(cockpitDbPath()), false);
  assert.equal(readOracleReconciliation(randomUUID()), null);
  assert.equal(findOracleReconciliation(randomUUID(), randomUUID()), null);
  assert.equal(readOracleStageBinding(randomUUID()), null);
  assert.equal(existsSync(cockpitDbPath()), false);
  assert.throws(() => openIsolatedOracleReconciliationStore(process.cwd()), /isolated/);
  assert.equal(existsSync(cockpitDbPath()), false);
});

test('isolated proof capsules are exact bounded immutable bytes, distinct from scientific artifacts', async () => {
  const store = openIsolatedOracleReconciliationStore(path.dirname(cockpitDbPath()));
  const bytes = Buffer.from('{"proof":"modeled only"}');
  const ref = await store.installProof(bytes, 'json');
  assert.deepEqual(await readOracleReconciliationProof(ref), bytes);
  assert.deepEqual(await store.installProof(bytes, 'json'), ref);
  assert.equal(ref.namespace, 'oracle-reconciliation-proofs/v1');
  assert.equal(existsSync(cockpitDbPath()), false);
  assert.equal(existsSync(path.join(forensicRoots().root, 'derived')), false);
  const file = path.join(forensicRoots().root, ref.namespace, ref.sha256.slice(0, 2), ref.sha256);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o400);
  await assert.rejects(store.installProof(Buffer.alloc(16 * 1024 ** 2 + 1), 'binary'), /bound/);
  await fs.chmod(file, 0o600); await fs.writeFile(file, 'changed');
  await assert.rejects(readOracleReconciliationProof(ref), /integrity/);
  await assert.rejects(store.installProof(bytes, 'json'), /integrity/);
});

test('an isolated-store capability refuses database hardlinks and symlinked roots', async () => {
  const root = path.dirname(cockpitDbPath()), db = cockpitDbPath(), alias = path.join(root, 'db-alias');
  await fs.writeFile(db, '', { mode: 0o600 }); await fs.link(db, alias);
  try { assert.throws(() => openIsolatedOracleReconciliationStore(root), /unsafe file identity/); }
  finally { await fs.unlink(alias); await fs.unlink(db); }
  const aliasRoot = `${root}-alias`;
  await fs.symlink(root, aliasRoot);
  try { assert.throws(() => openIsolatedOracleReconciliationStore(aliasRoot), /isolated/); }
  finally { await fs.unlink(aliasRoot); }
});

test('proof installation failure leaves only nonauthorizing private evidence and never a database', async t => {
  const store = openIsolatedOracleReconciliationStore(path.dirname(cockpitDbPath()));
  const bytes = Buffer.from('exclusive proof installation failure witness');
  const link = fs.link;
  t.mock.method(fs, 'link', async () => { throw new Error('modeled crash before proof publication'); });
  await assert.rejects(store.installProof(bytes, 'text'), /modeled crash/);
  t.mock.restoreAll();
  assert.equal(fs.link, link);
  assert.equal(existsSync(cockpitDbPath()), false);
  const ref = await store.installProof(bytes, 'text');
  assert.deepEqual(await readOracleReconciliationProof(ref), bytes);
  const directory = path.join(forensicRoots().root, ref.namespace, ref.sha256.slice(0, 2));
  assert.equal((await fs.readdir(directory)).filter(n => n.endsWith('.part')).length, 1);
});

test('retry after linked proof crash completes every ancestor and final-directory fsync before success', async t => {
  const root=path.dirname(cockpitDbPath()),store=openIsolatedOracleReconciliationStore(root);
  const bytes=Buffer.from('post-link durability retry witness'),digest=createHash('sha256').update(bytes).digest('hex');
  const leaf=path.join(forensicRoots().root,'oracle-reconciliation-proofs','v1',digest.slice(0,2)),final=path.join(leaf,digest);
  const open=fs.open,events=[];let injected=false;
  t.mock.method(fs,'open',async (file,flags,...rest)=>{
    const handle=await open(file,flags,...rest);
    if(typeof flags==='number'&&(flags&constants.O_DIRECTORY))return {
      async sync(){events.push(String(file));if(String(file)===leaf&&existsSync(final)&&!injected){injected=true;throw new Error('modeled post-link pre-directory-sync crash');}await handle.sync();},
      close:()=>handle.close(),
    };
    return handle;
  });
  await assert.rejects(store.installProof(bytes,'text'),/post-link pre-directory-sync/);
  assert.equal(injected,true);assert.equal(existsSync(final),true);assert.equal((await fs.stat(final)).nlink,1);
  events.length=0;
  const ref=await store.installProof(bytes,'text');
  const expected=[root,forensicRoots().root,path.join(forensicRoots().root,'oracle-reconciliation-proofs'),path.join(forensicRoots().root,'oracle-reconciliation-proofs','v1'),leaf];
  assert.deepEqual(events,expected,'a successful retry must re-establish every mkdir/link directory barrier in order');
  assert.deepEqual(await readOracleReconciliationProof(ref),bytes);
  assert.equal(existsSync(cockpitDbPath()),false);
  t.mock.restoreAll();
});

test('isolated authority publication joins a real failed receipt without re-adopting its 46 objects', async () => {
  fixture = await storedSubject();
  const {isolated,authority,receipt} = fixture;
  const result = await isolated.commitAuthority(authority,{idempotencyKey:'first'});
  assert.deepEqual(result,{authority,replayed:false,isolated:true});
  assert.deepEqual(readOracleReconciliation(authority.id),authority);
  assert.deepEqual(findOracleReconciliation(authority.subject.caseId,fixture.attemptId),authority);
  assert.equal(receipt.completion,'failed');
  assert.equal(new Set(receipt.outputs.map(o=>o.sha256)).size,41);
});

import { cockpitDb } from '@/lib/server/sqlite';
import { canonicalForensicJson, forensicHash } from '@/lib/forensics/canonical';
import * as c from '@/lib/forensics/oracle-reconciliation-contracts';
import { readOracleReconciliationDisposition } from '@/lib/forensics/oracle-reconciliation-store';
import { getForensicReceipt, listCaseDerivations, listCaseAudit } from '@/lib/forensics/store';
import { queuedChild,queuedRetry } from './fixtures/oracle-reconciliation-store.mjs';
import { sha,time } from './fixtures/oracle-reconciliation.mjs';

function reseal(a) {const {authoritySha256,...m}=structuredClone(a);return c.sealOracleReconciliationAuthority(m);}
function sqlRecord(table,v,caseId=v.caseId,createdAt=v.createdAt){return cockpitDb().prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?)`).run(v.id,caseId,createdAt,canonicalForensicJson(v),forensicHash(v));}

test('semantic replay ignores verifier observation time but preserves the original authority and object IDs',async()=>{
 const {isolated,authority:a,receipt}=fixture,b=structuredClone(a);b.id=randomUUID();b.createdAt='2026-10-04T04:00:00.000Z';b.verification.runId=randomUUID();b.verification.startedAt=b.createdAt;b.verification.finishedAt=b.createdAt;
 b.verification.proofCapsule=await isolated.installProof(Buffer.from('second modeled verifier observation'),'text');
 const replay=await isolated.commitAuthority(reseal(b),{idempotencyKey:'second-verifier'});
 assert.deepEqual(replay,{authority:a,replayed:true,isolated:true});assert.deepEqual(getForensicReceipt(receipt.id),receipt);
 assert.equal(listCaseDerivations(a.subject.caseId).length,46);
 assert.throws(queuedRetry(fixture).execute,/cannot be retried/);
 const sameId=structuredClone(a);sameId.createdAt=b.createdAt;await assert.rejects(isolated.commitAuthority(reseal(sameId),{idempotencyKey:'first'}),/identity/);
 const changed=structuredClone(b);changed.failureCharacterization.possibleAlternativeCauses.push('different semantic evidence');await assert.rejects(isolated.commitAuthority(reseal(changed),{idempotencyKey:'first'}),/immutable intent|conflict/);
 assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM forensic_oracle_reconciliations').get().n,1);
});

test('real SQLite refuses UPDATE DELETE and REPLACE of authority, mapping and original failed receipt with recursive triggers off',()=>{
 const db=cockpitDb();db.exec('PRAGMA recursive_triggers=OFF');
 try{
  for(const table of ['forensic_oracle_reconciliations','forensic_oracle_reconciliation_requests','forensic_receipts']){
   assert.throws(()=>db.exec(`UPDATE ${table} SET ${table.endsWith('requests')?'created_at=created_at':'payload_json=payload_json'}`),/immutable/);
   assert.throws(()=>db.exec(`DELETE FROM ${table}`),/immutable|append-only/);
   assert.throws(()=>db.exec(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),/immutable|replacement/);
  }
  const alternate=structuredClone(fixture.authority);alternate.id=randomUUID();
  assert.throws(()=>sqlRecord('forensic_oracle_reconciliations',reseal(alternate),alternate.subject.caseId),/subject is immutable/);
  assert.deepEqual(getForensicReceipt(fixture.receipt.id),fixture.receipt);
 }finally{db.exec('PRAGMA recursive_triggers=ON');}
});

test('SQL subject guard rejects a hash-consistent orphan and the same mutation passes when only that guard is deliberately removed',()=>{
 const db=cockpitDb(),a=structuredClone(fixture.authority);a.id=randomUUID();a.subject.originalAttemptId=randomUUID();a.subject.originalReceiptId=a.subject.originalAttemptId;a.originalOutcome.receipt.id=a.subject.originalAttemptId;a.approval.subjectAttemptId=a.subject.originalAttemptId;
 for(const row of a.outputs.inventory)row.attemptId=a.subject.originalAttemptId;a.outputs.closureSha256=forensicHash(a.outputs.inventory);const orphan=reseal(a);
 assert.throws(()=>sqlRecord('forensic_oracle_reconciliations',orphan,a.subject.caseId),/exact failed subject/);
 db.exec('SAVEPOINT deliberate_oracle_guard_mutation');
 try{db.exec('DROP TRIGGER forensic_oracle_reconciliations_subject');assert.doesNotThrow(()=>sqlRecord('forensic_oracle_reconciliations',orphan,a.subject.caseId));}
 finally{db.exec('ROLLBACK TO deliberate_oracle_guard_mutation; RELEASE deliberate_oracle_guard_mutation');}
 assert.equal(readOracleReconciliation(orphan.id),null);
});

test('a real nested job admission commits a binding+claim atomically and rejects changed inputs and a second child for the same stage',()=>{
 const failed=queuedChild(fixture,0,{after(){throw new Error('modeled crash after binding');}});
 assert.throws(failed.execute,/modeled crash/);
 for(const [table,id]of [['forensic_oracle_stage_bindings',failed.binding.id],['forensic_experiments',failed.spec.id],['cockpit_jobs',failed.jobId]])assert.equal(cockpitDb().prepare(`SELECT id FROM ${table} WHERE id=?`).get(id),undefined);
 assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM forensic_oracle_stage_claims').get().n,0);
 const bad=queuedChild(fixture,0,{change(b){b.resolvedInputsSha256=sha('changed-inputs');}});assert.throws(bad.execute,/resolved child|frozen input/);
 let raw;
 raw=queuedChild(fixture,2,{bind:false,after(){sqlRecord('forensic_oracle_stage_bindings',raw.binding);}});assert.throws(raw.execute,/stage predecessor/);
 raw=queuedChild(fixture,0,{bind:false,change(b){b.directArtifactParent.state=fixture.authority.verifiedComputation.checkpointArtifacts.optimizer;},after(){sqlRecord('forensic_oracle_stage_bindings',raw.binding);}});assert.throws(raw.execute,/exact authority/);
 const good=queuedChild(fixture);good.execute();fixture.child=good;
 assert.equal(fixture.isolated.assertUse(good.binding,'launch',()=>{}).downstreamExecutionAuthorized,false);
 assert.equal(fixture.isolated.assertUse(good.binding,'resume',()=>{}).phase,'resume');
 assert.throws(()=>fixture.isolated.assertUse(good.binding,'launch',()=>false),/boolean attestation/);
 assert.throws(()=>fixture.isolated.assertUse(good.binding,'seal',()=>{throw new Error('raw service unavailable');}),/raw service unavailable/);
 assert.deepEqual(readOracleStageBinding(good.attemptId),good.binding);
 assert.deepEqual(fixture.isolated.commitStageBinding(good.binding),{binding:good.binding,replayed:true,isolated:true});
 const duplicate=queuedChild(fixture);assert.throws(duplicate.execute,/stage already claimed|UNIQUE|logical attempt conflicts/);
 assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM forensic_oracle_stage_claims').get().n,1);
 assert.equal(cockpitDb().prepare('SELECT id FROM cockpit_jobs WHERE id=?').get(duplicate.jobId),undefined);
 const wrongOrder=queuedChild(fixture,2);assert.throws(wrongOrder.execute,/dependency|not complete/);
});

test('SQL refuses binding/claim/audit replacement and malformed foreign disqualification',()=>{
 const db=cockpitDb();db.exec('PRAGMA recursive_triggers=OFF');
 try{for(const table of ['forensic_oracle_stage_bindings','forensic_oracle_stage_claims']){
  assert.throws(()=>db.exec(`UPDATE ${table} SET created_at=created_at`),/immutable/);
  assert.throws(()=>db.exec(`DELETE FROM ${table}`),/append-only|immutable/);
  assert.throws(()=>db.exec(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),/replacement|claimed|immutable/);
 }}finally{db.exec('PRAGMA recursive_triggers=ON');}
 const a=fixture.authority,dm={schema:'forensic-oracle-reconciliation-disqualification/v1',id:randomUUID(),caseId:a.subject.caseId,createdAt:time,authority:{id:randomUUID(),sha256:a.authoritySha256},reason:'modeled foreign authority',evidence:[a.verification.proofCapsule]};
 const d=c.sealOracleReconciliationDisqualification(dm),audit={id:d.id,caseId:d.caseId,kind:'oracle-reconciliation-disqualified',actor:'modeled',at:d.createdAt,subjectId:d.authority.id,details:d};
 assert.throws(()=>sqlRecord('forensic_audit',audit,audit.caseId,audit.at),/exact immutable authority/);
});

test('typed disqualification is monotonic and replay returns the old evidence without reactivation',async()=>{
 const a=fixture.authority,d=c.sealOracleReconciliationDisqualification({schema:'forensic-oracle-reconciliation-disqualification/v1',id:randomUUID(),caseId:a.subject.caseId,createdAt:time,authority:{id:a.id,sha256:a.authoritySha256},reason:'modeled integrity quarantine',evidence:[a.verification.proofCapsule]});
 await fixture.isolated.disqualify(d);
 for(const phase of ['launch','resume','seal'])assert.throws(()=>fixture.isolated.assertUse(fixture.child.binding,phase,()=>{}),/disqualified/);
 assert.deepEqual(await fixture.isolated.disqualify(d),d);
 const disposition=readOracleReconciliationDisposition(a.id);assert.deepEqual(disposition.disqualifications,[d]);assert.equal(disposition.publicationAuthorized,false);assert.equal(disposition.downstreamExecutionAuthorized,false);
 const replay=await fixture.isolated.commitAuthority(a,{idempotencyKey:'after-denial'});assert.equal(replay.replayed,true);assert.deepEqual(readOracleReconciliationDisposition(a.id),disposition);
 assert.deepEqual(getForensicReceipt(fixture.receipt.id),fixture.receipt);assert.deepEqual(readOracleStageBinding(fixture.child.attemptId),fixture.child.binding);
 assert.throws(queuedChild(fixture,2).execute,/disqualified/);
 const before=listCaseAudit(a.subject.caseId).length;const dm=structuredClone(d);delete dm.disqualificationSha256;dm.reason='changed reason';await assert.rejects(fixture.isolated.disqualify(c.sealOracleReconciliationDisqualification(dm)),/conflicts/);assert.equal(listCaseAudit(a.subject.caseId).length,before);
});

test('read projections reject corruption even when a same-owner writer has removed SQL immutability guards',()=>{
 const db=cockpitDb(),a=fixture.authority,trigger=db.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' AND name='forensic_oracle_reconciliations_no_update'").get().sql;
 try{db.exec('DROP TRIGGER forensic_oracle_reconciliations_no_update');db.prepare("UPDATE forensic_oracle_reconciliations SET payload_sha256=? WHERE id=?").run(sha('wrong-column'),a.id);assert.throws(()=>readOracleReconciliation(a.id),/integrity/);}
 finally{db.prepare('UPDATE forensic_oracle_reconciliations SET payload_sha256=? WHERE id=?').run(forensicHash(a),a.id);db.exec(trigger);}
 assert.deepEqual(readOracleReconciliation(a.id),a);
});

import os from 'node:os';
import {spawn} from 'node:child_process';
const worker=path.resolve('tests/fixtures/oracle-reconciliation-store-worker.mjs');
function processWorker(root,mode) {
 const proc=spawn(process.execPath,['--experimental-strip-types','--disable-warning=ExperimentalWarning','--conditions','react-server','--import','./tests/setup.mjs',worker,mode],{cwd:process.cwd(),env:{...process.env,COCKPIT_DB_PATH:path.join(root,'cockpit.db'),COCKPIT_FORENSICS_ROOT:path.join(root,'forensics')},stdio:['pipe','pipe','pipe']});
 let stdout='',stderr='',readyResolve,readyReject;const ready=new Promise((r,j)=>{readyResolve=r;readyReject=j;});
 proc.stdout.on('data',b=>{stdout+=b;if(stdout.includes('READY\n'))readyResolve();});proc.stderr.on('data',b=>stderr+=b);
 const done=new Promise((resolve,reject)=>{proc.on('error',reject);proc.on('exit',code=>{if(code!==0){const error=new Error(`isolated ${mode} failed ${code}: ${stderr}\n${stdout}`);readyReject(error);reject(error);}else resolve(stdout.trim().split('\n').filter(x=>x&&x!=='READY').map(x=>JSON.parse(x)));});});
 ready.catch(()=>{});done.catch(()=>{});
 return {proc,ready,done};
}
test('two independent processes race one subject and commit exactly one immutable identity without a second lock owner',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'oracle-store-race-'));
 try{
  await processWorker(root,'seed').done;const a=processWorker(root,'race');await a.ready;const b=processWorker(root,'race');
  await Promise.all([a.ready,b.ready]);a.proc.stdin.end('go\n');b.proc.stdin.end('go\n');
  const [ar,br]=await Promise.all([a.done,b.done]);assert.equal(ar[0].id,br[0].id);assert.deepEqual([ar[0].replayed,br[0].replayed].sort(),[false,true]);assert.equal(ar[0].authorities,1);assert.equal(br[0].authorities,1);
  const first=[ar[0],br[0]].find(x=>!x.replayed),second=[ar[0],br[0]].find(x=>x.replayed);assert.equal(first.writerAt!==null,true);assert.equal(first.elapsedMs>=250,true);assert.equal(second.writerAt,null);assert.equal(second.elapsedMs>=200,true);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
for(const mode of ['audit-crash','file-drift','schema-gap','freshness','growing-prefix'])test(`isolated full process ${mode} refuses without repair or receipt mutation`,async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),`oracle-store-${mode}-`));
 try{await processWorker(root,'seed').done;const [result]=await processWorker(root,mode).done;assert.equal(Object.values(result).includes(false),false);if(mode==='audit-crash')assert.equal(result.receiptCompletion,'failed');if(mode==='growing-prefix'){assert.equal(result.completedPrefix,2);assert.equal(result.claims,3);}}
 finally{await fs.rm(root,{recursive:true,force:true});}
});

test('two separate job-admission processes compete for one next-stage binding and claim',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'oracle-stage-race-'));
 try{await processWorker(root,'seed').done;await processWorker(root,'commit-only').done;
  const a=processWorker(root,'stage-race');await a.ready;const b=processWorker(root,'stage-race');await Promise.all([a.ready,b.ready]);a.proc.stdin.end('go\n');b.proc.stdin.end('go\n');
  const [ar,br]=await Promise.all([a.done,b.done]);assert.deepEqual([ar[0].accepted,br[0].accepted].sort(),[false,true]);
  const refused=[ar[0],br[0]].find(r=>!r.accepted);assert.match(refused.error,/logical attempt conflicts|claimed|UNIQUE|database is locked/);const [final]=await processWorker(root,'counts').done;assert.equal(final.jobs,1);assert.equal(final.counts.forensic_oracle_stage_claims,1);assert.equal(final.counts.forensic_oracle_stage_bindings,1);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('ordinary retry admission and publication race under the same existing SQLite owner; both cannot commit',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'oracle-publication-retry-race-'));
 try{await processWorker(root,'seed').done;
  const a=processWorker(root,'publication-race');await a.ready;const b=processWorker(root,'retry-race');await Promise.all([a.ready,b.ready]);a.proc.stdin.end('go\n');b.proc.stdin.end('go\n');
  const [ar,br]=await Promise.all([a.done,b.done]);assert.deepEqual([ar[0].accepted,br[0].accepted].sort(),[false,true]);
  if(ar[0].accepted)assert.match(br[0].error,/cannot be retried|database is locked/);else assert.match(ar[0].error,/retry|downstream intent|failed subject|database is locked/);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

for(const [mode,description,proof]of[
 ['fresh','a historical reconciliation permits a separately frozen generation','distinctSpecAdmitted'],
 ['same','the same frozen generation still refuses an O0 retry atomically','sameFrozenRefusedAtomically'],
 ['none','no reconciliation does not block a fresh ordinary spec','distinctSpecAdmitted'],
 ['unrelated','a different scientific experiment is not blocked','distinctSpecAdmitted'],
 ['failed-parent','a fresh spec cannot reuse or rewrite the original failed O0 receipt','failedParentRefused'],
 ['before-publication','an already admitted cross-generation retry still prevents first publication','firstPublicationConflictPreserved'],
 ['migration-cached','the prior cross-generation trigger is replaced on a cached connection without rewriting rows','cachedMigrationPreservedRows'],
])test(`oracle SQL retry scope: ${description}`,async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),`oracle-retry-${mode}-`));
 try{
  await processWorker(root,'seed').done;const[result]=await processWorker(root,`retry-scope-${mode}`).done;
  assert.equal(result[proof],true);assert.equal(result.originalReceiptUnchanged,true);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});

test('a newly opened connection replaces the old retry trigger and preserves every stored forensic row',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'oracle-retry-migration-open-'));
 try{
  await processWorker(root,'seed').done;const[old]=await processWorker(root,'retry-scope-migration-prepare').done;assert.equal(old.oldTriggerInstalled,true);
  const[result]=await processWorker(root,'retry-scope-migration-open').done;
  assert.equal(result.reopenedMigrationPreservedRows,true);assert.equal(result.freshAllowedSameFrozenRefused,true);assert.equal(result.originalReceiptUnchanged,true);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
