import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * The panel history surface, asserted where it can be without a live store.
 *
 * These are source assertions, which AGENTS.md contract rule 8 warns are the
 * weakest kind -- so each one pins a FACT ABOUT A FIELD NAME that a real stored
 * row settled, not a phrasing. The route returned an empty history against
 * three real rows because it read `result.art.ref`, the shape the PANEL
 * carries, instead of `result.workflowPackageOutput.ref`, the shape the LEDGER
 * carries. Both are plausible, both typecheck through an `unknown` cast, and
 * only one exists.
 */
const route = readFileSync(
  new URL("../app/api/projects/[projectId]/storyboard-board/panels/[panelId]/history/route.ts", import.meta.url),
  "utf8",
);
const store = readFileSync(new URL("../lib/projects/gpu-job-store.ts", import.meta.url), "utf8");

test("history reads the ref off the LEDGER's field, not the panel's", () => {
  assert.match(
    route, /workflowPackageOutput\?\.ref/,
    "the settled ref lives at result.workflowPackageOutput.ref",
  );
  assert.doesNotMatch(route, /result\?\.art\?\.ref/, "that is the panel's shape, not the job's");
  /* The prompt bytes are the point: two sketches differ by what was asked. */
  assert.match(route, /composedPrompt/);
});

test("the history query is scoped and refuses project-keyframe, like its neighbour", () => {
  /*
   * `latestWorkflowPackageJobForResource` throws for project-keyframe because
   * that resource type needs exact project AND Shot scope -- a copied Shot id
   * would otherwise collide across projects. A sibling query that forgot the
   * guard would be the copy 8a describes: same shape, one missing check.
   */
  const fn = store.slice(
    store.indexOf("export function settledWorkflowPackageJobsForResource"),
    store.indexOf("export interface WorkflowPackageProjectResourceScope"),
  );
  assert.ok(fn.length > 0, "the query must exist");
  assert.match(fn, /resourceType === "project-keyframe"/, "it must carry its neighbour's guard");
  assert.match(fn, /status = 'succeeded'/, "history is settled Runs only");
  assert.match(fn, /kind = 'workflow-package'/);
});

test("both new routes are read-only, which is the rule the package design turns on", () => {
  /*
   * ADR-003: a GET never advances or settles a Run; only the durable worker
   * does. A history or inventory route that wrote would be a second writer for
   * state that has exactly one.
   */
  const inventory = readFileSync(new URL("../app/api/inventory/route.ts", import.meta.url), "utf8");
  for (const [name, source] of [["history", route], ["inventory", inventory]]) {
    assert.doesNotMatch(source, /export async function (POST|PUT|PATCH|DELETE)/, `${name} must be read-only`);
    assert.match(source, /"Cache-Control": "no-store"/, `${name} must not be cached`);
  }
  /*
   * And the inventory must call the SHARED readiness rule rather than deciding
   * castability itself -- a second rule here would disagree with the shot card
   * and the render queue the moment either moved.
   */
  assert.match(inventory, /characterBaselineReadiness\(character\)/);
});
