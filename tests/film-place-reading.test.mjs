/**
 * WHERE THINGS STAND IN A PLACE'S PICTURE, MEASURED (`film-blocking@2`, MEASURED_REFERENCE §8cu). The four answers below
 * are the vision model's own words, verbatim, for Four Seasons take 2's four kept wide pictures, read through this
 * module's instrument under the shared reservation on 2026-11-20 (Spark, Qwen3-VL-8B Q4_K_M, 1344x768 JPEG at quality
 * 90; 238, 166, 103 and 107 s). Their bottoms match §8cu's farmhouse order exactly (998, 717, 692, 665, 615).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { FILM_PLACE_READING_INSTRUMENT, filmPlaceDepths, filmPlaceLayout, filmPlaceLayoutFacts, filmPlaceMeasureProblem, filmPlaceReadingPrompt, filmPlaceX,
  parseFilmPlaceGroundingAnswer } from '../lib/projects/planning/film-place-reading.ts';

const ok = (result) => { assert.equal(result.ok, true, result.error); return result.value; };
const TAKE2 = {
  farmhouse: { marks: ['wooden gate', 'stone path', 'weathered stone step', 'heavy wooden door', 'wooden bench'],
    answer: '```json\n[\n\t{"label": "wooden gate", "bbox_2d": [435, 523, 573, 692], "confidence": 0.98},\n\t{"label": "stone path", "bbox_2d": [372, 692, 644, 998], "confidence": 0.98},\n\t{"label": "weathered stone step", "bbox_2d": [442, 620, 568, 717], "confidence": 0.98},\n\t{"label": "heavy wooden door", "bbox_2d": [465, 423, 547, 615], "confidence": 0.98},\n\t{"label": "wooden bench", "bbox_2d": [683, 586, 780, 665], "confidence": 0.98}\n]\n```' },
  wheat: { marks: ['foot of a dirt path', 'wooden fence post', 'weathered wooden jetty', 'low stone bench', 'rusted metal gate'],
    answer: '```json\n[\n\t{"label": "foot of a dirt path", "bbox_2d": [332, 612, 772, 997]},\n\t{"label": "wooden fence post", "bbox_2d": [403, 464, 417, 623]},\n\t{"label": "wooden fence post", "bbox_2d": [707, 497, 725, 708]},\n\t{"label": "weathered wooden jetty", "bbox_2d": [500, 507, 687, 642]},\n\t{"label": "low stone bench", "bbox_2d": [500, 552, 606, 620]},\n\t{"label": "rusted metal gate", "bbox_2d": [613, 497, 677, 642]}\n]\n```' },
  maple: { marks: ['wooden gate', 'dirt track', 'stone bridge', 'wooden bench', 'glowing lantern'],
    answer: '```json\n[\n\t{"label": "wooden gate", "bbox_2d": [343, 518, 430, 623]},\n\t{"label": "dirt track", "bbox_2d": [51, 518, 728, 997]},\n\t{"label": "stone bridge", "bbox_2d": [496, 503, 712, 602]},\n\t{"label": "wooden bench", "bbox_2d": [295, 596, 372, 666]},\n\t{"label": "glowing lantern", "bbox_2d": [604, 553, 621, 607]}\n]\n```' },
  cabin: { marks: ['foot of the snowy path', 'wooden railing', 'stone steps', 'wooden door', 'stone bench', 'lantern'],
    answer: '```json\n[\n\t{"label": "foot of the snowy path", "bbox_2d": [175, 537, 677, 998]},\n\t{"label": "wooden railing", "bbox_2d": [0, 455, 592, 1000]},\n\t{"label": "stone steps", "bbox_2d": [447, 452, 522, 617]},\n\t{"label": "wooden door", "bbox_2d": [519, 315, 553, 442]},\n\t{"label": "stone bench", "bbox_2d": [487, 423, 582, 452]},\n\t{"label": "lantern", "bbox_2d": [425, 432, 438, 475]}\n]\n```' },
};
const read = (place) => ok(parseFilmPlaceGroundingAnswer(TAKE2[place].answer, TAKE2[place].marks));
const layout = (place) => filmPlaceLayout(read(place).marks.map(({ furniture, box }) => ({ furniture, box })));
const zone = (place, furniture) => layout(place).zones.find((row) => row.furniture === furniture);

test('the instrument asks exactly what §8cu measured', () => {
  assert.equal(filmPlaceReadingPrompt(TAKE2.farmhouse.marks), 'Locate each of these things in the image and output their bounding boxes in JSON, as a list of {"label": "<thing>", "bbox_2d": [x1, y1, x2, y2]}. Things: ["wooden gate", "stone path", "weathered stone step", "heavy wooden door", "wooden bench"] If one of these things is not in the image, leave it out of the list.');
  assert.deepEqual([FILM_PLACE_READING_INSTRUMENT.model, FILM_PLACE_READING_INSTRUMENT.width, FILM_PLACE_READING_INSTRUMENT.temperature, FILM_PLACE_READING_INSTRUMENT.maxTokens],
    ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', 1344, 0, 700]);
});

test('the farmhouse: the gate stands behind the path and in front of the door, as the picture shows it (take 2 walked her back into the house)', () => {
  const gate = zone('farmhouse', 'wooden gate'), path = zone('farmhouse', 'stone path'), door = zone('farmhouse', 'heavy wooden door');
  assert.ok(gate.depth > path.depth, 'the gate is behind the path');
  assert.ok(gate.depth <= door.depth, 'the gate is in front of the door, or level with it');
  assert.deepEqual(layout('farmhouse').zones, [
    { furniture: 'wooden gate', x: 0, depth: 1 }, { furniture: 'stone path', x: 0, depth: 0 }, { furniture: 'weathered stone step', x: 0, depth: 1 },
    { furniture: 'heavy wooden door', x: 0, depth: 2 }, { furniture: 'wooden bench', x: 1, depth: 1 }]);
  assert.deepEqual(layout('farmhouse').nearestToFarthest, ['stone path', 'weathered stone step', 'wooden gate', 'wooden bench', 'heavy wooden door'], '§8cu: 998 > 717 > 692 > 665 > 615');
  /* film-blocking@1's invented layout for this place, for the record: the gate at depth 0, the door at depth 2. */
  assert.notEqual(gate.depth, 0);
});

test('the other three places: each mark read where its picture shows it, by side and by depth band', () => {
  assert.deepEqual(layout('wheat').zones.map((row) => [row.furniture, row.x, row.depth]), [
    ['foot of a dirt path', 0, 0], ['wooden fence post', 0, 2], ['weathered wooden jetty', 0, 1], ['low stone bench', 0, 2], ['rusted metal gate', 0, 1]]);
  assert.deepEqual(layout('maple').zones.map((row) => [row.furniture, row.x, row.depth]), [
    ['wooden gate', 0, 2], ['dirt track', 0, 0], ['stone bridge', 0, 2], ['wooden bench', 0, 1], ['glowing lantern', 0, 2]]);
  assert.deepEqual(layout('cabin').zones.map((row) => [row.furniture, row.x, row.depth]), [
    ['foot of the snowy path', 0, 0], ['wooden railing', -1, 0], ['stone steps', 0, 1], ['wooden door', 0, 2], ['stone bench', 0, 2], ['lantern', 0, 2]]);
  for (const place of Object.keys(TAKE2)) assert.deepEqual(layout(place).unseen, [], `${place}: every mark is in its picture (21 of 21, §8cu)`);
});

test('the depth rule is the least-variance split of each picture into three bands, never a fixed height', () => {
  for (const place of Object.keys(TAKE2)) {
    const marks = read(place).marks, bottoms = marks.map((mark) => mark.box[3]).sort((a, b) => b - a);
    let best = null;
    for (let i = 1; i < bottoms.length; i++) for (let j = i + 1; j < bottoms.length; j++) {
      const bands = [bottoms.slice(0, i), bottoms.slice(i, j), bottoms.slice(j)];
      const sse = bands.reduce((sum, band) => { const mean = band.reduce((a, b) => a + b, 0) / band.length; return sum + band.reduce((a, b) => a + (b - mean) ** 2, 0); }, 0);
      if (!best || sse < best.sse - 1e-9) best = { sse, bands };
    }
    const derived = [0, 1, 2].map((depth) => marks.filter((mark, at) => filmPlaceDepths(marks.map((row) => row.box[3]))[at] === depth).map((mark) => mark.box[3]).sort((a, b) => b - a));
    assert.deepEqual(derived, best.bands, place);
  }
  /* By rank within the place: the same order lower in another frame gives the same bands. */
  assert.deepEqual(filmPlaceDepths([998, 717, 692, 665, 615]), filmPlaceDepths([598, 317, 292, 265, 215]));
  assert.deepEqual(filmPlaceDepths([500]), [1], 'one mark: the middle');
  assert.deepEqual(filmPlaceDepths([900, 400]), [0, 2], 'two bands: near and back');
  assert.deepEqual(filmPlaceDepths([700, 700, 700]), [1, 1, 1], 'level marks share a band');
});

test('across: the third of the picture a box centre is in is the third the wide computes for its zone', () => {
  assert.deepEqual([[0, 0, 100, 10], [200, 0, 266, 10], [300, 0, 400, 10], [600, 0, 733, 10], [700, 0, 800, 10], [900, 0, 1000, 10]].map(filmPlaceX), [-2, -1, 0, 0, 1, 2]);
});

test('the first box of a mark boxed twice is the one kept: the wheat field\'s second "wooden fence post" is the lantern\'s post', () => {
  const post = read('wheat').marks.find((mark) => mark.furniture === 'wooden fence post');
  assert.deepEqual(post.box, [403, 464, 417, 623], 'the fence post left of the path');
  assert.deepEqual(post.alsoBoxed, [[707, 497, 725, 708]], 'the lantern\'s post, larger, kept only as evidence');
  assert.equal(zone('wheat', 'wooden fence post').x, 0);
});

test('the answer is read strictly: a list of labelled boxes, labels matched word for word, boxes inside the picture', () => {
  const marks = ['wooden gate', 'stone path'];
  const parsed = ok(parseFilmPlaceGroundingAnswer('[{"label": "Wooden  Gate", "bbox_2d": [1, 2, 3, 4]}, {"label": "stone steps", "bbox_2d": [5, 6, 7, 8]}, {"label": "stone path", "bbox_2d": [9, 9, 9, 20]}, {"label": "stone path", "bbox_2d": [0, 0, 1001, 5]}, {"bbox_2d": [1, 1, 2, 2]}]', marks));
  assert.deepEqual(parsed.marks, [{ furniture: 'wooden gate', box: [1, 2, 3, 4], alsoBoxed: [] }, { furniture: 'stone path', box: null, alsoBoxed: [] }]);
  assert.deepEqual(parsed.unmatched, [{ label: 'stone steps', box: [5, 6, 7, 8] }], 'a near miss is the model naming something else');
  assert.equal(parsed.refused.length, 3);
  assert.equal(parseFilmPlaceGroundingAnswer('The gate is in the middle.', marks).ok, false);
  assert.equal(parseFilmPlaceGroundingAnswer('```json\n{"label": "wooden gate"}\n```', marks).ok, false);
  assert.deepEqual(ok(parseFilmPlaceGroundingAnswer('```json\n[]\n```', marks)).marks.map((mark) => mark.box), [null, null], 'an empty list is a reading that found nothing');
});

test('a stored measurement is held to its place\'s furniture, in order, each box inside the picture', () => {
  const marks = [{ furniture: 'a', box: [1, 2, 3, 4] }, { furniture: 'b', box: null }];
  const measure = { sha256: 'a'.repeat(64), pictureSha256: 'b'.repeat(64), marks };
  assert.equal(filmPlaceMeasureProblem(measure, ['a', 'b']), null);
  assert.match(filmPlaceMeasureProblem(measure, ['b', 'a']), /marks\[0\] must be "b"/);
  assert.match(filmPlaceMeasureProblem({ ...measure, marks: [marks[0]] }, ['a', 'b']), /each of the place's 2/);
  assert.match(filmPlaceMeasureProblem({ ...measure, marks: [{ furniture: 'a', box: [5, 2, 3, 4] }, marks[1]] }, ['a', 'b']), /no area/);
  assert.match(filmPlaceMeasureProblem({ ...measure, extra: 1 }, ['a', 'b']), /exactly/);
});

test('the planner is told the positions as facts: nearest to farthest, the bands, the sides, and what the picture does not show', () => {
  const facts = filmPlaceLayoutFacts(1, 'Stone Farmhouse', layout('farmhouse'));
  assert.equal(facts, [
    'Scene 1, Stone Farmhouse, measured from its wide picture:',
    '- from nearest to farthest: stone path; weathered stone step; wooden gate; wooden bench; heavy wooden door.',
    '- near the viewer: stone path; in the middle: wooden gate, weathered stone step and wooden bench; at the back: heavy wooden door.',
    '- across the picture: centre: wooden gate, stone path, weathered stone step and heavy wooden door; right: wooden bench.',
    '- not in the picture, so nobody can stand at, enter by, leave by or look toward it from a view: nothing; every piece is in it.',
  ].join('\n'));
  const blind = filmPlaceLayout([{ furniture: 'wooden gate', box: [400, 500, 600, 700] }, { furniture: 'heavy wooden door', box: null }]);
  assert.match(filmPlaceLayoutFacts(2, 'Stone Farmhouse', blind), /not in the picture, so nobody can stand at, enter by, leave by or look toward it from a view: heavy wooden door\./);
});

/* Four Seasons take 3, 2026-11-20: a lantern the picture does not show came back boxed as the whole frame. */
test('a box over half the picture locates nothing: its mark reads as not shown, and a real large mark is kept', async () => {
  const { parseFilmPlaceGroundingAnswer, FILM_PLACE_BOX_MAX_SHARE, FILM_PLACE_READING_INSTRUMENT } = await import('../lib/projects/planning/film-place-reading.ts');
  assert.equal(FILM_PLACE_READING_INSTRUMENT.version, 3);
  assert.equal(FILM_PLACE_BOX_MAX_SHARE, 0.5);
  const answer = JSON.stringify([
    { label: 'worn stones', bbox_2d: [477, 623, 527, 997] },
    { label: 'rusting iron lantern', bbox_2d: [0, 0, 1000, 1000] },
    { label: 'ancient trunks', bbox_2d: [0, 0, 1000, 800] },
    { label: 'dirt track', bbox_2d: [101, 517, 747, 997] },
  ]);
  const read = parseFilmPlaceGroundingAnswer(answer, ['worn stones', 'rusting iron lantern', 'ancient trunks', 'dirt track']);
  assert.equal(read.ok, true);
  assert.deepEqual(read.value.marks.map((mark) => [mark.furniture, mark.box]), [
    ['worn stones', [477, 623, 527, 997]], ['rusting iron lantern', null], ['ancient trunks', null], ['dirt track', [101, 517, 747, 997]]]);
  assert.equal(read.value.refused.length, 2);
  assert.match(read.value.refused[0], /"rusting iron lantern".*covers 100% of the picture, so it locates nothing/);
  assert.match(read.value.refused[1], /"ancient trunks".*covers 80%/);
});
