import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { filmLookFixture } from './film-design-fixture.mjs';

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'film-pitch-hand-feedback-'));
const data = path.join(sandbox, 'data');
await fs.mkdir(data);
process.env.ZB_TEST_PROJECT_DATA_DIR = data;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = data;
process.env.COCKPIT_DB_PATH = path.join(data, 'cockpit.db');
process.env.BRAIN_PLANNER_URL = 'http://film-pitch-hand-feedback.test';

const { lintPlanningProse } = await import('@/lib/projects/planning/planning-findings');
const field = (text) => [{ path: 'pitches[0].worldSentence', text, renderBound: true }];
const hands = (text, options = {}) => lintPlanningProse(field(text), { boardWords: false, ...options }).filter(f => f.code === 'HANDS');

test('the recorded chamber-content sentences do not assert a human hand interaction', () => {
  for (const text of [
    'The chamber holds a swirling corkscrew of living energy.',
    'The chamber holds a dense network of cross-hatched metal gears turning in slow motion.',
    'The chamber holds a complex assembly of cracked polymer joints and splintering clay gears.',
    'The corridor exists as a black void where glowing gold and emerald ribbons trace the paths of past movement, and the chamber holds a swirling corkscrew of living energy.',
    'The corridor is defined by heavy black linework over a pale paper background, and the chamber holds a dense network of cross-hatched metal gears turning in slow motion.',
    'The corridor is built of textured clay walls with visible stitching threads, and the chamber holds a complex assembly of cracked polymer joints and splintering clay gears.',
    'The corridor is dark, and the newly revealed chamber holds an assembly of gears.',
    'A steel cabinet holding an assembly of gears.',
    'A closed box holding a machine.',
  ]) assert.deepEqual(hands(text), [], text);
});

test('actual and uncertain human holding still warns, including a human inside the chamber', () => {
  for (const text of [
    'He holds a lever.', 'A woman holds an object.', 'A hand rests on the control.',
    'A woman in the chamber holds a lever.', 'The chamber technician holds a lever.',
    'Inside the chamber, she holds a lever.', 'Zero holds a lever.', 'Holding a lever beside the door.',
    'Chamber holds a lever.', 'Box holds a lever.',
    'She grips the control lever.', 'His fingertips rest on the control.',
    'A chamber with a woman holding a lever.',
  ]) assert.ok(hands(text).length > 0, text);
  const mixed = hands('The chamber holds a machine, while a woman holds a lever.');
  assert.equal(mixed.length, 1, 'one non-human occurrence must not erase the genuine human occurrence of the same phrase');
  assert.equal(mixed[0].severity, 'gate', 'the narrow correction does not disable contact risk warnings');
  assert.equal(hands('The chamber holds a machine. She touches the rail.')[0].match, 'touches');
});

const priorFetch = globalThis.fetch;
const requests = [];
let proposal = null;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  assert.equal(u.origin, process.env.BRAIN_PLANNER_URL, 'no live HTTP/model call');
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/film-pitch-hand-feedback-fixture.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  assert.equal(u.pathname, '/v1/chat/completions');
  requests.push(body);
  const answer = structuredClone(proposal);
  if (requests.length > 1) for (const p of answer.pitches) p.keyFrames[0].words = 'A woman presses the control button while a man watches the lock retract.';
  const stream = [
    { choices: [{ delta: { content: JSON.stringify(answer) }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ].map(row => `data: ${JSON.stringify(row)}\n\n`).join('') + 'data: [DONE]\n\n';
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
};
const store = await import('@/lib/projects/store');
const characters = await import('@/lib/projects/character-store');
const artifacts = await import('@/lib/projects/planning/artifact-store');
const words = await import('@/lib/projects/planning/film-sources');
const pages = await import('@/lib/projects/planning/film-notes');
const { FILM_SOURCE_REFS } = await import('@/lib/projects/planning/film-types');
const { filmLookStageDefinition: definition } = await import('@/lib/projects/planning/stages/film-look');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');

after(async () => { globalThis.fetch = priorFetch; await fs.rm(sandbox, { recursive: true, force: true }); });

test('the real Film Pitch retake keeps accepted control action and roles instead of asking for passive hands', async () => {
  const story = 'Zero and Bandwidth enter a forgotten industrial corridor. They discover a sealed steel door. Bandwidth finds an active control panel and operates it while Zero watches the locking mechanism. The control activates, the lock disengages, and the door opens. They enter the newly revealed chamber and discover that the machinery inside is still alive.';
  const created = await store.createProject({ name: `Hand feedback ${randomUUID()}`, kind: 'visual', castPolicy: 'ensemble' });
  await store.updateProject(created.id, { brief: story, treatment: '' });
  const project = await store.getProject(created.id), source = words.filmWordsSource(project), page = pages.filmNotesPages(source)[0];
  const reading = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ['L1'], dialogue: [], durations: [], ambiguities: [] }, page, source)], source);
  const note = artifacts.createPlanningDraft({ projectId: project.id, kind: 'film.notes', key: '', schemaVersion: 1,
    passVersion: 'film-notes@4', origin: 'brain', inputs: { [FILM_SOURCE_REFS.words]: reading.notes.sourceSha256 }, content: reading });
  artifacts.acceptPlanningArtifact(project.id, 'film.notes', note.id, { decidedBy: 'isolated-fixture-artist' });
  const zero = await characters.createCharacter({ name: 'Zero Fixture', description: '' });
  const bandwidth = await characters.createCharacter({ name: 'Bandwidth Fixture', description: '' });
  await characters.updateCharacter(zero.id, { castForm: { embodiment: 'human', form: 'a man', pronoun: 'he' } });
  await characters.updateCharacter(bandwidth.id, { castForm: { embodiment: 'human', form: 'a woman', pronoun: 'she' } });
  proposal = filmLookFixture(reading.notes.scenes[0].id);
  for (const p of proposal.pitches) {
    p.idea += ` Choice ${p.letter} proposes its own view.`;
    p.cast = [{ characterId: zero.id, form: 'a man', why: 'The observer.' }, { characterId: bandwidth.id, form: 'a woman', why: 'The operator.' }];
    p.worldSentence = 'The chamber holds a complex assembly of metal gears.';
    p.keyFrames[0] = { ...p.keyFrames[0], presence: 'ensemble', characterId: null, characterIds: [bandwidth.id, zero.id],
      words: 'A woman holds a control lever while a man watches the lock.' };
  }
  const inputs = await definition.inputs(project, '');
  const context = { projectId: project.id, project, stage: 'film-look', key: '', jobId: randomUUID(), inputs,
    readInput: ref => ref === 'film.notes:' ? artifacts.getPlanningArtifact(note.id) : null,
    signal: new AbortController().signal, ensurePlanner: async () => {} };
  const material = await definition.gather(context);
  const checked = definition.check(proposal, material);
  const result = await runPlannerStage(definition, context);
  assert.ok(requests.length > 1, 'contact risk causes an actual mitigation retake');
  const retake = requests[1].messages.find(m => m.role === 'user').content;
  const sourceLine = retake.split('\n').find(line => line.startsWith('RECORDED_FILM_NOTES_JSON: '));
  assert.equal(JSON.parse(sourceLine.slice('RECORDED_FILM_NOTES_JSON: '.length)).notes.source.brief, story);
  assert.ok(retake.includes('Refusals to correct:'), 'the real stage/checker feedback reached the next model call');
  assert.ok(!retake.includes('give the hands nothing to do'), 'mitigation must not erase source-required control operation');
  assert.ok(!retake.includes('or frame above them'), 'framing advice must not hide the required event');
  assert.ok(retake.includes('Preserve the required physical action'), 'the actual feedback preserves source events');
  assert.ok(retake.includes('operator') && retake.includes('observer'), 'source responsibility stays explicit in feedback');
  assert.equal(checked.findings.filter(f => f.code === 'HANDS').length, 3, 'only the three real actor-contact pictures warn; chamber contents do not');
  assert.equal(requests.length, 2, 'one proposal and one actual mitigation retake');
  const version = /^film-look@(\d+)$/.exec(definition.passVersion);
  assert.ok(version && Number(version[1]) >= 4, 'the checker feedback cannot reuse a Film Look pass predating source-action preservation');
  assert.equal(result.content.chosen, null, 'checker mitigation grants no artistic choice');
  assert.equal(result.content.pitches[0].keyFrames[0].words, 'A woman presses the control button while a man watches the lock retract.');
  assert.deepEqual(artifacts.getPlanningArtifact(note.id).content, reading, 'accepted source was not rewritten');
  assert.equal(artifacts.listPlanningArtifactVersions(project.id, 'film.look', '').length, 0, 'stage output stays a proposal, not an automatically stored or accepted choice');
});
