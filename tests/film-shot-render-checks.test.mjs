/**
 * The owner's first passing shot list (2026-11-18) bound "A figure" into eleven stills, "a low angle" into one, and
 * ended every camera move on furniture that shot never shows. Each is a measured failure (MEASURED_REFERENCE §8bz,
 * §8u, §8as/§8bo), so the shots stage blocks it and the Director writes the shot again. The wording below is the
 * draft's own.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { filmShotRenderFindings } from "@/lib/projects/planning/film-shot-render-checks";
import { filmShotsStage } from "@/lib/projects/planning/stages/film-plan";

const CORRIDOR = "An elongated passage where the walls exhibit a thick, liquid-like ripple pattern. Concrete pedestals line the perimeter, each bearing smooth, obsidian-like cylinders that rest against the wall.";
const material = {
  places: [{ id: "matrix-underworld", furniture: ["iron railings", "concrete pedestals", "dormant signal bulbs"] }],
  props: { props: [{ id: "artifact", phrase: "Smooth obsidian cylinder with internal pale glow and surface splits", allowedPlaceIds: ["matrix-underworld"] }] },
};
function proposal(shots) {
  return {
    plan: { shots: shots.map((shot) => ({ visual: { placeId: "matrix-underworld", facetId: "frozen-logic-corridor", props: [], ...shot.visual,
      motion: { subject: null, envStems: [], move: "push-in", destination: "concrete pedestals", ...shot.visual?.motion } } })) },
    preview: { notes: [], shots: shots.map((shot) => ({ stillInstruction: shot.still ?? `The woman is at the left third of the frame. ${shot.visual?.words ?? ""} ${CORRIDOR}` })) },
  };
}
const codes = (findings) => findings.map((row) => `${row.code}@${row.path}`);

test("the draft's own words are blocked: a figure, a low angle, a camera ending on furniture the shot never shows", () => {
  const findings = filmShotRenderFindings(proposal([
    { visual: { words: "A figure moves deliberately through a corridor where walls ripple and static hangs in the air.", motion: { destination: "iron railings" } } },
    { visual: { words: "She steps closer to the threshold where the seams fill the frame at a low angle." } },
    { visual: { words: "She stands still.", motion: { subject: "A figure turns her head until her gaze follows the light.", destination: "concrete pedestals" } } },
  ]), material);
  assert.deepEqual(codes(findings), [
    "FIGURE@shots[0].visual.words", "DESTINATION@shots[0].visual.motion.destination",
    "ANGLE@shots[1].visual.words",
    "FIGURE@shots[2].visual.motion.subject",
  ]);
  assert.ok(findings.every((row) => row.severity === "block"), "each is a measured failure, so the Director writes it again");
  const destination = findings.find((row) => row.code === "DESTINATION");
  assert.match(destination.message, /"iron railings"/);
  assert.match(destination.message, /Shot 1 shows: "concrete pedestals"/, "the repair is told what the picture does show");
  /* The artist reads these on the card (owner's film, 2026-11-19): each names its shot, and none cites the repository. */
  assert.deepEqual(findings.map((row) => /^In shot (\d+),/.exec(row.message)?.[1]), ["1", "1", "2", "3"]);
  for (const row of findings) assert.doesNotMatch(row.message, /MEASURED_REFERENCE|§|This shot/, row.message);
});

test("what the picture shows, an assigned prop, and ordinary words pass", () => {
  const findings = filmShotRenderFindings(proposal([
    { visual: { words: "She walks forward through the damp passage, light falling from above.", motion: { destination: "concrete pedestals", envStems: ["Suspended dust drifts slowly."] } } },
    { visual: { words: "She reaches toward the cylinder.", props: ["artifact"], motion: { destination: "Smooth obsidian cylinder with internal pale glow and surface splits" } },
      still: "She reaches toward the cylinder. Smooth obsidian cylinder with internal pale glow and surface splits." },
    { visual: { words: "The woman, transfigured by the light, waits.", motion: { destination: "the concrete pedestals" } } },
  ]), material);
  assert.deepEqual(findings, []);
});

test("a low or high angle is caught however it is spelled", () => {
  for (const words of ["Seen at a LOW-ANGLE, she waits.", "A high angle on the gate.", "A birds-eye view of the floor.", "A worm's-eye look up the wall."]) {
    assert.deepEqual(codes(filmShotRenderFindings(proposal([{ visual: { words } }]), material)), ["ANGLE@shots[0].visual.words"], words);
  }
});

test("the shots stage's check carries them, beside the composer's reports", () => {
  const value = proposal([{ visual: { words: "A figure moves deliberately.", motion: { destination: "iron railings" } } }]);
  value.preview.notes = [{ code: "P15", message: "No confirmed wardrobe." }];
  const { findings } = filmShotsStage.check(value, { material });
  assert.deepEqual(findings.map((row) => `${row.code}:${row.severity}`), ["P15:report", "FIGURE:block", "DESTINATION:block"]);
});

/* film-panel@3 (2026-11-19): the composer ends the move only on what the still names, so the check no longer blocks a @3 list for it. */
test("a list composed by film-panel@3 is not blocked for its destination; an earlier list still is", () => {
  const shots = [{ visual: { words: "She waits in the corridor.", motion: { destination: "iron railings" } } }];
  const recorded = proposal(shots), current = { ...recorded, preview: { ...recorded.preview, composerVersion: "film-panel@3" } };
  assert.ok(filmShotRenderFindings(recorded, material).some((row) => row.code === "DESTINATION"), "@2 and before: blocked as it was");
  assert.equal(filmShotRenderFindings(current, material).some((row) => row.code === "DESTINATION"), false, "@3: the composer chose a shown end");
});

/* Four Seasons take 3, 2026-11-20: "past the lens", then "away from the camera", each failed a 32-shot list whole. */
test("a forbidden word in a motion line is a MOTION-WORD block naming it, on the written list; picture words are not read for it", () => {
  const findings = filmShotRenderFindings(proposal([
    { visual: { words: "She walks down the path toward the gate.", motion: { subject: "She walks away from the camera toward the tree line.", envStems: ["Petals drift past the lens."] } } },
    { visual: { words: "The camera-shy deer stands by the gate.", motion: { subject: "She walks away toward the tree line." } } },
  ]), material).filter((row) => row.code === "MOTION-WORD");
  assert.deepEqual(findings.map((row) => [row.path, row.match, row.severity]), [
    ["shots[0].visual.motion.subject", "camera", "block"], ["shots[0].visual.motion.envStems[0]", "lens", "block"]]);
  assert.match(findings[0].message, /contains "camera", which a motion line may not use .* left out of the clip's words/);
  assert.match(findings[0].message, /a pause by what still moves while she waits/, "a stillness word gets the pause advice the old refusal gave");
});

/* Four Seasons take 3, 2026-11-20: "drifting past the lens" and "The camera holds on her" reached still prompts. */
test("a still's words naming the camera or the lens are a STILL-CAMERA block; stillness in a still is allowed", () => {
  const findings = filmShotRenderFindings(proposal([
    { visual: { words: "Cherry blossom petals drift past the lens as she steps onto the path." } },
    { visual: { words: "The camera holds on her as she reaches the gate." } },
    { visual: { words: "She stands still at the gate, the house behind her." } },
    { visual: { words: "A grey crane lifts off the water beside her." } },
  ]), material).filter((row) => row.code === "STILL-CAMERA");
  assert.deepEqual(findings.map((row) => [row.path, row.match, row.severity]), [
    ["shots[0].visual.words", "lens", "block"], ["shots[1].visual.words", "camera", "block"]], "a crane is also a bird, and stillness is a still's own");
  assert.match(findings[1].message, /a camera named in a picture's words is drawn as one/);
});

/* Four Seasons take 5, 2026-11-21 (§8de): the shots stage hands the continuity check every place's DESIGNED furniture,
   so a sentence describing furniture the picture reading found no spot for is caught too (take 5's "mossy gate"). */
test("the shots stage's check carries PLACE-DESCRIBED on a measured list, from the place's designed furniture", () => {
  const at = { zone: "iron railings", facing: null, holding: null, eyeline: null };
  const scene = { directorSceneId: "unit-scene-1", placeId: "matrix-underworld", locationId: null, timeOfDay: "night", firstSlot: 0, slotCount: 1,
    zones: [{ furniture: "iron railings", x: 0, depth: 1 }], axis: { a: "iron railings", b: "her" }, cameraSide: "near",
    setups: [{ id: "1A", kind: "wide", from: null, toward: "iron railings", facetId: null }], cast: [{ characterId: "her", entry: "iron railings", path: [], exit: null }] };
  const words = "Concrete pedestals line the perimeter. She waits at the iron railings.";
  const value = {
    plan: { version: 2, blocking: { version: 1, sceneId: "unit", scenes: [scene] }, shots: [{ slot: 0, title: "She waits",
      visual: { placeId: "matrix-underworld", facetId: null, frame: { kind: "size", size: "wide" }, props: [], words, motion: { subject: null, envStems: [], move: "pull-back", destination: "iron railings" } },
      continuity: { purpose: "establish", cut: "scene-start", setupId: "1A", cast: [{ characterId: "her", inFrame: true, start: at, end: at }] } }] },
    preview: { notes: [], shots: [{ slot: 0, stillInstruction: words }] },
  };
  const presence = { people: [{ characterId: "her", form: "a woman", pronoun: "she" }] };
  const { findings } = filmShotsStage.check(value, { material: { ...material, presence } });
  assert.deepEqual(findings.filter((row) => row.code === "PLACE-DESCRIBED").map((row) => [row.severity, row.path, row.match]),
    [["gate", "shots[0].visual.words", "Concrete pedestals line the perimeter."]]);
});

/* Four Seasons take 6 (2026-11-21): shot 22's clip words had "her reflection catching in the still water below". A copy of
   a person is drawn as a second person (MEASURED_REFERENCE §8ag), and the shot list never read its own words for it. */
test("a reflection, shadow or double of the person in a shot's still or clip words is a COPY block", () => {
  const findings = filmShotRenderFindings(proposal([
    { visual: { words: "She walks across the bridge.", motion: { subject: "She moves onto the bridge, her reflection catching in the still water below.", destination: "concrete pedestals" } } },
    { visual: { words: "She stands at the concrete pedestals, her shadow long on the floor." } },
    { visual: { words: "She stands at the concrete pedestals.", motion: { subject: "Light ripples across the still water below.", destination: "concrete pedestals" } } },
  ]), material).filter((row) => row.code === "COPY");
  assert.deepEqual(findings.map((row) => [row.path, row.match, row.severity]), [
    ["shots[0].visual.motion.subject", "her reflection", "block"],
    ["shots[1].visual.words", "her shadow", "block"],
  ]);
  assert.match(findings[0].message, /^In shot 1, "her reflection" is a copy of the person/);
});
