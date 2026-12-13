/**
 * COMPARE'S READINGS (P9, spec §3 and §6.3), pure: the pair Compare opens on, `[` `]` stepping the take in front, C's view
 * cycle, the receipt columns (the receipt's seed with QA retake said beside the seed set, AGENTS.md §8bl; the lane; the
 * words against the shot's words now; a head angle and a verdict only where recorded), "Use in the cut" as the cut's own
 * swap-source batch (importing the take from the source bin in the same request, refusing a take only the ledger keeps or
 * a shot the cut does not play), and match frame's take under the playhead, read with the cut's own sampler.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";
import { compareReceiptColumns, cutInstanceOfShot, cutMatchFrame, defaultComparePair, nextCompareView, shotWordsNow, stepCompareTake, takeInCutPlan, takeOfBytes } from "@/lib/projects/take-compare";
import { LEDGER_ONLY_REFUSAL, takeStack } from "@/lib/projects/take-stack";

const hex = (c) => c.repeat(64);
const ref = (name) => ({ filename: `${name}.mp4`, subfolder: "takes", type: "output" });
const run = (fields) => ({ status: "succeeded", finishedAt: null, output: null, sha256: null, byteLength: null, seed: null, admittedSeed: null, packageId: null,
  seconds: null, error: null, fromStillSha256: null, receipt: true, ...fields });
const SHOT = { id: "one", keyframe: null, keyframeRunId: null, clip: ref("c3"), clipRunId: "r3", updatedAt: "2026-11-18T12:00:00.000Z",
  takes: [{ clip: ref("c2"), clipRunId: "r2", createdAt: "2026-11-18T10:00:00.000Z" }] };
const RUNS = [
  run({ runId: "r1", kind: "clip", createdAt: "2026-11-18T08:00:00.000Z", output: ref("c1"), sha256: hex("1"), seed: 11, admittedSeed: 11, packageId: "ltx25-i2v-two-stage" }),
  run({ runId: "r2", kind: "clip", createdAt: "2026-11-18T09:00:00.000Z", output: ref("c2"), sha256: hex("2"), seed: 424242, admittedSeed: 424242, packageId: "ltx25-i2v-two-stage" }),
  run({ runId: "r3", kind: "clip", createdAt: "2026-11-18T09:30:00.000Z", output: ref("c3"), sha256: hex("3"), seed: 903306090, admittedSeed: 424242, packageId: "ltx25-i2v-two-stage" }),
  run({ runId: "r4", kind: "clip", status: "queued", createdAt: "2026-11-18T11:00:00.000Z" }),
];
const source = (id, run, sha) => ({ id, label: id, kind: "video", shotId: "one", hasAudio: true, ref: ref(run.replace("r", "c")), clipRunId: run, sha256: sha, byteLength: 1, frameCount: 48, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order) => ({ id, kind, label: id, order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const other = { id: "o1", label: "other", kind: "video", shotId: "two", hasAudio: false, ref: ref("o1"), clipRunId: "ro", sha256: hex("9"), byteLength: 1, frameCount: 24, fpsNumerator: 24, fpsDenominator: 1 };
const SEQUENCE = { version: 1, id: "seq", name: "Cut", fps: 24, width: 1920, height: 1080, sources: [source("sA", "r2", hex("2")), other],
  tracks: [track("v1", "video", 0), track("a1", "audio", 0)], instances: [clip("i1", "sA", "v1", 0, { linkedId: "g" }), clip("i1s", "sA", "a1", 0, { linkedId: "g" }), clip("i2", "o1", "v1", 48, { outFrame: 24 })] };
const candidate = (run, key) => ({ key, label: run, kind: "video", shotId: "one", takeRunId: run, ref: ref(run.replace("r", "c")) });

test("Compare opens on the shot's take beside the one the cut plays; [ and ] step through the takes with a file, wrapping", () => {
  const stack = takeStack(SHOT, RUNS, { sequence: SEQUENCE });
  assert.deepEqual(stack.clips.map((take) => [take.key, take.mark, take.inCut]), [["r4", "queued", false], ["r3", "selected", false], ["r2", "kept", true], ["r1", "kept", false]]);
  assert.deepEqual(defaultComparePair(stack.clips), { a: "r3", b: "r2" }, "A the shot's take, B the take the cut plays");
  assert.deepEqual(defaultComparePair(takeStack(SHOT, RUNS).clips), { a: "r3", b: "r2" }, "with no cut, B is the newest other take with a file");
  assert.equal(stepCompareTake(stack.clips, "r3", -1), "r2", "[ is the older take");
  assert.equal(stepCompareTake(stack.clips, "r2", -1), "r1");
  assert.equal(stepCompareTake(stack.clips, "r1", -1), "r3", "wrapping past the oldest, and never onto the queued take");
  assert.equal(stepCompareTake(stack.clips, "r3", 1), "r1", "] past the newest wraps to the oldest");
  assert.equal(stepCompareTake([], null, 1), null);
  assert.deepEqual(["two-up", "wipe", "onion"].map(nextCompareView), ["wipe", "onion", "two-up"], "C cycles the view");
});

test("the receipt columns say what each Run recorded: the receipt's seed and the seed set when the QA gate drew it again, the lane, the words against the shot's now", () => {
  const stack = takeStack(SHOT, RUNS, { sequence: SEQUENCE });
  const [, a, b] = stack.clips;
  const wordsNow = shotWordsNow({ prompt: "Old words.", motionPrompt: "She turns to the hum.", stillDirection: null }, "clip");
  assert.equal(wordsNow, "She turns to the hum.", "a clip's words are its motion words");
  assert.equal(shotWordsNow({ prompt: "Old words.", motionPrompt: null, stillDirection: { exactInstruction: "Waist up, by the door." } }, "still"), "Waist up, by the door.");
  const receipts = [
    { runId: "r3", words: "She turns to the hum.", headAngle: { instrument: "face_identity", dPitchDeg: -19.4, dYawDeg: 6.9, crossAngle: true }, verdict: null },
    { runId: "r2", words: "She turns.", headAngle: null, verdict: { verdict: "approved", actor: "artist", note: null, recordedAt: "2026-11-18T12:00:00.000Z" } },
  ];
  const [colA, colB] = compareReceiptColumns([a, b], receipts, wordsNow);
  assert.deepEqual([colA.name, colA.seed, colA.qaRetake, colA.admittedSeed, colA.lane, colA.words, colA.head, colA.crossAngle, colA.verdict],
    ["t3", "903306090 (QA retake)", true, 424242, "ltx25-i2v-two-stage", "same", "dPitch 19° · dYaw 7° · cross-angle; read first", true, "none recorded"]);
  assert.deepEqual([colB.name, colB.seed, colB.qaRetake, colB.admittedSeed, colB.words, colB.boundWords, colB.head, colB.verdict],
    ["t2", "424242", false, null, "differ", "She turns.", "not recorded", "approved · artist"]);
  assert.deepEqual(compareReceiptColumns([a, null], null, wordsNow).map((column) => [column.head, column.verdict, column.words]), [["reading…", "reading…", "not recorded"]], "while the receipts are read");
  const legacy = takeStack({ ...SHOT, takes: [{ clip: ref("old"), clipRunId: null, createdAt: "2026-11-01T00:00:00.000Z" }] }, RUNS).clips.find((take) => !take.runId);
  assert.deepEqual(compareReceiptColumns([legacy], [], wordsNow).map((column) => [column.seed, column.lane, column.head, column.verdict]), [["no receipt", "no receipt", "no receipt", "no receipt"]]);
});

test("Use in the cut is the cut's own swap-source, with the take imported from the bin in the same request; a take only the ledger keeps is refused", () => {
  const stack = takeStack(SHOT, RUNS, { sequence: SEQUENCE });
  const take = (key) => stack.clips.find((entry) => entry.key === key);
  const candidates = [candidate("r3", "k3"), candidate("r2", "k2")];
  let ids = 0;
  const plan = takeInCutPlan(SEQUENCE, candidates, "one", take("r3"), "ripple", () => `new-${++ids}`);
  /* Owner decision A (2026-11-23): the linked sound now plays the new take's sound, unheard in this cut, so it comes in muted. */
  const muteNew = { kind: "update", instanceId: "i1s", patch: { gain: 0 } };
  assert.deepEqual(plan, { commands: [{ kind: "swap-source", instanceId: "i1", sourceId: "new-1", fit: "ripple", linked: true }, muteNew], imports: [{ sourceKey: "k3", sourceId: "new-1" }], instances: 1,
    sound: { muted: 1, lines: 0 } }, "the picture clip of the shot swaps, its linked sound with it, muted; the sound clip is not a picture to swap");
  const applied = plan.commands.reduce(applyEditSequenceCommand, { ...SEQUENCE, sources: [...SEQUENCE.sources, { ...source("new-1", "r3", hex("3")), frameCount: 36 }] });
  assert.deepEqual(planEditSequence(applied).tracks.find((row) => row.track.id === "v1").entries.map((entry) => [entry.instance.id, entry.source.id, entry.startFrame, entry.endFrame]),
    [["i1", "new-1", 0, 36], ["i2", "o1", 36, 60]], "applied, the shorter take ripples what follows");
  assert.deepEqual(["sourceId", "gain"].map((key) => applied.instances.find((row) => row.id === "i1s")[key]), ["new-1", 0], "its sound plays the new take, muted until kept");
  /* Frozen already: named, never imported again; keeping the cut's length is the artist's other choice. */
  const frozen = { ...SEQUENCE, sources: [...SEQUENCE.sources, source("sB", "r3", hex("3"))] };
  assert.deepEqual(takeInCutPlan(frozen, candidates, "one", take("r3"), "keep-length", () => "unused"),
    { commands: [{ kind: "swap-source", instanceId: "i1", sourceId: "sB", fit: "keep-length", linked: true }, muteNew], imports: [], instances: 1, sound: { muted: 1, lines: 0 } });
  /* A take the shot's line was spoken in is the line: its sound goes to A5 · Dialogue at full level, in the same edit. */
  const line = { voiceId: "0b8c1f7e-9d3a-4c2b-8e5f-1a2b3c4d5e6f", offsetSeconds: 0.3, priorLtxPackageId: null, runIds: ["r3"] };
  const spoken = takeInCutPlan(frozen, candidates, "one", take("r3"), "keep-length", () => "unused", line);
  assert.deepEqual(spoken.commands.map((row) => row.kind), ["add-track", "move", "swap-source"], "the line keeps the level it had (1)");
  assert.deepEqual(spoken.sound, { muted: 0, lines: 1 });
  const onA5 = spoken.commands.reduce(applyEditSequenceCommand, frozen).instances.find((row) => row.id === "i1s");
  assert.deepEqual([onA5.trackId, onA5.sourceId, onA5.gain], ["a5", "sB", 1]);
  assert.deepEqual(takeInCutPlan(SEQUENCE, candidates, "one", take("r2"), "ripple", () => "unused"), { refusal: "The cut already plays t2." });
  assert.deepEqual(takeInCutPlan(SEQUENCE, candidates, "one", take("r1"), "ripple", () => "unused"), { refusal: LEDGER_ONLY_REFUSAL }, "not in the bin: only the ledger keeps it");
  assert.match(takeInCutPlan(SEQUENCE, candidates, "three", take("r3"), "ripple", () => "unused").refusal, /The cut does not play this shot yet/);
});

test("Use in the cut plays a multi-shot piece whole, imported or already frozen: it is already cut to the shot, so it never keeps the old In", () => {
  const shot = { ...SHOT, clip: ref("c9"), clipRunId: null };
  const piece = takeStack(shot, RUNS, { sequence: SEQUENCE }).clips.find((entry) => entry.mark === "selected");
  assert.deepEqual([piece.runId, piece.ref], [null, ref("c9")]);
  const bin = [candidate("r2", "k2"), { key: "k9", label: "Shot 0 · one", kind: "video", shotId: "one", takeRunId: null, ref: ref("c9"), wholeTake: true }];
  const plan = takeInCutPlan(SEQUENCE, bin, "one", piece, "ripple", () => "piece-1");
  assert.deepEqual(plan.commands[0], { kind: "swap-source", instanceId: "i1", sourceId: "piece-1", fit: "ripple", linked: true, whole: true });
  const frozen = { ...SEQUENCE, sources: [...SEQUENCE.sources, { ...source("sP", "r9", hex("9")), ref: ref("c9"), clipRunId: null }] };
  assert.equal(takeInCutPlan(frozen, bin, "one", piece, "keep-length", () => "unused").commands[0].whole, true, "a frozen piece keeps no mark: the bin says it");
  assert.equal(takeInCutPlan(SEQUENCE, bin.map((row) => ({ ...row, wholeTake: undefined })), "one", piece, "ripple", () => "piece-1").commands[0].whole, undefined,
    "an ordinary take without a Run keeps the old In");
});

test("match frame names the shot and the exact bytes under the cut's playhead, and the take of those bytes; G's clip is the shot's first on the picture track", () => {
  const plan = planEditSequence(SEQUENCE);
  assert.deepEqual(cutMatchFrame(SEQUENCE, plan, 30), { shotId: "one", instanceId: "i1", ref: ref("c2"), sha256: hex("2"), clipRunId: "r2", sourceSeconds: 30 / 24 });
  assert.equal(cutMatchFrame(SEQUENCE, plan, 50).shotId, "two");
  assert.equal(cutMatchFrame(SEQUENCE, plan, 10_000).instanceId, "i2", "past the end it reads the last frame");
  const stack = takeStack(SHOT, RUNS, { sequence: SEQUENCE });
  assert.equal(takeOfBytes(stack.clips, cutMatchFrame(SEQUENCE, plan, 30)).key, "r2");
  assert.equal(takeOfBytes(stack.clips, { ref: ref("nowhere"), sha256: hex("8"), clipRunId: null }), null);
  assert.equal(cutInstanceOfShot(SEQUENCE, plan, "one"), "i1");
  assert.equal(cutInstanceOfShot(SEQUENCE, plan, "three"), null);
});
