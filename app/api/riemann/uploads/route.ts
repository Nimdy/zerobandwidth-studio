import { UPLOAD_FIELDS, createRiemannUpload } from "@/lib/riemann/job-server";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { getUploadLabel } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/**
 * Reserve one bounded upload: JSON `{apiVersion, declaredBytes, purpose: "input" | "archive", expectedSha256?, label?,
 * profileId?}` with an Idempotency-Key header. `profileId` names a run budget profile whose bound replaces the baseline's
 * (`model-cache-cpu/v1`: a model-sized input for a run that names the same profile); omitted, the baseline bound holds. `label` is a display name only (1–255 UTF-8 bytes, no control characters, no '/' or
 * '\'; never a path): once the bytes complete it is the artifact's label in the artifact list. 201 `{upload: {uploadId,
 * expiresAt, label, ...}}`; the bytes follow with `PUT /api/riemann/uploads/[id]/bytes`. Reserves no artifact; 413 past
 * the purpose's limit, 429 at capacity.
 */
export async function POST(request: Request) {
  try {
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, UPLOAD_FIELDS);
    const upload = await createRiemannUpload(body, key);
    return riemannJson({ upload: { uploadId: upload.id, expiresAt: upload.expiresAt, state: upload.state, purpose: upload.purpose, declaredBytes: upload.declaredBytes.toString(10), label: getUploadLabel(upload.id) } }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}
