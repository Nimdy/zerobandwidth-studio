/**
 * "NEWER TAKE" AND "PLAN MOVED" (spec §3 and §4.1, P5): the cut never follows a new take or a plan change by itself; these
 * readings say what moved, and the batches they build are ordinary edit commands, applied in one press. Also the
 * dissolve limits at a join, the transition commands, and the scene ribbons over the spine.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyEditSequenceCommand, parseEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { editCutRibbons, editJoinKind, editJoinLimits, editPlanMoved, editPlanMovedBatch, editTakeUpdateBatch, editTakeUpdates, editTimelineOpeningLane, editTimelineOpeningScroll, editTransitionCommands, importedEditSource } from "@/lib/projects/edit-sequence-updates";

const HASH = "a".repeat(64);
const ref = name => ({ filename: `${name}.mp4`, subfolder: "updates", type: "output" });
const source = (id, shotId, run, patch = {}) => ({ id, label: `${shotId} · ${run}`, kind: "video", shotId, hasAudio: true, ref: ref(run), clipRunId: run,
  sha256: HASH, byteLength: 100, frameCount: 48, fpsNumerator: 24, fpsDenominator: 1, ...patch });
const track = (id, kind, order) => ({ id, kind, label: id, order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const shot = (id, index, run, patch = {}) => ({ id, index, label: `Shot ${index}`, clip: run ? ref(run) : null, clipRunId: run, sceneNumber: 1, ...patch });
const candidate = (shotId, run) => ({ key: `${shotId}-${run}`.padEnd(64, "0").slice(0, 64), label: `${shotId} take ${run}`, kind: "video", shotId, takeRunId: run, ref: ref(run) });
const sequence = (patch = {}) => ({ version: 1, id: "seq", name: "Cut", fps: 24, width: 1920, height: 1080,
  sources: [source("s1", "one", "r1"), source("s2", "two", "r2"), source("s3", "three", "r3")], tracks: [track("v1", "video", 0), track("a1", "audio", 0)],
  instances: [clip("i1", "s1", "v1", 0, { linkedId: "g1" }), clip("i1s", "s1", "a1", 0, { linkedId: "g1" }), clip("i2", "s2", "v1", 48), clip("i3", "s3", "v1", 96)], ...patch });

test("a shot whose own take is not the one the cut plays is offered, never applied, and its batch swaps it in one entry", () => {
  const shots = [shot("one", 1, "r1-new"), shot("two", 2, "r2"), shot("three", 3, "r3")];
  const candidates = [candidate("one", "r1"), candidate("one", "r1-new"), candidate("two", "r2"), candidate("three", "r3")];
  const seq = sequence(), updates = editTakeUpdates(shots, seq, candidates);
  assert.deepEqual(updates.map(row => [row.instanceId, row.from.id, row.to.takeRunId, row.imported]), [["i1", "s1", "r1-new", null]], "only shot one moved; the cut is untouched by reading it");
  let ids = 0;
  const batch = editTakeUpdateBatch(seq, updates, "ripple", () => `new-source-${++ids}`);
  assert.deepEqual(batch.imports, [{ sourceKey: candidates[1].key, sourceId: "new-source-1" }]);
  /* Owner decision A (2026-11-23): its linked sound now plays the new take's, unheard in this cut, so it comes in muted. */
  assert.deepEqual(batch.commands, [{ kind: "swap-source", instanceId: "i1", sourceId: "new-source-1", fit: "ripple", linked: true }, { kind: "update", instanceId: "i1s", patch: { gain: 0 } }]);
  /* Already frozen into the sequence, the same take is named, never imported again. */
  const frozen = sequence({ sources: [...seq.sources, source("s1b", "one", "r1-new", { frameCount: 36 })] });
  const known = editTakeUpdates(shots, frozen, candidates);
  assert.equal(known[0].imported.id, "s1b"); assert.equal(importedEditSource(frozen, candidates[1]).id, "s1b");
  const commands = editTakeUpdateBatch(frozen, known, "ripple", () => "unused").commands;
  const applied = commands.reduce(applyEditSequenceCommand, frozen);
  assert.deepEqual(planEditSequence(applied).tracks.find(row => row.track.id === "v1").entries.map(entry => [entry.instance.id, entry.startFrame, entry.endFrame]),
    [["i1", 0, 36], ["i2", 36, 84], ["i3", 84, 132]], "the shorter take ripples the cut, its sound with it");
  assert.equal(editTakeUpdates(shots.map(row => row.id === "one" ? { ...row, clip: ref("r1"), clipRunId: "r1" } : row), seq, candidates).length, 0, "nothing to offer when the cut plays each shot's take");
});

test("a multi-shot piece is already cut to its shot: swapped in, it plays whole from its first frame, never at the old take's In", () => {
  /* The Last Relay, 2026-12-10: the cut played shot one's take from its 14-frame still lead; its piece starts past that. */
  const seq = sequence({ sources: [source("s1", "one", "r1", { frameCount: 225 }), source("s2", "two", "r2"), source("s3", "three", "r3")],
    instances: [clip("i1", "s1", "v1", 0, { inFrame: 14, outFrame: 206, linkedId: "g1" }), clip("i1s", "s1", "a1", 0, { inFrame: 14, outFrame: 206, linkedId: "g1" }),
      clip("i2", "s2", "v1", 192), clip("i3", "s3", "v1", 240)] });
  const piece = { filename: "shot-1.mp4", subfolder: "video/relay/multishot-pieces/take", type: "output" };
  const shots = [shot("one", 0, null, { clip: piece, clipRunId: null }), shot("two", 1, "r2"), shot("three", 2, "r3")];
  const pieceCandidate = { key: "p".repeat(64), label: "Shot 0 · one", kind: "video", shotId: "one", takeRunId: null, ref: piece, wholeTake: true };
  const candidates = [candidate("one", "r1"), pieceCandidate, candidate("two", "r2"), candidate("three", "r3")];
  const updates = editTakeUpdates(shots, seq, candidates);
  assert.deepEqual(updates.map(row => [row.instanceId, row.to.wholeTake, row.shotNumber]), [["i1", true, "01"]], "a Film's first shot is index 0 and is named 01, never 00");
  const batch = editTakeUpdateBatch(seq, updates, "ripple", () => "piece-source");
  assert.deepEqual(batch.commands[0], { kind: "swap-source", instanceId: "i1", sourceId: "piece-source", fit: "ripple", linked: true, whole: true });
  assert.deepEqual(parseEditSequenceCommand(batch.commands[0]), batch.commands[0], "the server reads the mark back exactly");
  for (const whole of [false, "yes", 1]) assert.equal(parseEditSequenceCommand({ ...batch.commands[0], whole }), null, `whole is only ever true (${whole})`);
  const frozen = sequence({ ...seq, sources: [...seq.sources, source("piece-source", "one", null, { ref: piece, clipRunId: null, frameCount: 204 })] });
  const applied = batch.commands.reduce(applyEditSequenceCommand, frozen);
  const spine = planEditSequence(applied).tracks.find(row => row.track.id === "v1").entries;
  assert.deepEqual(spine.map(entry => [entry.instance.id, entry.instance.inFrame, entry.instance.outFrame, entry.startFrame]),
    [["i1", 0, 204, 0], ["i2", 0, 48, 204], ["i3", 0, 48, 252]], "the whole piece, and the cut ripples by its length");
  assert.deepEqual([applied.instances.find(row => row.id === "i1s").inFrame, applied.instances.find(row => row.id === "i1s").outFrame], [0, 204], "its sound, whole with it");
  /* A take that is not a piece keeps the swap's rule: the same In. */
  const plain = editTakeUpdateBatch(seq, editTakeUpdates(shots, seq, candidates.map(row => row === pieceCandidate ? { ...row, wholeTake: undefined } : row)), "ripple", () => "piece-source");
  assert.equal(plain.commands[0].whole, undefined);
  assert.equal(plain.commands.reduce(applyEditSequenceCommand, frozen).instances.find(row => row.id === "i1").inFrame, 14);
});

test("the plan moved: a new shot, another order and a shot that is gone are each offered; only the ticked ones apply", () => {
  const shots = [shot("three", 1, "r3"), shot("one", 2, "r1"), shot("new", 3, "rn"), shot("two", 4, "r2")];
  const candidates = [candidate("one", "r1"), candidate("two", "r2"), candidate("three", "r3"), candidate("new", "rn")];
  const seq = sequence({ sources: [...sequence().sources, source("sn", "new", "rn", { frameCount: 24, hasAudio: false })] });
  const moved = editPlanMoved(shots, seq, planEditSequence(seq), candidates);
  assert.deepEqual(moved.missing.map(row => [row.shot.id, row.afterInstanceId, row.imported?.id, row.shotNumber]), [["new", "i1", "sn", "03"]], "the new shot follows the last clip of the plan's shot before it");
  assert.deepEqual(moved.reorder, ["i3", "i1", "i2"]);
  assert.deepEqual(moved.gone, []);
  let ids = 0;
  const commands = editPlanMovedBatch(seq, moved, { reorder: true, insert: ["new"], lift: [] }, () => `id-${++ids}`);
  const applied = commands.reduce(applyEditSequenceCommand, seq);
  assert.deepEqual(planEditSequence(applied).tracks.find(row => row.track.id === "v1").entries.map(entry => [entry.source.shotId, entry.startFrame, entry.endFrame]),
    [["three", 0, 48], ["one", 48, 96], ["new", 96, 120], ["two", 120, 168]], "the plan's order, the new shot in its place, each clip whole");
  assert.equal(applied.instances.find(row => row.id === "i1s").startFrame, 48, "a moved shot's sound travels with it");
  assert.deepEqual(editPlanMovedBatch(seq, moved, { reorder: false, insert: [], lift: [] }, () => "x"), [], "nothing ticked, nothing sent");
  const gone = editPlanMoved(shots.filter(row => row.id !== "two"), seq, planEditSequence(seq), candidates);
  assert.deepEqual(gone.gone, [{ instanceId: "i2", label: "two · r2" }]);
  const kept = editPlanMovedBatch(seq, gone, { reorder: false, insert: [], lift: [] }, () => "x");
  assert.deepEqual(kept, [], "a gone shot is never lifted unasked");
  const lifted = editPlanMovedBatch(seq, gone, { reorder: false, insert: [], lift: ["i2"] }, () => "x").reduce(applyEditSequenceCommand, seq);
  assert.deepEqual(planEditSequence(lifted).tracks.find(row => row.track.id === "v1").entries.map(entry => [entry.instance.id, entry.startFrame]), [["i1", 0], ["i3", 48]]);
  /* A new shot whose take is not frozen yet is listed, but its insert waits for the import (its length is read from it). */
  const unimported = editPlanMoved(shots, sequence(), planEditSequence(sequence()), candidates);
  assert.equal(unimported.missing[0].imported, null);
  assert.equal(editPlanMovedBatch(sequence(), unimported, { reorder: false, insert: ["new"], lift: [] }, () => "x").length, 0);
});

test("a dissolve is limited by the take's real handle and the clip before; a cut and a dip use ordinary commands", () => {
  const seq = sequence({ instances: [clip("i1", "s1", "v1", 0), clip("i2", "s2", "v1", 48, { inFrame: 10, outFrame: 40 })] });
  const plan = planEditSequence(seq);
  assert.deepEqual(editJoinLimits(plan, "i2"), { previousFrames: 48, handleFrames: 10, maxDissolveFrames: 10 });
  assert.deepEqual(editJoinLimits(plan, "i1"), { previousFrames: null, handleFrames: 0, maxDissolveFrames: 0 });
  const dissolve = editTransitionCommands(plan, "i2", "dissolve", 10, false).reduce(applyEditSequenceCommand, seq);
  assert.deepEqual(editJoinKind(planEditSequence(dissolve), "i2"), { kind: "dissolve", frames: 10 });
  assert.throws(() => editTransitionCommands(plan, "i2", "dissolve", 11, false).reduce(applyEditSequenceCommand, seq), /source pre-roll/, "one frame past the handle is refused, never padded");
  const dip = editTransitionCommands(planEditSequence(dissolve), "i2", "dip", 12, false).reduce(applyEditSequenceCommand, dissolve);
  assert.equal(dip.instances.find(row => row.id === "i2").overlapFrames, 0);
  assert.equal(dip.instances.find(row => row.id === "i2").fadeInFrames, 6); assert.equal(dip.instances.find(row => row.id === "i1").fadeOutFrames, 6);
  assert.deepEqual(editJoinKind(planEditSequence(dip), "i2"), { kind: "dip", frames: 12 });
  const cut = editTransitionCommands(planEditSequence(dip), "i2", "cut", 0, false).reduce(applyEditSequenceCommand, dip);
  assert.deepEqual(editJoinKind(planEditSequence(cut), "i2"), { kind: "cut", frames: 0 });
  assert.equal(planEditSequence(cut).durationFrames, planEditSequence(seq).durationFrames, "no transition changes the cut's length");
});

test("the scenes ride above the spine and split where the cut breaks a scene up", () => {
  const seq = sequence(), scene = { one: 1, two: 1, three: 2 };
  const ribbons = editCutRibbons(seq, planEditSequence(seq), shotId => ({ key: `scene-${scene[shotId]}`, number: scene[shotId], title: `Scene ${scene[shotId]}`, color: scene[shotId] - 1 }));
  assert.deepEqual(ribbons.map(row => [row.key, row.startFrame, row.endFrame, row.shots]), [["scene-1", 0, 96, 2], ["scene-2", 96, 144, 1]]);
  const reordered = applyEditSequenceCommand(seq, { kind: "rearrange", instanceId: "i3", beforeId: "i2", linked: true });
  assert.deepEqual(editCutRibbons(reordered, planEditSequence(reordered), shotId => ({ key: `scene-${scene[shotId]}`, number: scene[shotId], title: "", color: 0 })).map(row => [row.key, row.startFrame, row.endFrame]),
    [["scene-1", 0, 48], ["scene-2", 48, 96], ["scene-1", 96, 144]], "a scene the cut breaks up is drawn as two ribbons");
});

/* WHERE THE TRACKS OPEN (U5, 2026-11-27): with the picture at 40% the track viewport opened on the ruler, the scenes and an
   empty V2 overlay, with every clip below. Lanes are in drawing order (V2 above the V1 spine, then the sound). */
test("the tracks open at the spine only when every lane above it is empty, and only once there is something to scroll", () => {
  const lanes = (v2Empty, extra = []) => [...extra, { id: "v2", empty: v2Empty }, { id: "v1", empty: false }, { id: "a1", empty: false }, { id: "a2", empty: true }];
  assert.equal(editTimelineOpeningLane(lanes(true), "v1"), "v1", "an empty overlay above: open at the spine");
  assert.equal(editTimelineOpeningLane(lanes(false), "v1"), null, "a clip on the overlay keeps the top");
  assert.equal(editTimelineOpeningLane(lanes(true, [{ id: "v3", empty: false }]), "v1"), null, "a clip on ANY lane above keeps the top");
  assert.equal(editTimelineOpeningLane([{ id: "v1", empty: false }, { id: "a1", empty: false }], "v1"), null, "the spine already first: nothing to do");
  assert.equal(editTimelineOpeningLane(lanes(true), null), null, "no spine (no picture track): the top");
  assert.equal(editTimelineOpeningLane(lanes(true), "v9"), null, "a spine that is not drawn: the top");
  /* The viewport at y=800 has scrolled 0; its spine lane starts 98px down (ruler 24 + scenes 26 + V2 48). */
  assert.equal(editTimelineOpeningScroll({ scrollTop: 0, scrollHeight: 274, clientHeight: 96, top: 800 }, 898), 98, "the spine's top becomes the viewport's top");
  assert.equal(editTimelineOpeningScroll({ scrollTop: 10, scrollHeight: 274, clientHeight: 96, top: 800 }, 888), 98, "measured from the content, not the current scroll");
  assert.equal(editTimelineOpeningScroll({ scrollTop: 0, scrollHeight: 274, clientHeight: 230, top: 800 }, 898), 44, "never past the end: as far as it can go");
  assert.equal(editTimelineOpeningScroll({ scrollTop: 0, scrollHeight: 274, clientHeight: 274, top: 800 }, 898), null, "every lane fits: nothing to scroll, the top stays");
  assert.equal(editTimelineOpeningScroll({ scrollTop: 0, scrollHeight: 0, clientHeight: 0, top: 0 }, 0), null, "not laid out yet: wait");
});

/* And the opening scroll moves the lanes WITH their labels: stretched to the viewport, the lanes column was clipped to it
   (overflow-x: auto scrolls vertically too) and the placement carried its whole box out of view, labels over an empty strip
   (measured in Firefox, 2026-11-27: viewport 96 px, both columns 96 px, content 274 px). */
test("the track viewport is the tracks' one vertical scroller: its columns take their content height", () => {
  const css = readFileSync("app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const body = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, selector]) => selector.trim() === ".sequence-track-viewport")?.[2] ?? "";
  assert.match(body, /align-items:\s*flex-start/, "the columns are not stretched to (and clipped at) the viewport's height");
});
