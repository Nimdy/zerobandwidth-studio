import { getCameraRecoveries } from "@/lib/forensics/camera-recovery-server";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/** Read-only: verifies each synthetic camera-recovery record and returns the list. Starts no job and writes nothing. */
export async function GET(_request: Request, { params }: { params: Promise<{ sceneId: string }> }) {
  try {
    if ((await params).sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    return forensicJson(await getCameraRecoveries());
  } catch (error) { return forensicError(error); }
}
