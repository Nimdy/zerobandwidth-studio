import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createCharacterHeadshotOutputCandidate,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_HEADSHOT_REVIEW_QUESTIONS,
  characterHeadshotHumanReviewInput,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  createCharacterHeadshotOutputRouteHandlers,
  projectCharacterHeadshotRunOutput,
  readCharacterHeadshotRunOutputMedia,
} from "@/lib/projects/character-headshot-output-route-server";

const CHARACTER_ID = "headshot-output-character";
const CANDIDATE_ID = "11111111-1111-4111-8111-111111111111";
const ACCEPTANCE_ID = "22222222-2222-4222-8222-222222222222";
const RUN_ID = "33333333-3333-4333-8333-333333333333";
const OUTPUT_SHA256 = "d".repeat(64);
const OUTPUT_BYTES = new TextEncoder().encode("exact Headshot output bytes");
const ANSWERS = Object.freeze(Object.fromEntries(
  CHARACTER_HEADSHOT_REVIEW_QUESTIONS.map(({ id }) => [id, "yes"]),
));

const outputCandidate = createCharacterHeadshotOutputCandidate({
  runId: RUN_ID,
  characterId: CHARACTER_ID,
  candidateId: CANDIDATE_ID,
  candidateSha256: "a".repeat(64),
  acceptanceId: ACCEPTANCE_ID,
  acceptanceSha256: "b".repeat(64),
  outputReceiptEventId: "c".repeat(64),
  artifact: {
    sha256: OUTPUT_SHA256,
    byteLength: OUTPUT_BYTES.byteLength,
    ref: {
      filename: "private-headshot-output.webp",
      subfolder: "private/internal/headshot",
      type: "output",
    },
  },
  settledAt: "2026-07-15T01:30:00.000Z",
});

const reviewInput = characterHeadshotHumanReviewInput({
  characterId: CHARACTER_ID,
  candidateId: CANDIDATE_ID,
  runId: RUN_ID,
  outputReceiptEventId: outputCandidate.outputReceiptEventId,
  outputSha256: OUTPUT_SHA256,
  humanAttestation: true,
  reviewerId: "headshot-route-producer",
  answers: ANSWERS,
  note: null,
});

const reviewEvidence = Object.freeze({
  version: 1,
  eventId: "e".repeat(64),
  eventKey:
    `human-verdict:character-headshot-v1:${CANDIDATE_ID}:${RUN_ID}`,
  payloadSha256: "f".repeat(64),
  recordedAt: "2026-07-15T01:31:00.000Z",
  characterId: CHARACTER_ID,
  candidateId: CANDIDATE_ID,
  candidateSha256: outputCandidate.candidateSha256,
  acceptanceId: ACCEPTANCE_ID,
  acceptanceSha256: outputCandidate.acceptanceSha256,
  runId: RUN_ID,
  outputCandidateSha256: outputCandidate.outputCandidateSha256,
  outputReceiptEventId: outputCandidate.outputReceiptEventId,
  outputSha256: OUTPUT_SHA256,
  outputByteLength: OUTPUT_BYTES.byteLength,
  reviewerId: "headshot-route-producer",
  answers: ANSWERS,
  verdict: "pass",
  disposition: "approved",
  note: null,
});

function dependencies(overrides = {}) {
  return {
    readOutputCandidate: (runId) =>
      runId === RUN_ID ? outputCandidate : null,
    readReview: () => null,
    recordReview: async () => ({
      eventId: reviewEvidence.eventId,
      eventKey: reviewEvidence.eventKey,
      inserted: true,
      outputSha256: OUTPUT_SHA256,
      verdict: "pass",
      disposition: "approved",
    }),
    readArtifact: async () => ({
      bytes: OUTPUT_BYTES,
      byteLength: OUTPUT_BYTES.byteLength,
      sha256: OUTPUT_SHA256,
    }),
    ...overrides,
  };
}

test("Headshot status projection exposes receipt identity without local locator", () => {
  const projection = projectCharacterHeadshotRunOutput(
    CHARACTER_ID,
    CANDIDATE_ID,
    RUN_ID,
    dependencies(),
  );
  assert.equal(projection.targetView, "headshot");
  assert.equal(projection.status, "awaiting-human-review");
  assert.equal(projection.review, null);
  assert.equal(projection.outputReceipt.sha256, OUTPUT_SHA256);
  assert.equal(
    projection.output.href,
    `/api/characters/${CHARACTER_ID}/references/headshot/candidates/${CANDIDATE_ID}/runs/${RUN_ID}/output/${OUTPUT_SHA256}`,
  );
  assert.equal(projection.humanReviewProtocol.questions.length, 6);
  const serialized = JSON.stringify(projection);
  assert.doesNotMatch(serialized, /private-headshot-output|private\/internal/);
  assert.equal("ref" in projection.output, false);
  assert.equal("locator" in projection.outputReceipt, false);
});

test("Headshot output media is exact-digest bound and rehashed server-side", async () => {
  const reads = [];
  const media = await readCharacterHeadshotRunOutputMedia(
    CHARACTER_ID,
    CANDIDATE_ID,
    RUN_ID,
    OUTPUT_SHA256,
    dependencies({
      readArtifact: async (ref, identity) => {
        reads.push({ ref, identity });
        return {
          bytes: OUTPUT_BYTES,
          byteLength: OUTPUT_BYTES.byteLength,
          sha256: OUTPUT_SHA256,
        };
      },
    }),
  );
  assert.equal(media.contentType, "image/webp");
  assert.deepEqual(Buffer.from(media.bytes), Buffer.from(OUTPUT_BYTES));
  assert.deepEqual(reads, [{
    ref: outputCandidate.artifact.ref,
    identity: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTES.byteLength,
    },
  }]);

  await assert.rejects(
    readCharacterHeadshotRunOutputMedia(
      CHARACTER_ID,
      CANDIDATE_ID,
      RUN_ID,
      "9".repeat(64),
      dependencies(),
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
});

test("Headshot GET handlers await params, are no-store, and fail closed", async () => {
  const handlers = createCharacterHeadshotOutputRouteHandlers(dependencies());
  const context = {
    params: Promise.resolve({
        targetView: "headshot",
      id: CHARACTER_ID,
      candidateId: CANDIDATE_ID,
      runId: RUN_ID,
    }),
  };
  const projection = await handlers.PROJECT(
    new Request("http://localhost/headshot/run"),
    context,
  );
  assert.equal(projection.status, 200);
  assert.equal(projection.headers.get("cache-control"), "no-store");

  const output = await handlers.OUTPUT(
    new Request("http://localhost/headshot/output"),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: CHARACTER_ID,
        candidateId: CANDIDATE_ID,
        runId: RUN_ID,
        contentSha: OUTPUT_SHA256,
      }),
    },
  );
  assert.equal(output.status, 200);
  assert.equal(output.headers.get("x-content-sha256"), OUTPUT_SHA256);
  assert.equal(output.headers.get("x-content-type-options"), "nosniff");

  const missing = await handlers.PROJECT(
    new Request("http://localhost/headshot/run"),
    {
      params: Promise.resolve({
        targetView: "headshot",
        id: CHARACTER_ID,
        candidateId: randomUUID(),
        runId: RUN_ID,
      }),
    },
  );
  assert.equal(missing.status, 404);
  assert.deepEqual(await missing.json(), {
    error: "Character Headshot Run output was not found.",
    code: "not-found",
  });
});

test("Headshot POST records only an exact path-bound Human Review command", async () => {
  const calls = [];
  let currentReview = null;
  const handlers = createCharacterHeadshotOutputRouteHandlers(dependencies({
    readReview: () => currentReview,
    recordReview: async (input) => {
      calls.push(input);
      currentReview = reviewEvidence;
      return {
        eventId: reviewEvidence.eventId,
        eventKey: reviewEvidence.eventKey,
        inserted: true,
        outputSha256: OUTPUT_SHA256,
        verdict: "pass",
        disposition: "approved",
      };
    },
  }));
  const context = {
    params: Promise.resolve({
        targetView: "headshot",
      id: CHARACTER_ID,
      candidateId: CANDIDATE_ID,
      runId: RUN_ID,
    }),
  };
  const response = await handlers.REVIEW(
    new Request("http://localhost/headshot/review", {
      method: "POST",
      body: JSON.stringify(reviewInput),
    }),
    context,
  );
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.result.verdict, "pass");
  assert.equal(body.projection.status, "reviewed");
  assert.deepEqual(calls, [reviewInput]);

  for (const [value, params] of [
    [{ ...reviewInput, prompt: "hidden rewrite" }, context.params],
    [reviewInput, Promise.resolve({
      id: CHARACTER_ID,
      candidateId: randomUUID(),
      runId: RUN_ID,
    })],
  ]) {
    const before = calls.length;
    const rejected = await handlers.REVIEW(
      new Request("http://localhost/headshot/review", {
        method: "POST",
        body: JSON.stringify(value),
      }),
      { params },
    );
    assert.equal(rejected.status, 400);
    assert.equal(calls.length, before);
  }
});

test("Headshot exposes dynamic Node status/output plus separate review/adopt actions", async () => {
  const [statusRoute, outputRoute, reviewRoute, adoptRoute] = await Promise.all([
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/route"),
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/output/[contentSha]/route"),
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/review/route"),
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/adopt/route"),
  ]);
  for (const route of [statusRoute, outputRoute]) {
    assert.equal(typeof route.GET, "function");
    assert.equal(route.dynamic, "force-dynamic");
    assert.equal(route.runtime, "nodejs");
    assert.equal("POST" in route, false);
  }
  for (const route of [reviewRoute, adoptRoute]) {
    assert.equal(typeof route.POST, "function");
    assert.equal(route.dynamic, "force-dynamic");
    assert.equal(route.runtime, "nodejs");
    assert.equal("GET" in route, false);
  }
});
