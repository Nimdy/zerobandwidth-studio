import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import {
  INGREDIENTS_PENDING_HELD_MESSAGE,
  INGREDIENTS_RENDERING_ENABLED,
  INGREDIENTS_RENDERING_PAUSED_MESSAGE,
} from "@/lib/recovery/authority";
import { projectIngredientsList, projectIngredientsPoll } from "@/lib/recovery/ingredients";

const routeSource = readFileSync(
  new URL("../app/api/canvas/ingredients/route.ts", import.meta.url),
  "utf8",
);

test("Ingredients generation is refused unconditionally, with nothing left to re-enable", () => {
  assert.equal(INGREDIENTS_RENDERING_ENABLED, false);
  assert.match(INGREDIENTS_RENDERING_PAUSED_MESSAGE, /sovereign workflow and complete receipt/i);

  const post = routeSource.slice(
    routeSource.indexOf("export async function POST"),
    routeSource.indexOf("export async function DELETE"),
  );

  /*
   * This used to assert an ORDERING: that `if (!INGREDIENTS_RENDERING_ENABLED)`
   * came before `request.json(`, `composeReferenceSheet(`, `prepareEngine(` and
   * `queuePrompt(` — because the 280-line compose body sat right behind the flag
   * and the only thing keeping it from parsing inputs, composing a sheet and
   * claiming the guardian was that one early return.
   *
   * The body is gone. Both templates it patched — `ltx-ingredients` and
   * `ltx-i2v` — were LTX 2.3 and were deleted in the 2.3 purge (2026-08-18), so
   * it could not have run even with the flag flipped. POST is now a bare 409.
   *
   * So the assertion gets stronger rather than weaker: there is no ordering to
   * protect because there is no work left to order against. The reference-sheet
   * lane's real home is the `ltx25-ingredients` Workflow Package.
   */
  assert.match(post, /INGREDIENTS_RENDERING_PAUSED_MESSAGE/);
  assert.match(post, /status: 409/);
  for (const operation of ["request.json(", "composeReferenceSheet(", "prepareEngine(", "queuePrompt(", "getTemplate("]) {
    assert.equal(post.includes(operation), false, `POST must not still reach ${operation}`);
  }
});

test("Ingredients GET is structurally read-only and cannot advance a legacy stage", () => {
  const get = sectionFrom(routeSource, "export async function GET");
  for (const forbidden of [
    "getRenderStatus(",
    "queuePrompt(",
    "prepareEngine(",
    "advanceToClip(",
    "settleIngredientsRender(",
    "releaseLtxSlot(",
    "freeIfLtxResident(",
    "startClipStage(",
    "buildLtxClip(",
  ]) {
    assert.equal(get.includes(forbidden), false, `${forbidden} is forbidden in GET`);
  }
  assert.match(INGREDIENTS_PENDING_HELD_MESSAGE, /No read request will launch another stage/i);

  assert.deepEqual(projectIngredientsPoll(null), {
    phase: "unknown",
    video: null,
    error: "No stored Ingredients render has that prompt id.",
    recovery: { active: true, state: "read-only" },
  });
});

test("Ingredients recovery projection holds pending composes without mutating the input", () => {
  const pending = {
    id: "pending",
    promptId: "keyframe-prompt",
    prompt: "legacy prompt",
    sheet: null,
    video: null,
    status: "rendering",
    stage: "keyframe",
    createdAt: "2026-07-13T12:00:00.000Z",
    updatedAt: "2026-07-13T12:00:00.000Z",
  };
  const before = structuredClone(pending);
  const payload = projectIngredientsList([pending]);
  assert.deepEqual(payload.recovery, {
    active: true,
    generation: "paused",
    reconciliation: "read-only",
  });
  assert.equal(payload.renders[0].recovery.state, "held");
  assert.deepEqual(pending, before, "projection must not alter the stored record object");
  assert.deepEqual(projectIngredientsPoll(pending), {
    phase: "recovery-held",
    video: null,
    error: INGREDIENTS_PENDING_HELD_MESSAGE,
    recovery: { active: true, state: "held" },
  });

  const effect = { ...pending, id: "effect", effectId: "water" };
  assert.equal(
    projectIngredientsList([effect]).renders[0].recovery,
    undefined,
    "a separate durable effect orchestrator keeps ownership of effect records",
  );
});
