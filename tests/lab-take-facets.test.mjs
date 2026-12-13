/**
 * THE RUNS BROWSER'S FACETS: DISJUNCTIVE, EXACT, AND IN THE VIEWER'S DAYS.
 *
 * With `mode:i2v starred`, the Tool facet still says how many t2v and image
 * takes are starred (it leaves out its own group, and only its own); `total`
 * is the union of every page of the same search; and each day's count is
 * exactly what that day's section loads with [dayStart, nextDayStart) in
 * America/New_York, across the 2026-11-01 25-hour day. Break-test: count the
 * mode facet with the mode term applied; the disjunctive case goes red.
 *
 * Review, 2026-09-28: a picker's lock is counted exactly as the pages apply
 * it (break-test: drop the lock from the facets' SQL); a search that finds
 * nothing keeps every engine and lane of the universe at 0 (break-test: list
 * only the counted ones), names the words no take has, and offers the
 * searches that would find takes: a word read as seed:, mode: or pkg:, the
 * search without the absent words, or without them and one more (break-test:
 * never drop one more).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const facetsRoute = await import("@/app/api/lab/runs/facets/route");
const runsRoute = await import("@/app/api/lab/runs/route");
const { labZonedDayBounds } = await import("@/lib/lab/lab-take-time");
const { cockpitDb } = await import("@/lib/server/sqlite");

const facets = async (query) => {
  const response = await facetsRoute.GET({ nextUrl: new URL(`http://cockpit.test/api/lab/runs/facets?${query}`) });
  return { status: response.status, body: await response.json() };
};
const runs = async (query) => (await (await runsRoute.GET({ nextUrl: new URL(`http://cockpit.test/api/lab/runs?${query}`) })).json());
const sha = (text) => createHash("sha256").update(text).digest("hex");

const db = cockpitDb();
const insertJob = db.prepare(`INSERT INTO cockpit_jobs (id, kind, job_class, status, project_id, resource_type, resource_id, payload_json, result_json, created_at, updated_at)
  VALUES (?, 'lab-test', 'test', ?, '__library__', 'lab-run', ?, '{}', '{}', ?, ?)`);
const insertRun = db.prepare(`INSERT INTO lab_runs (run_id, mode, package_id, source_sha256, prompt, seed, parent_run_id, relation, starred, tags_json, note, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`);
function add({ mode = "i2v", packageId = "ltx25-lab-i2v-two-stage", status = "succeeded", starred = false, tags = [], note = "", parent = null, relation = null, createdAt, prompt = "the seam glows" }) {
  const runId = randomUUID();
  insertJob.run(runId, status, runId, createdAt, createdAt);
  insertRun.run(runId, mode, packageId, sha(runId), prompt, parent, relation, starred ? 1 : 0, JSON.stringify(tags), note, createdAt, createdAt);
  return runId;
}

/* 240 takes across New York's 2026-11-01 (25 hours) and the days around it, every combination of the facets. */
const PACKAGES = { i2v: ["ltx25-lab-i2v-two-stage", "ltx25-lab-prism-i2v-two-stage", "ltx25-lab-prism-i2v-two-stage-breaktest"], t2v: ["ltx25-lab-t2v-two-stage"], image: ["z-image-turbo", "flux2-klein-4b"] };
const MODES = ["i2v", "t2v", "image"];
const start = Date.parse("2026-10-31T02:00:00.000Z");
const made = [];
for (let index = 0; index < 240; index += 1) {
  const mode = MODES[index % 3];
  const row = {
    mode, packageId: PACKAGES[mode][Math.floor(index / 3) % PACKAGES[mode].length], status: index % 11 === 0 ? "queued" : index % 13 === 0 ? "failed" : "succeeded",
    starred: index % 4 === 0, tags: index % 5 === 0 ? ["Keeper"] : index % 7 === 0 ? ["fog", "keeper"] : [], note: index % 9 === 0 ? "hands clean" : "",
    createdAt: new Date(start + index * 17 * 60_000).toISOString(),
  };
  row.runId = add(row);
  made.push(row);
}

test("disjunctive: with mode:i2v starred, the Tool facet is every tool's count under starred alone", async () => {
  const both = (await facets("q=mode:i2v starred&takes=1")).body;
  const starredOnly = (await facets("q=starred&takes=1")).body;
  const byMode = (entries) => Object.fromEntries(entries.map((entry) => [entry.value, entry.count]));
  assert.deepEqual(byMode(both.facets.mode), byMode(starredOnly.facets.mode));
  for (const mode of MODES) assert.equal(byMode(both.facets.mode)[mode], made.filter((row) => row.mode === mode && row.starred).length, mode);
  assert.equal(byMode(both.facets.mode).upscale, 0, "a tool with none is still listed, at zero");
  assert.deepEqual(both.facets.starred, { yes: made.filter((row) => row.mode === "i2v" && row.starred).length, no: made.filter((row) => row.mode === "i2v" && !row.starred).length }, "and Starred leaves out only its own term");
  assert.equal(both.total, made.filter((row) => row.mode === "i2v" && row.starred).length);
  const statusDisjunctive = (await facets("q=status:failed mode:image&takes=1")).body;
  assert.equal(statusDisjunctive.facets.status.find((entry) => entry.value === "succeeded").count, made.filter((row) => row.mode === "image" && row.status === "succeeded").length);
  const tagged = (await facets("q=tag:keeper&takes=1")).body;
  assert.equal(tagged.facets.tags.find((entry) => entry.value === "keeper").count, made.filter((row) => row.tags.some((tag) => tag.toLowerCase() === "keeper")).length);
  assert.equal(tagged.facets.untagged, made.filter((row) => !row.tags.length).length, "Untagged is counted with the tag term left out");
  const lanes = Object.fromEntries((await facets("takes=1")).body.facets.lane.map((entry) => [entry.value, entry]));
  assert.deepEqual(lanes.breaktest.packages, ["ltx25-lab-prism-i2v-two-stage-breaktest"]);
  assert.equal(lanes.prism.count, made.filter((row) => row.packageId === "ltx25-lab-prism-i2v-two-stage").length);
  assert.equal((await facets("q=mdoe:i2v")).status, 400);
});

test("total is the union of every page of the same search, and inFlight its active rows", async () => {
  const query = "q=-mode:image -status:failed&takes=1&tz=America/New_York";
  const counted = (await facets(query)).body;
  const seen = [];
  let cursor = null;
  do {
    const page = await runs(`${query}&fields=tile&limit=13${cursor ? `&cursor=${cursor}` : ""}`);
    seen.push(...page.runs.map((run) => run.runId));
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(new Set(seen).size, seen.length);
  assert.equal(counted.total, seen.length);
  assert.equal(counted.total, made.filter((row) => row.mode !== "image" && row.status !== "failed").length);
  assert.equal(counted.inFlight, made.filter((row) => row.mode !== "image" && row.status === "queued").length);
  assert.equal(counted.universe, made.length, "the universe is the scope with no other term");
  const locked = (await facets("lock=is:succeeded&q=mode:i2v&takes=1")).body;
  assert.equal(locked.universe, made.filter((row) => row.status === "succeeded").length, "a picker's lock is part of its universe");
  const head = (await runs(`${query}&fields=tile&since=${counted.head}`));
  assert.deepEqual(head.runs, [], "the facets' head cursor is the newest match: nothing is newer");
});

test("each day's count is exactly what its section loads in New York, across the 25-hour 2026-11-01", async () => {
  const counted = (await facets("takes=1&tz=America/New_York")).body;
  assert.ok(counted.days.some((entry) => entry.day === "2026-11-01"), counted.days.map((entry) => entry.day).join(","));
  assert.deepEqual(counted.days.map((entry) => entry.day), [...counted.days.map((entry) => entry.day)].sort().reverse(), "newest first");
  let sum = 0;
  for (const { day, count } of counted.days) {
    const { from, to } = labZonedDayBounds(day, "America/New_York");
    const section = await runs(`takes=1&tz=America/New_York&fields=tile&limit=500&count=1&from=${from}&to=${to}`);
    assert.equal(section.total, count, `${day}: the section holds what the facet counted`);
    assert.equal(section.runs.length, count);
    sum += count;
  }
  assert.equal(sum, counted.total);
  const long = counted.days.find((entry) => entry.day === "2026-11-01");
  const utcDays = (await facets("takes=1&tz=UTC")).body.days;
  assert.notDeepEqual(utcDays, counted.days, "the same rows fall on other days in UTC");
  assert.equal(long.count, made.filter((row) => { const at = Date.parse(row.createdAt); return at >= Date.parse("2026-11-01T04:00:00.000Z") && at < Date.parse("2026-11-02T05:00:00.000Z"); }).length);
  assert.equal((await facets("tz=Mars/Olympus")).body.code, "tz-invalid");
});

test("a picker's lock is counted in the facets exactly as the pages apply it", async () => {
  for (const q of ["", "mode:i2v", "starred", "-status:queued"]) {
    const lock = "is:succeeded";
    const counted = (await facets(`lock=${lock}&q=${encodeURIComponent(q)}&takes=1&tz=UTC`)).body;
    const listed = await runs(`lock=${lock}&q=${encodeURIComponent(q)}&takes=1&tz=UTC&fields=tile&limit=1&count=1`);
    assert.equal(counted.total, listed.total, `q=${q}: the facets' total is the pages' total`);
    assert.equal(counted.days.reduce((sum, entry) => sum + entry.count, 0), listed.total, `q=${q}: the day sections hold exactly what the pages hold`);
    assert.equal(counted.facets.status.find((entry) => entry.value === "queued").count, 0, `q=${q}: nothing the lock leaves out is counted`);
    const expected = made.filter((row) => row.status === "succeeded" && (q !== "mode:i2v" || row.mode === "i2v") && (q !== "starred" || row.starred));
    assert.equal(counted.total, expected.length, `q=${q}`);
  }
});

test("a search that finds nothing keeps every engine and lane at 0, and says which term emptied it and what would find takes", async () => {
  const at = new Date(start + 250 * 17 * 60_000).toISOString();
  const flooded = add({ mode: "image", packageId: "flux2-klein-base-4b-edit-two-reference", prompt: "a flooded platform at dusk", createdAt: at });
  db.prepare("UPDATE lab_runs SET seed = 424242 WHERE run_id = ?").run(flooded);
  const zero = (await facets(`q=${encodeURIComponent("nothing-matches-this")}&takes=1&tz=UTC`)).body;
  assert.equal(zero.total, 0);
  const engines = Object.fromEntries(zero.facets.package.map((entry) => [entry.value, entry.count]));
  for (const id of [...Object.values(PACKAGES).flat(), "flux2-klein-base-4b-edit-two-reference"]) assert.equal(engines[id], 0, `${id} stays listed at 0`);
  assert.ok(zero.facets.lane.length >= 4, `every lane stays listed (${zero.facets.lane.map((entry) => entry.value).join(", ")})`);
  assert.ok(zero.facets.lane.every((entry) => entry.count === 0 && entry.packages.length > 0));
  assert.deepEqual(zero.zero.absent.map((entry) => entry.text), ["nothing-matches-this"]);
  assert.deepEqual(zero.zero.hints, [], "nothing to offer for a word no take, tool or engine has");

  const hint = async (q) => (await facets(`q=${encodeURIComponent(q)}&takes=1&tz=UTC`)).body.zero;
  const klein = await hint("klein");
  assert.deepEqual(klein.absent.map((entry) => entry.text), ["klein"]);
  assert.deepEqual(klein.hints.map((entry) => [entry.kind, entry.q, entry.count]), [["pkg", "pkg:klein", made.filter((row) => row.packageId.includes("klein")).length + 1]]);
  const tool = await hint("i2v");
  assert.deepEqual(tool.hints.map((entry) => [entry.q, entry.count]), [["mode:i2v", made.filter((row) => row.mode === "i2v").length]]);
  const seedWords = await hint("seed 424242");
  assert.deepEqual(seedWords.absent.map((entry) => entry.text), ["seed"]);
  assert.deepEqual(seedWords.hints.map((entry) => [entry.label, entry.q, entry.count]), [["without “seed”", "424242", 1]]);
  const lastWeek = await hint("flooded platform last week");
  assert.deepEqual(lastWeek.absent.map((entry) => entry.text), ["last", "week"]);
  assert.deepEqual(lastWeek.hints.map((entry) => [entry.label, entry.q, entry.count]), [["without “last”, “week”", "flooded platform", 1]]);
  const stillNothing = await hint("flooded platform seam week");
  assert.deepEqual(stillNothing.absent.map((entry) => entry.text), ["week"]);
  assert.deepEqual(stillNothing.hints.map((entry) => [entry.label, entry.q, entry.count]), [["without “week”, “seam”", "flooded platform", 1]], "without the absent word the rest still finds none, so one more goes too");
  const together = await hint("flooded seam");
  assert.deepEqual(together.absent, [], "each word finds takes alone");
  assert.deepEqual(together.hints.map((entry) => entry.q).sort(), ["flooded", "seam"], "so the search without either one is offered");
  assert.equal((await facets("q=seam&takes=1")).body.zero, undefined, "a search that finds takes carries no zero help");
});
