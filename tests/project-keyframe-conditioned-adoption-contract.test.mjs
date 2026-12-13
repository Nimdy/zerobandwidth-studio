import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX,
  canonicalProjectKeyframeConditionedAdoptionProofJson,
  createProjectKeyframeConditionedAdoptionCommand,
  parseProjectKeyframeConditionedAdoptionCommand,
  parseProjectKeyframeConditionedAdoptionProof,
  projectKeyframeConditionedAdoptionCommand,
  projectKeyframeConditionedAdoptionProof,
} from "@/lib/projects/project-keyframe-conditioned-adoption-contract";

function proof(overrides = {}) {
  return {
    version: 1,
    projectId: "project-one",
    shotId: "shot-one",
    runId: "00000000-0000-4000-8000-000000000001",
    sourceSha256: "1".repeat(64),
    outputCandidateSha256: "2".repeat(64),
    outputReceiptEventId: "3".repeat(64),
    outputSha256: "4".repeat(64),
    outputByteLength: 1_234_567,
    humanReviewEventId: "5".repeat(64),
    humanReviewPayloadSha256: "6".repeat(64),
    humanAdoptionAttestation: true,
    adopterId: "local-producer",
    ...overrides,
  };
}

test("normalizes one exact immutable conditioned keyframe adoption proof", () => {
  const shuffled = Object.fromEntries(Object.entries(proof()).reverse());
  const parsed = parseProjectKeyframeConditionedAdoptionProof(shuffled);
  assert.deepEqual(parsed, proof());
  assert.deepEqual(projectKeyframeConditionedAdoptionProof(shuffled), proof());
  assert.equal(Object.isFrozen(parsed), true);
  assert.deepEqual(Object.keys(parsed), [
    "version",
    "projectId",
    "shotId",
    "runId",
    "sourceSha256",
    "outputCandidateSha256",
    "outputReceiptEventId",
    "outputSha256",
    "outputByteLength",
    "humanReviewEventId",
    "humanReviewPayloadSha256",
    "humanAdoptionAttestation",
    "adopterId",
  ]);
});

test("derives deterministic SHA-256 and id from canonical proof bytes", async () => {
  const ordered = proof();
  const shuffled = Object.fromEntries(Object.entries(ordered).reverse());
  const first = await createProjectKeyframeConditionedAdoptionCommand(ordered);
  const second = await createProjectKeyframeConditionedAdoptionCommand(shuffled);
  const canonical = canonicalProjectKeyframeConditionedAdoptionProofJson(ordered);
  const expectedSha256 = createHash("sha256").update(canonical).digest("hex");

  assert.deepEqual(second, first);
  assert.equal(first.commandSha256, expectedSha256);
  assert.equal(
    first.commandId,
    `${PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX}${expectedSha256}`,
  );
  assert.equal(Object.isFrozen(first), true);
  assert.deepEqual(await parseProjectKeyframeConditionedAdoptionCommand(first), first);
  assert.deepEqual(await projectKeyframeConditionedAdoptionCommand(first), first);
});

test("every evidence or human identity binding changes command identity", async () => {
  const original = await createProjectKeyframeConditionedAdoptionCommand(proof());
  for (const [field, changed] of [
    ["projectId", "project-two"],
    ["shotId", "shot-two"],
    ["runId", "00000000-0000-4000-8000-000000000002"],
    ["sourceSha256", "a".repeat(64)],
    ["outputCandidateSha256", "b".repeat(64)],
    ["outputReceiptEventId", "c".repeat(64)],
    ["outputSha256", "d".repeat(64)],
    ["outputByteLength", 1_234_568],
    ["humanReviewEventId", "e".repeat(64)],
    ["humanReviewPayloadSha256", "f".repeat(64)],
    ["adopterId", "second-producer"],
  ]) {
    const candidate = await createProjectKeyframeConditionedAdoptionCommand(
      proof({ [field]: changed }),
    );
    assert.notEqual(candidate.commandSha256, original.commandSha256, field);
    assert.notEqual(candidate.commandId, original.commandId, field);
  }
});

test("rejects missing bindings, malformed values, extra authority, and false attestation", async () => {
  const exact = proof();
  for (const key of Object.keys(exact)) {
    const candidate = { ...exact };
    delete candidate[key];
    assert.equal(parseProjectKeyframeConditionedAdoptionProof(candidate), null, key);
  }

  for (const candidate of [
    { ...exact, prompt: "rewrite the Shot" },
    { ...exact, outputRef: { type: "output", subfolder: "x", filename: "x.png" } },
    { ...exact, sourceRef: { type: "input", subfolder: "x", filename: "x.png" } },
    { ...exact, autoAdopt: true },
    { ...exact, mutateShot: true },
    { ...exact, projectId: "projects/one" },
    { ...exact, shotId: " shot-one" },
    { ...exact, runId: "run-one" },
    { ...exact, sourceSha256: "A".repeat(64) },
    { ...exact, outputCandidateSha256: "short" },
    { ...exact, outputReceiptEventId: "B".repeat(64) },
    { ...exact, outputSha256: "missing" },
    { ...exact, outputByteLength: 0 },
    { ...exact, outputByteLength: 1.5 },
    { ...exact, humanReviewEventId: "x".repeat(64) },
    { ...exact, humanReviewPayloadSha256: "6".repeat(63) },
    { ...exact, humanAdoptionAttestation: false },
    { ...exact, adopterId: "" },
    { ...exact, adopterId: " producer" },
    null,
    [],
  ]) {
    assert.equal(parseProjectKeyframeConditionedAdoptionProof(candidate), null);
  }

  const command = await createProjectKeyframeConditionedAdoptionCommand(exact);
  assert.equal(
    await parseProjectKeyframeConditionedAdoptionCommand({
      ...command,
      commandSha256: "0".repeat(64),
    }),
    null,
  );
  assert.equal(
    await parseProjectKeyframeConditionedAdoptionCommand({
      ...command,
      commandId: `${PROJECT_KEYFRAME_CONDITIONED_ADOPTION_COMMAND_ID_PREFIX}${"0".repeat(64)}`,
    }),
    null,
  );
  assert.equal(
    await parseProjectKeyframeConditionedAdoptionCommand({
      ...command,
      rerun: true,
    }),
    null,
  );
});

test("contract remains browser-safe and grants no persistence or Shot authority", () => {
  const source = readFileSync(
    new URL(
      "../lib/projects/project-keyframe-conditioned-adoption-contract.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.doesNotMatch(source, /from\s+["'](?:node:|server-only)/);
  assert.doesNotMatch(source, /@\/lib\/(?:receipts|server)|sqlite|cockpitDb|node:fs/);
  assert.doesNotMatch(
    source,
    /function\s+(?:adopt|rerun)|updateShot|writeFile|fetch\(|ComfyRef/,
  );
});
