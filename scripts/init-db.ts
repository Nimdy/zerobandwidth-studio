import { cockpitDb, cockpitDbPath } from "../lib/server/sqlite.ts";

const db = cockpitDb();
const row = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cockpit_jobs'")
  .get() as { name?: string } | undefined;

if (row?.name !== "cockpit_jobs") {
  throw new Error("SQLite migration did not create cockpit_jobs.");
}

const telemetry = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'telemetry_render_attempts'")
  .get() as { name?: string } | undefined;

if (telemetry?.name !== "telemetry_render_attempts") {
  throw new Error("SQLite migration did not create telemetry_render_attempts.");
}

const workflows = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'telemetry_workflow_snapshots'")
  .get() as { name?: string } | undefined;

if (workflows?.name !== "telemetry_workflow_snapshots") {
  throw new Error("SQLite migration did not create telemetry_workflow_snapshots.");
}

console.log(`SQLite ready: ${cockpitDbPath()}`);
