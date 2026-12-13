import test from 'node:test';
import assert from 'node:assert/strict';
import { filmBoardCurrentSources, filmBoardProjectErrors } from '../lib/projects/film-board-sources.ts';
import { storyboardBoardContentSha256, storyboardApprovalState, storyboardApprovalBaseline, storyboardApprovalAfterWrite } from '../lib/projects/board-approval.ts';
import { filmBoardApprovalFixture, legacyFilmApprovalControl } from './film-board-approval-fixture.mjs';
function approved() { const p = filmBoardApprovalFixture(); p.storyboardBoard.approval = { at:'2026-09-30', by:'artist', contentVersion:'film-board@1', contentSha256:storyboardBoardContentSha256(p), findingsSnapshotSha256:'a'.repeat(64), acknowledged:[] }; return p; }
test('Film approval reads the exact same current source leaves as its recorded plans', () => {
  const p = approved(), current = filmBoardCurrentSources(p), metadata = p.storyboardBoard.panels[0].film;
  assert.deepEqual(current, { wordsSha256:metadata.sourceSha256, clockSha256:metadata.clockSha256, castPolicySha256:metadata.castPolicySha256 });
  assert.deepEqual(filmBoardProjectErrors(p), []); assert.equal(storyboardApprovalState(p).approved, true);
});
test('a treatment, brief, target or cast-policy edit invalidates Film approval even with the same board object', () => {
  for (const change of [p => { p.treatment += ' '; }, p => { p.brief += '\r\n'; }, p => { p.targetDurationSeconds = 12.5; }, p => { p.castPolicy = 'single'; }]) {
    const p = approved(), baseline = storyboardApprovalBaseline(p), hash = storyboardBoardContentSha256(p), board = p.storyboardBoard;
    change(p); assert.equal(p.storyboardBoard, board); assert.notEqual(storyboardBoardContentSha256(p), hash);
    assert.equal(storyboardApprovalState(p).approved, false); assert.equal(storyboardApprovalAfterWrite(p, baseline), 'clear'); assert.ok(filmBoardProjectErrors(p).length);
    p.storyboardBoard.approval.contentSha256 = storyboardBoardContentSha256(p);
    assert.equal(storyboardApprovalState(p).approved, false, 'rehashing the stale board cannot relabel old source evidence');
  }
});
test('Film mode removal and malformed current source are unavailable without preventing project edits', () => {
  for (const change of [p => { p.kind = 'music-video'; }, p => { p.song = {ref:'new',durationSeconds:10}; }, p => { p.fps = 0; }, p => { p.treatment += '\ud800'; }]) {
    const p = approved(), baseline = storyboardApprovalBaseline(p); change(p);
    assert.doesNotThrow(() => storyboardBoardContentSha256(p)); assert.ok(filmBoardProjectErrors(p).length);
    assert.equal(storyboardApprovalAfterWrite(p, baseline), 'clear'); assert.equal(storyboardApprovalState(p).approved, false);
  }
});
test('render-only updates retain Film approval while old hand/music hashes ignore Film-only source metadata', () => {
  const p = approved(), baseline = storyboardApprovalBaseline(p); p.storyboardBoard.panels[0].renderError = 'temporary';
  assert.equal(storyboardApprovalState(p).approved, true); assert.equal(storyboardApprovalAfterWrite(p, baseline), 'keep');
  for (const song of [null,{ref:'song',durationSeconds:10}]) { const old = legacyFilmApprovalControl(); old.song = song;
    const before = storyboardBoardContentSha256(old); old.treatment = 'Changed'; old.brief = 'Changed'; old.targetDurationSeconds = 99;
    assert.equal(filmBoardCurrentSources(old), null); assert.deepEqual(filmBoardProjectErrors(old), []); assert.equal(storyboardBoardContentSha256(old), before);
  }
});
