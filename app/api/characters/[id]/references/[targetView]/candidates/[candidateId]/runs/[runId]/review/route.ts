import { reviewRegisteredCharacterManagedReferenceRun } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Records one Human Review of a managed reference Run's exact output; it never adopts anything.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Body: `{ characterId, candidateId, runId, outputReceiptEventId, outputSha256, humanAttestation, reviewerId,
 * answers, verdict, note }` and optional `actor` (`human` or `agent`; `humanAttestation` is true exactly for a
 * human). The ids must match the path and `verdict` must be the one the answers derive.
 * 400 for invalid JSON, a malformed review or a path mismatch; 404/409 when the Run output is missing or differs.
 * Returns `{ result, projection }`: 201 when recorded, 200 when this exact review was already recorded.
 */
export const POST = reviewRegisteredCharacterManagedReferenceRun;
