import type { NextRequest } from "next/server";
import { editMediaResponse } from "@/lib/projects/edit-media-server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string }> };

/**
 * A FROZEN SOURCE'S DERIVED MEDIA (P6): `?sha256=<source>&kind=peaks|sprite|proxy`. Peaks of its sound, a sprite of its
 * pictures, or its proxy (byte ranges answered), made on demand from the exact bytes and cached by SHA-256. A source is
 * one a cut of this project froze; for peaks only, `&shotId=<shot>` also names a take of that shot no cut has frozen
 * yet, by the digest its clip Run recorded (the Film editor's clip-sound lane). GET only: nothing here writes a project.
 * See `lib/projects/edit-media-server.ts` for the bounds.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  return editMediaResponse(request, projectId);
}
