import { NextResponse } from "next/server";
import { listRadioTracks } from "@/lib/projects/radio-shelf";

export const dynamic = "force-dynamic";

/**
 * ZB RADIO — the user's own AI-generated catalog, served straight from
 * public/ZeroBandwidth_Radio. Tracks are static files; this route just lists
 * them so dropping a new mp3 in the folder adds it to the station. The song
 * picker on a project reads the same list, from the same lister.
 */
export async function GET() {
  return NextResponse.json({ tracks: await listRadioTracks() });
}
