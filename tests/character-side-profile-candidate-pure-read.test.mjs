import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "character-side-read-"));
const dbPath = path.join(sandbox, "absent", "cockpit.db");
process.env.COCKPIT_DB_PATH = dbPath;

const store = await import("@/lib/projects/character-side-profile-candidate-store");

after(() => {
  delete process.env.COCKPIT_DB_PATH;
  fs.rmSync(sandbox, { recursive: true, force: true });
});

test("candidate GET-store reads do not create or migrate an absent database", () => {
  assert.equal(fs.existsSync(dbPath), false);
  assert.equal(store.latestCharacterSideProfileCandidate("actor"), null);
  assert.equal(store.readCharacterSideProfileCandidate("missing"), null);
  assert.equal(store.readCharacterSideProfileAcceptance("missing"), null);
  assert.equal(store.readCharacterSideProfileOutputCandidate("missing"), null);
  assert.equal(fs.existsSync(dbPath), false);
});
