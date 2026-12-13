import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilmScenePlan, compileFilmShotPlan, readFilmShotPlan, recompileFilmShotPlanV2, filmDirectorScenes, filmShotProposalRow } from '../lib/projects/planning/film-plan.ts';
import { compileFilmBlocking, parseFilmBlockingV1, filmBlockingAnswer, filmBlockingRuns, filmSetupSightlines, filmBlockingGenerationSchemaV2 } from '../lib/projects/planning/film-blocking.ts';
import { createFilmShotProposal, readFilmShotProposal } from '../lib/projects/planning/film-shot-proposal.ts';
import { filmDirectorSceneId } from '../lib/projects/film-board-types.ts';
import { planningJsonValue, planningSha } from '../lib/projects/planning/staleness.ts';
import { filmPlanFixture, sceneProposal, blockingProposal, shotProposalV2 } from './film-plan-fixture.mjs';

const ok = (result) => { assert.equal(result.ok, true, result.error ?? JSON.stringify(result.errors)); return result.value; };
const refused = (result, pattern) => { assert.equal(result.ok, false, 'expected a refusal'); if (pattern) assert.match(result.error, pattern); };
function setup() {
  const m = filmPlanFixture();
  const plan = ok(compileFilmScenePlan(sceneProposal(m), m));
  const unit = plan.scenes[0];
  return { m, plan, unit, ctx: { unit, directorScenes: filmDirectorScenes(plan), material: m } };
}

test('a blocking answer compiles with code filling the scene, place, slots, location, time of day and set-up ids', () => {
  const { m, unit, ctx } = setup();
  const blocking = ok(compileFilmBlocking(blockingProposal(m), ctx));
  assert.deepEqual(filmBlockingRuns(ctx.directorScenes, unit).map((run) => [run.placeId, run.firstSlot, run.slotCount]), [['hall', 0, 2]]);
  const scene = blocking.scenes[0];
  assert.equal(scene.directorSceneId, filmDirectorSceneId(unit.sceneId, 1));
  assert.deepEqual([scene.placeId, scene.locationId, scene.timeOfDay, scene.firstSlot, scene.slotCount], ['hall', null, 'night', 0, 2]);
  assert.deepEqual(scene.setups.map((setup) => setup.id), ['1A', '1B']);
  assert.deepEqual(ok(parseFilmBlockingV1(JSON.parse(JSON.stringify(blocking)), ctx)), blocking);
  /* The artist's edit is the answer again, compiled: identical when nothing changed. */
  assert.deepEqual(ok(compileFilmBlocking(filmBlockingAnswer(blocking), ctx)), blocking);
  assert.deepEqual(filmSetupSightlines(blocking), { '1A': { 'steel door': 'right' }, '1B': { 'steel door': 'centre' } });
  /* A derived field cannot be relabelled. */
  for (const mutate of [(b) => { b.scenes[0].timeOfDay = 'dawn'; }, (b) => { b.scenes[0].setups[1].id = '1C'; }, (b) => { b.scenes[0].placeId = 'yard'; }, (b) => { b.scenes[0].slotCount = 1; }]) {
    const tampered = structuredClone(blocking); mutate(tampered); refused(parseFilmBlockingV1(tampered, ctx), /derived|must be|is set in/);
  }
});

test('the blocking holds each scene to its place, cast and slots', () => {
  const { m, ctx } = setup();
  const answer = (mutate) => { const value = blockingProposal(m); mutate(value.scenes[0], value); return compileFilmBlocking(value, ctx); };
  refused(answer((s) => { s.zones = []; }), /each piece/);
  refused(answer((s) => { s.zones[0].furniture = 'oak desk'; }), /zones\[0\]\.furniture/);
  refused(answer((s) => { s.zones[0].x = 3; }), /x/);
  refused(answer((s) => { s.setups.reverse(); }), /wide set-up/);
  refused(answer((s) => { s.setups.push({ kind: 'wide', from: null, toward: 'steel door', facetId: null }); }), /one wide/);
  refused(answer((s) => { s.setups[1] = { kind: 'side', from: null, toward: 'steel door', facetId: null }; }), /from/);
  refused(answer((s) => { s.setups[1].facetId = 'nowhere'; }), /facetId/);
  refused(answer((s) => { s.cast[0].characterId = 'stranger'; }), /characterId/);
  refused(answer((s) => { s.cast[0].path = [{ slot: 7, zone: 'steel door' }]; }), /slot/);
  refused(answer((s) => { s.axis = { a: 'steel door', b: 'steel door' }; }), /two different ends/);
  refused(answer((_, value) => { value.scenes.push(value.scenes[0]); }), /scenes/);
});

test('a version-2 shot list derives placement, presence, facet and destination from its continuity, and reads byte for byte', () => {
  const { m, plan, ctx } = setup();
  const blocking = ok(compileFilmBlocking(blockingProposal(m), ctx));
  const shots = ok(compileFilmShotPlan(shotProposalV2(m), plan, m, blocking));
  assert.equal(shots.version, 2);
  assert.equal(shots.blockingSha256, planningSha(planningJsonValue(blocking)));
  assert.deepEqual(shots.blocking, blocking);
  const [wide, closer] = shots.shots;
  assert.deepEqual([wide.visual.placement, closer.visual.placement], ['right', 'centre'], 'the door is right of centre in the wide and centred by the closer view');
  assert.deepEqual(wide.visual.presence, { kind: 'cast', characterId: 'person-1', wardrobe: 'upper' });
  assert.deepEqual([wide.visual.facetId, wide.visual.placeId, wide.visual.motion.destination], [null, 'hall', 'steel door']);
  assert.deepEqual(wide.continuity.setupId, '1A');
  assert.deepEqual(ok(readFilmShotPlan(JSON.parse(JSON.stringify(shots)), plan, m)), shots);
  assert.deepEqual(filmShotProposalRow(wide, 2).visual, { frame: wide.visual.frame, head: null, gazeTarget: null, action: 'He waits.', props: [], words: wide.visual.words,
    motion: { subject: wide.visual.motion.subject, envStems: [], move: 'push-in' }, lane: 'i2v' });
  /* What code derives cannot be stored otherwise, and the carried blocking is held to its hash and its bytes. */
  for (const mutate of [(s) => { s.shots[0].visual.placement = 'left'; }, (s) => { s.shots[0].visual.motion.destination = 'ceiling lamp'; }, (s) => { s.blocking.scenes[0].zones[0].x = -1; },
    (s) => { s.blockingSha256 = 'a'.repeat(64); }, (s) => { delete s.shots[0].continuity; }, (s) => { s.shots[0].continuity.setupId = '9Z'; }]) {
    const tampered = JSON.parse(JSON.stringify(shots)); mutate(tampered); refused(readFilmShotPlan(tampered, plan, m));
  }
  /* A version-2 answer needs its blocking, and holds to it: no placement, presence or destination of its own. */
  refused(compileFilmShotPlan(shotProposalV2(m), plan, m), /blocking/);
  const extra = shotProposalV2(m); extra.shots[0].visual.placement = 'left'; refused(compileFilmShotPlan(extra, plan, m, blocking), /placement/);
  const stranger = shotProposalV2(m); stranger.shots[0].continuity.cast[0].start = { zone: 'oak desk', facing: null, holding: null, eyeline: null };
  refused(compileFilmShotPlan(stranger, plan, m, blocking), /zone/);
  /* The recorded preview composes from the derived picture and reads back exactly. */
  const proposal = ok(createFilmShotProposal(shots, plan, m, { runSeed: 9, names: ['Zero'], wardrobeReferenceSha256ByCharacter: {} }));
  assert.deepEqual(proposal.preview.shots.map((row) => row.picture.subjectPlacement), ['right', 'centred']);
  assert.deepEqual(ok(readFilmShotProposal(JSON.parse(JSON.stringify(proposal)), plan, m)), proposal);
});

test("an artist's edit of a version-2 list re-derives code's fields from the edited continuity and refuses anything else", () => {
  const { m, plan, ctx } = setup();
  const blocking = ok(compileFilmBlocking(blockingProposal(m), ctx));
  const shots = ok(compileFilmShotPlan(shotProposalV2(m), plan, m, blocking));
  const edit = JSON.parse(JSON.stringify(shots));
  edit.shots[0].visual.words = 'A man waits beside the steel door.';
  edit.shots[1].continuity.setupId = '1A';
  edit.shots[1].visual.placement = 'left';
  const recompiled = ok(recompileFilmShotPlanV2(edit, plan, m, blocking));
  assert.equal(recompiled.shots[0].visual.words, 'A man waits beside the steel door.');
  assert.equal(recompiled.shots[1].visual.placement, 'right', 'the side of frame follows the edited set-up, never the copy the editor held');
  const line = JSON.parse(JSON.stringify(shots)); line.shots[0].dialogue[0].line.text = 'Changed line';
  refused(recompileFilmShotPlanV2(line, plan, m, blocking), /changed a source line/);
  const other = ok(compileFilmBlocking({ ...blockingProposal(m), scenes: [{ ...blockingProposal(m).scenes[0], zones: [{ furniture: 'steel door', x: -2, depth: 0 }] }] }, ctx));
  refused(recompileFilmShotPlanV2(JSON.parse(JSON.stringify(shots)), plan, m, other), /blocking|derived/);
});

test('the decoder holds each blocking scene to its own place and shots, so a scene that walks through places cannot borrow another place\'s furniture or shots', () => {
  /* The first live 35B run (2026-11-19): one Director scene walking through two places is two blocking scenes. film-blocking@2: each place as its picture shows it. */
  const measure = (marks) => ({ sha256: 'd'.repeat(64), pictureSha256: 'e'.repeat(64), marks: marks.map((furniture, at) => ({ furniture, box: [100 + at * 300, 200, 300 + at * 300, 600 + at * 100] })) });
  const ctx = {
    unit: { sceneId: 'u1', slots: [{ placeId: 'meadow' }, { placeId: 'brook' }, { placeId: 'brook' }] },
    directorScenes: [{ id: 'd1', unitSceneId: 'u1', title: 'Spring', intention: 'She crosses the thaw.', firstSlot: 0, slotCount: 3 }],
    material: {
      places: [{ id: 'meadow', name: 'Meadow', furniture: ['old gate'], facets: [] }, { id: 'brook', name: 'Brook', furniture: ['stepping stones', 'willow'], facets: [{ id: 'bank' }] }],
      presence: { people: [{ characterId: 'c1' }] }, props: { props: [] },
    },
    readings: { meadow: measure(['old gate']), brook: measure(['stepping stones', 'willow']) },
  };
  const scenes = filmBlockingGenerationSchemaV2(ctx).properties.scenes.prefixItems;
  assert.equal(scenes.length, 2, 'one exact shape per blocking scene, in order');
  const shape = (at) => scenes[at].properties;
  assert.deepEqual(shape(0).wide.properties.toward.enum, ['old gate']);
  assert.deepEqual(shape(1).wide.properties.toward.enum, ['stepping stones', 'willow']);
  const path = (at) => shape(at).cast.prefixItems[0].anyOf[1].properties.path.prefixItems.map((step) => step.anyOf[1].properties.slot.enum);
  assert.deepEqual(path(0), [[0]]);
  assert.deepEqual(path(1), [[1], [2]]);
  assert.deepEqual(shape(1).views.items.anyOf.map((view) => view.properties.facetId.enum), [[null, 'bank'], [null, 'bank']]);
  const pairs = (at) => shape(at).axis.anyOf.map((pair) => [pair.properties.a.const, pair.properties.b.const]);
  assert.deepEqual(pairs(0), [['old gate', 'c1'], ['c1', 'old gate']]);
  assert.ok(pairs(1).every(([a, b]) => a !== b), 'an axis always has two different ends');
});
