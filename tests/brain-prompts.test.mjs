import assert from "node:assert/strict";
import { assertOrdered, sectionFrom } from "./source-anchors.mjs";
import { describe, it } from "node:test";
import {
  buildProjectPack,
  castingProposalMessages,
  characterDescriptionMessages,
  dpPassMessages,
  extractJson,
  LOOK_DIRECTIONS,
  lookDescriptionMessages,
  PLACE_KINDS,
  placeInWorldMessages,
  rollLookDirections,
  rollPlaceKinds,
  worldLookMessages,
  splitSuggestion,
  storyboardOutlineMessages,
  storyboardPanelsMessages,
  treatmentCardMessages,
} from "../lib/brain/prompts.ts";

describe("extractJson", () => {
  it("parses plain JSON", () => {
    assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  });
  it("parses fenced JSON with chatter around it", () => {
    assert.deepEqual(
      extractJson('Sure!\n```json\n{"description":"x","alternates":["y","z"]}\n```\nHope that helps'),
      { description: "x", alternates: ["y", "z"] },
    );
  });
  it("strips think-tags and grabs the outermost object", () => {
    assert.deepEqual(extractJson('<think>{"nope":1}</think> here {"a":{"b":2}} done'), {
      a: { b: 2 },
    });
  });
  it("throws when there is no JSON", () => {
    assert.throws(() => extractJson("just words"));
  });
});

describe("splitSuggestion", () => {
  it("separates the reply from the SUGGESTION line", () => {
    const { reply, suggestion } = splitSuggestion(
      "Lean into the rust. Make the coat matter.\nSUGGESTION: desert courier, rust-red duster, kind eyes",
    );
    assert.equal(reply, "Lean into the rust. Make the coat matter.");
    assert.equal(suggestion, "desert courier, rust-red duster, kind eyes");
  });
  it("returns null suggestion when the marker is absent", () => {
    assert.deepEqual(splitSuggestion("thinking..."), { reply: "thinking...", suggestion: null });
  });
});

describe("characterDescriptionMessages", () => {
  it("weaves every provided field into the user message and skips blanks", () => {
    const msgs = characterDescriptionMessages({
      name: "Nova",
      fields: { "Hair style": "high ponytail", "Eye color": "hazel", Top: "", Age: "late 20s" },
      current: "old desc",
      note: "more kinetic",
    });
    const user = msgs[1].content;
    for (const s of ["Nova", "high ponytail", "hazel", "late 20s", "old desc", "more kinetic"]) {
      assert.ok(user.includes(s), `missing ${s}`);
    }
    assert.ok(!user.includes("Top:"), "blank fields must be skipped");
    assert.match(msgs[0].content, /JSON/);
  });
});

describe("buildProjectPack", () => {
  const project = {
    name: "Magic Mushrooms",
    kind: "music-video",
    genre: "ambient / techno",
    aspect: "16:9",
    fps: 24,
    targetDurationSeconds: 60,
    audio: { analysis: { durationSeconds: 115, bpm: 122, sections: [{}, {}, {}] } },
    castDescriptors: { c1: { name: "Lead", description: "late 20s athletic woman", image: null } },
    location: { description: "coastal road, dawn" },
    finalCut: { clipCount: 13 },
    finalCutApproved: false,
    shots: [
      {
        index: 1,
        label: "Intro (1/2)",
        sceneNumber: 1,
        method: "motion",
        status: "completed",
        stage: "done",
        durationSeconds: 8,
        audioStart: 0,
        audioEnd: 8,
        prompt: "rain on glass",
      },
      {
        index: 0,
        label: "Cold open",
        method: "lipsync",
        status: "draft",
        stage: null,
        durationSeconds: 4,
        audioStart: null,
        audioEnd: null,
        prompt: "",
      },
    ],
  };
  it("grounds the brain in the project AND in what the app can render", async () => {
    const pack = buildProjectPack(project);
    /*
     * A `SONG: <duration>, <bpm> BPM, <n> sections` line was asserted here. The
     * project song lane was deleted on 2026-08-18, so the pack no longer
     * summarises a track — and must not claim to.
     */
    assert.doesNotMatch(pack, /BPM|SONG:/);
    assert.match(pack, /athletic woman/);
    assert.match(pack, /FINAL CUT: exported \(13 clips, draft\)/);
    assertOrdered(pack, ["Cold open", "Intro (1/2)"], { label: "shots must be index-sorted" });
    assert.match(pack, /\(none\)/, "an empty keyframe prompt must be visible as empty");

    /*
     * THE PACK MUST DESCRIBE THE APP, NOT ONLY THE PROJECT.
     *
     * Asked "what motion engines and clip lanes can this project render on?",
     * the live Director answered "cannot be determined" -- correctly, given its
     * pack, because every one of these facts was in the tree and none was in the
     * context. A model told to ground every claim in its pack cannot answer a
     * question the pack does not cover, and the failure looks like the model
     * being useless rather than the pack being thin.
     */
    assert.match(pack, /ltx25-i2v-two-stage/, "the offered clip lanes must be named");
    assert.match(pack, /upscaled-2x/, "the render budgets must be named");
    assert.match(pack, /conditioned Qwen lane/, "the two keyframe lanes must be named");
    assert.match(pack, /16\.04s/, "the measured take length must be stated");
    // Derived, not transcribed: the lane list is read from the same constant the
    // render path reads, so a de-offered lane cannot linger here as prose.
    const { LTX_OFFERED_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");
    for (const id of LTX_OFFERED_PACKAGE_IDS)
      assert.ok(pack.includes(id), `offered lane ${id} is missing from the pack`);

    // And the deleted lanes must be named as deleted, so the brain does not
    // recommend one back to a producer.
    assert.match(pack, /DELETED, not paused/);
    assert.match(
      pack,
      /REFUSED \(stored lip-sync pin, lane deleted\)/,
      "a stored lipsync shot must read as refused, not as a lane it could use",
    );
  });
  it("caps runaway packs", () => {
    const big = {
      ...project,
      shots: Array.from({ length: 300 }, (_, i) => ({
        ...project.shots[0],
        index: i,
        label: `Shot ${i}`,
      })),
    };
    const pack = buildProjectPack(big);
    assert.ok(pack.length <= 9200, `pack ran to ${pack.length} characters`);
    /*
     * The capability block is appended LAST, so a naive length slice deletes it
     * on exactly the projects dense enough to need it -- and the pack would look
     * fine while the grounding was gone. This asserts the truncation drops SHOTS
     * and says how many, never the capabilities.
     */
    assert.match(pack, /ltx25-i2v-two-stage/, "capabilities must survive truncation");
    assert.match(pack, /DELETED, not paused/, "the deleted-lane warning must survive truncation");
    assert.match(pack, /more shot line\(s\) omitted/, "a shortened list must say it was shortened");
  });
});

describe("the panel writer offers craft advice under the artist's explicit choices", () => {
  const messages = storyboardPanelsMessages({
    concept: "a figure of light hides inside layered glass",
    sharedStyle: "",
    sceneNumber: 1,
    sceneCount: 3,
    panelCount: 2,
    outline: [],
    castNames: [],
    cameraMoveIds: ["static", "push-in", "pull-back"],
    shotSizeIds: ["wide", "medium", "close"],
    minHoldSeconds: 2,
    maxHoldSeconds: 12,
  });
  const system = messages[0].content;
  it("describes timing when motion is intended and preserves stillness", () => {
    assert.match(system, /beginning and end when movement is intended/);
    assert.match(system, /Stillness is also a valid choice/);
    assert.match(system, /present tense/);
  });
  it("keeps subject construction and requested exclusions", () => {
    assert.match(system, /Keep their subject construction/);
    assert.match(system, /do not erase an explicit exclusion/);
  });
  it("permits multiple lights, flat space and the artist's amount of detail", () => {
    assert.match(system, /Multiple light sources and intentionally empty areas are valid/);
    assert.match(system, /sparse, flat or abstract picture/);
    assert.doesNotMatch(system, /ONE LIGHT LOGIC|UNCROWDED/);
  });
  it("gives the motion line room for two sentences", () => {
    assert.match(system, /"motion": string \(8-30 words\)/);
  });
});

describe("the treatment card prompt asks for the four parts, and the writers carry the card only when given", () => {
  it("asks for a logline, exactly four frames as pictures, a timed arc and a palette with roles, in JSON", () => {
    const messages = treatmentCardMessages({
      words: "the treatment text",
      piece: { name: "Held", songTitle: "Held in the Light", castPolicy: "none", targetSeconds: 192 },
      look: "a black hall of glass",
    });
    const system = messages[0].content;
    assert.match(system, /LOGLINE: say what the piece is/);
    assert.match(system, /FOUR KEY FRAMES/);
    assert.match(system, /Preserve explicitly authored colours, lettering, lighting and construction/);
    assert.match(system, /timed across 192 seconds/);
    assert.match(system, /six-digit hex, each with the subject, surface, space or light it belongs to/);
    assert.match(system, /its palette IS the palette/, "a locked look owns the palette");
    assert.match(system, /"frames": \[\{"title": string, "picture": string\}\] \(EXACTLY 4\)/);
    assert.match(messages[1].content, /nobody appears/);
    assert.match(messages[1].content, /The locked look: a black hall of glass/);
    assert.match(messages[1].content, /The treatment:\nthe treatment text/);
    const unlooked = treatmentCardMessages({ words: "t", piece: { name: "x" }, look: "" });
    assert.doesNotMatch(unlooked[0].content, /its palette IS the palette/, "no look, no claim about one");
  });
  it("the outline and the panel writer carry the card text only when it is given", () => {
    const withCard = storyboardOutlineMessages({ concept: "c", sceneCount: 3, card: "THE TREATMENT CARD, which the piece is written from:\nLogline: L" });
    assert.match(withCard[0].content, /follow its emotional arc IN ORDER/);
    assert.match(withCard[1].content, /Concept: c\n\nTHE TREATMENT CARD/);
    const without = storyboardOutlineMessages({ concept: "c", sceneCount: 3 });
    assert.doesNotMatch(without[0].content, /TREATMENT CARD/);
    assert.equal(without[1].content, "Concept: c");
    const base = {
      concept: "c", sharedStyle: "", sceneNumber: 1, sceneCount: 1, panelCount: 1, outline: [], castNames: [],
      cameraMoveIds: ["static"], shotSizeIds: ["wide"], minHoldSeconds: 2, maxHoldSeconds: 12,
    };
    assert.match(storyboardPanelsMessages({ ...base, card: "THE TREATMENT CARD\nLogline: L" })[1].content, /Logline: L\n\nWhen this scene owns one of the key frames/);
    assert.doesNotMatch(storyboardPanelsMessages(base)[1].content, /key frames/);
  });
});

describe("the DP pass prompt confines the DP to motion, camera and destination", () => {
  it("says what may change, carries the craft rules, and asks for exactly N entries", () => {
    const messages = dpPassMessages({
      sceneNumber: 2, sceneCount: 9, sceneSetting: "the archive opens", look: "a black hall of glass",
      panels: [
        { index: 1, beat: "the roof", sketchPrompt: "a wet roof", motion: "", camera: "static", shotSize: "wide", holdSeconds: 4 },
        { index: 2, beat: "the city", sketchPrompt: "the city below", motion: "the cloud lifts", camera: "static", shotSize: "wide", holdSeconds: 6 },
      ],
      cameraMoveIds: ["static", "push-in"], castNames: [], card: "THE TREATMENT CARD\nLogline: L",
    });
    const system = messages[0].content;
    assert.match(system, /reading scene 2 of 9/);
    assert.match(system, /CHANGE THREE THINGS PER PANEL AND NOTHING ELSE: the MOTION line, the CAMERA move, and WHAT THE CAMERA ENDS ON/);
    /*
     * THE DESTINATION, and the prompt must carry the REASON rather than a rule.
     * §8bo measured "ending on what stands above the opening frame" being
     * rendered as a man standing in a hole cut in the ceiling, twice. A DP told
     * only "do not write relations" has no way to know that naming the ceiling
     * is a different KIND of instruction from naming a direction, so the prompt
     * states what the render did.
     */
    assert.match(system, /cameraDestination/);
    assert.match(system, /ONE SHORT NOUN PHRASE/);
    assert.match(system, /DREW A MAN STANDING IN IT/);
    assert.match(system, /what stands above the opening frame/);
    assert.match(system, /"cameraDestination": string/);
    assert.match(system, /never rewrite them/);
    assert.match(system, /SEQUENCE of verbs/);
    assert.match(system, /NO camera words/);
    assert.match(system, /Preserve intentional stillness and repeated camera moves/);
    assert.match(system, /EXACTLY 2 entries/);
    assert.doesNotMatch(system, /Characters that may be named/, "no cast, no cast line");
    const user = messages[1].content;
    assert.match(user, /The world: a black hall of glass/);
    assert.match(user, /This scene: the archive opens/);
    assert.match(user, /Logline: L/);
    assert.match(user, /1\. the roof \| 4s \| wide \| camera static\n   picture: a wet roof\n   motion: \(none\)/);
    assert.match(user, /2\. the city \| 6s/);
  });
});

describe("the casting prompt binds people to the policy and every card to the locked look", () => {
  it("says nobody when the limit is zero, at most N otherwise, and asks for the four fields in JSON", () => {
    const base = { words: "t", card: "", piece: { name: "Held" }, look: "a black hall", existingCharacters: [], existingLocations: ["The hall"] };
    const none = castingProposalMessages({ ...base, castLimit: 0 })[0].content;
    assert.match(none, /NOBODY APPEARS in this piece: propose NO people at all/);
    const two = castingProposalMessages({ ...base, castLimit: 2 })[0].content;
    assert.match(two, /AT MOST 2 people/);
    assert.match(two, /age, build, hair, clothing, distinguishing features/);
    assert.match(two, /artist's requested pose and framing/);
    assert.match(two, /already holds these places; do not propose them again: The hall/);
    assert.doesNotMatch(two, /already holds these people/);
    assert.match(two, /"people":\[\{"name": string, "role": string, "description": string, "picture": string\}\]/);
    assert.match(castingProposalMessages({ ...base, castLimit: 2 })[1].content, /The locked look: a black hall/);
  });
});

/*
 * A LOOK IS WHAT A CHARACTER WEARS (2026-11-12). The owner pressed Suggest on a Look plan with only "Hair color:
 * black" set and got "olive-skinned woman in her mid 30s with black hair" and two rewordings: the prompt sent the base
 * character's identity description and asked to keep the subject's identity. Measured on the live 4B the same day: the
 * old prompt restated the body on both presses; this one gave three different outfits per press.
 */
describe("lookDescriptionMessages", () => {
  it("asks for wardrobe only, sends no identity description, and keeps the artist's fixed fields", () => {
    const msgs = lookDescriptionMessages({ fields: { "Hair color": "black", Top: undefined }, current: "olive-skinned woman in her mid 30s", directions: ["punk and leather", "athletic and sporty", "beach and resort"] });
    const [system, user] = msgs.map((m) => m.content);
    assert.match(system, /WARDROBE LOOK/);
    assert.match(system, /Never describe their body, skin, face, age, ethnicity or build/);
    assert.match(system, /three clearly DIFFERENT outfits/);
    assert.doesNotMatch(user, /Base character/, "the identity description is not sent");
    assert.match(user, /Fixed by the artist, keep exactly:\n- Hair color: black/);
    assert.match(user, /the description is punk and leather; the first alternate is athletic and sporty; the second alternate is beach and resort/);
    assert.match(user, /offer something different from it/);
  });
  it("lets the artist's look name lead the description, and says when nothing is fixed", () => {
    const user = lookDescriptionMessages({ lookName: "Neon streetwear", fields: {}, directions: ["a", "b", "c"] })[1].content;
    assert.match(user, /Look name: "Neon streetwear" \(the description fits this name\)/);
    assert.match(user, /Nothing is fixed: design whole outfits/);
    assert.match(user, /the description follows the look name; the first alternate is b; the second alternate is c/);
  });
  it("rolls three different directions, costumes included", () => {
    const seq = [0, 0, 0];
    let at = 0;
    const directions = rollLookDirections(() => seq[at++]);
    assert.equal(new Set(directions).size, 3, "three different directions even when the roll repeats");
    assert.ok(LOOK_DIRECTIONS.some((entry) => /costume/.test(entry)));
    for (let run = 0; run < 50; run += 1) assert.equal(new Set(rollLookDirections()).size, 3);
  });
});

describe("placeInWorldMessages and worldLookMessages (owner, 2026-11-12: a place should follow its world's style and look)", () => {
  const world = { world: "Matrix Underworld", worldDescription: "neon rain; broken server towers; concrete ruins; monochrome with red and blue highlights" };
  it("asks for one place per rolled kind in the place's own words, the world's words and look named as not to be reused", () => {
    const msgs = placeInWorldMessages({ ...world, worldLook: "wet concrete, red and blue neon", places: [{ name: "Data Vein Corridor", description: "narrow passage, server racks" }], kinds: ["a narrow passage", "a high vantage point", "an interior room"] });
    assert.match(msgs[0].content, /Never reuse the world's own words or its look: they are added to every place automatically/);
    assert.match(msgs[0].content, /No light, colour, weather, mood, camera or rendering words/);
    assert.match(msgs[1].content, /The world's own words \(do not reuse\): neon rain; broken server towers/);
    assert.match(msgs[1].content, /The world's look \(do not reuse\): wet concrete, red and blue neon/);
    assert.match(msgs[1].content, /Kinds: a narrow passage; a high vantage point; an interior room/);
    assert.match(msgs[1].content, /- Data Vein Corridor: narrow passage, server racks/, "existing places are listed so none is repeated");
  });
  it("rolls distinct kinds from the list", () => {
    let seed = 0.37;
    const kinds = rollPlaceKinds(3, () => { seed = (seed * 9301 + 0.49297) % 1; return seed; });
    assert.equal(kinds.length, 3);
    assert.equal(new Set(kinds).size, 3);
    for (const kind of kinds) assert.ok(PLACE_KINDS.includes(kind));
  });
  it("a world's look keeps material, light and mood and leaves rooms, objects and camera out", () => {
    const msgs = worldLookMessages(world);
    assert.match(msgs[0].content, /Leave out every room, building, street, object and layout, every camera angle or view/);
    assert.match(msgs[0].content, /\{"look": string\}/);
    assert.match(msgs[1].content, /neon rain; broken server towers/);
  });
});
