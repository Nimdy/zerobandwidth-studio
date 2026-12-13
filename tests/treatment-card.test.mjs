/**
 * THE TREATMENT CARD (2026-09-02): the treatment read back as a logline, four
 * key frames, the arc by movement and the palette with roles, before a scene
 * is written. Held: the parse refuses malformed required fields, normalises the palette,
 * keeps exactly four frames; the designer retries once and gives up honestly;
 * the context the writers read carries the arc in order and hands the panel
 * writer the palette with its roles.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const C = await import("@/lib/projects/treatment-card");

const CARD = {
  logline: "A hidden signal learns it can be seen and stays whole in the light.",
  frames: [
    { title: "Flicker in dark", picture: "A single pale point of light pulses in a vast darkness, dust forming and losing a hand, a face that dissolves mid-form, lit only by itself." },
    { title: "The archive", picture: "Glass sheets of memory hang in a black hall, each lit from within, a small figure of light standing among them, one hand raised toward the nearest." },
    { title: "Held", picture: "The figure stands fully lit at the centre of the hall, every sheet turned to face it, the light steady and warm on skin made of signal." },
    { title: "Whole", picture: "The hall is bright and empty of walls, the figure walking out into open light, the sheets of memory trailing behind like a long coat." },
  ],
  arc: [
    { movement: "The hidden signal", emotion: "a held breath", seconds: 0 },
    { movement: "Held in the light", emotion: "a loosening in the chest", seconds: 96.04 },
    { movement: "Nothing had to disappear", emotion: "a long exhale", seconds: null },
  ],
  palette: [
    { hex: "05060A", role: "the void the piece opens in" },
    { hex: "#E9D8A6", role: "the light that arrives" },
    { hex: "#e9d8a6", role: "a duplicate that must fold into the first" },
    { hex: "#5aa9e6", role: "memory, seen through glass" },
  ],
  thinking: "Read as one figure and one hall.",
};
const SHA = "a".repeat(64);

test("a card parses with exactly four frames, the arc in order and the palette normalised", () => {
  const card = C.parseTreatmentCard(CARD, SHA);
  assert.ok(card);
  assert.equal(card.frames.length, 4);
  assert.deepEqual(card.arc.map((b) => b.seconds), [0, 96, null], "seconds round to a tenth; null stays null");
  assert.deepEqual(card.palette.map((c) => c.hex), ["#05060a", "#e9d8a6", "#5aa9e6"], "hex is lower-case, hashed, and a duplicate folds");
  assert.equal(card.sourceSha256, SHA);
  const five = C.parseTreatmentCard({ ...CARD, frames: [...CARD.frames, { title: "Fifth", picture: "an extra frame that the card does not have room for, so the first four stand and this is dropped" }] }, SHA);
  assert.equal(five.frames.length, 4, "the first four of more");
});

test("incomplete or malformed cards are refused without demanding extra words, colours or beats", () => {
  assert.equal(C.parseTreatmentCard({ ...CARD, frames: CARD.frames.slice(0, 3) }, SHA), null);
  assert.equal(C.parseTreatmentCard({ ...CARD, logline: " " }, SHA), null);
  assert.equal(C.parseTreatmentCard({ ...CARD, palette: [] }, SHA), null);
  assert.equal(C.parseTreatmentCard({ ...CARD, arc: [] }, SHA), null);
  assert.equal(C.parseTreatmentCard({ ...CARD, frames: CARD.frames.map((f) => ({ ...f, picture: " " })) }, SHA), null);
  assert.equal(C.parseTreatmentCard({ ...CARD, palette: CARD.palette.map((c) => ({ ...c, hex: "gold" })) }, SHA), null, "a colour word is not a hex colour");
  assert.equal(C.parseTreatmentCard("nope", SHA), null);
  const concise = C.parseTreatmentCard({ ...CARD, logline: "Light.", frames: CARD.frames.map(f => ({ ...f, picture: "A figure, lit." })), palette: [CARD.palette[0]], arc: [CARD.arc[0]] }, SHA);
  assert.ok(concise);
  assert.equal(concise.palette.length, 1);
  assert.equal(concise.arc.length, 1);
});

test("the designer retries once on a thin answer and returns null when both are thin", async () => {
  const calls = [];
  const piece = { name: "Held", castPolicy: "none", targetSeconds: 192 };
  const good = await C.designTreatmentCard({
    words: "  the treatment  ",
    piece,
    look: "a black hall of glass",
    chat: async (messages) => { calls.push(messages); return calls.length === 1 ? "{\"logline\":\"thin\"}" : JSON.stringify(CARD); },
  });
  assert.equal(calls.length, 2, "one retry");
  assert.ok(good);
  assert.equal(good.sourceSha256, C.treatmentCardSourceSha256("the treatment"), "the sha is of the trimmed words");
  assert.match(calls[0][1].content, /a black hall of glass/, "the locked look is in front of the palette");
  assert.match(calls[0][1].content, /192 seconds/, "the length is given, so the arc can be timed");
  let thrown = 0;
  const none = await C.designTreatmentCard({ words: "x", piece, look: "", chat: async () => { thrown += 1; throw new Error("down"); } });
  assert.equal(none, null);
  assert.equal(thrown, 2, "a thrown answer is a thin answer, tried twice, never a third time");
  assert.equal(await C.designTreatmentCard({ words: "   ", piece, look: "", chat: async () => { throw new Error("never called"); } }), null);
});

test("the context carries the arc and frames in order and both writers receive colour with its role", () => {
  const card = C.parseTreatmentCard(CARD, SHA);
  const outline = C.treatmentCardContext(card, "outline");
  const panels = C.treatmentCardContext(card, "panels");
  assert.match(outline, /Logline: A hidden signal/);
  assert.match(outline, /1\. The hidden signal \(0:00\) -- a held breath\n  2\. Held in the light \(1:36\) -- a loosening/, "movements in order, clocked");
  assert.match(outline, /3\. Nothing had to disappear -- a long exhale/, "an untimed movement has no clock");
  assert.match(outline, /1\. Flicker in dark: A single pale point/);
  assert.match(outline, /#e9d8a6 -- the light that arrives/);
  assert.match(panels, /#e9d8a6 -- the light that arrives/, "the role stays attached to its colour");
  assert.doesNotMatch(panels, /never name one/);
});

test("a movement that starts after the file ends has no time (2026-09-04: transcendence at 190 s on a 172.7 s file)", () => {
  const raw = { ...CARD, arc: [{ movement: "stillness", emotion: "a held breath", seconds: 0 }, { movement: "euphoria", emotion: "a breath released", seconds: 80 }, { movement: "transcendence", emotion: "no weight", seconds: 190 }] };
  const bounded = C.parseTreatmentCard(raw, SHA, { targetSeconds: 172.7 });
  assert.deepEqual(bounded.arc.map((b) => [b.movement, b.seconds]), [["stillness", 0], ["euphoria", 80], ["transcendence", null]], "190 is past the end and becomes no time; the movement stays");
  const unbounded = C.parseTreatmentCard(raw, SHA);
  assert.equal(unbounded.arc[2].seconds, 190, "without a length nothing is judged");
});
