/**
 * FILM MODE (Visualize v2): the whole film on its song, with the sound LTX
 * made for every shot. Mounted with HTTP intercepted, and its arithmetic held.
 *
 * Held here:
 *   1. Film mode only reads: opened on a film it sends GETs and nothing else,
 *      shows the verdict the route wrote, and "Hear LTX's soundtrack" is a
 *      pressed-state toggle on the page, not a request; an unmeasured film
 *      says how the pass is asked for and offers no button that asks;
 *   2. the link: `?project=` opens Film mode, `?mode=film` its chooser, and a
 *      take link is unchanged; the shell hands the mode and the film to the
 *      tab and rewrites the address when either changes;
 *   3. what plays when: each shot's own track starts on its cut at its own
 *      speed, is cut off at the next cut, never plays past its own end, and a
 *      seek into a shot starts it part-way; the song starts at the film second;
 *   4. the Score's arithmetic: the frame a cut starts on belongs to that cut
 *      (six-decimal song positions against k/fps frames), Fit fits a 3:17
 *      film into 1440 px, and a needle is drawn on one fixed ruler;
 *   5. the picture is held and the notes are not: only the film, its
 *      transport and its keys stay under the header, and no box in Film mode
 *      scrolls itself (live, 1366x768: the old held column had 720 px of
 *      content in 605 and a wheel over the film scrolled it, not the page).
 *
 * Break-tested 2026-09-27, each made and reverted by hand:
 *   - the left column back on the STICKY_MEDIA recipe (sticky, max height,
 *     overflow-y auto, verdict and measurements inside) fails test 5;
 *   - `filmTrackSchedule` without the cut cap (`Math.min(trackSeconds, ...)`
 *     reduced to `trackSeconds`) fails test 3 (a track plays into the next
 *     shot);
 *   - `cutAt` back at a 1e-9 tolerance fails test 4 (frame 781 read as shot 5);
 *   - `fetchFilmView` sending `method: "POST"` fails test 1 at the requests;
 *   - the shell dropping `projectId` from the tab's props fails test 2.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { filmTrackSchedule, FilmAudioEngine, FILM_AUDIO_LEAD_SECONDS } = await import("@/lib/lab/viz/film-audio");
const { cutAt, filmScoreGeometry, filmNeedleGlyph, filmSpectrogramRamp, parseColour, FILM_NEEDLE_AXIS } = await import("@/lib/lab/viz/film-score");
const { parseVisualizeLink, visualizeHref } = await import("@/lib/lab/viz/viz-link");

const PROJECT = "5e658fe5-dac0-49ad-aa4c-f6a639e70c61";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const opaque = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function needle(r, percentile, beyond) {
  const band = { n: 40, p5: -0.1, p50: 0.05, p95: 0.2 };
  return { r, lag: 0, percentile, binding: "near", null: band, other: { ...band, percentile: 99 }, near: { ...band, percentile }, enoughDraws: true, beyond };
}

function view(overrides = {}) {
  const placement = { ratio: 1, stretched: false, heldSeconds: 0, trimmedSeconds: 0 };
  const cut = (index, start, end, measured = true) => ({
    shotId: `shot-${index}`, index, label: `Shot ${index + 1}`, packageId: "ltx25-i2v-two-stage", lane: "i2v", start, end,
    clip: { url: `/api/comfy/view?filename=c${index}.mp4&subfolder=video&type=output`, runId: `run-${index}` }, edited: false,
    measurement: measured
      ? { state: "measured", clipSeconds: end - start, frames: Math.round((end - start) * 24), fps: 24, placement, track: { state: "present", rmsDbfs: -40 }, spectrogram: null, recordedAt: "2026-09-27T00:00:00Z" }
      : { state: "not measured", reason: "The soundtrack instrument has not run on this clip." },
    needles: measured ? { song: needle(0.1, 50, false), track: needle(0.4, 97, true), control: needle(0, 40, false) } : null,
  });
  return {
    projectId: PROJECT, name: "A film", fps: 24, durationSeconds: 6,
    song: { url: "/api/comfy/view?filename=s.mp3&subfolder=songs&type=output", ref: { filename: "s.mp3", subfolder: "songs", type: "output" }, sha256: "a".repeat(64), durationSeconds: 6, beats: [0, 0.5, 1, 1.5, 2], beatSource: "measured", sections: [{ start: 0, end: 6, label: "Verse 1", energyLevel: "low", origin: "measured" }], spectrogram: null },
    picture: { url: "/api/comfy/view?filename=film.mp4&subfolder=export&type=output", createdAt: "2026-09-27T12:11:06Z", clipCount: 3 },
    cuts: [cut(0, 0, 2), cut(1, 2, 4), cut(2, 4, 6)],
    offsets: { cuts: 2, medianMs: 0, worstMs: 0, frameMs: 41.7, withinFrame: 2, perCut: [] },
    sync: { state: "measured", counts: { measurable: 3, withTrack: 3, beyondSong: 0, beyondTrack: 1, beyondControl: 0, expectedByChanceSong: 0.15, expectedByChanceTrack: 0.15 }, params: {}, inputSha256: "b".repeat(64) },
    verdict: ["Cuts against the measured beats the cut follows: median 0.0 ms, worst 0.0 ms from the nearest; 2 of 2 cuts within one 41.7 ms frame.", "Motion beyond chance: 0 of 3 shots against the song, 1 of 3 against its own sound."],
    runner: { state: "done", projectId: PROJECT, detail: "Done.", done: 3, total: 3, updatedAt: "2026-09-27T00:00:00Z" },
    ...overrides,
  };
}

function intercept(body) {
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method ?? "GET").toUpperCase() });
    if (url.includes("/film/soundtrack?kind=sync")) return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    return new Response("{}", { status: 404 });
  };
  return requests;
}

async function openFilm(t, body) {
  const requests = intercept(body);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-mode", "@/components/rnd/lab/viz/use-chart-width"] });
  const { FilmMode } = await runtime.load("@/components/rnd/lab/viz/film/film-mode");
  const props = { projectId: PROJECT, onProjectChange: () => undefined };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(FilmMode, props);
    await runtime.flushEffects();
  }
  t.after(() => runtime.dispose());
  return { requests, draw: () => runtime.render(FilmMode, props) };
}

test("Film mode reads: GETs only, the route's verdict, a soundtrack toggle that sends nothing, and no button that asks for a pass", async (t) => {
  const { requests, draw } = await openFilm(t, view());
  const tree = draw();
  assert.match(text(tree), /Cuts against the measured beats the cut follows/);
  assert.match(text(tree), /Motion beyond chance: 0 of 3 shots against the song, 1 of 3 against its own sound\./);
  const [score] = opaque(tree, "@/components/rnd/lab/viz/film/film-score:FilmScore");
  assert.ok(score, "the Score is drawn");
  assert.equal(score.props.view.cuts.length, 3);
  const toggle = () => renderedNodes(draw(), (node) => node.type === "button" && /LTX's soundtrack/.test(text(node)))[0];
  assert.equal(toggle().props["aria-pressed"], false);
  const before = requests.length;
  await clickRendered(toggle());
  assert.equal(toggle().props["aria-pressed"], true, "the toggle is pressed");
  assert.equal(requests.length, before, "and it sent nothing: nothing plays until Play, and playing only decodes");
  /* Opening a shot hands it to the drill-down. */
  score.props.onSelect("shot-1");
  const [detail] = opaque(draw(), "@/components/rnd/lab/viz/film/film-shot-detail:FilmShotDetail");
  assert.equal(detail.props.cut.shotId, "shot-1");
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], JSON.stringify(requests));
  assert.ok(requests.some((request) => request.url === `/api/projects/${PROJECT}/film/soundtrack?kind=sync`));

  const unmeasured = view({ cuts: view().cuts.map((cut) => ({ ...cut, measurement: { state: "not measured", reason: "not yet" }, needles: null })), sync: { state: "not measured", reason: "No clip of this film has been measured.", inputSha256: null }, verdict: ["Motion beyond chance: not measured yet (0 of 3 clips measured)."], runner: { state: "idle", projectId: null, detail: "No soundtrack pass has run.", done: 0, total: 0, updatedAt: null } });
  const second = await openFilm(t, unmeasured);
  const bare = text(second.draw());
  assert.match(bare, /0 of 3 clips measured/);
  assert.match(bare, /asked for on its own route \(POST \/api\/projects\/\s*5e658fe5-dac0-49ad-aa4c-f6a639e70c61\s*\/film\/soundtrack/);
  assert.equal(renderedNodes(second.draw(), (node) => node.type === "button" && /measure/i.test(text(node))).length, 0, "no button that asks for a pass");
});

test("the link opens Film mode, and the shell hands the tab its mode and film", async () => {
  assert.deepEqual(parseVisualizeLink({ project: PROJECT }), { runId: null, partnerId: null, moment: null, projectId: PROJECT, mode: "film" });
  assert.equal(parseVisualizeLink({ mode: "film" }).mode, "film");
  assert.equal(parseVisualizeLink({ run: "a1b2c3d4-0000-4000-8000-00000000000a" }).mode, "take");
  assert.equal(parseVisualizeLink({ project: "../../etc" }).projectId, null, "only an id-shaped project reaches the page");
  assert.equal(visualizeHref({ projectId: PROJECT }), `/rnd?tab=visualize&project=${PROJECT}`);
  assert.equal(visualizeHref({ mode: "film" }), "/rnd?tab=visualize&mode=film");
  assert.equal(visualizeHref({ runId: "a1b2c3d4-0000-4000-8000-00000000000a", moment: "play:5" }), "/rnd?tab=visualize&run=a1b2c3d4-0000-4000-8000-00000000000a&t=play:5", "a take link is unchanged");

  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/lab-shell"] });
  const { LabShell } = await runtime.load("@/components/rnd/lab/lab-shell");
  const draw = () => runtime.render(LabShell, { initialTab: "visualize", fromQuery: true, hostLabel: "DGX Spark", modelFactCounts: { executionTemplates: 0, sovereignTemplates: 0, ltxNodeClassesUsed: 0 }, offers: [], visualize: parseVisualizeLink({ project: PROJECT }) });
  const [tab] = opaque(draw(), "@/components/rnd/lab/viz/visualize-lazy:LabVisualizeTabLazy");
  assert.equal(tab.props.mode, "film");
  assert.equal(tab.props.projectId, PROJECT);
  tab.props.onModeChange("take");
  assert.deepEqual(runtime.navigation.at(-1), { method: "replace", args: ["/rnd?tab=visualize", { scroll: false }] });
  const [again] = opaque(draw(), "@/components/rnd/lab/viz/visualize-lazy:LabVisualizeTabLazy");
  assert.equal(again.props.mode, "take");
  again.props.onProjectChange("another-film");
  assert.deepEqual(runtime.navigation.at(-1), { method: "replace", args: ["/rnd?tab=visualize&project=another-film", { scroll: false }] });
  runtime.dispose();

  const root = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/visualize-root"] });
  const { LabVisualize } = await root.load("@/components/rnd/lab/viz/visualize-root");
  const modes = [];
  const film = root.render(LabVisualize, { mode: "film", projectId: PROJECT, onModeChange: (mode) => modes.push(mode), onProjectChange: () => undefined });
  assert.equal(opaque(film, "@/components/rnd/lab/viz/visualize-tab:LabVisualizeTab").length, 0, "the take view is not mounted in Film mode");
  const takeButton = renderedNodes(film, (node) => node.type === "button" && text(node).trim() === "One take")[0];
  assert.equal(takeButton.props["aria-pressed"], false);
  await clickRendered(takeButton);
  assert.deepEqual(modes, ["take"]);
  const take = root.render(LabVisualize, { mode: "take", initialRunId: null });
  assert.equal(opaque(take, "@/components/rnd/lab/viz/visualize-tab:LabVisualizeTab").length, 1);
  root.dispose();
});

test("the picture is held and the notes are not: only the film and its transport stay under the header, and nothing in Film mode scrolls itself", async (t) => {
  const { draw } = await openFilm(t, view());
  const tree = draw();
  const words = (node) => String(node?.props?.className ?? "").split(/\s+/).filter(Boolean);
  const within = (root, predicate) => renderedNodes(root, predicate).length > 0;
  const [grid] = renderedNodes(tree, (node) => node.props?.["aria-label"]?.startsWith("Film mode. Keys"));
  const [column] = renderedNodes(tree, (node) => node.props?.["data-film-column"] !== undefined);
  const [held] = renderedNodes(tree, (node) => node.props?.["data-film-held"] !== undefined);
  assert.ok(grid && column && held, "the film's grid, its left column and the held box");

  assert.ok(within(held, (node) => node.type === "video"), "the picture is held");
  assert.ok(within(held, (node) => node.props?.["aria-label"] === "Transport"), "with its transport");
  for (const label of ["Verdict", "Measurement"]) {
    assert.ok(!within(held, (node) => node.props?.["aria-label"] === label), `${label} is not held: it passes under the picture as the page scrolls`);
    assert.ok(within(column, (node) => node.props?.["aria-label"] === label), `${label} is in the column's flow`);
  }

  const heldWords = words(held);
  for (const word of ["stage-fit:sticky", "stage-fit:top-(--sticky-top)", "bg-bg"]) assert.ok(heldWords.includes(word), `held from stage-fit under the measured header, on an opaque ground: ${word} in ${heldWords.join(" ")}`);
  assert.ok(!words(column).some((word) => /(?:^|:)sticky$/.test(word)), "the column is in the flow, as tall as its grid row, so the held box travels the whole row");
  /* The held box is as tall as its content: at most 34rem of 16:9 picture (306 px) and three short rows, well inside the smallest stage-fit window (43rem tall, under a 100 px header). */
  assert.ok(words(grid).includes("xl:grid-cols-[minmax(22rem,34rem)_minmax(0,1fr)]"), "the picture's column is at most 34rem wide");
  assert.ok(within(held, (node) => node.type === "video" && words(node).includes("aspect-video") && words(node).includes("w-full")), "and the picture is that width at 16:9");
  const selfScrolling = renderedNodes(tree, (node) => words(node).some((word) => /(?:^|:)(?:max-h-|overflow-y-(?:auto|scroll)$|overflow-(?:auto|scroll)$)/.test(word)));
  assert.deepEqual(selfScrolling.map((node) => words(node).join(" ")), [], "no box in Film mode has a max height or scrolls itself, so a wheel over it always scrolls the page");

  const root = process.cwd();
  const { __unstable__loadDesignSystem } = await import(pathToFileURL(path.join(root, "node_modules/@tailwindcss/node/dist/index.mjs")).href);
  const design = await __unstable__loadDesignSystem(readFileSync(path.join(root, "app/globals.css"), "utf8"), { base: root });
  const fit = heldWords.filter((word) => word.startsWith("stage-fit:"));
  const css = design.candidatesToCss(fit);
  fit.forEach((word, index) => assert.match(css[index] ?? "", /@media \(width >= 80rem\) and \(height >= 43rem\)/, `${word} compiles, under the stage-fit query`));
});

test("what plays when: each track on its cut at its own speed, cut off at the next cut, never past its end; the song at the film second", async () => {
  const cuts = [
    { shotId: "a", start: 0, end: 2, trackSeconds: 2.0417 },
    { shotId: "bridge", start: 2, end: 11.375, trackSeconds: 9.0417 },
    { shotId: "c", start: 11.375, end: 13.4, trackSeconds: 2.5 },
  ];
  assert.deepEqual(filmTrackSchedule(0, cuts).map((item) => [item.shotId, item.delay, item.offset, Number(item.duration.toFixed(4))]), [
    ["a", 0, 0, 2],
    ["bridge", 2, 0, 9.0417],
    ["c", 11.375, 0, 2.025],
  ], "a track longer than its slot stops at the cut; a retimed bridge's sound plays at its own length");
  const from = filmTrackSchedule(3, cuts);
  assert.deepEqual(from.map((item) => item.shotId), ["bridge", "c"], "a shot already over does not play");
  assert.equal(from[0].delay, 0);
  assert.equal(from[0].offset, 1);
  assert.ok(Math.abs(from[0].duration - 8.0417) < 1e-9);
  assert.deepEqual(filmTrackSchedule(11.2, cuts).map((item) => item.shotId), ["c"], "past the bridge's own end (2 + 9.0417 s) there is nothing of it to play, though its slot runs to 11.375");

  const started = [];
  const context = {
    currentTime: 100, state: "running", destination: {},
    resume: async () => undefined,
    decodeAudioData: async (bytes) => ({ duration: new Uint8Array(bytes)[0] }),
    createBufferSource: () => ({ buffer: null, connect() {}, disconnect() {}, start(when, offset, duration) { started.push({ buffer: this.buffer, when, offset, duration }); }, stop() {} }),
  };
  const engine = new FilmAudioEngine({ song: async () => new Uint8Array([60]).buffer, track: async (shotId) => (shotId === "none" ? Promise.reject(new Error("404")) : new Uint8Array([shotId === "b" ? 3 : 2]).buffer) }, () => context);
  await engine.loadSong();
  await engine.start(12.5, "song", []);
  assert.deepEqual(started.pop(), { buffer: { duration: 60 }, when: 100 + FILM_AUDIO_LEAD_SECONDS, offset: 12.5, duration: undefined });
  await engine.loadTracks(["a", "b", "none"]);
  assert.equal(engine.trackState("none"), "none", "a clip whose route answers 404 has no track, not a failed one");
  await engine.start(1, "ltx", [{ shotId: "a", start: 0, end: 2 }, { shotId: "b", start: 2, end: 4 }, { shotId: "none", start: 4, end: 6 }]);
  assert.deepEqual(started.map((item) => [Number((item.when - 100 - FILM_AUDIO_LEAD_SECONDS).toFixed(9)), item.offset, item.duration]), [[0, 1, 1], [1, 0, 2]]);
  context.currentTime = 102;
  assert.ok(Math.abs(engine.position() - (1 + 2 - FILM_AUDIO_LEAD_SECONDS)) < 1e-9, "the film second by the audio clock");
  engine.stop();
  assert.equal(engine.position(), null);
});

test("the Score's arithmetic: a cut owns its first frame, Fit fits the film, a needle sits on one ruler", () => {
  /* The film's own shot 6 starts at 32.541667 s (six decimals); frame 781 is 781/24 = 32.5416666... s. */
  const cuts = [{ start: 30.5, end: 32.541667 }, { start: 32.541667, end: 41.916667 }];
  assert.equal(cutAt(cuts, 781 / 24), 1, "frame 781 belongs to the shot that starts on it");
  assert.equal(cutAt(cuts, 780 / 24), 0);
  assert.equal(cutAt(cuts, 50), -1);
  const fit = filmScoreGeometry(197.04, 1440 - 72 - 544 - 12 - 18, 1);
  assert.ok(fit.width <= 1440 - 72 - 544 - 12 - 18, `Fit fits: ${fit.width}`);
  const phone = filmScoreGeometry(197.04, 340, 1);
  assert.ok(phone.width > 340, "a phone scrolls the Score rather than crushing it");
  assert.equal(filmScoreGeometry(10, 1000, 4).width, 4000);
  assert.equal(fit.seconds(fit.x(100)), 100);

  const glyph = filmNeedleGlyph({ r: 0.3, lag: 0, percentile: 97, binding: "near", null: { n: 30, p5: -0.4, p50: 0, p95: 1 }, other: { n: 40 }, near: { n: 30 }, enoughDraws: true, beyond: true });
  assert.deepEqual(glyph.band, [0, 1]);
  assert.ok(Math.abs(glyph.needle - (0.3 - FILM_NEEDLE_AXIS.min) / (FILM_NEEDLE_AXIS.max - FILM_NEEDLE_AXIS.min)) < 1e-12);
  assert.equal(glyph.beyond, true);
  assert.equal(filmNeedleGlyph({ state: "no generated track" }).reason, "no generated track");
  assert.equal(filmNeedleGlyph({ r: 0.9, lag: 0, percentile: 99, binding: "near", null: { n: 5, p5: 0, p50: 0, p95: 0 }, other: { n: 5 }, near: { n: 5 }, enoughDraws: false, beyond: false }).reason, "too few null draws for a verdict");

  assert.deepEqual(parseColour("#050821"), [5, 8, 33]);
  assert.deepEqual(parseColour("rgb(10, 20, 30)"), [10, 20, 30]);
  const ramp = filmSpectrogramRamp(["#000000", "#ffffff"]);
  assert.deepEqual([...ramp.slice(0, 4)], [0, 0, 0, 255], "silence is the first stop");
  assert.deepEqual([...ramp.slice(255 * 4, 256 * 4)], [255, 255, 255, 255], "full scale is the last");
});
