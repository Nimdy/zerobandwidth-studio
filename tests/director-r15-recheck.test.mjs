/**
 * r15 TARGETED RECHECK (2026-11-30). With the Director's reader stubbed (`setDirectorSemanticForTests`) and the still
 * proposal's 35B stubbed (`setDirectorStillProposalForTests`):
 *   1. a yes to the Studio's own Shot question runs the QUESTION'S operation, unless it is a refinement (the same operation,
 *      not read as agreement);
 *   2. only that confirmed yes is exempt from the see-only rule; every other still revision keeps it;
 *   3. the artist's exact words survive the description question: recorded with the asking message, re-verified on the yes,
 *      and the question says they will be previewed;
 *   4. a pitch title is never read where it is negated, the reading's note counts only as one letter, and the card says how
 *      the words were read;
 *   5. a quote that is something to keep, or that is not the request's object, is never a Shot's exact still words;
 *   6. with no accepted direction, the preview and Save card name the default sources as not saved yet;
 *   7. a still revision settles its Shot for a follow-up;
 *   8. the still proposal's checks refuse a much longer instruction by characters too.
 * The model's own reading is measured live, never here. Not a qualification measure.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const semantic = await import("@/lib/director/semantic-shot-server");
const proposal = await import("@/lib/director/still-proposal-server");
const studio = await import("@/lib/director/semantic-studio");
const stillProposal = await import("@/lib/director/still-proposal");
after(() => { semantic.setDirectorSemanticForTests(null); proposal.setDirectorStillProposalForTests(null); });

const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const OUTFIT = "black denim jacket over a grey tee, dark jeans and brown leather boots";
const CURRENT = `Photographic wide view. The woman in a ${OUTFIT} stands at the harbour wall under a pale morning sky.`;
const MOODY = `Photographic wide view. The woman in a ${OUTFIT} stands at the harbour wall under a low, heavy dusk sky, cold blue shadows along the stones.`;
const SNOW = "A wide view of the cabin under falling snow, warm light in one window.";
const MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_XL.gguf";
const TWO = [{ label: "Harbour", prompt: CURRENT, motionPrompt: "She waits." }, { label: "Harbour wall", prompt: CURRENT, motionPrompt: "She turns." }];
const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, requests: [], shot: null, shotEvidence: "none", targetWords: "", candidates: [],
  changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };

/** The real route on a Film with Shots, the reader stubbed (`set`). */
async function route(context, shots = TWO) {
  const store = await import("@/lib/projects/store");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const created = await store.createProject({ name: `r15 recheck ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  const added = [];
  for (const row of shots) added.push(await store.addShot(created.id, row));
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    return new Response("unavailable", { status: 503 });
  });
  let next = null;
  const prompts = [];
  const set = (fields) => { next = fields; semantic.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }),
    sleep: async () => undefined, waitMs: 10, brain: async (messages) => { prompts.push(messages); return JSON.stringify(reading(next)); } }); };
  const proposals = [];
  proposal.setDirectorStillProposalForTests({ brain: async (messages, options = {}) => {
    proposals.push({ messages, options });
    const answer = options.jsonSchema?.properties?.instruction
      ? { instruction: MOODY, keptWords: [{ keep: "her outfit", words: OUTFIT }], changed: [{ asked: "make the still more moody", edit: "a dusk sky and cold blue shadows" }] }
      : { changes: [{ asked: "make the still more moody", addressed: true, how: "dusk sky" }], keeps: [{ asked: "her outfit", kept: true, how: "unchanged" }], contradictions: [], added: [] };
    const text = JSON.stringify(answer);
    options.onResult?.({ text, role: "planner", endpoint: "fixture", model: MODEL, finishReason: "stop", truncated: null, reasoning: null, reasoningTokens: 0 });
    return text;
  } });
  const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: created.id }) }); return { status: response.status, json: await response.json() }; };
  const say = async (text, body = {}) => (await call({ text, shotId: null, requestId: `r15r-${randomUUID()}`, ...body })).json;
  return { id: created.id, store, shots: added, set, say, prompts, proposals, project: () => store.getProjectReadOnly(created.id) };
}
/** The Studio's own Shot question for a still revision of Shot 2 by a description. */
async function askAboutShot2(r, text = "Make the wall one moodier, keep her outfit.", args = {}) {
  r.set({ operation: "revise-still", shot: 2, shotEvidence: "description", targetWords: "the wall one", candidates: [2], changes: ["make the still more moody"], keep: ["her outfit"], args: { ...NO_ARGS, ...args } });
  const asked = await r.say(text);
  assert.match(asked.assistantMessage.text, /^Do you mean Shot 2 \(“Harbour wall”\)\? Say yes and I'll /);
  return asked;
}

/* ── 1. the yes runs the question's own operation ───────────────────────────────────────────────────────────────── */

test("route: a yes read as agreement with ANOTHER operation (variation-take) runs the question's revise-still on its Shot, never a take", async (context) => {
  const restore = flagOn();
  try {
    for (const yes of [{ operation: "variation-take", agreesToPending: true }, { operation: "variation-take", agreesToPending: false }, { operation: "revise-still", agreesToPending: true }]) {
      const r = await route(context);
      await askAboutShot2(r);
      r.set({ ...yes, shot: 2, shotEvidence: "conversation", targetWords: "", candidates: [2] });
      const answer = (await r.say("Yes, go for it.")).assistantMessage;
      assert.equal(answer.conversation.semantic.operation, "revise-still", `${JSON.stringify(yes)}: ${answer.text}`);
      assert.equal(answer.conversation.stillDirectionReview?.shotNumber, 2, `${JSON.stringify(yes)}: ${answer.text}`);
      assert.equal(answer.conversation.stillDirectionReview.instructionOrigin, "director-proposal");
      assert.equal(answer.conversation.motionTestProposal, undefined, "no take proposal, no new seed");
      assert.equal(answer.conversation.semantic.revision, "still-confirmed");
    }
  } finally { restore(); }
});

test("unit: a yes read as variation-take to the Studio's revise-motion question is the question's revise-motion (the owner is asked for a draft, never a take)", async () => {
  const project = { id: `p-${randomUUID()}`, kind: "visual", song: null, shots: [
    { id: "s1", index: 1, label: "Harbour", keyframe: "k1.png", status: "draft", motionPrompt: "She waits.", prompt: CURRENT },
    { id: "s2", index: 2, label: "Harbour wall", keyframe: "k2.png", status: "draft", motionPrompt: "She turns.", prompt: CURRENT }] };
  const question = { id: "a1", ts: "2026-11-30T00:00:01.000Z", role: "assistant", shotId: null, shotLabel: null, text: "Do you mean Shot 2?", conversation: { kind: "reply", source: "system",
    semantic: { version: 5, interpretedBy: "model", operation: "revise-motion", shot: 2, shotId: "s2", changes: ["slower"], keep: [], decision: "clarify", owner: "clarify",
      reason: intent.DIRECTOR_SEMANTIC_DESCRIPTION_REASON, model: MODEL, roomPassId: null, ms: 1 } } };
  const history = [{ id: "u1", ts: "2026-11-30T00:00:00.000Z", role: "user", shotId: null, shotLabel: null, text: "slow down the wall one" }, question];
  const turn = (fields) => semantic.directorSemanticShotTurn({ project, text: "yep", history, focusedShotId: null, deps: { select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }),
    sleep: async () => undefined, waitMs: 10, brain: async () => JSON.stringify(reading({ shot: 2, shotEvidence: "conversation", candidates: [2], ...fields })) } });
  const agreed = await turn({ operation: "variation-take", agreesToPending: true });
  assert.deepEqual([agreed.decision.kind, agreed.decision.operation, agreed.decision.shot?.index], ["owner", "revise-motion", 2]);
  assert.deepEqual(agreed.reading.changes, ["slower"], "the question's recorded request");
  const other = await turn({ operation: "variation-take", agreesToPending: false });
  assert.deepEqual([other.decision.kind, other.decision.operation], ["owner", "revise-motion"]);
  /* A refinement keeps the model's reading: the same operation, not read as agreement ("yes, faster though"). */
  const refined = await turn({ operation: "revise-motion", agreesToPending: false, pace: "faster", changes: ["faster"] });
  assert.deepEqual([refined.decision.operation, refined.reading.pace, refined.reading.changes], ["revise-motion", "faster", ["faster"]]);
});

/* ── 2. the see-only rule holds for every revise-still turn but the confirmed yes ─────────────────────────────────── */

test("route: a revise-still reading of a request only to SEE the instruction shows it; no proposal is drafted (the see-only rule still applies)", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const asked = "Show me shot 1's still instruction.";
    r.set({ operation: "revise-still", shot: 1, shotEvidence: "number", targetWords: "shot 1", candidates: [1], changes: ["make the still more moody"], requests: [asked] });
    const shown = (await r.say(asked)).assistantMessage;
    assert.equal(r.proposals.length, 0, `no proposal drafted: ${shown.text}`);
    assert.equal(shown.conversation.stillDirectionReview?.instructionOrigin, "current-instruction", shown.text);
    assert.equal(shown.conversation.semanticProposal, undefined, "no Save card");
    assert.equal(shown.conversation.semantic.revision, "still");
  } finally { restore(); }
});

/* ── 3. exact words survive the description question ───────────────────────────────────────────────────────────── */

test("route: exact words given with a description are recorded with the asking message; the question says they are previewed; the yes previews them verbatim", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const said = `For the wall one use exactly: '${SNOW}'`;
    const asked = await askAboutShot2(r, said, { exactWords: SNOW });
    assert.match(asked.assistantMessage.text, /Say yes and I'll preview your exact words for its opening still, or tell me which Shot\./);
    assert.deepEqual(asked.assistantMessage.conversation.semantic.question, { userMessageId: asked.userMessage.id, exactWords: SNOW });
    r.set({ operation: "confirm", agreesToPending: true });
    const yes = (await r.say("Yes.")).assistantMessage;
    const review = yes.conversation.stillDirectionReview;
    assert.ok(review, yes.text);
    assert.deepEqual([review.shotNumber, review.instructionOrigin, review.preview.direction.exactInstruction], [2, "artist-words", SNOW]);
    assert.equal(r.proposals.length, 0, "no model wrote words");

    /* Words the reading says were exact but the message never marked: not exact, and the question says words are proposed. */
    const plain = await route(context);
    const unmarked = await askAboutShot2(plain, "Make the wall one a snowy cabin.", { exactWords: SNOW });
    assert.match(unmarked.assistantMessage.text, /Say yes and I'll propose revised words for its opening still/);
    assert.deepEqual(unmarked.assistantMessage.conversation.semantic.question, { userMessageId: unmarked.userMessage.id, exactWords: null });
  } finally { restore(); }
});

/* ── 4. a pitch by its description ──────────────────────────────────────────────────────────────────────────────── */

const SHA = (c) => c.repeat(64);
const pitchBinding = { messageId: "q9", projectId: "p", stage: "film-look", key: "", artifactId: "look-1", artifactVersion: 1, contentSha: SHA("1"), inputsSha: SHA("2") };
const pitchOption = (value, label, detail) => ({ value, label, detail, blockers: [] });
const pitchQuestion = { binding: pitchBinding, options: [pitchOption("A", "Mistbound Stillness", "A hushed, slow film of fog."), pitchOption("B", "Lantern Road", "Warm lamps and a long night walk."), pitchOption("C", "Iron Quiet", "Hard light and silence.")],
  blocked: false, status: "draft", allowedCommands: ["choose-pitch", "request-correction"] };
const pitchSnapshot = { messages: [], question: pitchQuestion, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } };
const pitchCtx = (text) => ({ project: { id: "p", kind: "visual", song: null, shots: [] }, snapshot: pitchSnapshot, history: [], selectedShot: null, text });

test("adapter: a negated pitch title is never the choice; the reading's note counts only as one letter; unsure is asked", () => {
  const pick = (text, note = null) => studio.directorStudioBuild("choose-pitch", { ...NO_ARGS, note }, pitchCtx(text));
  /* The build validates through the planning owner; only the letter it resolved, or the one pitch question, is checked here. */
  const letter = (built) => built.command?.choice ?? built.targets?.choice ?? (built.clarify?.startsWith("Which pitch") ? "ask" : JSON.stringify(built));
  assert.equal(letter(pick("Not the Iron Quiet one, the warmer one.")), "ask", "the only title named is negated");
  assert.equal(letter(pick("Not the Iron Quiet one, the warmer one.", "B")), "B", "the negated title no longer competes with the reading's letter");
  assert.equal(letter(pick("Anything but Lantern Road.")), "ask");
  assert.equal(letter(pick("I don't want Mistbound Stillness, give me the warm one.", "B")), "B");
  assert.equal(letter(pick("Not Iron Quiet but Lantern Road.")), "B", "a but starts the named one");
  assert.equal(letter(pick("Let's go with Lantern Road.")), "B", "a title not negated still counts");
  assert.equal(letter(pick("Let's go with the quieter one.", "Iron Quiet")), "ask", "a title in the note is the reading's paraphrase, not a letter");
  assert.equal(letter(pick("Let's go with the quieter one.", "pitch c")), "C");
  assert.equal(letter(pick("Let's go with the quieter one.", "C, the quiet one")), "ask", "only a single letter");
});

test("card: a pitch chosen from a description says how the words were read; a pitch named by its letter does not", () => {
  const command = { kind: "choose-pitch", binding: pitchBinding, choice: "B" };
  const described = studio.directorStudioCard(command, pitchCtx("Let's go with the warmer one."));
  assert.ok(described.lines.includes("I read your words “Let's go with the warmer one.” as pitch B “Lantern Road”. If you meant another pitch, tell me its letter instead."), described.lines.join("\n"));
  const lettered = studio.directorStudioCard(command, pitchCtx("Choose B."));
  assert.ok(!lettered.lines.some(line => line.startsWith("I read your words")), lettered.lines.join("\n"));
});

/* ── 5. a quote to keep is not the new words ────────────────────────────────────────────────────────────────────── */

test("adapter: a quoted thing to keep, or a quote that is not the request's object, is never a Shot's exact still words", () => {
  const P = "p-r15r";
  const film = { id: P, name: "Home", kind: "visual", song: null, shots: [{ id: "s1", index: 1, label: "Cabin", prompt: "A cabin at night with a red scarf on the rail.", motionPrompt: "" }],
    brief: "", treatment: "", targetDurationSeconds: 120, castPolicy: "ensemble", updatedAt: "2026-11-30T00:00:00.000Z", fps: 24 };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } };
  const build = (text, exactWords, guidance = { changes: ["make the still more moody"], keep: [] }) =>
    studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords }, { project: film, snapshot, history: [], selectedShot: null, text, guidance, requests: [text] }).command;
  /* A keep verb introduces the quote. */
  const kept = build("Make shot 1 moodier but keep the 'red scarf'.", "red scarf", { changes: ["make the still more moody"], keep: [] });
  assert.equal(kept.exactInstruction, undefined, "never the new words");
  assert.equal(kept.proposal?.origin, "director-proposal", "the described change is proposed");
  /* The reading recorded the quote as a keep. */
  assert.equal(build("For shot 1 use exactly: \"red scarf\"", "red scarf", { changes: ["make the still more moody"], keep: ["the red scarf"] }).exactInstruction, undefined);
  /* A quote inside a described change is not the request's object. */
  assert.equal(build("Make the \"sky\" darker in shot 1.", "sky").exactInstruction, undefined);
  /* The request's object: after "to", after a colon, or after "use exactly". */
  assert.equal(build(`Change shot 1's still to "${SNOW}"`, SNOW).exactInstruction, SNOW);
  assert.equal(build(`Shot 1: "${SNOW}"`, SNOW).exactInstruction, SNOW);
  assert.equal(build(`Keep the outfit and change shot 1's words to '${SNOW}'`, SNOW).exactInstruction, SNOW, "a keep earlier in the clause, then new words");
  /* The shared check, directly. */
  assert.equal(intent.directorArtistExactWords("red scarf", "keep the 'red scarf'"), null);
  assert.equal(intent.directorArtistExactWords("red scarf", "keep this: red scarf"), null);
  assert.equal(intent.directorArtistExactWords("sky", "make the 'sky' darker"), "sky", "without `object`, as before");
  assert.equal(intent.directorArtistExactWords("sky", "make the 'sky' darker", { object: true }), null);
});

/* ── 6. default sources, not yet saved ──────────────────────────────────────────────────────────────────────────── */

test("route: exact words for a Shot with no accepted direction say its default sources are not saved yet, in the preview and on the Save card", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context, [{ label: "Cabin", prompt: CURRENT, motionPrompt: "Snow falls." }]);
    const said = `For shot 1 use exactly: '${SNOW}'`;
    r.set({ studioKind: "preview-still-direction", args: { ...NO_ARGS, shotNumber: 1, exactWords: SNOW }, requests: [said] });
    const message = (await r.say(said)).assistantMessage;
    assert.ok(message.conversation.stillDirectionReview, message.text);
    assert.match(message.text, /Shot 1 \(“Cabin”\) has no saved still direction yet/);
    assert.doesNotMatch(message.text, /exactly as they are/);
    const card = message.conversation.semanticProposal;
    assert.ok(card.lines.some(line => line.includes("has no saved still direction yet")), card.lines.join("\n"));
    assert.ok(!card.lines.some(line => line.includes("stay exactly as they are")), card.lines.join("\n"));
    /* The Director's proposal for the same Shot says the same. */
    r.set({ operation: "revise-still", shot: 1, shotEvidence: "number", targetWords: "Shot 1", candidates: [1], changes: ["make the still more moody"], requests: ["Make Shot 1's still more moody"] });
    const proposed = (await r.say("Make Shot 1's still more moody.")).assistantMessage;
    assert.equal(proposed.conversation.stillDirectionReview?.instructionOrigin, "director-proposal", proposed.text);
    assert.match(proposed.text, /has no saved still direction yet/);
    assert.doesNotMatch(proposed.text, /exactly as they are/);
  } finally { restore(); }
});

test("save card: default sources are named as not saved yet; an accepted direction's images stay as they are", () => {
  const project = { id: "p-card", kind: "visual", song: null, shots: [{ id: "s1", index: 1, label: "Cabin" }] };
  const review = (revision) => ({ messageId: "m1", projectId: "p-card", shotId: "s1", shotNumber: 1, label: "Cabin", preview: { previewSha256: SHA("c") }, orderedInputLabels: ["Mara", "Cabin (front)"],
    instructionOrigin: "artist-words", replaces: { basis: { shotId: "s1", revision, instructionSha256: SHA("d") }, previousInstruction: "A cabin at night." } });
  const fresh = studio.directorStillProposalSaveCard(review(null), project);
  assert.ok(fresh.lines.includes("Shot 1 (“Cabin”) has no saved still direction yet: the default sources in the preview (Mara, Cabin (front)), not saved yet, become its sources when you save; its current words (“A cabin at night.”) are replaced."), fresh.lines.join("\n"));
  const saved = studio.directorStillProposalSaveCard(review("r1"), project);
  assert.ok(saved.lines.includes("Its ordered images stay exactly as they are; its current words (“A cabin at night.”) are replaced."), saved.lines.join("\n"));
});

/* ── 7. a still revision settles its Shot ───────────────────────────────────────────────────────────────────────── */

test("route: after a still revision of Shot 1, a follow-up (\"make it bluer too\") resolves to Shot 1 from the records", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "revise-still", shot: 1, shotEvidence: "number", targetWords: "Shot 1", candidates: [1], changes: ["make the still more moody"], requests: ["Make Shot 1's still more moody"] });
    const first = (await r.say("Make Shot 1's still more moody.")).assistantMessage;
    assert.equal(first.conversation.semantic.revision, "still", first.text);
    assert.equal(first.conversation.semantic.shotId, r.shots[0].id);
    r.set({ operation: "revise-still", shot: 1, shotEvidence: "conversation", targetWords: "it", candidates: [1], changes: ["make the still more moody", "bluer"], requests: ["make it bluer too"] });
    const next = (await r.say("make it bluer too")).assistantMessage;
    assert.doesNotMatch(next.text, /^Do you mean/, next.text);
    assert.equal(next.conversation.stillDirectionReview?.shotNumber, 1, next.text);
    assert.equal(next.conversation.stillDirectionReview.instructionOrigin, "director-proposal");
    assert.match(r.prompts.at(-1).map(row => row.content).join("\n"), /It is about Shot 1\./, "the conversation's state names the Shot");
  } finally { restore(); }
});

/* ── 8. the proposal's length check ─────────────────────────────────────────────────────────────────────────────── */

test("proposal checks: an instruction more than twice the current characters plus 400 is refused, also when its word count is small", () => {
  const current = "A cabin at night.";
  const check = (proposed) => stillProposal.directorStillProposalChecks({ current, proposed, draft: { instruction: proposed, keptWords: [], changed: [] }, changes: ["make it moodier"], keep: [] });
  const long = `A cabin at night, ${"blue".repeat(120)}.`;
  assert.ok(long.length > 2 * current.length + 400 && long.split(/\s+/).length < 10);
  assert.ok(check(long).some(row => row.includes(`(${long.length} characters against ${current.length})`)), check(long).join("\n"));
  assert.ok(!check("A cabin at night under a dark blue sky.").some(row => row.includes("characters against")));
});
