import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "workflow-package-read-store-"));
const projectDir = path.join(tmp, "project-data");
const ledgerDir = path.join(tmp, "ledger-does-not-exist");
const ledgerPath = path.join(ledgerDir, "cockpit.db");
process.env.COCKPIT_DB_PATH = ledgerPath;
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDir;
await fs.mkdir(projectDir, { recursive: true });

const sourceShot = mkShot({
  id: "same-shot-id",
  includeCharacter: false,
  prompt: "An exact unconditioned keyframe prompt.",
});
const sourceProject = mkProject([sourceShot], {
  id: "project-a",
  slug: "project-a",
  keyframeEngine: "z-image",
  promptEnhance: false,
  character: null,
  location: null,
});
await fs.writeFile(
  path.join(projectDir, "db.json"),
  JSON.stringify({ projects: [sourceProject], __itemsMigrated: true }),
  "utf8",
);

const server = await import("@/lib/projects/project-keyframe-workflow-package-server");
const readStore = await import("@/lib/projects/workflow-package-job-read-store");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const scope = {
  projectId: sourceProject.id,
  shotId: sourceShot.id,
  stage: "keyframe",
  resourceType: "project-keyframe",
  resourceId: sourceShot.id,
};

test("GET projection creates no database, directory, WAL, schema, or other file", async () => {
  const missing = await server.projectProjectKeyframeWorkflowPackage(
    sourceProject.id,
    sourceShot.id,
  );
  assert.equal(missing.phase, "idle");
  assert.deepEqual(readStore.readWorkflowPackageJobsForScope(scope), {
    active: null,
    latest: null,
    error: null,
  });
  assert.deepEqual(readStore.readJobByIdReadOnly("missing-package-run"), {
    job: null,
    error: null,
  });
  await assert.rejects(fs.stat(ledgerDir), { code: "ENOENT" });

  await fs.mkdir(ledgerDir, { recursive: true });
  await fs.writeFile(ledgerPath, Buffer.alloc(0));
  const before = await fs.readFile(ledgerPath);
  const uninitialized = await server.projectProjectKeyframeWorkflowPackage(
    sourceProject.id,
    sourceShot.id,
  );
  assert.equal(uninitialized.phase, "idle");
  assert.deepEqual(await fs.readFile(ledgerPath), before);
  assert.deepEqual(await fs.readdir(ledgerDir), ["cockpit.db"]);

  const verify = new DatabaseSync(ledgerPath, { readOnly: true });
  assert.equal(
    verify.prepare(
      "SELECT COUNT(*) AS count FROM sqlite_schema WHERE type IN ('table', 'index', 'trigger')",
    ).get().count,
    0,
  );
  verify.close();
  assert.deepEqual(await fs.readdir(ledgerDir), ["cockpit.db"]);
});

test("pre-migration schema reports a capability hold without migrating or writing", async () => {
  const db = new DatabaseSync(ledgerPath);
  db.exec(`
    CREATE TABLE cockpit_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      project_id TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}'
    )
  `);
  db.close();
  const before = await fs.readFile(ledgerPath);

  const projected = readStore.readWorkflowPackageJobsForScope(scope);
  assert.equal(projected.active, null);
  assert.equal(projected.latest, null);
  assert.match(projected.error, /explicit schema migration/i);
  assert.match(projected.error, /resource_type/);
  assert.match(projected.error, /GET made no changes/);
  const byId = readStore.readJobByIdReadOnly("missing-package-run");
  assert.equal(byId.job, null);
  assert.match(byId.error, /explicit schema migration/i);
  assert.match(byId.error, /GET made no changes/);
  assert.deepEqual(await fs.readFile(ledgerPath), before);
  assert.deepEqual(await fs.readdir(ledgerDir), ["cockpit.db"]);

  const verify = new DatabaseSync(ledgerPath, { readOnly: true });
  assert.deepEqual(
    verify.prepare("PRAGMA table_info('cockpit_jobs')").all().map((row) => row.name),
    ["id", "kind", "project_id", "payload_json", "result_json"],
  );
  verify.close();

  const cleanup = new DatabaseSync(ledgerPath);
  cleanup.exec("DROP TABLE cockpit_jobs");
  cleanup.close();
});

test("read projection scopes same-named resources by project, Shot, and stage", async () => {
  const db = new DatabaseSync(ledgerPath);
  db.exec(`
    CREATE TABLE cockpit_jobs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      job_class TEXT NOT NULL,
      status TEXT NOT NULL,
      project_id TEXT NOT NULL,
      resource_type TEXT,
      resource_id TEXT,
      shot_id TEXT,
      stage TEXT,
      parent_id TEXT,
      mode TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      prompt_id TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      stop_requested INTEGER NOT NULL DEFAULT 0,
      lease_owner TEXT,
      lease_expires_at TEXT,
      worker_generation INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    )
  `);
  const insert = db.prepare(`
    INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, resource_type, resource_id,
      shot_id, stage, payload_json, result_json, attempts, stop_requested,
      created_at, updated_at
    ) VALUES (?, 'workflow-package', 'gpu', ?, ?, 'project-keyframe', ?, ?, ?,
      '{}', '{}', 0, 0, ?, ?)
  `);
  insert.run(
    "project-a-terminal",
    "failed",
    "project-a",
    "same-shot-id",
    "same-shot-id",
    "keyframe",
    "2026-07-14T00:00:00.000Z",
    "2026-07-14T00:00:00.000Z",
  );
  insert.run(
    "project-b-active",
    "running",
    "project-b",
    "same-shot-id",
    "same-shot-id",
    "keyframe",
    "2026-07-14T00:01:00.000Z",
    "2026-07-14T00:01:00.000Z",
  );
  insert.run(
    "project-a-wrong-stage",
    "queued",
    "project-a",
    "same-shot-id",
    "same-shot-id",
    "clip",
    "2026-07-14T00:02:00.000Z",
    "2026-07-14T00:02:00.000Z",
  );
  const insertLibrary = db.prepare(`
    INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, resource_type, resource_id,
      shot_id, stage, payload_json, result_json, attempts, stop_requested,
      created_at, updated_at
    ) VALUES (?, 'workflow-package', 'gpu', ?, ?, ?, ?, ?, ?,
      '{}', '{}', 0, 0, ?, ?)
  `);
  insertLibrary.run(
    "character-side-active",
    "running",
    "__library__",
    "character-side-profile",
    "actor-a",
    null,
    null,
    "2026-07-14T00:02:30.000Z",
    "2026-07-14T00:02:30.000Z",
  );
  insertLibrary.run(
    "character-side-wrong-shot",
    "queued",
    "__library__",
    "character-side-profile",
    "actor-a",
    "forged-shot",
    null,
    "2026-07-14T00:02:45.000Z",
    "2026-07-14T00:02:45.000Z",
  );
  db.close();

  const projectA = readStore.readWorkflowPackageJobsForScope(scope);
  assert.equal(projectA.active, null);
  assert.equal(projectA.latest?.id, "project-a-terminal");

  const projectB = readStore.readWorkflowPackageJobsForScope({
    ...scope,
    projectId: "project-b",
  });
  assert.equal(projectB.active?.id, "project-b-active");
  assert.equal(projectB.latest?.id, "project-b-active");
  assert.equal(
    readStore.readJobByIdReadOnly("project-b-active").job?.id,
    "project-b-active",
  );
  assert.deepEqual(readStore.readJobByIdReadOnly("missing-package-run"), {
    job: null,
    error: null,
  });

  const library = readStore.readWorkflowPackageJobsForLibraryResource({
    resourceType: "character-side-profile",
    resourceId: "actor-a",
  });
  assert.equal(library.active?.id, "character-side-active");
  assert.equal(library.latest?.id, "character-side-active");
  assert.equal(library.error, null);
  assert.deepEqual(
    readStore.readWorkflowPackageJobsForLibraryResource({
      resourceType: "character-side-profile",
      resourceId: "actor-b",
    }),
    { active: null, latest: null, error: null },
  );

  const wrongShot = readStore.readWorkflowPackageJobsForScope({
    ...scope,
    shotId: "another-shot",
  });
  assert.deepEqual(wrongShot, { active: null, latest: null, error: null });

  const corrupt = new DatabaseSync(ledgerPath);
  const insertCorrupt = corrupt.prepare(`
    INSERT INTO cockpit_jobs (
      id, kind, job_class, status, project_id, resource_type, resource_id,
      shot_id, stage, payload_json, result_json, attempts, stop_requested,
      created_at, updated_at
    ) VALUES (?, 'workflow-package', 'gpu', 'queued', ?, 'project-keyframe', ?, ?,
      'keyframe', ?, ?, 0, 0, ?, ?)
  `);
  insertCorrupt.run(
    "malformed-payload",
    "project-a",
    "same-shot-id",
    "same-shot-id",
    "{not-json",
    "{}",
    "2026-07-14T00:03:00.000Z",
    "2026-07-14T00:03:00.000Z",
  );
  insertCorrupt.run(
    "malformed-result",
    "project-c",
    "same-shot-id",
    "same-shot-id",
    "{}",
    "[not-an-object]",
    "2026-07-14T00:04:00.000Z",
    "2026-07-14T00:04:00.000Z",
  );
  corrupt.close();

  const malformedPayload = readStore.readWorkflowPackageJobsForScope(scope);
  assert.equal(malformedPayload.active?.id, "malformed-payload");
  assert.match(
    malformedPayload.active?.payload.workflowPackageReadError,
    /payload_json is not a JSON object/,
  );
  assert.match(
    malformedPayload.active?.result.workflowPackageReadError,
    /payload_json is not a JSON object/,
  );
  assert.equal(malformedPayload.error, null);

  const malformedResult = readStore.readWorkflowPackageJobsForScope({
    ...scope,
    projectId: "project-c",
  });
  assert.equal(malformedResult.active?.id, "malformed-result");
  assert.match(
    malformedResult.active?.payload.workflowPackageReadError,
    /result_json is not a JSON object/,
  );
  assert.match(
    malformedResult.active?.result.workflowPackageReadError,
    /result_json is not a JSON object/,
  );
  assert.equal(malformedResult.error, null);

  const verify = new DatabaseSync(ledgerPath, { readOnly: true });
  assert.deepEqual(
    verify.prepare(
      "SELECT type, name FROM sqlite_schema WHERE type IN ('table', 'index', 'trigger') ORDER BY type, name",
    ).all().map((row) => ({ type: row.type, name: row.name })),
    [
      { type: "index", name: "sqlite_autoindex_cockpit_jobs_1" },
      { type: "table", name: "cockpit_jobs" },
    ],
  );
  verify.close();
  assert.deepEqual(await fs.readdir(ledgerDir), ["cockpit.db"]);
});
