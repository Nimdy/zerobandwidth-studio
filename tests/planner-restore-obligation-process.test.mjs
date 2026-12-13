/**
 * THE RESTORE OBLIGATION ACROSS REAL PROCESSES (owner, 2026-12-01). The residency tests stub who is alive; this one does not.
 * A real child process stands for a private instance that released the planner: it owns the record and holds the restore
 * lock. While it runs, this process may neither restore nor take the lock; once it is killed (SIGKILL, so nothing of it
 * runs on the way out), the record is this process's to restore and the lock is taken over. A pid reused by another
 * process is not the owner. No service is started and nothing renders.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";

const obligation = await import("@/lib/projects/planner-restore-obligation");

test("a killed owner's record and lock pass to the process left; a live owner keeps both", async (context) => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  context.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const owner = obligation.processIdentityOf(child.pid);
  const me = obligation.currentProcessIdentity();
  assert.ok(owner.startTicks && me.startTicks, "both identities read from /proc");
  obligation.writePlannerRestoreObligation({ version: 1, service: "planner", releasedAt: new Date().toISOString(), workload: "clip", owner: { ...owner, restores: true, instance: "private" } });
  const unlockChild = obligation.claimPlannerRestoreLock(owner, Date.now());
  assert.ok(unlockChild, "the private instance holds the restore lock");
  try {
    const record = obligation.readPlannerRestoreObligation();
    assert.equal(obligation.processIdentityAlive(record.owner), true);
    assert.equal(obligation.mayRestore(record, me), false, "its owner restores it while it runs");
    assert.equal(obligation.claimPlannerRestoreLock(me, Date.now()), null, "and no second restore starts beside its own");
    assert.deepEqual(obligation.plannerRestoreLockHolder(), owner);

    child.kill("SIGKILL");
    await once(child, "exit");
    assert.equal(obligation.processIdentityAlive(record.owner), false, "a killed process is gone");
    assert.equal(obligation.mayRestore(record, me), true, "its record is this process's to restore");
    assert.equal(obligation.plannerRestoreLockHolder(), null);
    const unlock = obligation.claimPlannerRestoreLock(me, Date.now());
    assert.ok(unlock, "its lock is taken over");
    unlock();
    /* The same pid with another start time is another process (a reused pid never inherits an obligation). */
    assert.equal(obligation.processIdentityAlive({ ...me, startTicks: "1" }), false);
    assert.equal(obligation.processIdentityAlive(me), true);
  } finally {
    obligation.clearPlannerRestoreObligation();
  }
  assert.equal(obligation.readPlannerRestoreObligation(), null);
});

test("a cleared record is cleared only while it is the one read: a newer release by another process survives", () => {
  const first = { version: 1, service: "planner", releasedAt: "2026-12-01T00:00:00.000Z", workload: "clip", owner: { ...obligation.currentProcessIdentity(), restores: true, instance: "a" } };
  const newer = { ...first, releasedAt: "2026-12-01T00:05:00.000Z", workload: "still" };
  obligation.writePlannerRestoreObligation(newer);
  obligation.clearPlannerRestoreObligation(first);
  assert.equal(obligation.readPlannerRestoreObligation()?.workload, "still");
  obligation.clearPlannerRestoreObligation(newer);
  assert.equal(obligation.readPlannerRestoreObligation(), null);
});
