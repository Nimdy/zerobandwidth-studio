import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as routes from '@/lib/projects/project-keyframe-workflow-package-route-server';
import { admitProjectKeyframeArtistWorkflowPackage } from '@/lib/projects/project-keyframe-artist-workflow-package-server';
import { mkProject, mkShot } from './helpers.mjs';
import { artistDirection } from './artist-direction-fixture.mjs';
import { getJob } from '@/lib/projects/gpu-job-store';
import { compileWorkflowPackage } from '@/lib/comfy/workflow-package-server';

function fixture() {
  const directionA = artistDirection([], 'The exact first approved instruction.');
  const directionB = artistDirection([], 'A different, newly accepted direction.');
  const shot = { ...mkShot({ id: 'shot', index: 1 }), stillDirection: directionB };
  return { directionA, directionB, shot, project: mkProject([shot], { id: `fence-${randomUUID()}` }) };
}

test('artist admission rejects displayed direction A when B is current before compilation, staging or a durable Run', async () => {
  const { directionA, project, shot } = fixture(); const runId = randomUUID();
  let compiled = 0;
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: shot.id, expectedDirectionRevision: directionA.revision }, {
    getProject: async () => structuredClone(project),
    compile: async () => { compiled++; throw new Error('No preparation should run for stale displayed direction.'); },
    stageInput: async () => assert.fail('stale direction must not stage images'),
    createAdmitting: () => assert.fail('stale direction must not create a Run'),
    ensureWorker: () => assert.fail('stale direction must not start the worker'),
    randomUuid: () => runId,
  }), error => error.code === 'source-conflict' && /displayed|accepted direction changed/i.test(error.message));
  assert.equal(compiled, 0);
  assert.equal(getJob(runId), null);
});

test('canonical artist route forwards the displayed revision into actual admission and refuses stale A against B', async () => {
  assert.equal(typeof routes.parseProjectKeyframeArtistRenderRequest, 'function');
  const { directionA, project, shot } = fixture();
  let compiled = 0; const calls = [];
  const handlers = routes.createProjectKeyframeWorkflowPackageRouteHandlers({
    parseRequest: routes.parseProjectKeyframeArtistRenderRequest,
    admit: async input => { calls.push(input); return admitProjectKeyframeArtistWorkflowPackage(input, {
      getProject: async () => structuredClone(project),
      compile: async () => { compiled++; throw new Error('unexpected preparation'); },
      ensureWorker: () => assert.fail('stale direction must not start the worker'),
    }); },
  });
  const result = await handlers.POST(new Request('http://test', { method: 'POST', body: JSON.stringify({ expectedDirectionRevision: directionA.revision }) }), { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) });
  assert.equal(result.status, 409);
  assert.match((await result.json()).error, /displayed|accepted direction changed/i);
  assert.deepEqual(calls, [{ projectId: project.id, shotId: shot.id, expectedDirectionRevision: directionA.revision }]);
  assert.equal(compiled, 0);
});

test('a matching displayed revision creates the real Run and receipt without adding request metadata to hashed intent', async () => {
  const { directionB, project, shot } = fixture(); const runId = randomUUID();
  let result;
  await assert.doesNotReject(async () => { result = await admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: shot.id, expectedDirectionRevision: directionB.revision }, {
    getProject: async () => structuredClone(project), randomUuid: () => runId,
    compile: request => compileWorkflowPackage(request),
    claimShot: async () => ({ outcome: 'claimed', shot }), ensureWorker() {},
    project: async () => ({ runId, shot, phase: 'queued' }),
  }); });
  assert.equal(result.runId, runId);
  const job = getJob(runId);
  assert.equal(job.status, 'queued');
  assert.deepEqual(job.payload.recipe, { id: 'project-keyframe-artist-intent', version: '1' });
  assert.equal(job.payload.intent.directionRevision, directionB.revision);
  assert.equal(job.payload.bindings.find(binding => binding.slotId === 'prompt').value, directionB.exactInstruction);
  assert.equal(JSON.stringify(job.payload).includes('expectedDirectionRevision'), false);
});

test('a displayed direction that changes during compilation still fails the existing source CAS before Run creation', async () => {
  const { directionA, directionB, project, shot } = fixture();
  shot.stillDirection = directionA;
  const runId = randomUUID();
  let compiled = 0;
  await assert.rejects(admitProjectKeyframeArtistWorkflowPackage({ projectId: project.id, shotId: shot.id, expectedDirectionRevision: directionA.revision }, {
    getProject: async () => structuredClone(project), randomUuid: () => runId,
    compile: async request => { const result = await compileWorkflowPackage(request); compiled++; shot.stillDirection = directionB; return result; },
    createAdmitting: () => assert.fail('changed direction must not create a Run'),
    ensureWorker: () => assert.fail('changed direction must not start the worker'),
  }), error => error.code === 'source-conflict');
  assert.equal(compiled, 1);
  assert.equal(getJob(runId), null);
});
