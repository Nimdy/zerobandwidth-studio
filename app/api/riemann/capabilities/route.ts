import { riemannCapabilities } from "@/lib/riemann/job-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * What the Riemann Lab can do on the executing host: operations, codecs (raw/v1, zstd/v1 with the runtime's Zstd),
 * the age-x25519/v1 envelope (available only when the pinned age provider verifies now; otherwise its typed reason) and
 * `envelope.profiles`, one `{profileId, available, reason, code}` per encrypted-export profile: age-mlkem768x25519/v1
 * (upstream age's hybrid post-quantum mode) is available only when the verified age reports v1.3.2 or later AND
 * `age-keygen -pq` works on this host. `identities: {count, hasRecoveryIdentity}` (nonsecret), budgets, provider pins
 * and the local proof replay blockers. Starts nothing and downloads nothing; the provider check hashes the pinned
 * executables, and the first check on a host runs `age --version` and a throwaway `age-keygen -pq` in a private
 * temporary directory (removed at once; remembered afterwards).
 */
export async function GET() {
  try { return riemannJson(await riemannCapabilities()); }
  catch (error) { return riemannErrorResponse(error); }
}
