/**
 * RIEMANN LAB · THE SHELL AND THE ATLAS (2026-12-01 redesign).
 *
 * Held here: the instruments decode only the layers the route documents (a malformed layer is unreadable, never a
 * plot); the phase map is cyclic and perceptual (−π and +π are one colour, lightness does not follow phase); the
 * domain image is rotated exactly as drawn (t across, σ up) with the pole a "no value" cell; the shared window's
 * zoom, brush and pan arithmetic; zero lookup and spacing statistics; the Schoenfeld band's verdicts; the compute
 * requests stay inside the server's stated limits; and the Atlas's deep link round-trips. Rendered with mocked routes:
 * with layers present every instrument draws from them (GETs only) and the inspector states what a finite
 * computation is not; with nothing computed every instrument says so and offers the one real governed computation,
 * whose exact request is what is sent; nothing reads "0 bytes" or invents a value.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const layers = await import("@/lib/riemann/ui/atlas-layers");
const atlasUi = await import("@/lib/riemann/ui/atlas");
const vm = await import("@/lib/riemann/ui/view-model");

export const ATLAS_CLIENT_MODULES = [
  "@/components/rnd/riemann/riemann-lab", "@/components/rnd/riemann/use-riemann-lab", "@/components/rnd/riemann/riemann-kit",
  "@/components/rnd/riemann/riemann-overview", "@/components/rnd/riemann/riemann-atlas", "@/components/rnd/riemann/riemann-atlas-arith",
  "@/components/rnd/riemann/riemann-atlas-inspector", "@/components/rnd/riemann/use-riemann-atlas",
];

const ZEROS_RUN = "2e2e2e2e-5d6e-4f70-8a91-b2c3d4e5f607";
const DOMAIN_RUN = "d0d0d0d0-5d6e-4f70-8a91-b2c3d4e5f607";
const HARDY_RUN = "a1a1a1a1-5d6e-4f70-8a91-b2c3d4e5f607";
const PRIME_RUN = "b2b2b2b2-5d6e-4f70-8a91-b2c3d4e5f607";
const ARITH_RUN = "56435276-0ef0-4b70-a900-7dfff4fb2e76";
const NEW_RUN = "c3c3c3c3-5d6e-4f70-8a91-b2c3d4e5f607";
const FIRST = [14.134725141734694, 21.02203963877155, 25.01085758014569];

// ── Fixtures: small layers in exactly the route's documented shapes ─────────────────────────────────────────────────

const zeroItems = Array.from({ length: 120 }, (_, i) => ({ index: i + 1, t: i < 3 ? FIRST[i] : 25.01085758014569 + (i - 2) * 2.1, uncertainty: 1e-12 }));
const countChecks = [{ T: 100, formulaN: 29, foundN: 29, ok: true }];
function domainLayer() {
  const width = 5; const height = 4; const re = []; const im = []; const err = [];
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const pole = i === 1 && j === 0;
    re.push(pole ? null : 1 + 0.1 * i - 0.2 * j); im.push(pole ? null : 0.05 * j - 0.02 * i); err.push(pole ? null : 1e-12);
  }
  return { kind: "zeta-domain", runId: DOMAIN_RUN, width, height, sigma: [0, 4], t: [0, 30], rowOrder: "row 0 is t.min; column 0 is sigma.min; endpoints included", poleIndex: 1, re, im, err };
}
function hardyLayer() {
  const samples = Array.from({ length: 41 }, (_, i) => { const t = 10 + i * 0.5; return { t, z: Math.cos(t), err: 5e-12, method: "euler-maclaurin" }; });
  return { kind: "hardy-z", runId: HARDY_RUN, samples, zeros: FIRST.map((t) => ({ lo: t - 0.01, hi: t + 0.01, t, separated: true })) };
}
const B = (x) => (Math.sqrt(x) * Math.log(x) ** 2) / (8 * Math.PI);
function primeLayer() {
  const rows = [[50, 15, 18.4, 14.9], [100, 25, 30.1, 25.7], [1000, 168, 177.6, 168.4], [10000, 1229, 1246.1, 1226.9], [100000, 9592, 9629.8, 9587.4]].map(([x, pi, li, r]) => {
    const band = x >= 74;
    return { x, pi, li, r, psiLo: band ? x - 0.4 * B(x) : x - 3, psiHi: band ? x - 0.39 * B(x) : x - 2.9, bandLo: band ? x - B(x) : null, bandHi: band ? x + B(x) : null };
  });
  return { kind: "prime-counting", runId: PRIME_RUN, rows };
}
const computedPresent = () => ({
  apiVersion: "riemann-api/v1", requestId: "r",
  zeros: { runId: ZEROS_RUN, completedAt: "2026-12-01T15:40:41Z", count: 120, maxT: zeroItems[119].t, method: "Sign changes of Hardy's Z(t)…", maxUncertainty: 1e-12, countChecks, items: zeroItems.slice(0, 100), artifactId: "77777777-2222-4333-8444-555555555555" },
  domain: { runId: DOMAIN_RUN, completedAt: "2026-12-01T16:00:00Z", sigma: [0, 4], t: [0, 30], width: 5, height: 4, maxError: 1e-12, cellsOverErrorThreshold: 0, layerUrl: `/api/riemann/atlas/layers/${DOMAIN_RUN}` },
  hardyZ: { runId: HARDY_RUN, completedAt: "2026-12-01T16:01:00Z", t: [10, 30], samples: 41, zeroCount: 3, layerUrl: `/api/riemann/atlas/layers/${HARDY_RUN}` },
  primeCounting: { runId: PRIME_RUN, completedAt: "2026-12-01T16:02:00Z", xMax: 100000, samples: 5, layerUrl: `/api/riemann/atlas/layers/${PRIME_RUN}` },
  primeCounts: null,
});
const capabilities = (computations = {
  zetaZeros: { available: true, reason: null, maxCount: 10000 },
  zetaDomain: { available: true, reason: null, limits: { sigma: [0, 4], tAbsMax: 1000, minSide: 16, maxSide: 512, maxCells: 262144, errorThreshold: 1e-10, functionalEquation: false } },
  hardyZ: { available: true, reason: null, limits: { t: [0, 10000], minSamples: 64, maxSamples: 20000 } },
  primeCounting: { available: true, reason: null, limits: { minXMax: "100", maxXMax: "1000000000", minSamples: 32, maxSamples: 2000 } },
}) => ({
  apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }], codecs: [{ codecId: "raw/v1", available: true }], envelope: { available: false, reason: "age is not installed" }, computations,
});
const arithRun = { runId: ARITH_RUN, jobId: ARITH_RUN, state: "completed", stopRequested: false, processedBytes: "10831", totalBytes: "10831", hypothesisId: "H-ARITH-1", operation: "experiment", createdAt: "2026-12-01T15:40:45Z", updatedAt: "2026-12-01T15:40:48Z", output: null };
const arithReport = { report: { summary: { theoremAtX: { holds: 10827, out_of_scope: 4 }, coverage: { blocks: 23800, certified: 23771, range: "[73.2, 10000000]", minLowerMarginApprox: { atStart: "89/1", value: 0.5924189603564877 } }, firstFailure: null, checkpointsRun: 10831 } } };
const hardyReport = { report: { summary: { samples: 41, zerosFound: 3, unseparated: 0, expected: { count: 3, unresolved: false, N0: 0, N1: 3, shortfall: 0 } } } };

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
async function mount({ search = "view=overview", routes }) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: ATLAS_CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const initial = links.parseRiemannLink(new URLSearchParams(search));
  const draw = () => runtime.render(RiemannLab, { initial });
  draw();
  const lab = { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
  await settle(lab);
  return lab;
}
async function settle(lab) {
  for (let i = 0; i < 4; i += 1) { lab.draw(); await lab.runtime.flushEffects(); for (let j = 0; j < 8; j += 1) await new Promise((resolve) => setImmediate(resolve)); }
}
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
const buttonsNamed = (tree, pattern) => renderedNodes(tree, (node) => node.type === "button" && (pattern.test(renderedText(node).replace(/\s+/g, " ").trim()) || pattern.test(node.props["aria-label"] ?? "")));
function assertHonest(text, where) {
  assert.doesNotMatch(text, /(^|[^\d,.])0 bytes/, `${where}: no "0 bytes" for an unmeasured value`);
  assert.doesNotMatch(text, /concept data|sample data|lorem/i, `${where}: no placeholder data`);
}
const presentRoutes = (overrides = {}) => (method, url) => {
  if (method !== "GET") return respond(405, { error: { code: "METHOD", message: "read only here" } });
  if (url === "/api/riemann/capabilities") return respond(200, capabilities());
  if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [arithRun], nextCursor: null });
  if (url === "/api/riemann/atlas/computed") return respond(200, computedPresent());
  if (url === `/api/riemann/atlas/layers/${DOMAIN_RUN}`) return respond(200, { layer: domainLayer() });
  if (url === `/api/riemann/atlas/layers/${HARDY_RUN}`) return respond(200, { layer: hardyLayer() });
  if (url === `/api/riemann/atlas/layers/${PRIME_RUN}`) return respond(200, { layer: primeLayer() });
  if (url === `/api/riemann/atlas/layers/${ZEROS_RUN}`) return overrides.zeroLayer ? overrides.zeroLayer() : respond(200, { layer: { kind: "zeta-zeros", runId: ZEROS_RUN, zeros: zeroItems, countChecks } });
  if (url === `/api/riemann/runs/${HARDY_RUN}/report`) return respond(200, hardyReport);
  if (url === `/api/riemann/runs/${ARITH_RUN}/report`) return respond(200, arithReport);
  return respond(200, { items: [] });
};

// ── View models ───────────────────────────────────────────────────────────────────────────────────────────────────

test("layers decode only in their documented shapes; the pole is a no-value cell and a cell's own value is read, never interpolated", () => {
  const domain = layers.parseDomainLayer({ layer: domainLayer() });
  assert.equal(domain.width, 5);
  assert.equal(domain.height, 4);
  assert.ok(Number.isNaN(domain.re[1]) && Number.isNaN(domain.err[1]), "the null pole cell is NaN, not 0");
  assert.equal(layers.parseDomainLayer({ layer: { ...domainLayer(), re: domainLayer().re.slice(1) } }), null, "a wrong length is unreadable");
  assert.equal(layers.parseDomainLayer({ layer: { ...domainLayer(), kind: "hardy-z" } }), null);
  assert.equal(layers.parseDomainLayer({ layer: { ...domainLayer(), re: domainLayer().re.map((v, k) => (k === 3 ? "1" : v)) } }), null, "a string value is not a number");
  const pole = layers.domainSample(domain, 1, 0);
  assert.equal(pole.abs, null, "s = 1 has no value");
  const cell = layers.domainSample(domain, 2.1, 9.8);
  assert.deepEqual([cell.column, cell.row, cell.sigma, cell.t], [2, 1, 2, 10], "the nearest grid cell and its own coordinates");
  assert.equal(cell.re, 1 + 0.2 - 0.2);
  assert.equal(cell.err, 1e-12);
  assert.equal(layers.domainSample(domain, 4.5, 10), null, "outside the grid is no sample");
  assert.equal(layers.domainMaxError(domain), 1e-12);

  const hardy = layers.parseHardyLayer({ layer: hardyLayer() });
  assert.equal(hardy.t.length, 41);
  assert.equal(hardy.brackets.length, 3);
  assert.equal(layers.parseHardyLayer({ layer: { ...hardyLayer(), samples: [...hardyLayer().samples].reverse() } }), null, "samples must increase in t");
  assert.equal(layers.parseHardyLayer({ layer: { ...hardyLayer(), samples: hardyLayer().samples.map((s) => ({ ...s, method: "guess" })) } }), null);
  assert.ok(Math.abs(layers.hardyAt(hardy, 10.25).z - (Math.cos(10) + Math.cos(10.5)) / 2) < 1e-12, "drawn by linear interpolation between samples");
  assert.equal(layers.hardyAt(hardy, 31), null);
  assert.deepEqual(layers.hardyShortfall(hardyReport), { expected: 3, found: 3, shortfall: 0, unresolved: false, unseparated: 0 });
  assert.equal(layers.hardyShortfall({ report: { summary: { zerosFound: 3 } } }), null, "no expected count, no claim");

  const zeros = layers.parseZeroLayer({ layer: { kind: "zeta-zeros", runId: ZEROS_RUN, zeros: zeroItems, countChecks } });
  assert.equal(zeros.zeros.length, 120);
  assert.equal(layers.parseZeroLayer({ layer: { kind: "zeta-zeros", runId: ZEROS_RUN, zeros: [{ index: 0, t: 1 }] } }), null, "indices start at 1");
  const primes = layers.parsePrimeLayer({ layer: primeLayer() });
  assert.equal(primes.rows[0].bandLo, null, "below 73.2 the band is absent, not zero");
  assert.equal(layers.parsePrimeLayer({ layer: { ...primeLayer(), rows: [{ ...primeLayer().rows[1], bandHi: null }] } }), null, "half a band is malformed");
});

test("the phase map is cyclic and perceptual: −π and +π are one colour, opposite phases differ, and lightness does not follow phase", () => {
  assert.equal(layers.phaseSlot(-Math.PI), layers.phaseSlot(Math.PI), "the seam closes");
  const a = layers.phaseColor(-Math.PI); const b = layers.phaseColor(Math.PI);
  assert.ok(a.every((v, k) => Math.abs(v - b[k]) <= 1), `${a} vs ${b}`);
  const zero = layers.phaseColor(0); const half = layers.phaseColor(Math.PI);
  assert.ok(Math.hypot(zero[0] - half[0], zero[1] - half[1], zero[2] - half[2]) > 80, "opposite phases are clearly different colours");
  const lum = [];
  for (let k = 0; k < 256; k++) {
    const [r, g, bl] = [layers.PHASE_LUT[3 * k], layers.PHASE_LUT[3 * k + 1], layers.PHASE_LUT[3 * k + 2]].map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    lum.push(0.2126 * r + 0.7152 * g + 0.0722 * bl);
  }
  assert.ok(Math.max(...lum) - Math.min(...lum) < 0.12, `relative luminance spread ${Math.max(...lum) - Math.min(...lum)}: brightness is left to log|ζ|`);
  assert.ok(layers.modulusShade(-3, false) < layers.modulusShade(0, false) && layers.modulusShade(0, false) < layers.modulusShade(2, false), "brightness rises with |ζ|");
  assert.equal(layers.modulusShade(-9, false), layers.modulusShade(-3, false), "clamped below 10⁻³");
  assert.equal(layers.modulusShade(9, false), 1, "clamped above 10²");
  assert.ok(layers.modulusShade(Math.log10(1.99), true) > layers.modulusShade(Math.log10(2.01), true), "a log₂ contour band edge at |ζ| = 2");
});

test("the domain image is rotated as drawn: t across, σ up, the pole a grey no-value pixel", () => {
  const domain = layers.parseDomainLayer({ layer: domainLayer() });
  const image = layers.domainImage(domain);
  assert.deepEqual([image.width, image.height], [4, 5], "t rows across, σ columns up");
  const px = (x, y) => Array.from(image.data.slice(4 * (y * image.width + x), 4 * (y * image.width + x) + 4));
  assert.deepEqual(px(0, 5 - 1 - 1), [34, 36, 52, 255], "row 0 (t = 0), column 1 (σ = 1): the pole, drawn as no value");
  const cell = px(2, 5 - 1 - 3);
  const slot = layers.phaseSlot(Math.atan2(domain.im[2 * 5 + 3], domain.re[2 * 5 + 3]));
  const shade = layers.modulusShade(Math.log10(Math.hypot(domain.re[13], domain.im[13])));
  assert.deepEqual(cell.slice(0, 3), [0, 1, 2].map((k) => Math.round(layers.PHASE_LUT[3 * slot + k] * shade)), "phase colour × modulus shade, from that cell alone");
  const grey = layers.domainImage(domain, { phase: false });
  assert.ok(grey.data[4 * 3] === grey.data[4 * 3 + 1], "phase off draws brightness alone");
});

test("the shared window: drag, zoom and pan stay inside t ∈ [0, 10⁴] with a minimum span; a click is not a selection", () => {
  assert.deepEqual(layers.dragRange(100, 300, 1000, 0, 100), [10, 30]);
  assert.deepEqual(layers.dragRange(300, 100, 1000, 0, 100), [10, 30], "either direction");
  assert.equal(layers.dragRange(100, 103, 1000, 0, 100), null, "under 4 px is a click");
  const tiny = layers.dragRange(500, 505, 1000, 0, 10);
  assert.ok(Math.abs(tiny[0] - 4.775) < 1e-9 && Math.abs(tiny[1] - tiny[0] - layers.MIN_T_SPAN) < 1e-9, "a tiny selection widens to the minimum span about its centre");
  assert.deepEqual(layers.zoomWindow({ t0: 0, t1: 100, s1: 4 }, 50, 0.5), { t0: 25, t1: 75, s1: 4 });
  assert.deepEqual(layers.zoomWindow({ t0: 0, t1: 100, s1: 4 }, 0, 2), { t0: 0, t1: 200, s1: 4 }, "zoom keeps the anchor and never goes below t = 0");
  assert.deepEqual(layers.panWindow({ t0: 10, t1: 30, s1: 1.5 }, -50), { t0: 0, t1: 20, s1: 1.5 }, "a pan keeps its span against the edge");
  assert.deepEqual(layers.panWindow({ t0: 9990, t1: 10000, s1: 4 }, 50), { t0: 9990, t1: 10000, s1: 4 });
  assert.deepEqual(layers.clampWindow({ t0: 52, t1: 10, s1: 9 }), { t0: 10, t1: 52, s1: 4 }, "reversed ends swap; σ top clamps to 4");
  assert.deepEqual(layers.clampWindow({ t0: 5, t1: 5.1, s1: 0.1 }), { t0: 4.8, t1: 5.3, s1: 0.5 });
  assert.equal(layers.tToPixel(layers.pixelToT(333, 1000, 10, 52), 1000, 10, 52).toFixed(6), "333.000000", "pixel ↔ t round-trips");
});

test("zero lookup, spacings and the reference curves: nearest by ordinate, δₙ by the asymptotic density, the Wigner surmise integrates to 1", () => {
  const zeros = layers.parseZeroLayer({ layer: { kind: "zeta-zeros", runId: ZEROS_RUN, zeros: [...zeroItems].reverse(), countChecks } });
  assert.equal(zeros.zeros[0].index, 1, "sorted by ordinate whatever the order sent");
  assert.equal(layers.nearestZero(zeros, 0).zero.index, 1);
  assert.equal(layers.nearestZero(zeros, 17.5).zero.index, 1, "17.5 is nearer 14.13 than 21.02");
  assert.equal(layers.nearestZero(zeros, 17.6).zero.index, 2);
  assert.ok(Math.abs(layers.nearestZero(zeros, 21).dt - (21 - FIRST[1])) < 1e-12);
  assert.equal(layers.nearestZero(zeros, 1e6).zero.index, 120, "beyond the last zero, the last");
  assert.deepEqual(layers.zerosInRange(zeros, 14, 22).map((z) => z.index), [1, 2]);
  assert.deepEqual(layers.countCheckFor(zeros, 50), countChecks[0]);
  const spacings = layers.normalizedSpacings(zeros);
  assert.equal(spacings.length, 119);
  const d1 = ((FIRST[1] - FIRST[0]) * Math.log(FIRST[0] / (2 * Math.PI))) / (2 * Math.PI);
  assert.ok(Math.abs(spacings[0].delta - d1) < 1e-12);
  const hist = layers.histogram([0.05, 0.95, 1.0, 2.99, 3.5, -1], 0.1, 3);
  assert.equal(hist.total, 6);
  assert.equal(hist.outside, 2, "values outside [0, 3) are counted, not silently dropped");
  assert.equal(hist.bins[9].count + hist.bins[10].count, 2);
  let integral = 0; let mean = 0;
  for (let s = 0.0005; s < 8; s += 0.001) { integral += layers.wignerSurmise(s) * 0.001; mean += s * layers.wignerSurmise(s) * 0.001; }
  assert.ok(Math.abs(integral - 1) < 1e-3 && Math.abs(mean - 1) < 1e-3, `∫ = ${integral}, mean = ${mean}`);
  assert.ok(Math.abs(layers.smoothZeroCount(100) - 29) < 1, `θ(100)/π + 1 = ${layers.smoothZeroCount(100)} beside N(100) = 29`);
});

test("the Schoenfeld band: contained, violated and indeterminate from the whole ψ enclosure; out-of-scope rows are not drawn; decade rows keep their true x", () => {
  const primes = layers.parsePrimeLayer({ layer: primeLayer() });
  const points = layers.schoenfeldPoints(primes);
  assert.equal(points.length, 4, "x = 50 is below 73.2");
  assert.ok(points.every((p) => p.verdict === "contained" && Math.abs(p.lo + 0.4) < 1e-9));
  const summary = layers.schoenfeldSummary(primes);
  assert.deepEqual([summary.inScope, summary.outOfScope, summary.contained, summary.violated, summary.indeterminate], [4, 1, 4, 0, 0]);
  assert.ok(Math.abs(summary.closest.margin - 0.6) < 1e-9, "least distance to an edge, in units of B");
  const row = primes.rows[2];
  const straddle = layers.schoenfeldPoints({ runId: PRIME_RUN, rows: [{ ...row, psiLo: row.bandHi - 1, psiHi: row.bandHi + 1 }] });
  assert.equal(straddle[0].verdict, "indeterminate", "an enclosure across an edge decides nothing");
  const outside = layers.schoenfeldPoints({ runId: PRIME_RUN, rows: [{ ...row, psiLo: row.bandHi + 1, psiHi: row.bandHi + 2 }] });
  assert.equal(outside[0].verdict, "violated");
  assert.deepEqual(layers.decadeRows(primes).map((r) => r.x), [100, 1000, 10000, 100000]);
  const counts = layers.arithCounts(arithReport);
  assert.deepEqual([counts.holds, counts.outOfScope, counts.certifiedBlocks, counts.blocks, counts.firstFailure], [10827, 4, 23771, 23800, false]);
  assert.equal(layers.arithCounts({ report: { summary: {} } }), null, "a report without counts states none");
});

test("compute requests stay inside the server's stated limits, and none is built without them", () => {
  const caps = vm.parseCapabilities(capabilities());
  assert.deepEqual(caps.computations.zetaDomain.limits, { sigma: [0, 4], tAbsMax: 1000, minSide: 16, maxSide: 512, maxCells: 262144 });
  assert.deepEqual(atlasUi.buildDomainComputation({ t0: 0, t1: 100, s1: 4 }, caps.computations.zetaDomain.limits),
    { ok: true, request: { apiVersion: "riemann-api/v1", kind: "zeta-domain", sigma: [0, 4], t: [0, 100], width: 82, height: 512 } });
  const zoom = atlasUi.buildDomainComputation({ t0: 10, t1: 52, s1: 1.5 }, caps.computations.zetaDomain.limits).request;
  assert.ok(zoom.width * zoom.height <= 262144 && zoom.width >= 16 && zoom.width <= 128);
  assert.deepEqual(zoom.sigma, [0, 1.5]);
  assert.deepEqual(atlasUi.buildHardyComputation({ t0: 0, t1: 100 }, caps.computations.hardyZ.limits).request, { apiVersion: "riemann-api/v1", kind: "hardy-z", t: [0, 100], samples: 4000 });
  assert.equal(atlasUi.buildHardyComputation({ t0: 0, t1: 9000 }, caps.computations.hardyZ.limits).request.samples, 20000, "capped at the server's maximum");
  assert.deepEqual(atlasUi.buildPrimeComputation(caps.computations.primeCounting.limits).request, { apiVersion: "riemann-api/v1", kind: "prime-counting", xMax: "10000000", samples: 400 });
  assert.equal(atlasUi.buildPrimeComputation({ ...caps.computations.primeCounting.limits, maxXMax: "1000000" }).request.xMax, "1000000");
  assert.equal(atlasUi.buildDomainComputation({ t0: 0, t1: 100, s1: 4 }, null).ok, false);
  const older = vm.parseCapabilities(capabilities({ zetaZeros: { available: true } }));
  assert.equal(older.computations.zetaDomain.available, false, "an older server that names no domain computation offers none");
  assert.match(older.computations.zetaDomain.reason, /does not offer the ζ domain computation/);
  assert.equal(older.computations.zetaDomain.limits, null);
  const parsed = atlasUi.parseComputedLayers(computedPresent());
  assert.deepEqual([parsed.domain.runId, parsed.hardyZ.runId, parsed.primeCounting.runId], [DOMAIN_RUN, HARDY_RUN, PRIME_RUN]);
  assert.deepEqual(atlasUi.parseComputedLayers({ zeros: null }), { domain: null, hardyZ: null, primeCounting: null });
});

test("the Atlas's deep link round-trips: window, σ top, selected zero; invalid values fall back; ?view=atlas is the Atlas", () => {
  const link = { ...links.DEFAULT_RIEMANN_LINK, view: "overview", t0: 10, t1: 52.5, s1: 1.5, sel: 2 };
  const href = links.riemannHref(link);
  assert.equal(href, "/rnd/riemann?view=overview&t0=10&t1=52.5&s1=1.5&sel=2", "the Atlas names its view now that Discover is the default");
  assert.deepEqual(links.parseRiemannLink(new URLSearchParams(href.split("?")[1])), link);
  /* A link written before Discover became the default left the view out; it still opens the same Atlas window. */
  assert.deepEqual(links.parseRiemannLink(new URLSearchParams("t0=10&t1=52.5&s1=1.5&sel=2")), link, "an unnamed Atlas link is still the Atlas");
  assert.equal(links.riemannHref({ ...link, view: "data" }), "/rnd/riemann?view=data", "atlas parameters only on the Atlas");
  const bad = links.parseRiemannLink({ t0: "52", t1: "10", s1: "9", sel: "0" });
  assert.deepEqual([bad.t0, bad.t1, bad.s1, bad.sel], [null, null, null, null]);
  assert.deepEqual([links.parseRiemannLink({ t0: "1e3", t1: "2e3" }).t0, links.parseRiemannLink({ t0: "0", t1: "Infinity" }).t1], [null, null], "plain decimals only");
  assert.equal(links.parseRiemannLink({ t0: "0", t1: "10001" }).t0, null, "beyond t = 10⁴ is not a window");
  assert.equal(links.parseRiemannLink({ view: "atlas" }).view, "overview");
  assert.equal(links.RIEMANN_VIEW_COPY.overview.label, "Atlas");
  const ev = { ...links.DEFAULT_RIEMANN_LINK, view: "evidence", node: "card:CARD-SCHOENFELD-INTERVAL" };
  assert.equal(links.riemannHref(ev), "/rnd/riemann?view=evidence&node=card%3ACARD-SCHOENFELD-INTERVAL");
  assert.deepEqual(links.parseRiemannLink(new URLSearchParams(links.riemannHref(ev).split("?")[1])), ev);
  assert.equal(links.parseRiemannLink({ view: "evidence", node: "card:<script>" }).node, null);
});

// ── Rendered ──────────────────────────────────────────────────────────────────────────────────────────────────────

test("with layers computed, every instrument draws from them (GETs only), the inspector shows the zero's full digits and what a finite check is not", async () => {
  const lab = await mount({ routes: presentRoutes() });
  try {
    const tree = lab.draw();
    const text = textOf(tree);
    assert.ok(lab.requests.every((request) => request.method === "GET"), "opening the Atlas only reads");
    for (const run of [DOMAIN_RUN, HARDY_RUN, PRIME_RUN, ZEROS_RUN]) assert.ok(lab.requests.some((r) => r.url === `/api/riemann/atlas/layers/${run}`), `layer ${run} read`);
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/runs/${HARDY_RUN}/report`), "the scan's own report, for its N(T) comparison");
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/runs/${ARITH_RUN}/report`), "the checked H-ARITH-1 run's report");
    // Shell: compact bar.
    assert.match(text, /Riemann Lab mathematics · algorithms · evidence/);
    assert.match(text, /Kernel DGX Spark · CPU lane idle/);
    assert.match(text, /binary64 · 64-bit intervals/);
    assert.match(text, /In: Z\(t\), t ∈ default window · ρₙ for n ≤ 120/);
    // Domain colouring.
    assert.match(text, /In\[1\]:= DomainPlot\[ ζ\(σ\+it\), σ ∈ \[0, 4\], t ∈ \[0, 30\] \]/, "the default window is the domain layer's own");
    assert.match(text, /computed here · Euler–Maclaurin/);
    assert.match(text, /grid 4×5 · 4 rows in view · error ≤ 1×10⁻¹²/);
    assert.ok(buttonsNamed(tree, /^Compute this window$/).length === 1, "a coarse window offers a finer grid, for real");
    // Hardy Z(t).
    assert.match(text, /3 sign changes in view/);
    assert.match(text, /max error est\. 5×10⁻¹² — below line width/);
    assert.match(text, /scan bracketed 3 = N\(T\) prediction/);
    assert.match(text, /Z\(t\) is computed for 67% of this window/, "the scan covers t 10–30 of 0–30, and says so");
    // Navigator, spacing, primes, band.
    assert.match(text, /120 zeros on σ = ½ up to t = 270\.71, with every count check/);
    assert.match(text, /N\(T\) count check · 1 of 1 agree \(T = 100 … 100\)/);
    assert.match(text, /119 consecutive pairs/);
    assert.match(text, /100 25 30\.1 25\.7/, "the decade table from the layer");
    assert.match(text, /✓ 4 contained/);
    assert.match(text, /1 out of scope \(x < 73\.2\)/);
    assert.match(text, /H-ARITH-1: 10,827 checkpoints hold/);
    assert.match(text, /23,771 of 23,800 real-x blocks certified/);
    assert.match(text, /not evidence for RH/);
    // Inspector.
    assert.match(text, /Selected zero computed here reference agrees/);
    assert.match(text, new RegExp(`${String(FIRST[0]).slice(0, 9).replace(".", "\\.")} ?${String(FIRST[0]).slice(9)}`), "every recorded digit, the first six decimals apart");
    assert.match(text, /± 1\.00×10⁻¹² estimated \(rounding estimate, not interval arithmetic\)/);
    assert.match(text, /Euler–Maclaurin \(t < 200\)/);
    assert.match(text, /N\(100\) = 29 found 29 ✓/);
    assert.match(text, /Every one of the 120 zeros computed here lies on σ = ½ up to t = 270\.71, and 1 of 1 count checks matched N\(T\)\. That is a numerical check of a finite range\. It does not prove the Riemann Hypothesis\./);
    assertHonest(text, "present");
    // The rail: six layer switches, seven instruments.
    const switches = renderedNodes(tree, (node) => node.type === "button" && node.props.role === "switch");
    assert.equal(switches.length, 6);
    assert.ok(switches.every((s) => s.props["aria-checked"] === true));
    for (const name of ["Domain coloring", "Hardy Z(t)", "Zero navigator", "Zero spacing", "Schoenfeld band", "Modulus surface"]) assert.equal(buttonsNamed(tree, new RegExp(name.replace(/[()]/g, "\\$&"))).length >= 1, true, name);
    // Every canvas instrument has an accessible name; the interactive ones are focusable.
    const canvases = renderedNodes(tree, (node) => node.type === "canvas" && node.props.role === "img");
    assert.ok(canvases.length >= 7, `${canvases.length} named canvases`);
    const interactive = canvases.filter((c) => typeof c.props.onPointerDown === "function");
    assert.equal(interactive.length, 3, "domain, Z(t) and the navigator take pointer and keyboard input");
    assert.ok(interactive.every((c) => c.props.tabIndex === 0 && typeof c.props.onKeyDown === "function"));
  } finally { lab.restore(); }
});

test("Atlas interactions: next zero, go to n, presets, a custom range, keyboard zoom and a layer switch write the address (replace, never a new entry)", async () => {
  const lab = await mount({ routes: presentRoutes() });
  try {
    const nav = () => lab.runtime.navigation.at(-1);
    await clickRendered(buttonsNamed(lab.draw(), /^Next zero, rho 2$/)[0]);
    assert.deepEqual([nav().method, nav().args[0]], ["replace", "/rnd/riemann?view=overview&sel=2"]);
    let tree = lab.draw();
    assert.match(textOf(tree), new RegExp(`21\\.022039 ?${String(FIRST[1]).slice(9)}`), "the inspector follows the address");
    const goTo = renderedNodes(tree, (node) => node.type === "input" && node.props.id === "riemann-zero-goto")[0];
    goTo.props.onChange({ currentTarget: { value: "3" } });
    await clickRendered(buttonsNamed(lab.draw(), /^Go$/)[0]);
    assert.equal(nav().args[0], "/rnd/riemann?view=overview&sel=3");
    await clickRendered(buttonsNamed(lab.draw(), /^t 10–52 · σ ≤ 1\.5$/)[0]);
    assert.equal(nav().args[0], "/rnd/riemann?view=overview&t0=10&t1=52&s1=1.5&sel=3");
    tree = lab.draw();
    assert.match(textOf(tree), /In: Z\(t\), t ∈ \[10, 52\], σ ≤ 1\.5 · ρₙ for n ≤ 120 · ρ3/);
    const domain = renderedNodes(tree, (node) => node.type === "canvas" && /Domain colouring/.test(node.props["aria-label"] ?? ""))[0];
    let prevented = false;
    domain.props.onKeyDown({ key: "+", shiftKey: false, preventDefault: () => { prevented = true; } });
    assert.ok(prevented);
    assert.equal(nav().args[0], "/rnd/riemann?view=overview&t0=20.5&t1=41.5&s1=1.5&sel=3", "+ zooms about the centre");
    domain.props.onKeyDown({ key: "Home", shiftKey: false, preventDefault() {} });
    assert.equal(nav().args[0], "/rnd/riemann?view=overview&t0=0&t1=30&s1=4&sel=3", "Home returns to the default window");
    await clickRendered(buttonsNamed(lab.draw(), /^Custom range…$/)[0]);
    tree = lab.draw();
    const form = renderedNodes(tree, (node) => node.type === "form")[0];
    const inputs = renderedNodes(form, (node) => node.type === "input");
    inputs[0].props.onChange({ currentTarget: { value: "100" } });
    inputs[1].props.onChange({ currentTarget: { value: "140" } });
    renderedNodes(lab.draw(), (node) => node.type === "form")[0].props.onSubmit({ preventDefault() {} });
    assert.equal(nav().args[0], "/rnd/riemann?view=overview&t0=100&t1=140&s1=4&sel=3");
    assert.ok(lab.runtime.navigation.filter((n) => n.method === "push").length === 0, "window and selection changes replace the entry");
    const phase = buttonsNamed(lab.draw(), /^Phase arg ζ/)[0];
    await clickRendered(phase);
    assert.equal(buttonsNamed(lab.draw(), /^Phase arg ζ/)[0].props["aria-checked"], false, "a layer switch toggles its layer");
    await clickRendered(buttonsNamed(lab.draw(), /^N\(T\) staircase$/)[0]);
    assert.equal(buttonsNamed(lab.draw(), /^N\(T\) staircase$/)[0].props["aria-checked"], true);
    assert.ok(lab.requests.every((request) => request.method === "GET"), "no interaction here writes");
    // The tablist: ←/→ move between views.
    const tablist = renderedNodes(lab.draw(), (node) => node.props?.role === "tablist" && node.props["aria-label"] === "Riemann Lab views")[0];
    tablist.props.onKeyDown({ key: "ArrowRight", preventDefault() {}, currentTarget: { querySelectorAll: () => [] } });
    assert.deepEqual([nav().method, nav().args[0]], ["replace", "/rnd/riemann?view=data"]);
  } finally { lab.restore(); }
});

test("with nothing computed, each instrument says so and offers its one real computation; pressing one sends exactly the request it shows", async () => {
  const run = { runId: NEW_RUN, jobId: NEW_RUN, state: "queued", stopRequested: false, processedBytes: "0", totalBytes: "512", progressUnit: "grid-rows", computation: "zeta-domain", operation: "benchmark", stageLabel: "Waiting in the shared lane", createdAt: "2026-12-01T17:00:00Z", updatedAt: "2026-12-01T17:00:00Z" };
  let posted = false;
  const lab = await mount({
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, capabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: posted ? [run] : [] });
      if (url === "/api/riemann/atlas/computed") return respond(200, { zeros: null, domain: null, hardyZ: null, primeCounting: null, primeCounts: null });
      if (method === "POST" && url === "/api/riemann/computations") { posted = true; return respond(202, { run }); }
      if (method === "POST" && url === `/api/riemann/runs/${NEW_RUN}/cancel`) return respond(202, { run: { ...run, stopRequested: true } });
      if (url === `/api/riemann/runs/${NEW_RUN}`) return respond(200, { run });
      if (url.startsWith(`/api/riemann/runs/${NEW_RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: false });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    let tree = lab.draw();
    let text = textOf(tree);
    assert.match(text, /ζ\(σ \+ it\) has not been computed on this host/);
    assert.match(text, /Z\(t\) has not been computed on this host/);
    assert.match(text, /No zeros have been computed on this host/);
    assert.match(text, /π\(x\) and ψ\(x\) have not been computed on this host/);
    assert.match(text, /Needs a computed zero list/);
    assert.match(text, /Drawn only from a computed domain grid/);
    assert.match(text, /In: Z\(t\), t ∈ default window · no zeros computed/);
    assert.equal(renderedNodes(tree, (node) => node.type === "canvas").length, 0, "no instrument draws without a layer");
    assertHonest(text, "absent");
    assert.equal(lab.requests.filter((r) => r.method !== "GET").length, 0, "reading starts nothing");
    for (const label of [/^Compute the domain colouring$/, /^Compute Z\(t\) for this window$/, /^Compute 1,000 zeros$/, /^Compute zeros here$/, /^Compute π\(x\), ψ\(x\) to 10⁷$/]) {
      const [button] = buttonsNamed(tree, label);
      assert.ok(button, String(label));
      assert.notEqual(button.props.disabled, true, `${label} is offered`);
      assert.ok(button.props["aria-describedby"], `${label} names the request it sends`);
    }
    assert.match(text, /One governed CPU run: ζ\(σ \+ it\) on a 512 × 82 grid, σ ∈ \[0, 4\], t ∈ \[0, 100\]/);
    assert.match(text, /Z\(t\) at 4,000 samples on t ∈ \[0, 100\]/);
    assert.match(text, /at 400 log-spaced x up to 10,000,000/);
    await clickRendered(buttonsNamed(tree, /^Compute the domain colouring$/)[0]);
    const post = lab.requests.find((r) => r.method === "POST");
    assert.equal(post.url, "/api/riemann/computations");
    assert.deepEqual(JSON.parse(post.body), { apiVersion: "riemann-api/v1", kind: "zeta-domain", sigma: [0, 4], t: [0, 100], width: 82, height: 512 });
    assert.match(post.headers["idempotency-key"], /^riemann-ui-/);
    assert.match(lab.runtime.navigation.at(-1).args[0], new RegExp(`run=${NEW_RUN}`), "the run is named in the address");
    await settle(lab);
    tree = lab.draw();
    text = textOf(tree);
    assert.match(text, /Computation · ζ\(σ \+ it\) on a grid \S Queued/, "the monitor names what is computing");
    assert.match(text, /Queued: 0 grid rows evaluated of 512/, "progress in the run's own unit, in place");
    assert.equal(buttonsNamed(tree, /^Compute Z\(t\) for this window$/)[0].props.disabled, true, "one computation at a time in the shared lane");
    assert.match(text, /Waits for the running computation to finish/);
    assert.equal(lab.requests.filter((r) => r.method === "POST").length, 1);
    await clickRendered(buttonsNamed(tree, /^Request cancellation$/)[0]);
    const cancel = lab.requests.find((r) => r.method === "POST" && r.url === `/api/riemann/runs/${NEW_RUN}/cancel`);
    assert.deepEqual(JSON.parse(cancel.body), { apiVersion: "riemann-api/v1" }, "the monitor's cancel is the run's own cancel route");
    assert.match(textOf(lab.draw()), /Stop requested/);
  } finally { lab.restore(); }
});

test("an older server: unreadable computed layers are not 'nothing computed', a missing zero-list layer falls back to the served 100, and absent computations are disabled with their reason", async () => {
  const unreadable = await mount({ routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, capabilities()) : url === "/api/riemann/atlas/computed" ? respond(500, { error: { code: "INTERNAL", message: "disk unreadable" } }) : respond(200, { items: [] }) });
  try {
    const text = textOf(unreadable.draw());
    assert.match(text, /The computed layers could not be read/);
    assert.match(text, /ζ\(σ \+ it\): not known — the computed layers could not be read/);
    assert.match(text, /The zero list could not be read/);
    assert.doesNotMatch(text, /has not been computed on this host/);
  } finally { unreadable.restore(); }

  const partial = await mount({ routes: presentRoutes({ zeroLayer: () => respond(404, { error: { code: "NOT_FOUND", message: "No atlas computation run has that ID." } }) }) });
  try {
    const text = textOf(partial.draw());
    assert.match(text, /100 zeros on σ = ½ up to t = \d+\.\d\d \(first served; reading the full list\)/, "the first 100, said to be partial");
    assert.match(text, /The summary served 100 of 120 zeros computed here/);
    assert.match(text, /\/ 100 served so far/);
  } finally { partial.restore(); }

  const older = await mount({ routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, capabilities({ zetaZeros: { available: true } })) : url === "/api/riemann/atlas/computed" ? respond(200, { zeros: null, primeCounts: null }) : respond(200, { items: [] }) });
  try {
    const tree = older.draw();
    const domain = buttonsNamed(tree, /^Compute the domain colouring$/)[0];
    assert.equal(domain.props.disabled, true);
    assert.match(textOf(tree), /Unavailable: The capabilities route does not offer the ζ domain computation on this host\./);
    assert.notEqual(buttonsNamed(tree, /^Compute zeros here$/)[0].props.disabled, true, "zeros are still offered");
  } finally { older.restore(); }
});

test("the Atlas lays out as a workstation: rail, instruments and inspector from 2xl; instruments first and the inspector below them at phone width", async () => {
  const lab = await mount({ routes: presentRoutes() });
  try {
    const grid = renderedNodes(lab.draw(), (node) => node.props?.["data-riemann-atlas"] !== undefined)[0];
    const tokens = String(grid.props.className).split(/\s+/);
    assert.ok(tokens.includes("grid-cols-[minmax(0,1fr)]") && tokens.includes("lg:grid-cols-[minmax(0,1fr)_340px]") && tokens.includes("2xl:grid-cols-[216px_minmax(0,1fr)_368px]"));
    assert.ok(tokens.includes("items-start"), "columns keep their own height");
    const [rail, main, inspector] = grid.props.children.filter(Boolean);
    assert.ok(String(rail.props.className).includes("order-3") && String(main.props.className).includes("order-1") && String(inspector.props.className).includes("order-2"), "at phone width: instruments, then the inspector, then the rail");
  } finally { lab.restore(); }
});
