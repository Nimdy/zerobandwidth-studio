/**
 * THREE FALSE BLOCKS ON TAKE 5'S SHOT LIST (Four Seasons, 2026-11-21) that no Fix could clear, because the words were right:
 *   1. CONT-ELSEWHERE by substring: the farmhouse shot "She steps from the heavy wooden door toward the wooden gate." named
 *      "wooden door", the Cabin's furniture, because "heavy wooden door" holds it;
 *   2. CONT-ELSEWHERE across one library location: Snowy Hill and Cabin are both Snowy Hill Cabin, so each blocked the
 *      other's furniture although both pictures show it;
 *   3. LEAK-PROJECT on "heavy wooden door wooden gate", two of the reused farmhouse's own furniture names side by side,
 *      which take 3's panels also used.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { continuityFindings } from '../lib/projects/planning/film-continuity.ts';
import { leakFindings, leakIndex, leakVocabulary } from '../lib/projects/planning/leak-check.ts';

const at = (zone, extra = {}) => ({ zone, facing: null, holding: null, eyeline: null, ...extra });
const place = (placeId, locationId, firstSlot, zones) => ({ directorSceneId: `unit-scene-${placeId}`, placeId, locationId, timeOfDay: 'day', firstSlot, slotCount: 1,
  zones: zones.map((furniture, index) => ({ furniture, x: index - 1, depth: 1 })), axis: { a: zones[0], b: zones[1] ?? zones[0] }, cameraSide: 'near',
  setups: [{ id: `${placeId}-A`, kind: 'wide', from: null, toward: zones[0], facetId: null }], cast: [{ characterId: 'her', entry: zones[0], path: [], exit: null }] });
const shot = (slot, placeId, words, zone) => ({ slot, visual: { placeId, frame: { kind: 'size', size: 'wide' }, props: [], words, motion: { subject: null, envStems: [], destination: zone } },
  continuity: { purpose: 'establish', cut: 'scene-start', setupId: `${placeId}-A`, cast: [{ characterId: 'her', inFrame: true, start: at(zone), end: at(zone) }] } });
const elsewhere = (findings) => findings.filter((row) => row.code === 'CONT-ELSEWHERE').map((row) => row.match);

test('1. a place\'s own longer furniture name is not another place\'s shorter one inside it', () => {
  const blocking = { version: 1, sceneId: 'unit', scenes: [place('farmhouse', 'loc-farm', 0, ['heavy wooden door', 'wooden gate']), place('cabin', 'loc-cabin', 1, ['wooden door', 'lit window'])] };
  const plan = { shots: [shot(0, 'farmhouse', 'She steps from the heavy wooden door toward the wooden gate.', 'heavy wooden door'), shot(1, 'cabin', 'She stands at the wooden door.', 'wooden door')] };
  assert.deepEqual(elsewhere(continuityFindings(plan, blocking)), [], 'the farmhouse names its own heavy wooden door');
  plan.shots[0].visual.words = 'She steps from the heavy wooden door toward the wooden gate and the lit window.';
  assert.deepEqual(elsewhere(continuityFindings(plan, blocking)), ['lit window'], 'the cabin\'s window is still elsewhere');
  plan.shots[0].visual.words = 'She steps from the wooden door toward the wooden gate.';
  assert.deepEqual(elsewhere(continuityFindings(plan, blocking)), ['wooden door'], 'the bare cabin name, not inside the farmhouse\'s, is still elsewhere');
});

test('2. two places drawn from one library location are not elsewhere to each other', () => {
  const blocking = { version: 1, sceneId: 'unit', scenes: [place('snowy-hill', 'loc-hill-cabin', 0, ['cabin', 'railing']), place('cabin', 'loc-hill-cabin', 1, ['single window', 'wooden door'])] };
  const plan = { shots: [shot(0, 'snowy-hill', 'She climbs toward the cabin past the single window.', 'cabin'), shot(1, 'cabin', 'She stands at the wooden door below the cabin railing.', 'wooden door')] };
  assert.deepEqual(elsewhere(continuityFindings(plan, blocking)), [], 'one location shows both places\' furniture');
  const apart = { ...blocking, scenes: blocking.scenes.map((row, index) => ({ ...row, locationId: `loc-${index}` })) };
  assert.deepEqual(elsewhere(continuityFindings(plan, apart)).sort(), ['cabin', 'railing', 'single window'], 'on two locations they are elsewhere, as before');
});

test('3. a copied run made only of the film\'s own furniture words is not a leak; five of another piece\'s words still are', () => {
  const sources = [{ label: "project 'take 3' storyboard panels", kind: 'project', texts: ['She walks from the heavy wooden door toward the wooden gate, the old slate roofs quiet.'] }];
  const field = [{ path: 'shots[1].visual.words', text: 'She steps from the heavy wooden door toward the wooden gate.' }];
  assert.equal(leakFindings(field, leakIndex(sources)).length, 1, 'without the vocabulary the run is held, as before');
  const vocabulary = leakVocabulary(['heavy wooden door', 'wooden gate', 'stone lantern']);
  const index = leakIndex(sources, { vocabulary });
  assert.deepEqual(leakFindings(field, index), []);
  /* The names are left out of the run on both sides, so the other piece's own five words match around them (take 7). */
  const borrowed = [{ path: 'shots[2].visual.words', text: 'Beyond the wooden gate she walks, the old slate roofs quiet.' }];
  assert.equal(leakFindings(borrowed, index)[0]?.match, 'walks old slate roofs quiet', 'five of another piece\'s words are still a leak');
});

/*
 * TAKE 7 (2026-11-22): three runs held the shot list through three Fix rounds, each this film's farmhouse names with one
 * more word, or with the library's own words. The panels and the library text are take 5's, take 6's and Stone
 * Farmhouse's own, as stored; the shot words are take 7's.
 */
test('4. a verb or the library\'s words beside the film\'s names are not a borrowed sentence (take 7)', () => {
  const panels = [
    { label: 'project "Bandwidth: Four Seasons (take 6)" storyboard panels', kind: 'project', texts: [
      'She stands at the heavy wooden door, looking out toward the wooden gate. Weathered blocks form the walls, their gray surfaces textured by time and exposure.',
      'She walks from the weathered stone step toward the wooden gate. Weathered blocks form the walls, their gray surfaces textured by time and exposure.',
    ] },
    { label: 'project "Bandwidth: Four Seasons (take 5)" storyboard panels', kind: 'project', texts: [
      'She moves from the heavy timber entrance toward the wooden gate. Dawn light spills across a meadow of wildflowers, catching on damp earth scattered with cherry blossom petals.',
    ] },
  ];
  const library = ['A low profile of weathered stone blocks rises from a meadow of wildflowers beneath blooming trees. Dawn light spills across the damp earth, catching on scattered cherry blossom petals that carpet the ground. A wooden gate marks the entry point, flanked by mossy posts, leading to a straight stone path that runs between a weathered stone step and a heavy wooden door at the rear wall.'];
  const names = ['heavy wooden door', 'wooden gate', 'weathered stone step', 'single iron lantern', 'wooden bench'];
  const fields = [
    { path: 'shots[0].visual.words', text: 'She stands at the heavy wooden door, looking toward the wooden gate as dawn light spills across the damp earth.' },
    { path: 'shots[3].visual.words', text: 'She walks from the weathered stone step toward the wooden gate, her movements deliberate against the damp earth.' },
  ];
  const before = leakFindings(fields, leakIndex(panels, { own: library })).map((row) => row.match);
  assert.deepEqual(before, ['stands heavy wooden door wooden', 'wooden gate dawn spills across', 'walks weathered stone step wooden'], 'take 7\'s three gates, measured with the names in the run');
  assert.deepEqual(leakFindings(fields, leakIndex(panels, { own: library, vocabulary: leakVocabulary(names) })), []);
  const copied = [{ path: 'shots[5].visual.words', text: 'At the wooden gate, weathered blocks form the walls, their gray surfaces textured by time.' }];
  assert.equal(leakFindings(copied, leakIndex(panels, { own: library, vocabulary: leakVocabulary(names) }))[0]?.code, 'LEAK-PROJECT', 'take 6\'s own sentence about the walls is still held');
});

/*
 * THE DIRECTOR EVALUATION (2026-11-23, turn P6): Stone Farmhouse v1's first facet was gated LEAK-PROJECT against take 5's
 * panels for "damp earth scattered cherry blossom". Those are the library's own words: Stone Farmhouse's description reads
 * "the damp earth, catching on scattered cherry blossom petals", and take 5's panel 1 and the facet both left out
 * "catching". The texts are as GET returned them from the Spark on 2026-11-23: the library description (0793d82d), take 5's
 * panel 1 (4e372351) and the evaluation's Stone Farmhouse v1 facets[0].paragraph (5cb4c5b2). The whole evaluation, and
 * every recorded leak measured against the install's whole library, is in leak-check-director-eval.test.mjs.
 */
test('5. the library\'s own sentence with one word left out is still the library\'s; another piece\'s own run still leaks', () => {
  const library = ['A low profile of weathered stone blocks rises from a meadow of wildflowers beneath blooming trees. Dawn light spills across the damp earth, catching on scattered cherry blossom petals that carpet the ground. A wooden gate marks the entry point, flanked by mossy posts, leading to a straight stone path that runs between a weathered stone step and a heavy wooden door at the rear wall. A single iron lantern hangs beside the entrance, casting a cool glow against the cream-colored mortar. The structure sits quietly under an open sky, its rough-hewn corners softened by creeping vines. A wooden bench rests near the far corner. The ground remains wet with morning dew, reflecting the pale sky above. A low stone wall curves around the side, guiding movement toward the gate. The space feels held in stillness, defined by the quiet geometry of the masonry and the soft gradient of early morning.'];
  const take5 = [{ label: 'project "Bandwidth: Four Seasons (take 5)" (4e372351) storyboard panels', kind: 'project', texts: [
    'She moves from the heavy timber entrance toward the wooden gate. Dawn light spills across a meadow of wildflowers, catching on damp earth scattered with cherry blossom petals. A low profile of weathered stone blocks rises under an open sky, its rough-hewn corners softened by creeping vines. A wooden gate marks the entry point, flanked by mossy posts, leading to a straight stone path that runs between a weathered stone step and a heavy wooden door at the rear wall. A single iron lantern hangs beside the entrance, casting a cool glow against cream-colored mortar. A wooden bench rests near the far corner. The ground remains wet with morning dew, reflecting the pale sky. A low stone wall curves around the side, guiding movement toward the gate. The space holds stillness, defined by quiet masonry geometry and a soft gradient of early morning.',
  ] }];
  const facet = [{ path: 'facets[0].paragraph', text: 'The wooden gate in the centre stands flanked by mossy posts that rise from the damp earth. Scattered cherry blossom petals carpet the ground around the base, catching the dawn light. The rough texture of the weathered stone blocks meets the smooth curve of the moss, while the cream-colored mortar glows softly in the low angle of the sun. A straight stone path leads inward, bordered by the creeping vines that soften the structure\'s corners.' }];
  const rows = (fields, index) => leakFindings(fields, index).map((row) => [row.path, row.code, row.match]);
  assert.deepEqual(rows(facet, leakIndex(take5)), [['facets[0].paragraph', 'LEAK-PROJECT', 'damp earth scattered cherry blossom']], 'the stored finding, measured without the library');
  assert.deepEqual(rows(facet, leakIndex(take5, { own: library })), [], 'the library\'s sentence with "catching" left out is the library\'s words');
  /* Take 5's own writing: no library text holds "timber". */
  const own = [{ path: 'shots[0].visual.words', text: 'She moves from the heavy timber entrance toward the wooden gate.' }];
  assert.deepEqual(rows(own, leakIndex(take5, { own: library })), [['shots[0].visual.words', 'LEAK-PROJECT', 'moves heavy timber entrance wooden']], 'take 5\'s own run still leaks');
  /* The film's own names are left out of the library's words too, before a word may be left out (take 7's names, test 4):
     the gate sentence names three of them, so read with the names in, the library's runs are too far apart to excuse it. */
  const names = leakVocabulary(['heavy wooden door', 'wooden gate', 'weathered stone step', 'single iron lantern', 'wooden bench']);
  const gate = [{ path: 'facets[1].paragraph', text: 'A wooden gate marks the entry point, flanked by mossy posts, leading to a straight stone path that runs between a weathered stone step and a heavy wooden door at the rear wall.' }];
  assert.equal(rows(gate, leakIndex(take5, { vocabulary: names })).length, 1, 'measured without the library, take 5 quoted the gate sentence first');
  assert.deepEqual(rows(gate, leakIndex(take5, { own: library, vocabulary: names })), [], 'with the names left out of the library\'s words as well, it is the library\'s');
  /* Only this piece's own and the library's words are read with a word left out; another piece's run is read whole. */
  const orchard = [{ path: 'paragraph', text: 'The orchard burns copper in the dusk wind.' }];
  const near = [{ label: 'project "Other" storyboard panels', kind: 'project', texts: ['The orchard burns red copper in the dusk wind.'] }];
  assert.deepEqual(rows(orchard, leakIndex(near, { own: library })), [], 'another piece\'s run with a word left out is not its run');
  /* At most one word: a run that leaves out two of the library's words is read as the other piece's again. */
  const other = [{ label: 'project "Other" storyboard panels', kind: 'project', texts: ['The orchard burns copper in the dusk wind.'] }];
  assert.deepEqual(rows(orchard, leakIndex(other, { own: ['The orchard burns red copper in the dusk wind.'] })), [], 'one word left out of the library\'s');
  assert.deepEqual(rows(orchard, leakIndex(other, { own: ['The orchard burns deep red copper in the dusk wind.'] })),
    [['paragraph', 'LEAK-PROJECT', 'orchard burns copper dusk wind']], 'two words left out of the library\'s');
});
