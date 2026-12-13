/**
 * A PLACE AND TWO PEOPLE IN ONE STILL (2026-09-19).
 *
 * The still direction refused `inputs.length > 2`, so the product's most
 * ordinary shot -- two characters somewhere -- was impossible: a two-hander got
 * the location OR the second character, never both. The shipped `03-two-shot`
 * bound two identities and NO location, and its loft came from words alone.
 *
 * That ceiling was OURS. Tested in raw ComfyUI on the Spark with the vendor
 * klein graph extended by exactly the five nodes the vendor uses per reference,
 * three images in: .804/.772 identity against the two-reference pipeline's
 * .699/.598 on the same two characters, 150-260s, 31 GB free, no OOM
 * (MEASURED_REFERENCE 8o).
 *
 * These tests hold the two halves that make it real: the direction ACCEPTS a
 * third image, and the resolver picks the three-image GRAPH for it rather than
 * clamping it onto the two-image one and dropping Image 3 silently.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseStillDirection,
  parseStillDirectionDraft,
  MAX_STILL_DIRECTION_INPUTS,
  MAX_STILL_DIRECTION_IDENTITIES,
} from "@/lib/projects/artist-still-direction";
import { stillDirectionRevision } from "@/lib/projects/artist-still-direction-authority";
import { projectKeyframeArtistPackageFor, projectKeyframeArtistRunInputPlans } from "@/lib/projects/project-keyframe-artist-workflow-package-contract";

const REF = (filename) => ({ filename, subfolder: "test", type: "output" });
const place = {
  role: "composition",
  origin: { kind: "location", locationId: "loft" },
  ref: REF("loft.png"), sha256: "c".repeat(64), byteLength: 10,
};
const person = (characterId, hex) => ({
  role: "identity",
  origin: { kind: "character", characterId, view: "source" },
  ref: REF(`${characterId}.png`), sha256: hex.repeat(64), byteLength: 10,
});

function direction(inputs) {
  const content = {
    version: 1,
    exactInstruction: "A quiet loft studio at night. The two of them at the worktable.",
    inputs,
    treatment: { mode: "custom", text: "" },
    compositionText: "A quiet loft studio at night.",
    subjectText: "",
  };
  return { ...content, revision: stillDirectionRevision(content), acceptedAt: "2026-09-19T00:00:00.000Z" };
}

test("a still direction binds a place AND two characters", () => {
  const three = direction([place, person("zero", "a"), person("bandwidth", "b")]);
  assert.deepEqual(parseStillDirection(three), three,
    "three hash-bound images is the shot this product exists to make");
  assert.equal(MAX_STILL_DIRECTION_INPUTS, 3);
});

test("a fourth image is still refused, and the ceiling is one named constant", () => {
  const four = direction([place, person("zero", "a"), person("bandwidth", "b"), person("third", "d")]);
  assert.equal(parseStillDirection(four), null,
    "four references has never been measured here and no graph conditions on it");
});

test("the draft accepts a location plus two identities, and refuses a third identity", () => {
  const base = {
    version: 1,
    composition: { source: "location", text: "A quiet loft studio at night.", locationId: "loft" },
    subjectText: "",
    treatment: { mode: "custom", text: "" },
    exactInstruction: "A quiet loft studio at night.",
  };
  const twoPeople = {
    ...base,
    identities: [{ characterId: "zero", view: "source" }, { characterId: "bandwidth", view: "source" }],
  };
  assert.deepEqual(parseStillDirectionDraft(twoPeople), twoPeople,
    "location + two identities is three inputs, which now fits");
  /* The IDENTITY ceiling deliberately stays at two: three characters in one
   * still is unmeasured, and Image 1 is the place whenever a plate is bound. */
  assert.equal(MAX_STILL_DIRECTION_IDENTITIES, 2);
  assert.equal(parseStillDirectionDraft({
    ...base,
    identities: [
      { characterId: "zero", view: "source" },
      { characterId: "bandwidth", view: "source" },
      { characterId: "third", view: "source" },
    ],
  }), null);
});

test("the resolver picks the graph that conditions on the image count it was given", () => {
  const source = (count, engine) => ({
    projectId: "p", shotId: "s", seed: 1, width: 1920, height: 1088, engine,
    direction: direction([place, person("zero", "a"), person("bandwidth", "b")].slice(0, count)),
  });
  for (const engine of ["flux2-klein", "flux2-klein-base"]) {
    assert.match(projectKeyframeArtistPackageFor(source(3, engine)).artifactId, /-edit-three-reference$/,
      `${engine} must reach its three-image graph, not clamp onto the two-image one`);
    assert.match(projectKeyframeArtistPackageFor(source(2, engine)).artifactId, /-edit-two-reference$/);
    assert.match(projectKeyframeArtistPackageFor(source(1, engine)).artifactId, /-edit$/);
    assert.match(projectKeyframeArtistPackageFor(source(0, engine)).artifactId, /-4b$/);
  }
});

test("an image count no graph conditions on is REFUSED, never clamped", () => {
  /* Clamping is the defect this lane's parity system exists to prevent: binding
   * four images to the three-image graph would drop one without a word. */
  const four = {
    projectId: "p", shotId: "s", seed: 1, width: 1920, height: 1088, engine: "flux2-klein-base",
    direction: direction([place, person("zero", "a"), person("bandwidth", "b"), person("third", "d")]),
  };
  assert.throws(() => projectKeyframeArtistPackageFor(four), /conditions on 4 images/);
});

test("each reference plans a DISTINCT staged input locator", () => {
  /* The bug this pins cost a real admission: roles were chosen by
   * `index === 0 ? "source-image" : "second-source-image"`, so Image 2 and
   * Image 3 shared a role at the same ordinal, planned the same locator, and
   * the freeze failed with a message about bytes rather than about naming. */
  const plans = projectKeyframeArtistRunInputPlans({
    runId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    source: {
      projectId: "p", shotId: "s", seed: 1, width: 1920, height: 1088, engine: "flux2-klein-base",
      direction: direction([place, person("zero", "a"), person("bandwidth", "b")]),
    },
  });
  assert.equal(plans.length, 3);
  const selectors = plans.map((plan) => plan.selector);
  assert.equal(new Set(selectors).size, 3, "three references must stage to three distinct locators");
  assert.deepEqual(plans.map((plan) => plan.role), ["source-image", "second-source-image", "third-source-image"]);
});
