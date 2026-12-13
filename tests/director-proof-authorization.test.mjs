import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'director-proof-authority-'));
process.env.ZB_TEST_PROJECT_DATA_DIR = sandbox;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = sandbox;
process.env.COCKPIT_DB_PATH = path.join(sandbox, 'cockpit.db');
const { executeDirectorProofCommand, advanceDirectorProofAuthorizations, readDirectorProofAuthorizations, extendDirectorProofBudget } = await import('@/lib/director/proof-authorization-server');
const { appendDirectorMessage } = await import('@/lib/projects/director');
const { storyboardConceptSourceSnapshot, storyboardConceptSourceSha256 } = await import('@/lib/projects/storyboard-concept-contract');
after(() => fs.rm(sandbox, { recursive: true, force: true }));
const copy = value => structuredClone(value);

function harness({ frames = 2, maxNewRuns = 2, stage = 'film-look', projectId = 'proof-project' } = {}) {
  const binding = { messageId: 'exact-question', projectId, stage, key: '', artifactId: 'artifact', artifactVersion: 2,
    contentSha: 'a'.repeat(64), inputsSha: 'b'.repeat(64) };
  const artifact = { id: 'artifact', projectId, kind: stage === 'film-look' ? 'film.look' : 'film.notes', key: '',
    version: 2, contentSha: binding.contentSha, inputsSha: binding.inputsSha, status: stage === 'film-notes' ? 'accepted' : 'draft' };
  const artifacts = new Map([[artifact.id, artifact]]), authorizations = new Map(), jobs = new Map();
  const concepts = Array.from({ length: frames }, (_, i) => ({ id: `concept-${i}`, title: `Frame ${i + 1}`,
    tags: ['photograph'], target: ['a corridor'], design: `a steel door ${i}`, style: ['pale light'], seed: i + 1,
    engine: 'z-image-turbo', art: null, artRunId: null, renderError: null }));
  const calls = { admissions: [], killed: [], prepares: [], wakes: 0, planner: 0 };
  let authorized = true, validationError = null;
  const deps = {
    records: p => [...authorizations.values()].filter(a => !p || a.projectId === p).map(copy),
    read: id => authorizations.has(id) ? copy(authorizations.get(id)) : null,
    save: (next, previous) => {
      const current = authorizations.get(next.authorizationId);
      if (previous ? JSON.stringify(current) !== JSON.stringify(previous) : !!current) return false;
      authorizations.set(next.authorizationId, copy(next)); return true;
    },
    authorized: () => authorized,
    project: async id => id === projectId ? { id, name: 'Proof fixture', shots: [], storyboardBoard: { concepts } } : null,
    board: async () => ({ concepts }), artifact: id => artifacts.get(id) ?? null,
    versions: () => [...artifacts.values()].filter(a => a.kind === 'film.look'), plannerJob: () => null,
    validate: async () => { if (validationError) throw Error(validationError); },
    prepare: async (_p, _a, letter) => { calls.prepares.push(letter); return concepts.map(c => c.id); },
    queuePitches: async () => { calls.planner++; return 'planner-job'; },
    active: id => [...jobs.values()].find(j => j.resourceId === id && ['admitting', 'queued', 'claimed', 'running'].includes(j.status)) ?? null,
    latest: id => [...jobs.values()].filter(j => j.resourceId === id).at(-1) ?? null,
    job: id => jobs.get(id) ?? null,
    admit: async (p, id, permitted) => {
      assert.equal(permitted(), true, 'the actual admission boundary retains current authorization');
      calls.admissions.push(id); const job = makeJob(id, 'queued'); jobs.set(job.id, job); return job.id;
    },
    kill: async id => { calls.killed.push(id); jobs.get(id).status = 'stopped'; },
    wake: async () => { calls.wakes++; },
  };
  function makeJob(id, status) {
    const concept = concepts.find(c => c.id === id), snapshot = storyboardConceptSourceSnapshot(projectId, concept);
    return { id: `run-${id}`, kind: 'workflow-package', projectId: '__library__', resourceType: 'storyboard-concept', resourceId: id,
      createdAt: new Date().toISOString(), status, result: {}, lastError: null,
      payload: { resource: { id, sourceSnapshot: snapshot, sourceSha256: storyboardConceptSourceSha256(snapshot) } } };
  }
  const input = { projectId, requestId: 'one-artist-request', userMessageId: 'artist-turn', binding,
    command: { kind: 'authorize-proofs', binding, letters: ['A'], maxNewRuns, engine: 'z-image-turbo' } };
  const current = () => [...authorizations.values()][0];
  const advance = (owned = true) => advanceDirectorProofAuthorizations(() => owned, deps);
  const complete = id => {
    const job = jobs.get(`run-${id}`); job.status = 'succeeded';
    const c = concepts.find(c => c.id === id); c.art = { runId: job.id, ref: { filename: `${id}.png`, subfolder: '', type: 'output' },
      width: 1344, height: 768, sourceSha256: job.payload.resource.sourceSha256, settledAt: new Date().toISOString() };
  };
  return { deps, binding, input, artifact, artifacts, authorizations, concepts, jobs, calls, makeJob, current, advance, complete,
    authorize: () => executeDirectorProofCommand(input, deps),
    revokeUser: () => { authorized = false; }, failValidation: error => { validationError = error; } };
}

test('no recorded proof authorization never admits, prepares or invents a render budget', async () => {
  const h = harness(); await h.advance(); assert.deepEqual(h.calls.admissions, []); assert.deepEqual(h.calls.prepares, []);
});
test('a cast blocker refuses the explicit GPU request before a grant, preparation or admission', async () => {
  const h = harness(); h.failValidation('Zero ID is absent from the recorded library.');
  await assert.rejects(h.authorize(), /Zero ID/); assert.equal(h.authorizations.size, 0); assert.deepEqual(h.calls.admissions, []);
});
test('the exact displayed artifact and an actual artist turn are both required', async () => {
  const stale = harness(); stale.artifact.contentSha = 'c'.repeat(64);
  await assert.rejects(stale.authorize(), /version changed/); assert.equal(stale.authorizations.size, 0);
  const noUser = harness(); noUser.revokeUser(); await assert.rejects(noUser.authorize(), /explicit artist turn/);
  assert.equal(noUser.authorizations.size, 0);
});
test('serial admission charges each missing image once, and a restarted worker recovers its same Run', async () => {
  const h = harness(); await h.authorize(); await h.advance(); await h.advance(); await h.advance();
  assert.deepEqual(h.calls.admissions, ['concept-0']); assert.equal(h.current().usedRuns, 1);
  const lost = h.current(); h.authorizations.set(lost.authorizationId, { ...lost, status: 'admitting', members: lost.members.map(m => ({ ...m, runId: null })) });
  await h.advance(); assert.deepEqual(h.calls.admissions, ['concept-0']); assert.equal(h.current().members[0].runId, 'run-concept-0');
  await h.advance(); assert.deepEqual(h.calls.admissions, ['concept-0'], 'queued first child blocks its successor');
  h.complete('concept-0'); await h.advance(); await h.advance(); await h.advance();
  assert.deepEqual(h.calls.admissions, ['concept-0', 'concept-1']); assert.equal(h.current().usedRuns, 2);
});
test('matching existing proof art is reused without a new admission or budget charge', async () => {
  const h = harness({ frames: 1 }); const job = h.makeJob('concept-0', 'succeeded'); h.jobs.set(job.id, job); h.complete('concept-0');
  await h.authorize(); await h.advance(); await h.advance(); await h.advance();
  assert.deepEqual(h.calls.admissions, []); assert.equal(h.current().usedRuns, 0); assert.equal(h.current().status, 'completed');
});
test('new-Run budget exhaustion stops the successor while preserving the completed image', async () => {
  const h = harness({ maxNewRuns: 1 }); await h.authorize(); await h.advance(); await h.advance(); await h.advance();
  h.complete('concept-0'); await h.advance(); await h.advance();
  assert.equal(h.current().status, 'budget-exhausted'); assert.deepEqual(h.calls.admissions, ['concept-0']); assert.ok(h.concepts[0].art);
});
test('an explicit source-bound increment resumes only the same exhausted outstanding proof targets and preserves its v1 cap', async () => {
  const h=harness({maxNewRuns:1});await h.authorize();await h.advance();await h.advance();await h.advance();
  h.complete('concept-0');await h.advance();await h.advance();
  assert.equal(h.current().status,'budget-exhausted');const original=copy(h.current()),increments=[];
  h.deps.budget=a=>{const additionalNewRuns=increments.reduce((sum,row)=>sum+row.additionalNewRuns,0);return {baseMaxNewRuns:a.maxNewRuns,additionalNewRuns,effectiveMaxNewRuns:a.maxNewRuns+additionalNewRuns,usedRuns:a.usedRuns,remainingNewRuns:Math.max(0,a.maxNewRuns+additionalNewRuns-a.usedRuns),increments};};
  h.deps.increment=input=>{const row={...input,incrementId:'increment',createdAt:new Date().toISOString()};increments.push(row);return row;};
  const input={projectId:original.projectId,authorizationId:original.authorizationId,authorizationSha:original.authorizationSha,requestId:'explicit-extra',userMessageId:'new-artist-turn',additionalNewRuns:1};
  await extendDirectorProofBudget(input,h.deps);await extendDirectorProofBudget(input,h.deps);
  assert.equal(increments.length,1);assert.equal(h.current().maxNewRuns,1);assert.equal(h.current().authorizationSha,original.authorizationSha);
  assert.deepEqual(h.current().members,original.members);assert.equal(h.current().status,'ready');
  await h.advance();await h.advance();assert.deepEqual(h.calls.admissions,['concept-0','concept-1']);assert.equal(h.current().usedRuns,2);
  h.complete('concept-1');await h.advance();await h.advance();assert.equal(h.current().status,'completed');
});
test('the real ledger retains a v1 proof grant after its explicit increment permits used Runs above the original cap',async()=>{
  const h=harness({maxNewRuns:1,projectId:'real-proof-increment-project'});
  const actor=await appendDirectorMessage(h.input.projectId,{role:'user',shotId:null,shotLabel:null,text:'Authorize A concept proofs, at most one new image.'});
  const {records,read,save,authorized,...owners}=h.deps;
  await executeDirectorProofCommand({...h.input,userMessageId:actor.id},owners);
  const advance=()=>advanceDirectorProofAuthorizations(()=>true,owners);
  await advance();await advance();await advance();h.complete('concept-0');await advance();await advance();
  const original=readDirectorProofAuthorizations(h.input.projectId)[0];assert.equal(original.status,'budget-exhausted');assert.equal(original.usedRuns,1);
  const extra=await appendDirectorMessage(h.input.projectId,{role:'user',shotId:null,shotLabel:null,text:'Authorize exactly one additional proof for the same outstanding target.'});
  const input={projectId:h.input.projectId,authorizationId:original.authorizationId,authorizationSha:original.authorizationSha,requestId:'one-explicit-increment',userMessageId:extra.id,additionalNewRuns:1};
  await extendDirectorProofBudget(input,owners);await extendDirectorProofBudget(input,owners);
  await advance();await advance();h.complete('concept-1');await advance();await advance();
  const current=readDirectorProofAuthorizations(h.input.projectId)[0];
  assert.equal(current.status,'completed');assert.equal(current.usedRuns,2);assert.equal(current.maxNewRuns,1);
  assert.equal(current.effectiveMaxNewRuns,2);assert.equal(current.remainingNewRuns,0);assert.equal(current.authorizationSha,original.authorizationSha);
  assert.deepEqual(h.calls.admissions,['concept-0','concept-1']);
});
test('a proof increment cannot cross projects, revive refusals or authorize changed targets', async()=>{
  for(const status of ['failed','guardian-refused','cancelled','completed']){
    const h=harness();await h.authorize();const a=h.current();h.authorizations.set(a.authorizationId,{...a,status});let writes=0;h.deps.increment=()=>{writes++;};
    await assert.rejects(extendDirectorProofBudget({projectId:a.projectId,authorizationId:a.authorizationId,authorizationSha:a.authorizationSha,requestId:'extra',userMessageId:'artist',additionalNewRuns:1},h.deps),/exhausted proof group/);assert.equal(writes,0);
  }
  const h=harness({maxNewRuns:1});await h.authorize();await h.advance();await h.advance();await h.advance();h.complete('concept-0');await h.advance();await h.advance();
  const a=h.current(),input={projectId:a.projectId,authorizationId:a.authorizationId,authorizationSha:a.authorizationSha,requestId:'extra',userMessageId:'artist',additionalNewRuns:1};
  await assert.rejects(extendDirectorProofBudget({...input,projectId:'another-project'},h.deps),/source changed/);
  h.concepts[1].design='A different source';await assert.rejects(extendDirectorProofBudget(input,h.deps),/target changed/);
  assert.deepEqual(h.calls.admissions,['concept-0']);
});
test('a guardian refusal stops the group and never re-admits that child or its successor', async () => {
  const h = harness(); await h.authorize(); await h.advance(); await h.advance(); await h.advance();
  const job = h.jobs.get('run-concept-0'); job.status = 'failed'; job.lastError = 'Guardian refused memory admission.';
  job.result = { workflowPackageTerminalIntent: { kind: 'guardian-refused' } };
  await h.advance(); await h.advance(); assert.equal(h.current().status, 'guardian-refused'); assert.deepEqual(h.calls.admissions, ['concept-0']);
});
test('cancellation revokes the durable grant before delegating its exact child to the queue owner', async () => {
  const h = harness(); await h.authorize(); await h.advance(); await h.advance(); await h.advance();
  h.deps.kill = async id => { assert.equal(h.current().status, 'cancelled'); h.calls.killed.push(id); };
  await executeDirectorProofCommand({ projectId: h.input.projectId, requestId: 'cancel', userMessageId: 'cancel-turn',
    command: { kind: 'cancel-proofs', authorizationId: h.current().authorizationId } }, h.deps);
  await h.advance(); assert.deepEqual(h.calls.killed, ['run-concept-0']); assert.deepEqual(h.calls.admissions, ['concept-0']);
});
test('revocation during compile fails the admission fence and cannot overwrite the cancelled grant', async () => {
  const h = harness(); await h.authorize(); await h.advance(); await h.advance();
  h.deps.admit = async (_p, _c, permitted) => {
    const before = h.current(); h.authorizations.set(before.authorizationId, { ...before, status: 'cancelled' });
    assert.equal(permitted(), false); throw Error('Cancelled before creating the Run.');
  };
  await h.advance(); assert.equal(h.current().status, 'cancelled'); assert.deepEqual(h.calls.admissions, []);
});
test('changed inputs, missing authorization and superseded worker generation cannot admit successors', async () => {
  const changed = harness(); await changed.authorize(); await changed.advance(); changed.concepts[0].design = 'a different door'; await changed.advance();
  assert.equal(changed.current().status, 'blocked'); assert.deepEqual(changed.calls.admissions, []);
  const noUser = harness(); await noUser.authorize(); noUser.revokeUser(); await noUser.advance();
  assert.equal(noUser.current().status, 'blocked'); assert.deepEqual(noUser.calls.admissions, []);
  const staleWorker = harness(); await staleWorker.authorize(); await staleWorker.advance(false); assert.deepEqual(staleWorker.calls.prepares, []);
});
test('the same artist request is idempotent, and another active grant cannot bypass its budget', async () => {
  const h = harness(); const first = await h.authorize(); const second = await h.authorize();
  assert.equal(first.authorizationId, second.authorizationId); assert.equal(h.authorizations.size, 1);
  await assert.rejects(executeDirectorProofCommand({ ...h.input, requestId: 'second-request' }, h.deps), /already active/);
});
test('accepted Notes can authorize a bounded future visual phase without hidden acceptance or duplicate planning', async () => {
  const h = harness({ stage: 'film-notes' }); h.artifact.status = 'draft'; await assert.rejects(h.authorize(), /accept these exact Film Notes/);
  h.deps.plannerJob = () => ({ id: 'planner-job', status: 'queued', artifactId: null, error: null });
  h.artifact.status = 'accepted'; await h.authorize(); assert.equal(h.current().status, 'waiting-planner'); assert.equal(h.calls.planner, 1);
  await h.advance(); assert.deepEqual(h.calls.admissions, []); await h.authorize(); assert.equal(h.calls.planner, 1);
});
test('stopping a visual phase revokes its grant before stopping its exact associated Planner job', async () => {
  const h = harness({ stage: 'film-notes' });
  h.deps.plannerJob = () => ({ id: 'planner-job', projectId: h.input.projectId, stage: 'film-look', status: 'queued' });
  h.deps.kill = async id => { assert.equal(h.current().status, 'cancelled'); h.calls.killed.push(id); };
  await h.authorize();
  await executeDirectorProofCommand({ projectId: h.input.projectId, requestId: 'stop-phase', userMessageId: 'stop-turn',
    command: { kind: 'cancel-proofs', authorizationId: h.current().authorizationId } }, h.deps);
  await h.advance(); assert.deepEqual(h.calls.killed, ['planner-job']); assert.deepEqual(h.calls.admissions, []);
});
test('the real existing ledger transaction persists one bounded grant and reloads it without admission', async () => {
  const h = harness({ frames: 1 });
  const actor = await appendDirectorMessage(h.input.projectId, { role: 'user', shotId: null, shotLabel: null,
    text: 'Authorize A concept proofs, with at most 2 new images.' });
  const { save, read, records, authorized, ...owners } = h.deps;
  const input = { ...h.input, requestId: 'real-ledger-grant', userMessageId: actor.id };
  const first = await executeDirectorProofCommand(input, owners);
  const replay = await executeDirectorProofCommand(input, owners);
  assert.equal(first.authorizationId, replay.authorizationId);
  const rows = readDirectorProofAuthorizations(h.input.projectId);
  assert.equal(rows.length, 1); assert.equal(rows[0].maxNewRuns, 2); assert.equal(rows[0].usedRuns, 0);
  assert.equal(rows[0].status, 'authorized'); assert.equal(rows[0].completedImages, 0);
  assert.deepEqual(h.calls.admissions, []); assert.deepEqual(h.calls.prepares, []);
});
test('the real admission adapter refuses child creation when authorization is revoked during graph preparation', async t => {
  const h = harness({ frames: 1 }); let childrenCreated = 0;
  const compiler = mock.module('@/lib/projects/storyboard-concept-workflow-package-server', { namedExports: {
    admitStoryboardConceptPreview: async (_input, owners) => {
      const before = h.current(); h.authorizations.set(before.authorizationId, { ...before, status: 'cancelled' });
      const child = owners.createAdmitting({});
      return { runId: child.id };
    },
  } });
  const store = mock.module('@/lib/projects/gpu-job-store', { namedExports: {
    createWorkflowPackageJobAdmitting: () => { childrenCreated++; return { id: 'must-not-exist' }; },
  } });
  t.after(() => { compiler.restore(); store.restore(); });
  await h.authorize(); await h.advance(); await h.advance();
  const { admit, ...owners } = h.deps;
  await advanceDirectorProofAuthorizations(() => true, owners);
  assert.equal(childrenCreated, 0); assert.equal(h.current().status, 'cancelled');
});
