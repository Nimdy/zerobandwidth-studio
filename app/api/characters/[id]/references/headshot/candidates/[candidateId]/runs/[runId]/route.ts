import {
  createCharacterHeadshotOutputRouteHandlers,
} from "@/lib/projects/character-headshot-output-route-server";
import { projectRegisteredCharacterManagedReferenceRun, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createCharacterHeadshotOutputRouteHandlers();

/**
 * Reads one immutable Headshot output candidate and its current Human Review evidence; no review is recorded here.
 * Returns the Run's immutable output candidate: its output receipt, a content-addressed `output.href`, the Human
 * Review protocol and any recorded review, with `status` `awaiting-human-review` or `reviewed`.
 * 404 when the Run or its output is not found; 409 when the receipt or review evidence does not match.
 * Records no review; writes nothing.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("headshot", handlers.PROJECT, projectRegisteredCharacterManagedReferenceRun);