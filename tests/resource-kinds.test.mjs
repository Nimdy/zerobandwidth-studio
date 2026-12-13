/**
 * Canvas v2 step 0 is a RESTATEMENT, and this is what stops it becoming a claim.
 *
 * A descriptor that drifts from the code it describes is worse than no descriptor:
 * later steps repoint consumers at it, so a wrong fact here becomes a wrong render
 * later. Every assertion below binds the descriptor to the live constant or the
 * live store shape rather than to a copy of it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CHARACTER_VIEWS,
  RESOURCE_KINDS,
  identitySourceView,
  resourceKind,
} from "@/lib/projects/resource-kinds";

test("every kind is resolvable by its own id, and unknown ids fail closed", () => {
  for (const kind of RESOURCE_KINDS) assert.equal(resourceKind(kind.id), kind);
  // Fail closed: an unrecognised kind must refuse, never fall through to a default.
  assert.equal(resourceKind("prop"), null);
  assert.equal(resourceKind(""), null);
});

test("the character reference set is exactly the live CHARACTER_VIEWS set", () => {
  const character = resourceKind("character");
  assert.ok(character);
  // Same MEMBERS, so a view added or removed in character-config.ts breaks this
  // rather than silently leaving the descriptor describing a set that moved.
  assert.deepEqual(
    [...character.referenceSet.map((view) => view.id)].sort(),
    [...CHARACTER_VIEWS].sort(),
  );
});

test("each kind names exactly one identity source", () => {
  for (const kind of RESOURCE_KINDS) {
    const sources = kind.referenceSet.filter((view) => view.isIdentitySource);
    assert.equal(
      sources.length,
      1,
      `${kind.id} must name exactly one identity source, found ${sources.length}`,
    );
    assert.equal(identitySourceView(kind), sources[0]);
  }
});

test("the character identity source is the headshot, not the front angle", () => {
  // verifiedCharacterSource re-verifies the SELECTED Source Artifact at render and
  // the panel pack is generated FROM it; `front` is the legacy coverage angle.
  assert.equal(identitySourceView(resourceKind("character")).id, "headshot");
});

test("adoption records what each kind ACTUALLY does today, not what it should", () => {
  // Characters adopt through an explicit command; items and locations adopt on a
  // successful Run. Both are correct — an establishing image that renders should
  // not need a ceremony — so this is a description, not a deficiency.
  assert.equal(resourceKind("character").adoption, "explicit");
  assert.equal(resourceKind("location").adoption, "direct");
  assert.equal(resourceKind("item").adoption, "direct");
});

test("every kind is reviewable, and reviewability is independent of adoption", () => {
  // The owner's decision, encoded: review is auditing and optional feedback, never
  // a gate. Fusing the two is what silently denied items and locations the ability
  // to carry a note just because their adoption is cheap.
  for (const kind of RESOURCE_KINDS) {
    assert.equal(kind.reviewable, true, `${kind.id} must be reviewable`);
  }
  const adoptions = new Set(RESOURCE_KINDS.map((kind) => kind.adoption));
  assert.ok(
    adoptions.size > 1,
    "adoption must still vary by kind — if it did not, the axis would be pointless",
  );
});

test("the location reference set excludes the legacy 4-angle coverage set", () => {
  // `views` is written by a lane that no longer runs; reading its absence as a
  // render signal already produced one false 'unsettled location' alarm.
  const ids = resourceKind("location").referenceSet.map((view) => view.id);
  assert.deepEqual(ids, ["establishing"]);
});

test("every declared store file is the one its store module actually opens", () => {
  /*
   * REWRITTEN 2026-08-23. This read `data/${kind.storeFile}` from the real data
   * directory and asserted it parsed.
   *
   * `/data` is gitignored, so on a FRESH CLONE the directory does not exist and
   * this threw ENOENT. A clean checkout and CI both ran 1,993 pass / 1 fail while
   * a populated working copy ran 2,028 / 0 -- the suite's result depended on
   * whether the machine happened to carry a producer's files. That is the worst
   * kind of test: it passes for the person who wrote it and fails for everyone
   * else, so it gets ignored rather than fixed.
   *
   * It also asserted almost nothing. `typeof raw === "object"` holds for any JSON
   * object, and the contents are the producer's and change constantly, so the
   * check could not be about them.
   *
   * What the declaration actually needs to guarantee is that `storeFile` names
   * the file the app REALLY reads and writes for that kind -- a wrong name there
   * is a store the Canvas cannot find. That is verifiable from source, needs no
   * ambient data, and is strictly stronger than "a file exists".
   */
  const stores = {
    character: "lib/projects/character-store.ts",
    location: "lib/projects/location-store.ts",
    item: "lib/projects/item-store.ts",
  };

  for (const kind of RESOURCE_KINDS) {
    assert.ok(
      kind.storeFile && kind.storeFile.endsWith(".json"),
      `${kind.id} must declare a JSON store file`,
    );
    const modulePath = stores[kind.id];
    assert.ok(
      modulePath,
      `${kind.id} has no store module in this map; add it, or the kind is unbacked`,
    );
    const source = readFileSync(modulePath, "utf8");
    assert.ok(
      source.includes(`"${kind.storeFile}"`),
      `${modulePath} must open ${kind.storeFile}, which is what ${kind.id} declares. `
        + "A declared name the store does not use is a store the Canvas cannot find.",
    );
  }
});

test("only the kinds with a frozen per-shot snapshot name a descriptor field", () => {
  assert.equal(resourceKind("character").descriptorField, "castDescriptors");
  assert.equal(resourceKind("location").descriptorField, "locationDescriptors");
  // Items are bound by id alone — there is no project.itemDescriptors.
  assert.equal(resourceKind("item").descriptorField, null);
});

test("the derived Canvas tabs are byte-identical to the literal they replaced", async () => {
  const { CANVAS_TABS } = await import("@/lib/projects/resource-kinds");
  // The exact array components/canvas-studio.tsx declared before step 0, including
  // ORDER — the studio reads `?tab=` and deep-links the old /characters and
  // /locations URLs, so a reordered or renamed id is a broken link, not a cosmetic
  // change. This is the "no behaviour change" claim, proven rather than asserted.
  assert.deepEqual(
    CANVAS_TABS.map((tab) => ({ id: tab.id, label: tab.label, emoji: tab.emoji })),
    [
      { id: "characters", label: "Characters", emoji: "🧑‍🎤" },
      { id: "items", label: "Items", emoji: "🎨" },
      { id: "locations", label: "Locations", emoji: "🗺" },
    ],
  );
});

test("the studio derives its tabs instead of restating them", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(
    new URL("../components/canvas-studio.tsx", import.meta.url),
    "utf8",
  );
  // Asserting what MUST be present, per handoff contract rule 8. A reintroduced
  // literal would silently diverge from the registry the moment a kind is added.
  assert.match(source, /const TABS = CANVAS_TABS;/);
});
