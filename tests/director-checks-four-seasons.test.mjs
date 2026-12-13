/**
 * THE DIRECTOR'S WORD CHECKS, HELD TO WHAT THE FOUR SEASONS FILM RUN WROTE (2026-11-19, project e7bb8550). Every
 * paragraph and facet below is one the Film place pass wrote in that run, byte for byte from its stored versions
 * (GET /api/projects/<id>/planning/film-design-place?key=<place>). Each finding on a place costs a planner retake of
 * about five minutes, and some real leaks were accepted with no finding:
 *
 *   HANDS      "The air holds a quiet stillness" and "The atmosphere holds a quiet stillness" were retaken as a hand.
 *   MUSICWORD  "visual rhythm" was retaken as music. "hum" is kept: "The practicalLights along the cabin eaves hum with
 *              a soft, amber warmth" is the measured "tubes hum a steady electric tone" again. "the sound of flowing
 *              water" was accepted and reached the still words of shots 8 and 9.
 *   IDENT      "The practicalLights along the cabin eaves" was accepted into a paragraph and its light entry.
 *   META       "The landscape presents three concrete destinations" was accepted.
 *   MASS-NOUN  "A simple wooden furniture sits on the cabin porch" was accepted and quoted in the still words of shots
 *              10 and 11; its furniture name became the camera destination of shots 10 to 12 and "The woman stops at
 *              the simple wooden furniture" in shot 11.
 *
 * "practicalLights" and "three concrete destinations" were accepted into place paragraphs; no shot happened to quote
 * those two sentences in this run, though the shot writer quotes place sentences into still words.
 *
 * The accepted and drafted places go through the Film place stage's own check (`filmPlaceStage.check`, with the
 * options it runs), so a check moved away from its owner fails here too.
 *
 * Break-tested 2026-11-19 on the Spark, one mutation at a time, each restored before the next: the air subject taken
 * out of the HANDS exclusion fails the hands test; "visual rhythm" taken out of the music exceptions, or "sound of"
 * out of its phrases, fails the music test; the identifier, meta and mass-noun findings each taken out of
 * `lintPlanningProse` fails its own test and the stage test.
 *
 * Break-tested 2026-11-23 on the Spark, one mutation at a time: "scene" taken out of the picture subjects
 * (HOLDING_PICTURE_SUBJECT) fails the scene test on the Director evaluation's Golden Wheat Field facet (and the Word
 * check's scene test); its determiner made optional fails it on "Scene holds a lantern."; a joining word allowed as a
 * modifier fails it on "A farmer in open space holds a lantern." (with a determiner after the joining word, as in "A
 * woman in the scene", the determiner rule below holds it too, and `PERSON_NAMED` holds a woman's).
 *
 * The review of 2026-11-23, on the Spark, one mutation at a time: a second determiner allowed as a modifier of the
 * picture, the air or the thing fails the person test on "A farmer painting this landscape", "The farmer watching the
 * sky" (a man's is also held by `PERSON_NAMED`) or the thing test on "The waiter clearing the table"; `PERSON_NAMED`
 * taken off the air's and the picture's subject fails it on "A man painting scenes"; "image" put back on the picture's
 * list fails it on "The mirror image holds a cup."
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { lintPlanningProse, identifiersIn, massNounArticleIn, plannerMetaIn } = await import("@/lib/projects/planning/planning-findings");
const { filmPlaceStage } = await import("@/lib/projects/planning/stages/film-design");

/* What the Film place stage runs on a paragraph or facet (stages/film-design.ts). */
const PLACE = { noPeople: true, noFraming: true, surfaceWordsAllowed: true };
const findingsOn = (text, renderBound = true) => lintPlanningProse([{ path: "paragraph", text, renderBound }], PLACE);
const matchOf = (text, code) => findingsOn(text).filter((finding) => finding.code === code).map((finding) => finding.match);

/* ------------------------------------------------------- the run's own texts -- */

const SNOWY_V1 = "A steep, snow-dusted hill rises toward a winter evening sky, its path visible only as a faint white line tracing the ascent. At the summit sits a small cabin with a weathered wooden door and a single lit window casting a steady glow. Below the slope, a frozen stream ice sheets over the bedrock, reflecting the cool tones of the dusk. A wooden jetty planks extends partially into the ice, worn smooth by seasonal tides. The practicalLights along the cabin eaves hum with a soft, amber warmth, contrasting the surrounding white and ice blue atmosphere. A stone pathway leads from the tree line to the cabin steps, flanked by dormant shrubs and scattered frost. The air holds a quiet stillness, marked by drifting snowflakes and the silent weight of the season. A simple wooden furniture sits on the cabin porch, weathered by cold winds.";
const SNOWY_V1_FACET = "A small cabin anchors the crest of the hill, its walls blending into the surrounding snow. A single lit window glows with steady warmth, casting long shadows across the porch. PracticalLights line the roof edge, providing a faint amber accent against the dusk. A wooden furniture rests near the entrance, untouched by movement, holding its shape in the cold air. The stone pathway connects the structure to the lower tree line, completing the quiet composition.";
const SNOWY_ACCEPTED = "A steep, snow-dusted hill rises toward a winter evening sky, its ascent traced by a faint white line. At the summit sits a small cabin with a weathered wooden door and a single lit window casting a steady glow. Below the slope, a frozen stream ice sheets over the bedrock, reflecting the cool tones of the dusk. A wooden jetty planks extends partially into the ice, worn smooth by seasonal tides. The practicalLights along the cabin eaves cast a soft, amber warmth, contrasting the surrounding white and ice blue atmosphere. A stone pathway leads from the tree line to the cabin steps, flanked by dormant shrubs and scattered frost. The air carries a quiet stillness, marked by drifting snowflakes and the silent weight of the season. A simple wooden furniture sits on the cabin porch, weathered by cold winds.";
const WHEAT_V1 = "Vast fields of tall golden wheat stretch toward the horizon, their stalks swaying in the warm evening breeze. The terrain transitions from dry soil to wet marsh edges before meeting the calm water of the lake shore. A wooden jetty extends over the glassy surface, anchored firmly to the bank. Along the shoreline and near the wheat field entrance, glass lanterns cast a soft, steady glow against the fading light. The landscape guides the eye toward three concrete destinations: the wheat field, the lake shore, and the wooden jetty. The lake shore reflects the amber sky, while the wheat field remains dense and textured. Quiet paths wind between the lake shore and the wheat field, leading toward the wooden jetty and the distant tree line. The atmosphere holds a quiet stillness, marked by the gentle ripple of water and the subtle shift of dusk light across the landscape.";
const WHEAT_V1_FIELD = "Dense rows of golden stalks rise above the dry earth, their heads heavy and textured under the fading sun. The field stretches outward in uniform waves, creating a rhythmic pattern that catches the amber light. Between the stalks, the soil appears compacted and pale, contrasting with the vibrant yellow tones above. The expanse remains undisturbed, holding the quiet warmth of late summer and maintaining a consistent visual rhythm across the terrain.";
const WHEAT_V1_WATER = "The water lies flat and reflective, mirroring the soft amber and yellow hues of the evening sky. Gentle ripples move across the surface, breaking the stillness only where the light shifts. The water meets the wet marsh edges, where dark reeds and smooth stones line the boundary. Reflections of the sky and distant tree line rest quietly on the glassy plane, maintaining a calm and steady visual rhythm.";
const WHEAT_ACCEPTED = "Vast fields of tall golden wheat stretch toward the horizon, their stalks bending in the warm evening air. The terrain transitions from dry soil to wet marsh edges before meeting the calm water of the lake shore. A wooden jetty extends over the glassy surface, anchored firmly to the bank. Along the shoreline and near the wheat field entrance, glass lanterns cast a soft, steady glow against the fading light. The landscape presents three concrete destinations: the wheat field, the lake shore, and the wooden jetty. The lake shore reflects the amber sky, while the wheat field remains dense and textured. Clear paths wind between the lake shore and the wheat field, leading toward the wooden jetty and the distant tree line. The atmosphere maintains a quiet stillness, marked by the smooth surface of the water and the subtle shift of dusk light across the landscape.";
const FARMHOUSE_V1_BLOSSOM = "Overhanging limbs extend from a nearby tree, their dark twigs heavy with clusters of pale pink blooms. Petals drift slowly into the air, catching the golden light as they fall toward the path. The foliage creates a delicate canopy, filtering the morning sun into dappled patterns on the stone and ground. The scent of wildflowers hangs in the still air, complementing the quiet visual rhythm of the blossoms against the weathered architecture.";
const MAPLE_ACCEPTED_STREAM = "Water moves steadily over a bed of smooth pebbles, carving gentle ripples that catch the thin golden light. The current pushes fallen leaves downstream, swirling them around the bridge supports. Clear visibility reveals the wet stones beneath the surface, while the sound of flowing water fills the damp air. The stream maintains a consistent depth, reflecting the crimson and burnt orange canopy above.";
const MAPLE_V1_EDGE = "The water edge curves along the base of the forest, lined with smooth stones and tangled roots that anchor the soil. Fallen leaves drift onto the surface, spinning slowly in the current before settling near the bank. The stream bank slopes gently downward, revealing layers of dark earth and decaying vegetation that feed the woodland ecosystem. Small pools form in the shallow depressions, mirroring the overhead branches and the bright sky above. The water flows steadily, carrying the sound of movement through the quiet woods. This natural boundary separates the dry forest floor path from the wet, reflective surface, creating a distinct transition in the landscape.";

/* --------------------------------------------------------------------- HANDS -- */

test("HANDS: the air and the atmosphere holding a stillness are no hand, and every hand on a thing still is", () => {
  for (const text of [SNOWY_V1, WHEAT_V1, "The air holds a quiet stillness, marked by drifting snowflakes.", "The atmosphere holds a quiet stillness.",
    "The still evening air holds a faint chill.", "A thin mist rises, and the cold air holds a scent of pine.",
    "The sky holds a steady gradient from pale blue to soft violet, indicating the final hour of daylight.", "The low winter light holds a blue cast.",
    "The water holds a mirror finish under the still air.", "The frozen ground holds a thin crust of frost."]) {
    assert.deepEqual(matchOf(text, "HANDS"), [], text);
  }
  for (const [text, match] of [
    ["In the cold air, she holds a lantern.", "holds a"],
    ["The air is still and a woman holds a lantern.", "holds a"],
    ["The figure in the evening air holds a lantern.", "holds a"],
    ["A man by the misty air holds a lantern.", "holds a"],
    ["Air holds a lantern.", "holds a"],
    ["Under the evening sky, she holds a lantern.", "holds a"],
    ["By the still water, a woman holds a lantern.", "holds a"],
    ["The air holds a quiet stillness while she grips the rail.", "grips"],
  ]) assert.deepEqual(matchOf(text, "HANDS"), [match], text);
  const mixed = findingsOn("The air holds a quiet stillness, while a woman holds a lantern.").filter((finding) => finding.code === "HANDS");
  assert.equal(mixed.length, 1, "the air's phrase does not hide the woman's");
  assert.equal(mixed[0].severity, "gate");
});

/* ----------------------------------------------------------------- MUSICWORD -- */

test("MUSICWORD: 'visual rhythm' is the picture's repetition, 'hum' and 'rhythmic' stay music, and 'the sound of' is a sound", () => {
  assert.deepEqual(matchOf(FARMHOUSE_V1_BLOSSOM, "MUSICWORD"), [], "the quiet visual rhythm of the blossoms");
  assert.deepEqual(matchOf(WHEAT_V1_WATER, "MUSICWORD"), [], "a calm and steady visual rhythm");
  assert.deepEqual(matchOf(WHEAT_V1_FIELD, "MUSICWORD"), ["rhythmic"], "the visual rhythm is excepted; the rhythmic pattern is still the music's word");
  assert.deepEqual(matchOf(SNOWY_V1, "MUSICWORD"), ["hum"], "lights that hum: the measured 'tubes hum' shape, a sound that draws nothing");
  assert.deepEqual(matchOf("The steady rhythm of the room.", "MUSICWORD"), ["rhythm"]);
  assert.deepEqual(matchOf("A visual rhythm pulses with the beat.", "MUSICWORD")[0].split(", ").sort(), ["beat", "pulses"], "the exception covers only its own word");
  assert.deepEqual(matchOf(MAPLE_ACCEPTED_STREAM, "MUSICWORD"), ["sound of"], "the sound of flowing water, accepted in the run");
  assert.deepEqual(matchOf(MAPLE_V1_EDGE, "MUSICWORD"), ["sound of"]);
  assert.deepEqual(matchOf("The distant sounds of the city drift over the roofs.", "MUSICWORD"), ["sounds of"]);
  assert.deepEqual(findingsOn(MAPLE_ACCEPTED_STREAM, false).filter((finding) => finding.code === "MUSICWORD"), [], "words nobody draws may talk about sound");
  for (const text of ["A sound wooden bench sits by the path.", "The bridge stands safe and sound over the stream."]) {
    assert.deepEqual(matchOf(text, "MUSICWORD"), [], text);
  }
});

/* --------------------------------------------------------------------- IDENT -- */

test("IDENT: a camelCase, PascalCase or snake_case field name in words that are drawn is refused, and ordinary words are not", () => {
  assert.deepEqual(matchOf(SNOWY_ACCEPTED, "IDENT"), ["practicalLights"]);
  assert.deepEqual(matchOf(SNOWY_V1_FACET, "IDENT"), ["PracticalLights"]);
  assert.deepEqual(matchOf("The warm_glow of the lamps and the timeOfDay haze.", "IDENT"), ["warm_glow, timeOfDay"]);
  const finding = findingsOn(SNOWY_ACCEPTED).find((row) => row.code === "IDENT");
  assert.equal(finding.severity, "gate");
  assert.match(finding.message, /"practical lights"/, "the retake is told the plain words");
  assert.deepEqual(identifiersIn("McKenzie's barn, an iPhone, macOS, 40 kWh, a snow-dusted hill, O'Brien's well, the lake's edge, LTX 2.5, a 5B setup"), []);
  assert.deepEqual(matchOf("The practical lights along the cabin eaves cast a soft, amber warmth.", "IDENT"), []);
  assert.deepEqual(findingsOn(SNOWY_ACCEPTED, false).filter((row) => row.code === "IDENT"), [], "held on words that are drawn");
});

/* ---------------------------------------------------------------------- META -- */

test("META: the planner naming its own instructions in a place is refused; the same words as things are not", () => {
  assert.deepEqual(matchOf(WHEAT_ACCEPTED, "META"), ["concrete destinations"]);
  assert.deepEqual(matchOf(WHEAT_V1, "META"), ["concrete destinations"]);
  assert.deepEqual(plannerMetaIn("Its lights are copied word for word, verbatim."), ["word for word", "verbatim"]);
  const without = WHEAT_ACCEPTED.replace(" The landscape presents three concrete destinations: the wheat field, the lake shore, and the wooden jetty.", "");
  assert.notEqual(without, WHEAT_ACCEPTED);
  assert.deepEqual(matchOf(without, "META"), []);
  for (const text of ["A concrete pier runs out over the water.", "The path's destination is the wooden jetty.", "Concrete steps lead to three destinations along the shore."]) {
    assert.deepEqual(matchOf(text, "META"), [], text);
  }
  assert.equal(findingsOn(WHEAT_ACCEPTED).find((row) => row.code === "META").severity, "gate");
  assert.deepEqual(findingsOn(WHEAT_ACCEPTED, false).filter((row) => row.code === "META"), [], "a plan's reasoning may use the words");
});

/* ----------------------------------------------------------------- MASS-NOUN -- */

test("MASS-NOUN: 'a' on a word for a class of things is refused; the class word as a modifier, a piece of it, or no article is not", () => {
  assert.deepEqual(matchOf(SNOWY_ACCEPTED, "MASS-NOUN"), ["a simple wooden furniture"]);
  assert.deepEqual(matchOf(SNOWY_V1_FACET, "MASS-NOUN"), ["a wooden furniture"]);
  assert.deepEqual(massNounArticleIn("An old equipment rests against the wall, and a debris lies on the floor."), ["an old equipment", "a debris"]);
  for (const text of [
    "A piece of wooden furniture sits on the porch.",
    "Simple wooden furniture sits on the cabin porch.",
    "A furniture maker's bench sits on the porch.",
    "An equipment rack stands by the door.",
    "A bench and wooden furniture sit on the porch.",
    "A wooden bench sits on the cabin porch, weathered by cold winds.",
    "A foundry with turning machinery.",
  ]) assert.deepEqual(matchOf(text, "MASS-NOUN"), [], text);
  assert.equal(findingsOn(SNOWY_ACCEPTED).find((row) => row.code === "MASS-NOUN").severity, "gate");
});

/* --------------------------------------------- through the Film place stage -- */

const material = { names: [], thingNames: [], linked: null };
const place = (paragraph, facets, fields = {}) => ({
  id: "snowy-hill-and-cabin", name: "snowy-hill-and-cabin", kind: "natural", paragraph, practicalLights: [], furniture: [], timeOfDay: "winter evening",
  paletteGroupId: "winter-group", surfaces: ["wet"], allowedSceneIds: ["scene-1"], facets: facets.map((text, at) => ({ id: `facet-${at}`, subject: `facet ${at}`, paragraph: text })), ...fields,
});
const gates = (value) => filmPlaceStage.check(value, material).findings.filter((row) => row.severity === "gate" || row.severity === "block").map((row) => `${row.path} ${row.code} ${row.match}`);

test("the Film place stage retakes what the run accepted and lets through what the run retook for nothing", () => {
  assert.deepEqual(gates(place(SNOWY_ACCEPTED, [], { practicalLights: ["practicalLights along the cabin eaves"], furniture: ["simple wooden furniture"] })),
    ["paragraph IDENT practicalLights", "paragraph MASS-NOUN a simple wooden furniture"]);
  assert.deepEqual(gates(place(WHEAT_ACCEPTED, [], { id: "wheat-and-lake", name: "wheat-and-lake", furniture: ["wooden jetty"], practicalLights: ["glass lanterns"] })),
    ["paragraph META concrete destinations"]);
  assert.deepEqual(gates(place(SNOWY_V1, [SNOWY_V1_FACET])),
    ["paragraph MUSICWORD hum", "paragraph IDENT practicalLights", "paragraph MASS-NOUN a simple wooden furniture",
      "facets[0].paragraph IDENT PracticalLights", "facets[0].paragraph MASS-NOUN a wooden furniture"], "hands gone; the leaks are found");
  assert.deepEqual(gates(place(FARMHOUSE_V1_BLOSSOM, [WHEAT_V1_WATER])), [], "visual rhythm and the air are no longer retaken");
  assert.deepEqual(gates(place(WHEAT_V1_FIELD, [MAPLE_ACCEPTED_STREAM])), ["paragraph MUSICWORD rhythmic", "facets[0].paragraph MUSICWORD sound of"]);
});

/* Four Seasons take 2, 2026-11-19: its first place, a wheat field, was gated three times for wheat grain. */
test("GRAIN: a wheat field's grain is no film grain, and every film grain and grainy finish still is", () => {
  for (const text of ["Dense rows of grain bend in the wind.", "A solid wall of grain stands along the path.", "The golden grain glows in the low sun."]) {
    assert.deepEqual(matchOf(text, "GRAIN"), [], text);
  }
  for (const text of ["Fine film grain over everything.", "A grainy photograph of the field.", "With visible grain in the shadows.", "A subtle grain texture."]) {
    assert.equal(matchOf(text, "GRAIN").length, 1, text);
  }
});

/* Four Seasons take 2, 2026-11-19: the snowy cabin's table was gated as a hand. */
test("HANDS: a table, a shelf or a trough holding a thing is no hand; a person holding one, or a sentence that names her, still is", () => {
  for (const text of ["A carved wooden table rests between the entrance and hearth, holding a ceramic bowl of dried pine cones.",
    "A wooden shelf holding a row of clay jars lines the wall.", "Beside the door, an old stone trough sits low, holding a skin of ice.",
    /* take 7, 2026-11-22: the winter cabin's window was gated as a hand. */
    "Above the entrance, a rectangular glass pane holds a steady, warm illumination that spills outward onto the snow.",
    "The frosted window holds a soft amber glow."]) {
    assert.deepEqual(matchOf(text, "HANDS"), [], text);
  }
  for (const text of ["She stands by the table, holding a lantern.", "The woman at the table holding a cup looks up.",
    "A table where she sits, holding a cup of tea.", "He leans on the wooden counter, holding a map.",
    "She stands at the window, holding a cup.", "The waiter clearing the table holds a tray."]) {
    assert.ok(matchOf(text, "HANDS").length > 0, text);
  }
});

/*
 * The Director evaluation, 2026-11-23 (defect #15): Golden Wheat Field v1, as GET returned it from the Spark (project
 * 5cb4c5b2, film-design-place@7). Its first facet was gated HANDS for "The scene holds a steady visual rhythm", and the
 * place pass was retaken twice for it before storing it.
 */
const GOLDEN_WHEAT_EVAL_V1 = "The sun warms the dry earth as tall golden wheat stalks sway in the afternoon breeze. A foot of a dirt path marks the entry, passing a wooden fence post and leading between dense rows of stalks toward a weathered wooden dock at the edge of a still lake. A lamp post stands midway through the field, beside a low stone bench. A single hanging lantern rests on the lamp post. The ground is dry and hard-packed, with shallow water pooling in the lake basin. The horizon stretches wide under a clear sky.";
const GOLDEN_WHEAT_EVAL_V1_FACET = "Sunlight filters through the tall golden wheat stalks, casting long soft shadows across the dry ground. The wind moves the grain in slow waves, bending the stalks toward the water. The still lake surface reflects the clear sky above, mirroring the pale horizon line. Shallow water pools around the base of the wooden dock, catching the daylight. The scene holds a steady visual rhythm, defined by natural texture and quiet atmospheric presence.";

test("HANDS: the scene, the composition or the landscape holding a quality is no hand; a person in it, or a hand anywhere, still is", () => {
  for (const text of [GOLDEN_WHEAT_EVAL_V1_FACET, "The composition holds a quiet balance.", "The landscape holds a soft haze."]) {
    assert.deepEqual(matchOf(text, "HANDS"), [], text);
  }
  assert.deepEqual(gates(place(GOLDEN_WHEAT_EVAL_V1, [GOLDEN_WHEAT_EVAL_V1_FACET])).filter((row) => / HANDS /.test(row)), [], "the place stage no longer retakes it");
  const mixed = findingsOn("The scene holds a steady rhythm while she holds a lantern.").filter((finding) => finding.code === "HANDS");
  assert.deepEqual(mixed.map((finding) => [finding.match, finding.severity]), [["holds a", "gate"]], "the scene's phrase does not hide hers");
  for (const [text, match] of [
    ["The scene holds a woman holding a cup.", "holding a"],
    ["The scene technician holds a lever.", "holds a"],
    ["A woman in the scene holds a lantern.", "holds a"],
    ["A farmer in the scene holds a lantern.", "holds a"],
    ["A farmer in open space holds a lantern.", "holds a"],
    ["A farmer in open air holds a lantern.", "holds a"],
    ["Scene holds a lantern.", "holds a"],
    ["Air holds a lantern.", "holds a"],
  ]) assert.deepEqual(matchOf(text, "HANDS"), [match], text);
  for (const text of ["The rolling landscape holds a soft haze.", "The opening scene holds a quiet tension.", "This vista holds an amber glow.", "The picture holds a quiet balance."]) {
    assert.deepEqual(matchOf(text, "HANDS"), [], text);
  }
  /* The hands the check was written for: the clause MEASURED_REFERENCE §8p records from the 2026-09-19 tabletop render,
     vb_pitch pitch C's valve and the 2026-09-24 review's palm (director-planning-checks), and §8dp's first draft, which
     the Word check refused before any render. */
  for (const [text, match] of [
    ["The two sit at the table, each with a hand resting on the tabletop.", "hand resting"],
    ["He leans against a turning brass valve as the gears spin.", "leans against"],
    ["He stands with a turning brass valve under his palm.", "under his palm"],
    ["bndwdth steps up to the heavy wooden door and reaches for its handle.", "reaches for"],
  ]) assert.deepEqual(matchOf(text, "HANDS"), [match], text);
});

/*
 * The review of 2026-11-23: the scene, the view, the sky or the lake as the OBJECT of what a person does is not the
 * clause's subject, and a likeness is a person. Each of these was let through as the picture's or the air's.
 */
test("HANDS: a person who paints the scene, watches the sky or faces the lake still holds what they hold, and so does a mirror image", () => {
  for (const text of [
    "The man painting the scene holds a brush.",
    "A girl admiring the view holds a lantern.",
    "A farmer painting this landscape holds a brush.",
    "The traveller crossing the setting holds a staff.",
    "A man painting scenes holds a brush.",
    "The man watching the sky holds a lantern.",
    "A girl facing the lake holds a lantern.",
    "The child crossing the stream holds a lantern.",
    "The farmer watching the sky holds a lantern.",
    "A traveller facing the lake holds a lantern.",
    "The mirror image holds a cup.",
    "In the still water, the ghostly image holds a lantern.",
  ]) assert.deepEqual(matchOf(text, "HANDS"), ["holds a"], text);
});

/* Four Seasons take 2, 2026-11-19: "Frost coats the ground" gated a winter place as wardrobe. */
test("WARDROBE: frost that coats the ground is no coat, and a coat worn or hung still is", () => {
  const wardrobe = (text) => lintPlanningProse([{ path: "paragraph", text, renderBound: true }], { noPeople: true, noFraming: true, surfaceWordsAllowed: true }).filter((finding) => finding.code === "WARDROBE").map((finding) => finding.match);
  for (const text of ["Frost coats the ground between the stones.", "A thin rime coats every rail of the fence.", "Snow coats its roof."]) assert.deepEqual(wardrobe(text), [], text);
  for (const text of ["A long coat hangs by the door.", "Coats hang on hooks inside.", "She wears a wool coat."]) assert.ok(wardrobe(text).length > 0, text);
});
