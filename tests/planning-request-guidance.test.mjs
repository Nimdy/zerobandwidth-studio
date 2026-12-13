import { randomUUID, createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';

// Real HTTP handler → real queue/store/runner → real planner stage kit →
// real room-pass ledger. Only llama.cpp/service residency are stubbed.
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'planning-request-guidance-'));
const dataDir = path.join(sandbox, 'data');
await fs.mkdir(dataDir);
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, 'cockpit.db');
process.env.BRAIN_PLANNER_URL = 'http://request-guidance.test';

// Exercise the additive migration against an actual old row, not a fixture
// that already has the new column. Its source identity must not be rewritten.
const legacyId = randomUUID();
const oldEmptySha = createHash('sha256').update('{}').digest('hex');
const old = new DatabaseSync(process.env.COCKPIT_DB_PATH);
old.exec(`CREATE TABLE planning_jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, stage TEXT NOT NULL, key TEXT NOT NULL DEFAULT '',
  inputs_sha TEXT NOT NULL, pass_version TEXT NOT NULL, status TEXT NOT NULL,
  runner_id TEXT, heartbeat_at TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  artifact_id TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)`);
old.prepare("INSERT INTO planning_jobs (id,project_id,stage,key,inputs_sha,pass_version,status,created_at,updated_at) VALUES (?,'legacy','legacy-guidance','',?,'legacy@1','done','2026-09-24','2026-09-24')").run(legacyId, oldEmptySha);
old.close();

const priorFetch = globalThis.fetch;
const requests = [];
const answers = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.origin !== process.env.BRAIN_PLANNER_URL) throw new Error(`Unstubbed HTTP forbidden: ${u}`);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/request-guidance-test.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  assert.equal(u.pathname, '/v1/chat/completions');
  requests.push(body);
  const content = JSON.stringify(answers.shift() ?? { version: 1, ok: true });
  const stream = [
    { choices: [{ delta: { content }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ].map((row) => `data: ${JSON.stringify(row)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
};

const store = await import('@/lib/projects/store');
const { cockpitDb } = await import('@/lib/server/sqlite');
const jobs = await import('@/lib/projects/planning/job-store');
const artifacts = await import('@/lib/projects/planning/artifact-store');
const runner = await import('@/lib/projects/planning/runner');
const { registerPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const registry = await import('@/lib/projects/planning/registry');
const sources = await import('@/lib/projects/planning/sources-server');
const pure = await import('@/lib/projects/planning/staleness');
const route = await import('@/app/api/projects/[projectId]/planning/[stage]/run/route');
runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5000, maxAttempts: 3,
  plannerResidency: {
    activeLedgerJobs: () => [], comfyReturnPending: async () => false, plannerUp: async () => true,
    startPlanner: async () => { throw new Error('A test must not start a real service.'); },
    stopPlanner: async () => ({ ok: true, output: 'stub' }),
  },
});
const stage = 'request-guidance-test';
const unregister = registerPlannerStage({
  stage, kind: 'request-guidance-test', passVersion: 'request-guidance-test@1', order: 1, roomPass: 'film-notes',
  brain: { thinking: false, maxTokens: 1000, temperature: 0.2 }, maxRetakes: 0,
  inputs: async () => ({}), gather: async () => null,
  messages: () => [{ role: 'system', content: 'Return the proposed JSON for artist review.' }, { role: 'user', content: 'SOURCE: immutable fixture.' }],
  parse: (value) => value?.version === 1 && value.ok === true ? { ok: true, value } : { ok: false, error: 'version must be 1 and ok must be true' },
  check: (value) => ({ value, findings: [] }), leakFields: () => [],
  validate: () => null, summary: () => 'Proposed fixture; not accepted',
});
after(async () => {
  unregister(); runner.abandonPlanningRunnerForTests(); globalThis.fetch = priorFetch;
  await fs.rm(sandbox, { recursive: true, force: true });
});

async function run(projectId, note, extra = {}) {
  const body = { ...extra, ...(note !== undefined ? { note } : {}) };
  const response = await route.POST(new Request('http://local/planning/run', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId, stage }) });
  assert.equal(response.status, 202, await response.clone().text());
  const queued = await response.json();
  const start = Date.now();
  while (Date.now() - start < 10000) {
    const job = jobs.getPlanningJob(queued.planningJobId);
    if (job && !['queued', 'running'].includes(job.status)) {
      assert.equal(job.status, 'done', job.error ?? '');
      return { job, artifact: artifacts.getPlanningArtifact(job.artifactId) };
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Planning fixture did not settle.');
}
const freshProject = () => store.createProject({ name: `Guidance ${randomUUID().slice(0, 8)}` });

test('real run note reaches the planner and room ledger once, including a schema repair', async () => {
  const project = await freshProject();
  const note = '  DIRECTOR_E2E_GUIDANCE_20261013\nKeep the control green after release.  ';
  answers.push({ wrong: true }, { version: 1, ok: true });
  const before = requests.length;
  const result = await run(project.id, note);
  const calls = requests.slice(before);
  assert.equal(calls.length, 2, 'one original call and one actual repair');
  for (const call of calls) {
    const user = call.messages.find((message) => message.role === 'user').content;
    assert.ok(user.includes('DIRECTOR_E2E_GUIDANCE_20261013'), 'the route note must reach the model, not just activity');
    assert.equal(user.split('DIRECTOR_E2E_GUIDANCE_20261013').length - 1, 1, 'repair carries the original guidance, without a second bind');
    const line = user.split('\n').find((entry) => entry.startsWith('ARTIST_REQUEST_GUIDANCE_JSON: '));
    assert.equal(JSON.parse(line.slice('ARTIST_REQUEST_GUIDANCE_JSON: '.length)).text, note, 'the model receives every exact request byte');
  }
  assert.equal(result.job.note, note, 'frozen request retains its exact whitespace and newlines');
  const guidance = pure.planningGuidanceInput(stage, '', note);
  assert.equal(result.artifact.inputs[guidance.ref], guidance.sha);
  assert.equal(result.job.inputsSha, result.artifact.inputsSha);
  const rows = cockpitDb().prepare('SELECT * FROM room_passes WHERE project_id = ? ORDER BY ts,call_index').all(project.id);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => JSON.stringify(row).includes('DIRECTOR_E2E_GUIDANCE_20261013')));
  assert.ok(rows.every((row) => row.role === 'planner'));
  assert.equal(result.artifact.status, 'draft', 'a note never forges approval');
  assert.equal(result.artifact.passVersion, registry.planningPass(stage).passVersion);
});

test('different notes change identity, identical scoped notes reuse, and no-note identity stays historical', async () => {
  const project = await freshProject();
  const plain = await run(project.id);
  assert.equal(plain.job.note, null);
  assert.deepEqual(plain.artifact.inputs, {});
  assert.equal(plain.job.inputsSha, oldEmptySha);
  const first = await run(project.id, 'Keep green.');
  const second = await run(project.id, 'Keep red.');
  assert.notEqual(first.job.inputsSha, second.job.inputsSha);
  assert.notEqual(first.job.inputsSha, plain.job.inputsSha);
  const before = requests.length;
  const again = await run(project.id, 'Keep green.');
  assert.equal(requests.length, before, 'an identical note links the existing artifact without another model call');
  assert.equal(again.artifact.id, first.artifact.id);
  assert.notEqual(again.job.id, first.job.id, 'request source is keyed by content, not job identity');
  assert.notEqual(pure.planningGuidanceInput(stage, 'other', 'Keep green.').ref, pure.planningGuidanceInput(stage, '', 'Keep green.').ref);
  assert.notEqual(pure.planningGuidanceInput('other-stage', '', 'Keep green.').ref, pure.planningGuidanceInput(stage, '', 'Keep green.').ref);
  assert.equal(pure.planningArtifactStaleness(first.artifact, await sources.currentPlanningInputShas(await store.getProject(project.id))).stale, false);
});

test('guidance stays immutable and resolvable after more than 500 historical jobs', async () => {
  const project = await freshProject();
  const result = await run(project.id, 'Historical request.');
  assert.throws(() => cockpitDb().prepare('UPDATE planning_jobs SET note = ? WHERE id = ?').run('changed', result.job.id), /guidance.*immutable|note.*immutable/);
  assert.throws(() => cockpitDb().prepare('UPDATE OR REPLACE planning_jobs SET note = NULL WHERE id = ?').run(result.job.id), /guidance.*immutable|note.*immutable/);
  assert.throws(() => cockpitDb().prepare(`INSERT OR REPLACE INTO planning_jobs
    (id,project_id,stage,key,inputs_sha,pass_version,status,note,created_at,updated_at)
    VALUES (?,?,?,?,?,?,'queued',?,?,?)`).run(result.job.id, project.id, stage, '', result.job.inputsSha,
      result.job.passVersion, 'Changed by replacement.', result.job.createdAt, result.job.updatedAt), /replacement rejected/);
  assert.equal(jobs.getPlanningJob(result.job.id).note, 'Historical request.', 'the existing same-id replacement owner preserves frozen guidance');
  for (let at = 0; at < 501; at++) {
    const key = `historical-${at}`, note = `Recorded request ${at}`, input = pure.planningGuidanceInput(stage, key, note);
    const job = jobs.createPlanningJob({ projectId: project.id, stage, key, note,
      inputsSha: pure.planningInputsSha({ [input.ref]: input.sha }), passVersion: registry.planningPass(stage).passVersion });
    jobs.cancelPlanningJob(job.id);
  }
  const current = await sources.currentPlanningInputShas(await store.getProject(project.id));
  const input = pure.planningGuidanceInput(stage, '', 'Historical request.');
  assert.equal(current.get(input.ref), input.sha, 'source resolver must not use the UI list limit');
  assert.equal(pure.planningArtifactStaleness(result.artifact, current).stale, false);
});

test('old jobs migrate without fabricated guidance or rewritten hashes', () => {
  const legacy = jobs.getPlanningJob(legacyId);
  assert.equal(legacy.note, null);
  assert.equal(legacy.inputsSha, oldEmptySha);
  assert.equal(legacy.passVersion, 'legacy@1');
  assert.equal(legacy.status, 'done');
});
