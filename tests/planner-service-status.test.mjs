/**
 * THE PLANNER'S SYSTEM-PAGE ROW (2026-09-24, #180 review).
 *
 * The System page draws a service whose `installed` is false as grey "not
 * installed" with no controls, WITHOUT looking at `running`. The planner's
 * install check looks for a GGUF whose file name on the Spark has not been
 * confirmed, so a planner answering /health must still read as installed;
 * the other services keep their own checks exactly. Nothing real is reached:
 * HOME is an empty sandbox and fetch is a stub.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "planner-service-home-"));
const priorHome = process.env.HOME;
process.env.HOME = home;
delete process.env.PLANNER_MODEL_FILE;
const realFetch = globalThis.fetch;
let plannerUp = true;
globalThis.fetch = async (url) => {
  if (plannerUp && String(url) === "http://127.0.0.1:8092/health") return new Response("{}", { status: 200 });
  throw new TypeError("fetch failed");
};
after(() => {
  globalThis.fetch = realFetch;
  process.env.HOME = priorHome;
  fs.rmSync(home, { recursive: true, force: true });
});

const { serviceStatuses } = await import("@/lib/system/services");

test("a planner answering /health is installed whatever its model file is called; the others keep their checks", async () => {
  plannerUp = true;
  const statuses = await serviceStatuses();
  const planner = statuses.find((s) => s.id === "planner");
  assert.equal(planner.running, true);
  assert.equal(planner.installed, true, "no GGUF under the sandbox HOME, yet it answers: installed");
  assert.match(planner.setupHint, /DGX Spark only/);
  const brain = statuses.find((s) => s.id === "brain");
  assert.equal(brain.running, false);
  assert.equal(brain.installed, false, "the chat brain's own check is unchanged");

  plannerUp = false;
  const down = (await serviceStatuses()).find((s) => s.id === "planner");
  assert.equal(down.running, false);
  assert.equal(down.installed, false, "down and no model file: not installed");
});
