import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
/*
 * A FIX ASKS ONLY FOR WHAT ITS CHECKS FOUND (2026-12-04, #230). Every Fix of a paged shot list sent all its pages to the
 * planner (take 5: 8 pages, 25 to 28 minutes) and threw away every answer for a shot no check had named. These drive the
 * real stage over a stub planner, with findings the real checks raise, and count what the planner is asked.
 */
process.env.BRAIN_PLANNER_URL = 'http://film-fix-scope.test';
import { filmPlanFixture } from './film-plan-fixture.mjs';
import { mkProject } from './helpers.mjs';
const pure = await import('@/lib/projects/planning/film-plan');
const { filmSecondsToFrames } = await import('@/lib/projects/planning/film-timing');
const { compileFilmBlocking } = await import('@/lib/projects/planning/film-blocking');
const { filmShotsStage } = await import('@/lib/projects/planning/stages/film-plan');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const { filmFixNote } = await import('@/lib/director/film-next-step');
const { planningSha, planningJsonValue, planningBaseInput, planningGuidanceInput, PLANNING_NOTE_MAX_CHARS } = await import('@/lib/projects/planning/staleness');

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.value; };
const still = { zone: 'steel door', facing: null, holding: null, eyeline: null };
/** The fixture with its second source scene timed as the Director's scenes of `sizes` shots of 96 frames. */
function unit(sizes) {
  const material = filmPlanFixture(24), [first, second] = material.notes.scenes, total = sizes.reduce((a, b) => a + b, 0);
  /* Built as a stored timing (`recompileFilmScenePlan`): these shots are one length, which the Director's own proposal may no longer be (film-scenes@5). */
  const plan = ok(pure.recompileFilmScenePlan({ version: 1, scenes: [
    { sceneId: first.id, intention: 'Keep the source scene.', timing: { origin: 'declared' }, slots: [{ durationFrames: filmSecondsToFrames('12.04', 24).durationFrames, placeId: 'hall', intention: 'He waits.' }] },
    { sceneId: second.id, intention: 'She walks the seasons.', timing: { origin: 'proposed', durationFrames: total * 96, reason: 'The walk.' },
      sequences: sizes.map((size, at) => ({ title: `Season ${at + 1}`, intention: 'She walks on.', slots: Array.from({ length: size }, () => ({ durationFrames: 96, placeId: 'hall', intention: 'She walks on.' })) })) },
  ] }, material));
  const blocking = ok(compileFilmBlocking({ version: 1, sceneId: second.id, scenes: sizes.map(() => ({ zones: [{ furniture: 'steel door', x: 1, depth: 2 }],
    axis: { a: 'steel door', b: 'person-1' }, cameraSide: 'near',
    setups: [{ kind: 'wide', from: null, toward: 'steel door', facetId: null }, { kind: 'closer', from: null, toward: 'steel door', facetId: null }],
    cast: [{ characterId: 'person-1', entry: 'steel door', path: [], exit: null }] })) }, { unit: plan.scenes[1], directorScenes: pure.filmDirectorScenes(plan), material }));
  return { material, plan, sceneId: second.id, blocking, snapshot: { runSeed: 7, names: ['Zed'], wardrobeReferenceSha256ByCharacter: {} } };
}
/** A whole answer; a shot in `flawed` asks for "a figure", which the render checks block. */
function answer(input, flawed = new Set(), words = 'A man stands beside the steel door.') {
  const line = input.material.notes.scenes[1].dialogue[0].id;
  return { version: 2, sceneId: input.sceneId, shots: input.plan.scenes[1].sequences.flatMap((scene, number) => Array.from({ length: scene.slotCount }, (_, k) => {
    const slot = scene.firstSlot + k, closer = k % 2 === 1;
    return { slot, title: 'She walks on.',
      visual: { frame: { kind: 'size', size: closer ? 'close' : 'medium' }, head: null, gazeTarget: null, action: 'He waits.', props: [],
        words: flawed.has(slot) ? 'A figure stands beside the steel door.' : words,
        motion: { subject: 'His coat moves.', envStems: [], move: 'push-in' }, lane: 'i2v' },
      continuity: { purpose: k === 0 ? 'establish' : 'action', cut: k === 0 ? 'scene-start' : closer ? 'cut-in' : 'cut-out', setupId: `${number + 1}${closer ? 'B' : 'A'}`,
        cast: [{ characterId: 'person-1', inFrame: true, start: still, end: still }] },
      dialogueLineIds: slot === 2 ? [line] : [], coverageLineIds: [] };
  })) };
}
const userOf = (body) => body.messages.filter((row) => row.role === 'user').at(-1).content;
const jsonAfter = (text, key) => { const line = text.split('\n').find((row) => row.startsWith(`${key}: `)); return line === undefined ? null : JSON.parse(line.slice(key.length + 2)); };
const slotsOf = (body) => jsonAfter(userOf(body), 'PAGE_SLOTS_JSON');
const pageOf = (whole, slots) => slots ? { ...whole, shots: whole.shots.filter((shot) => slots.includes(shot.slot)) } : whole;

const priorFetch = globalThis.fetch; let reply = () => ({}), calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw Error('Unstubbed HTTP ' + u);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 262144 }, total_slots: 1, model_path: '/models/stub.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== '/v1/chat/completions') throw Error('Unexpected path'); calls.push(body);
  const text = JSON.stringify(reply(body));
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
};
after(() => { globalThis.fetch = priorFetch; });
async function run(input, fields = {}) {
  const project = mkProject([], { id: randomUUID(), kind: 'visual', song: null }); calls = [];
  return runPlannerStage({ ...filmShotsStage, gather: async () => input }, { project, projectId: project.id, jobId: randomUUID(), stage: 'film-shots', key: input.sceneId,
    inputs: {}, readInput: () => null, signal: new AbortController().signal, ensurePlanner: async () => {}, ...fields(project) });
}
const plain = (input) => run(input, () => ({}));
/** A list written with `flawed` shots, recorded with the findings the real checks raised on it. */
async function recorded(input, flawed) {
  reply = (body) => pageOf(answer(input, flawed), slotsOf(body));
  const result = await plain(input), content = planningJsonValue(result.content);
  return { id: randomUUID(), kind: 'film.shots', key: input.sceneId, version: 1, status: 'draft', content, contentSha: planningSha(content), findings: result.findings };
}
/** The Fix press on that version: the note the card sends, and the version as its base. */
const blockers = (version) => [...new Set(version.findings.filter((row) => row.severity === 'block' || row.severity === 'gate').map((row) => row.message))];
function fix(input, version, note = filmFixNote(blockers(version), { content: version.content, findings: version.findings })) {
  const base = planningBaseInput(version), guidance = planningGuidanceInput('film-shots', input.sceneId, note);
  return run(input, (project) => ({ note, inputs: { [base.ref]: base.sha, [guidance.ref]: guidance.sha }, base: { ...base, artifact: { ...version, projectId: project.id } } }));
}
const REWRITTEN = 'A man waits beside the steel door, looking up.';
/** The planner answers a Fix as it did live: every shot it is asked for comes back reworded, flagged or not. */
const rewrites = (input) => { reply = (body) => pageOf(answer(input, new Set(), REWRITTEN), slotsOf(body)); };
const shotsOf = (value) => value.plan.shots;

/* Forty shots in four scenes of ten: eight pages of five, as take 5's 36 shots were eight pages. */
const FORTY = [10, 10, 10, 10];

test('a Fix of a 40-shot list asks for the pages that hold a flagged shot, and leaves every other shot byte for byte', async () => {
  const input = unit(FORTY);
  for (const [flawed, pages] of [[[17], 1], [[3, 17, 33], 3], [[0, 4, 9, 10, 17, 22, 23, 31, 38], 7]]) {
    const version = await recorded(input, new Set(flawed));
    assert.equal(calls.length, 8, 'a new list asks for all eight pages');
    assert.deepEqual([...new Set(version.findings.filter((row) => row.severity === 'block').map((row) => Number(/\d+/.exec(row.path)[0])))].sort((a, b) => a - b), flawed, 'the real checks flag exactly these shots');
    rewrites(input);
    const fixed = await fix(input, version);
    assert.equal(calls.length, pages, `${flawed.length} flagged shot(s) on ${pages} page(s)`);
    assert.ok(calls.every((body) => slotsOf(body).some((slot) => flawed.includes(slot))), 'no page without a flagged shot was sent');
    assert.equal(fixed.metrics.calls, pages);
    assert.equal(fixed.metrics.retakes, 0);
    const before = shotsOf(version.content), now = shotsOf(planningJsonValue(fixed.content));
    assert.equal(now.length, 40);
    now.forEach((shot, slot) => {
      if (flawed.includes(slot)) assert.equal(shot.visual.words, REWRITTEN, `slot ${slot} is the new answer`);
      else assert.equal(JSON.stringify(shot), JSON.stringify(before[slot]), `slot ${slot} is byte for byte the revised version's`);
    });
    assert.deepEqual(fixed.findings.filter((row) => row.severity === 'block'), []);
  }
});

test('any request that is not a Fix still writes every page', async () => {
  const input = unit(FORTY), version = await recorded(input, new Set([17]));
  rewrites(input);
  const changed = await fix(input, version, 'Make every shot look up.');
  assert.equal(calls.length, 8);
  assert.ok(shotsOf(changed.content).every((shot) => shot.visual.words === REWRITTEN));
});

test('a page asked again sees its neighbours and the accepted plan, and is told which of its shots to change', async () => {
  const input = unit(FORTY), version = await recorded(input, new Set([17]));
  rewrites(input);
  await fix(input, version);
  const [only] = calls, user = userOf(only), shown = jsonAfter(user, 'VERSION_BEING_REVISED_JSON');
  assert.deepEqual(slotsOf(only), [15, 16, 17, 18, 19]);
  assert.deepEqual(shown.content.shots.map((shot) => shot.slot), [15, 16, 17, 18, 19]);
  assert.deepEqual(shown.content.neighbours.map((row) => [row.side, row.shot.slot, row.beingRewritten]), [['before', 14, false], ['after', 20, false]]);
  assert.deepEqual(shown.content.neighbours[0].shot.visual.words, shotsOf(version.content)[14].visual.words);
  assert.match(shown.part, /The checks found something to fix in slot 17; return every other shot as it is shown\./);
  assert.equal(jsonAfter(user, 'RECORDED_SCENE_PLAN_JSON').scenes[1].slots.length, 40, 'the whole accepted timing');
  assert.ok(jsonAfter(user, 'BLOCKING_JSON') && jsonAfter(user, 'PAGE_OPENING_JSON'), 'and the accepted blocking');
});

test('a refusal that names a kept page still asks for that page, and changes only the shot refused there', async () => {
  const input = unit(FORTY), version = await recorded(input, new Set([17]));
  /* Someone called Lantern joined the cast since: the composer now refuses the name in slot 31, on a page the Fix keeps. */
  const content = structuredClone(version.content);
  content.plan.shots[31].visual.motion.subject = 'Lantern waits.';
  const named = { ...version, content, contentSha: planningSha(content) };
  rewrites(input);
  const fixed = await fix({ ...input, snapshot: { ...input.snapshot, names: ['Zed', 'Lantern'] } }, named);
  assert.deepEqual(calls.map(slotsOf), [[15, 16, 17, 18, 19], [30, 31, 32, 33, 34]], 'the flagged page, then the page the merge refused');
  assert.match(userOf(calls[1]), /The last answer could not be used: [^\n]*slot 31\)/, 'the page is told what the whole refused');
  assert.deepEqual(shotsOf(fixed.content).filter((shot) => shot.visual.words === REWRITTEN).map((shot) => shot.slot), [17, 31]);
});

test('a list revised from an earlier blocking cannot be kept, so every page is written again', async () => {
  const input = unit(FORTY), version = await recorded(input, new Set([17]));
  const blocking = structuredClone(input.blocking);
  /* The scene's closer view is gone: the recorded shots taken from it no longer compile. */
  blocking.scenes[0].setups = blocking.scenes[0].setups.slice(0, 1);
  reply = (body) => { const whole = answer(input, new Set(), REWRITTEN); for (const shot of whole.shots) if (shot.slot < 10) { shot.continuity.setupId = '1A'; shot.visual.frame.size = shot.slot % 2 ? 'wide' : 'medium'; } return pageOf(whole, slotsOf(body)); };
  const fixed = await fix({ ...input, blocking }, version);
  assert.equal(calls.length, 8);
  assert.ok(shotsOf(fixed.content).every((shot) => shot.visual.words === REWRITTEN));
});

test('a Fix keeps each shot\'s stored id, its spoken lines and the speaker the artist bound', async () => {
  const input = unit(FORTY), version = await recorded(input, new Set([2, 17]));
  const content = structuredClone(version.content), line = content.plan.shots[2].dialogue[0];
  assert.ok(line, 'the fixture gives shot 3 a spoken line');
  content.plan = { ...content.plan, shotIds: 'stored' };
  /* A rearranged list: two shots keep the ids they had before they were moved. */
  [content.plan.shots[20].id, content.plan.shots[21].id] = [content.plan.shots[21].id, content.plan.shots[20].id];
  line.speakerBinding = { origin: 'artist', characterId: 'person-1' };
  const ids = content.plan.shots.map((shot) => shot.id);
  reply = (body) => { const whole = answer(input, new Set(), REWRITTEN); whole.shots[2].dialogueLineIds = []; whole.shots[0].dialogueLineIds = [line.line.id]; return pageOf(whole, slotsOf(body)); };
  const fixed = await fix(input, { ...version, content, contentSha: planningSha(content) });
  assert.equal(calls.length, 2);
  assert.deepEqual(shotsOf(fixed.content).map((shot) => shot.id), ids);
  assert.deepEqual(JSON.parse(JSON.stringify(shotsOf(fixed.content)[2].dialogue)), [line]);
  assert.equal(shotsOf(fixed.content)[2].visual.words, REWRITTEN);
});

test('a list of one page keeps its unflagged shots too, and its retake may change what the first answer broke', async () => {
  const input = unit([6]), version = await recorded(input, new Set([1]));
  rewrites(input);
  const fixed = await fix(input, version);
  assert.equal(calls.length, 1);
  assert.deepEqual(shotsOf(fixed.content).filter((shot) => shot.visual.words === REWRITTEN).map((shot) => shot.slot), [1]);
  /* The first answer takes slot 1 from the same view and size as slots 0 and 2, so slot 2 (never flagged, so kept) repeats
     it: a jump cut. The retake is told, and may change slot 2 as well. */
  let asked = 0;
  reply = () => {
    asked += 1; const whole = answer(input, new Set(), REWRITTEN);
    if (asked === 1) { whole.shots[1].continuity.cut = 'cut-out'; whole.shots[1].continuity.setupId = '1A'; whole.shots[1].visual.frame.size = 'medium'; }
    return whole;
  };
  const again = await fix(input, version);
  assert.equal(calls.length, 2, 'the kept list is checked, and retaken');
  assert.deepEqual(again.findings.filter((row) => row.severity === 'block'), []);
  assert.deepEqual(shotsOf(again.content).filter((shot) => shot.visual.words === REWRITTEN).map((shot) => shot.slot), [1, 2]);
});

test('every finding reaches the planner: those the note has no room for go beside the part of the version they are about', async () => {
  const input = unit(FORTY), flawed = Array.from({ length: 30 }, (_, k) => k + 5), version = await recorded(input, new Set(flawed));
  const found = blockers(version), note = filmFixNote(found, { content: version.content, findings: version.findings });
  assert.ok(found.length >= 30, `${found.length} findings`);
  assert.ok(note.length <= PLANNING_NOTE_MAX_CHARS, 'the note is frozen guidance and keeps its limit');
  assert.match(note, /\nAnd \d+ more: each is given beside the version being revised\.$/);
  rewrites(input);
  await fix(input, version);
  const { filmFixNoteLine } = await import('@/lib/projects/planning/film-fix-note');
  const beside = calls.map((body) => jsonAfter(userOf(body), 'CHECKS_ALSO_FOUND_JSON') ?? []);
  for (const message of found) {
    const line = filmFixNoteLine(message, version.content), times = beside.filter((rows) => rows.includes(line)).length;
    assert.equal(note.includes(`\n- ${line}\n`) ? 1 : times, 1, `said exactly once: ${line.slice(0, 80)}`);
  }
  beside.forEach((rows, at) => { for (const line of rows) assert.ok(slotsOf(calls[at]).includes(Number(/\(slot (\d+)\)|shots\[(\d+)\]/.exec(line)?.slice(1).find(Boolean))), 'a page is given only its own shots\' findings'); });
});

test('a short Fix note is word for word what it was, and nothing more is bound beside the version', async () => {
  const input = unit(FORTY), version = await recorded(input, new Set([17]));
  const found = blockers(version);
  assert.ok(found.length <= 2);
  rewrites(input);
  await fix(input, version);
  assert.equal(userOf(calls[0]).includes('CHECKS_ALSO_FOUND_JSON'), false);
});

/* Four Seasons take 7: the planner was asked again without the facts, and the artist read a field name. */
test('a timing set where its scene cannot be: the planner is asked again with the places and their ids, and the artist reads their names', async () => {
  const { filmSceneStage } = await import('@/lib/projects/planning/stages/film-plan');
  const { sceneProposal } = await import('./film-plan-fixture.mjs');
  const material = filmPlanFixture(), wrong = sceneProposal(material);
  wrong.scenes[1].slots[0].placeId = 'the-cellar';
  reply = () => wrong; calls = [];
  const project = mkProject([], { id: randomUUID(), kind: 'visual', song: null });
  await assert.rejects(runPlannerStage({ ...filmSceneStage, gather: async () => material }, { project, projectId: project.id, jobId: randomUUID(), stage: 'film-scenes', key: '',
    inputs: {}, readInput: () => null, signal: new AbortController().signal, ensurePlanner: async () => {} }), (error) => {
    assert.match(error.message, /Scene 2 \(“# Hall again”\) can only be set in Hall, but shot 1 is set in a place this film does not have\./);
    assert.doesNotMatch(error.message, /placeId|the-cellar/);
    return true;
  });
  const facts = 'Scene 2 (“# Hall again”) can only be set in Hall (placeId "hall"), but shot 1 is set in a place this film does not have (placeId "the-cellar").';
  assert.ok(calls.length > 2);
  for (const body of calls.slice(1)) assert.ok(userOf(body).includes(facts), 'every repair and retake is told the same facts');
});
