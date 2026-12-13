import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFilmPanelMetadata, filmBoardTimingErrors, hasFilmBoardPanels } from '../lib/projects/film-board-types.ts';
import { storyboardPanelHoldSeconds, parseStoryboardPanelPlan } from '../lib/projects/storyboard-board-types.ts';
import { storyboardBoardContentSha256, storyboardApprovalState, storyboardApprovalBaseline, storyboardApprovalAfterWrite } from '../lib/projects/board-approval.ts';
import { filmBoardApprovalFixture, legacyFilmApprovalControl } from './film-board-approval-fixture.mjs';
function approved() {
  const p = filmBoardApprovalFixture(); p.storyboardBoard.approvedAt = '2026-09-30';
  p.storyboardBoard.approval = { at: '2026-09-30', by: 'artist', contentVersion: 'film-board@1', contentSha256: storyboardBoardContentSha256(p), findingsSnapshotSha256: 'a'.repeat(64), acknowledged: [] }; return p;
}
test('Film holds come from exact frames, with no quarter-second default or silent invalid-data fallback', () => {
  const p = filmBoardApprovalFixture(), panel = p.storyboardBoard.panels[0];
  assert.equal(parseFilmPanelMetadata(panel.film).durationFrames, 150); assert.ok(parseStoryboardPanelPlan(panel.plan));
  assert.equal(storyboardPanelHoldSeconds(panel), 150 / 25); assert.equal(filmBoardTimingErrors(p.storyboardBoard.panels, p.fps).length, 0);
  const mismatch = structuredClone(panel); mismatch.holdSeconds = 2; assert.equal(storyboardPanelHoldSeconds(mismatch), 150 / 25);
  assert.ok(filmBoardTimingErrors([mismatch], 25).some((row) => row.reason.includes('compatibility')));
  const missing = structuredClone(panel); delete missing.film; assert.ok(Number.isNaN(storyboardPanelHoldSeconds(missing)));
  assert.equal(storyboardPanelHoldSeconds({ holdSeconds: 1.04 }), 1); assert.equal(storyboardPanelHoldSeconds({ holdSeconds: 1.04, plan: { timing: 'bars' } }), 1.04);
});
test('Film approval hashes FPS, frame/source identities, exact script, speaker decisions and consumed plan fields', () => {
  const original = approved(), before = storyboardBoardContentSha256(original); assert.equal(storyboardApprovalState(original).approved, true);
  const changes = [
    p => { p.fps = 30; }, p => { p.storyboardBoard.panels[0].film.durationFrames++; }, p => { p.storyboardBoard.panels[0].film.clockSha256 = 'f'.repeat(64); },
    p => { p.storyboardBoard.panels[0].film.sourceSha256 = 'f'.repeat(64); }, p => { p.storyboardBoard.panels[0].film.dialogue[0].line.text += ' '; },
    p => { p.storyboardBoard.panels[0].film.dialogue[0].speakerBinding = { origin: 'artist', characterId: 'person-1' }; },
    p => { p.storyboardBoard.panels[0].plan.presence.characterId = 'different'; }, p => { p.storyboardBoard.panels[0].film.shotPlanSha256 = 'f'.repeat(64); },
    p => { p.storyboardBoard.panels[0].film.coverageLineIds = [p.storyboardBoard.panels[1].film.dialogue[0].line.id]; },
  ];
  for (const change of changes) { const p = structuredClone(original); change(p); assert.notEqual(storyboardBoardContentSha256(p), before); assert.equal(storyboardApprovalState(p).approved, false); assert.equal(storyboardApprovalAfterWrite(p, storyboardApprovalBaseline(original)), 'clear'); }
  const rendered = structuredClone(original); rendered.storyboardBoard.panels[0].artRunId = 'new-run'; rendered.storyboardBoard.panels[0].renderError = 'temporary';
  assert.equal(storyboardBoardContentSha256(rendered), before); assert.equal(storyboardApprovalAfterWrite(rendered, storyboardApprovalBaseline(original)), 'keep');
});
test('old timestamps or missing Film content markers cannot approve new frame/script semantics', () => {
  const p = approved(); delete p.storyboardBoard.approval.contentVersion;
  assert.equal(storyboardApprovalState(p).approved, false); assert.equal(storyboardApprovalAfterWrite(p, storyboardApprovalBaseline(p)), 'clear');
  delete p.storyboardBoard.approval; assert.equal(storyboardApprovalState(p).approved, false); assert.equal(storyboardApprovalState(p).stale, true);
  assert.equal(storyboardApprovalAfterWrite(p, null), 'clear');
  const legacy = legacyFilmApprovalControl(); legacy.storyboardBoard.approvedAt = 'old'; assert.equal(storyboardApprovalState(legacy).approved, true); assert.equal(storyboardApprovalState(legacy).legacy, true);
});
test('Film structural guards reject malformed/sparse metadata, mixed clocks, frame gaps and duplicate utterances', () => {
  const original = filmBoardApprovalFixture();
  for (const change of [
    p => { delete p.storyboardBoard.panels[0].film; }, p => { p.storyboardBoard.panels[0].film.fps = 24; }, p => { p.storyboardBoard.panels[0].film.startFrame = 1; },
    p => { p.storyboardBoard.panels[1].film.dialogue = p.storyboardBoard.panels[0].film.dialogue; }, p => { p.storyboardBoard.panels[1].film.scenePlanSha256 = 'b'.repeat(64); },
    p => { p.storyboardBoard.panels[0].film.dialogue = [,]; }, p => { p.storyboardBoard.panels[0].film.coverageLineIds = ['missing']; },
    p => { p.storyboardBoard.panels[0].plan.artifactId = 'another'; }, p => { p.storyboardBoard.panels[0].film.dialogue[0].status = 'voiced'; },
  ]) { const p = structuredClone(original); change(p); assert.ok(filmBoardTimingErrors(p.storyboardBoard.panels, p.fps).length); }
  const sparse = structuredClone(original.storyboardBoard.panels[0].film); sparse.dialogue = [,]; assert.equal(parseFilmPanelMetadata(sparse), null);
  assert.equal(hasFilmBoardPanels(legacyFilmApprovalControl().storyboardBoard), false);
});
test('legacy music/hand approval content excludes FPS exactly as before the Film branch', () => {
  const p = legacyFilmApprovalControl(), before = storyboardBoardContentSha256(p); p.fps = 60; assert.equal(storyboardBoardContentSha256(p), before);
});

test('legacy hand and song boards retain their pinned historical approval content hashes', () => {
  const p = legacyFilmApprovalControl(); assert.equal(storyboardBoardContentSha256(p), 'b6931192cf7f4a914bffcec9d17a789f2983882f9464272ae47f3b3d7e8022f9');
  p.kind = 'music-video'; p.song = { ref: { filename: 'fixture.wav', subfolder: 'music', type: 'input' }, durationSeconds: 214.75 };
  assert.equal(storyboardBoardContentSha256(p), '87d27c171798a065b4f40d5ec5f8174be5a4cc19dc46ea6cb0d8849f13891164');
});
