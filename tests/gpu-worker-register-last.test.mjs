/**
 * THE WORKER REGISTERS LAST. `gpuWorkerHost.register()` may START the loop at
 * module evaluation (a hot reload superseding a previous copy), and the loop's
 * first iteration reads `GPU_WORKER_ITERATION_DEPENDENCIES`, a `const` of the
 * same module. With the registration above that declaration, every successor
 * loop died on its first tick in the temporal dead zone -- "Cannot access
 * 'GPU_WORKER_ITERATION_DEPENDENCIES' before initialization" -- caught by the
 * dead-letter sink and never traced, so #83's supersede trace claimed a
 * takeover that had already failed. Found 2026-09-02 on the owner's first real
 * drawer render, whose lapsed job nothing reclaimed until this moved.
 *
 * Source-order test, comments stripped: the registration must be the last
 * top-level statement, after every dependency it can reach synchronously.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("gpuWorkerHost.register() is the last top-level statement of render-job-server, after its iteration dependencies", async () => {
  const source = stripComments(
    await fs.readFile(path.join(process.cwd(), "lib/projects/render-job-server.ts"), "utf8"),
  );
  const registrations = [...source.matchAll(/^gpuWorkerHost\.register\(\);/gm)];
  assert.equal(registrations.length, 1, "exactly one registration, at top level");
  const registerAt = registrations[0].index;
  const depsAt = source.indexOf("const GPU_WORKER_ITERATION_DEPENDENCIES");
  assert.ok(depsAt >= 0, "the iteration dependencies must still be a module const");
  assert.ok(depsAt < registerAt, "the dependencies are declared BEFORE the registration that can start the loop");
  const hostAt = source.indexOf("const gpuWorkerHost = createGpuWorkerHost(");
  assert.ok(hostAt >= 0 && hostAt < registerAt, "the host is created before it is registered");
  const tail = source.slice(registerAt + registrations[0][0].length).trim();
  assert.equal(tail, "", "nothing follows the registration: a later const would be in its dead zone when the loop starts");
});
