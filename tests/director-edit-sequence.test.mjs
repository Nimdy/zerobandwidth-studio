import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { validate: validateSchema } = createRequire(import.meta.url)("next/dist/compiled/schema-utils3");

const api = await import("@/lib/director/edit-sequence-conversation");
const pure = await import("@/lib/projects/edit-sequence");
const source = (id, shotId) => ({ id, shotId, kind: "video", label: `Shot ${shotId}`, hasAudio: true,
  ref: { filename: `${id}.mp4`, subfolder: "video", type: "output" }, clipRunId: `${id}-run`, sha256: "a".repeat(64),
  byteLength: 100, frameCount: 240, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order) => ({ id, kind, order, label: id, muted: false, solo: false, locked: false, gain: 1 });
const instance = (patch = {}) => ({ id: "picture", sourceId: "source1", trackId: "v1", startFrame: 0, inFrame: 0, outFrame: 144,
  holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const sequence = () => ({ version: 1, id: "seq", name: "Tide alternate", fps: 24, width: 1920, height: 1080,
  sources: [source("source1", "1"), source("source2", "2")], tracks: [track("v1", "video", 0), track("v2", "video", 1), track("a1", "audio", 0)],
  instances: [instance(), instance({ id: "ambience", trackId: "a1", gain: 0.5 })] });
const reading = () => ({ editor: null, sequence: sequence(), expected: "b".repeat(64), sources: [], plan: pure.planEditSequence(sequence()) });
const commands = () => [
  { kind: "insert", instance: instance({ id: "overlay", sourceId: "source2", trackId: "v2", startFrame: 24, inFrame: 120, outFrame: 192, fadeInFrames: 24, fadeOutFrames: 24 }) },
  { kind: "update", instanceId: "ambience", patch: { gain: 0.2 } },
];
const time = (value, unit = "frames") => ({ value, unit });
const drafts = () => [
  { kind: "insert", sourceId: "source2", trackId: "v2", start: time(1, "seconds"), sourceIn: time(120), duration: time(3, "seconds"), fadeIn: time(1, "seconds"), fadeOut: time(1, "seconds") },
  { kind: "update", instanceId: "ambience", patch: { gain: 0.2 } },
];
const input = () => ({ projectId: "project", requestId: "proposal-request", userMessageId: "artist-request", messageId: "proposal-message",
  text: "Put the second half of Shot 2 on V2 over Shot 1 for three seconds, fade it in and out over a second, and lower the ambient audio to 0.2." });
function fixture(overrides = {}) {
  const state = { reading: reading(), calls: [], finishes: [], executions: [], reply: { reply: "I propose the overlay and quieter ambience.", commands: drafts() } };
  const deps = {
    read: async () => state.reading, contextTokens: async () => 4096, countTokens: async () => 1000,
    brain: async (messages, options) => { state.calls.push({ messages, options }); return JSON.stringify(state.reply); },
    pass: (_input, { brain }) => ({ id: "existing-director-pass", chat: brain, finish: value => state.finishes.push(value) }),
    ...overrides,
  };
  return { state, deps };
}
function review() { return api.createDirectorEditSequenceReview({ ...input(), reading: reading(), commands: commands() }); }
function consent(shown, text = "Yes, apply those edits.") {
  const binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 };
  const user = { id: "confirmation-message", role: "user", text };
  const rows = [{ id: shown.messageId, role: "assistant", text: "Proposed edit.", conversation: { editSequenceReview: shown } }, user];
  const request = { input: { requestId: "confirmation-request", text, editSequenceReview: binding } };
  return { binding, rows, request, user, command: api.typedDirectorEditSequenceCommand(text, binding) };
}

test("varied ordinary editing language reaches one existing conversational model and only records a proposal", async () => {
  for (const text of [input().text, `${input().text} Then show me the cut.`, "Could you dissolve into the next take?", "Layer that shot above the opening and turn the sound down.", "Split the current clip at the playhead."]) assert.equal(api.directorEditSequenceRequested(text), true);
  for (const text of ["What is the current editor sequence?", "Show the saved master.", "Draft motion for Shot 2.", "Render Shot 1."]) assert.equal(api.directorEditSequenceRequested(text), false, text);
  const { state, deps } = fixture(), original = structuredClone(state.reading);
  const result = await api.proposeDirectorEditSequence(input(), deps);
  assert.equal(state.calls.length, 1);
  assert.equal(state.calls[0].options.role, "chat");
  assert.ok(state.calls[0].options.jsonSchema);
  assert.equal(result.roomPassId, "existing-director-pass");
  assert.equal(result.editSequenceReview.commands.length, 2);
  assert.equal(result.editSequenceReview.commands[0].instance.inFrame, 120);
  assert.equal(result.editSequenceReview.commands[0].instance.outFrame, 192);
  assert.equal(result.editSequenceReview.after.frames, 144);
  assert.match(result.editSequenceReview.changes[0], /Shot 2 on v2 at 1\.000 s for 3\.000 s/);
  assert.match(result.editSequenceReview.changes[0], /source range \[120, 192\)/);
  assert.doesNotMatch(result.editSequenceReview.changes.join(" "), /source1|source2|instanceId/);
  assert.equal(result.reading.modelInvoked, true);
  assert.match(result.text, /proposed edit/i);
  assert.match(result.text, /no edit has been saved/i);
  assert.deepEqual(state.reading, original);
  assert.equal(state.finishes[0].status, "ok");
  assert.ok(state.calls[0].messages[1].content.includes(input().text));
  assert.equal(state.calls[0].messages[1].content.includes("take.mp4"), false, "the model receives imported IDs and native metadata, not writable media locators");
  const context=JSON.parse(state.calls[0].messages[1].content.split("Current sequence:\n")[1].split("\n\nArtist request:\n")[0]);
  const expanded=(columns,rows)=>rows.map(row=>Object.fromEntries(columns.map((key,index)=>[key,row[index]])));
  assert.deepEqual(expanded(context.trackColumns,context.tracks),original.sequence.tracks);
  for(const [index,row] of expanded(context.sourceColumns,context.sources).entries()) for(const key of context.sourceColumns) assert.deepEqual(row[key],original.sequence.sources[index][key]);
  const complete=context.instanceGroups.flatMap(group=>expanded(context.instanceColumns,group.rows).map(row=>({...row,sourceId:group.sourceId})));
  assert.equal(complete.length,original.sequence.instances.length);
  for(const row of complete) {const expected=original.sequence.instances.find(instance=>instance.id===row.id);assert.ok(expected);for(const key of [...context.instanceColumns,'sourceId']) assert.deepEqual(row[key]??null,expected[key]??null);}
});

test("ambiguity produces a clarification without commands, writes, or fabricated source imports", async () => {
  const { state, deps } = fixture();
  state.reply = { reply: "Which overlay source should I use?", commands: null };
  const result = await api.proposeDirectorEditSequence({ ...input(), text: "Overlay the other one." }, deps);
  assert.equal(result.editSequenceReview, null);
  assert.match(result.text, /which overlay source/i);
  assert.equal(state.finishes[0].status, "ok");
  assert.equal(state.reading.sequence.sources.length, 2);
});

test("the transient decoder constrains all eight draft shapes, exact ID domains and nonempty patches before shared parser validation", async () => {
  const { state, deps } = fixture(); await api.proposeDirectorEditSequence(input(), deps);
  const schema = state.calls[0].options.jsonSchema;
  const reply = commands => ({ reply: "Review these exact changes.", commands });
  const valid = [
    { kind: "insert", sourceId: "source2", trackId: "v2", start: time(0), sourceIn: time(0), duration: time(2, "seconds"), transform: { x: -4, y: 2, width: 640, height: 360 } },
    { kind: "update", instanceId: "picture", patch: { gain: 0.4, opacity: 0.8, transform: { x: 0, y: 0, width: 1920, height: 1080 } } },
    { kind: "move", instanceId: "picture", start: time(1, "seconds"), trackId: "v2" },
    { kind: "split", instanceId: "picture", at: time(72) },
    { kind: "delete", instanceId: "picture", ripple: false },
    { kind: "set-overlap", instanceId: "picture", duration: time(0) },
    { kind: "track-settings", trackId: "a1", patch: { gain: 0.2, muted: false } },
    { kind: "rename", name: "Reviewed version" },
  ];
  for (const command of valid) { assert.ok(pure.parseEditSequenceCommand(api.compileDirectorEditSequenceDraft(state.reading.sequence, "schema-probe", [command])[0])); assert.doesNotThrow(() => validateSchema(schema, reply([command]))); }
  assert.doesNotThrow(() => validateSchema(schema, reply(null)));
  const invalid = [
    { kind: "insert", instance: instance({ id: "new", transform: null, linkedId: null, fadeInOffsetFrames: 0, fadeOutOffsetFrames: 0 }) },
    { ...drafts()[0], sourceId: "unimported" },
    { ...drafts()[0], start: time(0.5) },
    { ...drafts()[0], source: source("invented", "3") },
    { kind: "update", instanceId: "a1", patch: { gain: 0.2 } },
    { kind: "update", instanceId: "picture", patch: {} },
    { kind: "update", instanceId: "picture", patch: { fadeInOffsetFrames: 0 } },
    { kind: "update", instanceId: "picture", patch: { transform: null } },
    { kind: "track-settings", trackId: "picture", patch: { gain: 0.2 } },
    { kind: "track-settings", trackId: "a1", patch: {} },
    { kind: "set-overlap", instanceId: "picture", duration: time(6), hiddenRender: true },
    { kind: "render", shotId: "1" },
  ];
  for (const command of invalid) assert.throws(() => validateSchema(schema, reply([command])), JSON.stringify(command));
  assert.throws(() => validateSchema(schema, reply([])));
  assert.throws(() => validateSchema(schema, { ...reply(null), autoApply: true }));
});

test("a reviewed multi-action edit preserves native duration, output placement, explicit frame fades, track gain and real incoming joins", async () => {
  const { state, deps } = fixture(), original = sequence();
  original.fps = 25;
  original.sources = original.sources.map(row => ({ ...row, frameCount: 400, fpsNumerator: 50 }));
  const first = instance({ outFrame: 100 });
  const incoming = instance({ id: "incoming-picture", sourceId: "source2", startFrame: 50, inFrame: 40, outFrame: 240, overlapFrames: 5 });
  original.instances = [first, { ...first, id: "first-sound", trackId: "a1" }, incoming, { ...incoming, id: "incoming-sound", trackId: "a1" }];
  state.reading = { ...state.reading, sequence: original, plan: pure.planEditSequence(original) };
  const before = structuredClone(state.reading);
  state.reply = { reply: "Propose the requested use, fades, ambience level and two joins.", commands: [
    { kind: "insert", sourceId: "source2", trackId: "v2", start: time(8, "seconds"), sourceIn: time(60), duration: time(2, "seconds"), fadeIn: time(6), fadeOut: time(6) },
    { kind: "track-settings", trackId: "a1", patch: { gain: 0.3 } },
    { kind: "set-overlap", instanceId: "incoming-picture", duration: time(10) },
    { kind: "set-overlap", instanceId: "incoming-sound", duration: time(10) },
  ] };
  const result = await api.proposeDirectorEditSequence({ ...input(), text: "Use source frame 60 of Shot 2 for two seconds on the overlay track at eight seconds. Fade in and out over six frames, set ambience track gain to 0.3 and both existing incoming picture/sound dissolves to ten frames. Propose only." }, deps);
  validateSchema(state.calls[0].options.jsonSchema, state.reply);
  assert.equal(result.editSequenceReview.commands.length, 4);
  const proposed = result.editSequenceReview.commands.reduce(pure.applyEditSequenceCommand, original);
  const plan = pure.planEditSequence(proposed), added = plan.tracks.flatMap(row => row.entries).find(row => row.instance.trackId === "v2");
  assert.equal(added.startFrame, 8 * 25); assert.equal(added.endFrame - added.startFrame, 2 * 25);
  assert.deepEqual([added.instance.inFrame, added.instance.outFrame], [60, 60 + 2 * 50]);
  assert.deepEqual([added.instance.fadeInFrames, added.instance.fadeOutFrames], [6, 6]);
  assert.equal(proposed.tracks.find(row => row.id === "a1").gain, 0.3);
  for (const id of ["incoming-picture", "incoming-sound"]) { const row = proposed.instances.find(row => row.id === id); assert.equal(row.overlapFrames, 10); assert.equal(row.fadeInFrames, 0); assert.equal(row.startFrame, 50); }
  assert.deepEqual(state.reading, before, "proposal validation never saves, repairs or silently changes the frozen source sequence");
});

test("transient insert quantities produce exact canonical ranges and neutral independent defaults instead of copying the failed low-level draft", () => {
  const base = sequence();
  base.instances.push(instance({ id: "earlier-pip", sourceId: "source2", trackId: "v2", outFrame: 24,
    transform: { x: 1248, y: 60, width: 576, height: 324 }, linkedId: "earlier-link", gain: 0.4, opacity: 0.9 }));
  const original = structuredClone(base), draft = { kind: "insert", sourceId: "source2", trackId: "v2", start: time(18, "seconds"), sourceIn: time(120), duration: time(3, "seconds"), fadeIn: time(6), fadeOut: time(6) };
  const canonical = api.compileDirectorEditSequenceDraft(base, "actual-shape-regression", [draft]);
  const added = canonical[0].instance;
  assert.deepEqual([added.startFrame, added.inFrame, added.outFrame, added.fadeInFrames, added.fadeOutFrames], [432, 120, 192, 6, 6]);
  assert.deepEqual([added.holdFrames, added.gain, added.opacity, added.transform, added.linkedId, added.overlapFrames], [0, 1, 1, undefined, undefined, undefined]);
  const shown = api.createDirectorEditSequenceReview({ ...input(), reading: { ...reading(), sequence: base }, commands: canonical });
  assert.equal(shown.commands.length, 1, "the adapter never adds missing actions by interpreting the artist's prose");
  assert.equal(shown.after.instances, base.instances.length + 1);
  const legacyFailure = { kind: "insert", instance: { ...added, id: "invented-by-model", outFrame: 432, overlapFrames: 18, transform: base.instances[2].transform, linkedId: "earlier-link" } };
  assert.throws(() => api.compileDirectorEditSequenceDraft(base, "failed-low-level-shape", [legacyFailure]), /unsupported|missing/);
  assert.deepEqual(api.compileDirectorEditSequenceDraft(base, "actual-shape-regression", [draft]), canonical, "a retry allocates the same request-and-ordinal identity");
  assert.notEqual(api.compileDirectorEditSequenceDraft(base, "different-request", [draft])[0].instance.id, added.id);
  const literal = api.compileDirectorEditSequenceDraft(base, "literal-units", [{ ...draft, start: time(18), duration: time(18) }])[0].instance;
  assert.deepEqual([literal.startFrame, literal.outFrame], [18, 138], "wrong model quantities remain literal; the adapter does not repair them from prose");
  assert.deepEqual(base, original);
});

test("typed draft times use exact decimal and rational native clocks, refusing every unaligned or unsafe boundary without rounding", () => {
  const make = (fps, numerator, denominator = 1) => { const value = sequence(); value.fps = fps; value.sources = value.sources.map(row => ({ ...row, frameCount: 4000, fpsNumerator: numerator, fpsDenominator: denominator })); return value; };
  const compile = (base, overrides = {}) => api.compileDirectorEditSequenceDraft(base, "exact-unit-probe", [{ kind: "insert", sourceId: "source2", trackId: "v2", start: time(0.1, "seconds"), sourceIn: time(0.1, "seconds"), duration: time(0.1, "seconds"), ...overrides }]);
  const decimal = make(30, 30), exact = compile(decimal)[0].instance;
  assert.deepEqual([exact.startFrame, exact.inFrame, exact.outFrame], [3, 3, 6], "decimal .1 is rational 1/10, avoiding binary floating-point false refusals");
  api.createDirectorEditSequenceReview({ ...input(), reading: { ...reading(), sequence: decimal }, commands: compile(decimal) });
  const doubled = compile(make(24, 48), { start: time(0.125, "seconds"), sourceIn: time(0.125, "seconds"), duration: time(3), fadeOut: time(0.125, "seconds") })[0].instance;
  assert.deepEqual([doubled.startFrame, doubled.inFrame, doubled.outFrame, doubled.fadeOutFrames], [3, 6, 12, 3]);
  const rational = make(24, 24000, 1001), rationalCommands = compile(rational, { start: time(0), sourceIn: time(0), duration: time(1001) });
  assert.equal(rationalCommands[0].instance.outFrame, 1000);
  const shown = api.createDirectorEditSequenceReview({ ...input(), reading: { ...reading(), sequence: rational }, commands: rationalCommands });
  assert.equal(shown.after.frames, 1001);
  for (const [base, patch] of [
    [make(24, 24), {}], [make(30, 24), {}],
    [make(24, 30), { start: time(0), sourceIn: time(0), duration: time(1) }],
    [decimal, { start: time(1.5) }], [decimal, { duration: time(0) }],
    [decimal, { start: time(-1) }], [decimal, { sourceIn: time(1e308, "seconds") }],
    [decimal, { start: { value: 1, unit: "minutes" } }], [decimal, { start: { ...time(1), hidden: true } }],
  ]) assert.throws(() => {
    const commands = compile(base, patch);
    api.createDirectorEditSequenceReview({ ...input(), reading: { ...reading(), sequence: base }, commands });
  });
});

test("move split update and join typed times reach the shared apply owner while old version-one canonical review readers stay unchanged", () => {
  const base = sequence(); base.fps = 30; base.sources = base.sources.map(row => ({ ...row, fpsNumerator: 30 }));
  const drafts = [
    { kind: "update", instanceId: "picture", patch: { sourceIn: time(0.1, "seconds"), sourceOut: time(100), hold: time(2), fadeIn: time(0.1, "seconds"), fadeOut: time(3) } },
    { kind: "move", instanceId: "picture", start: time(1, "seconds"), trackId: "v2" },
    { kind: "split", instanceId: "picture", at: time(2, "seconds") },
  ];
  const commands = api.compileDirectorEditSequenceDraft(base, "typed-branch-probe", drafts);
  assert.deepEqual(commands[0].patch, { inFrame: 3, outFrame: 100, holdFrames: 2, fadeInFrames: 3, fadeOutFrames: 3 });
  assert.equal(commands[1].startFrame, 30); assert.equal(commands[2].atFrame, 60);
  const shown = api.createDirectorEditSequenceReview({ ...input(), reading: { ...reading(), sequence: base }, commands });
  assert.equal(shown.version, 1); assert.equal(shown.commands[2].newId, api.compileDirectorEditSequenceDraft(base, "typed-branch-probe", drafts)[2].newId);
  const old = review();
  assert.deepEqual(api.directorEditSequenceReviewFromMessages([{ id: old.messageId, role: "assistant", conversation: { editSequenceReview: old } }], { messageId: old.messageId, sourceSha256: old.sourceSha256 }), old);
  assert.throws(() => api.compileDirectorEditSequenceDraft(base, "reject-old-as-new-draft", old.commands), /unsupported|missing/);
  for (const forged of [{ ...drafts[0], patch: {} }, { ...drafts[0], patch: { fadeInOffsetFrames: 0 } }, { ...drafts[1], instanceId: "a1" }, { ...drafts[2], newId: "model-invented" }]) assert.throws(() => api.compileDirectorEditSequenceDraft(base, "forged-transient", [forged]));
});

test("forged source IDs, inline metadata, unknown fields and unavailable ranges fail before a review exists", async () => {
  for (const mutate of [
    values => { values[0].sourceId = "not-imported"; },
    values => { values[0].source = source("forged", "3"); },
    values => { values[0].duration = time(100, "seconds"); },
    values => { values[0].start = time(0.5); },
    values => { values[1].patch.hiddenRender = true; },
    values => { values[1] = { kind: "render", shotId: "2" }; },
  ]) {
    const { state, deps } = fixture(); mutate(state.reply.commands);
    /* editor2 (2026-11-27): a range the shared apply refuses is said in the server's plain words, with no review; the
       parser's and the compile's refusals still throw. Either way no review exists and nothing is written. */
    const outcome = await api.proposeDirectorEditSequence(input(), deps).then(value => ({ value }), error => ({ error }));
    if (outcome.value) {
      assert.equal(outcome.value.editSequenceReview, null);
      assert.ok(outcome.value.reading.validation.some(line => line.startsWith("apply-refused:")), outcome.value.text);
      assert.doesNotMatch(outcome.value.text, /instance|Instance/);
      assert.equal(state.finishes[0].status, "thin");
    } else assert.equal(state.finishes[0].status, "failed");
    assert.equal(state.reading.sequence.instances.length, 2);
  }
});

test("a changed sequence during inference withholds the stale proposal", async () => {
  const { state, deps } = fixture(); let reads = 0;
  deps.read = async () => ({ ...state.reading, expected: ++reads === 1 ? "b".repeat(64) : "c".repeat(64) });
  await assert.rejects(api.proposeDirectorEditSequence(input(), deps), /changed while.*proposal/i);
  assert.equal(state.finishes[0].status, "failed");
});

test("a whole sequence that exceeds context is refused before starting a model pass", async () => {
  const { state, deps } = fixture({ countTokens: async () => 4000 });
  await assert.rejects(api.proposeDirectorEditSequence(input(), deps), /does not fit/i);
  assert.equal(state.calls.length, 0); assert.equal(state.finishes.length, 0);
});

test("immutable message review hash binds the exact before source, commands and proposed result", () => {
  const shown = review(), binding = { messageId: shown.messageId, sourceSha256: shown.sourceSha256 };
  const row = { id: shown.messageId, role: "assistant", conversation: { editSequenceReview: shown } };
  assert.deepEqual(api.directorEditSequenceReviewFromMessages([row], binding), shown);
  for (const mutate of [
    value => { value.commands[1].patch.gain = 0.9; }, value => { value.sequence.sources[0].sha256 = "d".repeat(64); },
    value => { value.expected = "c".repeat(64); }, value => { value.proposedSequenceSha256 = "c".repeat(64); },
  ]) {
    const changed = structuredClone(shown); mutate(changed);
    assert.equal(api.directorEditSequenceReviewFromMessages([{ ...row, conversation: { editSequenceReview: changed } }], binding), null);
  }
  assert.equal(api.directorEditSequenceReviewFromMessages([row], { ...binding, sourceSha256: "e".repeat(64) }), null);
});

test("natural confirmation applies the exact reviewed batch through the shared editor owner once", async () => {
  const shown = review(), actual = consent(shown), calls = [];
  const proposed = shown.commands.reduce((value, command) => pure.applyEditSequenceCommand(value, command), shown.sequence);
  const result = await api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "confirmation-request", userMessageId: actual.user.id, command: actual.command }, {
    messages: async () => actual.rows, request: () => actual.request,
    execute: async (projectId, payload) => { calls.push({ projectId, payload }); return { ...reading(), sequence: proposed, replayed: false, editor: { ...reading().editor, requests: [{ id: payload.requestId, entryId: "exact-applied-entry" }] } }; },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].projectId, "project");
  assert.equal(calls[0].payload.action, "commands");
  assert.equal(calls[0].payload.expected, shown.expected);
  assert.match(calls[0].payload.requestId, /^director-edit-[a-f0-9]{40}$/);
  assert.deepEqual(calls[0].payload.commands, shown.commands);
  assert.equal(result.editSequenceApplied.sourceSha256, shown.sourceSha256);
  assert.equal(result.editSequenceApplied.entryId, "exact-applied-entry", "the acknowledgement binds the actual saved request entry for exact Undo presentation");
  assert.match(result.text, /reviewed edit is saved/i);
  for (const text of ["Yes", "Go ahead", "Apply this edit.", "Make those changes", "Sure, save the proposed edits."]) assert.ok(api.typedDirectorEditSequenceCommand(text, actual.binding), text);
  for (const text of ["Do not apply this edit", "Maybe", "Yes, but lower it more", "Should I apply this edit?", "Apply this edit and export", "Wait", "Yes, render the next shot"]) assert.equal(api.typedDirectorEditSequenceCommand(text, actual.binding), null, text);
  assert.equal(api.typedDirectorEditSequenceCommand("Yes", null), null);
});

test("forged wording, missing recorded consent and a different binding never reach the edit owner", async () => {
  for (const mutate of [
    actual => { actual.request.input.text = "No"; },
    actual => { actual.rows[1].text = "Yes, but change the fade"; actual.request.input.text = actual.rows[1].text; },
    actual => { actual.request.input.editSequenceReview.sourceSha256 = "f".repeat(64); },
    actual => { actual.rows.pop(); },
    actual => { actual.rows[0].conversation.editSequenceReview = { ...actual.rows[0].conversation.editSequenceReview, projectId: "different" }; },
  ]) {
    const shown = review(), actual = consent(shown); mutate(actual); let writes = 0;
    await assert.rejects(api.executeDirectorEditSequenceReview({ projectId: "project", requestId: "confirmation-request", userMessageId: actual.user.id, command: actual.command }, {
      messages: async () => actual.rows, request: () => actual.request, execute: async () => { writes++; return reading(); },
    }));
    assert.equal(writes, 0);
  }
});

test("current-state CAS refusal is preserved and replay uses the same stable command request", async () => {
  const shown = review(), actual = consent(shown), payloads = [];
  const input = { projectId: "project", requestId: "confirmation-request", userMessageId: actual.user.id, command: actual.command };
  const deps = { messages: async () => actual.rows, request: () => actual.request,
    execute: async (_project, payload) => { payloads.push(payload); throw new Error("The edit changed after review."); } };
  await assert.rejects(api.executeDirectorEditSequenceReview(input, deps), /changed after review/);
  await assert.rejects(api.executeDirectorEditSequenceReview(input, deps), /changed after review/);
  assert.deepEqual(payloads[0], payloads[1]);
});

test("plain current-cut chat reads the selected Editor sequence without a model pass or legacy edit", async () => {
  const { randomUUID } = await import("node:crypto");
  const store = await import("@/lib/projects/store");
  const authority = await import("@/lib/projects/edit-sequence-authority");
  const { GET, POST } = await import("@/app/api/projects/[projectId]/director/route");
  const { cockpitDb } = await import("@/lib/server/sqlite");
  const project = await store.createProject({ name: "Selected Editor read", kind: "visual", castPolicy: "none" });
  await store.commitProjectEditSequence({ projectId: project.id, expected: authority.projectEditSequenceExpected(project), requestId: randomUUID(), payloadSha256: "a".repeat(64),
    change: { action: "create", sequence: sequence() }, recheckBytes: async () => {} });
  const before = await store.getProjectReadOnly(project.id);
  for (const text of ["Show me the current cut.", "Show me the cut."]) {
    const payload = { requestId: randomUUID(), text };
    const request = () => new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
    const response = await POST(request(), { params: Promise.resolve({ projectId: project.id }) });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    assert.match(body.assistantMessage.text, /Current Editor sequence: Tide alternate/);
    assert.match(body.assistantMessage.text, /6\.000 seconds at 24 fps/);
    assert.equal(body.assistantMessage.conversation.reading.modelInvoked, false);
    assert.equal(body.assistantMessage.conversation.cutReview, undefined);
    const shown = body.assistantMessage.conversation.currentEditReview;
    assert.ok(shown, "A current-cut request must surface the authoritative Editor review rather than only generic records.");
    assert.deepEqual(shown.sequence, before.editor.history.find(row => row.id === before.editor.cursor).sequence);
    assert.equal(shown.revision, before.editor.revision);
    assert.equal(shown.entryId, before.editor.cursor);
    assert.equal(shown.expected, authority.projectEditSequenceExpected(before));
    assert.equal(shown.currentExport, null);
    assert.equal(shown.releaseApproval, "not-recorded");
    const replay = await (await POST(request(), { params: Promise.resolve({ projectId: project.id }) })).json();
    assert.equal(replay.replayed, true);
    assert.equal(replay.assistantMessage.id, body.assistantMessage.id);
    assert.equal(replay.conversation.messages.filter(row => row.id === body.assistantMessage.id).length, 1);
  }
  const refreshed = await (await GET(new Request("http://sandbox/director"), { params: Promise.resolve({ projectId: project.id }) })).json();
  assert.deepEqual(refreshed.project?.editor, before.editor, "Reconnect must deliver the same current project editor as the conversation, including a saved edit whose POST acknowledgement was lost.");
  const staleContext = { version: 1, sequenceId: "seq", revision: before.editor.revision, entryId: "earlier-entry",
    expected: authority.projectEditSequenceExpected(before), frame: 0, selectedInstanceId: "picture", sourceSelection: null };
  const refused = await POST(new Request("http://sandbox/director", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ requestId: randomUUID(), text: "Show me the current cut.", editorContext: staleContext }) }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /Editor sequence changed/);
  const after = await store.getProjectReadOnly(project.id);
  assert.deepEqual(after.editor, before.editor);
  assert.deepEqual(after.shots, before.shots);
  assert.deepEqual(after.finalCut, before.finalCut);
  assert.equal(cockpitDb().prepare("SELECT count(*) AS n FROM room_passes WHERE project_id=?").get(project.id).n, 0);
});

test("Editor selection is validated against the same canonical read before the model sees a selected instance or playhead", async () => {
  const { state, deps } = fixture();
  state.reading.editor = { revision: 30, cursor: "current-entry", history: [], exports: [] };
  const context = { version: 1, sequenceId: "seq", revision: 30, entryId: "current-entry", expected: state.reading.expected,
    frame: 72, selectedInstanceId: "picture", sourceSelection: "source:source2" };
  await api.proposeDirectorEditSequence({ ...input(), text: "Split this selected clip at the playhead.", editorContext: context }, deps);
  const content = state.calls[0].messages[1].content;
  const read = JSON.parse(content.split("Current sequence:\n")[1].split("\n\nArtist request:\n")[0]);
  assert.deepEqual(read.selection, { instanceId: "picture", frame: 72, sourceId: "source2" });
  for (const patch of [{ revision: 29 }, { expected: "c".repeat(64) }, { sequenceId: "other" }, { selectedInstanceId: "wrong-instance" }, { sourceSelection: "source:missing" }, { frame: 145 }]) {
    const originalCalls = state.calls.length;
    await assert.rejects(api.proposeDirectorEditSequence({ ...input(), editorContext: { ...context, ...patch } }, deps), /editor|selection|sequence|frame|changed/i);
    assert.equal(state.calls.length, originalCalls, "A stale or unknown selection cannot fall through to unrelated project advice or invoke the model.");
  }
});

test("current cut review chooses only an export of its exact entry and keeps older published movies in history", () => {
  const current = reading(), seq = current.sequence;
  const sha = api.createDirectorEditSequenceReview({ ...input(), reading: current, commands: [{ kind: "rename", name: seq.name }] }).proposedSequenceSha256;
  const record = { id: "current-export", entryId: "entry-now", sequenceSha256: sha, ref: { filename: "sequence.mp4", subfolder: "export/review/current", type: "output" },
    sha256: "d".repeat(64), byteLength: 200, createdAt: "2026-10-22T00:00:00Z" };
  current.editor = { revision: 30, cursor: "entry-now", history: [{ id: "entry-now", sequence: seq }], exports: [{ ...record, id: "old-export", entryId: "old-entry" }, record] };
  const shown = api.directorCurrentEditReview("project", current);
  assert.deepEqual(shown.currentExport, record);
  assert.equal(shown.exportCount, 2);
  assert.equal(shown.revision, 30);
  assert.deepEqual(shown.sequence, seq);
  current.editor.exports = [{ ...record, entryId: "old-entry" }, { ...record, sequenceSha256: "f".repeat(64) }];
  assert.equal(api.directorCurrentEditReview("project", current).currentExport, null, "A current locator with the wrong exact sequence cannot be offered as the current cut.");
});

test("unsupported ordinary editing requests explain their exact missing operation without project-status fallback or a model", async () => {
  for (const [text, limitation] of [["Reverse this selected clip.", /reverse playback is not supported/i], ["Change this clip's playback speed to twice normal.", /speed changes are not supported/i],
    ["Add a title over this cut.", /title and caption generation is not supported/i]]) {
    assert.equal(api.directorEditSequenceRequested(text), true);
    const { state, deps } = fixture();
    const result = await api.proposeDirectorEditSequence({ ...input(), text }, deps);
    assert.match(result.text, limitation);
    assert.doesNotMatch(result.text, /project records|asset|onboarding/i);
    assert.equal(result.editSequenceReview, null);
    assert.equal(result.reading.modelInvoked, false);
    assert.equal(state.calls.length, 0);
  }
});

/* A FIXED REPLY, NOT A RECORDS ANSWER (review decision, 2026-11-24): the artist's edit request stays in a model's window. */
test("the unsupported-edit reply is marked fixed, so the artist's edit request stays in the model's window", async () => {
  const { directorModelWindowMessages, directorIdeaMessages, directorReplyAnsweredFrom } = await import("@/lib/director/first-conversation");
  const { deps } = fixture();
  const text = "Reverse this selected clip.";
  const result = await api.proposeDirectorEditSequence({ ...input(), text }, deps);
  assert.equal(result.reading.answeredFrom, "fixed");
  const transcript = [
    { id: "u1", ts: "2026-11-24T10:00:00.000Z", role: "user", text, shotId: null, shotLabel: null },
    { id: "a1", ts: "2026-11-24T10:00:01.000Z", role: "assistant", text: result.text, action: "reply", shotId: null, shotLabel: null, roomPassId: null,
      conversation: { kind: "reply", source: "advisor", reading: result.reading } },
    { id: "u2", ts: "2026-11-24T10:00:30.000Z", role: "user", text: "Then fade it out over a second instead.", shotId: null, shotLabel: null },
  ];
  assert.equal(directorReplyAnsweredFrom(transcript[1]), "fixed");
  assert.deepEqual(directorModelWindowMessages(transcript).map(row => row.id), ["u1", "a1", "u2"], "the request and the Editor's own reply stay in the model's window");
  assert.deepEqual(directorIdeaMessages(transcript).map(row => row.id), ["u1", "u2"], "the fixed reply's text is not idea text");
});

/* Plain names (2026-11-24): a clarification is the model's own words, read against its instructions and the sequence it read. */
test("an editor clarification's data key reads in words and is recorded; one copying its instructions is withheld, saying why", async () => {
  const named = fixture();
  named.state.reply = { reply: "Which of the instanceColumns should change?", commands: null };
  const shown = await api.proposeDirectorEditSequence({ ...input(), text: "Change the other one." }, named.deps);
  assert.match(shown.text, /^Which of the instance columns should change\?/);
  assert.deepEqual(shown.reading.validation, []);
  assert.deepEqual(named.state.finishes[0].result.plainNames.map(row => [row.name, row.label]), [["instanceColumns", "instance columns"]]);
  const copied = fixture();
  copied.state.reply = { reply: "Emit a separate command for EACH requested change, including every requested track.", commands: null };
  const withheld = await api.proposeDirectorEditSequence({ ...input(), text: "Change the other one." }, copied.deps);
  assert.match(withheld.text, /^I withheld my own answer because it repeated my own working instructions word for word instead of answering you plainly\. No edit proposal was created/);
  assert.ok(!withheld.text.includes("Emit a separate command"));
  assert.deepEqual(withheld.reading.validation.map(line => line.split(":")[0]), ["instruction-copy"]);
  assert.equal(copied.state.finishes[0].status, "thin");
});

/* S1 delivery (ported from S1′): the Editor's live progress counts the reply as it forms and carries none of its words, raw JSON included. */
test("the editor's streaming progress carries no word of the reply, whatever the reply says", async () => {
  const previews = async (pieces) => {
    const seen = [];
    const { deps } = fixture({ brain: async (_messages, options) => { pieces.forEach((answerText, at) => options.onProgress?.({ pieces: at + 1, answerText, model: "fixture-chat" })); return pieces.at(-1); } });
    await api.proposeDirectorEditSequence({ ...input(), text: "Change the other one.", onExecution: patch => { if (patch.phase === "generating") seen.push(patch); } }, deps);
    return seen;
  };
  const pieces = ['{"reply":"Which of the instanceCol', '{"reply":"Which of the instanceColumns should ', '{"reply":"Which of the instanceColumns should change?","commands":null}'];
  const plain = await previews(pieces);
  assert.deepEqual(plain.map(patch => [patch.answerPreview, patch.answerPieces, patch.answerChars]), pieces.map((piece, at) => ["", at + 1, piece.length]), "progress counts, no words");
  const copied = await previews(['{"reply":"Emit a separate command for EACH requested change, ', '{"reply":"Emit a separate command for EACH requested change, including every requested track.","commands":null}']);
  assert.ok(copied.length === 2 && copied.every(patch => patch.answerPreview === ""));
});

/* Re-review of 86005b0f: a clarification that restates how the Editor works is the artist's answer; only a copied directive is withheld. */
test("an editor clarification that restates how tracks or boundaries work is delivered; a copied directive is still withheld", async () => {
  for (const reply of ["That track is locked: locked tracks cannot change, same-track bodies cannot collide, overlays use another video track. Shall I unlock it first?",
    "A source's second half starts halfway through its native frames, and this one has an odd frame count. Should the cut fall at 2.5 or 2.54 seconds?"]) {
    const asked = fixture();
    asked.state.reply = { reply, commands: null };
    const shown = await api.proposeDirectorEditSequence({ ...input(), text: "Put the second half of Shot 2 on the locked track." }, asked.deps);
    const system = asked.state.calls[0].messages[0].content;
    assert.ok(system.includes("Locked tracks cannot change, same-track bodies cannot collide") && system.includes("A source's second half starts halfway through its native frames"),
      "precondition: both are the editor's own rules");
    assert.ok(shown.text.startsWith(reply), shown.text);
    assert.deepEqual(shown.reading.validation, [], reply);
  }
});

/* S1 checker coverage (docs/DIRECTOR_FOUNDATION.md): a clarification is the model's own words, so the one claim checker reads
   it against the conversation's full recorded-claims set, read for the real project, before it is shown; a normal one is shown. */
test("an editor clarification that the claim checker refuses is withheld like a copied instruction; an ordinary clarification is shown", async () => {
  const store = await import("@/lib/projects/store");
  const project = await store.createProject({ name: `Edit clarification ${Date.now()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  const ask = async (reply) => {
    const { state, deps } = fixture();
    state.reply = { reply, commands: null };
    const result = await api.proposeDirectorEditSequence({ ...input(), projectId: project.id, text: "Change the other one." }, deps);
    return { result, finish: state.finishes[0] };
  };
  const denied = await ask("The Studio does not generate images, but you can press Draft. Which clip should change?");
  assert.equal(denied.result.text, "I withheld my own answer because its factual claims could not be verified against the current records. No edit proposal was created and no change was saved.");
  assert.ok(!denied.result.text.includes("does not generate"));
  assert.deepEqual(denied.result.reading.validation.map(line => line.split(":")[0]), ["capability-denial"]);
  assert.equal(denied.finish.status, "thin");
  assert.equal(denied.result.editSequenceReview, null);
  const ordinary = await ask("Which of the two clips should change, the first or the second?");
  assert.equal(ordinary.result.text, "Which of the two clips should change, the first or the second?\n\nNo edit proposal was created and no change was saved.");
  assert.deepEqual(ordinary.result.reading.validation, []);
  assert.equal(ordinary.finish.status, "ok");
});
