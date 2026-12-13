/**
 * Recovery fence for the telemetry dashboard.
 *
 * Captured telemetry remains available for inspection, but opening the dashboard must
 * not migrate ambiguous legacy events or manufacture advice from contaminated
 * history. Remove this fence only through a new evidence epoch with provenance
 * checks and an explicit migration plan.
 */
export const TELEMETRY_RECOVERY_POLICY = {
  active: true,
  evidenceEpoch: "telemetry-evidence-v1:2026-07-13",
  legacyJsonlImport: "quarantined",
  generatedRecommendations: "quarantined",
  recommendationActions: "quarantined",
  nextAttemptAnalysis: "confounded-observation-only",
} as const;

/*
 * TELEMETRY_RECOMMENDATION_QUARANTINE_MESSAGE was removed on 2026-08-23 with
 * `POST /api/telemetry/recommendation`, its only consumer. That route was an
 * unconditional 409 with no client anywhere in the tree.
 *
 * TELEMETRY_RECOVERY_POLICY below STAYS: the telemetry dashboard renders it
 * (lib/qa/intelligence.ts:2696), so it is a live projection, not a fence for a
 * route that no longer exists.
 */
