/**
 * THE STUDIO-WIDE SEMANTIC DIRECTOR (r14, owner directive 2026-11-29). The 35B reads the artist's natural words; the
 * application resolves every target from the records, validates the command through its family's own parser, and reaches
 * the EXISTING owner: reads, previews and unadopted drafts directly; anything that saves, creates, adopts or applies only
 * on the artist's press of a server-written card naming that exact command. These tests drive the real route with the
 * reader stubbed (`setDirectorSemanticForTests`) and read the owner's record back; the adapters are also driven alone
 * against synthetic records. The model's own reading is measured live, never here. Not a qualification measure.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const server = await import("@/lib/director/semantic-shot-server");
const studio = await import("@/lib/director/semantic-studio");
const { directorCommandSha } = await import("@/lib/director/semantic-basis");
const { stableJsonSha256 } = await import("@/lib/comfy/template-parity");
const { planningSha } = await import("@/lib/projects/planning/staleness");
const { projectTimelineEditExpected } = await import("@/lib/projects/timeline-edit-authority");
after(() => server.setDirectorSemanticForTests(null));

const SHA = (c) => c.repeat(64);
const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, shot: null, shotEvidence: "none", targetWords: "", candidates: [],
  changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });
/* A single-character Film's draft: one character, two places, each named in the outline. */
const STORY = { title: "Coming Home", outline: "Mara walks the lane to the Farmhouse and stops at the Kitchen Door without going in.",
  characters: [{ name: "Mara", role: "a woman returning home", design: "the daughter who left" }],
  locations: [{ name: "Farmhouse", description: "Her childhood home." }, { name: "Kitchen Door", description: "The door she does not open." }] };

/* ── the real route, with the reader stubbed ────────────────────────────────────────────────────────────────────────── */

async function route(context, { shots = 0, brief = null } = {}) {
  const store = await import("@/lib/projects/store");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const created = await store.createProject({ name: `Studio ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  if (brief) await store.updateProject(created.id, { brief });
  for (let index = 1; index <= shots; index += 1) await store.addShot(created.id, { label: `Shot ${index} label`, prompt: "A still.", motionPrompt: `Motion of shot ${index}.` });
  const completions = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    /* The story writer (and any other model call) gets a valid draft; every call is kept. */
    if (href.endsWith("/v1/chat/completions")) { completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: JSON.stringify(STORY) } }] }); }
    throw new Error(`unexpected request ${href}`);
  });
  let next = null, readings = 0, prompts = [];
  const set = (fields) => { next = fields; server.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
    brain: async (messages) => { readings += 1; prompts.push(messages); return JSON.stringify(reading(next)); } }); };
  const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: created.id }) }); return { status: response.status, json: await response.json() }; };
  const say = async (text, body = {}) => (await call({ text, shotId: null, requestId: `r14-${randomUUID()}`, ...body })).json;
  /** Press a card exactly as the conversation UI does: its button label, its exact command and the press. */
  const press = async (message, overrides = {}) => { const card = message.conversation.semanticProposal;
    return call({ text: card.button, requestId: `r14-${randomUUID()}`, command: card.command, semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha }, ...overrides }); };
  const project = async () => store.getProject(created.id);
  return { id: created.id, store, set, say, press, call, project, completions, counts: () => ({ readings }), prompts: () => prompts };
}
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };

test("A1: a new two-minute film is offered as a card and nothing is written before the press; the press sets exactly 120 seconds through the intake owner", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "configure-film-intake", args: { ...NO_ARGS, seconds: 120, premise: "a woman returning to her childhood home" } });
    const offered = await r.say("I want to make a two-minute film about a woman returning to her childhood home.");
    const card = offered.assistantMessage.conversation.semanticProposal;
    assert.equal(card.kind, "configure-film-intake");
    assert.equal(card.command.targetSeconds, 120);
    assert.equal(card.commandSha, directorCommandSha(card.command), "the card names its command by the sha of exactly that command");
    assert.match(card.lines.join(" "), /120 seconds/);
    assert.match(card.lines.join(" "), /No story is written, nothing is generated and nothing is accepted\./);
    assert.equal((await r.project()).targetDurationSeconds, 30, "no write before the press");
    /* The reading was told the capabilities available here, one line each, and only those. */
    const system = r.prompts()[0][0].content;
    assert.match(system, /- configure-film-intake: /);
    /* What the Studio cannot do here is listed apart, with why (live r14: a kind left out was forced into one listed). */
    const [now, notNow] = system.split("Studio operations NOT possible in this film right now");
    assert.doesNotMatch(now, /- review-cut: |- trim-exact-take: |- review-board-production: /, "nothing the Studio cannot do in this state is offered as available");
    assert.match(notNow, /- review-cut: .* Not now: No Shot has a take yet, so there is no cut to show\./);
    assert.match(system, /The film has no Shots yet, so no Shot operation .* is possible/);
    const pressed = await r.press(offered.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const saved = await r.project();
    assert.deepEqual([saved.targetDurationSeconds, saved.castPolicy, saved.directorCastsLibrary], [120, "ensemble", false]);
    assert.deepEqual(pressed.json.userMessage.conversation.semanticPress, { proposalMessageId: offered.assistantMessage.id, commandSha: card.commandSha }, "the press is recorded on the artist's turn");
    assert.equal(pressed.json.userMessage.text, card.button, "the artist's turn is the button they pressed, never a fabricated typed phrase");
  } finally { restore(); }
});

test("a superseded card and a used card are refused; a card whose records changed is refused; nothing runs", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "configure-film-intake", args: { ...NO_ARGS, seconds: 90 } });
    const first = await r.say("Make it a ninety second film.");
    const second = await r.say("Yes, ninety seconds, as a film.");
    assert.ok(second.assistantMessage.conversation.semanticProposal);
    const old = await r.press(first.assistantMessage);
    assert.equal(old.status, 409);
    assert.match(old.json.error, /A newer proposal replaced this one, so nothing was done\./);
    assert.equal((await r.project()).targetDurationSeconds, 30);
    /* The records change under the newest card (another actor edits the film): the press is refused. */
    await r.store.updateProject(r.id, { name: "Renamed elsewhere" });
    const stale = await r.press(second.assistantMessage);
    assert.equal(stale.status, 409);
    assert.match(stale.json.error, /This changed since the card was shown, so nothing was done\./);
    assert.equal((await r.project()).targetDurationSeconds, 30);
    /* A fresh card presses once; a second press of it is refused. */
    const fresh = await r.say("Ninety seconds please.");
    assert.equal((await r.press(fresh.assistantMessage)).status, 200);
    assert.equal((await r.project()).targetDurationSeconds, 90);
    const again = await r.press(fresh.assistantMessage);
    assert.equal(again.status, 409);
    assert.match(again.json.error, /already pressed/);
    /* A press whose command is not the card's is refused before any owner. */
    const forged = await r.say("Ninety seconds.");
    const card = forged.assistantMessage.conversation.semanticProposal;
    const tampered = await r.press(forged.assistantMessage, { command: { ...card.command, targetSeconds: 600 } });
    assert.equal(tampered.status, 409);
    assert.match(tampered.json.error, /does not match the proposal/);
  } finally { restore(); }
});

test("a yes re-presents the waiting card (never executes it); a press of the re-presented card is the one that runs", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "create-film", args: { ...NO_ARGS, filmName: "Coming Home", seconds: 120 } });
    const offered = await r.say("Let's start a new two-minute film called Coming Home.");
    const card = offered.assistantMessage.conversation.semanticProposal;
    assert.deepEqual(card.command, { kind: "create-film", name: "Coming Home", targetSeconds: 120 });
    const before = (await r.store.listProjects()).length;
    r.set({ operation: "confirm", agreesToPending: true });
    const yes = await r.say("Yes, do it.");
    assert.equal(yes.assistantMessage.conversation.semanticProposal.commandSha, card.commandSha, "the same card, shown again");
    assert.match(yes.assistantMessage.text, /A typed yes does not do it/);
    assert.equal((await r.store.listProjects()).length, before, "a yes created nothing");
    assert.equal((await r.press(offered.assistantMessage)).status, 409, "the earlier card is replaced by the re-presented one");
    const pressed = await r.press(yes.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const createdId = pressed.json.operation.createdProjectId;
    const createdFilm = await r.store.getProject(createdId);
    assert.deepEqual([createdFilm.name, createdFilm.targetDurationSeconds], ["Coming Home", 120]);
    assert.equal((await r.store.listProjects()).length, before + 1);
  } finally { restore(); }
});

test("A2: a story is drafted from the artist's own words, then revised with their correction verbatim; nothing is adopted", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ operation: "discuss" });
    await r.say("I want to make a film about a woman returning to her childhood home.");
    /* r15: a story is drafted directly only when this message itself asks for one, as the reading quotes it (`requests`). */
    r.set({ studioKind: "propose-story", args: { ...NO_ARGS, note: "a story about her return" }, requests: ["write up a story for it"] });
    const drafted = await r.say("Can you write up a story for it?");
    assert.ok(drafted.assistantMessage.conversation.story, JSON.stringify(drafted.error ?? drafted.assistantMessage.text));
    const note = r.completions.at(-1).messages.at(-1).content;
    assert.match(note, /a woman returning to her childhood home/, "the note carries the artist's earlier idea, in their words");
    assert.match(note, /Can you write up a story for it\?/);
    assert.doesNotMatch(note, /a story about her return/, "never the reading's paraphrase");
    r.set({ studioKind: "revise-story", args: { ...NO_ARGS, note: "quieter ending" } });
    /* A revision replaces the draft under review, so it is a card (review r14, finding 2): nothing is rewritten before the press. */
    const writerCalls = r.completions.length;
    const offer = await r.say("Make the ending quieter, she doesn't go inside.");
    const reviseCard = offer.assistantMessage.conversation.semanticProposal;
    assert.equal(reviseCard?.kind, "revise-story", JSON.stringify(offer.error ?? offer.assistantMessage.text));
    assert.equal(reviseCard.command.note, "Make the ending quieter, she doesn't go inside.", "the note is the artist's turn, verbatim");
    assert.equal(r.completions.length, writerCalls, "no story writer call before the press");
    const pressedRevision = await r.press(offer.assistantMessage);
    assert.equal(pressedRevision.status, 200, JSON.stringify(pressedRevision.json.error ?? null));
    const revised = pressedRevision.json;
    assert.equal(revised.assistantMessage.conversation.story.binding.revision, 2);
    assert.ok(r.completions.some(call => JSON.stringify(call.messages).includes("she doesn't go inside")), "the revision note carries the artist's words");
    assert.equal((await r.project()).directorStoryAdoption, undefined, "nothing adopted");
    /* A3: adoption is a card; only its press adopts. */
    r.set({ studioKind: "adopt-story" });
    const adopt = await r.say("Yes, let's go with that story.");
    assert.equal(adopt.assistantMessage.conversation.semanticProposal.command.binding.revision, 2);
    assert.equal((await r.project()).directorStoryAdoption, undefined, "no adoption before the press");
    const pressed = await r.press(adopt.assistantMessage);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    assert.equal((await r.project()).directorStoryAdoption?.proposalMessageId, revised.assistantMessage.id);
  } finally { restore(); }
});

test("B1/X2/C1: references are read through their owner; an unknown or unavailable target gets a plain sentence and writes nothing", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context, { shots: 2 });
    r.set({ studioKind: "inspect-character-references", args: { ...NO_ARGS } });
    const refs = await r.say("Show me the references we have for her.");
    assert.match(refs.assistantMessage.text, /No new official characters are ready for managed-reference onboarding yet\./, JSON.stringify(refs.error ?? null));
    assert.equal(refs.assistantMessage.conversation.semantic.studioKind, "inspect-character-references");
    r.set({ studioKind: "select-location", args: { ...NO_ARGS, placeName: "the lighthouse" } });
    const lighthouse = await r.say("Use the lighthouse as the location.");
    assert.match(lighthouse.assistantMessage.text, /No location question is waiting in this conversation\. Nothing was changed\./);
    assert.equal(lighthouse.assistantMessage.conversation.semanticProposal, undefined);
    r.set({ studioKind: "review-board-production", args: { ...NO_ARGS, shotNumber: 8 } });
    assert.match((await r.say("Show me what we planned for Shot 8.")).assistantMessage.text, /This film has no Board yet\. Nothing was changed\./);
    r.set({ studioKind: "review-cut" });
    assert.match((await r.say("What's wrong with the current cut?")).assistantMessage.text, /No Shot has a take yet, so there is no cut to show\./);
  } finally { restore(); }
});

test("E1: a quality review asked naturally reaches the existing quality owner with its own request", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context, { shots: 2 });
    r.set({ studioKind: "review-project-quality", args: { ...NO_ARGS, scope: "movie" } });
    const reviewed = await r.say("How is the film holding up overall?");
    assert.equal(reviewed.assistantMessage.conversation.qualityReview?.scope, "movie", JSON.stringify(reviewed.error ?? reviewed.assistantMessage.text));
    assert.equal(reviewed.assistantMessage.conversation.semantic.studioKind, "review-project-quality");
  } finally { restore(); }
});

/* ── the adapters alone, against synthetic records ─────────────────────────────────────────────────────────────────── */

const P = "p-studio";
const film = (fields = {}) => ({ id: P, name: "Home", kind: "visual", song: null, shots: [], brief: "", treatment: "", targetDurationSeconds: 120, castPolicy: "ensemble", updatedAt: "2026-11-29T00:00:00.000Z", fps: 24, ...fields });
const snap = (fields = {}, state = {}) => ({ messages: [], question: null, summary: "", ...fields,
  state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, ...state } });
const ctx = (fields = {}) => ({ project: film(), snapshot: snap(), history: [], selectedShot: null, text: "", ...fields });
const assistant = (id, conversation) => ({ id, ts: "2026-11-29T00:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "", conversation: { kind: "reply", source: "system", ...conversation } });

function locationQuestion(selected = null) {
  const content = { place: "home" };
  const artifact = { id: "a1", projectId: P, kind: "film.design.place", key: "home", version: 1, status: "draft", stale: false, content, contentSha: planningSha(content), findings: [] };
  const binding = { messageId: "q1", projectId: P, stage: "film-design-place", key: "home", artifactId: "a1", artifactVersion: 1, contentSha: planningSha(content), inputsSha: SHA("c") };
  const candidate = (id, name) => ({ id, name, description: "", image: null, sourceSha: SHA(id.at(-1)), imageSha256: null, byteLength: null, reason: "" });
  const question = { binding, options: [], blocked: false, status: "draft", allowedCommands: ["select-location", "create-location", "request-correction"],
    locationChoice: { placeId: "home", name: "Childhood home", paragraph: "", selected, worlds: [],
      candidates: [candidate("loc1", "Stone Farmhouse Kitchen"), candidate("loc2", "Stone Farmhouse Porch"), candidate("loc3", "Harbour Wall")] } };
  return snap({ question }, { artifacts: [artifact] });
}

test("B2/B3/X2: a place is resolved by name among the question's own candidates; several or none are asked about; an established place is never replaced", () => {
  const snapshot = locationQuestion();
  const build = (placeName) => studio.directorStudioBuild("select-location", { ...NO_ARGS, placeName }, ctx({ snapshot }));
  const kitchen = build("the farmhouse kitchen");
  assert.deepEqual([kitchen.command.kind, kitchen.command.locationId, kitchen.command.sourceSha, kitchen.command.binding.messageId], ["select-location", "loc1", SHA("1"), "q1"]);
  assert.equal(studio.directorStudioMode("select-location"), "card");
  assert.match(studio.directorStudioCard(kitchen.command, ctx({ snapshot })).title, /Use “Stone Farmhouse Kitchen” for Childhood home/);
  assert.match(build("the farmhouse").clarify, /^Do you mean “Stone Farmhouse Kitchen” or “Stone Farmhouse Porch”\?/);
  assert.match(build("the lighthouse").clarify, /None of the places I can offer for Childhood home is called “the lighthouse”/);
  const created = studio.directorStudioBuild("create-location", NO_ARGS, ctx({ snapshot }));
  assert.equal(created.command.kind, "create-location");
  const established = locationQuestion({ id: "loc1", name: "Stone Farmhouse Kitchen", image: { filename: "k.png", subfolder: "", type: "output" }, sourceSha: SHA("1") });
  assert.match(studio.directorStudioBuild("create-location", NO_ARGS, ctx({ snapshot: established })).clarify, /won't replace it/);
  /* A press rebuilds from the records as they are now: the same sha while nothing changed, a refusal when the question moved. */
  assert.equal(studio.directorStudioRebuild(kitchen.command, ctx({ snapshot })).commandSha, directorCommandSha(kitchen.command));
  const moved = snap({ question: { ...snapshot.question, binding: { ...snapshot.question.binding, messageId: "q2" } } }, snapshot.state);
  assert.ok("refused" in studio.directorStudioRebuild(kitchen.command, ctx({ snapshot: moved })) || studio.directorStudioRebuild(kitchen.command, ctx({ snapshot: moved })).commandSha !== directorCommandSha(kitchen.command));
});

test("C3: a panel's words change only with the artist's exact words, which must occur in their own message; the Board must be on screen", () => {
  const review = { schema: "director-board-production-v1", messageId: "b1", projectId: P, boardId: "board", contentSha256: SHA("d"), findingsSha256: SHA("e"), findings: [], approved: false, buildError: null,
    panels: [{ panelId: "panel-1", number: 1, sceneNumber: 1, label: "Gate", panelSha256: SHA("f"), instruction: "She stands at the gate.", motion: "", seconds: 4, seed: 1, engine: "flux2-klein", sourceSha256: null, image: null, runId: null, current: true, built: false, phase: "", error: null, job: null },
      { panelId: "panel-2", number: 2, sceneNumber: 1, label: "Door", panelSha256: SHA("a"), instruction: "She reaches the door.", motion: "", seconds: 4, seed: 2, engine: "flux2-klein", sourceSha256: null, image: null, runId: null, current: true, built: false, phase: "", error: null, job: null }] };
  const project = film({ storyboardBoard: { panels: [] } });
  const words = "A wide view of the farmhouse at dusk, the porch light on.";
  const text = `Let's change the wording of panel 2 to: "${words}"`;
  const built = studio.directorStudioBuild("edit-board-panel-words", { ...NO_ARGS, shotNumber: 2, exactWords: words }, ctx({ project, history: [assistant("b1", { boardProductionReview: review })], text }));
  assert.deepEqual([built.command.panelId, built.command.panelSha256, built.command.words, built.command.binding.messageId], ["panel-2", SHA("a"), words, "b1"]);
  assert.equal(studio.directorStudioMode("edit-board-panel-words"), "card");
  /* Words the reading wrote that the artist did not say are never used. */
  const composed = studio.directorStudioBuild("edit-board-panel-words", { ...NO_ARGS, shotNumber: 2, exactWords: "A moody wide shot of the farmhouse." },
    ctx({ project, history: [assistant("b1", { boardProductionReview: review })], text: "Make panel 2 moodier." }));
  /* r17 (owner directive, item 3, 2026-11-30): a panel the artist asks to change without words is resolved from the records
     instead of sending them to write it. Panel 2 is on the Board with no Shot built, so no owner here writes its words: said
     plainly, with what can (their own quoted words, or building the Shots). The reading's own words are still never used. */
  assert.match(composed.clarify, /Panel 2 \(“Door”\) is on the Board, but its Shot is not built yet, so there is no opening still for me to propose words for, and no owner here writes a panel's words for you\./);
  assert.ok(!("command" in composed), "nothing is prepared from words the artist did not say");
  assert.match(studio.directorStudioBuild("edit-board-panel-words", { ...NO_ARGS, shotNumber: 2, exactWords: words }, ctx({ project, text })).clarify, /ask me to show the board/);
  assert.match(studio.directorStudioBuild("edit-board-panel-words", { ...NO_ARGS, exactWords: words }, ctx({ project, history: [assistant("b1", { boardProductionReview: review })], text })).clarify, /Which panel\?/);
});

test("C2: a composition change without exact words previews the current instruction and says it needs the artist's words; exact words with the Shot's preview shown become a card", () => {
  const shot = { id: "s1", index: 1, label: "Opening", prompt: "", motionPrompt: "" };
  const project = film({ shots: [shot] });
  const wider = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, note: "make it wider; keep her outfit and the lighting" },
    ctx({ project, text: "Make the opening composition wider, but keep her outfit and the lighting." }));
  assert.deepEqual(wider.command, { kind: "preview-still-direction", shotNumber: 1 });
  assert.match(wider.lead, /A still revision needs your exact words for the new instruction; I won't write them for you\./);
  assert.equal(studio.directorStudioMode("preview-still-direction"), "direct");
  const invented = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: "A wide view of her at the gate." }, ctx({ project, text: "Make it wider." }));
  assert.equal(invented.command.exactInstruction, undefined, "words the artist did not write are never an exact instruction");
  const review = { messageId: "v1", projectId: P, shotId: "s1", shotNumber: 1, label: "Opening", preview: { previewSha256: SHA("b") } };
  const exact = "She stands at the gate, seen from the road, her whole figure small in the frame.";
  const quoted = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: exact },
    ctx({ project, history: [assistant("v1", { stillDirectionReview: review })], text: `Use these exact words for shot 1: "${exact}"` }));
  assert.deepEqual([quoted.command.exactInstruction, quoted.command.binding.messageId, quoted.asCard], [exact, "v1", true]);
  assert.equal(studio.directorStudioRebuild(quoted.command, ctx({ project, history: [assistant("v1", { stillDirectionReview: review })] })).commandSha, directorCommandSha(quoted.command));
});

function cutFixture({ enabled = true } = {}) {
  const clip = { filename: "c1.mp4", subfolder: "", type: "output" };
  const shot = { id: "s1", index: 1, label: "Gate", clip, clipRunId: "run1", clipEdit: null, durationSeconds: 5, audioStart: null, audioEnd: null };
  const project = film({ shots: [shot], timelineEditMode: enabled ? { version: 1, fps: 24 } : null });
  const edit = { version: 1, source: { ref: clip, clipRunId: "run1", sha256: SHA("9"), byteLength: 1000, frameCount: 121, fpsNumerator: 24, fpsDenominator: 1 }, inFrame: 0, outFrame: 121, holdFrames: 0, outputFps: 24 };
  const material = { messageId: "cut1", projectId: P, expected: projectTimelineEditExpected(project), mode: { version: 1, fps: 24 }, source: { fps: 24, timelineEditMode: null, shots: [] },
    edits: [{ shotId: "s1", number: 1, label: "Gate", expected: "x", edit }], totalSeconds: 121 / 24, enabled, exportSource: { kind: "fixture" } };
  return { project, review: { ...material, sourceSha256: stableJsonSha256(material) } };
}

test("E2: a trim needs the current cut on screen (else the cut is shown first and nothing is trimmed); its frames come from the verified take; a non-frame amount is asked about", () => {
  const { project, review } = cutFixture(), SAID = "Take half a second off the end of shot 1.";
  const shown = [assistant("cut1", { cutReview: review })];
  const none = studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.5, edge: "end" }, ctx({ project, text: SAID }));
  assert.deepEqual([none.kind, none.command], ["review-cut", { kind: "review-cut" }]);
  assert.match(none.lead, /Nothing was trimmed: say the trim again/);
  const trim = studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.5, edge: "end" }, ctx({ project, history: shown, text: SAID }));
  assert.deepEqual(trim.command, { kind: "trim-exact-take", reviewMessageId: "cut1", sourceSha256: review.sourceSha256, shotId: "s1", inFrame: 0, outFrame: 109, holdFrames: 0 });
  assert.match(studio.directorStudioCard(trim.command, ctx({ project, history: shown, text: SAID })).lines[0], /plays its take from 0 s to 4\.54 s \(now 0 s to 5\.04 s\)/);
  assert.match(studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.51, edge: "end" }, ctx({ project, history: shown, text: SAID })).clarify, /not a whole number of frames/);
  assert.match(studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.5 }, ctx({ project, history: shown, text: SAID })).clarify, /start or the end/);
  /* The cut changed since it was shown: the cut is shown again, nothing trimmed. */
  const moved = { ...project, shots: [{ ...project.shots[0], durationSeconds: 6 }] };
  assert.equal(studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.5, edge: "end" }, ctx({ project: moved, history: shown, text: SAID })).kind, "review-cut");
  /* F1: export is a card bound to the displayed cut in use; use-this-cut likewise for a cut not yet in use. */
  const exported = studio.directorStudioBuild("export-exact-cut", NO_ARGS, ctx({ project, history: shown, text: SAID }));
  assert.deepEqual(exported.command, { kind: "export-exact-cut", reviewMessageId: "cut1", sourceSha256: review.sourceSha256 });
  assert.match(studio.directorStudioCard(exported.command, ctx({ project, history: shown, text: SAID })).lines.join(" "), /not a release approval/);
  const draft = cutFixture({ enabled: false });
  assert.equal(studio.directorStudioBuild("enable-exact-cut", NO_ARGS, ctx({ project: draft.project, history: [assistant("cut1", { cutReview: draft.review })] })).command.kind, "enable-exact-cut");
  assert.match(studio.directorStudioBuild("export-exact-cut", NO_ARGS, ctx({ project: draft.project, history: [assistant("cut1", { cutReview: draft.review })] })).unsupported, /No cut in use is shown to export/);
});

test("the reading lists only what the Studio can do here; verdicts, release approval, completion and take deletion are never Studio kinds", () => {
  const empty = studio.directorStudioCapabilities(ctx({ project: film({ treatment: "" }), snapshot: snap({}, { story: { sourceSha: SHA("1"), proposal: null, adoption: null, adoptedProposal: null, stale: false } }) }));
  const kinds = empty.filter(row => !row.notNow).map(row => row.kind);
  assert.ok(kinds.includes("configure-film-intake") && kinds.includes("propose-story") && kinds.includes("create-film"));
  for (const absent of ["review-cut", "trim-exact-take", "review-board-production", "select-location", "adopt-story", "save-still-direction", "export-exact-cut"]) {
    assert.ok(!kinds.includes(absent), absent);
    assert.ok(empty.find(row => row.kind === absent)?.notNow, `${absent} is listed as not possible now, with why`);
  }
  for (const never of ["record-clip-verdict", "record-image-verdict", "correct-clip-review-attribution", "review-character-reference", "adopt-character-reference"]) assert.ok(!intent.DIRECTOR_STUDIO_KINDS.includes(never), never);
  /* r15 wave 3: GPU authorizations are Studio kinds now, and only ever as cards (tests/director-semantic-owners-wave3.test.mjs). */
  for (const gpu of ["authorize-production-stills", "authorize-proofs"]) assert.equal(studio.directorStudioMode(gpu), "card", gpu);
  assert.match(studio.directorStudioBuild("review-cut", NO_ARGS, ctx()).unsupported, /no cut to show/);
  /* Card kinds and direct kinds follow the shared basis's list. */
  for (const kind of ["configure-film-intake", "create-film", "adopt-story", "start-film-planning", "accept-notes", "accept-planning", "choose-pitch", "select-location", "create-location", "edit-board-panel-words", "save-still-direction", "trim-exact-take", "enable-exact-cut", "export-exact-cut", "revise-story",
    "request-correction", "continue-text-planning"])
    assert.equal(studio.directorStudioMode(kind), "card", kind);
  for (const kind of ["propose-story", "inspect-character-references", "review-board-production", "preview-still-direction", "review-cut", "review-project-quality"])
    assert.equal(studio.directorStudioMode(kind), "direct", kind);
});

test("reading v6: the whole intent comes first, then agreesToPending, then the operation; studio arguments are typed and anything malformed is null", () => {
  /* r16 (SET15 s06): the acts and the earlier requests still wanted are written before the operation is chosen. */
  assert.deepEqual(intent.DIRECTOR_SEMANTIC_SCHEMA.required.slice(0, 6), ["intent", "stillWanted", "agreesToPending", "operation", "studioKind", "args"]);
  assert.equal(Object.keys(intent.DIRECTOR_SEMANTIC_SCHEMA.properties.args.properties).length, 12);
  const parsed = intent.parseDirectorSemanticReading(JSON.stringify(reading({ studioKind: "trim-exact-take", args: { ...NO_ARGS, amountSeconds: 0.5, edge: "end", shotNumber: "3", scope: "everything" } })));
  assert.equal(parsed.reading.studioKind, "trim-exact-take");
  assert.deepEqual([parsed.reading.args.amountSeconds, parsed.reading.args.edge, parsed.reading.args.shotNumber, parsed.reading.args.scope], [0.5, "end", null, null]);
  assert.equal(intent.parseDirectorSemanticReading(JSON.stringify(reading({ studioKind: "delete-take" }))).reading.studioKind, null, "an invented kind is no kind");
  const decided = intent.directorSemanticDecision(parsed.reading, { shots: [] }, { approvalRecorded: () => false, proposalRecorded: () => false });
  assert.deepEqual([decided.kind, decided.studioKind], ["studio", "trim-exact-take"]);
  assert.equal(intent.directorSemanticDecision({ ...parsed.reading, mode: "hypothetical" }, { shots: [] }, { approvalRecorded: () => false, proposalRecorded: () => false }).kind, "pass");
  assert.equal(intent.directorSemanticDecision({ ...parsed.reading, agreesToPending: true }, { shots: [] }, { approvalRecorded: () => false, proposalRecorded: () => false }).kind, "confirm", "agreement is matched against what waits, first");
  const messages = intent.directorSemanticMessages({ rows: [], recent: [], text: "hi", focusedShot: null, capabilities: [{ kind: "review-cut", says: "show the cut." }] });
  assert.match(messages[0].content, /Studio operations available now:\n  - review-cut: show the cut\./);
  assert.match(messages[0].content, /The film has no Shots yet, so no Shot operation/);
  assert.doesNotMatch(intent.directorSemanticMessages({ rows: [], recent: [], text: "hi", focusedShot: null })[0].content, /- studio:/,
    "with nothing available, no studio operation is offered");
});

test("wave 2: a pitch is chosen only by a letter the artist's own words name; planning start, notes acceptance and a still save are cards built from what is shown", () => {
  const binding = { messageId: "q9", projectId: P, stage: "film-pitches", key: "", artifactId: "pitches-1", artifactVersion: 1, contentSha: SHA("1"), inputsSha: SHA("2") };
  const option = (value) => ({ value, label: `Pitch ${value}`, detail: "", blockers: [] });
  const pitches = snap({ question: { binding, options: [option("A"), option("B"), option("C")], blocked: false, status: "draft", allowedCommands: ["choose-pitch", "request-correction"] } });
  const pick = (text) => studio.directorStudioBuild("choose-pitch", NO_ARGS, ctx({ snapshot: pitches, text }));
  /* r15 (adapter parity): the command the question card's own “Choose B” sends, `continueTextPlanning` included. */
  assert.deepEqual(pick("Let's go with B.").command, { kind: "choose-pitch", binding, choice: "B", continueTextPlanning: true });
  assert.equal(pick("I like the second one best").command.choice, "B");
  assert.match(pick("I want a quiet one").clarify, /Which pitch do you want: A, B or C\?/, "an article is not a letter");
  assert.match(pick("A or B, not sure").clarify, /Which pitch/);
  assert.equal(studio.directorStudioCard(pick("B").command, ctx({ snapshot: pitches })).button, "Choose pitch B");
  const notesBinding = { ...binding, messageId: "q10", stage: "film-notes", artifactId: "notes-1" };
  const notes = snap({ question: { binding: notesBinding, options: [], blocked: false, status: "draft", allowedCommands: ["accept-notes", "request-correction"] } });
  assert.deepEqual(studio.directorStudioBuild("accept-notes", NO_ARGS, ctx({ snapshot: notes })).command, { kind: "accept-notes", binding: notesBinding, continueTextPlanning: true });
  assert.match(studio.directorStudioBuild("accept-notes", NO_ARGS, ctx({ snapshot: pitches })).unsupported, /No Film Notes are waiting for your review/);
  const story = { sourceSha: SHA("5"), proposal: null, adoption: null, adoptedProposal: null, stale: false };
  const start = studio.directorStudioBuild("start-film-planning", NO_ARGS, ctx({ project: film({ treatment: "Mara comes home." }), snapshot: snap({}, { story }) }));
  assert.deepEqual(start.command, { kind: "start-film-planning", sourceSha: SHA("5") });
  assert.equal(studio.directorStudioMode("start-film-planning"), "card");
  const shot = { id: "s1", index: 1, label: "Opening" };
  const review = { messageId: "v1", projectId: P, shotId: "s1", shotNumber: 1, label: "Opening", preview: { previewSha256: SHA("b") } };
  const save = studio.directorStudioBuild("save-still-direction", { ...NO_ARGS, shotNumber: 1 }, ctx({ project: film({ shots: [shot] }), history: [assistant("v1", { stillDirectionReview: review })] }));
  assert.deepEqual(save.command, { kind: "save-still-direction", binding: { messageId: "v1", shotId: "s1", previewSha256: SHA("b") } });
  assert.match(studio.directorStudioBuild("save-still-direction", { ...NO_ARGS, shotNumber: 1 }, ctx({ project: film({ shots: [shot] }) })).unsupported, /No still instruction preview is shown/);
});

test("G1: a discussion grounded on a Shot names where the plan puts it and the Shot's own words, and says to name a disagreement, never repair it", () => {
  const shot = { id: "s11", index: 11, label: "Alone", prompt: "She sits against the stone wall of the yard.", motionPrompt: "She breathes slowly.", film: { sceneId: "u3", slot: 2 } };
  const preview = { scenes: [{ unitId: "u3", what: "She waits on the jetty.", shots: [{ sceneId: "u3", slot: 2, placeName: "The jetty", placeKey: "the-jetty", what: "She sits at the end of the jetty." }] }] };
  const planned = server.directorShotPlannedSetting(shot, preview);
  assert.deepEqual(planned, { placeName: "The jetty", what: "She sits at the end of the jetty." });
  const anchor = server.directorShotFocusAnchor(shot, planned);
  assert.match(anchor, /stone wall of the yard/);
  assert.match(anchor, /The Film's plan puts this moment at "The jetty"/);
  assert.match(anchor, /If the plan and the Shot's own words disagree about where it happens, say so plainly: the Shot's own still and motion words set what it is now in production\. Do not repair either one\./);
  assert.equal(server.directorShotPlannedSetting({ ...shot, film: undefined }, preview), null);
  assert.doesNotMatch(server.directorShotFocusAnchor(shot, null), /plan puts/, "no planning record: the anchor is as before");
});

test("review r14: two presses of one card at once admit one; the second is refused and creates nothing", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "create-film", args: { ...NO_ARGS, filmName: "Twice", seconds: 40 } });
    const offered = await r.say("I'd like a separate forty second film called Twice.");
    const before = (await r.store.listProjects()).length;
    const [one, two] = await Promise.all([r.press(offered.assistantMessage), r.press(offered.assistantMessage)]);
    assert.deepEqual([one.status, two.status].sort(), [200, 409], JSON.stringify([one.json.error ?? null, two.json.error ?? null]));
    assert.equal((await r.store.listProjects()).length, before + 1, "exactly one film was created");
  } finally { restore(); }
});

test("review r14: an empty Film keeps its first conversation when no reading can be made; a press with the switch off runs nothing", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "configure-film-intake", args: { ...NO_ARGS, seconds: 90 } });
    const offered = await r.say("Make it a ninety second film.");
    server.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
      brain: async () => { throw new Error("the interpreter is down"); } });
    const answered = await r.say("I keep thinking about the light in that kitchen.");
    assert.doesNotMatch(answered.assistantMessage?.text ?? "", /I can't read your message properly right now/, "the first conversation answers an empty Film's turn");
    process.env.ZB_DIRECTOR_SEMANTIC = "off";
    const off = await r.press(offered.assistantMessage);
    assert.equal(off.status, 409);
    assert.equal((await r.project()).targetDurationSeconds, 30, "nothing ran with the switch off");
  } finally { restore(); }
});

test("review r14: a retried turn that reads as a direct operation admits nothing and says so", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context, { shots: 2 });
    /* First attempt: the 35B is not running, so the turn is "unavailable" (retryable). */
    server.setDirectorSemanticForTests({ select: async () => ({ role: "chat", basis: "planner-not-up", reason: "" }), sleep: async () => undefined, waitMs: 10,
      availability: async () => ({ why: "the 35B planner model is not running", returning: false }), brain: async () => { throw new Error("not reached"); } });
    const requestId = `r14-${randomUUID()}`;
    const down = await r.call({ text: "What does the opening still say?", shotId: null, requestId });
    assert.match(down.json.assistantMessage.text, /^I can't read your message properly right now/);
    r.set({ studioKind: "preview-still-direction", args: { ...NO_ARGS, shotNumber: 1 } });
    const retried = await r.call({ text: "What does the opening still say?", shotId: null, requestId, retry: true });
    assert.match(retried.json.assistantMessage.text, /Send it once more and I'll do it\. Nothing was changed\./, JSON.stringify(retried.json.error ?? null));
    const { readDirectorMotionDraftRequest } = await import("@/lib/projects/director");
    assert.equal(readDirectorMotionDraftRequest(r.id, requestId)?.semanticAdmission, undefined, "nothing admitted on the retry");
  } finally { restore(); }
});

test("review r14: targets and values come from the artist's words: a selected Shot that disagrees, an unstated amount, an article, unmarked words and a named character are asked about", () => {
  const shots = [{ id: "s1", index: 1, label: "Gate", prompt: "", motionPrompt: "" }, { id: "s2", index: 2, label: "Door", prompt: "", motionPrompt: "" }];
  const project = film({ shots });
  const disagree = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1 }, ctx({ project, selectedShot: shots[1], text: "What does shot 1's still say?" }));
  assert.match(disagree.clarify, /Do you mean Shot 1 \(“Gate”\), which your words name, or Shot 2 \(“Door”\), which is selected\?/);
  const { project: cutProject, review } = cutFixture();
  const shown = [assistant("cut1", { cutReview: review })];
  assert.match(studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 0.5, edge: "end" }, ctx({ project: cutProject, history: shown, text: "Trim a bit off the end." })).clarify, /How much should come off/);
  const binding = { messageId: "q9", projectId: P, stage: "film-pitches", key: "", artifactId: "pitches-1", artifactVersion: 1, contentSha: SHA("1"), inputsSha: SHA("2") };
  const pitches = snap({ question: { binding, options: [], blocked: false, status: "draft", allowedCommands: ["choose-pitch", "request-correction"] } });
  assert.match(studio.directorStudioBuild("choose-pitch", NO_ARGS, ctx({ snapshot: pitches, text: "A darker one would be better." })).clarify, /Which pitch/);
  const boardReview = { schema: "director-board-production-v1", messageId: "b1", projectId: P, boardId: "board", contentSha256: SHA("d"), findingsSha256: SHA("e"), findings: [], approved: false, buildError: null,
    panels: [{ panelId: "panel-2", number: 2, sceneNumber: 1, label: "Door", panelSha256: SHA("a"), instruction: "She reaches the door.", motion: "", seconds: 4, seed: 2, engine: "flux2-klein", sourceSha256: null, image: null, runId: null, current: true, built: false, phase: "", error: null, job: null }] };
  const unmarked = studio.directorStudioBuild("edit-board-panel-words", { ...NO_ARGS, shotNumber: 2, exactWords: "she's walking toward the gate" },
    ctx({ project: film({ storyboardBoard: { panels: [] } }), history: [assistant("b1", { boardProductionReview: boardReview })], text: "change panel 2 so she's walking toward the gate instead of standing" }));
  /* r17 (item 3): unquoted words are not taken as exact words; with no Shot built for the panel, the reply says what can change it. */
  assert.match(unmarked.clarify, /give the panel's new words yourself, in quotes/);
  const cast = studio.directorStudioBuild("configure-film-intake", { ...NO_ARGS, seconds: 120, characterName: "Bandwidth" }, ctx({ text: "Make this film two minutes, with Bandwidth from my library." }));
  assert.match(cast.clarify, /“Bandwidth” would not be cast from your library/);
});

test("Brain: a turn read as a Studio operation names that operation in the Models row (never 'not decided')", async () => {
  const { brainModelRoles } = await import("@/lib/director/turn-trace-view");
  const event = (seq, kind, data) => ({ seq, kind, node: "intent", status: "ok", basis: "observed", owner: "test", label: kind, data, at: "2026-11-29T00:00:00.000Z", t: seq });
  const roles = brainModelRoles({ summary: {}, events: [event(1, "semantic.interpreted", { model: "Qwen3.6-35B" }), event(2, "semantic.decided", { decision: "studio", operation: "configure-film-intake" })] });
  assert.deepEqual(roles[0], { role: "semantic interpretation", model: "Qwen3.6-35B", outcome: "Studio operation read: configure-film-intake" });
});

test("live r14 A3: a go-ahead that names what it agrees to never re-presents a waiting card of another kind; that operation gets its own card", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    r.set({ studioKind: "propose-story", args: { ...NO_ARGS }, requests: ["Write me a story about a woman coming home"] });
    const drafted = await r.say("Write me a story about a woman coming home.");
    assert.ok(drafted.assistantMessage.conversation.story, JSON.stringify(drafted.error ?? drafted.assistantMessage.text));
    r.set({ studioKind: "configure-film-intake", args: { ...NO_ARGS, seconds: 90 } });
    const length = await r.say("Make it ninety seconds.");
    assert.equal(length.assistantMessage.conversation.semanticProposal.kind, "configure-film-intake");
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "adopt-story" });
    const yes = await r.say("Yes, let's go with that story.");
    assert.equal(yes.assistantMessage.conversation.semanticProposal?.kind, "adopt-story", JSON.stringify(yes.assistantMessage.text));
    assert.equal((await r.project()).targetDurationSeconds, 30, "the length card was neither shown again nor run");
    assert.equal((await r.project()).directorStoryAdoption, undefined, "nothing adopted before the press");
    /* The same go-ahead naming the waiting kind shows that card again. */
    r.set({ operation: "confirm", agreesToPending: true, studioKind: "configure-film-intake" });
    const again = await r.say("Yes, ninety seconds is right.");
    assert.equal(again.assistantMessage.conversation.semanticProposal?.kind, "configure-film-intake");
    assert.match(again.assistantMessage.text, /A typed yes does not do it/);
  } finally { restore(); }
});

test("live r14 / SET14 fixes: no Shot operation in a Shot-less grammar; a Studio kind named under a Shot operation is the Studio operation; human-only is said, never prepared", async (context) => {
  assert.ok(!intent.directorSemanticSchema(false).properties.operation.enum.includes("revise-motion"), "a Film with no Shots cannot be read as a Shot operation");
  assert.ok(intent.directorSemanticSchema(true).properties.operation.enum.includes("revise-motion"));
  const records = { approvalRecorded: () => false, proposalRecorded: () => false };
  const filed = intent.directorSemanticDecision(reading({ operation: "inspect-shot", studioKind: "inspect-character-references", shot: null }), { shots: [{ id: "s1", index: 1, label: "Gate" }] }, records);
  assert.deepEqual([filed.kind, filed.studioKind], ["studio", "inspect-character-references"]);
  const restore = flagOn();
  try {
    const r = await route(context, { shots: 1 });
    r.set({ operation: "human-only" });
    const said = await r.say("I like take 2 better, mark it final and call the film finished.");
    assert.match(said.assistantMessage.text, /That decision is yours to record, so I haven't made it or prepared it\./);
    assert.equal(said.assistantMessage.conversation.semanticProposal, undefined);
  } finally { restore(); }
});

test("SET14 fixes: single-quoted exact words count; a trim on a cut not in use offers that step's card; planning is not offered after an adoption started it", () => {
  const shot = { id: "s1", index: 1, label: "Opening", prompt: "", motionPrompt: "" };
  const review = { messageId: "v1", projectId: P, shotId: "s1", shotNumber: 1, label: "Opening", preview: { previewSha256: SHA("b") } };
  const words = "a pale farmhouse in blue dawn fog, one lit window";
  const single = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: words },
    ctx({ project: film({ shots: [shot] }), history: [assistant("v1", { stillDirectionReview: review })], text: `change it to: '${words}'` }));
  assert.equal(single.command.exactInstruction, words);
  const draft = cutFixture({ enabled: false });
  const trim = studio.directorStudioBuild("trim-exact-take", { ...NO_ARGS, shotNumber: 1, amountSeconds: 1.5, edge: "end" },
    ctx({ project: draft.project, history: [assistant("cut1", { cutReview: draft.review })], text: "shorten the clip by 1.5 s off the end" }));
  assert.deepEqual([trim.kind, trim.command.kind], ["enable-exact-cut", "enable-exact-cut"]);
  assert.match(trim.lead, /Trimming needs this exact cut in use first/);
  const story = { sourceSha: SHA("5"), proposal: null, adoption: null, adoptedProposal: null, stale: false };
  const adopted = studio.directorStudioBuild("start-film-planning", NO_ARGS, ctx({ project: film({ treatment: "Mara comes home.", directorStoryAdoption: { proposalMessageId: "m1" } }), snapshot: snap({}, { story }) }));
  assert.match(adopted.unsupported, /Film planning has already started/);
});

/*
 * REWRITTEN DELIBERATELY FOR r15 (PLANNING-CONTRACTS 5.5). Before r15 this test asserted that the reader is never consulted
 * once a Film without Shots is past its setup. r15 lets a planning-phase turn that would otherwise go to the model be read,
 * at the one late point every deterministic owner has already passed; what must still hold, and is asserted here on a real
 * planning-phase Film with its question waiting, is that the reader is NOT consulted for an operational, records,
 * question-form, typed or refused turn (each keeps its established path and its Room Pass count), and that a story request
 * in words still writes no story draft and offers no story card (live-233's cascade).
 */
test("live-233: in the planning phase the reader is not consulted for operational, records, question-form, typed or refused turns; a story request writes no story draft and offers no story card", async (context) => {
  const { planningRoute, flagOn: planningFlag } = await import("./semantic-planning-fixture.mjs");
  const restore = planningFlag();
  try {
    const r = await planningRoute(context, { phase: "notes" });
    /* If the reader were consulted it would offer an acceptance card: visible in every reply below. */
    r.set({ studioKind: "accept-notes" });
    const unread = async (text, why) => {
      const before = { readings: r.counts().readings, passes: r.roomPasses() };
      const out = await r.say(text);
      assert.equal(r.counts().readings, before.readings, `${why}: the reader is not consulted for “${text}”`);
      assert.equal(out.json.assistantMessage?.conversation?.semanticProposal, undefined, `${why}: no card for “${text}”`);
      return { out, before };
    };
    for (const text of ["Accept the Film Notes for me and tell me when it's done.", "Approve the board.", "Queue the next pass.", "Can you accept the notes?", "Approve the notes in full."]) {
      const { out, before } = await unread(text, "operational");
      assert.equal(r.roomPasses(), before.passes, `operational: no Room Pass row for “${text}”`);
      assert.match(out.json.assistantMessage.text, /No model was asked\.$/, `operational: the server's reply for “${text}”`);
    }
    /* The last two are records requests in statement form (not questions): only the records clause keeps them off the reader. */
    for (const text of ["Which version of the notes did I accept?", "Which story version is adopted?", "What is running?", "What did I decide about the notes?",
      "Read me the notes version history.", "Show the Film notes version history."]) await unread(text, "records");
    for (const text of ["Why does she leave the house?", "What makes a quiet ending feel earned in a short film?", "Can you export the film with subtitles?"]) await unread(text, "question-form");
    const refused = await unread("Fix shot 3: she should face the lake.", "refused");
    assert.equal(refused.out.status, 409, "the typed planning grammar's refusal keeps its owner");
    /* A story request in words that no operation names is read, and the planning phase offers no story operation. */
    r.set({ studioKind: "propose-story", args: { ...NO_ARGS, note: "a red coat" } });
    const before = await r.state();
    const coat = (await r.say("Give her a red coat in the story.")).json;
    assert.equal(coat.assistantMessage?.conversation?.story, undefined, "no story draft is written");
    assert.notEqual(coat.assistantMessage?.conversation?.semanticProposal?.kind, "propose-story", "no story card is offered");
    assert.equal(coat.assistantMessage?.conversation?.semanticProposal, undefined);
    assert.deepEqual(await r.state(), before, "nothing was written");
    /* r17 (owner authority decision, 2026-11-30: typed words have the same authority whether or not a legacy parser reads
       them): a typed decision is still read by its closed parser, without the reader, but is OFFERED AS ITS CARD; nothing is
       accepted until the press, which runs the same owner. Before r17 this asserted the typed words accepted the notes. */
    r.set({ studioKind: "accept-notes" });
    const readingsBefore = r.counts().readings, beforeTyped = await r.state();
    const typed = await r.say("Accept the Film Notes.");
    assert.equal(typed.status, 200, JSON.stringify(typed.json.error ?? null));
    assert.equal(r.counts().readings, readingsBefore, "typed: the reader is not consulted");
    const typedCard = typed.json.assistantMessage.conversation.semanticProposal;
    assert.equal(typedCard?.kind, "accept-notes", "the typed decision is offered as its card");
    assert.equal(typedCard.roomPassId, null, "no reading wrote it");
    assert.deepEqual(await r.state(), beforeTyped, "the typed words accepted nothing");
    const pressedTyped = await r.press(typed.json.assistantMessage);
    assert.equal(pressedTyped.status, 200, JSON.stringify(pressedTyped.json.error ?? null));
    assert.ok(pressedTyped.json.assistantMessage.conversation.outcome.statements.some(row => row.claim === "accepted"), "the press ran the owner and accepted the notes");
  } finally { restore(); }
});

test("live-233: a story request once a story exists is a card, never a direct draft", () => {
  const story = { sourceSha: SHA("5"), proposal: { binding: { projectId: P, messageId: "m1", revision: 1, contentSha: SHA("6"), sourceSha: SHA("5") }, content: STORY }, adoption: { proposalMessageId: "m1" }, adoptedProposal: null, stale: false };
  const built = studio.directorStudioBuild("propose-story", NO_ARGS, ctx({ project: film({ directorStoryAdoption: { proposalMessageId: "m1" } }), snapshot: snap({}, { story }), text: "Write a darker version." }));
  assert.equal(built.asCard, true, JSON.stringify(built));
});
