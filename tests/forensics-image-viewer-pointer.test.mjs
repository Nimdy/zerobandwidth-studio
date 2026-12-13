import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";

const name = "@/components/rnd/forensics/image-viewer";
async function mounted() {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [name] });
  const { ImageViewer } = await runtime.load(name);
  const render = () => runtime.render(ImageViewer, { src: "/governed.png", width: 4000, height: 3000, alt: "Controlled raster", orientation: 6 });
  const viewport = tree => renderedNodes(tree, n => n.props.tabIndex === 0)[0];
  const listeners = new Map();
  const element = { clientWidth: 1206, clientHeight: 718, clientLeft: 1, clientTop: 1,
    getBoundingClientRect: () => ({ left: 200, top: 100, width: 1208, height: 720 }),
    addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type), setPointerCapture() {} };
  viewport(render()).props.ref.current = element;
  for (let i = 0; i < 4; i++) { render(); await runtime.flushEffects(); }
  return { runtime, render, viewport, listeners, element };
}
const point = (p, x, y) => p.viewport(p.render()).props.onPointerMove({ clientX: x, clientY: y, pointerId: 1 });
const readout = p => renderedText(p.render()).replace(/\s+/g, " ");
const key = (p, value) => p.viewport(p.render()).props.onKeyDown({ key: value, preventDefault() {} });

test("the real pointer handler excludes the viewport border at Fit and 1:1", async () => {
  const p = await mounted();
  try {
    // Independently specified physical image rectangle at Fit: left 325 1/3,
    // top 101, size 957 1/3 × 718. This point lies in stored pixel (1983,1500).
    point(p, 800, 460); assert.match(readout(p), /Native pixel x 1983 · y 1500/);
    await clickRendered(renderedButton(p.render(), "1:1"));
    point(p, 800, 460); assert.match(readout(p), /Native pixel x 1996 · y 1500/);
  } finally { p.runtime.dispose(); }
});

test("stationary-pointer readout follows keyboard pan, zoom and orientation, and clears on leave", async () => {
  const p = await mounted();
  try {
    await clickRendered(renderedButton(p.render(), "1:1")); point(p, 800, 460);
    key(p, "ArrowRight"); assert.match(readout(p), /Native pixel x 2036 · y 1500/);
    key(p, "+"); assert.match(readout(p), /Native pixel x 2036 · y 1500/);
    const checkbox = renderedNodes(p.render(), n => n.type === "input" && n.props.type === "checkbox")[0];
    checkbox.props.onChange({ target: { checked: true } });
    for (let i = 0; i < 4; i++) { p.render(); await p.runtime.flushEffects(); }
    key(p, "1"); assert.match(readout(p), /Native pixel x 2000 · y 1504/);
    p.viewport(p.render()).props.onPointerLeave(); assert.doesNotMatch(readout(p), /Native pixel x/);
    key(p, "ArrowLeft"); assert.doesNotMatch(readout(p), /Native pixel x/);
  } finally { p.runtime.dispose(); }
});

test("wheel zoom anchors inside the border and drag readout uses the resulting view", async () => {
  const p = await mounted();
  try {
    await clickRendered(renderedButton(p.render(), "1:1"));
    p.listeners.get("wheel")({ clientX: 850, clientY: 450, deltaY: -Math.log(1.25) / 0.0015, preventDefault() {} });
    assert.match(readout(p), /Native pixel x 2046 · y 1490/);
    const before = readout(p);
    p.viewport(p.render()).props.onPointerDown({ clientX: 850, clientY: 450, pointerId: 1, currentTarget: p.element });
    point(p, 860, 460); assert.equal(readout(p), before, "dragging content and pointer together retains the same native pixel");
  } finally { p.runtime.dispose(); }
});
