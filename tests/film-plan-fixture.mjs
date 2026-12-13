import { parseFilmStyleProposal } from '../lib/projects/planning/film-design.ts';
import { createFilmNotes, createFilmSourceSpan, createFilmDurationDeclaration } from '../lib/projects/planning/film-sources.ts';
import { filmPitchFixture, filmPresenceFixture, filmPlaceFixture, filmStyleFixture } from './film-design-fixture.mjs';
/** `declared`: the first scene's stated length; 5.02 s is the fixture as recorded before the 5.6 s floor (owner, 2026-12-06), for byte pins of older records. */
export function filmPlanFixture(fps = 25, targetDurationSeconds = null, { declared = '12.04' } = {}) {
  const a = '# Hall\r\nDuration: ' + declared + ' seconds\r\nZERO:  ‘Wait…’ 🛰️\r\nZERO:  ‘Wait…’ 🛰️\r\n';
  const b = '# Hall again\r\nANNA: 日本語。\r\n';
  const source = { version: 1, treatment: a + b, brief: '' };
  const span = (text, after = 0) => { const start = source.treatment.indexOf(text, after); if (start < 0) throw Error('bad fixture span'); return createFilmSourceSpan(source, 'treatment', start, start + text.length); };
  const first = span('  ‘Wait…’ 🛰️'), second = span('  ‘Wait…’ 🛰️', first.end);
  const notes = createFilmNotes(source, [
    { source: createFilmSourceSpan(source, 'treatment', 0, a.length), heading: span('# Hall'), duration: createFilmDurationDeclaration(source, span(declared), span(`Duration: ${declared} seconds`)),
      dialogue: [{ speaker: span('ZERO:'), spoken: first, characterId: null }, { speaker: span('ZERO:', first.end), spoken: second, characterId: null }] },
    { source: createFilmSourceSpan(source, 'treatment', a.length, source.treatment.length), heading: span('# Hall again'), duration: null,
      dialogue: [{ speaker: span('ANNA:'), spoken: span(' 日本語。'), characterId: null }] },
  ]);
  const pitch = filmPitchFixture('A', notes.scenes[0].id);
  pitch.story = notes.scenes.map((scene) => ({ sceneId: scene.id, intention: 'The exchange continues.', placeIds: ['hall'] }));
  const place = filmPlaceFixture(); place.allowedSceneIds = notes.scenes.map((scene) => scene.id);
  return { notes, castPolicy: { version: 1, policy: "ensemble" }, clock: { version: 1, fps, targetDurationSeconds }, pitch, style: parseFilmStyleProposal(filmStyleFixture(), pitch, ['quick']).value, presence: filmPresenceFixture(), places: [place], props: { props: [] } };
}
export function sceneProposal(m) {
  /* Each scene opens on a whole 6 s shot and its last shot takes the frames left (owner, 2026-12-06: shots play 5 to 19 whole
     seconds on screen, the last of a scene the odd frames): the first scene is declared 12.04 s; the second has room for a copy beside its two shots. */
  const first = Math.round(12.04 * m.clock.fps), second = m.clock.fps * 18 + 3, open = 6 * m.clock.fps;
  return { version: 1, scenes: m.notes.scenes.map((scene, at) => ({ sceneId: scene.id, intention: 'Keep the source scene.',
    timing: at === 0 ? { origin: 'declared' } : { origin: 'proposed', durationFrames: second, reason: 'A proposed pause for artist review; no measured audio fit.' },
    slots: (at === 0 ? [open, first - open] : [open, second - open]).map((durationFrames) => ({ durationFrames, placeId: 'hall', intention: 'Continue the exchange.' })) })) };
}
export const filmVisualFixture = () => ({ placeId: 'hall', facetId: null, presence: { kind: 'cast', characterId: 'person-1', wardrobe: 'upper' },
  frame: { kind: 'size', size: 'medium' }, placement: 'left', head: null, gazeTarget: null, action: 'He waits.', props: [], words: 'A man stands beside the steel door.',
  motion: { subject: 'His coat moves.', envStems: [], move: 'push-in', destination: 'steel door' }, lane: 'i2v' });
export function shotProposal(m, at = 0) {
  const scene = m.notes.scenes[at]; return { version: 1, sceneId: scene.id, shots: [0, 1].map((slot) => ({ slot, title: 'He waits.', visual: filmVisualFixture(),
    dialogueLineIds: scene.dialogue.filter((_, index) => index === slot).map((line) => line.id), coverageLineIds: slot === 1 && scene.dialogue.length === 1 ? [scene.dialogue[0].id] : [] })) };
}

/**
 * A blocking answer for the fixture's one-furniture hall (`film-blocking@1`): the steel door at the back right, the line
 * from the door to the first person, a wide and a closer view on the door, everyone entering at the door and staying.
 */
export function blockingProposal(m, at = 0, cast = ['person-1']) {
  const scene = m.notes.scenes[at];
  return { version: 1, sceneId: scene.id, scenes: [{ zones: [{ furniture: 'steel door', x: 1, depth: 2 }], axis: { a: 'steel door', b: cast[0] }, cameraSide: 'near',
    setups: [{ kind: 'wide', from: null, toward: 'steel door', facetId: null }, { kind: 'closer', from: null, toward: 'steel door', facetId: null }],
    cast: cast.map((characterId) => ({ characterId, entry: 'steel door', path: [], exit: null })) }] };
}
/**
 * THE FIXTURE HALL'S PICTURE, READ (`film-blocking@2`): the steel door boxed right of centre (its box's centre at 0.73 of
 * the width), so the derived zone is the one `blockingProposal` laid by hand (x 1); one mark is one depth band, the middle.
 */
export const HALL_DOOR_BOX = Object.freeze([700, 300, 760, 800]);
export const hallMeasure = (box = HALL_DOOR_BOX) => ({ sha256: 'a'.repeat(64), pictureSha256: 'b'.repeat(64), marks: [{ furniture: 'steel door', box: box ? [...box] : null }] });
/**
 * A version-2 blocking answer (`film-blocking@2`) for the same scene as `blockingProposal`: no zones (code derives them
 * from the reading), the wide and a closer view on the door, one cast entry per person of the film (null for one not in
 * the scene) and one path entry per shot of the scene (null where nobody moves).
 */
export function blockingProposalV2(m, at = 0, cast = [m.presence.people[0].characterId]) {
  const scene = m.notes.scenes[at], people = m.presence.people.map((person) => person.characterId);
  return { version: 2, sceneId: scene.id, scenes: [{ axis: { a: 'steel door', b: cast[0] }, cameraSide: 'near', wide: { toward: 'steel door', facetId: null },
    views: [{ kind: 'closer', from: null, toward: 'steel door', facetId: null }],
    cast: people.map((characterId) => cast.includes(characterId) ? { characterId, entry: 'steel door', path: [null, null], exit: null } : null) }] };
}
/** A version-2 shot answer (`film-shots@5`) for the same slots as `shotProposal`: the wide establishes, the closer view cuts in. */
export function shotProposalV2(m, at = 0, cast = ['person-1']) {
  const scene = m.notes.scenes[at], still = { zone: 'steel door', facing: null, holding: null, eyeline: null };
  return { version: 2, sceneId: scene.id, shots: [0, 1].map((slot) => ({ slot, title: 'He waits.',
    visual: { frame: { kind: 'size', size: slot === 0 ? 'medium' : 'close' }, head: null, gazeTarget: null, action: 'He waits.', props: [], words: 'A man stands beside the steel door.',
      motion: { subject: 'His coat moves.', envStems: [], move: 'push-in' }, lane: 'i2v' },
    continuity: { purpose: slot === 0 ? 'establish' : 'action', cut: slot === 0 ? 'scene-start' : 'cut-in', setupId: slot === 0 ? '1A' : '1B',
      cast: cast.map((characterId) => ({ characterId, inFrame: true, start: still, end: still })) },
    dialogueLineIds: scene.dialogue.filter((_, index) => index === slot).map((line) => line.id), coverageLineIds: slot === 1 && scene.dialogue.length === 1 ? [scene.dialogue[0].id] : [] })) };
}

export function legacyShotControls() {
  return [
    { sectionIndex: 3, slot: 4, beat: ' He waits. ', ...filmVisualFixture() },
    { sectionIndex: 0, slot: 0, beat: ' Empty room. ', ...filmVisualFixture(), presence: { kind: 'none' }, placement: 'unset', action: null,
      frame: { kind: 'open', distance: 'extreme-wide' }, endFraming: { frame: { kind: 'size', size: 'detail' }, words: '  The steel door.  ' },
      landing: { change: 'The door is open.', keeps: ['The lamp stays.'] }, event: { change: 'The door is open.', keeps: ['The lamp stays.'], motion: 'The door opens.', after: null } },
  ];
}
/** The scene proposal as recorded before the 5.6 s floor, for `filmPlanFixture(fps, target, { declared: '5.02' })`; read it with `recompileFilmScenePlan`. */
export function legacySceneProposal(m) {
  const first = m.clock.fps === 25 ? 126 : 151, second = m.clock.fps * 6 + 3;
  return { version: 1, scenes: m.notes.scenes.map((scene, at) => ({ sceneId: scene.id, intention: 'Keep the source scene.',
    timing: at === 0 ? { origin: 'declared' } : { origin: 'proposed', durationFrames: second, reason: 'A proposed pause for artist review; no measured audio fit.' },
    slots: (at === 0 ? [m.clock.fps + 1, first - m.clock.fps - 1] : [m.clock.fps + 3, second - m.clock.fps - 3]).map((durationFrames) => ({ durationFrames, placeId: 'hall', intention: 'Continue the exchange.' })) })) };
}
