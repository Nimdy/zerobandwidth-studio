import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { mkProject } from './helpers.mjs';
import { filmLookFixture, filmStyleFixture } from './film-design-fixture.mjs';
import { planningSha } from '@/lib/projects/planning/staleness';
import { planningCastDigest, planningCastableDigest, planningDigestSha } from '@/lib/projects/planning/sources';
import { directorStorySourceSha } from '@/lib/projects/director-story-source';
import { storyboardConceptSourceSnapshot, storyboardConceptSourceSha256 } from '@/lib/projects/storyboard-concept-contract';
import { executeDirectorAssetCommand, advanceDirectorAssetAuthorizations, readDirectorAssets, directorAssetCardSha, parseDirectorAssetCommand, typedDirectorAssetCommand, extendDirectorAssetBudget } from '@/lib/director/asset-development-server';
import { appendDirectorMessage } from '@/lib/projects/director';
import { productionCastFindings, MEDIUM_CASTS } from '@/lib/projects/planning/look-types';
import { composeCastingCandidateDirection } from '@/lib/projects/casting-design';
import { FILM_CAST_POLICY_REF, filmCastPolicySource, filmCastPolicySourceSha256 } from '@/lib/projects/planning/film-visual';
import { randomUUID } from 'node:crypto';

const clone = value => structuredClone(value), stamp = '2026-10-17T12:00:00.000Z';
function fixture({ mixedForms = false, namedDesigns = false, mechanicalForms = false, castPolicyInput = false } = {}) {
  const content = { title: 'The Night Delivery', outline: 'Two couriers carry a sealed case from a roof garden to a tram depot.',
    characters: [{ name: 'Mira', role: 'courier', design: 'A woman with a silver raincoat and a canvas satchel.' }, { name: 'Tomas', role: 'courier', design: 'A man in a rust jacket carrying a narrow brass case.' }],
    locations: [{ name: 'Roof Garden', description: 'A roof garden with wet stone paths and low glass shelters.' }, { name: 'Tram Depot', description: 'An empty tram depot with copper rails and hanging work lamps.' }] };
  if (mixedForms) {
    content.outline = 'A light guide helps a human courier carry a case from the roof garden to the tram depot.';
    content.characters[0] = { name: 'Mira', role: 'light guide', design: 'A pale blue and silver light form.', castForm: { embodiment: 'light-being', form: 'a shifting light form', pronoun: 'she' } };
    content.characters[1].castForm = { embodiment: 'human', form: 'a human courier', pronoun: 'he' };
  }
  if (mechanicalForms) {
    content.title = 'A Light for the Tide';
    content.outline = 'Elira and Morn carry a beacon light from the outer landing into the lantern room.';
    content.characters = [{ name: 'Elira', role: 'beacon keeper', design: 'A visibly human adult in weathered gear.', castForm: { embodiment: 'human', form: 'a woman in weathered gear', pronoun: 'she' } },
      { name: 'Morn', role: 'mechanical companion', design: 'A small solid mechanical creature.', castForm: { embodiment: 'other', form: 'a small mechanical body with rotating gears', pronoun: 'it' } }];
    content.locations = [{ name: 'Outer Landing', description: 'A coastal beacon landing leading into the lantern room.' }, { name: 'Lantern Room', description: 'The enclosed beacon room above the coastal landing.' }];
  }
  if (namedDesigns) {
    content.characters[0].design = 'Mira wears a silver raincoat and carries the case from Roof Garden toward Tram Depot with Tomas.';
    content.characters[1].design = 'Tomas wears a rust jacket and follows Mira from Roof Garden toward Tram Depot.';
    content.locations[0].description = 'Roof Garden sits above Tram Depot, with wet stone paths and low glass shelters.';
    content.locations[1].description = 'Tram Depot is below Roof Garden, with copper rails and hanging work lamps.';
  }
  const project = { ...mkProject([]), id: 'new-asset-project', name: content.title, kind: 'visual', castPolicy: 'ensemble', targetDurationSeconds: 120,
    treatment: content.outline, directorCastsLibrary: false, storyboardBoard: { panels: [], concepts: [], casting: [], styleContract: { tags: 'photographic', filmLook: 'soft amber', world: 'A rain-soaked city.' } } };
  const story = { binding: { projectId: project.id, messageId: 'story-proposal', revision: 1, contentSha: planningSha(content), sourceSha: directorStorySourceSha(project) }, content };
  const characters = new Map(), locations = new Map(), phases = new Map(), grants = new Map(), picks = [], jobs = new Map();
  const library = () => planningCastDigest([...characters.values()]);
  const castable = () => planningCastableDigest(project, library());
  const lookContent = filmLookFixture();
  for (const pitch of lookContent.pitches) {
    pitch.cast = [{ needs: 'a woman courier', why: 'She carries the message.' }, { needs: 'a man courier', why: 'He carries the case.' }];
    if (mixedForms) {
      pitch.castForm = 'light-being';
      pitch.cast = [{ needs: 'the new light guide', why: 'She guides the courier.' }, { needs: 'the new human courier', why: 'He carries the case.' }];
    }
    if (mechanicalForms) {
      pitch.castForm = 'human';
      pitch.cast = [{ needs: 'Elira', why: 'She restores the beacon.' }, { needs: 'Morn', why: 'It carries the light.' }];
    }
    pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, presence: 'anonymous', characterId: null }));
  }
  lookContent.chosen = 'A';
  const inputs = { 'source.cast:': planningDigestSha(library()), 'source.castable:': planningDigestSha(castable()), 'source.film-words:': '1'.repeat(64),
    // A look as film-look records it: with the cast policy it read (story-identity U2 binds a phase's story identity to it).
    ...(castPolicyInput ? { [FILM_CAST_POLICY_REF]: filmCastPolicySourceSha256(filmCastPolicySource(project)) } : {}) };
  const artifact = (id, kind, content, inputs) => ({ id, projectId: project.id, kind, key: '', version: 1, schemaVersion: 1, status: 'accepted',
    inputs, inputsSha: planningSha(inputs), content, contentSha: planningSha(content), findings: [], metrics: {}, origin: 'brain', passVersion: 'test' });
  const look = artifact('accepted-look', 'film.look', lookContent, inputs);
  const style = artifact('accepted-style', 'film.design.style', filmStyleFixture(), { ...inputs, 'film.look:': look.contentSha });
  const binding = { projectId: project.id, storyMessageId: story.binding.messageId, storyContentSha: story.binding.contentSha, sourceSha: directorStorySourceSha(project),
    lookArtifactId: look.id, lookContentSha: look.contentSha, lookInputsSha: look.inputsSha, styleArtifactId: style.id, styleContentSha: style.contentSha, styleInputsSha: style.inputsSha };
  const counts = { admissions: [], kills: [], candidatePreparations: 0, official: 0, carry: 0, wakes: 0 };
  let hasActor = true, nextRequest = 0;
  const save = (map, key, value, before) => {
    if (before ? JSON.stringify(map.get(key)) !== JSON.stringify(before) : map.has(key)) return false;
    map.set(key, clone(value)); return true;
  };
  const deps = {
    project: async id => id === project.id ? project : null,
    artifact: id => [look, style].find(row => row.id === id) ?? null,
    accepted: (_p, kind) => kind === 'film.look' ? look : kind === 'film.design.style' ? style : null,
    story: async () => story, library: async () => library(), castable: async () => castable(),
    inputs: async () => new Map([...Object.entries(inputs), ['source.cast:', planningDigestSha(library())], ['source.castable:', planningDigestSha(castable())], ['film.look:', look.contentSha]]),
    phases: p => [...phases.values()].filter(row => !p || row.projectId === p).map(clone),
    grants: p => [...grants.values()].filter(row => !p || row.projectId === p).map(clone),
    savePhase: (value, before) => save(phases, value.phaseId, value, before), saveGrant: (value, before) => save(grants, value.authorizationId, value, before),
    authorized: () => hasActor,
    setCards: async (_p, rows) => {
      project.storyboardBoard.casting = rows.map((row, index) => ({ ...row, id: `card-${index}`, status: 'proposed', officialId: null, proofConceptId: null, createdAt: stamp, updatedAt: stamp }));
      return project.storyboardBoard;
    },
    candidates: async (_p, cardId, request) => {
      counts.candidatePreparations++;
      const card = project.storyboardBoard.casting.find(row => row.id === cardId);
      const concepts = Array.from({ length: 3 }, (_, index) => ({ id: `${cardId}-candidate-${index}`, title: `Candidate ${index + 1}`, tags: ['photographic'], target: ['a courier'],
        design: `${card.description} ${index}`, style: ['soft amber'], engine: request.engine ?? 'z-image-turbo', seed: index + 1, art: null, artRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp }));
      card.candidateConceptIds ??= concepts.map(row => row.id);
      for (const concept of concepts) if (!project.storyboardBoard.concepts.some(row => row.id === concept.id)) project.storyboardBoard.concepts.push(concept);
      return { board: project.storyboardBoard, conceptIds: card.candidateConceptIds, toDraw: card.candidateConceptIds, engine: request.engine ?? 'z-image-turbo' };
    },
    pick: async (_p, cardId, conceptId) => { const card = project.storyboardBoard.casting.find(row => row.id === cardId); card.proofConceptId = conceptId; card.updatedAt = '2026-10-17T12:00:01.000Z'; return { board: project.storyboardBoard }; },
    official: async ({ cardId }) => {
      counts.official++; const card = project.storyboardBoard.casting.find(row => row.id === cardId), concept = project.storyboardBoard.concepts.find(row => row.id === card.proofConceptId);
      const officialId = `new-${cardId}`; card.officialId = officialId; card.status = 'kept';
      if (card.kind === 'character') characters.set(officialId, { id: officialId, name: card.name, castForm: null, sourceArtifact: { artifactId: `sha256:${'a'.repeat(64)}`, artifactSha256: 'a'.repeat(64), byteLength: 123,
        ref: concept.art.ref, selectedFrom: { kind: 'managed-view', view: 'headshot' }, selectedAt: stamp } });
      else locations.set(officialId, { id: officialId, name: card.name, image: concept.art.ref });
      return { outcome: 'created', officialId, kind: card.kind, name: card.name };
    },
    character: async id => characters.get(id) ?? null, location: async id => locations.get(id) ?? null,
    updateCharacter: async (id, patch) => { Object.assign(characters.get(id), patch); return characters.get(id); },
    identify: async () => ({ sha256: 'a'.repeat(64), byteLength: 123 }), picks: () => picks, savePick: pick => picks.push(clone(pick)),
    active: conceptId => [...jobs.values()].find(row => row.resourceId === conceptId && ['admitting', 'queued', 'claimed', 'running'].includes(row.status)) ?? null,
    latest: conceptId => [...jobs.values()].filter(row => row.resourceId === conceptId).at(-1) ?? null,
    job: id => jobs.get(id) ?? null,
    admit: async (p, conceptId, permitted) => { assert.equal(permitted(), true); counts.admissions.push(conceptId); const job = makeJob(conceptId, 'queued'); jobs.set(job.id, job); return job.id; },
    kill: async id => { counts.kills.push(id); jobs.get(id).status = 'stopped'; }, wake: async () => { counts.wakes++; },
    carry: async input => { counts.carry++; assert.equal(input.links.length, 2); return { id: 'unaccepted-cast-links', status: 'draft', content: { chosen: null } }; },
  };
  function makeJob(conceptId, status) {
    const concept = project.storyboardBoard.concepts.find(row => row.id === conceptId), sourceSnapshot = storyboardConceptSourceSnapshot(project.id, concept);
    return { id: `run-${conceptId}`, kind: 'workflow-package', resourceType: 'storyboard-concept', resourceId: conceptId, status, createdAt: new Date().toISOString(), result: {}, lastError: null,
      payload: { resource: { id: conceptId, sourceSnapshot, sourceSha256: storyboardConceptSourceSha256(sourceSnapshot) } } };
  }
  const execute = (command, requestId = `request-${++nextRequest}`) => executeDirectorAssetCommand({ projectId: project.id, requestId, userMessageId: 'actual-user-turn', command }, deps);
  const prepare = () => execute({ kind: 'prepare-assets', binding });
  const card = index => project.storyboardBoard.casting[index];
  const commandFor = (index, kind, extra = {}) => ({ kind, binding, cardId: card(index).id, cardSha: directorAssetCardSha(card(index)), ...extra });
  const grant = () => [...grants.values()].at(-1);
  const advance = () => advanceDirectorAssetAuthorizations(() => true, deps);
  function complete(conceptId) {
    const job = jobs.get(`run-${conceptId}`) ?? makeJob(conceptId, 'succeeded'); job.status = 'succeeded'; jobs.set(job.id, job);
    const concept = project.storyboardBoard.concepts.find(row => row.id === conceptId); concept.art = { runId: job.id, ref: { filename: `${conceptId}.png`, subfolder: 'isolated', type: 'output' },
      sourceSha256: job.payload.resource.sourceSha256, width: 768, height: 1152, settledAt: stamp };
  }
  return { project, story, binding, look, style, deps, counts, phases, grants, jobs, picks, characters, locations, execute, prepare, card, commandFor, grant, advance, complete,
    revokeActor: () => { hasActor = false; } };
}

/* The fixture's story, adopted for real: its proposal in the isolated ledger and the marker the adoption writes. */
async function adoptInLedger(h) {
  const messageId = randomUUID();
  h.story.binding.messageId = messageId; h.binding.storyMessageId = messageId;
  await appendDirectorMessage(h.project.id, { role: 'assistant', shotId: null, shotLabel: null, text: h.story.content.outline,
    conversation: { kind: 'reply', source: 'advisor', story: { ...h.story, roomPassId: null } } }, undefined, { id: messageId });
  h.project.directorStoryAdoption = { version: 1, proposalMessageId: messageId, contentSha: h.story.binding.contentSha, sourceSha: directorStorySourceSha(h.project),
    userMessageId: randomUUID(), requestId: randomUUID(), adoptedAt: stamp, planningJobId: null };
}

/*
 * A SETTING IS NOT THE STORY, FOR AN ASSET PHASE TOO (story-identity U2, 2026-11-23). A phase stores the whole story
 * source it was prepared with, so a length or name change made while new people or places were being developed left
 * "The asset story or project changed. Reload its current review." on the card, and reloading could not help.
 */
test('a phase prepared from an adopted story stays current through a length or name change, never a story, adoption or cast-policy change', async () => {
  const h = fixture({ castPolicyInput: true }), sentence = 'The asset story or project changed. Reload its current review.';
  await adoptInLedger(h);
  await h.prepare();
  const phase = [...h.phases.values()].at(-1);
  assert.equal(phase.binding.sourceSha, directorStorySourceSha(h.project));
  h.project.targetDurationSeconds = 30;
  assert.notEqual(directorStorySourceSha(h.project), phase.binding.sourceSha, 'the length moves the whole story source');
  assert.equal((await readDirectorAssets(h.project.id, h.deps)).error, null, 'a length change keeps the phase current');
  assert.match((await h.prepare()).text, /already prepared/, 'the same binding is accepted again');
  h.project.name = 'A renamed delivery';
  assert.equal((await readDirectorAssets(h.project.id, h.deps)).error, null, 'so does a rename');
  assert.deepEqual([...h.phases.values()].at(-1), phase, 'no phase, id or binding is rewritten');
  const kept = clone(h.project);
  // The same words recorded again as a second draft (its own message, the same content hash): adopting it is another adoption.
  const twin = randomUUID();
  await appendDirectorMessage(h.project.id, { role: 'assistant', shotId: null, shotLabel: null, text: h.story.content.outline,
    conversation: { kind: 'reply', source: 'advisor', story: { ...h.story, binding: { ...h.story.binding, messageId: twin }, roomPassId: null } } }, undefined, { id: twin });
  for (const [label, change] of [['cast policy', p => { p.castPolicy = 'single'; }], ['story words', p => { p.treatment += ' The case opens.'; }],
    ['a written brief', p => { p.brief = 'A new idea.'; }], ['another adoption', p => { p.directorStoryAdoption = { ...p.directorStoryAdoption, proposalMessageId: randomUUID() }; }],
    ['another adoption of the same words', p => { p.directorStoryAdoption = { ...p.directorStoryAdoption, proposalMessageId: twin }; }]]) {
    change(h.project);
    assert.equal((await readDirectorAssets(h.project.id, h.deps)).error, sentence, `${label} refuses`);
    await assert.rejects(h.prepare(), /The asset story or project changed/, label);
    for (const key of Object.keys(h.project)) delete h.project[key];
    Object.assign(h.project, clone(kept));
  }
  const exact = fixture();
  await adoptInLedger(exact); await exact.prepare();
  exact.project.targetDurationSeconds = 30;
  assert.equal((await readDirectorAssets(exact.project.id, exact.deps)).error, sentence, 'a look that recorded no cast policy keeps the exact-match rule');
});

test('reading and text-only preparation create four exact new cards without generation or official records', async () => {
  const h = fixture(); const before = clone(h.project);
  const initial = await readDirectorAssets(h.project.id, h.deps); assert.deepEqual(h.project, before); assert.deepEqual(initial.cards, []);
  assert.deepEqual(initial.binding, h.binding); await h.prepare(); await h.prepare();
  assert.deepEqual(h.project.storyboardBoard.casting.map(row => [row.kind, row.name]), [['character', 'Mira'], ['character', 'Tomas'], ['place', 'Roof Garden'], ['place', 'Tram Depot']]);
  assert.equal(h.phases.size, 1); assert.equal(h.grants.size, 0); assert.deepEqual(h.counts.admissions, []); assert.equal(h.counts.official, 0);
});
test('preparation preserves adopted names and cross-location relationships in every card picture and source field', async () => {
  const h = fixture({ namedDesigns: true });
  const before = clone({ story: h.story, look: h.look, style: h.style, sourceSha: directorStorySourceSha(h.project) });
  await h.prepare();
  const expected = [
    ...h.story.content.characters.map(person => ({ kind: 'character', name: person.name, role: person.role, description: person.design, picture: person.design, bibleQuote: person.design })),
    ...h.story.content.locations.map(place => ({ kind: 'place', name: place.name, role: 'Story location', description: place.description, picture: place.description, bibleQuote: place.description })),
  ];
  assert.deepEqual(h.project.storyboardBoard.casting.map(({ kind, name, role, description, picture, bibleQuote }) => ({ kind, name, role, description, picture, bibleQuote })), expected);
  const composed = composeCastingCandidateDirection(h.card(3), h.project.storyboardBoard, { filmLook: 'photographic', tags: 'photographic' });
  const boundPlace = 'The place is below Roof Garden, with copper rails and hanging work lamps.';
  assert.equal(composed.design, `${boundPlace}\n${boundPlace}`);
  assert.deepEqual(composed.target, ['the place']);
  assert.deepEqual({ story: h.story, look: h.look, style: h.style, sourceSha: directorStorySourceSha(h.project) }, before);
  assert.equal(h.grants.size, 0); assert.equal(h.jobs.size, 0); assert.equal(h.characters.size, 0); assert.equal(h.locations.size, 0);
  assert.deepEqual(h.counts, { admissions: [], kills: [], candidatePreparations: 0, official: 0, carry: 0, wakes: 0 });
});
test('story, version, actor and occupied-roster changes refuse before asset creation', async () => {
  const story = fixture(); story.project.treatment += ' changed'; await assert.rejects(story.prepare(), /story or project changed/); assert.equal(story.phases.size, 0);
  const version = fixture(); version.look.contentSha = 'b'.repeat(64); await assert.rejects(version.prepare(), /exact Film direction/); assert.equal(version.phases.size, 0);
  const actor = fixture(); actor.revokeActor(); await assert.rejects(actor.prepare(), /recorded project user turn/);
  const occupied = fixture(); occupied.project.storyboardBoard.casting.push({ id: 'preserved' }); await assert.rejects(occupied.prepare(), /Existing casting cards/);
});
test('one explicit candidate budget queues serially, survives worker re-entry and stops at its real limit', async () => {
  const h = fixture(); await h.prepare();
  await h.execute(h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 2 }));
  await h.advance(); await h.advance(); assert.deepEqual(h.counts.admissions, ['card-0-candidate-0']); assert.equal(h.grant().usedRuns, 1);
  h.complete('card-0-candidate-0'); await h.advance(); assert.deepEqual(h.counts.admissions, ['card-0-candidate-0', 'card-0-candidate-1']);
  h.complete('card-0-candidate-1'); await h.advance(); assert.equal(h.grant().status, 'completed'); assert.equal(h.grant().usedRuns, 2);
  await h.advance(); assert.equal(h.counts.admissions.length, 2);
  const reading = await readDirectorAssets(h.project.id, h.deps); assert.equal(reading.cards[0].candidates.filter(row => row.status === 'completed').length, 2);
  assert.equal(reading.cards[0].reviewed, false); assert.equal(reading.cards[0].officialId, null);
});
test('asset budget increments cannot turn technical failures, guardian refusals or cancellation into replacement authority',async()=>{
  for(const status of ['failed','guardian-refused','cancelled','completed']){
    const h=fixture();await h.prepare();await h.execute(h.commandFor(0,'authorize-asset-candidates',{maxNewRuns:1}));
    const a=h.grant(),before=clone(a);h.grants.set(a.authorizationId,{...a,status});let increments=0;h.deps.increment=()=>{increments++;};
    const input={projectId:a.projectId,authorizationId:a.authorizationId,authorizationSha:a.authorizationSha,requestId:'new-budget',userMessageId:'artist-turn',additionalNewRuns:1};
    await assert.rejects(extendDirectorAssetBudget(input,h.deps),/exhausted asset group/);
    await assert.rejects(extendDirectorAssetBudget({...input,projectId:'another-project'},h.deps),/source changed/);
    assert.equal(increments,0);assert.deepEqual(h.counts.admissions,[]);assert.equal(h.grant().maxNewRuns,before.maxNewRuns);assert.equal(h.grant().authorizationSha,before.authorizationSha);
  }
});
test('one exact phase budget draws two new people and two new places serially with no extra authorizations or automatic picks', async () => {
  const h = fixture(); await h.prepare();
  const cards = h.project.storyboardBoard.casting.map(card => ({ cardId: card.id, cardSha: directorAssetCardSha(card), candidateCount: 1 }));
  const command = { kind: 'authorize-asset-batch', binding: h.binding, cards, maxNewRuns: 4 };
  assert.deepEqual(parseDirectorAssetCommand(command), command);
  await h.execute(command, 'one-phase-budget'); await h.execute(command, 'one-phase-budget');
  assert.equal(h.grants.size, 1); assert.equal(h.counts.wakes, 1); assert.equal(h.grant().members.length, 4);
  for (let index = 0; index < cards.length; index++) {
    await h.advance(); await h.advance();
    assert.deepEqual(h.counts.admissions, cards.slice(0, index + 1).map(row => `${row.cardId}-candidate-0`));
    h.complete(`${cards[index].cardId}-candidate-0`);
  }
  await h.advance(); await h.advance();
  assert.equal(h.grant().status, 'completed'); assert.equal(h.grant().usedRuns, 4); assert.equal(h.counts.official, 0); assert.equal(h.picks.length, 0);
  const reading = await readDirectorAssets(h.project.id, h.deps);
  assert.equal(reading.authorizations.length, 1); assert.equal(reading.authorizations[0].completedImages, 4);
  assert.deepEqual(reading.authorizations[0].cards, cards.map(({ cardId, candidateCount }) => ({ cardId, candidateCount })));
  assert.equal(reading.cards.every(card => !card.reviewed && !card.officialId), true);
});
test('phase authority refuses duplicate cards, mismatched totals and over-budget counts before preparing or admitting candidates', async () => {
  const h = fixture(); await h.prepare();
  const allocation = { cardId: h.card(0).id, cardSha: directorAssetCardSha(h.card(0)), candidateCount: 1 };
  for (const [cards, maxNewRuns] of [[[allocation], 2], [[allocation, allocation], 2], [[{ ...allocation, candidateCount: 4 }], 4]]) {
    const command = { kind: 'authorize-asset-batch', binding: h.binding, cards, maxNewRuns };
    assert.throws(() => parseDirectorAssetCommand(command), /exact total budget/);
    await assert.rejects(h.execute(command), /exact total budget/);
  }
  assert.equal(h.counts.candidatePreparations, 0); assert.equal(h.grants.size, 0); assert.deepEqual(h.counts.admissions, []);
});
test('the captured original-asset request prepares only cards and explains its real source gate without image authority', async () => {
  const h = fixture(), request = 'For this new film, can you create two original characters and two original locations, then show their actual reference images? Do not reuse anything from an older film.';
  assert.throws(() => typedDirectorAssetCommand(request, { binding: null, error: null }), /Adopt the story.*Film direction and style.*bounded budget/);
  const reading = await readDirectorAssets(h.project.id, h.deps), command = typedDirectorAssetCommand(request, reading);
  assert.deepEqual(command, { kind: 'prepare-assets', binding: h.binding });
  const result = await h.execute(command); assert.match(result.text, /bounded candidate budget/); assert.equal(h.grants.size, 0); assert.deepEqual(h.counts.admissions, []);
  assert.equal(typedDirectorAssetCommand('Do not create characters and locations.', reading), null);
  assert.deepEqual(typedDirectorAssetCommand('Could you develop original people and new places for this story?', reading), { kind: 'prepare-assets', binding: h.binding });
  assert.deepEqual(typedDirectorAssetCommand('Please create new characters and locations.', reading), { kind: 'prepare-assets', binding: h.binding });
  assert.equal(typedDirectorAssetCommand('Which characters and locations did you create?', reading), null);
  const ready = await readDirectorAssets(h.project.id, h.deps), phase = typedDirectorAssetCommand('Authorize asset concepts, with at most 4 new images', ready);
  assert.equal(phase.kind, 'authorize-asset-batch'); assert.equal(phase.cards.length, 4); assert.equal(phase.maxNewRuns, 4);
  assert.equal(phase.cards.every(card => card.candidateCount === 1), true);
  assert.throws(() => typedDirectorAssetCommand('Authorize asset concepts, with at most 8 new images', ready), /does not imply additional candidates/);
  assert.equal(h.grants.size, 0, 'intent parsing never records or executes a grant');
});
test('the real existing ledger records one phase and one exact four-image grant from actual user turns and survives read-only reload', async () => {
  const h = fixture(), { phases, grants, savePhase, saveGrant, authorized, ...owners } = h.deps;
  const actor = await appendDirectorMessage(h.project.id, { role: 'user', shotId: null, shotLabel: null, text: 'Prepare new characters and locations.' });
  const input = { projectId: h.project.id, requestId: 'real-asset-phase', userMessageId: actor.id, command: { kind: 'prepare-assets', binding: h.binding } };
  await executeDirectorAssetCommand(input, owners); await executeDirectorAssetCommand(input, owners);
  const reading = await readDirectorAssets(h.project.id, owners);
  assert.equal(reading.cards.length, 4); assert.deepEqual(reading.authorizations, []);
  const command = typedDirectorAssetCommand('Authorize asset concepts, with at most 4 new images', reading);
  const budgetActor = await appendDirectorMessage(h.project.id, { role: 'user', shotId: null, shotLabel: null, text: 'Authorize asset concepts, with at most 4 new images' });
  const request = { projectId: h.project.id, requestId: 'real-four-asset-budget', userMessageId: budgetActor.id, command };
  const first = await executeDirectorAssetCommand(request, owners), replay = await executeDirectorAssetCommand(request, owners);
  assert.equal(first.authorizationId, replay.authorizationId);
  const loaded = await readDirectorAssets(h.project.id, owners);
  assert.equal(loaded.authorizations.length, 1); assert.equal(loaded.authorizations[0].maxNewRuns, 4);
  assert.equal(loaded.authorizations[0].usedRuns, 0); assert.equal(loaded.authorizations[0].cards.length, 4);
  assert.deepEqual(h.counts.admissions, []); assert.equal(h.counts.official, 0);
});
test('existing matching candidate images are reused without consuming a new-image budget', async () => {
  const h = fixture(); await h.prepare(); await h.deps.candidates(h.project.id, h.card(0).id, {});
  for (const id of h.card(0).candidateConceptIds) h.complete(id);
  await h.execute(h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 1 })); await h.advance();
  assert.equal(h.grant().status, 'completed'); assert.equal(h.grant().usedRuns, 0); assert.deepEqual(h.counts.admissions, []);
});
test('a guardian refusal stops the exact group and never retries or admits its successor', async () => {
  const h = fixture(); await h.prepare(); await h.execute(h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 3 })); await h.advance();
  const job = h.jobs.get('run-card-0-candidate-0'); job.status = 'failed'; job.lastError = 'Guardian refused'; job.result = { workflowPackageTerminalIntent: { kind: 'guardian-refused' } };
  await h.advance(); await h.advance(); assert.equal(h.grant().status, 'guardian-refused'); assert.equal(h.counts.admissions.length, 1);
});
test('stale cards and wrong-project bindings cannot authorize jobs or replace existing identities', async () => {
  const h = fixture(); await h.prepare(); const command = h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 1 }); h.card(0).description += ' changed';
  await assert.rejects(h.execute(command), /asset card changed/); assert.deepEqual(h.counts.admissions, []);
  const wrong = fixture(); await wrong.prepare(); await assert.rejects(wrong.execute({ ...wrong.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 1 }), binding: { ...wrong.binding, projectId: 'other' } }), error => error.status === 409);
  assert.equal(wrong.grants.size, 0); assert.deepEqual(wrong.counts.admissions, []);
});
test('candidate pick and official adoption require the exact actual image and a separate explicit review', async () => {
  const h = fixture(); await h.prepare(); await h.deps.candidates(h.project.id, h.card(0).id, {}); h.complete('card-0-candidate-0');
  const args = { conceptId: 'card-0-candidate-0', artSha256: 'a'.repeat(64) }, form = { embodiment: 'human', form: 'a woman', pronoun: 'she' };
  await assert.rejects(h.execute(h.commandFor(0, 'make-asset-official', { ...args, castForm: form, pitchNeedIndex: 0 })), /Explicitly pick/);
  await assert.rejects(h.execute(h.commandFor(0, 'pick-asset-candidate', { ...args, artSha256: 'b'.repeat(64) })), /image changed/);
  await h.execute(h.commandFor(0, 'pick-asset-candidate', args)); assert.equal(h.counts.official, 0);
  await h.execute(h.commandFor(0, 'make-asset-official', { ...args, castForm: form, pitchNeedIndex: 0 }));
  assert.equal(h.card(0).officialId, 'new-card-0'); assert.equal(h.characters.get('new-card-0').sourceArtifact.artifactSha256, args.artSha256);
  assert.deepEqual(h.characters.get('new-card-0').castForm, form); assert.deepEqual((await h.deps.castable()).characters.map(row => row.id), ['new-card-0']);
  assert.equal(h.look.content.chosen, 'A'); assert.equal(h.counts.carry, 0, 'adoption neither rewrites nor accepts the Film direction');
});
test('a photographic direction adopts both reviewed source forms without relabelling its human need', async () => {
  const h = fixture({ mixedForms: true }); await h.prepare();
  const before = clone(h.look.content);
  for (let index = 0; index < 2; index++) {
    await h.deps.candidates(h.project.id, h.card(index).id, {});
    const conceptId = `card-${index}-candidate-0`; h.complete(conceptId);
    const args = { conceptId, artSha256: 'a'.repeat(64) }, castForm = h.story.content.characters[index].castForm;
    await h.execute(h.commandFor(index, 'pick-asset-candidate', args));
    await assert.rejects(h.execute(h.commandFor(index, 'make-asset-official', { ...args, castForm: { embodiment: 'drawn', form: 'a drawn courier', pronoun: 'he' }, pitchNeedIndex: index })), error => error.status === 422);
    if (index === 1) await assert.rejects(h.execute(h.commandFor(index, 'make-asset-official', { ...args, castForm, pitchNeedIndex: 0 })), error => error.status === 422);
    await h.execute(h.commandFor(index, 'make-asset-official', { ...args, castForm, pitchNeedIndex: index }));
    assert.deepEqual(h.characters.get(`new-card-${index}`).castForm, castForm);
    assert.equal(h.characters.get(`new-card-${index}`).sourceArtifact.artifactSha256, args.artSha256);
  }
  assert.equal(h.counts.official, 2); assert.equal(h.counts.carry, 0);
  assert.deepEqual(h.counts.admissions, []); assert.deepEqual(h.look.content, before);
});
test('production cast validates each recorded embodiment against the medium while keeping nobody and unsupported forms blocked', () => {
  const pitch = filmLookFixture().pitches[0]; pitch.castForm = 'light-being';
  pitch.cast = [{ characterId: 'light-guide', form: 'model wording', why: 'The guide.' }, { characterId: 'human-courier', form: 'model wording', why: 'The courier.' }];
  const library = { characters: [{ id: 'light-guide', name: 'Guide', castForm: { embodiment: 'light-being', form: 'a shifting light form', pronoun: 'she' } }, { id: 'human-courier', name: 'Courier', castForm: { embodiment: 'human', form: 'a human courier', pronoun: 'he' } }], pieceOnly: true };
  const before = clone({ pitch, library });
  for (const person of library.characters) assert.ok(MEDIUM_CASTS.photographic.includes(person.castForm.embodiment));
  const checked = productionCastFindings(pitch, library);
  assert.deepEqual(checked.findings.filter(row => row.severity === 'block'), []);
  assert.deepEqual(checked.pitch.cast.map(row => row.form), ['a shifting light form', 'a human courier']);
  for (const incompatible of [
    { ...pitch, medium: { family: 'drawn', phrase: 'ink drawing' }, castForm: 'drawn' },
    { ...pitch, medium: { family: 'abstract', phrase: 'abstract light' } },
    { ...pitch, castForm: 'nobody' },
  ]) assert.ok(productionCastFindings(incompatible, library).findings.some(row => row.code === 'CAST' && row.severity === 'block'));
  const drawn = clone(library); drawn.characters[1].castForm = { embodiment: 'drawn', form: 'a drawn courier', pronoun: 'he' };
  assert.ok(productionCastFindings(pitch, drawn).findings.some(row => row.code === 'CAST' && row.severity === 'block'));
  assert.deepEqual({ pitch, library }, before);
});
test('a reviewed new location retains exact image bytes and has no character form or cast substitution', async () => {
  const h = fixture(); await h.prepare(); await h.deps.candidates(h.project.id, h.card(2).id, {}); h.complete('card-2-candidate-0');
  const args = { conceptId: 'card-2-candidate-0', artSha256: 'a'.repeat(64) };
  await h.execute(h.commandFor(2, 'pick-asset-candidate', args)); await h.execute(h.commandFor(2, 'make-asset-official', args));
  assert.equal(h.locations.size, 1); assert.equal(h.characters.size, 0); assert.equal([...h.phases.values()][0].officialPlaces[0].sha256, args.artSha256);
  assert.equal((await h.deps.library()).characters.length, 0, 'location additions do not change source.cast');
});
async function useReferences(h) {
  await h.prepare();
  for (const [index, candidateIndex] of [0, 2, 1, 2].entries()) {
    await h.deps.candidates(h.project.id, h.card(index).id, {});
    const conceptId = `card-${index}-candidate-${candidateIndex}`;
    h.complete(conceptId);
    // The existing References Use action calls these two owners, without a Director pick.
    await h.deps.pick(h.project.id, h.card(index).id, conceptId);
    await h.deps.official({ projectId: h.project.id, cardId: h.card(index).id });
  }
}
test('References Use preserves exact official image choices while explicit form and role review links the same identities', async () => {
  const h = fixture({ mixedForms: true }); await useReferences(h);
  const accepted = clone({ story: h.story, look: h.look, style: h.style });
  const beforeRead = clone([...h.phases.values()]);
  const officialIds = h.project.storyboardBoard.casting.map(card => card.officialId);
  const selectedIds = h.project.storyboardBoard.casting.map(card => card.proofConceptId);
  const reading = await readDirectorAssets(h.project.id, h.deps);
  assert.equal(reading.error, null);
  assert.deepEqual(reading.cards.map(card => card.selectedConceptId), selectedIds);
  assert.deepEqual(reading.cards.map(card => card.officialId), officialIds);
  assert.equal(reading.cards.every(card => card.reviewed && card.sourceArtifactSha256 === 'a'.repeat(64)), true);
  assert.deepEqual(reading.cards.filter(card => card.kind === 'character').map(card => card.castLinked), [false, false]);
  assert.equal([...h.characters.values()].every(character => character.castForm === null), true);
  assert.deepEqual([...h.phases.values()], beforeRead, 'read-through provenance never writes a phase or invents a decision');
  assert.equal(h.picks.length, 0); assert.equal(h.counts.carry, 0);
  for (let index = 0; index < 2; index++) {
    const args = { conceptId: selectedIds[index], artSha256: 'a'.repeat(64) };
    await assert.rejects(h.execute(h.commandFor(index, 'make-asset-official', args)), error => error.status === 422);
    await assert.rejects(h.execute(h.commandFor(index, 'make-asset-official', { ...args, castForm: { embodiment: 'drawn', form: 'a drawn courier', pronoun: 'he' }, pitchNeedIndex: index })), error => error.status === 422);
    const castForm = h.story.content.characters[index].castForm;
    if (index === 1) await assert.rejects(h.execute(h.commandFor(index, 'make-asset-official', { ...args, castForm, pitchNeedIndex: 0 })), error => error.status === 422);
    const command = h.commandFor(index, 'make-asset-official', { ...args, castForm, pitchNeedIndex: index });
    await h.execute(command); await h.execute(command);
    assert.equal(h.card(index).officialId, officialIds[index]);
    assert.deepEqual(h.characters.get(officialIds[index]).castForm, castForm);
  }
  const linked = await readDirectorAssets(h.project.id, h.deps);
  assert.equal(linked.error, null);
  assert.deepEqual(linked.cards.filter(card => card.kind === 'character').map(card => card.castLinked), [true, true]);
  const phase = [...h.phases.values()][0];
  assert.equal(phase.links.length, 2); assert.equal(phase.links.every(link => link.decisionMessageId === 'actual-user-turn'), true);
  assert.equal(h.counts.official, 4, 'reconciliation never calls the official creation owner again');
  assert.equal(h.picks.length, 0, 'References image decisions are not rewritten as fictitious Director pick turns');
  assert.deepEqual(h.counts.admissions, []); assert.equal(h.grants.size, 0);
  await h.execute({ kind: 'carry-forward-asset-cast', binding: h.binding });
  assert.equal(h.counts.carry, 1); assert.equal([...h.phases.values()][0].carryForwardArtifactId, 'unaccepted-cast-links');
  assert.deepEqual({ story: h.story, look: h.look, style: h.style }, accepted);
  assert.deepEqual(h.project.storyboardBoard.casting.map(card => [card.officialId, card.proofConceptId]), officialIds.map((id, index) => [id, selectedIds[index]]));
});
test('References reconciliation refuses changed official bytes, stale candidates, changed source cards and unrelated library drift', async () => {
  const changes = [
    h => { h.characters.get(h.card(0).officialId).sourceArtifact.artifactSha256 = 'b'.repeat(64); },
    h => { h.project.storyboardBoard.concepts.find(row => row.id === h.card(0).proofConceptId).art.sourceSha256 = 'b'.repeat(64); },
    h => { h.card(0).picture += ' An unreviewed new instruction.'; },
    h => { h.characters.set('unrelated-character', { id: 'unrelated-character', name: 'Outside this phase', castForm: null }); },
    h => { h.locations.get(h.card(2).officialId).image = { filename: 'other-image.png', subfolder: 'changed', type: 'output' }; h.deps.identify = async ref => ({ sha256: ref.filename === 'other-image.png' ? 'b'.repeat(64) : 'a'.repeat(64), byteLength: 123 }); },
  ];
  for (const change of changes) {
    const h = fixture({ mixedForms: true }); await useReferences(h); change(h);
    const reading = await readDirectorAssets(h.project.id, h.deps);
    assert.ok(reading.error, 'invalid provenance cannot be presented as a reconciled asset phase');
    await assert.rejects(h.execute(h.commandFor(0, 'make-asset-official', { conceptId: h.card(0).proofConceptId, artSha256: 'a'.repeat(64), castForm: h.story.content.characters[0].castForm, pitchNeedIndex: 0 })), error => error.status === 409);
    assert.equal(h.counts.official, 4); assert.equal(h.counts.carry, 0); assert.equal(h.picks.length, 0);
    assert.equal([...h.characters.values()].every(character => character.castForm === null), true);
    assert.deepEqual([...h.phases.values()][0].links, []);
  }
});
test('the default admission adapter fences cancellation during graph preparation before child creation', async t => {
  const h = fixture(); await h.prepare(); await h.execute(h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 1 })); let children = 0;
  const compiler = mock.module('@/lib/projects/storyboard-concept-workflow-package-server', { namedExports: { admitStoryboardConceptPreview: async (_input, owners) => {
    const grant = h.grant(); h.grants.set(grant.authorizationId, { ...grant, status: 'cancelled' }); return { runId: owners.createAdmitting({}).id };
  } } });
  const store = mock.module('@/lib/projects/gpu-job-store', { namedExports: { createWorkflowPackageJobAdmitting: () => { children++; return { id: 'must-not-exist' }; } } });
  t.after(() => { compiler.restore(); store.restore(); });
  const { admit, ...owners } = h.deps; await advanceDirectorAssetAuthorizations(() => true, owners);
  assert.equal(children, 0); assert.equal(h.grant().status, 'cancelled');
});


test('named accepted-story cast needs expose Morn other without changing the photographic pitch default', async () => {
  const h = fixture({ mechanicalForms: true }); await h.prepare();
  const before = clone({ story: h.story, look: h.look, style: h.style, phase: [...h.phases.values()] });
  const reading = await readDirectorAssets(h.project.id, h.deps);
  assert.deepEqual(reading.castNeeds.map(row => [row.needs, row.embodiment]), [['Elira', 'human'], ['Morn', 'other']]);
  assert.deepEqual(reading.cards[1].proposedCastForm, h.story.content.characters[1].castForm);
  assert.deepEqual({ story: h.story, look: h.look, style: h.style, phase: [...h.phases.values()] }, before);
  assert.equal(h.look.content.pitches[0].castForm, 'human');
});

test('the actual reviewed mechanical Morn form is adopted only with its exact picked image and explicit role', async () => {
  const h = fixture({ mechanicalForms: true }); await h.prepare();
  await h.deps.candidates(h.project.id, h.card(1).id, {}); h.complete('card-1-candidate-0');
  const args = { conceptId: 'card-1-candidate-0', artSha256: 'a'.repeat(64) }, castForm = h.story.content.characters[1].castForm;
  const official = () => h.commandFor(1, 'make-asset-official', { ...args, castForm, pitchNeedIndex: 1 });
  await assert.rejects(h.execute(official()), /Explicitly pick/);
  await assert.rejects(h.execute(h.commandFor(1, 'pick-asset-candidate', { ...args, artSha256: 'b'.repeat(64) })), /image changed/);
  await h.execute(h.commandFor(1, 'pick-asset-candidate', args));
  await assert.rejects(h.execute({ ...official(), cardSha: 'b'.repeat(64) }), /asset card changed/);
  await assert.rejects(h.execute({ ...official(), pitchNeedIndex: 8 }), error => error.status === 422);
  await assert.rejects(h.execute({ ...official(), castForm: { embodiment: 'drawn', form: 'a drawn creature', pronoun: 'it' } }), error => error.status === 422);
  const before = clone({ look: h.look, style: h.style, story: h.story });
  await h.execute(official());
  const character = h.characters.get('new-card-1');
  assert.deepEqual(character.castForm, castForm); assert.equal(character.name, 'Morn');
  assert.equal(character.sourceArtifact.artifactSha256, args.artSha256);
  assert.equal(h.card(1).proofConceptId, args.conceptId); assert.equal(h.card(1).officialId, character.id);
  assert.equal(h.counts.official, 1); assert.equal(h.counts.carry, 0); assert.deepEqual(h.counts.admissions, []);
  assert.deepEqual({ look: h.look, style: h.style, story: h.story }, before);
  const pitch = { ...h.look.content.pitches[0], cast: [{ characterId: character.id, form: 'model wording', why: 'It carries the light.' }] };
  const checked = productionCastFindings(pitch, await h.deps.castable());
  assert.deepEqual(checked.findings.filter(row => row.severity === 'block'), []);
  assert.equal(checked.pitch.cast[0].form, castForm.form);
  for (const [family, phrase, defaultForm] of [['drawn', 'ink drawing', 'drawn'], ['painted', 'oil painting', 'drawn'], ['sculpted', 'clay puppet', 'drawn'], ['abstract', 'abstract light', 'light-being']]) {
    const incompatible = { ...pitch, medium: { family, phrase }, castForm: defaultForm };
    assert.ok(productionCastFindings(incompatible, await h.deps.castable()).findings.some(row => row.code === 'CAST' && row.severity === 'block'), family);
  }
  assert.ok(productionCastFindings({ ...pitch, castForm: 'nobody' }, await h.deps.castable()).findings.some(row => row.severity === 'block'));
  const missing = clone(await h.deps.castable()); missing.characters[0].castForm = null;
  assert.ok(productionCastFindings(pitch, missing).findings.some(row => row.severity === 'block'));
  assert.ok(productionCastFindings({ ...pitch, cast: [{ ...pitch.cast[0], characterId: 'unrelated' }] }, await h.deps.castable()).findings.some(row => row.severity === 'block'));
  assert.deepEqual(MEDIUM_CASTS.photographic, ['human', 'light-being', 'nobody'], 'character compatibility does not widen the pitch enum');
});

test('the actual named three-asset authorization and the shipped button words use the same exact bounded batch owner', async () => {
  const h = fixture({ mechanicalForms: true }); await h.prepare();
  const all = await readDirectorAssets(h.project.id, h.deps);
  const reading = { ...all, cards: all.cards.map(row => row.name === 'Elira' ? { ...row, officialId: 'already-reviewed-elira' } : row) };
  const request = 'As the simulated filmmaker, authorize these 3 new assets, 1 candidate each, with at most 3 new images: Morn, Outer Landing, and Lantern Room. Use the existing film allowance and generate them serially through the DGX worker. Stop for visual review.';
  const button = 'Authorize these 3 new assets, 1 candidate each, with at most 3 new images.';
  const expected = { kind: 'authorize-asset-batch', binding: h.binding, cards: reading.cards.filter(row => !row.officialId).map(row => ({ cardId: row.cardId, cardSha: row.cardSha, candidateCount: 1 })), maxNewRuns: 3 };
  assert.deepEqual(typedDirectorAssetCommand(request, reading), expected);
  assert.deepEqual(typedDirectorAssetCommand(button, reading), expected);
  assert.deepEqual(parseDirectorAssetCommand(expected), expected);
  await h.execute(typedDirectorAssetCommand(request, reading), 'captured-three-asset-authorization');
  await h.execute(typedDirectorAssetCommand(request, reading), 'captured-three-asset-authorization');
  assert.equal(h.grants.size, 1); assert.equal(h.grant().maxNewRuns, 3); assert.equal(h.counts.wakes, 1);
  assert.deepEqual(h.grant().cards, expected.cards); assert.deepEqual(h.counts.admissions, []); assert.equal(h.counts.official, 0);
  const variants = typedDirectorAssetCommand('Authorize these 3 new assets, 2 candidate each, with at most 6 new images.', reading);
  assert.deepEqual(variants.cards.map(row => row.candidateCount), [2, 2, 2]); assert.equal(variants.maxNewRuns, 6);
  for (const denied of [
    request.replace('authorize these', 'do not authorize these'),
    request.replace('authorize these', 'if you can, authorize these'),
    request.replace('authorize these', 'should I authorize these').replace('review.', 'review?'),
    request.replace('with at most 3', 'with at most 4'),
    request.replace('Morn, Outer Landing, and Lantern Room', 'Morn, Morn, and Lantern Room'),
    request.replace('Morn, Outer Landing, and Lantern Room', 'Morn, Outer Landing, and Unknown Room'),
    request.replace('Stop for visual review.', 'If the outputs look good, make them official.'),
    button.replace('these 3', 'these 4'),
  ]) {
    let command = null; try { command = typedDirectorAssetCommand(denied, reading); } catch (error) { assert.equal(error.status, 409); }
    assert.equal(command, null, denied);
  }
  assert.equal(h.grants.size, 1); assert.equal(h.counts.wakes, 1);
});

test('cards prepared before the style reached the Board are drawn only once it is there, and that first drawing binds it', async () => {
  const h = fixture(), style = h.project.storyboardBoard.styleContract;
  delete h.project.storyboardBoard.styleContract;
  await h.prepare();
  assert.equal((await readDirectorAssets(h.project.id, h.deps)).error, null, 'preparing cards needs no Board style');
  await assert.rejects(h.execute(h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 1 })), /real Film style on Board before drawing new people and places/);
  assert.equal(h.grants.size, 0);
  h.project.storyboardBoard.styleContract = style;
  assert.equal((await readDirectorAssets(h.project.id, h.deps)).error, null, 'the accepted style landing on the Board is not a change');
  await h.execute(h.commandFor(0, 'authorize-asset-candidates', { maxNewRuns: 1 }));
  assert.equal(h.grants.size, 1);
  h.project.storyboardBoard.styleContract = { ...style, filmLook: 'cold blue' };
  assert.equal((await readDirectorAssets(h.project.id, h.deps)).error, "The asset phase's bound style changed.", 'after its first drawing the phase holds that style');
});
