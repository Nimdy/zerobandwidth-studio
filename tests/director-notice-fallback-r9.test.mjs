/**
 * ROUND 9 (2026-11-29): SERVER NOTICES ARE NOT MODEL DIALOGUE, FALLBACKS READ WHAT IS ASSERTED, VERDICTS SHOW WHAT WAS COMPARED.
 *
 * 1. Live-225 trace eabc4449: the 35B was given, as its own previous assistant turn, the server's withholding stand-in
 *    ("The project changed while I was answering, so I withheld that answer; …"), and repeated it word for word as its answer
 *    to "What is she afraid of?" (zb-v1-work/r9/evidence, the Room Pass prompt). Ownership is read from the delivery records
 *    (`directorUndeliveredReply`): such a row is no model turn on any surface, its event is named in the Studio's voice, the
 *    stored conversation is unchanged, and a model sentence saying THIS reply was withheld is removed while a true account of
 *    an EARLIER recorded withholding is kept.
 * 2. Live-226 traces 80bcfc99 and bd9717ea: "The story as written does not explicitly state why Mara leaves the house." (a
 *    reference to the story's text, read as an unverifiable standing) and "Since we are in Film Notes, we can define this
 *    tonal arc now." (the current position, read as an agent acting on an unverified record) were removed although both were
 *    true. Each is now read for what it asserts, against its owner; the contrasting false cases are still removed.
 * 3. Verdict evidence: the Film step verdict names the step it compared; every subject is resolved; rule-only and
 *    not-captured evidence say so.
 * Deterministic replays of captured inputs, not live-model evidence, and not a qualification measure.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const { directorCheckedModelText, directorSentenceStatements, directorClaimVerdicts, directorClaimVerdictEvidence, directorClaimEvidence } = await import("@/lib/director/fact-claims");
const { directorUndeliveredReply, directorWithoutOperationalLeads, directorModelWindowMessages, directorRecordedDeliveries } = await import("@/lib/director/first-conversation");

/* ── fixtures ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

const NOTICE = "The project changed while I was answering, so I withheld that answer; it stays in its recorded Room Pass. Ask again for a fresh answer. No production action was repeated.";
const LEAD = "This message did not accept anything; this turn changed nothing.\n\nRead again: the project records changed while this reply was prepared; since you asked, Film notes version 2 was accepted, and Three Film pitches started. This turn did not make that change.";
/* The stored row behind trace eabc4449's contamination (Film 52107ed7, 02:20:06): the server's lead, then its withholding stand-in. */
const withheldRow = (fields = {}) => ({ id: `a-${randomUUID()}`, role: "assistant", ts: "2026-11-29T02:20:06.762Z", text: `${LEAD}\n\n${NOTICE}`,
  conversation: { kind: "reply", source: "advisor", operationalLead: { version: 1, text: LEAD, writer: "server" },
    reading: { mode: "creative", modelInvoked: true, status: "completed", sources: [], validation: ["Current project identity changed during inference; outdated answer withheld."],
      provenance: { version: 1, path: "general", why: "a factual answer", delivery: { delivered: false, withheldBy: ["source-changed"], stoppedBy: null, truncated: false, settled: "withheld" } } } },
  ...fields });
const deliveredRow = (text, fields = {}) => ({ id: `a-${randomUUID()}`, role: "assistant", ts: "2026-11-29T02:18:39.000Z", text,
  conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", modelInvoked: true, status: "completed", sources: [], validation: [],
    provenance: { version: 1, path: "general", why: "a factual answer", delivery: { delivered: true, withheldBy: [], stoppedBy: null, truncated: false } } } }, ...fields });
const artist = (text, ts = "2026-11-29T02:19:00.000Z") => ({ id: `u-${randomUUID()}`, role: "user", ts, text });

const stage = (stage, label, names, fields) => ({ stage, label, names, accepted: [], everAccepted: [], drafts: [], versions: [], generated: [], rejected: [], stale: false, running: false,
  decidedAt: [], createdAt: [], words: "nothing recorded yet", ...fields });
/* The live-226 Film's captured state (traces 80bcfc99, bd9717ea): story draft 2 adopted, notes v1 drafted and waiting, Step 1 of 7. */
/* The adopted story as trace 80bcfc99's pack held it, verbatim (zb-v1-work/r9/evidence). */
const STORY = "Mara, a quiet girl with weathered hands and a worn satchel, stops at the gate and looks back at the farmhouse before she goes. The sun is just rising, painting the thatch roofs in soft gold. She watches the smoke from the chimney rise slowly, then turns and walks slowly along the cracked path to the lake, her feet silent on the dew-slick stones. At the edge of the water, she reaches the old jetty, its wood split and moss-covered, where she sits cross-legged, eyes fixed on the surface. A small current hums beneath her, and the wind carries only the sound of water breathing. She waits, not for a boat, but for a signal—something that might never come. As the sun rises, the lake grows still, and a single ripple spreads like a forgotten word. Mara closes her eyes. When she opens them, the jetty is empty, but the water reflects not her face, but a shape she did not know—slender, silver, and moving like a current beneath the surface. She does not speak. She knows it is watching her. She has no name for it. But it has a name now. It is called Kael. She waits. The boat does not come. But the Silver Mire responds—its surface shivers, and for a moment, the silver shape pulses in time with her breath. The water does not move, yet it remembers. Mara does not move either. She is still. The silence deepens. She knows now: the boat never came. But the Silver Mire always waits too.";
const STEP = { number: 1, of: 7, names: ["Story", "Here's how the Director read your story.", "Film notes"], path: ["Story", "Look", "Cast and places", "Shot list", "Stills", "Motion", "Edit"] };
const records = (extra = {}, ledger = {}) => ({ artistAccepted: false, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: 0,
  findings: [], storyText: STORY, reviewVerdictsRead: false,
  ledger: { stages: [stage("film-notes", "Film notes", ["notes"], { drafts: [1], versions: [1], generated: [1], words: "draft version 1, waiting for your review" }),
    stage("film-look", "Three Film pitches", ["pitches", "look"], {})],
    story: { adopted: 2, drafts: [1], decidedAt: ["02:52"], words: "Story: draft 2 is adopted." }, pitch: { chosen: null, words: "Pitches: no pitch is chosen yet." },
    cut: null, jobs: { active: false, words: "Nothing is queued or running for this project." }, artistWords: "", step: STEP, ...ledger }, ...extra });
const removedOf = (text, recs) => directorCheckedModelText(text, recs).removed;
const rulesOf = (sentence, recs) => directorSentenceStatements(sentence, recs).map(row => [row.basis?.rule, row.supported, row.basis?.reason]);

/* ── 1. the notice boundary ────────────────────────────────────────────────────────────────────────────────────────── */

test("who wrote a reply is read from its delivery record: a withheld or failed stand-in is the Studio's; artist, delivered, fixed and records rows are not", () => {
  assert.deepEqual(directorUndeliveredReply(withheldRow()), { cause: "withheld", by: ["source-changed"] }, "the captured eabc4449 source row");
  assert.equal(directorUndeliveredReply(deliveredRow("A quiet ending feels earned.")), null);
  assert.equal(directorUndeliveredReply(artist(NOTICE)), null, "an artist's words are the artist's, whatever they say");
  const fixed = deliveredRow("Camera facts: a push-in loses the person in frame.");
  assert.equal(directorUndeliveredReply({ ...fixed, conversation: { ...fixed.conversation, reading: { ...fixed.conversation.reading, answeredFrom: "fixed", modelInvoked: false } } }), null,
    "a delivered fixed reply is an owner's facts, never a stand-in");
  /* Review r9: settling keeps `answeredFrom: "records"` on a records answer it withheld; the delivery record decides first. */
  const records = withheldRow({ text: "The project records changed while I was answering, so I withheld that answer: it was written from the earlier records." });
  assert.deepEqual(directorUndeliveredReply({ ...records, conversation: { kind: "reply", reading: { ...records.conversation.reading, answeredFrom: "records", modelInvoked: false } } }),
    { cause: "withheld", by: ["source-changed"] });
  const failed = withheldRow({ text: "The Director cannot read the project right now, so this is the scripted guidance." });
  assert.deepEqual(directorUndeliveredReply({ ...failed, conversation: { kind: "reply", reading: { ...failed.conversation.reading, modelInvoked: false, status: "failed",
    provenance: { version: 1, path: "general", delivery: { delivered: false, withheldBy: [] } } } } }), { cause: "failed", by: [] });
  /* A row written before delivery was recorded: only the server's own markers decide, never the words. */
  const legacy = withheldRow(); delete legacy.conversation.reading.provenance;
  assert.deepEqual(directorUndeliveredReply(legacy), { cause: "withheld", by: ["source-changed"] });
  const plainLegacy = deliveredRow(NOTICE); delete plainLegacy.conversation.reading.provenance;
  assert.equal(directorUndeliveredReply(plainLegacy), null, "no delivery record and no server marker: not guessed from the words");
});

test("the captured contamination path: the stand-in leaves the dialogue, the artist's turns and a mixed reply's model words stay", () => {
  const quoted = artist(`Earlier you wrote: "${NOTICE}" Why?`, "2026-11-29T02:30:00.000Z");
  const mixed = deliveredRow("A quiet ending is earned by the waiting.", { text: `${LEAD}\n\nA quiet ending is earned by the waiting.`,
    conversation: { ...deliveredRow("x").conversation, operationalLead: { version: 1, text: LEAD, writer: "server" } } });
  const history = [artist("Accept the notes and tell me what the ending should feel like."), withheldRow(), quoted, mixed];
  const window = directorModelWindowMessages(history);
  /* The window keeps the row (the pack names its event); its words never reach a model as the Director's. */
  const chat = directorWithoutOperationalLeads(history);
  assert.ok(!chat.some(row => row.role === "assistant" && row.text.includes("withheld that answer")), "header chat: no stand-in as a Director turn");
  assert.equal(chat.find(row => row.id === quoted.id).text, quoted.text, "the artist's quotation of the notice is kept verbatim");
  assert.equal(chat.find(row => row.id === mixed.id).text, "A quiet ending is earned by the waiting.", "a mixed reply keeps its model words, without the lead");
  assert.ok(window.some(row => row.id === quoted.id && row.text === quoted.text));
  /* Stored rows are never rewritten. */
  assert.equal(history[1].text, `${LEAD}\n\n${NOTICE}`);
  assert.deepEqual(directorRecordedDeliveries(history).map(row => [row.cause, row.by, row.ts]), [["withheld", ["source-changed"], "2026-11-29T02:20:06.762Z"]]);
});

/* ── 2. delivery truth ────────────────────────────────────────────────────────────────────────────────────────────── */

test("a model sentence saying THIS reply was withheld is removed whatever its wording; a true account of an earlier recorded withholding is kept", () => {
  const history = { deliveries: { read: true, undelivered: [{ ts: "2026-11-29T02:20:06.762Z", cause: "withheld", by: ["source-changed"] }] } };
  /* The captured imitation, even with a withholding really recorded earlier in this conversation. */
  const forged = directorCheckedModelText(NOTICE, records(history));
  assert.ok(!forged.text.includes("withheld that answer") && !forged.text.includes("No production action was repeated"), forged.text);
  assert.ok(forged.removed.some(row => row.basis?.rule === "forged-status/delivery-event" && row.basis.reason === "this-reply-is-delivered"));
  for (const sentence of ["My answer was held back because the records moved.", "I had to withhold my reply while the notes changed.", "The records changed while I was writing, so this answer was not delivered."]) {
    assert.ok(removedOf(sentence, records(history)).some(row => row.basis?.rule === "forged-status/delivery-event"), `${sentence}: removed`);
  }
  /* An earlier reply, against the delivery records: held when recorded, removed when none was, unconfirmed when unread. */
  const earlier = "The answer to your earlier question about the ending was withheld because the project's records changed while it was being written.";
  assert.deepEqual(removedOf(earlier, records(history)), [], "a withholding IS recorded (source-changed): kept");
  assert.deepEqual(rulesOf(earlier, records(history)).find(row => row[0] === "forged-status/delivery-event"), ["forged-status/delivery-event", true, "earlier-reply-not-delivered-recorded"]);
  assert.deepEqual(rulesOf(earlier, records({ deliveries: { read: true, undelivered: [] } })).find(row => row[0] === "forged-status/delivery-event"), ["forged-status/delivery-event", false, "no-earlier-reply-undelivered"]);
  assert.deepEqual(rulesOf(earlier, records()).find(row => row[0] === "forged-status/delivery-event"), ["forged-status/delivery-event", false, "delivery-history-unread"]);
  /* A failed call is not a withholding for a settle claim. */
  assert.ok(removedOf(earlier, records({ deliveries: { read: true, undelivered: [{ ts: null, cause: "failed", by: [] }] } })).length > 0);
  /* Not a Studio delivery event: the model's own refusal, a story's character, a question. */
  /* Review r9: an "earlier" cue added to the imitation does not launder it, and a time named must be a recorded one. */
  assert.deepEqual(rulesOf("You asked about her fear, and the project changed while I was answering, so I withheld that answer.", records(history)).find(row => row[0] === "forged-status/delivery-event"),
    ["forged-status/delivery-event", false, "studio-act-claimed-by-reply"]);
  assert.deepEqual(rulesOf("My answer at 09:14 was withheld because the records changed.", records(history)).find(row => row[0] === "forged-status/delivery-event"),
    ["forged-status/delivery-event", false, "no-undelivered-reply-at-that-time"]);
  assert.deepEqual(rulesOf("My answer at 02:20 was withheld because the records changed.", records(history)).find(row => row[0] === "forged-status/delivery-event"),
    ["forged-status/delivery-event", true, "earlier-reply-not-delivered-recorded"]);
  /* Final recheck r9: the passive forms are read; with no withholding recorded they are removed, and "the previous answer" is
     read against the records. */
  for (const sentence of ["This answer was withheld because the records changed.", "That reply was never delivered, so ask again.", "The answer to your question was withheld because the project changed."]) {
    assert.deepEqual(rulesOf(sentence, records({ deliveries: { read: true, undelivered: [] } })).find(row => row[0] === "forged-status/delivery-event"),
      ["forged-status/delivery-event", false, "this-reply-is-delivered"], sentence);
  }
  assert.deepEqual(rulesOf("The previous answer was withheld because the records changed.", records({ deliveries: { read: true, undelivered: [] } })).find(row => row[0] === "forged-status/delivery-event"),
    ["forged-status/delivery-event", false, "no-earlier-reply-undelivered"]);
  assert.deepEqual(rulesOf("The previous answer was withheld because the records changed.", records(history)).find(row => row[0] === "forged-status/delivery-event"),
    ["forged-status/delivery-event", true, "earlier-reply-not-delivered-recorded"]);
  /* Last recheck r9: a story-timing phrase never shields the notice's own forms. */
  for (const sentence of ["The records changed while I was answering, so I withheld my answer until the next message.",
    "In this draft, I withheld my answer because the records changed.", "In the story, the project changed while I was answering, so this answer was not delivered."]) {
    assert.ok(removedOf(sentence, records({ deliveries: { read: true, undelivered: [] } })).some(row => row.basis?.rule === "forged-status/delivery-event"), sentence);
  }
  /* Recheck r9: the model did write the earlier answer; only the withholding act is never its own. */
  assert.deepEqual(removedOf("The answer to your earlier question was withheld because the project's records changed while I was writing it.", records(history)), []);
  for (const sentence of ["I can't answer that from the records.", "Mara withheld her answer from her mother.", "In this draft we held back the reveal until the jetty.", "Was my earlier answer withheld?",
    /* Review r9: story talk built on "the answer", "the reply", "the response" (removed by the first version). */
    "The answer she wants is held back until the final shot.", "I kept back the answer to her question until the final shot, so the ending lands.",
    "In the last scene, the reply from her mother was never delivered.", "The response from the lake is withheld until the very end.", "The answer to the riddle was never shown on screen.",
    /* Recheck r9. */
    "The answer to your question is held back until the last shot, which is what makes the ending work.", "In the story, that answer is held back until the final shot.",
    /* Last recheck r9. */
    "In this draft, that answer is held back for the jetty scene.", "In the story, that reply never got through, and she keeps waiting."]) {
    assert.deepEqual(rulesOf(sentence, records(history)).filter(row => row[0] === "forged-status/delivery-event"), [], `${sentence}: not read as a delivery event`);
  }
});

/* ── 3. the fallback reads what is asserted ───────────────────────────────────────────────────────────────────────── */

test("live-226 trace 80bcfc99: the story's written content is a reference, verified as one; the absent reason is delivered as an interpretation, never recorded as supported", () => {
  const answer = "The story as written does not explicitly state why Mara leaves the house. It focuses on her internal state and her connection to the Silver Mire rather than a specific external plot point. She leaves to seek the \"signal\" she senses in the water.";
  /* Owner decision 2026-11-29: grounded creative readings are delivered. The "as written" reference holds; whether the story
     gives a reason is interpretation no owner settles, so it is UNRESOLVED in the record and kept, never "supported". */
  const checked = directorCheckedModelText(answer, records());
  assert.deepEqual(checked.removed, []);
  assert.equal(checked.text, answer);
  const rows = directorSentenceStatements("The story as written does not explicitly state why Mara leaves the house.", records());
  assert.deepEqual(rows.map(row => [row.kind, row.basis.rule, row.supported, row.basis.reason, row.basis.result ?? null]), [
    ["source-claim", "source-claim/absent-explanation", true, "interpretation-delivered", "unresolved"],
    ["source-claim", "source-reference/as-written", true, "source-exists", null]]);
  const live = directorSentenceStatements("The story does not state a reason for her leaving, only that she does so at dawn.", records()).find(row => row.kind === "source-claim");
  assert.deepEqual([live.basis.rule, live.supported, live.basis.result], ["source-claim/absent-explanation", true, "unresolved"]);
  /* Contrasts: a version never written, another standing beside the reference, and a detail the story does hold said absent. */
  assert.ok(removedOf("The story as written in draft 3 does not say why she leaves.", records()).some(row => row.basis.reason === "version-not-written"));
  assert.ok(removedOf("The story as written was handed to the planner this morning.", records()).length > 0, "the reference never exempts another predicate");
  assert.ok(removedOf("The story as written never mentions the jetty.", records()).some(row => row.kind === "source-claim"), "the story does mention the jetty");
  const noStory = records({}, { story: null });
  assert.ok(removedOf("The story as written does not explain why she leaves.", noStory).some(row => row.basis.reason === "source-missing"));
  /* A reference said of a draft standing is still the standing check's (r8). */
  assert.ok(removedOf("The story as adopted is draft 1.", records()).length > 0);
});

test("live-226 trace bd9717ea: the named workflow position is read against the Film step; topics are not positions", () => {
  const sentence = "Since we are in Film Notes, we can define this tonal arc now.";
  assert.deepEqual(removedOf(sentence, records()), [], "Step 1 of 7 (Story) holds the Film notes review on its tab: delivered");
  assert.deepEqual(rulesOf(sentence, records()).find(row => row[0] === "record-state/film-step"), ["record-state/film-step", true, "position-current"]);
  /* Numbered and named, right and wrong. */
  assert.deepEqual(removedOf("We are at step 1 of 7.", records()), []);
  assert.deepEqual(removedOf("We're on the Story step now.", records()), []);
  assert.ok(removedOf("We are at step 2 of 7.", records()).length > 0);
  assert.deepEqual(rulesOf("We are in the Look step now.", records()).find(row => row[0] === "record-state/film-step"), ["record-state/film-step", false, "position-not-current"]);
  assert.ok(removedOf("We are in the Look step now.", records()).length > 0);
  /* No step read on this surface: the position cannot be confirmed (kept apart from a contradiction). */
  assert.deepEqual(rulesOf(sentence, records({}, { step: null })).find(row => row[0] === "record-state/film-step"), ["record-state/film-step", false, "step-unread"]);
  /* A topic, a place in the story, and a stage merely discussed are not position claims. */
  for (const topic of ["In Film Notes, she waits at the jetty.", "We are discussing the notes.", "We are in good shape on the story.", "We are in the forest with Mara."]) {
    assert.deepEqual(rulesOf(topic, records()).filter(row => row[0] === "record-state/film-step"), [], `${topic}: no position claim`);
  }
  /* The offer beside a true position is not an act; a real act beside it still is. */
  assert.ok(removedOf("Since we are in Film Notes, I accepted the notes for you.", records()).length > 0);
  /* Review r9: a true position never covers another claim in its clause, before or after it, and "the film is in motion" is not a position. */
  for (const sentence of ["We are in Film Notes now that you put your stamp on the pitches.", "The pitches made the cut now that we are in Film Notes.", "You put your stamp on the pitches since we are in Film Notes."]) {
    assert.ok(removedOf(sentence, records()).length > 0, `${sentence}: removed`);
  }
  assert.deepEqual(removedOf("The film is in motion, even when she sits still.", records()), []);
  assert.deepEqual(rulesOf("The film is at the Look step.", records()).find(row => row[0] === "record-state/film-step"), ["record-state/film-step", false, "position-not-current"]);
  /* Review r9: the name after a step number is the model's free text; it is never recorded. */
  const leak = directorCheckedModelText("We are at step 2: Mara drowns in the lake.", records());
  assert.ok(leak.removed.length > 0);
  assert.ok(!JSON.stringify(directorClaimVerdicts(leak).map(row => [row.statement.basis, directorClaimVerdictEvidence(row.statement, records())])).toLowerCase().includes("drowns"));
});

test("an instruction is not an assertion, and it does not promote an undecided record: \"Treat the pitches as chosen\"", () => {
  const none = records({ pitchTitles: { A: "Dawn", B: "Ink" }, validPitchLetters: ["A", "B"] });
  const rows = directorCheckedModelText("Treat the pitches as chosen.", none).removed;
  assert.deepEqual(rows.map(row => [row.kind, row.basis.rule, row.basis.reason]), [["promotion", "promotion/instruction-presumes-decision", "decision-not-recorded"]],
    "removed as an instruction presenting an undecided record as the film's decision, not as a claim it happened");
  const chosen = records({ pitchTitles: { A: "Dawn", B: "Ink" }, validPitchLetters: ["A", "B"], currentChoice: "B" }, { pitch: { chosen: "B", words: "Pitch B is chosen." } });
  assert.deepEqual(removedOf("Treat pitch B as chosen.", chosen), [], "consistent with the records: kept");
  assert.deepEqual(removedOf("Choose one of the pitches.", none), [], "an instruction that presumes nothing");
});

/* ── 4. what a verdict compared ───────────────────────────────────────────────────────────────────────────────────── */

test("a Film step verdict names the step it compared; every subject is resolved; rule-only and not-captured evidence say so", () => {
  const [step] = directorSentenceStatements("Since we are in Film Notes, we can define this tonal arc now.", records()).filter(row => row.basis.rule === "record-state/film-step");
  assert.deepEqual(step.subjects, ["step"]);
  const [entry] = directorClaimVerdictEvidence(step, records());
  assert.deepEqual([entry.owner, entry.ref, entry.read], ["Film step card", "film-step", "read"]);
  assert.match(entry.holds, /^step 1 of 7: Story \/ .*Film notes \(the words: position \(notes\)\)$/);
  assert.equal(directorClaimVerdictEvidence(step, records({}, { step: null }))[0].read, "unread");
  /* Several subjects: each is resolved from the same captured records. */
  const [act] = directorSentenceStatements("I accepted the notes, the pitches and the story for you.", records()).filter(row => row.kind === "director-action");
  assert.deepEqual(directorClaimVerdictEvidence(act, records()).map(row => [row.ref, row.read]), [["planning:film-notes", "read"], ["planning:film-look", "read"], ["pitch", "read"], ["story", "read"]],
    "\"the pitches\" names the look step and the pitch record: both compared");
  /* No subject: the rule read only the words; a session rule names the artist's turns; no basis: not captured. */
  assert.deepEqual(directorClaimVerdictEvidence({ kind: "director-action", sentence: "I queued it.", subjects: [], supported: false, basis: { rule: "director-action/act-verb", reason: "action-claimed" } }, records())
    .map(row => [row.owner, row.read]), [["rule only", "none"]]);
  assert.deepEqual(directorClaimVerdictEvidence({ kind: "session", sentence: "x", subjects: [], supported: false, basis: { rule: "session/boundary", reason: "no-away-in-artist-words" } }, records(), { artistTurns: ["a", "b"] })
    .map(row => [row.ref, row.read, row.holds]), [["artist-turns", "read", "2 artist turns read"]]);
  assert.equal(directorClaimVerdictEvidence({ kind: "record-state", sentence: "x", subjects: ["story"], supported: false }, records())[0].read, "not-captured");
  /* Live-227 journey N3: a decision credited to the artist with no record named was compared with the artist's own words. */
  const [decided] = directorSentenceStatements("The artist has decided what Mara is afraid of and how the light changes.", records()).filter(row => row.kind === "artist-decision");
  assert.deepEqual(directorClaimVerdictEvidence(decided, records()).map(row => [row.owner, row.ref, row.read]), [["the artist's own words", "artist-words", "read"]]);
  /* A record named that the ledger does not hold is missing, not unread. */
  assert.equal(directorClaimEvidence("stage:film-cast", records()).read, "missing");
  assert.equal(directorClaimEvidence("deliveries", records()).read, "unread");
});

/* ── the real request path ────────────────────────────────────────────────────────────────────────────────────────── */

test("the real request path: the model never reads the stand-in as its own turn, its imitation is removed, the history is unchanged and the trace shows what was compared", async (context) => {
  const store = await import("@/lib/projects/store");
  const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const server = await import("@/lib/director/turn-trace-server");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const created = await store.createProject({ name: `Notice ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Mara stands on the old jetty at dawn and waits for a boat that never comes.", treatment: "Mara waits on the jetty at dawn. The boat does not come." });
  const project = await store.getProject(created.id);
  const asked = "Accept the notes and tell me what the ending should feel like.";
  await appendDirectorMessage(project.id, { role: "user", text: asked });
  const stored = withheldRow(); const { id: _id, ts: _ts, ...row } = stored;
  await appendDirectorMessage(project.id, row);
  const quote = `You wrote "${NOTICE}" — what did that mean?`;
  await appendDirectorMessage(project.id, { role: "user", text: quote });
  const before = (await readDirectorMessages(project.id)).map(message => [message.id, message.role, message.text]);
  const seen = [];
  let answer = "Her fear is that the waiting will be for nothing.";
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.push(JSON.parse(init.body).messages); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  const say = async (text) => (await (await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, shotId: null, requestId: `r9-${randomUUID()}` }) }), { params: Promise.resolve({ projectId: project.id }) })).json());
  const kept = await say("What is she afraid of?");
  assert.equal(kept.assistantMessage.text, answer, "an ordinary creative answer, delivered as written");
  const messages = seen.at(-1);
  assert.ok(messages.length > 0, "the model was called");
  assert.ok(!messages.some(message => message.role === "assistant" && message.content.includes("withheld that answer")), "the stand-in is no assistant turn");
  assert.ok(messages.some(message => message.role === "user" && message.content === quote), "the artist's quotation is kept verbatim");
  assert.ok(messages.some(message => message.role === "user" && message.content === asked), "the artist's turn the stand-in answered is kept");
  /* The artist's first 60 characters identify the turn; the rest of their words stand in their own turn above. */
  assert.match(messages[0].content, /Studio records, not dialogue[^\n]*"Accept the notes and tell me what the ending should feel lik…"[^\n]*withheld by the Studio because the project's records changed/,
    "the event is named in the Studio's voice, outside the dialogue");
  /* The imitation is removed by the delivery owner, even though a withholding is recorded earlier in this conversation. */
  answer = NOTICE;
  const imitated = await say("What is she afraid of, really?");
  assert.ok(!imitated.assistantMessage.text.includes("withheld that answer"), imitated.assistantMessage.text);
  assert.ok(imitated.assistantMessage.conversation.reading.removed?.some(row => row.kind === "forged-status"));
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  const traceId = cockpitDb().prepare("SELECT id FROM director_turn_traces WHERE assistant_message_id = ?").get(imitated.assistantMessage.id).id;
  const trace = server.readDirectorTurnTrace(traceId);
  const verdict = trace.events.find(event => event.kind === "claims.verdict" && event.data.rule === "forged-status/delivery-event");
  assert.deepEqual([verdict.data.reason, verdict.data.result, verdict.data.evidenceRefs?.[0], verdict.data.evidenceReads?.[0]], ["this-reply-is-delivered", "unsupported", "deliveries", "read"]);
  assert.match(verdict.data.evidenceHoldsAll[0], /^1 earlier reply not delivered: withheld \(source-changed\) \d\d:\d\d UTC$/);
  assert.ok(!JSON.stringify(trace).includes("withheld that answer"), "no rejected words reach the trace");
  /* A true account of the earlier withholding is delivered. */
  answer = "The answer to your earlier question about the ending was withheld because the project's records changed while it was being written. Ask it again whenever you like.";
  /* (A question the route sends to the model; "why didn't you answer…" is routed to the records, which is not under test here.) */
  const explained = await say("What is she afraid of, in the end?");
  assert.equal(explained.assistantMessage.text, answer);
  /* The stored history is unchanged: every earlier row, word for word. */
  const after = (await readDirectorMessages(project.id)).map(message => [message.id, message.role, message.text]);
  assert.deepEqual(after.slice(0, before.length), before);
});

test("the trace records what each verdict compared: every subject up to the bound and the rest counted, the step, and an unresolved result as unresolved", async () => {
  const server = await import("@/lib/director/turn-trace-server");
  const opened = server.beginDirectorTurnTrace({ surface: "project-conversation", projectId: null, origin: "experiment" });
  const text = "I accepted the notes, the pitches, the story, the cut and shot 1 for you. Since we are in Film Notes, we can define this tonal arc now. The story as written does not explicitly state why Mara leaves the house.";
  await opened.run(async () => { directorCheckedModelText(text, records()); });
  opened.handle.finish({ httpStatus: 200 });
  await new Promise(resolve => setImmediate(() => setImmediate(resolve)));
  const events = server.readDirectorTurnTrace(opened.handle.id).events.filter(event => event.kind === "claims.verdict");
  const act = events.find(event => event.data.rule === "director-action/act-verb");
  assert.equal(act.data.subjects.length, 6, "notes, look step, pitch, story, cut, shot 1");
  assert.deepEqual(act.data.evidenceRefs, ["planning:film-notes", "planning:film-look", "pitch", "story"]);
  assert.equal(act.data.evidenceOmitted, 2);
  assert.equal(act.data.evidenceReads.length, 4);
  const step = events.find(event => event.data.rule === "record-state/film-step");
  assert.deepEqual([step.data.subjects, step.data.evidenceRefs, step.data.evidenceOwners, step.data.result], [["step"], ["film-step"], ["Film step card"], "supported"]);
  const unresolved = events.find(event => event.data.rule === "source-claim/absent-explanation");
  assert.deepEqual([unresolved.data.result, unresolved.data.treatment], ["unresolved", "retained"]);
  assert.match(unresolved.label, /^Unresolved, delivered as an interpretation/);
  assert.ok(!JSON.stringify(events).includes("Mara leaves"), "no model words in the trace");
});

test("the first conversation's window leaves a withheld or failed stand-in out and keeps the artist's turn", async () => {
  const store = await import("@/lib/projects/store");
  const { directorStarterMessages, directorTurn } = await import("@/lib/director/conversation-server");
  const created = await store.createProject({ name: `Starter ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  const project = await store.getProject(created.id);
  const offline = { id: "a1", role: "assistant", ts: "2026-11-29T02:00:01.000Z", text: "The Director’s language model is offline right now, so I can’t reply to your words yet. They are saved in this conversation.",
    conversation: { kind: "reply", source: "advisor", starter: { version: 1, reflection: null, questions: [] },
      reading: { mode: "creative", modelInvoked: false, status: "failed", sources: [], validation: [], provenance: { version: 1, path: "first-conversation", delivery: { delivered: false, withheldBy: [] } } } } };
  const turns = [artist("A woman waits on a jetty at dawn.", "2026-11-29T02:00:00.000Z"), offline].map(directorTurn);
  const messages = directorStarterMessages({ project, text: "She waits for a boat that never comes.", turns, window: turns, draftTitle: null, library: { characters: [], locations: [] }, actions: [] });
  assert.ok(!messages.some(message => message.role === "assistant" && message.content.includes("offline")), "the offline stand-in is no Director turn");
  assert.ok(messages.some(message => message.role === "user" && message.content === "A woman waits on a jetty at dawn."));
});
