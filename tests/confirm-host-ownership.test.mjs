import assert from 'node:assert/strict';
import { test } from 'node:test';
import { componentRuntime, renderedButton, renderedText, clickRendered, renderedNodes } from './component-runtime.mjs';

async function host(t) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ['@/components/confirm'] });
  t.after(() => runtime.dispose());
  const module = await runtime.load('@/components/confirm');
  const render = () => runtime.render(module.ConfirmHost, {});
  render(); await runtime.flushEffects();
  return { runtime, render, ...module };
}

test('concurrent confirmations keep each requested action visible until its own decision', async t => {
  const h = await host(t);
  const decisions = [];
  const first = h.confirmDialog({ title: 'Delete first draft?', confirmLabel: 'Delete first' }).then(v => decisions.push(['first',v]));
  const second = h.confirmDialog({ title: 'Replace second image?', confirmLabel: 'Replace second' }).then(v => decisions.push(['second',v]));
  let tree = h.render();
  assert.match(renderedText(tree), /Delete first draft/);
  assert.doesNotMatch(renderedText(tree), /Replace second image/);
  const acceptFirst = renderedButton(tree, 'Delete first');
  await clickRendered(acceptFirst);
  await first;
  assert.deepEqual(decisions, [['first',true]]);
  // A second click on an obsolete rendered button must not decide the newly
  // displayed confirmation, even before React has committed its replacement.
  await clickRendered(acceptFirst);
  assert.deepEqual(decisions, [['first',true]]);
  tree = h.render();
  assert.match(renderedText(tree), /Replace second image/);
  await clickRendered(renderedButton(tree, 'Cancel'));
  await second;
  assert.deepEqual(decisions, [['first',true],['second',false]]);
});

test('dismissing and unmounting confirmations settle their pending callers as refused', async t => {
  const h = await host(t); const decisions=[];
  h.confirmDialog({title:'First'}).then(v=>decisions.push(['first',v]));
  h.confirmDialog({title:'Second'}).then(v=>decisions.push(['second',v]));
  const tree=h.render();
  const modal=renderedNodes(tree,n=>n.props.component==='@/components/ui/overlay:Modal')[0];
  modal.props.onClose();await Promise.resolve();
  assert.deepEqual(decisions,[['first',false]]);
  h.runtime.dispose();await Promise.resolve();
  assert.deepEqual(decisions,[['first',false],['second',false]]);
});

test('committed confirmations ignore the second pointer click but accept a deliberate keyboard decision', async t => {
  for (const accept of [false,true]) {
    const h=await host(t);const decisions=[];
    h.confirmDialog({title:'First action'}).then(value=>decisions.push(['first',value]));
    h.confirmDialog({title:'A different second action'}).then(value=>decisions.push(['second',value]));
    const label=accept?'Confirm':'Cancel';
    renderedButton(h.render(),label).props.onClick({detail:1});
    await Promise.resolve();
    const next=h.render();
    assert.match(renderedText(next),/A different second action/);
    // A native double click dispatches its second event after React has
    // committed the first one and updated this same button's event closure.
    renderedButton(next,label).props.onClick({detail:2});
    await Promise.resolve();
    assert.deepEqual(decisions,[['first',accept]],`${label} must not consume the next request`);
    renderedButton(h.render(),label).props.onClick({detail:0});
    await Promise.resolve();
    assert.deepEqual(decisions,[['first',accept],['second',accept]],'keyboard activation remains valid');
    h.runtime.dispose();
  }
});

test('held Enter cannot decide the next queued confirmation but a fresh press can', async t => {
  for (const accept of [true, false]) {
    const h = await host(t), decisions = [];
    h.confirmDialog({ title: 'First action' }).then(value => decisions.push(['first', value]));
    h.confirmDialog({ title: 'Second action' }).then(value => decisions.push(['second', value]));
    async function enter(repeat) {
      const tree = h.render();
      let prevented = false;
      const boundary = renderedNodes(tree, node => typeof node.props.onKeyDown === 'function')[0];
      boundary?.props.onKeyDown({ key: 'Enter', repeat, preventDefault() { prevented = true; } });
      // Native button Enter emits click(detail=0) unless keydown was cancelled.
      if (!prevented) renderedButton(tree, accept ? 'Confirm' : 'Cancel').props.onClick({ detail: 0 });
      await Promise.resolve();
      return prevented;
    }
    assert.equal(await enter(false), false);
    assert.deepEqual(decisions, [['first', accept]]);
    assert.equal(await enter(true), true, 'a held key must cancel its native follow-on click');
    assert.deepEqual(decisions, [['first', accept]], 'the next displayed action still requires a fresh decision');
    assert.equal(await enter(false), false, 'release and a fresh keydown remain operable');
    assert.deepEqual(decisions, [['first', accept], ['second', accept]]);
    h.runtime.dispose();
  }
});
