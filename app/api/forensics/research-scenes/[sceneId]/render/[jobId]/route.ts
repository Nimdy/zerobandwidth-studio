import { cancelResearchRender, readResearchRender } from "@/lib/forensics/research-scene-execution";
import { assertForensicKeys, forensicError, forensicId, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ sceneId: string; jobId: string }> };
/**
 * Returns the state of one LEGO 30K research view render for its viewer session: `pending`, `complete` (with the
 * image URL, camera and renderer), `cancelled` or `failed`.
 * Query: `sessionId` (404 for another session's job, or a `sceneId` other than `lego-30k`). Writes nothing.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const { sceneId, jobId } = await params;
    if (sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    return forensicJson(readResearchRender(forensicId(jobId), forensicId(new URL(request.url).searchParams.get("sessionId"))));
  } catch (error) { return forensicError(error); }
}
/**
 * Requests a stop of this viewer session's own LEGO 30K research render through the durable job owner.
 * Body: `{ sessionId }` (same-origin JSON, at most 1 KiB). 404 for another session's job.
 * A finished render is left as it is; otherwise the job is asked to stop and the answer stays `pending` until the
 * worker has settled the GPU child. Returns the render state.
 */
export async function DELETE(request: Request, { params }: Params) {
  try {
    const { sceneId, jobId } = await params;
    if (sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    const body = await readForensicJson(request, 1024); assertForensicKeys(body, ["sessionId"]);
    return forensicJson(await cancelResearchRender(forensicId(jobId), forensicId(body.sessionId)));
  } catch (error) { return forensicError(error); }
}
