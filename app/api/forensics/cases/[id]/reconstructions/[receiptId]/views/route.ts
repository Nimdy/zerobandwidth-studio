import { listSceneViews, saveSceneView } from "@/lib/forensics/scene-source-server";
import { forensicError, forensicId, forensicJson, readForensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Lists the named views saved for one case reconstruction, oldest first: `{ views: [{ id, at, record }] }`, each record a
 * `forensic-scene-view/v1` (name, origin, frameId, source receipt, method, geometry SHA-256, model index and gauge, pose
 * as world-to-camera R, t and centre, intrinsics with their claim, standing `ANALYST_VIEWPOINT`, createdAt). A record that
 * differs from its audit event is refused (409). 404 for an unknown case or a receipt that is not one of its completed
 * reconstructions. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; receiptId: string }> }) {
  try {
    const { id, receiptId } = await params;
    return forensicJson({ views: listSceneViews(forensicId(id), forensicId(receiptId)) });
  } catch (error) { return forensicError(error); }
}

/**
 * Saves a named view of one reconstruction in the case's append-only audit log. Body: `{ name, origin, modelIndex }` and,
 * for `origin: "recovered-camera"`, `frameId` only (the pose and intrinsics are taken from the verified record); for
 * `origin: "free-viewpoint"`, `worldToCameraR` (orthonormal, right-handed), `worldToCameraT` and `intrinsics`
 * `{ width, height, fx, fy, cx, cy }` in that model's gauge. Same-origin JSON only (403, 415; 413 past 32 KiB).
 * 400 for a malformed body, 404 as for GET, 409 for a closed case, an unknown model or a photograph with no camera in it,
 * 413 past 256 views. Returns `{ view: { id, at, record } }` (201). The view is a viewpoint the analyst chose, not
 * evidence; no sealed record is changed.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; receiptId: string }> }) {
  try {
    const body = await readForensicJson(request);
    const { id, receiptId } = await params;
    return forensicJson({ view: await saveSceneView(forensicId(id), forensicId(receiptId), body) }, 201);
  } catch (error) { return forensicError(error); }
}
