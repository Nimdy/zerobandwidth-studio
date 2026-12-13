/**
 * MODEL PREPARATION IS FENCED ON BOTH RENDER-STAGE LANES (#83 groundwork).
 *
 * `prepareEngine` guards 25 points against a worker that has lost its claim,
 * through an `assertLive` parameter -- and that parameter DEFAULTS TO A NO-OP.
 * Both render-stage call sites omitted it, so the keyframe lane and the LTX clip
 * lane prepared models with the guard switched off, silently, with nothing for
 * `tsc` to say. The Workflow Package worker passed its own all along, which made
 * these the unguarded copy of a rule that exists twice.
 *
 * WHY IT MATTERS, in the words of the guard's own comment: "don't return (-> let
 * the caller load the next model) until the unload has actually reclaimed VRAM
 * ... so model B never loads on top of a still-resident model A." Preparation
 * issues `/free {unload_models:true}` and then waits, up to ~100s of coded
 * timeouts, while the durable lease lapses after 30s. A superseded worker was
 * therefore free to keep unloading models across its successor's load -- the
 * residency interleave `lib/comfy/ltx-lock.ts` exists to prevent, on the 46 GiB
 * host whose swap-thrash AGENTS.md section 0 records.
 *
 * These assert the WIRING, because that is what was wrong. The guard itself is
 * already exercised where it was already passed.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const ROOT = process.cwd();
const stage = await fs.readFile(path.join(ROOT, "lib/projects/render-stage-server.ts"), "utf8");
const worker = await fs.readFile(path.join(ROOT, "lib/projects/render-job-server.ts"), "utf8");
const residency = await fs.readFile(path.join(ROOT, "lib/projects/model-residency.ts"), "utf8");

/* Comments describe the rule; only code applies it. Every match below runs
 * against source with block comments stripped, because this project has flagged
 * its own prose as code more than once. */
const strip = (src) => src.replace(/^[ \t]*\{?\/\*[\s\S]*?\*\/\}?/gm, (b) => b.replace(/[^\n]/g, " "));
const stageCode = strip(stage);
const workerCode = strip(worker);

test("every prepareEngine call in the render-stage lane passes a liveness fence", () => {
  const calls = [...stageCode.matchAll(/prepareEngine\(([^)]*)\)/g)];
  assert.ok(calls.length >= 2, `expected both lanes to prepare; found ${calls.length}`);
  for (const [text, args] of calls) {
    assert.match(
      args,
      /assertLive/,
      `${text} prepares a model with no liveness fence — the parameter defaults to a no-op, so this is silent`,
    );
  }
});

test("the fence the lane accepts is SYNCHRONOUS, because prepareEngine does not await it", () => {
  /*
   * `assertLive()` is called bare at every one of its sites. An async callback
   * would return a promise nobody awaits and throw into nothing: a guard that
   * cannot fire, which is worse than the absent one it replaced.
   */
  assert.match(residency, /assertLive: \(\) => void/, "prepareEngine's parameter is sync");
  assert.match(
    stage,
    /assertLive\?: \(\) => void;/,
    "the render-stage input must accept a sync fence, not `void | Promise<void>`",
  );
  const sites = [...residency.matchAll(/(await\s+)?assertLive\(\)/g)];
  assert.ok(sites.length > 20, `expected prepareEngine to be densely guarded; found ${sites.length}`);
  for (const [text, awaited] of sites) {
    assert.equal(awaited, undefined, `${text} is awaited — the parameter's type says it cannot be`);
  }
});

test("the fence brackets the unload itself, not merely the function", () => {
  /*
   * A COUNT IS A PROXY AND IT FAILED ITS OWN BREAK TEST. The assertion above
   * ("more than 20 guarded points") cannot notice ONE guard being deleted from
   * twenty-five, which is exactly how the dangerous one would go. So this pins
   * the property that matters instead of the tally: every `/free` must be
   * bracketed by a liveness check.
   *
   * That is the operation the guard exists for. Its own comment: "don't return
   * (-> let the caller load the next model) until the unload has actually
   * reclaimed VRAM ... so model B never loads on top of a still-resident model
   * A." A worker that lost its claim mid-unload must stop unloading, because its
   * successor is already loading.
   */
  /*
   * Scoped to prepareEngine's OWN body. A first attempt searched the whole file
   * and matched the interface declaration `freeComfyMemory(): Promise<void>;`,
   * failing on a type signature that unloads nothing — a test that accuses
   * working code, which this repo rates as the worst kind of guard.
   */
  const whole = strip(residency);
  const opens = whole.indexOf("export async function prepareEngine(");
  assert.ok(opens > 0, "prepareEngine must still be here");
  const closes = whole.indexOf("\nexport ", opens + 1);
  const code = whole.slice(opens, closes === -1 ? undefined : closes);

  /* Calls only: `freeComfyMemory():` is a type position, not an unload. */
  const frees = [...code.matchAll(/freeComfyMemory\(\)(?!\s*:)/g)].map((m) => m.index);
  assert.ok(frees.length >= 2, `expected the unload to happen; found ${frees.length}`);

  /*
   * PROXIMITY, not existence. Two earlier versions of this asserted only that
   * SOME assertLive appeared before and after each unload, and both survived
   * deleting the adjacent one -- `lastIndexOf` happily found a check hundreds of
   * lines earlier. A guard that cannot fail is the failure this repo names most
   * often, and it took two tries to stop writing one here.
   */
  const WINDOW = 240;
  for (const at of frees) {
    const before = code.slice(Math.max(0, at - WINDOW), at);
    const after = code.slice(at, at + WINDOW);
    assert.match(
      before,
      /assertLive\(\)/,
      `an unload at ${at} has no liveness check in the ${WINDOW} characters before it`,
    );
    assert.match(
      after,
      /assertLive\(\)/,
      `an unload at ${at} has no liveness check in the ${WINDOW} characters after it`,
    );
  }

  /* And the very first thing after the queue-safety probe is a liveness check —
   * the earliest possible abort, before any GPU-visible side effect. */
  const queueSafe = code.indexOf("await assertComfyQueueSafe();");
  assert.ok(queueSafe > 0, "the queue-safety probe must still open preparation");
  assert.match(
    code.slice(queueSafe, queueSafe + 120),
    /await assertComfyQueueSafe\(\);\s*assertLive\(\);/,
    "preparation must check liveness before doing anything the GPU can see",
  );
});

test("the worker states its liveness rule ONCE and uses it in both places", () => {
  /*
   * The submission fence used to repeat the ownership check verbatim above and
   * below its one await. Two copies of a rule is how one of them drifts, and
   * this one now has a second reader in the preparation path.
   */
  const rule = workerCode.match(/const assertLive = \(\): void => \{[\s\S]*?\n {6}\};/);
  assert.ok(rule, "the worker must define the liveness rule as one named thing");

  for (const check of ["gpuLeaseLost", "detached()", "ownsActiveJobLease", "stopRequested"]) {
    assert.ok(rule[0].includes(check), `the rule must still check ${check}`);
  }
  assert.match(rule[0], /if \(gpuLeaseLost \|\| detached\(\)\) \{\s*throw new RenderWorkerDetachedError\(/);
  assert.match(rule[0], /if \(!ownsActiveJobLease\(job.id, strictFence\)\) \{\s*throw new RenderWorkerDetachedError\(/);

  /* Both consumers read that rule rather than restating it. */
  assert.match(workerCode, /^\s+assertLive,$/m, "the preparation fence is the same rule, passed through");
  const submit = workerCode.match(/assertCanSubmit: async \(\) => \{[\s\S]*?\n {10}\},/);
  assert.ok(submit, "the submission fence must still exist");
  assert.match(submit[0], /assertLive\(\)[\s\S]*assertLive\(\)/, "re-asserted after its await");
  assert.doesNotMatch(
    submit[0],
    /ownsActiveJobLease/,
    "the submission fence must not carry its own copy of a check the rule already makes",
  );
});
