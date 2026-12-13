import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = (relativePath) =>
  readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("destructive project routes surface locked busy outcomes as 409", async () => {
  const [project, shot] = await Promise.all([
    source("app/api/projects/[projectId]/route.ts"),
    source("app/api/projects/[projectId]/shots/[shotId]/route.ts"),
  ]);

  assert.match(project, /deletion\.outcome === "busy"[\s\S]+?status: 409/);
  assert.match(shot, /deletion\.outcome === "busy"[\s\S]+?status: 409/);
  assert.match(project, /withProjectDestructiveMaintenance/);
  assert.match(shot, /withShotDestructiveMaintenance/);
  assert.match(project, /DestructiveMaintenanceBusyError[\s\S]+?status: 409/);
  assert.match(project, /activeJobs: error\.activeJobs/);
  assert.match(shot, /DestructiveMaintenanceBusyError[\s\S]+?status: 409/);

  const decision = project.indexOf("const deletion = await deleteProject(projectId)");
  const cleanup = project.indexOf("await deleteProjectFiles(deletion.project.slug");
  assert.ok(decision >= 0 && cleanup > decision, "file cleanup must follow the locked deletion commit");
});

test("project delete UX surfaces queued job blockers instead of silently restoring the card", async () => {
  const [dashboard, storage, api] = await Promise.all([
    source("components/project-dashboard.tsx"),
    source("components/storage-panel.tsx"),
    source("lib/api-client.ts"),
  ]);

  assert.match(api, /class ApiError/);
  assert.match(api, /activeJobs: activeJobs\(objectBody\.activeJobs\)/);
  assert.match(dashboard, /deleteBlockedMessage/);
  assert.match(dashboard, /Blocking job/);
  assert.match(dashboard, /setDeleteError\(deleteBlockedMessage\(error\)\)/);
  assert.match(storage, /e instanceof ApiError/);
  assert.match(storage, /Blocking job/);
});

test("every route that clears shots under an active Run maps the refusal to 409", async () => {
  /*
   * THE STORYBOARD IMPORT ROUTE LEFT THIS LIST on 2026-08-29, because it no
   * longer writes shots at all. It was the second door into the shot list and
   * enforced none of the board processor's gates; a pasted storyboard now
   * becomes PANELS and the producer approves and builds through the one
   * processor. Panels are cleared one at a time so `deleteStoryboardPanel`'s
   * own conflict check refuses a panel mid-sketch, which is a board conflict
   * (409) rather than a shot-ownership one.
   *
   * The list is enumerated rather than derived, so it is asserted non-empty:
   * an empty loop is a test that passes by having nothing to check.
   */
  const paths = [
    "app/api/projects/[projectId]/route.ts",
  ];
  assert.ok(paths.length > 0, "the destructive-route list must not empty out silently");
  const routes = await Promise.all(paths.map((path) => source(path)));

  for (const route of routes) {
    assert.match(route, /withProjectDestructiveMaintenance/);
    assert.match(route, /status: 409/);
  }
});

test("the storyboard import route writes PANELS and never shots", () => {
  /*
   * The gate this replaces. Asserting what MUST be present (rule 8): the route
   * calls the panel importer, and the deleted shot writer is gone from the tree
   * entirely rather than merely unreferenced here.
   */
  const route = readFileSync(
    new URL("../app/api/projects/[projectId]/storyboard/route.ts", import.meta.url), "utf8",
  );
  assert.match(route, /importStoryboardPanels/);
  const store = readFileSync(new URL("../lib/projects/store.ts", import.meta.url), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(
    store, /export async function createShotsFromStoryboard/,
    "the second shot-writing door must stay deleted, not merely unreferenced",
  );
});
