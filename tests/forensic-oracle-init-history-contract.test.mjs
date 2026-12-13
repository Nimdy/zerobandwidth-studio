import test from 'node:test';
import assert from 'node:assert/strict';
import { createOracleInitFixture, modeledTraining } from './fixtures/oracle-init.mjs';
import { parseOracleInitHistory, validateOracleInitOutputs } from '@/lib/forensics/oracle-init-results';
import { parseSpatialHistory } from '@/lib/forensics/spatial-types';

test('oracle history preserves its explicit initializer and diagnostic authority through complete output validation', async () => {
  const f=createOracleInitFixture('oracle'),t=await modeledTraining(f);
  const before=structuredClone(t.history);
  const parsed=parseOracleInitHistory(t.history,f.authority,t.s.parameters.oracleInit);
  assert.deepEqual(parsed,before);
  assert.notEqual(parsed,t.history);
  assert.equal(parsed.initialization.method,'oracle-train-ray-first-hit-centers-only/v1');
  assert.equal(parsed.initialization.baselineMethod,'train-camera-frustum-v1');
  assert.equal(parsed.initialization.privilegedGeometryUsed,true);
  assert.equal(parsed.initialization.productionInitializationEligible,false);
  await validateOracleInitOutputs(t.s,t.s.attemptId,f.outputs(t.s),f.context,f.deps);
  assert.deepEqual(t.history,before);
});

test('baseline history keeps the unchanged legacy contract while oracle and legacy types cannot be interchanged', async () => {
  const f=createOracleInitFixture('baseline'),t=await modeledTraining(f);
  assert.deepEqual(parseOracleInitHistory(t.history,f.authority,t.s.parameters.oracleInit),t.history);
  const {cameraAuthority,oracleInit,oracleAuthority,diagnosticLabel,privilegedGeometryUsed,productionInitializationEligible,scientificQualification,geometryReadThisStage,...body}=t.history;
  const legacy={...body,schema:'forensic-spatial-history/v1'};
  assert.deepEqual(parseSpatialHistory(legacy),legacy);
  assert.throws(()=>parseOracleInitHistory(legacy,f.authority,t.s.parameters.oracleInit));
  const foreign=structuredClone(t.history);foreign.initialization.baselineMethod='train-camera-frustum-v1';
  assert.throws(()=>parseOracleInitHistory(foreign,f.authority,t.s.parameters.oracleInit));
  const oracle=createOracleInitFixture('oracle'),o=await modeledTraining(oracle);
  assert.throws(()=>parseSpatialHistory(o.history));
  assert.throws(()=>parseSpatialHistory({...legacy,initialization:o.history.initialization}));
  assert.throws(()=>parseOracleInitHistory({...o.history,initialization:t.history.initialization},oracle.authority,o.s.parameters.oracleInit));
});

test('oracle history rejects missing, unknown, wrongly typed and mixed initializer metadata without coercion', async () => {
  const f=createOracleInitFixture('oracle'),t=await modeledTraining(f);
  for(const key of Object.keys(t.history.initialization)){
    const bad=structuredClone(t.history);delete bad.initialization[key];
    assert.throws(()=>parseOracleInitHistory(bad,f.authority,t.s.parameters.oracleInit),key);
  }
  for(const [key,value] of [
    ['method','train-camera-frustum-v1'],['method','oracle-train-ray-first-hit-centers-only/v2'],
    ['baselineMethod','other'],['oracleAuthority','GENERATOR_GROUND_TRUTH'],['diagnosticLabel','ordinary'],
    ['privilegedGeometryUsed',false],['privilegedGeometryUsed','true'],
    ['productionInitializationEligible',true],['productionInitializationEligible',0],
    ['seed','7'],['seed',NaN],['initialStateSha256','bad'],['frameOrder',[1]],['extra',true],
  ]){
    const bad=structuredClone(t.history);bad.initialization[key]=value;
    assert.throws(()=>parseOracleInitHistory(bad,f.authority,t.s.parameters.oracleInit),`${key}:${value}`);
  }
  for(const mutate of [v=>v.schema='forensic-spatial-oracle-init-history/v2',v=>v.oracleInit.stage='preflight',v=>v.oracleInit.arm='baseline',v=>v.cameraAuthority.datasetSha256='a'.repeat(64),v=>v.extra=true]){
    const bad=structuredClone(t.history);mutate(bad);
    assert.throws(()=>parseOracleInitHistory(bad,f.authority,t.s.parameters.oracleInit));
  }
});

test('oracle history still joins its initial artifact to the complete witnessed initializer', async () => {
  const f=createOracleInitFixture('oracle'),t=await modeledTraining(f);
  const changed=structuredClone(t.history);changed.initialization.initialStateSha256='a'.repeat(64);
  const h=f.replace(t.s,'training-history.json',changed),report=structuredClone(t.report);
  report.originalHistory=f.blob(h,'training-history.json');f.replace(t.s,'oracle-init-training.json',report);
  await assert.rejects(()=>validateOracleInitOutputs(t.s,t.s.attemptId,f.outputs(t.s),f.context,f.deps),/initialization artifact differs/);
});

test('oracle initializer requires typed per-frame depth and exclusion metadata instead of generic finite JSON', async () => {
  const f=createOracleInitFixture('oracle'),t=await modeledTraining(f);
  for(const [key,value] of [['depthPolicy',123],['depthBoundsByFrame',0],['maskedPixelsExcluded',false]]){
    const bad=structuredClone(t.history);bad.initialization[key]=value;
    assert.throws(()=>parseOracleInitHistory(bad,f.authority,t.s.parameters.oracleInit),key);
  }
});

test('removing the new oracle initializer guard admits a false production-eligible declaration', async () => {
  const {readFile}=await import('node:fs/promises'),{default:ts}=await import('typescript');
  const source=await readFile(new URL('../lib/forensics/oracle-init-results.ts',import.meta.url),'utf8');
  const guard=source.split('\n').find(line=>line.includes('if (i.method !==')&&line.includes('explicit initializer contract'));
  assert.ok(guard);
  const dependencies={'server-only':{}};
  for(const match of source.matchAll(/from "([^"]+)";/g)){
    const n=match[1];dependencies[n]=await import(n.startsWith('./')?'@/lib/forensics/'+n.slice(2):n);
  }
  const exports={};
  new Function('require','exports',ts.transpileModule(source.replace(guard,''),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(n=>dependencies[n],exports);
  const f=createOracleInitFixture('oracle'),t=await modeledTraining(f),bad=structuredClone(t.history);
  bad.initialization.productionInitializationEligible=true;
  assert.throws(()=>parseOracleInitHistory(bad,f.authority,t.s.parameters.oracleInit),/initializer contract/);
  assert.equal(exports.parseOracleInitHistory(bad,f.authority,t.s.parameters.oracleInit).initialization.productionInitializationEligible,true);
});
