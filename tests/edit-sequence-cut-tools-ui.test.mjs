/**
 * THE CUT'S NEW PRESSES ON THE MOUNTED EDITOR (P5): retime, a transition, another take in the cut, insert and overwrite at
 * the playhead, and the "newer take" and "plan moved" review. Each press sends one exact request to the one sequence
 * route, through the real immutable history owner behind an intercepted route; nothing writes a Shot.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { planEditSequence } from "@/lib/projects/edit-sequence";

const HASH = "a".repeat(64), ZERO = "2026-11-18T00:00:00.000Z";
const frozen = (id, file, run, shotId, patch = {}) => ({ id, label: `${shotId} · ${run}`, kind: "video", shotId, hasAudio: true, ref: ref(file), clipRunId: run, sha256: HASH, byteLength: 100,
  frameCount: 96, fpsNumerator: 24, fpsDenominator: 1, ...patch });
const tracks = [["v1", "video", "V1", 0], ["a1", "audio", "A1", 0]].map(([id, kind, label, order]) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1 }));
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 12, outFrame: 60, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const candidate = (key, label, shotId, run, file) => ({ key: key.repeat(64).slice(0, 64), label, kind: "video", shotId, takeRunId: run, ref: ref(file) });

async function fixture(context, { shots, extraCandidates = [] } = {}) {
  const old = frozen("old-take", "old.mp4", "run-old", "shot-one"), two = frozen("two-take", "two.mp4", "run-two", "shot-two");
  const project = { ...mkProject(shots ?? [mkShot({ id: "shot-one", index: 1, label: "The hum", clip: ref("old.mp4"), clipRunId: "run-old" }), mkShot({ id: "shot-two", index: 2, label: "After", clip: ref("two.mp4"), clipRunId: "run-two" })]), id: "cut-tools" };
  const candidates = [candidate("1", "The hum · old", "shot-one", "run-old", "old.mp4"), candidate("2", "After", "shot-two", "run-two", "two.mp4"), candidate("3", "The hum · new", "shot-one", "run-new", "new.mp4"), ...extraCandidates];
  const state = { project, requests: [], nextId: 0 };
  const change = (value, body) => { state.editor = changeProjectEditor(state.editor, value, { id: `entry-${++state.nextId}`, requestId: body.requestId, payloadSha256: HASH, createdAt: ZERO }); state.project = { ...state.project, editor: state.editor }; };
  change({ action: "create", sequence: { version: 1, id: "cut", name: "The cut", fps: 24, width: 1920, height: 1080, sources: [old, two], tracks,
    instances: [clip("hum", "old-take", "v1", 0, { linkedId: "g" }), clip("hum-snd", "old-take", "a1", 0, { linkedId: "g" }), clip("after", "two-take", "v1", 48)] } }, { requestId: "start" });
  state.client = state.project;
  const reading = () => { const sequence = currentEditSequence(state.editor); return { editor: state.editor, sequence, plan: planEditSequence(sequence), expected: `rev-${state.editor.revision}`, sources: candidates }; };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    if (!String(url).endsWith("/edit-sequence")) return new Response(null, { status: 503 });
    state.requests.push({ method, body });
    if (method === "GET") return Response.json(reading());
    if (body.expected !== reading().expected) return Response.json({ error: "The sequence changed." }, { status: 409 });
    if (body.action === "import-source") {
      const found = candidates.find(row => row.key === body.sourceKey);
      change({ action: "import-source", source: frozen(`imported-${state.nextId}`, found.ref.filename, found.takeRunId, found.shotId, { frameCount: 72 }) }, body);
    } else if (body.action === "commands") {
      const sources = (body.imports ?? []).map(row => { const found = candidates.find(entry => entry.key === row.sourceKey); return frozen(row.sourceId, found.ref.filename, found.takeRunId, found.shotId, { frameCount: 72 }); });
      change({ action: "commands", commands: body.commands, ...(body.label ? { label: body.label } : {}), ...(sources.length ? { sources } : {}) }, body);
    } else change(body, body);
    return Response.json({ ...reading(), project: state.project });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-sequence-editor", "@/components/editor/edit-sequence-inspector", "@/components/editor/edit-sequence-timeline", "@/components/editor/edit-sequence-updates"] });
  context.after(() => runtime.dispose());
  const { EditSequenceEditor } = await runtime.load("@/components/editor/edit-sequence-editor");
  const draw = () => runtime.render(EditSequenceEditor, { project: state.client, keyboard: false, onProjectUpdated: value => { state.client = value; } });
  const settle = async () => { for (let i = 0; i < 5; i++) { draw(); await runtime.flushEffects(); } return draw(); };
  const field = (label, value) => { const node = renderedNodes(draw(), row => row.props["aria-label"] === label)[0]; assert.ok(node, label); node.props.onChange({ target: { value: String(value), checked: value } }); };
  const select = async id => { renderedNodes(draw(), row => row.props["data-editor-instance"] === id)[0].props.onKeyDown({ key: "Enter", preventDefault() {} }); await settle(); };
  const writes = () => state.requests.filter(row => row.method === "POST").map(row => row.body);
  await settle();
  return { state, draw, settle, field, select, writes };
}

test("the inspector retimes, sets a dissolve within its handle and puts the shot's other take in the cut, each one request", async context => {
  const f = await fixture(context);
  await f.select("hum");
  f.field("Clip speed", 2); await f.settle();
  await clickRendered(renderedButton(f.draw(), "Retime to 50 %")); await f.settle();
  assert.deepEqual(f.writes().at(-1).commands, [{ kind: "retime", instanceId: "hum", repeat: 2, fit: "ripple" }]);
  assert.equal(currentEditSequence(f.state.editor).instances.find(row => row.id === "hum").retimeRepeat, 2);
  assert.equal(currentEditSequence(f.state.editor).instances.find(row => row.id === "after").startFrame, 96, "the spine rippled by the retime");
  await f.select("after");
  const join = () => renderedNodes(f.draw(), row => row.props["data-join-tools"] !== undefined && row.type === "fieldset")[0];
  assert.match(renderedText(join()), /now\s+a cut/);
  await clickRendered(renderedButton(join(), "Dissolve")); await f.settle();
  f.field("Transition frames", 13); await f.settle();
  assert.match(renderedText(join()), /Up to 12 f: the take has 12 f before its In/, "a dissolve longer than the handle is refused before the press");
  assert.equal(renderedButton(join(), "Dissolve over 13 f").props.disabled, true);
  f.field("Transition frames", 12); await f.settle();
  await clickRendered(renderedButton(join(), "Dissolve over 12 f")); await f.settle();
  assert.deepEqual(f.writes().at(-1).commands, [{ kind: "set-overlap", instanceId: "after", frames: 12 }]);
  await f.select("hum");
  const take = renderedNodes(f.draw(), row => row.props["aria-label"] === "Take to use in the cut")[0];
  assert.ok(renderedNodes(take, row => row.type === "option").some(row => /The hum · new/.test(renderedText(row))), "the shot's other take is offered from the source bin");
  f.field("Take to use in the cut", `bin:${"3".repeat(64)}`); await f.settle();
  await clickRendered(renderedButton(f.draw(), "Use in the cut")); await f.settle();
  const sent = f.writes().at(-1);
  assert.equal(sent.imports.length, 1); assert.equal(sent.imports[0].sourceKey, "3".repeat(64));
  assert.deepEqual(sent.commands, [{ kind: "swap-source", instanceId: "hum", sourceId: sent.imports[0].sourceId, fit: "ripple", linked: true },
    { kind: "update", instanceId: "hum-snd", patch: { gain: 0 } }], "the import, the swap and the new sound's mute are one request (owner decision A)");
  assert.equal(sent.label, "Use another take in the cut; its new sound muted until you keep it", "and its words say so");
  assert.equal(currentEditSequence(f.state.editor).instances.find(row => row.id === "hum").sourceId, sent.imports[0].sourceId);
  assert.equal(currentEditSequence(f.state.editor).instances.find(row => row.id === "hum-snd").gain, 0);
  assert.ok(f.state.requests.every(row => row.method === "GET" || row.body.action === "commands"), "no other route and no Shot write");
});

test("insert at the playhead opens room on the spine and overwrite replaces, from the chosen source's In and Out", async context => {
  const f = await fixture(context);
  await clickRendered(renderedButton(f.draw(), "Sources")); await f.settle();
  await clickRendered(renderedNodes(f.draw(), row => row.type === "button" && /▣\s+shot-two · run-two/.test(renderedText(row)))[0]); await f.settle();
  f.field("Source In for insertion", 0); f.field("Source Out for insertion", 24); await f.settle();
  await clickRendered(renderedNodes(f.draw(), row => row.type === "button" && /^Insert\s*,$/.test(renderedText(row).trim()))[0]); await f.settle();
  const insert = f.writes().at(-1).commands[0];
  assert.equal(insert.kind, "place"); assert.equal(insert.mode, "insert");
  assert.deepEqual(insert.instances.map(row => [row.sourceId, row.trackId, row.startFrame, row.inFrame, row.outFrame]), [["two-take", "v1", 0, 0, 24]]);
  assert.deepEqual(planEditSequence(currentEditSequence(f.state.editor)).tracks.find(row => row.track.id === "v1").entries.map(entry => [entry.startFrame, entry.endFrame]), [[0, 24], [24, 72], [72, 120]]);
  await clickRendered(renderedNodes(f.draw(), row => row.type === "button" && /^Overwrite\s*\.$/.test(renderedText(row).trim()))[0]); await f.settle();
  const over = f.writes().at(-1).commands[0];
  assert.equal(over.mode, "overwrite");
  assert.deepEqual(planEditSequence(currentEditSequence(f.state.editor)).durationFrames, 120, "overwrite moves nothing");
});

test("the update line offers the shot's newer take and the plan's new shot, and applies only the chosen changes", async context => {
  const shots = [mkShot({ id: "shot-one", index: 1, label: "The hum", clip: ref("new.mp4"), clipRunId: "run-new" }), mkShot({ id: "shot-two", index: 2, label: "After", clip: ref("two.mp4"), clipRunId: "run-two" }),
    mkShot({ id: "shot-three", index: 3, label: "Coda", clip: ref("coda.mp4"), clipRunId: "run-coda" })];
  const f = await fixture(context, { shots, extraCandidates: [candidate("4", "Coda", "shot-three", "run-coda", "coda.mp4")] });
  const line = () => renderedNodes(f.draw(), row => row.props["data-cut-updates"] !== undefined)[0];
  assert.match(renderedText(line()), /Newer take: 01 · Plan moved: 1 new shot after shot-two · run-two/);
  assert.equal(f.writes().length, 0, "reading what moved writes nothing");
  await clickRendered(renderedNodes(line(), row => row.type === "button" && row.props["aria-controls"] === "cut-updates-review")[0]); await f.settle();
  await clickRendered(renderedButton(line(), "Use 1 take in the cut")); await f.settle();
  const swap = f.writes().at(-1);
  assert.equal(swap.imports[0].sourceKey, "3".repeat(64));
  assert.deepEqual(swap.commands, [{ kind: "swap-source", instanceId: "hum", sourceId: swap.imports[0].sourceId, fit: "ripple", linked: true }, { kind: "update", instanceId: "hum-snd", patch: { gain: 0 } }]);
  assert.equal(swap.label, "Use 01's take; its new sound muted until you keep it");
  assert.equal(currentEditSequence(f.state.editor).instances.find(row => row.id === "hum").sourceId, swap.imports[0].sourceId);
  await clickRendered(renderedNodes(line(), row => row.type === "button" && row.props["aria-controls"] === "cut-updates-review")[0]); await f.settle();
  await clickRendered(renderedButton(line(), "Import 1 take first")); await f.settle();
  assert.deepEqual([f.writes().at(-1).action, f.writes().at(-1).sourceKey], ["import-source", "4".repeat(64)], "the new shot's take is frozen first; the cut does not change");
  await clickRendered(renderedButton(line(), "Apply 1 change")); await f.settle();
  const place = f.writes().at(-1).commands[0];
  assert.equal(place.kind, "place"); assert.equal(place.mode, "insert");
  const spine = planEditSequence(currentEditSequence(f.state.editor)).tracks.find(row => row.track.id === "v1").entries;
  assert.deepEqual(spine.map(entry => [entry.source.shotId, entry.startFrame, entry.endFrame]), [["shot-one", 0, 48], ["shot-two", 48, 96], ["shot-three", 96, 168]]);
  assert.equal(line(), undefined, "with nothing left to offer the line goes");
});
