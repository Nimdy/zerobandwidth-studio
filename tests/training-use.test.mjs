/**
 * WHICH SAVE POINT DID YOU JUDGE BEST? (lib/training/training-use.ts; owner 2026-11-15: "the use tab is confusing ... a
 * new user wouldn't know what to click"). Pure: what the artist said in Judge, read back in the takes' strength names,
 * and the save point to suggest. Nothing is scored; every line is a verdict the artist saved.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { trainingUseAdvice, trainingUseEvidence, trainingUseJudgedPrefixes } = await import("@/lib/training/training-use");

const SHA = "d263604efa87aa88e88112fa32a4984227064143277c63a372a6e62d551b1be7", EARLY = "609e47a046f5d5183d18d8a4e2140f72cd8a68d8877d006eb2cf3eeb534af087";
const OFF = "a06026c6-0000-4000-8000-000000000000", FULL = "9b22ca17-0000-4000-8000-000000000000", MED = "c013215b-0000-4000-8000-000000000000";
const take = (runId, strength) => ({ runId, createdAt: "2026-11-15T22:00:00Z", adapterSha256: SHA, strength, seed: 424242, recipe: {} });
const verdict = (runA, runB, kind, note = "", createdAt = "2026-11-15T22:46:55Z") => ({ verdictId: runA + runB, runA, runB, verdict: kind, note, comparison: "controlled", knob: "slot:adapterStrength", createdAt });
const evaluation = (sha, step, judgments) => ({ version: 1, runId: "run", checkpoint: { sha256: sha, step, state: "candidate" }, cells: [{ index: 0, label: "rain window · waist up", prompt: "w", seed: 424242, takes: [take(OFF, 0), take(FULL, 1), take(MED, 0.75)], prepare: null, preparationRefusal: null }], pairs: [], judgments, coverage: {}, limits: [] });

test("Use reads the artist's Judge verdicts in the takes' strength names, newest first, and favours the strength that won", () => {
  const owner = trainingUseEvidence(evaluation(SHA, 2000, [verdict(OFF, FULL, "b-better", " looks very good "), verdict(MED, FULL, "b-better", "", "2026-11-15T22:47:37Z")]));
  assert.deepEqual(owner.verdicts.map((entry) => [entry.words, entry.note]), [["Full better than Medium", ""], ["Full better than LoRA off", "looks very good"]]);
  assert.equal(owner.likeness, true);assert.equal(owner.offWon, false);assert.equal(owner.bothBad, false);
  assert.equal(owner.strength, 1);
  assert.deepEqual(owner.shown, { runId: FULL, strength: 1, name: "Full", scene: "rain window · waist up" });
  const medium = trainingUseEvidence(evaluation(SHA, 2000, [verdict(OFF, FULL, "b-better"), verdict(MED, FULL, "a-better", "", "2026-11-15T23:00:00Z")]));
  assert.equal(medium.strength, 0.75, "Medium beat Full, so Medium is the strength to use");
  assert.equal(medium.shown.runId, MED);
  const reversed = trainingUseEvidence(evaluation(SHA, 2000, [verdict(FULL, OFF, "a-better")]));
  assert.equal(reversed.verdicts[0].words, "Full better than LoRA off", "the pair is named the same whichever way round it was given");
  assert.equal(trainingUseEvidence({ ...evaluation(SHA, 2000, []), checkpoint: null }), null);
  assert.deepEqual(trainingUseEvidence(evaluation(SHA, 2000, [verdict("ffffffff-0000-4000-8000-000000000000", FULL, "a-better")])).verdicts, [], "a verdict on takes this save point did not count is not read as one");
});

test("Use suggests the save point where the LoRA beat LoRA off and nothing was called bad, with a reason in the artist's words", () => {
  const good = trainingUseEvidence(evaluation(SHA, 2000, [verdict(OFF, FULL, "b-better", "looks very good"), verdict(MED, FULL, "b-better", "", "2026-11-15T22:47:37Z")]));
  assert.deepEqual(trainingUseAdvice([good]), { sha256: SHA, step: 2000, strength: 1, reason: "Judged step 2,000: Full better than Medium; Full better than LoRA off (“looks very good”)." });
  const bad = trainingUseEvidence(evaluation(EARLY, 1600, [verdict(OFF, FULL, "both-bad", "", "2026-11-16T00:00:00Z")]));
  const offWon = trainingUseEvidence(evaluation(EARLY, 1600, [verdict(OFF, FULL, "a-better", "", "2026-11-16T00:00:00Z")]));
  const mixed = trainingUseEvidence(evaluation(EARLY, 1600, [verdict(OFF, FULL, "b-better", "", "2026-11-16T00:00:00Z"), verdict(MED, FULL, "both-bad", "", "2026-11-16T00:01:00Z")]));
  for (const other of [bad, offWon, mixed]) assert.equal(trainingUseAdvice([good, other]).sha256, SHA, "a save point judged bad anywhere is never suggested over a good one");
  assert.equal(trainingUseAdvice([bad]), null);assert.equal(trainingUseAdvice([offWon]), null);assert.equal(trainingUseAdvice([]), null);
  const newer = trainingUseEvidence(evaluation(EARLY, 1600, [verdict(OFF, FULL, "b-better", "", "2026-11-16T01:00:00Z")]));
  assert.equal(trainingUseAdvice([good, newer]).sha256, EARLY, "the newest good verdict wins");
  assert.match(trainingUseAdvice([trainingUseEvidence(evaluation(SHA, null, [verdict(OFF, FULL, "b-better")]))]).reason, /^Judged the final save: Full better than LoRA off\.$/);
});

test("Use finds the save points Judge made takes of from the take tags only", () => {
  const found = trainingUseJudgedPrefixes([{ tags: ["judge", "judge-091c24370ce0", `judge-${SHA.slice(0, 12)}-c0-s100`] }, { tags: [`judge-${SHA.slice(0, 12)}-c1-s0`, "judge-round2"] }, { tags: null }, {}]);
  assert.deepEqual([...found], [SHA.slice(0, 12)]);
});
