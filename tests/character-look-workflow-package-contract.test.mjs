import test from "node:test";
import assert from "node:assert/strict";

const contract = await import(
  "@/lib/projects/character-look-workflow-package-contract"
);

const RUN_ID = "11111111-1111-4111-8111-111111111111";
const CHARACTER_ID = "actor-1";
const LOOK_ID = "look-1";

function ref(filename, subfolder, type = "output") {
  return { filename, subfolder, type };
}

function sourceSnapshot() {
  return contract.characterLookSourceSnapshot({
    version: 1,
    characterId: CHARACTER_ID,
    lookId: LOOK_ID,
    plan: {
      name: "Reflective tech coat",
      description: "glowing holographic sleeves, reflective tech coat",
      config: {
        top: "reflective tech coat",
        accessories: "glowing holographic sleeves",
      },
    },
    headshot: {
      ref: ref("headshot.png", "characters/actor-1"),
      sha256: "a".repeat(64),
      byteLength: 12_345,
    },
    fullBody: {
      ref: ref("front.png", "characters/actor-1"),
      sha256: "b".repeat(64),
      byteLength: 23_456,
    },
    currentImage: null,
  });
}

function createPayload(source = sourceSnapshot()) {
  return contract.createCharacterLookWorkflowPackagePayload({
    runId: RUN_ID,
    source,
    seed: 424_242,
    referenceImageSelector:
      `zerobandwidth-runs/${RUN_ID}/source-image-0-${"a".repeat(64)}.png`,
    wardrobeImageSelector:
      `zerobandwidth-runs/${RUN_ID}/wardrobe-image-0-${"b".repeat(64)}.png`,
  });
}

test("Look Recipe binds exact plan, two baselines, recorded seed, and Run-owned output", () => {
  const source = sourceSnapshot();
  const payload = createPayload(source);
  const bindings = new Map(
    payload.bindings.map((binding) => [binding.slotId, binding.value]),
  );

  assert.equal(payload.resource.type, "character-look");
  assert.equal(
    payload.resource.id,
    contract.characterLookResourceId(CHARACTER_ID, LOOK_ID),
  );
  assert.equal(
    payload.resource.sourceSha256,
    contract.characterLookSourceSha256(source),
  );
  assert.equal(payload.intent.planSha256, contract.characterLookPlanSha256(source.plan));
  assert.equal(payload.intent.headshotSha256, "a".repeat(64));
  assert.equal(payload.intent.fullBodySha256, "b".repeat(64));
  assert.equal(bindings.get("prompt"), contract.characterLookPrompt(source.plan));
  assert.equal(bindings.get("seed"), 424_242);
  assert.equal(bindings.get("outputPrefix"), `character-look-previews/${RUN_ID}`);
  assert.match(bindings.get("referenceImage"), new RegExp(`^zerobandwidth-runs/${RUN_ID}/`));
  assert.match(bindings.get("wardrobeImage"), new RegExp(`^zerobandwidth-runs/${RUN_ID}/`));

  assert.doesNotThrow(() =>
    contract.assertCharacterLookWorkflowPackageRunIdentity(payload, {
      id: RUN_ID,
      projectId: "__library__",
      shotId: null,
      stage: null,
      resourceType: "character-look",
      resourceId: payload.resource.id,
    }),
  );
});

test("Look payload rejects mutable source or selectors outside its exact Run", () => {
  const payload = createPayload();
  assert.throws(
    () => contract.assertCharacterLookWorkflowPackagePayload({
      ...payload,
      resource: {
        ...payload.resource,
        sourceSnapshot: {
          ...payload.resource.sourceSnapshot,
          plan: {
            ...payload.resource.sourceSnapshot.plan,
            description: "silently changed after admission",
          },
        },
      },
    }),
    /source|hash|plan/i,
  );

  assert.throws(
    () => contract.assertCharacterLookWorkflowPackageRunIdentity(payload, {
      id: "22222222-2222-4222-8222-222222222222",
      projectId: "__library__",
      shotId: null,
      stage: null,
      resourceType: "character-look",
      resourceId: payload.resource.id,
    }),
    /Run|identity|input|prefix/i,
  );
});
