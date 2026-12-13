/**
 * A FILM STILL'S PEOPLE, COUNTED AFTER IT IS DRAWN (owner, 2026-12-07: Shot 2 carried a second, see-through woman holding
 * the satchel and nothing said so before its clip was offered).
 *
 *   1. The reader's answer is read strictly: the number first (a digit or a word), then where; anything else is no count.
 *   2. How many people a shot plans comes from its board panel's presence, else its cast; an unnamed someone is no number.
 *   3. The reader counts only inside the shared reservation, after its health and its model are checked, once per still,
 *      and records what it read; a reader that is down records nothing and is paused; a new still is counted again.
 *   4. A different count is said in words and marked on the frame; a matching one is not.
 */
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
const people = await import('@/lib/projects/film-still-people');
const server = await import('@/lib/projects/film-still-people-server');

const MODEL = '/home/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf';
const FILM = { version: 1, timing: 'frames' };
const ref = (name) => ({ filename: `${name}_00001_.png`, subfolder: 'keyframe/projects/p/shots/s/runs', type: 'output' });
const shot = (index, extra = {}) => ({ id: `s${index}`, index, label: `Shot ${index}`, film: FILM, castMemberIds: ['her'], keyframe: ref(`run-${index}`), keyframeRunId: `run-${index}`, ...extra });
let projectSeq = 0;
const project = (shots, extra = {}) => ({ id: `still-people-${++projectSeq}`, shots, storyboardBoard: null, ...extra });

test('the answer is read strictly: the number first, then where; no number is no count', () => {
  assert.deepEqual(people.parseFilmStillPeopleAnswer('2\nA woman standing at the right\nA see-through figure at the left holding a bag'),
    { ok: true, value: { people: 2, where: ['A woman standing at the right', 'A see-through figure at the left holding a bag'] } });
  assert.deepEqual(people.parseFilmStillPeopleAnswer('**One**\n- a woman seen from behind'), { ok: true, value: { people: 1, where: ['a woman seen from behind'] } });
  assert.deepEqual(people.parseFilmStillPeopleAnswer('0'), { ok: true, value: { people: 0, where: [] } });
  assert.equal(people.parseFilmStillPeopleAnswer('There is a woman by the lake.').ok, false, 'a sentence first is not a count');
  assert.equal(people.parseFilmStillPeopleAnswer('').ok, false);
});

test('how many people a shot plans: its panel presence, else its cast; an unnamed someone or a shot outside a Film is no number', () => {
  const panel = (presence) => ({ storyboardBoard: { panels: [{ id: 'panel', plan: { presence } }] } });
  const onPanel = shot(1, { storyboardPanelId: 'panel' });
  assert.equal(people.filmStillExpectedPeople(panel({ kind: 'none' }), onPanel), 0);
  assert.equal(people.filmStillExpectedPeople(panel({ kind: 'cast', characterId: 'her', wardrobe: 'upper' }), onPanel), 1);
  assert.equal(people.filmStillExpectedPeople(panel({ kind: 'cast-distant', characterId: 'her' }), onPanel), 1);
  assert.equal(people.filmStillExpectedPeople(panel({ kind: 'ensemble', members: [{ characterId: 'a', wardrobe: 'upper' }, { characterId: 'b', wardrobe: 'upper' }] }), onPanel), 2);
  assert.equal(people.filmStillExpectedPeople(panel({ kind: 'anonymous', what: 'a fisherman' }), onPanel), null);
  assert.equal(people.filmStillExpectedPeople({ storyboardBoard: null }, shot(1, { castMemberIds: [] })), 0, 'no panel: the cast');
  assert.equal(people.filmStillExpectedPeople({ storyboardBoard: null }, shot(1, { film: undefined })), null, 'not a Film shot');
});

test('a different count is said and marked; a matching one, or one about an older still, is not', () => {
  const read = (count, expected = 1) => ({ shotId: 's2', keyframeRunId: 'run-2', expected, state: 'read', people: count, where: [], error: null, readAt: 'now' });
  const two = read(2);
  assert.equal(people.filmStillPeopleMismatch(two), true);
  assert.equal(people.filmStillPeopleWords(two, 2), "The picture reader counted 2 people in Shot 2's still; the shot plans 1 person.");
  assert.equal(people.filmStillPeopleFrameMark({ s2: two }, shot(2)), '2 people?');
  assert.equal(people.filmStillPeopleFrameMark({ s2: read(0) }, shot(2)), 'Nobody?');
  assert.equal(people.filmStillPeopleFrameMark({ s2: read(1) }, shot(2)), null, 'as planned: no mark');
  assert.equal(people.filmStillPeopleFrameMark({ s2: two }, shot(2, { keyframeRunId: 'run-9' })), null, 'a count of an older still says nothing about this one');
  assert.equal(people.filmStillPeopleMismatch({ ...two, state: 'waiting', people: null }), false);
});

/** A reader that answers, inside a reservation that admits; every call is noted, and `inside` says whether the reservation is held. */
function reader(list, overrides = {}) {
  const calls = [], recorded = [], logs = [], state = { inside: false };
  const deps = {
    now: () => new Date('2026-12-07T10:00:00.000Z'),
    list: async () => list(),
    reserve: async (ownerId, action) => { calls.push('reserve'); state.inside = true; try { return { admitted: true, value: await action() }; } finally { state.inside = false; } },
    health: async () => { calls.push('health'); return null; },
    listedModel: async () => { calls.push('model'); return MODEL; },
    picture: async (pictureRef) => { calls.push(`picture ${pictureRef.filename}`); assert.ok(state.inside, 'the still is read inside the reservation'); return { bytes: new Uint8Array(8), sha256: 'a'.repeat(64), byteLength: 8 }; },
    encode: async () => ({ bytes: Buffer.from('jpeg'), width: 1344, height: 768 }),
    ask: async ({ prompt }) => { calls.push('ask'); assert.ok(state.inside, 'the reader is asked only inside the shared reservation'); assert.equal(prompt, people.FILM_STILL_PEOPLE_PROMPT); return { text: '2\nA woman at the right\nA see-through figure at the left holding a bag', model: 'qwen' }; },
    log: (projectId, message) => logs.push(message),
    ...overrides,
  };
  return { deps, calls, recorded, logs, state };
}
beforeEach(() => { delete globalThis.__zerobandwidthFilmStillPeopleV1; });

test('the reader counts a still once, inside the shared reservation, records it, and the step reads the count beside the plan', async () => {
  const p = project([shot(1), shot(2), shot(3, { keyframe: undefined, keyframeRunId: undefined })]);
  const r = reader(() => [p]);
  assert.deepEqual(Object.values(server.filmStillPeopleChecks(p)).map((check) => [check.shotId, check.state]), [['s1', 'waiting'], ['s2', 'waiting']], 'a shot with no still has no check');
  const first = await server.runNextFilmStillPeopleCheck(r.deps);
  assert.deepEqual(first, { worked: true, deferred: false, nextDueMs: 0 });
  assert.deepEqual(r.calls, ['health', 'reserve', 'model', `picture ${ref('run-1').filename}`, 'ask'], 'health first, then the reservation, then the model, the still and the question');
  const checks = server.filmStillPeopleChecks(p);
  assert.deepEqual({ ...checks.s1, readAt: null }, { shotId: 's1', keyframeRunId: 'run-1', expected: 1, state: 'read', people: 2, where: ['A woman at the right', 'A see-through figure at the left holding a bag'], error: null, readAt: null });
  assert.equal(checks.s2.state, 'waiting');
  assert.match(r.logs[0], /counted 2 people in Shot 1's still; the shot plans 1 person\. Open it before animating/);
  await server.runNextFilmStillPeopleCheck(r.deps);
  const none = await server.runNextFilmStillPeopleCheck(r.deps);
  assert.deepEqual(none, { worked: false, deferred: false, nextDueMs: null }, 'each still is counted once');
  assert.equal(r.calls.filter((call) => call === 'ask').length, 2);

  /* A new still is a new Run and a new count; the old count stays recorded and says nothing about it. */
  p.shots[0] = shot(1, { keyframe: ref('run-1b'), keyframeRunId: 'run-1b' });
  assert.equal(server.filmStillPeopleChecks(p).s1.state, 'waiting');
  delete globalThis.__zerobandwidthFilmStillPeopleV1;
  assert.equal((await server.runNextFilmStillPeopleCheck(r.deps)).worked, true);
  assert.equal(server.filmStillPeopleChecks(p).s1.keyframeRunId, 'run-1b');
});

test('a reader that is down holds nothing, records nothing and is paused; a held reservation records nothing', async () => {
  const p = project([shot(1)]);
  const down = reader(() => [p], { health: async () => 'the picture reader is not running' });
  const pass = await server.runNextFilmStillPeopleCheck(down.deps);
  assert.deepEqual(pass, { worked: false, deferred: true, nextDueMs: 60_000 });
  assert.deepEqual(down.calls, [], 'the reservation is never taken for a reader that is down');
  assert.equal(server.filmStillPeopleChecks(p).s1.state, 'waiting');
  assert.equal(server.hasDueFilmStillPeopleCheck(Date.parse('2026-12-07T10:00:30.000Z')), false, 'paused');
  assert.equal(server.hasDueFilmStillPeopleCheck(Date.parse('2026-12-07T10:01:01.000Z')), true, 'and due again after the pause');

  delete globalThis.__zerobandwidthFilmStillPeopleV1;
  const held = reader(() => [p], { reserve: async () => ({ admitted: false, reason: 'a render holds the workstation' }) });
  assert.deepEqual(await server.runNextFilmStillPeopleCheck(held.deps), { worked: false, deferred: true, nextDueMs: 5_000 });
  assert.equal(server.filmStillPeopleChecks(p).s1.state, 'waiting');

  delete globalThis.__zerobandwidthFilmStillPeopleV1;
  const other = reader(() => [p], { listedModel: async () => '/m/another-model.gguf' });
  assert.equal((await server.runNextFilmStillPeopleCheck(other.deps)).deferred, true, 'a reader serving another model is unavailable, not asked');
  assert.equal(other.calls.includes('ask'), false);
});

test('an answer with no number is recorded as not counted, with why, and is not asked again', async () => {
  const p = project([shot(1)]);
  const r = reader(() => [p], { ask: async () => ({ text: 'A woman stands by a lake.', model: 'qwen' }) });
  assert.equal((await server.runNextFilmStillPeopleCheck(r.deps)).worked, true);
  const check = server.filmStillPeopleChecks(p).s1;
  assert.equal(check.state, 'failed');
  assert.match(check.error, /did not start with a number/);
  assert.deepEqual(await server.runNextFilmStillPeopleCheck(r.deps), { worked: false, deferred: false, nextDueMs: null });
});
