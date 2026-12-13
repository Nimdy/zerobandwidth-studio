import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LOCATION_LOOK_PRESETS,
  LOCATION_VIEWS,
  locationViewPrompt,
} from "@/lib/projects/location-config";

const DESC = "rain-soaked neon city street after midnight";

test("view prompts carry their framing keywords", () => {
  const p = (v) => locationViewPrompt(v, DESC);
  assert.match(p("establishing"), /wide establishing master shot/);
  assert.match(p("establishing"), /whole empty space/);
  assert.match(p("medium"), /empty staging area/);
  assert.match(p("detail"), /close-up detail/);
  assert.match(p("detail"), /textures/);
  assert.match(p("alternate"), /reverse angle/);
  assert.match(p("alternate"), /opposite side/);
});

test("location views never invite a person in (the 'performer would stand' bug)", () => {
  for (const v of LOCATION_VIEWS) {
    const p = locationViewPrompt(v, DESC);
    // The positive-side language must emphasise EMPTINESS (z-image cfg=1 ignores
    // the negative), and must NEVER describe where a performer stands.
    assert.match(p, /empty|unpopulated|deserted/, `${v} emphasises emptiness`);
    assert.doesNotMatch(p, /performer would stand|where a performer/, `${v} never sites a performer`);
  }
});

test("every view prompt leads with the location description and bans people/text", () => {
  for (const v of LOCATION_VIEWS) {
    const p = locationViewPrompt(v, `  ${DESC}  `);
    assert.ok(p.startsWith(DESC), `${v} starts with the trimmed description`);
    assert.match(p, /no people/);
    assert.match(p, /no text, no watermark/);
  }
});

test("look presets: unique ids, labels, lighting-only fragments", () => {
  assert.equal(LOCATION_LOOK_PRESETS.length, 8);
  const ids = LOCATION_LOOK_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  for (const id of [
    "golden-hour", "night-neon", "blue-hour", "overcast",
    "rain-wet-streets", "dawn-fog", "harsh-noon", "candlelit",
  ]) {
    assert.ok(ids.includes(id), `preset ${id} exists`);
  }
  for (const p of LOCATION_LOOK_PRESETS) {
    assert.ok(p.label.trim().length > 0, `${p.id} has a label`);
    assert.ok(p.description.trim().length > 0, `${p.id} has a fragment`);
    // Light quality only — a fragment must never name a place.
    assert.doesNotMatch(p.description, /\b(street|room|beach|rooftop|forest|city)\b/i, p.id);
  }
});

/*
 * `locationLookPrompt` was deleted on 2026-08-21 with the location-look render
 * route, its only caller. This asserted the composed prompt kept the location
 * description, appended the lighting fragment, and said "establishing shot" and
 * "no people".
 *
 * Retired with the function rather than skipped: a test asserting the behaviour
 * of something that does not exist tests nothing, and `test-skip-guard` has no
 * bucket for it. The LIGHTING FRAGMENT assertions above survive and still run -
 * they guard the fragments themselves, which are still stored on a Location.
 */
