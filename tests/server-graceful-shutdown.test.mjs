import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// The routes import "next/server", which resolves under Node only with its file extension.
register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/**
 * A STOP THAT FINISHES (2026-11-07).
 *
 * Measured on a private instance of the deployed build: idle, Next exits within
 * a millisecond of SIGTERM; with one open Glass Box event stream it never exits,
 * because Next's handler waits for every open request and an event stream never
 * finishes. Under systemd that is a SIGKILL at TimeoutStopSec, every time.
 *
 * This drives the real pieces in one process: the shutdown signal as the server
 * installs it, the two never-ending streams the pages hold open, and both queues'
 * claims. A SIGTERM must end the streams and leave queued work queued; before it,
 * the same streams stay open and the same queues claim.
 */
const { installServerShutdownSignal, serverShuttingDown } = await import("@/lib/server/shutdown");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { claimNextGpuJob } = await import("@/lib/projects/gpu-job-store");
const { createPlanningJob, claimNextPlanningJob, cancelPlanningJob } = await import("@/lib/projects/planning/job-store");
const { GET: traceEvents } = await import("@/app/api/trace/events/route");
const { GET: comfyEvents } = await import("@/app/api/comfy/events/route");

const CLAIM = { workerName: "shutdown-fixture", owner: "shutdown-fixture-owner", generation: 1, leaseMs: 60_000 };
const PLANNING_SCOPE = () => ({ stages: ["shutdown-fixture-stage"], foreignFreshAfter: new Date(Date.now() - 60_000).toISOString() });

function queueGpuJob(id) {
  const stamp = new Date().toISOString();
  cockpitDb().prepare(
    "INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, payload_json, result_json, created_at, updated_at) VALUES (?, 'render-stage', 'gpu', 'queued', 'shutdown-fixture', '{}', '{}', ?, ?)",
  ).run(id, stamp, stamp);
}
const jobStatus = (id) => cockpitDb().prepare("SELECT status FROM cockpit_jobs WHERE id = ?").get(id)?.status;
const planningStatus = (id) => cockpitDb().prepare("SELECT status FROM planning_jobs WHERE id = ?").get(id)?.status;

/** Resolves "done" when the stream ends, "open" if it is still open after `ms`. */
async function endsWithin(reader, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return "open";
    const next = await Promise.race([reader.read(), new Promise((resolve) => setTimeout(() => resolve("timeout"), remaining))]);
    if (next === "timeout") return "open";
    if (next.done) return "done";
  }
}

test("a SIGTERM ends the open event streams and the queues claim nothing new; before it they stream and claim", async (t) => {
  // Every outward probe a trace snapshot makes (brain health, GPU stats) answers unavailable.
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 503 }));
  installServerShutdownSignal();
  assert.equal(serverShuttingDown(), false);

  /* Before the stop: both queues claim, and both streams stay open. */
  queueGpuJob("shutdown-before");
  assert.equal(claimNextGpuJob(CLAIM)?.id, "shutdown-before", "a running server claims queued GPU work");
  cockpitDb().prepare("UPDATE cockpit_jobs SET status = 'succeeded' WHERE id = ?").run("shutdown-before");
  const earlyPass = createPlanningJob({ projectId: "shutdown-fixture", stage: "shutdown-fixture-stage", key: "before", inputsSha: "a".repeat(64), passVersion: "1" });
  assert.equal(claimNextPlanningJob("shutdown-runner", PLANNING_SCOPE()).job?.id, earlyPass.id, "and a queued planning pass");
  cancelPlanningJob(earlyPass.id);

  const readers = [];
  const open = async (handler, url) => {
    const reader = (await handler(new Request(url))).body.getReader();
    readers.push(reader);
    return reader;
  };
  try {
    const trace = await open(traceEvents, "http://localhost/api/trace/events");
    const comfy = await open(comfyEvents, "http://localhost/api/comfy/events");
    assert.equal((await trace.read()).done, false, "the trace stream delivers a snapshot");
    assert.equal(await endsWithin(trace, 2_000), "open", "and stays open while the server runs");
    assert.equal(await endsWithin(comfy, 500), "open", "the ComfyUI status stream stays open while the server runs");

    /* The stop. */
    queueGpuJob("shutdown-after");
    const latePass = createPlanningJob({ projectId: "shutdown-fixture", stage: "shutdown-fixture-stage", key: "after", inputsSha: "b".repeat(64), passVersion: "1" });
    process.emit("SIGTERM", "SIGTERM");
    assert.equal(serverShuttingDown(), true);

    assert.equal(await endsWithin(trace, 3_000), "done", "the trace stream ends, so Next's close can finish");
    assert.equal(await endsWithin(comfy, 3_000), "done", "and so does the ComfyUI status stream");
    assert.equal(claimNextGpuJob(CLAIM), null, "a stopping server claims no GPU work");
    assert.equal(jobStatus("shutdown-after"), "queued", "it stays queued for the next server");
    assert.deepEqual(claimNextPlanningJob("shutdown-runner", PLANNING_SCOPE()), { job: null, foreign: null }, "nor a planning pass");
    assert.equal(planningStatus(latePass.id), "queued", "which the next server's runner claims");

    /* A stream opened after the stop ends at once rather than holding the stop open. */
    const late = await open(traceEvents, "http://localhost/api/trace/events");
    assert.equal(await endsWithin(late, 1_000), "done");
  } finally {
    // A regression leaves a stream open; release it so the failure is reported instead of hanging the process.
    await Promise.allSettled(readers.map((reader) => reader.cancel()));
  }
});
