import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

import {
  projectKeyframeConditionedEligibility,
} from "@/lib/projects/project-keyframe-conditioned-policy";
import { mkAsset, mkProject, mkShot, ref } from "./helpers.mjs";

const sha256 = "a".repeat(64);
const sourceArtifact = Object.freeze({
  ref: ref("upload-front.png", "character-library/actor"),
  artifactId: `sha256:${sha256}`,
  artifactSha256: sha256,
  byteLength: 12_345,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-07-14T12:00:00.000Z",
});

function characterSnapshot(patch = {}) {
  return {
    characterId: "actor",
    name: "Actor",
    description: "the exact frozen actor description",
    image: sourceArtifact.ref,
    sourceArtifact,
    promptId: null,
    ...patch,
  };
}

function fixture(overrides = {}) {
  const shot = mkShot({
    id: "conditioned-policy-shot",
    includeCharacter: true,
    /*
     * Names a person on purpose. mkShot's default is "a shot", which references
     * no human and correctly raises the `prompt-omits-person` advisory -- real
     * behaviour, but noise in a fixture whose subject is CAST admission. Every
     * real conditioned Shot says who is in frame; this makes the fixture one.
     */
    prompt: "the same person from image 1, a calm close portrait",
    ...overrides.shot,
  });
  Object.assign(shot, overrides.shotFields);
  const project = mkProject([shot], {
    id: "conditioned-policy-project",
    slug: "conditioned-policy-project",
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    character: characterSnapshot(),
    location: null,
    ...overrides.project,
  });
  return { project, shot };
}

test("the conditioned gate admits exactly one frozen hash-bound cast snapshot", () => {
  const { project, shot } = fixture();
  /*
   * `advisories` joined the shape on 2026-08-24. It is deep-equalled here rather
   * than ignored, because the point of this assertion is that the gate returns
   * EXACTLY this and nothing else -- a new key appearing unnoticed is how a
   * consumer starts reading a field the policy never promised.
   *
   * Empty here because the fixture's prompt names a person. The advisory's own
   * behaviour is covered in conditioned-keyframe-prompt-advisory.test.mjs.
   */
  assert.deepEqual(projectKeyframeConditionedEligibility(project, shot), {
    eligible: true,
    lane: "project-keyframe-character-qwen",
    characterId: "actor",
    sourceArtifactId: `sha256:${sha256}`,
    secondCharacterId: null,
    secondSourceArtifactId: null,
    blockers: [],
    advisories: [],
  });

  const shotOwned = fixture({
    shotFields: { castMemberIds: ["actor"] },
    project: {
      character: null,
      castDescriptors: {
        actor: {
          name: "Actor",
          description: "the exact frozen actor description",
          image: sourceArtifact.ref,
          sourceArtifact,
        },
      },
    },
  });
  assert.equal(
    projectKeyframeConditionedEligibility(shotOwned.project, shotOwned.shot).eligible,
    true,
  );
});

test("the conditioned gate fails closed on cast and Source Artifact authority", () => {
  const cases = [
    {
      name: "no effective cast",
      shotFields: { castMemberIds: [] },
      code: "cast-count",
    },
    {
      /*
       * TWO is admitted now (#69) -- see the dedicated test below. THREE is
       * where the gate closes, because two is what the graph binds: the
       * two-character Fork declares `referenceImage` and `secondReferenceImage`
       * and nothing more. The installed Qwen node exposes a third image input
       * and the character library already proves the three-reference fork, so a
       * third character is the same work again, deliberately not done until a
       * Shot needs it.
       */
      name: "three effective cast members",
      shotFields: { castMemberIds: ["actor", "second", "third"] },
      project: {
        castDescriptors: {
          actor: characterSnapshot(),
          second: characterSnapshot({ characterId: "second" }),
          third: characterSnapshot({ characterId: "third" }),
        },
      },
      code: "cast-count",
    },
    {
      name: "missing frozen snapshot",
      shotFields: { castMemberIds: ["missing"] },
      project: { character: null, castDescriptors: {} },
      code: "cast-snapshot",
    },
    {
      name: "missing Source Artifact",
      project: {
        character: characterSnapshot({ sourceArtifact: undefined }),
      },
      code: "source-artifact",
    },
    {
      name: "malformed Source Artifact identity",
      project: {
        character: characterSnapshot({
          sourceArtifact: {
            ...sourceArtifact,
            artifactId: `sha256:${"b".repeat(64)}`,
          },
        }),
      },
      code: "source-artifact",
    },
  ];

  for (const candidate of cases) {
    const { project, shot } = fixture(candidate);
    const decision = projectKeyframeConditionedEligibility(project, shot);
    assert.equal(decision.eligible, false, candidate.name);
    assert.equal(decision.blockers[0].code, candidate.code, candidate.name);
  }
});

test("the conditioned gate rejects every undeclared project-keyframe control", () => {
  const cases = [
    {
      shotFields: {
        pose: { joints: {}, strength: 0.5, imageName: "pose.png" },
      },
      code: "pose",
    },
    // The project-level case is gone with the control. It offered a capability
    // the lane cannot have and stranded whole projects, because the clear button
    // reaches only the shot field. A per-shot request is still refused.
    { shotFields: { promptEnhance: true }, code: "prompt-enhancement" },
    { shotFields: { cameraMove: "dolly-in" }, code: "camera-move" },
    {
      project: {
        sceneLooks: {
          "1": { characterId: "actor", lookId: "look", name: "Look", description: "wardrobe", image: null },
        },
      },
      code: "character-look",
    },
    {
      shotFields: { referenceImage: ref("reference.png", "refs") },
      code: "reference-image",
    },
  ];

  for (const candidate of cases) {
    const { project, shot } = fixture(candidate);
    const decision = projectKeyframeConditionedEligibility(project, shot);
    assert.equal(decision.eligible, false, candidate.code);
    assert.ok(
      decision.blockers.some((blocker) => blocker.code === candidate.code),
      candidate.code,
    );
  }
});

test("the shared gate remains client-safe and never hashes or reads Source Artifact bytes", async () => {
  const source = await fs.readFile(
    new URL("../lib/projects/project-keyframe-conditioned-policy.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /server-only|node:|createHash|readFile|refToPath/);
  assert.match(source, /admission must verify those bytes before staging the Run input/);
});

test("the conditioned lane is reachable without a project setting no surface can write", () => {
  /*
   * THE DEFECT THIS PINS. The lane used to require
   * `project.keyframeEngine === "qwen-edit"`. That field's only writer was the
   * Director Panel, deleted 2026-08-18, and the new-project wizard never set it —
   * so every project held the "z-image" default and this lane, the ONLY Recipe
   * that declares a character, could not be reached from the UI at all.
   *
   * Eligibility must therefore depend only on facts about the Shot, never on a
   * project setting with no writer behind it. If a future change reintroduces
   * such a gate, this fails.
   */
  const eligible = fixture({
    shot: { includeCharacter: true },
    shotFields: { castMemberIds: ["actor"] },
  });
  for (const engine of ["z-image", "qwen-edit", "ingredients", undefined]) {
    const project = { ...eligible.project, keyframeEngine: engine };
    const result = projectKeyframeConditionedEligibility(project, eligible.shot);
    assert.equal(
      result.blockers.some((blocker) => blocker.code === "keyframe-engine"),
      false,
      `keyframeEngine=${String(engine)} must not decide whether this lane exists`,
    );
  }
});

/*
 * TWO CHARACTERS (#69).
 *
 * The gate refused anything but one, which was honest for a Recipe binding a
 * single Source Artifact -- and it made the only image-conditioned lane unusable
 * on the films it exists for. A storyboard whose panels show two characters
 * together was refused on nearly every panel, with no fallback: no identity
 * adapter, no LoRA, and the clip lane's entire identity channel is the one
 * keyframe this Recipe declined to make.
 */
test("the conditioned gate admits TWO distinct hash-bound cast characters", () => {
  const two = fixture({
    shotFields: { castMemberIds: ["actor", "second"] },
    project: {
      castDescriptors: {
        actor: characterSnapshot(),
        second: characterSnapshot({ characterId: "second" }),
      },
    },
  });
  const decision = projectKeyframeConditionedEligibility(two.project, two.shot);
  assert.deepEqual(decision.blockers, [], "two hash-bound characters must be admitted");
  assert.equal(decision.eligible, true);
  assert.equal(decision.characterId, "actor");
  assert.equal(decision.secondCharacterId, "second");
  assert.equal(decision.secondSourceArtifactId, `sha256:${sha256}`);

  // One character still reports NO second, so a caller cannot mistake the
  // one-reference Recipe for the two-reference one.
  const one = fixture();
  const single = projectKeyframeConditionedEligibility(one.project, one.shot);
  assert.equal(single.secondCharacterId, null);
  assert.equal(single.secondSourceArtifactId, null);
});

test("two SLOTS mean two PEOPLE, and a half-bound second character is refused", () => {
  // The same character twice passes every structural check and asks the model to
  // place one person twice, which reads as a defect in the render.
  const duplicated = fixture({
    shotFields: { castMemberIds: ["actor", "actor"] },
    project: { castDescriptors: { actor: characterSnapshot() } },
  });
  const dup = projectKeyframeConditionedEligibility(duplicated.project, duplicated.shot);
  if (dup.eligible) {
    assert.equal(dup.secondCharacterId, null,
      "a repeated id must not resolve as two cast members");
  } else {
    assert.equal(dup.blockers[0].code, "cast-count");
  }

  // The SECOND character must clear the same Source Artifact bar as the first.
  const halfBound = fixture({
    shotFields: { castMemberIds: ["actor", "second"] },
    project: {
      castDescriptors: {
        actor: characterSnapshot(),
        second: characterSnapshot({ characterId: "second", sourceArtifact: undefined }),
      },
    },
  });
  const half = projectKeyframeConditionedEligibility(halfBound.project, halfBound.shot);
  assert.equal(half.eligible, false, "an unbound second character must not be admitted");
  assert.equal(half.blockers[0].code, "source-artifact");
});
