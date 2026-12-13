/**
 * THE MODEL PICKER MUST NOT PROMISE WHAT THE RENDER WILL NOT DELIVER (2026-09-23).
 *
 * The shot panel's "Model that draws the still" selector is a choice about the
 * next render. `stillEngine` is written into the version-2 ARTIST source
 * snapshot and read back by `projectKeyframeArtistPackageFor`; the conditioned
 * and plain snapshots carry no `engine` key at all. `admitBatchKeyframe` picked
 * between those three lanes and never consulted the field on any branch.
 *
 * MEASURED, from the receipts, on the nineteen rendered keyframes of "Reality
 * Bends — the film" (project 530ee02d): all thirty-seven Shots stored
 * `stillEngine: "flux2-klein-base"` and the panel displayed "FLUX.2 klein base
 * 4B" for every one of them. Fourteen Runs recorded `z-image-turbo` and five
 * recorded `qwen-image-edit-2511-project-keyframe`. klein drew NONE of them.
 *
 * Two independent holes, so two independent guards, and this file proves both:
 *
 *   1. The batch must REFUSE a Shot whose chosen model the lane cannot carry,
 *      rather than substituting another model in silence.
 *   2. A package scoped off this machine in `workflow-hosts.json` must be
 *      unable to RUN here, not merely absent from one picker's offer. The
 *      scoping was enforced only by features that asked for it by engine name,
 *      and the conditioned keyframe lane names no engine, so Qwen reached the
 *      Spark after the owner's instruction to remove it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const { batchKeyframeStillEngineRefusal } = await import("@/lib/projects/render-batch-server");
const { workflowPackagesHostRefusal, workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");
const { shotStillActions } = await import("@/lib/projects/render-queue-order");

const DIRECTION = { version: 1, instruction: "the artist's words", inputs: [] };

test("a chosen still model with no accepted direction refuses instead of drawing on another model", () => {
  const refusal = batchKeyframeStillEngineRefusal({
    stillEngine: "flux2-klein-base",
    stillDirection: null,
  });
  assert.ok(refusal, "a Shot promising klein with nothing to carry it must refuse");
  /* The refusal names the model the artist chose, so the message answers the
   * question a producer actually has -- "why did my klein shot not render?" --
   * rather than reporting a lane they have never heard of. */
  assert.match(refusal, /FLUX\.2 klein base 4B/);
  /* And it names the way out. A blocker a producer cannot act on is worse than
   * none (the same rule the conditioned/plain blocker choice below follows). */
  assert.match(refusal, /accept the still direction/i);
});

test("the artist lane is untouched: an accepted direction carries the engine itself", () => {
  assert.equal(
    batchKeyframeStillEngineRefusal({
      stillEngine: "flux2-klein-base",
      stillDirection: DIRECTION,
    }),
    null,
  );
});

test("a Shot with no chosen model still falls to the historical lanes", () => {
  /* Null is the default on every machine without klein's weights and the only
   * correct answer there. Guarding it would newly refuse every 5090 Shot. */
  for (const stillEngine of [null, undefined]) {
    assert.equal(batchKeyframeStillEngineRefusal({ stillEngine, stillDirection: null }), null);
  }
});

test("every Qwen keyframe package is refused on the DGX Spark by declaration", () => {
  /* The owner's instruction, 2026-09-23: "remove all qwen from dgx pipelines".
   * Asserted against the declaration rather than against prose in a doc -- a
   * test that asserts a sentence locks in whichever answer was true the day it
   * was typed. */
  for (const packageId of [
    "qwen-image-edit-2511-project-keyframe",
    "qwen-image-edit-2511-project-keyframe-two-reference",
  ]) {
    assert.equal(
      workflowPackageRunsOn(packageId, "dgx-spark"),
      false,
      `${packageId} must not run on the Spark`,
    );
    assert.ok(workflowPackagesHostRefusal(packageId, [packageId], "dgx-spark"));
  }
});

test("the worker's shared door refuses an off-host package by the id it is about to submit", async () => {
  /*
   * A SOURCE READ, DELIBERATELY, and for the same reason
   * `unattended-still-instruction-names-no-images` reads its server: the defect
   * is WHICH value the gate is handed. A behavioural test that drove a job
   * through this door would pass just as happily against
   * `stillEngineHardwareRefusal(payload.resource.sourceSnapshot.engine, ...)`,
   * which is the code that was already there and which returned null for every
   * conditioned payload because that snapshot has no `engine` key -- an
   * `undefined` engine is not an unknown engine, it is no question asked.
   *
   * So this asserts the gate reads `payload.package.artifactId`: the package
   * actually about to be submitted, which every lane has and no lane can omit.
   */
  const source = await readFile(
    new URL("../lib/projects/workflow-package-job-server.ts", import.meta.url),
    "utf8",
  );
  const gate = source.indexOf("workflowPackagesHostRefusal(");
  assert.notEqual(gate, -1, "the shared worker door must ask the host declaration");
  const call = source.slice(gate, gate + 240);
  assert.match(
    call,
    /payload\.package\.artifactId/,
    "the gate must read the package being submitted, not an engine field a lane may not carry",
  );
  /* Before engine preparation, so a refusal costs no VRAM and no model load. */
  assert.ok(
    gate < source.indexOf("resourceAdapter.enginePreparation("),
    "the host gate must run before engine preparation",
  );
});

test("the three lane-named still buttons are unreachable: only the artist lane is ever offered", () => {
  /*
   * `components/shot-card.tsx` still ships three buttons whose copy names three
   * different models -- "Run conditioned Qwen candidate", "Generate through the
   * exact five-slot sovereign Z-Image package", "Make still from this sketch"
   * (and a title claiming the plain lane "reads no reference image, so it will
   * NOT render the cast character"). All four keyframe render routes admit
   * `admitProjectKeyframeArtistWorkflowPackage`; three are headed "Compatibility
   * URL". So every one of those sentences is false about what would run.
   *
   * They are gated on `stillActions.find(a => a.lane === "keyframe-<kind>")`,
   * and `shotStillActions` returns at most ONE action whose lane is always
   * `keyframe-artist`. The buttons therefore never render, which is why an
   * artist has not seen the false copy -- and exactly why it survived.
   *
   * This pins the reachability rather than the copy. If a change ever makes
   * `shotStillActions` offer one of those lanes again, this fails and the copy
   * has to be made true in the same commit.
   */
  for (const stillDirection of [null, { version: 1, exactInstruction: "words", inputs: [], revision: "r", acceptedAt: "2026-09-23T00:00:00.000Z", treatment: { mode: "custom", text: "" }, compositionText: "", subjectText: "" }]) {
    const actions = shotStillActions({ shots: [] }, { id: "s", stillDirection });
    assert.ok(actions.length <= 1, "at most one still action is ever offered");
    for (const action of actions) {
      assert.equal(action.lane, "keyframe-artist", "the only offered lane is the artist lane");
    }
  }
});
