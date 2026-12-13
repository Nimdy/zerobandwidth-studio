import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  exactPromptAuthorshipEvidence,
  mkProject,
  mkShot,
  ref,
} from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-reference-shot-cas-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const {
  commitShotApproval,
  commitShotKeyframeAdoption,
  commitReferenceClipFailure,
  commitVerifiedReferenceClip,
  restoreShotTake,
  revertShotClip,
  useShotTake,
  updateShot,
} = await import("@/lib/projects/store");
const { createLtxReferenceJobSnapshot } = await import(
  "@/lib/projects/ltx-reference-snapshot"
);
const { createServerOwnedLtxReferenceChaosIntent } = await import(
  "@/lib/projects/run-evidence"
);
const { ltxReferenceOutputPrefix } = await import(
  "@/lib/projects/ltx-reference-contract"
);

const JOB_A = "11111111-1111-4111-8111-111111111111";
const JOB_B = "22222222-2222-4222-8222-222222222222";

const oldClip = ref("old.mp4", "video/old");
const newClip = ref("new.mp4", "video/new");
const sourceKeyframe = ref("source.png", "keyframes");
const sourceKeyframeIdentity = {
  sha256: "a".repeat(64),
  byteLength: 12_345,
};

function ownedShot(overrides = {}) {
  const shot = mkShot({
    id: "shot-1",
    status: "rendering",
    stage: "clip",
    clip: oldClip,
    clipRunId: "old-run",
    keyframe: sourceKeyframe,
  });
  return {
    ...shot,
    promptId: JOB_A,
    output: oldClip,
    ...overrides,
  };
}

function expectedSnapshot() {
  const project = { id: "project-1", slug: "reference-cas" };
  const shot = ownedShot();
  const frozenKeyframe = { ...ref("ltx_reference_job-a.png", ""), type: "input" };
  const runEvidence = createServerOwnedLtxReferenceChaosIntent({
    current: {
      runId: JOB_A,
      recordedAt: "2026-07-13T00:00:00.000Z",
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
      referenceImage: frozenKeyframe.filename,
      seed: shot.seed,
      outputPrefix: ltxReferenceOutputPrefix(project, shot),
      frozenReferenceSha256: sourceKeyframeIdentity.sha256,
      frozenReferenceByteLength: sourceKeyframeIdentity.byteLength,
      promptAuthorship: exactPromptAuthorshipEvidence({
        projectId: project.id,
        shotId: shot.id,
        prompt: shot.prompt,
      }),
    },
  });
  return createLtxReferenceJobSnapshot(
    project,
    shot,
    sourceKeyframeIdentity,
    frozenKeyframe,
    runEvidence,
  );
}

async function writeFixture(shot) {
  const project = mkProject([shot], {
    id: "project-1",
    slug: "reference-cas",
    updatedAt: "2026-07-13T00:00:00.000Z",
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
  await writeFixture(
    ownedShot({
      promptId: JOB_A,
      /* A full history: twelve past clips, the contract's ceiling (SHOT_TAKES_LIMIT), so adoption must drop the oldest. */
      takes: Array.from({ length: 12 }, (_, index) => ({
        clip: ref(`take-${index}.mp4`, "video/takes"),
        createdAt: `2026-07-12T00:00:${String(index).padStart(2, "0")}.000Z`,
      })),
      enhancedClip: {
        ref: ref("old-enhanced.mp4", "video/enhanced"),
        fps: 32,
        createdAt: "2026-07-12T01:00:00.000Z",
      },
    }),
  );
});

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("verified adoption is atomic, preserves the previous take, and is idempotent", async () => {
  const first = await commitVerifiedReferenceClip(
    "project-1",
    "shot-1",
    JOB_A,
    newClip,
    expectedSnapshot(),
  );

  assert.equal(first.outcome, "adopted");
  assert.deepEqual(first.supersededClip, oldClip);
  assert.equal(first.shot.promptId, null);
  assert.equal(first.shot.status, "completed");
  assert.equal(first.shot.stage, "done");
  assert.deepEqual(first.shot.clip, newClip);
  assert.equal(first.shot.clipRunId, JOB_A);
  assert.deepEqual(first.shot.output, newClip);
  assert.equal(first.shot.error, null);
  assert.equal(first.shot.enhancedClip, null);
  assert.equal(first.shot.takes.length, 12, "take history remains bounded at the contract's twelve");
  assert.equal(first.shot.takes[0].clip.filename, "take-1.mp4");
  assert.deepEqual(first.shot.takes.at(-1).clip, oldClip);
  assert.equal(first.shot.takes.at(-1).clipRunId, "old-run");

  const replay = await commitVerifiedReferenceClip(
    "project-1",
    "shot-1",
    JOB_A,
    newClip,
    expectedSnapshot(),
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.shot.clipRunId, JOB_A);
  assert.equal(replay.shot.takes.length, 12, "an idempotent replay cannot duplicate the old take");
  const persisted = await readShot();
  assert.deepEqual(persisted.clip, newClip);
  assert.equal(persisted.clipRunId, JOB_A);
});

test("a declared edit after enqueue is rejected inside the adoption CAS", async () => {
  const snapshot = expectedSnapshot();
  await updateShot("project-1", "shot-1", {
    prompt: "User edited the prompt while this Run was queued.",
  });

  const result = await commitVerifiedReferenceClip(
    "project-1",
    "shot-1",
    JOB_A,
    newClip,
    snapshot,
  );
  assert.equal(result.outcome, "diverged");
  assert.deepEqual(result.divergence, ["raw prompt"]);
  assert.deepEqual(result.shot.clip, oldClip);
  assert.equal(result.shot.clipRunId, "old-run");
  assert.equal(result.shot.promptId, JOB_A);
  assert.equal(result.shot.status, "rendering");

  const persisted = await readShot();
  assert.deepEqual(persisted.clip, oldClip);
  assert.equal(persisted.clipRunId, "old-run");
  assert.equal(persisted.promptId, JOB_A);
  assert.equal(persisted.status, "rendering");
});

test("promoting and reverting an effect take preserves the original clip Run", async () => {
  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: newClip,
      clipRunId: JOB_A,
      output: newClip,
    }),
  );
  const effectClip = ref("effect.mp4", "video/effects");

  await useShotTake("project-1", "shot-1", effectClip);
  let persisted = await readShot();
  assert.deepEqual(persisted.clip, effectClip);
  assert.equal(persisted.clipRunId, null);
  assert.deepEqual(persisted.output, effectClip);
  assert.deepEqual(persisted.originalClip, newClip);
  assert.equal(persisted.originalClipRunId, JOB_A);

  await revertShotClip("project-1", "shot-1");
  persisted = await readShot();
  assert.deepEqual(persisted.clip, newClip);
  assert.equal(persisted.clipRunId, JOB_A);
  assert.deepEqual(persisted.output, newClip);
  assert.equal(persisted.originalClip, null);
  assert.equal(persisted.originalClipRunId, null);
});

test("approval commits only the exact clip and Run that were inspected", async () => {
  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: oldClip,
      clipRunId: "old-run",
      output: oldClip,
    }),
  );

  const exact = await commitShotApproval(
    "project-1",
    "shot-1",
    oldClip,
    "old-run",
  );
  assert.equal(exact.outcome, "approved");
  assert.equal(exact.shot.status, "approved");

  const replay = await commitShotApproval(
    "project-1",
    "shot-1",
    oldClip,
    "old-run",
  );
  assert.equal(replay.outcome, "already-approved");
});

test("an in-flight owner atomically blocks approval, keyframe, and every take swap", async () => {
  const pastClip = ref("past-busy.mp4", "video/past");
  const replacementKeyframe = ref("replacement-busy.png", "keyframes");
  const effectClip = ref("effect-busy.mp4", "video/effects");
  for (const busyState of [
    { promptId: JOB_A, status: "completed", stage: "clip" },
    { promptId: null, status: "queued", stage: "clip" },
  ]) {
    await writeFixture(
      ownedShot({
        ...busyState,
        clip: oldClip,
        clipRunId: "old-run",
        output: oldClip,
        originalClip: newClip,
        originalClipRunId: "new-run",
        takes: [{
          clip: pastClip,
          clipRunId: "past-run",
          createdAt: "2026-07-12T03:00:00.000Z",
        }],
      }),
    );

    assert.equal(
      (await commitShotApproval("project-1", "shot-1", oldClip, "old-run")).outcome,
      "busy",
    );
    assert.equal(
      (await commitShotKeyframeAdoption(
        "project-1",
        "shot-1",
        replacementKeyframe,
        99,
      )).outcome,
      "busy",
    );
    assert.equal(
      (await useShotTake("project-1", "shot-1", effectClip)).outcome,
      "busy",
    );
    assert.equal(
      (await revertShotClip("project-1", "shot-1")).outcome,
      "busy",
    );
    assert.equal(
      (await restoreShotTake(
        "project-1",
        "shot-1",
        "2026-07-12T03:00:00.000Z",
      )).outcome,
      "busy",
    );

    const persisted = await readShot();
    assert.deepEqual(persisted.keyframe, sourceKeyframe);
    assert.equal(persisted.seed, 1);
    assert.deepEqual(persisted.clip, oldClip);
    assert.equal(persisted.clipRunId, "old-run");
    assert.deepEqual(persisted.output, oldClip);
    assert.deepEqual(persisted.originalClip, newClip);
    assert.equal(persisted.originalClipRunId, "new-run");
    assert.equal(persisted.promptId, busyState.promptId);
    assert.equal(persisted.status, busyState.status);
  }
});

test("a clip replacement between verdict evidence and approval cannot inherit approval", async () => {
  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: oldClip,
      clipRunId: "old-run",
      output: oldClip,
    }),
  );

  // This is the route's ordering after it records the old clip's verdict:
  // replacement wins the project lock, then the approval CAS sees it as stale.
  const replace = updateShot("project-1", "shot-1", {
    clip: newClip,
    clipRunId: "new-run",
    output: newClip,
    status: "completed",
  });
  const lateApproval = commitShotApproval(
    "project-1",
    "shot-1",
    oldClip,
    "old-run",
  );

  await replace;
  const result = await lateApproval;
  assert.equal(result.outcome, "stale");
  assert.deepEqual(result.shot.clip, newClip);
  assert.equal(result.shot.clipRunId, "new-run");
  assert.equal(result.shot.status, "completed");

  const persisted = await readShot();
  assert.deepEqual(persisted.clip, newClip);
  assert.equal(persisted.clipRunId, "new-run");
  assert.equal(persisted.status, "completed");
});

test("approval rejects the same clip file when its originating Run changed", async () => {
  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: oldClip,
      clipRunId: "replacement-run",
      output: oldClip,
    }),
  );

  const result = await commitShotApproval(
    "project-1",
    "shot-1",
    oldClip,
    "old-run",
  );
  assert.equal(result.outcome, "stale");
  assert.equal(result.shot.clipRunId, "replacement-run");
  assert.equal(result.shot.status, "completed");
  assert.equal((await readShot()).status, "completed");
});

test("restoring a past take swaps the matching clip Run provenance atomically", async () => {
  const pastClip = ref("past.mp4", "video/past");
  const pastCreatedAt = "2026-07-12T02:00:00.000Z";
  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: newClip,
      clipRunId: "new-run",
      output: newClip,
      takes: [
        {
          clip: pastClip,
          clipRunId: "past-run",
          createdAt: pastCreatedAt,
        },
      ],
    }),
  );

  const result = await restoreShotTake("project-1", "shot-1", pastCreatedAt);
  assert.equal(result.outcome, "restored");
  assert.deepEqual(result.shot.clip, pastClip);
  assert.equal(result.shot.clipRunId, "past-run");
  assert.deepEqual(result.shot.output, pastClip);
  assert.equal(result.shot.takes.length, 1);
  assert.deepEqual(result.shot.takes[0].clip, newClip);
  assert.equal(result.shot.takes[0].clipRunId, "new-run");

  const persisted = await readShot();
  assert.deepEqual(persisted.clip, pastClip);
  assert.equal(persisted.clipRunId, "past-run");
  assert.deepEqual(persisted.output, pastClip);
  assert.deepEqual(persisted.takes[0].clip, newClip);
  assert.equal(persisted.takes[0].clipRunId, "new-run");
});

test("an identical terminal clip is idempotent only for the run that adopted it", async () => {
  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: newClip,
      clipRunId: JOB_B,
      output: newClip,
    }),
  );

  const foreignReplay = await commitVerifiedReferenceClip(
    "project-1",
    "shot-1",
    JOB_A,
    newClip,
    expectedSnapshot(),
  );
  assert.equal(foreignReplay.outcome, "stale");
  assert.equal(foreignReplay.shot.clipRunId, JOB_B);

  await writeFixture(
    ownedShot({
      promptId: null,
      status: "completed",
      stage: "done",
      clip: newClip,
      clipRunId: null,
      output: newClip,
    }),
  );
  const legacyReplay = await commitVerifiedReferenceClip(
    "project-1",
    "shot-1",
    JOB_A,
    newClip,
    expectedSnapshot(),
  );
  assert.equal(legacyReplay.outcome, "stale");
  assert.equal(legacyReplay.shot.clipRunId, null);
});

test("late job A cannot clobber a shot claimed by job B", async () => {
  // Queue the ownership transfer and stale adoption without awaiting between
  // them. Both use the same project-store lock, so the CAS must observe job B.
  const claimByB = updateShot("project-1", "shot-1", {
    promptId: JOB_B,
    status: "rendering",
    stage: "clip",
  });
  const lateJobA = commitVerifiedReferenceClip(
    "project-1",
    "shot-1",
    JOB_A,
    newClip,
    expectedSnapshot(),
  );

  await claimByB;
  const result = await lateJobA;
  assert.equal(result.outcome, "stale");
  assert.equal(result.shot.promptId, JOB_B);
  assert.deepEqual(result.shot.clip, oldClip);

  const committed = await readShot();
  assert.equal(committed.promptId, JOB_B);
  assert.deepEqual(committed.clip, oldClip);
});

test("failure releases only its exact in-flight clip owner and is idempotent", async () => {
  const first = await commitReferenceClipFailure(
    "project-1",
    "shot-1",
    JOB_A,
    "Parity history was unavailable.",
  );
  assert.equal(first.outcome, "applied");
  assert.equal(first.shot.promptId, null);
  assert.equal(first.shot.status, "failed");
  assert.equal(first.shot.stage, "failed");
  assert.equal(first.shot.error, "Parity history was unavailable.");

  const replay = await commitReferenceClipFailure(
    "project-1",
    "shot-1",
    JOB_A,
    "Parity history was unavailable.",
  );
  assert.equal(replay.outcome, "already-applied");

  await writeFixture(ownedShot({ promptId: JOB_B }));
  const stale = await commitReferenceClipFailure(
    "project-1",
    "shot-1",
    JOB_A,
    "Late failure from job A.",
  );
  assert.equal(stale.outcome, "stale");
  assert.equal(stale.shot.promptId, JOB_B);
  assert.equal((await readShot()).promptId, JOB_B);
});

test("adoption validates that the result is a safe video output before touching the store", async () => {
  await assert.rejects(
    commitVerifiedReferenceClip(
      "project-1",
      "shot-1",
      JOB_A,
      ref("not-a-video.png", "video/new"),
      expectedSnapshot(),
    ),
    /valid video output reference/,
  );
  await assert.rejects(
    commitVerifiedReferenceClip(
      "project-1",
      "shot-1",
      JOB_A,
      { filename: "../escape.mp4", subfolder: "video/new", type: "output" },
      expectedSnapshot(),
    ),
    /valid video output reference/,
  );
  assert.equal((await readShot()).promptId, JOB_A);
  assert.deepEqual((await readShot()).clip, oldClip);
});
