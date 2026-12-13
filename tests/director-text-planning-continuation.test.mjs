import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import * as store from '@/lib/projects/store';
import * as artifacts from '@/lib/projects/planning/artifact-store';
import { filmWordsSource } from '@/lib/projects/planning/film-sources';
import { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages } from '@/lib/projects/planning/film-notes';
import { filmLookFixture, filmStyleFixture } from './film-design-fixture.mjs';
import { parseFilmLookV1 } from '@/lib/projects/planning/film-look-types';
import { filmLookStageDefinition } from '@/lib/projects/planning/stages/film-look';
import { filmStyleStage } from '@/lib/projects/planning/stages/film-design';
import { continueFilmPlanningAfterStyle, readDirectorConversation, executeDirectorPlanningCommand } from '@/lib/director/project-conversation-server';
import { acceptPlanningStageArtifact } from '@/lib/projects/planning/planning-route-server';
import { cockpitDb } from '@/lib/server/sqlite';

// Acceptance, stage readiness, persisted artifacts and style projection are the
// real isolated owners. Only the next model/queue operation is replaced: it
// records its input and returns a synthetic unaccepted proposal, never a model.
async function fixture(t) {
  const network = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    if (['http://127.0.0.1:8188/models', 'http://127.0.0.1:8188/system_stats'].includes(String(url))) {
      assert.equal(init.method ?? 'GET', 'GET', 'mandatory inventory retrieval cannot submit work');
      return new Response('Fixture inventory unavailable', { status: 503 });
    }
    network.push(String(url)); throw new Error('This CPU continuation fixture must not contact a service.');
  });
  const created = await store.createProject({ name: `Continuation ${randomUUID()}`, kind: 'visual', castPolicy: 'ensemble', directorCastsLibrary: false });
  await store.updateProject(created.id, { treatment: 'Two couriers wait in a concrete hall beside a closed steel door.', brief: '' });
  const project = await store.getProject(created.id), source = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(source).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ['L1'], dialogue: [], durations: [], ambiguities: [] }, page, source)), source);
  const draft = (kind, content, inputs, passVersion = 'test-continuation') => artifacts.createPlanningDraft({ projectId: project.id,
    kind, key: '', schemaVersion: 1, passVersion, origin: 'brain', inputs, content });
  const notes = draft('film.notes', reading, { 'source.film-words:': reading.notes.sourceSha256 });
  const calls = [];
  let proposed = null;
  const current = async () => store.getProject(project.id);
  const snapshot = async () => readDirectorConversation(await current());
  const lookContent = () => {
    const raw = filmLookFixture(reading.notes.scenes[0].id);
    for (const pitch of raw.pitches) {
      pitch.cast = [{ needs: 'a woman courier', why: 'She carries the message.' }, { needs: 'a man courier', why: 'He carries the case.' }];
      pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, presence: 'anonymous', characterId: null, words: 'Two couriers stand beside a closed steel door.' }));
    }
    const parsed = parseFilmLookV1(raw); assert.equal(parsed.ok, true, parsed.error); return parsed.value;
  };
  const next = async (projectId, stage, input) => {
    calls.push({ projectId, stage, input });
    assert.equal(projectId, project.id); assert.equal(input.key, '');
    const latest = await current();
    if (stage === 'film-look') proposed = draft('film.look', lookContent(), await filmLookStageDefinition.inputs(latest, ''));
    else if (stage === 'film-design-style') {
      const style = filmStyleFixture(); style.pieceRules.maxPeoplePerShot = 2;
      proposed = draft('film.design.style', style, await filmStyleStage.inputs(latest, ''));
    } else throw new Error(`Unexpected downstream planning call: ${stage}`);
    return { body: { planningJobId: `synthetic-next-${stage}` } };
  };
  const execute = async (kind, extra = {}, correct = next) => {
    const state = await snapshot();
    return executeDirectorPlanningCommand(project.id, state, { kind, binding: state.question.binding, ...extra }, { correct });
  };
  const acceptNotes = () => execute('accept-notes');
  const makeLook = async () => draft('film.look', lookContent(), await filmLookStageDefinition.inputs(await current(), ''));
  return { project, notes, calls, network, current, snapshot, draft, makeLook, execute, acceptNotes, proposal: () => proposed };
}

test('accepting Notes with the explicit continuation flag queues Film Pitches from that real accepted version and leaves its result unaccepted', async t => {
  const f = await fixture(t), before = await f.current();
  const result = await f.execute('accept-notes', { continueTextPlanning: true });
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.notes', '').id, f.notes.id);
  assert.deepEqual(f.calls, [{ projectId: f.project.id, stage: 'film-look', input: { key: '', note: null } }]);
  assert.equal(result.continuation.status, 'queued'); assert.equal(result.continuation.stage, 'film-look');
  const proposal = f.proposal(); assert.equal(proposal.status, 'draft'); assert.equal(proposal.content.chosen, null);
  assert.equal(proposal.inputs['film.notes:'], artifacts.getPlanningArtifact(f.notes.id).contentSha);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', ''), null);
  assert.deepEqual(await f.current(), before, 'text continuation creates no Board, Shot or media');
  assert.deepEqual(f.network, []);
});

test('choosing a Film pitch with the explicit continuation flag queues the style draft against the chosen accepted direction without accepting style', async t => {
  const f = await fixture(t); await f.acceptNotes(); const original = await f.makeLook(), before = await f.current();
  const result = await f.execute('choose-pitch', { choice: 'C', continueTextPlanning: true });
  const look = artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', '');
  assert.equal(look.content.chosen, 'C'); assert.deepEqual(artifacts.getPlanningArtifact(original.id).content, original.content, 'original unchosen proposal is preserved');
  assert.deepEqual(f.calls, [{ projectId: f.project.id, stage: 'film-design-style', input: { key: '', note: null } }]);
  assert.equal(result.continuation.stage, 'film-design-style'); assert.equal(result.continuation.status, 'queued');
  const style = f.proposal(); assert.equal(style.status, 'draft'); assert.equal(style.inputs['film.look:'], look.contentSha);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.design.style', ''), null);
  assert.deepEqual(await f.current(), before); assert.deepEqual(f.network, []);
});

test('omitted or false continuation flags never queue a new pass when accepting Notes or choosing a direction', async t => {
  for (const flag of [undefined, false]) {
    const f = await fixture(t), extra = flag === undefined ? {} : { continueTextPlanning: flag };
    const notes = await f.execute('accept-notes', extra); assert.equal(notes.continuation, undefined); assert.equal(f.calls.length, 0);
    await f.makeLook();
    const choice = await f.execute('choose-pitch', { choice: 'A', ...extra }); assert.equal(choice.continuation, undefined);
    assert.equal(f.calls.length, 0); assert.equal(artifacts.listPlanningArtifactVersions(f.project.id, 'film.design.style', '').length, 0);
    assert.deepEqual(f.network, []);
  }
});

test('piece-only missing cast stops style continuation before any presence Planner call while retaining the real accepted style and source', async t => {
  const f = await fixture(t); await f.acceptNotes(); await f.makeLook();
  await f.execute('choose-pitch', { choice: 'B', continueTextPlanning: true });
  const source = await f.current(), callsBefore = f.calls.length;
  /* The style is settled with the look, never asked about: its accept and the hand-off after it are the planning owner's own. */
  assert.equal((await f.snapshot()).question, null, 'a style draft asks the artist nothing');
  await acceptPlanningStageArtifact(f.project.id, 'film-design-style', { artifactId: f.proposal().id });
  const result = { continuation: await continueFilmPlanningAfterStyle(f.project.id, { correct: async () => assert.fail('the cast is never queued') }) };
  assert.equal(result.continuation.status, 'waiting'); assert.equal(result.continuation.stage, 'film-design-presence');
  assert.match(result.continuation.reason, /Develop and review the new character and location references/);
  assert.equal(f.calls.length, callsBefore, 'the presence queue adapter was never called');
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.design.style', '').status, 'accepted');
  assert.equal(artifacts.listPlanningArtifactVersions(f.project.id, 'film.design.presence', '').length, 0);
  const after = await f.current(); assert.equal(after.treatment, source.treatment); assert.equal(after.directorCastsLibrary, false);
  assert.equal(after.shots.length, 0); assert.ok(after.storyboardBoard?.styleContract, 'the existing real style projection completed before the missing-asset stop');
  assert.equal(cockpitDb().prepare('SELECT count(*) AS n FROM cockpit_jobs WHERE project_id = ?').get(f.project.id).n, 0);
  assert.deepEqual(f.network, []);
});

test('a queued keyed pass is named the way the planning table names its key, never by its raw key (take 2: "Film blocking · scene-8a9fd885…-1")', async t => {
  const f = await fixture(t);
  const table = async () => ({ body: { stages: [
    { stage: 'film-notes', order: 10, keyed: false, keys: [{ key: '', status: 'accepted', acceptedId: f.notes.id, draftIds: [], jobs: [] }] },
    { stage: 'film-blocking', order: 160, keyed: true, keys: [{ key: 'scene-0123abcd-1', label: 'Scene 1', status: 'ready', draftIds: [], jobs: [] }] },
  ] } });
  const state = await f.snapshot();
  const result = await executeDirectorPlanningCommand(f.project.id, state, { kind: 'accept-notes', binding: state.question.binding, continueTextPlanning: true },
    { correct: async (projectId, stage, input) => { f.calls.push({ stage, input }); return { body: { planningJobId: 'synthetic' } }; }, table });
  assert.deepEqual(f.calls, [{ stage: 'film-blocking', input: { key: 'scene-0123abcd-1', note: null } }]);
  assert.equal(result.continuation.label, 'Scene 1');
  assert.match(result.text, /I queued Film blocking · Scene 1 for your review/);
  assert.doesNotMatch(result.text, /scene-0123abcd/);
});
