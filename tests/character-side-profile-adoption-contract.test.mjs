import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NO_GPU,
  NO_PERSISTENCE,
  NO_SERVER_RUNTIME,
} from "./authority-patterns.mjs";

import {
  characterSideProfileAdoptionProof,
  parseCharacterSideProfileAdoptionProof,
} from "@/lib/projects/character-side-profile-adoption-contract";

const proof = (patch = {}) => ({
  version: 1,
  characterId: "actor-1",
  characterRevision: "2026-07-14T12:00:00.000Z",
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
});

test("parses one exact prompt-free, locator-free Side adoption proof", () => {
  const value = proof();
  assert.deepEqual(parseCharacterSideProfileAdoptionProof(value), value);
  assert.deepEqual(characterSideProfileAdoptionProof(value), value);
});

test("rejects unknown keys, caller-supplied refs, prompts, and mutation controls", () => {
  for (const [key, value] of [
    ["prompt", "make her profile"],
    ["exactPrompt", "make her profile"],
    ["outputRef", { type: "output", subfolder: "x", filename: "x.png" }],
    ["sourceRef", { type: "input", subfolder: "x", filename: "x.png" }],
    ["view", "front"],
    ["autoAdopt", true],
    ["actor", "ai"],
  ]) {
    assert.equal(
      parseCharacterSideProfileAdoptionProof({ ...proof(), [key]: value }),
      null,
      key,
    );
  }
});

test("requires every immutable identity and explicit human adoption attestation", () => {
  const value = proof();
  for (const key of Object.keys(value)) {
    const copy = { ...value };
    delete copy[key];
    assert.equal(parseCharacterSideProfileAdoptionProof(copy), null, key);
  }
  assert.equal(
    parseCharacterSideProfileAdoptionProof({
      ...value,
      humanAdoptionAttestation: false,
    }),
    null,
  );
  assert.equal(
    parseCharacterSideProfileAdoptionProof({
      ...value,
      outputSha256: "a".repeat(63),
    }),
    null,
  );
});

test("contract remains client-safe and grants no storage or receipt authority", async () => {
  const source = await readFile(
    new URL("../lib/projects/character-side-profile-adoption-contract.ts", import.meta.url),
    "utf8",
  );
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
});
