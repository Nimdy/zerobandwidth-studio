import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MULTI_PROMPT_RENDERING_ENABLED,
  MULTI_PROMPT_RENDERING_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";

const source = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("multi-prompt direct routes are recovery-quarantined before heavy work", () => {
  assert.equal(MULTI_PROMPT_RENDERING_ENABLED, false);
  assert.match(MULTI_PROMPT_RENDERING_PAUSED_MESSAGE, /durable batch ownership/i);

  for (const path of [
    "app/api/comfy/render/variations/route.ts",
  ]) {
    const body = source(path);
    const post = body.slice(
      body.indexOf("export async function POST"),
      body.indexOf("export async function GET") >= 0
        ? body.indexOf("export async function GET")
        : body.indexOf("export async function DELETE"),
    );
    const guard = post.indexOf("if (!MULTI_PROMPT_RENDERING_ENABLED)");
    assert.ok(guard >= 0, `${path} must carry the recovery guard`);
    for (const operation of ["request.json(", "getProject(", "getLocation(", "prepareEngine(", "queuePrompt("]) {
      const index = post.indexOf(operation);
      assert.ok(index < 0 || guard < index, `${path} guard must precede ${operation}`);
    }
  }
});


/*
 * Two tests qualifying `regroundFrame` were retired on 2026-08-21 with the
 * function: one asserted the paused flag preceded getTemplate/prepareEngine/
 * runUtilityGraph in the SOURCE TEXT, the other that calling it rejected.
 *
 * They proved the fail-closed ordering held, and that was true. What neither
 * could see is that `handoff-server.ts` was classified SUB_ORCHESTRATOR in the
 * submitter guard on the false grounds that its caller held a render-stage
 * lease - the caller is the HTTP admission handler, 158 lines before
 * `createRenderStageJob`. A fail-closed guard is not the same property as a
 * correct GPU-ownership classification, and the tests that watched the first
 * one made the second look covered.
 *
 * Retired with the code rather than skipped: a test asserting the ordering of
 * statements in a deleted function tests nothing, and `test-skip-guard` has no
 * bucket for it.
 */
