import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { filmPlanFixture, sceneProposal, shotProposal } from './film-plan-fixture.mjs';
import { filmLookFixture } from './film-design-fixture.mjs';
// Proposed server-import tests. No live projects, planner, HTTP or GPU; not executed during training.
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'film-plan-source-'));
process.env.ZB_TEST_PROJECT_DATA_DIR = sandbox; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = sandbox;
process.env.COCKPIT_DB_PATH = path.join(sandbox, 'cockpit.db');
after(async () => { await fs.rm(sandbox, { recursive: true, force: true }); });
const server = await import('@/lib/projects/planning/film-plan-server');
const pure = await import('@/lib/projects/planning/film-plan');
const { filmCastPolicySourceSha256 } = await import('@/lib/projects/planning/film-visual');
const { filmClockSourceSha256 } = await import('@/lib/projects/planning/film-sources');
const { filmNotesPages } = await import('@/lib/projects/planning/film-notes');
const { parseFilmLookV1 } = await import('@/lib/projects/planning/film-look-types');
const { planningSha } = await import('@/lib/projects/planning/staleness');
const good = (r) => { assert.equal(r.ok, true, r.error); return r.value; };
function fixture() {
  const m = filmPlanFixture(), id = randomUUID(), project = { id, kind: 'visual', song: null, castPolicy: m.castPolicy.policy, fps: m.clock.fps, treatment: m.notes.source.treatment, brief: m.notes.source.brief };
  const inputs = { 'source.film-cast-policy:': filmCastPolicySourceSha256(m.castPolicy), 'source.film-words:': m.notes.sourceSha256, 'source.film-clock:': filmClockSourceSha256(m.clock), 'source.cast:': 'a'.repeat(64), 'source.castable:': 'b'.repeat(64), 'source.styles:': 'c'.repeat(64) };
  const rows = new Map();
  function add(kind, key, content, deps) { const ref = `${kind}:${key}`, row = { id: randomUUID(), projectId: id, kind, key, content, contentSha: planningSha(content), inputs: { ...deps } }; rows.set(ref, row); inputs[ref] = row.contentSha; return row; }
  add('film.notes', '', { version: 1, notes: m.notes, coverage: { pageChars: 6000, pages: filmNotesPages(m.notes.source) } }, { 'source.film-words:': m.notes.sourceSha256 });
  const look = filmLookFixture(m.notes.scenes[0].id); look.chosen = 'A'; for (const pitch of look.pitches) pitch.story = m.pitch.story;
  add('film.look', '', good(parseFilmLookV1(look)), inputs);
  const design = { ...inputs }; delete design['source.film-clock:'];
  add('film.design.style', '', m.style, design); add('film.design.presence', '', m.presence, design);
  add('film.design.place', 'hall', m.places[0], { ...design, 'film.design.style:': inputs['film.design.style:'] });
  add('film.design.props', '', m.props, { ...design, 'film.design.style:': inputs['film.design.style:'], 'film.design.presence:': inputs['film.design.presence:'], 'film.design.place:hall': inputs['film.design.place:hall'] });
  const context = { projectId: id, project, inputs, key: '', stage: 'film-scene-plan', jobId: randomUUID(), readInput: ref => rows.get(ref) ?? null, signal: new AbortController().signal, ensurePlanner: async () => { throw Error('No planner call allowed'); } };
  const material = server.recordedFilmPlanMaterial(context), plan = good(pure.compileFilmScenePlan(sceneProposal(material), material));
  add('film.scenes', '', plan, inputs);
  const shots = good(pure.compileFilmShotPlan(shotProposal(material), plan, material));
  add('film.shots', plan.scenes[0].sceneId, shots, inputs);
  return { context, rows, inputs, plan, shots, material };
}
test('recorded Film plans bind current admitted words/clock and every accepted Film design identity', () => {
  const f = fixture(); assert.equal(Object.hasOwn(f.inputs, 'source.song:'), false);
  assert.deepEqual(server.recordedFilmScenePlan(f.context).plan, f.plan);
  assert.deepEqual(server.recordedFilmShotPlan(f.context, f.plan.scenes[0].sceneId).shots, f.shots);
});
test('a changed clock or stale accepted design cannot be stamped into a new Film timing plan', () => {
  const moved = fixture(); moved.context.project.fps = 30;
  assert.throws(() => server.recordedFilmScenePlan(moved.context));
  const stale = fixture(); stale.rows.get('film.design.style:').inputs['source.film-words:'] = 'd'.repeat(64);
  assert.throws(() => server.recordedFilmScenePlan(stale.context));
  const wrongKind = fixture(); wrongKind.rows.get('film.design.style:').kind = 'design.style';
  assert.throws(() => server.recordedFilmScenePlan(wrongKind.context));
});
test('even a newly hashed shot artifact cannot rewrite its pinned source line or frame duration', () => {
  for (const edit of [row => { row.content.shots[0].dialogue[0].line.text += ' '; }, row => { row.content.shots[0].durationFrames++; }]) {
    const f = fixture(), ref = `film.shots:${f.plan.scenes[0].sceneId}`, row = structuredClone(f.rows.get(ref)); edit(row);
    row.contentSha = planningSha(row.content); f.rows.set(ref, row); f.inputs[ref] = row.contentSha;
    assert.throws(() => server.recordedFilmShotPlan(f.context, f.plan.scenes[0].sceneId));
  }
});

// Proposed current-projection reader tests; server imports remain unexecuted in the scratch-only workflow.
const projection = await import('@/lib/projects/planning/film-board-projection-server');
const { createFilmShotProposal } = await import('@/lib/projects/planning/film-shot-proposal');
function projectionFixture() {
  const f = fixture(); for (const row of f.rows.values()) row.status = 'accepted';
  const artifact = f.rows.get(`film.shots:${f.plan.scenes[0].sceneId}`);
  artifact.content = good(createFilmShotProposal(artifact.content,f.plan,f.material,{runSeed:7,names:[],wardrobeReferenceSha256ByCharacter:{}})); artifact.contentSha=planningSha(artifact.content);
  f.inputs[`film.shots:${f.plan.scenes[0].sceneId}`]=artifact.contentSha; const current = new Map(Object.entries(f.inputs));
  const readRecorded = (projectId, ref, sha) => { const row = f.rows.get(ref); return row?.projectId === projectId && row.contentSha === sha ? row : null; };
  return { ...f, artifact, current, readRecorded };
}
test('current Film projection uses the existing accepted-input staleness owner for every recorded dependency', () => {
  const f = projectionFixture(); assert.deepEqual(projection.readCurrentFilmShotProjection(f.context.project, f.artifact, f.current, f.readRecorded).scenePlan, f.plan);
  for (const ref of ['source.film-words:', 'source.film-clock:', 'source.film-cast-policy:', 'film.design.style:', 'source.castable:']) {
    const moved = new Map(f.current); moved.set(ref, 'f'.repeat(64));
    assert.throws(() => projection.readCurrentFilmShotProjection(f.context.project, f.artifact, moved, f.readRecorded));
  }
});
test('a previously accepted superseded artifact stays historical and cannot project as current', () => {
  const f = projectionFixture(); f.artifact.status = 'superseded';
  assert.throws(() => projection.readCurrentFilmShotProjection(f.context.project, f.artifact, f.current, f.readRecorded));
  const g = projectionFixture(); g.rows.get('film.design.style:').status = 'superseded';
  assert.throws(() => projection.readCurrentFilmShotProjection(g.context.project, g.artifact, g.current, g.readRecorded));
});
