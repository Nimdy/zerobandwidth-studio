/**
 * THE RUNS BROWSER, DRIVEN THROUGH ITS REAL COMPONENTS (HTTP, the window, the
 * history and the scroller stood in for).
 *
 * Owner, 2026-09-28: "there is no pagination on any of the R&D pages that need
 * it and search filter type of ui for the past renders/takes". What is held,
 * each with the break-test that turns it red:
 *
 *   1. 5,000 takes, scrolled end to end: never a <video> in the grid.
 *                                        Break: the old card's media in the tile.
 *   2. Only the rows in view (and a little either side) are mounted.
 *   3. `s` stars the focused take (PATCH {starred:true}); typed in the search
 *      box it sends nothing.
 *   4. Tag… on a selection is one PATCH per take with its tags merged, and the
 *      first refusal stops it, shown word for word with its Run.
 *   5. Compare with five selected is off, and says why.
 *   6. The selection survives a new search.
 *   7. Typing replaces the address (after the debounce), Enter pushes it, and
 *      Back (popstate) brings the search back.
 *   7b. Focus alone opens no suggestion list, so a picker opens on its takes;
 *      a click into the box or ↓ opens it.
 *                                        Break: open the list on focus.
 *   8. A facet click edits the search text.
 *   9. Scrolled away, new takes wait behind a pill; the pill takes the view to
 *      the top and merges them there.
 *  10. The inspector reads a take's detail only after the 300 ms dwell, and
 *      with a take open the arrows carry it (the address replaced, not
 *      pushed).                         Break: move focus without following.
 *  11. Migrated from the old Runs tab's tests: takes only by default, the note
 *      and tags PATCH bodies, and a take far past the first page is reachable.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const { parseRunsLink } = await import("@/lib/lab/lab-take-url");

const MODULES = [
  "@/components/rnd/lab/take-browser/take-browser",
  "@/components/rnd/lab/take-browser/take-grid",
  "@/components/rnd/lab/take-browser/take-tile",
  "@/components/rnd/lab/take-browser/take-list-row",
  "@/components/rnd/lab/take-browser/take-search",
  "@/components/rnd/lab/take-browser/take-facets",
  "@/components/rnd/lab/take-browser/take-day-rail",
  "@/components/rnd/lab/take-browser/take-tray",
  "@/components/rnd/lab/take-browser/take-inspector",
  "@/components/rnd/lab/take-browser/take-quick-look",
  "@/components/rnd/lab/take-browser/take-key-sheet",
];
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const text = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const tick = async (n = 8) => { for (let at = 0; at < n; at += 1) await new Promise((resolve) => setImmediate(resolve)); };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const { makeRows, server, environment, restoreStubs, runId } = await import("./lab-take-fixtures.mjs");
afterEach(() => restoreStubs());

async function mount({ rows = makeRows(300), query = "", take = null, stageFit = true, options = {} } = {}) {
  const api = server(rows, options);
  const env = environment(api.handle, { stageFit });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: MODULES });
  const { LabTakeBrowser } = await runtime.load("@/components/rnd/lab/take-browser/take-browser");
  const events = { query: [], take: [], compare: [], ladder: [] };
  const props = {
    variant: "library", syncUrl: true, query, openTake: take,
    onQueryChange: (q, commit) => events.query.push([q, commit]),
    onOpenTake: (id, commit) => events.take.push([id, commit]),
    onCompareMany: (ids) => events.compare.push(ids),
    onLadderMany: (ids) => events.ladder.push(ids),
    onUseAsInput() {},
  };
  const scroller = { scrollTop: 0, clientHeight: 700, clientWidth: 1472, listeners: [], addEventListener(type, fn) { this.listeners.push(fn); }, removeEventListener() {} };
  const grid = { clientWidth: 1472, getBoundingClientRect: () => ({ top: 160 - scroller.scrollTop }) };
  const stage = { getBoundingClientRect: () => ({ top: 156 }), parentElement: null, previousElementSibling: null };
  const root = { contains: () => true, querySelector: () => null };
  const draw = () => runtime.render(LabTakeBrowser, props);
  const attach = (tree) => {
    for (const node of renderedNodes(tree, (candidate) => candidate.props?.ref && typeof candidate.props.ref === "object")) {
      if (node.props["data-take-browser"]) node.props.ref.current = root;
      else if (node.props["data-take-stage"] !== undefined) node.props.ref.current = stage;
      else if (/overflow-y-auto/.test(node.props.className ?? "") && /flex-1/.test(node.props.className ?? "")) node.props.ref.current = scroller;
      else if (node.props.onPointerMove && /relative min-w-0/.test(node.props.className ?? "")) node.props.ref.current = grid;
    }
  };
  const settle = async (rounds = 4) => {
    for (let round = 0; round < rounds; round += 1) {
      attach(draw());
      await runtime.flushEffects();
      await tick();
    }
    return draw();
  };
  const scrollTo = async (top) => {
    scroller.scrollTop = top;
    for (const fn of scroller.listeners) fn();
    return settle();
  };
  const tree = await settle(6);
  return { runtime, draw, settle, scrollTo, tree, api, env, events, scroller, props };
}

const tiles = (tree) => renderedNodes(tree, (node) => node.props?.["data-take-tile"] !== undefined && node.props.role === "gridcell");
const cells = (tree) => renderedNodes(tree, (node) => node.props?.role === "gridcell");
const button = (tree, predicate, what) => {
  const found = renderedNodes(tree, (node) => node.type === "button" && predicate(node));
  assert.ok(found.length >= 1, `no button: ${what}`);
  return found[0];
};
const searchInput = (tree) => renderedNodes(tree, (node) => node.type === "input" && node.props.role === "combobox")[0];

test("1–2. across 5,000 takes, end to end, no tile holds a <video>, and only the rows in view are mounted", async () => {
  const client = await mount({ rows: makeRows(5000) });
  try {
    let tree = client.tree;
    const layoutTotal = renderedNodes(tree, (node) => node.props?.role === "grid")[0].props.style.height;
    assert.ok(layoutTotal > 100_000, `the grid is as tall as every take (${layoutTotal} px)`);
    let seenTiles = 0;
    let most = 0;
    for (let top = 0; top < layoutTotal; top += Math.floor(layoutTotal / 25)) {
      tree = await client.scrollTo(top);
      assert.equal(renderedNodes(tree, (node) => node.type === "video").length, 0, `no <video> at ${top}px`);
      const mounted = cells(tree).length;
      most = Math.max(most, mounted);
      seenTiles += tiles(tree).length;
      assert.ok(mounted <= 6 * (Math.ceil(700 / 150) + 5), `${mounted} cells mounted at ${top}px`);
    }
    assert.ok(seenTiles > 200, `tiles were drawn along the way (${seenTiles})`);
    assert.ok(most <= 80, `at most 80 tiles mounted (${most})`);
    const posters = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/take-browser/take-poster:LabTakePoster");
    assert.ok(posters.length > 0, "a finished take is its poster");
  } finally {
    client.runtime.dispose();
  }
});

test("3. s stars the focused take; typed in the search box it sends nothing", async () => {
  const client = await mount();
  try {
    client.env.key("s", { target: { tagName: "INPUT" } });
    await client.settle();
    assert.equal(client.api.requests.filter((request) => request.method === "PATCH").length, 0, "the search box owns s");
    client.env.key("ArrowRight");
    await client.settle();
    client.env.key("s");
    await client.settle();
    const patches = client.api.requests.filter((request) => request.method === "PATCH");
    assert.equal(patches.length, 1);
    assert.deepEqual(patches[0].body, { starred: true });
    assert.equal(patches[0].url, `/api/lab/runs/${runId(1_000_000)}`, "the focused take, the newest");
  } finally {
    client.runtime.dispose();
  }
});

async function selectTiles(client, count) {
  let tree = client.draw();
  const boxes = renderedNodes(tree, (node) => node.type === "button" && /^Select /.test(node.props["aria-label"] ?? ""));
  for (const box of boxes.slice(0, count)) {
    await clickRendered(box);
    tree = await client.settle(1);
  }
  return client.settle();
}

test("4. Tag… on a selection is one PATCH per take with its tags merged; the first refusal stops it, word for word", async () => {
  /* `done` counts this PATCH too: the second one is refused. */
  const client = await mount({ options: { refusePatch: (_row, done) => done === 2 } });
  try {
    let tree = await selectTiles(client, 3);
    assert.match(text(renderedNodes(tree, (node) => node.props?.["data-take-tray"] !== undefined)[0]), /^3 selected/);
    await clickRendered(button(tree, (node) => text(node) === "Tag…", "Tag…"));
    tree = await client.settle(1);
    const input = renderedNodes(tree, (node) => node.type === "input" && node.props["aria-label"] === "Tag to add to every selected take")[0];
    input.props.onChange({ target: { value: "fog" } });
    tree = await client.settle(1);
    renderedNodes(tree, (node) => node.type === "input" && node.props["aria-label"] === "Tag to add to every selected take")[0].props.onKeyDown({ key: "Enter", preventDefault() {}, stopPropagation() {} });
    await tick(20);
    tree = await client.settle();
    const patches = client.api.requests.filter((request) => request.method === "PATCH");
    assert.equal(patches.length, 2, "the second was refused and the third never sent");
    assert.deepEqual(patches[0].body, { tags: ["keeper", "fog"] }, "the first take's own tag kept, the new one added");
    assert.deepEqual(patches[1].body, { tags: ["fog"] });
    const tray = text(renderedNodes(tree, (node) => node.props?.["data-take-tray"] !== undefined)[0]);
    assert.match(tray, /1 \/ 3/);
    assert.match(tray, new RegExp(`${runId(999_999).slice(0, 8)}: tags must be up to 12 words of up to 40 characters\\.`), "the refusal, verbatim, with its Run");
  } finally {
    client.runtime.dispose();
  }
});

test("5–6. Compare with five selected is off and says why; ★ Star writes each; the selection survives a new search", async () => {
  const client = await mount();
  try {
    let tree = await selectTiles(client, 5);
    const compare = button(tree, (node) => text(node) === "Compare", "Compare");
    assert.equal(compare.props.disabled, true);
    assert.equal(compare.props.title, "Compare shows at most 4 takes; 5 are selected.");
    assert.match(text(renderedNodes(tree, (node) => node.props?.["data-take-tray"] !== undefined)[0]), /Compare shows at most 4 takes; 5 are selected\./);
    await clickRendered(button(tree, (node) => text(node) === "★ Star", "★ Star"));
    await tick(20);
    tree = await client.settle();
    const stars = client.api.requests.filter((request) => request.method === "PATCH");
    assert.equal(stars.length, 5, "one PATCH per selected take, in order");
    assert.ok(stars.every((request) => JSON.stringify(request.body) === JSON.stringify({ starred: true })));
    assert.ok(button(tree, (node) => text(node) === "☆ Unstar", "☆ Unstar"), "then the tray offers Unstar");
    searchInput(tree).props.onKeyDown({ key: "Enter", preventDefault() {}, currentTarget: {} });
    searchInput(client.draw()).props.onChange({ target: { value: "mode:image", selectionStart: 10 } });
    searchInput(client.draw()).props.onKeyDown({ key: "Enter", preventDefault() {}, currentTarget: {} });
    tree = await client.settle();
    assert.match(text(renderedNodes(tree, (node) => node.props?.["data-take-tray"] !== undefined)[0]), /^5 selected/, "a new search keeps what was chosen");
    await selectTiles(client, 0);
    const four = renderedNodes(client.draw(), (node) => node.type === "button" && /^Unselect /.test(node.props["aria-label"] ?? ""));
    assert.ok(four.length >= 1, "the chosen takes the new search still shows stay marked");
  } finally {
    client.runtime.dispose();
  }
});

test("7. typing replaces the address after the debounce, Enter pushes it, and Back brings the search back", async () => {
  const client = await mount();
  try {
    searchInput(client.draw()).props.onChange({ target: { value: "seam", selectionStart: 4 } });
    await client.settle(1);
    assert.equal(client.env.history.length, 0, "nothing is written while typing");
    await wait(320);
    await client.settle(1);
    assert.deepEqual(client.env.history, [["replace", "/rnd?tab=runs&q=seam"]]);
    searchInput(client.draw()).props.onChange({ target: { value: "seam fog", selectionStart: 8 } });
    searchInput(client.draw()).props.onKeyDown({ key: "Enter", preventDefault() {}, currentTarget: {} });
    await client.settle(1);
    assert.deepEqual(client.env.history.at(-1), ["push", "/rnd?tab=runs&q=seam+fog"]);
    assert.deepEqual(client.events.query.at(-1), ["seam fog", true]);
    assert.deepEqual(parseRunsLink(Object.fromEntries(new URLSearchParams(client.env.view.location.search))), { q: "seam fog", take: null });
    client.env.view.location.search = "?tab=runs&q=mode:t2v";
    for (const fn of client.env.listeners.popstate ?? []) fn();
    const tree = await client.settle();
    assert.equal(searchInput(tree).props.value, "mode:t2v", "Back restores the search in the box");
    assert.deepEqual(client.events.query.at(-1), ["mode:t2v", false], "and tells the shell, without writing history again");
    assert.ok(client.api.requests.some((request) => request.url.includes("/api/lab/runs/facets") && new URL(request.url, "http://x").searchParams.get("q") === "mode:t2v"), "and reads it");
  } finally {
    client.runtime.dispose();
  }
});

test("7b. focus alone opens no suggestion list (a picker opens on its takes); a click into the box or ↓ opens it", async () => {
  const client = await mount();
  try {
    const box = () => renderedNodes(client.draw(), (node) => node.type === "input" && node.props.role === "combobox")[0];
    const listbox = () => renderedNodes(client.draw(), (node) => node.props?.role === "listbox");
    box().props.onFocus();
    await client.settle();
    assert.equal(listbox().length, 0, "autofocus draws no list over the grid");
    box().props.onMouseDown();
    await client.settle();
    assert.equal(listbox().length, 1, "a click into the box opens the suggestions");
    box().props.onBlur();
    await client.settle();
    box().props.onFocus();
    box().props.onKeyDown({ key: "ArrowDown", preventDefault() {}, currentTarget: { blur() {} } });
    await client.settle();
    assert.equal(listbox().length, 1, "and so does ↓");
  } finally {
    client.runtime.dispose();
  }
});

test("8. a facet click edits the search text (and commits it)", async () => {
  const client = await mount({ query: "seam" });
  try {
    const [rail] = renderedNodes(client.draw(), (node) => node.type === "nav" && node.props["aria-label"] === "Filters");
    await clickRendered(button(rail, (node) => /^image/.test(text(node)) && node.props["aria-pressed"] === false, "the image facet"));
    const tree = await client.settle();
    assert.deepEqual(client.events.query.at(-1), ["seam mode:image", true]);
    assert.deepEqual(client.env.history.at(-1), ["push", "/rnd?tab=runs&q=seam+mode:image"]);
    const [railAfter] = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Filters");
    assert.equal(button(railAfter, (node) => /^image/.test(text(node)), "image").props["aria-pressed"], true, "and the facet reads the text back as chosen");
  } finally {
    client.runtime.dispose();
  }
});

test("9. scrolled away, new takes wait behind a pill; the pill goes to the top and merges them there", async () => {
  const rows = makeRows(300, { running: false });
  const client = await mount({ rows });
  try {
    await client.scrollTo(3000);
    const fresh = makeRows(3, { first: "2026-09-27" }).map((row, index) => ({ ...row, runId: runId(2_000_000 + index), createdAt: `2026-09-27T20:0${index}:00.000Z`, promptPreview: `new take ${index}` }));
    client.api.state.since = fresh;
    const since = client.env.timers.filter((timer) => !timer.cleared && timer.ms === 10_000);
    assert.equal(since.length, 1, "one poll for new takes while visible (nothing in flight is loaded here)");
    since[0].fn();
    await tick(20);
    let tree = await client.settle();
    const pill = button(tree, (node) => /new takes?$/.test(text(node)), "the pill");
    assert.equal(text(pill), "▲ 3 new takes");
    assert.equal(tiles(tree).some((node) => node.props["data-take-tile"] === fresh[0].runId), false, "nothing moved under the viewer");
    client.api.state.rows = [...fresh, ...rows];
    await clickRendered(pill);
    tree = await client.settle(8);
    assert.equal(client.scroller.scrollTop, 0, "the view went to the top");
    assert.equal(tiles(tree)[0].props["data-take-tile"], fresh[2].runId, "and the new takes are there, newest first");
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /new takes?$/.test(text(node))).length, 0, "the pill is gone");
  } finally {
    client.runtime.dispose();
  }
});

test("10–11. the inspector reads a take only after the dwell; its note and tags PATCH exactly what was written", async () => {
  const client = await mount();
  try {
    const first = tiles(client.draw())[1];
    await clickRendered(first);
    let tree = await client.settle(2);
    const id = first.props["data-take-tile"];
    assert.deepEqual(client.events.take.at(-1), [id, true], "opening a take is a history entry");
    assert.deepEqual(client.env.history.at(-1), ["push", `/rnd?tab=runs&take=${id}`]);
    assert.equal(client.api.requests.filter((request) => request.url === `/api/lab/runs/${id}`).length, 0, "no detail read before the dwell");
    await wait(360);
    tree = await client.settle(3);
    assert.equal(client.api.requests.filter((request) => request.url === `/api/lab/runs/${id}`).length, 1, "one read, after it");
    const tag = renderedNodes(tree, (node) => node.type === "input" && node.props["aria-label"] === "Add a tag")[0];
    tag.props.onChange({ target: { value: "neon" } });
    renderedNodes(client.draw(), (node) => node.type === "input" && node.props["aria-label"] === "Add a tag")[0].props.onKeyDown({ key: "Enter", preventDefault() {} });
    await tick(20);
    const note = renderedNodes(client.draw(), (node) => node.type === "textarea" && node.props["aria-label"] === "Note")[0];
    note.props.onChange({ target: { value: "the good one" } });
    renderedNodes(client.draw(), (node) => node.type === "textarea" && node.props["aria-label"] === "Note")[0].props.onBlur();
    await tick(20);
    tree = await client.settle();
    await clickRendered(renderedNodes(tree, (node) => node.type === "button" && text(node) === "☆ star")[0]);
    tree = await client.settle();
    const patches = client.api.requests.filter((request) => request.method === "PATCH").map((request) => [request.url, request.body]);
    assert.deepEqual(patches, [[`/api/lab/runs/${id}`, { tags: ["neon"] }], [`/api/lab/runs/${id}`, { note: "the good one" }], [`/api/lab/runs/${id}`, { starred: true }]]);
    assert.match(text(tree), /Saved\./);
    assert.ok(renderedNodes(tree, (node) => node.type === "button" && text(node) === "★ starred").length === 1, "the star reads back");
  } finally {
    client.runtime.dispose();
  }
});

test("10b. with a take open, the arrows carry the inspector: the address is replaced, and the detail waits for the dwell", async () => {
  const client = await mount();
  try {
    const drawn = tiles(client.draw());
    const [first, second, third] = [drawn[1], drawn[2], drawn[3]].map((node) => node.props["data-take-tile"]);
    await clickRendered(drawn[1]);
    await client.settle(2);
    await wait(360);
    await client.settle(2);
    const pushes = client.env.history.filter(([how]) => how === "push").length;
    client.env.key("ArrowRight");
    let tree = await client.settle(2);
    assert.deepEqual(client.events.take.at(-1), [second, false], "the open take follows focus, without a history entry");
    assert.deepEqual(client.env.history.at(-1), ["replace", `/rnd?tab=runs&take=${second}`]);
    assert.equal(renderedNodes(tree, (node) => node.props?.["data-take-inspector"] === second).length, 1, "the inspector shows the focused take");
    client.env.key("ArrowRight");
    await client.settle(2);
    assert.deepEqual(client.events.take.at(-1), [third, false]);
    assert.equal(client.api.requests.filter((request) => request.url === `/api/lab/runs/${second}`).length, 0, "a take passed through is never read");
    assert.equal(client.api.requests.filter((request) => request.url === `/api/lab/runs/${third}`).length, 0, "nor the one landed on, before the dwell");
    await wait(360);
    await client.settle(3);
    assert.equal(client.api.requests.filter((request) => request.url === `/api/lab/runs/${third}`).length, 1, "one read, after it");
    assert.equal(client.env.history.filter(([how]) => how === "push").length, pushes, "no key pushed history");
    assert.ok(first !== third);
  } finally {
    client.runtime.dispose();
  }
});

test("11. takes only by default, and a take far past the first page is reachable", async () => {
  const rows = makeRows(400, { perDay: 400 });
  const client = await mount({ rows });
  try {
    const reads = client.api.requests.filter((request) => request.url.startsWith("/api/lab/runs"));
    assert.ok(reads.every((request) => new URL(request.url, "http://x").searchParams.get("takes") === "1" || request.url.includes("ids=") || /\/api\/lab\/runs\/[0-9a-f-]{36}/.test(request.url)), "every search leaves chain windows out unless asked (is:window, is:any)");
    client.env.key("End");
    let tree = await client.settle(8);
    const pages = client.api.requests.filter((request) => request.url.includes("fields=tile") && request.url.includes("from="));
    assert.ok(pages.some((request) => new URL(request.url, "http://x").searchParams.get("cursor") === "240"), "the third page of the day was read by its cursor");
    for (let round = 0; round < 3; round += 1) tree = await client.settle(2);
    assert.ok(tiles(tree).some((node) => node.props["data-take-tile"] === rows.at(-1).runId), "the oldest take, 400th of its day, is drawn and focused");
  } finally {
    client.runtime.dispose();
  }
});
