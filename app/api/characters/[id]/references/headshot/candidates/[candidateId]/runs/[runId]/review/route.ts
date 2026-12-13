import {
  createCharacterHeadshotOutputRouteHandlers,
} from "@/lib/projects/character-headshot-output-route-server";
import { reviewRegisteredCharacterManagedReferenceRun, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createCharacterHeadshotOutputRouteHandlers();

/**
 * Appends one Human Verdict on a Headshot Run's exact output; it never adopts Character state.
 * Body: `{ characterId, candidateId, runId, outputReceiptEventId, outputSha256, humanAttestation, reviewerId,
 * answers, verdict, note }` and optional `actor` (`human` or `agent`; `humanAttestation` is true exactly for a
 * human). The ids must match the path and `verdict` must be the one the answers derive.
 * 400 for invalid JSON, a malformed review or a path mismatch; 404/409 when the Run output is missing or differs.
 * Returns `{ result, projection }`: 201 when recorded, 200 when this exact review was already recorded.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const POST = routeByHostManagedReferenceLane("headshot", handlers.REVIEW, reviewRegisteredCharacterManagedReferenceRun);