import test from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { register, syncBuiltinESMExports } from "node:module";
import { createRenderStageJob, getJob } from "@/lib/projects/gpu-job-store";
import { getWorkflowCatalog } from "@/lib/comfy/workflow-catalog";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const { POST: servicePOST } = await import("../app/api/system/service/route.ts");
const { POST: queuePOST } = await import("../app/api/queue/route.ts");
const { POST: publicationPOST } = await import("../app/api/workflows/[id]/publication/route.ts");

const request = (path, body) => new Request(`http://cockpit.invalid${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("System service route dispatches exact service commands and reports process refusal without running a process", async (t) => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const calls = [];
  const original = childProcess.execFile;
  childProcess.execFile = (command, args, _options, callback) => {
    calls.push({ command, args });
    callback(new Error("fixture process refusal"), "", "fixture service refused");
    return {};
  };
  syncBuiltinESMExports();
  try {
    for (const action of ["start", "restart", "stop"]) {
      const response = await servicePOST(request("/api/system/service", { id: "brain", action }));
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { ok: false, output: "fixture service refused" });
      const call = calls.at(-1);
      assert.equal(call.command, "bash");
      assert.ok(call.args[0].endsWith("/brain/brain-server.sh"));
      assert.equal(call.args[1], `--${action}`);
    }
    assert.equal(calls.length, 3);
    for (const body of [{ id: "unknown", action: "start" }, { id: "brain", action: "delete" }]) {
      assert.equal((await servicePOST(request("/api/system/service", body))).status, 400);
    }
    assert.equal(calls.length, 3, "invalid requests cannot reach a control script");
  } finally {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  }
});

test("Queue route records a stop only for the selected sandbox Run and rejects an unidentified stop", async (t) => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("a ledger-only stop must not contact ComfyUI"));
  const wanted = createRenderStageJob({ projectId: "fixture-project", shotId: "fixture-shot", stage: "keyframe" });
  const other = createRenderStageJob({ projectId: "other-project", shotId: "other-shot", stage: "keyframe" });
  const stopped = await queuePOST(request("/api/queue", { action: "kill", jobId: wanted.id }));
  assert.equal(stopped.status, 200);
  assert.deepEqual(await stopped.json(), { killed: true });
  assert.equal(getJob(wanted.id).stopRequested, true);
  assert.equal(getJob(other.id).stopRequested, false);
  assert.equal((await queuePOST(request("/api/queue", { action: "kill" }))).status, 400);
});

test("Queue sweep route preserves its skipped result when ComfyUI state cannot be read", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(String(url).endsWith("/queue"));
    assert.ok(!init?.method || init.method === "GET");
    return Response.json({ error: "fixture transport unavailable" }, { status: 503 });
  });
  const response = await queuePOST(request("/api/queue", { action: "sweep" }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.released, []);
  assert.match(body.skipped, /could not be verified/);
});

test("Workflow publication route refuses an API artifact without copying or rendering it", async (t) => {
  t.mock.method(globalThis, "fetch", async () => assert.fail("publication refusal is local and never renders"));
  const catalog = await getWorkflowCatalog();
  const artifact = catalog.artifacts.find((entry) => entry.id === "z-image-turbo");
  assert.ok(artifact);
  const response = await publicationPOST(request("/api/workflows/z-image-turbo/publication", { action: "publish", expectedRevisionId: artifact.revisionId }), { params: Promise.resolve({ id: artifact.id }) });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /publication target|Visual/);
});
