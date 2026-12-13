/**
 * TITLES, LOWER THIRDS, END CARDS AND CAPTIONS (P6, spec §4.6): optional on the sequence, so a cut saved before them loads,
 * plans and changes exactly as it did; each is one closed command under the sequence's history; an anchored title travels
 * with its clip; and the export burns each one in on exactly the output frames the preview draws it, in its own colour.
 * Real FFmpeg and libass on synthetic sources, isolated data (tests/setup.mjs). No GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveFfmpeg, refToPath } from "@/lib/comfy/ffmpeg";
import { probeEditSequenceSource } from "@/lib/projects/edit-sequence-media";
import { renderEditSequence } from "@/lib/projects/edit-sequence-render";
import { applyEditSequenceCommand, editTitleSpans, parseEditSequence, parseEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { editAssText, editAssTime, editLookPalette, editTitleScript, editTitlesAt } from "@/lib/projects/edit-titles";

const run = promisify(execFile), bin = await resolveFfmpeg();
const track = (id, kind = "video", patch = {}) => ({ id, kind, label: id, order: 0, muted: false, solo: false, locked: false, gain: 1, ...patch });
const instance = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 12, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const source = (id, frames = 48) => ({ id, label: id, kind: "video", shotId: null, hasAudio: false, ref: { filename: `${id}.mp4`, subfolder: "x", type: "output" }, clipRunId: null,
  sha256: "a".repeat(64), byteLength: 10, frameCount: frames, fpsNumerator: 24, fpsDenominator: 1 });
const saved = () => ({ version: 1, id: "saved-cut", name: "A cut saved before titles", fps: 24, width: 64, height: 64, sources: [source("s1"), source("s2")],
  tracks: [track("v1"), track("v2", "video", { order: 1 })], instances: [instance("one", "s1", "v1", 0), instance("two", "s2", "v1", 12)] });
const title = (patch = {}) => ({ id: "t1", kind: "title", trackId: "v2", text: "Deep Core", startFrame: 2, durationFrames: 6, color: "#FFFFFF", ...patch });

test("a cut saved before titles loads, plans and changes exactly as it did, and no command it was never given adds a title or a duck", () => {
  const before = saved(), parsed = parseEditSequence(structuredClone(before));
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), before, "parsing an old cut returns its own fields and nothing else");
  assert.equal(planEditSequence(parsed).durationFrames, 24);
  const moved = applyEditSequenceCommand(parsed, { kind: "ripple-trim", instanceId: "one", edge: "out", frames: -2 });
  assert.equal(Object.hasOwn(moved, "titles"), false, "a trim does not invent a titles list");
  assert.ok(moved.tracks.every(row => !Object.hasOwn(row, "duck")), "nor a duck on any track");
  const muted = applyEditSequenceCommand(parsed, { kind: "track-settings", trackId: "v1", patch: { muted: true } });
  assert.deepEqual(Object.keys(muted.tracks[0]).sort(), Object.keys(before.tracks[0]).sort());
});

test("a title is put in, replaced and removed by id as one closed command each, and refuses a locked or a sound track", () => {
  let cut = parseEditSequence(saved());
  cut = applyEditSequenceCommand(cut, { kind: "title", title: title() });
  assert.deepEqual(cut.titles.map(row => [row.id, row.text, row.startFrame]), [["t1", "Deep Core", 2]]);
  cut = applyEditSequenceCommand(cut, { kind: "title", title: title({ text: "Deep Core\nPart one", startFrame: 4 }) });
  assert.deepEqual(cut.titles.map(row => [row.text, row.startFrame]), [["Deep Core\nPart one", 4]], "the same id replaces, never duplicates");
  assert.equal(parseEditSequenceCommand({ kind: "title", title: title({ color: "white" }) }), null, "a colour is #rrggbb");
  assert.equal(parseEditSequenceCommand({ kind: "title", title: title({ text: "bell\u0007" }) }), null, "no control characters but a line break");
  assert.equal(parseEditSequenceCommand({ kind: "title", title: title({ fadeFrames: 4 }) }), null, "fades cannot overlap in the middle");
  const locked = applyEditSequenceCommand(cut, { kind: "track-settings", trackId: "v2", patch: { locked: true } });
  assert.throws(() => applyEditSequenceCommand(locked, { kind: "title-delete", titleId: "t1" }), /Unlock/);
  const sound = { ...saved(), tracks: [...saved().tracks, track("a1", "audio")] };
  assert.throws(() => applyEditSequenceCommand(parseEditSequence(sound), { kind: "title", title: title({ trackId: "a1" }) }), /picture track/);
  cut = applyEditSequenceCommand(cut, { kind: "title-delete", titleId: "t1" });
  assert.deepEqual(cut.titles, []);
  assert.throws(() => applyEditSequenceCommand(cut, { kind: "title-delete", titleId: "t1" }), /no longer/);
});

test("an anchored title travels with its clip through a ripple and a move to another cut, and keeps its frame when the clip goes", () => {
  let cut = applyEditSequenceCommand(parseEditSequence(saved()), { kind: "title", title: title({ kind: "lower-third", startFrame: 0, anchor: { instanceId: "two", offsetFrames: 3 } }) });
  assert.equal(editTitleSpans(cut)[0].startFrame, 15, "the clip's start plus the offset");
  cut = applyEditSequenceCommand(cut, { kind: "ripple-trim", instanceId: "one", edge: "out", frames: -4 });
  assert.equal(cut.titles[0].startFrame, 11, "the ripple moved the clip and the title with it");
  cut = applyEditSequenceCommand(cut, { kind: "rearrange", instanceId: "two", beforeId: "one" });
  assert.equal(editTitleSpans(cut)[0].startFrame, 3);
  cut = applyEditSequenceCommand(cut, { kind: "delete", instanceId: "two", ripple: true });
  assert.deepEqual([cut.titles[0].startFrame, Object.hasOwn(cut.titles[0], "anchor")], [3, false], "its clip is gone: it stays where it last played");
});

test("an end card after the last clip lengthens the sequence, and a muted picture track hides its titles in the preview and the export", () => {
  const cut = applyEditSequenceCommand(parseEditSequence(saved()), { kind: "title", title: title({ id: "end", kind: "end-card", startFrame: 24, durationFrames: 12 }) });
  assert.equal(planEditSequence(cut).durationFrames, 36);
  assert.deepEqual(editTitlesAt(cut, 30).map(row => row.title.id), ["end"]);
  const muted = applyEditSequenceCommand(cut, { kind: "track-settings", trackId: "v2", patch: { muted: true } });
  assert.deepEqual(editTitlesAt(muted, 30), []);
  assert.equal(editTitleScript(muted), null, "the export draws nothing a muted track holds");
});

test("libass time and text: each edge falls after the previous frame and at or before its own, and the artist's braces never become overrides", () => {
  for (const fps of [24, 25, 30, 60]) for (let frame = 1; frame < 400; frame++) {
    const [h, m, s] = editAssTime(frame, fps).split(":").map(Number), seconds = h * 3600 + m * 60 + s;
    assert.ok(seconds <= frame / fps + 1e-9 && seconds > (frame - 1) / fps, `${frame}@${fps}`);
  }
  assert.equal(editAssText("a{\\b1}b\nc"), "a\\{\\⁠b1\\}b\\Nc");
});

test("the look palette is the ACCEPTED Film look's chosen pitch, each colour once; a draft or an unchosen pitch offers nothing", () => {
  const pitch = (letter, palette) => ({ letter, palette });
  const look = (status, chosen, version = 1) => ({ kind: "film.look", status, version, content: { version: 1, chosen, pitches: [pitch("A", [{ name: "Ember", hex: "#c8501e", role: "key" }, { name: "Ember", hex: "#C8501E", role: "accent" }, { name: "Ink", hex: "#101418", role: "shadow" }]), pitch("B", [{ name: "Moss", hex: "#405030", role: "key" }])] } });
  assert.deepEqual(editLookPalette([look("accepted", "A")]).map(row => row.hex), ["#C8501E", "#101418"]);
  assert.deepEqual(editLookPalette([look("draft", "B", 2), look("accepted", "B")]).map(row => row.name), ["Moss"]);
  assert.deepEqual(editLookPalette([look("accepted", null)]), []);
  assert.deepEqual(editLookPalette(undefined), []);
});

async function black(frames) {
  const ref = { filename: `${randomUUID()}.mp4`, subfolder: "edit-sequence-title-fixtures", type: "output" };
  await mkdir(path.dirname(refToPath(ref)), { recursive: true });
  await run(bin, ["-nostdin", "-n", "-f", "lavfi", "-i", "color=black:s=320x180:r=24", "-frames:v", String(frames), "-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p", refToPath(ref)]);
  return probeEditSequenceSource({ key: ref.filename, label: "black", kind: "video", shotId: null, takeRunId: null, ref }, randomUUID());
}
async function frames(ref, width, height) {
  const { stdout } = await run(bin, ["-v", "error", "-threads", "2", "-i", refToPath(ref), "-an", "-filter_threads", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024 });
  const size = width * height * 3;
  return Array.from({ length: stdout.length / size }, (_, n) => stdout.subarray(n * size, (n + 1) * size));
}
const lit = (frame) => { let count = 0; for (let n = 0; n < frame.length; n += 3) if (frame[n] + frame[n + 1] + frame[n + 2] > 120) count++; return count; };

test("the export burns each title in on exactly the frames the preview draws it, over the picture and past the last clip, in its own colour", async () => {
  const take = await black(24);
  let cut = { version: 1, id: randomUUID(), name: "Title parity", fps: 24, width: 320, height: 180, sources: [take],
    tracks: [track("v1"), track("v2", "video", { order: 1 })], instances: [instance("clip", take.id, "v1", 0, { outFrame: 24 })] };
  cut = applyEditSequenceCommand(cut, { kind: "title", title: title({ id: "red", text: "{\\b1}RED", startFrame: 5, durationFrames: 4, color: "#FF0000" }) });
  cut = applyEditSequenceCommand(cut, { kind: "title", title: title({ id: "end", kind: "end-card", text: "THE END", startFrame: 24, durationFrames: 6, color: "#00FF00" }) });
  const plan = planEditSequence(cut);
  assert.equal(plan.durationFrames, 30);
  const out = await frames(await renderEditSequence(cut, "title-parity", randomUUID()), 320, 180);
  assert.equal(out.length, 30);
  out.forEach((frame, n) => {
    const drawn = editTitlesAt(cut, n).map(row => row.title.id);
    assert.equal(lit(frame) > 20, drawn.length > 0, `frame ${n}: the preview draws [${drawn}] and the export ${lit(frame) > 20 ? "drew text" : "drew none"}`);
    if (!drawn.length) return;
    let red = 0, green = 0;
    for (let at = 0; at < frame.length; at += 3) { if (frame[at] > 150 && frame[at + 1] < 90) red++; if (frame[at + 1] > 150 && frame[at] < 90) green++; }
    assert.ok(drawn[0] === "red" ? red > 20 && green === 0 : green > 20 && red === 0, `frame ${n} is drawn in ${drawn[0]}'s colour`);
  });
});
