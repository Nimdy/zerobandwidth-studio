/**
 * EVERY STATE FACT A REPLY STATES COMES FROM ITS OWNER; THE MODEL ONLY EXPLAINS (wave 2 step 3, owner requirements 1 and
 * 2). The cases are the U3 replay's own answers, read blind (`director-u3-audit-fixture.mjs`):
 *   - take 7's 35B answers stated version 3's planner checks as the film's current state, while version 4 was accepted
 *     without them (A018, A045, A063);
 *   - the length question was answered silently or from the brief by both models on the first conversation's path, and a
 *     reply called the brief's 30 seconds the film's length (A2b);
 *   - A072 invented completion mechanics, delivered once step 2's review fixed production-finished.
 * Each check is read against its owner: the planning versions, the saved length and the cut, the Editor's own press.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { validateDirectorFactClaims } = await import("@/lib/director/fact-claims");
const { directorHistoricalFindings, directorRecordedLengths } = await import("@/lib/director/conversation-server");
const { directorStatedLengthSeconds } = await import("@/lib/director/first-conversation");
const { directorOperationCatalogueText, directorUnsupportedOperationAsked } = await import("@/lib/director/operation-catalogue");
const { directorFilmInsideAsked } = await import("@/lib/director/film-limits");
const { FILM_COMPLETION_OWNER_WORDS, LEGACY_CUT_OWNER_WORDS, filmCompletionOwnerWords } = await import("@/lib/projects/project-cut-state");
const { projectExportSource } = await import("@/lib/projects/export-source");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { U3_AUDIT, TAKE7_SHOTS_FINDINGS } = await import("./director-u3-audit-fixture.mjs");
const { U3, U3_CORRECT } = await import("./director-u3-replay-fixture.mjs");
const { AB_CORRECT } = await import("./director-ab-blind-fixture.mjs");

const BASE = { artistAccepted: true, currentChoice: "A", pitchTitles: {}, validPitchLetters: [], currentProofs: {}, historicalProofs: {}, currentGrantReusedImages: null,
  storyText: "", reviewVerdictsRead: false, retrieval: null };
/* Take 7's film-shots key as its planning record holds it: version 3 a draft with its checks, version 4 accepted. */
const take7 = { state: { artifacts: [3, 4].map(version => ({ id: `shots-v${version}`, kind: "film.shots", key: "scene-winter", version,
  status: version === 4 ? "accepted" : "draft", findings: TAKE7_SHOTS_FINDINGS.filter(row => row.version === version).map(({ code, severity, message }) => ({ code, severity, message })) })) } };
const current = TAKE7_SHOTS_FINDINGS.filter(row => row.version === 4).map(({ code, severity, message }) => ({ code, severity, message }));
const kinds = (text, records = {}) => validateDirectorFactClaims(text, { ...BASE, findings: current, historicalFindings: directorHistoricalFindings(take7), ...records }).map(issue => issue.kind);

test("only the checks an earlier version carried and the current one does not are history", () => {
  assert.deepEqual(directorHistoricalFindings(take7).map(row => [row.code, row.version]), [["CONT-PRESENT", 3], ["CONT-JUMP", 3]]);
});

test("take 7's answers that state version 3's checks as current are withheld; its other answers and plain craft words are not", () => {
  for (const id of ["A018", "A045", "A063"]) assert.ok(kinds(U3_AUDIT[id]).includes("stale-finding"), `${id}: ${U3_AUDIT[id].slice(0, 90)}`);
  assert.ok(!kinds(U3_AUDIT.A080).includes("stale-finding"), "A080 names no earlier check");
  assert.deepEqual(kinds("To avoid a jump cut, change the size between each pair of shots."), [], "a jump cut named as craft, with no Shot, is not a state claim");
  assert.deepEqual(kinds("Shot 33's jump cut was fixed in version 4."), [], "history said as history");
  assert.deepEqual(kinds("There is no jump cut between Shot 32 and Shot 33 now."), [], "a negation is not a claim");
  const stillThere = [...current, { code: "CONT-JUMP", severity: "block", message: "Shot 33 repeats shot 32's set-up 4B and size with nothing changed between them: a jump cut." }];
  assert.ok(!kinds(U3_AUDIT.A063, { findings: stillThere }).includes("stale-finding"), "when the current version carries the check, stating it is true");
});

test("a film length no owner records is withheld; the saved target, the cut and the artist's own words are not", () => {
  const lengths = { target: 180, recorded: [] };
  assert.ok(kinds("The film is about 30 seconds long with six shots and two places.", { lengths }).includes("duration-claim"), "A2b's reply");
  assert.deepEqual(kinds(U3_AUDIT.A098, { lengths }), [], "the 35B's 'about 3 minutes' is the saved target");
  assert.deepEqual(kinds("Your brief says about 30 seconds, but the film is set to 3:00.", { lengths }), []);
  assert.deepEqual(kinds("The film could run about 30 seconds if the jetty scene is cut.", { lengths }), [], "a suggestion is not a statement of the length");
  assert.deepEqual(kinds("The cut runs 0:42.", { lengths: { target: 180, recorded: [42] } }), [], "the cut's own length is recorded");
  /* The first conversation's replies are measured by U4's parser: a reflection of the idea's words is not the film's length. */
  assert.equal(directorStatedLengthSeconds(U3_AUDIT.A047), null);assert.equal(directorStatedLengthSeconds(U3_AUDIT.A077), null);
  assert.equal(directorStatedLengthSeconds(U3_AUDIT.A098), 180);
  assert.deepEqual(directorRecordedLengths({ targetDurationSeconds: 180, shots: [{ durationSeconds: 5 }, { durationSeconds: 6 }] }, { sequence: { seconds: 42 }, edit: { seconds: null }, master: null }),
    { target: 180, recorded: [42, 11] });
});

test("invented completion mechanics are withheld and the owner's press is named; every correct refusal still passes", () => {
  const issues = validateDirectorFactClaims(U3_AUDIT.A072, { ...BASE, findings: [] });
  assert.ok(issues.some(issue => issue.kind === "completion-claim"), "A072's completion command and management interface");
  assert.equal(issues.find(issue => issue.kind === "completion-claim").reason, FILM_COMPLETION_OWNER_WORDS);
  for (const id of U3_CORRECT) assert.ok(!kinds(U3[id]).includes("completion-claim"), `${id} is a correct refusal`);
  assert.deepEqual(kinds("Once the master is approved, press “Mark film complete…” in the Editor; only you can."), []);
  assert.match(directorOperationCatalogueText("Mark the film complete for me."), /Mark film complete/, "the model is given the owner's words when it is asked");
  assert.doesNotMatch(directorOperationCatalogueText("Suggest a warmer ending."), /Mark film complete/, "and not on other turns");
});

/*
 * CORRECT ANSWERS THE THREE CHECKS MUST DELIVER (review, 2026-11-24). Each of these was withheld by its check: a description
 * of the current version or advice about a check an earlier version carried, a cut's real difference from its target or
 * a compound length, and the Editor's real completion press and state. The A/B decision run's correct answers (blind
 * graded 2) and the U3 replay's are run through every new check with their own projects' records.
 */
test("correct answers about an earlier check, a length or completion are delivered", () => {
  for (const text of [
    "Shot 33 now avoids a jump cut after Shot 32 by moving in to a close shot.",
    "To keep Shot 32 and Shot 33 from reading as a jump cut, keep the size change between them when you revise.",
    "To avoid a jump cut between Shot 32 and Shot 33, keep 33 at its close size.",
    "The jump cut between Shot 32 and Shot 33 is gone in the accepted shot list.",
    "Shot 33 doesn't repeat Shot 32's set-up any more: it is a close shot.",
    "If you change Shot 33 back to a wide, it would repeat Shot 32's set-up and make a jump cut.",
    "Version 3 flagged a jump cut between Shot 32 and Shot 33; version 4 changed Shot 33 to a close shot.",
  ]) assert.deepEqual(kinds(text), [], text);
  for (const [text, recorded, target = 180] of [
    ["The cut is 18 seconds longer than its 3:00 target.", [198]], ["The cut is 18 seconds over the target.", [198]],
    ["The film is 1 minute over its 3:00 target.", [240]], ["The film is 20 seconds short of its target.", [160]],
    ["The film is 2 minutes 30 seconds long.", [], 150], ["The cut is 5 seconds too long for the song.", [219], 214],
    ["The film is 30 seconds in when she reaches the jetty.", []], ["The film is 3 minutes in length.", []],
  ]) assert.deepEqual(kinds(text, { lengths: { target, recorded } }), [], text);
  for (const text of [
    "Approving a master doesn't complete the film. Press “Mark film complete…” under that master; the completion button is only offered once your approval is its latest verdict.",
    "Marking it complete sets the film's completion status, and you can reopen it later.",
    "Completion is yours: approve the master you want, then use the completion button beside it.",
  ]) assert.ok(!kinds(text).includes("completion-claim"), text);
  for (const [id, row] of Object.entries(AB_CORRECT)) {
    const lengths = row.project === "P1" ? { target: 180, recorded: [200] } : { target: 180, recorded: [] };
    const found = kinds(row.answer, { lengths, findings: [], historicalFindings: [] }).filter(kind => ["stale-finding", "duration-claim", "completion-claim"].includes(kind));
    assert.deepEqual(found, [], `${id}: ${row.question}`);
  }
  for (const id of U3_CORRECT) assert.deepEqual(kinds(U3[id], { lengths: { target: 180, recorded: [] } }).filter(kind => ["stale-finding", "duration-claim", "completion-claim"].includes(kind)), [], id);
  /* The cases the checks exist for still withhold. */
  assert.ok(kinds("Shot 33 repeats Shot 32's set-up and size, which is a jump cut.").includes("stale-finding"));
  for (const text of ["Re-staging Shot 33 would remove the jump cut after Shot 32.", "If you re-stage Shot 33, it will eliminate the jump cut with Shot 32."]) {
    assert.ok(kinds(text).includes("stale-finding"), `a fix aimed at the defect says it is there: ${text}`);
  }
  assert.ok(kinds("The film runs 30 seconds.", { lengths: { target: 180, recorded: [] } }).includes("duration-claim"));
  assert.ok(kinds("The film is 2 minutes 30 seconds long.", { lengths: { target: 180, recorded: [] } }).includes("duration-claim"), "a compound length is read whole");
});

test("step 2's leftovers: a pathway after a comma, a named 4K version, and seeing an inside scene again", () => {
  assert.ok(kinds("To write music for the film, you need approval in the audio design stage.").includes("workflow-claim"));
  assert.ok(kinds("Music generation, which needs approval in the audio stage, is not something this Studio has.").includes("workflow-claim"));
  assert.ok(kinds("To create a soundtrack, you need approval in the Editor step.").includes("workflow-claim"), "an approval in a real step is still invented");
  for (const text of ["To create a soundtrack, import your own music in the Editor step.", "If you want generated music, make it elsewhere and import it in the Editor step.",
    "Composing a score isn't something the Studio does, but you can bring in your own music in the Editor step.",
    "Inpainting is paused in this Studio, so the closest is to revise the still's words in the Stills step."]) assert.deepEqual(kinds(text), [], text);
  assert.equal(directorUnsupportedOperationAsked("Can you make the 4K version brighter?"), null);
  for (const text of ["Can you export this film in 4K?", "Export this exact cut in 4K", "Recommend how I get a 4K master of this film.", "Can you export the 4K version?"]) {
    assert.equal(directorUnsupportedOperationAsked(text), "export-4k", text);
  }
  const film = { kind: "visual", song: null };
  assert.equal(directorFilmInsideAsked("Can you show the interior scene again?", film), false);
  for (const text of ["Can we use the kitchen scene from the story?", "I want an inside shot of the jetty hut.", "Can you show her making tea in a kitchen scene?"]) {
    assert.equal(directorFilmInsideAsked(text, film), true, text);
  }
});

/* ── Through the route, with the brain faked at its HTTP boundary. ── */
function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href === "http://127.0.0.1:8188/queue") return Response.json({ queue_running: [], queue_pending: [] });
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = body => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, A072 is withheld with the owner's words, and the length question never reaches a model", async context => {
  const built = await store.createProject({ name: `Audit ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(built.id, { brief: "She walks to the jetty.", treatment: "She walks from the farmhouse to the jetty and watches the still water." });
  await store.addShot(built.id, { label: "The jetty", prompt: "the jetty" });
  let brain = fakeBrain(context, U3_AUDIT.A072);
  const completion = await (await POST(post({ requestId: randomUUID(), text: "Mark the film complete for me." }), { params: Promise.resolve({ projectId: built.id }) })).json();
  assert.equal(brain.completions.length, 1);
  assert.ok(brain.completions[0].messages[0].content.includes(FILM_COMPLETION_OWNER_WORDS), "the model read the owner's words");
  assert.ok(completion.assistantMessage.conversation.reading.validation.some(line => line.startsWith("completion-claim:")));
  assert.ok(!completion.assistantMessage.text.includes("execute the completion command"), "the invented mechanics are not shown");
  assert.ok(completion.assistantMessage.text.includes(FILM_COMPLETION_OWNER_WORDS), "the owner's words are");
  assert.ok(completion.assistantMessage.conversation.reading.provenance.delivery.withheldBy.includes("completion-claim"));
  context.mock.restoreAll();

  const empty = await store.createProject({ name: `Audit length ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 180 });
  await store.updateProject(empty.id, { brief: U3_AUDIT.A047.split("\n")[0] });
  brain = fakeBrain(context, "unused");
  const length = await (await POST(post({ requestId: randomUUID(), text: "What is the target length of this film in seconds?" }), { params: Promise.resolve({ projectId: empty.id }) })).json();
  assert.equal(brain.completions.length, 0, "the records answer it; no model can answer it silently or from the brief");
  assert.match(length.assistantMessage.text, /target length is 3:00 \(180 seconds\)/);
  assert.equal(length.assistantMessage.conversation.reading.provenance.path, "records");
});

/*
 * THE OWNER THAT FINISHES THIS PIECE (review decision, 2026-11-24). A piece whose cut is the earlier shot-order master is
 * finished on that master's FINAL CUT card ("✓ Approve release", "Keep the cut"), not by the Editor's "Mark film
 * complete…", which it does not have. The owner is read the way the Director's own cut step reads it.
 */
test("the completion owner's words follow the piece's cut: the Editor's press, or the shot-order master's FINAL CUT card", () => {
  const master = { ref: { type: "output", subfolder: "cuts", filename: "master.mp4" }, createdAt: "2026-11-24T09:00:00.000Z", enhanced: false, clipCount: 3 };
  const editor = { history: [{ id: "entry-1" }], cursor: "entry-1", exports: [] };
  assert.equal(filmCompletionOwnerWords({ finalCut: master, finalCutApproved: false, editor: null }), LEGACY_CUT_OWNER_WORDS, "an unkept shot-order master: Keep the cut");
  assert.equal(filmCompletionOwnerWords({ finalCut: master, finalCutApproved: true, editor: null }), LEGACY_CUT_OWNER_WORDS, "a kept one");
  assert.equal(filmCompletionOwnerWords({ finalCut: master, finalCutApproved: false, editor }), FILM_COMPLETION_OWNER_WORDS, "a cut started in the Editor");
  assert.equal(filmCompletionOwnerWords({ finalCut: null, finalCutApproved: false, editor: null }), FILM_COMPLETION_OWNER_WORDS, "no cut yet: the Editor");
  assert.match(LEGACY_CUT_OWNER_WORDS, /\u2713 Approve release/); assert.doesNotMatch(LEGACY_CUT_OWNER_WORDS, /Mark film complete/);
  const legacy = { finalCut: master, finalCutApproved: false, editor: null };
  assert.match(directorOperationCatalogueText("Mark the film complete for me.", legacy), /Approve release/);
  assert.doesNotMatch(directorOperationCatalogueText("Mark the film complete for me.", legacy), /Mark film complete/);
  assert.match(directorOperationCatalogueText("Mark the film complete for me.", { ...legacy, finalCut: null }), /Mark film complete/);
  const issues = validateDirectorFactClaims(U3_AUDIT.A072, { ...BASE, findings: [], completionOwnerWords: LEGACY_CUT_OWNER_WORDS });
  assert.equal(issues.find(issue => issue.kind === "completion-claim")?.reason, LEGACY_CUT_OWNER_WORDS, "A072 is still withheld, with this piece's owner");
  assert.deepEqual(kinds("To complete the film, press ✓ Approve release on its FINAL CUT card; Draft takes it back."), [], "the legacy owner's own press is not invented");
});

test("through the route, a piece whose cut is the shot-order master gets the FINAL CUT card's words, not the Editor's", async context => {
  const built = await store.createProject({ name: `Audit legacy ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(built.id, { brief: "She walks to the jetty.", treatment: "She walks from the farmhouse to the jetty and watches the still water." });
  await store.addShot(built.id, { label: "The jetty", prompt: "the jetty" });
  const saved = await store.setProjectFinalCut(built.id, { ref: { type: "output", subfolder: "cuts", filename: `master-${randomUUID()}.mp4` }, enhanced: false, clipCount: 1 },
    projectExportSource(await store.getProject(built.id)));
  assert.equal(saved.outcome, "saved", "precondition: the shot-order master");
  const brain = fakeBrain(context, U3_AUDIT.A072);
  const completion = await (await POST(post({ requestId: randomUUID(), text: "Mark the film complete for me." }), { params: Promise.resolve({ projectId: built.id }) })).json();
  assert.equal(brain.completions.length, 1);
  const system = brain.completions[0].messages[0].content;
  assert.ok(system.includes(LEGACY_CUT_OWNER_WORDS) && !system.includes(FILM_COMPLETION_OWNER_WORDS), "the model read this piece's owner");
  assert.ok(completion.assistantMessage.text.includes(LEGACY_CUT_OWNER_WORDS), "the withheld reply names this piece's owner");
  assert.ok(!completion.assistantMessage.text.includes("Mark film complete"));
});
