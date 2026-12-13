import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import assert from "node:assert/strict";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";

const sandbox = fs.mkdtempSync(
  path.join(os.tmpdir(), "managed-reference-target-registry-"),
);
const dbPath = path.join(sandbox, "cockpit.db");
const tables = [
  "character_reference_candidates",
  "character_reference_candidate_acceptances",
  "character_reference_output_candidates",
  "character_reference_reviewed_adoptions",
];

after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

function openCockpitInChild() {
  return spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--disable-warning=ExperimentalWarning",
      "--conditions=react-server",
      "--import",
      "./tests/setup.mjs",
      "--input-type=module",
      "--eval",
      "const { cockpitDb } = await import('@/lib/server/sqlite'); cockpitDb();",
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, COCKPIT_DB_PATH: dbPath },
      encoding: "utf8",
    },
  );
}

test("a pre-Back target registry migrates without rewriting existing Side evidence", () => {
  const initialized = openCockpitInChild();
  assert.equal(initialized.status, 0, initialized.stderr || initialized.stdout);

  const sourceSha256 = createHash("sha256")
    .update("pre-three-quarter-side-source")
    .digest("hex");
  const legacyHash = (label) => createHash("sha256").update(label).digest("hex");
  const candidate = Object.freeze({
    version: 1,
    id: "17171717-1717-4171-8171-171717171717",
    characterId: "existing-side-character",
    targetView: "side",
    characterRevision: "2026-07-17T11:59:00.000Z",
    recipe: {
      id: "character-side-profile",
      version: "1",
      qualification: "candidate",
      scope: "qwen-character-side-profile",
      promptOrigin: "recipe-authored-candidate",
      promptSubmission: "byte-exact-after-producer-acceptance",
    },
    package: {
      artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
      modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
      operationalStatusAtIssue: "sovereign",
    },
    sourceArtifact: {
      ref: {
        filename: "front.png",
        subfolder: "character-library/existing-side-character",
        type: "output",
      },
      artifactId: `sha256:${sourceSha256}`,
      artifactSha256: sourceSha256,
      byteLength: 321,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-17T11:58:00.000Z",
    },
    sourceSnapshotSha256: legacyHash("legacy-side-source-snapshot"),
    targetSlot: { state: "empty" },
    targetSlotSnapshotSha256: legacyHash("legacy-side-empty-target"),
    intent: {
      exactPrompt: "Historical Side v1 prompt bytes.",
      exactPromptSha256: legacyHash("Historical Side v1 prompt bytes."),
      seed: 424242,
    },
    intentSha256: legacyHash("legacy-side-intent"),
    issuedAt: "2026-07-17T12:00:00.000Z",
    candidateSha256: legacyHash("legacy-side-candidate"),
  });

  const legacy = new DatabaseSync(dbPath);
  legacy.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
  legacy.exec("DROP TRIGGER character_reference_candidates_validate_insert;");
  legacy.prepare(`
    INSERT INTO character_reference_candidates (
      schema_version, candidate_id, candidate_sha256, character_id,
      target_view, character_revision, source_snapshot_sha256,
      target_slot_snapshot_sha256, exact_prompt_sha256, intent_sha256,
      workflow_package_revision, source_graph_sha256, model_manifest_sha256,
      operational_status_at_issue, candidate_json, issued_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    candidate.version,
    candidate.id,
    candidate.candidateSha256,
    candidate.characterId,
    candidate.targetView,
    candidate.characterRevision,
    candidate.sourceSnapshotSha256,
    candidate.targetSlotSnapshotSha256,
    candidate.intent.exactPromptSha256,
    candidate.intentSha256,
    candidate.package.revisionId,
    candidate.package.sourceGraphSha256,
    candidate.package.modelManifestSha256,
    candidate.package.operationalStatusAtIssue,
    JSON.stringify(candidate),
    candidate.issuedAt,
  );
  legacy.exec("PRAGMA writable_schema = ON;");
  for (const table of tables) {
    legacy.prepare(`
      UPDATE sqlite_schema
      SET sql = replace(
        sql,
        'target_view IN (''side'', ''headshot'', ''3q-left'', ''3q-right'', ''body'', ''back'')',
        'target_view IN (''side'', ''headshot'', ''3q-left'', ''3q-right'', ''body'')'
      )
      WHERE type = 'table' AND name = ?
    `).run(table);
  }
  legacy.exec("PRAGMA writable_schema = OFF; PRAGMA schema_version = 1717;");
  legacy.close();

  const migrated = openCockpitInChild();
  assert.equal(migrated.status, 0, migrated.stderr || migrated.stdout);

  const verify = new DatabaseSync(dbPath, { readOnly: true });
  for (const table of tables) {
    const sql = verify.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?",
    ).get(table).sql;
    assert.match(
      sql,
      /target_view IN \('side', 'headshot', '3q-left', '3q-right', 'body', 'back'\)/,
    );
  }
  const stored = verify.prepare(`
    SELECT candidate_json FROM character_reference_candidates
    WHERE candidate_id = ?
  `).get(candidate.id);
  assert.equal(stored.candidate_json, JSON.stringify(candidate));
  assert.deepEqual(verify.prepare("PRAGMA foreign_key_check").all(), []);
  verify.close();
});
