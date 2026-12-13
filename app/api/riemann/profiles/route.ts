import { RiemannContractError, isUuid } from "@/lib/riemann/contracts";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";
import { profileStatus } from "@/lib/riemann/profiles-server";

export const dynamic = "force-dynamic";

/**
 * The installed export profiles (only `adaptive-pcm/v1`) as `{items: [status]}`: identity, format contract, caveats,
 * `state` (not_eligible | eligible_not_admitted | admitted | retired), eligibility read from the newest H-CMP-2
 * qualification run whose report verifies now, the current decision and admission, and — with `?artifactId=` — whether
 * that recorded source may use the profile (an in-profile PCM WAV within the admission's size, read and re-hashed).
 * Writes nothing.
 */
export async function GET(request: Request) {
  try {
    const artifactId = new URL(request.url).searchParams.get("artifactId");
    if (artifactId !== null && !isUuid(artifactId)) throw new RiemannContractError("INVALID_ID", "artifactId must be a canonical UUID v4.");
    return riemannJson({ items: [await profileStatus({ artifactId })] });
  } catch (error) { return riemannErrorResponse(error); }
}
