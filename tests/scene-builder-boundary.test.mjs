import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/*
 * Strip comments before matching source text. AGENTS.md rule 8: five guards on
 * this project have flagged their own prose. This file learned it the hard way
 * -- it asserted `gpuBusy()` was present in the VLM service, and when that call
 * was deleted on 2026-08-25 the sentence explaining the deletion still matched.
 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

const component = readFileSync(
  new URL("../components/scene-builder.tsx", import.meta.url),
  "utf8",
);
const files = readFileSync(
  new URL("../lib/projects/scene-builder-files.ts", import.meta.url),
  "utf8",
);
const studioRoute = readFileSync(
  new URL("../app/api/projects/[projectId]/scene-builder/studio/route.ts", import.meta.url),
  "utf8",
);
const analysisWorker = readFileSync(
  new URL("../lib/projects/scene-builder-analysis-worker.ts", import.meta.url),
  "utf8",
);
const analysisProgressRoute = readFileSync(
  new URL("../app/api/projects/[projectId]/scene-builder/studio/analysis/[batchId]/route.ts", import.meta.url),
  "utf8",
);
const shotPlanRoute = readFileSync(
  new URL("../app/api/projects/[projectId]/scene-builder/studio/[sessionId]/shot-plan/route.ts", import.meta.url),
  "utf8",
);
const shotPlanWorker = readFileSync(
  new URL("../lib/projects/scene-builder-shot-plan-worker.ts", import.meta.url),
  "utf8",
);
const shotPlanReconcile = readFileSync(
  new URL("../lib/projects/scene-builder-shot-plan-reconcile.ts", import.meta.url),
  "utf8",
);
const projectRoute = readFileSync(
  new URL("../app/api/projects/[projectId]/route.ts", import.meta.url),
  "utf8",
);
const projectPage = readFileSync(
  new URL("../app/projects/[projectId]/page.tsx", import.meta.url),
  "utf8",
);
const proofRoute = readFileSync(
  new URL("../app/api/projects/[projectId]/scene-builder/studio/[sessionId]/style-proof/runs/route.ts", import.meta.url),
  "utf8",
);
const proofServer = readFileSync(
  new URL("../lib/projects/scene-builder-style-proof-server.ts", import.meta.url),
  "utf8",
);
const proofContract = readFileSync(
  new URL("../lib/projects/scene-builder-style-proof-contract.ts", import.meta.url),
  "utf8",
);
const anchorRoute = readFileSync(
  new URL("../app/api/projects/[projectId]/scene-builder/studio/[sessionId]/style-anchor/route.ts", import.meta.url),
  "utf8",
);
const vision = readFileSync(
  new URL("../lib/projects/scene-builder-vision.ts", import.meta.url),
  "utf8",
);

test("Scene Builder analysis stays planning-only and outside ComfyUI storage", () => {
  assert.match(files, /data["']?,?\s*["']scene-builder|"scene-builder"/);
  assert.match(files, /saveSceneBuilderAnalysisDiagnostic/);
  assert.match(files, /scene-builder-diagnostics/);
  assert.doesNotMatch(files, /ComfyUI|refToPath|COMFY_URL/);
});

test("Reference Pack analysis is durable worker-owned; semantic Shot planning remains configuration-only", () => {
  assert.match(studioRoute, /createSceneBuilderAnalysisJob/);
  assert.match(studioRoute, /ensureGpuJobWorker/);
  assert.doesNotMatch(studioRoute, /inspectSceneBuilderSourceArt|inspectSceneBuilderTimingSource|synthesizeSceneBuilderArtDirection/);
  assert.match(analysisWorker, /inspectSceneBuilderSourceArt/);
  assert.match(analysisWorker, /inspectSceneBuilderTimingSource/);
  assert.match(analysisWorker, /synthesizeSceneBuilderArtDirection/);
  assert.match(analysisWorker, /commitSceneBuilderStudioSession/);
  assert.doesNotMatch(studioRoute, /inspectSceneBuilderReferencePack/);
  assert.match(shotPlanRoute, /createSceneBuilderShotPlanJob/);
  assert.match(shotPlanRoute, /ensureGpuJobWorker/);
  assert.doesNotMatch(shotPlanRoute, /planSceneBuilderShotSemantics|commitSceneBuilderShotPlan/);
  assert.match(shotPlanWorker, /planSceneBuilderShotSemantics/);
  assert.match(shotPlanWorker, /commitSceneBuilderShotPlan/);
  assert.match(shotPlanWorker, /heartbeatJob/);
  assert.match(shotPlanWorker, /ownsActiveJobLease/);
  assert.match(shotPlanWorker, /stopRequested/);
  assert.match(shotPlanWorker, /signal:\s*abort\.signal/);
  for (const source of [analysisWorker, studioRoute, shotPlanRoute, shotPlanWorker]) {
    assert.doesNotMatch(source, /prepareEngine|queuePrompt|startRenderBatch|renderProjectKeyframe/);
  }
});

test("semantic Shot planning checkpoints every Scene and the UI reconciles durable progress", () => {
  assert.match(shotPlanRoute, /startSceneBuilderShotPlanning/);
  assert.match(shotPlanWorker, /updateSceneBuilderShotPlanning/);
  assert.match(shotPlanWorker, /onProgress/);
  assert.match(shotPlanWorker, /phase:\s*"assembling-plan"/);
  assert.match(shotPlanReconcile, /activeSceneBuilderShotPlanJob/);
  assert.match(shotPlanReconcile, /orphaned outside the durable job ledger/);
  assert.match(shotPlanReconcile, /logActivity/);
  assert.match(shotPlanReconcile, /shot-plan\.orphan-reconciled/);
  assert.match(projectRoute, /reconcileSceneBuilderShotPlanning/);
  assert.match(projectPage, /reconcileSceneBuilderShotPlanning/);
  assert.match(component, /fetchProject/);
  assert.match(component, /Planning Scene .* of/);
  assert.match(component, /Scenes checkpointed/);
  assert.match(component, /Shot descriptions drafted/);
  assert.match(component, /sceneCheckpoints/);
  assert.match(component, /checkpoint\.shotSlots/);
  assert.match(component, /Plan all Scenes/);
  assert.match(component, /Plan first batch/);
  assert.match(component, /Plan one Scene/);
  assert.match(component, /useState<ShotPlanningMode>\("scene"\)/);
  assert.match(shotPlanRoute, /scopedScenes/);
  assert.match(shotPlanRoute, /sceneIds: planningScope\.sceneIds/);
  assert.match(shotPlanWorker, /expectedSceneIds/);
  assert.match(shotPlanWorker, /scopedSlots/);
  assert.match(shotPlanWorker, /parseSceneBuilderShotSemantics\(\{\s*raw:\s*semantics,\s*slots:\s*scopedSlots,/s);
  assert.match(vision, /SHOT_PLANNING_SLOT_BATCH_SIZE = 4/);
  assert.match(vision, /chunkShotSlots/);
  assert.match(vision, /exactSlots:\s*slotGroup/);
  assert.match(vision, /continuityIn states what the Shot inherits/);
  assert.match(vision, /openingState states only the exact visible first frame/);
  assert.match(vision, /alreadyPlannedShotsInThisScene/);
  assert.match(component, /Continuity in/);
  assert.match(component, /Opening keyframe state/);
  assert.match(component, /Continuity out/);
  assert.match(component, /durable worker keeps the Run/);
  assert.match(component, /Cancel requests a real stop/);
  assert.match(component, /it is safe to retry after the VLM is idle/);
  assert.match(component, /Style proofs are calibration images, not storyboard renders/);
  assert.match(vision, /SHOT_PLANNING_SCENE_TIMEOUT_MS = 10 \* 60_000/);
  assert.match(vision, /did not checkpoint within ten minutes/);
});

test("reviewed Shot timing is formatted explicitly instead of leaking floating-point residue", () => {
  assert.match(component, /formatShotDuration\(item\.start, item\.end\)/);
  assert.match(component, /formatShotClock\(item\.start\)/);
  assert.doesNotMatch(component, /\{item\.end - item\.start\}s/);
});

test("Reference Pack vision is separated into source evidence, timing OCR, and text-only synthesis", () => {
  assert.match(vision, /export async function inspectSceneBuilderSourceArt/);
  assert.match(vision, /export async function inspectSceneBuilderTimingSource/);
  assert.match(vision, /export async function synthesizeSceneBuilderArtDirection/);
  assert.match(vision, /localTextCompletion/);
  assert.match(vision, /ART_DIRECTION_SYNTHESIS_TIMEOUT_MS = 360_000/);
  assert.match(vision, /timeoutMs: ART_DIRECTION_SYNTHESIS_TIMEOUT_MS/);
  assert.match(vision, /Art-direction synthesis did not finish within six minutes/);
  assert.match(vision, /visual-style-reference and series-style-bible sources own global rendering grammar/);
  assert.match(vision, /prefer traits repeated across panels over one-off story content/);
  assert.doesNotMatch(vision, /inspectSceneBuilderReferencePack|referencePackSystemPrompt/);
});

test("Reference Pack UI requires producer source roles instead of silently assigning a timing authority", () => {
  assert.match(component, /Choose source role/);
  assert.doesNotMatch(component, /index === 0\s*\?\s*"scene-board"/);
  assert.doesNotMatch(component, /index === 0\s*\?\s*"project-storyboard"/);
});

test("Reference Pack analysis exposes real phase checkpoints without exposing private model output", () => {
  assert.match(analysisProgressRoute, /readSceneBuilderAnalysisDiagnostic/);
  assert.match(analysisProgressRoute, /Cache-Control.*no-store/s);
  assert.doesNotMatch(analysisProgressRoute, /phase\.raw|raw:/);
  assert.match(component, /getSceneBuilderAnalysisProgress/);
  assert.match(component, /Model worker active/);
  assert.match(component, /responseSha256\.slice\(0, 12\)/);
  assert.match(component, /orchestrated analysis ledger keeps real checkpoints/);
});

test("Reference Pack analysis exposes readiness and one cancellable orchestrated ledger", () => {
  assert.match(studioRoute, /sceneBuilderVisionAvailable/);
  assert.match(studioRoute, /sceneBuilderVlmHostMemory/);
  assert.match(analysisWorker, /ensureSceneBuilderVlmReady/);
  assert.match(studioRoute, /createSceneBuilderAnalysisJob/);
  assert.match(studioRoute, /ensureGpuJobWorker/);
  assert.match(analysisWorker, /signal: abort\.signal/);
  assert.match(analysisProgressRoute, /export async function DELETE/);
  assert.match(analysisProgressRoute, /requestStopJob/);
  assert.match(component, /VLM · ready/);
  assert.match(component, /Prepare VLM \+ analyze/);
  assert.doesNotMatch(component, /vlm-server\.sh|npm run dev/);
  assert.match(component, /Cancel analysis/);
  const getHandler = analysisProgressRoute.slice(
    analysisProgressRoute.indexOf("export async function GET"),
    analysisProgressRoute.indexOf("export async function DELETE"),
  );
  assert.match(getHandler, /reconcileOrphanedAnalysis/);
  assert.doesNotMatch(getHandler, /cancelSceneBuilderAnalysisTask|requestStopJob|saveSceneBuilderAnalysisDiagnostic/);
});

test("Scene Builder VLM dependencies are prepared through the System service manager only after explicit actions", () => {
  const vlmService = readFileSync(
    new URL("../lib/projects/scene-builder-vlm-service.ts", import.meta.url),
    "utf8",
  );
  const vlmCode = stripComments(vlmService);
  assert.match(vlmCode, /controlService\("vlm", "start"\)/);
  assert.match(vlmCode, /vlm-host-memory-low/);
  assert.match(vlmCode, /sceneBuilderVlmHostMemory/);
  /*
   * CONTENTION IS NOT DECIDED HERE ANY MORE (2026-08-25).
   *
   * This used to require `gpuBusy()` and the `vlm-blocked-by-heavy-work` code.
   * That predicate turned contention into a 409 inside an already-queued job,
   * which is the failure the owner reported: it "should have gone to the queue".
   * It was also racy by construction, and its query did not even cover these
   * jobs' kinds, so the VLM pass ran holding nothing.
   *
   * Asserting the ABSENCE would be the weak form (rule 8 again). Assert instead
   * what MUST be present: both workers reserve and hold the real slot.
   */
  assert.doesNotMatch(vlmCode, /gpuBusy/);
  assert.match(analysisWorker, /ensureSceneBuilderVlmReady\("Reference Pack analysis"\)/);
  assert.match(shotPlanWorker, /ensureSceneBuilderVlmReady\("semantic Shot planning"\)/);
  for (const worker of [analysisWorker, shotPlanWorker]) {
    const code = stripComments(worker);
    assert.match(code, /awaitSceneBuilderHeavySlot\(\{/);
    assert.match(code, /startHeavyGpuLeaseHeartbeat\(heavySlot\)/);
    assert.match(code, /heavySlot\?\.release\(\)/);
  }
  assert.doesNotMatch(shotPlanRoute, /ensureSceneBuilderVlmReady/);
  const getHandler = studioRoute.slice(
    studioRoute.indexOf("export async function GET"),
    studioRoute.indexOf("/** Admit a producer-declared"),
  );
  assert.doesNotMatch(getHandler, /ensureSceneBuilderVlmReady|controlService/);
});

test("Reference Pack analysis is an explicitly cancellable worker-owned ledger", () => {
  assert.match(studioRoute, /createSceneBuilderAnalysisJob/);
  assert.match(studioRoute, /saveSceneBuilderSource/);
  assert.match(studioRoute, /queued for model orchestration/);
  assert.match(analysisWorker, /currentWorkerGeneration/);
  assert.match(analysisWorker, /heartbeatJob/);
  assert.match(analysisWorker, /ownsActiveJobLease/);
  assert.match(analysisWorker, /signal: abort\.signal/);
  assert.match(analysisProgressRoute, /export async function DELETE/);
  assert.match(analysisProgressRoute, /requestStopJob\(job\.id\)/);
  assert.match(component, /cancelSceneBuilderAnalysis/);
  assert.match(component, /Cancel analysis/);
  assert.match(component, /Safe to close this panel/);
  assert.match(component, /reviewed project state unchanged/);
});

test("a stored Reference Pack can be expanded from preserved source bytes", () => {
  assert.match(studioRoute, /baseSessionId/);
  assert.match(studioRoute, /readSceneBuilderSource/);
  assert.match(studioRoute, /failed byte-identity verification/);
  assert.match(studioRoute, /The expanded Production Bible cannot exceed/);
  assert.match(component, /Add to current pack/);
  assert.match(component, /Master styling authority is missing/);
  assert.match(component, /Analyze expanded Bible/);
});

test("whole-project Production Bible analysis requires explicit timing and style authorities", () => {
  assert.match(studioRoute, /Project storyboard \/ timing board/);
  assert.match(studioRoute, /series-style-bible/);
  assert.match(studioRoute, /whole-project Production Bible requires one Series style bible source before analysis/i);
  assert.match(component, /canAnalyzeSources/);
  assert.match(component, /validTimingAuthority/);
  assert.match(component, /hasRequiredProductionBible/);
  assert.match(component, /setSources\(\(current\) =>/);
  assert.match(component, /Add more source images/);
  assert.match(component, /Add exactly one Project storyboard \/ timing board/);
  assert.match(component, /analysisRunning/);
  assert.match(component, /ledgerSourceRoles/);
  assert.match(component, /Master styling authority is missing/);
  assert.match(component, /function removeSource/);
  assert.match(component, /Production Bible analysis also requires one Series style bible source/);
  assert.match(component, /AI Scene Builder · Production Bible to reviewed Shots/);
});

test("the sole Scene Builder GPU action admits a durable serial Style Proof comparison batch", () => {
  assert.match(proofRoute, /admitSceneBuilderStyleProofSet/);
  assert.doesNotMatch(proofRoute, /prepareEngine|queuePrompt|fetch\([^)]*8188|COMFY_URL/);
  assert.match(proofServer, /session\.styleConcepts\.map/);
  assert.match(proofServer, /const seed = randomSeed\(\)/);
  assert.match(proofServer, /createSceneBuilderStyleProofPayload\(\{ source, runId, proofSetId, seed \}\)/);
  assert.match(proofServer, /ensureGpuJobWorker/);
  assert.match(proofServer, /stageWorkflowPackageRunInput/);
  assert.match(proofServer, /registerWorkflowPackageRunInputInCurrentTransaction/);
  assert.match(proofContract, /QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID/);
  assert.match(proofContract, /engine: "qwen-image-edit"/);
  assert.match(proofContract, /Image 1 as the sole visual authority/);
  assert.doesNotMatch(proofServer, /Promise\.all\([^;]*compileWorkflowPackage/s);
});

test("Style Proof rendering requires an explicit CPU-only reviewed source anchor", () => {
  assert.match(anchorRoute, /selectSceneBuilderStudioStyleAnchor/);
  assert.doesNotMatch(anchorRoute, /prepareEngine|queuePrompt|ensureGpuJobWorker|ComfyUI/);
  assert.match(component, /Use as visual anchor/);
  assert.match(component, /Select one uploaded source as the visual style anchor before any GPU proof can be queued/);
  assert.match(component, /fixed Qwen Recipe conditions every concept on the exact reviewed visual anchor/);
});

test("Scene Builder presents explicit but fail-closed batch controls", () => {
  assert.match(component, />Build all keyframes</);
  assert.match(component, />Build all animations</);
  assert.match(component, />Do it all</);
  assert.match(component, /disabled title=\{PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE\}/);
  assert.match(component, /Nothing generates until you explicitly request the visual comparison or use per-Shot render controls/);
  assert.match(component, /Replace one Scene/);
  assert.match(component, /Use this visual direction/);
  assert.match(component, /Generate .* visual proofs/);
  assert.match(component, /Adopt .* draft Shots/);
});

test("LTX shot configuration exposes declared services separately from candidate capabilities", () => {
  const ltxConfig = readFileSync(
    new URL("../lib/projects/ltx-shot-configuration.ts", import.meta.url),
    "utf8",
  );
  const ltxPanel = readFileSync(
    new URL("../components/ltx-shot-configuration.tsx", import.meta.url),
    "utf8",
  );
  /*
   * There was a second audit here, `LTX_23_SHOT_CAPABILITY_AUDIT`, and this
   * asserted both existed — "a single shared list is how the panel came to
   * describe a 2.3 graph under a 2.5 render". That risk is gone the honest way:
   * 2.3 is deleted, its audit named a package `isLtxPackageId` never accepted,
   * and one of its rows advertised "<=5.04s semantic Shot splitting" to the
   * producer. One lane, one audit.
   */
  assert.doesNotMatch(ltxConfig.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""), /LTX_23_SHOT_CAPABILITY_AUDIT/);
  assert.match(ltxConfig, /LTX_25_SHOT_CAPABILITY_AUDIT/);
  assert.match(ltxConfig, /v2v-union-control/);
  assert.match(ltxConfig, /reference-only/);
  // Both phrasings below came from the surviving 2.5 audit; the assertions used
  // to read the 2.3 audit's wording for the same two rows.
  assert.match(ltxConfig, /declares no source-video, depth, pose or edge slot/);
  assert.match(ltxConfig, /a storytelling decision rather than a workaround for a fixed take length/);
  // The heading names the package being described rather than hardcoding 2.3.
  assert.match(ltxPanel, /\{packageLabel\} capability audit/);
  assert.doesNotMatch(ltxPanel, /LTX 2\.3 capability audit/);
  assert.match(ltxPanel, /declared here vs supported elsewhere/);
});

test("Scene Builder restarts durable proof polling when a new comparison set is admitted", () => {
  assert.match(
    component,
    /\}, \[activeSession\?\.id, open, project\.id, proofSet\?\.proofSetId\]\);/,
  );
});

test("Style Proof comparison uses one compact four-up row and the Canvas inspection UX", () => {
  assert.match(component, /sm:grid-cols-2 xl:grid-cols-4/);
  assert.match(component, /setOpenProofConceptId\(concept\.id\)/);
  assert.match(component, /function StyleProofDetail/);
  assert.match(component, /<Portal>/);
  assert.match(component, /role="dialog"[\s\S]*max-h-full w-full max-w-5xl[\s\S]*max-h-\[78vh\] max-w-full[\s\S]*object-contain/);
  assert.match(component, /ArrowLeft/);
  assert.match(component, /ArrowRight/);
  assert.doesNotMatch(component, /href=\{option\.candidate\.href\} target="_blank"/);
});
