import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, appendFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { renderEditSequence, renderEditSequenceDraft, editSequenceRenderFilter } from "@/lib/projects/edit-sequence-render";
import { planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";

const run = promisify(execFile), bin = await resolveFfmpeg();
const track = (id, kind = "video", patch = {}) => ({ id, kind, label: id, order: 0, muted: false, solo: false, locked: false, gain: 1, ...patch });
const instance = (id, sourceId, trackId, patch = {}) => ({ id, sourceId, trackId, startFrame: 0, inFrame: 0, outFrame: 24, holdFrames: 0,
  fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const sequence = (sources, tracks, instances, patch = {}) => ({ version: 1, id: randomUUID(), name: "Native parity fixture", fps: 24,
  width: 64, height: 64, sources, tracks, instances, ...patch });
async function fixture(kind, filter, patch = {}) {
  const id = randomUUID(), ref = { filename: `${id}.${kind === "audio" ? "wav" : "mkv"}`, subfolder: "edit-sequence-cpu-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", filter, ...(kind === "video"
    ? ["-frames:v", "48", "-c:v", "ffv1", "-threads", "2", "-pix_fmt", "yuv420p"] : ["-c:a", "pcm_f32le"]), refToPath(ref)]);
  return probeEditSequenceSource({ key: id, label: id, kind, shotId: null, takeRunId: null, ref, ...patch }, id);
}
async function pictures(ref, width = 64, height = 64) {
  const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(ref), "-an", "-filter_threads", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
    { encoding: "buffer", maxBuffer: 8 * 1024 * 1024 });
  assert.equal(stdout.length % (width * height * 3), 0);
  return { count: stdout.length / (width * height * 3), at: (frame, x = width / 2, y = height / 2) => [...stdout.subarray((frame * width * height + y * width + x) * 3, (frame * width * height + y * width + x) * 3 + 3)] };
}
async function samples(ref) {
  const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(ref), "-vn", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-"],
    { encoding: "buffer", maxBuffer: 4 * 1024 * 1024 });
  return Array.from({ length: stdout.length / 4 }, (_, n) => stdout.readFloatLE(n * 4));
}
const nearRgb = (actual, expected, label) => actual.forEach((channel, n) => assert.ok(Math.abs(channel - expected[n]) <= 7, `${label}: ${actual} expected ${expected}`));

test("native export mixes same-track dissolve before source-over and agrees with the shared preview at every frame", async () => {
  const green = await fixture("video", "color=lime:s=64x64:r=24"), red = await fixture("video", "color=red:s=64x64:r=24"), blue = await fixture("video", "color=blue:s=64x64:r=24");
  const seq = sequence([green, red, blue], [track("bottom"), track("top", "video", { order: 1 })], [
    instance("bed", green.id, "bottom", { outFrame: 48 }), instance("red", red.id, "top", { opacity: .5 }),
    instance("blue", blue.id, "top", { startFrame: 24, inFrame: 12, outFrame: 36, overlapFrames: 12, opacity: .5 }),
  ]), plan = planEditSequence(seq), colours = new Map();
  for (const source of seq.sources) colours.set(source.id, (await pictures(source.ref)).at(0));
  const out = await renderEditSequence(seq, "native-parity", randomUUID()), pixels = await pictures(out);
  assert.equal(pixels.count, plan.durationFrames);
  for (let frame = 0; frame < pixels.count; frame++) {
    let expected = [0, 0, 0];
    for (const group of sampleEditSequence(plan, frame).video) {
      const alpha = group.layers.reduce((sum, layer) => sum + layer.opacity * layer.weight, 0);
      expected = expected.map((channel, n) => channel * (1 - alpha) + group.layers.reduce((sum, layer) => sum + colours.get(layer.sourceId)[n] * layer.opacity * layer.weight, 0));
    }
    nearRgb(pixels.at(frame), expected, `frame ${frame}`);
  }
  // Sequential alpha overlays would produce roughly (48,144,64), not (64,128,64).
  nearRgb(pixels.at(18), [64, 128, 64], "midpoint must preserve track alpha");
  assert.ok((await samples(out)).every(value => Math.abs(value) < .00001), "video instances do not implicitly play source audio");
});

test("contain padding stays transparent, placed pictures end on time, and later gaps are black", async () => {
  const green = await fixture("video", "color=lime:s=64x64:r=24"), red = await fixture("video", "color=red:s=32x64:r=24");
  const seq = sequence([green, red], [track("bottom"), track("top", "video", { order: 1 }), track("clock", "audio", { muted: true })], [
    instance("bed", green.id, "bottom", { outFrame: 36 }),
    instance("portrait", red.id, "top", { startFrame: 6, outFrame: 12, transform: { x: 0, y: 0, width: 64, height: 64 } }),
    instance("tail", green.id, "bottom", { startFrame: 42, outFrame: 6 }),
  ]);
  const pixels = await pictures(await renderEditSequence(seq, "contain-parity", randomUUID()));
  assert.equal(pixels.count, 48);
  nearRgb(pixels.at(12, 4, 32), [0, 255, 0], "transparent padding exposes lower track");
  nearRgb(pixels.at(12, 32, 32), [255, 0, 0], "contained portrait");
  nearRgb(pixels.at(18), [0, 255, 0], "short upper track must end");
  for (let frame = 36; frame < 42; frame++) nearRgb(pixels.at(frame), [0, 0, 0], `gap ${frame}`);
});

test("a take a few rows taller than the frame fills it to every edge, and a box of another shape still contains it (the pillarbox, 2026-11-23)", async () => {
  /* Take 7's 1920x1088 takes in its 1920x1080 cut, at a quarter of the size. Contained, as every Film master was, the
     picture is 476 columns wide between 2-column black bars (1906 between 7 at full size); a source this small
     cannot show the defect at all (60x34 in 64x36 rounds to the full width either way). */
  const take = await fixture("video", "color=red:s=480x272:r=24");
  const frame = sequence([take], [track("picture")], [instance("take", take.id, "picture", { outFrame: 12 })], { width: 480, height: 270 });
  const covered = await pictures(await renderEditSequence(frame, "cover-parity", randomUUID()), 480, 270);
  assert.equal(covered.count, 12);
  for (let at = 0; at < covered.count; at++) for (const x of [0, 1, 478, 479]) for (const y of [0, 135, 269]) nearRgb(covered.at(at, x, y), [255, 0, 0], `frame ${at} column ${x} row ${y}`);
  /* A 16:9 take in a square picture-in-picture box is a real difference of shape: it is contained, and its transparent
     padding shows the track beneath, as before. */
  const bed = await fixture("video", "color=lime:s=480x270:r=24");
  const inset = sequence([bed, take], [track("bottom"), track("top", "video", { order: 1 })], [instance("bed", bed.id, "bottom", { outFrame: 12 }),
    instance("inset", take.id, "top", { outFrame: 12, transform: { x: 140, y: 0, width: 200, height: 200 } })], { width: 480, height: 270 });
  const placed = await pictures(await renderEditSequence(inset, "contain-box", randomUUID()), 480, 270);
  nearRgb(placed.at(6, 240, 100), [255, 0, 0], "the take inside its box");
  nearRgb(placed.at(6, 240, 12), [0, 255, 0], "the square box's padding above the contained take shows the bed");
  nearRgb(placed.at(6, 60, 100), [0, 255, 0], "outside the box");
});

test("the draft preview fits each picture by the size of the proxy it reads, as the master does: a take a few rows taller fills the draft to its edges", async () => {
  /* P8's draft is the master's graph at the preview's size with each picture read from its proxy, so its fit is decided by
     the proxy's own pixel size (`renderEditSequenceDraft` measures it). A proxy keeps its take's shape; the take's own
     bytes stand in for it here. Without that size the draft contains the take between 2-column black bars. */
  const take = await fixture("video", "color=red:s=480x272:r=24");
  const cut = sequence([take], [track("picture")], [instance("take", take.id, "picture", { outFrame: 12 })], { width: 480, height: 270 });
  const ref = { filename: `${randomUUID()}-draft.mp4`, subfolder: "edit-sequence-cpu-fixtures", type: "output" };
  const made = await renderEditSequenceDraft(cut, refToPath(ref), { proxies: new Map([[take.sha256, await readFile(refToPath(take.ref))]]), slate: "fit" });
  assert.deepEqual(made, { width: 480, height: 270, frames: 12, proxies: 1 }, "the picture was read from its proxy");
  const drafted = await pictures(ref, 480, 270);
  assert.equal(drafted.count, 12);
  /* The slate sits in the top-left corner; the rows read here are clear of it. */
  for (let at = 0; at < drafted.count; at++) for (const x of [0, 1, 478, 479]) for (const y of [135, 269]) nearRgb(drafted.at(at, x, y), [255, 0, 0], `draft frame ${at} column ${x} row ${y}`);
});

for (const sampleRate of [48000, 44100]) test(`${sampleRate} Hz audio sample authority and native gain/fades/placement agree without normalization or double join weight`, async () => {
  const tone = await fixture("audio", `aevalsrc=0.25*sin(2*PI*997*t)|0.25*sin(2*PI*997*t):s=${sampleRate}:d=2`);
  assert.equal(tone.frameCount, sampleRate * 2); assert.equal(tone.fpsNumerator, sampleRate); assert.equal(tone.fpsDenominator, 1); assert.equal(tone.hasAudio, true);
  const seq = sequence([tone], [track("sound", "audio", { gain: .5 })], [
    instance("first", tone.id, "sound", { startFrame: 6, outFrame: sampleRate, fadeInFrames: 6, gain: .8 }),
    instance("second", tone.id, "sound", { startFrame: 30, inFrame: sampleRate / 2, outFrame: sampleRate, overlapFrames: 6, fadeOutFrames: 6, gain: .4 }),
  ]), plan = planEditSequence(seq), pcm = await samples(await renderEditSequence(seq, "audio-parity", randomUUID()));
  const graph = editSequenceRenderFilter(plan, new Map([[tone.id, 0]])).replace("[outv]", "[unused]") + ";[unused]nullsink";
  const { stdout: raw } = await run(bin, ["-v", "error", "-i", refToPath(tone.ref), "-filter_complex_threads", "2", "-filter_complex", graph, "-map", "[outa]", "-t", "1.75", "-f", "f32le", "-"], { encoding: "buffer", maxBuffer: 4 * 1024 * 1024 });
  assert.ok(pcm.length >= plan.durationFrames / 24 * 48000);
  let square = 0, exactSquare = 0, count = 0;
  for (let n = 2048; n < plan.durationFrames / 24 * 48000 - 2048; n++) {
    const frame = n * 24 / 48000;
    const expected = sampleEditSequence(plan, frame).audio.reduce((sum, layer) => sum + .25 * Math.sin(2 * Math.PI * 997 * layer.sourceSeconds) * layer.gain, 0);
    square += (pcm[n] - expected) ** 2; count++;
    exactSquare += (raw.readFloatLE(n * 8) - expected) ** 2;
  }
  assert.ok(Math.sqrt(exactSquare / count) < (sampleRate === 48000 ? .000001 : .00002), "the actual uncompressed filter graph agrees per sample before lossy delivery encoding");
  assert.ok(Math.sqrt(square / count) < .006, `PCM residual ${Math.sqrt(square / count)} must track per-sample preview envelopes`);
  assert.ok(pcm.slice(2048, 10000).every(value => Math.abs(value) < .0001), "placement preserves leading silence");
});

test("mixed-rate placed video and terminal holds keep the preview's exact native frame", async () => {
  const source = await fixture("video", "nullsrc=s=64x64:r=60,geq=lum='16+3*N':cb=128:cr=128");
  const seq = sequence([source], [track("picture")], [instance("take", source.id, "picture", { startFrame: 3, outFrame: 47, holdFrames: 3 })]);
  const plan = planEditSequence(seq), original = await pictures(source.ref), actual = await pictures(await renderEditSequence(seq, "native-frame-parity", randomUUID()));
  assert.equal(actual.count, plan.durationFrames);
  for (let frame = 0; frame < actual.count; frame++) {
    const layer = sampleEditSequence(plan, frame).video[0]?.layers[0];
    nearRgb(actual.at(frame), layer ? original.at(layer.sourceFrame) : [0, 0, 0], `mixed-rate frame ${frame}`);
  }
});

test("video source audio plays only through an explicit audio instance and respects audio mute/solo", async () => {
  const id = randomUUID(), ref = { filename: `${id}.mkv`, subfolder: "edit-sequence-cpu-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", "color=red:s=64x64:r=24", "-f", "lavfi", "-i", "sine=frequency=997:sample_rate=48000",
    "-t", "1", "-c:v", "ffv1", "-threads", "2", "-c:a", "pcm_s16le", refToPath(ref)]);
  const source = await probeEditSequenceSource({ key: id, label: id, kind: "video", shotId: null, takeRunId: null, ref }, id);
  assert.equal(source.hasAudio, true);
  const video = instance("picture", source.id, "v"), sound = instance("sound", source.id, "a");
  const rms = pcm => Math.sqrt(pcm.slice(4000, 40000).reduce((sum, value) => sum + value * value, 0) / 36000);
  const render = async (tracks, instances) => samples(await renderEditSequence(sequence([source], tracks, instances), "explicit-audio", randomUUID()));
  assert.ok(rms(await render([track("v")], [video])) < .00001, "picture does not secretly duplicate its soundtrack");
  assert.ok(rms(await render([track("v"), track("a", "audio")], [video, sound])) > .01);
  assert.ok(rms(await render([track("v"), track("a", "audio", { muted: true })], [video, sound])) < .00001);
  assert.ok(rms(await render([track("v"), track("a", "audio"), track("silent-solo", "audio", { solo: true })], [video, sound])) < .00001);
});

test("reserved export identities never overwrite a master and changed frozen source bytes refuse", async () => {
  const source = await fixture("video", "color=red:s=64x64:r=24"), seq = sequence([source], [track("picture")], [instance("take", source.id, "picture")]);
  const id = randomUUID(), out = await renderEditSequence(seq, "preservation", id), original = await readFile(refToPath(out));
  await assert.rejects(() => renderEditSequence(seq, "preservation", id), /exists|not overwrit/i);
  assert.deepEqual(await readFile(refToPath(out)), original);
  await appendFile(refToPath(source.ref), "changed frozen source");
  await assert.rejects(() => renderEditSequence(seq, "preservation", randomUUID()), /match|changed/i);
  assert.deepEqual(await readFile(refToPath(out)), original);
});
