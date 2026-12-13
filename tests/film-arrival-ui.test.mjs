/**
 * THE ARRIVAL MAP ON THE PAGE (Visualize v2, #3): Film mode's set pieces and
 * one set piece opened, mounted with HTTP intercepted, and the painting and
 * plane arithmetic held.
 *
 * Held here:
 *   1. Film mode reads the set pieces with a GET beside the soundtrack, hands
 *      them to the Score and to the set-piece tiles, and a set piece opened
 *      mounts its panel; nothing but GET is sent;
 *   2. the panel says its limits where its numbers are, from its data: the
 *      last frame is not the landing still (from the executed graph's guides,
 *      and "in the clip" when a graph does deliver the guided frames), the
 *      floor, the seed and output counter off the receipt, a camera that
 *      moved refuses, the lineage of an edit and of a still drawn separately;
 *      Arrive and the switches send nothing;
 *   3. painting: an arrived pixel takes the colour of WHEN, a pending one the
 *      pending tone, NEVER hatched, OUTSIDE grey; the arrived share counts
 *      NEVER against the edit; a cut is drawn as a jump, not a stroke.
 *
 * Break-tested 2026-09-27, each mutation made and reverted by hand:
 *   - `paintArrival` painting every edit pixel as arrived (the `value <= frame`
 *     test dropped) fails test 3;
 *   - the panel's landing sentence always saying "not in the clip" fails
 *     test 2 on the graph that delivers its guided frames;
 *   - `fetchFilmArrival` sending `method: "POST"` fails test 1 at the requests.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { paintArrival, arrivedShare, planePath, planeJumps, planePoint, referenceTrails } = await import("@/lib/lab/viz/arrival-paint");
const { ARRIVAL_NEVER, ARRIVAL_OUTSIDE } = await import("@/lib/film/arrival-model");

const PROJECT = "5e658fe5-dac0-49ad-aa4c-f6a639e70c61";
/* Rendered text joins JSX parts with spaces: fold the ones inside brackets, before punctuation and around underscores. */
const text = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")").replace(/ ([.,;:%])/g, "$1").replace(/_ /g, "_").replace(/ _/g, "_");
const opaque = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function soundtrackView() {
  const placement = { ratio: 1, stretched: false, heldSeconds: 0, trimmedSeconds: 0 };
  const cut = (index, start, end, packageId) => ({
    shotId: `shot-${index}`, index, label: `Shot ${index + 1}`, packageId, lane: "i2v", start, end,
    clip: { url: `/api/comfy/view?filename=c${index}.mp4&subfolder=video&type=output`, runId: `run-${index}` }, edited: false,
    measurement: { state: "measured", clipSeconds: end - start, frames: Math.round((end - start) * 24), fps: 24, placement, track: { state: "present", rmsDbfs: -40 }, spectrogram: null, recordedAt: "2026-09-27T00:00:00Z" },
    needles: null,
  });
  return {
    projectId: PROJECT, name: "A film", fps: 24, durationSeconds: 6, song: null, picture: null,
    cuts: [cut(0, 0, 4, "ltx25-i2v-bridge"), cut(1, 4, 6, "ltx25-i2v-two-stage")],
    offsets: null, sync: { state: "not measured", reason: "The project has no song.", inputSha256: null },
    verdict: ["Cuts against the beat: not measurable here."],
    runner: { state: "done", projectId: PROJECT, detail: "Done.", done: 3, total: 3, updatedAt: "2026-09-27T00:00:00Z" },
  };
}

const trail = (frames, cutAt = null) => ({
  alpha: Array.from({ length: frames }, (_, t) => (cutAt === null ? t / (frames - 1) : t >= cutAt ? 1 : 0)),
  rest: Array.from({ length: frames }, (_, t) => (cutAt === null ? 0.3 * Math.sin((Math.PI * t) / (frames - 1)) : 0.05)),
});

function piece(overrides = {}) {
  return {
    shotId: "shot-0", index: 0, label: "The water courtyard locks", start: 0, end: 4, packageId: "ltx25-i2v-bridge-crf12", runId: "run-0",
    landing: { shotId: "shot-1", index: 1, label: "Water hardens" }, state: "measured", reason: null,
    summary: { frames: 97, fps: 24, cut: null, arc: 0.32, spread: 0.45, eventShare: 0.19, floor: 0.072, cameraMoved: false },
    trail: trail(97),
    ...overrides,
  };
}

function reference(kind, shot, arcs, moved = false) {
  return { runId: `ref-${shot}`, shot, kind, answer: `known ${kind}`, state: moved ? "refused" : "measured", reason: null, cameraMoved: moved, cut: kind === "cut" ? { frame: 69, step: 0.75 } : null, arc: arcs, trails: { ends: trail(89, kind === "cut" ? 69 : null), stills: trail(89, kind === "cut" ? 69 : null) } };
}

function filmView() {
  return {
    projectId: PROJECT, fps: 24, setPieces: [piece()],
    references: [reference("cut", "camera A", { ends: 0.6, stills: 0.56 }), reference("cut", "journey A", { ends: 0.36, stills: 0.33 }, true), reference("dissolve", "transform A", { ends: 0.174, stills: 0.134 }), reference("continuous", "edit A", { ends: 0.363, stills: 0.236 })],
    runner: { state: "done", projectId: PROJECT, detail: "Done.", done: 3, total: 3, updatedAt: "2026-09-27T00:00:00Z" },
  };
}

function pair(frames, overrides = {}) {
  return { frames, eventShare: 0.19, arrivedShare: 0.985, neverShare: 0.015, arrivalCurve: [], arrivalFrames: { p10: 60, p50: 130, p90: 165 }, trail: trail(frames), shape: { jump: 0.02, jumpAt: 10, framesBetween: 110, restStart: 0.03, restEnd: 0.02, alphaStart: 0, alphaEnd: 1, arc: 0.32, arcAt: 78 }, floor: { share: 0.072, curve: [], rule: "ended at least 20 away from the line joining its opening and landing colours and stayed, smoothed over three frames" }, ...overrides };
}

function shotView({ delivered = false, moved = false, lineage = "landing", matches = true } = {}) {
  const frames = 217;
  return {
    projectId: PROJECT,
    piece: piece({ state: moved ? "refused" : "measured" }),
    opening: { url: "/api/comfy/view?filename=o.png&subfolder=&type=input&w=960", sha256: "efbc20b81665".padEnd(64, "0"), shaSource: "receipt", keyframeRunId: "kf-0" },
    landing: { url: "/api/comfy/view?filename=l.png&subfolder=&type=input&w=960", sha256: "e2fc544a4b96".padEnd(64, "0"), shaSource: "hashed", keyframeRunId: "kf-1", lineage: { kind: lineage, sourceSha256: matches ? "efbc20b81665".padEnd(64, "0") : "1234567890ab".padEnd(64, "0"), matchesOpening: matches }, sameAsEndFrame: true },
    bridge: {
      url: "/api/comfy/view?filename=b.mp4&subfolder=video&type=output", runId: "3d7c1af0-81a5-4888-ab56-0942c833285d", outputSha256: "5c78".padEnd(64, "0"), packageId: "ltx25-i2v-bridge-crf12",
      seed: { stage1: 1981302733, stage2: 42 }, outputCounter: "00001",
      graph: {
        guides: [{ nodeId: "a", classType: "LTXVImgToVideoInplaceKJ", samplerNodeId: "s1", stage: 1, images: [{ slot: 1, latentIndex: 0, strength: 0.8, file: "o.png", loadNodeId: "x" }, { slot: 2, latentIndex: -1, strength: 0.8, file: "l.png", loadNodeId: "y" }] }],
        frames: 225, latentFrames: 29,
        kept: delivered ? null : { nodeId: "k", start: 0, length: 217 },
        landingSlab: { latentFrame: 28, firstFrame: 217, lastFrame: 224, delivered },
        seeds: [{ stage: 1, nodeId: "n1", value: 1981302733 }, { stage: 2, nodeId: "n2", value: 42 }],
      },
      graphSha256: "g".padEnd(64, "0"),
    },
    measurement: {
      runId: "3d7c1af0-81a5-4888-ab56-0942c833285d", outputSha256: "5c78".padEnd(64, "0"), recordedAt: "2026-09-27T16:11:00Z",
      state: moved ? "refused" : "measured", refusal: moved ? "the camera moved: 30 px of drift" : null,
      clip: { frames, fps: 24, width: 1920, height: 1088 }, analysis: { width: 848, height: 480, blurSigma: 2, maskTau: 40, cutJump: 0.5 },
      inputs: { opening: { sha256: "efbc20b81665".padEnd(64, "0"), file: "o.png" }, landing: { sha256: "e2fc544a4b96".padEnd(64, "0"), file: "l.png" } },
      ends: pair(frames), stills: pair(frames), cut: null,
      distances: { firstFrameToOpening: 6.1, lastFrameToLanding: 11, lastFrameToLandingInEvent: 11.3, landingToOpeningInEvent: 84, unit: "mean RGB" },
      camera: { region: "outside the event", pairs: 216, cutFrames: [], maxShiftPx: moved ? 30 : 0.23, maxScaleChange: 0.004, endShiftPx: 0.1, limits: { shiftPx: 19.2, scale: 0.03 }, moved },
      files: moved ? {} : { ends: { file: "ends.png", sha256: "1".repeat(64), bytes: 1 }, stills: { file: "stills.png", sha256: "2".repeat(64), bytes: 1 }, edit: { file: "edit.png", sha256: "3".repeat(64), bytes: 1 } },
      instrumentSourceSha256: "610b09a3b879".padEnd(64, "0"),
    },
    instrumentCurrent: true,
    references: filmView().references,
  };
}

function intercept(routes) {
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method ?? "GET").toUpperCase() });
    for (const [pattern, body] of routes) {
      if (!url.includes(pattern)) continue;
      return body === null ? new Response(JSON.stringify({ error: "not in this test" }), { status: 404 }) : new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  return requests;
}

test("Film mode reads its set pieces with a GET, hands them to the Score and the tiles, and opens one in its panel", async (t) => {
  const requests = intercept([["/film/soundtrack?kind=sync", soundtrackView()], ["/film/arrival", filmView()]]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-mode", "@/components/rnd/lab/viz/use-chart-width"] });
  t.after(() => runtime.dispose());
  const { FilmMode } = await runtime.load("@/components/rnd/lab/viz/film/film-mode");
  const props = { projectId: PROJECT, onProjectChange: () => undefined };
  for (let round = 0; round < 5; round += 1) {
    runtime.render(FilmMode, props);
    await runtime.flushEffects();
  }
  const tree = runtime.render(FilmMode, props);
  assert.ok(requests.some((request) => request.url === `/api/projects/${PROJECT}/film/arrival`), JSON.stringify(requests));
  const [pieces] = opaque(tree, "@/components/rnd/lab/viz/film/film-set-pieces:FilmSetPieces");
  assert.ok(pieces, "the set pieces are drawn");
  assert.equal(pieces.props.view.setPieces.length, 1);
  const [score] = opaque(tree, "@/components/rnd/lab/viz/film/film-score:FilmScore");
  assert.equal(score.props.setPieces.length, 1, "the Score has the set pieces for its glyph row");
  assert.equal(opaque(tree, "@/components/rnd/lab/viz/film/film-arrival-panel:FilmArrivalPanel").length, 0, "no set piece is open yet");
  score.props.onOpenPiece("shot-0");
  const [panel] = opaque(runtime.render(FilmMode, props), "@/components/rnd/lab/viz/film/film-arrival-panel:FilmArrivalPanel");
  assert.equal(panel.props.shotId, "shot-0");
  assert.equal(panel.props.projectId, PROJECT);
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], JSON.stringify(requests));
});

async function openPanel(t, view) {
  const requests = intercept([["&map=", null], ["/film/arrival?shot=", view]]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-arrival-panel", "@/components/rnd/lab/viz/use-chart-width"] });
  t.after(() => runtime.dispose());
  const { FilmArrivalPanel } = await runtime.load("@/components/rnd/lab/viz/film/film-arrival-panel");
  const props = { projectId: PROJECT, shotId: "shot-0", onClose: () => undefined };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(FilmArrivalPanel, props);
    await runtime.flushEffects();
  }
  return { requests, draw: () => runtime.render(FilmArrivalPanel, props) };
}

test("the panel says its limits where its numbers are, from its data, and its controls send nothing", async (t) => {
  const { requests, draw } = await openPanel(t, shotView());
  const body = text(draw());
  assert.match(body, /The last frame is not the landing still/);
  assert.match(body, /The landing is written into latent frame 28 \(frames 217-224\) at strength 0\.8, and the graph keeps frames 0-216: the frame guided to the landing is not in the clip\./);
  assert.match(body, /Its last frame sits 11\.0 from the landing still/);
  assert.match(body, /7\.2% of the pixels outside the edit "arrived" by the same rule/);
  assert.match(body, /Seed 1981302733 \(stage 1\) and 42 \(stage 2\), output counter ?_00001_/);
  assert.match(body, /read off the receipt/);
  assert.match(body, /Held\. 0\.23 px of drift/);
  assert.match(body, /An edit of the opening: its still direction \(landing\) names the opening's bytes/);
  assert.match(body, /the owner's dissolve read 0\.17 and his continuous transformation 0\.36/);
  assert.match(body, /you judge the set piece/);
  const before = requests.length;
  for (const label of ["Arrive", "Play", "its own first and last frames", "the stills"]) {
    const button = renderedNodes(draw(), (node) => node.type === "button" && text(node).trim() === label)[0];
    assert.ok(button, `a ${label} control`);
    await clickRendered(button);
  }
  assert.ok(requests.slice(before).every((request) => request.method === "GET" && request.url.includes("&map=")), `after the controls only map reads: ${JSON.stringify(requests.slice(before))}`);
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"]);

  const delivered = text((await openPanel(t, shotView({ delivered: true }))).draw());
  assert.match(delivered, /the guided frames are in the clip/, "the sentence is the graph's, not a constant");
  assert.doesNotMatch(delivered, /is not in the clip/);

  const refused = text((await openPanel(t, shotView({ moved: true, lineage: "drawing", matches: false }))).draw());
  assert.match(refused, /Moved: the map is refused\. 30 px of drift/);
  assert.match(refused, /Refused: the camera moved/);
  assert.match(refused, /Its still direction \(drawing\) names 1234567890ab, not the opening: drawn separately/);
});

test("painting: arrived pixels take the colour of when, pending, never and outside are their own tones; a cut is drawn as a jump", () => {
  const ramp = new Uint8ClampedArray(256 * 4);
  for (let value = 0; value < 256; value += 1) ramp.set([value, 255 - value, 7, 255], value * 4);
  const tones = { ramp, pending: [1, 2, 3], outside: [9, 9, 9], hatchA: [200, 0, 0], hatchB: [0, 0, 200] };
  const samples = new Uint16Array([0, 50, 100, ARRIVAL_OUTSIDE, ARRIVAL_NEVER, 60, ARRIVAL_NEVER, ARRIVAL_NEVER]);
  const hatch = new Uint8ClampedArray(8 * 4);
  paintArrival(new Uint16Array(8).fill(ARRIVAL_NEVER), 8, 101, 100, tones, hatch);
  assert.deepEqual([[...hatch.slice(0, 3)], [...hatch.slice(16, 19)]], [[200, 0, 0], [0, 0, 200]], "never is hatched in bands of four pixels");
  const out = new Uint8ClampedArray(samples.length * 4);
  paintArrival(samples, 4, 101, 60, tones, out);
  const px = (index) => [...out.slice(index * 4, index * 4 + 3)];
  assert.deepEqual(px(0), [0, 255, 7], "frame 0 is the ramp's first colour");
  assert.deepEqual(px(1), [128, 127, 7], "frame 50 of 100 is the middle of the ramp");
  assert.deepEqual(px(2), [1, 2, 3], "frame 100 has not arrived at frame 60: pending");
  assert.deepEqual(px(3), [9, 9, 9], "outside the edit");
  assert.deepEqual(px(5), [153, 102, 7], "frame 60 arrived at frame 60");
  assert.deepEqual(px(4), [200, 0, 0], "never, hatched");
  assert.equal(arrivedShare(samples, 60), 3 / 7, "never counts against the edit; outside does not count");
  paintArrival(samples, 4, 101, 100, tones, out);
  assert.deepEqual(px(2), [255, 0, 7], "at the last frame it has arrived");

  const cut = { alpha: [0, 0.01, 0.02, 0.98, 1], rest: [0.1, 0.1, 0.12, 0.1, 0.1] };
  assert.equal((planePath(cut, 100, 50).match(/M/g) ?? []).length, 2, "the path breaks at the cut");
  assert.deepEqual(planeJumps(cut, 100, 50).map((jump) => jump.frame), [3]);
  assert.equal(planeJumps({ alpha: [0, 0.3, 0.6, 1], rest: [0, 0.2, 0.2, 0] }, 100, 50).length, 0, "a ramp has no jump");
  assert.equal(planePoint(2, 5, 100, 50).clamped, true, "a value past the box is held at its edge, and says so");
  const references = referenceTrails(filmView().references, "ends");
  assert.deepEqual(references.map((entry) => [entry.kind, entry.refused]), [["cut", false], ["cut", true], ["dissolve", false], ["continuous", false]], "a known answer whose camera moved is drawn dashed");
  assert.equal(referenceTrails([{ ...filmView().references[0], trails: null }], "ends").length, 0, "a known answer not measured here has no trail");
});
