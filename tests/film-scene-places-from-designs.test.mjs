/**
 * THE ACCEPTED PLACE DESIGNS SAY WHERE A PLACE APPEARS (Four Seasons take 5, 2026-11-21). The accepted pitch named eight
 * places and its one story scene listed two. #224 let every place be designed for that scene, and then the scene timing
 * refused every slot at the other six ("placeId is not an accepted place for this source scene", five attempts), because
 * it still read the pitch's list. A design's scenes were checked against the pitch when it was accepted, so the timing
 * reads them: a slot may be at any accepted place whose design names the scene, and at no other.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilmScenePlan } from '../lib/projects/planning/film-plan.ts';
import { filmPlanFixture, sceneProposal } from './film-plan-fixture.mjs';
import { filmPlaceFixture } from './film-design-fixture.mjs';

test('a slot may be at an accepted place whose design names the scene, even when the pitch story lists only another place', () => {
  const m = filmPlanFixture();
  assert.deepEqual(m.pitch.story.map((row) => row.placeIds), [['hall'], ['hall']], 'the pitch story lists only the hall');
  const yard = { ...filmPlaceFixture(), id: 'yard', name: 'Yard', allowedSceneIds: m.notes.scenes.map((scene) => scene.id) };
  const material = { ...m, places: [...m.places, yard] };
  const proposal = sceneProposal(material);
  proposal.scenes[1].slots[1].placeId = 'yard';
  const plan = compileFilmScenePlan(proposal, material);
  assert.equal(plan.ok, true, plan.error);
  assert.equal(plan.value.scenes[1].slots[1].placeId, 'yard');

  const cellar = { ...filmPlaceFixture(), id: 'cellar', name: 'Cellar', allowedSceneIds: [m.notes.scenes[0].id] };
  const refused = sceneProposal({ ...m, places: [...m.places, cellar] });
  refused.scenes[1].slots[0].placeId = 'cellar';
  const no = compileFilmScenePlan(refused, { ...m, places: [...m.places, cellar] });
  assert.equal(no.ok, false, 'a place whose design does not name this scene is still refused');
  assert.match(no.error, /Scene 2 \(“# Hall again”\) can only be set in /);
});

/* Four Seasons take 7: "placeId is not an accepted place for this source scene" named neither the scene nor a place it could
   use, to the artist or to the planner asked to mend it. */
test('a shot set outside its scene\'s places is refused with the scene and the places it can use: ids for the planner, names for the artist', async () => {
  const { recompileFilmScenePlan } = await import('../lib/projects/planning/film-plan.ts');
  const { withoutPlannerIds } = await import('../lib/projects/planning/film-fix-note.ts');
  const m = filmPlanFixture(), [first, second] = m.notes.scenes.map((scene) => scene.id);
  const places = [...m.places, { ...filmPlaceFixture(), id: 'stone-yard', name: 'Yard', allowedSceneIds: [first, second] }, { ...filmPlaceFixture(), id: 'cellar', name: 'Cellar', allowedSceneIds: [first] }];
  const material = { ...m, places }, proposal = sceneProposal(material);
  proposal.scenes[1].slots[0].placeId = 'cellar'; proposal.scenes[1].slots[1].placeId = 'hall-inside';
  const read = compileFilmScenePlan(proposal, material);
  assert.equal(read.ok, false);
  assert.equal(read.error, 'The Film scene proposal: Scene 2 (“# Hall again”) can only be set in Hall (placeId "hall") and Yard (placeId "stone-yard"), but shot 1 is set in Cellar (placeId "cellar") and shot 2 is set in a place this film does not have (placeId "hall-inside").');
  const artist = 'The Film scene proposal: Scene 2 (“# Hall again”) can only be set in Hall and Yard, but shot 1 is set in Cellar and shot 2 is set in a place this film does not have.';
  assert.equal(withoutPlannerIds(read.error), artist);
  assert.equal(recompileFilmScenePlan(proposal, material).error, artist, 'the artist\'s own rearranged timing reads names');
  assert.equal(withoutPlannerIds(read.error.slice(0, read.error.indexOf('stone-yard') + 4)), 'The Film scene proposal: Scene 2 (“# Hall again”) can only be set in Hall and Yard', 'a message cut mid-id leaves no id behind');
});
