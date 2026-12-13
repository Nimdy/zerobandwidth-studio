/**
 * A WALK THAT ENDS BEHIND A FRONTAL STILL NAMES NO END (film-panel@12, Four Seasons take 7, 2026-11-23, MEASURED_REFERENCE
 * §8dk). Take 7's farmhouse picture looks at the house from the meadow, so leaving it means walking toward the lens; a
 * still facing her to the lens draws her already past the step or the gate her plan sends her to, and "bndwdth walks
 * forward and arrives at the wooden gate" turned her round and walked her back into the house (wrong way 3 of 4 at the
 * seeds nobody picked). "bndwdth walks forward." walked her on toward the lens 4 of 4 there, 6 of 6 with each shot's own
 * seed. The composer leaves the walk's end out when the still is frontal and the end is furniture deeper than the place's
 * nearest depth band; @11 and earlier proposals recompose as recorded.
 *
 * The fixture is take 7 itself (`fixtures/film-take7-walks.json`), read on 2026-11-23 through the app's GET routes: its
 * accepted shot list's exact content (plan and recorded preview) and the plan material its recorded inputs name (the notes,
 * the chosen pitch, style, presence, places and props, each the accepted version with the recorded content sha, the
 * project's clock and cast policy, and the scene timing). The real composer runs on it. Shot 31 of take 3 rides along for
 * the gaze the first matcher caught.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { composeFilmScene, filmWalkEndBehindFrontal } from '../lib/projects/planning/film-compose.ts';
import { readFilmShotProposal, createFilmShotProposal, filmPreviewContextOf } from '../lib/projects/planning/film-shot-proposal.ts';
import { blockingSceneOfSlot, continuityFacesAwayToward } from '../lib/projects/planning/film-continuity.ts';
import { planningJsonValue, planningSha } from '../lib/projects/planning/staleness.ts';

const fx = JSON.parse(readFileSync(new URL('./fixtures/film-take7-walks.json', import.meta.url), 'utf8'));
const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const shotOf = (proposal, n) => proposal.preview.shots.find((shot) => shot.slot === n - 1);
const recorded = () => good(readFilmShotProposal(fx.content, fx.scenePlan, fx.material));
/* A new composition, as an artist's edit or a rebuilt list makes: the current composer, or the version named. */
const current = (composerVersion) => good(createFilmShotProposal(recorded().plan, fx.scenePlan, fx.material, filmPreviewContextOf(fx.content.preview),
  ...(composerVersion ? [composerVersion] : [])));
const composed = (composerVersion) => good(composeFilmScene({ shots: recorded().plan, scenePlan: fx.scenePlan, material: fx.material, artifactId: 'film-artifact',
  runSeed: fx.content.preview.runSeed, names: fx.content.preview.names, referenceSha256ByCharacter: fx.content.preview.wardrobeReferenceSha256ByCharacter,
  trainedAdapters: fx.content.preview.trainedAdapters, ...(composerVersion ? { composerVersion } : {}) }));
const LISTED = [2, 4, 5, 7, 10, 12, 15, 29, 30, 32, 38];
/* The take-7 farmhouse scene as its blocking measured it: door, step and gate in the middle band, the path nearest. */
const FARMHOUSE = fx.content.plan.blocking.scenes.find((scene) => scene.placeId === 'stone-farmhouse');
const plan = (subject) => ({ presence: { kind: 'cast', characterId: 'p', wardrobe: 'upper' }, lane: 'i2v',
  motion: { subject, envStems: [], move: 'pull-back', destination: null, basis: 'film' } });
const behind = (subject, over = {}) => filmWalkEndBehindFrontal({ version: 'film-panel@12', presence: 'cast', head: null, plan: plan(subject), scene: FARMHOUSE, ...over });

test('the fixture is take 7 as accepted, and its film-panel@11 shot list still reads byte for byte', () => {
  assert.equal(fx.source.shots.status, 'accepted');
  assert.equal(planningSha(planningJsonValue(fx.content)), fx.source.shots.contentSha, 'the fixture holds the accepted bytes');
  assert.equal(fx.content.preview.composerVersion, 'film-panel@11');
  const read = recorded();
  assert.equal(planningSha(planningJsonValue(read)), fx.source.shots.contentSha, 'reading it changes no byte, so no plan hash moves');
  assert.deepEqual(FARMHOUSE.zones.map((zone) => [zone.furniture, zone.depth]), [['wooden gate', 1], ['straight stone path', 0],
    ['weathered stone step', 1], ['heavy wooden door', 1], ['single iron lantern', 2], ['wooden bench', 1]], 'the measured bands (§8cu)');
  const at11 = composed('film-panel@11');
  for (const n of LISTED) {
    const was = shotOf(fx.content, n), now = at11.shots.find((shot) => shot.slot === n - 1);
    assert.equal(now.motionInstruction, was.motionInstruction, `shot ${n}: @11 motion words as recorded`);
    assert.equal(now.stillInstruction, was.stillInstruction, `shot ${n}: @11 still words as recorded`);
  }
  assert.equal(shotOf(fx.content, 2).motionInstruction, 'bndwdth walks forward and arrives at the weathered stone step. Dawn light washes over the straight stone path. The weathered stone step shows years of erosion.');
  assert.equal(shotOf(fx.content, 4).motionInstruction, 'bndwdth walks forward and arrives at the wooden gate. Dawn light spills across the damp earth. Cherry blossom petals carpet the straight stone path.');
  assert.equal(at11.notes.some((note) => note.code === 'walk-end-behind'), false);
});

test('film-panel@12 leaves the walk\'s end out of shots 2 and 4 of take 7, and changes no other word of its 40 shots', () => {
  /* Composed at @12 by name: @13 (film-sentence-joins.test.mjs) also changes the still words of shots 16 and 17. */
  const was = recorded(), now = current('film-panel@12');
  assert.equal(now.preview.composerVersion, 'film-panel@12', 'the proposal records the composer that wrote it');
  assert.equal(shotOf(now, 2).motionInstruction, 'bndwdth walks forward. Dawn light washes over the straight stone path. The weathered stone step shows years of erosion.');
  assert.equal(shotOf(now, 4).motionInstruction, 'bndwdth walks forward. Dawn light spills across the damp earth. Cherry blossom petals carpet the straight stone path.');
  for (const shot of now.preview.shots) {
    const before = was.preview.shots.find((row) => row.slot === shot.slot);
    if (shot.slot !== 1 && shot.slot !== 3) assert.equal(shot.motionInstruction, before.motionInstruction, `shot ${shot.slot + 1}: motion unchanged`);
    assert.equal(shot.stillInstruction, before.stillInstruction, `shot ${shot.slot + 1}: still unchanged`);
    assert.equal(shot.sketchPrompt, before.sketchPrompt, `shot ${shot.slot + 1}: sketch unchanged`);
    assert.deepEqual(shot.adapter, before.adapter, `shot ${shot.slot + 1}: the trained adapter, and its trigger as the subject, unchanged`);
  }
  const notes = now.preview.notes.filter((note) => note.code === 'walk-end-behind');
  assert.deepEqual(notes.map((note) => note.message.match(/^Shot (\d+):/)[1]), ['2', '4']);
  assert.match(notes[0].message, /\(“and arrives at the weathered stone step”\)/);
  assert.match(notes[1].message, /\(“and arrives at the wooden gate”\)/);
  const board = composed('film-panel@12');
  assert.equal(board.shots[1].panel.plan.motion.subject, 'She walks forward.', 'the board draws the line the clip binds');
  assert.equal(board.shots[1].panel.film.draftInstructions.motion, shotOf(now, 2).motionInstruction);
  assert.ok(readFilmShotProposal(JSON.parse(JSON.stringify(now)), fx.scenePlan, fx.material).ok, 'the @12 proposal reads back as recorded');
});

test('what take 7 measured right is kept: back views to deeper furniture, a frontal end in the nearest band, no end at all', () => {
  const now = current(), notes = now.preview.notes;
  const fromBehind = (n) => notes.some((note) => note.code === 'seen-from-behind' && note.message.startsWith(`Shot ${n}:`));
  /* Back views walking to furniture deeper than the path: the clip walks her away, which is right. */
  for (const [n, end] of [[12, 'onto the wooden jetty'], [15, 'to the fixed bench'], [29, 'toward the flat granite bench'], [32, 'onto the stone pathway'], [38, 'to the heavy wooden door']]) {
    assert.ok(fromBehind(n), `shot ${n} is composed from behind`);
    assert.ok(shotOf(now, n).motionInstruction.includes(end), `shot ${n} keeps "${end}"`);
  }
  /* Frontal, ending at the near end of the bridge, the bridge scene's nearest band: kept, and she walked back to it as the story needs. */
  assert.equal(fromBehind(30), false);
  assert.match(shotOf(now, 30).motionInstruction, /walks toward the near end of a bridge/);
  /* Shot 7: frontal with no end, the positive control. Shot 10: a bare "away" (R1b, not shipped). Shot 5: the same-zone back view (R2, not shipped). */
  assert.equal(shotOf(now, 7).motionInstruction, shotOf(fx.content, 7).motionInstruction);
  assert.match(shotOf(now, 10).motionInstruction, /^bndwdth walks away along the straight stone path/);
  assert.ok(fromBehind(5));
  assert.match(shotOf(now, 5).stillInstruction, /The woman is seen from behind\./);
  for (const n of [5, 7, 10, 12, 15, 29, 30, 32, 38]) assert.equal(notes.some((note) => note.code === 'walk-end-behind' && note.message.startsWith(`Shot ${n}:`)), false, `shot ${n}`);
});

test('the measured line loses its arrival clause and keeps the walk word for word', () => {
  for (const [line, kept, removed] of [
    ['She walks forward and arrives at the weathered stone step.', 'She walks forward.', ['and arrives at the weathered stone step']],
    ['She walks forward and arrives at the wooden gate.', 'She walks forward.', ['and arrives at the wooden gate']],
    ['She walks on and reaches the wooden gate.', 'She walks on.', ['and reaches the wooden gate']],
    ['She walks past the wooden bench toward the wooden gate.', 'She walks past the wooden bench.', ['toward the wooden gate']],
    ['She steps down onto the weathered stone step and looks toward the straight stone path.', 'She steps down and looks toward the straight stone path.', ['onto the weathered stone step']],
    ['She walks up to the heavy wooden door, pausing at the threshold.', 'She walks, pausing at the threshold.', ['up to the heavy wooden door']],
  ]) {
    const result = behind(line);
    assert.ok(result, line);
    assert.equal(result.plan.motion.subject, kept);
    assert.deepEqual(result.removed, removed);
    assert.deepEqual({ ...result.plan.motion, subject: line }, plan(line).motion, 'only the subject line changes');
  }
  assert.equal(behind('She walks forward and arrives at the wooden gate.', { head: 'to-camera' })?.plan.motion.subject, 'She walks forward.', 'to-camera is frontal');
});

test('only a frontal single person, only deeper than the nearest band, and only from film-panel@12', () => {
  const line = 'She walks forward and arrives at the wooden gate.';
  for (const head of ['from-behind', 'profile-left', 'profile-right', 'three-quarter-left', 'three-quarter-right']) assert.equal(behind(line, { head }), null, head);
  for (const presence of ['ensemble', 'cast-distant', 'anonymous', 'none']) assert.equal(behind(line, { presence }), null, presence);
  for (const version of ['film-panel@6', 'film-panel@9', 'film-panel@10', 'film-panel@11']) assert.equal(behind(line, { version }), null, version);
  assert.equal(behind(line, { scene: null }), null, 'a list planned without a blocking has no bands');
  assert.equal(behind('She walks toward the straight stone path.'), null, 'the path is the nearest band');
  assert.equal(behind(line, { scene: { zones: FARMHOUSE.zones.map((zone) => ({ ...zone, depth: 1 })) } }), null, 'one band: nothing deeper');
  assert.equal(behind('She walks onto the wooden gate post.'), null, 'a longer name is not the furniture');
  assert.equal(behind('She arrives at the wooden gate.'), null, 'a line whose verb is the arrival keeps it (unmeasured)');
});

test('a gaze, a turn and a reach are not where a walk ends (take 3 shot 31)', () => {
  const t3 = fx.take3Shot31;
  const line = t3.visual.motion.subject, scene = t3.scene, cast = (subject, head = null) => filmWalkEndBehindFrontal({ version: 'film-panel@12', presence: 'cast', head, plan: plan(subject), scene });
  assert.equal(line, 'She pivots at the timber entrance, gazing out toward the snowy path.');
  assert.equal(scene.zones.find((zone) => zone.furniture === 'snowy path').depth > Math.min(...scene.zones.map((zone) => zone.depth)), true, 'the snowy path is deeper than the nearest band');
  /* Take 3 drew this still frontal (film-panel@4, "the face large enough to read clearly"); the gaze stays. */
  assert.match(t3.recorded.stillInstruction, /the face large enough to read clearly/);
  assert.equal(cast(line), null, 'the gaze toward the snowy path stays');
  assert.equal(continuityFacesAwayToward(t3.continuity, scene), 'heavy timber door', 'and from @6 its still is composed from behind, so @12 is never asked');
  for (const kept of ['She walks out gazing toward the snowy path.', 'She steps forward to look toward the lit window.', 'She walks slowly, then turns toward the snowy path.',
    'She walks on and reaches toward the lit window.', 'She stops by the stone step, facing toward the snowy path.']) assert.equal(cast(kept), null, kept);
  assert.equal(cast('She walks out toward the snowy path.')?.plan.motion.subject, 'She walks out.', 'the same place, as a walk\'s end, goes');
});

test('the shot\'s own blocking scene decides the bands', () => {
  const blocking = fx.content.plan.blocking;
  assert.equal(blockingSceneOfSlot(blocking, 1).placeId, 'stone-farmhouse');
  assert.equal(blockingSceneOfSlot(blocking, 29).placeId, 'maple-forest-bridge');
  const bridge = blockingSceneOfSlot(blocking, 29);
  const nearest = Math.min(...bridge.zones.map((zone) => zone.depth));
  assert.equal(bridge.zones.find((zone) => zone.furniture === 'near end of a bridge').depth, nearest, 'shot 30\'s end stands in the bridge picture\'s nearest band');
});
