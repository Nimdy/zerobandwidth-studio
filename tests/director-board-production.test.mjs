import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import * as store from '@/lib/projects/store';
import * as film from './film-projection-writer-fixture.mjs';
import { stableJsonSha256 } from '@/lib/comfy/template-parity';
import { typedDirectorBoardProductionCommand as typed, parseDirectorBoardProductionCommand as parse, executeDirectorBoardProductionCommand as execute,
  readDirectorBoardProductionReview as read, directorBoardProductionRunId as runId, directorBoardProductionPanelSha } from '@/lib/director/board-production-commands';

const agent = text => `As the simulated filmmaker, ${text}`;
const actual104 = 'Show current storyboard so I can review its four panels before we build the Shots or draw images.';
async function fixture() {
  const project = await store.createProject({ name: `Board production ${randomUUID()}`, kind: 'visual', castPolicy: 'none', targetDurationSeconds: 36 });
  await store.createStoryboardBoard(project.id, 'Four connected panels');
  for (let index = 0; index < 4; index++) await store.addStoryboardPanel(project.id, { beat: `Panel ${index + 1}`, sketchPrompt: 'An empty stone room with a dark glass bulb and a horizontal metal shaft.', sceneNumber: index < 2 ? 1 : 2, holdSeconds: 9 });
  return store.getProjectReadOnly(project.id);
}
/* A settled sketch on every panel, through the store's own claim and adoption, as a sketch Run leaves it. */
async function drawEveryPanel(projectId) {
  const { storyboardPanelCurrentSourceSha256 } = await import('@/lib/projects/storyboard-panel-workflow-package-server');
  for (const { id } of (await store.getProject(projectId)).storyboardBoard.panels) {
    const project = await store.getProject(projectId), board = project.storyboardBoard, runId = randomUUID();
    const sha = await storyboardPanelCurrentSourceSha256(project, board, board.panels.find(panel => panel.id === id));
    assert.equal((await store.claimStoryboardPanelRender(projectId, id, runId, sha)).outcome, 'claimed');
    const ref = { filename: `panel-${runId}.png`, subfolder: 'storyboard', type: 'output' };
    assert.equal((await store.adoptStoryboardPanelRender(projectId, id, runId, sha, { ref, width: 1024, height: 576 })).outcome, 'adopted');
  }
}
function turn(review, text) { return [{ id: review.messageId, role: 'assistant', conversation: { boardProductionReview: review } }, { id: 'actual-user', role: 'user', text: agent(text), conversation: { source: 'agent' } }]; }
function input(project, review, text, requestId = randomUUID()) { return { projectId: project.id, requestId, userMessageId: 'actual-user', assistantMessageId: 'assistant-result', command: typed(agent(text), review) }; }
function owners(review, text, extras = {}) {
  return { messages: async () => turn(review, text), request: () => ({ input: { text: agent(text), boardProduction: { messageId: review.messageId, contentSha256: review.contentSha256, findingsSha256: review.findingsSha256 } } }), ...extras };
}

test('actual Chat104 reads four existing panels independently of production Shots and grants no generation', async () => {
  const project = await fixture(), review = await read(project, 'shown-board');
  assert.deepEqual(typed(agent(actual104)), { kind: 'review-board-production' });
  const result = await execute(input(project, review, actual104), owners(review, actual104));
  assert.equal(result.boardProductionReview.panels.length, 4); assert.equal(project.shots.length, 0);
  assert.match(result.text, /4 panels, 0 production Shots/);
  assert.equal(result.boardProductionReview.panels.every(panel => !panel.image && !panel.built), true);
  assert.equal(result.boardProductionReview.contentSha256, review.contentSha256);
  assert.deepEqual(await store.getProjectReadOnly(project.id), project);
});

test('ordinary explicit Board decisions require exact displayed review and refuse ambiguous, batch or hidden authority', async () => {
  const review = await read(await fixture(), 'shown-board');
  assert.equal(typed(agent('Approve this exact board and build its four Shots.'), review).kind, 'approve-build-board-production');
  assert.equal(typed(agent('Authorize panel 3, one new image.'), review).maxNewRuns, 1);
  for (const text of ['Approve this exact Board.', 'I approve the reviewed storyboard.', 'Should I approve this board?', 'Do not approve this board.', 'Maybe approve this board.', 'Draw all four panels.', 'Draw panel 2 and retry if needed.', 'Approve whatever is current.']) assert.equal(typed(agent(text), review), null, text);
  assert.throws(() => typed(agent('Approve this exact board and build its four Shots.')), /Show the current Board/);
  assert.throws(() => typed(agent('Approve this exact board and build its four Shots.'), { ...review, panels: review.panels.slice(0, 2) }), /does not contain four/);
  assert.throws(() => parse({ ...typed('Draw panel 2, one image.', review), maxNewRuns: 2 }), /bounded action/);
  assert.throws(() => parse({ ...typed('Draw panel 2, one image.', review), actor: 'human' }), /bounded action/);
});

test('exact quoted panel words use the real panel owner, preserving other fields and stale-review protections', async () => {
  const project = await fixture(), review = await read(project, 'shown-board');
  const exact = 'The small mechanical creature reaches the woman\'s knee. The glass bulb is dark; its horizontal metal shaft remains attached.';
  const text = `Replace panel 3 picture words with these exact words: “${exact}”`;
  const request = input(project, review, text), before = structuredClone(project.storyboardBoard.panels[2]);
  const result = await execute(request, owners(review, text));
  assert.equal(result.panel.sketchPrompt, exact);
  const after = await store.getProjectReadOnly(project.id), expected = { ...before, sketchPrompt: exact, updatedAt: after.storyboardBoard.panels[2].updatedAt };
  assert.deepEqual(after.storyboardBoard.panels[2], expected);
  assert.deepEqual(after.storyboardBoard.panels.filter(panel => panel.id !== before.id), project.storyboardBoard.panels.filter(panel => panel.id !== before.id));
  assert.equal(after.shots.length, 0); assert.match(result.text, /Simulated filmmaker/);
  let writes = 0;
  await assert.rejects(execute(request, owners(review, text, { updatePanel: async () => { writes++; } })), /Board changed/);
  assert.equal(writes, 0);
  assert.throws(() => typed('Change panel 3 picture words to make it good.', review), /exact quoted/);
  assert.throws(() => typed('Replace panel 3 picture words with these exact words: missing quotes', review), /exact quoted/);
  const racing = await fixture(), freshReview = await read(racing, 'racing-board'), racingText = `Replace panel 1 picture words with these exact words: “${exact}”`;
  const updatePanel = async (...args) => {
    await store.updateStoryboardPanel(args[0], args[1], { motion: 'The light brightens.' });
    return store.updateStoryboardPanel(...args);
  };
  await assert.rejects(execute(input(racing, freshReview, racingText), owners(freshReview, racingText, { updatePanel })), /reviewed panel changed/);
  const preserved = (await store.getProjectReadOnly(racing.id)).storyboardBoard.panels[0];
  assert.equal(preserved.sketchPrompt, racing.storyboardBoard.panels[0].sketchPrompt); assert.equal(preserved.motion, 'The light brightens.');
});

test('canonical approval builds exactly four Shots, replay preserves them, and missing frozen browser binding cannot approve', async () => {
  // Drawn first, because a board is approved only once every panel is sketched.
  const undrawn = await fixture();
  await drawEveryPanel(undrawn.id);
  const project = await store.getProjectReadOnly(undrawn.id), review = await read(project, 'shown-board'), text = 'Approve this exact board and build its four Shots.', request = input(project, review, text);
  await assert.rejects(execute(request, owners(review, text, { request: () => ({ input: { text: agent(text) } }) })), /freeze the exact displayed/);
  const built = await execute(request, owners(review, text)); assert.equal(built.result.outcome, 'built');
  const after = await store.getProjectReadOnly(project.id); assert.equal(after.shots.length, 4); assert.ok(after.shots.every(shot => !shot.keyframe && !shot.clip));
  assert.deepEqual(after.storyboardBoard.approval.decisionSource, { actor: 'agent', requestId: request.requestId, userMessageId: 'actual-user' });
  const repeated = await execute(request, owners(review, text)); assert.equal(repeated.result.outcome, 'already-built');
  assert.deepEqual((await store.getProjectReadOnly(project.id)).shots, after.shots);
  const wrongTurn = owners(review, text, { messages: async () => turn(review, 'Should I approve this exact board?') });
  await assert.rejects(execute(request, wrongTurn), /recorded filmmaker/);
});

test('real Board approval owner rejects invented reviewer identity or missing source hashes before recording approval', async () => {
  const project = await fixture(), review = await read(project, 'shown-board');
  const decisionSource = { actor: 'agent', requestId: 'recorded-review-request', userMessageId: 'actual-user' };
  const hashes = { expectedContentSha256: review.contentSha256, expectedFindingsSha256: review.findingsSha256 };
  for (const options of [
    { ...hashes, decisionSource: { ...decisionSource, actor: 'llm' } },
    { decisionSource },
    { expectedContentSha256: review.contentSha256, decisionSource },
    { expectedFindingsSha256: review.findingsSha256, decisionSource },
  ]) {
    await assert.rejects(store.setStoryboardBoardApproval(project.id, true, options), /exact displayed source and actual conversation reviewer/);
    assert.deepEqual(await store.getProjectReadOnly(project.id), project);
  }
});

test('one sketch reserves one exact source Run, replays terminal receipts, and never retries or adds a variant', async () => {
  const project = await fixture(), review = await read(project, 'shown-board'), text = 'Draw panel 2, one image.', request = input(project, review, text, 'one-image-request');
  let job = null, creates = 0, admissions = 0;
  const deps = owners(review, text, { job: id => job?.id === id ? job : null, projection: async () => ({ phase: job ? 'queued' : 'idle', runId: job?.id ?? null, error: null }),
    sketch: async (target, options) => { admissions++; options.createAdmitting({ projectId: target.projectId, resourceType: 'storyboard-panel', resourceId: target.panelId, payload: { resource: { sourceSha256: request.command.sourceSha256 } } }); return { phase: 'queued', runId: job.id, panel: project.storyboardBoard.panels[1], error: null }; },
    createAdmitting: value => { creates++; job = { ...value, status: 'queued', createdAt: '2026-10-21T00:00:00.000Z', startedAt: null, finishedAt: null }; return job; } });
  const result = await execute(request, deps); assert.equal(result.runId, runId(project.id, request.requestId)); assert.equal(creates, 1); assert.equal(admissions, 1);
  assert.equal(result.boardProductionReview.panels[1].job.id, job.id);
  for (const status of ['running', 'succeeded', 'failed']) { job.status = status; const replay = await execute({ ...request, recovering: true }, deps); assert.equal(replay.replayed, true); assert.equal(replay.boardProductionReview.panels[1].job.status, status); }
  assert.equal(creates, 1); assert.equal(admissions, 1);
  job.payload.resource.sourceSha256 = 'f'.repeat(64);
  await assert.rejects(execute({ ...request, recovering: true }, deps), /another source/); assert.equal(creates, 1);
  assert.match(runId(project.id, 'one'), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.notEqual(runId(project.id, 'one'), runId(project.id, 'two'));
  const noRun = owners(review, text, { job: () => null, sketch: async () => assert.fail('No retry') });
  await assert.rejects(execute({ ...request, recovering: true }, noRun), /no committed Run/);
});

test('compiled source drift, active sketch, failed prior Run and reference-engine limits refuse before admission', async () => {
  const project = await fixture(), review = await read(project, 'shown-board'), text = 'Draw panel 2, one image.', request = input(project, review, text);
  let creates = 0;
  const base = owners(review, text, { job: () => null, createAdmitting: () => { creates++; throw Error('Must not admit'); },
    sketch: async (target, options) => options.createAdmitting({ projectId: target.projectId, resourceId: target.panelId, payload: { resource: { sourceSha256: 'f'.repeat(64) } } }) });
  await assert.rejects(execute(request, base), /compiled sketch differs/);
  for (const phase of ['queued', 'rendering', 'failed']) await assert.rejects(execute(request, { ...base, projection: async (_p, id) => ({ phase: phase === 'failed' && id !== request.command.panelId ? 'idle' : phase, runId: 'existing', error: null }) }), /already queued|already.*running|previous Run failed/);
  const reference = { ...review, panels: review.panels.map(row => ({ ...row, engine: 'reference' })) };
  await assert.rejects(execute(input(project, reference, text), owners(reference, text, { job: () => null })), /reference-sketch lane/);
  assert.equal(creates, 0);
});

test('planned Film picture edits preview through the real editor and save only the exact conversationally accepted version', async t => {
  const { registerFilmPlanStages } = await import('@/lib/projects/planning/stages/film-plan');
  const off = registerFilmPlanStages(); t.after(off);
  const f = await film.fixture(); await film.projectAll(f);
  const project = await store.getProjectReadOnly(f.project.id), review = await read(project, 'shown-film-board');
  const panel = project.storyboardBoard.panels[0], base = film.artifacts.getPlanningArtifact(panel.film.artifactId);
  const exact = 'The man stands beside the steel door, leaving the horizontal metal shaft attached.';
  const text = `Replace panel 1 picture words with these exact words: “${exact}”`;
  const count = () => film.artifacts.listPlanningArtifactVersions(project.id, 'film.shots', base.key).length;
  const before = structuredClone(project), versions = count();
  const prepared = await execute(input(project, review, text), owners(review, text, { updatePanel: async () => assert.fail('Planned Film panels must use the canonical version editor') }));
  const packet = prepared.boardPictureEditReview;
  assert.ok(packet); assert.equal(packet.proposed.words, exact); assert.equal(packet.original.words, base.content.plan.shots[0].visual.words);
  const expected = structuredClone(base.content.plan); expected.shots[0].visual.words = exact;
  assert.deepEqual(packet.content.plan, expected);
  assert.deepEqual(packet.content.preview.shots.map(row => row.seed), base.content.preview.shots.map(row => row.seed));
  assert.deepEqual(packet.content.preview.names, base.content.preview.names); assert.equal(packet.content.preview.runSeed, base.content.preview.runSeed);
  assert.equal(packet.proposed.motionInstruction, packet.content.preview.shots[0].motionInstruction);
  assert.equal(packet.proposed.stillInstruction, packet.content.preview.shots[0].stillInstruction);
  assert.equal(count(), versions); assert.deepEqual(await store.getProjectReadOnly(project.id), before);
  const wideText = `${text} Set wide framing.`;
  const wide = await execute(input(project, review, wideText), owners(review, wideText));
  assert.deepEqual(wide.boardPictureEditReview.content.plan.shots[0].visual.frame, { kind: 'open', distance: 'wide' });
  assert.equal(count(), versions);
  const unknownProp = `${text} Omit the illuminated glass bulb detail.`;
  await assert.rejects(execute(input(project, review, unknownProp), owners(review, unknownProp)), /exact recorded prop phrase/);
  const acceptText = 'Accept this exact picture change', command = typed(agent(acceptText), review, packet);
  const request = { projectId: project.id, requestId: 'accept-picture-source-bound', userMessageId: 'actual-user', assistantMessageId: 'saved-picture-board', command };
  const acceptance = { messages: async () => [{ id: packet.messageId, role: 'assistant', conversation: { boardPictureEditReview: packet } }, { id: 'actual-user', role: 'user', text: agent(acceptText) }],
    request: () => ({ input: { text: agent(acceptText), boardPictureEdit: command.binding } }) };
  const { directorBoardPictureEditReviewFromMessages } = await import('@/lib/director/board-production-commands');
  const wrongBinding = { ...command.binding, previewSha256: 'f'.repeat(64) };
  assert.equal(directorBoardPictureEditReviewFromMessages(await acceptance.messages(), wrongBinding), null);
  await assert.rejects(execute({ ...request, command: { ...command, binding: wrongBinding } }, { ...acceptance, request: () => ({ input: { text: agent(acceptText), boardPictureEdit: wrongBinding } }) }), /exact picture-change preview/);
  assert.equal(count(), versions);
  await assert.rejects(execute(request, { ...acceptance, request: () => ({ input: { text: agent(acceptText) } }) }), /freeze the displayed/);
  let commits = 0;
  const { savePlanningArtistEdit } = await import('@/lib/projects/planning/planning-route-server');
  const saved = await execute(request, { ...acceptance, saveEdit: async (...args) => { commits++; assert.deepEqual(args[2].content, packet.content); assert.equal(args[3].operation.actor, 'agent'); assert.equal(args[3].operation.userMessageId, 'actual-user'); return savePlanningArtistEdit(...args); } });
  assert.equal(saved.result.body.projection.status, 'done'); assert.equal(saved.result.body.artifact.status, 'accepted'); assert.equal(saved.result.body.artifact.locked, true);
  assert.deepEqual(saved.result.body.artifact.content, packet.content); assert.equal(count(), versions + 1); assert.equal(commits, 1);
  assert.equal(film.artifacts.getPlanningArtifact(base.id).contentSha, base.contentSha);
  const after = await store.getProjectReadOnly(project.id); assert.equal(after.shots.length, 0);
  assert.equal(after.storyboardBoard.panels.find(row => row.film.shotId === panel.film.shotId).sketchPrompt, packet.proposed.sketchPrompt);
  const replay = await execute({ ...request, recovering: true }, acceptance);
  assert.equal(replay.result.body.artifact.id, saved.result.body.artifact.id); assert.equal(count(), versions + 1);
  const current = await store.getProjectReadOnly(project.id);
  const historical = await execute({ ...request, recovering: true }, { ...acceptance, saveEdit: async () => ({ body: { artifact: saved.result.body.artifact, projection: { status: 'none' }, replayed: true } }) });
  assert.match(historical.text, /newer current Board was preserved without reprojection/);
  assert.doesNotMatch(historical.text, /projection owner updated the Board/);
  assert.deepEqual(await store.getProjectReadOnly(project.id), current); assert.equal(count(), versions + 1);
  assert.equal(typed(agent('Should I accept this exact picture change?'), review, packet), null);
  assert.throws(() => typed(agent('Accept this exact picture change')), /exact picture-change preview/);
});
