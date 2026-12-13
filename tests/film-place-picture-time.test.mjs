/**
 * A PLACE KEEPS ITS PICTURE'S TIME OF DAY (Four Seasons take 5, 2026-11-21). Take 5's Snowy Hill was designed "late
 * afternoon" on the library's Snowy Hill Cabin, whose description opens "The evening sky rests above a white valley";
 * stills 28, 29 and 34 came back in daylight beside dusk ones. Take 4's mountain cabin said "night" on the same evening
 * picture. The other fourteen places of those takes agreed with their pictures' words, or the words named no time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmPlacePictureTimeFinding } from '../lib/projects/planning/film-continuity.ts';

const HILL = { name: 'Snowy Hill Cabin', description: 'The evening sky rests above a white valley, holding the hill where a small wooden cabin sits. The scene holds still under the quiet dark.' };
const FARMHOUSE = { name: 'Stone Farmhouse', description: 'Dawn light falls across the old stone walls, and the morning mist lifts off the garden.' };
const find = (timeOfDay, picture) => filmPlacePictureTimeFinding({ timeOfDay }, picture);

test('take 5\'s Snowy Hill and take 4\'s mountain cabin disagree with their evening picture: a gate on timeOfDay naming both times', () => {
  for (const said of ['late afternoon', 'night']) {
    const finding = find(said, HILL);
    assert.ok(finding, said);
    assert.equal(finding.code, 'PLACE-PICTURE-TIME');
    assert.equal(finding.severity, 'gate', 'it holds acceptance and earns the Director a retake, like the other place gates');
    assert.equal(finding.path, 'timeOfDay');
    assert.equal(finding.match, said, 'the artist can reword exactly that field');
    assert.match(finding.message, /^Snowy Hill Cabin's picture is set at dusk \(its description says "evening"\), but this place says "/);
  }
});

test('a time the picture\'s words name agrees, and so does a word that also names its neighbour, on either side', () => {
  for (const said of ['dusk', 'twilight', 'evening', 'Twilight, the last light going']) assert.equal(find(said, HILL), null, said);
  assert.equal(find('dawn', FARMHOUSE), null);
  assert.equal(find('dawn', { name: 'Orchard', description: 'Cool morning air over the orchard rows.' }), null, 'a picture described in the morning shows dawn too');
  assert.equal(find('morning', { name: 'Yard', description: 'The yard at dawn, the grass still wet.' }), null, 'a place in the morning reads as dawn too');
  assert.equal(find('dusk falling into night', HILL), null, 'a place naming the picture\'s time among others is not contradicted');
});

test('nothing is said where either side names no time, or no picture is bound', () => {
  assert.equal(find('late afternoon', { name: 'blossom-meadow', description: 'A meadow of swaying wildflowers under cherry trees.' }), null);
  assert.equal(find('overcast', HILL), null, 'a place whose time names none of the four');
  assert.equal(find('night', null), null);
  assert.equal(find('night', undefined), null);
});
