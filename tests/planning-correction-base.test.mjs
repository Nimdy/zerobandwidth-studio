/**
 * A CORRECTION CARRIES THE VERSION IT REVISES (Four Seasons take 2, 2026-11-19). A correction is a fresh planner pass,
 * and its only view of the draft it corrected was the note, capped at 2,000 characters: every place draft there was
 * 1.9-3.2 KB and the shot list tens of KB, so the draft never travelled, "keep everything else as it is" pointed at
 * nothing, and the planner rewrote from scratch (a cabin fixed for one finding came back an interior with a fireplace;
 * the 36-shot list's one Fix went from 22 blocks to 30). Now a correction names the recorded version it revises: the
 * planning owner checks it, records it as an input with its content sha, and the stage kit puts it in front of the
 * planner whole (on a paged stage, each page's own part), under `request-guidance@3`. Without one, nothing changes.
 *
 * Real HTTP handler -> real queue/store/runner -> real planner stage kit -> real room-pass ledger. Only llama.cpp and
 * the service residency are stubbed.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFilmScenePlan, compileFilmShotPage, compileFilmShotPlan, filmDirectorScenes, filmShotProposalRow, filmShotsRevisionView } from '../lib/projects/planning/film-plan.ts';
import { compileFilmBlocking } from '../lib/projects/planning/film-blocking.ts';
import { filmPlanFixture, sceneProposal, blockingProposal, shotProposalV2 } from './film-plan-fixture.mjs';

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'planning-correction-base-'));
const dataDir = path.join(sandbox, 'data');
await fs.mkdir(dataDir);
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, 'cockpit.db');
process.env.BRAIN_PLANNER_URL = 'http://correction-base.test';

const priorFetch = globalThis.fetch;
const requests = [];
const answers = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.origin !== process.env.BRAIN_PLANNER_URL) throw new Error(`Unstubbed HTTP forbidden: ${u}`);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/correction-base-test.gguf' });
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
const kit = await import('@/lib/projects/planning/stage-kit');
const registry = await import('@/lib/projects/planning/registry');
const sources = await import('@/lib/projects/planning/sources-server');
const pure = await import('@/lib/projects/planning/staleness');
const route = await import('@/app/api/projects/[projectId]/planning/[stage]/run/route');
const { filmShotsStage } = await import('@/lib/projects/planning/stages/film-plan');
runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5000, maxAttempts: 3,
  plannerResidency: {
    activeLedgerJobs: () => [], comfyReturnPending: async () => false, plannerUp: async () => true,
    startPlanner: async () => { throw new Error('A test must not start a real service.'); },
    stopPlanner: async () => ({ ok: true, output: 'stub' }),
  },
});

const SYSTEM = 'Return the proposed JSON for artist review.';
const USER = 'SOURCE: immutable fixture.';
const stage = 'correction-base-test';
const definition = {
  stage, kind: stage, passVersion: 'correction-base-test@1', order: 1, roomPass: 'film-notes',
  brain: { thinking: false, maxTokens: 1000, temperature: 0.2 }, maxRetakes: 0,
  inputs: async () => ({}), keys: () => ['k1', 'k2'], gather: async () => null,
  messages: () => [{ role: 'system', content: SYSTEM }, { role: 'user', content: USER }],
  parse: (value) => value?.version === 1 && value.ok === true ? { ok: true, value } : { ok: false, error: 'version must be 1 and ok must be true' },
  check: (value) => ({ value, findings: [] }), leakFields: () => [],
  validate: () => null, summary: () => 'Proposed fixture; not accepted',
};
const otherStage = 'correction-base-other';
/* A paged stage: two pages of two items each; each page is shown only its own items of the version being revised. */
const pagedStage = 'correction-base-paged';
const PAGES = [{ first: 0, count: 2 }, { first: 2, count: 2 }];
const pagedDefinition = {
  ...definition, stage: pagedStage, kind: pagedStage, passVersion: 'correction-base-paged@1', order: 3,
  pages: () => PAGES,
  messages: (_material, page) => [{ role: 'system', content: SYSTEM }, { role: 'user', content: `${USER} Items ${page.first} to ${page.first + page.count - 1}.` }],
  parse: (value, _material, page) => value?.version === 1 && Array.isArray(value.items) && value.items.length === page.count ? { ok: true, value: { page, items: value.items } } : { ok: false, error: 'items must fill the page' },
  merge: (parts) => ({ version: 1, items: parts.flatMap((part) => part.items) }),
  revisionView: (base, _material, page) => ({ content: { items: base.items.slice(page.first, page.first + page.count) }, part: `This page shows only items ${page.first} to ${page.first + page.count - 1}.` }),
};
const plainStage = 'correction-base-plain';
const off = [
  kit.registerPlannerStage(definition),
  kit.registerPlannerStage({ ...definition, stage: otherStage, kind: otherStage, passVersion: 'correction-base-other@1', order: 2 }),
  kit.registerPlannerStage(pagedDefinition),
  /* A pass outside the stage kit: it binds no prompt of the kit's, so it cannot revise a version. */
  registry.registerPlanningPass(plainStage, { kind: plainStage, passVersion: 'correction-base-plain@1', order: 4, inputs: async () => ({}), run: async () => ({ content: { version: 1 } }) }),
];
after(async () => {
  off.forEach((unregister) => unregister()); runner.abandonPlanningRunnerForTests(); globalThis.fetch = priorFetch;
  await fs.rm(sandbox, { recursive: true, force: true });
});

/* Each test starts with no queued answers, so a failing test cannot hand its unused answers to the next one. */
beforeEach(() => { answers.length = 0; });

async function post(projectId, stageName, body) {
  return route.POST(new Request('http://local/planning/run', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId, stage: stageName }) });
}
async function settled(planningJobId, status = 'done') {
  const start = Date.now();
  while (Date.now() - start < 10000) {
    const job = jobs.getPlanningJob(planningJobId);
    if (job && !['queued', 'running'].includes(job.status)) {
      assert.equal(job.status, status, job.error ?? '');
      return { job, artifact: job.artifactId ? artifacts.getPlanningArtifact(job.artifactId) : null };
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Planning fixture did not settle.');
}
async function run(projectId, body, stageName = stage) {
  const response = await post(projectId, stageName, body);
  assert.equal(response.status, 202, await response.clone().text());
  return settled((await response.json()).planningJobId);
}
const freshProject = () => store.createProject({ name: `Correction base ${randomUUID().slice(0, 8)}` });
/* A recorded draft of `kind:key`, as a pass would have written it. */
const draft = (projectId, kind, key, content) => artifacts.createPlanningDraft({
  projectId, kind, key, schemaVersion: 1, passVersion: `${kind}@0#request-guidance@1`, inputs: {}, content, origin: 'brain' });
/* A place-sized draft: far past the note's 2,000-character cap, as every Four Seasons take-2 place was. */
const placeSized = () => ({ version: 1, name: 'Stone cabin', setting: 'exterior',
  paragraph: 'A low stone cabin under a slate roof at the edge of a birch wood. '.repeat(30), furniture: ['slate doorstep', 'woodpile', 'rain barrel'] });
const BASE_LINE = 'VERSION_BEING_REVISED_JSON: ';
const GUIDANCE_LINE = 'ARTIST_REQUEST_GUIDANCE_JSON: ';
const userOf = (request) => request.messages.findLast((message) => message.role === 'user').content;
const lineOf = (text, prefix) => text.split('\n').filter((line) => line.startsWith(prefix));

test('a correction records the exact version it revises as an input, and the planner reads that version whole', async () => {
  const project = await freshProject();
  const base = draft(project.id, stage, 'k1', placeSized());
  assert.ok(JSON.stringify(base.content).length > pure.PLANNING_NOTE_MAX_CHARS, 'the version is too large for any note');
  const note = 'Correct the version being revised. Change only what the checks found, and keep every other part of it exactly as written:\n- The woodpile blocks the door.';
  /* The first answer is refused by the schema, so the second call is a repair: it must carry the base once too. */
  answers.push({ wrong: true }, { version: 1, ok: true });
  const before = requests.length;
  const result = await run(project.id, { key: 'k1', note, fresh: true, baseArtifactId: base.id });
  const calls = requests.slice(before);
  assert.equal(calls.length, 2, 'one written answer and one repair');

  const input = pure.planningBaseInput(base);
  assert.deepEqual(input, { ref: `source.planning-base:${base.id}`, sha: base.contentSha });
  assert.equal(result.job.baseArtifactId, base.id, 'the base is frozen on the job');
  assert.equal(result.artifact.inputs[input.ref], base.contentSha, 'recorded as an input, with that version\'s content sha');
  const expected = pure.planningInputsWithBase(pure.planningInputsWithGuidance({}, stage, 'k1', note), base);
  assert.deepEqual(result.artifact.inputs, expected);
  assert.equal(result.job.inputsSha, pure.planningInputsSha(expected));
  assert.equal(result.artifact.inputsSha, result.job.inputsSha);
  assert.equal(result.artifact.passVersion, `correction-base-test@1#${kit.PLANNER_REVISION_BINDING_VERSION}`);
  assert.equal(kit.PLANNER_REVISION_BINDING_VERSION, 'request-guidance@3');
  assert.equal(result.artifact.passVersion, registry.planningPass(stage).revisionPassVersion);
  assert.equal(result.job.passVersion, result.artifact.passVersion);
  assert.equal(result.artifact.status, 'draft', 'a correction never accepts');

  for (const call of calls) {
    assert.deepEqual(call.messages[0], { role: 'system', content: SYSTEM }, 'the system message is untouched');
    const user = userOf(call);
    assert.ok(user.startsWith(`${USER}\n\nThe following is the version being revised: version 1 of this proposal, recorded before this request and not accepted.`), user.slice(0, 300));
    const lines = lineOf(user, BASE_LINE);
    assert.equal(lines.length, 1, 'the base is bound once, a repair included');
    const bound = JSON.parse(lines[0].slice(BASE_LINE.length));
    assert.deepEqual(bound, { version: 1, sourceRef: input.ref, sha256: base.contentSha, artifactVersion: 1, content: base.content }, 'the whole recorded version, byte for byte');
    assert.ok(user.indexOf(BASE_LINE) < user.indexOf(GUIDANCE_LINE), 'the version comes before the note that points at it');
    assert.equal(JSON.parse(lineOf(user, GUIDANCE_LINE)[0].slice(GUIDANCE_LINE.length)).text, note);
  }
  const rows = cockpitDb().prepare('SELECT * FROM room_passes WHERE project_id = ? ORDER BY ts,call_index').all(project.id);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => JSON.stringify(row).includes(base.contentSha)), 'the room ledger records the prompt that bound it');

  /* History: the base resolves like guidance, so the revision is not stale on it, and the job's base cannot be rewritten. */
  const current = await sources.currentPlanningInputShas(await store.getProject(project.id));
  assert.equal(current.get(input.ref), base.contentSha);
  assert.equal(pure.planningArtifactStaleness(result.artifact, current).stale, false);
  assert.throws(() => cockpitDb().prepare('UPDATE planning_jobs SET base_artifact_id = NULL WHERE id = ?').run(result.job.id), /revision base is immutable/);
  assert.throws(() => cockpitDb().prepare('UPDATE OR REPLACE planning_jobs SET base_artifact_id = ? WHERE id = ?').run(randomUUID(), result.job.id), /revision base is immutable/);
  assert.equal(jobs.getPlanningJob(result.job.id).baseArtifactId, base.id);
});

test('an accepted version can be revised too, and its revision records that version', async () => {
  const project = await freshProject();
  const base = draft(project.id, stage, 'k2', { version: 1, words: 'An accepted place.' });
  artifacts.acceptPlanningArtifact(project.id, stage, base.id, { decidedBy: 'artist' });
  const before = requests.length;
  const result = await run(project.id, { key: 'k2', note: 'Make it colder.', fresh: true, baseArtifactId: base.id });
  const user = userOf(requests[before]);
  assert.match(user, /The following is the version being revised: version 1 of this proposal, recorded before this request\. Revise it:/);
  assert.equal(result.artifact.inputs[`source.planning-base:${base.id}`], base.contentSha);
});

test('a base from another project, stage or key, one that is not a current version, or one a stage cannot bind is refused, and nothing is queued', async () => {
  const project = await freshProject(), elsewhere = await freshProject();
  const refused = async (stageName, body, status, pattern) => {
    const response = await post(project.id, stageName, body);
    const text = await response.text();
    assert.equal(response.status, status, text);
    assert.match(JSON.parse(text).error, pattern);
  };
  const theirs = draft(elsewhere.id, stage, 'k1', { version: 1, words: 'Another project.' });
  const otherKind = draft(project.id, otherStage, 'k1', { version: 1, words: 'Another stage.' });
  const otherKey = draft(project.id, stage, 'k2', { version: 1, words: 'Another key.' });
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: theirs.id }, 422, /does not belong to this stage and key/);
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: otherKind.id }, 422, /does not belong to this stage and key/);
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: otherKey.id }, 422, /does not belong to this stage and key/);
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: randomUUID() }, 422, /does not belong to this stage and key/);
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: 7 }, 400, /baseArtifactId must name/);
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: '  ' }, 400, /baseArtifactId must name/);
  /* A rejected version, and one superseded by a later accept, are no longer current: revise the current one. */
  const rejected = draft(project.id, stage, 'k1', { version: 1, words: 'Rejected.' });
  artifacts.rejectPlanningArtifact(project.id, stage, rejected.id, { decidedBy: 'artist' });
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: rejected.id }, 409, /was rejected; revise a current version/);
  const first = draft(project.id, stage, 'k1', { version: 1, words: 'First.' }), second = draft(project.id, stage, 'k1', { version: 1, words: 'Second.' });
  artifacts.acceptPlanningArtifact(project.id, stage, first.id, { decidedBy: 'artist' });
  artifacts.acceptPlanningArtifact(project.id, stage, second.id, { decidedBy: 'artist' });
  await refused(stage, { key: 'k1', fresh: true, baseArtifactId: first.id }, 409, /was superseded; revise a current version/);
  /* A pass outside the stage kit binds no version being revised: refused, never run without it. */
  const plain = draft(project.id, plainStage, '', { version: 1 });
  await refused(plainStage, { fresh: true, baseArtifactId: plain.id }, 400, /cannot revise a recorded version/);
  assert.deepEqual(jobs.listPlanningJobs(project.id), [], 'no refused request queued anything');
  assert.deepEqual(jobs.listPlanningJobs(elsewhere.id), []);
});

test('without a base the pass, its inputs and its prompt are byte for byte request-guidance@1', async () => {
  const project = await freshProject();
  draft(project.id, stage, 'k1', placeSized());
  const note = 'Change something.';
  const before = requests.length;
  const result = await run(project.id, { key: 'k1', note, fresh: true });
  assert.equal(requests.length, before + 1);
  const guidance = pure.planningGuidanceInput(stage, 'k1', note);
  /* Exactly the request today's code sends: the stage's messages and the guidance block, nothing else. */
  assert.deepEqual(requests[before].messages, [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `${USER}\n\nThe following is this request's artist guidance for the proposal. It is separate from accepted story/design source, changes no schema or source fact, and grants no artistic or production approval.\n${GUIDANCE_LINE}${JSON.stringify({ version: 1, sourceRef: guidance.ref, sha256: guidance.sha, text: note })}` },
  ]);
  assert.equal(result.job.baseArtifactId, null);
  assert.deepEqual(result.artifact.inputs, { [guidance.ref]: guidance.sha });
  assert.equal(result.job.inputsSha, pure.planningInputsSha({ [guidance.ref]: guidance.sha }));
  assert.equal(result.artifact.passVersion, 'correction-base-test@1#request-guidance@1');
  assert.equal(result.artifact.passVersion, registry.planningPass(stage).passVersion);
  /* And with no note either: the empty input map and its historical digest. */
  const plain = await run(project.id, { key: 'k2' });
  assert.deepEqual(plain.artifact.inputs, {});
  assert.equal(plain.job.inputsSha, pure.planningSha({}));
  const inputs = { 'film.style:': 'a'.repeat(64) };
  assert.equal(pure.planningInputsWithBase(inputs, null), inputs, 'no base is the very same input map');
});

test('a paged stage shows each page only its own part of the version being revised', async () => {
  const project = await freshProject();
  const items = ['the gate', 'the path', 'the porch', 'the door'];
  const base = draft(project.id, pagedStage, 'k1', { version: 1, items });
  answers.push({ version: 1, items: items.slice(0, 2) }, { version: 1, items: items.slice(2) });
  const before = requests.length;
  const result = await run(project.id, { key: 'k1', note: 'Keep it.', fresh: true, baseArtifactId: base.id }, pagedStage);
  const calls = requests.slice(before);
  assert.equal(calls.length, 2, 'one call a page');
  calls.forEach((call, page) => {
    const user = userOf(call);
    const bound = JSON.parse(lineOf(user, BASE_LINE)[0].slice(BASE_LINE.length));
    const { first, count } = PAGES[page];
    assert.deepEqual(bound.content, { items: items.slice(first, first + count) }, `page ${page + 1} sees only its own items`);
    assert.equal(bound.part, `This page shows only items ${first} to ${first + count - 1}.`);
    assert.equal(bound.sha256, base.contentSha, 'each page names the whole recorded version it shows part of');
    assert.ok(user.includes(`recorded before this request and not accepted. Revise it:`) && user.includes(bound.part));
    for (const item of items.filter((_, at) => at < first || at >= first + count)) assert.ok(!user.includes(item), `page ${page + 1} is not shown ${item}`);
  });
  assert.deepEqual(result.artifact.content, { version: 1, items });
  assert.equal(result.artifact.inputs[`source.planning-base:${base.id}`], base.contentSha);
});

test('the stage kit refuses a base that is not the recorded one, and a recorded base it was not handed, before any planner call', async () => {
  const project = await freshProject();
  const base = draft(project.id, stage, 'k1', { version: 1, words: 'Recorded.' }), other = draft(project.id, otherStage, 'k1', { version: 1, words: 'Other stage.' });
  const input = pure.planningBaseInput(base), otherInput = pure.planningBaseInput(other);
  const context = (fields) => ({ jobId: randomUUID(), stage, projectId: project.id, project, key: 'k1', inputs: {}, note: null, readInput: () => null,
    signal: new AbortController().signal, ensurePlanner: async () => {}, ...fields });
  const before = requests.length;
  const frozen = /frozen version being revised does not match/;
  await assert.rejects(kit.runPlannerStage(definition, context({ base: { ...input, artifact: base } })), frozen, 'a base that is not recorded in the inputs');
  await assert.rejects(kit.runPlannerStage(definition, context({ inputs: { [input.ref]: input.sha } })), frozen, 'a recorded base the pass was not handed');
  await assert.rejects(kit.runPlannerStage(definition, context({ inputs: { [input.ref]: 'f'.repeat(64) }, base: { ref: input.ref, sha: 'f'.repeat(64), artifact: base } })), frozen, 'a sha the version does not have');
  await assert.rejects(kit.runPlannerStage(definition, context({ inputs: { [otherInput.ref]: otherInput.sha }, base: { ...otherInput, artifact: other } })), frozen, 'another stage\'s version');
  await assert.rejects(kit.runPlannerStage(definition, context({ key: 'k2', inputs: { [input.ref]: input.sha }, base: { ...input, artifact: base } })), frozen, 'another key\'s version');
  assert.equal(requests.length, before, 'no refused pass reached the planner');
  /* The positive control: the recorded base, handed to the pass, runs. */
  const ran = await kit.runPlannerStage(definition, context({ inputs: { [input.ref]: input.sha }, base: { ...input, artifact: base } }));
  assert.deepEqual(ran.content, { version: 1, ok: true });
  assert.equal(JSON.parse(lineOf(userOf(requests[before]), BASE_LINE)[0].slice(BASE_LINE.length)).content.words, 'Recorded.');
});

test('a job that names a base its pass cannot bind fails without running', async () => {
  const project = await freshProject();
  const plain = draft(project.id, plainStage, '', { version: 1 });
  const job = jobs.createPlanningJob({ projectId: project.id, stage: plainStage, key: '', inputsSha: pure.planningSha({}), passVersion: 'correction-base-plain@1', baseArtifactId: plain.id });
  runner.ensurePlanningRunner();
  const { job: failed } = await settled(job.id, 'failed');
  assert.match(failed.error, /cannot revise a recorded version; nothing was run/);
});

/* ---------------------------------------------------------- the shot list's pages */

function shotList() {
  const m = filmPlanFixture(), ok = (result) => { assert.equal(result.ok, true, result.error); return result.value; };
  const plan = ok(compileFilmScenePlan(sceneProposal(m), m)), unit = plan.scenes[0];
  const blocking = ok(compileFilmBlocking(blockingProposal(m), { unit, directorScenes: filmDirectorScenes(plan), material: m }));
  const shots = ok(compileFilmShotPlan(shotProposalV2(m), plan, m, blocking));
  return { m, plan, blocking, shots, content: JSON.parse(JSON.stringify({ version: 1, plan: shots, preview: { shots: [], notes: [] } })) };
}

test('a shot page sees its own slots of the list being revised, as the answer they were compiled from', () => {
  const { m, plan, blocking, shots, content } = shotList();
  assert.equal(shots.shots.length, 2);
  /* A one-page pass sees every shot, and the answer it is shown compiles back to the very list recorded. */
  const whole = filmShotsRevisionView(content, null);
  assert.equal(whole.part, null);
  assert.deepEqual(whole.content, JSON.parse(JSON.stringify({ version: 2, sceneId: shots.sceneId, shots: shots.shots.map((shot) => filmShotProposalRow(shot, 2)) })));
  const again = compileFilmShotPlan(whole.content, plan, m, blocking);
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(JSON.parse(JSON.stringify(again.value)), JSON.parse(JSON.stringify(shots)), 'kept exactly as written, the shown answer is the recorded list');
  /* A page sees only its own slots: the page's answer, kept as written, compiles as that page. */
  const window = { index: 1, count: 2, firstSlot: 1, slotCount: 1 };
  const page = filmShotsRevisionView(content, window);
  assert.deepEqual(page.content.shots.map((shot) => shot.slot), [1]);
  assert.equal(page.part, "This page writes slot 1 only, so it is shown only that shot of the list's 2 shots.");
  assert.equal(filmShotsRevisionView(content, { index: 0, count: 1, firstSlot: 0, slotCount: 2 }).part, "This page writes slots 0 to 1 only, so it is shown only those 2 of the list's 2 shots.");
  const compiled = compileFilmShotPage(page.content, plan, m, blocking, window);
  assert.equal(compiled.ok, true, compiled.error);
  /* The shot stage is wired to it: what its page sees is that page's view. */
  assert.deepEqual(filmShotsStage.revisionView(content, null, window), page);
  assert.deepEqual(filmShotsStage.revisionView(content, null, null), whole);
});

/* Four Seasons take 3, 2026-11-20: shown the list it revised, a Fix still rewrote 30 of 32 shots, renaming the furniture its checks asked it to name. */
test('the Director\'s Fix of a paged shot list keeps every shot its checks did not name exactly as revised; any other request is used as written', async () => {
  const { FILM_FIX_NOTE_HEAD } = await import('../lib/projects/planning/film-fix-note.ts');
  const { m, plan, blocking, shots, content } = shotList();
  const material = { material: m, plan, sceneId: shots.sceneId, blocking, castNames: {}, snapshot: { runSeed: 7, names: [], wardrobeReferenceSha256ByCharacter: {} } };
  const before = shots.shots.map((shot) => filmShotProposalRow(shot, 2));
  const rewritten = before.map((row) => ({ ...row, title: `${row.title} (rewritten)` }));
  const parts = [{ page: { index: 0, count: 1, firstSlot: 0, slotCount: before.length }, rows: rewritten }];
  const findings = [{ code: 'CONT-NAMED', severity: 'block', path: 'shots[1].visual.words', message: 'name it' }, { code: 'P15', severity: 'report', path: 'shots[0].visual.words', message: 'a report' }];
  const titles = (proposal) => proposal.plan.shots.map((shot) => shot.title);
  const fixed = filmShotsStage.merge(parts, material, { content, findings, guidance: `${FILM_FIX_NOTE_HEAD}\n- name it` });
  assert.deepEqual(titles(fixed), [before[0].title, `${before[1].title} (rewritten)`], 'shot 0 had only a report: kept as revised; shot 1 had a block: the new answer');
  const changed = filmShotsStage.merge(parts, material, { content, findings, guidance: 'Make shot 1 closer and shot 0 wider.' });
  assert.deepEqual(titles(changed), rewritten.map((row) => row.title), 'a typed change is not a Fix: every shot is the new answer');
  assert.deepEqual(titles(filmShotsStage.merge(parts, material, null)), rewritten.map((row) => row.title), 'nothing revised: the answer as written');
});
