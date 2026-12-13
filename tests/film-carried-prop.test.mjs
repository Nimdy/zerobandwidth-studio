/**
 * A CARRIED THING IS SAID ON ITS CARRIER (film-panel@14, 2026-12-07, MEASURED_REFERENCE §8ea). Four Seasons shot 2 bound
 * "... along the upper bank beside her. Weathered leather satchel." and drew the satchel on a second, see-through carrier
 * beside her. In the Lab on the two-reference still lane, the bare sentence put it on her 3 of 4 (two shots, two seeds)
 * and drew the ghost carrier once, at shot 2's own seed; "She carries a weathered leather satchel." put it on her 4 of 4,
 * that seed included. A prop the Director marks `carried` is composed that way from @14; one that stays in its place keeps
 * its own sentence, which drew ice, needles and a stone where they belong. @1 to @13 compose exactly as recorded.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { composeFilmScene } from '../lib/projects/planning/film-compose.ts';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { carriedPropSentence } from '../lib/projects/planning/compose-panel.ts';
import { parseDesignPropsV1 } from '../lib/projects/planning/director-types.ts';
import { filmPlanFixture, sceneProposal, shotProposal } from './film-plan-fixture.mjs';

const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const prop = (id, phrase, extra = {}) => ({ id, phrase, sizeAnchor: 'shoulder-height', allowedPlaceIds: ['hall'], maxShare: 0.5, kind: 'object', nearHead: 'never', ...extra });

function fixture({ carried, presence = null, words = 'A man stands beside the steel door.', props = ['satchel'], motion = null }) {
  const material = filmPlanFixture(), proposal = shotProposal(material);
  material.props = good(parseDesignPropsV1({ props: [prop('satchel', 'weathered leather satchel', carried === undefined ? {} : { carried }), prop('needles', 'pine needles', { carried: false })] }));
  proposal.shots[0].visual = { ...proposal.shots[0].visual, props, words, ...(presence ? { presence, placement: 'unset' } : {}), ...(motion ? { motion } : {}) };
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material)), shots = good(compileFilmShotPlan(proposal, scenePlan, material));
  return { material, scenePlan, shots, artifactId: 'film-artifact', runSeed: 70707, names: [] };
}
const still = (input, composerVersion) => good(composeFilmScene({ ...input, ...(composerVersion ? { composerVersion } : {}) })).shots[0].stillInstruction;

test('a prop list planned before the mark parses to exactly the object it did; a mark must be true or false', () => {
  const old = good(parseDesignPropsV1({ props: [prop('satchel', 'weathered leather satchel')] })).props[0];
  assert.equal(Object.hasOwn(old, 'carried'), false, 'no answer, no key: an old record is the same object');
  assert.equal(good(parseDesignPropsV1({ props: [prop('satchel', 'weathered leather satchel', { carried: true })] })).props[0].carried, true);
  const refused = parseDesignPropsV1({ props: [prop('satchel', 'weathered leather satchel', { carried: 'yes' })] });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /carried/);
});

test('the carried sentence names the person by pronoun and the thing with its own article', () => {
  const she = { referent: 'The woman', pronoun: 'she' };
  assert.equal(carriedPropSentence('weathered leather satchel', she), 'She carries a weathered leather satchel.', 'the measured wording');
  assert.equal(carriedPropSentence('Old umbrella.', she), 'She carries an old umbrella.');
  assert.equal(carriedPropSentence('her grandfather\'s walking stick', she), 'She carries her grandfather\'s walking stick.');
  assert.equal(carriedPropSentence('trekking poles', she), 'She carries trekking poles.', 'a plural takes no article');
  assert.equal(carriedPropSentence('canvas rucksack', { referent: 'The pair', pronoun: 'they' }), 'They carry a canvas rucksack.');
  assert.equal(carriedPropSentence('canvas rucksack', { referent: 'The woman', pronoun: null }), 'The woman carries a canvas rucksack.', 'no pronoun on record: by form');
});

test('film-panel@14 says a carried prop on the person in shot; @13 bound the bare noun, and recorded lists keep it', () => {
  const input = fixture({ carried: true });
  const now = still(input);
  assert.match(now, /He carries a weathered leather satchel\./);
  assert.doesNotMatch(now, /Weathered leather satchel\./, 'no bare noun sentence');
  const at13 = still(input, 'film-panel@13');
  assert.match(at13, /Weathered leather satchel\./, 'a list recorded at @13 recomposes as recorded');
  assert.doesNotMatch(at13, /carries/);
  assert.equal(at13.replace(' Weathered leather satchel.', ' He carries a weathered leather satchel.'), now, 'only that sentence changed');
});

test('a prop that stays in its place, an unmarked one, one the words name, and one with nobody in shot compose as before', () => {
  assert.match(still(fixture({ carried: false })), /Weathered leather satchel\./, 'marked as staying in its place');
  assert.match(still(fixture({ carried: undefined })), /Weathered leather satchel\./, 'planned before the mark');
  assert.match(still(fixture({ carried: true, props: ['needles'] })), /Pine needles\./, 'set dressing keeps its own sentence');
  const named = still(fixture({ carried: true, words: 'A man stands beside the steel door, a weathered leather satchel on his shoulder.' }));
  assert.doesNotMatch(named, /carries/, 'the words already carry it');
  assert.equal(named.match(/weathered leather satchel/gi).length, 1);
  const empty = fixture({ carried: true, presence: { kind: 'none' }, words: 'The steel door stands closed.',
    motion: { subject: null, envStems: ['Dust drifts.'], move: 'push-in', destination: 'steel door' } });
  assert.match(still(empty), /Weathered leather satchel\./, 'nobody in shot to carry it: the thing alone');
});
