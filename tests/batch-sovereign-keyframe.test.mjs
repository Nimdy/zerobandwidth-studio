import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}
const read = async (p) => fs.readFile(new URL(`../${p}`, import.meta.url), "utf8");

/*
 * THE BATCH FENCE WAS STRUCTURAL, NOT A POLICY CHOICE.
 *
 * `PUBLIC_ALPHA_RENDER_BATCH_ENABLED` says a parent batch "cannot truthfully
 * promise sovereign child Runs or complete receipts yet". That was exactly
 * right: the batch enqueued keyframes through `enqueueRenderStageJob`, which
 * refuses `stage === "keyframe"` outright while `UNPACKAGED_GENERATION_ENABLED`
 * is false. Flipping the batch flag alone would have produced a batch that 409'd
 * on every shot.
 *
 * The keyframe stage now takes the same sovereign Workflow Package lane the Shot
 * panel uses, so the stated condition is satisfied by construction.
 */
test("the batch admits keyframes through the sovereign lane, never the fenced one", async () => {
  const batch = stripComments(await read("lib/projects/render-batch-server.ts"));
  assert.match(batch, /if \(stage === "keyframe"\) \{\s*promptId = await admitBatchKeyframe/);
  assert.match(batch, /admitProjectKeyframeConditionedWorkflowPackage\(/);
  assert.match(batch, /admitProjectKeyframeWorkflowPackage\(/);

  // The clip stage deliberately still uses enqueueRenderStageJob: it is unfenced
  // because `decideRecoveryRenderLane` converges it onto the guarded reference
  // lane, which `isReferenceRenderJob` exempts from the pause.
  assert.match(batch, /enqueueRenderStageJob\(\{/);
});

test("lane choice matches the Shot panel's, and an ineligible shot fails alone", async () => {
  const batch = stripComments(await read("lib/projects/render-batch-server.ts"));
  // Same two policies the panel consults, so batch and panel cannot disagree
  // about which Recipe a Shot belongs to.
  assert.match(batch, /projectKeyframeConditionedEligibility\(project, shot\)/);
  assert.match(batch, /projectKeyframePlainEligibility\(project, shot\)/);
  // A shot neither lane accepts throws with the blocker text, inside the
  // per-shot try -- one bad shot must never kill the batch.
  assert.match(batch, /No keyframe Recipe will admit this Shot/);
});

test("a batch-admitted Run is owned by its parent, and an unparented one is not", async () => {
  /*
   * `batchOwnsRenderJob` is what stops a batch adopting a producer's manual
   * render. Widening it to `workflow-package` must not widen THAT: the parent,
   * shot and stage checks all still apply.
   */
  const batch = stripComments(await read("lib/projects/render-batch-server.ts"));
  const start = batch.indexOf("export function batchOwnsRenderJob");
  const body = batch.slice(start, start + 700);
  assert.match(body, /job\.kind === "workflow-package"/);
  assert.match(body, /job\.parentId === batchId/);
  assert.match(body, /job\.shotId === shotId/);
  assert.match(body, /job\.stage === stage/);

  // And the parent actually reaches the ledger, or every batch keyframe would be
  // disowned on its first poll.
  for (const f of [
    "lib/projects/project-keyframe-workflow-package-server.ts",
    "lib/projects/project-keyframe-conditioned-workflow-package-server.ts",
  ]) {
    const src = stripComments(await read(f));
    assert.match(src, /readonly parentId\?: string;/, `${f} must accept a parent`);
    assert.match(src, /\.\.\.\(input\.parentId \? \{ parentId: input\.parentId \} : \{\}\)/, `${f} must pass it`);
  }
});

/*
 * A BATCH MAY RETRY ITS OWN WORK AND MUST NOT OVERWRITE ANYONE ELSE'S.
 *
 * The batch skips the keyframe stage for a Shot that already has one, but the
 * QA gate ran unconditionally -- so a second batch pass could score a producer's
 * approved keyframe with a heuristic and re-roll it away. The retake writes
 * `keyframe: null` BEFORE the replacement exists, and an adopted conditioned
 * keyframe carries a receipt binding a rendered replacement cannot inherit.
 */
test("the QA gate may only re-roll a keyframe the batch itself rendered", async () => {
  const batch = stripComments(await read("lib/projects/render-batch-server.ts"));

  // The flag is set ONLY where the batch actually renders, and is what the gate
  // is told -- not a constant, and not recomputed from Shot state that the
  // render itself has already changed by then. The condition is
  // `batchShotNeedsStill` since 2026-09-25: no still, or a landing's still
  // whose opening was redrawn since (§8bw); its two cases are held by
  // `director-derived-landing-still.test.mjs`.
  assert.match(
    batch,
    /let keyframeRenderedThisPass = false;\s*if \(state\.mode !== "finalize-high" && batchShotNeedsStill\(project, shot\)\) \{\s*keyframeRenderedThisPass = true;/,
    "the batch must record that IT rendered the keyframe, at the point it decides to",
  );
  /* The loop calls the gate through its dependency seam (`RenderBatchDependencies`), whose production default IS this gate. */
  assert.match(
    batch,
    /deps\.gateKeyframe\(batchId, shotId, keyframeRenderedThisPass\)/,
    "the gate must be told whether this pass produced the keyframe",
  );
  assert.match(batch, /gateKeyframe: gateKeyframeWithRetakes,/, "the batch's own gate is the default the loop calls");

  const body = batch.slice(batch.indexOf("async function gateKeyframeWithRetakes"));
  const guard = body.indexOf("if (!mayRetake)");
  const blanks = body.indexOf("keyframe: null");
  assert.ok(guard > 0, "the gate must refuse to retake a keyframe it did not render");
  assert.ok(blanks > 0, "the retake still blanks the keyframe -- this test guards the ORDER");
  assert.ok(
    guard < blanks,
    "the refusal must come BEFORE the patch that blanks the Shot's keyframe, or the guard protects nothing",
  );
});

/*
 * A Shot stored against a deleted engine is refused at CLIP admission, which is
 * correct and stays. The batch just reached that refusal after paying for a
 * keyframe.
 */
test("a dead-engine Shot is refused before the batch spends a keyframe on it", async () => {
  const batch = stripComments(await read("lib/projects/render-batch-server.ts"));
  const refusal = batch.indexOf("const deadEngine = deadEngineRefusal(shot);");
  const keyframe = batch.indexOf('runStage(batchId, shotId, "keyframe")');
  assert.ok(refusal > 0, "the batch must pre-flight the same condition clip admission enforces");
  assert.ok(keyframe > 0);
  assert.ok(refusal < keyframe, "the refusal must precede the keyframe render, or it saves nothing");

  // It reads the fence rather than hard-coding the answer, so re-enabling legacy
  // motion re-enables the batch path too.
  assert.match(batch, /if \(PUBLIC_ALPHA_LEGACY_MOTION_ENABLED\) return null;/);
  assert.match(batch, /shot\.method === "lipsync"/);
  assert.match(batch, /resolveMotionEngine\(shot\.motionEngine, shot\.durationSeconds\) !== "ltx"/);
});
