import { DATASET_FIELDS, createDataset, datasetsPage } from "@/lib/riemann/experiment-server";
import { optionalIdempotencyKey, pageLimit, readRiemannJson, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Create a benchmark dataset: JSON `{apiVersion, label, purpose: "benchmark"}` (an Idempotency-Key, when sent, replays).
 * 201 `{dataset: {datasetId, label, purpose, createdAt}}`. Copies no bytes; its content is its immutable revisions.
 */
export async function POST(request: Request) {
  try {
    const key = optionalIdempotencyKey(request);
    const body = await readRiemannJson(request, DATASET_FIELDS);
    return riemannJson({ dataset: createDataset(body, key).dataset }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}

/** Datasets newest first, `?cursor=&limit=`, as `{items: [{dataset, latestRevision | null}], nextCursor}`. Writes nothing. */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    return riemannJson(datasetsPage({ cursor: url.searchParams.get("cursor"), limit: pageLimit(url) }));
  } catch (error) { return riemannErrorResponse(error); }
}
