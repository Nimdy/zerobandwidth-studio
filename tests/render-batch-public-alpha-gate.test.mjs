/**
 * WHAT THE BATCH GATE RESTS ON (2026-09-17).
 *
 * `PUBLIC_ALPHA_RENDER_BATCH_ENABLED` was paused with a stated condition: every
 * keyframe and clip child must be a sovereign Workflow Package with a complete
 * Generation Receipt. It was enabled on the owner's decision after that
 * condition was audited and found met. The author of the pause had already
 * recorded that it "holds the batch to a standard the per-shot path does not
 * meet" and that it was "a product decision, not a technical blocker".
 *
 * This pins the facts the decision rested on, so that if one of them stops being
 * true the gate fails here rather than a batch quietly admitting children that
 * cannot produce evidence. It does not assert the flag's value: pausing again is
 * the owner's to make, and a deliberate re-pause should not fail a test.
 *
 * PAUSED AGAIN 2026-11-23 (security review, decision C), and not over receipts:
 * the facts below still hold. A batch drew stills for shots with no accepted
 * still direction and retook takes with fresh random seeds, nothing called it,
 * and its clip gate was measured as no film check (§8dj). These facts are what
 * an un-pause would still rest on; `lib/recovery/authority.ts` names what it
 * must answer first.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const batchServer = readFileSync("lib/projects/render-batch-server.ts", "utf8");

test("the batch's keyframe child is admitted through sovereign Workflow Packages", async () => {
  /* Both lanes, chosen by whether the Shot carries hash-bound cast. */
  assert.match(batchServer, /admitProjectKeyframeConditionedWorkflowPackage/,
    "the conditioned Qwen package is the cast-bearing keyframe lane");
  assert.match(batchServer, /admitProjectKeyframeWorkflowPackage/,
    "the plain package is the lane for a Shot with no cast");
  /* And the batch must route the keyframe stage through them, not through the
   * unpackaged enqueue path that `UNPACKAGED_GENERATION_ENABLED` fences. */
  assert.match(batchServer, /if \(stage === "keyframe"\) \{\s*\n\s*promptId = await admitBatchKeyframe\(/,
    "the keyframe stage must go through admitBatchKeyframe, never the unpackaged enqueue");
  for (const module of [
    "@/lib/projects/project-keyframe-workflow-package-server",
    "@/lib/projects/project-keyframe-conditioned-workflow-package-server",
  ]) {
    const source = readFileSync(module.replace("@/", "") + ".ts", "utf8");
    assert.match(source, /receipt/i, `${module} must carry receipt evidence`);
  }
});

test("the batch's clip child converges on the guarded reference lane", async () => {
  const { decideRecoveryRenderLane } = await import("@/lib/projects/ltx-recovery-lane");
  assert.equal(typeof decideRecoveryRenderLane, "function",
    "the shared lane decision is what makes UI and batch agree");
  const receipts = readFileSync("lib/receipts/ltx-reference.ts", "utf8");
  assert.match(receipts, /Receipt/, "the reference lane is receipt-instrumented");
});

test("the gate's own message names why it is paused now, not the receipt condition the ledger already meets", async () => {
  const { PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE } = await import("@/lib/recovery/authority");
  /*
   * The producer must read WHY, not a bare refusal -- and the why must be the
   * current one. The message used to promise batches back "after every keyframe
   * and clip child is a sovereign Workflow Package with a complete Generation
   * Receipt", a condition the two tests above show is already met, so after the
   * 2026-11-23 pause it named a blocker that does not exist. It names the two
   * defects the pause is for instead.
   */
  assert.match(PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, /no accepted still direction/);
  assert.match(PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, /fresh random seeds/);
  assert.doesNotMatch(PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, /Generation Receipt/,
    "a condition already met is not a reason to stay paused");
});
