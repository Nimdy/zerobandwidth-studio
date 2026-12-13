import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "logs-read-only-"));
const sqliteDir = path.join(tmp, "missing-sqlite");
const sqlitePath = path.join(sqliteDir, "cockpit.db");
const projectDir = path.join(tmp, "project-data");
const projectPath = path.join(projectDir, "db.json");
const comfyLogPath = path.join(tmp, "comfyui-server.log");
process.env.COCKPIT_DB_PATH = sqlitePath;
process.env.ZB_TEST_PROJECT_DATA_DIR = projectDir;
process.env.COMFY_LOG = comfyLogPath;
await fs.mkdir(projectDir, { recursive: true });
await fs.writeFile(
  projectPath,
  JSON.stringify({
    projects: [{
      id: "read-only-project",
      name: "Read-only project",
      updatedAt: "2026-07-14T12:00:00.000Z",
      shots: [],
      designAssets: [],
    }],
  }, null, 2),
  "utf8",
);
await fs.mkdir(path.join(projectDir, "activity"), { recursive: true });
await fs.writeFile(
  path.join(projectDir, "activity", "read-only-project.jsonl"),
  `${JSON.stringify({
    ts: "2026-07-14T12:00:00.000Z",
    kind: "render",
    level: "info",
    message: "Input opened from /home/alice/private/character.png",
  })}\n`,
  "utf8",
);
await fs.writeFile(
  path.join(projectDir, "db-writes.log"),
  "write /mnt/c/Users/alice/private/cockpit.db\n",
  "utf8",
);
await fs.writeFile(
  comfyLogPath,
  [
    "Python executable: /home/alice/ComfyUI/venv/bin/python",
    "Windows input: C:\\Users\\alice\\Pictures\\private.png",
  ].join("\n"),
  "utf8",
);

const beforeBytes = await fs.readFile(projectPath);
const beforeStat = await fs.stat(projectPath);
const logsRoute = await import("@/app/api/logs/route");

after(async () => {
  delete process.env.COCKPIT_DB_PATH;
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.COMFY_LOG;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("Logs GET does not initialize SQLite or migrate the project store", async () => {
  const response = await logsRoute.GET();
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.jobs, []);
  assert.deepEqual(payload.trace, []);

  await assert.rejects(fs.stat(sqliteDir), { code: "ENOENT" });
  assert.deepEqual(await fs.readFile(projectPath), beforeBytes);
  const afterStat = await fs.stat(projectPath);
  assert.equal(afterStat.size, beforeStat.size);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
});

test("Logs GET redacts private host paths at the public response boundary", async () => {
  const response = await logsRoute.GET();
  assert.equal(response.status, 200);
  const serialized = JSON.stringify(await response.json());

  assert.doesNotMatch(serialized, /\/home\/alice/);
  assert.doesNotMatch(serialized, /\/mnt\/c\/Users\/alice/i);
  assert.doesNotMatch(serialized, /C:\\\\Users\\\\alice/i);
  assert.match(serialized, /\[private-path\]/);
});
