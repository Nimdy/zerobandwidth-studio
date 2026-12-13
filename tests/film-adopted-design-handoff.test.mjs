import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { filmLookFixture } from './film-design-fixture.mjs';

// tests/setup.mjs supplies disposable stores and a kernel CPU fence. No real model or network.
const previousFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('This source handoff test cannot invoke a model or network'); };
after(() => { globalThis.fetch = previousFetch; });
const store = await import('@/lib/projects/store');
const { appendDirectorMessage, readDirectorMessages } = await import('@/lib/projects/director');
const { cockpitDb } = await import('@/lib/server/sqlite');
const { DIRECTOR_EVIDENCE_MARKER } = await import('@/lib/director/authority');
const { currentFilmAdoptedDesigns, FilmAdoptedDesignSourceError } = await import('@/lib/projects/planning/film-adopted-design-source-server');
const { executeDirectorStoryCommand, directorStorySourceSha, readDirectorStory } = await import('@/lib/director/story-development-server');
const artifacts = await import('@/lib/projects/planning/artifact-store');
const sources = await import('@/lib/projects/planning/sources-server');
const syncSources = await import('@/lib/projects/planning/film-sources-server');
const words = await import('@/lib/projects/planning/film-sources');
const pages = await import('@/lib/projects/planning/film-notes');
const { FILM_SOURCE_REFS } = await import('@/lib/projects/planning/film-types');
const { planningArtifactStaleness, planningInputsSha, planningSha, planningJsonValue } = await import('@/lib/projects/planning/staleness');
const { filmLookStageDefinition: lookStage } = await import('@/lib/projects/planning/stages/film-look');
const designStages = await import('@/lib/projects/planning/stages/film-design');
const { chooseFilmLook } = await import('@/lib/projects/planning/film-look-types');
const REF = 'source.film-adopted-designs:';
const content = () => ({ title: 'After the Rain',
  outline: 'Tessa leaves Alder Rail Shelter with Orin. Tessa leads Orin into Alder Courtyard. They stop together as sunlight reaches the wet trees.',
  characters: [
    { name: 'Tessa', role: 'leads the walk', design: 'An adult woman in a mustard raincoat.', castForm: { embodiment: 'human', form: 'a woman', pronoun: 'she' } },
    { name: 'Orin', role: 'notices the sunlight', design: 'An adult man in a navy work jacket.', castForm: { embodiment: 'human', form: 'a man', pronoun: 'he' } },
  ],
  locations: [
    { name: 'Alder Rail Shelter', description: 'An open shelter with green glazed tiles.' },
    { name: 'Alder Courtyard', description: 'An adjoining courtyard paved with red basalt.' },
  ],
});
async function proposal(project, value) {
  const assistantMessageId = randomUUID();
  const result = await executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: 'propose-story', sourceSha: directorStorySourceSha(project), note: 'Propose exactly two new people and two new places.' } },
  { brain: async () => JSON.stringify(value), queue: async () => { throw new Error('A proposal cannot queue planning'); } });
  await appendDirectorMessage(project.id, { role: 'assistant', shotId: null, shotLabel: null, text: result.text,
    roomPassId: result.roomPassId, conversation: { kind: 'reply', source: 'advisor', story: result.story } }, undefined, { id: assistantMessageId });
  return result.story;
}
async function adopt(project, draft) {
  const result = await store.adoptProjectStoryIfCurrent(project.id, directorStorySourceSha(project), draft.content,
    { proposalMessageId: draft.binding.messageId, contentSha: draft.binding.contentSha, userMessageId: randomUUID(), requestId: randomUUID() });
  assert.equal(result.outcome, 'saved');
  return result.project;
}
async function fixture(adopted = true) {
  let project = await store.createProject({ name: `Design handoff ${randomUUID()}`, kind: 'visual', castPolicy: 'ensemble', directorCastsLibrary: false, targetDurationSeconds: 90 });
  let draft = null;
  if (adopted) { draft = await proposal(project, content()); project = await adopt(project, draft); }
  else { await store.updateProject(project.id, { treatment: content().outline, brief: '' }); project = await store.getProjectReadOnly(project.id); }
  const raw = words.filmWordsSource(project), page = pages.filmNotesPages(raw)[0];
  const notes = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ['L1'], dialogue: [], durations: [], ambiguities: [] }, page, raw)], raw);
  const note = artifacts.createPlanningDraft({ projectId: project.id, kind: 'film.notes', key: '', schemaVersion: 1, passVersion: 'film-notes@4',
    origin: 'brain', inputs: { [FILM_SOURCE_REFS.words]: notes.notes.sourceSha256 }, content: notes });
  artifacts.acceptPlanningArtifact(project.id, 'film.notes', note.id, { decidedBy: 'isolated-fixture-artist' });
  const held = new Map([['film.notes:', artifacts.getPlanningArtifact(note.id)]]);
  const inputs = await lookStage.inputs(project, '');
  const context = { projectId: project.id, project, stage: 'film-look', key: '', jobId: randomUUID(), inputs,
    readInput: ref => held.get(ref) ?? null, signal: new AbortController().signal,
    ensurePlanner: async () => { throw new Error('This test cannot start a Planner'); } };
  return { project, draft, notes, note, inputs, context, held };
}
function promptDesigns(messages) {
  const line = messages.flatMap(message => message.content.split('\n')).find(row => row.startsWith('ADOPTED_STORY_DESIGNS_JSON: '));
  return line ? JSON.parse(line.slice('ADOPTED_STORY_DESIGNS_JSON: '.length)) : null;
}

test('Film Pitches receives full adopted designs and content identity through its real input/gather/prompt seams', async () => {
  const f = await fixture(), before = await store.getProjectReadOnly(f.project.id);
  assert.equal(f.inputs[REF], f.draft.binding.contentSha, 'an outline-only input map loses accepted design details');
  assert.equal((await sources.planningSourceShas(f.project)).get(REF), f.draft.binding.contentSha);
  assert.equal(syncSources.filmPlanningSourceShas(f.project).get(REF), f.draft.binding.contentSha, 'final projection fences see the same source');
  const material = await lookStage.gather(f.context), received = promptDesigns(lookStage.messages(material, null, null));
  assert.ok(received);
  assert.deepEqual(received.characters, f.draft.content.characters);
  assert.deepEqual(received.locations, f.draft.content.locations);
  assert.equal(received.projectId, f.project.id);
  assert.equal(received.proposalMessageId, f.draft.binding.messageId);
  assert.equal(received.contentSha, f.draft.binding.contentSha);
  assert.equal(material.cast.characters.length, 0, 'new designs are not substituted with library identities');
  assert.equal(f.notes.notes.source.treatment.includes('mustard'), false, 'design-only facts were not added to source prose');
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), before);
  assert.equal(artifacts.listPlanningArtifactVersions(f.project.id, 'film.look', '').length, 0, 'gather never creates or accepts a proposal');
});

test('a newer unaccepted story proposal cannot replace adopted designs or invalidate their cache identity', async () => {
  const f = await fixture(), changed = content(); changed.characters[0].design = 'An adult woman in a violet coat.';
  const newer = await proposal(f.project, changed), reading = await readDirectorStory(f.project);
  assert.equal(reading.proposal.binding.messageId, newer.binding.messageId);
  assert.equal(reading.adoptedProposal.binding.messageId, f.draft.binding.messageId);
  assert.deepEqual(await currentFilmAdoptedDesigns(f.project), {
    version: 1, projectId: f.project.id, proposalMessageId: f.draft.binding.messageId,
    contentSha: f.draft.binding.contentSha, characters: f.draft.content.characters, locations: f.draft.content.locations,
  }, 'a later unaccepted draft is not a new adopted design authority');
  assert.deepEqual(await lookStage.inputs(f.project, ''), f.inputs);
  const material = await lookStage.gather(f.context);
  assert.deepEqual(promptDesigns(lookStage.messages(material, null, null)).characters, f.draft.content.characters);
});

test('a design-only adoption changes future input/cache identity and stales recorded Pitches and style without changing Notes', async () => {
  const f = await fixture(), changed = content(); changed.locations[1].description = 'An adjoining courtyard paved with blue granite.';
  const newer = await proposal(f.project, changed), updated = await adopt(f.project, newer);
  const nextInputs = await lookStage.inputs(updated, ''), current = new Map(Object.entries(nextInputs));
  assert.equal(updated.treatment, f.project.treatment);
  assert.equal(nextInputs[FILM_SOURCE_REFS.words], f.inputs[FILM_SOURCE_REFS.words]);
  assert.notEqual(nextInputs[REF], f.inputs[REF]);
  assert.notEqual(planningInputsSha(nextInputs), planningInputsSha(f.inputs));
  for (const kind of ['film.look', 'film.design.style']) {
    assert.deepEqual(planningArtifactStaleness({ kind, inputs: { [REF]: f.inputs[REF] } }, current).reasons,
      [{ input: REF, reason: 'changed', recorded: f.inputs[REF], current: nextInputs[REF] }]);
  }
  assert.equal(planningArtifactStaleness(f.note, current).stale, false);
  const { recordedFilmAdoptedDesigns } = await import('@/lib/projects/planning/film-adopted-design-source-server');
  await assert.rejects(recordedFilmAdoptedDesigns({ ...f.context, project: updated }), /changed|exact/i);
  assert.equal(artifacts.getPlanningArtifact(f.note.id).contentSha, f.note.contentSha);
});

test('missing admitted designs and an unreadable adopted proposal refuse instead of silently using another draft', async () => {
  const f = await fixture(), { currentFilmAdoptedDesigns, recordedFilmAdoptedDesigns } = await import('@/lib/projects/planning/film-adopted-design-source-server');
  const missing = { ...f.inputs }; delete missing[REF];
  await assert.rejects(recordedFilmAdoptedDesigns({ ...f.context, inputs: missing }), /changed|recorded|exact/i);
  const wrong = { ...f.project, directorStoryAdoption: { ...f.project.directorStoryAdoption, proposalMessageId: randomUUID() } };
  await assert.rejects(currentFilmAdoptedDesigns(wrong), /exact|adopt/i);
  const changedHash = { ...f.project, directorStoryAdoption: { ...f.project.directorStoryAdoption, contentSha: 'f'.repeat(64) } };
  await assert.rejects(currentFilmAdoptedDesigns(changedHash), /exact|adopt/i);
});

test('Film design stages carry adopted designs and reject an accepted pitch from a different design lineage', async () => {
  const f = await fixture(), look = chooseFilmLook(filmLookFixture(f.notes.notes.scenes[0].id), 'B').value;
  const artifact = artifacts.createPlanningDraft({ projectId: f.project.id, kind: 'film.look', key: '', schemaVersion: 1, passVersion: lookStage.passVersion,
    origin: 'brain', inputs: f.inputs, content: look });
  artifacts.acceptPlanningArtifact(f.project.id, 'film.look', artifact.id, { decidedBy: 'isolated-fixture-artist' });
  f.held.set('film.look:', artifacts.getPlanningArtifact(artifact.id));
  for (const stage of [designStages.filmStyleStage, designStages.filmPresenceStage, designStages.filmPlaceStage, designStages.filmPropsStage]) {
    assert.equal((await stage.inputs(f.project, ''))[REF], f.draft.binding.contentSha, `${stage.stage} records accepted designs`);
  }
  const inputs = await designStages.filmStyleStage.inputs(f.project, ''), context = { ...f.context, stage: 'film-design-style', inputs };
  const material = await designStages.filmStyleStage.gather(context);
  assert.deepEqual(promptDesigns(designStages.filmStyleStage.messages(material, null, null)).locations, f.draft.content.locations);
  const saved = f.held.get('film.look:');
  f.held.set('film.look:', { ...saved, inputs: { ...saved.inputs, [REF]: 'f'.repeat(64) } });
  await assert.rejects(designStages.filmStyleStage.gather(context), /different adopted story designs|different source.film-adopted/i);
});

test('legacy projects retain their original input map and prompts without a mandatory adopted-story dependency', async () => {
  const f = await fixture(false), { currentFilmAdoptedDesigns } = await import('@/lib/projects/planning/film-adopted-design-source-server');
  assert.equal(Object.hasOwn(f.inputs, REF), false);
  assert.equal((await sources.planningSourceShas(f.project)).has(REF), false);
  assert.equal(syncSources.filmPlanningSourceShas(f.project).has(REF), false);
  assert.equal(await currentFilmAdoptedDesigns(f.project), null);
  const material = await lookStage.gather(f.context);
  assert.equal(Object.hasOwn(material, 'adoptedStoryDesigns'), false);
  assert.equal(promptDesigns(lookStage.messages(material, null, null)), null);
});

test('editing story words leaves source-only Notes readable while refusing stale adopted designs for new directions', async () => {
  const f = await fixture();
  await store.updateProject(f.project.id, { treatment: f.project.treatment + ' Rain begins again.' });
  const updated = await store.getProjectReadOnly(f.project.id);
  const sync = syncSources.filmPlanningSourceShas(updated), current = await sources.planningSourceShas(updated);
  assert.equal(sync.get(FILM_SOURCE_REFS.words), words.filmWordsSourceSha256(words.filmWordsSource(updated)));
  assert.equal(current.get(FILM_SOURCE_REFS.words), sync.get(FILM_SOURCE_REFS.words));
  assert.equal(current.has(REF), false);
  assert.equal(sync.has(REF), false);
  const blockedInputs = await lookStage.inputs(updated, '');
  assert.equal(Object.hasOwn(blockedInputs, REF), true, 'the required design dependency is not silently removed');
  assert.equal(blockedInputs[REF], null, 'existing admission waits for the unavailable source');
  const { currentFilmAdoptedDesigns } = await import('@/lib/projects/planning/film-adopted-design-source-server');
  await assert.rejects(currentFilmAdoptedDesigns(updated), /exact|adopt|changed/i);
  assert.equal(artifacts.getPlanningArtifact(f.note.id).contentSha, f.note.contentSha, 'historical Notes remain intact');
  const reading = await readDirectorStory(updated);
  assert.equal(reading.adoption, null);
  assert.deepEqual(reading.lapsed, { proposalMessageId: f.draft.binding.messageId, cause: 'story-text' }, 'the card and the refusal name what ended the adoption');
});

/*
 * A SETTING IS NOT THE STORY (Director evaluation 2026-11-23, F3). The Brief step's Length > Save un-adopted a story
 * whose words had not changed, and Look waited on "source.film-adopted-designs is not accepted yet" with no way on.
 * Each setting goes through the PATCH owner; the adoption, its designs and its leaf stay exactly what was adopted.
 */
test('settings changes keep the adopted designs', async context => {
  // The PATCH owner's maintenance admission reads ComfyUI's queue: an empty one, never the live service.
  context.mock.method(globalThis, 'fetch', async url => {
    if (new URL(String(url)).pathname === '/queue') return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error('This source handoff test cannot invoke a model or network');
  });
  const { applyProjectEdit } = await import('@/lib/projects/project-edit-server');
  for (const [label, patch] of [['length', { targetDurationSeconds: 30 }], ['name', { name: `Renamed ${randomUUID()}` }], ['cast policy', { castPolicy: 'single' }]]) {
    const f = await fixture(), marker = structuredClone(f.project.directorStoryAdoption);
    const clockBefore = syncSources.filmPlanningSourceShas(f.project).get(FILM_SOURCE_REFS.clock);
    await applyProjectEdit(f.project.id, patch);
    const updated = await store.getProjectReadOnly(f.project.id);
    assert.notEqual(directorStorySourceSha(updated), directorStorySourceSha(f.project), `${label}: the fixture changes the whole story source`);
    assert.equal(syncSources.filmPlanningSourceShas(updated).get(REF), marker.contentSha, `${label}: the final-write fences still see the adopted designs`);
    assert.equal((await sources.planningSourceShas(updated)).get(REF), marker.contentSha, `${label}: the planning sources still hold the adopted designs`);
    assert.equal((await currentFilmAdoptedDesigns(updated)).contentSha, marker.contentSha, `${label}: the designs stay readable`);
    const inputs = await lookStage.inputs(updated, '');
    assert.deepEqual(Object.entries(inputs).filter(([, sha]) => sha === null), [], `${label}: Look waits on nothing`);
    assert.equal(inputs[REF], marker.contentSha);
    assert.deepEqual(updated.directorStoryAdoption, marker, `${label}: the adoption record is never rewritten`);
    const reading = await readDirectorStory(updated);
    assert.equal(reading.adoption?.proposalMessageId, f.draft.binding.messageId, `${label}: the story stays adopted`);
    assert.equal(reading.adoption.contentSha, marker.contentSha);
    assert.equal(reading.stale, false, `${label}: the adopted draft is not shown as stale`);
    assert.equal(Object.hasOwn(reading, 'lapsed'), false);
    const clockAfter = syncSources.filmPlanningSourceShas(updated).get(FILM_SOURCE_REFS.clock);
    if (label === 'length') assert.notEqual(clockAfter, clockBefore, 'the length re-plans what reads the clock');
    else assert.equal(clockAfter, clockBefore);
  }
});

test('a brief written after adoption ends it, and the reading says so', async () => {
  const f = await fixture();
  await store.updateProject(f.project.id, { brief: 'A new idea written on the Brief step.' });
  const updated = await store.getProjectReadOnly(f.project.id);
  assert.equal(syncSources.filmPlanningSourceShas(updated).has(REF), false);
  assert.equal((await sources.planningSourceShas(updated)).has(REF), false);
  await assert.rejects(currentFilmAdoptedDesigns(updated), FilmAdoptedDesignSourceError);
  const reading = await readDirectorStory(updated);
  assert.equal(reading.adoption, null);
  assert.deepEqual(reading.lapsed, { proposalMessageId: f.draft.binding.messageId, cause: 'brief' });
  assert.deepEqual(updated.directorStoryAdoption, f.project.directorStoryAdoption, 'the record is kept, never rewritten');
});

test('the Look card names the adopted story in words, never its raw input ref', async () => {
  const { describeMissingPlanningInputs, FILM_ADOPTED_DESIGNS_SOURCE_REF } = await import('@/lib/projects/planning/sources');
  const { planningStaleReasonWords, planningInputWords } = await import('@/lib/projects/planning/planning-card-model');
  const { FILM_ADOPTED_DESIGNS_REF } = await import('@/lib/projects/planning/film-adopted-design-source-server');
  assert.equal(FILM_ADOPTED_DESIGNS_SOURCE_REF, FILM_ADOPTED_DESIGNS_REF, 'the client-safe literal is the server ref');
  const missing = describeMissingPlanningInputs([REF]);
  assert.doesNotMatch(missing, /source\.film-adopted-designs/);
  assert.match(missing, /^the story you adopted no longer counts \(its story text or brief changed after you adopted it, or its recorded draft can no longer be read\)/,
    'it names both causes the planner cannot tell apart: edited words, and a record that no longer reads');
  assert.match(missing, /put the adopted text back, or ask the Director for a new draft and adopt it$/);
  for (const reason of ['changed', 'missing']) {
    const words = planningStaleReasonWords({ input: REF, reason });
    assert.doesNotMatch(words, /source\.film-adopted-designs/);
    assert.match(words, /^the story you adopted /);
  }
  assert.equal(planningInputWords(REF), 'the story you adopted');
});


// Observe the real SQLite boundary without replacing any query or returned row.
// Only the measured read is wrapped; all statements keep their native receiver.
async function measuredAdoptedDesignRead(context, project) {
  const count = { allRows: 0, getRows: 0, actionBytes: 0 };
  const originalPrepare = DatabaseSync.prototype.prepare;
  const observed = context.mock.method(DatabaseSync.prototype, 'prepare', function (...args) {
    const statement = Reflect.apply(originalPrepare, this, args);
    return new Proxy(statement, {
      get(target, key) {
        const member = Reflect.get(target, key, target);
        if (typeof member !== 'function') return member;
        if (key !== 'all' && key !== 'get') return member.bind(target);
        return function (...values) {
          const result = Reflect.apply(member, target, values);
          for (const row of key === 'all' ? result : [result]) {
            if (row && Object.hasOwn(row, 'action_json')) {
              count[key === 'all' ? 'allRows' : 'getRows'] += 1;
              count.actionBytes += Buffer.byteLength(row.action_json ?? '');
            }
          }
          return result;
        };
      },
    });
  });
  try { return { value: await currentFilmAdoptedDesigns(project), count }; }
  finally { observed.mock.restore(); }
}
function designLedgerRows(projectId) {
  return cockpitDb().prepare('SELECT * FROM director_ledger WHERE project_id = ? ORDER BY id').all(projectId).map(row => ({ ...row }));
}
function seedLaterDesignConversation(project, count) {
  // Isolated test ledger only. Batch construction avoids >1000 writer calls
  // whose own idempotency read would obscure the cost this fixture measures.
  const db = cockpitDb(), first = Date.parse(project.updatedAt) + 1000;
  const insert = db.prepare('INSERT INTO director_ledger '
    + '(id,kind,severity,project_id,title,thought,evidence_json,action_json,outcome_json,status,reward,where_stage,created_at,updated_at) '
    + 'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
  db.exec('BEGIN');
  try {
    for (let index = 0; index < count; index++) {
      const id = randomUUID(), ts = new Date(first + index).toISOString();
      const message = { id, ts, role: 'user', shotId: null, shotLabel: null,
        text: 'Later isolated project conversation ' + index + ' ' + 'h'.repeat(128),
        conversation: { kind: 'reply', source: 'artist' } };
      insert.run(id, 'project-chat-user', null, project.id, message.text, message.text,
        JSON.stringify([DIRECTOR_EVIDENCE_MARKER]), JSON.stringify({ schema: 'project-director-message-v1', message }),
        '{}', 'executed', null, 'system', ts, ts);
    }
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

test('an adopted-design read materializes only its pinned proposal after it leaves the 1000-message window', async context => {
  const f = await fixture(), changed = content();
  changed.characters[0].design = 'An adult woman in a violet coat.';
  const newer = await proposal(f.project, changed);
  assert.notEqual(newer.binding.contentSha, f.draft.binding.contentSha);
  seedLaterDesignConversation(f.project, 1001);
  const window = await readDirectorMessages(f.project.id, 1000);
  assert.equal(window.length, 1000);
  assert.equal(window.some(row => row.id === f.draft.binding.messageId), false, 'fixture must evict the exact adopted proposal');
  const before = await store.getProjectReadOnly(f.project.id), rowsBefore = designLedgerRows(f.project.id);
  const expectedBytes = Buffer.byteLength(rowsBefore.find(row => row.id === f.draft.binding.messageId).action_json);
  const { value, count } = await measuredAdoptedDesignRead(context, f.project);
  assert.deepEqual(value, {
    version: 1, projectId: f.project.id, proposalMessageId: f.draft.binding.messageId,
    contentSha: f.draft.binding.contentSha, characters: f.draft.content.characters, locations: f.draft.content.locations,
  });
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), before);
  assert.deepEqual(designLedgerRows(f.project.id), rowsBefore, 'an adopted-design projection cannot rewrite history');
  assert.deepEqual(count, { allRows: 0, getRows: 1, actionBytes: expectedBytes },
    'reading one pinned adoption must not materialize unrelated historical message bodies');
});

test('adopted designs refuse malformed exact proposal records rather than substitute a later draft', async context => {
  const f = await fixture(), changed = content();
  changed.characters[0].design = 'An adult woman in a violet coat.';
  await proposal(f.project, changed);
  const db = cockpitDb(), original = db.prepare('SELECT action_json FROM director_ledger WHERE id = ?').get(f.draft.binding.messageId).action_json;
  const stored = JSON.parse(original), before = await store.getProjectReadOnly(f.project.id);
  const cases = [
    ['invalid JSON', () => '{'],
    ['unsupported message schema', row => { row.schema = 'unsupported'; }],
    ['wrong message role', row => { row.message.role = 'user'; }],
    ['wrong message ID', row => { row.message.id = randomUUID(); }],
    ['cross-project binding', row => { row.message.conversation.story.binding.projectId = randomUUID(); }],
    ['wrong binding message ID', row => { row.message.conversation.story.binding.messageId = randomUUID(); }],
    ['invalid binding revision', row => { row.message.conversation.story.binding.revision = 0; }],
    ['unsupported binding field', row => { row.message.conversation.story.binding.extra = true; }],
    ['malformed source hash', row => { row.message.conversation.story.binding.sourceSha = 'invalid'; }],
    ['malformed content hash', row => { row.message.conversation.story.binding.contentSha = 'invalid'; }],
    ['changed content hash', row => { row.message.conversation.story.binding.contentSha = 'f'.repeat(64); }],
    ['tampered design bytes', row => { row.message.conversation.story.content.characters[0].design = 'A different unaccepted design.'; }],
    ['unsupported content field', row => { row.message.conversation.story.content.extra = true; }],
  ];
  for (const [label, mutate] of cases) await context.test(label, async () => {
    const row = structuredClone(stored), raw = mutate(row);
    db.prepare('UPDATE director_ledger SET action_json = ? WHERE id = ?')
      .run(typeof raw === 'string' ? raw : JSON.stringify(row), f.draft.binding.messageId);
    const rowsBefore = designLedgerRows(f.project.id);
    try {
      await assert.rejects(currentFilmAdoptedDesigns(f.project), FilmAdoptedDesignSourceError);
      /* The final-write fences read the same pinned row (`directorStoryAdoptionState`, story-identity U1): a record whose
         message, binding identity or content hash no longer verifies is no adoption there either. A zero revision, an
         extra binding field or a malformed source hash leaves the adopted content and its hash intact; only the story
         parser, in this async owner, refuses those three. */
      if (!['invalid binding revision', 'unsupported binding field', 'malformed source hash'].includes(label))
        assert.equal(syncSources.filmPlanningSourceShas(f.project).has(REF), false, `${label}: the final-write fences refuse it too`);
      assert.deepEqual(designLedgerRows(f.project.id), rowsBefore, 'refusal must leave the exact historical record unchanged');
      assert.deepEqual(await store.getProjectReadOnly(f.project.id), before);
    } finally {
      db.prepare('UPDATE director_ledger SET action_json = ? WHERE id = ?').run(original, f.draft.binding.messageId);
    }
  });
});

test('adopted designs preserve marker, project-source, outline and brief fences', async context => {
  const f = await fixture(), before = await store.getProjectReadOnly(f.project.id), rowsBefore = designLedgerRows(f.project.id);
  const cases = [
    ['invalid marker version', project => { project.directorStoryAdoption.version = 2; }],
    ['missing pinned message ID', project => { project.directorStoryAdoption.proposalMessageId = ''; }],
    ['missing exact proposal', project => { project.directorStoryAdoption.proposalMessageId = randomUUID(); }],
    ['malformed marker content hash', project => { project.directorStoryAdoption.contentSha = 'invalid'; }],
    ['different marker content hash', project => { project.directorStoryAdoption.contentSha = 'f'.repeat(64); }],
    // A name, target or cast-policy change keeps the adoption (story-identity U1): see 'settings changes keep the adopted designs'.
    ['changed source treatment', project => { project.treatment += ' Rain begins.'; }],
    ['changed source brief', project => { project.brief = 'Another request.'; }],
    ['outline differs despite a current marker source', project => {
      project.treatment += ' Rain begins.'; project.directorStoryAdoption.sourceSha = directorStorySourceSha(project);
    }],
    ['brief is nonempty despite a current marker source', project => {
      project.brief = 'Another request.'; project.directorStoryAdoption.sourceSha = directorStorySourceSha(project);
    }],
  ];
  for (const [label, mutate] of cases) await context.test(label, async () => {
    const project = structuredClone(f.project);
    mutate(project);
    await assert.rejects(currentFilmAdoptedDesigns(project), FilmAdoptedDesignSourceError);
  });
  const other = await store.createProject({ name: f.project.name, kind: 'visual', castPolicy: 'ensemble', directorCastsLibrary: false });
  const forged = { ...other, treatment: f.project.treatment, brief: '', directorStoryAdoption: structuredClone(f.project.directorStoryAdoption) };
  forged.directorStoryAdoption.sourceSha = directorStorySourceSha(forged);
  await assert.rejects(currentFilmAdoptedDesigns(forged), FilmAdoptedDesignSourceError, 'a valid exact ID cannot grant another project its designs');
  const noMarker = structuredClone(f.project); delete noMarker.directorStoryAdoption;
  assert.equal(await currentFilmAdoptedDesigns(noMarker), null, 'legacy marker-free projects retain their original source contract');
  assert.deepEqual(await store.getProjectReadOnly(f.project.id), before);
  assert.deepEqual(designLedgerRows(f.project.id), rowsBefore);
});

test('a validly hashed adopted content still must satisfy the existing story parser', async () => {
  const f = await fixture(), db = cockpitDb();
  const original = db.prepare('SELECT action_json FROM director_ledger WHERE id = ?').get(f.draft.binding.messageId).action_json;
  const row = JSON.parse(original), story = row.message.conversation.story;
  story.content.characters[0].name = 'Someone absent from the approved outline';
  story.binding.contentSha = planningSha(planningJsonValue(story.content));
  const project = structuredClone(f.project);
  project.directorStoryAdoption.contentSha = story.binding.contentSha;
  db.prepare('UPDATE director_ledger SET action_json = ? WHERE id = ?').run(JSON.stringify(row), f.draft.binding.messageId);
  const rowsBefore = designLedgerRows(f.project.id);
  try {
    await assert.rejects(currentFilmAdoptedDesigns(project), FilmAdoptedDesignSourceError);
    assert.deepEqual(designLedgerRows(f.project.id), rowsBefore);
  } finally {
    db.prepare('UPDATE director_ledger SET action_json = ? WHERE id = ?').run(original, f.draft.binding.messageId);
  }
});
