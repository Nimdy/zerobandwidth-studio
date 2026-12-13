import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

// Proposed integration tests: stores are isolated and every planner request is stubbed.
// Importing the Film definition does not register it; only these tests opt in.
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "film-notes-integration-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
process.env.BRAIN_PLANNER_URL = "http://film-planner.test";
await fs.mkdir(dataDir, { recursive: true });
const previousFetch = globalThis.fetch;
const requests = [];
const spoken = '  Stay here.\r\nStay with me. 🛰  ';
const ordinaryOutline = 'Zero and Bandwidth enter a forgotten industrial corridor. They discover a sealed steel door. Bandwidth finds an active control panel and operates it while Zero watches the locking mechanism. The control activates, the lock disengages, and the door opens. They enter the newly revealed chamber and discover that the machinery inside is still alive.';
function quoteAt(text, start, length) {
  const quote = text.slice(start, start + length);
  let occurrence = 0, at = text.indexOf(quote);
  while (at >= 0 && at < start) { occurrence++; at = text.indexOf(quote, at + 1); }
  assert.equal(at, start);
  return { text: quote, occurrence };
}
function answerPage(page) {
  if (page.text === ordinaryOutline) return { version: 3, pageId: page.pageId,
    headings: [], narratives: ['L1'], dialogue: [], durations: [], ambiguities: [] };
  const headings = [...page.text.matchAll(/^SCENE \d+[^\r\n]*/gm)].map((m) => quoteAt(page.text, m.index, m[0].length));
  const dialogue = [];
  const at = page.text.indexOf(spoken);
  if (at >= 0) {
    const speakerAt = page.text.lastIndexOf('ZERO:', at);
    dialogue.push({ speaker: quoteAt(page.text, speakerAt, 5), spoken: quoteAt(page.text, at, spoken.length) });
  }
  return { version: 1, pageId: page.pageId, headings, dialogue, durations: [], ambiguities: [] };
}
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.origin !== process.env.BRAIN_PLANNER_URL) throw new Error(`Unstubbed HTTP forbidden: ${u}`);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/film-test.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== '/v1/chat/completions') throw new Error(`Unexpected planner path: ${u.pathname}`);
  const user = body.messages.find((message) => message.role === 'user').content;
  const line = user.split('\n').find((line) => line.startsWith('SOURCE_PAGE_JSON: '));
  assert.ok(line, 'the exact source page is present in the request');
  const page = JSON.parse(line.slice('SOURCE_PAGE_JSON: '.length));
  requests.push({ body, page });
  const content = JSON.stringify(answerPage(page));
  const stream = [
    { choices: [{ delta: { content }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ].map((row) => `data: ${JSON.stringify(row)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
};
const store = await import('@/lib/projects/store');
const { cockpitDb } = await import('@/lib/server/sqlite');
const registry = await import('@/lib/projects/planning/registry');
const routes = await import('@/lib/projects/planning/planning-route-server');
const artifacts = await import('@/lib/projects/planning/artifact-store');
const jobs = await import('@/lib/projects/planning/job-store');
const runner = await import('@/lib/projects/planning/runner');
const { planningInputsSha, planningArtifactStaleness } = await import('@/lib/projects/planning/staleness');
const { FILM_SOURCE_REFS, FILM_ARTIFACT_KINDS } = await import('@/lib/projects/planning/film-types');
const pure = await import('@/lib/projects/planning/film-sources');
const source = await import('@/lib/projects/planning/film-sources-server');
const { planningSourceShas } = await import('@/lib/projects/planning/sources-server');
const { PLANNING_SOURCE_REFS, planningWordsDigest, planningDigestSha } = await import('@/lib/projects/planning/sources');
const notes = await import('@/lib/projects/planning/film-notes');
const stage = await import('@/lib/projects/planning/stages/film-notes');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const unregister = [];
after(async () => {
  runner.abandonPlanningRunnerForTests();
  unregister.forEach((off) => off());
  globalThis.fetch = previousFetch;
  await fs.rm(sandbox, { recursive: true, force: true });
});
async function project(patch = {}) {
  const value = await store.createProject({ name: `Film ${randomUUID().slice(0, 8)}`, kind: 'visual', fps: 24 });
  await store.updateProject(value.id, { treatment: 'SCENE 1 — DOOR\r\nA door waits.\r\n', brief: '', ...patch });
  return store.getProject(value.id);
}
function context(project, inputs = Object.fromEntries(source.filmPlanningSourceShas(project)), readInput = () => null) {
  return { jobId: randomUUID(), stage: 'film-notes', projectId: project.id, project, key: '', inputs, readInput,
    signal: new AbortController().signal, ensurePlanner: async () => {} };
}
function reading(project) {
  const words = pure.filmWordsSource(project);
  return notes.mergeFilmNotesPages(notes.filmNotesPages(words).map((page) => notes.parseFilmNotesPage(answerPage(page), page, words)), words, notes.FILM_NOTES_PAGE_CHARS);
}
function draft(project, content = reading(project)) {
  return artifacts.createPlanningDraft({ projectId: project.id, kind: FILM_ARTIFACT_KINDS.notes, key: '', schemaVersion: 1,
    passVersion: 'film-notes@1', origin: 'brain', inputs: { [FILM_SOURCE_REFS.words]: pure.filmWordsSourceSha256(content.notes.source) }, content });
}

test('boot registers the complete Film path and existing stages keep their IDs', () => {
  assert.ok(registry.planningPass('film-notes'));
  assert.ok(registry.planningPass('song-notes'));
  assert.ok(registry.planningPass('look'));
  unregister.push(stage.registerFilmNotesStage());
  assert.equal(registry.planningPass('film-notes').kind, 'film.notes');
});

test('raw words and clock/target stale independently without changing the old word digest', async () => {
  const film = await project({ treatment: ' SCENE 1\r\nWords. ', targetDurationSeconds: 20.5 });
  const original = source.filmPlanningSourceShas(film);
  const changedClock = source.filmPlanningSourceShas({ ...film, fps: 25, targetDurationSeconds: 20.75 });
  assert.equal(original.get(FILM_SOURCE_REFS.words), changedClock.get(FILM_SOURCE_REFS.words));
  assert.notEqual(original.get(FILM_SOURCE_REFS.clock), changedClock.get(FILM_SOURCE_REFS.clock));
  const changedWords = source.filmPlanningSourceShas({ ...film, treatment: film.treatment + ' ' });
  assert.notEqual(original.get(FILM_SOURCE_REFS.words), changedWords.get(FILM_SOURCE_REFS.words));
  assert.equal(original.get(FILM_SOURCE_REFS.clock), changedWords.get(FILM_SOURCE_REFS.clock));
  const all = await planningSourceShas(film);
  assert.equal(all.get(PLANNING_SOURCE_REFS.words), planningDigestSha(planningWordsDigest(film)));
  assert.equal(all.has(PLANNING_SOURCE_REFS.song), false);
  assert.equal(source.filmPlanningSourceShas({ ...film, kind: 'music-video' }).size, 0);
  const invalidClock = source.filmPlanningSourceShas({ ...film, fps: 23.976 });
  assert.equal(invalidClock.get(FILM_SOURCE_REFS.words), original.get(FILM_SOURCE_REFS.words));
  assert.equal(invalidClock.has(FILM_SOURCE_REFS.clock), false);
  const saved = draft(film);
  assert.equal(planningArtifactStaleness(saved, changedClock).stale, false);
  assert.equal(planningArtifactStaleness(saved, changedWords).stale, true);
});

test('recorded readers refuse changed text, changed timing and relabelled accepted notes', async () => {
  const film = await project();
  const ctx = context(film);
  assert.equal(source.recordedFilmWords(ctx).treatment, film.treatment);
  assert.equal(source.recordedFilmClock(ctx).fps, film.fps);
  assert.throws(() => source.recordedFilmWords({ ...ctx, project: { ...film, treatment: film.treatment + ' ' } }), /changed after/);
  assert.throws(() => source.recordedFilmClock({ ...ctx, project: { ...film, targetDurationSeconds: 31 } }), /changed after/);
  const saved = draft(film), ref = `${FILM_ARTIFACT_KINDS.notes}:`;
  const acceptedContext = context(film, { ...ctx.inputs, [ref]: saved.contentSha }, () => saved);
  assert.equal(source.recordedFilmNotes(acceptedContext).notes.sourceSha256, saved.content.notes.sourceSha256);
  assert.throws(() => source.recordedFilmNotes({ ...acceptedContext, readInput: () => ({ ...saved, contentSha: 'f'.repeat(64) }) }), /exact accepted/);
  const changed = { ...film, treatment: film.treatment + ' ' };
  const rebound = context(changed, { ...Object.fromEntries(source.filmPlanningSourceShas(changed)), [ref]: saved.contentSha }, () => saved);
  assert.throws(() => source.recordedFilmNotes(rebound), /earlier treatment/);
});

test('real planner stage reads every page and preserves exact dialogue, raw text and visible ambiguities', async () => {
  const treatment = `SCENE 1 — SIGNAL\r\nZERO:${spoken}\r\n` + Array.from({ length: 80 }, (_, i) => `SCENE ${i + 2} — HALL\r\nThe lamp waits beside a shut door. Nothing answers along the corridor.\r\n`).join('');
  const film = await project({ treatment, brief: 'Unassigned brief text remains visible.\r\n' });
  const words = pure.filmWordsSource(film), expected = notes.filmNotesPages(words);
  assert.ok(expected.length > 2);
  const before = requests.length;
  let ensured = 0;
  const result = await runPlannerStage(stage.filmNotesStageDefinition, { ...context(film), ensurePlanner: async () => { ensured++; } });
  const got = notes.parseFilmNotesReading(result.content);
  assert.equal(ensured, 1);
  assert.deepEqual(requests.slice(before).map((row) => row.page), expected);
  assert.deepEqual(got.notes.source, words);
  assert.deepEqual(got.coverage.pages, expected);
  const lines = got.notes.scenes.flatMap((scene) => scene.dialogue);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].text, spoken);
  assert.equal(lines[0].speakerText, 'ZERO:');
  assert.equal(lines[0].characterId, null, 'a cue does not bind a library identity');
  assert.ok(got.notes.ambiguities.some((item) => item.code === 'unassigned-source'));
  assert.ok(result.findings.some((item) => item.code === 'FILM-DURATION-UNRESOLVED'));
  assert.deepEqual(Object.keys(await stage.filmNotesStageDefinition.inputs(film, '')), [FILM_SOURCE_REFS.words]);
  assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM cockpit_jobs').get().n, 0);
});

test('single-page stage finalizes a reading and an edited draft cannot be rebound to changed words', async () => {
  const film = await project({ treatment: `SCENE 1 — SIGNAL\r\nZERO:${spoken}\r\n` });
  const before = requests.length;
  const result = await runPlannerStage(stage.filmNotesStageDefinition, context(film));
  const got = notes.parseFilmNotesReading(result.content);
  assert.equal(requests.length - before, 1);
  assert.equal(got.coverage.pages.length, 1);
  assert.equal(got.notes.scenes[0].dialogue[0].text, spoken);
  assert.equal(artifacts.listPlanningArtifactVersions(film.id, 'film.notes', '').length, 0, 'the stage proposes content without implicitly saving or accepting it');
  await store.updateProject(film.id, { treatment: film.treatment + 'Changed.' });
  await assert.rejects(routes.savePlanningArtistEdit(film.id, 'film-notes', { key: '', content: got }), (error) => error.status === 422);
  assert.equal(artifacts.listPlanningArtifactVersions(film.id, 'film.notes', '').length, 0);
});

test('the real Film notes stage reads an ordinary outline as a cited unheaded story without accepting it', async () => {
  const film = await project({ treatment: '', brief: ordinaryOutline });
  const before = requests.length;
  let ensured = 0;
  const result = await runPlannerStage(stage.filmNotesStageDefinition, { ...context(film), ensurePlanner: async () => { ensured++; } });
  const reading = notes.parseFilmNotesReading(result.content);
  assert.equal(ensured, 1);
  assert.equal(requests.length - before, 1);
  assert.equal(requests.at(-1).page.text, ordinaryOutline);
  assert.equal(reading.notes.scenes.length, 1);
  assert.equal(reading.notes.scenes[0].heading, null);
  assert.equal(pure.filmSpanText(reading.notes.source, reading.notes.scenes[0].source), ordinaryOutline);
  assert.equal(reading.notes.source.brief, ordinaryOutline);
  assert.equal(reading.notes.sourceSha256, pure.filmWordsSourceSha256(pure.filmWordsSource(film)));
  assert.equal(reading.notes.scenes[0].duration, null);
  assert.deepEqual(reading.notes.scenes[0].dialogue, []);
  assert.ok(result.findings.some(finding => finding.code === 'FILM-SCENE-HEADING-UNRESOLVED'));
  assert.ok(result.findings.some(finding => finding.code === 'FILM-DURATION-UNRESOLVED'));
  assert.equal(stage.filmNotesStageDefinition.passVersion, 'film-notes@4');
  assert.equal(artifacts.listPlanningArtifactVersions(film.id, 'film.notes', '').length, 0,
    'the existing stage proposes the interpretation; generation grants no acceptance');
  assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM cockpit_jobs').get().n, 0);
});

test('inactive Film stage refuses new runs but keeps exact accepted source history visible', async () => {
  const music = await store.createProject({ name: `Music ${randomUUID()}` });
  assert.equal((await routes.readPlanningStageTable(music.id)).body.stages.some((row) => row.stage === 'film-notes'), false);
  await assert.rejects(routes.queuePlanningRun(music.id, 'film-notes', {}), (error) => error.status === 409);
  assert.equal(jobs.listPlanningJobs(music.id).length, 0);
  const film = await project();
  const saved = draft(film);
  await routes.acceptPlanningStageArtifact(film.id, 'film-notes', { artifactId: saved.id });
  await store.updateProject(film.id, { kind: 'music-video' });
  const row = (await routes.readPlanningStageTable(film.id)).body.stages.find((entry) => entry.stage === 'film-notes');
  assert.equal(row.applicable, false);
  assert.equal(row.keys[0].orphaned, true);
  const version = (await routes.readPlanningStage(film.id, 'film-notes', '')).body.versions.find((entry) => entry.id === saved.id);
  assert.deepEqual(version.content, saved.content);
  assert.equal(version.stale, true);
  await assert.rejects(routes.acceptPlanningStageArtifact(film.id, 'film-notes', { artifactId: saved.id }), (error) => error.status === 409);
  assert.equal(artifacts.getPlanningArtifact(saved.id).contentSha, saved.contentSha);
  await assert.rejects(routes.queuePlanningRun(film.id, 'film-notes', {}), (error) => error.status === 409);
});

test('applicability does not rewrite or refuse an already durable stage job', async () => {
  const film = await project();
  let ran = false;
  unregister.push(registry.registerPlanningPass('film-test.historical', {
    kind: 'film-test.historical', passVersion: 'historical@1', appliesTo: () => false,
    inputs: () => ({}), run: async (ctx) => { ran = true; assert.equal(ctx.stage, 'film-test.historical'); return { content: { originalStage: ctx.stage } }; },
  }));
  const queued = jobs.createPlanningJob({ projectId: film.id, stage: 'film-test.historical', key: '', passVersion: 'historical@1', inputsSha: planningInputsSha({}) });
  runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5000, maxAttempts: 3 });
  const deadline = Date.now() + 5000;
  let settled;
  do {
    settled = jobs.getPlanningJob(queued.id);
    if (!['queued', 'running'].includes(settled.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  } while (Date.now() < deadline);
  assert.equal(settled.status, 'done', settled.error ?? 'job did not settle');
  assert.equal(ran, true);
  assert.equal(settled.stage, 'film-test.historical');
  assert.equal(settled.passVersion, 'historical@1');
  assert.equal(artifacts.getPlanningArtifact(settled.artifactId).kind, 'film-test.historical');
});
