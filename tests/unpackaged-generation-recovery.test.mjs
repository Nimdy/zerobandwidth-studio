import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  UNPACKAGED_GENERATION_ENABLED,
  UNPACKAGED_GENERATION_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";

const source = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function methodBody(path, method = "POST") {
  const body = source(path);
  const start = body.indexOf(`export async function ${method}`);
  assert.ok(start >= 0, `${path} must export ${method}`);
  const laterMethods = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    .filter((candidate) => candidate !== method)
    .map((candidate) => body.indexOf(`export async function ${candidate}`, start + 1))
    .filter((index) => index >= 0);
  const end = laterMethods.length > 0 ? Math.min(...laterMethods) : body.length;
  return body.slice(start, end);
}

test("unpackaged generation stays fail-closed with an actionable recovery message", () => {
  assert.equal(UNPACKAGED_GENERATION_ENABLED, false);
  assert.match(UNPACKAGED_GENERATION_PAUSED_MESSAGE, /sovereign Workflow Package/i);
  assert.match(UNPACKAGED_GENERATION_PAUSED_MESSAGE, /complete Generation Receipt/i);
});


test("paused retake controls cannot promote unreviewed effect artifacts", () => {
  const route = source("app/api/projects/[projectId]/shots/[shotId]/take/route.ts");
  const body = methodBody(
    "app/api/projects/[projectId]/shots/[shotId]/take/route.ts",
    "POST",
  );
  const guard = body.indexOf("if (!UNPACKAGED_GENERATION_ENABLED)");
  assert.ok(guard >= 0, "take POST must carry the recovery guard");
  assert.match(body.slice(guard), /UNPACKAGED_GENERATION_PAUSED_MESSAGE/);
  assert.match(body.slice(guard), /status: 409/);
  for (const operation of [
    "await params",
    "request.json(",
    "useShotTake(",
    "revertShotClip(",
  ]) {
    const index = body.indexOf(operation);
    assert.ok(index < 0 || guard < index, `take POST guard must precede ${operation}`);
  }
  assert.match(route, /UNPACKAGED_GENERATION_ENABLED/);

  /*
   * NO TAKES PANEL AT ALL NOW, and that correction is worth recording because I
   * got it wrong once already today.
   *
   * `LtxRetakePanel` had five lanes; four were 2.3 graphs that lost their
   * templates in the purge. I replaced it with `ShotTakesPanel` to preserve the
   * fifth — list, promote, restore, delete a take — and that was a mistake: its
   * only data source was `listShotEffects`, which fetches the `ltx-effect` route
   * deleted in the very same commit. Live probe: 404. So the panel loaded
   * nothing, `takes` stayed empty, and its own `if (takes.length === 0) return
   * null` meant it never rendered. A careful rescue of a feature whose supply had
   * already been cut.
   *
   * Nothing writes the takes store either — `data/ingredients-renders.json` is
   * `{"renders": []}` and it has no production writers. So the panel is deleted
   * rather than kept warm. The `take` route and its recovery guard, asserted
   * above, still stand: they are what a restored takes lane would admit through.
   */
  const scene = source("components/scene-detail.tsx");
  assert.doesNotMatch(scene, /ShotTakesPanel|LtxRetakePanel/);
});

test("paused retake cleanup allows terminal packaged candidates but keeps legacy effects blocked", () => {
  const deletion = methodBody(
    "app/api/projects/[projectId]/shots/[shotId]/take/route.ts",
    "DELETE",
  );
  assert.match(deletion, /deleteShotTakeRender\(\{/);
  assert.match(deletion, /shotId,/);
  assert.match(deletion, /allowLegacyTakes: UNPACKAGED_GENERATION_ENABLED/);
  assert.match(deletion, /deletion\.outcome === "shot-mismatch"/);
  assert.match(deletion, /deletion\.outcome === "paused-legacy-take"/);
  assert.match(deletion, /UNPACKAGED_GENERATION_PAUSED_MESSAGE/);
});

test("paused Ingredients history cannot be destructively deleted", () => {
  const deletion = methodBody("app/api/canvas/ingredients/route.ts", "DELETE");
  const guard = deletion.indexOf("if (!INGREDIENTS_RENDERING_ENABLED)");
  assert.ok(guard >= 0, "Ingredients DELETE must carry the recovery guard");
  assert.match(deletion.slice(guard), /INGREDIENTS_RENDERING_PAUSED_MESSAGE/);
  assert.match(deletion.slice(guard), /status: 409/);
  for (const operation of ["new URL(request.url)", "deleteIngredientsRender("]) {
    const index = deletion.indexOf(operation);
    assert.ok(index < 0 || guard < index, `Ingredients DELETE guard must precede ${operation}`);
  }
});

/*
 * "remaining paused single-image library polling is read-only and recovery-held"
 * was retired on 2026-08-23. All three routes it polled are deleted:
 * characters/[id]/looks/[lookId]/render, characters/[id]/shots, and
 * locations/[id]/views/render. It asserted each GET held behind
 * UNPACKAGED_GENERATION_ENABLED, projected phase "held", and settled nothing
 * before the guard.
 *
 * Retired rather than emptied. A `for (const path of [])` still passes, and a
 * passing test over an empty list reads as coverage from the summary line.
 * The one route with a live GET keeps its assertions in the test below.
 */


test("project keyframes reject before durable admission and before graph compilation", () => {
  const jobs = source("lib/projects/render-job-server.ts");
  const enqueue = jobs.slice(
    jobs.indexOf("export async function enqueueRenderStageJob"),
    jobs.indexOf("export async function statusForRenderJob"),
  );
  const enqueueGuard = enqueue.indexOf(
    'if (input.stage === "keyframe" && !UNPACKAGED_GENERATION_ENABLED)',
  );
  assert.ok(enqueueGuard >= 0, "keyframe enqueue must carry the recovery guard");
  assert.match(
    enqueue.slice(enqueueGuard),
    /throw new RenderStageError\(UNPACKAGED_GENERATION_PAUSED_MESSAGE, 409\)/,
  );
  for (const operation of [
    "getProject(",
    "createRenderStageJob(",
    "commitRenderEnqueueClaim(",
    "ensureGpuJobWorker(",
  ]) {
    assert.ok(
      enqueueGuard < enqueue.indexOf(operation),
      `keyframe enqueue guard must precede ${operation}`,
    );
  }

  const stages = source("lib/projects/render-stage-server.ts");
  const compile = stages.slice(
    stages.indexOf("export async function queueRenderStage"),
    stages.indexOf("export async function queueLipsyncSegment"),
  );
  const compileGuard = compile.indexOf(
    'if (input.stage === "keyframe" && !UNPACKAGED_GENERATION_ENABLED)',
  );
  assert.ok(compileGuard >= 0, "keyframe compiler must carry the recovery guard");
  assert.match(
    compile.slice(compileGuard),
    /throw new RenderStageError\(UNPACKAGED_GENERATION_PAUSED_MESSAGE, 409\)/,
  );
  for (const operation of ["getProject(", "prepareEngine(", "queuePrompt(", "queuePromptWithId("]) {
    assert.ok(
      compileGuard < compile.indexOf(operation),
      `keyframe compiler guard must precede ${operation}`,
    );
  }
});
