/**
 * WORDS FOR A PLACE'S MAIN PICTURE (owner, 2026-12-05: "I had to expand the prompt to be better than what the AI is suggesting").
 * The brain writes the place, the ground and the light; the words are those parts with the artist's own finish, so a suggestion
 * is always the four-part shape of the picture that worked, and a medium the artist never named never appears.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { placePictureFinish, placePictureMessages, placePictureWords, placeViewInstruction, placeViews, placeViewsMessages } from "@/lib/brain/prompts";

const parts = {
  place: "a steep pass buried under deep snow, cliffs rising on both sides",
  ground: "Open, walkable compacted snow with scattered stones, a path leading into the valley.",
  light: "early morning light falls across the slopes, mist between the far ridges",
  light2: "late afternoon light, long shadows down the crag",
  light3: "dusk, pale blue light on the snow",
  medium: "soft lens photography",
};

test("a place picture's words are the place, the ground, the light and the finish, one paragraph each", () => {
  const words = placePictureWords(parts, "The steep pass buried under deep snow.");
  assert.deepEqual(words.description.split("\n\n"), [
    "A steep pass buried under deep snow, cliffs rising on both sides.",
    "Open, walkable compacted snow with scattered stones, a path leading into the valley.",
    "Early morning light falls across the slopes, mist between the far ridges.",
    ...placePictureFinish(null).split("\n\n"),
  ]);
  assert.match(words.description, /photorealistic, 35mm lens, open foreground\.\n\nThe place is unoccupied and still\.$/);
  assert.equal(words.alternates.length, 2, "the same place under each other light");
  assert.equal(words.alternates[0].split("\n\n")[2], "Late afternoon light, long shadows down the crag.");
  assert.equal(words.alternates[1].split("\n\n")[0], words.description.split("\n\n")[0], "only the light changes");
});

test("a medium is kept only when the artist's own words name it", () => {
  assert.doesNotMatch(placePictureWords(parts, "A steep pass under snow.").description, /soft lens photography/, "the brain named a medium the words never had");
  assert.match(placePictureWords(parts, "A narrow inlet in spring. Soft lens photography.").description, /deep composition, soft lens photography, 35mm lens/);
});

test("a suggestion missing a part is refused rather than shown half-written", () => {
  assert.equal(placePictureWords({ ...parts, ground: "" }, "x"), null);
  assert.equal(placePictureWords("not json", "x"), null);
  assert.deepEqual(placePictureWords({ ...parts, light2: undefined, light3: undefined }, "x").alternates, []);
});

test("the brain is asked for exactly the parts the words are put together from, with the artist's words", () => {
  const [system, user] = placePictureMessages({ name: "Hvervárgata Crag in winter", current: "The steep pass buried under deep snow." });
  for (const field of ["\"place\"", "\"ground\"", "\"light\"", "\"light2\"", "\"light3\"", "\"medium\""]) assert.ok(system.content.includes(field), field);
  assert.equal(user.content, "Place: Hvervárgata Crag in winter\nThe artist's words: The steep pass buried under deep snow.");
});

/* Owner, 2026-12-05: "I should easily be able to draw 4 completely different views that look just like my main picture". */
test("a place's views with room for someone are edits of its main picture that say only where they are seen from", () => {
  const views = placeViews({
    name1: "along the shore", view1: "seen from the water's edge, looking along the shoreline toward the birch trees.", thing1: "birch trees",
    name2: "At the bench", view2: "a wooden bench on the grass at the water's edge, the lake behind it", thing2: "the lake",
    name3: "A walker", view3: "a woman walking down the path to the lake", thing3: "the lake",
    name4: "", view4: "seen from the ridge", thing4: "the ridge",
  });
  assert.deepEqual(views, [
    { name: "Along the shore", thing: "birch trees", words: "Show the same place from a different position: seen from the water's edge, looking along the shoreline toward the birch trees." },
    { name: "At the bench", thing: "the lake", words: "Show the same place from a different position, closer to the water: a wooden bench on the grass at the water's edge, the lake behind it." },
  ], "a view that names a person is dropped (it draws one), and so is one with a part missing");
  assert.equal(placeViewInstruction("Seen from higher up"), "Show the same place from a different position: seen from higher up.");
  assert.deepEqual(placeViews("not json"), []);
});

test("the brain is asked for four viewpoints from the main picture's words, with what the picture shows", () => {
  const [system, user] = placeViewsMessages({ name: "Hvervárgata Crag in summer", words: "A fjord in summer.", things: "path, rock in the centre" });
  for (const field of ["\"name1\"", "\"view4\"", "\"thing4\"", "seen from", "never the words \"standing\", \"walking\" or \"sitting\""]) assert.ok(system.content.includes(field), field);
  assert.equal(user.content, "Place: Hvervárgata Crag in summer\nIts words: A fjord in summer.\nThings its picture shows: path, rock in the centre");
});
