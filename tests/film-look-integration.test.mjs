import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { filmLookFixture } from './film-design-fixture.mjs';

// Proposed DB/stage/route tests only. Every fetch is local to the deterministic planner stub.
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'film-look-integration-'));
const data = path.join(sandbox, 'data');
process.env.ZB_TEST_PROJECT_DATA_DIR = data; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = data;
process.env.COCKPIT_DB_PATH = path.join(data, 'cockpit.db'); process.env.BRAIN_PLANNER_URL = 'http://film-look.test';
await fs.mkdir(data, { recursive: true });
const previousFetch = globalThis.fetch, calls = [];
let characterId;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw new Error(`Unstubbed HTTP forbidden: ${u}`);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/film-look-fixture.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== '/v1/chat/completions') throw new Error(`Unexpected planner path: ${u}`);
  const user = body.messages.find((entry) => entry.role === 'user').content;
  const line = user.split('\n').find((line) => line.startsWith('RECORDED_FILM_NOTES_JSON: '));
  const notes = JSON.parse(line.slice('RECORDED_FILM_NOTES_JSON: '.length));
  const answer = filmLookFixture(notes.notes.scenes[0].id); answer.chosen = 'C';
  for (const pitch of answer.pitches) { pitch.idea += ` Choice ${pitch.letter} proposes its own view.`; pitch.cast[0].characterId = characterId; pitch.keyFrames[0].characterId = characterId; }
  calls.push({ body, notes, answer });
  const stream = [{ choices: [{ delta: { content: JSON.stringify(answer) }, finish_reason: null }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }].map((row) => `data: ${JSON.stringify(row)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
};
const store = await import('@/lib/projects/store');
const characters = await import('@/lib/projects/character-store');
const registry = await import('@/lib/projects/planning/registry');
const routes = await import('@/lib/projects/planning/planning-route-server');
const artifacts = await import('@/lib/projects/planning/artifact-store');
const sources = await import('@/lib/projects/planning/sources-server');
const words = await import('@/lib/projects/planning/film-sources');
const pages = await import('@/lib/projects/planning/film-notes');
const { FILM_ARTIFACT_KINDS, FILM_SOURCE_REFS } = await import('@/lib/projects/planning/film-types');
const { planningSha } = await import('@/lib/projects/planning/staleness');
const { filmLookStageDefinition: definition, registerFilmLookStage } = await import('@/lib/projects/planning/stages/film-look');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
assert.ok(registry.planningPass('film-look'), 'boot explicitly registers the complete Film path');
const unregister = registerFilmLookStage();
const actor = await characters.createCharacter({ name: 'Fixture Actor', description: '' }); characterId = actor.id;
await characters.updateCharacter(actor.id, { castForm: { embodiment: 'human', form: 'a man', pronoun: 'he' } });
after(async () => { unregister(); globalThis.fetch = previousFetch; await fs.rm(sandbox, { recursive: true, force: true }); });
async function fixture() {
  const created = await store.createProject({ name: `Film Look ${randomUUID()}`, kind: 'visual', castPolicy: 'single' });
  await store.updateProject(created.id, { treatment: 'SCENE 1\r\nSPEAKER:  Stay here.\r\n', brief: '' });
  const project = await store.getProject(created.id), raw = words.filmWordsSource(project), page = pages.filmNotesPages(raw)[0];
  const notes = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 1, pageId: page.pageId,
    headings: [{ text: 'SCENE 1', occurrence: 0 }], dialogue: [{ speaker: { text: 'SPEAKER:', occurrence: 0 }, spoken: { text: '  Stay here.', occurrence: 0 } }], durations: [], ambiguities: [] }, page, raw)], raw);
  const note = artifacts.createPlanningDraft({ projectId: project.id, kind: FILM_ARTIFACT_KINDS.notes, key: '', schemaVersion: 1, passVersion: 'film-notes@1', origin: 'brain', inputs: { [FILM_SOURCE_REFS.words]: notes.notes.sourceSha256 }, content: notes });
  artifacts.acceptPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.notes, note.id, { decidedBy: 'fixture-artist' });
  const inputs = await definition.inputs(project, '');
  const context = { projectId: project.id, project, stage: 'film-look', key: '', jobId: randomUUID(), inputs,
    readInput: (ref) => ref === 'film.notes:' ? artifacts.getPlanningArtifact(note.id) : null,
    signal: new AbortController().signal, ensurePlanner: async () => {} };
  return { project, notes, note, inputs, context };
}
async function draft(f) {
  const result = await runPlannerStage(definition, f.context);
  assert.equal(result.content.chosen, null, 'the model chose C but has no choice authority');
  assert.equal(artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', '').length, 0, 'planner execution does not save/accept itself');
  return artifacts.createPlanningDraft({ projectId: f.project.id, kind: 'film.look', key: '', schemaVersion: 1, passVersion: 'film-look@1', origin: 'brain', inputs: f.inputs, ...result });
}
test('real Film Look pass records source/library refs and waits for explicit A/B/C acceptance', async () => {
  const f = await fixture(), before = planningSha(f.notes), artifact = await draft(f);
  assert.equal(Object.hasOwn(f.inputs, 'source.song:'), false); assert.equal(definition.project, undefined);
  assert.equal(calls.at(-1).answer.chosen, 'C'); assert.equal(calls.at(-1).notes.notes.sourceSha256, f.notes.notes.sourceSha256);
  assert.equal(planningSha(f.notes), before); assert.equal(f.notes.notes.scenes[0].dialogue[0].text, '  Stay here.');
  await assert.rejects(routes.acceptPlanningStageArtifact(f.project.id, 'film-look', { artifactId: artifact.id, acknowledge: 'Isolate the missing-choice check.' }), (error) => error.status === 400);
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, 'film-look', { artifactId: artifact.id, choice: 'B', acknowledge: 'Fixture artist reviewed this proposal.' });
  assert.equal(accepted.body.artifact.content.chosen, 'B'); assert.deepEqual(accepted.body.artifact.content.pitches, artifact.content.pitches);
  assert.deepEqual(accepted.body.artifact.inputs, artifact.inputs); assert.equal(artifacts.getPlanningArtifact(artifact.id).content.chosen, null);
  assert.deepEqual(accepted.body.projection, { status: 'none' });
});
test('stale notes cannot be rebound by a new artist Film Look edit', async () => {
  const f = await fixture(), artifact = await draft(f);
  await store.updateProject(f.project.id, { treatment: f.project.treatment + 'Changed words.' });
  await assert.rejects(routes.savePlanningArtistEdit(f.project.id, 'film-look', { key: '', content: { ...artifact.content, chosen: 'A' } }), (error) => error.status === 422);
  assert.equal(artifacts.getPlanningArtifact(artifact.id).contentSha, artifact.contentSha);
});
test('a chosen Film cast mismatch cannot be acknowledged through the generic choice route', async () => {
  const f = await fixture(), artifact = await draft(f), content = structuredClone(artifact.content);
  content.pitches[0].medium = { family: 'drawn', phrase: 'ink drawing' };
  const bad = artifacts.createPlanningDraft({ projectId: f.project.id, kind: 'film.look', key: '', schemaVersion: 1, passVersion: 'film-look@1', origin: 'brain', inputs: f.inputs, content });
  await assert.rejects(routes.acceptPlanningStageArtifact(f.project.id, 'film-look', { artifactId: bad.id, choice: 'A', acknowledge: 'Cannot bypass cast authority.' }), (error) => error.status === 409);
});
