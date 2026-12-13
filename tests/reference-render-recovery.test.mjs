import { test } from "node:test";
import assert from "node:assert/strict";

import { decideReferenceRecovery } from "@/lib/projects/reference-render-recovery";

test("fresh and pre-submit prepared jobs are safe to queue", () => {
  assert.equal(
    decideReferenceRecovery({ ledgerPromptId: null, parityStatus: null }),
    "queue",
  );
  assert.equal(
    decideReferenceRecovery({ ledgerPromptId: null, parityStatus: "prepared" }),
    "queue",
  );
});

test("a persisted prompt id always re-attaches without another POST", () => {
  assert.equal(
    decideReferenceRecovery({
      ledgerPromptId: "prompt-id",
      parityStatus: "submitting",
    }),
    "attach-ledger",
  );
});

test("submitting and later crash points require a deterministic Comfy probe", () => {
  for (const parityStatus of ["submitting", "submitted", "verified", "executed-mismatch"]) {
    assert.equal(
      decideReferenceRecovery({ ledgerPromptId: null, parityStatus }),
      "probe-deterministic",
      parityStatus,
    );
  }
});

test("the deterministic UUID re-attaches every known Comfy phase", () => {
  for (const phase of ["queued", "rendering", "completed", "failed"]) {
    assert.equal(
      decideReferenceRecovery({
        ledgerPromptId: null,
        parityStatus: "submitting",
        deterministicPromptPhase: phase,
      }),
      "attach-deterministic",
      phase,
    );
  }
});

test("unknown after the submission boundary is ambiguous and never requeued", () => {
  assert.equal(
    decideReferenceRecovery({
      ledgerPromptId: null,
      parityStatus: "submitting",
      deterministicPromptPhase: "unknown",
    }),
    "ambiguous",
  );
});
