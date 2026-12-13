import { FIXTURE_FIELDS, createFixture } from "@/lib/riemann/experiment-server";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Generate one deterministic control fixture on the server: JSON `{apiVersion, generatorId, seed, byteLength}` (seed and
 * byteLength canonical decimal strings) with an Idempotency-Key. The registered generator runs here, bounded by its
 * `maxBytes` (`GET /api/riemann/fixtures/generators`); the bytes are streamed into private storage and published as an
 * immutable "opaque-source" artifact with recorded provenance. 201 `{artifact: {artifactId, sha256, byteLength, kind,
 * owner, provenance: {generatorId, version, seed, byteLength}}}`. The same generator, version, seed and length always
 * give the same SHA-256; the same key and request replay the original artifact, a different request is 409.
 */
export async function POST(request: Request) {
  try {
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, FIXTURE_FIELDS);
    const { artifact } = await createFixture(body, key);
    return riemannJson({ artifact }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}
