import { computedAtlas } from "@/lib/riemann/research-lanes-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * The atlas's computed layers: `{zeros, domain, hardyZ, primeCounting, primeCounts}`, each the latest COMPLETED run of
 * its computation kind whose report verifies (stored bytes re-hashed, every record and check re-checked), or null.
 *  - `zeros`: `{runId, completedAt, count, maxT, method, maxUncertainty, countChecks: [{T, formulaN, foundN, ok}],
 *    items: [{index, t, uncertainty}] (the first 100), artifactId}`.
 *  - `domain`: `{runId, completedAt, sigma, t, width, height, maxError, cellsOverErrorThreshold, layerUrl}`.
 *  - `hardyZ`: `{runId, completedAt, t, samples, zeroCount, layerUrl}`.
 *  - `primeCounting`: `{runId, completedAt, xMax, samples, layerUrl}`.
 *  - `primeCounts`: always null (the earlier member; `primeCounting` supersedes it).
 *  - `keySpaceCertificate` (H-ZK-4, 2026-12-03): `{runId, completedAt, setId, scheme, variant, pBits, pMod8, nKeyed,
 *    keyCount, log2Keys, log2W, log2Bound, marginBits, certified, level, agreesWithRecord, recordedRun, outcome,
 *    layerUrl}`; the server re-derives every level of the certificate before serving it.
 *  - `keySpaceToy` (H-ZK-4): `{runId, completedAt, p, family, ells, keys, keysPlaced, classes, classNumber,
 *    collidingPairs, violations, minCollisionN, W, log2W, log2Bound, marginBits, certified, level, outcome, layerUrl}`.
 * `layerUrl` is GET /api/riemann/atlas/layers/[runId]. Computed values are careful double-precision numerics with
 * stated or estimated errors (ψ(x) is a certified enclosure), not a verification of RH; the key-space values are exact
 * integers and not a hardness or post-quantum security claim. Writes nothing.
 */
export async function GET() {
  try { return riemannJson(await computedAtlas()); }
  catch (error) { return riemannErrorResponse(error); }
}
