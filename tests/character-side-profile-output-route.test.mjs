import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  createCharacterSideProfileOutputCandidate,
} from "@/lib/projects/character-side-profile-output-candidate";
import {
  CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS,
  characterSideProfileHumanReviewInput,
} from "@/lib/projects/character-side-profile-review-contract";
import {
  CharacterSideProfileHumanReviewIntegrityError,
} from "@/lib/projects/character-side-profile-review";
import {
  createCharacterSideProfileOutputRouteHandlers,
  projectCharacterSideProfileRunOutput,
  readCharacterSideProfileRunOutputMedia,
} from "@/lib/projects/character-side-profile-output-route-server";

const CHARACTER_ID = "route-side-actor";
const CANDIDATE_ID = "11111111-1111-4111-8111-111111111111";
const ACCEPTANCE_ID = "22222222-2222-4222-8222-222222222222";
const RUN_ID = "33333333-3333-4333-8333-333333333333";
const CANDIDATE_SHA256 = "a".repeat(64);
const ACCEPTANCE_SHA256 = "b".repeat(64);
const OUTPUT_RECEIPT_EVENT_ID = "c".repeat(64);
const OUTPUT_SHA256 = "d".repeat(64);
const OUTPUT_BYTES = new TextEncoder().encode("exact route output bytes");

const outputCandidate = createCharacterSideProfileOutputCandidate({
  runId: RUN_ID,
  characterId: CHARACTER_ID,
  candidateId: CANDIDATE_ID,
  candidateSha256: CANDIDATE_SHA256,
  acceptanceId: ACCEPTANCE_ID,
  acceptanceSha256: ACCEPTANCE_SHA256,
  outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
  artifact: {
    sha256: OUTPUT_SHA256,
    byteLength: OUTPUT_BYTES.byteLength,
    ref: {
      filename: "private-side-output.png",
      subfolder: "private/internal/path",
      type: "output",
    },
  },
  settledAt: "2026-07-14T14:02:00.000Z",
});

const answers = Object.freeze(Object.fromEntries(
  CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS.map(({ id }) => [id, "yes"]),
));

const reviewInput = characterSideProfileHumanReviewInput({
  characterId: CHARACTER_ID,
  candidateId: CANDIDATE_ID,
  runId: RUN_ID,
  outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
  outputSha256: OUTPUT_SHA256,
  humanAttestation: true,
  reviewerId: "route-producer",
  answers,
  note: null,
});

const reviewEvidence = Object.freeze({
  version: 1,
  eventId: "e".repeat(64),
  eventKey: `human-verdict:character-side-profile-v1:${CANDIDATE_ID}:${RUN_ID}`,
  payloadSha256: "f".repeat(64),
  recordedAt: "2026-07-14T14:03:00.000Z",
  characterId: CHARACTER_ID,
  candidateId: CANDIDATE_ID,
  candidateSha256: CANDIDATE_SHA256,
  acceptanceId: ACCEPTANCE_ID,
  acceptanceSha256: ACCEPTANCE_SHA256,
  runId: RUN_ID,
  outputCandidateSha256: outputCandidate.outputCandidateSha256,
  outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
  outputSha256: OUTPUT_SHA256,
  outputByteLength: OUTPUT_BYTES.byteLength,
  reviewerId: "route-producer",
  answers,
  verdict: "pass",
  disposition: "approved",
  note: null,
});

function context(overrides = {}) {
  return {
    params: Promise.resolve({
        targetView: "side",
      id: CHARACTER_ID,
      candidateId: CANDIDATE_ID,
      runId: RUN_ID,
      ...overrides,
    }),
  };
}

function outputContext(overrides = {}) {
  return {
    params: Promise.resolve({
        targetView: "side",
      id: CHARACTER_ID,
      candidateId: CANDIDATE_ID,
      runId: RUN_ID,
      contentSha: OUTPUT_SHA256,
      ...overrides,
    }),
  };
}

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

test("Run projection exposes only content-addressed output and current review state", () => {
  const pending = projectCharacterSideProfileRunOutput(
    CHARACTER_ID,
    CANDIDATE_ID,
    RUN_ID,
    dependencies(),
  );
  assert.equal(pending.status, "awaiting-human-review");
  assert.equal(pending.review, null);
  assert.equal(pending.outputReceipt.sha256, OUTPUT_SHA256);
  assert.equal(
    pending.output.href,
    `/api/characters/${CHARACTER_ID}/references/side/candidates/${CANDIDATE_ID}/runs/${RUN_ID}/output/${OUTPUT_SHA256}`,
  );
  assert.equal(pending.humanReviewProtocol.questions.length, 7);
  assert.deepEqual(pending.humanReviewProtocol.responses, ["yes", "no", "unable"]);
  const serialized = JSON.stringify(pending);
  assert.doesNotMatch(serialized, /private-side-output|private\/internal\/path/);
  assert.equal("ref" in pending.output, false);
  assert.equal("locator" in pending.outputReceipt, false);

  const reviewed = projectCharacterSideProfileRunOutput(
    CHARACTER_ID,
    CANDIDATE_ID,
    RUN_ID,
    dependencies({ readReview: () => reviewEvidence }),
  );
  assert.equal(reviewed.status, "reviewed");
  assert.deepEqual(reviewed.review, reviewEvidence);
});

test("output reader resolves only the server-owned ref after exact path digest binding", async () => {
  const reads = [];
  const deps = dependencies({
    readReview: (runId) => {
      assert.equal(runId, RUN_ID);
      return null;
    },
    readArtifact: async (ref, identity) => {
      reads.push({ ref, identity });
      return {
        bytes: OUTPUT_BYTES,
        byteLength: OUTPUT_BYTES.byteLength,
        sha256: OUTPUT_SHA256,
      };
    },
  });
  const media = await readCharacterSideProfileRunOutputMedia(
    CHARACTER_ID,
    CANDIDATE_ID,
    RUN_ID,
    OUTPUT_SHA256,
    deps,
  );
  assert.equal(media.contentType, "image/png");
  assert.deepEqual(Buffer.from(media.bytes), Buffer.from(OUTPUT_BYTES));
  assert.deepEqual(reads, [{
    ref: outputCandidate.artifact.ref,
    identity: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTES.byteLength,
    },
  }]);

  await assert.rejects(
    readCharacterSideProfileRunOutputMedia(
      CHARACTER_ID,
      CANDIDATE_ID,
      RUN_ID,
      "9".repeat(64),
      deps,
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
  assert.equal(reads.length, 1, "a foreign digest must never reach filesystem IO");
});

test("GET handlers await Promise params, return no-store responses, and fail closed", async () => {
  const handlers = createCharacterSideProfileOutputRouteHandlers(dependencies());
  const projected = await handlers.PROJECT(
    new Request("http://localhost/run"),
    context(),
  );
  assert.equal(projected.status, 200);
  assert.equal(projected.headers.get("cache-control"), "no-store");
  assert.equal((await projected.json()).status, "awaiting-human-review");

  const output = await handlers.OUTPUT(
    new Request("http://localhost/output"),
    outputContext(),
  );
  assert.equal(output.status, 200);
  assert.equal(output.headers.get("cache-control"), "no-store");
  assert.equal(output.headers.get("content-type"), "image/png");
  assert.equal(output.headers.get("x-content-sha256"), OUTPUT_SHA256);
  assert.equal(output.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await output.arrayBuffer()), Buffer.from(OUTPUT_BYTES));

  for (const invalidContext of [
    context({ id: "foreign-character" }),
    context({ candidateId: randomUUID() }),
    context({ runId: randomUUID() }),
  ]) {
    const missing = await handlers.PROJECT(
      new Request("http://localhost/run"),
      invalidContext,
    );
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), {
      error: "Character Side Run output was not found.",
      code: "not-found",
    });
  }

  const stale = createCharacterSideProfileOutputRouteHandlers(dependencies({
    readArtifact: async () => {
      throw new Error("secret /absolute/output/path");
    },
  }));
  const drift = await stale.OUTPUT(
    new Request("http://localhost/output"),
    outputContext(),
  );
  assert.equal(drift.status, 409);
  const driftBody = await drift.json();
  assert.equal(driftBody.code, "artifact-drift");
  assert.doesNotMatch(JSON.stringify(driftBody), /absolute/);
});

test("POST review accepts only the exact seven-answer command and path identity", async () => {
  const calls = [];
  let currentReview = null;
  const handlers = createCharacterSideProfileOutputRouteHandlers(dependencies({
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
  const accepted = await handlers.REVIEW(
    new Request("http://localhost/review", {
      method: "POST",
      body: JSON.stringify(reviewInput),
    }),
    context(),
  );
  assert.equal(accepted.status, 201);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  const acceptedBody = await accepted.json();
  assert.equal(acceptedBody.result.inserted, true);
  assert.equal(acceptedBody.projection.status, "reviewed");
  assert.deepEqual(calls, [reviewInput]);

  for (const body of [
    "",
    "{",
    "null",
    JSON.stringify({ ...reviewInput, prompt: "smuggled prompt" }),
    JSON.stringify({ ...reviewInput, outputRef: outputCandidate.artifact.ref }),
    JSON.stringify({ ...reviewInput, humanAttestation: false }),
    JSON.stringify({ ...reviewInput, verdict: "partial" }),
    JSON.stringify({
      ...reviewInput,
      answers: {
        ...reviewInput.answers,
        [CHARACTER_SIDE_PROFILE_REVIEW_QUESTIONS[0].id]: undefined,
      },
    }),
  ]) {
    const before = calls.length;
    const response = await handlers.REVIEW(
      new Request("http://localhost/review", { method: "POST", body }),
      context(),
    );
    assert.equal(response.status, 400, body);
    assert.equal(calls.length, before);
  }

  for (const mismatch of [
    context({ id: "foreign-character" }),
    context({ candidateId: randomUUID() }),
    context({ runId: randomUUID() }),
  ]) {
    const before = calls.length;
    const response = await handlers.REVIEW(
      new Request("http://localhost/review", {
        method: "POST",
        body: JSON.stringify(reviewInput),
      }),
      mismatch,
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "path-mismatch");
    assert.equal(calls.length, before);
  }
});

test("receipt-integrity failures are structured and disclose no internal cause", async () => {
  const handlers = createCharacterSideProfileOutputRouteHandlers(dependencies({
    readReview: () => {
      throw new CharacterSideProfileHumanReviewIntegrityError(
        "internal receipt detail /home/private/output.png",
      );
    },
  }));
  const response = await handlers.PROJECT(
    new Request("http://localhost/run"),
    context(),
  );
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, "evidence-invalid");
  assert.doesNotMatch(JSON.stringify(body), /home\/private|output\.png/);
});

test("Next route modules delegate GET/POST with dynamic Node runtime", async () => {
  const [projectionRoute, outputRoute, reviewRoute] = await Promise.all([
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/route"),
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/output/[contentSha]/route"),
    import("@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/review/route"),
  ]);
  assert.equal(typeof projectionRoute.GET, "function");
  assert.equal(typeof outputRoute.GET, "function");
  assert.equal(typeof reviewRoute.POST, "function");
  for (const route of [projectionRoute, outputRoute, reviewRoute]) {
    assert.equal(route.dynamic, "force-dynamic");
    assert.equal(route.runtime, "nodejs");
  }
});

const source = (relativePath) => readFile(
  new URL(`../${relativePath}`, import.meta.url),
  "utf8",
);

test("output/review routes statically exclude render, adoption, and Character mutation authority", async () => {
  const files = await Promise.all([
    source("lib/projects/character-side-profile-run-output.ts"),
    source("lib/projects/character-side-profile-output-route-server.ts"),
    source("app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/route.ts"),
    source("app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/output/[contentSha]/route.ts"),
    source("app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/review/route.ts"),
  ]);
  const combined = files.join("\n");
  assert.doesNotMatch(combined, /character-store/);
  assert.doesNotMatch(combined, /character-side-profile-adoption/);
  assert.doesNotMatch(combined, /workflow-package-job-server|gpu-job-store/);
  assert.doesNotMatch(combined, /model-residency|prepareEngine|queuePrompt/);
  assert.doesNotMatch(combined, /replaceManagedCharacterReference/);
  assert.doesNotMatch(combined, /selectCharacterSourceArtifact/);
  const clientContract = files[0];
  assert.doesNotMatch(clientContract, /server-only|node:|sqlite|local-artifact/);
  assert.doesNotMatch(
    clientContract,
    /\b(?:filename|subfolder|ComfyRef|locator)\s*[?:]/,
  );
});
