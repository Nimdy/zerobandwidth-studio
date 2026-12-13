/**
 * THE TAKE STACK, READ FROM THE RUNS (spec §3 and §9.1, P4). The shot record loses takes: it keeps a capped history of
 * clips, no history of stills, and a picked still used to drop the clip outright. The stack is the ledger's Runs joined
 * to the record, so the ninth regenerate never hides the first.
 *
 * Held here: the join (selected, queued, on the GPU, failed with the receipt's reason, a legacy take with no receipt, a
 * Run only the ledger keeps, the QA gate's retake read from the receipt's seed, the cut's take by its bytes); which takes
 * `restore-take` can put back (only the record's own past clips, by their stamp); the record's cap at the contract's
 * twelve (a thirteenth would make the shot's next still refuse); a picked still keeping the clip it clears, restorable;
 * and an old shot's record (eight takes, no still history) reading whole and staying byte-identical.
 *
 * Break-tested 2026-11-18, by hand, seen red, reverted: `adoptKeyframe` without its take-history line (the cleared clip
 * dropped, as before P4) fails "a picked still keeps the clip it clears as a past take, and restore-take puts it back".
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-take-stack-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const { takeStack, appendShotTake, SHOT_TAKES_LIMIT, LEDGER_ONLY_REFUSAL, STILL_NO_DIGEST_REFUSAL, STILL_UNKEPT_REFUSAL } = await import("@/lib/projects/take-stack");
const { validateShotPatch } = await import("@/lib/projects/validate");
const { parsedPriorMedia, projectKeyframeOwnershipFacts } = await import("@/lib/projects/project-keyframe-workflow-package-snapshot");
const store = await import("@/lib/projects/store");

const hex = (c) => c.repeat(64);
const run = (fields) => ({ status: "succeeded", finishedAt: null, output: null, sha256: null, byteLength: null, seed: null, admittedSeed: null, packageId: null,
  seconds: null, error: null, fromStillSha256: null, receipt: true, ...fields });
const RUN = (n) => `0000000${n}-0000-4000-8000-00000000000${n}`;

/* A shot with two stills (the second current) and four clips: one current, one in the record's history, one only the
   ledger keeps, one failed, and a fifth queued. Plus a legacy past take with no Run at all. */
function fixture() {
  const shot = { ...mkShot({ id: "s1", keyframe: ref("still-2.png", "kf"), clip: ref("clip-3.mp4", "video") }), keyframeRunId: RUN(2), clipRunId: RUN(5), updatedAt: "2026-11-18T12:00:00.000Z",
    takes: [
      { clip: ref("legacy.mp4", "video"), clipRunId: null, createdAt: "2026-11-01T09:00:00.000Z" },
      { clip: ref("clip-2.mp4", "video"), clipRunId: RUN(4), createdAt: "2026-11-18T10:30:00.000Z" },
    ] };
  const runs = [
    run({ runId: RUN(1), kind: "still", createdAt: "2026-11-18T08:00:00.000Z", output: ref("still-1.png", "kf"), sha256: hex("1"), seed: 11, admittedSeed: 11 }),
    run({ runId: RUN(2), kind: "still", createdAt: "2026-11-18T09:00:00.000Z", output: ref("still-2.png", "kf"), sha256: hex("2"), seed: 22, admittedSeed: 22, packageId: "flux2-klein" }),
    run({ runId: RUN(3), kind: "clip", createdAt: "2026-11-18T09:10:00.000Z", output: ref("clip-1.mp4", "video"), sha256: hex("3"), seed: 31, admittedSeed: 31, fromStillSha256: hex("1") }),
    run({ runId: RUN(4), kind: "clip", createdAt: "2026-11-18T09:20:00.000Z", output: ref("clip-2.mp4", "video"), sha256: hex("4"), seed: 41, admittedSeed: 41, fromStillSha256: hex("2") }),
    run({ runId: RUN(5), kind: "clip", createdAt: "2026-11-18T09:30:00.000Z", output: ref("clip-3.mp4", "video"), sha256: hex("5"), seed: 903306090, admittedSeed: 424242, fromStillSha256: hex("2"), seconds: 6 }),
    run({ runId: RUN(6), kind: "clip", status: "failed", createdAt: "2026-11-18T09:40:00.000Z", error: "The guardian refused: not enough memory." }),
    run({ runId: RUN(7), kind: "clip", status: "queued", createdAt: "2026-11-18T11:00:00.000Z" }),
  ];
  return { shot, runs };
}

test("the stack joins the ledger's Runs to the record: what is selected, live, failed, kept, legacy and only in the ledger", () => {
  const { shot, runs } = fixture();
  const stack = takeStack(shot, [...runs].reverse());
  assert.deepEqual(stack.clips.map((take) => [`t${take.number}`, take.mark, take.source]), [
    ["t6", "queued", "ledger"], ["t5", "failed", "ledger"], ["t4", "selected", "both"], ["t3", "kept", "both"], ["t2", "kept", "ledger"], ["t1", "kept", "record"],
  ], "newest first, numbered in the order they were made; the legacy take, stamped earliest, is t1");
  assert.deepEqual(stack.stills.map((take) => [`t${take.number}`, take.mark]), [["t2", "selected"], ["t1", "kept"]], "the still history the record never had");
  assert.equal(stack.selectedClip.runId, RUN(5));
  assert.equal(stack.selectedStill.runId, RUN(2));
  assert.equal(stack.live.runId, RUN(7));
  const byRun = Object.fromEntries(stack.clips.map((take) => [take.runId ?? take.ref.filename, take]));
  assert.equal(byRun[RUN(6)].reason, "The guardian refused: not enough memory.", "a failure carries the receipt's reason");
  assert.equal(byRun[RUN(5)].retakenByQa, true, "the receipt's seed is not the admitted one: the QA gate drew it again");
  assert.equal(byRun[RUN(5)].seed, 903306090, "and the seed shown is the receipt's");
  assert.equal(byRun[RUN(4)].retakenByQa, false);
  assert.equal(byRun["legacy.mp4"].receipt, false, "a legacy take shows no receipt");
  assert.equal(byRun[RUN(3)].fromEarlierStill, true, "made from the first still, not the one the shot holds");
  assert.equal(byRun[RUN(4)].fromEarlierStill, false);
});

test("only the record's own past clips can be put back, by their stamp; everything else says why not", () => {
  const { shot, runs } = fixture();
  const stack = takeStack(shot, runs);
  const byRun = Object.fromEntries(stack.clips.map((take) => [take.runId ?? take.ref.filename, take]));
  assert.deepEqual(byRun[RUN(4)].restore, { createdAt: "2026-11-18T10:30:00.000Z" });
  assert.deepEqual(byRun["legacy.mp4"].restore, { createdAt: "2026-11-01T09:00:00.000Z" });
  assert.equal(byRun[RUN(3)].restore, null);
  assert.equal(byRun[RUN(3)].restoreRefusal, LEDGER_ONLY_REFUSAL);
  for (const run of [RUN(5), RUN(6), RUN(7)]) {
    assert.equal(byRun[run].restore, null, `${run}: the current, failed and queued takes have nothing to put back`);
    assert.equal(byRun[run].restoreRefusal, null);
  }
  const earlierStill = stack.stills.find((take) => take.mark === "kept");
  assert.equal(earlierStill.restore, null, "a still is not a past clip of the record");
  assert.deepEqual(earlierStill.restoreStill, { runId: RUN(1) }, "an earlier still comes back by its Run, whose digest the server checks");
  assert.equal(earlierStill.restoreRefusal, null);
  assert.equal(stack.selectedStill.restoreStill, null, "the shot's own still has nothing to put back");
  for (const take of stack.clips) assert.equal(take.restoreStill, null, "clips come back through restore-take, never restore-still");
});

test("an earlier still with no digest, or over a still no Run holds, says why it cannot come back", () => {
  const { shot, runs } = fixture();
  const noDigest = takeStack(shot, runs.map((row) => row.runId === RUN(1) ? { ...row, sha256: null } : row)).stills.find((take) => take.runId === RUN(1));
  assert.equal(noDigest.restoreStill, null);
  assert.equal(noDigest.restoreRefusal, STILL_NO_DIGEST_REFUSAL, "nothing to check its bytes against");
  /* The shot's still is an upload: no Run holds it, so replacing it would drop it from every stack. */
  const uploaded = takeStack({ ...shot, keyframe: ref("upload.png", "kf"), keyframeRunId: null }, runs);
  assert.deepEqual(uploaded.stills.map((take) => [take.mark, take.receipt]), [["selected", false], ["kept", true], ["kept", true]]);
  for (const take of uploaded.stills.filter((row) => row.mark === "kept")) {
    assert.equal(take.restoreStill, null);
    assert.equal(take.restoreRefusal, STILL_UNKEPT_REFUSAL);
  }
});

test("a take the cut plays is marked by its exact bytes", () => {
  const { shot, runs } = fixture();
  const source = (id, sha256, filename) => ({ id, kind: "video", shotId: "s1", label: "", hasAudio: false, ref: ref(filename, "video"), clipRunId: null, sha256, byteLength: 1, frameCount: 1, fpsNumerator: 24, fpsDenominator: 1 });
  const sequence = { sources: [source("a", hex("4"), "renamed.mp4"), source("b", hex("3"), "clip-1.mp4")], instances: [{ sourceId: "a" }] };
  const stack = takeStack(shot, runs, { sequence });
  assert.deepEqual(stack.clips.filter((take) => take.inCut).map((take) => take.runId), [RUN(4)], "the instance's source; the unused source marks nothing");
});

test("an old shot with eight takes and no still history reads whole, with no Runs at all", () => {
  const takes = Array.from({ length: 8 }, (_, index) => ({ clip: ref(`old-${index}.mp4`, "video"), createdAt: `2026-08-0${index + 1}T00:00:00.000Z` }));
  const shot = { ...mkShot({ id: "old", keyframe: ref("old.png"), clip: ref("now.mp4", "video") }), updatedAt: "2026-09-01T00:00:00.000Z", takes };
  const before = structuredClone(shot);
  const stack = takeStack(shot, []);
  assert.equal(stack.clips.length, 9);
  assert.equal(stack.clips[0].mark, "selected");
  assert.equal(stack.clips.filter((take) => take.restore).length, 8, "every past take keeps its way back");
  assert.ok(stack.clips.every((take) => !take.receipt), "none has a Run behind it");
  assert.deepEqual(stack.stills.map((take) => take.mark), ["selected"]);
  assert.deepEqual(shot, before, "reading changes nothing");
});

test("the record keeps twelve past clips, the contract's ceiling: a thirteenth would make the shot's next still refuse", () => {
  const take = (index) => ({ clip: ref(`t-${index}.mp4`, "video"), clipRunId: null, createdAt: `2026-11-18T00:00:${String(index).padStart(2, "0")}.000Z` });
  const full = Array.from({ length: SHOT_TAKES_LIMIT }, (_, index) => take(index));
  const next = appendShotTake(full, take(99));
  assert.equal(next.length, SHOT_TAKES_LIMIT);
  assert.equal(next[0].clip.filename, "t-1.mp4", "the oldest drops");
  assert.equal(next.at(-1).clip.filename, "t-99.mp4");
  assert.deepEqual(appendShotTake(full.slice(0, 8), take(99)).slice(0, 8), full.slice(0, 8), "an old history of eight is kept whole");
  assert.equal(validateShotPatch({ takes: next }), null);
  assert.equal(validateShotPatch({ takes: [...next, take(100)] }), "Invalid takes history.", "the patch contract refuses thirteen");
  const shot = (takes) => ({ ...mkShot({ keyframe: ref("k.png"), clip: ref("c.mp4", "video") }), keyframeRunId: null, takes });
  assert.ok(parsedPriorMedia(projectKeyframeOwnershipFacts(shot(next)).priorMedia), "a still Run's prior-media snapshot parses twelve");
  assert.equal(parsedPriorMedia(projectKeyframeOwnershipFacts(shot([...next, take(100)])).priorMedia), null, "and refuses thirteen, so the cap cannot be raised past it");
});

/* ── The record, in an isolated project store ── */
const CLIP_RUN = "11111111-1111-4111-8111-111111111111";
const oldTakes = Array.from({ length: 8 }, (_, index) => ({ clip: ref(`take-${index}.mp4`, "video/takes"), createdAt: `2026-07-12T00:00:0${index}.000Z` }));
async function writeShot(fields) {
  const shot = { ...mkShot({ id: "shot-1", keyframe: ref("first.png", "keyframes"), clip: ref("made.mp4", "video"), clipRunId: CLIP_RUN, status: "completed", stage: "done" }),
    output: ref("made.mp4", "video"), takes: oldTakes, updatedAt: "2026-07-13T00:00:00.000Z", ...fields };
  const project = mkProject([shot], { id: "project-1", slug: "take-stack", updatedAt: "2026-07-13T00:00:00.000Z" });
  await fs.writeFile(path.join(tmp, "db.json"), JSON.stringify({ projects: [project], __itemsMigrated: true }), "utf8");
}
const readShot = async () => JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8")).projects[0].shots[0];
beforeEach(() => writeShot({}));
after(async () => { delete process.env.ZB_TEST_PROJECT_DATA_DIR; await fs.rm(tmp, { recursive: true, force: true }); });

test("a picked still keeps the clip it clears as a past take, and restore-take puts it back", async () => {
  const before = await readShot();
  const adopted = await store.commitShotKeyframeAdoption("project-1", "shot-1", ref("picked.png", "keyframes"), 77);
  assert.equal(adopted.outcome, "adopted");
  const after = await readShot();
  assert.equal(after.clip, null, "the clip no longer matches the new still, so it is not the shot's");
  assert.deepEqual(after.keyframe, ref("picked.png", "keyframes"));
  assert.equal(after.takes.length, 9);
  assert.deepEqual(after.takes.slice(0, 8), before.takes, "the old history is untouched, byte for byte");
  const kept = after.takes.at(-1);
  assert.deepEqual(kept.clip, ref("made.mp4", "video"));
  assert.equal(kept.clipRunId, CLIP_RUN, "with its Run");

  const back = await store.restoreShotTake("project-1", "shot-1", kept.createdAt);
  assert.equal(back.outcome, "restored");
  const restored = await readShot();
  assert.deepEqual(restored.clip, ref("made.mp4", "video"));
  assert.equal(restored.clipRunId, CLIP_RUN);
  assert.deepEqual(restored.output, ref("made.mp4", "video"), "clip, Run and output move together");
  assert.deepEqual(restored.keyframe, ref("picked.png", "keyframes"), "restoring a clip leaves the still alone");
});

test("a picked still on a shot with no clip adds no history", async () => {
  await writeShot({ clip: null, clipRunId: null, output: null, takes: undefined, stage: "keyframe_ready" });
  assert.equal((await store.commitShotKeyframeAdoption("project-1", "shot-1", ref("picked.png", "keyframes"))).outcome, "adopted");
  const shot = await readShot();
  assert.equal(Object.hasOwn(shot, "takes"), false, "no key is written where there was none");
});

test("restoring from a full history keeps twelve, and the clip it displaces is the newest", async () => {
  const full = Array.from({ length: 12 }, (_, index) => ({ clip: ref(`full-${index}.mp4`, "video"), clipRunId: null, createdAt: `2026-07-12T00:00:${String(index).padStart(2, "0")}.000Z` }));
  await writeShot({ takes: full });
  const restored = await store.restoreShotTake("project-1", "shot-1", full[5].createdAt);
  assert.equal(restored.outcome, "restored");
  const shot = await readShot();
  assert.deepEqual(shot.clip, ref("full-5.mp4", "video"));
  assert.equal(shot.takes.length, 12);
  assert.deepEqual(shot.takes.at(-1).clip, ref("made.mp4", "video"));
  assert.equal(shot.takes.some((take) => take.clip.filename === "full-5.mp4"), false);
});

test("the store refuses a restore while the shot renders and an unknown stamp, changing nothing", async () => {
  await writeShot({ status: "rendering", stage: "clip", promptId: CLIP_RUN });
  const before = await readShot();
  assert.equal((await store.restoreShotTake("project-1", "shot-1", oldTakes[2].createdAt)).outcome, "busy");
  assert.equal((await store.commitShotKeyframeAdoption("project-1", "shot-1", ref("picked.png", "keyframes"))).outcome, "busy");
  assert.deepEqual(await readShot(), before);
  await writeShot({});
  assert.equal((await store.restoreShotTake("project-1", "shot-1", "2020-01-01T00:00:00.000Z")).outcome, "take-not-found");
});
