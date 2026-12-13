/**
 * RECORD QUESTIONS ROUTED BY WHAT THEY ASK (wave 2, FR2, 2026-11-23).
 *
 * The Director evaluation's records questions, verbatim, and the topics each now reads. On deploy 194 "What stage are
 * we on, and what have I approved so far?" read only the pitch acceptance, "Which places have I accepted so far, and
 * which are still to come?" printed the legacy cut paragraphs for the adverb "still", "Who is in the cast" printed
 * library hashes, any "pictures" counted concept proofs, and "What is my next step now, and will it use the GPU?" was
 * answered as a Run's sampler settings. Creative requests stay on the model.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { directorFactRequest } = await import("@/lib/director/project-facts");
const { isRunSettingsQuestion } = await import("@/lib/director/run-settings-evidence");
const { A, K } = await import("./director-eval-fixture.mjs");

/* [question, topics it must read, topics it must not read]; `only` pins the whole set. */
const TABLE = [
  [A.A1, { only: ["next", "acceptance"] }],
  [A.A6, { only: ["next", "acceptance"] }],
  [A.A2, { has: ["length"] }],
  [A.A2b, { has: ["length"] }],
  [A.A14, { only: ["length"] }],
  [A.ST1, { only: ["length"] }],
  [A.A3, { only: ["cast", "places"] }],
  [A.A4, { only: ["rendered"] }],
  [A.A5, { only: ["next"] }],
  [A.A7, { only: ["pitches", "acceptance", "next"] }],
  [A.ST2, { only: ["pitches", "acceptance", "next"] }],
  [A.A8, { only: ["acceptance"] }],
  [A.A9, { only: ["places"] }],
  [A.A10, { only: ["cast", "acceptance"] }],
  [A.A11, { only: ["places"] }],
  [A.ST3, { only: ["places"] }],
  [A.A12, { only: ["next"] }],
  [A.A13, { only: ["places", "next"] }],
  [A.D1, { only: ["story", "acceptance"] }],
  [A.D2, { only: ["story", "acceptance"] }],
  [A.D3, { only: ["notes", "acceptance"] }],
  [A.D4, { only: ["pitches", "acceptance"] }],
  [A.D5, { only: ["story", "places"] }],
  [A.PLAYHEAD, { has: ["editor", "cut"] }],
  [A.REVISE, { only: ["story"] }],
];

test("the evaluation's records questions read the topics they ask about, and no incidental ones", () => {
  for (const [text, expect] of TABLE) {
    const request = directorFactRequest(text);
    assert.ok(request, `${text}: a records question`);
    const topics = [...request.topics].sort();
    if (expect.only) assert.deepEqual(topics, [...expect.only].sort(), text);
    for (const topic of expect.has ?? []) assert.ok(request.topics.includes(topic), `${text}: ${topic}`);
  }
  assert.ok(!directorFactRequest(A.A10).topics.includes("identities"), "the cast is not the library's reference hashes");
  for (const text of [A.A11, A.D3, A.D4]) assert.ok(!directorFactRequest(text).topics.includes("production"), `${text}: "still" is an adverb here`);
  assert.ok(!directorFactRequest(A.A12).topics.includes("hardware"), "the step's own press says its GPU cost; the host is not asked");
  assert.equal(isRunSettingsQuestion(A.A12), false, "a film's next step is not a Run's sampler steps");
});

test("what a story question asks for: quoted only when it asks what the story says, and the operations when it asks how", () => {
  assert.equal(directorFactRequest(A.D2).quote, false);
  assert.equal(directorFactRequest(A.D1).quote, true);
  assert.equal(directorFactRequest("What is the story about?").quote, true);
  assert.equal(directorFactRequest("What exactly do Mira and Rune do at the hatch?").quote, true);
  assert.equal(directorFactRequest(A.REVISE).quote, false);
  assert.equal(directorFactRequest(A.REVISE).how, true);
});

test("creative and capability asks stay off the records, and the old record questions keep their topics", () => {
  for (const text of [K.K1b, K.K2b, K.K3, K.K3b, K.K4, K.K5b]) assert.equal(directorFactRequest(text), null, text);
  for (const text of ["Which opening stills have I approved?", "How many clips are completed?", "What hardware is installed?"]) assert.ok(directorFactRequest(text), text);
  assert.ok(directorFactRequest("Which opening stills have I approved?").topics.includes("production"));
  assert.ok(directorFactRequest("What hardware is installed?").topics.includes("hardware"));
  assert.equal(isRunSettingsQuestion("What sampler steps, CFG, and model did this Run use?"), true, "sampler steps are still a Run's settings");
  for (const text of ["Suggest a warmer ending.", "Recommend a camera move for the gate.", "How should we open the film?"]) assert.equal(directorFactRequest(text), null, text);
  assert.deepEqual(directorFactRequest("How many proof images completed, and what needs review next?").topics, ["proofs", "next"]);
  assert.deepEqual(directorFactRequest("Why are there also A images?").topics, ["proofs"], "a pitch letter's images are its proofs");
});
