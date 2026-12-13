/**
 * NAMES NEVER REACH A PICTURE, AND THE DESIGN SAYS SO WHEN IT IS WRITTEN (owner's film, 2026-11-17). The shot list
 * failed three attempts and three repairs, each refused "The composed text names LTX 2.5 Artifact", because the
 * accepted chamber's own words, composed into every shot there verbatim, read "The LTX 2.5 Artifact is a smooth
 * obsidian cylinder". The place check linted its words with the library's names only; the composer also refuses the
 * cast's non-person names. Held here: the place and prop checks refuse what the composer refuses, and a shot list that
 * fails on a place's words names that place and offers to write it again instead of "Try again".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmNextStep, filmShotsNamedPlaces } from "@/lib/director/film-next-step";

/* The owner's accepted chamber (2026-11-17), shortened. */
const CHAMBER = {
  id: "ltx-2-5-chamber", name: "LTX 2.5 Chamber", kind: "built", locationId: "loc-vault", allowedSceneIds: ["scene-1"],
  paragraph: "The LTX 2.5 Chamber is a sealed vault with frozen logic walls. A central platform holds the LTX 2.5 Artifact, a smooth obsidian cylinder.",
  practicalLights: [], furniture: ["central platform", "artifact base"], timeOfDay: "night", paletteGroupId: null, surfaces: [],
  facets: [
    { id: "facet-walls", subject: "Walls", paragraph: "Frozen logic walls ripple with liquid motion. The charcoal surface shifts shape." },
    { id: "facet-artifact", subject: "Artifact", paragraph: "The LTX 2.5 Artifact is a smooth obsidian cylinder. The artifact glow washes over the central platform." },
  ],
};
const ERROR = "No usable answer in 3 attempts and 3 repairs. attempt 2: invalid (shots[4].visual: The composed text names LTX 2.5 Artifact. Names never enter render text: describe the person by form and pronoun, and a presence by what it looks like. shots[5].visual: The composed text names LTX 2.5 Artifact. Names never enter render text: describe the person by form and pronoun, and a presence by what it looks like.)";

test("a place's render-bound words that name the cast's thing are refused when the place is written, and only those words", async () => {
  const { filmRenderNameFindings, filmPlaceStage } = await import("@/lib/projects/planning/stages/film-design");
  const fields = [{ path: "paragraph", text: CHAMBER.paragraph }, ...CHAMBER.facets.map((facet, at) => ({ path: `facets[${at}].paragraph`, text: facet.paragraph }))];
  assert.deepEqual(filmRenderNameFindings(fields, ["LTX 2.5 Artifact", "Bandwidth"]).map((finding) => [finding.code, finding.severity, finding.path, finding.match]), [
    ["RENDER-NAME", "gate", "paragraph", "LTX 2.5 Artifact"],
    ["RENDER-NAME", "gate", "facets[1].paragraph", "LTX 2.5 Artifact"],
  ], "\"the artifact\" in plain words is a description, not the name");
  const checked = filmPlaceStage.check(CHAMBER, { names: ["Bandwidth"], thingNames: ["LTX 2.5 Artifact"], linked: null });
  assert.deepEqual(checked.findings.filter((finding) => finding.code === "RENDER-NAME").map((finding) => finding.path), ["paragraph", "facets[1].paragraph"]);
  const clean = filmPlaceStage.check({ ...CHAMBER, paragraph: "A sealed vault with frozen logic walls holds a smooth obsidian cylinder on a central platform.",
    facets: [CHAMBER.facets[0], { ...CHAMBER.facets[1], paragraph: "A smooth obsidian cylinder burns from within; its glow washes over the central platform." }] }, { names: ["Bandwidth"], thingNames: ["LTX 2.5 Artifact"], linked: null });
  assert.equal(clean.findings.filter((finding) => finding.code === "RENDER-NAME").length, 0);
});

test("a place whose own words carry a story place's name is refused, its own name included, and the prompt says so", async () => {
  const { filmPlaceStage, filmPropsStage, filmStoryPlaceNames } = await import("@/lib/projects/planning/stages/film-design");
  const adoptedStoryDesigns = { locations: [{ name: "LTX 2.5 Chamber" }, { name: "Matrix Underworld" }] };
  assert.deepEqual(filmStoryPlaceNames({ adoptedStoryDesigns }), ["LTX 2.5 Chamber", "Matrix Underworld"]);
  assert.deepEqual(filmStoryPlaceNames({}), [], "a film with no adopted designs has no story place names");
  /* The owner's rewrite (2026-11-17, version 4), shortened. */
  const rewrite = { ...CHAMBER, paragraph: "The LTX 2.5 Chamber stands as a sealed vault where charcoal walls undulate with liquid motion.",
    facets: [{ id: "facet-gate", subject: "fractal gate", paragraph: "A heavy gate opens toward the Matrix Underworld beyond." }] };
  const material = { names: ["Bandwidth"], thingNames: ["LTX 2.5 Artifact"], linked: null, adoptedStoryDesigns };
  assert.deepEqual(filmPlaceStage.check(rewrite, material).findings.filter((finding) => finding.code === "RENDER-NAME").map((finding) => [finding.path, finding.match]),
    [["paragraph", "LTX 2.5 Chamber"], ["facets[0].paragraph", "Matrix Underworld"]]);
  const plain = { ...rewrite, paragraph: "A sealed vault where charcoal walls undulate with liquid motion.", facets: [{ ...rewrite.facets[0], paragraph: "A heavy gate opens toward a dark corridor beyond." }] };
  assert.equal(filmPlaceStage.check(plain, material).findings.filter((finding) => finding.code === "RENDER-NAME").length, 0);
  const props = { props: [{ id: "cradle", kind: "object", phrase: "a hexagonal cradle in the LTX 2.5 Chamber", sizeAnchor: "waist-high", allowedPlaceIds: ["ltx-2-5-chamber"], maxShare: 0.4, nearHead: "allowed" }] };
  assert.deepEqual(filmPropsStage.check(props, { names: [], presence: { people: [], nonPerson: [] }, adoptedStoryDesigns }).findings
    .filter((finding) => finding.code === "RENDER-NAME").map((finding) => finding.path), ["props[0].phrase"]);
  const { filmDesignMessages } = await import("@/lib/projects/planning/prompts/film-design");
  assert.ok(filmDesignMessages.length > 0);
  const source = (await import("node:fs")).readFileSync(new URL("../lib/projects/planning/prompts/film-design.ts", import.meta.url), "utf8");
  assert.match(source, /Never write a name in the paragraph or the facets, this place's own included/, "the writer is told before the check refuses it");
});

test("a prop's phrase that names the cast's thing is refused the same way", async () => {
  const { filmPropsStage } = await import("@/lib/projects/planning/stages/film-design");
  const value = { props: [{ id: "ltx-2-5-artifact", kind: "object", phrase: "the LTX 2.5 Artifact resting on a stone base", sizeAnchor: "waist-high", allowedPlaceIds: ["ltx-2-5-chamber"], maxShare: 0.4, nearHead: "allowed" }] };
  const checked = filmPropsStage.check(value, { names: [], presence: { people: [], nonPerson: [{ name: "LTX 2.5 Artifact", phrases: [], renderedAs: "a cylinder" }] } });
  assert.deepEqual(checked.findings.filter((finding) => finding.code === "RENDER-NAME").map((finding) => [finding.path, finding.severity]), [["props[0].phrase", "gate"]]);
});

const key = (fields = {}) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false,
  staleReasons: [], staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
const row = (stage, keys, keyed = false) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed, choosable: false, keysError: null, keys });
const accepted = (id, fields = {}) => key({ status: "accepted", acceptedId: id, acceptedVersion: 1, ...fields });
const failedShots = (error) => [row("film-notes", [accepted("n")]), row("film-look", [accepted("l")]), row("film-design-style", [accepted("s")]), row("film-design-presence", [accepted("c")]),
  row("film-design-place", [accepted("pa", { key: "ltx-2-5-chamber" }), accepted("pb", { key: "matrix-underworld" })], true), row("film-design-props", [accepted("props")]),
  row("film-scenes", [accepted("scenes")]), row("film-shots", [key({ key: "scene-1", label: "Scene 1", status: "failed", jobs: [{ id: "j", status: "failed", error, createdAt: "2026-11-17T20:35:19.397Z" }] })], true)];
const PLACE_WORDS = [{ key: "ltx-2-5-chamber", texts: [CHAMBER.paragraph, ...CHAMBER.facets.map((facet) => facet.paragraph)] }, { key: "matrix-underworld", texts: ["A vast subterranean network of corridors."] }];
const NAMES = { "ltx-2-5-chamber": "LTX 2.5 Chamber", "matrix-underworld": "Matrix Underworld" };

test("the failure is read back to the place whose words carry the refused name", () => {
  assert.deepEqual(filmShotsNamedPlaces(ERROR, PLACE_WORDS), { names: ["LTX 2.5 Artifact"], keys: ["ltx-2-5-chamber"] });
  assert.equal(filmShotsNamedPlaces("No usable answer in 3 attempts: shots[1].visual: This gaze/turn needs an explicit placement clause.", PLACE_WORDS), null);
  assert.equal(filmShotsNamedPlaces(ERROR, [PLACE_WORDS[1]]), null, "a name no accepted place carries is the shot list's own to fix");
});

test("a shot list that failed on a place's words offers that place written again, never Try again", () => {
  const view = filmNextStep({ stages: failedShots(ERROR), question: null, tab: "board", placeNames: NAMES, placeWords: PLACE_WORDS });
  assert.deepEqual([view.phase, view.title], ["failed", "The LTX 2.5 Chamber's words name the LTX 2.5 Artifact"]);
  assert.match(view.body, /a name never goes into a picture \(it comes out as printed text\), so no shot list can pass/);
  assert.deepEqual(view.primary, { label: "Write the LTX 2.5 Chamber again · no GPU", action: { kind: "run", stage: "film-design-place", key: "ltx-2-5-chamber", fresh: true } });
  const other = filmNextStep({ stages: failedShots("The Director stopped: the brain was unreachable."), question: null, tab: "board", placeNames: NAMES, placeWords: PLACE_WORDS });
  assert.equal(other.primary.label, "Try again", "any other failure keeps its retry");
});
