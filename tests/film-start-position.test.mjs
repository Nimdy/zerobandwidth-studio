/**
 * THE STILL SETS WHERE THEY START; THE CLIP'S WORDS SAY WHAT THEY DO AND WHERE THEY GO (film-panel@11, Four Seasons
 * take 6, 2026-11-22, MEASURED_REFERENCE §8dg). "bndwdth waits at the far end of the jetty" and "walks from the far end
 * of the jetty toward the benches" put a man on the far end of the jetty in 6 of 8 Lab clips; the same words without
 * the start drew nobody there in 4 of 4. "walks from the heavy wooden door" walked her back into the door at both seeds.
 * The composer takes the start out of the person's motion line and keeps the rest word for word, which is exactly the
 * measured arm; @10 and earlier recompose as recorded.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeFilmScene, filmSubjectWithoutStart } from '../lib/projects/planning/film-compose.ts';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { filmPlanFixture, sceneProposal, shotProposal, filmVisualFixture } from './film-plan-fixture.mjs';

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const plan = (subject) => ({ presence: { kind: 'cast', characterId: 'p', wardrobe: 'upper' }, lane: 'i2v',
  motion: { subject, envStems: [], move: 'push-in', destination: null, basis: 'film' } });
const without = (subject, version = 'film-panel@11', presence = 'cast') => filmSubjectWithoutStart({ version, presence, plan: plan(subject) });

test('the measured lines lose their start and keep the rest word for word', () => {
  const cases = [
    ['She walks from the heavy wooden door to the weathered stone step.', 'She walks to the weathered stone step.', ['from the heavy wooden door']],
    ['She waits at the far end of the jetty as the gentle ripples of the water move slowly around the pilings.', 'She waits as the gentle ripples of the water move slowly around the pilings.', ['at the far end of the jetty']],
    ['She walks from the far end of the jetty toward the benches, preparing to leave the basin.', 'She walks toward the benches, preparing to leave the basin.', ['from the far end of the jetty']],
    ['She moves from the path entrance onto the bridge.', 'She moves onto the bridge.', ['from the path entrance']],
    ['She stands quietly at the cabin door, looking back over the snow.', 'She stands quietly, looking back over the snow.', ['at the cabin door']],
    ['She waits at the threshold.', 'She waits.', ['at the threshold']],
  ];
  for (const [line, kept, removed] of cases) {
    const result = without(line);
    assert.ok(result, line);
    assert.equal(result.plan.motion.subject, kept);
    assert.deepEqual(result.removed, removed);
    assert.deepEqual({ ...result.plan.motion, subject: line }, plan(line).motion, 'only the subject line changes');
  }
});

test('a direction away, a gaze and a line with no start are left alone', () => {
  for (const line of [
    'She steps away from the door toward the gate.',
    'She looks at the water as the wind lifts her hair.',
    'She walks past the meadow’s edge as the landscape shifts toward the summer fields.',
    'She walks steadily along the foot of a path.',
  ]) assert.equal(without(line), null, line);
});

test('nobody in frame, and every recorded composer, compose as before', () => {
  const line = 'She walks from the heavy wooden door to the weathered stone step.';
  assert.equal(without(line, 'film-panel@11', 'none'), null);
  for (const version of ['film-panel@8', 'film-panel@9', 'film-panel@10']) assert.equal(without(line, version), null, version);
});

function compose(motion, composerVersion) {
  const material = filmPlanFixture(), proposal = shotProposal(material);
  for (const shot of proposal.shots) shot.visual = { ...filmVisualFixture(), motion };
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  const shots = good(compileFilmShotPlan(proposal, scenePlan, material));
  return good(composeFilmScene({ material, scenePlan, shots, artifactId: 'film-artifact', runSeed: 70707, names: [], ...(composerVersion ? { composerVersion } : {}) }));
}

test('a Film shot’s clip words lose the start, the panel shows the same line, and the artist is told why', () => {
  const motion = { subject: 'He walks from the steel door to the stairs.', envStems: ['Dust drifts through the lamplight.'], move: 'push-in', destination: 'steel door' };
  const now = compose(motion);
  const [first] = now.shots;
  assert.equal(first.motionInstruction, 'He walks to the stairs. Dust drifts through the lamplight.');
  assert.equal(first.panel.plan.motion.subject, 'He walks to the stairs.', 'the board draws the line the clip binds');
  assert.equal(first.panel.film.draftInstructions.motion, first.motionInstruction);
  const note = now.notes.find((row) => row.code === 'start-named');
  assert.ok(note, JSON.stringify(now.notes));
  assert.match(note.message, /^Shot 1: the clip's words said where the person starts \(“from the steel door”\)/);
  const at10 = compose(motion, 'film-panel@10');
  assert.equal(at10.shots[0].motionInstruction, 'He walks from the steel door to the stairs. Dust drifts through the lamplight.');
  assert.equal(at10.notes.some((row) => row.code === 'start-named'), false);
});

test('on her trained adapter the trigger is the subject of the trimmed line', () => {
  const material = filmPlanFixture();
  material.presence.people[0] = { ...material.presence.people[0], form: 'a woman', pronoun: 'she' };
  const proposal = shotProposal(material);
  for (const shot of proposal.shots) shot.visual = { ...shot.visual, words: 'A woman stands beside the steel door.', action: 'She waits.',
    motion: { subject: 'She walks from the steel door to the stairs.', envStems: [], move: 'push-in', destination: 'steel door' } };
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  const shots = good(compileFilmShotPlan(proposal, scenePlan, material));
  const adapter = { characterId: 'person-1', sha256: 'd263604e' + 'a'.repeat(56), subject: 'Bandwidth', trigger: 'bndwdth', state: 'available' };
  const [first] = good(composeFilmScene({ material, scenePlan, shots, artifactId: 'film-artifact', runSeed: 70707, names: ['Bandwidth'], trainedAdapters: [adapter] })).shots;
  assert.equal(first.motionInstruction, 'bndwdth walks to the stairs.');
  assert.equal(first.adapter?.trigger, 'bndwdth');
});
