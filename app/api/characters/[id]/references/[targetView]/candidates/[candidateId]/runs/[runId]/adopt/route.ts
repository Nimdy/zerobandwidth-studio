import { adoptRegisteredCharacterManagedReferenceRun } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Adopts one reviewed Run output as the character's managed reference view; review alone never calls this route.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Body: the adoption proof (`version`, `characterId`, `characterRevision`, `candidateId`, `acceptanceId`, `runId`,
 * the candidate, acceptance, output, Human Review and snapshot hashes, `humanAdoptionAttestation`, `adopterId`)
 * and optional `actor`; the ids must match the path.
 * 400 for invalid JSON, a malformed proof or a path mismatch; 404 when the evidence or character is gone; 409
 * unless the Human Review passed and was approved, or when the evidence or character changed.
 * Writes the view and its provenance on the character (archiving any view it replaces) and the adoption record;
 * never moves the selected Source Artifact. 201 when adopted, 200 when already adopted.
 */
export const POST = adoptRegisteredCharacterManagedReferenceRun;
