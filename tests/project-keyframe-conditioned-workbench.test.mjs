import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  parseProjectKeyframeConditionedAdoptionCommand,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";
import {
  PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
} from "@/lib/projects/project-keyframe-conditioned-review-contract";

const source = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

const PROJECT_ID = "conditioned-ui-project";
const SHOT_ID = "conditioned-ui-shot";
const RUN_ID = "923e4567-e89b-42d3-a456-426614174000";

function answers(response = "yes") {
  return Object.fromEntries(
    PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.map(({ id }) => [id, response]),
  );
}

function outputProjection({ reviewed = true, adopted = false } = {}) {
  return {
    version: 1,
    status: adopted ? "adopted" : reviewed ? "reviewed" : "awaiting-human-review",
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
    sourceSha256: "1".repeat(64),
    outputCandidateSha256: "2".repeat(64),
    source: {
      href: "/api/frozen-source",
      artifactSha256: "3".repeat(64),
      byteLength: 101_001,
      characterId: "actor",
      characterName: "Actor",
    },
    outputReceipt: {
      eventId: "4".repeat(64),
      sha256: "5".repeat(64),
      byteLength: 202_002,
      mediaKind: "image",
    },
    output: {
      href: "/api/receipt-bound-output",
      contentSha256: "5".repeat(64),
    },
    receiptHref: `/runs/${RUN_ID}`,
    humanReviewProtocol: {
      version: 1,
      responses: ["yes", "no", "unable"],
      questions: PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS,
      deterministicRule: {
        pass: "all answers are yes",
        fail: "at least one answer is no",
        partial: "no answer is no and at least one answer is unable",
      },
    },
    review: reviewed ? {
      eventId: "6".repeat(64),
      payloadSha256: "7".repeat(64),
      recordedAt: "2026-07-14T23:30:00.000Z",
      reviewerId: "producer-reviewer",
      answers: answers(),
      verdict: "pass",
      disposition: "approved",
      note: "Exact pixels reviewed.",
    } : null,
    adoption: adopted ? {
      recordSha256: "8".repeat(64),
      commandId: `project-keyframe-conditioned-adoption@sha256:${"9".repeat(64)}`,
      commandSha256: "9".repeat(64),
      adopterId: "producer-adopter",
      adoptedAt: "2026-07-14T23:31:00.000Z",
    } : null,
  };
}

test("conditioned browser review and adoption helpers submit separate exact byte-bound commands", async () => {
  const {
    adoptProjectKeyframeConditionedRun,
    getProjectKeyframeConditionedRunOutput,
    reviewProjectKeyframeConditionedRun,
  } = await import("@/lib/api-client");
  const unreviewed = outputProjection({ reviewed: false });
  const reviewed = outputProjection();
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), init });
    return new Response(JSON.stringify(reviewed), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await getProjectKeyframeConditionedRunOutput(PROJECT_ID, SHOT_ID, RUN_ID);
    await reviewProjectKeyframeConditionedRun({
      output: unreviewed,
      reviewerId: "producer-reviewer",
      answers: answers(),
      note: "Exact pixels reviewed.",
    });
    await adoptProjectKeyframeConditionedRun({
      output: reviewed,
      adopterId: "producer-adopter",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const base = `/api/projects/${PROJECT_ID}/shots/${SHOT_ID}/keyframe/conditioned/runs/${RUN_ID}`;
  assert.deepEqual(requests[0], {
    input: base,
    init: { cache: "no-store" },
  });

  assert.equal(requests[1].input, `${base}/review`);
  assert.equal(requests[1].init.method, "POST");
  const review = JSON.parse(requests[1].init.body);
  assert.deepEqual(Object.keys(review).sort(), [
    "answers",
    "humanAttestation",
    "note",
    "outputCandidateSha256",
    "outputReceiptEventId",
    "outputSha256",
    "projectId",
    "reviewerId",
    "runId",
    "shotId",
    "sourceSha256",
    "verdict",
  ]);
  assert.equal(review.sourceSha256, unreviewed.sourceSha256);
  assert.equal(review.outputCandidateSha256, unreviewed.outputCandidateSha256);
  assert.equal(review.outputReceiptEventId, unreviewed.outputReceipt.eventId);
  assert.equal(review.outputSha256, unreviewed.outputReceipt.sha256);
  assert.equal(review.humanAttestation, true);
  assert.deepEqual(review.answers, answers());

  assert.equal(requests[2].input, `${base}/adopt`);
  assert.equal(requests[2].init.method, "POST");
  const command = JSON.parse(requests[2].init.body);
  assert.deepEqual(
    await parseProjectKeyframeConditionedAdoptionCommand(command),
    command,
  );
  assert.equal(command.sourceSha256, reviewed.sourceSha256);
  assert.equal(command.outputCandidateSha256, reviewed.outputCandidateSha256);
  assert.equal(command.outputReceiptEventId, reviewed.outputReceipt.eventId);
  assert.equal(command.outputSha256, reviewed.outputReceipt.sha256);
  assert.equal(command.outputByteLength, reviewed.outputReceipt.byteLength);
  assert.equal(command.humanReviewEventId, reviewed.review.eventId);
  assert.equal(command.humanReviewPayloadSha256, reviewed.review.payloadSha256);
  assert.equal(command.humanAdoptionAttestation, true);
  assert.equal(command.adopterId, "producer-adopter");

  for (const body of [review, command]) {
    assert.equal("prompt" in body, false);
    assert.equal("source" in body, false);
    assert.equal("output" in body, false);
    assert.equal("ref" in body, false);
    assert.equal("href" in body, false);
    assert.equal("outputRef" in body, false);
  }
});

test("conditioned qualification helper reads state and submits only exact reviewed identities", async () => {
  const {
    getProjectKeyframeConditionedQualification,
    qualifyProjectKeyframeConditionedRun,
  } = await import("@/lib/api-client");
  const reviewed = outputProjection();
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (request, init) => {
    requests.push({ input: String(request), init });
    return new Response(JSON.stringify({
      version: 1,
      runId: RUN_ID,
      recipe: { id: "project-keyframe-character-qwen", version: "1" },
      projectionId: `workflow-package-run-qualification@sha256:${"a".repeat(64)}`,
      resolution: {
        kind: "proven",
        qualificationId: `recipe-qualification@sha256:${"b".repeat(64)}`,
        qualificationSha256: "b".repeat(64),
        scopeId: "project-keyframe-character-qwen-exact-source-prompt-seed-raster",
      },
      inserted: true,
    }), { headers: { "Content-Type": "application/json" } });
  };
  try {
    await getProjectKeyframeConditionedQualification(PROJECT_ID, SHOT_ID, RUN_ID);
    await qualifyProjectKeyframeConditionedRun({
      output: reviewed,
      issuerId: "producer-issuer",
      humanQualificationAttestation: true,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const base = `/api/projects/${PROJECT_ID}/shots/${SHOT_ID}/keyframe/conditioned/runs/${RUN_ID}/qualification`;
  assert.deepEqual(requests[0], {
    input: base,
    init: { cache: "no-store" },
  });
  assert.equal(requests[1].input, base);
  assert.equal(requests[1].init.method, "POST");
  const proof = JSON.parse(requests[1].init.body);
  assert.deepEqual(Object.keys(proof).sort(), [
    "humanQualificationAttestation",
    "humanReviewEventId",
    "humanReviewPayloadSha256",
    "issuerId",
    "outputByteLength",
    "outputCandidateSha256",
    "outputReceiptEventId",
    "outputSha256",
    "projectId",
    "resourceSourceSha256",
    "runId",
    "shotId",
    "sourceArtifactSha256",
    "version",
  ]);
  assert.equal(proof.resourceSourceSha256, reviewed.sourceSha256);
  assert.equal(proof.sourceArtifactSha256, reviewed.source.artifactSha256);
  assert.equal(proof.outputCandidateSha256, reviewed.outputCandidateSha256);
  assert.equal(proof.outputReceiptEventId, reviewed.outputReceipt.eventId);
  assert.equal(proof.outputSha256, reviewed.outputReceipt.sha256);
  assert.equal(proof.outputByteLength, reviewed.outputReceipt.byteLength);
  assert.equal(proof.humanReviewEventId, reviewed.review.eventId);
  assert.equal(proof.humanReviewPayloadSha256, reviewed.review.payloadSha256);
  assert.equal(proof.humanQualificationAttestation, true);
  assert.equal(proof.issuerId, "producer-issuer");
  for (const forbidden of [
    "prompt",
    "seed",
    "width",
    "height",
    "graph",
    "modelManifest",
    "qualification",
    "source",
    "output",
    "ref",
    "href",
  ]) {
    assert.equal(forbidden in proof, false);
  }
});

test("workbench mount and polling are read-only and never auto-run, review, qualify, or adopt", () => {
  const workbench = source("components/project-keyframe-conditioned-workbench.tsx");
  const effectsStart = workbench.indexOf("useEffect(() => {");
  const effectsEnd = workbench.indexOf("const completeAnswers", effectsStart);
  assert.ok(effectsStart >= 0 && effectsEnd > effectsStart);
  const effects = workbench.slice(effectsStart, effectsEnd);

  assert.match(effects, /getRenderStatusRaw\(runId\)/);
  assert.match(effects, /getProjectKeyframeConditionedRunOutput\(/);
  assert.match(effects, /getProjectKeyframeConditionedQualification\(/);
  assert.match(effects, /status\.phase === "candidate-ready"/);
  assert.doesNotMatch(effects, /reviewProjectKeyframeConditionedRun/);
  assert.doesNotMatch(effects, /adoptProjectKeyframeConditionedRun/);
  assert.doesNotMatch(effects, /qualifyProjectKeyframeConditionedRun/);
  assert.doesNotMatch(effects, /renderProjectKeyframeConditioned|queuePrompt|prepareEngine/);
  assert.doesNotMatch(workbench, /useEffect\(async\s*\(/);
  assert.doesNotMatch(workbench, /renderProjectKeyframeConditioned|renderProjectKeyframe\(/);
});

test("qualification is an explicit attested action separate from review and adoption", () => {
  const workbench = source("components/project-keyframe-conditioned-workbench.tsx");
  const handlerStart = workbench.indexOf("async function qualifyReviewedOutput");
  const renderStart = workbench.indexOf("return (", handlerStart);
  assert.ok(handlerStart >= 0 && renderStart > handlerStart);
  const handler = workbench.slice(handlerStart, renderStart);

  assert.match(handler, /qualifyProjectKeyframeConditionedRun\(/);
  assert.match(handler, /humanQualificationAttestation: true/);
  assert.doesNotMatch(handler, /adoptProjectKeyframeConditionedRun|onAdopted/);
  assert.doesNotMatch(handler, /reviewProjectKeyframeConditionedRun/);
  assert.match(workbench, /const canQualify =[\s\S]*?resolution\.kind === "candidate"[\s\S]*?qualificationConfirmed/);
  assert.match(workbench, /Separate exact-scope qualification/);
  assert.match(workbench, /I explicitly promote only these exact reviewed bytes/);
  assert.match(workbench, /Qualify exact reviewed output/);
  assert.match(workbench, /It never adopts an[\s\S]*?or queues GPU work/);
});

test("Human Review and final adoption remain two explicit handlers and controls", () => {
  const workbench = source("components/project-keyframe-conditioned-workbench.tsx");
  const reviewStart = workbench.indexOf("async function recordReview");
  const adoptStart = workbench.indexOf("async function adoptReviewedOutput", reviewStart);
  const renderStart = workbench.indexOf("return (", adoptStart);
  assert.ok(reviewStart >= 0 && adoptStart > reviewStart && renderStart > adoptStart);
  const reviewHandler = workbench.slice(reviewStart, adoptStart);
  const adoptHandler = workbench.slice(adoptStart, renderStart);

  assert.match(reviewHandler, /reviewProjectKeyframeConditionedRun\(/);
  assert.doesNotMatch(reviewHandler, /adoptProjectKeyframeConditionedRun|onAdopted/);
  assert.match(adoptHandler, /adoptProjectKeyframeConditionedRun\(/);
  assert.match(adoptHandler, /onAdopted\(result\.shot\)/);
  assert.doesNotMatch(adoptHandler, /reviewProjectKeyframeConditionedRun/);

  assert.match(workbench, /const canReview =[\s\S]*?!output\.review/);
  assert.match(workbench, /const canAdopt =[\s\S]*?output\?\.review[\s\S]*?verdict === "pass"[\s\S]*?disposition === "approved"[\s\S]*?adoptionConfirmed/);
  assert.match(workbench, /Record immutable Human Review/);
  assert.match(workbench, /Separate final adoption/);
  assert.match(workbench, /Adopt reviewed output as Shot keyframe/);
  assert.match(workbench, /Recording this verdict never adopts the image/);
  assert.match(workbench, /This is the only destructive transition/);
});

test("workbench renders the fixed six-question protocol and exact evidence comparison", () => {
  const workbench = source("components/project-keyframe-conditioned-workbench.tsx");
  assert.equal(PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS.length, 6);
  assert.match(
    workbench,
    /PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS\.map\(\(question\) =>/,
  );
  assert.match(workbench, /Human Review · six exact questions/);
  assert.match(workbench, /Frozen Source Artifact/);
  assert.match(workbench, /Receipt-bound output Candidate/);
  assert.match(workbench, /output\.source\.artifactSha256/);
  assert.match(workbench, /output\.outputReceipt\.sha256/);
  assert.match(workbench, /output\.outputCandidateSha256/);
  assert.match(workbench, /output\.outputReceipt\.eventId/);
  for (const question of PROJECT_KEYFRAME_CONDITIONED_REVIEW_QUESTIONS) {
    assert.equal(typeof question.id, "string");
    assert.equal(typeof question.question, "string");
    assert.ok(question.question.length > 0);
  }
});

// ShotCard recovery is exercised through its real effects and review button in
// shot-card-conditioned-recovery.test.mjs: settled-only fallback, awaited exact
// output verification, stale/plain refusal, and read-only review of the Run.
