import { test } from "node:test";
import assert from "node:assert/strict";
import { designSuggestions } from "@/lib/projects/design-suggestions";

const PROJECT = {
  mood: "hypnotic, emotional",
  colorWorld: "cyan, amber, indigo",
  genre: "deep house",
};

test("suggestions change with the selected type", () => {
  const style = designSuggestions("style", PROJECT, 1, 5);
  const prop = designSuggestions("prop", PROJECT, 1, 5);
  const styleNames = new Set(style.map((s) => s.name));
  // Different banks — no overlap between a style tray and a prop tray.
  assert.ok(prop.every((s) => !styleNames.has(s.name)));
  assert.equal(style.length, 5);
  assert.equal(prop.length, 5);
});

test("same (type, seed) is deterministic; a new seed reshuffles", () => {
  const a = designSuggestions("motif", PROJECT, 7, 5);
  const b = designSuggestions("motif", PROJECT, 7, 5);
  assert.deepEqual(a, b);
  const c = designSuggestions("motif", PROJECT, 8, 5);
  assert.notDeepEqual(
    a.map((s) => s.name),
    c.map((s) => s.name),
  );
});

test("templates are colored by the project's palette and mood", () => {
  // Trays are seeded — scan a few seeds; slotted templates must draw from the
  // project's own terms, never leak the {color}/{mood} placeholders.
  const all = [1, 2, 3, 4, 5].flatMap((seed) => designSuggestions("style", PROJECT, seed, 10));
  const text = all.map((s) => s.description).join(" ");
  assert.ok(!text.includes("{color}") && !text.includes("{mood}"));
  assert.ok(/cyan|amber|indigo/.test(text), "expected a project color in the tray");
});

test("invented custom types get a blended, non-empty tray", () => {
  const tray = designSuggestions("creature", PROJECT, 3, 6);
  assert.equal(tray.length, 6);
  for (const s of tray) {
    assert.ok(s.name.length > 1);
    assert.ok(s.description.length > 10);
  }
});

test("empty project fields fall back gracefully", () => {
  const tray = designSuggestions("wardrobe", {}, 2, 4);
  assert.equal(tray.length, 4);
  assert.ok(tray.every((s) => !s.description.includes("{")));
});
