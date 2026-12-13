import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "location-workflow-package-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = tmp;

const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { cockpitDb } = await import("@/lib/server/sqlite");
const jobs = await import("@/lib/projects/gpu-job-store");
const locations = await import("@/lib/projects/location-store");
const contract = await import("@/lib/projects/location-workflow-package-contract");
const server = await import("@/lib/projects/location-workflow-package-server");
const { prepareWorkflowPackageGenerationReceipt } = await import(
  "@/lib/receipts/workflow-package"
);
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
  return contract.parseLocationEstablishingWorkflowPackageRequest(JSON.stringify(value));
}

async function newLocation(suffix, patch = {}) {
  const location = await locations.createLocation({
    name: `Location ${suffix}`,
    description: `Exact empty location description ${suffix}.`,
  });
  return Object.keys(patch).length > 0
    ? locations.updateLocation(location.id, patch)
    : location;
}

function receiptEvents(runId) {
  return db.prepare(
    "SELECT COUNT(*) AS count FROM generation_receipt_events WHERE run_id = ?",
  ).get(runId).count;
}

test("admission atomically prepares nine receipt links, claims, activates, and preserves prior output", async () => {
  const priorImage = {
    filename: "prior.png",
    subfolder: "location-library/prior",
    type: "output",
  };
  const location = await newLocation("happy", { image: priorImage });
  let workerKicks = 0;
  const projection = await server.admitLocationEstablishingWorkflowPackage(
    {
      locationId: location.id,
      intent: exactIntent({
        prompt: "  exact operator establishing prompt  ",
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
  assert.equal(projection.location.promptId, projection.run.id);
  assert.deepEqual(projection.location.image, priorImage);
  assert.equal(workerKicks, 1);
  assert.equal(receiptEvents(projection.run.id), 9);

  const job = jobs.getJob(projection.run.id);
  const payload = contract.assertLocationEstablishingWorkflowPackagePayload(job.payload);
  assert.equal(payload.bindings[0].value, "  exact operator establishing prompt  ");
  assert.equal(payload.bindings.find((binding) => binding.slotId === "seed").value, 43);
  assert.deepEqual(payload.intent, {
    prompt: "  exact operator establishing prompt  ",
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

test("source divergence after durable preparation terminalizes without queueing", async () => {
  const location = await newLocation("diverged");
  let workerKicks = 0;
  await assert.rejects(
    server.admitLocationEstablishingWorkflowPackage(
      { locationId: location.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => { workerKicks += 1; },
        async claimLocation(id, runId, sourceSha256) {
          await locations.updateLocation(id, { description: "Changed after snapshot." });
          return locations.claimLocationEstablishingRender(id, runId, sourceSha256);
        },
      },
    ),
    (error) => {
      assert.ok(
        error instanceof server.LocationEstablishingWorkflowPackageAdmissionError,
      );
      assert.equal(error.code, "source-conflict");
      assert.equal(error.status, 409);
      return true;
    },
  );
  const job = jobs.latestWorkflowPackageJobForResource("location", location.id);
  assert.equal(job.status, "failed");
  assert.equal(receiptEvents(job.id), 9);
  assert.equal((await locations.getLocation(location.id)).promptId, null);
  assert.equal(workerKicks, 0);
});

test("admission rejects a compiler manifest mismatch before creating a Run", async () => {
  const location = await newLocation("manifest-mismatch");
  let created = false;
  await assert.rejects(
    server.admitLocationEstablishingWorkflowPackage(
      { locationId: location.id, intent: exactIntent() },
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
  assert.equal(
    jobs.latestWorkflowPackageJobForResource("location", location.id),
    null,
  );
});

test("activation failure releases only its matching owner and preserves the current image", async () => {
  const priorImage = {
    filename: "known-good.png",
    subfolder: "location-library/good",
    type: "output",
  };
  const location = await newLocation("activation", {
    image: priorImage,
    imageRunId: "known-good-run",
  });

  await assert.rejects(
    server.admitLocationEstablishingWorkflowPackage(
      { locationId: location.id, intent: exactIntent() },
      {
        compile: compileFixture,
        ensureWorker: () => assert.fail("worker must not start"),
        activate: () => null,
      },
    ),
    (error) => {
      assert.ok(
        error instanceof server.LocationEstablishingWorkflowPackageAdmissionError,
      );
      assert.equal(error.status, 409);
      return true;
    },
  );

  const observed = await locations.getLocation(location.id);
  const job = jobs.latestWorkflowPackageJobForResource("location", location.id);
  assert.equal(job.status, "failed");
  assert.equal(observed.promptId, null);
  assert.equal(observed.lastRenderRunId, job.id);
  assert.match(observed.renderError, /could not activate/i);
  assert.deepEqual(observed.image, priorImage);
  assert.equal(observed.imageRunId, "known-good-run");
});

test("receipt initialization failure rolls back both Run and receipt before location ownership", async () => {
  const location = await newLocation("receipt-rollback");
  let initializedRunId = null;
  let workerKicks = 0;

  await assert.rejects(
    server.admitLocationEstablishingWorkflowPackage(
      { locationId: location.id, intent: exactIntent() },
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
      assert.ok(
        error instanceof server.LocationEstablishingWorkflowPackageAdmissionError,
      );
      assert.equal(error.code, "internal");
      return true;
    },
  );

  assert.ok(initializedRunId);
  assert.equal(jobs.getJob(initializedRunId), null);
  assert.equal(receiptEvents(initializedRunId), 0);
  assert.equal((await locations.getLocation(location.id)).promptId, null);
  assert.equal(workerKicks, 0);
});

test("projection is read-only and exposes the exact durable settings", async () => {
  const location = await newLocation("projection");
  const admitted = await server.admitLocationEstablishingWorkflowPackage(
    { locationId: location.id, intent: exactIntent({ seed: 99 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const locationsPath = path.join(tmp, "locations.json");
  const beforeLocations = await fs.readFile(locationsPath, "utf8");
  const beforeEvents = receiptEvents(admitted.runId);
  const beforeJob = jobs.getJob(admitted.runId);

  const first = await server.projectLocationEstablishingWorkflowPackage(location.id);
  const second = await server.projectLocationEstablishingWorkflowPackage(location.id);

  assert.deepEqual(second, first);
  assert.equal(first.phase, "queued");
  assert.equal(first.run.packageId, "z-image-turbo");
  assert.equal(
    first.run.revisionId,
    contract.LOCATION_ESTABLISHING_PACKAGE_REVISION,
  );
  assert.equal(first.run.recipeId, "location-establishing");
  assert.equal(first.run.recipeVersion, "1");
  assert.equal(first.run.receiptPath, `/runs/${admitted.runId}`);
  assert.equal(
    first.run.bindings.find((binding) => binding.slotId === "prompt").value,
    contract.compileLocationEstablishingPrompt(location.description),
  );
  assert.equal(await fs.readFile(locationsPath, "utf8"), beforeLocations);
  assert.equal(receiptEvents(admitted.runId), beforeEvents);
  assert.deepEqual(jobs.getJob(admitted.runId), beforeJob);
});

test("projection preserves a historical v1 location Run without inventing model verification", async () => {
  const location = await newLocation("legacy-projection");
  const admitted = await server.admitLocationEstablishingWorkflowPackage(
    { locationId: location.id, intent: exactIntent({ seed: 100 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const current = jobs.getJob(admitted.runId);
  const payload = structuredClone(current.payload);
  payload.contractVersion = 1;
  delete payload.modelManifest;
  const projection = await server.projectLocationEstablishingWorkflowPackage(
    location.id,
    {
      getLocation: locations.getLocation,
      activeJob: () => ({ ...current, payload }),
      latestJob: () => null,
    },
  );
  assert.equal(projection.phase, "queued");
  assert.equal(projection.error, null);
  assert.equal(projection.run.packageId, "z-image-turbo");
  assert.equal(projection.run.recipeId, contract.LOCATION_ESTABLISHING_RECIPE_ID);
});

test("projection reports exact resource settlement as finalizing until cleanup terminalizes the Run", async () => {
  const location = await newLocation("finalizing");
  const admitted = await server.admitLocationEstablishingWorkflowPackage(
    { locationId: location.id, intent: exactIntent({ seed: 101 }) },
    { compile: compileFixture, ensureWorker: () => undefined },
  );
  const active = {
    ...jobs.getJob(admitted.runId),
    status: "running",
    startedAt: new Date().toISOString(),
  };
  const adopted = {
    ...admitted.location,
    image: {
      filename: "establishing_00001_.png",
      subfolder: `location-library/${location.id}/establishing`,
      type: "output",
    },
    promptId: null,
    imageRunId: admitted.runId,
    lastRenderRunId: admitted.runId,
  };
  const projection = await server.projectLocationEstablishingWorkflowPackage(
    location.id,
    {
      getLocation: async () => adopted,
      activeJob: () => active,
      latestJob: () => null,
    },
  );
  assert.equal(projection.phase, "finalizing");
  assert.equal(projection.error, null);
  assert.equal(projection.run.status, "running");
  assert.equal(projection.location.imageRunId, admitted.runId);
});
