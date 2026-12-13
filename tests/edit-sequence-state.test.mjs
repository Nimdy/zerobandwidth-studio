import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { createProject, getProjectReadOnly, commitProjectEditSequence, settleProjectEditSequenceExport, setProjectSong, removeProjectAudioIfUnreferenced } from "@/lib/projects/store";
import { editSequenceDigest, projectEditSequenceExpected, editSequenceSourceCandidates } from "@/lib/projects/edit-sequence-authority";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { attachProjectSongFromUpload, detachProjectSong } from "@/lib/projects/project-song-server";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { planEditSequence } from "@/lib/projects/edit-sequence";

const sequence = () => ({ version: 1, id: randomUUID(), name: "First cut", fps: 24, width: 1920, height: 1080, sources: [],
  tracks: [{ id: "v1", label: "Picture", kind: "video", order: 0, muted: false, solo: false, locked: false, gain: 1 }], instances: [] });
const change = (editor, operation) => changeProjectEditor(editor, operation, { requestId: randomUUID(), payloadSha256: "a".repeat(64), id: randomUUID(), createdAt: "2026-10-22T00:00:00.000Z" });

test("undo/redo and named versions retain abandoned branches and immutable earlier sequences", () => {
  let editor = change(undefined, { action: "create", sequence: sequence() });
  const initial = editor.history[0];
  editor = change(editor, { action: "commands", commands: [{ kind: "rename", name: "Version A" }] });
  const branchA = editor.cursor;
  editor = change(editor, { action: "save-version", name: "A saved" });
  editor = change(editor, { action: "undo" });
  assert.equal(editor.cursor, initial.id);
  editor = change(editor, { action: "redo" }); assert.equal(editor.cursor, branchA);
  editor = change(editor, { action: "undo" });
  editor = change(editor, { action: "commands", commands: [{ kind: "rename", name: "Version B" }] });
  assert.equal(editor.redoIds.length, 0);
  assert.ok(editor.history.some(row => row.id === branchA));
  assert.equal(initial.sequence.name, "First cut");
  editor = change(editor, { action: "restore-version", versionId: editor.versions[0].id });
  assert.equal(currentEditSequence(editor).name, "Version A");
  assert.notEqual(editor.cursor, branchA, "restore appends, preserving both branches");
});

test("sequence GET has no write side effect and explicit opt-in preserves all production/master fields", async () => {
  const project = await createProject({ name: "Optional sequence" });
  const before = await getProjectReadOnly(project.id);
  const initial = await getEditSequenceReading(project.id);
  assert.equal(initial.editor, null);
  assert.deepEqual(await getProjectReadOnly(project.id), before);
  const created = await executeEditSequenceCommand(project.id, { action: "create", from: "empty", expected: initial.expected, requestId: randomUUID() });
  assert.equal(created.sequence.instances.length, 0);
  assert.equal(created.sequence.tracks.filter(row => row.kind === "video").length, 2);
  /* P6: a new cut starts with A4 · SFX beside production sound, music and narration; a cut saved before it keeps its three. */
  assert.deepEqual(created.sequence.tracks.filter(row => row.kind === "audio").map(row => row.id), ["a1", "a2", "a3", "a4"]);
  assert.equal(created.sequence.tracks.find(row => row.id === "a1").label, "A1 · Clip sound", "the lane the Film editor calls Clip sound");
  const { editor, updatedAt, ...afterProduction } = created.project;
  const { updatedAt: originalUpdatedAt, ...originalProduction } = before;
  assert.deepEqual(afterProduction, originalProduction);
  assert.equal(editor.history.length, 1);
});

test("all sequence actions reject stale CAS; one request replays once and cannot change its payload", async () => {
  const project = await createProject({ name: "Concurrent editing" }), initial = await getEditSequenceReading(project.id);
  const create = { action: "create", from: "empty", expected: initial.expected, requestId: randomUUID() };
  const first = await executeEditSequenceCommand(project.id, create);
  const replay = await executeEditSequenceCommand(project.id, create);
  assert.equal(replay.replayed, true); assert.equal(replay.editor.history.length, 1);
  await assert.rejects(executeEditSequenceCommand(project.id, { ...create, from: "current-cut" }), /different edit/);
  await assert.rejects(executeEditSequenceCommand(project.id, { action: "commands", commands: [{ kind: "rename", name: "Stale" }], expected: initial.expected, requestId: randomUUID() }), /changed/);
  const input = { action: "commands", commands: [{ kind: "rename", name: "The winner" }], expected: first.expected, requestId: randomUUID() };
  const racers = [input, { ...input, requestId: randomUUID() }];
  const results = await Promise.allSettled(racers.map(request => executeEditSequenceCommand(project.id, request)));
  assert.equal(results.filter(row => row.status === "fulfilled").length, 1);
  const saved = await getEditSequenceReading(project.id);
  assert.equal(saved.editor.history.length, 2); assert.equal(saved.sequence.name, "The winner");
  /* Which racer commits is the scheduler's choice (2026-12-01: the second won once in a full-suite run and the old
     assertion, which always replayed the first, failed on the loser's correct stale-CAS refusal). Only the committed
     request is recorded, so the winner replays and the loser stays refused. */
  const winner = racers[results.findIndex(row => row.status === "fulfilled")];
  const loser = racers[results.findIndex(row => row.status === "rejected")];
  assert.equal((await executeEditSequenceCommand(project.id, winner)).replayed, true);
  await assert.rejects(executeEditSequenceCommand(project.id, loser), /changed/);
});

test("manual boundary refuses injected source metadata and unknown command fields before writing", async () => {
  const project = await createProject({ name: "Source authority" });
  const initial = await getEditSequenceReading(project.id);
  const created = await executeEditSequenceCommand(project.id, { action: "create", from: "empty", expected: initial.expected, requestId: randomUUID() });
  const base = { action: "commands", expected: created.expected, requestId: randomUUID() };
  await assert.rejects(executeEditSequenceCommand(project.id, { ...base, commands: [{ kind: "rename", name: "Sneaky", arbitrary: true }] }), /valid edit operations/);
  await assert.rejects(executeEditSequenceCommand(project.id, { ...base, commands: [{ kind: "insert", instance: {}, source: {} }] }), /valid edit operations/);
  await assert.rejects(executeEditSequenceCommand(project.id, { ...base, commands: [{ kind: "rename", name: "Sneaky" }], finalCutApproved: true }), /unsupported/);
  assert.deepEqual((await getEditSequenceReading(project.id)).editor, created.editor);
});

test("the existing project-scoped active-work owner refuses sequence writes without blocking another project", async () => {
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const project = await createProject({ name: "Busy project" }), other = await createProject({ name: "Other project" });
  const reading = await getEditSequenceReading(project.id), jobId = randomUUID();
  const db = cockpitDb(), stamp = new Date().toISOString();
  db.prepare("INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at) VALUES (?, 'render-stage', 'gpu', 'queued', ?, '{}', '{}', ?, ?)").run(jobId, project.id, stamp, stamp);
  try {
    await assert.rejects(executeEditSequenceCommand(project.id, { action: "create", from: "empty", expected: reading.expected, requestId: randomUUID() }), /active|queued|work|job/i);
    assert.equal((await getEditSequenceReading(project.id)).editor, null);
    const unrelated = await getEditSequenceReading(other.id);
    assert.ok((await executeEditSequenceCommand(other.id, { action: "create", from: "empty", expected: unrelated.expected, requestId: randomUUID() })).editor);
  } finally { db.prepare("DELETE FROM cockpit_jobs WHERE id = ?").run(jobId); }
});

test("locked commit rechecks bytes, and a detached audio binding cannot be imported after its deletion decision", async () => {
  const project = await createProject({ name: "Audio import race" });
  const song = { ref: { filename: "song_aaaaaaaa-bbbb.wav", subfolder: `songs/${project.id}`, type: "output" }, name: "Old bed", durationSeconds: 2, source: "upload", attachedAt: "now" };
  await setProjectSong(project.id, song);
  let current = await getProjectReadOnly(project.id);
  await commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(current), requestId: randomUUID(), payloadSha256: "a".repeat(64), change: { action: "create", sequence: sequence() }, recheckBytes: async () => {} });
  current = await getProjectReadOnly(project.id);
  const expected = projectEditSequenceExpected(current), sourceKey = editSequenceSourceCandidates(current)[0].key;
  const source = { id: randomUUID(), kind: "audio", label: song.name, shotId: null, hasAudio: true, ref: song.ref, clipRunId: null,
    sha256: "a".repeat(64), byteLength: 100, frameCount: 96000, fpsNumerator: 48000, fpsDenominator: 1 };
  await assert.rejects(commitProjectEditSequence({ projectId: project.id, expected, requestId: randomUUID(), payloadSha256: "a".repeat(64), change: { action: "import-source", source }, sourceKey,
    recheckBytes: async () => { throw new Error("bytes changed"); } }), /bytes changed/);
  assert.equal((await getProjectReadOnly(project.id)).editor.history.length, 1);
  await setProjectSong(project.id, null);
  await assert.rejects(commitProjectEditSequence({ projectId: project.id, expected, requestId: randomUUID(), payloadSha256: "a".repeat(64), change: { action: "import-source", source }, sourceKey, recheckBytes: async () => {} }), /changed/);
  current = await getProjectReadOnly(project.id);
  await assert.rejects(commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(current), requestId: randomUUID(), payloadSha256: "a".repeat(64), change: { action: "import-source", source }, sourceKey, recheckBytes: async () => {} }), /detached/);
});

test("replacing/detaching audio retains bytes referenced only by earlier edit history", async () => {
  const project = await createProject({ name: "History audio retention" });
  let counter = 0; const removed = [];
  const deps = { saveFile: saveOutputFile, removeFile: async ref => removed.push(ref), measureSeconds: async () => 2,
    readRadioTrack: async () => null, newId: () => `${String(++counter).padStart(8, "0")}-aaaa`, now: () => "now" };
  const first = await attachProjectSongFromUpload(project.id, { name: "one.wav", bytes: new Uint8Array([1, 2]) }, deps);
  const source = { id: randomUUID(), kind: "audio", label: "Bed", shotId: null, hasAudio: true, ref: first.project.song.ref, clipRunId: null,
    sha256: "a".repeat(64), byteLength: 2, frameCount: 96000, fpsNumerator: 48000, fpsDenominator: 1 };
  let current = await getProjectReadOnly(project.id);
  const seq = { ...sequence(), sources: [source] };
  await commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(current), requestId: randomUUID(), payloadSha256: "a".repeat(64), change: { action: "create", sequence: seq }, recheckBytes: async () => {} });
  await attachProjectSongFromUpload(project.id, { name: "two.wav", bytes: new Uint8Array([3, 4]) }, deps);
  assert.equal(removed.length, 0, "history pins old song bytes");
  await detachProjectSong(project.id, deps);
  assert.equal(removed.length, 1, "unreferenced replacement still uses existing cleanup");
  assert.notDeepEqual(removed[0], source.ref);
});

test("reserved export publication binds exact history and never changes the legacy master or approval", async () => {
  const project = await createProject({ name: "Separate provisional export" });
  const source = { id: randomUUID(), kind: "video", label: "Take", shotId: null, hasAudio: false,
    ref: { filename: "take.mp4", subfolder: "fixture", type: "output" }, clipRunId: "run-original", sha256: "a".repeat(64), byteLength: 100,
    frameCount: 24, fpsNumerator: 24, fpsDenominator: 1 };
  const seq = { ...sequence(), sources: [source], instances: [{ id: randomUUID(), sourceId: source.id, trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 24, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] };
  await commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64), change: { action: "create", sequence: seq }, recheckBytes: async () => {} });
  let current = await getProjectReadOnly(project.id);
  const requestId = randomUUID(), exportId = randomUUID(), payloadSha256 = "b".repeat(64);
  await commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(current), requestId, payloadSha256, change: { action: "reserve-export", exportId }, recheckBytes: async () => {} });
  current = await getProjectReadOnly(project.id);
  const record = { id: exportId, entryId: current.editor.cursor, sequenceSha256: editSequenceDigest(seq), ref: { filename: "sequence.mp4", subfolder: `export/${project.slug}/${exportId}`, type: "output" }, sha256: "c".repeat(64), byteLength: 200, createdAt: "now", plan: planEditSequence(seq) };
  await assert.rejects(settleProjectEditSequenceExport({ projectId: project.id, requestId, payloadSha256, record: { ...record, sequenceSha256: "d".repeat(64) }, recheckBytes: async () => {} }), /exact sequence/);
  const saved = await settleProjectEditSequenceExport({ projectId: project.id, requestId, payloadSha256, record, recheckBytes: async () => {} });
  assert.deepEqual(saved.finalCut, project.finalCut); assert.equal(saved.finalCutApproved, project.finalCutApproved);
  assert.deepEqual(saved.shots, project.shots); assert.equal(saved.editor.exports.length, 1);
  assert.equal((await settleProjectEditSequenceExport({ projectId: project.id, requestId, payloadSha256, record, recheckBytes: async () => {} })).editor.exports.length, 1);
});

test("final audio unlink rechecks current slots after a detach or replacement decision", async () => {
  const project = await createProject({ name: "Concurrent slot reattachment" });
  const song = { ref: { filename: "song_aaaaaaaa-bbbb.wav", subfolder: `songs/${project.id}`, type: "output" }, name: "Bed", durationSeconds: 2, source: "upload", attachedAt: "now" };
  await setProjectSong(project.id, song);
  const detached = await setProjectSong(project.id, null);
  await setProjectSong(project.id, song, "voiceover");
  let removed = 0;
  assert.equal(await removeProjectAudioIfUnreferenced(project.id, detached.previous.ref, async () => { removed++; }), false);
  assert.equal(removed, 0, "a locator reattached after the first cleanup decision remains available");
  await setProjectSong(project.id, null, "voiceover");
  assert.equal(await removeProjectAudioIfUnreferenced(project.id, song.ref, async () => { removed++; }), true);
  assert.equal(removed, 1);
});
