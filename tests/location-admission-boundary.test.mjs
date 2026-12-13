import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PROMPT_TEXT_MAX_LENGTH } from "@/lib/projects/prompt-text";

const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), "cockpit-location-admission-"));
process.env.ZB_TEST_PROJECT_DATA_DIR = storeDir;

const locations = await import("@/lib/projects/location-store");
const {
  parseLocationCreateInput,
  parseLocationPatchInput,
} = await import("@/lib/projects/location-input");
const {
  LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH,
} = await import("@/lib/projects/location-establishing-recipe");

after(async () => {
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  await fs.rm(storeDir, { recursive: true, force: true });
});

test("Location creation preserves exact description bytes while normalizing optional name metadata", async () => {
  const description = "  Rain crosses the empty courtyard.\r\nBlue practical light remains.\t ";
  const location = await locations.createLocation({
    name: "  Harbor hotel  ",
    description,
    config: {
      place: "  hotel courtyard  ",
      weather: "rain",
      elements: "",
    },
  });
  assert.equal(location.name, "Harbor hotel");
  assert.equal(location.description, description);
  assert.deepEqual(location.config, {
    place: "  hotel courtyard  ",
    weather: "rain",
    elements: "",
  });
});

test("Location creation requires a JSON object with only declared source fields", () => {
  for (const body of [null, [], "location", 42]) {
    assert.throws(() => parseLocationCreateInput(body), /object/i);
  }
  assert.throws(
    () => parseLocationCreateInput({ description: "Empty lobby", forged: true }),
    /unsupported.*forged/i,
  );
});

test("Location creation validates source text without rewriting accepted description bytes", () => {
  for (const name of [42, {}, []]) {
    assert.throws(
      () => parseLocationCreateInput({ name, description: "Empty lobby" }),
      /name.*string/i,
    );
  }
  assert.throws(
    () => parseLocationCreateInput({ name: "x".repeat(81), description: "Empty lobby" }),
    /name.*80/i,
  );
  assert.throws(
    () => parseLocationCreateInput({ name: "bad\0name", description: "Empty lobby" }),
    /name.*control/i,
  );

  for (const description of [undefined, null, 42, {}, []]) {
    assert.throws(
      () => parseLocationCreateInput({ description }),
      /description.*string/i,
    );
  }
  assert.throws(
    () => parseLocationCreateInput({ description: " \t\r\n " }),
    /description.*non-whitespace/i,
  );
  assert.throws(
    () => parseLocationCreateInput({ description: "bad\u007fdescription" }),
    /description.*control/i,
  );
  assert.throws(
    () => parseLocationCreateInput({
      description: "x".repeat(LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH + 1),
    }),
    new RegExp(`description.*${LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH}`, "i"),
  );

  const exact = `  ${"x".repeat(LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH - 4)}\r\n`;
  assert.deepEqual(parseLocationCreateInput({ name: "   ", description: exact }), {
    name: "",
    description: exact,
  });
  assert.deepEqual(parseLocationCreateInput({ description: "Empty lobby" }), {
    name: "",
    description: "Empty lobby",
  });
});

test("LocationConfig admits only its seven known safe string fields", () => {
  const base = { description: "Empty lobby" };
  for (const config of [null, [], "rain", 42, new Date()]) {
    assert.throws(
      () => parseLocationCreateInput({ ...base, config }),
      /config.*object/i,
    );
  }
  assert.throws(
    () => parseLocationCreateInput({ ...base, config: { lens: "35mm" } }),
    /config.*unsupported.*lens/i,
  );
  assert.throws(
    () => parseLocationCreateInput({ ...base, config: { weather: 42 } }),
    /config\.weather.*string/i,
  );
  assert.throws(
    () => parseLocationCreateInput({ ...base, config: { palette: "cyan\0gold" } }),
    /config\.palette.*control/i,
  );
  assert.throws(
    () => parseLocationCreateInput({ ...base, config: { elements: "x".repeat(PROMPT_TEXT_MAX_LENGTH + 1) } }),
    new RegExp("config\\.elements.*" + PROMPT_TEXT_MAX_LENGTH, "i"),
  );

  const config = {
    place: "  hotel courtyard  ",
    timeOfDay: "midnight",
    weather: "rain",
    lighting: "neon\r\npracticals",
    mood: "",
    palette: "cyan, amber",
    elements: "wet stone\treflections",
  };
  assert.deepEqual(parseLocationCreateInput({ ...base, config }), {
    name: "",
    description: base.description,
    config,
  });
});

test("Location PATCH is partial, exact, and rejects malformed or undeclared source edits", () => {
  for (const body of [null, [], "location", 42]) {
    assert.throws(() => parseLocationPatchInput(body), /object/i);
  }
  assert.throws(
    () => parseLocationPatchInput({ image: { filename: "forged.png" } }),
    /unsupported.*image/i,
  );
  for (const name of [null, 42, "", " \t\r\n ", "bad\0name", "x".repeat(81)]) {
    assert.throws(() => parseLocationPatchInput({ name }), /name/i);
  }
  for (const description of [null, 42, "", " \t\r\n ", "bad\u007fdescription"] ) {
    assert.throws(() => parseLocationPatchInput({ description }), /description/i);
  }
  assert.throws(
    () => parseLocationPatchInput({
      description: "x".repeat(LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH + 1),
    }),
    /description/i,
  );
  assert.throws(
    () => parseLocationPatchInput({ config: { unknown: "field" } }),
    /config.*unsupported/i,
  );

  const exactDescription = "  Empty lobby under blue light.\r\nCamera faces north.\t ";
  const exactConfig = { mood: "  lonely  ", elements: "" };
  assert.deepEqual(parseLocationPatchInput({}), {});
  assert.deepEqual(
    parseLocationPatchInput({
      name: "  Revised lobby  ",
      description: exactDescription,
      config: exactConfig,
    }),
    {
      name: "Revised lobby",
      description: exactDescription,
      config: exactConfig,
    },
  );
});

test("Location POST and PATCH routes validate exact request bodies before persistence", async () => {
  const [createSource, patchSource] = await Promise.all([
    fs.readFile(new URL("../app/api/locations/route.ts", import.meta.url), "utf8"),
    fs.readFile(new URL("../app/api/locations/[id]/route.ts", import.meta.url), "utf8"),
  ]);

  const createParse = createSource.indexOf("parseLocationCreateInput(");
  const createWrite = createSource.indexOf("createLocation(", createParse);
  assert.ok(createParse >= 0 && createWrite > createParse);
  assert.match(createSource, /LocationInputError[\s\S]+?status:\s*400/);
  assert.doesNotMatch(createSource, /description\?\.trim\(\)/);

  const patchParse = patchSource.indexOf("parseLocationPatchInput(");
  const patchWrite = patchSource.indexOf("updateLocation(id, patch)", patchParse);
  assert.ok(patchParse >= 0 && patchWrite > patchParse);
  assert.match(patchSource, /LocationInputError[\s\S]+?status:\s*400/);
  assert.doesNotMatch(patchSource, /const description = body\.description\.trim\(\)/);
});

test("Location store source writes fail closed when an internal caller bypasses the routes", async () => {
  await assert.rejects(
    () => locations.createLocation({ name: "Unsafe", description: "bad\0description" }),
    /description.*control/i,
  );
  await assert.rejects(
    () => locations.createLocation({
      name: "Unsafe",
      description: "Empty lobby",
      config: { place: 42 },
    }),
    /config\.place.*string/i,
  );

  const location = await locations.createLocation({
    name: "Safe lobby",
    description: "Original exact description",
    config: { place: "hotel lobby" },
  });
  for (const patch of [
    { name: "  " },
    { description: "bad\u007fdescription" },
    { config: { place: "lobby", unsafe: "field" } },
  ]) {
    await assert.rejects(() => locations.updateLocation(location.id, patch), /Location/i);
  }
  const observed = await locations.getLocation(location.id);
  assert.equal(observed.name, "Safe lobby");
  assert.equal(observed.description, "Original exact description");
  assert.deepEqual(observed.config, { place: "hotel lobby" });
});
