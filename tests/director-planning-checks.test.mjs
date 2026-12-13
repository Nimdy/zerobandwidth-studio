import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lookAnswer, pitchA, pitchB, pitchC } from "./director-planner-stub.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/**
 * THE PURE HALF OF THE DIRECTOR'S FIRST PASSES: the checks a pass's answer is
 * held to, each against the slip it exists for (the design review's pitch
 * probe, 2026-09-24: wardrobe written by the brain, water droplets on a dry
 * world, a hand on a valve, one material in all three pitches, a shared
 * template sentence), the named colours, the cast rule, the exemplars (each a
 * valid answer to its own schema), the paged read, the JSON reader and the
 * recorded cast form.
 */

const { lintPlanningProse, lintEventWords, planningFindingAsksRetake, planningRetakeLines } = await import("@/lib/projects/planning/planning-findings");
const { namedColour, namedColourNames } = await import("@/lib/projects/planning/named-colours");
const look = await import("@/lib/projects/planning/look-types");
const notes = await import("@/lib/projects/planning/song-notes-types");
const types = await import("@/lib/projects/planning/director-types");
const exemplar = await import("@/lib/projects/planning/prompts/exemplar");
const { extractPlannerJson } = await import("@/lib/projects/planning/stage-kit");
const { songNotesPages, splitWords } = await import("@/lib/projects/planning/stages/song-notes");
const { presenceWardrobeError } = await import("@/lib/projects/planning/stages/design-presence");
const leak = await import("@/lib/projects/planning/leak-check");
const { parseCharacterCastForm } = await import("@/lib/projects/character-cast-form");
const { describeMissingPlanningInputs } = await import("@/lib/projects/planning/sources");

const codes = (findings) => findings.map((finding) => finding.code);
const field = (text, renderBound = true) => [{ path: "f", text, renderBound }];

/* ------------------------------------------------------------ the slips */

test("the prose checks catch each slip the measured 35B made, in its own field, at the Director's severity", () => {
  assert.deepEqual(codes(lintPlanningProse(field("The woman walks barefoot across a cracked stone terrace."))), ["WARDROBE"]);
  assert.deepEqual(codes(lintPlanningProse(field("Her black leather boots ring on the gantry."))), ["WARDROBE"]);
  assert.deepEqual(codes(lintPlanningProse(field("Currents whip spores and water droplets into slow orbits."))), ["S7"]);
  assert.deepEqual(codes(lintPlanningProse(field("He leans against a turning brass valve as the gears spin."))), ["HANDS"]);
  assert.deepEqual(codes(lintPlanningProse(field("Cold light: a single beam across the hall."))), ["COLON"]);
  assert.deepEqual(codes(lintPlanningProse(field("The hall at dusk, and no people in it."))), ["NEG"]);
  assert.deepEqual(codes(lintPlanningProse(field("Kodak stock, 8k, a warm dusk over the kilns."))), ["W3"]);
  assert.ok(codes(lintPlanningProse(field("A warm amber key on her face."))).includes("W2"), "the board's jargon rule, composed");
  assert.ok(codes(lintPlanningProse(field("A motel sign glowing over the road."))).includes("W1"), "the board's lettering rule, composed");
  assert.ok(codes(lintPlanningProse(field("Wren waits by the kiln."), { names: ["Wren"] })).includes("W22"), "a name in render text");
  assert.equal(lintPlanningProse(field("A potter's yard of beehive kilns beside a reed marsh.")).length, 0, "clean words raise nothing");
  const gate = lintPlanningProse(field("He leans against the rail."))[0];
  assert.equal(gate.severity, "gate");
  assert.equal(lintPlanningProse(field("He leans against the rail.", false))[0].severity, "report", "a field nobody draws is reported, never retaken over");
  /* Options: a place has nobody and no framing; wet words are for wet places. */
  assert.deepEqual(codes(lintPlanningProse(field("A man stands in a wide shot of the yard."), { noPeople: true, noFraming: true })), ["PERSON", "S8"]);
  assert.deepEqual(codes(lintPlanningProse(field("Droplets bead on the pond reeds."), { surfaceWordsAllowed: true })), []);
});

test("a finding asks for a retake by severity; a 'once' finding for one retake per pass; a leak's retake note carries no other piece", () => {
  const gate = { code: "X", severity: "gate", path: "p", message: "m" };
  const report = { code: "X", severity: "report", path: "p", message: "m" };
  const once = { code: "D", severity: "gate", path: "p", message: "m", retake: "once" };
  assert.equal(planningFindingAsksRetake(gate, true), true);
  assert.equal(planningFindingAsksRetake(report, false), false);
  assert.equal(planningFindingAsksRetake(once, false), true);
  assert.equal(planningFindingAsksRetake(once, true), false);
  const index = leak.leakIndex([{ label: "project \"Other\" (12345678) design.place:x", kind: "project", texts: ["granite quarry terraces under humming winches and dust"] }]);
  const found = leak.leakFindings([{ path: "paragraph", text: "The granite quarry terraces under humming winches and dust at noon." }], index);
  assert.equal(found.length, 1);
  assert.match(found[0].source, /Other/);
  const lines = planningRetakeLines(found, false);
  assert.doesNotMatch(lines.join("\n"), /granite|Other/, "the retake never quotes or names the other piece");
});

/* ----------------------------------------------------------- colours, cast */

test("colours are chosen by name and the hex comes from code; a hex the brain writes is refused", () => {
  assert.deepEqual(namedColour("  Burnt   Sienna "), { name: "burnt sienna", hex: "#9A4A2C" });
  assert.equal(namedColour("#9A4A2C"), null);
  assert.ok(namedColourNames().length >= 90);
  const withHex = lookAnswer();
  withHex.pitches[0].palette[0].hex = "#123456";
  assert.match(look.parseLookV1(withHex).error, /looked up by code/);
  const unknown = lookAnswer();
  unknown.pitches[0].palette[0].name = "moonbeam";
  assert.match(look.parseLookV1(unknown).error, /not a colour in the named vocabulary/);
  const parsed = look.parseLookV1(lookAnswer());
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.value.pitches[0].palette[0].hex, "#4A6E8C");
  assert.equal(look.parseLookV1(parsed.value).ok, true, "the stored look, with code's hex, reads back");
});

test("the look's three pitches are read apart: each pitch's first slip is named in one refusal, and inside a pitch the first slip ends its read", () => {
  /* One slip: the refusal is exactly what it was before the pitches were read apart. */
  const one = lookAnswer();
  one.pitches[0].palette[3].name = "pearl white";
  assert.equal(
    look.parseLookV1(one).error,
    "The look: look.pitches[0].palette[3].name \"pearl white\" is not a colour in the named vocabulary (name one of them; a hex is never written).",
  );
  /* Two pitches slip (the Spark's 2026-09-26 answers slipped once each): ONE refusal names both, in pitch order, so one repair can fix both. */
  const two = lookAnswer();
  two.pitches[0].palette[3].name = "pearl white";
  two.pitches[2].keyFrames[0].characterId = "human-id";
  assert.equal(
    look.parseLookV1(two).error,
    "The look: look.pitches[0].palette[3].name \"pearl white\" is not a colour in the named vocabulary (name one of them; a hex is never written);"
      + " and look.pitches[2].keyFrames[0].characterId is not one of this pitch's cast.",
  );
  /*
   * Inside a pitch, reading past a slip would refuse what is right: a cast
   * entry whose form is too long would be dropped, and the key frame that
   * casts her refused as "not one of this pitch's cast". The first slip ends
   * the pitch's read, and only that slip is named.
   */
  const form = lookAnswer();
  form.pitches[0].cast[0].form = "a tall woman in the long cold hour before dawn, standing at the open dome shutter";
  assert.ok(form.pitches[0].cast[0].form.length > 80);
  const error = look.parseLookV1(form).error;
  assert.match(error, /^The look: look\.pitches\[0\]\.cast\[0\]\.form is \d+ characters; the limit is 80\.$/);
  assert.doesNotMatch(error, /keyFrames/, "no false refusal of the key frame that casts the person whose entry slipped");
  /* A well-formed look still reads, and an artist's edit is refused with every pitch's slip at once. */
  assert.equal(look.parseLookV1(lookAnswer()).ok, true);
});

const LIBRARY = {
  characters: [
    { id: "human-id", name: "Wren", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } },
    { id: "wisp-id", name: "Wren Wisp", castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } },
    { id: "blank-id", name: "Blank", castForm: null },
  ],
};

test("cast follows the look: a photographic reference is never cast into a drawn look, a form must match, an unrecorded form cannot be cast", () => {
  const answer = lookAnswer();
  answer.pitches[0].cast = [{ characterId: "human-id", form: "a lady", why: "" }];
  answer.pitches[2].cast = [{ characterId: "wisp-id", form: "x", why: "" }];
  answer.pitches[0].keyFrames[0].characterId = "human-id";
  answer.pitches[2].keyFrames[0].characterId = "wisp-id";
  const clean = look.lookCastFindings(look.parseLookV1(answer).value, LIBRARY);
  assert.deepEqual(clean.findings, []);
  assert.equal(clean.look.pitches[0].cast[0].form, "a woman", "the library's form, not the brain's");

  const drawnHuman = lookAnswer();
  drawnHuman.pitches[1].castForm = "human";
  drawnHuman.pitches[1].cast = [{ characterId: "human-id", form: "a woman", why: "" }];
  const refused = look.lookCastFindings(look.parseLookV1(drawnHuman).value, LIBRARY).findings;
  assert.ok(refused.some((finding) => finding.code === "CAST" && finding.severity === "block" && /never cast into a painted look/.test(finding.message)));

  const mismatch = lookAnswer();
  mismatch.pitches[2].cast = [{ characterId: "human-id", form: "a woman", why: "" }];
  mismatch.pitches[2].keyFrames[0].characterId = "human-id";
  assert.ok(look.lookCastFindings(look.parseLookV1(mismatch).value, LIBRARY).findings.some((finding) => finding.code === "CAST" && finding.severity === "block" && finding.path === "pitches[2].cast[0]"));

  const blank = lookAnswer();
  blank.pitches[0].cast = [{ characterId: "blank-id", form: "a man", why: "" }];
  blank.pitches[0].keyFrames[0].characterId = "blank-id";
  assert.ok(look.lookCastFindings(look.parseLookV1(blank).value, LIBRARY).findings.some((finding) => /does not record/.test(finding.message)));

  const nobody = lookAnswer();
  nobody.pitches[0].castForm = "nobody";
  assert.match(look.parseLookV1(nobody).error, /casts someone in a look whose cast form is "nobody"/);
});

/* ------------------------------------------------------------ divergence */

test("divergence: one material in all three worlds, or one shared sentence, is retaken once; three distinct worlds pass", () => {
  assert.deepEqual(look.lookDivergenceFindings(look.parseLookV1(lookAnswer()).value), []);
  const liquid = lookAnswer();
  for (const pitch of liquid.pitches) pitch.worldSentence = `${pitch.worldSentence} All of it liquid.`;
  const motif = look.lookDivergenceFindings(look.parseLookV1(liquid).value);
  assert.deepEqual(codes(motif), ["DIVERGE-MOTIF"]);
  assert.equal(motif[0].match, "liquid");
  assert.equal(motif[0].retake, "once");
  const template = lookAnswer();
  for (const pitch of template.pitches) pitch.idea = `${pitch.idea} As the chord shifts upward everything turns.`;
  assert.deepEqual(codes(look.lookDivergenceFindings(look.parseLookV1(template).value)), ["DIVERGE-TEMPLATE"]);
  /* Two of three sharing a material is not convergence. */
  const two = lookAnswer();
  two.pitches[0].worldSentence += " All of it liquid.";
  two.pitches[1].worldSentence += " All of it liquid.";
  assert.deepEqual(look.lookDivergenceFindings(look.parseLookV1(two).value), []);
});

test("a look holds exactly three pitches of four key frames each, and its places get ids from their names", () => {
  assert.match(look.parseLookV1({ pitches: [pitchA(), pitchB()] }).error, /exactly three/);
  const short = lookAnswer();
  short.pitches[0].keyFrames = short.pitches[0].keyFrames.slice(0, 3);
  assert.match(look.parseLookV1(short).error, /exactly four/);
  const parsed = look.parseLookV1(lookAnswer()).value;
  assert.deepEqual(parsed.pitches[2].places.map((place) => place.id), ["the-pylon-orchard", "the-cable-river", "the-relay-tower"]);
  assert.equal(parsed.pitches[2].keyFrames[0].placeId, "the-pylon-orchard", "a key frame may name its place by name");
  assert.equal(look.chosenPitch({ ...parsed, chosen: "B" }).title, pitchB().title);
  assert.equal(look.chosenPitch(parsed), null);
  assert.deepEqual(look.lookOptions(parsed), ["A", "B", "C"]);
  assert.equal(pitchC().castForm, "light-being");
});

/* ------------------------------------------------------------- exemplars */

test("every exemplar is a valid answer to its own schema, and its render-bound words are clean", () => {
  assert.equal(notes.parseSongNotesV1(exemplar.EXEMPLAR_SONG_NOTES).ok, true);
  const three = { pitches: ["A", "B", "C"].map((letter) => ({ ...exemplar.EXEMPLAR_PITCH, letter })), chosen: null };
  const pitch = look.parseLookV1(three);
  assert.equal(pitch.ok, true, pitch.error);
  const style = types.parseDesignStyleV1(exemplar.EXEMPLAR_STYLE);
  assert.equal(style.ok, true, style.error);
  assert.equal(types.parsePresenceV1(exemplar.EXEMPLAR_PRESENCE).ok, true);
  const place = types.parsePlaceV1(exemplar.EXEMPLAR_PLACE);
  assert.equal(place.ok, true, place.error);
  assert.equal(types.parseDesignPropsV1(exemplar.EXEMPLAR_PROPS).ok, true);
  const gates = lintPlanningProse([
    ...look.lookProseFields({ version: 1, pitches: [pitch.value.pitches[0]], chosen: null }),
    { path: "place", text: exemplar.EXEMPLAR_PLACE.paragraph, renderBound: true },
    ...exemplar.EXEMPLAR_STYLE.paletteGroups.map((group) => ({ path: group.id, text: group.finishSentence, renderBound: true })),
  ]).filter((finding) => finding.severity !== "report");
  assert.deepEqual(gates, [], "the example obeys its own craft rules");
});

/* -------------------------------------------------------- notes, paging */

test("song notes: quotes are kept only when verbatim, and a paged read covers every section, tag line and word once", () => {
  const corpus = notes.songNotesQuoteCorpus({ treatment: "The tide keeps “its”  promise.", brief: "" }, null);
  const read = notes.songNotesVerbatim({
    version: 1, sectionMoods: [], voiceRoles: [], harmonicTurns: [], pieceIsNot: [], contradictions: [],
    imageryQuotes: [{ quote: "the tide keeps \"its\" promise", source: "treatment" }, { quote: "the sea keeps its word", source: "treatment" }],
  }, corpus);
  assert.deepEqual(read.notes.imageryQuotes.map((row) => row.quote), ["the tide keeps \"its\" promise"]);
  assert.deepEqual(codes(read.findings), ["QUOTE"]);

  const song = {
    title: "S", durationSeconds: 100, bpm: 120, barSeconds: 2, key: null, mode: null,
    sections: Array.from({ length: 5 }, (_, index) => ({ index, start: index * 20, end: (index + 1) * 20, bars: 10, energyLevel: "low", energyRank: index + 1, layers: [], changes: [], label: null, suggestedLabel: null })),
    tag: {
      present: true, declaredBpm: null, declaredBars: null, preamble: [],
      sections: Array.from({ length: 6 }, (_, index) => ({ header: `P${index}`, notes: [], lyrics: [`line ${index} `.repeat(40)], declaredBars: null })),
    },
  };
  const treatment = Array.from({ length: 30 }, (_, index) => `Paragraph ${index} says something long enough to count. `.repeat(4)).join("\n\n");
  const pages = songNotesPages(song, { treatment, brief: "" }, 2_000);
  assert.ok(pages.length > 1);
  assert.deepEqual(pages.flatMap((page) => page.sectionIndexes), [0, 1, 2, 3, 4], "every section once, in order");
  assert.deepEqual(pages.flatMap((page) => page.tagSectionIndexes), [0, 1, 2, 3, 4, 5], "every tag section once");
  assert.equal(pages.map((page) => page.treatmentText).filter(Boolean).join("\n\n").replace(/\s+/g, " "), treatment.replace(/\s+/g, " "), "no word of the treatment is dropped");
  assert.ok(pages.every((page, index) => page.page === index + 1 && page.pages === pages.length));
  const giant = "x".repeat(5_000);
  assert.equal(splitWords(giant, 1_000).join(""), giant, "even one sentence longer than a page is split, not cut");

  const merged = notes.mergeSongNotesPages([
    { version: 1, sectionMoods: [{ sectionIndex: 1, mood: "b", evidence: "e1" }], imageryQuotes: [{ quote: "Q", source: "lyrics" }], voiceRoles: [], harmonicTurns: [], pieceIsNot: ["x"], contradictions: [] },
    { version: 1, sectionMoods: [{ sectionIndex: 0, mood: "a", evidence: "" }], imageryQuotes: [{ quote: "q", source: "lyrics" }], voiceRoles: [], harmonicTurns: [], pieceIsNot: ["x", "y"], contradictions: [] },
  ]);
  assert.deepEqual(merged.sectionMoods.map((row) => row.sectionIndex), [0, 1]);
  assert.equal(merged.imageryQuotes.length, 1);
  assert.deepEqual(merged.pieceIsNot, ["x", "y"]);
  assert.match(notes.parseSongNotesPage({ version: 1, sectionMoods: [{ sectionIndex: 1, mood: "m", evidence: "" }] }, [0, 1]).error, /one mood for each section 0, 1/);
});

/* ---------------------------------------------------- the planner's JSON */

test("the answer's JSON object is read whole, through a fence or a stray line, and a cut or broken one is refused", () => {
  assert.deepEqual(extractPlannerJson("```json\n{\"a\": {\"b\": \"}\"}}\n```").value, { a: { b: "}" } });
  assert.deepEqual(extractPlannerJson("Here it is: {\"a\": 1} thanks").value, { a: 1 });
  /* The object as the planner wrote it, never re-serialised: what a repair shows back (stage-kit convention 8). */
  assert.equal(extractPlannerJson("```json\n{\"a\": 1}\n```").text, "{\"a\": 1}");
  assert.equal(extractPlannerJson("Here it is: {\"a\" :  [1,2]} thanks").text, "{\"a\" :  [1,2]}");
  assert.equal(extractPlannerJson("{\"a\": [1, 2").ok, false);
  assert.equal(extractPlannerJson("no object").ok, false);
  assert.match(extractPlannerJson("{\"a\": 1,}").error, /does not parse/);
});

/* ------------------------------------------------- wardrobe, cast form */

test("presence: a wardrobe is stored only from the artist, a bible quote, or a confirmation", () => {
  const person = (wardrobe) => ({ embodiment: "human", people: [{ characterId: "c", pronoun: "he", form: "a man", wardrobe }], nonPerson: [] });
  const text = { upper: "He wears a grey coat.", full: "He wears a grey coat.", hand: "", back: "He wears a grey coat." };
  assert.equal(presenceWardrobeError(person(null)), null);
  assert.equal(presenceWardrobeError(person({ text, origin: "artist" })), null);
  assert.equal(presenceWardrobeError(person({ text, origin: "bible-quote" })), null);
  assert.match(presenceWardrobeError(person({ text, origin: "brain-proposal" })), /come only from the artist/);
  assert.match(presenceWardrobeError(person({ text, origin: "casting-source" })), /come only from the artist/);
  assert.equal(presenceWardrobeError(person({ text, origin: "brain-proposal", confirmedBy: "artist", confirmedAgainstSha256: "a".repeat(64) })), null);
});

test("a character's cast form is recorded whole or refused, and null clears it", () => {
  assert.deepEqual(parseCharacterCastForm({ embodiment: "human", form: "  a   man ", pronoun: "he" }), { ok: true, value: { embodiment: "human", form: "a man", pronoun: "he" } });
  assert.deepEqual(parseCharacterCastForm(null), { ok: true, value: null });
  assert.equal(parseCharacterCastForm({ embodiment: "robot", form: "a man", pronoun: "he" }).ok, false);
  assert.equal(parseCharacterCastForm({ embodiment: "human", form: "Zero", pronoun: "he" }).ok, false, "a form is never a name");
  assert.equal(parseCharacterCastForm({ embodiment: "human", form: "a man", pronoun: "him" }).ok, false);
  assert.match(describeMissingPlanningInputs(["source.song:", "look:"]), /song has not been read yet.*“Three pitches” is not accepted yet/);
});

test("the character route records a cast form through PATCH and refuses a malformed one", async () => {
  const characters = await import("@/lib/projects/character-store");
  const route = await import("../app/api/characters/[id]/route.ts");
  const character = await characters.createCharacter({ name: "Route Test", description: "" });
  const patch = (body) => route.PATCH(new Request(`http://local/api/characters/${character.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: character.id }) });
  const bad = await patch({ castForm: { embodiment: "human", form: "Route Test", pronoun: "he" } });
  assert.equal(bad.status, 400);
  assert.equal((await characters.getCharacter(character.id)).castForm, undefined, "nothing was written");
  const good = await patch({ castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } });
  assert.equal(good.status, 200);
  assert.deepEqual((await characters.getCharacter(character.id)).castForm, { embodiment: "light-being", form: "a small being of light", pronoun: "it" });
  const cleared = await patch({ castForm: null });
  assert.equal(cleared.status, 200);
  assert.equal("castForm" in (await characters.getCharacter(character.id)), false, "cleared by deleting, as if never recorded");
});

/* ------------------------------------------------- the review's slips (2026-09-24) */

test("the slips the review found are caught: a held light, a copy of a person, a halo verb, rain on a dry place, frontal posing, a grade term", () => {
  /* A light held below the frame drew a smartphone in a still (2026-09-24). */
  for (const text of [
    "He looks down at the light held below the frame, its glow lighting his jaw from beneath.",
    "The woman cradles a small glow in her cupped palms.",
    "He lifts a small light to his face.",
    "He carries a lantern along the track.",
  ]) assert.ok(codes(lintPlanningProse(field(text))).includes("PHONE"), text);
  assert.ok(codes(lintPlanningProse(field("He stands with a turning brass valve under his palm."))).includes("HANDS"));
  for (const text of ["The man's shadow stretches across the gravel track.", "A mirror on the hut wall shows him again."]) {
    assert.ok(codes(lintPlanningProse(field(text))).includes("COPY"), text);
  }
  assert.ok(codes(lintPlanningProse(field("Spores circle his head in a slow glowing orbit."))).includes("HALO"));
  assert.ok(codes(lintPlanningProse(field("Rain beads on the steel fence."))).includes("S7"));
  const frontal = lintPlanningProse(field("The man stands facing the viewer, centred, looking straight out."));
  assert.ok(frontal.some((finding) => finding.code === "FRONTAL" && finding.severity === "report"), "reported, never retaken: a piece may ask for it");
  const grade = lintPlanningProse(field("Low-key light over the kilns.")).find((finding) => finding.code === "W2");
  assert.equal(grade?.severity, "gate", "a grade term is retaken in render-bound words");
  assert.equal(lintPlanningProse(field("Low-key light over the kilns.", false)).find((finding) => finding.code === "W2")?.severity, "report");
  /* The clean sentences around them still raise nothing. */
  assert.deepEqual(codes(lintPlanningProse(field("Red lamps glow along the far ridge above the kiln yard."))), []);
});

test("cast follows the look by what each medium may carry, and a medium phrase that contradicts its family is refused", () => {
  const LIB = { characters: [
    { id: "h", name: "Wren", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } },
    { id: "w", name: "Wisp", castForm: { embodiment: "light-being", form: "a small being of light", pronoun: "it" } },
    { id: "d", name: "Ink", castForm: { embodiment: "drawn", form: "a drawn girl", pronoun: "she" } },
  ] };
  const pitch = (family, phrase, castForm, cast) => {
    const answer = lookAnswer();
    answer.pitches[0].medium = { family, phrase };
    answer.pitches[0].castForm = castForm;
    answer.pitches[0].cast = cast;
    answer.pitches[0].keyFrames[0].characterId = cast[0]?.characterId ?? null;
    if (!cast.length) { answer.pitches[0].keyFrames[0].presence = "none"; answer.pitches[0].keyFrames[0].characterId = null; }
    return look.lookCastFindings(look.parseLookV1(answer).value, LIB).findings.filter((finding) => finding.path.startsWith("pitches[0]"));
  };
  assert.deepEqual(pitch("photographic", "a film still, fine grain", "human", [{ characterId: "h", form: "", why: "" }]), []);
  assert.deepEqual(pitch("photographic", "a film still, fine grain", "light-being", [{ characterId: "w", form: "", why: "" }]), []);
  assert.ok(pitch("photographic", "a film still, fine grain", "drawn", [{ characterId: "d", form: "", why: "" }]).some((finding) => finding.code === "CAST"), "a drawn character in a photograph");
  assert.ok(pitch("painted", "gouache on toned paper", "light-being", [{ characterId: "w", form: "", why: "" }]).some((finding) => finding.code === "CAST"), "a rendered light being in a painting");
  assert.ok(pitch("abstract", "vector lines on a deep field", "human", [{ characterId: "h", form: "", why: "" }]).some((finding) => finding.code === "CAST"), "a photograph in an abstract film");
  const contradicts = pitch("photographic", "hand-inked anime cels, flat cel shading, thick ink outlines", "human", [{ characterId: "h", form: "", why: "" }]);
  assert.ok(contradicts.some((finding) => finding.code === "CAST" && finding.path === "pitches[0].medium"), "the phrase says drawn; the label says photographic");
  assert.deepEqual(pitch("painted", "ink and watercolour washes", "drawn", [{ characterId: "d", form: "", why: "" }]), [], "two hand-made techniques are one hand-made look");
});

test("divergence counts content, not the craft rules' wording or the piece's own motif; the same medium or colour three times is retaken once", () => {
  const fill = lookAnswer();
  for (const [index, pitch] of fill.pitches.entries()) {
    pitch.keyFrames[2] = { ...pitch.keyFrames[2], size: "fill", words: `${["A brass eyepiece", "A clay pot", "A glass insulator"][index]} fills the entire frame from edge to edge at very close range, in profile at the right third.` };
  }
  assert.ok(!codes(look.lookDivergenceFindings(look.parseLookV1(fill).value)).includes("DIVERGE-TEMPLATE"), "the fill wording the craft rules require is not a template");
  const motif = lookAnswer();
  for (const pitch of motif.pitches) pitch.worldSentence = `${pitch.worldSentence} A signal arrives.`;
  assert.ok(codes(look.lookDivergenceFindings(look.parseLookV1(motif).value)).includes("DIVERGE-MOTIF"), "without the piece's words it reads as one idea");
  assert.ok(!codes(look.lookDivergenceFindings(look.parseLookV1(motif).value, { texts: ["A slow song about keeping watch until the signal arrives."] })).includes("DIVERGE-MOTIF"), "the artist's own noun is honoured, not convergence");
  const woman = lookAnswer();
  for (const pitch of woman.pitches) pitch.keyFrames[1].words = `The woman in profile ${pitch.keyFrames[1].words}`;
  assert.ok(!codes(look.lookDivergenceFindings(look.parseLookV1(woman).value, { castForms: ["a woman"] })).includes("DIVERGE-MOTIF"), "one cast form in three pitches is one cast");
  const same = lookAnswer();
  for (const pitch of same.pitches) pitch.medium = { family: "photographic", phrase: pitch.medium.phrase };
  same.pitches.forEach((pitch) => { pitch.palette[0] = { ...pitch.palette[0], name: "violet" }; });
  const found = look.lookDivergenceFindings(look.parseLookV1(same).value);
  assert.ok(found.some((finding) => finding.code === "DIVERGE-MEDIUM" && finding.retake === "once"));
  assert.ok(found.some((finding) => finding.code === "DIVERGE-PALETTE" && finding.match === "violet" && finding.retake === "once"));
});

test("the exemplar obeys its own rules: every render-bound field is free of blocks and gates", () => {
  const pitch = exemplar.EXEMPLAR_PITCH;
  const style = exemplar.EXEMPLAR_STYLE;
  const place = exemplar.EXEMPLAR_PLACE;
  const fields = [
    pitch.worldSentence, pitch.medium.phrase, pitch.voice.phrase, ...pitch.anchors, ...pitch.places.map((entry) => entry.oneLine), ...pitch.keyFrames.map((frame) => frame.words),
    style.world, style.lightLaw, style.grade, ...style.paletteGroups.flatMap((group) => [group.groupPhrase, group.finishSentence]),
    ...exemplar.EXEMPLAR_PRESENCE.nonPerson.flatMap((being) => [being.renderedAs, ...being.phrases]),
    ...exemplar.EXEMPLAR_PROPS.props.map((prop) => prop.phrase),
    /* A set piece's landing is the placeholder code answers; every written slot's words, and the event's, are held. */
    ...exemplar.EXEMPLAR_SHOTS.shots.filter((shot) => !("landingOf" in shot)).flatMap((shot) => [shot.words, ...(shot.motion.subject ? [shot.motion.subject] : []), ...shot.motion.envStems]),
  ].map((text, index) => ({ path: `f${index}`, text, renderBound: true }));
  const held = lintPlanningProse(fields).filter((finding) => finding.severity !== "report");
  assert.deepEqual(held.map((finding) => `${finding.code} ${finding.match ?? ""} in "${fields.find((entry) => entry.path === finding.path)?.text}"`), []);
  const event = exemplar.EXEMPLAR_SHOTS.shots[0].event;
  const eventFindings = lintEventWords([
    { path: "change", text: event.change, kind: "change" },
    ...event.keeps.map((text, index) => ({ path: `keeps[${index}]`, text, kind: "keep" })),
    { path: "motion", text: event.motion, kind: "motion" },
    { path: "after", text: event.after, kind: "after" },
  ], { openFrame: true }).filter((finding) => finding.severity !== "report");
  assert.deepEqual(eventFindings.map((finding) => `${finding.code} ${finding.match ?? ""} in ${finding.path}`), [], "the example's event passes the event rules");
  assert.deepEqual(lintPlanningProse([{ path: "p", text: place.paragraph, renderBound: true }], { noPeople: true, noFraming: true, boardWords: false }).filter((finding) => finding.severity !== "report"), []);
  const words = pitch.idea.split(/\s+/).length;
  assert.ok(words >= 90 && words <= 130, `the idea is ${words} words; the prompt asks for 90-130`);
  assert.doesNotMatch(`${pitch.worldSentence} ${style.world}`, /\b(grey|gray|amber|slate|umber)\b/i, "the world sentences name no colour");
  /* The example's Piece Law is its own song's, never the approved board's recipe (D7). */
  assert.ok(style.pieceRules.figurelessShare.max < 0.45 && style.pieceRules.toCameraShare > 0 && style.pieceRules.castSizeFloor !== "waist-up");
});

test("a cast form is what someone is, never what they wear", () => {
  assert.equal(parseCharacterCastForm({ embodiment: "human", form: "a man", pronoun: "he" }).ok, true);
  const worn = parseCharacterCastForm({ embodiment: "human", form: "a man in a black denim jacket", pronoun: "he" });
  assert.equal(worn.ok, false);
  assert.match(worn.error, /clothing or appearance \(jacket, denim\)/);
  assert.equal(parseCharacterCastForm({ embodiment: "human", form: "a barefoot woman", pronoun: "she" }).ok, false);
  assert.equal(parseCharacterCastForm({ embodiment: "other", form: "a coat of moss", pronoun: "it" }).ok, true, "'coat of' is not a coat");
});
