import { test } from "node:test";
import assert from "node:assert/strict";

const {
  stableJsonSha256,
} = await import("@/lib/comfy/template-parity");
const {
  verifyAcceptedWorkflowPackageHistoryParity,
} = await import("@/lib/comfy/workflow-package-history-parity");

const promptId = "7b5990a9-b5ea-4a99-9f67-fc9a902e1b97";
const graph = {
  "1": {
    class_type: "Example",
    inputs: { prompt: "Exact prompt", seed: 42 },
  },
};
const graphSha256 = stableJsonSha256(graph);

function verify(overrides = {}) {
  return verifyAcceptedWorkflowPackageHistoryParity({
    expectedSubmittedGraphSha256: graphSha256,
    acceptedWorkflow: structuredClone(graph),
    durableCandidate: structuredClone(graph),
    history: {
      [promptId]: {
        prompt: [17, promptId, structuredClone(graph), {}],
      },
    },
    promptId,
    checkedAt: "2026-07-13T23:30:00.000Z",
    ...overrides,
  });
}

test("verifies the exact ComfyUI history graph accepted for a Workflow Package Run", () => {
  const result = verify();
  assert.equal(result.ok, true);
  assert.equal(result.status, "verified");
  assert.equal(result.hashes.expectedSubmittedGraphSha256, graphSha256);
  assert.equal(result.hashes.acceptedGraphSha256, graphSha256);
  assert.equal(result.hashes.durableCandidateGraphSha256, graphSha256);
  assert.equal(result.hashes.executedGraphSha256, graphSha256);
  assert.deepEqual(result.executedWorkflow, graph);
});

test("refuses malformed preparation and an accepted graph that differs from its guarded hash", () => {
  const malformed = verify({ expectedSubmittedGraphSha256: "nope" });
  assert.equal(malformed.status, "submitted-mismatch");

  const drifted = structuredClone(graph);
  drifted["1"].inputs.seed = 43;
  const mismatch = verify({ acceptedWorkflow: drifted });
  assert.equal(mismatch.status, "submitted-mismatch");
  assert.equal(mismatch.hashes.acceptedGraphSha256, stableJsonSha256(drifted));
});

test("refuses a mutable-ledger candidate that disagrees with accepted evidence", () => {
  const drifted = structuredClone(graph);
  drifted["1"].inputs.prompt = "Different prompt";
  const result = verify({ durableCandidate: drifted });
  assert.equal(result.status, "submitted-mismatch");
  assert.match(result.message, /durable candidate/i);
});

test("keeps absent, unavailable, and malformed history distinct", () => {
  assert.equal(verify({ history: null }).status, "history-unavailable");
  assert.equal(verify({ history: {} }).status, "history-missing");
  assert.equal(
    verify({ history: { [promptId]: { prompt: [17, "another-id", graph] } } }).status,
    "history-malformed",
  );
  assert.equal(
    verify({ history: { [promptId]: { prompt: [17, promptId, null] } } }).status,
    "history-malformed",
  );
});

test("detects a positive executed-graph mismatch and exposes the observed graph", () => {
  const executed = structuredClone(graph);
  executed["1"].inputs.seed = 99;
  const result = verify({
    history: { [promptId]: { prompt: [17, promptId, executed, {}] } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.status, "executed-mismatch");
  assert.equal(result.hashes.executedGraphSha256, stableJsonSha256(executed));
  assert.deepEqual(result.executedWorkflow, executed);
});
