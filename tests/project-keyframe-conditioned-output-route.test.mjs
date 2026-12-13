import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  createProjectKeyframeConditionedAdoptionRecord,
} from "@/lib/projects/project-keyframe-conditioned-adoption-record";
import {
  createProjectKeyframeConditionedOutputCandidate,
} from "@/lib/projects/project-keyframe-conditioned-output-candidate";
import {
  ProjectKeyframeConditionedOutputRouteServiceError,
  createProjectKeyframeConditionedOutputRouteHandlers,
  projectProjectKeyframeConditionedRunOutput,
  readProjectKeyframeConditionedRunMedia,
} from "@/lib/projects/project-keyframe-conditioned-output-route-server";
import {
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
  projectKeyframeConditionedHumanReviewInput,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";
import {
  createProjectKeyframeConditionedWorkflowPackagePayload,
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import {
  exactPromptAuthorshipEvidence,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

const PROJECT_ID = "conditioned-output-route-project";
const SHOT_ID = "conditioned-output-route-shot";
const RUN_ID = "00000000-0000-4000-8000-000000000051";
const SOURCE_ARTIFACT_SHA256 = "1".repeat(64);
const OUTPUT_SHA256 = "2".repeat(64);
const OUTPUT_RECEIPT_EVENT_ID = "3".repeat(64);
const HUMAN_REVIEW_EVENT_ID = "4".repeat(64);
const HUMAN_REVIEW_PAYLOAD_SHA256 = "5".repeat(64);
const SOURCE_BYTES = new TextEncoder().encode("exact frozen source image bytes");
const OUTPUT_BYTES = new TextEncoder().encode("exact conditioned output image bytes");
const SOURCE_REF = Object.freeze({
  filename: "private-source.jpg",
  subfolder: "character-library/private-actor",
  type: "output",
});
const OUTPUT_REF = Object.freeze({
  filename: "private-output.png",
  subfolder: `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
  type: "output",
});

const ANSWERS = Object.freeze(Object.fromEntries(
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(({ id }) => [id, "yes"]),
));

async function fixture() {
  const shot = mkShot({
    id: SHOT_ID,
    prompt: "The exact actor stands beside a rehearsal-room window.",
    includeCharacter: true,
  });
  Object.assign(shot, { seed: 43, width: 1024, height: 576 });
  const sourceArtifact = Object.freeze({
    ref: SOURCE_REF,
    artifactId: `sha256:${SOURCE_ARTIFACT_SHA256}`,
    artifactSha256: SOURCE_ARTIFACT_SHA256,
    byteLength: SOURCE_BYTES.byteLength,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T23:50:00.000Z",
  });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "private-actor",
      name: "Route Actor",
      description: "the exact frozen actor",
      image: SOURCE_REF,
      sourceArtifact,
      promptId: null,
    },
  });
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      prompt: shot.prompt,
    }),
  });
  const candidate = createProjectKeyframeConditionedOutputCandidate({
    runId: RUN_ID,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    resourceSourceSha256: payload.resource.sourceSha256,
    recipeRevision: PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    artifact: {
      sha256: OUTPUT_SHA256,
      byteLength: OUTPUT_BYTES.byteLength,
      ref: OUTPUT_REF,
    },
    settledAt: "2026-07-14T23:55:00.000Z",
  });
  const reviewInput = projectKeyframeConditionedHumanReviewInput({
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: candidate.resourceSourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    humanAttestation: true,
    reviewerId: "route-reviewer",
    answers: ANSWERS,
    note: "Exact source and output are acceptable.",
  });
  const review = Object.freeze({
    version: 1,
    eventId: HUMAN_REVIEW_EVENT_ID,
    eventKey: `human-verdict:project-keyframe-conditioned-v1:${RUN_ID}`,
    payloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    recordedAt: "2026-07-14T23:56:00.000Z",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: candidate.resourceSourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTES.byteLength,
    reviewerId: reviewInput.reviewerId,
    answers: ANSWERS,
    verdict: "pass",
    disposition: "approved",
    note: reviewInput.note,
  });
  const command = await createProjectKeyframeConditionedAdoptionCommand({
    version: 1,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: candidate.resourceSourceSha256,
    outputCandidateSha256: candidate.outputCandidateSha256,
    outputReceiptEventId: OUTPUT_RECEIPT_EVENT_ID,
    outputSha256: OUTPUT_SHA256,
    outputByteLength: OUTPUT_BYTES.byteLength,
    humanReviewEventId: HUMAN_REVIEW_EVENT_ID,
    humanReviewPayloadSha256: HUMAN_REVIEW_PAYLOAD_SHA256,
    humanAdoptionAttestation: true,
    adopterId: "route-adopter",
  });
  const adoption = createProjectKeyframeConditionedAdoptionRecord({
    command,
    candidate,
    review,
    adoptedAt: "2026-07-14T23:57:00.000Z",
  });
  const adoptedShot = Object.freeze({
    ...shot,
    keyframe: OUTPUT_REF,
    output: OUTPUT_REF,
    status: "completed",
    stage: "keyframe_ready",
  });
  return {
    project,
    shot,
    source,
    payload,
    candidate,
    reviewInput,
    review,
    command,
    adoption,
    adoptedShot,
    job: { id: RUN_ID, payload },
  };
}

function scope(overrides = {}) {
  return { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID, ...overrides };
}

function context(overrides = {}) {
  return { params: Promise.resolve(scope(overrides)) };
}

function mediaContext(overrides = {}) {
  return {
    params: Promise.resolve({
      ...scope(),
      role: "output",
      contentSha: OUTPUT_SHA256,
      ...overrides,
    }),
  };
}

function dependencies(value, overrides = {}) {
  return {
    readCandidate(candidateScope) {
      return candidateScope.projectId === PROJECT_ID
        && candidateScope.shotId === SHOT_ID
        && candidateScope.runId === RUN_ID
        ? value.candidate
        : null;
    },
    readReview: () => null,
    recordReview: async () => {
      throw new Error("Human Review was not expected.");
    },
    readAdoption: () => null,
    adopt: async () => {
      throw new Error("Adoption was not expected.");
    },
    readJob(runId) {
      return runId === RUN_ID
        ? { job: value.job, error: null }
        : { job: null, error: null };
    },
    readArtifact: async (artifactRef, identity) => {
      if (identity.sha256 === SOURCE_ARTIFACT_SHA256) {
        assert.deepEqual(artifactRef, SOURCE_REF);
        assert.equal(identity.byteLength, SOURCE_BYTES.byteLength);
        return {
          bytes: SOURCE_BYTES,
          byteLength: SOURCE_BYTES.byteLength,
          sha256: SOURCE_ARTIFACT_SHA256,
        };
      }
      assert.deepEqual(artifactRef, OUTPUT_REF);
      assert.deepEqual(identity, {
        sha256: OUTPUT_SHA256,
        byteLength: OUTPUT_BYTES.byteLength,
      });
      return {
        bytes: OUTPUT_BYTES,
        byteLength: OUTPUT_BYTES.byteLength,
        sha256: OUTPUT_SHA256,
      };
    },
    ...overrides,
  };
}

test("pure projection exposes content addresses and advances only with exact review/adoption evidence", async () => {
  const value = await fixture();
  const pending = projectProjectKeyframeConditionedRunOutput(
    scope(),
    dependencies(value),
  );
  assert.equal(pending.status, "awaiting-human-review");
  assert.equal(pending.review, null);
  assert.equal(pending.adoption, null);
  assert.equal(pending.source.artifactSha256, SOURCE_ARTIFACT_SHA256);
  assert.equal(pending.source.characterId, "private-actor");
  assert.equal(pending.source.characterName, "Route Actor");
  assert.equal(
    pending.source.href,
    `/api/projects/${PROJECT_ID}/shots/${SHOT_ID}/keyframe/conditioned/runs/${RUN_ID}/media/source/${SOURCE_ARTIFACT_SHA256}`,
  );
  assert.equal(
    pending.output.href,
    `/api/projects/${PROJECT_ID}/shots/${SHOT_ID}/keyframe/conditioned/runs/${RUN_ID}/media/output/${OUTPUT_SHA256}`,
  );
  assert.equal(pending.receiptHref, `/runs/${RUN_ID}`);
  assert.equal(pending.humanReviewProtocol.questions.length, 6);
  assert.deepEqual(pending.humanReviewProtocol.responses, ["yes", "no", "unable"]);
  const serialized = JSON.stringify(pending);
  assert.doesNotMatch(serialized, /private-output\.png|private-source\.jpg|private\/internal/);
  assert.equal("ref" in pending.output, false);

  const reviewed = projectProjectKeyframeConditionedRunOutput(
    scope(),
    dependencies(value, { readReview: () => value.review }),
  );
  assert.equal(reviewed.status, "reviewed");
  assert.equal(reviewed.review.eventId, HUMAN_REVIEW_EVENT_ID);
  assert.equal(reviewed.adoption, null);

  const adopted = projectProjectKeyframeConditionedRunOutput(
    scope(),
    dependencies(value, {
      readReview: () => value.review,
      readAdoption: () => value.adoption,
    }),
  );
  assert.equal(adopted.status, "adopted");
  assert.deepEqual(adopted.adoption, {
    recordSha256: value.adoption.recordSha256,
    commandId: value.command.commandId,
    commandSha256: value.command.commandSha256,
    adopterId: "route-adopter",
    adoptedAt: value.adoption.adoptedAt,
  });
});

test("projection rejects cross-linked review and adoption evidence", async () => {
  const value = await fixture();
  for (const overrides of [
    {
      readReview: () => ({
        ...value.review,
        outputCandidateSha256: "8".repeat(64),
      }),
    },
    {
      readReview: () => value.review,
      readAdoption: () => ({
        ...value.adoption,
        command: { ...value.adoption.command, sourceSha256: "9".repeat(64) },
      }),
    },
    {
      readReview: () => null,
      readAdoption: () => value.adoption,
    },
  ]) {
    assert.throws(
      () => projectProjectKeyframeConditionedRunOutput(
        scope(),
        dependencies(value, overrides),
      ),
      (error) => error instanceof ProjectKeyframeConditionedOutputRouteServiceError
        && error.code === "evidence-invalid"
        && error.status === 409,
    );
  }
});

test("source and output media resolve only their exact content addresses and fail on byte drift", async () => {
  const value = await fixture();
  const reads = [];
  const deps = dependencies(value, {
    readArtifact: async (artifactRef, identity) => {
      reads.push({ artifactRef, identity });
      const bytes = identity.sha256 === SOURCE_ARTIFACT_SHA256
        ? SOURCE_BYTES
        : OUTPUT_BYTES;
      return { bytes, byteLength: bytes.byteLength, sha256: identity.sha256 };
    },
  });
  const sourceMedia = await readProjectKeyframeConditionedRunMedia(
    scope(),
    "source",
    SOURCE_ARTIFACT_SHA256,
    deps,
  );
  assert.equal(sourceMedia.contentType, "image/jpeg");
  assert.deepEqual(Buffer.from(sourceMedia.bytes), Buffer.from(SOURCE_BYTES));
  const outputMedia = await readProjectKeyframeConditionedRunMedia(
    scope(),
    "output",
    OUTPUT_SHA256,
    deps,
  );
  assert.equal(outputMedia.contentType, "image/png");
  assert.deepEqual(Buffer.from(outputMedia.bytes), Buffer.from(OUTPUT_BYTES));
  assert.deepEqual(reads, [
    {
      artifactRef: SOURCE_REF,
      identity: { sha256: SOURCE_ARTIFACT_SHA256, byteLength: SOURCE_BYTES.byteLength },
    },
    {
      artifactRef: OUTPUT_REF,
      identity: { sha256: OUTPUT_SHA256, byteLength: OUTPUT_BYTES.byteLength },
    },
  ]);

  await assert.rejects(
    readProjectKeyframeConditionedRunMedia(
      scope(),
      "output",
      "7".repeat(64),
      deps,
    ),
    (error) => error.code === "not-found" && error.status === 404,
  );
  assert.equal(reads.length, 2, "foreign digest must fail before artifact IO");

  await assert.rejects(
    readProjectKeyframeConditionedRunMedia(
      scope(),
      "output",
      OUTPUT_SHA256,
      dependencies(value, {
        readArtifact: async () => {
          throw new Error("byte drift at /private/output/path");
        },
      }),
    ),
    (error) => error.code === "artifact-drift" && error.status === 409,
  );
});

test("GET handlers await path params and serve no-store, content-addressed media", async () => {
  const value = await fixture();
  const handlers = createProjectKeyframeConditionedOutputRouteHandlers(
    dependencies(value),
  );
  const projected = await handlers.PROJECT(
    new Request("http://localhost/projected"),
    context(),
  );
  assert.equal(projected.status, 200);
  assert.equal(projected.headers.get("cache-control"), "no-store");
  assert.equal((await projected.json()).status, "awaiting-human-review");

  const output = await handlers.MEDIA(
    new Request("http://localhost/output"),
    mediaContext(),
  );
  assert.equal(output.status, 200);
  assert.equal(output.headers.get("cache-control"), "no-store");
  assert.equal(output.headers.get("content-type"), "image/png");
  assert.equal(output.headers.get("x-content-sha256"), OUTPUT_SHA256);
  assert.equal(output.headers.get("etag"), `"sha256-${OUTPUT_SHA256}"`);
  assert.equal(output.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(Buffer.from(await output.arrayBuffer()), Buffer.from(OUTPUT_BYTES));

  const source = await handlers.MEDIA(
    new Request("http://localhost/source"),
    mediaContext({ role: "source", contentSha: SOURCE_ARTIFACT_SHA256 }),
  );
  assert.equal(source.status, 200);
  assert.equal(source.headers.get("content-type"), "image/jpeg");
  assert.deepEqual(Buffer.from(await source.arrayBuffer()), Buffer.from(SOURCE_BYTES));

  for (const [invalidContext, expectedCode] of [
    [context({ projectId: "foreign-project" }), "not-found"],
    [mediaContext({ role: "foreign" }), "not-found"],
    [mediaContext({ contentSha: "6".repeat(64) }), "not-found"],
  ]) {
    const response = "role" in await invalidContext.params
      || "contentSha" in await invalidContext.params
      ? await handlers.MEDIA(new Request("http://localhost/media"), invalidContext)
      : await handlers.PROJECT(new Request("http://localhost/projected"), invalidContext);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).code, expectedCode);
  }

  const drift = createProjectKeyframeConditionedOutputRouteHandlers(
    dependencies(value, {
      readArtifact: async () => {
        throw new Error("secret /private/output/path");
      },
    }),
  );
  const stale = await drift.MEDIA(
    new Request("http://localhost/output"),
    mediaContext(),
  );
  assert.equal(stale.status, 409);
  const staleBody = await stale.json();
  assert.equal(staleBody.code, "artifact-drift");
  assert.doesNotMatch(JSON.stringify(staleBody), /private|output\/path/);
});

test("review POST validates JSON/path, records review without adopting, and returns reviewed projection", async () => {
  const value = await fixture();
  const reviewCalls = [];
  let currentReview = null;
  let adoptionCalls = 0;
  const handlers = createProjectKeyframeConditionedOutputRouteHandlers(
    dependencies(value, {
      readReview: () => currentReview,
      recordReview: async (input) => {
        reviewCalls.push(input);
        currentReview = value.review;
        return { inserted: true };
      },
      readAdoption: () => null,
      adopt: async () => {
        adoptionCalls += 1;
        throw new Error("review must not adopt");
      },
    }),
  );
  const accepted = await handlers.REVIEW(
    new Request("http://localhost/review", {
      method: "POST",
      body: JSON.stringify(value.reviewInput),
    }),
    context(),
  );
  assert.equal(accepted.status, 201);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  const body = await accepted.json();
  assert.equal(body.status, "reviewed");
  assert.equal(body.adoption, null);
  assert.equal(body.review.eventId, HUMAN_REVIEW_EVENT_ID);
  assert.deepEqual(reviewCalls, [value.reviewInput]);
  assert.equal(adoptionCalls, 0);

  for (const [requestBody, expectedCode] of [
    ["{", "invalid-json"],
    [JSON.stringify({ ...value.reviewInput, outputRef: OUTPUT_REF }), "malformed-review"],
    [JSON.stringify({ ...value.reviewInput, humanAttestation: false }), "malformed-review"],
  ]) {
    const before = reviewCalls.length;
    const response = await handlers.REVIEW(
      new Request("http://localhost/review", { method: "POST", body: requestBody }),
      context(),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, expectedCode);
    assert.equal(reviewCalls.length, before);
  }
  for (const pathOverride of [
    { projectId: "foreign-project" },
    { shotId: "foreign-shot" },
    { runId: "00000000-0000-4000-8000-000000000052" },
  ]) {
    const before = reviewCalls.length;
    const response = await handlers.REVIEW(
      new Request("http://localhost/review", {
        method: "POST",
        body: JSON.stringify(value.reviewInput),
      }),
      context(pathOverride),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "path-mismatch");
    assert.equal(reviewCalls.length, before);
  }
});

test("adoption POST validates JSON/path and returns the explicit adoption result", async () => {
  const value = await fixture();
  const adoptionCalls = [];
  const handlers = createProjectKeyframeConditionedOutputRouteHandlers(
    dependencies(value, {
      readReview: () => value.review,
      readAdoption: () => value.adoption,
      adopt: async (command) => {
        adoptionCalls.push(command);
        return {
          outcome: "adopted",
          repaired: false,
          adoption: value.adoption,
          shot: value.adoptedShot,
        };
      },
    }),
  );
  const accepted = await handlers.ADOPT(
    new Request("http://localhost/adopt", {
      method: "POST",
      body: JSON.stringify(value.command),
    }),
    context(),
  );
  assert.equal(accepted.status, 201);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  assert.deepEqual(adoptionCalls, [value.command]);
  assert.deepEqual(await accepted.json(), {
    outcome: "adopted",
    repaired: false,
    adoption: {
      recordSha256: value.adoption.recordSha256,
      commandId: value.command.commandId,
      commandSha256: value.command.commandSha256,
      adopterId: "route-adopter",
      adoptedAt: value.adoption.adoptedAt,
    },
    shot: JSON.parse(JSON.stringify(value.adoptedShot)),
  });

  for (const [requestBody, expectedCode] of [
    ["{", "invalid-json"],
    [JSON.stringify({ ...value.command, outputRef: OUTPUT_REF }), "malformed-command"],
    [JSON.stringify({ ...value.command, commandSha256: "0".repeat(64) }), "malformed-command"],
  ]) {
    const before = adoptionCalls.length;
    const response = await handlers.ADOPT(
      new Request("http://localhost/adopt", { method: "POST", body: requestBody }),
      context(),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, expectedCode);
    assert.equal(adoptionCalls.length, before);
  }
  for (const pathOverride of [
    { projectId: "foreign-project" },
    { shotId: "foreign-shot" },
    { runId: "00000000-0000-4000-8000-000000000052" },
  ]) {
    const before = adoptionCalls.length;
    const response = await handlers.ADOPT(
      new Request("http://localhost/adopt", {
        method: "POST",
        body: JSON.stringify(value.command),
      }),
      context(pathOverride),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "path-mismatch");
    assert.equal(adoptionCalls.length, before);
  }
});

test("four Next route entrypoints expose only their intended Node handler", async () => {
  const [projectionRoute, mediaRoute, reviewRoute, adoptionRoute] = await Promise.all([
    import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/conditioned/runs/[runId]/route"),
    import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/conditioned/runs/[runId]/media/[role]/[contentSha]/route"),
    import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/conditioned/runs/[runId]/review/route"),
    import("@/app/api/projects/[projectId]/shots/[shotId]/keyframe/conditioned/runs/[runId]/adopt/route"),
  ]);
  assert.equal(typeof projectionRoute.GET, "function");
  assert.equal(typeof mediaRoute.GET, "function");
  assert.equal(typeof reviewRoute.POST, "function");
  assert.equal(typeof adoptionRoute.POST, "function");
  for (const route of [projectionRoute, mediaRoute, reviewRoute, adoptionRoute]) {
    assert.equal(route.dynamic, "force-dynamic");
    assert.equal(route.runtime, "nodejs");
  }
  assert.equal("POST" in projectionRoute, false);
  assert.equal("POST" in mediaRoute, false);
  assert.equal("GET" in reviewRoute, false);
  assert.equal("GET" in adoptionRoute, false);
});
