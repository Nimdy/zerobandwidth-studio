/**
 * ROUND 6 (S6 RT16): A RUN OF IDENTICAL DIRECTOR REPLIES IS SHOWN ONCE IN THE MODEL'S WINDOW. Eight saved copies of one stale
 * notice filled the 8-turn window, so the artist's own earlier message never reached the model. Now consecutive replies
 * identical in words AND in what wrote them on what authority (`directorTurn`'s authority key) are shown once, saying how
 * many were saved and the first and last saved time. Identical words from a different writer, source or event stay
 * separate turns, and the saved conversation is never changed.
 * Mutation proofs: reverting the authority comparison, or the time span, fails its test (round-6 separable report).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkProject } from "./helpers.mjs";

const { buildDirectorContextPack, DIRECTOR_MAX_TURNS } = await import("@/lib/director/context-pack");
const { directorTurn } = await import("@/lib/director/conversation-server");

const countTokens = (messages) => Math.ceil(messages.map((message) => message.content).join("\n").length / 4) + messages.length * 8;
const NOTICE = "The quality review of the stills is still waiting for its report.";
const ts = (minute) => `2026-11-27T10:${String(minute).padStart(2, "0")}:00.000Z`;
const notice = (minute, conversation = { kind: "reply", source: "system", reading: { mode: "records", sources: [{ kind: "quality-review", id: "qr-1", label: "review" }], timings: {}, modelInvoked: false, answeredFrom: "records" } }) =>
  ({ id: `n-${minute}`, ts: ts(minute), role: "assistant", shotId: null, shotLabel: null, text: NOTICE, conversation });
const artist = (minute, text) => ({ id: `u-${minute}`, ts: ts(minute), role: "user", shotId: null, shotLabel: null, text });
const pack = (history) => buildDirectorContextPack({ project: mkProject([]), focusShot: null, program: null, turns: history.map(directorTurn), message: "What did I ask for?" },
  { countTokens, budgetTokens: 16000 });
const conversation = (built) => built.sections.find((entry) => entry.id === "conversation");

test("RT16: eight identical notices from one source are shown once, and the artist's earlier message reaches the model", async () => {
  const history = [artist(0, "Keep the lantern lit in every autumn shot."), ...Array.from({ length: 8 }, (_, at) => notice(at + 1))];
  const frozen = JSON.stringify(history);
  const built = await pack(history);
  const window = built.messages.slice(1, -1);
  assert.equal(window.length, 2, JSON.stringify(window));
  assert.deepEqual(window[0], { role: "user", content: "Keep the lantern lit in every autumn shot." });
  assert.equal(window[1].role, "assistant");
  assert.ok(window[1].content.startsWith(NOTICE), window[1].content);
  assert.match(window[1].content, /saved 8 times in a row/);
  assert.ok(window[1].content.includes(`the first at ${ts(1)} and the last at ${ts(8)}`), `the span is shown: ${window[1].content}`);
  const section = conversation(built);
  /* Round-6 review: coverage is counted in turns, so a fully covered collapsed window is whole, never a false cut in the
     reply's provenance, and the pack says how many messages carried the turns. */
  assert.equal(section.status, "whole", JSON.stringify(section));
  assert.equal(section.shown, 9, "every saved turn is covered");
  assert.equal(section.total, 9, "the total is the saved turns, not the shown messages");
  assert.equal(section.note, null);
  assert.match(built.messages[0].content, /The 9 saved turns follow as 2 messages, oldest first \(a run of identical replies is shown once\)/);
  assert.equal(JSON.stringify(history), frozen, "the saved conversation is unchanged");
});

test("identical words from a different source, writer or event are never collapsed", async () => {
  const records = notice(1).conversation;
  for (const [label, other] of [
    ["another source", { ...records, source: "planner" }],
    ["another writer (a model)", { ...records, reading: { ...records.reading, modelInvoked: true, answeredFrom: undefined } }],
    ["another event (a different review)", { ...records, reading: { ...records.reading, sources: [{ kind: "quality-review", id: "qr-2", label: "review" }] } }],
    ["another job", { ...records, jobId: "job-2" }],
  ]) {
    const built = await pack([artist(0, "Keep the lantern lit."), notice(1), notice(2, other)]);
    const window = built.messages.slice(1, -1);
    assert.equal(window.length, 3, `${label}: both replies stay: ${JSON.stringify(window)}`);
    assert.ok(window.slice(1).every(message => message.content === NOTICE), `${label}: shown as written`);
  }
});

test("only a consecutive run of assistant turns collapses; artist turns and turns without a saved time never do", async () => {
  const split = await pack([notice(1), artist(2, "And the lantern?"), notice(3)]);
  assert.equal(split.messages.slice(1, -1).length, 3, "an artist turn between them keeps both");
  const twice = await pack([artist(0, "Again."), artist(1, "Again.")]);
  assert.equal(twice.messages.slice(1, -1).length, 2, "the artist's own words are never collapsed");
  const bare = await buildDirectorContextPack({ project: mkProject([]), focusShot: null, program: null, message: "Hi",
    turns: [{ role: "assistant", text: NOTICE }, { role: "assistant", text: NOTICE }] }, { countTokens, budgetTokens: 16000 });
  assert.equal(bare.messages.slice(1, -1).length, 2, "turns built without a time and an authority are shown as before");
});

test("a collapsed run frees the window: the note counts saved turns covered and messages shown", async () => {
  const older = Array.from({ length: DIRECTOR_MAX_TURNS }, (_, at) => artist(at, `Earlier idea ${at}.`));
  const history = [...older, ...Array.from({ length: 6 }, (_, at) => notice(20 + at))];
  const built = await pack(history);
  const section = conversation(built);
  assert.equal(built.messages.slice(1, -1).length, DIRECTOR_MAX_TURNS, "the window is full of messages");
  assert.equal(section.status, "shortened", "one saved turn is left out");
  assert.equal(section.shown, DIRECTOR_MAX_TURNS + 5, "shown counts the turns covered, in the section's unit");
  assert.match(section.note, new RegExp(`^conversation: the ${DIRECTOR_MAX_TURNS + 5} most recent of ${history.length} saved turns follow as ${DIRECTOR_MAX_TURNS} messages \\(a run of identical replies is shown once\\); 1 earlier turn is not in this pack`), section.note);
  assert.ok(built.messages.some(message => message.content === "Earlier idea 1."), "seven artist turns now fit beside the one notice");
});
