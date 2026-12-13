import { NextResponse } from "next/server";
import { getObjectInfo } from "@/lib/comfy/client";
import { getTemplate } from "@/lib/comfy/templates";
import { templateReadiness } from "@/lib/comfy/template-readiness";

export const dynamic = "force-dynamic";

/**
 * Is the live ComfyUI able to run the reference-sheet lane?
 *
 * ## What this used to answer, and why five of its six fields are gone
 *
 * This probed `sam3`, `sam3Track`, `poseControl` and a per-effect map over seven
 * LTX IC-LoRA effects. Every one of those named an LTX 2.3 or SAM3 template that
 * the 2.3 purge deleted (2026-08-18) — so each probe would have resolved a
 * missing file to `false` forever, and the whole route would have published a
 * confident, permanent "not installed" about lanes that no longer exist. One
 * surface read any of it: the Director panel, and only `ltxIngredients`.
 *
 * The remaining probe also had the wrong subject. It asked about
 * `ltx-ingredients` — the 2.3 graph — to gate a feature that has rendered on the
 * 2.5 package since 2.3 was deleted from the product, so it was reporting
 * whether a deleted generation's graph still loaded and publishing that as the
 * readiness of an unrelated lane. It now asks about `ltx25-ingredients`, the
 * package the sheet lane actually renders through: the one a Shot pins, and the
 * one that carries a character's face at a measured identity_anchor of 0.6993
 * (median of five runs; the 0.801 once quoted here is retracted).
 *
 * The readiness question itself is unchanged — are the IC-LoRA node types
 * registered, is the adapter on disk, does the app's patch contract (node ids +
 * input names) still hold. Passing `stageId` folds the stage contract in, so
 * this answers "the app can queue this stage", not merely "the graph parses".
 */
export async function GET() {
  const info = await getObjectInfo();
  if (!info) return NextResponse.json({ online: false, ltxIngredients: false });

  const ingredients = await getTemplate("ltx25-ingredients");
  const ltxIngredients = ingredients
    ? templateReadiness(ingredients.workflow, info, { stageId: "ltx25-ingredients" }).ok
    : false;

  return NextResponse.json({ online: true, ltxIngredients });
}
