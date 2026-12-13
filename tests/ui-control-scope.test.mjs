import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as scanner from '../scripts/scan-ui-controls.mjs';

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'cockpit-control-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  async function put(file, text) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  return { root, put };
}

test('control discovery includes new non-Signal library components and inline page controls without an allow-list edit', async t => {
  const f = await fixture(t);
  await f.put('components/canvas/new-tool.tsx', 'export const Tool = () => <button onClick={save}>Save</button>;');
  await f.put('app/system/page.tsx', 'export default function Page() { return <button onClick={refresh}>Refresh</button>; }');
  await f.put('components/signal/lab.tsx', 'export const Lab = () => <button onClick={render}>Render</button>;');
  await f.put('app/signal/page.tsx', 'export default function Page() { return <input onChange={edit}/>; }');
  assert.equal(typeof scanner.discoverControlFiles, 'function', 'all mounted screen families need discovered coverage, not the old producer allow-list');
  assert.deepEqual(scanner.discoverControlFiles(f.root), ['app/system/page.tsx', 'components/canvas/new-tool.tsx']);
  const controls = scanner.scanControls(undefined, f.root);
  assert.deepEqual(controls.map(c => c.file), ['app/system/page.tsx', 'components/canvas/new-tool.tsx']);
  await f.put('components/added-later.tsx', 'export const Later = () => <input onChange={change}/>;');
  assert.ok(scanner.scanControls(undefined, f.root).some(c => c.file === 'components/added-later.tsx'), 'a subsequent scan must see a newly created component, even before git add');
});

test('control discovery reads actual JSX attributes and elements, not handler declarations or example strings',async t=>{
 const f=await fixture(t);
 await f.put('components/view.tsx', `
const onClick = () => {};
const example = '<input onChange={save}/>';
/* inline prose: <select onChange={save}/> */
export function View(){ return <div>
  <button onClick={onClick}>Inspect</button>
  <input accept="audio/*" />
  <summary>Evidence</summary>
</div>; }
`);
 const controls=scanner.scanControls(undefined,f.root);
 assert.equal(controls.length,3);
 assert.deepEqual(controls.map(c=>c.line),[6,7,8]);
});

test('control discovery includes pointer, keyboard, focus and drag interactions without a click fallback', async t => {
 const f=await fixture(t);
 const handlers=['onPointerDown','onPointerMove','onPointerUp','onKeyDown','onKeyDownCapture','onKeyUp','onMouseDown','onMouseEnter','onBlur','onFocus','onDragStart','onDragOver','onDrop','onWheel','onTouchStart','onDoubleClick'];
 await f.put('components/gestures.tsx', `export const Gestures=()=> <div>\n${handlers.map(h=>`<div ${h}={act}/>`).join('\n')}\n</div>;`);
 const controls=scanner.scanControls(undefined,f.root);
 assert.deepEqual(controls.map(c=>c.snippet),handlers.map(h=>`<div ${h}={act}/>`));
});
