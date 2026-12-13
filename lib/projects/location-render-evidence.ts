import type { Location } from "@/lib/projects/types";

export type LocationImageProvenance =
  | "generated"
  | "uploaded-or-legacy"
  | "none";

export interface LocationRenderEvidence {
  readonly provenance: LocationImageProvenance;
  readonly provenanceLabel: string;
  readonly imageRunId: string | null;
  readonly lastRunId: string | null;
  readonly receiptPath: string | null;
}

interface LocationRunReceipt {
  readonly id: string;
  readonly receiptPath: string;
}

interface LocationRunActivity {
  readonly id: string;
  readonly status: string;
}

const ACTIVE_WORKFLOW_PACKAGE_STATUSES = new Set([
  "admitting",
  "queued",
  "claimed",
  "running",
]);

/**
 * Keep the browser attached through the resource-adoption → model-cleanup →
 * terminal-job window. The resource CAS intentionally clears `promptId`
 * before expensive cleanup, so prompt ownership alone is not an in-flight
 * signal once the exact latest Run has adopted or recorded failure.
 */
export function locationWorkflowPackageRunInFlight(
  location: Location,
  projectedRun: LocationRunActivity | null = null,
): boolean {
  const runId = location.lastRenderRunId;
  if (runId && location.promptId === runId) return true;
  return !!runId
    && projectedRun?.id === runId
    && ACTIVE_WORKFLOW_PACKAGE_STATUSES.has(projectedRun.status);
}

/**
 * Read-only evidence for a location's primary establishing image. A failed
 * later attempt may coexist with an older, verified generated image, so image
 * provenance and the latest Run are deliberately separate facts.
 */
export function locationRenderEvidence(
  location: Location,
  projectedRun: LocationRunReceipt | null = null,
): LocationRenderEvidence {
  const lastRunId = location.lastRenderRunId;
  const receiptPath = lastRunId
    ? projectedRun?.id === lastRunId
      ? projectedRun.receiptPath
      : `/runs/${encodeURIComponent(lastRunId)}`
    : null;

  if (!location.image) {
    return {
      provenance: "none",
      provenanceLabel: "No establishing image",
      imageRunId: null,
      lastRunId,
      receiptPath,
    };
  }

  if (location.imageRunId) {
    return {
      provenance: "generated",
      provenanceLabel: "Generated establishing image",
      imageRunId: location.imageRunId,
      lastRunId,
      receiptPath,
    };
  }

  return {
    provenance: "uploaded-or-legacy",
    provenanceLabel: "Uploaded / legacy establishing image",
    imageRunId: null,
    lastRunId,
    receiptPath,
  };
}

/**
 * Everything a cast picker on ANOTHER mounted surface draws for a Location:
 * its name and its adopted establishing image, tagged with the Run that
 * produced that image so a re-render to a new Run is never mistaken for the
 * old one. Equal identities mean no other surface would render differently, so
 * there is nothing to republish.
 */
export function locationCastLibraryIdentity(location: Location): string {
  const image = location.image;
  return JSON.stringify([
    location.name,
    image?.type ?? null,
    image?.subfolder ?? null,
    image?.filename ?? null,
    location.imageRunId,
  ]);
}

/**
 * Claim the ONE shared-cast-library refetch owed for a Location's current
 * state, recording the claim in `published` so the same state never claims
 * twice.
 *
 * A Run adopts an establishing image on the SERVER; the browser only learns
 * about it from a poll tick. But the poll re-delivers the settled record on
 * every 3s tick, and twice per tick (the projection upsert plus the poller's
 * own onUpdate), and it does so before React has re-rendered — so comparing
 * against rendered state would republish two or three times per adoption and
 * then forever. This claim is the dedupe: one adoption, one refetch.
 */
export function claimLocationCastLibraryRepublish(
  published: Map<string, string>,
  location: Location,
): boolean {
  const identity = locationCastLibraryIdentity(location);
  if (published.get(location.id) === identity) return false;
  published.set(location.id, identity);
  return true;
}
