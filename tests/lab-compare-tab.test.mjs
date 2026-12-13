/**
 * THE FULL COMPARE (lab plan step 7), mounted with HTTP intercepted.
 *
 * Driven through the real component and its real callbacks; the receipts are
 * fixtures shaped as `labRecipeFromReceipt` returns them, and the badge and
 * the difference table are computed by the real `compareLabRecipes`. What is
 * held:
 *  - two to four takes: each pane after A carries its badge against A
 *    (reproduction, controlled on one named knob, not controlled);
 *  - one set of controls moves every take (play, pause, a frame back or on,
 *    the scrub bar), including C and D, and a layout switch that remounts
 *    every take while they play leaves the button offering Play;
 *  - a wipe clips A over B at the slider, and a flicker swaps them in place;
 *  - 1:1 draws each take at full size with the same crop, edges one press away;
 *  - a verdict on A and B is POSTed once and the pair's verdicts are read back;
 *  - ONE STAGE (owner, 2026-09-26: "we have to be able to show all four at
 *    the same time"): four takes are four panes on one stage whose last row
 *    is the transport, each labelled on its frame and drawn at its own shape;
 *    a pane pressed (or Enter) is enlarged with the rest in a strip, pressed
 *    again or Esc brings them back, and no player changes parent on the way;
 *    the difference table and the verdict sit in a drawer that opens and
 *    closes without touching the stage; the stage's height and the column
 *    count are held as values;
 *  - a paused moment survives a switch from side by side to the wipe (new
 *    players load on it), and the wipe and the flicker share their players;
 *  - REVIEW FIXES (2026-09-26): the stage keeps its fitted height when the
 *    drawer stacks under it (no flex basis of 0 below lg); it is fitted again
 *    when anything above it changes height without the window being resized
 *    (the queue opening, an error line, the header wrapping); each label sits
 *    in a row ABOVE its frame with the badge before the package and seed; and
 *    an enlarged pane draws no caption over its own foot.
 * The server side of the verdict is tests/lab-verdicts.test.mjs. What the
 * stage looks like at 1920x1080, 1440x900 and a phone was checked by eye in
 * headless Chromium (the commit that built it says where), not here.
 *
 * Break-tested 2026-09-26 (each failed a test here, then restored): the
 * transport drawn after the stage instead of inside it; the enlarged pane
 * moved into a parent of its own; Enter ignored on a pane; the window's Esc
 * listener never added; the drawer's button a no-op; the pane label without
 * the badge; the label left on a pane under the pointer; the frame's shape
 * fixed at 16:9; `labCompareColumns` answering four across whenever it can;
 * a clock that loads while paused left at frame 0; the flicker drawing A
 * before B again. And (review fixes, each failed here, then restored): the
 * stage's unprefixed flex-1 back; the stage watched through the page's body
 * alone; the label drawn inside the frame again; the badge after the seed;
 * the caption drawn on the enlarged pane.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { labCompareColumns, labCompareStageHeight, labCompareStageWatch } from "@/lib/lab/lab-compare-view";

const A = "aaaaaaaa-2222-4333-8444-555555555555";
const B = "bbbbbbbb-2222-4333-8444-555555555555";
const C = "cccccccc-2222-4333-8444-555555555555";
const D = "dddddddd-2222-4333-8444-555555555555";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");

function recipe(runId, { seed = 7, crf = 23, sampler = "euler_ancestral" } = {}) {
  return {
    runId, available: true, status: "succeeded", createdAt: null, startedAt: null, finishedAt: null, wallSeconds: null,
    packageId: "ltx25-lab-i2v-two-stage", revisionId: "ltx25-lab-i2v-two-stage@sha256:1",
    prompt: "rain",
    bindings: [
      { slot: "seed", value: seed, path: ["1025", "inputs", "noise_seed"] },
      { slot: "saveCrf", value: crf, path: ["1001", "inputs", "codec.encoding.crf"] },
      { slot: "fps", value: 25, path: ["1013", "inputs", "fps"] },
      { slot: "width", value: 1920, path: ["1013", "inputs", "width"] },
      { slot: "height", value: 1088, path: ["1013", "inputs", "height"] },
    ],
    graphSource: "executed",
    seeds: [{ nodeId: "1025", classType: "RandomNoise", field: "noise_seed", value: seed }],
    weights: [],
    sampling: [
      { nodeId: "1025", classType: "RandomNoise", literals: { noise_seed: seed } },
      { nodeId: "1113", classType: "KSamplerSelect", literals: { sampler_name: sampler } },
    ],
    conditioning: [], output: [{ nodeId: "1001", classType: "SaveVideo", literals: { "codec.encoding.crf": crf } }], other: [],
    inputs: [], outputs: [], memoryPolicy: null, lastError: null,
  };
}

function listing(runId) {
  return {
    runId, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", sourceSha256: "d".repeat(64), prompt: `take ${runId.slice(0, 4)}`, seed: 7,
    parentRunId: null, relation: null, variedKnob: null, starred: false, tags: [], note: "", settledAt: null,
    createdAt: "2026-09-26T12:00:00Z", updatedAt: "2026-09-26T12:00:00Z", status: "succeeded", lastError: null,
    startedAt: null, finishedAt: null,
    output: { ref: { filename: `${runId}.mp4`, subfolder: `video/lab/${runId}`, type: "output" }, sha256: "e".repeat(64), byteLength: 1, mediaKind: "video" },
    memoryPolicy: null,
  };
}

const RECIPES = {
  [A]: recipe(A),
  [B]: recipe(B, { crf: 12 }),
  [C]: recipe(C),
  [D]: recipe(D, { crf: 12, sampler: "euler" }),
};

let restoreFetch = null;
afterEach(() => {
  restoreFetch?.();
  restoreFetch = null;
});

function intercept(handler) {
  const requests = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    return handler(String(url), init);
  };
  restoreFetch = () => { globalThis.fetch = original; };
  return requests;
}

function routes(verdicts = []) {
  return (url, init) => {
    if (url.startsWith("/api/lab/runs?")) return Response.json({ runs: [A, B, C, D].map(listing) });
    const runMatch = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(url);
    if (runMatch) return Response.json({ run: listing(runMatch[1]) });
    const recipeMatch = /^\/api\/lab\/recipe\/(.+)$/.exec(url);
    if (recipeMatch) return Response.json({ recipe: RECIPES[recipeMatch[1]] });
    if (url === `/api/lab/verdicts?a=${A}&b=${B}`) return Response.json({ verdicts });
    if (url === "/api/lab/verdicts" && init.method === "POST") {
      const body = JSON.parse(init.body);
      verdicts.unshift({ verdictId: `v${verdicts.length}`, runA: body.a, runB: body.b, verdict: body.verdict, note: body.note, comparison: "controlled", knob: "slot:saveCrf", createdAt: "2026-09-26T23:00:00Z" });
      return Response.json({ verdict: verdicts[0] }, { status: 201 });
    }
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  };
}

async function mount(initialRuns, handler) {
  const requests = intercept(handler);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/compare-tab", "@/components/rnd/lab/take-browser/take-slot"] });
  const { LabCompareTab } = await runtime.load("@/components/rnd/lab/compare-tab");
  const opened = [];
  const draw = () => runtime.render(LabCompareTab, { initialRuns, onOpenRun: (id) => opened.push(id) });
  draw();
  await runtime.flushEffects();
  draw();
  await runtime.flushEffects();
  return { runtime, draw, requests, opened, settle: async () => { draw(); await runtime.flushEffects(); return draw(); } };
}

/** Give every rendered <video> a fake element so the synced controls have something to move. */
function fakeVideos(tree) {
  return renderedNodes(tree, (node) => node.type === "video").map((node) => {
    const video = {
      currentTime: 2,
      duration: 10,
      paused: true,
      playbackRate: 1,
      plays: 0,
      pauses: 0,
      play() { this.plays += 1; this.paused = false; return Promise.resolve(); },
      pause() { this.pauses += 1; this.paused = true; },
    };
    node.props.ref.current = video;
    return video;
  });
}

test("four takes: each pane after A is badged against A from both receipts, and one set of controls moves them all", async () => {
  const client = await mount([A, B, C, D], routes());
  try {
    const tree = await client.settle();
    const body = text(tree);
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 4, "two to four takes, side by side");
    assert.match(body, /controlled: only slot:saveCrf differs from A/, "B changed one knob");
    assert.match(body, /reproduction: the same recipe as A/, "C is A's recipe");
    assert.match(body, /not controlled: 2 differences from A/, "D changed two");
    assert.match(body, /A and B · Controlled: exactly one thing differs, slot:saveCrf\./);
    const videos = fakeVideos(tree);
    assert.equal(renderedNodes(tree, (node) => node.type === "video" && node.props.controls).length, 0, "no pane carries the browser's own controls: the one transport drives them");
    await clickRendered(renderedButton(client.draw(), "Play"));
    assert.deepEqual(videos.map((video) => video.plays), [1, 1, 1, 1]);
    await clickRendered(renderedButton(client.draw(), "Pause"));
    assert.deepEqual(videos.map((video) => video.pauses), [1, 1, 1, 1]);
    assert.ok(renderedButton(client.draw(), "Play"), "paused, the one button offers Play again");
    /* 2 s at A's 25 fps is frame 50; a step lands on the middle of the next frame, on every take. */
    await clickRendered(renderedButton(client.draw(), "+1 frame"));
    assert.ok(videos.every((video) => Math.abs(video.currentTime - 51.5 / 25) < 1e-9), "one frame at A's bound frame rate, on every take");
    assert.match(text(client.draw()), /frame 51 \/ 249 0:02\.04 \/ 0:10\.00/, "the bar says which frame of A is on screen, from 0");
    await clickRendered(renderedButton(client.draw(), "−1 frame"));
    assert.ok(videos.every((video) => Math.abs(video.currentTime - 50.5 / 25) < 1e-9));
    assert.match(text(client.draw()), /frame 50 \/ 249 0:02\.00/);
    const [scrub] = renderedNodes(client.draw(), (node) => node.props?.["aria-label"] === "Scrub every take");
    scrub.props.onChange({ target: { value: "500" } });
    assert.ok(videos.every((video) => video.currentTime === 5), "the same moment of A in every take");
    assert.match(text(client.draw()), /frame 125 \/ 249 0:05\.00 \/ 0:10\.00/, "the bar reads A's frame, moment and length");
    const [open] = renderedNodes(client.draw(), (node) => node.type === "button" && renderedText(node) === D.slice(0, 8));
    await clickRendered(open);
    assert.deepEqual(client.opened, [D]);
  } finally {
    client.runtime.dispose();
  }
});

test("switching the layout while the takes play remounts every one: the button offers Play again, and one press plays them", async () => {
  /* The browser's animation frames, run by hand: the transport checks its clock on each. */
  const had = { requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  const frames = new Map();
  let next = 0;
  globalThis.requestAnimationFrame = (callback) => { next += 1; frames.set(next, callback); return next; };
  globalThis.cancelAnimationFrame = (handle) => { frames.delete(handle); };
  const client = await mount([A, B], routes());
  try {
    fakeVideos(await client.settle());
    await clickRendered(renderedButton(client.draw(), "Play"));
    await client.settle();
    assert.ok(renderedButton(client.draw(), "Pause"));
    assert.equal(frames.size, 1, "playing, the transport watches its clock every painted frame");

    /* Grid to wipe mounts new players, paused where they load; the old A's pause never reaches the transport. */
    await clickRendered(renderedButton(client.draw(), "Wipe"));
    const remounted = fakeVideos(client.draw());
    assert.equal(remounted.length, 2);
    for (const callback of [...frames.values()]) { frames.clear(); callback(0); }
    assert.ok(renderedButton(client.draw(), "Play"), "Play, not Pause over two takes that stand still");
    await clickRendered(renderedButton(client.draw(), "Play"));
    assert.deepEqual(remounted.map((video) => [video.plays, video.paused]), [[1, false], [1, false]], "one press plays both");
  } finally {
    client.runtime.dispose();
    for (const [name, value] of Object.entries(had)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

test("a wipe clips A over B at the slider, a flicker swaps them in place, and Swap turns the pair round", async () => {
  const client = await mount([A, B], routes());
  try {
    await clickRendered(renderedButton(await client.settle(), "Wipe"));
    let tree = client.draw();
    const clipped = renderedNodes(tree, (node) => node.type === "video" && node.props.style?.clipPath);
    assert.equal(clipped.length, 1, "only A is clipped");
    assert.equal(clipped[0].props.src.includes(A), true);
    assert.equal(clipped[0].props.style.clipPath, "inset(0 50% 0 0)");
    const [slider] = renderedNodes(tree, (node) => node.props?.["aria-label"] === "Wipe between A and B");
    slider.props.onChange({ target: { value: "80" } });
    tree = client.draw();
    assert.equal(renderedNodes(tree, (node) => node.type === "video" && node.props.style?.clipPath)[0].props.style.clipPath, "inset(0 20% 0 0)");

    await clickRendered(renderedButton(tree, "Flicker"));
    tree = client.draw();
    const hidden = () => renderedNodes(client.draw(), (node) => node.type === "video" && /opacity-0/.test(node.props.className)).map((node) => node.props.src.includes(B) ? "B" : "A");
    assert.deepEqual(hidden(), ["B"], "A shows first");
    await clickRendered(renderedButton(tree, "Show B"));
    assert.deepEqual(hidden(), ["A"]);
    await clickRendered(renderedButton(client.draw(), "Flicker every half second"));
    await client.settle();
    assert.ok(renderedButton(client.draw(), "Stop flicker"), "the flicker runs until stopped");
    await clickRendered(renderedButton(client.draw(), "Stop flicker"));

    await clickRendered(renderedButton(client.draw(), "Swap A and B"));
    const swapped = await client.settle();
    const [slotA] = renderedNodes(swapped, (node) => node.type === "button" && /^Run A:/.test(node.props?.["aria-label"] ?? ""));
    assert.equal(slotA.props["aria-label"], `Run A: ${B.slice(0, 8)}; choose another`, "A's slot now holds B");
    assert.match(slotA.props.className, /\bh-6\b/, "each slot is the height of the Select size=xs it replaced, so the header keeps its one row");
  } finally {
    client.runtime.dispose();
  }
});

test("1:1 draws every take at full size with the same crop, and the edges are one press away", async () => {
  const client = await mount([A, B], routes());
  try {
    await clickRendered(renderedButton(await client.settle(), "Fit"));
    let videos = renderedNodes(client.draw(), (node) => node.type === "video");
    assert.ok(videos.every((node) => node.props.style.objectFit === "none" && node.props.style.objectPosition === "50% 50%"));
    const [corner] = renderedNodes(client.draw(), (node) => node.type === "button" && renderedText(node) === "bottom right");
    await clickRendered(corner);
    videos = renderedNodes(client.draw(), (node) => node.type === "video");
    assert.ok(videos.every((node) => node.props.style.objectPosition === "100% 100%"), "the same crop in every pane");
    const [across] = renderedNodes(client.draw(), (node) => node.props?.["aria-label"] === "Crop across");
    across.props.onChange({ target: { value: "30" } });
    const [down] = renderedNodes(client.draw(), (node) => node.props?.["aria-label"] === "Crop down");
    down.props.onChange({ target: { value: "0" } });
    assert.ok(renderedNodes(client.draw(), (node) => node.type === "video").every((node) => node.props.style.objectPosition === "30% 0%"));
    await clickRendered(renderedButton(client.draw(), "1:1 (full size)"));
    assert.ok(renderedNodes(client.draw(), (node) => node.type === "video").every((node) => !node.props.style?.objectFit));
  } finally {
    client.runtime.dispose();
  }
});

test("a verdict on A and B is saved once against both Runs, and the pair's verdicts are read back", async () => {
  const stored = [];
  const client = await mount([A, B], routes(stored));
  try {
    const tree = await client.settle();
    assert.equal(renderedButton(tree, "Save verdict").props.disabled, true, "nothing to save before a verdict is chosen");
    await clickRendered(renderedButton(tree, "B better"));
    const [note] = renderedNodes(client.draw(), (node) => node.props?.["aria-label"] === "What you saw");
    note.props.onChange({ target: { value: "B's hands are clean at the bottom edge" } });
    await clickRendered(renderedButton(client.draw(), "Save verdict"));
    const posted = client.requests.filter((request) => request.method === "POST");
    assert.deepEqual(posted.map((request) => [request.url, request.body]), [["/api/lab/verdicts", { a: A, b: B, verdict: "b-better", note: "B's hands are clean at the bottom edge" }]]);
    const after = await client.settle();
    assert.match(text(after), /B better \(controlled on slot:saveCrf\) · B's hands are clean at the bottom edge/);
    assert.match(text(after), /Saved against both Runs\./);
  } finally {
    client.runtime.dispose();
  }
});

test("a chosen take plays whether or not the picker lists it, and one still queued plays when it lands", async () => {
  const OLD_A = "0a0a0a0a-2222-4333-8444-555555555555";
  const OLD_B = "0b0b0b0b-2222-4333-8444-555555555555";
  /* Compare lists nothing any more: each slot opens the take picker, which reads its own pages. */
  let bStatus = "queued";
  const galleryUrls = [];
  const intervals = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => { const timer = { fn, ms, cleared: false }; intervals.push(timer); return timer; };
  globalThis.clearInterval = (timer) => { if (timer && typeof timer === "object") timer.cleared = true; };
  try {
    const client = await mount([OLD_A, OLD_B], (url) => {
      if (url.startsWith("/api/lab/runs?")) { galleryUrls.push(url); return Response.json({ runs: [] }); }
      if (url === `/api/lab/runs/${OLD_A}`) return Response.json({ run: listing(OLD_A) });
      if (url === `/api/lab/runs/${OLD_B}`) return Response.json({ run: { ...listing(OLD_B), status: bStatus, output: bStatus === "succeeded" ? listing(OLD_B).output : null } });
      const recipeMatch = /^\/api\/lab\/recipe\/(.+)$/.exec(url);
      if (recipeMatch) return Response.json({ recipe: recipe(recipeMatch[1]) });
      if (url.startsWith("/api/lab/verdicts?")) return Response.json({ verdicts: [] });
      throw new Error(`unexpected ${url}`);
    });
    try {
      let tree = await client.settle();
      assert.deepEqual(galleryUrls, [], "no gallery is read: the newest-120 list the four Selects held is gone");
      assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 1, "A plays although no list ever held it");
      assert.match(text(tree), /queued/, "B says what it is doing, not 'reading…'");
      assert.doesNotMatch(text(tree), /reading…/);
      /* B lands; Compare is still reading it, so it plays without leaving the tab. */
      bStatus = "succeeded";
      const polls = intervals.filter((timer) => !timer.cleared && timer.ms === 4_000);
      assert.equal(polls.length, 1, "one poll while a chosen take is unfinished");
      await polls[0].fn();
      for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
      tree = await client.settle();
      assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 2, "B plays once it has finished");
      assert.equal(intervals.filter((timer) => !timer.cleared && timer.ms === 4_000).length, 0, "and the reading stops when every take is finished");
      assert.deepEqual(galleryUrls, [], "and still no list was read to make it play");
    } finally {
      client.runtime.dispose();
    }
  } finally {
    globalThis.setInterval = realSetInterval;
    globalThis.clearInterval = realClearInterval;
  }
});

/* The stage and what is inside it. */
const stageOf = (tree) => {
  const [stage] = renderedNodes(tree, (node) => node.props?.["data-compare-stage"] !== undefined);
  assert.ok(stage, "no stage");
  return stage;
};
const panesOf = (tree) => renderedNodes(stageOf(tree), (node) => node.type === "figure" && node.props["data-compare-pane"]);
/* The box inside a pane (the label row and the frame, fitted to the cell), and the frame: the picture. */
const paneBox = (pane) => {
  const [box] = renderedNodes(pane, (node) => node.type === "div" && node.props["data-pane-box"] !== undefined);
  assert.ok(box, "no box in the pane");
  return box;
};
const paneFrame = (pane) => {
  const [frame] = renderedNodes(pane, (node) => node.type === "div" && node.props["data-pane-frame"] !== undefined);
  assert.ok(frame, "no frame in the pane");
  return frame;
};
const captions = (tree) => renderedNodes(stageOf(tree), (node) => node.props?.["data-pane-caption"] !== undefined).map((node) => node.props["data-pane-caption"]);
const pressable = (tree, label) => {
  const matches = renderedNodes(tree, (node) => node.props?.role === "button" && node.props["aria-label"] === label);
  assert.equal(matches.length, 1, `expected one pane labelled ${JSON.stringify(label)}, saw ${matches.length}`);
  return matches[0];
};
const enlargedSlots = (tree) => panesOf(tree).filter((pane) => pane.props["data-enlarged"] !== undefined).map((pane) => pane.props["data-compare-pane"]);
const stripSlots = (tree) => panesOf(tree).filter((pane) => pane.props["data-strip"] !== undefined).map((pane) => pane.props["data-compare-pane"]);

test("four takes are four panes on one stage: each labelled in a row above its frame, at its own shape, with the transport as the stage's last row", async () => {
  const client = await mount([A, B, C, D], routes());
  try {
    const tree = await client.settle();
    const stage = stageOf(tree);
    const panes = panesOf(tree);
    assert.deepEqual(panes.map((pane) => pane.props["data-compare-pane"]), ["A", "B", "C", "D"], "every chosen take on the one stage");
    assert.ok(panes.every((pane) => renderedNodes(pane, (node) => node.type === "video").length === 1), "each pane plays its take");
    const [grid] = renderedNodes(stage, (node) => node.props?.["data-compare-grid"] !== undefined);
    assert.equal(grid.props.style["--lab-cols"], 2, "unmeasured, two by two");
    assert.equal(grid.props.style["--lab-rows"], 2);

    /* The transport is inside the stage, after the panes: Play is in view whenever the takes are. */
    const [transport] = renderedNodes(stage, (node) => node.props?.["data-compare-transport"] !== undefined);
    assert.ok(transport, "the transport is part of the stage");
    assert.ok(renderedButton(transport, "Play"));
    assert.equal(renderedNodes(transport, (node) => node.props?.["aria-label"] === "Scrub every take").length, 1);
    const rows = stage.props.children.filter(Boolean);
    assert.equal(rows.at(-1), transport, "directly under the panes");
    assert.match(stage.props.className, /md:h-\[var\(--lab-stage-h\)\]/, "the stage is as tall as the window leaves it");
    /* Stacked above the drawer (below lg), a flex basis of 0 overrode that height and every pane was 2x2 px at 768-1023 px wide. */
    const classes = stage.props.className.split(/\s+/);
    assert.ok(!classes.includes("flex-1"), "no flex basis of 0 while the stage is stacked in a column");
    assert.ok(classes.includes("flex-none") && classes.includes("lg:flex-1"), "it takes the row's free width only beside the drawer");
    const [fitted] = renderedNodes(tree, (node) => node.props?.style?.["--lab-stage-h"] !== undefined);
    assert.equal(fitted.props.style["--lab-stage-h"], labCompareStageHeight(null), "measured in the browser; a guess until then");

    /* Above the frame: slot, the badge, package and the receipt's seed. */
    const label = (slot) => text(renderedNodes(stage, (node) => node.props?.["data-pane-label"] === slot)[0]).trim();
    assert.equal(label("A"), "A reference lab-i2v-two-stage · seed 7");
    assert.equal(label("B"), "B controlled: slot:saveCrf lab-i2v-two-stage · seed 7");
    assert.equal(label("C"), "C reproduction lab-i2v-two-stage · seed 7");
    assert.equal(label("D"), "D not controlled: 2 lab-i2v-two-stage · seed 7");
    const [dLabel] = renderedNodes(stage, (node) => node.props?.["data-pane-label"] === "D");
    assert.equal(renderedNodes(dLabel, (node) => /border-danger/.test(node.props?.className ?? "")).length, 1, "in the badge's colour");
    assert.match(paneFrame(panes[3]).props.className, /border-danger/, "and the frame's edge with it");
    /*
     * The label is in a row ABOVE the frame, never on the picture: on it, it
     * covered a corner (where extra figures hide) of every take at once.
     */
    for (const pane of panes) {
      const slot = pane.props["data-compare-pane"];
      assert.equal(renderedNodes(paneFrame(pane), (node) => node.props?.["data-pane-label"] !== undefined).length, 0, `${slot}'s label is not on its picture`);
      const [first, second] = paneBox(pane).props.children.filter(Boolean);
      assert.equal(first.props["data-pane-label"], slot, `${slot}'s label is the row above the frame`);
      assert.equal(second, paneFrame(pane));
    }
    /*
     * On a narrow pane the badge must survive: it comes before the package and
     * seed, which give way first, and on the narrowest it is a dot of its colour.
     */
    const [, badge, recipe] = dLabel.props.children.filter(Boolean);
    assert.equal(text(badge).trim(), "not controlled: 2", "the badge is second, before the package and seed");
    assert.equal(text(recipe).trim(), "lab-i2v-two-stage · seed 7");
    assert.ok(!/(^|\s)shrink-0(\s|$)/.test(recipe.props.className) && /shrink-\[1000\]/.test(recipe.props.className) && /truncate/.test(recipe.props.className), "the package and seed truncate first");
    assert.match(badge.props.className, /@max-\[8rem\]:rounded-full/, "the narrowest pane keeps the badge as a dot");
    assert.equal(badge.props.title, "not controlled: 2 differences from A", "with its words in its tooltip");
    /* The full caption is the pane's tooltip, and drawn on the frame under keyboard focus. */
    assert.equal(paneFrame(panes[1]).props.title, `B · bbbbbbbb · ltx25-lab-i2v-two-stage · seed 7\ncontrolled: only slot:saveCrf differs from A\ntake bbbb`);
    assert.equal(paneFrame(panes[0]).props.title, `A · aaaaaaaa · ltx25-lab-i2v-two-stage · seed 7\nthe reference\ntake aaaa`);
    const [caption] = renderedNodes(stage, (node) => node.props?.["data-pane-caption"] === "B");
    assert.match(text(caption), /controlled: only slot:saveCrf differs from A/);
    assert.match(text(caption), /take bbbb/);
    assert.match(caption.props.className, /group-focus-visible:opacity-100/);

    /* Each frame is the largest picture of the take's shape its cell holds under the label row: the receipt's size first, the player's own once it loads. */
    assert.equal(paneFrame(panes[0]).props.style.aspectRatio, String(1920 / 1088));
    assert.equal(paneBox(panes[0]).props.style.width, `min(100cqw, calc((100cqh - 1.25rem) * ${1920 / 1088}))`);
    const [videoC] = renderedNodes(panes[2], (node) => node.type === "video");
    videoC.props.onLoadedMetadata({ currentTarget: { videoWidth: 1088, videoHeight: 1920, duration: 5 } });
    assert.equal(paneFrame(panesOf(client.draw())[2]).props.style.aspectRatio, String(1088 / 1920), "a portrait take is drawn portrait");
  } finally {
    client.runtime.dispose();
  }
});

test("a pane pressed or Enter is enlarged with the rest in a strip; pressed again or Esc brings every take back, and no player changes parent", async () => {
  const listeners = new Set();
  const client = await mount([A, B, C, D], routes());
  try {
    let tree = await client.settle();
    const videos = fakeVideos(tree);
    const before = panesOf(tree);
    const [gridBefore] = renderedNodes(tree, (node) => node.props?.["data-compare-grid"] !== undefined);

    assert.deepEqual(captions(tree), ["A", "B", "C", "D"], "every take's caption is ready for keyboard focus");
    await clickRendered(pressable(tree, "Enlarge C"));
    tree = client.draw();
    assert.deepEqual(enlargedSlots(tree), ["C"]);
    assert.deepEqual(captions(tree), ["A", "B", "D"], "the enlarged take draws no caption over its own foot");
    assert.deepEqual(stripSlots(tree), ["A", "B", "D"], "the others become the strip");
    const [grid] = renderedNodes(tree, (node) => node.props?.["data-compare-grid"] !== undefined);
    assert.ok(grid, "the same grid holds them");
    assert.deepEqual(grid.props.children.map((pane) => pane.key), gridBefore.props.children.map((pane) => pane.key), "the same panes, in the same order, in the same grid: nothing is remounted");
    assert.equal(grid.props.style["--lab-strip"], 3);
    const player = (pane) => renderedNodes(pane, (node) => node.type === "video")[0].props.ref;
    assert.ok(panesOf(tree).every((pane, index) => player(pane) === player(before[index])), "every player keeps its place on the transport");
    await clickRendered(renderedButton(tree, "Play"));
    assert.deepEqual(videos.map((video) => video.plays), [1, 1, 1, 1], "Play still plays all four while one is enlarged");
    await clickRendered(renderedButton(client.draw(), "Pause"));

    await clickRendered(pressable(client.draw(), "Show every take again (C is enlarged)"));
    assert.deepEqual(enlargedSlots(client.draw()), [], "pressed again, every take is back");

    /* The keyboard: Enter or Space enlarges, Esc on the pane brings them back. */
    const key = async (label, name) => {
      let prevented = false;
      await pressable(client.draw(), label).props.onKeyDown({ key: name, preventDefault() { prevented = true; } });
      return prevented;
    };
    assert.equal(await key("Enlarge B", "Enter"), true);
    assert.deepEqual(enlargedSlots(client.draw()), ["B"]);
    assert.deepEqual(captions(client.draw()), ["A", "C", "D"], "enlarged from the keyboard, which keeps its focus, and still no caption over B's bottom edge");
    await key("Show every take again (B is enlarged)", "Escape");
    assert.deepEqual(enlargedSlots(client.draw()), []);
    assert.deepEqual(captions(client.draw()), ["A", "B", "C", "D"]);
    await key("Enlarge D", " ");
    assert.deepEqual(enlargedSlots(client.draw()), ["D"]);

    /* Esc anywhere on the page, not only on the pane. */
    globalThis.window = {
      addEventListener: (type, listener) => { if (type === "keydown") listeners.add(listener); },
      removeEventListener: (_type, listener) => { listeners.delete(listener); },
    };
    await client.settle();
    assert.equal(listeners.size, 1, "while a pane is enlarged, Esc is listened for on the window");
    for (const listener of [...listeners]) listener({ key: "Escape" });
    await client.settle();
    assert.deepEqual(enlargedSlots(client.draw()), []);
    assert.equal(listeners.size, 0, "and no longer once every take is back");
  } finally {
    delete globalThis.window;
    client.runtime.dispose();
  }

  /* One take has nothing to enlarge it over; the wipe is one frame already. */
  const single = await mount([A], routes());
  try {
    const tree = await single.settle();
    assert.equal(renderedNodes(tree, (node) => node.props?.role === "button").length, 0, "one take: no pane to press");
  } finally {
    single.runtime.dispose();
  }
  const pair = await mount([A, B], routes());
  try {
    await clickRendered(renderedButton(await pair.settle(), "Wipe"));
    assert.equal(renderedNodes(pair.draw(), (node) => node.props?.role === "button").length, 0, "a wipe: no pane to press");
    assert.equal(renderedNodes(stageOf(pair.draw()), (node) => node.props?.["data-compare-transport"] !== undefined).length, 1, "and its transport is on the same stage");
  } finally {
    pair.runtime.dispose();
  }
});

test("the difference table and the verdict sit in a drawer that opens and closes without touching the stage", async () => {
  const client = await mount([A, B, C, D], routes());
  try {
    let tree = await client.settle();
    const toggle = () => renderedButton(client.draw(), "Verdict and differences");
    const drawer = (tree) => renderedNodes(tree, (node) => node.props?.["data-compare-drawer"] !== undefined)[0] ?? null;
    assert.equal(toggle().props["aria-expanded"], true, "open to start with");
    assert.ok(drawer(tree), "beside the stage");
    assert.ok(renderedButton(drawer(tree), "Save verdict"), "the verdict is in it");
    assert.match(text(drawer(tree)), /what differs A B slot:saveCrf 23 12/, "and the difference table");
    assert.match(text(drawer(tree)), /The takes A aaaaaaaa receipt the reference/, "and every take's full caption");
    assert.equal(renderedNodes(stageOf(tree), (node) => node.props?.["data-compare-drawer"] !== undefined).length, 0, "not on the stage");

    await clickRendered(toggle());
    tree = client.draw();
    assert.equal(toggle().props["aria-expanded"], false);
    assert.equal(drawer(tree), null, "closed");
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Save verdict").length, 0);
    assert.equal(panesOf(tree).length, 4, "the stage is untouched");
    assert.ok(renderedButton(tree, "Play"));

    await clickRendered(toggle());
    assert.ok(drawer(client.draw()), "open again");
  } finally {
    client.runtime.dispose();
  }
});

test("a paused moment survives a switch to the wipe (new players), and the wipe and the flicker share their two players", async () => {
  const client = await mount([A, B], routes());
  try {
    fakeVideos(await client.settle());
    const [scrub] = renderedNodes(client.draw(), (node) => node.props?.["aria-label"] === "Scrub every take");
    scrub.props.onChange({ target: { value: "500" } });
    assert.match(text(client.draw()), /0:05\.00 \/ 0:10\.00/);

    /* Side by side to wipe mounts two new players, which load at frame 0. */
    await clickRendered(renderedButton(client.draw(), "Wipe"));
    const players = fakeVideos(client.draw());
    for (const video of players) video.currentTime = 0;
    const order = (tree) => renderedNodes(tree, (node) => node.type === "video").map((node) => (node.props.src.includes(A) ? "A" : "B"));
    const wipeOrder = order(client.draw());
    const [clock] = renderedNodes(client.draw(), (node) => node.type === "video" && node.props.src.includes(A));
    const [follower] = renderedNodes(client.draw(), (node) => node.type === "video" && node.props.src.includes(B));
    follower.props.onLoadedData({ currentTarget: players[wipeOrder.indexOf("B")] });
    clock.props.onLoadedData({ currentTarget: players[wipeOrder.indexOf("A")] });
    assert.deepEqual(players.map((video) => [video.currentTime, video.paused]), [[5, true], [5, true]], "the clock loads on the paused moment, and its follower with it");
    assert.match(text(client.draw()), /0:05\.00 \/ 0:10\.00/, "the bar and the pictures agree");

    await clickRendered(renderedButton(client.draw(), "Flicker"));
    assert.deepEqual(order(client.draw()), wipeOrder, "the flicker draws the wipe's players in the wipe's order: nothing reloads");
  } finally {
    client.runtime.dispose();
  }
});

test("the stage is the window less what is above it, and four takes are two by two until four across draws each larger", () => {
  assert.equal(labCompareStageHeight(263.4), "max(20rem, calc(100dvh - 263px - 4rem))", "measured from where the stage starts, less the main column's padding that clears the radio bar");
  assert.equal(labCompareStageHeight(null), "max(20rem, calc(100dvh - 20rem - 4rem))");
  const wide = 1920 / 1088;
  /* 1920x1080 with the drawer open: the stage's panes are about 1440 by 650. */
  assert.equal(labCompareColumns(4, { width: 1440, height: 650 }, wide), 2);
  /* 1440x900: about 1000 by 480. */
  assert.equal(labCompareColumns(4, { width: 1000, height: 480 }, wide), 2);
  /* A very wide, short stage: four across is larger. */
  assert.equal(labCompareColumns(4, { width: 3000, height: 500 }, wide), 4);
  assert.equal(labCompareColumns(4, null, wide), 2, "unmeasured, two by two");
  assert.equal(labCompareColumns(1, { width: 1440, height: 650 }, wide), 1);
  assert.equal(labCompareColumns(2, { width: 1440, height: 650 }, wide), 2, "two takes side by side");
  assert.equal(labCompareColumns(2, { width: 600, height: 900 }, wide), 1, "a tall, narrow stage stacks them");
  assert.equal(labCompareColumns(3, { width: 3000, height: 500 }, wide), 3);
  assert.equal(labCompareColumns(4, { width: 1440, height: 650 }, 9 / 16), 4, "portrait takes are larger four across");
});

/*
 * A page for the stage to measure itself in: html > body > [header, main >
 * shell > [tab row, queue, tabpanel > Compare > [pickers, row > stage]]], with
 * only the DOM fields the measuring reads.
 */
function fakePage() {
  const node = (name, parentElement = null, previousElementSibling = null) => ({ name, parentElement, previousElementSibling });
  const html = node("html");
  const body = node("body", html);
  const header = node("header", body);
  const main = node("main", body, header);
  const shell = node("shell", main);
  const tabRow = node("tab row", shell);
  const queue = node("queue", shell, tabRow);
  const panel = node("tabpanel", shell, queue);
  const compare = node("compare", panel);
  const pickers = node("pickers", compare);
  const row = node("row", compare, pickers);
  const place = { top: 311 };
  const stage = { ...node("stage", row), getBoundingClientRect: () => ({ top: place.top }) };
  return { place, stage, parts: { html, body, header, main, shell, tabRow, queue, panel, compare, pickers, row } };
}

test("what can move the stage is every element before it and every element holding it, up to the document's root", () => {
  const { stage, parts } = fakePage();
  const watched = labCompareStageWatch(stage).map((node) => node.name);
  assert.deepEqual(watched, ["row", "pickers", "compare", "tabpanel", "queue", "tab row", "shell", "main", "header", "body", "html"]);
  assert.ok(!watched.includes("stage"), "not the stage itself: its own height is what is being set");
  assert.equal(parts.queue.name, "queue");
});

test("the stage is fitted again when anything above it changes height, not only when the window is resized", async () => {
  const had = { window: globalThis.window, ResizeObserver: globalThis.ResizeObserver };
  /* A ResizeObserver that, like the browser's, reports only the elements it was asked to watch. */
  const observers = [];
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.targets = new Set(); observers.push(this); }
    observe(target) { this.targets.add(target); }
    disconnect() { this.targets.clear(); }
  };
  const resized = (element) => { for (const observer of observers) if (observer.targets.has(element)) observer.callback([{ target: element }]); };
  const { place, stage, parts } = fakePage();
  const listeners = new Map();
  /* The page's body stays at the window's height while the page grows (measured in Chromium), so it never reports a change. */
  globalThis.window = {
    scrollY: 0,
    document: { body: parts.body },
    addEventListener: (type, listener) => { listeners.set(type, listener); },
    removeEventListener: (type) => { listeners.delete(type); },
  };
  const requests = intercept(routes());
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/compare-tab"] });
  try {
    const { LabCompareTab } = await runtime.load("@/components/rnd/lab/compare-tab");
    const draw = () => runtime.render(LabCompareTab, { initialRuns: [A, B, C, D], onOpenRun() {} });
    const tree = draw();
    /* The browser attaches the stage and the panes' box before effects run. */
    stageOf(tree).props.ref.current = stage;
    const [panesBox] = renderedNodes(tree, (node) => node.type === "div" && node.props.ref && node.props["data-compare-stage"] === undefined);
    panesBox.props.ref.current = { clientWidth: 1400, clientHeight: 600 };
    await runtime.flushEffects();
    const stageHeight = () => renderedNodes(draw(), (node) => node.props?.style?.["--lab-stage-h"] !== undefined)[0].props.style["--lab-stage-h"];
    assert.equal(stageHeight(), labCompareStageHeight(311), "measured where the stage starts");
    assert.ok(listeners.has("resize"), "and again whenever the window is resized");

    /* The Lab's queue opens above the stage: it starts 227px lower, and the window is the same size. */
    place.top = 538;
    resized(parts.queue);
    assert.equal(stageHeight(), labCompareStageHeight(538), "the queue opening re-fits the stage (review, 2026-09-26: C and D went under the transport)");
    place.top = 311;
    resized(parts.queue);
    assert.equal(stageHeight(), labCompareStageHeight(311), "and closing it gives the room back");

    /* An error line appears inside Compare, above the stage's row: Compare's own box grows. */
    place.top = 335;
    resized(parts.compare);
    assert.equal(stageHeight(), labCompareStageHeight(335));
    /* The site's header wraps to a second row. */
    place.top = 375;
    resized(parts.header);
    assert.equal(stageHeight(), labCompareStageHeight(375));
    assert.ok(requests.length > 0);
  } finally {
    runtime.dispose();
    assert.ok(observers.every((observer) => observer.targets.size === 0), "unmounted, nothing is watched");
    assert.equal(listeners.size, 0, "and the window's listener is gone");
    for (const [name, value] of Object.entries(had)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

/*
 * A TAKE DELETED PERMANENTLY IN COMPARE (review of 2026-09-28: a ladder's "Compare with control" opened a
 * purged cell beside a live one, the batch read failed on its 410, every pane stayed at "reading…", the
 * purged take was polled every 4 s for good and the verdict buttons wrote a row the purge had deleted).
 * Break-tested: Promise.all back (red: the live take never draws); the deleted take left in `unfinished`
 * (red: the 4 s poll stays); the verdict controls left enabled (red).
 */
test("a take deleted permanently is drawn as deleted beside a live one, is not polled, and gets no verdict", async () => {
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  const polls = new Set();
  globalThis.setInterval = (fn, ms, ...rest) => { const id = realSet(fn, ms, ...rest); if (ms === 4_000) polls.add(id); return id; };
  globalThis.clearInterval = (id) => { polls.delete(id); return realClear(id); };
  const base = routes();
  let goneReads = 0;
  const client = await mount([A, B], (url, init) => {
    if (url === `/api/lab/runs/${A}`) {
      goneReads += 1;
      return Response.json({ error: `This take was deleted permanently (2026-09-28T16:36:52.176Z); its receipt stays at /runs/${A}.`, code: "deleted", run: { runId: A, purgedAt: "2026-09-28T16:36:52.176Z", trashedAt: "2026-09-28T10:00:00.000Z" } }, { status: 410 });
    }
    return base(url, init);
  });
  try {
    const tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 1, "the live take plays");
    const [gone] = renderedNodes(tree, (node) => node.props?.["data-compare-deleted"] === A);
    assert.ok(gone, "the deleted take's pane says so");
    assert.match(renderedText(gone).replace(/\s+/g, " "), /Deleted permanently 2026-09-28 · receipt at \/runs\/aaaaaaaa/);
    assert.doesNotMatch(text(tree), /reading…/, "no pane waits on a read that will never come");
    assert.match(text(tree), /A \(aaaaaaaa\) was deleted permanently; no verdict is given on a deleted take\./);
    for (const label of ["A better", "B better", "Same", "Both bad", "Save verdict"]) {
      assert.equal(renderedButton(tree, label).props.disabled, true, `${label} is disabled`);
    }
    assert.equal(polls.size, 0, "nothing is polled: the deleted take has landed for good");
    assert.equal(goneReads, 1, "it was read once");
  } finally {
    client.runtime.dispose();
    globalThis.setInterval = realSet;
    globalThis.clearInterval = realClear;
  }
});

/* Break-tested: the deleted check after the drawn picture (as first written, seen in the sandbox capture) is red here. */
test("a take deleted while it is open in Compare is drawn as deleted on the next read, not as the picture read before", async () => {
  const base = routes();
  let deleted = false;
  const client = await mount([A, B], (url, init) => {
    if (deleted && url === `/api/lab/runs/${B}`) {
      return Response.json({ error: "This take was deleted permanently.", code: "deleted", run: { runId: B, purgedAt: "2026-09-28T16:36:52.176Z", trashedAt: "2026-09-28T10:00:00.000Z" } }, { status: 410 });
    }
    return base(url, init);
  });
  try {
    let tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 2, "both play while both are there");
    /* Deleted from another page; the swap reads both takes again. */
    deleted = true;
    await clickRendered(renderedButton(tree, "Swap A and B"));
    tree = await client.settle();
    tree = await client.settle();
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-compare-deleted"] === B).length, 1, "B, now A, says it was deleted");
    assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 1, "and its old picture is not drawn");
  } finally {
    client.runtime.dispose();
  }
});
