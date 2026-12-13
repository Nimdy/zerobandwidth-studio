/**
 * r15 — THE REAL ROUTE: "Make Shot 1's still more moody, but keep her outfit and the composition." With the Director's
 * reader stubbed (`setDirectorSemanticForTests`) and the proposal's 35B stubbed (`setDirectorStillProposalForTests`), the
 * route previews the Director's proposed words directly (nothing saved), writes the Save as its own card on the same message,
 * and only the press saves them, recording the Director as author and the filmmaker as the one who accepted them.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const semantic = await import("@/lib/director/semantic-shot-server");
const proposal = await import("@/lib/director/still-proposal-server");
const { directorCommandSha } = await import("@/lib/director/semantic-basis");
after(() => { semantic.setDirectorSemanticForTests(null); proposal.setDirectorStillProposalForTests(null); });

const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const OUTFIT = "black denim jacket over a grey tee, dark jeans and brown leather boots";
const CURRENT = `Photographic wide view. The woman in a ${OUTFIT} stands at the harbour wall under a pale morning sky.`;
const MOODY = `Photographic wide view. The woman in a ${OUTFIT} stands at the harbour wall under a low, heavy dusk sky, cold blue shadows along the stones.`;
const MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_XL.gguf";
const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, shot: null, shotEvidence: "none", targetWords: "", candidates: [],
  changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });

test("the route previews the Director's proposed still words with no displayed instruction first, offers Save as its own card, and only the press saves them", async (context) => {
  const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on";
  try {
    const store = await import("@/lib/projects/store");
    const { POST } = await import("@/app/api/projects/[projectId]/director/route");
    const created = await store.createProject({ name: `Still proposal ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
    const shot = await store.addShot(created.id, { label: "Harbour", prompt: CURRENT, motionPrompt: "She waits." });
    context.mock.method(globalThis, "fetch", async (url) => {
      const href = String(url);
      if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
      return new Response("unavailable", { status: 503 });
    });
    const asked = "Make Shot 1's still more moody, but keep her outfit and the composition.";
    /* The reading quotes what THIS message asks (review r15, finding 10: a proposal is drafted only on this message's own request for a change). */
    let next = { studioKind: "preview-still-direction", args: { ...NO_ARGS, shotNumber: 1 }, changes: ["make the still more moody"], keep: ["her outfit", "the composition"],
      requests: ["Make Shot 1's still more moody"] };
    semantic.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
      brain: async () => JSON.stringify(reading(next)) });
    const seen = [];
    proposal.setDirectorStillProposalForTests({ brain: async (messages, options = {}) => {
      seen.push({ messages, options });
      const answer = options.jsonSchema?.properties?.instruction
        ? { instruction: MOODY, keptWords: [{ keep: "her outfit", words: OUTFIT }, { keep: "the composition", words: "" }], changed: [{ asked: "make the still more moody", edit: "a dusk sky and cold blue shadows" }] }
        : { changes: [{ asked: "make the still more moody", addressed: true, how: "dusk sky" }], keeps: [{ asked: "her outfit", kept: true, how: "unchanged" }, { asked: "the composition", kept: true, how: "unchanged" }], contradictions: [], added: [] };
      const text = JSON.stringify(answer);
      options.onResult?.({ text, role: "planner", endpoint: "fixture", model: MODEL, finishReason: "stop", truncated: null, reasoning: null, reasoningTokens: 0 });
      return text;
    } });
    const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ projectId: created.id }) }); return { status: response.status, json: await response.json() }; };

    const shown = await call({ text: asked, shotId: null, requestId: `r15-${randomUUID()}` });
    assert.equal(shown.status, 200, JSON.stringify(shown.json.error ?? null));
    const message = shown.json.assistantMessage, review = message.conversation.stillDirectionReview;
    assert.ok(review, message.text);
    assert.equal(review.instructionOrigin, "director-proposal");
    assert.deepEqual([review.proposal.author, review.proposal.previousInstruction, review.proposal.proposedInstruction], ["director", CURRENT, MOODY]);
    assert.equal(review.preview.direction.exactInstruction, MOODY);
    assert.ok(seen[0].messages[1].content.includes(JSON.stringify(CURRENT)), "the app gave the 35B the Shot's current words; the artist never showed them");
    /* r15 integration: the artist's own words reach the draft and the meaning check, as the authority, besides the reading's lines. */
    for (const call of seen.slice(0, 2)) assert.ok(call.messages[1].content.includes(`The filmmaker said (their own words; the lists below are a reading of them, and their words win where they differ): ${JSON.stringify(asked)}`), "the filmmaker's words lead the prompt");
    assert.equal(review.preview.direction.exactInstruction.includes(asked), false, "the request itself never becomes instruction text");
    assert.match(message.text, /the Director's proposed words for Shot 1/); assert.doesNotMatch(message.text, /Only your exact quoted instruction/);
    const card = message.conversation.semanticProposal;
    assert.deepEqual(card.command, { kind: "save-still-direction", binding: { messageId: message.id, shotId: shot.id, previewSha256: review.preview.previewSha256 } });
    assert.equal(card.commandSha, directorCommandSha(card.command));
    assert.equal(card.button, "Save the Director's proposed words");
    assert.equal(message.conversation.semantic.studioKind, "preview-still-direction");
    const untouched = await store.getProjectReadOnly(created.id);
    assert.equal(untouched.shots[0].stillDirection ?? null, null, "the preview saved nothing");
    assert.equal(untouched.shots[0].prompt, CURRENT);

    /* The press of the Save card is the filmmaker's decision; the existing save path runs it. */
    const pressed = await call({ text: card.button, requestId: `r15-${randomUUID()}`, command: card.command, semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha } });
    assert.equal(pressed.status, 200, JSON.stringify(pressed.json.error ?? null));
    const saved = await store.getProjectReadOnly(created.id);
    assert.equal(saved.shots[0].stillDirection.exactInstruction, MOODY);
    assert.equal(saved.shots[0].stillDirection.revision, review.preview.direction.revision);
    const provenance = pressed.json.assistantMessage.conversation.stillDirectionProvenance;
    assert.deepEqual([provenance.instructionOrigin, provenance.instructionAuthor, provenance.acceptedBy, provenance.acceptedOnMessageId, provenance.reviewMessageId],
      ["director-proposal", "director", "artist", pressed.json.userMessage.id, message.id]);
    assert.equal(pressed.json.userMessage.text, card.button, "the artist's turn is the button they pressed");
    assert.match(pressed.json.assistantMessage.text, /The Director wrote them; they are not your words/);
    assert.equal(seen.length, 2, "the Save called no model");

    /* Review r15, finding 10: a plain request to SEE the instruction, with the earlier change carried forward in the reading,
       shows the current instruction; no proposal is drafted and no model is asked for words. */
    next = { studioKind: "preview-still-direction", args: { ...NO_ARGS, shotNumber: 1 }, changes: ["make the still more moody"], keep: ["her outfit"],
      requests: ["Show me Shot 1's still instruction"] };
    const look = await call({ text: "Show me Shot 1's still instruction.", shotId: null, requestId: `r15-${randomUUID()}` });
    assert.equal(look.status, 200, JSON.stringify(look.json.error ?? null));
    const lookReview = look.json.assistantMessage.conversation.stillDirectionReview;
    assert.ok(lookReview, look.json.assistantMessage.text);
    assert.equal(lookReview.instructionOrigin, "current-instruction", "the current instruction is shown");
    assert.equal(lookReview.proposal, undefined, "no proposal was drafted");
    assert.equal(lookReview.preview.direction.exactInstruction, MOODY, "the saved words, unchanged");
    assert.doesNotMatch(look.json.assistantMessage.text, /needs your exact words/);
    assert.equal(seen.length, 2, "no model was asked to write words");
  } finally { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }
});
