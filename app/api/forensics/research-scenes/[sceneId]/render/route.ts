import { admitResearchRender } from "@/lib/forensics/research-scene-execution";
import { forensicError, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Queues one LEGO 30K research view render on the shared GPU job worker.
 * Body (same-origin JSON, at most 8 KiB): `{ sessionId, requestId, sourceCameraId, navigation, width, height }`,
 * 64 to 800 px per axis, navigation within the scene's limits. A repeated `requestId` returns its existing render.
 * 503 unless research rendering is enabled (`FORENSICS_RESEARCH_SCENES=lego-30k/v1`) and the forensic service
 * admits the renderer; 409 off the DGX Spark, when the admission differs, or while this session already has a
 * render active.
 * Creates the job and wakes the worker; returns the render state (202). The view is unqualified research output.
 */
export async function POST(request: Request, { params }: { params: Promise<{ sceneId: string }> }) {
  try {
    if ((await params).sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    return forensicJson(await admitResearchRender(await readForensicJson(request, 8192)), 202);
  } catch (error) { return forensicError(error); }
}
