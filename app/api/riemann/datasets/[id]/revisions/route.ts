import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { DATASET_REVISION_FIELDS, createDatasetRevision, revisionView } from "@/lib/riemann/experiment-server";
import { optionalIdempotencyKey, pageLimit, readRiemannJson, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { getDataset, listDatasetRevisions } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/**
 * Freeze an immutable dataset revision: JSON `{apiVersion, expectedParentRevisionId: null | id, entries: [{artifactId,
 * expectedSha256, family, sourceGroup}], splitRule: {seed, heldOutFraction, developmentFraction}}`. Every artifact is
 * re-hashed against its record (a missing or changed one is refused by name), splits are assigned per family by
 * source group from the frozen rule, and the canonical manifest's SHA-256 is its identity. 201 `{revision:
 * {revisionId, datasetId, parentRevisionId, manifestSha256, splitRule, entries: [... with split, fileId, byteLength],
 * createdAt}}`. The expected parent must be the current latest revision (409 STALE_REVISION otherwise); identical
 * content replays the existing revision.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const key = optionalIdempotencyKey(request);
    const body = await readRiemannJson(request, DATASET_REVISION_FIELDS);
    const { revision } = await createDatasetRevision((await params).id, body, key);
    return riemannJson({ revision }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}

/** One dataset's revisions newest first, `?cursor=&limit=`, as `{items: [revision], nextCursor}`. Writes nothing. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const id = (await params).id;
    if (!isUuid(id)) throw new RiemannContractError("INVALID_ID", "Dataset ID must be a canonical UUID v4.");
    if (!getDataset(id)) throw new RiemannContractError("NOT_FOUND", "No Riemann dataset has that ID.");
    const url = new URL(request.url);
    const page = listDatasetRevisions(id, { cursor: url.searchParams.get("cursor"), limit: pageLimit(url) });
    return riemannJson({ items: page.items.map(revisionView), nextCursor: page.nextCursor });
  } catch (error) { return riemannErrorResponse(error); }
}
