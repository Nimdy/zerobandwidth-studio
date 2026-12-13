import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import {
  CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION,
  CharacterHeadshotAdoptionContractError,
  characterHeadshotAdoptionProof,
  parseCharacterHeadshotAdoptionProof,
} from "@/lib/projects/character-managed-reference-adoption-contract";
import {
  CharacterSideProfileAdoptionContractError,
  characterSideProfileAdoptionProof,
} from "@/lib/projects/character-side-profile-adoption-contract";

function proof(patch = {}) {
  return {
    version: 1,
    characterId: "actor-1",
    characterRevision: "2026-07-15T12:00:00.000Z",
    candidateId: randomUUID(),
    candidateSha256: "1".repeat(64),
    acceptanceId: randomUUID(),
    acceptanceSha256: "2".repeat(64),
    runId: randomUUID(),
    outputCandidateSha256: "3".repeat(64),
    outputReceiptEventId: "4".repeat(64),
    outputSha256: "5".repeat(64),
    humanReviewEventId: "6".repeat(64),
    humanReviewPayloadSha256: "7".repeat(64),
    sourceSnapshotSha256: "8".repeat(64),
    targetSlotSnapshotSha256: "9".repeat(64),
    humanAdoptionAttestation: true,
    adopterId: "local-producer",
    ...patch,
  };
}

test("Headshot adoption accepts only the exact prompt-free locator-free proof", () => {
  const value = proof();
  assert.equal(CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION, 1);
  assert.deepEqual(parseCharacterHeadshotAdoptionProof(value), value);
  assert.deepEqual(characterHeadshotAdoptionProof(value), value);
  assert.ok(Object.isFrozen(parseCharacterHeadshotAdoptionProof(value)));
});

test("Headshot adoption rejects hidden controls and every missing identity", () => {
  const value = proof();
  for (const key of Object.keys(value)) {
    const copy = { ...value };
    delete copy[key];
    assert.equal(parseCharacterHeadshotAdoptionProof(copy), null, key);
  }
  for (const [key, injected] of [
    ["prompt", "rewrite"],
    ["outputRef", { type: "output", filename: "x.png", subfolder: "x" }],
    ["targetView", "side"],
    ["autoAdopt", true],
  ]) {
    assert.equal(
      parseCharacterHeadshotAdoptionProof({ ...value, [key]: injected }),
      null,
      key,
    );
  }
  assert.equal(
    parseCharacterHeadshotAdoptionProof({
      ...value,
      humanAdoptionAttestation: false,
    }),
    null,
  );
});

test("Headshot and Side builders preserve target-specific error identities", () => {
  const invalid = proof({ adopterId: "" });
  assert.throws(
    () => characterHeadshotAdoptionProof(invalid),
    (error) => error instanceof CharacterHeadshotAdoptionContractError
      && error.message
        === "Character Headshot adoption proof is malformed or contains unsupported authority.",
  );
  assert.throws(
    () => characterSideProfileAdoptionProof(invalid),
    (error) => error instanceof CharacterSideProfileAdoptionContractError
      && error.message
        === "Character Side adoption proof is malformed or contains unsupported authority.",
  );
});

test("generic and Side adoption contracts remain browser-safe", async () => {
  for (const relative of [
    "../lib/projects/character-managed-reference-adoption-contract.ts",
    "../lib/projects/character-side-profile-adoption-contract.ts",
  ]) {
    const source = await readFile(new URL(relative, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      NO_SERVER_RUNTIME,
      "the adoption contract must stay client-safe",
    );
    assert.doesNotMatch(source, NO_PERSISTENCE, "and reach no store");
    assert.doesNotMatch(
      source,
      /appendGeneration|fetch\(|ComfyRef|prompt:/,
      "and hold no receipt or render authority",
    );
  }
});


test("simulated filmmaker adoption must explicitly distinguish agent from human attestation", () => {
  const value = proof({ actor: "agent", humanAdoptionAttestation: false, adopterId: "simulated-filmmaker:fixture" });
  assert.deepEqual(parseCharacterHeadshotAdoptionProof(value), value);
  assert.equal(parseCharacterHeadshotAdoptionProof({ ...value, humanAdoptionAttestation: true }), null);
  assert.equal(parseCharacterHeadshotAdoptionProof({ ...value, actor: "human" }), null);
  const withoutActor = { ...value }; delete withoutActor.actor;
  assert.equal(parseCharacterHeadshotAdoptionProof(withoutActor), null);
});
