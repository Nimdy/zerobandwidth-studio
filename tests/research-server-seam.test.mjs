/**
 * The server research seam (lib/research/server-extensions.ts) and the one route it feeds, /api/lab/research/[...path].
 * Generic: it names no research contributor. With no contributor switched on (the test defaults, and always in a public
 * installation) every research path is a 404, and a research GPU job type is unique per runner.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const RUNS = await import("@/lib/lab/lab-research-runs");
const SEAM = await import("@/lib/research/server-extensions");
const ROUTE = await import("@/app/api/lab/research/[...path]/route");

const ok = (body) => async () => Response.json(body);
const ROUTES = [
  { method: "GET", path: ["things"], handle: ok("list") },
  { method: "GET", path: ["things", ":id"], handle: ok("one") },
  { method: "POST", path: ["things"], handle: ok("make") },
];

test("a research route matches by method and exact segments; `:name` captures one segment", () => {
  assert.equal(RUNS.matchResearchHttpRoute(ROUTES, "GET", ["things"]).route, ROUTES[0]);
  const one = RUNS.matchResearchHttpRoute(ROUTES, "GET", ["things", "42"]);
  assert.equal(one.route, ROUTES[1]); assert.deepEqual({ ...one.params }, { id: "42" });
  assert.equal(RUNS.matchResearchHttpRoute(ROUTES, "POST", ["things"]).route, ROUTES[2]);
  for (const [method, segments] of [["GET", []], ["GET", ["thing"]], ["GET", ["things", "42", "x"]], ["POST", ["things", "42"]], ["DELETE", ["things"]]]) {
    assert.equal(RUNS.matchResearchHttpRoute(ROUTES, method, segments), null, `${method} ${segments.join("/")}`);
  }
});

test("switched off, no research route answers and every research job type has one runner", async () => {
  assert.deepEqual([...SEAM.RESEARCH_HTTP_ROUTES], []);
  const types = SEAM.RESEARCH_GPU_JOB_RUNNERS.map((runner) => runner.resourceType);
  assert.equal(new Set(types).size, types.length);
  for (const runner of SEAM.RESEARCH_GPU_JOB_RUNNERS) assert.equal(typeof runner.run, "function");
  for (const method of ["GET", "POST"]) {
    const response = await ROUTE[method](new Request("http://127.0.0.1/api/lab/research/anything", { method, ...(method === "POST" ? { body: "{}", headers: { "content-type": "application/json" } } : {}) }),
      { params: Promise.resolve({ path: ["anything"] }) });
    assert.equal(response.status, 404, method);
    assert.match((await response.json()).error, /No research route answers here/);
  }
});
