import { pageLimit, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { riemannProvenancePage } from "@/lib/riemann/provenance-server";

export const dynamic = "force-dynamic";

/**
 * Source, theorem, hypothesis and reference-table records, one kind per page: `?kind=sources|theorems|hypotheses|
 * reference&cursor=&limit=`; `limit` is 1 to 100 (default 25), and above 100 is refused 422 `SPEC_INVALID`. External
 * reports and local verification stay separate fields. Writes nothing.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return riemannJson(riemannProvenancePage(url.searchParams.get("kind") ?? "sources", url.searchParams.get("cursor"), pageLimit(url)));
  } catch (error) { return riemannErrorResponse(error); }
}
