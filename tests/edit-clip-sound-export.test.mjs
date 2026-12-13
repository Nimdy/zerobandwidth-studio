/**
 * A MUTED CLIP'S SOUND IS ABSENT FROM THE MASTER, AND NOTHING ELSE IN THE MIX CHANGES (step 4 of the clip-audio plan,
 * owner 2026-11-19). Every LTX clip carries its own sound, and a cut started from the plan places it on A1, linked to its
 * picture; the artist keeps or mutes it by that item's gain (`editClipSoundBatch`, the cut's own `update`). Here, with
 * real FFmpeg on synthetic takes whose sound is a tone of their own:
 *
 * 1. The master's own graph (`editSequenceRenderFilter`), its sound decoded before any encoder: over the muted clip's span
 *    the mix is exactly the mix without that clip (the bed alone, or digital silence with no bed); everywhere else it is
 *    the unmuted mix bit for bit.
 * 2. The real export through the cut's route boundary (`executeEditSequenceCommand`): a cut started from the plan starts
 *    every clip's generated sound muted (owner decision A, 2026-11-23), so its AAC master is the voiceover alone; two shots
 *    kept in one edit play their tones at their level while the third stays out and the voiceover is untouched, and the
 *    cut's undo exports the default master's sound sample for sample.
 *
 * CPU only; isolated data (tests/setup.mjs). No GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { editSequenceRenderFilter } from "@/lib/projects/edit-sequence-render";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { editClipSoundBatch, editClipSounds } from "@/lib/projects/edit-sequence-updates";
import { addShot, createProject, setProjectSong, updateShot } from "@/lib/projects/store";
import { executeEditSequenceCommand, getEditSequenceReading } from "@/lib/projects/edit-sequence-server";

const run = promisify(execFile), bin = await resolveFfmpeg();
const RATE = 48000, FPS = 24, PER_FRAME = RATE / FPS;
/** Each clip's own sound, a tone of its own; the bed's another. Every one a whole number of cycles in half a second. */
const TONES = [500, 1100, 1700], BED = 3100, CLIP_LEVEL = 0.3, BED_LEVEL = 0.2;

/** A one-second take: a coloured picture and its own tone, lossless, as the editor probes a take. */
async function take(subfolder, frequency, colour) {
  const ref = { filename: `${randomUUID()}.mkv`, subfolder, type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  const tone = `${CLIP_LEVEL}*sin(2*PI*${frequency}*t)`;
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `color=${colour}:s=64x36:r=${FPS}`, "-f", "lavfi", "-i", `aevalsrc=exprs='${tone}|${tone}':s=${RATE}:d=1`,
    "-frames:v", String(FPS), "-c:v", "ffv1", "-threads", "2", "-c:a", "pcm_s16le", "-shortest", refToPath(ref)]);
  return ref;
}
/** A bed or a voiceover: three seconds of its own tone. */
async function bed(ref) {
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  const tone = `${BED_LEVEL}*sin(2*PI*${BED}*t)`;
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `aevalsrc=exprs='${tone}|${tone}':s=${RATE}:d=3`, "-c:a", "pcm_s16le", refToPath(ref)]);
  return ref;
}

/** How loud one frequency is over [from, to) of a mono signal (Goertzel): a sine of amplitude A reads A. */
function level(samples, from, to, frequency) {
  const k = 2 * Math.cos(2 * Math.PI * frequency / RATE);
  let s1 = 0, s2 = 0;
  for (let n = from; n < to; n++) { const s0 = samples[n] + k * s1 - s2; s2 = s1; s1 = s0; }
  return 2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (to - from);
}
/** The middle half second of shot `index`'s one-second span: clear of the joins and of any encoder's edge. */
const middle = (index) => [index * RATE + RATE / 4, index * RATE + (3 * RATE) / 4];
/** Bytes of interleaved stereo float samples [from, to) (per channel). */
const span = (buffer, from, to) => buffer.subarray(from * 8, to * 8);

/* ─────────────────────────── 1. the master's graph, before any encoder ─────────────────────────── */

/** The `[outa]` of the master's own graph, as 32-bit float stereo, with its picture run to null. */
async function mixOf(sequence) {
  const plan = planEditSequence(sequence), indexes = new Map(sequence.sources.map((row, index) => [row.id, index]));
  const dir = await mkdtemp(path.join(os.tmpdir(), "zb-clip-sound-"));
  try {
    const script = path.join(dir, "graph.ffmpeg"), out = path.join(dir, "mix.f32");
    await writeFile(script, editSequenceRenderFilter(plan, indexes));
    await run(bin, ["-nostdin", "-v", "error", ...sequence.sources.flatMap((row) => ["-threads", "2", "-i", refToPath(row.ref)]), "-filter_complex_threads", "2",
      "-filter_complex_script", script, "-map", "[outv]", "-f", "null", "-", "-map", "[outa]", "-c:a", "pcm_f32le", "-f", "f32le", out]);
    const bytes = await readFile(out);
    assert.equal(bytes.length, plan.durationFrames * PER_FRAME * 8, "the whole cut, stereo float");
    return bytes;
  } finally { await rm(dir, { recursive: true, force: true }); }
}
const left = (bytes) => Float32Array.from({ length: bytes.length / 8 }, (_, n) => bytes.readFloatLE(n * 8));

test("the master's mix: a muted clip's span is exactly the mix without it, silence with no bed, and every other sample is the unmuted mix bit for bit", async () => {
  const takes = await Promise.all(TONES.map((frequency, n) => take("edit-clip-sound-graph", frequency, ["red", "lime", "blue"][n])));
  const sources = await Promise.all(takes.map((ref, n) => probeEditSequenceSource({ key: `k${n}`, label: `Shot ${n + 1}`, kind: "video", shotId: `s${n + 1}`, takeRunId: `run${n + 1}`, ref }, `t${n + 1}`)));
  const song = await probeEditSequenceSource({ key: "bed", label: "Bed", kind: "audio", shotId: null, takeRunId: null,
    ref: await bed({ filename: `${randomUUID()}.wav`, subfolder: "edit-clip-sound-graph", type: "output" }) }, "bed");
  assert.ok(sources.every((row) => row.hasAudio && row.frameCount === FPS), "each take has its own sound and a second of picture");
  const track = (id, kind, order, label) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1 });
  const placed = (id, sourceId, trackId, startFrame, outFrame, linkedId) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame, holdFrames: 0,
    fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, overlapFrames: 0, ...(linkedId ? { linkedId } : {}) });
  /* As "Start from the plan" makes it: each picture on V1 with its sound on A1, linked; the song on A2. */
  const withBed = { version: 1, id: "cut", name: "Cut", fps: FPS, width: 64, height: 36, sources: [...sources, song],
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Ambience"), track("a2", "audio", 1, "A2 · Music")],
    instances: [...sources.flatMap((source, n) => [placed(`p${n + 1}`, source.id, "v1", n * FPS, FPS, `l${n + 1}`), placed(`n${n + 1}`, source.id, "a1", n * FPS, FPS, `l${n + 1}`)]),
      placed("bed", song.id, "a2", 0, 3 * RATE)] };
  const noBed = { ...withBed, sources, instances: withBed.instances.filter((row) => row.id !== "bed") };
  const mute = (sequence, shotIds) => editClipSoundBatch(sequence, shotIds, false).commands.reduce((value, command) => applyEditSequenceCommand(value, command), sequence);
  assert.equal(editClipSounds(mute(withBed, ["s2"])).get("s2").state, "muted");

  for (const [name, sequence] of [["with the song on A2", withBed], ["with no other sound", noBed]]) {
    const [kept, muted, none] = await Promise.all([mixOf(sequence), mixOf(mute(sequence, ["s2"])), mixOf(mute(sequence, null))]);
    const shot2 = [RATE, 2 * RATE], end = kept.length / 8;
    assert.ok(span(muted, 0, shot2[0]).equals(span(kept, 0, shot2[0])), `${name}: before the muted clip, the mix is unchanged bit for bit`);
    assert.ok(span(muted, shot2[1], end).equals(span(kept, shot2[1], end)), `${name}: after it, unchanged bit for bit`);
    assert.ok(span(muted, ...shot2).equals(span(none, ...shot2)), `${name}: over the muted clip, exactly the mix with no clip's sound`);
    assert.ok(!span(muted, ...shot2).equals(span(kept, ...shot2)), `${name}: and that clip's sound was there before`);
    const [was, now] = [left(kept), left(muted)];
    assert.ok(Math.abs(level(was, ...middle(1), TONES[1]) - CLIP_LEVEL) < 0.01, `${name}: shot 2's tone played at its level`);
    assert.ok(level(now, ...middle(1), TONES[1]) < 1e-4, `${name}: and is gone`);
    for (const n of [0, 2]) assert.ok(Math.abs(level(now, ...middle(n), TONES[n]) - CLIP_LEVEL) < 0.01, `${name}: shot ${n + 1}'s tone still plays`);
  }
  /* With nothing else in the mix, the muted span is digital silence: every sample exactly zero. */
  const silent = left(await mixOf(mute(noBed, ["s2"]))).subarray(RATE, 2 * RATE);
  assert.ok(silent.every((value) => value === 0), "the muted clip's span is silence");
});

/* ─────────────────────────── 2. the real master, through the cut's route ─────────────────────────── */

test("the real master from a cut started from the plan: every clip's sound starts muted, the clips kept play at their level, the voiceover is untouched, and undo exports the default master exactly", async () => {
  const project = await createProject({ name: "Clip sound master" });
  const shots = [];
  for (const [n, frequency] of TONES.entries()) {
    const shot = await addShot(project.id, { label: `Shot ${n + 1}`, prompt: "The artist's words." });
    await updateShot(project.id, shot.id, { clip: await take("edit-clip-sound-master", frequency, ["red", "lime", "blue"][n]), clipRunId: `run-${n + 1}`,
      durationSeconds: 1, status: "completed", stage: "done" });
    shots.push(shot);
  }
  /* A voiceover, on A3: something else in the mix that no keep or mute may touch. */
  const voice = await bed({ filename: "song_aaaaaaaa-voice.wav", subfolder: `songs/${project.id}`, type: "output" });
  await setProjectSong(project.id, { ref: voice, name: "Narration", durationSeconds: 3, source: "upload", attachedAt: "2026-11-19T00:00:00.000Z" }, "voiceover");
  const command = async (payload) => executeEditSequenceCommand(project.id, { expected: (await getEditSequenceReading(project.id)).expected, requestId: randomUUID(), ...payload });
  const started = await command({ action: "create", from: "current-cut" });
  /* Owner decision A (2026-11-23): generated sound is in the cut, unreviewed, so it starts muted there. */
  assert.deepEqual([...editClipSounds(started.sequence).values()].map((row) => row.state), ["muted", "muted", "muted"], "the cut from the plan has each clip's sound on A1, muted");
  assert.deepEqual(started.sequence.instances.filter((row) => row.trackId === "a1").map((row) => row.linkedId),
    started.sequence.instances.filter((row) => row.trackId === "v1").map((row) => row.linkedId), "each linked to its picture");
  assert.deepEqual(started.sequence.instances.filter((row) => row.trackId === "a3").map((row) => row.gain), [1], "the voiceover on A3, at full level");

  const master = async () => {
    const exported = await command({ action: "export" }), record = exported.editor.exports.at(-1);
    assert.equal(record.entryId, exported.editor.cursor, "the master of the cut as it stands");
    const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(record.ref), "-vn", "-af", "pan=mono|c0=c0", "-ar", String(RATE), "-f", "f32le", "-"],
      { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
    return Float32Array.from({ length: stdout.length / 4 }, (_, n) => stdout.readFloatLE(n * 4));
  };
  const read = (samples, n, frequency) => level(samples, ...middle(n), frequency);
  /* Over a span whose clip is muted, what is left is the voiceover alone: take its tone out and the rest is near silence. */
  const onlyVoice = (samples, n) => {
    const [from, to] = middle(n);
    let rest = 0;
    for (let at = from; at < to; at++) rest += (samples[at] - BED_LEVEL * Math.sin(2 * Math.PI * BED * at / RATE + phase(samples, from, to))) ** 2;
    return Math.sqrt(rest / (to - from));
  };
  const muted = await master();
  for (const n of [0, 1, 2]) {
    assert.ok(read(muted, n, TONES[n]) < 0.003, `the default master leaves shot ${n + 1}'s generated sound out (${read(muted, n, TONES[n]).toFixed(5)})`);
    assert.ok(Math.abs(read(muted, n, BED) - BED_LEVEL) < 0.02, `and plays the voiceover under shot ${n + 1}`);
    assert.ok(onlyVoice(muted, n) < 0.01, `nothing but the voiceover over shot ${n + 1}'s span (rms ${onlyVoice(muted, n).toFixed(5)})`);
  }

  /* The artist keeps shots 01 and 03: one edit, through the same batch the speaker and Keep all send. */
  const batch = editClipSoundBatch((await getEditSequenceReading(project.id)).sequence, [shots[0].id, shots[2].id], true);
  assert.equal(batch.commands.length, 2);
  const kept = await command({ action: "commands", label: "Keep shots 01 and 03's sound", commands: batch.commands });
  assert.equal(kept.editor.history.length, 2, "one entry in the cut's history");
  assert.deepEqual([...editClipSounds(kept.sequence).values()].map((row) => row.state), ["kept", "muted", "kept"]);
  const after = await master();
  assert.ok(Math.abs(after.length - muted.length) <= 2048, "the same length");
  for (const n of [0, 2]) assert.ok(Math.abs(read(after, n, TONES[n]) - CLIP_LEVEL) < 0.02, `shot ${n + 1}'s kept tone plays at its level (${read(after, n, TONES[n]).toFixed(4)})`);
  assert.ok(read(after, 1, TONES[1]) < 0.003, "shot 2's sound, still muted, is still out");
  assert.ok(onlyVoice(after, 1) < 0.01, "and its span is the voiceover alone");
  for (const n of [0, 1, 2]) assert.ok(Math.abs(read(after, n, BED) - read(muted, n, BED)) < 0.003, `the voiceover under shot ${n + 1} is untouched by the keep`);

  /* The cut's own undo, and its master's sound is the default master's, sample for sample. */
  const undone = await command({ action: "undo" });
  assert.deepEqual([...editClipSounds(undone.sequence).values()].map((row) => row.state), ["muted", "muted", "muted"]);
  const again = await master();
  assert.equal(again.length, muted.length);
  assert.ok(Buffer.from(again.buffer).equals(Buffer.from(muted.buffer)), "undo exports exactly the default master's sound");
});

/** The phase of the bed's tone in [from, to), so its fitted sine can be taken out of the signal. */
function phase(samples, from, to) {
  let re = 0, im = 0;
  for (let n = from; n < to; n++) { const angle = 2 * Math.PI * BED * n / RATE; re += samples[n] * Math.cos(angle); im += samples[n] * Math.sin(angle); }
  /* x(n) ≈ A sin(ωn + φ) = A (sin ωn cos φ + cos ωn sin φ): the sin part is im, the cos part re. */
  return Math.atan2(re, im);
}
