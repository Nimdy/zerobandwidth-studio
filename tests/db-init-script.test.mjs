import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import assert from "node:assert/strict";

test("npm run db:init resolves repository TypeScript aliases in raw Node", () => {
  const sandbox = mkdtempSync(path.join(os.tmpdir(), "zb-db-init-script-"));
  try {
    const result = spawnSync("npm", ["run", "db:init"], {
      cwd: process.cwd(),
      encoding: "utf8",
      env: {
        ...process.env,
        COCKPIT_DB_PATH: path.join(sandbox, "cockpit.db"),
        // This contract exercises raw-Node alias/schema setup. Optional host
        // QA installations are qualified separately, not inherited by this DB.
        COCKPIT_PYTHON: path.join(sandbox, "no-optional-qa-venv"),
      },
    });
    assert.equal(
      result.status,
      0,
      `db:init failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
    assert.match(result.stdout, /SQLite ready:/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
