import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const source = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("Director and Telemetry surfaces do not present operational telemetry as a Generation Receipt", () => {
  const badge = source("components/director/director-badge.tsx");
  assert.doesNotMatch(badge, /shot receipts/i);
  assert.match(badge, /shot telemetry/i);
  assert.doesNotMatch(badge, /Current evidence ledger/i);
  assert.match(badge, /Current advisor ledger/i);

  const telemetryPage = source("app/telemetry/page.tsx");
  assert.doesNotMatch(telemetryPage, /pipeline['’]s receipts/i);
  assert.match(telemetryPage, /operational telemetry/i);

  /*
   * `lib/qa/telemetry-recovery.ts` no longer holds any producer-facing prose.
   * The sentence this asserted - "Captured telemetry remains read-only" - lived
   * in TELEMETRY_RECOMMENDATION_QUARANTINE_MESSAGE, which was removed on
   * 2026-08-23 with POST /api/telemetry/recommendation, its only consumer.
   *
   * The CLAIM survives as structure rather than wording: the policy the
   * dashboard renders still declares recommendation writes quarantined, which is
   * the same statement in a form a rewording cannot silently drop. The
   * doesNotMatch stays, because "these are receipts" must never appear here
   * whatever else the file says.
   */
  const recovery = source("lib/qa/telemetry-recovery.ts");
  assert.doesNotMatch(recovery, /Raw receipts|The receipts remain/i);
  assert.match(recovery, /recommendationActions: "quarantined"/);
  assert.match(recovery, /generatedRecommendations: "quarantined"/);

  const service = source("lib/director/service.ts");
  assert.doesNotMatch(service, /receipts themselves are lossy|receipt writes failed/i);
  assert.match(service, /telemetry writes failed/i);

  const capabilities = source("lib/director/capabilities.ts");
  assert.match(capabilities, /Open the Run['’]s Generation Receipt/i);
  assert.match(capabilities, /Logs \/ Telemetry only for anomaly context/i);

  const palette = source("components/command-palette.tsx");
  assert.doesNotMatch(palette, /keywords:\s*["'][^"']*receipts/i);
});
