/**
 * THE CUT'S P6 PRESSES ON THE MOUNTED EDITOR: Titles ▸ (a title at the playhead, its words and colours in the title
 * inspector, removed again; captions from the lines a take speaks), Mixer ▸ (a duck under the voice), Cut to the beat ▸
 * (every join within half a beat rolled onto it in one batch; a film with no song is told why there is no beat), and a
 * sound imported for A4 (its bytes posted once, the source bin re-read, and A4 added in the same edit as the first sound on
 * it). Each press sends one exact request through the real immutable history owner behind an intercepted route; a song is
 * never written by this surface. No GPU.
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
const tracks = [["v1", "video", "V1", 0], ["v2", "video", "V2", 1], ["a1", "audio", "A1", 0], ["a2", "audio", "A2 · Music", 1], ["a3", "audio", "A3 · Voice", 2]]
  .map(([id, kind, label, order]) => ({ id, kind, label, order, muted: false, solo: false, locked: false, gain: 1 }));
const clip = (id, sourceId, trackId, startFrame, patch = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 12, outFrame: 60, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...patch });
const MODULES = ["@/components/editor/edit-sequence-editor", "@/components/editor/edit-sequence-inspector", "@/components/editor/edit-sequence-timeline", "@/components/editor/edit-sequence-updates",
  "@/components/editor/edit-sequence-titles", "@/components/editor/edit-sequence-mixer", "@/components/editor/edit-sequence-beats", "@/components/editor/edit-sequence-popover",
  "@/components/timeline-beat-cut", "@/components/timeline-beat-measure"];

async function fixture(context, { project: patch = {}, voices = [], track: trackList = tracks, uploads } = {}) {
  const one = frozen("take-one", "one.mp4", "run-one", "shot-one"), two = frozen("take-two", "two.mp4", "run-two", "shot-two");
  const project = { ...mkProject([mkShot({ id: "shot-one", index: 1, label: "The hum", clip: ref("one.mp4"), clipRunId: "run-one" }),
    mkShot({ id: "shot-two", index: 2, label: "After", clip: ref("two.mp4"), clipRunId: "run-two" })]), id: "p6-cut", ...patch };
  let candidates = [{ key: "1".repeat(64), label: "The hum", kind: "video", shotId: "shot-one", takeRunId: "run-one", ref: ref("one.mp4") }];
  const state = { project, requests: [], other: [], nextId: 0 };
  const change = (value, body) => { state.editor = changeProjectEditor(state.editor, value, { id: `entry-${++state.nextId}`, requestId: body.requestId, payloadSha256: HASH, createdAt: ZERO }); state.project = { ...state.project, editor: state.editor }; };
  change({ action: "create", sequence: { version: 1, id: "cut", name: "The cut", fps: 24, width: 1920, height: 1080, sources: [one, two], tracks: trackList,
    instances: [clip("hum", "take-one", "v1", 0, { linkedId: "g1" }), clip("hum-snd", "take-one", "a1", 0, { linkedId: "g1" }), clip("after", "take-two", "v1", 48, { linkedId: "g2" }), clip("after-snd", "take-two", "a1", 48, { linkedId: "g2" })] } }, { requestId: "start" });
  state.client = state.project;
  const reading = () => { const sequence = currentEditSequence(state.editor); return { editor: state.editor, sequence, plan: planEditSequence(sequence), expected: `rev-${state.editor.revision}`, sources: candidates }; };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", address = String(url);
    if (address.endsWith("/edit-sequence")) {
      const body = options.body ? JSON.parse(options.body) : null;
      state.requests.push({ method, body });
      if (method === "GET") return Response.json(reading());
      if (body.expected !== reading().expected) return Response.json({ error: "The sequence changed." }, { status: 409 });
      if (body.action === "import-source") {
        const found = candidates.find(row => row.key === body.sourceKey);
        change({ action: "import-source", source: { id: `imported-${state.nextId}`, label: found.label, kind: found.kind, shotId: found.shotId, hasAudio: true, ref: found.ref, clipRunId: found.takeRunId,
          sha256: "e".repeat(64), byteLength: 9, frameCount: 24000, fpsNumerator: 48000, fpsDenominator: 1 } }, body);
      } else change(body.action === "commands" ? { action: "commands", commands: body.commands, ...(body.label ? { label: body.label } : {}) } : body, body);
      const importedSourceId = body.action === "import-source" ? state.editor.requests.at(-1).importedSourceId : undefined;
      return Response.json({ ...reading(), project: state.project, ...(importedSourceId ? { importedSourceId } : {}) });
    }
    state.other.push({ method, address, body: options.body });
    if (address === "/api/voices") return Response.json({ voices });
    if (address.endsWith("/edit-sequence/audio") && method === "POST") {
      assert.ok(options.body instanceof FormData, "the sound is posted as a multipart file");
      const file = options.body.get("audio");
      uploads?.push(new Uint8Array(await file.arrayBuffer()));
      const sound = { id: "sfx-1", name: "Door slam", ref: { filename: `${"e".repeat(64)}.wav`, subfolder: "audio/edit-sfx/p6-cut", type: "output" }, sha256: "e".repeat(64), byteLength: file.size, durationSeconds: 0.5, importedAt: ZERO };
      state.project = { ...state.project, editorAudio: [sound] };
      candidates = [...candidates, { key: "9".repeat(64), label: "Sound · Door slam", kind: "audio", shotId: null, takeRunId: null, ref: sound.ref, durationSeconds: 0.5 }];
      return Response.json({ project: state.project, sound, existed: false }, { status: 201 });
    }
    return new Response(null, { status: 503 });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MODULES });
  context.after(() => runtime.dispose());
  const { EditSequenceEditor } = await runtime.load("@/components/editor/edit-sequence-editor");
  const draw = () => runtime.render(EditSequenceEditor, { project: state.client, keyboard: false, onProjectUpdated: value => { state.client = value; } });
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setTimeout(resolve, 0)); } return draw(); };
  const field = (label, value, tree = draw()) => { const node = renderedNodes(tree, row => row.props["aria-label"] === label)[0]; assert.ok(node, label); node.props.onChange({ target: { value: String(value), checked: value } }); };
  const open = async id => { const node = renderedNodes(draw(), row => row.type === "button" && row.props["aria-controls"] === id)[0]; assert.ok(node, id); await clickRendered(node); return settle(); };
  const writes = () => state.requests.filter(row => row.method === "POST").map(row => row.body);
  await settle();
  return { state, draw, settle, field, open, writes, sequence: () => currentEditSequence(state.editor) };
}

test("Titles adds a title at the playhead on V2 in a palette colour; its inspector rewrites its words and Remove takes it out, each one request", async context => {
  const f = await fixture(context);
  const tree = await f.open("edit-titles");
  assert.match(renderedText(renderedNodes(tree, row => row.props.id === "edit-titles")[0]), /never into a prompt/);
  await clickRendered(renderedButton(renderedNodes(f.draw(), row => row.props["data-title-add"] !== undefined)[0], "Title")); await f.settle();
  const added = f.writes().at(-1).commands;
  assert.equal(added.length, 1);
  assert.deepEqual([added[0].kind, added[0].title.kind, added[0].title.trackId, added[0].title.startFrame, added[0].title.color, added[0].title.text], ["title", "title", "v2", 0, "#FFFFFF", "The cut"]);
  const id = added[0].title.id;
  assert.equal(renderedNodes(f.draw(), row => row.props["data-editor-title"] === id).length, 1, "it is drawn on V2");
  assert.equal(renderedNodes(f.draw(), row => row.props["data-inspector-kind"] === "title").length, 1, "and opened in the title inspector");
  f.field("Title words", "Deep Core\nPart one"); await f.settle();
  await clickRendered(renderedButton(f.draw(), "Apply title")); await f.settle();
  assert.equal(f.writes().at(-1).commands[0].title.text, "Deep Core\nPart one");
  assert.equal(f.sequence().titles[0].text, "Deep Core\nPart one");
  await clickRendered(renderedButton(f.draw(), "Remove")); await f.settle();
  assert.deepEqual(f.writes().at(-1).commands, [{ kind: "title-delete", titleId: id }]);
  assert.deepEqual(f.sequence().titles, []);
  assert.equal(f.state.other.filter(row => row.method !== "GET").length, 0, "nothing but the sequence route was written");
});

test("captions come from the lines the cut's takes speak, in the Voice Library's words, anchored to their clips; a take rendered before the line is not captioned", async context => {
  const line = (runIds, offsetSeconds) => ({ voiceId: "voice-1", offsetSeconds, priorLtxPackageId: null, runIds });
  const shots = [{ ...mkShot({ id: "shot-one", index: 1, label: "The hum", clip: ref("one.mp4"), clipRunId: "run-one" }), voiceLine: line(["run-one"], 1) },
    { ...mkShot({ id: "shot-two", index: 2, label: "After", clip: ref("two.mp4"), clipRunId: "run-two" }), voiceLine: line(["run-other"], 0) }];
  const f = await fixture(context, { project: { shots }, voices: [{ id: "voice-1", characterId: "c", label: "Zero", audio: ref("v.wav"), durationSec: 1.25, note: null, text: "It hums.", createdAt: ZERO, updatedAt: ZERO }] });
  await f.open("edit-titles");
  const captions = () => renderedNodes(f.draw(), row => row.props["data-captions"] !== undefined)[0];
  const words = () => renderedText(captions()).replace(/\s+/g, " ");
  assert.match(words(), /01 The hum adds a caption · “It hums\.”/);
  assert.match(words(), /02 After the cut plays a take rendered before the line/);
  await clickRendered(renderedButton(captions(), "Add 1 caption")); await f.settle();
  const [command] = f.writes().at(-1).commands;
  /* The line starts 1 s into the take; the clip plays the take from its native frame 12, so 12 frames into the clip. */
  assert.deepEqual([command.title.kind, command.title.text, command.title.startFrame, command.title.durationFrames, command.title.anchor, command.title.line],
    ["caption", "It hums.", 12, 30, { instanceId: "hum", offsetFrames: 12 }, { shotId: "shot-one", voiceId: "voice-1" }]);
  assert.deepEqual(f.state.other.filter(row => row.address === "/api/voices").map(row => row.method), ["GET"]);
});

test("the Mixer ducks the music under the voice in one track setting and audio scrub stays a view preference", async context => {
  const f = await fixture(context);
  await f.open("edit-mixer");
  const strip = () => renderedNodes(f.draw(), row => row.props["data-mixer-track"] === "a2")[0];
  f.field("Duck A2 · Music under A3 · Voice", true, strip()); await f.settle();
  f.field("A2 · Music duck depth", -18, strip()); await f.settle();
  await clickRendered(renderedButton(strip(), "Duck it")); await f.settle();
  assert.deepEqual(f.writes().at(-1).commands, [{ kind: "track-settings", trackId: "a2", patch: { duck: { by: ["a3"], gain: 0.126, rampFrames: 6 } } }]);
  assert.deepEqual(f.sequence().tracks.find(row => row.id === "a2").duck, { by: ["a3"], gain: 0.126, rampFrames: 6 });
  const before = f.writes().length;
  f.field("Audio scrub", true); await f.settle();
  assert.equal(f.writes().length, before, "audio scrub writes nothing");
  f.field("Duck A2 · Music under A3 · Voice", false, strip()); await f.settle();
  await clickRendered(renderedButton(strip(), "Stop ducking")); await f.settle();
  assert.deepEqual(f.writes().at(-1).commands, [{ kind: "track-settings", trackId: "a2", patch: { duck: null } }]);
  assert.equal(Object.hasOwn(f.sequence().tracks.find(row => row.id === "a2"), "duck"), false);
});

test("Cut to the beat rolls each join within half a beat onto it in one batch; a film with no song is told why", async context => {
  const song = { ref: ref("song.wav"), name: "Deep pulse", durationSeconds: 10, source: "upload", attachedAt: ZERO, beatGrid: { bpm: 120, offsetSeconds: 0.1 } };
  const f = await fixture(context, { project: { song } });
  const tree = await f.open("edit-beats");
  const joins = renderedNodes(tree, row => row.props["data-beat-joins"] !== undefined)[0];
  /* Beats every 12 frames from frame 2.4 → 2, 14, 26, 38, 50…: the join at 48 is 2 frames from 50. */
  assert.equal(joins.props["data-beat-joins"], 1);
  assert.match(renderedText(joins), /0:02\.00\s+→\s+0:02\.08\s+rolls \+2 f/);
  await clickRendered(renderedButton(joins, "Roll 1 join onto the beat")); await f.settle();
  assert.deepEqual(f.writes().at(-1).commands, [{ kind: "roll", instanceId: "hum", frames: 2, linked: true }]);
  assert.equal(currentEditSequence(f.state.editor).instances.find(row => row.id === "after").startFrame, 50, "the join is on the beat");
  assert.equal(f.state.other.filter(row => row.method !== "GET").length, 0, "the shots' beat-cut was not applied by this press");

  const film = await fixture(context);
  const quiet = await film.open("edit-beats");
  assert.match(renderedText(renderedNodes(quiet, row => row.props["data-beats"] === "no-song")[0]), /no song.*A2 · Music serves music projects/s);
});

test("a sound for A4 is posted once as its exact bytes, the bin is re-read and chosen, and a cut made before A4 adds it in the same edit as the sound", async context => {
  const uploads = [], f = await fixture(context, { uploads });
  await clickRendered(renderedButton(f.draw(), "Sources")); await f.settle();
  const bytes = new Uint8Array([82, 73, 70, 70, 1, 2, 3]);
  const input = renderedNodes(f.draw(), row => row.props["aria-label"] === "Import a sound file for the cut")[0];
  input.props.onChange({ target: { files: [new File([bytes], "Door slam.wav")], value: "" } }); await f.settle(); await f.settle();
  assert.deepEqual(uploads, [bytes], "the file's own bytes, unaltered");
  assert.match(renderedText(f.draw()), /Door slam: imported · SHA-256 eeeeeeeeeeee/);
  await clickRendered(renderedButton(f.draw(), "Import exact source")); await f.settle();
  const insertTrack = renderedNodes(f.draw(), row => row.props["aria-label"] === "Insert source on track")[0];
  assert.equal(insertTrack.props.value, "a4:new", "an imported sound goes to A4, which this cut does not have yet");
  await clickRendered(renderedButton(f.draw(), "Insert at playhead")); await f.settle();
  const [add, insert] = f.writes().at(-1).commands;
  assert.deepEqual([add.kind, add.track.id, add.track.kind, add.track.label], ["add-track", "a4", "audio", "A4 · SFX"]);
  assert.deepEqual([insert.kind, insert.instance.trackId, insert.instance.outFrame], ["insert", "a4", 24000]);
  assert.ok(f.sequence().tracks.some(row => row.id === "a4"));
});
