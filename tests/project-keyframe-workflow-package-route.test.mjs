import { test } from "node:test";
import assert from "node:assert/strict";

import { createProjectKeyframeWorkflowPackageRouteHandlers } from "@/lib/projects/project-keyframe-workflow-package-route-server";
import { ProjectKeyframeWorkflowPackageAdmissionError } from "@/lib/projects/project-keyframe-workflow-package-server";
import { mkShot, ref } from "./helpers.mjs";

const PROJECT_ID = "route-project";
const SHOT_ID = "route-shot";
const RUN_ID = "route-run";

function projection(overrides = {}) {
  const shot = {
    ...mkShot({
      id: SHOT_ID,
      status: "completed",
      stage: "keyframe_ready",
      keyframe: ref("route-keyframe.png", "keyframes/route"),
      includeCharacter: false,
    }),
    promptId: null,
    keyframeRunId: RUN_ID,
  };
  return {
    phase: "completed",
    projectId: PROJECT_ID,
    shot,
    run: null,
    runId: RUN_ID,
    latestAttempt: {
      runId: RUN_ID,
      status: "succeeded",
      receiptPath: `/runs/${RUN_ID}`,
      createdAt: "2026-07-14T00:00:00.000Z",
      finishedAt: "2026-07-14T00:01:00.000Z",
      error: null,
    },
    error: null,
    ...overrides,
  };
}

function context() {
  return { params: Promise.resolve({ projectId: PROJECT_ID, shotId: SHOT_ID }) };
}

test("POST accepts only empty intent and preserves nullable completed replay cursor", async () => {
  const calls = [];
  const handlers = createProjectKeyframeWorkflowPackageRouteHandlers({
    admit: async (input) => {
      calls.push(input);
      return projection();
    },
  });

  for (const body of ["", "{}", " \n\t "]) {
    const response = await handlers.POST(
      new Request("http://localhost/keyframe/render", { method: "POST", body }),
      context(),
    );
    assert.equal(response.status, 202, JSON.stringify(body));
    const json = await response.json();
    assert.equal(json.runId, RUN_ID);
    assert.equal(json.promptId, null);
    assert.equal(json.phase, "completed");
  }
  assert.deepEqual(calls, [
    { projectId: PROJECT_ID, shotId: SHOT_ID },
    { projectId: PROJECT_ID, shotId: SHOT_ID },
    { projectId: PROJECT_ID, shotId: SHOT_ID },
  ]);
});

test("POST rejects malformed or nonempty commands before admission", async () => {
  let admitted = 0;
  const handlers = createProjectKeyframeWorkflowPackageRouteHandlers({
    admit: async () => {
      admitted += 1;
      return projection();
    },
  });
  for (const body of ["null", "[]", '{"seed":2}', '{"prompt":"rewrite"}', "{"]) {
    const response = await handlers.POST(
      new Request("http://localhost/keyframe/render", { method: "POST", body }),
      context(),
    );
    assert.equal(response.status, 400, body);
    assert.equal(typeof (await response.json()).error, "string");
  }
  assert.equal(admitted, 0);
});

test("POST exposes a durable failed-attempt receipt cursor", async () => {
  const handlers = createProjectKeyframeWorkflowPackageRouteHandlers({
    admit: async () => {
      throw new ProjectKeyframeWorkflowPackageAdmissionError({
        code: "source-conflict",
        message: "The source changed during admission.",
        status: 409,
        runId: RUN_ID,
      });
    },
  });
  const response = await handlers.POST(
    new Request("http://localhost/keyframe/render", { method: "POST", body: "{}" }),
    context(),
  );
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    runId: RUN_ID,
    receiptPath: `/runs/${RUN_ID}`,
    error: "The source changed during admission.",
  });
});

test("GET awaits dynamic params and projects without advancing work", async () => {
  const calls = [];
  const current = projection();
  const handlers = createProjectKeyframeWorkflowPackageRouteHandlers({
    project: async (projectId, shotId) => {
      calls.push({ projectId, shotId });
      return current;
    },
  });
  const response = await handlers.GET(
    new Request("http://localhost/keyframe/render"),
    context(),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), JSON.parse(JSON.stringify(current)));
  assert.deepEqual(calls, [{ projectId: PROJECT_ID, shotId: SHOT_ID }]);

  const missing = createProjectKeyframeWorkflowPackageRouteHandlers({
    project: async () => null,
  });
  const notFound = await missing.GET(
    new Request("http://localhost/keyframe/render"),
    context(),
  );
  assert.equal(notFound.status, 404);
});
