import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const dataDir = process.env.ZB_TEST_PROJECT_DATA_DIR;
assert.ok(dataDir, "isolated project data directory is required");
const file = path.join(dataDir, "characters.json");

const dormant = {
  master: {
    filename: "upload-front-master.png",
    subfolder: "character-library/actor-1",
    type: "output",
  },
  versions: [
    {
      view: "3q-left",
      ref: {
        filename: "archived-left.png",
        subfolder: "character-library/actor-1",
        type: "output",
      },
      uploaded: false,
      at: "2026-07-12T12:00:00.000Z",
    },
  ],
  defaultLookId: "look-1",
};

test("ordinary four-view writes preserve dormant richer character evidence", async () => {
  await writeFile(
    file,
    JSON.stringify(
      {
        characters: [
          {
            id: "actor-1",
            name: "Before",
            description: "reference actor",
            image: dormant.master,
            views: {
              front: dormant.master,
              "3q-left": {
                filename: "left.png",
                subfolder: "character-library/actor-1",
                type: "output",
              },
              body: {
                filename: "body.png",
                subfolder: "character-library/actor-1",
                type: "output",
              },
            },
            ...dormant,
            pending: [{ view: "side", promptId: "prompt-side" }],
            promptId: null,
            createdAt: "2026-07-12T12:00:00.000Z",
            updatedAt: "2026-07-12T12:00:00.000Z",
          },
        ],
      },
      null,
      2,
    ),
  );

  const store = await import("@/lib/projects/character-store");
  await store.updateCharacter("actor-1", { name: "After" });
  await store.settleViewRenders("actor-1", ["prompt-side"], {
    resolved: {
      side: {
        filename: "side.png",
        subfolder: "character-library/actor-1",
        type: "output",
      },
    },
    stillPending: [],
    done: true,
  });

  const saved = JSON.parse(await readFile(file, "utf8")).characters[0];
  assert.equal(saved.name, "After");
  assert.deepEqual(saved.master, dormant.master);
  assert.deepEqual(saved.versions, dormant.versions);
  assert.equal(saved.defaultLookId, dormant.defaultLookId);
  assert.equal(saved.views["3q-left"].filename, "left.png");
  assert.equal(saved.views.body.filename, "body.png");
  assert.equal(saved.views.side.filename, "side.png");
});
