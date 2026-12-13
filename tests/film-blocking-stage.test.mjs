import test, { after } from 'node:test';
import assert from 'node:assert/strict';
process.env.BRAIN_PLANNER_URL = 'http://film-blocking.test';
const { fixture, store, artifacts } = await import('./film-projection-writer-fixture.mjs');
import { blockingProposal, blockingProposalV2, shotProposalV2 } from './film-plan-fixture.mjs';
const stages = await import('@/lib/projects/planning/stages/film-plan');
const routes = await import('@/lib/projects/planning/planning-route-server');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const { currentFilmStageContext } = await import('@/lib/projects/planning/film-stage-kit');
const { FILM_PIECE_RULE_VARIETY_QUOTAS } = await import('@/lib/projects/planning/prompts/film-plan');
const off = stages.registerFilmPlanStages(); after(off);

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

async function run(f, definition, key, proposed) {
  const project = await store.getProject(f.project.id);
  const context = await currentFilmStageContext(project, key, definition.stage, definition.inputs);
  answer = JSON.parse(JSON.stringify(proposed).replaceAll('person-1', f.character.id)); calls = [];
  const result = await runPlannerStage(definition, { ...context, ensurePlanner: async () => {} });
  return artifacts.createPlanningDraft({ projectId: project.id, kind: definition.kind, key, schemaVersion: 1, passVersion: definition.passVersion, origin: 'brain', inputs: context.inputs, ...result });
}
const promptMaterial = (call) => {
  const user = call.messages.find((row) => row.role === 'user').content;
  const start = user.indexOf('RECORDED_FILM_MATERIAL_JSON: ') + 'RECORDED_FILM_MATERIAL_JSON: '.length;
  return JSON.parse(user.slice(start, user.indexOf('\n\nSOURCE_SCENE_ID', start)));
};

test('the blocking sits between the timing and the shots, and the shot pass waits for it', async () => {
  const f = await fixture({ source: true, pictured: true }), unit = f.material.notes.scenes[0].id;
  assert.deepEqual([stages.filmBlockingStage.order, stages.filmBlockingStage.passVersion, stages.filmBlockingStage.kind, stages.filmShotsStage.passVersion], [160, 'film-blocking@3', 'film.blocking', 'film-shots@17']);
  assert.ok(stages.filmSceneStage.order < 160 && 160 < stages.filmShotsStage.order);
  const table = (await routes.readPlanningStageTable(f.project.id)).body.stages.filter((row) => row.applicable !== false).map((row) => row.stage);
  assert.deepEqual(table.slice(table.indexOf('film-scenes'), table.indexOf('film-scenes') + 3), ['film-scenes', 'film-blocking', 'film-shots']);
  const project = await store.getProject(f.project.id);
  await assert.rejects(currentFilmStageContext(project, unit, 'film-shots', stages.filmShotsStage.inputs), /film\.blocking:/);
});

test('the shot pass is planned from the accepted blocking, its prompt carries no variety quotas, and its list projects', async () => {
  const f = await fixture({ source: true, pictured: true }), unit = f.material.notes.scenes[0].id;
  const blocking = await run(f, stages.filmBlockingStage, unit, blockingProposalV2(f.material));
  assert.equal(blocking.status, 'draft'); assert.deepEqual(blocking.content.scenes[0].setups.map((row) => row.id), ['1A', '1B']);
  assert.ok(calls[0].response_format?.schema, 'the blocking answer is grammar-constrained');
  /* film-blocking@2: the zones are code's, from the recorded reading of the hall's picture, and the planner was told them as facts. */
  assert.equal(blocking.content.version, 2);
  assert.deepEqual(blocking.content.scenes[0].zones, [{ furniture: 'steel door', x: 1, depth: 1 }]);
  assert.equal(blocking.inputs['source.film-place-reading:hall'], f.picture.reading, 'the blocking records the reading it was derived from');
  assert.equal(blocking.content.scenes[0].reading.sha256, f.picture.reading);
  const prompt = calls[0].messages[1].content;
  assert.ok(prompt.includes('Scene 1, Hall, measured from its wide picture:\n- from nearest to farthest: steel door.'), prompt.slice(0, 400));
  assert.ok(prompt.includes('- across the picture: right: steel door.'));
  assert.equal(/THE GRID/.test(prompt), false, 'the planner no longer lays the furniture');
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, 'film-blocking', { artifactId: blocking.id });
  assert.equal(accepted.body.artifact.status, 'accepted');

  const shots = await run(f, stages.filmShotsStage, unit, shotProposalV2(f.material));
  assert.equal(shots.content.plan.version, 2);
  assert.equal(shots.inputs[`film.blocking:${unit}`], blocking.contentSha, 'the shot list records the blocking it read');
  assert.equal(shots.content.plan.blockingSha256, blocking.contentSha);
  /* The prompt's material drops the variety quotas; the recorded material and its hash keep them. */
  const sent = promptMaterial(calls[0]);
  for (const key of FILM_PIECE_RULE_VARIETY_QUOTAS) assert.equal(Object.hasOwn(sent.style.pieceRules, key), false, `${key} reached the shot prompt`);
  assert.equal(sent.style.pieceRules.maxPeoplePerShot, f.material.style.pieceRules.maxPeoplePerShot);
  assert.deepEqual(f.material.style.pieceRules.placementMix, { left: 1, right: 1, centre: 1 });
  const style = artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.design.style', '');
  assert.deepEqual(style.content.pieceRules.placementMix, { left: 1, right: 1, centre: 1 });
  assert.ok(calls[0].messages[1].content.includes('SETUP_SIGHTLINES_JSON: {"1A":{"steel door":"right"},"1B":{"steel door":"centre"}}'));

  const saved = await routes.acceptPlanningStageArtifact(f.project.id, 'film-shots', { artifactId: shots.id });
  assert.equal(saved.body.projection.status, 'done', JSON.stringify(saved.body.projection));
  const panels = (await store.getProject(f.project.id)).storyboardBoard.panels.filter((panel) => panel.film?.artifactId === shots.id);
  assert.deepEqual(panels.map((panel) => panel.subjectPlacement), ['right', 'centred']);
  assert.deepEqual(panels.map((panel) => panel.film.draftInstructions.still), shots.content.preview.shots.map((row) => row.stillInstruction));
});

test('a version-1 blocking draft is still accepted and edited under film-blocking@2, held to what it read: no readings', async () => {
  const f = await fixture({ source: true }), unit = f.material.notes.scenes[0].id;
  const project = await store.getProject(f.project.id);
  const v1inputs = stages.filmBlockingDecisionInputs({ version: 1 });
  assert.equal(Object.keys(await v1inputs(project, unit)).some((ref) => ref.startsWith('source.film-place-reading:')), false);
  const { compileFilmBlocking } = await import('@/lib/projects/planning/film-blocking');
  const { filmDirectorScenes } = await import('@/lib/projects/planning/film-plan');
  const content = JSON.parse(JSON.stringify(compileFilmBlocking(JSON.parse(JSON.stringify(blockingProposal(f.material)).replaceAll('person-1', f.character.id)),
    { unit: f.scenePlan.scenes[0], directorScenes: filmDirectorScenes(f.scenePlan), material: f.material }).value));
  const draft = artifacts.createPlanningDraft({ projectId: project.id, kind: 'film.blocking', key: unit, schemaVersion: 1, passVersion: 'film-blocking@1#request-guidance@1', origin: 'brain',
    inputs: await v1inputs(project, unit), content, findings: [], metrics: {} });
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, 'film-blocking', { artifactId: draft.id });
  assert.equal(accepted.body.artifact.status, 'accepted');
  assert.deepEqual([accepted.body.artifact.content, accepted.body.artifact.contentSha], [content, draft.contentSha], 'accepted byte for byte');
  const edit = structuredClone(content); edit.scenes[0].cameraSide = 'far';
  const saved = await routes.savePlanningArtistEdit(f.project.id, 'film-blocking', { key: unit, baseArtifactId: accepted.body.artifact.id, content: edit });
  assert.deepEqual([saved.body.artifact.content.version, saved.body.artifact.content.scenes[0].cameraSide, saved.body.artifact.content.scenes[0].zones], [1, 'far', content.scenes[0].zones]);
});

test('a correction of a measured blocking shows the planner its own answer, not code\'s zones, and records the revision binding', async () => {
  const f = await fixture({ source: true, pictured: true }), unit = f.material.notes.scenes[0].id;
  const draft = await run(f, stages.filmBlockingStage, unit, blockingProposalV2(f.material));
  const project = await store.getProject(f.project.id);
  const context = await currentFilmStageContext(project, unit, 'film-blocking', stages.filmBlockingStage.inputs);
  const ref = `source.planning-base:${draft.id}`;
  answer = blockingProposalV2(f.material); calls = [];
  await runPlannerStage(stages.filmBlockingStage, { ...context, inputs: { ...context.inputs, [ref]: draft.contentSha }, base: { ref, sha: draft.contentSha, artifact: draft }, ensurePlanner: async () => {} });
  const user = calls[0].messages.filter((row) => row.role === 'user').at(-1).content;
  const line = user.split('\n').find((row) => row.startsWith('VERSION_BEING_REVISED_JSON: '));
  const shown = JSON.parse(line.slice('VERSION_BEING_REVISED_JSON: '.length)).content;
  assert.deepEqual(shown, blockingProposalV2(f.material), 'the draft as the answer it was compiled from');
  assert.equal(JSON.stringify(shown).includes('"zones"'), false, 'code\'s zones are never shown back as the planner\'s');
  const { planningPass } = await import('@/lib/projects/planning/registry');
  assert.equal(planningPass('film-blocking').revisionPassVersion, 'film-blocking@3#request-guidance@3');
});

test('a version-1 shot list is still accepted and edited without any blocking', async () => {
  const f = await fixture({ source: true }), unit = f.material.notes.scenes[1].id, base = f.shots[1];
  assert.equal(base.content.plan.version, 1);
  const content = structuredClone(base.content); content.plan.shots[0].visual.words = ' A man waits by the steel door. ';
  const preview = await routes.previewPlanningArtistEdit(f.project.id, 'film-shots', { key: unit, baseArtifactId: base.id, content });
  const saved = await routes.savePlanningArtistEdit(f.project.id, 'film-shots', { key: unit, baseArtifactId: base.id, content: preview.body.content });
  assert.equal(saved.body.artifact.content.plan.version, 1);
  assert.equal(Object.keys(saved.body.artifact.inputs).some((ref) => ref.startsWith('film.blocking:')), false, 'a version-1 list records no blocking');
  assert.equal(saved.body.projection.status, 'done', JSON.stringify(saved.body.projection));
});
