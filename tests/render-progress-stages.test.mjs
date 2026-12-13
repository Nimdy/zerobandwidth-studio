import test from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, renderedNodes, renderedText } from './component-runtime.mjs';

async function mountedProgress(t) {
  const sources = [];
  t.mock.timers.enable({ apis: ['setInterval'] });
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'EventSource');
  Object.defineProperty(globalThis, 'EventSource', { configurable: true, value: class {
    constructor(url) { this.url = url; this.closed = false; sources.push(this); }
    close() { this.closed = true; }
  } });
  t.after(() => previous ? Object.defineProperty(globalThis, 'EventSource', previous) : delete globalThis.EventSource);
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/gpu');
    return Response.json({ available: true, utilGpu: 2, memUsedMB: 25190, memTotalMB: 32563 });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ['@/components/render-progress'] });
  t.after(() => runtime.dispose());
  const { RenderProgress } = await runtime.load('@/components/render-progress');
  const draw = () => runtime.render(RenderProgress, { label: 'Animating · LTX cinematic take' });
  draw(); await runtime.flushEffects();
  return {
    draw, sources,
    emit(type, data = {}) { sources[0].onmessage({ data: JSON.stringify({ type, data }) }); return draw(); },
    text() { return renderedText(draw()).replace(/\s+/g, ' '); },
  };
}

test('a completed sampler pass never presents overall completion while downstream render nodes continue', async t => {
  const panel = await mountedProgress(t);
  panel.emit('executing', { node: '1023' });
  panel.emit('progress', { value: 8, max: 8 });
  assert.match(panel.text(), /Processing render stages/);
  assert.doesNotMatch(panel.text(), /100%/);
  assert.match(panel.text(), /step 8\/8 · pass 1/);
  for (const node of ['1026', '1105', '1106', '1107', '1111']) {
    panel.emit('executing', { node });
    assert.match(panel.text(), /Processing render stages/);
    assert.doesNotMatch(panel.text(), /100%/);
  }
  assert.equal(panel.sources.length, 1);
  assert.equal(panel.sources[0].closed, false);
});

test('only an active sampler has a measured percentage and the next pass resumes its own progress', async t => {
  const panel = await mountedProgress(t);
  panel.emit('progress', { value: 4, max: 8 });
  assert.match(panel.text(), /Sampling pass 1 · 50%/);
  const bar = () => renderedNodes(panel.draw(), node => node.props.role === 'progressbar')[0];
  assert.equal(bar()?.props['aria-valuenow'], 50);
  panel.emit('executing', { node: '1026' }); // even if the last sampler event was missed
  assert.match(panel.text(), /Processing render stages/);
  assert.doesNotMatch(panel.text(), /50%/);
  assert.equal(bar()?.props['aria-valuenow'], undefined, 'unknown downstream work is indeterminate');
  panel.emit('progress', { value: 1, max: 3 });
  assert.match(panel.text(), /Sampling pass 2 · 33%/);
  assert.equal(bar()?.props['aria-label'], 'Sampling pass 2');
  assert.equal(bar()?.props['aria-valuenow'], 33);
  panel.emit('progress', { value: 3, max: 3 });
  assert.match(panel.text(), /Sampling pass 2 complete/);
  assert.doesNotMatch(panel.text(), /100%/);
});

test('graph terminal events wait for canonical saved media rather than claiming the Run completed', async t => {
  const panel = await mountedProgress(t);
  for (const [type, data] of [['execution_success', {}], ['executing', { node: null }]]) {
    panel.emit('progress', { value: 2, max: 3 });
    panel.emit(type, data);
    assert.match(panel.text(), /Waiting for saved result/);
    assert.match(panel.text(), /Waiting for the studio to confirm the result/);
    assert.doesNotMatch(panel.text(), /100%|67%|decoding \+ saving/);
    assert.equal(panel.sources[0].closed, false, 'only the parent canonical completion ends this panel');
  }
});

test('an executing message without a node preserves current sampler evidence', async t => {
  const panel = await mountedProgress(t);
  panel.emit('progress', { value: 4, max: 8 });
  panel.emit('executing', {});
  assert.match(panel.text(), /Sampling pass 1 · 50%/);
});
