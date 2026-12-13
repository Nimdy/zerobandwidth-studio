import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-batch-artifact-cas-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const {
  commitClipRetakePatch,
  commitKeyframeQaPatch,
  updateShot,
} = await import("@/lib/projects/store");
const { completedClipArtifactFromJob } = await import(
  "@/lib/projects/render-batch-server"
);

const keyframeA = ref("frame.png", "keyframes/a");
const keyframeB = ref("frame-b.png", "keyframes/b");
const clipOriginal = ref("original.mp4", "video/original");
const clipRetake = ref("retake.mp4", "video/retake");
const clipUser = ref("user-choice.mp4", "video/user");

function terminalShot(overrides = {}) {
  return {
    ...mkShot({
      id: "shot-1",
      status: "completed",
      stage: "done",
      keyframe: keyframeA,
      clip: clipRetake,
      clipRunId: "retake-run-a",
    }),
    seed: 11,
    output: clipRetake,
    ...overrides,
  };
}

async function writeFixture(shot = terminalShot()) {
  const project = mkProject([shot], { id: "project-1", slug: "batch-artifact-cas" });
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
}

async function readShot() {
  const db = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  return db.projects[0].shots[0];
}

beforeEach(async () => {
  await writeFixture();
});

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("late keyframe A QA is stale after keyframe B is selected", async () => {
  await updateShot("project-1", "shot-1", { keyframe: keyframeB, seed: 22, qa: null });

  const result = await commitKeyframeQaPatch(
    "project-1",
    "shot-1",
    keyframeA,
    11,
    { qa: { verdict: "pass" } },
  );

  assert.equal(result.outcome, "stale");
  const persisted = await readShot();
  assert.deepEqual(persisted.keyframe, keyframeB);
  assert.equal(persisted.seed, 22);
  assert.equal(persisted.qa, null);
});

test("keyframe ownership compares the complete ComfyRef, not filename alone", async () => {
  const sameFilenameElsewhere = { ...keyframeA, subfolder: "keyframes/selected" };
  await updateShot("project-1", "shot-1", { keyframe: sameFilenameElsewhere });

  const result = await commitKeyframeQaPatch(
    "project-1",
    "shot-1",
    keyframeA,
    11,
    { seed: 33, keyframe: null, qa: null },
  );

  assert.equal(result.outcome, "stale");
  assert.deepEqual((await readShot()).keyframe, sameFilenameElsewhere);
});

test("late retake restore A is stale after the user selects clip C", async () => {
  await updateShot("project-1", "shot-1", {
    clip: clipUser,
    clipRunId: "user-run-c",
    output: clipUser,
  });

  const result = await commitClipRetakePatch(
    "project-1",
    "shot-1",
    clipRetake,
    "retake-run-a",
    11,
    {
      clip: clipOriginal,
      clipRunId: "original-run",
      output: clipOriginal,
    },
  );

  assert.equal(result.outcome, "stale");
  const persisted = await readShot();
  assert.deepEqual(persisted.clip, clipUser);
  assert.equal(persisted.clipRunId, "user-run-c");
  assert.deepEqual(persisted.output, clipUser);
});

test("a clip retake writes the clip's own seed and leaves the still's", async () => {
  const result = await commitClipRetakePatch("project-1", "shot-1", clipRetake, "retake-run-a", 11, { seed: 44 });
  assert.equal(result.outcome, "applied");
  const persisted = await readShot();
  assert.deepEqual([persisted.seed, persisted.motionSeed], [11, 44]);
  await updateShot("project-1", "shot-1", { motionSeed: null });
});

test("the same clip filename from a different Run is stale", async () => {
  const result = await commitClipRetakePatch(
    "project-1",
    "shot-1",
    clipRetake,
    "different-run-b",
    11,
    { seed: 44 },
  );

  assert.equal(result.outcome, "stale");
  assert.equal((await readShot()).seed, 11);
});

test("a delayed retake cannot overwrite a newer seed on the same clip and Run", async () => {
  /* The clip's own seed (2026-12-01): a retake compares and writes it, never the still's. */
  await updateShot("project-1", "shot-1", { motionSeed: 72 });

  const result = await commitClipRetakePatch(
    "project-1",
    "shot-1",
    clipRetake,
    "retake-run-a",
    11,
    { seed: 44 },
  );

  assert.equal(result.outcome, "stale");
  const persisted = await readShot();
  assert.deepEqual([persisted.seed, persisted.motionSeed], [11, 72]);
  assert.deepEqual(persisted.clip, clipRetake);
  assert.equal(persisted.clipRunId, "retake-run-a");
});

test("completed clip artifacts carry the Run's admission seed and legacy Runs fail closed", () => {
  const completedRun = {
    id: "clip-run-with-seed",
    kind: "render-stage",
    jobClass: "gpu",
    status: "succeeded",
    projectId: "project-1",
    shotId: "shot-1",
    stage: "clip",
    parentId: null,
    mode: null,
    payload: { sourceSeed: 11 },
    result: { output: clipRetake },
    promptId: "prompt-1",
    attempts: 1,
    lastError: null,
    stopRequested: false,
    leaseOwner: null,
    leaseExpiresAt: null,
    workerGeneration: null,
    createdAt: "2026-07-13T00:00:00.000Z",
    updatedAt: "2026-07-13T00:00:01.000Z",
    startedAt: "2026-07-13T00:00:00.000Z",
    finishedAt: "2026-07-13T00:00:01.000Z",
  };

  const artifact = completedClipArtifactFromJob(completedRun);
  assert.equal(artifact.seed, 11);
  assert.deepEqual(artifact.clip, clipRetake);
  assert.equal(artifact.clipRunId, null);
  assert.equal(
    completedClipArtifactFromJob({ ...completedRun, payload: {} }),
    null,
    "a legacy Run cannot borrow the shot's current seed after slow telemetry",
  );
});

test("an active successor render blocks a matching artifact patch", async () => {
  await updateShot("project-1", "shot-1", {
    promptId: "successor-run-b",
    status: "rendering",
    stage: "clip",
  });

  const result = await commitClipRetakePatch(
    "project-1",
    "shot-1",
    clipRetake,
    "retake-run-a",
    11,
    { seed: 55 },
  );

  assert.equal(result.outcome, "stale");
  const keyframeResult = await commitKeyframeQaPatch(
    "project-1",
    "shot-1",
    keyframeA,
    11,
    { qa: null },
  );
  assert.equal(keyframeResult.outcome, "stale");
  const persisted = await readShot();
  assert.equal(persisted.promptId, "successor-run-b");
  assert.equal(persisted.seed, 11);
});

test("the exact terminal artifacts can commit QA and a provenance-complete restore", async () => {
  const qaCommit = await commitKeyframeQaPatch(
    "project-1",
    "shot-1",
    keyframeA,
    11,
    { seed: 66, keyframe: null, qa: null },
  );
  assert.equal(qaCommit.outcome, "applied");
  assert.equal(qaCommit.shot.seed, 66);
  assert.equal(qaCommit.shot.keyframe, null);

  await updateShot("project-1", "shot-1", {
    status: "failed",
    stage: "failed",
    error: "retake failed",
  });
  const keyframeRestore = await commitKeyframeQaPatch(
    "project-1",
    "shot-1",
    null,
    66,
    {
      keyframe: keyframeA,
      seed: 11,
      qa: null,
      status: "completed",
      stage: "keyframe_ready",
      error: null,
    },
  );
  assert.equal(keyframeRestore.outcome, "applied");
  assert.deepEqual(keyframeRestore.shot.keyframe, keyframeA);
  assert.equal(keyframeRestore.shot.status, "completed");
  assert.equal(keyframeRestore.shot.stage, "keyframe_ready");
  assert.equal(keyframeRestore.shot.error, null);

  await writeFixture();
  const restore = await commitClipRetakePatch(
    "project-1",
    "shot-1",
    clipRetake,
    "retake-run-a",
    11,
    {
      clip: clipOriginal,
      clipRunId: "original-run",
      output: clipOriginal,
    },
  );
  assert.equal(restore.outcome, "applied");
  assert.deepEqual(restore.shot.clip, clipOriginal);
  assert.equal(restore.shot.clipRunId, "original-run");
  assert.deepEqual(restore.shot.output, clipOriginal);
});

test("clip playability fail-opens only the probe, not the guarded failure commit", async () => {
  const source = await fs.readFile(
    path.join(process.cwd(), "lib/projects/render-batch-server.ts"),
    "utf8",
  );
  const start = source.indexOf("async function verifyClipPlayable(");
  const end = source.indexOf("async function runStage(", start);
  const section = source.slice(start, end);

  assert.match(
    section,
    /try \{\s*sec = await probeClipSeconds\(expectedArtifact\.clip\);\s*\} catch \{[\s\S]*?return "playable";[\s\S]*?\}\s*if \(sec > 0\.5\) return "playable";/,
  );
  assert.ok(
    section.indexOf("const commit = await commitPlayableClipFailure(")
      > section.indexOf("if (sec > 0.5) return \"playable\";"),
    "the store commit must execute outside the probe's fail-open catch",
  );
});

test("the clip QA caller compares durable artifact seeds, never a post-telemetry shot seed", async () => {
  const source = await fs.readFile(
    path.join(process.cwd(), "lib/projects/render-batch-server.ts"),
    "utf8",
  );
  const start = source.indexOf("async function gateClipColorWithRetake(");
  const end = source.indexOf("async function verifyClipPlayable(", start);
  const section = source.slice(start, end);

  assert.match(
    section,
    /artifact\.clipRunId,\s*artifact\.seed,\s*\{ seed: retakeSeed \}/,
  );
  assert.match(
    section,
    /retakeArtifact\.clipRunId,\s*retakeArtifact\.seed,/,
  );
  assert.doesNotMatch(
    section,
    /artifact\.clipRunId,\s*shot\.seed,/,
  );
});
