import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const DEMO = await import("@/lib/projects/style-demo-server");
const STORE = await import("@/lib/projects/style-store");
const PROJECTS = await import("@/lib/projects/store");
const JOBS = await import("@/lib/projects/gpu-job-store");
const RENDER = await import("@/lib/projects/render-job-server");
const proof = { filename: "chosen.png", subfolder: "", type: "output" };
const other = { filename: "rejected.png", subfolder: "", type: "output" };
await fs.mkdir(process.env.COMFY_OUTPUT_DIR, { recursive: true });
await sharp({ create: { width: 1344, height: 768, channels: 3, background: "#224466" } })
  .png().toFile(path.join(process.env.COMFY_OUTPUT_DIR, proof.filename));
const ARTIFACT = await import("@/lib/projects/local-artifact-identity");
const sourceIdentity = await ARTIFACT.identifyLocalArtifact(proof);

async function fixture() {
  const created = await STORE.createStyle({ name: "Reviewed movement", tags: ["gouache"], styleTags: [], note: "" });
  await STORE.attachStyleProof(created.id, { ref: proof, prompt: "[Tags]: gouache", seed: 77001 });
  const style = { ...await STORE.getStyle(created.id), previews: [{ runId: "newer", ref: other, seed: 42 }] };
  return { style, dependencies: { getStyle: async () => style, findProject: async () => null, identify: async () => sourceIdentity } };
}

test("review names the chosen proof and preserves the artist's exact movement text", async () => {
  const { style, dependencies } = await fixture();
  const exact = "  Track left as the dancer turns once.\nThen hold.  ";
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: exact }, dependencies);
  assert.deepEqual(review.asset, proof);
  assert.equal(review.seed, 77001);
  assert.equal(review.motionPrompt, exact);
  assert.equal(review.sha256, sourceIdentity.sha256);
  assert.equal(review.packageId, "ltx25-i2v-two-stage");
  assert.equal(review.width, 1920);
  assert.equal(review.height, 1088);
});

test("changed opening bytes refuse admission before any Shot or GPU work", async () => {
  const { style, dependencies } = await fixture();
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "The dancer turns once." }, dependencies);
  let writes = 0;
  await assert.rejects(() => DEMO.admitReviewedStyleDemo(style.id, review, {
    ...dependencies, identify: async () => ({ ...sourceIdentity, sha256: "b".repeat(64) }),
    addShot: async () => { writes += 1; throw new Error("unexpected Shot"); },
    enqueue: async () => { writes += 1; throw new Error("unexpected GPU admission"); },
  }), /changed.*review|review.*changed/i);
  assert.equal(writes, 0);
});

test("a reviewed admission stores its exact Run and a fresh Shot with unchanged motion", async () => {
  const { style } = await fixture();
  let admissions = 0;
  const dependencies = {
    identify: async () => sourceIdentity,
    prepareOpening: async () => proof,
    enqueue: async ({ projectId, shotId }, hooks) => {
      return RENDER.enqueueRenderStageJob({ projectId, shotId, stage: "clip" },
        { ...hooks, startGpuWorker: () => { admissions += 1; } });
    },
  };
  const exact = "  Orbit right while the dancer raises her hand.  ";
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: exact }, dependencies);
  const state = await DEMO.admitReviewedStyleDemo(style.id, review, dependencies);
  assert.equal(admissions, 1);
  assert.equal(state.run.phase, "queued");
  assert.equal(state.run.motionPrompt, exact);
  const shot = (await PROJECTS.getProject(state.run.projectId)).shots.find(s => s.id === state.run.shotId);
  assert.equal(shot.motionPrompt, exact);
  assert.equal(shot.durationSeconds, review.seconds);
  assert.equal(shot.ltxPackageId, review.packageId);
  assert.equal((await STORE.getStyle(style.id)).demoRun.runId, state.run.runId);
  const refreshed = await DEMO.projectStyleDemo(style.id);
  assert.equal(refreshed.run.runId, state.run.runId);
  assert.equal(refreshed.run.phase, "queued");
  assert.equal(admissions, 1, "reading durable status must never submit work");
  JOBS.updateJob(state.run.runId, { status: "failed", lastError: "Guardian refused the residency transition." });
  const failed = await DEMO.projectStyleDemo(style.id);
  assert.equal(failed.run.phase, "failed");
  assert.match(failed.run.error, /Guardian refused/);
  assert.equal(admissions, 1);
  const reviewedAgain = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "Hold the camera while the dancer bows." }, dependencies);
  const second = await DEMO.admitReviewedStyleDemo(style.id, reviewedAgain.review, dependencies);
  assert.notEqual(second.run.shotId, state.run.shotId);
  assert.equal(second.run.motionPrompt, "Hold the camera while the dancer bows.");
  assert.equal((await PROJECTS.getProject(state.run.projectId)).shots.find(s => s.id === state.run.shotId).motionPrompt, exact);
});

test("completion remains inspectable until the artist explicitly adopts that exact Run", async () => {
  const { style } = await fixture();
  const deps = { identify: async () => sourceIdentity, prepareOpening: async () => proof,
    enqueue: async ({ projectId, shotId }, hooks) => {
      return RENDER.enqueueRenderStageJob({ projectId, shotId, stage: "clip" },
        { ...hooks, startGpuWorker: () => {} });
    } };
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "Track past the performer." }, deps);
  const admitted = await DEMO.admitReviewedStyleDemo(style.id, review, deps);
  const { projectId, shotId, runId } = admitted.run;
  const clip = { filename: "completed.mp4", subfolder: "clips", type: "output" };
  await PROJECTS.updateShot(projectId, shotId, { clip, clipRunId: runId, status: "completed", stage: "done", promptId: null });
  JOBS.updateJob(runId, { status: "succeeded", result: { output: clip } });
  const completed = await DEMO.projectStyleDemo(style.id);
  assert.equal(completed.run.phase, "completed");
  assert.deepEqual(completed.run.output, clip);
  assert.equal(completed.style.demo, null, "GET must not adopt automatically");
  await assert.rejects(() => DEMO.settleReviewedStyleDemo(style.id, "another-run"), /requested|exact|Run/i);
  assert.equal((await STORE.getStyle(style.id)).demo, null);
  const adopted = await DEMO.settleReviewedStyleDemo(style.id, runId);
  assert.equal(adopted.demo.runId, runId);
  assert.equal(adopted.demo.motionPrompt, review.motionPrompt);
  assert.equal(adopted.demo.review.sha256, review.sha256);
  assert.equal((await DEMO.projectStyleDemo(style.id)).run.adopted, true);
});

test("deleting a style during staging refuses the actual durable enqueue before worker activation", async () => {
  const { style } = await fixture();
  let workerStarts = 0;
  let admittedShot;
  const deps = {
    prepareOpening: async () => { await STORE.deleteStyle(style.id); return proof; },
    enqueue: async (input, hooks) => {
      admittedShot = input;
      return RENDER.enqueueRenderStageJob(input, { ...hooks, startGpuWorker: () => { workerStarts += 1; } });
    },
  };
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "Track across the courtyard." });
  let refusal;
  try { await DEMO.admitReviewedStyleDemo(style.id, review, deps); } catch (error) { refusal = error; }
  assert.ok(admittedShot, "the regression must reach actual enqueue");
  const job = JOBS.latestRenderStageJobForShot(admittedShot.projectId, admittedShot.shotId);
  assert.equal(workerStarts, 0);
  assert.equal(job.status, "failed", "startup recovery must not activate the refused admission");
  assert.match(refusal?.message ?? "", /deleted|replaced/i);
});

test("a lost Run-link write recovers a terminal job with no Shot promptId", async () => {
  const { style } = await fixture();
  let savedJob;
  const deps = { identify: async () => sourceIdentity, prepareOpening: async () => proof,
    updateRun: async () => { throw new Error("simulated response-persistence loss"); },
    enqueue: async ({ projectId, shotId }, hooks) => {
      savedJob = JOBS.createRenderStageJob({ projectId, shotId, stage: "clip" });
      JOBS.updateJob(savedJob.id, { status: "failed", lastError: "Model admission refused." });
      throw new Error("simulated response-persistence loss");
    } };
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "The figure walks left." }, deps);
  await assert.rejects(() => DEMO.admitReviewedStyleDemo(style.id, review, deps), /persistence loss/);
  assert.equal((await STORE.getStyle(style.id)).demoRun.runId, null);
  const refreshed = await DEMO.projectStyleDemo(style.id);
  assert.equal(refreshed.run.runId, savedJob.id);
  assert.equal(refreshed.run.phase, "failed");
  assert.equal(refreshed.run.error, "Model admission refused.");
});

test("an explicitly reviewed replacement resumes interrupted preparation without admitting the old request", async () => {
  const { style } = await fixture();
  let releaseOld;
  const oldStaging = new Promise(resolve => { releaseOld = resolve; });
  let entered;
  const stagingEntered = new Promise(resolve => { entered = resolve; });
  let workerStarts = 0;
  const enqueue = (input, hooks) => RENDER.enqueueRenderStageJob(input, {
    ...hooks, startGpuWorker: () => { workerStarts += 1; },
  });
  // Reuse the valid local PNG materialized by the earlier actual-enqueue control.
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "The figure steps forward." });
  const oldRequest = DEMO.admitReviewedStyleDemo(style.id, review, {
    prepareOpening: async () => { entered(); await oldStaging; return proof; }, enqueue,
  });
  await stagingEntered;
  const preparing = await DEMO.projectStyleDemo(style.id);
  assert.equal(preparing.run.phase, "admitting");
  assert.equal(preparing.run.runId, null);
  const { review: replacement } = await DEMO.previewStyleDemo(style.id,
    { openingId: "proof", motionPrompt: "The figure steps back." });
  const current = await DEMO.admitReviewedStyleDemo(style.id, replacement, {
    prepareOpening: async () => proof, enqueue,
  });
  const rejected = assert.rejects(oldRequest, /deleted|replaced/i);
  releaseOld();
  await rejected;
  assert.equal(workerStarts, 1);
  assert.equal(current.run.phase, "queued");
  assert.equal(current.run.motionPrompt, replacement.motionPrompt);
  const saved = await STORE.getStyle(style.id);
  assert.equal(saved.demoRun.runId, current.run.runId, "Run ownership is durable before activation");
  await assert.rejects(() => DEMO.admitReviewedStyleDemo(style.id, replacement, { prepareOpening: async () => proof, enqueue }), /changed.*review|review.*changed/i);
  assert.equal(workerStarts, 1, "replaying the same accepted review cannot enqueue again");
});

test("a Shot edit during staging fails its real snapshot check before activation", async () => {
  const { style } = await fixture();
  let workerStarts = 0;
  let queuedShot;
  const { review } = await DEMO.previewStyleDemo(style.id, { openingId: "proof", motionPrompt: "The figure walks forward." });
  let refusal;
  try {
    await DEMO.admitReviewedStyleDemo(style.id, review, {
      prepareOpening: async () => {
        const record = (await STORE.getStyle(style.id)).demoRun;
        await PROJECTS.updateShot(record.projectId, record.shotId, { motionPrompt: "Unreviewed replacement motion." });
        return proof;
      },
      enqueue: async (input, hooks) => {
        queuedShot = input;
        return RENDER.enqueueRenderStageJob(input, { ...hooks, startGpuWorker: () => { workerStarts += 1; } });
      },
    });
  } catch (error) { refusal = error; }
  assert.ok(queuedShot, "this must exercise the real persisted snapshot");
  assert.equal(workerStarts, 0);
  assert.equal(JOBS.latestRenderStageJobForShot(queuedShot.projectId, queuedShot.shotId).status, "failed");
  assert.match(refusal?.message ?? "", /inputs changed after review/);
});
