import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const original = childProcess.execFile;
let execCalls = 0;
let duringControl = () => {};
childProcess.execFile = (file, args, options, callback) => {
  assert.equal(file, 'bash'); assert.match(args[0], /forensics-server\/forensics-server\.sh$/);
  execCalls++; duringControl(); queueMicrotask(() => callback(null, 'fixture service settled', ''));
  return { on() {}, kill() {} };
};
syncBuiltinESMExports();
const { controlService, SERVICES } = await import('@/lib/system/services');
const jobs = await import('@/lib/projects/gpu-job-store');
const { reserveHeavyGpuForWorker } = await import('@/lib/projects/gpu-busy');
const { ltxInFlight } = await import('@/lib/comfy/ltx-lock');
after(() => { childProcess.execFile = original; syncBuiltinESMExports(); });

test('Forensics installed state follows the configured runtime and requires both interpreter and tool capsule', async () => {
  const previous = process.env.FORENSICS_RUNTIME_DIR;
  const directory = await mkdtemp(path.join(os.tmpdir(), 'forensics-runtime-registration-'));
  const service = SERVICES.find(value => value.id === 'forensics');
  try {
    process.env.FORENSICS_RUNTIME_DIR = directory;
    assert.equal(service.installedCheck(), false);
    await mkdir(path.join(directory, 'venv', 'bin'), { recursive: true });
    await writeFile(path.join(directory, 'venv', 'bin', 'python'), 'fixture executable');
    assert.equal(service.installedCheck(), false, 'an interpreter alone cannot run the pinned tools');
    await writeFile(path.join(directory, 'tool-capsule.json'), '{}');
    assert.equal(service.installedCheck(), true);
    process.env.FORENSICS_RUNTIME_DIR = path.join(directory, 'different-runtime');
    assert.equal(service.installedCheck(), false, 'the configured location is read at observation time');
  } finally {
    if (previous === undefined) delete process.env.FORENSICS_RUNTIME_DIR;
    else process.env.FORENSICS_RUNTIME_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test('service Stop refuses queued analyses and holds shared reservation across stop-to-new-admission race', async () => {
  const id = randomUUID();
  jobs.createForensicAnalysisJob({ id, attemptId: randomUUID(), payload: {}, initialize() {} });
  assert.equal((await controlService('forensics', 'stop')).ok, false); assert.equal(execCalls, 0);
  const workerName = 'forensic-control-test'; const owner = randomUUID(); const generation = jobs.bootWorkerGeneration(workerName);
  const context = { workerName, owner, generation, leaseMs: 30_000 };
  assert.equal(jobs.claimNextGpuJob(context).id, id);
  jobs.updateJobStrict(id, { status: 'stopped', finishedAt: new Date().toISOString() }, context);
  duringControl = () => {
    const nextId = randomUUID(); jobs.createForensicAnalysisJob({ id: nextId, attemptId: randomUUID(), payload: {}, initialize() {} });
    assert.equal(jobs.claimNextGpuJob(context).id, nextId);
    const reserved = reserveHeavyGpuForWorker(nextId, 'fixture analysis', Date.now(), `worker:${nextId}:${owner}:${generation}`, context);
    assert.equal(reserved.admitted, false, 'parser cannot launch while service control owns shared slot');
    jobs.updateJobStrict(nextId, { status: 'stopped', finishedAt: new Date().toISOString() }, context);
  };
  assert.equal((await controlService('forensics', 'restart')).ok, true); assert.equal(execCalls, 1);
  assert.equal(ltxInFlight(), null, 'service control releases exactly its own reservation');
});
