import test from 'node:test';
import assert from 'node:assert/strict';
import { LAB_PRISM_GATES } from '../lib/comfy/ltx25-lab-prism-packages.ts';
import { parseExactPrismConfiguration, validateExactPrismVerdict, parseExactPrismCandidate, projectExactPrismCandidates as projectAdopted, exactPrismScopeSummary } from '../lib/lab/prism-exact-configuration.ts';
import { verdicts } from './fixtures/prism-exact-verdicts.mjs';
const orders = new WeakMap();
const fresh = (lane = 't2v-adapter') => {const v=structuredClone(verdicts[lane]);orders.set(v,10);return v;};
const projectExactPrismCandidates = (i, vs) => projectAdopted(i,vs.map(value=>({value,sequence:orders.get(value)??10}))); // Explicit stub of server ledger metadata.
const gate = (lane = 't2v-adapter') => LAB_PRISM_GATES.find(g => g.lane === lane);
const input = (v) => ({gate:gate(v.request.lane), configuration:v.runs.observe.configuration, revisionId:v.runs.observe.expectedRevision, tapsPackSha256:v.gated.cockpitTaps.expected, memoryPolicy:v.runs.observe.memoryPolicy});
const later = (v, minutes = 20) => { v.finishedAt=`2026-09-30T00:${minutes}:00Z`; orders.set(v,minutes); return v; };
for (const lane of ['t2v','t2v-adapter']) test(`${lane}: actual-shaped five-take candidate matches without claiming receipt authority`, () => {
  const v=fresh(lane), c=parseExactPrismCandidate(v,gate(lane));
  assert.equal(c.state,'pass'); assert.deepEqual(c.problems,[]);
  assert.equal(validateExactPrismVerdict(v,gate(lane)).sha256,c.configuration.sha256);
  const p=projectExactPrismCandidates(input(v),[v]);
  assert.equal(p.state,'matching-pass-candidate'); assert.equal(p.certifies,false); assert.equal(p.authority,'unverified-candidate');
});
for (const [name,change] of [
  ['manifest',c=>c.manifestSha256='a'.repeat(64)],
  ['adapter',c=>c.slots.adapter=`cockpit/${'b'.repeat(64)}.safetensors`],
  ['strength',c=>c.slots.adapterStrength=0.8],
  ['seed',c=>c.slots.seed=77], ['stage2 seed',c=>c.slots.stage2Seed=43],
  ['prompt byte',c=>c.slots.prompt=c.slots.prompt.trimEnd()],
  ['negative text',c=>c.slots.negativePrompt='changed'],
  ['width',c=>c.slots.width=1280], ['height',c=>c.slots.height=720],
  ['duration',c=>c.slots.durationSeconds=3], ['fps',c=>c.slots.fps=25],
  ['encode',c=>c.slots.saveCrf=12], ['sampler',c=>c.slots.stage2Sampler='other'],
  ['ladder',c=>c.slots.stage2Ladder='0.9,0'],
]) test(`another ${name} cannot inherit the candidate`,()=>{
  const v=fresh(),target=input(v); change(target.configuration);
  // Separate original to ensure the target change is not also applied to the verdict.
  const p=projectExactPrismCandidates(target,[fresh()]); assert.equal(p.state,'unresolved');
  assert.match(p.reason,/No candidate/);
  const corrupt=fresh(); change(corrupt.runs.arm.configuration);
  assert.equal(parseExactPrismCandidate(corrupt,gate()).state,'invalid');
});
for (const [name,mutate] of [
  ['missing take',v=>delete v.runs.repeat], ['duplicate Run',v=>v.runs.repeat.runId=v.runs.twin.runId],
  ['wrong gate',v=>v.gated.prism=v.gated.twin], ['wrong package',v=>v.runs.arm.packageId=v.gated.twin],
  ['wrong revision',v=>v.runs.arm.expectedRevision=v.runs.arm.expectedRevision.replace(/[a-f0-9]{64}$/,'a'.repeat(64))],
  ['wrong Reproduce',v=>v.runs.repeat.lineage.parentRunId=v.runs.arm.runId],
  ['executed seed',v=>v.runs.arm.seeds[0]=77], ['policy',v=>v.runs.arm.memoryPolicy='other'],
  ['decoder',v=>v.runs.arm.decoder='other'], ['observe pixels',v=>v.runs.observe.video='a'.repeat(64)],
  ['repeat pixels',v=>v.runs.repeat.video='a'.repeat(64)], ['blind break',v=>v.runs.breaktest.video=v.runs.twin.video],
  ['unverified tensors',v=>v.runs.observe.taps.verified=false], ['unverified pack',v=>v.runs.arm.taps.packVerified=false],
  ['different pack',v=>v.runs.breaktest.taps.pack='a'.repeat(64)], ['different source',v=>v.runs.observe.taps.comfyuiSourcesMatch=false],
  ['missing stage',v=>v.runs.arm.taps.stages=['stage1']], ['observe arm',v=>v.runs.observe.taps.arms=['deaf']],
  ['hidden bound arm',v=>v.runs.observe.arms.prismArmDeaf=1], ['missing exercised arm',v=>v.runs.arm.taps.arms=[]],
  ['break not batched',v=>v.runs.breaktest.taps.breakTestBatches=[[[1]]]],
  ['audio leak',v=>v.runs.arm.audio='a'.repeat(64)], ['audio blind',v=>v.runs.breaktest.audio=v.runs.twin.audio],
  ['missing certifies',v=>v.certifies=[]], ['forged checks',v=>{v.checks.videoObserveIsTwin=true;v.runs.observe.video='a'.repeat(64);}],
]) test(`five-take guard rejects ${name}`,()=>{
  const v=fresh();mutate(v);const c=parseExactPrismCandidate(v,gate());assert.equal(c.state,'invalid',c.problems.join(';'));
});
test('video-only scope remains possible when audio does not reproduce, but never masks reproducible audio leakage',()=>{
 const v=fresh();v.scope='video';v.runs.repeat.audio='a'.repeat(64);assert.equal(parseExactPrismCandidate(v,gate()).state,'pass');
 v.runs.repeat.audio=v.runs.twin.audio;v.runs.arm.audio='b'.repeat(64);assert.equal(parseExactPrismCandidate(v,gate()).state,'invalid');
});
test('newer other configuration does not hide this configuration; failed matching latest does',()=>{
 const original=fresh(), other=later(fresh());for(const r of Object.values(other.runs)){r.configuration.slots.seed=77;r.seeds[0]=77;}other.request.seed=77;
 assert.equal(projectExactPrismCandidates(input(original),[other,original]).state,'matching-pass-candidate');
 assert.equal(projectExactPrismCandidates(input(other),[original,other]).state,'matching-pass-candidate');
 const failed=later(fresh(),30);failed.verdict='FAIL';failed.certifies=[];failed.runs.arm.video='a'.repeat(64);
 const p=projectExactPrismCandidates(input(original),[failed,other,original]);assert.equal(p.state,'unresolved');assert.match(p.reason,/not-pass: FAIL/);
});
test('invalid matching latest is retained; stale template revision cannot fall back to an older pass',()=>{
 const original=fresh(), invalid=later(fresh());invalid.runs.arm.configuration.slots.adapterStrength=0.8;
 assert.equal(projectExactPrismCandidates(input(original),[original,invalid]).state,'unresolved');
 const stale=later(fresh());for(const role of ['observe','arm']){stale.runs[role].expectedRevision=gate().prism+'@sha256:'+'a'.repeat(64);stale.gated.expectedRevisions[role]=stale.runs[role].expectedRevision;}
 const p=projectExactPrismCandidates(input(original),[original,stale]);assert.equal(p.state,'unresolved');assert.match(p.reason,/template revision/);
});
test('conflicting ties or unknown ordering cannot cherry-pick a pass',()=>{
 const original=fresh(), failed=fresh();failed.verdict='FAIL';failed.certifies=[];
 assert.match(projectExactPrismCandidates(input(original),[original,failed]).reason,/Conflicting latest/);
 orders.set(failed,NaN);assert.match(projectExactPrismCandidates(input(original),[original,failed]).reason,/server receipt sequence/);
 assert.equal(projectExactPrismCandidates(input(original),[original,structuredClone(original)]).state,'matching-pass-candidate');
});
test('exact template, pack and policy remain independent conditions',()=>{
 for(const key of ['revisionId','tapsPackSha256','memoryPolicy']){const v=fresh(),target=input(v);target[key]='different';assert.equal(projectExactPrismCandidates(target,[v]).state,'unresolved');target[key]=null;assert.equal(projectExactPrismCandidates(target,[v]).state,'unresolved');}
});
test('claimed hashes are ignored and public projection never contains private slot text',()=>{
 const v=fresh(),target=input(v),original=parseExactPrismConfiguration(target.configuration,gate().lane);target.configuration.slots.prompt='PRIVATE_TEXT_SENTINEL';target.configuration.sha256=original.sha256;
 const p=projectExactPrismCandidates(target,[fresh()]);assert.equal(p.state,'unresolved');assert.notEqual(p.scope.sha256,original.sha256);
 assert.equal(JSON.stringify(p).includes('PRIVATE_TEXT_SENTINEL'),false);assert.equal(JSON.stringify(exactPrismScopeSummary(original)).includes('kettle'),false);
});
test('unknown values and observer bindings cannot masquerade as an exact configuration',()=>{
 for(const change of [c=>c.slots.extra={},c=>c.slots.outputPrefix='x',c=>c.slots.prismArmDeaf=0,c=>c.slots.seed=NaN,c=>delete c.slots.stage2Seed]){const c=fresh().runs.observe.configuration;change(c);assert.throws(()=>parseExactPrismConfiguration(c,gate().lane));}
});

test('zero-strength exact control is valid but never a proof of nonzero adapter execution',()=>{
 const v=fresh();for(const r of Object.values(v.runs))r.configuration.slots.adapterStrength=0;v.request.adapterStrength=0;
 assert.equal(parseExactPrismCandidate(v,gate()).state,'pass');
 assert.equal(projectExactPrismCandidates(input(fresh()),[v]).state,'unresolved');
});
for(const change of [v=>v.runs.arm.arms.prismArmProbe=0.5,v=>v.runs.arm.arms.unknown=0,v=>v.runs.breaktest.arms.prismArmNegative=0,v=>v.runs.breaktest.taps.arms=['deaf'],v=>v.runs.observe.audio='bad',v=>v.runs.observe.frames=24,v=>v.runs.observe.pixelFormat='yuv444p'])test('strict receipt-shaped arm/audio/decoded-scope guard',()=>{const v=fresh();change(v);assert.equal(parseExactPrismCandidate(v,gate()).state,'invalid');});
test('non-JSON candidates are clean invalid values',()=>{for(const value of [undefined,NaN,1n,()=>{}, {broken:undefined}]){const c=parseExactPrismCandidate(value,gate());assert.equal(c.state,'invalid');assert.equal(c.candidateSha256,null);}});
test('caller finishedAt cannot reorder server-adopted evidence',()=>{
 const older=fresh(),newer=later(fresh());older.finishedAt='2099-01-01T00:00:00Z';newer.verdict='FAIL';newer.certifies=[];
 assert.match(projectExactPrismCandidates(input(older),[newer,older]).reason,/not-pass: FAIL/);
});
