/**
 * THE PACK BUDGET IS THE ENDPOINT'S, NOT THE MACHINE'S (director architecture gap analysis P7, 2026-11-24).
 *
 * The cap was keyed by `hardwareProfileId === "dgx-spark"` for a reason that is the CPU 4B's, and the 35B motion
 * specialist carried the same 4,096 as a literal of its own, so the 4B's limit bound a model that reads prompts 11 to 16
 * times faster, silently. Each endpoint now has its own entry. Both are 4,096 today: nothing an artist sees changes, and
 * raising the 35B's is one reviewed line after the blind ablation the gap analysis requires (§2.4).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DIRECTOR_PACK_ENDPOINT_CAPS, directorPackBudgetTokens, directorPackEndpointCap } from "@/lib/director/context-pack";

const spark = (role) => ({ role, hardwareProfileId: "dgx-spark" });
/* The 4B serves 16,384 at -np 1; the planner 65,536 (brain/brain-server.sh, brain/planner-server.sh). */
const CHAT_CONTEXT = 16_384, PLANNER_CONTEXT = 65_536;

test("today both Spark endpoints read a 4,096-token pack: nothing an artist sees changes", () => {
  assert.equal(directorPackBudgetTokens(CHAT_CONTEXT, 600, 64, spark("chat")), 4096, "the CPU 4B keeps its measured cap");
  assert.equal(directorPackBudgetTokens(CHAT_CONTEXT, 1200, 64, spark("chat")), 4096, "a plan's larger answer still fits beside it");
  assert.equal(directorPackBudgetTokens(PLANNER_CONTEXT, 1400, 64, spark("planner")), 4096, "the 35B stays at 4,096 until the blind ablation");
  assert.deepEqual(DIRECTOR_PACK_ENDPOINT_CAPS, { "dgx-spark": { chat: 4096, planner: 4096 } });
});

test("the 4B's cap cannot bind the 35B: each endpoint reads only its own entry", () => {
  const raised = { "dgx-spark": { chat: 4096, planner: 8192 } };
  assert.equal(directorPackBudgetTokens(PLANNER_CONTEXT, 1400, 64, spark("planner"), raised), 8192, "a raised planner entry reaches the planner");
  assert.equal(directorPackBudgetTokens(CHAT_CONTEXT, 600, 64, spark("chat"), raised), 4096, "and leaves the 4B where it was measured");
  const lowered = { "dgx-spark": { chat: 2048, planner: 4096 } };
  assert.equal(directorPackBudgetTokens(PLANNER_CONTEXT, 1400, 64, spark("planner"), lowered), 4096, "a change to the 4B's entry never moves the planner's");
  assert.equal(directorPackBudgetTokens(CHAT_CONTEXT, 600, 64, spark("chat"), lowered), 2048);
  assert.equal(directorPackBudgetTokens(8192, 600, 64, spark("planner"), raised), 3432, "an endpoint's own context still bounds it");
});

test("a bare machine id is refused, so no caller can key the budget by the machine alone again", () => {
  assert.throws(() => directorPackBudgetTokens(CHAT_CONTEXT, 600, 64, "dgx-spark"), /names the endpoint/);
  assert.throws(() => directorPackEndpointCap("dgx-spark"), /names the endpoint/);
  assert.throws(() => directorPackEndpointCap({ role: "critic", hardwareProfileId: "dgx-spark" }), /names the endpoint/, "only the 4B and the planner read a pack");
});

test("every other machine keeps half its context less the answer, for both endpoints", () => {
  for (const hardwareProfileId of ["rtx5090", "generic-nvidia", "unknown"]) for (const role of ["chat", "planner"]) {
    assert.equal(directorPackEndpointCap({ role, hardwareProfileId }), null);
    assert.equal(directorPackBudgetTokens(CHAT_CONTEXT, 600, 64, { role, hardwareProfileId }), 8192 - 600 - 64);
  }
  assert.equal(directorPackBudgetTokens(CHAT_CONTEXT, 600, 64), 8192 - 600 - 64, "with no endpoint named there is no cap");
});

test("the 35B motion specialist reads its pack at the planner endpoint's entry, never a literal of its own", async () => {
  const { DIRECTOR_MOTION_SPECIALIST_ENDPOINT } = await import("@/lib/director/motion-planning-server");
  assert.deepEqual(DIRECTOR_MOTION_SPECIALIST_ENDPOINT, spark("planner"));
  /* A behavioural test cannot tell 4,096 read from the planner's entry from 4,096 typed in the call, so the call is read. */
  const source = readFileSync(new URL("../lib/director/motion-planning-server.ts", import.meta.url), "utf8");
  const call = source.match(/buildDirectorContextPack\([\s\S]*?\{countTokens:deps\.tokens,budgetTokens:([^}]*)\}\)/);
  assert.ok(call, "the specialist builds its pack in one call");
  assert.match(call[1], /^directorPackEndpointCap\(DIRECTOR_MOTION_SPECIALIST_ENDPOINT\)/, "its budget is the planner endpoint's cap");
  assert.doesNotMatch(source, /budgetTokens\s*:\s*\d/, "no literal budget remains");
});
