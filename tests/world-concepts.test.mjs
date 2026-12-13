/**
 * WORLD CONCEPTS (#118): the Director's creative thinking, three angles,
 * four blocks each, never a library entry. Held: the parse refuses a thin
 * answer, the three angles are the three calls, duplicates and thrown
 * answers are dropped, and the blocks compose the way the image lane reads.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { cutAtSentence, designWorldConcepts, parseWorldConcept, worldConceptBlocks, worldConceptStyleContract } = await import("@/lib/projects/world-concepts");
const { emptyStoryboardStyleContract, storyboardStyleContractKeyframeLanguage, STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS } = await import("@/lib/projects/storyboard-style-contract");
const { composeStoryboardSketchPrompt } = await import("@/lib/projects/storyboard-board-types");
const { STORYBOARD_STYLE_DIRECTIONS, worldConceptMessages } = await import("@/lib/brain/prompts");

const WORLD = {
  thinking: "A city that grew from an optimiser's output: nothing decorative, everything load-bearing, and light only where machines need it.",
  title: "Machine Megacity at Sunset",
  tags: ["Futuristic Megacity", "AI Civilization", "Robotic Infrastructure", "Sunset", "Aerial City View"],
  target: ["vast high-tech city", "towering skyscrapers", "autonomous transit", "construction robots", "drones", "holographic systems"],
  design: "A massive futuristic world entirely designed and operated by AI and robots. Needle-like glass and metal towers rise across an enormous layered city while autonomous trains move along elevated tracks and hundreds of drones travel between buildings. Robotic construction systems continuously expand the city under a warm sunset.",
  style: ["ultra-wide establishing view from a high elevated vantage", "enormous sense of scale", "warm golden sunset mixed with cool blue technology lighting", "level horizon, no camera tilt"],
};

test("a concept parses into four blocks with its thinking and angle, and missing required text is refused", () => {
  const concept = parseWorldConcept(WORLD, "faithful");
  assert.equal(concept.title, "Machine Megacity at Sunset");
  assert.deepEqual(concept.tags, WORLD.tags);
  assert.deepEqual(concept.target, WORLD.target);
  assert.equal(concept.angle, "faithful");
  assert.match(concept.thinking, /optimiser/);
  assert.equal(parseWorldConcept({ ...WORLD, design: "" }, "x"), null, "missing design is invalid");
  assert.equal(parseWorldConcept({ ...WORLD, tags: [] }, "x"), null, "no tags, no picture kind");
  assert.equal(parseWorldConcept({ ...WORLD, title: "" }, "x"), null);
  assert.equal(parseWorldConcept("nope", "x"), null);
  const commaForm = parseWorldConcept({ ...WORLD, tags: "Megacity, Sunset, Aerial", style: "wide vantage, level horizon" }, "x");
  assert.deepEqual(commaForm.tags, ["Megacity", "Sunset", "Aerial"], "a comma string is a list too");
  assert.equal(worldConceptBlocks(concept).split("\n")[0], `[Tags]: ${WORLD.tags.join(", ")}`);
  assert.match(worldConceptBlocks(concept), /\n\[Target\]: .*\n\[Design\]: .*\n\[Style\]: /);
});

test("three angles, three drafts, each read by the critic; a duplicate title and a thrown answer are dropped; empty words design nothing", async () => {
  const asked = [];
  const critiqued = [];
  const concepts = await designWorldConcepts({
    words: "a high tech world designed by AI and robots",
    piece: { name: "Run-through", songTitle: "Source Before Syntax", mood: "vast", brief: "The story begins before the first world, before language, and before Zero or Bandwidth fully understand that they exist.", castPolicy: "none", targetSeconds: 180 },
    chat: async (messages) => {
      if (/CRITIC of the art department/.test(messages[0].content)) {
        critiqued.push(messages);
        const draft = JSON.parse(messages[1].content.slice(messages[1].content.indexOf("{")));
        return JSON.stringify({ ...draft, design: `${draft.design} Revised by the critic.`, thinking: "kept the towers, added the rain" });
      }
      asked.push(messages[1].content);
      const angle = messages[1].content.match(/YOUR ANGLE for this concept: (.*)$/m)[1];
      if (angle.startsWith("push")) return JSON.stringify({ ...WORLD, title: "Monolith Foundry" });
      if (angle.startsWith("get close")) throw new Error("brain down");
      return JSON.stringify(WORLD);
    },
  });
  assert.equal(asked.length, 3);
  assert.equal(critiqued.length, 2, "the two drafts that parsed were each read by the critic; the thrown angle was not");
  assert.match(critiqued[0][0].content, /nobody appears: no person in frame/, "the critic holds the staging the piece asks for");
  assert.match(critiqued[0][1].content, /THE ARTIST'S WORDS: a high tech world/);
  assert.match(critiqued[0][1].content, /THE DESIGNER'S DRAFT, angle "/);
  assert.ok(concepts.every((c) => c.design.endsWith("Revised by the critic.")), "the critic's revision is the world the board gets");
  assert.ok(concepts.every((c) => c.thinking === "CRITIC: kept the towers, added the rain"), "the critique is the thinking the card shows");
  assert.match(asked[0], /THE ARTIST'S WORDS: a high tech world/);
  assert.match(asked[0], /Who is in it: nobody appears/, "the piece rides along, including who is in it");
  assert.doesNotMatch(asked[0], /The story begins/, "the brief stays out: given the story, the brain painted the story instead of the world (measured)");
  assert.match(asked[0], /Mood: vast/, "the piece lends its mood");
  assert.deepEqual(asked.map((a) => a.match(/YOUR ANGLE for this concept: (.*)$/m)[1]), [...STORYBOARD_STYLE_DIRECTIONS].slice(0, 3));
  assert.deepEqual(concepts.map((c) => c.title), ["Machine Megacity at Sunset", "Monolith Foundry"], "the thrown angle is dropped, the two good ones stay");
  const dupes = await designWorldConcepts({ words: "x", piece: { name: "p" }, chat: async () => JSON.stringify(WORLD) });
  assert.equal(dupes.length, 1, "three identical titles are one concept");
  /* A thin or thrown critic leaves the draft standing; critic off is three calls. */
  let calls = 0;
  const thin = await designWorldConcepts({ words: "x", piece: { name: "p" }, angles: ["faithful"], chat: async (messages) => { calls += 1; return /CRITIC/.test(messages[0].content) ? "{}" : JSON.stringify(WORLD); } });
  assert.equal(calls, 2);
  assert.equal(thin[0].design, WORLD.design, "the draft stands when the critic's read is thin");
  assert.match(thin[0].thinking, /optimiser/, "and so does its thinking");
  const thrown = await designWorldConcepts({ words: "x", piece: { name: "p" }, angles: ["faithful"], chat: async (messages) => (/CRITIC/.test(messages[0].content) ? Promise.reject(new Error("boom")) : JSON.stringify(WORLD)) });
  assert.equal(thrown[0].design, WORLD.design);
  calls = 0;
  await designWorldConcepts({ words: "x", piece: { name: "p" }, critic: false, chat: async () => { calls += 1; return JSON.stringify(WORLD); } });
  assert.equal(calls, 3, "critic off: the drafts alone");
  assert.deepEqual(await designWorldConcepts({ words: "  ", piece: { name: "p" }, chat: async () => JSON.stringify(WORLD) }), []);
});

test("no brief of any length rides along; the words are the world", async () => {
  let shown = "";
  await designWorldConcepts({ words: "x", piece: { name: "p", brief: "The story begins before the first world and runs on for many many words about a void and a pulse." }, chat: async (messages) => { shown = messages[1].content; return JSON.stringify(WORLD); } });
  assert.doesNotMatch(shown, /story begins/);
});

test("a used world becomes the board's look, cut at a sentence rather than mid-word, and reaches every sketch and keyframe prompt", () => {
  const longDesign = Array.from({ length: 16 }, (_, i) => `Sentence number ${i + 1} of the design describes a vast machine terrain in some detail.`).join(" ");
  assert.ok(longDesign.length > STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS, "the fixture must run past the cap");
  const concept = parseWorldConcept({ ...WORLD, design: longDesign }, "faithful");
  const contract = worldConceptStyleContract(concept, emptyStoryboardStyleContract());
  assert.ok(contract.world.length <= STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS);
  assert.match(contract.world, /detail\.$/, "the cut falls on a full stop");
  assert.ok(longDesign.startsWith(contract.world), "and keeps the design's own words");
  assert.equal(contract.world, concept.design, "what the card shows is what the board gets: the parse and the contract cut at the same sentence");
  /* A concept STORED before the parse was bounded (or written by hand) reaches the contract raw; the cut must hold there too. */
  const stored = worldConceptStyleContract({ ...WORLD, design: longDesign }, emptyStoryboardStyleContract());
  assert.ok(stored.world.length <= STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS && stored.world.length > 900, "cut at the cap, not at the old 900");
  assert.match(stored.world, /detail\.$/, "a stored over-long design is cut at a full stop too");
  assert.equal(contract.staging, WORLD.target.join(", "));
  assert.equal(contract.filmLook, WORLD.style.join(", "));
  assert.equal(contract.tags, WORLD.tags.join(", "));
  assert.equal(contract.light, "");
  assert.equal(contract.styleTags, "", "the medium clause stays the board's; a world is not a rendering treatment");

  const panel = { id: "p", sketchPrompt: "A single cyan point pulses at center", seed: 1, shotSize: "close" };
  const colour = composeStoryboardSketchPrompt(panel.sketchPrompt, contract, "drawn", panel, "luminous-line", "");
  assert.ok(colour.startsWith("A single cyan point pulses at center."), "the panel's own beat leads");
  assert.ok(colour.includes(contract.world), "the world's design is in the sketch prompt");
  assert.ok(colour.includes(contract.staging), "and its staging");
  assert.ok(colour.includes(contract.filmLook), "and, on a colour medium, its palette");
  const graphite = composeStoryboardSketchPrompt(panel.sketchPrompt, contract, "drawn", panel, "graphite", "");
  assert.ok(graphite.includes(contract.world) && graphite.includes(contract.staging));
  assert.ok(!graphite.includes(contract.filmLook), "graphite withholds the palette, measured: a monochrome clause does not survive colour language");
  const keyframe = storyboardStyleContractKeyframeLanguage(contract);
  for (const part of [contract.world, contract.staging, contract.filmLook, contract.tags]) {
    assert.ok(keyframe.includes(part), `the keyframe language carries ${part.slice(0, 30)}`);
  }
});

test("cutAtSentence: whole under the cap; else the last full stop; else the last space; else the hard cut", () => {
  assert.equal(cutAtSentence("short.", 10), "short.");
  assert.equal(cutAtSentence("One two. Three four. Five six seven eight.", 22), "One two. Three four.");
  assert.equal(cutAtSentence("no stops here at all in this text", 12), "no stops");
  assert.equal(cutAtSentence("supercalifragilistic", 5), "super");
});

test("a treatment card in front of the designer makes its palette the palette (#130, step 1)", async () => {
  const seen = [];
  await designWorldConcepts({
    words: "the treatment's visual language",
    piece: { name: "Held" },
    card: "THE TREATMENT CARD\nPalette, with what each colour is for:\n  #e9d8a6 -- the light that arrives",
    chat: async (messages) => { seen.push(messages); return JSON.stringify(WORLD); },
  });
  assert.equal(seen.length, 2 * STORYBOARD_STYLE_DIRECTIONS.length, "a draft and a critic's read per angle");
  for (const messages of seen) {
    assert.match(messages[1].content, /#e9d8a6 -- the light that arrives/, "the card reaches every angle, in both roles");
    if (/CRITIC of the art department/.test(messages[0].content)) assert.match(messages[0].content, /from the card's palette when one is given/);
    else assert.match(messages[1].content, /palette with roles IS this piece's palette/);
  }
  const bare = [];
  await designWorldConcepts({ words: "w", piece: { name: "Held" }, chat: async (messages) => { bare.push(messages); return JSON.stringify(WORLD); } });
  assert.doesNotMatch(bare[0][1].content, /TREATMENT CARD|palette with roles/, "no card, no claim about one");
});

test("three angles that share a title are three worlds when their designs differ; a repeated answer still folds", async () => {
  const designs = [
    "A vast digital archive in near-total void, a single pale flicker at the edge of vision, stuttering into static and revealing fragments of a hand and a half-formed face before the darkness closes again over everything that was seen.",
    "A cathedral of black glass membranes folding inward like encrypted walls, each surface faintly lined with unreadable data, one warm thread of light finding the seams between the panels and widening them with every pulse it makes.",
    "An open orbit of thin transparent panels turning slowly around a fractured centre, every panel holding one memory lit from within, the light rising from all of them at once rather than from any sun or lamp in the scene.",
  ];
  let call = 0;
  const three = await designWorldConcepts({
    words: "the treatment", piece: { name: "Held in the Light" },
    chat: async () => JSON.stringify({ ...WORLD, title: "Held in the Light", design: designs[call++ % 3] }),
  });
  assert.equal(three.length, 3, "one name, three readings: three worlds");
  call = 0;
  const one = await designWorldConcepts({
    words: "the treatment", piece: { name: "Held in the Light" },
    chat: async () => JSON.stringify({ ...WORLD, title: "Held in the Light", design: designs[0] }),
  });
  assert.equal(one.length, 1, "the same world three times is one world");
  const messages = worldConceptMessages({ words: "w", piece: { name: "Held" }, angle: "faithful" });
  assert.match(messages[1].content, /the piece's name is not a title/);
});
