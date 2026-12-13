import { test } from "node:test";
import assert from "node:assert/strict";
import { isRundown } from "@/lib/projects/director-intent";
import {
  buildMutationReport,
  buildRecommendationReport,
  buildRundownReport,
} from "@/lib/projects/director-report";
import { mkShot, mkProject } from "./helpers.mjs";

test("isRundown: accepts analytical queries, rejects mutations/tags", () => {
  for (const t of ["rundown", "give me the rundown", "how's the video looking", "summary of the pacing", "coverage", "rundown of shots 3-7"]) {
    assert.equal(isRundown(t), true, `should be rundown: "${t}"`);
  }
  for (const t of ["make coverage better", "redo the overview shot", "make all peak shots warmer", "@Shot 3 darker", "undo", ""]) {
    assert.equal(isRundown(t), false, `should NOT be rundown: "${t}"`);
  }
});

test("buildRundownReport is deterministic (persisted snapshot must re-render identically)", () => {
  const shots = [mkShot({ id: "a", index: 0, energy: "peak", section: "chorus" }), mkShot({ id: "b", index: 1, energy: "high" })];
  const p = mkProject(shots);
  assert.equal(JSON.stringify(buildRundownReport(p)), JSON.stringify(buildRundownReport(p)));
});

test("buildRundownReport reports stored facts without creative diagnosis or remedy", () => {
  const shots = [0, 1, 2].map((i) => mkShot({ id: `s${i}`, index: i, energy: "peak", method: "motion", durationSeconds: 10, status: i === 1 ? "failed" : "draft" }));
  const r = buildRundownReport(mkProject(shots, { character: { description: "a woman", characterId: "c1", image: null, promptId: null } }));
  assert.equal(r.kind, "rundown");
  assert.equal(r.arc.energyArc.length, 3);
  const flags = (r.flags ?? []).join(" | ");
  assert.match(flags, /status=failed/);
  assert.match(flags, /status=draft/);
  assert.doesNotMatch(flags, /all peak|no lip-sync|may sag|consider|add or|trim or|re-run/i);
  assert.equal(r.rows[0].role, "Stored shot configuration");
  assert.match(r.rows[0].note, /keyframe (present|absent); clip (present|absent)/);
});

test("buildMutationReport: edit_prompt row + peak tone + seed-kept flag", () => {
  const shots = [mkShot({ id: "a", index: 0, energy: "peak", section: "chorus" })];
  const plan = { action: "edit_prompt", reason: "", newSeed: false, promptNote: "warmer", method: null, stage: "keyframe", chainClip: true, needsShot: false };
  const r = buildMutationReport(plan, shots, mkProject(shots), null);
  assert.equal(r.kind, "mutation");
  assert.equal(r.rows[0].change, 'prompt +"warmer"');
  assert.equal(r.rows[0].tone, "warm"); // peak overrides good
  assert.ok((r.flags ?? []).some((f) => /Seed kept/.test(f)));
});

test("buildRecommendationReport is explicit proposal tense and never claims application", () => {
  const shots = [mkShot({ id: "a", index: 0, energy: "high", section: "verse" })];
  const plan = { action: "edit_prompt", reason: "Warm the light.", newSeed: false, promptNote: "warmer", method: null, stage: "keyframe", chainClip: true, needsShot: false };
  const r = buildRecommendationReport(plan, shots, mkProject(shots), null);
  assert.equal(r.kind, "recommendation");
  assert.match(r.headline, /Unapplied recommendation/);
  assert.match(r.headline, /Would add this note/);
  assert.doesNotMatch(r.headline, /Folding|re-rendering|Switched/);
  assert.equal(r.rows[0].change, 'would prompt +"warmer"');
  assert.equal(r.stats.find((s) => s.label === "seed")?.value, "would keep");
  assert.match((r.flags ?? []).join(" | "), /no settings changed and no render queued/i);
  assert.match((r.flags ?? []).join(" | "), /Would keep seed/);
});

// ── Director timeline: questions must NOT become prompt edits (the "sus" bug) ──
import { interpretFeedback, isQuestion } from "@/lib/projects/director-intent";

const shot = { id: "s7", index: 7, label: "Hush Returns", keyframe: "kf.png", prompt: "forest", method: "motion" };

test("isQuestion catches info-requests, not edits", () => {
  assert.equal(isQuestion("@Shot 7 tell me about this scene"), true);
  assert.equal(isQuestion("what method is this?"), true);
  assert.equal(isQuestion("why is it so dark"), true);
  assert.equal(isQuestion("make it darker"), false);       // edit
  assert.equal(isQuestion("can you make it darker?"), false); // edit verb wins
  assert.equal(isQuestion("redo this shot"), false);
});

test("a tagged-shot QUESTION replies, never edits the prompt (the Hush Returns bug)", () => {
  const plan = interpretFeedback("@Shot 7 tell me about this scene", shot);
  assert.equal(plan.action, "reply");
  assert.equal(plan.promptNote, null); // must NOT append the question to the prompt
});

test("an exact tagged prompt append remains a recommendation plan", () => {
  const plan = interpretFeedback("@Shot 7 append to prompt: thicker fog", shot);
  assert.notEqual(plan.action, "reply");
  assert.equal(plan.promptNote, "thicker fog");
});
