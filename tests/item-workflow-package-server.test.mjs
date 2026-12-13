import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "item-workflow-package-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const items = await import("@/lib/projects/item-store");
const contract = await import("@/lib/projects/item-workflow-package-contract");
const server = await import("@/lib/projects/item-workflow-package-server");
const { prepareWorkflowPackageGenerationReceipt } = await import("@/lib/receipts/workflow-package");
const { readGenerationReceipt, readGenerationReceiptRunAuthority } = await import(
  "@/lib/receipts/read"
);

const zImageEntry = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "z-image-turbo");
assert.ok(zImageEntry);
const sovereignFixture = { ...zImageEntry, operationalStatus: "sovereign" };
const compileFixture = (request) => compileWorkflowPackage(request, {
  manifest: [sovereignFixture],
});
const db = cockpitDb();

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

function exactIntent(value = {}) {
  return contract.parseItemWorkflowPackageRequest(JSON.stringify(value));
}

async function newItem(suffix, patch = {}) {
  const item = await items.createItem({
    type: "prop",
    name: `Item ${suffix}`,
    description: `Exact description ${suffix}.`,
  });
  return Object.keys(patch).length > 0
    ? items.updateItem(item.id, patch)
    : item;
}

function receiptEvents(runId) {
  return db.prepare(
    "SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?",
  ).get(runId).count;
}

test("admission atomically prepares nine receipt links, claims, activates, and preserves prior output", async () => {
  const priorImage = {
    filename: "prior.png",
    subfolder: "item-library/prior",
    type: "output",
  };
  const item = await newItem("happy", { image: priorImage });
  let workerKicks = 0;
  const projection = await server.admitItemWorkflowPackage(
    {
      itemId: item.id,
      intent: exactIntent({
        prompt: "  exact operator prompt  ",
        seed: 43,
        width: 1536,
        height: 1024,
      }),
    },
    {
      compile: compileFixture,
      ensureWorker: () => { workerKicks += 1; },
    },
  );

  assert.equal(projection.phase, "queued");
  assert.equal(projection.run.status, "queued");
  assert.equal(projection.runId, projection.run.id);
  assert.equal(projection.item.promptId, projection.run.id);
  assert.deepEqual(projection.item.image, priorImage);
  assert.equal(workerKicks, 1);
  assert.equal(receiptEvents(projection.run.id), 9);

  const job = jobs.getJob(projection.run.id);
  const payload = contract.assertItemWorkflowPackagePayload(job.payload);
  assert.equal(payload.bindings[0].value, "  exact operator prompt  ");
  assert.equal(payload.bindings.find((binding) => binding.slotId === "seed").value, 43);
  assert.deepEqual(payload.intent, {
    prompt: "  exact operator prompt  ",
    seed: 43,
    width: 1536,
    height: 1024,
  });
  assert.deepEqual(
    readGenerationReceipt(projection.run.id)
      .links["workflow-package"].latestEvent.payload.resource,
    payload.resource,
  );
  assert.deepEqual(
    readGenerationReceiptRunAuthority(projection.run.id).workflowPackageResource,
    payload.resource,
  );
});

test("receipt initialization failure rolls back both Run and receipt before item ownership", async () => {
  const item = await newItem("receipt-rollback");
  let initializedRunId = null;
  let workerKicks = 0;
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        prepareReceipt(input) {
          initializedRunId = input.runId;
          prepareWorkflowPackageGenerationReceipt(input);
          throw new Error("forced receipt rollback");
        },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ItemWorkflowPackageAdmissionError);
      assert.equal(error.code, "internal");
      return true;
    },
  );
  assert.ok(initializedRunId);
  assert.equal(jobs.getJob(initializedRunId), null);
  assert.equal(receiptEvents(initializedRunId), 0);
  assert.equal((await items.getItem(item.id)).promptId, null);
  assert.equal(workerKicks, 0);
});

test("source divergence after durable preparation terminalizes without queueing", async () => {
  const item = await newItem("diverged");
  let workerKicks = 0;
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        async claimItem(id, runId, sourceSha256) {
          await items.updateItem(id, { description: "Changed after snapshot." });
          return items.claimItemRender(id, runId, sourceSha256);
        },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ItemWorkflowPackageAdmissionError);
      assert.equal(error.code, "source-conflict");
      assert.equal(error.status, 409);
      return true;
    },
  );
  const job = jobs.latestWorkflowPackageJobForResource("item", item.id);
  assert.equal(job.status, "failed");
  assert.equal(receiptEvents(job.id), 9);
  assert.equal((await items.getItem(item.id)).promptId, null);
  assert.equal(workerKicks, 0);
});

test("activation failure compensates only its matching item owner and preserves image", async () => {
  const priorImage = {
    filename: "known-good.png",
    subfolder: "item-library/good",
    type: "output",
  };
  const item = await newItem("activation", { image: priorImage });
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => assert.fail("worker must not start"),
        activate: () => null,
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ItemWorkflowPackageAdmissionError);
      assert.equal(error.status, 409);
      return true;
    },
  );
  const observed = await items.getItem(item.id);
  const job = jobs.latestWorkflowPackageJobForResource("item", item.id);
  assert.equal(job.status, "failed");
  assert.equal(observed.promptId, null);
  assert.equal(observed.lastRenderRunId, job.id);
  assert.match(observed.renderError, /could not activate/i);
  assert.deepEqual(observed.image, priorImage);
});

test("a direct-admission stop racing activation wins and releases the item", async () => {
  const priorImage = {
    filename: "known-good-stop.png",
    subfolder: "item-library/good",
    type: "output",
  };
  const item = await newItem("activation-stop", { image: priorImage });
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => assert.fail("a stopped admission must not start the worker"),
        activate(identity) {
          jobs.requestStopJob(identity.id);
          return jobs.activateWorkflowPackageJob(identity);
        },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ItemWorkflowPackageAdmissionError);
      assert.equal(error.status, 409);
      assert.match(error.message, /stopped before activation/i);
      return true;
    },
  );
  const job = jobs.latestWorkflowPackageJobForResource("item", item.id);
  const observed = await items.getItem(item.id);
  assert.equal(job.status, "stopped");
  assert.equal(observed.promptId, null);
  assert.deepEqual(observed.image, priorImage);
});

test("indeterminate item-store claim leaves admitting evidence for startup replay", async () => {
  const item = await newItem("held");
  let workerKicks = 0;
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        claimItem: async () => { throw new Error("temporary item store read failure"); },
      },
    ),
    (error) => {
      assert.ok(error instanceof server.ItemWorkflowPackageAdmissionError);
      assert.equal(error.code, "admission-held");
      assert.equal(error.status, 503);
      assert.equal(error.projection.phase, "admitting");
      return true;
    },
  );
  const job = jobs.activeWorkflowPackageJobForResource("item", item.id);
  assert.equal(job.status, "admitting");
  assert.equal(receiptEvents(job.id), 9);
  assert.equal((await items.getItem(item.id)).promptId, null);
  assert.equal(workerKicks, 1, "the durable reconciler is kicked after an indeterminate CAS");
  jobs.failWorkflowPackageJobAdmission(
    { id: job.id, resourceType: "item", resourceId: item.id },
    "fixture cleanup",
  );
});

test("a concurrent reconciler activation is accepted instead of compensating a live owner", async () => {
  const item = await newItem("activation-replay");
  let workerKicks = 0;
  const projection = await server.admitItemWorkflowPackage(
    { itemId: item.id, intent: exactIntent({ seed: 8 }) },
    {
      compile: compileFixture,
      ensureWorker: () => { workerKicks += 1; },
      activate(identity) {
        const activated = jobs.activateWorkflowPackageJob(identity);
        assert.equal(activated.status, "queued");
        return null;
      },
    },
  );
  assert.equal(projection.phase, "queued");
  assert.equal(projection.item.promptId, projection.runId);
  assert.equal(jobs.getJob(projection.runId).status, "queued");
  assert.equal((await items.getItem(item.id)).renderError, null);
  assert.equal(workerKicks, 1);
});

test("concurrent admissions produce one active Run and one conflict", async () => {
  const item = await newItem("concurrent");
  let workerKicks = 0;
  const attempt = () => server.admitItemWorkflowPackage(
    { itemId: item.id, intent: exactIntent({ seed: 7 }) },
    {
      compile: compileFixture,
      ensureWorker: () => { workerKicks += 1; },
    },
  );
  const settled = await Promise.allSettled([attempt(), attempt()]);
  assert.equal(settled.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = settled.find((result) => result.status === "rejected");
  assert.ok(rejected.reason instanceof server.ItemWorkflowPackageAdmissionError);
  assert.equal(rejected.reason.status, 409);
  assert.equal(workerKicks, 1);
  assert.equal(
    jobs.listActiveWorkflowPackageJobs().filter(
      (job) => job.resourceType === "item" && job.resourceId === item.id,
    ).length,
    1,
  );
});

test("package compilation failure creates no Run and never claims or starts", async () => {
  const item = await newItem("unverified");
  let claimed = false;
  let workerKicks = 0;
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        compile: async () => { throw new Error("not-sovereign-package"); },
        claimItem: async () => { claimed = true; throw new Error("must not claim"); },
        ensureWorker: () => { workerKicks += 1; },
      },
    ),
    (error) => {
      assert.equal(error.code, "package-unavailable");
      assert.equal(error.status, 503);
      return true;
    },
  );
  assert.equal(jobs.latestWorkflowPackageJobForResource("item", item.id), null);
  assert.equal((await items.getItem(item.id)).promptId, null);
  assert.equal(claimed, false);
  assert.equal(workerKicks, 0);
});

test("admission rejects a compiler manifest mismatch before creating a Run", async () => {
  const item = await newItem("manifest-mismatch");
  let created = false;
  await assert.rejects(
    server.admitItemWorkflowPackage(
      { itemId: item.id, intent: exactIntent() },
      {
        async compile(request) {
          return { ...(await compileFixture(request)), modelManifest: undefined };
        },
        createAdmitting(input) {
          created = true;
          return jobs.createWorkflowPackageJobAdmitting(input);
        },
        ensureWorker: () => undefined,
      },
    ),
    /model.bound|model manifest/i,
  );
  assert.equal(created, false);
  assert.equal(jobs.latestWorkflowPackageJobForResource("item", item.id), null);
});

test("projection is read-only and exposes the exact durable settings", async () => {
  const item = await newItem("projection");
  const admitted = await server.admitItemWorkflowPackage(
    { itemId: item.id, intent: exactIntent({ seed: 99 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const itemsPath = path.join(tmp, "items.json");
  const beforeItems = await fs.readFile(itemsPath, "utf8");
  const beforeEvents = receiptEvents(admitted.runId);
  const beforeJob = jobs.getJob(admitted.runId);

  const first = await server.projectItemWorkflowPackage(item.id);
  const second = await server.projectItemWorkflowPackage(item.id);

  assert.deepEqual(second, first);
  assert.equal(first.phase, "queued");
  assert.equal(first.run.packageId, "z-image-turbo");
  assert.equal(first.run.revisionId, contract.ITEM_REFERENCE_PACKAGE_REVISION);
  assert.equal(first.run.receiptPath, `/runs/${admitted.runId}`);
  assert.equal(
    first.run.bindings.find((binding) => binding.slotId === "prompt").value,
    item.description,
  );
  assert.equal(await fs.readFile(itemsPath, "utf8"), beforeItems);
  assert.equal(receiptEvents(admitted.runId), beforeEvents);
  assert.deepEqual(jobs.getJob(admitted.runId), beforeJob);
});

test("projection preserves a historical v1 item Run without inventing model verification", async () => {
  const item = await newItem("legacy-projection");
  const admitted = await server.admitItemWorkflowPackage(
    { itemId: item.id, intent: exactIntent({ seed: 100 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const current = jobs.getJob(admitted.runId);
  const payload = structuredClone(current.payload);
  payload.contractVersion = 1;
  delete payload.modelManifest;
  const projection = await server.projectItemWorkflowPackage(item.id, {
    getItem: items.getItem,
    activeJob: () => ({ ...current, payload }),
    latestJob: () => null,
  });
  assert.equal(projection.phase, "queued");
  assert.equal(projection.error, null);
  assert.equal(projection.run.packageId, "z-image-turbo");
  assert.equal(projection.run.recipeId, contract.ITEM_REFERENCE_RECIPE_ID);
});

test("projection exposes active worker holds but terminal status wins over stale hold metadata", async () => {
  const item = await newItem("hold-projection");
  const admitted = await server.admitItemWorkflowPackage(
    { itemId: item.id, intent: exactIntent({ seed: 101 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const active = jobs.getJob(admitted.runId);
  const heldJob = {
    ...active,
    status: "running",
    result: {
      ...active.result,
      workflowPackageHold: { reason: "ComfyUI history is temporarily unavailable." },
    },
  };
  const held = await server.projectItemWorkflowPackage(item.id, {
    getItem: items.getItem,
    activeJob: () => heldJob,
    latestJob: () => null,
  });
  assert.equal(held.phase, "held");
  assert.match(held.error, /history is temporarily unavailable/i);

  const failedJob = {
    ...heldJob,
    status: "failed",
    lastError: "Sampler failed.",
    finishedAt: new Date().toISOString(),
  };
  const releasedItem = {
    ...(await items.getItem(item.id)),
    promptId: null,
    lastRenderRunId: failedJob.id,
    renderError: "Sampler failed.",
  };
  const failed = await server.projectItemWorkflowPackage(item.id, {
    getItem: async () => releasedItem,
    activeJob: () => null,
    latestJob: () => failedJob,
  });
  assert.equal(failed.phase, "failed");
  assert.equal(failed.error, "Sampler failed.");
});

test("projection holds a payload whose indexed resource identity disagrees", async () => {
  const item = await newItem("row-mismatch");
  const admitted = await server.admitItemWorkflowPackage(
    { itemId: item.id, intent: exactIntent({ seed: 102 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const mismatched = {
    ...jobs.getJob(admitted.runId),
    resourceId: "another-item",
  };
  const projection = await server.projectItemWorkflowPackage(item.id, {
    getItem: items.getItem,
    activeJob: () => mismatched,
    latestJob: () => null,
  });
  assert.equal(projection.phase, "held");
  assert.match(projection.error, /disagree/i);
});
