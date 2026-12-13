import { NextResponse } from "next/server";
import { readModelInventory } from "@/lib/comfy/client";

export const dynamic = "force-dynamic";

/**
 * Lists the model files ComfyUI reports, by folder.
 * Returns `{ online, models }`: `models` maps each ComfyUI model folder to its file names, with empty
 * folders left out; `online` is whether ComfyUI answered its folder list, so a ComfyUI that is up with no
 * models is `online: true` with empty `models`, and only an unreachable or broken one is `online: false`.
 * Writes nothing.
 */
export async function GET() {
  const { online, models } = await readModelInventory();
  return NextResponse.json({ online, models });
}
