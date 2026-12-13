import {
  createCharacterSideProfileOutputRouteHandlers,
} from "@/lib/projects/character-side-profile-output-route-server";
import { readRegisteredCharacterManagedReferenceRunOutput, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createCharacterSideProfileOutputRouteHandlers();

/**
 * Serves the exact Side Run output the path digest names, only when its receipt and its bytes both match it.
 * Path `contentSha` is the output's SHA-256. Answers the bytes with `X-Content-SHA256` and a `sha256-` ETag; 404
 * when the output is not found, 409 when its evidence or bytes differ. Writes nothing.
 * On the 5090 this is the literal Qwen Side lane; on a machine whose managed views are not Qwen (the DGX Spark's
 * klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const GET = routeByHostManagedReferenceLane("side", handlers.OUTPUT, readRegisteredCharacterManagedReferenceRunOutput);