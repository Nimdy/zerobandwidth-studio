/**
 * A SUPERSEDING WORKER MUST SURVIVE ITS FIRST TICK -- proved on the REAL
 * module, evaluated twice in one process the way Next dev does it.
 *
 * The #83 host is pure and its test injects fakes, so it proved the protocol
 * and never the module. The module's registration stood above the `const`
 * its first iteration reads, and every successor since #83 died in that
 * temporal dead zone on its first tick: caught by the dead-letter sink, never
 * traced, while the supersede trace said the takeover had happened. The
 * morning's "verified live" read that trace. This test reads the thing the
 * trace could not see: after a second evaluation supersedes the first, the
 * new loop's first iteration must run to idle with no `gpu-worker.loop` dead
 * letter and no "before initialization" anywhere in the sink.
 *
 * Break it: move `gpuWorkerHost.register()` above
 * `GPU_WORKER_ITERATION_DEPENDENCIES` and this fails with the TDZ message.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

// A dead port: the loop's start hook opens the ComfyUI trace bridge, and this
// test must never touch a real ComfyUI. With an empty ledger the bridge does
// not retry, so nothing keeps the process alive.
process.env.COMFY_URL = "http://127.0.0.1:9";

const intelligence = await import("@/lib/qa/intelligence");
const firstCopy = await import("@/lib/projects/render-job-server");

async function settled(status, ms = 15_000) {
  const until = Date.now() + ms;
  while (status().running && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return status();
}

test("a hot-reload successor evaluated on the real module runs its first iteration instead of dying in a dead zone", async () => {
  const before = firstCopy.gpuWorkerStatus();
  assert.equal(before.supersedes, 0, "the first evaluation registers without superseding anything");
  assert.equal(before.running, false, "and starts nothing: production and the first dev evaluation start on demand");

  // Same file, a different URL: Node evaluates it again in this process, and
  // its registration finds the first copy on the process-wide host.
  const secondCopy = await import(new URL("../lib/projects/render-job-server.ts?copy=hot-reload", import.meta.url).href);
  assert.notEqual(secondCopy, firstCopy, "two module instances, one host");

  const after = await settled(secondCopy.gpuWorkerStatus);
  assert.equal(after.supersedes, 1, "the second evaluation superseded the first (so this ran as development, not production)");
  assert.ok(after.generation != null && after.generation >= 1, "the supersede booted an authoritative generation");
  assert.equal(after.authoritative?.generation, after.generation, "mirrored from cockpit_worker_instances");
  assert.equal(after.running, false, "the successor's loop ran and went idle on an empty queue");
  assert.equal(after.lastRetiredAt, null, "idle, not retired: nothing moved the generation past it");

  const dead = intelligence.telemetryDeadLetterReport();
  assert.equal(
    dead["gpu-worker.loop"],
    undefined,
    `the successor's first iteration must not dead-letter; got ${JSON.stringify(dead["gpu-worker.loop"])}`,
  );
  for (const [site, entry] of Object.entries(dead)) {
    assert.doesNotMatch(entry.lastError, /before initialization/, `temporal dead zone reached from ${site}: ${entry.lastError}`);
  }
});
