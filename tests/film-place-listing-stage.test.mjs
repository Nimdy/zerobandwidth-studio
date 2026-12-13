/**
 * THE BLOCKING AND THE SHOT LIST READ THE LISTING THE PLACE'S DESIGN RECORDED (#254). The fixture hall's picture is read
 * with its steel door boxed (`pictureThePlace`), as take 7's jetty reading boxed a bench its picture lacks, and listed
 * (`listThePicture`) as showing only a long bench. A hall designed from that listing records it (film-design-place@7):
 * the blocking reports the door it stands people at and the shot list blocks the words that name it (CONT-UNSEEN). The
 * same hall designed before listings records none: though its picture is listed, both read exactly as before.
 * Hermetic: a stubbed planner, isolated stores.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
process.env.BRAIN_PLANNER_URL = 'http://film-place-listing.test';
const { fixture, store, artifacts } = await import('./film-projection-writer-fixture.mjs');
import { blockingProposalV2, shotProposalV2 } from './film-plan-fixture.mjs';
const stages = await import('@/lib/projects/planning/stages/film-plan');
const routes = await import('@/lib/projects/planning/planning-route-server');
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const { currentFilmStageContext } = await import('@/lib/projects/planning/film-stage-kit');
const { filmPlaceListings } = await import('@/lib/projects/planning/film-place-inventory-server');
const off = stages.registerFilmPlanStages(); after(off);

/* A stub planner: every chat answers with `answer`. */
const priorFetch = globalThis.fetch; let answer;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)); if (u.origin !== process.env.BRAIN_PLANNER_URL) throw Error('Unstubbed HTTP ' + u);
  const body = init.body ? JSON.parse(init.body) : null;
  if (u.pathname === '/props') return Response.json({ default_generation_settings: { n_ctx: 65536 }, total_slots: 1, model_path: '/models/stub.gguf' });
  if (u.pathname === '/tokenize') return Response.json({ tokens: new Array(Math.ceil(body.content.length / 4)).fill(1) });
  if (u.pathname !== '/v1/chat/completions') throw Error('Unexpected path');
  const text = JSON.stringify(answer);
  return new Response('data: ' + JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] }) + '\n\ndata: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
};
after(() => { globalThis.fetch = priorFetch; });

async function run(f, definition, key, proposed) {
  const project = await store.getProject(f.project.id);
  const context = await currentFilmStageContext(project, key, definition.stage, definition.inputs);
  answer = JSON.parse(JSON.stringify(proposed).replaceAll('person-1', f.character.id));
  const result = await runPlannerStage(definition, { ...context, ensurePlanner: async () => {} });
  return artifacts.createPlanningDraft({ projectId: project.id, kind: definition.kind, key, schemaVersion: 1, passVersion: definition.passVersion, origin: 'brain', inputs: context.inputs, ...result });
}
/** The hall's picture shows a long bench, and nothing the hall's design names. */
const LONG_BENCH = [['long bench', [100, 500, 300, 700]]];
const rows = (artifact, code) => artifact.findings.filter((row) => row.code === code).map((row) => [row.path, row.match, row.severity]);

/** Block, accept and plan the shots of the hall's first unit; the blocking and shot drafts. */
async function planned(f) {
  const unit = f.material.notes.scenes[0].id;
  const blocking = await run(f, stages.filmBlockingStage, unit, blockingProposalV2(f.material));
  assert.equal((await routes.acceptPlanningStageArtifact(f.project.id, 'film-blocking', { artifactId: blocking.id })).body.artifact.status, 'accepted');
  const shots = await run(f, stages.filmShotsStage, unit, shotProposalV2(f.material));
  return { unit, blocking, shots };
}

test('a hall designed from its picture\'s listing: the blocking reports the door the listing lacks, and the shot list blocks its name', async () => {
  const f = await fixture({ source: true, pictured: true, listed: { things: LONG_BENCH } });
  const place = artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.design.place', 'hall');
  assert.equal(place.inputs[f.listing.ref], f.listing.sha256, 'the design records the listing, as film-design-place@7 does');
  const project = await store.getProject(f.project.id), unit = f.material.notes.scenes[0].id;
  const context = await currentFilmStageContext(project, unit, 'film-blocking', stages.filmBlockingStage.inputs);
  assert.deepEqual(filmPlaceListings(context, { hall: f.picture.sha256 }), { hall: { pictureSha256: f.picture.sha256, names: ['long bench'] } });
  assert.deepEqual(filmPlaceListings(context, {}), {}, 'a place read from no picture has none');

  const { blocking, shots } = await planned(f);
  assert.deepEqual(blocking.content.scenes[0].zones.map((zone) => zone.furniture), ['steel door'], 'the reading boxed the door, so it is a zone');
  assert.deepEqual(blocking.content.scenes[0].unseen, [], 'and the reading alone sees nothing missing');
  assert.deepEqual(rows(blocking, 'CONT-UNSEEN'), [['scenes[0].zones', 'steel door', 'report']]);
  assert.deepEqual(rows(shots, 'CONT-UNSEEN'), [['shots[0].visual.words', 'steel door', 'block'], ['shots[1].visual.words', 'steel door', 'block']]);
  assert.deepEqual(rows(shots, 'CONT-NAMED'), [], 'nor is the door asked to be named');
});

test('the same hall designed before listings records none: though its picture is listed, both read exactly as before', async () => {
  const before = await fixture({ source: true, pictured: true, listed: { things: LONG_BENCH, carried: false } });
  const place = artifacts.currentAcceptedPlanningArtifact(before.project.id, 'film.design.place', 'hall');
  assert.equal(Object.keys(place.inputs).some((ref) => ref.startsWith('source.place-inventory:')), false);
  const project = await store.getProject(before.project.id), unit = before.material.notes.scenes[0].id;
  const context = await currentFilmStageContext(project, unit, 'film-blocking', stages.filmBlockingStage.inputs);
  assert.deepEqual(filmPlaceListings(context, { hall: before.picture.sha256 }), {}, 'the listing exists, but the design did not choose from it');
  const unlisted = await planned(before);
  const plain = await planned(await fixture({ source: true, pictured: true }));
  /* Code, severity and path: a match can carry the fixture's own character id, which differs between the two Films. */
  const shape = (artifact) => artifact.findings.map((row) => [row.code, row.severity, row.path]);
  for (const kind of ['blocking', 'shots']) {
    assert.deepEqual(rows(unlisted[kind], 'CONT-UNSEEN'), [], `${kind}: no CONT-UNSEEN`);
    assert.deepEqual(shape(unlisted[kind]), shape(plain[kind]), `${kind}: the same findings as a hall whose picture was never listed`);
  }
});
