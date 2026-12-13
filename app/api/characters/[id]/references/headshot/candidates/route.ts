import { createCharacterHeadshotRouteHandlers } from "@/lib/projects/character-managed-reference-candidate-route-server";
import { issueRegisteredCharacterManagedReference, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createCharacterHeadshotRouteHandlers();

/**
 * Issues one immutable Headshot candidate: a preview of the exact Source, intent and package a Run would bind.
 * Body: `{}`, or `{ seed: "another" | <integer> }` where the Recipe composes its prompt (400 where it binds a
 * fixed seed); on the klein lane also `{ exactPrompt }`, the artist's words.
 * 400 for a body it cannot parse; 404 for an unknown character; 409 when this machine cannot run the package or
 * the Source is ineligible or has drifted; 503 when the exact package is not in the catalog.
 * Returns the projection with `outcome: "issued"` (201). Writes the candidate only: no Run, receipt or GPU work.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const POST = routeByHostManagedReferenceLane("headshot", handlers.ISSUE, issueRegisteredCharacterManagedReference);