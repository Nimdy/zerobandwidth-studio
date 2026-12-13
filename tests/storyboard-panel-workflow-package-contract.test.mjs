import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * The panel sketch payload contract.
 *
 * Modelled on the item lane, with four deliberate divergences. Each divergence
 * is a DEFECT if copied literally, so each has a test here that would fail if
 * someone "restored consistency" with the item lane.
 */
const C = await import("@/lib/projects/storyboard-panel-workflow-package-contract");
const T = await import("@/lib/projects/storyboard-board-types");
const SC = await import("@/lib/projects/storyboard-style-contract");
const S = await import("@/lib/projects/storyboard-panel-contract");

const PROJECT = "b0565c4a-dda2-4f7e-a021-1ee656871272";
const panel = (over = {}) => ({
  id: "22222222-2222-4222-8222-222222222222",
  sketchPrompt: "a vast dark archive hall, floating scrolls",
  seed: 4242,
  ...over,
});

test("a payload built from a panel validates, and binds exactly what the panel says", () => {
  const built = C.createStoryboardPanelSketchPayload({ projectId: PROJECT, panel: panel() });
  const bindings = new Map(built.bindings.map((b) => [b.slotId, b.value]));
  assert.equal(bindings.get("prompt"), T.composeStoryboardSketchPrompt(panel().sketchPrompt));
  assert.equal(bindings.get("seed"), 4242);
  assert.equal(bindings.get("width"), T.STORYBOARD_PANEL_WIDTH);
  assert.equal(bindings.get("height"), T.STORYBOARD_PANEL_HEIGHT);
  assert.equal(bindings.get("outputPrefix"), `storyboard/${PROJECT}/${panel().id}`);
  assert.equal(built.engine, "z-image");
  assert.equal(built.resource.type, "storyboard-panel");
});

test("the payload's SHA is the one the CAS will re-derive from the stored panel", () => {
  /*
   * THE WHOLE POINT. claimStoryboardPanelRender re-derives the source SHA from
   * the panel record; if the payload's differs by even a byte the claim comes
   * back `diverged` and the panel can never be rendered.
   */
  const p = panel();
  const built = C.createStoryboardPanelSketchPayload({ projectId: PROJECT, panel: p });
  const fromStore = S.storyboardPanelSourceSha256(S.storyboardPanelSourceSnapshot({ id: PROJECT }, p));
  assert.equal(built.resource.sourceSha256, fromStore);
});

test("DIVERGENCE 1: the request accepts nothing at all", () => {
  /*
   * The item lane takes prompt, seed, width and height. This one cannot: all
   * three are inside the source SHA, so a caller-supplied value produces a
   * payload the CAS can never re-derive -- permanently diverged.
   */
  assert.deepEqual(C.parseStoryboardPanelSketchRequest(""), {});
  assert.deepEqual(C.parseStoryboardPanelSketchRequest("{}"), {});
  for (const body of ['{"seed":7}', '{"prompt":"x"}', '{"width":512,"height":512}']) {
    assert.throws(
      () => C.parseStoryboardPanelSketchRequest(body),
      /takes no settings/,
      `${body} must be refused by name so the caller learns why`,
    );
  }
  assert.throws(() => C.parseStoryboardPanelSketchRequest("not json"), /not valid JSON/);
});

test("DIVERGENCE 2: the raster is pinned, and the item lane's /32 rule would reject it", () => {
  /*
   * 816 % 32 = 16. Copying `validDimension` would refuse this lane's own raster
   * inside its own self-assert, and EVERY admission would 409 about dimensions
   * the producer never chose.
   */
  assert.equal(T.STORYBOARD_PANEL_HEIGHT % 32, 16, "the height genuinely fails the item lane's rule");
  assert.equal(T.STORYBOARD_PANEL_HEIGHT % 16, 0, "and genuinely satisfies EmptySD3LatentImage's step");
  assert.equal(T.STORYBOARD_PANEL_WIDTH % 16, 0);

  const built = C.createStoryboardPanelSketchPayload({ projectId: PROJECT, panel: panel() });
  const tampered = structuredClone(built);
  tampered.bindings = tampered.bindings.map((b) =>
    b.slotId === "height" ? { ...b, value: 896 } : b);
  /*
   * DERIVED FROM THE CONSTANTS, not written as a literal. This read
   * `/must be exactly 1184x880/` and was the only thing that failed when the
   * raster moved to the shot's own aspect -- a test asserting the old number
   * back rather than asserting the rule. The rule is that the message names
   * whatever the raster IS.
   */
  assert.throws(
    () => C.assertStoryboardPanelSketchPayload(tampered),
    new RegExp(`must be exactly ${T.STORYBOARD_PANEL_WIDTH}x${T.STORYBOARD_PANEL_HEIGHT}`),
  );
});

test("DIVERGENCE 3: the prompt ceiling is derived from the style clause, not a literal 2000", () => {
  /*
   * A maxed-out stored panel composes to more than 2000 characters. A copied
   * literal would make it permanently unrenderable, and only at admission --
   * long after the producer saved it.
   */
  const maxRaw = "x".repeat(T.STORYBOARD_MAX_SKETCH_PROMPT_CHARS);
  /*
   * The worst case is a maxed panel prompt AND a maxed board style contract,
   * because both compose into the one bound prompt. Ceiling and worst case are
   * derived from the same constants here, so a change to either moves both --
   * which is the point of the derivation.
   */
  const maxField = "y".repeat(SC.STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS);
  const maxContract = {
    ...SC.emptyStoryboardStyleContract(),
    world: maxField,
    staging: maxField,
    light: maxField,
    /* Deliberately maxed and deliberately irrelevant: the film's look never
     * reaches a sketch prompt, so it must not consume the ceiling. */
    filmLook: maxField,
  };
  const composed = T.composeStoryboardSketchPrompt(maxRaw, maxContract);
  assert.ok(composed.length > 2000, "the composed maximum genuinely exceeds the item lane's literal");
  /*
   * AT LEAST, not exactly -- and the change from `equal` to `ok` is the whole
   * lesson of this test's own failure.
   *
   * It asserted exact equality against ONE combination: default fidelity, no
   * picture axes. That is a true statement about the shape of the derivation
   * and it stayed green while the fidelity clause and then three picture
   * clauses were added, each of which the real ceiling has to cover and none
   * of which this combination composes. Exactness here bought nothing and cost
   * the ability to notice.
   *
   * The ceiling now covers clauses this case does not use, so equality is
   * false by construction. What every case must satisfy is that it FITS -- and
   * the case that overflowed is brute-forced in its own test below, because
   * the worst combination is not one anyone would think to write by hand.
   */
  assert.ok(
    composed.length <= C.STORYBOARD_PANEL_MAX_BOUND_PROMPT,
    `a maxed panel and a maxed contract compose to ${composed.length}, over the `
    + `${C.STORYBOARD_PANEL_MAX_BOUND_PROMPT} ceiling`,
  );

  /*
   * And a board with NO contract must still compose to exactly what it did
   * before contracts existed -- that byte-identity is what let this ship
   * without invalidating a single already-rendered panel.
   */
  assert.equal(
    T.composeStoryboardSketchPrompt(maxRaw, null),
    T.composeStoryboardSketchPrompt(maxRaw),
  );

  const built = C.createStoryboardPanelSketchPayload({
    projectId: PROJECT,
    panel: panel({ sketchPrompt: maxRaw }),
    styleContract: maxContract,
    sceneSetting: "",
  });
  // Identity is not the assertion: the parser returns a NEW object. What matters
  // is that it validates rather than throwing.
  assert.doesNotThrow(
    () => C.assertStoryboardPanelSketchPayload(built),
    "a panel at the editor's own maximum must remain renderable",
  );
});

test("a payload that cites another panel is refused", () => {
  const built = C.createStoryboardPanelSketchPayload({ projectId: PROJECT, panel: panel() });
  const tampered = structuredClone(built);
  tampered.resource.id = "33333333-3333-4333-8333-333333333333";
  assert.throws(() => C.assertStoryboardPanelSketchPayload(tampered), /cites another panel/);
});

test("a tampered prompt, seed or output prefix is refused", () => {
  const base = C.createStoryboardPanelSketchPayload({ projectId: PROJECT, panel: panel() });
  for (const [slot, value, pattern] of [
    ["prompt", "something else entirely", /prompt binding differs/],
    ["seed", 999, /seed binding differs/],
    ["outputPrefix", "somewhere/else", /output prefix/],
  ]) {
    const tampered = structuredClone(base);
    tampered.bindings = tampered.bindings.map((b) => (b.slotId === slot ? { ...b, value } : b));
    assert.throws(() => C.assertStoryboardPanelSketchPayload(tampered), pattern, `${slot} must be checked`);
  }
});

test("an unsafe id cannot reach a ComfyUI output prefix", () => {
  assert.throws(() => C.storyboardPanelOutputPrefix("../escape", "panel"), /not safe/);
  assert.throws(() => C.storyboardPanelOutputPrefix("project", "../escape"), /not safe/);
});

test("THE ADMISSION CEILING FITS EVERY PROMPT THE EDITOR WILL ACCEPT", () => {
  /*
   * Brute-forced across every combination of the four clause tables against a
   * maximum authored prompt and a maximum style contract, because the ceiling
   * has now been missed BY HAND twice in two days.
   *
   * It is derived, and the derivation's own comment says why: the item lane's
   * ceiling applies to a raw box, and copying it here would refuse an
   * already-stored, already-accepted panel at ADMISSION, long after the
   * producer saved it. Then the fidelity clause was added and did not come
   * back here. Then the three picture axes were added and did not either. A
   * `loose` board with all three axes set composed to 3,969 characters against
   * a ceiling of 3,542 -- a false refusal, 427 characters over, on a panel the
   * editor had accepted.
   *
   * A hand-written number cannot hold this. The combination that overflows is
   * not the one anyone would guess, and neither addition was careless -- the
   * derivation is simply not somewhere either author was looking.
   */
  const authored = "x".repeat(T.STORYBOARD_MAX_SKETCH_PROMPT_CHARS);
  /* The real per-field cap, so this measures the editor's true maximum. */
  const maxField = "y".repeat(SC.STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS);
  const base = {
    ...SC.emptyStoryboardStyleContract(),
    world: maxField,
    staging: maxField,
    light: maxField,
    filmLook: maxField,
  };
  /*
   * BOTH RENDERING BRANCHES, added 2026-08-31 with the derived sketch idiom.
   *
   * A contract carrying `styleTags` composes its OWN rendering clause in place
   * of the medium's, so the worst case is no longer "the longest medium clause"
   * -- it is whichever of the two is longer, and the derived one grows with a
   * contract field the editor caps at 400. Looping only the medium-clause branch
   * would be the fourth time this brute force covered every axis but the new
   * one, which is the specific failure its own comment above describes.
   */
  const contracts = [
    ["no style tags", base],
    ["style tags at cap", { ...base, tags: maxField, styleTags: maxField }],
  ];

  /*
   * THE SCENE BAND'S SETTING (#58), the fourth addition to this ceiling and the
   * first looped here in the same commit it was added to the derivation. A
   * band's setting is composed into every panel of the band on both lanes, at
   * up to its own cap, so the worst case is a maxed panel in a band with a
   * maxed setting -- and a brute force that did not loop it would be the
   * spot-check-that-looks-like-one its own comment below describes.
   */
  const settings = [
    ["no setting", ""],
    ["setting at cap", "z".repeat(T.STORYBOARD_SCENE_SETTING_MAX_CHARS)],
  ];

  let worst = 0;
  let worstAt = "";
  /*
   * THE MEDIUM IS IN THIS LOOP NOW, and its absence is why the same defect
   * recurred a third time. This brute force covered fidelity, size, placement
   * and posture and called the composer with NO medium argument -- so it
   * exercised `graphite` forever, which fits by five characters, while every
   * colour medium overflowed by 387 to 506 and the test stayed green.
   *
   * A guard that loops four of five axes is not a brute force; it is a spot
   * check that looks like one.
   */
  for (const [settingLabel, setting] of settings) {
  for (const [label, contract] of contracts) {
    for (const medium of T.STORYBOARD_SKETCH_MEDIA) {
      for (const fidelity of T.STORYBOARD_SKETCH_FIDELITIES) {
        for (const shotSize of T.STORYBOARD_SHOT_SIZES) {
          for (const subjectPlacement of T.STORYBOARD_SUBJECT_PLACEMENTS) {
            for (const subjectPosture of T.STORYBOARD_SUBJECT_POSTURES) {
              /* HOW FIGURES ARE DRAWN (#165) is an axis too: a wisp clause after the framing. */
              for (const figures of T.STORYBOARD_SKETCH_FIGURES) {
                const composed = T.composeStoryboardSketchPrompt(
                  authored, contract, fidelity.id,
                  { shotSize: shotSize.id, subjectPlacement: subjectPlacement.id, subjectPosture: subjectPosture.id },
                  medium.id,
                  setting,
                  false,
                  figures.id,
                );
                if (composed.length > worst) {
                  worst = composed.length;
                  worstAt = `${settingLabel}/${label}/${medium.id}/${fidelity.id}/${shotSize.id}/${subjectPlacement.id}/${subjectPosture.id}/${figures.id}`;
                }
              }
            }
          }
        }
      }
    }
  }
  }

  assert.ok(
    worst <= C.STORYBOARD_PANEL_MAX_BOUND_PROMPT,
    `the worst composed prompt is ${worst} (${worstAt}) against a ceiling of `
    + `${C.STORYBOARD_PANEL_MAX_BOUND_PROMPT}. A panel the editor accepts must never be `
    + `refused at admission -- add the missing clause to the derivation.`,
  );

  /*
   * And not absurdly loose either. A ceiling far above the real maximum stops
   * being a guard; this pins it within one seam's slack of the truth, which
   * also fails if a table shrinks and the derivation keeps its old headroom.
   */
  assert.ok(
    C.STORYBOARD_PANEL_MAX_BOUND_PROMPT - worst < 200,
    `the ceiling is ${C.STORYBOARD_PANEL_MAX_BOUND_PROMPT - worst} above the real worst case; `
    + "it should track the tables, not float above them",
  );
});

test("THE PANEL RASTER IS THE PROJECT'S SHAPE, and every caller must supply it", () => {
  /*
   * A board plans a specific video. Its canvas is chosen in project settings --
   * 1920x1088, 1088x1920 or 1440x1440 -- and those are measured: every ASPECTS
   * canvas is its own latent at the default budget. The board CONSTRAINS to
   * them; it does not propose a resolution of its own.
   *
   * Two hardcoded rasters preceded this. 1184x880 was near 4:3 for a 16:9
   * project, and 1440x816 matched the DEFAULT canvas and was still wrong,
   * because it silently assumed landscape for a producer who chose portrait.
   */
  for (const [w, h] of [[1920, 1088], [1088, 1920], [1440, 1440]]) {
    const raster = T.storyboardPanelRaster({ width: w, height: h });
    assert.ok(
      Math.abs((raster.width / raster.height) - (w / h)) < 0.01,
      `${w}x${h} -> ${raster.width}x${raster.height} does not keep the canvas aspect`,
    );
    assert.equal(raster.width % 16, 0, "EmptySD3LatentImage declares step 16");
    assert.equal(raster.height % 16, 0);
    const megapixels = (raster.width * raster.height) / 1e6;
    assert.ok(
      megapixels > 0.9 && megapixels < 1.5,
      `a panel must stay cheap whatever the canvas; ${w}x${h} gave ${megapixels.toFixed(2)}MP`,
    );
  }

  /*
   * AND IT MUST BE DETERMINISTIC, because it lands inside the panel's source
   * SHA. The same project must always produce the same raster or every panel
   * reports stale forever -- which is exactly what would have happened while
   * two callers passed `{ id: projectId }` with no canvas and the store passed
   * the real project. They agree by luck at 16:9 and diverge permanently
   * anywhere else, so the fields are required and tsc names anyone who forgets.
   */
  const once = T.storyboardPanelRaster({ width: 1088, height: 1920 });
  const twice = T.storyboardPanelRaster({ width: 1088, height: 1920 });
  assert.deepEqual(once, twice);
  assert.notDeepEqual(
    once, T.storyboardPanelRaster({ width: 1920, height: 1088 }),
    "portrait and landscape must not collapse to the same panel",
  );
});
