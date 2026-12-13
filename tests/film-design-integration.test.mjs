import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { filmLookFixture, filmPlaceFixture, filmStyleFixture } from './film-design-fixture.mjs';

// Proposed only while training is active. Every store belongs to this fixture; network is forbidden.
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'film-design-integration-'));
const data = path.join(sandbox, 'data');
process.env.ZB_TEST_PROJECT_DATA_DIR = data; process.env.ZB_TEST_INGREDIENTS_DATA_DIR = data;
process.env.COCKPIT_DB_PATH = path.join(data, 'cockpit.db'); await fs.mkdir(data, { recursive: true });
const previousFetch = globalThis.fetch; globalThis.fetch = async () => { throw new Error('No planner or network belongs in this source test'); };
const registry = await import('@/lib/projects/planning/registry');
const before = registry.registeredPlanningPasses().map((entry) => entry.stage);
const stages = await import('@/lib/projects/planning/stages/film-design');
const readers = await import('@/lib/projects/planning/film-design-server');
const sources = await import('@/lib/projects/planning/sources-server');
const { PLANNING_SOURCE_REFS } = await import('@/lib/projects/planning/sources');
const { FILM_SOURCE_REFS, FILM_ARTIFACT_KINDS } = await import('@/lib/projects/planning/film-types');
const words = await import('@/lib/projects/planning/film-sources');
const pages = await import('@/lib/projects/planning/film-notes');
const { parseFilmLookV1, chooseFilmLook } = await import('@/lib/projects/planning/film-look-types');
const { planningSha } = await import('@/lib/projects/planning/staleness');
const artifacts = await import('@/lib/projects/planning/artifact-store');
const store = await import('@/lib/projects/store');
const defs = [stages.filmStyleStage, stages.filmPresenceStage, stages.filmPlaceStage, stages.filmPropsStage];
after(async () => { globalThis.fetch = previousFetch; await fs.rm(sandbox, { recursive: true, force: true }); });
async function fixture() {
  const created = await store.createProject({ name: `Film design ${randomUUID()}`, kind: 'visual' });
  await store.updateProject(created.id, { treatment: 'SCENE 1\nA door waits.\n', brief: '' });
  const project = await store.getProject(created.id), raw = words.filmWordsSource(project), page = pages.filmNotesPages(raw)[0];
  const notes = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 1, pageId: page.pageId, headings: [{ text: 'SCENE 1', occurrence: 0 }], dialogue: [], durations: [], ambiguities: [] }, page, raw)], raw);
  const sourceShas = Object.fromEntries(await sources.planningSourceShas(project));
  const noteArtifact = artifacts.createPlanningDraft({ projectId: project.id, kind: FILM_ARTIFACT_KINDS.notes, key: '', schemaVersion: 1, passVersion: 'film-notes@1', origin: 'brain', inputs: { [FILM_SOURCE_REFS.words]: sourceShas[FILM_SOURCE_REFS.words] }, content: notes });
  artifacts.acceptPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.notes, noteArtifact.id, { decidedBy: 'test-artist' });
  const look = chooseFilmLook(filmLookFixture(notes.notes.scenes[0].id), 'B').value;
  const lookInputs = { [readers.FILM_DESIGN_REFS.notes]: noteArtifact.contentSha };
  for (const ref of [FILM_SOURCE_REFS.words, PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable, PLANNING_SOURCE_REFS.styles]) lookInputs[ref] = sourceShas[ref];
  const lookArtifact = artifacts.createPlanningDraft({ projectId: project.id, kind: FILM_ARTIFACT_KINDS.look, key: '', schemaVersion: 1, passVersion: 'film-look@1', origin: 'brain', inputs: lookInputs, content: look });
  artifacts.acceptPlanningArtifact(project.id, FILM_ARTIFACT_KINDS.look, lookArtifact.id, { decidedBy: 'test-artist' });
  const inputs = await sources.planningInputShas(project, stages.FILM_DESIGN_BASE_REFS);
  const held = new Map([[readers.FILM_DESIGN_REFS.notes, artifacts.getPlanningArtifact(noteArtifact.id)], [readers.FILM_DESIGN_REFS.look, artifacts.getPlanningArtifact(lookArtifact.id)]]);
  const context = { projectId: project.id, project, stage: 'film-design-style', key: '', inputs, readInput: (ref) => held.get(ref) ?? null, jobId: randomUUID(), signal: new AbortController().signal, ensurePlanner: async () => { throw new Error('No planner call'); } };
  return { project, context, held, noteArtifact, lookArtifact };
}
test('Film design imports register nothing; explicit accepted design uses its existing projection owners', () => {
  assert.deepEqual(registry.registeredPlanningPasses().map((entry) => entry.stage), before);
  assert.deepEqual(defs.map((entry) => entry.kind), ['film.design.style', 'film.design.presence', 'film.design.place', 'film.design.props']);
  for (const def of defs) { assert.equal(typeof def.project, def.stage === 'film-design-props' ? 'undefined' : 'function'); assert.equal(def.appliesTo({ kind: 'visual' }), true); assert.equal(def.appliesTo({ kind: 'music-video' }), false); }
});
test('the corrected Film place pass cannot reuse an artifact from its earlier prompt contract', async () => {
  const off = stages.registerFilmDesignStages();
  try {
    const registered = registry.registeredPlanningPasses().find(pass => pass.stage === 'film-design-place');
    assert.ok(registered); assert.equal(stages.filmPlaceStage.passVersion, 'film-design-place@8');
    const project = await store.createProject({ name: `Place cache ${randomUUID()}`, kind: 'visual' });
    const previousVersion = registered.passVersion.replace('film-design-place@8', 'film-design-place@7');
    const old = artifacts.createPlanningDraft({ projectId: project.id, kind: FILM_ARTIFACT_KINDS.place, key: 'hall', schemaVersion: 1,
      passVersion: previousVersion, origin: 'brain', inputs: {}, content: filmPlaceFixture() });
    assert.equal(artifacts.reusablePlanningArtifact(project.id, old.kind, old.key, old.inputsSha, previousVersion).id, old.id);
    assert.equal(artifacts.reusablePlanningArtifact(project.id, old.kind, old.key, old.inputsSha, registered.passVersion), null,
      'ordinary non-fresh planning cannot link a result created before the prompt limit was supplied');
    assert.deepEqual([stages.filmStyleStage.passVersion, stages.filmPresenceStage.passVersion, stages.filmPropsStage.passVersion],
      ['film-design-style@5', 'film-design-presence@2', 'film-design-props@2']);
  } finally { off(); }
});
test('Film designs bind raw text and Film choices; keyed place/props read Film identities only', async () => {
  const f = await fixture();
  assert.equal(readers.acceptedFilmPitch(f.project).letter, 'B');
  assert.deepEqual(await stages.filmPlaceStage.keys(f.project), ['hall']);
  for (const def of defs) {
    const inputs = await def.inputs(f.project, 'hall');
    assert.equal(inputs[FILM_SOURCE_REFS.words], f.context.inputs[FILM_SOURCE_REFS.words]);
    assert.equal(inputs[readers.FILM_DESIGN_REFS.look], f.lookArtifact.contentSha);
    assert.equal(Object.hasOwn(inputs, PLANNING_SOURCE_REFS.song), false);
    assert.equal(Object.keys(inputs).some((ref) => /^(look:|song\.notes:|design\.)/.test(ref)), false);
  }
  const inputs = await stages.filmPropsStage.inputs(f.project, '');
  assert.equal(inputs['film.design.place:hall'], null);
  assert.equal(readers.recordedFilmDesign(f.context).pitch.letter, 'B');
  const material={pitch:readers.recordedFilmDesign(f.context).pitch,engines:['quick']};
  assert.equal(stages.filmStyleStage.parse({...filmStyleFixture(),formatTags:'photographic watercolour painting'},material).ok,false);
  assert.equal(stages.filmStyleStage.parse({...filmStyleFixture(),formatTags:'photographic film still with fine grain'},material).ok,true);
});
/* Four Seasons takes 5 and 6, 2026-11-20/21: "Give each place its own time" was read as "write each place's time into
   the light law", and S6 called the grade "the film look" while telling the planner to keep colour "to the grade", so
   three Fix rounds never converged. The Fix note carries only the message, so the message names the planner's field. */
test("a style check names the field the planner wrote and asks to take the time or colour out, not to move it", async () => {
  const f = await fixture(), pitch = readers.recordedFilmDesign(f.context).pitch;
  const material = { names: [], pitch: { ...pitch,
    places: [pitch.places[0], { name: 'Yard', oneLine: 'An open yard of packed earth.', kind: 'open', timeOfDay: 'dawn', paletteGroup: 'cold' }] } };
  const value = { ...filmStyleFixture(), formatTags: 'photographic film still', lightLaw: 'Morning light at the hall, and dusk over the yard.', grade: 'Crimson warmth throughout.',
    paletteGroups: [{ id: 'warm', names: ['amber'], groupPhrase: 'warm amber' }, { id: 'cold', names: ['slate'], groupPhrase: 'cold slate' }] };
  const found = stages.filmStyleStage.check(value, material).findings;
  const s5 = found.find((row) => row.code === 'S5'), s6 = found.find((row) => row.code === 'S6');
  assert.ok(s5 && s6, JSON.stringify(found));
  assert.equal(s5.path, 'lightLaw');
  assert.match(s5.message, /^The style's lightLaw sets the time as /);
  assert.match(s5.message, /Name no time of day in it at all: each place already sets its own\.$/);
  assert.equal(s6.path, 'grade');
  assert.match(s6.message, /^The style's grade names crimson/);
  assert.match(s6.message, /Name no colour in it at all: each palette group already carries its own colours\.$/);
  for (const row of [s5, s6]) assert.doesNotMatch(row.message, /Give each place its own time|to the grade|The film look|The contract's/);
});

test('source and accepted reading changes cannot relabel a held Film look', async () => {
  const f = await fixture(), original = readers.recordedFilmDesign(f.context);
  const ref = readers.FILM_DESIGN_REFS.look, saved = f.held.get(ref);
  f.held.set(ref, { ...saved, inputs: { ...saved.inputs, [FILM_SOURCE_REFS.words]: 'f'.repeat(64) } });
  assert.throws(() => readers.recordedFilmDesign(f.context), /different source.film-words/);
  f.held.set(ref, { ...saved, inputs: { ...saved.inputs, [readers.FILM_DESIGN_REFS.notes]: 'f'.repeat(64) } });
  assert.throws(() => readers.recordedFilmDesign(f.context), /different film.notes/);
  f.held.set(ref, saved);
  assert.throws(() => readers.recordedFilmDesign({ ...f.context, project: { ...f.project, treatment: f.project.treatment + ' ' } }), /changed after/);
  assert.equal(planningSha(f.held.get(ref).content), saved.contentSha);
  assert.equal(original.notes.notes.source.treatment, f.project.treatment);
});
test('foreign kinds and changed choice SHAs cannot satisfy a recorded Film input', async () => {
  const f = await fixture(), ref = readers.FILM_DESIGN_REFS.look, saved = f.held.get(ref);
  f.held.set(ref, { ...saved, kind: 'look' });
  assert.throws(() => readers.recordedFilmDesignInput(f.context, ref, parseFilmLookV1, []), /exact recorded/);
  f.held.set(ref, { ...saved, contentSha: 'e'.repeat(64) });
  assert.throws(() => readers.recordedFilmDesign(f.context), /exact recorded/);
});
