/**
 * THE TRIM AND EDIT COMMANDS (spec §4.1–4.2, P5): exact frame arithmetic for each one, and its boundaries: no handle, the
 * take's end, a collision, a cut that is not there. Every command is a pure, closed mutation that is applied whole or
 * refused whole; a refusal leaves the sequence exactly as it was.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { applyEditSequenceCommand, parseEditSequence, parseEditSequenceCommand, planEditSequence, sampleEditSequence, EditSequenceError } from "@/lib/projects/edit-sequence";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { timelineEditSample } from "@/lib/projects/timeline-edit";

const HASH = "a".repeat(64);
const source = (id, patch = {}) => ({ id, label: id, kind: "video", shotId: `shot-${id}`, hasAudio: true, ref: { filename: `${id}.mp4`, subfolder: "trim", type: "output" },
  clipRunId: `run-${id}`, sha256: HASH, byteLength: 100, frameCount: 96, fpsNumerator: 24, fpsDenominator: 1, ...patch });
const track = (id, kind, order) => ({ id, kind, label: id.toUpperCase(), order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, inFrame, outFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame, outFrame,
  holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
/**
 * The fixture cut, 24 fps, every take 96 native frames at 24 fps (one native frame is one output frame):
 *   V1  a 0–48 (S 24–72) · b 48–96 (T 12–60) · c 96–120 (S 0–24)
 *   A1  a-snd 0–48 (linked to a) · b-snd 48–96 (linked to b)
 *   A2  music 0–96 (a 4 s song at 48 kHz, unlinked)
 */
const cut = (patch = {}) => ({ version: 1, id: "cut", name: "Trim fixture", fps: 24, width: 1920, height: 1080,
  sources: [source("S"), source("T"), source("U", { frameCount: 60, shotId: "shot-S" }), source("M", { kind: "audio", shotId: null, clipRunId: null, frameCount: 192000, fpsNumerator: 48000 }),
    source("Q", { hasAudio: false, frameCount: 40, shotId: "shot-S" })],
  tracks: [track("v1", "video", 0), track("v2", "video", 1), track("a1", "audio", 0), track("a2", "audio", 1)],
  instances: [
    clip("a", "S", "v1", 0, 24, 72, { linkedId: "ga" }), clip("a-snd", "S", "a1", 0, 24, 72, { linkedId: "ga" }),
    clip("b", "T", "v1", 48, 12, 60, { linkedId: "gb" }), clip("b-snd", "T", "a1", 48, 12, 60, { linkedId: "gb" }),
    clip("c", "S", "v1", 96, 0, 24),
    clip("music", "M", "a2", 0, 0, 192000),
  ], ...patch });
const apply = (command, sequence = cut()) => applyEditSequenceCommand(sequence, command);
const at = (sequence, id) => sequence.instances.find(row => row.id === id);
const spans = (sequence, ...ids) => Object.fromEntries(ids.map(id => {
  const entry = planEditSequence(sequence).tracks.flatMap(row => row.entries).find(row => row.instance.id === id);
  return [id, [entry.startFrame, entry.endFrame, entry.instance.inFrame, entry.instance.outFrame]];
}));
function refused(command, code, pattern, sequence = cut()) {
  const before = JSON.stringify(sequence);
  assert.throws(() => applyEditSequenceCommand(sequence, command), error => error instanceof EditSequenceError && error.code === code && (!pattern || pattern.test(error.message)), `${command.kind} refuses with ${code}`);
  assert.equal(JSON.stringify(sequence), before, "a refused command leaves the sequence exactly as it was");
}

test("every new command is closed: unknown fields, zero deltas and bad values are not commands", () => {
  assert.equal(parseEditSequenceCommand({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: 0 }), null, "a zero trim is no edit");
  assert.equal(parseEditSequenceCommand({ kind: "ripple-trim", instanceId: "a", edge: "middle", frames: 1 }), null);
  assert.equal(parseEditSequenceCommand({ kind: "slip", instanceId: "a", frames: 1.5 }), null, "native frames are whole");
  assert.equal(parseEditSequenceCommand({ kind: "roll", instanceId: "a", frames: 2, extra: true }), null);
  assert.equal(parseEditSequenceCommand({ kind: "retime", instanceId: "a", repeat: 9, fit: "ripple" }), null, "the longest retime is eight repeats");
  assert.equal(parseEditSequenceCommand({ kind: "swap-source", instanceId: "a", sourceId: "U", fit: "stretch" }), null);
  assert.equal(parseEditSequenceCommand({ kind: "rearrange", instanceId: "a" }), null);
  assert.deepEqual(parseEditSequenceCommand({ kind: "slide", instanceId: "a", frames: -3, linked: true }), { kind: "slide", instanceId: "a", frames: -3, linked: true });
});

test("ripple-trim moves one edge by exact native frames and everything after it follows, sound with its picture", () => {
  const shorter = apply({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: -12, linked: true });
  assert.deepEqual(spans(shorter, "a", "a-snd", "b", "b-snd", "c", "music"), {
    a: [0, 36, 24, 60], "a-snd": [0, 36, 24, 60], b: [36, 84, 12, 60], "b-snd": [36, 84, 12, 60], c: [84, 108, 0, 24], music: [0, 96, 0, 192000],
  }, "unlinked music on its own track does not move");
  const head = apply({ kind: "ripple-trim", instanceId: "a", edge: "in", frames: -24, linked: true });
  assert.deepEqual(spans(head, "a", "b", "c"), { a: [0, 72, 0, 72], b: [72, 120, 12, 60], c: [120, 144, 0, 24] }, "the In edge grows the head; the clip's start stays");
  /* To the take's end exactly, then one frame past it. */
  assert.deepEqual(spans(apply({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: 24, linked: true }), "a", "b"), { a: [0, 72, 24, 96], b: [72, 120, 12, 60] });
  refused({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: 25, linked: true }, "missing-handles", /ends 24 frames after Out; this trim needs 25/);
  /* No handle before In: In 24 can grow by 24, not 25. */
  refused({ kind: "ripple-trim", instanceId: "a", edge: "in", frames: -25 }, "missing-handles", /only 24 frames before In; this trim needs 25/);
  refused({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: -48 }, "invalid-range", /at least one native frame/);
});

test("an unlinked picture ripple moves what follows with its sound, and refuses where that sound would collide", () => {
  /* With Link off only the picture is trimmed, but b's sound still travels with b: it would land on a's untrimmed sound. */
  refused({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: -12, linked: false }, "collision");
  const longer = apply({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: 12, linked: false });
  assert.deepEqual(spans(longer, "a", "a-snd", "b", "b-snd"), { a: [0, 60, 24, 84], "a-snd": [0, 48, 24, 72], b: [60, 108, 12, 60], "b-snd": [60, 108, 12, 60] },
    "growing the picture alone leaves a gap of silence under it, never a moved sound");
  const locked = cut({ tracks: cut().tracks.map(row => row.id === "a1" ? { ...row, locked: true } : row) });
  refused({ kind: "ripple-trim", instanceId: "a", edge: "out", frames: 12, linked: false }, "locked-track", null, locked);
});

test("roll moves a cut: the outgoing Out and the incoming In together, the total length unchanged", () => {
  const rolled = apply({ kind: "roll", instanceId: "a", frames: 12, linked: true });
  assert.deepEqual(spans(rolled, "a", "a-snd", "b", "b-snd", "c"), { a: [0, 60, 24, 84], "a-snd": [0, 60, 24, 84], b: [60, 96, 24, 60], "b-snd": [60, 96, 24, 60], c: [96, 120, 0, 24] });
  /* A J/L cut: Link off rolls the picture's cut only; the sound's cut stays at 48. */
  assert.deepEqual(spans(apply({ kind: "roll", instanceId: "a", frames: -6, linked: false }), "a", "a-snd", "b", "b-snd"),
    { a: [0, 42, 24, 66], "a-snd": [0, 48, 24, 72], b: [42, 96, 6, 60], "b-snd": [48, 96, 12, 60] });
  refused({ kind: "roll", instanceId: "a", frames: 25 }, "missing-handles", /outgoing take ends 24 frames after its Out/);
  refused({ kind: "roll", instanceId: "a", frames: -13 }, "missing-handles", /incoming take has only 12 frames before its In/);
  refused({ kind: "roll", instanceId: "c", frames: 1 }, "not-adjacent");
  const gap = cut({ instances: cut().instances.map(row => row.id === "c" ? { ...row, startFrame: 100 } : row) });
  refused({ kind: "roll", instanceId: "b", frames: 1 }, "not-adjacent", null, gap);
});

test("slip shows another stretch of the take in the same place and length", () => {
  const slipped = apply({ kind: "slip", instanceId: "a", frames: 24, linked: true });
  assert.deepEqual(spans(slipped, "a", "a-snd", "b"), { a: [0, 48, 48, 96], "a-snd": [0, 48, 48, 96], b: [48, 96, 12, 60] });
  assert.equal(sampleEditSequence(planEditSequence(slipped), 0).video[0].layers[0].sourceFrame, 48);
  refused({ kind: "slip", instanceId: "a", frames: 25 }, "missing-handles", /ends 24 frames after Out; this slip needs 25/);
  refused({ kind: "slip", instanceId: "a", frames: -25 }, "missing-handles", /only 24 frames before In; this slip needs 25/);
});

test("slide moves a clip along its track; the neighbours that meet it give or take exactly those frames", () => {
  const slid = apply({ kind: "slide", instanceId: "b", frames: 12 });
  assert.deepEqual(spans(slid, "a", "b", "c"), { a: [0, 60, 24, 84], b: [60, 108, 12, 60], c: [108, 120, 12, 24] }, "a gives, c takes; the cut keeps its length");
  assert.equal(planEditSequence(slid).durationFrames, planEditSequence(cut()).durationFrames);
  refused({ kind: "slide", instanceId: "b", frames: 25 }, "missing-handles", /take before it ends 24 frames after its Out; this slide needs 25/);
  refused({ kind: "slide", instanceId: "b", frames: -48 }, "invalid-range", /before it with no frames/);
  refused({ kind: "slide", instanceId: "b", frames: 24 }, "invalid-range", /after it with no frames/);
  /* With nothing before it, a slide left needs room; at the start there is none. */
  refused({ kind: "slide", instanceId: "a", frames: -1 }, "invalid-range", /no room before the start/);
});

test("swap-source plays another take in place: ripple keeps the In, keep-length holds or trims to the same length", () => {
  const rippled = apply({ kind: "swap-source", instanceId: "a", sourceId: "U", fit: "ripple", linked: true });
  assert.deepEqual(spans(rippled, "a", "a-snd", "b", "c"), { a: [0, 36, 24, 60], "a-snd": [0, 36, 24, 60], b: [36, 84, 12, 60], c: [84, 108, 0, 24] }, "U ends at 60: the cut ripples by -12");
  assert.equal(at(rippled, "a").sourceId, "U"); assert.equal(at(rippled, "a-snd").sourceId, "U");
  const kept = apply({ kind: "swap-source", instanceId: "a", sourceId: "U", fit: "keep-length", linked: true });
  assert.deepEqual(spans(kept, "a", "a-snd", "b"), { a: [0, 48, 24, 60], "a-snd": [0, 36, 24, 60], b: [48, 96, 12, 60] }, "the picture holds its last frame; the sound stops at Out");
  assert.equal(at(kept, "a").holdFrames, 12);
  const sample = sampleEditSequence(planEditSequence(kept), 47).video[0].layers[0];
  assert.equal(sample.sourceFrame, 59); assert.equal(sample.holding, true);
  /* A take used to its end swaps to the new take's whole length. */
  const whole = apply({ kind: "swap-source", instanceId: "c", sourceId: "U", fit: "ripple" }, apply({ kind: "update", instanceId: "c", patch: { outFrame: 96 } }));
  assert.deepEqual(spans(whole, "c"), { c: [96, 156, 0, 60] });
  refused({ kind: "swap-source", instanceId: "a", sourceId: "Q", fit: "ripple", linked: true }, "incompatible-source", /no sound/);
  refused({ kind: "swap-source", instanceId: "a", sourceId: "S", fit: "ripple" }, "invalid-command", /already plays/);
  refused({ kind: "swap-source", instanceId: "a", sourceId: "missing", fit: "ripple" }, "missing-source");
  const pictureOnly = apply({ kind: "swap-source", instanceId: "a", sourceId: "Q", fit: "keep-length", linked: false });
  assert.equal(at(pictureOnly, "a-snd").sourceId, "S", "unlinked, its old sound stays");
  assert.deepEqual(spans(pictureOnly, "a"), { a: [0, 48, 24, 40] }); assert.equal(at(pictureOnly, "a").holdFrames, 32);
});

test("retime repeats each native frame exactly, picture only, and either ripples or keeps the cut's length", () => {
  const slow = apply({ kind: "retime", instanceId: "a", repeat: 2, fit: "ripple" });
  assert.deepEqual(spans(slow, "a", "a-snd", "b", "c"), { a: [0, 96, 24, 72], "a-snd": [0, 48, 24, 72], b: [96, 144, 12, 60], c: [144, 168, 0, 24] });
  const plan = planEditSequence(slow), frames = Array.from({ length: 6 }, (_, frame) => sampleEditSequence(plan, frame).video[0].layers[0]);
  assert.deepEqual(frames.map(layer => layer.sourceFrame), [24, 24, 25, 25, 26, 26], "every native frame twice, none skipped or invented");
  assert.deepEqual(frames.map(layer => layer.sourceSeconds), [1, 1, 25 / 24, 25 / 24, 26 / 24, 26 / 24], "media time stays the source's own clock");
  const kept = apply({ kind: "retime", instanceId: "a", repeat: 3, fit: "keep-length" });
  assert.deepEqual(spans(kept, "a", "b"), { a: [0, 48, 24, 40], b: [48, 96, 12, 60] }, "16 native frames at a third of the speed fill 48");
  assert.equal(at(kept, "a").holdFrames, 0); assert.equal(at(kept, "a").retimeRepeat, 3);
  const back = apply({ kind: "retime", instanceId: "a", repeat: 1, fit: "ripple" }, slow);
  assert.equal(Object.hasOwn(at(back, "a"), "retimeRepeat"), false, "100 % is stored as no field at all");
  assert.deepEqual(spans(back, "a", "b"), spans(cut(), "a", "b"));
  refused({ kind: "retime", instanceId: "a-snd", repeat: 2, fit: "ripple" }, "invalid-range", /Sound plays at its own speed/);
  refused({ kind: "retime", instanceId: "a", repeat: 1, fit: "ripple" }, "invalid-command", /already runs at that speed/);
  assert.equal(parseEditSequence({ ...cut(), instances: [clip("x", "M", "a2", 0, 0, 1000, { retimeRepeat: 2 })] }), null, "a saved sound cannot claim a retime");
  /* A retimed picture still splits on its exact native frames: at 50 % only every other output frame is a boundary. */
  assert.throws(() => apply({ kind: "split", instanceId: "a", atFrame: 3, newId: "a2" }, slow), /native/);
  assert.deepEqual(spans(apply({ kind: "split", instanceId: "a", atFrame: 4, newId: "a2" }, slow), "a", "a2"), { a: [0, 4, 24, 26], a2: [4, 96, 26, 72] });
});

test("insert opens room on the spine (cutting a clip it lands in, with its sound); overwrite replaces and moves nothing", () => {
  const picture = clip("p", "T", "v1", 24, 0, 24);
  const inserted = apply({ kind: "place", mode: "insert", instances: [picture], splitIds: ["a-right", "a-snd-right"] });
  assert.deepEqual(spans(inserted, "a", "p", "a-right", "a-snd", "a-snd-right", "b", "b-snd", "c", "music"), {
    a: [0, 24, 24, 48], p: [24, 48, 0, 24], "a-right": [48, 72, 48, 72], "a-snd": [0, 24, 24, 48], "a-snd-right": [48, 72, 48, 72],
    b: [72, 120, 12, 60], "b-snd": [72, 120, 12, 60], c: [120, 144, 0, 24], music: [0, 96, 0, 192000],
  }, "both halves keep their sound; the song does not move");
  refused({ kind: "place", mode: "insert", instances: [picture], splitIds: ["only-one"] }, "invalid-command", /needs a new identity/);
  refused({ kind: "place", mode: "insert", instances: [{ ...picture, id: "a" }] }, "duplicate-id");
  const over = apply({ kind: "place", mode: "overwrite", instances: [clip("p", "T", "v1", 36, 0, 24)] });
  assert.deepEqual(spans(over, "a", "p", "b", "c", "a-snd"), { a: [0, 36, 24, 60], p: [36, 60, 0, 24], b: [60, 96, 24, 60], c: [96, 120, 0, 24], "a-snd": [0, 48, 24, 72] },
    "a loses its tail, b its head (it keeps its identity), nothing moves, and the sound under it is untouched");
  const inside = apply({ kind: "place", mode: "overwrite", instances: [clip("p", "T", "v1", 60, 0, 12)], splitIds: ["b-tail"] });
  assert.deepEqual(spans(inside, "b", "p", "b-tail"), { b: [48, 60, 12, 24], p: [60, 72, 0, 12], "b-tail": [72, 96, 36, 60] });
  assert.equal(apply({ kind: "place", mode: "overwrite", instances: [clip("p", "S", "v1", 48, 0, 48)] }).instances.some(row => row.id === "b"), false, "a clip wholly covered is replaced");
});

test("rearrange lifts a clip and drops it before another, closing and opening room on its tracks", () => {
  const moved = apply({ kind: "rearrange", instanceId: "c", beforeId: "b", linked: true });
  assert.deepEqual(spans(moved, "a", "c", "b", "b-snd"), { a: [0, 48, 24, 72], c: [48, 72, 0, 24], b: [72, 120, 12, 60], "b-snd": [72, 120, 12, 60] });
  const toEnd = apply({ kind: "rearrange", instanceId: "a", beforeId: null, linked: true });
  assert.deepEqual(spans(toEnd, "b", "b-snd", "c", "a", "a-snd"), { b: [0, 48, 12, 60], "b-snd": [0, 48, 12, 60], c: [48, 72, 0, 24], a: [72, 120, 24, 72], "a-snd": [72, 120, 24, 72] });
  const dissolved = apply({ kind: "set-overlap", instanceId: "b", frames: 6 });
  assert.equal(at(apply({ kind: "rearrange", instanceId: "c", beforeId: "a", linked: true }, dissolved), "b").overlapFrames, 6, "a dissolve between clips that still meet stays");
  assert.equal(at(apply({ kind: "rearrange", instanceId: "a", beforeId: null, linked: true }, dissolved), "b").overlapFrames, 0, "a dissolve whose outgoing clip moved away becomes a cut");
  refused({ kind: "rearrange", instanceId: "a", beforeId: "music" }, "invalid-command", /same track/);
  refused({ kind: "rearrange", instanceId: "a", beforeId: "a" }, "invalid-command");
});

test("an old saved cut loads, plans, plays and undoes exactly as before: new fields are optional and never added", () => {
  /* A cut saved before P5: no retime, no trim command ever applied, with a split, a dissolve and a hold. */
  const saved = { version: 1, id: "saved", name: "Saved before P5", fps: 24, width: 1920, height: 1080, sources: [source("S"), source("T")], tracks: [track("v1", "video", 0), track("a1", "audio", 0)],
    instances: [clip("one", "S", "v1", 0, 0, 48, { holdFrames: 6, fadeInFrames: 12, fadeOutOffsetFrames: 3, fadeOutFrames: 8, linkedId: "g" }), clip("one-snd", "S", "a1", 0, 0, 48, { linkedId: "g" }),
      clip("two", "T", "v1", 54, 30, 78, { overlapFrames: 6 })] };
  const parsed = parseEditSequence(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(JSON.parse(JSON.stringify(parsed)), saved, "it parses to exactly its saved bytes");
  const plan = planEditSequence(parsed);
  assert.equal(plan.durationFrames, 102);
  for (const entry of plan.tracks.flatMap(row => row.entries)) assert.equal(entry.edit.source.fpsDenominator, 1, "its clock is its source's own");
  for (let frame = 0; frame < plan.durationFrames; frame++) for (const layer of sampleEditSequence(plan, frame).video.flatMap(row => row.layers)) {
    const entry = plan.tracks.flatMap(row => row.entries).find(row => row.instance.id === layer.instanceId);
    if (frame < entry.startFrame) continue;
    const expected = timelineEditSample(entry.edit, frame - entry.startFrame);
    assert.equal(layer.sourceFrame, expected.sourceFrame); assert.equal(layer.sourceSeconds, expected.sourceSeconds);
  }
  const stamp = row => ({ requestId: row, payloadSha256: HASH, id: row, createdAt: "2026-11-01T00:00:00.000Z" });
  let editor = changeProjectEditor(undefined, { action: "create", sequence: saved }, stamp("start"));
  editor = changeProjectEditor(editor, { action: "commands", commands: [{ kind: "ripple-trim", instanceId: "one", edge: "out", frames: -12, linked: true }] }, stamp("trim"));
  assert.equal(planEditSequence(currentEditSequence(editor)).durationFrames, 90);
  editor = changeProjectEditor(editor, { action: "undo" }, stamp("undo"));
  assert.deepEqual(JSON.parse(JSON.stringify(currentEditSequence(editor))), saved, "undo restores the saved cut exactly");
});

test("a command batch that imports a take appends it once, and a frozen identity is never replaced", () => {
  const stamp = row => ({ requestId: row, payloadSha256: HASH, id: row, createdAt: "2026-11-01T00:00:00.000Z" });
  const base = cut(), withoutU = { ...base, sources: base.sources.filter(row => row.id !== "U") };
  let editor = changeProjectEditor(undefined, { action: "create", sequence: withoutU }, stamp("start"));
  const U = base.sources.find(row => row.id === "U");
  editor = changeProjectEditor(editor, { action: "commands", sources: [U], commands: [{ kind: "swap-source", instanceId: "a", sourceId: "U", fit: "ripple", linked: true }] }, stamp("swap"));
  const swapped = currentEditSequence(editor);
  assert.equal(editor.history.length, 2, "the import and the swap are one history entry");
  assert.equal(at(swapped, "a").sourceId, "U"); assert.equal(swapped.sources.filter(row => row.id === "U").length, 1);
  assert.throws(() => changeProjectEditor(editor, { action: "commands", sources: [{ ...U, sha256: "b".repeat(64) }], commands: [{ kind: "rename", name: "Again" }] }, stamp("again")), /cannot be replaced/);
  editor = changeProjectEditor(editor, { action: "undo" }, stamp("undo"));
  assert.equal(currentEditSequence(editor).sources.some(row => row.id === "U"), false, "undo takes the imported take out with its use");
});
