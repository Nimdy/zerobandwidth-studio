/**
 * KEEPING THE PLANNER LOADED FOR A REVIEWED LANE (2026-11-24, lib/projects/planner-keep.ts).
 *
 * Shipped with `PLANNER_KEEP_FOR_LANES` empty: every load releases the planner exactly as before (D6). With
 * ["klein-base-4b-still"] (a measurement window's one-line change), on the DGX Spark only, a still on one of the four
 * measured FLUX.2 klein base 4B packages keeps the planner when MemAvailable less the lane's recorded drop (27.0 GiB)
 * leaves the abort floor (the free trigger plus 4) plus 2 GiB, and a watch releases it through today's release if
 * MemAvailable falls under the abort floor mid-render, never under a planning pass that is writing.
 *
 * Driven through the real `prepareEngine` in the isolated database tests/setup.mjs gives every file. The fakes are
 * the host's MemAvailable, the planner's state, the ledger's answer and the clock; ComfyUI's /queue is answered
 * empty and nothing reaches a real service.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

process.env.COMFY_URL = "http://127.0.0.1:9";
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const text = String(url);
  if (text.startsWith("http://127.0.0.1:9/")) {
    if (new URL(text).pathname === "/queue") return Response.json({ queue_running: [], queue_pending: [] });
    throw new Error(`this test answers ComfyUI's /queue only, not ${text}`);
  }
  if (text.startsWith("http://127.0.0.1:8092")) throw new Error("the real planner must never be asked from a test");
  return realFetch(url, init);
};

const residency = await import("@/lib/projects/model-residency");
const keep = await import("@/lib/projects/planner-keep");
const planner = await import("@/lib/projects/planner-residency");
const planningJobs = await import("@/lib/projects/planning/job-store");
const { planningTransaction } = await import("@/lib/projects/planning/artifact-store");
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
const { cockpitDb } = await import("@/lib/server/sqlite");

after(() => {
  globalThis.fetch = realFetch;
  keep.setPlannerKeepForTests(null);
  planner.setPlannerResidencyForTests(null);
});
beforeEach(() => {
  keep.setPlannerKeepForTests(null);
  planner.setPlannerResidencyForTests(null);
  cockpitDb().prepare("DELETE FROM cockpit_trace_events WHERE kind LIKE 'planner.%'").run();
});

const LANE_ID = "klein-base-4b-still";
const LANE = keep.PLANNER_KEEP_LANES[LANE_ID];
const STILL = Object.freeze({ workload: "still", runId: "keep-still", projectId: "p-keep", shotId: "s1", packageId: "flux2-klein-base-4b-edit-two-reference" });
const memory = (gib) => () => ({ availableGb: gib, swapUsedGb: 0 });
/* Yield a macrotask per sample, so a watch never starves the event loop the way a resolved-promise sleep would. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

function withProfile(id) {
  const previous = process.env.COCKPIT_HARDWARE_PROFILE;
  process.env.COCKPIT_HARDWARE_PROFILE = id;
  resetRuntimePolicyCache();
  return () => {
    process.env.COCKPIT_HARDWARE_PROFILE = previous;
    resetRuntimePolicyCache();
  };
}

function traces(kind) {
  return cockpitDb().prepare("SELECT level, message, meta_json FROM cockpit_trace_events WHERE kind = ? ORDER BY ts").all(kind)
    .map((row) => ({ level: row.level, message: row.message, meta: JSON.parse(row.meta_json) }));
}

/** The planner's side, faked: resident, no pass, a ledger the test closes, and today's release recorded. */
function fakes({ resident = true, pass = null, releaseFails = 0, maxSleeps = Infinity } = {}) {
  const state = { ledger: true, released: [], clock: 0, failsLeft: releaseFails, sleeps: 0, pass };
  const deps = {
    lanes: [LANE_ID],
    plannerResident: async () => resident,
    passInFlight: () => state.pass,
    gpuWorkOnLedger: () => state.ledger,
    release: async (render) => {
      if (state.failsLeft > 0) {
        state.failsLeft -= 1;
        throw new Error("the planner is still running after a stop");
      }
      state.released.push(render);
      return { action: "released", waitedMs: 0 };
    },
    now: () => state.clock,
    sleep: async (ms) => {
      state.sleeps += 1;
      /* A bound, so a watch that would never end fails its test instead of hanging the run. */
      if (state.sleeps > maxSleeps) throw new Error(`the watch was still running after ${maxSleeps} samples`);
      state.clock += ms;
      await tick();
    },
  };
  return { state, deps };
}

/** prepareEngine for a still, with today's release recorded. */
async function prepareStill({ available, releaseLog, keepPlanner, render = STILL } = {}) {
  return residency.prepareEngine("z-image", true, () => undefined, {
    readHostMemory: typeof available === "function" ? available : memory(available),
    render,
    releasePlanner: async (named) => {
      releaseLog.push(named.workload);
      return { action: "released", waitedMs: 0 };
    },
    ...(keepPlanner ? { keepPlanner } : {}),
  });
}

/* ----------------------------------------------------------- shipped empty */

test("the list ships empty: the measurement window is its own one-line reviewed change", () => {
  assert.deepEqual(keep.PLANNER_KEEP_FOR_LANES, []);
});

test("an empty list keeps no lane, reads nothing, and every load releases the planner exactly as before", async () => {
  const unread = { lanes: [], profileId: () => { throw new Error("read the profile"); } };
  for (const [render, engine] of [
    [STILL, "z-image"],
    [{ ...STILL, workload: "clip" }, "ltx"],
    [{ ...STILL, workload: "training" }, "external-trainer"],
    [STILL, "qwen-image-edit"],
  ]) {
    assert.equal(keep.plannerKeepLaneFor(render, engine, unread), null, `${render.workload}/${engine}`);
  }
  const restore = withProfile("dgx-spark");
  keep.setPlannerKeepForTests({ ...fakes().deps, lanes: [] });
  try {
    const released = [];
    await prepareStill({ available: 100, releaseLog: released, keepPlanner: async () => { throw new Error("the keep path ran"); } });
    assert.deepEqual(released, ["still"], "released once, as before");
    assert.equal(traces("planner.keep").length + traces("planner.keep-declined").length, 0, "and nothing is traced");
  } finally {
    keep.setPlannerKeepForTests(null);
    restore();
  }
});

test("the list is one literal line, the lane is the four measured klein base 4B packages at 27.0 GiB, and no product file sets the seam", () => {
  const source = readFileSync(path.join(process.cwd(), "lib", "projects", "planner-keep.ts"), "utf8");
  assert.match(source, /^export const PLANNER_KEEP_FOR_LANES: readonly PlannerKeepLaneId\[\] = \[(|"klein-base-4b-still")\];$/m);
  assert.equal(LANE.dropGiB, 27.0);
  assert.deepEqual([...LANE.packages], [
    "flux2-klein-base-4b",
    "flux2-klein-base-4b-edit",
    "flux2-klein-base-4b-edit-two-reference",
    "flux2-klein-base-4b-edit-three-reference",
  ]);
  const productFiles = (dir) => readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? productFiles(full) : /\.(ts|tsx|mjs|js)$/.test(entry) ? [full] : [];
  });
  for (const file of ["app", "lib", "components", "scripts"].flatMap((dir) => productFiles(path.join(process.cwd(), dir)))) {
    if (file.endsWith(path.join("lib", "projects", "planner-keep.ts"))) continue;
    assert.doesNotMatch(readFileSync(file, "utf8"), /setPlannerKeepForTests\(/, `${file} must not call the keep seam`);
  }
});

/* ---------------------------------------------------- which renders the lane is */

test("only the measured packages: Z-Image Turbo and Base stills, and a render-stage keyframe that names no package, are not kept", async () => {
  const spark = { lanes: [LANE_ID], profileId: () => "dgx-spark" };
  for (const packageId of LANE.packages) {
    assert.equal(keep.plannerKeepLaneFor({ ...STILL, packageId }, "z-image", spark)?.id, LANE_ID, packageId);
  }
  for (const packageId of ["z-image-turbo", "z-image-base", "flux2-klein-4b-edit", "flux2-klein-base-4b-card-edit"]) {
    assert.equal(keep.plannerKeepLaneFor({ ...STILL, packageId }, "z-image", spark), null, packageId);
  }
  const { packageId: _omitted, ...renderStage } = STILL;
  assert.equal(keep.plannerKeepLaneFor(renderStage, "z-image", spark), null, "a render-stage keyframe names no package");

  const restore = withProfile("dgx-spark");
  keep.setPlannerKeepForTests(fakes().deps);
  try {
    for (const render of [{ ...STILL, packageId: "z-image-turbo" }, { ...STILL, packageId: "z-image-base" }, renderStage]) {
      const released = [];
      await prepareStill({ available: 100, releaseLog: released, render, keepPlanner: async () => { throw new Error("the keep path ran"); } });
      assert.deepEqual(released, ["still"], `${render.packageId ?? "no package"}: released as today`);
    }
  } finally {
    keep.setPlannerKeepForTests(null);
    restore();
  }
});

test("both halves of the match hold: a klein package named as a clip, or a still label on an LTX load, is not the lane", () => {
  const spark = { lanes: [LANE_ID], profileId: () => "dgx-spark" };
  assert.equal(keep.plannerKeepLaneFor({ ...STILL, workload: "clip" }, "z-image", spark), null, "not a still");
  assert.equal(keep.plannerKeepLaneFor({ ...STILL, workload: "training" }, "z-image", spark), null, "not a still");
  assert.equal(keep.plannerKeepLaneFor(STILL, "ltx", spark), null, "not the z-image engine");
  assert.equal(keep.plannerKeepLaneFor(STILL, "qwen-image-edit", spark), null, "not the z-image engine");
});

/* ------------------------------------------------- the projection, on the Spark */

test("a still with room is kept: no release, a plain trace, and a watch that ends with the render", async () => {
  const restore = withProfile("dgx-spark");
  const { state, deps } = fakes();
  keep.setPlannerKeepForTests(deps);
  try {
    const released = [];
    await prepareStill({ available: 89.9, releaseLog: released });
    assert.deepEqual(released, [], "today's release did not run");
    const [kept] = traces("planner.keep");
    assert.equal(
      kept.message,
      "The planner brain stays loaded for this still (klein-base-4b-still lane): 89.9 GiB available, up to 27.0 GiB for a FLUX.2 klein base 4B still, "
        + "leaving 62.9 GiB; it is released if MemAvailable falls under 20.0 GiB.",
    );
    assert.equal(kept.meta.abortFloorGiB, 20);
    assert.equal(kept.meta.needGiB, 22);
    assert.equal(kept.meta.packageId, STILL.packageId);
    state.ledger = false;
    await keep.plannerKeepWatchInFlight();
    const [watch] = traces("planner.keep-watch");
    assert.equal(watch.meta.outcome, "render-ended");
    assert.equal(watch.level, "info");
    assert.equal(watch.meta.leastAvailableGiB, 89.9);
    assert.ok(watch.meta.samples >= 4);
    assert.deepEqual(state.released, [], "the watch released nothing");
  } finally {
    keep.setPlannerKeepForTests(null);
    restore();
  }
});

test("the projection's edge: 49.0 GiB leaves exactly 22.0 and is kept; 48.9 is released as today, said in plain words", async () => {
  const restore = withProfile("dgx-spark");
  const { state, deps } = fakes();
  keep.setPlannerKeepForTests(deps);
  try {
    const released = [];
    await prepareStill({ available: 49.0, releaseLog: released });
    assert.deepEqual(released, []);
    state.ledger = false;
    await keep.plannerKeepWatchInFlight();

    state.ledger = true;
    await prepareStill({ available: 48.9, releaseLog: released });
    assert.deepEqual(released, ["still"], "released exactly as today");
    const [declined] = traces("planner.keep-declined");
    assert.equal(
      declined.message,
      "The planner brain is released for this still as usual: 48.9 GiB is available, a FLUX.2 klein base 4B still has taken up to 27.0 GiB, "
        + "which would leave 21.9 GiB, under the 22.0 GiB the guardian keeps it for (its abort floor 20.0 GiB plus 2 GiB).",
    );
    assert.equal(keep.plannerKeepWatchInFlight(), null, "no watch for a released planner");
  } finally {
    keep.setPlannerKeepForTests(null);
    restore();
  }
});

test("not kept when the planner is down (nothing to keep, nothing traced), a pass is writing, or MemAvailable cannot be read", async () => {
  const restore = withProfile("dgx-spark");
  try {
    for (const [setup, available, words] of [
      [{ resident: false }, 89.9, null],
      [{ pass: { id: "pass-1", scope: "film-design-style" } }, 89.9, /a planning pass \(film-design-style\) is writing/],
      [{}, null, /MemAvailable could not be read/],
    ]) {
      cockpitDb().prepare("DELETE FROM cockpit_trace_events WHERE kind LIKE 'planner.keep%'").run();
      keep.setPlannerKeepForTests(fakes(setup).deps);
      const released = [];
      await prepareStill({ available: () => ({ availableGb: available, swapUsedGb: 0 }), releaseLog: released });
      assert.deepEqual(released, ["still"], "released as today");
      const declined = traces("planner.keep-declined");
      if (words) assert.match(declined[0]?.message ?? "", words);
      else assert.equal(declined.length, 0);
      assert.equal(traces("planner.keep").length, 0);
    }
  } finally {
    keep.setPlannerKeepForTests(null);
    restore();
  }
});

/* ------------------------------------------------------------ the watch */

/** A context whose first read is the projection's and each later one the next sample. */
function seriesContext(projection, series) {
  let reads = 0;
  return {
    freeTriggerGb: 16,
    readHostMemory: () => ({ availableGb: reads === 0 ? (reads++, projection) : series[Math.min(reads++ - 1, series.length - 1)], swapUsedGb: 0 }),
  };
}

test("the watch releases the planner through today's release when MemAvailable falls under the abort floor; the render goes on", async () => {
  const { state, deps } = fakes();
  assert.equal(await keep.keepPlannerForRender(STILL, LANE, seriesContext(89.9, [60, 45, 30, 20, 19.5, 40]), deps), true);
  await keep.plannerKeepWatchInFlight();
  assert.equal(state.released.length, 1, "released once");
  assert.deepEqual(state.released[0], STILL);
  const [watch] = traces("planner.keep-watch");
  assert.equal(watch.meta.outcome, "released");
  assert.equal(watch.level, "warn");
  assert.equal(watch.meta.released, "released");
  assert.equal(watch.meta.leastAvailableGiB, 19.5, "20.0 is the floor itself and did not release; 19.5 did");
  assert.deepEqual(watch.meta.series.map(([, value]) => value), [60, 45, 30, 20, 19.5]);
  assert.match(watch.message, /MemAvailable fell under the abort floor \(20\.0 GiB\), so the planner brain was released through the usual release \(released\); the render went on/);
});

test("a refused release is said once at error level however often it is refused, asked again every 5 s, and named in the closing trace", async () => {
  const { state, deps } = fakes({ releaseFails: 2 });
  await keep.keepPlannerForRender(STILL, LANE, seriesContext(89.9, [15]), deps);
  await keep.plannerKeepWatchInFlight();
  assert.equal(state.released.length, 1);
  const rows = traces("planner.keep-watch");
  assert.deepEqual(rows.map((row) => [row.meta.event ?? row.meta.outcome, row.level]), [["release-refused", "error"], ["released", "warn"]], "two refusals, one line");
  assert.match(rows[1].meta.releaseRefusal, /still running after a stop/);
  assert.ok(rows[1].meta.samples >= 41, `each retry waited 5 s of samples (${rows[1].meta.samples})`);
});

test("under a planning pass that is writing, the watch never calls the release, touches no queue note, and says why at error level", async () => {
  /* A real pass in flight, read by the real `planningPassInFlight`; the real release, with only the planner's service faked. */
  const runnerId = `runner-${randomUUID()}`;
  const stage = `keep-test-${randomUUID().slice(0, 8)}`;
  planningJobs.createPlanningJob({ projectId: `p-${randomUUID()}`, stage, key: "", inputsSha: "0".repeat(64), passVersion: "keep@1" });
  const { job } = planningJobs.claimNextPlanningJob(runnerId, { stages: [stage], foreignFreshAfter: new Date(Date.now() - 60_000).toISOString() });
  assert.equal(job?.status, "running");
  let up = true;
  const stops = [];
  planner.setPlannerResidencyForTests({
    configured: () => true,
    plannerResident: async () => up,
    stopPlanner: async () => {
      stops.push("stop");
      up = false;
      return { ok: true, output: "planner brain stopped" };
    },
  });
  const { deps } = fakes();
  /* No pass at the keep (the guardian keeps only then); the real one from the first sample on. The release: the default, the real one. */
  let asked = 0;
  const { release: _fakeRelease, ...rest } = deps;
  const watchDeps = { ...rest, passInFlight: () => (asked++ === 0 ? null : planner.planningPassInFlight()) };
  const notes = [];
  let reads = 0;
  const context = {
    freeTriggerGb: 16,
    readHostMemory: () => {
      reads += 1;
      if (reads > 1) notes.push(cockpitDb().prepare("SELECT value FROM cockpit_kv WHERE key = 'planner-residency.render-wait'").get() ?? null);
      /* About 7 s of samples under the pass, then it finishes; the watch asks again on its next 5 s turn. */
      if (reads === 30) planningTransaction(() => planningJobs.settlePlanningJobInTransaction(job.id, runnerId, { status: "failed", error: "finished for the test" }));
      return { availableGb: reads === 1 ? 89.9 : 15, swapUsedGb: 0 };
    },
  };
  assert.equal(await keep.keepPlannerForRender(STILL, LANE, context, watchDeps), true, "kept: no pass at the keep");
  await keep.plannerKeepWatchInFlight();

  assert.equal(traces("planner.refuse").length, 0, "no render-path refusal about a still that is rendering");
  assert.equal(traces("planner.wait").length, 0, "no render-path wait");
  assert.ok(notes.length >= 40 && notes.every((note) => note === null), `the queue's render-wait note was never written (${notes.length} samples)`);
  const rows = traces("planner.keep-watch");
  const blocked = rows.filter((row) => row.meta.event === "release-blocked");
  assert.equal(blocked.length, 1, "said once, not every 5 s");
  assert.equal(blocked[0].level, "error");
  assert.ok(
    blocked[0].message.startsWith(`MemAvailable is 15.0 GiB, under the abort floor (20.0 GiB), beside this still, and the planner could not be released because a planning pass (${stage}) is writing.`),
    blocked[0].message,
  );
  assert.deepEqual(stops, ["stop"], "released once the pass had finished, through the real release");
  assert.equal(rows.at(-1).meta.outcome, "released");
});

test("a floor crossed and never released closes at error level, never as an info line", async () => {
  const { state, deps } = fakes();
  let asked = 0;
  let checks = 0;
  const watchDeps = {
    ...deps,
    /* No pass at the keep; one writing through the whole render after it. */
    passInFlight: () => (asked++ === 0 ? null : { id: "pass-9", scope: "film-shots" }),
    gpuWorkOnLedger: () => (checks += 1) < 3,
  };
  await keep.keepPlannerForRender(STILL, LANE, seriesContext(89.9, [15]), watchDeps);
  await keep.plannerKeepWatchInFlight();
  const closingRow = traces("planner.keep-watch").at(-1);
  assert.equal(closingRow.meta.outcome, "render-ended");
  assert.equal(closingRow.meta.crossedFloor, true);
  assert.equal(closingRow.level, "error");
  assert.match(closingRow.message, /MemAvailable fell under the abort floor \(20\.0 GiB\) and the planner was not released \(a planning pass was writing\)\.$/);
  assert.deepEqual(state.released, []);
});

test("the 30-minute backstop ends a watch whose render never leaves the ledger, on a fake clock", async () => {
  const { deps } = fakes({ maxSleeps: 7_300 });
  await keep.keepPlannerForRender(STILL, LANE, { freeTriggerGb: 16, readHostMemory: memory(80) }, deps);
  await keep.plannerKeepWatchInFlight();
  const [watch] = traces("planner.keep-watch");
  assert.equal(watch.meta.outcome, "max-lifetime");
  assert.equal(watch.meta.samples, 7_200, "30 minutes of 250 ms samples");
  assert.match(watch.message, /the watch reached its 30-minute backstop/);
});

test("a watch ends when the planner goes down under it, and the next kept render takes over the watch", async () => {
  const first = fakes();
  let resident = true;
  const deps = { ...first.deps, plannerResident: async () => resident };
  const context = { freeTriggerGb: 16, readHostMemory: memory(80) };
  await keep.keepPlannerForRender(STILL, LANE, context, deps);
  const firstWatch = keep.plannerKeepWatchInFlight();
  await keep.keepPlannerForRender({ ...STILL, runId: "keep-still-2" }, LANE, context, deps);
  await firstWatch;
  resident = false;
  await keep.plannerKeepWatchInFlight();
  assert.deepEqual(traces("planner.keep-watch").map((row) => row.meta.outcome), ["replaced", "planner-gone"]);
});

/* -------------------------------------------------------- only the Spark */

test("only the DGX Spark: the 5090 and generic NVIDIA release as today, the real prepareEngine on the 5090 included", async () => {
  const lanes = { lanes: [LANE_ID] };
  for (const profile of ["rtx5090", "generic-nvidia"]) {
    assert.equal(keep.plannerKeepLaneFor(STILL, "z-image", { ...lanes, profileId: () => profile }), null, profile);
  }
  assert.equal(keep.plannerKeepLaneFor(STILL, "z-image", { ...lanes, profileId: () => "dgx-spark" })?.id, LANE_ID);

  const restore = withProfile("rtx5090");
  keep.setPlannerKeepForTests(fakes().deps);
  try {
    residency.markResidentEngine(null);
    const released = [];
    await prepareStill({ available: 100, releaseLog: released, keepPlanner: async () => { throw new Error("the keep path ran on the 5090"); } });
    assert.deepEqual(released, ["still"], "the 5090's path is untouched");
  } finally {
    keep.setPlannerKeepForTests(null);
    residency.markResidentEngine(null);
    restore();
  }
});
