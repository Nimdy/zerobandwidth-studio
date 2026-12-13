import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

/*
 * This file used to assert that four legacy /api/templates routes each carried
 * CANONICAL_WORKFLOW_MUTATION_ENABLED before writing, and that the flag was
 * false.
 *
 * Routes and flag both went on 2026-08-23: the routes had no caller anywhere -
 * the Templates page renders WorkflowCatalogBrowser server-side and fetches
 * nothing - and the flag's only consumers were those routes.
 *
 * The guarantee did not weaken, it moved down a level. Canonical workflow
 * artifacts are immutable source evidence, and the strongest way to say so is
 * that nothing can write them at all. A flag can be flipped; an absent export
 * cannot.
 */

test("the canonical workflow store exports no writer", () => {
  /*
   * The three route assertions here went with the routes on 2026-08-23. This one
   * is the load-bearing half and always was: canonical workflow artifacts are
   * immutable source evidence, and the strongest way to say so is that nothing
   * can write them.
   */
  const store = source("lib/comfy/templates.ts");
  assert.doesNotMatch(store, /export async function (saveTemplate|importTemplate|deleteTemplate|restoreVersion)/);
  // And the read path a render lane depends on is still there.
  assert.match(store, /export async function getTemplate/);
});
