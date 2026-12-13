import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, store, characters, artifacts } from './film-projection-writer-fixture.mjs';

const routes = await import('@/lib/projects/planning/planning-route-server');
const route = await import('@/app/api/projects/[projectId]/planning/[stage]/route');
const registry = await import('@/lib/projects/planning/registry');
const { filmLookStageDefinition } = await import('@/lib/projects/planning/stages/film-look');
const { parseFilmLookV1 } = await import('@/lib/projects/planning/film-look-types');
const { createFilmAmbiguity } = await import('@/lib/projects/planning/film-sources');
const { storyboardConceptSourceSnapshot, storyboardConceptSourceSha256 } = await import('@/lib/projects/storyboard-concept-contract');
const { cockpitDb } = await import('@/lib/server/sqlite');

// These are synthetic fixture pictures, adopted through the real store. No
// renderer, model, external service or production data is involved.
const FRAME_WORDS = [
  'A man approaches the closed steel door.',
  'A man examines the recessed control panel.',
  'The steel bolt rests in its metal housing.',
  'The steel door opens into the hall.',
  'A man enters the concrete hall.',
  'A man watches the turning machinery.',
];
const EDITED_WORDS = [
  '  A man presses the recessed control panel with his right index finger.  ',
  '  The steel bolt retracts into its metal housing.\r\n',
  '  A man watches the turning brass wheel beside the ceiling lamp.  ',
];

async function currentFixture() {
  const f = await fixture();
  const current = artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', '');
  const content = structuredClone(current.content);
  content.chosen = null;
  const pitch = content.pitches[2];
  pitch.keyFrames = FRAME_WORDS.map((words, index) => ({
    ...pitch.keyFrames[0], title: `Fixture C${index + 1}`, words,
    ...(index === 2 || index === 3 ? { presence: 'none', characterId: null } : {}),
  }));
  assert.equal(parseFilmLookV1(content).ok, true);
  const inputs = await filmLookStageDefinition.inputs(await store.getProject(f.project.id), '');
  const history = [];
  for (let version = 2; version <= 5; version++) {
    history.push(artifacts.createPlanningDraft({
      projectId: f.project.id, kind: 'film.look', key: '', schemaVersion: 1,
      passVersion: 'film-look@4', origin: 'brain', inputs, content,
    }));
  }
  assert.equal(history.at(-1).version, 5);
  return { ...f, base: history.at(-1), history, acceptedLook: current };
}

function edited(f) {
  const content = structuredClone(f.base.content);
  for (const [index, words] of [[1, EDITED_WORDS[0]], [2, EDITED_WORDS[1]], [5, EDITED_WORDS[2]]]) {
    content.pitches[2].keyFrames[index].words = words;
  }
  return content;
}

const bodyFor = (f, override = {}) => ({ key: '', mode: 'draft', baseArtifactId: f.base.id, content: edited(f), ...override });

async function put(f, body, stage = 'film-look') {
  const response = await route.PUT(new Request('http://film.test/api', {
    method: 'PUT', body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId: f.project.id, stage }) });
  return { status: response.status, body: await response.json() };
}

function jobsAndRooms() {
  const db = cockpitDb();
  return Object.fromEntries(['planning_jobs', 'cockpit_jobs', 'room_passes', 'generation_receipt_events']
    .map(table => [table, Number(db.prepare(`SELECT count(*) AS count FROM ${table}`).get().count)]));
}

async function snapshot(f) {
  return {
    project: await store.getProject(f.project.id),
    versions: artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', ''),
    accepted: artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', ''),
    work: jobsAndRooms(),
  };
}

function noNetwork(t) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async input => {
    calls.push(String(input));
    throw new Error('A draft edit must not contact a model, renderer or service.');
  });
  return calls;
}

test('the real Film Look PUT appends an exact unlocked artist draft without acceptance, projection, building or execution', async t => {
  const f = await currentFixture(), before = await snapshot(f), network = noNetwork(t);
  const original = registry.planningPass('film-look');
  let projections = 0;
  registry.registerPlanningPass('film-look', { ...original, project: async () => { projections++; } });
  t.after(() => registry.registerPlanningPass('film-look', original));

  const content = edited(f), response = await put(f, bodyFor(f, { content }));
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const saved = response.body.artifact;
  assert.equal(saved.version, 6);
  assert.notEqual(saved.id, f.base.id);
  assert.equal(saved.status, 'draft');
  assert.equal(saved.origin, 'artist-edit');
  assert.equal(saved.locked, false);
  assert.equal(saved.content.chosen, null);
  assert.deepEqual(saved.content, content, 'artist prose and whitespace are not repainted');
  assert.deepEqual(saved.inputs, f.base.inputs);
  for (const field of ['decidedBy', 'decisionId', 'decidedAt', 'model', 'roomPassId', 'planningJobId']) {
    assert.equal(saved[field], null, field);
  }
  assert.equal(projections, 0, 'the registered projection is never called');
  assert.deepEqual(artifacts.getPlanningArtifact(f.base.id), f.base);
  assert.deepEqual(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', ''), before.accepted);
  assert.deepEqual(await store.getProject(f.project.id), before.project, 'no board, shot, media, build or project changes');
  assert.deepEqual(jobsAndRooms(), before.work);
  assert.deepEqual(network, []);
  const read = await route.GET(new Request('http://film.test/api?key='), {
    params: Promise.resolve({ projectId: f.project.id, stage: 'film-look' }),
  });
  const versions = (await read.json()).versions;
  assert.equal(versions[0].id, saved.id);
  assert.equal(versions.length, before.versions.length + 1);
  for (const prior of before.versions) assert.deepEqual(artifacts.getPlanningArtifact(prior.id), prior);
});

test('draft mode cannot hide a chosen direction or become a generic unaccepted edit lane', async t => {
  const f = await currentFixture(), network = noNetwork(t);
  const chosen = edited(f); chosen.chosen = 'C';
  const style = f.rows.find(row => row.kind === 'film.design.style');
  const requests = [
    [bodyFor(f, { content: chosen }), 'film-look'],
    [bodyFor(f, { mode: 'draftish' }), 'film-look'],
    [bodyFor(f, { mode: true }), 'film-look'],
    [bodyFor(f, { mode: null }), 'film-look'],
    [{ key: '', mode: 'draft', baseArtifactId: style.id, content: style.content }, 'film-design-style'],
  ];
  for (const [body, stage] of requests) {
    const before = await snapshot(f), response = await put(f, body, stage);
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify({ body, response }));
    assert.deepEqual(await snapshot(f), before, 'a refused request writes no artifact or production state');
  }
  assert.deepEqual(network, []);
});

test('draft mode requires the exact latest Film Look base from this project and key', async t => {
  const other = await currentFixture(), f = await currentFixture(), network = noNetwork(t);
  const missing = bodyFor(f); delete missing.baseArtifactId;
  for (const body of [missing, bodyFor(f, { baseArtifactId: other.base.id }),
    bodyFor(f, { baseArtifactId: f.rows[0].id }), bodyFor(f, { baseArtifactId: f.history[0].id }),
    bodyFor(f, { key: 'foreign-key' })]) {
    const before = await snapshot(f), response = await put(f, body);
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(response));
    assert.deepEqual(await snapshot(f), before);
  }
  const first = await put(f, bodyFor(f));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const after = await snapshot(f), stale = await put(f, bodyFor(f));
  assert.ok(stale.status >= 400 && stale.status < 500, 'v5 cannot edit over the newly recorded v6');
  assert.deepEqual(await snapshot(f), after);
  assert.deepEqual(network, []);
});

test('a draft edit cannot relabel changed story, accepted Notes or cast-library inputs as current', async t => {
  const network = noNetwork(t);
  for (const change of [
    async f => store.updateProject(f.project.id, { treatment: f.project.treatment + ' Changed source.' }),
    async f => {
      const notes = artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.notes', '');
      const content = structuredClone(notes.content);
      content.notes.ambiguities.push(createFilmAmbiguity(content.notes.source, {
        code: 'unassigned-source', reason: 'Fixture artist records an ambiguity.', spans: [content.notes.scenes[0].source],
      }));
      artifacts.createArtistPlanningVersion({ projectId: f.project.id, kind: 'film.notes', key: '',
        schemaVersion: 1, passVersion: 'artist-edit', origin: 'artist-edit', inputs: notes.inputs, content }, 'fixture-artist');
    },
    async f => characters.updateCharacter(f.character.id, { name: `Changed fixture ${randomUUID()}` }),
  ]) {
    const f = await currentFixture(); await change(f);
    const before = await snapshot(f), response = await put(f, bodyFor(f));
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(response));
    assert.deepEqual(await snapshot(f), before);
    assert.deepEqual(artifacts.getPlanningArtifact(f.base.id), f.base);
  }
  assert.deepEqual(network, []);
});

test('all draft pitches retain the real schema and cast checks even though none is chosen', async t => {
  const f = await currentFixture(), network = noNetwork(t);
  const foreign = edited(f);
  foreign.pitches[1].cast[0].characterId = 'foreign-fixture-identity';
  foreign.pitches[1].keyFrames[0].characterId = 'foreign-fixture-identity';
  const incompatible = edited(f);
  incompatible.pitches[2].medium = { family: 'drawn', phrase: 'ink drawing' };
  const badSchema = edited(f);
  badSchema.pitches[2].keyFrames[2].presence = 'ensemble';
  badSchema.pitches[2].keyFrames[2].characterIds = [f.character.id, f.character.id];
  assert.equal(parseFilmLookV1(foreign).ok, true, 'library membership is beyond JSON shape');
  assert.equal(parseFilmLookV1(incompatible).ok, true, 'medium compatibility is beyond JSON shape');
  for (const content of [foreign, incompatible, badSchema]) {
    const before = await snapshot(f), response = await put(f, bodyFor(f, { content }));
    assert.ok(response.status >= 400 && response.status < 500, JSON.stringify(response));
    assert.deepEqual(await snapshot(f), before);
  }
  assert.deepEqual(network, []);
});

test('omitting mode preserves the existing artist acceptance, lock and projection behavior', async t => {
  const f = await currentFixture(), content = edited(f), network = noNetwork(t);
  content.chosen = 'C';
  const original = registry.planningPass('film-look');
  let projections = 0;
  registry.registerPlanningPass('film-look', { ...original, project: async () => { projections++; } });
  t.after(() => registry.registerPlanningPass('film-look', original));
  const response = await put(f, { key: '', baseArtifactId: f.base.id, content });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.artifact.status, 'accepted');
  assert.equal(response.body.artifact.locked, true);
  assert.equal(response.body.artifact.content.chosen, 'C');
  assert.equal(projections, 1);
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', '').id, response.body.artifact.id);
  assert.equal(artifacts.getPlanningArtifact(f.acceptedLook.id).status, 'superseded');
  assert.equal(artifacts.getPlanningArtifact(f.base.id).status, 'draft');
  assert.deepEqual(network, []);
});

test('a three-frame draft correction reuses unchanged proof art and retains every historical original', async t => {
  const f = await currentFixture(), network = noNetwork(t);
  const prepare = artifactId => routes.preparePitchProofs(f.project.id, 'film-look', {
    artifactId, letter: 'C', engine: 'flux2-klein', redraw: false,
  }, { hardwareProfileId: 'dgx-spark', admitted: () => false });
  const first = await prepare(f.base.id);
  assert.equal(first.body.conceptIds.length, 6);
  for (const id of first.body.conceptIds) {
    const concept = (await store.getProject(f.project.id)).storyboardBoard.concepts.find(row => row.id === id);
    const sha = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(f.project.id, concept)), runId = randomUUID();
    assert.equal((await store.claimStoryboardConceptRender(f.project.id, id, runId, sha)).outcome, 'claimed');
    assert.equal((await store.adoptStoryboardConceptRender(f.project.id, id, runId, sha, {
      ref: { filename: `${runId}.png`, subfolder: 'synthetic-draft-proof', type: 'output' }, width: 64, height: 64,
    })).outcome, 'adopted');
  }
  const originals = structuredClone((await store.getProject(f.project.id)).storyboardBoard.concepts);
  const work = jobsAndRooms(), saved = await put(f, bodyFor(f));
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const next = await prepare(saved.body.artifact.id), concepts = next.body.board.concepts;
  for (const index of [0, 3, 4]) {
    assert.equal(next.body.conceptIds[index], first.body.conceptIds[index], `C${index + 1} reuses its concept`);
    assert.deepEqual(concepts.find(row => row.id === next.body.conceptIds[index]), originals.find(row => row.id === first.body.conceptIds[index]));
  }
  for (const index of [1, 2, 5]) {
    assert.notEqual(next.body.conceptIds[index], first.body.conceptIds[index], `C${index + 1} has a new source`);
    const fresh = concepts.find(row => row.id === next.body.conceptIds[index]);
    assert.equal(fresh.design, edited(f).pitches[2].keyFrames[index].words);
    assert.equal(fresh.art, null);
    assert.equal(fresh.artRunId, null);
    assert.equal(fresh.lastRunId, null);
  }
  assert.equal(concepts.length, originals.length + 3);
  for (const original of originals) assert.deepEqual(concepts.find(row => row.id === original.id), original);
  assert.deepEqual((await prepare(saved.body.artifact.id)).body.conceptIds, next.body.conceptIds);
  assert.equal(artifacts.getPlanningArtifact(saved.body.artifact.id).status, 'draft');
  assert.equal(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', '').id, f.acceptedLook.id);
  assert.deepEqual(jobsAndRooms(), work, 'preparation/adoption fixtures admit no real job, model call or receipt');
  assert.deepEqual(network, []);
});
