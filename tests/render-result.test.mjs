import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRenderStatus, applyTerminalResult, beginStage, adoptKeyframe, canMarkRenderFailed } from "@/lib/projects/render-result";
import { mkShot, ref } from "./helpers.mjs";

const R = ref();
const S = (phase, output = null, error = null) => ({ phase, output, error, queuePosition: -1 });

test("applyRenderStatus: completed keyframe → keyframe_ready + keyframe set", () => {
  const r = applyRenderStatus(
    { ...mkShot({ stage: "keyframe" }), keyframeRunId: "superseded-keyframe-run" },
    S("completed", R),
  );
  assert.equal(r.stage, "keyframe_ready");
  assert.equal(r.status, "completed");
  assert.equal(r.keyframe, R);
  assert.equal(r.keyframeRunId, null);
  assert.equal(r.error, null);
  assert.equal(r.promptId, null);
});

test("applyRenderStatus: verified package keyframe mirrors atomic server adoption", () => {
  const active = {
    ...mkShot({
      stage: "keyframe",
      status: "queued",
      keyframe: ref("old.png"),
      clip: ref("old.mp4"),
      output: ref("old.mp4"),
    }),
    promptId: "run-package-keyframe",
    keyframeRunId: "run-old-keyframe",
    keyframeSource: "handoff",
    clipRunId: "run-old-clip",
    originalClip: ref("original.mp4"),
    originalClipRunId: "run-original-clip",
    takes: [{ clip: ref("past.mp4"), clipRunId: "run-past", createdAt: "now" }],
    qa: { verdict: "pass" },
  };
  const next = applyRenderStatus(active, {
    ...S("completed", R),
    provenance: {
      kind: "workflow-package",
      runId: "run-package-keyframe",
      resourceType: "project-keyframe",
    },
  });
  assert.equal(next.keyframe, R);
  assert.equal(next.keyframeRunId, "run-package-keyframe");
  assert.equal(next.keyframeSource, "generated");
  assert.equal(next.clip, null);
  assert.equal(next.clipRunId, null);
  assert.equal(next.originalClip, null);
  assert.equal(next.originalClipRunId, null);
  assert.deepEqual(next.takes, []);
  assert.equal(next.output, null);
  assert.equal(next.qa, null);
  assert.equal(next.promptId, null);
  assert.equal(next.keyframePromptId, null);
});

test("applyRenderStatus: completed clip → done + clip + output", () => {
  const r = applyRenderStatus(
    mkShot({ stage: "clip", clipRunId: "superseded-run" }),
    S("completed", R),
  );
  assert.equal(r.stage, "done");
  assert.equal(r.clip, R);
  assert.equal(r.clipRunId, null);
  assert.equal(r.output, R);
});

test("applyRenderStatus: failed → failed + fallback error message", () => {
  const r = applyRenderStatus(mkShot({ stage: "clip" }), S("failed", null, null));
  assert.equal(r.stage, "failed");
  assert.equal(r.status, "failed");
  assert.equal(r.error, "Render failed.");
});

test("applyRenderStatus: unchanged status/unknown → SAME ref (skip redundant update)", () => {
  const a = mkShot({ status: "rendering", stage: "keyframe" });
  assert.equal(applyRenderStatus(a, S("rendering")), a);
  assert.equal(applyRenderStatus(a, S("unknown")), a);
  const b = mkShot({ status: "queued", stage: "keyframe" });
  assert.notEqual(applyRenderStatus(b, S("rendering")), b); // status changed → new object
});

test("beginStage: starting a keyframe re-roll invalidates the stale clip", () => {
  // A shot with a finished clip; re-rolling the keyframe must drop the clip/output
  // so the old clip can't stay "ready"/approvable.
  const done = {
    ...mkShot({ stage: "done", status: "completed", keyframe: ref("k.png"), clip: ref("c.mp4"), clipRunId: "run-old", output: ref("c.mp4") }),
    keyframeRunId: "run-keyframe-old",
  };
  const b = beginStage(done, "keyframe");
  assert.equal(b.stage, "keyframe");
  assert.equal(b.status, "queued");
  assert.equal(b.keyframe, null);
  assert.equal(b.keyframeRunId, null, "cleared keyframe bytes cannot retain Run provenance");
  assert.equal(b.clip, null, "stale clip must be cleared");
  assert.equal(b.clipRunId, null, "stale clip provenance must be cleared");
  assert.equal(b.output, null, "stale output must be cleared");
});

test("beginStage: starting a clip keeps the keyframe, drops the stale clip", () => {
  const kf = mkShot({ stage: "keyframe_ready", status: "completed", keyframe: ref("k.png"), clip: ref("old.mp4"), clipRunId: "run-old", output: ref("old.mp4") });
  const b = beginStage(kf, "clip");
  assert.equal(b.stage, "clip");
  assert.equal(b.keyframe, kf.keyframe, "keyframe is preserved");
  assert.equal(b.clip, null);
  assert.equal(b.clipRunId, null);
  assert.equal(b.output, null);
});

test("adoptKeyframe: adopts a picked keyframe + drops the stale clip AND output", () => {
  const done = mkShot({ stage: "done", status: "completed", keyframe: ref("old.png"), clip: ref("c.mp4"), clipRunId: "run-old", output: ref("c.mp4") });
  const k = ref("picked.png");
  const r = adoptKeyframe(done, k, 42);
  assert.equal(r.keyframe, k);
  assert.equal(r.seed, 42);
  assert.equal(r.stage, "keyframe_ready");
  assert.equal(r.status, "completed");
  assert.equal(r.clip, null);
  assert.equal(r.clipRunId, null);
  assert.equal(r.output, null, "output animated from the old keyframe must be cleared");
  // seed optional
  assert.equal(adoptKeyframe(done, k).seed, done.seed);
});

test("canMarkRenderFailed: only for a matching, in-flight prompt", () => {
  assert.equal(canMarkRenderFailed({ promptId: "p1", status: "rendering" }, "p1"), true);
  assert.equal(canMarkRenderFailed({ promptId: "p1", status: "queued" }, "p1"), true);
  assert.equal(canMarkRenderFailed({ promptId: "p1", status: "completed" }, "p1"), false); // terminal
  assert.equal(canMarkRenderFailed({ promptId: "p2", status: "rendering" }, "p1"), false); // superseded
  assert.equal(canMarkRenderFailed({ promptId: null, status: "queued" }, "p1"), false);
});

test("applyTerminalResult: maps pollUntilTerminal results", () => {
  assert.equal(applyTerminalResult(mkShot({ stage: "keyframe" }), { phase: "completed", output: R, error: null }).stage, "keyframe_ready");
  assert.equal(applyTerminalResult(mkShot({ stage: "clip" }), { phase: "failed", output: null, error: "x" }).status, "failed");
  assert.equal(applyTerminalResult(mkShot({ stage: "clip" }), { phase: "timeout", output: null, error: "t" }).status, "failed");
  const s = mkShot({ stage: "clip", status: "queued" });
  assert.equal(applyTerminalResult(s, { phase: "stopped", output: null, error: null }), s); // cancelled → unchanged
});

test("a cancelled render is recorded as stopped, not as a failure", async () => {
  /*
   * A producer who presses Stop, on purpose, used to get
   * "Render failed · <label>: Render stopped." at level `error` in their
   * Activity log -- a red failure for the thing they just asked for, and the
   * only acknowledgement the card gave them.
   *
   * `ShotStatus` has no non-failed terminal state, so the PHASE stays `failed`;
   * this branches the wording, which is the part a producer reads. Promoting
   * "stopped" to a real ShotStatus is a stored-schema change and is not done
   * here.
   */
  const { renderTerminalActivity } = await import("@/lib/projects/render-result");

  const stopped = renderTerminalActivity("1a Close", "Render stopped.");
  assert.equal(stopped.text, "Render stopped · 1a Close");
  assert.equal(stopped.level, "warn");
  assert.doesNotMatch(stopped.text, /failed/i, "a deliberate stop is not a failure");

  const failed = renderTerminalActivity("1a Close", "KSampler (#3): Allocation on device");
  assert.equal(failed.level, "error");
  assert.match(failed.text, /^Render failed · 1a Close: KSampler/);

  // An empty error is still a failure, and still says so.
  assert.equal(renderTerminalActivity("1a Close", "   ").level, "error");
  assert.match(renderTerminalActivity("1a Close", "   ").text, /Render failed/);
});
