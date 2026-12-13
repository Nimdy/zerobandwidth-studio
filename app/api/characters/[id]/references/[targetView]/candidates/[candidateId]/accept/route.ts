import { acceptRegisteredCharacterManagedReference } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Records producer acceptance of the latest exact candidate for a managed reference view; this is input
 * acceptance, not a Human Verdict.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Body: the hash-only proof `{ candidateId, candidateSha256, exactPromptSha256, intentSha256,
 * sourceSnapshotSha256, targetSlotSnapshotSha256, characterRevision }`; `candidateId` must match the path.
 * 400 for a malformed proof or a path mismatch; 404 for an unknown candidate; 409 when the proof does not name the
 * latest candidate, this machine cannot run the package, or the Source or character changed since preview.
 * Returns the projection with `outcome: "accepted"` or `"already-accepted"`. Writes the acceptance only.
 */
export const POST = acceptRegisteredCharacterManagedReference;
