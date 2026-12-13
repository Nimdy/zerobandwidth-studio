/**
 * THE JUDGE STEP'S PLAN (lib/training/training-judge.ts, 2026-11-13). Pure.
 *
 * What is held:
 *   1. the tags a Judge take carries fit the Lab's curation rule and name the run, the checkpoint, the scene and the
 *      strength, and the query finds the run's takes;
 *   2. the ladder: one slot per strength, the newest matching take in it, a Run on its way shown as rendering (even over
 *      an older take), a settled failure as failed, a finished Run whose receipt did not match as unmatched;
 *   3. the comparisons put the weaker take first and read a verdict in strength names whichever way round it was saved;
 *   4. progress counts the required takes (not the optional Light) and the comparisons with a verdict.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { judgeCompareSides, judgeLadder, judgePairs, judgeProgress, judgeRunTag, judgeSlotTag, judgeTakeQuery, judgeTakeTags, JUDGE_STRENGTHS } = await import("@/lib/training/training-judge");
const { labCurationTags, LAB_TAG_MAX } = await import("@/lib/lab/lab-store");

const RUN = "ca1908e0-aa16-4194-9d4e-cdb71ad41f30";
const SHA = "39aa8e09508b5e6fe2c12ee34fbc13080c2c41fba85bc2050f46ffbc47f2b0e7";
const take = (runId, strength, createdAt) => ({ runId, createdAt, adapterSha256: SHA, strength, seed: 424242, recipe: {} });
const cell = (takes) => ({ index: 0, label: "rain window", prompt: "hband stands at a window", seed: 424242, takes, prepare: null, preparationRefusal: null });
const row = (runId, strength, status, createdAt = "2026-11-13T14:00:00.000Z") => ({ runId, status, lastError: status === "failed" ? "ComfyUI stopped." : null, tags: judgeTakeTags(RUN, SHA, 0, strength), createdAt });

test("a Judge take's tags fit the Lab's rule and name its run, checkpoint, scene and strength", () => {
  const tags = judgeTakeTags(RUN, SHA, 2, 0.75);
  assert.deepEqual(tags, ["judge", "judge-ca1908e0aa16", "judge-39aa8e09508b-c2-s75"]);
  assert.deepEqual(labCurationTags([...tags]), tags);
  for (const strength of JUDGE_STRENGTHS.map((entry) => entry.strength)) assert.ok(judgeSlotTag(SHA, 3, strength).length <= LAB_TAG_MAX);
  assert.equal(judgeTakeQuery(RUN), `tag:${judgeRunTag(RUN)}`);
});

test("the ladder: a slot per strength with its newest take, and a Run on its way, failed or unmatched said as such", () => {
  const slots = judgeLadder(cell([take("old-full", 1, "2026-11-13T12:00:00.000Z"), take("new-full", 1, "2026-11-13T13:00:00.000Z"), take("off", 0, "2026-11-13T12:30:00.000Z"), take("own", 0.9, "2026-11-13T12:40:00.000Z")]), SHA, [
    row("again-full", 1, "running"), row("medium", 0.75, "failed"), row("light", 0.5, "succeeded"),
  ]);
  /* A strength made outside the ladder gets its own slot, in order, and is never required. */
  assert.deepEqual(slots.map((slot) => [slot.name, slot.strength, slot.state, slot.optional]), [["LoRA off", 0, "made", false], ["Light", 0.5, "unmatched", true], ["Medium", 0.75, "failed", false], ["Strength 0.9", 0.9, "made", true], ["Full", 1, "rendering", false]]);
  assert.equal(slots[4].take.runId, "new-full");
  assert.equal(slots[4].earlier, 1);
  assert.equal(judgeProgress(slots, []).needed, 3);
  assert.equal(slots[2].row.lastError, "ComfyUI stopped.");
  /* Another checkpoint's or scene's tags never land in this ladder. */
  const foreign = { ...row("x", 0.75, "running"), tags: judgeTakeTags(RUN, "f".repeat(64), 0, 0.75) };
  assert.equal(judgeLadder(cell([]), SHA, [foreign])[2].state, "missing");
});

test("the comparisons: weaker take first, and a verdict read in strength names whichever way round it was saved", () => {
  const slots = judgeLadder(cell([take("off", 0, "2026-11-13T12:00:00.000Z"), take("full", 1, "2026-11-13T12:10:00.000Z")]), SHA, []);
  const verdict = (runA, runB, kind, createdAt = "2026-11-13T15:00:00.000Z") => ({ verdictId: `${runA}${runB}${kind}`, runA, runB, verdict: kind, note: "", comparison: "controlled", knob: "slot:adapterStrength", createdAt });
  const [offFull, mediumFull] = judgePairs(slots, [verdict("full", "off", "a-better")], "Bandwidth");
  assert.equal(offFull.a.name, "LoRA off");
  assert.equal(offFull.b.name, "Full");
  assert.equal(offFull.ready, true);
  assert.equal(offFull.verdict, "Full better");
  assert.match(offFull.question, /^Does it look like Bandwidth\?/);
  assert.equal(mediumFull.ready, false);
  assert.equal(mediumFull.verdict, null);
  /* The newest verdict wins. */
  const [later] = judgePairs(slots, [verdict("off", "full", "b-better", "2026-11-13T15:00:00.000Z"), verdict("off", "full", "both-bad", "2026-11-13T16:00:00.000Z")], "Bandwidth");
  assert.equal(later.verdict, "both bad");
  assert.equal(later.bothBad, true);
  assert.deepEqual(judgeProgress(slots, judgePairs(slots, [verdict("off", "full", "same")], "Bandwidth")), { made: 2, needed: 3, rendering: 0, judged: 1, comparisons: 2 });
});

test("Judge's own Compare puts the weaker strength first, names each by its strength, and tells two at one strength apart by their Run", () => {
  const off = { runId: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa", strength: 0 };
  const full = { runId: "22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb", strength: 1 };
  assert.deepEqual(judgeCompareSides(full, off).map((side) => [side.runId, side.name]), [[off.runId, "LoRA off"], [full.runId, "Full"]]);
  assert.deepEqual(judgeCompareSides(off, full).map((side) => side.name), ["LoRA off", "Full"]);
  assert.deepEqual(judgeCompareSides({ runId: off.runId, strength: 0.6 }, { runId: full.runId, strength: 0.75 }).map((side) => side.name), ["Strength 0.6", "Medium"]);
  const again = { runId: "33333333-cccc-4ccc-8ccc-cccccccccccc", strength: 1 };
  assert.deepEqual(judgeCompareSides(full, again).map((side) => [side.runId, side.name]), [[full.runId, "Full · 22222222"], [again.runId, "Full · 33333333"]]);
});
