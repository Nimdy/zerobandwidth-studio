import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { oracleInitAuthorityFixture } from './fixtures/oracle-init-authority.mjs';
import { parseForensicResultManifest } from '@/lib/forensics/execution-server';

function actualPreflightManifest({ restoreMalformedProducer = false } = {}) {
  const temp = mkdtempSync(path.join(tmpdir(), 'oracle-preflight-finding-'));
  try {
    const assembled = spawnSync('python3', ['-B', 'forensics-server/oracle_init/service/tests/assemble_fixture.py', temp], { encoding: 'utf8', timeout: 20000 });
    assert.equal(assembled.status, 0, assembled.stderr);
    const tree = JSON.parse(assembled.stdout).output;
    if (restoreMalformedProducer) {
      const writer = path.join(tree, 'spatial_oracle_init_scene.py');
      const source = readFileSync(writer, 'utf8');
      const status = "'kind':'observation','name':'Oracle initializer validation'";
      assert.equal(source.split(status).length, 2, 'Mutant must change exactly the status writer');
      writeFileSync(writer, source.replace(status, "'kind':'measurement','name':'Oracle initializer validation'"));
    }
    const fixture = { ...oracleInitAuthorityFixture('preflight', 'oracle', 0), realPreflight: true };
    const produced = spawnSync('python3', ['-B', 'forensics-server/oracle_init/service/tests/service_fixture.py', tree], { input: JSON.stringify(fixture), encoding: 'utf8', timeout: 20000, maxBuffer: 4 * 1024 ** 2 });
    assert.equal(produced.status, 0, produced.stderr);
    const result = JSON.parse(produced.stdout);
    assert.equal(result.durablyRetained, true);
    assert.equal(result.historicalAuthorityUnchanged, true);
    assert.deepEqual(result.calls.filter(call => call.includes('modeled')), ['preflight-child-modeled']);
    assert.equal(result.manifest.completion, 'complete');
    assert.equal(result.manifest.findings.length, 1);
    return result;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

test('A: actual preflight adapter and Service emit a status finding accepted by the unchanged Cockpit parser', () => {
  const produced = actualPreflightManifest();
  const parsed = parseForensicResultManifest(produced.manifest, produced.spec, produced.request.attemptId);
  assert.equal(parsed.findings[0].kind, 'observation');
  assert.equal(parsed.findings[0].value, 'complete');
  assert.equal(parsed.findings[0].unit, null);
});

test('B: restoring the actual producer defect makes the same consumer reject complete as a measurement', () => {
  const produced = actualPreflightManifest({ restoreMalformedProducer: true });
  assert.equal(produced.manifest.findings[0].kind, 'measurement');
  assert.equal(produced.manifest.findings[0].value, 'complete');
  assert.throws(() => parseForensicResultManifest(produced.manifest, produced.spec, produced.request.attemptId), /finite scalar and explicit units/);
});

test('C: the actual manifest consumer never coerces string or non-finite numerical measurements', () => {
  const produced = actualPreflightManifest();
  for (const value of ['complete', '4096', '1.25', '', 'NaN', 'Infinity', null, true, {}, [], NaN, Infinity, -Infinity]) {
    const manifest = structuredClone(produced.manifest);
    Object.assign(manifest.findings[0], { kind: 'measurement', value, unit: 'count' });
    assert.throws(() => parseForensicResultManifest(manifest, produced.spec, produced.request.attemptId), undefined, `Must reject ${String(value)}`);
  }
  const stringByteLength = structuredClone(produced.manifest);
  stringByteLength.outputs[0].byteLength = String(stringByteLength.outputs[0].byteLength);
  assert.throws(() => parseForensicResultManifest(stringByteLength, produced.spec, produced.request.attemptId), /byte count is invalid/);
});

test('D: finite numerical measurements with explicit units remain accepted unchanged', () => {
  const produced = actualPreflightManifest();
  for (const [value, unit] of [[4096, 'count'], [0, 'count'], [.25, 'ratio'], [-1.5, 'relative scene units']]) {
    const manifest = structuredClone(produced.manifest);
    Object.assign(manifest.findings[0], { kind: 'measurement', value, unit });
    const parsed = parseForensicResultManifest(manifest, produced.spec, produced.request.attemptId);
    assert.deepEqual(parsed.findings, manifest.findings);
  }
  for (const unit of [null, '', 1]) {
    const manifest = structuredClone(produced.manifest);
    Object.assign(manifest.findings[0], { kind: 'measurement', value: 4096, unit });
    assert.throws(() => parseForensicResultManifest(manifest, produced.spec, produced.request.attemptId));
  }
});

test('E: canonical completion and finding members are required; a status finding is optional', () => {
  const produced = actualPreflightManifest();
  for (const key of ['kind', 'value', 'unit']) {
    const manifest = structuredClone(produced.manifest);
    delete manifest.findings[0][key];
    assert.throws(() => parseForensicResultManifest(manifest, produced.spec, produced.request.attemptId));
  }
  // Empty findings are valid today. Do not invent a mandatory status field or
  // confuse manifest parsing with the separate scientific output validation.
  const noFindings = structuredClone(produced.manifest);
  noFindings.findings = [];
  assert.doesNotThrow(() => parseForensicResultManifest(noFindings, produced.spec, produced.request.attemptId));
  const noCompletion = structuredClone(produced.manifest);
  delete noCompletion.completion;
  assert.throws(() => parseForensicResultManifest(noCompletion, produced.spec, produced.request.attemptId), /Analyzer result has missing or unknown fields/);
});

test('F: unknown and malformed finding kinds remain rejected', () => {
  const produced = actualPreflightManifest();
  for (const kind of ['status', 'numeric', 'observation ', '', null, 1, {}, []]) {
    const manifest = structuredClone(produced.manifest);
    manifest.findings[0].kind = kind;
    assert.throws(() => parseForensicResultManifest(manifest, produced.spec, produced.request.attemptId));
  }
});
