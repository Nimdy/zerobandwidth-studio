/**
 * DUCKING BY PLACEMENT (P6, spec §4.5 "Mixer"): a music track ducked under the voice track drops to its duck gain while a
 * voice clip is placed, with linear ramps outside the clip, and the export's filter applies the same envelope the preview's
 * sampler computes at every frame. Real FFmpeg on a steady tone over a silent "voice", so the output's level is the
 * envelope alone. Isolated data (tests/setup.mjs). No GPU.
 *
 * A SILENT CLIP DUCKS NOTHING (owner decision A, 2026-11-23): a new cut starts each clip's generated sound at gain 0, so a
 * key clip at gain 0, or a key track at gain 0, must not dip the music under silence. Held in the sampler, in the master's
 * own graph (PCM before any encoder, bit for bit) and in the interchange's volume keyframes; a clip at 0.01 still ducks.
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
import { editDuckExpression, editSequenceRenderFilter, renderEditSequence } from "@/lib/projects/edit-sequence-render";
import { applyEditSequenceCommand, editDuckDepth, editDuckSpans, parseEditSequenceCommand, planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";
import { editOtio } from "@/lib/projects/edit-interchange";

const run = promisify(execFile), bin = await resolveFfmpeg();
const track = (id, order, patch = {}) => ({ id, kind: "audio", label: id, order, muted: false, solo: false, locked: false, gain: 1, ...patch });
const clip = (id, sourceId, trackId, startFrame, outFrame) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
async function sound(expression, seconds) {
  const ref = { filename: `${randomUUID()}.wav`, subfolder: "edit-sequence-duck-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", `aevalsrc=exprs='${expression}|${expression}':s=48000:d=${seconds}`, "-c:a", "pcm_f32le", refToPath(ref)]);
  return probeEditSequenceSource({ key: ref.filename, label: "sound", kind: "audio", shotId: null, takeRunId: null, ref }, randomUUID());
}
function cut(music, voice, duck) {
  return { version: 1, id: randomUUID(), name: "Duck", fps: 24, width: 64, height: 64, sources: [music, voice],
    tracks: [track("music", 0, duck ? { duck } : {}), track("voice", 1)],
    instances: [clip("bed", music.id, "music", 0, 48000 * 3), clip("line", voice.id, "voice", 24, 48000)] };
}

test("the duck is a closed track setting: under other sound tracks only, a gain below one, a bounded ramp; null removes it", () => {
  assert.ok(parseEditSequenceCommand({ kind: "track-settings", trackId: "music", patch: { duck: { by: ["voice"], gain: 0.25, rampFrames: 6 } } }));
  for (const duck of [{ by: [], gain: 0.25, rampFrames: 6 }, { by: ["voice"], gain: 1, rampFrames: 6 }, { by: ["voice"], gain: 0.2, rampFrames: 241 }, { by: ["voice"], gain: 0.2 }])
    assert.equal(parseEditSequenceCommand({ kind: "track-settings", trackId: "music", patch: { duck } }), null, JSON.stringify(duck));
  const base = cut({ ...fake("m"), hasAudio: true }, fake("v"));
  const ducked = applyEditSequenceCommand(base, { kind: "track-settings", trackId: "music", patch: { duck: { by: ["voice"], gain: 0.5, rampFrames: 0 } } });
  assert.deepEqual(ducked.tracks[0].duck, { by: ["voice"], gain: 0.5, rampFrames: 0 });
  assert.throws(() => applyEditSequenceCommand(base, { kind: "track-settings", trackId: "music", patch: { duck: { by: ["music"], gain: 0.5, rampFrames: 0 } } }), /other sound tracks/);
  const cleared = applyEditSequenceCommand(ducked, { kind: "track-settings", trackId: "music", patch: { duck: null } });
  assert.equal(Object.hasOwn(cleared.tracks[0], "duck"), false);
});
function fake(id) { return { id, label: id, kind: "audio", shotId: null, hasAudio: true, ref: { filename: `${id}.wav`, subfolder: "x", type: "output" }, clipRunId: null, sha256: "b".repeat(64), byteLength: 1, frameCount: 48000 * 3, fpsNumerator: 48000, fpsDenominator: 1 }; }

test("the preview's sampler ducks the music while the voice clip plays, ramping outside it; a muted voice ducks nothing", () => {
  const plan = planEditSequence(cut(fake("m"), fake("v"), { by: ["voice"], gain: 0.25, rampFrames: 6 }));
  const music = frame => sampleEditSequence(plan, frame).audio.find(row => row.trackId === "music").gain;
  assert.equal(music(10), 1);
  assert.equal(music(21), 1 - 0.75 * 0.5, "halfway down the ramp before the line");
  for (const frame of [24, 30, 47.5]) assert.equal(music(frame), 0.25);
  assert.equal(music(51), 1 - 0.75 * 0.5, "halfway back up after it");
  assert.equal(music(60), 1);
  const silent = planEditSequence(applyEditSequenceCommand(cut(fake("m"), fake("v"), { by: ["voice"], gain: 0.25, rampFrames: 6 }), { kind: "track-settings", trackId: "voice", patch: { muted: true } }));
  assert.equal(sampleEditSequence(silent, 30).audio.find(row => row.trackId === "music").gain, 1);
  const track = plan.tracks.find(row => row.track.id === "music").track;
  assert.deepEqual(editDuckSpans(plan, track), [{ startFrame: 24, endFrame: 48 }]);
  assert.equal(editDuckExpression(plan, track, "t", 0, 10), "1", "a clip the duck cannot reach evaluates nothing");
});

test("the export's duck matches the sampler frame by frame on a steady tone under a silent voice", async () => {
  const music = await sound("0.5*sin(2*PI*1000*t)", 3), voice = await sound("0", 1);
  const sequence = cut(music, voice, { by: ["voice"], gain: 0.25, rampFrames: 6 }), plan = planEditSequence(sequence);
  const out = await renderEditSequence({ ...sequence, sources: sequence.sources, instances: sequence.instances, tracks: sequence.tracks }, "duck-parity", randomUUID());
  const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(out), "-vn", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-"], { encoding: "buffer", maxBuffer: 16 * 1024 * 1024 });
  const samples = Array.from({ length: stdout.length / 4 }, (_, n) => stdout.readFloatLE(n * 4));
  const track = plan.tracks.find(row => row.track.id === "music").track, spans = editDuckSpans(plan, track);
  /* RMS over each output frame's 2000 samples, against the tone's RMS times the mean envelope over the same samples. */
  for (let frame = 2; frame < 70; frame++) {
    let energy = 0, envelope = 0;
    for (let n = frame * 2000; n < (frame + 1) * 2000; n++) {
      energy += samples[n] ** 2;
      envelope += (1 - 0.75 * editDuckDepth(spans, 6, n * 24 / 48000)) ** 2;
    }
    const measured = Math.sqrt(energy / 2000), expected = 0.5 / Math.SQRT2 * Math.sqrt(envelope / 2000);
    assert.ok(Math.abs(measured - expected) <= 0.02 * 0.5 + 0.004, `frame ${frame}: measured ${measured.toFixed(4)}, the sampler's envelope gives ${expected.toFixed(4)}`);
  }
});

/* ─────────────────────────── a silent clip ducks nothing (owner decision A, 2026-11-23) ─────────────────────────── */

const DUCK = { by: ["voice"], gain: 0.25, rampFrames: 6 };
/** The cut with its voice clip at a gain, or its voice track at one; `duck: null` is the same cut with no duck at all. */
const voiced = (music, voice, { clipGain = 1, trackGain = 1, duck = DUCK } = {}) => {
  const sequence = cut(music, voice, duck ?? undefined);
  return { ...sequence, tracks: sequence.tracks.map(row => row.id === "voice" ? { ...row, gain: trackGain } : row),
    instances: sequence.instances.map(row => row.id === "line" ? { ...row, gain: clipGain } : row) };
};
/** The interchange's volume keyframes on the music's lane (the OTIO's own metadata). */
function musicKeyframes(sequence) {
  const media = sequence.sources.map((row, n) => ({ sourceIds: [row.id], kind: row.kind, sha256: row.sha256, byteLength: row.byteLength, frameCount: row.frameCount,
    fpsNumerator: row.fpsNumerator, fpsDenominator: row.fpsDenominator, hasAudio: row.hasAudio, runId: null, shotId: null, planShotId: null, sceneId: null, sceneNumber: null,
    shotNumber: null, take: null, label: row.label, lane: null, file: `sound-${n}.wav` }));
  const document = JSON.parse(editOtio({ sequence, plan: planEditSequence(sequence), media }));
  return document.tracks.children.find(row => row.metadata.zerobandwidth.trackId === "music").metadata.zerobandwidth.volumeKeyframes;
}

test("a voice clip at gain 0, or on a voice track at gain 0, ducks nothing in the sampler or the interchange; at 0.01 it still ducks", () => {
  const plain = planEditSequence(voiced(fake("m"), fake("v"), { duck: null }));
  const music = (plan, frame) => sampleEditSequence(plan, frame).audio.find(row => row.trackId === "music").gain;
  for (const options of [{ clipGain: 0 }, { trackGain: 0 }]) {
    const sequence = voiced(fake("m"), fake("v"), options), plan = planEditSequence(sequence), words = JSON.stringify(options);
    assert.deepEqual(editDuckSpans(plan, plan.tracks.find(row => row.track.id === "music").track), [], `${words}: no span`);
    for (let frame = 0; frame < plan.durationFrames; frame += 0.5) assert.equal(music(plan, frame), music(plain, frame), `${words}, frame ${frame}: the music as if it never ducked`);
    assert.deepEqual(musicKeyframes(sequence), [], `${words}: the interchange carries no duck either`);
  }
  const quiet = voiced(fake("m"), fake("v"), { clipGain: 0.01 }), plan = planEditSequence(quiet);
  assert.equal(music(plan, 30), 0.25, "a clip at 0.01 still plays, so the music still ducks under it");
  assert.equal(music(plan, 21), 1 - 0.75 * 0.5, "with its ramp");
  assert.deepEqual(musicKeyframes(quiet), [[18, 1], [24, 0.25], [48, 0.25], [54, 1]]);
});

/** The `[outa]` of the master's own graph as 32-bit float stereo, before any encoder; its picture run to null. */
async function mixOf(sequence) {
  const plan = planEditSequence(sequence), indexes = new Map(sequence.sources.map((row, index) => [row.id, index]));
  const dir = await mkdtemp(path.join(os.tmpdir(), "zb-duck-silent-"));
  try {
    const script = path.join(dir, "graph.ffmpeg"), out = path.join(dir, "mix.f32");
    await writeFile(script, editSequenceRenderFilter(plan, indexes));
    await run(bin, ["-nostdin", "-v", "error", ...sequence.sources.flatMap(row => ["-threads", "2", "-i", refToPath(row.ref)]), "-filter_complex_threads", "2",
      "-filter_complex_script", script, "-map", "[outv]", "-f", "null", "-", "-map", "[outa]", "-c:a", "pcm_f32le", "-f", "f32le", out]);
    return await readFile(out);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
/** How loud one frequency is over [from, to) of the left channel (Goertzel): a sine of amplitude A reads A. */
function level(bytes, from, to, frequency) {
  const k = 2 * Math.cos(2 * Math.PI * frequency / 48000);
  let s1 = 0, s2 = 0;
  for (let n = from; n < to; n++) { const s0 = bytes.readFloatLE(n * 8) + k * s1 - s2; s2 = s1; s1 = s0; }
  return 2 * Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - k * s1 * s2)) / (to - from);
}

test("the master's own graph: under a voice clip or track at gain 0 the music is the unducked music bit for bit; at 0.01 it is ducked", async () => {
  const music = await sound("0.5*sin(2*PI*1000*t)", 3), voice = await sound("0.3*sin(2*PI*3000*t)", 1);
  const [plain, silent, flat, quiet] = await Promise.all([
    mixOf(voiced(music, voice, { duck: null, clipGain: 0 })),
    mixOf(voiced(music, voice, { clipGain: 0 })),
    mixOf(voiced(music, voice, { trackGain: 0 })),
    mixOf(voiced(music, voice, { clipGain: 0.01 })),
  ]);
  assert.equal(plain.length, 72 * 2000 * 8, "three seconds, stereo float");
  assert.ok(silent.equals(plain), "a duck keyed on a clip at gain 0 changes no sample of the master");
  assert.ok(flat.equals(plain), "nor one keyed on a track at gain 0");
  /* The voice plays from frame 24 to 48; frames 30 to 42 are clear of the ramps. */
  const [from, to] = [30 * 2000, 42 * 2000];
  assert.ok(Math.abs(level(plain, from, to, 1000) - 0.5) < 0.01, "the music at its level with nothing ducking it");
  assert.ok(Math.abs(level(quiet, from, to, 1000) - 0.125) < 0.01, `at 0.01 the clip still ducks the music to a quarter (${level(quiet, from, to, 1000).toFixed(4)})`);
});
