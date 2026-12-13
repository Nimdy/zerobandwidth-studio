import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  planWorkflowPackageRunInputBundle,
  WORKFLOW_PACKAGE_RUN_INPUT_BUNDLE_MANIFEST_VERSION,
} from "@/lib/comfy/workflow-package-run-input-bundle";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";

const RUN_ID = "12345678-1234-4abc-8def-1234567890ab";
const SOURCE_SHA256 = "a".repeat(64);
const MASK_SHA256 = "b".repeat(64);

const sourcePlan = planWorkflowPackageRunInputLocator({
  runId: RUN_ID,
  role: "source-image",
  ordinal: 0,
  sha256: SOURCE_SHA256,
  extension: "png",
});
const maskPlan = planWorkflowPackageRunInputLocator({
  runId: RUN_ID,
  role: "mask-image",
  ordinal: 0,
  sha256: MASK_SHA256,
  extension: "png",
});

const sourceDeclaration = Object.freeze({
  id: "source-image",
  direction: "input",
  mediaKind: "image",
  cardinality: "one",
  slotId: "sourceImage",
  description: "Exact source image.",
});
const maskDeclaration = Object.freeze({
  id: "mask-image",
  direction: "input",
  mediaKind: "mask-image",
  cardinality: "one",
  slotId: "maskImage",
  description: "Exact source mask.",
});
const outputDeclaration = Object.freeze({
  id: "generated-image",
  direction: "output",
  mediaKind: "image",
  cardinality: "one",
  description: "Generated image.",
});

const sourceMember = Object.freeze({
  role: "source-image",
  ordinal: 0,
  mediaKind: "image",
  cardinality: "one",
  sha256: SOURCE_SHA256,
  byteLength: 1_024,
  extension: ".png",
});
const maskMember = Object.freeze({
  role: "mask-image",
  ordinal: 0,
  mediaKind: "mask-image",
  cardinality: "one",
  sha256: MASK_SHA256,
  byteLength: 512,
  extension: "png",
});

const declaredArtifacts = Object.freeze([
  sourceDeclaration,
  outputDeclaration,
  maskDeclaration,
]);
const declaredSlots = Object.freeze([
  Object.freeze({ name: "prompt", path: ["1", "inputs", "text"], expected: "Do work." }),
  Object.freeze({ name: "sourceImage", path: ["2", "inputs", "image"], expected: sourcePlan.selector }),
  Object.freeze({ name: "maskImage", path: ["3", "inputs", "image"], expected: maskPlan.selector }),
]);

function validInput(overrides = {}) {
  return {
    runId: RUN_ID,
    declaredArtifacts,
    declaredSlots,
    members: [sourceMember, maskMember],
    ...overrides,
  };
}

test("plans one immutable canonical manifest for multiple cardinality-one input roles", () => {
  const planned = planWorkflowPackageRunInputBundle(validInput({
    declaredArtifacts: [maskDeclaration, outputDeclaration, sourceDeclaration],
    declaredSlots: [...declaredSlots].reverse(),
    members: [sourceMember, maskMember],
  }));

  assert.equal(
    WORKFLOW_PACKAGE_RUN_INPUT_BUNDLE_MANIFEST_VERSION,
    1,
  );
  assert.deepEqual(planned.manifest, {
    version: 1,
    runId: RUN_ID,
    members: [
      {
        bindingId: "input:mask-image:0",
        role: "mask-image",
        ordinal: 0,
        mediaKind: "mask-image",
        cardinality: "one",
        slotId: "maskImage",
        selector: maskPlan.selector,
        artifact: {
          sha256: MASK_SHA256,
          byteLength: 512,
          extension: "png",
          locator: maskPlan.locator,
        },
      },
      {
        bindingId: "input:source-image:0",
        role: "source-image",
        ordinal: 0,
        mediaKind: "image",
        cardinality: "one",
        slotId: "sourceImage",
        selector: sourcePlan.selector,
        artifact: {
          sha256: SOURCE_SHA256,
          byteLength: 1_024,
          extension: "png",
          locator: sourcePlan.locator,
        },
      },
    ],
  });
  assert.equal(planned.manifestSha256, stableJsonSha256(planned.manifest));
  assert.equal(
    planned.manifestSha256,
    "53e2b6d059c503681dd0396933f2f506b04349dfc9a6da6f5d2fed79337d2e0b",
  );
  assert.match(planned.manifestSha256, /^[a-f0-9]{64}$/);
  assert.ok(Object.isFrozen(planned));
  assert.ok(Object.isFrozen(planned.manifest));
  assert.ok(Object.isFrozen(planned.manifest.members));
  assert.ok(Object.isFrozen(planned.manifest.members[0]));
  assert.ok(Object.isFrozen(planned.manifest.members[0].artifact));
  assert.ok(Object.isFrozen(planned.manifest.members[0].artifact.locator));
  assert.throws(() => planned.manifest.members.reverse(), TypeError);
});

test("caller order cannot change the manifest or its SHA-256", () => {
  const forward = planWorkflowPackageRunInputBundle(validInput());
  const permuted = planWorkflowPackageRunInputBundle(validInput({
    declaredArtifacts: [...declaredArtifacts].reverse(),
    declaredSlots: [declaredSlots[1], declaredSlots[2], declaredSlots[0]],
    members: [maskMember, sourceMember],
  }));

  assert.deepEqual(permuted, forward);
});

test("rejects missing, extra, and duplicate role bindings", () => {
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({ members: [sourceMember] })),
    /missing.*mask-image/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      members: [
        sourceMember,
        maskMember,
        { ...maskMember, role: "generated-image", mediaKind: "image" },
      ],
    })),
    /extra|generated-image.*undeclared input role/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      members: [sourceMember, maskMember, { ...sourceMember }],
    })),
    /duplicate.*source-image/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      declaredArtifacts: [sourceDeclaration, maskDeclaration, { ...sourceDeclaration }],
    })),
    /duplicate declared input role.*source-image/i,
  );
});

test("rejects unsupported cardinality and any nonzero ordinal", () => {
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      declaredArtifacts: [sourceDeclaration, { ...maskDeclaration, cardinality: "many" }],
    })),
    /mask-image.*cardinality one|many.*unsupported/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      members: [sourceMember, { ...maskMember, cardinality: "many" }],
    })),
    /mask-image.*cardinality one|many.*unsupported/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      members: [sourceMember, { ...maskMember, ordinal: 1 }],
    })),
    /mask-image.*ordinal zero|ordinal 0/i,
  );
});

test("rejects media-kind, slot, and exact selector mismatches", () => {
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      members: [sourceMember, { ...maskMember, mediaKind: "image" }],
    })),
    /mask-image.*media kind/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      declaredArtifacts: [
        sourceDeclaration,
        { ...maskDeclaration, slotId: "sourceImage" },
      ],
    })),
    /declared input slot.*sourceImage.*more than one|duplicate.*slot/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      declaredSlots: declaredSlots.filter((slot) => slot.name !== "maskImage"),
    })),
    /mask-image.*slot.*maskImage.*exactly one/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      declaredSlots: declaredSlots.map((slot) => (
        slot.name === "maskImage" ? { ...slot, expected: sourcePlan.selector } : slot
      )),
    })),
    /mask-image.*selector differs/i,
  );
  assert.throws(
    () => planWorkflowPackageRunInputBundle(validInput({
      declaredSlots: declaredSlots.map((slot) => (
        slot.name === "maskImage" ? { ...slot, expected: 42 } : slot
      )),
    })),
    /mask-image.*text selector/i,
  );
});

test("delegates canonical Run and artifact identity validation to the existing locator planner", () => {
  const cases = [
    [{ runId: "not-a-run" }, /canonical lowercase UUID v4/i],
    [{ members: [sourceMember, { ...maskMember, role: "Mask-Image" }] }, /lowercase kebab-case/i],
    [{ members: [sourceMember, { ...maskMember, sha256: "B".repeat(64) }] }, /lowercase and complete/i],
    [{ members: [sourceMember, { ...maskMember, extension: "tar.gz" }] }, /lowercase alphanumeric/i],
    [{ members: [sourceMember, { ...maskMember, byteLength: 0 }] }, /positive safe integer/i],
  ];
  for (const [overrides, expected] of cases) {
    assert.throws(
      () => planWorkflowPackageRunInputBundle(validInput(overrides)),
      expected,
    );
  }
});

test("the bundle planner has no filesystem, database, clock, random, or mutation dependency", async () => {
  const implementation = await fs.readFile(
    new URL("../lib/comfy/workflow-package-run-input-bundle.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    implementation,
    /server-only|node:(?!crypto)|\b(?:process|Buffer|Date|performance|randomUUID|cockpitDb)\b|Math\.random|\bfs\./,
  );
});
