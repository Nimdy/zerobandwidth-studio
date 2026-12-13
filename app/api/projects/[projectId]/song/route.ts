import { NextResponse, type NextRequest } from "next/server";
import { withProjectSourceMutationMaintenance } from "@/lib/projects/destructive-admission";
import { attachAudioSlot, busyOrThrow, detachAudioSlot, respondToAudioSlot } from "@/lib/projects/project-audio-route";
import { setProjectSongAmbienceGain } from "@/lib/projects/project-song-server";
import { refuseBrowserRequest } from "@/lib/server/browser-origin";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/**
 * The project song. POST attaches (multipart `audio`, or JSON `{ radio }`),
 * DELETE detaches, PATCH sets the ambience gain. The attach and detach bodies
 * are shared with `/voiceover` in `project-audio-route.ts`; only the gain is
 * the song's own, because only the song has a world under it.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  /* Not behind proxy.ts (a song is up to 100 MiB), so the browser-origin rule runs here first. */
  const refused = refuseBrowserRequest(request, { bodyTypes: ["multipart/form-data", "application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  return attachAudioSlot(request, projectId, "song");
}

/** PATCH — `{ ambienceGain }`: how loud kept clip audio sits under the song (0..1). No file changes. */
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { ambienceGain?: unknown } | null;
  if (!body || typeof body !== "object" || typeof body.ambienceGain !== "number") {
    return NextResponse.json({ error: "Send JSON { ambienceGain: 0..1 }." }, { status: 400 });
  }
  const gain = body.ambienceGain;
  try {
    return await withProjectSourceMutationMaintenance(
      projectId,
      "Set the song's ambience gain",
      async () => respondToAudioSlot(await setProjectSongAmbienceGain(projectId, gain)),
    );
  } catch (error) {
    return busyOrThrow(error);
  }
}

/**
 * Detaches the project song, and deletes the project's own copy of its file (in the project's songs
 * folder) when neither audio slot nor the edit sequence still uses it.
 * Runs under the project source-mutation fence: refused (409, with `activeShotIds` and `activeJobs`)
 * while this project has active generation work, the shared heavy-work slot is held, or ComfyUI's
 * queue is not empty. Returns `{ project }`; 404 when the project is missing.
 */
export async function DELETE(request: NextRequest, { params }: Ctx) {
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/json"] });
  if (refused) return refused;
  const { projectId } = await params;
  return detachAudioSlot(projectId, "song");
}
