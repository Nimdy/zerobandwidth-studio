import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const sandbox = mkdtempSync(path.join(os.tmpdir(), 'director-manual-clip-review-'));
process.env.COCKPIT_DB_PATH = path.join(sandbox, 'cockpit.db');
process.once('exit', () => rmSync(sandbox, { recursive: true, force: true }));
const { projectDirectorManualClipReview, readDirectorManualClipReview } = await import('@/lib/director/clip-review-reading');

const HASH = 'a'.repeat(64);
const ref = { filename: 'selected.mp4', subfolder: 'video/test', type: 'output' };
const fixture = () => ({
  projectId: 'review-project',
  shot: { id: 'review-shot', clip: { ...ref }, clipRunId: 'review-run',
    review: { verdict: 'reshoot', notes: 'Keep the opening. The moving subject leaves the frame.',
      at: '2026-10-20T12:00:00.000Z', clipFilename: ref.filename } },
  media: { ref: { ...ref }, runId: 'review-run', sha256: HASH, receiptBound: true, error: null },
});
const preference = (input = fixture()) => {
  const event = { kind: 'shot-review', projectId: input.projectId, shotId: input.shot.id,
    clipRunId: input.shot.clipRunId, clipFilename: input.shot.review.clipFilename,
    verdict: input.shot.review.verdict, notes: input.shot.review.notes, at: '2026-10-20T12:00:00.040Z' };
  return { id: 'preference-event', kind: event.kind, project_id: event.projectId, shot_id: event.shotId,
    event_json: JSON.stringify(event), created_at: event.at };
};

test('a missing or older preference store is read without creating or migrating it', () => {
  const input = fixture();
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false);
  assert.equal(readDirectorManualClipReview(input).status, 'unverified');
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false, 'a Director read cannot create SQLite');
  const db = new DatabaseSync(process.env.COCKPIT_DB_PATH);
  db.exec('CREATE TABLE legacy_marker (id TEXT)');
  assert.equal(readDirectorManualClipReview(input).status, 'unverified');
  assert.deepEqual(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name), ['legacy_marker']);
  db.close();
  rmSync(process.env.COCKPIT_DB_PATH);
});

test('the actual preference writer grounds the saved manual reshoot without inventing a receipt verdict', async () => {
  const input = fixture(), before = structuredClone(input);
  const { recordPreferenceEvent } = await import('@/lib/qa/intelligence');
  recordPreferenceEvent(JSON.parse(preference(input).event_json));
  const reading = readDirectorManualClipReview(input);
  assert.equal(reading.source, 'shot-review');
  assert.equal(reading.status, 'current');
  assert.equal(reading.verdict, 'reshoot');
  assert.equal(reading.runId, input.shot.clipRunId);
  assert.equal(reading.artifactSha256, HASH);
  assert.equal(reading.note, input.shot.review.notes);
  assert.ok(reading.preferenceId);
  assert.equal(input.media.verdict, undefined, 'receipt verdict is a separate authority');
  assert.deepEqual(input, before, 'the reader never rewrites the review, current media or receipt');
});

test('keep and undecided are projected only from the same exact current review and structured event', () => {
  for (const verdict of ['keep', 'undecided']) {
    const input = fixture(); input.shot.review.verdict = verdict;
    assert.equal(projectDirectorManualClipReview(input, [preference(input)]).verdict, verdict);
  }
  const input = fixture(); input.shot.review = null;
  assert.equal(projectDirectorManualClipReview(input, [preference()]), null);
});

test('a review of an old filename is stale, and a reused filename cannot approve a different Run', () => {
  const input = fixture(), row = preference(input);
  input.shot.clip.filename = 'replacement.mp4';
  const stale = projectDirectorManualClipReview(input, [row]);
  assert.equal(stale.status, 'stale'); assert.equal(stale.verdict, null);
  const reused = fixture(); reused.shot.clipRunId = 'replacement-run'; reused.media.runId = 'replacement-run';
  const unverified = projectDirectorManualClipReview(reused, [row]);
  assert.equal(unverified.status, 'unverified'); assert.equal(unverified.verdict, null);
});

test('unreadable or replaced output bytes and mismatched output locators cannot inherit the manual review', () => {
  for (const mutate of [
    input => input.media.receiptBound = false,
    input => input.media.sha256 = null,
    input => input.media.runId = 'another-run',
    input => input.media.ref.subfolder = 'another-place',
    input => input.media.error = 'The actual output is unavailable.',
    input => input.media = null,
  ]) {
    const input = fixture(), row = preference(input); mutate(input);
    const reading = projectDirectorManualClipReview(input, [row]);
    assert.equal(reading.status, 'unverified'); assert.equal(reading.verdict, null);
    assert.equal(reading.artifactSha256, null);
  }
});

test('structured project, Shot, Run, review contents and timestamps must agree; note text is never an identity source', () => {
  for (const mutate of [
    row => row.project_id = 'other-project',
    row => row.shot_id = 'other-shot',
    row => row.kind = 'another-kind',
    row => row.event_json = '{invalid',
    row => { const event = JSON.parse(row.event_json); event.projectId = 'other-project'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); event.shotId = 'other-shot'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); event.clipRunId = 'old-run'; event.notes += ' review-run'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); delete event.clipRunId; event.notes += ' Run review-run'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); event.clipFilename = 'old.mp4'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); event.verdict = 'keep'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); event.notes = 'A different review.'; row.event_json = JSON.stringify(event); },
    row => { const event = JSON.parse(row.event_json); event.at = row.created_at = '2026-10-19T12:00:00.000Z'; row.event_json = JSON.stringify(event); },
    row => row.created_at = '2026-10-20T12:01:00.000Z',
  ]) {
    const input = fixture(), row = preference(input); mutate(row);
    const reading = projectDirectorManualClipReview(input, [row]);
    assert.equal(reading.status, 'unverified'); assert.equal(reading.verdict, null);
  }
  const input = fixture(); input.shot.review.at = 'not-a-date';
  assert.equal(projectDirectorManualClipReview(input, [preference()]).verdict, null);
  assert.equal(projectDirectorManualClipReview(fixture(), []).verdict, null, 'best-effort logging failure stays unknown');
});

test('the most recent matching evidence is selected without mutating any input or reading unrelated preferences', () => {
  const input = fixture(), first = preference(input), second = preference(input);
  second.id = 'latest-preference'; second.created_at = '2026-10-20T12:00:00.080Z';
  const event = JSON.parse(second.event_json); event.at = second.created_at; second.event_json = JSON.stringify(event);
  const unrelated = preference(input); unrelated.project_id = 'another-project'; unrelated.created_at = '2099-01-01T00:00:00.000Z';
  const rows = [first, unrelated, second], before = structuredClone({ input, rows });
  assert.equal(projectDirectorManualClipReview(input, rows).preferenceId, second.id);
  assert.deepEqual({ input, rows }, before);
});
