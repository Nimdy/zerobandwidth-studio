import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { riemannStorageReport } from "@/lib/riemann/storage-report-server";

export const dynamic = "force-dynamic";

/**
 * The Riemann private store's usage (P15-T06), `{storage}`: recorded artifacts by kind, content-addressed objects on
 * disk and how many have no record, upload staging, attempt directories, and every settled run's retained partial
 * output and staging files (root-relative names and sizes; never a host path). Reads only; nothing is removed here
 * or automatically — removal is POST /api/riemann/runs/[id]/cleanup.
 */
export async function GET() {
  try { return riemannJson({ storage: await riemannStorageReport() }); }
  catch (error) { return riemannErrorResponse(error); }
}
