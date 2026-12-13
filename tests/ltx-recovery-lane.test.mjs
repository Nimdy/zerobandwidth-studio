import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import {
  LTX25_GRAPH_CONTRACT,
  decideRecoveryRenderLane,
} from "@/lib/projects/ltx-recovery-lane";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";

test("the sovereign Recipe declares its exact-prompt length boundary", () => {
  assert.equal(
    LTX25_GRAPH_CONTRACT.promptMaxCharacters,
    PROMPT_TEXT_MAX_LENGTH,
  );
});
import { mkProject, mkShot, ref } from "./helpers.mjs";

function readyShot(overrides = {}) {
  return {
    ...mkShot({ keyframe: ref("keyframe.png"), durationSeconds: 5.04 }),
    motionEngine: "ltx",
    ...overrides,
  };
}

test("default resolved-LTX clip renders are forced into the guarded reference lane", () => {
  const shot = readyShot();
  const decision = decideRecoveryRenderLane({
    project: mkProject([shot]),
    shot,
    stage: "clip",
  });

  assert.equal(decision.lane, "ltx-template-reference");
  assert.deepEqual(decision.blockers, []);
  // An unpinned shot now resolves to LTX 2.5, whose notice must NOT claim the 2.3
  // fixed take: on that lane the producer's duration IS submitted, and telling
  // them it was ignored is the exact falsehood this text used to carry.
  assert.match(decision.notice, /LTX 2\.5 renders this take from your settings/);
  assert.doesNotMatch(decision.notice, /not submitted as graph changes/);
  assert.doesNotMatch(decision.notice, /121 frames/);
  // The byte-binding assertions moved to ltx-graph-contract-truth.test.mjs when
  // the 2.3 contract was deleted; the node ids checked here (3059/4979/4978) do
  // not exist in the 2.5 graph.
});

test("unpinned short motion clips also resolve to the guarded LTX lane", () => {
  const shot = readyShot({ motionEngine: null });
  const decision = decideRecoveryRenderLane({
    project: mkProject([shot]),
    shot,
    stage: "clip",
  });

  assert.equal(decision.lane, "ltx-template-reference");
  assert.deepEqual(decision.blockers, []);
});

test("WAN, lip-sync, and keyframe work remain outside the LTX reference lane", () => {
  const wan = readyShot({ motionEngine: "wan" });
  assert.equal(
    decideRecoveryRenderLane({ project: mkProject([wan]), shot: wan, stage: "clip" }).lane,
    undefined,
  );

  const lipsync = readyShot({ method: "lipsync" });
  assert.equal(
    decideRecoveryRenderLane({
      project: mkProject([lipsync]),
      shot: lipsync,
      stage: "clip",
    }).lane,
    undefined,
  );

  const ltx = readyShot();
  assert.equal(
    decideRecoveryRenderLane({ project: mkProject([ltx]), shot: ltx, stage: "keyframe" }).lane,
    undefined,
  );
});

test("the lane admits every control LTX 2.5 declares a slot for", () => {
  // This asserted SEVEN blockers, then an eighth for a portrait canvas. All eight
  // existed because the 2.3 graph had four mutable slots and nowhere to put the
  // value. On 2.5 the negative prompt and geometry are declared slots the lane
  // binds, Continuous Journey is something this lane already executes, and the
  // quality tier selects nothing (there is one graph). The rest only ever fed
  // composeShotPrompt, which the guarded lane never calls.
  const shot = readyShot({
    cameraMove: "dolly-in",
    promptEnhance: true,
    ltxProse: "legacy rewritten prose",
    ltxAudio: "off",
    renderQuality: "high",
    useProjectNegative: false,
    negativeOverride: "custom negative",
  });
  const decision = decideRecoveryRenderLane({
    project: mkProject([shot], { continuity: "journey" }),
    shot,
    stage: "clip",
  });
  assert.equal(decision.lane, "ltx-template-reference");
  assert.deepEqual(decision.blockers, [], "none of these are refusable any more");
});

test("a portrait canvas renders instead of being refused", () => {
  // The old message told the producer to "use WAN" for 9:16 — a paused engine
  // that 409s — so every vertical project was unrenderable with no way out.
  const shot = readyShot({ width: 864, height: 1536 });
  const decision = decideRecoveryRenderLane({
    project: mkProject([shot]),
    shot,
    stage: "clip",
  });
  assert.deepEqual(decision.blockers, []);
  assert.equal(decision.lane, "ltx-template-reference");
});

test("both durable enqueue and final compilation enforce the recovery lane", () => {
  const jobs = fs.readFileSync("lib/projects/render-job-server.ts", "utf8");
  const stage = fs.readFileSync("lib/projects/render-stage-server.ts", "utf8");
  const batch = fs.readFileSync("lib/projects/render-batch-server.ts", "utf8");

  assert.match(jobs, /decideRecoveryRenderLane\(/);
  assert.match(jobs, /lane:\s*recoveryDecision\.lane/);
  /*
   * This asserted `refuseLegacyLtxChain`'s message. Nothing chains now: the chain
   * worker and both WAN templates went in the 2.3 purge (2026-08-18), and the
   * chain-job WRITER was renamed on 2026-08-30 to
   * `insertHistoricalRenderChainJobForTests` rather than being left on the
   * store's public surface able to create a job no worker can run. What replaces
   * the assertion is the stronger fact: this file calls neither name.
   *
   * Both names, deliberately. The old one has to stay banned or a re-introduction
   * under it passes a guard that reads as if it covered the behaviour.
   */
  assert.doesNotMatch(
    jobs.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""),
    /createRenderChainJob\(|insertHistoricalRenderChainJobForTests\(/,
  );
  assert.match(stage, /assertRecoveryRenderLane\(/);
  assert.match(stage, /shot\.boundaryMode === "extend-previous-clip"/);
  assert.match(stage, /extension-capable Workflow Package/);
  assert.match(batch, /enqueueRenderStageJob\(/);
  assert.doesNotMatch(batch, /createRenderStageJob\(/);
});
