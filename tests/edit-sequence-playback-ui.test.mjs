/**
 * THE PROGRAM MONITOR'S P6 PLAYBACK, MOUNTED (spec §4.6, §4.7): titles drawn on the canvas on exactly their frames in their
 * own colours; pictures played from proxies, falling back to the full take when a proxy will not play; a REVERSE shuttle
 * drawn from frames WebCodecs decoded out of a real proxy (an H.264 MP4 made by the server's own recipe), with no <video>
 * asked to seek; the skim; the forward shuttle's speed on the decoders; audio scrub; and the trim loop's frames. The
 * decoder and the browser's media are test doubles; the proxy bytes, its sample table and every frame map are real.
 * No GPU. Isolated data (tests/setup.mjs).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";
import { planEditSequence, sampleEditSequence } from "@/lib/projects/edit-sequence";
import { editTitlesAt } from "@/lib/projects/edit-titles";
import { editMediaUrl } from "@/lib/projects/edit-media";
import { resolveFfmpeg } from "@/lib/comfy/ffmpeg";
import { deriveEditProxy } from "@/lib/projects/edit-media-server";

const ref = name => ({ filename: name, subfolder: "synthetic-tests", type: "output" });
const source = (id, sha, patch = {}) => ({ id, label: id, kind: "video", shotId: null, hasAudio: true, ref: ref(`${id}.mp4`), clipRunId: `${id}-run`, sha256: sha.repeat(64).slice(0, 64), byteLength: 100, frameCount: 72, fpsNumerator: 24, fpsDenominator: 1, ...patch });
const track = (id, kind, order) => ({ id, kind, label: id, order, gain: 1, muted: false, solo: false, locked: false });
const clip = (id, sourceId, trackId, startFrame, extra = {}) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, ...extra });
function context2d() {
  return { globalCompositeOperation: "source-over", globalAlpha: 1, fillStyle: "black", strokeStyle: "black", lineWidth: 1, font: "", textAlign: "left", textBaseline: "top", lineJoin: "miter",
    draws: [], fills: [], texts: [], fillRect(...args) { this.fills.push(args); }, drawImage(media, ...args) { this.draws.push({ media, args }); },
    save() {}, restore() {}, measureText(text) { return { width: text.length * 10 }; }, fillText(text, x, y) { this.texts.push({ text, x, y, fill: this.fillStyle, font: this.font, alpha: this.globalAlpha }); }, strokeText() {} };
}
function media(id) {
  let seconds = 0;
  return { id, readyState: 2, seeking: false, paused: true, videoWidth: 1920, videoHeight: 1080, volume: 1, playbackRate: 1, seeks: [], plays: 0, pauses: 0,
    get currentTime() { return seconds; }, set currentTime(value) { seconds = value; this.seeks.push(value); }, load() {}, pause() { this.paused = true; this.pauses++; }, play() { this.paused = false; this.plays++; return Promise.resolve(); } };
}
async function fixture(context, sequence, props = {}) {
  const rafs = new Map(), mediaById = new Map();
  let serial = 0;
  const keys = ["requestAnimationFrame", "cancelAnimationFrame", "document", "AudioContext", "window", "VideoDecoder", "EncodedVideoChunk", "createImageBitmap"];
  const old = Object.fromEntries(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const canvasContext = context2d(), canvas = { dataset: {}, getContext: () => canvasContext, focus() {} };
  class Mixer { constructor() { this.currentTime = 0; this.destination = {}; } resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
    createMediaElementSource() { return { connect() {} }; } createGain() { return { gain: { setValueAtTime() {} }, connect() {}, disconnect() {} }; } }
  const define = (key, value) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  define("requestAnimationFrame", callback => { const id = ++serial; rafs.set(id, callback); return id; });
  define("cancelAnimationFrame", id => rafs.delete(id));
  define("AudioContext", Mixer);
  define("document", { createElement() { const drawing = context2d(); return { width: 0, height: 0, getContext: () => drawing, drawing }; } });
  for (const [key, value] of Object.entries(props.globals ?? {})) define(key, value);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-sequence-preview"] });
  context.after(() => { runtime.dispose(); for (const [key, descriptor] of Object.entries(old)) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const { EditSequencePreview } = await runtime.load("@/components/editor/edit-sequence-preview");
  const plan = planEditSequence(sequence), state = { frame: props.frame ?? 0, playing: false, ...props.state };
  const draw = () => {
    const tree = runtime.render(EditSequencePreview, { sequence, plan, frame: state.frame, playing: state.playing, source: null, onFrame: value => { state.frame = value; }, onPlaying: value => { state.playing = value; },
      onMarkIn() {}, onMarkOut() {}, projectId: "project-p6", ...props.preview, ...state.preview });
    renderedNodes(tree, node => node.type === "canvas")[0].props.ref.current = canvas;
    for (const node of renderedNodes(tree, node => node.props["data-editor-video"] || node.props["data-editor-audio"])) {
      const id = node.props["data-editor-video"] ?? node.props["data-editor-audio"];
      if (!mediaById.has(id)) mediaById.set(id, media(id));
      node.props.ref(mediaById.get(id));
    }
    return tree;
  };
  const settle = async (rounds = 3) => {
    for (let at = 0; at < rounds; at++) {
      draw(); await runtime.flushEffects();
      for (const [id, callback] of [...rafs.entries()]) { rafs.delete(id); callback(0); }
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return draw();
  };
  await settle();
  /* One render and its effects, with no animation frame run; then the animation frames waiting, run once. */
  const commit = async () => { const tree = draw(); await runtime.flushEffects(); return tree; };
  const frames = () => { for (const [id, callback] of [...rafs.entries()]) { rafs.delete(id); callback(0); } };
  return { draw, settle, commit, frames, state, canvas, canvasContext, mediaById, plan };
}

/* A decoder that plays in real time on `clock`, as a browser's does: its time moves while it is not paused. */
function playsOn(element, clock) {
  let base = element.currentTime, at = clock();
  const current = () => element.paused ? base : base + (clock() - at) / 1000 * element.playbackRate;
  Object.defineProperty(element, "currentTime", { configurable: true, get: current, set(value) { base = value; at = clock(); element.seeks.push(value); } });
  element.play = () => { base = current(); at = clock(); element.paused = false; element.plays++; return Promise.resolve(); };
  element.pause = () => { base = current(); at = clock(); element.paused = true; element.pauses++; };
}

test("the clock keeps real time while playing: a new onFrame every render and its own frame committed late never set it back", async context => {
  /* Take 6's cut in Chrome through the owner's tunnel (2026-11-22): the clock ran at 82-86% of real time while the
     decoders played at 100%, because each render's new onFrame restarted it from the last committed frame; every
     ~0.7 s the drift paused everything and sought back ("buffering" 47 times in 45 s). */
  const real = performance.now; let now = 10_000; performance.now = () => now; context.after(() => { performance.now = real; });
  const sequence = { version: 1, id: "clock", name: "Clock", fps: 24, width: 1920, height: 1080, sources: [source("one", "d", { frameCount: 240 }), source("two", "e", { frameCount: 240 })],
    tracks: [track("v1", "video", 0), track("a1", "audio", 1)],
    instances: [clip("shot", "one", "v1", 0, { outFrame: 240 }), clip("sound", "two", "a1", 0, { outFrame: 240 })] };
  const f = await fixture(context, sequence, { preview: { proxy: true } });
  for (const element of f.mediaById.values()) playsOn(element, () => now);
  f.state.playing = true; await f.commit();
  /* One second in 50 ms steps, as a browser draws: the clock ticks, then the editor renders the monitor again with a new
     onFrame; every third step React first commits the clock's previous frame, after it already emitted the next. */
  for (let step = 1; step <= 20; step++) {
    now += 50; f.frames();
    if (step % 3 === 0 && f.state.frame > 0) { const emitted = f.state.frame; f.state.frame = emitted - 1; await f.commit(); f.state.frame = emitted; }
    await f.commit();
  }
  assert.equal(f.state.frame, 24, "one second of playback is 24 frames at 24 fps, not the 20 a clock restarted every render reaches");
  const picture = f.mediaById.get("shot"), sound = f.mediaById.get("sound");
  const back = element => element.seeks.filter((value, index) => index > 0 && value < element.seeks[index - 1]).length;
  assert.equal(back(picture) + back(sound), 0, `no decoder sought back to wait for the clock (picture ${picture.seeks.map(v => v.toFixed(3))}, sound ${sound.seeks.map(v => v.toFixed(3))})`);
  assert.equal(picture.paused || sound.paused, false, "both still playing");
});

test("sounds, and pictures from their full takes, are asked for only near the playhead; proxies load anyway", async context => {
  /* 32 clip sounds, each a ~25 MB full take, all preloading at once pulled ~1 GB through the owner's tunnel on each visit
     to take 6's cut (2026-11-22). An instance loads from 8 s before its pre-roll to its end. Far ones have NO source: on
     preload="metadata" 30 far sounds each opened and aborted a request, and the sound Play needed waited 6.3 s behind them
     (deploy 179, measured in Chrome). */
  const count = 10, sources = Array.from({ length: count }, (_, at) => source(`s${at}`, "0123456789abcdef"[at]));
  const sequence = { version: 1, id: "near", name: "Near", fps: 24, width: 1920, height: 1080, sources, tracks: [track("v1", "video", 0), track("a1", "audio", 1)],
    instances: sources.flatMap((row, at) => [clip(`v${at}`, row.id, "v1", at * 48), clip(`a${at}`, row.id, "a1", at * 48)]) };
  const asked = (tree, kind) => Object.fromEntries(renderedNodes(tree, node => node.props[`data-editor-${kind}`]).map(node =>
    [node.props[`data-editor-${kind}`], node.props.src ? node.props.preload : `${node.props.preload}, no source`]));
  const f = await fixture(context, sequence, { preview: { proxy: true } });
  /* At frame 0, 8 s ahead reaches frame 192: the clips starting at 0, 48, 96, 144 and 192. */
  const window = from => at => at * 48 + 48 > from && at * 48 <= from + 192 ? "auto" : "none, no source";
  let tree = await f.settle();
  assert.deepEqual(asked(tree, "audio"), Object.fromEntries(sources.map((_, at) => [`a${at}`, window(0)(at)])));
  assert.deepEqual(Object.values(asked(tree, "video")), sources.map(() => "auto"), "a proxy is small: every picture loads");
  f.state.frame = 300; tree = await f.settle();
  assert.deepEqual(asked(tree, "audio"), Object.fromEntries(sources.map((_, at) => [`a${at}`, window(288)(at)])), "one second of sequence on, the window has moved with the playhead");
  f.state.preview = { proxy: false }; tree = await f.settle();
  assert.deepEqual(asked(tree, "video"), Object.fromEntries(sources.map((_, at) => [`v${at}`, window(288)(at)])), "played from their full takes, pictures are asked for near the playhead like sounds");
});

test("titles are drawn on the program canvas on exactly their frames, in their own colours, and an end card over black is not a gap", async context => {
  const sequence = { version: 1, id: "titles", name: "Titles", fps: 24, width: 1920, height: 1080, sources: [source("one", "a")], tracks: [track("v1", "video", 0), track("v2", "video", 1)],
    instances: [clip("shot", "one", "v1", 0)], titles: [
      { id: "name", kind: "lower-third", trackId: "v2", text: "Bandwidth\nSignal keeper", startFrame: 10, durationFrames: 6, color: "#C8501E", background: "#101418" },
      { id: "end", kind: "end-card", trackId: "v2", text: "The end", startFrame: 48, durationFrames: 12, color: "#FFFFFF" }] };
  const f = await fixture(context, sequence, { frame: 0 });
  for (const frame of [9, 10, 15, 16, 47, 48, 59]) {
    f.state.frame = frame; f.canvasContext.texts.length = 0; await f.settle();
    const expected = editTitlesAt(sequence, frame).map(row => row.title.id);
    assert.equal(f.canvas.dataset.titles, String(expected.length), `frame ${frame}`);
    const drawn = f.canvasContext.texts.map(row => row.text);
    if (expected.includes("name")) assert.deepEqual(drawn, ["Bandwidth", "Signal keeper"], "two lines, as typed");
    else if (expected.includes("end")) assert.deepEqual(drawn, ["The end"]);
    else assert.deepEqual(drawn, []);
    if (expected.length) assert.equal(f.canvasContext.texts[0].fill, sequence.titles.find(row => row.id === expected[0]).color);
  }
  f.state.frame = 50; const tree = await f.settle();
  assert.equal(renderedNodes(tree, node => node.props["data-preview-state"] === "gap").length, 0, "the end card is the picture there");
});

test("a 1920x1088 take covers the 1920x1080 Program canvas exactly as the master crops it, and a portrait take is still contained (the pillarbox, 2026-11-23)", async context => {
  /* The canvas contained every take, as the master did, so the two agreed on 7-column black bars down both sides. */
  const surfaces = [];
  const document = { createElement() { const drawing = context2d(); surfaces.push(drawing); return { width: 0, height: 0, getContext: () => drawing, drawing }; } };
  const sequence = { version: 1, id: "fit", name: "Fit", fps: 24, width: 1920, height: 1080, sources: [source("one", "a")], tracks: [track("v1", "video", 0)], instances: [clip("shot", "one", "v1", 0)] };
  const f = await fixture(context, sequence, { frame: 5, globals: { document } });
  const drawn = async (width, height, frame) => {
    const picture = f.mediaById.get("shot");
    picture.videoWidth = width; picture.videoHeight = height; surfaces.length = 0; f.state.frame = frame; await f.settle();
    const draws = surfaces.flatMap(surface => surface.draws);
    assert.equal(f.canvas.dataset.presentedFrame, String(frame), "the frame was painted");
    assert.equal(draws.at(-1)?.media, picture);
    return draws.at(-1).args;
  };
  assert.deepEqual(await drawn(1920, 1088, 6), [0, 4, 1920, 1080, 0, 0, 1920, 1080], "the take's centre 1080 rows, edge to edge: no bars");
  assert.deepEqual(await drawn(1088, 1920, 7), [0, 0, 1088, 1920, 654, 0, 612, 1080], "a portrait take: all of it, centred, with bars");
});

test("pictures play from their proxies, a proxy that will not play falls back to the full take, and L's speed reaches the decoders", async context => {
  const sequence = { version: 1, id: "proxy", name: "Proxy", fps: 24, width: 1920, height: 1080, sources: [source("one", "c")], tracks: [track("v1", "video", 0)], instances: [clip("shot", "one", "v1", 0)] };
  const f = await fixture(context, sequence, { preview: { proxy: true } });
  const video = () => renderedNodes(f.draw(), node => node.props["data-editor-video"] === "shot")[0];
  assert.equal(video().props.src, editMediaUrl("project-p6", "c".repeat(64), "proxy"));
  video().props.onError(); await f.settle();
  assert.match(video().props.src, /\/api\/comfy\/view\?.*editSource=c{64}/, "the full take, after its proxy failed");
  f.state.playing = true; f.state.preview = { proxy: true, rate: 2 }; await f.settle();
  assert.equal(f.mediaById.get("shot").playbackRate, 2);
  assert.equal(renderedNodes(f.draw(), node => node.props["data-shuttle"] === "forward").length, 1, "the monitor says it is shuttling");
});

test("J runs backwards on frames WebCodecs decoded from a real proxy, exact to the native frame, without seeking a <video>", async context => {
  /* A real proxy: a numbered 72-frame source through the server's own proxy recipe (a keyframe every 24 frames). */
  const dir = await mkdtemp(path.join(os.tmpdir(), "p6-proxy-")), file = path.join(dir, "source.mp4");
  await promisify(execFile)(await resolveFfmpeg(), ["-nostdin", "-n", "-f", "lavfi", "-i", "nullsrc=s=320x180:r=24,geq=lum='16+2*N':cb=128:cr=128", "-frames:v", "72", "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2", "-pix_fmt", "yuv420p", file]);
  const proxyBytes = await deriveEditProxy(file, { fpsNumerator: 24, fpsDenominator: 1, frameCount: 72 });
  const decoded = [], fetched = [];
  class VideoDecoder {
    static async isConfigSupported(config) { return { supported: /^avc1\./.test(config.codec) && config.description.length > 0, config }; }
    constructor(init) { this.init = init; this.chunks = []; }
    configure(config) { this.config = config; }
    decode(chunk) { this.chunks.push(chunk); }
    async flush() { assert.equal(this.chunks[0].type, "key", "every decode starts on a keyframe"); for (const chunk of this.chunks) { decoded.push(chunk.timestamp / 1000); this.init.output({ timestamp: chunk.timestamp, close() {} }); } }
    close() {}
  }
  class EncodedVideoChunk { constructor(init) { Object.assign(this, init); } }
  const sha = "d".repeat(64);
  context.mock.method(globalThis, "fetch", async url => { fetched.push(String(url)); return new Response(proxyBytes); });
  const sequence = { version: 1, id: "reverse", name: "Reverse", fps: 24, width: 1920, height: 1080, sources: [source("one", "d")], tracks: [track("v1", "video", 0)], instances: [clip("shot", "one", "v1", 0, { inFrame: 10, outFrame: 70 })] };
  const f = await fixture(context, sequence, { frame: 40, preview: { proxy: true }, globals: { window: {}, VideoDecoder, EncodedVideoChunk, createImageBitmap: async frame => ({ width: 960, height: 540, nativeFrame: Math.round(frame.timestamp / 1000), close() {} }) } });
  await f.settle(6);
  assert.deepEqual(fetched, [editMediaUrl("project-p6", sha, "proxy")], "the proxy is read once");
  const picture = f.mediaById.get("shot"), seeks = picture.seeks.length;
  f.state.preview = { proxy: true, reverse: true };
  for (let frame = 40; frame >= 10; frame -= 3) {
    f.state.frame = frame; f.canvasContext.draws.length = 0; await f.settle(4);
    const expected = sampleEditSequence(f.plan, frame).video[0].layers[0].sourceFrame;
    const surface = f.canvasContext.draws.at(-1);
    assert.equal(f.canvas.dataset.decoder, "webcodecs", `frame ${frame}`);
    assert.equal(f.canvas.dataset.presentedFrame, String(frame));
    assert.deepEqual(JSON.parse(f.canvas.dataset.decodedSources), [{ instanceId: "shot", requestedSourceFrame: expected, decodedSourceFrame: expected }]);
    assert.ok(surface, "a picture was composited");
  }
  assert.equal(picture.seeks.length, seeks, "no <video> was asked to seek while shuttling backwards");
  assert.ok(decoded.includes(24) && decoded.includes(0) && decoded.includes(48), "it decoded whole seconds from their keyframes, the earlier one ahead of the playhead");
  assert.equal(renderedNodes(f.draw(), node => node.props["data-shuttle"] === "reverse").length, 1);
});

test("the skim shows the sprite cell of the native frame under the pointer, and audio scrub plays a moment of the mix when the paused playhead moves", async context => {
  const sequence = { version: 1, id: "skim", name: "Skim", fps: 24, width: 1920, height: 1080, sources: [source("one", "e", { frameCount: 121 })], tracks: [track("v1", "video", 0), track("a1", "audio", 0)],
    instances: [clip("shot", "one", "v1", 0), clip("sound", "one", "a1", 0)] };
  const f = await fixture(context, sequence, { frame: 5, preview: { skim: { source: sequence.sources[0], nativeFrame: 37, label: "one" } } });
  const skim = renderedNodes(f.draw(), node => node.props["data-skim"] !== undefined)[0];
  assert.equal(skim.props["data-skim"], 36, "every second frame is in the sprite: frame 37 shows 36");
  const sound = f.mediaById.get("sound"), plays = sound.plays;
  f.state.frame = 8; await f.settle();
  assert.equal(sound.plays, plays, "without audio scrub, moving the paused playhead plays nothing");
  f.state.preview = { scrubAudio: true }; f.state.frame = 12; await f.settle();
  assert.equal(sound.paused, false, "the sound under the playhead plays");
  assert.equal(sound.seeks.at(-1), sampleEditSequence(f.plan, 12).audio.find(row => row.instanceId === "sound").sourceSeconds);
  await new Promise(resolve => setTimeout(resolve, 250));
  assert.equal(sound.paused, true, "for about a frame, then it stops");
});

test("the trim loop runs the outgoing side up to its frame, then the incoming side on from its frame, a second each", async () => {
  const { editTrimLoopFrame } = await import("@/lib/projects/edit-media");
  const side = { source: source("one", "f", { frameCount: 100 }), frame: 50, label: "Out" };
  assert.deepEqual(editTrimLoopFrame("left", side, -1), { frame: 26, playing: true });
  assert.deepEqual(editTrimLoopFrame("left", side, -0.5), { frame: 38, playing: true });
  assert.deepEqual(editTrimLoopFrame("left", side, 0.25), { frame: 50, playing: false }, "then holds its last frame");
  assert.deepEqual(editTrimLoopFrame("right", side, -0.25), { frame: 50, playing: false }, "the incoming side waits on its first frame");
  assert.deepEqual(editTrimLoopFrame("right", side, 0.5), { frame: 62, playing: true });
  assert.deepEqual(editTrimLoopFrame("right", { ...side, frame: 95 }, 0.9), { frame: 99, playing: true }, "never past the take's last frame");
});

test("timeline thumbnails decode from each source's proxy, and read its full take only when the proxy will not load", async context => {
  /* Three 160x90 pictures from each FULL take loaded every take in full: ~800 MB for take 6's 32-shot cut on each visit,
     through the owner's tunnel, beside the monitor's own decoders (2026-11-22). */
  const loads = [], failing = new Set();
  class FakeVideo {
    constructor() { this.listeners = {}; this.videoWidth = 960; this.videoHeight = 544; this.time = 0; this.src = ""; this.muted = false; this.playsInline = false; this.preload = ""; }
    addEventListener(name, listener) { (this.listeners[name] ??= []).push(listener); }
    removeEventListener(name, listener) { this.listeners[name] = (this.listeners[name] ?? []).filter(row => row !== listener); }
    fire(name) { for (const listener of [...(this.listeners[name] ?? [])]) listener(); }
    load() { if (!this.src) return; const url = this.src; loads.push(url); setTimeout(() => this.fire([...failing].some(part => url.includes(part)) ? "error" : "loadeddata"), 0); }
    get currentTime() { return this.time; }
    set currentTime(value) { this.time = value; setTimeout(() => this.fire("seeked"), 0); }
    pause() {}
    removeAttribute(name) { if (name === "src") this.src = ""; }
  }
  const old = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: { createElement: kind => kind === "video" ? new FakeVideo()
    : { width: 0, height: 0, getContext: () => ({ fillStyle: "", fillRect() {}, drawImage() {} }), toDataURL: () => `data:image/jpeg;from=${loads.at(-1)}` } } });
  context.after(() => { if (old) Object.defineProperty(globalThis, "document", old); else delete globalThis.document; });
  const read = async projectId => {
    const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/use-source-thumbnails"] });
    context.after(() => runtime.dispose());
    const { useSourceThumbnails } = await runtime.load("@/components/editor/use-source-thumbnails");
    const sources = [source("one", "a"), source("two", "b")];
    let seen = {};
    const Probe = props => { seen = useSourceThumbnails(props.sources, props.projectId); return null; };
    runtime.render(Probe, { sources, projectId }); await runtime.flushEffects();
    for (let tries = 0; tries < 60 && Object.keys(seen).length < 2; tries++) { await new Promise(resolve => setTimeout(resolve, 50)); runtime.render(Probe, { sources, projectId }); }
    return { seen, sources };
  };
  failing.add(`sha256=${"b".repeat(64)}&kind=proxy`);
  const { seen, sources } = await read("project-p6");
  const full = row => `/api/comfy/view?filename=${row.id}.mp4&subfolder=synthetic-tests&type=output&editSource=${row.sha256}`;
  assert.deepEqual(loads, [editMediaUrl("project-p6", sources[0].sha256, "proxy"), editMediaUrl("project-p6", sources[1].sha256, "proxy"), full(sources[1])],
    "each proxy first; the full take only for the source whose proxy would not load");
  assert.equal(seen[sources[0].sha256].length, 3); assert.ok(seen[sources[0].sha256].every(url => url.includes("kind=proxy")), "drawn from the proxy");
  assert.equal(seen[sources[1].sha256].length, 3); assert.ok(seen[sources[1].sha256].every(url => url.includes("editSource=")), "drawn from the full take");
  loads.length = 0; failing.clear();
  await read(null);
  assert.deepEqual(loads, sources.map(full), "with no project to name a proxy, the full takes, as before");
});
