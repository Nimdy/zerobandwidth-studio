import { lineage } from "@/lib/riemann/lineage-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * The lineage of one subject, `?subject=<run ID | experiment revision ID | theorem name | hypothesis ID>`, as
 * `{subject, nodes: [{id, kind, label, status, ref}], edges: [{from, to, kind, basis}], truncated}`. Each edge's basis
 * comes from its kind: "recorded" (a database link: experiment → run → report → artifact, run → receipt, run → input),
 * "declared" (a registry link: hypothesis → card → theorem → source) or "conceptual" (a stated relationship with no
 * formal dependency data). No edge is a proof dependency: no formal dependency metadata has been acquired. At most 200
 * nodes; `truncated` says the bound stopped expansion. 422 for a malformed subject, 404 for an unknown one. Writes
 * nothing.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return riemannJson({ ...lineage(url.searchParams.get("subject")) });
  } catch (error) { return riemannErrorResponse(error); }
}
