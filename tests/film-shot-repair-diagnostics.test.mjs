import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { composeFilmScene } from '../lib/projects/planning/film-compose.ts';
import { filmPlanFixture, sceneProposal, shotProposal } from './film-plan-fixture.mjs';

const good = result => { assert.equal(result.ok, true, result.error); return result.value; };
const crystal = { id: 'cracked-crystal', phrase: 'Cracked translucent crystal embedded in the stone floor',
  sizeAnchor: 'detail', allowedPlaceIds: ['hall'], maxShare: 0.65, kind: 'object', nearHead: 'never' };
function fixture() {
  const material = filmPlanFixture(); material.props.props.push(crystal);
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  return { material, scenePlan, proposal: shotProposal(material) };
}
function composed(input) {
  return composeFilmScene({ ...input, shots: good(compileFilmShotPlan(input.proposal, input.scenePlan, input.material)),
    artifactId: 'repair-diagnostics', runSeed: 70707, names: ['Kael', 'Vire'] });
}

test('a destination ID refusal names its actual slot, value and legal phrase without rewriting it', () => {
  const input = fixture(), visual = input.proposal.shots[1].visual;
  visual.props = [crystal.id]; visual.motion.destination = crystal.id;
  const before = structuredClone(input.proposal), result = compileFilmShotPlan(input.proposal, input.scenePlan, input.material);
  assert.equal(result.ok, false); assert.match(result.error, /shots\[1\].*visual\.motion\.destination/);
  assert.ok(result.error.includes(JSON.stringify(crystal.id)), 'show the refused ID, not only a generic destination rule');
  assert.ok(result.error.includes(crystal.phrase), 'the Planner needs the actual full render phrase');
  assert.deepEqual(input.proposal, before);
});

test('a valid prop phrase with a missing assignment reports the required prop ID and remains refused', () => {
  const input = fixture(), visual = input.proposal.shots[1].visual;
  visual.motion.destination = crystal.phrase;
  const before = structuredClone(input.proposal), result = compileFilmShotPlan(input.proposal, input.scenePlan, input.material);
  assert.equal(result.ok, false); assert.match(result.error, /shots\[1\]/);
  assert.ok(result.error.includes(crystal.id)); assert.ok(result.error.includes('visual.props'));
  assert.deepEqual(input.proposal, before);
  visual.props = [crystal.id];
  assert.deepEqual(good(compileFilmShotPlan(input.proposal, input.scenePlan, input.material)).shots[1].visual, visual);
});

test('motion name refusals identify the actual field and name separately from an empty-shot subject', () => {
  for (const field of ['subject', 'envStems']) {
    const input = fixture(), motion = input.proposal.shots[1].visual.motion;
    if (field === 'subject') motion.subject = 'Kael guides the reaching hand.';
    else motion.envStems = ['Light flickers.', 'Kael glows beside the crystal.'];
    const before = structuredClone(input.proposal), result = composed(input);
    assert.equal(result.ok, false);
    const text = result.errors.map(row => row.message).join('\n');
    assert.ok(text.includes(`shots[1].visual.motion.${field === 'subject' ? field : 'envStems[1]'}`));
    assert.match(text, /Kael/); assert.doesNotMatch(text, /explicitly empty shot/);
    assert.deepEqual(input.proposal, before);
  }
  const input = fixture(), visual = input.proposal.shots[1].visual;
  visual.presence = { kind: 'none' }; visual.placement = 'unset';
  const result = composed(input); assert.equal(result.ok, false);
  const text = result.errors.map(row => row.message).join('\n');
  assert.match(text, /shots\[1\]\.visual\.motion\.subject/); assert.match(text, /presence\.kind/);
  assert.doesNotMatch(text, /name Kael/);
});

test('opening-subject and named still refusals identify their own shot without accepting or altering the plan', () => {
  const input = fixture(), visual = input.proposal.shots[1].visual;
  visual.words = 'The stone walls enclose the steel door.'; visual.placement = 'centre';
  visual.frame = { kind: 'open', distance: 'wide' };
  const before = structuredClone(input.proposal), result = composed(input);
  assert.equal(result.ok, false);
  assert.match(result.errors.map(row => row.message).join('\n'), /shots\[1\]\.visual.*Someone is in this shot/);
  assert.deepEqual(input.proposal, before);
  visual.words = 'Kael waits beside the steel door.';
  const named = composed(input); assert.equal(named.ok, false);
  const text = named.errors.map(row => row.message).join('\n');
  assert.match(text, /shots\[1\]\.visual/); assert.match(text, /Kael/);
});
