/**
 * THE UPSCALE AND VIDEO → VIDEO WIPE, mounted: a person can play it, scrub it
 * and move its divider, and the source always shows the result's moment.
 *
 * The owner's report (2026-09-26, a finished 4K upscale on /rnd?tab=upscale):
 * "the ui is confusing like it showing two different things video and still
 * maybe? but no slider and no way to just hit play". The result player carried
 * the browser's own controls UNDER `clip-path: inset(0 0 0 50%)`, which clipped
 * the play button and most of the timeline away with the picture; the source
 * under it had no controls and only followed the result's events, so nothing
 * could start it and it sat on one frame, reading as a still.
 *
 * What is held, through the real chain card and the Lab's one transport:
 *  - no player carries the browser's controls, the clipped one above all;
 *  - Play plays both, Pause pauses both on one moment, the scrub bar and a
 *    frame step put both on the same moment, the bar reads the result's clock;
 *  - the source follows the result's clock (jumped when far off, nudged when
 *    near, back to the start when the result loops), on every painted frame
 *    and when it loads after the result, and WAITS on the result's moment
 *    while the result buffers or seeks; a source that is itself loading is
 *    left to load rather than re-seeked every tick;
 *  - a clock that stops without a `pause` event (its player replaced, or
 *    given another file) leaves the button offering Play, not Pause;
 *  - both start muted and Sound unmutes the result only;
 *  - the divider sits on the frame between SOURCE and RESULT and moves with the
 *    range and with a pointer drag, in whole percents, an arrow key one and
 *    Shift ten; in the Lab viewer (2026-12-10) the line is a place on the picture, so it zooms and pans with it, and
 *    1:1 opens centred on it;
 *  - SOURCE and RESULT are drawn over the viewport, so zoomed in and panned they stay in
 *    view beside the line however the picture is scrolled, and the row above
 *    the frame names both sides;
 *  - a still gets the divider and labels and no transport.
 *
 * Break-tested 2026-09-26: `controls` restored on the clipped result fails
 * the first test; Play that starts only the result fails it; the divider's
 * pointer handlers removed fail the drag test; the transport drawn for a still
 * fails the still test. Each restored.
 * Break-tested again after review (2026-09-26), each against this file and
 * tests/lab-compare-tab.test.mjs, each failing a test and restored: the tags
 * moved back onto the picture; the arrow stepping a tenth, the range's step a
 * tenth, the drag per mille; a stalled clock counted as playing; a loading
 * follower re-seeked; a paused follower resumed without being put on the
 * clock; the painted-frame tick ignoring a paused clock (fails here and in
 * Compare's layout switch); `emptied` ignored; a late follower's load
 * ignored; the painted-frame loop switched off.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const SHA = "b".repeat(64);
const CHAIN_ID = "33333333-4444-4555-8666-777777777777";
const FRAMES = 121;
const LENGTH = FRAMES / 24;
const FRAME = LENGTH / FRAMES;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const file = (filename) => ({ ref: { filename, subfolder: "video/night-1", type: "output" }, sha256: SHA, byteLength: 1024 });

function clipChain({ audio = true } = {}) {
  return {
    chainId: CHAIN_ID, tool: "upscale", engine: "master", status: "completed", step: "done", stopRequested: false,
    label: "Upscale 4K · master only", sourceLabel: "Night 1 · Leviathan", sourceKind: "shot-clip",
    source: { ref: { filename: "leviathan.mp4", subfolder: "lab/inputs", type: "output" }, sha256: SHA, mediaKind: "video", width: 1920, height: 1088, frames: FRAMES },
    spec: { version: 1, label: "Upscale 4K · master only", target: "4k", model: null, finalize: "master", geometry: null, firstWindowOnly: false, output: { subfolder: "video/night-1", stem: "leviathan.lab", container: "mov" }, planSha256: SHA },
    windows: [], windowsDone: 0,
    result: {
      master: { ...file("leviathan.lab.mov"), argv: [], encoder: "libx265-main10", width: 3840, height: 2160, frames: FRAMES, pixelFormat: "yuv420p10le", audioSha256: audio ? "a".repeat(64) : null },
      proxy: { ...file("leviathan.lab.proxy.mp4"), argv: [] },
      playable: { ...file("leviathan.lab.proxy.mp4"), mediaKind: "video" },
    },
    error: null, stalled: false, createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:30:00Z",
  };
}

function stillChain() {
  const chain = clipChain();
  return {
    ...chain,
    label: "Upscale 4K · still",
    source: { ...chain.source, ref: { filename: "board.png", subfolder: "lab/inputs", type: "output" }, mediaKind: "image", frames: null },
    spec: { ...chain.spec, finalize: "still-master", output: { ...chain.spec.output, container: "png" } },
    result: { still: { ...file("board.lab.png"), width: 3840, height: 2160 }, playable: { ...file("board.lab.png"), mediaKind: "image" } },
  };
}

/**
 * A stand-in for a <video>: the clock fields the transport reads and moves
 * (readyState 4 is HAVE_ENOUGH_DATA, able to play), and a count of what was
 * asked of it, every seek included.
 */
function fakeVideo({ currentTime = 0, ...fields } = {}) {
  return {
    duration: LENGTH, paused: true, playbackRate: 1, muted: true, readyState: 4, seeking: false, plays: 0, pauses: 0, seeks: 0, at: currentTime,
    get currentTime() { return this.at; },
    set currentTime(value) { this.seeks += 1; this.at = value; },
    play() { this.plays += 1; this.paused = false; return Promise.resolve(); },
    pause() { this.pauses += 1; this.paused = true; },
    ...fields,
  };
}

/** The browser's animation frames, run by hand: the transport's per-frame re-sync is driven here, never by a clock. */
function animationFrames() {
  const had = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  const queued = new Map();
  let next = 0;
  globalThis.requestAnimationFrame = (callback) => { next += 1; queued.set(next, callback); return next; };
  globalThis.cancelAnimationFrame = (handle) => { queued.delete(handle); };
  return {
    get pending() { return queued.size; },
    run() {
      const callbacks = [...queued.values()];
      queued.clear();
      for (const callback of callbacks) callback(0);
    },
    restore() {
      for (const [name, value] of Object.entries(had)) {
        if (value === undefined) delete globalThis[name];
        else globalThis[name] = value;
      }
    },
  };
}

async function mount(chain) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/chain-card", "@/components/rnd/lab/lab-transport"] });
  const { LabChainCard } = await runtime.load("@/components/rnd/lab/chain-card");
  const draw = () => runtime.render(LabChainCard, { chain });
  return { runtime, draw };
}

const player = (tree, label) => {
  const [node] = renderedNodes(tree, (node) => node.type === "video" && node.props["aria-label"] === label);
  assert.ok(node, `no ${label} player`);
  return node;
};
const labelled = (tree, label) => {
  const [node] = renderedNodes(tree, (node) => node.props?.["aria-label"] === label);
  assert.ok(node, `no control labelled ${label}`);
  return node;
};
const divider = (tree) => {
  const [node] = renderedNodes(tree, (node) => node.props?.["data-wipe-divider"] !== undefined);
  assert.ok(node, "no divider on the frame");
  return node;
};
const isTag = (node) => node.props?.["data-wipe-tag"] !== undefined;
const tag = (tree, words) => {
  const [node] = renderedNodes(tree, (node) => node.props?.["data-wipe-tag"] === words.toLowerCase() && renderedText(node) === words);
  assert.ok(node, `no ${words} label on the frame`);
  return node;
};
/**
 * The viewer's picture box, measured as a browser would: `width` × `height` CSS pixels at (`left`, `top`) on the page.
 * Its wheel listener is kept so a test can turn the wheel over it.
 */
async function measure(runtime, draw, { width = 800, height = 450, left = 100, top = 50 } = {}) {
  const [node] = renderedNodes(draw(), (node) => node.props?.["data-lab-viewer-viewport"] !== undefined);
  assert.ok(node, "no viewport around the picture");
  const listeners = {};
  node.props.ref.current = {
    clientWidth: width, clientHeight: height,
    getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }),
    addEventListener: (name, listener) => { listeners[name] = listener; },
    removeEventListener: () => {},
  };
  await runtime.flushEffects();
  return { listeners, left, top, width, height };
}
const viewportOf = (tree) => renderedNodes(tree, (node) => node.props?.["data-lab-viewer-viewport"] !== undefined)[0];
const paneOf = (tree, which) => renderedNodes(tree, (node) => node.props?.["data-lab-viewer-pane"] === which)[0];
/** Put stand-ins behind both players and let them report their metadata, as the browser does on load. */
function load(tree) {
  const result = fakeVideo();
  const source = fakeVideo();
  const resultNode = player(tree, "The result");
  const sourceNode = player(tree, "The source");
  resultNode.props.ref.current = result;
  sourceNode.props.ref.current = source;
  resultNode.props.onLoadedMetadata({ currentTarget: result });
  sourceNode.props.onLoadedMetadata({ currentTarget: source });
  sourceNode.props.onLoadedData({ currentTarget: source });
  return { result, source };
}

test("a finished clip plays from one clock: Play and Pause move both players, and neither carries the browser's controls", async () => {
  const { runtime, draw } = await mount(clipChain());
  try {
    const tree = draw();
    const videos = renderedNodes(tree, (node) => node.type === "video");
    assert.equal(videos.length, 2, "the source under the result");
    const clipped = renderedNodes(tree, (node) => node.props?.style?.clipPath);
    assert.equal(clipped.length, 1);
    assert.equal(clipped[0].props["data-lab-viewer-pane"], "result", "the result's pane is the clipped layer");
    const inClip = renderedNodes(clipped[0], (node) => node.type === "video");
    assert.deepEqual(inClip.map((node) => node.props["aria-label"]), ["The result"], "and it holds the result alone");
    assert.equal(inClip[0].props.controls, undefined, "a clip-path would clip the browser's controls away with the picture");
    assert.ok(videos.every((node) => node.props.controls === undefined), "no player carries its own controls; the transport drives both");
    assert.ok(videos.every((node) => node.props.loop === true && node.props.preload === "auto"), "both loop, and both load a frame to show");

    const { result, source } = load(tree);
    assert.match(text(draw()), /frame 0 \/ 120 0:00\.00 \/ 0:05\.04/, "the bar reads the frame on screen (from 0, at the source's own count), the result's moment and its length");
    assert.equal(source.currentTime, 0, "on load both show frame 0");

    await clickRendered(renderedButton(draw(), "Play"));
    assert.deepEqual([result.plays, source.plays], [1, 1], "Play plays both");
    assert.ok(renderedButton(draw(), "Pause"), "playing, the one button offers Pause");

    /* The result is the clock: a source that stalled is put on the result's moment, one that drifts is nudged. */
    result.currentTime = 2;
    source.currentTime = 1.2;
    player(draw(), "The result").props.onTimeUpdate({ currentTarget: result });
    assert.equal(source.currentTime, 2, "a source far off jumps to the result's moment");
    source.currentTime = 2 - 0.03;
    player(draw(), "The result").props.onTimeUpdate({ currentTarget: result });
    assert.ok(source.playbackRate > 1 && source.currentTime === 2 - 0.03, "a source a frame behind catches up without a jump");
    assert.match(text(draw()), /frame 48 \/ 120 0:02\.00 \/ 0:05\.04/);
    result.currentTime = 0.04;
    source.currentTime = LENGTH - 0.05;
    player(draw(), "The result").props.onTimeUpdate({ currentTarget: result });
    assert.equal(source.currentTime, 0.04, "when the result loops, the source loops with it");

    result.currentTime = 2;
    await clickRendered(renderedButton(draw(), "Pause"));
    assert.deepEqual([result.paused, source.paused], [true, true], "Pause pauses both");
    assert.ok(result.pauses >= 1 && source.pauses >= 1);
    assert.equal(source.currentTime, result.currentTime, "paused on the same moment");
    assert.equal(source.playbackRate, 1);

    labelled(draw(), "Scrub the source and the result").props.onChange({ target: { value: "750" } });
    assert.equal(result.currentTime, 0.75 * LENGTH, "the scrub bar moves the result");
    assert.equal(source.currentTime, result.currentTime, "and the source to the same moment");
    assert.deepEqual([result.paused, source.paused], [true, true], "a scrub leaves both paused on it");
    assert.match(text(draw()), /frame 90 \/ 120 0:03\.75 \/ 0:05\.04/, "3.78 s is frame 90, and the clock reads that frame's first hundredth");

    /* A step lands on the MIDDLE of the next frame of the source's own rate, never on its edge. */
    await clickRendered(renderedButton(draw(), "+1 frame"));
    assert.ok(Math.abs(result.currentTime - 91.5 * FRAME) < 1e-9, "the middle of frame 91, one frame of the source's own rate on");
    assert.equal(source.currentTime, result.currentTime);
    assert.match(text(draw()), /frame 91 \/ 120 0:03\.80 \/ 0:05\.04/);
    await clickRendered(renderedButton(draw(), "−1 frame"));
    assert.ok(Math.abs(source.currentTime - 90.5 * FRAME) < 1e-9);
    assert.match(text(draw()), /frame 90 \/ 120 0:03\.75/);
  } finally {
    runtime.dispose();
  }
});

test("both players start muted, and Sound plays the result's audio only; a silent result says so", async () => {
  const { runtime, draw } = await mount(clipChain());
  try {
    const { result, source } = load(draw());
    assert.equal(player(draw(), "The result").props.muted, true, "the result starts muted");
    assert.equal(player(draw(), "The source").props.muted, true);
    await clickRendered(renderedButton(draw(), "Sound off"));
    assert.equal(renderedButton(draw(), "Sound on").props["aria-pressed"], true);
    assert.equal(player(draw(), "The result").props.muted, false);
    assert.equal(result.muted, false, "the result's own player is unmuted");
    assert.equal(player(draw(), "The source").props.muted, true, "the source never sounds");
    source.muted = false;
    await clickRendered(renderedButton(draw(), "Play"));
    assert.equal(source.muted, true, "Play mutes the source on the player itself");
    assert.equal(result.muted, false);
  } finally {
    runtime.dispose();
  }

  const silent = await mount(clipChain({ audio: false }));
  try {
    const tree = silent.draw();
    assert.match(text(tree), /no sound/);
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^Sound/.test(renderedText(node).trim())).length, 0, "no sound button for a result with no audio");
  } finally {
    silent.runtime.dispose();
  }
});

test("the divider sits on the frame between SOURCE and RESULT, and moves with the range and with a drag", async () => {
  const { runtime, draw } = await mount(clipChain());
  try {
    /* A 4K result in an 800 × 450 picture box at (100, 50): Fit draws it at 800 / 3840, the line at half its width. */
    await measure(runtime, draw);
    let tree = draw();
    assert.equal(divider(tree).props.style.left, 400);
    assert.equal(tag(tree, "Source").props.style.right, 800 - 400 + 10, "SOURCE sits left of the line");
    assert.equal(tag(tree, "Result").props.style.left, 400 + 10, "RESULT sits right of the line");
    assert.equal(viewportOf(tree).props.style["--lab-aspect"], "3840 / 2160", "the picture box keeps the result's shape");

    labelled(tree, "Wipe between the source and the result").props.onChange({ target: { value: "80" } });
    tree = draw();
    assert.equal(paneOf(tree, "result").props.style.clipPath, "inset(0 0 0 640px)", "the range moves the wipe");
    assert.equal(divider(tree).props.style.left, 640, "and the line with it");
    assert.equal(tag(tree, "Result").props.style.left, 650);

    const captured = [];
    const handle = { setPointerCapture: (id) => captured.push(["set", id]), releasePointerCapture: (id) => captured.push(["release", id]) };
    const press = (pointerId, clientX) => divider(draw()).props.onPointerDown({ pointerId, clientX, preventDefault() {}, stopPropagation() {}, currentTarget: handle });
    const move = (pointerId, clientX) => divider(draw()).props.onPointerMove({ pointerId, clientX, currentTarget: handle });
    press(7, 100 + 201);
    assert.equal(paneOf(draw(), "result").props.style.clipPath, "inset(0 0 0 200px)", "pressing the line puts it under the pointer, on a whole percent");
    move(7, 100 + 720);
    tree = draw();
    assert.equal(paneOf(tree, "result").props.style.clipPath, "inset(0 0 0 720px)", "dragging moves the wipe");
    assert.equal(divider(tree).props.style.left, 720);
    assert.equal(labelled(tree, "Wipe between the source and the result").props.value, 90, "the range is the same control");
    move(8, 150);
    assert.equal(divider(draw()).props.style.left, 720, "another pointer does not move it");
    move(7, 2000);
    assert.equal(divider(draw()).props.style.left, 800, "held to the frame");
    divider(draw()).props.onPointerUp({ pointerId: 7, currentTarget: handle });
    move(7, 150);
    assert.equal(divider(draw()).props.style.left, 800, "released, the line stays where it was let go");
    assert.deepEqual(captured, [["set", 7], ["release", 7]]);

    /* 1:1 opens on the line, centred: a 4K frame is wider than the stage, and the line is what is judged. */
    labelled(draw(), "Wipe between the source and the result").props.onChange({ target: { value: "25" } });
    await clickRendered(renderedButton(draw(), "1:1"));
    tree = draw();
    const [content] = renderedNodes(paneOf(tree, "result"), (node) => node.props?.["data-lab-viewer-content"] !== undefined);
    assert.equal(content.props.style.transform, "translate(-560px, -855px) scale(1)", "the result pixel for pixel, the line's picture column in the middle of the view");
    assert.equal(divider(tree).props.style.left, 400, "the line in the middle");
    assert.equal(renderedNodes(tree, (node) => node.type === "output")[0].props.children, "100%");
  } finally {
    runtime.dispose();
  }
});

test("a follower shorter than the clock holds its last frame until the clock loops, and the clock never reads ahead", async () => {
  const { labFollowClock, labClockText } = await import("@/lib/lab/lab-transport");
  /* A first-window-only result can be shorter than its source; a V2V result can be a frame short of its source. */
  const clock = fakeVideo({ paused: false, currentTime: LENGTH - FRAME / 4 });
  /* It has just looped on its own (its `loop` attribute) while the clock is still in its last frames. */
  const follower = fakeVideo({ paused: false, duration: LENGTH - 2 * FRAME, currentTime: 0.02 });
  labFollowClock(clock, follower, FRAME);
  assert.equal(follower.paused, true, "past its own end it waits, instead of looping ahead of the clock");
  assert.ok(Math.abs(follower.currentTime - (follower.duration - FRAME / 2)) < 1e-9, "on its last frame");
  clock.currentTime = 0.01;
  labFollowClock(clock, follower, FRAME);
  assert.equal(follower.currentTime, 0.01, "the clock loops and the follower starts again with it");
  assert.equal(follower.paused, false);
  follower.currentTime = 0.01 + 0.1;
  labFollowClock(clock, follower, FRAME);
  assert.ok(follower.playbackRate < 1, "ahead by less than a quarter second, it slows rather than jumps");
  assert.equal(follower.currentTime, 0.11);

  assert.deepEqual([0, 2.52, 5.0417, 59.99, 65.3, NaN].map(labClockText), ["0:00.0", "0:02.5", "0:05.0", "0:59.9", "1:05.3", "0:00.0"]);
});

test("zoomed in, SOURCE and RESULT stay in view beside the line: drawn over the viewport, never on the picture that pans", async () => {
  const { runtime, draw } = await mount(clipChain());
  try {
    await measure(runtime, draw);
    let tree = draw();
    const legend = renderedNodes(tree, (node) => node.props?.["data-wipe-legend"] !== undefined).map((node) => renderedText(node));
    assert.deepEqual(legend, ["Source ◂", "▸ Result"], "the row above the frame says which side is which, whatever is in view");

    /* A 4K result in an 800 × 450 box, the line at a quarter: 960 px into a 3840 px frame, opened at 1:1 on the line. */
    labelled(tree, "Wipe between the source and the result").props.onChange({ target: { value: "25" } });
    await clickRendered(renderedButton(draw(), "1:1"));
    tree = draw();
    const [overlay] = renderedNodes(tree, (node) => node.props?.["data-wipe-tags"] !== undefined);
    assert.ok(overlay && renderedNodes(overlay, isTag).length === 2, "both tags are drawn over the viewport");
    assert.equal(renderedNodes(paneOf(tree, "result"), isTag).length + renderedNodes(paneOf(tree, "source"), isTag).length, 0, "no tag moves with the picture");

    const edges = (tree) => ({ source: 800 - tag(tree, "Source").props.style.right, result: tag(tree, "Result").props.style.left });
    const inView = (x) => x >= 0 && x <= 800;
    assert.deepEqual(edges(tree), { source: 400 - 10, result: 400 + 10 }, "SOURCE just left of the line, RESULT just right of it");

    /* A drag pans the picture: 560 px to the right puts the frame's left edge at the box's left, the line 960 px in. */
    const view = viewportOf(draw());
    const surface = { setPointerCapture() {}, releasePointerCapture() {} };
    const drag = (fromX, toX) => {
      viewportOf(draw()).props.onPointerDown({ button: 0, pointerId: 3, clientX: fromX, clientY: 200, currentTarget: surface });
      viewportOf(draw()).props.onPointerMove({ pointerId: 3, clientX: toX, clientY: 200, currentTarget: surface });
      viewportOf(draw()).props.onPointerUp({ pointerId: 3, currentTarget: surface });
    };
    assert.ok(view);
    drag(300, 860);
    tree = draw();
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-wipe-divider"] !== undefined).length, 0, "the line is out of view to the right");
    assert.equal(edges(tree).source, 800 - 10, "all that shows is source, and SOURCE is held to the edge");
    assert.ok(!inView(edges(tree).result), "RESULT is out of view with the result");

    drag(3200, 160);
    tree = draw();
    assert.equal(edges(tree).result, 10, "panned to the frame's right end: RESULT is held to the edge");
    assert.ok(!inView(edges(tree).source));
  } finally {
    runtime.dispose();
  }
});

test("the Wipe range moves the line a visible step per arrow: one percent, ten with Shift", async () => {
  const { runtime, draw } = await mount(clipChain());
  try {
    await measure(runtime, draw);
    const range = () => labelled(draw(), "Wipe between the source and the result");
    const press = (key, shiftKey = false) => {
      let taken = false;
      range().props.onKeyDown({ key, shiftKey, preventDefault() { taken = true; } });
      return taken;
    };
    assert.equal(range().props.step, 1, "the range itself steps a whole percent");
    for (let count = 0; count < 5; count += 1) assert.equal(press("ArrowRight"), true, "the arrow moves the line here, not the browser a second time");
    assert.equal(divider(draw()).props.style.left, 440, "five presses, five percent (a tenth of a percent each crossed the frame in a thousand)");
    press("ArrowRight", true);
    assert.equal(divider(draw()).props.style.left, 520, "Shift and an arrow, ten");
    press("ArrowLeft", true);
    press("ArrowDown");
    assert.equal(divider(draw()).props.style.left, 432);
    assert.equal(paneOf(draw(), "result").props.style.clipPath, "inset(0 0 0 432px)", "the picture with it");
    for (let count = 0; count < 20; count += 1) press("ArrowLeft", true);
    assert.equal(divider(draw()).props.style.left, 0, "held to the frame");
    assert.equal(press("Home"), false, "Home, End and the page keys stay the browser's own");
  } finally {
    runtime.dispose();
  }
});

test("a clock that is buffering or seeking is not playing: the source waits on its moment, is never re-seeked tick after tick, and starts again on it", async () => {
  const { labFollowClock } = await import("@/lib/lab/lab-transport");
  /* The 4K result buffers with `paused` still false (readyState 2, HAVE_CURRENT_DATA), while the source has run on. */
  const clock = fakeVideo({ paused: false, currentTime: 4.01, readyState: 2 });
  const follower = fakeVideo({ paused: false, currentTime: 4.06 });
  labFollowClock(clock, follower, FRAME);
  assert.equal(follower.paused, true, "the source waits while the result buffers, instead of playing on and being jumped back");
  assert.equal(follower.currentTime, 4.01, "on the result's moment");
  const held = follower.seeks;
  for (let tick = 0; tick < 30; tick += 1) labFollowClock(clock, follower, FRAME);
  assert.equal(follower.seeks, held, "held, not re-seeked every tick");
  assert.equal(follower.plays, 0);

  /* It loops: the result seeks back to the start, which is not playing either. */
  Object.assign(clock, { readyState: 4, seeking: true, at: 0 });
  labFollowClock(clock, follower, FRAME);
  assert.deepEqual([follower.paused, follower.currentTime], [true, 0], "the source waits on the start with it");

  /* The result moves again, two frames on: the source starts ON its moment, not nudged up to it over seconds. */
  Object.assign(clock, { seeking: false, at: 2 * FRAME });
  labFollowClock(clock, follower, FRAME);
  assert.deepEqual([follower.paused, follower.currentTime, follower.playbackRate], [false, 2 * FRAME, 1]);

  /* Now the SOURCE buffers, half a second behind: it is left to load, however far the result moves. */
  Object.assign(follower, { readyState: 2, at: 1 });
  const loading = follower.seeks;
  for (let tick = 1; tick <= 30; tick += 1) {
    clock.at = 1.5 + tick / 60;
    labFollowClock(clock, follower, FRAME);
  }
  assert.equal(follower.seeks, loading, "a seek every tick would restart the load it is waiting on");
  assert.equal(follower.paused, false);
  follower.readyState = 4;
  labFollowClock(clock, follower, FRAME);
  assert.deepEqual([follower.seeks, follower.currentTime], [loading + 1, clock.currentTime], "once it can play, it is put on the result's moment once");
  Object.assign(follower, { seeking: true, at: 0.5 });
  labFollowClock(clock, follower, FRAME);
  labFollowClock(clock, follower, FRAME);
  assert.equal(follower.seeks, loading + 1, "nor is a seek in flight replaced by another");
});

test("between the browser's events the source is kept on the result's moment: when it loads late, and on every painted frame while playing", async () => {
  const frames = animationFrames();
  const { runtime, draw } = await mount(clipChain());
  try {
    const tree = draw();
    const result = fakeVideo();
    const source = fakeVideo();
    player(tree, "The result").props.ref.current = result;
    player(tree, "The source").props.ref.current = source;
    player(tree, "The result").props.onLoadedMetadata({ currentTarget: result });
    /* The result has loaded and stands on 2 s before the source has a frame to show. */
    result.currentTime = 2;
    player(tree, "The source").props.onLoadedData({ currentTarget: source });
    assert.deepEqual([source.currentTime, source.paused], [2, true], "a source that loads after the result is put on the result's moment");

    await clickRendered(renderedButton(draw(), "Play"));
    draw();
    await runtime.flushEffects();
    assert.equal(frames.pending, 1, "playing, the transport asks for the next painted frame");
    /* No timeupdate yet (they come about four a second): the source has fallen half a second behind. */
    result.currentTime = 3;
    source.currentTime = 2.5;
    frames.run();
    assert.equal(source.currentTime, 3, "the next painted frame puts it back on the result's moment");
    assert.equal(frames.pending, 1, "and asks for the one after");
    assert.match(text(draw()), /frame 72 \/ 120 0:03\.00 \/ 0:05\.04/, "the bar moves with the clock between timeupdates");
    source.currentTime = 3 - 0.03;
    frames.run();
    assert.ok(source.playbackRate > 1 && source.currentTime === 3 - 0.03, "a frame behind, it is nudged rather than jumped");
  } finally {
    runtime.dispose();
    frames.restore();
  }
});

test("a clock that stops without a pause event (its player replaced, or given another file) leaves the button offering Play, and one press plays", async () => {
  const frames = animationFrames();
  const { runtime, draw } = await mount(clipChain());
  try {
    const { source } = load(draw());
    await clickRendered(renderedButton(draw(), "Play"));
    draw();
    await runtime.flushEffects();
    assert.ok(renderedButton(draw(), "Pause"));

    /* The chain's result is replaced as the job finishes: a new player, paused on frame 0; the old one's pause never reaches the transport. */
    const replaced = fakeVideo();
    player(draw(), "The result").props.ref.current = replaced;
    source.currentTime = 1.5;
    frames.run();
    assert.ok(renderedButton(draw(), "Play"), "the button offers Play over players that stand still, not Pause");
    assert.deepEqual([source.paused, source.currentTime], [true, 0], "the source is paused on the new clock's moment");
    assert.equal(frames.pending, 0, "and nothing is left ticking");
    await clickRendered(renderedButton(draw(), "Play"));
    assert.deepEqual([replaced.paused, source.paused], [false, false], "one press plays both");
    draw();
    await runtime.flushEffects();

    /* The same player given another file: loading pauses it with `emptied` and no `pause`, and forgets its length. */
    Object.assign(replaced, { paused: true, at: 0, duration: NaN });
    player(draw(), "The result").props.onEmptied({ currentTarget: replaced });
    assert.ok(renderedButton(draw(), "Play"), "at once, not only on the next painted frame");
    assert.deepEqual([replaced.paused, source.paused, source.currentTime], [true, true, 0], "both held at the start");
    assert.match(text(draw()), /0:00\.00 \/ 0:00\.00/, "no length until the new file's is read");
    assert.doesNotMatch(text(draw()), /frame \d+ \//, "and no frame number until its frames can be counted");
  } finally {
    runtime.dispose();
    frames.restore();
  }
});

test("a still's wipe has the divider and the labels and no transport", async () => {
  const { runtime, draw } = await mount(stillChain());
  try {
    await measure(runtime, draw);
    let tree = draw();
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 0);
    const pictures = renderedNodes(tree, (node) => node.type === "img");
    assert.deepEqual(pictures.map((node) => node.props.alt), ["The source", "The result"]);
    assert.equal(paneOf(tree, "result").props.style.clipPath, "inset(0 0 0 400px)");
    assert.ok(divider(tree) && tag(tree, "Source") && tag(tree, "Result"));
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /^(Play|Pause|[−+]1 frame|Sound)/.test(renderedText(node).trim())).length, 0, "nothing to play");
    assert.equal(renderedNodes(tree, (node) => node.props?.["aria-label"] === "Scrub the source and the result").length, 0, "nothing to scrub");
    assert.doesNotMatch(text(tree), /0:00\.0/);
    labelled(tree, "Wipe between the source and the result").props.onChange({ target: { value: "30" } });
    tree = draw();
    assert.equal(paneOf(tree, "result").props.style.clipPath, "inset(0 0 0 240px)");
    assert.equal(divider(tree).props.style.left, 240);
  } finally {
    runtime.dispose();
  }
});
