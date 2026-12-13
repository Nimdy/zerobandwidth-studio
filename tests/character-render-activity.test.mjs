import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";

const dataDir = process.env.ZB_TEST_PROJECT_DATA_DIR;
assert.ok(dataDir, "isolated project data directory is required");
await writeFile(
  path.join(dataDir, "characters.json"),
  JSON.stringify({
    characters: [
      {
        id: "actor-1",
        name: "Actor One",
        description: "",
        image: null,
        promptId: null,
        createdAt: "2026-07-13T12:00:00.000Z",
        updatedAt: "2026-07-13T12:00:00.000Z",
      },
    ],
  }),
);

const { cockpitDb } = await import("@/lib/server/sqlite");
const { characterRenderActivity } = await import(
  "@/lib/projects/character-activity-server"
);
const activityRoute = await import(
  "@/app/api/characters/[id]/activity/route"
);
const telemetryRoute = await import("@/app/api/telemetry/route");
const { telemetryAttemptScope } = await import(
  "@/lib/qa/telemetry-attempt-scope"
);

const insertAttempt = cockpitDb().prepare(
  `INSERT INTO telemetry_render_attempts
   (id, kind, shot_id, shot_label, character_look_name, template_id,
    workflow_hash, status, prompt_id, seed, width, height, render_seconds,
    prompt_raw, negative_prompt, active_weight_ref, artifact_keyframe_json,
    created_at, updated_at, finished_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

function addAttempt({
  id,
  kind = "character-view",
  actorId = "actor-1",
  at = "2026-07-13T12:00:00.000Z",
}) {
  insertAttempt.run(
    id,
    kind,
    actorId,
    "Actor One",
    "front",
    "z-image-turbo",
    `sha-${id}`,
    "succeeded",
    id,
    42,
    768,
    1152,
    12.3,
    "submitted prompt",
    "negative prompt",
    null,
    JSON.stringify({
      image: {
        filename: `${id}.png`,
        subfolder: "character-library/actor-1",
        type: "output",
      },
    }),
    at,
    at,
    at,
  );
}

test.before(() => {
  addAttempt({ id: "old-character-attempt" });
  addAttempt({
    id: "character-shot-attempt",
    kind: "character-shot",
    at: "2026-07-13T12:01:00.000Z",
  });
  addAttempt({ id: "other-actor-attempt", actorId: "actor-2" });
  addAttempt({ id: "item-attempt", kind: "item-render" });
  for (let index = 0; index < 90; index += 1) {
    addAttempt({
      id: `newer-${index}`,
      actorId: "actor-newer",
      at: new Date(Date.UTC(2026, 6, 14, 12, 0, index)).toISOString(),
    });
  }
});

test("character activity is an entity-scoped read-only telemetry projection", async () => {
  const direct = characterRenderActivity("actor-1", 30);
  assert.deepEqual(
    direct.map((item) => item.id),
    ["character-shot-attempt", "old-character-attempt"],
  );
  assert.equal(direct[1].artifact.filename, "old-character-attempt.png");
  assert.equal(direct[0].dimensions, "768×1152");
  assert.equal(direct[0].prompt, "submitted prompt");

  const db = cockpitDb();
  const before = db.prepare("SELECT total_changes() AS n").get().n;
  const response = await activityRoute.GET(
    new Request("http://localhost/api/characters/actor-1/activity"),
    { params: Promise.resolve({ id: "actor-1" }) },
  );
  assert.equal(response.status, 200);
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, before);
  const payload = await response.json();
  assert.equal(payload.scope, "render-activity");
  assert.equal(payload.items.length, 2);
});

test("an exact telemetry case link survives beyond the newest case window", async () => {
  const response = await telemetryRoute.GET(
    new Request(
      "http://localhost/api/telemetry?case=old-character-attempt&limit=20",
    ),
  );
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.ok(
    payload.forensics.cases.some(
      (entry) => entry.id === "old-character-attempt",
    ),
  );
});

test("the telemetry UI classifies character shots as library work", () => {
  assert.equal(telemetryAttemptScope("character-shot", null), "library");
  const scopeSource = readFileSync(
    new URL("../lib/qa/telemetry-attempt-scope.ts", import.meta.url),
    "utf8",
  );
  assert.match(scopeSource, /"character-shot"/);
});
