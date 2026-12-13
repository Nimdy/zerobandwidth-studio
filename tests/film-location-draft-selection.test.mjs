import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fixture, store, artifacts } from './film-projection-writer-fixture.mjs';

const routes = await import('@/lib/projects/planning/planning-route-server');
const route = await import('@/app/api/projects/[projectId]/planning/[stage]/route');
const registry = await import('@/lib/projects/planning/registry');
const { filmPlaceStage } = await import('@/lib/projects/planning/stages/film-design');
const { readFilmLocationSelection } = await import('@/lib/projects/planning/film-design-server');
const locations = await import('@/lib/projects/location-store');
const { saveOutputFile } = await import('@/lib/comfy/comfy-io');
const { stillLocationOptions } = await import('@/lib/projects/artist-still-direction-authority');
const { cockpitDb } = await import('@/lib/server/sqlite');
const { directorProjectionWords } = await import('@/lib/director/project-conversation-server');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64');

async function currentFixture({ image = true, description = 'A concrete hall with a steel door.' } = {}) {
  const f = await fixture();
  const location = await locations.createLocation({ name: `Fixture Hall ${randomUUID()}`, description });
  if (image) {
    const ref = await saveOutputFile(`film-location-test/${location.id}`, 'source.png', PNG);
    await locations.updateLocation(location.id, { image: ref });
  }
  const project = await store.getProject(f.project.id);
  const base = artifacts.createPlanningDraft({ projectId: project.id, kind: filmPlaceStage.kind, key: 'hall', schemaVersion: 1,
    passVersion: filmPlaceStage.passVersion, origin: 'brain', inputs: await filmPlaceStage.inputs(project, 'hall'), content: f.material.places[0] });
  return { ...f, project, base, location: await locations.getLocation(location.id), selection: await readFilmLocationSelection(project, location.id) };
}
const bodyFor = f => ({ mode: 'draft', key: 'hall', baseArtifactId: f.base.id,
  content: { ...f.base.content, locationId: f.location.id }, locationSelection: f.selection });
async function put(f, body, stage = 'film-design-place') {
  const response = await route.PUT(new Request('http://film.test/api', { method: 'PUT', body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: f.project.id, stage }) });
  return { status: response.status, body: await response.json() };
}
function workCounts() {
  const db = cockpitDb();
  return Object.fromEntries(['planning_jobs', 'cockpit_jobs', 'room_passes', 'generation_receipt_events']
    .map(table => [table, Number(db.prepare(`SELECT count(*) AS count FROM ${table}`).get().count)]));
}
async function snapshot(f) {
  return { project: await store.getProject(f.project.id), versions: artifacts.listPlanningArtifactVersions(f.project.id, filmPlaceStage.kind, 'hall'), work: workCounts() };
}
function noNetwork(t) {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('No model, renderer or network is authorized by a draft edit.'); });
}

test('Film place PUT records only a versioned Canvas binding draft, with exact source provenance and no production mutation', async t => {
  const f = await currentFixture(), before = await snapshot(f); noNetwork(t);
  const original = registry.planningPass('film-design-place'); let projections = 0;
  registry.registerPlanningPass('film-design-place', { ...original, project: async () => { projections++; } });
  t.after(() => registry.registerPlanningPass('film-design-place', original));
  const result = await put(f, bodyFor(f));
  assert.equal(result.status, 200, JSON.stringify(result));
  const saved = result.body.artifact;
  assert.equal(saved.status, 'draft'); assert.equal(saved.locked, false); assert.equal(saved.origin, 'artist-edit');
  assert.equal(saved.version, f.base.version + 1); assert.equal(saved.content.id, 'hall');
  assert.deepEqual(saved.content, bodyFor(f).content); assert.deepEqual(saved.inputs, f.base.inputs);
  assert.deepEqual(saved.metrics.locationSelection, f.selection);
  assert.equal(saved.metrics.editedFrom, f.base.id); assert.equal(saved.metrics.editedFromContentSha, f.base.contentSha);
  assert.deepEqual(result.body.projection, { status: 'none' }); assert.equal(projections, 0);
  for (const field of ['decidedBy', 'decisionId', 'decidedAt', 'model', 'roomPassId', 'planningJobId']) assert.equal(saved[field], null, field);
  assert.deepEqual(await store.getProject(f.project.id), before.project); assert.deepEqual(workCounts(), before.work);
  for (const old of before.versions) assert.deepEqual(artifacts.getPlanningArtifact(old.id), old);
  assert.equal(stillLocationOptions(await store.getProject(f.project.id)).length, 0, 'draft selection does not make a location available to stills');
});

test('Canvas selection refuses stale, foreign and accepted edit bases, extra creative changes and unverified image provenance', async t => {
  const other = await currentFixture(), f = await currentFixture(); noNetwork(t);
  const changed = bodyFor(f); changed.content.paragraph += ' Rust covers the ceiling.';
  const tampered = bodyFor(f); tampered.locationSelection = { ...f.selection, sourceSha256: 'f'.repeat(64) };
  const missing = bodyFor(f); delete missing.locationSelection;
  for (const body of [{ ...bodyFor(f), baseArtifactId: other.base.id }, { ...bodyFor(f), key: 'other-place' },
    { ...bodyFor(f), baseArtifactId: f.rows.find(row => row.kind === filmPlaceStage.kind).id }, changed, tampered, missing]) {
    const before = await snapshot(f), result = await put(f, body);
    assert.ok(result.status >= 400 && result.status < 500, JSON.stringify(result)); assert.deepEqual(await snapshot(f), before);
  }
  assert.equal((await put(f, bodyFor(f))).status, 200);
  const after = await snapshot(f); assert.equal((await put(f, bodyFor(f))).status, 409); assert.deepEqual(await snapshot(f), after);
});

test('Film place creative drafts retain schema, source scene, palette, literal anchors and no-people findings', async t => {
  const f = await currentFixture(); noNetwork(t);
  const edit = content => ({ mode: 'draft', key: 'hall', baseArtifactId: f.base.id, content });
  for (const content of [{ ...f.base.content, id: 'another-place' }, { ...f.base.content, paletteGroupId: 'other-palette' },
    { ...f.base.content, allowedSceneIds: ['foreign-scene'] }, { ...f.base.content, furniture: ['absent furnishing'] }]) {
    const before = await snapshot(f), result = await put(f, edit(content));
    assert.ok(result.status >= 400 && result.status < 500, JSON.stringify(result)); assert.deepEqual(await snapshot(f), before);
  }
  const content = { ...f.base.content, paragraph: '  A concrete hall with a steel door and a ceiling lamp. A man waits.  ' };
  const result = await put(f, edit(content)); assert.equal(result.status, 200, JSON.stringify(result));
  assert.deepEqual(result.body.artifact.content, content);
  assert.ok(result.body.artifact.findings.some(row => row.code === 'PERSON' && row.severity === 'gate'));
  assert.equal(result.body.artifact.status, 'draft');
});

test('location metadata or actual image byte drift refuses selection and acceptance without changing accepted history', async t => {
  for (const mutate of [
    async f => locations.updateLocation(f.location.id, { description: 'Changed library description.' }),
    async f => saveOutputFile(f.selection.image.ref.subfolder, f.selection.image.ref.filename, Buffer.from('changed source bytes')),
  ]) {
    const f = await currentFixture(); noNetwork(t);
    const saved = await put(f, bodyFor(f)); assert.equal(saved.status, 200, JSON.stringify(saved));
    await mutate(f); const before = await snapshot(f);
    await assert.rejects(routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id }),
      error => error.status === 409 && /changed|bytes/.test(error.message));
    assert.deepEqual(await snapshot(f), before);
  }
});

test('explicit place acceptance writes the exact selected existing location and exposes its frozen bytes to still review', async t => {
  const f = await currentFixture(); noNetwork(t);
  const saved = await put(f, bodyFor(f)); assert.equal(saved.status, 200, JSON.stringify(saved));
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id });
  assert.equal(accepted.body.artifact.status, 'accepted'); assert.equal(accepted.body.projection.status, 'done', JSON.stringify(accepted));
  const project = await store.getProject(f.project.id), cards = project.storyboardBoard.casting.filter(row => row.kind === 'place');
  assert.equal(cards.length, 1); assert.equal(cards[0].officialId, f.location.id); assert.equal(cards[0].name, f.location.name);
  assert.equal(cards[0].description, f.location.description);
  assert.deepEqual(stillLocationOptions(project), [{ locationId: f.location.id, name: f.location.name, ...f.selection.image }]);
  assert.deepEqual(await readFilmLocationSelection(project, f.location.id), f.selection, 'freezing the same source does not invalidate the choice');
  const again = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id });
  assert.equal(again.body.projection.status, 'done'); assert.equal((await store.getProject(f.project.id)).storyboardBoard.casting.filter(row => row.kind === 'place').length, 1);
  const replacement = await saveOutputFile(`film-location-test/${f.location.id}`, 'later.png', Buffer.from('later library image'));
  await locations.updateLocation(f.location.id, { image: replacement });
  assert.deepEqual(await readFilmLocationSelection(await store.getProject(f.project.id), f.location.id), f.selection, 'an already frozen project source is not silently replaced');
});

/*
 * A PLACE ACCEPT SAYS WHAT IT WROTE (wave 2 PT5): its References card, its picture, and exactly the views the write froze,
 * read back from the project after the write. One kept file's bytes change after it was kept, so the write refuses that
 * view: the reply counts one, where a count read from the records (the preview's) would say two.
 */
async function writeImage(subfolder, filename, bytes) {
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, subfolder), { recursive: true });
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, subfolder, filename), bytes);
  return { filename, subfolder, type: 'output' };
}
async function keepCoverage(placeId, { kind, toward, picture, bytes }) {
  const sha = createHash('sha256').update(bytes).digest('hex'), location = await locations.getLocation(placeId);
  const runId = randomUUID(), view = { side: 'medium', closer: 'detail', reverse: 'alternate' }[kind], method = kind === 'reverse' ? 'draw' : 'edit';
  const ref = await writeImage(`location-library/${placeId}/angles`, `${view}-${runId}.png`, bytes);
  const createdAt = new Date().toISOString();
  const draw = { runId, kind, toward, from: kind === 'side' ? 'left' : null, view, method, prompt: 'Show the same place.', seed: 11, packageId: 'flux2-klein-base-4b-edit', revisionId: 'test-revision',
    width: 1344, height: 768, picture: method === 'edit' ? picture : null, wordsSha256: method === 'draw' ? 'f'.repeat(64) : null, createdAt };
  await locations.recordLocationAngleDraw(placeId, draw);
  assert.equal((await locations.recordLocationAnglePick(placeId, { runId, picked: true, sha256: sha, at: createdAt })).outcome, 'picked');
  const { createdAt: _drawn, ...made } = draw;
  const entry = { id: runId, kind, toward, from: draw.from, ref, artifactSha256: sha, byteLength: bytes.length, keptAt: createdAt,
    provenance: { schema: 'location-angle-keep-v1', ...made, artifactSha256: sha, byteLength: bytes.length, drawnAt: createdAt, keptAt: createdAt } };
  const result = await locations.applyLocationCoverage(placeId, { add: [entry], remove: [], expected: { image: location.image, description: location.description, worldLook: null } });
  assert.equal(result.added[runId], 'added');
  return { id: runId, ref };
}
test('a place accept says what it wrote: its References card, its picture, and exactly the views the write froze (wave 2 PT5)', async t => {
  const f = await currentFixture(); noNetwork(t);
  const picture = { sha256: f.selection.image.sha256, byteLength: f.selection.image.byteLength, imageRunId: null };
  await keepCoverage(f.location.id, { kind: 'side', toward: 'the steel door', picture, bytes: Buffer.from(`side ${f.location.id}\n`) });
  const reverse = await keepCoverage(f.location.id, { kind: 'reverse', toward: 'the hall', bytes: Buffer.from(`reverse ${f.location.id}\n`) });
  f.selection = await readFilmLocationSelection(await store.getProject(f.project.id), f.location.id);
  const saved = await put(f, bodyFor(f)); assert.equal(saved.status, 200, JSON.stringify(saved));
  await fs.writeFile(path.join(process.env.COMFY_OUTPUT_DIR, reverse.ref.subfolder, reverse.ref.filename), Buffer.from('changed since it was kept'));
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id });
  const name = f.location.name;
  assert.deepEqual(accepted.body.projection.writes, [`Added ${name} to this film's References.`, `Kept ${name}'s picture by its exact bytes.`,
    `Kept the 1 view kept for ${name} in earlier films; this film's stills can start from them.`]);
  assert.equal(((await store.getProject(f.project.id)).locationDescriptors[f.location.id].coverage ?? []).length, 1, 'what the reply says is what the project holds');
  assert.match(directorProjectionWords(accepted.body.projection), new RegExp(`^ Added .* Kept the 1 view kept for`));
  const again = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id });
  assert.deepEqual(again.body.projection.writes, [], 'accepting again writes nothing new, and says nothing');
});

test('a new imageless Canvas record remains a text-only proposal until the artist accepts it', async t => {
  const f = await currentFixture({ image: false }); noNetwork(t);
  assert.equal(f.selection.image, null);
  const saved = await put(f, bodyFor(f)); assert.equal(saved.status, 200, JSON.stringify(saved));
  assert.equal(((await store.getProject(f.project.id)).storyboardBoard.casting ?? []).length, 0);
  const accepted = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id });
  assert.equal(accepted.body.projection.status, 'done', JSON.stringify(accepted));
  const project = await store.getProject(f.project.id);
  assert.equal(project.storyboardBoard.casting[0].officialId, f.location.id); assert.equal(project.locationDescriptors[f.location.id].image ?? null, null);
  assert.deepEqual(stillLocationOptions(project), [], 'a name is not an image-qualified composition');
});

test('a Film place superseded during the existing writer await cannot commit its roster card or frozen image', async t => {
  const f = await currentFixture(); noNetwork(t);
  const saved = await put(f, bodyFor(f)); assert.equal(saved.status, 200, JSON.stringify(saved));
  const before = await store.getProject(f.project.id), original = fs.writeFile; let superseded = false;
  t.mock.method(fs, 'writeFile', async function(file, ...args) {
    const result = await original.call(this, file, ...args);
    if (!superseded && path.basename(String(file)).startsWith('.db.') && String(file).endsWith('.tmp')) {
      superseded = true;
      artifacts.planningTransaction(() => artifacts.insertPlanningArtifactInTransaction({
        projectId: f.project.id, kind: filmPlaceStage.kind, key: 'hall', schemaVersion: 1, passVersion: 'fixture-superseding',
        origin: 'artist-edit', inputs: saved.body.artifact.inputs, content: saved.body.artifact.content,
        metrics: saved.body.artifact.metrics,
      }, 'accepted', { decidedBy: 'fixture-artist' }));
    }
    return result;
  });
  const result = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-place', { artifactId: saved.body.artifact.id });
  assert.equal(superseded, true); assert.equal(result.body.projection.status, 'failed', JSON.stringify(result));
  assert.match(result.body.projection.error, /current|changed/);
  assert.deepEqual(await store.getProject(f.project.id), before, 'the temporary write is refused before rename');
  assert.equal(artifacts.getPlanningArtifact(saved.body.artifact.id).status, 'superseded', 'actual acceptance history is preserved');
});

test('existing explicit accepted place editing and accepted Film presence reuse their established owners', async t => {
  const f = await currentFixture(); noNetwork(t);
  const content = { ...f.base.content, paragraph: '  A concrete hall with a steel door and a ceiling lamp.  ' };
  const saved = await put(f, { key: 'hall', baseArtifactId: f.base.id, content });
  assert.equal(saved.status, 200, JSON.stringify(saved)); assert.equal(saved.body.artifact.status, 'accepted'); assert.equal(saved.body.artifact.locked, true);
  assert.deepEqual(saved.body.artifact.content, content);
  const presence = f.rows.find(row => row.kind === 'film.design.presence');
  const result = await routes.acceptPlanningStageArtifact(f.project.id, 'film-design-presence', { artifactId: presence.id });
  assert.equal(result.body.projection.status, 'done', JSON.stringify(result));
  const cards = (await store.getProject(f.project.id)).storyboardBoard.casting;
  assert.equal(cards.length, 1); assert.equal(cards[0].officialId, f.character.id); assert.equal(cards[0].name, f.character.name);
  assert.equal(cards[0].description, f.character.description, 'Presence form, scale and wardrobe are not copied over the library record');
});

/* Four Seasons take 5, 2026-11-21: Snowy Hill said "late afternoon" on a library picture described, and drawn, at evening. */
test('choosing a library location whose own words set another time of day records a PLACE-PICTURE-TIME gate on the draft', async t => {
  noNetwork(t);
  const evening = await currentFixture({ description: 'The evening sky rests over a concrete hall with a steel door.' });
  assert.equal(evening.base.content.timeOfDay, 'night');
  const result = await put(evening, bodyFor(evening));
  assert.equal(result.status, 200, JSON.stringify(result));
  const gate = result.body.artifact.findings.find(row => row.code === 'PLACE-PICTURE-TIME');
  assert.ok(gate, 'the saved draft carries the gate');
  assert.equal(gate.severity, 'gate'); assert.equal(gate.path, 'timeOfDay'); assert.equal(gate.match, 'night');
  assert.match(gate.message, /picture is set at dusk \(its description says "evening"\), but this place says "night"/);
  const timeless = await currentFixture();
  const plain = await put(timeless, bodyFor(timeless));
  assert.equal(plain.status, 200);
  assert.equal(plain.body.artifact.findings.some(row => row.code === 'PLACE-PICTURE-TIME'), false, 'words that never say when are not evidence of when');
});
