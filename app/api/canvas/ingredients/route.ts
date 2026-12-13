import { NextResponse, type NextRequest } from "next/server";
import { deleteIngredientsRender, getRenderByPromptId, listIngredientsRenders } from "@/lib/projects/ingredients-store";
import { INGREDIENTS_RENDERING_ENABLED, INGREDIENTS_RENDERING_PAUSED_MESSAGE } from "@/lib/recovery/authority";
import { projectIngredientsList, projectIngredientsPoll } from "@/lib/recovery/ingredients";

export const dynamic = "force-dynamic";

/**
 * The legacy Canvas composer, retired: always 409 `{ error, recovery: { state: "generation-paused" } }`. It cannot
 * queue work, and now it cannot pretend to.
 *
 * This held a 280-line compose body behind a 409: build a reference sheet, patch
 * `templates/ltx-ingredients.json`, submit. Both templates it named —
 * `ltx-ingredients` and `ltx-i2v` — were LTX 2.3, and the 2.3 purge
 * (2026-08-18) deleted them, so the body could no longer have run even with the
 * flag flipped: it would have failed at `getTemplate`, after parsing inputs and
 * composing a sheet.
 *
 * The comment above it claimed the body "documents the migration source". Git
 * does that, and does it without leaving a 280-line dead path that reads as a
 * lane one boolean away from working. Re-enabling this was never a flag flip:
 * the reference-sheet lane lives on the `ltx25-ingredients` Workflow Package,
 * with a Run, a receipt and declared slots. That is the migration, and none of
 * it is here.
 *
 * GET below is live: the Canvas gallery reads real historical renders through
 * it. DELETE is paused with it (`INGREDIENTS_RENDERING_ENABLED` is false).
 */
export async function POST() {
  return NextResponse.json(
    {
      error: INGREDIENTS_RENDERING_PAUSED_MESSAGE,
      recovery: { active: true, state: "generation-paused" },
    },
    { status: 409 },
  );
}

/**
 * DELETE ?id= — paused: answers 409 `{ error, recovery: { state: "generation-paused" } }` while
 * `INGREDIENTS_RENDERING_ENABLED` is false (lib/recovery/authority.ts). Enabled, it removes a render from the gallery
 * (record only; the file stays): 400 without an id, 404 for an unknown one, 409 while it is still settling.
 */
export async function DELETE(request: NextRequest) {
  if (!INGREDIENTS_RENDERING_ENABLED) {
    return NextResponse.json(
      {
        error: INGREDIENTS_RENDERING_PAUSED_MESSAGE,
        recovery: { active: true, state: "generation-paused" },
      },
      { status: 409 },
    );
  }

  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing render id." }, { status: 400 });
  const deletion = await deleteIngredientsRender(id);
  if (deletion.outcome === "busy") {
    return NextResponse.json(
      { error: "Wait for this render to settle before deleting it." },
      { status: 409 },
    );
  }
  if (deletion.outcome === "not-found") {
    return NextResponse.json({ error: "Render not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

/**
 * GET is deliberately a projection only. It never asks ComfyUI to reconcile a
 * job, advances a two-stage render, writes the Ingredients store, changes a
 * lock, or touches model residency. Legacy in-flight composer records are
 * exposed as recovery-held so opening/polling the page cannot launch work.
 */
export async function GET(request: NextRequest) {
  const promptId = request.nextUrl.searchParams.get("promptId");

  if (promptId) {
    const record = await getRenderByPromptId(promptId);
    return NextResponse.json(projectIngredientsPoll(record));
  }

  const renders = await listIngredientsRenders();
  return NextResponse.json(projectIngredientsList(renders));
}
