import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLabPrismParityVerdict, labPrismCertification } from '../lib/lab/prism-parity-verdicts.ts';
import { parseExactPrismConfiguration } from '../lib/lab/prism-exact-configuration.ts';
import { verdicts } from './fixtures/prism-exact-verdicts.mjs';
const fresh=()=>structuredClone(verdicts['t2v-adapter']);
const source=(json,sequence=1,verified=true)=>({lane:json.request.lane,path:'receipt:fixture',sha256:'a'.repeat(64),bytes:1,sparkPath:'private receipt ledger',json,...(verified?{receiptEvidence:{eventId:'b'.repeat(64),sequence}}:{})});
const facts=v=>({exactDecodedScope:{decoder:v.runs.observe.decoder,frames:v.runs.observe.frames,pixelFormat:v.runs.observe.pixelFormat},packageId:v.gated.prism,revisionId:v.runs.observe.expectedRevision,tapsPackSha256:v.gated.cockpitTaps.expected,tapsVerified:true,arms:['deaf'],memoryPolicy:'studio',decodedPlanesSha256:v.runs.observe.video,exactConfiguration:parseExactPrismConfiguration(v.runs.observe.configuration,v.request.lane)});
test('static new-lane candidate stays blocked; exact receipt-owned candidate permits only its streams',()=>{
 const v=fresh(),f=facts(v);assert.equal(parseLabPrismParityVerdict(source(v,1,false)).state,'invalid');
 assert.equal(labPrismCertification(f,[parseLabPrismParityVerdict(source(v,1,false))]).video.standing,'unverified-observation');
 const record=parseLabPrismParityVerdict(source(v));assert.equal(record.state,'pass',record.problems.join(';'));
 const certified=labPrismCertification(f,[record]);assert.equal(certified.video.standing,'observational');assert.equal(certified.audio.standing,'observational');
 v.scope='video';v.runs.repeat.audio='c'.repeat(64);v.checks.audioReproducible=false;
 assert.equal(labPrismCertification(f,[parseLabPrismParityVerdict(source(v))]).audio.standing,'unverified-observation');
});
for(const [key,value]of [['adapterStrength',0.75],['seed',77],['stage2Seed',77],['prompt','different'],['width',1280]])test(`certification refuses a different ${key}`,()=>{
 const v=fresh(),f=facts(v),changed=structuredClone(v.runs.observe.configuration);changed.slots[key]=value;f.exactConfiguration=parseExactPrismConfiguration(changed,'t2v-adapter');
 assert.equal(labPrismCertification(f,[parseLabPrismParityVerdict(source(v))]).video.standing,'unverified-observation');
});
test('a forged scope hash cannot bypass actual values; missing target scope keeps the hard block',()=>{
 const v=fresh(),record=parseLabPrismParityVerdict(source(v)),f=facts(v);
 const forged={...record,exactConfiguration:{...record.exactConfiguration,slots:{...record.exactConfiguration.slots,adapterStrength:0.7}}};
 assert.equal(labPrismCertification(f,[forged]).video.standing,'unverified-observation');
 delete f.exactConfiguration;assert.equal(labPrismCertification(f,[record]).video.standing,'unverified-observation');
});
test('latest receipt sequence controls matching scope: failed/stale newer never falls back',()=>{
 const v=fresh(),f=facts(v),old=parseLabPrismParityVerdict(source(v,1));
 const other=fresh();for(const r of Object.values(other.runs)){r.configuration.slots.seed=77;r.seeds[0]=77;}other.request.seed=77;
 assert.equal(labPrismCertification(f,[old,parseLabPrismParityVerdict(source(other,3))]).video.standing,'observational');
 const failed=fresh();failed.verdict='FAIL';failed.certifies=[];failed.finishedAt='2001-01-01T00:00:00Z';
 assert.equal(labPrismCertification(f,[old,parseLabPrismParityVerdict(source(failed,2))]).video.standing,'unverified-observation');
 const stale=fresh();for(const role of ['observe','arm']){stale.runs[role].expectedRevision=stale.gated.prism+'@sha256:'+'d'.repeat(64);stale.gated.expectedRevisions[role]=stale.runs[role].expectedRevision;}
 assert.equal(labPrismCertification(f,[old,parseLabPrismParityVerdict(source(stale,2))]).video.standing,'unverified-observation');
});
test('all pre-existing pack, policy, arm and break-test limitations remain',()=>{
 const v=fresh(),r=parseLabPrismParityVerdict(source(v)),f=facts(v);
 for(const change of [{tapsVerified:false},{tapsPackSha256:'d'.repeat(64)},{memoryPolicy:'other'},{revisionId:'other'}])assert.equal(labPrismCertification({...f,...change},[r]).video.standing,'unverified-observation');
 assert.equal(labPrismCertification({...f,packageId:v.gated.breakTest},[r]).video.standing,'never-observational');
 const extra=labPrismCertification({...f,arms:['deaf','probe']},[r]);assert.equal(extra.arms.probe.standing,'unverified-observation');assert.equal(extra.audio.standing,'unverified-observation');
});

for(const [field,value]of [['decoder','another decoder'],['frames',122],['pixelFormat','yuv444p']])test(`exact certification refuses a different decoded ${field}`,()=>{
 const v=fresh(),f=facts(v);f.exactDecodedScope[field]=value;const record=parseLabPrismParityVerdict(source(v));assert.equal(labPrismCertification(f,[record]).video.standing,'unverified-observation');
});


test('an otherwise exact historical PASS cannot qualify the additional early-face workload',()=>{
 const v=fresh(),record=parseLabPrismParityVerdict(source(v)),f=facts(v);
 assert.equal(labPrismCertification(f,[record]).video.standing,'observational');
 const result=labPrismCertification({...f,earlyFaceObservationRequested:true},[record]);
 assert.equal(result.video.standing,'unverified-observation');assert.equal(result.audio.standing,'unverified-observation');assert.equal(result.arms.deaf.standing,'unverified-observation');assert.match(result.video.reason,/additional workload/);
 assert.throws(()=>parseExactPrismConfiguration({...v.runs.observe.configuration,earlyFaceObservation:{mode:'measure-only'}},'t2v-adapter'));
});
