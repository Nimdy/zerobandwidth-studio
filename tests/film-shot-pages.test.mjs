import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
/*
 * THE SHOT PASS, A PAGE AT A TIME (`film-shots@6`, 2026-11-19). At the Director's 6 s take a 3:00 film is 32 shots in one
 * story unit, and one 12-shot call already used up to 17.6k reasoning tokens of its 20,000. A unit of more than eight
 * shots is now written a page at a time and merged into one whole-unit proposal, checked once.
 */
process.env.BRAIN_PLANNER_URL = 'http://film-shot-pages.test';
import { filmPlanFixture } from './film-plan-fixture.mjs';
import { mkProject } from './helpers.mjs';
const pure = await import('@/lib/projects/planning/film-plan');
const { filmSecondsToFrames } = await import('@/lib/projects/planning/film-timing');
const { compileFilmBlocking } = await import('@/lib/projects/planning/film-blocking');
const { filmShotsStage } = await import('@/lib/projects/planning/stages/film-plan');
const { runPlannerStage, PlannerPageRefusal, PLANNER_MERGE_ROUNDS } = await import('@/lib/projects/planning/stage-kit');
const { readFilmShotProposal } = await import('@/lib/projects/planning/film-shot-proposal');
const { filmShotsPageOpening } = await import('@/lib/projects/planning/prompts/film-plan');

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.value; };
const still = { zone: 'steel door', facing: null, holding: null, eyeline: null };

/** The fixture at `fps` with its second source scene timed as the Director's scenes of `sizes` shots, `frames[k]` each. */
function unit(fps, sizes, frames, target = null, paths = {}) {
  const material = filmPlanFixture(fps, target), [first, second] = material.notes.scenes;
  const declared = filmSecondsToFrames('12.04', fps).durationFrames;
  const proposal = { version: 1, scenes: [
    { sceneId: first.id, intention: 'Keep the source scene.', timing: { origin: 'declared' }, slots: [{ durationFrames: declared, placeId: 'hall', intention: 'He waits.' }] },
    { sceneId: second.id, intention: 'She walks the seasons.', timing: { origin: 'proposed', durationFrames: frames.reduce((a, b) => a + b, 0), reason: 'The walk.' },
      sequences: sizes.map((size, at) => ({ title: `Season ${at + 1}`, intention: 'She walks on.', slots: frames.slice(sizes.slice(0, at).reduce((a, b) => a + b, 0), sizes.slice(0, at + 1).reduce((a, b) => a + b, 0))
        .map((durationFrames) => ({ durationFrames, placeId: 'hall', intention: 'She walks on.' })) })) },
  ] };
  /* Built as a stored timing (`recompileFilmScenePlan`): its shots are near one length, which the Director's own proposal may no longer be (film-scenes@5). */
  const plan = ok(pure.recompileFilmScenePlan(proposal, material)), scene = plan.scenes[1];
  const blocking = ok(compileFilmBlocking({ version: 1, sceneId: second.id, scenes: sizes.map((_, at) => ({ zones: [{ furniture: 'steel door', x: 1, depth: 2 }],
    axis: { a: 'steel door', b: 'person-1' }, cameraSide: 'near',
    setups: [{ kind: 'wide', from: null, toward: 'steel door', facetId: null }, { kind: 'closer', from: null, toward: 'steel door', facetId: null }],
    cast: [{ characterId: 'person-1', entry: 'steel door', path: paths[at] ?? [], exit: null }] })) }, { unit: scene, directorScenes: pure.filmDirectorScenes(plan), material }));
  return { material, plan, sceneId: second.id, blocking, snapshot: { runSeed: 7, names: ['Zed'], wardrobeReferenceSha256ByCharacter: {} } };
}
/** A whole version-2 answer for the unit: each scene opens on its wide, then alternates a closer and a wider view. */
function answer(input, lineSlot = null) {
  const scenes = input.plan.scenes.find((row) => row.sceneId === input.sceneId).sequences, line = input.material.notes.scenes[1].dialogue[0].id;
  return { version: 2, sceneId: input.sceneId, shots: scenes.flatMap((scene, number) => Array.from({ length: scene.slotCount }, (_, k) => {
    const slot = scene.firstSlot + k, closer = k % 2 === 1;
    return { slot, title: 'She walks on.',
      visual: { frame: { kind: 'size', size: closer ? 'close' : 'medium' }, head: null, gazeTarget: null, action: 'He waits.', props: [], words: 'A man stands beside the steel door.',
        motion: { subject: 'His coat moves.', envStems: [], move: 'push-in' }, lane: 'i2v' },
      continuity: { purpose: k === 0 ? 'establish' : 'action', cut: k === 0 ? 'scene-start' : closer ? 'cut-in' : 'cut-out', setupId: `${number + 1}${closer ? 'B' : 'A'}`,
        cast: [{ characterId: 'person-1', inFrame: true, start: still, end: still }] },
      dialogueLineIds: slot === lineSlot ? [line] : [], coverageLineIds: [] };
  })) };
}
const pageOf = (whole, slots) => ({ ...whole, shots: whole.shots.filter((shot) => slots.includes(shot.slot)) });
const userOf = (body) => body.messages.find((row) => row.role === 'user').content;
const jsonAfter = (text, key) => { const at = text.indexOf(key + ': ') + key.length + 2; return JSON.parse(text.slice(at, text.indexOf('\n', at) < 0 ? undefined : text.indexOf('\n', at))); };

/* A stub planner: each call is answered by `reply(body)`, and every request is kept. */
const priorFetch = globalThis.fetch; let reply = () => ({}), calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw Error('Unstubbed HTTP ' + u);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/stub.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== '/v1/chat/completions') throw Error('Unexpected path'); calls.push(body);
  const text = JSON.stringify(reply(body));
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
};
after(() => { globalThis.fetch = priorFetch; });
async function run(input) {
  const project = mkProject([], { id: randomUUID(), kind: 'visual', song: null });
  calls = [];
  return runPlannerStage({ ...filmShotsStage, gather: async () => input }, { project, projectId: project.id, jobId: randomUUID(), stage: 'film-shots', key: input.sceneId,
    inputs: {}, readInput: () => null, signal: new AbortController().signal, ensurePlanner: async () => {} });
}
/* A film of about three minutes at 24 fps: 12.04 s declared, then 4480 frames in four Director scenes of eight 140-frame shots (5.8 s each, over the 5.6 s floor). */
const filmFrames = Array(32).fill(140);

test('pages break between the Director scenes, a scene longer than a page splits evenly, and a unit of up to 8 shots is one page', () => {
  const film = unit(24, [8, 8, 8, 8], filmFrames);
  assert.equal(pure.FILM_SHOTS_PAGE_SLOTS, 8);
  assert.deepEqual(pure.filmShotsPages(film.plan, film.sceneId).map(({ firstSlot, slotCount }) => [firstSlot, slotCount]), [[0, 8], [8, 8], [16, 8], [24, 8]]);
  assert.equal(pure.filmShotsPages(film.plan, film.material.notes.scenes[0].id), null, 'a one-shot unit is one page, as before');
  const small = unit(25, [3, 3, 3], Array(9).fill(30));
  assert.deepEqual(pure.filmShotsPages(small.plan, small.sceneId).map(({ firstSlot, slotCount, index, count }) => [firstSlot, slotCount, index, count]), [[0, 6, 0, 2], [6, 3, 1, 2]]);
  const long = unit(25, [20], Array(20).fill(30));
  assert.deepEqual(pure.filmShotsPages(long.plan, long.sceneId).map(({ firstSlot, slotCount }) => [firstSlot, slotCount]), [[0, 7], [7, 7], [14, 6]]);
  assert.equal(pure.filmShotsPages(unit(25, [5, 3], Array(8).fill(30)).plan, small.sceneId), null, 'eight shots is still one page');
});

test('a 3:00 film at 6 s is planned end to end: each page asks for its own slots under its own grammar, and one whole-unit proposal is merged and checked once', async () => {
  const input = unit(24, [8, 8, 8, 8], filmFrames), whole = answer(input, 20);
  reply = (body) => pageOf(whole, jsonAfter(userOf(body), 'PAGE_SLOTS_JSON'));
  const result = await run(input);
  assert.equal(calls.length, 4); assert.equal(result.metrics.pages, 4); assert.equal(result.metrics.repairs, 0);
  calls.forEach((body, page) => {
    const slots = Array.from({ length: 8 }, (_, k) => page * 8 + k), shots = body.response_format.schema.properties.shots;
    assert.deepEqual(jsonAfter(userOf(body), 'PAGE_SLOTS_JSON'), slots);
    assert.equal(Object.hasOwn(shots, 'items'), false, 'a tuple: the converter reads items before prefixItems');
    assert.deepEqual(shots.prefixItems.map((item) => item.properties.slot.enum), slots.map((slot) => [slot]));
    assert.deepEqual([...new Set(shots.prefixItems.flatMap((item) => item.properties.continuity.properties.setupId.enum))], [`${page + 1}A`, `${page + 1}B`]);
    assert.deepEqual(jsonAfter(userOf(body), 'BLOCKING_JSON').scenes.map((scene) => scene.firstSlot), [page * 8]);
  });
  const opening = jsonAfter(userOf(calls[2]), 'PAGE_OPENING_JSON');
  assert.deepEqual(opening, { firstSlot: 16, opensScene: true, shotBefore: 15, people: [{ characterId: 'person-1', zone: 'steel door', because: "they enter the scene here (the blocking's entry)" }],
    previousSceneExits: [{ characterId: 'person-1', zone: 'steel door' }] });
  /* The merged proposal is the one a single call would have made from the same answer: whole-unit, every reader unchanged. */
  const single = ok(filmShotsStage.parse(whole, input));
  assert.deepEqual(result.content, single);
  assert.equal(result.content.plan.shots.length, 32); assert.equal(result.content.plan.durationFrames, 4480);
  assert.equal(filmShotsStage.validate(JSON.parse(JSON.stringify(result.content))), null);
  ok(readFilmShotProposal(JSON.parse(JSON.stringify(result.content)), input.plan, input.material));
  for (const finding of filmShotsStage.check(single, input).findings) assert.ok(result.findings.some((row) => row.code === finding.code && row.message === finding.message), finding.message);
});

test('a refusal only the whole can make sends its page back: the composer refuses a name, and that page alone is repaired', async () => {
  const input = unit(25, [5, 5], Array(10).fill(30)), whole = answer(input, 2), named = structuredClone(whole);
  named.shots[7].visual.motion.subject = 'Zed waits.';
  assert.equal(filmShotsStage.parse(named, input).ok, false, 'a name never reaches render text');
  reply = (body) => {
    const slots = jsonAfter(userOf(body), 'PAGE_SLOTS_JSON'), repair = body.chat_template_kwargs?.enable_thinking === false;
    return pageOf(slots.includes(7) && !repair ? named : whole, slots);
  };
  const result = await run(input);
  assert.equal(calls.length, 3); assert.equal(result.metrics.repairs, 1);
  const repair = calls[2];
  assert.equal(repair.chat_template_kwargs.enable_thinking, false);
  assert.deepEqual(jsonAfter(userOf(repair), 'PAGE_SLOTS_JSON'), [5, 6, 7, 8, 9]);
  assert.match(userOf(repair), /shots\[2\] \(slot 7\)\.visual\.motion\.subject/);
  assert.equal(result.content.plan.shots[7].visual.motion.subject, 'His coat moves.');
  assert.deepEqual(result.content, ok(filmShotsStage.parse(whole, input)));
});

test('a page the whole keeps refusing ends the pass after its rounds, with the refusal', async () => {
  const input = unit(25, [5, 5], Array(10).fill(30)), named = answer(input, 2);
  named.shots[7].visual.motion.subject = 'Zed waits.';
  reply = (body) => pageOf(named, jsonAfter(userOf(body), 'PAGE_SLOTS_JSON'));
  await assert.rejects(run(input), (error) => error instanceof PlannerPageRefusal && error.refusals.length === 1 && error.refusals[0].page === 1 && /slot 7/.test(error.message));
  assert.equal(calls.length, 2 + PLANNER_MERGE_ROUNDS, 'two pages, then one repair of page 2 a round');
});

test('every line is owned once across the pages: a line owned twice, or by no one, sends the page that breaks the chain back', () => {
  const input = unit(25, [5, 5], Array(10).fill(30)), pages = pure.filmShotsPages(input.plan, input.sceneId), line = input.material.notes.scenes[1].dialogue[0].id;
  const part = (whole, page) => ok(filmShotsStage.parse(pageOf(whole, Array.from({ length: page.slotCount }, (_, k) => page.firstSlot + k)), input, page));
  const owns = (slot) => answer(input, slot);
  ok(filmShotsStage.parse(owns(7), input));
  assert.deepEqual(filmShotsStage.merge([part(owns(7), pages[0]), part(owns(7), pages[1])], input), ok(filmShotsStage.parse(owns(7), input)));
  const twice = () => filmShotsStage.merge([part(owns(2), pages[0]), part(owns(7), pages[1])], input);
  assert.throws(twice, (error) => error instanceof PlannerPageRefusal && error.refusals[0].page === 1 && error.refusals[0].error.includes(`${JSON.stringify(line)} is already owned by a shot on an earlier page`));
  const nobody = () => filmShotsStage.merge([part(owns(null), pages[0]), part(owns(null), pages[1])], input);
  assert.throws(nobody, (error) => error instanceof PlannerPageRefusal && error.refusals[0].page === 1 && /owned by no shot/.test(error.refusals[0].error));
  /* A page is still read on its own: a shot outside it, or a short page, is refused before any merge. */
  assert.match(filmShotsStage.parse(pageOf(owns(null), [4, 5, 6, 7, 8]), input, pages[1]).error, /shots\[0\] \(slot 5\): slot must retain its recorded index/);
  assert.match(filmShotsStage.parse(pageOf(owns(null), [5, 6, 7, 8]), input, pages[1]).error, /exactly this page's 5 slots, 5 to 9/);
});

test('a page that continues a scene opens where the blocking path left each person', () => {
  const input = unit(25, [10], Array(10).fill(30), null, { 0: [{ slot: 3, zone: 'steel door' }] });
  const pages = pure.filmShotsPages(input.plan, input.sceneId, 5);
  assert.deepEqual(pages.map(({ firstSlot, slotCount }) => [firstSlot, slotCount]), [[0, 5], [5, 5]]);
  assert.deepEqual(filmShotsPageOpening(input.blocking, pages[1]), { firstSlot: 5, opensScene: false, shotBefore: 4,
    people: [{ characterId: 'person-1', zone: 'steel door', because: "where slot 3 left them (the blocking's path)" }], previousSceneExits: [] });
  assert.deepEqual(filmShotsPageOpening(input.blocking, pages[0]).people, [{ characterId: 'person-1', zone: 'steel door', because: "they enter the scene here (the blocking's entry)" }]);
});

/* Four Seasons take 2, 2026-11-19: breathing lines passed the shot list and stopped six shots at Motion; one rendered open-mouthed breathing. */
test('a breathing line is refused where the shot list is read, and that page alone is repaired', async () => {
  const input = unit(25, [5, 5], Array(10).fill(30)), whole = answer(input, 2), breathing = structuredClone(whole);
  breathing.shots[3].visual.motion.subject = 'He breathes in the cold air.';
  assert.equal(filmShotsStage.parse(breathing, input).ok, false, 'one list: refused');
  assert.match(filmShotsStage.parse(breathing, input).error, /"breathes" renders heavy, open-mouthed breathing/);
  reply = (body) => {
    const slots = jsonAfter(userOf(body), 'PAGE_SLOTS_JSON'), repair = body.chat_template_kwargs?.enable_thinking === false;
    return pageOf(slots.includes(3) && !repair ? breathing : whole, slots);
  };
  const result = await run(input);
  assert.equal(result.metrics.repairs, 1, 'the breathing page was repaired once');
  assert.equal(result.content.plan.shots[3].visual.motion.subject, 'His coat moves.');
});
