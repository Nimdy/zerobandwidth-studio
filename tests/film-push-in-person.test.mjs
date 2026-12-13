/**
 * A PUSH-IN WITH SOMEONE IN FRAME IS LEFT TO THE MODEL (film-panel@9, Four Seasons take 5, 2026-11-21, MEASURED_REFERENCE
 * §8dd). Re-rendered with only the camera sentence changed, "The view pushes slowly in toward the damp stone path" (the
 * planks, the iron lantern, the wooden stile) lost her in 11 of 12 clips where she did not stand on the line to it; no
 * camera sentence kept her in 15 of 15. A pull-back, a shot with nobody in it and every recorded composer keep their move.
 *
 * AND FROM film-panel@11 A PULL-BACK TOO (Four Seasons take 6, 2026-11-22, MEASURED_REFERENCE §8dg): 4 of take 6's 21
 * pull-backs with her in frame lost her; re-rendered without the camera sentence, all 8 cells kept her. @9 and @10
 * recompose as recorded.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeFilmScene, filmMoveLeftToModel } from '../lib/projects/planning/film-compose.ts';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { filmPlanFixture, sceneProposal, shotProposal, filmVisualFixture } from './film-plan-fixture.mjs';

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
function compose(visual, composerVersion) {
  const material = filmPlanFixture(), proposal = shotProposal(material);
  for (const shot of proposal.shots) shot.visual = { ...filmVisualFixture(), ...visual };
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  const shots = good(compileFilmShotPlan(proposal, scenePlan, material));
  return good(composeFilmScene({ material, scenePlan, shots, artifactId: 'film-artifact', runSeed: 70707, names: [], ...(composerVersion ? { composerVersion } : {}) }));
}
const PUSH = { subject: 'His coat moves.', envStems: ['Dust drifts through the lamplight.'], move: 'push-in', destination: 'steel door' };

test('a push-in with a person in frame says no camera move, names no end on the panel, and tells the artist why', () => {
  const now = compose({ motion: PUSH });
  const [first] = now.shots;
  assert.equal(first.motionInstruction, 'His coat moves. Dust drifts through the lamplight.');
  assert.equal(first.panel.plan.motion.destination, null, 'the board draws no arrow to a thing the clip is not told to find');
  assert.equal(first.panel.plan.motion.move, 'push-in', 'the planned move is kept on the record; only its sentence is left out');
  assert.equal(first.panel.film.draftInstructions.composerVersion, 'film-panel@14');
  const note = now.notes.find((row) => row.code === 'push-in-person');
  assert.ok(note, JSON.stringify(now.notes));
  assert.match(note.message, /^Shot 1: a push-in toward the steel door with someone in frame leaves them/);
  /* film-panel@8 composed it as recorded. */
  const at8 = compose({ motion: PUSH }, 'film-panel@8');
  assert.equal(at8.shots[0].motionInstruction, 'His coat moves. Dust drifts through the lamplight. The view pushes slowly in toward the steel door.');
  assert.equal(at8.notes.some((row) => row.code === 'push-in-person'), false);
});

test('from @11 a pull-back with a person in frame says no camera move either, and tells the artist why', () => {
  const pull = compose({ motion: { ...PUSH, move: 'pull-back' } });
  assert.equal(pull.shots[0].motionInstruction, 'His coat moves. Dust drifts through the lamplight.');
  assert.equal(pull.shots[0].panel.plan.motion.destination, null);
  assert.equal(pull.shots[0].panel.plan.motion.move, 'pull-back', 'the planned move is kept on the record');
  const note = pull.notes.find((row) => row.code === 'pull-back-person');
  assert.ok(note, JSON.stringify(pull.notes));
  assert.match(note.message, /^Shot 1: a pull-back from the steel door with someone in frame loses them/);
  assert.equal(pull.notes.some((row) => row.code === 'push-in-person'), false);
  /* film-panel@10 (and @9) composed the pull-back as recorded. */
  const at10 = compose({ motion: { ...PUSH, move: 'pull-back' } }, 'film-panel@10');
  assert.equal(at10.shots[0].motionInstruction, 'His coat moves. Dust drifts through the lamplight. The view pulls slowly back from the steel door.');
  assert.equal(at10.notes.some((row) => row.code === 'pull-back-person'), false);
});

test('a push-in or a pull-back with nobody in it keeps its camera sentence', () => {
  const nobody = { presence: { kind: 'none' }, placement: 'unset', action: null, words: 'The steel door under the ceiling lamp.' };
  const empty = compose({ ...nobody, motion: { ...PUSH, subject: null } });
  assert.equal(empty.shots[0].motionInstruction, 'Dust drifts through the lamplight. The view pushes slowly in toward the steel door.');
  const emptyPull = compose({ ...nobody, motion: { ...PUSH, subject: null, move: 'pull-back' } });
  assert.equal(emptyPull.shots[0].motionInstruction, 'Dust drifts through the lamplight. The view pulls slowly back from the steel door.');
  assert.equal([...empty.notes, ...emptyPull.notes].some((row) => /-person$/.test(row.code)), false);
});

test('a person in frame whose clip would say nothing else keeps the push-in: empty words are refused, never filled', () => {
  const alone = compose({ motion: { ...PUSH, subject: null, envStems: [] } });
  assert.equal(alone.shots[0].motionInstruction, 'The view pushes slowly in toward the steel door.');
  assert.equal(alone.notes.some((row) => row.code === 'push-in-person'), false);
  const alonePull = compose({ motion: { ...PUSH, subject: null, envStems: [], move: 'pull-back' } });
  assert.equal(alonePull.shots[0].motionInstruction, 'The view pulls slowly back from the steel door.');
  assert.equal(alonePull.notes.some((row) => row.code === 'pull-back-person'), false);
});

test('the rule itself: anyone in frame, any push-in with an end from @9 on, any pull-back with an end from @11 on', () => {
  const plan = { presence: { kind: 'cast', characterId: 'p', wardrobe: 'upper' }, lane: 'i2v', motion: { ...PUSH, basis: 'film' } };
  const pull = { ...plan, motion: { ...plan.motion, move: 'pull-back' } };
  for (const presence of ['cast', 'cast-distant', 'anonymous', 'ensemble']) {
    assert.equal(filmMoveLeftToModel({ version: 'film-panel@9', presence, plan, names: [] })?.motion.destination, null, presence);
    assert.equal(filmMoveLeftToModel({ version: 'film-panel@11', presence, plan: pull, names: [] })?.motion.destination, null, presence);
  }
  assert.equal(filmMoveLeftToModel({ version: 'film-panel@9', presence: 'none', plan, names: [] }), null);
  assert.equal(filmMoveLeftToModel({ version: 'film-panel@11', presence: 'none', plan: pull, names: [] }), null);
  assert.equal(filmMoveLeftToModel({ version: 'film-panel@8', presence: 'cast', plan, names: [] }), null, 'a recorded @8 proposal composes as recorded');
  assert.equal(filmMoveLeftToModel({ version: 'film-panel@9', presence: 'cast', plan: { ...plan, motion: { ...plan.motion, destination: null } }, names: [] }), null, 'no end: nothing to leave out');
  assert.equal(filmMoveLeftToModel({ version: 'film-panel@11', presence: 'cast', plan: { ...pull, motion: { ...pull.motion, destination: null } }, names: [] }), null, 'no end: nothing to leave out');
  for (const version of ['film-panel@9', 'film-panel@10']) assert.equal(filmMoveLeftToModel({ version, presence: 'cast', plan: pull, names: [] }), null, `a recorded ${version} proposal keeps its pull-back`);
});
