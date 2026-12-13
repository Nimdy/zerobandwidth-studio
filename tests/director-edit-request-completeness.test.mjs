/**
 * E3 — THE EDITOR PROPOSAL'S REQUEST COMPLETENESS (2026-11-26), precision first, no repair. Every input here runs through
 * the real `proposeDirectorEditSequence` with a stub model on synthetic cuts:
 *   - C2E's held-out omissions (e-11 gaps left open, e-08 a whole-track change for "all the winter shots", e-04 a gap
 *     opened silently) and the dev cells' (a no-op, a "shorter cut" that is not shorter, the selected clip's neighbour);
 *   - the E3 review's probes, round 1 and round 2 (review-e3-20261126: REVIEW.md, ROUND2.md): the correct proposals are
 *     OFFERED (negations, context, synonyms, references, durations, "keep … the same length but fade it", "except", a
 *     crossfade of two Shots, a label several Shots share) and the incomplete ones are NOT ("don't trim it" with a trim,
 *     "it" across sentences, a Shot outside the label's matches, variants of e-08 and e-11, "and its sound");
 *   - one proposal call on every lane: a miss is refused precisely with the nearest valid edit, never repaired;
 *   - consequences: every change the request does not cover is said; no line from both sides.
 * The recorded answers themselves are replayed over the real snapshots in the builder's evidence.
 */
import test from "node:test";
import assert from "node:assert/strict";

const api = await import("@/lib/director/edit-sequence-conversation");
const request = await import("@/lib/director/edit-sequence-request");
const pure = await import("@/lib/projects/edit-sequence");
const { BrainError } = await import("@/lib/brain/client");

const PLANNER = Object.freeze({ role: "planner", basis: "planner-idle", reason: "test: the 35B loaded and idle" });
const LABELS = ["Dawn Light on the Gate", "Path to the Summer Field", "Summer Passage: Wheat", "Summer Passage: Lake", "Entering the Meadow", "Bench Insert",
  "Edge of the Meadow", "Winter Cabin Return", "Winter Cabin Door", "Winter Window", "Entering the Cabin", "Welcome"];
const source = (n, label) => ({ id: `source${n}`, shotId: `shot-${n}`, kind: "video", label: `Shot ${n} · ${label}`, hasAudio: true,
  ref: { filename: `source${n}.mp4`, subfolder: "video", type: "output" }, clipRunId: `run${n}`, sha256: "a".repeat(64), byteLength: 100,
  frameCount: 400, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order, label) => ({ id, kind, order, label, muted: false, solo: false, locked: false, gain: 1 });
/** Shots cut end to end at 24 fps: picture on V1 and its own sound on A1, linked, each with `handle` source frames before In. */
function cut(lengths, { holds = {}, labels = lengths.map((_, index) => `Scene ${index + 1}`), handle = 0 } = {}) {
  let at = 0;
  const instances = lengths.flatMap((length, index) => {
    const n = index + 1, hold = holds[n] ?? 0, start = at;
    at += length + hold;
    const row = { sourceId: `source${n}`, startFrame: start, inFrame: handle, outFrame: handle + length, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId: `link${n}` };
    return [{ ...row, id: `picture${n}`, trackId: "v1", holdFrames: hold }, { ...row, id: `sound${n}`, trackId: "a1", holdFrames: 0 }];
  });
  return { version: 1, id: "seq", name: "Seasons", fps: 24, width: 1920, height: 1080, sources: lengths.map((_, index) => source(index + 1, labels[index])),
    tracks: [track("v1", "video", 0, "V1 · Picture"), track("v2", "video", 1, "V2 · Overlay"), track("a1", "audio", 0, "A1 · Clip sound")], instances };
}
const frames = (value) => ({ value, unit: "frames" });
const reply = (commands, words = "Here is the edit.") => JSON.stringify({ reply: words, commands });

/** One turn through the real proposal path; `answers` are the model's replies in order (there is never a second call). */
function turn(sequence, answers, { lane = "planner", changedAfterRead = 0 } = {}) {
  const expected = "b".repeat(64), state = { calls: [], finishes: [], executions: [], reads: 0 };
  const reading = () => ({ editor: { revision: 3, cursor: "entry", exports: [], history: [], requests: [] }, sequence, expected, sources: [], plan: pure.planEditSequence(sequence) });
  const deps = {
    read: async () => { state.reads += 1; const value = reading(); return changedAfterRead && state.reads > changedAfterRead ? { ...value, expected: "c".repeat(64) } : value; },
    contextTokens: async () => 16_384, countTokens: async () => 1000, selectModel: async () => lane === "planner" ? PLANNER : null,
    brain: async (messages, options) => { state.calls.push({ messages, options }); return answers[Math.min(state.calls.length - 1, answers.length - 1)]; },
    pass: (_input, { brain }) => ({ id: "pass", chat: brain, finish: (value) => state.finishes.push(value) }),
    execute: async (...args) => { state.executions.push(args); throw new Error("a proposal reached the edit owner"); },
  };
  return { state, deps };
}
const ask = (text, editorContext) => ({ projectId: "project", requestId: "edit-request", userMessageId: "artist", messageId: "proposal", text, ...(editorContext ? { editorContext } : {}) });

/* ------------------------------------------------------------------ e-11: the gaps the request asked to close */
const WINTER = [360, 360, 360, 360];
const TRIMS = [2, 3, 4].flatMap((n) => ["picture", "sound"].map((kind) => ({ kind: "update", instanceId: `${kind}${n}`, patch: { sourceOut: frames(240) } })));
const CLOSED = [...TRIMS, ...["picture", "sound"].flatMap((kind) => [{ kind: "move", instanceId: `${kind}3`, start: frames(600) }, { kind: "move", instanceId: `${kind}4`, start: frames(840) }])];
const SHORTEN = "Shorten each winter shot to ten seconds and close up the gaps.";
const winterCut = () => cut(WINTER, { labels: ["Autumn Maple Crossing", "Winter Cabin Return", "Winter Cabin Return", "Winter Cabin Return"] });

test("e-11 on the 35B lane: trims that leave the gaps the request asked to close are refused precisely, with one call and the nearest valid edit", async () => {
  const { state, deps } = turn(winterCut(), [reply(TRIMS), reply(CLOSED)]);
  const result = await api.proposeDirectorEditSequence(ask(SHORTEN), deps);
  assert.equal(state.calls.length, 1, "one proposal call: no repair");
  assert.equal(state.calls[0].options.role, "planner");
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /^I did not offer the edit I drafted, because it does not do what you asked\. “close up the gaps”: it leaves 2 gaps: 120 frames on V1 · Picture and A1 · Clip sound at 25\.000–30\.000 s \(output frames 600–720\), between Shot 2 and Shot 3; 120 frames on V1 · Picture and A1 · Clip sound at 40\.000–45\.000 s/);
  assert.match(result.text, /The nearest valid edit, which I did not offer: Change Shot 2 · Winter Cabin Return on V1 · Picture at 15\.000 s: Source Out 240 native frames\..*\(and 3 more operations\) Ask again naming what you want, or make the change in the Editor\. No edit proposal was created and no change was saved\.$/s);
  assert.match(result.reading.validation[0], /^request-incomplete: “close up the gaps”/);
  assert.equal(state.finishes.at(-1).status, "thin");
  assert.equal(api.directorEditSequenceEvidence(result), "The 35B planner proposed sequence commands that leave out what the request names; not offered (request incomplete); no edit applied.");
  assert.equal(state.executions.length, 0, "a proposal, never a write");
});

test("e-11: the proposal that closes the gaps is offered; with the routing off (the 5090 and generic profiles) the same one call", async () => {
  for (const lane of ["planner", "off"]) {
    const done = turn(winterCut(), [reply(CLOSED)], { lane });
    const offered = await api.proposeDirectorEditSequence(ask(SHORTEN), done.deps);
    assert.equal(offered.editSequenceReview.after.frames, 1080, lane);
    const left = turn(winterCut(), [reply(TRIMS), reply(CLOSED)], { lane });
    const refused = await api.proposeDirectorEditSequence(ask(SHORTEN), left.deps);
    assert.equal(refused.editSequenceReview, null, lane);
    assert.deepEqual([done.state.calls.length, left.state.calls.length], [1, 1], `${lane}: exactly the calls C2E made`);
    assert.equal(left.state.calls[0].options.role, lane === "planner" ? "planner" : "chat");
  }
});

/* ------------------------------------------------------------------ e-08: the Shots the request named */
const TRACK_GAIN = [{ kind: "track-settings", trackId: "a1", patch: { gain: 0.6 } }];
const WINTER_GAINS = [4, 5, 6].map((n) => ({ kind: "update", instanceId: `sound${n}`, patch: { gain: 0.6 } }));
const LOWER = "Lower the clip sound to 60% across all the winter shots.";

test("e-08: a whole-track change for a request about particular Shots is refused; the per-Shot proposal is offered", async () => {
  const { state, deps } = turn(cut([120, 120, 120, 120, 120, 120]), [reply(TRACK_GAIN)]);
  const refused = await api.proposeDirectorEditSequence(ask(LOWER), deps);
  assert.equal(state.calls.length, 1);
  assert.equal(refused.editSequenceReview, null);
  assert.match(refused.text, /“Lower the clip sound to 60% across all the winter shots”: it changes the whole A1 · Clip sound track \(gain\), so all 6 clips on it change, not only all the winter shots\./);
  const right = turn(cut([120, 120, 120, 120, 120, 120]), [reply(WINTER_GAINS)]);
  assert.deepEqual((await api.proposeDirectorEditSequence(ask(LOWER), right.deps)).editSequenceReview.commands, WINTER_GAINS.map((row) => ({ ...row })));
});

test("a request about the whole track, or every Shot, may change the track: no false refusal", async () => {
  for (const [text, commands] of [["Mute the clip sound track.", [{ kind: "track-settings", trackId: "a1", patch: { muted: true } }]],
    ["Lower the clip sound on every shot to 60%.", TRACK_GAIN], ["Mute the overlay track V2.", [{ kind: "track-settings", trackId: "v2", patch: { muted: true } }]]]) {
    const { state, deps } = turn(cut([120, 120, 120]), [reply(commands)]);
    const result = await api.proposeDirectorEditSequence(ask(text), deps);
    assert.ok(result.editSequenceReview, `${text}: ${result.text}`);
    assert.equal(state.calls.length, 1, `${text}: one model call`);
  }
});

/* ------------------------------------------------------------------ e-04: what it changes that was not asked is said */
const HOLD_OFF = "Take the three-frame hold off the end of shot 2's picture.";

test("e-04: the hold comes off as asked and the review says the gap it opens, inside the hash the confirmation binds", async () => {
  const { state, deps } = turn(cut([105, 105, 105], { holds: { 2: 3 } }), [reply([{ kind: "update", instanceId: "picture2", patch: { hold: frames(0) } }])]);
  const result = await api.proposeDirectorEditSequence(ask(HOLD_OFF), deps);
  assert.equal(state.calls.length, 1, "nothing asked is missing: no repair");
  const shown = result.editSequenceReview;
  assert.deepEqual(shown.consequences, ["It leaves a gap: 3 frames on V1 · Picture at 8.750–8.875 s (output frames 210–213), between Shot 2 and Shot 3; nothing after it moves to close it."]);
  assert.match(result.text, /^Proposed edit: 13\.250 → 13\.250 seconds, 1 operations\. It leaves a gap: 3 frames on V1 · Picture at 8\.750–8\.875 s .* Review the exact changes below, then confirm to apply this version\. No edit has been saved\.$/);
  const binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 };
  const row = (review) => [{ id: shown.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: review } }];
  assert.ok(api.directorEditSequenceReviewFromMessages(row(shown), binding), "the review reads back exactly");
  assert.equal(api.directorEditSequenceReviewFromMessages(row({ ...shown, consequences: [] }), binding), null, "a review that dropped what it said is not the reviewed one");
  const { consequences: _said, ...unsaid } = shown;
  assert.equal(api.directorEditSequenceReviewFromMessages(row(unsaid), binding), null);
});

test("exact-review confirmation is unchanged: the artist's recorded words apply exactly the reviewed commands once, the said gap included", async () => {
  const { deps } = turn(cut([105, 105, 105], { holds: { 2: 3 } }), [reply([{ kind: "update", instanceId: "picture2", patch: { hold: frames(0) } }])]);
  const shown = (await api.proposeDirectorEditSequence(ask(HOLD_OFF), deps)).editSequenceReview;
  const binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 }, writes = [];
  const proposed = shown.commands.reduce(pure.applyEditSequenceCommand, shown.sequence);
  const confirm = (text) => api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "confirm", userMessageId: "yes",
    command: { kind: "apply-edit-sequence-review", reviewMessageId: shown.messageId, sourceSha256: shown.sourceSha256 } },
  { messages: async () => [{ id: shown.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: shown } }, { id: "yes", role: "user", text }],
    request: () => ({ input: { requestId: "confirm", text, editSequenceReview: binding } }),
    execute: async (_projectId, payload) => { writes.push(payload); return { sequence: proposed, replayed: false, editor: { requests: [{ id: payload.requestId, entryId: "applied" }] } }; } });
  await assert.rejects(confirm("Maybe, but close the gap"));
  assert.equal(writes.length, 0, "no confirmation, no write");
  await confirm("Yes, apply this edit.");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].commands, shown.commands);
});

/* ------------------------------------------------------------------ the review's probes (review-e3-20261126), on one synthetic cut */
const PROBE = () => cut(new Array(12).fill(120), { labels: LABELS, handle: 24 });
const out = (n, kind, less) => ({ kind: "update", instanceId: `${kind}${n}`, patch: { sourceOut: frames(144 - less) } });
const inn = (n, kind, more) => ({ kind: "update", instanceId: `${kind}${n}`, patch: { sourceIn: frames(24 + more) } });
const fade = (n, kind, edge, value) => ({ kind: "update", instanceId: `${kind}${n}`, patch: { [edge]: frames(value) } });
const both = (make) => [make("picture"), make("sound")];
const move = (n, kind, start) => ({ kind: "move", instanceId: `${kind}${n}`, start: frames(start) });
const later = (from, by) => [...Array(12 - from + 1).keys()].map((i) => from + i).flatMap((n) => both((kind) => move(n, kind, (n - 1) * 120 - by)));

const CORRECT = [
  ["F1", "Trim the last second off shot 5, but don't ripple anything after it.", both((k) => out(5, k, 24))],
  ["F2", "Trim one second off the end of shot 5, but don't close the gap.", both((k) => out(5, k, 24))],
  ["F3", "Leave the fades as they are and trim the first second off shot 7.", both((k) => inn(7, k, 24))],
  ["F4", "Before the fade at the end, trim the last second off shot 11.", both((k) => out(11, k, 24))],
  ["F5", "Lower the opacity of shot 12's picture to 50%.", [{ kind: "update", instanceId: "picture12", patch: { opacity: 0.5 } }]],
  ["F6", "Mute the overlay track V2.", [{ kind: "track-settings", trackId: "v2", patch: { muted: true } }]],
  ["F7", "Dissolve from shot 8 into shot 9 over four frames.", [{ kind: "set-overlap", instanceId: "picture9", duration: frames(4) }]],
  ["F7b", "Crossfade shot 3 into shot 4 over four frames.", [{ kind: "set-overlap", instanceId: "picture4", duration: frames(4) }]],
  ["F8", "Fade shot 5 in over one second, the same as shot 4.", both((k) => fade(5, k, "fadeIn", 24))],
  ["F9", "Lower shot 12's sound to match shot 11.", [{ kind: "update", instanceId: "sound12", patch: { gain: 0.5 } }]],
  ["F10", "Trim shot 2 to 3 and a half seconds.", both((k) => out(2, k, 36))],
  ["F11", "Fade out shot 12 over its last two seconds; this is the ending.", both((k) => fade(12, k, "fadeOut", 48)), "picture7"],
  ["F12", "Trim the first second off shot 10, before the camera move starts.", both((k) => inn(10, k, 24))],
  ["F13", "Trim the first second off shot 7 and hold everything else where it is.", both((k) => inn(7, k, 24))],
  ["F14", "Shorten the dissolve on shot 9 to four frames.", [{ kind: "set-overlap", instanceId: "picture9", duration: frames(4) }]],
  ["F15", "Lengthen the fade-out on shot 12 to two seconds.", both((k) => fade(12, k, "fadeOut", 48))],
  ["F16", "Trim the first second off the bench insert, shot 6.", both((k) => inn(6, k, 24))],
  ["F17", "Fade out the Welcome shot over two seconds.", [fade(12, "picture", "fadeOut", 48)]],
  ["F18", "Fade out both of the last two shots over a second.", [fade(11, "picture", "fadeOut", 24), fade(12, "picture", "fadeOut", 24)]],
  ["F19", "Trim the last second off shot 5.", both((k) => out(5, k, 24))],
  ["C1", "Trim the first second off shot 7 and fade it in over half a second.", [...both((k) => inn(7, k, 24)), fade(7, "picture", "fadeIn", 12)]],
  ["C2", "Fade shot 5's picture out over a second and its sound over two.", [fade(5, "picture", "fadeOut", 24), fade(5, "sound", "fadeOut", 48)]],
  ["C3", "Trim the last second off shot 5's picture and the last two seconds off its sound.", [out(5, "picture", 24), out(5, "sound", 48)]],
  ["C4", "Fade the last shot out over two seconds, picture and sound.", both((k) => fade(12, k, "fadeOut", 48))],
  ["C5", "Delete shot 6 from the cut and close the gap.", both((k) => ({ kind: "delete", instanceId: `${k}6`, ripple: true }))],
  ["X1", "Make the fade at the end of the film longer, two seconds.", both((k) => fade(12, k, "fadeOut", 48))],
  ["X5", "Split the clip at the playhead.", both((k) => ({ kind: "split", instanceId: `${k}6`, at: frames(660) }))],
  /* round 2 (ROUND2.md) */
  ["A1c", "Keep shot 10 the same length but fade it out over two seconds.", both((k) => fade(10, k, "fadeOut", 48))],
  ["A2b", "Fade out shots 3 to 5 except shot 4 over one second.", [fade(3, "picture", "fadeOut", 24), fade(5, "picture", "fadeOut", 24)]],
  ["A2c", "Crossfade shots 3 and 4 over four frames.", [{ kind: "set-overlap", instanceId: "picture4", duration: frames(4) }]],
  ["A3+", "Shot 12 is too loud. Turn it down by half.", [{ kind: "update", instanceId: "sound12", patch: { gain: 0.5 } }]],
  ["A4+", "Fade out the meadow shot over two seconds.", [fade(7, "picture", "fadeOut", 48)]],
  ["A4b", "Lower the clip sound of the summer passage shots to 60%.", [3, 4].map((n) => ({ kind: "update", instanceId: `sound${n}`, patch: { gain: 0.6 } }))],
  ["A4c", "Lower the clip sound of the summer shots to 60%.", [3, 4].map((n) => ({ kind: "update", instanceId: `sound${n}`, patch: { gain: 0.6 } }))],
];
const INCOMPLETE = [
  ["M1", "Lower the clip sound on A1 to 60% across all the winter shots.", TRACK_GAIN, "Lower the clip sound on A1 to 60% across all the winter shots"],
  ["M2", "Lower the winter shots on the clip sound track to 60%.", TRACK_GAIN, "Lower the winter shots on the clip sound track to 60%"],
  ["M3", "Delete shot 6 from the cut and remove the gap.", both((k) => ({ kind: "delete", instanceId: `${k}6`, ripple: false })), "remove the gap"],
  ["M4", "Shorten each winter shot to three seconds and keep them back to back with nothing between them.", [8, 9, 10].flatMap((n) => both((k) => out(n, k, 48))), "keep them back to back with nothing between them"],
  ["M5", "Trim the last second off shot 5 and its sound.", [out(5, "picture", 24)], "Trim the last second off shot 5 and its sound"],
  ["M6", "Fade in every shot over half a second.", [fade(1, "picture", "fadeIn", 12)], "Fade in every shot over half a second"],
  ["M7", "Shorten each winter shot to three seconds and close up the gaps.", [...both((k) => out(8, k, 48)), ...later(9, 48)], "Shorten each winter shot to three seconds"],
  ["M8", "Trim the last second off shot 3 and fade out shot 4 over one second.", [fade(3, "picture", "fadeOut", 24), ...both((k) => out(4, k, 24))], "Trim the last second off shot 3"],
  ["M9", "Fade out the last shot over its final two seconds.", [fade(11, "picture", "fadeOut", 48)], "Fade out the last shot over its final two seconds"],
  ["M10", "Trim the last second off shot 5 and close the space after it.", both((k) => out(5, k, 24)), "close the space after it"],
  ["M11", "Trim the last second off shot 5 and fade it out over half a second.", [...both((k) => out(5, k, 24)), fade(6, "picture", "fadeOut", 12)], "fade it out over half a second"],
  ["M12", "Bring the running time down by trimming a second off the end of shot 5.", both((k) => out(5, k, 24)), "Bring the running time down by trimming a second off the end of shot 5"],
  ["X2", "Fade out the Welcome shot over two seconds.", both((k) => fade(11, k, "fadeOut", 48)), "Fade out the Welcome shot over two seconds"],
  ["X4", "Fade out the shot after shot 5 over one second.", [fade(5, "picture", "fadeOut", 24)], "Fade out the shot after shot 5 over one second"],
  ["X6", "Mute shot 2's own sound in the cut.", [{ kind: "update", instanceId: "picture2", patch: { opacity: 0 } }], "Mute shot 2's own sound in the cut"],
  /* round 2 (ROUND2.md) */
  ["A1", "Fade shot 4 out over a second but don't trim it.", both((k) => ({ kind: "update", instanceId: `${k}4`, patch: { fadeOut: frames(24), sourceOut: frames(120) } })), "don't trim it"],
  ["A1b", "Fade shot 4 out over a second but leave its length alone.", both((k) => ({ kind: "update", instanceId: `${k}4`, patch: { fadeOut: frames(24), sourceOut: frames(120) } })), "leave its length alone"],
  ["A2", "Fade in shot 2 over a second and fade out shot 5 over a second.", [{ kind: "update", instanceId: "picture2", patch: { fadeIn: frames(24), fadeOut: frames(24) } }], "fade out shot 5 over a second"],
  ["A3", "Shot 12 is too loud. Turn it down by half.", [{ kind: "update", instanceId: "sound11", patch: { gain: 0.5 } }], "Turn it down by half"],
  ["A3b", "Take shot 6, move it to the end and fade it out.", [...both((k) => move(5, k, 1440)), fade(5, "picture", "fadeOut", 24)], "move it to the end"],
  ["A3c", "Trim the first second off shot 7. Then fade it in over half a second.", [...both((k) => inn(7, k, 24)), fade(8, "picture", "fadeIn", 12)], "fade it in over half a second"],
  ["A4", "Fade out the meadow shot over two seconds.", [fade(10, "picture", "fadeOut", 48)], "Fade out the meadow shot over two seconds"],
  ["A6", "Trim the last second off shot 5 without leaving a gap.", both((k) => out(5, k, 24)), "Trim the last second off shot 5"],
  ["A6b", "Fade the last shot out over two seconds - picture and sound.", [fade(12, "picture", "fadeOut", 48)], "Fade the last shot out over two seconds"],
  ["A6c", "Trim the first second off the bench insert, shot 6.", both((k) => inn(5, k, 24)), "Trim the first second off the bench insert"],
];
const probeContext = (id) => ({ version: 1, sequenceId: "seq", revision: 3, entryId: "entry", expected: "b".repeat(64), frame: 720, selectedInstanceId: id, sourceSelection: null });

test("the review's correct proposals (rounds 1 and 2) are all offered, with one model call each (precision first: no false refusal)", async () => {
  for (const [id, text, commands, selected] of CORRECT) {
    const { state, deps } = turn(PROBE(), [reply(commands)]);
    const result = await api.proposeDirectorEditSequence(ask(text, selected ? probeContext(selected) : undefined), deps);
    assert.ok(result.editSequenceReview, `${id} "${text}" was not offered: ${result.text}`);
    assert.equal(state.calls.length, 1, `${id}: no repair`);
  }
});

test("the review's incomplete proposals (rounds 1 and 2) are not offered, each refused with the artist's own clause and one call", async () => {
  for (const [id, text, commands, clause] of INCOMPLETE) {
    const { state, deps } = turn(PROBE(), [reply(commands)]);
    const result = await api.proposeDirectorEditSequence(ask(text), deps);
    assert.equal(result.editSequenceReview, null, `${id} "${text}" was offered`);
    assert.ok(result.text.includes(`“${clause}”`), `${id}: the refusal quotes "${clause}": ${result.text}`);
    assert.equal(state.calls.length, 1, `${id}: no repair`);
  }
});

/* ------------------------------------------------------------------ exclusions: property-scoped, on the first proposal */
test("an excluded property changed is refused on the first proposal; the same words protect only that property (D3)", async () => {
  const trim = both((k) => out(5, k, 24));
  const ripple = turn(PROBE(), [reply([...trim, ...later(6, 24)])]);
  const first = await api.proposeDirectorEditSequence(ask("Trim the last second off shot 5, but don't ripple anything after it."), ripple.deps);
  assert.equal(first.editSequenceReview, null);
  assert.match(first.text, /“don't ripple anything after it”: 14 clips \(Shot 6, Shot 7, Shot 8, Shot 9, Shot 10 and Shot 11\) are moved in this proposal\./);
  assert.equal(ripple.state.calls.length, 1);
  const keep = turn(PROBE(), [reply([...both((k) => fade(10, k, "fadeOut", 48)), ...both((k) => out(10, k, 24))])]);
  const kept = await api.proposeDirectorEditSequence(ask("Keep shot 10 the same length but fade it out over two seconds."), keep.deps);
  assert.match(kept.text, /“Keep shot 10 the same length”: 2 clips \(Shot 10\) are shortened in this proposal\./, "a length change breaks it");
  const fadeOnly = turn(PROBE(), [reply(both((k) => fade(10, k, "fadeOut", 48)))]);
  assert.ok((await api.proposeDirectorEditSequence(ask("Keep shot 10 the same length but fade it out over two seconds."), fadeOnly.deps)).editSequenceReview, "the fade it asks for does not");
  const reading = request.directorEditRequestReading("Fade shot 4 out over a second but don't trim it.", PROBE());
  assert.deepEqual(reading.exclusions.map((row) => [row.text, row.kinds, row.shots]), [["don't trim it", ["shorter"], [4]]]);
});

test("context, negation and references ask for nothing: such proposals are offered as they are", async () => {
  for (const [text, commands, selected] of [["Leave the fades as they are and trim the first second off shot 7.", both((k) => inn(7, k, 24))],
    ["Fade out shot 12 over its last two seconds; this is the ending.", both((k) => fade(12, k, "fadeOut", 48)), "picture7"],
    ["Trim the last second off shot 5; don't lower the sound.", both((k) => out(5, k, 24))]]) {
    const { state, deps } = turn(PROBE(), [reply(commands)]);
    const result = await api.proposeDirectorEditSequence(ask(text, selected ? probeContext(selected) : undefined), deps);
    assert.ok(result.editSequenceReview, text);
    assert.equal(state.calls.length, 1);
  }
});

/* ------------------------------------------------------------------ every change is said (D2) */
test("every change the request does not cover is said with the review, inside its hash: another Shot's level, opacity or fade, a whole-track mute", async () => {
  const fade12 = both((k) => fade(12, k, "fadeOut", 48));
  for (const [extra, line] of [
    [[{ kind: "update", instanceId: "sound5", patch: { gain: 0.5 } }], "It also changes: the sound level of Shot 5 on A1 · Clip sound."],
    [[{ kind: "update", instanceId: "picture5", patch: { opacity: 0.5 } }], "It also changes: the picture opacity or placement of Shot 5 on V1 · Picture."],
    [both((k) => fade(3, k, "fadeIn", 24)), "It also changes: the fade of Shot 3 on V1 · Picture and A1 · Clip sound."],
    [[{ kind: "track-settings", trackId: "a1", patch: { muted: true } }], "It also changes: the whole A1 · Clip sound track (muted true)."],
  ]) {
    const { deps } = turn(PROBE(), [reply([...fade12, ...extra])]);
    const result = await api.proposeDirectorEditSequence(ask("Fade out shot 12 over two seconds."), deps);
    const shown = result.editSequenceReview;
    assert.ok(shown.consequences.includes(line), `${line} in ${JSON.stringify(shown.consequences)}`);
    assert.ok(result.text.includes(line), "said in the reply");
    const binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 };
    const row = (review) => [{ id: shown.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: review } }];
    assert.equal(api.directorEditSequenceReviewFromMessages(row({ ...shown, consequences: shown.consequences.filter((item) => item !== line) }), binding), null, "bound into the hash");
  }
  const plain = turn(PROBE(), [reply(fade12)]);
  assert.equal((await api.proposeDirectorEditSequence(ask("Fade out shot 12 over two seconds."), plain.deps)).editSequenceReview.consequences, undefined, "nothing else changed, nothing else said");
});

/* ------------------------------------------------------------------ consequences: true lines only */
test("out-of-step lines come only from the side that changed, and never for a difference the request asked for", async () => {
  const consequencesOf = async (text, commands) => (await api.proposeDirectorEditSequence(ask(text), turn(PROBE(), [reply(commands)]).deps)).editSequenceReview.consequences ?? [];
  const c1 = await consequencesOf(CORRECT.find(([id]) => id === "C1")[1], CORRECT.find(([id]) => id === "C1")[2]);
  assert.ok(c1.includes("The sound of Shot 7 on A1 · Clip sound is not faded in with its picture."), JSON.stringify(c1));
  assert.ok(!c1.some((line) => /The picture of Shot 7/.test(line)), `no line from the unfaded side: ${JSON.stringify(c1)}`);
  for (const id of ["C2", "C3"]) {
    const [, text, commands] = CORRECT.find(([key]) => key === id);
    const lines = await consequencesOf(text, commands);
    assert.ok(!lines.some((line) => /is not (?:faded|trimmed|lengthened)/.test(line)), `${id}: both were changed as asked: ${JSON.stringify(lines)}`);
  }
  const picture = await consequencesOf("Fade shot 5's picture out over one second.", [fade(5, "picture", "fadeOut", 24)]);
  assert.ok(!picture.some((line) => /not faded/.test(line)), "the request set the picture apart");
  const unnamed = await consequencesOf("Fade in from black over the first second of the film.", [fade(1, "picture", "fadeIn", 24)]);
  assert.deepEqual(unnamed, ["The sound of Shot 1 on A1 · Clip sound is not faded in with its picture."]);
});

/* ------------------------------------------------------------------ the named effects of the recorded omissions */
test("every named Shot: the selected clip's neighbour changed instead of it, or a named Shot left alone, is not offered", async () => {
  const sequence = cut([120, 120, 120]);
  const context = { version: 1, sequenceId: "seq", revision: 3, entryId: "entry", expected: "b".repeat(64), frame: 120, selectedInstanceId: "picture2", sourceSelection: null };
  const right = turn(sequence, [reply([{ kind: "update", instanceId: "sound2", patch: { gain: 0.5 } }])]);
  assert.ok((await api.proposeDirectorEditSequence(ask("Lower this clip's sound by half.", context), right.deps)).editSequenceReview, "the selected Shot's own sound");
  const wrong = turn(sequence, [reply([{ kind: "update", instanceId: "sound3", patch: { gain: 0.5 } }])]);
  const result = await api.proposeDirectorEditSequence(ask("Turn this down to half volume.", context), wrong.deps);
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /“Turn this down to half volume”: Shot 2 is not changed in level\./);
  const numbered = turn(sequence, [reply([{ kind: "update", instanceId: "sound1", patch: { gain: 0 } }])]);
  assert.match((await api.proposeDirectorEditSequence(ask("Turn shot 2's clip sound down to half."), numbered.deps)).text, /“Turn shot 2's clip sound down to half”: Shot 2 is not changed in level\./);
});

test("a proposal that changes nothing is never an edit, and a cut asked to be shorter that is not is not offered", async () => {
  const sequence = cut([120, 120, 120]);
  const noop = turn(sequence, [reply([{ kind: "move", instanceId: "picture2", start: frames(120) }, { kind: "move", instanceId: "sound2", start: frames(120) }])]);
  const result = await api.proposeDirectorEditSequence(ask("In the edit, shot 2 ended up out of order. How do I get it back?"), noop.deps);
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /It changes nothing in the sequence\./);
  assert.equal(noop.state.calls.length, 1, "no repair: a no-op is not a missed request");
  const longer = turn(sequence, [reply([2, 3].map((n) => ({ kind: "update", instanceId: `picture${n}`, patch: { sourceOut: frames(96) } })))]);
  assert.match((await api.proposeDirectorEditSequence(ask("Make the cut about two seconds shorter by trimming one second off the end of shots 2 and 3."), longer.deps)).text,
    /“Make the cut about two seconds shorter by trimming one second off the end of shots 2 and 3”: the cut stays 15\.000 seconds \(it was 15\.000\)\./);
});

test("the proposals that were right stay offered with one model call and no repair", async () => {
  const cases = [
    ["Mute shot 2's own sound in the cut.", [{ kind: "update", instanceId: "sound2", patch: { gain: 0 } }]],
    ["Delete shot 2 from the cut and close the gap.", [{ kind: "delete", instanceId: "picture2", ripple: true }, { kind: "delete", instanceId: "sound2", ripple: true }]],
    ["Hold the last frame of shot 3 for two more seconds.", [{ kind: "update", instanceId: "picture3", patch: { hold: frames(48) } }]],
    ["Split shot 2 at its midpoint.", [{ kind: "split", instanceId: "picture2", at: frames(180) }, { kind: "split", instanceId: "sound2", at: frames(180) }]],
    ["Trim the first second off shot 1 in the cut.", [{ kind: "update", instanceId: "picture1", patch: { sourceIn: frames(24) } }, { kind: "update", instanceId: "sound1", patch: { sourceIn: frames(24) } }]],
    ["Move shot 1 so it plays after shot 3.", [{ kind: "move", instanceId: "picture1", start: frames(360) }, { kind: "move", instanceId: "sound1", start: frames(360) }]],
    ["Fade the very last shot out over its final two seconds - picture and sound.", [{ kind: "update", instanceId: "picture3", patch: { fadeOut: frames(48) } }, { kind: "update", instanceId: "sound3", patch: { fadeOut: frames(48) } }]],
  ];
  for (const [text, commands] of cases) {
    const { state, deps } = turn(cut([120, 120, 120]), [reply(commands)]);
    const result = await api.proposeDirectorEditSequence(ask(text), deps);
    assert.ok(result.editSequenceReview, `${text}: ${result.text}`);
    assert.equal(state.calls.length, 1, `${text}: no repair`);
  }
});

/* ------------------------------------------------------------------ the bound, eligibility, the stale check */
test("stale refusal: a sequence that changed while the proposal was written is refused, complete or not", async () => {
  for (const answer of [CLOSED, TRIMS]) {
    const { state, deps } = turn(winterCut(), [reply(answer)], { changedAfterRead: 1 });
    await assert.rejects(api.proposeDirectorEditSequence(ask(SHORTEN), deps), /The sequence changed while the proposal was being prepared/);
    assert.equal(state.calls.length, 1);
    assert.equal(state.finishes.at(-1).status, "failed");
  }
});

/* ------------------------------------------------------------------ the reading */
test("one vocabulary: the routing words are exactly the Editor's, and clauses are read for what they ask of what", () => {
  assert.equal(request.EDIT_OPERATION_PATTERN.source, "\\b(?:trim|split|splice|ripple|fade|dissolve|crossfade|overlay|layer|mute|unmute|lower|raise|insert|delete|remove|place|put|move|change|hold|shorten|lengthen|reposition|quieter|louder|reverse|retime|speed|slower|faster|title|caption|subtitle|rotate|stabilize)\\b");
  assert.equal(request.EDIT_TOPIC_PATTERN.source, "\\b(?:edit(?:ing|or)?|sequence|timeline|track|overlay|layer|transition|volume|gain|opacity|ambient|ambience|soundtrack|narration|audio|solo|playhead|second half|first half)\\b");
  const seq = PROBE(), read = (text, selection = null) => request.directorEditRequestReading(text, seq, selection);
  const one = read("Shorten each winter shot to three seconds and close up the gaps.");
  assert.deepEqual(one.clauses.map((clause) => [clause.text, clause.effects, clause.target.kind === "shots" ? clause.target.shots : clause.target.kind]),
    [["Shorten each winter shot to three seconds", ["shorter"], [8, 9, 10]], ["close up the gaps", ["close-gaps"], "none"]]);
  assert.deepEqual(read("Trim shot 2 to 3 and a half seconds.").clauses[0].target.shots, [2], "a duration is not a Shot range");
  assert.deepEqual(read("Make the cut about five seconds shorter by trimming one second off the end of each of shots 8 to 11.").clauses[0].target.shots, [8, 9, 10, 11]);
  assert.deepEqual(read("Move shot 5 so it plays after shot 8.").clauses[0].target.shots, [5], "where it goes is not what is edited");
  assert.deepEqual(read("Trim the last second off shot 5, but don't ripple anything after it.").exclusions.map((row) => [row.text, row.kinds, row.shots]), [["don't ripple anything after it", ["move"], null]]);
  assert.deepEqual(read("Keep shot 10 the same length but fade it out over two seconds.").exclusions.map((row) => [row.kinds, row.shots]), [[["shorter", "longer"], [10]]], "property-scoped");
  assert.deepEqual(read("Keep shot 10 the same length but fade it out over two seconds.").clauses.map((clause) => [clause.effects, clause.target.shots]), [[["fade"], [10]]]);
  assert.deepEqual(read("Crossfade shots 3 and 4 over four frames.").clauses[0].target, { kind: "join", shots: [3, 4] }, "one join, not two fades");
  assert.deepEqual(read("Fade out shots 3 to 5 except shot 4 over one second.").clauses[0].target.shots, [3, 5]);
  assert.deepEqual(read("Shot 12 is too loud. Turn it down by half.").clauses[0].target.shots, [12], "it across sentences");
  assert.deepEqual(read("Take shot 6, move it to the end and fade it out.").clauses.map((clause) => clause.target.shots), [[6], [6]]);
  assert.deepEqual(read("Fade out the meadow shot over two seconds.").clauses[0].target, { kind: "among", allowed: [5, 7], required: [], words: "the meadow shot" });
  assert.deepEqual(read("Lower the clip sound of the summer shots to 60%.").clauses[0].target, { kind: "among", allowed: [2, 3, 4], required: [3, 4], words: "the summer shots" });
  assert.deepEqual(read("Leave the fades as they are and trim the first second off shot 7.").clauses.map((clause) => clause.effects), [["shorter"]]);
  assert.deepEqual(read("Shorten the dissolve on shot 9 to four frames.").clauses[0].effects, ["fade"], "the transition, not the clip");
  assert.deepEqual(read("Make the fade at the end of the film longer, two seconds.").clauses.map((clause) => [clause.effects, clause.cut]), [[["fade"], null]]);
  assert.deepEqual(read("Lower the opacity of shot 12's picture to 50%.").clauses[0].effects, ["opacity"]);
  assert.deepEqual(read("Fade out the Welcome shot over two seconds.").clauses[0].target.shots, [12]);
  assert.deepEqual(read("Fade out the shot after shot 5 over one second.").clauses[0].target.shots, [6]);
  assert.equal(read("Fade out shot 12 over its last two seconds; this is the ending.", { selectedInstanceId: "picture7" }).clauses.length, 1);
  assert.equal(read("Trim the last second off shot 5 and its sound.").clauses[0].media, "both");
  assert.equal(read("Move shot 3's picture to V2 and lower its sound.").clauses[0].media, "picture", "two different edits, not one on both");
});
