import { NextResponse } from "next/server";
import { listPublicAudio } from "@/lib/signal/sample-server";

export const dynamic = "force-dynamic";

/** Browse audio files under public/ for the Audio Layers picker. */
export async function GET() {
  return NextResponse.json({ files: await listPublicAudio() });
}
