import { NextResponse } from "next/server";
import { BRAIN_URL, brainHealth } from "@/lib/brain/client";

export const dynamic = "force-dynamic";

/** Liveness of the local llama-server brain (for the header + settings). */
export async function GET() {
  const online = await brainHealth();
  return NextResponse.json({ online, url: BRAIN_URL });
}
