import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

// Current still authoring executes only in ShotCreativeEditor; its reviewed
// submitter is tested there. Keep historical API/read-only review boundaries.
test("the browser API submits no prompt, graph, model, or source selector", async () => {
  const source = await fs.readFile(
    new URL("../lib/api-client.ts", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("export async function renderProjectKeyframeConditioned");
  const end = source.indexOf("export async function getProjectKeyframeWorkflowPackage", start);
  const conditioned = source.slice(start, end);
  assert.match(conditioned, /keyframe\/render\/conditioned/);
  assert.match(conditioned, /body: "\{\}"/);
  assert.doesNotMatch(conditioned, /prompt:/);
  assert.doesNotMatch(conditioned, /referenceImage/);
  assert.doesNotMatch(conditioned, /modelManifest/);
});

test("the conditioned admission seam cannot reach legacy prompt, builder, or direct queue helpers", async () => {
  const paths = [
    "../lib/projects/project-keyframe-conditioned-policy.ts",
    "../lib/projects/project-keyframe-conditioned-workflow-package-contract.ts",
    "../lib/projects/project-keyframe-artist-workflow-package-server.ts",
    "../lib/projects/project-keyframe-conditioned-workflow-package-server.ts",
    "../lib/projects/project-keyframe-conditioned-workflow-package-snapshot.ts",
  ];
  const source = (
    await Promise.all(paths.map((path) => fs.readFile(new URL(path, import.meta.url), "utf8")))
  ).join("\n");
  for (const forbidden of [
    "composeShotPrompt",
    "applyContract",
    "getTemplate",
    "buildQwenKeyframe",
    "injectLora",
    "promoteToInput",
    "queuePrompt(",
    "prepareEngine(",
  ]) {
    assert.equal(source.includes(forbidden), false, forbidden);
  }
});

/*
 * REVIEW IS NO LONGER A GATE (2026-08-25).
 *
 * A conditioned Run adopts its verified output onto the Shot, so the panel must
 * stop forcing the review workbench in front of the producer, and the workbench
 * must stop telling them their keyframe is untouched while they look at it.
 *
 * Comments are stripped before matching: this file's own subject explains the
 * gate at length, and AGENTS.md rule 8 records five guards on this project that
 * flagged their own prose.
 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("a finished conditioned keyframe opens nothing: review stays available, never forced", async () => {
  const source = stripComments(
    await fs.readFile(new URL("../components/shot-card.tsx", import.meta.url), "utf8"),
  );

  // Exactly one place may open the workbench, and it must be the producer's own
  // click. Two auto-opens used to exist: one on admission and one on
  // `candidate-ready`, which is the phase the lane no longer reports.
  const opens = source.match(/setShowConditionedWorkbench\(true\)/g) ?? [];
  assert.equal(
    opens.length,
    1,
    `the workbench must open only from the action bar, found ${opens.length} call sites`,
  );
  assert.doesNotMatch(source, /candidate-ready/);
  assert.match(source, /🔬 Review Qwen candidate/, "the optional entry point must survive");

  // The panel is the only side that can know this; the run-output projection
  // reads the evidence ledger and never current Shot state.
  assert.match(source, /keyframeIsCurrent=\{[^}]*shot\.keyframeRunId === conditionedRunId/);
});

test("the workbench does not claim a Shot is untouched once the run has adopted onto it", async () => {
  const source = stripComments(
    await fs.readFile(
      new URL("../components/project-keyframe-conditioned-workbench.tsx", import.meta.url),
      "utf8",
    ),
  );
  assert.match(source, /keyframeIsCurrent: boolean/);
  assert.match(
    source,
    /This image is already this Shot's keyframe/,
    "an adopted run must say so, not repeat the pre-adoption copy",
  );
  // The destructive ceremony must not be offered for work that is already done.
  assert.match(
    source,
    /output\.review\?\.verdict === "pass" && !output\.adoption && !keyframeIsCurrent/,
  );
});
