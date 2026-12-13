/**
 * A FILM PLACE'S PICTURE, READ, RECORDED AND WAITED FOR (`film-blocking@2`, 2026-11-19, MEASURED_REFERENCE §8cu).
 *
 *   1. With no reading the blocking waits: its reading input is missing, the Director's card says so in plain words,
 *      and reading the card asks for nothing (no GET starts a writer). Asking for the blocking asks for the reading.
 *   2. The reader reads only inside the shared reservation, finds a reader that is down before taking it, never
 *      reads while the reservation is held elsewhere, and records nothing then.
 *   3. A reading is recorded once under its key and reused by any Film with the same picture and furniture; the
 *      blocking's input is then the reading's sha and the blocking can run.
 *   4. A reading that fails says why, and asking for the blocking again asks for it again.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
process.env.BRAIN_PLANNER_URL = 'http://film-place-reading.test';
const { fixture, store } = await import('./film-projection-writer-fixture.mjs');
const reading = await import('@/lib/projects/planning/film-place-reading-server');
const worker = await import('@/lib/projects/planning/film-place-reading-worker-server');
const stages = await import('@/lib/projects/planning/stages/film-plan');
const routes = await import('@/lib/projects/planning/planning-route-server');
const { filmPlaceReadingRef } = await import('@/lib/projects/planning/film-place-reading');
const off = stages.registerFilmPlanStages(); after(off);

const MODEL = '/home/models/Qwen3-VL-8B-Instruct-Q4_K_M.gguf';
const ANSWER = '```json\n[\n\t{"label": "steel door", "bbox_2d": [700, 300, 760, 800]}\n]\n```';
/** A reader that answers, inside a reservation that admits; every call is noted, and `inside` says whether the reservation is held. */
function reader(overrides = {}) {
  const calls = [], state = { inside: false };
  const deps = {
    now: () => new Date('2026-11-19T20:00:00.000Z'),
    reserve: async (ownerId, action) => { calls.push(`reserve ${ownerId.split(':')[0]}`); state.inside = true; try { return { admitted: true, value: await action() }; } finally { state.inside = false; } },
    health: async () => { calls.push('health'); return null; },
    listedModel: async () => { calls.push('model'); return MODEL; },
    picture: async (request) => { calls.push('picture'); assert.ok(state.inside, 'the picture is read inside the reservation'); return new Uint8Array(request.picture.byteLength); },
    encode: async () => ({ bytes: Buffer.from('jpeg'), width: 1344, height: 768, sourceWidth: 1344, sourceHeight: 768 }),
    ask: async ({ prompt }) => { calls.push('ask'); assert.ok(state.inside, 'the vision model is asked only inside the shared reservation'); assert.match(prompt, /Things: \["steel door"\] If one of these things is not in the image, leave it out of the list\.$/); return { text: ANSWER, model: MODEL }; },
    log: () => {},
    ...overrides,
  };
  return { deps, calls, state };
}
/* The tests in this file share one database: an earlier test's queued request is settled so the reader works only this test's. */
function settleOthers() {
  for (const request of reading.queuedFilmPlaceReadingRequests()) reading.updateFilmPlaceReadingRequest({ ...request, status: 'failed', failure: 'failed', error: 'settled by the test' });
}
async function stageRow(projectId, key) {
  const table = (await routes.readPlanningStageTable(projectId)).body.stages.find((row) => row.stage === 'film-blocking');
  return table.keys.find((row) => row.key === key);
}

test('with no reading the blocking waits in plain words, a GET asks for nothing, and asking for the blocking asks for the reading', async () => {
  const f = await fixture({ source: true, pictured: 'unread' }), unit = f.material.notes.scenes[0].id;
  const project = await store.getProject(f.project.id), ref = filmPlaceReadingRef('hall');
  const inputs = await stages.filmBlockingStage.inputs(project, unit);
  assert.equal(inputs[ref], null, 'no reading: the blocking\'s reading input is missing');
  assert.equal(stages.filmBlockingStage.passVersion, 'film-blocking@3');
  const row = await stageRow(f.project.id, unit);
  assert.equal(row.status, 'waiting-upstream');
  assert.deepEqual(row.missingInputs, [ref]);
  assert.equal(row.missingSummary, 'Reading where things stand in Hall…');
  assert.equal(reading.filmPlaceReadingRequest(f.picture.keySha), null, 'reading the card wrote no request');
  /* The press is kept until the reading lands (wave 2 corr-9, the critic's readings gap), not refused. */
  const kept = await routes.queuePlanningRun(f.project.id, 'film-blocking', { key: unit, note: 'Give her an exit.' });
  assert.deepEqual([kept.status, kept.body.planningJobId, kept.body.waiting?.for, kept.body.waiting?.placeNames, kept.body.waiting?.words], [202, null, 'readings', ['Hall'], 'Reading where things stand in Hall…']);
  assert.deepEqual((await stageRow(f.project.id, unit)).waitingRun?.for, 'readings', 'the card reads it');
  const request = reading.filmPlaceReadingRequest(f.picture.keySha);
  assert.deepEqual([request.status, request.placeId, request.marks, request.picture.sha256], ['queued', 'hall', ['steel door'], f.picture.sha256]);
  assert.ok(worker.hasDueFilmPlaceReading());
});

test('a blocking kept for its reading starts by itself, exactly once, when the reading lands; a failed reading drops it (wave 2 corr-9)', async () => {
  settleOthers();
  const deferred = await import('@/lib/projects/planning/planning-deferred-run-server');
  const f = await fixture({ source: true, pictured: 'unread' }), unit = f.material.notes.scenes[0].id;
  await routes.queuePlanningRun(f.project.id, 'film-blocking', { key: unit, note: 'Give her an exit.' });
  const pressed = deferred.waitingPlanningRun(f.project.id, 'film-blocking', unit);
  const seen = [], queue = async (...args) => { seen.push(args); return { status: 202, body: { planningJobId: 'blocking-job' } }; };
  const ok = reader({ resume: (sha, settled) => deferred.resumeDeferredPlanningRuns(sha, settled, { queue, log: () => {} }) });
  assert.equal((await worker.runNextFilmPlaceReading(ok.deps)).worked, true);
  assert.deepEqual(seen, [[f.project.id, 'film-blocking', { key: unit, note: 'Give her an exit.', fresh: false }, { requestedAt: pressed.requestedAt }]], 'the kept press, through the planning owner');
  assert.equal(deferred.waitingPlanningRun(f.project.id, 'film-blocking', unit), null);
  assert.deepEqual(await deferred.resumeDeferredPlanningRuns(f.picture.keySha, { kind: 'done' }, { queue, log: () => {} }), [], 'one press, one pass');
});

test('the reader reads only inside the shared reservation; a reader that is down or a reservation held elsewhere records nothing', async () => {
  settleOthers();
  const f = await fixture({ source: true, pictured: 'unread' }), unit = f.material.notes.scenes[0].id;
  const project = await store.getProject(f.project.id);
  assert.equal(await reading.requestFilmPlaceReadings(project, ['hall']), 1);
  assert.equal(await reading.requestFilmPlaceReadings(project, ['hall']), 0, 'one request per picture and furniture');

  /* Down: found before anything is reserved, said in plain words, tried again after a pause. */
  const down = reader({ health: async () => 'the picture reader (the vision model on 127.0.0.1:8091) is not running; start it from the System page' });
  const pass = await worker.runNextFilmPlaceReading(down.deps);
  assert.deepEqual([pass.worked, pass.deferred, pass.nextDueMs], [false, true, 60_000]);
  assert.deepEqual(down.calls, [], 'nothing reserved, nothing asked');
  const queued = reading.filmPlaceReadingRequest(f.picture.keySha);
  assert.deepEqual([queued.status, queued.failure, queued.attempts, queued.retryAfter], ['queued', 'unavailable', 1, '2026-11-19T20:01:00.000Z']);
  assert.match((await stageRow(f.project.id, unit)).missingSummary, /^Reading where things stand in Hall… \(waiting: the picture reader .* is not running; start it from the System page; it is tried again in a few minutes\)$/);
  assert.equal((await worker.runNextFilmPlaceReading(reader().deps)).worked, false, 'not due again before its pause');

  /* Held elsewhere (a render, a quality review): nothing is read or recorded, and no attempt is counted. */
  const later = () => new Date('2026-11-19T20:05:00.000Z');
  const busy = reader({ now: later, reserve: async () => ({ admitted: false, reason: 'A shot render is queued or in progress; one GPU render at a time.' }) });
  assert.deepEqual(await worker.runNextFilmPlaceReading(busy.deps), { worked: false, deferred: true, nextDueMs: 5_000 });
  assert.deepEqual(busy.calls, ['health']);
  assert.equal(reading.filmPlaceReadingRequest(f.picture.keySha).attempts, 1);

  /* Serving another model: not this reading's instrument, so it waits for the right one. */
  const other = reader({ now: later, listedModel: async () => '/models/Qwen2.5-VL-7B.gguf' });
  await worker.runNextFilmPlaceReading(other.deps);
  assert.match(reading.filmPlaceReadingRequest(f.picture.keySha).error, /is serving Qwen2\.5-VL-7B\.gguf, not Qwen3-VL-8B-Instruct-Q4_K_M\.gguf/);
  assert.equal(other.calls.includes('ask'), false);
  assert.equal(reading.filmPlaceReadingForKey(f.picture.keySha), null);
});

test('a reading is recorded once under its key, reused by any Film with the same picture and furniture, and lets the blocking run', async () => {
  settleOthers();
  const f = await fixture({ source: true, pictured: 'unread' }), unit = f.material.notes.scenes[0].id;
  let project = await store.getProject(f.project.id);
  await reading.requestFilmPlaceReadings(project, ['hall']);
  const ok = reader();
  assert.deepEqual(await worker.runNextFilmPlaceReading(ok.deps), { worked: true, deferred: false, nextDueMs: 0 });
  assert.deepEqual(ok.calls, ['health', 'reserve film-place-reading', 'picture', 'model', 'ask']);
  const saved = reading.filmPlaceReadingForKey(f.picture.keySha);
  assert.deepEqual(saved.record.read.marks, [{ furniture: 'steel door', box: [700, 300, 760, 800], alsoBoxed: [] }]);
  assert.deepEqual([saved.record.model.listed, saved.record.answer, saved.record.picture.sha256], ['Qwen3-VL-8B-Instruct-Q4_K_M.gguf', ANSWER, f.picture.sha256]);
  assert.equal(reading.filmPlaceReadingRequest(f.picture.keySha).status, 'done');
  project = await store.getProject(f.project.id);
  assert.equal((await stages.filmBlockingStage.inputs(project, unit))[filmPlaceReadingRef('hall')], saved.sha256);
  assert.equal((await stageRow(f.project.id, unit)).status, 'ready');
  /* Recorded once: a second recording under the key keeps the first. */
  const again = reading.recordFilmPlaceReading(reading.filmPlaceReadingRequest(f.picture.keySha), { ...saved.record, answer: 'other' }, '2026-11-19T21:00:00.000Z');
  assert.equal(again.sha256, saved.sha256);
  /* Another Film whose place shows the same picture with the same furniture reads the recorded reading; nothing is asked. */
  const g = await fixture({ source: true, pictured: 'unread' });
  assert.notEqual(g.picture.keySha, f.picture.keySha, 'its own picture bytes: its own key');
  assert.equal((await reading.filmPlaceReadingStates(await store.getProject(g.project.id), ['hall']))[0].state, 'reading');
  const locations = await import('@/lib/projects/location-store');
  await locations.updateLocation(g.picture.location.id, { image: f.picture.ref });
  const other = await store.getProject(g.project.id), theirs = (await reading.filmPlaceReadingStates(other, ['hall']))[0];
  assert.deepEqual([theirs.state, theirs.sha256], ['read', saved.sha256]);
  assert.equal(await reading.requestFilmPlaceReadings(other, ['hall']), 0, 'nothing to read again');
});

test('a reading that fails says why, and asking for the blocking again asks again', async () => {
  settleOthers();
  const f = await fixture({ source: true, pictured: 'unread' }), unit = f.material.notes.scenes[0].id;
  const project = await store.getProject(f.project.id);
  await reading.requestFilmPlaceReadings(project, ['hall']);
  const garbled = reader({ ask: async () => ({ text: 'The door is on the right.', model: MODEL }) });
  assert.equal((await worker.runNextFilmPlaceReading(garbled.deps)).worked, true);
  const failed = reading.filmPlaceReadingRequest(f.picture.keySha);
  assert.deepEqual([failed.status, failed.failure], ['failed', 'failed']);
  const failedRow = await stageRow(f.project.id, unit);
  assert.match(failedRow.missingSummary, /^Hall's picture could not be read \(its answer could not be read: the answer is not a list of boxes.*\); starting the blocking reads it again$/);
  assert.equal(failedRow.missingRetry, true, 'a failed reading offers the press that reads it again');
  assert.equal(worker.hasDueFilmPlaceReading(), false, 'a failed reading is not retried on its own');
  /* Asking again asks for the reading again, so the press is kept, said as kept (fix round part 2, finding 2). */
  const kept = await routes.queuePlanningRun(f.project.id, 'film-blocking', { key: unit });
  assert.deepEqual([kept.status, kept.body.planningJobId, kept.body.waiting?.for], [202, null, 'readings']);
  assert.equal(reading.filmPlaceReadingRequest(f.picture.keySha).status, 'queued', 'asking for the blocking asked for the reading again');
  assert.equal((await stageRow(f.project.id, unit)).missingRetry, false, 'once queued again there is nothing to press');
  /* A reading whose picture shows none of the place's furniture is recorded, and the blocking still waits, saying why. */
  const blind = reader({ ask: async () => ({ text: '```json\n[]\n```', model: MODEL }) });
  await worker.runNextFilmPlaceReading(blind.deps);
  assert.equal(reading.filmPlaceReadingForKey(f.picture.keySha).record.read.marks[0].box, null);
  const row = await stageRow(f.project.id, unit);
  assert.equal(row.status, 'waiting-upstream');
  assert.equal(row.missingSummary, 'Hall\'s picture shows none of its furniture (steel door), so nobody can be placed there: draw its picture again, or name what it shows in its furniture');
});

test('the reader\'s question waits in the vision-model gate while another request is on the server (#177)', async () => {
  settleOthers();
  const f = await fixture({ source: true, pictured: 'unread' });
  await reading.requestFilmPlaceReadings(await store.getProject(f.project.id), ['hall']);
  const request = reading.filmPlaceReadingRequest(f.picture.keySha);
  const { withVlmGate } = await import('@/lib/brain/vlm-gate');
  let release; const held = withVlmGate(() => new Promise((resolve) => { release = resolve; }));
  const seen = [], prior = globalThis.fetch;
  globalThis.fetch = async (url) => { seen.push(new URL(String(url)).pathname);
    return new Response(`data: ${JSON.stringify({ model: MODEL, choices: [{ delta: { content: ANSWER }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } }); };
  try {
    const { deps } = reader();
    const { ask: _stubbed, ...withRealAsk } = deps;
    const pending = worker.readFilmPlacePicture(request, withRealAsk);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(seen, [], 'nothing reached the vision model while another request held the gate');
    release(); await held;
    const outcome = await pending;
    assert.deepEqual([outcome.kind, seen], ['read', ['/v1/chat/completions']]);
    assert.deepEqual(outcome.record.read.marks[0].box, [700, 300, 760, 800]);
  } finally { globalThis.fetch = prior; }
});

test('a place with no picture waits with its own reason and is never read', async () => {
  const f = await fixture({ source: true }), unit = f.material.notes.scenes[0].id;
  const project = await store.getProject(f.project.id);
  assert.equal(await reading.requestFilmPlaceReadings(project, undefined), 0);
  const row = await stageRow(f.project.id, unit);
  assert.equal(row.status, 'waiting-upstream');
  assert.equal(row.missingSummary, 'Hall is not kept in your library yet, so it has no picture to read');
});

/* 2026-11-20: the watch read every Film's places, finished ones included (takes 1 and 2, and any built Film). */
test('the watch asks only for a Film whose shots are not built yet; a built Film is left alone', async () => {
  settleOthers();
  const f = await fixture({ source: true, pictured: 'unread' });
  const project = await store.getProject(f.project.id);
  const built = { ...project, shots: [{ id: 'built-shot' }] };
  assert.equal(await worker.discoverFilmPlaceReadings(async () => [built]), 0, 'a built Film is not read');
  assert.equal(reading.filmPlaceReadingRequest(f.picture.keySha), null);
  assert.equal(await worker.discoverFilmPlaceReadings(async () => [project]), 1, 'an unbuilt Film is');
  assert.equal(reading.filmPlaceReadingRequest(f.picture.keySha).status, 'queued');
});

/*
 * §8dy (2026-12-06): the reader's real answer on "Fjord of Sildal in fall", recorded on the Spark at temperature 0. It
 * boxed the stone path and the stone marker, then looped on "stone ledge" until its 700 tokens ran out, never reaching
 * the stone wall or the embankment. The whole reading used to be thrown away; now its boxes are kept and only the two
 * marks it never reached are asked again.
 */
test('an answer cut off by its budget keeps its boxes and asks again only about the marks it never reached (§8dy)', async () => {
  settleOthers();
  const { readFileSync } = await import('node:fs');
  const CUT = JSON.parse(readFileSync(new URL('./fixtures/film-place-reading/fall-cut-answer.json', import.meta.url), 'utf8'));
  const MARKS = ['stone path', 'stone marker', 'stone ledge', 'stone wall', 'stone embankment'];
  const f = await fixture({ source: true, pictured: 'unread' });
  await reading.requestFilmPlaceReadings(await store.getProject(f.project.id), ['hall']);
  const request = { ...reading.filmPlaceReadingRequest(f.picture.keySha), marks: MARKS };
  const prompts = [];
  const answers = [
    { text: CUT, model: MODEL, finish: 'length' },
    { text: '```json\n[\n\t{"label": "stone wall", "bbox_2d": [10, 600, 300, 700]}\n]\n```', model: MODEL, finish: 'stop' },
  ];
  const { deps } = reader({ ask: async ({ prompt }) => { prompts.push(prompt); return answers.shift(); } });
  const outcome = await worker.readFilmPlacePicture(request, deps);
  assert.equal(outcome.kind, 'read', outcome.why);
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /Things: \["stone wall", "stone embankment"\] If one/, 'the follow-up asks only the marks the cut answer never reached');
  const boxes = Object.fromEntries(outcome.record.read.marks.map((mark) => [mark.furniture, mark.box]));
  assert.deepEqual(Object.keys(boxes), MARKS, 'the reading keeps the place\'s order');
  assert.ok(boxes['stone path'] && boxes['stone marker'] && boxes['stone ledge'], 'the boxes before the cut are kept');
  assert.deepEqual(boxes['stone wall'], [10, 600, 300, 700]);
  assert.equal(boxes['stone embankment'], null, 'a whole answer that leaves a mark out still means the picture does not show it');
  assert.equal(outcome.record.answer, CUT);
  assert.deepEqual(outcome.record.cut.followUps.map((step) => [step.marks, step.cut]), [[['stone wall', 'stone embankment'], false]]);

  /* An answer cut before its first complete box reached nothing: the reading fails, saying so. */
  const { deps: stuck } = reader({ ask: async () => ({ text: '```json\n[\n\t{"label": "stone ledge", "bbox_2', model: MODEL, finish: 'length' }) });
  const failed = await worker.readFilmPlacePicture(request, stuck);
  assert.equal(failed.kind, 'failed');
  assert.match(failed.why, /ran past 700 tokens, repeating itself before it boxed any of stone path/);

  /* A reading answered in one go records no cut, so those records are unchanged. */
  const { deps: whole } = reader({ ask: async () => ({ text: '```json\n[\n\t{"label": "stone path", "bbox_2d": [0, 662, 998, 822]}\n]\n```', model: MODEL, finish: 'stop' }) });
  const once = await worker.readFilmPlacePicture(request, whole);
  assert.equal(once.kind, 'read');
  assert.equal('cut' in once.record, false);
});
