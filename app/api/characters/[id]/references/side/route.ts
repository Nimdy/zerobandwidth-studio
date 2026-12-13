import { createCharacterSideProfileRouteHandlers } from "@/lib/projects/character-side-profile-candidate-route-server";
import { projectRegisteredCharacterManagedReference, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";

const handlers = createCharacterSideProfileRouteHandlers();

/**
 * Returns one character's Side reference: its state, the latest candidate, its acceptance, the latest Run, any
 * newer retired candidate, and whether this machine can run the package.
 * 404 for an unknown character. A pure evidence projection: it re-hashes the bytes it reports and never advances
 * or reconciles work.
 * On the 5090 this is the literal Qwen Side lane; on a machine whose managed views are not Qwen (the DGX Spark's
 * klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("side", handlers.GET, projectRegisteredCharacterManagedReference);