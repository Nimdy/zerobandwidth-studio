import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createProjectKeyframeConditionedQualificationRouteHandlers,
} from "@/lib/projects/project-keyframe-conditioned-qualification-route-server";
import {
  ProjectKeyframeConditionedQualificationError,
} from "@/lib/projects/project-keyframe-conditioned-qualification-server";

const PROJECT_ID = "conditioned-qualification-route-project";
const SHOT_ID = "conditioned-qualification-route-shot";
const RUN_ID = "80000000-0000-4000-8000-000000000001";

const input = Object.freeze({
  version: 1,
  projectId: PROJECT_ID,
  shotId: SHOT_ID,
  runId: RUN_ID,
  resourceSourceSha256: "1".repeat(64),
  sourceArtifactSha256: "2".repeat(64),
  outputCandidateSha256: "3".repeat(64),
  outputReceiptEventId: "4".repeat(64),
  outputSha256: "5".repeat(64),
  outputByteLength: 123_456,
  humanReviewEventId: "6".repeat(64),
  humanReviewPayloadSha256: "7".repeat(64),
  humanQualificationAttestation: true,
  issuerId: "route-test-producer",
});

function projection(kind = "candidate") {
  return {
    version: 1,
    runId: RUN_ID,
    recipe: { id: "project-keyframe-character-qwen", version: "1" },
    projectionId: `workflow-package-run-qualification@sha256:${"8".repeat(64)}`,
    resolution: kind === "proven"
      ? {
          kind: "proven",
          qualificationId: `recipe-qualification@sha256:${"9".repeat(64)}`,
          qualificationSha256: "9".repeat(64),
          scopeId: "project-keyframe-character-qwen-exact-source-prompt-seed-raster",
        }
      : {
          kind: "candidate",
          qualificationId: null,
          qualificationSha256: null,
          scopeId: null,
          reason: "record-absent",
        },
  };
}

function context(overrides = {}) {
  return {
    params: Promise.resolve({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      runId: RUN_ID,
      ...overrides,
    }),
  };
}

test("qualification route reads Candidate and explicitly issues Proven once", async () => {
  const calls = [];
  const handlers = createProjectKeyframeConditionedQualificationRouteHandlers({
    read(scope) {
      calls.push({ kind: "read", scope });
      return projection();
    },
    async issue(proof) {
      calls.push({ kind: "issue", proof });
      return { ...projection("proven"), inserted: true };
    },
  });

  const read = await handlers.GET(
    new Request("http://localhost/qualification"),
    context(),
  );
  assert.equal(read.status, 200);
  assert.equal(read.headers.get("Cache-Control"), "no-store");
  assert.equal((await read.json()).resolution.kind, "candidate");

  const issued = await handlers.POST(
    new Request("http://localhost/qualification", {
      method: "POST",
      body: JSON.stringify(input),
    }),
    context(),
  );
  assert.equal(issued.status, 201);
  assert.equal(issued.headers.get("Cache-Control"), "no-store");
  assert.equal((await issued.json()).resolution.kind, "proven");
  assert.deepEqual(calls, [
    {
      kind: "read",
      scope: { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
    },
    { kind: "issue", proof: input },
  ]);
});

test("qualification route reports an idempotent retry without another creation", async () => {
  const handlers = createProjectKeyframeConditionedQualificationRouteHandlers({
    async issue() {
      return { ...projection("proven"), inserted: false };
    },
  });
  const response = await handlers.POST(
    new Request("http://localhost/qualification", {
      method: "POST",
      body: JSON.stringify(input),
    }),
    context(),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).inserted, false);
});

test("qualification route rejects invalid JSON, hidden authority, and path drift", async () => {
  let issueCalls = 0;
  const handlers = createProjectKeyframeConditionedQualificationRouteHandlers({
    async issue() {
      issueCalls += 1;
      return { ...projection("proven"), inserted: true };
    },
  });
  const invalidJson = await handlers.POST(
    new Request("http://localhost/qualification", { method: "POST", body: "{" }),
    context(),
  );
  assert.equal(invalidJson.status, 400);
  assert.equal((await invalidJson.json()).code, "invalid-json");

  const malformed = await handlers.POST(
    new Request("http://localhost/qualification", {
      method: "POST",
      body: JSON.stringify({ ...input, hiddenAuthority: true }),
    }),
    context(),
  );
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, "malformed-proof");

  for (const override of [
    { projectId: "foreign-project" },
    { shotId: "foreign-shot" },
    { runId: "80000000-0000-4000-8000-000000000002" },
  ]) {
    const response = await handlers.POST(
      new Request("http://localhost/qualification", {
        method: "POST",
        body: JSON.stringify(input),
      }),
      context(override),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "path-mismatch");
  }
  assert.equal(issueCalls, 0);
});

test("qualification route preserves bounded service errors and hides unknown failures", async () => {
  const bounded = createProjectKeyframeConditionedQualificationRouteHandlers({
    read() {
      throw new ProjectKeyframeConditionedQualificationError({
        code: "evidence-invalid",
        status: 409,
        message: "Exact evidence drifted.",
      });
    },
  });
  const boundedResponse = await bounded.GET(
    new Request("http://localhost/qualification"),
    context(),
  );
  assert.equal(boundedResponse.status, 409);
  assert.deepEqual(await boundedResponse.json(), {
    error: "Exact evidence drifted.",
    code: "evidence-invalid",
  });

  const unknown = createProjectKeyframeConditionedQualificationRouteHandlers({
    async issue() {
      throw new Error("private failure detail");
    },
  });
  const unknownResponse = await unknown.POST(
    new Request("http://localhost/qualification", {
      method: "POST",
      body: JSON.stringify(input),
    }),
    context(),
  );
  assert.equal(unknownResponse.status, 500);
  assert.deepEqual(await unknownResponse.json(), {
    error: "Conditioned project-keyframe qualification could not be issued.",
    code: "internal-error",
  });
});

test("Next qualification route exposes only dynamic Node GET and POST handlers", async () => {
  const route = await import(
    "@/app/api/projects/[projectId]/shots/[shotId]/keyframe/conditioned/runs/[runId]/qualification/route"
  );
  assert.equal(route.dynamic, "force-dynamic");
  assert.equal(route.runtime, "nodejs");
  assert.equal(typeof route.GET, "function");
  assert.equal(typeof route.POST, "function");
  assert.equal("PUT" in route, false);
  assert.equal("PATCH" in route, false);
  assert.equal("DELETE" in route, false);
});
