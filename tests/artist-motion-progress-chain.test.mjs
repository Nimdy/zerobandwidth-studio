import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, renderedNodes, renderedText } from './component-runtime.mjs';
import { mkProject, mkShot, ref } from './helpers.mjs';
import { readLtxShotWorkflowPackages } from '@/lib/projects/ltx-shot-package-server';
import { projectWithLiveRenderState } from '@/lib/projects/project-render-state';
import { viewUrl } from '@/lib/api-client';

/** The take on the artist's motion screen (2026-11-16: a video on the screen itself, not the stacked card's preview box). */
const takeOnScreen = (tree) => { const screen = renderedNodes(tree, n => n.props['data-production-screen'] !== undefined)[0]; return screen ? renderedNodes(screen, n => n.type === 'video')[0] : undefined; };

const packages = await readLtxShotWorkflowPackages();
const RUN = 'live-clip-run';
async function mountedChain(t, initialLifecycle = 'running', shotOverrides = {}) {
  let now = Date.parse('2026-09-08T14:33:18.634Z');
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  t.mock.method(Date, 'now', () => now);
  const raw = mkProject([{ ...mkShot({ id: 'shot', width: 1920, height: 1088, keyframe: ref('accepted-still.png') }),
    status: 'queued', stage: 'clip', promptId: RUN, keyframeRunId: null, clipRunId: null,
    motionPrompt: 'The camera moves around the light sculpture.', ...shotOverrides }], { id: 'project', castPolicy: 'none' });
  const server = { raw, runId: RUN, nextProjectRead: null, deferProjectReadFor: null, releaseProjectRead: null, lifecycle: initialLifecycle, status: initialLifecycle === 'running' ? 'rendering' : 'queued', calls: [], completedOutput: null };
  const job = () => ({ id: server.runId, kind: 'render-stage', jobClass: 'gpu', status: server.lifecycle,
    projectId: raw.id, shotId: 'shot', stage: 'clip', resourceType: null, resourceId: null,
    parentId: null, mode: null, payload: {}, result: {}, promptId: server.runId, attempts: 1,
    lastError: null, stopRequested: false, leaseOwner: 'worker', leaseExpiresAt: null,
    workerGeneration: 1, createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(),
    startedAt: null, finishedAt: null });
  const oldWindow = globalThis.window, oldSource = globalThis.EventSource;
  globalThis.window = { location: { search: '?stage=motion&shot=shot' }, history: { state: null, replaceState() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
  const sources = [];
  globalThis.EventSource = class {
    constructor(url) { this.url = url; this.closed = false; this.createdAt = now; sources.push(this); }
    close() { this.closed = true; }
    emit(data) { assert.equal(this.closed, false); this.onmessage?.({ data: JSON.stringify(data) }); }
  };
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const method = init.method ?? 'GET'; const stack = new Error().stack; const owner = stack.includes('artist-workspace.tsx') ? 'workspace' : stack.includes('use-render-verbs.ts') ? 'queue' : stack.includes('shot-card.tsx') ? 'shot' : 'other'; server.calls.push({ at: now, url, method, owner });
    assert.equal(method, 'GET', 'progress observation must not mutate runtime data');
    if (url === `/api/projects/${raw.id}`) {
      if (server.deferProjectReadFor === owner) {
        server.deferProjectReadFor = null;
        const snapshot = projectWithLiveRenderState(server.raw, [job()]);
        return new Promise(resolve => { server.releaseProjectRead = () => resolve(Response.json({ project: snapshot })); });
      }
      const next = server.nextProjectRead; server.nextProjectRead = null;
      return next ? next() : Response.json({ project: projectWithLiveRenderState(server.raw, [job()]) });
    }
    if (url.endsWith('/active-work')) return Response.json({ shots: ['queued', 'claimed', 'running'].includes(server.lifecycle) ? [{ shotId: 'shot', stage: 'clip', status: server.lifecycle, runId: server.runId }] : [] });
    if (url.startsWith(`/api/comfy/status/${server.runId}`)) return Response.json({ phase: server.status, output: server.completedOutput, queuePosition: server.status === 'queued' ? 0 : -1, error: null });
    if (url === '/api/gpu') return Response.json({ available: false });
    if (url.endsWith('/take-reading')) return Response.json({ reading: null });
    if (url.endsWith('/keyframe/render')) return Response.json({ shot: server.raw.shots[0], run: null, latestAttempt: null });
    assert.fail(`Unexpected observation ${url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ['@/components/render-progress', '@/components/project-render-queue'] });
  const { ProjectWorkspace } = await runtime.load('@/components/project-workspace');
  let tree;
  const draw = () => (tree = runtime.render(ProjectWorkspace, { initialProject: raw, ltxWorkflowPackages: packages }));
  async function flush() { for (let i = 0; i < 4; i++) { draw(); await runtime.flushEffects(); } return draw(); }
  async function advance(ms) { now += ms; t.mock.timers.tick(ms); return flush(); }
  t.after(() => { runtime.dispose(); if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; if (oldSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = oldSource; });
  await flush();
  return { server, sources, draw, advance, flush, commitResponse: async () => { await runtime.flushEffects(); return draw(); }, get tree() { return tree; } };
}

function telemetry(tree) {
  const nodes = renderedNodes(tree, n => n.type === 'div' && String(n.props.className).includes('max-h-[480px]'));
  assert.equal(nodes.length, 1, 'one mounted running-job telemetry panel');
  return renderedText(nodes[0]).replace(/\s+/g, ' ');
}

test('reference-only video without a still shares stable progress and adopts the canonical clip Run', async t => {
  const sheet = { version: 1, ref: ref('sheet.png'), sha256: 'a'.repeat(64), byteLength: 100, width: 960, height: 544 };
  const chain = await mountedChain(t, 'running', { keyframe: null, ltxPackageId: 'ltx25-ingredients-reference-only', ltxRenderBudgetId: 'native', ingredientsReferenceSheet: sheet });
  assert.equal(chain.sources.length, 1); const source = chain.sources[0];
  source.emit({ type: 'progress', data: { value: 4, max: 8, prompt_id: RUN } }); await chain.flush();
  for (let i = 0; i < 3; i++) { await chain.advance(4000); assert.match(telemetry(chain.tree), /step 4\/8 · pass 1/); }
  assert.equal(chain.sources.length, 1); assert.equal(source.closed, false);
  const clip = ref('reference-only-video.mp4');
  chain.server.lifecycle = 'succeeded'; chain.server.status = 'completed'; chain.server.completedOutput = clip;
  chain.server.raw = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], status: 'completed', stage: 'done', promptId: null, clip, clipRunId: RUN, output: clip }] };
  await chain.advance(4000);
  assert.equal(source.closed, true);
  assert.ok(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === `/runs/${RUN}`).length);
  const video = takeOnScreen(chain.tree);
  assert.equal(video.props.src, viewUrl(clip), 'the adopted take plays on the motion screen');
  assert.equal(chain.server.calls.some(c => /still-direction/.test(c.url)), false);
});

test('real workspace, queue and Shot polling preserve sampler pass, elapsed time and SSE across repeated project refreshes', async t => {
  const chain = await mountedChain(t);
  assert.equal(chain.sources.length, 1);
  const source = chain.sources[0];
  source.emit({ type: 'progress', data: { value: 8, max: 8, prompt_id: RUN } });
  source.emit({ type: 'progress', data: { value: 1, max: 3, prompt_id: RUN } });
  await chain.flush();
  assert.match(telemetry(chain.tree), /step 1\/3 · pass 2/);
  for (let second = 1; second <= 13; second++) {
    await chain.advance(1000);
    assert.equal(source.closed, false, `the 4-second project refresh at ${second}s must not unmount live telemetry`);
    assert.equal(chain.sources.length, 1, 'refresh cannot open replacement SSE streams');
    assert.match(telemetry(chain.tree), /step 1\/3 · pass 2/, 'sampler state survives refresh');
  }
  assert.match(telemetry(chain.tree), /0:13/, 'elapsed time must continue from this panel mount');
  assert.equal(chain.server.raw.shots[0].status, 'queued', 'fixture retains the real admission-time stored status');
  assert.ok(chain.server.calls.filter(c => c.url === '/api/projects/project').length >= 6, 'both mounted 4-second refresh owners actually executed');
  assert.ok(chain.server.calls.some(c => c.url.startsWith('/api/comfy/status/')), 'real useRenderPolling executes its HTTP observer');
});

test('a genuinely queued or reclaimed clip waits and opens telemetry only after its exact job runs again', async t => {
  const chain = await mountedChain(t, 'queued');
  assert.match(renderedText(chain.tree), /Take queued/); assert.equal(chain.sources.length, 0);
  await chain.advance(4000); assert.match(renderedText(chain.tree), /Take queued/); assert.equal(chain.sources.length, 0);
  chain.server.lifecycle = 'running'; chain.server.status = 'rendering';
  await chain.advance(4000); assert.equal(chain.sources.length, 1); assert.match(telemetry(chain.tree), /Animating/);
  const first = chain.sources[0];
  chain.server.lifecycle = 'claimed'; chain.server.status = 'queued';
  await chain.advance(4000); assert.match(renderedText(chain.tree), /Take queued/); assert.equal(first.closed, true, 'a reclaimed render-stage job is waiting until submission, not sampling');
  chain.server.lifecycle = 'running'; chain.server.status = 'rendering';
  await chain.advance(4000); assert.equal(chain.sources.length, 2); assert.equal(chain.sources[1].closed, false);
  assert.match(telemetry(chain.tree), /waiting for sampler/);
});

test('terminal clip polling reads canonical adopted media and Run instead of losing provenance when active work becomes empty', async t => {
  const chain = await mountedChain(t);
  const clip = ref('canonical-adopted-clip.mp4');
  chain.server.lifecycle = 'succeeded'; chain.server.status = 'completed'; chain.server.completedOutput = clip;
  chain.server.raw = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], status: 'completed', stage: 'done', promptId: null, clip, clipRunId: RUN, output: clip }] };
  const beforeReads = chain.server.calls.filter(c => c.url === '/api/projects/project').length;
  await chain.advance(2500);
  await chain.advance(1500);
  assert.deepEqual({
    canonicalReadAfterCompletion: chain.server.calls.filter(c => c.url === '/api/projects/project').length > beforeReads,
    currentClipHasRunReceipt: renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === `/runs/${RUN}`).length > 0,
  }, { canonicalReadAfterCompletion: true, currentClipHasRunReceipt: true }, 'terminal observation must retain the canonical adopted clip and its Run');
  const video = takeOnScreen(chain.tree);
  assert.ok(video); assert.equal(video.props.src, viewUrl(clip), 'the adopted take plays on the motion screen');
  assert.equal(chain.sources[0].closed, true);
  assert.doesNotMatch(renderedText(chain.tree), /Take queued|Animating · LTX/);
});


test('a failed terminal read keeps the active owner until normal workspace reconciliation retries the canonical clip', async t => {
  const chain = await mountedChain(t);
  const clip = ref('canonical-after-retry.mp4');
  chain.server.lifecycle = 'succeeded'; chain.server.status = 'completed'; chain.server.completedOutput = clip;
  chain.server.raw = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], status: 'completed', stage: 'done', promptId: null, clip, clipRunId: RUN, output: clip }] };
  chain.server.nextProjectRead = () => Promise.reject(new Error('Temporary read failure'));
  await chain.advance(2500);
  assert.match(telemetry(chain.tree), /Animating/, 'a failed canonical read cannot invent terminal media or drop its retry cursor');
  assert.equal(chain.sources[0].closed, false);
  await chain.advance(1500);
  assert.ok(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === `/runs/${RUN}`).length, 'the normal 4-second workspace read recovers the canonical receipt');
  assert.equal(chain.sources[0].closed, true);
});

test('a delayed terminal response for Run A cannot replace a newer Run B shown by workspace reconciliation', async t => {
  const chain = await mountedChain(t);
  const sourceA = chain.sources[0];
  sourceA.emit({ type: 'progress', data: { value: 8, max: 8, prompt_id: RUN } });
  sourceA.emit({ type: 'progress', data: { value: 1, max: 3, prompt_id: RUN } });
  await chain.flush(); assert.match(telemetry(chain.tree), /pass 2/);
  const clipA = ref('old-run-a.mp4');
  const settledA = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], status: 'completed', stage: 'done', promptId: null, clip: clipA, clipRunId: RUN, output: clipA }] };
  let completeA;
  chain.server.nextProjectRead = () => new Promise(resolve => { completeA = resolve; });
  chain.server.lifecycle = 'succeeded'; chain.server.status = 'completed'; chain.server.completedOutput = clipA;
  await chain.advance(2500);
  assert.equal(typeof completeA, 'function', 'the real terminal callback must be awaiting its canonical GET');
  chain.server.runId = 'new-run-b'; chain.server.lifecycle = 'running'; chain.server.status = 'rendering'; chain.server.completedOutput = null;
  chain.server.raw = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], promptId: 'new-run-b', status: 'queued', stage: 'clip' }] };
  await chain.advance(1500);
  assert.ok(chain.server.calls.some(c => c.url.startsWith('/api/comfy/status/new-run-b')), 'workspace has delivered the new Run to the actual polling hook');
  assert.match(telemetry(chain.tree), /waiting for sampler · pass 1/, 'a new Run cannot inherit the previous Run sampler pass');
  assert.equal(sourceA.closed, true, 'a different Run replaces its telemetry subscription');
  assert.equal(chain.sources.length, 2);
  completeA(Response.json({ project: settledA })); await chain.flush();
  assert.match(telemetry(chain.tree), /Animating/);
  assert.equal(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === `/runs/${RUN}`).length, 0, 'old canonical response must not adopt an earlier clip over the current Run');
  assert.equal(takeOnScreen(chain.tree), undefined, 'no take is on the motion screen');
});


for (const owner of ['workspace', 'queue']) {
  test(`a delayed ${owner} project read cannot resurrect sampling after canonical completion of the same Run`, async t => {
    const chain = await mountedChain(t);
    chain.server.deferProjectReadFor = owner;
    await chain.advance(4000);
    assert.equal(typeof chain.server.releaseProjectRead, 'function', `${owner} must execute its own real refresh callback`);
    const clip = ref(`canonical-after-${owner}.mp4`);
    chain.server.lifecycle = 'succeeded'; chain.server.status = 'completed'; chain.server.completedOutput = clip;
    chain.server.raw = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], status: 'completed', stage: 'done', promptId: null, clip, clipRunId: RUN, output: clip }] };
    await chain.advance(2500);
    assert.ok(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === `/runs/${RUN}`).length);
    assert.doesNotMatch(renderedText(chain.tree), /Animating · LTX/);
    chain.server.releaseProjectRead(); await chain.commitResponse();
    assert.doesNotMatch(renderedText(chain.tree), /Animating · LTX|Take queued/, 'late active snapshot must not replace the already adopted clip');
    const video = takeOnScreen(chain.tree);
    assert.ok(video); assert.equal(video.props.src, viewUrl(clip), 'the adopted take plays on the motion screen');
  });

  test(`a delayed ${owner} project read cannot replace Run B with an earlier Run A snapshot`, async t => {
    const chain = await mountedChain(t);
    chain.server.deferProjectReadFor = owner;
    await chain.advance(4000);
    assert.equal(typeof chain.server.releaseProjectRead, 'function', `${owner} must execute its own real refresh callback`);
    chain.server.runId = 'new-run-b'; chain.server.status = 'rendering'; chain.server.lifecycle = 'running';
    chain.server.raw = { ...chain.server.raw, shots: [{ ...chain.server.raw.shots[0], status: 'queued', promptId: 'new-run-b' }] };
    await chain.advance(4000);
    assert.ok(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === '/runs/new-run-b').length, 'the other mounted refresh owner must first project the newer Run');
    chain.server.releaseProjectRead(); await chain.commitResponse();
    assert.ok(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === '/runs/new-run-b').length, 'late parent response cannot revert the current Run cursor');
    assert.equal(renderedNodes(chain.tree, n => n.type === 'a' && n.props.href === `/runs/${RUN}`).length, 0);
  });
}
