import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createOracleInitFixture } from './fixtures/oracle-init.mjs';
import { forensicHash } from '@/lib/forensics/canonical';

// The actual HTTP route, admission, source resolver and write-fence guards run.
// Persistence and the job wake are isolated in memory. No worker executes.
let active;
const originals = {};
for (const name of ['store', 'storage', 'analyzer-registry', 'build-identity', 'oracle-init-inputs', 'oracle-init-admission-server']) originals[name] = await import('@/lib/forensics/' + name);
originals.jobs = await import('@/lib/projects/gpu-job-store');
mock.module('@/lib/forensics/store', { namedExports: { ...originals.store,
  readForensicCase: id => id === active.fixture.dataset.caseId ? { id, status: 'open' } : null,
  findForensicAdmission: (caseId, key) => active.admissions.find(a => a.caseId === caseId && a.key === key) ?? null,
  readExperimentSpec: id => active.specs.find(s => s.id === id) ?? null,
  readExperimentAttempt: id => active.attempts.find(a => a.id === id) ?? null,
  getForensicReceipt: id => active.receipts.find(r => r.id === id) ?? null,
  createExperimentSpec: s => active.specs.push(structuredClone(s)),
  createExperimentAttempt: a => active.attempts.push(structuredClone(a)),
  recordForensicAdmission: a => active.admissions.push(structuredClone(a)),
  appendForensicAudit: a => active.audits.push(structuredClone(a)),
  withForensicWriteFence: (guard, body) => { guard(); active.fences++; return body(); },
} });
mock.module('@/lib/forensics/storage', { namedExports: { ...originals.storage, verifyArtifact: a => active.fixture.deps.verify(a) } });
mock.module('@/lib/forensics/analyzer-registry', { namedExports: { ...originals['analyzer-registry'], listForensicAnalyzers: async () => active.registry } });
mock.module('@/lib/forensics/build-identity', { namedExports: { ...originals['build-identity'], captureForensicAcquisitionContext: async () => ({ modeled: true }) } });
mock.module('@/lib/forensics/oracle-init-inputs', { namedExports: { ...originals['oracle-init-inputs'], resolveOracleInitInputs: request => originals['oracle-init-inputs'].resolveOracleInitInputs(request, active.fixture.deps) } });
mock.module('@/lib/forensics/oracle-init-admission-server', { namedExports: { ...originals['oracle-init-admission-server'],
  assertOracleInitExecutionScope: (...args) => (active.scopeOverride ?? originals['oracle-init-admission-server'].assertOracleInitExecutionScope)(...args),
  assertOracleInitAdmissionAvailable: (caseId, parameters, id) => originals['oracle-init-admission-server'].assertOracleInitAdmissionAvailable(caseId, parameters, id, active.specs),
} });
mock.module('@/lib/projects/gpu-job-store', { namedExports: { ...originals.jobs, createForensicAnalysisJob: request => { request.initialize(); active.jobs.push({ id: request.id, attemptId: request.attemptId }); } } });
mock.module('@/lib/projects/render-job-server', { namedExports: { ensureGpuJobWorker: () => { active.wakes++; } } });
const { POST } = await import('../app/api/forensics/experiments/route.ts');
const OLD = 'bb27e33b-b727-4397-8bc6-a09b068bf8f9', FRESH = '2ce86922-8fbf-431d-83ef-14138d9b08da';

function install(id = FRESH) {
  const f = createOracleInitFixture('oracle'), c = f.context;
  c.freeze.executionGenerationId = c.admission.executionGenerationId = id;
  c.freeze.buildManifest.executionBinding.executionGenerationId = id;
  c.admission.implementationSha256 = forensicHash({ implementation: id });
  c.freeze.buildManifest.executionBinding.implementationSha256 = c.admission.implementationSha256;
  c.descriptor.freeze.sha256 = c.admission.freezeSha256 = forensicHash(c.freeze);
  active.fixture = f;
  active.registry = { service: { available: true }, oracleInit: c, analyzers: [{ id: 'oracle-init-validate', available: true, revision: { id: 'oracle-init-validate', version: '1', implementationSha256: c.admission.implementationSha256, environmentSha256: c.admission.cpuEnvironmentSha256 }, resources: originals['analyzer-registry'].forensicAnalyzerResources('oracle-init-validate') }] };
  return f;
}
function reset(id = FRESH) { active = { specs: [], attempts: [], receipts: [], admissions: [], audits: [], jobs: [], wakes: 0, fences: 0 }; return install(id); }
function body(f = active.fixture, repeatIndex = 0) { return { caseId: f.dataset.caseId, sourceReceiptIds: [], analyzerId: 'oracle-init-validate', parameters: f.trainPolicy, oracleInit: f.binding('preflight', 1000, repeatIndex, 'oracle'), idempotencyKey: randomUUID() }; }
async function post(value) { const response = await POST(new Request('http://isolated.test/api/forensics/experiments', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) })); return { status: response.status, value: await response.json() }; }

test('A/B/D/F/I: actual HTTP admission selects the installed fresh sibling, keeps failed history and never retries old identity', async () => {
  const oldFixture = reset(OLD), oldBody = body(oldFixture), old = await post(oldBody);
  assert.equal(old.status, 202, JSON.stringify(old.value));
  const failed = active.attempts[0]; failed.status = 'failed'; failed.details = { reason: 'modeled historical preflight failure', outputs: 0 };
  const history = JSON.stringify({ spec: active.specs[0], attempt: failed, admission: active.admissions[0] });
  const fresh = install();
  assert.equal(active.specs.filter(s => s.parameters.oracleInit.freezeSha256 === fresh.context.admission.freezeSha256).length, 0);
  const next = await post(body(fresh));
  assert.equal(next.status, 202, JSON.stringify(next.value));
  assert.equal(next.value.experiment.parameters.oracleInit.freezeSha256, fresh.context.admission.freezeSha256);
  assert.notEqual(next.value.experiment.id, old.value.experiment.id);
  assert.equal(active.jobs.length, 2); assert.equal(active.wakes, 2);
  const stale = await post({ ...oldBody, idempotencyKey: randomUUID() });
  assert.equal(stale.status, 409, JSON.stringify(stale.value));
  const replay = await post(oldBody);
  assert.equal(replay.status, 202); assert.equal(replay.value.replayed, true); assert.equal(replay.value.attempt.status, 'failed');
  assert.equal(active.jobs.length, 2); assert.equal(active.wakes, 2);
  assert.equal(JSON.stringify({ spec: active.specs[0], attempt: active.attempts[0], admission: active.admissions[0] }), history);
});

test('C/J/K: actual HTTP admission refuses unknown, missing, mixed or ambiguous installed generation before writing a job', async () => {
  for (const mutate of [
    c => { c.freeze.executionGenerationId = c.admission.executionGenerationId = c.freeze.buildManifest.executionBinding.executionGenerationId = randomUUID(); },
    c => { delete c.freeze.executionGenerationId; },
    c => { delete c.admission.executionGenerationId; },
    c => { c.admission.executionGenerationId = OLD; },
    c => { c.freeze.buildManifest.executionBinding.executionGenerationId = OLD; },
    c => { c.freeze.buildManifest.executionBinding.implementationSha256 = forensicHash('foreign implementation'); },
    c => { c.currentGenerations = [OLD, FRESH]; },
  ]) {
    const f = reset(); mutate(f.context);
    f.context.descriptor.freeze.sha256 = f.context.admission.freezeSha256 = forensicHash(f.context.freeze);
    const result = await post(body());
    assert.ok([400, 409].includes(result.status), JSON.stringify(result.value));
    assert.equal(active.jobs.length, 0); assert.equal(active.specs.length, 0); assert.equal(active.wakes, 0);
  }
});

test('current generation duplicate stages refuse; a matching idempotent POST only reads its original admission', async () => {
  reset(); const request = body(), first = await post(request); assert.equal(first.status, 202, JSON.stringify(first.value));
  const duplicate = await post({ ...request, idempotencyKey: randomUUID() }); assert.equal(duplicate.status, 409);
  const replay = await post(request); assert.equal(replay.status, 202); assert.equal(replay.value.replayed, true);
  assert.equal(replay.value.attempt.id, first.value.attempt.id); assert.equal(active.jobs.length, 1); assert.equal(active.wakes, 1);
});

test('restoring original-generation-only admission reproduces rejection through the actual HTTP path', async () => {
  const { readFileSync } = await import('node:fs'), { default: ts } = await import('typescript');
  const source = readFileSync(new URL('../lib/forensics/oracle-init-admission-server.ts', import.meta.url), 'utf8');
  const membership = '!ORACLE_INIT_GENERATION_IDS.some(id => id === r.executionGenerationId)';
  assert.equal(source.split(membership).length, 3);
  const dependencies = { 'server-only': {} };
  for (const match of source.matchAll(/from "([^"]+)";/g)) { const name = match[1]; dependencies[name] = await import(name.startsWith('./') ? '@/lib/forensics/' + name.slice(2) : name); }
  const restored = {};
  new Function('require', 'exports', ts.transpileModule(source.replaceAll(membership, 'r.executionGenerationId !== ORACLE_INIT_GENERATION_ID'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(name => dependencies[name], restored);
  reset(); const request = body(); active.scopeOverride = restored.assertOracleInitExecutionScope;
  const rejected = await post(request); assert.equal(rejected.status, 409); assert.match(rejected.value.error, /outside the approved experiment/);
  assert.equal(active.jobs.length, 0);
  delete active.scopeOverride;
  const accepted = await post(request); assert.equal(accepted.status, 202, JSON.stringify(accepted.value)); assert.equal(active.jobs.length, 1);
});
