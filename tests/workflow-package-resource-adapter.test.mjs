import { test } from "node:test";
import assert from "node:assert/strict";

const adapters = await import(
  "@/lib/projects/workflow-package-resource-adapter"
);
const locationContract = await import(
  "@/lib/projects/location-workflow-package-contract"
);
const projectKeyframeContract = await import(
  "@/lib/projects/project-keyframe-workflow-package-contract"
);
const projectKeyframeSnapshot = await import(
  "@/lib/projects/project-keyframe-workflow-package-snapshot"
);
const { exactPromptAuthorshipEvidence, mkProject, mkShot } = await import("./helpers.mjs");

function fixture(resourceType) {
  return {
    resourceType,
    parsePayload(value) {
      return value;
    },
    assertRunIdentity() {},
    sourceName() {
      return "Fixture resource";
    },
    async claim() {
      return { outcome: "claimed" };
    },
    async adopt() {
      return { outcome: "adopted" };
    },
    async fail() {
      return { outcome: "failed", exactRunOwnerReleased: true };
    },
    telemetry() {
      return { kind: "workflow-package", entityName: "Fixture resource" };
    },
    enginePreparation(payload) {
      return { engine: payload.engine, skipFree: false };
    },
  };
}

test("an immutable resource-adapter registry resolves exact types and fails closed", () => {
  const item = fixture("item");
  const location = fixture("location");
  const registry = adapters.defineWorkflowPackageResourceAdapters([
    item,
    location,
  ]);

  assert.equal(registry.resolve("item"), item);
  assert.equal(registry.resolve("location"), location);
  assert.throws(() => registry.resolve("character"), /no registered.*character/i);
  assert.throws(
    () => adapters.defineWorkflowPackageResourceAdapters([item, fixture("item")]),
    /duplicated.*item/i,
  );
});

test("the default registry exposes every strict production resource adapter", () => {
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve("item"),
    adapters.ITEM_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve("location"),
    adapters.LOCATION_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve("project-keyframe"),
    adapters.PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "character-headshot",
    ),
    adapters.CHARACTER_HEADSHOT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "character-three-quarter-left",
    ),
    adapters.CHARACTER_THREE_QUARTER_LEFT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "character-three-quarter-right",
    ),
    adapters.CHARACTER_THREE_QUARTER_RIGHT_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "character-full-body",
    ),
    adapters.CHARACTER_FULL_BODY_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "character-back",
    ),
    adapters.CHARACTER_BACK_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
  assert.equal(
    adapters.DEFAULT_WORKFLOW_PACKAGE_RESOURCE_ADAPTERS.resolve(
      "project-style-proof",
    ),
    adapters.SCENE_BUILDER_STYLE_PROOF_WORKFLOW_PACKAGE_RESOURCE_ADAPTER,
  );
});

test("the location adapter validates its exact Recipe and publishes resource facts", () => {
  const source = locationContract.locationEstablishingSourceSnapshot({
    id: "location-adapter-1",
    name: "Empty Soundstage",
    description: "an empty black soundstage with a single hard spotlight",
  });
  const payload = locationContract.createLocationEstablishingWorkflowPackagePayload({
    source,
    intent: locationContract.parseLocationEstablishingWorkflowPackageRequest(""),
    generatedSeed: 17,
  });
  const adapter = adapters.LOCATION_WORKFLOW_PACKAGE_RESOURCE_ADAPTER;

  assert.deepEqual(adapter.parsePayload(payload), payload);
  assert.equal(adapter.sourceName(payload), "Empty Soundstage");
  assert.deepEqual(adapter.telemetry(payload), {
    kind: "workflow-package-location",
  });
  assert.deepEqual(adapter.enginePreparation(payload), {
    engine: "z-image",
    skipFree: false,
  });

  const drifted = structuredClone(payload);
  drifted.recipe.version = "2";
  assert.throws(() => adapter.parsePayload(drifted), /unsupported/i);
});

test("library adapters reject any indexed project, Shot, or stage identity", () => {
  const source = locationContract.locationEstablishingSourceSnapshot({
    id: "location-library-scope",
    name: "Library Scope",
    description: "an empty neutral library scope fixture",
  });
  const payload = locationContract.createLocationEstablishingWorkflowPackagePayload({
    source,
    intent: locationContract.parseLocationEstablishingWorkflowPackageRequest(""),
    generatedSeed: 17,
  });
  const exact = {
    id: "run-library",
    projectId: "__library__",
    shotId: null,
    stage: null,
    resourceType: "location",
    resourceId: source.id,
  };
  const adapter = adapters.LOCATION_WORKFLOW_PACKAGE_RESOURCE_ADAPTER;
  assert.doesNotThrow(() => adapter.assertRunIdentity(payload, exact));
  for (const drift of [
    { projectId: "project-a" },
    { shotId: "shot-a" },
    { stage: "keyframe" },
    { resourceType: "item" },
    { resourceId: "other-location" },
  ]) {
    assert.throws(
      () => adapter.assertRunIdentity(payload, { ...exact, ...drift }),
      /indexed|library|identity|resource/i,
      JSON.stringify(drift),
    );
  }
});

test("project-keyframe adapter binds exact payload project, Shot, resource, and keyframe stage", () => {
  const shot = mkShot({
    id: "shot-adapter-1",
    prompt: "The subject crosses an empty studio under a hard side light.",
    includeCharacter: false,
  });
  Object.assign(shot, { seed: 43, width: 1536, height: 1024 });
  const project = mkProject([shot], {
    id: "project-adapter-1",
    keyframeEngine: "z-image",
    promptEnhance: false,
    character: null,
    location: null,
  });
  const source = projectKeyframeSnapshot
    .createProjectKeyframeWorkflowPackageSourceSnapshot(project, shot);
  const payload = projectKeyframeContract.createProjectKeyframeWorkflowPackagePayload({
    source,
    promptAuthorship: exactPromptAuthorshipEvidence({
      projectId: project.id,
      shotId: shot.id,
      prompt: shot.prompt,
    }),
  });
  const exact = {
    id: "run-project-keyframe",
    projectId: project.id,
    shotId: shot.id,
    stage: "keyframe",
    resourceType: "project-keyframe",
    resourceId: shot.id,
  };
  const adapter = adapters.PROJECT_KEYFRAME_WORKFLOW_PACKAGE_RESOURCE_ADAPTER;

  assert.deepEqual(adapter.parsePayload(payload), payload);
  assert.doesNotThrow(() => adapter.assertRunIdentity(payload, exact));
  assert.equal(adapter.sourceName(payload), shot.id);
  assert.deepEqual(adapter.telemetry(payload), {
    kind: "workflow-package-project-keyframe",
    projectId: project.id,
  });
  assert.deepEqual(adapter.enginePreparation(payload), {
    engine: "z-image",
    skipFree: false,
  });

  for (const drift of [
    { projectId: "other-project" },
    { shotId: "other-shot" },
    { stage: null },
    { stage: "clip" },
    { resourceType: "item" },
    { resourceId: "other-shot" },
  ]) {
    assert.throws(
      () => adapter.assertRunIdentity(payload, { ...exact, ...drift }),
      /indexed|project|Shot|keyframe|identity|resource/i,
      JSON.stringify(drift),
    );
  }
});
