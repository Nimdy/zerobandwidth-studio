/**
 * MEDIA ON SCREEN IS CONTEXT, NOT A PRESS (the owner's production turns, 2026-12-01). On "Bandwidth: Four Seasons (take 7)"
 * the owner selected Shot 11, whose still and clip were on screen, and typed "Shot 11's opening still is bad. She looks like
 * a giant. Make her realistically proportioned to the environment and regenerate it. Keep everything else the same." The
 * chat attaches `clipReview` to every typed turn while a receipt-bound clip is displayed, and the route counted it as a
 * press, so the Director's reading never ran: the general model answered with advice, a negative prompt the lane does not
 * have, and an offer to queue a render it could not queue. No revised instruction and no card.
 *
 * With the reader and the still proposal's 35B stubbed (as in the r15 journey tests), the same words on the same kind of
 * Shot, with the clip binding attached, now reach the existing still proposal: the Director's proposed words previewed,
 * the existing Save card, a plain statement that the picture was not looked at, the render step named with what a new
 * still does to the Shot's clip, and the regeneration the message also asked for said back as pending. The model's own
 * reading is measured live, never here.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";
const intent = await import("@/lib/director/semantic-shot-intent");
const semantic = await import("@/lib/director/semantic-shot-server");
const proposal = await import("@/lib/director/still-proposal-server");
after(() => { semantic.setDirectorSemanticForTests(null); proposal.setDirectorStillProposalForTests(null); });

const NO_ARGS = intent.DIRECTOR_STUDIO_NO_ARGS;
const CURRENT = "naturalistic documentary photography. The woman is small in the frame, with the space around her filling most of the picture. She stands at the foot of the path, looking out toward the wooden jetty.";
const SMALLER = "naturalistic documentary photography. The woman is small and distant in the frame, her height in proportion to the wheat and the jetty, with the space around her filling most of the picture. She stands at the foot of the path, looking out toward the wooden jetty.";
const ASKED = "Shot 11's opening still is bad. She looks like a giant. Make her realistically proportioned to the environment and regenerate it. Keep everything else the same.";
const MODEL = "Qwen3.6-35B-A3B-UD-Q4_K_XL.gguf";
const reading = (fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, requests: [], shot: null, shotEvidence: "none", targetWords: "", candidates: [],
  changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });
const flagOn = () => { const before = process.env.ZB_DIRECTOR_SEMANTIC; process.env.ZB_DIRECTOR_SEMANTIC = "on"; return () => { if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before; }; };
const ref = (filename, subfolder) => ({ filename, subfolder, type: "output" });

/** A Film whose Shot 1 has a still and a receipt-bound clip on screen; the reader stubbed, every other model unreachable. */
async function route(context) {
  const store = await import("@/lib/projects/store");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");
  const created = await store.createProject({ name: `media on screen ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  const shot = await store.addShot(created.id, { label: "Golden Wheat and Still Water", prompt: CURRENT, motionPrompt: "She waits." });
  await store.updateShot(created.id, shot.id, { keyframe: ref("wheat-still.png", "media-on-screen"), clip: ref("wheat-clip.mp4", "media-on-screen"), clipRunId: "wheat-clip-run",
    status: "completed", stage: "done" });
  let generalModel = 0;
  context.mock.method(globalThis, "fetch", async (url) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    generalModel++;
    return new Response("unavailable", { status: 503 });
  });
  const reads = [];
  semantic.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
    brain: async (messages) => { reads.push(messages); return JSON.stringify(reading({ operation: "revise-still", shot: 1, shotEvidence: "number", targetWords: "Shot 1", candidates: [1],
      changes: ["she looks like a giant: make her realistically proportioned to the environment"], keep: ["opening still", "everything else"],
      requests: ["Make her realistically proportioned to the environment", "regenerate it"] })); } });
  const proposals = [];
  proposal.setDirectorStillProposalForTests({ brain: async (messages, options = {}) => {
    proposals.push(messages);
    const answer = options.jsonSchema?.properties?.instruction
      ? { instruction: SMALLER, keptWords: [{ keep: "everything else", words: "She stands at the foot of the path, looking out toward the wooden jetty." }],
        changed: [{ asked: "make her realistically proportioned to the environment", edit: "small and distant, her height in proportion to the wheat and the jetty" }] }
      : { changes: [{ asked: "make her realistically proportioned", addressed: true, how: "small and distant, in proportion to the wheat and the jetty" }],
        keeps: [{ asked: "everything else", kept: true, how: "the rest is unchanged" }], contradictions: [], added: [] };
    const text = JSON.stringify(answer);
    options.onResult?.({ text, role: "planner", endpoint: "fixture", model: MODEL, finishReason: "stop", truncated: null, reasoning: null, reasoningTokens: 0 });
    return text;
  } });
  const clipReview = { projectId: created.id, shotId: shot.id, runId: "wheat-clip-run", output: ref("wheat-clip.mp4", "media-on-screen"), artifactSha256: "a".repeat(64) };
  const say = async (text, body = {}) => {
    const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, shotId: shot.id, requestId: `media-${randomUUID()}`, ...body }) }), { params: Promise.resolve({ projectId: created.id }) });
    return { status: response.status, json: await response.json() };
  };
  return { id: created.id, shot, store, say, clipReview, reads, proposals, general: () => generalModel };
}

test("the owner's turn with Shot 11's clip on screen reaches the still proposal: proposed words, the Save card, what was not observed, the render step and the pending regeneration", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const answered = await r.say(`@Shot 1 ${ASKED.replace("Shot 11", "Shot 1")}`, { clipReview: r.clipReview });
    assert.equal(answered.status, 200, JSON.stringify(answered.json.error ?? null));
    assert.equal(r.reads.length, 1, "the Director's reading ran although a clip was on screen");
    const message = answered.json.assistantMessage, review = message.conversation.stillDirectionReview;
    assert.ok(review, message.text);
    assert.equal(review.instructionOrigin, "director-proposal");
    assert.deepEqual([review.proposal.previousInstruction, review.proposal.proposedInstruction], [CURRENT, SMALLER]);
    /* The live reading carried "opening still" into what to keep; a still revision never keeps the still itself. */
    assert.deepEqual(review.proposal.guidance.keep, ["everything else"]);
    assert.doesNotMatch(message.text, /opening still, carried by the pictures/);
    assert.deepEqual([message.conversation.semantic.operation, message.conversation.semantic.owner], ["revise-still", "studio preview-still-direction"]);
    assert.equal(message.conversation.semanticProposal.kind, "save-still-direction", "the existing Save card");
    assert.equal(r.general(), 0, "no general model reply");
    /* What the Director saw, said apart from what the artist reported. */
    assert.match(message.text, /I have not looked at the current still: the change above is what you reported/);
    /* The regeneration is never silently dropped: the render step, its consent, and what it does to the clip. */
    assert.match(message.text, /Saving draws nothing\. To see the new words drawn, press “Draw a new variation” beside Shot 1 \(“Golden Wheat and Still Water”\)'s current still, or ask me to render it; a render from this conversation needs your authorization first\./);
    assert.match(message.text, /Its clip was animated from the current still: a new still moves that clip to the Shot's past takes, the cut keeps playing it until you update the cut in Edit/);
    assert.match(message.text, /As I read it, you also asked “regenerate it”; that is not done yet/);
    assert.doesNotMatch(message.text, /negative prompt/i);
    const shot = (await r.store.getProjectReadOnly(r.id)).shots[0];
    assert.deepEqual([shot.stillDirection ?? null, shot.keyframe.filename, shot.clip.filename], [null, "wheat-still.png", "wheat-clip.mp4"], "nothing saved, drawn or cleared");
  } finally { restore(); }
});

test("a typed clip verdict with the clip on screen still goes to its own owner first, never to the reading", async (context) => {
  const restore = flagOn();
  try {
    const r = await route(context);
    const answered = await r.say("Approve the clip for Shot 1.", { clipReview: r.clipReview });
    assert.equal(r.reads.length, 0, "the typed verdict claimed its words before any reading");
    assert.notEqual(answered.json.assistantMessage?.conversation?.semantic?.operation, "revise-still");
  } finally { restore(); }
});
