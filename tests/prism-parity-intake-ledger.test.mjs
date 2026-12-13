import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './prism-parity-intake-fixtures.mjs';
import { cockpitDb } from '../lib/server/sqlite.ts';
import { initializeGenerationReceipt, appendGenerationReceiptEvidence } from '../lib/receipts/ledger.ts';
import { readGenerationReceipt } from '../lib/receipts/read.ts';
import { readWorkflowPackageRuntimeCheckpoint } from '../lib/receipts/workflow-package-runtime.ts';
import { readExactPrismRuntimeRecords } from '../lib/lab/prism-parity-reader-server.ts';
import { LAB_PRISM_GATES } from '../lib/comfy/ltx25-lab-prism-packages.ts';
import { ingestPrismParityVerdict, readPrismParityTakeAuthority } from '../lib/lab/prism-parity-intake-server.ts';

test('real outer transaction and ledger SAVEPOINT append/replay preserve original bytes and do not confer output readiness',async()=>{
 const s=setup(),db=cockpitDb(),epoch=s.rows[s.runId].receipt.evidenceEpoch;
 db.prepare(`INSERT INTO cockpit_jobs(id,kind,job_class,status,project_id,payload_json,result_json,created_at,updated_at) VALUES(?,'render-stage','gpu','succeeded','__library__','{}','{}',?,?)`).run(s.runId,'2026-09-30T00:00:00Z','2026-09-30T00:00:00Z');
 initializeGenerationReceipt({runId:s.runId,evidenceEpoch:epoch});
 const before=readGenerationReceipt(s.runId);assert.equal(before.links['output-artifact'].state,'not-run');
 // The artifact/receipt fixtures are injected; the writer reservation, SAVEPOINT, integrity,
 // immutable-event trigger and replay are the real SQLite/ledger owners under tests/setup.
 const {commit,append,...reads}=s.d;
 const first=await ingestPrismParityVerdict(s.runId,s.bytes(),reads);
 assert.equal(first.inserted,true);assert.equal(db.isTransaction,false);
 const after=readGenerationReceipt(s.runId);assert.equal(after.status,'available',after.message);assert.equal(after.links['output-artifact'].state,'not-run');
 assert.throws(()=>readWorkflowPackageRuntimeCheckpoint({runId:s.runId,evidenceEpoch:epoch}));
 const event=after.history.find(e=>e.eventId===first.eventId);assert.equal(event.payload.measurements[0].value.source.content,new TextDecoder().decode(s.bytes()));
 const gate=LAB_PRISM_GATES.find(g=>g.lane==='t2v-adapter');
 // Query the real private ledger by exact scope and revalidate the five injected authorities.
 const records=readExactPrismRuntimeRecords(s.runId,{...reads,
  currentTake:()=>({gate,...readPrismParityTakeAuthority(s.runId,gate.prism,gate,s.d)}),
  readReceipt:id=>{const receipt=s.d.readReceipt(id);if(id===s.runId)receipt.history.push(event);return receipt;},
 });
 assert.equal(records.length,1);assert.equal(records[0].state,'pass');assert.equal(records[0].receiptEvidence.eventId,first.eventId);
 const second=await ingestPrismParityVerdict(s.runId,s.bytes(),reads);assert.equal(second.inserted,false);assert.equal(second.eventId,first.eventId);assert.equal(second.sequence,first.sequence);
 assert.equal(readGenerationReceipt(s.runId).history.length,after.history.length);
 assert.throws(()=>db.prepare('UPDATE generation_receipt_events SET payload_json=? WHERE event_id=?').run('{}',first.eventId),/immutable|append|update|readonly/i);
 const malformed=structuredClone(event.payload);malformed.measurements[0].value.source.content+=' ';
 assert.throws(()=>appendGenerationReceiptEvidence({runId:s.runId,evidenceEpoch:epoch,eventKey:event.eventKey,link:'measurements',state:'present',payload:malformed}),/content address/);
 assert.equal(db.isTransaction,false);assert.equal(readGenerationReceipt(s.runId).history.length,after.history.length);
 const retryBytes=new TextEncoder().encode(new TextDecoder().decode(s.bytes())+' ');
 await assert.rejects(ingestPrismParityVerdict(s.runId,retryBytes,{...reads,append:input=>{appendGenerationReceiptEvidence(input);throw Error('simulated post-append failure');}}),/simulated post-append/);
 assert.equal(db.isTransaction,false);assert.equal(readGenerationReceipt(s.runId).history.length,after.history.length,'outer rollback must undo the inner SAVEPOINT append');
});
