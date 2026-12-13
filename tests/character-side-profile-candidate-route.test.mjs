import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createCharacterSideProfileRouteHandlers,
} from "@/lib/projects/character-side-profile-candidate-route-server";
import {
  CharacterSideProfileCandidateServiceError,
} from "@/lib/projects/character-side-profile-candidate-server";

const CHARACTER_ID = "route-actor";
const CANDIDATE_ID = "11111111-1111-4111-8111-111111111111";
const HASH = "a".repeat(64);

const projection = Object.freeze({
  version: 1,
  characterId: CHARACTER_ID,
  targetView: "side",
  state: "ready",
  reason: null,
  candidate: null,
  acceptance: null,
  execution: {
    available: false,
    packageId: "qwen-image-edit-2511-official-full",
    packageRevision: `qwen-image-edit-2511-official-full@sha256:${"1".repeat(64)}`,
    modelManifestSha256: "2".repeat(64),
    exactPromptSha256: "3".repeat(64),
    operationalStatus: "unverified",
    reason: "No Run in evidence-only slice.",
  },
});

const proof = Object.freeze({
  candidateId: CANDIDATE_ID,
  candidateSha256: HASH,
  exactPromptSha256: "b".repeat(64),
  intentSha256: "c".repeat(64),
  sourceSnapshotSha256: "d".repeat(64),
  targetSlotSnapshotSha256: "e".repeat(64),
  characterRevision: "2026-07-14T14:00:00.000Z",
});

const sideContext = () => ({ params: Promise.resolve({ id: CHARACTER_ID }) });
const acceptanceContext = (candidateId = CANDIDATE_ID) => ({
  params: Promise.resolve({ id: CHARACTER_ID, candidateId }),
});

test("issue route accepts an empty intent or a seed request, never a prompt, before calling the evidence service", async () => {
  /*
   * Until 2026-09-05 the body had to be empty. The seed lane lets an issue ask
   * for ANOTHER recorded seed, or one exact seed, so "reject and try again"
   * has a lever; the prompt is still never in a request.
   */
  const calls = [];
  const handlers = createCharacterSideProfileRouteHandlers({
    issue: async (id, _overrides, request) => {
      calls.push([id, request]);
      return { ...projection, state: "candidate", outcome: "issued" };
    },
  });
  for (const [body, expected] of [["", {}], ["{}", {}], ["  \n ", {}], ['{"seed":"another"}', { seed: "another" }], ['{"seed":424242}', { seed: 424242 }]]) {
    const response = await handlers.ISSUE(
      new Request("http://localhost/side/candidates", { method: "POST", body }),
      sideContext(),
    );
    assert.equal(response.status, 201, JSON.stringify(body));
    assert.equal((await response.json()).outcome, "issued");
    assert.deepEqual(calls.at(-1), [CHARACTER_ID, expected], body);
  }
  assert.equal(calls.length, 5);

  for (const body of ["null", "[]", "{", '{"prompt":"rewrite"}', '{"seed":"random"}', '{"seed":-1}', '{"seed":"another","prompt":"x"}']) {
    const before = calls.length;
    const response = await handlers.ISSUE(
      new Request("http://localhost/side/candidates", { method: "POST", body }),
      sideContext(),
    );
    assert.equal(response.status, 400, body);
    assert.equal(typeof (await response.json()).error, "string");
    assert.equal(calls.length, before);
  }
});

test("accept route requires exact prompt-free proof and path identity before service", async () => {
  const calls = [];
  const handlers = createCharacterSideProfileRouteHandlers({
    accept: async (id, received) => {
      calls.push({ id, proof: received });
      return { ...projection, state: "accepted", outcome: "accepted" };
    },
  });
  const response = await handlers.ACCEPT(
    new Request("http://localhost/side/candidates/id/accept", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    acceptanceContext(),
  );
  assert.equal(response.status, 200);
  assert.equal((await response.json()).outcome, "accepted");
  assert.deepEqual(calls, [{ id: CHARACTER_ID, proof }]);

  for (const body of [
    "",
    "{",
    "null",
    JSON.stringify({ ...proof, prompt: "smuggled prompt" }),
    JSON.stringify({ ...proof, seed: 424242 }),
    JSON.stringify({ ...proof, unknown: true }),
    JSON.stringify({ ...proof, candidateSha256: "F".repeat(64) }),
  ]) {
    const before = calls.length;
    const rejected = await handlers.ACCEPT(
      new Request("http://localhost/side/candidates/id/accept", {
        method: "POST",
        body,
      }),
      acceptanceContext(),
    );
    assert.equal(rejected.status, 400, body);
    assert.equal(calls.length, before);
  }

  const mismatch = await handlers.ACCEPT(
    new Request("http://localhost/side/candidates/id/accept", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    acceptanceContext("22222222-2222-4222-8222-222222222222"),
  );
  assert.equal(mismatch.status, 400);
  assert.equal(calls.length, 1);
});

test("GET is a pure projection call and missing Character is 404", async () => {
  const calls = [];
  const handlers = createCharacterSideProfileRouteHandlers({
    project: async (id) => {
      calls.push(id);
      return projection;
    },
    issue: async () => assert.fail("GET must not issue evidence"),
    accept: async () => assert.fail("GET must not accept evidence"),
  });
  const response = await handlers.GET(
    new Request("http://localhost/side"),
    sideContext(),
  );
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), projection);
  assert.deepEqual(calls, [CHARACTER_ID]);

  const missing = createCharacterSideProfileRouteHandlers({
    project: async () => null,
  });
  const notFound = await missing.GET(
    new Request("http://localhost/side"),
    sideContext(),
  );
  assert.equal(notFound.status, 404);
});

test("service conflict/status codes cross the HTTP boundary without side effects", async () => {
  const handlers = createCharacterSideProfileRouteHandlers({
    issue: async () => {
      throw new CharacterSideProfileCandidateServiceError({
        code: "catalog-unavailable",
        status: 503,
        message: "Pinned Qwen package is unavailable.",
      });
    },
    accept: async () => {
      throw new CharacterSideProfileCandidateServiceError({
        code: "source-drift",
        status: 409,
        message: "Source bytes changed.",
      });
    },
  });
  const issue = await handlers.ISSUE(
    new Request("http://localhost/side/candidates", { method: "POST", body: "{}" }),
    sideContext(),
  );
  assert.equal(issue.status, 503);
  assert.equal((await issue.json()).code, "catalog-unavailable");
  const accept = await handlers.ACCEPT(
    new Request("http://localhost/side/candidates/id/accept", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    acceptanceContext(),
  );
  assert.equal(accept.status, 409);
  assert.equal((await accept.json()).code, "source-drift");
});

const source = (relativePath) => readFile(
  new URL(`../${relativePath}`, import.meta.url),
  "utf8",
);

test("evidence-only routes and services statically exclude execution and mutation authorities", async () => {
  const files = await Promise.all([
    source("lib/projects/character-side-profile-candidate-server.ts"),
    source("lib/projects/character-side-profile-candidate-route-server.ts"),
    source("app/api/characters/[id]/references/[targetView]/route.ts"),
    source("app/api/characters/[id]/references/[targetView]/candidates/route.ts"),
    source("app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/accept/route.ts"),
    source("app/api/characters/[id]/references/[targetView]/candidates/[candidateId]/artifacts/[role]/route.ts"),
    source("lib/projects/character-side-profile-candidate-media-server.ts"),
  ]);
  const combined = files.join("\n");
  assert.doesNotMatch(combined, /workflow-package-run-inputs/);
  assert.doesNotMatch(combined, /workflow-package-job-server/);
  assert.doesNotMatch(combined, /gpu-job-store/);
  assert.doesNotMatch(combined, /generation-receipt|receipts\//);
  assert.doesNotMatch(combined, /model-residency|prepareEngine/);
  assert.doesNotMatch(combined, /queuePrompt|getRenderStatus|ComfyUI|comfy-io/);
  assert.doesNotMatch(combined, /replaceManagedCharacterReference/);
  assert.doesNotMatch(combined, /selectCharacterSourceArtifact/);
  assert.doesNotMatch(combined, /beginCharacterViewRenders|settleViewRenders/);
  assert.doesNotMatch(combined, /claimCharacter|updateCharacter|writeFile/);
});
