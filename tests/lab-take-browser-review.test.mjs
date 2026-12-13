/**
 * WHAT THE 2026-09-28 REVIEW OF THE TAKE BROWSER FOUND, EACH HELD THROUGH THE
 * REAL COMPONENTS (HTTP, the window, the history and the scroller stood in
 * for). Each has a break-test that turns it red, named with it:
 *
 *   1. A new search opens at the top of its results, its first tile the
 *      newest match; clearing it too.   Break: keep the held anchor across a
 *      change of search.
 *   2. Tag… on a selected take the page has not loaded keeps that take's own
 *      tags, and so does one tagged since in another tab: every selected
 *      take's tags are read fresh first.  Break: merge onto the row the page
 *      holds (`row?.tags ?? []`). 2c: a kept selection's rows are read, so the
 *      tray knows them.                 Break: never read them.
 *   3. A count change that lands while its day's page is in flight is read
 *      when that page lands: the second of two quick takes appears, the day
 *      re-read at once.                 Break: clear `dirty` on any landing.
 *   3b. A day whose rows disagree with a count the facets repeat is read
 *      again, once.                     Break: only re-read the facets.
 *   4. A search that finds nothing still polls for new takes (`since=0`),
 *      and shows the first match when it lands.
 *                                       Break: poll only with a head.
 *   5. In a picker, Escape that closes the suggestion list, or clears what was
 *      chosen, goes no further, so the dialog stays open; only an empty
 *      picker's Escape reaches the dialog.  Break: let either through.
 *   6. "Select day" selects the whole day, not the 120 loaded.
 *                                       Break: select the loaded rows.
 *   7. A take opened from outside the search says so, with ‹ › off and "Show
 *      it"; a take in the search on an unloaded day is found and brought into
 *      view.                            Break: step through a grid it is not in.
 *   8. The inspector asks for the player, its frames and the recipe only after
 *      the dwell (a poster at 640 before it), opens a clip on its resting cell
 *      (an i2v take's last frame), draws a still from the poster route, and
 *      its receipt link never prefetches.
 *                                       Break: mount the player at once.
 *   9. While the grid scrolls, tiles outside the view wait for their posters;
 *      the tiles in view ask at once.   Break: every mounted tile asks at once.
 *      9b: a wait only delays the first ask; it never aborts one.
 *                                       Break: ask only while not waiting.
 *  10. A search that finds nothing says which word emptied it and offers what
 *      would find takes, as buttons that set the search.
 *                                       Break: draw only "No take matches".
 *  11. A picker moves through time on a day rail; its "finished only" chip;
 *      Compare's opens on finished takes the first time (11b).
 *                                       Break: no rail; no default.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { makeRows, server, restoreStubs, runId, mountBrowser } = await import("./lab-take-fixtures.mjs");
afterEach(() => restoreStubs());

const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tiles = (tree) => renderedNodes(tree, (node) => node.props?.["data-take-tile"] !== undefined && node.props.role === "gridcell");
const searchInput = (tree) => renderedNodes(tree, (node) => node.type === "input" && node.props.role === "combobox")[0];
const tray = (tree) => renderedNodes(tree, (node) => node.props?.["data-take-tray"] !== undefined)[0];
const buttonNamed = (tree, name) => renderedNodes(tree, (node) => node.type === "button" && text(node) === name)[0];
const opaque = (tree, component) => renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === component);

function commitSearch(client, value) {
  searchInput(client.draw()).props.onChange({ target: { value, selectionStart: value.length } });
  searchInput(client.draw()).props.onKeyDown({ key: "Enter", preventDefault() {}, stopPropagation() {}, currentTarget: {} });
}

test("1. a new search opens at the top of its results, its first tile the newest match; clearing it goes to the top too", async () => {
  const rows = makeRows(600, { perDay: 60, running: false });
  const client = await mountBrowser({ handle: server(rows).handle });
  try {
    await client.scrollTo(5200);
    assert.ok(client.scroller.scrollTop > 5000, "scrolled into history");
    commitSearch(client, "mode:image");
    let tree = await client.settle(6);
    assert.equal(client.scroller.scrollTop, 0, "the new search opened at its top");
    const newestImage = rows.find((row) => row.mode === "image");
    assert.equal(tiles(tree)[0].props["data-take-tile"], newestImage.runId, "and its first tile is its newest match");
    await client.scrollTo(3100);
    commitSearch(client, "");
    tree = await client.settle(6);
    assert.equal(client.scroller.scrollTop, 0, "clearing the search goes to its top, not the old offset");
    assert.equal(tiles(tree)[0].props["data-take-tile"], rows[0].runId);
    /* Within ONE search, a relayout still holds the view (the anchor is for that). */
    await client.scrollTo(3100);
    client.props.onQueryChange("", false);
    tree = await client.settle(2);
    assert.ok(client.scroller.scrollTop > 3000, "a re-render of the same search does not jump");
  } finally {
    client.runtime.dispose();
  }
});

test("2. Tag… keeps the own tags of a selected take the page never loaded, and of one tagged since in another tab", async () => {
  const rows = makeRows(300);
  const imageTagged = rows.find((row) => row.mode === "image" && row.tags.includes("keeper"));
  const api = server(rows);
  /* A selection kept in this tab from an earlier visit; the browser mounts on a search that does not hold it. */
  const client = await mountBrowser({ handle: api.handle, props: { query: "mode:i2v" }, sessionSelection: [imageTagged.runId] });
  try {
    /* A take the page HAS loaded, tagged since in another tab: the page's copy says [] and the Lab says ["elsewhere"]. */
    const loaded = rows.find((row) => row.mode === "i2v" && row.tags.length === 0);
    let tree = client.draw();
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && node.props["aria-label"] === `Select ${loaded.runId.slice(0, 8)}`)[0]);
    tree = await client.settle(2);
    loaded.tags = ["elsewhere"];
    assert.match(text(tray(tree)), /^2 selected/);
    await clickRendered(buttonNamed(tree, "Tag…"));
    tree = await client.settle(1);
    const input = () => renderedNodes(client.draw(), (node) => node.type === "input" && node.props["aria-label"] === "Tag to add to every selected take")[0];
    input().props.onChange({ target: { value: "fog" } });
    await client.settle(1);
    input().props.onKeyDown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    await client.tick(30);
    tree = await client.settle();
    const patches = api.requests.filter((request) => request.method === "PATCH").map((request) => [request.url.split("/").at(-1), request.body]);
    assert.deepEqual(patches, [[imageTagged.runId, { tags: ["keeper", "fog"] }], [loaded.runId, { tags: ["elsewhere", "fog"] }]], "each take's own tags, read fresh, with the new one added");
    assert.deepEqual(imageTagged.tags, ["keeper", "fog"]);
    assert.ok(api.requests.some((request) => request.method === "GET" && request.url.startsWith("/api/lab/runs?ids=") && request.url.includes(imageTagged.runId) && request.url.includes(loaded.runId)), "the selection was read before the batch");
  } finally {
    client.runtime.dispose();
  }
});

test("2b. a selected take that is gone stops Tag… in words, and nothing is written to it or after it", async () => {
  const rows = makeRows(60, { running: false });
  const api = server(rows);
  const gone = runId(4_000_000);
  const client = await mountBrowser({ handle: api.handle, sessionSelection: [gone, rows[1].runId] });
  try {
    let tree = client.draw();
    await clickRendered(buttonNamed(tree, "Tag…"));
    await client.settle(1);
    const input = () => renderedNodes(client.draw(), (node) => node.type === "input" && node.props["aria-label"] === "Tag to add to every selected take")[0];
    input().props.onChange({ target: { value: "fog" } });
    await client.settle(1);
    input().props.onKeyDown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    await client.tick(30);
    tree = await client.settle();
    assert.equal(api.requests.filter((request) => request.method === "PATCH").length, 0);
    assert.match(text(tray(tree)), new RegExp(`${gone.slice(0, 8)}: this take is no longer in the Lab; nothing was written to it or after it\\.`));
  } finally {
    client.runtime.dispose();
  }
});

test("2c. a selection kept from an earlier visit is read, so the tray knows its takes (Ladder, the hidden count)", async () => {
  const rows = makeRows(120, { running: false });
  const image = rows.find((row) => row.mode === "image");
  const api = server(rows);
  const client = await mountBrowser({ handle: api.handle, props: { query: "mode:i2v" }, sessionSelection: [image.runId] });
  try {
    const tree = await client.settle(4);
    const words = text(tray(tree));
    assert.doesNotMatch(words, /not read yet/, "its row was read");
    assert.match(words, /1 hidden by the search/, "and it is counted as hidden by this search");
    const ladder = buttonNamed(tray(tree), "Ladder");
    assert.equal(ladder.props.disabled, false, `Ladder knows it is a finished take (${ladder.props.title})`);
    assert.ok(api.requests.some((request) => request.url === `/api/lab/runs?ids=${image.runId}&fields=tile`));
  } finally {
    client.runtime.dispose();
  }
});

test("3. a count that moves while its day's page is in flight is read when that page lands: the second quick take appears", async () => {
  const rows = makeRows(120, { running: false });
  const api = server(rows);
  let hold = false;
  const held = [];
  const handle = async (url, init) => {
    const answer = await api.handle(url, init);
    if (hold && String(url).includes("from=")) return new Promise((resolve) => held.push(() => resolve(answer)));
    return answer;
  };
  const client = await mountBrowser({ handle });
  try {
    const newTake = (n, minutesAhead) => {
      const createdAt = new Date(Date.parse("2026-09-27T12:00:00.000Z") + minutesAhead * 60_000).toISOString();
      return { ...rows[0], runId: runId(2_000_000 + n), seed: 9000 + n, createdAt, startedAt: createdAt, finishedAt: createdAt, settledAt: createdAt, tags: [], promptPreview: `new take ${n}` };
    };
    const sinceTick = () => { for (const timer of client.env.timers.filter((entry) => !entry.cleared && (entry.ms === 10_000 || entry.ms === 5_000))) timer.fn(); };
    const first = newTake(1, 1);
    const second = newTake(2, 2);
    hold = true;
    rows.unshift(first);
    api.state.since = [first];
    sinceTick();
    await client.settle(3);
    assert.equal(held.length, 1, "today's fresh page is in flight");
    rows.unshift(second);
    api.state.since = [second];
    sinceTick();
    await client.settle(3);
    hold = false;
    const before = api.requests.length;
    for (const release of held.splice(0)) release();
    await client.tick(4);
    const next = api.requests.slice(before).find((request) => request.url.includes("from=") || request.url.includes("/facets"));
    assert.ok(next && next.url.includes("from="), `the day is read again as soon as the stale page lands, before any other read (${next?.url})`);
    const tree = await client.settle(8);
    const shown = tiles(tree).map((node) => node.props["data-take-tile"]);
    assert.ok(shown.includes(first.runId), "the first new take is in the grid");
    assert.ok(shown.includes(second.runId), "and so is the second, whose count moved while the first page was out");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-skeleton"] !== undefined).length, 0, "no slot is left a skeleton");
  } finally {
    client.runtime.dispose();
  }
});

test("3b. a day whose rows disagree with a count the facets repeat is read again, once for that count", async () => {
  const rows = makeRows(120, { running: false });
  const api = server(rows);
  /* One page read raced a take's commit and came back without it; every read after that is whole. */
  let stale = null;
  const handle = async (url, init) => {
    const answer = await api.handle(url, init);
    if (stale && String(url).includes("from=")) {
      const body = await answer.json();
      const trimmed = { ...body, runs: body.runs.filter((row) => row.runId !== stale) };
      stale = null;
      return Response.json(trimmed);
    }
    return answer;
  };
  const client = await mountBrowser({ handle });
  try {
    const landed = { ...rows[0], runId: runId(2_500_000), createdAt: "2026-09-27T12:30:00.000Z", promptPreview: "late take" };
    rows.unshift(landed);
    api.state.since = [landed];
    stale = landed.runId;
    for (const timer of client.env.timers.filter((entry) => !entry.cleared && entry.ms === 10_000)) timer.fn();
    const tree = await client.settle(10);
    assert.ok(tiles(tree).some((node) => node.props["data-take-tile"] === landed.runId), "the take is drawn in its day");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-skeleton"] !== undefined).length, 0, "no slot is left a skeleton");
    const dayReads = api.requests.filter((request) => request.url.includes("from=")).length;
    await client.settle(6);
    assert.equal(api.requests.filter((request) => request.url.includes("from=")).length, dayReads, "and nothing reads it again after that");
  } finally {
    client.runtime.dispose();
  }
});

test("4. a search that finds nothing still polls for new takes (since=0), and shows the first match when it lands", async () => {
  const rows = makeRows(60, { running: false });
  const api = server(rows);
  /* As the real facets route answers: no match, no head. */
  const handle = async (url, init) => {
    const response = await api.handle(url, init);
    if (!String(url).includes("/facets")) return response;
    const body = await response.json();
    return Response.json(body.total === 0 ? { ...body, head: null } : body);
  };
  const client = await mountBrowser({ handle, props: { query: "platform" } });
  try {
    const polls = () => client.env.timers.filter((entry) => !entry.cleared && (entry.ms === 10_000 || entry.ms === 5_000));
    assert.equal(polls().length, 1, "an empty search keeps one poll for new takes");
    const landed = { ...rows[0], runId: runId(3_000_000), createdAt: "2026-09-27T23:00:00.000Z", promptPreview: "a flooded platform" };
    rows.unshift(landed);
    api.state.since = [landed];
    polls()[0].fn();
    await client.tick(20);
    const tree = await client.settle(6);
    const sinceReads = api.requests.filter((request) => request.url.includes("since="));
    assert.equal(new URL(sinceReads.at(-1).url, "http://x").searchParams.get("since"), "0", "polled from the beginning, under its own query");
    assert.deepEqual(tiles(tree).map((node) => node.props["data-take-tile"]), [landed.runId], "the first match is shown when it lands");
  } finally {
    client.runtime.dispose();
  }
});

test("5. in a picker, Escape that closes the list or clears a choice goes no further; only an empty picker's reaches the dialog", async () => {
  const rows = makeRows(120, { running: false });
  const client = await mountBrowser({ handle: server(rows).handle, props: { variant: "picker", syncUrl: false, max: 4 } });
  try {
    /* React runs the box's handler, then the picker's (unless stopped); the dialog listens on the window, after both. */
    const escape = () => {
      const tree = client.draw();
      const event = { key: "Escape", target: { tagName: "INPUT" }, stopped: false, prevented: false, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, currentTarget: { blur() {} } };
      event.stopPropagation = () => { event.stopped = true; };
      event.preventDefault = () => { event.prevented = true; };
      searchInput(tree).props.onKeyDown(event);
      if (!event.stopped) renderedNodes(tree, (node) => node.props?.["data-take-browser"] === "picker")[0].props.onKeyDown(event);
      return { reachesDialog: !event.stopped };
    };
    searchInput(client.draw()).props.onMouseDown();
    await client.settle(2);
    assert.equal(renderedNodes(client.draw(), (node) => node.props?.role === "listbox").length, 1, "the suggestions are open");
    assert.equal(escape().reachesDialog, false, "closing the list does not close the picker");
    await client.settle(2);
    assert.equal(renderedNodes(client.draw(), (node) => node.props?.role === "listbox").length, 0, "the list closed");
    for (const node of renderedNodes(client.draw(), (candidate) => candidate.type === "button" && /^Select /.test(candidate.props["aria-label"] ?? "")).slice(0, 3)) {
      await clickRendered(node);
      await client.settle(1);
    }
    assert.match(text(client.draw()), /3 of 4 chosen/);
    assert.equal(escape().reachesDialog, false, "with takes chosen, Escape clears them and the picker stays");
    await client.settle(2);
    assert.match(text(client.draw()), /0 of 4 chosen/);
    assert.equal(escape().reachesDialog, true, "an empty picker's Escape closes it");
  } finally {
    client.runtime.dispose();
  }
});

test("6. select day selects the whole day, reading its pages first, not the 120 loaded", async () => {
  const rows = makeRows(246, { perDay: 246, running: false });
  const client = await mountBrowser({ handle: server(rows).handle });
  try {
    const header = () => renderedNodes(client.draw(), (node) => node.type === "button" && /select day/.test(text(node)))[0];
    await clickRendered(header());
    const tree = await client.settle(10);
    assert.match(text(tray(tree)), /^246 selected/, "every take of the day");
    assert.match(text(renderedNodes(tree, (node) => node.type === "button" && /select day/.test(text(node)))[0]), /unselect day/);
  } finally {
    client.runtime.dispose();
  }
});

test("7. a take opened from outside the search says so and offers to show it; one on an unloaded day is found and brought into view", async () => {
  const rows = makeRows(400, { perDay: 50, running: false });
  const api = server(rows);
  const i2v = rows.find((row) => row.mode === "i2v");
  const client = await mountBrowser({ handle: api.handle, props: { query: "mode:image", openTake: i2v.runId } });
  try {
    let tree = await client.settle(4);
    const inspector = () => renderedNodes(client.draw(), (node) => node.props?.["data-take-inspector"] !== undefined)[0];
    assert.equal(inspector().props["data-take-inspector"], i2v.runId);
    assert.match(text(inspector()), /Not in this search/);
    const step = (label) => renderedNodes(inspector(), (node) => node.type === "button" && node.props["aria-label"] === label)[0];
    assert.equal(step("Next take").props.disabled, true, "‹ › are off, and say why");
    assert.match(step("Next take").props.title, /not in the search/);
    await clickRendered(buttonNamed(inspector(), "Show it"));
    tree = await client.settle(6);
    assert.deepEqual(client.events.query.at(-1), ["", true], "Show it clears the search");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-not-in-search"] !== undefined).length, 0);
    assert.equal(step("Next take").props.disabled, false, "and the take steps through the grid");
    client.runtime.dispose();

    /* In the search, on a day far down: its day is read until it is found, and the view goes to it. */
    const deep = rows[377];
    const again = await mountBrowser({ handle: server(rows).handle, props: { openTake: deep.runId } });
    try {
      await again.settle(10);
      assert.ok(again.scroller.scrollTop > 10_000, `the view went down to it (${again.scroller.scrollTop})`);
      assert.ok(tiles(again.draw()).some((node) => node.props["data-take-tile"] === deep.runId), "its tile is drawn");
      const inspectorAgain = renderedNodes(again.draw(), (node) => node.props?.["data-take-inspector"] === deep.runId)[0];
      assert.equal(renderedNodes(inspectorAgain, (node) => node.type === "button" && node.props["aria-label"] === "Next take")[0].props.disabled, false);
    } finally {
      again.runtime.dispose();
    }
  } finally {
    client.runtime.dispose();
  }
});

test("8. the inspector asks for the player, its frames and the recipe only after the dwell, and opens an i2v take on its last frame", async () => {
  const rows = makeRows(60, { running: false });
  const api = server(rows);
  const clip = rows.find((row) => row.mode === "i2v");
  const still = rows.find((row) => row.mode === "image");
  const posters = [];
  const handle = (url, init) => {
    if (url.includes("/poster?")) {
      posters.push(url);
      return new Response(new Blob(["WEBP"]), { status: 200, headers: { "x-lab-poster-cells": url.includes(still.runId) ? "1" : "9" } });
    }
    return api.handle(url, init);
  };
  const client = await mountBrowser({ handle, props: { openTake: clip.runId }, modules: ["@/components/rnd/lab/take-browser/use-lab-poster", "@/components/rnd/lab/take-browser/take-poster"] });
  try {
    let tree = client.draw();
    const inside = (component) => opaque(renderedNodes(client.draw(), (node) => node.props?.["data-take-inspector"] !== undefined)[0], component);
    assert.equal(inside("@/components/rnd/lab/take-frames:LabTakeFrames").length, 0, "no player before the dwell");
    assert.equal(inside("@/components/rnd/lab/recipe-card:LabRecipeCard").length, 0, "no recipe read before the dwell");
    assert.equal(renderedNodes(client.draw(), (node) => node.props?.["data-take-inspector-poster"] !== undefined).length, 1, "the take's poster stands in");
    const receipt = renderedNodes(client.draw(), (node) => node.type === "a" && text(node) === "Receipt ↗")[0];
    assert.equal(receipt.props.prefetch, false, "the receipt link never prefetches");
    await wait(360);
    tree = await client.settle(3);
    const [frames] = inside("@/components/rnd/lab/take-frames:LabTakeFrames");
    assert.ok(frames, "the player arrives after the dwell");
    assert.equal(frames.props.startCell, 8, "an i2v take opens on its last frame, as its tile rests");
    assert.equal(inside("@/components/rnd/lab/recipe-card:LabRecipeCard").length, 1);

    /* A still: drawn from the poster route (disk), never /api/comfy/view (ComfyUI). */
    client.props.openTake = still.runId;
    tree = await client.settle(4);
    await wait(360);
    tree = await client.settle(4);
    const picture = renderedNodes(tree, (node) => node.type === "img" && node.props["data-take-inspector-still"] !== undefined)[0];
    assert.ok(picture, "the still is drawn");
    assert.match(picture.props.src, /^blob:/);
    assert.ok(posters.some((url) => url === `/api/lab/runs/${still.runId}/poster?w=1280`), "at 1280 from the poster route, after the dwell");
    assert.equal(api.requests.filter((request) => request.url.startsWith("/api/comfy/view")).length, 0, "nothing asked ComfyUI for it");

    /*
     * THE PICTURE OPENS QUICK LOOK, NOT A NEW TAB (owner 2026-11-12: "it opens the image in a new tab and thats bad"), and
     * Quick look wears the Canvas picture overlay: the take with what it is beside it, and where it sits in the grid.
     * Break-tested 2026-11-12, seen red, reverted: the picture wrapped in its old target=_blank link again (red).
     */
    const look = renderedNodes(tree, (node) => node.type === "button" && node.props["data-take-inspector-look"] !== undefined)[0];
    assert.ok(look && renderedNodes(look, (node) => node.props?.["data-take-inspector-still"] !== undefined).length === 1, "the picture is a press");
    assert.equal(renderedNodes(tree, (node) => node.type === "a" && node.props.target === "_blank" && renderedNodes(node, (inner) => inner.props?.["data-take-inspector-still"] !== undefined).length > 0).length, 0, "no link takes it to a new tab");
    await clickRendered(look);
    tree = await client.settle(3);
    const quick = renderedNodes(tree, (node) => node.props?.["data-take-quick-look"] === still.runId)[0];
    assert.ok(quick, "Quick look opens on that take");
    assert.match(text(quick), /Seed \(asked\) \d+/);
    assert.match(text(quick), /Open in the inspector \(Enter\)/);
    assert.match(text(quick), /\d+ \/ 60 · ← →/, "where it sits among the grid's takes");
  } finally {
    client.runtime.dispose();
  }
});

test("9. while the grid scrolls, tiles outside the view wait for their posters; those in view ask at once", async () => {
  const rows = makeRows(600, { perDay: 60, running: false });
  const client = await mountBrowser({ handle: server(rows).handle });
  try {
    const posterWaits = (tree) => {
      const inView = [];
      const outside = [];
      for (const tile of tiles(tree)) {
        const [poster] = opaque(tile, "@/components/rnd/lab/take-browser/take-poster:LabTakePoster");
        if (!poster) continue;
        (poster.props.wait ? outside : inView).push(tile.props["data-take-tile"]);
      }
      return { inView, outside };
    };
    let tree = await client.scrollTo(4000);
    const moving = posterWaits(tree);
    assert.ok(moving.inView.length >= 12, `the tiles in view ask (${moving.inView.length})`);
    assert.ok(moving.outside.length >= 6, `the rows mounted either side wait (${moving.outside.length})`);
    await wait(300);
    tree = await client.settle(2);
    assert.equal(posterWaits(tree).outside.length, 0, "once the scroll rests, every mounted tile asks");
  } finally {
    client.runtime.dispose();
  }
});

test("10. a search that finds nothing says which word emptied it, and offers what would find takes as buttons", async () => {
  const rows = makeRows(60, { running: false });
  const api = server(rows);
  const handle = async (url, init) => {
    const response = await api.handle(url, init);
    if (!String(url).includes("/facets")) return response;
    const body = await response.json();
    return Response.json(body.total === 0 ? { ...body, head: null, zero: { absent: [{ text: "week", start: 17, end: 21 }], hints: [{ kind: "without", label: "without “week”", q: "seam", count: 60 }] } } : body);
  };
  const client = await mountBrowser({ handle, props: { query: "seam last-ish week" } });
  try {
    let tree = client.draw();
    const [zero] = renderedNodes(tree, (node) => node.props?.["data-take-zero"] !== undefined);
    assert.ok(zero, "the zero result is drawn");
    /* (The harness joins sibling text with a space; the page does not.) */
    assert.match(text(zero), /No take matches this search\. No take has “week” ?\./);
    await clickRendered(buttonNamed(zero, "without “week” 60"));
    tree = await client.settle(4);
    assert.deepEqual(client.events.query.at(-1), ["seam", true], "the hint sets the search");
    assert.ok(tiles(tree).length > 0);
  } finally {
    client.runtime.dispose();
  }
});

test("11. a picker moves through time on its day rail, and its \"finished only\" chip lets queued and running takes in", async () => {
  const rows = makeRows(300, { perDay: 30 });
  const api = server(rows);
  const client = await mountBrowser({ handle: api.handle, props: { variant: "picker", syncUrl: false, max: 1, query: "is:succeeded" } });
  try {
    let tree = client.draw();
    const [rail] = renderedNodes(tree, (node) => node.props?.role === "slider" && node.props["aria-label"] === "Days");
    assert.ok(rail, "the picker has the day rail");
    assert.equal(rail.props["aria-valuemax"], 10, "a tick for each of the ten days");
    rail.props.onKeyDown({ key: "End", preventDefault() {}, stopPropagation() {} });
    tree = await client.settle(4);
    assert.ok(client.scroller.scrollTop > 5000, `End on the rail went to the oldest day (${client.scroller.scrollTop})`);
    assert.ok(tiles(tree).some((node) => node.props["data-take-tile"] === rows.at(-1).runId), "its takes are drawn");
    const chip = () => renderedNodes(client.draw(), (node) => node.type === "button" && text(node) === "finished only")[0];
    assert.equal(chip().props["aria-pressed"], true, "the search is finished takes only");
    assert.equal(api.requests.filter((request) => request.url.includes("/facets")).every((request) => new URL(request.url, "http://x").searchParams.get("q") === "is:succeeded"), true);
    await clickRendered(chip());
    tree = await client.settle(6);
    assert.equal(chip().props["aria-pressed"], false);
    assert.equal(new URL(api.requests.filter((request) => request.url.includes("/facets")).at(-1).url, "http://x").searchParams.get("q"), null, "the chip took is:succeeded out of the search");
    assert.ok(tiles(tree).some((node) => node.props["data-take-tile"] === rows[7].runId), "and the running take is in");
  } finally {
    client.runtime.dispose();
  }
});

test("11b. Compare's picker opens on finished takes the first time, and on the last search after that; a locked picker has no chip", async () => {
  const { componentRuntime } = await import("./component-runtime.mjs");
  const { environment, BROWSER_MODULES } = await import("./lab-take-fixtures.mjs");
  const rows = makeRows(60);
  environment(server(rows).handle);
  const modules = ["@/components/rnd/lab/take-browser/take-picker", ...BROWSER_MODULES];
  const openPicker = async (props) => {
    const runtime = await componentRuntime({ mountEffects: true, clientModules: modules });
    const { LabTakePicker } = await runtime.load("@/components/rnd/lab/take-browser/take-picker");
    const draw = () => runtime.render(LabTakePicker, { open: true, title: "Choose", onPick() {}, onClose() {}, ...props });
    for (let round = 0; round < 3; round += 1) { draw(); await runtime.flushEffects(); }
    return { runtime, draw };
  };
  const compare = await openPicker({ pickerId: "compare", defaultQuery: "is:succeeded" });
  assert.equal(searchInput(compare.draw()).props.value, "is:succeeded", "nothing remembered: the caller's default");
  assert.equal(buttonNamed(compare.draw(), "finished only").props["aria-pressed"], true);
  searchInput(compare.draw()).props.onChange({ target: { value: "fog mode:i2v", selectionStart: 12 } });
  searchInput(compare.draw()).props.onKeyDown({ key: "Enter", preventDefault() {}, stopPropagation() {}, currentTarget: {} });
  await compare.runtime.flushEffects();
  compare.runtime.dispose();
  const reopened = await openPicker({ pickerId: "compare", defaultQuery: "is:succeeded" });
  assert.equal(searchInput(reopened.draw()).props.value, "fog mode:i2v", "then the last search used in it");
  reopened.runtime.dispose();
  const well = await openPicker({ pickerId: "well", lock: "mode:image is:succeeded is:image" });
  assert.equal(buttonNamed(well.draw(), "finished only"), undefined, "a lock that says finished leaves the chip out");
  well.runtime.dispose();
});

test("9b. a poster's wait only delays its first ask: a scroll that starts again never aborts a poster already asked for", async () => {
  const { componentRuntime } = await import("./component-runtime.mjs");
  const { environment } = await import("./lab-take-fixtures.mjs");
  const asked = [];
  const aborted = [];
  let release = null;
  environment(() => { throw new Error("unexpected"); });
  globalThis.fetch = (url, init = {}) => {
    asked.push(String(url));
    init.signal?.addEventListener("abort", () => aborted.push(String(url)));
    return new Promise((resolve) => { release = () => resolve(new Response(new Blob(["WEBP"]), { status: 200, headers: { "x-lab-poster-cells": "9" } })); });
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/take-browser/take-poster", "@/components/rnd/lab/take-browser/use-lab-poster"] });
  try {
    const { LabTakePoster } = await runtime.load("@/components/rnd/lab/take-browser/take-poster");
    const take = runId(5_000_001);
    const draw = async (wait) => { runtime.render(LabTakePoster, { runId: take, mode: "i2v", alt: "", wait }); await runtime.flushEffects(); return runtime.render(LabTakePoster, { runId: take, mode: "i2v", alt: "", wait }); };
    let tree = await draw(true);
    assert.equal(asked.length, 0, "a waiting tile asks for nothing");
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-poster"] === "waiting").length, 1, "and is drawn as waiting (the drawing pulse)");
    await draw(false);
    assert.deepEqual(asked, [`/api/lab/runs/${take}/poster?w=320`], "the scroll rested: it asks");
    await draw(true);
    await draw(true);
    assert.deepEqual(aborted, [], "the scroll starting again does not abort it");
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    tree = await draw(true);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-poster"] === "sprite").length, 1, "and its answer is drawn");
    assert.equal(asked.length, 1);
  } finally {
    runtime.dispose();
  }
});
