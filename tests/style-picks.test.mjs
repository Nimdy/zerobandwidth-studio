/**
 * STYLE PICKS (#118): the Director chooses a spread of library styles for a
 * piece. Held: only styles and artists are offered (never a shot framing),
 * the brain's ids are honoured in order and unknown ones dropped, and a brain
 * that cannot answer yields pictured entries said as NOT a match.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { pickStylesForConcept, styleEntriesForPicking, styleEntriesByWords } = await import("@/lib/projects/style-picks");

const entry = (id, kind, o = {}) => ({
  id, name: id.toUpperCase(), kind, tags: o.tags ?? ["Tag"], styleTags: o.styleTags ?? [], note: o.note ?? "",
  proof: o.proof === false ? null : { shipped: `style-proofs/${id}.jpg` }, behaviour: "look", proofPrompt: null, proofSeed: null,
  previews: [], previewRunId: null, previewError: null, builtin: true, createdAt: "", updatedAt: "",
});
const LIBRARY = [
  entry("cel", "style"), entry("gouache", "style"), entry("neon", "style"), entry("stop", "style", { proof: false }),
  entry("wide", "shot"), entry("fauvist", "artist"), entry("bare", "style", { tags: [], styleTags: [] }),
];

test("only styles and artists with tags are offered; a shot framing and a tagless entry are not", () => {
  assert.deepEqual(styleEntriesForPicking(LIBRARY).map((e) => e.id), ["cel", "gouache", "neon", "stop", "fauvist"]);
});

test("the brain's ids come back as picks in its order, unknown ids dropped, and the pool is what it was shown", async () => {
  let shown = null;
  const result = await pickStylesForConcept({
    concept: "a hand-drawn piece",
    entries: LIBRARY,
    chat: async (messages) => {
      shown = messages[1].content;
      return JSON.stringify({ ids: ["gouache", "nope", "cel", "fauvist"] });
    },
  });
  assert.equal(result.matched, true);
  assert.equal(result.source, "brain");
  assert.deepEqual(result.picks.map((p) => p.id), ["gouache", "cel", "fauvist"]);
  assert.match(shown, /- cel \(style\)/, "the brain is shown the pool with each entry's kind");
  assert.doesNotMatch(shown, /- wide/, "a shot framing is never in the pool");
  assert.deepEqual(result.picks[0].proof, { shipped: "style-proofs/gouache.jpg" }, "the card carries the library's picture");
});

test("too few valid ids, or a brain that throws, falls back to pictured entries and says it was not a match", async () => {
  const short = await pickStylesForConcept({ concept: "x", entries: LIBRARY, chat: async () => JSON.stringify({ ids: ["cel"] }) });
  assert.equal(short.matched, false);
  assert.equal(short.source, "fallback");
  assert.deepEqual(short.picks.map((p) => p.id), ["cel", "gouache", "neon"], "the first three WITH a picture");
  const thrown = await pickStylesForConcept({ concept: "x", entries: LIBRARY, count: 2, chat: async () => { throw new Error("brain down"); } });
  assert.equal(thrown.matched, false);
  assert.deepEqual(thrown.picks.map((p) => p.id), ["cel", "gouache"]);
  const empty = await pickStylesForConcept({ concept: "x", entries: [entry("wide", "shot")], chat: async () => "" });
  assert.deepEqual(empty.picks, []);
});

test("a chooser that says none of the saved looks suits the piece is not a match, so the Director designs instead", async () => {
  const declined = await pickStylesForConcept({ concept: "two signals wake in a void", entries: LIBRARY, chat: async () => JSON.stringify({ ids: [] }) });
  assert.equal(declined.matched, false);
  assert.equal(declined.source, "fallback");
});

test("words that name a style match the library's tags directly, and the brain is not asked", async () => {
  const library = [
    entry("cel", "style", { tags: ["Cel Animation", "Anime", "Hand-Drawn"] }),
    entry("classic", "style", { tags: ["Traditional 2D Animation", "Hand-Inked Cel"] }),
    entry("dual", "style", { tags: ["Cel Animation", "Glow Cel"], styleTags: ["clean linework over luminous fill"] }),
    entry("neon", "style", { tags: ["Cyberpunk", "Neon Noir"] }),
    entry("gouache", "style", { tags: ["Gouache Painting"] }),
  ];
  assert.deepEqual(styleEntriesByWords("90s vintage anime", library, 3).map((e) => e.id), ["cel"], "anime is a tag on one entry; vintage and 90s hit nothing");
  assert.deepEqual(styleEntriesByWords("cel animation", library, 3).map((e) => e.id), ["cel", "dual"], "whole phrases: the two entries tagged Cel Animation, the name-and-tag one first; 'Hand-Inked Cel' is not that phrase");
  let asked = false;
  const picks = await pickStylesForConcept({ concept: "cel animation", entries: library, count: 2, chat: async () => { asked = true; return ""; } });
  assert.equal(asked, false, "enough entries answered the words, so the brain was not asked");
  assert.deepEqual(picks.picks.map((p) => p.id), ["cel", "dual"]);
  assert.equal(picks.matched, true);
  assert.equal(picks.source, "words", "the library literally has what was typed");
  let askedForBrief = false;
  await pickStylesForConcept({ concept: "two signals awaken in a dark field", entries: library, chat: async () => { askedForBrief = true; return JSON.stringify({ ids: ["neon", "cel", "gouache"] }); } });
  assert.equal(askedForBrief, true, "a brief names no tag, so the brain chooses");
});
