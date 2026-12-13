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
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
  qwenImageEdit2511ManagedReferencePackage,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  characterManagedReferenceCandidateSha256,
  characterManagedReferenceSourceSnapshotSha256,
  createCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
  CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
  CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6,
  CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterSideProfileAcceptanceProof,
} from "@/lib/projects/character-side-profile-candidate";
import {
  characterSideProfileCandidateSha256,
  createCharacterSideProfileCandidate,
  createCharacterSideProfileCandidateAcceptance,
} from "@/lib/projects/character-side-profile-candidate-record";
import {
  createCharacterSideProfileOutputCandidate,
} from "@/lib/projects/character-side-profile-output-candidate";

const sandbox = fs.mkdtempSync(
  path.join(os.tmpdir(), "character-managed-reference-schema-"),
);
const dbPath = path.join(sandbox, "cockpit.db");
const EVIDENCE_TABLES = [
  "character_reference_candidates",
  "character_reference_candidate_acceptances",
  "character_reference_output_candidates",
];
const ALL_MANAGED_REFERENCE_TABLES = [
  ...EVIDENCE_TABLES,
  "character_reference_reviewed_adoptions",
];

after(() => fs.rmSync(sandbox, { recursive: true, force: true }));

const digest = (value) => createHash("sha256").update(value).digest("hex");

const CHILD_NODE_FLAGS = [
  "--experimental-strip-types",
  "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
  "--disable-warning=ExperimentalWarning",
  "--conditions=react-server",
  "--import",
  "./tests/setup.mjs",
  "--input-type=module",
];

function openCockpitInChild(cachedRevision = null) {
  return spawnSync(
    process.execPath,
    [
      ...CHILD_NODE_FLAGS,
      "--eval",
      [
        "import assert from 'node:assert/strict';",
        "import { DatabaseSync } from 'node:sqlite';",
        `const cachedRevision = ${JSON.stringify(cachedRevision)};`,
        "const cached = cachedRevision === null ? null : new DatabaseSync(process.env.COCKPIT_DB_PATH);",
        "if (cached) {",
        "  cached.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;');",
        "  globalThis.__zerobandwidthCockpitSqlite = cached;",
        "  globalThis.__zerobandwidthCockpitSqliteSchemaRevision = cachedRevision;",
        "}",
        "const { cockpitDb } = await import('@/lib/server/sqlite');",
        "const db = cockpitDb();",
        "if (cached) assert.equal(db, cached, 'migration must retain the cached connection');",
        "process.stdout.write(JSON.stringify({ revision: globalThis.__zerobandwidthCockpitSqliteSchemaRevision }));",
      ].join("\n"),
    ],
    {
      cwd: process.cwd(),
      env: { ...process.env, COCKPIT_DB_PATH: dbPath },
      encoding: "utf8",
    },
  );
}

// The validators are connection-local, so a row can only meet the live gate
// on a connection cockpitDb() opened. Each row answers ok or the gate's words.
function insertCandidateRowsInChild(rows) {
  const rowsFile = path.join(sandbox, "candidate-rows.json");
  fs.writeFileSync(rowsFile, JSON.stringify(rows));
  const child = spawnSync(
    process.execPath,
    [
      ...CHILD_NODE_FLAGS,
      "--eval",
      [
        "import fs from 'node:fs';",
        "const { cockpitDb } = await import('@/lib/server/sqlite');",
        "const db = cockpitDb();",
        "const rows = JSON.parse(fs.readFileSync(process.env.ZB_CANDIDATE_ROWS, 'utf8'));",
        "const results = rows.map((row) => {",
        "  const columns = Object.keys(row);",
        "  try {",
        "    db.prepare('INSERT INTO character_reference_candidates ('",
        "      + columns.join(', ') + ') VALUES ('",
        "      + columns.map(() => '?').join(', ') + ')')",
        "      .run(...columns.map((column) => row[column]));",
        "    return { ok: true };",
        "  } catch (error) {",
        "    return { ok: false, message: error.message };",
        "  }",
        "});",
        "process.stdout.write(JSON.stringify(results));",
      ].join("\n"),
    ],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        COCKPIT_DB_PATH: dbPath,
        ZB_CANDIDATE_ROWS: rowsFile,
      },
      encoding: "utf8",
    },
  );
  assert.equal(child.status, 0, child.stderr || child.stdout);
  return JSON.parse(child.stdout);
}

function fullPackageEvidence() {
  return {
    artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
    revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
    rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
    sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
    operationalStatusAtIssue: "sovereign",
  };
}

function twoReferencePackageEvidence() {
  return {
    artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
    revisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
    rawSourceSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_SHA256,
    sourceGraphSha256: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_SOURCE_GRAPH_SHA256,
    modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
    operationalStatusAtIssue: "sovereign",
  };
}

/**
 * The package a LIVE version runs on, read off the adapter (registry 15,
 * 2026-09-05): a version that declares a canvas resolves to the
 * project-keyframe fork, so a live Side, Back or Full Body can no longer be
 * issued against official-full literals. The two fixtures above keep their
 * literals on purpose: a retired Side v5 (two-reference) or v6 (official-full)
 * is old evidence, and reading it unchanged is what this file holds.
 */
function livePackageEvidence(definition) {
  const pkg = qwenImageEdit2511ManagedReferencePackage(definition);
  return {
    artifactId: pkg.packageId,
    revisionId: pkg.packageRevision,
    rawSourceSha256: pkg.rawSourceSha256,
    sourceGraphSha256: pkg.sourceGraphSha256,
    modelManifestSha256: pkg.modelManifestSha256,
    operationalStatusAtIssue: "sovereign",
  };
}

const SIDE_CHARACTER_ID = "bandwidth";
const SIDE_SOURCE_SHA256 = digest("live-side-source");
const SIDE_FULL_BODY_SHA256 = digest("live-side-full-body");

/** The selected Front identity, the one input every Side version takes. */
function sideCandidateInput(id) {
  return {
    id,
    issuedAt: "2026-07-15T04:00:00.000Z",
    characterId: SIDE_CHARACTER_ID,
    characterRevision: "2026-07-15T03:59:00.000Z",
    sourceArtifact: {
      ref: {
        filename: "front.png",
        subfolder: `character-library/${SIDE_CHARACTER_ID}`,
        type: "output",
      },
      artifactId: `sha256:${SIDE_SOURCE_SHA256}`,
      artifactSha256: SIDE_SOURCE_SHA256,
      byteLength: 123,
      provenance: "source-upload",
      selectedFrom: { kind: "managed-view", view: "front" },
      selectedAt: "2026-07-15T03:58:00.000Z",
    },
    targetSlot: { state: "empty" },
  };
}

/**
 * The adopted Full Body as the selected identity source (registry 14,
 * 2026-09-05). From a headshot alone the single-input Side invented the body
 * in its own style (run a096479a); the adopted Full Body is the picture that
 * has the look, so the artist may select it and the turn recipes (Side v7 /
 * Back v8 then; Side v8 / Back v9 since registry 15) turn that picture. Since
 * registry 16 (2026-09-06) the Full Body v7 takes it too, a re-draw from the
 * adopted body; the ¾ views, the Headshot, the retired Full Body v6 and every
 * retired Side still refuse it.
 */
function turnSourceInput(id) {
  return {
    ...sideCandidateInput(id),
    sourceArtifact: {
      ref: {
        filename: "full-body.png",
        subfolder: `character-library/${SIDE_CHARACTER_ID}`,
        type: "output",
      },
      artifactId: `sha256:${SIDE_FULL_BODY_SHA256}`,
      artifactSha256: SIDE_FULL_BODY_SHA256,
      byteLength: 234,
      provenance: "generated-derivative",
      selectedFrom: { kind: "managed-view", view: "body" },
      selectedAt: "2026-07-15T03:58:00.000Z",
    },
  };
}

/**
 * The wardrobe authority the two-input Side v5 (registry 12) took as Image 2.
 * Registry 13 (2026-09-05) retired it: measured three times, a front-facing
 * Full Body handed in as Image 2 was a pose Qwen copied. It is built only
 * under the RETIRED constant now; the live Side refuses it at issue. Registry
 * 14 lets the same picture in by the front door instead, as the selected
 * source (`turnSourceInput`), never as a second image.
 */
function retiredSideWardrobeArtifact() {
  return {
    role: "wardrobe-image",
    managedView: "body",
    purpose: "side-full-body-wardrobe-and-silhouette-authority",
    ref: {
      filename: "full-body.png",
      subfolder: `character-library/${SIDE_CHARACTER_ID}`,
      type: "output",
    },
    artifactId: `sha256:${SIDE_FULL_BODY_SHA256}`,
    artifactSha256: SIDE_FULL_BODY_SHA256,
    byteLength: 234,
  };
}

function candidateRow(candidate) {
  return {
    schema_version: candidate.version,
    candidate_id: candidate.id,
    candidate_sha256: candidate.candidateSha256,
    character_id: candidate.characterId,
    target_view: candidate.targetView,
    character_revision: candidate.characterRevision,
    source_snapshot_sha256: candidate.sourceSnapshotSha256,
    target_slot_snapshot_sha256: candidate.targetSlotSnapshotSha256,
    exact_prompt_sha256: candidate.intent.exactPromptSha256,
    intent_sha256: candidate.intentSha256,
    workflow_package_revision: candidate.package.revisionId,
    source_graph_sha256: candidate.package.sourceGraphSha256,
    model_manifest_sha256: candidate.package.modelManifestSha256,
    operational_status_at_issue: candidate.package.operationalStatusAtIssue,
    candidate_json: JSON.stringify(candidate),
    issued_at: candidate.issuedAt,
  };
}

function tableIdentity(db, table) {
  return db.prepare(
    "SELECT rootpage, sql FROM sqlite_master WHERE type = 'table' AND name = ?",
  ).get(table);
}

function triggerSql(db, name) {
  return db.prepare(
    "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
  ).get(name)?.sql ?? null;
}

function installLegacySideOnlyAdoptionGate(db) {
  db.exec(`
    DROP TRIGGER character_reference_reviewed_adoptions_validate_insert;
    CREATE TRIGGER character_reference_reviewed_adoptions_validate_insert
    BEFORE INSERT ON character_reference_reviewed_adoptions
    WHEN zb_character_side_adoption_valid(NEW.adoption_json) != 1
    BEGIN
      SELECT RAISE(ABORT, 'malformed Character Side reviewed adoption');
    END;
  `);
}

function insertRow(db, table, row) {
  const columns = Object.keys(row);
  db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) `
    + `VALUES (${columns.map(() => "?").join(", ")})`,
  ).run(...columns.map((column) => row[column]));
}

function sideEvidence() {
  const characterId = SIDE_CHARACTER_ID;
  // Registry 13 (2026-09-05): the live Side is single-input, the selected
  // identity on the single-reference package and nothing else, the way Full
  // Body v5 is built. The wardrobe artifact of registry 12 is refused here.
  // Registry 14 (Side v7) keeps that shape and widens only the source rule;
  // registry 15 (Side v8) keeps it again and declares the canvas, which moves
  // the live package to the project-keyframe fork, so the evidence is read
  // off the adapter rather than pinned to official-full.
  const candidate = createCharacterSideProfileCandidate({
    ...sideCandidateInput("11111111-1111-4111-8111-111111111111"),
    packageEvidence: livePackageEvidence(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE),
  });
  const at = candidate.issuedAt;
  const acceptance = createCharacterSideProfileCandidateAcceptance({
    id: "22222222-2222-4222-8222-222222222222",
    acceptedAt: "2026-07-15T04:01:00.000Z",
    candidate,
    proof: characterSideProfileAcceptanceProof(candidate),
  });
  const runId = "33333333-3333-4333-8333-333333333333";
  const outputReceiptEventId = digest("live-side-output-receipt");
  const artifact = {
    sha256: digest("live-side-output"),
    byteLength: 456,
    ref: {
      filename: "side.png",
      subfolder: `character-library/side-candidates/${runId}`,
      type: "output",
    },
  };
  const output = createCharacterSideProfileOutputCandidate({
    runId,
    characterId,
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptanceId: acceptance.id,
    acceptanceSha256: acceptance.acceptanceSha256,
    outputReceiptEventId,
    artifact,
    settledAt: "2026-07-15T04:02:00.000Z",
  });
  return { at, candidate, acceptance, output };
}

function seedLiveSideEvidence(db) {
  const { at, candidate, acceptance, output } = sideEvidence();
  for (const trigger of [
    "character_reference_candidates_validate_insert",
    "character_reference_acceptances_validate_insert",
    "character_reference_output_candidates_validate_insert",
  ]) {
    db.exec(`DROP TRIGGER ${trigger};`);
  }

  const runPayload = {
    resource: {
      sourceSnapshot: {
        candidate: {
          id: candidate.id,
          candidateSha256: candidate.candidateSha256,
        },
        acceptance: {
          id: acceptance.id,
          acceptanceSha256: acceptance.acceptanceSha256,
        },
      },
    },
  };
  insertRow(db, "cockpit_jobs", {
    id: output.runId,
    kind: "workflow-package",
    job_class: "gpu",
    status: "admitting",
    project_id: "__library__",
    resource_type: "character-side-profile",
    resource_id: candidate.characterId,
    shot_id: null,
    stage: null,
    payload_json: JSON.stringify(runPayload),
    result_json: "{}",
    created_at: at,
    updated_at: at,
  });
  db.prepare(
    "UPDATE cockpit_jobs SET status = 'claimed' WHERE id = ?",
  ).run(output.runId);

  const receiptPayload = {
    contractVersion: 2,
    role: "generated-image",
    ordinal: 0,
    mediaKind: "image",
    sha256: output.artifact.sha256,
    byteLength: output.artifact.byteLength,
    locator: output.artifact.ref,
  };
  insertRow(db, "generation_receipt_events", {
    schema_version: 1,
    event_id: output.outputReceiptEventId,
    event_key: "live-side-output",
    run_id: output.runId,
    evidence_epoch: CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.evidenceEpoch,
    link: "output-artifact",
    state: "present",
    payload_sha256: digest(JSON.stringify(receiptPayload)),
    payload_json: JSON.stringify(receiptPayload),
    recorded_at: output.settledAt,
  });
  insertRow(db, "character_reference_candidates", candidateRow(candidate));
  insertRow(db, "character_reference_candidate_acceptances", {
    schema_version: acceptance.version,
    acceptance_id: acceptance.id,
    acceptance_sha256: acceptance.acceptanceSha256,
    candidate_id: acceptance.candidateId,
    candidate_sha256: acceptance.candidateSha256,
    character_id: acceptance.characterId,
    target_view: acceptance.targetView,
    character_revision: acceptance.characterRevision,
    source_snapshot_sha256: acceptance.sourceSnapshotSha256,
    target_slot_snapshot_sha256: acceptance.targetSlotSnapshotSha256,
    exact_prompt_sha256: acceptance.exactPromptSha256,
    intent_sha256: acceptance.intentSha256,
    acceptance_json: JSON.stringify(acceptance),
    accepted_at: acceptance.acceptedAt,
  });
  insertRow(db, "character_reference_output_candidates", {
    schema_version: output.version,
    run_id: output.runId,
    output_candidate_sha256: output.outputCandidateSha256,
    character_id: output.characterId,
    target_view: output.targetView,
    candidate_id: output.candidateId,
    candidate_sha256: output.candidateSha256,
    acceptance_id: output.acceptanceId,
    acceptance_sha256: output.acceptanceSha256,
    output_receipt_event_id: output.outputReceiptEventId,
    artifact_sha256: output.artifact.sha256,
    byte_length: output.artifact.byteLength,
    output_ref_json: JSON.stringify(output.artifact.ref),
    output_candidate_json: JSON.stringify(output),
    settled_at: output.settledAt,
  });

  // Approximate the 2026071502 parser gates. Revision 2026071503 must replace
  // only these three triggers; tables, rows, adoption, and review stay put.
  // Every revision since, 2026090502 and 2026092401 included, is held to the same.
  db.exec(`
    CREATE TRIGGER character_reference_candidates_validate_insert
    BEFORE INSERT ON character_reference_candidates
    WHEN zb_character_side_candidate_valid(NEW.candidate_json) != 1
    BEGIN
      SELECT RAISE(ABORT, 'malformed Character Side candidate evidence');
    END;

    CREATE TRIGGER character_reference_acceptances_validate_insert
    BEFORE INSERT ON character_reference_candidate_acceptances
    WHEN zb_character_side_acceptance_valid(NEW.acceptance_json) != 1
    BEGIN
      SELECT RAISE(ABORT, 'malformed Character Side producer acceptance evidence');
    END;

    CREATE TRIGGER character_reference_output_candidates_validate_insert
    BEFORE INSERT ON character_reference_output_candidates
    WHEN zb_character_side_output_candidate_valid(NEW.output_candidate_json) != 1
    BEGIN
      SELECT RAISE(ABORT, 'malformed or unreceipted Character Side output candidate');
    END;
  `);
}

test("current schema refreshes cached legacy validators while preserving managed reference evidence", () => {
  // Exercise the real hot-reload owner instead of pinning a source-code number.
  // The existing tables and rows below must survive every later schema revision.
  const initialized = openCockpitInChild();
  assert.equal(initialized.status, 0, initialized.stderr || initialized.stdout);

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
  seedLiveSideEvidence(db);
  installLegacySideOnlyAdoptionGate(db);
  const identitiesBefore = Object.fromEntries(
    ALL_MANAGED_REFERENCE_TABLES.map((table) => [table, tableIdentity(db, table)]),
  );
  const rowsBefore = Object.fromEntries(ALL_MANAGED_REFERENCE_TABLES.map((table) => [
    table,
    db.prepare(`SELECT * FROM ${table} ORDER BY sequence`).all(),
  ]));
  const adoptionTriggerBefore = triggerSql(
    db,
    "character_reference_reviewed_adoptions_validate_insert",
  );
  db.close();

  const legacyRevision = 2026092901;
  const migrated = openCockpitInChild(legacyRevision);
  assert.equal(migrated.status, 0, migrated.stderr || migrated.stdout);
  const { revision } = JSON.parse(migrated.stdout);
  assert.ok(Number.isSafeInteger(revision) && revision > legacyRevision,
    "the cached connection must advance beyond its legacy schema revision");

  const verify = new DatabaseSync(dbPath, { readOnly: true });
  for (const table of ALL_MANAGED_REFERENCE_TABLES) {
    assert.deepEqual(
      tableIdentity(verify, table),
      identitiesBefore[table],
      `${table} must keep its table SQL and rootpage`,
    );
  }
  for (const table of ALL_MANAGED_REFERENCE_TABLES) {
    assert.deepEqual(
      verify.prepare(`SELECT * FROM ${table} ORDER BY sequence`).all(),
      rowsBefore[table],
      `${table} rows and hashes must remain exact`,
    );
  }
  const validatorTriggers = [
    "character_reference_candidates_validate_insert",
    "character_reference_acceptances_validate_insert",
    "character_reference_output_candidates_validate_insert",
  ].map((name) => triggerSql(verify, name));
  for (const sql of validatorTriggers) {
    assert.match(sql, /zb_character_managed_reference_/);
    assert.match(sql, /NEW\.target_view/);
    assert.doesNotMatch(sql, /zb_character_side_(?:candidate|acceptance|output)/);
  }
  // Registry 13 (2026-09-05) moved the key count off the view: Side v6 and
  // Back v7 are single-input (15 keys) while their retired two-input versions
  // (16 keys) must stay insertable in a replay, so the trigger admits either
  // count for any view and the version-aware validator decides which keys a
  // version may carry. Side v7 and Back v8 (registry 14) kept that shape, and
  // Side v8 and Back v9 (registry 15, the canvas) keep it: the canvas is a
  // Recipe fact, never a key on the candidate. The gate probe at the end
  // holds that behaviour.
  assert.match(
    validatorTriggers[0],
    /\(SELECT count\(\*\) FROM json_each\(NEW\.candidate_json\)\) NOT IN \(15, 16\)/,
  );
  // Registry 12's view-pinned counts (NOT IN ('side', 'back') ... != 15 and
  // IN ('side', 'back') ... != 16) must not come back under any count.
  assert.doesNotMatch(
    validatorTriggers[0],
    /NEW\.target_view (?:NOT )?IN \([^)]*\)\s*AND \(SELECT count\(\*\) FROM json_each\(NEW\.candidate_json\)\)/,
  );
  // Registry 14 (2026-09-05, revision 2026090502) splits the source-view
  // clause in two: a turn (side, back) may be sourced from the adopted Full
  // Body as well; the ¾ views still only from the front or the headshot; the
  // Headshot only from the front. Registry 16 (2026-09-06) moves 'body' from
  // the first clause to the second: the Full Body re-draws from the adopted
  // Full Body. The single five-view clause of registry 13 is gone, and so is
  // registry 14's placing of 'body' beside the ¾ views.
  const sourceViewClause = (targets, allowed) => new RegExp(
    String.raw`NEW\.target_view IN \(${targets}\)\s*AND json_extract\(\s*NEW\.candidate_json,\s*'\$\.sourceArtifact\.selectedFrom\.view'\s*\) NOT IN \(${allowed}\)`,
  );
  assert.match(
    validatorTriggers[0],
    sourceViewClause("'3q-left', '3q-right'", "'front', 'headshot'"),
  );
  assert.match(
    validatorTriggers[0],
    sourceViewClause("'side', 'back', 'body'", "'front', 'headshot', 'body'"),
  );
  assert.doesNotMatch(
    validatorTriggers[0],
    sourceViewClause("'3q-left', '3q-right', 'body'", "'front', 'headshot'"),
  );
  assert.match(
    validatorTriggers[0],
    /NEW\.target_view = 'headshot'\s*AND json_extract\(\s*NEW\.candidate_json,\s*'\$\.sourceArtifact\.selectedFrom\.view'\s*\) IS NOT 'front'/,
  );
  assert.doesNotMatch(
    validatorTriggers[0],
    /NEW\.target_view IN \('side', '3q-left', '3q-right', 'body', 'back'\)/,
  );
  assert.match(validatorTriggers[2], /character-headshot/);
  assert.match(validatorTriggers[2], /character-three-quarter-left/);
  assert.match(validatorTriggers[2], /character-three-quarter-right/);
  assert.match(validatorTriggers[2], /character-full-body/);
  assert.match(validatorTriggers[2], /character-back/);
  assert.match(adoptionTriggerBefore, /zb_character_side_adoption_valid/);
  const adoptionTriggerAfter = triggerSql(
    verify,
    "character_reference_reviewed_adoptions_validate_insert",
  );
  assert.notEqual(adoptionTriggerAfter, adoptionTriggerBefore);
  assert.match(
    adoptionTriggerAfter,
    /zb_character_managed_reference_adoption_valid\s*\(\s*NEW\.target_view/,
  );
  assert.match(adoptionTriggerAfter, /WHEN 'headshot' THEN 'character-headshot'/);
  assert.match(
    adoptionTriggerAfter,
    /WHEN '3q-left' THEN 'character-three-quarter-left'/,
  );
  assert.match(
    adoptionTriggerAfter,
    /WHEN '3q-right' THEN 'character-three-quarter-right'/,
  );
  assert.match(
    adoptionTriggerAfter,
    /WHEN 'body' THEN 'character-full-body'/,
  );
  assert.match(adoptionTriggerAfter, /WHEN 'back' THEN 'character-back'/);
  assert.match(adoptionTriggerAfter, /character-headshot-human-review/);
  assert.match(
    adoptionTriggerAfter,
    /character-three-quarter-left-human-review/,
  );
  assert.match(
    adoptionTriggerAfter,
    /character-three-quarter-right-human-review/,
  );
  assert.match(adoptionTriggerAfter, /character-full-body-human-review/);
  assert.match(adoptionTriggerAfter, /character-back-human-review/);
  assert.doesNotMatch(adoptionTriggerAfter, /zb_character_side_adoption_valid/);
  assert.deepEqual(verify.prepare("PRAGMA foreign_key_check").all(), []);
  verify.close();

  const replay = openCockpitInChild();
  assert.equal(replay.status, 0, replay.stderr || replay.stdout);
  const replayed = new DatabaseSync(dbPath, { readOnly: true });
  for (const table of ALL_MANAGED_REFERENCE_TABLES) {
    assert.deepEqual(tableIdentity(replayed, table), identitiesBefore[table]);
  }
  for (const table of ALL_MANAGED_REFERENCE_TABLES) {
    assert.deepEqual(
      replayed.prepare(`SELECT * FROM ${table} ORDER BY sequence`).all(),
      rowsBefore[table],
    );
  }
  replayed.close();

  // The restored gate, exercised on the live database: the single-input Side
  // v8 (15 keys, on the project-keyframe fork since registry 15) and a Side
  // v5 issued before registry 13 (16 keys, the wardrobe authority still in
  // it, bound to the RETIRED two-reference constant) both pass the
  // version-aware validator; a v8 record wearing v5's supportingArtifacts is
  // refused in the gate's words, so the count is not what admits a row.
  const live = createCharacterSideProfileCandidate({
    ...sideCandidateInput("77777777-7777-4777-8777-777777777777"),
    packageEvidence: livePackageEvidence(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE),
  });
  const retired = createCharacterManagedReferenceCandidate(
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5,
    {
      ...sideCandidateInput("44444444-4444-4444-8444-444444444444"),
      supportingArtifacts: [retiredSideWardrobeArtifact()],
      packageEvidence: twoReferencePackageEvidence(),
    },
  );
  assert.equal(live.recipe.version, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.recipe.version);
  assert.equal(live.recipe.version, "8");
  // Registry 15: the live view runs on the fork. That is the real pin: the
  // fixture read the package off the adapter, and the constant is what the
  // adapter must have answered. The retired record beside it in the same
  // table is a readback, still the two-reference package it was issued on.
  assert.equal(live.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(retired.package.artifactId, QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID);
  assert.equal(retired.recipe.version, CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V5.recipe.version);
  assert.equal(Object.keys(live).length, 15);
  assert.equal(Object.keys(retired).length, 16);
  assert.equal("supportingArtifacts" in live, false);
  // Its own id and its own hash, so the replacement guard stays out of the way
  // and what refuses it is the v8 definition, which has no supporting rule.
  const wornMaterial = {
    ...live,
    id: "88888888-8888-4888-8888-888888888888",
    supportingArtifacts: retired.supportingArtifacts,
  };
  delete wornMaterial.candidateSha256;
  const wornSupporting = {
    ...wornMaterial,
    candidateSha256: characterSideProfileCandidateSha256(wornMaterial),
  };

  // Registry 14 (2026-09-05): the adopted Full Body is a source the turn
  // recipes take. A body-sourced Side and Back (v7 / v8 then; v8 / v9 since
  // registry 15, each on the fork) issue through the real record code and
  // the live gate admits them. Registry 16 (2026-09-06): so does the Full
  // Body v7, a re-draw from the adopted body, through the same record code
  // and the trigger's widened turn clause. The rule is the version's, not
  // the view's: the live ¾ Left (the portrait recipes still read the front
  // or the headshot), the retired Full Body v6 (the canvas body that still
  // bootstrapped from the identity alone) and the retired Side v6 each
  // refuse the same source at issue, in the source rule's words, each
  // carrying the package its own version runs on so the package is not what
  // refuses; and a row hand-built from a front-sourced record of each,
  // dressed in the body source with its own id and its own hash, is refused
  // by the gate in its words, while the live Side and the live Full Body
  // dressed the same way are admitted, so it is the source rule and not the
  // dressing that refuses.
  const turned = createCharacterSideProfileCandidate({
    ...turnSourceInput("99999999-9999-4999-8999-999999999999"),
    packageEvidence: livePackageEvidence(CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE),
  });
  const turnedBack = createCharacterManagedReferenceCandidate(
    CHARACTER_BACK_MANAGED_REFERENCE_RECIPE,
    {
      ...turnSourceInput("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
      packageEvidence: livePackageEvidence(CHARACTER_BACK_MANAGED_REFERENCE_RECIPE),
    },
  );
  // The Full Body re-drawn from the adopted Full Body (registry 16): the
  // source is the very view the candidate targets, and the slot holds it.
  const redrawnInput = turnSourceInput("13131313-1313-4131-8131-131313131313");
  const redrawn = createCharacterManagedReferenceCandidate(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
    {
      ...redrawnInput,
      targetSlot: {
        state: "present",
        ref: redrawnInput.sourceArtifact.ref,
        artifactId: redrawnInput.sourceArtifact.artifactId,
        artifactSha256: redrawnInput.sourceArtifact.artifactSha256,
        byteLength: redrawnInput.sourceArtifact.byteLength,
      },
      packageEvidence: livePackageEvidence(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE),
    },
  );
  assert.equal(turned.recipe.version, "8");
  assert.equal(turned.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(turned.targetView, "side");
  assert.equal(turned.sourceArtifact.selectedFrom.view, "body");
  assert.equal(Object.keys(turned).length, 15);
  assert.equal(turnedBack.recipe.version, CHARACTER_BACK_MANAGED_REFERENCE_RECIPE.recipe.version);
  assert.equal(turnedBack.recipe.version, "9");
  assert.equal(turnedBack.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(turnedBack.targetView, "back");
  assert.equal(turnedBack.sourceArtifact.selectedFrom.view, "body");
  assert.equal(Object.keys(turnedBack).length, 15);
  assert.equal(redrawn.recipe.version, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.recipe.version);
  assert.equal(redrawn.recipe.version, "7");
  assert.equal(redrawn.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(redrawn.targetView, "body");
  assert.equal(redrawn.sourceArtifact.selectedFrom.view, "body");
  assert.equal(redrawn.targetSlot.state, "present");
  assert.equal(redrawn.targetSlot.artifactSha256, redrawn.sourceArtifact.artifactSha256);
  assert.equal(Object.keys(redrawn).length, 15);
  // The Full Body's source rule is the turns' (registry 16), so the one
  // body source digests the same under the Side and the Full Body, and the
  // dressing below carries an exact snapshot into every row it dresses.
  assert.deepEqual(
    CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.sourceRule,
    CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE.sourceRule,
  );
  assert.equal(redrawn.sourceSnapshotSha256, turned.sourceSnapshotSha256);
  for (const [definition, packageEvidence] of [
    [
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      livePackageEvidence(CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE),
    ],
    [
      // The retired v6 declared the canvas, so its package is the fork's,
      // read off the adapter the same way; its rule is what refuses.
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
      livePackageEvidence(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6),
    ],
    [CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6, fullPackageEvidence()],
  ]) {
    assert.throws(
      () => createCharacterManagedReferenceCandidate(definition, {
        ...turnSourceInput("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
        packageEvidence,
      }),
      /candidate input is malformed or outside the fixed Recipe/,
    );
    assert.throws(
      () => characterManagedReferenceSourceSnapshotSha256(
        definition,
        turned.sourceArtifact,
      ),
      /candidate requires an exact Headshot or Front Source Artifact\./,
    );
  }
  const wearingTheBody = (base, id) => {
    const material = {
      ...base,
      id,
      sourceArtifact: turned.sourceArtifact,
      sourceSnapshotSha256: turned.sourceSnapshotSha256,
    };
    delete material.candidateSha256;
    return {
      ...material,
      candidateSha256: characterManagedReferenceCandidateSha256(material),
    };
  };
  const redressedLive = wearingTheBody(live, "cccccccc-cccc-4ccc-8ccc-cccccccccccc");
  const redressedFullBody = wearingTheBody(
    createCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE,
      {
        ...sideCandidateInput("dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
        packageEvidence: livePackageEvidence(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE),
      },
    ),
    "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  );
  const bodySourcedThreeQuarterLeft = wearingTheBody(
    createCharacterManagedReferenceCandidate(
      CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE,
      {
        ...sideCandidateInput("14141414-1414-4141-8141-141414141414"),
        packageEvidence: livePackageEvidence(CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE),
      },
    ),
    "15151515-1515-4151-8151-151515151515",
  );
  const bodySourcedFullBodyV6 = wearingTheBody(
    createCharacterManagedReferenceCandidate(
      CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6,
      {
        ...sideCandidateInput("16161616-1616-4161-8161-161616161616"),
        packageEvidence: livePackageEvidence(CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6),
      },
    ),
    "17171717-1717-4171-8171-171717171717",
  );
  const bodySourcedSideV6 = wearingTheBody(
    createCharacterManagedReferenceCandidate(
      CHARACTER_SIDE_MANAGED_REFERENCE_RECIPE_V6,
      {
        ...sideCandidateInput("ffffffff-ffff-4fff-8fff-ffffffffffff"),
        packageEvidence: fullPackageEvidence(),
      },
    ),
    "12121212-1212-4121-8121-121212121212",
  );
  assert.equal(redressedFullBody.targetView, "body");
  assert.equal(redressedFullBody.recipe.version, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE.recipe.version);
  assert.equal(redressedFullBody.recipe.version, "7");
  assert.equal(redressedFullBody.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(bodySourcedThreeQuarterLeft.targetView, "3q-left");
  assert.equal(bodySourcedThreeQuarterLeft.recipe.version, CHARACTER_THREE_QUARTER_LEFT_MANAGED_REFERENCE_RECIPE.recipe.version);
  assert.equal(bodySourcedThreeQuarterLeft.recipe.version, "3");
  assert.equal(bodySourcedThreeQuarterLeft.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  // The retired Full Body v6 declared the canvas and ran on the fork, the
  // same package the live v7 runs on: only its source rule refuses the body.
  assert.equal(bodySourcedFullBodyV6.targetView, "body");
  assert.equal(bodySourcedFullBodyV6.recipe.version, CHARACTER_FULL_BODY_MANAGED_REFERENCE_RECIPE_V6.recipe.version);
  assert.equal(bodySourcedFullBodyV6.recipe.version, "6");
  assert.equal(bodySourcedFullBodyV6.package.artifactId, QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID);
  assert.equal(bodySourcedFullBodyV6.package.artifactId, redressedFullBody.package.artifactId);
  // The retired Side v6 was issued on official-full and still reads that way.
  assert.equal(bodySourcedSideV6.package.artifactId, QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID);
  assert.equal(bodySourcedSideV6.targetView, "side");
  assert.equal(bodySourcedSideV6.recipe.version, "6");
  const admitted = insertCandidateRowsInChild([
    candidateRow(live),
    candidateRow(retired),
    candidateRow(wornSupporting),
    candidateRow(turned),
    candidateRow(turnedBack),
    candidateRow(redrawn),
    candidateRow(redressedLive),
    candidateRow(redressedFullBody),
    candidateRow(bodySourcedThreeQuarterLeft),
    candidateRow(bodySourcedFullBodyV6),
    candidateRow(bodySourcedSideV6),
  ]);
  assert.deepEqual(
    admitted.map((result) => result.ok),
    [true, true, false, true, true, true, true, true, false, false, false],
    JSON.stringify(admitted),
  );
  assert.match(admitted[2].message, /malformed Character Side candidate evidence/);
  assert.match(admitted[8].message, /malformed Character 3q Left candidate evidence/);
  assert.match(admitted[9].message, /malformed Character Full Body candidate evidence/);
  assert.match(admitted[10].message, /malformed Character Side candidate evidence/);
  const gated = new DatabaseSync(dbPath, { readOnly: true });
  assert.deepEqual(
    gated.prepare(
      "SELECT candidate_id, target_view, schema_version, "
      + "json_extract(candidate_json, '$.recipe.version') AS recipe_version, "
      + "json_extract(candidate_json, '$.sourceArtifact.selectedFrom.view') AS source_view "
      + "FROM character_reference_candidates ORDER BY sequence",
    ).all().map((row) => [
      row.candidate_id,
      row.target_view,
      row.schema_version,
      row.recipe_version,
      row.source_view,
    ]),
    [
      ["11111111-1111-4111-8111-111111111111", "side", 1, "8", "front"],
      [live.id, "side", live.version, "8", "front"],
      [retired.id, "side", retired.version, "5", "front"],
      [turned.id, "side", turned.version, "8", "body"],
      [turnedBack.id, "back", turnedBack.version, "9", "body"],
      [redrawn.id, "body", redrawn.version, "7", "body"],
      [redressedLive.id, "side", live.version, "8", "body"],
      [redressedFullBody.id, "body", redressedFullBody.version, "7", "body"],
    ],
  );
  gated.close();
});
