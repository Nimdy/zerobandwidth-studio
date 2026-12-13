import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";

import { characterSideProfileAcceptanceProof } from "@/lib/projects/character-side-profile-candidate";

const source = (relativePath) =>
  readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("Side-profile browser clients project, issue, and accept exact proof without prompt text", async () => {
  const {
    acceptCharacterSideProfileCandidate,
    getCharacterSideProfileProjection,
    issueCharacterSideProfileCandidate,
    characterSideProfileCandidateMediaUrl,
  } = await import("@/lib/api-client");
  const candidate = {
    id: "00000000-0000-4000-8000-000000000001",
    candidateSha256: "1".repeat(64),
    characterRevision: "character-revision",
    intent: { exactPromptSha256: "2".repeat(64) },
    intentSha256: "3".repeat(64),
    sourceSnapshotSha256: "4".repeat(64),
    targetSlotSnapshotSha256: "5".repeat(64),
  };
  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, init) => {
    requests.push({ input: String(input), init });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await getCharacterSideProfileProjection("character/id");
    await issueCharacterSideProfileCandidate("character/id");
    await acceptCharacterSideProfileCandidate("character/id", candidate);
    assert.equal(
      characterSideProfileCandidateMediaUrl(
        "character/id",
        candidate.id,
        "source",
      ),
      "/api/characters/character%2Fid/references/side/candidates/00000000-0000-4000-8000-000000000001/artifacts/source",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    requests[0].input,
    "/api/characters/character%2Fid/references/side",
  );
  assert.deepEqual(requests[0].init, { cache: "no-store" });
  assert.equal(
    requests[1].input,
    "/api/characters/character%2Fid/references/side/candidates",
  );
  assert.equal(requests[1].init.method, "POST");
  assert.equal(requests[1].init.body, "{}");
  assert.equal(
    requests[2].input,
    "/api/characters/character%2Fid/references/side/candidates/00000000-0000-4000-8000-000000000001/accept",
  );
  const proof = JSON.parse(requests[2].init.body);
  assert.deepEqual(proof, characterSideProfileAcceptanceProof(candidate));
  assert.equal("prompt" in proof, false);
  assert.equal("exactPrompt" in proof, false);
});

test("browser Run, review, and adoption commands carry only declared authority", async () => {
  const {
    adoptCharacterSideProfileRun,
    getCharacterSideProfileRunOutput,
    reviewCharacterSideProfileRun,
    runCharacterSideProfileCandidate,
  } = await import("@/lib/api-client");
  const candidate = {
    id: "11111111-1111-4111-8111-111111111111",
    characterId: "character/id",
    targetView: "side",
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
    targetView: "side",
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    exactPromptSha256: candidate.intent.exactPromptSha256,
    intentSha256: candidate.intentSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    characterRevision: candidate.characterRevision,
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
  const answers = {
    "same-person": "yes",
    "true-left-facing-side-profile-full-body": "yes",
    "identity-bearing-traits-preserved": "yes",
    "canonical-wardrobe-preserved": "yes",
    "complete-head-to-feet-visible": "yes",
    "detail-anatomy-and-photorealism-usable": "yes",
    "acceptable-for-managed-side-role": "yes",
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
    await runCharacterSideProfileCandidate(
      candidate.characterId,
      candidate,
      acceptance,
    );
    await getCharacterSideProfileRunOutput(
      candidate.characterId,
      candidate.id,
      output.runId,
    );
    await reviewCharacterSideProfileRun({
      output,
      reviewerId: "producer",
      answers,
      note: null,
    });
    await adoptCharacterSideProfileRun({
      candidate,
      output,
      adopterId: "producer",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.match(requests[0].input, /\/run$/);
  const runProof = JSON.parse(requests[0].init.body);
  assert.deepEqual(Object.keys(runProof).sort(), [
    "acceptanceId", "acceptanceSha256", "candidateId", "candidateSha256",
    "characterRevision", "exactPromptSha256", "intentSha256",
    "sourceSnapshotSha256", "targetSlotSnapshotSha256",
  ]);
  assert.deepEqual(requests[1].init, { cache: "no-store" });
  const reviewProof = JSON.parse(requests[2].init.body);
  assert.equal(reviewProof.humanAttestation, true);
  assert.deepEqual(reviewProof.answers, answers);
  const adoptionProof = JSON.parse(requests[3].init.body);
  assert.equal(adoptionProof.humanAdoptionAttestation, true);
  for (const body of [runProof, reviewProof, adoptionProof]) {
    assert.equal("prompt" in body, false);
    assert.equal("ref" in body, false);
    assert.equal("outputRef" in body, false);
  }
});

test("the Side managed-reference area opens a bounded evidence-only workbench", () => {
  const library = source("components/character-library.tsx");
  const pack = source("components/cast/reference-pack.tsx");
  const contract = source("lib/projects/character-side-profile-candidate.ts");
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(pack, /isCharacterManagedReferenceTargetView\(view\)/);
  assert.match(pack, /onOpenManagedReferenceWorkbench\?\.\[view\]/);
  assert.match(pack, />\s*Recipe Candidate\s*</);
  assert.match(library, /managedReferenceWorkbench === "side"/);
  assert.match(library, /<CharacterSideProfileWorkbench/);
  assert.match(
    workbench,
    /definition: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE/,
  );
  assert.match(
    workbench,
    /<CharacterManagedReferenceWorkbench[\s\S]*?adapter=\{SIDE_MANAGED_REFERENCE_WORKBENCH_ADAPTER\}/,
  );
  assert.match(workbench, /max-h-\[calc\(100vh-2rem\)\]/);
  assert.match(workbench, /max-w-7xl/);
  assert.match(workbench, /aria-modal="true"/);
  assert.doesNotMatch(contract, /server-only|node:/);
});

test("managed-reference evidence remains readable across multi-reference layouts", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(
    workbench,
    /supportingAuthorities\.length > 0 \? "md:grid-cols-2 xl:grid-cols-3" : "lg:grid-cols-2"/,
  );
  assert.match(workbench, /supportingAuthorities\.map/);
  assert.match(workbench, /supportingIndex/);
  /* The evidence section can shrink inside the grid (min-w-0), on the level-2 surface. */
  assert.match(
    workbench,
    /<section className=\{cn\(PANEL_2, "min-w-0 p-4"\)\}>/,
  );
  assert.match(workbench, /title=\{refValue\.filename\}/);
  assert.match(workbench, /title=\{value\}/);
  /* Truncation with the whole value in `title`, never break-all; the size is the type ramp's (text-3xs). */
  assert.match(workbench, /mono \? "truncate font-mono text-3xs"/);
  assert.doesNotMatch(
    sectionFrom(workbench, "function EvidenceRow"),
    /break-all/,
  );
});

test("registered turnaround roles share one fail-closed dynamic lifecycle", () => {
  const library = source("components/character-library.tsx");
  const pack = source("components/cast/reference-pack.tsx");
  const routeServer = source(
    "lib/projects/character-managed-reference-lifecycle-route-server.ts",
  );
  const route = source(
    "app/api/characters/[id]/references/[targetView]/route.ts",
  );
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );
  const api = source("lib/api-client.ts");

  assert.match(pack, /isCharacterManagedReferenceTargetView\(view\)/);
  assert.match(library, /<RegisteredCharacterManagedReferenceWorkbench/);
  assert.match(library, /definition=\{registeredManagedReferenceRecipe\}/);
  /*
   * Repointed 2026-08-19 — see tests/character-overhaul-ui.test.mjs for the full
   * reasoning. Short version: the 2026-08-16 repoint to z-image rested on a
   * staleness claim that does not hold ("stale" is a recoverable projection
   * state the workbench treats as ready), and z-image cannot serve these three
   * views at all because its Recipe declares no LoadImage and renders the
   * description rather than the character.
   *
   * The turnaround roles must still share ONE lifecycle — that is what this test
   * is for — so the assertion moved to the routing policy they now share.
   */
  assert.match(library, /function generateDerivedView\(/);
  for (const view of ["body", "side", "back"]) {
    assert.match(
      library,
      /*
       * The `void` went on 2026-08-27. `generateDerivedView` now RETURNS
       * whether it was accepted, because the reference pack closes its own
       * inspect dialog to make way and every refusal path was a toast plus a
       * bare return -- so a refusal left the producer looking at nothing. The
       * result has to propagate, and `void` discards it.
       *
       * What this test is actually for is that the tile routes through the
       * shared policy rather than straight to a lane, so it asserts that and
       * stops pinning how the value is discarded.
       */
      new RegExp(`${view}: \\(\\) => generateDerivedView\\("${view}"\\)`),
      `${view} must route through the shared policy`,
    );
  }
  assert.match(workbench, /useMemo<CharacterManagedReferenceWorkbenchAdapter/);
  assert.match(workbench, /getRegisteredCharacterManagedReferenceProjection/);
  assert.match(workbench, /runRegisteredCharacterManagedReferenceCandidate/);
  // The machine's own live definition (2026-09-28): Qwen on the 5090, klein on the Spark.
  assert.match(routeServer, /hostCharacterManagedReferenceRecipeForTarget\(targetView\)/);
  assert.match(routeServer, /Unknown managed Character reference target/);
  assert.match(route, /export const GET = projectRegisteredCharacterManagedReference/);
  assert.match(api, /definition\.targetView/);
  assert.match(api, /reviewRegisteredCharacterManagedReferenceRun/);
  assert.match(api, /adoptRegisteredCharacterManagedReferenceRun/);
  for (const target of ["3q-left", "3q-right"]) {
    assert.equal(
      existsSync(
        new URL(
          `../app/api/characters/[id]/references/${target}/route.ts`,
          import.meta.url,
        ),
      ),
      false,
    );
  }
});

test("the shared workbench exposes exact facts and keeps Run, review, and adoption separate", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  for (const label of [
    "Exact preview ${sourceLabel} Source",
    "Selected ${sourceLabel} Source record",
    // The model is named by the definition's engine (2026-09-28): "Qwen" on the
    // 5090's lane, byte for byte; FLUX.2 klein on the DGX Spark's.
    "Exact {workbenchModelName(definition)} package evidence",
    "Package revision",
    "Operational status",
    "Model manifest",
    "Recipe Candidate",
    "Experiment",
    "Fixed seed",
    "Full exact prompt · read only",
    "Prepare exact preview",
    "Accept exact candidate inputs",
    "Refresh evidence",
    "Guarded {workbenchModelName(definition)} Run",
    "Run accepted candidate",
    "Human Review · six explicit questions",
    "Record Human Review",
  ]) {
    assert.match(
      workbench,
      new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
  }

  assert.match(workbench, /`Current \$\{targetLabel\} replacement target`/);
  assert.match(workbench, /Receipt-bound \{targetLabel\} output candidate/);
  assert.match(workbench, /Adopt reviewed output as \{targetLabel\}/);

  assert.match(workbench, /selectedSource\.artifactSha256/);
  assert.match(workbench, /selectedSource\.provenance/);
  assert.match(workbench, /re-observe and bind its current bytes/);
  assert.match(workbench, /candidate\.targetSlotSnapshotSha256/);
  assert.match(workbench, /execution\.modelManifestSha256/);
  assert.match(workbench, /execution\.exactPromptSha256/);
  assert.match(workbench, /definition\.exactPromptSha256/);
  assert.match(workbench, /prompt sha256:\{exactPromptSha256\}/);
  assert.match(workbench, /<Textarea[\s\S]*?readOnly[\s\S]*?value=\{exactPrompt\}/);
  assert.match(workbench, /adapter\.candidateMediaUrl/);
  assert.match(
    workbench,
    /projectionRevisionKey === projectionRequestKey/,
  );
  assert.match(workbench, /\?evidence=\$\{refreshNonce\}/);
  assert.match(workbench, /previewRetryKey=\{refreshNonce\}/);
  assert.match(
    workbench,
    /useEffect\(\(\) => setPreviewFailed\(false\), \[mediaSrc, previewRetryKey\]\)/,
  );
  assert.match(workbench, /No live replacement pixels are substituted/);
  assert.match(workbench, /Preview withheld until Prepare exact preview re-hashes/);
  assert.match(
    workbench,
    /creates\s+no output, and records no evaluation/,
  );
  assert.match(workbench, /technical evidence, not a quality\s+verdict/);
  assert.match(workbench, /Review never adopts automatically/);
  assert.match(workbench, /Source Artifact authority will not move/);
  assert.doesNotMatch(workbench, /\brenderCharacter\b|\bselectCharacterSource\b|\buploadCharacterRef\b|\brestoreCharacterReference\b/);
  assert.doesNotMatch(workbench, /fetch\([^)]*\/render/);
});

test("the shared workbench makes the complete GPU Run lifecycle unmistakable", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(workbench, /const workbenchRunState:[\s\S]*?=/);
  assert.match(workbench, /workbenchRunState\.label/);
  assert.match(workbench, /workbenchRunState\.tone/);
  assert.match(workbench, /role="status"/);
  assert.match(workbench, /aria-live="polite"/);
  assert.match(workbench, /Generating \$\{targetLabel\}/);
  assert.match(workbench, /The guarded \$\{workbenchModelName\(definition\)\} Run owns the GPU/);
  assert.match(
    workbench,
    /characterManagedReferenceEngine\(definition\) === "flux2-klein-base" \? "FLUX\.2 klein" : "Qwen"/,
    "the 5090's lane still reads Qwen, word for word",
  );
  assert.match(workbench, /Finalizing receipt-bound output/);
  assert.match(workbench, /busy === "run" \|\| workbenchRunState\.active/);
  assert.match(workbench, /frozen \{sourceLabel\} bytes/);
  assert.doesNotMatch(workbench, /frozen Front bytes/);
  assert.match(workbench, /Exact output preview could not be loaded/);
  assert.match(workbench, /no substitute pixels will be shown/);
});

test("a completed Side adoption is terminal and cannot masquerade as another required preview", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(workbench, /const currentLineageAdopted =/);
  assert.match(
    workbench,
    /currentTargetProvenance\?\.candidateId === candidate\.id/,
  );
  assert.match(
    workbench,
    /currentTargetProvenance\?\.acceptanceId === projection\?\.acceptance\?\.id/,
  );
  assert.match(
    workbench,
    /These exact bytes are now the current managed \$\{targetLabel\}/,
  );
  assert.match(workbench, /No further action is required/);
  assert.match(workbench, /Start another \{targetLabel\} experiment/);
  assert.match(workbench, /currentLineageAdopted[\s\S]*?label: "adopted"/);
  assert.match(workbench, /projection\?\.reason && !currentLineageAdopted/);
  assert.doesNotMatch(workbench, /<Badge tone="accent">not adopted<\/Badge>/);

  const issueStart = workbench.indexOf("const canIssue =");
  const acceptStart = workbench.indexOf("const canAccept =", issueStart);
  assert.ok(issueStart >= 0 && acceptStart > issueStart);
  assert.match(
    workbench.slice(issueStart, acceptStart),
    /!currentLineageAdopted/,
  );

  const adoptionStart = workbench.indexOf("async function adoptReviewedOutput");
  const returnStart = workbench.indexOf("return (", adoptionStart);
  assert.ok(adoptionStart >= 0 && returnStart > adoptionStart);
  assert.match(
    workbench.slice(adoptionStart, returnStart),
    /adapter\.adoptRun\([\s\S]*?onCharacterAdopted\(result\.character\);[\s\S]*?onClose\(\);/,
  );
});

test("mount reads only; preview issue and exact acceptance require separate handlers", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );
  const advancedStart = workbench.indexOf(
    "function AdvancedCharacterManagedReferenceWorkbench",
  );
  const mountStart = workbench.indexOf("useEffect(() => {", advancedStart);
  const mountEnd = workbench.indexOf(
    "}, [adapter, character.id, projectionRequestKey, workbenchLabel]);",
    mountStart,
  );
  const mount = workbench.slice(mountStart, mountEnd);
  assert.ok(mountStart >= 0 && mountEnd > mountStart);
  assert.match(mount, /adapter\.getProjection\(character\.id\)/);
  assert.match(mount, /setProjection\(null\)/);
  assert.doesNotMatch(
    mount,
    /adapter\.issueCandidate|adapter\.acceptCandidate/,
  );

  const issueStart = workbench.indexOf("async function prepareExactPreview");
  const acceptStart = workbench.indexOf("async function acceptExactCandidateInputs");
  const returnStart = workbench.indexOf("return (", acceptStart);
  assert.ok(
    issueStart >= 0 && acceptStart > issueStart && returnStart > acceptStart,
  );
  // Since 2026-09-28 Prepare passes the artist's edited words on a klein lane (and `undefined`, the request it always
  // sent, otherwise); tests/character-managed-reference-words-ui.test.mjs holds the HTTP bodies of both.
  assert.match(
    workbench.slice(issueStart, acceptStart),
    /adapter\.issueCandidate\(\s*character\.id,/,
  );
  assert.doesNotMatch(
    workbench.slice(issueStart, acceptStart),
    /adapter\.acceptCandidate/,
  );
  assert.match(
    workbench.slice(acceptStart, returnStart),
    /adapter\.acceptCandidate\(\s*character\.id,\s*candidate,?\s*\)/,
  );
  assert.doesNotMatch(
    workbench.slice(acceptStart, returnStart),
    /adapter\.issueCandidate/,
  );

  const canIssueStart = workbench.indexOf("const canIssue =");
  const handlersStart = workbench.indexOf(
    "async function prepareExactPreview",
    canIssueStart,
  );
  const eligibility = workbench.slice(canIssueStart, handlersStart);
  // Both wait for the evidence to load. They no longer hold on `!error`: that kept Prepare and Accept grey after one
  // failed request until a browser refresh threw the artist's words away (owner, 2026-09-28). The mounted clicks that
  // must work after a failure are in tests/character-managed-reference-words-ui.test.mjs.
  assert.match(eligibility, /const canIssue =[\s\S]*?!!projection[\s\S]*?!loading/);
  assert.match(eligibility, /const canAccept =[\s\S]*?!!candidate[\s\S]*?!loading/);
});

test("Easy mode keeps the current reference visible and compares a new candidate with an accessible wipe", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(workbench, /function EasyCharacterReferenceComparison/);
  assert.match(workbench, /candidate\?\.targetSlot\.state === "present"/);
  assert.match(workbench, /adapter\.candidateMediaUrl[\s\S]*?"target"/);
  assert.match(workbench, /Current \{targetLabel\}/);
  assert.match(
    workbench,
    /Current remains active while the guarded Run completes/,
  );
  assert.match(workbench, /type="range"/);
  assert.match(
    workbench,
    /aria-label=\{`Compare current and new \$\{targetLabel\}`\}/,
  );
  assert.match(
    workbench,
    /clipPath: `inset\(0 \$\{100 - position\}% 0 0\)`/,
  );
  const comparisonStart = workbench.indexOf(
    "function EasyCharacterReferenceComparison",
  );
  const advancedStart = workbench.indexOf(
    "function AdvancedCharacterManagedReferenceWorkbench",
    comparisonStart,
  );
  const comparison = workbench.slice(comparisonStart, advancedStart);
  assert.equal(
    (comparison.match(/draggable=\{false\}/g) ?? []).length,
    2,
    "both stacked comparison images must disable native browser dragging",
  );
  assert.equal(
    (comparison.match(/pointer-events-none[^"\n]*select-none/g) ?? []).length,
    2,
    "both image layers must leave pointer ownership with the comparison frame",
  );
  assert.match(comparison, /touch-none cursor-ew-resize select-none/);
  assert.match(workbench, /Keep current/);
  assert.doesNotMatch(workbench, /Run fixed seed again/);
  /*
   * Was /Easy mode will not spend GPU time repeating it/. That sentence was true
   * and was a dead end: it told the producer no retry would happen without
   * naming a single input they could change instead. Observed 2026-08-19 — the
   * same Recipe was run three times in search of a different result and returned
   * the identical wrong image each time, because the wrong input was never named
   * on this screen.
   *
   * The property that must hold is that the panel explains determinism AND
   * points at what is changeable, so it is asserted as those two facts rather
   * than as the old wording.
   */
  assert.match(workbench, /fixed prompt on a fixed seed/);
  assert.match(workbench, /rebind the\s+identity source/);
  assert.match(workbench, /Use new baseline/);
  /*
   * `generate` took a `forceNew` parameter on 2026-08-27. Reconnecting to a
   * succeeded, un-adopted Run was unconditional and its branch sat ABOVE the
   * staleness branch, so a producer who had replaced the identity source got the
   * old result back every time and had no way to ask for a new one. What this
   * test is for is that the function exists and re-issues rather than reusing a
   * spent candidate, so it asserts that and not the empty parameter list.
   */
  assert.match(workbench, /async function generate\(forceNew = false\)/);
  assert.match(
    workbench,
    /if \(runAlreadyCurrent \|\| forceNew\) \{[\s\S]*?adapter\.issueCandidate/,
  );
  // And staleness must be able to defeat the reconnect, or that branch is dead.
  assert.match(workbench, /next\.state !== "stale"/);
});

test("Easy mode reconnects to durable Runs and shows exact progress and generation proof", () => {
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(workbench, /function isTransientFetchFailure/);
  assert.match(
    workbench,
    /Connection interrupted\. The Run is still durable; reconnecting/,
  );
  assert.match(
    workbench,
    /Connection interrupted\. Checking whether the Run was admitted/,
  );
  assert.match(workbench, /adapter\.getProjection\(character\.id\)/);
  assert.match(workbench, /It was not lost or submitted twice/);
  // Validate the shared URL owner and the actual constructor call, ignoring prose.
  const assertSharedRelay = (source) => {
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, removeComments: true },
    }).outputText;
    assert.match(code, /import \{ COMFY_EVENTS_URL \} from "@\/lib\/comfy\/events-url"/);
    assert.match(code, /new EventSource\(COMFY_EVENTS_URL\)/);
  };
  assertSharedRelay(workbench);
  assert.throws(() => assertSharedRelay(workbench.replace('"@/lib/comfy/events-url"', '"@/lib/wrong-owner"')));
  assert.throws(() => assertSharedRelay(workbench.replace('new EventSource(COMFY_EVENTS_URL)', 'new EventSource("/api/comfy/events")')));
  assert.match(workbench, /if \(promptId !== runId\) return/);
  assert.match(workbench, /message\.type === "progress"/);
  assert.match(workbench, /sampler step \$\{live\.value\}\/\$\{live\.max\}/);
  assert.match(workbench, /fetch\("\/api\/gpu"/);
  assert.match(workbench, /Safe to close\. This Run continues in the background/);
  assert.match(workbench, /function EasyGenerationEvidence/);
  assert.match(workbench, /Different file bytes · pixels may match/);
  assert.match(workbench, /Identical file bytes/);
  assert.doesNotMatch(workbench, /Different image bytes/);
  assert.match(workbench, /New image SHA/);
  assert.match(workbench, /Current image SHA/);
  assert.match(workbench, /A different SHA does not prove the visible pixels changed/);
  assert.match(workbench, /Seed/);
  assert.match(workbench, /fixed Recipe seed/);
  /*
   * Was /Easy mode will not spend GPU time repeating it/. That sentence was true
   * and was a dead end: it told the producer no retry would happen without
   * naming a single input they could change instead. Observed 2026-08-19 — the
   * same Recipe was run three times in search of a different result and returned
   * the identical wrong image each time, because the wrong input was never named
   * on this screen.
   *
   * The property that must hold is that the panel explains determinism AND
   * points at what is changeable, so it is asserted as those two facts rather
   * than as the old wording.
   */
  assert.match(workbench, /fixed prompt on a fixed seed/);
  assert.match(workbench, /rebind the\s+identity source/);
});

test("inspect and regenerate share the same durable current-reference facts", () => {
  const library = source("components/character-library.tsx");
  const pack = source("components/cast/reference-pack.tsx");
  const workbench = source(
    "components/cast/character-side-profile-workbench.tsx",
  );

  assert.match(pack, /export function CharacterReferenceFacts/);
  assert.match(pack, /Last adopted Run/);
  assert.match(pack, /Human Review/);
  assert.match(pack, /Regeneration Recipe/);
  assert.match(pack, /Fixed seed/);
  assert.match(
    pack,
    /provenance=\{character\.viewProvenance\?\.\[openView\]\}/,
  );
  assert.match(workbench, /<CharacterReferenceFacts/);
  assert.match(
    workbench,
    /provenance=\{character\.viewProvenance\?\.\[definition\.targetView\]\}/,
  );
  assert.match(pack, /onOpenGenerationWorkbench\?: \(\) => void/);
  assert.match(library, /onOpenGenerationWorkbench=/);
});
