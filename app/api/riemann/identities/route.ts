import { listIdentityRecords } from "@/lib/riemann/crypto/identities-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * The identities registered on this host, NONSECRET VIEW ONLY: `{items: [{identityId, label, recipient, fingerprint,
 * synthetic, createdAt, kind?}]}` — the public recipient each identity opens, never a key, path or authorization;
 * `kind: "mlkem768x25519"` appears only on a hybrid post-quantum identity (age1pq1… recipient). Read-only:
 * no route registers, uploads, exports or reveals an identity. Registration is a local operator action
 * (`node --experimental-strip-types scripts/riemann/identity.mjs register <file> --label <label>`).
 */
export async function GET() {
  try {
    const items = (await listIdentityRecords()).map((record) => ({
      identityId: record.identityId, label: record.label, recipient: record.recipient, fingerprint: record.fingerprint,
      synthetic: record.synthetic, createdAt: record.createdAt,
      // Additive: only a hybrid post-quantum identity carries `kind` (its recipient starts age1pq1); a native X25519
      // identity's item keeps exactly its original keys.
      ...(record.kind ? { kind: record.kind } : {}),
    }));
    return riemannJson({ items });
  } catch (error) { return riemannErrorResponse(error); }
}
