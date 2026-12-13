/**
 * E4 (1) — A BARE "YES" NEVER SILENTLY CONFIRMS AN OLDER EDIT PROPOSAL (owner, 2026-11-26; E3 pre-promotion check:
 * "a yes after an E3 refusal ... applies the EARLIER displayed review"). Multi-turn, through the confirmation owner
 * (`typedDirectorEditSequenceCommand`, the review binding and `executeDirectorEditSequenceReview`): after a refusal, an
 * unresolved new edit or a clarification, a bare affirmation re-presents the older review (its card and exact hash) and
 * writes nothing; pressing the card applies exactly that review; typed words naming a card ("apply the earlier proposal")
 * never confirm (review MEDIUM); once the card is shown again, a bare "yes" answers it and applies it.
 */
import test from "node:test";
import assert from "node:assert/strict";

const api = await import("@/lib/director/edit-sequence-conversation");
const pure = await import("@/lib/projects/edit-sequence");

const source = (n) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · Scene ${n}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
const sequence = () => ({ version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3].map(source),
  tracks: [track("v1", "video", 0, "V1 · Picture"), track("a1", "audio", 0, "A1 · Clip sound")],
  instances: [1, 2, 3].flatMap((n) => [
    { id: `picture${n}`, sourceId: `source${n}`, trackId: "v1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` },
    { id: `sound${n}`, sourceId: `source${n}`, trackId: "a1", startFrame: (n - 1) * 120, inFrame: 0, outFrame: 120, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` }]) });
const reading = () => ({ editor: null, sequence: sequence(), expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence()) });
const shown = api.createDirectorEditSequenceReview({ projectId: "project", requestId: "first-edit", userMessageId: "ask-1", messageId: "proposal-1",
  text: "Turn shot 2's clip sound down to half.", reading: reading(), commands: [{ kind: "update", instanceId: "sound2", patch: { gain: 0.5 } }] });
const binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 };
const proposed = shown.commands.reduce(pure.applyEditSequenceCommand, shown.sequence);

/* The conversation as stored: the card, then whatever came after it. */
const card = { id: "proposal-1", role: "assistant", text: "Proposed edit.", conversation: { kind: "reply", source: "advisor", editSequenceReview: shown } };
const later = {
  refusal: [{ id: "ask-2", role: "user", text: "Lower the winter shots to 60%." },
    { id: "reply-2", role: "assistant", text: "I did not offer the edit I drafted …", conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", sources: [{ kind: "edit-sequence", id: "seq", label: "Exact current edit sequence" }], timings: {}, modelInvoked: true, status: "completed", validation: ["request-incomplete: “Lower the winter shots to 60%”: …"] } } }],
  unresolved: [{ id: "ask-2", role: "user", text: "Trim shot 3 by a second." },
    { id: "reply-2", role: "assistant", text: "Instance bodies cannot overlap on one track.", conversation: { kind: "reply", source: "system" } }],
  /* Deploy 206 live check, turns a2/b2/e1: an unsupported request's fixed reply (no model), then the chat's bare "yes". */
  fixedReply: [{ id: "ask-2", role: "user", text: "Play this audio clip backwards." },
    { id: "reply-2", role: "assistant", text: "Reverse playback is not supported by this edit sequence. …\n\nNo edit was saved.", conversation: { kind: "reply", source: "advisor", reading: { mode: "records", answeredFrom: "fixed", sources: [{ kind: "edit-sequence", id: "seq", label: "Current edit capabilities" }], timings: {}, modelInvoked: false, status: "completed", validation: [] } } }],
  /* E4 review HIGH: a new edit that got no reply recorded (a crash, a restart, a second tab), once or twice. */
  unanswered: [{ id: "ask-2", role: "user", text: "Trim the last second off shot 5." }],
  unansweredTwice: [{ id: "ask-2", role: "user", text: "Trim the last second off shot 5." }, { id: "ask-3", role: "user", text: "And fade shot 3 out." }],
  clarification: [{ id: "ask-2", role: "user", text: "Fade the other one out." },
    { id: "reply-2", role: "assistant", text: "Which Shot do you mean?\n\nNo edit proposal was created and no change was saved.", conversation: { kind: "reply", source: "advisor", reading: { mode: "creative", sources: [{ kind: "edit-sequence", id: "seq", label: "Exact current edit sequence" }], timings: {}, modelInvoked: true, status: "completed", validation: [] } } }],
};

async function confirm(rows, text, { pressed = false } = {}) {
  const command = pressed ? { kind: "apply-edit-sequence-review", reviewMessageId: shown.messageId, sourceSha256: shown.sourceSha256 } : api.typedDirectorEditSequenceCommand(text, binding);
  assert.ok(command, `"${text}" is a confirmation`);
  const writes = [];
  const result = await api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "confirm", userMessageId: "yes", command },
    { messages: async () => [...rows, { id: "yes", role: "user", text }],
      request: () => ({ input: { requestId: "confirm", text, editSequenceReview: binding, ...(pressed ? { command } : {}) } }),
      execute: async (_projectId, payload) => { writes.push(payload); return { sequence: proposed, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "applied" }] } }; } });
  return { result, writes };
}

test("a bare yes right after the card applies exactly that review, once (unchanged)", async () => {
  const { result, writes } = await confirm([card], "Yes");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].commands, shown.commands);
  assert.equal(writes[0].expected, shown.expected);
  assert.equal(result.editSequenceApplied.sourceSha256, shown.sourceSha256);
});

test("after a refusal, an unresolved new edit or a clarification, a bare yes re-presents the older card with its exact hash and writes nothing", async () => {
  for (const [after, rows] of Object.entries(later)) for (const text of ["Yes", "ok", "Go ahead.", "apply this edit"]) {
    const { result, writes } = await confirm([card, ...rows], text);
    assert.equal(writes.length, 0, `${after} + "${text}": nothing applied`);
    assert.equal(result.rePresented, shown, `${after} + "${text}": the same review object, so the same card and hash`);
    assert.match(result.text, /did not apply the earlier edit proposal\. Here it is again, unchanged: .*No edit was saved\.$/);
    assert.equal(result.editSequenceApplied, undefined);
  }
});

test("pressing the older card still applies exactly that review", async () => {
  for (const rows of Object.values(later)) {
    const pressed = await confirm([card, ...rows], "Yes", { pressed: true });
    assert.equal(pressed.writes.length, 1, "the card's own command");
    assert.deepEqual(pressed.writes[0].commands, shown.commands);
  }
});

test("typed words that name an earlier card never confirm: the bound card is shown again and nothing is written (review MEDIUM)", async () => {
  /* A second unapplied card, P2, and a refusal after it: the review's j and l cases. */
  const second = api.createDirectorEditSequenceReview({ projectId: "project", requestId: "second-edit", userMessageId: "ask-p2", messageId: "proposal-2",
    text: "Fade in shot 1 over one second.", reading: reading(), commands: [{ kind: "update", instanceId: "picture1", patch: { fadeInFrames: 24 } }] });
  const rows = [card, { id: "proposal-2", role: "assistant", text: "Proposed edit.", conversation: { kind: "reply", source: "advisor", editSequenceReview: second } }, ...later.refusal];
  for (const text of ["Apply the original proposal.", "ok, use the previous edit", "Yes, apply the earlier proposal.", "Go ahead with the original proposal", "apply the proposal above"]) {
    assert.equal(api.typedDirectorEditSequenceCommand(text, { messageId: second.messageId, sourceSha256: second.sourceSha256 }), null, `"${text}" is not a confirmation`);
    assert.equal(api.directorEditSequenceNamesEarlier(text), true, `"${text}" names a card`);
    const again = await api.rePresentDirectorEditSequenceReview({ projectId: "project", binding: { messageId: second.messageId, sourceSha256: second.sourceSha256 } },
      { messages: async () => [...rows, { id: "named", role: "user", text }] });
    assert.equal(again.rePresented, second, "the bound card, exactly");
    assert.match(again.text, /words cannot tell me which card you mean, so I did not apply anything/);
  }
  /* 206's own phrasings still confirm, but only right after the card. */
  assert.ok(api.typedDirectorEditSequenceCommand("Apply this edit.", binding));
  assert.equal((await confirm([card, ...later.refusal], "Apply the proposed edit.")).writes.length, 0, "after a refusal, re-shown");
  assert.equal((await confirm([card], "Apply the proposed edit.")).writes.length, 1, "right after the card, applied");
});

test("once the older card is shown again, a bare yes answers it and applies it", async () => {
  const again = { id: "again", role: "assistant", text: "Here it is again.", conversation: { kind: "reply", source: "system", editSequenceReview: shown } };
  const { writes } = await confirm([card, ...later.refusal, { id: "yes-0", role: "user", text: "Yes" }, again], "Yes");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].commands, shown.commands);
  const other = { ...again, conversation: { ...again.conversation, editSequenceReview: { ...shown, sourceSha256: "f".repeat(64) } } };
  assert.equal((await confirm([card, ...later.refusal, other], "Yes")).writes.length, 0, "a different card in between is not this one");
});

test("an artist turn between the card and the yes (a new edit with no reply) means the yes does not answer the card (review HIGH)", async () => {
  for (const rows of [later.unanswered, later.unansweredTwice]) {
    const { result, writes } = await confirm([card, ...rows], "yes");
    assert.equal(writes.length, 0, "nothing applied");
    assert.equal(result.rePresented, shown);
  }
  assert.equal(api.directorEditSequenceReviewIsLatest([card, ...later.unanswered, { id: "yes", role: "user", text: "yes" }], binding, "yes"), false);
});

test("the latest-reply reading is exact: only the message right before the artist's turn counts", () => {
  const rows = [card, ...later.clarification, { id: "yes", role: "user", text: "Yes" }];
  assert.equal(api.directorEditSequenceReviewIsLatest(rows, binding, "yes"), false);
  assert.equal(api.directorEditSequenceReviewIsLatest([card, { id: "yes", role: "user", text: "Yes" }], binding, "yes"), true);
  assert.equal(api.directorEditSequenceReviewIsLatest([card, { id: "yes", role: "user", text: "Yes" }], { ...binding, sourceSha256: "e".repeat(64) }, "yes"), false);
  assert.equal(api.directorEditSequenceNamesEarlier("Yes, apply the earlier proposal."), true);
  assert.equal(api.typedDirectorEditSequenceCommand("Yes, apply the earlier proposal.", binding), null, "naming is not confirming");
  assert.equal(api.directorEditSequenceNamesEarlier("Yes"), false);
  assert.equal(api.directorEditSequenceNamesEarlier("Apply this edit."), false);
});

/* Every phrase a re-shown card advises typing must itself confirm that card when typed right after it (review E4 round 2:
   the re-shown text still advised "apply the earlier proposal", which the MEDIUM fix had made a non-confirmation). */
test("every phrase the re-shown card advises typing confirms the card when typed right after it", async () => {
  const advised = [(await confirm([card, ...later.refusal], "Yes")).result.text,
    (await api.rePresentDirectorEditSequenceReview({ projectId: "project", binding }, { messages: async () => [card, ...later.refusal, { id: "named", role: "user", text: "apply the earlier proposal" }] })).text];
  for (const text of advised) {
    const phrases = [...text.matchAll(/“([^”]+)”/g)].map(match => match[1]);
    assert.ok(phrases.length, `the re-shown text names a phrase to type: ${text}`);
    for (const phrase of phrases) {
      assert.equal(api.directorEditSequenceNamesEarlier(phrase), false, `advised "${phrase}" does not name a card`);
      const again = { id: "again", role: "assistant", text: "Here it is again.", conversation: { kind: "reply", source: "system", editSequenceReview: shown } };
      assert.equal((await confirm([card, ...later.refusal, { id: "yes-0", role: "user", text: "Yes" }, again], phrase)).writes.length, 1, `advised "${phrase}" applies the card it follows`);
    }
  }
});

/* The reviewer's probe10 table (review E4, 2026-11-26), case by case, on this file's sequence: P1 is `shown`, P2 a second card. */
test("review E4 probe10: a–m, each with its required outcome", async () => {
  const P2 = api.createDirectorEditSequenceReview({ projectId: "project", requestId: "second-edit", userMessageId: "u-P2", messageId: "proposal-2",
    text: "Fade in shot 1 over one second.", reading: reading(), commands: [{ kind: "update", instanceId: "picture1", patch: { fadeInFrames: 24 } }] });
  const card2 = { id: "proposal-2", role: "assistant", text: "Proposed edit.", conversation: { kind: "reply", source: "advisor", editSequenceReview: P2 } };
  const user = (id, text) => ({ id, role: "user", text }), reply = (id, text) => ({ id, role: "assistant", text, conversation: { kind: "reply", source: "system" } });
  const H0 = [user("ask-1", "Turn shot 2's clip sound down to half."), card];
  const outcome = async (rows, text, { pressed = false, bind = shown } = {}) => {
    const b = { messageId: bind.messageId, sourceSha256: bind.sourceSha256 };
    const command = pressed ? { kind: "apply-edit-sequence-review", reviewMessageId: b.messageId, sourceSha256: b.sourceSha256 } : api.typedDirectorEditSequenceCommand(text, b);
    if (!command) return api.directorEditSequenceNamesEarlier(text) ? "named" : "none";
    const writes = [], after = bind.commands.reduce(pure.applyEditSequenceCommand, bind.sequence);
    const result = await api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "final", userMessageId: "final", command },
      { messages: async () => [...rows, user("final", text)], request: () => ({ input: { requestId: "final", text, ...(pressed ? { command } : { editSequenceReview: b }) } }),
        execute: async (_p, payload) => { writes.push(payload); return { sequence: after, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "e" }] } }; } });
    if ("rePresented" in result) { assert.equal(writes.length, 0); assert.equal(result.rePresented, bind, "the bound card, same hash"); return "re-presented"; }
    assert.equal(writes.length, 1); assert.deepEqual(writes[0].commands, bind.commands, "exactly the bound review"); return `applied ${bind.messageId}`;
  };
  const cases = [
    ["a direct reply to the latest card", H0, "yes", {}, "applied proposal-1"],
    ["b after a refusal", [...H0, user("u2", "Fade shot 4 out but don't trim it."), reply("a2", "I did not offer the edit I drafted…")], "yes", {}, "re-presented"],
    ["c after a clarification", [...H0, user("u2", "Fade the beach shots."), reply("a2", "Which Shots are the beach shots?")], "Yes please.", {}, "re-presented"],
    ["d after a 504 timeout reply", [...H0, user("u2", "Trim shot 5."), reply("a2", "The edit conversation could not finish: Brain did not answer within 180000ms.")], "yes", {}, "re-presented"],
    ["e press on the old card after a refusal", [...H0, user("u2", "x"), reply("a2", "refused")], "Yes", { pressed: true }, "applied proposal-1"],
    ["e2 press on the old card with two cards", [...H0, user("u-P2", "Fade in shot 1."), card2, user("u3", "x"), reply("a3", "refused")], "Yes", { pressed: true }, "applied proposal-1"],
    ["f 'apply the earlier proposal' after a refusal", [...H0, user("u2", "x"), reply("a2", "refused")], "Apply the earlier proposal.", {}, "named"],
    ["g re-presented card, then a bare yes", [...H0, user("u2", "x"), reply("a2", "refused"), user("u3", "yes"), { ...card, id: "a3" }], "yes", {}, "applied proposal-1"],
    ["h new edit with no reply recorded, then yes", [...H0, user("u2", "Trim the last second off shot 5.")], "yes", {}, "re-presented"],
    ["i two new turns, no replies, then yes", [...H0, user("u2", "Trim shot 5."), user("u3", "Actually fade shot 6.")], "yes", {}, "re-presented"],
    ["j two cards; refusal; 'apply the original proposal'", [...H0, user("u-P2", "Fade in shot 1."), card2, user("u3", "x"), reply("a3", "refused")], "Apply the original proposal.", { bind: P2 }, "named"],
    ["k two cards; bare yes right after P2 but bound to P1", [...H0, user("u-P2", "Fade in shot 1."), card2], "yes", {}, "re-presented"],
    ["l 'ok, use the previous edit' after a clarification", [...H0, user("u2", "x"), reply("a2", "Which?")], "ok, use the previous edit", {}, "named"],
    ["m 'yes' after another assistant message", [...H0, { id: "a2", role: "assistant", text: "Render finished.", conversation: { kind: "reply" } }], "yes", {}, "re-presented"],
  ];
  for (const [name, rows, text, options, expected] of cases) assert.equal(await outcome(rows, text, options), expected, name);
});

/* Review E4b rule 1: only a confirmation-shaped turn (an affirmation whose only object is a card reference, no operation
   and no question of its own) is read as naming a card. */
test("only a confirmation-shaped turn names a card; a new request or a question that mentions an earlier edit does not", () => {
  for (const text of ["Undo the previous edit.", "Make the previous change a one-second fade instead.", "What did the earlier edit change?",
    "Trim shot 5 the same way as the edit above.", "Fade out shot 3 like the original proposal but over one second.", "Can you redo the previous edit on shot 4 too?",
    "Is the previous edit applied?", "Apply the earlier proposal to shot 4 as well."])
    assert.equal(api.directorEditSequenceNamesEarlier(text), false, `"${text}" has its own operation or question`);
  for (const text of ["Apply the earlier proposal.", "use the previous edit", "the edit above", "Yes, apply the earlier proposal.", "ok, use the previous edit",
    "Go ahead with the original proposal", "apply the proposal above", "Apply the original proposal.", "The earlier proposal, please.", "The previous edit looks good."]) {
    assert.equal(api.directorEditSequenceNamesEarlier(text), true, `"${text}" is a confirmation naming a card`);
    assert.equal(api.typedDirectorEditSequenceCommand(text, binding), null, `"${text}" never confirms by itself`);
  }
});
