/**
 * A BRIDGE CLIP GOES STALE WHEN ITS LANDING STILL CHANGES, through a real
 * admission (not a hand-built snapshot) -- while the Run is queued or in
 * flight, AND after its clip is adopted.
 *
 * `ltx25-i2v-bridge` ends its take on the next shot's keyframe. Admission
 * freezes a COPY of that keyframe, so the render keeps landing where it was
 * told; nothing recorded whether that picture still opens the next shot. A
 * landing still retaken after the bridge was queued left the take ending on a
 * picture the cut no longer holds, and no check anywhere could see it. The Run
 * now records the successor's id and its live keyframe locator, and the drift
 * check every later boundary reads (execution, compilation, adoption) reports
 * the landing when it moves.
 *
 * That check ends at adoption. A landing retaken AFTER the clip was kept was
 * the same failure one step later, and the plan's own risk line (review
 * 2026-09-25): the adopted take now records its landing on the shot
 * (`Shot.clipLanding`), and `bridgeClipLandingChange` reads it -- the shot's
 * readiness says so, and the render batch and the clips verb take the shot
 * again, landing first.
 *
 * The bridge runs only on the DGX Spark, so the policy is pinned there before
 * the first read (`currentRuntimePolicy` caches, and the suite pins the 5090).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const { enqueueRenderStageJob } = await import("@/lib/projects/render-job-server");
const { getJob } = await import("@/lib/projects/gpu-job-store");
const { getProject, commitVerifiedReferenceClip } = await import("@/lib/projects/store");
const { bridgeClipLandingChange } = await import("@/lib/continuity/plan");
const { shotReadiness } = await import("@/lib/projects/shot-readiness");
const { selectRenderBatchShotIds } = await import("@/lib/projects/render-batch-plan");
const { renderVerbTargets } = await import("@/lib/projects/render-queue-order");
const { ltxReferenceSnapshotDivergence, parseLtxReferenceJobSnapshot } = await import("@/lib/projects/ltx-reference-snapshot");

const outputFile = (r) => path.join(process.env.COMFY_OUTPUT_DIR, r.subfolder, r.filename);
const inputFile = (r) => path.join(process.env.COMFY_INPUT_DIR, r.subfolder, r.filename);
const DB = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");

async function writeProject(project) {
  await fs.writeFile(DB(), JSON.stringify({ projects: [project], __itemsMigrated: true }));
}

async function bridgeScene(id) {
  const opening = ref(`${id}-opening.png`, "keyframes");
  const landing = ref(`${id}-landing.png`, "keyframes");
  await fs.mkdir(path.join(process.env.COMFY_OUTPUT_DIR, "keyframes"), { recursive: true });
  await fs.writeFile(outputFile(opening), "opening bytes");
  await fs.writeFile(outputFile(landing), "landing bytes");
  const bridge = {
    ...mkShot({ id: `${id}-a`, index: 0, sceneNumber: 1, keyframe: opening, width: 1920, height: 1088, status: "completed", stage: "keyframe_ready" }),
    motionPrompt: "She turns toward the window.",
    ltxPackageId: "ltx25-i2v-bridge",
    motionEngine: "ltx",
  };
  const next = {
    ...mkShot({ id: `${id}-b`, index: 1, sceneNumber: 1, keyframe: landing, width: 1920, height: 1088, status: "completed", stage: "keyframe_ready" }),
    motionEngine: "ltx",
  };
  const project = mkProject([bridge, next], { id, slug: id, castPolicy: "none" });
  await writeProject(project);
  return { project, bridge, next, landing };
}

test("a bridge admission records which shot it lands on, and retaking that still stales the Run", async () => {
  const { project, bridge, next, landing } = await bridgeScene("bridge-landing");
  const response = await enqueueRenderStageJob({ projectId: project.id, shotId: bridge.id, stage: "clip" }, { startGpuWorker() {} });
  const job = getJob(response.jobId);
  const snapshot = parseLtxReferenceJobSnapshot(job.payload.referenceSnapshot, { expectedRunId: job.id });
  assert.ok(snapshot, "the stored snapshot must decode");
  assert.deepEqual(snapshot.bridgeEndSource, { shotId: next.id, keyframe: landing }, "the Run names the successor and its live keyframe");
  assert.equal(await fs.readFile(inputFile(snapshot.frozenEndKeyframe), "utf8"), "landing bytes", "and the end frame it froze is that keyframe's bytes");

  const admitted = await getProject(project.id);
  const queuedShot = admitted.shots.find((shot) => shot.id === bridge.id);
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, admitted, queuedShot), [], "nothing moved yet");

  /* The landing still is retaken while the bridge waits. */
  const retaken = {
    ...admitted,
    shots: admitted.shots.map((shot) => (shot.id === next.id ? { ...shot, keyframe: ref("bridge-landing-retake.png", "keyframes") } : shot)),
  };
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, retaken, queuedShot), ["bridge end keyframe"]);
});

test("an ordinary lane records no landing and never reports one", async () => {
  const { project, bridge, next } = await bridgeScene("plain-landing");
  project.shots[0] = { ...bridge, ltxPackageId: "ltx25-i2v-two-stage" };
  await writeProject(project);
  const response = await enqueueRenderStageJob({ projectId: project.id, shotId: bridge.id, stage: "clip" }, { startGpuWorker() {} });
  const snapshot = getJob(response.jobId).payload.referenceSnapshot;
  assert.equal(snapshot.bridgeEndSource, undefined);
  assert.equal(snapshot.frozenEndKeyframe, undefined);
  const admitted = await getProject(project.id);
  const retaken = {
    ...admitted,
    shots: admitted.shots.map((shot) => (shot.id === next.id ? { ...shot, keyframe: ref("plain-retake.png", "keyframes") } : shot)),
  };
  assert.deepEqual(ltxReferenceSnapshotDivergence(snapshot, retaken, admitted.shots[0]), []);
});

test("an ADOPTED bridge clip goes stale when its landing still is retaken, cleared or moved: readiness says it, and the batch and the clips verb take it again", async () => {
  const { project, bridge, next, landing } = await bridgeScene("bridge-adopted");
  const response = await enqueueRenderStageJob({ projectId: project.id, shotId: bridge.id, stage: "clip" }, { startGpuWorker() {} });
  const job = getJob(response.jobId);
  const snapshot = parseLtxReferenceJobSnapshot(job.payload.referenceSnapshot, { expectedRunId: job.id });
  const clip = ref("bridge-adopted-take.mp4", "video");
  const adopted = await commitVerifiedReferenceClip(project.id, bridge.id, job.id, clip, snapshot);
  assert.equal(adopted.outcome, "adopted");
  assert.deepEqual(adopted.shot.clipLanding, { clipRunId: job.id, shotId: next.id, keyframe: landing }, "the kept take remembers where it lands");

  const kept = await getProject(project.id);
  const keptBridge = kept.shots.find((shot) => shot.id === bridge.id);
  assert.equal(bridgeClipLandingChange(kept, keptBridge), null, "nothing moved yet");
  assert.equal(shotReadiness(kept, keptBridge).code, null);
  const hardware = "dgx-spark";
  assert.ok(!selectRenderBatchShotIds(kept, "auto-produce", hardware).includes(bridge.id), "a done bridge whose landing stands is done");
  assert.ok(!renderVerbTargets(kept, "clips").some((shot) => shot.id === bridge.id));

  /* The landing still is retaken after the clip was kept: the old take ends on a picture the cut no longer holds. */
  const retake = ref("bridge-adopted-landing-retake.png", "keyframes");
  const retaken = { ...kept, shots: kept.shots.map((shot) => (shot.id === next.id ? { ...shot, keyframe: retake, clip: null, stage: "keyframe_ready" } : shot)) };
  const staleBridge = retaken.shots.find((shot) => shot.id === bridge.id);
  assert.match(bridgeClipLandingChange(retaken, staleBridge), /earlier still of/);
  const reading = shotReadiness(retaken, staleBridge);
  assert.equal(reading.state, "clip");
  assert.equal(reading.code, "bridge-landing-changed");
  /* The batch renders it again, after its landing; the verb offers its clip again. */
  const order = selectRenderBatchShotIds(retaken, "auto-produce", hardware);
  assert.deepEqual(order, [next.id, bridge.id], "the landing first, then the bridge that lands on it");
  assert.ok(renderVerbTargets(retaken, "clips").some((shot) => shot.id === bridge.id));

  /* Cleared, or deleted, or no longer next: the same. */
  const cleared = { ...kept, shots: kept.shots.map((shot) => (shot.id === next.id ? { ...shot, keyframe: null } : shot)) };
  assert.match(bridgeClipLandingChange(cleared, cleared.shots[0]), /earlier still of/);
  const deleted = { ...kept, shots: kept.shots.filter((shot) => shot.id !== next.id) };
  assert.match(bridgeClipLandingChange(deleted, deleted.shots[0]), /is gone/);
  const inserted = { ...kept, shots: [...kept.shots.map((shot) => (shot.id === next.id ? { ...shot, index: 2 } : shot)), { ...mkShot({ id: "bridge-adopted-c", index: 1, sceneNumber: 1 }) }] };
  assert.match(bridgeClipLandingChange(inserted, inserted.shots[0]), /no longer follows it/);

  /* An approved bridge is the artist's verdict: not taken again, but still said. */
  const approved = { ...retaken, shots: retaken.shots.map((shot) => (shot.id === bridge.id ? { ...shot, status: "approved" } : shot)) };
  const approvedBridge = approved.shots.find((shot) => shot.id === bridge.id);
  assert.equal(shotReadiness(approved, approvedBridge).code, "bridge-landing-changed");
  assert.ok(!selectRenderBatchShotIds(approved, "auto-produce", hardware).includes(bridge.id));
  assert.ok(!renderVerbTargets(approved, "clips").some((shot) => shot.id === bridge.id));

  /* A take swapped in by another path is not judged by the bridge's record. */
  const swapped = { ...retaken, shots: retaken.shots.map((shot) => (shot.id === bridge.id ? { ...shot, clip: ref("other.mp4", "video"), clipRunId: "another-run" } : shot)) };
  assert.equal(bridgeClipLandingChange(swapped, swapped.shots.find((shot) => shot.id === bridge.id)), null);
});

test("an adopted take on any other lane records no landing", async () => {
  const { project, bridge } = await bridgeScene("plain-adopted");
  project.shots[0] = { ...bridge, ltxPackageId: "ltx25-i2v-two-stage" };
  await writeProject(project);
  const response = await enqueueRenderStageJob({ projectId: project.id, shotId: bridge.id, stage: "clip" }, { startGpuWorker() {} });
  const job = getJob(response.jobId);
  const snapshot = parseLtxReferenceJobSnapshot(job.payload.referenceSnapshot, { expectedRunId: job.id });
  const adopted = await commitVerifiedReferenceClip(project.id, bridge.id, job.id, ref("plain-adopted-take.mp4", "video"), snapshot);
  assert.equal(adopted.outcome, "adopted");
  assert.equal(adopted.shot.clipLanding, null);
});

/*
 * A BRIDGE IS NEVER ADMITTED ONTO A LANDING EDITED FROM AN EARLIER STILL OF
 * ITS OPENING (review of 82b624d5). Redrawing the opening clears its clip, and
 * every clip path but the render batch's own wait -- Animate all, the
 * per-shot button, finalize-high -- admitted the bridge again onto the stale
 * edit, the measured dissolve (§8bw).
 */
test("a bridge onto a landing whose still was edited from an earlier still of this shot is refused at admission, naming what to redraw", async () => {
  const { project, bridge, next, landing } = await bridgeScene("bridge-stale-edit");
  const opening = { ...project.shots[0], keyframeRunId: "run-opening-2" };
  /* The landing's still was an edit of the opening's FIRST still (run-opening-1), which has been redrawn since. */
  const edited = { ...project.shots[1], keyframeRunId: "run-landing-1", keyframeOpening: { keyframeRunId: "run-landing-1", shotId: bridge.id, runId: "run-opening-1", keyframe: ref("bridge-stale-edit-first-opening.png", "keyframes") } };
  await writeProject({ ...project, shots: [opening, edited] });
  await assert.rejects(
    enqueueRenderStageJob({ projectId: project.id, shotId: bridge.id, stage: "clip" }, { startGpuWorker() { assert.fail("no worker for a refused bridge"); } }),
    (error) => /whose still is out of date/.test(error.message) && /redrawn since/.test(error.message),
  );
  /* Edited from the opening's still as it stands: admitted, and it lands on that edit. */
  const current = { ...edited, keyframeOpening: { ...edited.keyframeOpening, runId: "run-opening-2", keyframe: opening.keyframe } };
  await writeProject({ ...project, shots: [opening, current] });
  const response = await enqueueRenderStageJob({ projectId: project.id, shotId: bridge.id, stage: "clip" }, { startGpuWorker() {} });
  const snapshot = parseLtxReferenceJobSnapshot(getJob(response.jobId).payload.referenceSnapshot, { expectedRunId: response.jobId });
  assert.deepEqual(snapshot.bridgeEndSource, { shotId: next.id, keyframe: landing });
});
