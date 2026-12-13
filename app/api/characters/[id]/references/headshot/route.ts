import { createCharacterHeadshotRouteHandlers } from "@/lib/projects/character-managed-reference-candidate-route-server";
import { projectRegisteredCharacterManagedReference, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = createCharacterHeadshotRouteHandlers();

/**
 * Returns one character's Headshot reference: its state, the latest candidate, its acceptance, the latest Run, any
 * newer retired candidate, and whether this machine can run the package.
 * 404 for an unknown character. A pure evidence projection: it re-hashes the bytes it reports and never advances
 * or reconciles work.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("headshot", handlers.GET, projectRegisteredCharacterManagedReference);