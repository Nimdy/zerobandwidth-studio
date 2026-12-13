import { test } from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from './component-runtime.mjs';
import { mkProject, mkShot } from './helpers.mjs';

const project = (overrides = {}) => mkProject(overrides.shots ?? [], { id: 'planning-fixture', name: 'Ink voyage', brief: 'An illustrator crosses a paper sea in a handmade boat.', castPolicy: 'none', targetDurationSeconds: 90, ...overrides });
async function assistant(context, stage, initial = project(), options = {}) {
  const runtime = await componentRuntime(options);
  context.after(() => runtime.dispose());
  const { PlanningAssistant } = await runtime.load('@/components/guided/guided-face');
  assert.equal(typeof PlanningAssistant, 'function', 'the planning controller must be an actual mounted export');
  let current = initial;
  const updates = [];
  const render = () => runtime.render(PlanningAssistant, { stage, project: current, characters: [], locations: [], onProjectUpdated(next) { updates.push(next); current = next; } });
  return { runtime, render, updates, current: () => current, setProject(next) { current = next; }, async settle() { await new Promise(resolve => setImmediate(resolve)); render(); } };
}

test('Look planning reads the whole manifest before any direction, and reading locks nothing', async context => {
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url === '/api/projects/planning-fixture/bible') return Response.json({ bible: { sourceChars: 10, sections: [], read: 1, total: 1, complete: true }, readSection: 1 });
    assert.equal(url, '/api/projects/planning-fixture');
    return Response.json({ project: project() });
  });
  const view = await assistant(context, 'look');
  assert.equal(renderedNodes(view.render(), node => node.type === 'ol' || /:(ProjectBrief|StoryboardStyleContractEditor)$/.test(node.props.component ?? '')).length, 0);
  assert.doesNotMatch(renderedText(view.render()), /Workshop|Animate all|Generate all|every still is made in it/i);
  await clickRendered(renderedButton(view.render(), 'Read the manifest'));
  await waitFor(view, tree => /I read 1 of 1 sections of your manifest/.test(renderedText(tree)));
  assert.deepEqual(requests.map(r => `${r.method} ${r.url}`), ['POST /api/projects/planning-fixture/bible', 'GET /api/projects/planning-fixture'], 'one section read, then the project re-read; nothing drawn, saved or locked');
});

const stamp = '2026-09-08T12:00:00.000Z';
const board = (overrides = {}) => ({ version: 1, id: 'board', title: 'Paper sea', panels: [], createdAt: stamp, updatedAt: stamp, styleConfirmedCandidate: 'Ink on paper', styleContract: { version: 1, world: 'A paper sea.', staging: 'Layered cut paper.', light: 'Soft window light.', filmLook: 'Ink illustration.', tags: 'ink', styleTags: 'handmade' }, ...overrides });
const concept = (overrides = {}) => ({ id: 'world', title: 'Paper waves', angle: 'wide', words: 'A paper sea', tags: ['ink'], target: ['paper sea'], design: 'Layered waves made of paper.', style: ['visible brush marks'], thinking: '', seed: 9, art: null, artRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp, ...overrides });
const card = (overrides = {}) => ({ id: 'sailor', kind: 'character', name: 'The illustrator', role: 'Crosses the sea', description: 'An ink-drawn sailor in a folded coat.', status: 'proposed', proofConceptId: null, officialId: null, ...overrides });
const tick = () => new Promise(resolve => setImmediate(resolve));
async function waitFor(view, predicate) { for (let i = 0; i < 30; i++) { if (predicate(view.render())) return; await tick(); } assert.fail('the actual control did not reach its expected terminal result'); }

function sessionStorage(context) {
  const values = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { sessionStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) } } });
  context.after(() => previous ? Object.defineProperty(globalThis, 'window', previous) : delete globalThis.window);
}
function input(view) { return renderedNodes(view.render(), node => node.type === 'textarea')[0]; }

test('Brief planning recovers a proposed setup after remount and only explicit Use this writes its exact fields', async context => {
  sessionStorage(context);
  const draft = { name: 'Paper voyage', brief: 'The illustrator folds a boat and crosses the paper sea.', castPolicy: 'single', targetSeconds: 125 };
  const saved = project({ ...draft, targetDurationSeconds: 125 });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, method: options.method, body: JSON.parse(options.body) });
    if (url === '/api/studio/setup-proposal') return Response.json({ proposal: { draft, reading: 'A journey across a handmade sea.', question: 'Does this fit?' } });
    assert.equal(url, '/api/projects/planning-fixture');
    assert.equal(options.method, 'PATCH');
    assert.deepEqual(JSON.parse(options.body), { name: draft.name, brief: draft.brief, castPolicy: draft.castPolicy, targetDurationSeconds: 125 });
    return Response.json({ project: saved });
  });
  const first = await assistant(context, 'brief', project(), { mountEffects: true });
  first.render(); await first.runtime.flushEffects();
  input(first).props.onChange({ target: { value: 'Please propose a careful setup for this illustrator crossing the sea in a paper boat.' } });
  await clickRendered(renderedButton(first.render(), 'Send'));
  assert.ok(renderedButton(first.render(), 'Use this'));
  assert.equal(first.updates.length, 0);
  first.runtime.dispose();
  const elsewhere = await assistant(context, 'look', project(), { mountEffects: true });
  elsewhere.render(); await elsewhere.runtime.flushEffects();
  assert.equal(renderedNodes(elsewhere.render(), node => node.type === 'button' && renderedText(node).trim() === 'Use this').length, 0, 'a setup draft is reviewed only in Brief');
  elsewhere.runtime.dispose();
  const recovered = await assistant(context, 'brief', project(), { mountEffects: true });
  recovered.render(); await recovered.runtime.flushEffects();
  assert.match(renderedText(recovered.render()), /Recovered setup draft/);
  assert.equal(requests.length, 1, 'remount cannot resubmit or accept a proposal');
  await clickRendered(renderedButton(recovered.render(), 'Use this'));
  assert.deepEqual(recovered.current(), JSON.parse(JSON.stringify(saved)));
  assert.equal(requests.length, 2);
  assert.equal(renderedNodes(recovered.render(), node => node.type === 'button' && renderedText(node).trim() === 'Use this').length, 0);
});

test('Look world proposals retain their explicit project-look acceptance and library-save distinction', async context => {
  const proposed = board({ styleConfirmedCandidate: null, concepts: [concept()] });
  const locked = { ...proposed, styleConfirmedCandidate: 'Paper waves' };
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, method: options.method, body: JSON.parse(options.body) });
    if (url.endsWith('/concepts')) return Response.json({ board: proposed, concepts: proposed.concepts });
    assert.equal(url, '/api/projects/planning-fixture/storyboard-board');
    assert.equal(options.method, 'PATCH');
    const body = JSON.parse(options.body);
    assert.equal(body.styleConfirmed, 'Paper waves');
    assert.equal(body.styleContract.world, concept().design);
    assert.equal(body.styleContract.staging, 'paper sea');
    assert.equal(body.styleContract.filmLook, 'visible brush marks');
    return Response.json({ board: locked });
  });
  /* Worlds already on the board (designed before directions existed) keep their explicit acceptance. */
  const view = await assistant(context, 'look', project({ treatment: 'A handmade journey, designed in ink and cut paper.', storyboardBoard: proposed }));
  assert.equal(view.current().storyboardBoard.styleConfirmedCandidate, null);
  assert.ok(renderedButton(view.render(), 'Save to library'));
  assert.ok(renderedButton(view.render(), 'Draw the last one'));
  assert.doesNotMatch(renderedText(view.render()), /workshop|every still is made/i);
  await clickRendered(renderedButton(view.render(), 'Use it'));
  await waitFor(view, () => view.current().storyboardBoard.styleConfirmedCandidate === 'Paper waves');
  assert.equal(requests.length, 1, 'choosing the look does not draw, save a library item, or edit a still');
  assert.doesNotMatch(renderedText(view.render()), /every sketch and still from here composes/);
});

test("drawing the worlds never draws a direction's key frames, which are drawn only from their own option (#167)", async context => {
  const frame = concept({ id: 'frame', title: 'A · Frame 1', role: 'direction', directionOptionId: 'opt-A', directionFrameIndex: 0 });
  const withFrame = board({ styleConfirmedCandidate: null, concepts: [concept(), frame] });
  const admitted = [];
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const match = String(url).match(/\/concepts\/([^/]+)\/preview$/);
    if (match && (options.method ?? 'GET') === 'POST') { admitted.push(match[1]); return Response.json({ phase: 'queued', concept: concept(), runId: 'run-1', error: null }); }
    if (match) return Response.json({ phase: 'completed', concept: concept({ art: { ref: { filename: 'w.png', subfolder: 'x', type: 'output' }, width: 1344, height: 768, sourceSha256: 's', runId: 'run-1', settledAt: stamp } }), runId: 'run-1', error: null });
    if (String(url).endsWith('/storyboard-board')) return Response.json({ board: withFrame, staleSketchPanelIds: [], staleStillShotIds: [] });
    throw new Error(`unexpected ${url}`);
  });
  const view = await assistant(context, 'look', project({ treatment: 'A handmade journey.', storyboardBoard: withFrame }));
  const draw = renderedNodes(view.render(), node => node.type === 'button' && /^Draw /.test(renderedText(node).trim()))[0];
  assert.ok(draw, 'the worlds have a draw button');
  await clickRendered(draw);
  for (let i = 0; i < 80 && admitted.length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 50));
  await new Promise(resolve => setTimeout(resolve, 3_500));
  assert.deepEqual(admitted, ['world'], "the world is drawn; the direction's frame is not");
});

test('References planning proposes, draws exactly one proof, then requires official approval and refreshes the saved project', async context => {
  const proposed = board({ casting: [card()], concepts: [] });
  const pending = board({ casting: [card({ proofConceptId: 'proof' })], concepts: [concept({ id: 'proof', purpose: 'casting-character', artRunId: 'proof-run' })] });
  const art = { ref: { filename: 'sailor.png', subfolder: '', type: 'output' }, width: 1920, height: 1088, runId: 'proof-run', sourceSha256: 'a'.repeat(64) };
  const proof = concept({ id: 'proof', purpose: 'casting-character', art });
  const drawn = { ...pending, concepts: [proof] };
  const official = { ...drawn, casting: [card({ proofConceptId: 'proof', officialId: 'library-sailor' })] };
  const saved = project({ castPolicy: 'single', storyboardBoard: official, castDescriptors: { 'library-sailor': { name: 'The illustrator' } } });
  const requests = [];
  let currentBoard = proposed;
  let releaseProof;
  const barrier = new Promise(resolve => { releaseProof = resolve; });
  const realTimeout = globalThis.setTimeout;
  context.mock.method(globalThis, 'setTimeout', (callback, delay, ...args) => delay === 3000 ? setImmediate(callback, ...args) : realTimeout(callback, delay, ...args));
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push({ url, method: options.method ?? 'GET' });
    if (url.endsWith('/casting')) return Response.json({ board: proposed, people: 1, places: 0 });
    if (url.endsWith('/casting/sailor/proof')) { await barrier; currentBoard = pending; return Response.json({ board: pending, conceptId: 'proof', runId: 'proof-run', outcome: 'created' }); }
    if (url.endsWith('/concepts/proof/preview')) { currentBoard = drawn; return Response.json({ phase: 'completed', concept: proof, runId: 'proof-run', error: null }); }
    if (url.endsWith('/casting/sailor/official')) { currentBoard = official; return Response.json({ outcome: 'created', kind: 'character', officialId: 'library-sailor', name: 'The illustrator', board: official }); }
    if (url.endsWith('/storyboard-board')) return Response.json({ board: currentBoard, staleSketchPanelIds: [] });
    assert.equal(url, '/api/projects/planning-fixture');
    return Response.json({ project: saved });
  });
  const view = await assistant(context, 'references', project({ castPolicy: 'single', storyboardBoard: board() }));
  await clickRendered(renderedButton(view.render(), 'Propose the people and places'));
  assert.match(renderedText(view.render()), /The illustrator/);
  assert.equal(requests.length, 1, 'proposing does not draw or create a character');
  const draw = renderedButton(view.render(), 'Draw a proof');
  draw.props.onClick(); draw.props.onClick(); await tick();
  assert.equal(requests.filter(request => request.url.endsWith('/proof')).length, 1, 'the original card single-flight still owns duplicate clicks');
  assert.equal(renderedButton(view.render(), 'Draw a proof').props.disabled, true);
  releaseProof();
  await waitFor(view, tree => renderedNodes(tree, node => node.type === 'button' && renderedText(node).trim() === 'Create it officially').length === 1);
  assert.equal(requests.filter(request => request.url.endsWith('/official')).length, 0, 'proof completion is not artist approval');
  await clickRendered(renderedButton(view.render(), 'Create it officially'));
  await waitFor(view, () => view.current().castDescriptors?.['library-sailor'] !== undefined);
  assert.deepEqual(view.current(), JSON.parse(JSON.stringify(saved)), 'official creation rereads the saved project, including its cast');
  assert.equal(requests.filter(request => request.url.endsWith('/official')).length, 1);
  assert.ok(requests.some(request => request.url.endsWith('/concepts/proof/preview') && request.method === 'GET'));
});

const panel = (overrides = {}) => ({ id: 'panel-one', order: 0, sceneNumber: 1, beat: 'A wave rises', sketchPrompt: 'A paper boat crosses a folded wave.', motion: 'The boat rises.', seed: 2, camera: 'static', subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp, ...overrides });

test('Board planning keeps DP and stale-shot refresh while drawing, approval and Build stay in the board editor', async context => {
  const p = panel();
  const shot = { ...mkShot({ id: 'shot-one', index: 0, sceneNumber: 1, prompt: 'An old panel description.', motionPrompt: 'Old motion.' }), storyboardPanelId: p.id };
  assert.equal(shot.storyboardPanelId, p.id);
  const initial = project({ storyboardBoard: board({ panels: [p] }), shots: [shot] });
  const saved = { ...initial, name: 'Fresh saved project', shots: [{ ...shot, motionPrompt: 'The boat rises.' }] };
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push({ url, method: options.method ?? 'GET', body: options.body && JSON.parse(options.body) });
    if (url.endsWith('/refresh-shots')) return Response.json({ refreshed: saved.shots, unchanged: 0, refused: [], warnings: [] });
    if (url.endsWith('/dp-pass')) return Response.json({ mode: 'preview', outcome: 'read', read: 1, changes: [], notes: [], refused: [] });
    if (url.endsWith('/storyboard-board')) return Response.json({ board: initial.storyboardBoard, staleSketchPanelIds: [] });
    assert.equal(url, '/api/projects/planning-fixture');
    return Response.json({ project: saved });
  });
  const view = await assistant(context, 'board', initial);
  assert.ok(renderedButton(view.render(), 'Have the DP read the shots'));
  assert.doesNotMatch(renderedText(view.render()), /Draw every panel|Generate all|Animate all|workshop/i);
  assert.equal(renderedNodes(view.render(), node => /:(StoryboardBuildPanel|StoryboardSketchPass|ProjectRenderQueue)$/.test(node.props.component ?? '')).length, 0);
  input(view).props.onChange({ target: { value: 'draw every panel' } });
  await clickRendered(renderedButton(view.render(), 'Send'));
  assert.equal(requests.length, 0, 'words in a planning panel never trigger the sketch or render verbs');
  await clickRendered(renderedButton(view.render(), 'Have the DP read the shots'));
  assert.deepEqual(requests.map(request => request.url.split('/').at(-1)), ['dp-pass'], 'the DP previews; no panel is written and nothing is re-read');
  assert.deepEqual(requests[0].body, { mode: 'preview' });
  await clickRendered(renderedButton(view.render(), 'Refresh 1 shot from the board'));
  assert.deepEqual(requests.at(-2).body, {});
  assert.equal(requests.at(-2).url, '/api/projects/planning-fixture/storyboard-board/refresh-shots');
  assert.deepEqual(view.current(), JSON.parse(JSON.stringify(saved)), 'refresh must publish the reread project to the workspace');
});

test('a refused casting proof stays visible and retryable without creating a reference or losing current project edits', async context => {
  const currentBoard = board({ casting: [card()] });
  const requests = [];
  let refuse = true;
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push(url);
    if (url.endsWith('/proof')) return refuse
      ? Response.json({ error: 'Guardian is waiting for room.' }, { status: 409 })
      : Response.json({ board: currentBoard, conceptId: 'existing-proof', runId: 'existing-run', outcome: 'drawing' });
    assert.equal(url, '/api/projects/planning-fixture/storyboard-board');
    return Response.json({ board: currentBoard, staleSketchPanelIds: [] });
  });
  const view = await assistant(context, 'references', project({ storyboardBoard: currentBoard }));
  const click = renderedButton(view.render(), 'Draw a proof');
  click.props.onClick();
  view.setProject({ ...view.current(), name: 'Edited during request' }); view.render();
  await waitFor(view, tree => renderedText(tree).includes('Guardian is waiting for room.') && !renderedButton(tree, 'Draw a proof').props.disabled);
  assert.equal(view.current().name, 'Edited during request', 'board refresh merges the newest parent project');
  assert.ok(renderedNodes(view.render(), node => node.props.role === 'alert').length);
  refuse = false;
  await clickRendered(renderedButton(view.render(), 'Draw a proof'));
  await waitFor(view, tree => renderedText(tree).includes('already being drawn'));
  assert.equal(requests.filter(url => url.endsWith('/proof')).length, 2);
  assert.equal(requests.filter(url => url.endsWith('/official')).length, 0);
});

test('Board planning writes through the existing generator with supplied treatment and explicit guidance, then refreshes the board', async context => {
  const treatment = 'An illustrator folds a boat from an old map and follows the printed river.';
  const written = board({ panels: [panel()] });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push({ url, method: options.method ?? 'GET', body: options.body && JSON.parse(options.body) });
    if (url.endsWith('/generate')) return Response.json({ panels: written.panels, notes: [], scenes: [] });
    assert.equal(url, '/api/projects/planning-fixture/storyboard-board');
    return Response.json({ board: written, staleSketchPanelIds: [] });
  });
  const view = await assistant(context, 'board', project({ treatment, storyboardBoard: board() }));
  input(view).props.onChange({ target: { value: 'Keep the scale intimate.' } });
  await clickRendered(renderedButton(view.render(), 'Send'));
  assert.equal(requests.length, 0);
  await clickRendered(renderedButton(view.render(), 'Write it: 3 scenes × 3'));
  assert.deepEqual(requests[0].body, { concept: `${treatment}\n\nKeep the scale intimate.`, sceneCount: 3, panelsPerScene: 3, append: false });
  assert.equal(requests[0].url, '/api/projects/planning-fixture/storyboard-board/generate');
  assert.deepEqual(view.current().storyboardBoard, written);
  assert.equal(requests.length, 2);
});

test('Board planning says how much of a long treatment the writers read and keeps the concept inside the route limit', async context => {
  /*
   * #151: the board writers were handed the treatment cut at 6,000 characters
   * with nothing said, and the artist's guidance joined AFTER the cut, so a
   * long treatment plus a sentence of guidance was a concept the generate route
   * refuses. The guidance rides whole, the treatment fills the rest at a
   * sentence, and the Director says how much of it was read.
   */
  const treatment = Array.from({ length: 400 }, (_, i) => `Movement ${i + 1} folds the map into a boat.`).join(' ');
  const guidance = 'Keep the scale intimate.';
  const written = board({ panels: [panel()] });
  const requests = [];
  context.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    requests.push({ url, body: options.body && JSON.parse(options.body) });
    if (url.endsWith('/generate')) return Response.json({ panels: written.panels, notes: [], scenes: [] });
    return Response.json({ board: written, staleSketchPanelIds: [] });
  });
  const view = await assistant(context, 'board', project({ treatment, storyboardBoard: board() }));
  input(view).props.onChange({ target: { value: guidance } });
  await clickRendered(renderedButton(view.render(), 'Send'));
  await clickRendered(renderedButton(view.render(), 'Write it: 3 scenes × 3'));
  const { concept } = requests[0].body;
  assert.ok(concept.length <= 6_000, `the concept fits the route's limit (${concept.length})`);
  assert.ok(concept.endsWith(`\n\n${guidance}`), 'the guidance rides whole');
  const read = concept.length - guidance.length - 2;
  assert.ok(treatment.startsWith(concept.slice(0, read)) && concept.slice(0, read).endsWith('.'), 'the treatment is read from its start, to a full stop');
  const said = renderedText(view.render()).replace(/\s+/g, ' ');
  assert.ok(said.includes(`The writers read ${read.toLocaleString('en-US')} of ${treatment.length.toLocaleString('en-US')} characters of the treatment, cut at a sentence; the rest did not reach them.`), said.slice(-400));
});
