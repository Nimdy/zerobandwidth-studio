/**
 * r15 JOURNEY FIXES (live journey on the real 35B, 2026-11-30). With the Director's reader stubbed
 * (`setDirectorSemanticForTests`) and the still proposal's 35B stubbed (`setDirectorStillProposalForTests`):
 *   1. `revise-still` is a first-class Shot operation: a change to how a Shot's PICTURE looks reaches the still proposal
 *      (never the motion specialist), its Shot established by the same rules as every Shot operation; a Film with no Shots
 *      cannot be read as it;
 *   2. exact words for a Shot's still with no preview shown are previewed verbatim as the artist's words, bound server-side
 *      to the Shot's CURRENT direction (a direction that changed before the owner ran is refused); the Save is the existing
 *      save card and records the artist as author; words not marked exact are never exact;
 *   3. the planning reading is told each pitch's own short description, and a pitch chosen by a description is a card only
 *      for the one letter the adapter resolves; otherwise one question names every pitch.
 * The model's own reading is measured live, never here. Not a qualification measure.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { planningRoute, flagOn as planningFlagOn, PITCH_TITLES } from "./semantic-planning-fixture.mjs";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const semantic = await import("@/lib/director/semantic-shot-server");
const proposal = await import("@/lib/director/still-proposal-server");
const studio = await import("@/lib/director/semantic-studio");
const { directorCommandSha } = await import("@/lib/director/semantic-basis");
const { sha256Hex } = await import("@/lib/comfy/template-parity");
after(() => { semantic.setDirectorSemanticForTests(null); proposal.setDirectorStillProposalForTests(null); });

const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const OUTFIT = "black denim jacket over a grey tee, dark jeans and brown leather boots";
const CURRENT = `Photographic wide view. The woman in a ${OUTFIT} stands at the harbour wall under a pale morning sky.`;
const MOODY = `Photographic wide view. The woman in a ${OUTFIT} stands at the harbour wall under a low, heavy dusk sky, cold blue shadows along the stones.`;
const SNOW = "A wide view of the cabin under falling snow, warm light in one window.";
const MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_XL.gguf";
const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, requests: [], shot: null, shotEvidence: "none", targetWords: "", candidates: [],
  changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };

/** The real route on a Film with Shots, the reader stubbed (`set`, or `onRead` run before the reading is returned). */
async function route(context, shots = [{ label: "Harbour", prompt: CURRENT, motionPrompt: "She waits." }]) {
  const store = await import("@/lib/projects/store");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const created = await store.createProject({ name: `r15 journey ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  const added = [];
  for (const row of shots) added.push(await store.addShot(created.id, row));
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    return new Response("unavailable", { status: 503 });
  });
  let next = null, onRead = null;
  const prompts = [];
  const set = (fields, before = null) => { next = fields; onRead = before; semantic.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }),
    sleep: async () => undefined, waitMs: 10, brain: async (messages) => { prompts.push(messages); if (onRead) await onRead(); return JSON.stringify(reading(next)); } }); };
  const proposals = [];
  proposal.setDirectorStillProposalForTests({ brain: async (messages, options = {}) => {
    proposals.push({ messages, options });
    const answer = options.jsonSchema?.properties?.instruction
      ? { instruction: MOODY, keptWords: [{ keep: "her outfit", words: OUTFIT }, { keep: "the composition", words: "" }], changed: [{ asked: "make the still more moody", edit: "a dusk sky and cold blue shadows" }] }
      : { changes: [{ asked: "make the still more moody", addressed: true, how: "dusk sky" }], keeps: [{ asked: "her outfit", kept: true, how: "unchanged" }, { asked: "the composition", kept: true, how: "unchanged" }], contradictions: [], added: [] };
    const text = JSON.stringify(answer);
    options.onResult?.({ text, role: "planner", endpoint: "fixture", model: MODEL, finishReason: "stop", truncated: null, reasoning: null, reasoningTokens: 0 });
    return text;
  } });
  const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: created.id }) }); return { status: response.status, json: await response.json() }; };
  const say = (text, body = {}) => call({ text, shotId: null, requestId: `r15j-${randomUUID()}`, ...body });
  const press = (message) => { const card = message.conversation.semanticProposal;
    return call({ text: card.button, requestId: `r15j-${randomUUID()}`, command: card.command, semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha } }); };
  return { id: created.id, store, shots: added, set, say, press, prompts, proposals, project: () => store.getProjectReadOnly(created.id) };
}

/* ── 1. revise-still, a first-class Shot operation ──────────────────────────────────────────────────────────────── */

test("revise-still: a Shot operation in the grammar only when the Film has Shots, told to the reading beside revise-motion; its Shot is established by the Shot rules", () => {
  assert.ok(intent.DIRECTOR_SEMANTIC_OPERATIONS.includes("revise-still"));
  assert.ok(intent.directorSemanticSchema(true).properties.operation.enum.includes("revise-still"));
  assert.ok(!intent.directorSemanticSchema(false).properties.operation.enum.includes("revise-still"), "a Film with no Shots cannot be read as a still revision");
  assert.ok(!intent.directorSemanticSchema(false, ["choose-pitch"]).properties.operation.enum.includes("revise-still"), "nor in the planning phase");
  assert.deepEqual(intent.parseDirectorSemanticReading(JSON.stringify(reading({ operation: "revise-still", shot: 1 }))).reading.operation, "revise-still");
  const system = intent.directorSemanticMessages({ rows: [], recent: [], text: "x", focusedShot: null })[0].content;
  assert.match(system, /- revise-still: prepare a revised opening-still instruction for a Shot because they want how its PICTURE looks changed: light, mood, colour, framing, what is in the frame\./);
  assert.match(system, /- revise-motion: .*Never how its still or picture looks: that is revise-still\./);

  const shots = [{ id: "s1", index: 1, label: "Harbour", keyframe: null, status: "draft" }, { id: "s2", index: 2, label: "Harbour at dusk", keyframe: null, status: "draft" }];
  const records = { approvalRecorded: () => false, proposalRecorded: () => false };
  const decide = (fields, extra = {}) => intent.directorSemanticDecision(reading({ operation: "revise-still", ...fields }), { shots }, { ...records, ...extra });
  /* A number the artist typed: the still preview's Studio kind for that Shot, with the reading's own arguments. No opening
     still is needed (a preview of words renders nothing). */
  const numbered = decide({ shot: 1, shotEvidence: "number", targetWords: "Shot 1", candidates: [1], args: { ...NO_ARGS, shotNumber: 9 } }, { artistWords: ["Make Shot 1's still more moody."] });
  assert.deepEqual([numbered.kind, numbered.studioKind, numbered.args.shotNumber, numbered.revision], ["studio", "preview-still-direction", 1, "still"]);
  /* A description that fits several Shots: one question naming them. */
  const ambiguous = decide({ shot: 1, shotEvidence: "description", targetWords: "the harbour one", candidates: [1, 2] }, { artistWords: ["make the harbour one moodier"] });
  assert.deepEqual([ambiguous.kind, ambiguous.question], ["clarify", "Do you mean Shot 1 (“Harbour”) or Shot 2 (“Harbour at dusk”)?"]);
  /* A description that fits one: confirmed before anything is prepared. */
  const described = decide({ shot: 2, shotEvidence: "description", targetWords: "the dusk one", candidates: [2] }, { artistWords: ["make the dusk one moodier"] });
  assert.deepEqual([described.kind, described.reason], ["clarify", intent.DIRECTOR_SEMANTIC_DESCRIPTION_REASON]);
  assert.match(described.question, /^Do you mean Shot 2 \(“Harbour at dusk”\)\? Say yes and I'll propose revised words for its opening still, or tell me which Shot\.$/);
  /* A named Shot that does not exist is said; a selected Shot that differs is asked about. */
  assert.match(decide({ shot: 7, shotEvidence: "number", candidates: [7] }, { artistWords: ["make shot 7 moodier"] }).question, /This film has no Shot 7; it has 2 Shots/);
  assert.match(decide({ shot: 1, shotEvidence: "number", candidates: [1] }, { artistWords: ["make shot 1 moodier"], selectedShot: 2 }).question, /^You have Shot 2 \(“Harbour at dusk”\) selected, but your words point to Shot 1/);
  /* The selected Shot, or one an earlier turn settled, is a target as for every Shot operation. */
  assert.equal(decide({ shot: 2, shotEvidence: "selected", candidates: [2] }, { artistWords: ["make it moodier"], selectedShot: 2 }).args.shotNumber, 2);
  assert.equal(decide({ shot: 1, shotEvidence: "conversation", candidates: [1] }, { artistWords: ["make it moodier"], earlierShots: [1] }).args.shotNumber, 1);
});

test("route: \"Make Shot 1's still more moody, but keep her outfit and the composition.\" read as revise-still reaches the still proposal, never the motion specialist", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const asked = "Make Shot 1's still more moody, but keep her outfit and the composition.";
    r.set({ operation: "revise-still", shot: 1, shotEvidence: "number", targetWords: "Shot 1", candidates: [1], changes: ["make the still more moody"], keep: ["her outfit", "the composition"],
      requests: ["Make Shot 1's still more moody"] });
    const shown = await r.say(asked);
    assert.equal(shown.status, 200, JSON.stringify(shown.json.error ?? null));
    const message = shown.json.assistantMessage, review = message.conversation.stillDirectionReview;
    assert.ok(review, message.text);
    assert.equal(review.instructionOrigin, "director-proposal");
    assert.deepEqual([review.proposal.previousInstruction, review.proposal.proposedInstruction], [CURRENT, MOODY]);
    assert.equal(message.conversation.motionCandidate, undefined, "no motion draft");
    assert.deepEqual([message.conversation.semantic.operation, message.conversation.semantic.owner], ["revise-still", "studio preview-still-direction"]);
    assert.equal(r.proposals.length, 2, "the still proposal's draft and check ran, nothing else");
    assert.equal(message.conversation.semanticProposal.kind, "save-still-direction", "its Save is the existing save card");
    assert.equal((await r.project()).shots[0].stillDirection ?? null, null, "nothing saved");
  } finally { restore(); }
});

test("route: a still revision by an ambiguous description asks which Shot; a yes to the Studio's own Shot question then proposes words for that Shot", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context, [{ label: "Harbour", prompt: CURRENT, motionPrompt: "She waits." }, { label: "Harbour wall", prompt: CURRENT, motionPrompt: "She turns." }]);
    r.set({ operation: "revise-still", shot: 1, shotEvidence: "description", targetWords: "the harbour one", candidates: [1, 2], changes: ["make the still more moody"], keep: ["her outfit"] });
    const ambiguous = (await r.say("Make the harbour one moodier, keep her outfit.")).json.assistantMessage;
    assert.equal(ambiguous.text.split("?")[0] + "?", "Do you mean Shot 1 (“Harbour”) or Shot 2 (“Harbour wall”)?");
    assert.deepEqual([ambiguous.conversation.stillDirectionReview, ambiguous.conversation.motionCandidate, r.proposals.length], [undefined, undefined, 0]);

    r.set({ operation: "revise-still", shot: 2, shotEvidence: "description", targetWords: "the wall one", candidates: [2], changes: ["make the still more moody"], keep: ["her outfit"] });
    const one = (await r.say("Make the wall one moodier, keep her outfit.")).json.assistantMessage;
    assert.match(one.text, /^Do you mean Shot 2 \(“Harbour wall”\)\? Say yes and I'll propose revised words for its opening still/);
    assert.equal(r.proposals.length, 0, "nothing prepared for a description alone");
    /* "Yes." quotes no request of its own; the still revision recorded on the question is carried out on that Shot. */
    r.set({ operation: "confirm", agreesToPending: true });
    const yes = (await r.say("Yes.")).json.assistantMessage;
    assert.equal(yes.conversation.semantic.operation, "revise-still", "the question's operation, from its record");
    assert.equal(yes.conversation.stillDirectionReview?.shotNumber, 2, yes.text);
    assert.equal(yes.conversation.stillDirectionReview.instructionOrigin, "director-proposal");
    assert.equal(yes.conversation.motionCandidate, undefined);
  } finally { restore(); }
});

/* ── 2. exact words with no preview shown ───────────────────────────────────────────────────────────────────────── */

test("route: exact words for a Shot's still with no preview shown are previewed verbatim as the artist's words against the current direction; the Save card records the artist as author", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context, [{ label: "Harbour", prompt: CURRENT, motionPrompt: "She waits." }, { label: "Cabin", prompt: "A cabin at night.", motionPrompt: "Snow falls." }]);
    const said = `For shot 2 use exactly: '${SNOW}'`;
    r.set({ studioKind: "preview-still-direction", args: { ...NO_ARGS, shotNumber: 2, exactWords: SNOW }, requests: [said] });
    const shown = await r.say(said);
    assert.equal(shown.status, 200, JSON.stringify(shown.json.error ?? null));
    const message = shown.json.assistantMessage, review = message.conversation.stillDirectionReview;
    assert.ok(review, message.text);
    assert.doesNotMatch(message.text, /say your exact new words again/);
    assert.equal(review.instructionOrigin, "artist-words");
    assert.equal(review.preview.direction.exactInstruction, SNOW, "the artist's words, verbatim");
    assert.equal(review.proposal, undefined, "not a Director proposal");
    assert.deepEqual(review.replaces, { basis: { shotId: r.shots[1].id, revision: null, instructionSha256: sha256Hex("A cabin at night.") }, previousInstruction: "A cabin at night." });
    assert.match(message.text, /They are your words, word for word/);
    assert.equal(r.proposals.length, 0, "no model wrote words");
    const card = message.conversation.semanticProposal;
    assert.deepEqual(card.command, { kind: "save-still-direction", binding: { messageId: message.id, shotId: r.shots[1].id, previewSha256: review.preview.previewSha256 } });
    assert.equal(card.commandSha, directorCommandSha(card.command));
    assert.equal(card.button, "Save your exact words");
    assert.equal((await r.project()).shots[1].prompt, "A cabin at night.", "the preview saved nothing");
    assert.equal((await r.project()).shots[1].stillDirection ?? null, null);

    const pressed = await r.press(message);
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    assert.equal((await r.project()).shots[1].stillDirection.exactInstruction, SNOW);
    const provenance = pressed.json.assistantMessage.conversation.stillDirectionProvenance;
    assert.deepEqual([provenance.instructionOrigin, provenance.instructionAuthor, provenance.acceptedBy], ["artist-words", "artist", "artist"]);
  } finally { restore(); }
});

test("route: exact words read against a direction that changed before the owner ran are refused; nothing is previewed or saved", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const said = `For shot 1 use exactly: '${SNOW}'`;
    /* The Shot's words change while the turn is being read: the request was built from the direction as it stood before. */
    r.set({ studioKind: "preview-still-direction", args: { ...NO_ARGS, shotNumber: 1, exactWords: SNOW }, requests: [said] },
      async () => { await r.store.updateShot(r.id, r.shots[0].id, { prompt: "A changed harbour at noon." }); });
    const refused = await r.say(said);
    const text = refused.json.assistantMessage?.text ?? refused.json.error ?? "";
    assert.match(text, /Shot 1 \(“Harbour”\)'s opening still instruction changed since your words were read/);
    assert.equal(refused.json.assistantMessage?.conversation?.stillDirectionReview, undefined);
    const now = (await r.project()).shots[0];
    assert.deepEqual([now.prompt, now.stillDirection ?? null], ["A changed harbour at noon.", null]);
  } finally { restore(); }
});

test("adapter: exact words with no preview shown bind the current direction (direct); words not quoted or after a colon are never exact; the displayed-binding path is unchanged", () => {
  const P = "p-r15j";
  const film = (shots) => ({ id: P, name: "Home", kind: "visual", song: null, shots, brief: "", treatment: "", targetDurationSeconds: 120, castPolicy: "ensemble", updatedAt: "2026-11-30T00:00:00.000Z", fps: 24 });
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } };
  const shot = { id: "s1", index: 1, label: "Cabin", prompt: "A cabin at night.", motionPrompt: "" };
  const ctx = (fields) => ({ project: film([shot]), snapshot, history: [], selectedShot: null, text: "", ...fields });
  const exact = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: SNOW }, ctx({ text: `For shot 1 use exactly: '${SNOW}'` }));
  assert.deepEqual(exact.command, { kind: "preview-still-direction", shotNumber: 1, exactInstruction: SNOW, basis: { shotId: "s1", revision: null, instructionSha256: sha256Hex("A cabin at night.") } });
  assert.equal(exact.asCard, undefined, "a preview: direct");
  assert.equal(exact.lead, undefined, "never asked to say the words again");
  assert.equal(studio.directorStudioMode("preview-still-direction"), "direct");
  /* The same words, unmarked: a change described in words goes to the proposal; with no change recorded, the current instruction. */
  const unmarked = `For shot 1 use ${SNOW.toLowerCase()}`;
  const proposed = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: SNOW },
    ctx({ text: unmarked, guidance: { changes: ["a wide view of the cabin under falling snow"], keep: [] }, requests: [unmarked] }));
  assert.equal(proposed.command.exactInstruction, undefined);
  assert.equal(proposed.command.proposal.origin, "director-proposal");
  const current = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: SNOW }, ctx({ text: unmarked }));
  assert.deepEqual(current.command, { kind: "preview-still-direction", shotNumber: 1 });
  /* With this Shot's preview the latest shown, exact words keep the displayed binding (a card). */
  const review = { messageId: "v1", projectId: P, shotId: "s1", shotNumber: 1, label: "Cabin", preview: { previewSha256: "b".repeat(64) } };
  const shown = { id: "v1", ts: "2026-11-30T00:00:00.000Z", role: "assistant", shotId: null, shotLabel: null, text: "", conversation: { kind: "reply", source: "system", stillDirectionReview: review } };
  const bound = studio.directorStudioBuild("preview-still-direction", { ...NO_ARGS, shotNumber: 1, exactWords: SNOW }, ctx({ history: [shown], text: `For shot 1 use exactly: '${SNOW}'` }));
  assert.deepEqual([bound.command.binding?.messageId, bound.command.basis, bound.asCard], ["v1", undefined, true]);
});

test("owner parser: exact words bound to a basis name one Shot, the words and the basis only", async () => {
  const { parseDirectorStillDirectionCommand } = await import("@/lib/director/still-direction-commands");
  const basis = { shotId: "s1", revision: null, instructionSha256: "a".repeat(64) };
  assert.ok(parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: 1, exactInstruction: SNOW, basis }));
  for (const extra of [{ locationName: "Cabin" }, { binding: { messageId: "m", shotId: "s1", previewSha256: "b".repeat(64) } }, { identityNames: ["Mara"] }])
    assert.throws(() => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: 1, exactInstruction: SNOW, basis, ...extra }), /current direction and the words only/);
  assert.throws(() => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: 1, basis }), /current direction and the words only/);
  assert.throws(() => parseDirectorStillDirectionCommand({ kind: "preview-still-direction", shotNumber: 1, exactInstruction: SNOW, basis: { ...basis, instructionSha256: "x" } }), /current direction and the words only/);
});

/* ── 3. a pitch chosen by its description ───────────────────────────────────────────────────────────────────────── */

const flat = (text) => text.replace(/\s+/g, " ").trim();

test("planning: the reading is told each pitch's own short description beside its letter and title, from the records", async (context) => {
  const restore = planningFlagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const question = (await r.snapshot()).question;
    r.set({ operation: "discuss" });
    await r.say("Let's go with the quieter one.");
    const told = r.prompts().at(-1).map(row => row.content).join("\n");
    assert.match(told, /What each pitch is, in its own words:/);
    for (const option of question.options) {
      assert.ok(option.detail.trim(), "the fixture records a detail");
      assert.ok(told.includes(`${option.value} “${option.label}”: ${flat(option.detail).slice(0, 60)}`), `pitch ${option.value}'s own words beside its letter and title`);
    }
    assert.match(told, new RegExp(`A “${PITCH_TITLES.A}”, B “${PITCH_TITLES.B}” or C “${PITCH_TITLES.C}”`), "the choices line stays");
  } finally { restore(); }
});

test("planning route: a pitch described by words is a card only for the one letter the adapter resolves; a description it cannot resolve, or a clarify, asks which pitch", async (context) => {
  const restore = planningFlagOn();
  try {
    const r = await planningRoute(context, { phase: "pitches" });
    const before = await r.state();
    r.set({ studioKind: "choose-pitch", args: { ...r.NO_ARGS, note: "B" } });
    const { json } = await r.say("Let's go with the quieter one.");
    const card = json.assistantMessage.conversation.semanticProposal;
    assert.equal(card?.kind, "choose-pitch", json.assistantMessage.text);
    assert.equal(card.command.choice, "B");
    assert.ok(card.lines.some(line => line.startsWith(`Pitch B is “${PITCH_TITLES.B}”: `)), "the card names the pitch it chooses");
    assert.deepEqual(await r.state(), before, "nothing chosen before the press");
    const which = `Which pitch: A “${PITCH_TITLES.A}”, B “${PITCH_TITLES.B}” or C “${PITCH_TITLES.C}”?`;
    for (const fields of [{ studioKind: "choose-pitch", args: { ...r.NO_ARGS, note: "the quieter one" } }, { studioKind: "choose-pitch", args: { ...r.NO_ARGS, note: "A or C" } },
      { operation: "clarify", studioKind: "choose-pitch" }]) {
      r.set(fields);
      const asked = (await r.say("Let's go with the quieter one.")).json.assistantMessage;
      assert.equal(asked.conversation.semanticProposal, undefined, JSON.stringify(fields));
      assert.equal(asked.text.split("?")[0] + "?", which, JSON.stringify(fields));
    }
    assert.deepEqual(await r.state(), before);
  } finally { restore(); }
});

test("adapter: the artist's own letter decides; otherwise one letter from the reading, or a whole pitch title in the words; several or none are asked about", () => {
  const SHA = (c) => c.repeat(64);
  const binding = { messageId: "q9", projectId: "p", stage: "film-look", key: "", artifactId: "look-1", artifactVersion: 1, contentSha: SHA("1"), inputsSha: SHA("2") };
  const option = (value, label, detail) => ({ value, label, detail, blockers: [] });
  const question = { binding, options: [option("A", "Mistbound Stillness", "A hushed, slow film of fog."), option("B", "Lantern Road", "Warm lamps and a long night walk."), option("C", "Iron Quiet", "Hard light and silence.")],
    blocked: false, status: "draft", allowedCommands: ["choose-pitch", "request-correction"] };
  const snapshot = { messages: [], question, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null } };
  const pick = (text, note = null) => studio.directorStudioBuild("choose-pitch", { ...NO_ARGS, note }, { project: { id: "p", kind: "visual", song: null, shots: [] }, snapshot, history: [], selectedShot: null, text });
  /* The build validates through the planning owner, which reads the store; only the letter it resolved is checked here. */
  const letter = (built) => built.command?.choice ?? built.targets?.choice ?? (built.clarify ? `ask: ${built.clarify}` : JSON.stringify(built));
  assert.match(letter(pick("Let's go with the quieter one.")), /^ask: Which pitch: A “Mistbound Stillness”, B “Lantern Road” or C “Iron Quiet”\?/);
  assert.equal(letter(pick("Let's go with the quieter one.", "B")), "B");
  assert.match(letter(pick("Let's go with the quieter one.", "A or C")), /^ask/);
  assert.match(letter(pick("Let's go with the quieter one.", "the quiet one")), /^ask/, "a description in the note is not a letter; no synonym is matched");
  assert.equal(letter(pick("Let's go with Lantern Road.")), "B", "a whole pitch title in the artist's words");
  assert.equal(letter(pick("Choose C.", "B")), "C", "the artist's own letter decides over the reading's");
  assert.match(letter(pick("Let's go with Lantern Road or Iron Quiet.")), /^ask/);
  assert.match(letter(pick("Choose B, or maybe C.", "B")), /^ask/, "the artist's own letters decide; several are asked about");
});
