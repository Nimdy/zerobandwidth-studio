/**
 * THE LAB VIEWER (owner, 2026-12-10, paraphrased: it is missing a lot of basic viewer tools, zoom in, zoom out and the rest): the
 * picture the video workbench shows a take or a job in, with an editor's viewer's tools.
 *
 * What is held, through the real components with the browser stood in:
 *  - the zoom arithmetic: Fit and Fill measured against the pane, a zoom about a point keeps that picture point under
 *    it, + and − step through round zooms, a pan never loses the picture, one view draws the same in any pane;
 *  - the controls: − / + with the zoom read out, Fit, Fill, 1:1 and 2:1; the wheel zooms about the pointer and Shift
 *    and the wheel pan; a drag pans; a double-click goes 1:1 at the point and back to Fit; a zoom never resizes the
 *    picture box;
 *  - compare: in Wipe, Side by side, the result alone and the source alone, at every zoom and after a pan, the source
 *    and the result are drawn from ONE transform (aligned pixel on pixel), side by side in two equal panes; Flip, C
 *    and \ change the view;
 *  - the keys act only from inside the viewer and never on a key typed into a field, a button's own Space or Enter,
 *    or with Ctrl, Cmd or Alt; play, frame steps, a second either way, the ends, speed and sound reach the transport;
 *    F asks the browser for full screen on the viewer; T folds the Draft and the Rail only on the workbench;
 *  - the room: a folded column stays mounted behind a strip that opens it, Theater folds both, widths are dragged and
 *    held to a range, and all of it is remembered in this browser (a new page reads it back);
 *  - the rail: All, Done, Starred and Failed, a words search, the keys stepping through what is shown, the tile size
 *    remembered, and a clip's poster scrubbed by the pointer from its held sprite;
 *  - the transport: Speed sets every player's rate and a follower keeps to it, Loop sets every player's.
 *
 * Real sizes, real decoding and real full screen are judged in a browser with the takes playing (the owner's window);
 * these hold the rules that make them right.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const geometry = await import("@/components/rnd/lab/lab-viewer-geometry");
const { labFollowClock } = await import("@/lib/lab/lab-transport");

const SHA = "b".repeat(64);
const el = (type, props = {}) => ({ type, props, key: null });
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const FRAMES = 121;
const LENGTH = FRAMES / 24;

let undo = [];
afterEach(() => { for (const step of undo.splice(0).reverse()) step(); });

/** A browser's localStorage for this test, and the page's document while it runs. */
function storage() {
  const had = globalThis.localStorage;
  const items = new Map();
  globalThis.localStorage = { getItem: (key) => (items.has(key) ? items.get(key) : null), setItem: (key, value) => items.set(key, String(value)), removeItem: (key) => items.delete(key) };
  undo.push(() => { if (had === undefined) delete globalThis.localStorage; else globalThis.localStorage = had; });
  return items;
}
function page() {
  const had = globalThis.document;
  const doc = { fullscreenElement: null, exits: 0, addEventListener() {}, removeEventListener() {}, exitFullscreen() { this.exits += 1; } };
  globalThis.document = doc;
  undo.push(() => { if (had === undefined) delete globalThis.document; else globalThis.document = had; });
  return doc;
}

function fakeVideo(fields = {}) {
  return {
    duration: LENGTH, paused: true, playbackRate: 1, muted: true, readyState: 4, seeking: false, loop: true, plays: 0, at: 0,
    get currentTime() { return this.at; },
    set currentTime(value) { this.at = value; },
    play() { this.plays += 1; this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
    ...fields,
  };
}

/** The viewer's picture box measured as a browser would, its wheel listener kept. */
async function measure(runtime, draw, { width = 800, height = 600, left = 100, top = 50 } = {}) {
  const [node] = renderedNodes(draw(), (node) => node.props?.["data-lab-viewer-viewport"] !== undefined);
  assert.ok(node, "no picture box");
  const listeners = {};
  node.props.ref.current = {
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ left, top, width, height }),
    addEventListener: (name, listener, options) => { listeners[name] = { listener, options }; },
    removeEventListener() {},
  };
  await runtime.flushEffects();
  return listeners;
}
const one = (tree, predicate, label) => {
  const nodes = renderedNodes(tree, predicate);
  assert.equal(nodes.length, 1, `expected one ${label}, saw ${nodes.length}`);
  return nodes[0];
};
const viewportOf = (tree) => one(tree, (node) => node.props?.["data-lab-viewer-viewport"] !== undefined, "picture box");
const rootOf = (tree) => one(tree, (node) => node.props?.["data-lab-viewer"] !== undefined, "viewer");
const zoomOf = (tree) => one(tree, (node) => node.type === "output" && node.props["aria-label"] === "Zoom", "zoom readout").props.children;
const paneOf = (tree, which) => renderedNodes(tree, (node) => node.props?.["data-lab-viewer-pane"] === which)[0];
const contentIn = (pane) => renderedNodes(pane, (node) => node.props?.["data-lab-viewer-content"] !== undefined)[0];
const transformOf = (tree, which = "result") => contentIn(paneOf(tree, which)).props.style.transform;
/** "translate(Xpx, Ypx) scale(S)" as numbers. */
const placed = (transform) => {
  const match = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.e-]+)\)/.exec(transform);
  assert.ok(match, `not a placement: ${transform}`);
  return { x: Number(match[1]), y: Number(match[2]), scale: Number(match[3]) };
};

function clipChain() {
  const file = (filename) => ({ ref: { filename, subfolder: "video/lab", type: "output" }, sha256: SHA, byteLength: 1024 });
  return {
    chainId: "33333333-4444-4555-8666-777777777777", tool: "upscale", engine: "master", status: "completed", step: "done", stopRequested: false,
    label: "Upscale 4K", sourceLabel: "Night 1", sourceKind: "shot-clip",
    source: { ref: { filename: "night.mp4", subfolder: "lab/inputs", type: "output" }, sha256: SHA, mediaKind: "video", width: 1920, height: 1080, frames: FRAMES },
    spec: { version: 1, label: "Upscale 4K", target: "4k", model: null, finalize: "master", geometry: null, firstWindowOnly: false, output: { subfolder: "video/lab", stem: "night.lab", container: "mov" }, planSha256: SHA },
    windows: [], windowsDone: 0,
    result: {
      master: { ...file("night.lab.mov"), argv: [], encoder: "libx265-main10", width: 3840, height: 2160, frames: FRAMES, pixelFormat: "yuv420p10le", audioSha256: "a".repeat(64) },
      proxy: { ...file("night.lab.proxy.mp4"), argv: [] },
      playable: { ...file("night.lab.proxy.mp4"), mediaKind: "video" },
    },
    error: null, stalled: false, createdAt: "2026-12-10T12:00:00Z", updatedAt: "2026-12-10T12:30:00Z",
  };
}

async function mountWipe() {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/chain-card"] });
  const { LabChainCard } = await runtime.load("@/components/rnd/lab/chain-card");
  const chain = clipChain();
  const draw = () => runtime.render(LabChainCard, { chain });
  return { runtime, draw };
}

/** The viewer on its own, a 4K picture, with a transport that records what the keys ask of it. */
async function mountViewer({ source = true, inWorkbench = false } = {}) {
  const runtime = await componentRuntime({ mountEffects: true });
  const { LabViewer } = await runtime.load("@/components/rnd/lab/lab-viewer");
  const asked = [];
  const transport = {
    playing: false, time: 0, duration: LENGTH, muted: true, frame: 0, frameTotal: FRAMES, fps: 24, rate: 1, loop: true,
    play: () => asked.push(["play"]), pause: () => asked.push(["pause"]), toggle: () => asked.push(["toggle"]),
    seek: (seconds) => asked.push(["seek", seconds]), seekFrame: (frame) => asked.push(["seekFrame", frame]), step: (frames) => asked.push(["step", frames]),
    moment: () => ({ seconds: 2, frame: 48 }), setMuted: (value) => asked.push(["muted", value]), setRate: (value) => asked.push(["rate", value]), setLoop: (value) => asked.push(["loop", value]),
    events: {},
  };
  const props = {
    label: "The take", width: 3840, height: 2160, transport,
    result: (layer) => el("video", { "aria-label": "The result", className: layer.className }),
    source: source ? (layer) => el("video", { "aria-label": "The source", className: layer.className }) : null,
  };
  const draw = () => runtime.render(LabViewer, props);
  const fullscreen = [];
  const root = rootOf(draw());
  root.props.ref.current = {
    requestFullscreen: () => { fullscreen.push("asked"); return Promise.resolve(); },
    focus() {},
    closest: (selector) => (inWorkbench && selector === "[data-lab-workbench]" ? {} : null),
  };
  const listeners = await measure(runtime, draw);
  return { runtime, draw, asked, fullscreen, listeners };
}

/** A key pressed with focus on `target` inside the viewer; whether the viewer took it. */
function key(draw, keyName, { target = { tagName: "DIV" }, ...modifiers } = {}) {
  let taken = false;
  let stopped = false;
  rootOf(draw()).props.onKeyDown({ key: keyName, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers, preventDefault() { taken = true; }, stopPropagation() { stopped = true; } });
  return { taken, stopped };
}

test("the zoom arithmetic: Fit and Fill against the pane, a zoom keeps the point under the pointer, round steps, a pan never loses the picture", () => {
  const content = { width: 3840, height: 2160 };
  const pane = { width: 800, height: 600 };
  assert.equal(geometry.labFitScale(content, pane), 800 / 3840, "Fit: all of it in view");
  assert.equal(geometry.labFillScale(content, pane), 600 / 2160, "Fill: the pane covered");
  const fit = geometry.labPlace(geometry.LAB_VIEW_FIT, content, pane);
  assert.ok(Math.abs(fit.x) < 1e-9 && Math.abs(fit.y - 75) < 1e-9, "Fit is centred");

  /* The picture point under (200, 100) at Fit stays under it at 1:1. */
  const before = { x: (200 - fit.x) / fit.scale, y: (100 - fit.y) / fit.scale };
  const zoomed = geometry.labPlace(geometry.labZoomAt(geometry.LAB_VIEW_FIT, content, pane, 1, { x: 200, y: 100 }), content, pane);
  assert.equal(zoomed.scale, 1);
  assert.ok(Math.abs(zoomed.x + before.x - 200) < 1e-9 && Math.abs(zoomed.y + before.y - 100) < 1e-9, "the same picture point under the pointer");

  assert.equal(geometry.labZoomStep(800 / 3840, 1), 0.25, "+ from Fit: the next round zoom");
  assert.equal(geometry.labZoomStep(800 / 3840, -1), 0.125, "− from Fit");
  assert.equal(geometry.labZoomStep(1, 1), 1.5);
  assert.equal(geometry.labZoomStep(0.99, 1), 1.5, "a zoom a hair under a step goes past it, never to a step that looks the same");
  assert.equal(geometry.labZoomStep(geometry.LAB_MAX_ZOOM, 1), geometry.LAB_MAX_ZOOM, "held at the most");
  assert.equal(geometry.labZoomText(800 / 3840), "21%");

  /* A pan far past the edge stops with the picture's edge at the pane's edge: never panned off into black (2026-12-11). */
  const far = geometry.labPlace(geometry.labPan(geometry.labCenteredView(1, 1920, 1080), content, pane, -10_000, 0), content, pane);
  assert.equal(far.x, 800 - 3840, "the right edge at the pane's right edge");
  /* and nothing is left to drag back through: the first pixels of a drag back move the picture. */
  const back = geometry.labPlace(geometry.labPan(geometry.labPan(geometry.labCenteredView(1, 1920, 1080), content, pane, -10_000, 0), content, pane, 30, 0), content, pane);
  assert.equal(back.x, 800 - 3840 + 30);

  /*
   * CENTRED WHERE IT FITS (owner, 2026-12-11: a 52% take had its black band all on the right). On an axis where the
   * zoomed picture is smaller than the pane it sits in the middle, wherever its view says; it pans only where it overflows.
   */
  const stage = { width: 1110, height: 611 };
  const clip = { width: 1920, height: 1088 };
  for (const view of [geometry.labCenteredView(0.52, 0, 0), geometry.labCenteredView(0.52, 1920, 1088), geometry.labPan(geometry.labCenteredView(0.52, 960, 544), clip, stage, 500, -300)]) {
    const at = geometry.labPlace(view, clip, stage);
    assert.ok(Math.abs(at.x - (1110 - 1920 * 0.52) / 2) < 1e-9 && Math.abs(at.y - (611 - 1088 * 0.52) / 2) < 1e-9, "52%: an even band each side and above and below");
  }
  const fitAt = geometry.labPlace(geometry.LAB_VIEW_FIT, clip, stage);
  assert.ok(Math.abs(fitAt.x - (1110 - 1920 * fitAt.scale) / 2) < 1e-9 && Math.abs(fitAt.y) < 1e-9, "Fit: centred across, filling up and down");
  /* Wider than the stage but shorter: it pans across, and stays in the middle up and down. */
  const deep = { width: 1110, height: 700 };
  const wide = geometry.labPlace(geometry.labPan(geometry.labCenteredView(0.6, 960, 544), clip, deep, -20, -200), clip, deep);
  assert.equal(wide.y, (700 - 1088 * 0.6) / 2, "shorter than the stage: centred up and down, whatever the drag");
  assert.ok(Math.abs(wide.x - (1110 / 2 - 960 * 0.6 - 20)) < 1e-9, "wider: the drag moves it across, as far as its edge");
  assert.equal(geometry.labPlace(geometry.labPan(geometry.labCenteredView(0.6, 960, 544), clip, deep, -500, 0), clip, deep).x, 1110 - 1920 * 0.6, "and no further");

  /* One view draws the same picture point at the middle of any pane: a resize and side by side keep the picture where it was. */
  const view = geometry.labCenteredView(2, 1000, 700);
  for (const room of [{ width: 800, height: 600 }, { width: 399, height: 600 }, { width: 1600, height: 900 }]) {
    const at = geometry.labPlace(view, content, room);
    assert.deepEqual([(room.width / 2 - at.x) / at.scale, (room.height / 2 - at.y) / at.scale], [1000, 700]);
  }

  /* The wipe's line is a place on the picture: drawn where it falls, and read back from where it is pressed. */
  const line = geometry.labWipeLineX(25, zoomed, content);
  assert.equal(geometry.labSplitAt(line, zoomed, content), 25);
  assert.equal(geometry.labSplitAt(-5000, zoomed, content), 0, "held to the picture");
});

test("the zoom controls: − and + step with the zoom read out, Fit, Fill, 1:1 and 2:1, back to Fit; the picture box never changes", async () => {
  const { runtime, draw } = await mountWipe();
  try {
    await measure(runtime, draw);
    const box = viewportOf(draw()).props.style;
    assert.equal(zoomOf(draw()), "21%", "a 4K result fits an 800 × 600 box at 21%");
    assert.equal(renderedButton(draw(), "Fit").props["aria-pressed"], true);
    for (const expected of ["25%", "33%", "50%"]) {
      await clickRendered(one(draw(), (node) => node.type === "button" && node.props["aria-label"] === "Zoom in", "Zoom in"));
      assert.equal(zoomOf(draw()), expected);
    }
    await clickRendered(renderedButton(draw(), "1:1"));
    assert.equal(zoomOf(draw()), "100%");
    assert.equal(renderedButton(draw(), "1:1").props["aria-pressed"], true);
    assert.equal(renderedButton(draw(), "Fit").props["aria-pressed"], false);
    assert.ok(renderedButton(draw(), "100% · back to Fit"), "a zoomed picture says how to get back");
    await clickRendered(renderedButton(draw(), "2:1"));
    assert.equal(zoomOf(draw()), "200%");
    await clickRendered(renderedButton(draw(), "Fill"));
    assert.equal(zoomOf(draw()), "28%", "Fill covers the box: the taller side sets it");
    await clickRendered(renderedButton(draw(), "28% · back to Fit"));
    assert.equal(zoomOf(draw()), "21%");
    assert.deepEqual(viewportOf(draw()).props.style, box, "no zoom resized the picture box (nothing under it moves)");
  } finally {
    runtime.dispose();
  }
});

test("the wheel zooms about the pointer and Shift and the wheel pan; a drag pans; a double-click goes 1:1 at the point and back", async () => {
  const { runtime, draw, listeners } = await mountViewer({ source: false });
  try {
    assert.equal(listeners.wheel?.options?.passive, false, "the wheel's listener may cancel the page's scroll (React's may not)");
    const fit = placed(transformOf(draw()));
    const under = { x: (200 - fit.x) / fit.scale, y: (100 - fit.y) / fit.scale };
    let prevented = 0;
    listeners.wheel.listener({ deltaY: -100, deltaX: 0, deltaMode: 0, shiftKey: false, clientX: 100 + 200, clientY: 50 + 100, preventDefault() { prevented += 1; } });
    const zoomed = placed(transformOf(draw()));
    assert.ok(zoomed.scale > fit.scale * 1.15 && zoomed.scale < fit.scale * 1.17, "a notch up zooms in about a sixth");
    assert.ok(Math.abs(zoomed.x + under.x * zoomed.scale - 200) < 0.02, "the picture point under the pointer stays under it across");
    assert.ok(Math.abs(zoomed.y - (600 - 2160 * zoomed.scale) / 2) < 0.02, "and, still shorter than the box, the picture stays in the middle up and down");
    listeners.wheel.listener({ deltaY: 50, deltaX: 0, deltaMode: 0, shiftKey: true, clientX: 300, clientY: 150, preventDefault() { prevented += 1; } });
    const panned = placed(transformOf(draw()));
    assert.equal(panned.scale, zoomed.scale, "Shift and the wheel do not zoom");
    assert.ok(Math.abs(panned.x - (zoomed.x - 50)) < 0.02 && panned.y === zoomed.y, "they pan across");
    assert.equal(prevented, 2, "and the page does not scroll under the picture");

    const surface = { setPointerCapture() {}, releasePointerCapture() {} };
    viewportOf(draw()).props.onPointerDown({ button: 0, pointerId: 2, clientX: 400, clientY: 300, currentTarget: surface });
    viewportOf(draw()).props.onPointerMove({ pointerId: 2, clientX: 401, clientY: 301, currentTarget: surface });
    assert.deepEqual(placed(transformOf(draw())), panned, "a press that barely moves is a click, not a pan");
    viewportOf(draw()).props.onPointerMove({ pointerId: 2, clientX: 450, clientY: 340, currentTarget: surface });
    assert.match(String(viewportOf(draw()).props.className), /cursor-grabbing/, "the hand closes while it drags");
    viewportOf(draw()).props.onPointerUp({ pointerId: 2, currentTarget: surface });
    const dragged = placed(transformOf(draw()));
    assert.ok(Math.abs(dragged.x - (panned.x + 50)) < 0.02, "a drag moves the picture across with the pointer");
    assert.equal(dragged.y, panned.y, "and not up or down while it is shorter than the box");

    await clickRendered(renderedButton(draw(), "Fit"));
    viewportOf(draw()).props.onDoubleClick({ clientX: 100 + 600, clientY: 50 + 450 });
    const actual = placed(transformOf(draw()));
    assert.equal(actual.scale, 1, "a double-click at Fit goes 1:1");
    const pointAtFit = { x: (600 - fit.x) / fit.scale, y: (450 - fit.y) / fit.scale };
    assert.ok(Math.abs(actual.x + pointAtFit.x - 600) < 0.02 && Math.abs(actual.y + pointAtFit.y - 450) < 0.02, "at the point double-clicked");
    viewportOf(draw()).props.onDoubleClick({ clientX: 300, clientY: 300 });
    assert.equal(zoomOf(draw()), "21%", "and again goes back to Fit");
  } finally {
    runtime.dispose();
  }
});

test("compare: Wipe, Side by side, the result and the source alone are drawn from one transform at every zoom; Flip, C and \\ change the view", async () => {
  const { runtime, draw } = await mountWipe();
  try {
    await measure(runtime, draw);
    const check = (label) => {
      const tree = draw();
      const source = paneOf(tree, "source");
      const result = paneOf(tree, "result");
      assert.ok(source && result, `${label}: both panes`);
      assert.deepEqual(contentIn(source).props.style, contentIn(result).props.style, `${label}: the source drawn exactly where the result is`);
      return { tree, source: source.props.style, result: result.props.style, mode: viewportOf(tree).props["data-lab-viewer-compare"] };
    };
    const modes = [["Wipe", "wipe"], ["Side by side", "side"], ["Result", "result"], ["Source", "source"]];
    for (const zoom of ["Fit", "1:1", "2:1"]) {
      await clickRendered(renderedButton(draw(), zoom));
      for (const [words, mode] of modes) {
        await clickRendered(renderedButton(draw(), words));
        const seen = check(`${words} at ${zoom}`);
        assert.equal(seen.mode, mode);
        if (mode === "side") {
          assert.deepEqual([seen.source.width, seen.result.width], [399, 399], "side by side: two equal panes");
          assert.equal(seen.source.left, 0);
          assert.equal(seen.result.right, 0);
          assert.equal(seen.result.clipPath, undefined, "nothing clipped");
        } else {
          assert.equal(seen.source.inset, 0);
          assert.equal(seen.result.inset, 0);
          assert.equal(seen.source.visibility, mode === "result" ? "hidden" : undefined);
          assert.equal(seen.result.visibility, mode === "source" ? "hidden" : undefined);
          assert.equal(Boolean(seen.result.clipPath), mode === "wipe", "only a wipe clips the result");
        }
      }
    }
    /* Panned, still one transform. */
    await clickRendered(renderedButton(draw(), "Side by side"));
    const surface = { setPointerCapture() {}, releasePointerCapture() {} };
    viewportOf(draw()).props.onPointerDown({ button: 0, pointerId: 4, clientX: 300, clientY: 300, currentTarget: surface });
    viewportOf(draw()).props.onPointerMove({ pointerId: 4, clientX: 180, clientY: 260, currentTarget: surface });
    viewportOf(draw()).props.onPointerUp({ pointerId: 4, currentTarget: surface });
    check("side by side, panned");

    await clickRendered(renderedButton(draw(), "Wipe"));
    await clickRendered(renderedButton(draw(), "Flip"));
    assert.equal(viewportOf(draw()).props["data-lab-viewer-compare"], "source", "Flip from the wipe shows the source");
    await clickRendered(renderedButton(draw(), "Flip"));
    assert.equal(viewportOf(draw()).props["data-lab-viewer-compare"], "result", "and then the result");
    key(draw, "\\");
    assert.equal(viewportOf(draw()).props["data-lab-viewer-compare"], "source", "\\ flips too");
    key(draw, "c");
    assert.equal(viewportOf(draw()).props["data-lab-viewer-compare"], "wipe", "C goes on to the next view");
    key(draw, "c");
    assert.equal(viewportOf(draw()).props["data-lab-viewer-compare"], "side");
  } finally {
    runtime.dispose();
  }
});

test("the keys act only from inside the viewer: never on a field's key, a button's Space, or with Ctrl, Cmd or Alt", async () => {
  page();
  const { runtime, draw, asked, fullscreen } = await mountViewer();
  try {
    for (const target of [{ tagName: "TEXTAREA" }, { tagName: "INPUT", type: "text" }, { tagName: "INPUT", type: "range" }, { tagName: "SELECT" }, { tagName: "DIV", isContentEditable: true }]) {
      for (const pressed of [" ", "k", "+", "f", "0", "ArrowLeft", "m"]) {
        assert.equal(key(draw, pressed, { target }).taken, false, `${pressed} typed in a ${target.tagName} stays the field's`);
      }
    }
    assert.equal(key(draw, " ", { target: { tagName: "BUTTON" } }).taken, false, "Space on a button presses the button, not the viewer");
    assert.equal(key(draw, "Enter", { target: { tagName: "BUTTON" } }).taken, false);
    for (const modifier of ["ctrlKey", "metaKey", "altKey"]) {
      assert.equal(key(draw, "+", { [modifier]: true }).taken, false, `${modifier} and + stay the browser's`);
    }
    assert.deepEqual(asked, [], "nothing reached the transport");
    assert.equal(zoomOf(draw()), "21%", "and nothing zoomed");
    assert.deepEqual(fullscreen, []);

    const taken = key(draw, " ");
    assert.deepEqual(taken, { taken: true, stopped: true }, "a key the viewer takes goes no further (the Runs browser listens on the window)");
    assert.equal(key(draw, "k", { target: { tagName: "BUTTON" } }).taken, true, "K from a focused button still plays");
    for (const pressed of [",", ".", "ArrowLeft", "ArrowRight", "j", "l", "Home", "End", ">", "<", "m"]) key(draw, pressed);
    assert.deepEqual(asked, [
      ["toggle"], ["toggle"],
      ["step", -1], ["step", 1], ["step", -1], ["step", 1],
      ["seek", 1], ["seek", 3],
      ["seek", 0], ["seekFrame", 120],
      ["rate", 1.5], ["rate", 0.5],
      ["muted", false],
    ]);
  } finally {
    runtime.dispose();
  }
});

test("the view keys: + − 0 1 2 zoom, G guides, I info, ? the keys, F full screen on the viewer, T only on the workbench", async () => {
  const doc = page();
  const items = storage();
  const loose = await mountViewer();
  try {
    const { draw, fullscreen } = loose;
    key(draw, "+");
    assert.equal(zoomOf(draw()), "25%");
    key(draw, "-");
    assert.equal(zoomOf(draw()), "13%");
    key(draw, "-");
    assert.equal(zoomOf(draw()), "10%");
    key(draw, "1");
    assert.equal(zoomOf(draw()), "100%");
    key(draw, "2");
    assert.equal(zoomOf(draw()), "200%");
    key(draw, "0");
    assert.equal(zoomOf(draw()), "21%");

    assert.equal(renderedNodes(draw(), (node) => node.props?.["data-lab-viewer-guides"] !== undefined).length, 0);
    key(draw, "g");
    assert.equal(renderedNodes(draw(), (node) => node.props?.["data-lab-viewer-guides"] !== undefined).length, 2, "guides on both pictures, under the one transform");
    key(draw, "i");
    assert.equal(text(one(draw(), (node) => node.props?.["data-lab-viewer-info"] !== undefined, "info")).trim(), "3840×2160 · 24 fps · frame 0 / 120 · 21%");
    key(draw, "?");
    const keys = one(draw(), (node) => node.props?.["data-lab-viewer-keys"] !== undefined, "keys panel");
    assert.match(text(keys), /Space · K Play \/ pause/);
    assert.match(text(keys), /\+ − Zoom in \/ out/);
    assert.doesNotMatch(text(keys), /Theater/, "off the workbench there is no Theater to list");
    key(draw, "Escape");
    assert.equal(renderedNodes(draw(), (node) => node.props?.["data-lab-viewer-keys"] !== undefined).length, 0, "Escape closes it");

    key(draw, "f");
    assert.deepEqual(fullscreen, ["asked"], "F asks the browser for full screen on the viewer itself");
    doc.fullscreenElement = {};
    key(draw, "f");
    assert.equal(doc.exits, 1, "and leaves it when something is full screen");
    assert.equal(key(draw, "t").taken, false, "T means nothing off the workbench");
    assert.equal(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Theater").length, 0);
  } finally {
    loose.runtime.dispose();
  }

  const bench = await mountViewer({ inWorkbench: true });
  try {
    const { draw } = bench;
    const theater = () => one(draw(), (node) => node.props?.["aria-label"] === "Theater", "Theater button");
    assert.equal(theater().props["aria-pressed"], false);
    assert.equal(key(draw, "t").taken, true);
    assert.equal(theater().props["aria-pressed"], true, "T folds the Draft and the Rail");
    assert.deepEqual(JSON.parse(items.get("zb.rnd.lab.layout")), { draftCollapsed: true, railCollapsed: true, draftWidth: null, railWidth: null, railSize: "m" }, "remembered in this browser");
    await clickRendered(theater());
    assert.equal(theater().props["aria-pressed"], false, "the button brings them back");
  } finally {
    bench.runtime.dispose();
  }
});

test("the room: a folded column stays mounted behind a strip, Theater folds both, widths drag within a range, and a new page reads it all back", async () => {
  const items = storage();
  const layoutModule = async (runtime) => runtime.load("@/components/rnd/lab/use-lab-layout");
  let runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-workbench"] });
  try {
    const { LabWorkbench } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const draft = el("section", { "data-draft": "", children: "the draft" });
    const draw = () => runtime.render(LabWorkbench, { id: "v2v", draft, stage: el("p", { children: "stage" }), rail: el("aside", { children: "rail" }) });
    const grid = () => one(draw(), (node) => node.props?.["data-lab-workbench"] === "v2v", "workbench");
    const column = (name) => one(draw(), (node) => node.props?.["data-lab-column"] === name, `${name} column`);
    assert.equal(grid().props.style, undefined, "the default room uses the workbench's own widths");
    assert.match(String(grid().props.className), /xl:grid-cols-\[minmax\(20rem,23rem\)_0\.75rem_minmax\(0,1fr\)_0\.75rem_minmax\(14rem,17rem\)\]/);

    await clickRendered(renderedButton(draw(), "‹"));
    assert.match(String(column("draft").props.className), /xl:hidden/, "folded from xl");
    assert.equal(renderedNodes(column("draft"), (node) => node.props?.["data-draft"] !== undefined).length, 1, "and still mounted: its draft is never lost");
    assert.ok(one(draw(), (node) => node.props?.["data-lab-folded"] === "draft", "the Draft's strip"));
    assert.equal(grid().props.style["--lab-wb-cols"], "2.25rem 0.75rem minmax(0,1fr) 0.75rem minmax(14rem,17rem)");
    assert.equal(JSON.parse(items.get("zb.rnd.lab.layout")).draftCollapsed, true, "remembered");
    await clickRendered(one(draw(), (node) => node.props?.["data-lab-folded"] === "draft", "strip"));
    assert.doesNotMatch(String(column("draft").props.className), /xl:hidden/, "the strip opens it again");

    /* Drag the Draft's gutter: from a 368 px column, 200 px wider is held to the most (560), then back to 418. */
    const gutter = () => one(draw(), (node) => node.props?.["data-lab-gutter"] === "draft", "Draft gutter");
    const bar = { parentElement: { querySelector: () => ({ getBoundingClientRect: () => ({ width: 368 }) }) }, setPointerCapture() {}, releasePointerCapture() {} };
    gutter().props.onPointerDown({ button: 0, pointerId: 9, clientX: 400, currentTarget: bar, preventDefault() {} });
    gutter().props.onPointerMove({ pointerId: 9, clientX: 600, currentTarget: bar });
    assert.equal(grid().props.style["--lab-wb-cols"], "560px 0.75rem minmax(0,1fr) 0.75rem minmax(14rem,17rem)", "held to the widest the Draft may be");
    gutter().props.onPointerMove({ pointerId: 9, clientX: 450, currentTarget: bar });
    gutter().props.onPointerUp({ pointerId: 9, currentTarget: bar });
    assert.equal(grid().props.style["--lab-wb-cols"], "418px 0.75rem minmax(0,1fr) 0.75rem minmax(14rem,17rem)");

    const { toggleLabTheater } = await layoutModule(runtime);
    toggleLabTheater();
    assert.equal(grid().props["data-lab-theater"], "", "Theater: both folded");
    assert.match(String(column("rail").props.className), /xl:hidden/);
  } finally {
    runtime.dispose();
  }

  /* A new page (a fresh module) reads the room back from this browser. */
  runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-workbench"] });
  try {
    const { LabWorkbench } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const tree = runtime.render(LabWorkbench, { id: "v2v", draft: null, stage: null, rail: null });
    const grid = one(tree, (node) => node.props?.["data-lab-workbench"] === "v2v", "workbench");
    assert.equal(grid.props["data-lab-theater"], "", "still in Theater");
    assert.equal(grid.props.style["--lab-wb-cols"], "2.25rem 0.75rem minmax(0,1fr) 0.75rem 2.25rem");
    const { parseLabLayout } = await layoutModule(runtime);
    assert.deepEqual(parseLabLayout(JSON.stringify({ draftWidth: 9999, railWidth: 3, railSize: "xl", draftCollapsed: "yes" })), { draftCollapsed: false, railCollapsed: false, draftWidth: 560, railWidth: 200, railSize: "m" }, "a stored room is held to what can be laid out");
    assert.equal(parseLabLayout("{not json").railSize, "m");
  } finally {
    runtime.dispose();
  }
});

test("the rail: All, Done, Starred, Failed and a words search over the takes listed; the keys step through what is shown; the tile size is remembered", async () => {
  const items = storage();
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-workbench"] });
  try {
    const { LabTakesRail, labScrubCell } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const takes = [
      { key: "a", status: "succeeded", starred: true, words: "rain on the tram" },
      { key: "b", status: "failed", starred: false, words: "rain in the yard" },
      { key: "c", status: "succeeded", starred: false, words: "a dog crossing" },
      { key: "d", status: "running", starred: false, words: "tram at night" },
      { key: "e", status: "stopped", starred: true, words: "harbour" },
    ].map((take) => ({ ...take, tile: el("button", { "data-tile": take.key, children: take.key }) }));
    let selected = "a";
    const chosen = [];
    const draw = () => runtime.render(LabTakesRail, { id: "i2v-rail", title: "Image → Video takes", items: takes, selected, onSelect: (key) => { selected = key; chosen.push(key); }, empty: "none" });
    const shown = () => renderedNodes(draw(), (node) => node.props?.["data-tile"] !== undefined).map((node) => node.props["data-tile"]);
    const filter = (name) => one(draw(), (node) => node.props?.["data-lab-rail-filter"] === name, `${name} filter`);
    assert.deepEqual(shown(), ["a", "b", "c", "d", "e"]);
    await clickRendered(filter("done"));
    assert.deepEqual(shown(), ["a", "c"], "Done: the finished takes");
    assert.match(text(draw()), /Image → Video takes 2\/5/, "the count says how many of how many");
    await clickRendered(filter("starred"));
    assert.deepEqual(shown(), ["a", "e"]);
    await clickRendered(filter("failed"));
    assert.deepEqual(shown(), ["b", "e"], "Failed: failed or stopped");
    await clickRendered(filter("all"));
    one(draw(), (node) => node.type === "input" && node.props.type === "search", "search").props.onChange({ target: { value: "TRAM" } });
    assert.deepEqual(shown(), ["a", "d"], "the search reads the takes' words, any case");

    /* With focus in the rail the keys step through what is shown: from a, ↓ goes to d, never to the hidden b or c. */
    const list = () => one(draw(), (node) => node.props?.["data-lab-rail-list"] !== undefined, "list");
    list().props.onKeyDown({ key: "ArrowDown", preventDefault() {} });
    assert.deepEqual(chosen, ["d"]);
    one(draw(), (node) => node.type === "input" && node.props.type === "search", "search").props.onChange({ target: { value: "nothing like this" } });
    assert.match(text(draw()), /No take here matches “nothing like this”/);
    await clickRendered(renderedButton(draw(), "Show every take"));
    assert.equal(shown().length, 5, "one press shows every take again");

    const size = (name) => one(draw(), (node) => node.props?.["data-lab-rail-size"] === name, `size ${name}`);
    await clickRendered(size("s"));
    assert.equal(list().props["data-rail-size"], "s");
    assert.match(String(list().props.className), /minmax\(6rem,1fr\)/, "small tiles: several across");
    assert.equal(JSON.parse(items.get("zb.rnd.lab.layout")).railSize, "s", "remembered");
    await clickRendered(size("l"));
    assert.match(String(list().props.className), /xl:grid-cols-1/, "large tiles: one across");

    assert.deepEqual([labScrubCell(0, 90), labScrubCell(44.9, 90), labScrubCell(89.9, 90), labScrubCell(500, 90), labScrubCell(10, 0)], [0, 4, 8, 8, 0], "the pointer across a tile picks one of nine frames");
  } finally {
    runtime.dispose();
  }
});

test("a clip's tile scrubs its poster under the pointer, from the sprite it holds (no request), and rests when the pointer leaves", async () => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-workbench"] });
  try {
    const { LabRunRailTile } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const run = {
      runId: "11111111-2222-4333-8444-555555555555", mode: "i2v", packageId: "p", sourceSha256: SHA, prompt: "rain", seed: 7, parentRunId: null, relation: null, variedKnob: null,
      starred: false, tags: [], note: "", settledAt: null, createdAt: "2026-12-10T12:00:00Z", updatedAt: "2026-12-10T12:00:00Z", status: "succeeded", lastError: null,
      startedAt: null, finishedAt: null, output: { ref: { filename: "c.mp4", subfolder: "video/lab", type: "output" }, sha256: SHA, byteLength: 1, mediaKind: "video" }, memoryPolicy: null,
    };
    const draw = () => runtime.render(LabRunRailTile, { run, selected: false, now: null, onSelect() {} });
    const poster = () => one(draw(), (node) => node.type === "opaque-component" && String(node.props.component).endsWith(":LabTakePoster"), "poster");
    const surface = () => one(draw(), (node) => node.props?.["data-rail-scrub"] !== undefined, "scrub surface");
    assert.equal(poster().props.cell, null, "at rest, the poster's resting frame");
    const box = { getBoundingClientRect: () => ({ left: 10, width: 180 }) };
    surface().props.onPointerMove({ clientX: 10 + 170, currentTarget: box });
    assert.equal(poster().props.cell, 8, "the right edge: the last frame");
    surface().props.onPointerMove({ clientX: 10 + 90, currentTarget: box });
    assert.equal(poster().props.cell, 4, "the middle");
    surface().props.onPointerLeave();
    assert.equal(poster().props.cell, null, "and back to rest");
  } finally {
    runtime.dispose();
  }
});

test("Speed sets every player's rate and a follower keeps to it; Loop sets every player's", async () => {
  /* At half speed a follower a frame behind is nudged by a share of half speed, never pushed back to real time. */
  const clock = fakeVideo({ paused: false, at: 2, playbackRate: 0.5 });
  const follower = fakeVideo({ paused: false, at: 2 - 0.05 });
  labFollowClock(clock, follower, 1 / 24, 0.5);
  assert.ok(follower.playbackRate > 0.5 && follower.playbackRate < 0.75, `nudged about half speed, not real time (${follower.playbackRate})`);
  follower.at = 2;
  labFollowClock(clock, follower, 1 / 24, 0.5);
  assert.equal(follower.playbackRate, 0.5, "on the clock, at the clock's speed");

  const { runtime, draw } = await mountWipe();
  try {
    const result = fakeVideo();
    const source = fakeVideo();
    const player = (label) => one(draw(), (node) => node.type === "video" && node.props["aria-label"] === label, label);
    player("The result").props.ref.current = result;
    player("The source").props.ref.current = source;
    player("The result").props.onLoadedMetadata({ currentTarget: result });
    const speed = () => one(draw(), (node) => node.type === "select" && node.props["aria-label"] === "Speed", "Speed");
    assert.equal(speed().props.value, "1");
    assert.deepEqual(renderedNodes(speed(), (node) => node.type === "option").map((node) => node.props.value), ["0.25", "0.5", "1", "1.5", "2"]);
    speed().props.onChange({ target: { value: "0.5" } });
    assert.deepEqual([result.playbackRate, source.playbackRate], [0.5, 0.5], "both players at once");
    await clickRendered(renderedButton(draw(), "Play"));
    assert.deepEqual([result.playbackRate, source.playbackRate], [0.5, 0.5], "and Play keeps it");
    await clickRendered(renderedButton(draw(), "Pause"));
    assert.deepEqual([result.playbackRate, source.playbackRate], [0.5, 0.5], "and Pause");

    const loop = () => renderedButton(draw(), "Loop");
    assert.equal(loop().props["aria-pressed"], true, "the Lab's players loop, as they always have");
    await clickRendered(loop());
    assert.deepEqual([result.loop, source.loop], [false, false], "Loop off stops both on their last frame");
    assert.equal(player("The result").props.loop, false);
    assert.equal(player("The source").props.loop, false);
  } finally {
    runtime.dispose();
  }
});

test("Theater takes the window's height: the workbench rises under the sticky header, and leaving puts the page back", async () => {
  storage();
  const scrolls = [];
  const had = { window: globalThis.window, getComputedStyle: globalThis.getComputedStyle, document: globalThis.document };
  globalThis.window = { scrollY: 40, scrollTo(options) { scrolls.push(options.top); this.scrollY = options.top; }, matchMedia: () => ({ matches: true }), addEventListener() {}, removeEventListener() {} };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (name) => (name === "--header-h" ? "60px" : "") });
  globalThis.document = { documentElement: {}, addEventListener() {}, removeEventListener() {} };
  undo.push(() => { for (const [key, value] of Object.entries(had)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/lab-workbench"] });
  try {
    const { LabWorkbench } = await runtime.load("@/components/rnd/lab/lab-workbench");
    const { toggleLabTheater } = await runtime.load("@/components/rnd/lab/use-lab-layout");
    const draw = () => runtime.render(LabWorkbench, { id: "i2v", draft: null, stage: null, rail: null });
    const grid = () => one(draw(), (node) => node.props?.["data-lab-workbench"] === "i2v", "workbench");
    assert.match(String(grid().props.className), /--lab-wb-top0/, "out of Theater the workbench is the room under where it starts");
    grid().props.ref.current = { getBoundingClientRect: () => ({ top: 250 }), closest: () => null, parentElement: null, style: { setProperty() {} } };
    await runtime.flushEffects();
    toggleLabTheater();
    const inTheater = grid();
    await runtime.flushEffects();
    assert.match(String(inTheater.props.className), /calc\(100dvh_-_var\(--header-h,4rem\)_-_var\(--transport-h\)_-_1\.5rem\)/, "in Theater it is the window under the header");
    assert.deepEqual(scrolls, [250 + 40 - 60 - 12], "and the page rises so the workbench sits just under the header");
    toggleLabTheater();
    grid();
    await runtime.flushEffects();
    assert.deepEqual(scrolls, [218, 40], "leaving Theater puts the page back where it was");
  } finally {
    runtime.dispose();
  }
});
