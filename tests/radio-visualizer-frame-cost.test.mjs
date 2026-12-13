/**
 * THE RADIO'S VISUALIZER KEEPS ITS FRAME BUDGET (owner, 2026-11-16: "we got some lag on the eq... it was solid before").
 *
 * Measured on the GB10 in headless Chromium with the deck open and a track playing: 21 fps while the main thread sat 86%
 * idle, so the frame was waiting on the GPU. The first fix (no mask over the canvas, no repainting glow animation, no
 * backdrop blur behind the deck) moved nothing: 18 fps after against 19 before. A bisect then switched one suspect
 * off at a time. Hiding the canvas, unclipping its box, and removing every CSS blur, shadow and animation in the
 * deck all stayed at 21. Forcing ctx.shadowBlur to 0 gave 59. Every draw made under a shadow blur is its own GPU blur
 * pass, and the deck made about 540 a frame. The star streaks and the rings, stroked under "lighter", were the cost:
 * removing their blur alone gave 55. Their glow is now drawn as plain strokes (lib/radio/visualizer-glow.ts).
 * Emulated in the live deck before it was written, that gave 60 fps against 21, and the deck reads the same.
 *
 * The tests below run the component's real draw loop against a recording canvas and count what each frame asks the
 * GPU to blur. The CSS checks at the end are kept as hygiene, not as the measured cause.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";
import { GLOW_PASSES, rectGlow, strokeGlow } from "../lib/radio/visualizer-glow.ts";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const radio = readFileSync(new URL("../components/radio-player.tsx", import.meta.url), "utf8");

/** A 2D context that records every fill and stroke with the shadow blur and compositing in force when it was made. */
function recordingContext() {
  const draws = [];
  const state = { shadowBlur: 0, shadowColor: "transparent", globalCompositeOperation: "source-over", globalAlpha: 1, lineWidth: 1, lineCap: "butt", fillStyle: "#000", strokeStyle: "#000", font: "" };
  const stack = [];
  const gradient = () => ({ addColorStop() {} });
  const record = (op) => function () { draws.push({ op, blur: state.shadowBlur, comp: state.globalCompositeOperation }); };
  const ctx = {
    draws,
    save() { stack.push({ ...state }); },
    restore() { Object.assign(state, stack.pop() ?? {}); },
    clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, ellipse() {}, roundRect() {}, translate() {}, rotate() {},
    fillText() {},
    createLinearGradient: gradient, createRadialGradient: gradient,
    fill: record("fill"), fillRect: record("fillRect"), stroke: record("stroke"),
  };
  for (const key of Object.keys(state)) Object.defineProperty(ctx, key, { get: () => state[key], set: (v) => { state[key] = v; }, enumerable: true });
  return ctx;
}

/** Mounts the real RadioPlayer, opens its deck onto a recording canvas, and returns a frame stepper. */
async function openDeck(t) {
  const queue = [];
  let clock = 1000;
  t.mock.method(performance, "now", () => clock);
  const values = new Map();
  const restored = [];
  class Audio { constructor() { this.src = ""; this.paused = true; this.currentTime = 0; this.duration = 20; } addEventListener() {} play() { return Promise.resolve(); } pause() {} }
  const globals = {
    window: {}, document: { addEventListener() {}, removeEventListener() {}, documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } } },
    localStorage: { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) },
    Audio, requestAnimationFrame: (cb) => { queue.push(cb); return queue.length; }, cancelAnimationFrame() {},
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    restored.push(() => (old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]));
  }
  t.mock.method(globalThis, "fetch", async () => Response.json({ tracks: [{ title: "First track", url: "/first.mp3" }] }));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/radio-player"] });
  t.after(() => { runtime.dispose(); for (const reset of restored) reset(); });
  const { RadioPlayer } = await runtime.load("@/components/radio-player");
  const render = () => runtime.render(RadioPlayer, {});
  render(); await runtime.flushEffects(); render(); await runtime.flushEffects();

  const toggle = renderedNodes(render(), (n) => n.type === "button" && n.props["aria-expanded"] !== undefined);
  assert.equal(toggle.length, 1, "the deck switch is found");
  toggle[0].props.onClick();
  const canvases = renderedNodes(render(), (n) => n.type === "canvas");
  assert.equal(canvases.length, 1, "the open deck renders its canvas");
  const ctx = recordingContext();
  canvases[0].props.ref.current = { clientWidth: 1214, clientHeight: 158, width: 0, height: 0, getContext: () => ctx };
  await runtime.flushEffects();
  assert.ok(queue.length > 0, "the visualizer's draw loop started");
  return {
    /** Runs one frame `ms` after the last and returns what it drew. */
    frame(ms = 1000 / 60) {
      clock += ms;
      ctx.draws.length = 0;
      queue.shift()();
      return [...ctx.draws];
    },
  };
}

const blurred = (draws) => draws.filter((d) => d.blur > 0);

test("an open deck's frame asks the GPU for no blurred additive strokes, and for no more blur passes than it has bars", async (t) => {
  const deck = await openDeck(t);
  let draws = [];
  for (let i = 0; i < 30; i++) draws = deck.frame();
  const strokes = draws.filter((d) => d.op === "stroke" && d.comp === "lighter");
  assert.ok(strokes.length >= 78, `the flight still draws its rings and star streaks (${strokes.length} strokes)`);
  assert.deepEqual(blurred(strokes), [], "no star streak or ring is stroked under a shadow blur");
  assert.ok(blurred(draws).length <= 96 + 1, `at most one blur pass per bar plus the wave (${blurred(draws).length})`);
});

test("under sustained slow frames the adaptive quality sheds the bars' blur passes too", async (t) => {
  const deck = await openDeck(t);
  for (let i = 0; i < 30; i++) deck.frame();
  assert.ok(blurred(deck.frame()).length > 0, "while frames are fast the bars keep their real shadow");
  let draws = [];
  for (let i = 0; i < 120; i++) draws = deck.frame(45);
  assert.ok(blurred(draws).length <= 1, `a slow machine's frame makes at most the wave's blur pass (${blurred(draws).length})`);
  assert.ok(draws.filter((d) => d.op === "fillRect").length >= 96, "the bars are still drawn");
});

test("a drawn glow makes plain passes under the sharp one and gives back the context it was handed", () => {
  const ctx = recordingContext();
  ctx.lineWidth = 2; ctx.globalAlpha = 0.8; ctx.lineCap = "butt"; ctx.shadowBlur = 12;
  strokeGlow(ctx, 10);
  assert.equal(ctx.draws.length, GLOW_PASSES.length + 1, "one stroke per halo pass and the line itself");
  assert.deepEqual(blurred(ctx.draws), [], "no pass is blurred");
  assert.deepEqual([ctx.lineWidth, ctx.globalAlpha, ctx.lineCap], [2, 0.8, "butt"], "width, alpha and cap are restored");
  const rect = recordingContext();
  rect.shadowBlur = 3;
  rectGlow(rect, 0, 0, 10, 2, 3);
  assert.deepEqual(rect.draws.map((d) => [d.op, d.blur]), [["fillRect", 0], ["fillRect", 0]], "a halo rect and the rect, unblurred");
});

function keyframes(prefix) {
  const found = [];
  const re = new RegExp(`@keyframes\\s+(${prefix}[\\w-]*)\\s*\\{`, "g");
  let match;
  while ((match = re.exec(css))) {
    let depth = 1, at = re.lastIndex;
    while (depth > 0 && at < css.length) { if (css[at] === "{") depth++; else if (css[at] === "}") depth--; at++; }
    found.push({ name: match[1], body: css.slice(re.lastIndex, at - 1) });
  }
  return found;
}

test("every footer animation moves or fades and never repaints a box-shadow, filter, mask or background each frame", () => {
  const frames = keyframes("zb-ftr");
  assert.ok(frames.length >= 1, "the footer's keyframes are found");
  for (const { name, body } of frames) {
    const properties = [...body.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]);
    assert.deepEqual(properties.filter((p) => !["transform", "opacity"].includes(p)), [], `${name} animates only transform and opacity`);
  }
  assert.doesNotMatch(css, /\.zb-ftr-[\w-]+[^{]*\{[^}]*mask-image/, "no footer class masks its content");
});

test("the visualizer's canvas sits under no mask and no backdrop blur", () => {
  const canvasAt = radio.indexOf("<canvas ref={canvasRef}");
  assert.ok(canvasAt > 0, "the canvas is found");
  /* The elements that wrap the canvas: every JSX opening tag before it whose element is still open at the canvas. */
  const before = radio.slice(0, canvasAt);
  const opened = [];
  for (const match of before.matchAll(/<(\/?)(div|section|aside|span)\b([^>]*)>/g)) {
    if (match[1]) opened.pop(); else if (!match[3].trim().endsWith("/")) opened.push(match[3]);
  }
  const wrappers = opened.slice(-4).join(" ");
  assert.doesNotMatch(wrappers, /backdrop-blur|mask-|zb-ftr-scope/, "no blur or mask on the canvas's nearest wrappers");
});
