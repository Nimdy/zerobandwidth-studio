import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  ltxAdmissionState,
  ltxReferenceSnapshotV3,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-render-failed-owner-route-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");

const jobs = await import("@/lib/projects/gpu-job-store");
const receipts = await import("@/lib/receipts/ltx-reference");
const { reportLostRender } = await import("@/lib/projects/render-failed-server");

function createReferenceJob(shotId, outputPrefix) {
  const referenceSnapshot = ltxReferenceSnapshotV3({
    projectId: "project-1",
    shotId,
    prompt: "The subject walks through steady light.",
    seed: 42,
    sourceKeyframe: ref("source.png", "reference"),
    frozenKeyframe: { ...ref("ltx_reference_owner.png"), type: "input" },
    sourceKeyframeIdentity: { sha256: "a".repeat(64), byteLength: 12_345 },
    admissionState: ltxAdmissionState(),
    outputPrefix,
  });
  return jobs.createRenderStageJob({
    projectId: "project-1",
    shotId,
    stage: "clip",
    lane: "ltx-template-reference",
    referenceSnapshot,
  });
}

const jobA = createReferenceJob("shot-a", "video/owner-route/reference");
const jobB = createReferenceJob("shot-b", "video/owner-route/reference-b");
await fs.mkdir(process.env.ZB_TEST_PROJECT_DATA_DIR, { recursive: true });
await fs.writeFile(
  path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"),
  JSON.stringify({
    projects: [
      mkProject([
        {
          ...mkShot({ id: "shot-a", status: "rendering", stage: "clip" }),
          promptId: jobA.id,
        },
        {
          ...mkShot({ id: "shot-b", status: "rendering", stage: "clip" }),
          promptId: jobB.id,
        },
      ], { id: "project-1", slug: "owner-route" }),
    ],
    __itemsMigrated: true,
  }),
  "utf8",
);
for (const job of [jobA, jobB]) {
  const identity = { id: job.id, projectId: job.projectId, shotId: job.shotId };
  assert.equal(jobs.recordLtxReferenceShotClaim(identity)?.status, "admitting");
  assert.equal(jobs.activateLtxReferenceJob(identity)?.status, "queued");
}

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("shot A cannot request a safe stop for shot B's reference Run", async () => {
  const report = await reportLostRender("project-1", "shot-a", jobB.id);

  assert.equal(report.responseStatus, 202);
  assert.equal(report.applied, false);
  assert.equal(report.stopRequested, false);
  assert.equal(report.shot.id, "shot-a");
  assert.equal(jobs.getJob(jobB.id).stopRequested, false);
  assert.equal(jobs.getJob(jobA.id).stopRequested, false);
});

test("the route delegates stop authority and cannot mutate jobs directly", async () => {
  const source = await fs.readFile(
    new URL(
      "../app/api/projects/[projectId]/shots/[shotId]/render-failed/route.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(source, /reportLostRender\(projectId, shotId, body\.promptId\)/);
  assert.doesNotMatch(source, /requestStopJob|commitOwnedRenderPatch/);
});
