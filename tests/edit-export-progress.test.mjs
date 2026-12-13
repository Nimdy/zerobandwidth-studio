/**
 * HOW FAR A MASTER HAS GOT (2026-11-19). Take 2 of Four Seasons ran 55 minutes behind a spinner and "Nothing written
 * yet". A running master now reports the takes it has checked, the frames ffmpeg has written of the film's frames, the
 * time since the press, and a time left only once a few percent of the frames are behind it; the exports reading the
 * panel polls carries it while the press waits, and drops it when the master is done. Through the real store, sequence
 * owner, ffmpeg and export route, with isolated data (tests/setup.mjs). CPU only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { addShot, createProject, updateShot } from "@/lib/projects/store";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { renderEditSequence } from "@/lib/projects/edit-sequence-render";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { editExportEstimate, editExportProgress, editExportProgressWords } from "@/lib/projects/edit-export";
import { EditExportProgressCounter, editFfmpegProgressReader, resetEditMasterRunning } from "@/lib/projects/edit-export-progress";
import * as route from "@/app/api/projects/[projectId]/edit-sequence/export/route";

const run = promisify(execFile), bin = await resolveFfmpeg();

test("a running export says frames written of the film, time so far, and a time left only once 3 % and ten seconds of writing are behind it", () => {
  const at = (done, writingSeconds, sinceStart = writingSeconds + 60) =>
    editExportProgress({ stage: "writing", done, total: 4320, startedMs: 0, writingStartedMs: (sinceStart - writingSeconds) * 1000, nowMs: sinceStart * 1000 });
  assert.equal(at(100, 30).remainingSeconds, null, "2 % written: no estimate yet");
  assert.equal(at(4000, 5).remainingSeconds, null, "five seconds of writing: no estimate yet");
  const known = at(216, 30);
  assert.equal(known.remainingSeconds, Math.round(30 * (4320 - 216) / 216));
  assert.equal(editExportProgressWords(known), "Frame 216 of 4,320 written (5 %) · 1:30 so far · about 10 minutes left");
  assert.match(editExportProgressWords(at(100, 30)), /^Frame 100 of 4,320 written \(2 %\) · 1:30 so far · estimating the time left$/);
  assert.match(editExportProgressWords(at(4300, 3000)), / · under a minute left$/);
  assert.equal(editExportProgressWords(editExportProgress({ stage: "checking", done: 3, total: 72, startedMs: 0, writingStartedMs: null, nowMs: 4000 })),
    "Checking the takes' bytes before writing: 3 of 72 · 0:04 so far");
  assert.equal(editExportProgress({ stage: "checking", done: 70, total: 72, startedMs: 0, writingStartedMs: null, nowMs: 600_000 }).remainingSeconds, null, "no estimate while checking");
  assert.match(editExportProgressWords(editExportProgress({ stage: "finishing", done: 4320, total: 4320, startedMs: 0, writingStartedMs: 0, nowMs: 3_723_000 })),
    /^All 4,320 frames written; checking the file · 1:02:03 so far$/);
});

test("the counter moves forward only, and ffmpeg's -progress lines are read across chunk boundaries", () => {
  const counter = new EditExportProgressCounter(0);
  assert.equal(counter.read(1000), null, "nothing reported, nothing shown");
  counter.expectChecks(2); counter.expectChecks(2); counter.checked(); counter.checked();
  assert.deepEqual(counter.read(2000), { stage: "checking", done: 2, total: 4, elapsedSeconds: 2, remainingSeconds: null });
  counter.writing(100, 2000); counter.wrote(40); counter.wrote(30); counter.wrote(400);
  assert.equal(counter.read(3000).done, 100, "never past the film, never backwards");
  counter.finishing(); assert.equal(counter.read(4000).stage, "finishing");
  const frames = [], read = editFfmpegProgressReader(value => frames.push(value));
  for (const chunk of ["frame=1\nfps=0.0\nout_time_us=0\nprogress=con", "tinue\nframe=2", "4\nfps=12.0\nprogress=continue\n", "frame=  96\nprogress=end\n"]) read(Buffer.from(chunk));
  assert.deepEqual(frames, [1, 24, 96]);
});

test("the time said before a press follows the measured lane graph: take 2's master reads 6 minutes, not the 30 it said", () => {
  const take = (n) => ({ id: `take-${n}`, label: `${n}`, kind: "video", shotId: null, hasAudio: true, ref: { filename: `${n}.mp4`, subfolder: "x", type: "output" }, clipRunId: null,
    sha256: "a".repeat(64), byteLength: 1, frameCount: 121, fpsNumerator: 24, fpsDenominator: 1 });
  const track = (id, kind) => ({ id, kind, label: id, order: 0, muted: false, solo: false, locked: false, gain: 1 });
  const instance = (n, trackId) => ({ id: `${trackId}-${n}`, sourceId: `take-${n}`, trackId, startFrame: n * 120, inFrame: 0, outFrame: 120, holdFrames: 0,
    fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
  const plan = planEditSequence({ version: 1, id: "four-seasons-take-2", name: "First cut", fps: 24, width: 1920, height: 1080, sources: Array.from({ length: 36 }, (_, n) => take(n)),
    tracks: [track("v1", "video"), track("a1", "audio")], instances: Array.from({ length: 36 }, (_, n) => [instance(n, "v1"), instance(n, "a1")]).flat() });
  assert.equal(plan.durationFrames, 4320);
  // Measured 2026-11-19: two rounds of take checks (82 s) and ffmpeg (159 s), about four minutes; 55 minutes before.
  assert.equal(editExportEstimate("master", { plan }).words, "up to 6 minutes");
  assert.equal(editExportEstimate("master", { plan: null }).words, "under a minute");
  // The draft of the same cut wrote in 93 s from the exact takes; it said up to 10 minutes before.
  assert.equal(editExportEstimate("preview", { plan, proxiesMissing: 0 }).words, "up to 5 minutes");
});

/** A project with one take, a cut of it with a hold and fades, and the command boundary the editor uses. */
async function cut(name) {
  const ref = { filename: `${randomUUID()}.mkv`, subfolder: "edit-export-progress", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", "testsrc2=s=128x72:r=24", "-frames:v", "48", "-c:v", "ffv1", "-threads", "2", refToPath(ref)]);
  const project = await createProject({ name }), shot = await addShot(project.id, { label: "The take", prompt: "The artist's words." });
  await updateShot(project.id, shot.id, { clip: ref, clipRunId: "take-run", durationSeconds: 2, status: "completed", stage: "done" });
  const command = async payload => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  await command({ action: "create", from: "empty" });
  const reading = await getEditSequenceReading(project.id), imported = await command({ action: "import-source", sourceKey: reading.sources.find(row => row.shotId === shot.id).key });
  await command({ action: "commands", commands: [{ kind: "insert", instance: { id: randomUUID(), sourceId: imported.importedSourceId, trackId: "v1", startFrame: 0,
    inFrame: 0, outFrame: 40, holdFrames: 6, fadeInFrames: 4, fadeOutFrames: 4, gain: 1, opacity: 1 } }] });
  return { project, command };
}

test("renderEditSequence reports every take it checks and every frame ffmpeg writes", async () => {
  const { project } = await cut("Progress counter"), sequence = (await getEditSequenceReading(project.id)).sequence;
  const counter = new EditExportProgressCounter();
  counter.expectChecks(1);
  await renderEditSequence(sequence, "progress-counter", randomUUID(), counter);
  const progress = counter.read();
  assert.equal(progress.stage, "finishing");
  assert.equal(progress.done, planEditSequence(sequence).durationFrames, "ffmpeg's own count of frames written reached the film's");
  assert.equal(progress.total, planEditSequence(sequence).durationFrames);
});

test("the exports reading carries the master while its press waits, and drops it when the master is written", async () => {
  resetEditMasterRunning();
  const { project, command } = await cut("Progress reading");
  const read = async () => (await route.GET(new Request("http://local/x"), { params: Promise.resolve({ projectId: project.id }) })).json();
  assert.equal((await read()).master, null, "no master is being written");
  let finished = false;
  const pressed = command({ action: "export" }).finally(() => { finished = true; });
  const seen = [];
  while (!finished) {
    const { master } = await read();
    if (master) seen.push(master);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const exported = await pressed;
  assert.ok(seen.length > 0, "the reading showed the running master");
  for (const master of seen) {
    assert.equal(master.entryId, exported.editor.exports[0].entryId);
    assert.ok(["checking", "writing", "finishing"].includes(master.progress.stage));
    assert.ok(master.progress.done <= master.progress.total);
    assert.ok(editExportProgressWords(master.progress).length > 0);
  }
  assert.equal((await read()).master, null, "a written master is no longer running");
  assert.equal((await read()).busy, null, "a master never holds the one-at-a-time gate of the other exports");
});
