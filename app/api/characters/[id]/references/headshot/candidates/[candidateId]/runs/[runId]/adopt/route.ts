import {
  createCharacterHeadshotAdoptionRouteHandlers,
} from "@/lib/projects/character-headshot-adoption-route-server";
import { adoptRegisteredCharacterManagedReferenceRun, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createCharacterHeadshotAdoptionRouteHandlers();

/**
 * Explicitly adopts one approved Headshot Run output; review alone never calls this route.
 * Body: the adoption proof (`version`, `characterId`, `characterRevision`, `candidateId`, `acceptanceId`, `runId`,
 * the candidate, acceptance, output, Human Review and snapshot hashes, `humanAdoptionAttestation`, `adopterId`)
 * and optional `actor`; the ids must match the path.
 * 400 for invalid JSON, a malformed proof or a path mismatch; 404 when the evidence or character is gone; 409
 * unless the Human Review passed and was approved, or when the evidence or character changed.
 * Writes the view and its provenance on the character (archiving any view it replaces) and the adoption record;
 * never moves the selected Source Artifact. 201 when adopted, 200 when already adopted.
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const POST = routeByHostManagedReferenceLane("headshot", handlers.ADOPT, adoptRegisteredCharacterManagedReferenceRun);