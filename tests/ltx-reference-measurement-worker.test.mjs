import assert from "node:assert/strict";
import test from "node:test";

import {
  LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
  LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
  createLtxReferenceSemanticMeasurementWorker,
} from "@/lib/receipts/ltx-reference-measurement-worker";
import {
  LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY as RECEIPT_REQUEST_EVENT_KEY,
  LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY as RECEIPT_TERMINAL_EVENT_KEY,
} from "@/lib/receipts/ltx-reference";

const SHA_INPUT = "a".repeat(64);
const SHA_OUTPUT = "b".repeat(64);

function cursor(eventKey, sequence, state = "not-run") {
  return {
    eventId: `${eventKey}:${sequence}`,
    eventKey,
    link: "measurements",
    state,
    sequence,
  };
}

function requested(sequence = 10) {
  return cursor(LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY, sequence, "present");
}

function artifact(sha256, byteLength, filename) {
  return {
    sha256,
    byteLength,
    locator: { filename, subfolder: "receipt-tests", type: "output" },
  };
}

function scan(runId, events, overrides = {}) {
  return {
    runId,
    runStatus: "succeeded",
    evidenceEpoch: "semantic-worker:test",
    lane: "ltx-template-reference",
    durationSeconds: 5.04,
    events,
    frozenInput: artifact(SHA_INPUT, 11, `${runId}-input.png`),
    output: artifact(SHA_OUTPUT, 22, `${runId}-output.mp4`),
    ...overrides,
  };
}

function exactObservation({ artifact: expected }) {
  return { sha256: expected.sha256, byteLength: expected.byteLength };
}

test("worker event cursors exactly match the LTX receipt adapter contract", () => {
  assert.equal(LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY, RECEIPT_REQUEST_EVENT_KEY);
  assert.equal(LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY, RECEIPT_TERMINAL_EVENT_KEY);
});

test("only an explicit semantic-requested cursor admits a Run", async () => {
  const scored = [];
  const observations = [];
  const scans = [
    scan("initial-marker", [cursor("initial:measurements", 1)]),
    scan("historical-media-probe", [
      cursor("initial:measurements", 2),
      cursor("measurements:media-probe", 3, "present"),
    ]),
    scan("wrong-lane", [requested(4)], { lane: "some-other-lane" }),
    scan("unfinished-run", [requested(5)], { runStatus: "running" }),
    scan("already-terminal", [
      requested(6),
      cursor(LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY, 7, "present"),
    ]),
    scan("explicit-request", [
      cursor("initial:measurements", 8),
      cursor("measurements:media-probe", 9, "present"),
      requested(10),
    ]),
  ];
  const worker = createLtxReferenceSemanticMeasurementWorker({
    scan: () => scans,
    observeArtifact: (input) => {
      observations.push(`${input.request.runId}:${input.phase}:${input.role}`);
      return exactObservation(input);
    },
    score: async (request) => {
      scored.push({ runId: request.runId, durationSeconds: request.durationSeconds });
      return { identity: 0.91 };
    },
    recordSuccess: () => {},
    recordFailure: () => assert.fail("the valid scorer must not fail"),
  });

  const summary = await worker.runOnce();
  assert.deepEqual(summary, {
    scanned: 6,
    eligible: 1,
    claimed: 1,
    succeeded: 1,
    failed: 0,
    held: 0,
    skipped: 5,
  });
  assert.deepEqual(scored, [{ runId: "explicit-request", durationSeconds: 5.04 }]);
  assert.deepEqual(observations, [
    "explicit-request:before-score:frozen-input",
    "explicit-request:before-score:output",
    "explicit-request:after-score:frozen-input",
    "explicit-request:after-score:output",
  ]);
});

test("eligible Runs are scored sequentially and scorer errors become advisory terminal failures", async () => {
  const order = [];
  const failures = [];
  const successes = [];
  let activeScorers = 0;
  let maximumActiveScorers = 0;
  const scans = [
    scan("later-success", [requested(20)]),
    scan("earlier-error", [requested(10)]),
  ];
  const worker = createLtxReferenceSemanticMeasurementWorker({
    scan: () => scans,
    observeArtifact: exactObservation,
    score: async (request) => {
      activeScorers += 1;
      maximumActiveScorers = Math.max(maximumActiveScorers, activeScorers);
      order.push(`start:${request.runId}`);
      await Promise.resolve();
      activeScorers -= 1;
      order.push(`finish:${request.runId}`);
      if (request.runId === "earlier-error") throw new Error("face detector unavailable");
      return { motion: 0.72 };
    },
    recordSuccess: ({ request }) => successes.push(request.runId),
    recordFailure: ({ request, failure }) => failures.push({ runId: request.runId, failure }),
  });

  const summary = await worker.runOnce();
  assert.equal(maximumActiveScorers, 1);
  assert.deepEqual(order, [
    "start:earlier-error",
    "finish:earlier-error",
    "start:later-success",
    "finish:later-success",
  ]);
  assert.deepEqual(successes, ["later-success"]);
  assert.deepEqual(failures, [{
    runId: "earlier-error",
    failure: { code: "scorer-error", message: "face detector unavailable" },
  }]);
  assert.equal(summary.succeeded, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.held, 0);
});

test("post-score mutation defeats success after both artifacts are re-hashed", async () => {
  const observations = [];
  const failures = [];
  let successCalls = 0;
  const worker = createLtxReferenceSemanticMeasurementWorker({
    scan: () => [scan("mutated-output", [requested()])],
    observeArtifact: (input) => {
      observations.push(`${input.phase}:${input.role}`);
      if (input.phase === "after-score" && input.role === "output") {
        return { sha256: "c".repeat(64), byteLength: input.artifact.byteLength };
      }
      return exactObservation(input);
    },
    score: () => ({ identity: 0.99 }),
    recordSuccess: () => { successCalls += 1; },
    recordFailure: ({ failure }) => failures.push(failure),
  });

  const summary = await worker.runOnce();
  assert.equal(successCalls, 0);
  assert.deepEqual(observations, [
    "before-score:frozen-input",
    "before-score:output",
    "after-score:frozen-input",
    "after-score:output",
  ]);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].code, "artifact-integrity-after-score");
  assert.match(failures[0].message, /output.*after score.*observed/i);
  assert.equal(summary.failed, 1);
});

test("a non-positive request duration is terminal advisory failure without invoking instruments", async () => {
  const failures = [];
  let observationCalls = 0;
  let scoreCalls = 0;
  const worker = createLtxReferenceSemanticMeasurementWorker({
    scan: () => [scan("bad-duration", [requested()], { durationSeconds: 0 })],
    observeArtifact: (input) => {
      observationCalls += 1;
      return exactObservation(input);
    },
    score: () => {
      scoreCalls += 1;
      return {};
    },
    recordSuccess: () => assert.fail("invalid request must not succeed"),
    recordFailure: ({ request, failure }) => failures.push({
      durationSeconds: request.durationSeconds,
      failure,
    }),
  });

  const summary = await worker.runOnce();
  assert.equal(observationCalls, 0);
  assert.equal(scoreCalls, 0);
  assert.deepEqual(failures, [{
    durationSeconds: 0,
    failure: {
      code: "invalid-request",
      message: "Semantic measurement request has no positive decoded duration.",
    },
  }]);
  assert.equal(summary.failed, 1);
});

test("missing terminal persistence is held for restart, while a durable terminal cursor suppresses replay", async () => {
  const events = [requested()];
  const infrastructure = [];
  let scoreCalls = 0;
  const dependencies = {
    scan: () => [scan("restartable", events)],
    observeArtifact: exactObservation,
    score: () => {
      scoreCalls += 1;
      return { composition: "medium-shot" };
    },
    recordFailure: () => assert.fail("the scorer succeeds"),
    reportInfrastructureError: (site) => infrastructure.push(site),
  };

  const interrupted = createLtxReferenceSemanticMeasurementWorker({
    ...dependencies,
    recordSuccess: () => {
      throw new Error("receipt writer unavailable after scoring");
    },
  });
  const first = await interrupted.runOnce();
  assert.equal(first.held, 1);
  assert.equal(first.succeeded, 0);
  assert.deepEqual(infrastructure, ["record-success"]);

  const resumed = createLtxReferenceSemanticMeasurementWorker({
    ...dependencies,
    recordSuccess: () => {
      events.push(cursor(
        LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
        11,
        "present",
      ));
    },
  });
  const second = await resumed.runOnce();
  assert.equal(second.succeeded, 1);

  const afterTerminal = createLtxReferenceSemanticMeasurementWorker({
    ...dependencies,
    recordSuccess: () => assert.fail("terminal work must not replay"),
  });
  const third = await afterTerminal.runOnce();
  assert.equal(third.eligible, 0);
  assert.equal(third.skipped, 1);
  assert.equal(scoreCalls, 2);
});

test("concurrent wakeups share one process-local pass and one claim", async () => {
  let scanCalls = 0;
  let scoreCalls = 0;
  let releaseScore;
  const scoreGate = new Promise((resolve) => { releaseScore = resolve; });
  const worker = createLtxReferenceSemanticMeasurementWorker({
    scan: () => {
      scanCalls += 1;
      const duplicate = scan("single-claim", [requested()]);
      return [duplicate, duplicate];
    },
    observeArtifact: exactObservation,
    score: async () => {
      scoreCalls += 1;
      await scoreGate;
      return { identity: 0.8 };
    },
    recordSuccess: () => {},
    recordFailure: () => assert.fail("the scorer succeeds"),
  });

  const first = worker.runOnce();
  const second = worker.runOnce();
  await Promise.resolve();
  releaseScore();
  const [firstSummary, secondSummary] = await Promise.all([first, second]);

  assert.deepEqual(secondSummary, firstSummary);
  assert.equal(scanCalls, 1);
  assert.equal(scoreCalls, 1);
  assert.equal(firstSummary.claimed, 1);
  assert.equal(firstSummary.skipped, 1);
});

test("the shared semantic terminal cursor is restart authority for every outcome", async () => {
  const worker = createLtxReferenceSemanticMeasurementWorker({
    scan: () => [scan("failed-terminal", [
      requested(),
      cursor(LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY, 11, "present"),
    ])],
    observeArtifact: () => assert.fail("terminal work must not be observed"),
    score: () => assert.fail("terminal work must not be scored"),
    recordSuccess: () => assert.fail("terminal work must not succeed again"),
    recordFailure: () => assert.fail("terminal work must not fail again"),
  });

  const summary = await worker.runOnce();
  assert.equal(summary.eligible, 0);
  assert.equal(summary.skipped, 1);
});
