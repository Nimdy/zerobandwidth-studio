/**
 * A SOUND IMPORTED FOR THE CUT (P6, spec §4.5 "A4 SFX"): stored byte for byte under its own SHA-256, listed once in the
 * project's source bin, frozen into a sequence by the same digest, and placed on an A4 track a cut made before A4 adds in
 * the same edit. A file that does not decode is refused and its copy removed; a different file never replaces one.
 * The real route body, store and sequence owner with isolated data (tests/setup.mjs). CPU only; no GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, writeFile, stat } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { createProject, getProjectReadOnly } from "@/lib/projects/store";
import { editAudioImportResponse, editAudioRef } from "@/lib/projects/edit-audio-import-server";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";
import { editSequenceSourceCandidates } from "@/lib/projects/edit-sequence-authority";
import { planEditSequence } from "@/lib/projects/edit-sequence";

const run = promisify(execFile), bin = await resolveFfmpeg();
async function wav(seconds = 0.5) {
  const file = path.join(await mkdtemp(path.join(os.tmpdir(), "sfx-")), "door.wav");
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `aevalsrc=0.3*sin(2*PI*440*t):s=48000:d=${seconds}`, "-c:a", "pcm_s16le", file]);
  return readFile(file);
}
function upload(projectId, bytes, name = "Door slam.wav") {
  const form = new FormData();
  form.append("audio", new File([bytes], name));
  return editAudioImportResponse(new Request(`http://local/api/projects/${projectId}/edit-sequence/audio`, { method: "POST", body: form }), projectId);
}

test("an imported sound is stored byte for byte under its SHA-256, listed once, and frozen into the cut by the same digest", async () => {
  const project = await createProject({ name: "Sounds" }), bytes = await wav();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const first = await upload(project.id, bytes);
  assert.equal(first.status, 201);
  const { sound } = await first.json();
  assert.deepEqual([sound.sha256, sound.byteLength, sound.name], [sha256, bytes.length, "Door slam"]);
  assert.deepEqual(sound.ref, editAudioRef(project.id, sha256, "wav"));
  assert.deepEqual(await readFile(refToPath(sound.ref)), bytes, "the stored file is exactly the uploaded bytes");
  assert.ok(Math.abs(sound.durationSeconds - 0.5) < 0.05);
  const again = await upload(project.id, bytes, "Another name.wav");
  assert.equal(again.status, 200, "the same bytes are the same record");
  assert.equal((await again.json()).sound.id, sound.id);
  const stored = await getProjectReadOnly(project.id);
  assert.equal(stored.editorAudio.length, 1);
  const candidate = editSequenceSourceCandidates(stored).find(row => row.label === "Sound · Door slam");
  assert.ok(candidate, "it is in the edit's source bin");
  /* Into a cut that predates A4: the import probes the exact bytes, then one edit adds A4 and places the sound on it. */
  const command = async payload => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  await command({ action: "create", from: "empty" });
  let reading = await getEditSequenceReading(project.id);
  const legacy = { ...reading.sequence, tracks: reading.sequence.tracks.filter(row => row.id !== "a4") };
  assert.ok(reading.sequence.tracks.some(row => row.id === "a4"), "a new cut starts with A4 · SFX");
  const imported = await command({ action: "import-source", sourceKey: candidate.key });
  const frozen = imported.sequence.sources.find(row => row.id === imported.importedSourceId);
  assert.deepEqual([frozen.kind, frozen.sha256, frozen.byteLength, frozen.fpsNumerator, frozen.frameCount], ["audio", sha256, bytes.length, 48000, 24000]);
  /* A cut started before A4 existed adds it in the same edit as its first sound. */
  const { applyEditSequenceCommand } = await import("@/lib/projects/edit-sequence");
  const withTrack = applyEditSequenceCommand({ ...legacy, sources: imported.sequence.sources }, { kind: "add-track", track: { id: "a4", kind: "audio", label: "A4 · SFX", order: 3, muted: false, solo: false, locked: false, gain: 1 } });
  assert.throws(() => applyEditSequenceCommand(withTrack, { kind: "add-track", track: withTrack.tracks.at(-1) }), /new track/);
  reading = await command({ action: "commands", label: "Place a sound", commands: [{ kind: "insert", instance: { id: "slam", sourceId: frozen.id, trackId: "a4", startFrame: 12, inFrame: 0, outFrame: 24000, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 } }] });
  assert.equal(planEditSequence(reading.sequence).durationFrames, 24);
});

test("a file that is not sound is refused and its copy removed; a different file never takes an existing sound's name", async () => {
  const project = await createProject({ name: "Not sound" }), junk = Buffer.from("this is not audio at all");
  const refused = await upload(project.id, junk, "noise.wav");
  assert.equal(refused.status, 422);
  const sha256 = createHash("sha256").update(junk).digest("hex");
  await assert.rejects(stat(refToPath(editAudioRef(project.id, sha256, "wav"))), "nothing is left behind");
  assert.equal((await getProjectReadOnly(project.id)).editorAudio, undefined, "and nothing is listed");
  assert.equal((await upload(project.id, junk, "noise.exe")).status, 400);
  /* Someone else's bytes under a sound's digest name are found out, never overwritten or served as it. */
  const bytes = await wav(0.25), digest = createHash("sha256").update(bytes).digest("hex"), target = refToPath(editAudioRef(project.id, digest, "wav"));
  await (await import("node:fs/promises")).mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, Buffer.from("squatter"));
  const clash = await upload(project.id, bytes);
  assert.equal(clash.status, 409);
  assert.deepEqual(await readFile(target), Buffer.from("squatter"), "nothing was replaced");
});
