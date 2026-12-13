import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { mkShot } from "./helpers.mjs";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "director-run-settings-"));
const dbPath = path.join(tmp, "cockpit.db");
process.env.COCKPIT_DB_PATH = dbPath;

const { cockpitDb } = await import("@/lib/server/sqlite");
const receiptLedger = await import("@/lib/receipts/ledger");
const receiptTypes = await import("@/lib/receipts/types");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const {
  answerDirectorRunSettingsQuestion,
  isRunSettingsQuestion,
} = await import("@/lib/director/run-settings-evidence");

const db = cockpitDb();
const EPOCH = "generation-receipt-v1:2026-07-13";
const AT = "2026-07-14T12:00:00.000Z";
const PROJECT_ID = "project-1";
const SHOT_ID = "shot-1";
const RAW_SOURCE_SHA256 = "a".repeat(64);
const SOURCE_GRAPH_SHA256 = "b".repeat(64);
const RESOURCE_SOURCE_SHA256 = "c".repeat(64);
const OUTPUT_SHA256 = "d".repeat(64);
const EXECUTED_PROMPT = "The exact prompt that crossed the queue boundary.";

const resource = {
  type: "project-keyframe",
  id: SHOT_ID,
  sourceSnapshot: {
    version: 1,
    projectId: PROJECT_ID,
    shotId: SHOT_ID,
    rawPrompt: EXECUTED_PROMPT,
  },
  sourceSha256: RESOURCE_SOURCE_SHA256,
};

const bindings = [
  { slotId: "prompt", value: EXECUTED_PROMPT },
  { slotId: "seed", value: 42 },
  { slotId: "width", value: 1280 },
  { slotId: "height", value: 704 },
  { slotId: "outputPrefix", value: "keyframe/projects/project-1/shots/shot-1" },
];

const slots = bindings.map((binding, index) => ({
  name: binding.slotId,
  path: [String(index + 1), "inputs", binding.slotId],
  expected: binding.value,
}));

const graph = Object.fromEntries(
  slots.map((slot, index) => [
    String(index + 1),
    { class_type: "FixtureNode", inputs: { [slot.name]: slot.expected } },
  ]),
);
const graphSha256 = stableJsonSha256(graph);

function workflowPackagePayload() {
  return {
    contractVersion: 1,
    evidenceEpoch: EPOCH,
    resource,
    intent: {},
    recipe: { id: "project-keyframe-plain", version: "1" },
    package: {
      artifactId: "z-image-turbo",
      expectedRevisionId: `z-image-turbo@sha256:${RAW_SOURCE_SHA256}`,
    },
    bindings,
    engine: "z-image",
    output: {
      role: "generated-image",
      mediaKind: "image",
      cardinality: "one",
    },
  };
}

function insertRun(runId, { status = "succeeded" } = {}) {
  db.prepare(
    `INSERT INTO cockpit_jobs (
       id, kind, job_class, status, project_id, resource_type, resource_id,
       shot_id, stage, mode, payload_json, result_json, created_at, updated_at,
       started_at, finished_at
     ) VALUES (?, 'workflow-package', 'gpu', 'admitting', ?, 'project-keyframe', ?, ?,
               'keyframe', 'normal', ?, '{}', ?, ?, ?, ?)`,
  ).run(
    runId,
    PROJECT_ID,
    SHOT_ID,
    SHOT_ID,
    JSON.stringify(workflowPackagePayload()),
    AT,
    AT,
    AT,
    null,
  );
  if (status !== "admitting") {
    db.prepare(
      "UPDATE cockpit_jobs SET status = ?, updated_at = ?, finished_at = ? WHERE id = ?",
    ).run(status, AT, status === "succeeded" ? AT : null, runId);
  }
}

function packageEvidence() {
  return {
    contractVersion: 1,
    packageId: "z-image-turbo",
    revisionId: `z-image-turbo@sha256:${RAW_SOURCE_SHA256}`,
    rawSourceSha256: RAW_SOURCE_SHA256,
    sourceGraphSha256: SOURCE_GRAPH_SHA256,
    resource,
  };
}

function initializeReceipt(runId, { complete, executedGraph = graph }) {
  receiptLedger.initializeGenerationReceipt({
    runId,
    evidenceEpoch: EPOCH,
    recordedAt: AT,
    evidence: {
      intent: {
        state: "present",
        payload: { contractVersion: 1, request: "Render the stored Shot." },
      },
      "workflow-package": {
        state: "present",
        payload: packageEvidence(),
      },
      "declared-bindings": {
        state: "present",
        payload: { contractVersion: 1, slots },
      },
      ...(complete
        ? {
            "submitted-graph": {
              state: "present",
              payload: { contractVersion: 1, graphSha256, graph },
            },
            "executed-graph": {
              state: "present",
              payload: {
                contractVersion: 1,
                graphSha256: stableJsonSha256(executedGraph),
                graph: executedGraph,
              },
            },
            "input-artifact": {
              state: "not-applicable",
              payload: { reason: "This Recipe declares no input artifact." },
            },
            "output-artifact": {
              state: "present",
              payload: {
                contractVersion: 1,
                artifactId: `sha256:${OUTPUT_SHA256}`,
                sha256: OUTPUT_SHA256,
                byteLength: 12345,
                mediaKind: "image",
                locator: { filename: "exact-output.png", type: "output" },
              },
            },
          }
        : {}),
    },
  });
}

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("a settings question reports the executed Run, never later mutable Shot fields", () => {
  const runId = "complete-settings-run";
  insertRun(runId);
  initializeReceipt(runId, { complete: true });
  const shot = {
    ...mkShot({
      id: SHOT_ID,
      prompt: "A MUTATED prompt that the Run never saw.",
      clipRunId: null,
    }),
    seed: 999999,
    keyframeRunId: runId,
  };
  const beforeBytes = fs.readFileSync(dbPath);
  const beforeMtime = fs.statSync(dbPath).mtimeMs;

  assert.equal(isRunSettingsQuestion("what settings did this use?"), true);
  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot,
    text: "what settings did this use?",
    selectedRunId: null,
  });

  assert.equal(answer.evidence.state, "complete");
  assert.equal(answer.evidence.runId, runId);
  assert.deepEqual(
    answer.evidence.settings.map(({ name, value }) => [name, value]),
    slots.map(({ name, expected }) => [name, expected]),
  );
  assert.doesNotMatch(answer.text, /MUTATED|999999/);
  assert.match(answer.text, new RegExp(EXECUTED_PROMPT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.equal(answer.evidence.graphs.executedSha256, graphSha256);
  assert.equal(answer.evidence.artifacts[0].sha256, OUTPUT_SHA256);
  assert.match(answer.evidence.sources.events[0].eventId, /^[a-f0-9]{64}$/);
  assert.match(answer.evidence.sources.events[0].payloadSha256, /^[a-f0-9]{64}$/);
  assert.equal(answer.evidence.receiptPath, `/runs/${runId}`);

  assert.deepEqual(fs.readFileSync(dbPath), beforeBytes);
  assert.equal(fs.statSync(dbPath).mtimeMs, beforeMtime);
});

test("steps, CFG, and model questions disclose the Declared Slot boundary", () => {
  const runId = "fixed-workflow-settings-run";
  insertRun(runId);
  initializeReceipt(runId, { complete: true });

  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot: null,
    text: "What sampler steps, CFG, and model did this Run use?",
    selectedRunId: runId,
  });

  assert.equal(isRunSettingsQuestion("What sampler steps, CFG, and model did this Run use?"), true);
  assert.equal(answer.evidence.state, "complete");
  assert.match(answer.text, /^Receipt-backed Declared Slot values/);
  assert.match(
    answer.text,
    /Unknown here: workflow-owned fixed parameters that are not Declared Slots, including sampler steps, CFG, and model, are not surfaced by this explainer\./,
  );
  assert.doesNotMatch(answer.text, /Exact receipt-backed Run settings/);
});

test("no exact Run link is explicit unknown and never falls back to Shot settings", () => {
  const shot = {
    ...mkShot({
      id: SHOT_ID,
      prompt: "This current prompt is not execution evidence.",
      clipRunId: null,
    }),
    seed: 777,
    keyframeRunId: null,
  };
  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot,
    text: "what settings did this use?",
  });
  assert.equal(answer.evidence.state, "run-not-linked");
  assert.equal(answer.evidence.runId, null);
  assert.match(answer.text, /^Unknown/);
  assert.doesNotMatch(answer.text, /current prompt|777/i);
  assert.match(answer.text, /No current Shot prompt, seed, engine, duration/i);
});

test("a linked Run missing from the immutable ledger is explicit unknown", () => {
  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot: null,
    text: "which settings did this Run use?",
    selectedRunId: "missing-run",
  });
  assert.equal(answer.evidence.state, "run-not-found");
  assert.equal(answer.evidence.runId, "missing-run");
  assert.equal(answer.evidence.receiptUnavailableReason, "run-not-found");
  assert.match(answer.text, /^Unknown/);
});

test("a legacy Run without receipt events cannot claim executed settings", () => {
  const runId = "legacy-settings-run";
  insertRun(runId);
  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot: null,
    text: "show the settings this Run used",
    selectedRunId: runId,
  });
  assert.equal(answer.evidence.state, "legacy-unreceipted");
  assert.equal(answer.evidence.receiptStatus, "legacy-unreceipted");
  assert.match(answer.text, /^Unknown/);
  assert.match(answer.text, /legacy\/unreceipted/i);
});

test("a corrupt Generation Receipt is quarantined as unknown", () => {
  const runId = "corrupt-settings-run";
  insertRun(runId);
  const payloadSha256 = stableJsonSha256(null);
  const content = receiptTypes.generationReceiptEventContent({
    runId,
    evidenceEpoch: EPOCH,
    eventKey: "initial:intent",
    link: "intent",
    state: "missing",
    payloadSha256,
  });
  db.prepare(
    `INSERT INTO generation_receipt_events (
       schema_version, event_id, event_key, run_id, evidence_epoch, link, state,
       payload_sha256, payload_json, recorded_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    content.schemaVersion,
    stableJsonSha256(content),
    content.eventKey,
    runId,
    content.evidenceEpoch,
    content.link,
    content.state,
    payloadSha256,
    '"tampered"',
    AT,
  );

  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot: null,
    text: "what settings did this Run use?",
    selectedRunId: runId,
  });
  assert.equal(answer.evidence.state, "receipt-corrupt");
  assert.equal(answer.evidence.receiptUnavailableReason, "receipt-corrupt");
  assert.match(answer.text, /^Unknown/);
  assert.match(answer.evidence.reason, /hash mismatch|corrupt/i);
});

test("a canonical but incomplete receipt cannot promote prepared values to executed facts", () => {
  const runId = "incomplete-settings-run";
  insertRun(runId);
  initializeReceipt(runId, { complete: false });

  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot: null,
    text: "what settings did this Run use?",
    selectedRunId: runId,
  });
  assert.equal(answer.evidence.state, "receipt-incomplete");
  assert.equal(answer.evidence.receiptStatus, "available");
  assert.equal(answer.evidence.graphs.executedSha256, null);
  assert.match(answer.text, /^Unknown/);
  assert.match(answer.evidence.reason, /lacks a successful Run state or present/i);
});

test("declared settings that disagree with the executed graph are corrupt, not explained as facts", () => {
  const runId = "graph-disagreement-run";
  insertRun(runId);
  const disagreeingGraph = structuredClone(graph);
  disagreeingGraph["2"].inputs.seed = 314159;
  initializeReceipt(runId, { complete: true, executedGraph: disagreeingGraph });

  const answer = answerDirectorRunSettingsQuestion({
    projectId: PROJECT_ID,
    shot: null,
    text: "what seed did this Run use?",
    selectedRunId: runId,
  });
  assert.equal(answer.evidence.state, "receipt-corrupt");
  assert.match(answer.text, /^Unknown/);
  assert.match(answer.evidence.reason, /disagree with its submitted or executed graph/i);
});

test("project Director routes settings questions through the receipt explainer before mutable Shot prose", () => {
  const route = fs.readFileSync(
    new URL("../app/api/projects/[projectId]/director/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /isRunSettingsQuestion/);
  assert.match(route, /answerDirectorRunSettingsQuestion/);
  const conversationTypes = fs.readFileSync(
    new URL("../lib/director/conversation-types.ts", import.meta.url),
    "utf8",
  );
  assert.match(route, /import type \{[^}]*DirectorConversationPostInput[^}]*\} from "@\/lib\/director\/conversation-types"/);
  assert.match(conversationTypes, /readonly runId\?: string \| null/);
  assert.match(route, /selectedRunId: typeof body\?\.runId === "string" \? body\.runId : null/);
  assert.match(
    route,
    /if \(settingsQuestion\) \{[^]*?answerDirectorRunSettingsQuestion[^]*?\} else if \(\s*isQuestion/,
  );
  assert.match(route, /\n\s*runSettingsEvidence,\n/);

  const explainer = fs.readFileSync(
    new URL("../lib/director/run-settings-evidence.ts", import.meta.url),
    "utf8",
  );
  assert.match(explainer, /readGenerationReceipt/);
  assert.match(explainer, /readJobByIdReadOnly/);
  assert.doesNotMatch(
    explainer,
    /\bcockpitDb\b|writeLedger|appendGenerationReceipt|prepareEngine|fetch\(|brain|heartbeat|render-batch|training/i,
  );
});
