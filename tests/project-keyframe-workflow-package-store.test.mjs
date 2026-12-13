import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { mkProject, mkShot, ref } from "./helpers.mjs";

const tmp = await fs.mkdtemp(
  path.join(os.tmpdir(), "cockpit-project-keyframe-store-"),
);
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const {
  adoptProjectKeyframeRender,
  adoptProjectKeyframeRenderForSource,
  claimProjectKeyframeRender,
  claimProjectKeyframeRenderForSource,
  commitRenderEnqueueClaim,
  commitShotKeyframeAdoption,
  failProjectKeyframeRender,
  getProject,
  settleProjectKeyframeConditionedCandidateRun,
  updateShot,
} = await import("@/lib/projects/store");
const {
  createProjectKeyframeWorkflowPackageSourceSnapshot,
  projectKeyframeWorkflowPackageSourceSha256,
} = await import("@/lib/projects/project-keyframe-workflow-package-snapshot");
const {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
} = await import("@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot");

const PROJECT_ID = "project-keyframe-store";
const SHOT_ID = "shot-keyframe-store";

function fixtureShot(overrides = {}) {
  return {
    ...mkShot({
      id: SHOT_ID,
      status: "completed",
      stage: "done",
      keyframe: ref("prior-keyframe.png", "keyframes/prior"),
      clip: ref("prior-clip.mp4", "video/prior"),
      clipRunId: "prior-clip-run",
      includeCharacter: false,
    }),
    output: ref("prior-clip.mp4", "video/prior"),
    qa: {
      verdict: "pass",
      score: 0.9,
      reasons: [],
      retries: 0,
      measured: {
        sharpness: 1,
        contrast: 1,
        faceHeightRatio: 0.3,
        textAreaRatio: 0,
      },
      at: "2026-07-14T00:00:00.000Z",
    },
    ...overrides,
  };
}

async function writeFixture(shot = fixtureShot()) {
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: "project-keyframe-store",
    keyframeEngine: "z-image",
    updatedAt: "2026-07-14T00:00:00.000Z",
  });
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }, null, 2),
    "utf8",
  );
}

async function sourceSha256() {
  const project = await getProject(PROJECT_ID);
  assert.ok(project);
  const shot = project.shots.find((candidate) => candidate.id === SHOT_ID);
  assert.ok(shot);
  return projectKeyframeWorkflowPackageSourceSha256(
    createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot),
  );
}

async function writeConditionedFixture() {
  const artifactSha256 = "c".repeat(64);
  const sourceArtifact = {
    ref: ref("upload-front.png", "character-library/actor"),
    artifactId: `sha256:${artifactSha256}`,
    artifactSha256,
    byteLength: 98_765,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T12:00:00.000Z",
  };
  const shot = fixtureShot({ includeCharacter: true });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: "project-keyframe-store",
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    character: {
      characterId: "actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
    location: null,
    updatedAt: "2026-07-14T00:00:00.000Z",
  });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }, null, 2),
    "utf8",
  );
  return projectKeyframeConditionedWorkflowPackageSourceSha256(
    createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot),
  );
}

beforeEach(async () => {
  await writeFixture();
});

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("legacy Shots normalize missing keyframe Run provenance to null", async () => {
  const project = await getProject(PROJECT_ID);
  assert.ok(project);
  assert.equal(project.shots[0].keyframeRunId, null);
});

test("manual keyframe adoption clears generated Run provenance", async () => {
  await writeFixture(fixtureShot({ keyframeRunId: "verified-prior-run" }));
  const manual = ref("picked-manually.png", "keyframes/manual");

  const result = await commitShotKeyframeAdoption(
    PROJECT_ID,
    SHOT_ID,
    manual,
    99,
  );

  assert.equal(result.outcome, "adopted");
  assert.deepEqual(result.shot.keyframe, manual);
  assert.equal(result.shot.keyframeRunId, null);
});

test("legacy keyframe rerolls clear provenance when they clear keyframe bytes", async () => {
  await writeFixture(fixtureShot({ keyframeRunId: "verified-prior-run" }));
  const expectedProject = await getProject(PROJECT_ID);
  const expectedShot = expectedProject.shots[0];
  const runId = "09090909-0909-4090-8090-090909090909";

  const claim = await commitRenderEnqueueClaim(
    PROJECT_ID,
    SHOT_ID,
    expectedShot,
    runId,
    {
      promptId: runId,
      status: "queued",
      stage: "keyframe",
      keyframe: null,
      clip: null,
      clipRunId: null,
      output: null,
      error: null,
      keyframePromptId: null,
    },
  );

  assert.equal(claim.outcome, "claimed");
  assert.equal(claim.shot.keyframe, null);
  assert.equal(claim.shot.keyframeRunId, null);
});

test("claim binds one exact Run without erasing prior media or QA", async () => {
  const runId = "11111111-1111-4111-8111-111111111111";
  await writeFixture(fixtureShot({ keyframeRunId: "prior-keyframe-run" }));
  const before = (await getProject(PROJECT_ID)).shots[0];
  const expectedSourceSha256 = await sourceSha256();

  const claim = await claimProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
  );

  assert.equal(claim.outcome, "claimed");
  assert.equal(claim.shot.promptId, runId);
  assert.equal(claim.shot.status, "queued");
  assert.equal(claim.shot.stage, "keyframe");
  assert.equal(claim.shot.error, null);
  assert.equal(claim.shot.keyframePromptId, null);
  assert.deepEqual(claim.shot.keyframe, before.keyframe);
  assert.equal(claim.shot.keyframeRunId, "prior-keyframe-run");
  assert.deepEqual(claim.shot.clip, before.clip);
  assert.equal(claim.shot.clipRunId, before.clipRunId);
  assert.deepEqual(claim.shot.output, before.output);
  assert.deepEqual(claim.shot.qa, before.qa);

  const replay = await claimProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
  );
  assert.equal(replay.outcome, "already-owned");
});

test("conditioned project-keyframe CAS is recipe-aware and rejects cross-recipe replay", async () => {
  const runId = "12121212-1212-4212-8212-121212121212";
  const expectedSourceSha256 = await writeConditionedFixture();

  assert.equal(
    (await claimProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
    )).outcome,
    "diverged",
    "the legacy plain wrapper must not guess another Recipe",
  );
  assert.equal(
    (await claimProjectKeyframeRenderForSource(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
      "conditioned-qwen",
    )).outcome,
    "claimed",
  );

  const output = ref(
    "conditioned-project-keyframe_00001_.png",
    `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${runId}`,
  );
  assert.equal(
    (await adoptProjectKeyframeRenderForSource(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
      output,
      "plain",
    )).outcome,
    "diverged",
    "cross-Recipe adoption must fail before replacing media",
  );
  const adoption = await adoptProjectKeyframeRenderForSource(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    output,
    "conditioned-qwen",
  );
  assert.equal(adoption.outcome, "adopted");
  assert.deepEqual(adoption.shot.keyframe, output);
  assert.equal(adoption.shot.keyframeRunId, runId);
});

test("conditioned Candidate settlement restores lifecycle without adopting or invalidating media", async () => {
  const runId = "13131313-1313-4313-8313-131313131313";
  const expectedSourceSha256 = await writeConditionedFixture();
  const project = await getProject(PROJECT_ID);
  const before = project.shots[0];
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    before,
  );
  assert.equal(
    (await claimProjectKeyframeRenderForSource(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
      "conditioned-qwen",
    )).outcome,
    "claimed",
  );

  const settled = await settleProjectKeyframeConditionedCandidateRun(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    source.claimState,
  );
  assert.equal(settled.outcome, "settled");
  assert.equal(settled.shot.promptId, source.claimState.promptId);
  assert.equal(settled.shot.status, source.claimState.status);
  assert.equal(settled.shot.stage, source.claimState.stage);
  assert.equal(settled.shot.error, source.claimState.error);
  assert.deepEqual(settled.shot.keyframe, before.keyframe);
  assert.equal(settled.shot.keyframeRunId, before.keyframeRunId);
  assert.deepEqual(settled.shot.clip, before.clip);
  assert.equal(settled.shot.clipRunId, before.clipRunId);
  assert.deepEqual(settled.shot.output, before.output);
  assert.deepEqual(settled.shot.qa, before.qa);

  const replay = await settleProjectKeyframeConditionedCandidateRun(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    source.claimState,
  );
  assert.equal(replay.outcome, "already-settled");
  assert.deepEqual(replay.shot.keyframe, before.keyframe);
  assert.deepEqual(replay.shot.clip, before.clip);
});

test("verified adoption binds keyframe provenance, clears derived media and keeps the cleared clip as a past take", async () => {
  const runId = "22222222-2222-4222-8222-222222222222";
  await writeFixture(fixtureShot({
    keyframeRunId: "prior-keyframe-run",
    keyframeSource: "handoff-reground",
    originalClip: ref("original-before-retake.mp4", "video/original"),
    originalClipRunId: "original-before-retake-run",
    takes: [{
      clip: ref("past-take.mp4", "video/takes"),
      clipRunId: "past-take-run",
      createdAt: "2026-07-14T00:00:00.000Z",
    }],
  }));
  const expectedSourceSha256 = await sourceSha256();
  assert.equal(
    (await claimProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
    )).outcome,
    "claimed",
  );
  const generated = ref(
    "project-keyframe_00001_.png",
    `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}`,
  );

  const adoption = await adoptProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    generated,
  );

  assert.equal(adoption.outcome, "adopted");
  assert.equal(adoption.shot.promptId, null);
  assert.equal(adoption.shot.status, "completed");
  assert.equal(adoption.shot.stage, "keyframe_ready");
  assert.deepEqual(adoption.shot.keyframe, generated);
  assert.equal(adoption.shot.keyframeRunId, runId);
  assert.equal(adoption.shot.keyframeSource, "generated");
  assert.equal(adoption.shot.clip, null);
  assert.equal(adoption.shot.clipRunId, null);
  assert.equal(adoption.shot.originalClip, null);
  assert.equal(adoption.shot.originalClipRunId, null);
  /* The clip this still clears joins the past takes after the one already there (owner, 2026-12-01: preserve takes). */
  const kept = adoption.shot.takes.map(take => [take.clip.filename, take.clipRunId]);
  assert.deepEqual(kept, [["past-take.mp4", "past-take-run"], ["prior-clip.mp4", "prior-clip-run"]]);
  assert.equal(adoption.shot.output, null);
  assert.equal(adoption.shot.qa, null);
  assert.equal(adoption.shot.error, null);

  const replay = await adoptProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    generated,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.shot.keyframeSource, "generated");
  assert.equal(replay.shot.originalClip, null);
  assert.deepEqual(replay.shot.takes.map(take => [take.clip.filename, take.clipRunId]), kept, "a replay adds nothing twice");
});

test("adoption replay recognizes the verified keyframe after later animation and QA", async () => {
  const runId = "25252525-2525-4252-8252-252525252525";
  await writeFixture(fixtureShot({ keyframeRunId: "prior-keyframe-run" }));
  const expectedSourceSha256 = await sourceSha256();
  await claimProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
  );
  const generated = ref(
    "project-keyframe_00002_.png",
    `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}`,
  );
  assert.equal(
    (await adoptProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
      generated,
    )).outcome,
    "adopted",
  );

  const laterClip = ref("later-animation.mp4", "video/later");
  const laterQa = fixtureShot().qa;
  await updateShot(PROJECT_ID, SHOT_ID, {
    status: "completed",
    stage: "done",
    clip: laterClip,
    clipRunId: "later-clip-run",
    output: laterClip,
    qa: laterQa,
  });

  const replay = await adoptProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    generated,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.deepEqual(replay.shot.clip, laterClip);
  assert.equal(replay.shot.clipRunId, "later-clip-run");
  assert.deepEqual(replay.shot.output, laterClip);
  assert.deepEqual(replay.shot.qa, laterQa);
  assert.equal(replay.shot.stage, "done");
  assert.equal(replay.shot.keyframeSource, "generated");
});

test("failure releases only its exact owner and preserves every prior artifact", async () => {
  const runId = "33333333-3333-4333-8333-333333333333";
  const successorRunId = "44444444-4444-4444-8444-444444444444";
  await writeFixture(fixtureShot({ keyframeRunId: "prior-keyframe-run" }));
  const before = (await getProject(PROJECT_ID)).shots[0];
  const expectedSourceSha256 = await sourceSha256();
  assert.equal(
    (await claimProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
    )).outcome,
    "claimed",
  );

  const failed = await failProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    "Sampler failed.",
  );
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.shot.promptId, null);
  assert.equal(failed.shot.status, "failed");
  assert.equal(failed.shot.stage, "failed");
  assert.equal(failed.shot.error, "Sampler failed.");
  assert.deepEqual(failed.shot.keyframe, before.keyframe);
  assert.equal(failed.shot.keyframeRunId, "prior-keyframe-run");
  assert.deepEqual(failed.shot.clip, before.clip);
  assert.equal(failed.shot.clipRunId, before.clipRunId);
  assert.deepEqual(failed.shot.output, before.output);
  assert.deepEqual(failed.shot.qa, before.qa);

  const replay = await failProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    "Sampler failed.",
  );
  assert.equal(replay.outcome, "stale");
  assert.deepEqual(replay.shot.keyframe, before.keyframe);

  assert.equal(
    (await claimProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      successorRunId,
      expectedSourceSha256,
    )).outcome,
    "claimed",
  );
  const late = await failProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    "Late stale failure.",
  );
  assert.equal(late.outcome, "stale");
  assert.equal(late.shot.promptId, successorRunId);
  assert.equal(late.shot.error, null);

  const staleAdoption = await adoptProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    ref("late-stale.png", "keyframes/stale"),
  );
  assert.equal(staleAdoption.outcome, "stale");
  assert.equal(staleAdoption.shot.promptId, successorRunId);
  assert.deepEqual(staleAdoption.shot.keyframe, before.keyframe);
});

test("source divergence blocks adoption without releasing the exact owner", async () => {
  const runId = "55555555-5555-4555-8555-555555555555";
  await writeFixture(fixtureShot({ keyframeRunId: "prior-keyframe-run" }));
  const before = (await getProject(PROJECT_ID)).shots[0];
  const expectedSourceSha256 = await sourceSha256();
  await claimProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
  );
  await updateShot(PROJECT_ID, SHOT_ID, {
    prompt: "The user changed the exact prompt while the Run was queued.",
  });

  const adoption = await adoptProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
    ref("diverged.png", "keyframes/diverged"),
  );
  assert.equal(adoption.outcome, "diverged");
  assert.equal(adoption.shot.promptId, runId);
  assert.equal(adoption.shot.status, "queued");
  assert.equal(adoption.shot.stage, "keyframe");
  assert.deepEqual(adoption.shot.keyframe, before.keyframe);
  assert.equal(adoption.shot.keyframeRunId, "prior-keyframe-run");
  assert.deepEqual(adoption.shot.clip, before.clip);
  assert.deepEqual(adoption.shot.output, before.output);
});

test("every artifact adoption invalidates is protected by the source CAS", async () => {
  const cases = [
    { label: "keyframe source", patch: { keyframeSource: "handoff" } },
    {
      label: "original clip",
      patch: {
        originalClip: ref("concurrent-original.mp4", "video/original"),
        originalClipRunId: "concurrent-original-run",
      },
    },
    {
      label: "takes",
      patch: {
        takes: [{
          clip: ref("concurrent-take.mp4", "video/takes"),
          clipRunId: "concurrent-take-run",
          createdAt: "2026-07-14T01:00:00.000Z",
        }],
      },
    },
    { label: "QA", patch: { qa: fixtureShot().qa } },
    {
      label: "enhanced clip",
      patch: {
        enhancedClip: {
          ref: ref("concurrent-enhanced.mp4", "video/enhanced"),
          fps: 48,
          createdAt: "2026-07-14T01:00:00.000Z",
        },
      },
    },
    /*
     * The "join QA" divergence case was retired on 2026-08-21 with join QA. The
     * remaining cases keep the CAS invariant anchored, including
     * `keyframeSource: "handoff"`, which stays because the handoff itself does.
     */
  ];

  for (const [index, candidate] of cases.entries()) {
    await writeFixture(fixtureShot({
      keyframeRunId: "prior-keyframe-run",
      qa: null,
    }));
    const runId = `88888888-8888-4888-8${String(index).padStart(3, "0")}-888888888888`;
    const expectedSourceSha256 = await sourceSha256();
    assert.equal(
      (await claimProjectKeyframeRender(
        PROJECT_ID,
        SHOT_ID,
        runId,
        expectedSourceSha256,
      )).outcome,
      "claimed",
      candidate.label,
    );
    await updateShot(PROJECT_ID, SHOT_ID, candidate.patch);
    const adoption = await adoptProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
      ref(`blocked-${index}.png`, "keyframes/blocked"),
    );
    assert.equal(adoption.outcome, "diverged", candidate.label);
    assert.equal(adoption.shot.promptId, runId, candidate.label);
    await failProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      "fixture cleanup",
    );
  }
});

test("concurrent claims admit exactly one project-keyframe Run owner", async () => {
  await writeFixture(fixtureShot({ keyframeRunId: "prior-keyframe-run" }));
  const expectedSourceSha256 = await sourceSha256();
  const claims = await Promise.all([
    claimProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      "66666666-6666-4666-8666-666666666666",
      expectedSourceSha256,
    ),
    claimProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      "77777777-7777-4777-8777-777777777777",
      expectedSourceSha256,
    ),
  ]);

  assert.deepEqual(
    claims.map((claim) => claim.outcome).sort(),
    ["busy", "claimed"],
  );
  const winner = claims.find((claim) => claim.outcome === "claimed");
  const project = await getProject(PROJECT_ID);
  assert.equal(project.shots[0].promptId, winner.shot.promptId);
  assert.equal(project.shots[0].stage, "keyframe");
  assert.equal(project.shots[0].status, "queued");
});

test("lease loss immediately before file replacement cannot adopt output", async () => {
  const runId = "88888888-8888-4888-8888-888888888888";
  await writeFixture(fixtureShot({ keyframeRunId: "prior-keyframe-run" }));
  const before = (await getProject(PROJECT_ID)).shots[0];
  const expectedSourceSha256 = await sourceSha256();
  await claimProjectKeyframeRender(
    PROJECT_ID,
    SHOT_ID,
    runId,
    expectedSourceSha256,
  );
  let assertions = 0;

  await assert.rejects(
    adoptProjectKeyframeRender(
      PROJECT_ID,
      SHOT_ID,
      runId,
      expectedSourceSha256,
      ref("cancelled.png", "keyframes/cancelled"),
      () => {
        assertions += 1;
        if (assertions === 3) throw new Error("lease lost before commit");
      },
    ),
    /lease lost before commit/,
  );
  assert.equal(assertions, 3);

  const project = await getProject(PROJECT_ID);
  const shot = project.shots[0];
  assert.equal(shot.promptId, runId);
  assert.equal(shot.status, "queued");
  assert.equal(shot.stage, "keyframe");
  assert.deepEqual(shot.keyframe, before.keyframe);
  assert.equal(shot.keyframeRunId, "prior-keyframe-run");
  assert.deepEqual(shot.clip, before.clip);
  assert.deepEqual(shot.output, before.output);
  assert.equal(
    (await fs.readdir(tmp)).some((entry) => /^\.db\..+\.tmp$/.test(entry)),
    false,
  );
});
