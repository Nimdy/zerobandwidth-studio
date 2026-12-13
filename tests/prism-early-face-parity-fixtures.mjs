/** Synthetic success metadata and PNGs; no GPU, inference or parity measurement. */
import { randomUUID } from 'node:crypto';
import { stableJsonSha256 } from '../lib/comfy/template-parity.ts';
import { LAB_PRISM_GATES } from '../lib/comfy/ltx25-lab-prism-packages.ts';
import { OFFERED_EARLY_FACE_OBSERVATION_POLICY } from '../lib/lab/lab-early-face-policy.ts';
import { prismFaceAuthorityFromReceipt, prismFaceEventKey } from '../lib/receipts/prism-face-observation.ts';
import { EARLY_FACE_PRISM_ROLES, completedEarlyFaceWorkload, earlyFacePrismScope } from '../lib/lab/prism-early-face-parity.ts';
import { readEarlyFacePrismRoleAuthority } from '../lib/lab/prism-early-face-parity-authority.ts';
import { setup } from './prism-parity-intake-fixtures.mjs';
import { prismFaceFixture } from './prism-face-fixtures.mjs';
export const eventFor=(s,role,link,key)=>s.rows[s.verdict.runs[role].runId].receipt.history.find(e=>e.state==='present'&&e.link===link&&(!key||e.eventKey===key));
export async function earlyFaceParityFixture(options={}){
 const s=setup(),gate=LAB_PRISM_GATES.find(g=>g.lane==='t2v-adapter'),f=await prismFaceFixture();
 // Each candidate owns six distinct immutable Runs, even across test candidates.
 const renames=Object.keys(s.rows).map(id=>[id,id===s.runId&&options.observeRunId?options.observeRunId:randomUUID()]);
 let rowText=JSON.stringify(s.rows),verdictText=JSON.stringify(s.verdict);
 for(const [old,id]of renames){rowText=rowText.replaceAll(old,id);verdictText=verdictText.replaceAll(old,id);}
 for(const id of Object.keys(s.rows))delete s.rows[id];Object.assign(s.rows,JSON.parse(rowText));Object.assign(s.verdict,JSON.parse(verdictText));s.runId=s.verdict.runs.observe.runId;
 s.gate=gate;s.verdict.schema='prism-parity/v4';s.bundles=new Map();s.png=f.png;
 s.d.readFaceBundle=async sha=>{s.calls.push('bundle');return structuredClone(s.bundles.get(sha)??null);};
 const id=randomUUID(),old=s.verdict.runs.observe.runId;
 s.verdict.runs.tapControl=JSON.parse(JSON.stringify(s.verdict.runs.observe).replaceAll(old,id));
 s.rows[id]=JSON.parse(JSON.stringify(s.rows[old]).replaceAll(old,id));
 s.verdict.gated.expectedRevisions.tapControl=s.verdict.runs.observe.expectedRevision;
 s.refresh=role=>{
  const row=s.rows[s.verdict.runs[role].runId],pack=eventFor(s,role,'workflow-package'),source=pack.payload.resource.sourceSnapshot;
  const accepted=eventFor(s,role,'submitted-graph'),executed=eventFor(s,role,'executed-graph');
  for(const e of [accepted,executed])e.payload.graphSha256=stableJsonSha256(e.payload.graph);
  pack.payload.resource.sourceSha256=stableJsonSha256(source);row.run.sourceSha256=pack.payload.resource.sourceSha256;
  for(const o of row.receipt.memoryObservations){o.submittedGraphSha256=accepted.payload.graphSha256;o.executedGraphSha256=executed.payload.graphSha256;}
  for(const e of row.receipt.history){
   if(e.eventKey.startsWith('measurements:execution-memory:v1:')){e.payload.submittedGraphSha256=accepted.payload.graphSha256;e.payload.executedGraphSha256=executed.payload.graphSha256;}
   e.payloadSha256=stableJsonSha256(e.payload);if(e.eventKey.startsWith('measurements:execution-memory:v1:'))e.eventKey='measurements:execution-memory:v1:'+e.payloadSha256;
   e.eventId=stableJsonSha256({runId:row.run.runId,key:e.eventKey,payload:e.payload});
  }
 };
 for(const role of EARLY_FACE_PRISM_ROLES)s.refresh(role);
 for(const role of ['observe','arm']){
  const row=s.rows[s.verdict.runs[role].runId],pack=eventFor(s,role,'workflow-package');
  Object.assign(pack.payload.resource.sourceSnapshot,{version:2,earlyFaceObservation:structuredClone(OFFERED_EARLY_FACE_OBSERVATION_POLICY)});
  s.refresh(role);
  const authority=prismFaceAuthorityFromReceipt(row.receipt.history,row.receipt.run);
  const taps=eventFor(s,role,'measurements','measurements:cockpit-taps:v1').payload.measurements[0].value;
  for(const callbackIndex of [1,2]){
   const record=f.record(callbackIndex),file=taps.files.find(e=>e.label==='stage1'&&e.stream==='tap'&&e.step===callbackIndex);
   record.authority=structuredClone(authority);record.tap={sha256:file.sha256,packSha256:taps.pack.sha256,indexSha256:'f'.repeat(64)};
   Object.assign(record.tiny.source,{runId:authority.runId,promptId:authority.promptId,sha256:record.tap.sha256,packSha256:record.tap.packSha256,indexSha256:record.tap.indexSha256});
   Object.assign(record.faces.source,{runId:authority.runId,promptId:authority.promptId,packageId:authority.packageId,revisionId:authority.revisionId,submittedGraphSha256:authority.submittedGraphSha256,tensorSha256:record.tap.sha256,packSha256:record.tap.packSha256,indexSha256:record.tap.indexSha256});
   const manifest={version:1,recordSha256:stableJsonSha256(record),images:record.tiny.frames};
   const report={...record,bundle:{manifestSha256:stableJsonSha256(manifest),manifest}};
   s.bundles.set(report.bundle.manifestSha256,{observation:report,images:[0,60,120].map(frame=>({frame,sha256:record.tiny.frames[0].sha256,png:f.png.toString('base64')}))});
   const eventKey=prismFaceEventKey(report),payloadSha256=stableJsonSha256(report);
   row.receipt.history.push({runId:authority.runId,eventKey,link:'measurements',state:'present',payload:report,payloadSha256,eventId:stableJsonSha256({role,eventKey,payloadSha256}),sequence:1000+callbackIndex});
  }
 }
 s.derive=()=>{
  for(const role of EARLY_FACE_PRISM_ROLES)s.verdict.runs[role]=structuredClone(readEarlyFacePrismRoleAuthority(role,s.verdict.runs[role].runId,gate,s.d).facts);
  const observe=s.verdict.runs.observe;
  s.verdict.workloadScope=earlyFacePrismScope(observe.configuration,completedEarlyFaceWorkload(observe.workload,{runId:observe.runId,packageId:observe.packageId,revisionId:observe.expectedRevision,manifestSha256:observe.configuration.manifestSha256}),gate.lane);
 };
 s.derive();return s;
}
