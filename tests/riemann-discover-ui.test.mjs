/**
 * RIEMANN LAB · DISCOVER (the default view, 2026-12-02).
 *
 * Held here: the live sketches are the Lab's own operators (the sieve, ζ, Z(t)) and agree with the published values;
 * every measured reading comes from a governed run's record (published counts are compared only at exact powers of
 * ten, a round trip is identical only when the fingerprints are); a guided design is exactly the custom-research
 * request the Experiments designer builds; and, rendered with mocked routes, Discover mounts read-only, says what was
 * not measured instead of drawing it, and every Run sends exactly the request it shows, through the existing routes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const discover = await import("@/lib/riemann/ui/discover");
const customFlow = await import("@/lib/riemann/ui/custom-flow");
const { ZETA_ZERO_ORDINATES } = await import("@/lib/riemann/sources/reference-data");
const { THEOREMS } = await import("@/lib/riemann/sources/theorems");

const DISCOVER_CLIENT_MODULES = [
  "@/components/rnd/riemann/riemann-lab", "@/components/rnd/riemann/use-riemann-lab", "@/components/rnd/riemann/riemann-kit",
  "@/components/rnd/riemann/riemann-atlas", "@/components/rnd/riemann/riemann-atlas-arith", "@/components/rnd/riemann/use-riemann-atlas",
  "@/components/rnd/riemann/use-riemann-results", "@/components/rnd/riemann/riemann-discover", "@/components/rnd/riemann/riemann-discover-kit",
  "@/components/rnd/riemann/riemann-discover-math", "@/components/rnd/riemann/riemann-discover-data", "@/components/rnd/riemann/riemann-discover-claims",
  "@/components/rnd/riemann/riemann-discover-keys",
];

const PRIME_RUN = "b2b2b2b2-5d6e-4f70-8a91-b2c3d4e5f607";
const NEW_RUN = "c3c3c3c3-5d6e-4f70-8a91-b2c3d4e5f607";
const PACK_RUN = "a4a4a4a4-5d6e-4f70-8a91-b2c3d4e5f607";
const RESTORE_RUN = "a5a5a5a5-5d6e-4f70-8a91-b2c3d4e5f607";
const DESIGN_RUN = "a6a6a6a6-5d6e-4f70-8a91-b2c3d4e5f607";
const REVISION = "a7a7a7a7-5d6e-4f70-8a91-b2c3d4e5f607";
const SOURCE = { artifactId: "11111111-2222-4333-8444-555555555555", sha256: "d".repeat(64), byteLength: "1536", kind: "opaque-source", owner: "riemann", createdAt: "2026-12-02T10:00:00Z", label: "notes.txt", provenance: null };
const CONTAINER = { artifactId: "22222222-2222-4333-8444-555555555555", sha256: "e".repeat(64), byteLength: "700", kind: "zre", owner: "riemann" };
const RESTORED = { artifactId: "33333333-2222-4333-8444-555555555555", sha256: "d".repeat(64), byteLength: "1536", kind: "restored-file", owner: "riemann" };

// ── The sketches and readings (pure) ──────────────────────────────────────────────────────────────────────────────

test("the prime sketch is the Lab's own sieve: exact counts, the first primes, and the largest gap", () => {
  const sketch = discover.primeSketch(10000);
  assert.equal(sketch.count, 1229);
  assert.deepEqual(sketch.first.slice(0, 10), [2, 3, 5, 7, 11, 13, 17, 19, 23, 29]);
  assert.deepEqual(sketch.largestGap, { gap: 36, after: 9551 });
  assert.equal(discover.primeSketch(1_000_000).count, 78498);
  assert.equal(discover.primeSketch(5e9).limit, 1_000_000, "the browser sketch stops at a million; the governed run goes further");
  assert.equal(sketch.staircase.at(-1)[1], 1229, "the staircase ends at the count");
  assert.ok(sketch.staircase.length <= 245, "thinned for drawing");
  assert.ok(discover.PRIME_SKETCH_STOPS.includes(discover.PRIME_SKETCH_DEFAULT), "the default is a slider stop");
});

test("the zeta sketches agree with the published values: ζ(2) = π²/6, and Z(t) crosses zero at the published zeros", () => {
  const two = discover.zetaSumSketch(2);
  assert.ok(Math.abs(two.limit - Math.PI ** 2 / 6) < 1e-12);
  assert.ok(two.sums[0] === 1 && two.sums.every((value, i) => i === 0 || value > two.sums[i - 1]), "partial sums grow toward the limit");
  assert.equal(discover.zetaSumSketch(1).limit, null, "the harmonic series has no finite value");
  const hardy = discover.hardySketch(50);
  const published = ZETA_ZERO_ORDINATES.values.filter((row) => Number(row.ordinate) < 50).map((row) => Number(row.ordinate));
  assert.equal(hardy.crossings.length, published.length, "every published zero below 50 is a sign change, and nothing else is");
  hardy.crossings.forEach((t, i) => assert.ok(Math.abs(t - published[i]) < 0.1, `zero ${i + 1}: ${t} vs ${published[i]}`));
  assert.ok(Math.abs(hardy.expected - 10) < 1, "N(50) ≈ 10 by the smooth count");
});

test("measured readings: published counts compared only at exact powers of ten; prediction errors signed; a round trip is identical only by equal fingerprints", () => {
  const layer = { runId: PRIME_RUN, rows: [{ x: 1000, pi: 168, li: 177.6, r: 168.4 }, { x: 10009, pi: 1231, li: 1248, r: 1229 }, { x: 100000, pi: 9592, li: 9629.8, r: 9587.4 }].map((row) => ({ ...row, psiLo: 0, psiHi: 0, bandLo: null, bandHi: null })) };
  const rows = discover.primeReadings(layer);
  assert.deepEqual(rows.map((row) => [row.x, row.published?.agrees ?? null]), [[1000, true], [10009, null], [100000, true]], "10,009 is not 10⁴, so nothing is compared there");
  assert.equal(discover.primeReadings({ runId: PRIME_RUN, rows: [{ x: 1000, pi: 167, li: 1, r: 1, psiLo: 0, psiHi: 0, bandLo: null, bandHi: null }] })[0].published.agrees, false, "a wrong count is shown as wrong");
  assert.equal(discover.percentError(110, 100), "+10.0 %");
  assert.equal(discover.percentError(99.5, 100), "-0.50 %");
  assert.equal(discover.percentError(1, 0), "—", "no relative error of nothing");
  const pack = { input: { artifactId: SOURCE.artifactId, sha256: SOURCE.sha256, byteLength: "1536" } };
  assert.deepEqual(discover.roundTrip(pack, { state: "completed", output: RESTORED }), { state: "identical", sha256: SOURCE.sha256 });
  assert.equal(discover.roundTrip(pack, { state: "completed", output: { ...RESTORED, sha256: "f".repeat(64) } }).state, "different");
  assert.equal(discover.roundTrip(pack, { state: "running", output: null }).state, "unknown", "a restore not yet finished decides nothing");
  assert.equal(discover.roundTrip({ input: null }, { state: "completed", output: RESTORED }).state, "unknown", "no recorded source fingerprint, no verdict");
});

test("every guided design is a valid custom-research request on a registered operator, within the operator's own bounds", () => {
  for (const template of discover.DESIGN_TEMPLATES) {
    const spec = discover.designParameter(template);
    assert.ok(spec, `${template.operatorId}: its slider moves a real integer parameter`);
    const id = discover.designId(template, "Ab12-Z9");
    assert.match(id, /^U-discover-[a-z]+-ab12z9$/);
    for (const value of [spec.min, spec.defaultValue, spec.max]) {
      const form = discover.designForm(template, value, { id, title: template.question, statement: template.plain });
      const built = customFlow.buildCustomRequest(form);
      assert.ok(built.ok, `${template.operatorId} at ${value}: ${built.ok ? "" : built.problems.join(" ")}`);
      assert.equal(built.request.custom.method, "operator");
      assert.equal(built.request.custom.operatorId, template.operatorId);
      assert.equal(built.request.custom.parameters[template.parameter], value);
      assert.deepEqual(built.request.custom.criteria.map((c) => c.metric), customFlow.defaultCriteria("operator", template.operatorId).map((c) => c.metric), "the operator's own default criteria");
    }
    const outside = customFlow.buildCustomRequest(discover.designForm(template, spec.max + 1, { id, title: "t", statement: "s" }));
    assert.equal(outside.ok, false, `${template.operatorId}: beyond the operator's bound is refused before sending`);
  }
});

test("the guides are nine, in order, each with a question and a reason in ordinary words; an unknown guide opens the first", () => {
  assert.deepEqual(discover.GUIDES.map((g) => g.id), [...links.GUIDE_IDS]);
  for (const guide of discover.GUIDES) {
    assert.match(guide.question, /\?$/, guide.id);
    assert.ok(guide.why.length > 60, guide.id);
  }
  assert.equal(discover.guideOf("nope").id, "primes");
});

// ── Rendered ──────────────────────────────────────────────────────────────────────────────────────────────────────

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const capabilities = () => ({
  apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "restore", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", available: true, levels: [1, 3, 9] }],
  envelope: { available: false, reason: "age is not installed" }, fixtures: { available: true },
  experiments: { lanes: [{ hypothesisId: "H-GAP-1", available: true, kind: "frozen-protocol" }] },
  computations: {
    zetaZeros: { available: true, reason: null },
    zetaDomain: { available: true, reason: null, limits: { sigma: [0, 4], tAbsMax: 1000, minSide: 16, maxSide: 512, maxCells: 262144 } },
    hardyZ: { available: true, reason: null, limits: { t: [0, 10000], minSamples: 64, maxSamples: 20000 } },
    primeCounting: { available: true, reason: null, limits: { minXMax: "100", maxXMax: "1000000000", minSamples: 32, maxSamples: 2000 } },
  },
});
const primeLayer = () => ({ kind: "prime-counting", runId: PRIME_RUN, rows: [[100, 25, 30.1, 25.7], [1000, 168, 177.6, 168.4], [10000, 1229, 1246.1, 1226.9], [100000, 9592, 9629.8, 9587.4]].map(([x, pi, li, r]) => ({ x, pi, li, r, psiLo: x - 3, psiHi: x - 2.9, bandLo: null, bandHi: null })) });
const computed = (withPrimes) => ({
  apiVersion: "riemann-api/v1", requestId: "r", zeros: null, domain: null, hardyZ: null, primeCounts: null,
  primeCounting: withPrimes ? { runId: PRIME_RUN, completedAt: "2026-12-02T10:00:00Z", xMax: 100000, samples: 4, layerUrl: `/api/riemann/atlas/layers/${PRIME_RUN}` } : null,
});
const runBase = { schema: "riemann-run-view/v1", jobId: NEW_RUN, attemptId: NEW_RUN, specSha256: "e".repeat(64), revision: 1, processedBytes: "0", totalBytes: "1", receiptId: null, reason: null, createdAt: "2026-12-02T10:00:00Z", updatedAt: "2026-12-02T10:00:00Z", stopRequested: false };

async function mountDiscover({ search, routes }) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: DISCOVER_CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const draw = () => runtime.render(RiemannLab, { initial: links.parseRiemannLink(new URLSearchParams(search)) });
  const lab = { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
  await settle(lab);
  return lab;
}
async function settle(lab) {
  for (let i = 0; i < 4; i += 1) { lab.draw(); await lab.runtime.flushEffects(); for (let j = 0; j < 8; j += 1) await new Promise((resolve) => setImmediate(resolve)); }
}
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
const button = (tree, label) => renderedNodes(tree, (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label)[0];
const writes = (lab) => lab.requests.filter((request) => request.method !== "GET");

const readRoutes = ({ withPrimes = false, runs = [], extra = () => null } = {}) => (method, url, init) => {
  const handled = extra(method, url, init);
  if (handled) return handled;
  if (method !== "GET") return respond(405, { error: { code: "METHOD", message: "not mocked" } });
  if (url === "/api/riemann/capabilities") return respond(200, capabilities());
  if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: runs, nextCursor: null });
  if (url === "/api/riemann/atlas/computed") return respond(200, computed(withPrimes));
  if (url === `/api/riemann/atlas/layers/${PRIME_RUN}`) return respond(200, { layer: primeLayer() });
  if (url.startsWith("/api/riemann/artifacts?kind=opaque-source")) return respond(200, { items: [SOURCE], nextCursor: null });
  return respond(200, { items: [] });
};

test("Discover opens on its first question, reads only GETs, offers the real computation, and says nothing was measured", async () => {
  const lab = await mountDiscover({ search: "", routes: readRoutes() });
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    assert.deepEqual(writes(lab), [], "mounting writes nothing");
    assert.match(text, /Question 1 of 9/);
    assert.match(text, /How are the prime numbers spread out\?/);
    assert.match(text, /Nothing has been counted on this installation yet/);
    assert.doesNotMatch(text, /(^|[^\d,.])0 bytes|NaN|undefined/);
    const rail = renderedNodes(tree, (node) => node.type === "nav" && node.props["aria-label"] === "Questions to explore")[0];
    assert.equal(renderedNodes(rail, (node) => node.type === "li").length, 9, "nine questions in the rail (the ninth, keys, 2026-12-03)");
    assert.ok(button(tree, "Run it on this machine"), "the governed computation is offered");
    assert.match(text, /Exact request/, "the exact request is one disclosure away");
    const exact = renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Exact computation request")[0];
    assert.deepEqual(JSON.parse(renderedText(exact).split("\n\n")[1]), { apiVersion: "riemann-api/v1", kind: "prime-counting", xMax: "10000000", samples: 400 });
    const tabs = renderedNodes(tree, (node) => node.props?.role === "tab");
    assert.equal(tabs.find((tab) => tab.props["aria-selected"]).props.id, "riemann-view-tab-discover");
  } finally { lab.restore(); }
});

test("Run sends exactly the shown computation once under its key, and a measured count is read from the run's layer and compared with the published one", async () => {
  let admitted = null;
  const lab = await mountDiscover({
    search: "", routes: readRoutes({
      withPrimes: true,
      extra: (method, url, init) => {
        if (method === "POST" && url === "/api/riemann/computations") { admitted = { body: JSON.parse(init.body), key: init.headers["idempotency-key"] }; return respond(202, { run: { ...runBase, runId: NEW_RUN, state: "queued", computation: "prime-counting", output: null } }); }
        if (url === `/api/riemann/runs/${NEW_RUN}`) return respond(200, { run: { ...runBase, runId: NEW_RUN, state: "running", computation: "prime-counting", output: null } });
        if (url.startsWith(`/api/riemann/runs/${NEW_RUN}/events`)) return respond(200, { items: [], nextSequence: null, terminal: false });
        return null;
      },
    }),
  });
  try {
    let text = textOf(lab.draw());
    assert.match(text, /Primes \(measured\)/);
    assert.match(text, /10,000 1,229 8\.1 ✓ same/, "the measured count at exactly 10⁴ matches the published one");
    await clickRendered(button(lab.draw(), "Run it on this machine"));
    await settle(lab);
    assert.deepEqual(admitted.body, { apiVersion: "riemann-api/v1", kind: "prime-counting", xMax: "10000000", samples: 400 });
    assert.match(admitted.key, /^[\x21-\x7e]{16,128}$/);
    assert.equal(writes(lab).length, 1, "one admission");
    text = textOf(lab.draw());
    assert.match(text, /Running/i, "the run is monitored in place");
  } finally { lab.restore(); }
});

test("moving to another question keeps the address canonical, and each math guide draws its live sketch", async () => {
  const lab = await mountDiscover({ search: "", routes: readRoutes() });
  try {
    await clickRendered(renderedNodes(lab.draw(), (node) => node.type === "button" && /The zeta function/.test(renderedText(node)))[0]);
    assert.deepEqual(lab.runtime.navigation.at(-1), { method: "replace", args: ["/rnd/riemann?view=discover&guide=zeta", { scroll: false }] });
  } finally { lab.restore(); }
  for (const [guide, pattern] of [["zeta", /ζ ?\( ?2\.00 ?\) = 1\.644934067/], ["zeros", /found 10 places below height 50/], ["predictions", /At 1,000,000 the guess x \/ ln x is 7\.\d % too low/]]) {
    const view = await mountDiscover({ search: `view=discover&guide=${guide}`, routes: readRoutes() });
    try {
      const text = textOf(view.draw());
      assert.match(text, pattern, guide);
      assert.match(text, /Live sketch: drawn in your browser/, `${guide}: the sketch says what it is`);
      assert.deepEqual(writes(view), [], `${guide}: read-only`);
    } finally { view.restore(); }
  }
});

test("the round trip packs the chosen file, restores the container into a new file, and calls it identical only when the fingerprints match", async () => {
  const posted = [];
  let packState = "queued";
  let restoreState = "queued";
  const packRun = () => ({ ...runBase, runId: PACK_RUN, state: packState, operation: "pack", input: { artifactId: SOURCE.artifactId, sha256: SOURCE.sha256, byteLength: SOURCE.byteLength }, output: packState === "completed" ? CONTAINER : null, evidence: packState === "completed" ? { integrity: "passed", bitExactRoundTrip: "passed", envelopeAuthentication: "not_applicable" } : {} });
  const restoreRun = () => ({ ...runBase, runId: RESTORE_RUN, state: restoreState, operation: "restore", input: { artifactId: CONTAINER.artifactId, sha256: CONTAINER.sha256, byteLength: CONTAINER.byteLength, kind: "zre" }, output: restoreState === "completed" ? RESTORED : null, evidence: {} });
  const lab = await mountDiscover({
    search: "view=discover&guide=roundtrip", routes: readRoutes({
      extra: (method, url, init) => {
        if (method === "POST" && url === "/api/riemann/runs") {
          const body = JSON.parse(init.body);
          posted.push({ body, key: init.headers["idempotency-key"] });
          return respond(202, { run: body.operation === "pack" ? packRun() : restoreRun() });
        }
        if (method === "GET" && url.startsWith("/api/riemann/runs?")) return respond(200, { items: posted.map((p) => (p.body.operation === "pack" ? packRun() : restoreRun())).reverse(), nextCursor: null });
        if (url === `/api/riemann/runs/${PACK_RUN}`) return respond(200, { run: packRun() });
        if (url === `/api/riemann/runs/${RESTORE_RUN}`) return respond(200, { run: restoreRun() });
        if (url.includes("/events")) return respond(200, { items: [], nextSequence: null, terminal: true });
        return null;
      },
    }),
  });
  try {
    let tree = lab.draw();
    const select = renderedNodes(tree, (node) => node.type === "select")[0];
    select.props.onChange({ currentTarget: { value: SOURCE.artifactId } });
    await settle(lab);
    assert.match(textOf(lab.draw()), /Chosen: notes\.txt ?, 1,536 bytes/);
    assert.equal(button(lab.draw(), "Restore it").props.disabled, true, "nothing to restore before a pack");
    packState = "completed"; // the mocked worker finishes at once, so no poll interval is waited on
    await clickRendered(button(lab.draw(), "Pack it"));
    assert.deepEqual(posted[0].body, { apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: SOURCE.artifactId, expectedSha256: SOURCE.sha256 }, codec: { codecId: "zstd/v1", level: 3 } });
    await settle(lab);
    tree = lab.draw();
    assert.match(textOf(tree), /The pack already decoded its own container/, "the pack's own check is said before any restore");
    restoreState = "completed";
    await clickRendered(button(tree, "Restore it"));
    assert.deepEqual(posted[1].body, { apiVersion: "riemann-api/v1", operation: "restore", input: { artifactId: CONTAINER.artifactId, expectedSha256: CONTAINER.sha256 } });
    assert.notEqual(posted[0].key, posted[1].key, "each admission has its own key");
    await settle(lab);
    const text = textOf(lab.draw());
    assert.match(text, /Identical, byte for byte\./);
    assert.match(text, new RegExp(SOURCE.sha256));
    assert.equal(writes(lab).length, 2, "one pack and one restore, nothing else");
  } finally { lab.restore(); }
});

test("a guided design is checked (preview, writes nothing), frozen with exactly that body, then run; and the claims question invents no verdict", async () => {
  const calls = [];
  const lab = await mountDiscover({
    search: "view=discover&guide=design", routes: readRoutes({
      extra: (method, url, init) => {
        if (method === "POST" && url === "/api/riemann/experiments") {
          const body = JSON.parse(init.body);
          calls.push({ step: body.preview ? "preview" : "freeze", body, key: init.headers["idempotency-key"] ?? null });
          return body.preview ? respond(200, { preview: { revisions: [{ configSha256: "c".repeat(64), existingRevisionId: null }] } }) : respond(201, { experimentRevisions: [{ experimentRevisionId: REVISION, configSha256: "c".repeat(64) }] });
        }
        if (method === "POST" && url === `/api/riemann/experiments/${REVISION}/runs`) { calls.push({ step: "run", body: JSON.parse(init.body), key: init.headers["idempotency-key"] }); return respond(202, { run: { ...runBase, runId: DESIGN_RUN, state: "queued", output: null } }); }
        if (url === `/api/riemann/runs/${DESIGN_RUN}`) return respond(200, { run: { ...runBase, runId: DESIGN_RUN, state: "running", output: null } });
        if (url.includes("/events")) return respond(200, { items: [], nextSequence: null, terminal: false });
        return null;
      },
    }),
  });
  try {
    const text = textOf(lab.draw());
    assert.match(text, /Is there always a prime soon after any number\?/);
    await clickRendered(button(lab.draw(), "Freeze and run"));
    await settle(lab);
    assert.deepEqual(calls.map((c) => c.step), ["preview", "freeze", "run"]);
    const { preview: flag, ...previewed } = calls[0].body;
    assert.equal(flag, true);
    assert.equal(calls[0].key, null, "the preview writes nothing and needs no key");
    assert.deepEqual(calls[1].body, previewed, "the freeze sends exactly the previewed body");
    assert.ok(calls[1].key, "the freeze is sent under its own key");
    assert.equal(calls[1].body.custom.operatorId, "H-GAP-1");
    assert.match(calls[1].body.custom.hypothesis.id, /^U-discover-gap-[a-z0-9]{1,8}$/);
    assert.deepEqual(calls[2].body, { apiVersion: "riemann-api/v1" });
  } finally { lab.restore(); }

  const claims = await mountDiscover({ search: "view=discover&guide=claims", routes: readRoutes() });
  try {
    const text = textOf(claims.draw());
    for (const theorem of THEOREMS) assert.match(text, new RegExp(theorem.name), `${theorem.name} is listed from the registry`);
    assert.match(text, /Reported by its publishers/, "a publisher's report is called a report");
    assert.match(text, /Statement not reviewed/);
    assert.match(text, /Not checked here yet|recorded check/, "this installation's own check state, from its own results");
    assert.match(text, /H-MIKE-1[\s\S]*?incomplete · no verdict/, "a discontinued question is shown as incomplete, not as 'Not run here'");
    assert.match(text, /H-PQ-1[\s\S]*?recorded offline/, "a question recorded offline says so");
    const denial = "The Lab does not decide whether the Riemann Hypothesis is true.";
    assert.ok(text.includes(denial), "the page says the Lab does not decide RH");
    assert.doesNotMatch(text.replace(denial, ""), /RH (is|has been) (proved|true)|Riemann Hypothesis (is|has been) (proved|true)/i, "and never claims it either way");
    assert.deepEqual(writes(claims), [], "the claims question writes nothing");
  } finally { claims.restore(); }
});

test("compression makes a seeded sample with exactly the shown request, shows what its bytes look like, and packs it with the chosen effort", async () => {
  const SAMPLE = { artifactId: "44444444-2222-4333-8444-555555555555", sha256: "a".repeat(64), byteLength: "262144", kind: "opaque-source", owner: "riemann", provenance: { generator: "text-like" } };
  const posted = [];
  const packRun = { ...runBase, runId: PACK_RUN, state: "completed", operation: "pack", input: { artifactId: SAMPLE.artifactId, sha256: SAMPLE.sha256, byteLength: SAMPLE.byteLength }, output: { ...CONTAINER, byteLength: "65536" }, evidence: { integrity: "passed", bitExactRoundTrip: "passed", envelopeAuthentication: "not_applicable" } };
  const histogram = Array.from({ length: 256 }, (_, i) => (i >= 97 && i <= 122 ? 9000 : i === 32 ? 30000 : 0));
  const lab = await mountDiscover({
    search: "view=discover&guide=compression", routes: readRoutes({
      extra: (method, url, init) => {
        if (url === "/api/riemann/fixtures/generators") return respond(200, { items: [
          { generatorId: "random-uniform", version: 1, family: "random", description: "Seeded uniformly random bytes.", maxBytes: "16777216" },
          { generatorId: "text-like", version: 1, family: "text", description: "English-like words.", maxBytes: "16777216" },
          { generatorId: "constant-zero", version: 1, family: "constant", description: "All zero bytes.", maxBytes: "16777216" },
          { generatorId: "constant-byte", version: 1, family: "constant", description: "One seeded byte value repeated.", maxBytes: "16777216" },
          { generatorId: "adversarial-alt", version: 1, family: "adversarial", description: "Alternating 0x00 / 0xFF bytes.", maxBytes: "16777216" },
        ] });
        if (method === "POST" && url === "/api/riemann/fixtures") { posted.push({ url, body: JSON.parse(init.body), key: init.headers["idempotency-key"] }); return respond(201, { artifact: SAMPLE }); }
        if (url === `/api/riemann/artifacts/${SAMPLE.artifactId}/preview`) return respond(200, { kind: "byte-stats", byteStats: { histogram, entropyBitsPerByte: 4.2, zeroFraction: 0, printableFraction: 1 }, sample: { bytesRead: "262144", totalBytes: "262144", complete: true }, adapter: { detected: null, refusal: null } });
        if (method === "POST" && url === "/api/riemann/runs") { posted.push({ url, body: JSON.parse(init.body), key: init.headers["idempotency-key"] }); return respond(202, { run: packRun }); }
        if (method === "GET" && url.startsWith("/api/riemann/runs?")) return respond(200, { items: posted.some((p) => p.url === "/api/riemann/runs") ? [packRun] : [], nextCursor: null });
        if (url === `/api/riemann/runs/${PACK_RUN}`) return respond(200, { run: packRun });
        if (url.includes("/events")) return respond(200, { items: [], nextSequence: null, terminal: true });
        return null;
      },
    }),
  });
  try {
    let text = textOf(lab.draw());
    assert.match(text, /English-like words/, "the kinds of sample come from the generator list; text is chosen first");
    const kinds = renderedNodes(lab.draw(), (node) => node.props?.role === "radiogroup" && node.props["aria-label"] === "Kind of data")[0];
    assert.deepEqual(renderedNodes(kinds, (node) => node.type === "button").map((b) => renderedText(b).trim()), ["Text and logs", "Random noise", "Repeated bytes"], "a few plain kinds, one per family, in teaching order");
    const more = renderedNodes(lab.draw(), (node) => node.props?.role === "radiogroup" && node.props["aria-label"] === "More kinds of data")[0];
    assert.equal(renderedNodes(more, (node) => node.type === "button").length, 2, "every other generator stays reachable under More kinds");
    assert.match(text, /More kinds \( ?2 ?\)/);
    assert.deepEqual(writes(lab), [], "nothing is made before a press");
    await clickRendered(button(lab.draw(), "Make the sample"));
    await settle(lab);
    assert.deepEqual(posted[0].body, { apiVersion: "riemann-api/v1", generatorId: "text-like", seed: "1", byteLength: "262144" });
    assert.ok(posted[0].key, "under its own key");
    text = textOf(lab.draw());
    assert.match(text, /4\.200 bits per byte/, "the byte picture is the preview route's own reading");
    await clickRendered(renderedNodes(lab.draw(), (node) => node.type === "button" && node.props.role === "radio" && renderedText(node).trim() === "Zstd high")[0]);
    await clickRendered(button(lab.draw(), "Compress it"));
    await settle(lab);
    assert.deepEqual(posted[1].body, { apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: SAMPLE.artifactId, expectedSha256: SAMPLE.sha256 }, codec: { codecId: "zstd/v1", level: 9 } });
    text = textOf(lab.draw());
    assert.match(text, /75\.0 % saved/);
    assert.match(text, /Container integrity/);
    assert.match(text, /Exact restored bytes/);
    assert.equal(writes(lab).length, 2, "one sample and one pack");
  } finally { lab.restore(); }
});

test("uploading a file for the round trip goes through the Lab's own upload requests: reserve, then the file's own bytes", async () => {
  const UPLOAD = "55555555-2222-4333-8444-555555555555";
  const stored = { artifactId: "66666666-2222-4333-8444-555555555555", sha256: "b".repeat(64), byteLength: "5", kind: "opaque-source", owner: "riemann" };
  const sent = [];
  const lab = await mountDiscover({
    search: "view=discover&guide=roundtrip", routes: readRoutes({
      extra: (method, url, init) => {
        if (method === "POST" && url === "/api/riemann/uploads") { sent.push({ method, url, body: JSON.parse(init.body) }); return respond(201, { uploadId: UPLOAD }); }
        if (method === "PUT" && url === `/api/riemann/uploads/${UPLOAD}/bytes`) { sent.push({ method, url, body: init.body }); return respond(201, { artifact: stored }); }
        return null;
      },
    }),
  });
  try {
    const input = renderedNodes(lab.draw(), (node) => node.type === "input" && node.props.type === "file")[0];
    const file = new File(["hello"], "hello.txt", { type: "text/plain" });
    await input.props.onChange({ currentTarget: { files: [file], value: "C:\\fakepath\\hello.txt" } });
    await settle(lab);
    assert.deepEqual(sent.map((s) => [s.method, s.url]), [["POST", "/api/riemann/uploads"], ["PUT", `/api/riemann/uploads/${UPLOAD}/bytes`]]);
    assert.equal(sent[0].body.declaredBytes, "5");
    assert.equal(sent[1].body, file, "the file's own bytes are sent");
  } finally { lab.restore(); }
});
