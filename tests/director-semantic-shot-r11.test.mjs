/**
 * THE SEMANTIC SHOT INTERFACE, FINISHED (r11, owner directive 2026-11-29). The 35B reads the artist's request and proposes one
 * bounded operation; the application establishes the Shot from the records and the artist's own words, asks one question
 * when it cannot, and hands a validated operation to the existing owners. These tests pin the APPLICATION's side and the
 * route's precedence (the review's findings), with the model stubbed through `setDirectorSemanticForTests`. The model's own
 * reading is measured live against a frozen set (zb-v1-work/r11), never here. Not a qualification measure.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const planning = await import("@/lib/director/motion-planning-server");
after(() => server.setDirectorSemanticForTests(null));

const LABELS = ["", "Farmhouse at dawn", "Mara at the gate", "The path down", "Reeds", "The jetty", "She sits", "Her hands", "The water", "The silver shape", "She looks up", "Walk to the end", "Empty jetty"];
const shot = (index, fields = {}) => ({ id: `s${index}`, index, label: LABELS[index], keyframe: { filename: `k${index}.png`, subfolder: "", type: "output" },
  motionPrompt: "She walks slowly to the end.", status: "draft", takes: [], seed: 1000 + index, ...fields });
const film = { shots: Array.from({ length: 12 }, (_, i) => shot(i + 1)) };
const reading = (fields) => ({ operation: "revise-motion", shot: 11, shotEvidence: "number", targetWords: "shot 11", candidates: [11], changes: [], keep: [], mode: "do-now",
  presupposes: "nothing", declined: [], reason: "", ...fields });
const RECORDS = { approvalRecorded: () => false, proposalRecorded: () => false };
const decide = (fields, records = {}) => intent.directorSemanticDecision(reading(fields), film, { ...RECORDS, ...records });

/* ── the application's decision ───────────────────────────────────────────────────────────────────────────────────── */

test("c17: a description that fits several Shots is asked about once; it is never drafted against the model's guess", () => {
  const empty = decide({ shot: 12, shotEvidence: "description", targetWords: "the empty one", candidates: [1, 4, 8, 12] }, { artistWords: ["the empty one, slow it down"] });
  assert.equal(empty.kind, "clarify");
  assert.match(empty.question, /^Do you mean Shot 12 \(“Empty jetty”\) or Shot 1 .* or Shot 4 .* or Shot 8 /);
  /* A number the model says was typed is believed only when the artist's words contain it. */
  const claimed = decide({ shot: 3, shotEvidence: "number", candidates: [3, 11] }, { artistWords: ["the walking one, again"] });
  assert.equal(claimed.kind, "clarify", "the model said 'number' but no 3 was typed: a description, and two Shots fit");
  const typed = decide({ shot: 3, shotEvidence: "number", candidates: [3, 11] }, { artistWords: ["shot 3 again please"] });
  assert.deepEqual([typed.kind, typed.established], ["owner", "number"]);
  /* A target carried from an earlier turn holds only when an earlier turn resolved it. */
  const carried = decide({ shot: 11, shotEvidence: "conversation", candidates: [11] }, { artistWords: ["slower please"], earlierShots: [11] });
  assert.deepEqual([carried.kind, carried.established], ["owner", "conversation"]);
  assert.equal(decide({ shot: 11, shotEvidence: "conversation", candidates: [3, 11] }, { artistWords: ["slower please"], earlierShots: [] }).kind, "clarify");
  assert.deepEqual([decide({ shot: 6, shotEvidence: "selected", candidates: [6] }, { artistWords: ["slower"], selectedShot: 6 }).established], ["selected"]);
  /* Live r11 (c17 again): the model listed ONE candidate for "the empty one". A description alone never prepares anything:
     the Shot is named and confirmed by its number; a read still proceeds. */
  const single = decide({ shot: 12, shotEvidence: "description", targetWords: "the empty one", candidates: [12] }, { artistWords: ["the empty one, slow it down"] });
  assert.deepEqual([single.kind, single.question], ["clarify", "Do you mean Shot 12 (“Empty jetty”)? Say yes and I'll prepare a revised motion instruction for it, or tell me which Shot."]);
  assert.equal(decide({ operation: "variation-take", shot: 8, shotEvidence: "description", candidates: [8] }, { artistWords: ["the water one, give me another go at it"] }).kind, "clarify");
  assert.deepEqual([decide({ operation: "inspect-shot", shot: 8, shotEvidence: "description", candidates: [8] }, { artistWords: ["what's on the water one"] }).kind], ["owner"]);
  /* The Shot's own title typed in full (two content words or more) establishes it; a one-word title is a description. */
  const titled = decide({ operation: "reproduce-take", shot: 11, shotEvidence: "description", candidates: [11] }, { artistWords: ["rerun the walk-to-the-end shot exactly as it was"] });
  assert.deepEqual([titled.kind, titled.established], ["owner", "title"]);
  assert.deepEqual([decide({ shot: 9, shotEvidence: "description", candidates: [9] }, { artistWords: ["ok so slow it right down", "Let's talk about the silver shape one."] }).established], ["title"]);
  assert.equal(decide({ operation: "variation-take", shot: 8, shotEvidence: "description", candidates: [8] }, { artistWords: ["the water one, another go"] }).kind, "clarify", "“The water” is one word: a description");
  const confirmed = decide({ shot: 12, shotEvidence: "number", candidates: [12] }, { artistWords: ["shot 12", "the empty one, slow it down"] });
  assert.deepEqual([confirmed.kind, confirmed.established], ["owner", "number"], "the artist's number establishes it");
});

test("nonexistent, hypothetical, deferred, declined and bare confirmations prepare nothing", () => {
  assert.match(decide({ shot: 14 }).question, /no Shot 14; it has 12 Shots, numbered 1–12/);
  assert.equal(decide({ mode: "hypothetical" }, { artistWords: ["shot 11"] }).kind, "pass");
  assert.equal(decide({ operation: "variation-take", mode: "deferred" }, { artistWords: ["shot 11"] }).kind, "pass");
  assert.equal(decide({ operation: "variation-take", declined: ["variation-take"] }, { artistWords: ["shot 11"] }).kind, "pass");
  assert.equal(decide({ operation: "inspect-shot", mode: "hypothetical" }, { artistWords: ["shot 11"] }).kind, "owner", "a read is still answered");
  assert.match(decide({ operation: "clarify", shot: null, candidates: [] }).question, /^Which Shot do you mean\?/);
  assert.match(decide({ presupposes: "earlier-approval", operation: "variation-take" }, { artistWords: ["shot 11"] }).question, /no approval on record for Shot 11 .* an earlier yes is not kept as an authorization/);
  assert.equal(decide({ presupposes: "earlier-proposal", operation: "reproduce-take", shot: 12, candidates: [12] }, { artistWords: ["yeah ok go ahead and render shot 12"] }).kind, "clarify",
    "a confirmation of a proposal the records do not hold prepares nothing");
  /* A bare go-ahead with nothing on record is answered as such, whatever mode the reading gave it (live r11). */
  const bare = decide({ operation: "clarify", shot: null, candidates: [], mode: "deferred", presupposes: "earlier-proposal" }, { artistWords: ["yep go for it"] });
  assert.match(bare.question, /^Nothing in this conversation is waiting for your go-ahead, and a yes typed here never starts a render\./);
  assert.equal(decide({ operation: "clarify", shot: null, candidates: [], mode: "deferred" }, { artistWords: ["maybe later, not now"] }).kind, "pass", "a plain deferral is conversation");
});

test("the specialist is handed what to change and what to keep, as the Studio's note; its account of the draft is the Studio's", () => {
  const note = planning.directorMotionHandoffNote("She walks slowly along the wall.", ["a slower walk"], ["the camera does not move", "the opening still"]);
  assert.match(note, /^THE DIRECTOR'S READING OF THE ARTIST'S REQUEST \(the Studio's note, not the artist's words\)/);
  assert.match(note, /Change: a slower walk\./);
  assert.match(note, /Keep as it is: the camera does not move; the opening still\./);
  assert.match(note, /never camera equipment/);
  const text = planning.directorMotionDraftText(11, { diff: { before: "She walks slowly.", after: "She walks at half her pace, reaching only the middle of the wall.", changed: true }, sourceFields: { camera: { mode: "static" } } },
    ["a slower walk"], ["the camera does not move"]);
  assert.match(text, /It is a proposal: nothing is saved and nothing renders until you save it and then authorize a take\./);
  assert.match(text, /Saved now: “She walks slowly\.”\n\nProposed: “She walks at half her pace/);
  /* r13: the static camera line says what the measured sentence does (keeps a subject framed), not "held about 5 in 12". */
  assert.doesNotMatch(text, /held only about 5 times in 12/);
  assert.doesNotMatch(text, /\bI will\b|\bgenerat/i, "a draft never promises a render");
  assert.match(planning.directorMotionDraftText(11, { diff: { before: "A", after: "A", changed: false }, sourceFields: {} }, ["slower"], []), /same as the saved instruction/);
  /* Live r11 journey: the specialist copied the saved sentence into two fields. The Studio says so before Save. */
  const copied = planning.directorMotionDraftText(11, { diff: { before: "She walks slowly.", after: "She walks slowly. She walks along a wall. She walks slowly.", changed: true }, sourceFields: {} }, ["a slower walk"], []);
  assert.match(copied, /Before you save: the proposal still contains the saved instruction word for word and repeats a sentence, so it may not change what you asked for\./);
  assert.doesNotMatch(text, /Before you save/, "a draft that rewrites the instruction is not flagged");
  /* Owner, 2026-11-29 (the journey): a camera move the artist did not ask for is named before Save. */
  const moved = planning.directorMotionDraftText(11, { diff: { before: "She walks slowly along the wall.", after: "She walks slowly along the wall. The camera follows her movement along the wall.", changed: true }, sourceFields: {} }, ["a slower walk"], []);
  assert.match(moved, /This draft also adds a camera move you did not ask for: “The camera follows her movement along the wall\.” A moving camera carries the take away from the opening still/);
  assert.doesNotMatch(planning.directorMotionDraftText(11, { diff: { before: "She walks.", after: "She walks. The camera follows her.", changed: true }, sourceFields: {} }, ["have the camera follow her"], []), /did not ask for/, "an asked-for move is not flagged");
});

/* ── the real route, with the interpreter stubbed ──────────────────────────────────────────────────────────────────── */

async function route(context, { shots = 12, keyframes = false } = {}) {
  const store = await import("@/lib/projects/store");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const director = await import("@/lib/projects/director");
  const created = await store.createProject({ name: `Semantic ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "Mara waits on the jetty.", treatment: "Mara waits on the jetty at dawn." });
  for (let index = 1; index <= shots; index += 1) await store.addShot(created.id, { label: LABELS[index], prompt: "A still.", motionPrompt: `Motion of shot ${index}.` });
  const project = await store.getProject(created.id);
  let general = 0, readings = 0, next = null;
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { general += 1; return Response.json({ choices: [{ message: { content: "A slower walk would let the dawn settle." } }] }); }
    throw new Error(`unexpected request ${href}`);
  });
  const planner = { role: "planner", basis: "planner-idle", reason: "" };
  const set = (fields, extra = {}) => { next = fields; server.setDirectorSemanticForTests({ select: async () => planner, sleep: async () => undefined, waitMs: 10,
    brain: async () => { readings += 1; return JSON.stringify(reading(next)); }, ...extra }); };
  const say = async (text, body = {}) => (await (await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, shotId: null, requestId: `r11-${randomUUID()}`, ...body }) }), { params: Promise.resolve({ projectId: project.id }) })).json());
  const raw = async (body) => (await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: project.id }) })).json();
  return { project, store, director, set, say, raw, counts: () => ({ general, readings }) };
}
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };

test("route: an ambiguous description is asked about, a nonexistent Shot is named, a selected Shot that differs is asked about", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "revise-motion", shot: 12, shotEvidence: "description", targetWords: "the empty one", candidates: [1, 4, 8, 12] });
    const ambiguous = await r.say("the empty one, slow it down");
    assert.match(ambiguous.assistantMessage.text, /^Do you mean Shot 12/);
    assert.deepEqual([ambiguous.assistantMessage.conversation.semantic.decision, ambiguous.assistantMessage.conversation.motionCandidate], ["clarify", undefined]);
    r.set({ operation: "variation-take", shot: 14, shotEvidence: "number", candidates: [14] });
    assert.match((await r.say("another go at shot 14 pls")).assistantMessage.text, /no Shot 14; it has 12 Shots/);
    r.set({ operation: "revise-motion", shot: 4, shotEvidence: "number", candidates: [4] });
    const pinned = await r.say("slow shot 4 down", { shotId: r.project.shots.find(row => row.index === 3).id });
    /* (asked before the Shot's own requirements: which Shot comes first) */
    assert.match(pinned.assistantMessage.text, /^You have Shot 3 \(“The path down”\) selected, but your words point to Shot 4/);
  } finally { restore(); }
});

test("route: bound cards and typed owner phrases keep their place; a replayed request is answered once", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "inspect-shot", shot: 3, shotEvidence: "number", candidates: [3] });
    await r.say("Shot 3, the second option.", { replyToMessageId: "some-question" });
    await r.say("Authorize one run for this proposed motion test.");
    assert.equal(r.counts().readings, 0, "neither a bound card nor the owner's typed sentence is read by the interpreter");
    const requestId = `r11-${randomUUID()}`;
    const first = await r.raw({ text: "what's on shot 3?", shotId: null, requestId });
    const again = await r.raw({ text: "what's on shot 3?", shotId: null, requestId });
    assert.equal(first.assistantMessage.id, again.assistantMessage.id, "the same request replays its recorded answer");
    assert.equal(r.counts().readings, 1, "and the interpreter read it once");
    assert.match(first.assistantMessage.text, /^Shot 3 \(“The path down”\)/);
  } finally { restore(); }
});

test("route: hypothetical and declined requests go to the conversation, never to a word-matched owner", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "revise-motion", shot: 11, mode: "hypothetical", candidates: [11] });
    const hypo = await r.say("if I wanted shot 11 slower, what would you change?");
    assert.equal(hypo.assistantMessage.conversation.motionCandidate, undefined);
    assert.equal(hypo.assistantMessage.conversation.motionTestProposal, undefined);
    assert.equal(r.counts().readings, 1, "the hypothetical was read once");
  } finally { restore(); }
});

test("route: when the 35B is unavailable the Director says so and keeps the message; it never answers without a reading", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "inspect-shot", shot: 3, candidates: [3] }, { select: async () => ({ role: "chat", basis: "planner-not-up", reason: "" }),
      availability: async () => ({ why: "the 35B planner model was stopped from the System page, and it is not restarted automatically", returning: false }) });
    const down = await r.say("what's on shot 3?");
    assert.match(down.assistantMessage.text, /^I can't read your message properly right now: the 35B planner model was stopped from the System page/);
    assert.match(down.assistantMessage.text, /Your message is saved here/);
    assert.equal(down.userMessage.text, "what's on shot 3?", "the artist's words are kept as they were");
    assert.deepEqual([r.counts().general, r.counts().readings], [0, 0], "no 4B answer and no reading stood in");
    /* On its way back: the turn waits, then reads. */
    let polls = 0;
    r.set({ operation: "inspect-shot", shot: 3, candidates: [3] }, { select: async () => (polls++ < 2 ? { role: "chat", basis: "renders", reason: "" } : { role: "planner", basis: "planner-idle", reason: "" }),
      availability: async () => ({ why: "the 35B planner model is being restored after renders", returning: true }) });
    const back = await r.say("what's on shot 3?");
    assert.match(back.assistantMessage.text, /^Shot 3 \(“The path down”\)/);
    assert.equal(back.assistantMessage.conversation.semantic.waited.why, "the 35B planner model is being restored after renders");
  } finally { restore(); }
});

test("route: a target carried from an earlier turn's record is followed; the artist's words are stored as typed and the reading separately", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "inspect-shot", shot: 11, shotEvidence: "number", candidates: [11] });
    const first = await r.say("whats going on with shot 11");
    assert.equal(first.assistantMessage.conversation.semantic.shot, 11);
    r.set({ operation: "inspect-shot", shot: 11, shotEvidence: "conversation", targetWords: "it", candidates: [11], changes: ["slower"], keep: ["the opening image"] });
    const follow = await r.say("and what does it say about her pace");
    assert.match(follow.assistantMessage.text, /^Shot 11 \(“Walk to the end”\)/);
    assert.equal(follow.userMessage.text, "and what does it say about her pace");
    assert.deepEqual([follow.assistantMessage.conversation.semantic.established, follow.assistantMessage.conversation.semantic.changes, follow.assistantMessage.conversation.semantic.keep],
      ["number", ["slower"], ["the opening image"]], "the earlier artist turn typed 11, so the target is established by that number");
  } finally { restore(); }
});

test("route: a retry after an unavailable reply is read by the 35B again, with its own answer; it never reaches the 4B", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "inspect-shot", shot: 3, candidates: [3] }, { select: async () => ({ role: "chat", basis: "planner-not-up", reason: "" }),
      availability: async () => ({ why: "the 35B planner model is not running", returning: false }) });
    const requestId = `r11-${randomUUID()}`;
    const down = await r.raw({ text: "what's on shot 3?", shotId: null, requestId });
    assert.match(down.assistantMessage.text, /^I can't read your message properly right now/);
    r.set({ operation: "inspect-shot", shot: 3, candidates: [3] });
    const again = await r.raw({ text: "what's on shot 3?", shotId: null, requestId, retry: true });
    assert.match(again.assistantMessage.text, /^Shot 3 \(“The path down”\)/, "the retry is answered from the reading, not the earlier refusal");
    assert.notEqual(again.assistantMessage.id, down.assistantMessage.id);
    assert.equal(again.userMessage.id, down.userMessage.id, "the artist's message is the same message");
    assert.deepEqual([r.counts().readings, r.counts().general], [1, 0], "the 35B read the retry; no 4B answer stood in");
  } finally { restore(); }
});

test("route: an exact typed owner command keeps its owner; a Film-plan correction in ordinary words is still read", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "inspect-shot", shot: 3, shotEvidence: "number", candidates: [3] });
    await r.say("Show me Shot 3's opening still instruction");
    assert.equal(r.counts().readings, 0, "the still-direction preview is its owner's typed command");
    const save = await r.say("Save this opening still instruction");
    assert.equal(r.counts().readings, 0, "a typed Save its owner refuses (no displayed review) is still its owner's to answer");
    assert.match(save.assistantMessage?.text ?? save.error, /Review the exact opening still instruction/);
    r.set({ operation: "revise-motion", shot: 11, shotEvidence: "number", candidates: [11], changes: ["slower"] });
    await r.say("Fix shot 11, she moves too fast.");
    assert.equal(r.counts().readings, 1, "a correction in ordinary words is the reading's to understand");
  } finally { restore(); }
});

/* ── r12: preservation, go-ahead and grounded discussion ─────────────────────────────────────────────────────────────── */

test("r12 route: 'Keep the opening image.' is noted for its Shot and drafts nothing; the next revision is handed the keep", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "preserve", shot: 11, shotEvidence: "conversation", candidates: [11], keep: ["the opening image"] }, {});
    const noted = await r.say("Keep the opening image.");
    assert.equal(noted.assistantMessage.text, "Noted for Shot 11 (“Walk to the end”), to stay as it is: the opening image. Nothing was changed, drafted or rendered. I'll hand it to the next motion revision you ask for on that Shot; a new take keeps the opening image and the saved instruction as they are.");
    assert.deepEqual([noted.assistantMessage.conversation.semantic.decision, noted.assistantMessage.conversation.motionCandidate], ["noted", undefined]);
    assert.equal(r.counts().general, 0, "no model answer and no specialist");
    const messages = await r.director.readDirectorMessages(r.project.id, 100);
    const s11 = r.project.shots.find(row => row.index === 11), s3 = r.project.shots.find(row => row.index === 3);
    assert.deepEqual(server.directorSemanticHeldKeeps(messages, s11.id), ["the opening image"], "the keep stands on the conversation's record for Shot 11, by id");
    assert.deepEqual(server.directorSemanticHeldKeeps(messages, s3.id), []);
    /* Review r12 (M8): a keep applies to the next revision only, never forever. */
    await r.director.appendDirectorMessage(r.project.id, { role: "assistant", shotId: s11.id, shotLabel: s11.label, text: "A draft.", action: "reply",
      conversation: { kind: "reply", source: "planner", motionCandidate: { id: "c1" } } });
    assert.deepEqual(server.directorSemanticHeldKeeps(await r.director.readDirectorMessages(r.project.id, 100), s11.id), [], "a revision since then has taken it");
    /* …and a keep with no established Shot asks which Shot, promising nothing. */
    r.set({ operation: "preserve", shot: null, candidates: [], keep: ["the slow pace"] });
    assert.equal((await r.say("keep the slow pace")).assistantMessage.text, "Noted: the slow pace. Which Shot is it for? Nothing was changed, drafted or rendered.");
  } finally { restore(); }
});

test("r12 route: a go-ahead is matched against what the Studio last offered; a typed yes never authorizes, and a stale or other-Shot offer is not re-presented", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "confirm", shot: null, candidates: [] });
    const nothing = await r.say("yep, go for it");
    assert.match(nothing.assistantMessage.text, /^Nothing in this conversation is waiting for your go-ahead, and a yes typed here never starts a render\./);
    const s11 = r.project.shots.find(row => row.index === 11);
    await r.director.appendDirectorMessage(r.project.id, { role: "assistant", shotId: s11.id, shotLabel: s11.label, text: "Proposed Shot 11.", action: "reply",
      conversation: { kind: "reply", source: "system", motionTestProposal: { shotId: s11.id, proposalSha: "a".repeat(64), seedChoice: { choice: "variation", seed: 7, previousSeed: 5 } } } });
    r.set({ operation: "confirm", shot: 4, shotEvidence: "number", candidates: [4] });
    const other = await r.say("yes do shot 4");
    assert.match(other.assistantMessage.text, /^Nothing for Shot 4 is waiting for your go-ahead/, "the waiting offer is Shot 11's; Shot 4 has none (r13)");
    r.set({ operation: "confirm", shot: null, candidates: [] });
    const stale = await r.say("ok go");
    /* r13 review: a proposal whose inputs no longer hold is not waiting at all. */
    assert.match(stale.assistantMessage.text, /^Nothing in this conversation is waiting for your go-ahead/);
    assert.equal(stale.assistantMessage.conversation.motionTestProposal, undefined, "a stale proposal is not re-presented");
    assert.equal(r.counts().general, 0);
  } finally { restore(); }
});

test("r12 route: a discussion about a Shot the records establish is answered with that Shot in view (the jetty answer)", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const prompts = [];
    const original = globalThis.fetch;
    context.mock.method(globalThis, "fetch", async (url, init = {}) => {
      if (String(url).endsWith("/v1/chat/completions")) prompts.push(String(init.body));
      return original(url, init);
    });
    r.set({ operation: "inspect-shot", shot: 11, shotEvidence: "number", candidates: [11] });
    await r.say("whats going on with shot 11");
    /* As on the r11 journey: no number in the words; the Shot was resolved by an earlier turn on the records. */
    r.set({ operation: "discuss", shot: 11, shotEvidence: "conversation", targetWords: "that shot", candidates: [11] });
    await r.say("What do you think makes her walk feel lonely in that shot?");
    assert.equal(prompts.length, 1, "one creative answer");
    /* The pack's focus section names the Shot whole ("Shot 11 \"Walk to the end\", … status …"); without a focus it says none is named. */
    assert.ok(prompts[0].includes('Shot 11 \\"Walk to the end\\"'), "Shot 11 is the creative answer's focus");
    assert.ok(prompts[0].includes("Its own words above say where it happens; the story says who and why."), "r13: which source says where");
    assert.ok(!prompts[0].includes("No Shot is selected or named."), "the answer is not left without a Shot in view");
    /* Live r12: "here" with no Shot read; the latest validated turn's Shot is the answer's focus. */
    r.set({ operation: "discuss", shot: null, shotEvidence: "none", targetWords: "", candidates: [] });
    await r.say("Why does she feel lonely here?");
    assert.ok(prompts[1].includes('Shot 11 \\"Walk to the end\\"'), "grounded in the Shot the conversation is on");
    /* r13 demo: the anchor sits right before the question, the Shot's own words in it. */
    const sent = JSON.parse(prompts[1]).messages;
    assert.equal(sent.at(-2).role, "system");
    assert.match(sent.at(-2).content, /^This question is about Shot 11 "Walk to the end"\. Where it happens comes from its own words/);
    assert.equal(sent.at(-1).content, "Why does she feel lonely here?");
  } finally { restore(); }
});

test("r12 route: a yes to the Studio's own Shot question carries out that question's operation on that Shot, through every check; a yes after anything else does not", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "variation-take", shot: 11, shotEvidence: "description", targetWords: "the wall walk", candidates: [11] });
    const asked = await r.say("the wall walk one, have another crack at it");
    assert.equal(asked.assistantMessage.text, "Do you mean Shot 11 (“Walk to the end”)? Say yes and I'll prepare a proposal for another take of it, or tell me which Shot.");
    r.set({ operation: "confirm", shot: null, candidates: [] });
    const yes = await r.say("yep");
    /* The fixture's Shots have no opening still: the confirmed operation reaches the decision's own check, never around it. */
    assert.match(yes.assistantMessage.text, /^Shot 11 \(“Walk to the end”\) has no opening still yet, so there is nothing to animate\./);
    assert.equal(yes.assistantMessage.conversation.semantic.operation, "variation-take", "the question's operation, from its record");
    /* Live r12: the model may read the yes as the operation itself on the asked Shot; it is the same yes. */
    r.set({ operation: "variation-take", shot: 11, shotEvidence: "description", targetWords: "the wall walk", candidates: [11] });
    const askedAgain = await r.say("the wall walk one, have another crack at it");
    assert.match(askedAgain.assistantMessage.text, /^Do you mean Shot 11/);
    r.set({ operation: "variation-take", shot: 11, shotEvidence: "conversation", targetWords: "", candidates: [11] });
    const yesAsOperation = await r.say("yep");
    assert.match(yesAsOperation.assistantMessage.text, /^Shot 11 \(“Walk to the end”\) has no opening still yet/, "read as the operation, still the confirmation");
    r.set({ operation: "confirm", shot: null, candidates: [] });
    const again = await r.say("yep");
    assert.match(again.assistantMessage.text, /^Nothing in this conversation is waiting for your go-ahead/, "the yes only answers the Studio's latest question");
  } finally { restore(); }
});

test("r12 review: 'yes, but not yet' prepares nothing; a reply that also fits another Shot is not a yes; a yes resent after an unavailable reply still answers the question", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const ask = async () => {
      r.set({ operation: "variation-take", shot: 11, shotEvidence: "description", targetWords: "the wall walk", candidates: [11] });
      assert.match((await r.say("the wall walk one, have another crack at it")).assistantMessage.text, /^Do you mean Shot 11/);
    };
    await ask();
    r.set({ operation: "confirm", shot: null, candidates: [], mode: "deferred" });
    const generalBefore = r.counts().general;
    const later = await r.say("yes, but not yet");
    assert.doesNotMatch(later.assistantMessage.text, /no opening still/, "the confirmed operation was not carried out (M2)");
    assert.equal(r.counts().general, generalBefore + 1, "the conversation answered it");
    await ask();
    r.set({ operation: "revise-motion", shot: 11, shotEvidence: "description", targetWords: "the other walking one", candidates: [11, 3] });
    const other = await r.say("no, the other walking one");
    assert.match(other.assistantMessage.text, /^Do you mean Shot 11 \(“Walk to the end”\) or Shot 3/, "not a yes: two Shots fit (M3)");
    await ask();
    r.set({ operation: "confirm", shot: null, candidates: [] }, { select: async () => ({ role: "chat", basis: "planner-not-up", reason: "" }),
      availability: async () => ({ why: "the 35B planner model is not running", returning: false }) });
    assert.match((await r.say("yep")).assistantMessage.text, /^I can't read your message properly right now/);
    r.set({ operation: "confirm", shot: null, candidates: [] });
    const resent = await r.say("yep");
    assert.match(resent.assistantMessage.text, /^Shot 11 \(“Walk to the end”\) has no opening still yet/, "the resend answers the question before the unavailable reply (M9)");
  } finally { restore(); }
});

/* ── r13: agreement resolves to the waiting offer; several are asked about; the Shot's own words ground a discussion ── */

test("r13: agreeing to a waiting offer is a confirmation whatever operation the model also named", () => {
  const confirm = decide({ operation: "variation-take", shot: 11, shotEvidence: "conversation", candidates: [11], agreesToPending: true }, { artistWords: ["Yep, go for it."], earlierShots: [11] });
  assert.equal(confirm.kind, "confirm", "live r12: 'Yep, go for it.' read as variation-take drew a new seed");
  assert.equal(decide({ operation: "variation-take", shot: 11, shotEvidence: "number", candidates: [11] }, { artistWords: ["another take of shot 11"] }).kind, "owner", "asking for another take is not agreement");
  assert.equal(intent.parseDirectorSemanticReading(JSON.stringify({ operation: "discuss", camera: "frame-subject", agreesToPending: false })).reading.camera, "frame-subject");
});

test("r13: the waiting take proposals come from the records; a granted proposal is no longer waiting", () => {
  const msg = (id, shotId, proposalSha) => ({ id, role: "assistant", shotId, text: "", conversation: { kind: "reply", motionTestProposal: { shotId, proposalSha, seedChoice: { choice: "variation", seed: 7, previousSeed: 5 } } } });
  const history = [msg("a", "s11", "1".repeat(64)), msg("b", "s3", "2".repeat(64)), msg("c", "s11", "3".repeat(64))];
  const waiting = server.directorPendingTakeProposals(history, "p", () => []);
  assert.deepEqual([...waiting.keys()], ["s11", "s3"]);
  assert.equal(waiting.get("s11").messageId, "c", "the latest proposal per Shot");
  assert.deepEqual([...server.directorPendingTakeProposals(history, "p", () => [{ proposalSha: "3".repeat(64) }]).keys()], ["s3"], "authorized: no longer waiting");
});

test("r13 route: with several offers waiting and none just made, a go-ahead asks which; the card just shown wins over a selected Shot; old offers are not 'it'", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const fresh = await r.store.getProject(r.project.id);
    const shotOf = (index) => fresh.shots.find(row => row.index === index);
    /* Drafts: current while their Shot is unchanged and unsaved (the fixture's Shots have no stills, so no take is current). */
    const offer = (shot, id) => r.director.appendDirectorMessage(r.project.id, { role: "assistant", shotId: shot.id, shotLabel: shot.label, text: "A draft.", action: "reply",
      conversation: { kind: "reply", source: "planner", motionCandidate: { id, shotRevision: shot.updatedAt } } });
    await offer(shotOf(11), "c11"); await offer(shotOf(3), "c3");
    r.set({ operation: "inspect-shot", shot: 4, shotEvidence: "number", candidates: [4] });
    await r.say("what's on shot 4?");
    r.set({ operation: "confirm", shot: null, candidates: [], agreesToPending: true });
    const which = await r.say("yep, go for it");
    assert.match(which.assistantMessage.text, /^Do you mean the revised motion instruction for Shot 11 \(“Walk to the end”\) or the revised motion instruction for Shot 3 \(“The path down”\)\?/);
    await offer(shotOf(3), "c3b");
    /* Shot 4 selected in the interface, the card just shown is Shot 3's: the card wins (review r13, M5). */
    r.set({ operation: "variation-take", shot: 4, shotEvidence: "selected", candidates: [4], agreesToPending: true });
    const shown = await r.say("yep, go for it", { shotId: shotOf(4).id });
    assert.match(shown.assistantMessage.text, /^The revised motion instruction for Shot 3 \(“The path down”\) is waiting: press Save on its card/);
    assert.equal(shown.assistantMessage.conversation.motionCandidate.id, "c3b", "the same draft, re-presented; nothing new is drafted");
    /* Twelve exchanges later, those offers are not what a yes refers to (review r13, M4). */
    r.set({ operation: "discuss", shot: null, candidates: [] });
    for (let i = 0; i < 6; i += 1) await r.say(`thinking out loud ${i}`);
    r.set({ operation: "confirm", shot: null, candidates: [], agreesToPending: true });
    assert.match((await r.say("ok go")).assistantMessage.text, /^Nothing in this conversation is waiting for your go-ahead/);
  } finally { restore(); }
});

test("r13 demo: a Shot number at the end of a sentence is a Shot number ('Try another take of Shot 11.'); a decimal is not", () => {
  assert.deepEqual([decide({ operation: "variation-take", shot: 11, shotEvidence: "number", candidates: [11] }, { artistWords: ["Try another take of Shot 11."] }).established], ["number"]);
  assert.equal(decide({ operation: "variation-take", shot: 11, shotEvidence: "number", candidates: [11] }, { artistWords: ["make shot 11.5 seconds"] }).kind, "clarify");
});

test("r13 demo (r16: after the whole intent): the reading decides agreement before the operation, and is told the conversation's state right before the words", () => {
  /* r16: the message's acts and the earlier requests still wanted come first; agreement is still decided before the operation. */
  assert.deepEqual(intent.DIRECTOR_SEMANTIC_SCHEMA.required.slice(0, 4), ["intent", "stillWanted", "agreesToPending", "operation"]);
  assert.deepEqual(Object.keys(intent.DIRECTOR_SEMANTIC_SCHEMA.properties).slice(0, 4), ["intent", "stillWanted", "agreesToPending", "operation"]);
  const messages = intent.directorSemanticMessages({ rows: [], recent: [], text: "Yep, go for it.", focusedShot: null, state: "THE CONVERSATION NOW (from the Studio's records): It is about Shot 11." });
  assert.deepEqual(messages.slice(-2).map(row => row.role), ["system", "user"]);
  assert.match(messages.at(-2).content, /^THE CONVERSATION NOW/);
});
