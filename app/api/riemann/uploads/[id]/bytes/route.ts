import { refuseBrowserRequest } from "@/lib/server/browser-origin";
import { preflightUploadBytes, receiveUploadBytes } from "@/lib/riemann/job-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Stream one reserved upload's bytes: `application/octet-stream`, exactly its declaredBytes. Not behind proxy.ts
 * (a body up to 4 GiB), so the browser-origin rule runs here first, before the body is touched. The record, state,
 * content type and declared length are checked before reading; the bytes are hashed as they stream, refused past the
 * declared size, and published as an immutable artifact only after the size and digest checks. 201 `{artifact}`;
 * a disconnect leaves a failed upload and no artifact; a repeated PUT never appends or replaces.
 */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = refuseBrowserRequest(request, { bodyTypes: ["application/octet-stream"] });
  if (refused) return refused;
  try {
    const upload = preflightUploadBytes((await params).id, request.headers);
    const artifact = await receiveUploadBytes(upload, request.body);
    return riemannJson({ artifact }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}
