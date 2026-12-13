import { readRegisteredCharacterManagedReferenceRunOutput } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Serves one managed reference Run's exact output image, only when the path digest matches its receipt and the
 * bytes re-hash to it.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Path `contentSha` is the output's SHA-256. Answers the bytes with `X-Content-SHA256` and a `sha256-` ETag; 404
 * when the output is not found, 409 when its evidence or bytes differ. Writes nothing.
 */
export const GET = readRegisteredCharacterManagedReferenceRunOutput;
