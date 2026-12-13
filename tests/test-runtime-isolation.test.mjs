import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";

test("the test harness defaults every mutable runtime store outside real data", () => {
  const realData = path.resolve(process.cwd(), "data");
  const configured = [
    process.env.COCKPIT_DB_PATH,
    process.env.ZB_TEST_PROJECT_DATA_DIR,
    process.env.ZB_TEST_INGREDIENTS_DATA_DIR,
  ];

  for (const value of configured) {
    assert.ok(value, "the test harness must configure every mutable store");
    const resolved = path.resolve(value);
    assert.notEqual(resolved, realData);
    assert.equal(
      resolved.startsWith(`${realData}${path.sep}`),
      false,
      `${resolved} must not be inside ${realData}`,
    );
  }
});

test("standalone source stores and JSONL ledgers write only to the test sandbox", async () => {
  const dataDir = process.env.ZB_TEST_PROJECT_DATA_DIR;
  assert.ok(dataDir);
  const ref = { filename: "fixture.bin", subfolder: "fixtures", type: "output" };

  const [characters, items, locations, motions, voices, signal, preferences, telemetry] =
    await Promise.all([
      import("@/lib/projects/character-store"),
      import("@/lib/projects/item-store"),
      import("@/lib/projects/location-store"),
      import("@/lib/projects/motion-store"),
      import("@/lib/projects/voice-store"),
      import("@/lib/signal/store-server"),
      import("@/lib/qa/preferences"),
      import("@/lib/qa/telemetry"),
    ]);

  await characters.createCharacter({ name: "Test character", description: "fixture" });
  await items.createItem({ type: "prop", name: "Test item", description: "fixture" });
  await locations.createLocation({ name: "Test location", description: "fixture" });
  await motions.createMotion({ label: "Test motion", video: ref, thumb: null, durationSec: 1 });
  await voices.createVoice({
    characterId: "test-character",
    label: "Test voice",
    audio: ref,
    durationSec: 1,
  });
  await signal.createTrack({ name: "Test track" });
  await preferences.appendPreference({ kind: "test-runtime-isolation" });
  await telemetry.appendTelemetry({ kind: "test-runtime-isolation" });

  for (const filename of [
    "characters.json",
    "items.json",
    "locations.json",
    "motions.json",
    "voices.json",
    "signal.json",
    "preferences.jsonl",
    "telemetry.jsonl",
  ]) {
    const stat = await fs.stat(path.join(dataDir, filename));
    assert.ok(stat.size > 0, `${filename} should exist in the disposable data root`);
  }
});
