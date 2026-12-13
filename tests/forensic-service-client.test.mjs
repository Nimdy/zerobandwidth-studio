import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { oracleInitAuthorityFixture } from './fixtures/oracle-init-authority.mjs';
import { oracleScaleAuthorityFixture } from './fixtures/oracle-scale-authority.mjs';
import { oracleOrientAuthorityFixture } from './fixtures/oracle-orient-authority.mjs';
const { callForensicService, forensicSocketPath, FORENSIC_SERVICE_RESPONSE_BYTES } = await import('@/lib/forensics/service-client');
const { listForensicAnalyzers, FORENSIC_ANALYZER_IDS, forensicAnalyzerCapabilities, forensicAnalyzerResources, forensicAnalyzerVersion, parseForensicAnalyzerParameters } = await import('@/lib/forensics/analyzer-registry');
async function socketFixture(reply, run) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'forensic-uds-'));
  const socketPath = path.join(root, 'service.sock');
  const connections = new Set();
  const server = net.createServer({ allowHalfOpen: true }, socket => {
    connections.add(socket); socket.on('error', () => {}); socket.on('close', () => connections.delete(socket));
    let body = ''; socket.on('data', chunk => { body += chunk; });
    socket.on('end', () => reply(socket, body));
  });
  await new Promise(resolve => server.listen(socketPath, resolve));
  await chmod(socketPath, 0o600);
  try { await run(socketPath); }
  finally { for (const socket of connections) socket.destroy(); await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
}
test('socket defaults match service CLI state directory and explicit socket precedence', () => {
  const previous = { FORENSICS_SOCKET: process.env.FORENSICS_SOCKET, FORENSICS_STATE_DIR: process.env.FORENSICS_STATE_DIR };
  try {
    delete process.env.FORENSICS_SOCKET; delete process.env.FORENSICS_STATE_DIR;
    const defaultSocket = path.join(os.homedir(), '.local', 'state', 'zerobandwidth', 'forensics', 'service.sock');
    assert.equal(forensicSocketPath(), defaultSocket);
    process.env.FORENSICS_STATE_DIR = '/tmp/forensic-custom-state';
    assert.equal(forensicSocketPath(), '/tmp/forensic-custom-state/service.sock');
    process.env.FORENSICS_SOCKET = '/tmp/forensic-explicit.sock';
    assert.equal(forensicSocketPath(), '/tmp/forensic-explicit.sock');
    process.env.FORENSICS_SOCKET = '';
    assert.equal(forensicSocketPath(), '/tmp/forensic-custom-state/service.sock', 'empty overrides use shell :- fallback semantics');
    process.env.FORENSICS_STATE_DIR = '';
    assert.equal(forensicSocketPath(), defaultSocket);
    process.env.FORENSICS_STATE_DIR = 'relative-state';
    assert.throws(() => forensicSocketPath(), /configuration is invalid/);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
test('actual private UDS exchange preserves JSON and accepts one bounded reply', async () => {
  await socketFixture((socket, body) => { assert.deepEqual(JSON.parse(body), { version: 1, action: 'registry' }); socket.end(JSON.stringify({ version: 1, ok: true, result: { observed: 'exact' } }) + '\n'); }, async socketPath => {
    assert.deepEqual(await callForensicService({ version: 1, action: 'registry' }, { socketPath }), { observed: 'exact' });
  });
});
test('UDS rejects trailing messages, invalid UTF8, oversized reply, unsafe permission and timeouts', async () => {
  for (const bytes of ['{}\n{}\n', Buffer.from([255, 10]), 'x'.repeat(FORENSIC_SERVICE_RESPONSE_BYTES + 1)]) {
    await socketFixture(socket => socket.end(bytes), async socketPath => { await assert.rejects(callForensicService({ version: 1, action: 'registry' }, { socketPath })); });
  }
  await socketFixture(() => {}, async socketPath => {
    await assert.rejects(callForensicService({ version: 1, action: 'registry' }, { socketPath, timeoutMs: 20 }), /timed out/);
    await chmod(socketPath, 0o666);
    await assert.rejects(callForensicService({ version: 1, action: 'registry' }, { socketPath }), /unsafe ownership/);
  });
});
function registry() { return { protocol: 'forensics-service/v1', isolation: { available: true, reason: null, implementation: 'landlock-seccomp-cgroup/v1' }, analyzers: FORENSIC_ANALYZER_IDS.map(id => ({ id, version: forensicAnalyzerVersion(id), implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) })) }; }
test('offered registry requires exact known analyzers, resources, pins and verified isolation', async () => {
  const options = value => ({ profileId: () => 'dgx-spark', service: async () => value });
  assert.equal((await listForensicAnalyzers(options(registry()))).analyzers.filter(x => x.available).length, FORENSIC_ANALYZER_IDS.length);
  const offered = await listForensicAnalyzers(options(registry()));
  assert.equal(offered.analyzers.find(x => x.id === 'metadata').capabilities.maxTasks, 32);
  assert.equal(offered.analyzers.find(x => x.id === 'gaussian-train').capabilities.maxTasks, 64);
  for (const mutate of [r => { r.analyzers.find(x => x.id === 'gaussian-train').capabilities.maxTasks = 32; }, r => { r.isolation.available = false; }, r => { r.isolation.implementation = 'landlock-seccomp-single-task/v1'; }, r => { r.analyzers[0].implementationSha256 = null; }, r => { r.analyzers[0].resources.threads = 100; }, r => { r.analyzers[0].capabilities = { ...r.analyzers[0].capabilities, maxTasks: 33 }; }, r => { r.analyzers[1].id = 'container'; }]) {
    const r = registry(); mutate(r);
    const result = await listForensicAnalyzers(options(r));
    assert.equal(result.analyzers.some(x => x.available), false);
  }
  const result = await listForensicAnalyzers({ profileId: () => 'rtx5090', service: async () => { throw new Error('host scope must avoid service'); } });
  assert.equal(result.service.available, false);
});
test('runtime availability preserves F1–F4 while F5 descriptions remain experimental and scientifically unqualified', async () => {
  const options = value => ({ profileId: () => 'dgx-spark', service: async () => value });
  const foundation = {
    container: 'Recorded container, stream and packet facts; encoder metadata does not establish provenance.',
    metadata: 'Raw and normalized metadata. Missing metadata is not a synthetic-media finding.',
    c2pa: 'Separate offline binding, signature and trust observations; unavailable network evidence stays unknown.',
    'native-frames': 'Bounded native decoded frames with stream, ordinal and rational timestamp provenance.',
    'image-measurements': 'Bounded image statistics with explicit native and display conversion identities.',
    'frame-selection': 'Deterministic selection from sealed native measurements; every exclusion retains its reason.',
    'scene-geometry': 'Reference cameras, sparse geometry and competing model tests with bounded sensitivity checks.',
    'arc-analysis': 'Compare straight and circular camera paths, separately from rotation, in relative coordinates.',
  };
  const f5 = ['spatial-dataset', 'gaussian-train', 'spatial-render', 'spatial-evaluate', 'scene-consistency', 'spatial-runtime-probe'];
  const claimIsBounded = analyzer => {
    assert.match(analyzer.description, /^F5 experimental \/ unqualified\./, analyzer.id);
    assert.match(analyzer.description, /Runtime availability does not establish scientific qualification\./, analyzer.id);
  };
  const preserveRuntime = (analyzer, declaration) => {
    assert.equal(analyzer.available, declaration.available, analyzer.id);
    assert.deepEqual(analyzer.resources, declaration.resources, analyzer.id);
    assert.deepEqual(analyzer.capabilities, declaration.capabilities, analyzer.id);
    assert.deepEqual(analyzer.revision, { id: declaration.id, version: declaration.version, implementationSha256: declaration.implementationSha256, environmentSha256: declaration.environmentSha256 });
  };
  const healthy = registry(), offered = await listForensicAnalyzers(options(healthy));
  assert.deepEqual(offered.service, { available: true, reason: null });
  for (const [id, description] of Object.entries(foundation)) {
    const analyzer = offered.analyzers.find(a => a.id === id);
    assert.equal(analyzer.description, description, id);
    preserveRuntime(analyzer, healthy.analyzers.find(a => a.id === id));
  }
  for (const id of f5) {
    const analyzer = offered.analyzers.find(a => a.id === id);
    claimIsBounded(analyzer);
    preserveRuntime(analyzer, healthy.analyzers.find(a => a.id === id));
  }
  const unavailable = registry();
  Object.assign(unavailable.analyzers.find(a => a.id === 'gaussian-train'), { available: false, reason: 'Modeled runtime admission absent' });
  const absent = (await listForensicAnalyzers(options(unavailable))).analyzers.find(a => a.id === 'gaussian-train');
  claimIsBounded(absent);
  assert.equal(absent.available, false);
  assert.equal(absent.revision, null);
  assert.equal(absent.reason, 'The analyzer tool or its pinned environment is unavailable; inspect the service qualification report.');
  const offline = await listForensicAnalyzers({ profileId: () => 'rtx5090', service: async () => { throw Error('Host refusal must not discover a service'); } });
  for (const analyzer of offline.analyzers.filter(a => f5.includes(a.id))) {
    claimIsBounded(analyzer);
    assert.equal(analyzer.available, false);
  }
  for (const [key, id, fixture] of [
    ['oracleInit', 'oracle-init-validate', oracleInitAuthorityFixture],
    ['oracleScale', 'oracle-scale-validate', oracleScaleAuthorityFixture],
    ['oracleOrient', 'oracle-orient-validate', oracleOrientAuthorityFixture],
  ]) {
    const reply = registry(); reply[key] = fixture().registry;
    const declaration = { id, version: '1', implementationSha256: 'a'.repeat(64), environmentSha256: 'b'.repeat(64), available: true, reason: null, resources: forensicAnalyzerResources(id), capabilities: forensicAnalyzerCapabilities(id) };
    reply.analyzers.push(declaration);
    const result = await listForensicAnalyzers(options(reply));
    assert.equal(result.service.available, true, id);
    const analyzer = result.analyzers.find(a => a.id === id);
    claimIsBounded(analyzer);
    assert.match(analyzer.description, /ORACLE \/ PRIVILEGED DIAGNOSTIC/);
    preserveRuntime(analyzer, declaration);
  }
});
test('parameter validation closes arbitrary commands, paths, huge frames and duplicate ordinals', () => {
  assert.deepEqual(parseForensicAnalyzerParameters('native-frames', { streamIndex: 0, frameOrdinals: [0, 1, 255] }), { streamIndex: 0, frameOrdinals: [0, 1, 255] });
  for (const value of [{ streamIndex: 0, frameOrdinals: [0, 0] }, { streamIndex: 0, frameOrdinals: [256] }, { streamIndex: 0, frameOrdinals: [0], path: '/etc/passwd' }, { streamIndex: 0, frameOrdinals: new Array(1) }]) assert.throws(() => parseForensicAnalyzerParameters('native-frames', value));
  assert.throws(() => parseForensicAnalyzerParameters('metadata', { executable: 'sh' }));
  assert.throws(() => parseForensicAnalyzerParameters('container', { maxPackets: 1025 }));
});
test('a service refusal is a definite ForensicServiceRefusal with a generic message; only a path-free sentence is kept', async () => {
  const { ForensicServiceRefusal } = await import('@/lib/forensics/service-client');
  const cases = [
    [{ code: 'invalid-request', message: 'Input count exceeds the registered stage bound' }, true, 'Input count exceeds the registered stage bound'],
    [{ code: 'analyzer-unavailable', message: 'Capsule /home/user/x.json is missing' }, true, null],
    [{ code: 'service-error', message: 'boom' }, false, 'boom'],
    [{ code: 'response-limit', message: 'Response exceeds8MiB' }, false, 'Response exceeds8MiB'],
  ];
  for (const [error, definite, text] of cases) {
    await socketFixture(socket => socket.end(JSON.stringify({ version: 1, ok: false, error }) + '\n'), async socketPath => {
      const refused = await callForensicService({ version: 1, action: 'registry' }, { socketPath }).then(() => null, e => e);
      assert.ok(refused instanceof ForensicServiceRefusal, error.code);
      assert.equal(refused.message, 'The forensic service refused this request.'); assert.equal(refused.code, `forensic-service-${error.code}`);
      assert.equal(refused.serviceCode, error.code); assert.equal(refused.definite, definite, error.code); assert.equal(refused.serviceText, text);
    });
  }
  // A timeout or a closed socket is not a refusal: its effect is unknown.
  await socketFixture(() => {}, async socketPath => {
    const lost = await callForensicService({ version: 1, action: 'registry' }, { socketPath, timeoutMs: 20 }).then(() => null, e => e);
    assert.ok(lost && !(lost instanceof ForensicServiceRefusal));
  });
  await socketFixture(socket => socket.destroy(), async socketPath => {
    const lost = await callForensicService({ version: 1, action: 'registry' }, { socketPath }).then(() => null, e => e);
    assert.ok(lost && !(lost instanceof ForensicServiceRefusal));
  });
});
