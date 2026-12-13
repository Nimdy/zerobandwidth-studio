/**
 * THE CUT'S EXPORTS, THE PURE HALF (P8, spec §4.8): the preview is the same plan at 960 px (every frame number kept), a
 * new aspect reframes the same takes centred and changes nothing else, the draft slate rides in the title script, and
 * the archive's name fence refuses the audit documents and secrets. No file, no ffmpeg, no GPU.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ASPECT_CANVAS } from "@/lib/comfy/ffmpeg";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { editTitleScript } from "@/lib/projects/edit-titles";
import { EDIT_ASPECTS, editArchiveRefusal, editDraftSlate, editPreviewSequence, editPreviewSize, editReframeSequence, editSequenceAspect } from "@/lib/projects/edit-export";

const source = (id, frames) => ({ id, label: id, kind: "video", shotId: null, hasAudio: false, ref: { filename: `${id}.mp4`, subfolder: "x", type: "output" }, clipRunId: null,
  sha256: id[0].repeat(64), byteLength: 10, frameCount: frames, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, patch = {}) => ({ id, kind, label: id.toUpperCase(), order, muted: false, solo: false, locked: false, gain: 1, ...patch });
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 24, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const cut = (patch = {}) => ({ version: 1, id: "cut", name: "First cut", fps: 24, width: 1920, height: 1080, sources: [source("a", 48), source("b", 48)],
  tracks: [track("v1", "video", 0), track("v2", "video", 1), track("a1", "audio", 0)],
  instances: [clip("i1", "a", "v1", 0, { holdFrames: 6 }), clip("i2", "b", "v1", 30, { inFrame: 8, outFrame: 32, overlapFrames: 4 }),
    clip("pip", "b", "v2", 10, { transform: { x: 1280, y: 40, width: 600, height: 338 } })],
  titles: [{ id: "t1", kind: "title", trackId: "v2", text: "Deep Core", startFrame: 2, durationFrames: 20, color: "#FFFFFF" }], ...patch });
const timing = (sequence) => planEditSequence(sequence).tracks.flatMap((row) => row.entries.map((entry) => [row.track.id, entry.instance.id, entry.startFrame, entry.endFrame, entry.prerollStartFrame]));

test("the preview is the same plan at 960 px on its long side: every frame where it was, placements scaled", () => {
  assert.deepEqual([editPreviewSize(1920, 1080), editPreviewSize(1080, 1920), editPreviewSize(1080, 1080), editPreviewSize(640, 360)].map(({ width, height }) => [width, height]),
    [[960, 540], [540, 960], [960, 960], [640, 360]]);
  const sequence = cut(), preview = editPreviewSequence(sequence);
  assert.deepEqual([preview.width, preview.height], [960, 540]);
  assert.deepEqual(timing(preview), timing(sequence), "no frame moves");
  assert.equal(planEditSequence(preview).durationFrames, planEditSequence(sequence).durationFrames);
  assert.deepEqual(preview.instances.find((row) => row.id === "pip").transform, { x: 640, y: 20, width: 300, height: 169 });
  assert.equal(preview.instances.find((row) => row.id === "i1").transform, undefined, "a full-frame clip stays full frame");
  assert.deepEqual([preview.sources, preview.titles, preview.tracks], [sequence.sources, sequence.titles, sequence.tracks]);
});

test("a 9:16 version reframes the same takes, centred, and changes nothing else; a locked picture track refuses", () => {
  assert.deepEqual(EDIT_ASPECTS.map((row) => [row.id, row.width, row.height]), Object.entries(ASPECT_CANVAS).map(([id, size]) => [id, size.w, size.h]), "the canvases the rest of the product uses");
  const sequence = cut(), vertical = editReframeSequence(sequence, "9:16");
  assert.deepEqual([vertical.width, vertical.height, editSequenceAspect(vertical), editSequenceAspect(sequence)], [1080, 1920, "9:16", "16:9"]);
  /* The 16:9 picture covers 1080 × 1920 at 16/9 of its size, centred: 3413 wide, 1167 px off each side. */
  assert.deepEqual(vertical.instances.find((row) => row.id === "i1").transform, { x: -1167, y: 0, width: 3413, height: 1920 });
  /* The picture-in-picture keeps its share of the frame (its centre at the same fraction across and down) and its area. */
  assert.deepEqual(vertical.instances.find((row) => row.id === "pip").transform, { x: 589, y: 203, width: 600, height: 338 });
  assert.deepEqual(timing(vertical), timing(sequence), "no frame moves");
  assert.deepEqual([vertical.sources, vertical.titles, vertical.tracks, vertical.id, vertical.name], [sequence.sources, sequence.titles, sequence.tracks, sequence.id, sequence.name]);
  assert.deepEqual(vertical.instances.map(({ transform: _t, ...rest }) => rest), sequence.instances.map(({ transform: _t, ...rest }) => rest), "only placements change");
  assert.throws(() => editReframeSequence(sequence, "16:9"), /already 16:9/);
  assert.throws(() => editReframeSequence(cut({ tracks: [track("v1", "video", 0, { locked: true }), track("v2", "video", 1), track("a1", "audio", 0)] }), "1:1"), /Unlock V1/);
  /* Aspects do not compound: back to 16:9 is the original placement exactly, and 9:16 to 1:1 frames as 16:9 to 1:1 does. */
  assert.deepEqual(editReframeSequence(vertical, "16:9"), sequence);
  const square = editReframeSequence(vertical, "1:1"), direct = editReframeSequence(sequence, "1:1");
  assert.deepEqual([square.width, square.height], [1080, 1080]);
  assert.deepEqual(square.instances.find((row) => row.id === "i1").transform, { x: -420, y: 0, width: 1920, height: 1080 });
  assert.deepEqual(square.instances.find((row) => row.id === "i1"), direct.instances.find((row) => row.id === "i1"));
  /* A frame the artist pushed to its left edge on 9:16 keeps showing the left on 1:1. */
  const pushed = { ...vertical, instances: vertical.instances.map((row) => row.id === "i1" ? { ...row, transform: { ...row.transform, x: 0 } } : row) };
  assert.equal(editReframeSequence(pushed, "1:1").instances.find((row) => row.id === "i1").transform.x, 0);
});

test("the draft slate is one more event in the title script, over the whole cut, or a script of its own", () => {
  const sequence = cut(), frames = planEditSequence(sequence).durationFrames;
  const own = editDraftSlate(null, sequence, frames, "First cut · revision 3");
  const events = (script) => script.split("\n").filter((line) => line.startsWith("Dialogue:"));
  assert.equal(events(own).length, 1);
  assert.match(events(own)[0], /^Dialogue: 99,0:00:00\.00,0:00:02\.(\d\d),zb-draft,/);
  assert.ok(Number(events(own)[0].split(",")[2].slice(-2)) / 100 + 2 > frames / 24, "the slate lasts past the last frame");
  const titles = editTitleScript(sequence), slated = editDraftSlate(titles, sequence, frames, "First cut · revision 3");
  assert.deepEqual(events(slated).slice(0, -1), events(titles), "every title is kept as it was");
  assert.match(events(slated).at(-1), /zb-draft/);
  const styles = slated.slice(slated.indexOf("[V4+ Styles]"), slated.indexOf("[Events]"));
  assert.match(styles, /^Style: zb-draft,/m, "the slate's style is declared with the others");
  assert.equal(editDraftSlate(null, sequence, frames, "A {\\b1} trick\nline").includes("{\\b1}"), false, "the cut's name cannot become a libass override");
});

test("the archive's name fence refuses the audit documents and secrets, whatever their folder or case", () => {
  for (const name of ["CLAUDE_CLEAN_INSTALL_SOURCE_AUDIT.md", "x/grok_dgx_infrastructure_recovery_audit.md", ".env", ".env.local", "id_rsa", "deploy.pem", "server.key", "aws-credentials.json", "api-token.txt", ".npmrc"])
    assert.notEqual(editArchiveRefusal(name), null, name);
  for (const name of ["ComfyUI_00042_.mp4", "S2-05_t3_ab12cd34.mp4", "song.wav", "keyframe_0001.png"]) assert.equal(editArchiveRefusal(name), null, name);
});
