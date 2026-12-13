import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { atlasLayerFor } from "@/lib/riemann/research-lanes-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * One COMPLETED atlas computation's layer, built from its records after the stored report and records verify again
 * (bytes re-hashed, record digest and count, every structural check against the frozen configuration):
 *  - zeta-domain: `{kind, runId, width, height, sigma, t, rowOrder, poleIndex, re: number[], im: number[], err: number[]}`
 *    row-major (row 0 = t.min, column 0 = sigma.min, endpoints included); the cell exactly at s = 1, if the grid holds
 *    it, is null in re, im and err and is named by poleIndex.
 *  - hardy-z: `{kind, runId, samples: [{t, z, err, method}], zeros: [{lo, hi, t, separated}]}`.
 *  - prime-counting: `{kind, runId, rows: [{x, pi, li, r, psiLo, psiHi, bandLo, bandHi}]}` (band null below 73.2).
 *  - zeta-zeros: `{kind, runId, zeros: [{index, t, uncertainty}], countChecks: [{T, formulaN, foundN, ok}]}` — the
 *    whole verified zero list of a completed zero computation (/atlas/computed serves only its first 100).
 *  - key-space-certificate: the /atlas/computed summary plus `W` (exact decimal string) and
 *    `levels: [{level, value (decimal string or null), block}]`, every level re-derived by the server.
 *  - key-space-toy: the /atlas/computed summary plus `collisions: [{form: [a, b, c], members: number[][], minPairNorm,
 *    violations}]`, one per class two or more keys share (members are exponent vectors in the keyed primes' order).
 * Numbers are JSON numbers (every integer is at most 10^9; the key-space W and norms are decimal strings). A completed run never changes, so the response may be
 * cached privately (`Cache-Control: private, max-age=31536000, immutable`). 404 when the run is not an atlas
 * or zero computation or ended without completing; 409 RUN_ACTIVE while it runs; 409 SOURCE_CHANGED when it fails
 * verification; 422 FORMAT_UNSUPPORTED when its report's schema is not one this version reads. Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  try {
    const runId = (await params).runId;
    if (!isUuid(runId)) throw new RiemannContractError("INVALID_ID", "Run ID must be a canonical UUID v4.");
    const { layer } = await atlasLayerFor(runId);
    return riemannJson({ layer }, 200, { "cache-control": "private, max-age=31536000, immutable" });
  } catch (error) { return riemannErrorResponse(error); }
}
