import {
  createCharacterHeadshotWorkflowPackageRouteHandlers,
} from "@/lib/projects/character-headshot-workflow-package-route-server";
import { runRegisteredCharacterManagedReference, routeByHostManagedReferenceLane } from "@/lib/projects/character-managed-reference-lifecycle-route-server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handlers = createCharacterHeadshotWorkflowPackageRouteHandlers();

/**
 * Admits one exact prompt-free, hash-authorized Character Headshot Run on the accepted candidate.
 * Body: the Run authorization for the path's candidate, `{ candidateId, acceptanceId, candidateSha256,
 * acceptanceSha256, exactPromptSha256, intentSha256, sourceSnapshotSha256, targetSlotSnapshotSha256,
 * characterRevision }`.
 * 400 for a malformed authorization or path mismatch; 409 when the package cannot run here, a Run for this view is
 * already active, or the evidence differs; 503 when admission is held.
 * Copies the accepted Source bytes into Run-owned input, commits the Run with its initial receipt, queues the GPU
 * job and wakes the worker. Returns `{ runId, status, receiptPath, ... }` (202).
 * On the 5090 this is the literal Qwen Headshot lane; on a machine whose managed views are not Qwen (the DGX
 * Spark's klein set) the registered lifecycle serves it with that machine's live definition.
 */
export const POST = routeByHostManagedReferenceLane("headshot", handlers.RUN, runRegisteredCharacterManagedReference);