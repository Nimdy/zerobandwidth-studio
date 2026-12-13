import { RETIRE_FIELDS, recipientView, retireRecipient } from "@/lib/riemann/recipients-server";
import { optionalIdempotencyKey, readRiemannJson, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Retire a recipient: JSON `{apiVersion, expectedRevision}` (the recipient's current revision; a stale one is 409
 * STALE_REVISION). 200 `{recipient}`. A retired recipient can no longer be selected for a new encrypted export; its
 * record stays, so historical receipts still name it. Retiring twice at the current revision answers it unchanged.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    optionalIdempotencyKey(request);
    const { id } = await context.params;
    const body = await readRiemannJson(request, RETIRE_FIELDS);
    return riemannJson({ recipient: recipientView(retireRecipient(id, body)) });
  } catch (error) { return riemannErrorResponse(error); }
}
