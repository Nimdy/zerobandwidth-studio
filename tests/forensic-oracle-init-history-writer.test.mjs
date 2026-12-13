import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
// NumPy-dependent Python runs on the science interpreter (FORENSICS_TEST_PYTHON, #51); system python3 remains the default.
const python = process.env.FORENSICS_TEST_PYTHON || 'python3';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { oracleInitAuthorityFixture } from './fixtures/oracle-init-authority.mjs';
import { parseOracleInitHistory as currentReader } from '@/lib/forensics/oracle-init-results';
import { parseSpatialHistory } from '@/lib/forensics/spatial-types';

const f = oracleInitAuthorityFixture('train', 'oracle');
const authority = f.registry.freeze.cameraAuthority;
const binding = f.context.oracleInitBinding;
const fixture = fileURLToPath(new URL('./fixtures/oracle-history-writer.py', import.meta.url));
const processResult = spawnSync(python, ['-B', fixture], {
  input: JSON.stringify({ authority, binding }), encoding: 'utf8',
  env: { ...process.env, CUDA_VISIBLE_DEVICES: '', PYTHONDONTWRITEBYTECODE: '1' },
  timeout: 30000, maxBuffer: 4 * 1024 * 1024,
});
assert.equal(processResult.status, 0, processResult.stderr);
const produced = JSON.parse(processResult.stdout);
const histories = Object.fromEntries(['legacy', 'baseline', 'oracle'].map(k => [k, JSON.parse(produced[k].raw)]));

// A test-only entry for the retained original reader RED. The production reader
// has no override. This compiles the exact preserved source, not a reimplementation.
let parseOracleInitHistory = currentReader;
if (process.env.ORACLE_HISTORY_READER_SOURCE) {
  const { default: ts } = await import('typescript');
  const source = readFileSync(process.env.ORACLE_HISTORY_READER_SOURCE, 'utf8');
  const dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) {
    const n = match[1];
    dependencies[n] = await import(n.startsWith('./') ? '@/lib/forensics/' + n.slice(2) : n);
  }
  const exports = {};
  new Function('require', 'exports', ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(n => dependencies[n], exports);
  parseOracleInitHistory = exports.parseOracleInitHistory;
}

test('actual Observer initializer and complete frozen history writer serialize an accepted oracle history (A)', () => {
  const original = structuredClone(histories.oracle);
  const parsed = parseOracleInitHistory(histories.oracle, authority, binding);
  assert.deepEqual(parsed, original);
  assert.notEqual(parsed, histories.oracle);
  assert.deepEqual(histories.oracle, original);
  assert.equal(parsed.initialization.method, 'oracle-train-ray-first-hit-centers-only/v1');
  assert.equal(parsed.initialization.baselineMethod, 'train-camera-frustum-v1');
  assert.equal(parsed.initialization.productionInitializationEligible, false);
  assert.equal(parsed.iterations.length, 1000);
  assert.equal(Object.keys(parsed.initialization).length, 12);
});

test('actual writer traces establish source identity and real JSON serialization, without GPU execution', () => {
  assert.equal(produced.scope, 'MODELED_CPU_HISTORY_BOUNDARY_ONLY_NO_SCIENTIFIC_RESULT');
  for (const [name, sha] of Object.entries(produced.sourcePins)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL('../' + name, import.meta.url))).digest('hex'), sha);
  }
  for (const kind of ['legacy', 'baseline', 'oracle']) {
    const p = produced[kind];
    assert.equal(createHash('sha256').update(p.raw).digest('hex'), p.sha256);
    assert.equal(Buffer.byteLength(p.raw), p.byteLength);
    assert.equal(p.sourceFunctionsRestored, true);
    for (const [source, name] of [
      ['spatial_gpu_child.py', 'train'], ['spatial_gpu_child.py', 'initialization'],
      ['oracle_init.py', 'Observer.__enter__.<locals>.initialize'], ['spatial_io.py', 'write_json'],
      ...(kind === 'legacy' ? [] : [['oracle_init.py', 'Metadata.__enter__.<locals>.write']]),
    ]) assert.ok(p.calls.some(c => c.source === source && c.function === name), `${kind}: ${source}:${name}`);
  }
});

test('actual legacy writer remains accepted unchanged and cannot carry oracle metadata (B/C)', () => {
  assert.deepEqual(parseSpatialHistory(histories.legacy), histories.legacy);
  const baselineBinding = { ...binding, arm: 'baseline' };
  assert.deepEqual(parseOracleInitHistory(histories.baseline, authority, baselineBinding), histories.baseline);
  assert.throws(() => parseSpatialHistory(histories.oracle));
  assert.throws(() => parseSpatialHistory({ ...histories.legacy, initialization: histories.oracle.initialization }));
});

test('actual legacy initializer is refused by the oracle-only history contract (D)', () => {
  assert.throws(() => parseOracleInitHistory(histories.legacy, authority, binding));
  assert.throws(() => parseOracleInitHistory({ ...histories.oracle, initialization: histories.legacy.initialization }, authority, binding));
});

test('serialized actual oracle metadata rejects malformed, missing, unknown and mixed values (E/F/G/H)', () => {
  const refused = mutate => {
    const changed = structuredClone(histories.oracle);
    mutate(changed);
    assert.throws(() => parseOracleInitHistory(changed, authority, binding));
  };
  for (const key of Object.keys(histories.oracle.initialization)) refused(v => delete v.initialization[key]);
  for (const [key, value] of [
    ['method', 'oracle-train-ray-first-hit-centers-only/v2'], ['method', 'train-camera-frustum-v1'],
    ['oracleAuthority', 'GENERATOR_GROUND_TRUTH'], ['oracleAuthority', null],
    ['diagnosticLabel', 'ordinary training'], ['privilegedGeometryUsed', 'true'],
    ['productionInitializationEligible', true], ['productionInitializationEligible', 0],
    ['baselineMethod', 'unknown'], ['seed', '7'], ['frameOrder', [1]],
    ['initialStateSha256', 'unhashed'], ['unknown', true],
  ]) refused(v => { v.initialization[key] = value; });
  refused(v => { v.schema = 'forensic-spatial-oracle-init-history/v2'; });
  refused(v => { v.oracleInit.arm = 'unknown'; });
  refused(v => { v.oracleInit.arm = 'baseline'; });
  refused(v => { delete v.oracleInit.arm; });
  refused(v => { v.initialization = null; });
  refused(v => { v.initialization = []; });
  refused(v => { v.initialization.oracleInit = { arm: 'baseline' }; });
});

test('actual oracle initializer rejects wrongly typed or mismatched common per-view records without changing legacy parsing', () => {
  for (const mutate of [
    i => { i.depthPolicy = 123; },
    i => { i.depthBoundsByFrame = 0; },
    i => { i.maskedPixelsExcluded = false; },
    i => { i.depthBoundsByFrame[0].nearCameraZ = '6'; },
    i => { i.depthBoundsByFrame[0].farCameraZ = false; },
    i => { i.depthBoundsByFrame[0].unknown = true; },
    i => { delete i.depthBoundsByFrame[0].nearCameraZ; },
    i => { i.depthBoundsByFrame[0].frameId = i.frameOrder[1]; },
    i => { i.depthBoundsByFrame.reverse(); },
    i => { i.depthBoundsByFrame.pop(); },
    i => { i.maskedPixelsExcluded[0].excludedPixels = '0'; },
    i => { i.maskedPixelsExcluded[0].excludedPixels = .5; },
    i => { i.maskedPixelsExcluded[0].excludedPixels = -1; },
    i => { i.maskedPixelsExcluded[0].unknown = true; },
    i => { i.maskedPixelsExcluded[0].frameId = i.frameOrder[1]; },
    i => { i.maskedPixelsExcluded.pop(); },
  ]) {
    const bad = structuredClone(histories.oracle);
    mutate(bad.initialization);
    assert.throws(() => parseOracleInitHistory(bad, authority, binding), String(mutate));
  }
  // Preserve historical acceptance rather than silently tightening its reader.
  const legacy = structuredClone(histories.legacy);
  Object.assign(legacy.initialization, { depthPolicy: 123, depthBoundsByFrame: 0, maskedPixelsExcluded: false });
  assert.deepEqual(parseSpatialHistory(legacy), legacy);
});
