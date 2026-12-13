/**
 * INSIDE-OUT (Four Seasons take 7, 2026-11-22): on a place designed as an exterior, words that take the shot indoors or
 * light a fire the place lacks are a block on the Film shot list, and the Lab's Word check flags the same words.
 *
 * The story went into a cabin designed as an exterior, a hillside with a door, and a Film still is an edit of that
 * outdoor picture. Shot 39's still words ("the warm glow of the interior") drew her in an invented doorway, and its clip,
 * started from that still, turned into an invented room; shot 40's clip line ("Firelight flickers gently across the
 * room's edges.") drew two bonfires on the snow. Shot 38 ("pushes it inward") opened the door and went in, the honest
 * last shot an outdoor picture can give, and is not flagged.
 *
 * BEING INSIDE, NOT GOING IN (the takes 3-6 renders, opened 2026-11-23). Every shot whose words only went in ("steps
 * inside", "stepping inside"; take 6 shot 31, take 5 shot 35, take 4 shot 32, take 3 shot 32) stayed outdoors or went
 * through the door with the view outside; take 6 shot 32 ("She stands inside the timber cabin") drew an invented room.
 *
 * The fixtures are take 7's accepted shot list v4 (film-shots@14), its winter place (v3, `"setting": "exterior"`) and its
 * props, and take 6's shots 31 and 32 with their place and props, read by GET from the Spark and copied as they are.
 * Held:
 *  - take 7's 39 and 40 are blocked on exactly the words above; 38 is not;
 *  - take 6's 32 is blocked for standing inside the cabin; 31, which goes in through the door, is not;
 *  - the same words on an interior place, or on a place designed before `setting`, are not read;
 *  - a fire the place's furniture or lights, or the shot's assigned props, name lets the fire words stand;
 *  - each word is read whole and as grammar: "bedroom", "roomy", "leaving room", "inside the frame", "inside it", a
 *    light "glowing inside the cabin" and going in ("steps inside") are not someone inside;
 *  - the Lab's Word check marks the same words where the artist says the place is outdoors, and says it did not run
 *    where they do not.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { FILM_SHOT_WORD_RULES, filmShotRenderFindings, insideOutWordIn } from "@/lib/projects/planning/film-shot-render-checks";
import { filmShotsStage } from "@/lib/projects/planning/stages/film-plan";
import { labWordRisks, parseWordCheckRequest } from "@/lib/projects/word-risks";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

/* Take 7 (project bandwidth-four-seasons-take-7), film-shots v4 9cae78e1, plan.shots[37], [38] and [39]: shots 38, 39 and 40. */
const SHOT_38 = {"castPolicySha256": "718b3e6f838a2b82a21a453b8fbfcf394f4db4ef270cfd47bb3c6036c87b4ce0", "clockSha256": "eae6cfc91ad78a99b729285a611a231039e48417982f9a39a756d6abc6ae9943", "continuity": {"cast": [{"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "end": {"eyeline": null, "facing": "heavy wooden door", "holding": null, "zone": "heavy wooden door"}, "inFrame": true, "start": {"eyeline": "heavy wooden door", "facing": "heavy wooden door", "holding": null, "zone": "timber steps"}}], "cut": "continuous", "purpose": "action", "setupId": "4D"}, "coverageLineIds": [], "dialogue": [], "durationFrames": 72, "id": "film-shot-c80a3764de183f5c7ea18b8dec737356c602057a5fe90c7ab903c780cd2b791f", "sceneId": "scene-c7965b785e04c9f9ccc052f802887e00beca5eeef02a61ca864fc25b2de89619-1", "slot": 37, "sourceSha256": "9e28d182c230d49597c399a250b2620f9518f5ed377e07f6ed49323a2148ab6a", "startFrame": 4008, "title": "Close of Bandwidth opening the door", "visual": {"action": null, "facetId": null, "frame": {"kind": "size", "size": "close"}, "gazeTarget": null, "head": null, "lane": "i2v", "motion": {"destination": "heavy wooden door", "envStems": [], "move": "push-in", "subject": "She walks up the two sturdy timber steps to the heavy wooden door, turns the handle, and pushes it inward."}, "placeId": "winter-cabin-vista", "placement": "centre", "presence": {"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "kind": "cast", "wardrobe": "upper"}, "props": [], "words": "She stands at the heavy wooden door, her hand raised to the handle."}};
const SHOT_39 = {"castPolicySha256": "718b3e6f838a2b82a21a453b8fbfcf394f4db4ef270cfd47bb3c6036c87b4ce0", "clockSha256": "eae6cfc91ad78a99b729285a611a231039e48417982f9a39a756d6abc6ae9943", "continuity": {"cast": [{"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "end": {"eyeline": null, "facing": null, "holding": null, "zone": "heavy wooden door"}, "inFrame": true, "start": {"eyeline": null, "facing": null, "holding": null, "zone": "heavy wooden door"}}], "cut": "continuous", "purpose": "action", "setupId": "4D"}, "coverageLineIds": [], "dialogue": [], "durationFrames": 96, "id": "film-shot-6e27e619fc51c505340f9b3fd29842837ed556efab641e9a19ab90bf6b146b4b", "sceneId": "scene-c7965b785e04c9f9ccc052f802887e00beca5eeef02a61ca864fc25b2de89619-1", "slot": 38, "sourceSha256": "9e28d182c230d49597c399a250b2620f9518f5ed377e07f6ed49323a2148ab6a", "startFrame": 4080, "title": "Bandwidth steps inside", "visual": {"action": null, "facetId": null, "frame": {"kind": "size", "size": "medium"}, "gazeTarget": null, "head": null, "lane": "i2v", "motion": {"destination": "heavy wooden door", "envStems": [], "move": "pull-back", "subject": "She moves fully inside the cabin."}, "placeId": "winter-cabin-vista", "placement": "centre", "presence": {"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "kind": "cast", "wardrobe": "upper"}, "props": [], "words": "She steps across the threshold, the warm glow of the interior washing over her."}};
const SHOT_40 = {"castPolicySha256": "718b3e6f838a2b82a21a453b8fbfcf394f4db4ef270cfd47bb3c6036c87b4ce0", "clockSha256": "eae6cfc91ad78a99b729285a611a231039e48417982f9a39a756d6abc6ae9943", "continuity": {"cast": [{"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "end": {"eyeline": null, "facing": null, "holding": null, "zone": "heavy wooden door"}, "inFrame": true, "start": {"eyeline": null, "facing": null, "holding": null, "zone": "heavy wooden door"}}], "cut": "continuous", "purpose": "establish", "setupId": "4D"}, "coverageLineIds": [], "dialogue": [], "durationFrames": 144, "id": "film-shot-95d3e6cf7e43719a19f8047f5c457fcdf1d157cf919d8cf538230eef049b4f57", "sceneId": "scene-c7965b785e04c9f9ccc052f802887e00beca5eeef02a61ca864fc25b2de89619-1", "slot": 39, "sourceSha256": "9e28d182c230d49597c399a250b2620f9518f5ed377e07f6ed49323a2148ab6a", "startFrame": 4176, "title": "Wide of the interior with fireplace light", "visual": {"action": null, "facetId": null, "frame": {"kind": "size", "size": "wide"}, "gazeTarget": null, "head": null, "lane": "i2v", "motion": {"destination": "heavy wooden door", "envStems": ["Firelight flickers gently across the room's edges."], "move": "pull-back", "subject": "She remains still, absorbing the quiet warmth."}, "placeId": "winter-cabin-vista", "placement": "centre", "presence": {"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "kind": "cast", "wardrobe": "full"}, "props": [], "words": "She stands at the heavy wooden door, hands in her coat pockets, looking toward the fireplace light."}};
/* Take 7's film-design-place "winter-cabin-vista" v3 (2ef154a3) and film-design-props v1 (e8153905), as accepted. */
const WINTER_CABIN = {"allowedSceneIds": ["scene-c7965b785e04c9f9ccc052f802887e00beca5eeef02a61ca864fc25b2de89619-1"], "facets": [{"id": "vista-approach", "paragraph": "The incline rises steadily from the valley floor, blanketed in a uniform layer of fresh powder that catches the low ambient glow. Undisturbed drifts pile against the base of the timber structure, forming soft mounds that follow the natural contour of the ground. The terrain slopes upward in a continuous gradient, allowing the twilight sky to meet the roofline in a seamless transition. Packed tracks mark the central route, compressing the snow into a firm surface that guides the eye toward the threshold. Shadows stretch long across the drifts, emphasizing the quiet stillness of the open landscape.", "subject": "snow-covered hill"}, {"id": "cabin-facade", "paragraph": "The structure stands anchored at the crest, its weathered logs stacked in precise horizontal layers. A heavy wooden door occupies the lower center, framed by rough-hewn timber and flanked by two wide steps. Above the entrance, a rectangular glass pane emits a steady, warm illumination that spills outward onto the snow. The roofline cuts a sharp silhouette against the fading sky, while the surrounding walls absorb the cool tones of the environment. The composition balances the solid mass of the building against the open expanse of the frozen valley below.", "subject": "timber cabin exterior"}], "furniture": ["stone pathway", "foot of the path", "heavy wooden door", "timber steps", "lit window"], "id": "winter-cabin-vista", "kind": "built", "locationId": "3753fbf2-bf3e-4627-bd1a-9667235b7c14", "name": "Winter Cabin Vista", "paletteGroupId": "winter-palette", "paragraph": "A gentle slope rises from a frozen valley floor, covered in a thick layer of undisturbed powder. At the crest, a timber cabin anchors the horizon, its front wall facing the open sky. A stone pathway winds up the incline, leading directly to a heavy wooden door set into the facade. Flanking the entrance are two sturdy timber steps that bridge the transition from the foot of the path to the threshold. High above the door, a lit window casts a steady, warm glow onto the snow. The entire composition rests on a foundation of packed snow and ice, reflecting the fading ambient tones.", "practicalLights": ["lit window"], "setting": "exterior", "surfaces": ["dry", "wet"], "timeOfDay": "twilight"};
const PROPS = {"props": [{"allowedPlaceIds": ["stone-farmhouse"], "id": "weathered-wooden-gate", "kind": "object", "maxShare": 0.15, "nearHead": "never", "phrase": "Moss-framed wooden gate", "sizeAnchor": "waist-high"}, {"allowedPlaceIds": ["summer-lake-jetty"], "id": "shore-glass-lanterns", "kind": "light", "maxShare": 0.1, "nearHead": "never", "phrase": "Glass-sheltered lanterns", "sizeAnchor": "overhead"}, {"allowedPlaceIds": ["maple-forest-bridge"], "id": "flat-granite-bench", "kind": "object", "maxShare": 0.2, "nearHead": "never", "phrase": "Flat granite bench", "sizeAnchor": "floor-level"}, {"allowedPlaceIds": ["winter-cabin-vista"], "id": "timber-entry-steps", "kind": "object", "maxShare": 0.25, "nearHead": "never", "phrase": "Timber entry steps", "sizeAnchor": "floor-level"}]};

/* Take 6 (project bandwidth-four-seasons-take-6), film-shots v4 9da99a51, plan.shots[30] and [31]: shots 31 and 32. */
const T6_SHOT_31 = {"castPolicySha256": "718b3e6f838a2b82a21a453b8fbfcf394f4db4ef270cfd47bb3c6036c87b4ce0", "clockSha256": "eae6cfc91ad78a99b729285a611a231039e48417982f9a39a756d6abc6ae9943", "continuity": {"cast": [{"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "end": {"eyeline": null, "facing": null, "holding": null, "zone": "timber cabin"}, "inFrame": true, "start": {"eyeline": "cabin door", "facing": "cabin door", "holding": null, "zone": "cabin door"}}], "cut": "continuous", "purpose": "action", "setupId": "7B"}, "coverageLineIds": [], "dialogue": [], "durationFrames": 135, "id": "film-shot-9ab798ffa769d689a51bba7b3aa98f130ba1d0f6af894e3134a23fa238403b33", "sceneId": "scene-51e59d8f6bc05ab3c592b5cad9af8a7930e7ec503b5da306c3bea3947a88e471-1", "slot": 30, "sourceSha256": "f7a28ddb596dab7ba374509f34aec4ba964287640c9f425a712ad1ce3b5372fe", "startFrame": 4050, "title": "Pushing the Door", "visual": {"action": null, "facetId": "facet-light-atmosphere", "frame": {"kind": "size", "size": "medium"}, "gazeTarget": null, "head": null, "lane": "i2v", "motion": {"destination": "timber cabin", "envStems": [], "move": "push-in", "subject": "She pushes the cabin door open and steps inside the timber cabin."}, "placeId": "snowy-hill-and-cabin", "placement": "centre", "presence": {"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "kind": "cast", "wardrobe": "upper"}, "props": [], "words": "She stands before the cabin door, her hand resting on the wood."}};
const T6_SHOT_32 = {"castPolicySha256": "718b3e6f838a2b82a21a453b8fbfcf394f4db4ef270cfd47bb3c6036c87b4ce0", "clockSha256": "eae6cfc91ad78a99b729285a611a231039e48417982f9a39a756d6abc6ae9943", "continuity": {"cast": [{"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "end": {"eyeline": null, "facing": null, "holding": null, "zone": "timber cabin"}, "inFrame": true, "start": {"eyeline": null, "facing": null, "holding": null, "zone": "timber cabin"}}], "cut": "continuous", "purpose": "establish", "setupId": "7A"}, "coverageLineIds": [], "dialogue": [], "durationFrames": 135, "id": "film-shot-88613dfdadfdcdff0b9fc6159c3ecf39df8dc20cb4c2b607a95410061fbca750", "sceneId": "scene-51e59d8f6bc05ab3c592b5cad9af8a7930e7ec503b5da306c3bea3947a88e471-1", "slot": 31, "sourceSha256": "f7a28ddb596dab7ba374509f34aec4ba964287640c9f425a712ad1ce3b5372fe", "startFrame": 4185, "title": "Final Winter Beat", "visual": {"action": null, "facetId": "facet-cabin-structure", "frame": {"distance": "wide", "kind": "open"}, "gazeTarget": null, "head": null, "lane": "i2v", "motion": {"destination": "timber cabin", "envStems": [], "move": "pull-back", "subject": "She waits in the centre of the room as the snow drifts past the window."}, "placeId": "snowy-hill-and-cabin", "placement": "centre", "presence": {"characterId": "2374ec7a-a64a-4dd6-b656-3b426aaf4969", "kind": "cast", "wardrobe": "full"}, "props": [], "words": "She stands inside the timber cabin, the warm light of the glowing window spilling across the floor."}};
/* Take 6's film-design-place "snowy-hill-and-cabin" v2 (a6a5dea9) and film-design-props (29ac62d1), as accepted. */
const T6_SNOWY_CABIN = {"allowedSceneIds": ["scene-51e59d8f6bc05ab3c592b5cad9af8a7930e7ec503b5da306c3bea3947a88e471-1"], "facets": [{"id": "facet-incline-valley", "paragraph": "The snow-covered incline rises sharply from the blank white valley, forming a continuous path of drifts and tracks. The terrain slopes upward, leading the view toward the timber cabin. The silver sky stretches above, creating a high-contrast backdrop that defines the steep gradient of the landscape.", "subject": "Incline and Valley"}, {"id": "facet-cabin-structure", "paragraph": "The timber cabin features rough walls and a low profile, anchored firmly against the slope. A glowing window emits warm light, while a cabin door marks the entrance. Frost coats the exterior surfaces, adding texture to the wood and stone elements of the structure.", "subject": "Cabin Structure"}, {"id": "facet-light-atmosphere", "paragraph": "The glowing window casts amber illumination onto the surrounding snow, creating a focal point of warmth. The cabin door reflects the faint glow, highlighting the grain of the material. The dusk light flattens the scene, blending the white snow with the silver sky in a soft, diffused gradient.", "subject": "Light and Atmosphere"}], "furniture": ["snow-covered incline", "timber cabin", "glowing window", "cabin door"], "id": "snowy-hill-and-cabin", "kind": "built", "locationId": "3753fbf2-bf3e-4627-bd1a-9667235b7c14", "name": "Snowy Hill and Cabin", "paletteGroupId": "palette-winter", "paragraph": "A steep, snow-covered incline ascends toward a small timber cabin. The timber cabin stands against a silver sky, its walls textured with frost. A glowing window illuminates the porch area near a cabin door. The snow-covered incline connects the distant valley to the timber cabin, guiding the eye to the cabin door.", "practicalLights": ["glowing window"], "setting": "exterior", "surfaces": ["dry"], "timeOfDay": "dusk"};
const T6_PROPS = {"props": [{"allowedPlaceIds": ["stone-farmhouse", "blossom-meadow", "golden-wheat-field", "twilight-lake"], "id": "wooden-gate", "kind": "object", "maxShare": 0.15, "nearHead": "never", "phrase": "Weathered wooden gate with iron hinges", "sizeAnchor": "waist"}, {"allowedPlaceIds": ["stone-farmhouse", "maple-forest-bridge"], "id": "iron-lantern", "kind": "light", "maxShare": 0.1, "nearHead": "never", "phrase": "Dark metal lantern casting a cool glow", "sizeAnchor": "shoulder"}, {"allowedPlaceIds": ["twilight-lake"], "id": "wooden-jetty", "kind": "object", "maxShare": 0.2, "nearHead": "never", "phrase": "Weathered timber structure stretching into still water", "sizeAnchor": "head"}, {"allowedPlaceIds": ["maple-forest-bridge"], "id": "stone-bench", "kind": "object", "maxShare": 0.1, "nearHead": "never", "phrase": "Flat slate seating block by the path", "sizeAnchor": "waist"}]};

const TAKE_7 = [SHOT_38, SHOT_39, SHOT_40];
const material = (place = WINTER_CABIN, props = PROPS) => ({ places: [place], props });
const proposal = (shots) => ({
  plan: { shots },
  preview: { composerVersion: "film-panel@11", notes: [], shots: shots.map((shot) => ({ slot: shot.slot, stillInstruction: shot.visual.words })) },
});
const insideOut = (findings) => findings.filter((row) => row.code === "INSIDE-OUT");
const rows = (findings) => insideOut(findings).map((row) => [row.path, row.match, row.severity]);
/* The same shot written by hand: words and motion only, on take 7's winter place unless said. */
const shot = (visual, at = 0) => ({ ...SHOT_40, slot: at, visual: { ...SHOT_40.visual, props: [], ...visual, motion: { ...SHOT_40.visual.motion, subject: null, envStems: [], ...visual.motion } } });

test("take 7: shots 39 and 40 are blocked on the words that put them indoors; shot 38, which opens the door, is not", () => {
  assert.equal(WINTER_CABIN.setting, "exterior", "the fixture is the place as designed");
  const findings = filmShotRenderFindings(proposal(TAKE_7), material());
  /* Shot 39's clip words ("moves fully inside the cabin") go in, and going in is not read: its still words carry the
     defect, and the clip starts from that still. */
  assert.deepEqual(rows(findings), [
    ["shots[1].visual.words", "interior", "block"],
    ["shots[2].visual.words", "fireplace", "block"],
    ["shots[2].visual.motion.envStems[0]", "Firelight", "block"],
  ]);
  assert.deepEqual(rows(filmShotRenderFindings(proposal([SHOT_38]), material())), [], "shot 38 names nothing indoors");
  for (const row of insideOut(findings)) {
    assert.equal(row.severity, FILM_SHOT_WORD_RULES["INSIDE-OUT"].severity);
    assert.match(row.message, /^In shot \d+, "/, "the card's convention: the shot by its number");
    assert.match(row.message, /Winter Cabin Vista is outdoors/, "the place by its name");
    assert.doesNotMatch(row.message, /MEASURED_REFERENCE|§|This shot/, "the artist reads it: no repository references");
  }
  const [interior, , fire] = insideOut(findings);
  assert.match(interior.message, /takes the shot indoors.*End the scene at the door, or give the inside its own place\./);
  assert.match(fire.message, /names a fire that Winter Cabin Vista does not have.*Light the shot with what the place has \("lit window"\)/);
  /* Each shot carries the number the artist knows: take 7's shots 39 and 40 are the list's [1] and [2] here. */
  assert.deepEqual(insideOut(findings).map((row) => /^In shot (\d+),/.exec(row.message)[1]), ["2", "3", "3"]);
});

test("take 6: shot 32, standing inside the cabin, is blocked; shot 31, going in through its door, is not", () => {
  assert.equal(T6_SNOWY_CABIN.setting, "exterior");
  assert.ok(T6_SNOWY_CABIN.furniture.includes("timber cabin"), "the cabin is the place's own furniture, and still a building to be in");
  const findings = filmShotRenderFindings(proposal([T6_SHOT_31, T6_SHOT_32]), material(T6_SNOWY_CABIN, T6_PROPS));
  assert.deepEqual(rows(findings), [
    ["shots[1].visual.words", "stands inside the timber cabin", "block"],
    ["shots[1].visual.motion.subject", "room", "block"],
  ]);
  assert.match(insideOut(findings)[0].message, new RegExp(`^In shot 2, "stands inside the timber cabin" takes the shot indoors, but ${T6_SNOWY_CABIN.name} is outdoors`));
});

test("the shots stage's check carries INSIDE-OUT beside the other render blocks", () => {
  const value = proposal([shot({ words: "She stands in the centre of the room." })]);
  const { findings } = filmShotsStage.check(value, { material: material() });
  assert.deepEqual(findings.filter((row) => row.code === "INSIDE-OUT").map((row) => `${row.code}:${row.severity}:${row.match}`), ["INSIDE-OUT:block:room"]);
});

/* film-shots@15 (owner decision C, 2026-11-23): once the film has the cabin's inside as its own place, joined to the
   hillside by its door (film-design-place@8), the block stands exactly as before and its message says where the moment
   belongs. A shot list cannot move a shot to another place: only the scene timing sets that. */
test("with an inside joined to the place by a passage, INSIDE-OUT names it; the blocks and their words are unchanged", () => {
  assert.equal(filmShotsStage.passVersion, "film-shots@17");
  const room = { id: "cabin-room", name: "Cabin Room", setting: "interior", furniture: ["heavy wooden door", "stone fireplace"], practicalLights: ["stone fireplace"],
    passages: [{ placeId: "winter-cabin-vista", through: "heavy wooden door" }] };
  const joined = { places: [WINTER_CABIN, room], props: PROPS };
  const findings = filmShotRenderFindings(proposal(TAKE_7), joined);
  assert.deepEqual(rows(findings), [
    ["shots[1].visual.words", "interior", "block"],
    ["shots[2].visual.words", "fireplace", "block"],
    ["shots[2].visual.motion.envStems[0]", "Firelight", "block"],
  ], "the same blocks, on the same words");
  const [interior, , fire] = insideOut(findings);
  assert.match(interior.message, /Winter Cabin Vista is outdoors.*Cabin Room is that inside, through the heavy wooden door, and only the scene timing sets a shot there: end this shot at the door, or move the moment inside in the scene timing\.$/);
  assert.doesNotMatch(interior.message, /give the inside its own place/, "the film has one");
  assert.match(fire.message, /Light the shot with what the place has \("lit window"\)\. Cabin Room is that inside, through the heavy wooden door/);
  /* The hillside's own passage names it too; an inside no passage joins is not named; going in is still not read. */
  const fromOutside = { places: [{ ...WINTER_CABIN, passages: [{ placeId: "cabin-room", through: "heavy wooden door" }] }, { ...room, passages: [] }], props: PROPS };
  assert.match(insideOut(filmShotRenderFindings(proposal(TAKE_7), fromOutside))[0].message, /Cabin Room is that inside, through the heavy wooden door/);
  const unjoined = { places: [WINTER_CABIN, { ...room, passages: [] }], props: PROPS };
  assert.match(insideOut(filmShotRenderFindings(proposal(TAKE_7), unjoined))[0].message, /End the scene at the door, or give the inside its own place\.$/);
  assert.deepEqual(rows(filmShotRenderFindings(proposal([SHOT_38]), joined)), []);
});

test("the same words on an interior place, or on a place designed before `setting`, are not read", () => {
  const { setting: _setting, ...undeclared } = WINTER_CABIN;
  for (const place of [{ ...WINTER_CABIN, setting: "interior" }, undeclared]) {
    assert.deepEqual(rows(filmShotRenderFindings(proposal(TAKE_7), material(place))), [], place.setting ?? "no setting");
  }
});

test("a fire the place or the shot's assigned props name lets the fire words stand; the room words still do not", () => {
  const words = "Firelight plays across her face as the flames rise beside the old stone path.";
  const campfire = { id: "campfire", kind: "light", phrase: "small campfire ringed with river stones", allowedPlaceIds: ["winter-cabin-vista"], sizeAnchor: "floor-level", maxShare: 0.1, nearHead: "never" };
  const props = { props: [...PROPS.props, campfire] };
  assert.deepEqual(rows(filmShotRenderFindings(proposal([shot({ words })]), material(WINTER_CABIN, props))), [["shots[0].visual.words", "Firelight", "block"]], "not assigned to this shot: the fire is the words' own");
  assert.deepEqual(rows(filmShotRenderFindings(proposal([shot({ words, props: ["campfire"] })]), material(WINTER_CABIN, props))), [], "assigned: the still draws it");
  const lit = { ...WINTER_CABIN, practicalLights: [...WINTER_CABIN.practicalLights, "stone fire pit"], furniture: [...WINTER_CABIN.furniture] };
  assert.deepEqual(rows(filmShotRenderFindings(proposal([shot({ words })]), material(lit))), [], "a fire among the place's own lights");
  assert.deepEqual(rows(filmShotRenderFindings(proposal([shot({ words: "Firelight fills the room.", props: ["campfire"] })]), material(WINTER_CABIN, props))), [["shots[0].visual.words", "room", "block"]]);
});

test("each word is read whole and as grammar: someone going indoors, a room, a fire", () => {
  const flagged = [
    ["The firelight flickers across the room's edges.", "firelight"],
    ["She waits in the centre of the room.", "room"],
    ["She crosses to the cabin's main room.", "room"],
    ["The rooms glow behind the glass.", "rooms"],
    ["The warm interior waits beyond the door.", "interior"],
    ["She heads indoors.", "indoors"],
    ["A kettle sits on the kitchen stove.", "kitchen"],
    ["She warms her hands at the hearth.", "hearth"],
    ["Two fireplaces glow.", "fireplaces"],
    ["A bonfire crackles on the snow.", "bonfire"],
    ["Campfires dot the far shore.", "Campfires"],
    ["Embers drift upward.", "Embers"],
    ["The firelit snow glows.", "firelit"],
    ["A soft fire-light warms the steps.", "fire-light"],
    ["Flames rise behind her.", "Flames"],
    ["She stands inside the old timber cabin.", "stands inside the old timber cabin"],
    ["She waits quietly inside as the snow falls.", "waits quietly inside"],
    ["She sat inside the hut.", "sat inside the hut"],
    ["She lingers just inside, by the window.", "lingers just inside"],
    ["She remains inside the cottage.", "remains inside the cottage"],
  ];
  for (const [text, word] of flagged) assert.equal(insideOutWordIn(text), word, text);
  const clear = [
    "A roomy porch wraps the bedroom wing and the storeroom.",
    "Mushrooms crowd the stump.",
    "Grey hearthstones line the path past the interiority of the woods.",
    "Stacked firewood leans by the timber steps as fireflies rise.",
    "Fire-red maples line the path.",
    "The frame leaves room above her head, with room to breathe.",
    "She stays inside the frame as the light shifts.",
    "A lantern hangs by the door, a light burning inside it.",
    "She waits inside the stone circle.",
    "Warm light spills from inside the cabin onto the snow.",
    "Light glows inside the cabin.",
    "The wind turns her scarf inside out.",
    "A lit window casts a steady, warm glow onto the snow.",
    "A single flame flickers in the lantern.",
    "She walks up the two sturdy timber steps to the heavy wooden door, turns the handle, and pushes it inward.",
    "She stands at the heavy wooden door, hands in her coat pockets.",
    /* Going in is not read (takes 3-6: each such shot stayed outdoors or went through the door). */
    "She steps inside.",
    "She steps slowly back inside as the door closes.",
    "She turns at the path and walks toward the door, stepping inside.",
    "She pushes the cabin door open and steps inside the timber cabin.",
    "The woman steps through the cabin door and disappears inside.",
    "She moves fully inside the cabin.",
    /* Nor is a light's "is inside": it is the light's place, not hers. */
    "The amber glow is inside the cabin.",
  ];
  for (const text of clear) assert.equal(insideOutWordIn(text), null, text);
});

test("the place's own names are its own vocabulary, masked before the words are read", () => {
  assert.equal(insideOutWordIn("She walks past the kitchen garden toward the gate."), "kitchen");
  assert.equal(insideOutWordIn("She walks past the kitchen garden toward the gate.", ["kitchen garden"]), null);
  assert.equal(insideOutWordIn("She kneels by the stone fire pit as firelight plays on the snow.", ["stone fire pit"]), null, "and a fire among them lets firelight stand");
  assert.equal(insideOutWordIn("She kneels by the stone fire pit in the kitchen.", ["stone fire pit"]), "kitchen");
  /* Take 6 (2026-11-21): "timber cabin" was its snowy place's furniture, and standing inside it is still indoors. */
  assert.equal(insideOutWordIn("She stands inside the timber cabin, the warm light of the glowing window spilling across the floor.", ["timber cabin", "glowing window"]), "stands inside the timber cabin");
});

test("the Lab's Word check marks the same words where the place is outdoors, and says it did not run where it is not", () => {
  const still = SHOT_39.visual.words, clip = SHOT_40.visual.motion.envStems[0];
  const outdoors = { setting: "exterior", shows: WINTER_CABIN.furniture };
  const at = (report) => report.spans.filter((span) => span.code === "INSIDE-OUT");
  const stillSpans = at(labWordRisks(still, { kind: "still", place: outdoors }));
  assert.deepEqual(stillSpans.map((span) => span.text), ["interior"]);
  assert.equal(stillSpans[0].start, still.indexOf("interior"));
  assert.equal(stillSpans[0].severity, FILM_SHOT_WORD_RULES["INSIDE-OUT"].severity);
  assert.equal(stillSpans[0].reason, FILM_SHOT_WORD_RULES["INSIDE-OUT"].reason);
  assert.equal(stillSpans[0].measuredRef, FILM_SHOT_WORD_RULES["INSIDE-OUT"].measuredRef);
  assert.equal(stillSpans[0].source, "film-shot-render-checks");
  assert.deepEqual(at(labWordRisks(clip, { kind: "motion", place: outdoors })).map((span) => span.text), ["Firelight", "room"], "every place in the sentence, as the first-match checks are walked");
  assert.deepEqual(at(labWordRisks(SHOT_39.visual.motion.subject, { kind: "motion", place: outdoors })), [], "going in is not read");
  assert.deepEqual(at(labWordRisks(SHOT_38.visual.motion.subject, { kind: "motion", place: outdoors })), []);
  const t6 = { setting: "exterior", shows: T6_SNOWY_CABIN.furniture };
  assert.deepEqual(at(labWordRisks(T6_SHOT_32.visual.words, { kind: "still", place: t6 })).map((span) => span.text), ["stands inside the timber cabin"]);
  assert.deepEqual(at(labWordRisks(T6_SHOT_31.visual.motion.subject, { kind: "motion", place: t6 })), []);
  assert.deepEqual(at(labWordRisks(clip, { kind: "motion", place: { ...outdoors, shows: [...outdoors.shows, "small campfire"] } })).map((span) => span.text), ["room"], "a fire the picture shows");

  for (const place of [null, { setting: "interior", shows: WINTER_CABIN.furniture }, { shows: WINTER_CABIN.furniture }]) {
    const report = labWordRisks(clip, { kind: "motion", place });
    assert.deepEqual(at(report), [], JSON.stringify(place));
    assert.ok(report.notRun.some((entry) => entry.code === "INSIDE-OUT"), "it says it did not run");
    assert.doesNotMatch(report.ran.join("\n"), /INSIDE-OUT/);
  }
  assert.match(labWordRisks(clip, { kind: "motion", place: outdoors }).ran.join("\n"), /INSIDE-OUT/);

  assert.deepEqual(parseWordCheckRequest({ text: clip, kind: "motion", place: { setting: "exterior" } }).options.place, { shows: [], lacks: [], someoneInFrame: false, setting: "exterior" });
  assert.throws(() => parseWordCheckRequest({ text: clip, kind: "motion", place: { setting: "outside" } }), /interior or exterior/);
});

let restoreFetch = null;
afterEach(() => { restoreFetch?.(); restoreFetch = null; });

test("the Words tab sends the place as outdoors only when the artist ticks it", async () => {
  const posted = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url) !== "/api/word-check" || init.method !== "POST") throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
    const body = JSON.parse(init.body);
    posted.push(body);
    const { text, options } = parseWordCheckRequest(body);
    return Response.json(labWordRisks(text, options));
  };
  restoreFetch = () => { globalThis.fetch = original; };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/words-tab"] });
  try {
    const { LabWordsTab } = await runtime.load("@/components/rnd/lab/words-tab");
    const draw = () => runtime.render(LabWordsTab, {});
    const settle = async () => { draw(); await runtime.flushEffects(); return draw(); };
    let tree = await settle();
    const [box] = renderedNodes(tree, (node) => node.type === "textarea" && node.props.id === "lab-words-text");
    box.props.onChange({ target: { value: SHOT_39.visual.words } });
    tree = await settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await settle();
    assert.deepEqual(posted.at(-1), { text: SHOT_39.visual.words, kind: "still" }, "nothing said, nothing sent");
    const [label] = renderedNodes(tree, (node) => node.type === "label" && renderedText(node).includes("This place is outdoors"));
    assert.ok(label, "the outdoors control");
    const [outdoors] = renderedNodes(label, (node) => node.type === "input" && node.props.type === "checkbox");
    assert.equal(outdoors.props.checked, false, "unticked until the artist says so");
    outdoors.props.onChange({ target: { checked: true } });
    tree = await settle();
    await clickRendered(renderedButton(tree, "Check the words"));
    tree = await settle();
    assert.deepEqual(posted.at(-1), { text: SHOT_39.visual.words, kind: "still", place: { shows: [], lacks: [], someoneInFrame: false, setting: "exterior" } });
    assert.ok(renderedNodes(tree, (node) => node.type === "mark").some((mark) => mark.props["data-word-risk"].split(" ").includes("INSIDE-OUT")), "the word is marked");
  } finally {
    runtime.dispose();
  }
});
