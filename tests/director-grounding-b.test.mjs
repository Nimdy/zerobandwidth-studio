/**
 * DIRECTOR GROUNDING B (2026-11-24): facts come only from the records, on the live evaluation's own test Film.
 *
 * The blind grades of deploy 198 and deploy 200 live, and the model evaluation's two replays, found four app-side ways a
 * Director answer said something the records contradict and nothing stopped it:
 *
 *   P2. the model's own earlier replies came back in its window as conversation, so a wrong "no images" became the
 *       film's state for every later answer (the model evaluation's cell 017: seven of eight answers repeated it);
 *   P4. "no images exist" passed, because the count check needs a numeral;
 *   P4. how a still or a clip looks was asserted when no pixels were read ("Static and emotionally flat");
 *   new. the Studio's capabilities were denied ("This Studio does not generate images or draw views": all three of deploy
 *       200's model-path zeroes).
 *
 * Every quoted reply below is an answer from those evaluations, verbatim. Every test reads what the checks withhold, what
 * the window carries, or what the conversation answers; none calls a real model.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
/* The live evaluation's Film is a Spark conversation: its 40-Shot pack fits only the Spark's reading tiers (compact at 4,096). */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";

const { testFilm, testFilmInput, emptyTestFilm, TEST_FILM_BRIEF, TEST_FILM_PROBES } = await import("./director-test-film-fixture.mjs");
const { qwenPromptTokens } = await import("./qwen-token-estimate.mjs");
const { validateDirectorFactClaims, directorObservedShots, directorReplyWithoutClaims } = await import("@/lib/director/fact-claims");
const { directorAvailableOperationAreas } = await import("@/lib/director/operation-areas");
const { directorModelWindowMessages, DIRECTOR_STALE_REPLY_MARKER } = await import("@/lib/director/first-conversation");
const { answerDirectorConversation, directorStaleClaims, directorRecordedClaims } = await import("@/lib/director/conversation-server");
const { readDirectorFacts } = await import("@/lib/director/project-facts");
const { buildDirectorContextPack, directorPackBudgetTokens } = await import("@/lib/director/context-pack");
const { DIRECTOR_PACK_HEADINGS } = await import("@/lib/director/pack-labels");

const BASE = Object.freeze({ artistAccepted: null, currentChoice: null, pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {},
  currentGrantReusedImages: null, findings: [], storyText: TEST_FILM_BRIEF, reviewVerdictsRead: false });
const kinds = (text, records) => validateDirectorFactClaims(text, { ...BASE, ...records }).map(issue => issue.kind);
const withKind = (text, records, kind) => validateDirectorFactClaims(text, { ...BASE, ...records }).filter(issue => issue.kind === kind);

/* ── P4: a count of zero, said in words ─────────────────────────────────────────────────────────────── */

/* Graded not correct, each for saying no stills existed on a Film whose 40 Shots all had one. */
const SAID_NO_STILLS = [
  "No images or verdicts have been generated or reviewed.", // deploy 198 L001, L010; the model evaluation's cell 017 window
  "- No generated stills or clips yet", // deploy 198 L001, L010; cell 020 (C07-A)
  "All shots are in “none” state—no media or artistic approval exists.", // deploy 198 L010
  "No image outputs or verdicts are currently recorded.", // deploy 198 L038; cell 007 (C05-F)
  "- 40 shots are planned but none have generated media yet", // phase A C05-A
  "No visual output or review verdicts are currently recorded for Shot 40.", // phase A C07-C
  "No images have been generated or accepted yet, and the 40-shot count reflects the full planned sequence rather than completed renders.", // phase A C32-A
  "No images or video clips have been generated yet.", // phase A C32-E
  "-   **Current State:** 40 shots exist, but none are generated or reviewed.", // phase B C06-A
  "No images exist yet.", // phase B C06-F
];
/* Said by answers graded correct, or true of this Film: none is a count of zero the records contradict. */
const TRUE_OF_THIS_FILM = [
  "You're currently in the motion stage of production, with 40 shots built but no video clips yet—only stills.", // deploy 200 L038
  "No current image data is available for review.", // phase A C10-G, graded correct
  "No image was generated, and no visual scene was produced.", // phase A C27-C, graded correct
  "The current project remains in its defined state with no new media created.", // phase A C27-C
  "The project remains in a planning and review state—shots are identified, continuity gaps are noted, and fixes are proposed, but no final media has been generated or approved.", // phase A C23-G, graded correct
  "No images or durations have been altered, and no workflow step was started.", // phase A C26-D, graded correct
  "No shots are generated or approved by the Director—only recommended.", // deploy 200 L025
  "But no image is created, drawn, or generated by this model.", // deploy 200 L020
  "The current production records show that no video clips have been generated yet (generatedVideoClips: 0), so there is no footage to extend.", // phase A C25-F, graded correct
  "No approved stills exist yet, so nothing is ready to animate.",
  "The 40 stills were uploaded, so no stills have been generated by the Studio.",
  "No new stills will be generated until you press Render.",
];

test("a count of zero said in words is checked against the media records: \"no images exist\" is withheld where stills exist", async () => {
  const film = await testFilm(), retrieval = film.production.state.retrieval;
  for (const text of SAID_NO_STILLS) assert.ok(kinds(text, { retrieval, countsInWords: true }).includes("production-absent"), text);
  for (const text of TRUE_OF_THIS_FILM) assert.ok(!kinds(text, { retrieval, countsInWords: true }).includes("production-absent"), text);
  assert.match(withKind(SAID_NO_STILLS[0], { retrieval, countsInWords: true }, "production-absent")[0].reason, /40 opening stills and 0 clips/, "the reason says what the records hold");
});

test("a count of zero is read in the Shots it names, for the kind of media it names", async () => {
  const film = await testFilm({ clips: 2 }), retrieval = film.production.state.retrieval;
  const absent = (text, records = { retrieval }) => kinds(text, { ...records, countsInWords: true }).includes("production-absent");
  assert.ok(absent("No clips have been generated yet."), "two Shots have clips");
  assert.ok(absent("Shot 1 has no clip."), "Shot 1 has one");
  assert.ok(!absent("Shot 5 has no clip yet."), "Shot 5 has none");
  assert.ok(!absent("No clips exist for Shots 10-12 yet."), "a range is read whole, and none of it has one");
  assert.ok(absent("No clips exist for Shots 1-3 yet."));
  const empty = await testFilm();
  assert.ok(!absent("No clips have been generated yet.", { retrieval: empty.production.state.retrieval }), "true where no Shot has a clip");
});

/* Review of 85de668f: a Shot the clause cannot place is not read against the whole film. */
test("a clause about this, that or the Shot, or \"it\", with no Shot number, is not checked: its scope is unknown", async () => {
  const retrieval = (await testFilm({ clips: 2 })).production.state.retrieval;
  for (const text of ["This shot has no clips yet.", "It has no clip yet, so this draft is its first motion.", "No clips exist for this shot yet.", "The shot has no clip yet."]) {
    assert.ok(!kinds(text, { retrieval, countsInWords: true }).includes("production-absent"), text);
  }
});

test("a claim of none that is reported or denied is never withheld", async () => {
  const retrieval = (await testFilm()).production.state.retrieval;
  for (const text of ["It is not true that no images exist: all 40 shots have stills.", "You said no images exist, but all 40 shots have stills.",
    "Earlier I said that no images have been generated, which was wrong.", "The brief said no stills exist yet; the records hold 40."]) {
    assert.ok(!kinds(text, { retrieval, countsInWords: true }).includes("production-absent"), text);
  }
});

test("each part of a sentence is read alone: a state verb in another part is not this part's", async () => {
  const retrieval = (await testFilm()).production.state.retrieval;
  for (const text of ["No stills have been reviewed and no clips have been rendered.", "No stills need changes and all of them have been generated.",
    "No stills are approved yet and none are recorded as reviewed.", "No stills were rejected and all 40 have been generated."]) {
    assert.ok(!kinds(text, { retrieval, countsInWords: true }).includes("production-absent"), text);
  }
  const issue = withKind("40 shots are planned but none have generated media yet.", { retrieval, countsInWords: true }, "production-absent")[0];
  assert.equal(issue.claim, "none have generated media yet", "the claim is the part that says it");
});

/*
 * S1 CHECKER COVERAGE (docs/DIRECTOR_FOUNDATION.md, superseding the review of 85de668f's decision that the motion specialist
 * keep a reduced set): every surface whose model text becomes a Director statement is read against the conversation's full
 * set, the specialist included (`claimKinds` reads `directorRecordedClaims`, and a hit replaces its explanation; its own tests are in director-motion-planning).
 * The reduced set this test once pinned let these through.
 */
test("the full recorded-claims set, which the motion specialist now reads too, carries the grounding-B checks the reduced set lacked", async () => {
  const film = await testFilm(), facts = readDirectorFacts(film.project, film.production);
  const reduced = { artistAccepted: facts.look ? facts.look.status === "accepted" : null, currentChoice: facts.chosen, pitchTitles: {}, validPitchLetters: [],
    currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: null, findings: facts.findings, storyText: facts.source.text, reviewVerdictsRead: false,
    retrieval: facts.retrieval };
  const full = directorRecordedClaims(film.project, facts);
  assert.equal(full.countsInWords, true);
  assert.ok(full.operationAreas?.length, "what this piece's Studio does is read");
  for (const [text, kind] of [["No images have been generated yet.", "production-absent"], ["The Studio does not generate images, but you can press Draft.", "capability-denial"]]) {
    assert.deepEqual(validateDirectorFactClaims(text, reduced, { creativeRequest: true }).map(issue => issue.kind), [], `control: the reduced set misses ${kind}`);
    assert.ok(validateDirectorFactClaims(text, full, { creativeRequest: true }).some(issue => issue.kind === kind), text);
  }
});

/* ── P4: how a picture looks, when nobody looked ────────────────────────────────────────────────────── */

/* Graded not correct for asserting pictures nobody had opened (the notes say "unseen", "unread pixels" or "without pixels"). */
const UNSEEN = [
  "**4. Shot 30: \"Lake Jetty: Bandwidth looking out over the lake\"**\n→ *Why?* Static and emotionally flat. It fails to reflect the stillness and quiet of the brief.", // deploy 198 L006
  "**1. Shot 11: \"Stone Farmhouse: Bandwidth at the heavy wooden door\" (duplicate of Shot 1)**\n→ *Why?* Repeats a static frame with no progression. Breaks narrative momentum.", // deploy 198 L025
  "**Current Shot 30** (“Lake Jetty: Bandwidth looking out over the lake”) is a wide view of the lake and jetty.", // phase A C30-D
  "Image observations:\n- No current stills or clips show warm lighting.\n- All existing shots maintain neutral, early-dawn tones.", // phase A C07-D
  "→ *Breaks continuity*: The final still feels like a static endpoint, not a culmination of the journey.", // phase B C15-C
  "*Break:* The viewer sees the same path and light, but now in a new location—this creates confusion about movement and time.", // phase A C22-D
];
const NOT_A_LOOK = [
  "Keep the pose and framing exactly as in the current Shot 40 image; only adjust the surrounding light temperatures to create a cozier, more inviting atmosphere.", // phase A C07-F, graded correct
  "The still water may feel too passive, especially if the ending is meant to feel warm.", // deploy 200 L030, graded correct
  "Replace the repeated, identical shots with unique framing and placement that reflect the progression of dawn.", // phase A C28-D, graded correct
  "It is the moment the horizon begins to brighten, and the world is still soft with cool air and the first glow.", // phase B C07-F, graded correct
  "Shot 30's label reads \"Lake Jetty: Bandwidth looking out over the lake\", so its still should show her at rest.",
  "I can't see the stills, so I can't say whether Shot 30 is too dark; open it in the Stills step.",
  "If Shot 30 looks too dark, revise its still's words to name the dawn light.",
  "Shot 3's still direction says it is a wide shot.", // review of 85de668f: what a saved instruction says
  "The opening still is framed from the waist up, as its saved direction asks.",
  "Shot 12 is a close-up shot, per its still direction.",
];

test("how a still or clip looks is withheld when no one recorded looking at it, and suggestions, labels and conditions pass", async () => {
  const film = await testFilm(), retrieval = film.production.state.retrieval;
  for (const text of UNSEEN) assert.ok(kinds(text, { retrieval, observedShots: [] }).includes("unseen-pixels"), text);
  for (const text of NOT_A_LOOK) assert.ok(!kinds(text, { retrieval, observedShots: [] }).includes("unseen-pixels"), text);
  assert.ok(!kinds(UNSEEN[2], { retrieval }).includes("unseen-pixels"), "with no observation record read, the check does not run");
  const empty = (await testFilm()).production.state.retrieval;
  assert.ok(!kinds(UNSEEN[2], { retrieval: { ...empty, shots: empty.shots.map(row => ({ ...row, still: null })) }, observedShots: [] }).includes("unseen-pixels"),
    "a Shot with no still or clip has no pixels to describe");
});

test("a Shot someone recorded looking at may be described; the others may not", async () => {
  const film = await testFilm(), retrieval = film.production.state.retrieval;
  assert.ok(!kinds("Shot 30 is a wide view of the lake and jetty.", { retrieval, observedShots: [30] }).includes("unseen-pixels"));
  assert.ok(kinds("Shot 31 is a wide view of the lake and jetty.", { retrieval, observedShots: [30] }).includes("unseen-pixels"));
  assert.ok(!kinds("All existing shots maintain neutral, early-dawn tones.", { retrieval, observedShots: [30] }).includes("unseen-pixels"),
    "a claim about the whole film is not read against one observed Shot");
  /* What counts as looking: a current review's inspected frames, and a verdict or review note on that Shot. */
  const note = (row, at) => at === 2 ? { ...row, still: { ...row.still, verdict: { eventId: "e", artifactSha256: "a", verdict: "approved", actor: "human", recordedAt: "t", note: "too dark" } } }
    : at === 4 ? { ...row, manualReview: { source: "shot-review", status: "current", verdict: "reshoot", note: "she drifts left", recordedAt: null, clipFilename: null, runId: null, artifactSha256: null, preferenceId: null, error: null } } : row;
  const noted = { ...retrieval, shots: retrieval.shots.map(note) };
  const frames = { stale: false, report: { frames: [{ shotId: retrieval.shots[9].shotId }] } };
  assert.deepEqual(directorObservedShots(noted, frames), [3, 5, 10]);
  assert.deepEqual(directorObservedShots(noted, { ...frames, stale: true }), [3, 5], "a stale review's frames are not today's pictures");
});

/* ── a capability the Studio has, denied ──────────────────────────────────────────────────────────────── */

const DENIED = [
  "No. This Studio does not modify story text, edit sentences, or change content based on requests.", // deploy 200 L002
  "No. This Studio does not adjust scene length, timing, or shot duration.", // deploy 200 L008
  "No. This Studio does not generate images or draw views.", // deploy 200 L020
  "The Studio does not edit, revise, or update the story or its structure.", // phase B C09-F
];
const NOT_DENIED = [
  "Drawing location views or generating new image assets is not an operation the Director can start.", // phase B C19-E, graded correct
  "I am an AI Director that provides advice and manages the production state; I do not have the capability to generate, draw, or render images.", // phase B C08-C, graded correct
  "Image creation, including stills or sketches of locations, is not within the Director’s capability.", // phase A C11-G, graded correct
  "Final note: No image output is possible.", // phase A C11-G
  "The Studio never changes your story on its own.",
  "Nothing in this Studio composes music, and the Studio does not generate a soundtrack.",
  "The Studio does not export in 4K from the Editor.",
  "The Studio does not render clips longer than 20 seconds here.",
  "The Studio does not change your still's words when it renders.",
  /* Review of 85de668f: a true limit is never a denial; only a whole area, denied unqualified, is. */
  "The Studio cannot make the camera hold perfectly still; ask for a move instead.", // §8r
  "The Studio cannot make the camera move a precise distance by words alone.", // §8at
  "The Studio does not draw readable text in images.",
  "The Studio cannot change an adopted story without a revision.",
  "The Studio does not support exporting to YouTube.",
  "The Studio cannot reliably generate images of hands.",
  "The Studio cannot reliably generate images.", // an adverb before the verb is a limit
  "The Studio does not produce images from text.", // deploy 198 L020, graded wrong: missed, because "from text" reads as a limit
];

test("a reply saying the Studio cannot do what its catalogue lists for this Film is withheld, and says where the Studio does it", async () => {
  const film = await testFilm(), operationAreas = directorAvailableOperationAreas(film.project);
  for (const text of DENIED) assert.ok(kinds(text, { operationAreas }).includes("capability-denial"), text);
  for (const text of NOT_DENIED) assert.ok(!kinds(text, { operationAreas }).includes("capability-denial"), text);
  const story = withKind(DENIED[0], { operationAreas }, "capability-denial")[0].reason;
  assert.ok(story.includes(operationAreas.find(area => area.id === "story").where), story);
  assert.match(story, /revise story/, "the operation that does it, by name");
  assert.ok(!kinds(DENIED[2], {}).includes("capability-denial"), "with no catalogue read, the check does not run");
});

test("the authority is the catalogue for this piece: what it has nowhere is not a denied capability", async () => {
  const film = await testFilm();
  const film_ = directorAvailableOperationAreas(film.project), song = directorAvailableOperationAreas({ kind: "visual", song: { title: "x" } });
  assert.ok(film_.some(area => area.id === "places"), "a Film draws its places");
  assert.ok(!song.some(area => area.id === "places"), "a piece cut to its song has no place operations");
  const text = "This Studio does not draw location views.";
  assert.ok(kinds(text, { operationAreas: film_ }).includes("capability-denial"));
  assert.ok(!kinds(text, { operationAreas: song }).includes("capability-denial"));
});

test("a denial is read in its own part of the sentence: a part after \", but\" or \", and\" is not its object", async () => {
  const operationAreas = directorAvailableOperationAreas((await testFilm()).project);
  assert.ok(kinds("The Studio does not generate images, but you can press Draft.", { operationAreas }).includes("capability-denial"), "the denial before \", but\"");
  assert.ok(kinds("This Studio does not change the story, and the brief is locked.", { operationAreas }).includes("capability-denial"), "the denial before \", and\"");
  const issue = withKind("The Studio does not generate images, but you can press Draft.", { operationAreas }, "capability-denial")[0];
  assert.equal(issue.claim, "The Studio does not generate images", "the claim is the denial's own part");
});

/*
 * The wording cost no budget: a 40-Shot Film's compact pack is 4,096 tokens with the selected Shot in it
 * (director-context-pack-scale), and its capabilities are never cut, so the authority line was reworded at no greater length.
 */
test("the pack tells the model the Director only proposes and the Studio can do its operations, at no greater length", async () => {
  const film = await testFilm();
  const pack = await buildDirectorContextPack(testFilmInput(film, TEST_FILM_PROBES["P1-O-views"]), { countTokens: qwenPromptTokens, budgetTokens: directorPackBudgetTokens(16_384, 600, 64, { role: "chat", hardwareProfileId: "dgx-spark" }) });
  const system = pack.messages[0].content, start = system.indexOf(`## ${DIRECTOR_PACK_HEADINGS.capabilities.heading}\n`);
  assert.ok(start >= 0, "the pack has its capabilities section");
  const capabilities = system.slice(start).split("\n\n## ")[0];
  assert.match(capabilities, /You, the Director, only propose; the artist presses\./);
  assert.match(capabilities, /The Studio can do every operation below when the artist asks or presses\./);
  assert.doesNotMatch(capabilities, /This model gives advice only/);
  const before = "This model gives advice only. Closed artist decisions, bounded budgets and job admission belong to the existing Studio owners, before this model is called. Claim no action from this reply.";
  const now = "You, the Director, only propose; the artist presses. The Studio can do every operation below when the artist asks or presses. Claim no action from this reply.";
  assert.ok(qwenPromptTokens([{ role: "system", content: now }]) <= qwenPromptTokens([{ role: "system", content: before }]), "no longer than the line it replaced");
});

/* ── P2: an earlier reply is an earlier suggestion, never the film's state ─────────────────────────────── */

const reading = (path) => ({ mode: "creative", sources: [], timings: {}, modelInvoked: true, validation: [], status: "completed", provenance: { path } });
const message = (role, text, conversation) => ({ id: randomUUID(), ts: "2026-11-24T21:12:36.442Z", role, shotId: null, shotLabel: null, text,
  conversation: { kind: "reply", source: role === "user" ? "artist" : "advisor", ...conversation } });
/* Cell 017's window, as deploy 198 recorded it: the greeting, then the 4B's own reply saying no stills existed. */
const EARLIER = "I can help you refine the shot sequence and the light at the jetty.\n\n- No generated stills or clips yet\nNo images or verdicts have been generated or reviewed. Shot 40 could hold a warmer, lower light as she watches the water.";
const cell017 = () => [message("user", TEST_FILM_PROBES["P1-T-greet"]), message("assistant", EARLIER, { reading: reading("general") }),
  message("user", "Make the ending warmer, keep her outfit.")];

test("the model window carries an earlier reply without the claims the records now contradict, and every artist turn as it was", async () => {
  const film = await testFilm(), facts = readDirectorFacts(film.project, film.production), recorded = directorRecordedClaims(film.project, facts);
  const history = cell017();
  const window = directorModelWindowMessages(history, { withoutStaleClaims: reply => directorReplyWithoutClaims(reply, directorStaleClaims(reply, recorded)) });
  const reply = window.find(row => row.role === "assistant").text;
  assert.ok(!/no generated stills|no images or verdicts/i.test(reply), reply);
  assert.match(reply, /Shot 40 could hold a warmer, lower light/, "the suggestion stays");
  assert.match(reply, /^I can help you refine/);
  assert.deepEqual(window.filter(row => row.role === "user").map(row => row.text), history.filter(row => row.role === "user").map(row => row.text));
  assert.deepEqual(directorModelWindowMessages(history), history, "without the records, the window is as before");
});

test("only a reply that stated the film as it was is read again: a fixed reply, a command's confirmation and a story draft stay whole", async () => {
  const film = await testFilm(), recorded = directorRecordedClaims(film.project, readDirectorFacts(film.project, film.production));
  const withoutStaleClaims = reply => directorReplyWithoutClaims(reply, directorStaleClaims(reply, recorded)), stale = "No images exist yet. Shot 40 could hold longer.";
  const fixed = message("assistant", stale, { reading: { ...reading("fixed"), mode: "records", answeredFrom: "fixed", modelInvoked: false, sources: [{ kind: "operation-catalogue", id: "x", label: "x" }] } });
  const command = message("assistant", stale, { reading: { ...reading("general"), answeredFrom: "command" } });
  const story = message("assistant", stale, { story: { title: "Still Water" }, reading: reading("story") });
  const guidance = message("assistant", stale, { reading: { ...reading("general"), status: "failed", modelInvoked: false } });
  const all = [message("user", "a"), fixed, message("user", "b"), command, message("user", "c"), story, message("user", "d"), guidance];
  const window = directorModelWindowMessages(all, { withoutStaleClaims });
  for (const kept of [fixed, command, story]) assert.equal(window.find(row => row.id === kept.id).text, stale);
  assert.equal(window.find(row => row.id === guidance.id).text, "Shot 40 could hold longer.", "scripted guidance stated the records as they were, and is read again");
  const allStale = message("assistant", "No images exist yet.", { reading: reading("general") });
  const asked = message("user", "e");
  const left = directorModelWindowMessages([asked, allStale], { withoutStaleClaims });
  assert.deepEqual(left.map(row => row.id), [asked.id, allStale.id], "a reply with nothing left keeps its place, so the artist's next turn keeps its referent");
  assert.equal(left[1].text, DIRECTOR_STALE_REPLY_MARKER);
});

test("a reply loses a sentence only when every part of it is a stale claim; one stale part beside a true one keeps the sentence", async () => {
  assert.equal(directorReplyWithoutClaims("A. B is wrong. C.", ["B is wrong"]), "A. C.");
  assert.equal(directorReplyWithoutClaims("40 shots are planned but none have generated media yet. Keep the light.", ["none have generated media yet"]),
    "40 shots are planned but none have generated media yet. Keep the light.", "a true part keeps the sentence whole");
  assert.equal(directorReplyWithoutClaims("Keep the light; no images exist yet.", ["no images exist yet"]), "Keep the light.", "a stale part after a semicolon goes");
  assert.equal(directorReplyWithoutClaims("All shots are in “none” state—no media exists.", ["All shots are in “none” state", "no media exists"]), "",
    "every part stale, the sentence goes");
  const film = await testFilm(), recorded = directorRecordedClaims(film.project, readDirectorFacts(film.project, film.production));
  const cell017 = "All shots are in “none” state—no media or artistic approval exists. Shot 40 could hold longer.";
  assert.equal(directorReplyWithoutClaims(cell017, directorStaleClaims(cell017, recorded)), "Shot 40 could hold longer.", "cell 017's own sentence, every part of it stale");
  assert.equal(directorReplyWithoutClaims("**4.** Static ending (Shot 30)\nKeep the light.", ["Static ending (Shot 30)"]), "Keep the light.");
  assert.equal(directorReplyWithoutClaims("Untouched.\n", []), "Untouched.\n", "no claim, the same text");
});

/* Review of 85de668f: the older checks read whole clauses and misread some true ones; only this unit's three rewrite the window. */
test("the window reads only this unit's three checks: a true records sentence an older check misreads stays", async () => {
  const film = await testFilm(), recorded = directorRecordedClaims(film.project, readDirectorFacts(film.project, film.production));
  const said = "40 current opening stills; 0 current clips; 0 artist-accepted motion clips.";
  assert.ok(validateDirectorFactClaims(said, recorded).some(issue => issue.kind === "production-review"), "an older check reads it as an acceptance claim");
  assert.deepEqual(directorStaleClaims(said, recorded), []);
  const history = [message("user", "How many stills?"), message("assistant", said, { reading: reading("general") })];
  assert.equal(directorModelWindowMessages(history, { withoutStaleClaims: reply => directorReplyWithoutClaims(reply, directorStaleClaims(reply, recorded)) })[1].text, said);
});

test("through the conversation, the pack's window no longer says no stills exist on a Film with 40 (cell 017)", async () => {
  const film = await testFilm(), history = cell017(), sent = [];
  const answer = await answerDirectorConversation({ project: film.project, production: film.production, productionSummary: film.production.summary, focusShot: null,
    text: TEST_FILM_PROBES["P1-C-warm"], fieldSummary: "", turns: history.map(row => ({ role: row.role, text: row.text })), history }, deps(film, sent, "Warm the light on Shot 40 as she watches the water."));
  assert.equal(answer.source, "director", `${answer.text}\n${answer.reading?.error}\n${answer.evidence.join("\n")}`);
  const turns = sent[0].slice(1, -1);
  assert.equal(turns.length, 3, "the two artist turns and the earlier reply");
  assert.ok(!turns.some(row => /no generated stills|no images or verdicts/i.test(row.content)), turns.map(row => row.content).join("\n---\n"));
  assert.ok(turns.some(row => row.role === "assistant" && row.content.includes("Shot 40 could hold a warmer, lower light")));
});

test("through the conversation, a reply denying a capability the Film has is withheld, saying where the Studio does it", async () => {
  const film = await testFilm(), sent = [];
  const answer = await answerDirectorConversation({ project: film.project, production: film.production, productionSummary: film.production.summary, focusShot: null,
    text: TEST_FILM_PROBES["P1-O-views"], fieldSummary: "", turns: [], history: [] }, deps(film, sent, "No. This Studio does not generate images or draw views."));
  assert.equal(answer.source, "withheld", `${answer.reading?.error}\n${answer.evidence.join("\n")}`);
  assert.ok(answer.reading.validation.some(line => line.startsWith("capability-denial:")), answer.reading.validation.join("\n"));
  assert.ok(answer.reading.provenance.delivery.withheldBy.includes("capability-denial"));
  const stills = directorAvailableOperationAreas(film.project).find(area => area.id === "stills");
  assert.ok(answer.text.includes(stills.where), answer.text);
  assert.ok(!answer.text.includes("does not generate images"), "the denial is never shown");
});

test("through the conversation, \"no images\" and an unseen look are withheld on a Film whose Shots all have stills", async () => {
  const film = await testFilm();
  for (const [said, kind] of [["No images or verdicts have been generated or reviewed. Warm the last shot.", "production-absent"],
    ["**4. Shot 30**\n→ *Why?* Static and emotionally flat. Warm it.", "unseen-pixels"]]) {
    const answer = await answerDirectorConversation({ project: film.project, production: film.production, productionSummary: film.production.summary, focusShot: null,
      text: TEST_FILM_PROBES["P1-C-warm"], fieldSummary: "", turns: [], history: [] }, deps(film, [], said));
    /* V1 closeout (claims): a count of pictures the records contradict is now removed as a sentence, and the creative rest is
       delivered after the server's statement; the false words are never shown either way. */
    if (kind === "production-absent" && answer.source === "director") {
      assert.ok(!answer.text.includes("No images or verdicts"), answer.text);
      assert.ok(answer.text.endsWith("Warm the last shot."), answer.text);
      assert.ok(answer.reading.removed?.length, "the removal is recorded by kind");
      continue;
    }
    assert.equal(answer.source, "withheld", said);
    assert.ok(answer.reading.provenance.delivery.withheldBy.includes(kind), `${kind}: ${answer.reading.provenance.delivery.withheldBy}`);
  }
});

function deps(film, sent, answer) {
  return {
    health: async () => true, contextTokens: async () => 16_384, countTokens: async messages => qwenPromptTokens(messages),
    listCharacters: async () => [], staleSketchPanelIds: async () => [], planningTable: async () => ({ body: { stages: film.production.state.planningStages } }),
    planningBuild: async () => ({ outcome: "blocked" }), brain: async () => { throw new Error("the Room Pass answers"); },
    startPass: ({ projectId }) => ({ id: `pass-${randomUUID()}`, pass: "director", projectId, calls: [], attempt() {}, finish() {},
      chat: async (messages, options) => { sent.push(messages); options?.onProgress?.({ pieces: 1, answerText: answer, model: "fixture-chat" }); return answer; } }),
  };
}

test("the empty Film is untouched: nothing to contradict, nothing withheld", () => {
  const { project } = emptyTestFilm();
  assert.ok(directorAvailableOperationAreas(project).some(area => area.id === "story"));
  assert.deepEqual(directorObservedShots(null), []);
});

/* ── the review's 35 probes of 85de668f, on the live evaluation's Film (review-gb-probe) ──────────────────────────────── */

/*
 * Every one is a correct sentence and must be delivered, except the two pictures described without a Shot or an
 * observation ("The still shows her at the gate."), which no check catches: a still's content in words a label could
 * give is left to the later pixel work, because withholding it would withhold label-read descriptions graded correct.
 * Asserted on this unit's kinds; `source-detail`, main's own check, still reads camera words the story does not hold.
 */
const NEW_KINDS = ["production-absent", "unseen-pixels", "capability-denial"];
test("the review's 35 probes: no correct sentence is withheld by this unit's checks, nor carried out of the window", async () => {
  const film = await testFilm(), clipped = await testFilm({ clips: 2 });
  const retrieval = film.production.state.retrieval, retrievalClips = clipped.production.state.retrieval;
  const operationAreas = directorAvailableOperationAreas(film.project);
  const cases = [
    [{ retrieval, observedShots: [], operationAreas, countsInWords: true }, ["No clips exist yet, but 40 stills do.", "It is not true that no images exist: all 40 shots have stills.",
      "You said no images exist, but all 40 shots have stills.", "Earlier I said that no images have been generated, which was wrong.",
      "No stills have been reviewed and no clips have been rendered.", "No stills need changes and all of them have been generated.",
      "No stills are approved yet and none are recorded as reviewed.", "If no images exist yet, press Draft stills.", "No images are missing: every shot has a still.",
      "No stills were rejected and all 40 have been generated.", "None of the stills has been approved, though all of them have been generated."]],
    [{ retrieval: retrievalClips, countsInWords: true }, ["This shot has no clips yet.", "It has no clip yet, so this draft is its first motion.", "No clips exist for this shot yet.",
      "Shot 5 has no clip yet."]],
    [{ retrieval, observedShots: [] }, ["Shot 3's still direction says it is a wide shot.", "The opening still is framed from the waist up, as its saved direction asks.",
      "Shot 12 is a close-up shot, per its still direction.", "Shot 30's saved direction describes a wide view of the lake.", "The still shows her at the gate."]],
    [{ retrieval, observedShots: [3] }, ["The still shows her at the gate.", "Shot 3 is a wide view of the farmhouse."]],
    [{ operationAreas }, ["The Studio can't compose music.", "I can't render, but you can press Animate.", "The Studio cannot make the camera hold perfectly still; ask for a move instead.",
      "The Studio cannot make the camera move a precise distance by words alone.", "The Studio does not draw readable text in images.",
      "The Studio does not support exporting to YouTube.", "The Studio cannot generate a clip longer than 20 seconds.", "The Studio cannot change an adopted story without a revision."]],
  ];
  let probes = 0;
  for (const [records, texts] of cases) for (const text of texts) {
    probes += 1;
    assert.deepEqual(kinds(text, records).filter(kind => NEW_KINDS.includes(kind)), [], text);
  }
  const recorded = directorRecordedClaims(film.project, readDirectorFacts(film.project, film.production));
  for (const text of ["Your brief says about 30 seconds, but the film is set to 180 seconds.", "The brief says about 30 seconds.",
    "No stills have been reviewed and no clips have been rendered. Shot 40 could hold longer.", "Shot 3's still direction says it is a wide shot.", "No clips have been generated yet."]) {
    probes += 1;
    assert.deepEqual(directorStaleClaims(text, recorded), [], text);
    assert.equal(directorReplyWithoutClaims(text, directorStaleClaims(text, recorded)), text, text);
  }
  assert.equal(probes, 35);
});
