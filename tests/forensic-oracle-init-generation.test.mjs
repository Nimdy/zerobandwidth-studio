import test from 'node:test';
import assert from 'node:assert/strict';
import { forensicHash } from '@/lib/forensics/canonical';
import { parseOracleInitRegistry } from '@/lib/forensics/oracle-init-admission-server';
import { oracleInitAuthorityFixture, sha } from './fixtures/oracle-init-authority.mjs';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const OLD = 'bb27e33b-b727-4397-8bc6-a09b068bf8f9';
const FRESH = '2ce86922-8fbf-431d-83ef-14138d9b08da';
function reseal(registry) {
  const digest = forensicHash(registry.freeze);
  registry.descriptor.freeze.sha256 = digest;
  registry.admission.freezeSha256 = digest;
  return registry;
}
function generation(registry, id, implementation = sha('corrected-generation-implementation')) {
  registry.freeze.executionGenerationId = id;
  registry.admission.executionGenerationId = id;
  registry.admission.implementationSha256 = implementation;
  Object.assign(registry.freeze.buildManifest.executionBinding, { executionGenerationId: id, implementationSha256: implementation });
  return reseal(registry);
}

test('B: a closed fresh generation parses without replacing its historical sibling or science', () => {
  const old = oracleInitAuthorityFixture('preflight', 'oracle').registry;
  const before = JSON.stringify(old);
  const fresh = generation(structuredClone(old), FRESH);
  assert.equal(parseOracleInitRegistry(fresh).admission.executionGenerationId, FRESH);
  assert.equal(parseOracleInitRegistry(old).admission.executionGenerationId, OLD);
  for (const key of Object.keys(old.freeze).filter(k => !['executionGenerationId', 'buildManifest'].includes(k))) assert.deepEqual(fresh.freeze[key], old.freeze[key]);
  assert.equal(JSON.stringify(old), before);
});

test('J: hash-consistent mixed generation and implementation authority is refused', () => {
  const fresh = generation(oracleInitAuthorityFixture('preflight', 'oracle').registry, FRESH);
  for (const mutate of [
    r => { r.admission.executionGenerationId = OLD; },
    r => { r.freeze.buildManifest.executionBinding.executionGenerationId = OLD; },
    r => { r.freeze.buildManifest.executionBinding.scientificExperimentId = '00000000-0000-4000-8000-000000000001'; },
    r => { r.freeze.buildManifest.executionBinding.implementationSha256 = sha('other implementation'); },
    r => { r.freeze.buildManifest.executionBinding.schema = 'unknown/v1'; },
    r => { delete r.freeze.buildManifest.executionBinding; },
  ]) {
    const mixed = structuredClone(fresh); mutate(mixed); reseal(mixed);
    assert.throws(() => parseOracleInitRegistry(mixed));
  }
});

test('actual preflight writer → Service manifest → unchanged parser accepts each generation and rejects mixed receipts', async () => {
  const { parseForensicResultManifest } = await import('@/lib/forensics/execution-server');
  const directory = mkdtempSync(path.join(tmpdir(), 'oracle-generation-writer-'));
  try {
    const assembly = spawnSync('python3', ['-B', 'forensics-server/oracle_init/service/tests/assemble_fixture.py', directory], { encoding: 'utf8', timeout: 20000 });
    assert.equal(assembly.status, 0, assembly.stderr); const tree = JSON.parse(assembly.stdout).output;
    for (const id of [OLD, FRESH]) {
      const fixture = oracleInitAuthorityFixture('preflight', 'oracle');
      generation(fixture.registry, id);
      fixture.request.parameters.oracleInit.freezeSha256 = fixture.registry.admission.freezeSha256;
      fixture.request.analyzer.implementationSha256 = fixture.registry.admission.implementationSha256;
      fixture.spec.parametersSha256 = forensicHash(fixture.spec.parameters);
      fixture.realPreflight = true;
      const run = spawnSync('python3', ['-B', 'forensics-server/oracle_init/service/tests/service_fixture.py', tree], { input: JSON.stringify(fixture), encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 ** 2 });
      assert.equal(run.status, 0, run.stderr);
      const produced = JSON.parse(run.stdout), { manifest, spec, request } = produced;
      assert.equal(produced.durablyRetained, true); assert.equal(produced.historicalAuthorityUnchanged, true);
      assert.deepEqual(produced.calls.filter(c => c.includes('modeled')), ['preflight-child-modeled']);
      assert.equal(manifest.findings[0].kind, 'observation'); assert.equal(manifest.findings[0].value, 'complete');
      const accepted = parseForensicResultManifest(manifest, spec, request.attemptId);
      assert.equal(accepted.execution.oracleInitAdmission.executionGenerationId, id);
      const retained = JSON.stringify(manifest);
      for (const mutate of [
        m => { m.execution.oracleInitAdmission.executionGenerationId = id === OLD ? FRESH : OLD; },
        m => { m.execution.oracleInitAdmission.implementationSha256 = sha('other implementation'); },
        m => { delete m.execution.oracleInitAdmission.executionGenerationId; },
        m => { m.execution.oracleInitAdmission.executionGenerationId = '00000000-0000-4000-8000-000000000001'; },
        m => { m.execution.oracleInitFreeze.buildManifest.executionBinding.executionGenerationId = id === OLD ? FRESH : OLD; },
        m => { m.execution.sceneExecutionAdmission = fixture.historicalAdmission; },
      ]) { const bad = structuredClone(manifest); mutate(bad); assert.throws(() => parseForensicResultManifest(bad, spec, request.attemptId)); }
      assert.equal(JSON.stringify(manifest), retained);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('removing only the explicit generation join admits a mixed sibling with otherwise exact hashes', async () => {
  const { default: ts } = await import('typescript');
  const source = readFileSync(new URL('../lib/forensics/oracle-init-admission-server.ts', import.meta.url), 'utf8');
  const guard = 'admission.executionGenerationId !== freeze.executionGenerationId';
  assert.equal(source.split(guard).length, 2);
  const dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  const mutant = {};
  new Function('require', 'exports', ts.transpileModule(source.replace(guard, 'false'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(name => dependencies[name], mutant);
  const mixed = generation(oracleInitAuthorityFixture('preflight', 'oracle').registry, FRESH);
  mixed.admission.executionGenerationId = OLD;
  assert.throws(() => parseOracleInitRegistry(mixed), /execution identities disagree/);
  assert.doesNotThrow(() => mutant.parseOracleInitRegistry(mixed));
});

test('G/H/I: actual prerequisite resolver counts only adopted CPU witnesses from its exact generation', async () => {
  const { createOracleInitFixture, modeledPreflight } = await import('./fixtures/oracle-init.mjs');
  const { oracleInitPreflightEvidence } = await import('@/lib/forensics/oracle-init-inputs');
  const f = createOracleInitFixture('oracle');
  const historical = [await modeledPreflight(f, 0), await modeledPreflight(f, 1)];
  // The fixture store normally shares its immutable context. Freeze its prior
  // receipt copies before installing the distinct current authority.
  historical.forEach(({ receipt }) => { receipt.execution = structuredClone(receipt.execution); });
  const history = JSON.stringify(historical);
  generation(f.context, FRESH);
  await assert.rejects(() => f.resolve('train'), /exactly two complete adopted CPU preflights/);
  const current0 = await modeledPreflight(f, 0);
  await assert.rejects(() => f.resolve('train'), /exactly two complete adopted CPU preflights/);
  const current1 = await modeledPreflight(f, 1);
  const dependency = await oracleInitPreflightEvidence(f.dataset.caseId, f.context, f.deps);
  assert.deepEqual(dependency.reports.map(r => r.attemptId), [current0.s.attemptId, current1.s.attemptId]);
  await assert.doesNotReject(() => f.resolve('train'));
  assert.equal(JSON.stringify(historical), history);
  assert.equal(f.receipts.length, 4);
  const proper = structuredClone(current1.receipt.execution);
  current1.receipt.execution.service.oracleInitAdmission = historical[1].receipt.execution.service.oracleInitAdmission;
  await assert.rejects(() => f.resolve('train'), /exact controller authority/);
  current1.receipt.execution = proper;
});
