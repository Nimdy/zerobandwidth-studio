import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "character-look-adopt-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = tmp;

const headshot = { filename: "head.png", subfolder: "characters/a", type: "output" };
const body = { filename: "body.png", subfolder: "characters/a", type: "output" };
const prior = { filename: "prior.png", subfolder: "looks/a", type: "output" };
const output = { filename: "new.png", subfolder: "character-look-previews/run", type: "output" };
const character = {
  id: "actor-1",
  name: "Actor",
  description: "Actor",
  image: headshot,
  views: { headshot, body },
  looks: [{
    id: "look-1",
    name: "Tech coat",
    description: "reflective tech coat",
    config: { top: "reflective tech coat" },
    image: prior,
    promptId: null,
  }],
  promptId: null,
  createdAt: "2026-07-18T00:00:00.000Z",
  updatedAt: "2026-07-18T00:00:00.000Z",
};
await fs.writeFile(
  path.join(tmp, "characters.json"),
  JSON.stringify({ characters: [character] }),
);

const store = await import("@/lib/projects/character-store");

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(tmp, { recursive: true, force: true });
});

const provenance = {
  version: 1,
  kind: "reviewed-character-look-adoption",
  runId: "44444444-4444-4444-8444-444444444444",
  sourceSha256: "a".repeat(64),
  outputReceiptEventId: "b".repeat(64),
  artifactSha256: "c".repeat(64),
  byteLength: 300,
  humanVerdictEventId: "d".repeat(64),
  adopterId: "character-studio-easy-mode",
  adoptedAt: "2026-07-18T01:00:00.000Z",
};

function command(overrides = {}) {
  return {
    lookId: "look-1",
    expected: {
      name: "Tech coat",
      description: "reflective tech coat",
      config: { top: "reflective tech coat" },
      image: prior,
      headshot,
      fullBody: body,
    },
    output,
    provenance,
    ...overrides,
  };
}

test("Use New archives the prior Look image and exact adoption replay is idempotent", async () => {
  const adopted = await store.commitReviewedCharacterLookImage("actor-1", command());
  assert.equal(adopted.outcome, "adopted");
  const look = adopted.character.looks[0];
  assert.deepEqual(look.image, output);
  assert.deepEqual(look.imageProvenance, provenance);
  assert.equal(look.versions.length, 1);
  assert.deepEqual(look.versions[0].image, prior);

  const replay = await store.commitReviewedCharacterLookImage("actor-1", command());
  assert.equal(replay.outcome, "already-adopted");
  assert.equal(replay.character.looks[0].versions.length, 1);
});

test("an old comparison cannot overwrite a later Look Plan or baseline choice", async () => {
  await store.updateLook("actor-1", "look-1", { description: "changed plan" });
  await assert.rejects(
    store.commitReviewedCharacterLookImage("actor-1", command({
      provenance: { ...provenance, runId: "55555555-5555-4555-8555-555555555555" },
    })),
    (error) => {
      assert.ok(error instanceof store.CharacterReferenceMutationError);
      assert.equal(error.code, "stale-target");
      return true;
    },
  );
  assert.deepEqual((await store.getCharacter("actor-1")).looks[0].image, output);
});
