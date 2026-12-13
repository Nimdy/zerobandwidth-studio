import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-destructive-maintenance-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { cockpitDb } = await import("@/lib/server/sqlite");
const { ltxInFlight, claimLtxSlot, releaseLtxSlot } = await import("@/lib/comfy/ltx-lock");
const {
  DestructiveMaintenanceBusyError,
  withProjectDestructiveMaintenance,
  withShotDestructiveMaintenance,
} = await import("@/lib/projects/destructive-admission");
const {
  createRenderBatchJob,
  insertHistoricalRenderChainJobForTests,
  createRenderStageJob,
} = await import("@/lib/projects/gpu-job-store");

const project = mkProject(
  [mkShot({ id: "shot-1" }), mkShot({ id: "shot-2" })],
  { id: "project-1", slug: "maintenance" },
);
const SAFE_QUEUE = { inspectQueueSafety: async () => ({ safe: true }) };

async function writeProject() {
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
}

async function writeIngredients(renders = []) {
  await fs.writeFile(
    path.join(tmp, "ingredients-renders.json"),
    JSON.stringify({ renders }),
    "utf8",
  );
}

function clearLedger() {
  cockpitDb().prepare("DELETE FROM cockpit_jobs").run();
  cockpitDb().prepare("DELETE FROM cockpit_kv WHERE key = 'ltx-slot'").run();
}

beforeEach(async () => {
  clearLedger();
  await writeProject();
  await writeIngredients();
});

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("active effect ownership blocks shot and project destruction even when db.json is idle", async () => {
  await writeIngredients([
    {
      id: "effect-1",
      promptId: "effect-prompt",
      prompt: "water",
      effectId: "water",
      shotId: "shot-1",
      video: null,
      status: "rendering",
      createdAt: "2026-07-13T00:00:00.000Z",
      updatedAt: "2026-07-13T00:00:00.000Z",
    },
  ]);

  let ran = false;
  await assert.rejects(
    withShotDestructiveMaintenance("project-1", "shot-1", "Delete shot", async () => {
      ran = true;
    }, SAFE_QUEUE),
    (error) => {
      assert.equal(error instanceof DestructiveMaintenanceBusyError, true);
      assert.deepEqual(error.activeShotIds, ["shot-1"]);
      return true;
    },
  );
  assert.equal(ran, false);

  await assert.rejects(
    withProjectDestructiveMaintenance("project-1", "Delete project", async () => {
      ran = true;
    }, SAFE_QUEUE),
    DestructiveMaintenanceBusyError,
  );
  assert.equal(ran, false);
  assert.equal(ltxInFlight(Date.now()), null, "a refused maintenance check releases its slot");
});

test("an active parent batch blocks deleting a target shot between child jobs", async () => {
  createRenderBatchJob("project-1", "generate-all", ["shot-1", "shot-2"]);

  await assert.rejects(
    withShotDestructiveMaintenance("project-1", "shot-1", "Delete shot", async () => {}, SAFE_QUEUE),
    (error) => {
      assert.equal(error instanceof DestructiveMaintenanceBusyError, true);
      assert.deepEqual(error.activeShotIds, ["shot-1"]);
      assert.equal(error.activeJobs[0].kind, "render-batch");
      assert.match(error.activeJobs[0].status, /queued|running/);
      return true;
    },
  );
});

test("the maintenance slot blocks render-job insertion in the same SQLite admission domain", async () => {
  await withProjectDestructiveMaintenance("project-1", "Replace storyboard", async () => {
    assert.match(ltxInFlight(Date.now())?.promptId ?? "", /^maintenance:/);
    assert.throws(
      () => createRenderStageJob({
        projectId: "project-1",
        shotId: "shot-1",
        stage: "keyframe",
      }),
      /MAINTENANCE_IN_PROGRESS/,
    );
    assert.throws(
      () => createRenderBatchJob("project-1", "generate-all", ["shot-1"]),
      /MAINTENANCE_IN_PROGRESS/,
    );
    assert.throws(
      () => insertHistoricalRenderChainJobForTests({
        projectId: "project-1",
        shotId: "shot-1",
        engine: "motion",
        targetSec: 8,
        fps: 24,
      }),
      /MAINTENANCE_IN_PROGRESS/,
    );
  }, SAFE_QUEUE);

  assert.equal(ltxInFlight(Date.now()), null);
  const admitted = createRenderStageJob({
    projectId: "project-1",
    shotId: "shot-1",
    stage: "keyframe",
  });
  assert.equal(admitted.status, "queued");
});

test("an already-owned heavy slot prevents destructive admission", async () => {
  assert.equal(claimLtxSlot("live-effect", "Water effect", Date.now()), true);
  let ran = false;
  await assert.rejects(
    withProjectDestructiveMaintenance("project-1", "Delete project", async () => {
      ran = true;
    }, SAFE_QUEUE),
    DestructiveMaintenanceBusyError,
  );
  assert.equal(ran, false);
  assert.equal(ltxInFlight(Date.now())?.promptId, "live-effect");
  releaseLtxSlot("live-effect");
});

test("an unreadable effect store fails closed", async () => {
  await fs.writeFile(path.join(tmp, "ingredients-renders.json"), "{not-json", "utf8");
  let ran = false;
  await assert.rejects(
    withProjectDestructiveMaintenance("project-1", "Delete project", async () => {
      ran = true;
    }, SAFE_QUEUE),
    /could not be verified/i,
  );
  assert.equal(ran, false);
  assert.equal(ltxInFlight(Date.now()), null);
});

test("a raw manual ComfyUI queue blocks maintenance after the mutex claim", async () => {
  let ran = false;
  await assert.rejects(
    withProjectDestructiveMaintenance(
      "project-1",
      "Replace project inputs",
      async () => {
        ran = true;
      },
      {
        inspectQueueSafety: async () => ({
          safe: false,
          reason: "ComfyUI already has a manual workflow queued/running.",
          promptIds: ["manual-8188"],
        }),
      },
    ),
    (error) =>
      error instanceof DestructiveMaintenanceBusyError
      && /manual workflow/i.test(error.message),
  );
  assert.equal(ran, false);
  assert.equal(ltxInFlight(Date.now()), null);
});

test("an unreadable raw ComfyUI queue fails maintenance closed", async () => {
  let ran = false;
  await assert.rejects(
    withProjectDestructiveMaintenance(
      "project-1",
      "Replace project inputs",
      async () => {
        ran = true;
      },
      {
        inspectQueueSafety: async () => ({
          safe: false,
          reason: "ComfyUI queue state could not be verified.",
        }),
      },
    ),
    DestructiveMaintenanceBusyError,
  );
  assert.equal(ran, false);
  assert.equal(ltxInFlight(Date.now()), null);
});

test("a live render on ANY shot blocks destroying the project it belongs to", async () => {
  /*
   * PROJECT SCOPE HAD NO BEHAVIOURAL TEST. Added 2026-08-23 after a mutation
   * proved it: making `activeJobs()` return [] for the entire project arm left
   * the WHOLE 2026-test suite green. Only shot scope was covered.
   *
   * The tests that looked like project-scope coverage all reject through a
   * different blocker -- the LTX slot, the Ingredients store, the ComfyUI queue
   * -- so the job-ledger path was reachable in exactly one direction nobody
   * checked. A producer could delete a project, replace its lead character, or
   * replace the storyboard while a render was in flight.
   *
   * The shot chosen is deliberately NOT the one a shot-scope test would use:
   * project scope must own every shot in the project, so a job on shot-2 has to
   * block project destruction even though nothing names the project directly.
   */
  await writeProject();
  await writeIngredients();

  const live = createRenderStageJob({
    projectId: "project-1",
    shotId: "shot-2",
    stage: "clip",
  });
  assert.equal(live.status, "queued", "the fixture job must be in an ACTIVE status");

  let ran = false;
  await assert.rejects(
    withProjectDestructiveMaintenance("project-1", "Delete project", async () => {
      ran = true;
    }, SAFE_QUEUE),
    DestructiveMaintenanceBusyError,
    "a queued render in this project must refuse destruction",
  );
  assert.equal(ran, false, "the destructive body must not run");
});

test("a live render in ANOTHER project does not block this one", async () => {
  /*
   * The other half, and the reason the first test is not satisfied by a blanket
   * refusal. A guard that blocks everything is as wrong as one that blocks
   * nothing -- it would make the cockpit unusable the moment any render ran
   * anywhere, and someone would then weaken it rather than narrow it.
   */
  await writeProject();
  await writeIngredients();

  const elsewhere = createRenderStageJob({
    projectId: "project-OTHER",
    shotId: "shot-9",
    stage: "clip",
  });
  assert.equal(elsewhere.status, "queued");

  let ran = false;
  await withProjectDestructiveMaintenance("project-1", "Delete project", async () => {
    ran = true;
  }, SAFE_QUEUE);
  assert.equal(ran, true, "another project's render must not block this project");
});
