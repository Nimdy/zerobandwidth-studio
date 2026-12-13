import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CHARACTER_HEADSHOT_OUTPUT_CANDIDATE_VERSION,
  CharacterHeadshotOutputCandidateIntegrityError,
  CharacterManagedReferenceOutputCandidateIntegrityError,
  characterHeadshotOutputCandidateSha256,
  createCharacterHeadshotOutputCandidate,
  createCharacterManagedReferenceOutputCandidate,
  parseStoredCharacterHeadshotOutputCandidate,
  parseStoredCharacterHeadshotOutputCandidateJson,
} from "@/lib/projects/character-managed-reference-output-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  CHARACTER_SIDE_PROFILE_OUTPUT_CANDIDATE_VERSION,
  CharacterSideProfileOutputCandidateIntegrityError,
  createCharacterSideProfileOutputCandidate,
  parseStoredCharacterSideProfileOutputCandidate,
  parseStoredCharacterSideProfileOutputCandidateJson,
} from "@/lib/projects/character-side-profile-output-candidate";

const RUN_ID = "00000000-0000-4000-8000-000000000003";
const CANDIDATE_ID = "00000000-0000-4000-8000-000000000001";
const ACCEPTANCE_ID = "00000000-0000-4000-8000-000000000002";

function input(subfolder = `character-library/headshot-candidates/${RUN_ID}`) {
  return {
    runId: RUN_ID,
    characterId: "actor-one",
    candidateId: CANDIDATE_ID,
    candidateSha256: "a".repeat(64),
    acceptanceId: ACCEPTANCE_ID,
    acceptanceSha256: "b".repeat(64),
    outputReceiptEventId: "c".repeat(64),
    artifact: {
      sha256: "d".repeat(64),
      byteLength: 123456,
      ref: {
        filename: "headshot_00001_.png",
        subfolder,
        type: "output",
      },
    },
    settledAt: "2026-07-15T13:00:00.000Z",
  };
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true);
  for (const nested of Object.values(value)) assertDeepFrozen(nested, seen);
}

test("Headshot output candidate pins every receipt and artifact identity in the Side-compatible field order", () => {
  const output = createCharacterHeadshotOutputCandidate(input());
  assert.equal(CHARACTER_HEADSHOT_OUTPUT_CANDIDATE_VERSION, 1);
  assert.deepEqual(Object.keys(output), [
    "version",
    "runId",
    "characterId",
    "targetView",
    "candidateId",
    "candidateSha256",
    "acceptanceId",
    "acceptanceSha256",
    "outputReceiptEventId",
    "artifact",
    "settledAt",
    "outputCandidateSha256",
  ]);
  assert.deepEqual(output, {
    version: 1,
    runId: RUN_ID,
    characterId: "actor-one",
    targetView: "headshot",
    candidateId: CANDIDATE_ID,
    candidateSha256: "a".repeat(64),
    acceptanceId: ACCEPTANCE_ID,
    acceptanceSha256: "b".repeat(64),
    outputReceiptEventId: "c".repeat(64),
    artifact: {
      sha256: "d".repeat(64),
      byteLength: 123456,
      ref: {
        filename: "headshot_00001_.png",
        subfolder: `character-library/headshot-candidates/${RUN_ID}`,
        type: "output",
      },
    },
    settledAt: "2026-07-15T13:00:00.000Z",
    outputCandidateSha256:
      "9867a6f6aa2b13f17301ab19d6d463de679e27cdcf60a16c9252b0cfb413a8bf",
  });
  assertDeepFrozen(output);
});

test("Headshot creation detaches caller artifact/ref and its public hash helper matches", () => {
  const mutableInput = input();
  const output = createCharacterHeadshotOutputCandidate(mutableInput);
  const { outputCandidateSha256, ...material } = output;
  assert.equal(
    characterHeadshotOutputCandidateSha256(material),
    outputCandidateSha256,
  );

  mutableInput.artifact.sha256 = "e".repeat(64);
  mutableInput.artifact.byteLength = 1;
  mutableInput.artifact.ref.filename = "mutated.png";
  assert.equal(output.artifact.sha256, "d".repeat(64));
  assert.equal(output.artifact.byteLength, 123456);
  assert.equal(output.artifact.ref.filename, "headshot_00001_.png");
});

test("Headshot parsing returns detached deeply frozen evidence", () => {
  const output = createCharacterHeadshotOutputCandidate(input());
  const mutableStored = structuredClone(output);
  const parsed = parseStoredCharacterHeadshotOutputCandidate(mutableStored);
  assert.deepEqual(parsed, output);
  assert.notEqual(parsed, mutableStored);
  assert.notEqual(parsed.artifact, mutableStored.artifact);
  assert.notEqual(parsed.artifact.ref, mutableStored.artifact.ref);
  mutableStored.artifact.ref.filename = "after-parse.png";
  mutableStored.artifact.sha256 = "f".repeat(64);
  assert.equal(parsed.artifact.ref.filename, "headshot_00001_.png");
  assert.equal(parsed.artifact.sha256, "d".repeat(64));
  assertDeepFrozen(parsed);
});

test("Headshot parser rejects target, lineage, receipt, artifact, ref, and digest mutation", () => {
  const output = createCharacterHeadshotOutputCandidate(input());
  const mutations = [
    (copy) => { copy.version = 2; },
    (copy) => { copy.targetView = "side"; },
    (copy) => { copy.runId = "run"; },
    (copy) => { copy.candidateId = "candidate"; },
    (copy) => { copy.acceptanceId = "acceptance"; },
    (copy) => { copy.candidateSha256 = "F".repeat(64); },
    (copy) => { copy.acceptanceSha256 = "e".repeat(64); },
    (copy) => { copy.outputReceiptEventId = "f".repeat(64); },
    (copy) => { copy.artifact.sha256 = "0".repeat(64); },
    (copy) => { copy.artifact.byteLength = 0; },
    (copy) => { copy.artifact.ref.type = "input"; },
    (copy) => { copy.artifact.ref.filename = "../escape.png"; },
    (copy) => { copy.outputCandidateSha256 = "1".repeat(64); },
    (copy) => { copy.unexpected = true; },
  ];
  for (const mutate of mutations) {
    const copy = structuredClone(output);
    mutate(copy);
    assert.equal(parseStoredCharacterHeadshotOutputCandidate(copy), null);
  }
});

test("Side and Headshot output parsers reject each other's immutable evidence", () => {
  const headshot = createCharacterHeadshotOutputCandidate(input());
  const side = createCharacterSideProfileOutputCandidate(
    input(`character-library/side-candidates/${RUN_ID}`),
  );
  assert.equal(parseStoredCharacterHeadshotOutputCandidate(side), null);
  assert.equal(parseStoredCharacterSideProfileOutputCandidate(headshot), null);
});

test("Headshot JSON parsing is detached and fail-closed", () => {
  const output = createCharacterHeadshotOutputCandidate(input());
  assert.deepEqual(
    parseStoredCharacterHeadshotOutputCandidateJson(JSON.stringify(output)),
    output,
  );
  for (const invalid of ["", "{", "null", "[]", 1, null]) {
    assert.equal(parseStoredCharacterHeadshotOutputCandidateJson(invalid), null);
  }
});

test("Headshot create errors retain a Headshot-specific identity and exact copy", () => {
  const invalid = input();
  invalid.artifact.ref.type = "input";
  assert.throws(
    () => createCharacterHeadshotOutputCandidate(invalid),
    (error) => error instanceof CharacterHeadshotOutputCandidateIntegrityError
      && error.name === "CharacterHeadshotOutputCandidateIntegrityError"
      && error.message === "Character Headshot output candidate evidence is malformed.",
  );
});

test("Side adapter preserves the original field order, hash, parser, and error identity", () => {
  assert.equal(CHARACTER_SIDE_PROFILE_OUTPUT_CANDIDATE_VERSION, 1);
  const output = createCharacterSideProfileOutputCandidate(
    input(`character-library/side-candidates/${RUN_ID}`),
  );
  assert.equal(
    output.outputCandidateSha256,
    "77970626012f940c20272c859a9b427a5251e3e994ddd60b20b51ac87b29679b",
  );
  assert.deepEqual(Object.keys(output), [
    "version",
    "runId",
    "characterId",
    "targetView",
    "candidateId",
    "candidateSha256",
    "acceptanceId",
    "acceptanceSha256",
    "outputReceiptEventId",
    "artifact",
    "settledAt",
    "outputCandidateSha256",
  ]);
  assert.deepEqual(parseStoredCharacterSideProfileOutputCandidate(output), output);
  assert.deepEqual(
    parseStoredCharacterSideProfileOutputCandidateJson(JSON.stringify(output)),
    output,
  );

  const invalid = input(`character-library/side-candidates/${RUN_ID}`);
  invalid.artifact.ref.type = "input";
  assert.throws(
    () => createCharacterSideProfileOutputCandidate(invalid),
    (error) => error instanceof CharacterSideProfileOutputCandidateIntegrityError
      && error.name === "CharacterSideProfileOutputCandidateIntegrityError"
      && error.message === "Character Side output candidate evidence is malformed.",
  );
});

test("generic output creation rejects definitions outside the exact closed registry", () => {
  const clonedDefinition = structuredClone(CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE);
  assert.throws(
    () => createCharacterManagedReferenceOutputCandidate(clonedDefinition, input()),
    (error) => error instanceof CharacterManagedReferenceOutputCandidateIntegrityError
      && /exact closed-registry Recipe definition/i.test(error.message),
  );
});

test("the generic output module contains no store, route, server, UI, or GPU authority", () => {
  const source = readFileSync(
    new URL("../lib/projects/character-managed-reference-output-candidate.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(
    source,
    /sqlite|candidate-store|route-server|output-candidate-server|prepareEngine|queuePrompt|react/,
  );
});
