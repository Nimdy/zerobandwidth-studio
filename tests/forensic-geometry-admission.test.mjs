import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as store from '@/lib/forensics/store';
import { createAttemptScratch } from '@/lib/forensics/storage';
import { forensicHash } from '@/lib/forensics/canonical';
import { resolveGeometryInputs } from '@/lib/forensics/geometry-inputs';
import { parseGeometryParameters } from '@/lib/forensics/geometry-parameters';
import { admitForensicExperiment } from '@/lib/forensics/execution-server';
import { forensicAnalyzerResources, FORENSIC_ANALYZER_CAPABILITIES } from '@/lib/forensics/analyzer-registry';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const application = { buildSha: forensicHash({ fixture: true }), buildIdentity: { fixture: true }, hostQualification: { fixture: true } };
const revision = id => ({ id, version: '1', implementationSha256: 'b'.repeat(64), environmentSha256: 'c'.repeat(64) });
async function nativeReceipt(caseId, { malformed = false, analyzerId = 'image-measurements', completion = 'complete' } = {}) {
  const evidence = await store.acquireEvidence({ caseId, originalFilename: 'unparsed-source.fixture', declaredMime: null, sourceMethod: 'upload', ...application }, (async function* () { yield Buffer.from(randomUUID()); })());
  const now = new Date().toISOString(), analyzer = revision(analyzerId);
  const base = { schema: 'forensic-experiment/v1', id: randomUUID(), caseId, inputs: [{ evidenceId: evidence.id, artifact: evidence.original, role: 'source', ordinal: 0 }], analyzer, parameters: { streamIndex: 0, frameOrdinals: [0] }, parametersSha256: forensicHash({ streamIndex: 0, frameOrdinals: [0] }), resources: forensicAnalyzerResources('image-measurements'), createdAt: now };
  const spec = store.createExperimentSpec({ ...base, specSha256: forensicHash(base) });
  const attempt = store.createExperimentAttempt({ schema: 'forensic-attempt/v1', id: randomUUID(), experimentId: spec.id, caseId, jobId: randomUUID(), status: 'queued', createdAt: now, updatedAt: now, details: {} });
  store.transitionAttempt(attempt.id, 'queued', 'running');
  const scratch = await createAttemptScratch(attempt.id), outputs = [];
  const add = async (name, bytes, role) => {
    await writeFile(path.join(scratch.outputs, name), bytes);
    const artifact = await store.adoptDerivedArtifact({ caseId, evidenceId: evidence.id, experimentId: spec.id, attemptId: attempt.id, analyzer, parametersSha256: spec.parametersSha256, parents: [evidence.original], role, expected: { sha256: hash(bytes), byteLength: bytes.length } }, name);
    outputs.push(artifact); return artifact;
  };
  const native = await add('frame-000.raw', Buffer.alloc(32 * 32, 75), 'native-decoded');
  const proxy = await add('frame-000.png', Buffer.from('sealed display test bytes; no decode claimed'), 'display-proxy');
  await add('report.json', Buffer.from(JSON.stringify({ frames: [{ sourceEvidenceId: evidence.id, basename: 'frame-000.raw', outputSha256: malformed ? 'f'.repeat(64) : native.sha256,
    displayProxy: { basename: 'frame-000.png', conversion: ['display fixture'] }, width: 32, height: 32, bitDepth: 8, streamIndex: 0, decodedOrdinal: 0,
    pts: '9007199254740993', timeBaseNumerator: '1', timeBaseDenominator: '90000', nativePixelFormat: 'gray', decoderBuild: 'd'.repeat(64), conversionPath: [], statistics: { laplacianVariance: 20 } }] })), 'analysis-report');
  const receipt = await store.sealForensicReceipt({ schema: 'forensic-receipt/v1', id: attempt.id, caseId, experimentId: spec.id, attemptId: attempt.id, specSha256: spec.specSha256, inputs: [evidence.original], analyzer, environmentSha256: analyzer.environmentSha256, execution: { fixture: true }, outputs, findings: [], limitations: ['Synthetic sealed contract fixture; no image reconstruction claimed.'], completion, sealedAt: now }, undefined, { status: 'succeeded', details: {} });
  return { receipt, native, proxy, evidence };
}
const policy = mode => ({ ...parseGeometryParameters('frame-selection', undefined), sourceMode: mode });

test('sealed F3 sources bind exact bytes, rational timestamps and declared photo order through the Python request boundary', async () => {
  const c = store.createForensicCase({ title: 'F4 isolated lineage integration' });
  const a = await nativeReceipt(c.id), b = await nativeReceipt(c.id);
  const p = policy('ordered-images');
  const resolved = await resolveGeometryInputs(c.id, 'frame-selection', [b.receipt.id, a.receipt.id], p);
  assert.deepEqual(resolved.parameters.frames.map(f => f.receiptId), [b.receipt.id, a.receipt.id]);
  assert.ok(resolved.parameters.frames.every(f => f.pts === '9007199254740993'));
  assert.equal(resolved.inputs.length, 6); assert.ok(resolved.inputs.every(i => i.artifact.storage === 'derived'));
  assert.equal(resolved.parameters.frames[0].nativeArtifactId, b.native.id);
  const req = { version: 1, action: 'execute', attemptId: randomUUID(), leaseToken: randomUUID(), specSha256: 'e'.repeat(64), analyzer: revision('frame-selection'), resources: forensicAnalyzerResources('frame-selection'), parameters: resolved.parameters,
    inputs: resolved.inputs.map(({ evidenceId, artifact, role, ordinal }) => ({ evidenceId, sha256: artifact.sha256, byteLength: artifact.byteLength, role, ordinal, artifactId: artifact.id, storage: artifact.storage })) };
  const py = spawnSync('python3', ['-I', '-B', '-c', 'import sys,json;sys.path.insert(0,sys.argv[1]);from protocol import request;print(json.dumps(request(json.load(sys.stdin))))', path.resolve('forensics-server')], { input: JSON.stringify(req), encoding: 'utf8', timeout: 5000 });
  assert.equal(py.status, 0, py.stderr); assert.deepEqual(JSON.parse(py.stdout), req);
  const key = randomUUID(); let wakes = 0;
  const registry = async () => ({ service: { available: true }, analyzers: [{ id: 'frame-selection', available: true, revision: revision('frame-selection'), resources: forensicAnalyzerResources('frame-selection'), capabilities: FORENSIC_ANALYZER_CAPABILITIES }] });
  const input = { caseId: c.id, analyzerId: 'frame-selection', sourceReceiptIds: [b.receipt.id, a.receipt.id], parameters: p, idempotencyKey: key };
  const first = await admitForensicExperiment(input, { registry, identity: async () => application, wake: () => { wakes++; } });
  const repeat = await admitForensicExperiment(input, { registry: async () => { throw Error('replay must retain original pins'); } });
  assert.equal(first.attempt.id, repeat.attempt.id); assert.equal(wakes, 1);
  await assert.rejects(admitForensicExperiment({ ...input, sourceReceiptIds: [...input.sourceReceiptIds].reverse() }), /different forensic request/);
});

test('source admission refuses foreign/incorrect/incomplete receipts, rewritten frame hashes, unknown masks and mixed video streams', async () => {
  const c = store.createForensicCase({ title: 'F4 refusal integration' });
  const other = store.createForensicCase({ title: 'Foreign F4 evidence' });
  const a = await nativeReceipt(c.id), b = await nativeReceipt(c.id), foreign = await nativeReceipt(other.id);
  const wrong = await nativeReceipt(c.id, { analyzerId: 'native-frames' }), bad = await nativeReceipt(c.id, { malformed: true }), incomplete = await nativeReceipt(c.id, { completion: 'partial' });
  for (const source of [foreign, wrong, bad, incomplete]) await assert.rejects(resolveGeometryInputs(c.id, 'frame-selection', [source.receipt.id], policy('video')));
  await assert.rejects(resolveGeometryInputs(c.id, 'frame-selection', [a.receipt.id, b.receipt.id], policy('video')), /one acquired video stream/);
  await assert.rejects(resolveGeometryInputs(c.id, 'frame-selection', [a.receipt.id], { ...policy('video'), excludedFrames: [`${b.receipt.id}:0`] }), /outside the selected receipts/);
  await assert.rejects(resolveGeometryInputs(c.id, 'frame-selection', [a.receipt.id, a.receipt.id], policy('video')), /distinct source receipts/);
  await assert.rejects(admitForensicExperiment({ caseId: c.id, evidenceId: a.evidence.id, analyzerId: 'scene-geometry', parameters: undefined, idempotencyKey: randomUUID() }), /sealed source receipts/);
});
