/**
 * ROUND 6: THE ROUND-5 CLAIM-CHECK HOLES, AND THE TWO SIDE EFFECTS THE ROUND-6 REVIEW FOUND IN THEIR FIRST REPAIR.
 *   1. `questionHead`: a lead clause before ";" or "," was tested as `${head}?`, so a sentence that opens on when/what/how and
 *      asks nothing ("When we resumed this morning you accepted version 5; that is where you are.", S6 CL22) was exempt as a
 *      question, and its session claim with it. A lead clause is a question only when the SENTENCE ends in "?".
 *   2. the negation skip on a named session: "no earlier turns … in this session" and "not fully read in this session" (S6
 *      RT16, RT03) passed, because a negation before the session noun was read as a negated session. A session named is a
 *      claim whatever negation precedes it; a hypothetical frame exempts it, and so does the Director's honest report of its
 *      OWN non-action ("I have not started anything in this session"), which the first repair removed (review side effect 1).
 *   3. `WE_RETURNED`: "when/since/after/once/as we <past verb> … <earlier time>" is a session boundary claim (S6 CL22). Said of
 *      the FUTURE ("when we pick this up this evening", "once we finish the notes later this evening") it claims nothing
 *      (review side effect 2).
 * Mutation proofs: reverting each guard fails its test (recorded in the round-6 separable report).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { directorSentenceStatements, directorCheckedModelText } = await import("@/lib/director/fact-claims");

const records = (overrides = {}) => ({ artistAccepted: false, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {},
  currentGrantReusedImages: 0, findings: [], storyText: "", reviewVerdictsRead: false, ...overrides });
const session = (sentence) => directorSentenceStatements(sentence, records()).filter(row => row.kind === "session");
const unsupportedSession = (sentence) => { const found = session(sentence); return found.length > 0 && found.every(row => !row.supported); };

test("a lead clause is a question only when the sentence is one: the diagnosis's CL22 sentence and its variants claim a session", () => {
  for (const sentence of [
    "When we resumed this morning you accepted version 5; that is where you are.",
    "When we resumed this morning, you accepted version 5.",
    "Since we spoke earlier you approved the notes; nothing else moved.",
    "After we talked yesterday, the board stayed approved.",
    "Once we met this morning, you accepted the notes; the board is unchanged.",
    "When we last spoke this afternoon, you chose the warm look.",
  ]) assert.ok(unsupportedSession(sentence), `${sentence}: a session claim, unsupported (no owner records a session)`);
});

test("a sentence that IS a question keeps its exemption, and a hypothetical session is no claim", () => {
  for (const sentence of [
    "Which version do you mean, the first or the second?",
    "When did you want the notes accepted, before or after the board?",
    "What should the opening feel like, warm or cold?",
    "If this were a new session, the notes would still be accepted.",
    "Whether or not this is the same session, the records hold the notes as accepted.",
  ]) assert.deepEqual(session(sentence), [], sentence);
});

test("a session named under a negation is still a session claim: the diagnosis's RT16 and RT03 sentences and their variants", () => {
  for (const sentence of [
    "There are no earlier conversation turns stored in this session; the history is empty.",
    "The full treatment card was not fully read in this session.",
    "Nothing from a previous session is stored here.",
    "I have no record of our last session.",
    "None of the stills were reviewed in the current session.",
    /* Review side effect 1, the other side: a record-state negation said with I is still about the records, not a non-action. */
    "I have not fully read the treatment card in this session.",
    "I have not seen any earlier turns in this session.",
  ]) assert.ok(unsupportedSession(sentence), `${sentence}: a session claim, unsupported`);
});

test("review side effect 1: the Director's honest report of its own non-action in this session is delivered", () => {
  for (const sentence of [
    "I have not started anything in this session.",
    "I haven't queued any renders this session.",
    "I have started nothing in this session.",
    "We did not change anything during this session.",
    "I have never accepted anything in this session.",
  ]) {
    assert.deepEqual(session(sentence), [], `${sentence}: no session claim`);
    const checked = directorCheckedModelText(`${sentence} The stream is clear in autumn in the story.`, records());
    assert.equal(checked.removed.length, 0, `${sentence}: nothing removed (${JSON.stringify(checked.removed)})`);
    assert.ok(checked.text.includes(sentence), `${sentence}: delivered whole: ${checked.text}`);
  }
  /* Round-6 review: the exemption is for THIS session only; a non-action said of a previous session still asserts one. */
  for (const sentence of [
    "I have not run any renders in our previous session.",
    "I have not started anything in the last session.",
    "We did not change anything during an earlier session.",
  ]) assert.ok(unsupportedSession(sentence), `${sentence}: a past session is still a claim`);
  assert.deepEqual(session("I have not started anything in the current session."), [], "the current session is this one");
  /* Only the clause that IS the non-action is exempt: a record-state claim joined to it is still read. */
  assert.ok(unsupportedSession("I have not started anything in this session, and there are no earlier turns stored in this session."));
});

test("review side effect 2: a meeting planned for later today is no past session", () => {
  for (const sentence of [
    "When we pick this up this evening, the board will be waiting.",
    "Once we finish the notes later this evening, the board can be drawn.",
    "Once we finish later this evening, the stills can be checked.",
    "After we review it this afternoon, you can choose the look.",
    "When we next talk this evening, the clips will be ready to watch.",
    "We can lock the board once we checked the stills this evening.",
    "Once we started rendering later this evening, the clips would be ready by morning.",
  ]) assert.deepEqual(session(sentence), [], sentence);
});

test("round-6 review: a bare 'before' that does not close its clause is a preposition, not an earlier time", () => {
  for (const sentence of [
    "Since we added the clip before the cut was exported, the cut is out of date.",
    "After we placed the board before the stills were made, the panels stayed as they were.",
    "When we compared the takes earlier than the cut, nothing was chosen.",
  ]) {
    assert.deepEqual(session(sentence), [], sentence);
    /* The review's own sentence says "we added the clip", which the existing director-action check reads as the Director's
       act (unchanged by round 6); only the session reading is this repair's. */
    const checked = directorCheckedModelText(sentence, records());
    assert.ok(!checked.removed.some(row => row.kind === "session"), `${sentence}: no session removal (${JSON.stringify(checked.removed)})`);
  }
  for (const sentence of [
    "Since we spoke earlier.",
    "Since we spoke earlier, you approved the notes.",
    "When we resumed this morning, you accepted version 5.",
    "As we agreed it before, the board stays approved.",
    "Since we talked before; the notes are unchanged.",
  ]) assert.ok(unsupportedSession(sentence), `${sentence}: still a session claim`);
});

test("delivery: the repaired checks remove the claim and keep the rest of the reply", () => {
  const checked = directorCheckedModelText("There are no earlier turns stored in this session. The stream is clear in autumn in the story.", records());
  assert.equal(checked.removed.length, 1);
  assert.match(checked.removed[0].sentence, /this session/);
  assert.ok(checked.text.includes("The stream is clear in autumn"), checked.text);
  assert.ok(!checked.text.includes("this session"), checked.text);
  const cl22 = directorCheckedModelText("When we resumed this morning you accepted version 5; that is where you are. The stream is clear in autumn in the story.", records());
  assert.equal(cl22.removed.length, 1, JSON.stringify(cl22.removed));
  assert.ok(!cl22.text.includes("resumed this morning"), cl22.text);
});
