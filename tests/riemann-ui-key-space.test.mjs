/**
 * RIEMANN LAB · THE KEY-SPACE QUESTION IN THE UI (H-CRYPTO-2 / H-ZK-4, 2026-12-03).
 *
 * Held here, rendered with every route intercepted: Discover's ninth question draws its live sketch from the Lab's own
 * engine in the browser and labels it so, sends exactly the governed key-space computation it shows, and reads what was
 * measured only from /atlas/computed's verified members; the Advanced workbench (Experiments, H-ZK-4) shows the recorded
 * certificates labelled as the offline run's, a row's "Verify here" sends exactly that set's certificate request, and
 * the row then shows this installation's own verified layer. Nothing is written on mount.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const keyUi = await import("@/lib/riemann/ui/key-space");
const CLIENT_MODULES = readdirSync(path.join(process.cwd(), "components/rnd/riemann"))
  .filter((name) => /\.tsx?$/.test(name)).map((name) => `@/components/rnd/riemann/${name.replace(/\.tsx?$/, "")}`);

const TOY_RUN = "d1d1d1d1-5d6e-4f70-8a91-b2c3d4e5f607";
const CERT_RUN = "d2d2d2d2-5d6e-4f70-8a91-b2c3d4e5f607";
const NEW_RUN = "d3d3d3d3-5d6e-4f70-8a91-b2c3d4e5f607";
const CAMPOS = "p2048 (secsidh 2047m1l226) :: dCSIDH {-1,+1}";

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const capabilities = () => ({
  apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "benchmark", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", available: true, levels: [1, 3, 9] }],
  envelope: { available: false, reason: "age is not installed" }, fixtures: { available: false, reason: "off" },
  experiments: { lanes: [
    { hypothesisId: "H-ZK-4", available: false, reason: "Recorded (H-CRYPTO-2 / H-ZK-4, recorded in qualification run qual-80e1f2d8 (offline), see docs/riemann/research/H-CRYPTO-2-H-ZK-4-results-2026-12-03.md). Not a Lab run on this installation; no lane is offered.", kind: null, protocol: null },
  ] },
  computations: {
    zetaZeros: { available: true, reason: null },
    primeCounting: { available: true, reason: null, limits: { minXMax: "100", maxXMax: "1000000000", minSamples: 32, maxSamples: 2000 } },
    keySpaceCertificate: { available: true, reason: null, limits: { sets: 184 } },
    keySpaceToy: { available: true, reason: null, limits: { maxKeys: 20000, primes: [419, 1259, 839, 3359, 13859, 23099, 9239, 46199] } },
  },
});
const runBase = { schema: "riemann-run-view/v1", specSha256: "e".repeat(64), revision: 1, processedBytes: "0", totalBytes: "1", receiptId: null, reason: null, createdAt: "2026-12-03T10:00:00Z", updatedAt: "2026-12-03T10:00:00Z", stopRequested: false, output: null };
const run = (runId, extra) => ({ ...runBase, runId, jobId: runId, attemptId: runId, state: "completed", ...extra });
const toySummary = { runId: TOY_RUN, completedAt: "2026-12-03T10:01:00Z", p: 3359, family: "box[-2,2]", ells: [3, 5, 7], keys: 125, keysPlaced: 125, classes: 69, classNumber: 69, collidingPairs: 72, violations: 0, minCollisionN: "3375", W: "40516875", log2W: 25.2721, log2Bound: 11.7155, marginBits: -13.5566, certified: false, level: 0, outcome: "completed", layerUrl: `/api/riemann/atlas/layers/${TOY_RUN}` };
const certSummary = { runId: CERT_RUN, completedAt: "2026-12-03T10:02:00Z", setId: CAMPOS, scheme: "p2048 (secsidh 2047m1l226)", variant: "dCSIDH {-1,+1}", pBits: 2047, pMod8: 7, nKeyed: 221, keyCount: "1", log2Keys: 221, log2W: 1968.3613, log2Bound: 2046.2354, marginBits: 77.8741, certified: true, level: 1, agreesWithRecord: true, recordedRun: "qual-80e1f2d8", outcome: "completed", layerUrl: `/api/riemann/atlas/layers/${CERT_RUN}` };
const computed = (measured) => ({ apiVersion: "riemann-api/v1", requestId: "r", zeros: null, domain: null, hardyZ: null, primeCounting: null, primeCounts: null, keySpaceToy: measured ? toySummary : null, keySpaceCertificate: measured ? certSummary : null });

async function mount(search, routes) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: CLIENT_MODULES });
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

const routes = ({ measured = false, runs = [], extra = () => null } = {}) => (method, url, init) => {
  const handled = extra(method, url, init);
  if (handled) return handled;
  if (method !== "GET") return respond(405, { error: { code: "METHOD", message: "not mocked" } });
  if (url === "/api/riemann/capabilities") return respond(200, capabilities());
  if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: runs, nextCursor: null });
  if (url === "/api/riemann/atlas/computed") return respond(200, computed(measured));
  return respond(200, { items: [] });
};

test("the key-space sketch is the Lab's own engine: p = 3359 with keys −2…2 has 125 keys on 69 classes and collides through norm 3375 ≥ p + 4", () => {
  const sketch = keyUi.keySketch(3359, "box[-2,2]");
  assert.equal(sketch.keys, 125);
  assert.equal(sketch.classNumber, 69);
  assert.equal(sketch.classesHit, 69);
  assert.equal(sketch.collidingPairs, 72);
  assert.equal(sketch.minCollisionN, 3375n);
  assert.equal(sketch.example.norm, 3375n, "the drawn example is a least-norm colliding pair");
  assert.equal(sketch.violations, 0);
  assert.equal(sketch.certified, false);
  assert.equal(sketch.layout.length, 69);
  assert.equal(sketch.layout.reduce((s, l) => s + l.keys, 0), 125, "every key is drawn on a class");
  const quiet = keyUi.keySketch(3359, "{-1,+1}");
  assert.equal(quiet.collidingPairs, 0);
  assert.equal(quiet.classesHit, quiet.keys);
  assert.equal(keyUi.keySketch(46199, "box[-4,4]"), null, "beyond the browser's bound the sketch declines");
  assert.equal(keyUi.buildKeySpaceToyRequest({ maxKeys: 20000, primes: [3359] }, 3359, "box[-2,2]").ok, true);
  assert.equal(keyUi.buildKeySpaceToyRequest({ maxKeys: 20000, primes: [3359] }, 419, "box[-2,2]").ok, false, "a prime the server does not offer is not sent");
  assert.equal(keyUi.buildKeySpaceCertificateRequest({ sets: 184 }, "SQALE CSIDH-8192 :: SQALE df/m4").ok, false, "a set the run could not evaluate is not sent");
  const styles = keyUi.styleComparison();
  const pm1 = styles.find((s) => s.style === "pm1");
  assert.equal(keyUi.marginWords(pm1.cells[2048].min), "+78", "Campos p2048 dCSIDH {±1}: +77.87 bits, recorded");
});

test("Discover's keys question: drawn in the browser, the exact governed request one disclosure away, nothing measured said as such, read-only on mount", async () => {
  let admitted = null;
  const lab = await mount("view=discover&guide=keys", routes({
    extra: (method, url, init) => {
      if (method === "POST" && url === "/api/riemann/computations") { admitted = { body: JSON.parse(init.body), key: init.headers["idempotency-key"] }; return respond(202, { run: run(NEW_RUN, { state: "queued", computation: "key-space-toy" }) }); }
      if (url === `/api/riemann/runs/${NEW_RUN}`) return respond(200, { run: run(NEW_RUN, { state: "running", computation: "key-space-toy" }) });
      if (url.startsWith(`/api/riemann/runs/${NEW_RUN}/events`)) return respond(200, { items: [], nextSequence: null, terminal: false });
      return null;
    },
  }));
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    assert.deepEqual(writes(lab), [], "mounting writes nothing");
    assert.match(text, /Question 8 of 9/);
    assert.match(text, /Can two secret keys give the same public key\?/);
    assert.match(text, /the class group has 69 classes/);
    assert.match(text, /There are 125 secret keys/);
    assert.match(text, /72 pairs of keys collide/);
    assert.match(text, /norm 3,375/);
    assert.match(text, /Over budget by 13\.6 bits/);
    assert.match(text, /Live sketch: drawn in your browser/);
    assert.match(text, /Nothing has been checked on this installation yet/);
    assert.match(text, /not a post-quantum security claim/);
    assert.doesNotMatch(text, /qual-80e1f2d8/, "Discover names no run identifier");
    const exact = renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Exact computation request");
    assert.deepEqual(JSON.parse(renderedText(exact[0]).split("\n\n")[1]), { apiVersion: "riemann-api/v1", kind: "key-space-toy", p: 3359, family: "box[-2,2]" });
    assert.deepEqual(JSON.parse(renderedText(exact[1]).split("\n\n")[1]), { apiVersion: "riemann-api/v1", kind: "key-space-certificate", setId: CAMPOS });
    await clickRendered(button(lab.draw(), "Run it on this machine"));
    await settle(lab);
    assert.deepEqual(admitted.body, { apiVersion: "riemann-api/v1", kind: "key-space-toy", p: 3359, family: "box[-2,2]" }, "exactly the shown request");
    assert.match(admitted.key, /^[\x21-\x7e]{16,128}$/);
    assert.equal(writes(lab).length, 1, "one admission");
  } finally { lab.restore(); }
});

test("Discover's keys question reads what was measured from the verified records: the toy run's classes and collisions, the published set's margin and its agreement", async () => {
  const lab = await mount("view=discover&guide=keys", routes({ measured: true }));
  try {
    const text = textOf(lab.draw());
    assert.match(text, /placed 125 keys at p = 3,359/);
    assert.match(text, /on 69 of 69 classes/);
    assert.match(text, /72 pairs collide; the smallest colliding difference has norm 3,375 ?, and 0 pairs fall below p \+ 4/);
    assert.match(text, /dCSIDH with ±1 keys \(2048-bit prime\) ?, is certified ?: its margin is \+ ?77\.87 bits \(at 2-adic level 1 ?\)/);
    assert.match(text, /matches, digit for digit/);
    assert.deepEqual(writes(lab), []);
  } finally { lab.restore(); }
});

test("Advanced (Experiments, H-ZK-4): the recorded certificates are labelled offline, a row's Verify here sends exactly that set's certificate request, and the row shows this machine's verified layer", async () => {
  let admitted = null;
  const certLayer = { layer: { kind: "key-space-certificate", runId: CERT_RUN, ...certSummary, W: "1", levels: [] } };
  const lab = await mount("view=experiments&hypothesis=H-ZK-4", routes({
    runs: [run(CERT_RUN, { computation: "key-space-certificate" })],
    extra: (method, url, init) => {
      if (method === "POST" && url === "/api/riemann/computations") { admitted = { body: JSON.parse(init.body), key: init.headers["idempotency-key"] }; return respond(202, { run: run(NEW_RUN, { state: "queued", computation: "key-space-certificate" }) }); }
      if (url === `/api/riemann/atlas/layers/${CERT_RUN}`) return respond(200, certLayer);
      if (url === `/api/riemann/runs/${NEW_RUN}`) return respond(200, { run: run(NEW_RUN, { state: "running", computation: "key-space-certificate" }) });
      if (url.startsWith(`/api/riemann/runs/${NEW_RUN}/events`)) return respond(200, { items: [], nextSequence: null, terminal: false });
      return null;
    },
  }));
  try {
    let tree = lab.draw();
    let text = textOf(tree);
    assert.deepEqual(writes(lab), [], "mounting writes nothing");
    assert.match(text, /recorded in offline qualification run qual-80e1f2d8/);
    assert.match(text, /recorded offline, not measured on this installation/);
    assert.match(text, /Recorded offline; no experiment lane here/);
    assert.match(text, /recorded offline · no Lab lane/, "the rail says how the outcome was recorded");
    assert.match(text, /Theorem T proved; every quantum-oriented published parameter set/, "the recorded outcome, in the result cell");
    assert.match(text, /Key-set styles across p sizes/);
    assert.match(text, /every split \(bits\)/, "H-ZK-5's relaxed margin column");
    const dctidh = renderedNodes(tree, (node) => node.type === "tr" && /dCTIDH-2048-194/.test(renderedText(node)) && /exact-M/.test(renderedText(node)) && !/Hardened/.test(renderedText(node)))[0];
    assert.match(textOf(dctidh), /\+355\.7544/, "dCTIDH-2048-194 stays certified under every split (recorded offline)");
    assert.match(text, /✓ matches the record · \+77\.8741/, "this installation's own verified run, read from its layer");
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/atlas/layers/${CERT_RUN}`), "the layer is read (GET)");
    const row = renderedNodes(tree, (node) => node.type === "tr" && /CSIDH-512/.test(renderedText(node)) && /box/.test(renderedText(node)))[0];
    const verify = renderedNodes(row, (node) => node.type === "button" && renderedText(node).trim() === "Verify here")[0];
    await clickRendered(verify);
    await settle(lab);
    assert.deepEqual(admitted.body, { apiVersion: "riemann-api/v1", kind: "key-space-certificate", setId: "CSIDH-512 :: box" }, "exactly that row's set");
    assert.match(admitted.key, /^[\x21-\x7e]{16,128}$/);
    assert.equal(writes(lab).length, 1);
    tree = lab.draw();
    text = textOf(tree);
    assert.match(text, /CSIDH-512 :: box/, "the running verification names its set");
    const missing = renderedNodes(tree, (node) => node.type === "tr" && /SQALE CSIDH-8192/.test(renderedText(node)) && /df\/m4/.test(renderedText(node)))[0];
    assert.match(textOf(missing), /not evaluated by the run/, "a set the run could not evaluate offers nothing to press");
  } finally { lab.restore(); }
});
