/**
 * CONT-UNSEEN READS WHAT THE PLACE'S PICTURE SHOWS (#254, MEASURED_REFERENCE §8dh). Four Seasons take 7 named a "fixed
 * bench" for the jetty, whose picture has no bench, and a "flat granite bench" for the bridge, whose benches are wooden.
 * The place reading boxed both on whatever stood nearby, so every unseen list was empty, CONT-UNSEEN never fired, and six
 * jetty stills drew a dock with a bench. A place designed from its picture's listing (film-design-place@7) records that
 * listing, and the continuity check now reads it: furniture the listing does not name is unseen, boxed or not.
 *
 * The fixture is take 7 itself (`fixtures/film-take7-place-continuity.json`): its accepted shot list (slots 10-29, the
 * jetty and the bridge, trimmed to the fields the check reads, with the composed still instructions), its accepted
 * blocking (all four scenes, with the readings), its places' furniture, and the continuity findings recorded on that
 * shot list, all read on 2026-11-23 through the app's GET planning routes. Its places were designed before listings
 * (@5 and artist edits), so none recorded one, and take 7 itself is read exactly as it was recorded.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blockingUnseenFindings, continuityFindings, continuitySceneFurniture } from '../lib/projects/planning/film-continuity.ts';
import { planningFindingAsksRetake } from '../lib/projects/planning/planning-findings.ts';
import { filmPlaceInventoryNames, parseFilmPlaceInventoryAnswer } from '../lib/projects/planning/film-place-inventory.ts';

const fx = JSON.parse(readFileSync(new URL('./fixtures/film-take7-place-continuity.json', import.meta.url), 'utf8'));
const JETTY = 'summer-lake-jetty', BRIDGE = 'maple-forest-bridge';
const sceneOf = (placeId, blocking = fx.blocking) => blocking.scenes.find((row) => row.placeId === placeId);
/** The options the shot stage passes (`shotContinuityFindings`), from the recorded list and design. */
const options = (extra = {}) => ({ stills: Object.fromEntries(Object.entries(fx.stills).map(([slot, text]) => [Number(slot), text])),
  castIds: fx.people.map((person) => person.characterId), names: fx.names, placeFurniture: fx.placeFurniture,
  personForms: fx.people.map((person) => person.form), ...extra });
const findings = (extra = {}, { shots = fx.shots, blocking = fx.blocking } = {}) => continuityFindings({ shots }, blocking, options(extra));
/** A listing of the very picture the place's reading read, naming the place's furniture less `lacks`, plus `more`. */
const listing = (placeId, lacks, more = []) => ({ pictureSha256: sceneOf(placeId).reading.pictureSha256,
  names: [...fx.placeFurniture[placeId].filter((thing) => !lacks.includes(thing)), ...more] });
const unseenRows = (rows) => rows.filter((row) => row.code === 'CONT-UNSEEN').map((row) => [row.path, row.match, row.severity]);
const without = (rows, code) => rows.filter((row) => row.code !== code);

/* §8dh's L5 answer for take 7's jetty picture, verbatim: the instrument's own question, on the JPEG the worker sends. */
const L5_JETTY = "```json\n[\n    {\"label\": \"path\", \"bbox_2d\": [154, 377, 556, 997]},\n    {\"label\": \"dock\", \"bbox_2d\": [556, 366, 852, 485]},\n    {\"label\": \"lamp\", \"bbox_2d\": [190, 325, 204, 353]},\n    {\"label\": \"lamp\", \"bbox_2d\": [242, 330, 255, 353]},\n    {\"label\": \"lamp\", \"bbox_2d\": [515, 343, 528, 366]},\n    {\"label\": \"lamp\", \"bbox_2d\": [522, 343, 535, 366]},\n    {\"label\": \"lamp\", \"bbox_2d\": [828, 373, 850, 402]},\n    {\"label\": \"lamp\", \"bbox_2d\": [822, 470, 844, 500]},\n    {\"label\": \"bridge\", \"bbox_2d\": [226, 307, 262, 353]}\n]\n```";

test('the fixture is take 7 as accepted: no place recorded a listing, and the reading boxed both benches', () => {
  for (const [placeId, row] of Object.entries(fx.source.places)) {
    assert.deepEqual(row.listingInputs, [], `${placeId} recorded no listing`);
    assert.ok(row.passVersion === 'artist-edit' || /^film-design-place@[1-6]#/.test(row.passVersion), `${placeId} was designed before @7: ${row.passVersion}`);
  }
  assert.equal(fx.source.shots.status, 'accepted'); assert.equal(fx.source.blocking.status, 'accepted');
  const jetty = sceneOf(JETTY), bridge = sceneOf(BRIDGE);
  assert.deepEqual([jetty.unseen, bridge.unseen], [[], []], 'nothing was unseen, so CONT-UNSEEN could not fire');
  assert.ok(jetty.reading.marks.find((mark) => mark.furniture === 'fixed bench').box, 'the reading boxed the jetty\'s bench');
  assert.ok(bridge.reading.marks.find((mark) => mark.furniture === 'flat granite bench').box, 'and the bridge\'s granite bench');
  assert.ok(jetty.zones.some((zone) => zone.furniture === 'fixed bench'), 'so the bench became a zone the blocking stood her at');
  /* And what the instrument says of the jetty picture, read through its own parser: a path, a dock, lamps, a gate frame
     it calls a bridge, and no bench. The listing below names the jetty's own furniture words less the bench, which is what
     a design chosen from such a listing would hold (§8dh's eye check of the picture agrees). */
  const read = parseFilmPlaceInventoryAnswer(L5_JETTY);
  assert.equal(read.ok, true);
  const names = filmPlaceInventoryNames(read.value.things).map((row) => row.name);
  assert.deepEqual(names, ['path', 'dock', 'lamp on the left', 'lamp in the centre', 'lamp on the right', 'bridge']);
  assert.equal(names.some((name) => /bench/.test(name)), false);
});

test('with no listing, take 7 reads exactly as it was recorded', () => {
  const now = findings();
  assert.deepEqual(now, fx.recordedFindings, 'the continuity findings recorded on the accepted list, slots 10-29');
  assert.deepEqual(unseenRows(now), [], 'CONT-UNSEEN did not fire on take 7');
  assert.deepEqual(findings({ placeListings: {} }), now, 'an empty set of listings is no listing');
  assert.deepEqual(blockingUnseenFindings(fx.blocking), [], 'nor does the blocking report anything');
});

test('take 7\'s jetty with a listing that lacks the bench: CONT-UNSEEN names "fixed bench", and nothing the listing names', () => {
  const placeListings = { [JETTY]: listing(JETTY, ['fixed bench']) };
  const listed = findings({ placeListings });
  assert.deepEqual(unseenRows(listed), [
    ['shots[14].visual.words', 'fixed bench', 'block'], ['shots[14].visual.motion.subject', 'fixed bench', 'block'],
    ['shots[15].visual.words', 'fixed bench', 'block'],
    ['shots[17].visual.words', 'fixed bench', 'block'],
    ['shots[18].visual.words', 'fixed bench', 'block'],
    ['shots[19].visual.words', 'fixed bench', 'block'], ['shots[19].visual.motion.subject', 'fixed bench', 'block'],
  ]);
  assert.match(listed.find((row) => row.code === 'CONT-UNSEEN').message,
    /^Shot 15's still words name "fixed bench", which this place's picture does not show, so its still would draw it in\. Take it out, and name only what the picture shows\.$/);
  /* Everything else reads as recorded: the bridge has no listing, so its granite bench is not flagged here. */
  assert.deepEqual(without(listed, 'CONT-UNSEEN'), fx.recordedFindings);
  assert.deepEqual(continuitySceneFurniture(sceneOf(JETTY), placeListings[JETTY]), {
    seen: ['foot of the path', 'weathered railing', 'wooden jetty', 'glass lanterns'], unseen: ['fixed bench'], shown: placeListings[JETTY].names });
  assert.deepEqual(continuitySceneFurniture(sceneOf(JETTY)), { seen: sceneOf(JETTY).zones.map((zone) => zone.furniture), unseen: [], shown: null });
});

test('the bridge with a listing that lacks the granite bench flags it, and a listed "bench" does not hide it', () => {
  const expected = [['shots[28].visual.motion.subject', 'flat granite bench', 'block'], ['shots[29].visual.words', 'flat granite bench', 'block'],
    ['shots[29].visual.motion.subject', 'flat granite bench', 'block']];
  /* The picture's two wooden benches, as the listing tells them apart by side. */
  assert.deepEqual(unseenRows(findings({ placeListings: { [BRIDGE]: listing(BRIDGE, ['flat granite bench'], ['bench on the left', 'bench on the right']) } })), expected);
  /* A listed "bench" is masked out of the words, but never inside the unseen thing itself. */
  assert.deepEqual(unseenRows(findings({ placeListings: { [BRIDGE]: listing(BRIDGE, ['flat granite bench'], ['bench']) } })), expected);
  /* And a seen name that holds an unseen one still masks it, as before: the jetty listed as "the fixed bench rail" hides "bench". */
  const rail = { [JETTY]: { pictureSha256: sceneOf(JETTY).reading.pictureSha256, names: [...listing(JETTY, ['fixed bench']).names, 'fixed bench rail'] } };
  const shots = structuredClone(fx.shots); shots.find((shot) => shot.slot === 17).visual.words = 'She leans on the fixed bench rail, her hands resting quietly on her knees.';
  assert.deepEqual(unseenRows(findings({ placeListings: rail }, { shots })).filter(([path]) => path.startsWith('shots[17]')), []);
});

test('no piece the listing names is ever flagged: a listing of every piece reads exactly as recorded', () => {
  const all = { [JETTY]: listing(JETTY, []), [BRIDGE]: listing(BRIDGE, []) };
  const rows = findings({ placeListings: all });
  assert.deepEqual(without(rows, 'CONT-UNLISTED'), fx.recordedFindings);
  assert.deepEqual(unlistedRows(rows).map(([, match]) => match), ['stone slab'], 'a thing no piece of the place\'s furniture names');
  assert.deepEqual(blockingUnseenFindings(fx.blocking, all), []);
});

test('the listing decides both ways: a piece the reading could not box is not flagged when the listing names it', () => {
  /* The jetty as if the reading had left the lanterns out: the reading's own unseen list flags them, as before. */
  const blocking = structuredClone(fx.blocking), jetty = sceneOf(JETTY, blocking);
  jetty.reading.marks.find((mark) => mark.furniture === 'glass lanterns').box = null;
  jetty.zones = jetty.zones.filter((zone) => zone.furniture !== 'glass lanterns'); jetty.unseen = ['glass lanterns'];
  const lanterns = (rows) => unseenRows(rows).filter(([, match]) => match === 'glass lanterns');
  assert.deepEqual(lanterns(findings({}, { blocking })), [['shots[15].visual.words', 'glass lanterns', 'block']]);
  /* The listing names them, so naming them draws nothing the picture lacks; the bench it does not name is still flagged. */
  const listed = findings({ placeListings: { [JETTY]: listing(JETTY, ['fixed bench']) } }, { blocking });
  assert.deepEqual(lanterns(listed), []);
  assert.equal(unseenRows(listed).filter(([, match]) => match === 'fixed bench').length, 7);
});

test('a listing of another picture is not this picture\'s: the reading stands', () => {
  const other = { [JETTY]: { ...listing(JETTY, ['fixed bench']), pictureSha256: sceneOf(BRIDGE).reading.pictureSha256 } };
  assert.deepEqual(findings({ placeListings: other }), fx.recordedFindings);
  assert.deepEqual(blockingUnseenFindings(fx.blocking, other), []);
  /* Nor does a blocking measured from no picture (film-blocking@1) read one. */
  const words = { version: 1, sceneId: fx.blocking.sceneId, scenes: fx.blocking.scenes.map(({ reading: _reading, unseen: _unseen, ...scene }) => scene) };
  assert.deepEqual(continuitySceneFurniture(sceneOf(JETTY, words), listing(JETTY, ['fixed bench'])).unseen, []);
});

test('CONT-NAMED never asks to name a piece the listing lacks', () => {
  /* Shot 18 with the bench taken out of its words: she still sits at the "fixed bench" zone and set-up 2C looks at it. */
  const shots = structuredClone(fx.shots), stills = { ...fx.stills };
  shots.find((shot) => shot.slot === 17).visual.words = 'She sits, her hands resting quietly on her knees.';
  stills['17'] = 'She sits, her hands resting quietly on her knees.';
  const run = (extra) => continuityFindings({ shots }, fx.blocking, { ...options(extra), stills: Object.fromEntries(Object.entries(stills).map(([slot, text]) => [Number(slot), text])) })
    .filter((row) => row.path.startsWith('shots[17]') && (row.code === 'CONT-NAMED' || row.code === 'CONT-UNSEEN')).map((row) => [row.code, row.match, row.severity]);
  assert.deepEqual(run(), [['CONT-NAMED', 'fixed bench', 'report']], 'without a listing: "the place\'s picture shows it"');
  assert.deepEqual(run({ placeListings: { [JETTY]: listing(JETTY, ['fixed bench']) } }), [], 'with one, the picture does not, and it is not asked for');
});

test('the blocking reports each piece its listing lacks that it uses, once', () => {
  const listings = { [JETTY]: listing(JETTY, ['fixed bench']), [BRIDGE]: listing(BRIDGE, ['flat granite bench']) };
  const rows = blockingUnseenFindings(fx.blocking, listings, { [JETTY]: 'Summer Lake Jetty', [BRIDGE]: 'Maple Forest Bridge' });
  assert.deepEqual(rows.map((row) => [row.code, row.severity, row.path, row.match]), [
    ['CONT-UNSEEN', 'report', 'scenes[1].zones', 'fixed bench'], ['CONT-UNSEEN', 'report', 'scenes[2].zones', 'flat granite bench']]);
  assert.match(rows[0].message, /^The reading of Summer Lake Jetty's picture placed "fixed bench", but the list of what that picture shows does not name it, so a still that names it draws one in\./);
  /* A piece the listing lacks that the blocking never uses is the reading's business, not this report's. */
  const unused = structuredClone(fx.blocking), jetty = sceneOf(JETTY, unused);
  jetty.axis = { a: 'wooden jetty', b: 'foot of the path' }; jetty.setups = jetty.setups.filter((setup) => setup.toward !== 'fixed bench');
  jetty.cast = jetty.cast.map((row) => ({ ...row, exit: 'foot of the path', path: row.path.filter((step) => step.zone !== 'fixed bench') }));
  assert.deepEqual(blockingUnseenFindings(unused, { [JETTY]: listings[JETTY] }), []);
});

/*
 * CONT-UNLISTED (#254): a thing the shot's words name that the listing of its place's picture does not. CONT-UNSEEN reads
 * only designed furniture, so take 7's "stone slab" reached the words of a clip that drew a granite slab.
 */
const unlistedRows = (rows) => rows.filter((row) => row.code === 'CONT-UNLISTED').map((row) => [row.path, row.match, row.severity]);
const spoken = (slot, visual) => {
  const shots = structuredClone(fx.shots), shot = shots.find((row) => row.slot === slot);
  Object.assign(shot.visual, { words: 'She stands in the evening light.', ...visual, motion: { ...shot.visual.motion, subject: null, envStems: [], ...visual.motion } });
  return shots;
};
const atBridge = (visual, names = ['bridge', 'bench on the left', 'railing', 'lamp on the left']) =>
  unlistedRows(findings({ placeListings: { [BRIDGE]: { pictureSha256: sceneOf(BRIDGE).reading.pictureSha256, names } } }, { shots: spoken(28, visual) })).filter(([path]) => path.startsWith('shots[28]'));

test('take 7\'s "stone slab" is not in the listing of its bridge picture: an uncertain report that never blocks, asks for nothing and is silent without a listing', () => {
  const placeListings = { [BRIDGE]: { pictureSha256: sceneOf(BRIDGE).reading.pictureSha256, names: ['bridge', 'bench on the left', 'bench on the right', 'lamp on the left', 'lamp on the right', 'railing'] } };
  const rows = findings({ placeListings });
  assert.deepEqual(unlistedRows(rows), [['shots[28].visual.motion.envStems[0]', 'stone slab', 'report']]);
  const row = rows.find((entry) => entry.code === 'CONT-UNLISTED');
  assert.match(row.message, /^Shot 29's clip words name "stone slab", which is not in the listing of this place's picture\. The listing can miss a thing or call it something else/);
  assert.match(row.message, /To add it on purpose, keep the words as they are\.$/);
  assert.equal(planningFindingAsksRetake(row), false, 'it never sends the list back to the Director');
  assert.deepEqual(unlistedRows(findings()), [], 'no listing, no guess');
  const other = { [BRIDGE]: { ...placeListings[BRIDGE], pictureSha256: sceneOf(JETTY).reading.pictureSha256 } };
  assert.deepEqual(unlistedRows(findings({ placeListings: other })), [], 'a listing of another picture is no listing of this one');
  /* Furniture CONT-UNSEEN already blocks is not said twice. */
  assert.deepEqual(unlistedRows(findings({ placeListings: { [JETTY]: listing(JETTY, ['fixed bench']) } })), []);
});

test('each unlisted thing is said once per shot, as the words name it; an assigned prop and the place\'s own name are not unlisted', () => {
  assert.deepEqual(atBridge({ words: 'She sits on a flat granite slab beside two wooden chairs.', motion: { subject: 'She rises from the flat granite slab.' } }),
    [['shots[28].visual.words', 'flat granite slab', 'report'], ['shots[28].visual.words', 'wooden chairs', 'report']]);
  assert.deepEqual(atBridge({ words: 'She waits on a dock.', motion: { subject: 'She leaves the dock.' } }), [['shots[28].visual.words', 'dock', 'report']]);
  assert.deepEqual(atBridge({ words: 'She sits down at the folding table.', props: ['folding-table'] }), []);
  assert.deepEqual(atBridge({ words: 'She crosses the stone bridge.' }, ['path', 'lamp']), [], 'the place is "maple-forest-bridge"');
});

test('people, wardrobe, hand props, weather, light, bodies, camera words and ordinary ground are never unlisted things', () => {
  for (const words of [
    'A woman in a long wool coat, a red scarf and leather boots walks beside an old fisherman.',
    'She holds a brass lantern, a paper cup and a book, her umbrella under one arm.',
    'Low fog and a wall of rain roll in under a grey sky as dusk light falls in soft bands.',
    'Her shoulders turn, her hands at her sides, her face lit from the left.',
    'The view pushes in as the frame widens on a waist-up close shot.',
    'She walks the dirt path over wet stones and fallen leaves, past tall grass and the stream bed.',
    'She steps forward with steady steps onto a bed of moss and looks at the hills across the lake.',
    'The branches arch overhead like a gate and the trees tower above the road.',
    'She leans on the stone parapet wall of the bridge, one hand on its wooden handrail.',
    'She lingers by the bench near the lamp post, under the stone arch.',
  ]) assert.deepEqual(atBridge({ words }), [], words);
});
