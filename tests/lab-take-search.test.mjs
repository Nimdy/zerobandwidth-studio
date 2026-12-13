/**
 * THE RUNS BROWSER'S LISTING, THROUGH THE REAL ROUTE ON AN ISOLATED DATABASE.
 *
 * Owner, 2026-09-28: "there is no pagination on any of the R&D pages that need
 * it". What is held, each with the break-test that turns it red:
 *
 *   1. Pages of 7 over 300 Runs on 3 instants return each Run once, in both
 *      orders.                      Break: page by `created_at < ?` alone.
 *   2. Rows added between pages never reach an older page, and `since` returns
 *      exactly them, with `more` past 200.
 *   3. A cursor from another search or section is a 400 cursor-mismatch.
 *                                   Break: skip the hash check.
 *   4. `takes=1` is every take and each Upscale or Video → Video job's FIRST
 *      window (it stands for the job, 2026-12-09), over retried windows, a
 *      chain whose source is a Lab Run and a window whose runId is still null.
 *                                   Break: drop `IS NOT NULL`; every take goes.
 *   5. The lock cannot be typed away: not by `-is:succeeded`, not by a stray
 *      quote.                       Break: splice the lock into q as text.
 *   5b. A lock's scope wins over q's (`lock=is:take` with `q=is:window` or
 *      `is:any` shows no later window), in the pages and the facets alike.
 *                                   Break: let q's scope win.
 *   6. A thousand hostile strings never change the compiled SQL text.
 *   7. The legacy parameters give the same rows as listLabRuns.
 *   8–13. input:, same:, lineage:, ids, count=1, no database file, the index.
 *  14. A page asked for with gzip is gzipped (107 KB of tiles to ~15 KB); a
 *      plain request is answered plain.  Break: answer JSON plain always.
 *  15. A bare whole number is also a seed (the owner types 424242, not
 *      seed:424242), and `since=0` is every match of a search that had none.
 *                                   Break: drop the seed piece of a word.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { register } from "node:module";
import os from "node:os";
import path from "node:path";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/* A database path that does not exist yet: the first test reads it before anything creates it. */
const dir = mkdtempSync(path.join(os.tmpdir(), "lab-take-search-"));
process.env.COCKPIT_DB_PATH = path.join(dir, "cockpit.db");

const route = await import("@/app/api/lab/runs/route");
const search = await import("@/lib/lab/lab-take-search-server");
const store = await import("@/lib/lab/lab-store");
const { parseLabTakeQuery, LAB_TAKE_QUALIFIERS } = await import("@/lib/lab/lab-take-query");

const get = async (query) => {
  const response = await route.GET({ nextUrl: new URL(`http://cockpit.test/api/lab/runs?${query}`) });
  return { status: response.status, body: await response.json() };
};
const ids = (body) => body.runs.map((run) => run.runId);
const sha = (text) => createHash("sha256").update(text).digest("hex");

/* Awaited: the module opens the database right after this, and a queued test could otherwise start after it. */
await test("12. a read with no database file answers empty and creates no file", async () => {
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false);
  const page = await get("q=seam&fields=tile&count=1&takes=1");
  assert.equal(page.status, 200);
  assert.deepEqual(page.body.runs, []);
  assert.equal(page.body.total, 0);
  assert.equal((await get("limit=5")).status, 200);
  assert.equal((await get("q=mdoe:i2v")).status, 400, "a malformed query is still said");
  assert.equal(existsSync(process.env.COCKPIT_DB_PATH), false, "no file was created by a read");
});

const { cockpitDb } = await import("@/lib/server/sqlite");
const db = cockpitDb();
const insertJob = db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, last_error, created_at, updated_at, started_at, finished_at)
  VALUES (?, 'lab-test', 'test', ?, '__library__', 'lab-run', ?, ?, ?, ?, ?, ?, ?, ?)`);
const insertRun = db.prepare(`INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, parent_run_id, relation, varied_knob, starred, tags_json, note, settled_at, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
const insertChain = db.prepare(`INSERT INTO lab_chains (chain_id, tool, engine, status, step, source_json, spec_json, windows_json, result_json, created_at, updated_at)
  VALUES (?, ?, 'e', 'completed', 'done', ?, '{}', ?, '{}', ?, ?)`);

function add(fields = {}) {
  const run = {
    runId: randomUUID(), mode: "i2v", packageId: "ltx25-lab-i2v-two-stage", status: "succeeded", createdAt: new Date().toISOString(), prompt: "a lamp in an empty room", seed: 42,
    parent: null, relation: null, starred: false, tags: [], note: "", inputs: [], output: true, ...fields,
  };
  const result = run.output && run.status === "succeeded" ? { workflowPackageOutput: { ref: { filename: `${run.runId}_00001_.mp4`, subfolder: "video/lab", type: "output" }, sha256: sha(run.runId), byteLength: 10, mediaKind: run.mode === "image" ? "image" : "video" } } : {};
  insertJob.run(run.runId, run.status, run.runId, JSON.stringify({ intent: { mode: run.mode, packageId: run.packageId, prompt: run.prompt, inputs: run.inputs } }), JSON.stringify(result), run.status === "failed" ? "boom" : null, run.createdAt, run.createdAt, run.createdAt, run.createdAt);
  insertRun.run(run.runId, run.mode, run.packageId, sha(`s${run.runId}`), run.prompt, run.seed, run.parent, run.relation, null, run.starred ? 1 : 0, JSON.stringify(run.tags), run.note, null, run.createdAt, run.createdAt);
  return run;
}
const clear = () => db.exec("DELETE FROM lab_runs; DELETE FROM cockpit_jobs; DELETE FROM lab_chains; DELETE FROM lab_verdicts; DELETE FROM lab_ladder_cells; DELETE FROM lab_ladders;");

async function pageAll(query, size = 7) {
  const seen = [];
  let cursor = null;
  for (let guard = 0; guard < 500; guard += 1) {
    const page = await get(`${query}&limit=${size}${cursor ? `&cursor=${cursor}` : ""}`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    seen.push(...ids(page.body));
    cursor = page.body.nextCursor;
    if (!cursor) return seen;
  }
  throw new Error("paging never ended");
}

test("1. pages of 7 over 300 Runs on 3 instants return each Run exactly once, newest first and oldest first", async () => {
  clear();
  const instants = ["2026-09-27T10:00:00.000Z", "2026-09-27T10:00:00.090Z", "2026-09-27T11:00:00.000Z"];
  const made = Array.from({ length: 300 }, (_, index) => add({ createdAt: instants[index % 3] }));
  const expectNew = [...made].sort((a, b) => (b.createdAt.localeCompare(a.createdAt) || b.runId.localeCompare(a.runId))).map((run) => run.runId);
  const newest = await pageAll("fields=tile&takes=1");
  assert.equal(new Set(newest).size, 300);
  assert.deepEqual(newest, expectNew, "a total order: created_at, then run_id");
  const oldest = await pageAll("fields=tile&takes=1&q=sort:old");
  assert.deepEqual(oldest, [...expectNew].reverse());
  const legacy = await pageAll("takes=1");
  assert.equal(new Set(legacy).size, 300, "and the legacy full rows page the same way");
});

test("2. rows added between pages never reach an older page, and since returns exactly them (more past 200)", async () => {
  clear();
  const base = Date.parse("2026-09-20T00:00:00.000Z");
  for (let index = 0; index < 30; index += 1) add({ createdAt: new Date(base + index * 1000).toISOString() });
  const first = await get("fields=tile&takes=1&q=lamp&limit=10");
  const head = first.body.head;
  assert.ok(head, "a first page with no section carries the head cursor");
  const added = Array.from({ length: 5 }, (_, index) => add({ createdAt: new Date(base + 100_000 + index * 1000).toISOString() }));
  let cursor = first.body.nextCursor;
  const rest = [];
  while (cursor) {
    const page = await get(`fields=tile&takes=1&q=lamp&limit=10&cursor=${cursor}`);
    rest.push(...ids(page.body));
    cursor = page.body.nextCursor;
  }
  assert.equal(rest.length, 20, "the older pages hold the 20 that were there");
  assert.deepEqual(rest.filter((id) => added.some((run) => run.runId === id)), [], "no new row in an older page");
  const since = await get(`fields=tile&takes=1&q=lamp&since=${head}`);
  assert.deepEqual(ids(since.body), [...added].reverse().map((run) => run.runId), "since: exactly the new rows, newest first");
  assert.equal(since.body.more, false);
  const burst = Array.from({ length: 205 }, (_, index) => add({ createdAt: new Date(base + 200_000 + index).toISOString() }));
  const capped = await get(`fields=tile&takes=1&q=lamp&since=${since.body.head}`);
  assert.equal(capped.body.runs.length, 200);
  assert.equal(capped.body.more, true, "past 200 the answer says there are more");
  assert.equal(ids(capped.body)[0], burst.at(-1).runId);
});

test("3. a cursor from another search or another day section is refused as cursor-mismatch", async () => {
  clear();
  for (let index = 0; index < 20; index += 1) add({ mode: index % 2 ? "i2v" : "image", createdAt: new Date(Date.parse("2026-09-20T00:00:00Z") + index * 1000).toISOString() });
  const page = await get("fields=tile&q=mode:i2v&limit=3");
  const wrongQuery = await get(`fields=tile&q=mode:image&limit=3&cursor=${page.body.nextCursor}`);
  assert.equal(wrongQuery.status, 400);
  assert.deepEqual(wrongQuery.body, { error: "That page belongs to another search; start again.", code: "cursor-mismatch" });
  const section = await get("fields=tile&q=mode:i2v&limit=3&from=2026-09-20T00:00:00.000Z&to=2026-09-21T00:00:00.000Z");
  const otherSection = await get(`fields=tile&q=mode:i2v&limit=3&from=2026-09-19T00:00:00.000Z&to=2026-09-20T00:00:00.000Z&cursor=${section.body.nextCursor}`);
  assert.equal(otherSection.body.code, "cursor-mismatch");
  const otherOrder = await get(`fields=tile&q=mode:i2v sort:old&limit=3&cursor=${page.body.nextCursor}`);
  assert.equal(otherOrder.body.code, "cursor-mismatch");
  assert.equal((await get(`fields=tile&q=mode:i2v&limit=3&since=${page.body.nextCursor}x`)).body.code, "cursor-invalid");
  assert.equal((await get("fields=tile&q=mode:i2v&cursor=bm90LWEtY3Vyc29y")).body.code, "cursor-invalid");
  assert.equal((await get(`fields=tile&q=mode:i2v&limit=3&cursor=${page.body.nextCursor}`)).status, 200, "its own search takes it");
});

test("4. takes=1 is every take and each job's FIRST window, over retried windows, a chain fed by a Lab Run, and a window still null", async () => {
  clear();
  const takes = Array.from({ length: 6 }, () => add());
  const windows = Array.from({ length: 5 }, () => add({ mode: "upscale", packageId: "ltx25-lab-pixel-upscaler-x2" }));
  const at = new Date().toISOString();
  /* A retried window (two runIds at one index), a chain whose SOURCE is a Lab take (not a window), and a pending window. */
  const upscale = randomUUID(), v2v = randomUUID();
  insertChain.run(upscale, "upscale", JSON.stringify({ kind: "lab-run", runId: takes[0].runId }), JSON.stringify([{ index: 0, runId: windows[0].runId }, { index: 0, runId: windows[1].runId }, { index: 1, runId: windows[2].runId }]), at, at);
  insertChain.run(v2v, "v2v", "{}", JSON.stringify([{ index: 0, runId: windows[3].runId }, { index: 1, runId: windows[4].runId }, { index: 2, runId: null }]), at, at);
  /*
   * Owner, 2026-12-09: an Upscale or Video → Video job "should be listed with all the other files". Its first window
   * stands for it among the takes and names its job; the later windows are parts of one clip and stay out. A window
   * still null must hide nothing (drop `IS NOT NULL` and every take goes).
   */
  const firsts = [windows[0], windows[1], windows[3]];
  const expected = [...takes, ...firsts].map((run) => run.runId).sort();
  const page = (await get("takes=1&limit=500")).body;
  assert.deepEqual(ids(page).sort(), expected, "the takes, the source take included, and each job's first window");
  assert.deepEqual(store.listLabRuns({ takesOnly: true, limit: 500 }).map((run) => run.runId).sort(), expected, "listLabRuns agrees");
  const tiles = (await get("fields=tile&q=is:take&limit=500")).body.runs;
  const chainOf = Object.fromEntries(tiles.map((row) => [row.runId, row.chainId]));
  assert.equal(chainOf[windows[3].runId], v2v, "a first window names the job it stands for");
  assert.equal(chainOf[windows[0].runId], upscale);
  assert.equal(chainOf[takes[0].runId], null, "a take that only fed a job is not that job");
  assert.deepEqual(ids((await get("q=is:window&limit=500")).body).sort(), windows.map((run) => run.runId).sort(), "is:window is every window");
  assert.equal((await get("q=is:any&limit=500")).body.runs.length, 11);
});

test("5. the lock cannot be typed away: a negation and a stray quote in q both leave it standing", async () => {
  clear();
  const done = Array.from({ length: 3 }, () => add());
  for (const status of ["queued", "running", "failed"]) add({ status });
  const locked = (q) => get(`fields=tile&lock=${encodeURIComponent("is:succeeded")}&q=${encodeURIComponent(q)}&limit=100`);
  for (const q of ["-is:succeeded", "status:queued,running", '"', '-"', '" lamp', "lamp", "is:any"]) {
    const response = await locked(q);
    assert.equal(response.status, 200, `${q}: ${JSON.stringify(response.body)}`);
    assert.ok(response.body.runs.every((run) => run.status === "succeeded"), `q=${q} returned an unfinished row`);
  }
  assert.equal((await locked('"')).body.runs.length, done.length, "a stray quote is an empty phrase: everything the lock allows, and no more");
  assert.equal((await locked("lamp")).body.runs.length, done.length);
  const bad = await get(`lock=${encodeURIComponent("mode:bogus")}&q=lamp`);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.at.in, "lock");
});

test("5b. a lock's scope wins over q's: a picker locked to takes shows no later chain window, whatever q says", async () => {
  clear();
  const takes = Array.from({ length: 4 }, () => add());
  const windows = Array.from({ length: 3 }, () => add({ mode: "upscale", packageId: "ltx25-lab-pixel-upscaler-x2" }));
  const at = new Date().toISOString();
  insertChain.run(randomUUID(), "upscale", "{}", JSON.stringify(windows.map((run, index) => ({ index, runId: run.runId }))), at, at);
  const facetsRoute = await import("@/app/api/lab/runs/facets/route");
  for (const q of ["is:window", "is:any", "is:window lamp", "-is:take"]) {
    const page = await get(`fields=tile&lock=${encodeURIComponent("is:succeeded is:take")}&q=${encodeURIComponent(q)}&limit=100&count=1`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.deepEqual(ids(page.body).filter((id) => windows.some((run) => run.runId === id)), [windows[0].runId], `q=${q}: only the job's first window, which stands for it`);
    assert.equal(page.body.query.scope, "take", `q=${q}: the lock's scope is the one used`);
    const facets = await (await facetsRoute.GET({ nextUrl: new URL(`http://cockpit.test/api/lab/runs/facets?lock=${encodeURIComponent("is:succeeded is:take")}&q=${encodeURIComponent(q)}&tz=UTC`) })).json();
    assert.equal(facets.total, page.body.total, `q=${q}: the facets count what the pages hold`);
  }
  assert.deepEqual(ids((await get(`fields=tile&lock=${encodeURIComponent("is:succeeded is:take")}&q=is:any&limit=100`)).body).sort(), [...takes, windows[0]].map((run) => run.runId).sort());
  assert.equal((await get("fields=tile&q=is:window&limit=100")).body.runs.length, 3, "without a lock, q's scope stands");
});

test("15. a bare whole number is also the seed it names; since=0 is every match of a search that had none", async () => {
  clear();
  const base = Date.parse("2026-09-21T00:00:00Z");
  const seeded = [add({ seed: 424242, createdAt: new Date(base).toISOString() }), add({ seed: 424242, prompt: "a lamp by a window", createdAt: new Date(base + 1000).toISOString() })];
  const worded = add({ seed: 7, prompt: "the badge reads 424242", createdAt: new Date(base + 2000).toISOString() });
  add({ seed: 4242420, createdAt: new Date(base + 3000).toISOString() });
  add({ seed: 77, createdAt: new Date(base + 4000).toISOString() });
  const bare = await get("fields=tile&q=424242&limit=50&count=1");
  assert.deepEqual(ids(bare.body).sort(), [...seeded.map((run) => run.runId), worded.runId].sort(), "the seed, and the words that say it; never 4242420");
  assert.equal(bare.body.total, 3);
  assert.deepEqual(ids((await get("fields=tile&q=-424242&limit=50")).body).length, 2, "negated, the seed is left out too");
  assert.equal((await get("fields=tile&q=424242 window&limit=50")).body.runs.length, 1, "and it ANDs with the other words");
  /* since=0: a search that holds nothing yet polls from the beginning, under its own query. */
  const empty = await get("fields=tile&q=platform&since=0");
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.body.runs, []);
  const landed = add({ prompt: "a flooded platform", createdAt: new Date(base + 5000).toISOString() });
  const polled = await get("fields=tile&q=platform&since=0");
  assert.deepEqual(ids(polled.body), [landed.runId], "the first match to land is new");
  assert.equal(polled.body.more, false);
  assert.equal((await get("fields=tile&q=platform&since=1")).body.code, "cursor-invalid", "only 0 means everything");
});

test("6. a thousand hostile strings as every qualifier's value never change the compiled SQL text", () => {
  const alphabet = ["'", '"', "%", "_", ")", "(", "--", ";", "\\", "\u0000", "*", "/", ",", "..", "=", "a", "0", "f", " OR 1=1", "DROP TABLE lab_runs", "é", "😀"];
  let state = 7;
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
  const hostile = () => Array.from({ length: 1 + Math.floor(random() * 6) }, () => alphabet[Math.floor(random() * alphabet.length)]).join("").replace(/\s/g, "");
  const ctx = { tz: "UTC", now: new Date("2026-09-28T00:00:00Z") };
  const resolved = { lineage: new Map(), same: new Map() };
  const baseline = new Map();
  let compiled = 0;
  for (let round = 0; round < 1000; round += 1) {
    const value = hostile();
    for (const key of [...LAB_TAKE_QUALIFIERS, "word", "phrase"]) {
      if (key === "lineage" || key === "same") continue;
      const text = key === "word" ? value : key === "phrase" ? `"${value.replace(/"/g, "")}"` : `${key}:${value}`;
      const parsed = parseLabTakeQuery(text, ctx);
      if (parsed.diagnostics.some((entry) => entry.severity === "error") || !parsed.terms.length) continue;
      const { sql, params } = search.compileLabTakeWhere(parsed.terms, "any", resolved);
      compiled += 1;
      /* The text depends on the term's shape only: its key, sign and how many values of each kind. */
      const term = parsed.terms[0];
      /* A bare word also reads as a Run id prefix when it is hex, and as a seed when it is a whole number. */
      const wordClass = (entry) => `${/^[0-9a-f][0-9a-f-]{5,35}$/.test(entry) ? "hex" : ""}${/^\d{1,10}$/.test(entry) ? "int" : ""}` || "v";
      const shape = `${term.key}|${term.negated}|${term.values.map((entry) => (entry.startsWith("=") ? "=" : entry.includes("..") ? ".." : term.key === "word" ? wordClass(entry) : "v")).join(",")}|${parsed.terms.length}`;
      if (!baseline.has(shape)) baseline.set(shape, sql);
      assert.equal(sql, baseline.get(shape), `${text}: the SQL text changed with the value`);
      for (const part of [value, value.replace(/[^\w]/g, "")].filter((entry) => entry.length > 3)) assert.ok(!sql.includes(part), `${text}: the value reached the SQL text`);
      assert.ok(params.length > 0 || /starred|parent_run_id IS NULL|note <>|tags_json <>|EXISTS/.test(sql), `${text}: bound`);
    }
  }
  assert.ok(compiled > 500, `${compiled} hostile values compiled`);
});

test("7. the legacy parameters give the same rows as listLabRuns, and limit keeps its rule", async () => {
  clear();
  const base = Date.parse("2026-09-10T00:00:00Z");
  for (let index = 0; index < 60; index += 1) {
    add({
      mode: ["image", "i2v", "t2v"][index % 3], packageId: ["z-image-turbo", "ltx25-lab-i2v-two-stage", "ltx25-lab-t2v-two-stage"][index % 3],
      status: index % 7 === 0 ? "failed" : "succeeded", starred: index % 5 === 0, createdAt: new Date(base + Math.floor(index / 2) * 1000).toISOString(),
    });
  }
  const before = new Date(base + 20_000).toISOString();
  const cases = [
    ["", {}], ["limit=12", { limit: 12 }], ["mode=i2v", { mode: "i2v" }], ["package=z-image-turbo", { packageId: "z-image-turbo" }], ["starred=1", { starred: true }],
    ["status=failed", { status: "failed" }], ["takes=1", { takesOnly: true }], [`before=${before}`, { before }], ["mode=image&status=succeeded&limit=24", { mode: "image", status: "succeeded", limit: 24 }],
    ["limit=0", { limit: 0 }], ["limit=-5", { limit: -5 }], ["limit=abc", { limit: Number.NaN }], ["limit=9999", { limit: 9999 }], ["mode=bogus", { mode: "bogus" }],
  ];
  for (const [query, listing] of cases) {
    /* The route always turned its `limit` into a number this way before handing it to listLabRuns. */
    if ("limit" in listing) listing.limit = Number(listing.limit) || 120;
    const viaRoute = await get(query);
    assert.equal(viaRoute.status, 200);
    assert.deepEqual(viaRoute.body.runs, JSON.parse(JSON.stringify(store.listLabRuns(listing))), `?${query}`);
  }
  assert.equal((await get("limit=-5")).body.runs.length, 1, "a negative limit is floored to 1, as before");
  assert.ok("memoryPolicy" in (await get("limit=1")).body.runs[0], "the legacy caller still gets the full row");
});

test("8–9. input: finds a picture in the intent's inputs; same: and lineage: resolve a prefix, and an ambiguous one is said", async () => {
  clear();
  const picture = sha("the start picture");
  const a = add({ inputs: [picture, sha("second")], prompt: "the seam glows" });
  const b = add({ inputs: [picture, sha("second")], prompt: "the seam glows", seed: 7 });
  const other = add({ inputs: [sha("elsewhere")], prompt: "the seam glows" });
  const child = add({ parent: a.runId, relation: "variant-of" });
  const grandchild = add({ parent: child.runId, relation: "retry-of" });
  const onePicture = add({ inputs: [picture], prompt: "the seam glows" });
  assert.deepEqual(ids((await get(`q=input:${picture.slice(0, 10)}&limit=50`)).body).sort(), [a.runId, b.runId, onePicture.runId].sort(), "every take that was given the picture");
  assert.deepEqual(ids((await get(`q=input:${sha("second").slice(0, 8)}&limit=50`)).body).sort(), [a.runId, b.runId].sort(), "at any position in the inputs");
  assert.deepEqual(ids((await get(`q=same:${a.runId.slice(0, 13)}&limit=50`)).body).sort(), [a.runId, b.runId].sort(), "same words, pictures and engine; the other picture and the one-picture take are left out");
  assert.ok(!ids((await get(`q=same:${a.runId.slice(0, 13)}&limit=50`)).body).includes(other.runId));
  assert.deepEqual(ids((await get(`q=lineage:${child.runId.slice(0, 13)}&limit=50`)).body).sort(), [a.runId, child.runId, grandchild.runId].sort(), "ancestors and descendants");
  assert.deepEqual(ids((await get(`q=of:${a.runId.slice(0, 13)}&limit=50`)).body), [child.runId]);
  const none = await get("q=lineage:ffffffff&limit=5");
  assert.equal(none.status, 400);
  assert.deepEqual([none.body.code, none.body.error, none.body.at], ["query-invalid", "`lineage:ffffffff` matches no Run.", { start: 8, end: 16, in: "q" }]);
  /* Two Runs sharing a prefix: every id here starts with its own random hex, so make two that share one. */
  const shared = "abcd0000";
  for (const suffix of ["1111-4111-8111-111111111111", "2222-4222-8222-222222222222"]) add({ runId: `${shared}-${suffix}` });
  const ambiguous = await get(`q=same:${shared}&limit=5`);
  assert.equal(ambiguous.status, 400);
  assert.match(ambiguous.body.error, /^`same:abcd0000` matches 2 Runs \(abcd0000, abcd0000\); type more of its id\.$/);
});

test("10–11. ids ignores every filter and keeps its order; count=1 adds the total", async () => {
  clear();
  const runs = Array.from({ length: 8 }, (_, index) => add({ status: index % 2 ? "queued" : "succeeded", createdAt: new Date(Date.parse("2026-09-01T00:00:00Z") + index * 1000).toISOString() }));
  const order = [runs[5].runId, runs[0].runId, "00000000-0000-4000-8000-000000000000", runs[3].runId];
  const refreshed = await get(`ids=${order.join(",")}&fields=tile&q=is:starred&mode=image&takes=1`);
  assert.deepEqual(ids(refreshed.body), [runs[5].runId, runs[0].runId, runs[3].runId], "in the asked order; a missing id is left out");
  assert.deepEqual(refreshed.body.runs.map((run) => run.status), ["queued", "succeeded", "queued"]);
  assert.equal((await get(`ids=${Array.from({ length: 121 }, () => randomUUID()).join(",")}`)).status, 400);
  assert.equal((await get("ids=not-an-id")).body.code, "query-invalid");
  const counted = await get("fields=tile&q=status:queued&count=1&limit=2");
  assert.equal(counted.body.total, 4);
  assert.equal(counted.body.runs.length, 2);
  const tile = counted.body.runs[0];
  /* trashedAt and purgedAt (2026-09-28, the Lab's Trash): a row read by ids= says whether it is in the Trash or deleted. */
  assert.deepEqual(Object.keys(tile).sort(), ["chainId", "children", "createdAt", "finishedAt", "hasNote", "lastError", "mode", "output", "packageId", "parentRunId", "promptBytes", "promptCut", "promptPreview", "purgedAt", "relation", "runId", "seed", "settledAt", "starred", "startedAt", "status", "tags", "trashedAt", "variedKnob", "verdicts"]);
});

test("the slim tile centres its 280-character preview on the first match, cut on a code point", async () => {
  clear();
  const long = `${"😀 lead ".repeat(60)}the SEAM glows${" tail".repeat(80)}`;
  const run = add({ prompt: long });
  const [tile] = (await get(`fields=tile&q=seam&limit=1`)).body.runs;
  assert.equal(tile.runId, run.runId);
  assert.ok(Array.from(tile.promptPreview).length <= 280);
  assert.ok(tile.promptPreview.includes("the SEAM glows"));
  assert.deepEqual(tile.promptCut, { start: true, end: true });
  assert.equal(tile.promptBytes, Buffer.byteLength(long));
  assert.ok(!/\uD83D$/.test(tile.promptPreview) && !/^\uDE00/.test(tile.promptPreview), "never half an emoji");
});

test("13. the keyset index exists and a page uses it", async () => {
  const indexes = db.prepare("PRAGMA index_list(lab_runs)").all().map((row) => row.name);
  assert.ok(indexes.includes("idx_lab_runs_created_run"), indexes.join(", "));
  assert.ok(indexes.includes("idx_lab_runs_created"), "the old index stays");
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT lab.run_id FROM lab_runs AS lab JOIN cockpit_jobs AS run ON run.id = lab.run_id WHERE (lab.created_at, lab.run_id) < (?, ?) ORDER BY lab.created_at DESC, lab.run_id DESC LIMIT 121`).all("2026-09-28T00:00:00.000Z", "ffffffff-ffff-4fff-bfff-ffffffffffff").map((row) => row.detail).join(" | ");
  assert.match(plan, /idx_lab_runs_created_run/, plan);
});

test("14. a page asked for with gzip comes gzipped (a 120-tile page within 80 KB on the wire); a plain request stays plain", async () => {
  clear();
  for (let index = 0; index < 150; index += 1) add({ prompt: `take ${index}: the seam down the concrete begins to glow white, light pours out of the gap, and a ring of fog rolls outward across the flat` });
  const url = new URL("http://cockpit.test/api/lab/runs?fields=tile&takes=1&limit=120&tz=UTC");
  const browser = await route.GET({ nextUrl: url, headers: new Headers({ "accept-encoding": "gzip, deflate, br, zstd" }) });
  assert.equal(browser.headers.get("content-encoding"), "gzip");
  assert.equal(browser.headers.get("vary"), "accept-encoding");
  const wire = Buffer.from(await browser.arrayBuffer());
  const plainResponse = await route.GET({ nextUrl: url, headers: new Headers() });
  assert.equal(plainResponse.headers.get("content-encoding"), null, "no Accept-Encoding, no gzip: a script's request is answered as before");
  const plain = await plainResponse.text();
  assert.equal(gunzipSync(wire).toString("utf8"), plain, "the same JSON, byte for byte");
  assert.equal(JSON.parse(plain).runs.length, 120);
  assert.ok(wire.length <= 80 * 1024, `${wire.length} bytes on the wire`);
  assert.ok(wire.length < plain.length / 3, `${wire.length} of ${plain.length}`);
  const refused = await route.GET({ nextUrl: url, headers: new Headers({ "accept-encoding": "gzip;q=0, identity" }) });
  assert.equal(refused.headers.get("content-encoding"), null, "gzip;q=0 is a refusal");
  const small = await route.GET({ nextUrl: new URL("http://cockpit.test/api/lab/runs?fields=tile&limit=1"), headers: new Headers({ "accept-encoding": "gzip" }) });
  assert.equal(small.headers.get("content-encoding"), null, "a small body stays plain");
  const facetsRoute = await import("@/app/api/lab/runs/facets/route");
  const facets = await facetsRoute.GET({ nextUrl: new URL("http://cockpit.test/api/lab/runs/facets?takes=1&tz=UTC"), headers: new Headers({ "accept-encoding": "gzip" }) });
  const facetsBody = Buffer.from(await facets.arrayBuffer());
  const facetsJson = JSON.parse(facets.headers.get("content-encoding") === "gzip" ? gunzipSync(facetsBody).toString("utf8") : facetsBody.toString("utf8"));
  assert.equal(facetsJson.total, 150, "the facets decode the same way");
});
