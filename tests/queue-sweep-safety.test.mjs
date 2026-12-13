import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { mkProject, mkShot } from "./helpers.mjs";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-queue-sweep-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const { updateShot } = await import("@/lib/projects/store");
const { releaseStuckShots } = await import("@/lib/projects/queue-admin");

async function writeFixture() {
  const shot = {
    ...mkShot({
      id: "shot-1",
      status: "queued",
      stage: "clip",
    }),
    promptId: null,
  };
  const project = mkProject([shot], {
    id: "project-1",
    slug: "queue-sweep-safety",
    name: "Queue sweep safety",
  });
  await fs.mkdir(tmp, { recursive: true });
  await fs.writeFile(
    path.join(tmp, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
    "utf8",
  );
}

async function readShot() {
  const db = JSON.parse(await fs.readFile(path.join(tmp, "db.json"), "utf8"));
  return db.projects[0].shots[0];
}

beforeEach(writeFixture);

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

test("an unreadable ComfyUI queue is unknown and changes no shots", async () => {
  const result = await releaseStuckShots({
    readQueue: async () => {
      throw new Error("queue transport down");
    },
  });

  assert.deepEqual(result.released, []);
  assert.match(result.skipped ?? "", /could not be verified/i);
  assert.equal((await readShot()).status, "queued");
});

test("the exact ownerless busy state can be released", async () => {
  const result = await releaseStuckShots({ readQueue: async () => [] });

  assert.deepEqual(result.released, ["Queue sweep safety · Shot"]);
  const persisted = await readShot();
  assert.equal(persisted.promptId, null);
  assert.equal(persisted.status, "failed");
  assert.equal(persisted.stage, "failed");
});

test("a successor claim after the sweep snapshot defeats the ownerless cleanup", async () => {
  const result = await releaseStuckShots({
    readQueue: async () => {
      await updateShot("project-1", "shot-1", {
        promptId: "successor-run",
        status: "rendering",
        stage: "clip",
      });
      return [];
    },
  });

  assert.deepEqual(result.released, []);
  const persisted = await readShot();
  assert.equal(persisted.promptId, "successor-run");
  assert.equal(persisted.status, "rendering");
});
