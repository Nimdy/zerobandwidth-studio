/**
 * THE THREAD ON THE PAGE (Visualize v2, row 5): Film mode's T key and its
 * "Pull the thread" button, and the thread panel, mounted with HTTP
 * intercepted.
 *
 * Held here:
 *   1. the button and T both open the thread on the shot under the frame on
 *      screen, at that second; T typed in a text field, or with a modifier,
 *      does not; T is not one of the take view's clock keys; nothing but GET
 *      is sent;
 *   2. the panel reads its thread with one GET (shot and t), draws every hop
 *      in the order the route gives, says each link's kind on its badge and
 *      its claim beside it, draws a broken hop dashed and in the danger tone,
 *      a missing one dashed and in the warm tone, never drops one, shows each
 *      span with how it was found, marks the phrase in the paragraph an idea
 *      first appears in, and nothing in it has a max height or scrolls itself;
 *      Close sends nothing; what first appears in a record is quoted with how
 *      the thread's words match it ("exact phrase", or "same words, other
 *      case"), and no line on the panel says a span's words were copied: the
 *      legend credits the nearest record upstream that holds them.
 *
 * Break-tested 2026-09-27, each mutation made, seen red and reverted (a
 * script applied each, ran this file, and restored the source byte for byte):
 *   - `isFilmThreadKey` ignoring the target (a T typed into a text field pulls
 *     the thread) fails test 1;
 *   - the panel filtering out hops that are broken or missing fails test 2
 *     (they disappear from the spine);
 *   - `fetchFilmThread` sending `method: "POST"` fails test 2 at the requests
 *     (test 1 holds the panel opaque, so it sends no thread request);
 *   - after review: the first appearance's label dropped, the legend saying
 *     "copied from here", or the note saying a span credits "the record its
 *     words were copied from", each fails test 2.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { composeFilmThread, filmThreadFixture } = await import("@/lib/film/thread-model");
const { isFilmThreadKey, vizKeyAction } = await import("@/lib/lab/viz/viz-keys");

const PROJECT = "5e658fe5-dac0-49ad-aa4c-f6a639e70c61";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const opaque = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);
const words = (node) => String(node?.props?.className ?? "").split(/\s+/).filter(Boolean);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function soundtrack() {
  const placement = { ratio: 1, stretched: false, heldSeconds: 0, trimmedSeconds: 0 };
  const cut = (index, start, end) => ({
    shotId: `shot-${index}`, index, label: `Shot ${index + 1}`, packageId: "ltx25-i2v-two-stage", lane: "i2v", start, end,
    clip: { url: `/api/comfy/view?filename=c${index}.mp4&subfolder=video&type=output`, runId: `run-${index}` }, edited: false,
    measurement: { state: "measured", clipSeconds: end - start, frames: Math.round((end - start) * 24), fps: 24, placement, track: { state: "present", rmsDbfs: -40 }, spectrogram: null, recordedAt: "2026-09-27T00:00:00Z" },
    needles: null,
  });
  return {
    projectId: PROJECT, name: "A film", fps: 24, durationSeconds: 6, song: null, picture: null,
    cuts: [cut(0, 0, 3), cut(1, 3, 6)], offsets: null, sync: { state: "not measured", reason: "No song.", inputSha256: null },
    verdict: ["Cuts against the beat: not measurable here."],
    runner: { state: "done", projectId: PROJECT, detail: "Done.", done: 2, total: 2, updatedAt: "2026-09-27T00:00:00Z" },
  };
}

function intercept(routes) {
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method ?? "GET").toUpperCase() });
    for (const [pattern, body] of routes) {
      if (url.includes(pattern)) return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "not in this test" }), { status: 404 });
  };
  return requests;
}

test("the button and T open the thread on the shot on screen; a text field and a modifier keep T; only GETs", async (t) => {
  const requests = intercept([["/film/soundtrack?kind=sync", soundtrack()], ["/film/arrival", { projectId: PROJECT, fps: 24, setPieces: [], references: [], runner: soundtrack().runner }]]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-mode", "@/components/rnd/lab/viz/use-chart-width"] });
  t.after(() => runtime.dispose());
  const { FilmMode } = await runtime.load("@/components/rnd/lab/viz/film/film-mode");
  const props = { projectId: PROJECT, onProjectChange: () => undefined };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(FilmMode, props);
    await runtime.flushEffects();
  }
  const draw = () => runtime.render(FilmMode, props);
  const panel = () => opaque(draw(), "@/components/rnd/lab/viz/film/film-thread:FilmThreadPanel")[0];
  assert.equal(panel(), undefined, "no thread until one is pulled");

  const button = renderedNodes(draw(), (node) => node.type === "button" && /Pull the thread/.test(text(node)))[0];
  assert.ok(button, "a visible Pull the thread button in the transport");
  assert.ok(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Transport")[0] && renderedNodes(renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Transport")[0], (node) => node === button || (node.type === "button" && /Pull the thread/.test(text(node)))).length === 1, "it sits in the transport, with the film's own controls");
  await clickRendered(button);
  const opened = panel();
  assert.ok(opened, "the button opens the thread");
  assert.equal(opened.props.shotId, "shot-0", "on the shot under the frame on screen");
  assert.equal(opened.props.t, 0);
  assert.equal(opened.props.projectId, PROJECT);
  opened.props.onClose();
  assert.equal(panel(), undefined, "and it closes");

  const grid = () => renderedNodes(draw(), (node) => typeof node.props?.["aria-label"] === "string" && node.props["aria-label"].startsWith("Film mode. Keys"))[0];
  assert.match(grid().props["aria-label"], /T pull the thread/);
  const press = (key, target, modifiers = {}) => {
    let prevented = false;
    grid().props.onKeyDown({ key, ...modifiers, target, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  const field = { tagName: "INPUT", getAttribute: () => null, isContentEditable: false };
  assert.equal(press("t", field), false, "a T typed into a text field is the field's");
  assert.equal(panel(), undefined);
  assert.equal(press("t", { tagName: "DIV", getAttribute: () => null }, { ctrlKey: true }), false, "Ctrl+T is the browser's");
  assert.equal(panel(), undefined);
  const focusedButton = { tagName: "BUTTON", getAttribute: () => null, isContentEditable: false };
  assert.equal(press("T", focusedButton), true, "T on a focused button is the tab's, like R");
  assert.equal(panel()?.props.shotId, "shot-0", "T pulls the thread");

  assert.equal(vizKeyAction({ key: "t", target: { tagName: "DIV" } }), null, "T is not one of the take view's clock keys");
  assert.equal(isFilmThreadKey({ key: "t", target: { tagName: "TEXTAREA" } }), false);
  assert.equal(isFilmThreadKey({ key: "t", metaKey: true, target: { tagName: "DIV" } }), false);
  assert.equal(isFilmThreadKey({ key: "T", target: { tagName: "DIV", role: "radio" } }), true, "a radio keeps its arrows, not T");
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], JSON.stringify(requests));
});

function threadView() {
  const intact = composeFilmThread(filmThreadFixture());
  /* One hop broken and one missing, as the route would return them. */
  const nodes = intact.nodes.map((node) => {
    if (node.id === "still") return { ...node, link: { ...node.link, state: "broken", label: "sha differs", claim: "Broken: the clip's start frame is the still Run's output: the clip's receipt input is cccccccccccc, the still Run's receipt output is ffffffffffff." } };
    if (node.id === "section") return { ...node, link: { ...node.link, state: "missing", label: "not found", claim: "Not found: no planning record of plan.sections: has the content sha the pass below recorded." } };
    /* What first appears in the place: one run the thread holds verbatim, one it holds only with case folded. */
    if (node.id === "plan:design.place:the-glass-nave") return { ...node, firsts: [{ text: "leaded stained glass panels", match: "exact" }, { text: "a long glass nave at midday", match: "caseless" }] };
    return node;
  });
  return { ...intact, projectId: PROJECT, nodes, counts: { ...intact.counts, verified: intact.counts.verified - 2, broken: 1, missing: 1 } };
}

test("the panel reads with one GET, draws every hop with its link, a broken hop dashed and red, a missing one dashed and warm, and scrolls nothing itself", async (t) => {
  const view = threadView();
  const requests = intercept([["/film/thread?", view]]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-thread"] });
  t.after(() => runtime.dispose());
  const { FilmThreadPanel } = await runtime.load("@/components/rnd/lab/viz/film/film-thread");
  let closed = 0;
  const props = { projectId: PROJECT, shotId: "shot", t: 1.25, ratio: 1, onClose: () => { closed += 1; } };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(FilmThreadPanel, props);
    await runtime.flushEffects();
  }
  const tree = runtime.render(FilmThreadPanel, props);
  assert.deepEqual(requests.map((request) => [request.method, request.url]), [["GET", `/api/projects/${PROJECT}/film/thread?shot=shot&t=1.250`]]);

  const hops = renderedNodes(tree, (node) => node.type === "li" && node.props["data-thread-hop"] !== undefined);
  assert.deepEqual(hops.map((hop) => hop.props["data-thread-hop"]), view.nodes.map((node) => node.id), "every hop, in the route's order, none dropped");
  const hop = (id) => hops.find((entry) => entry.props["data-thread-hop"] === id);
  assert.equal(hop("still").props.style.borderLeftStyle, "dashed");
  assert.match(hop("still").props.style.borderLeftColor, /--color-danger/);
  assert.match(text(hop("still")), /sha differs/);
  assert.match(text(hop("still")), /Broken: the clip's start frame is the still Run's output/);
  assert.equal(hop("section").props.style.borderLeftStyle, "dashed");
  assert.match(hop("section").props.style.borderLeftColor, /--color-warm/);
  assert.match(text(hop("section")), /not found/);
  assert.equal(hop("clip").props.style.borderLeftStyle, "solid");
  assert.match(text(hop("clip")), /✓ sha match/);
  assert.match(text(hop("frame")), /named by record/);
  assert.match(text(tree), /1 not found, 1 broken/);
  assert.match(text(tree), /Selection is per shot/);

  const spans = renderedNodes(hop("still:words"), (node) => node.type === "span" && node.props["data-span-match"] !== undefined);
  assert.ok(spans.some((span) => span.props["data-span-match"] === "exact" && span.props["data-span-from"] === "place" && /exact phrase in the place/.test(span.props.title)), "a span says how and where it was found");
  const origin = hop("origin");
  assert.match(text(origin), /exact phrase/);
  assert.ok(renderedNodes(origin, (node) => node.type === "mark").length === 1, "the phrase is marked in the paragraph");
  const firsts = renderedNodes(hop("plan:design.place:the-glass-nave"), (node) => node.type === "li" && node.props["data-first-match"] !== undefined);
  assert.deepEqual(firsts.map((item) => [item.props["data-first-match"], text(item).replace(/“ | ”/g, (quote) => quote.trim()).trim()]), [
    ["exact", "“leaded stained glass panels” exact phrase"],
    ["caseless", "“a long glass nave at midday” same words, other case"],
  ], "each first appearance says how the thread's words match it");
  assert.doesNotMatch(text(hop("plan:design.place:the-glass-nave")), /each run whole, exact phrase/, "no blanket \"exact\" over a list that holds a caseless run");
  assert.match(text(hop("still:words")), /held word for word here \(the nearest record upstream that holds it\): \d/);
  assert.doesNotMatch(text(tree), /copied/i, "nothing on the panel says where words were copied from");

  const images = renderedNodes(tree, (node) => node.type === "img");
  assert.ok(images.length > 0 && images.every((image) => image.props.width === 16 && image.props.height === 9), "thumbnails at their own shape");

  const selfScrolling = renderedNodes(tree, (node) => words(node).some((word) => /(?:^|:)(?:max-h-|overflow-y-(?:auto|scroll)$|overflow-(?:auto|scroll)$)/.test(word)));
  assert.deepEqual(selfScrolling.map((node) => words(node).join(" ")), [], "nothing in the thread has a max height or scrolls itself");

  const close = renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === "Close the thread")[0];
  await clickRendered(close);
  assert.equal(closed, 1);
  assert.equal(requests.length, 1, "Close sends nothing");
});
