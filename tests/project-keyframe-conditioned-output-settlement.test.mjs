import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createProjectKeyframeConditionedWorkflowPackagePayload,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import {
  adoptProjectKeyframeConditionedOutput,
} from "@/lib/projects/project-keyframe-conditioned-output-settlement-server";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const PROJECT_ID = "conditioned-settlement-project";
const SHOT_ID = "conditioned-settlement-shot";
const RUN_ID = "29292929-2929-4929-8929-292929292929";
const SOURCE_SHA256 = "b".repeat(64);
const OUTPUT_SHA256 = "c".repeat(64);
const OUTPUT_EVENT_ID = "d".repeat(64);
const OUTPUT = ref(
  "conditioned-settlement_00001_.png",
  `keyframe/projects/${PROJECT_ID}/shots/${SHOT_ID}/runs/${RUN_ID}`,
);

function fixture() {
  const sourceArtifact = {
    ref: ref("front-source.png", "character-library/settlement-actor"),
    artifactId: `sha256:${SOURCE_SHA256}`,
    artifactSha256: SOURCE_SHA256,
    byteLength: 123_456,
    provenance: "source-upload",
    selectedFrom: { kind: "managed-view", view: "front" },
    selectedAt: "2026-07-14T12:00:00.000Z",
  };
  const shot = mkShot({
    id: SHOT_ID,
    includeCharacter: true,
    keyframe: ref("prior.png", "keyframes/prior"),
    status: "completed",
    stage: "keyframe_ready",
  });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: PROJECT_ID,
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    character: {
      characterId: "settlement-actor",
      description: "the exact frozen actor",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
    location: null,
  });
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      prompt: shot.prompt,
    }),
  });
  return { payload, source };
}

function checkpoint(refValue = OUTPUT) {
  return {
    outputs: [{
      direction: "output",
      role: "generated-image",
      ordinal: 0,
      mediaKind: "image",
      state: "present",
      identity: {
        sha256: OUTPUT_SHA256,
        byteLength: 4321,
        locator: refValue,
      },
    }],
  };
}

test("conditioned output verifies receipt bytes and THEN adopts onto the Shot", async () => {
  /*
   * UPDATED 2026-08-25. This asserted that verification "releases only Candidate
   * ownership" -- the review gate. Review is no longer a gate, so the terminal
   * step writes the keyframe.
   *
   * The ORDER is what this test is really for and it has not moved: receipt
   * binding, then byte re-hash, then the Shot write. The verification is the
   * reason this lane keeps its own adoption function instead of reusing the
   * plain arm, which performs neither check.
   */
  const { payload } = fixture();
  const calls = [];
  const result = await adoptProjectKeyframeConditionedOutput({
    payload,
    runId: RUN_ID,
    output: OUTPUT,
  }, {
    readCheckpoint() {
      calls.push("receipt");
      return checkpoint();
    },
    async identifyArtifact() {
      calls.push("rehash");
      return { sha256: OUTPUT_SHA256, byteLength: 4321 };
    },
    async adoptShot(...args) {
      calls.push("adopt");
      assert.deepEqual(args.slice(0, 6), [
        PROJECT_ID,
        SHOT_ID,
        RUN_ID,
        payload.resource.sourceSha256,
        OUTPUT,
        "conditioned-qwen",
      ], "the verified output must be adopted under its own Recipe kind");
      return { outcome: "adopted", shot: null };
    },
  });
  assert.deepEqual(calls, ["receipt", "rehash", "adopt"]);
  assert.equal(result.outcome, "adopted");
});

test("a crash-replay is idempotent and reports worker success", async () => {
  const { payload } = fixture();
  const result = await adoptProjectKeyframeConditionedOutput({
    payload,
    runId: RUN_ID,
    output: OUTPUT,
  }, {
    readCheckpoint: () => checkpoint(),
    identifyArtifact: async () => ({ sha256: OUTPUT_SHA256, byteLength: 4321 }),
    adoptShot: async () => ({ outcome: "already-adopted", shot: null }),
  });
  assert.equal(result.outcome, "already-adopted");
});

test("receipt locator or byte drift fails BEFORE anything is written to the Shot", async () => {
  const { payload } = fixture();
  let releases = 0;
  const dependencies = {
    readCheckpoint: () => checkpoint(ref("other.png", "wrong")),
    identifyArtifact: async () => ({ sha256: OUTPUT_SHA256, byteLength: 4321 }),
    adoptShot: async () => {
      releases += 1;
      return { outcome: "adopted", shot: null };
    },
  };
  await assert.rejects(
    adoptProjectKeyframeConditionedOutput({
      payload,
      runId: RUN_ID,
      output: OUTPUT,
    }, dependencies),
    /exact present output receipt/i,
  );
  assert.equal(releases, 0);

  await assert.rejects(
    adoptProjectKeyframeConditionedOutput({
      payload,
      runId: RUN_ID,
      output: OUTPUT,
    }, {
      ...dependencies,
      readCheckpoint: () => checkpoint(),
      identifyArtifact: async () => ({ sha256: "e".repeat(64), byteLength: 4321 }),
    }),
    /bytes changed/i,
  );
  assert.equal(releases, 0);
});

test("a foreign Run id cannot adopt onto another conditioned payload", async () => {
  const { payload } = fixture();
  await assert.rejects(
    adoptProjectKeyframeConditionedOutput({
      payload,
      runId: "30303030-3030-4030-8030-303030303030",
      output: OUTPUT,
    }, {
      readCheckpoint: () => checkpoint(),
      identifyArtifact: async () => ({ sha256: OUTPUT_SHA256, byteLength: 4321 }),
      adoptShot: async () => ({ outcome: "adopted", shot: null }),
    }),
    /referenceImage|Run-owned output prefix|scope/i,
  );
});
