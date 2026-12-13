/**
 * THE MODEL-FACTS PANEL COUNTS ITS TEMPLATES; IT DOES NOT TYPE THEM.
 *
 * The panel said "Our 32 templates" while the catalog held 35 (and later 52).
 * The number is now computed from the catalog on the server and passed in.
 * This checks the VALUE the panel renders against the catalog counted here,
 * independently, rather than matching a sentence: a sentence-matching test
 * would lock in whichever number was true the day it was typed.
 *
 * Break-tested 2026-09-26: returning a literal 32 from `modelFactCounts`
 * fails the first test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const { modelFactCounts } = await import("@/lib/rnd/model-fact-counts");
const { buildModelFacts } = await import("@/lib/rnd/model-facts");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

function allFacts(counts) {
  return buildModelFacts(counts).flatMap((group) => group.facts);
}

test("the rendered template count is the catalog's execution-package count", () => {
  const execution = WORKFLOW_CATALOG_MANIFEST.filter((entry) => entry.artifactRole === "execution");
  const counts = modelFactCounts();
  const fact = allFacts(counts).find((entry) => typeof entry.count === "number");
  assert.ok(fact, "one fact carries a counted number");
  assert.equal(fact.count, execution.length);
  assert.equal(fact.value, String(execution.length), "the value shown is the counted number");
  assert.equal(counts.sovereignTemplates, execution.filter((entry) => entry.operationalStatus === "sovereign").length);
});

test("the LTX node-class count is read from the template files the catalog pins", () => {
  const classes = new Set();
  for (const entry of WORKFLOW_CATALOG_MANIFEST.filter((candidate) => candidate.artifactRole === "execution")) {
    const graph = JSON.parse(readFileSync(path.join(process.cwd(), "templates", entry.relativePath), "utf8"));
    for (const node of Object.values(graph)) {
      if (typeof node?.class_type === "string" && node.class_type.includes("LTX")) classes.add(node.class_type);
    }
  }
  assert.equal(modelFactCounts().ltxNodeClassesUsed, classes.size);
  assert.ok(classes.size > 0);
});

test("the counts move with the catalog they are given", () => {
  const one = [WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "z-image-turbo")];
  const counts = modelFactCounts(one);
  assert.equal(counts.executionTemplates, 1);
  assert.equal(counts.ltxNodeClassesUsed, 0);
  assert.equal(allFacts(counts).find((entry) => typeof entry.count === "number").count, 1);
});
