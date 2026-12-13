import test, { after } from 'node:test';
import assert from 'node:assert/strict';
/*
 * THE DIRECTOR'S TAKE. §8cr (2026-11-19): twelve 15 s takes lost the walking woman out of frame in seven of twelve, so
 * film-scenes@3 held every Director shot to 6 s, and a 45 s scene came back as eight equal 5.6 s shots (owner, 2026-12-06:
 * "we should have some ranges here"). Since film-scenes@5 a shot holds what its action needs within the rig's take, a
 * crossing at most 6 s (the prompt), and a scene of one length is refused; an artist's partition reads as before.
 */
process.env.BRAIN_PLANNER_URL = 'http://film-take-length.test';
const { fixture, store, artifacts } = await import('./film-projection-writer-fixture.mjs');
import { filmPlanFixture, sceneProposal } from './film-plan-fixture.mjs';
const plan = await import('@/lib/projects/planning/film-plan');
const { partitionFilmFrames, filmSecondsToFrames } = await import('@/lib/projects/planning/film-timing');
const stages = await import('@/lib/projects/planning/stages/film-plan');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const { currentFilmStageContext } = await import('@/lib/projects/planning/film-stage-kit');
const off = stages.registerFilmPlanStages(); after(off);

const ok = (r) => { assert.equal(r.ok, true, r.error); return r.value; };
const sum = (frames) => frames.reduce((a, b) => a + b, 0);
/** The fixture's two source scenes: the first keeps its declared 12.04 s as one shot, the second is proposed as `frames`. */
function proposal(m, frames) {
  const declared = filmSecondsToFrames('12.04', m.clock.fps).durationFrames;
  return { version: 1, scenes: m.notes.scenes.map((scene, at) => ({ sceneId: scene.id, intention: 'She walks on through the seasons.',
    timing: at === 0 ? { origin: 'declared' } : { origin: 'proposed', durationFrames: sum(frames), reason: 'The rest of the walk.' },
    slots: (at === 0 ? [declared] : frames).map((durationFrames) => ({ durationFrames, placeId: 'hall', intention: 'She walks on.' })) })) };
}

test('the Director may hold a shot to the rig\'s take; a scene whose shots all come back one length is refused', () => {
  /* Owner, 2026-12-06: "all the shots are 5.6 ... we should have some ranges here". The take-15 shape varies, so it stands now. */
  const m = filmPlanFixture(24, 180), fifteen = [...Array(11).fill(360), 240], six = Array(30).fill(140);
  assert.equal(sum(fifteen), 4200); assert.equal(sum(six), 4200);
  const varied = ok(plan.compileFilmScenePlan(proposal(m, fifteen), m));
  assert.deepEqual(varied.scenes[1].slots.map((slot) => slot.durationFrames), fifteen);
  const refused = plan.compileFilmScenePlan(proposal(m, six), m);
  assert.equal(refused.ok, false);
  assert.match(refused.error, /scenes\[1\] gives all 30 of its shots about one length \(140 to 140 frames, 5\.83 to 5\.83 s at 24 fps\)/);
  assert.match(refused.error, /a person crossing the frame, arriving or leaving at most 144 frames, cut while still in frame; a hold .* up to 456 frames/);
  /* The artist's partition is the artist's: the same equal shots are kept exactly, and a stored timing reads byte for byte. */
  const artist = ok(plan.recompileFilmScenePlan(proposal(m, six), m));
  assert.deepEqual(artist.scenes[1].slots.map((slot) => slot.durationFrames), six);
  const stored = JSON.parse(JSON.stringify(artist));
  assert.deepEqual(ok(plan.parseFilmScenePlanV1(stored)), artist);
  assert.deepEqual(ok(plan.validateFilmScenePlanSource(stored, m)), artist);
});

test('a Director shot plays 5 to 19 whole seconds at every clock, the last of a scene its odd frames; one length means within a second', () => {
  /* Owner, 2026-12-06: "NO SHOTS should ever be below 5.6 seconds"; "we add .6 seconds to any shot", chosen as whole seconds
     on screen: a shot plays 5 to 19 s and its clip is made 0.6 s longer, a 5.6 to 19.6 s take. The bounds are the Director's
     and the timeline's; a stored timing reads on the technical ones. */
  for (const fps of [24, 25, 30]) {
    const m = filmPlanFixture(fps), min = 5 * fps, max = 19 * fps;
    assert.deepEqual(plan.filmDirectorTakeFrameBounds(fps), { minFrames: min, maxFrames: max });
    assert.deepEqual(ok(plan.compileFilmScenePlan(proposal(m, [max, min]), m)).scenes[1].slots.map((slot) => slot.durationFrames), [max, min]);
    /* Four shots a second apart vary; a frame less is one length. Three shots are never refused for it. */
    ok(plan.compileFilmScenePlan(proposal(m, [min, min, min, min + fps]), m));
    assert.match(plan.compileFilmScenePlan(proposal(m, [min, min, min, min + fps - 1]), m).error, /about one length/);
    ok(plan.compileFilmScenePlan(proposal(m, [min, min, min]), m));
    /* A frame under the floor or over the ceiling is refused, with which shot and the bounds in frames; the artist's stored partition still reads. */
    const short = plan.compileFilmScenePlan(proposal(m, [max, min - 1]), m);
    assert.equal(short.ok, false);
    assert.match(short.error, new RegExp(`scenes\\[1\\] holds shot 2 ${min - 1} frames: no shot plays shorter than 5 s, ${min} frames at ${fps} fps \\(a 5\\.6 s take with its still start\\)`));
    ok(plan.recompileFilmScenePlan(proposal(m, [max, min - 1]), m));
    assert.match(plan.compileFilmScenePlan(proposal(m, [min, max + 1]), m).error, new RegExp(`holds shot 2 ${max + 1} frames: no shot plays longer than 19 s, ${max} frames at ${fps} fps`));
    /* Whole seconds but for a scene's last shot, which takes the frames the scene's length leaves. */
    assert.match(plan.compileFilmScenePlan(proposal(m, [min + 1, min]), m).error, new RegExp(`holds shot 1 ${min + 1} frames .*: every shot but a scene's last plays whole seconds, a multiple of ${fps} frames`));
    ok(plan.compileFilmScenePlan(proposal(m, [min, min + 1]), m));
    ok(plan.recompileFilmScenePlan(proposal(m, [min + 1, min]), m));
  }
  /* The fixture's first scene is declared 12.04 s and is one shot of its own odd length, the last of its scene. */
  ok(plan.compileFilmScenePlan(proposal(filmPlanFixture(24), [144, 135]), filmPlanFixture(24)));
  assert.deepEqual(plan.filmTakeFrameBounds(24), { minFrames: 24, maxFrames: 480 });
  assert.deepEqual(plan.filmTakeFrameBounds(25), { minFrames: 25, maxFrames: 500 });
  assert.deepEqual(plan.filmDirectorTakeFrameBounds(24), { minFrames: 120, maxFrames: 456 });
  assert.deepEqual(plan.filmDirectorTakeFrameBounds(25), { minFrames: 125, maxFrames: 475 });
});

test('the owner\'s 45 s scene of eight 5.6 s shots is refused as the Director\'s, and kept as the artist\'s', () => {
  const m = filmPlanFixture(24), even = partitionFilmFrames({ durationFrames: 1080, shotCount: 8, ...plan.filmDirectorTakeFrameBounds(24) });
  assert.deepEqual(even, { ok: true, frames: Array(8).fill(135) });
  assert.match(plan.compileFilmScenePlan(proposal(m, even.frames), m).error, /gives all 8 of its shots about one length \(135 to 135 frames/);
  assert.deepEqual(ok(plan.recompileFilmScenePlan(proposal(m, even.frames), m)).scenes[1].slots.map((slot) => slot.durationFrames), even.frames);
  /* A varied 45 s in whole seconds (6, 16, 5, 9, 9): a crossing, two holds, a look and what it falls on. */
  ok(plan.compileFilmScenePlan(proposal(m, [144, 384, 120, 216, 216]), m));
});

/* A stub planner: every chat answers with `answer`, and every request is kept to read the prompt it was sent. */
const priorFetch = globalThis.fetch; let answer, calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw Error('Unstubbed HTTP ' + u);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/stub.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== '/v1/chat/completions') throw Error('Unexpected path'); calls.push(body);
  const text = JSON.stringify(answer);
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
};
after(() => { globalThis.fetch = priorFetch; });

test('the timing pass is told the Director take and the crossing, refuses one length, and does not reuse a draft of the earlier pass', async () => {
  const f = await fixture(), project = await store.getProject(f.project.id), fps = f.material.clock.fps;
  const context = await currentFilmStageContext(project, '', 'film-scenes', stages.filmSceneStage.inputs);
  const run = async (proposed) => { answer = proposed; calls = []; return runPlannerStage(stages.filmSceneStage, { ...context, ensurePlanner: async () => {} }); };
  /* Each scene as one shot (the fixture's scenes are 301 and 453 frames at 25 fps), then the second as four short ones. */
  const single = sceneProposal(f.material);
  for (const scene of single.scenes) scene.slots = [{ ...scene.slots[0], durationFrames: scene.slots.reduce((sum, slot) => sum + slot.durationFrames, 0) }];
  const second = JSON.parse(JSON.stringify(single)); second.scenes[1].slots = [113, 113, 113, 114].map((durationFrames) => ({ ...second.scenes[1].slots[0], durationFrames }));
  await assert.rejects(run(second), /scenes\[1\] holds shot 1 113 frames, shot 2 113 frames, shot 3 113 frames, shot 4 114 frames: no shot plays shorter than 5 s, 125 frames at 25 fps \(a 5\.6 s take with its still start\)/);
  const user = calls[0].messages.find((row) => row.role === 'user').content, at = user.indexOf('TAKE_FRAME_BOUNDS_JSON: ') + 'TAKE_FRAME_BOUNDS_JSON: '.length;
  assert.deepEqual(JSON.parse(user.slice(at, user.indexOf('\n', at))), plan.filmDirectorTakeFrameBounds(fps));
  assert.match(user, new RegExp(`^CROSSING_MAX_FRAMES: ${6 * fps}$`, 'm'));
  assert.match(user, /no shot plays shorter than TAKE_FRAME_BOUNDS_JSON\.minFrames \(5 seconds\) or longer than TAKE_FRAME_BOUNDS_JSON\.maxFrames \(19 seconds\)/);
  const result = await run(single);
  assert.deepEqual(result.content.scenes[1].slots.map((slot) => slot.durationFrames), [453]);
  /* A draft the earlier pass left at these exact inputs is not linked into a new pass. */
  const earlier = artifacts.createPlanningDraft({ projectId: project.id, kind: 'film.scenes', key: '', schemaVersion: 1, passVersion: 'film-scenes@2', origin: 'brain', inputs: context.inputs, ...result });
  assert.equal(artifacts.reusablePlanningArtifact(project.id, 'film.scenes', '', earlier.inputsSha, 'film-scenes@2')?.id, earlier.id);
  assert.equal(artifacts.reusablePlanningArtifact(project.id, 'film.scenes', '', earlier.inputsSha, stages.filmSceneStage.passVersion), null);
});

/* Four Seasons take 7, 2026-11-22: four of five scene timings were refused "do not sum exactly", with no numbers. */
test('a Director timing whose holds miss the scene says which scene, by how much and which way', () => {
  const m = filmPlanFixture(24), declared = filmSecondsToFrames('12.04', m.clock.fps).durationFrames;
  const short = proposal(m, [140, 140]); short.scenes[1].timing.durationFrames = 285;
  const refusedShort = plan.compileFilmScenePlan(short, m);
  assert.equal(refusedShort.ok, false);
  assert.match(refusedShort.error, new RegExp(`scenes\\[1\\] \\(${m.notes.scenes[1].id}\\) has 2 shots holding 280 frames in all, but the scene is 285 frames: add 5 frames to its shots so their holds sum to exactly 285`));
  const long = proposal(m, [140, 140]); long.scenes[0].slots[0].durationFrames = declared + 1;
  const refusedLong = plan.compileFilmScenePlan(long, m);
  assert.equal(refusedLong.ok, false);
  assert.match(refusedLong.error, new RegExp(`scenes\\[0\\] .* holding ${declared + 1} frames in all, but the scene is ${declared} frames: take 1 frame from its shots`));
  /* The artist's partition is read as before. */
  const artist = plan.recompileFilmScenePlan(short, m);
  assert.equal(artist.ok, false); assert.match(artist.error, /do not sum exactly to their scene duration/);
});
