import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-render-owner-cas-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const {
  commitOwnedRenderPatch,
  commitPlayableClipFailure,
  updateShot,
} = await import("@/lib/projects/store");
const { persistRenderStatus } = await import("@/lib/projects/render-poll-server");

const clipA = ref("a.mp4", "video/a");
const clipB = ref("b.mp4", "video/b");

function shot(overrides = {}) {
  return {
    ...mkShot({
      id: "shot-1",
      status: "rendering",
      stage: "clip",
      keyframe: ref("keyframe.png", "keyframes"),
      clip: clipA,
      clipRunId: "old-run",
    }),
    promptId: "job-a",
    output: clipA,
    ...overrides,
  };
}

async function writeFixture(value = shot(), projectId = "project-1") {
  const project = mkProject([value], {
    id: projectId,
    slug: "render-owner-cas",
  });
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

test("a late worker cannot overwrite the successor Run that now owns the shot", async () => {
  await updateShot("project-1", "shot-1", {
    promptId: "job-b",
    status: "rendering",
    stage: "clip",
    clip: clipB,
    clipRunId: "job-b-prior",
    output: clipB,
  });

  const result = await commitOwnedRenderPatch(
    "project-1",
    "shot-1",
    "job-a",
    {
      promptId: null,
      status: "failed",
      stage: "failed",
      error: "late job-a failure",
    },
    ["clip"],
  );

  assert.equal(result.outcome, "stale");
  const persisted = await readShot();
  assert.equal(persisted.promptId, "job-b");
  assert.equal(persisted.status, "rendering");
  assert.deepEqual(persisted.clip, clipB);
  assert.equal(persisted.error, null);
});

test("the exact active owner can commit a terminal patch atomically", async () => {
  const result = await commitOwnedRenderPatch(
    "project-1",
    "shot-1",
    "job-a",
    {
      promptId: null,
      status: "completed",
      stage: "done",
      clip: clipB,
      clipRunId: null,
      output: clipB,
      error: null,
    },
    ["clip"],
  );

  assert.equal(result.outcome, "applied");
  assert.equal(result.shot.promptId, null);
  assert.equal(result.shot.status, "completed");
  assert.deepEqual(result.shot.clip, clipB);
  assert.deepEqual((await readShot()).output, clipB);
});

test("an owned patch cannot release its prompt owner into an active status or stage", async () => {
  await assert.rejects(
    () => commitOwnedRenderPatch(
      "project-1",
      "shot-1",
      "job-a",
      { promptId: null },
    ),
    /prompt owner|terminal status and stage/i,
  );
  assert.equal((await readShot()).promptId, "job-a");

  await assert.rejects(
    () => commitOwnedRenderPatch(
      "project-1",
      "shot-1",
      "job-a",
      { promptId: null, status: "completed", stage: "clip" },
    ),
    /prompt owner|terminal status and stage/i,
  );
  assert.equal((await readShot()).promptId, "job-a");

  await assert.rejects(
    () => commitOwnedRenderPatch(
      "project-1",
      "shot-1",
      "job-a",
      { promptId: null, status: "rendering", stage: "done" },
    ),
    /prompt owner|terminal status and stage/i,
  );
  assert.equal((await readShot()).promptId, "job-a");
});

test("an active owned patch retains the exact prompt owner", async () => {
  const result = await commitOwnedRenderPatch(
    "project-1",
    "shot-1",
    "job-a",
    { status: "queued" },
  );

  assert.equal(result.outcome, "applied");
  assert.equal(result.shot.promptId, "job-a");
  assert.equal((await readShot()).promptId, "job-a");
});

test("a completed poll in an unexpected stage terminalizes instead of leaving a busy ownerless shot", async () => {
  await writeFixture(
    shot({ status: "rendering", stage: "idle" }),
    "render-owner-cas-poll",
  );

  await persistRenderStatus(
    "render-owner-cas-poll",
    "shot-1",
    "comfy-prompt-a",
    {
      phase: "completed",
      output: clipB,
      error: null,
      queuePosition: -1,
    },
    "job-a",
  );

  const persisted = await readShot();
  assert.equal(persisted.promptId, null);
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.stage, "failed");
  assert.match(persisted.error, /unexpected pipeline stage/i);
});

test("a same-id but non-active or wrong-stage state is an integrity hold, not writable ownership", async () => {
  await writeFixture(shot({ status: "completed", stage: "done" }));
  const nonActive = await commitOwnedRenderPatch(
    "project-1",
    "shot-1",
    "job-a",
    { promptId: null, status: "failed", stage: "failed" },
  );
  assert.equal(nonActive.outcome, "stale");

  await writeFixture();
  const wrongStage = await commitOwnedRenderPatch(
    "project-1",
    "shot-1",
    "job-a",
    { promptId: null, status: "failed", stage: "failed" },
    ["keyframe"],
  );
  assert.equal(wrongStage.outcome, "stale");
  assert.equal((await readShot()).promptId, "job-a");
});

test("a slow decode probe can fail only the exact terminal clip it inspected", async () => {
  await writeFixture(shot({
    promptId: null,
    status: "completed",
    stage: "done",
    clip: clipA,
    clipRunId: "run-a",
    output: clipA,
  }));
  const applied = await commitPlayableClipFailure(
    "project-1",
    "shot-1",
    clipA,
    "run-a",
    "No decodable video.",
  );
  assert.equal(applied.outcome, "applied");
  assert.equal(applied.shot.status, "failed");

  await writeFixture(shot({
    promptId: "job-b",
    status: "rendering",
    stage: "clip",
    clip: clipB,
    clipRunId: "run-b",
    output: clipB,
  }));
  const stale = await commitPlayableClipFailure(
    "project-1",
    "shot-1",
    clipA,
    "run-a",
    "Late probe failure.",
  );
  assert.equal(stale.outcome, "stale");
  const persisted = await readShot();
  assert.equal(persisted.promptId, "job-b");
  assert.equal(persisted.status, "rendering");
  assert.deepEqual(persisted.clip, clipB);
});
