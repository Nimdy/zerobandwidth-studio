import test, { after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
/*
 * "RUN ALL PLACES", "RUN ALL SCENES" (2026-12-04, #230 item 5), through the real route, admission, job ledger and runner
 * over an isolated store. The runner is held as it is while renders have the GPU, so what one press queued can be read
 * before any pass is written; nothing reaches a planner.
 */
process.env.BRAIN_PLANNER_URL = 'http://run-all.test';
const { fixture, store, artifacts } = await import('./film-projection-writer-fixture.mjs');
import { blockingProposalV2 } from './film-plan-fixture.mjs';
import { componentRuntime, clickRendered, renderedButton, renderedText } from './component-runtime.mjs';
const { cockpitDb } = await import('@/lib/server/sqlite');
const runner = await import('@/lib/projects/planning/runner');
const routes = await import('@/lib/projects/planning/planning-route-server');
const jobs = await import('@/lib/projects/planning/job-store');
const model = await import('@/lib/projects/planning/planning-card-model');
const { currentFilmStageContext } = await import('@/lib/projects/planning/film-stage-kit');
const stages = await import('@/lib/projects/planning/stages/film-plan');
const route = await import('@/app/api/projects/[projectId]/planning/[stage]/run/route');
const priorFetch = globalThis.fetch;
globalThis.fetch = async (url) => { throw Error(`No network belongs here: ${url}`); };
runner.ensurePlanningRunner({ holdRetryMs: 60_000, kickGpuWorker: () => {}, plannerResidency: { configured: () => true, activeLedgerJobs: () => [], activeLabDrivers: () => ['a ladder is rendering'], plannerUp: async () => false } });
after(() => { globalThis.fetch = priorFetch; runner.abandonPlanningRunnerForTests(); });
/* The activity log is written behind each press; let its last lines land before the fixture removes its store. */
afterEach(() => new Promise((resolve) => setTimeout(resolve, 150)));

async function post(projectId, stage, body) {
  const response = await route.POST(new Request('http://local/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ projectId, stage }) });
  return { status: response.status, body: await response.json() };
}
/** Take a stage's accepted version away, as if it had never been written: only this test's own project. */
const unwrite = (projectId, kind) => cockpitDb().prepare("UPDATE planning_artifacts SET status = 'superseded' WHERE project_id = ? AND kind = ?").run(projectId, kind);
const rowOf = async (projectId, stage) => (await routes.readPlanningStageTable(projectId)).body.stages.find((row) => row.stage === stage);
const keysOf = (rows) => rows.map((row) => row.key);

test('one press queues every scene that nothing answers yet, in order, through the one admission; a second press adds none', async () => {
  const f = await fixture({ source: true, pictured: true }), id = f.project.id, units = f.material.notes.scenes.map((scene) => scene.id);
  const offered = model.planningRunAll(await rowOf(id, 'film-blocking'));
  assert.equal(offered.label, 'Run all scenes · 2 to write');
  const first = await post(id, 'film-blocking', { all: true });
  assert.equal(first.status, 202);
  assert.deepEqual(first.body.queued.map((row) => [row.key, row.label]), [[units[0], 'Scene 1'], [units[1], 'Scene 2']]);
  const queued = jobs.listActivePlanningJobs().filter((job) => job.projectId === id);
  assert.deepEqual(queued.map((job) => [job.key, job.status]), units.map((key) => [key, 'queued']), 'two ordinary jobs in the one ledger, none started while renders have the card');
  const again = await post(id, 'film-blocking', { all: true });
  assert.equal(again.status, 200);
  assert.deepEqual([again.body.queued, keysOf(again.body.active)], [[], units]);
  assert.equal(jobs.listPlanningJobs(id).length, 2, 'pressing twice made no second pass');
  /* Two presses at the same moment are no different: the admission refuses the pass already there. */
  for (const job of queued) jobs.cancelPlanningJob(job.id);
  const both = await Promise.all([post(id, 'film-blocking', { all: true }), post(id, 'film-blocking', { all: true })]);
  assert.equal(both.reduce((sum, answer) => sum + answer.body.queued.length, 0), 2);
  assert.equal(jobs.listActivePlanningJobs().filter((job) => job.projectId === id).length, 2);
  assert.equal(artifacts.listPlanningArtifactVersions(id, 'film.blocking', units[0]).length, 0, 'and nothing was accepted or written');
});

test('stopping them all leaves nothing to start, and the rest can be run again', async () => {
  const f = await fixture({ source: true, pictured: true }), id = f.project.id;
  await post(id, 'film-blocking', { all: true });
  const stop = model.planningStopAll(await rowOf(id, 'film-blocking'));
  assert.equal(stop.label, 'Stop all 2 passes');
  const active = jobs.listActivePlanningJobs().filter((job) => job.projectId === id).map((job) => job.id);
  assert.deepEqual([...stop.jobIds], [...active].reverse(), 'the last queued stops first, so none takes a stopped one\'s turn');
  for (const jobId of stop.jobIds) jobs.cancelPlanningJob(jobId);
  assert.deepEqual(jobs.listActivePlanningJobs().filter((job) => job.projectId === id), []);
  const row = await rowOf(id, 'film-blocking');
  assert.equal(model.planningStopAll(row), null);
  assert.equal(model.planningRunAll(row).label, 'Run all scenes · 2 to write');
  assert.equal((await post(id, 'film-blocking', { all: true })).body.queued.length, 2);
});

test('a scene whose upstream is not accepted is not queued, and the answer says what it waits on; an accepted one is never run again', async () => {
  const f = await fixture({ source: true, pictured: true }), id = f.project.id, [one, two] = f.material.notes.scenes.map((scene) => scene.id);
  /* Scene 1's shot list is accepted already (the fixture's); scene 2 has none, and no blocking either. */
  cockpitDb().prepare("UPDATE planning_artifacts SET status = 'superseded' WHERE project_id = ? AND kind = 'film.shots' AND key = ?").run(id, two);
  const held = await post(id, 'film-shots', { all: true });
  assert.equal(held.status, 200);
  assert.deepEqual([keysOf(held.body.accepted), keysOf(held.body.waiting), held.body.queued], [[one], [two], []]);
  assert.match(held.body.waiting[0].words, /blocking.* is not accepted yet$/i);
  assert.match(model.planningRunAllWords('film-shots', held.body), /^Nothing new was queued\. Scene 2 is not queued: .*is not accepted yet\.$/i);
  assert.equal(jobs.listPlanningJobs(id).length, 0, 'no gate was skipped');
  /* Its blocking drafted but not accepted: still not queued. Accepted: queued. */
  const context = await currentFilmStageContext(await store.getProject(id), two, 'film-blocking', stages.filmBlockingStage.inputs);
  const material = await stages.filmBlockingStage.gather({ ...context, readInput: context.readInput });
  const content = stages.filmBlockingStage.parse(blockingProposalV2(f.material, 1), material);
  assert.equal(content.ok, true, content.error);
  const draft = artifacts.createPlanningDraft({ projectId: id, kind: 'film.blocking', key: two, schemaVersion: 1, passVersion: 'film-blocking@3', origin: 'brain', inputs: context.inputs, content: JSON.parse(JSON.stringify(content.value)) });
  assert.deepEqual(keysOf((await post(id, 'film-shots', { all: true })).body.waiting), [two]);
  assert.deepEqual(keysOf((await post(id, 'film-blocking', { all: true })).body.review), [two], 'a draft waiting for the artist is not written over');
  await routes.acceptPlanningStageArtifact(id, 'film-blocking', { artifactId: draft.id });
  assert.deepEqual(keysOf((await post(id, 'film-shots', { all: true })).body.queued), [two]);
});

test('places wait for the accepted cast, which their words may not name', async () => {
  const f = await fixture({ source: true }), id = f.project.id;
  unwrite(id, 'film.design.place'); unwrite(id, 'film.design.presence');
  const held = await post(id, 'film-design-place', { all: true });
  assert.deepEqual(held.body.waiting, [{ key: 'hall', label: 'Hall', words: 'the cast is not accepted yet' }]);
  assert.equal(jobs.listPlanningJobs(id).length, 0);
  const cast = f.rows.find((row) => row.kind === 'film.design.presence');
  f.add(cast.kind, '', cast.content, cast.inputs);
  const run = await post(id, 'film-design-place', { all: true });
  assert.deepEqual(keysOf(run.body.queued), ['hall']);
});

test('run all belongs to a stage planned in separate parts, and takes no key, note or base', async () => {
  const f = await fixture({ source: true }), id = f.project.id;
  const whole = await post(id, 'film-scenes', { all: true });
  assert.deepEqual([whole.status, whole.body.error], [400, 'Film scene timing is not planned in separate parts; run it on its own.']);
  assert.equal((await post(id, 'film-blocking', { all: true, key: 'x' })).status, 400);
  assert.equal((await post(id, 'film-blocking', { all: false })).status, 400);
  assert.equal((await post(randomUUID(), 'film-blocking', { all: true })).status, 404);
  assert.equal(jobs.listPlanningJobs(id).length, 0);
});

test('mounted, the planning card runs every scene and stops them all, each through its existing owner', async (context) => {
  const f = await fixture({ source: true, pictured: true }), id = f.project.id;
  context.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const { pathname } = new URL(String(url), 'http://sandbox'), body = init.body ? JSON.parse(init.body) : undefined;
    if (pathname === `/api/projects/${id}/planning/film-blocking/run`) return route.POST(new Request(`http://sandbox${pathname}`, { method: 'POST', body: init.body }), { params: Promise.resolve({ projectId: id, stage: 'film-blocking' }) });
    if (pathname === `/api/projects/${id}/planning/film-blocking`) return Response.json((await routes.readPlanningStage(id, 'film-blocking', new URL(String(url), 'http://sandbox').searchParams.get('key') ?? '')).body);
    if (pathname === '/api/queue' && body.action === 'kill') return Response.json({ killed: jobs.cancelPlanningJob(body.jobId)?.status === 'cancelled' });
    throw Error(`unexpected ${init.method ?? 'GET'} ${pathname}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ['@/components/director/planning-card'] });
  context.after(() => runtime.dispose());
  const { PlanningStage } = await runtime.load('@/components/director/planning-card');
  let row = await rowOf(id, 'film-blocking');
  const draw = () => runtime.render(() => ({ type: PlanningStage, props: { project: f.project, row, characters: [], onChanged: async () => { row = await rowOf(id, 'film-blocking'); }, onProjectChanged: async () => {} } }), {});
  const active = () => jobs.listActivePlanningJobs().filter((job) => job.projectId === id);
  const until = async (what) => { for (let tick = 0; tick < 200 && !what(); tick += 1) await new Promise((resolve) => setTimeout(resolve, 25)); assert.ok(what(), String(what)); await new Promise((resolve) => setTimeout(resolve, 50)); draw(); await runtime.flushEffects(); };
  draw(); await runtime.flushEffects();
  await clickRendered(renderedButton(draw(), 'Run all scenes · 2 to write'));
  await until(() => active().length === 2 && row.keys.every((entry) => entry.status === 'queued'));
  assert.match(renderedText(draw()).replace(/\s+/g, ' '), /Queued 2 scenes: Scene 1 and Scene 2\./);
  await clickRendered(renderedButton(draw(), 'Stop all 2 passes'));
  await until(() => active().length === 0 && row.keys.every((entry) => entry.status === 'ready'));
  assert.ok(renderedButton(draw(), 'Run all scenes · 2 to write'), 'and they can be run again');
});

test('the press is offered only where a single Run would not do, and names what it leaves waiting', () => {
  const key = (name, status, fields = {}) => ({ key: name, label: name, status, acceptedId: null, draftIds: [], locked: false, orphaned: false, missingSummary: null, jobs: [], ...fields });
  const row = (keys, stage = 'film-design-place') => ({ stage, keys });
  assert.equal(model.planningRunAll(row([key('Meadow', 'ready')])), null);
  assert.equal(model.planningRunAll(row([key('Meadow', 'ready'), key('Lake', 'accepted', { acceptedId: 'a' })])), null);
  assert.equal(model.planningRunAll(row([key('Meadow', 'ready'), key('Lake', 'ready')], 'shots')), null, 'the song\'s sections are not');
  assert.deepEqual(model.planningRunAll(row([key('Meadow', 'ready'), key('Lake', 'failed'), key('Cabin', 'waiting-upstream', { missingSummary: 'the style is not accepted yet' }), key('Hill', 'draft', { draftIds: ['d'] })])),
    { label: 'Run all places · 2 to write', waiting: [{ label: 'Cabin', words: 'the style is not accepted yet' }] });
  assert.equal(model.planningRunAll(row([key('Meadow', 'waiting-upstream'), key('Lake', 'waiting-upstream')])), null, 'nothing to press while nothing can start');
});
