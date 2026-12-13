/**
 * THE UNMADE ON THE PAGE (Visualize v2, row 4): Film mode's U key, its "The
 * unmade" button and the Thread's "Its unmade siblings", and the Unmade
 * panel, mounted with HTTP intercepted.
 *
 * Held here:
 *   1. the button and U both open the Unmade on the shot under the frame on
 *      screen; U typed in a text field, or with a modifier, does not; U is not
 *      one of the take view's clock keys; the Thread's "Its unmade siblings"
 *      opens it on the thread's shot; nothing but GET is sent;
 *   2. the Thread's "Its unmade siblings" hands its shot over and sends
 *      nothing;
 *   3. the panel reads its tree with ONE GET and no reasoning with it; draws
 *      every stage and, open, every node in the route's order, none dropped;
 *      a refusal verbatim, what a repair changed, a cut's claim; a canopy
 *      stroke per call, labelled a depiction; the focused shot's unmade
 *      siblings with their words set against the made words; the search
 *      finds a word in what was not made, never in the reasoning; "Read its
 *      reasoning" sends exactly one GET for that call and shows the words;
 *      nothing in the panel has a max height or scrolls itself; Close sends
 *      nothing; each sibling carries its own "by slot number" badge and the
 *      made link's badge sits with the made words; the summary counts the
 *      writers' room apart from record versions;
 *   4. a record that no longer re-hashes to its recorded sha is drawn broken:
 *      its "sha differs" badge and the shot's made link in the danger tone,
 *      never the colour of a match.
 *
 * Break-tested 2026-09-27, each mutation made, seen red and reverted (a
 * script applied each, ran this file, and restored the source byte for byte):
 *   - `isFilmUnmadeKey` ignoring the target (a U typed into a text field
 *     opens the Unmade) fails test 1;
 *   - the panel dropping the refused branches from a stage fails test 3
 *     (they disappear from the tree);
 *   - `CallWords` reading a call's reasoning as soon as it mounts (the fetch
 *     effect not waiting for a press) fails test 3 at the requests: the tree
 *     read is no longer the only one;
 *   - `fetchFilmUnmade` sending `method: "POST"` fails test 3;
 *   - after review: a link badge coloured by how it was found rather than by
 *     whether it holds (a "sha differs" in the colour of a match) fails test
 *     4; a sibling card dropping its "by slot number" badge fails test 3; the
 *     shot's made link ignoring its record's hash fails test 4.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { composeFilmUnmade, filmUnmadeFixture } = await import("@/lib/film/unmade-model");
const { composeFilmThread, filmThreadFixture } = await import("@/lib/film/thread-model");
const { isFilmUnmadeKey, vizKeyAction } = await import("@/lib/lab/viz/viz-keys");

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
      if (url.includes(pattern)) return new Response(JSON.stringify(typeof body === "function" ? body(url) : body), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify({ error: "not in this test" }), { status: 404 });
  };
  return requests;
}

test("the button and U open the unmade on the shot on screen; the thread opens it on its shot; a text field and a modifier keep U; only GETs", async (t) => {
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
  const panel = () => opaque(draw(), "@/components/rnd/lab/viz/film/film-unmade:FilmUnmadePanel")[0];
  assert.equal(panel(), undefined, "nothing until it is opened");

  const transport = renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Transport")[0];
  const button = renderedNodes(transport, (node) => node.type === "button" && /The unmade · U/.test(text(node)))[0];
  assert.ok(button, "a visible button in the transport, with the film's own controls");
  await clickRendered(button);
  const opened = panel();
  assert.ok(opened, "the button opens the unmade");
  assert.equal(opened.props.focusShotId, "shot-0", "on the shot under the frame on screen");
  assert.equal(opened.props.projectId, PROJECT);
  opened.props.onClose();
  assert.equal(panel(), undefined, "and it closes");

  const grid = () => renderedNodes(draw(), (node) => typeof node.props?.["aria-label"] === "string" && node.props["aria-label"].startsWith("Film mode. Keys"))[0];
  assert.match(grid().props["aria-label"], /U the unmade/);
  const press = (key, target, modifiers = {}) => {
    let prevented = false;
    grid().props.onKeyDown({ key, ...modifiers, target, preventDefault: () => { prevented = true; } });
    return prevented;
  };
  const field = { tagName: "INPUT", getAttribute: () => null, isContentEditable: false };
  assert.equal(press("u", field), false, "a U typed into a text field (the Unmade's own search) is the field's");
  assert.equal(panel(), undefined);
  assert.equal(press("u", { tagName: "DIV", getAttribute: () => null }, { ctrlKey: true }), false, "Ctrl+U is the browser's");
  assert.equal(panel(), undefined);
  assert.equal(press("U", { tagName: "BUTTON", getAttribute: () => null, isContentEditable: false }), true, "U on a focused button is the tab's");
  assert.equal(panel()?.props.focusShotId, "shot-0");
  panel().props.onClose();

  /* The thread's shot: pulled with T, then "Its unmade siblings". */
  assert.equal(press("t", { tagName: "DIV", getAttribute: () => null }), true);
  const thread = opaque(draw(), "@/components/rnd/lab/viz/film/film-thread:FilmThreadPanel")[0];
  assert.equal(typeof thread.props.onUnmade, "function", "the thread offers its unmade siblings");
  thread.props.onUnmade();
  assert.equal(panel()?.props.focusShotId, thread.props.shotId, "the unmade opens on the thread's shot");

  assert.equal(vizKeyAction({ key: "u", target: { tagName: "DIV" } }), null, "U is not one of the take view's clock keys");
  assert.equal(isFilmUnmadeKey({ key: "u", target: { tagName: "TEXTAREA" } }), false);
  assert.equal(isFilmUnmadeKey({ key: "u", altKey: true, target: { tagName: "DIV" } }), false);
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], JSON.stringify(requests));
});

test("the thread panel's Its unmade siblings button hands the shot over and sends nothing", async (t) => {
  const requests = intercept([["/film/thread?", { ...composeFilmThread(filmThreadFixture()), projectId: PROJECT }]]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-thread"] });
  t.after(() => runtime.dispose());
  const { FilmThreadPanel } = await runtime.load("@/components/rnd/lab/viz/film/film-thread");
  let asked = 0;
  const props = { projectId: PROJECT, shotId: "shot", t: 1, ratio: 1, onClose: () => undefined, onUnmade: () => { asked += 1; } };
  for (let round = 0; round < 3; round += 1) {
    runtime.render(FilmThreadPanel, props);
    await runtime.flushEffects();
  }
  const button = renderedNodes(runtime.render(FilmThreadPanel, props), (node) => node.type === "button" && text(node).trim() === "Its unmade siblings")[0];
  assert.ok(button);
  await clickRendered(button);
  assert.equal(asked, 1);
  assert.equal(requests.length, 1, "only the thread's own read");
});

test("the panel reads its tree with one GET, draws every branch with its fate and link, a stroke per call, the shot's siblings, and reads a call's reasoning only when pressed", async (t) => {
  const view = { ...composeFilmUnmade(filmUnmadeFixture()), projectId: PROJECT };
  const REASONING = "Weighing the three worlds before writing the answer.";
  const requests = intercept([
    ["/film/unmade?call=", (url) => ({ callId: new URL(url, "http://x").searchParams.get("call"), passId: "p", pass: "pitches", callIndex: 0, part: "reasoning", text: REASONING, chars: REASONING.length, bytes: REASONING.length, tokens: 16000 })],
    ["/film/unmade", view],
  ]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-unmade", "@/components/rnd/lab/viz/film/film-thread"] });
  t.after(() => runtime.dispose());
  const { FilmUnmadePanel } = await runtime.load("@/components/rnd/lab/viz/film/film-unmade");
  let closed = 0;
  const props = { projectId: PROJECT, focusShotId: "shot-1", onClose: () => { closed += 1; } };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(FilmUnmadePanel, props);
    await runtime.flushEffects();
  }
  let tree = runtime.render(FilmUnmadePanel, props);
  assert.deepEqual(requests.map((request) => [request.method, request.url]), [["GET", `/api/projects/${PROJECT}/film/unmade`]], "one read, and no reasoning with it");

  const stages = renderedNodes(tree, (node) => node.type === "details" && node.props["data-unmade-stage"] !== undefined);
  assert.deepEqual(stages.map((stage) => stage.props["data-unmade-stage"]), view.nodes.filter((node) => node.kind === "stage").map((node) => node.id), "every stage, in the route's order");
  const drawn = renderedNodes(tree, (node) => node.type === "li" && node.props["data-unmade-node"] !== undefined).map((node) => node.props["data-unmade-node"]);
  assert.deepEqual(drawn, view.nodes.filter((node) => node.kind !== "film").map((node) => node.id), "every branch under its stage, none dropped");
  const card = (id) => renderedNodes(tree, (node) => node.type === "li" && node.props["data-unmade-node"] === id)[0];
  const refused = card("stage:look::ppass-look:c1");
  assert.equal(refused.props["data-fate"], "refused");
  assert.equal(refused.props.style.borderLeftStyle, "dashed", "a branch that did not reach the film is dashed");
  assert.match(text(renderedNodes(refused, (node) => node.type === "blockquote")[0]), /"sepia" is not a colour in the named vocabulary/, "the refusal, verbatim");
  assert.match(text(refused), /by position/);
  const repair = renderedNodes(card("stage:plan.shots:0:ppass-shots-2:c1"), (node) => node.props?.["data-repair"] !== undefined)[0];
  assert.match(text(repair), /\$\.shots\[0\]\.presence\.characterId "observer-id" → null/, "what the repair changed, path by path");
  assert.match(text(card("stage:look::ppass-look-failed:c0")), /stopped inside its reasoning/);
  assert.match(text(card("stage:look::ppass-look-failed")), /sha match/);
  assert.equal(card("stage:look::ppass-look:c0").props.style.borderLeftStyle, "solid", "the answer the look was kept from is solid");

  const canopy = renderedNodes(tree, (node) => node.type === "svg" && node.props["data-unmade-canopy"] !== undefined)[0];
  const strokes = renderedNodes(canopy, (node) => (node.type === "g" || node.type === "circle") && node.props["data-fate"] !== undefined);
  assert.equal(strokes.length, view.canopy.calls.length, "one stroke per call");
  const tags = (kind) => renderedNodes(tree, (node) => node.type === "opaque-component" && /provenance-tag:ProvenanceTag$/.test(node.props.component) && node.props.kind === kind);
  assert.equal(tags("depiction").length, 1, "the canopy is labelled a depiction");
  assert.ok(tags("room").length > 1 && tags("plan").length > 1, "every branch carries where it was read from");

  const siblings = renderedNodes(tree, (node) => node.type === "section" && node.props["data-unmade-siblings"] === "shot-1")[0];
  assert.match(text(siblings), /Shot 1 · The nave ?: its unmade siblings/);
  assert.match(text(siblings), /✓ sha match/);
  const sibling = renderedNodes(siblings, (node) => node.type === "li" && node.props["data-unmade-item"] === "stage:plan.shots:0:v1:slot:0")[0];
  assert.ok(sibling, "the replaced version's slot is a sibling");
  const siblingCards = renderedNodes(siblings, (node) => node.type === "li" && node.props["data-unmade-item"] !== undefined);
  assert.ok(siblingCards.length > 0 && siblingCards.every((cardNode) => renderedNodes(cardNode, (node) => node.props?.["data-badge"] === "link-position" && /by (slot number|section index)/.test(text(node))).length === 1), "every sibling says it hangs here by position");
  assert.equal(renderedNodes(siblings, (node) => node.props?.["data-badge"] === "link-sha").length, 1);
  const madeWords = renderedNodes(siblings, (node) => node.props?.["data-made-words"] !== undefined)[0];
  assert.ok(madeWords && renderedNodes(madeWords, (node) => node.props?.["data-badge"] === "link-sha").length === 1, "the sha match badge sits with the made words it is about");
  assert.match(text(siblings), /hangs here by position only/);
  assert.match(text(renderedNodes(tree, (node) => node.props?.["data-unmade-summary"] !== undefined)[0]), /1 planning record versions replaced, .* In the writers' room, apart from those: 1 treatment card replaced by a later pass's .* and 1 pass whose result the project does not hold/);
  assert.ok(renderedNodes(sibling, (node) => node.type === "span" && node.props["data-span-match"] === "exact").length > 0, "its words set against the made words, exact runs marked");

  const search = renderedNodes(tree, (node) => node.type === "input" && node.props.type === "search")[0];
  search.props.onChange({ target: { value: "sepia" } });
  tree = runtime.render(FilmUnmadePanel, props);
  const found = renderedNodes(tree, (node) => node.props?.["data-unmade-found"] !== undefined)[0];
  assert.match(text(found), /hold “sepia”/);
  assert.ok(renderedNodes(found, (node) => node.type === "li" && node.props["data-unmade-item"] === "stage:look::ppass-look:c1:pitch:C").length === 1, "the unmade pitch that names it");

  const read = renderedNodes(card("stage:look::ppass-look-failed:c0"), (node) => node.type === "button" && /Read its reasoning/.test(text(node)))[0];
  assert.ok(read, "a cut call offers its reasoning");
  await clickRendered(read);
  for (let round = 0; round < 3; round += 1) {
    runtime.render(FilmUnmadePanel, props);
    await runtime.flushEffects();
  }
  tree = runtime.render(FilmUnmadePanel, props);
  const callReads = requests.filter((request) => request.url.includes("?call="));
  assert.equal(callReads.length, 1, "exactly one read, for that call");
  assert.match(callReads[0].url, /part=reasoning$/);
  assert.match(text(renderedNodes(card("stage:look::ppass-look-failed:c0"), (node) => node.props?.["data-call-words"] === "reasoning")[0]), /Weighing the three worlds/);
  assert.match(text(card("stage:look::ppass-look-failed:c0")), /never part of any export/);

  const selfScrolling = renderedNodes(tree, (node) => words(node).some((word) => /(?:^|:)(?:max-h-|overflow-y-(?:auto|scroll)$|overflow-(?:auto|scroll)$)/.test(word)));
  assert.deepEqual(selfScrolling.map((node) => words(node).join(" ")), [], "nothing in the unmade has a max height or scrolls itself");
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"]);

  const close = renderedNodes(tree, (node) => node.type === "button" && text(node).trim() === "Close the unmade")[0];
  const before = requests.length;
  await clickRendered(close);
  assert.equal(closed, 1);
  assert.equal(requests.length, before, "Close sends nothing");
});

test("a record whose content no longer re-hashes to its sha is drawn broken: its badge and the shot's made link in the danger tone", async (t) => {
  const fixture = filmUnmadeFixture();
  const view = { ...composeFilmUnmade({ ...fixture, records: fixture.records.map((record) => (record.id === "shots-2" ? { ...record, contentShaNow: "0".repeat(64) } : record)) }), projectId: PROJECT };
  intercept([["/film/unmade", view]]);
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/film/film-unmade", "@/components/rnd/lab/viz/film/film-thread"] });
  t.after(() => runtime.dispose());
  const { FilmUnmadePanel } = await runtime.load("@/components/rnd/lab/viz/film/film-unmade");
  const props = { projectId: PROJECT, focusShotId: "shot-1", onClose: () => undefined };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(FilmUnmadePanel, props);
    await runtime.flushEffects();
  }
  const tree = runtime.render(FilmUnmadePanel, props);
  const stage = renderedNodes(tree, (node) => node.type === "li" && node.props["data-unmade-node"] === "stage:plan.shots:0")[0];
  const badge = renderedNodes(stage, (node) => node.props?.["data-badge"] === "link-sha")[0];
  assert.equal(badge.props["data-link-state"], "broken");
  assert.match(text(badge), /✕ sha differs/);
  assert.match(badge.props.style.color, /--color-danger/, "a broken sha is the danger tone");
  assert.doesNotMatch(badge.props.style.color, /--color-good/);
  const made = renderedNodes(renderedNodes(tree, (node) => node.props?.["data-made-words"] !== undefined)[0], (node) => node.props?.["data-badge"] === "link-sha")[0];
  assert.equal(made.props["data-link-state"], "broken", "the shot's made words come from that record: their link is broken too");
  assert.match(made.props.style.color, /--color-danger/);
  assert.match(text(made), /sha differs/);
});
