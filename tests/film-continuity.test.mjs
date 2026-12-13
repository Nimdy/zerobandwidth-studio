import test from 'node:test';
import assert from 'node:assert/strict';
import { screenSide, setupCrossesLine, continuityFindings, blockingLineFindings, continuityPlacement, continuityDestination, continuityFacesAwayToward } from '../lib/projects/planning/film-continuity.ts';

/*
 * THE CHAIN OF SHOT STATES, read in code (2026-11-19, P1). A study with five pieces of furniture laid as its wide sees
 * them, one person who enters at the door and crosses to the desk, and four views. Every finding has its own test that
 * builds the clean list, breaks one thing, and asserts that finding (and no other) appears.
 */
const zones = [
  { furniture: 'steel door', x: 1, depth: 2 }, { furniture: 'oak desk', x: -1, depth: 0 }, { furniture: 'tall window', x: -2, depth: 2 },
  { furniture: 'iron stove', x: 0, depth: 1 }, { furniture: 'book shelf', x: 2, depth: 0 },
];
const setups = [
  { id: '1A', kind: 'wide', from: null, toward: 'steel door', facetId: null },
  { id: '1B', kind: 'side', from: 'right', toward: 'oak desk', facetId: null },
  { id: '1C', kind: 'closer', from: null, toward: 'oak desk', facetId: null },
  { id: '1D', kind: 'side', from: 'left', toward: 'steel door', facetId: null },
];
const scene = (over = {}) => ({ directorSceneId: 'unit-scene-1', placeId: 'study', locationId: null, timeOfDay: 'night', firstSlot: 0, slotCount: 4,
  zones, axis: { a: 'oak desk', b: 'steel door' }, cameraSide: 'near', setups, cast: [{ characterId: 'zero', entry: 'steel door', path: [{ slot: 1, zone: 'oak desk' }], exit: null }], ...over });
const blocking = (over) => ({ version: 1, sceneId: 'unit', scenes: [scene(over)] });
const at = (zone, extra = {}) => ({ zone, facing: null, holding: null, eyeline: null, ...extra });
const shot = (slot, setupId, size, purpose, cut, start, end, words, extra = {}) => ({ slot,
  visual: { placeId: 'study', frame: { kind: 'size', size }, props: extra.props ?? [], words, motion: { subject: null, envStems: [], destination: extra.destination ?? end.zone } },
  continuity: { purpose, cut, setupId, cast: extra.cast ?? [{ characterId: 'zero', inFrame: extra.inFrame ?? true, start, end }] } });
/** Clean: the wide opens on him at the door, he crosses to the desk, the closer view cuts in, the side view sees him pick up the letter. */
function clean() {
  return { shots: [
    shot(0, '1A', 'wide', 'establish', 'scene-start', at('steel door'), at('steel door'), 'He stands at the steel door of the study.'),
    shot(1, '1A', 'medium', 'action', 'continuous', at('steel door'), at('oak desk'), 'He walks from the steel door toward the oak desk.'),
    shot(2, '1C', 'close', 'action', 'cut-in', at('oak desk'), at('oak desk'), 'His hand rests on the oak desk.'),
    shot(3, '1B', 'medium', 'action', 'cut-out', at('oak desk'), at('oak desk', { holding: 'letter' }), 'He stands at the oak desk and lifts the folded letter.', { props: ['letter'], destination: 'folded letter' }),
  ] };
}
const codes = (findings) => findings.map((row) => row.code);
const only = (findings, code) => { assert.ok(findings.length > 0, `expected ${code}`); assert.deepEqual([...new Set(codes(findings))], [code], JSON.stringify(findings, null, 1)); };

test('the clean study scene raises no continuity finding', () => {
  assert.deepEqual(continuityFindings(clean(), blocking()), []);
});

test('screen side is computed from the grid and the set-up, never asked: the table', () => {
  const layout = { zones };
  const table = (setup) => Object.fromEntries(zones.map((zone) => [zone.furniture, screenSide(zone.furniture, setup, layout)]));
  /* The wide sees the grid as laid: x -1 and below on the left, 0 in the centre, 1 and above on the right, at every depth. */
  assert.deepEqual(table(setups[0]), { 'steel door': 'right', 'oak desk': 'left', 'tall window': 'left', 'iron stove': 'centre', 'book shelf': 'right' });
  /* From beside the left wall toward the door: the door sits in the right third, as the side angle's own wording promises; the near-left desk is behind the lens. */
  assert.deepEqual(table(setups[3]), { 'steel door': 'right', 'oak desk': 'off', 'tall window': 'off', 'iron stove': 'right', 'book shelf': 'off' });
  /* From beside the right wall toward the desk: the desk sits in the left third. */
  assert.deepEqual(table(setups[1]), { 'steel door': 'off', 'oak desk': 'left', 'tall window': 'centre', 'iron stove': 'right', 'book shelf': 'off' });
  /* A closer view centres its target. */
  assert.deepEqual(table(setups[2]), { 'steel door': 'off', 'oak desk': 'centre', 'tall window': 'left', 'iron stove': 'right', 'book shelf': 'off' });
  assert.equal(screenSide('no such thing', setups[0], layout), 'off');
  /* The placement the composer gets is this side, and the destination is where the lead ends looking or standing. */
  const scene0 = scene();
  assert.equal(continuityPlacement(clean().shots[0].continuity, scene0), 'right');
  assert.equal(continuityPlacement(clean().shots[2].continuity, scene0), 'centre');
  assert.equal(continuityPlacement({ ...clean().shots[2].continuity, cast: [] }, scene0), 'unset');
  assert.equal(continuityDestination(clean().shots[1].continuity, scene0, [], []), 'oak desk');
  const looks = { ...clean().shots[3].continuity, cast: [{ characterId: 'zero', inFrame: true, start: at('oak desk'), end: at('oak desk', { eyeline: 'letter' }) }] };
  assert.equal(continuityDestination(looks, scene0, [{ id: 'letter', phrase: 'folded letter' }], ['letter']), 'folded letter');
  assert.equal(continuityDestination(looks, scene0, [{ id: 'letter', phrase: 'folded letter' }], []), 'oak desk', 'an unassigned prop is never a destination');
  assert.equal(continuityDestination({ ...looks, cast: [] }, scene0, [], []), 'oak desk', 'with nobody in frame the move ends on what the set-up looks toward');
});

test('CONT-STATE: a person starts somewhere other than where the last shot left them, unless the cut is a time-cut', () => {
  const list = clean(); list.shots[2].continuity.cast[0].start = at('steel door'); list.shots[2].visual.words = 'He stands at the steel door, the oak desk ahead.';
  const findings = continuityFindings(list, blocking());
  assert.ok(findings.some((row) => row.code === 'CONT-STATE' && row.path === 'shots[2].continuity.cast' && /starts at "steel door"/.test(row.message)), JSON.stringify(findings));
  /* The card reads the person by name and the shot by its number (owner's film, 2026-11-19: "2374ec7a-… starts at", "This shot"). */
  const named = continuityFindings(list, blocking(), { names: { zero: 'Zero' } }).find((row) => row.code === 'CONT-STATE' && row.path === 'shots[2].continuity.cast');
  assert.match(named.message, /^In shot 3, Zero starts at "steel door" but the shot before left them at /);
  assert.doesNotMatch(continuityFindings(list, blocking(), { names: { zero: 'Zero' } }).map((row) => row.message).join(' '), /\bzero\b|This shot/);
  list.shots[2].continuity.cut = 'time-cut';
  assert.equal(continuityFindings(list, blocking()).some((row) => row.code === 'CONT-STATE' && row.path === 'shots[2].continuity.cast'), false, 'a time-cut lets time pass');
  /* The blocking's path: by the end of shot 2 he is at the desk. */
  const path = clean(); path.shots[1].continuity.cast[0].end = at('steel door'); path.shots[1].visual.motion.destination = 'steel door';
  path.shots[2].continuity.cut = 'time-cut'; path.shots[3].continuity.cut = 'time-cut';
  only(continuityFindings(path, blocking()), 'CONT-STATE');
});

/* Four Seasons take 6 (2026-11-21): told only where the blocking had her and where the shot put her, the Fix renamed the
   furniture in the still words ("the weathered lamp post" to "the post") and left every zone. Each CONT-STATE message
   now says which field to set, to what, and that the words stay. */
test('CONT-STATE says which continuity field to set and to what, and that the still words keep their furniture', () => {
  const named = { names: { zero: 'Zero' } };
  const start = clean(); start.shots[2].continuity.cast[0].start = at('steel door');
  const moved = continuityFindings(start, blocking(), named).find((row) => row.code === 'CONT-STATE' && row.path === 'shots[2].continuity.cast');
  assert.match(moved.message, /and no shot shows the move\. Change the continuity, not the still words \(keep every furniture name in them as it is\): set shot 3's start\.zone to "oak desk", or set its cut to "time-cut"\.$/);
  /* A shot that ends somewhere else is told it can show the move itself. */
  start.shots[2].continuity.cast[0].end = at('iron stove'); start.shots[2].visual.motion.destination = 'iron stove';
  const walks = continuityFindings(start, blocking(), named).find((row) => row.code === 'CONT-STATE' && row.path === 'shots[2].continuity.cast' && /starts at/.test(row.message));
  assert.match(walks.message, /set shot 3's start\.zone to "oak desk" so the shot itself shows the move to "iron stove", or set its cut to "time-cut"\.$/);
  const end = clean(); end.shots[1].continuity.cast[0].end = at('iron stove'); end.shots[1].visual.motion.destination = 'iron stove';
  const path = continuityFindings(end, blocking(), named).find((row) => row.code === 'CONT-STATE' && row.path === 'shots[1].continuity.cast');
  assert.match(path.message, /^The blocking has Zero at "oak desk" by the end of shot 2; shot 2 ends them at "iron stove"\. Change the continuity, not the still words \(keep every furniture name in them as it is\): set shot 2's end\.zone to "oak desk", where the accepted blocking puts them, and end its motion there\.$/);
  const exit = continuityFindings(clean(), blocking({ cast: [{ characterId: 'zero', entry: 'steel door', path: [{ slot: 1, zone: 'oak desk' }], exit: 'tall window' }] }), named)
    .find((row) => row.code === 'CONT-STATE' && /leave by/.test(row.message));
  assert.match(exit.message, /set shot 4's end\.zone to "tall window", the way out the accepted blocking gives them, and end its motion there\.$/);
});

/* Four Seasons take 6 (2026-11-21): shot 18 named "fallen trunk sections and clustered mossy boulders" and shot 19 "exposed
   roots", all three unseen in the maple forest's picture, so the stills and clips would draw them in. */
test('CONT-UNSEEN: still or clip words naming furniture the place\'s picture does not show', () => {
  const list = clean();
  list.shots[1].visual.words = 'He walks from the steel door toward the oak desk past clustered mossy boulders.';
  list.shots[2].visual.motion.subject = 'His hand rests on the oak desk as a fallen trunk settles outside.';
  const unseen = blocking({ unseen: ['mossy boulders', 'fallen trunk'] });
  const found = continuityFindings(list, unseen).filter((row) => row.code === 'CONT-UNSEEN');
  assert.deepEqual(found.map((row) => [row.path, row.match, row.severity]), [
    ['shots[1].visual.words', 'mossy boulders', 'block'], ['shots[2].visual.motion.subject', 'fallen trunk', 'block']]);
  assert.match(found[0].message, /^Shot 2's still words name "mossy boulders", which this place's picture does not show, so its still would draw it in\./);
  assert.deepEqual(continuityFindings(list, blocking()).filter((row) => row.code === 'CONT-UNSEEN'), [], 'a blocking without a reading has nothing unseen');
  /* The place's own seen furniture is read first: an unseen "desk" is not named by the seen "oak desk". */
  assert.deepEqual(continuityFindings(clean(), blocking({ unseen: ['desk'] })).filter((row) => row.code === 'CONT-UNSEEN'), []);
});

test('CONT-LINE: a view on the other side of the line from the side the scene keeps', () => {
  const list = clean(); list.shots[1].continuity.setupId = '1D';
  only(continuityFindings(list, blocking()), 'CONT-LINE');
  assert.equal(setupCrossesLine(scene(), setups[3]), true);
  assert.equal(setups.filter((setup) => setupCrossesLine(scene(), setup)).map((setup) => setup.id).join(), '1D');
  /* Keeping the far side flips which views cross: the wide itself does. */
  assert.ok(setupCrossesLine(scene({ cameraSide: 'far' }), setups[0]));
  assert.deepEqual(blockingLineFindings(blocking()).map((row) => row.match), ['1D']);
});

test('CONT-JUMP: the same set-up and size again with nothing changed', () => {
  const list = clean(); list.shots[2] = shot(2, '1A', 'medium', 'action', 'continuous', at('oak desk'), at('oak desk'), 'He stands at the oak desk below the steel door.');
  only(continuityFindings(list, blocking()), 'CONT-JUMP');
  list.shots[2].continuity.cast[0].end = at('iron stove'); list.shots[2].visual.motion.destination = 'iron stove';
  assert.equal(continuityFindings(list, blocking()).some((row) => row.code === 'CONT-JUMP'), false, 'something happening in the shot is no jump cut');
});

test('CONT-ESTABLISH: a close shot in a place the film has not shown', () => {
  const list = clean(); list.shots[0] = shot(0, '1C', 'close', 'action', 'scene-start', at('steel door'), at('steel door'), 'The oak desk, and beyond it the steel door.', { inFrame: false });
  only(continuityFindings(list, blocking()), 'CONT-ESTABLISH');
});

test('CONT-PRESENT: a person not in the scene, or in frame where the view does not look', () => {
  const list = clean(); list.shots[1].continuity.cast.push({ characterId: 'anna', inFrame: false, start: at('steel door'), end: at('steel door') });
  only(continuityFindings(list, blocking()), 'CONT-PRESENT');
  const unseen = clean(); unseen.shots[1].continuity.setupId = '1C'; unseen.shots[1].visual.words = 'He walks from the steel door to the oak desk.';
  const findings = continuityFindings(unseen, blocking());
  only(findings, 'CONT-PRESENT'); assert.match(findings[0].message, /does not see/);
});

test('CONT-TIME: words that change the time of day inside a scene, and a scene whose places differ in time', () => {
  const list = clean(); list.shots[1].visual.words = 'At dawn he walks from the steel door toward the oak desk.';
  only(continuityFindings(list, blocking()), 'CONT-TIME');
  const split = { version: 1, sceneId: 'unit', scenes: [scene({ slotCount: 2 }), scene({ placeId: 'yard', timeOfDay: 'early morning', firstSlot: 2, slotCount: 2 })] };
  const report = continuityFindings(clean(), split).filter((row) => row.code === 'CONT-TIME');
  assert.equal(report.length, 1); assert.equal(report[0].severity, 'report', 'only the timing can change a place, so it is reported');
});

/* Four Seasons take 2, 2026-11-19: "the cool morning air" in a dawn scene was refused as naming the day. */
test('CONT-TIME: a morning is at dawn as well as in the day, while noon in a dawn scene and evening in an afternoon one still change the time', () => {
  const dawn = blocking({ timeOfDay: 'dawn' });
  const morning = clean(); morning.shots[1].visual.motion.subject = 'He walks toward the oak desk as the cool morning air settles around him.';
  assert.deepEqual(continuityFindings(morning, dawn), []);
  const noon = clean(); noon.shots[1].visual.motion.subject = 'He walks toward the oak desk in the cool morning air as noon nears.';
  only(continuityFindings(noon, dawn), 'CONT-TIME');
  const evening = clean(); evening.shots[1].visual.motion.envStems = ['The sky deepens into purple as evening approaches.'];
  const findings = continuityFindings(evening, blocking({ timeOfDay: 'afternoon' }));
  only(findings, 'CONT-TIME'); assert.match(findings[0].message, /name dusk/);
  const night = clean(); night.shots[1].visual.words = 'In the morning he walks from the steel door toward the oak desk.';
  only(continuityFindings(night, blocking()), 'CONT-TIME');
});

test('CONT-PROP: a prop that appears in a hand with no pick-up, or is held in frame but never drawn', () => {
  const list = clean(); list.shots[2].continuity.cast[0].start = at('oak desk', { holding: 'letter' }); list.shots[2].continuity.cast[0].end = at('oak desk', { holding: 'letter' });
  list.shots[2].visual.props = ['letter'];
  only(continuityFindings(list, blocking()), 'CONT-PROP');
  const undrawn = clean(); undrawn.shots[3].visual.props = [];
  only(continuityFindings(undrawn, blocking()), 'CONT-PROP');
});

/* Four Seasons take 3, 2026-11-20: three Fix rounds wrote "base ledge" for "stone step"; the finding now asks for the exact words. */
test('CONT-NAMED asks for the furniture in its exact words and says a synonym does not name it', () => {
  const list = clean(); list.shots[1].visual.words = 'He walks from the metal entrance across the study toward the oak desk.';
  const found = continuityFindings(list, blocking()).filter((row) => row.code === 'CONT-NAMED');
  assert.equal(found.length, 1);
  assert.match(found[0].message, /in exactly these words: "steel door"\. Another word for it \(a synonym, "the span" for "stone bridge"\) does not name it\./);
});

test('CONT-NAMED: furniture a shot shows that its still never names (the destination rule, generalised)', () => {
  const list = clean(); list.shots[1].visual.words = 'He walks across the study toward the oak desk.';
  only(continuityFindings(list, blocking()), 'CONT-NAMED');
  /* The composed still is the text read, when there is one. */
  assert.deepEqual(continuityFindings(list, blocking(), { stills: { 1: 'A dim study. He walks from the steel door toward the oak desk.' } }), []);
});

/* Owner's decision, 2026-11-20: on a measured blocking (`film-blocking@2`) every zone is furniture the place's picture
   shows, and the still is an edit of that picture, so leaving it unnamed is a report the Fix never chases. Take 4's
   CONT-NAMED rose from 23 to 17 to 20 across Fix rounds. A blocking whose zones are words keeps the block. */
test('CONT-NAMED is a report on a blocking measured from the picture, and stays a block on one made of words', () => {
  const list = clean(); list.shots[1].visual.words = 'He walks across the study toward the oak desk.';
  const measured = { version: 2, sceneId: 'unit', scenes: [{ ...scene(), reading: { version: 1, boxes: [] }, unseen: [] }] };
  const report = continuityFindings(list, measured).filter((row) => row.code === 'CONT-NAMED');
  assert.deepEqual(report.map((row) => [row.severity, row.match]), [['report', 'steel door']]);
  assert.match(report[0].message, /The place's picture shows it and the still is drawn from that picture, so it stays/);
  assert.doesNotMatch(report[0].message, /Name it in visual\.words/, 'a report asks the Fix for nothing');
  const words = continuityFindings(list, blocking()).filter((row) => row.code === 'CONT-NAMED');
  assert.deepEqual(words.map((row) => [row.severity, row.match]), [['block', 'steel door']]);
});

/* Four Seasons take 4, 2026-11-20: shot 14 was planned waist up and said "meets her soles"; it came back head to toe
   and barefoot, and with the clause gone, knee-up in jeans, at two seeds. */
test('CONT-FRAME-BODY: a medium or close still that names the feet or what is on them is a block; a wide one is not', () => {
  const list = clean(); list.shots[1].visual.words = 'He walks from the steel door toward the oak desk, his boots loud on the boards.';
  const found = continuityFindings(list, blocking()).filter((row) => row.code === 'CONT-FRAME-BODY');
  assert.deepEqual(found.map((row) => [row.severity, row.match, row.path]), [['block', 'his boots', 'shots[1].visual.words']]);
  assert.match(found[0].message, /is a medium shot, but its still's words name "his boots"/);
  const close = clean(); close.shots[2].visual.words = 'His hand rests on the oak desk, his bare feet cold.';
  assert.deepEqual(continuityFindings(close, blocking()).filter((row) => row.code === 'CONT-FRAME-BODY').map((row) => row.match), ['his bare feet']);
  const wide = clean(); wide.shots[0].visual.words = 'He stands at the steel door of the study, his boots wet.';
  assert.deepEqual(continuityFindings(wide, blocking()).filter((row) => row.code === 'CONT-FRAME-BODY'), [], 'a wide shot shows the feet anyway');
  /* Take 4 shot 26: "trampling the fresh snow with steady, deliberate steps" drew a full figure; without it, waist up, 2 of 2. */
  const steps = clean(); steps.shots[1].visual.words = 'He walks from the steel door toward the oak desk with slow, heavy steps.';
  assert.deepEqual(continuityFindings(steps, blocking()).filter((row) => row.code === 'CONT-FRAME-BODY').map((row) => row.match), ['with slow, heavy steps']);
  const stair = clean(); stair.shots[1].visual.words = 'He walks from the steel door toward the oak desk past the stone steps.';
  assert.deepEqual(continuityFindings(stair, blocking()).filter((row) => row.code === 'CONT-FRAME-BODY'), [], 'stone steps are furniture, not footwork');
  const ankles = clean(); ankles.shots[1].visual.words = 'He walks from the steel door toward the oak desk, dust at his ankles.';
  assert.deepEqual(continuityFindings(ankles, blocking()).filter((row) => row.code === 'CONT-FRAME-BODY'), [], 'take 4 shot 10 named ankles and kept its medium');
});

/* Take 4, 2026-11-20: shot 27, seen from behind and "gazing up at the lit window", drew her twice at one seed of two;
   shots 11 and 31 with a gaze from behind did not. A report, never sent to a Fix. */
test('CONT-BACK-GAZE: a gaze in the words of a still seen from behind is reported, and only from behind', () => {
  const list = clean();
  list.shots[1].continuity.cast[0].start = at('oak desk', { facing: 'steel door' });
  list.shots[1].visual.words = 'He stands at the oak desk, gazing at the steel door.';
  const found = continuityFindings(list, blocking()).filter((row) => row.code === 'CONT-BACK-GAZE');
  assert.deepEqual(found.map((row) => [row.severity, row.match]), [['report', 'gazing at']]);
  assert.match(found[0].message, /shows zero from behind, toward "steel door", but its still's words give .* \("gazing at"\)/);
  const frontal = clean(); frontal.shots[1].visual.words = 'He walks from the steel door toward the oak desk, looking at the oak desk.';
  assert.deepEqual(continuityFindings(frontal, blocking()).filter((row) => row.code === 'CONT-BACK-GAZE'), [], 'walking toward the camera is frontal');
});

/* §8cy (2026-11-20): a still drawn facing the lens while the plan walked her away made the clip walk her the other way. */
test('who has their back to the camera is computed from what they face or walk to, never asked', () => {
  const sc = scene();
  const one = (setupId, start, end) => ({ purpose: 'action', cut: 'continuous', setupId, cast: [{ characterId: 'zero', inFrame: true, start, end }] });
  assert.equal(continuityFacesAwayToward(one('1A', at('oak desk', { facing: 'steel door' }), at('oak desk')), sc), 'steel door', 'facing the door, further up the room than the desk');
  assert.equal(continuityFacesAwayToward(one('1A', at('steel door', { facing: 'oak desk' }), at('steel door')), sc), null, 'facing the desk, toward the wide: frontal');
  assert.equal(continuityFacesAwayToward(one('1A', at('iron stove'), at('steel door')), sc), 'steel door', 'walking up the room to the door, with no facing given');
  assert.equal(continuityFacesAwayToward(one('1A', at('steel door'), at('oak desk')), sc), null, 'walking down the room toward the wide');
  assert.equal(continuityFacesAwayToward(one('1A', at('steel door', { facing: 'steel door' }), at('steel door')), sc), 'steel door', 'at the door and facing it');
  assert.equal(continuityFacesAwayToward(one('1A', at('steel door'), at('steel door')), sc), null, 'standing still with nothing faced: not turned');
  assert.equal(continuityFacesAwayToward(one('1A', at('book shelf', { facing: 'oak desk' }), at('book shelf')), sc), null, 'across the room, sideways to the wide: not turned');
  const two = { ...one('1A', at('oak desk', { facing: 'steel door' }), at('oak desk')) };
  two.cast = [...two.cast, { characterId: 'anna', inFrame: true, start: at('iron stove'), end: at('iron stove') }];
  assert.equal(continuityFacesAwayToward(two, sc), null, 'two people in frame: no single person to turn');
});

/* Four Seasons take 4, 2026-11-20: a Fix wrote the farmhouse's door and step into a meadow shot. */
test('CONT-ELSEWHERE: a shot whose still words name furniture that only another place of the film holds', () => {
  const garden = { ...scene(), directorSceneId: 'unit-scene-2', placeId: 'garden', firstSlot: 4, slotCount: 2,
    zones: [{ furniture: 'stone fountain', x: 0, depth: 1 }, { furniture: 'oak desk', x: 1, depth: 0 }], setups: [{ id: '2A', kind: 'wide', from: null, toward: 'stone fountain', facetId: null }], cast: [] };
  const both = { version: 1, sceneId: 'unit', scenes: [scene(), garden] };
  assert.deepEqual(continuityFindings(clean(), both), [], 'each shot names only its own place');
  const borrowed = clean(); borrowed.shots[1].visual.words = 'He walks from the steel door toward the oak desk, past the stone fountain.';
  only(continuityFindings(borrowed, both), 'CONT-ELSEWHERE');
  assert.match(continuityFindings(borrowed, both)[0].message, /^Shot 2's still words name "stone fountain", which is in another place/);
  /* "oak desk" stands in both places: naming it here names this place's own. */
  assert.ok(!codes(continuityFindings(clean(), both)).includes('CONT-ELSEWHERE'));
});

/* Four Seasons take 5, 2026-11-21 (§8de): 15 of 36 stills carried a sentence about the place with nobody in it, and the
   stills drew a gate and wall into a meadow that has none, a cairn and a boardwalk, at both seeds; without the sentences
   the picture's own furniture came back 6 of 6. A gate the Director's Fix rewrites. */
test('PLACE-DESCRIBED: a sentence of still words that names the place\'s furniture and no person is a gate, with someone in frame', () => {
  const furniture = { study: ['steel door', 'oak desk', 'tall window', 'iron stove', 'book shelf', 'mossy gate'] };
  const options = { placeFurniture: furniture, personForms: ['an old fisherman'] };
  const list = clean();
  list.shots[0].visual.words = 'The place opens at a mossy gate where the earth meets the sky. He stands at the steel door of the study.';
  const found = continuityFindings(list, blocking(), options).filter((row) => row.code === 'PLACE-DESCRIBED');
  assert.deepEqual(found.map((row) => [row.severity, row.path, row.match]), [['gate', 'shots[0].visual.words', 'The place opens at a mossy gate where the earth meets the sky.']]);
  assert.match(found[0].message, /^Shot 1's words describe the place on its own: "The place opens at a mossy gate where the earth meets the sky\."\. .*Name "mossy gate" in a sentence about the person/);
  /* Furniture the picture does not show is caught as well as furniture it does: the designed list, not the reading. */
  const shown = clean(); shown.shots[1].visual.words = 'Dawn light spills across the room, catching on the iron stove. He walks from the steel door toward the oak desk.';
  assert.deepEqual(continuityFindings(shown, blocking(), options).filter((row) => row.code === 'PLACE-DESCRIBED').map((row) => row.match), ['Dawn light spills across the room, catching on the iron stove.']);
  /* Two sentences, two findings; a sentence about him naming furniture, and one naming no furniture, are not findings. */
  const two = clean(); two.shots[3].visual.words = 'The oak desk is cluttered. A tall window frames the night. He stands at the oak desk and lifts the folded letter. Rain streaks the glass.';
  assert.deepEqual(continuityFindings(two, blocking(), options).filter((row) => row.code === 'PLACE-DESCRIBED').map((row) => row.match), ['The oak desk is cluttered.', 'A tall window frames the night.']);
  /* A cast form reads as a person: "the fisherman" by the oak desk is about him. */
  const form = clean(); form.shots[1].visual.words = 'The fisherman waits by the oak desk at night.';
  assert.deepEqual(continuityFindings(form, blocking(), options).filter((row) => row.code === 'PLACE-DESCRIBED'), []);
});

test('PLACE-DESCRIBED: with nobody in frame, or without the place furniture, nothing is said', () => {
  const options = { placeFurniture: { study: ['steel door', 'oak desk'] } };
  const empty = clean();
  empty.shots[0].continuity.cast[0].inFrame = false;
  empty.shots[0].visual.words = 'The steel door stands closed under the lamp.';
  assert.deepEqual(continuityFindings(empty, blocking(), options).filter((row) => row.code === 'PLACE-DESCRIBED'), [], 'an empty frame is described by its furniture');
  const list = clean(); list.shots[0].visual.words = 'The steel door stands closed. He waits beside it.';
  assert.deepEqual(continuityFindings(list, blocking()).filter((row) => row.code === 'PLACE-DESCRIBED'), [], 'no place furniture given: the check does not run');
  assert.equal(continuityFindings(list, blocking(), options).filter((row) => row.code === 'PLACE-DESCRIBED').length, 1);
});
