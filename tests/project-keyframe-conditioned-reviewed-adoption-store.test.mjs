import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";

import { mkProject, mkShot, ref } from "./helpers.mjs";

const sandbox = await fs.mkdtemp(
  path.join(os.tmpdir(), "conditioned-reviewed-keyframe-store-"),
);
process.env.ZB_TEST_PROJECT_DATA_DIR = sandbox;

const {
  claimProjectKeyframeRenderForSource,
  commitReviewedProjectKeyframeConditionedOutput,
  getProject,
  settleProjectKeyframeConditionedCandidateRun,
  updateShot,
} = await import("@/lib/projects/store");
const {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
} = await import(
  "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot"
);

const PROJECT_ID = "reviewed-keyframe-project";
const SHOT_ID = "reviewed-keyframe-shot";
const RUN_ID = "823e4567-e89b-42d3-a456-426614174000";
const SOURCE_ARTIFACT_SHA256 = "a".repeat(64);
const OUTPUT = ref(
  "conditioned_00001_.png",
  `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
);

const priorQa = Object.freeze({
  verdict: "pass",
  score: 0.91,
  reasons: [],
  retries: 0,
  measured: {
    sharpness: 1,
    contrast: 1,
    faceHeightRatio: 0.32,
    textAreaRatio: 0,
  },
  at: "2026-07-14T22:00:00.000Z",
});

function fixtureShot(overrides = {}) {
  return {
    ...mkShot({
      id: SHOT_ID,
      status: "completed",
      stage: "done",
      includeCharacter: true,
      keyframe: ref("prior-keyframe.png", "keyframes/prior"),
      clip: ref("prior-clip.mp4", "video/prior"),
      clipRunId: "prior-clip-run",
    }),
    keyframeRunId: "prior-keyframe-run",
    keyframeSource: "handoff-reground",
    originalClip: ref("prior-original.mp4", "video/original"),
    originalClipRunId: "prior-original-run",
    takes: [{
      clip: ref("prior-take.mp4", "video/takes"),
      clipRunId: "prior-take-run",
      createdAt: "2026-07-14T22:01:00.000Z",
    }],
    output: ref("prior-clip.mp4", "video/prior"),
    qa: priorQa,
    enhancedClip: {
      ref: ref("prior-enhanced.mp4", "video/enhanced"),
      fps: 48,
      createdAt: "2026-07-14T22:02:00.000Z",
    },
    joinQa: {
      pair: "previous-to-current",
      ssim: 0.88,
      msad: 0.04,
      verdict: "continuous",
      at: "2026-07-14T22:03:00.000Z",
    },
    promptId: null,
    keyframePromptId: null,
    error: null,
    ...overrides,
  };
}

function projectFixture(shot = fixtureShot()) {
  const sourceArtifact = {
    ref: ref("front.png", "character-library/actor"),
    artifactId: `sha256:${SOURCE_ARTIFACT_SHA256}`,
    artifactSha256: SOURCE_ARTIFACT_SHA256,
    byteLength: 123_456,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T21:00:00.000Z",
  };
  return mkProject([shot], {
    id: PROJECT_ID,
    slug: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "actor",
      name: "Actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
    updatedAt: "2026-07-14T22:00:00.000Z",
  });
}

async function writeFixture(shot = fixtureShot()) {
  await fs.mkdir(sandbox, { recursive: true });
  await fs.writeFile(
    path.join(sandbox, "db.json"),
    JSON.stringify({
      projects: [projectFixture(shot)],
      __itemsMigrated: true,
    }, null, 2),
    "utf8",
  );
}

async function sourceSnapshot() {
  const project = await getProject(PROJECT_ID);
  assert.ok(project);
  const shot = project.shots.find((candidate) => candidate.id === SHOT_ID);
  assert.ok(shot);
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  return {
    source,
    sha256: projectKeyframeConditionedWorkflowPackageSourceSha256(source),
  };
}

function downstream(shot) {
  return structuredClone({
    keyframe: shot.keyframe,
    keyframeRunId: shot.keyframeRunId,
    keyframeSource: shot.keyframeSource,
    clip: shot.clip,
    clipRunId: shot.clipRunId,
    originalClip: shot.originalClip,
    originalClipRunId: shot.originalClipRunId,
    takes: shot.takes,
    output: shot.output,
    qa: shot.qa,
    enhancedClip: shot.enhancedClip,
    joinQa: shot.joinQa,
  });
}

beforeEach(async () => {
  await writeFixture();
});

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(sandbox, { recursive: true, force: true });
});

test("Candidate claim and settlement preserve downstream media until explicit reviewed commit", async () => {
  const beforeProject = await getProject(PROJECT_ID);
  const before = beforeProject.shots[0];
  const priorDownstream = downstream(before);
  const { source, sha256 } = await sourceSnapshot();

  const claim = await claimProjectKeyframeRenderForSource(
    PROJECT_ID,
    SHOT_ID,
    RUN_ID,
    sha256,
    "conditioned-qwen",
  );
  assert.equal(claim.outcome, "claimed");
  assert.deepEqual(downstream(claim.shot), priorDownstream);

  const settled = await settleProjectKeyframeConditionedCandidateRun(
    PROJECT_ID,
    SHOT_ID,
    RUN_ID,
    sha256,
    source.claimState,
  );
  assert.equal(settled.outcome, "settled");
  assert.equal(settled.shot.promptId, null);
  assert.deepEqual(downstream(settled.shot), priorDownstream);

  const committed = await commitReviewedProjectKeyframeConditionedOutput(
    PROJECT_ID,
    SHOT_ID,
    RUN_ID,
    sha256,
    OUTPUT,
  );
  assert.equal(committed.outcome, "adopted");
  assert.deepEqual(committed.shot.keyframe, OUTPUT);
  assert.equal(committed.shot.keyframeRunId, RUN_ID);
  assert.equal(committed.shot.keyframeSource, "generated");
  assert.equal(committed.shot.clip, null);
  assert.equal(committed.shot.clipRunId, null);
  assert.equal(committed.shot.originalClip, null);
  assert.equal(committed.shot.originalClipRunId, null);
  /* The clip the new still clears joins the past takes after the one already there (owner, 2026-12-01: preserve takes). */
  assert.deepEqual(committed.shot.takes.map(take => [take.clip.filename, take.clipRunId]), [["prior-take.mp4", "prior-take-run"], ["prior-clip.mp4", "prior-clip-run"]]);
  assert.equal(committed.shot.output, null);
  assert.equal(committed.shot.qa, null);
  assert.equal(committed.shot.enhancedClip, null);
  assert.equal(committed.shot.joinQa, null);
  assert.equal(committed.shot.status, "completed");
  assert.equal(committed.shot.stage, "keyframe_ready");
  assert.equal(committed.shot.promptId, null);
  assert.equal(committed.shot.keyframePromptId, null);
});

test("exact CAS replay never invalidates downstream media a second time", async () => {
  const { sha256 } = await sourceSnapshot();
  const first = await commitReviewedProjectKeyframeConditionedOutput(
    PROJECT_ID,
    SHOT_ID,
    RUN_ID,
    sha256,
    OUTPUT,
  );
  assert.equal(first.outcome, "adopted");

  const laterClip = ref("later-approved.mp4", "video/later");
  const laterQa = { ...priorQa, at: "2026-07-14T23:00:00.000Z" };
  await updateShot(PROJECT_ID, SHOT_ID, {
    status: "completed",
    stage: "done",
    clip: laterClip,
    clipRunId: "later-clip-run",
    output: laterClip,
    qa: laterQa,
    enhancedClip: {
      ref: ref("later-enhanced.mp4", "video/later"),
      fps: 48,
      createdAt: "2026-07-14T23:01:00.000Z",
    },
  });
  const beforeReplay = (await getProject(PROJECT_ID)).shots[0];

  const replay = await commitReviewedProjectKeyframeConditionedOutput(
    PROJECT_ID,
    SHOT_ID,
    RUN_ID,
    sha256,
    OUTPUT,
  );
  assert.equal(replay.outcome, "already-adopted");
  assert.deepEqual(replay.shot.clip, beforeReplay.clip);
  assert.equal(replay.shot.clipRunId, beforeReplay.clipRunId);
  assert.deepEqual(replay.shot.output, beforeReplay.output);
  assert.deepEqual(replay.shot.qa, beforeReplay.qa);
  assert.deepEqual(replay.shot.enhancedClip, beforeReplay.enhancedClip);
  assert.equal(replay.shot.stage, "done");
});

test("busy, source-diverged, and stale lifecycle outcomes preserve every downstream artifact", async () => {
  const cases = [
    {
      label: "busy",
      expected: "busy",
      patch: {
        status: "queued",
        stage: "clip",
        promptId: "another-active-run",
      },
    },
    {
      label: "source-diverged",
      expected: "diverged",
      patch: {
        prompt: "A producer changed the exact Shot intent after Candidate settlement.",
      },
    },
    {
      label: "stale-lifecycle",
      expected: "stale",
      patch: {
        status: "completed",
        stage: "keyframe",
        promptId: null,
        keyframePromptId: null,
      },
    },
  ];

  for (const candidate of cases) {
    await writeFixture();
    const { sha256 } = await sourceSnapshot();
    const before = (await getProject(PROJECT_ID)).shots[0];
    const priorDownstream = downstream(before);
    await updateShot(PROJECT_ID, SHOT_ID, candidate.patch);

    const result = await commitReviewedProjectKeyframeConditionedOutput(
      PROJECT_ID,
      SHOT_ID,
      RUN_ID,
      sha256,
      OUTPUT,
    );
    assert.equal(result.outcome, candidate.expected, candidate.label);
    assert.deepEqual(downstream(result.shot), priorDownstream, candidate.label);
    const persisted = (await getProject(PROJECT_ID)).shots[0];
    assert.deepEqual(downstream(persisted), priorDownstream, candidate.label);
  }
});
