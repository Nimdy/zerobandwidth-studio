/**
 * WHAT A MESSAGE ASKS FOR, BEFORE ITS OWNER (V1 closeout, Builder INTENT, 2026-11-27; docs/DIRECTOR_FOUNDATION.md "Protocol 5
 * results"). Protocol 5 found two failures of one kind: the words named the owner before anything asked what the artist
 * wanted.
 *   - B3: decision recall was reached only through a lexical trigger ("went with", not "going with"), so ordinary wordings
 *     of a recall got the generic status rundown or the model.
 *   - C3: with an Editor sequence open, any of the Editor's words anywhere ("change", "move", "put", "hold") entered the
 *     Editor's proposal: questions, corrections of the Director's guidance, hedged or deferred requests and changes of a
 *     Shot's still all became edit proposals; a deferred motion request became a motion draft.
 * These tests hold the intent reading (`message-intent.ts`), the structural recall (`directorRouteDecisionRecall`), the
 * Editor's entry decision through the real route, the motion draft's mood, the guidance correction in the planning parser,
 * and a recall answered from the records with no status rundown. Every wording here is this file's own, and
 * `tests/fixtures/director-intent-paraphrases.json` was written from the requirement before any tuning; no protocol-5 cell
 * is quoted. Isolated stores (tests/setup.mjs); the model is a counted fixture at its HTTP boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

process.env.BRAIN_URL = "http://brain.test";

const intent = await import("@/lib/director/message-intent");
const route = await import("@/lib/director/question-route");
const recall = await import("@/lib/director/decision-recall");
const { directorRecordsAspects } = await import("@/lib/director/records-answer");
const { directorFactRequest } = await import("@/lib/director/project-facts");
const { directorMotionDraftRequested } = await import("@/lib/director/motion-proposal");
const { directorEditSequenceRequested } = await import("@/lib/director/edit-sequence-conversation");
const { directorCorrectionResolve, directorCorrectionAsked } = await import("@/lib/director/correction-target");
const store = await import("@/lib/projects/store");
const authority = await import("@/lib/projects/edit-sequence-authority");
const artifactStore = await import("@/lib/projects/planning/artifact-store");
const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
const { DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const SET = JSON.parse(readFileSync(new URL("./fixtures/director-intent-paraphrases.json", import.meta.url), "utf8"));
/* Set 2 (fix round): written before that round's changes; the recall reading carries no decision-verb list. */
const SET2 = JSON.parse(readFileSync(new URL("./fixtures/director-intent-paraphrases-2.json", import.meta.url), "utf8"));
/* The independent review's recall wordings that deploy 212 and the first round missed: development regressions. */
/* Set 4 (round 2, after protocol 6), written before that round's changes. */
const SET4 = JSON.parse(readFileSync(new URL("./fixtures/director-intent-paraphrases-4.json", import.meta.url), "utf8"));
/* Set 3 (final round), written before that round's changes, and the second review's wordings: development regressions. */
const SET3 = JSON.parse(readFileSync(new URL("./fixtures/director-intent-paraphrases-3.json", import.meta.url), "utf8"));
const REVIEW2 = {
  recall: ["What happened with my verdict on shot 2's clip?", "Which shots did I mark as good?", "Was look C the winner?", "Is the blocking signed off?", "Which look is the film using?"],
  nonrecall: ["Did we lose the lamp in the wide shot?", "Did I choose the right lens for shot 4?", "Which ending works better, the one I approved or the new draft?", "Did I trim shot 2 already?",
    "Did we cut the jetty shot from the sequence?"],
  edit: ["Fade out shot 2 as she walks away.", "Trim shot 3 so it ends right as he turns.", "Shorten shot 1 so the camera move isn't cut off.", "Make shot 3 a second shorter.",
    "Cut shot 3 entirely.", "Slide shot 2 later by 12 frames."],
  retract: ["Skip the trim for now.", "Forget the fade on shot 3.", "Trim shot 2. Actually no, keep it.", "Lower the music, though I'm not convinced."],
};
const REVIEW_RECALLS = ["Did I give the notes the green light?", "Did I say yes to look B?", "Did we greenlight the cast?", "Which pitch did I opt for?",
  "Which look did I prefer in the end?", "Which notes version is the live one?", "Did I vote for the dawn version?", "Which ending did we go for in the end?",
  "Was the darker grade the one I approved?", "What did we land on for the music?", "I can't remember if I approved the notes."];
const FILM = { film: true, projectName: "Four Winters" };
const routedRecall = (text) => {
  const answer = route.directorRouteAnswer(route.directorQuestionRoute(text, FILM),
    { film: true, unlabelled: directorRecordsAspects(text, directorFactRequest(text) ?? { topics: [], letter: null, latest: false, historical: false }) });
  return recall.directorDecisionRecallAsked(text) && answer.kind === "records" && answer.aspects.includes("decisions");
};
/** The route's entry, as route.ts decides it: the Editor's words and the entry, or an edit asked outright. */
const enters = (text) => {
  const entry = intent.directorEditorEntry(text, FILM);
  return directorEditSequenceRequested(text) ? entry.decision !== "decline" : entry.decision === "enter" && entry.explicit;
};

/* ── 1. ordinary wording, written before tuning ───────────────────────────────────────────────────────────────────── */

test("the wording set: every recall reaches decision recall on a records answer, and no other message is read as one", () => {
  for (const text of [...SET.recall, ...SET2.recall, ...SET3.recall, ...REVIEW_RECALLS, ...REVIEW2.recall,
    "Is the dusk version the approved one?", "Is the night grade the chosen one?"]) assert.ok(routedRecall(text), `a recall: ${text}`);
  /* A verb of judgment is how well it was done, never what was decided. */
  for (const text of ["Did we overdo the snow in shot 5?", "Did we rush the opening shot?", "Did I underplay the ending?", "Did we overcook the grade on shot 3?"])
    assert.equal(recall.directorDecisionRecallAsked(text), false, `a judgment: ${text}`);
  /* An operation done to the material, an evaluation or a comparison is never a recall. */
  for (const text of [...SET.guidance, ...SET.edit, ...SET.other, ...SET2.nonrecall, ...SET3.nonrecall, ...REVIEW2.nonrecall]) assert.equal(recall.directorDecisionRecallAsked(text), false, `not a recall: ${text}`);
});

test("the wording set: with an Editor sequence open, no recall, guidance or question enters the edit proposal; every edit request may", () => {
  for (const text of [...SET.recall, ...SET.guidance]) assert.equal(enters(text), false, `not an edit: ${text}`);
  for (const text of SET.edit) assert.notEqual(intent.directorEditorEntry(text, FILM).decision, "decline", `an edit: ${text}`);
  /* An edit whose subordinate clause describes the picture's timing is still the Shot's edit; a retraction starts nothing. */
  for (const text of [...SET3.edit, ...REVIEW2.edit]) assert.equal(enters(text), true, `an edit: ${text}`);
  for (const text of [...SET3.retract, ...REVIEW2.retract]) assert.equal(enters(text), false, `taken back: ${text}`);
  /* Every operation the Editor's own reader refuses enters its path and gets its fixed reply (lead, E4B-05), a purpose clause included. */
  for (const text of ["Reverse shot 12's clip so she walks back to the gate.", "Add a title over shot 1.", "Put a caption under shot 3.", "Rotate the clip on shot 4.",
    "Stabilize shot 2.", "Make Shot 6 zip by in half the time in the timeline.", "Play shot 5 in slow motion.", "Insert subtitles over the opening clip.",
    "Stabilise the shaky clip in shot 3.", "Rotate shot 1 a little.", "Play shot 4 in slow-mo."]) {
    assert.equal(enters(text), true, text);
  }
  /* …only when the words act on the cut's material: a planning record, the story, a pitch, the film's name or creative work keeps its owner. */
  for (const text of ["Generate a few title ideas for the story.", "Create a title for this film.", "Add a title to the story notes.", "Insert a subtitle in the pitch.",
    "Rotate the order of the scenes in the story."]) assert.equal(enters(text), false, text);
  /* Final recheck #7, and this builder's own: taken back, deferred or negated at the end. */
  for (const text of ["Mute shot 1, or actually don't.", "Trim shot 2 by a second. Actually, ignore that.", "Lower the music on shot 2, but let's wait until the stills are done.",
    "Fade shot 5 out, or maybe not.", "Split shot 4 at two seconds. Actually, disregard that.", "Shorten shot 6, but wait for the board first."]) assert.equal(enters(text), false, text);
});

/* ── 2. the intent classes ────────────────────────────────────────────────────────────────────────────────────────── */

test("each intent class is read from the message's structure", () => {
  const kind = (text) => intent.directorMessageIntent(text, FILM).kind;
  assert.equal(kind("Have we locked in a look for the winter part yet?"), "recall");
  assert.equal(kind("Why did you advise against the slow dissolve?"), "explain");
  assert.equal(kind("How can I move the title card to the end?"), "how-to");
  assert.equal(kind("Your point about the music swelling too early is mistaken."), "guidance-correction");
  assert.equal(kind("Rework your recommendation on the opening fade."), "guidance-correction");
  assert.equal(kind("Trim shot 6 by half a second and close the gap."), "edit");
  assert.equal(kind("Change shot 6's still so the lantern is lit."), "change-elsewhere");
  assert.equal(kind("Fade shot 2 out, then move him so he stands at the window."), "mixed");
  for (const [text, mood] of [["Don't touch anything in the cut yet.", "negated"], ["Maybe the fade could be a touch longer? Not sure.", "hedged"],
    ["If the horn is too loud, lower it.", "conditional"], ["My producer says shot 4 should go.", "attributed"], ["At some point we should shorten the ending.", "deferred"]]) {
    const read = intent.directorMessageIntent(text, FILM);
    assert.equal(read.kind, "considered", text);
    assert.equal(read.mood, mood, text);
    assert.equal(intent.directorEditorEntry(text, FILM).decision, "decline", `a considered request starts nothing: ${text}`);
  }
});

test("a decision asked FOR is never a recall: advice, an imperative, a choice handed over, a person in the film deciding", () => {
  for (const text of ["Should we stick with look C?", "Would you pick the dusk version?", "Approve the second draft?", "Help me decide on the ending.",
    "Did the old fisherman decide to stay?", "Can we go with the colder grade?", "Let's go for the dawn take.",
    /* advice about a decision already made is still advice: the Director's judgment is asked, not the record */
    "If you were me, would you keep the dusk look we chose?", "Do you think we picked the right ending?",
    /* the artist deciding what happens in the film is the story's (the route's own story check) */
    "Did I decide whether she forgives him?", "Have we decided if he leaves the farm?", "Have we decided whether she gets the music box?",
    "Did we agree that he takes the last shot of the war?"]) {
    assert.equal(route.directorRouteDecisionRecall(text, FILM), null, text);
    assert.equal(recall.directorDecisionRecallAsked(text), false, text);
  }
  /* Whatever the verb: the recall is the question's structure, and deploy 212's labels are unchanged (repair R's withdrawal of
     "settle" stands: it labels nothing, and the recall is its own reading). */
  for (const text of ["Did we nod the scenes through?", "Which look did we hang our hat on?", "Did I give shot 4's clip a pass?", "Which draft is the one we're keeping?"]) {
    assert.ok(route.directorRouteDecisionRecall(text, FILM), text);
  }
  const settled = route.directorQuestionRoute("which look did we settle on?", FILM);
  assert.deepEqual(settled.labels, []);
  assert.equal(route.directorRouteAnswer(settled, { film: true }).kind, "records", "the recall reaches the records with no label");
});

/* ── 3. the motion draft's mood ───────────────────────────────────────────────────────────────────────────────────── */

test("a motion draft asked later, hedged, on a condition or taken back is not asked now; one asked now still is", () => {
  for (const text of ["Once the board is approved I'll want you to draft the motion for shot 9.", "Draft the motion for shot 9. Actually, not yet.",
    "Maybe draft the motion for shot 9 at some point?", "If the still works, draft the motion for shot 9."]) assert.equal(directorMotionDraftRequested(text), false, text);
  for (const text of ["Draft the motion for shot 9.", "Please prepare a corrected motion instruction for this shot. Do not render or change the opening image.",
    "Draft the motion for shot 9, I'm not sure about the ending though.", "Draft the motion for shot 9 now, I'll want to review it later."]) assert.equal(directorMotionDraftRequested(text), true, text);
  /* review LOW-10 */
  for (const text of ["Draft the motion for shot 9 — not until the still is approved.", "Draft the motion for shot 9 later today.",
    "Draft the motion for shot 4 once I've seen the still.", "When the still's ready, draft shot 4's motion.", "As soon as the board is approved, draft the motion for shot 2."]) assert.equal(directorMotionDraftRequested(text), false, text);
  assert.equal(directorMotionDraftRequested("Go ahead and draft shot 4's motion now, I'll check it after lunch."), true);
});

test("round 2: ambiguity and unsupported playback never default into an edit proposal; a story subject's act is the story's; reach of records questions", () => {
  /* Playback changes the Editor's own reader refuses are no longer declined (lead, E4B-05): its fixed reply answers them. */
  for (const text of SET4.editorUnsupportedNoEntry) assert.notEqual(intent.directorEditorEntry(text, FILM).decision, "decline", text);
  for (const text of [...SET4.editorAmbiguousNoEntry,
    /* the protocol-6 cells, development regressions (c4-27's playback change now gets the Editor's fixed refusal: entry tested below) */
    "Version 3 of the Maple Forest Bridge place is the one I accepted. The water under the span should be frozen over in it."]) assert.equal(enters(text), false, text);
  for (const text of SET4.editorStillEnters) assert.equal(enters(text), true, text);
  /* The refusals the Editor's own capabilities name keep its fixed reply, with no model ("Reverse shot 3."). */
  for (const text of ["Reverse shot 3.", "Play shot 4 faster.", "Rotate shot 2."]) assert.equal(enters(text), true, text);
  /* Review MEDIUM-3: a supported edit is never read as a playback refusal; a reorder said with "reverse" is the Editor's move. */
  for (const text of ["Reverse the order of shots 2 and 3.", "Give shot 2 a slower fade.", "Make the cut feel faster by trimming the pauses."]) {
    const parts = intent.directorEditorEntry(text, FILM).intent.parts;
    assert.ok(!parts.some(part => part.target === "unsupported"), `not a playback change: ${text}`);
  }
  assert.equal(enters("Reverse the order of shots 2 and 3."), true);
  /* Lead (E4c regression): an Editor effect said of a cut object, or of what the Editor has selected, enters; the Editor resolves or states the target. */
  for (const text of ["Make the clip quieter.", "Make the dusk shots quieter.", "Make the music louder under shot 3.", "Make this clip quieter.", "Make the narration softer.", "Make it quieter."])
    assert.equal(enters(text), true, text);
  for (const text of ["The water under the span should be frozen over.", "Make her quieter in the scene.", "Make the snow heavier."]) assert.equal(enters(text), false, text);
  const disposition = (text) => route.directorRouteDisposition(route.directorRouteAnswer(route.directorQuestionRoute(text, FILM), { film: true }));
  for (const text of [...SET4.routeRecords, "is it ready to go out?", "what's the holdup?", "what's different in the newest version of the shots?"]) assert.equal(disposition(text), "records", text);
  for (const text of [...SET4.routeStory, "Is her turn still rendering when the window comes back into view?"]) assert.equal(disposition(text), "story", text);
  assert.equal(disposition("Is her still rendering?"), "records", "a record of hers is the production's");
});

test("round 2: with the Editor open, the Director's own guidance asked about or corrected is the Director's reasoning, never the cut's status", () => {
  for (const text of ["Why did you say the fade on shot 3 was too long?", "Your note about the cut running long was wrong; it is two minutes.", "What did you mean about the dissolve?",
    "You described shot 4 as a wide, but on the timeline it looks tight. Which do you mean?"]) {
    const entry = intent.directorEditorEntry(text, FILM);
    assert.ok(entry.intent.kind === "guidance-correction" || entry.intent.kind === "explain", `${text}: ${entry.intent.kind}`);
    const guided = route.directorGuidanceRoute(text, FILM);
    assert.equal(route.directorRouteDisposition(route.directorRouteAnswer(guided, { film: true })), "story", text);
    assert.deepEqual(route.directorRouteReadPath(guided, { film: true }), { rundown: false, editorCut: false, runSettings: false }, text);
  }
  /* The planner named as what was decided about is no proposal of the Director's: the recall reads it. */
  assert.ok(route.directorRouteDecisionRecall("Did I accept what the planner sent for the notes?", FILM));
  assert.equal(route.directorRouteDecisionRecall("What did the planner propose for the notes?", FILM), null);
});

test("round 2 with MEMORY's history aspects: how a record is changed, a version 'run with', readiness, the film's own name", () => {
  const answer = (text, context = FILM) => route.directorRouteAnswer(route.directorQuestionRoute(text, context), { film: true });
  assert.deepEqual(answer("How do I change shot 3's framing?").aspects, ["change"]);
  assert.deepEqual(answer("How can I make shot 3 warmer?").aspects, ["change"], "a quality asked of a record is how that record is changed");
  assert.equal(answer("How can we make the ending feel warmer?").kind, "model", "a quality asked of no record is creative work");
  const ran = route.directorQuestionRoute("Which notes version had we been running with before the rewrite?", FILM);
  assert.ok(!ran.labels.includes("running"), "a version run with is the one used, not work under way");
  assert.ok(answer("Which notes version had we been running with before the rewrite?").aspects.includes("decisions"));
  for (const text of ["Is the film good to go?", "Is it ready to ship?"]) assert.deepEqual(answer(text).aspects, ["review", "steps"], text);
  /* A modal request or proposal ("could we pick up … with a warmer look") asks for work, never a decision's record. */
  for (const text of ["Could we pick up from where we stopped last time with a warmer look?", "Can we go with a colder grade on shot 2?", "Shall we pick the dusk look?"]) {
    assert.equal(route.directorRouteDecisionRecall(text, FILM), null, text);
    assert.notEqual(answer(text).kind, "records", text);
  }
  const take7 = { film: true, projectName: "Bandwidth: Four Seasons (take 7)" };
  assert.ok(!route.directorQuestionRoute("Is Bandwidth: Four Seasons (take 7) good to go?", take7).subjects.includes("clips"), "the film's own name is no clip");
  assert.ok(route.directorQuestionRoute("Is take 2 of shot 4 good to go?", take7).subjects.includes("clips"));
});

test("review regressions: what a picture shows never enters the Editor, durations or not; negations, retractions and later hedges start nothing", () => {
  for (const text of ["Bring her closer over the last 2 seconds.", "Turn her toward the window in the final seconds.", "Take her hand off the rail in the first 2 seconds.",
    "Make the snow heavier in the last 2 seconds of shot 3.", "Bring the camera down slowly over 3 seconds.", "Extend shot 3's clip by 2 seconds.",
    "No need to trim shot 3.", "I don't want the music lower on shot 2.", "Trim shot 3, but hold off for now.", "Trim shot 3 by a second. Actually, wait.",
    "Trim shot 3 by a second. On second thought, leave it.", "Lower the music on shot 2? I'm not sure."]) assert.equal(enters(text), false, text);
  /* A polite request is a request; an edit beside a planning approval is mixed; an exclusion beside an edit is the edit's. */
  assert.equal(enters("Could you maybe make the music a little quieter?"), true);
  assert.equal(intent.directorEditorEntry("Fade out shot 3 and approve the notes.", FILM).decision, "mixed");
  assert.equal(enters("Trim shot 3 by a second. Don't change anything else."), true);
  assert.equal(enters("Trim the first second off shot 10, before the camera move starts."), true);
  /* Writing or ideas asked of the Director is no edit; a phrasal trim with what it takes off is one. */
  for (const text of ["Write a quieter version of the ending.", "Suggest a better title card."]) assert.equal(enters(text), false, text);
  assert.equal(enters("Cut the last two seconds off shot 6."), true);
});

/* ── 4. a correction of the Director's guidance corrects no record ────────────────────────────────────────────────── */

test("correcting the Director's guidance names no record: it is never the waiting question's correction", () => {
  for (const text of ["Revise your advice: keep the lantern lit.", "Fix your last answer about the notes.", "Correct that recommendation, please."]) {
    const ask = directorCorrectionAsked(text) ?? { form: "revise", head: "", content: true };
    assert.deepEqual(directorCorrectionResolve({ text, ask, question: null, questionWords: null, artifacts: [], stages: [], project: null, focusShotId: null }), { outcome: "guidance" }, text);
  }
  /* A record named keeps its own target reading. */
  const notes = directorCorrectionAsked("Fix the notes: she waits longer.");
  assert.notEqual(directorCorrectionResolve({ text: "Fix the notes: she waits longer.", ask: notes, question: null, questionWords: null, artifacts: [], stages: [], project: null, focusShotId: null }).outcome, "guidance");
});

/* ── 5. the Editor's entry through the real route ─────────────────────────────────────────────────────────────────── */

const source = (n) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const sequence = () => ({ version: 1, id: "seq", name: "Winters", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3].map(source),
  tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
  instances: [1, 2, 3].flatMap((n) => [
    { id: `picture${n}`, sourceId: `source${n}`, trackId: "v1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` },
    { id: `sound${n}`, sourceId: `source${n}`, trackId: "a1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` }]) });
const post = (body) => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const HALF_SOUND = JSON.stringify({ reply: "Shot 3's clip sound at half.", commands: [{ kind: "update", instanceId: "sound3", patch: { gain: 0.5 } }] });
function brain(context) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: HALF_SOUND } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
async function editorFilm(context) {
  const seen = brain(context);
  const project = await store.createProject({ name: `Intent editor ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: authority.projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence: sequence() }, recheckBytes: async () => {} });
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const say = async (text) => { const response = await POST(post({ requestId: `intent-${randomUUID()}`, text }), ctx); return { status: response.status, body: await response.json() }; };
  return { project, seen, say };
}
const editorOf = async (id) => JSON.stringify((await store.getProjectReadOnly(id)).editor);

test("with the Editor open: a guidance correction, a recall and a hedged request never become an edit proposal; an edit does", async (context) => {
  const f = await editorFilm(context), before = await editorOf(f.project.id);
  for (const text of ["Your note about the dissolve was wrong; the fade is fine as it is.", "Did we lower the music on shot 2 in the end?",
    "Maybe the fade on shot 3 could be longer? Don't change anything yet."]) {
    assert.ok(directorEditSequenceRequested(text), `precondition: the Editor's words match "${text}"`);
    const { body } = await f.say(text);
    const message = body.assistantMessage;
    assert.ok(message, `${text}: ${body.error}`);
    assert.equal(message.conversation?.editSequenceReview, undefined, `no edit proposal: ${text}`);
    assert.notEqual(message.conversation?.reading?.provenance?.path, "edit-sequence", text);
  }
  assert.equal(await editorOf(f.project.id), before, "the Editor is unchanged");
  /* Round 2: the Director's own guidance asked about, with the Editor open, is never answered with the cut's status. */
  for (const text of ["Why did you say the cut runs too long?", "Your note that the cut is too long was wrong.", "What did you mean about the cut?"]) {
    const { body } = await f.say(text);
    assert.equal(body.assistantMessage?.conversation?.currentEditReview, undefined, `no Editor-cut status: ${text}`);
    assert.doesNotMatch(body.assistantMessage?.text ?? "", /^Current Editor sequence/, text);
  }
  /* An edit asked outright enters the proposal path, the Editor's own routing words matched or not. */
  for (const text of ["Lower shot 3's clip sound to half.", "Turn shot 3's sound down to half."]) {
    const calls = f.seen.completions.length, { status, body } = await f.say(text);
    assert.equal(status, 200, body.error);
    assert.equal(f.seen.completions.length, calls + 1, `the proposal model answered: ${text}`);
    assert.ok(body.assistantMessage.conversation.editSequenceReview, `an edit proposal card: ${text}`);
  }
  assert.equal(await editorOf(f.project.id), before, "a proposal applies nothing");
});

test("with the Editor open: a closed cut command and a turn bound to another card never take the outright entry", async (context) => {
  const f = await editorFilm(context);
  for (const [text, extra] of [["Keep the first 3 seconds of Shot 2", {}], ["Export the cut.", {}], ["Use the cut.", {}],
    ["Turn shot 3's sound down to half.", { replyToMessageId: "director-question:x:y" }]]) {
    const response = await POST(post({ requestId: `intent-${randomUUID()}`, text, ...extra }), { params: Promise.resolve({ projectId: f.project.id }) });
    const body = await response.json();
    assert.equal(body.assistantMessage?.conversation?.editSequenceReview, undefined, `no edit proposal: ${text}`);
  }
  assert.ok(!f.seen.completions.some(call => JSON.stringify(call).includes("You are the project's film editor")), "the Editor's proposal model never ran");
});

test("with the Editor open: an edit and a change elsewhere in one message start neither, and the server says which goes where", async (context) => {
  const f = await editorFilm(context), before = await editorOf(f.project.id);
  const text = "Trim shot 2 by a second, and change shot 1's still so the lamp is lit.";
  const { status, body } = await f.say(text);
  assert.equal(status, 200, body.error);
  assert.equal(f.seen.completions.length, 0, "no model ran");
  const message = body.assistantMessage;
  assert.equal(message.conversation.source, "system");
  assert.equal(message.conversation.editSequenceReview, undefined, "no edit proposal");
  assert.match(message.text, /started neither/);
  assert.match(message.text, /trim shot 2 by a second/);
  assert.match(message.text, /change shot 1's still so the lamp is lit/);
  assert.equal(await editorOf(f.project.id), before);
});

/* ── 6. a recall is answered from the records, never with the status rundown ─────────────────────────────────────── */

async function notesFilm() {
  const created = await store.createProject({ name: `Intent recall ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Bandwidth crosses the frozen lake at dawn and stops at the broken jetty while the gulls circle." });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const input = { projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain", model: "fixture-planner",
    inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading };
  artifactStore.acceptPlanningArtifact(project.id, "film.notes", artifactStore.createPlanningDraft(input).id, { decidedBy: "artist" });
  return { id: project.id, context: { params: Promise.resolve({ projectId: project.id }) } };
}

test("an ordinary recall wording is answered from the decision's record, with no status rundown after it, the model never asked", async (context) => {
  let brainCalls = 0;
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.startsWith("http://brain.test/")) { brainCalls++; throw new TypeError("fetch failed"); }
    if (href.endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    return new Response("unavailable", { status: 503 });
  });
  const film = await notesFilm();
  const response = await POST(post({ text: "Have we signed off on the notes yet?", shotId: null, requestId: `recall-${randomUUID()}` }), film.context);
  const body = await response.json(), message = body.assistantMessage;
  assert.equal(response.status, 200, body.error);
  assert.equal(brainCalls, 0, "no model was asked");
  const provenance = message.conversation.reading.provenance;
  assert.equal(provenance.path, "records");
  assert.ok(provenance.aspects.asked.includes("decisions"), JSON.stringify(provenance.aspects));
  assert.ok(message.text.startsWith(`${DIRECTOR_RECORDS_LEAD}\n\n`), message.text);
  assert.match(message.text, /version 1/);
  /* What was asked is the whole answer: the records' lead and the aspects, nothing after them. */
  const paragraphs = message.text.split("\n\n");
  assert.ok(paragraphs.length <= 4, `no status rundown after the recall:\n${message.text}`);
});
