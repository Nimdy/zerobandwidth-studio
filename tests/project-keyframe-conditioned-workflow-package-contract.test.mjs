import { test } from "node:test";
import assert from "node:assert/strict";

import { compileWorkflowPackage } from "@/lib/comfy/workflow-package-server";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  assertProjectKeyframeConditionedWorkflowPackagePayload,
  assertProjectKeyframeConditionedWorkflowPackageRunIdentity,
  createProjectKeyframeConditionedWorkflowPackagePayload,
  PROJECT_KEYFRAME_CONDITIONED_BINDING_IDS,
  PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION,
  projectKeyframeConditionedOutputPrefix,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-contract";
import {
  createProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { exactPromptAuthorshipEvidence, mkProject, mkShot, ref } from "./helpers.mjs";

const PROJECT_ID = "conditioned-contract-project";
const SHOT_ID = "conditioned-contract-shot";
const RUN_ID = "123e4567-e89b-42d3-a456-426614174000";
const ARTIFACT_SHA256 = "a".repeat(64);
const SOURCE_ARTIFACT = {
  ref: ref("upload-front.png", "character-library/actor"),
  artifactId: `sha256:${ARTIFACT_SHA256}`,
  artifactSha256: ARTIFACT_SHA256,
  byteLength: 123_456,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-07-14T12:00:00.000Z",
};

function fixture() {
  const shot = mkShot({
    id: SHOT_ID,
    prompt: "  The exact woman stands in a vast rehearsal hall.\r\nNatural window light.  ",
    includeCharacter: true,
  });
  Object.assign(shot, { seed: 43, width: 1024, height: 576 });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: "not-output-authority",
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: {
      characterId: "actor",
      description: "the frozen exact actor",
      image: SOURCE_ARTIFACT.ref,
      sourceArtifact: SOURCE_ARTIFACT,
      promptId: null,
    },
  });
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    project,
    shot,
  );
  const plan = planWorkflowPackageRunInputLocator({
    runId: RUN_ID,
    role: "source-image",
    ordinal: 0,
    sha256: ARTIFACT_SHA256,
    extension: "png",
  });
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      prompt: shot.prompt,
    }),
  });
  return { project, shot, source, plan, payload };
}

test("the conditioned payload binds one exact Qwen model, source input, raw prompt, and raster", async () => {
  const { shot, source, plan, payload } = fixture();
  const parsed = assertProjectKeyframeConditionedWorkflowPackagePayload(payload, {
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    runId: RUN_ID,
  });

  assert.equal(PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION, "project-keyframe-character-qwen@1");
  assert.equal(
    parsed.package.expectedRevisionId,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  );
  assert.equal(parsed.contractVersion, 2);
  assert.equal(
    parsed.modelManifest.manifestSha256,
    QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  );
  assert.equal(parsed.resource.sourceSha256, projectKeyframeConditionedWorkflowPackageSourceSha256(source));
  assert.deepEqual(parsed.bindings, [
    { slotId: "referenceImage", value: plan.selector },
    { slotId: "prompt", value: shot.prompt },
    { slotId: "seed", value: 43 },
    { slotId: "width", value: 1024 },
    { slotId: "height", value: 576 },
    {
      slotId: "outputPrefix",
      value: projectKeyframeConditionedOutputPrefix({
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        runId: RUN_ID,
      }),
    },
  ]);
  assert.deepEqual(parsed.intent, {
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    characterId: "actor",
    sourceArtifactId: `sha256:${ARTIFACT_SHA256}`,
    promptAuthorship: parsed.intent.promptAuthorship,
    recipeQualification: "candidate",
    runDiscipline: "experiment",
  });

  const compilation = await compileWorkflowPackage({
    artifactId: parsed.package.artifactId,
    expectedRevisionId: parsed.package.expectedRevisionId,
    bindings: parsed.bindings,
  });
  assert.deepEqual(
    compilation.receipt.slots.map((slot) => slot.name),
    [...PROJECT_KEYFRAME_CONDITIONED_BINDING_IDS],
  );
  assert.equal(compilation.workflow["8"].inputs.prompt, shot.prompt);
  assert.equal(compilation.workflow["12"].inputs.width, 1024);
  assert.equal(compilation.workflow["12"].inputs.height, 576);
  assert.equal(compilation.workflow["10"].inputs.prompt, "");
});

test("the conditioned contract rejects every source, recipe, model, selector, and binding forgery", () => {
  const { payload } = fixture();
  const reject = (candidate, label) => assert.throws(
    () => assertProjectKeyframeConditionedWorkflowPackagePayload(candidate),
    /conditioned|source|Recipe|model|binding|intent|scope|unsupported|malformed/i,
    label,
  );

  reject({ ...payload, contractVersion: 1, modelManifest: undefined }, "legacy payload");
  reject({ ...payload, resource: { ...payload.resource, sourceSha256: "0".repeat(64) } }, "source hash");
  reject({ ...payload, recipe: { ...payload.recipe, id: "project-keyframe-plain" } }, "recipe");
  reject({
    ...payload,
    package: {
      ...payload.package,
      expectedRevisionId: `${payload.package.artifactId}@sha256:${"0".repeat(64)}`,
    },
  }, "package revision");
  reject({
    ...payload,
    modelManifest: { ...payload.modelManifest, manifestSha256: "0".repeat(64) },
  }, "model manifest");
  reject({ ...payload, intent: { ...payload.intent, hiddenPrompt: "rewrite" } }, "hidden intent");
  reject({
    ...payload,
    bindings: payload.bindings.map((binding) => binding.slotId === "referenceImage"
      ? { ...binding, value: "../../live-library.png" }
      : binding),
  }, "selector");
  reject({
    ...payload,
    bindings: payload.bindings.map((binding) => binding.slotId === "prompt"
      ? { ...binding, value: "a rewritten prompt" }
      : binding),
  }, "prompt");
  reject({
    ...payload,
    bindings: [...payload.bindings, { slotId: "cfg", value: 9 }],
  }, "extra slot");
});

test("the conditioned reference binding is exactly source-image ordinal zero for the frozen artifact hash", () => {
  const { plan, payload } = fixture();
  assert.doesNotThrow(() => assertProjectKeyframeConditionedWorkflowPackagePayload(
    payload,
    { projectId: PROJECT_ID, shotId: SHOT_ID, runId: RUN_ID },
  ));
  const referenceBinding = payload.bindings.find(
    (binding) => binding.slotId === "referenceImage",
  );
  assert.equal(referenceBinding.value, plan.selector);

  const wrongRunId = "223e4567-e89b-42d3-a456-426614174000";
  const selectors = {
    role: planWorkflowPackageRunInputLocator({
      runId: RUN_ID,
      role: "reference-image",
      ordinal: 0,
      sha256: ARTIFACT_SHA256,
      extension: "png",
    }).selector,
    ordinal: planWorkflowPackageRunInputLocator({
      runId: RUN_ID,
      role: "source-image",
      ordinal: 1,
      sha256: ARTIFACT_SHA256,
      extension: "png",
    }).selector,
    selector: planWorkflowPackageRunInputLocator({
      runId: wrongRunId,
      role: "source-image",
      ordinal: 0,
      sha256: ARTIFACT_SHA256,
      extension: "png",
    }).selector,
    hash: planWorkflowPackageRunInputLocator({
      runId: RUN_ID,
      role: "source-image",
      ordinal: 0,
      sha256: "b".repeat(64),
      extension: "png",
    }).selector,
    name: plan.selector.replace(/\.png$/, "-copy.png"),
  };
  for (const [label, selector] of Object.entries(selectors)) {
    const candidate = {
      ...payload,
      bindings: payload.bindings.map((binding) => binding.slotId === "referenceImage"
        ? { ...binding, value: selector }
        : binding),
    };
    assert.throws(
      () => assertProjectKeyframeConditionedWorkflowPackagePayload(candidate, {
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        runId: RUN_ID,
      }),
      /referenceImage|Run-owned|source-image|binding|selector/i,
      label,
    );
  }
});

test("indexed Run identity closes project, Shot, recipe input, and output-prefix replay", () => {
  const { payload } = fixture();
  assert.doesNotThrow(() => assertProjectKeyframeConditionedWorkflowPackageRunIdentity(
    payload,
    {
      id: RUN_ID,
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      stage: "keyframe",
      resourceType: "project-keyframe",
      resourceId: SHOT_ID,
    },
  ));

  for (const run of [
    { id: "223e4567-e89b-42d3-a456-426614174000" },
    { projectId: "other-project" },
    { shotId: "other-shot" },
    { stage: "clip" },
    { resourceType: "item" },
    { resourceId: "other-shot" },
  ]) {
    assert.throws(
      () => assertProjectKeyframeConditionedWorkflowPackageRunIdentity(payload, {
        id: RUN_ID,
        projectId: PROJECT_ID,
        shotId: SHOT_ID,
        stage: "keyframe",
        resourceType: "project-keyframe",
        resourceId: SHOT_ID,
        ...run,
      }),
      /conditioned|Run|scope|project|Shot|resource|stage|binding/i,
    );
  }
});

/*
 * TWO CHARACTERS, END TO END (#69).
 *
 * The half-migration this guards against is specific and silent: a Shot with two
 * cast members passing the policy gate, then compiling through the ONE-reference
 * graph. That renders one person, emits a receipt naming two, and fails nowhere.
 * So the source snapshot -- not a caller, not a flag -- selects the package, and
 * every check downstream is derived from it.
 */
const SECOND_ARTIFACT_SHA256 = "c".repeat(64);
const SECOND_SOURCE_ARTIFACT = {
  ref: ref("upload-front.png", "character-library/second"),
  artifactId: `sha256:${SECOND_ARTIFACT_SHA256}`,
  artifactSha256: SECOND_ARTIFACT_SHA256,
  byteLength: 222_222,
  provenance: "source-upload",
  selectedFrom: { kind: "managed-view", view: "front" },
  selectedAt: "2026-08-26T12:00:00.000Z",
};

function twoCharacterFixture() {
  const shot = mkShot({
    id: SHOT_ID,
    prompt: "The exact two of them face each other across the signal field.",
    includeCharacter: true,
  });
  Object.assign(shot, {
    seed: 43,
    width: 1024,
    height: 576,
    castMemberIds: ["actor", "second"],
  });
  const project = mkProject([shot], {
    id: PROJECT_ID,
    slug: "two-character-contract",
    keyframeEngine: "qwen-edit",
    promptEnhance: false,
    location: null,
    character: null,
    castDescriptors: {
      actor: {
        characterId: "actor",
        name: "Actor",
        description: "the frozen exact actor",
        image: SOURCE_ARTIFACT.ref,
        sourceArtifact: SOURCE_ARTIFACT,
      },
      second: {
        characterId: "second",
        name: "Second",
        description: "the frozen exact second character",
        image: SECOND_SOURCE_ARTIFACT.ref,
        sourceArtifact: SECOND_SOURCE_ARTIFACT,
      },
    },
  });
  const source = createProjectKeyframeConditionedWorkflowPackageSourceSnapshot(project, shot);
  const payload = createProjectKeyframeConditionedWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: PROJECT_ID,
      shotId: SHOT_ID,
      prompt: shot.prompt,
    }),
  });
  return { project, shot, source, payload };
}

test("a two-character Shot selects the two-reference package and binds BOTH images", async () => {
  const { source, payload } = twoCharacterFixture();

  assert.equal(source.version, 2, "two cast members must freeze the version-2 shape");
  assert.equal(source.secondCharacterAuthority.characterId, "second");
  assert.equal(
    payload.package.artifactId,
    "qwen-image-edit-2511-project-keyframe-two-reference",
    "the source, not the caller, chooses the graph",
  );

  const bindings = new Map(payload.bindings.map((b) => [b.slotId, b.value]));
  assert.equal(bindings.size, 7);
  const first = planWorkflowPackageRunInputLocator({
    runId: RUN_ID, role: "source-image", ordinal: 0, sha256: ARTIFACT_SHA256, extension: "png",
  });
  /*
   * A DISTINCT ROLE at ordinal 0. The receipt's multi-input validator matches a
   * prepared artifact to its declared one by `artifact.id === role`, so the role
   * has to be the declared id -- sharing `source-image` across two ordinals left
   * the second input matching no declaration and failed admission at the receipt
   * with both images already staged.
   */
  const second = planWorkflowPackageRunInputLocator({
    runId: RUN_ID, role: "second-source-image", ordinal: 0, sha256: SECOND_ARTIFACT_SHA256, extension: "png",
  });
  assert.equal(bindings.get("referenceImage"), first.selector);
  assert.equal(bindings.get("secondReferenceImage"), second.selector);
  assert.notEqual(first.selector, second.selector, "two people, two Run-owned inputs");

  // It must actually COMPILE -- the slot map has to reach real nodes.
  const compiled = await compileWorkflowPackage({
    artifactId: payload.package.artifactId,
    expectedRevisionId: payload.package.expectedRevisionId,
    bindings: payload.bindings,
  });
  const graph = compiled.workflow.nodes ?? compiled.workflow;
  assert.equal(graph["1"].inputs.image, first.selector, "image 1 is the first character");
  assert.equal(graph["16"].inputs.image, second.selector, "image 2 is the second character");
  assert.equal(graph["12"].inputs.width, 1024, "the raster is the SHOT's, not the reference's");
  assert.equal(graph["12"].inputs.height, 576);

  // The receipt has to name both, or it under-reports who was in the frame.
  assert.equal(payload.intent.characterId, "actor");
  assert.equal(payload.intent.secondCharacterId, "second");
  assert.equal(payload.intent.secondSourceArtifactId, `sha256:${SECOND_ARTIFACT_SHA256}`);

  // The parity receipt must list the seven slots that were actually bound.
  assert.deepEqual(
    compiled.receipt.slots.map((slot) => slot.name).sort(),
    ["height", "outputPrefix", "prompt", "referenceImage", "secondReferenceImage", "seed", "width"],
  );
  assert.doesNotThrow(() => assertProjectKeyframeConditionedWorkflowPackagePayload(payload));
});

test("a two-character payload cannot ride the one-reference graph, and vice versa", () => {
  const { payload: two } = twoCharacterFixture();

  // Downgrading the package while keeping the two-character source is the exact
  // silent failure: one person rendered, two claimed.
  assert.throws(
    () => assertProjectKeyframeConditionedWorkflowPackagePayload({
      ...two,
      package: {
        artifactId: "qwen-image-edit-2511-project-keyframe",
        expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
      },
    }),
    /package revision, model bytes, engine, or output identity is unsupported/,
  );

  // Dropping the second binding from a two-character payload.
  assert.throws(
    () => assertProjectKeyframeConditionedWorkflowPackagePayload({
      ...two,
      bindings: two.bindings.filter((b) => b.slotId !== "secondReferenceImage"),
    }),
    /secondReferenceImage/,
  );

  // And the reverse: a ONE-character payload must not carry a second image.
  const { payload: one } = fixture();
  assert.equal(one.package.artifactId, "qwen-image-edit-2511-project-keyframe");
  assert.equal(one.bindings.length, 6, "the one-character binding list is unchanged by #69");
  assert.ok(!one.bindings.some((b) => b.slotId === "secondReferenceImage"));
  assert.throws(
    () => assertProjectKeyframeConditionedWorkflowPackagePayload({
      ...one,
      bindings: [...one.bindings, { slotId: "secondReferenceImage", value: "smuggled.png" }],
    }),
    /secondReferenceImage/,
  );
});
