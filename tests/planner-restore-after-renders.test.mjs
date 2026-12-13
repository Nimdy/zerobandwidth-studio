/**
 * THE DIRECTOR'S 35B COMES BACK AFTER RENDERS (r11, owner decision 2026-11-29), through the existing guarded start, never
 * against a person's Stop, never inside a batch, never fighting the idle-pool reclaim. Pure: the residency's dependencies
 * and the guarded start are stubbed; nothing starts a real service.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";

const residency = await import("@/lib/projects/planner-residency");
const before = process.env.ZB_DIRECTOR_SEMANTIC;
after(() => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; });

const obligation = await import("@/lib/projects/planner-restore-obligation");
const fs = await import("node:fs");
const path = await import("node:path");
/* This process, as the residency sees it; other Studio processes are other identities, alive while in `alive`. */
const ME = { pid: 222, startTicks: "2000", bootId: "boot" };
const OTHER = { pid: 111, startTicks: "1000", bootId: "boot" };

function host({ jobs = [], passes = [], up = false } = {}) {
  let clock = 1_000_000;
  const state = { jobs, passes, up, starts: 0, alive: new Set([ME.pid]), comfyBusy: false, coding: false };
  const overrides = { configured: () => true, activeLedgerJobs: () => state.jobs, activeLabDrivers: () => [], activePlanningPasses: () => state.passes,
    plannerUp: async () => state.up, now: () => clock, me: () => ME, processAlive: (id) => state.alive.has(id.pid),
    comfyBusy: async () => state.comfyBusy, codingMode: () => state.coding };
  const start = async () => { state.starts += 1; state.up = true; return { kind: "started", restarted: false, message: "started" }; };
  return { state, overrides, start, advance: ms => { clock += ms; } };
}
/** A render's release, recorded as `releasePlannerForRender` records it, by `owner`. */
function owe(owner = ME, restores = true) {
  obligation.writePlannerRestoreObligation({ version: 1, service: "planner", releasedAt: new Date(1).toISOString(), workload: "clip", owner: { ...owner, restores, instance: "test" } });
}
const owed = () => obligation.readPlannerRestoreObligation() !== null;
const reset = () => {
  Object.assign(residency.plannerRestore, { idleSinceMs: null, inFlight: null, lastOutcome: null, lastAt: null });
  obligation.clearPlannerRestoreObligation();
  fs.rmSync(path.join(obligation.plannerServiceStateDir(), "planner-restore.lock"), { force: true });
};

test("a render's release is restored once the GPU has stayed idle, through the guarded start; nothing happens before the debounce or while work is queued", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "not-needed", "no release, nothing to restore");
  owe();
  h.state.jobs = [{ id: "j", jobClass: "gpu", stage: "clip", kind: "render-stage", status: "queued" }];
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "busy", "a queued clip (a batch's next Shot) keeps it released");
  h.state.jobs = [];
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "waiting-idle", "the idle debounce starts");
  h.advance(residency.PLANNER_RESTORE_IDLE_MS - 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "waiting-idle");
  h.advance(2);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "started");
  assert.equal(h.state.starts, 1);
  assert.equal(owed(), false, "one restore per release");
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "not-needed", "no second start");
});

test("a person's Stop is never overridden, the restore is off without the Director's interpreter, and a planning pass brings the planner itself", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  owe();
  const { cockpitDb } = await import("@/lib/server/sqlite");
  cockpitDb().prepare("INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('planner-residency.user-stop', 'x', 'x') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  try {
    assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "user-stopped");
    assert.equal(h.state.starts, 0);
    assert.equal(residency.plannerUserStopped(), true);
  } finally { cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'planner-residency.user-stop'").run(); }
  owe();
  h.state.passes = [{ id: "p" }];
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "busy", "a planning pass starts the planner through its own guarded start");
  h.state.passes = [];
  delete process.env.ZB_DIRECTOR_SEMANTIC;
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "disabled");
  assert.equal(h.state.starts, 0);
});

test("a guardian hold keeps the mark and starts nothing; a refusal clears it", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  owe();
  const held = async () => ({ kind: "held", message: "held" });
  await residency.restorePlannerAfterRenders(h.overrides, held);
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, held), "held");
  assert.equal(owed(), true, "tried again at a later idle point");
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  await residency.restorePlannerAfterRenders(h.overrides, held);
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, async () => ({ kind: "refused", output: "no binary" })), "refused");
  assert.equal(owed(), false);
});

test("a Stop pressed while the guarded start runs is honoured: what the restore started is stopped again", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  let stops = 0;
  h.overrides.stopPlanner = async () => { stops += 1; h.state.up = false; return { ok: true, output: "stopped" }; };
  owe();
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const racing = async () => {
    cockpitDb().prepare("INSERT INTO cockpit_kv (key, value, updated_at) VALUES ('planner-residency.user-stop', 'x', 'x') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    h.state.up = true; return { kind: "started", restarted: false, message: "started" };
  };
  try {
    await residency.restorePlannerAfterRenders(h.overrides, racing);
    h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
    assert.equal(await residency.restorePlannerAfterRenders(h.overrides, racing), "user-stopped");
    assert.equal(stops, 1, "the planner the restore started is stopped again");
    assert.equal(owed(), false);
  } finally { cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'planner-residency.user-stop'").run(); }
});

/* ── THE OBLIGATION OUTLIVES THE PROCESS (owner, 2026-12-01). A private instance released the shared planner for its renders
   and was stopped before its idle point, and the live Director was left without it. The record is kept beside the planner
   service, so a restart, a deploy's next slot or another instance restores it once the process that owed it is gone. ── */

test("a release is recorded beside the planner service, naming this process; a reclaim of the idle pool clears it", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  let resident = true;
  const release = { ...h.overrides, plannerResident: async () => resident, stopPlanner: async () => { resident = false; return { ok: true, output: "stopped" }; },
    livePlanningPasses: () => [], sleep: async () => undefined };
  assert.equal((await residency.releasePlannerForRender({ workload: "clip", projectId: null }, () => undefined, release)).action, "released");
  const record = obligation.readPlannerRestoreObligation();
  assert.deepEqual([record.workload, record.owner.pid, record.owner.startTicks, record.owner.restores], ["clip", ME.pid, ME.startTicks, true]);
  assert.equal(residency.plannerRestoreState(h.overrides).marked, true);
  resident = true;
  await residency.releasePlannerForRender({ workload: "idle-reclaim", projectId: null }, () => undefined, release);
  assert.equal(owed(), false, "a reclaim under memory pressure is never undone by a restore");
});

test("a forensic analysis's release neither erases another process's obligation nor records one of its own", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  let resident = true;
  const release = { ...h.overrides, plannerResident: async () => resident, stopPlanner: async () => { resident = false; return { ok: true, output: "stopped" }; },
    livePlanningPasses: () => [], sleep: async () => undefined };
  owe(OTHER);
  const before = obligation.readPlannerRestoreObligation();
  assert.equal((await residency.releasePlannerForRender({ workload: "forensic-analysis", projectId: null }, () => undefined, release)).action, "released");
  assert.deepEqual(obligation.readPlannerRestoreObligation(), before, "the other process's restore for its clip survives a forensic release");
  reset();
  resident = true;
  assert.equal((await residency.releasePlannerForRender({ workload: "forensic-analysis", projectId: null }, () => undefined, release)).action, "released");
  assert.equal(owed(), false, "a forensic release still owes no restore of its own (r11 behaviour)");
});

test("after a restart, a deploy or a stopped private instance, the record is restored by the process left: never while its owner runs", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  h.state.alive.add(OTHER.pid);
  owe(OTHER);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "owner-alive", "the instance that released it restores it itself");
  assert.equal(h.state.starts, 0);
  /* The owner is stopped (or this is the application after a restart, with the old process gone): its record is adopted. */
  h.state.alive.delete(OTHER.pid);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "waiting-idle", "the same idle debounce");
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "started");
  assert.deepEqual([h.state.starts, owed()], [1, false]);
  /* An owner whose Director interpreter was off never restores it, so nobody waits on it. */
  reset(); h.state.up = false; h.state.alive.add(OTHER.pid); owe(OTHER, false);
  await residency.restorePlannerAfterRenders(h.overrides, h.start);
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "started");
});

test("one restore on the machine at a time: a live holder of the lock is waited for, a gone one is taken over", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  owe();
  h.state.alive.add(OTHER.pid);
  const theirs = obligation.claimPlannerRestoreLock(OTHER, 0, (id) => h.state.alive.has(id.pid));
  assert.ok(theirs, "another process is restoring");
  await residency.restorePlannerAfterRenders(h.overrides, h.start);
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "in-flight");
  assert.equal(h.state.starts, 0, "no second guarded start");
  assert.equal(residency.plannerRestoreState(h.overrides).restoring, true);
  /* That process dies holding the lock: the next restore takes it over. */
  h.state.alive.delete(OTHER.pid);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "started");
  assert.equal(h.state.starts, 1);
  assert.equal(obligation.claimPlannerRestoreLock(OTHER, 0, () => true) !== null, true, "and released it when done");
});

test("CODING mode and a render on the shared ComfyUI from another process start nothing, and keep the record", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host();
  owe();
  h.state.coding = true;
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "coding-mode");
  h.state.coding = false;
  h.state.comfyBusy = true;
  await residency.restorePlannerAfterRenders(h.overrides, h.start);
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "busy", "this ledger is empty, ComfyUI is not");
  assert.deepEqual([h.state.starts, owed()], [0, true]);
  h.state.comfyBusy = false;
  await residency.restorePlannerAfterRenders(h.overrides, h.start);
  h.advance(residency.PLANNER_RESTORE_IDLE_MS + 1);
  assert.equal(await residency.restorePlannerAfterRenders(h.overrides, h.start), "started");
});

test("a person's Stop on the System page clears the record for every process", async () => {
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  reset();
  const h = host({ up: true });
  owe(OTHER);
  const { cockpitDb } = await import("@/lib/server/sqlite");
  try {
    await residency.stopPlannerFromSystemPage({ ...h.overrides, plannerResident: async () => false, stopPlanner: async () => ({ ok: true, output: "stopped" }) });
    assert.equal(owed(), false);
  } finally { cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'planner-residency.user-stop'").run(); }
});
