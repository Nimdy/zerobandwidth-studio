import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  acceptPromptCandidateHttpStatus,
  issuePromptCandidateHttpStatus,
  parseIssueLtxI2vPromptCandidateInput,
  promptCandidateAcceptanceInput,
  promptCandidateMatchesVisibleSource,
} from "@/lib/projects/prompt-authorship";

const fields = {
  initialFraming: { mode: "source-owned" },
  action: { mode: "text", text: "She crosses the room and stops at the doorway." },
  interaction: { mode: "not-applicable" },
  performance: { mode: "not-applicable" },
  camera: { mode: "static" },
  audio: { mode: "silence" },
  atmosphere: { mode: "source-owned" },
};

const ref = {
  filename: "source.png",
  subfolder: "keyframes",
  type: "output",
};

const candidate = {
  version: 1,
  id: "candidate-id",
  candidateSha256: "a".repeat(64),
  projectId: "project-id",
  shotId: "shot-id",
  shotRevision: "2026-07-13T22:30:00.000Z",
  profileId: "ltx-2.3-i2v-guide@1",
  compilerId: "ltx-2.3-i2v-guide-compiler@1",
  state: "candidate",
  authorship: "guided",
  sourcePrompt: "The producer's current exact prompt.",
  sourcePromptSha256: "b".repeat(64),
  sourceFields: fields,
  sourceFieldsSha256: "c".repeat(64),
  keyframe: { ref, sha256: "d".repeat(64), byteLength: 42 },
  exactPrompt: "She crosses the room and stops at the doorway. The camera remains static. The shot is silent.",
  exactPromptSha256: "e".repeat(64),
  diff: {
    before: "The producer's current exact prompt.",
    after: "She crosses the room and stops at the doorway. The camera remains static. The shot is silent.",
    changed: true,
  },
  issuedAt: "2026-07-13T22:31:00.000Z",
};

test("issue command parsing rejects every unknown root or nested key", () => {
  assert.deepEqual(parseIssueLtxI2vPromptCandidateInput({ fields }), { fields });
  assert.equal(
    parseIssueLtxI2vPromptCandidateInput({ fields, assistantText: "hidden rewrite" }),
    null,
  );
  assert.equal(
    parseIssueLtxI2vPromptCandidateInput({
      fields: {
        ...fields,
        camera: { mode: "static", hiddenText: "pan left" },
      },
    }),
    null,
  );
  assert.equal(parseIssueLtxI2vPromptCandidateInput(null), null);
});

test("command outcome status maps are explicit and fail closed", () => {
  assert.equal(issuePromptCandidateHttpStatus("issued"), 201);
  assert.equal(issuePromptCandidateHttpStatus("invalid"), 400);
  assert.equal(issuePromptCandidateHttpStatus("missing"), 404);
  assert.equal(issuePromptCandidateHttpStatus("stale"), 409);

  assert.equal(acceptPromptCandidateHttpStatus("accepted"), 200);
  assert.equal(acceptPromptCandidateHttpStatus("already-accepted"), 200);
  assert.equal(acceptPromptCandidateHttpStatus("invalid"), 400);
  assert.equal(acceptPromptCandidateHttpStatus("missing"), 404);
  assert.equal(acceptPromptCandidateHttpStatus("stale"), 409);
  assert.equal(acceptPromptCandidateHttpStatus("busy"), 409);
});

test("a preview proof is current only for the same exact text, fields, and visible keyframe", () => {
  const visible = {
    prompt: candidate.sourcePrompt,
    fields,
    keyframe: ref,
  };
  assert.equal(promptCandidateMatchesVisibleSource(candidate, visible), true);
  assert.equal(
    promptCandidateMatchesVisibleSource(candidate, {
      ...visible,
      prompt: `${visible.prompt} changed`,
    }),
    false,
  );
  assert.equal(
    promptCandidateMatchesVisibleSource(candidate, {
      ...visible,
      fields: {
        ...fields,
        action: { mode: "text", text: "She turns around instead." },
      },
    }),
    false,
  );
  assert.equal(
    promptCandidateMatchesVisibleSource(candidate, {
      ...visible,
      keyframe: { ...ref, filename: "replacement.png" },
    }),
    false,
  );
  assert.equal(promptCandidateMatchesVisibleSource(candidate, { ...visible, keyframe: null }), false);
});

test("Shot prompt candidate routes use strict parsers, explicit status maps, and mutation admission", async () => {
  const [issueRoute, acceptRoute] = await Promise.all([
    readFile(
      new URL(
        "../app/api/projects/[projectId]/shots/[shotId]/prompt-candidates/route.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../app/api/projects/[projectId]/shots/[shotId]/prompt-candidates/[candidateId]/accept/route.ts",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(issueRoute, /parseIssueLtxI2vPromptCandidateInput\(body\)/);
  assert.match(issueRoute, /issuePromptCandidateHttpStatus\(result\.outcome\)/);
  assert.match(issueRoute, /error: result\.reason/);

  assert.match(acceptRoute, /parseAcceptPromptCandidateInput\(body\)/);
  assert.match(acceptRoute, /candidateId !== proof\.candidateId/);
  assert.match(acceptRoute, /withShotSourceMutationMaintenance\(/);
  assert.match(acceptRoute, /acceptPromptCandidateHttpStatus\(result\.outcome\)/);
  assert.match(acceptRoute, /error: result\.reason/);
  assert.match(
    acceptRoute,
    /error instanceof DestructiveMaintenanceBusyError[\s\S]+?status: 409/,
  );
});

test("command routes reject unknown issue keys and mismatched acceptance identity before mutation", async () => {
  const [issueRoute, acceptRoute] = await Promise.all([
    import("@/app/api/projects/[projectId]/shots/[shotId]/prompt-candidates/route"),
    import("@/app/api/projects/[projectId]/shots/[shotId]/prompt-candidates/[candidateId]/accept/route"),
  ]);
  const issueResponse = await issueRoute.POST(
    new Request("http://localhost/api/issue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields, hidden: "rewrite" }),
    }),
    { params: Promise.resolve({ projectId: "project-id", shotId: "shot-id" }) },
  );
  assert.equal(issueResponse.status, 400);
  assert.match((await issueResponse.json()).error, /unknown keys/i);

  const acceptResponse = await acceptRoute.POST(
    new Request("http://localhost/api/accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(promptCandidateAcceptanceInput(candidate)),
    }),
    {
      params: Promise.resolve({
        projectId: "project-id",
        shotId: "shot-id",
        candidateId: "different-candidate",
      }),
    },
  );
  assert.equal(acceptResponse.status, 400);
  assert.match((await acceptResponse.json()).error, /path does not match/i);
});

test("browser command clients send proof rather than prompt text and preserve server messages", async () => {
  const { acceptShotPromptCandidate, issueShotPromptCandidate } = await import("@/lib/api-client");
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), init });
    if (String(input).endsWith("/accept")) {
      return new Response(JSON.stringify({ outcome: "accepted", shot: {}, provenance: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ outcome: "issued", candidate }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await issueShotPromptCandidate("project/id", "shot/id", { fields });
    await acceptShotPromptCandidate("project/id", "shot/id", candidate);
    assert.match(requests[0].input, /projects\/project%2Fid\/shots\/shot%2Fid\/prompt-candidates$/);
    assert.deepEqual(JSON.parse(requests[0].init.body), { fields });
    assert.match(requests[1].input, /candidate-id\/accept$/);
    const proofBody = JSON.parse(requests[1].init.body);
    assert.deepEqual(proofBody, promptCandidateAcceptanceInput(candidate));
    assert.equal("prompt" in proofBody, false);

    globalThis.fetch = async () => new Response(
      JSON.stringify({ error: "The server's exact stale-preview reason." }),
      { status: 409, headers: { "Content-Type": "application/json" } },
    );
    await assert.rejects(
      () => acceptShotPromptCandidate("project", "shot", candidate),
      /server's exact stale-preview reason/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Guided UI keeps Exact as baseline and requires explicit candidate adoption", async () => {
  const [guided, ltx, shotCard, apiClient] = await Promise.all([
    readFile(new URL("../components/ltx-guided-prompt.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/ltx-shot-configuration.tsx", import.meta.url), "utf8"),
    readFile(new URL("../components/shot-card.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/api-client.ts", import.meta.url), "utf8"),
  ]);

  for (const label of [
    "Initial framing",
    "Action and temporal result",
    "Object or environment interaction",
    "Physical performance",
    "Camera behavior",
    "Audio intent",
    "Atmosphere or scene change",
  ]) {
    assert.match(guided, new RegExp(label));
  }
  for (const marker of ["Use source framing", "Not applicable", "Static camera", "Silence"] ) {
    assert.match(guided, new RegExp(marker));
  }
  assert.match(guided, /visibleCandidate\.diff\.before/);
  assert.match(guided, /visibleCandidate\.diff\.after/);
  assert.match(guided, />Use this exact prompt</);
  assert.match(guided, /promptCandidateMatchesVisibleSource/);
  assert.match(guided, /setCandidate\(null\)/);
  assert.match(guided, /issuesByField/);
  assert.match(guided, /aria-invalid/);
  assert.match(guided, /issue\.message/);
  assert.doesNotMatch(guided, /onAccepted\([^)]*\)[\s\S]*?issueLtxI2vPromptCandidate/);

  assert.match(ltx, /Exact execution text · no enhancer or queue-time rewrite/);
  assert.match(ltx, /<LtxGuidedPromptPanel/);
  assert.match(shotCard, /hasUnsavedDraft=\{dirty\}/);
  assert.match(shotCard, /sourceRevisionKey=/);
  assert.match(shotCard, /editedKeys\.current\.delete\("prompt"\)/);
  assert.match(apiClient, /export async function issueShotPromptCandidate/);
  assert.match(apiClient, /export async function acceptShotPromptCandidate/);
});
