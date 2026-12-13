import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESIGN_ASSET_TYPES,
  compactJoin,
  designAssetDims,
  designAssetRefPrompt,
  featuringFragment,
  resolveAssetType,
  styleContract,
} from "@/lib/projects/design-board";
import { mkAsset } from "./helpers.mjs";

// ── Type resolution ──────────────────────────────────────────────────────────

test("suggested types resolve to their shipped data", () => {
  const style = resolveAssetType("style");
  assert.equal(style.label, "Style");
  assert.equal(style.emoji, "🎨");
  assert.equal(style.promptRole, "style");
  assert.equal(resolveAssetType("location-ref").promptRole, "setting");
  assert.equal(resolveAssetType("prop").promptRole, "subject");
  assert.equal(resolveAssetType("motif").promptRole, "style");
  assert.equal(resolveAssetType("wardrobe").promptRole, "subject");
});

test("custom types are first-class: subject role, capitalized label, own id", () => {
  const t = resolveAssetType("neon-signage");
  assert.equal(t.id, "neon-signage");
  assert.equal(t.label, "Neon-signage");
  assert.equal(t.promptRole, "subject"); // safest default for the undiscovered
  assert.equal(t.emoji, "🧩");
  // A custom type is NOT silently coerced onto a suggested one.
  assert.equal(DESIGN_ASSET_TYPES.some((s) => s.id === t.id), false);
});

test("blank type still resolves (subject role, generic label)", () => {
  const t = resolveAssetType("  ");
  assert.equal(t.promptRole, "subject");
  assert.equal(t.label, "Asset");
});

// ── Reference render prompts (per prompt role) ───────────────────────────────

test("style assets render as a style reference board", () => {
  const p = designAssetRefPrompt({ type: "style", description: "grainy 16mm film, teal shadows" });
  assert.match(p, /^style reference board, grainy 16mm film, teal shadows, cohesive visual style study/);
  assert.match(p, /no text, no watermark, no logo/);
});

test("setting assets render as a wide establishing reference", () => {
  const p = designAssetRefPrompt({ type: "location-ref", description: "abandoned lighthouse" });
  assert.match(p, /^abandoned lighthouse/);
  assert.match(p, /wide cinematic establishing reference/);
  assert.match(p, /no people/);
});

test("subject assets (incl. custom types) render as a clean studio reference", () => {
  for (const type of ["prop", "wardrobe", "hologram-pet"]) {
    const p = designAssetRefPrompt({ type, description: "a cracked gold telephone" });
    assert.match(p, /^studio reference of a cracked gold telephone/, type);
    assert.match(p, /clean seamless neutral backdrop/, type);
  }
});

test("render dims are role-appropriate multiples of 32", () => {
  assert.deepEqual(designAssetDims("location-ref"), { width: 1024, height: 576 });
  assert.deepEqual(designAssetDims("style"), { width: 1024, height: 1024 });
  assert.deepEqual(designAssetDims("anything-custom"), { width: 1024, height: 1024 });
  for (const d of [designAssetDims("location-ref"), designAssetDims("style")]) {
    assert.equal(d.width % 32, 0);
    assert.equal(d.height % 32, 0);
  }
});

// ── Compaction ───────────────────────────────────────────────────────────────

test("compactJoin keeps whole fragments within the budget", () => {
  assert.equal(compactJoin(["aaa", "bbb", "ccc"], 100), "aaa; bbb; ccc");
  // "aaa; bbb" = 8 chars fits, adding "; ccc" would exceed 10 → dropped whole.
  assert.equal(compactJoin(["aaa", "bbb", "ccc"], 10), "aaa; bbb");
  assert.equal(compactJoin(["", "  ", "x"], 10), "x"); // blanks skipped
  assert.equal(compactJoin([], 10), "");
});

test("compactJoin hard-truncates only an overlong FIRST fragment", () => {
  const out = compactJoin(["x".repeat(50)], 20);
  assert.equal(out.length <= 20, true);
  assert.match(out, /…$/);
});

// ── Style contract + Featuring fragments ─────────────────────────────────────

test("styleContract joins style-role assets only (style + motif)", () => {
  const s = styleContract([
    mkAsset({ id: "s1", type: "style", description: "grainy 16mm film" }),
    mkAsset({ id: "p1", type: "prop", description: "gold telephone" }),
    mkAsset({ id: "m1", type: "motif", description: "recurring moth silhouettes" }),
    mkAsset({ id: "s2", type: "style", description: "  " }), // blank skipped
  ]);
  assert.equal(s, "grainy 16mm film; recurring moth silhouettes");
});

test("styleContract respects the ~300 char budget and empty boards", () => {
  const long = Array.from({ length: 10 }, (_, i) =>
    mkAsset({ id: `s${i}`, type: "style", description: `style fragment ${i} `.repeat(5) }),
  );
  assert.equal(styleContract(long).length <= 300, true);
  assert.equal(styleContract(undefined), "");
  assert.equal(styleContract([]), "");
});

test("featuringFragment resolves ids in shot order, skipping missing + non-subject", () => {
  const assets = [
    mkAsset({ id: "p1", type: "prop", description: "gold telephone" }),
    mkAsset({ id: "w1", type: "wardrobe", description: "crimson silk suit" }),
    mkAsset({ id: "s1", type: "style", description: "grainy 16mm" }),
    mkAsset({ id: "c1", type: "sidekick-drone", description: "hovering chrome drone" }),
  ];
  assert.equal(
    featuringFragment(assets, ["w1", "ghost", "s1", "p1", "c1", "p1"]),
    "crimson silk suit; gold telephone; hovering chrome drone",
  );
  assert.equal(featuringFragment(assets, undefined), "");
  assert.equal(featuringFragment(assets, []), "");
  assert.equal(featuringFragment(undefined, ["p1"]), "");
});
