import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  createCharacterSideProfileAdoptionRouteHandlers,
} from "@/lib/projects/character-side-profile-adoption-route-server";
import {
  CharacterSideProfileAdoptionServiceError,
} from "@/lib/projects/character-side-profile-adoption-server";

const CHARACTER_ID = "adoption-route-character";
const CANDIDATE_ID = "11111111-1111-4111-8111-111111111111";
const ACCEPTANCE_ID = "22222222-2222-4222-8222-222222222222";
const RUN_ID = "33333333-3333-4333-8333-333333333333";
const digest = (value) => value.repeat(64);
const proof = Object.freeze({
  version: 1,
  characterId: CHARACTER_ID,
  characterRevision: "revision-1",
  candidateId: CANDIDATE_ID,
  candidateSha256: digest("a"),
  acceptanceId: ACCEPTANCE_ID,
  acceptanceSha256: digest("b"),
  runId: RUN_ID,
  outputCandidateSha256: digest("c"),
  outputReceiptEventId: digest("d"),
  outputSha256: digest("e"),
  humanReviewEventId: digest("f"),
  humanReviewPayloadSha256: digest("1"),
  sourceSnapshotSha256: digest("2"),
  targetSlotSnapshotSha256: digest("3"),
  humanAdoptionAttestation: true,
  adopterId: "route-producer",
});

function context(overrides = {}) {
  return {
    params: Promise.resolve({
        targetView: "side",
      id: CHARACTER_ID,
      candidateId: CANDIDATE_ID,
      runId: RUN_ID,
      ...overrides,
    }),
  };
}

test("adoption route accepts only exact path-bound proof and awaits params", async () => {
  const calls = [];
  const handlers = createCharacterSideProfileAdoptionRouteHandlers({
    adopt: async (value) => {
      calls.push(value);
      return {
        outcome: "adopted",
        repaired: false,
        adoption: {
          id: "44444444-4444-4444-8444-444444444444",
          adoptionSha256: digest("4"),
          runId: RUN_ID,
          output: { sha256: digest("e") },
          archiveVersionId: null,
          adopterId: "route-producer",
          adoptedAt: "2026-07-14T16:00:00.000Z",
        },
        character: { id: CHARACTER_ID },
      };
    },
  });
  const response = await handlers.ADOPT(new Request("http://localhost/adopt", {
    method: "POST",
    body: JSON.stringify(proof),
  }), context());
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.json()).outcome, "adopted");
  assert.deepEqual(calls, [proof]);

  for (const [body, routeContext] of [
    ["{", context()],
    [JSON.stringify({ ...proof, prompt: "smuggled" }), context()],
    [JSON.stringify({ ...proof, humanAdoptionAttestation: false }), context()],
    [JSON.stringify(proof), context({ id: "foreign-character" })],
    [JSON.stringify(proof), context({ candidateId: randomUUID() })],
    [JSON.stringify(proof), context({ runId: randomUUID() })],
  ]) {
    const before = calls.length;
    const rejected = await handlers.ADOPT(new Request("http://localhost/adopt", {
      method: "POST",
      body,
    }), routeContext);
    assert.equal(rejected.status, 400);
    assert.equal(calls.length, before);
  }
});

test("adoption route projects structured service errors without internal causes", async () => {
  const handlers = createCharacterSideProfileAdoptionRouteHandlers({
    adopt: async () => {
      throw new CharacterSideProfileAdoptionServiceError({
        code: "character-stale",
        message: "The Side target changed before adoption.",
      });
    },
  });
  const response = await handlers.ADOPT(new Request("http://localhost/adopt", {
    method: "POST",
    body: JSON.stringify(proof),
  }), context());
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), {
    error: "The Side target changed before adoption.",
    code: "character-stale",
  });
});

test("Next adoption route is dynamic Node POST only", async () => {
  const route = await import(
    "@/app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/runs/[runId]/adopt/route"
  );
  assert.equal(typeof route.POST, "function");
  assert.equal(route.dynamic, "force-dynamic");
  assert.equal(route.runtime, "nodejs");
});
