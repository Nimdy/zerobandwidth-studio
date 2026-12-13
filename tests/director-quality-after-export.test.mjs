import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkProject } from './helpers.mjs';
import { queueDirectorQualityReviewAfterExport } from '@/lib/director/quality-review-server';
import { createDirectorQualityReviewEngine } from '@/lib/qa/director-quality-review-server';

/*
 * THE REVIEW READS THE MOVIE THE ARTIST WATCHES (Four Seasons take 6, 2026-11-22). The review used to start when the
 * clips finished, and the cut and the export then changed its sources while it ran. The export that publishes a master
 * now asks for the review of that master: on the Spark, once per source identity, while it is still the project's
 * master and no clip of the project waits or renders (ONE REVIEW WHEN THE CLIPS STOP COMING, take 2, 2026-11-19).
 * A Film's master is the Editor's latest settled export; the legacy path's is `finalCut`. That the exports call this
 * hook is held by tests/director-quality-editor-export.test.mjs (Edit) and tests/export-encode-profile.test.mjs (legacy).
 */
const master = { filename: 'master.mp4', subfolder: 'export/four-seasons/0b6f3c55-2d0e-4d39-9a51-4c0f5c1e7a10', type: 'output' };
const editorExport = (id, ref, sha256 = 'e'.repeat(64)) => ({ id, entryId: `entry-${id}`, sequenceSha256: 'f'.repeat(64), ref, sha256, byteLength: 4096, createdAt: '2026-11-22T00:12:00.000Z', plan: { fps: 24, durationFrames: 240, tracks: [] } });
function fixture({ active = [], policy = 'dgx-spark', current = master, editor } = {}) {
  const requests = [];
  const project = async id => id === 'p1' ? { id: 'p1', finalCut: current ? { ref: current } : null, ...(editor ? { editor } : {}), shots: [] } : null;
  const deps = { policyId: () => policy, project, activeJobs: () => active, request: async (projectId, input) => { requests.push({ projectId, ...input }); return {}; } };
  return { requests, run: (projectId = 'p1', ref = master) => queueDirectorQualityReviewAfterExport(projectId, ref, deps) };
}

test('a published master on the Spark asks once for the movie review, under a stable identity of that master', async () => {
  const f = fixture();
  await f.run(); await f.run();
  assert.equal(f.requests.length, 2, 'the hook asks; the owner answers the second from the first (oncePerSource)');
  assert.deepEqual(f.requests[0], { projectId: 'p1', requestId: f.requests[0].requestId, scope: 'movie', oncePerSource: true });
  assert.match(f.requests[0].requestId, /^export-[0-9a-f]{40}$/);
  assert.equal(f.requests[1].requestId, f.requests[0].requestId, 'the same master is the same request');
  const other = fixture({ current: { ...master, subfolder: 'export/four-seasons/another' } });
  await other.run('p1', { ...master, subfolder: 'export/four-seasons/another' });
  assert.notEqual(other.requests[0].requestId, f.requests[0].requestId, 'another export is another request');
});

test('a Film\'s master is the Editor\'s latest settled export: it asks for that one, never for an earlier export', async () => {
  const earlier = { filename: 'sequence.mp4', subfolder: 'export/four-seasons/earlier', type: 'output' }, latest = { filename: 'sequence.mp4', subfolder: 'export/four-seasons/latest', type: 'output' };
  const film = fixture({ current: null, editor: { exports: [editorExport('earlier', earlier), editorExport('latest', latest)] } });
  await film.run('p1', latest);
  assert.equal(film.requests.length, 1);
  await film.run('p1', earlier);
  assert.equal(film.requests.length, 1, 'a later export replaced it; that export asked for its own');
  const both = fixture({ editor: { exports: [editorExport('latest', latest)] } });
  await both.run('p1', master); await both.run('p1', latest);
  assert.equal(both.requests.length, 2, 'a project with a legacy finalCut and an Editor master: each is its own export\'s master');
});

test('a clip of the same project still waiting or rendering holds it back; another project or a still does not', async () => {
  const busy = fixture({ active: [{ id: 'r9', projectId: 'p1', stage: 'clip' }] });
  await busy.run();
  assert.deepEqual(busy.requests, [], 'the movie is still changing');
  const elsewhere = fixture({ active: [{ id: 'x1', projectId: 'p2', stage: 'clip' }, { id: 'k1', projectId: 'p1', stage: 'keyframe' }] });
  await elsewhere.run();
  assert.equal(elsewhere.requests.length, 1);
});

test('a master a later export replaced, a deleted project, or a machine off the Spark asks for nothing', async () => {
  const replaced = fixture({ current: { ...master, filename: 'later.mp4' } });
  await replaced.run();
  assert.deepEqual(replaced.requests, [], 'the later export asks for its own master');
  const gone = fixture();
  await gone.run('deleted-project');
  assert.deepEqual(gone.requests, []);
  const workstation = fixture({ policy: 'rtx5090' });
  await workstation.run();
  assert.deepEqual(workstation.requests, []);
});

test('the hook never throws into the export that called it', async () => {
  const deps = { policyId: () => 'dgx-spark', project: async () => { throw new Error('store unavailable'); }, activeJobs: () => [], request: async () => { throw new Error('unreached'); } };
  await queueDirectorQualityReviewAfterExport('p1', master, deps);
  const refusing = { ...deps, project: async () => ({ id: 'p1', finalCut: { ref: master }, shots: [] }), request: async () => { throw new Error('preparation failed'); } };
  await queueDirectorQualityReviewAfterExport('p1', master, refusing);
});

test('the review\'s source identity binds the Editor\'s master, record and bytes; a new master is a new source; no Editor, no change', async () => {
  const first = { filename: 'sequence.mp4', subfolder: 'export/film/first', type: 'output' }, second = { filename: 'sequence.mp4', subfolder: 'export/film/second', type: 'output' };
  const bytes = new Map([[first.subfolder, 'a'.repeat(64)], [second.subfolder, 'b'.repeat(64)]]);
  const engine = project => createDirectorQualityReviewEngine({ getProject: async () => structuredClone(project), planning: async () => [], now: () => '2026-11-22T00:12:00.000Z', receipt: () => null,
    identify: async ref => ({ sha256: bytes.get(ref.subfolder) ?? 'c'.repeat(64), byteLength: 4096 }) });
  const film = exports => ({ ...mkProject([], { id: 'film', name: 'Film', treatment: 'A walk through four seasons.' }), editor: { exports } });
  const one = await engine(film([editorExport('first', first, 'a'.repeat(64))])).prepare('film', 'movie');
  const record = one.sources.find(source => source.sourcePath === 'project.editor.master'), file = one.sources.find(source => source.sourcePath === 'project.editor.master.bytes');
  assert.equal(JSON.parse(record.text).id, 'first'); assert.equal(JSON.parse(record.text).plan, undefined, 'the sequence digest names the plan');
  assert.deepEqual([file.sha256, file.ref], ['a'.repeat(64), first]);
  const two = await engine(film([editorExport('first', first, 'a'.repeat(64)), editorExport('second', second, 'b'.repeat(64))])).prepare('film', 'movie');
  assert.notEqual(two.sourceSha, one.sourceSha, 'a re-export is another movie to review');
  assert.equal(two.sources.find(source => source.sourcePath === 'project.editor.master.bytes').sha256, 'b'.repeat(64));
  const drifted = await engine(film([editorExport('first', first, 'd'.repeat(64))])).prepare('film', 'movie');
  assert.equal(drifted.sources.some(source => source.sourcePath === 'project.editor.master.bytes'), false);
  assert.match(drifted.omissions.join(' '), /Exported Editor master bytes unavailable: its bytes no longer match the published export record/);
  const legacy = await engine(mkProject([], { id: 'film', name: 'Film', treatment: 'A walk through four seasons.' })).prepare('film', 'movie');
  assert.equal(legacy.sources.some(source => source.sourcePath.startsWith('project.editor')), false, 'a project without an Editor master keeps its source identity');
});
