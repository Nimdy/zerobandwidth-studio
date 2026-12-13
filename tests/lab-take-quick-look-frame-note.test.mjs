/**
 * QUICK LOOK'S FRAME NUMBER AND NOTE, mounted through the real Quick look and the Lab's one transport.
 *
 * The owner's report (2026-11-13, a 121-frame take at 24 fps, stepping with , and .): "we need to show what
 * frame is active because as I am going frame by frame I cannot tell what number I am on ... and I should also
 * be able to leave notes in this ... at frame X or :03.7 her eyes go crazy and no detail ... until :04.5 which
 * is when she looks left and her eyes reset". The bar read "0:03.2 / 0:05.0" (a tenth is two or three frames)
 * and the only count on screen, "2 / 74", was the take's place in the grid.
 *
 * What is held:
 *  - frames count from 0 (the index Use this frame and Save frame N use): at 24 fps 3.7083 s is frame 89 and
 *    the last of 121 is 120; the clock reads a frame's first hundredth, and a moment written from it reads back
 *    as the same frame, for every frame of the take;
 *  - the bar shows "frame n / 120" once the take's own frames are counted (its rate is never assumed), and
 *    −1 / +1 frame and , . move it by exactly one, onto the middle of that frame, held at both ends;
 *  - "Mark this moment" pauses and puts "0:03.71 (f89) " at the caret (or where it was when the note was
 *    left); every moment the note names is a button that pauses on its frame;
 *  - while the note has the keys, K , . F ← → Space and Enter are the note's; Esc leaves the note (saving it)
 *    instead of closing Quick look;
 *  - the note goes out as exactly { note } through the curation PATCH, on leaving the box or Ctrl+Enter, and
 *    leaving the take sends what was typed; a refused save keeps the text for when the take comes back.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

const RUN = "11111111-2222-4333-8444-555555555555";
const NEXT = "66666666-7777-4888-8999-aaaaaaaaaaaa";
const FRAMES = 121;
const FPS = 24;
const LENGTH = FRAMES / FPS;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const frameShown = (tree) => {
  const match = /frame (\d+) \/ (\d+)/.exec(text(tree));
  return match ? [Number(match[1]), Number(match[2])] : null;
};

function takeRow(runId, extra = {}) {
  return {
    runId, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", seed: 7, status: "succeeded", createdAt: "2026-11-13T10:00:00.000Z",
    startedAt: null, finishedAt: null, settledAt: null, starred: false, tags: [], hasNote: false,
    promptPreview: "She looks left.", promptCut: { start: false, end: false }, promptBytes: 15, parentRunId: null, relation: null, variedKnob: null,
    output: { ref: { filename: `${runId}.mp4`, subfolder: "lab", type: "output" }, sha256: "a".repeat(64), mediaKind: "video" },
    lastError: null, children: 0, verdicts: 0, trashedAt: null, purgedAt: null, ...extra,
  };
}

/** The routes Quick look reads and writes: the take's row (its note), its frame facts, and the curation PATCH. */
function routes(notes, { refuse = () => false } = {}) {
  const requests = [];
  const handle = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ url, method, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    const parsed = new URL(url, "http://cockpit.test");
    if (parsed.pathname === "/api/lab/runs" && method === "GET" && parsed.searchParams.get("ids")) {
      const runs = parsed.searchParams.get("ids").split(",").map((id) => ({ ...takeRow(id), note: notes.get(id) ?? "", prompt: "She looks left." }));
      return Response.json({ runs, nextCursor: null, head: null, query: {} });
    }
    const frames = /^\/api\/lab\/runs\/([0-9a-f-]{36})\/frames$/.exec(parsed.pathname);
    if (frames) return Response.json({ facts: { runId: frames[1], frames: FRAMES, fps: FPS, width: 1920, height: 1088, streamFormat: "yuv420p", takeSha256: "a".repeat(64) } });
    const receipt = /^\/api\/lab\/recipe\/([0-9a-f-]{36})$/.exec(parsed.pathname);
    if (receipt) return Response.json({ recipe: { runId: receipt[1], available: true, bindings: [{ slot: "seed", value: receipt[1] === RUN ? 7 : 903306090 }, { slot: "width", value: 1920 }, { slot: "height", value: 1088 }, { slot: "adapter", value: `cockpit/${"d".repeat(64)}.safetensors` }, { slot: "adapterStrength", value: 1 }], seeds: [] } });
    if (parsed.pathname === "/api/adapters") return Response.json({ adapters: [{ sha256: "d".repeat(64), subject: "Bandwidth", state: "available", provenance: { checkpointStep: 2000 } }] });
    const one = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(parsed.pathname);
    if (one && method === "PATCH") {
      if (refuse(one[1])) return Response.json({ error: "note must be text of up to 2000 characters." }, { status: 400 });
      const body = JSON.parse(init.body);
      notes.set(one[1], body.note);
      return Response.json({ run: { ...takeRow(one[1]), note: body.note, prompt: "She looks left." } });
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return { requests, handle, patches: () => requests.filter((request) => request.method === "PATCH") };
}

/** The 300 ms dwell before a take's frames are counted, run by hand; every other timer is the real one. */
function dwellTimers() {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const pending = new Map();
  let next = 0;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms !== 300) return real.setTimeout(fn, ms, ...args);
    next += 1;
    pending.set(next, fn);
    return next;
  };
  globalThis.clearTimeout = (handle) => {
    if (typeof handle === "number" && pending.has(handle)) pending.delete(handle);
    else real.clearTimeout(handle);
  };
  return {
    run() {
      const due = [...pending.values()];
      pending.clear();
      for (const fn of due) fn();
    },
    restore() { Object.assign(globalThis, real); },
  };
}

/** A stand-in for the <video>: the clock fields the transport reads and moves. */
function fakeVideo() {
  return {
    duration: LENGTH, paused: false, playbackRate: 1, muted: true, readyState: 4, seeking: false, plays: 0, pauses: 0, at: 0,
    get currentTime() { return this.at; },
    set currentTime(value) { this.at = value; },
    play() { this.plays += 1; this.paused = false; return Promise.resolve(); },
    pause() { this.pauses += 1; this.paused = true; },
  };
}

/** A stand-in for the note's <textarea>: its caret, and what was asked of it. */
function fakeBox() {
  return {
    tagName: "TEXTAREA", selectionStart: 0, selectionEnd: 0, focused: 0,
    focus() { this.focused += 1; },
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; },
  };
}

const key = (name, target, extra = {}) => {
  const taken = { prevented: false, stopped: false };
  return { event: { key: name, target, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault() { taken.prevented = true; }, stopPropagation() { taken.stopped = true; }, ...extra }, taken };
};

async function mount({ rows = [takeRow(RUN)], notes = new Map(), refuse } = {}) {
  const http = routes(notes, { refuse });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => http.handle(String(url), init);
  const timers = dwellTimers();
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/take-browser/take-quick-look", "@/components/rnd/lab/lab-transport"] });
  const { LabTakeQuickLook } = await runtime.load("@/components/rnd/lab/take-browser/take-quick-look");
  const events = { neighbour: [], changed: [], closed: 0 };
  const props = {
    row: rows[0], open: true, position: { index: 0, total: rows.length },
    onClose: () => { events.closed += 1; },
    onNeighbour: (direction) => events.neighbour.push(direction),
    onOpenInInspector() {},
    onChanged: (run) => events.changed.push(run),
  };
  const video = fakeVideo();
  const box = fakeBox();
  const focused = [];
  const rootElement = { tagName: "DIV", focus() { focused.push("root"); } };
  const draw = () => runtime.render(LabTakeQuickLook, props);
  const attach = (tree) => {
    const [player] = renderedNodes(tree, (node) => node.type === "video");
    if (player && player.props.ref.current !== video) {
      player.props.ref.current = video;
      player.props.onLoadedMetadata({ currentTarget: video });
    }
    const [note] = renderedNodes(tree, (node) => node.type === "textarea" && node.props["aria-label"] === "Note");
    if (note) note.props.ref.current = box;
    const [root] = renderedNodes(tree, (node) => node.props?.["data-take-quick-look"] !== undefined);
    if (root) root.props.ref.current = rootElement;
  };
  const settle = async (rounds = 3) => {
    for (let round = 0; round < rounds; round += 1) {
      attach(draw());
      await runtime.flushEffects();
    }
    return draw();
  };
  await settle();
  return {
    runtime, draw, settle, props, events, http, video, box, focused, timers,
    root: (tree = draw()) => renderedNodes(tree, (node) => node.props?.["data-take-quick-look"] !== undefined)[0],
    note: (tree = draw()) => renderedNodes(tree, (node) => node.type === "textarea" && node.props["aria-label"] === "Note")[0],
    /* The frames are counted after the dwell. */
    count: async () => { timers.run(); return settle(); },
    dispose: () => { runtime.dispose(); timers.restore(); globalThis.fetch = originalFetch; },
  };
}

test("frames count from 0: 3.7083 s at 24 fps is frame 89, the last of 121 is 120, and every frame's clock reading and moment read back as that frame", async () => {
  const { labFrameAtTime, labTimeOfFrame, labFrameClockSeconds, labClockHundredths, labMomentText, labNoteMoments, labInsertMoment } = await import("@/lib/lab/lab-transport");
  assert.equal(labFrameAtTime(3.7083, FPS, FRAMES), 89, "89/24 = 3.70833 s, written to four places");
  assert.equal(labFrameAtTime(0, FPS, FRAMES), 0, "the first frame is 0");
  assert.equal(labFrameAtTime(LENGTH, FPS, FRAMES), 120, "the end of the take shows its last frame, 120 of 121");
  assert.equal(labFrameAtTime(LENGTH - 0.001, FPS, FRAMES), 120);
  assert.deepEqual([0, 2.52, 5.0417, 59.99, 65.3].map((seconds) => labClockHundredths(seconds)), ["0:00.00", "0:02.52", "0:05.04", "0:59.99", "1:05.30"]);
  assert.equal(labMomentText(3.7290, 89, FPS), "0:03.71 (f89)");
  assert.equal(labMomentText(3.7290, null, null), "0:03.72", "without a counted frame, the time alone, never rounded up");
  for (let frame = 0; frame < FRAMES; frame += 1) {
    assert.equal(labFrameAtTime(labTimeOfFrame(frame, FPS), FPS, FRAMES), frame, `the middle of frame ${frame} is frame ${frame}`);
    const reading = labFrameClockSeconds(frame, FPS);
    assert.equal(labFrameAtTime(reading, FPS, FRAMES), frame, `the clock on frame ${frame} (${reading}) names frame ${frame}`);
    const [moment] = labNoteMoments(`at ${labMomentText(reading, frame, FPS)} her eyes`);
    assert.equal(moment.frame, frame);
    assert.equal(labFrameAtTime(moment.seconds, FPS, FRAMES), frame, `a moment written on frame ${frame} reads back as its time too`);
  }
  /* The owner's own way of writing it, and what is not a moment. */
  assert.deepEqual(labNoteMoments("at frame X or :03.7 her eyes go crazy ... until :04.5 which is when, rendered at 12:30").map((entry) => [entry.text, entry.seconds, entry.frame]), [[":03.7", 3.7, null], [":04.5", 4.5, null]]);
  assert.deepEqual(labInsertMoment("at her eyes", 3, 3, "0:03.71 (f89)"), { text: "at 0:03.71 (f89) her eyes", caret: 17 });
  assert.deepEqual(labInsertMoment("blur until", 10, 10, "0:04.50 (f108)"), { text: "blur until 0:04.50 (f108) ", caret: 26 }, "a space before a moment that would run on from a word");
});

test("Quick look's bar says which frame is on screen once the take's frames are counted, and −1 / +1 frame and , . move it by exactly one", async () => {
  const client = await mount();
  try {
    let tree = client.draw();
    assert.equal(frameShown(tree), null, "no frame number before the take's own frames are counted: its rate is never assumed");
    assert.match(text(tree), /0:00\.00 \/ 0:05\.04/, "the clock reads hundredths");
    assert.match(text(tree), /take 1 \/ 1 · ← →/, "the count on the picture says it counts takes");
    assert.equal(client.http.requests.filter((request) => request.url.endsWith("/frames")).length, 0, "nothing is counted until the dwell");

    tree = await client.count();
    assert.equal(client.http.requests.filter((request) => request.url === `/api/lab/runs/${RUN}/frames`).length, 1, "the take's own frames, from its file");
    assert.deepEqual(frameShown(tree), [0, 120]);
    const [chip] = renderedNodes(tree, (node) => node.props?.["data-transport-frame"] !== undefined);
    assert.match(chip.props.title, /count from 0/, "the readout says how it counts");
    assert.match(chip.props.title, /120 the last of 121/);

    /* Paused where the owner saw it: 3.7083 s. */
    client.video.paused = true;
    client.video.currentTime = 3.7083;
    renderedNodes(client.draw(), (node) => node.type === "video")[0].props.onSeeked({ currentTarget: client.video });
    tree = client.draw();
    assert.deepEqual(frameShown(tree), [89, 120]);
    assert.match(text(tree), /0:03\.71 \/ 0:05\.04/, "the clock on frame 89 reads its first hundredth");

    await clickRendered(renderedButton(client.draw(), "+1 frame"));
    assert.deepEqual(frameShown(client.draw()), [90, 120], "one step, one frame");
    assert.ok(Math.abs(client.video.currentTime - 90.5 / FPS) < 1e-9, "on the middle of frame 90, where every browser shows frame 90");
    assert.equal(client.video.paused, true);
    await clickRendered(renderedButton(client.draw(), "−1 frame"));
    assert.deepEqual(frameShown(client.draw()), [89, 120]);
    await clickRendered(renderedButton(client.draw(), "−1 frame"));
    assert.deepEqual(frameShown(client.draw()), [88, 120]);

    /* The take's own keys step it too, and every step is exactly one frame, held at the last. */
    let previous = 88;
    for (let press = 0; press < 40; press += 1) {
      const { event } = key(".", rootElementLike());
      client.root().props.onKeyDown(event);
      const [shown] = frameShown(client.draw());
      assert.equal(shown, Math.min(120, previous + 1), `. from frame ${previous}`);
      previous = shown;
    }
    assert.deepEqual(frameShown(client.draw()), [120, 120], "the last frame of 121 reads 120 / 120");
    assert.match(text(client.draw()), /0:05\.00 \/ 0:05\.04/);
    for (let press = 0; press < 125; press += 1) client.root().props.onKeyDown(key(",", rootElementLike()).event);
    assert.deepEqual(frameShown(client.draw()), [0, 120], ", back to the first frame and no further");
    assert.ok(Math.abs(client.video.currentTime - 0.5 / FPS) < 1e-9);
  } finally {
    client.dispose();
  }
});

function rootElementLike() {
  return { tagName: "DIV" };
}

test("Mark this moment pauses and puts \"0:03.71 (f89) \" at the caret, or where the caret was when the note was left", async () => {
  const notes = new Map([[RUN, "everything looks good, her color might be off but its expected for the setting. at her eyes go crazy"]]);
  const client = await mount({ notes });
  const hadDocument = Object.hasOwn(globalThis, "document");
  const document = globalThis.document;
  try {
    await client.count();
    const start = notes.get(RUN);
    assert.equal(client.note().props.value, start, "the box holds the take's note, read from its row");
    assert.equal(client.note().props.disabled, false);

    /* Playing, on frame 89, with the caret after "at " in the box. */
    client.video.paused = false;
    client.video.currentTime = 89.5 / FPS;
    const caret = start.indexOf("at her") + 3;
    Object.assign(client.box, { selectionStart: caret, selectionEnd: caret });
    globalThis.document = { activeElement: client.box };
    const mark = renderedButton(client.draw(), "Mark this moment");
    let kept = false;
    mark.props.onMouseDown({ preventDefault() { kept = true; } });
    assert.equal(kept, true, "pressing it leaves the box its focus and caret");
    await clickRendered(mark);
    const marked = `${start.slice(0, caret)}0:03.71 (f89) ${start.slice(caret)}`;
    assert.equal(client.note().props.value, marked, "the moment's time and frame at the caret");
    assert.equal(client.video.paused, true, "and the take paused on it");
    await client.settle(1);
    assert.deepEqual([client.box.selectionStart, client.box.selectionEnd], [caret + "0:03.71 (f89) ".length, caret + "0:03.71 (f89) ".length], "the caret after it, to go on typing");
    assert.ok(client.box.focused >= 1);
    assert.equal(client.http.patches().length, 0, "typing is not saving: nothing is sent while the box has the keys");

    /* The box is left with the caret at its end; the take moves on to frame 108; the mark goes where the caret was. */
    const typed = `${marked} and no detail until`;
    client.note().props.onChange({ target: { value: typed } });
    Object.assign(client.box, { selectionStart: typed.length, selectionEnd: typed.length });
    client.note().props.onBlur({ currentTarget: client.box });
    globalThis.document = { activeElement: null };
    client.video.currentTime = 108.5 / FPS;
    await clickRendered(renderedButton(client.draw(), "Mark this moment"));
    assert.equal(client.note().props.value, `${typed} 0:04.50 (f108) `);
  } finally {
    if (hadDocument) globalThis.document = document;
    else delete globalThis.document;
    client.dispose();
  }
});

test("every moment a note names is a button that pauses the take on that frame", async () => {
  const notes = new Map([[RUN, "her eyes go crazy at 0:03.71 (f89) and blur until :04.5 when she looks left; rendered at 12:30"]]);
  const client = await mount({ notes });
  try {
    let tree = await client.count();
    const moments = renderedNodes(tree, (node) => node.type === "button" && /^(0:03\.71 \(f89\)|:04\.5|12:30)$/.test(renderedText(node).trim())).map((node) => renderedText(node).trim());
    assert.deepEqual(moments, ["0:03.71 (f89)", ":04.5"], "each moment is a button; a clock time without a fraction is not a moment");

    client.video.paused = false;
    await clickRendered(renderedButton(client.draw(), "0:03.71 (f89)"));
    assert.equal(client.video.paused, true, "a moment pauses the take");
    assert.ok(Math.abs(client.video.currentTime - 89.5 / FPS) < 1e-9, "on the middle of frame 89");
    assert.deepEqual(frameShown(client.draw()), [89, 120]);
    assert.match(text(client.draw()), /0:03\.71 \/ 0:05\.04/, "and the bar reads the moment as written");

    await clickRendered(renderedButton(client.draw(), ":04.5"));
    assert.deepEqual(frameShown(client.draw()), [108, 120], "a time alone is the frame it falls in: 4.5 s is frame 108");
    assert.ok(Math.abs(client.video.currentTime - 108.5 / FPS) < 1e-9);

    /* Typed while the box has the keys, a new moment is a button at once. */
    client.note().props.onChange({ target: { value: `${notes.get(RUN)} reset at 0:04.96 (f119)` } });
    await clickRendered(renderedButton(client.draw(), "0:04.96 (f119)"));
    assert.deepEqual(frameShown(client.draw()), [119, 120]);
  } finally {
    client.dispose();
  }
});

test("while the note has the keys, Quick look's keys are the note's; Esc gives them back and saves", async () => {
  const client = await mount({ rows: [takeRow(RUN), takeRow(NEXT)] });
  try {
    await client.count();
    client.video.paused = true;
    client.video.currentTime = 10.5 / FPS;
    renderedNodes(client.draw(), (node) => node.type === "video")[0].props.onSeeked({ currentTarget: client.video });
    assert.deepEqual(frameShown(client.draw()), [10, 120]);
    const fit = () => renderedNodes(client.draw(), (node) => node.type === "button" && node.props["aria-pressed"] !== undefined && /\(F\)$/.test(renderedText(node).trim()))[0].props["aria-pressed"];

    for (const name of ["k", "K", ",", ".", "f", "F", "ArrowLeft", "ArrowRight", " ", "Enter"]) {
      const { event, taken } = key(name, client.box);
      client.root().props.onKeyDown(event);
      assert.equal(taken.prevented, false, `${JSON.stringify(name)} typed in the note stays the note's`);
    }
    assert.deepEqual(frameShown(client.draw()), [10, 120], "no frame was stepped");
    assert.deepEqual([client.video.plays, client.video.paused], [0, true], "nothing played");
    assert.deepEqual(client.events.neighbour, [], "no other take was opened");
    assert.equal(fit(), false, "Fit was not switched");

    /* The same keys from the take itself do what they say. */
    client.root().props.onKeyDown(key(".", rootElementLike()).event);
    assert.deepEqual(frameShown(client.draw()), [11, 120]);
    client.root().props.onKeyDown(key("ArrowRight", rootElementLike()).event);
    assert.deepEqual(client.events.neighbour, [1]);

    /* Esc in the note leaves it (and does not reach the dialog's own Esc, which would close Quick look). */
    client.note().props.onChange({ target: { value: "her color is off for the room" } });
    const escape = key("Escape", client.box);
    client.note().props.onKeyDown(escape.event);
    assert.deepEqual([escape.taken.prevented, escape.taken.stopped], [true, true]);
    assert.deepEqual(client.focused, ["root"], "the take has the keys again");
    assert.equal(client.events.closed, 0, "Quick look stays open");
    await client.settle(1);
    assert.deepEqual(client.http.patches().map((request) => request.body), [{ note: "her color is off for the room" }], "and leaving the note saved it");
  } finally {
    client.dispose();
  }
});

test("the note saves as { note } through the curation PATCH when it is left or with Ctrl+Enter, and leaving the take never drops what was typed", async () => {
  const notes = new Map([[RUN, "looks good"], [NEXT, "a keeper"]]);
  const route = { refusing: false };
  const client = await mount({ rows: [takeRow(RUN, { hasNote: true }), takeRow(NEXT, { hasNote: true })], notes, refuse: (id) => id === NEXT && route.refusing });
  try {
    await client.count();
    assert.ok(client.http.requests.some((request) => request.url === `/api/lab/runs?ids=${RUN}`), "the note is read from the take's row (no ffmpeg)");
    assert.equal(client.note().props.value, "looks good");
    assert.equal(client.note().props.maxLength, 2000, "the route's LAB_NOTE_MAX");

    /* Left: exactly { note }, to this take, and its answer goes to the grid, the facets and the inspector. */
    const owner = "looks good... her color might be off but its expected for the area/setting... but at :03.7 her eyes go crazy";
    client.note().props.onChange({ target: { value: owner } });
    client.note().props.onBlur({ currentTarget: client.box });
    await client.settle(1);
    assert.deepEqual(client.http.patches().map((request) => [request.url, request.body]), [[`/api/lab/runs/${RUN}`, { note: owner }]]);
    assert.deepEqual(client.events.changed.map((run) => [run.runId, run.note]), [[RUN, owner]], "the route's answer is handed on");
    assert.match(text(client.draw()), /Saved\./);
    client.note().props.onBlur({ currentTarget: client.box });
    await client.settle(1);
    assert.equal(client.http.patches().length, 1, "leaving it again unchanged sends nothing");

    /* Ctrl+Enter saves in place. */
    client.note().props.onChange({ target: { value: `${owner}.` } });
    client.note().props.onKeyDown(key("Enter", client.box, { ctrlKey: true }).event);
    await client.settle(1);
    assert.deepEqual(client.http.patches().at(-1).body, { note: `${owner}.` });

    /* Typed and never left: going to the next take sends it, to the take it was typed for. */
    client.note().props.onChange({ target: { value: `${owner}. until :04.5` } });
    client.props.row = takeRow(NEXT, { hasNote: true });
    await client.settle();
    assert.deepEqual(client.http.patches().at(-1), { url: `/api/lab/runs/${RUN}`, method: "PATCH", body: { note: `${owner}. until :04.5` } });
    assert.equal(client.note().props.value, "a keeper", "the next take's own note");

    /* A refused save keeps the text, says so, and gives it back when the take comes back. */
    route.refusing = true;
    client.note().props.onChange({ target: { value: "a keeper, but the hands" } });
    client.props.row = takeRow(RUN, { hasNote: true });
    await client.settle();
    assert.match(text(client.draw()), /The note on 66666666 was not saved: note must be text of up to 2000 characters\./);
    assert.equal(notes.get(NEXT), "a keeper", "nothing was written");
    client.props.row = takeRow(NEXT, { hasNote: true });
    await client.settle();
    assert.equal(client.note().props.value, "a keeper, but the hands", "what was typed is still there");
    route.refusing = false;
    client.note().props.onBlur({ currentTarget: client.box });
    await client.settle(1);
    assert.equal(notes.get(NEXT), "a keeper, but the hands", "and is sent when the note is left");

    /* Closing Quick look sends what was typed too. */
    client.note().props.onChange({ target: { value: "a keeper, but the hands at 0:02.00 (f48)" } });
    client.props.row = null;
    client.props.open = false;
    await client.settle();
    assert.equal(notes.get(NEXT), "a keeper, but the hands at 0:02.00 (f48)");
    assert.ok(client.http.patches().every((request) => Object.keys(request.body).join() === "note"), "every write is the note alone");
  } finally {
    client.dispose();
  }
});

test("a note written in Quick look reaches the grid, the facets and the inspector holding the same take, so an edit there starts from it", async () => {
  const { makeRows, server, mountBrowser, restoreStubs } = await import("./lab-take-fixtures.mjs");
  const api = server(makeRows(60, { running: false }));
  /* The fixture's routes, with the take's note kept and read back as the real ones do (its row and its detail). */
  const notes = new Map();
  const handle = async (url, init = {}) => {
    const parsed = new URL(url, "http://cockpit.test");
    const method = init.method ?? "GET";
    if (parsed.pathname.endsWith("/frames")) return Response.json({ facts: { frames: FRAMES, fps: FPS, width: 1920, height: 1088, streamFormat: "yuv420p" } });
    const answer = api.handle(url, init);
    const one = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(parsed.pathname);
    if (one && method === "PATCH") {
      const body = JSON.parse(init.body);
      if (body.note !== undefined) notes.set(one[1], body.note);
      return answer;
    }
    const full = parsed.pathname === "/api/lab/runs" && method === "GET" && parsed.searchParams.get("ids") && parsed.searchParams.get("fields") !== "tile";
    if (!full && !(one && method === "GET")) return answer;
    const body = await answer.json();
    if (full) body.runs = body.runs.map((run) => ({ ...run, note: notes.get(run.runId) ?? "" }));
    else body.run = { ...body.run, note: notes.get(one[1]) ?? "" };
    return Response.json(body);
  };
  const client = await mountBrowser({ handle });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const noteIn = (tree, inQuickLook) => renderedNodes(tree, (node) => node.type === "textarea" && node.props["aria-label"] === "Note")
    .find((node) => inQuickLook === renderedNodes(tree, (section) => section.props?.["data-take-quick-look-note"] !== undefined).some((section) => renderedNodes(section, (inner) => inner === node).length > 0));
  try {
    const tile = renderedNodes(client.draw(), (node) => node.props?.["data-take-tile"] !== undefined && node.props.role === "gridcell")[1];
    const id = tile.props["data-take-tile"];
    await clickRendered(tile);
    await client.settle(2);
    await wait(360);
    let tree = await client.settle(3);
    assert.equal(noteIn(tree, false).props.value, "", "the inspector holds the take, with no note yet");

    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === "Quick look")[0]);
    tree = await client.settle(3);
    assert.ok(renderedNodes(tree, (node) => node.props?.["data-take-quick-look"] === id).length === 1, "Quick look over the inspector, on the same take");
    const facetsBefore = api.requests.filter((request) => request.url.startsWith("/api/lab/runs/facets")).length;
    const written = "fine, her color is the room's; at 0:03.71 (f89) her eyes blur until :04.5";
    noteIn(tree, true).props.onChange({ target: { value: written } });
    noteIn(client.draw(), true).props.onBlur({ currentTarget: { selectionStart: written.length, selectionEnd: written.length } });
    tree = await client.settle(3);
    assert.deepEqual(api.requests.filter((request) => request.method === "PATCH").map((request) => [request.url, request.body]), [[`/api/lab/runs/${id}`, { note: written }]], "one write, the note alone, through the curation route");
    assert.equal(api.state.rows.find((row) => row.runId === id).hasNote, true);
    assert.ok(api.requests.filter((request) => request.url.startsWith("/api/lab/runs/facets")).length > facetsBefore, "the counts are read again, as after the inspector's own writes");

    client.env.key("Escape");
    tree = await client.settle(3);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-quick-look"] !== undefined).length, 0, "Quick look closed");
    assert.equal(noteIn(tree, false).props.value, written, "the inspector shows the note Quick look wrote");
    noteIn(tree, false).props.onBlur();
    await client.settle(2);
    assert.equal(api.requests.filter((request) => request.method === "PATCH").length, 1, "and leaving it unchanged writes nothing back over it");
  } finally {
    client.runtime.dispose();
    restoreStubs();
  }
});

test("Quick look says what the take is: the rendered seed, size, frames at its rate, who is in it, read after the dwell and once per take", async () => {
  const client = await mount({ rows: [takeRow(RUN), takeRow(NEXT)] });
  try {
    assert.equal(client.http.requests.filter((request) => request.url.startsWith("/api/lab/recipe/")).length, 0, "nothing is read before the dwell");
    const tree = await client.count();
    const facts = text(tree);
    assert.match(facts, /Seed \(rendered\) 7 · as asked/);
    assert.match(facts, /Size 1920×1088/);
    assert.match(facts, /Frames 121 · 24 fps · 5\.04 s/);
    assert.match(facts, /Who's in it Bandwidth · step 2000 · finalized · strength 1/);
    assert.match(facts, /File aaaaaaaaaaaa/);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-quick-look-retaken"] !== undefined).length, 0);
    client.props.row = takeRow(NEXT);
    await client.settle();
    await client.count();
    const next = client.draw();
    assert.match(text(next), /Seed \(rendered\) 903306090 · retaken/);
    assert.match(text(renderedNodes(next, (node) => node.props?.["data-take-quick-look-retaken"] !== undefined)[0]), /Asked 7; the receipt's seed differs/);
    assert.equal(client.http.requests.filter((request) => request.url.startsWith("/api/adapters")).length, 1, "the adapters are read once per Quick look");
    assert.equal(client.http.patches().length, 0);
  } finally {
    client.dispose();
  }
});
