import { RECIPIENT_FIELDS, listRecipients, recipientView, registerRecipient } from "@/lib/riemann/recipients-server";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Register one PUBLIC age recipient for encrypted exports: JSON `{apiVersion, label, recipient}` with an
 * Idempotency-Key. `recipient` must be a native X25519 `age1…` public key or, for the age-mlkem768x25519/v1 profile,
 * upstream age's hybrid post-quantum `age1pq1…` key (exactly 1,216 bytes; full Bech32 checksum either way); SSH,
 * plugin, passphrase and pasted secret keys are refused with RECIPIENT_INVALID and never echoed, a label containing
 * secret-key text is refused SPEC_INVALID `label_secret_key`, and an already registered recipient is refused rather
 * than duplicated. 201 `{recipient: {recipientId, recipient, fingerprint, shortFingerprint,
 * label, retired, retiredAt, revision, createdAt}}`; the same key and request replay it, a different request is 409.
 * There is no private-identity endpoint: identities are registered by the local operator CLI, never over HTTP.
 */
export async function POST(request: Request) {
  try {
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, RECIPIENT_FIELDS);
    const { recipient } = registerRecipient(body, key);
    return riemannJson({ recipient: recipientView(recipient) }, 201);
  } catch (error) { return riemannErrorResponse(error); }
}

/** Every registered recipient, newest first, active and retired, as `{items}`. Writes nothing. */
export async function GET() {
  try { return riemannJson({ items: listRecipients().map(recipientView) }); }
  catch (error) { return riemannErrorResponse(error); }
}
