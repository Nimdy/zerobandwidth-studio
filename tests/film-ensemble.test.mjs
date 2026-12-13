import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFilmVisualSpecV1, filmVisualCastIds, filmVisualCastPolicyError, filmCastPolicySource, filmCastPolicySourceSha256 } from '../lib/projects/planning/film-visual.ts';
import { compileFilmScenePlan, compileFilmShotPlan, readFilmShotPlan, validateFilmScenePlanSource } from '../lib/projects/planning/film-plan.ts';
import { parseShotSpecV1 } from '../lib/projects/planning/director-types.ts';
import { parseStoryboardPanelPlan } from '../lib/projects/storyboard-board-types.ts';
import { planStoryboardShots } from '../lib/projects/storyboard-shot-plan.ts';
import { storyboardBoardContentSha256 } from '../lib/projects/board-approval.ts';
import { filmPlanFixture, sceneProposal, shotProposal, filmVisualFixture } from './film-plan-fixture.mjs';
import { filmBoardApprovalFixture } from './film-board-approval-fixture.mjs';
const good = r => { assert.equal(r.ok, true, r.error); return r.value; };
function pair() { return { ...filmVisualFixture(), presence: { kind: 'ensemble', members: [{ characterId: 'person-1', wardrobe: 'upper' }, { characterId: 'person-2', wardrobe: 'upper' }] }, placement: 'unset',
  words: 'A man and a woman lift a heavy chest together. Light spills across both faces.', action: 'They lift the chest together.', motion: { subject: 'They lift the chest together.', envStems: [], move: 'push-in', destination: 'steel door' } }; }
function material() { const m = filmPlanFixture(); m.presence.people.push({ characterId: 'person-2', form: 'a woman', pronoun: 'she', wardrobe: null }); m.pitch.cast.push({ characterId: 'person-2', form: 'a woman', why: 'The second friend.' }); return m; }
test('Film can represent both friends in one ordered picture without fabricating a music presence', () => {
  const visual = good(parseFilmVisualSpecV1(pair())); assert.deepEqual(filmVisualCastIds(visual), ['person-1', 'person-2']);
  assert.equal(visual.words, pair().words); assert.equal(filmVisualCastPolicyError(visual, { version: 1, policy: 'ensemble' }), null);
  assert.ok(filmVisualCastPolicyError(visual, { version: 1, policy: 'single' }));
  assert.equal(parseShotSpecV1({ sectionIndex: 0, slot: 0, beat: 'Pair', ...pair() }).ok, false, 'old music reader is unchanged');
  for (const change of [v => v.presence.members.pop(), v => v.presence.members.push(v.presence.members[0]), v => { v.presence.members[1].characterId = 'person-1'; }, v => { delete v.presence.members[1]; }, v => { v.placement = 'left'; }]) { const v = pair(); change(v); assert.equal(parseFilmVisualSpecV1(v).ok, false); }
});
test('the scene/shot contract keeps both identities and refuses policy or accepted-presence mismatch without splitting', () => {
  const m = material(), plan = good(compileFilmScenePlan(sceneProposal(m), m)), p = shotProposal(m); p.shots[0].visual = pair();
  const shots = good(compileFilmShotPlan(p, plan, m)); assert.equal(shots.shots.length, plan.scenes[0].slots.length); assert.deepEqual(filmVisualCastIds(shots.shots[0].visual), ['person-1', 'person-2']);
  assert.deepEqual(good(readFilmShotPlan(shots, plan, m)), shots); assert.equal(shots.shots[0].dialogue[0].speakerBinding.characterId, null);
  const single = { ...m, castPolicy: { version: 1, policy: 'single' } }; assert.equal(validateFilmScenePlanSource(plan, single).ok, false);
  const singlePlan = good(compileFilmScenePlan(sceneProposal(single), single)); assert.equal(compileFilmShotPlan(p, singlePlan, single).ok, false);
  const missing = material(); missing.presence.people.pop(); const missingPlan = good(compileFilmScenePlan(sceneProposal(missing), missing)); assert.equal(compileFilmShotPlan(p, missingPlan, missing).ok, false);
});
test('Film cast-policy provenance uses the existing project resolver, independent of words and clock', () => {
  const source = filmCastPolicySource({ kind: 'visual', castPolicy: 'ensemble', shots: [], song: null }); assert.deepEqual(source, { version: 1, policy: 'ensemble' });
  assert.notEqual(filmCastPolicySourceSha256(source), filmCastPolicySourceSha256({ version: 1, policy: 'single' }));
  assert.equal(filmCastPolicySource({ kind: 'music-video', castPolicy: 'ensemble', shots: [], song: null }), null);
});
test('a Film frame plan passes both ordered IDs to the existing Shot cast owner and hashes group changes', () => {
  const project = filmBoardApprovalFixture(), panel = project.storyboardBoard.panels[0];
  for(const p of project.storyboardBoard.panels) p.film.draftInstructions={version:1,composerVersion:"film-panel@1",still:p.sketchPrompt,motion:"The framing advances toward the steel door."};
  panel.plan.presence = pair().presence; panel.sketchPrompt = pair().words;
  assert.ok(parseStoryboardPanelPlan(panel.plan)); assert.equal(parseStoryboardPanelPlan({ ...panel.plan, timing: 'bars' }), null);
  const result = planStoryboardShots({ board: project.storyboardBoard, characters: [{ id: 'person-1', name: 'Zero' }, { id: 'person-2', name: 'Bandwidth' }], castLimit: 2 });
  assert.deepEqual(result.shots[0].castMemberIds, ['person-1', 'person-2']);
  const absent = planStoryboardShots({ board: project.storyboardBoard, characters: [{ id: 'person-1', name: 'Zero' }], castLimit: 2 });
  assert.deepEqual(absent.shots[0].castMemberIds, ['person-1', 'person-2'], 'existing build preflight sees the missing ID and refuses; the planner must not drop it');
  const before = storyboardBoardContentSha256(project); panel.plan.presence.members.reverse(); assert.notEqual(storyboardBoardContentSha256(project), before);
});
