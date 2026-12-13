import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { fixture, accepted, store, characters, artifacts, sources } from './film-projection-writer-fixture.mjs';
import { saveFilmCastCarryForward } from '@/lib/projects/planning/film-cast-carry-forward-server';
import { filmLookStageDefinition } from '@/lib/projects/planning/stages/film-look';
import { parseFilmLookV1 } from '@/lib/projects/planning/film-look-types';
import { directorStorySourceSha } from '@/lib/projects/director-story-source';
import { planningJsonValue, planningSha } from '@/lib/projects/planning/staleness';
import { appendDirectorMessage } from '@/lib/projects/director';
import { identifyLocalArtifact } from '@/lib/projects/local-artifact-identity';
import { storyboardConceptSourceSnapshot, storyboardConceptSourceSha256 } from '@/lib/projects/storyboard-concept-contract';

// The existing isolated real store, real selected artifact hashing and real
// Film validators are used. These are synthetic fixture pixels, never renders.
/*
 * A REAL ADOPTION OF THE FIXTURE'S OWN WORDS (story-identity U2): the story's outline is the treatment the fixture's
 * Notes read, recorded as a Director proposal in the isolated ledger and adopted by the store's adoption owner, so the
 * phase binding names a real pinned draft and its content hash.
 */
async function adoptTheTreatment(project) {
  const content = { title: 'Exact Film', outline: project.treatment, characters: [], locations: [{ name: 'Hall', description: 'The hall with the steel door.' }] };
  const messageId = randomUUID(), contentSha = planningSha(planningJsonValue(content));
  await appendDirectorMessage(project.id, { role: 'assistant', shotId: null, shotLabel: null, text: content.outline, conversation: { kind: 'reply', source: 'advisor',
    story: { binding: { projectId: project.id, messageId, revision: 1, contentSha, sourceSha: directorStorySourceSha(project) }, content, roomPassId: null } } }, undefined, { id: messageId });
  const saved = await store.adoptProjectStoryIfCurrent(project.id, directorStorySourceSha(project), content,
    { proposalMessageId: messageId, contentSha, userMessageId: randomUUID(), requestId: randomUUID() });
  assert.equal(saved.outcome, 'saved');
  assert.equal(saved.project.treatment, project.treatment, 'the adoption keeps the words the Notes read');
  return { messageId, contentSha };
}
async function currentAssets({ mixedForms = false, mechanicalForms = false, adopted = false } = {}) {
  const f = await fixture({ source: true });
  await store.updateProject(f.project.id, { directorCastsLibrary: false });
  let project = await store.getProject(f.project.id);
  const story = adopted ? await adoptTheTreatment(project) : null;
  if (story) project = await store.getProject(project.id);
  const content = structuredClone(artifacts.currentAcceptedPlanningArtifact(project.id, 'film.look', '').content);
  for (const pitch of content.pitches) {
    pitch.cast = [{ needs: 'a new man for this story', why: '  The watcher performs the recorded source action.  ' }];
    if (mixedForms || mechanicalForms) {
      pitch.castForm = mechanicalForms ? 'human' : 'light-being';
      pitch.cast = [{ needs: 'a new light guide', why: '  The guide performs the recorded source action.  ' }, { needs: 'a new human watcher', why: '  The watcher performs the recorded source action.  ' }];
    }
    pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, presence: 'anonymous', characterId: null }));
    pitch.keyFrames[0].words = '  A man stands beside the closed steel door.\r\n';
  }
  content.chosen = 'A';
  const parsed = parseFilmLookV1(content); assert.equal(parsed.ok, true, parsed.error);
  const inputs = await filmLookStageDefinition.inputs(project, '');
  const base = accepted(project.id, 'film.look', '', parsed.value, inputs);
  const forms = mechanicalForms ? [{ embodiment: 'human', form: 'a woman in weathered gear', pronoun: 'she' }, { embodiment: 'other', form: 'a small mechanical body with rotating gears', pronoun: 'it' }]
    : mixedForms ? [{ embodiment: 'light-being', form: 'a shifting light form', pronoun: 'she' }, { embodiment: 'human', form: 'a man', pronoun: 'he' }] : [{ embodiment: 'human', form: 'a man', pronoun: 'he' }];
  const board = await store.setStoryboardCasting(project.id, forms.map((form, index) => ({ kind: 'character', name: `New watcher ${index} ${randomUUID()}`, role: 'watcher', description: form.form, picture: form.form })), 'Fixture explicit new-cast phase.');
  const card = board.casting[0], made = [], links = [];
  project = await store.getProject(project.id);
  const libraryBefore = await sources.planningCastLibrary(), castableBefore = await sources.planningCastableLibrary(project);
  for (const [index, currentCard] of board.casting.entries()) {
  const ensured = await store.ensureStoryboardCastingProof(project.id, currentCard.id, { tags: 'photographic', filmLook: 'Soft amber light', world: 'A concrete hall.' });
  const concept = ensured.board.concepts.find(row => row.id === ensured.conceptId);
  const sourceSha = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(project.id, concept));
  const runId = randomUUID();
  assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, runId, sourceSha)).outcome, 'claimed');
  assert.equal((await store.adoptStoryboardConceptRender(project.id, concept.id, runId, sourceSha, { ref: f.sourceRef, width: 1, height: 1 })).outcome, 'adopted');
  const character = await characters.createCharacter({ name: currentCard.name, description: '' });
  await characters.updateCharacter(character.id, { castForm: forms[index] });
  await characters.replaceManagedCharacterReference(character.id, { view: 'headshot', ref: f.sourceRef, expectedCurrent: null });
  await characters.selectCharacterSourceArtifact(character.id, { view: 'headshot', expectedRef: f.sourceRef, expectedSourceSha256: null });
  assert.ok(await store.markStoryboardCastingCardOfficial(project.id, currentCard.id, character.id));
  made.push(character);
  const identity = await identifyLocalArtifact(f.sourceRef);
  links.push({ cardId: currentCard.id, officialId: character.id, needIndex: index, conceptId: concept.id, sourceArtifactSha256: identity.sha256, decisionMessageId: `fixture-explicit-artist-pick-${index}` });
  }
  project = await store.getProject(project.id);
  const style = artifacts.currentAcceptedPlanningArtifact(project.id, 'film.design.style', '');
  const binding = { projectId: project.id, storyMessageId: story?.messageId ?? 'fixture-reviewed-story', storyContentSha: story?.contentSha ?? '1'.repeat(64), sourceSha: directorStorySourceSha(project),
    lookArtifactId: base.id, lookContentSha: base.contentSha, lookInputsSha: base.inputsSha,
    styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
  return { ...f, project, base, character: made[0], newCharacters: made, forms, card, input: { projectId: project.id, phaseId: `phase-${randomUUID()}`, binding, libraryBefore, castableBefore, links } };
}

test('qualified new identities produce only an unaccepted cast-link draft with all creative bytes and the accepted direction preserved', async t => {
  const f = await currentAssets(), beforeProject = await store.getProject(f.project.id), beforeBase = artifacts.getPlanningArtifact(f.base.id);
  const calls = []; t.mock.method(globalThis, 'fetch', async input => { calls.push(String(input)); throw new Error('No model, renderer or service may be called.'); });
  const draft = await saveFilmCastCarryForward(f.input);
  assert.equal(draft.status, 'draft'); assert.equal(draft.locked, false); assert.equal(draft.origin, 'artist-edit'); assert.equal(draft.content.chosen, null);
  const expected = structuredClone(beforeBase.content); expected.chosen = null;
  expected.pitches[0].cast[0] = { characterId: f.character.id, form: 'a man', why: expected.pitches[0].cast[0].why };
  assert.deepEqual(draft.content, expected, 'only explicit identity links and the reviewable choice changed');
  assert.deepEqual(artifacts.currentAcceptedPlanningArtifact(f.project.id, 'film.look', ''), beforeBase);
  assert.deepEqual(artifacts.getPlanningArtifact(f.base.id), beforeBase);
  assert.deepEqual(await store.getProject(f.project.id), beforeProject, 'no projection, Board update, Shot creation or acceptance');
  assert.notEqual(draft.inputs['source.cast:'], f.base.inputs['source.cast:']);
  assert.notEqual(draft.inputs['source.castable:'], f.base.inputs['source.castable:']);
  assert.equal((await saveFilmCastCarryForward(f.input)).id, draft.id, 'reconnect/replay does not append another draft');
  assert.deepEqual(calls, []);
});

/*
 * THE CAST LINK FOLLOWS THE ADOPTED STORY, NOT ITS SETTINGS (story-identity U2, 2026-11-23). A phase binding recorded
 * before a length or name change still links its new cast; a cast-policy change or changed story words still refuse.
 * Each change goes through the PATCH owner, on a phase bound to a real adoption.
 */
test('a length or name change keeps the cast link of the adopted story; a cast-policy or story change refuses it', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    if (new URL(String(url)).pathname === '/queue') return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error('No model, renderer or service may be called.');
  });
  const { applyProjectEdit } = await import('@/lib/projects/project-edit-server');
  for (const [label, patch] of [['length', { targetDurationSeconds: 12 }], ['name', { name: `Renamed ${randomUUID()}` }]]) {
    const f = await currentAssets({ adopted: true });
    await applyProjectEdit(f.project.id, patch);
    assert.notEqual(directorStorySourceSha(await store.getProject(f.project.id)), f.input.binding.sourceSha, `${label}: the whole story source moved`);
    const draft = await saveFilmCastCarryForward(f.input);
    assert.equal(draft.status, 'draft', `${label}: the reviewed cast is linked`);
    assert.equal(draft.content.pitches[0].cast[0].characterId, f.character.id);
  }
  for (const [label, patch] of [['cast policy', { castPolicy: 'single' }], ['story words', { treatment: 'A different story the artist typed.' }]]) {
    const f = await currentAssets({ adopted: true }), before = artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', '');
    await applyProjectEdit(f.project.id, patch);
    await assert.rejects(saveFilmCastCarryForward(f.input), /The adopted story changed before linking its new cast\./, label);
    assert.deepEqual(artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', ''), before, `${label}: nothing was written`);
  }
});

test('the cast-link owner refuses unrelated library drift and incomplete or wrong reviewed identity links without altering history', async () => {
  const f = await currentAssets(), before = artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', '');
  await assert.rejects(saveFilmCastCarryForward({ ...f.input, links: [] }), /every need/);
  await assert.rejects(saveFilmCastCarryForward({ ...f.input, links: [{ ...f.input.links[0], sourceArtifactSha256: 'f'.repeat(64) }] }), /Source Artifact/);
  await characters.updateCharacter(f.material.presence.people[0].characterId, { name: `Unrelated changed actor ${randomUUID()}` });
  await assert.rejects(saveFilmCastCarryForward(f.input), /Other casting sources changed/);
  assert.deepEqual(artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', ''), before);
  assert.equal(planningSha(artifacts.getPlanningArtifact(f.base.id).content), f.base.contentSha);
});
test('mixed photographic source forms carry forward through the real draft owner without rewriting either source identity', async () => {
  const f = await currentAssets({ mixedForms: true }), before = artifacts.getPlanningArtifact(f.base.id), beforeProject = await store.getProject(f.project.id);
  const sourceForms = await Promise.all(f.newCharacters.map(async row => (await characters.getCharacter(row.id)).castForm));
  const draft = await saveFilmCastCarryForward(f.input);
  const expected = structuredClone(before.content); expected.chosen = null;
  for (const [index, row] of f.newCharacters.entries()) expected.pitches[0].cast[index] = { characterId: row.id, form: f.forms[index].form, why: expected.pitches[0].cast[index].why };
  assert.equal(draft.status, 'draft'); assert.equal(draft.content.chosen, null); assert.deepEqual(draft.content, expected);
  assert.deepEqual(await Promise.all(f.newCharacters.map(async row => (await characters.getCharacter(row.id)).castForm)), sourceForms);
  assert.deepEqual(artifacts.getPlanningArtifact(f.base.id), before); assert.deepEqual(await store.getProject(f.project.id), beforeProject);
  assert.equal((await saveFilmCastCarryForward(f.input)).id, draft.id);
});


test('the real new-asset lifecycle retains stale source history and advances an explicitly accepted cast-link direction only to current Film style review', async t => {
  const { filmStyleStage } = await import('@/lib/projects/planning/stages/film-design');
  const { projectFilmStyle } = await import('@/lib/projects/planning/film-style-projection-server');
  const { executeDirectorAssetCommand, readDirectorAssets, directorAssetCardSha } = await import('@/lib/director/asset-development-server');
  const { appendDirectorMessage } = await import('@/lib/projects/director');
  const { castingCandidateConcepts, pickCastingCandidate } = await import('@/lib/projects/casting-design-server');
  const { createStoryboardCastingOfficial } = await import('@/lib/projects/casting-official-server');
  const routes = await import('@/lib/projects/planning/planning-route-server');
  const { projectDirectorConversation, executeDirectorPlanningCommand } = await import('@/lib/director/project-conversation-server');
  const network = [];
  t.mock.method(globalThis, 'fetch', async input => { network.push(String(input)); throw new Error('Lifecycle diagnostic cannot contact models, GPU or production services.'); });
  const f = await fixture({ source: true });
  await store.updateProject(f.project.id, { directorCastsLibrary: false });
  let project = await store.getProject(f.project.id);
  const content = structuredClone(artifacts.currentAcceptedPlanningArtifact(project.id, 'film.look', '').content);
  for (const pitch of content.pitches) {
    pitch.cast = [{ needs: 'a new human watcher', why: 'The watcher performs the recorded source action.' }];
    pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, presence: 'anonymous', characterId: null }));
  }
  content.chosen = 'A';
  const look = accepted(project.id, 'film.look', '', content, await filmLookStageDefinition.inputs(project, ''));
  const style = accepted(project.id, 'film.design.style', '', f.material.style, await filmStyleStage.inputs(project, ''));
  await projectFilmStyle({ projectId: project.id, artifact: style, confirm: [] });
  project = await store.getProject(project.id);
  const table = async () => (await routes.readPlanningStageTable(project.id)).body.stages;
  const state = rows => Object.fromEntries(rows.filter(row => ['film-look', 'film-design-style', 'film-design-presence', 'film-design-place'].includes(row.stage))
    .map(row => [row.stage, row.keys.map(key => ({ key: key.key, status: key.status, stale: key.stale, reasons: key.staleReasons.map(reason => reason.input), missing: key.missingInputs }))]));
  const initial = await table();
  for (const name of ['film-look', 'film-design-style']) assert.equal(initial.find(row => row.stage === name).keys[0].stale, false);
  const storyContent = { title: 'An isolated new watcher', outline: project.treatment,
    characters: [{ name: `Watcher ${randomUUID().slice(0, 8)}`, role: 'watcher', design: 'A man in a worn coat.' }],
    locations: [{ name: `Hall ${randomUUID().slice(0, 8)}`, description: 'A concrete hall with a closed steel door.' }] };
  // Only the story proposal read is supplied: every phase, image choice, Canvas
  // identity, form/role link, planning row, stage read and decision below is real.
  const story = { binding: { projectId: project.id, messageId: `fixture-story-${randomUUID()}`, revision: 1, contentSha: planningSha(storyContent), sourceSha: directorStorySourceSha(project) }, content: storyContent };
  const binding = { projectId: project.id, storyMessageId: story.binding.messageId, storyContentSha: story.binding.contentSha, sourceSha: directorStorySourceSha(project),
    lookArtifactId: look.id, lookContentSha: look.contentSha, lookInputsSha: look.inputsSha, styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
  const overrides = { story: async () => story, admit: async () => assert.fail('No GPU admission'), wake: async () => assert.fail('No GPU wake') };
  const execute = async command => {
    const turn = await appendDirectorMessage(project.id, { role: 'user', text: `Isolated artist action: ${command.kind}` });
    return executeDirectorAssetCommand({ projectId: project.id, requestId: turn.id, userMessageId: turn.id, command }, overrides);
  };
  const sourceBefore = directorStorySourceSha(project), originalLook = structuredClone(look), originalStyle = structuredClone(style);
  await execute({ kind: 'prepare-assets', binding });
  let reading = await readDirectorAssets(project.id, overrides);
  assert.equal(reading.error, null); assert.equal(reading.cards.length, 2); assert.deepEqual(reading.authorizations, []);
  const officialIds = [], imageIdentities = [];
  for (const row of reading.cards) {
    const candidates = await castingCandidateConcepts(project.id, row.cardId, { engine: 'z-image-turbo' });
    const concept = candidates.board.concepts.find(candidate => candidate.id === candidates.conceptIds[0]);
    const sourceSha = storyboardConceptSourceSha256(storyboardConceptSourceSnapshot(project.id, concept)), runId = randomUUID();
    assert.equal((await store.claimStoryboardConceptRender(project.id, concept.id, runId, sourceSha)).outcome, 'claimed');
    assert.equal((await store.adoptStoryboardConceptRender(project.id, concept.id, runId, sourceSha, { ref: f.sourceRef, width: 1, height: 1 })).outcome, 'adopted');
    await pickCastingCandidate(project.id, row.cardId, concept.id);
    const result = await createStoryboardCastingOfficial({ projectId: project.id, cardId: row.cardId });
    assert.equal(result.outcome, 'created'); officialIds.push(result.officialId);
    imageIdentities.push(await identifyLocalArtifact(f.sourceRef));
  }
  const adopted = await table();
  for (const name of ['film-look', 'film-design-style']) {
    const key = adopted.find(row => row.stage === name).keys[0];
    assert.equal(key.stale, true);
    assert.deepEqual(key.staleReasons.map(reason => reason.input).sort(), ['source.cast:', 'source.castable:']);
  }
  reading = await readDirectorAssets(project.id, overrides);
  assert.equal(reading.error, null); assert.equal(reading.cards[0].castLinked, false);
  assert.equal((await characters.getCharacter(officialIds[0])).castForm ?? null, null, 'image adoption cannot invent a reviewed form');
  for (const [index, row] of reading.cards.entries()) {
    const card = (await store.getProject(project.id)).storyboardBoard.casting.find(card => card.id === row.cardId);
    await execute({ kind: 'make-asset-official', binding, cardId: row.cardId, cardSha: directorAssetCardSha(card), conceptId: card.proofConceptId,
      artSha256: imageIdentities[index].sha256, ...(row.kind === 'character' ? { castForm: { embodiment: 'human', form: 'a man', pronoun: 'he' }, pitchNeedIndex: 0 } : {}) });
  }
  reading = await readDirectorAssets(project.id, overrides);
  assert.equal(reading.error, null); assert.equal(reading.cards[0].castLinked, true);
  const linked = await execute({ kind: 'carry-forward-asset-cast', binding }), draft = artifacts.getPlanningArtifact(linked.artifactId);
  assert.equal(draft.status, 'draft'); assert.equal(draft.content.chosen, null);
  assert.deepEqual(artifacts.getPlanningArtifact(look.id), originalLook);
  assert.deepEqual(artifacts.getPlanningArtifact(style.id), originalStyle);
  const stageRows = await table(), versions = (await Promise.all(stageRows.filter(row => row.stage.startsWith('film-') && row.applicable !== false)
    .flatMap(row => row.keys.map(key => routes.readPlanningStage(project.id, row.stage, key.key))))).flatMap(result => result.body.versions);
  project = await store.getProject(project.id);
  const snapshot = projectDirectorConversation({ project, messages: [], stages: stageRows, artifacts: versions });
  assert.equal(snapshot.question.binding.artifactId, draft.id); assert.equal(snapshot.question.blocked, false);
  const queues = [];
  const decision = await executeDirectorPlanningCommand(project.id, snapshot, { kind: 'choose-pitch', binding: snapshot.question.binding, choice: 'A', continueTextPlanning: true }, {
    correct: async (...args) => { queues.push(args); return { body: { planningJobId: 'isolated-next-style-boundary' } }; },
  });
  assert.deepEqual(queues, [[project.id, 'film-design-style', { key: '', note: null, fresh: true }]]);
  assert.deepEqual(decision.continuation, { status: 'queued', stage: 'film-design-style', key: '', planningJobId: 'isolated-next-style-boundary' });
  const final = await table(), currentLook = artifacts.currentAcceptedPlanningArtifact(project.id, 'film.look', '');
  assert.equal(final.find(row => row.stage === 'film-look').keys[0].stale, false);
  assert.equal(final.find(row => row.stage === 'film-design-style').keys[0].stale, true, 'old Style remains honestly stale until its separate refreshed proposal and artist gate');
  assert.equal(currentLook.content.chosen, 'A'); assert.equal(currentLook.content.pitches[0].cast[0].characterId, officialIds[0]);
  assert.deepEqual(artifacts.getPlanningArtifact(look.id).content, originalLook.content);
  assert.deepEqual(artifacts.getPlanningArtifact(style.id), originalStyle);
  project = await store.getProject(project.id);
  assert.equal(directorStorySourceSha(project), sourceBefore);
  assert.deepEqual(project.storyboardBoard.casting.map(row => row.officialId), officialIds);
  const source = (await import('@/lib/projects/character-source')).resolveCharacterSource(await characters.getCharacter(officialIds[0]));
  assert.equal(source.status, 'selected');
  assert.deepEqual(await identifyLocalArtifact(source.artifact.ref), imageIdentities[0]);
  const location = await (await import('@/lib/projects/location-store')).getLocation(officialIds[1]);
  assert.deepEqual(await identifyLocalArtifact(location.image), imageIdentities[1]);
  const finalAssets = await readDirectorAssets(project.id, overrides);
  const finalVersions = (await Promise.all(final.filter(row => row.stage.startsWith('film-') && row.applicable !== false)
    .flatMap(row => row.keys.map(key => routes.readPlanningStage(project.id, row.stage, key.key))))).flatMap(result => result.body.versions);
  const finalSnapshot = projectDirectorConversation({ project, messages: [], stages: final, artifacts: finalVersions, assets: finalAssets });
  assert.deepEqual(finalAssets.authorizations, []); assert.deepEqual(network, []);
  t.diagnostic(JSON.stringify({ postChoiceAssets: { error: finalAssets.error, nextStep: finalSnapshot.state.assets?.nextStep, question: finalSnapshot.question, summary: finalSnapshot.summary }, initial: state(initial), afterAdoption: state(adopted), afterCastReview: state(stageRows), final: state(final), continuation: decision.continuation }));
  assert.match(finalSnapshot.state.assets.nextStep, /style/i, 'completed cast-link review must explain the next separate Style proposal');
  assert.doesNotMatch(finalSnapshot.state.assets.nextStep, /handoff is blocked|confirm.*form|prepare.*cast draft/i, 'a completed qualified phase cannot pin its obsolete source-binding refusal as the current next step');
  assert.deepEqual(finalSnapshot.state.assets.completedHandoff, { artifactId: currentLook.id, version: currentLook.version });
  assert.equal(finalSnapshot.state.assets.error, finalAssets.error, 'the original phase refusal remains historical evidence, not cleared authority');
  for (const change of [
    { assets: { ...finalAssets, carryForwardArtifactId: randomUUID() } },
    { artifacts: finalVersions.map(row => row.id === currentLook.id ? { ...row, stale: true } : row) },
  ]) {
    const refused = projectDirectorConversation({ project, messages: [], stages: final, artifacts: finalVersions, assets: finalAssets, ...change });
    assert.equal(refused.state.assets.completedHandoff, undefined, 'foreign or stale direction cannot claim completed handoff');
  }
});


test('the real cast carry-forward owner retains an explicitly reviewed mechanical other source in photographic Film design', async () => {
  const f = await currentAssets({ mechanicalForms: true });
  const before = artifacts.getPlanningArtifact(f.base.id), beforeProject = await store.getProject(f.project.id);
  const beforeCharacters = await Promise.all(f.newCharacters.map(row => characters.getCharacter(row.id)));
  const draft = await saveFilmCastCarryForward(f.input);
  const expected = structuredClone(before.content); expected.chosen = null;
  for (const [index, row] of f.newCharacters.entries()) expected.pitches[0].cast[index] = { characterId: row.id, form: f.forms[index].form, why: expected.pitches[0].cast[index].why };
  assert.equal(draft.status, 'draft'); assert.deepEqual(draft.content, expected);
  assert.equal(draft.content.pitches[0].castForm, 'human');
  assert.deepEqual(await Promise.all(f.newCharacters.map(row => characters.getCharacter(row.id))), beforeCharacters);
  assert.deepEqual(artifacts.getPlanningArtifact(f.base.id), before); assert.deepEqual(await store.getProject(f.project.id), beforeProject);
  assert.equal((await saveFilmCastCarryForward(f.input)).id, draft.id);
  await assert.rejects(saveFilmCastCarryForward({ ...f.input, links: [{ ...f.input.links[0], sourceArtifactSha256: 'f'.repeat(64) }, f.input.links[1]] }), /Source Artifact/);
});

test('a drawn variant made for this film carries forward with the library off: castable as this piece\'s own, and checked against the candidate its record names', async () => {
  const f = await fixture({ source: true });
  await store.updateProject(f.project.id, { directorCastsLibrary: false });
  let project = await store.getProject(f.project.id);
  const content = structuredClone(artifacts.currentAcceptedPlanningArtifact(project.id, 'film.look', '').content);
  for (const pitch of content.pitches) {
    pitch.medium = { family: 'drawn', phrase: 'Cel Animation, Glow Cel, Limited Palette' }; pitch.castForm = 'drawn';
    pitch.cast = [{ needs: 'a drawn version of the actor', why: 'The library holds him only as a photograph.' }];
    pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, presence: 'anonymous', characterId: null }));
  }
  content.chosen = 'A';
  const parsed = parseFilmLookV1(content); assert.equal(parsed.ok, true, parsed.error);
  const base = accepted(project.id, 'film.look', '', parsed.value, await filmLookStageDefinition.inputs(project, ''));
  const libraryBefore = await sources.planningCastLibrary(), castableBefore = await sources.planningCastableLibrary(project);
  const identity = await identifyLocalArtifact(f.sourceRef), labRunId = randomUUID();
  const variant = await characters.createCharacter({ name: `${f.character.name} (drawn)`, description: '', derivedFrom: { version: 1, characterId: f.character.id, name: f.character.name,
    reference: { view: 'headshot', sha256: identity.sha256 }, medium: 'Cel Animation, Glow Cel, Limited Palette', family: 'drawn', projectId: project.id, labRunId, artifactSha256: identity.sha256, createdAt: '2026-11-16T12:00:00.000Z' } });
  await characters.updateCharacter(variant.id, { castForm: { embodiment: 'drawn', form: 'a man', pronoun: 'he' } });
  await characters.replaceManagedCharacterReference(variant.id, { view: 'front', ref: f.sourceRef, expectedCurrent: null });
  await characters.selectCharacterSourceArtifact(variant.id, { view: 'front', expectedRef: f.sourceRef, expectedSourceSha256: null });
  project = await store.getProject(project.id);
  const castable = await sources.planningCastableLibrary(project);
  assert.ok(castable.characters.some(row => row.id === variant.id), 'made for this piece, so castable with the library off');
  assert.ok(!castable.characters.some(row => 'pieceOf' in row), 'the passes never read which piece a variant was made for');
  const style = artifacts.currentAcceptedPlanningArtifact(project.id, 'film.design.style', '');
  const binding = { projectId: project.id, storyMessageId: 'fixture-reviewed-story', storyContentSha: '1'.repeat(64), sourceSha: directorStorySourceSha(project),
    lookArtifactId: base.id, lookContentSha: base.contentSha, lookInputsSha: base.inputsSha, styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
  const link = { cardId: 'director-asset-variant-1', officialId: variant.id, needIndex: 0, conceptId: labRunId, sourceArtifactSha256: identity.sha256, decisionMessageId: 'artist-pick', variantOf: f.character.id };
  const input = { projectId: project.id, phaseId: `phase-${randomUUID()}`, binding, libraryBefore, castableBefore, links: [link] };
  await assert.rejects(saveFilmCastCarryForward({ ...input, links: [{ ...link, conceptId: randomUUID() }] }), /drawn character no longer matches/);
  await assert.rejects(saveFilmCastCarryForward({ ...input, links: [{ ...link, variantOf: `${f.character.id}-other` }] }), /drawn character no longer matches/);
  const draft = await saveFilmCastCarryForward(input);
  assert.equal(draft.status, 'draft'); assert.equal(draft.content.chosen, null);
  assert.deepEqual(draft.content.pitches[0].cast, [{ characterId: variant.id, form: 'a man', why: 'The library holds him only as a photograph.' }]);
  assert.deepEqual(draft.metrics.castLinks, [link]);
});
