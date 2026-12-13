import { ARTIFACT_KINDS, RiemannContractError, type ArtifactKind } from "@/lib/riemann/contracts";
import { pageLimit, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { listArtifacts } from "@/lib/riemann/store-server";

export const dynamic = "force-dynamic";

/**
 * Published artifacts newest first, `?kind=&limit=&cursor=`, as `{items: [{artifactId, sha256, byteLength, kind, owner,
 * createdAt, label, provenance}], nextCursor}`. `label` is the recorded display label (a fixture's, a resolved Studio
 * or Forensics input's, or a labelled upload's), null when there is none; `provenance` is the recorded provenance (a
 * generated fixture's {generatorId, version, seed, byteLength}, or a resolved input's Studio-copy or
 * Forensics-reference record), null for anything else. The bytes are `GET /api/riemann/artifacts/[id]`, except a
 * Forensics export reference's, which stay with Forensics.
 * Writes nothing.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind");
    if (kind !== null && !(ARTIFACT_KINDS as readonly string[]).includes(kind)) throw new RiemannContractError("SPEC_INVALID", "Unknown artifact kind filter.");
    return riemannJson(listArtifacts({ kind: kind as ArtifactKind | null, cursor: url.searchParams.get("cursor"), limit: pageLimit(url) }));
  } catch (error) { return riemannErrorResponse(error); }
}
