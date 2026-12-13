/**
 * EDITOR2 (2026-11-27) — FOUR DEFECTS FROM THE LIVE CHECK ON DEPLOY 212 (v1-verify-20261127/task1), and a review finding:
 *   1. AMOUNT: "Trim half a second off the end of the first clip." was offered as a 5-frame trim (0.208 s at the take's
 *      24 fps). A stated amount is compared with the shared apply result, at the clip's own frame rate; a mismatch is
 *      not offered.
 *   2. RAW ERROR: a draft the shared apply refuses surfaced "Instance bodies cannot overlap on one track…" as the reply
 *      (HTTP 409). It is now the server's plain words for what could not be done and why; nothing is applied.
 *   3. OVER-WITHHOLDING: a clarification naming a clip by the sequence's own id was withheld whole as "an internal record
 *      number". The sequence's own ids are put in the card's words; any other record id is still withheld.
 *   4. LAYOUT: the card's "Apply proposed edit" stays in view (sticky) while the card is.
 *   MEDIUM-8: a kept sound named by its clip ("the horn's sound") keeps that clip's sound, never all the sound; a name no
 *   clip has is said as not resolved.
 * Items 1–3 run through the real route, owners and stores on an isolated database, the brain a fixture at its HTTP boundary.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const store = await import("@/lib/projects/store");
const authority = await import("@/lib/projects/edit-sequence-authority");
const request = await import("@/lib/director/edit-sequence-request");
const api = await import("@/lib/director/edit-sequence-conversation");
const pure = await import("@/lib/projects/edit-sequence");
const { currentEditSequence } = await import("@/lib/projects/edit-sequence-state");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");

const id = (kind, n) => `${kind}${n}a0c-0000-4000-8000-00000000000${n}`;
const source = (n, fps = 24) => ({ id: id("5ce0", n), shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 10 * fps, fpsNumerator: fps, fpsDenominator: 1 });
const track = (tid, kind, order, label) => ({ id: tid, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
/** Three 5 s Shots, picture only, ids shaped like the live ones; Shot 3's take is at `fps3` frames a second. */
function cut({ fps3 = 24 } = {}) {
  const sources = [source(1), source(2), source(3, fps3)];
  return { version: 1, id: "5e900000-0000-4000-8000-000000000001", name: "Lanterns", fps: 24, width: 1920, height: 1080, sources,
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
    instances: [1, 2, 3].map((n) => ({ id: id("1a70", n), sourceId: sources[n - 1].id, trackId: "v1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 5 * sources[n - 1].fpsNumerator,
      holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 })) };
}
const frames = (value) => ({ value, unit: "frames" });
const answer = (commands, reply = "Here is the edit.") => JSON.stringify({ reply, commands });
const post = (body) => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function brain(context) {
  const seen = { completions: [], answer: null };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: seen.answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
async function film(context, sequence = cut()) {
  const seen = brain(context);
  const project = await store.createProject({ name: `Editor2 ${randomUUID()}`, kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: authority.projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence }, recheckBytes: async () => {} });
  const ctx = { params: Promise.resolve({ projectId: project.id }) };
  const say = async (text, commands, reply) => {
    seen.answer = answer(commands, reply);
    const before = seen.completions.length;
    const response = await POST(post({ requestId: `editor2-${randomUUID()}`, text }), ctx);
    const body = await response.json();
    assert.equal(seen.completions.length, before + 1, `${text}: one proposal call`);
    return { status: response.status, body, message: body.assistantMessage, card: body.assistantMessage?.conversation?.editSequenceReview ?? null };
  };
  const sequenceNow = async () => currentEditSequence((await store.getProjectReadOnly(project.id)).editor);
  return { project, say, sequenceNow };
}

/* ------------------------------------------------------------------ 1. the amount the words state */
test("route: a stated amount the draft does not trim is not offered; the right amount is (the live 5-frame 'half a second')", async (context) => {
  const f = await film(context), first = id("1a70", 1);
  const short = await f.say("Trim half a second off the end of the first clip.", [{ kind: "update", instanceId: first, patch: { sourceOut: frames(115) } }]);
  assert.equal(short.status, 200);
  assert.equal(short.card, null, short.message.text);
  assert.match(short.message.text, /“Trim half a second off the end of the first clip”: Shot 1 on V1 · Picture changes by 0\.208 s \(5 frames of the take\), not the 0\.500 s asked \(“half a second”\)\./);
  const right = await f.say("Trim half a second off the end of the first clip.", [{ kind: "update", instanceId: first, patch: { sourceOut: frames(108) } }]);
  assert.ok(right.card, right.message.text);
  const fade = await f.say("Fade out the last clip over one second.", [{ kind: "update", instanceId: id("1a70", 3), patch: { fadeOut: frames(12) } }]);
  assert.equal(fade.card, null);
  assert.match(fade.message.text, /“Fade out the last clip over one second”: Shot 3 on V1 · Picture fades over 0\.500 s, not the 1\.000 s asked/);
  assert.ok((await f.say("Fade out the last clip over one second.", [{ kind: "update", instanceId: id("1a70", 3), patch: { fadeOut: frames(24) } }])).card);
});

test("the amount is the clip's own frame rate: half a second of a 30 fps take is 15 of its frames, not 12", async (context) => {
  const f = await film(context, cut({ fps3: 30 })), last = id("1a70", 3);
  assert.ok((await f.say("Trim half a second off the end of the last clip.", [{ kind: "update", instanceId: last, patch: { sourceOut: frames(135) } }])).card, "15 native frames at 30 fps");
  const twelve = await f.say("Trim half a second off the end of the last clip.", [{ kind: "update", instanceId: last, patch: { sourceOut: frames(138) } }]);
  assert.equal(twelve.card, null);
  assert.match(twelve.message.text, /changes by 0\.400 s \(12 frames of the take\), not the 0\.500 s asked/);
});

test("the amount reader: one amount with its unit, a resulting length after 'to', nothing when uncertain", () => {
  const read = (text) => request.directorEditRequestAmount(text);
  assert.deepEqual(read("Trim half a second off the end of the first clip"), { value: 0.5, unit: "seconds", to: false, words: "half a second" });
  assert.deepEqual(read("Trim shot 2 to 3 and a half seconds"), { value: 3.5, unit: "seconds", to: true, words: "3 and a half seconds" });
  assert.deepEqual(read("Shorten the dissolve on shot 9 to four frames"), { value: 4, unit: "frames", to: true, words: "four frames" });
  assert.equal(read("Trim the last second off shot 5").value, 1);
  assert.equal(read("Fade out shot 12 over its last two seconds").value, 2);
  assert.equal(read("Make the cut about two seconds shorter"), null, "approximate");
  assert.equal(read("Fade shot 5's picture out over a second and its sound over two"), null, "a second number without its unit");
  assert.equal(read("Trim the last second off shot 5's picture and the last two seconds off its sound"), null, "two amounts");
  assert.equal(read("Add a second fade to shot 3"), null, "an ordinal, not an amount");
});

/* ------------------------------------------------------------------ 2. what the shared apply refuses, in plain words */
test("route: a draft the shared apply refuses gets the server's plain reply, HTTP 200, nothing applied, no internal message", async (context) => {
  const f = await film(context), before = await f.sequenceNow();
  const refused = await f.say("Trim one second off the start of the last clip.", [{ kind: "move", instanceId: id("1a70", 3), start: frames(200) }]);
  assert.equal(refused.status, 200, JSON.stringify(refused.body.error));
  assert.equal(refused.card, null);
  assert.equal(refused.message.text, "I did not offer the edit I drafted, because the Editor cannot apply it. Moving Shot 3 · Scene 3 on V1 · Picture cannot be done: "
    + "it would make Shot 3 · Scene 3 on V1 · Picture overlap the clip beside it on V1 · Picture. Ask again another way, or make the change in the Editor. "
    + "No edit proposal was created and no change was saved.");
  assert.doesNotMatch(refused.message.text, /Instance bodies|pre-roll join|1a70/);
  assert.deepEqual(refused.message.conversation.reading.validation.map((line) => line.split(":")[0]), ["apply-refused"]);
  assert.deepEqual(await f.sequenceNow(), before, "nothing applied");
  const two = await f.say("Trim one second off the start of the last clip.", [{ kind: "update", instanceId: id("1a70", 1), patch: { fadeIn: frames(6) } }, { kind: "split", instanceId: id("1a70", 2), at: frames(0) }]);
  assert.match(two.message.text, /Its change 2 of 2, splitting Shot 2 · Scene 2 on V1 · Picture, cannot be done: it asks Shot 2 · Scene 2 on V1 · Picture for frames or a length/);
});

/* ------------------------------------------------------------------ 3. the sequence's own ids in a clarification */
test("route: a clarification naming a clip by the sequence's own id is delivered in the card's words; another record id is still withheld", async (context) => {
  const f = await film(context);
  const asked = await f.say("Fade out the other clip over a second.", null, `Do you mean ${id("1a70", 2)} or \`${id("1a70", 3).slice(0, 8)}\`?`);
  assert.equal(asked.status, 200);
  assert.match(asked.message.text, /^Do you mean Shot 2 · Scene 2 on V1 · Picture or Shot 3 · Scene 3 on V1 · Picture\?/);
  assert.deepEqual(asked.message.conversation.reading.validation, []);
  const hashed = await f.say("Fade out the other clip over a second.", null, "The proposal 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 is stale; which clip?");
  assert.match(hashed.message.text, /^I withheld my own answer because it quoted an internal record number/);
});

/* ------------------------------------------------------------------ MEDIUM-8: a kept sound named by its clip */
const sounded = () => ({ version: 1, id: "seq", name: "Harbour", fps: 24, width: 1920, height: 1080,
  sources: [{ ...source(1), id: "s1" }, { id: "theme", shotId: null, kind: "audio", label: "Harbour Theme", hasAudio: true, ref: { filename: "t.wav", subfolder: "a", type: "output" }, clipRunId: null, sha256: "c".repeat(64), byteLength: 1, frameCount: 960000, fpsNumerator: 48000, fpsDenominator: 1 },
    { id: "horn", shotId: null, kind: "audio", label: "Ferry Horn", hasAudio: true, ref: { filename: "h.wav", subfolder: "a", type: "output" }, clipRunId: null, sha256: "c".repeat(64), byteLength: 1, frameCount: 48000, fpsNumerator: 48000, fpsDenominator: 1 }],
  tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound"), track("a2", "audio", 1, "A2 · Music"), track("a4", "audio", 3, "A4 · SFX")],
  instances: [{ id: "p1", sourceId: "s1", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 240, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 },
    { id: "theme1", sourceId: "theme", trackId: "a2", startFrame: 0, inFrame: 0, outFrame: 480000, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 },
    { id: "horn1", sourceId: "horn", trackId: "a4", startFrame: 48, inFrame: 0, outFrame: 48000, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 }] });
function check(text, commands) {
  const before = sounded(), after = commands.reduce(pure.applyEditSequenceCommand, before);
  return request.directorEditRequestCheck({ text, before, after, commands });
}
test("MEDIUM-8: 'the horn's sound' keeps the horn's clip, not every sound track; a name no clip has is not resolved", () => {
  const halfMusic = [{ kind: "update", instanceId: "theme1", patch: { gain: 0.5 } }];
  const keep = request.directorEditRequestReading("Lower the music to half but don't touch the horn's sound.", sounded()).protections;
  assert.deepEqual(keep.map(({ text: _t, ...row }) => row), [{ scope: "clips", trackIds: ["a4"], shots: [], sourceIds: ["horn"], properties: "all", instanceIds: ["horn1"] }]);
  assert.deepEqual(check("Lower the music to half but don't touch the horn's sound.", halfMusic).missing, [], "lowering the music is what was asked");
  const horn = check("Lower the music to half but don't touch the horn's sound.", [...halfMusic, { kind: "update", instanceId: "horn1", patch: { gain: 0.2 } }]);
  assert.match(horn.missing.map((gap) => gap.said).join(" "), /“don't touch the horn's sound”: this proposal changes the sound those words keep: Ferry Horn on A4 · SFX is changed in level/);
  assert.doesNotMatch(horn.missing.map((gap) => gap.said).join(" "), /Music/);
  const bell = check("Lower the music to half but don't touch the bell's sound.", halfMusic);
  assert.deepEqual(bell.missing, []);
  assert.deepEqual(bell.unresolved, ["Not resolved: “don't touch the bell's sound”: no sound clip or track of this sequence is called “bell”, so those words keep nothing here; the rest of the sound is not kept for them either."]);
  assert.equal(check("Lower the music to half but don't touch the sound.", halfMusic).missing.length, 1, "'the sound' itself is still all the sound");
});

test("recheck #8: a kept clip named without 'sound' is resolved and kept; a modifier name no clip has is not resolved, never all the sound", () => {
  const halfMusic = [{ kind: "update", instanceId: "theme1", patch: { gain: 0.5 } }], hornToo = [...halfMusic, { kind: "update", instanceId: "horn1", patch: { gain: 0.2 } }];
  const said = (result) => result.missing.map((gap) => gap.said).join(" ");
  for (const text of ["Lower the music to half but don't touch the horn.", "Lower the music to half and leave the horn alone."]) {
    const keep = request.directorEditRequestReading(text, sounded()).protections;
    assert.deepEqual(keep.map((row) => [row.scope, row.sourceIds, row.instanceIds, row.media]), [["clips", ["horn"], ["horn1"], "any"]], text);
    assert.deepEqual(check(text, halfMusic).missing, [], `${text}: the music is what was asked`);
    assert.match(said(check(text, hornToo)), /this proposal changes what those words keep: Ferry Horn on A4 · SFX is changed in level/, text);
    assert.doesNotMatch(said(check(text, hornToo)), /Music/, text);
  }
  for (const text of ["Lower the music to half but don't touch the gull sounds.", "Lower the music to half but don't touch the gulls."]) {
    const result = check(text, halfMusic);
    assert.deepEqual(request.directorEditRequestReading(text, sounded()).protections, [], `${text}: keeps nothing it cannot resolve`);
    assert.deepEqual(result.missing, [], `${text}: not widened to all the sound`);
    assert.match(result.unresolved.join(" "), /^Not resolved: “don't touch the gulls?(?: sounds)?”: no sound clip or track of this sequence is called “gulls?”/, text);
  }
  assert.deepEqual(request.directorEditRequestReading("Trim shot 1 but don't trim it.", sounded()).exclusions.map((row) => [row.kinds, row.shots]), [[["shorter"], [1]]], "the property-scoped exclusion keeps its reading");
  assert.deepEqual(request.directorEditRequestReading("Trim shot 1 and leave the fades as they are.", sounded()).protections, []);
});

/* ------------------------------------------------------------------ 4. the card's action stays in view */
test("layout: the card's Apply action sits in a sticky row at the bottom of the card, so a long card cannot put it below the chat's fold", async (context) => {
  const { componentRuntime, renderedNodes } = await import("./component-runtime.mjs");
  const runtime = await componentRuntime({ mountEffects: true }); context.after(() => runtime.dispose());
  const { DirectorEditSequenceReviewCard } = await runtime.load("@/components/director-chat");
  const sequence = cut(), project = { id: "p", editor: { cursor: "base", history: [{ id: "base", sequence }] } };
  const review = { version: 1, projectId: "p", messageId: "m", sourceSha256: "a".repeat(64), proposedSequenceSha256: "b".repeat(64), sequence, commands: [],
    before: { frames: 360, instances: 3 }, after: { frames: 360, instances: 3 }, changes: new Array(12).fill("A long change line about a clip.") };
  const tree = runtime.render(DirectorEditSequenceReviewCard, { review, project, historical: false, disabled: false, onCommand: async () => {} });
  const [row] = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Confirm this proposal");
  assert.ok(row, "the action row exists");
  assert.match(row.props.className, /\bsticky\b/); assert.match(row.props.className, /\bbottom-0\b/);
  assert.ok(renderedNodes(row, (node) => node.type === "button").length === 1, "Apply is inside it");
});
