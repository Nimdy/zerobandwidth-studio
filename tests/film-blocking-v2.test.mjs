/**
 * `film-blocking@2` (2026-11-19, MEASURED_REFERENCE §8cu): the zones come from each place's reading, not from the
 * planner; the answer cannot carry zones; a mark the picture does not show cannot be stood at; the decoder shape is
 * exactly as strict as the reader, element by element; version 1 reads as it always has; and every continuity check
 * runs on the derived zones.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilmScenePlan, compileFilmShotPlan, readFilmShotPlan, filmDirectorScenes } from '../lib/projects/planning/film-plan.ts';
import { compileFilmBlocking, compileFilmBlockingV2, filmBlockingAnswerV2, filmBlockingGenerationSchemaV2, filmBlockingV2Findings, filmSetupSightlines, parseFilmBlocking, parseFilmBlockingV1,
  parseFilmBlockingV2 } from '../lib/projects/planning/film-blocking.ts';
import { blockingLineFindings, continuityFindings, screenSide } from '../lib/projects/planning/film-continuity.ts';
import { composeFilmScene } from '../lib/projects/planning/film-compose.ts';
import { withArticle } from '../lib/projects/planning/director-motion.ts';
import { filmPlanFixture, sceneProposal, blockingProposal, blockingProposalV2, hallMeasure, shotProposalV2 } from './film-plan-fixture.mjs';

const ok = (result) => { assert.equal(result.ok, true, result.error ?? JSON.stringify(result.errors)); return result.value; };
const refused = (result, pattern) => { assert.equal(result.ok, false, 'expected a refusal'); if (pattern) assert.match(result.error, pattern); };
function setup(measure = hallMeasure()) {
  const m = filmPlanFixture();
  const plan = ok(compileFilmScenePlan(sceneProposal(m), m));
  const unit = plan.scenes[0];
  return { m, plan, unit, ctx: { unit, directorScenes: filmDirectorScenes(plan), material: m, readings: { hall: measure } } };
}

test('the zones are derived from the reading; the answer names the line, the views and the paths among what the picture shows', () => {
  const { m, ctx } = setup();
  const blocking = ok(compileFilmBlockingV2(blockingProposalV2(m), ctx));
  const scene = blocking.scenes[0];
  assert.equal(blocking.version, 2);
  assert.deepEqual(scene.zones, [{ furniture: 'steel door', x: 1, depth: 1 }], 'the box centre at 0.73 of the width is right of centre; one mark is the middle band');
  assert.deepEqual(scene.unseen, []);
  assert.deepEqual(scene.reading, hallMeasure());
  assert.deepEqual(scene.setups.map((setup) => [setup.id, setup.kind, setup.from, setup.toward]), [['1A', 'wide', null, 'steel door'], ['1B', 'closer', null, 'steel door']]);
  assert.deepEqual(scene.cast, [{ characterId: 'person-1', entry: 'steel door', path: [], exit: null }]);
  assert.deepEqual(filmSetupSightlines(blocking), { '1A': { 'steel door': 'right' }, '1B': { 'steel door': 'centre' } });
  /* The same box read further left is another zone: the zones follow the picture, never the answer. */
  const left = ok(compileFilmBlockingV2(blockingProposalV2(m), { ...ctx, readings: { hall: hallMeasure([100, 300, 160, 800]) } }));
  assert.deepEqual(left.scenes[0].zones, [{ furniture: 'steel door', x: -2, depth: 1 }]);
  assert.deepEqual(filmSetupSightlines(left)['1A'], { 'steel door': 'left' });
});

test('the answer cannot carry zones: a planner that lays the furniture is refused, by the reader and by the decoder shape', () => {
  const { m, ctx } = setup();
  const invented = blockingProposalV2(m); invented.scenes[0].zones = [{ furniture: 'steel door', x: -2, depth: 0 }];
  refused(compileFilmBlockingV2(invented, ctx), /unsupported fields \["zones"\]/);
  const schema = filmBlockingGenerationSchemaV2(ctx).properties.scenes.prefixItems[0];
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties), ['axis', 'cameraSide', 'wide', 'views', 'cast'], 'no zones in the decoder shape');
  /* A version-1 answer (zones laid by the planner) is not a version-2 answer. */
  refused(compileFilmBlockingV2(blockingProposal(m), ctx), /version|unsupported/);
});

test('a mark the picture does not show cannot be stood at, entered, left, looked toward or put on the line', () => {
  const m = filmPlanFixture();
  m.places[0] = { ...m.places[0], paragraph: 'A concrete hall with a steel door, an iron stair and a ceiling lamp.', furniture: ['steel door', 'iron stair'] };
  const plan = ok(compileFilmScenePlan(sceneProposal(m), m)), unit = plan.scenes[0];
  const measure = { ...hallMeasure(), marks: [{ furniture: 'steel door', box: [700, 300, 760, 800] }, { furniture: 'iron stair', box: null }] };
  const ctx = { unit, directorScenes: filmDirectorScenes(plan), material: m, readings: { hall: measure } };
  const blocking = ok(compileFilmBlockingV2(blockingProposalV2(m), ctx));
  assert.deepEqual([blocking.scenes[0].zones.map((zone) => zone.furniture), blocking.scenes[0].unseen], [['steel door'], ['iron stair']]);
  const answer = (mutate) => { const value = blockingProposalV2(m); mutate(value.scenes[0]); return compileFilmBlockingV2(value, ctx); };
  refused(answer((s) => { s.cast[0].entry = 'iron stair'; }), /entry/);
  refused(answer((s) => { s.cast[0].exit = 'iron stair'; }), /exit/);
  refused(answer((s) => { s.cast[0].path[1] = { slot: 1, zone: 'iron stair' }; }), /zone/);
  refused(answer((s) => { s.wide.toward = 'iron stair'; }), /toward/);
  refused(answer((s) => { s.views[0].toward = 'iron stair'; }), /toward/);
  refused(answer((s) => { s.axis = { a: 'iron stair', b: 'person-1' }; }), /axis\.a/);
  const schema = filmBlockingGenerationSchemaV2(ctx).properties.scenes.prefixItems[0].properties;
  assert.deepEqual(schema.wide.properties.toward.enum, ['steel door']);
  assert.deepEqual(schema.cast.prefixItems[0].anyOf[1].properties.exit.enum, [null, 'steel door']);
  /* The artist reads it as a report, never as a refusal of the blocking. */
  assert.deepEqual(filmBlockingV2Findings(blocking, m).map((row) => [row.code, row.severity]), [['BLOCK-UNSEEN', 'report']]);
  /* Nothing shown: nobody can be placed, so neither the reader nor the decoder offers an answer. */
  const blind = { ...ctx, readings: { hall: { ...measure, marks: measure.marks.map((mark) => ({ ...mark, box: null })) } } };
  refused(compileFilmBlockingV2(blockingProposalV2(m), blind), /shows none of its furniture/);
  assert.throws(() => filmBlockingGenerationSchemaV2(blind), /shows none of its furniture/);
});

test('with no reading the blocking cannot be compiled or decoded: it waits, never invents', () => {
  const { m, ctx } = setup();
  const { readings: _readings, ...unread } = ctx;
  refused(compileFilmBlockingV2(blockingProposalV2(m), unread), /has not been read/);
  assert.throws(() => filmBlockingGenerationSchemaV2(unread), /has not been read/);
  refused(compileFilmBlockingV2(blockingProposalV2(m), { ...ctx, readings: { hall: { ...hallMeasure(), marks: [{ furniture: 'oak desk', box: null }] } } }), /reading marks\[0\]/);
});

test('a stored version-2 blocking reads back byte for byte, from its own reading or against the decision\'s; a derived field cannot be relabelled', () => {
  const { m, ctx } = setup();
  const blocking = ok(compileFilmBlockingV2(blockingProposalV2(m), ctx));
  const { readings: _readings, ...carried } = ctx;
  assert.deepEqual(ok(parseFilmBlockingV2(JSON.parse(JSON.stringify(blocking)), carried)), blocking, 'the shot list reads it from the reading it carries');
  assert.deepEqual(ok(parseFilmBlocking(JSON.parse(JSON.stringify(blocking)), ctx)), blocking, 'a decision reads it against its recorded reading');
  assert.deepEqual(ok(compileFilmBlockingV2(ok(filmBlockingAnswerV2(blocking, ctx)), ctx)), blocking, 'the artist\'s edit is the answer again');
  for (const mutate of [(b) => { b.scenes[0].zones[0].x = -1; }, (b) => { b.scenes[0].zones[0].depth = 0; }, (b) => { b.scenes[0].unseen = ['steel door']; },
    (b) => { b.scenes[0].reading.marks[0].box = [100, 300, 160, 800]; }, (b) => { b.scenes[0].setups[1].id = '1C'; }, (b) => { b.scenes[0].timeOfDay = 'dawn'; },
    (b) => { b.scenes[0].cast[0].path = [{ slot: 1, zone: 'steel door' }, { slot: 0, zone: 'steel door' }]; }]) {
    const tampered = structuredClone(blocking); mutate(tampered); refused(parseFilmBlocking(tampered, carried));
  }
  /* Against the decision's reading, a blocking derived from another picture is refused. */
  refused(parseFilmBlocking(JSON.parse(JSON.stringify(blocking)), { ...ctx, readings: { hall: hallMeasure([100, 300, 160, 800]) } }), /derived/);
  refused(parseFilmBlocking(JSON.parse(JSON.stringify(blocking)), { ...ctx, readings: { hall: { ...hallMeasure(), sha256: 'c'.repeat(64) } } }), /derived/);
  /* The edit shape holds a person, a shot and the wide exactly as the answer does: nothing is silently dropped. */
  const stranger = structuredClone(blocking); stranger.scenes[0].cast[0].characterId = 'stranger';
  refused(filmBlockingAnswerV2(stranger, ctx), /not in the film's cast/);
  const lateStep = structuredClone(blocking); lateStep.scenes[0].cast[0].path = [{ slot: 7, zone: 'steel door' }];
  refused(filmBlockingAnswerV2(lateStep, ctx), /not one of this scene's shots/);
});

test('a version-1 blocking reads exactly as before, through the version reader too', () => {
  const { m, ctx } = setup();
  const { readings: _readings, ...v1ctx } = ctx;
  const blocking = ok(compileFilmBlocking(blockingProposal(m), v1ctx));
  const stored = JSON.parse(JSON.stringify(blocking));
  assert.deepEqual(ok(parseFilmBlocking(stored, v1ctx)), ok(parseFilmBlockingV1(stored, v1ctx)));
  assert.deepEqual(ok(parseFilmBlocking(stored, ctx)), blocking, 'the readings a decision holds do not touch a version-1 blocking');
  assert.equal(JSON.stringify(ok(parseFilmBlocking(stored, v1ctx))), JSON.stringify(stored));
  refused(parseFilmBlocking({ ...stored, scenes: [{ ...stored.scenes[0], zones: [] }] }, v1ctx), /each piece/);
});

test('every continuity check runs on the derived zones: sides, the line, findings and a version-2 shot list planned from it', () => {
  const { m, plan, ctx } = setup();
  const blocking = ok(compileFilmBlockingV2(blockingProposalV2(m), ctx));
  const scene = blocking.scenes[0];
  assert.equal(screenSide('steel door', scene.setups[0], scene), 'right');
  assert.deepEqual(blockingLineFindings(blocking), []);
  const shots = ok(compileFilmShotPlan(shotProposalV2(m), plan, m, blocking));
  assert.deepEqual(shots.shots.map((shot) => shot.visual.placement), ['right', 'centre']);
  assert.deepEqual(ok(readFilmShotPlan(JSON.parse(JSON.stringify(shots)), plan, m)), shots, 'a shot list carrying a version-2 blocking reads back exactly');
  const input = { shots: shots.shots.map((shot) => ({ slot: shot.slot, title: shot.title, visual: shot.visual, continuity: shot.continuity })) };
  assert.deepEqual(continuityFindings(input, blocking).filter((row) => row.severity === 'block'), []);
  const moved = structuredClone(input); moved.shots[0].continuity.cast[0].end = { ...moved.shots[0].continuity.cast[0].end, holding: 'lamp' };
  assert.ok(continuityFindings(moved, blocking).some((row) => row.code === 'CONT-PROP'), 'the chain of states is read on the derived zones');
});

/* ------------------------------------------------------------------ the decoder is exactly as strict as the reader */

/** The subset of JSON Schema the pinned llama.cpp converter reads, with its semantics: prefixItems is a fixed sequence. */
function accepts(schema, value) {
  if (schema.anyOf) return schema.anyOf.some((each) => accepts(each, value));
  if (Object.hasOwn(schema, 'const')) return JSON.stringify(schema.const) === JSON.stringify(value);
  if (schema.enum) return schema.enum.some((each) => JSON.stringify(each) === JSON.stringify(value));
  const object = value !== null && typeof value === 'object' && !Array.isArray(value);
  if (schema.type === 'null') return value === null;
  if (schema.type === 'object') {
    if (!object) return false;
    if (schema.additionalProperties === false && Object.keys(value).some((key) => !Object.hasOwn(schema.properties, key))) return false;
    if ((schema.required ?? []).some((key) => !Object.hasOwn(value, key))) return false;
    return Object.entries(schema.properties).every(([key, each]) => !Object.hasOwn(value, key) || accepts(each, value[key]));
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) return false;
    if (schema.prefixItems) return value.length === schema.prefixItems.length && schema.prefixItems.every((each, at) => accepts(each, value[at]));
    if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
    if (schema.minItems !== undefined && value.length < schema.minItems) return false;
    return value.every((each) => accepts(schema.items, each));
  }
  throw new Error(`unsupported schema ${JSON.stringify(schema)}`);
}

test('the decoder shape and the reader agree on every answer, element by element (#134: a looser decoder burns retries)', () => {
  /* One Director scene walking through two places, two people, a facet, and a mark one picture does not show. */
  const measure = (marks) => ({ sha256: 'd'.repeat(64), pictureSha256: 'e'.repeat(64), marks });
  const ctx = {
    unit: { sceneId: 'u1', slots: [{ placeId: 'meadow' }, { placeId: 'brook' }, { placeId: 'brook' }] },
    directorScenes: [{ id: 'd1', unitSceneId: 'u1', title: 'Spring', intention: 'She crosses the thaw.', firstSlot: 0, slotCount: 3 }],
    material: {
      places: [{ id: 'meadow', name: 'Meadow', furniture: ['old gate', 'stile'], facets: [], timeOfDay: 'dawn' },
        { id: 'brook', name: 'Brook', furniture: ['stepping stones', 'willow', 'fallen log'], facets: [{ id: 'bank' }], timeOfDay: 'dawn' }],
      presence: { people: [{ characterId: 'c1' }, { characterId: 'c2' }] }, props: { props: [] },
    },
    readings: {
      meadow: measure([{ furniture: 'old gate', box: [400, 300, 600, 700] }, { furniture: 'stile', box: [100, 500, 200, 900] }]),
      brook: measure([{ furniture: 'stepping stones', box: [300, 600, 700, 990] }, { furniture: 'willow', box: [700, 100, 900, 650] }, { furniture: 'fallen log', box: null }]),
    },
  };
  const schema = filmBlockingGenerationSchemaV2(ctx);
  const base = () => ({ version: 2, sceneId: 'u1', scenes: [
    { axis: { a: 'old gate', b: 'c1' }, cameraSide: 'near', wide: { toward: 'old gate', facetId: null }, views: [], cast: [{ characterId: 'c1', entry: 'stile', path: [{ slot: 0, zone: 'old gate' }], exit: null }, null] },
    { axis: { a: 'stepping stones', b: 'willow' }, cameraSide: 'near', wide: { toward: 'willow', facetId: null }, views: [{ kind: 'closer', from: null, toward: 'willow', facetId: 'bank' }],
      cast: [{ characterId: 'c1', entry: 'stepping stones', path: [null, { slot: 2, zone: 'willow' }], exit: null }, { characterId: 'c2', entry: 'willow', path: [null, null], exit: 'stepping stones' }] },
  ] });
  const things = ['old gate', 'stile', 'stepping stones', 'willow', 'fallen log', 'c1', 'c2', 'stranger', null];
  const candidates = [['base', () => {}]];
  const add = (label, mutate) => candidates.push([label, mutate]);
  for (const at of [0, 1]) {
    for (const a of things) add(`s${at}.axis.a=${a}`, (v) => { v.scenes[at].axis.a = a; });
    add(`s${at}.axis same`, (v) => { v.scenes[at].axis.b = v.scenes[at].axis.a; });
    add(`s${at}.axis extra`, (v) => { v.scenes[at].axis.c = 'x'; });
    for (const side of ['near', 'far', 'left', null]) add(`s${at}.cameraSide=${side}`, (v) => { v.scenes[at].cameraSide = side; });
    for (const toward of things) add(`s${at}.wide.toward=${toward}`, (v) => { v.scenes[at].wide.toward = toward; });
    for (const facet of [null, 'bank', 'nowhere']) add(`s${at}.wide.facetId=${facet}`, (v) => { v.scenes[at].wide.facetId = facet; });
    add(`s${at}.wide.kind`, (v) => { v.scenes[at].wide.kind = 'wide'; });
    for (const kind of ['side', 'closer', 'wide', 'reverse']) for (const from of ['left', 'right', null, 'up']) add(`s${at}.views ${kind}/${from}`, (v) => { v.scenes[at].views = [{ kind, from, toward: v.scenes[at].wide.toward, facetId: null }]; });
    for (const toward of things) add(`s${at}.views.toward=${toward}`, (v) => { v.scenes[at].views = [{ kind: 'closer', from: null, toward, facetId: null }]; });
    for (const count of [5, 6]) add(`s${at}.views x${count}`, (v) => { v.scenes[at].views = Array.from({ length: count }, (_, k) => ({ kind: 'side', from: k % 2 ? 'left' : 'right', toward: v.scenes[at].wide.toward, facetId: null })); });
    add(`s${at}.views duplicate`, (v) => { v.scenes[at].views = [{ kind: 'side', from: 'left', toward: v.scenes[at].wide.toward, facetId: null }, { kind: 'side', from: 'left', toward: v.scenes[at].wide.toward, facetId: null }]; });
    add(`s${at}.cast short`, (v) => { v.scenes[at].cast.pop(); });
    add(`s${at}.cast long`, (v) => { v.scenes[at].cast.push(null); });
    add(`s${at}.cast swapped`, (v) => { v.scenes[at].cast.reverse(); });
    add(`s${at}.cast both null`, (v) => { v.scenes[at].cast = [null, null]; });
    add(`s${at}.cast.characterId other`, (v) => { if (v.scenes[at].cast[0]) v.scenes[at].cast[0].characterId = 'c2'; });
    for (const entry of things) add(`s${at}.cast.entry=${entry}`, (v) => { if (v.scenes[at].cast[0]) v.scenes[at].cast[0].entry = entry; });
    for (const exit of things) add(`s${at}.cast.exit=${exit}`, (v) => { if (v.scenes[at].cast[0]) v.scenes[at].cast[0].exit = exit; });
    add(`s${at}.cast extra key`, (v) => { if (v.scenes[at].cast[0]) v.scenes[at].cast[0].holding = null; });
    add(`s${at}.path short`, (v) => { v.scenes[at].cast[0].path.pop(); });
    add(`s${at}.path long`, (v) => { v.scenes[at].cast[0].path.push(null); });
    for (const slot of [0, 1, 2, 3, 'a']) for (const index of [0, at]) add(`s${at}.path[${index}].slot=${slot}`, (v) => { v.scenes[at].cast[0].path[index] = { slot, zone: v.scenes[at].wide.toward }; });
    for (const zone of things) add(`s${at}.path.zone=${zone}`, (v) => { const index = v.scenes[at].cast[0].path.length - 1; v.scenes[at].cast[0].path[index] = { slot: at === 0 ? 0 : 2, zone }; });
    add(`s${at}.zones`, (v) => { v.scenes[at].zones = []; });
    add(`s${at}.no views key`, (v) => { delete v.scenes[at].views; });
  }
  add('version 1', (v) => { v.version = 1; });
  add('other sceneId', (v) => { v.sceneId = 'u2'; });
  add('one scene', (v) => { v.scenes.pop(); });
  add('three scenes', (v) => { v.scenes.push(v.scenes[1]); });
  let readerOnly = 0, decoderOnly = 0;
  for (const [label, mutate] of candidates) {
    const value = base(); mutate(value);
    const decoder = accepts(schema, value), reader = compileFilmBlockingV2(value, ctx);
    if (decoder !== reader.ok) { if (reader.ok) readerOnly += 1; else decoderOnly += 1; }
    assert.equal(decoder, reader.ok, `${label}: the decoder ${decoder ? 'accepts' : 'refuses'} what the reader ${reader.ok ? 'accepts' : `refuses (${reader.error})`}`);
  }
  assert.ok(candidates.length > 200, `swept ${candidates.length} answers`);
  assert.deepEqual([readerOnly, decoderOnly], [0, 0]);
});

/* Four Seasons take 3, 2026-11-20: every place of a four-season walk came back with no exit. */
test('BLOCK-EXIT: someone seen again at a later place needs an exit from this one; the last place, or the same place again, does not', () => {
  const scene = (placeId, exit) => ({ placeId, unseen: [], zones: [{ furniture: 'door', x: 0, depth: 0 }, { furniture: 'gate', x: 1, depth: 1 }],
    axis: { a: 'door', b: 'gate' }, cast: [{ characterId: 'p1', entry: 'door', path: [], exit }] });
  const material = { places: [{ id: 'farm', name: 'Stone Farmhouse' }, { id: 'cabin', name: 'Snowy Hill & Cabin' }] };
  const exits = (blocking) => filmBlockingV2Findings(blocking, material).filter((finding) => finding.code === 'BLOCK-EXIT');
  const missing = exits({ scenes: [scene('farm', null), scene('cabin', null)] });
  assert.deepEqual(missing.map((finding) => [finding.severity, finding.path, finding.match]), [['block', 'scenes[0].cast', 'p1']]);
  assert.match(missing[0].message, /In Stone Farmhouse, someone who is seen again later at Snowy Hill & Cabin has no exit/);
  assert.deepEqual(exits({ scenes: [scene('farm', 'gate'), scene('cabin', null)] }), [], 'an exit given; the last place may keep them');
  assert.deepEqual(exits({ scenes: [scene('farm', null), scene('farm', null)] }), [], 'the same place again is not leaving it');
});

/* §8cy (2026-11-20): "seen from behind" turned both shots it was tried on, where the plan faced her away and the still did not. */
test('film-panel@6 composes a person the plan turns away from the camera as seen from behind; @5 and an unturned shot as before', () => {
  const { m, plan, ctx } = setup();
  const blocking = ok(compileFilmBlockingV2(blockingProposalV2(m), ctx));
  const proposal = shotProposalV2(m);
  proposal.shots[0].continuity.cast[0].start = { ...proposal.shots[0].continuity.cast[0].start, facing: 'steel door' };
  const shots = ok(compileFilmShotPlan(proposal, plan, m, blocking));
  const input = { material: m, scenePlan: plan, shots, artifactId: 'film-artifact', runSeed: 70707, names: [] };
  const composed = (over = {}) => { const result = composeFilmScene({ ...input, ...over }); assert.equal(result.ok, true, JSON.stringify(result.errors)); return result; };
  const now = composed({ composerVersion: 'film-panel@6' }), at5 = composed({ composerVersion: 'film-panel@5' });
  const [turned, waits] = now.shots, [turned5, waits5] = at5.shots;
  assert.equal(turned.panel.film.draftInstructions.composerVersion, 'film-panel@6');
  assert.match(turned.stillInstruction, /seen from behind/, 'at the door and facing it');
  assert.equal(turned.panel.plan.head, 'from-behind', 'the panel records what its words were composed from');
  assert.ok(now.notes.some((note) => note.code === 'seen-from-behind' && /faces the steel door,/.test(note.message)), 'the artist reads why');
  /* Take 4: a mark that carries its own article read "faces the the far end of the path". */
  assert.equal(withArticle('the far end of the path'), 'the far end of the path');
  assert.doesNotMatch(turned5.stillInstruction, /seen from behind/, '@5 recomposes as recorded');
  assert.doesNotMatch(waits.stillInstruction, /seen from behind/, 'facing nothing: frontal, as the model gives unasked');
  assert.equal(waits.stillInstruction, waits5.stillInstruction);
  assert.equal(turned.motionInstruction, turned5.motionInstruction, 'the move is unchanged');
});

/* §8cz (2026-11-20): "the face large enough to read clearly" before "seen from behind" won at shot 5's seed; without it, her back. */
test('film-panel@7 drops the face from the size sentence of a still seen from behind; @6 and a frontal still keep it', () => {
  const { m, plan, ctx } = setup();
  const blocking = ok(compileFilmBlockingV2(blockingProposalV2(m), ctx));
  const proposal = shotProposalV2(m);
  proposal.shots[0].continuity.cast[0].start = { ...proposal.shots[0].continuity.cast[0].start, facing: 'steel door' };
  const shots = ok(compileFilmShotPlan(proposal, plan, m, blocking));
  const input = { material: m, scenePlan: plan, shots, artifactId: 'film-artifact', runSeed: 70707, names: [] };
  const composed = (over = {}) => { const result = composeFilmScene({ ...input, ...over }); assert.equal(result.ok, true, JSON.stringify(result.errors)); return result; };
  const [turned, frontal] = composed().shots, [turned6] = composed({ composerVersion: 'film-panel@6' }).shots;
  assert.equal(turned.panel.film.draftInstructions.composerVersion, 'film-panel@14');
  assert.match(turned.stillInstruction, /fills the frame from the waist up\. .*seen from behind/, 'the size stays, its face clause goes');
  assert.doesNotMatch(turned.stillInstruction, /face/);
  assert.match(turned6.stillInstruction, /the face large enough to read clearly\./, '@6 recomposes as recorded');
  /* Against @9: from @10 the place's own colours also leave the still (§8df), which is not this rule. */
  const [turned9] = composed({ composerVersion: 'film-panel@9' }).shots;
  assert.equal(turned9.stillInstruction, turned6.stillInstruction.replace(', the face large enough to read clearly.', '.'), 'only the face clause leaves');
  assert.doesNotMatch(frontal.stillInstruction, /seen from behind/);
  assert.match(frontal.stillInstruction, /seen from close range, the face large and the background soft behind\./, 'a frontal close keeps its face');
});
