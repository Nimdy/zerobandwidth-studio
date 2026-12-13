import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const artifactSha256 = "a".repeat(64);
const sourceArtifact = Object.freeze({
  ref: ref("upload-front.png", "character-library/actor"),
  artifactId: `sha256:${artifactSha256}`,
  artifactSha256,
  byteLength: 12_345,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-07-14T12:00:00.000Z",
});

function fixture(overrides = {}) {
  const shot = mkShot({
    id: "conditioned-shot",
    includeCharacter: true,
    ...overrides.shot,
  });
  Object.assign(shot, {
    prompt: "  exact prompt bytes\r\nremain exact\t ",
    seed: 43,
    width: 960,
    height: 544,
    ...overrides.shotFields,
  });
  const project = mkProject([shot], {
    id: "conditioned-project",
    slug: "conditioned-project",
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    character: {
      characterId: "actor",
      description: "the exact frozen actor description",
      image: sourceArtifact.ref,
      sourceArtifact,
      promptId: null,
    },
    location: null,
    ...overrides.project,
  });
  return { project, shot };
}

test("the conditioned source freezes one project-owned character Source Artifact and exact Shot authority", () => {
  const { project, shot } = fixture();
  const snapshot = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );

  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.lane, "project-keyframe-character-qwen");
  assert.equal(snapshot.projectId, project.id);
  assert.equal(snapshot.shotId, shot.id);
  assert.equal(snapshot.rawPrompt, shot.prompt);
  assert.equal(snapshot.seed, 43);
  assert.equal(snapshot.width, 960);
  assert.equal(snapshot.height, 544);
  assert.deepEqual(snapshot.promptAuthorshipPointer, null);
  assert.deepEqual(snapshot.characterAuthority, {
    kind: "qwen-image-edit-source-artifact",
    origin: "shot",
    characterId: "actor",
    snapshot: {
      characterId: "actor",
      name: null,
      description: "the exact frozen actor description",
      image: sourceArtifact.ref,
      sourceArtifact,
    },
  });
  assert.deepEqual(snapshot.unsupportedControls, {
    pose: null,
    ingredientsGuide: false,
    loraBinding: null,
    promptEnhance: false,
    cameraMove: null,
    shotDesignAssetIds: [],
    projectItemIds: [],
    legacyProjectDesignAssetIds: [],
    effectiveLocation: null,
    separateReferenceImage: null,
  });
  assert.deepEqual(snapshot.priorMedia.keyframe, { ref: null, runId: null });
  assert.deepEqual(snapshot.claimState, {
    status: "draft",
    stage: "idle",
    promptId: null,
    keyframePromptId: null,
    error: null,
  });
  assert.deepEqual(
    parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(snapshot),
    snapshot,
  );
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.characterAuthority.snapshot.sourceArtifact), true);
});


test("the conditioned source SHA excludes claim ownership but protects character, prompt, planning, and prior-media facts", () => {
  const { project, shot } = fixture();
  const snapshot = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const initialSha = projectKeyframeConditionedWorkflowPackageSourceSha256(snapshot);

  const claimed = structuredClone(snapshot);
  claimed.claimState = {
    status: "queued",
    stage: "keyframe",
    promptId: "run-1",
    keyframePromptId: null,
    error: null,
  };
  assert.equal(
    projectKeyframeConditionedWorkflowPackageSourceSha256(claimed),
    initialSha,
  );

  const mutations = [
    ["prompt", (value) => { value.rawPrompt = "another exact prompt"; }],
    ["character description", (value) => {
      value.characterAuthority.snapshot.description = "changed frozen descriptor";
    }],
    ["source artifact", (value) => {
      const nextSha = "b".repeat(64);
      value.characterAuthority.snapshot.sourceArtifact.artifactSha256 = nextSha;
      value.characterAuthority.snapshot.sourceArtifact.artifactId = `sha256:${nextSha}`;
    }],
    ["planning", (value) => { value.planningFacts.mood = "another mood"; }],
    ["prior media", (value) => {
      value.priorMedia.keyframe = {
        ref: ref("prior-keyframe.png", "keyframes"),
        runId: "prior-run",
      };
    }],
  ];
  for (const [label, mutate] of mutations) {
    const candidate = structuredClone(snapshot);
    mutate(candidate);
    assert.notEqual(
      projectKeyframeConditionedWorkflowPackageSourceSha256(candidate),
      initialSha,
      label,
    );
  }
});

test("conditioned source recovery rejects hidden fields and invented authority or control facts", () => {
  const { project, shot } = fixture();
  const snapshot = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const candidates = [
    { ...snapshot, hiddenGraphControl: true },
    { ...snapshot, lane: "project-keyframe-plain" },
    {
      ...snapshot,
      characterAuthority: {
        ...snapshot.characterAuthority,
        hiddenLibraryLookup: true,
      },
    },
    {
      ...snapshot,
      characterAuthority: {
        ...snapshot.characterAuthority,
        snapshot: {
          ...snapshot.characterAuthority.snapshot,
          characterId: "different-character",
        },
      },
    },
    {
      ...snapshot,
      characterAuthority: {
        ...snapshot.characterAuthority,
        characterId: null,
        snapshot: {
          ...snapshot.characterAuthority.snapshot,
          characterId: null,
        },
      },
    },
    {
      ...snapshot,
      characterAuthority: {
        ...snapshot.characterAuthority,
        snapshot: {
          ...snapshot.characterAuthority.snapshot,
          sourceArtifact: {
            ...snapshot.characterAuthority.snapshot.sourceArtifact,
            artifactId: `sha256:${"b".repeat(64)}`,
          },
        },
      },
    },
    {
      ...snapshot,
      unsupportedControls: {
        ...snapshot.unsupportedControls,
        promptEnhance: true,
      },
    },
    {
      ...snapshot,
      unsupportedControls: {
        ...snapshot.unsupportedControls,
        shotDesignAssetIds: ["hidden-prop"],
      },
    },
    {
      ...snapshot,
      planningFacts: {
        ...snapshot.planningFacts,
        submission: "submitted",
      },
    },
  ];
  for (const candidate of candidates) {
    assert.throws(
      () => parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(candidate),
      /conditioned|source|authority|control|planning/i,
    );
  }
});

test("conditioned source creation fails closed when its narrow Recipe cannot represent a control", () => {
  const cases = [
    {
      shotFields: { pose: { joints: {}, strength: 0.5, imageName: "pose.png" } },
      error: /pose/i,
    },
    { shotFields: { promptEnhance: true }, error: /enhancement/i },
    { shotFields: { cameraMove: "dolly-in" }, error: /camera/i },
    {
      shotFields: { referenceImage: ref("other.png", "references") },
      error: /reference image/i,
    },
  ];
  for (const candidate of cases) {
    const { project, shot } = fixture(candidate);
    assert.throws(
      () => createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot),
      candidate.error,
      JSON.stringify(candidate),
    );
  }
});

test("conditioned snapshot creation is server-only but does not inspect live library or filesystem bytes", async () => {
  const source = await fs.readFile(
    new URL(
      "../lib/projects/project-keyframe-conditioned-workflow-package-snapshot.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(source, /import "server-only"/);
  assert.doesNotMatch(
    source,
    /node:|createHash|readFile|refToPath|getCharacter|character-(?:store|server)/,
  );
  assert.match(source, /Live character inventory and filesystem bytes are not/);
});

/*
 * THE DIGEST MUST NOT MOVE (#69).
 *
 * Adding the two-character shape meant touching the source snapshot, which is a
 * hashed surface: `project_keyframe_reviewed_adoptions.source_sha256` records
 * what each adopted keyframe was rendered from, and "moving a digest has parked
 * the GPU worker and re-claimed every 30s" is a failure this project has already
 * paid for once.
 *
 * The fixture is a REAL version-1 snapshot lifted out of a stored receipt on the
 * owner's rig, and the expected hash is the `source_sha256` its adoption record
 * carried BEFORE the two-character work began. A synthetic fixture could not
 * prove this: it would only assert the code agrees with itself.
 */
test("a real stored v1 snapshot still parses, and hashes to what its adoption recorded", async () => {
  const stored = JSON.parse(await fs.readFile(
    new URL("./fixtures/conditioned-keyframe-source-v1.json", import.meta.url), "utf8"));

  const parsed = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    structuredClone(stored),
  );
  assert.equal(parsed.version, 1);
  assert.deepEqual(
    Object.keys(parsed).sort(),
    Object.keys(stored).sort(),
    "a v1 snapshot must gain no key -- the key set IS the hash",
  );
  assert.equal(
    parsed.secondCharacterAuthority,
    undefined,
    "the one-character shape must not carry the two-character field, even as null",
  );
  assert.equal(
    projectKeyframeConditionedWorkflowPackageSourceSha256(parsed),
    "67ca8627ef3373b5502cf68f059de5e1b9a6ba2e5a8c2262f37a7e7c850207cd",
    "the recorded adoption source_sha256 must still reproduce, or every stored receipt now lies",
  );
});

test("the two-character shape is version 2, and neither version may wear the other's keys", async () => {
  const stored = JSON.parse(await fs.readFile(
    new URL("./fixtures/conditioned-keyframe-source-v1.json", import.meta.url), "utf8"));

  // A second authority, distinct from the first.
  const second = structuredClone(stored.characterAuthority);
  second.characterId = "second-character";
  second.snapshot.characterId = "second-character";

  const two = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
    ...structuredClone(stored),
    version: 2,
    secondCharacterAuthority: second,
  });
  assert.equal(two.version, 2);
  assert.equal(two.secondCharacterAuthority.characterId, "second-character");
  assert.notEqual(
    projectKeyframeConditionedWorkflowPackageSourceSha256(two),
    "67ca8627ef3373b5502cf68f059de5e1b9a6ba2e5a8c2262f37a7e7c850207cd",
    "two characters must not hash as one -- the receipt has to be able to tell them apart",
  );

  // Version 1 carrying the second key, and version 2 without it, are both a
  // snapshot claiming a shape it does not have. Refused, not coerced.
  assert.throws(
    () => parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
      ...structuredClone(stored),
      secondCharacterAuthority: second,
    }),
    /version, lane, or fields are invalid/,
  );
  assert.throws(
    () => parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
      ...structuredClone(stored),
      version: 2,
    }),
    /version, lane, or fields are invalid/,
  );

  // Two SLOTS, two PEOPLE.
  assert.throws(
    () => parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot({
      ...structuredClone(stored),
      version: 2,
      secondCharacterAuthority: structuredClone(stored.characterAuthority),
    }),
    /two distinct cast characters/,
  );
});
