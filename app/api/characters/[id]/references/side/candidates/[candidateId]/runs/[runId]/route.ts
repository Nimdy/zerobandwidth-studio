import {
  createCharacterSideProfileOutputRouteHandlers,
} from "@/lib/projects/character-side-profile-output-route-server";
import { projectRegisteredCharacterManagedReferenceRun, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createCharacterSideProfileOutputRouteHandlers();

/**
 * Reads one immutable Side output candidate and its current Human Review evidence; no review is recorded here.
 * Returns the Run's immutable output candidate: its output receipt, a content-addressed `output.href`, the Human
 * Review protocol and any recorded review, with `status` `awaiting-human-review` or `reviewed`.
 * 404 when the Run or its output is not found; 409 when the receipt or review evidence does not match.
 * Records no review; writes nothing.
 * On the 5090 this is the literal Qwen Side lane; on a machine whose managed views are not Qwen (the DGX Spark's
 * klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("side", handlers.PROJECT, projectRegisteredCharacterManagedReferenceRun);