/**
 * THE CASTING ROOM (#130): the Director proposes people and places under the
 * locked look. Held: people are bounded by the cast policy (a nobody piece
 * gets none), places are capped, library names and duplicates are dropped, a
 * thin card is refused; the designer retries once; the store replaces the
 * proposed set and keeps every card already made official.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "casting-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const C = await import("@/lib/projects/casting-concepts");
const store = await import("@/lib/projects/store");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const person = (name) => ({
  name, role: `${name} is the consciousness the piece is about, hidden at first and held whole by the end.`,
  description: "Late twenties, slight build, close-cropped dark hair, a long charcoal coat over a plain shirt, thin pale scars of light along the hands and neck; stands very still with the shoulders drawn in, and opens the hands slowly when the light reaches them.",
  picture: "A medium portrait inside the black hall of glass, the figure standing among hanging panels, one hand half raised toward the nearest, lit only by the panel's internal glow.",
});
const place = (name) => ({
  name, role: `${name} holds the movements where the shield forms and tightens.`,
  description: "A vast hall of translucent black glass membranes, each the height of a building, overlapping and folding inward like encrypted shields; fine lines of unreadable data on every surface, a pale point of light far down the axis, dust drifting in slow spirals.",
  picture: "An establishing view down the axis of the hall, panels receding to a single pale point of light, empty of people, dust drifting through the beams.",
});
const RAW = { people: [person("Zero"), person("Bandwidth"), person("A third")], places: [place("The hall"), place("The archive"), place("The archive"), place("The void"), place("The shore"), place("One too many")], thinking: "Two people, four places." };

test("people are bounded by the cast policy, places are capped, and duplicates fold", () => {
  const none = C.parseCastingProposal(RAW, { castLimit: 0 });
  assert.equal(none.people.length, 0, "a nobody piece proposes no person");
  assert.deepEqual(none.places.map((p) => p.name), ["The hall", "The archive", "The void", "The shore"], "four places at most, the duplicate folded");
  assert.equal(C.parseCastingProposal(RAW, { castLimit: 1 }).people.length, 1);
  const two = C.parseCastingProposal(RAW, { castLimit: 2 });
  assert.deepEqual(two.people.map((p) => p.name), ["Zero", "Bandwidth"]);
  assert.equal(two.people[0].kind, "character");
  assert.equal(two.places[0].kind, "place");
  assert.equal(two.thinking, "Two people, four places.");
});

test("a library name is not proposed again, and missing card text is refused", () => {
  const kept = C.parseCastingProposal(RAW, { castLimit: 2, existingNames: ["zero", "The Hall"] });
  assert.deepEqual(kept.people.map((p) => p.name), ["Bandwidth", "A third"], "Zero is in the library; the next name fills the slot");
  assert.deepEqual(kept.places.map((p) => p.name), ["The archive", "The void", "The shore", "One too many"]);
  const thin = C.parseCastingProposal({ people: [{ ...person("Thin"), description: "" }], places: [{ ...place("Thin place"), picture: "" }] }, { castLimit: 2 });
  assert.equal(thin.people.length, 0, "missing description refuses");
  assert.equal(thin.places.length, 0, "missing picture refuses");
  assert.deepEqual(C.parseCastingProposal("nope", { castLimit: 2 }), { people: [], places: [], library: [], thinking: "", dropped: [{ what: "the answer", reason: "not an object" }] });
  assert.deepEqual(kept.library, [{ kind: "character", name: "Zero" }, { kind: "place", name: "The hall" }], "a library name is kept for the route to cast, not designed again");
  /* EVERY DROP SAYS WHY: the record reads it. */
  const why = C.parseCastingProposal(RAW, { castLimit: 1, existingNames: ["Zero"] }).dropped;
  assert.deepEqual(why.map((d) => d.what), ["character Zero", "character A third", "place The archive", "place One too many"]);
  assert.match(why[0].reason, /already in the library/);
  assert.match(why[1].reason, /past the limit of 1/);
  assert.match(why[2].reason, /proposed twice|already in the library/);
  assert.match(why[3].reason, /past the limit of 4/);
  assert.match(C.parseCastingProposal(RAW, { castLimit: 0 }).dropped[0].reason, /nobody appears/);
});

const REVISED_DESCRIPTION = "Late twenties, wiry, hair shaved to the scalp, a long charcoal coat over a plain shirt, thin pale scars of light along the hands and neck; stands very still with the shoulders drawn in, and opens both hands slowly when the light reaches them, the fingers spread.";

test("the designer asks under the look, retries once, then the critic reads the draft and its revision stands", async () => {
  const seen = [];
  const piece = { name: "Held", castPolicy: "single", targetSeconds: 192 };
  const result = await C.designCastingConcepts({
    words: "the treatment", card: "THE TREATMENT CARD\nLogline: L", piece, castPolicy: "single", look: "a black hall of glass",
    existingCharacters: ["Zero"], existingLocations: [],
    chat: async (messages) => {
      seen.push(messages);
      if (seen.length === 1) return "{}";
      if (/CRITIC of the casting room/.test(messages[0].content)) {
        return JSON.stringify({ ...RAW, people: [{ ...person("Bandwidth"), description: REVISED_DESCRIPTION }], thinking: "The draft named Bandwidth by absence; the hands now do something." });
      }
      return JSON.stringify(RAW);
    },
  });
  assert.equal(seen.length, 3, "one retry of the draft, then one read by the critic");
  assert.deepEqual(result.people.map((p) => p.name), ["Bandwidth"], "one person, and not the one the library holds");
  assert.equal(result.places.length, 4);
  assert.equal(result.people[0].description, REVISED_DESCRIPTION, "the critic's revision is what the board gets");
  assert.equal(result.thinking, "CRITIC: The draft named Bandwidth by absence; the hands now do something.", "the critique is the thinking the artist reads");
  assert.match(seen[0][0].content, /AT MOST 1 person/);
  assert.match(seen[0][0].content, /do not propose them again, the piece casts them: Zero/);
  assert.match(seen[0][0].content, /human, creature, machine or abstract subject uses its own described construction/);
  assert.match(seen[0][0].content, /Preserve the artist's explicit description verbatim/);
  assert.match(seen[0][1].content, /The locked look: a black hall of glass/);
  assert.match(seen[0][1].content, /Logline: L/);
  assert.match(seen[2][0].content, /AT MOST 1 person; do not add anyone/, "the critic holds the same cast limit");
  assert.match(seen[2][0].content, /Preserve the artist's explicit description verbatim/);
  assert.match(seen[2][1].content, /The locked look: a black hall of glass/);
  assert.match(seen[2][1].content, /THE DESIGNER'S PROPOSAL \(their thinking: Two people, four places\.\)/);
  assert.match(seen[2][1].content, /"name":"Bandwidth"/, "the critic reads the draft as parsed, after the policy and the library");
  assert.doesNotMatch(seen[2][1].content, /"name":"Zero"/, "the library's Zero was dropped before the critic saw the draft");
  const nobody = await C.designCastingConcepts({ words: "t", card: "", piece, castPolicy: "none", look: "", existingCharacters: [], existingLocations: [], chat: async (messages) => { assert.match(messages[0].content, /NOBODY APPEARS/); return JSON.stringify(RAW); } });
  assert.equal(nobody.people.length, 0);
  assert.equal(nobody.places.length, 4);
  const none = await C.designCastingConcepts({ words: "t", card: "", piece, castPolicy: "single", look: "", existingCharacters: [], existingLocations: [], chat: async () => { throw new Error("down"); } });
  assert.deepEqual(none.people, []); assert.deepEqual(none.places, []);
  assert.deepEqual(none.dropped.map((d) => d.reason), ["down", "down"], "a thrown answer is kept as a drop, once per attempt");
});

test("a thin or thrown critic leaves the draft standing and says so; critic off is one call", async () => {
  const piece = { name: "Held", castPolicy: "single", targetSeconds: 192 };
  const base = { words: "t", card: "", piece, castPolicy: "single", look: "", existingCharacters: [], existingLocations: [] };
  let calls = 0;
  const thin = await C.designCastingConcepts({ ...base, chat: async (messages) => { calls += 1; return /CRITIC of the casting room/.test(messages[0].content) ? JSON.stringify({ people: [], places: [], thinking: "I cut everyone." }) : JSON.stringify(RAW); } });
  assert.equal(calls, 2);
  assert.deepEqual(thin.people.map((p) => p.name), ["Zero"], "the draft stands");
  assert.equal(thin.places.length, 4);
  assert.equal(thin.thinking, "Two people, four places.", "the draft's thinking stays when the critic's read was thin");
  assert.match(thin.dropped.at(-1).reason, /^thin \(0 people, 0 places against the draft's 1 and 4\); the draft stands$/);
  assert.equal(thin.dropped.at(-1).what, "the critic's revision");
  const thrown = await C.designCastingConcepts({ ...base, chat: async (messages) => (/CRITIC of the casting room/.test(messages[0].content) ? Promise.reject(new Error("boom")) : JSON.stringify(RAW)) });
  assert.deepEqual(thrown.people.map((p) => p.name), ["Zero"]);
  assert.equal(thrown.dropped.at(-1).reason, "boom; the draft stands");
  calls = 0;
  const alone = await C.designCastingConcepts({ ...base, critic: false, chat: async () => { calls += 1; return JSON.stringify(RAW); } });
  assert.equal(calls, 1, "critic off: the draft alone");
  assert.equal(alone.people.length, 1);
});

test("the store replaces the proposed set and keeps every card already official", async () => {
  const project = await store.createProject({ name: `Cast ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const first = await store.setStoryboardCasting(project.id, [{ kind: "character", ...person("Zero") }, { kind: "place", ...place("The hall") }], "first reading");
  assert.equal(first.casting.length, 2);
  assert.equal(first.casting[0].status, "proposed");
  assert.equal(first.casting[0].officialId, null);
  assert.equal(first.castingThinking, "first reading");
  /* Pretend the artist made Zero official (the write is the later step's; here the record is set directly on the sandbox store). */
  const db = JSON.parse(await fs.readFile(path.join(dataDir, "db.json"), "utf8"));
  const stored = db.projects.find((p) => p.id === project.id);
  stored.storyboardBoard.casting[0] = { ...stored.storyboardBoard.casting[0], status: "kept", officialId: "char-1" };
  await fs.writeFile(path.join(dataDir, "db.json"), JSON.stringify(db));
  /* A DRAWN PROOF SURVIVES A RE-PROPOSAL BY NAME (2026-09-04): the hall's picture stays on the hall's new card; a card never drawn starts empty. */
  const hallLook = { filmLook: "near-black", tags: "Abstract", world: "a void" };
  const drawnHall = await store.ensureStoryboardCastingProof(project.id, first.casting[1].id, hallLook);
  assert.equal(drawnHall.outcome, "created");
  const second = await store.setStoryboardCasting(project.id, [{ kind: "character", ...person("Zero") }, { kind: "character", ...person("Bandwidth") }, { kind: "place", ...place("The hall") }, { kind: "place", ...place("The archive") }], "second reading");
  assert.deepEqual(second.casting.map((c) => [c.name, c.officialId]), [["Zero", "char-1"], ["Bandwidth", null], ["The hall", null], ["The archive", null]], "the official Zero survives by name; the proposed places are replaced");
  assert.equal(second.casting.find((c) => c.name === "The hall").proofConceptId, drawnHall.conceptId, "the hall keeps the proof the artist already looked at");
  assert.equal(second.casting.find((c) => c.name === "The hall").id !== first.casting[1].id, true, "on a fresh card");
  assert.equal(second.casting.find((c) => c.name === "The archive").proofConceptId, null, "a place never drawn starts without one");
  assert.equal(second.casting.find((c) => c.name === "Bandwidth").proofConceptId, null);
  assert.equal(second.castingThinking, "second reading");
});

test("a card's proof is one concept with a role, linked once, re-seeded on request, and never among the worlds (#130)", async () => {
  const project = await store.createProject({ name: `Proof ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  const look = { filmLook: "near-black digital darkness, warm signal threads", tags: "Abstract Digital, Memory Archive", world: "a vast digital darkness" };
  const set = await store.setStoryboardCasting(project.id, [{ kind: "place", ...place("The hall") }, { kind: "character", ...person("Zero") }], "");
  const [hall, zero] = set.casting;
  const first = await store.ensureStoryboardCastingProof(project.id, hall.id, look);
  assert.equal(first.outcome, "created");
  const proof = first.board.concepts.find((c) => c.id === first.conceptId);
  assert.equal(proof.role, "place");
  assert.equal(proof.castingCardId, hall.id);
  assert.equal(proof.title, "The hall");
  assert.equal(proof.tags.join(", "), "Abstract Digital, Memory Archive", "selected tags do not acquire a house composition");
  assert.match(proof.design, /^An establishing view down the axis/, "the card's picture prompt leads the design");
  assert.deepEqual(proof.style, [look.filmLook]);
  assert.equal(first.board.casting.find((c) => c.id === hall.id).proofConceptId, proof.id, "the card points at its proof");
  const again = await store.ensureStoryboardCastingProof(project.id, hall.id, look);
  assert.equal(again.outcome, "reseeded");
  assert.equal(again.conceptId, proof.id, "the same concept, drawn afresh");
  const reseeded = again.board.concepts.find((c) => c.id === proof.id);
  assert.notEqual(reseeded.seed, proof.seed, "a new seed, so the snapshot cannot collide with the old picture");
  assert.equal(again.board.concepts.length, 1, "still one concept for the card");
  const personProof = await store.ensureStoryboardCastingProof(project.id, zero.id, look);
  const zp = personProof.board.concepts.find((c) => c.id === personProof.conceptId);
  assert.equal(zp.role, "character");
  assert.deepEqual(zp.tags, proof.tags);
  assert.equal(zp.design, `${person("Zero").picture}\n${person("Zero").description}`);
  assert.deepEqual(zp.style, [look.filmLook]);
  assert.equal(await store.ensureStoryboardCastingProof(project.id, "missing", look), null);

  /* The worlds are replaced as a set; the proofs on the same list stay. */
  const worlds = await store.setStoryboardConcepts(project.id, [{ title: "World A", tags: ["a"], target: ["b"], design: "d", style: ["s"], thinking: "", angle: "faithful", words: "w" }]);
  assert.deepEqual(worlds.concepts.map((c) => [c.title, c.role ?? "world"]).sort(), [["The hall", "place"], ["World A", "world"], ["Zero", "character"]].sort(), "one world replaced, two proofs kept");
  const worldsAgain = await store.setStoryboardConcepts(project.id, [{ title: "World B", tags: ["a"], target: ["b"], design: "d", style: ["s"], thinking: "", angle: "faithful", words: "w" }]);
  assert.deepEqual(worldsAgain.concepts.filter((c) => (c.role ?? "world") === "world").map((c) => c.title), ["World B"]);
  assert.equal(worldsAgain.concepts.length, 3);
});
