import test from 'node:test';
import assert from 'node:assert/strict';
import { compileFilmScenePlan, parseFilmScenePlanV1, validateFilmScenePlanSource, compileFilmShotPlan, readFilmShotPlan, bindFilmDialogueSpeaker, reviseFilmShotSlots, filmShotVisualInput, filmTakeFrameBounds } from '../lib/projects/planning/film-plan.ts';
import { filmClockSourceSha256 } from '../lib/projects/planning/film-sources.ts';
import { parseShotSpecV1, parseShotVisualSpecV1 } from '../lib/projects/planning/director-types.ts';
import { parseFilmLookV1, chosenFilmPitch } from '../lib/projects/planning/film-look-types.ts';
import { filmLookFixture } from './film-design-fixture.mjs';
import { filmPlanFixture, sceneProposal, shotProposal, filmVisualFixture, legacyShotControls } from './film-plan-fixture.mjs';
import { filmScenePlanMessages, filmShotsMessages } from '../lib/projects/planning/prompts/film-plan.ts';
import { planningSha } from '../lib/projects/planning/staleness.ts';
const success = (result) => { assert.equal(result.ok, true, result.error); return result.value; };
const fixture = (fps = 25) => { const m = filmPlanFixture(fps), plan = success(compileFilmScenePlan(sceneProposal(m), m)), shots = success(compileFilmShotPlan(shotProposal(m), plan, m)); return { m, plan, shots }; };

test('two scenes preserve exact integer frame sums at 25 and 30 fps, with no 24fps or quarter-second timing', () => {
  for (const fps of [25, 30]) {
    const { m, plan, shots } = fixture(fps);
    assert.equal(plan.clock.fps, fps); assert.equal(plan.status, 'ready'); assert.equal(plan.scenes[0].timing.origin, 'declared');
    assert.equal(plan.scenes[0].timing.conversion.decimalSeconds, '12.04'); assert.equal(plan.scenes[1].timing.origin, 'proposed');
    assert.equal(plan.scenes[1].startFrame, plan.scenes[0].durationFrames);
    assert.equal(plan.totalFrames, plan.scenes.reduce((sum, scene) => sum + scene.durationFrames, 0));
    for (const scene of plan.scenes) { assert.equal(scene.slots.reduce((sum, slot) => sum + slot.durationFrames, 0), scene.durationFrames); assert.equal(scene.clockSha256, filmClockSourceSha256(m.clock)); }
    assert.equal(shots.shots[0].durationFrames, 6 * fps, 'the first shot plays a whole 6 s'); assert.notEqual(shots.shots[1].durationFrames / fps % 0.25, 0, "the scene's last shot takes its odd frames");
    assert.deepEqual(success(parseFilmScenePlanV1(JSON.parse(JSON.stringify(plan)))), plan);
    assert.deepEqual(success(readFilmShotPlan(JSON.parse(JSON.stringify(shots)), plan, m)), shots);
  }
  assert.deepEqual(filmTakeFrameBounds(25), { minFrames: 25, maxFrames: 500 });
  assert.deepEqual(filmTakeFrameBounds(30), { minFrames: 30, maxFrames: 600 });
});

test('missing duration remains unresolved and project target conflicts never scale scenes or assign fake start frames', () => {
  const m = filmPlanFixture(), p = sceneProposal(m); p.scenes[1].timing = { origin: 'unresolved', reason: 'The source provides no duration.' }; p.scenes[1].slots = [];
  const unresolved = success(compileFilmScenePlan(p, m)); assert.equal(unresolved.status, 'unresolved'); assert.equal(unresolved.totalFrames, null); assert.equal(unresolved.scenes[1].durationFrames, null);
  assert.equal(compileFilmShotPlan(shotProposal(m), unresolved, m).ok, false);
  const conflictMaterial = { ...m, clock: { ...m.clock, targetDurationSeconds: 30 } };
  const conflict = success(compileFilmScenePlan(sceneProposal(m), conflictMaterial)); assert.equal(conflict.status, 'conflict'); assert.equal(conflict.totalFrames, 754); assert.equal(conflict.target.durationFrames, 750);
  assert.equal(compileFilmShotPlan(shotProposal(m), conflict, conflictMaterial).ok, false);
});

test('declared duration, exact slot partition, scene identity and stored arithmetic cannot be repaired silently', () => {
  const { m, plan } = fixture();
  for (const mutate of [p => { p.scenes[0].timing = { origin: 'proposed', durationFrames: 200, reason: 'override' }; }, p => p.scenes.reverse(), p => p.scenes[0].slots[0].durationFrames++, p => { delete p.scenes[0].slots[0]; }, p => p.scenes.pop()]) {
    const p = sceneProposal(m); mutate(p); assert.equal(compileFilmScenePlan(p, m).ok, false);
  }
  for (const mutate of [p => p.scenes[1].startFrame++, p => p.scenes[0].slots[0].durationFrames++, p => { p.scenes[0].sourceSha256 = 'a'.repeat(64); }, p => { p.totalFrames++; }, p => { p.scenes[0].timing.conversion.roundingDeltaFrames.numerator = '1'; }]) {
    const p = structuredClone(plan); mutate(p); assert.equal(parseFilmScenePlanV1(p).ok, false);
  }
  assert.equal(validateFilmScenePlanSource(plan, { ...m, clock: { ...m.clock, fps: 30 } }).ok, false);
  assert.equal(validateFilmScenePlanSource(plan, { ...m, clock: { ...m.clock, targetDurationSeconds: 12.125 } }).ok, false);
});

test('every duplicate spoken line keeps its exact source bytes, cue, identity and single owning assignment', () => {
  const { m, plan, shots } = fixture(); const lines = shots.shots.flatMap((shot) => shot.dialogue);
  assert.equal(lines.length, 2); assert.equal(lines[0].line.text, '  ‘Wait…’ 🛰️'); assert.equal(lines[0].line.speakerText, 'ZERO:');
  assert.notEqual(lines[0].line.id, lines[1].line.id); assert.equal(lines[0].line.text, lines[1].line.text);
  for (const line of lines) { assert.equal(line.status, 'unvoiced'); assert.deepEqual(line.speakerBinding, { origin: 'unresolved', characterId: null }); assert.equal(line.line.characterId, null); }
  for (const mutate of [p => { p.shots[0].dialogueLineIds = []; }, p => { p.shots[1].dialogueLineIds = p.shots[0].dialogueLineIds; }, p => { p.shots.reverse(); }, p => { p.shots[0].dialogueLineIds = [m.notes.scenes[1].dialogue[0].id]; }, p => { p.shots[0].dialogue = [{ text: 'rewritten' }]; }]) {
    const p = shotProposal(m); mutate(p); assert.equal(compileFilmShotPlan(p, plan, m).ok, false);
  }
  const second = success(compileFilmShotPlan(shotProposal(m, 1), plan, m)); assert.equal(second.shots.flatMap((shot) => shot.dialogue).length, 1); assert.equal(second.shots[1].coverageLineIds.length, 1);
  assert.equal(Object.hasOwn(filmShotVisualInput(shots.shots[0]), 'dialogue'), false);
  for (const mutate of [p => { p.shots[0].dialogue[0].line.text += ' '; }, p => { p.shots[0].dialogue[0].line.speakerText = 'Someone'; }, p => { p.fps = 24; }, p => { p.shots[0].durationFrames++; }, p => { p.shots[0].dialogue[0].status = 'voiced'; }]) {
    const p = structuredClone(shots); mutate(p); assert.equal(readFilmShotPlan(p, plan, m).ok, false);
  }
});

test('explicit speaker binding is separate from the source cue and creates no voice or audio authority', () => {
  const { m, plan, shots } = fixture(), lineId = shots.shots[0].dialogue[0].line.id;
  const bound = success(bindFilmDialogueSpeaker(shots, lineId, 'person-1', plan, m));
  assert.deepEqual(bound.shots[0].dialogue[0].line, shots.shots[0].dialogue[0].line);
  assert.deepEqual(bound.shots[0].dialogue[0].speakerBinding, { origin: 'artist', characterId: 'person-1' }); assert.equal(bound.shots[0].dialogue[0].status, 'unvoiced');
  assert.equal(bindFilmDialogueSpeaker(shots, lineId, 'unknown', plan, m).ok, false);
  assert.equal(bindFilmDialogueSpeaker(shots, 'unknown', 'person-1', plan, m).ok, false);
  assert.deepEqual(shots.shots[0].dialogue[0].speakerBinding, { origin: 'unresolved', characterId: null });
});

test('partial visual retakes preserve good slots, exact timing, all dialogue and explicit speaker decisions', () => {
  const { m, plan, shots } = fixture(); const bound = success(bindFilmDialogueSpeaker(shots, shots.shots[0].dialogue[0].line.id, 'person-1', plan, m));
  const visual = { ...filmVisualFixture(), words: 'A man waits beside the open steel door.' };
  const changed = success(reviseFilmShotSlots(bound, [{ slot: 0, visual }], plan, m));
  assert.deepEqual(changed.shots[1], bound.shots[1]); assert.deepEqual(changed.shots[0].dialogue, bound.shots[0].dialogue);
  assert.equal(changed.shots[0].durationFrames, bound.shots[0].durationFrames); assert.equal(changed.shots[0].id, bound.shots[0].id);
  for (const edits of [[{ slot: 0, visual, durationFrames: 99 }], [{ slot: 0, visual, dialogueLineIds: [] }], [{ slot: 0, visual }, { slot: 0, visual }], [{ slot: 50, visual }], [,]]) assert.equal(reviseFilmShotSlots(bound, edits, plan, m).ok, false);
});

test('visual schema is shared without song placeholders and unsupported place/cast/motion inputs refuse', () => {
  const { m, plan } = fixture(); const visual = filmVisualFixture();
  const parsed = success(parseShotVisualSpecV1(visual)); assert.equal(Object.hasOwn(parsed, 'sectionIndex'), false); assert.equal(Object.hasOwn(parsed, 'slot'), false);
  assert.deepEqual(success(parseShotSpecV1({ sectionIndex: 3, slot: 4, beat: 'He waits.', ...visual })), { sectionIndex: 3, slot: 4, beat: 'He waits.', ...parsed });
  for (const mutate of [v => { v.sectionIndex = 0; }, v => { v.bars = 1; }, v => { v.presence.characterId = 'foreign'; }, v => { v.placeId = 'foreign'; }, v => { v.motion.destination = 'what stands above'; }, v => { v.props = ['foreign']; }, v => { v.lane = 'bridge'; }]) {
    const p = shotProposal(m); mutate(p.shots[0].visual); assert.equal(compileFilmShotPlan(p, plan, m).ok, false);
  }
});

test('Film shot validation identifies the exact malformed prop row without changing its payload or accepting foreign IDs', () => {
  const { m, plan } = fixture(), proposal = shotProposal(m);
  m.props.props.push({ id: 'robotic-arm', phrase: 'Articulated industrial robotic arms', sizeAnchor: 'floor-standing',
    allowedPlaceIds: ['hall'], maxShare: 0.5, kind: 'object', nearHead: 'never' });
  proposal.shots[1].visual.props = ['robotic-arm'];
  assert.deepEqual(success(compileFilmShotPlan(proposal, plan, m)).shots[1].visual.props, ['robotic-arm']);

  proposal.shots[1].visual.props = ['articulated industrial robotic arms'];
  const before = structuredClone(proposal), malformed = compileFilmShotPlan(proposal, plan, m);
  assert.equal(malformed.ok, false);
  assert.match(malformed.error, /shots\[1\]/, 'the repair must identify the second shot, not leave the planner guessing');
  assert.match(malformed.error, /props\[0\]/);
  assert.deepEqual(proposal, before, 'a diagnostic cannot replace the phrase with an ID');

  proposal.shots[1].visual.props = ['foreign'];
  const foreign = compileFilmShotPlan(proposal, plan, m);
  assert.equal(foreign.ok, false);
  assert.match(foreign.error, /shots\[1\]/);
  assert.match(foreign.error, /unavailable/);
  assert.deepEqual(proposal.shots[1].visual.props, ['foreign']);
});

test('Film shot structure reports the actual missing and unsupported keys without repairing them', () => {
  const { m, plan } = fixture(), proposal = shotProposal(m);
  delete proposal.shots[1].coverageLineIds;
  proposal.shots[1].camera = 'push-in';
  const before = structuredClone(proposal), malformed = compileFilmShotPlan(proposal, plan, m);
  assert.equal(malformed.ok, false);
  assert.match(malformed.error, /coverageLineIds/, 'the missing required key must be named');
  assert.match(malformed.error, /camera/, 'the extra key must be named');
  assert.match(malformed.error, /shots\[1\]/);
  assert.deepEqual(proposal, before, 'diagnostics cannot add missing keys or discard extra keys');
});

test('a figureless Film insert reports its actual invalid placement and the required unused staging fields', () => {
  const { m, plan } = fixture(), proposal = shotProposal(m);
  proposal.shots[1].visual = { ...filmVisualFixture(), presence: { kind: 'none' }, frame: { kind: 'size', size: 'detail' },
    placement: 'unset', head: null, gazeTarget: null, action: null, words: 'A steel locking bolt rests inside its housing.',
    motion: { subject: null, envStems: ['The steel bolt withdraws into its housing.'], move: 'push-in', destination: 'steel door' } };
  const validBefore = structuredClone(proposal);
  assert.deepEqual(success(compileFilmShotPlan(proposal, plan, m)).shots[1].visual, proposal.shots[1].visual);
  assert.deepEqual(proposal, validBefore, 'valid figureless staging must remain unchanged');

  proposal.shots[1].visual.placement = 'centre';
  const invalidBefore = structuredClone(proposal), invalid = compileFilmShotPlan(proposal, plan, m);
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /shots\[1\]/);
  assert.match(invalid.error, /presence\.kind\s+"none"/);
  assert.match(invalid.error, /placement\s*:\s*"centre"/, 'the actual rejected value must be visible');
  assert.match(invalid.error, /placement\s*:\s*"unset"/, 'the unused placement value must be explicit');
  assert.match(invalid.error, /head\s*:\s*null/);
  assert.match(invalid.error, /gazeTarget\s*:\s*null/);
  assert.deepEqual(proposal, invalidBefore, 'the validator must refuse rather than normalize the insert');
});

test('Film ensembles retain valid unused staging and refuse each misplaced single-person field with its actual value', () => {
  const { m, plan } = fixture(), proposal = shotProposal(m);
  m.presence.people.push({ characterId: 'person-2', pronoun: 'she', form: 'a woman', wardrobe: null, relativeScale: '1.0' });
  proposal.shots[1].visual = { ...filmVisualFixture(), presence: { kind: 'ensemble', members: [
    { characterId: 'person-1', wardrobe: 'upper' }, { characterId: 'person-2', wardrobe: 'upper' },
  ] }, placement: 'unset', head: null, gazeTarget: null, action: null,
  words: 'A man and a woman stand beside the steel door.',
  motion: { subject: 'They step toward the steel door.', envStems: [], move: 'push-in', destination: 'steel door' } };
  const validBefore = structuredClone(proposal);
  assert.deepEqual(success(compileFilmShotPlan(proposal, plan, m)).shots[1].visual, proposal.shots[1].visual);
  assert.deepEqual(proposal, validBefore, 'valid ensemble staging must remain unchanged');
  for (const [field, value] of [['placement', 'centre'], ['head', 'profile-left'], ['gazeTarget', 'steel door']]) {
    const invalidProposal = structuredClone(proposal);
    invalidProposal.shots[1].visual[field] = value;
    const before = structuredClone(invalidProposal), invalid = compileFilmShotPlan(invalidProposal, plan, m);
    assert.equal(invalid.ok, false);
    assert.match(invalid.error, /shots\[1\]/);
    assert.match(invalid.error, /presence\.kind\s+"ensemble"/);
    assert.ok(invalid.error.includes(`${field}:"${value}"`), 'the actual misplaced value must be visible');
    assert.match(invalid.error, /placement\s*:\s*"unset"/);
    assert.match(invalid.error, /head\s*:\s*null/);
    assert.match(invalid.error, /gazeTarget\s*:\s*null/);
    assert.deepEqual(invalidProposal, before, 'a refusal cannot drop a member or change staging');
  }
});

test('Film shot prompts expose exact accepted prop IDs and place targets without changing the material', () => {
  const { m, plan } = fixture();
  m.props.props.push({ id: 'panel-switch', phrase: 'Recessed panel with a brass switch', sizeAnchor: 'wall-mounted',
    allowedPlaceIds: ['hall'], maxShare: 0.4, kind: 'object', nearHead: 'never' },
  { id: 'small-lamp', phrase: 'A small steel lamp', sizeAnchor: 'tabletop',
    allowedPlaceIds: ['hall'], maxShare: 0.2, kind: 'light', nearHead: 'never' });
  const before = structuredClone(m), messages = filmShotsMessages(m, plan, plan.scenes[0].sceneId, null);
  const userText = messages.filter(message => message.role === 'user').map(message => message.content).join('\n');
  const table = prefix => {
    const line = userText.split('\n').find(line => line.startsWith(prefix));
    assert.ok(line, `the actual model message must carry ${prefix}`);
    return JSON.parse(line.slice(prefix.length));
  };
  assert.deepEqual(table('FILM_PROP_BINDINGS_JSON: '), [
    { id: 'panel-switch', phrase: 'Recessed panel with a brass switch', allowedPlaceIds: ['hall'] },
    { id: 'small-lamp', phrase: 'A small steel lamp', allowedPlaceIds: ['hall'] },
  ], 'only the exact accepted prop bindings belong in the lookup');
  assert.deepEqual(table('FILM_PLACE_TARGETS_JSON: '), [{ placeId: 'hall', furniture: ['steel door'] }]);
  assert.deepEqual(m, before, 'delivering a contract cannot change accepted material');
  const proposal = shotProposal(m);
  proposal.shots[1].visual.props = ['foreign'];
  assert.equal(compileFilmShotPlan(proposal, plan, m).ok, false, 'a lookup does not authorize an unaccepted prop ID');
});

test('accepted Film look readers preserve artist instruction bytes downstream, not only at choice storage', () => {
  const look = filmLookFixture(); look.chosen = 'A'; look.pitches[0].title = '  Exact title\r\n'; look.pitches[0].keyFrames[0].words = '  Exact picture words. \r\n';
  const parsed = success(parseFilmLookV1(look)); const chosen = chosenFilmPitch(parsed);
  assert.equal(chosen.title, look.pitches[0].title); assert.equal(chosen.keyFrames[0].words, look.pitches[0].keyFrames[0].words);
});

test('scene and shot prompts carry complete raw notes and the recorded clock without embedding script in visual inputs', () => {
  const { m, plan, shots } = fixture();
  for (const messages of [filmScenePlanMessages(m, null), filmShotsMessages(m, plan, plan.scenes[0].sceneId, null)]) {
    const text = messages[1].content;
    const line = text.split('\n').find((line) => line.startsWith('RECORDED_FILM_MATERIAL_JSON: '));
    const recorded = JSON.parse(line.slice('RECORDED_FILM_MATERIAL_JSON: '.length));
    assert.deepEqual(recorded.notes, m.notes); assert.deepEqual(recorded.clock, m.clock);
  }
  assert.equal(JSON.stringify(filmShotVisualInput(shots.shots[0])).includes('‘Wait…’'), false);
});

test('shared visual-reader extraction retains the exact historical music ShotSpec content hashes', () => {
  const expected = ['98a04f95ded9a93171860c79f2dcfbd2fa6c33fa9d1377b06dac7e1a8be40f49', 'c038b711147ed7b6cfc9e878ecd004fde4b09c4f1238f09a7da24ec87b74181a'];
  assert.deepEqual(legacyShotControls().map((value) => planningSha(success(parseShotSpecV1(value)))), expected);
});
