import type { NextRequest } from "next/server";
import { attachAudioSlot, detachAudioSlot } from "@/lib/projects/project-audio-route";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * The project voiceover: the brief's stage 7 as an uploaded narration, never a TTS model. The same handlers
 * as `/song` on the second slot (`project-audio-route.ts`): POST attaches a
 * multipart `audio` file (or a radio-shelf name), DELETE detaches. At export
 * the voice is mixed over the bed with the bed ducked under it.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a voiceover is up to 100 MiB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data", "application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  return attachAudioSlot(request, projectId, "voiceover");
}

/**
 * Detaches the project voiceover, and deletes the project's own copy of its file when neither audio
 * slot nor the edit sequence still uses it.
 * Runs under the project source-mutation fence: refused (409, with `activeShotIds` and `activeJobs`)
 * while this project has active generation work, the shared heavy-work slot is held, or ComfyUI's
 * queue is not empty. Returns `{ project }`; 404 when the project is missing.
 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  return detachAudioSlot(projectId, "voiceover");
}
