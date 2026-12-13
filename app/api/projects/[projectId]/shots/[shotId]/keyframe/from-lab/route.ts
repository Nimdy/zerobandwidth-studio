import { NextResponse, type NextRequest } from "next/server";
import {
  LabSendToShotError,
  parseLabSendRequest,
  revertLabPictureOnShot,
  sendLabPictureToShot,
} from "@/lib/lab/lab-send-to-shot-server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string; shotId: string }> };

/**
 * POST — the R&D Lab's "Send to shot".
 *
 *   { source: { kind: "lab-run", runId } }    a Lab still or edit, by its Run
 *   { source: { kind: "lab-input", sha256 } } a saved frame (or any Lab picture input)
 *   { op: "revert" }                          put back what the shot held before its first Lab still
 *
 * The picture becomes the shot's opening still through the frame drawer's own
 * upload path (`adoptShotKeyframeBytes` → `commitShotKeyframeAdoption`), with
 * its Lab provenance (the Lab Run, the SHA-256, a frame's index and time)
 * recorded on the shot's still record in the same locked write. Refused with
 * 409 while this project has admitted render work, by the project-scoped
 * active-job check; the shot's words are never read or written. 201 with the
 * shot on a send, 200 on a revert. CPU only: no ComfyUI prompt, no GPU slot.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId, shotId } = await params;
  try {
    const body = parseLabSendRequest(await request.json().catch(() => null));
    if ("op" in body) {
      return NextResponse.json({ shot: await revertLabPictureOnShot(projectId, shotId) });
    }
    return NextResponse.json({ shot: await sendLabPictureToShot(projectId, shotId, body.source) }, { status: 201 });
  } catch (error) {
    if (error instanceof LabSendToShotError) {
      return NextResponse.json(
        { error: error.message, ...(error.width !== undefined ? { width: error.width, height: error.height } : {}) },
        { status: error.status },
      );
    }
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Sending a Lab picture to a shot failed", error);
    return NextResponse.json({ error: "The picture could not be sent." }, { status: 500 });
  }
}
