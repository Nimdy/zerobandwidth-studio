import type { NextRequest } from "next/server";
import { editAudioImportResponse } from "@/lib/projects/edit-audio-import-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ projectId: string }> };

/**
 * IMPORT A SOUND FOR THE CUT (P6): music, a voice recording or an effect. A multipart `audio` file, or JSON
 * `{ radio: "<file>" }` for a track on the ZB Radio shelf; stored by its exact bytes under its SHA-256 and listed in the
 * edit's source bin. It never sets the project's song, so a Film stays a Film. CPU only. See
 * `lib/projects/edit-audio-import-server.ts`.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a sound is up to 100 MiB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data", "application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  return editAudioImportResponse(request, projectId);
}
