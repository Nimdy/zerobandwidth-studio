import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import {
  DIRECTOR_AUTHORITY,
  advisorOnlyPlan,
  directorMutationDenied,
  proposedShotForDirectorPlan,
} from "@/lib/director/authority";
import { mkShot } from "./helpers.mjs";

const source = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("Director authority is advisor-only and mutation denials are explicit", () => {
  assert.deepEqual(DIRECTOR_AUTHORITY, {
    mode: "advisor",
    canReview: true,
    canChat: true,
    canRecommend: true,
    canMutateProjects: false,
    canQueueRenders: false,
    canAutoFix: false,
    canAutoTrain: false,
  });
  assert.deepEqual(directorMutationDenied("finding execution"), {
    ok: false,
    code: "director-advisor-only",
    detail:
      "Director recommends; you commit. It never changes a setting or queues a render on its own. Finding execution was not applied.",
  });
});

test("a mutating intent becomes an unapplied recommendation and a reply-only client plan", () => {
  const input = {
    action: "edit_prompt",
    reason: "Make the light warmer.",
    newSeed: false,
    promptNote: "warmer light",
    method: null,
    stage: "keyframe",
    chainClip: true,
    needsShot: false,
  };
  const result = advisorOnlyPlan(input, 2);
  assert.equal(result.recommendation, true);
  assert.match(result.message, /Recommendation only/);
  assert.match(result.message, /2 shots/);
  assert.match(result.message, /nothing was changed or queued/i);
  assert.equal(result.clientPlan.action, "reply");
  assert.equal(result.clientPlan.stage, null);
  assert.equal(result.clientPlan.newSeed, false);
});

test("a reply intent stays a reply without a false recommendation banner", () => {
  const input = {
    action: "reply",
    reason: "The current shot uses motion.",
    newSeed: false,
    promptNote: null,
    method: null,
    stage: null,
    chainClip: false,
    needsShot: false,
  };
  const result = advisorOnlyPlan(input, 1);
  assert.equal(result.recommendation, false);
  assert.equal(result.message, input.reason);
  assert.deepEqual(result.clientPlan, input);
});

test("a reply intent is rebuilt fail-closed even if inherited execution fields are dirty", () => {
  const result = advisorOnlyPlan({
    action: "reply",
    reason: "Here is the current status.",
    newSeed: true,
    promptNote: "should never survive",
    method: "lipsync",
    stage: "clip",
    chainClip: true,
    needsShot: false,
  }, 1);
  assert.deepEqual(result.clientPlan, {
    action: "reply",
    reason: "Here is the current status.",
    newSeed: false,
    promptNote: null,
    method: null,
    stage: null,
    chainClip: false,
    needsShot: false,
  });
});

test("a non-reply intent that needs a target is still sanitized for legacy clients", () => {
  const input = {
    action: "edit_prompt",
    reason: "Select a shot first.",
    newSeed: false,
    promptNote: "warmer",
    method: null,
    stage: "keyframe",
    chainClip: true,
    needsShot: true,
  };
  const result = advisorOnlyPlan(input, 0);
  assert.equal(result.recommendation, false);
  assert.equal(result.clientPlan.action, "reply");
  assert.equal(result.clientPlan.stage, null);
  assert.equal(result.clientPlan.promptNote, null);
});

test("a disposable proposal helper never mutates the source shot", () => {
  const shot = mkShot({ prompt: "cool night", method: "motion" });
  const plan = {
    action: "edit_prompt",
    reason: "",
    newSeed: false,
    promptNote: "warmer light",
    method: "lipsync",
    stage: "keyframe",
    chainClip: false,
    needsShot: false,
  };
  const proposed = proposedShotForDirectorPlan(shot, plan);
  assert.notEqual(proposed, shot);
  assert.equal(proposed.prompt, "cool night warmer light");
  assert.equal(proposed.method, "lipsync");
  assert.equal(shot.prompt, "cool night");
  assert.equal(shot.method, "motion");
});

test("Director server and client entry points contain no mutation or hidden render seams", () => {
  const projectChat = source("app/api/projects/[projectId]/director/route.ts");
  assert.doesNotMatch(projectChat, /\bupdateShot\b/);
  assert.doesNotMatch(projectChat, /\brandomSeed\b/);
  assert.doesNotMatch(projectChat, /\bvalidateShotPatch\b/);
  assert.doesNotMatch(projectChat, /\baskBrainDirector\b|\bcomposeShotPrompt\b|\blintPrompt\b/);

  const timelineChat = source("components/director-chat.tsx");
  assert.doesNotMatch(timelineChat, /\brenderStage\b/);
  assert.doesNotMatch(timelineChat, /\bpollUntilTerminal\b/);
  assert.doesNotMatch(timelineChat, /\brunPlan\b/);

  const badge = source("components/director/director-badge.tsx");
  assert.doesNotMatch(badge, /\/api\/director\/execute/);
  assert.doesNotMatch(badge, /AUTO-FIX|auto-fix/i);
  // Monitoring state must be DERIVED from the heartbeat, never asserted by a
  // literal. The badge previously hardcoded "automatic monitoring paused", and
  // `heartbeatStatus` hardcoded `paused: true` to match — two constants agreeing
  // with each other about a loop neither of them read. Both arms are required so
  // the badge can say the monitor is down when it is.
  assert.match(badge, /state\?\.heartbeat\?\.active \? \(/);
  assert.match(badge, /monitor not started · explicit re-check only/);
  assert.doesNotMatch(
    badge,
    /monitoring live|monitor scheduled|monitoring warming up/i,
    "no progress language the heartbeat does not actually report",
  );
  assert.match(badge, /usePathname/);
  assert.doesNotMatch(badge, /window\.location\.pathname/);
  assert.doesNotMatch(badge, /status:\s*["'](?:approved|dismissed)["']/);
  assert.doesNotMatch(badge, /Animate the approved board/);
  assert.doesNotMatch(
    badge,
    /useEffect\(\(\) => endRef\.current\?\.scrollIntoView/,
    "Chat scroll effect must not return the browser method result as React cleanup",
  );
  assert.match(
    badge,
    /useEffect\(\(\) => \{\s*endRef\.current\?\.scrollIntoView\([^;]+;\s*\}, \[history, thinking, draft\]\)/,
    "Chat keeps auto-scroll inside a block-bodied effect with no cleanup return",
  );

  const heartbeat = source("lib/director/heartbeat.ts");
  assert.doesNotMatch(heartbeat, /\brunAutonomousFixes\b/);
  assert.doesNotMatch(heartbeat, /\bdriveIdentityTraining\b/);
  assert.doesNotMatch(heartbeat, /\bbrainChat\b|\bbrainHealth\b/);
  assert.match(heartbeat, /HEARTBEAT_VERSION/);
  assert.match(heartbeat, /clearTimeout\(g\.__directorHeartbeat\.timer\)/);
  assert.match(heartbeat, /put\.run\("training_auto_drive", "off", at\)/);

  const directorRoute = source("app/api/director/route.ts");
  assert.doesNotMatch(
    directorRoute,
    /ensureDirectorHeartbeat/,
    "polling the Director glass box must not start a durable writer",
  );

  const directorService = source("lib/director/service.ts");
  assert.doesNotMatch(directorService, /\bexecuteFindingAction\b/);
  assert.doesNotMatch(directorService, /\brunAutonomousFixes\b/);
  assert.doesNotMatch(directorService, /\bsetDirectorAutonomy\b/);
  assert.doesNotMatch(directorService, /fetch\([^)]*\/api\/comfy\/render/);
  assert.doesNotMatch(directorService, /checkClipColorStability|checkClipIdentity|checkTrainingReady/);
  assert.doesNotMatch(directorService, /gate never ran|re-run the keyframes-only batch/);
  assert.match(directorService, /DIRECTOR_EVIDENCE_MARKER/);
  assert.match(directorService, /evidence_json LIKE/);
  assert.match(directorService, /currentShotGateVerdict\(shot\) === "pass"/);
  assert.doesNotMatch(
    directorService,
    /FROM telemetry_keyframe_reviews/,
    "Director gate state must not inherit legacy telemetry rows",
  );

  const feedbackRoute = source("app/api/director/feedback/route.ts");
  assert.match(feedbackRoute, /Finding status is validator-owned/);
  assert.doesNotMatch(feedbackRoute, /setLedgerStatus/);

  const projectTranscript = source("lib/projects/director.ts");
  assert.doesNotMatch(projectTranscript, /node:fs|appendFile|data["', ]+director/);
  assert.match(projectTranscript, /writeLedger/);
  assert.match(projectTranscript, /DIRECTOR_EVIDENCE_MARKER/);

  const executeRoute = source("app/api/director/execute/route.ts");
  assert.doesNotMatch(executeRoute, /\bexecuteFindingAction\b/);
  const autonomyRoute = source("app/api/director/autonomy/route.ts");
  assert.doesNotMatch(autonomyRoute, /\bsetDirectorAutonomy\b/);

  // Two assertions here covered the Training page and playground — that neither
  // reconciled running runs, polled training, nor auto-drove the identity driver
  // from the client. The whole training stack was deleted on 2026-08-18, so there
  // is no surface left to hold to that rule.

  const headerChat = source("app/api/director/chat/route.ts");
  // The brain is ALLOWED here — it narrates the flight check and converses. It
  // was never the seam; a chat client cannot change state. What must stay absent
  // is anything that mutates a project or reaches the GPU, so this asserts on
  // those directly instead of on the brain import that used to stand in for them.
  assert.doesNotMatch(headerChat, /REAL ACTIONS|real fixes/i);
  assert.doesNotMatch(headerChat, /fetch\([^)]*\/render-batch/);
  assert.doesNotMatch(
    headerChat,
    /\brenderStage\b|\bupdateShot\b|\bqueuePrompt\b|\bprepareEngine\b|\bclaimLtxSlot\b/,
    "Director chat must not mutate a project or reach the GPU",
  );
  assert.match(headerChat, /ADVISOR ONLY\. No setting was changed and no work was queued/);
  // The anti-invention guardrail must run at RUNTIME, not only live in the
  // prompt. `detectInventions` is unit-tested against the exact hallucinations
  // this model produced and was called by nothing for months; a prompt that says
  // "never invent a setting" is a request, and this is the check.
  assert.match(
    headerChat,
    /detectInventions\(/,
    "Director chat must screen the brain's reply for invented settings before showing it",
  );
  // Evidence before prose, always: the deterministic reply is emitted first, so
  // a reader can compare the narration against the measurement it describes.
  assertOrdered(headerChat, ["const evidenceReply", "await askBrainDirector("], {
    label: "the deterministic flight check must be built before the brain narrates it",
  });

  const batchServer = source("lib/projects/render-batch-server.ts");
  const getBatchBody = batchServer.match(
    /export function getRenderBatch\([^]*?\n\}/,
  )?.[0] ?? "";
  assert.doesNotMatch(getBatchBody, /ensureRenderBatchWorker/);
  assert.match(batchServer, /export function resumeRenderBatch/);

  /*
   * ~45 assertions covering the LoRA training stack stood here: that its run,
   * eval, activate and dataset routes never called their mutators, that DELETE
   * and activation each carried TRAINING_MUTATION_ENABLED before touching a
   * request body, that the inspect-only playground exposed no destructive or
   * weight-flipping control, and that the identity driver never auto-drove.
   *
   * The whole stack was deleted on 2026-08-18 — fenced, unreachable from the nav,
   * six empty tables — so every one of those surfaces is gone rather than merely
   * quiet. It existed to fix motion identity across a WAN chain, and 2.5 has no
   * chain to drift across.
   */
});

test("recovery copy does not promote conditioning routes into identity or quality guarantees", () => {
  /*
   * The `components/ingredients-composer.tsx` guard was retired on 2026-08-23
   * with the component. It asserted the composer never said "Exact face" or
   * "grounds the character's REAL face" - a real guard against overclaiming,
   * with no subject now that the panel is deleted. It sat behind
   * INGREDIENTS_RENDERING_ENABLED, a hardcoded false, so it could not mount.
   *
   * The three guards below are the live half and are unchanged.
   */
  const characters = source("components/character-library.tsx");
  const characterRender = source("app/api/characters/[id]/reference-render/route.ts");

  assert.doesNotMatch(characters, /Identity stays; wardrobe changes/i);
  assert.doesNotMatch(characterRender, /Can't reproduce the uploaded person/i);
  // The `docs/PRD.md` baseline-audit assertion was retired with that document on
  // 2026-08-17. The two README guards moved to tests/readme-claims.test.mjs (2026-12-12),
  // which a public candidate excludes with the development README.
});
