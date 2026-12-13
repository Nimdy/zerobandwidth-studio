/** Real serialization/reader boundary; all arithmetic and adoption chronology are
 * explicitly modeled. No actual fixture, service execution or authority is used. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {forensicByteHash,forensicHash} from '@/lib/forensics/canonical';
import {parseOracleInitHistory as correctedReader} from '@/lib/forensics/oracle-init-results';
import {parseSpatialHistory,spatialRecord} from '@/lib/forensics/spatial-types';
import {spatialSame} from '@/lib/forensics/spatial-read-server';
import {oracleInitError} from '@/lib/forensics/oracle-init-inputs';
import {assessOracleFailureEvidence} from '@/lib/forensics/oracle-reconciliation-assessment';
import {oracleInitAuthorityFixture} from './fixtures/oracle-init-authority.mjs';

// Exact retained function text, not a relaxed or reimplemented old reader. Its
// complete old source can also be supplied to exercise the preserved module.
const originalFunction = String.raw`export function parseOracleInitHistory(value: unknown, authority: OracleInitCameraAuthority, binding: OracleInitBinding): SpatialHistory {
  const r = spatialRecord(value), { cameraAuthority, oracleInit, oracleAuthority, diagnosticLabel, privilegedGeometryUsed, productionInitializationEligible, scientificQualification, geometryReadThisStage, ...body } = r;
  if (r.schema !== "forensic-spatial-oracle-init-history/v1" || !spatialSame(cameraAuthority, authority) || !spatialSame(oracleInit, binding) || oracleAuthority !== "ORACLE_SYNTHETIC_DIAGNOSTIC" || diagnosticLabel !== "ORACLE / PRIVILEGED DIAGNOSTIC" || privilegedGeometryUsed !== (binding.arm === "oracle") || productionInitializationEligible !== false || scientificQualification !== false || geometryReadThisStage !== (binding.arm === "oracle")) oracleInitError("Oracle initialization history changed privileged scope or binding.");
  return parseSpatialHistory({ ...body, schema: "forensic-spatial-history/v1" });
}
`;
assert.equal(forensicByteHash(Buffer.from(originalFunction)),'ce783aa303d9b80a7944dd6f36bea2b62173f9211b7513ad2d9f781238ae252a');
const source=process.env.ORACLE_HISTORY_READER_SOURCE?readFileSync(process.env.ORACLE_HISTORY_READER_SOURCE,'utf8'):originalFunction;
const dependencies={'server-only':{}};
if(process.env.ORACLE_HISTORY_READER_SOURCE){
 assert.ok(source.includes(originalFunction.trimEnd()),'retained complete module must contain the byte-exact original function');
 for(const match of source.matchAll(/from "([^"]+)";/g))dependencies[match[1]]=await import(match[1].startsWith('./')?'@/lib/forensics/'+match[1].slice(2):match[1]);
}
const exports={};
new Function('require','exports','spatialRecord','spatialSame','oracleInitError','parseSpatialHistory',ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>dependencies[n],exports,spatialRecord,spatialSame,oracleInitError,parseSpatialHistory);
const oldReader=exports.parseOracleInitHistory;
const fixture=oracleInitAuthorityFixture('train','oracle'),authority=fixture.registry.freeze.cameraAuthority,binding=fixture.context.oracleInitBinding;
const child=spawnSync(python,['-B',fileURLToPath(new URL('./fixtures/oracle-history-writer.py',import.meta.url))],{
 input:JSON.stringify({authority,binding}),encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024,
 env:{...process.env,CUDA_VISIBLE_DEVICES:'',PYTHONDONTWRITEBYTECODE:'1'},
});
assert.equal(child.status,0,child.stderr);const produced=JSON.parse(child.stdout),computeCompletedAt=new Date().toISOString();
const raw=Buffer.from(produced.oracle.raw),payload=JSON.parse(raw),lastAdoptionAt=computeCompletedAt;
let capturedException=null,capturedConstructor=null;
try{oldReader(payload,authority,binding);}catch(error){capturedException={name:error.name,message:error.message};capturedConstructor=error.constructor.name;}
const recordedAt=new Date().toISOString(),corrected=correctedReader(payload,authority,binding);
const sourceMapping={buildSha256:forensicHash({modeled:'not-a-deployed-build'}),writerSha256:produced.sourcePins['forensics-server/oracle_init/science/oracle_init.py'],originalReaderSha256:forensicByteHash(Buffer.from(source)),correctedReaderSha256:forensicByteHash(readFileSync(new URL('../lib/forensics/oracle-init-results.ts',import.meta.url))),mappingEvidenceSha256:forensicHash({modeled:'directly loaded source identities only'})};
const directEvent={schema:'forensic-consumer-failure-observation/v1',attemptId:'10000000-0000-4000-8000-000000009999',phase:'post-compute-consumer',operation:'history-reader',consumerSha256:sourceMapping.originalReaderSha256,payloadSha256:forensicByteHash(raw),computeCompletedAt,lastAdoptionAt,recordedAt,exception:capturedException};
const directInput=()=>({originalReason:'Modeled captured reader rejection; not the original O0 error.',originalException:structuredClone(directEvent),contemporaneousBoundary:null,historicalSourceMapping:structuredClone(sourceMapping),replay:{payloadSha256:forensicByteHash(raw),oldReaderRejected:capturedException!==null,correctedReaderAccepted:true}});

test('real serialized writer reaches real old rejection and corrected acceptance with exact payload',()=>{
 assert.equal(produced.scope,'MODELED_CPU_HISTORY_BOUNDARY_ONLY_NO_SCIENTIFIC_RESULT');
 assert.equal(forensicByteHash(raw),produced.oracle.sha256);assert.equal(raw.byteLength,produced.oracle.byteLength);
 assert.deepEqual(corrected,payload);assert.ok(capturedException);assert.equal(capturedException.name,'Error');assert.equal(capturedConstructor,'SpatialContractError');
 for(const [name,sha]of Object.entries(produced.sourcePins))assert.equal(forensicByteHash(readFileSync(new URL('../'+name,import.meta.url))),sha);
 for(const [file,name]of [['spatial_gpu_child.py','train'],['spatial_gpu_child.py','initialization'],['oracle_init.py','Observer.__enter__.<locals>.initialize'],['oracle_init.py','Metadata.__enter__.<locals>.write'],['spatial_io.py','write_json']])assert.ok(produced.oracle.calls.some(r=>r.source===file&&r.function===name));
 const baseline=JSON.parse(produced.baseline.raw);assert.deepEqual(oldReader(baseline,authority,{...binding,arm:'baseline'}),parseSpatialHistory((({cameraAuthority,oracleInit,oracleAuthority,diagnosticLabel,privilegedGeometryUsed,productionInitializationEligible,scientificQualification,geometryReadThisStage,...body})=>({...body,schema:'forensic-spatial-history/v1'}))(baseline)));
 assert.deepEqual(parseSpatialHistory(JSON.parse(produced.legacy.raw)),JSON.parse(produced.legacy.raw));
});

test('actual captured modeled exception supports DIRECT proof without publishing or upgrading a receipt',()=>{
 const input=directInput(),before=structuredClone(input),r=assessOracleFailureEvidence(input);
 assert.equal(r.status,'PASS');assert.equal(r.classification,'DIRECT_POST_COMPUTE_FAILURE');assert.equal(r.originalExceptionPresent,true);
 assert.equal(r.publicationAuthorized,false);assert.equal(r.replayIsContemporaneous,false);assert.deepEqual(input,before);
 assert.equal(input.originalException.exception.message,capturedException.message);assert.equal(r.evidenceSha256,forensicHash(input));
});

test('retaining only the independent boundary proves reconstruction and never reconstructs an original exception',()=>{
 const input=directInput(),{exception,...boundary}=input.originalException;input.originalException=null;input.contemporaneousBoundary={...boundary,schema:'forensic-consumer-boundary-observation/v1'};
 const r=assessOracleFailureEvidence(input);assert.equal(r.status,'PASS');assert.equal(r.classification,'RECONSTRUCTED_BOUNDED_POST_COMPUTE_FAILURE');assert.equal(r.originalExceptionPresent,false);assert.equal(r.publicationAuthorized,false);assert.equal(input.originalException,null);
});

test('real old rejection and corrected acceptance alone remain UNKNOWN, even with loaded source identities',()=>{
 const input=directInput();input.originalException=null;
 const r=assessOracleFailureEvidence(input);assert.equal(r.status,'UNKNOWN');assert.equal(r.classification,'RECONSTRUCTED_FAILURE_INCOMPLETE');assert.equal(r.originalExceptionPresent,false);assert.equal(r.publicationAuthorized,false);assert.ok(r.missing.includes('contemporaneous-failure-boundary-or-complete-independent-boundary-proof'));
});

test('captured real boundary rejects changed payload, source, chronology, or mixed proof mode',()=>{
 for(const mutate of [i=>i.originalException.payloadSha256='0'.repeat(64),i=>i.originalException.consumerSha256='0'.repeat(64),i=>i.originalException.recordedAt='2000-01-01T00:00:00.000Z',i=>i.contemporaneousBoundary={...i.originalException}]){
  const input=directInput();mutate(input);assert.equal(assessOracleFailureEvidence(input).status,'FAIL');
 }
});

test('reader replay evidence requires exact boolean types and a closed record',()=>{
 for(const mutate of [i=>i.replay.oldReaderRejected='false',i=>i.replay.correctedReaderAccepted=1,i=>i.replay.extra=true,i=>i.replay.payloadSha256='not-a-hash']){
  const input=directInput();mutate(input);assert.throws(()=>assessOracleFailureEvidence(input));
 }
});

import {verifyOracleOriginalCampaignPrefix} from '@/lib/forensics/oracle-reconciliation-verifier';
import {ORACLE_RECONCILIATION_SCOPE} from '@/lib/forensics/oracle-reconciliation-contracts';
import {oracleInitWireInputs} from '@/lib/forensics/oracle-init-inputs';
import {canonicalForensicJson} from '@/lib/forensics/canonical';
import {parseForensicReceipt,parseExperimentSpec,parseExperimentAttempt} from '@/lib/forensics/contracts';
const pid=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function capturedPrefix(){
 const captured={experiments:[],attempts:[],receipts:[]},history={experiments:[],attempts:[],serviceRows:[],jobs:[]};
 const tuples=[['preflight','oracle',0,null],['preflight','oracle',1,null],['train','baseline',0,null],['render','baseline',0,'held-out'],['evaluate','baseline',0,'held-out'],['render','baseline',0,'validation'],['evaluate','baseline',0,'validation'],['consistency','baseline',0,null],['train','oracle',0,null]];
 for(const [i,[stage,arm,repeatIndex,mode]]of tuples.entries()){
  const f=oracleInitAuthorityFixture(stage,arm,repeatIndex),spec=structuredClone(f.spec);spec.id=pid(100+i);spec.parameters.oracleInit.freezeSha256=ORACLE_RECONCILIATION_SCOPE.freezeSha256;spec.inputs.forEach(x=>x.artifact.objectKey=x.artifact.sha256);
  if(stage==='render')spec.parameters.policy.mode=mode;if(stage==='evaluate'&&mode==='validation')spec.parameters.targets=spec.parameters.targets.slice(0,1);
  spec.parametersSha256=forensicHash(spec.parameters);const {specSha256,...sm}=spec;spec.specSha256=forensicHash(sm);parseExperimentSpec(spec);
  const time=`2026-10-04T01:00:${String(i).padStart(2,'0')}.000Z`,originalO0=i===8;
  const attempt=parseExperimentAttempt({schema:'forensic-attempt/v1',id:pid(200+i),caseId:spec.caseId,experimentId:spec.id,jobId:pid(300+i),status:originalO0?'failed':'succeeded',createdAt:time,updatedAt:time,details:{modeledInfrastructure:true}});
  const service={modeledInfrastructure:true,stage:stage,arm,repeatIndex,ordinal:i},material={schema:'forensic-receipt/v1',id:attempt.id,caseId:spec.caseId,experimentId:spec.id,attemptId:attempt.id,specSha256:spec.specSha256,inputs:spec.inputs.map(x=>x.artifact),analyzer:spec.analyzer,environmentSha256:spec.analyzer.environmentSha256,execution:originalO0?{detail:'Modeled reader failed'}:{service},outputs:[],findings:[],limitations:['Modeled prefix identity fixture; no scientific result.'],completion:originalO0?'failed':'complete',sealedAt:time};
  // Construct each receipt with its original intended completion, serialize and
  // invoke the actual strict reader; never convert a failed parent to complete.
  const receipt=parseForensicReceipt(JSON.parse(canonicalForensicJson({...material,receiptSha256:forensicHash(material)})));
  captured.experiments.push(spec);captured.attempts.push(attempt);captured.receipts.push(receipt);
  history.experiments.push(spec);history.attempts.push(attempt);history.jobs.push({id:attempt.jobId,resourceId:attempt.id,payload:{experimentId:spec.id,attemptId:attempt.id}});
  history.serviceRows.push({attemptId:attempt.id,specSha256:spec.specSha256,status:'succeeded',launchedAt:Date.parse(time)/1000,request:{attemptId:attempt.id,specSha256:spec.specSha256,analyzer:spec.analyzer,parameters:spec.parameters,inputs:oracleInitWireInputs(spec.inputs),resources:spec.resources},manifest:{attemptId:attempt.id,specSha256:spec.specSha256,completion:'complete',analyzer:spec.analyzer,inputs:oracleInitWireInputs(spec.inputs),execution:service}});
 }
 return{captured,history,freezeSha256:ORACLE_RECONCILIATION_SCOPE.freezeSha256};
}

test('original prefix requires all eight originally complete predecessors and the unchanged failed O0',()=>{
 const f=capturedPrefix(),before=structuredClone(f);assert.doesNotThrow(()=>verifyOracleOriginalCampaignPrefix(f.captured,f.history,f.freezeSha256));assert.deepEqual(f,before);
 assert.equal(f.captured.receipts.filter(r=>r.completion==='complete').length,8);assert.equal(f.captured.receipts[8].completion,'failed');
 for(const mutate of [x=>x.captured.receipts.pop(),x=>x.history.serviceRows.pop(),x=>x.captured.attempts.push(structuredClone(x.captured.attempts[0])),x=>x.history.serviceRows[0].status='running']){
  const bad=structuredClone(f);mutate(bad);assert.throws(()=>verifyOracleOriginalCampaignPrefix(bad.captured,bad.history,bad.freezeSha256));
 }
});

test('unstarted O1 or unbound O0 descendant cannot be laundered through the original-prefix check',()=>{
 for(const next of ['train','render']){
  const f=capturedPrefix(),source=structuredClone(f.captured.experiments[next==='train'?8:3]);source.id=pid(999);source.parameters.oracleInit.arm='oracle';source.parameters.oracleInit.repeatIndex=next==='train'?1:0;source.parametersSha256=forensicHash(source.parameters);const {specSha256,...material}=source;source.specSha256=forensicHash(material);f.captured.experiments.push(source);
  assert.throws(()=>verifyOracleOriginalCampaignPrefix(f.captured,f.history,f.freezeSha256));
 }
 const f=capturedPrefix(),row=structuredClone(f.history.serviceRows[8]);row.attemptId=pid(998);row.request.parameters.oracleInit.repeatIndex=1;f.history.serviceRows.push(row);assert.throws(()=>verifyOracleOriginalCampaignPrefix(f.captured,f.history,f.freezeSha256));
});

test('prefix rejects raw/request/manifest and case substitutions despite retained stage labels',()=>{
 const mutations=[
  x=>x.history.serviceRows[0].specSha256='0'.repeat(64),
  x=>x.history.serviceRows[0].request.specSha256='0'.repeat(64),
  x=>x.history.serviceRows[0].request.attemptId=pid(999),
  x=>x.history.serviceRows[0].request.parameters={...x.history.serviceRows[0].request.parameters,extra:'unexecuted'},
  x=>x.history.serviceRows[0].request.inputs=[],
  x=>x.history.serviceRows[0].request.resources={...x.history.serviceRows[0].request.resources,threads:2},
  x=>x.history.serviceRows[0].request.analyzer={...x.history.serviceRows[0].request.analyzer,environmentSha256:'0'.repeat(64)},
  x=>x.history.serviceRows[0].manifest.attemptId=pid(999),
  x=>x.history.serviceRows[0].manifest.specSha256='0'.repeat(64),
  x=>x.history.serviceRows[0].manifest.inputs=[],
  x=>x.history.serviceRows[0].manifest.analyzer={...x.history.serviceRows[0].manifest.analyzer,implementationSha256:'0'.repeat(64)},
  x=>x.captured.attempts[0].caseId=pid(999),
  x=>x.history.serviceRows[0].launchedAt=0,
 ];
 for(const mutate of mutations){const f=capturedPrefix();mutate(f);assert.throws(()=>verifyOracleOriginalCampaignPrefix(f.captured,f.history,f.freezeSha256));}
});
