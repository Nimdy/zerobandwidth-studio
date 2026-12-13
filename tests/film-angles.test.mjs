/**
 * THE DIRECTOR'S LOCATIONS PLAN (owner, 2026-11-17): every place listed once, each view one of the measured three and
 * never the same view twice, aimed at a thing its picture's own words name, worded by code, and read on the card in the
 * artist's words. Nothing is drawn by it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFilmAnglesProposal, parseFilmAnglesV1, filmAnglePassageFindings, filmAngleTargetFindings } from "@/lib/projects/planning/film-angles";
import { filmAnglesPlainLines } from "@/lib/director/film-next-step";

const place = (id, fields = {}) => ({ id, name: id, kind: "built", paragraph: "A sealed vault where frozen logic walls ripple. A heavy iron gate carries lattice patterns across the threshold.",
  practicalLights: ["rusted sconces"], furniture: ["carved stone bench"], timeOfDay: "night", paletteGroupId: null, surfaces: [], allowedSceneIds: ["s1"],
  facets: [{ id: "threshold", subject: "fractal threshold", paragraph: "The threshold of interlocking plates." }, { id: "plinth", subject: "central plinth", paragraph: "A raised circular platform." }], ...fields });
const CHAMBER = place("ltx-2-5-chamber", { locationId: "loc-vault", furniture: ["carved stone bench", "mirrored walls"] }), UNDERWORLD = place("matrix-underworld");
const VAULT = "sealed concrete room, mirrored walls, floating binary glyphs, dead terminal array, cracked console screen, static field hum";

const proposal = () => ({ places: [
  { placeId: "matrix-underworld", angles: [] },
  { placeId: "ltx-2-5-chamber", angles: [
    { kind: "side", toward: "dead terminal array", from: "left", facetId: null, why: "She edges along the wall before she dares look at it." },
    { kind: "closer", toward: "the mirrored walls", from: null, facetId: "plinth", why: "The light first moves here." },
  ] },
] });

test("a plan lists every accepted place once, in their order, and code writes each view's words", () => {
  const read = parseFilmAnglesProposal(proposal(), [CHAMBER, UNDERWORLD]);
  assert.ok(read.ok, read.error);
  assert.deepEqual(read.value.places.map((row) => row.placeId), ["ltx-2-5-chamber", "matrix-underworld"], "the accepted places' order, not the answer's");
  const [side, closer] = read.value.places[0].angles;
  assert.deepEqual([side.id, side.kind, side.from, side.facetId], ["ltx-2-5-chamber:1", "side", "left", null], "a new plan numbers its views in order");
  const stored = { version: 1, places: [{ placeId: "ltx-2-5-chamber", angles: [{ ...proposal().places[1].angles[0], id: "ltx-2-5-chamber:side" }] }] };
  assert.equal(parseFilmAnglesV1(stored).value.places[0].angles[0].id, "ltx-2-5-chamber:side", "a plan accepted with views named by kind reads exactly as it was");
  assert.equal(side.instruction, "Show the same place from a different position: standing close to the left wall, looking diagonally across the floor toward the dead terminal array, which now sits in the right third of the frame.");
  assert.equal(closer.instruction, "Show the same place from much closer to the mirrored walls, so the mirrored walls fills most of the frame.");
  assert.ok(parseFilmAnglesV1(read.value).ok, "the stored plan reads back exactly");
  const edited = structuredClone(read.value); edited.places[0].angles[0].toward = "the mirrored walls"; edited.places[0].angles[0].instruction = "A low angle looking up.";
  assert.equal(parseFilmAnglesV1(edited).value.places[0].angles[0].instruction, "Show the same place from a different position: standing close to the left wall, looking diagonally across the floor toward the mirrored walls, which now sits in the right third of the frame.",
    "the words are always composed from the view, so an edit of the thing carries its own words and a hand-written instruction is never kept");
});

test("what was never measured, two of one view, a missing place and a facet the place lacks are refused", () => {
  const with_ = (mutate) => { const value = proposal(); mutate(value); return parseFilmAnglesProposal(value, [CHAMBER, UNDERWORLD]); };
  assert.match(with_((v) => { v.places[1].angles[0].kind = "low"; }).error, /kind/);
  assert.match(with_((v) => { v.places[1].angles[1].toward = "what stands above the opening frame"; }).error, /relation, not a thing/);
  assert.ok(with_((v) => { v.places[1].angles[1] = { ...v.places[1].angles[0], from: "right" }; }).ok, "a second side view from the other wall is its own view");
  assert.match(with_((v) => { v.places[1].angles[1] = { ...v.places[1].angles[0] }; }).error, /same side view toward dead terminal array twice/);
  assert.match(with_((v) => { v.places.pop(); }).error, /missing ltx-2-5-chamber/);
  assert.match(with_((v) => { v.places.push({ placeId: "kitchen", angles: [] }); }).error, /not a place: kitchen/);
  assert.match(with_((v) => { v.places[1].angles[1].facetId = "altar"; }).error, /facet altar, which that place does not have/);
});

test("a side or closer view looks toward a thing its library picture names; a reverse toward the place's own words", () => {
  const plan = parseFilmAnglesProposal(proposal(), [CHAMBER, UNDERWORLD]).value;
  assert.deepEqual(filmAngleTargetFindings(plan, [CHAMBER, UNDERWORLD], { "ltx-2-5-chamber": VAULT, "matrix-underworld": null }), []);
  const gate = structuredClone(plan); gate.places[0].angles[1] = { ...gate.places[0].angles[1], toward: "the heavy iron gate" };
  assert.deepEqual(filmAngleTargetFindings(gate, [CHAMBER, UNDERWORLD], { "ltx-2-5-chamber": VAULT }).map((row) => [row.code, row.severity, row.path]),
    [["ANGLE-TARGET", "gate", "places[0].angles[1].toward"]], "the gate is in the place's words but not in the library picture the edit starts from");
  const reverse = structuredClone(plan); reverse.places[0].angles = [{ id: "ltx-2-5-chamber:reverse", kind: "reverse", toward: "the heavy iron gate", from: null, facetId: null, why: "", instruction: "" }];
  assert.deepEqual(filmAngleTargetFindings(reverse, [CHAMBER, UNDERWORLD], { "ltx-2-5-chamber": VAULT }), [], "a reverse is drawn from the place's words, which name the gate");
});

test("the stage refuses a view's target that carries a story place's name, and gives the Director each place's picture words", async () => {
  const { filmAnglesStage } = await import("@/lib/projects/planning/stages/film-design");
  assert.deepEqual([filmAnglesStage.stage, filmAnglesStage.order, filmAnglesStage.kind], ["film-design-angles", 140, "film.design.angles"]);
  const plan = parseFilmAnglesProposal(proposal(), [CHAMBER, UNDERWORLD]).value;
  const named = structuredClone(plan); named.places[0].angles[1] = { ...named.places[0].angles[1], toward: "the Matrix Underworld gate" };
  const material = { names: ["Bandwidth"], places: [CHAMBER, UNDERWORLD], libraryWords: { "ltx-2-5-chamber": VAULT }, adoptedStoryDesigns: { characters: [], locations: [{ name: "Matrix Underworld" }, { name: "LTX 2.5 Chamber" }] } };
  assert.equal(filmAnglesStage.check(plan, material).findings.filter((row) => row.severity === "gate" || row.severity === "block").length, 0);
  assert.ok(filmAnglesStage.check(named, material).findings.some((row) => row.code === "RENDER-NAME" && row.match === "Matrix Underworld"));
  const messages = filmAnglesStage.messages({ ...material, pitch: { places: [] }, notes: {}, designInputs: { places: [{ id: "ltx-2-5-chamber", libraryDescription: VAULT }] } }, null, null);
  const user = messages.find((row) => row.role === "user").content;
  assert.match(user, /FILM_DESIGN_TASK: angles/);
  assert.match(user, /"libraryDescription":"sealed concrete room, mirrored walls/);
});

test("the card reads the plan in the artist's words, each place by its story name", () => {
  const plan = parseFilmAnglesProposal(proposal(), [CHAMBER, UNDERWORLD]).value;
  assert.deepEqual(filmAnglesPlainLines(plan, { "ltx-2-5-chamber": "LTX 2.5 Chamber", "matrix-underworld": "Matrix Underworld" }), [
    "LTX 2.5 Chamber: 2 more pictures, from the left toward the dead terminal array and close up on the mirrored walls",
    "Matrix Underworld: the picture it has is enough",
  ]);
});

test("an artist's edit of the plan is stored with each view's words composed again from what it now says", async () => {
  const { filmAnglesStage } = await import("@/lib/projects/planning/stages/film-design");
  const plan = parseFilmAnglesProposal(proposal(), [CHAMBER, UNDERWORLD]).value;
  const edit = structuredClone(plan); edit.places[0].angles[1].toward = "the dead terminal array";
  const out = await filmAnglesStage.artistEdit({ content: edit });
  assert.equal(out.content.places[0].angles[1].instruction, "Show the same place from much closer to the dead terminal array, so the dead terminal array fills most of the frame.");
  assert.match((await filmAnglesStage.artistEdit({ content: { places: [{ placeId: "x", angles: [{ kind: "low", toward: "the gate", from: null, facetId: null, why: "" }] }] } })).error, /kind/);
});

test("the Director's count for each place reads from the plan", () => {
  const value = proposal();
  value.places[1].recommended = { shots: 7, views: 3, why: "Most of the discovery happens here." };
  const read = parseFilmAnglesProposal(value, [CHAMBER, UNDERWORLD]);
  assert.ok(read.ok, read.error);
  assert.deepEqual(read.value.places[0].recommended, { shots: 7, views: 3, why: "Most of the discovery happens here." });
  assert.equal(read.value.places[1].recommended, undefined, "a place without advice has none");
  assert.match(parseFilmAnglesProposal({ ...value, places: [{ ...value.places[0] }, { ...value.places[1], recommended: { shots: 7, views: 40, why: "" } }] }, [CHAMBER, UNDERWORLD]).error, /views/);
});

/* Four Seasons take 2, 2026-11-19: the plan read the rig's 16 s ceiling and sized each place for ~3 shots and 2 pictures, where the 6 s takes put ~8 there. */
test("the locations plan sizes coverage from the Director's 6 s takes, not the rig's 16 s ceiling", async () => {
  const { filmAnglesFilmInput, filmAnglesStage } = await import("@/lib/projects/planning/stages/film-design");
  const { FILM_DIRECTOR_TAKE_SECONDS } = await import("@/lib/projects/planning/film-plan");
  assert.deepEqual(filmAnglesFilmInput(180), { targetSeconds: 180, shotSeconds: { typical: [4, FILM_DIRECTOR_TAKE_SECONDS], max: FILM_DIRECTOR_TAKE_SECONDS } });
  assert.equal(FILM_DIRECTOR_TAKE_SECONDS, 6);
  assert.equal(filmAnglesStage.passVersion, "film-design-angles@6");
});

/*
 * ANGLE-PASSAGE (film-design-angles@4, owner decision C, 2026-11-23). Four Seasons take 7's close shot at the cabin door
 * (set-up 4D, closer toward "heavy wooden door") had no view of the door, so its still bound the cabin's wide picture
 * (receipt d7420e06, Image 1 the wide) and drew a different building in daylight. A place's passage now asks for a view.
 */
test("a passage no planned view looks toward is reported; a closer or side view toward its door answers it, a reverse does not", async () => {
  const yard = place("yard", { name: "Yard", furniture: ["carved stone bench", "heavy iron gate"], passages: [{ placeId: "ltx-2-5-chamber", through: "heavy iron gate" }] });
  const plan = (angles) => ({ version: 1, places: [{ placeId: "yard", angles }] });
  const found = filmAnglePassageFindings(plan([{ id: "yard:1", kind: "closer", toward: "carved stone bench", from: null, facetId: null, why: "x", instruction: "" }]), [yard, CHAMBER]);
  assert.deepEqual(found.map((row) => [row.code, row.severity, row.path, row.match]), [["ANGLE-PASSAGE", "report", "places[0].angles", "heavy iron gate"]]);
  assert.match(found[0].message, /^Yard's "heavy iron gate" leads into ltx-2-5-chamber, and no view of Yard looks toward it\..*Plan a closer view toward "heavy iron gate"\.$/);
  assert.doesNotMatch(found[0].message, /take 7|receipt|§/, "the artist reads it");
  for (const view of [{ kind: "closer", toward: "the heavy iron gate", from: null }, { kind: "side", toward: "heavy iron gate", from: "left" }]) {
    assert.deepEqual(filmAnglePassageFindings(plan([{ id: "yard:1", ...view, facetId: null, why: "x", instruction: "" }]), [yard, CHAMBER]), [], view.kind);
  }
  assert.equal(filmAnglePassageFindings(plan([{ id: "yard:1", kind: "reverse", toward: "heavy iron gate", from: null, facetId: null, why: "x", instruction: "" }]), [yard, CHAMBER]).length, 1, "a reverse is another part of the place");
  /* A place with no passages, and every plan recorded before @4, says nothing. */
  assert.deepEqual(filmAnglePassageFindings(parseFilmAnglesProposal(proposal(), [CHAMBER, UNDERWORLD]).value, [CHAMBER, UNDERWORLD]), []);
  /* The stage carries it. */
  const { filmAnglesStage } = await import("@/lib/projects/planning/stages/film-design");
  const checked = filmAnglesStage.check(plan([]), { places: [yard, CHAMBER], libraryWords: {}, names: [], thingNames: [] });
  assert.deepEqual(checked.findings.filter((row) => row.code === "ANGLE-PASSAGE").map((row) => row.match), ["heavy iron gate"]);
});

/* Owner's film, 2026-12-05: "I need scenes where bandwidth can be in there", and "the from the left and from the right look the same". */
test("a close view goes somewhere a person can stand, and an outdoor place has one side view at most", () => {
  const shore = place("shore", { setting: "exterior", furniture: ["rock on the right", "rock in the centre"] });
  const read = (angles) => parseFilmAnglesProposal({ places: [{ placeId: "shore", angles }] }, [shore]);
  const view = (kind, toward, from = null) => ({ kind, toward, from, facetId: null, why: "x" });
  assert.match(read([view("closer", "melting ice")]).error, /"melting ice" is not one of its marks \("rock on the right", "rock in the centre"\)/);
  assert.ok(read([view("closer", "the rock in the centre")]).ok, "a mark, with its article");
  assert.match(read([view("side", "rock on the right", "left"), view("side", "rock in the centre", "right")]).error, /outdoors, where two side views come out as one picture twice/);
  assert.ok(read([view("side", "rock on the right", "left"), view("reverse", "rock in the centre"), view("closer", "rock on the right")]).ok);
  assert.ok(parseFilmAnglesProposal({ places: [{ placeId: "ltx-2-5-chamber", angles: [view("side", "mirrored walls", "left"), view("side", "carved stone bench", "right")] }] }, [CHAMBER]).ok, "indoors two walls are two pictures");
});
