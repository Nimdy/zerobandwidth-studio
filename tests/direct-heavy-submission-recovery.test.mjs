/*
 * REPOINTED 2026-08-18. These called `putDirectHeavySubmission`, a thin wrapper
 * over `putDirectHeavyWatch` that supplied `lifecycle: "prompt"` and
 * `submission: "submitting"`. No product code called the wrapper — the live
 * direct-heavy routes call `putDirectHeavyWatch` directly — so the wrapper was
 * deleted and these now write the same record the routes write, with the two
 * fields stated rather than defaulted.
 *
 * The properties under test are unchanged and still live: a "submitting" cursor
 * is not release authority, acceptance makes absence terminal, and a durable
 * cursor blocks maintenance from deleting a slot out from under it.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cockpit-direct-submission-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "guardian.db");

const {
  acceptDirectHeavySubmission,
  putDirectHeavyWatch,
  readDirectHeavyWatches,
  takeDirectHeavyWatch,
} = await import("@/lib/projects/direct-heavy-registry");
const watcherModule = await import("@/lib/projects/direct-heavy-watcher");
const {
  directSubmissionAbsenceEligible,
} = watcherModule;
const { withDirectHeavyGpu } = await import("@/lib/projects/gpu-busy");
const { ComfyError, ComfyPromptSubmissionAmbiguousError } = await import("@/lib/comfy/client");
const {
  claimLtxSlotGuarded,
  ltxInFlight,
  releaseLtxSlot,
} = await import("@/lib/comfy/ltx-lock");
const {
  DestructiveMaintenanceBusyError,
  withLibraryDestructiveMaintenance,
} = await import("@/lib/projects/destructive-admission");

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("direct handoff persists a submitting cursor before the route can cross POST", async () => {
  let watched = null;
  const result = await withDirectHeavyGpu(
    "Legacy single prompt",
    async (lease) => {
      lease.handoff("deterministic-prompt");
      const staged = readDirectHeavyWatches().find(
        (record) => record.ownerId === "deterministic-prompt",
      );
      assert.equal(staged?.submission, "submitting");
      assert.equal(ltxInFlight(Date.now())?.promptId, "deterministic-prompt");
      return "queued";
    },
    {
      ownerId: "direct-prep",
      inspectQueueSafety: async () => ({ safe: true }),
      startAttachedPromptWatch: (input) => {
        watched = input;
      },
    },
  );

  assert.deepEqual(result, { admitted: true, value: "queued" });
  assert.equal(watched?.promptId, "deterministic-prompt");
  takeDirectHeavyWatch("deterministic-prompt");
  releaseLtxSlot("deterministic-prompt");
});

test("submitting absence is never release authority; acceptance makes absence terminal", () => {
  const startedAt = "2026-01-01T00:00:00.000Z";
  const base = {
    ownerId: "cursor",
    promptId: "cursor",
    label: "Cursor",
    startedAt,
    lifecycle: "prompt",
    submission: "submitting",
  };
  const t0 = Date.parse(startedAt);
  assert.equal(directSubmissionAbsenceEligible(base, t0 + 59_999), false);
  assert.equal(directSubmissionAbsenceEligible(base, t0 + 60_000), false);
  assert.equal(directSubmissionAbsenceEligible(base, t0 + 60 * 60_000), false);

  putDirectHeavyWatch({ ...base, lifecycle: "prompt", submission: "submitting" });
  assert.equal(acceptDirectHeavySubmission("cursor")?.submission, "accepted");
  assert.equal(
    directSubmissionAbsenceEligible(
      readDirectHeavyWatches().find((record) => record.ownerId === "cursor"),
      t0,
    ),
    true,
  );
  takeDirectHeavyWatch("cursor");
});

test("an ambiguous direct POST never upgrades its cursor to accepted", async () => {
  let resumed = null;
  await assert.rejects(
    withDirectHeavyGpu(
      "Ambiguous direct prompt",
      async (lease) => {
        lease.handoff("ambiguous-direct-prompt");
        throw new ComfyPromptSubmissionAmbiguousError(
          "response lost after POST",
          "ambiguous-direct-prompt",
        );
      },
      {
        ownerId: "ambiguous-direct-prep",
        inspectQueueSafety: async () => ({ safe: true }),
        cancelAttachedPrompt: async () => undefined,
        startAmbiguousPromptWatch: (input) => {
          resumed = input;
        },
      },
    ),
    ComfyPromptSubmissionAmbiguousError,
  );
  const record = readDirectHeavyWatches().find(
    (candidate) => candidate.ownerId === "ambiguous-direct-prompt",
  );
  assert.equal(resumed?.promptId, "ambiguous-direct-prompt");
  assert.equal(record?.submission, "submitting");
  assert.equal(directSubmissionAbsenceEligible(record, Date.now() + 86_400_000), false);
  assert.equal(ltxInFlight(Date.now())?.promptId, "ambiguous-direct-prompt");
  takeDirectHeavyWatch("ambiguous-direct-prompt");
  releaseLtxSlot("ambiguous-direct-prompt");
});

test("a definitive workflow rejection atomically drops cursor and slot", async () => {
  let cancelled = 0;
  await assert.rejects(
    withDirectHeavyGpu(
      "Rejected direct prompt",
      async (lease) => {
        lease.handoff("rejected-direct-prompt");
        throw new ComfyError("ComfyUI rejected the workflow: HTTP 400", 502);
      },
      {
        ownerId: "rejected-direct-prep",
        inspectQueueSafety: async () => ({ safe: true }),
        cancelAttachedPrompt: async () => {
          cancelled += 1;
        },
      },
    ),
    ComfyError,
  );
  assert.equal(cancelled, 0);
  assert.equal(
    readDirectHeavyWatches().some(
      (candidate) => candidate.ownerId === "rejected-direct-prompt",
    ),
    false,
  );
  assert.equal(ltxInFlight(Date.now()), null);
});

test("a stale-looking slot with a durable direct cursor blocks global maintenance", async () => {
  const old = 1_000;
  assert.equal(
    claimLtxSlotGuarded("surviving-prompt", "Surviving prompt", old).claimed,
    true,
  );
  putDirectHeavyWatch({
    lifecycle: "prompt",
    submission: "submitting",
    ownerId: "surviving-prompt",
    promptId: "surviving-prompt",
    label: "Surviving prompt",
    startedAt: new Date(old).toISOString(),
  });

  await assert.rejects(
    withLibraryDestructiveMaintenance("character-1", "Delete character", async () => true),
    (error) => error instanceof DestructiveMaintenanceBusyError,
  );
  assert.equal(
    ltxInFlight(Date.now())?.promptId,
    "surviving-prompt",
    "maintenance must renew durable ownership before stale-take inspection",
  );

  takeDirectHeavyWatch("surviving-prompt");
  releaseLtxSlot("surviving-prompt");
});

test("a durable cursor with a missing slot fails closed instead of authorizing deletion", async () => {
  putDirectHeavyWatch({
    lifecycle: "prompt",
    submission: "submitting",
    ownerId: "missing-slot-prompt",
    promptId: "missing-slot-prompt",
    label: "Missing slot prompt",
    startedAt: new Date(1_000).toISOString(),
  });
  await assert.rejects(
    withLibraryDestructiveMaintenance("item-1", "Delete item", async () => true),
    (error) =>
      error instanceof DestructiveMaintenanceBusyError
      && /reconciled/i.test(error.message),
  );
  takeDirectHeavyWatch("missing-slot-prompt");
});

test("an HMR module copy sees the same live external orchestrator", async () => {
  const ownerId = "hmr-external-owner";
  assert.equal(claimLtxSlotGuarded(ownerId, "HMR external", Date.now()).claimed, true);
  watcherModule.beginExternalDirectHeavyLease({
    ownerId,
    promptId: "hmr-external-prompt",
    label: "HMR external",
  });
  const secondModule = await import(
    `${new URL("../lib/projects/direct-heavy-watcher.ts", import.meta.url).href}?hmr=${Date.now()}`
  );
  assert.equal(secondModule.hasLiveExternalDirectHeavyLease(ownerId), true);
  secondModule.reconcileDirectHeavyWatches();
  assert.equal(ltxInFlight(Date.now())?.promptId, ownerId);
  watcherModule.clearExternalDirectHeavyLease(ownerId);
  releaseLtxSlot(ownerId);
});

test("external cleanup failure retains durable ownership and can be retried", async () => {
  const ownerId = "external-cleanup-retry";
  assert.equal(claimLtxSlotGuarded(ownerId, "External cleanup", Date.now()).claimed, true);
  watcherModule.beginExternalDirectHeavyLease({
    ownerId,
    promptId: "external-cleanup-prompt",
    label: "External cleanup",
  });

  assert.equal(
    await watcherModule.settleExternalDirectHeavyLease(ownerId, async () => {
      throw new Error("free transport failed");
    }),
    false,
  );
  assert.equal(watcherModule.hasLiveExternalDirectHeavyLease(ownerId), false);
  assert.equal(
    readDirectHeavyWatches().find((record) => record.ownerId === ownerId)?.lifecycle,
    "external",
  );
  assert.equal(ltxInFlight(Date.now())?.promptId, ownerId);

  let cleanupCalls = 0;
  assert.equal(
    await watcherModule.settleExternalDirectHeavyLease(ownerId, async () => {
      cleanupCalls += 1;
    }),
    true,
  );
  assert.equal(cleanupCalls, 1);
  assert.equal(
    readDirectHeavyWatches().some((record) => record.ownerId === ownerId),
    false,
  );
  assert.equal(ltxInFlight(Date.now()), null);
});

test("external registration persists recovery authority before publishing liveness", async () => {
  const source = await fs.promises.readFile(
    new URL("../lib/projects/direct-heavy-watcher.ts", import.meta.url),
    "utf8",
  );
  for (const functionName of [
    "beginExternalDirectHeavyLease",
    "beginExternalDirectHeavySubmission",
  ]) {
    const start = source.indexOf(`export function ${functionName}`);
    const end = source.indexOf("\n}\n", start);
    const body = source.slice(start, end);
    assert.ok(start >= 0, `${functionName} must exist`);
    // Ordered AND present. As `indexOf(a) < indexOf(b)` this passed when
    // putDirectHeavyWatch was DELETED, because indexOf returns -1 -- the durable
    // write disappearing made the "persist first" guard pass.
    assertOrdered(body, ["putDirectHeavyWatch(", "liveExternalLeases.add("], {
      label: `${functionName} must persist before publishing process-local liveness`,
    });
  }
});

test("external accepted failure keeps the external recovery lane", async () => {
  let ordinaryWatchStarts = 0;
  await assert.rejects(
    withDirectHeavyGpu(
      "External orchestration",
      async (lease) => {
        lease.handoff("external-orchestrator-prompt", { watchTerminal: false });
        throw new Error("orchestrator installation failed");
      },
      {
        ownerId: "external-orchestrator-prep",
        inspectQueueSafety: async () => ({ safe: true }),
        startAttachedPromptWatch: () => {
          ordinaryWatchStarts += 1;
        },
      },
    ),
    /orchestrator installation failed/,
  );
  assert.equal(ordinaryWatchStarts, 0);
  const record = readDirectHeavyWatches().find(
    (candidate) => candidate.ownerId === "external-orchestrator-prompt",
  );
  assert.equal(record?.lifecycle, "external");
  assert.equal(ltxInFlight(Date.now())?.promptId, "external-orchestrator-prompt");
  takeDirectHeavyWatch("external-orchestrator-prompt");
  releaseLtxSlot("external-orchestrator-prompt");
});
