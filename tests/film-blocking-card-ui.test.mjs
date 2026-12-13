import test from 'node:test';
import assert from 'node:assert/strict';
import { componentRuntime, renderedNodes, renderedText } from './component-runtime.mjs';
import { compileFilmScenePlan, compileFilmShotPlan, filmDirectorScenes } from '../lib/projects/planning/film-plan.ts';
import { compileFilmBlocking } from '../lib/projects/planning/film-blocking.ts';
import { createFilmShotProposal } from '../lib/projects/planning/film-shot-proposal.ts';
import { filmPlanFixture, sceneProposal, blockingProposal, shotProposalV2 } from './film-plan-fixture.mjs';

/*
 * WHAT THE ARTIST SEES OF THE BLOCKING (2026-11-19, P1): per scene, the furniture named where the wide sees it, the side
 * the camera keeps to, each person's path, and each view marked "view kept" or "not drawn yet"; per shot, its purpose,
 * its cut, its view, the computed side of frame, where the person starts and ends, and anything that breaks the chain.
 */
const modules = ['@/components/director/film-planning-views'];
const flat = (tree) => renderedText(tree).replace(/\s+/g, ' ').trim();
const ok = (result) => { assert.equal(result.ok, true, result.error ?? JSON.stringify(result.errors)); return result.value; };
async function runtime(t) { const r = await componentRuntime({ clientModules: modules }); t.after(() => r.dispose()); return r; }
function planned() {
  const m = filmPlanFixture(), plan = ok(compileFilmScenePlan(sceneProposal(m), m)), unit = plan.scenes[0];
  const blocking = ok(compileFilmBlocking(blockingProposal(m), { unit, directorScenes: filmDirectorScenes(plan), material: m }));
  return { m, plan, blocking };
}
const characters = [{ id: 'person-1', name: 'Zero' }];
const descriptor = (coverage) => ({ name: 'The Hall', description: 'A concrete hall.', image: { filename: 'wide.png', subfolder: 'locations', type: 'output' }, coverage });

test('the blocking card names the furniture, the side the camera keeps, each path, and whether each view is kept', async (t) => {
  const r = await runtime(t), views = await r.load(modules[0]), { blocking } = planned();
  const kept = { ...blocking, scenes: [{ ...blocking.scenes[0], locationId: 'loc-hall' }] };
  const coverage = [{ id: '0f0e0d0c-0b0a-4908-8706-050403020100', kind: 'closer', toward: 'the steel door', from: null, ref: { filename: 'closer.png', subfolder: 'locations', type: 'output' } }];
  const tree = r.render(views.FilmBlockingView, { blocking: kept, characters, project: { locationDescriptors: { 'loc-hall': descriptor(coverage) } } });
  const text = flat(tree);
  assert.match(text, /Scene 1 · The Hall · shots 1–2 · night/);
  assert.match(text, /the steel door at the back, right of centre/);
  assert.match(text, /runs between the steel door and Zero; the camera keeps to the wide's side of it/);
  assert.match(text, /Zero: enters by the steel door; stays to the end\./);
  const items = renderedNodes(tree, (node) => node.type === 'li').map((node) => flat(node));
  assert.ok(items.some((row) => /^1A · Wide, toward the steel door · view kept$/.test(row)), items.join(' | '));
  assert.ok(items.some((row) => /^1B · Closer, on the steel door · view kept$/.test(row)), items.join(' | '));
  assert.match(text, /Planning only/);
});

test('a view with nothing kept, or a place with no library picture, says not drawn yet', async (t) => {
  const r = await runtime(t), views = await r.load(modules[0]), { blocking } = planned();
  const kept = { ...blocking, scenes: [{ ...blocking.scenes[0], locationId: 'loc-hall' }] };
  const side = [{ id: '1a2b3c4d-0000-4000-8000-00000000abcd', kind: 'side', toward: 'the steel door', from: 'left', ref: { filename: 'side.png', subfolder: 'locations', type: 'output' } }];
  const items = (tree) => renderedNodes(tree, (node) => node.type === 'li').map((node) => flat(node));
  const partly = items(r.render(views.FilmBlockingView, { blocking: kept, characters, project: { locationDescriptors: { 'loc-hall': descriptor(side) } } }));
  assert.ok(partly.includes('1A · Wide, toward the steel door · view kept'), partly.join(' | '));
  assert.ok(partly.includes('1B · Closer, on the steel door · not drawn yet'), 'a kept side view is not the closer view');
  const none = items(r.render(views.FilmBlockingView, { blocking, characters, project: {} }));
  assert.ok(none.includes('1A · Wide, toward the steel door · not drawn yet') && none.includes('1B · Closer, on the steel door · not drawn yet'), none.join(' | '));
  assert.match(flat(r.render(views.FilmBlockingView, { blocking: { version: 1 }, characters, project: {} })), /no recorded blocking/);
});

test('each shot of a blocked list shows its purpose, cut, view, computed side, its move and its findings', async (t) => {
  const r = await runtime(t), views = await r.load(modules[0]), { m, plan, blocking } = planned();
  const shots = ok(compileFilmShotPlan(shotProposalV2(m), plan, m, blocking));
  const proposal = ok(createFilmShotProposal(shots, plan, m, { runSeed: 9, names: ['Zero'], wardrobeReferenceSha256ByCharacter: {} }));
  const text = flat(r.render(views.FilmShotProposalView, { proposal, characters }));
  assert.match(text, /Establishes the place · opens the scene · view 1A \(wide, toward the steel door\)/);
  assert.match(text, /Zero on the right of frame · at the steel door/);
  assert.match(text, /Action · cut in · view 1B \(closer, on the steel door\)/);
  assert.match(text, /Zero in the centre of frame · at the steel door/);
  assert.equal(renderedNodes(r.render(views.FilmShotProposalView, { proposal, characters }), (node) => /^Continuity findings/.test(node.props?.['aria-label'] ?? '')).length, 0);
  /* The same view at the same size twice with nothing happening is a jump cut, shown on the second shot. */
  const jump = shotProposalV2(m); jump.shots[1].continuity.setupId = '1A'; jump.shots[1].visual.frame = { kind: 'size', size: 'medium' };
  const jumped = ok(createFilmShotProposal(ok(compileFilmShotPlan(jump, plan, m, blocking)), plan, m, { runSeed: 9, names: ['Zero'], wardrobeReferenceSha256ByCharacter: {} }));
  const tree = r.render(views.FilmShotProposalView, { proposal: jumped, characters });
  const lists = renderedNodes(tree, (node) => node.props?.['aria-label'] === 'Continuity findings for shot 2');
  assert.equal(lists.length, 1); assert.match(flat(lists[0]), /jump cut/);
});
