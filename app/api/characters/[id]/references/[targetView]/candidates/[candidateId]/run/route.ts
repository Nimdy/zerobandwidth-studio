import { runRegisteredCharacterManagedReference } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Admits one exact prompt-free, hash-authorized Run of a managed reference view on its accepted candidate.
 * `targetView` is `3q-left`, `3q-right`, `body` or `back` (the literal `side` and `headshot` folders take those
 * URLs), resolved to this machine's live Recipe; any other value is 404.
 * Body: the Run authorization for the path's candidate, `{ candidateId, acceptanceId, candidateSha256,
 * acceptanceSha256, exactPromptSha256, intentSha256, sourceSnapshotSha256, targetSlotSnapshotSha256,
 * characterRevision }`.
 * 400 for a malformed authorization or path mismatch; 409 when the package cannot run here, a Run for this view is
 * already active, or the evidence differs; 503 when admission is held.
 * Copies the accepted Source bytes into Run-owned input, commits the Run with its initial receipt, queues the GPU
 * job and wakes the worker. Returns `{ runId, status, receiptPath, ... }` (202).
 */
export const POST = runRegisteredCharacterManagedReference;
