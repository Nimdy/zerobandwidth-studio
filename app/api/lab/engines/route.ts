import { NextResponse } from "next/server";
import { readLabEngines } from "@/lib/lab/lab-engines-server";

export const dynamic = "force-dynamic";

/**
 * GET: the Engines tab. Installed weights by package and precision, what this
 * host runs, the running ComfyUI's memory policy and what that policy can
 * hold. A read: it asks ComfyUI for its model listing and launch flags and
 * writes nothing.
 */
export async function GET() {
  return NextResponse.json(await readLabEngines(), { headers: { "cache-control": "no-store" } });
}
