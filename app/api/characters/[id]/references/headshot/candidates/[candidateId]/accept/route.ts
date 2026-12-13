import { createCharacterHeadshotRouteHandlers } from "@/lib/projects/character-managed-reference-candidate-route-server";
import { acceptRegisteredCharacterManagedReference, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createCharacterHeadshotRouteHandlers();

/**
 * Records prompt-free producer acceptance of the latest exact Headshot candidate; this is input acceptance, not a
 * Human Verdict.
 * Body: the hash-only proof `{ candidateId, candidateSha256, exactPromptSha256, intentSha256,
 * sourceSnapshotSha256, targetSlotSnapshotSha256, characterRevision }`; `candidateId` must match the path.
 * 400 for a malformed proof or a path mismatch; 404 for an unknown candidate; 409 when the proof does not name the
 * latest candidate, this machine cannot run the package, or the Source or character changed since preview.
 * Returns the projection with `outcome: "accepted"` or `"already-accepted"`. Writes the acceptance only.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const POST = routeByHostManagedReferenceLane("headshot", handlers.ACCEPT, acceptRegisteredCharacterManagedReference);