import { readRegisteredCharacterManagedReferenceCandidateMedia } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Serves one image a managed reference candidate binds, only when its bytes match the candidate's recorded digest.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Path `role`: `source`, `supporting` (query `supportingIndex` 0 to 2, default 0) or `target`; another role is
 * 404, a bad index 400. Answers the bytes with `X-Content-SHA256` and a `sha256-` ETag. Writes nothing.
 */
export const GET = readRegisteredCharacterManagedReferenceCandidateMedia;
