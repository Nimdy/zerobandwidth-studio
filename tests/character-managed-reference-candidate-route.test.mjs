import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createCharacterHeadshotRouteHandlers,
} from "@/lib/projects/character-managed-reference-candidate-route-server";
import {
  CharacterHeadshotCandidateServiceError,
} from "@/lib/projects/character-managed-reference-candidate-server";

const CHARACTER_ID = "headshot-route-actor";
const CANDIDATE_ID = "11111111-1111-4111-8111-111111111111";
const HASH = "a".repeat(64);
const projection = Object.freeze({
  version: 1,
  characterId: CHARACTER_ID,
  targetView: "headshot",
  state: "ready",
  reason: null,
  candidate: null,
  acceptance: null,
  run: null,
  runProjectionError: null,
  execution: {
    available: false,
    packageId: "qwen-image-edit-2511-official-full",
    packageRevision: `qwen-image-edit-2511-official-full@sha256:${"1".repeat(64)}`,
    modelManifestSha256: "2".repeat(64),
    exactPromptSha256: "3".repeat(64),
    operationalStatus: "sovereign",
    reason: "CPU-only Candidate Preparation; Run admission is not exposed.",
  },
});
const proof = Object.freeze({
  candidateId: CANDIDATE_ID,
  candidateSha256: HASH,
  exactPromptSha256: "b".repeat(64),
  intentSha256: "c".repeat(64),
  sourceSnapshotSha256: "d".repeat(64),
  targetSlotSnapshotSha256: "e".repeat(64),
  characterRevision: "2026-07-15T14:00:00.000Z",
});

const context = () => ({ params: Promise.resolve({ id: CHARACTER_ID }) });
const acceptanceContext = (candidateId = CANDIDATE_ID) => ({
  params: Promise.resolve({ id: CHARACTER_ID, candidateId }),
});

test("Headshot handlers accept no controls and await exact path-bound acceptance proof", async () => {
  const calls = [];
  const handlers = createCharacterHeadshotRouteHandlers({
    project: async (id) => {
      calls.push(["project", id]);
      return projection;
    },
    issue: async (id) => {
      calls.push(["issue", id]);
      return { ...projection, state: "candidate", outcome: "issued" };
    },
    accept: async (id, received) => {
      calls.push(["accept", id, received]);
      return { ...projection, state: "accepted", outcome: "accepted" };
    },
  });

  const get = await handlers.GET(
    new Request("http://localhost/headshot"),
    context(),
  );
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("cache-control"), "no-store");
  assert.deepEqual(await get.json(), projection);

  const issue = await handlers.ISSUE(
    new Request("http://localhost/headshot/candidates", {
      method: "POST",
      body: "{}",
    }),
    context(),
  );
  assert.equal(issue.status, 201);
  assert.equal(issue.headers.get("cache-control"), "no-store");
  assert.equal((await issue.json()).outcome, "issued");

  for (const body of ['{"target":"side"}', '{"prompt":"rewrite"}', "null"]) {
    const before = calls.length;
    const rejected = await handlers.ISSUE(
      new Request("http://localhost/headshot/candidates", {
        method: "POST",
        body,
      }),
      context(),
    );
    assert.equal(rejected.status, 400);
    assert.equal(calls.length, before);
  }

  const accepted = await handlers.ACCEPT(
    new Request("http://localhost/headshot/candidates/id/accept", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    acceptanceContext(),
  );
  assert.equal(accepted.status, 200);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  assert.equal((await accepted.json()).outcome, "accepted");
  assert.deepEqual(calls.at(-1), ["accept", CHARACTER_ID, proof]);

  const mismatch = await handlers.ACCEPT(
    new Request("http://localhost/headshot/candidates/id/accept", {
      method: "POST",
      body: JSON.stringify(proof),
    }),
    acceptanceContext("22222222-2222-4222-8222-222222222222"),
  );
  assert.equal(mismatch.status, 400);
});

test("Headshot HTTP boundary preserves service codes and suppresses unknown internals", async () => {
  const serviceFailure = createCharacterHeadshotRouteHandlers({
    issue: async () => {
      throw new CharacterHeadshotCandidateServiceError({
        code: "catalog-unavailable",
        status: 503,
        message: "Pinned Headshot package is unavailable.",
      });
    },
  });
  const known = await serviceFailure.ISSUE(
    new Request("http://localhost/headshot/candidates", {
      method: "POST",
      body: "{}",
    }),
    context(),
  );
  assert.equal(known.status, 503);
  assert.deepEqual(await known.json(), {
    error: "Pinned Headshot package is unavailable.",
    code: "catalog-unavailable",
  });

  const secret = "sqlite path /private/internal/cockpit.db";
  const unknownFailure = createCharacterHeadshotRouteHandlers({
    project: async () => { throw new Error(secret); },
  });
  const unknown = await unknownFailure.GET(
    new Request("http://localhost/headshot"),
    context(),
  );
  assert.equal(unknown.status, 500);
  const body = await unknown.json();
  assert.equal(body.error, "Character Headshot evidence could not be projected.");
  assert.equal(JSON.stringify(body).includes(secret), false);
});

async function routeFiles(root) {
  const files = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      else if (entry.name === "route.ts") files.push(absolute);
    }
  }
  await visit(root);
  return files.sort();
}

test("the reference lane exposes four preparation, three Run/read, and exactly two human-action endpoints", async () => {
  // Scans the GENERIC tree. The literal references/headshot and references/side
  // trees were deleted once the registry dispatcher gained per-view service-error
  // projection; every URL they served still resolves here, proven by twelve
  // byte-identical responses (CANVAS_V2_DESIGN.md §11). The endpoint SET is what
  // this test pins, and that set is unchanged.
  const root = path.join(
    process.cwd(),
    "app/api/characters/[id]/references/[targetView]",
  );
  const files = await routeFiles(root);
  assert.deepEqual(files.map((file) => path.relative(root, file)), [
    "candidates/[candidateId]/accept/route.ts",
    "candidates/[candidateId]/artifacts/[role]/route.ts",
    "candidates/[candidateId]/run/route.ts",
    "candidates/[candidateId]/runs/[runId]/adopt/route.ts",
    "candidates/[candidateId]/runs/[runId]/output/[contentSha]/route.ts",
    "candidates/[candidateId]/runs/[runId]/review/route.ts",
    "candidates/[candidateId]/runs/[runId]/route.ts",
    "candidates/route.ts",
    "route.ts",
  ]);
  const sources = await Promise.all(files.map((file) => readFile(file, "utf8")));
  for (const source of sources) {
    assert.match(source, /export const runtime = ["']nodejs["']/);
    assert.match(source, /export const dynamic = ["']force-dynamic["']/);
  }
  const combined = sources.join("\n");
  assert.doesNotMatch(combined, /request\.json\(\).*target|searchParams.*target/s);
  assert.doesNotMatch(combined, /prepareEngine|model-residency|gpu-job-store/);
  assert.equal(
    files.filter((file) => /\/(?:review|adopt)\/route\.ts$/.test(file)).length,
    2,
  );
});
