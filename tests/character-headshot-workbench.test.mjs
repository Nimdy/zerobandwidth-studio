import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { characterHeadshotAcceptanceProof } from "@/lib/projects/character-managed-reference-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import { characterManagedReferenceRunAuthorizationProof } from "@/lib/projects/character-managed-reference-run-authorization";
import {
  characterHeadshotHumanReviewInput,
} from "@/lib/projects/character-managed-reference-review-contract";
import {
  CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION,
  characterHeadshotAdoptionProof,
} from "@/lib/projects/character-managed-reference-adoption-contract";

const source = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

function exactHeadshotSubject() {
  const candidate = {
    id: "11111111-1111-4111-8111-111111111111",
    characterId: "character/id",
    targetView: "headshot",
    characterRevision: "revision-1",
    candidateSha256: "1".repeat(64),
    intent: { exactPromptSha256: "2".repeat(64) },
    intentSha256: "3".repeat(64),
    sourceSnapshotSha256: "4".repeat(64),
    targetSlotSnapshotSha256: "5".repeat(64),
  };
  const acceptance = {
    id: "22222222-2222-4222-8222-222222222222",
    acceptanceSha256: "6".repeat(64),
    characterId: candidate.characterId,
    targetView: "headshot",
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    exactPromptSha256: candidate.intent.exactPromptSha256,
    intentSha256: candidate.intentSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    characterRevision: candidate.characterRevision,
  };
  return { candidate, acceptance };
}

test("Headshot browser adapter issues, accepts, runs, and reads exact output without extra authority", async () => {
  const {
    acceptCharacterHeadshotCandidate,
    characterHeadshotCandidateMediaUrl,
    getCharacterHeadshotProjection,
    getCharacterHeadshotRunOutput,
    issueCharacterHeadshotCandidate,
    runCharacterHeadshotCandidate,
  } = await import("@/lib/api-client");
  const { candidate, acceptance } = exactHeadshotSubject();
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), init });
    return new Response("{}", {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await getCharacterHeadshotProjection(candidate.characterId);
    await issueCharacterHeadshotCandidate(candidate.characterId);
    await acceptCharacterHeadshotCandidate(candidate.characterId, candidate);
    await runCharacterHeadshotCandidate(
      candidate.characterId,
      candidate,
      acceptance,
    );
    await getCharacterHeadshotRunOutput(
      candidate.characterId,
      candidate.id,
      "33333333-3333-4333-8333-333333333333",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  const base =
    "/api/characters/character%2Fid/references/headshot/candidates/11111111-1111-4111-8111-111111111111";
  assert.equal(
    requests[0].input,
    "/api/characters/character%2Fid/references/headshot",
  );
  assert.deepEqual(requests[0].init, { cache: "no-store" });
  assert.equal(
    requests[1].input,
    "/api/characters/character%2Fid/references/headshot/candidates",
  );
  assert.equal(requests[1].init.method, "POST");
  assert.equal(requests[1].init.body, "{}");
  assert.equal(requests[2].input, `${base}/accept`);
  assert.deepEqual(
    JSON.parse(requests[2].init.body),
    characterHeadshotAcceptanceProof(candidate),
  );
  assert.equal(requests[3].input, `${base}/run`);
  assert.deepEqual(
    JSON.parse(requests[3].init.body),
    characterManagedReferenceRunAuthorizationProof(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      candidate,
      acceptance,
    ),
  );
  assert.equal(
    requests[4].input,
    `${base}/runs/33333333-3333-4333-8333-333333333333`,
  );
  assert.deepEqual(requests[4].init, { cache: "no-store" });
  assert.equal(
    characterHeadshotCandidateMediaUrl(
      candidate.characterId,
      candidate.id,
      "source",
    ),
    `${base}/artifacts/source`,
  );
  for (const request of [requests[2], requests[3]]) {
    const body = JSON.parse(request.init.body);
    assert.equal("prompt" in body, false);
    assert.equal("exactPrompt" in body, false);
    assert.equal("ref" in body, false);
    assert.equal("outputRef" in body, false);
  }
});

test("Headshot review and adoption clients bind exact output proof in separate POSTs", async () => {
  const {
    adoptCharacterHeadshotRun,
    reviewCharacterHeadshotRun,
  } = await import("@/lib/api-client");
  const { candidate, acceptance } = exactHeadshotSubject();
  const answers = {
    "same-person": "yes",
    "front-facing-head-and-shoulders": "yes",
    "identity-bearing-traits-preserved": "yes",
    "full-head-and-shoulders-visible-and-usable": "yes",
    "detail-anatomy-and-photorealism-usable": "yes",
    "acceptable-for-managed-headshot-role": "yes",
  };
  const output = {
    characterId: candidate.characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    runId: "33333333-3333-4333-8333-333333333333",
    outputCandidateSha256: "7".repeat(64),
    outputReceipt: {
      eventId: "8".repeat(64),
      sha256: "9".repeat(64),
      byteLength: 123,
      mediaKind: "image",
    },
    review: {
      eventId: "a".repeat(64),
      payloadSha256: "b".repeat(64),
      acceptanceId: acceptance.id,
      acceptanceSha256: acceptance.acceptanceSha256,
      verdict: "pass",
      disposition: "approved",
    },
  };
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), init });
    return new Response("{}", {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await reviewCharacterHeadshotRun({
      output: { ...output, review: null },
      reviewerId: "producer",
      answers,
      note: "Exact pixels reviewed.",
    });
    await adoptCharacterHeadshotRun({
      candidate,
      output,
      adopterId: "producer",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  const base =
    "/api/characters/character%2Fid/references/headshot/candidates/11111111-1111-4111-8111-111111111111/runs/33333333-3333-4333-8333-333333333333";
  assert.equal(requests[0].input, `${base}/review`);
  assert.equal(requests[1].input, `${base}/adopt`);
  assert.deepEqual(
    JSON.parse(requests[0].init.body),
    characterHeadshotHumanReviewInput({
      characterId: output.characterId,
      candidateId: output.candidateId,
      runId: output.runId,
      outputReceiptEventId: output.outputReceipt.eventId,
      outputSha256: output.outputReceipt.sha256,
      humanAttestation: true,
      reviewerId: "producer",
      answers,
      note: "Exact pixels reviewed.",
    }),
  );
  assert.deepEqual(
    JSON.parse(requests[1].init.body),
    characterHeadshotAdoptionProof({
      version: CHARACTER_HEADSHOT_ADOPTION_COMMAND_VERSION,
      characterId: candidate.characterId,
      characterRevision: candidate.characterRevision,
      candidateId: candidate.id,
      candidateSha256: candidate.candidateSha256,
      acceptanceId: output.acceptanceId,
      acceptanceSha256: output.acceptanceSha256,
      runId: output.runId,
      outputCandidateSha256: output.outputCandidateSha256,
      outputReceiptEventId: output.outputReceipt.eventId,
      outputSha256: output.outputReceipt.sha256,
      humanReviewEventId: output.review.eventId,
      humanReviewPayloadSha256: output.review.payloadSha256,
      sourceSnapshotSha256: candidate.sourceSnapshotSha256,
      targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
      humanAdoptionAttestation: true,
      adopterId: "producer",
    }),
  );
  for (const { init } of requests) {
    const body = JSON.parse(init.body);
    assert.equal("prompt" in body, false);
    assert.equal("ref" in body, false);
    assert.equal("outputRef" in body, false);
  }
});

test("Headshot and Side are typed adapters over one managed-reference workbench", () => {
  const shared = source(
    "components/cast/character-side-profile-workbench.tsx",
  );
  const headshot = source("components/cast/character-headshot-workbench.tsx");
  const pack = source("components/cast/reference-pack.tsx");
  const library = source("components/character-library.tsx");

  assert.match(shared, /export interface CharacterManagedReferenceWorkbenchAdapter/);
  assert.match(shared, /export function CharacterManagedReferenceWorkbench/);
  assert.match(shared, /SIDE_MANAGED_REFERENCE_WORKBENCH_ADAPTER/);
  assert.match(
    headshot,
    /HEADSHOT_MANAGED_REFERENCE_WORKBENCH_ADAPTER/,
  );
  assert.match(
    headshot,
    /definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE/,
  );
  assert.match(
    headshot,
    /<CharacterManagedReferenceWorkbench[\s\S]*?adapter=\{HEADSHOT_MANAGED_REFERENCE_WORKBENCH_ADAPTER\}/,
  );
  assert.match(headshot, /reviewRun: reviewCharacterHeadshotRun/);
  assert.match(headshot, /adoptRun: adoptCharacterHeadshotRun/);
  assert.doesNotMatch(
    headshot,
    /editCharacter|selectCharacterSource|uploadCharacterRef|restoreCharacterReference/,
  );
  assert.match(pack, /isCharacterManagedReferenceTargetView\(view\)/);
  assert.match(library, /managedReferenceWorkbench === "headshot"/);
  assert.match(library, /<CharacterHeadshotWorkbench/);
});

test("the shared module enables only adapter-provided review and adoption routes", () => {
  const shared = source(
    "components/cast/character-side-profile-workbench.tsx",
  );
  const headshot = source("components/cast/character-headshot-workbench.tsx");

  assert.match(shared, /const reviewAvailable = adapter\.reviewRun !== undefined/);
  assert.match(shared, /const adoptionAvailable = adapter\.adoptRun !== undefined/);
  assert.match(shared, /runOutput && !runOutput\.review && !reviewAvailable/);
  assert.match(shared, /Human Review · six explicit questions/);
  assert.match(shared, /The closed \{targetLabel\} Recipe defines this exact review/);
  assert.match(shared, /no review is inferred or recorded/);
  assert.match(shared, /Human Review recording unavailable/);
  assert.match(shared, /Adoption unavailable/);
  assert.match(shared, /No\s+Character mutation will be attempted/);
  assert.match(shared, /reviewQuestions = definition\.review\.questions/);
  assert.match(headshot, /reviewRun: reviewCharacterHeadshotRun/);
  assert.match(headshot, /adoptRun: adoptCharacterHeadshotRun/);
  assert.doesNotMatch(shared, /useEffect\([\s\S]{0,400}adapter\.reviewRun/);
  assert.doesNotMatch(shared, /useEffect\([\s\S]{0,400}adapter\.adoptRun/);
});
