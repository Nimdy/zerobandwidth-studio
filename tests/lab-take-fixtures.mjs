/**
 * The Runs browser's test fixtures: a library of slim take rows, a stand-in
 * for the routes it reads (facets, day pages by cursor, ids, since, the
 * curation PATCH, a take's detail, verdicts), and a stand-in window
 * (history, matchMedia, listeners, storage, ResizeObserver, timers) for the
 * component harness, which has no DOM. Shared by tests/lab-take-browser.test.mjs
 * and tests/lab-take-picker-adoption.test.mjs.
 */
const { labZonedDay, labAddDays } = await import("@/lib/lab/lab-take-time");

/* ── a library of takes, served as the real routes answer ── */
export const runId = (n) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
export function makeRows(count, { perDay = 50, first = "2026-09-27", running = true } = {}) {
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const day = labAddDays(first, -Math.floor(index / perDay));
    const createdAt = new Date(Date.parse(`${day}T12:00:00.000Z`) - (index % perDay) * 60_000).toISOString();
    const video = index % 3 !== 0;
    rows.push({
      runId: runId(1_000_000 - index), mode: video ? "i2v" : "image", packageId: video ? "ltx25-lab-i2v-two-stage" : "z-image-turbo", seed: 1000 + index,
      status: running && index === 7 ? "running" : "succeeded", createdAt, startedAt: createdAt, finishedAt: createdAt, settledAt: createdAt,
      starred: false, tags: index % 10 === 0 ? ["keeper"] : [], hasNote: false, promptPreview: `take number ${index}: the seam glows`, promptCut: { start: false, end: false }, promptBytes: 30,
      parentRunId: null, relation: null, variedKnob: null,
      output: { ref: { filename: `t${index}.${video ? "mp4" : "png"}`, subfolder: "lab", type: "output" }, sha256: "a".repeat(64), mediaKind: video ? "video" : "image" },
      lastError: null, children: 0, verdicts: 0,
    });
  }
  return rows;
}

export function server(rows, { refusePatch = null } = {}) {
  const requests = [];
  const state = { rows, since: [] };
  /* The few terms these tests type, applied as the route would (every term ANDed). */
  const term = (row, word) => {
    /* A leading minus negates any term, as the route reads it (a picker's lock carries -is:trashed). */
    if (word.startsWith("-") && word.length > 1) return !term(row, word.slice(1));
    const [key, value] = word.includes(":") ? word.split(/:(.*)/s) : [null, word];
    if (key === "is" && value === "trashed") return Boolean(row.trashedAt);
    if (key === "mode") return value.split(",").includes(row.mode);
    if (key === "id") return row.runId.startsWith(value);
    if (key === "pkg") return value.split(",").some((entry) => (entry.startsWith("=") ? row.packageId === entry.slice(1) : row.packageId.includes(entry)));
    if (key === "is") return value === "take" || (value === "succeeded" ? row.status === "succeeded" : value === "video" || value === "image" ? row.output?.mediaKind === value : value === "starred" ? row.starred : true);
    if (key === "sort") return true;
    if (word === "starred") return row.starred;
    return row.promptPreview.toLowerCase().includes(word.toLowerCase());
  };
  /* The shelf, as the route reads it: the live takes unless a term names the Trash. */
  const shelf = (row, words) => words.some((word) => word === "is:trashed" || word === "-is:trashed") || !row.trashedAt;
  const matches = (row, q, lock = "") => {
    const words = `${q} ${lock}`.trim().split(/\s+/).filter(Boolean);
    return shelf(row, words) && words.every((word) => term(row, word));
  };
  const days = (list, tz) => {
    const counts = new Map();
    for (const row of list) counts.set(labZonedDay(row.createdAt, tz), (counts.get(labZonedDay(row.createdAt, tz)) ?? 0) + 1);
    return [...counts].map(([day, count]) => ({ day, count })).sort((a, b) => (a.day < b.day ? 1 : -1));
  };
  const facets = (q, tz, lock = "") => {
    const list = state.rows.filter((row) => matches(row, q, lock));
    return {
      asOf: "2026-09-27T21:14:00.000Z", total: list.length, universe: state.rows.length, inFlight: list.filter((row) => row.status === "running").length, days: days(list, tz),
      facets: {
        mode: ["i2v", "image", "t2v", "v2v", "upscale"].map((value) => ({ value, count: list.filter((row) => row.mode === value).length })),
        status: [{ value: "succeeded", count: list.length }], package: [], packageOther: 0, lane: [], starred: { yes: 0, no: list.length },
        tags: [{ value: "keeper", count: 10 }], untagged: 0, relation: { original: list.length, variant: 0, reproduction: 0 }, noted: { yes: 0, no: list.length },
      },
      head: "HEAD", query: { canonical: q, lock: "", scope: "take", sort: "new", diagnostics: [] },
    };
  };
  const handle = (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ url, method, body: typeof init.body === "string" ? JSON.parse(init.body) : null });
    const parsed = new URL(url, "http://cockpit.test");
    const params = parsed.searchParams;
    if (parsed.pathname === "/api/lab/runs/facets") return Response.json(facets(params.get("q") ?? "", params.get("tz"), params.get("lock") ?? ""));
    if (parsed.pathname === "/api/lab/runs" && method === "GET") {
      if (params.get("ids")) return Response.json({ runs: params.get("ids").split(",").map((id) => state.rows.find((row) => row.runId === id)).filter(Boolean), nextCursor: null, head: null, query: {} });
      if (params.get("since")) return Response.json({ runs: state.since, nextCursor: null, head: state.since[0] ? "HEAD2" : "HEAD", more: false, query: {} });
      const from = params.get("from");
      const day = from ? labZonedDay(from, params.get("tz")) : null;
      /* Newest first, as the route orders them: (created_at, run_id) descending. */
      const list = state.rows.filter((row) => matches(row, params.get("q") ?? "", params.get("lock") ?? "") && (!day || labZonedDay(row.createdAt, params.get("tz")) === day))
        .sort((a, b) => (b.createdAt.localeCompare(a.createdAt) || b.runId.localeCompare(a.runId)));
      const offset = Number(params.get("cursor") ?? 0);
      const limit = Number(params.get("limit") ?? 120);
      const page = list.slice(offset, offset + limit);
      return Response.json({ runs: page, nextCursor: offset + limit < list.length ? String(offset + limit) : null, head: null, query: {} });
    }
    const one = /^\/api\/lab\/runs\/([0-9a-f-]{36})$/.exec(parsed.pathname);
    if (one && method === "PATCH") {
      const body = JSON.parse(init.body);
      const row = state.rows.find((entry) => entry.runId === one[1]);
      if (refusePatch && refusePatch(row, requests.filter((request) => request.method === "PATCH").length)) return Response.json({ error: "tags must be up to 12 words of up to 40 characters." }, { status: 400 });
      Object.assign(row, body.starred !== undefined ? { starred: body.starred } : {}, body.tags ? { tags: body.tags } : {}, body.note !== undefined ? { hasNote: body.note !== "" } : {});
      return Response.json({ run: { ...row, note: body.note ?? "", prompt: row.promptPreview } });
    }
    if (one) {
      const row = state.rows.find((entry) => entry.runId === one[1]);
      return Response.json({ run: { ...row, note: "", prompt: row.promptPreview }, intent: { inputs: ["b".repeat(64)] }, parent: null, children: [], reproduction: null });
    }
    if (parsed.pathname === "/api/lab/verdicts") return Response.json({ verdicts: [] });
    throw new Error(`unexpected ${method} ${url}`);
  };
  return { requests, state, handle };
}

/* ── the window, the document, the scroller ── */
let restore = [];
/** Undo every stub (call from afterEach). */
export function restoreStubs() { for (const undo of restore.reverse()) undo(); restore = []; }
function stub(name, value) {
  const had = Object.prototype.hasOwnProperty.call(globalThis, name);
  const previous = globalThis[name];
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  restore.push(() => { if (had) Object.defineProperty(globalThis, name, { value: previous, configurable: true, writable: true }); else delete globalThis[name]; });
}

export function environment(serverHandle, { stageFit = true } = {}) {
  const listeners = {};
  const history = [];
  const view = {
    innerHeight: 920,
    scrollY: 0,
    location: { search: "?tab=runs" },
    history: {
      state: null,
      pushState(_state, _title, href) { history.push(["push", href]); view.location.search = href.slice(href.indexOf("?")); },
      replaceState(_state, _title, href) { history.push(["replace", href]); view.location.search = href.slice(href.indexOf("?")); },
    },
    matchMedia: (query) => ({ matches: query.includes("width >= 80rem") ? stageFit : query.includes("pointer") ? true : false, addEventListener() {}, removeEventListener() {} }),
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { listeners[type] = (listeners[type] ?? []).filter((entry) => entry !== fn); },
    requestAnimationFrame: (callback) => { callback(0); return 1; },
    cancelAnimationFrame() {},
    scrollTo() {},
    open() {},
  };
  const body = { tagName: "BODY" };
  stub("window", view);
  stub("document", { body, visibilityState: "visible" });
  const storage = () => { const values = new Map(); return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) }; };
  stub("localStorage", storage());
  stub("sessionStorage", storage());
  const observers = [];
  stub("ResizeObserver", class { constructor(callback) { this.callback = callback; observers.push(this); } observe() {} disconnect() {} });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => serverHandle(String(url), init);
  restore.push(() => { globalThis.fetch = originalFetch; });
  const timers = [];
  const realSetInterval = globalThis.setInterval;
  const realClearInterval = globalThis.clearInterval;
  globalThis.setInterval = (fn, ms) => { const timer = { fn, ms, cleared: false }; timers.push(timer); return timer; };
  globalThis.clearInterval = (timer) => { if (timer && typeof timer === "object" && "fn" in timer) timer.cleared = true; else realClearInterval(timer); };
  restore.push(() => { globalThis.setInterval = realSetInterval; globalThis.clearInterval = realClearInterval; });
  return { view, body, history, listeners, timers, key: (key, extra = {}) => { for (const fn of listeners.keydown ?? []) fn({ key, target: body, preventDefault() {}, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...extra }); } };
}

/* ── the browser, mounted through its real components ── */
export const BROWSER_MODULES = Object.freeze([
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
  "@/components/rnd/lab/take-browser/take-delete-dialog",
]);

/**
 * Mount the take browser (the library, or a picker) against `handle` with a stand-in scroller, grid, stage and
 * root. `settle` renders, attaches the stand-ins and runs effects; `scrollTo` moves the scroller as a wheel does.
 */
export async function mountBrowser({ handle, props: extra = {}, stageFit = true, modules = [], sessionSelection = null } = {}) {
  const { componentRuntime, renderedNodes } = await import("./component-runtime.mjs");
  const env = environment(handle, { stageFit });
  if (sessionSelection) globalThis.sessionStorage.setItem("zb.rnd.lab.takes.selection", JSON.stringify(sessionSelection));
  const runtime = await componentRuntime({ mountEffects: true, clientModules: [...BROWSER_MODULES, ...modules] });
  const { LabTakeBrowser } = await runtime.load("@/components/rnd/lab/take-browser/take-browser");
  const events = { query: [], take: [], compare: [], ladder: [], chosen: [], cancel: 0 };
  const props = {
    variant: "library", syncUrl: true, query: "", openTake: null,
    onQueryChange: (q, commit) => events.query.push([q, commit]),
    onOpenTake: (id, commit) => events.take.push([id, commit]),
    onCompareMany: (ids) => events.compare.push(ids),
    onLadderMany: (ids) => events.ladder.push(ids),
    onChoose: (rows) => events.chosen.push(rows.map((row) => row.runId)),
    onCancel: () => { events.cancel += 1; },
    onUseAsInput() {},
    ...extra,
  };
  const scroller = { scrollTop: 0, clientHeight: 700, clientWidth: 1472, listeners: [], addEventListener(_type, fn) { this.listeners.push(fn); }, removeEventListener() {} };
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
  const tick = async (n = 8) => { for (let at = 0; at < n; at += 1) await new Promise((resolve) => setImmediate(resolve)); };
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
  return { runtime, draw, settle, scrollTo, tree, env, events, scroller, props, tick };
}
