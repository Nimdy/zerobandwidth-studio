import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { cockpitDb } = await import("@/lib/server/sqlite");
const telemetryRoute = await import("@/app/api/telemetry/route");
const logsRoute = await import("@/app/api/logs/route");
const { emitTrace } = await import("@/lib/trace/runtime");
const {
  telemetryAttemptOwnerLabel,
  telemetryAttemptScope,
  WORKFLOW_PACKAGE_TELEMETRY_KINDS,
} = await import("@/lib/qa/telemetry-attempt-scope");

const AT = "2026-07-14T12:00:00.000Z";
const ITEM_RUN = "11111111-1111-4111-8111-111111111111";
const LOCATION_RUN = "22222222-2222-4222-8222-222222222222";
const GHOST_JOB = "33333333-3333-4333-8333-333333333333";

function insertLibraryRun({ runId, resourceType, resourceId }) {
  cockpitDb().prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       payload_json, result_json, created_at, updated_at
     ) VALUES (?, 'workflow-package', 'gpu', 'admitting', '__library__', ?, ?,
               ?, '{}', ?, ?)`,
  ).run(
    runId,
    resourceType,
    resourceId,
    JSON.stringify({ resource: { type: resourceType, id: resourceId } }),
    AT,
    AT,
  );
}

function insertAttempt({
  id,
  jobId,
  kind,
  projectId = null,
  entityId,
  entityName,
}) {
  cockpitDb().prepare(
    `INSERT INTO telemetry_render_attempts (
       id, job_id, kind, project_id, shot_id, shot_label, status,
       context_json, artifact_keyframe_json, artifact_clip_json,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'succeeded', '{}', '{}', '{}', ?, ?)`,
  ).run(id, jobId, kind, projectId, entityId, entityName, AT, AT);
}

function insertReceiptEvent(runId) {
  cockpitDb().prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link,
       state, payload_sha256, payload_json, recorded_at
     ) VALUES (1, ?, 'initial:intent', ?, 'receipt-bridge-test', 'intent',
               'present', ?, '{"contractVersion":1}', ?)`,
  ).run("a".repeat(64), runId, "b".repeat(64), AT);
}

test.before(() => {
  insertLibraryRun({
    runId: ITEM_RUN,
    resourceType: "item",
    resourceId: "item-with-full-resource-identity",
  });
  insertLibraryRun({
    runId: LOCATION_RUN,
    resourceType: "location",
    resourceId: "location-without-receipt",
  });
  insertReceiptEvent(ITEM_RUN);

  insertAttempt({
    id: "item-attempt",
    jobId: ITEM_RUN,
    kind: "workflow-package",
    entityId: "item-with-full-resource-identity",
    entityName: "Silver relay",
  });
  insertAttempt({
    id: "location-attempt",
    jobId: LOCATION_RUN,
    kind: "workflow-package-location",
    entityId: "location-without-receipt",
    entityName: "Glass atrium",
  });
  insertAttempt({
    id: "prompt-shaped-but-not-a-run",
    jobId: GHOST_JOB,
    kind: "workflow-package",
    entityId: "ghost-item",
    entityName: "Prompt-only telemetry from /home/alice/private/input.png",
  });
  insertAttempt({
    id: "project-keyframe-attempt",
    jobId: "missing-project-run",
    kind: "workflow-package-project-keyframe",
    projectId: "project-full-identity",
    entityId: "shot-full-identity",
    entityName: "Shot full identity",
  });

  emitTrace({
    source: "workflow-package",
    kind: "job.succeeded",
    level: "good",
    message: "Exact Workflow Package Run settled.",
    jobId: ITEM_RUN,
    promptId: "comfy-prompt-full-identity",
  });
});

test("the three current Workflow Package telemetry variants have explicit scope", () => {
  assert.deepEqual(WORKFLOW_PACKAGE_TELEMETRY_KINDS, [
    "workflow-package",
    "workflow-package-location",
    "workflow-package-project-keyframe",
  ]);
  assert.equal(telemetryAttemptScope("workflow-package", null), "library");
  assert.equal(telemetryAttemptScope("workflow-package-location", null), "library");
  assert.equal(
    telemetryAttemptScope("workflow-package-project-keyframe", null),
    "project",
  );
  assert.equal(
    telemetryAttemptOwnerLabel({
      scope: "library",
      projectName: null,
      projectId: null,
    }),
    "library resource",
  );
  assert.equal(
    telemetryAttemptOwnerLabel({
      scope: "library",
      projectName: null,
      projectId: "__library__",
    }),
    "library resource",
  );
});

test("telemetry joins full Run/resource identity without promoting prompt-shaped ids", async () => {
  const response = await telemetryRoute.GET(
    new Request("http://localhost/api/telemetry?limit=20"),
  );
  assert.equal(response.status, 200);
  const payload = await response.json();

  const item = payload.forensics.cases.find((entry) => entry.id === "item-attempt");
  assert.equal(item.scope, "library");
  assert.deepEqual(item.run, {
    id: ITEM_RUN,
    kind: "workflow-package",
    projectId: "__library__",
    shotId: null,
    resourceType: "item",
    resourceId: "item-with-full-resource-identity",
    receiptPath: `/runs/${ITEM_RUN}`,
  });

  const location = payload.forensics.cases.find(
    (entry) => entry.id === "location-attempt",
  );
  assert.equal(location.scope, "library");
  assert.equal(location.run.id, LOCATION_RUN);
  assert.equal(location.run.resourceType, "location");
  assert.equal(location.run.receiptPath, null);

  const ghost = payload.forensics.cases.find(
    (entry) => entry.id === "prompt-shaped-but-not-a-run",
  );
  assert.equal(ghost.scope, "library");
  assert.equal(ghost.run, null, "telemetry job_id alone must not manufacture a Run");

  const project = payload.forensics.cases.find(
    (entry) => entry.id === "project-keyframe-attempt",
  );
  assert.equal(project.scope, "project");
  assert.equal(project.projectId, "project-full-identity");
  assert.equal(project.run, null);
});

test("Logs exposes full durable ids and links only jobs with receipt evidence", async () => {
  const response = await logsRoute.GET();
  assert.equal(response.status, 200);
  const payload = await response.json();

  const itemJob = payload.jobs.find((entry) => entry.id === ITEM_RUN);
  assert.equal(itemJob.id, ITEM_RUN);
  assert.equal(itemJob.resourceType, "item");
  assert.equal(itemJob.resourceId, "item-with-full-resource-identity");
  assert.equal(itemJob.receiptPath, `/runs/${ITEM_RUN}`);

  const locationJob = payload.jobs.find((entry) => entry.id === LOCATION_RUN);
  assert.equal(locationJob.id, LOCATION_RUN);
  assert.equal(locationJob.receiptPath, null);

  const trace = payload.trace.find((entry) => entry.jobId === ITEM_RUN);
  assert.equal(trace.jobId, ITEM_RUN);
  assert.equal(trace.promptId, "comfy-prompt-full-identity");
  assert.equal(trace.receiptPath, `/runs/${ITEM_RUN}`);

  const event = payload.events.find((entry) => entry.jobId === ITEM_RUN);
  assert.equal(event.jobId, ITEM_RUN);
  assert.equal(event.receiptPath, `/runs/${ITEM_RUN}`);
});

test("Telemetry and Logs UI preserve the anomaly-only and full-id truth boundaries", () => {
  const telemetrySource = readFileSync(
    new URL("../components/telemetry/telemetry-dashboard.tsx", import.meta.url),
    "utf8",
  );
  const logsSource = readFileSync(
    new URL("../components/logs-view.tsx", import.meta.url),
    "utf8",
  );

  /*
   * COMMENTS STRIPPED BEFORE MATCHING (AGENTS.md rule 8, 2026-08-30).
   *
   * What this guard protects is real: the dashboard used to label an attempt
   * whose owner it could not resolve as a "deleted project" -- asserting a fact
   * it did not have. `telemetryAttemptOwnerLabel` replaced that with what the
   * row actually knows, and this line stops the old habit coming back.
   *
   * But it read the whole file as code, so it also fired on a COMMENT that
   * explains why a bug mattered, in a file whose subject is telemetry rows from
   * projects that no longer exist. That is rule 8's exact failure -- a guard
   * flagging its own prose -- and rule 11 says the answer is never to reword the
   * comment until the matcher is satisfied.
   *
   * So the negative reads code only, and it is paired with the POSITIVE form of
   * the same rule, which is what rule 8 asks for: the label helper must be the
   * thing rendering the owner.
   */
  const codeOnly = telemetrySource
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(codeOnly, /["'`][^"'`]*deleted project/i);
  assert.match(codeOnly, /telemetryAttemptOwnerLabel\(selected\)/);
  assert.match(telemetrySource, /anomaly dashboard is read-only/i);
  assert.match(telemetrySource, /c\.run\?\.receiptPath/);
  assert.match(telemetrySource, /telemetry job_id did not join the durable job ledger/);
  assert.doesNotMatch(logsSource, /jobId\.slice\(0, 8\)/);
  assert.match(logsSource, /Run \{jobId\}/);
  assert.match(logsSource, /prefetch=\{false\}/);
});

test("Telemetry redacts private host paths at its public response boundary", async () => {
  const response = await telemetryRoute.GET(
    new Request("http://localhost/api/telemetry?limit=20"),
  );
  assert.equal(response.status, 200);
  const serialized = JSON.stringify(await response.json());

  assert.doesNotMatch(serialized, /\/home\/alice/);
  assert.match(serialized, /\[private-path\]/);
});

test("a shot's telemetry link resolves to that shot or to nothing, never to a substitute", () => {
  /*
   * The Shot panel links to /telemetry?shot=<id>. When that shot had no case in
   * the window, the dashboard set a note saying so and then FELL THROUGH to the
   * default auto-select, landing on `cases[0]` -- the head of a rig-wide
   * priority queue sorted with `critical` above date, where critical is only
   * reachable through `status === "failed"`.
   *
   * Measured on the live database 2026-08-30: of the newest 200 attempts, 29
   * are live and 163 belong to deleted projects, and ALL FOUR failed attempts
   * in the whole table are deleted projects'. So a producer clicking their own
   * shot's telemetry was put, deterministically, on a stranger's failed render
   * while reading a note that said their shot was not found.
   *
   * Two other paths in that file already refuse to substitute, and one says why:
   * "selecting a random other case instead would silently lie". Three copies of
   * one rule, and the copy with no test was the wrong one (AGENTS.md 8a).
   */
  const source = readFileSync(
    new URL("../components/telemetry/telemetry-dashboard.tsx", import.meta.url),
    "utf8",
  );
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  // ONE copy of the rule. This is the assertion that would have caught the bug:
  // the lookup lived in three places and only two of them refused to substitute.
  const lookups = [...code.matchAll(/\.find\(\(c\) => c\.shotId === /g)];
  assert.equal(
    lookups.length,
    1,
    `the shot-to-case lookup must exist exactly once (in resolveShotCase); found ${lookups.length}`,
  );
  assert.match(code, /const resolveShotCase = \(/, "the shared resolver must exist");

  // The deep-link miss must not fall through, and must STAY missed: a bare
  // return is not enough, because deepLinkShot is nulled on the first pass and
  // the next 5s poll would reach the auto-select anyway.
  assert.match(code, /deepLinkMissed\.current = true;\s*return;/,
    "a missed deep link must record the miss and stop");
  assert.match(code, /!deepLinkMissed\.current\s*&&/,
    "the default auto-select must be suppressed while a deep link is unresolved");
  // ...and a deliberate selection must clear it, or the dashboard stays stuck.
  assert.match(code, /deepLinkMissed\.current = false;/,
    "choosing a case explicitly must clear the missed flag");
});
