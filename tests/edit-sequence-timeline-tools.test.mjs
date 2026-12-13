/**
 * THE TIMELINE'S POINTER ZONES AND TOOLS (spec §4.2, P5), on the real component: on the picture track Select is magnetic
 * (an edge ripples, the grip on a cut rolls, a clip drops at another cut), Y slips and U slides, and each gesture sends
 * one exact trim command through the same owner as every other edit. While a drag lasts the trim monitor gets the two
 * frames either side of the edit; nothing is saved until the pointer is released, and a cancelled drag saves nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { applyEditSequenceCommand, planEditSequence } from "@/lib/projects/edit-sequence";

const source = { id: "take", label: "Take", kind: "video", shotId: "shot", hasAudio: true, ref: { filename: "take.mp4", subfolder: "tools", type: "output" }, clipRunId: "run",
  sha256: "a".repeat(64), byteLength: 100, frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 };
const track = (id, kind, order) => ({ id, kind, label: id.toUpperCase(), order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, trackId, startFrame, inFrame, outFrame, linkedId) => ({ id, sourceId: "take", trackId, startFrame, inFrame, outFrame, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId });

async function timeline(context) {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-sequence-timeline"] });
  context.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  context.after(() => runtime.dispose());
  const { EditSequenceTimeline } = await runtime.load("@/components/editor/edit-sequence-timeline");
  const state = { sequence: { version: 1, id: "tools", name: "Tools", fps: 24, width: 1920, height: 1080, sources: [source], tracks: [track("v1", "video", 0), track("a1", "audio", 0)],
    instances: [clip("one", "v1", 0, 24, 72, "g1"), clip("one-snd", "a1", 0, 24, 72, "g1"), clip("two", "v1", 48, 12, 60, "g2"), clip("two-snd", "a1", 48, 12, 60, "g2")] },
    preview: null, commits: [], trims: [] };
  const draw = () => {
    const visible = (state.preview ?? []).reduce(applyEditSequenceCommand, state.sequence);
    return runtime.render(EditSequenceTimeline, { sequence: visible, plan: planEditSequence(visible), frame: 0, selectedId: null, busy: false, linkedEdits: true, onLinkedEdits() {}, onFrame() {}, onSelect() {},
      onPreview: value => { state.preview = value; }, onTrim: value => state.trims.push(value),
      onCommands: async commands => { state.commits.push(commands); state.sequence = commands.reduce(applyEditSequenceCommand, state.sequence); return true; } });
  };
  const capture = { setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {} };
  const event = x => ({ button: 0, pointerId: 1, clientX: x, clientY: 0, currentTarget: capture, stopPropagation() {} });
  const node = predicate => renderedNodes(draw(), predicate)[0];
  const drag = (predicate, to, cancel = false) => {
    node(predicate).props.onPointerDown(event(0)); node(predicate).props.onPointerMove(event(to));
    if (cancel) node(predicate).props.onPointerCancel(event(to)); else node(predicate).props.onPointerUp(event(to));
  };
  draw();
  node(row => row.props["aria-label"] === "Snap to cuts playhead and beats").props.onChange({ target: { checked: false } });
  const tool = name => node(row => row.type === "button" && row.props["aria-label"] === name).props.onClick();
  const spans = () => planEditSequence(state.sequence).tracks.flatMap(row => row.entries).map(entry => [entry.instance.id, entry.startFrame, entry.endFrame, entry.instance.inFrame, entry.instance.outFrame]);
  return { state, drag, tool, spans, node };
}

test("Select on the picture track: an edge ripples, the cut's grip rolls, and a clip dropped at another cut moves there", async context => {
  const t = await timeline(context);
  /* 35 px at 70 px a second is 12 frames. */
  t.drag(row => row.props["aria-label"] === "Trim Out Take" && row.type === "span", -35);
  assert.deepEqual(t.state.commits.at(-1), [{ kind: "ripple-trim", instanceId: "one", edge: "out", frames: -12, linked: true }]);
  assert.deepEqual(t.spans(), [["one-snd", 0, 36, 24, 60], ["two-snd", 36, 84, 12, 60], ["one", 0, 36, 24, 60], ["two", 36, 84, 12, 60]], "what follows moved, sound with picture");
  const views = t.state.trims.filter(Boolean);
  assert.ok(views.length > 0, "the trim monitor saw the drag");
  assert.deepEqual([views.at(-1).left.frame, views.at(-1).right.frame], [59, 12], "the outgoing's new last frame beside the incoming's first");
  assert.equal(t.state.trims.at(-1), null, "and is put away when the drag ends");
  t.drag(row => row.props["data-editor-cut"] === "one", 35);
  assert.deepEqual(t.state.commits.at(-1), [{ kind: "roll", instanceId: "one", frames: 12, linked: true }]);
  assert.deepEqual(t.spans().filter(row => !row[0].endsWith("snd")), [["one", 0, 48, 24, 72], ["two", 48, 84, 24, 60]], "the cut moved; the total did not");
  t.drag(row => row.props["data-editor-instance"] === "two", -140);
  assert.deepEqual(t.state.commits.at(-1), [{ kind: "rearrange", instanceId: "two", beforeId: "one", linked: true }]);
  assert.deepEqual(t.spans().filter(row => !row[0].endsWith("snd")).map(row => row.slice(0, 3)), [["two", 0, 36], ["one", 36, 84]]);
  const saved = t.state.commits.length;
  t.drag(row => row.props["data-editor-instance"] === "two", 140, true);
  assert.equal(t.state.commits.length, saved, "a cancelled drag saves nothing");
  assert.equal(t.state.preview, null, "and leaves no draft on screen");
});

test("Y slips and U slide; each is one exact command and the frames the edit lands on are what it promised", async context => {
  const t = await timeline(context);
  t.tool("Slip tool");
  t.drag(row => row.props["data-editor-instance"] === "one", 35);
  assert.deepEqual(t.state.commits.at(-1), [{ kind: "slip", instanceId: "one", frames: -12, linked: true }], "dragging right shows earlier frames");
  assert.deepEqual(t.spans().find(row => row[0] === "one"), ["one", 0, 48, 12, 60]);
  t.tool("Slide tool");
  t.drag(row => row.props["data-editor-instance"] === "two", -35);
  assert.deepEqual(t.state.commits.at(-1), [{ kind: "slide", instanceId: "two", frames: -12, linked: true }]);
  assert.deepEqual(t.spans().filter(row => !row[0].endsWith("snd")), [["one", 0, 36, 12, 48], ["two", 36, 84, 12, 60]]);
  t.tool("Blade split tool");
  assert.equal(t.node(row => row.props["aria-label"] === "Multitrack sequence timeline").props["data-timeline-tool"], "blade");
});

/*
 * A MUTED CLIP IS NOT A TAKE WITH NO SOUND (owner decision A, 2026-11-23): a new cut starts each clip's generated sound at
 * gain 0, and a waveform drawn at its gain would be a flat line. So a clip at gain 0 is drawn at full level, faint, and says
 * Muted; any other gain is drawn at that gain.
 */
test("a sound clip at gain 0 draws its waveform at full level, faint, and says Muted; at 0.5 it is drawn at half", async context => {
  const sha256 = "7".repeat(64), take = { ...source, sha256 };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-sequence-timeline"] });
  const asked = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const address = new URL(String(url), "http://sandbox");
    assert.equal(init.method ?? "GET", "GET", "the timeline only reads");
    asked.push(`${address.pathname}?${address.searchParams.get("kind")}`);
    /* The server's peaks of the take's sound: a bin each hundredth of a second, rising across the four seconds. */
    const bins = Buffer.from(Array.from({ length: 400 }, (_, n) => 40 + Math.floor(n / 2)));
    return Response.json({ version: "m1", sha256, sampleRate: 48000, samples: 4 * 48000, perSecond: 100, peaks: bins.toString("base64") });
  });
  context.after(() => runtime.dispose());
  const { EditSequenceTimeline } = await runtime.load("@/components/editor/edit-sequence-timeline");
  const sequence = { version: 1, id: "waves", name: "Waves", fps: 24, width: 1920, height: 1080, sources: [take],
    tracks: [track("v1", "video", 0), track("a1", "audio", 0), track("a2", "audio", 1), track("a3", "audio", 2)],
    instances: [clip("pic", "v1", 0, 0, 48, "g"), { ...clip("muted", "a1", 0, 0, 48, "g"), gain: 0 }, clip("kept", "a2", 0, 0, 48, "k"), { ...clip("half", "a3", 0, 0, 48, "h"), gain: 0.5 }] };
  const draw = () => runtime.render(EditSequenceTimeline, { sequence, plan: planEditSequence(sequence), frame: 0, selectedId: null, busy: false, linkedEdits: true, projectId: "p-waves",
    onLinkedEdits() {}, onFrame() {}, onSelect() {}, onPreview() {}, onTrim() {}, onCommands: async () => true });
  const clipOf = (id) => renderedNodes(draw(), row => row.props["data-editor-instance"] === id)[0];
  for (let i = 0; i < 20 && !renderedNodes(clipOf("muted"), row => row.type === "svg").length; i++) { draw(); await runtime.flushEffects(); }
  const points = (id) => renderedNodes(clipOf(id), row => row.type === "polygon")[0].props.points;
  const heights = (id) => points(id).split(" ").slice(0, 96).map(pair => 16 - Number(pair.split(",")[1]));
  assert.ok(heights("muted").every(height => height > 0), "drawn at full level, never flat");
  assert.equal(points("muted"), points("kept"), "exactly as the same stretch at gain 1");
  assert.ok(heights("half").every((height, n) => height < heights("kept")[n]), "a clip at 0.5 is drawn lower");
  const muted = renderedNodes(clipOf("muted"), row => row.props["data-waveform-muted"] !== undefined)[0];
  assert.ok(muted, "and marked muted");
  assert.match(renderedText(muted), /^\s*Muted\s*$/);
  assert.ok(renderedNodes(muted, row => typeof row.props.className === "string" && row.props.className.includes("opacity-30")).length, "faint");
  assert.equal(renderedNodes(clipOf("kept"), row => row.props["data-waveform-muted"] !== undefined).length, 0);
  assert.equal(renderedNodes(clipOf("half"), row => row.props["data-waveform-muted"] !== undefined).length, 0);
  assert.deepEqual([...new Set(asked)], ["/api/projects/p-waves/edit-sequence/media?peaks"], "the peaks, read once");
});

/* M ON A TRACK SAYS WHAT IT DID (owner, 2026-12-08, paraphrased: the M button does nothing). It always muted the track (preview
   and export read `editSequencePlayingTracks`), but an M that is on looked exactly like one that is off, and the lane it
   silenced looked the same as before. The press now shows its state, and the muted lane fades and says why. */
test("M mutes its track in one edit, shows that it is on, and fades the lane it silenced", async context => {
  const t = await timeline(context);
  const m = () => t.node(row => row.type === "button" && row.props["aria-label"] === "A1 muted");
  const lane = () => t.node(row => row.props["data-editor-track"] === "a1");
  assert.equal(m().props["aria-pressed"], false);
  assert.equal(lane().props["data-track-muted"], undefined);
  m().props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(t.state.commits.at(-1), [{ kind: "track-settings", trackId: "a1", patch: { muted: true } }]);
  assert.equal(m().props["aria-pressed"], true, "the M says it is on");
  assert.notEqual(m().props.className, t.node(row => row.type === "button" && row.props["aria-label"] === "A1 solo").props.className, "and looks it, beside an S that is off");
  assert.equal(lane().props["data-track-muted"], "");
  assert.match(lane().props.className, /opacity-40/);
  assert.match(lane().props.title, /A1 is muted: it does not play or export/);
});
