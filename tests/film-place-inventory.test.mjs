/**
 * WHAT A PLACE'S PICTURE SHOWS, LISTED FROM THE PICTURE (`film-design-place@7`, MEASURED_REFERENCE §8dh). The answers
 * below are the vision model's own words, verbatim, from §8dh's arms on an isolated copy of the same model (Qwen3-VL-8B
 * Q4_K_M, temperature 0, the take-7 JPEGs the worker sends), read off
 * the run's results (private development evidence of 2026-11-22): L5 for nine pictures, and the jetty's L1 and
 * L2 loops, which ran into the 1,200-token budget and were cut mid-entry (rebuilt here entry for entry; each equals the
 * recorded answer byte for byte).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FILM_PLACE_INVENTORY_INSTRUMENT, FILM_PLACE_INVENTORY_PROMPT, FILM_PLACE_MARKS_MIN, filmPlaceFurnitureNotShown, filmPlaceInventoryMarksMin,
  filmPlaceInventoryNames, filmPlaceInventoryRef, filmPlaceInventoryRefusal, filmPlaceInventoryWhere, filmPlacePictureFurnitureFinding,
  isFilmPlaceInventoryRef, parseFilmPlaceInventoryAnswer,
} from '../lib/projects/planning/film-place-inventory.ts';

const ok = (result) => { assert.equal(result.ok, true, result.error); return result.value; };
const L5 = {
  't7-jetty': "```json\n[\n    {\"label\": \"path\", \"bbox_2d\": [154, 377, 556, 997]},\n    {\"label\": \"dock\", \"bbox_2d\": [556, 366, 852, 485]},\n    {\"label\": \"lamp\", \"bbox_2d\": [190, 325, 204, 353]},\n    {\"label\": \"lamp\", \"bbox_2d\": [242, 330, 255, 353]},\n    {\"label\": \"lamp\", \"bbox_2d\": [515, 343, 528, 366]},\n    {\"label\": \"lamp\", \"bbox_2d\": [522, 343, 535, 366]},\n    {\"label\": \"lamp\", \"bbox_2d\": [828, 373, 850, 402]},\n    {\"label\": \"lamp\", \"bbox_2d\": [822, 470, 844, 500]},\n    {\"label\": \"bridge\", \"bbox_2d\": [226, 307, 262, 353]}\n]\n```",
  't7-bridge': "```json\n[\n    {\"label\": \"bridge\", \"bbox_2d\": [135, 415, 875, 747]},\n    {\"label\": \"bench\", \"bbox_2d\": [119, 493, 205, 582]},\n    {\"label\": \"bench\", \"bbox_2d\": [812, 515, 875, 572]},\n    {\"label\": \"lamp\", \"bbox_2d\": [139, 140, 170, 218]},\n    {\"label\": \"lamp\", \"bbox_2d\": [766, 123, 796, 212]},\n    {\"label\": \"railing\", \"bbox_2d\": [135, 415, 875, 543]}\n]\n```",
  't7-hillcabin': "```json\n[\n    {\"label\": \"path\", \"bbox_2d\": [177, 452, 662, 997]},\n    {\"label\": \"stairs\", \"bbox_2d\": [447, 452, 522, 617]},\n    {\"label\": \"fence\", \"bbox_2d\": [0, 452, 593, 997]},\n    {\"label\": \"bench\", \"bbox_2d\": [487, 425, 522, 452]},\n    {\"label\": \"door\", \"bbox_2d\": [519, 315, 553, 442]},\n    {\"label\": \"window\", \"bbox_2d\": [613, 327, 625, 397]},\n    {\"label\": \"lamp\", \"bbox_2d\": [425, 432, 438, 477]},\n    {\"label\": \"house\", \"bbox_2d\": [455, 187, 665, 452]}\n]\n```",
  't7-farmhouse': "```json\n[\n    {\"label\": \"stone path\", \"bbox_2d\": [372, 620, 643, 998]},\n    {\"label\": \"stone steps\", \"bbox_2d\": [443, 617, 570, 712]},\n    {\"label\": \"wooden door\", \"bbox_2d\": [464, 423, 547, 617]},\n    {\"label\": \"wooden gate\", \"bbox_2d\": [434, 524, 457, 690]},\n    {\"label\": \"wooden gate\", \"bbox_2d\": [557, 524, 579, 690]},\n    {\"label\": \"wooden bench\", \"bbox_2d\": [683, 586, 780, 665]},\n    {\"label\": \"stone wall\", \"bbox_2d\": [0, 512, 999, 677]},\n    {\"label\": \"stone pillar\", \"bbox_2d\": [401, 517, 452, 690]},\n    {\"label\": \"stone pillar\", \"bbox_2d\": [560, 517, 609, 690]},\n    {\"label\": \"wall lantern\", \"bbox_2d\": [426, 437, 443, 487]},\n    {\"label\": \"wall lantern\", \"bbox_2d\": [574, 437, 591, 487]}\n]\n```",
  'c-meadow': "```json\n[\n    {\"label\": \"bench\", \"bbox_2d\": [575, 692, 688, 857]},\n    {\"label\": \"path\", \"bbox_2d\": [247, 617, 752, 998]}\n]\n```",
  'c-farmhouse': "```json\n[\n    {\"label\": \"stone path\", \"bbox_2d\": [372, 620, 645, 997]},\n    {\"label\": \"wooden door\", \"bbox_2d\": [463, 423, 547, 615]},\n    {\"label\": \"wooden bench\", \"bbox_2d\": [681, 586, 780, 665]},\n    {\"label\": \"stone wall\", \"bbox_2d\": [0, 515, 998, 678]},\n    {\"label\": \"stone steps\", \"bbox_2d\": [443, 615, 572, 707]},\n    {\"label\": \"stone pillars\", \"bbox_2d\": [402, 518, 608, 693]}\n]\n```",
  'c-wheat': "```json\n[\n    {\"label\": \"bench\", \"bbox_2d\": [500, 550, 606, 618]},\n    {\"label\": \"dock\", \"bbox_2d\": [538, 508, 687, 638]},\n    {\"label\": \"path\", \"bbox_2d\": [320, 607, 757, 997]},\n    {\"label\": \"lamp post\", \"bbox_2d\": [713, 304, 747, 707]},\n    {\"label\": \"fence\", \"bbox_2d\": [615, 496, 675, 647]}\n]\n```",
  'c-maple': "```json\n[\n    {\"label\": \"bench\", \"bbox_2d\": [295, 597, 372, 666]},\n    {\"label\": \"gate\", \"bbox_2d\": [343, 517, 430, 623]},\n    {\"label\": \"bridge\", \"bbox_2d\": [497, 503, 708, 600]},\n    {\"label\": \"lantern\", \"bbox_2d\": [604, 550, 620, 607]}\n]\n```",
  'c-cabin': "```json\n[\n    {\"label\": \"path\", \"bbox_2d\": [177, 453, 666, 999]},\n    {\"label\": \"stairs\", \"bbox_2d\": [444, 453, 522, 617]},\n    {\"label\": \"fence\", \"bbox_2d\": [0, 453, 593, 999]},\n    {\"label\": \"bench\", \"bbox_2d\": [487, 427, 522, 453]},\n    {\"label\": \"door\", \"bbox_2d\": [519, 314, 553, 437]},\n    {\"label\": \"window\", \"bbox_2d\": [613, 327, 626, 392]},\n    {\"label\": \"lamp\", \"bbox_2d\": [426, 432, 439, 482]}\n]\n```",
};
/* The jetty's loops (§8dh L2, then L1): one entry, or a pier and two railings, over and over, cut mid-entry at the budget. */
const PIER = '    {"label": "wooden pier", "bbox_2d": [566, 366, 852, 472]},\n';
const LOOP_L2 = '```json\n[\n' + PIER.repeat(34) + '    {"label": "wood';
const PIER_L1 = '    {"label": "wooden pier", "bbox_2d": [567, 367, 852, 472]},\n', RAIL_L1 = '    {"label": "wooden railing", "bbox_2d": [567, 367, 664, 385]},\n';
const LOOP_L1 = '```json\n[\n' + (PIER_L1 + RAIL_L1 + RAIL_L1).repeat(11) + PIER_L1 + '    {"label": "wood';
const names = (answer) => filmPlaceInventoryNames(ok(parseFilmPlaceInventoryAnswer(answer)).things).map((row) => row.name);

test('the instrument asks exactly what §8dh measured (L5), at its budget, as the reading sends a picture', () => {
  assert.equal(FILM_PLACE_INVENTORY_PROMPT, 'List every distinct thing in this image that a person in it could walk along, stand at, sit on, lean on, go through or look toward. Name each thing by what it is, in one to three words, without its material or colour. Name each thing only once. Do not list people, the sky, or plain ground, grass, water or trees. Output them in JSON, as a list of {"label": "<thing>", "bbox_2d": [x1, y1, x2, y2]}.');
  assert.deepEqual({ ...FILM_PLACE_INVENTORY_INSTRUMENT }, { id: 'film-place-inventory', version: 1, model: 'Qwen3-VL-8B-Instruct-Q4_K_M.gguf', width: 1344, format: 'jpeg', quality: 90, temperature: 0, maxTokens: 1200 });
  assert.equal(filmPlaceInventoryRef('a'.repeat(64)), `source.place-inventory:${'a'.repeat(64)}`);
  assert.equal(isFilmPlaceInventoryRef(filmPlaceInventoryRef('a'.repeat(64))), true);
  assert.equal(filmPlaceInventoryRef('x').startsWith('source.film-'), false, 'never held to the project-only film sources by the write fences');
});

test('a list the model looped into its budget keeps every complete entry before the cut, each once, and says it was cut', () => {
  const l2 = ok(parseFilmPlaceInventoryAnswer(LOOP_L2));
  assert.deepEqual(l2.things, [{ label: 'wooden pier', box: [566, 366, 852, 472] }]);
  assert.deepEqual([l2.repeats, l2.cut, l2.refused], [33, true, []]);
  const l1 = ok(parseFilmPlaceInventoryAnswer(LOOP_L1));
  assert.deepEqual(l1.things, [{ label: 'wooden pier', box: [567, 367, 852, 472] }, { label: 'wooden railing', box: [567, 367, 664, 385] }], 'the answer\'s order is kept');
  assert.deepEqual([l1.repeats, l1.cut], [32, true]);
});

test('every L5 answer reads whole, and the names come out of the things in code', () => {
  for (const [picture, answer] of Object.entries(L5)) {
    const read = ok(parseFilmPlaceInventoryAnswer(answer));
    assert.deepEqual([read.cut, read.repeats, read.refused], [false, 0, []], picture);
  }
  /* The bridge's two wooden benches (the ones take 7 called "flat granite bench") are told apart by side, and its lamps. */
  assert.deepEqual(names(L5['t7-bridge']), ['bridge', 'bench on the left', 'bench on the right', 'lamp on the left', 'lamp on the right', 'railing']);
  /* Six lamps, two to a side: the second on each side shares the first one's name, and only the first is kept. */
  assert.deepEqual(names(L5['t7-jetty']), ['path', 'dock', 'lamp on the left', 'lamp in the centre', 'lamp on the right', 'bridge']);
  /* The meadow shows a bench and a path and nothing else (§8dh): the path's two ends make somewhere to walk from and to. */
  const meadow = filmPlaceInventoryNames(ok(parseFilmPlaceInventoryAnswer(L5['c-meadow'])).things);
  assert.deepEqual(meadow, [
    { name: 'bench', box: [575, 692, 688, 857] }, { name: 'path', box: [247, 617, 752, 998] },
    { name: 'near end of the path', box: null }, { name: 'far end of the path', box: null }]);
  assert.deepEqual(filmPlaceInventoryWhere(meadow), [
    { name: 'bench', where: 'in the centre, at the back' }, { name: 'path', where: 'in the centre, near the viewer' },
    { name: 'near end of the path', where: 'its end nearest the viewer' }, { name: 'far end of the path', where: 'its end farthest from the viewer' }]);
  /* A picture that shows three or more names gains no ends; the maple path's bridge stays one name. */
  assert.deepEqual(names(L5['c-maple']), ['bench', 'gate', 'bridge', 'lantern']);
  assert.equal(names(L5['c-meadow']).length >= FILM_PLACE_MARKS_MIN, true);
});

test('the ends are added only for a long thing named exactly, and only when the picture shows fewer than three names', () => {
  const things = (...rows) => rows.map(([label, box]) => ({ label, box }));
  assert.deepEqual(filmPlaceInventoryNames(things(['door', [400, 300, 450, 600]], ['window', [600, 300, 650, 400]])).map((row) => row.name), ['door', 'window'], 'no long thing: no ends');
  assert.deepEqual(filmPlaceInventoryNames(things(['Jetty ', [500, 400, 800, 600]])).map((row) => row.name), ['jetty', 'near end of the jetty', 'far end of the jetty'], 'case and spacing aside');
  /* Owner's film, 2026-12-04, the reader's own answers for a mountain pass and a crag: one landform over the whole picture. */
  const landscape = (label, box) => { const read = ok(parseFilmPlaceInventoryAnswer(JSON.stringify([{ label, bbox_2d: box }]))); return filmPlaceInventoryNames(read.things, read.refused).map((row) => row.name); };
  assert.deepEqual(landscape('snow-covered slope', [0, 150, 999, 998]), ['near end of the snow-covered slope', 'far end of the snow-covered slope']);
  assert.deepEqual(landscape('rock formation', [0, 0, 999, 999]), ['near end of the rock formation', 'far end of the rock formation']);
  assert.deepEqual(filmPlaceInventoryNames([], []), [], 'a picture that lists nothing still has nothing');
  assert.deepEqual(filmPlaceInventoryNames(things(['path', [100, 600, 300, 1000]], ['path', [700, 600, 900, 1000]])).map((row) => row.name),
    ['path on the left', 'path on the right', 'near end of the path on the left', 'far end of the path on the left'], 'the first long thing, by its own name');
  assert.equal(filmPlaceInventoryMarksMin(['door', 'window']), 2);
  assert.equal(filmPlaceInventoryMarksMin(['a', 'b', 'c', 'd', 'e']), FILM_PLACE_MARKS_MIN);
});

test('only an exact repeat is dropped; a box over half the picture or outside it is refused; a non-list answer is a failed listing', () => {
  const twice = ok(parseFilmPlaceInventoryAnswer('```json\n[{"label": "Bench", "bbox_2d": [100, 500, 200, 600]}, {"label": "bench", "bbox_2d": [100, 500, 200, 600]}, {"label": "bench", "bbox_2d": [700, 500, 800, 600]}]\n```'));
  assert.deepEqual(twice.things.map((row) => row.box), [[100, 500, 200, 600], [700, 500, 800, 600]]);
  assert.equal(twice.repeats, 1);
  const big = ok(parseFilmPlaceInventoryAnswer('[{"label": "field", "bbox_2d": [0, 0, 1000, 1000]}, {"label": "bench", "bbox_2d": [0, 1100, 10, 1200]}, {"label": "gate", "bbox_2d": [400, 400, 500, 600]}]'));
  assert.deepEqual(big.things, [{ label: 'gate', box: [400, 400, 500, 600] }]);
  assert.match(big.refused[0], /covers 100% of the picture, so it locates nothing/);
  assert.match(big.refused[1], /is outside the picture/);
  assert.deepEqual(ok(parseFilmPlaceInventoryAnswer('```json\n[]\n```')), { things: [], repeats: 0, refused: [], cut: false }, 'an empty list is a listing of nothing');
  for (const answer of ['The picture shows a bench and a path.', '{"label": "bench", "bbox_2d": [1, 2, 3, 4]}', '```json\n[\n    {"label": "be']) {
    const failed = parseFilmPlaceInventoryAnswer(answer);
    assert.equal(failed.ok, false, answer);
  }
});

test('furniture is held to the names, case and spacing aside, and a refusal or a finding names every name it may use', () => {
  const allowed = names(L5['t7-bridge']);
  assert.deepEqual(filmPlaceFurnitureNotShown(['Bench on the left', 'flat granite bench', 'bridge'], allowed), ['flat granite bench']);
  assert.equal(filmPlaceInventoryRefusal(['bridge', 'bench  on the left', 'railing'], allowed), null);
  assert.equal(filmPlaceInventoryRefusal(['bridge', 'flat granite bench', 'railing'], allowed),
    'The furniture names "flat granite bench", which this place\'s picture does not show. A piece of furniture its picture lacks is drawn into every still here. Choose the furniture only from the things its picture shows, each copied word for word and written word for word in the paragraph: "bridge", "bench on the left", "bench on the right", "lamp on the left", "lamp on the right" and "railing".');
  const finding = filmPlacePictureFurnitureFinding({ furniture: ['bridge', 'flat granite bench'] }, { name: 'Maple Bridge' }, allowed);
  assert.deepEqual([finding.code, finding.severity, finding.path, finding.match], ['PLACE-PICTURE-FURNITURE', 'block', 'furniture', 'flat granite bench']);
  assert.match(finding.message, /^Maple Bridge's picture does not show "flat granite bench"\. .*Name its furniture from what the picture shows \("bridge", "bench on the left", .* and "railing"\)/);
  assert.equal(filmPlacePictureFurnitureFinding({ furniture: ['bridge'] }, { name: 'Maple Bridge' }, allowed), null);
  assert.equal(filmPlacePictureFurnitureFinding({ furniture: ['flat granite bench'] }, { name: 'Maple Bridge' }, null), null, 'a picture not yet listed says nothing');
  assert.equal(filmPlacePictureFurnitureFinding({ furniture: ['flat granite bench'] }, null, allowed), null, 'no picture, nothing to hold it to');
});
