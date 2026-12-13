/**
 * "USE THE SHOT'S TAKE IN THE CUT" THROUGH THE REAL SEQUENCE BOUNDARY (P5): the batch that imports a take and swaps it in is
 * one request under the existing CAS, one history entry and one undo; the take is probed from its exact bytes on the
 * server, exactly as an import is; a stale request is refused; and the locked commit refuses a take that left the source
 * bin between the probe and the save (the guard a client cannot satisfy by naming another bin entry). Real FFmpeg, real
 * store, isolated data (tests/setup.mjs). No GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { createProject, addShot, updateShot, getProjectReadOnly, commitProjectEditSequence } from "@/lib/projects/store";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { editSequenceSourceCandidates, projectEditSequenceExpected } from "@/lib/projects/edit-sequence-authority";
import { editTakeUpdateBatch, editTakeUpdates } from "@/lib/projects/edit-sequence-updates";
import { planEditSequence } from "@/lib/projects/edit-sequence";

async function take(frames, colour) {
  const ref = { filename: `${randomUUID()}.mkv`, subfolder: "edit-sequence-take-swap-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await promisify(execFile)(await resolveFfmpeg(), ["-nostdin", "-n", "-f", "lavfi", "-i", `color=${colour}:s=64x64:r=24`, "-frames:v", String(frames), "-c:v", "ffv1", "-threads", "2", refToPath(ref)]);
  return ref;
}

test("the shot's newer take goes into the cut in one request, one history entry and one undo, probed from its exact bytes", async () => {
  const first = await take(36, "red"), second = await take(24, "blue"), following = await take(12, "lime");
  const bytes = await Promise.all([first, second, following].map(ref => readFile(refToPath(ref))));
  const project = await createProject({ name: "Take swap" });
  const one = await addShot(project.id, { label: "The hum", prompt: "The artist's words." }), two = await addShot(project.id, { label: "After", prompt: "More words." });
  await updateShot(project.id, one.id, { clip: first, clipRunId: "run-first", durationSeconds: 2, status: "completed", stage: "done" });
  await updateShot(project.id, two.id, { clip: following, clipRunId: "run-following", durationSeconds: 2, status: "completed", stage: "done" });
  const command = async payload => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  await command({ action: "create", from: "empty" });
  const bin = (await getEditSequenceReading(project.id)).sources;
  const a = await command({ action: "import-source", sourceKey: bin.find(row => row.shotId === one.id).key });
  const b = await command({ action: "import-source", sourceKey: bin.find(row => row.shotId === two.id).key });
  const instance = (id, sourceId, startFrame, outFrame) => ({ id, sourceId, trackId: "v1", startFrame, inFrame: 0, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
  await command({ action: "commands", commands: [{ kind: "insert", instance: instance("hum", a.importedSourceId, 0, 36) }, { kind: "insert", instance: instance("after", b.importedSourceId, 36, 12) }] });
  /* A new take lands on the shot. The cut does not follow it. */
  await updateShot(project.id, one.id, { clip: second, clipRunId: "run-second" });
  let reading = await getEditSequenceReading(project.id);
  assert.equal(reading.sequence.instances.find(row => row.id === "hum").sourceId, a.importedSourceId, "a new take never edits the cut by itself");
  const updates = editTakeUpdates((await getProjectReadOnly(project.id)).shots, reading.sequence, reading.sources);
  assert.deepEqual(updates.map(row => [row.instanceId, row.to.takeRunId]), [["hum", "run-second"]]);
  const historyBefore = reading.editor.history.length, batch = editTakeUpdateBatch(reading.sequence, updates, "ripple", randomUUID);
  /* A stale request is refused whole. */
  await assert.rejects(executeEditSequenceCommand(project.id, { action: "commands", commands: batch.commands, imports: batch.imports, expected: "0".repeat(64), requestId: randomUUID() }), /changed/);
  const applied = await command({ action: "commands", label: "Use the shot's take", commands: batch.commands, imports: batch.imports });
  const swapped = applied.sequence.sources.find(row => row.id === batch.imports[0].sourceId);
  assert.equal(applied.editor.history.length, historyBefore + 1, "the import and the swap are one entry");
  assert.equal(swapped.clipRunId, "run-second"); assert.equal(swapped.frameCount, 24, "the frames were probed from the take's bytes on the server");
  assert.deepEqual(planEditSequence(applied.sequence).tracks.find(row => row.track.id === "v1").entries.map(entry => [entry.instance.id, entry.startFrame, entry.endFrame]),
    [["hum", 0, 24], ["after", 24, 36]], "the shorter take rippled the cut");
  /* The same take is never imported twice. */
  await assert.rejects(command({ action: "commands", commands: [{ kind: "rename", name: "Again" }], imports: [{ sourceKey: batch.imports[0].sourceKey, sourceId: randomUUID() }] }), /already in the sequence/);
  const undone = await command({ action: "undo" });
  assert.equal(undone.sequence.instances.find(row => row.id === "hum").sourceId, a.importedSourceId);
  assert.equal(undone.sequence.sources.some(row => row.id === swapped.id), false, "one undo takes the take out with its use");
  assert.deepEqual(await Promise.all([first, second, following].map(ref => readFile(refToPath(ref)))), bytes, "no take's bytes are touched");
});

test("the locked commit refuses imported takes that do not match the source bin entries the request named", async () => {
  const ref = await take(12, "red");
  const project = await createProject({ name: "Import guard" }), shot = await addShot(project.id, { label: "Only", prompt: "Words." });
  await updateShot(project.id, shot.id, { clip: ref, clipRunId: "run-only", durationSeconds: 2, status: "completed", stage: "done" });
  await executeEditSequenceCommand(project.id, { action: "create", from: "empty", expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID() });
  let current = await getProjectReadOnly(project.id);
  const candidate = editSequenceSourceCandidates(current).find(row => row.shotId === shot.id);
  const source = { id: randomUUID(), label: candidate.label, kind: "video", shotId: shot.id, hasAudio: false, ref, clipRunId: "run-only",
    sha256: "a".repeat(64), byteLength: 100, frameCount: 12, fpsNumerator: 24, fpsDenominator: 1 };
  const change = { action: "commands", sources: [source], commands: [{ kind: "rename", name: "Guarded" }] };
  const commit = extra => commitProjectEditSequence({ projectId: project.id, expected: projectEditSequenceExpected(current), requestId: randomUUID(), payloadSha256: "a".repeat(64), change, recheckBytes: async () => {}, ...extra });
  await assert.rejects(commit({}), /do not match/, "a take with no named bin entry is refused");
  await assert.rejects(commit({ sourceKeys: ["f".repeat(64)] }), /detached or changed/, "a take named by another bin entry is refused");
  await assert.rejects(commit({ sourceKeys: [candidate.key], change: { ...change, sources: [{ ...source, clipRunId: "another-run" }] } }), /detached or changed/);
  assert.equal((await getProjectReadOnly(project.id)).editor.history.length, 1, "nothing was saved");
  current = await getProjectReadOnly(project.id);
  const saved = await commit({ sourceKeys: [candidate.key] });
  assert.equal(saved.project.editor.history.length, 2);
});
