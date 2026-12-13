import assert from 'node:assert/strict';
import {attentionReceiptFixture} from './prism-attention-receipt-fixtures.mjs';
import {initializeGenerationReceipt,appendGenerationReceiptEvidence} from '@/lib/receipts/ledger';
import {readGenerationReceipt} from '@/lib/receipts/read';
export const epoch='attention-receipt-cpu-fixture-v1',at='2026-09-30T00:00:00.000Z';
export function seedAttentionReceipt(db,fixture=attentionReceiptFixture()){
 const f=fixture,{id:runId}=f.run;
 db.prepare(`INSERT INTO cockpit_jobs(id,kind,job_class,status,project_id,prompt_id,resource_type,resource_id,payload_json,result_json,created_at,updated_at,finished_at) VALUES(?, 'workflow-package','gpu','admitting','__library__',?,'lab-run',?,?,'{}',?,?,?)`).run(runId,runId,runId,JSON.stringify({resource:{type:'lab-run',id:runId,sourceSnapshot:f.source,sourceSha256:f.history[0].payload.resource.sourceSha256}}),at,at,at);
 const evidence=Object.fromEntries(f.history.filter(e=>e.eventKey.startsWith('initial:')).map(e=>[e.link,{state:e.state,payload:e.payload}]));
 evidence.intent={state:'present',payload:{contractVersion:1,rawIntent:{runDiscipline:'experiment'}}};
 evidence['submitted-graph']={state:'not-run',payload:{contractVersion:1,candidateGraph:f.graph,candidateGraphSha256:f.history.find(e=>e.link==='submitted-graph').payload.graphSha256,reason:'Synthetic CPU fixture compilation; no GPU Run.'}};
 const initial=initializeGenerationReceipt({runId,evidenceEpoch:epoch,evidence,recordedAt:at});
 for(const e of f.history){const actual=e.eventKey.startsWith('initial:')?initial.events.find(x=>x.eventKey===e.eventKey):appendGenerationReceiptEvidence({runId,evidenceEpoch:epoch,eventKey:e.eventKey,link:e.link,state:e.state,payload:e.payload,recordedAt:at}).event;Object.assign(e,actual);}
 db.prepare("UPDATE cockpit_jobs SET status='succeeded' WHERE id=?").run(runId);
 const r=readGenerationReceipt(runId);assert.equal(r.status,'available',r.message);assert.deepEqual(r.attentionObservations,[]);
 return{...f,epoch,append:(payload,state='present',eventKey=`measurements:prism-attention:v1:${payload.authority.stage}`)=>appendGenerationReceiptEvidence({runId,evidenceEpoch:epoch,eventKey,link:'measurements',state,payload,recordedAt:at})};
}
