/**
 * RIEMANN LAB UI (/rnd/riemann, 2026-12-01).
 *
 * Held here: the R&D workspace switch selects exactly one workspace by the main nav's rule (exact or slash-delimited
 * descendant, longest wins), so /rnd/riemannx never lights Riemann; the view parameters are validated and an invalid
 * value falls back without throwing; and the pure view models never turn a missing measurement into zero or an
 * evidence dimension that did not run into a pass.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const { RND_WORKSPACES, activeRndWorkspace } = await import("@/lib/rnd/workspaces");
const links = await import("@/lib/riemann/ui/links");
const vm = await import("@/lib/riemann/ui/view-model");
const { activeNavHref } = await (await componentRuntime({ pathname: "/" })).load("@/components/nav-links");
const { HYPOTHESES } = await import("@/lib/riemann/research/hypotheses");
const { THEOREMS } = await import("@/lib/riemann/sources/theorems");

const RUN = "3f1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607";

// ── Workspace selection ─────────────────────────────────────────────────────────────────────────────────────────

test("one shared list names the three R&D workspaces in order", () => {
  assert.deepEqual(RND_WORKSPACES.map((w) => [w.href, w.label]), [
    ["/rnd", "Generation Lab"], ["/rnd/forensics", "Forensics Lab"], ["/rnd/riemann", "Riemann Lab"],
  ]);
});

test("a path selects exactly one workspace: exact or descendant, longest wins, and a shared string prefix is not a child", () => {
  const cases = [
    ["/rnd", "/rnd"], ["/rnd/", "/rnd"], ["/rnd/forensics", "/rnd/forensics"], ["/rnd/forensics/scene", "/rnd/forensics"],
    ["/rnd/riemann", "/rnd/riemann"], ["/rnd/riemann/anything/deeper", "/rnd/riemann"],
    ["/rnd/riemann?view=evidence&evidence=lineage", "/rnd/riemann"], ["/rnd/riemann#atlas", "/rnd/riemann"],
    ["/rnd/riemannx", "/rnd"], ["/rnd/riemann-extra", "/rnd"], ["/rnd/forensicsx", "/rnd"], ["/rnd/forensics-old", "/rnd"],
    ["/rndx", null], ["/rnd-riemann", null], ["/", null], ["", null],
  ];
  for (const [path, expected] of cases) assert.equal(activeRndWorkspace(path)?.href ?? null, expected, path);
  assert.equal(activeRndWorkspace(null), null);
  assert.equal(activeRndWorkspace(undefined), null);
});

test("the workspace rule agrees with the main nav's activeNavHref on every case, and the main nav still lights R&D", () => {
  const hrefs = RND_WORKSPACES.map((w) => w.href);
  for (const path of ["/rnd", "/rnd/forensics", "/rnd/forensics/scene", "/rnd/riemann", "/rnd/riemann/x", "/rnd/riemannx", "/rnd/forensicsx", "/rndx"]) {
    assert.equal(activeRndWorkspace(path)?.href ?? null, activeNavHref(path, hrefs), path);
  }
  assert.equal(activeNavHref("/rnd/riemann"), "/rnd", "the main nav lights R&D for the Riemann Lab");
});

test("the workspace row draws every sibling and marks only the open one, for deep links and Back/Forward alike", async () => {
  for (const [pathname, lit] of [["/rnd/riemann", "/rnd/riemann"], ["/rnd/riemann/x", "/rnd/riemann"], ["/rnd/forensics", "/rnd/forensics"], ["/rnd/riemannx", "/rnd"], ["/rnd", "/rnd"]]) {
    const runtime = await componentRuntime({ pathname, clientModules: ["@/components/rnd/workspace-nav"] });
    const { RndWorkspaceNav } = await runtime.load("@/components/rnd/workspace-nav");
    const tree = runtime.render(RndWorkspaceNav, {});
    const anchors = renderedNodes(tree, (node) => node.type === "a");
    assert.deepEqual(anchors.map((a) => a.props.href), ["/rnd", "/rnd/forensics", "/rnd/riemann"], pathname);
    assert.deepEqual(anchors.filter((a) => a.props["aria-current"] === "page").map((a) => a.props.href), [lit], pathname);
    assert.ok(anchors.every((a) => a.props.onClick === undefined), "a workspace link only navigates");
  }
});

test("a switched-on research page joins the row after the siblings, and is lit only on its own path and below", async () => {
  const research = [{ href: "/rnd/research/demo", label: "Demo research" }];
  for (const [pathname, lit] of [["/rnd/research/demo", "/rnd/research/demo"], ["/rnd/research/demo/x", "/rnd/research/demo"], ["/rnd/forensics", "/rnd/forensics"], ["/rnd/research/demox", "/rnd"]]) {
    const runtime = await componentRuntime({ pathname, clientModules: ["@/components/rnd/workspace-nav"] });
    const { RndWorkspaceNav } = await runtime.load("@/components/rnd/workspace-nav");
    const anchors = renderedNodes(runtime.render(RndWorkspaceNav, { research }), (node) => node.type === "a");
    assert.deepEqual(anchors.map((a) => a.props.href), ["/rnd", "/rnd/forensics", "/rnd/riemann", "/rnd/research/demo"], pathname);
    assert.deepEqual(anchors.filter((a) => a.props["aria-current"] === "page").map((a) => a.props.href), [lit], pathname);
    assert.deepEqual(anchors.filter((a) => a.props["data-research"] !== undefined).map((a) => a.props.href), ["/rnd/research/demo"], "the research page is marked as research");
  }
});

// ── View parameters ─────────────────────────────────────────────────────────────────────────────────────────────

test("view parameters are validated: unknown, repeated and malformed values fall back without throwing", () => {
  assert.deepEqual(links.parseRiemannLink({}), links.DEFAULT_RIEMANN_LINK);
  assert.deepEqual(links.parseRiemannLink(null), links.DEFAULT_RIEMANN_LINK);
  const odd = links.parseRiemannLink({ view: "admin", evidence: "everything", math: "<script>", run: "../../etc", hypothesis: "H-NOPE" });
  assert.deepEqual(odd, links.DEFAULT_RIEMANN_LINK);
  for (const view of links.RIEMANN_VIEWS) assert.equal(links.parseRiemannLink({ view }).view, view);
  for (const evidence of links.EVIDENCE_VIEWS) assert.equal(links.parseRiemannLink({ view: "evidence", evidence }).evidence, evidence);
  assert.equal(links.parseRiemannLink({ math: "primes" }).math, "primes");
  assert.equal(links.parseRiemannLink({ view: ["data", "exports"] }).view, "data", "the first of a repeated parameter");
  assert.equal(links.parseRiemannLink(new URLSearchParams(`view=exports&run=${RUN}`)).run, RUN);
  assert.equal(links.parseRiemannLink({ run: RUN.toUpperCase() }).run, null, "only canonical lowercase UUID v4");
  assert.equal(links.parseRiemannLink({ hypothesis: "H-SPEC-1" }).hypothesis, "H-SPEC-1");
});

test("every link has one canonical address that parses back to itself", () => {
  assert.equal(links.riemannHref({}), "/rnd/riemann");
  assert.equal(links.riemannHref({ view: "evidence", evidence: "proofs" }), "/rnd/riemann?view=evidence&evidence=proofs");
  assert.equal(links.riemannHref({ view: "evidence", evidence: "lineage" }), "/rnd/riemann?view=evidence", "the lineage ring is Evidence's default");
  assert.equal(links.riemannHref({ view: "overview", math: "primes" }), "/rnd/riemann?view=overview", "the earlier math switch is read, never written: the Atlas draws both");
  assert.equal(links.riemannHref({ view: "discover", guide: "zeros" }), "/rnd/riemann?view=discover&guide=zeros");
  assert.equal(links.riemannHref({ view: "discover", guide: "primes" }), "/rnd/riemann", "the bare path is Discover's first question");
  assert.equal(links.riemannHref({ view: "discover", run: RUN }), `/rnd/riemann?view=discover&run=${RUN}`, "a parameterised Discover link names its view, so it cannot read as an older Atlas link");
  assert.equal(links.riemannHref({ view: "overview", guide: "zeros" }), "/rnd/riemann?view=overview", "the guide belongs to Discover only");
  assert.equal(links.riemannHref({ view: "data", math: "primes", evidence: "execution" }), "/rnd/riemann?view=data", "subview parameters only on their own view");
  assert.equal(links.riemannHref({ view: "exports", run: RUN }), `/rnd/riemann?view=exports&run=${RUN}`);
  assert.equal(links.riemannHref({ view: "exports", run: "not-a-uuid" }), "/rnd/riemann?view=exports");
  for (const view of links.RIEMANN_VIEWS) {
    const link = { ...links.DEFAULT_RIEMANN_LINK, view, run: links.RUN_VIEWS.has(view) ? RUN : null };
    const href = links.riemannHref(link);
    assert.deepEqual(links.parseRiemannLink(new URLSearchParams(href.split("?")[1] ?? "")), link, href);
  }
});

test("Discover is the default view; every explicit link, and every older link that named no view, still opens what it named", () => {
  assert.equal(links.DEFAULT_RIEMANN_LINK.view, "discover");
  assert.equal(links.parseRiemannLink({}).view, "discover");
  assert.equal(links.parseRiemannLink({ guide: "zeros" }).view, "discover", "a guide alone is Discover");
  assert.equal(links.parseRiemannLink({ guide: "zeros" }).guide, "zeros");
  assert.equal(links.parseRiemannLink({ view: "discover", guide: "<script>" }).guide, "primes", "an unknown guide falls back");
  for (const view of ["overview", "atlas"]) assert.equal(links.parseRiemannLink({ view }).view, "overview", `?view=${view}`);
  for (const legacy of ["t0=10&t1=52", "s1=1.5", "sel=3", "math=primes", `run=${RUN}`]) {
    assert.equal(links.parseRiemannLink(new URLSearchParams(legacy)).view, "overview", `an unnamed ${legacy} link was written by the Atlas`);
  }
  assert.equal(links.parseRiemannLink(new URLSearchParams(`run=${RUN}`)).run, RUN, "the older Atlas link keeps its run");
  for (const view of links.RIEMANN_VIEWS) assert.equal(links.parseRiemannLink(new URLSearchParams(`view=${view}&t0=10&t1=52`)).view, view, "a named view always wins");
  assert.deepEqual(links.ADVANCED_VIEWS, ["overview", "data", "experiments", "compare", "exports"], "the Advanced workstation keeps every earlier view");
  assert.deepEqual(links.RIEMANN_VIEWS.map(links.viewGroup), ["discover", "advanced", "advanced", "advanced", "advanced", "advanced", "evidence"]);
});

// ── View models ─────────────────────────────────────────────────────────────────────────────────────────────────

test("a missing measurement reads Not measured, never zero; a real zero stays a real zero", () => {
  for (const missing of [null, undefined, "", "01", "-1", 3, "1e3"]) {
    assert.equal(vm.formatBytes(missing), "Not measured", String(missing));
    assert.equal(vm.formatDuration(missing), "Not measured", String(missing));
  }
  assert.equal(vm.formatBytes("0"), "0 bytes");
  assert.equal(vm.formatBytes("1"), "1 byte");
  assert.equal(vm.formatBytes("1536"), "1,536 bytes (≈1.50 KiB)");
  assert.equal(vm.formatBytes("4294967296"), "4,294,967,296 bytes (≈4.00 GiB)");
  assert.equal(vm.formatDuration("1234567"), "1.234 ms");
  assert.equal(vm.formatReduction(null, "10"), "Not measured");
  assert.equal(vm.formatReduction("100", null), "Not measured");
  assert.equal(vm.formatReduction("0", "288"), "Undefined for empty input");
  assert.equal(vm.formatReduction("1000", "250"), "75.00% smaller");
  assert.equal(vm.formatReduction("1000", "1288"), "28.80% larger");
  assert.equal(vm.formatReduction("1000", "1000"), "Same size");
});

test("a size change is exact: signed bytes and a percentage that never rounds a nonzero change to 0.00%", () => {
  assert.equal(vm.formatByteDelta("1500000000", "1500034956"), "+34,956 bytes (+0.0023%)");
  assert.equal(vm.formatReduction("1500000000", "1500034956"), "0.0023% larger", "not 0.00% larger");
  assert.equal(vm.formatByteDelta("9000000", "3002986"), "−5,997,014 bytes (−66.63%)");
  assert.equal(vm.formatByteDelta("1000", "1001"), "+1 byte (+0.10%)");
  assert.equal(vm.formatByteDelta("4294967296", "4294967297"), "+1 byte (+0.000000023%)");
  assert.equal(vm.formatByteDelta("10", "10"), "Same size (identical byte count)");
  assert.equal(vm.formatByteDelta("0", "288"), "+288 bytes (percentage undefined for empty input)");
  for (const [a, b] of [[null, "1"], ["1", undefined], ["", "2"], ["1", 2]]) assert.equal(vm.formatByteDelta(a, b), "Not measured");
  assert.equal(vm.formatBytesShort("9000000"), "8.58 MiB");
  assert.equal(vm.formatBytesShort("512"), "512 bytes");
  assert.equal(vm.formatBytesShort(null), "Not measured");
  assert.equal(vm.formatWhen("2026-12-01T11:20:09.123Z"), "2026-12-01 11:20 UTC");
  assert.equal(vm.formatWhen(null), "Time not reported");
});

test("evidence words never say Passed for anything but passed, and an unreported dimension is not a pass", () => {
  assert.equal(vm.evidenceLabel("passed").label, "Passed");
  for (const state of ["not_run", "not_applicable", "failed", "unavailable", null, undefined, "PASSED", "true"]) {
    assert.notEqual(vm.evidenceLabel(state).label, "Passed", String(state));
  }
  assert.equal(vm.evidenceLabel("not_run").label, "Not run");
  assert.equal(vm.evidenceLabel(undefined).label, "Not reported");
  const unavailable = { available: false, reason: "age is not installed on this host" };
  const rows = vm.packEvidenceRows({ integrity: "passed", bitExactRoundTrip: "not_run" }, unavailable);
  assert.deepEqual(rows.map((row) => [row.id, row.label]), [["integrity", "Passed"], ["bitExactRoundTrip", "Not run"], ["envelopeAuthentication", "Unavailable"]]);
  assert.equal(rows[2].detail, "age is not installed on this host", "the host's own reason");
  assert.deepEqual(vm.packEvidenceRows(undefined, { available: true, reason: null }).map((row) => row.label), ["Not reported", "Not reported", "Not reported"]);
});

test("stopping is derived from a pending stop on an active run, and cancellation is reachable only while active", () => {
  assert.equal(vm.describeRun({ state: "running", stopRequested: true }).label, "Stopping");
  assert.equal(vm.describeRun({ state: "running", stopRequested: true }).cancellable, false);
  assert.equal(vm.describeRun({ state: "queued", stopRequested: true }).label, "Queued", "a queued run has no child to stop");
  assert.equal(vm.describeRun({ state: "queued", stopRequested: false }).cancellable, true);
  for (const state of ["completed", "refused", "failed", "cancelled"]) {
    const display = vm.describeRun({ state, stopRequested: true });
    assert.equal(display.terminal, true);
    assert.equal(display.cancellable, false);
  }
  const labels = new Set(Object.values(vm.RUN_STATE_COPY).map((copy) => copy.label));
  assert.equal(labels.size, Object.keys(vm.RUN_STATE_COPY).length, "every state has its own words");
  assert.equal(vm.formatProgress({ processedBytes: "512", totalBytes: null }), "512 bytes processed; total not known");
  assert.equal(vm.formatProgress({ processedBytes: undefined, totalBytes: "10" }), "Progress not reported");
  assert.equal(vm.formatProgress({ processedBytes: "1000", totalBytes: "4096" }), "1,000 bytes processed of 4,096");
});

test("capabilities: anything absent is unavailable with a reason, extras are tolerated, and loading is not empty", () => {
  assert.equal(vm.LOADING_CAPABILITIES.connection, "loading");
  const bare = vm.parseCapabilities({ apiVersion: "riemann-api/v1", requestId: "r", providers: [{ x: 1 }] });
  assert.equal(bare.connection, "ready");
  assert.equal(bare.codecs["zstd/v1"].available, false);
  assert.ok(bare.codecs["zstd/v1"].reason);
  assert.equal(bare.envelope.available, false);
  assert.equal(vm.operationAvailability(bare, "benchmark").available, false);
  assert.ok(vm.operationAvailability(bare, "benchmark").reason);
  const full = vm.parseCapabilities({
    enabled: true, reason: null, host: { id: "dgx-spark", label: "DGX Spark", qualified: true, reason: null },
    operations: [{ operation: "pack", available: true, reason: null }, { operation: "benchmark", available: false, reason: "The benchmark operation is not yet qualified." }],
    codecs: [{ codecId: "raw/v1", levels: null, available: true, reason: null }, { codecId: "zstd/v1", levels: [1, 3, 9, 22], available: true, reason: null }, { codecId: "lz4/v1", available: true }],
    envelope: { profileId: "age-x25519/v1", available: false, reason: "age is not installed on this host" },
    limits: { maxUploadBytes: "4294967296" },
  });
  assert.equal(full.host.label, "DGX Spark");
  assert.deepEqual(full.codecs["zstd/v1"].levels, [1, 3, 9], "only the v1 levels");
  assert.equal("lz4/v1" in full.codecs, false, "a research codec never maps into the production allowlist");
  assert.deepEqual(vm.operationAvailability(full, "benchmark"), { available: false, reason: "The benchmark operation is not yet qualified." });
  assert.equal(full.envelope.reason, "age is not installed on this host");
  assert.equal(full.maxUploadBytes, 4294967296n);
  const disabled = vm.parseCapabilities({ enabled: false, reason: "Set ZB_RIEMANN_ENABLED=1.", operations: [{ operation: "pack", available: true }] });
  assert.deepEqual(vm.operationAvailability(disabled, "pack"), { available: false, reason: "Set ZB_RIEMANN_ENABLED=1." });
  assert.equal(vm.operationAvailability(vm.unreadCapabilities("disconnected", "no route"), "pack").reason, "no route");
});

test("the pack request is exactly the previewed body: raw/v1 carries no level and nothing the server resolves", () => {
  const artifact = { artifactId: RUN, sha256: "a".repeat(64), byteLength: "10", kind: "opaque-source", owner: "riemann" };
  assert.deepEqual(vm.buildPackRequest(artifact, { codecId: "zstd/v1", level: 9 }), {
    apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: RUN, expectedSha256: "a".repeat(64) }, codec: { codecId: "zstd/v1", level: 9 },
  });
  assert.equal(vm.buildPackRequest(artifact, { codecId: "raw/v1", level: 3 }).codec.level, null);
  assert.deepEqual(vm.buildUploadRequest(1536), { apiVersion: "riemann-api/v1", declaredBytes: "1536", purpose: "input" });
  const key = vm.newIdempotencyKey();
  assert.match(key, /^[\x21-\x7e]{16,128}$/);
  assert.notEqual(key, vm.newIdempotencyKey());
});

test("compare rows come only from completed pack runs and their own exact values", () => {
  const base = { schema: "riemann-run-view/v1", jobId: RUN, attemptId: RUN, specSha256: "b".repeat(64), stopRequested: false, revision: 3, processedBytes: "10", totalBytes: "10", receiptId: null, reason: null, createdAt: "t", updatedAt: "t" };
  const output = { artifactId: RUN, sha256: "c".repeat(64), byteLength: "300", kind: "zre", owner: "riemann" };
  const runs = [
    { ...base, runId: RUN, state: "completed", stage: null, output, codec: { codecId: "zstd/v1", level: 3 }, measurements: { inputBytes: "1000", encodeNanoseconds: "2000000" } },
    { ...base, runId: "4f1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607", state: "running", stage: "compressing", output: null },
    { ...base, runId: "5f1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607", state: "completed", stage: null, output },
  ].map(vm.parseRunView);
  const rows = vm.compareRows(runs);
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[0].method, rows[0].shortLabel, rows[0].originalBytes, rows[0].payloadBytes, rows[0].delta, rows[0].reduction, rows[0].encode, rows[0].decode, rows[0].recovery],
    ["zstd/v1 L3", "zstd/v1 L3 · 1,000 bytes in", "1,000 bytes", "300 bytes", "−700 bytes (−70.00%)", "70.00% smaller", "2.000 ms", "Not measured", "Not reported"]);
  assert.equal(rows[1].method, "Codec not reported", "never a spec hash as the method");
  assert.ok(rows.every((row) => !row.method.includes("b".repeat(64)) && !row.shortLabel.includes("b".repeat(16))));
  assert.deepEqual(rows[0].point, { bytes: "300", encodeNanoseconds: "2000000" });
  assert.equal(rows[1].originalBytes, "Not measured");
  assert.equal(rows[1].reduction, "Not measured");
  assert.equal(rows[1].point, null, "no point without a measured time");
});

test("event pages merge by sequence, so a repeated poll never duplicates an event", () => {
  const a = vm.parseEventPage({ events: [{ sequence: 1, kind: "queued" }, { sequence: 2, kind: "claimed", stage: "preflight" }, { kind: "junk" }], nextSequence: 2, terminal: false });
  assert.equal(a.events.length, 2);
  const merged = vm.mergeEvents(a.events, vm.parseEventPage({ events: [{ sequence: 2, kind: "claimed" }, { sequence: 3, kind: "running" }] }).events);
  assert.deepEqual(merged.map((event) => event.sequence), [1, 2, 3]);
  assert.match(vm.errorText({ error: { code: "QUEUE_CAPACITY", message: "Busy." } }, 429), /^QUEUE_CAPACITY: Busy\.$/);
});

// ── The page shell, rendered ────────────────────────────────────────────────────────────────────────────────────

export const RIEMANN_CLIENT_MODULES = [
  "@/components/rnd/riemann/riemann-lab", "@/components/rnd/riemann/use-riemann-lab", "@/components/rnd/riemann/riemann-kit",
  "@/components/rnd/riemann/riemann-atlas", "@/components/rnd/riemann/riemann-overview", "@/components/rnd/riemann/riemann-data",
  "@/components/rnd/riemann/riemann-experiments", "@/components/rnd/riemann/riemann-compare", "@/components/rnd/riemann/riemann-exports",
  "@/components/rnd/riemann/riemann-evidence", "@/components/rnd/riemann/riemann-atlas-arith", "@/components/rnd/riemann/riemann-atlas-inspector",
  "@/components/rnd/riemann/use-riemann-atlas", "@/components/rnd/riemann/riemann-lineage", "@/components/rnd/riemann/use-riemann-lineage",
  "@/components/rnd/riemann/riemann-instruments", "@/components/rnd/riemann/use-riemann-results",
  "@/components/rnd/riemann/riemann-discover", "@/components/rnd/riemann/riemann-discover-kit", "@/components/rnd/riemann/riemann-discover-math",
  "@/components/rnd/riemann/riemann-discover-data", "@/components/rnd/riemann/riemann-discover-claims",
];

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Re-render and run the effects that render registered (capability-gated reads), twice. */
async function settle(lab) {
  for (let i = 0; i < 2; i += 1) { lab.draw(); await lab.runtime.flushEffects(); }
}

async function mountLab({ search = "", routes }) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: RIEMANN_CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const initial = links.parseRiemannLink(new URLSearchParams(search));
  const draw = () => runtime.render(RiemannLab, { initial });
  draw();
  await runtime.flushEffects();
  await runtime.flushEffects();
  return { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
}

const tabsOf = (tree) => renderedNodes(tree, (node) => node.props?.role === "tab" && String(node.props.id ?? "").startsWith("riemann-view-tab-"));
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");

function assertNoInventedZeros(text, where) {
  assert.doesNotMatch(text, /(^|[^\d,.])0 bytes/, `${where}: no "0 bytes" for an unmeasured value`);
  assert.doesNotMatch(text, /(^|[^\d.])0(\.0+)?%/, `${where}: no "0%" for an unmeasured value`);
}

/** Host elements that may not sit inside a <p>: the browser closes the paragraph before them, so the server HTML and the
 *  client tree disagree and React throws hydration error #418 (live 2026-12-01: two <p id=…><Eyebrow/></p> on Experiments). */
const BLOCK_IN_P = new Set(["p", "div", "section", "ul", "ol", "li", "dl", "table", "pre", "h1", "h2", "h3", "h4", "h5", "h6", "header", "footer", "nav", "aside", "form", "fieldset", "figure", "details", "blockquote", "hr"]);
function blocksInParagraphs(tree) {
  const found = [];
  function walk(node, inP) {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, inP));
    if (!node || typeof node !== "object") return;
    const tag = typeof node.type === "string" ? node.type : null;
    if (tag && inP && BLOCK_IN_P.has(tag)) found.push(`<${tag}> in <p> ${String(node.props?.id ?? node.props?.className ?? "").slice(0, 60)}`);
    walk(node.props?.children, inP || tag === "p");
  }
  walk(tree, false);
  return found;
}

test("no Riemann view nests a block element inside a paragraph (the server HTML must hydrate unchanged)", async () => {
  for (const view of links.RIEMANN_VIEWS) {
    const lab = await mountLab({
      search: `view=${view}`,
      routes: (method, url) => url.startsWith("/api/riemann/runs") ? respond(200, { apiVersion: "riemann-api/v1", requestId: "r", items: [], nextCursor: null }) : respond(404, undefined),
    });
    try {
      const tree = lab.draw();
      assert.ok(renderedNodes(tree, (node) => node.type === "p").length > 0, `${view}: the walk sees host paragraphs`);
      assert.deepEqual(blocksInParagraphs(tree), [], view);
    } finally { lab.restore(); }
  }
});

test("the Riemann Lab shell renders seven views as a tablist, reads only GETs on mount, and shows honest empty and unavailable states", async () => {
  for (const view of links.RIEMANN_VIEWS) {
    const lab = await mountLab({
      search: `view=${view}`,
      routes: (method, url) => url.startsWith("/api/riemann/capabilities") ? respond(404, undefined) : url.startsWith("/api/riemann/runs") ? respond(200, { apiVersion: "riemann-api/v1", requestId: "r", items: [], nextCursor: null }) : respond(500, {}),
    });
    try {
      const tree = lab.draw();
      const tabs = tabsOf(tree);
      assert.deepEqual(tabs.map((tab) => renderedText(tab).replace(/\s+/g, " ").trim()), ["Discover", "Atlas", "Data", "Experiments", "Compare", "Exports", "Evidence"], view);
      assert.deepEqual(tabs.filter((tab) => tab.props["aria-selected"]).map((tab) => tab.props.id), [`riemann-view-tab-${view}`]);
      assert.deepEqual(tabs.map((tab) => tab.props.tabIndex), tabs.map((tab) => (tab.props["aria-selected"] ? 0 : -1)), "roving tab stop");
      assert.ok(lab.requests.every((request) => request.method === "GET"), `${view}: mount is read-only`);
      const lineageReads = [...HYPOTHESES.map((h) => h.hypothesisId), ...THEOREMS.map((t) => t.name)].map((subject) => `/api/riemann/lineage?subject=${encodeURIComponent(subject)}`);
      const mountReads = ["/api/riemann/artifacts?kind=opaque-source&limit=100", "/api/riemann/capabilities", "/api/riemann/runs?limit=25", ...(view === "overview" || view === "discover" ? ["/api/riemann/atlas/computed"] : []), ...(view === "evidence" ? lineageReads : []),
        /* The workbench views read what every run found (GET /results); Experiments also reads the frozen designs. */
        ...(view === "experiments" || view === "compare" ? ["/api/riemann/results?limit=50"] : []), ...(view === "experiments" ? ["/api/riemann/experiments?limit=50"] : [])].sort();
      assert.deepEqual([...new Set(lab.requests.map((request) => request.url))].sort(), mountReads, "the computed atlas layer is read only by the Atlas and Discover, the lineage only by Evidence");
      const text = textOf(tree);
      assert.match(text, /Riemann Lab/);
      assertNoInventedZeros(text, view);
      if (view === "overview") {
        assert.match(text, /Capabilities unavailable/);
        assert.match(text, /The computed layers could not be read/, "an unreadable computed-atlas route says so, never empty instruments");
        assert.doesNotMatch(text, /No zeros have been computed on this host/, "unreadable is not the same as nothing computed");
      }
      if (view === "discover") {
        assert.match(text, /How are the prime numbers spread out\?/, "Discover opens on its first question");
        assert.match(text, /Up to 10,000 there are 1,229 primes/, "the live sketch is drawn at once, from the Lab's own sieve");
        assert.match(text, /Live sketch: drawn in your browser/, "a sketch says it is not a recorded computation");
        assert.match(text, /could not be reached/, "an unreadable Lab says so; the sketch still works");
        assert.match(text, /The recorded results could not be read/, "an unreadable computed route is said as unreadable, never as nothing measured");
        assert.doesNotMatch(text, /binary64/, "the workstation's arithmetic chip is not on Discover");
      }
      if (view === "data") {
        assert.match(text, /No inputs yet/);
        assert.match(text, /The server's input list could not be read/, "an unreadable list says so, never an empty library");
        assert.match(text, /Unavailable:/, "upload is unavailable with its reason while capabilities cannot be read");
        const actions = renderedNodes(tree, (node) => node.type === "button" && ["Upload file", "Create fixture", "Choose Studio artifact"].includes(renderedText(node).trim()));
        assert.deepEqual(actions.map((button) => [renderedText(button).trim(), button.props.disabled]), [["Upload file", true], ["Create fixture", true], ["Choose Studio artifact", true]], "one row, each disabled with its reason");
        assert.ok(actions.every((button) => button.props["aria-describedby"]));
      }
      if (view === "experiments") {
        assert.match(text, /H-ARITH-1/);
        assert.match(text, /Conditional algorithm validation/);
        const submit = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Submit governed run")[0];
        assert.equal(submit.props.disabled, true);
        assert.ok(submit.props["aria-describedby"], "the disabled submit names its reason");
      }
      if (view === "compare") {
        assert.match(text, /No benchmark has run on this installation/);
        assert.match(text, /No measured pack runs yet/);
        assert.match(text, /No conclusion yet/);
      }
      if (view === "exports") {
        assert.match(text, /No input could be listed/);
        const envelope = renderedNodes(tree, (node) => node.type === "input" && node.props.type === "checkbox")[0];
        assert.equal(envelope.props.disabled, true);
      }
      if (view === "evidence") {
        assert.match(text, /The lineage could not be read/, "an unreadable lineage route says so, never an empty ring");
        assert.match(text, /Lean community riemann-hypothesis/, "the registered sources are listed from the registry");
        assert.doesNotMatch(text, /RH verified here(?!”)/);
      }
    } finally { lab.restore(); }
  }
});

test("Riemann Lab submits exact upload, pack and cancel requests from its real controls and shows separate evidence rows", async () => {
  const artifact = { artifactId: "11111111-2222-4333-8444-555555555555", sha256: "d".repeat(64), byteLength: "1536", kind: "opaque-source", owner: "riemann" };
  const runBase = { schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), revision: 1, processedBytes: "0", totalBytes: "1536", receiptId: null, reason: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
  let runState = { ...runBase, state: "running", stage: "compressing", stopRequested: false, output: null };
  const lab = await mountLab({
    search: "view=data",
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, { apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
        operations: [{ operation: "pack", available: true }, { operation: "benchmark", available: false, reason: "The benchmark operation is not yet qualified." }],
        codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
        envelope: { profileId: "age-x25519/v1", available: false, reason: "age is not installed on this host" } });
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
      if (method === "POST" && url === "/api/riemann/uploads") return respond(201, { upload: { uploadId: "up_1", expiresAt: "x" } });
      if (method === "PUT" && url === "/api/riemann/uploads/up_1/bytes") return respond(201, { artifact });
      if (method === "POST" && url === "/api/riemann/runs") return respond(202, { run: runState });
      if (method === "POST" && url === `/api/riemann/runs/${RUN}/cancel`) { runState = { ...runState, stopRequested: true }; return respond(202, { run: runState }); }
      if (url === `/api/riemann/runs/${RUN}`) return respond(200, { run: runState });
      if (url.startsWith(`/api/riemann/runs/${RUN}/events`)) return respond(200, { events: [{ sequence: 1, kind: "queued" }], nextSequence: 1, terminal: false });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    let tree = lab.draw();
    assert.match(textOf(tree), /DGX Spark/);
    const file = new File([new Uint8Array(1536)], "sample.bin");
    const input = renderedNodes(tree, (node) => node.type === "input" && node.props.type === "file")[0];
    input.props.onChange({ currentTarget: { files: [file], value: "" } });
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const created = lab.requests.find((request) => request.method === "POST" && request.url === "/api/riemann/uploads");
    assert.deepEqual(JSON.parse(created.body), { apiVersion: "riemann-api/v1", declaredBytes: "1536", purpose: "input", label: "sample.bin" }, "the file's own name travels as the upload label");
    assert.match(created.headers["idempotency-key"], /^riemann-ui-/);
    const put = lab.requests.find((request) => request.method === "PUT");
    assert.equal(put.url, "/api/riemann/uploads/up_1/bytes");
    assert.equal(put.headers["content-type"], "application/octet-stream");
    assert.equal(put.body, file, "the file's own bytes, streamed");
    tree = lab.draw();
    assert.match(textOf(tree), new RegExp("d".repeat(64)), "the full SHA-256, not truncated");
    assert.match(textOf(tree), /1,536 bytes/);

    const press = async (label) => {
      const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
      assert.ok(button, `an enabled "${label}"`);
      await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
      for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    await press("Export…");
    assert.equal(lab.runtime.navigation.at(-1).args[0], "/rnd/riemann?view=exports");
    assert.equal(lab.requests.filter((request) => request.url === "/api/riemann/runs" && request.method === "POST").length, 0, "nothing queued before Create export");
    await press("Preview request");
    tree = lab.draw();
    const frozen = renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Frozen pack request")[0];
    const previewText = renderedText(frozen);
    const key = /Idempotency-Key: (\S+)/.exec(previewText)[1];
    const previewBody = JSON.parse(previewText.slice(previewText.indexOf("{")));
    await press("Create export");
    const admission = lab.requests.find((request) => request.url === "/api/riemann/runs" && request.method === "POST");
    assert.deepEqual(JSON.parse(admission.body), previewBody, "exactly the previewed body");
    assert.deepEqual(previewBody, { apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: artifact.artifactId, expectedSha256: artifact.sha256 }, codec: { codecId: "zstd/v1", level: 3 } });
    assert.equal(admission.headers["idempotency-key"], key, "under the previewed key");
    assert.equal(lab.runtime.navigation.at(-1).args[0], `/rnd/riemann?view=exports&run=${RUN}`, "refresh-safe: the address names the run");
    lab.draw();
    await lab.runtime.flushEffects();
    tree = lab.draw();
    assert.match(textOf(tree), /Running/);
    await press("Request cancellation");
    const cancel = lab.requests.find((request) => request.url === `/api/riemann/runs/${RUN}/cancel`);
    assert.deepEqual(JSON.parse(cancel.body), { apiVersion: "riemann-api/v1" });
    tree = lab.draw();
    assert.match(textOf(tree), /Stopping/);
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Request cancellation").length, 0, "no second stop while one is pending");

    runState = { ...runBase, state: "completed", stage: "publishing", stageLabel: null, stopRequested: false, output: { artifactId: "66666666-2222-4333-8444-555555555555", sha256: "f".repeat(64), byteLength: "700", kind: "zre", owner: "riemann" },
      evidence: { integrity: "passed", bitExactRoundTrip: "passed", envelopeAuthentication: "not_run" }, measurements: { inputBytes: "1536", innerBytes: "700", encodeNanoseconds: null } };
    lab.runtime.dispose();
    const done = await mountLab({ search: `view=exports&run=${RUN}`, routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, { enabled: true, operations: [{ operation: "pack", available: true }], envelope: { available: false, reason: "age is not installed on this host" } }) : url.startsWith("/api/riemann/runs?") ? respond(200, { items: [runState] }) : url === `/api/riemann/runs/${RUN}` ? respond(200, { run: runState }) : respond(200, { events: [], nextSequence: null, terminal: true }) });
    try {
      tree = done.draw();
      const text = textOf(tree);
      assert.match(text, /Completed/);
      assert.match(text, /Container integrity \S Passed/);
      assert.match(text, /Exact restored bytes \S Passed/);
      assert.match(text, /Envelope authentication \S Unavailable age is not installed on this host/);
      assert.match(text, /Size change −836 bytes \(−54\.42%\)/);
      assert.match(text, /Encode Not measured/);
      assert.match(text, /Stage Finished/, "a completed run has no current stage");
      assert.doesNotMatch(text, /Stage publishing/, "never the last stage it passed through");
      const receipt = renderedNodes(tree, (node) => node.props?.["data-workbench-panel"] === "riemann-receipt")[0];
      assert.ok(receipt, "the verification side panel is drawn");
      const receiptText = textOf(receipt);
      assert.match(receiptText, /What this run verified/);
      assert.match(receiptText, /Container integrity \S Passed/);
      assert.doesNotMatch(receiptText, /Not run/, "the side panel never contradicts the passed result below it");
      const download = renderedNodes(tree, (node) => node.type === "a" && node.props.href === "/api/riemann/artifacts/66666666-2222-4333-8444-555555555555")[0];
      assert.ok(download, "the finalized .zre downloads from its artifact route");
      assert.ok(done.requests.every((request) => request.method === "GET"), "reopening a run by its link reads only");
    } finally { done.restore(); }
  } finally { lab.restore(); }
});

// ── Charts, run summaries, reports and the research flow (2026-12-01, second pass) ───────────────────────────

const chart = await import("@/lib/riemann/ui/chart");
const bench = await import("@/lib/riemann/ui/bench");

test("chart labels are placed without covering each other or leaving the plot, and a label that cannot fit is cut or dropped, never overdrawn", () => {
  const bounds = { minX: 0, maxX: 200, minY: 0, maxY: 100 };
  // Three labels that all want the same spot: the first takes it, the next its second choice, the third has none.
  const want = () => [{ x: 10, y: 10, w: 60, h: 12 }, { x: 10, y: 30, w: 60, h: 12 }];
  const placed = chart.placeLabels(["a", "b", "c"], want, bounds);
  assert.deepEqual(placed.map((p) => p && p.candidate), [0, 1, null]);
  // A box past the right edge is never used, and a reserved box (a caption) is respected.
  const edge = chart.placeLabels(["x"], () => [{ x: 170, y: 10, w: 60, h: 12 }, { x: 100, y: 10, w: 60, h: 12 }, { x: 100, y: 40, w: 60, h: 12 }], bounds, [{ x: 90, y: 5, w: 100, h: 15 }]);
  assert.deepEqual(edge[0].box, { x: 100, y: 40, w: 60, h: 12 });
  // The measured width grows with the text, so an id plus its verdict is wider than the id alone (the timeline overlap).
  assert.ok(chart.estimateTextWidth("H-SPEC-1 inconclusive") > chart.estimateTextWidth("H-SPEC-1") + 60);
  // Arm names fit a column sized for them; a narrow column cuts with an ellipsis instead of clipping the first letters.
  const arm = "wav.v1/none/lift53x4/planes";
  assert.equal(chart.fitText(arm, chart.estimateTextWidth(arm)), arm);
  const cut = chart.fitText(arm, 90);
  assert.ok(cut.endsWith("…") && cut.startsWith("wav.v1/") && chart.estimateTextWidth(cut) <= 90 + 7, cut);
});

test("axes go logarithmic across orders of magnitude, with real decade ticks, and every point stays inside the plot", () => {
  assert.deepEqual(chart.logTicks(31.402, 5483.814), [10, 100, 1000, 10000]);
  assert.deepEqual(chart.logTicks(3002986, 1500034956), [1e6, 1e7, 1e8, 1e9, 1e10]);
  assert.deepEqual(chart.logTicks(20, 80), [10, 20, 50, 100], "within one decade, 2× and 5× ticks too");
  const time = chart.chooseAxis([31.402, 5483.814], chart.msTickLabel);
  assert.equal(time.kind, "log");
  assert.deepEqual(time.ticks.map((tick) => tick.label), ["10 ms", "100 ms", "1 s", "10 s"]);
  const bytes = chart.chooseAxis([3002986, 1500034956], chart.byteTickLabel);
  assert.equal(bytes.kind, "log");
  assert.deepEqual(bytes.ticks.map((tick) => tick.label), ["1 MB", "10 MB", "100 MB", "1 GB", "10 GB"]);
  for (const value of [3002986, 1500034956]) assert.ok(bytes.fraction(value) > 0 && bytes.fraction(value) < 1, "neither run is pinned to a corner");
  const near = chart.chooseAxis([100, 120], chart.msTickLabel);
  assert.equal(near.kind, "linear");
  assert.ok(near.ticks.length >= 2 && near.min <= 100 && near.max >= 120);
  const frame = chart.chartFrame(1450);
  assert.ok(frame.height <= 520, "bounded height at 1920");
  assert.equal(chart.chartFrame(330).width, 330, "laid out at the drawn width, so text stays in CSS pixels");
  for (const fraction of [0, 1]) {
    const x = chart.plotX(frame, fraction);
    const y = chart.plotY(frame, fraction);
    assert.ok(x > frame.left && x < frame.width - frame.right && y > frame.top && y < frame.height - frame.bottom);
  }
});

const BENCH_RUN = "7a1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607";
const EXPERIMENT_REVISION = "8b1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607";
const DATASET_REVISION = "9c1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607";
const packRun = {
  schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "b".repeat(64), state: "completed", stage: null, stopRequested: false, revision: 4,
  processedBytes: "9000000", totalBytes: "9000000", receiptId: null, reason: null, createdAt: "2026-12-01T11:19:00Z", updatedAt: "2026-12-01T11:20:09Z",
  codec: { codecId: "zstd/v1", level: 3 }, input: { artifactId: "11111111-2222-4333-8444-555555555555", sha256: "a".repeat(64), byteLength: "9000000" },
  output: { artifactId: "66666666-2222-4333-8444-555555555555", sha256: "c".repeat(64), byteLength: "3002986", kind: "zre", owner: "riemann" },
  measurements: { inputBytes: "9000000", encodeNanoseconds: "31402000" }, experimentRevisionId: null, datasetRevisionId: null,
};
const benchRun = { ...packRun, runId: BENCH_RUN, codec: null, input: null, output: null, measurements: undefined, experimentRevisionId: EXPERIMENT_REVISION, datasetRevisionId: DATASET_REVISION };

test("a run reads as what ran — operation, codec, bytes in → out, state, time — never a bare UUID", () => {
  const pack = vm.summarizeRun(vm.parseRunView({ run: packRun }));
  assert.equal(pack.title, "Pack · zstd/v1 L3");
  assert.equal(pack.detail, "8.58 MiB in → 2.86 MiB out · −5,997,014 bytes (−66.63%)");
  assert.equal(pack.when, "2026-12-01 11:20 UTC");
  assert.equal(pack.state.label, "Completed");
  const bench1 = vm.summarizeRun(vm.parseRunView({ run: benchRun }));
  assert.equal(bench1.operation, "benchmark");
  assert.match(bench1.title, /^Benchmark · /);
  for (const summary of [pack, bench1]) {
    assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(summary.title) && !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(summary.detail), "the identifier is secondary text, not the headline");
  }
  const raw = vm.summarizeRun(vm.parseRunView({ run: { ...packRun, codec: { codecId: "raw/v1", level: null } } }));
  assert.equal(raw.title, "Pack · raw/v1 store");
});

function report({ trials = [] } = {}) {
  const outcome = (ok, failed = 0) => ({ ok, failed, timeout: 0, cancelled: 0 });
  const totals = (input, output) => ({ inputBytes: input, outputBytes: output, payloadBytes: output, framingBytes: "120", bytesSavedSigned: "0", sizeFraction: 0.5 });
  const timing = { samples: 10, tailReliable: false, encodeNs: { median: 2500000, p95: 3100000 }, decodeNs: { median: 900000, p95: 1200000 }, totalNs: { median: 3400000, p95: 4300000 } };
  const arm = (armId, extra) => ({ armId, outcomes: { timed: outcome(10), warmup: outcome(2) }, complete: true, incompleteReasons: [], totals: totals("200000", "90000"), perFile: [], perFamily: [{ family: "integer-sequence", files: 2, inputBytes: "200000", outputBytes: "90000", framingBytes: "120", sizeFraction: 0.45 }], timing, ...extra });
  return {
    schema: "riemann-bench-report/v1", runLabel: "r", truncated: false, truncation: null, timingScope: "memory-to-memory/v1", contention: "quiet",
    dataset: { datasetId: "d", manifestSha256: "f".repeat(64), driftCheck: "passed", splits: ["train", "development"], purpose: "development", heldOut: { grantedHeldOutAccesses: 0, refusedHeldOutRequests: 0, heldOutAccessedMoreThanOnce: false }, accessEvents: [] },
    plan: { fileIds: ["a", "b"], armIds: ["zstd/v1@3", "zstd/v1@9", "research:delta_mod.v1/u16le+zstd/v1@3"], repetitions: 5, warmup: 1, plannedTrials: 36, seed: "1" },
    host: { cpuModel: "Cortex-X925", logicalCores: 20, totalMemoryBytes: "1", platform: "linux", arch: "arm64", osRelease: "x" },
    recipe: { schema: "riemann-bench-recipe/v1", baselineArmId: "zstd/v1@3", bootstrapIterations: 2000, bootstrapSeed: "1", confidence: 0.95, decimals: 6, rules: [] },
    trialCount: 36, trials,
    derived: {
      trialCount: 36, outcomes: { ok: 34, failed: 2, timeout: 0, cancelled: 0 }, phases: { warmup: 6, timed: 30 }, fileIds: ["a", "b"],
      arms: [
        arm("zstd/v1@3"),
        arm("zstd/v1@9", { totals: totals("200000", "85000") }),
        { armId: "research:delta_mod.v1/u16le+zstd/v1@3", outcomes: { timed: outcome(8, 2), warmup: outcome(2) }, complete: false, incompleteReasons: ["failed:encode_error"], totals: null, perFile: null, perFamily: null, timing: null },
      ],
      paired: [
        { armId: "zstd/v1@9", baselineArmId: "zstd/v1@3", status: "computed", reason: null, files: 2, size: { estimate: 0.94, low: 0.91, high: 0.97, groups: 2 }, time: { estimate: 1.4, low: 0.8, high: 2.1, groups: 2 }, timeReason: null, perFile: [] },
        { armId: "research:delta_mod.v1/u16le+zstd/v1@3", baselineArmId: "zstd/v1@3", status: "not_computed", reason: "arm_incomplete", files: 0, size: null, time: null, timeReason: null, perFile: null },
      ],
      ranking: { bySize: ["zstd/v1@9", "zstd/v1@3"], notRanked: [] },
    },
    limitations: ["Two files only."], unavailableBaselines: [{ armId: "lz4-frame", status: "not_run", reason: "unavailable_dependency" }],
    claims: { performance: "none", promotion: "disabled_until_held_out_qualification", note: "Instrument output on the stated dataset revision." },
  };
}

const failedTrial = {
  schema: "riemann-bench-trial/v1", runLabel: "r", trialIndex: 7, fileId: "fixtures/a.bin", family: "integer-sequence", sourceGroup: "g, 1", split: "train",
  armId: "research:delta_mod.v1/u16le+zstd/v1@3", phase: "timed", repetition: 2, blockOrder: 3, inputBytes: "100000", inputSha256: "a".repeat(64), outcome: "failed",
  reason: { code: "encode_error", detail: "threw \"bad\", then stopped" }, outputBytes: null, reportedBytes: null, payloadBytes: null, framingBytes: null,
  encodeNs: null, decodeNs: null, totalNs: null, stages: [], restorationVerified: false, independentVerification: "not_run", rssBytesAfter: null, timingScope: "memory-to-memory/v1",
};
const okTrial = { ...failedTrial, trialIndex: 8, armId: "zstd/v1@3", sourceGroup: "g1", outcome: "ok", reason: null, outputBytes: "45000", payloadBytes: "44940", framingBytes: "60", encodeNs: "2500000", decodeNs: "900000", totalNs: "3400000", restorationVerified: true, independentVerification: "passed" };

test("a report: incomplete arms carry no totals, an interval including 1 is No conclusion, one excluding 1 is a finding on this dataset revision only", () => {
  const view = bench.parseBenchReport({ apiVersion: "riemann-api/v1", requestId: "r", report: report({ trials: [failedTrial, okTrial] }) });
  assert.ok(view);
  const research = view.arms.find((arm) => arm.research);
  assert.equal(research.complete, false);
  assert.deepEqual([research.outputBytes, research.delta, research.encodeMedian], ["Not measured", "Not measured", "Not measured"], "no totals for an incomplete arm");
  assert.deepEqual(research.incompleteReasons, ["failed:encode_error"]);
  assert.equal(research.paired.sizeFinding, "Not computed: this arm is incomplete.");
  const l9 = view.arms.find((arm) => arm.armId === "zstd/v1@9");
  assert.match(l9.paired.sizeFinding, /^On this dataset revision, zstd\/v1 L9 artifacts were smaller than zstd\/v1 L3's: ratio 0\.9400, 95% interval 0\.9100–0\.9700 over 2 source groups, which excludes 1\.$/);
  assert.match(l9.paired.timeFinding, /^No conclusion: the time ratio 1\.4000 has a 95% interval 0\.8000–2\.1000/);
  assert.equal(l9.delta, "−115,000 bytes (−57.50%)");
  assert.equal(l9.encodeMedian, "2.500 ms");
  assert.match(l9.tailNote, /not reliable/);
  assert.equal(view.failedTrials.length, 1);
  assert.equal(view.failedTrials[0].reason, "encode_error: threw \"bad\", then stopped");
  assert.equal(bench.parseBenchReport({ report: { schema: "something-else" } }), null);
  for (const arm of view.arms) assert.doesNotMatch(`${arm.label} ${arm.paired?.sizeFinding ?? ""}`, /winner|best|faster overall/i);
});

test("the trials CSV is built from the raw records: one row per trial, failures included, null as an empty cell", () => {
  const csv = bench.trialsCsv([failedTrial, okTrial]);
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[0], bench.TRIAL_CSV_COLUMNS.join(","));
  const header = lines[0].split(",");
  const failedRow = lines[1];
  assert.match(failedRow, /^7,fixtures\/a\.bin,integer-sequence,"g, 1",train,/);
  assert.match(failedRow, /,failed,encode_error,"threw ""bad"", then stopped",100000,/);
  assert.match(failedRow, /,100000,a{64},,,,,,,false,not_run,/, "null measurements are empty, never 0");
  const okCells = lines[2].split(",");
  assert.equal(okCells[header.indexOf("outputBytes")], "45000");
  assert.equal(okCells[header.indexOf("totalNs")], "3400000");
  assert.match(bench.trialsCsv([{ ...okTrial, fileId: "=HYPERLINK(1)" }]), /"'=HYPERLINK\(1\)"/, "a formula-looking cell is neutralised");
});

const readyCapabilities = (extra = {}) => ({
  apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "benchmark", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
  envelope: { available: false, reason: "age is not installed on this host" },
  fixtures: { available: true, generators: 2 },
  experiments: { lanes: [{ hypothesisId: "H-CMP-1", available: true, reason: null }, { hypothesisId: "H-ARITH-1", available: false, reason: "The arithmetic lane is phase P08." }] },
  ...extra,
});
const fixtureArtifact = { artifactId: "22222222-2222-4333-8444-555555555555", sha256: "e".repeat(64), byteLength: "65536", kind: "opaque-source", owner: "riemann", createdAt: "2026-12-01T10:00:00Z", label: null, provenance: { generatorId: "monotone-u16le", generatorVersion: 1, seed: "7", family: "integer-sequence" } };

test("Compare renders what ran, and a benchmark report with an incomplete arm, from the routes' own records", async () => {
  const lab = await mountLab({
    search: `view=compare&run=${BENCH_RUN}`,
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [packRun, benchRun], nextCursor: null });
      if (url === `/api/riemann/runs/${BENCH_RUN}/report`) return respond(200, { apiVersion: "riemann-api/v1", requestId: "r", report: report({ trials: [failedTrial, okTrial] }) });
      if (url === `/api/riemann/runs/${BENCH_RUN}`) return respond(200, { run: benchRun });
      if (url.startsWith(`/api/riemann/runs/${BENCH_RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: true });
      if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [fixtureArtifact], nextCursor: null });
      if (url === "/api/riemann/datasets") return respond(200, { items: [] });
      if (url === "/api/riemann/fixtures/generators") return respond(200, { items: [] });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    await settle(lab);
    const tree = lab.draw();
    const text = textOf(tree);
    assert.ok(lab.requests.some((request) => request.url === `/api/riemann/runs/${BENCH_RUN}/report`), "the chosen report is read");
    assert.ok(lab.requests.every((request) => request.method === "GET"), "reading a report only reads");
    assert.match(text, /Findings on this dataset revision only/);
    assert.match(text, /Incomplete — no totals, timing or comparison\. Reasons: failed:encode error\./);
    assert.match(text, /Failed, timed-out and cancelled trials \( ?1 ?\)/);
    assert.match(text, /No conclusion: the time ratio/);
    assert.match(text, /zstd\/v1 L3 · 8\.58 MiB in/, "the plot's short label");
    assert.match(text, /−5,997,014 bytes \(−66\.63%\)/);
    assert.doesNotMatch(text, /winner/i);
    assertNoInventedZeros(text, "compare with a report");
    const csvButton = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Download raw trials (CSV)");
    assert.equal(csvButton.length, 1);
    const marks = renderedNodes(tree, (node) => node.type === "g" && node.props.role === "button" && /delivered/.test(node.props["aria-label"] ?? ""));
    assert.equal(marks.length, 1, "one measured pack point");
    assert.ok(!/[0-9a-f]{64}/.test(renderedText(marks[0])), "the plot label is short, never a spec hash");
  } finally { lab.restore(); }

});

test("Data lists the server's inputs with provenance and creates a seeded fixture with exactly the shown request", async () => {
  const lab = await mountLab({
    search: "view=data",
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
      if (method === "GET" && url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [fixtureArtifact], nextCursor: null });
      if (url === "/api/riemann/fixtures/generators") return respond(200, { items: [{ generatorId: "monotone-u16le", version: 1, family: "integer-sequence", description: "Nondecreasing u16.", maxBytes: "1048576" }] });
      if (url === "/api/riemann/datasets") return respond(200, { items: [] });
      if (method === "POST" && url === "/api/riemann/fixtures") return respond(201, { apiVersion: "riemann-api/v1", requestId: "r", artifact: { ...fixtureArtifact, artifactId: "33333333-2222-4333-8444-555555555555" } });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    await settle(lab);
    let tree = lab.draw();
    let text = textOf(tree);
    assert.match(text, /monotone-u16le fixture · 64\.00 KiB/);
    assert.match(text, /Fixture monotone-u16le v1, seed 7 · recorded 2026-12-01 10:00 UTC/);
    assert.match(text, /1 input on this server/);
    assert.ok(lab.requests.some((request) => request.url === "/api/riemann/fixtures/generators"), "generators are read once fixtures are offered");
    const press = async (label) => {
      const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
      assert.ok(button, `an enabled "${label}"`);
      await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
      for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    await press("Create fixture");
    assert.equal(lab.requests.filter((request) => request.method === "POST").length, 0, "opening the form sends nothing");
    tree = lab.draw();
    assert.match(textOf(tree), /Sends POST \/api\/riemann\/fixtures with monotone-u16le ?, seed 1 ?, 65,536 bytes/);
    await press("Generate fixture");
    const post = lab.requests.find((request) => request.method === "POST" && request.url === "/api/riemann/fixtures");
    assert.deepEqual(JSON.parse(post.body), { apiVersion: "riemann-api/v1", generatorId: "monotone-u16le", seed: "1", byteLength: "65536" });
    assert.match(post.headers["idempotency-key"], /^riemann-ui-/);
    assert.ok(lab.requests.filter((request) => request.url.startsWith("/api/riemann/artifacts")).length >= 2, "the list is read again after the fixture lands");
  } finally { lab.restore(); }
});

test("Experiments submits H-CMP-1 exactly as previewed — experiment, then its run under the previewed key — while other lanes stay disabled with their reason", async () => {
  const runView = { ...benchRun, state: "queued", stage: null };
  const lab = await mountLab({
    search: "view=experiments&hypothesis=H-CMP-1",
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
      if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [fixtureArtifact], nextCursor: null });
      if (url === "/api/riemann/fixtures/generators") return respond(200, { items: [] });
      if (url === "/api/riemann/datasets") return respond(200, { items: [{ dataset: { datasetId: "44444444-2222-4333-8444-555555555555", label: "integer sequences", purpose: "benchmark" }, latestRevision: { revisionId: DATASET_REVISION, datasetId: "44444444-2222-4333-8444-555555555555", manifestSha256: "d".repeat(64), entries: [{}, {}], createdAt: "2026-12-01T10:05:00Z" } }] });
      if (method === "POST" && url === "/api/riemann/experiments") return respond(201, { experimentRevision: { experimentRevisionId: EXPERIMENT_REVISION } });
      if (method === "POST" && url === `/api/riemann/experiments/${EXPERIMENT_REVISION}/runs`) return respond(202, { run: runView });
      if (method === "POST" && url === `/api/riemann/runs/${BENCH_RUN}/cancel`) return respond(202, { run: { ...runView, stopRequested: true } });
      if (url === `/api/riemann/runs/${BENCH_RUN}`) return respond(200, { run: runView });
      if (url.startsWith(`/api/riemann/runs/${BENCH_RUN}/events`)) return respond(200, { events: [{ sequence: 1, kind: "queued" }], nextSequence: 1, terminal: false });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    await settle(lab);
    let tree = lab.draw();
    const select = renderedNodes(tree, (node) => node.type === "select" && renderedNodes(node, (child) => child.type === "option" && child.props.value === DATASET_REVISION).length > 0)[0];
    assert.ok(select, "the registered revision is offered");
    select.props.onChange({ currentTarget: { value: DATASET_REVISION } });
    const press = async (label) => {
      const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
      assert.ok(button, `an enabled "${label}"`);
      await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
      for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    assert.equal(renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).trim() === "Submit governed run" && node.props.disabled !== true).length, 0, "no submit before a preview");
    await press("Preview frozen request");
    tree = lab.draw();
    const frozen = renderedText(renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Frozen experiment request")[0]);
    const body = JSON.parse(frozen.slice(frozen.indexOf("{"), frozen.indexOf("\n\nthen POST")));
    const key = /Idempotency-Key: (\S+)/.exec(frozen)[1];
    assert.deepEqual(body, { apiVersion: "riemann-api/v1", hypothesisId: "H-CMP-1", datasetRevisionId: DATASET_REVISION, arms: ["raw/v1", "zstd/v1@3"], repetitions: 5, seed: "1", purpose: "development", budget: { profileId: "baseline-cpu/v1" } });
    assert.equal(lab.requests.filter((request) => request.method === "POST").length, 0, "a preview sends nothing");
    await press("Submit governed run");
    const registered = lab.requests.find((request) => request.method === "POST" && request.url === "/api/riemann/experiments");
    assert.deepEqual(JSON.parse(registered.body), body, "exactly the previewed experiment");
    const admitted = lab.requests.find((request) => request.method === "POST" && request.url === `/api/riemann/experiments/${EXPERIMENT_REVISION}/runs`);
    assert.equal(admitted.headers["idempotency-key"], key, "under the previewed key");
    assert.equal(lab.runtime.navigation.at(-1).args[0], `/rnd/riemann?view=experiments&hypothesis=H-CMP-1&run=${BENCH_RUN}`, "refresh-safe: the address names the run");
    lab.draw();
    await lab.runtime.flushEffects();
    assert.match(textOf(lab.draw()), /Benchmark run.*Queued/);
    await press("Request cancellation");
    const cancel = lab.requests.find((request) => request.method === "POST" && request.url === `/api/riemann/runs/${BENCH_RUN}/cancel`);
    assert.deepEqual(JSON.parse(cancel.body), { apiVersion: "riemann-api/v1" });
  } finally { lab.restore(); }

  const other = await mountLab({ search: "view=experiments&hypothesis=H-ARITH-1", routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, readyCapabilities()) : url === "/api/riemann/datasets" ? respond(200, { items: [] }) : respond(200, { items: [] }) });
  try {
    await settle(other);
    const tree = other.draw();
    const submit = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Submit governed run")[0];
    assert.equal(submit.props.disabled, true);
    assert.match(textOf(tree), /The arithmetic lane is phase P08\./, "the lane's own reason");
  } finally { other.restore(); }
});

test("request builders refuse what the server would refuse, in words, before anything is sent", () => {
  const generator = { generatorId: "monotone-u16le", version: 1, family: "integer-sequence", description: "", maxBytes: 1048576n };
  assert.deepEqual(bench.buildFixtureRequest(generator, "7", "4096"), { ok: true, request: { apiVersion: "riemann-api/v1", generatorId: "monotone-u16le", seed: "7", byteLength: "4096" } });
  assert.equal(bench.buildFixtureRequest(generator, "abc", "4096").ok, false, "a fixture seed is a decimal count");
  assert.equal(bench.buildFixtureRequest(generator, "7", "1048577").ok, false, "within the generator's bound");
  assert.equal(bench.buildFixtureRequest(generator, "7", "0").ok, false);
  const families = bench.generatorFamilies([generator]);
  const fixtureInput = { artifactId: RUN, sha256: "a".repeat(64), provenance: { generatorId: "monotone-u16le", version: 1, seed: "7", byteLength: "4096" } };
  assert.equal(bench.artifactFamily(fixtureInput, families), "integer-sequence", "a fixture's family comes from its generator");
  assert.equal(bench.artifactFamily({ provenance: null }), "uploaded");
  const revision = bench.buildRevisionRequest(null, [fixtureInput, fixtureInput], { seed: "split-1", heldOutFraction: 0.2, developmentFraction: 0.2 }, families);
  assert.deepEqual(revision.request.entries, [{ artifactId: RUN, expectedSha256: "a".repeat(64), family: "integer-sequence", sourceGroup: `artifact/${RUN}` }], "each input once, its own source group");
  assert.equal(bench.buildRevisionRequest(null, [fixtureInput], { seed: "s", heldOutFraction: 0.5, developmentFraction: 0.5 }).ok, false, "some train share remains");
  const base = { hypothesisId: "H-CMP-1", datasetRevisionId: DATASET_REVISION, arms: ["zstd/v1@3", "raw/v1"], repetitions: 5, seed: "1", purpose: "development", profileId: "baseline-cpu/v1" };
  assert.deepEqual(bench.buildExperimentRequest(base).request.arms, ["raw/v1", "zstd/v1@3"]);
  assert.equal(bench.buildExperimentRequest({ ...base, repetitions: 21 }).ok, false, "the server admits 1–20 repetitions");
  assert.equal(bench.buildExperimentRequest({ ...base, arms: ["zstd/v1@3"] }).ok, false, "two arms at least");
  assert.equal(bench.buildExperimentRequest({ ...base, seed: "has space" }).ok, false);
  assert.equal(bench.buildExperimentRequest({ ...base, datasetRevisionId: null }).ok, false);
  assert.equal(bench.expectedBaseline(["raw/v1", "zstd/v1@9"]), "zstd/v1@9");
  assert.equal(bench.armLabel("research:byte_shuffle.v1/w4+zstd/v1@3"), "byte_shuffle.v1/w4 → zstd/v1 L3 (research)");
});

test("Experiments registers a benchmark dataset and freezes its first revision from chosen inputs, exactly as summarised", async () => {
  const DATASET = "55555555-2222-4333-8444-555555555555";
  const lab = await mountLab({
    search: "view=experiments&hypothesis=H-CMP-1",
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
      if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [fixtureArtifact], nextCursor: null });
      if (url === "/api/riemann/fixtures/generators") return respond(200, { items: [{ generatorId: "monotone-u16le", version: 1, family: "integer-sequence", description: "", maxBytes: "1048576" }] });
      if (method === "GET" && url === "/api/riemann/datasets") return respond(200, { items: [] });
      if (method === "POST" && url === "/api/riemann/datasets") return respond(201, { dataset: { datasetId: DATASET, label: "round 1", purpose: "benchmark" } });
      if (method === "POST" && url === `/api/riemann/datasets/${DATASET}/revisions`) return respond(201, { revision: { revisionId: DATASET_REVISION, datasetId: DATASET, manifestSha256: "d".repeat(64), entries: [{}], createdAt: "2026-12-01T10:05:00Z" } });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    await settle(lab);
    let tree = lab.draw();
    assert.match(textOf(tree), /Dataset name/, "with no registered dataset, the create form is the dataset step");
    const name = renderedNodes(tree, (node) => node.type === "input" && node.props.placeholder?.startsWith("e.g."))[0];
    name.props.onChange({ currentTarget: { value: "round 1" } });
    const box = renderedNodes(lab.draw(), (node) => node.type === "input" && node.props.type === "checkbox" && node.props.checked === false && /^\(\) => toggle\(/.test(String(node.props.onChange)))[0];
    box.props.onChange();
    tree = lab.draw();
    assert.match(textOf(tree), /with 1 entry, split seed 1, held-out 20%, development 20%/);
    assert.equal(lab.requests.filter((request) => request.method === "POST").length, 0, "choosing sends nothing");
    const [button] = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Register dataset and freeze revision" && node.props.disabled !== true);
    await button.props.onClick();
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    const created = lab.requests.find((request) => request.method === "POST" && request.url === "/api/riemann/datasets");
    assert.deepEqual(JSON.parse(created.body), { apiVersion: "riemann-api/v1", label: "round 1", purpose: "benchmark" });
    const revised = lab.requests.find((request) => request.method === "POST" && request.url === `/api/riemann/datasets/${DATASET}/revisions`);
    assert.deepEqual(JSON.parse(revised.body), {
      apiVersion: "riemann-api/v1", expectedParentRevisionId: null,
      entries: [{ artifactId: fixtureArtifact.artifactId, expectedSha256: fixtureArtifact.sha256, family: "integer-sequence", sourceGroup: `artifact/${fixtureArtifact.artifactId}` }],
      splitRule: { seed: "1", heldOutFraction: 0.2, developmentFraction: 0.2 },
    });
  } finally { lab.restore(); }
});

// ── Encrypted export and Open and verify (P05 wiring, 2026-12-01) ────────────────────────────────────────────

const envelopeUi = await import("@/lib/riemann/ui/envelope");
const ID_A = "aaaaaaaa-1111-4222-8333-444444444444";
const REC_A = "aaaaaaaa-5555-4666-8777-888888888888";
const REC_B = "bbbbbbbb-5555-4666-8777-888888888888";
const REC_C = "cccccccc-5555-4666-8777-888888888888";
const AGE_A = `age1${"q".repeat(58)}`;
const AGE_B = `age1${"p".repeat(58)}`;
const AGE_C = `age1${"z".repeat(58)}`;
const identityA = { identityId: ID_A, label: "recovery A", recipient: AGE_A, fingerprint: "1".repeat(64), synthetic: true, createdAt: "2026-12-01T10:00:00Z" };
const recipientRecord = (recipientId, recipient, fingerprint, label, retired = false) => ({ recipientId, recipient, fingerprint, shortFingerprint: `SHA256:${fingerprint.slice(0, 16)}`, label, retired, retiredAt: retired ? "2026-12-01T11:00:00Z" : null, revision: retired ? 1 : 0, createdAt: "2026-12-01T10:00:00Z" });
const sealedCapabilities = () => readyCapabilities({
  operations: [{ operation: "pack", available: true }, { operation: "restore", available: true }, { operation: "benchmark", available: true }],
  envelope: { profileId: "age-x25519/v1", available: true, reason: null, version: "v1.3.2" },
  identities: { count: 1, hasRecoveryIdentity: true },
});

async function pressIn(lab, label, match = (node) => true) {
  const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true && match(node));
  assert.ok(button, `an enabled "${label}"`);
  await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
  for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
  await settle(lab);
}

test("the envelope view models: the recovery recipient is required and never added silently; a pasted secret never leaves the page", () => {
  const recipients = [recipientRecord(REC_A, AGE_A, "1".repeat(64), "recovery A"), recipientRecord(REC_B, AGE_B, "2".repeat(64), "B"), recipientRecord(REC_C, AGE_C, "3".repeat(64), "C", true)];
  assert.equal(envelopeUi.recoveryRecipientFor(identityA, recipients).recipientId, REC_A);
  assert.match(envelopeUi.envelopeBlocker(null, [], [], recipients), /No recovery identity is registered/);
  assert.match(envelopeUi.envelopeBlocker(ID_A, [REC_B], [identityA], recipients), /own recipient must be selected; none is added/);
  assert.match(envelopeUi.envelopeBlocker(ID_A, [REC_A, REC_C], [identityA], recipients), /retired/);
  assert.equal(envelopeUi.envelopeBlocker(ID_A, [REC_B, REC_A], [identityA], recipients), null);
  assert.match(envelopeUi.envelopeBlocker(ID_A, [REC_B], [identityA], recipients.slice(1)), /not registered as a recipient yet/);
  const artifact = { artifactId: RUN, sha256: "a".repeat(64) };
  assert.deepEqual(vm.buildPackRequest(artifact, { codecId: "zstd/v1", level: 3 }, envelopeUi.envelopeChoice(true, ID_A, [REC_B, REC_A])), {
    apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: RUN, expectedSha256: "a".repeat(64) }, codec: { codecId: "zstd/v1", level: 3 },
    envelope: { profileId: "age-x25519/v1", recipientIds: [REC_A, REC_B] }, decryptionIdentityId: ID_A,
  });
  assert.equal(envelopeUi.envelopeChoice(false, ID_A, [REC_A]), null, "off means an unencrypted body");
  assert.deepEqual(vm.buildRestoreRequest(artifact, ID_A), { apiVersion: "riemann-api/v1", operation: "restore", input: { artifactId: RUN, expectedSha256: "a".repeat(64) }, decryptionIdentityId: ID_A });
  assert.deepEqual(vm.buildRestoreRequest(artifact, null), { apiVersion: "riemann-api/v1", operation: "restore", input: { artifactId: RUN, expectedSha256: "a".repeat(64) } });
  assert.match(envelopeUi.recipientDraftProblem("x", "AGE-SECRET-KEY-1QQQQ"), /SECRET key/);
  assert.match(envelopeUi.recipientDraftProblem("x", "ssh-ed25519 AAAA"), /SSH/);
  assert.equal(envelopeUi.recipientDraftProblem("x", AGE_B), null);
  assert.equal(vm.protectionLabel(2), "Encrypted for 2 recipients · age v1");
  const rows = vm.packEvidenceRows({ integrity: "passed", envelopeAuthentication: "failed", bitExactRoundTrip: "not_run" }, { available: true, reason: null }, { restoring: true });
  assert.deepEqual(rows.map((row) => [row.title, row.label]), [["Container integrity", "Passed"], ["Exact restored bytes", "Not run"], ["Envelope authentication", "Failed"]]);
  assert.match(rows[2].detail, /Nothing decrypted was kept/);
  assert.match(vm.packEvidenceRows({ envelopeAuthentication: "not_applicable" }, { available: true, reason: null })[2].detail, /Unencrypted/);
});

test("Exports wraps with age only through an explicit recovery identity and its own recipient, previews exactly what it sends, and shows the three separate evidence rows", async () => {
  let recipients = [recipientRecord(REC_B, AGE_B, "2".repeat(64), "colleague B"), recipientRecord(REC_C, AGE_C, "3".repeat(64), "old C", true)];
  const runBase = { schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), revision: 1, processedBytes: "0", totalBytes: "65536", receiptId: null, reason: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", operation: "pack" };
  const queued = { ...runBase, state: "queued", stage: null, stopRequested: false, output: null };
  const lab = await mountLab({
    search: "view=exports",
    routes: (method, url, init) => {
      if (url === "/api/riemann/capabilities") return respond(200, sealedCapabilities());
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
      if (url === "/api/riemann/artifacts?kind=opaque-source&limit=100") return respond(200, { items: [fixtureArtifact], nextCursor: null });
      if (url.startsWith("/api/riemann/artifacts?kind=zre")) return respond(200, { items: [], nextCursor: null });
      if (url === "/api/riemann/identities" && method === "GET") return respond(200, { items: [identityA] });
      if (url === "/api/riemann/recipients" && method === "GET") return respond(200, { items: recipients });
      if (url === "/api/riemann/recipients" && method === "POST") {
        const body = JSON.parse(init.body);
        if (body.recipient !== AGE_A) return respond(422, { error: { code: "RECIPIENT_INVALID", message: "The recipient's Bech32 checksum does not verify.", details: { reason: "bad_checksum" } } });
        const created = recipientRecord(REC_A, AGE_A, "1".repeat(64), body.label);
        recipients = [created, ...recipients];
        return respond(201, { recipient: created });
      }
      if (url === "/api/riemann/runs" && method === "POST") return respond(202, { run: queued });
      if (url === `/api/riemann/runs/${RUN}`) return respond(200, { run: queued });
      if (url.startsWith(`/api/riemann/runs/${RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: false });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    await settle(lab);
    assert.ok(lab.requests.some((r) => r.url === "/api/riemann/identities") && lab.requests.some((r) => r.url === "/api/riemann/recipients"), "read once the envelope is offered");
    assert.ok(lab.requests.every((r) => r.method === "GET"), "mount only reads");
    let tree = lab.draw();
    const toggle = renderedNodes(tree, (node) => node.type === "input" && node.props.type === "checkbox" && node.props["aria-describedby"] === "riemann-envelope-reason")[0];
    assert.equal(toggle.props.disabled, false, "offered: the provider verified on this host");
    toggle.props.onChange({ currentTarget: { checked: true } });
    await settle(lab);
    tree = lab.draw();
    let text = textOf(tree);
    assert.match(text, /The recovery identity's recipient is included; no hidden recipient is added/);
    assert.doesNotMatch(text, /old C/, "a retired recipient is not offered for a new export");
    const [identityRadio] = renderedNodes(tree, (node) => node.props?.role === "radio" && /recovery A/.test(renderedText(node)));
    await identityRadio.props.onClick();
    await settle(lab);

    // A bad recipient is refused in the server's words and nothing changes; a secret key never leaves the page.
    const fill = async (labelText, recipientText) => {
      const inputs = renderedNodes(lab.draw(), (node) => node.type === "input" && node.props.type === "text");
      inputs.find((node) => node.props["aria-label"] === "Recipient label").props.onChange({ currentTarget: { value: labelText } });
      inputs.find((node) => node.props["aria-label"] === "Public age recipient").props.onChange({ currentTarget: { value: recipientText } });
      await settle(lab);
    };
    await fill("leaked", "AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ");
    const [addDisabled] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).trim() === "Add recipient");
    assert.equal(addDisabled.props.disabled, true);
    assert.match(textOf(lab.draw()), /That is a SECRET key\. Never paste it here/);
    await fill("typo", `age1${"q".repeat(57)}p`);
    await pressIn(lab, "Add recipient");
    assert.match(textOf(lab.draw()), /Recipient not registered RECIPIENT_INVALID: The recipient's Bech32 checksum does not verify\./);

    await pressIn(lab, "Register its public recipient");
    const registered = lab.requests.filter((r) => r.method === "POST" && r.url === "/api/riemann/recipients").map((r) => ({ body: JSON.parse(r.body), key: r.headers["idempotency-key"] }));
    assert.equal(registered.length, 2);
    assert.deepEqual(registered[1].body, { apiVersion: "riemann-api/v1", label: "recovery A", recipient: AGE_A }, "the identity's PUBLIC recipient, by an explicit press");
    assert.match(registered[1].key, /^riemann-ui-/);
    assert.ok(lab.requests.every((r) => !String(r.body ?? "").includes("AGE-SECRET-KEY")), "no secret ever sent");
    tree = lab.draw();
    text = textOf(tree);
    assert.match(text, /recovery A — recovery recipient \(required\)/);
    const required = renderedNodes(tree, (node) => node.type === "input" && node.props.type === "checkbox" && node.props.checked === true && node.props.disabled === true);
    assert.equal(required.length, 1, "the recovery recipient is selected and cannot be unticked");
    const colleague = renderedNodes(tree, (node) => node.type === "label" && /colleague B/.test(renderedText(node)))[0];
    renderedNodes(colleague, (node) => node.type === "input")[0].props.onChange();
    await settle(lab);

    await pressIn(lab, "Preview request");
    tree = lab.draw();
    const frozen = renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Frozen pack request")[0];
    const previewText = renderedText(frozen);
    const key = /Idempotency-Key: (\S+)/.exec(previewText)[1];
    const previewBody = JSON.parse(previewText.slice(previewText.indexOf("{")));
    assert.deepEqual(previewBody, {
      apiVersion: "riemann-api/v1", operation: "pack", input: { artifactId: fixtureArtifact.artifactId, expectedSha256: fixtureArtifact.sha256 },
      codec: { codecId: "zstd/v1", level: 3 }, envelope: { profileId: "age-x25519/v1", recipientIds: [REC_A, REC_B] }, decryptionIdentityId: ID_A,
    });
    assert.match(textOf(tree), /Protection Encrypted for 2 recipients · age v1 \(age-x25519\/v1\)/);
    await pressIn(lab, "Create export");
    const admission = lab.requests.find((r) => r.url === "/api/riemann/runs" && r.method === "POST");
    assert.deepEqual(JSON.parse(admission.body), previewBody, "exactly the previewed body — no handle, no hidden recipient");
    assert.equal(admission.headers["idempotency-key"], key);
  } finally { lab.restore(); }

  const done = { ...runBase, state: "completed", stage: null, stopRequested: false, codec: { codecId: "zstd/v1", level: 3 }, input: { artifactId: fixtureArtifact.artifactId, sha256: fixtureArtifact.sha256, byteLength: "65536", kind: "opaque-source" },
    envelope: { profileId: "age-x25519/v1", recipientIds: [REC_A, REC_B] }, decryptionIdentityId: ID_A,
    output: { artifactId: "77777777-2222-4333-8444-555555555555", sha256: "9".repeat(64), byteLength: "1300", kind: "zre-age", owner: "riemann" },
    evidence: { integrity: "passed", envelopeAuthentication: "passed", bitExactRoundTrip: "passed" }, measurements: { inputBytes: "65536", innerBytes: "1100", ciphertextBytes: "1300" } };
  const after = await mountLab({ search: `view=exports&run=${RUN}`, routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, sealedCapabilities()) : url.startsWith("/api/riemann/runs?") ? respond(200, { items: [done] }) : url === `/api/riemann/runs/${RUN}` ? respond(200, { run: done }) : url.startsWith("/api/riemann/runs/") ? respond(200, { events: [], nextSequence: null, terminal: true }) : respond(200, { items: [] }) });
  try {
    await settle(after);
    const tree = after.draw();
    const text = textOf(tree);
    assert.match(text, /Protection Encrypted for 2 recipients · age v1/);
    assert.match(text, /Container integrity \S Passed/);
    assert.match(text, /Envelope authentication \S Passed The age envelope was decrypted again with the recovery identity/);
    assert.match(text, /Exact restored bytes \S Passed/);
    assert.match(text, /Inner container \(\.zre\) 1,100 bytes/);
    assert.match(text, /Delivered bytes \(\.zre\.age\) 1,300 bytes/);
    assert.match(text, /Pack · zstd\/v1 L3 · Encrypted for 2 recipients · age v1/, "the run list names the protection");
    const download = renderedNodes(tree, (node) => node.type === "a" && node.props.href === "/api/riemann/artifacts/77777777-2222-4333-8444-555555555555")[0];
    assert.equal(renderedText(download).trim(), "Download .zre.age");
    assert.ok(after.requests.every((r) => r.method === "GET"));
  } finally { after.restore(); }
});

test("with no identity registered Exports explains only the local command; Open and verify restores a .zre.age to a new file, and a wrong identity reads AUTHENTICATION_FAILED with nothing produced", async () => {
  const sealed = { artifactId: "88888888-2222-4333-8444-555555555555", sha256: "8".repeat(64), byteLength: "1300", kind: "zre-age", owner: "riemann", createdAt: "2026-12-01T12:00:00Z", label: null, provenance: null };
  const plain = { artifactId: "99999999-2222-4333-8444-555555555555", sha256: "7".repeat(64), byteLength: "900", kind: "zre", owner: "riemann", createdAt: "2026-12-01T11:00:00Z", label: null, provenance: null };
  const routes = (identities) => (method, url) => {
    if (url === "/api/riemann/capabilities") return respond(200, sealedCapabilities());
    if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
    if (url === "/api/riemann/artifacts?kind=opaque-source&limit=100") return respond(200, { items: [fixtureArtifact], nextCursor: null });
    if (url === "/api/riemann/artifacts?kind=zre&limit=100") return respond(200, { items: [plain], nextCursor: null });
    if (url === "/api/riemann/artifacts?kind=zre-age&limit=100") return respond(200, { items: [sealed], nextCursor: null });
    if (url === "/api/riemann/identities") return respond(200, { items: identities });
    if (url === "/api/riemann/recipients") return respond(200, { items: [] });
    if (url === "/api/riemann/runs" && method === "POST") return respond(202, { run: { schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), state: "queued", stage: null, stopRequested: false, revision: 1, processedBytes: "0", totalBytes: "1300", output: null, receiptId: null, reason: null, createdAt: "t", updatedAt: "t", operation: "restore" } });
    if (url.startsWith(`/api/riemann/runs/${RUN}`)) return respond(200, { events: [], nextSequence: null, terminal: false });
    return respond(404, { error: { code: "NOT_FOUND", message: url } });
  };
  const empty = await mountLab({ search: "view=exports", routes: routes([]) });
  try {
    await settle(empty);
    const toggle = renderedNodes(empty.draw(), (node) => node.type === "input" && node.props["aria-describedby"] === "riemann-envelope-reason")[0];
    toggle.props.onChange({ currentTarget: { checked: true } });
    await settle(empty);
    const tree = empty.draw();
    const text = textOf(tree);
    assert.match(text, /No identity is registered on this host/);
    assert.match(text, /scripts\/riemann\/identity\.mjs register \/path\/to\/identity\.txt --label/);
    assert.match(text, /never through this page/);
    assert.equal(renderedNodes(tree, (node) => node.type === "input" && node.props.type === "file").length, 0, "no way to upload a key");
    assert.equal(renderedNodes(tree, (node) => node.type === "textarea").length, 0);
    const create = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Preview request")[0];
    await create.props.onClick();
    await settle(empty);
    assert.match(textOf(empty.draw()), /Unavailable: No recovery identity is registered on this host; register one locally first\./);
    assert.ok(empty.requests.every((r) => r.method === "GET"));
  } finally { empty.restore(); }

  const lab = await mountLab({ search: "view=exports", routes: routes([identityA]) });
  try {
    await settle(lab);
    let tree = lab.draw();
    const containerRadios = renderedNodes(tree, (node) => node.props?.role === "radio" && /\.zre/.test(renderedText(node)) && node.props.onClick);
    assert.deepEqual(containerRadios.map((node) => renderedText(node).replace(/\s+/g, " ").split(" · ")[0]), [".zre.age", ".zre"], "both kinds, encrypted first by recency");
    await containerRadios[0].props.onClick();
    await settle(lab);
    tree = lab.draw();
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Restore to a new file").length, 0, "nothing to press before the preview");
    const [identityRadio] = renderedNodes(tree, (node) => node.props?.role === "radio" && /recovery A/.test(renderedText(node)));
    await identityRadio.props.onClick();
    await settle(lab);
    await pressIn(lab, "Preview restore request");
    tree = lab.draw();
    const frozen = renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Frozen restore request")[0];
    const previewText = renderedText(frozen);
    const key = /Idempotency-Key: (\S+)/.exec(previewText)[1];
    const body = JSON.parse(previewText.slice(previewText.indexOf("{")));
    assert.deepEqual(body, { apiVersion: "riemann-api/v1", operation: "restore", input: { artifactId: sealed.artifactId, expectedSha256: sealed.sha256 }, decryptionIdentityId: ID_A });
    await pressIn(lab, "Restore to a new file");
    const admission = lab.requests.find((r) => r.url === "/api/riemann/runs" && r.method === "POST");
    assert.deepEqual(JSON.parse(admission.body), body);
    assert.equal(admission.headers["idempotency-key"], key);
    assert.equal(lab.runtime.navigation.at(-1).args[0], `/rnd/riemann?view=exports&run=${RUN}`);
  } finally { lab.restore(); }

  const failedRun = { schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), state: "failed", stage: "decrypting", stopRequested: false, revision: 4, processedBytes: "0", totalBytes: "1300", output: null, receiptId: RUN, createdAt: "t", updatedAt: "t", operation: "restore",
    input: { artifactId: sealed.artifactId, sha256: sealed.sha256, byteLength: "1300", kind: "zre-age" }, decryptionIdentityId: ID_A,
    reason: { code: "AUTHENTICATION_FAILED", message: "The encrypted container did not authenticate with the chosen identity; nothing was produced.", retryable: false, retryAfterMs: null, stage: "decrypting", details: { reason: "no_identity_matched" } },
    evidence: { integrity: "not_run", envelopeAuthentication: "failed", bitExactRoundTrip: "not_run" } };
  const wrong = await mountLab({ search: `view=exports&run=${RUN}`, routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, sealedCapabilities()) : url.startsWith("/api/riemann/runs?") ? respond(200, { items: [failedRun] }) : url === `/api/riemann/runs/${RUN}` ? respond(200, { run: failedRun }) : url.startsWith("/api/riemann/runs/") ? respond(200, { events: [], nextSequence: null, terminal: true }) : respond(200, { items: [] }) });
  try {
    await settle(wrong);
    const text = textOf(wrong.draw());
    assert.match(text, /AUTHENTICATION_FAILED The encrypted container did not authenticate with the chosen identity; nothing was produced\./);
    assert.match(text, /Nothing was produced: no restored file was published by this run\./);
    assert.match(text, /Restore · \.zre\.age \(encrypted\)/);
    assert.doesNotMatch(text, /Download restored file/);
  } finally { wrong.restore(); }

  const restoredRun = { ...failedRun, state: "completed", stage: "publishing", reason: null, output: { artifactId: "12121212-2222-4333-8444-555555555555", sha256: "6".repeat(64), byteLength: "65536", kind: "restored-file", owner: "riemann" },
    evidence: { integrity: "passed", envelopeAuthentication: "passed", bitExactRoundTrip: "passed" }, measurements: { decodeNanoseconds: "2500000" } };
  const ok = await mountLab({ search: `view=exports&run=${RUN}`, routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, sealedCapabilities()) : url.startsWith("/api/riemann/runs?") ? respond(200, { items: [restoredRun] }) : url === `/api/riemann/runs/${RUN}` ? respond(200, { run: restoredRun }) : url.startsWith("/api/riemann/runs/") ? respond(200, { events: [], nextSequence: null, terminal: true }) : respond(200, { items: [] }) });
  try {
    await settle(ok);
    const tree = ok.draw();
    const text = textOf(tree);
    assert.match(text, /Restored from \.zre\.age \(encrypted\)/);
    assert.match(text, /Container integrity \S Passed/);
    assert.match(text, /Envelope authentication \S Passed The age envelope was decrypted with the chosen identity/);
    assert.match(text, /Exact restored bytes \S Passed/);
    assert.match(text, /A new artifact: nothing existing was replaced/);
    assert.ok(renderedNodes(tree, (node) => node.type === "a" && node.props.href === "/api/riemann/artifacts/12121212-2222-4333-8444-555555555555").length === 1);
  } finally { ok.restore(); }
});

// ── Browser-journey defects (2026-12-01, third pass) ────────────────────────────────────────────────────────────

const laneReport = await import("@/lib/riemann/ui/lane-report");
const atlasUi = await import("@/lib/riemann/ui/atlas");

test("an upload label is the file's basename, without control characters, at most 255 UTF-8 bytes on a character boundary", () => {
  assert.equal(vm.uploadLabel("journey-6mb.bin"), "journey-6mb.bin");
  assert.equal(vm.uploadLabel("C:\\Users\\me\\journey-6mb.bin"), "journey-6mb.bin", "no directory, so no backslash");
  assert.equal(vm.uploadLabel("/home/me/a\u0007b\u0000.bin"), "ab.bin", "no slash, no control character");
  assert.equal(vm.uploadLabel("  \u0001\u001f "), null, "nothing left is no label, never an invented one");
  assert.equal(vm.uploadLabel(""), null);
  const long = vm.uploadLabel("é".repeat(200));
  assert.equal(new TextEncoder().encode(long).length, 254, "two-byte characters stop before the 255-byte bound, never split");
  assert.equal(long, "é".repeat(127));
  assert.equal(new TextEncoder().encode(vm.uploadLabel("x".repeat(400))).length, 255);
  assert.deepEqual(vm.buildUploadRequest(10, null), { apiVersion: "riemann-api/v1", declaredBytes: "10", purpose: "input" }, "no label key when there is none");
  assert.deepEqual(vm.buildUploadRequest(10, "a.bin"), { apiVersion: "riemann-api/v1", declaredBytes: "10", purpose: "input", label: "a.bin" });
});

test("an upload whose label the server refuses is stored without it, and the card leads with the name it kept", async () => {
  const artifact = { artifactId: "11111111-2222-4333-8444-555555555555", sha256: "d".repeat(64), byteLength: "1536", kind: "opaque-source", owner: "riemann" };
  let reservations = 0;
  const lab = await mountLab({
    search: "view=data",
    routes: (method, url, init) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities({ fixtures: { available: false, reason: "off" } }));
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [] });
      if (method === "GET" && url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [] });
      if (method === "POST" && url === "/api/riemann/uploads") {
        reservations += 1;
        return "label" in JSON.parse(init.body) ? respond(400, { error: { code: "SPEC_INVALID", message: "label is not accepted" } }) : respond(201, { upload: { uploadId: "up_2" } });
      }
      if (method === "PUT" && url === "/api/riemann/uploads/up_2/bytes") return respond(201, { artifact });
      return respond(404, { error: { code: "NOT_FOUND", message: url } });
    },
  });
  try {
    const input = renderedNodes(lab.draw(), (node) => node.type === "input" && node.props.type === "file")[0];
    input.props.onChange({ currentTarget: { files: [new File([new Uint8Array(1536)], "named.bin")], value: "" } });
    for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(reservations, 2, "asked once with the label, once without");
    const posts = lab.requests.filter((request) => request.method === "POST" && request.url === "/api/riemann/uploads").map((request) => JSON.parse(request.body));
    assert.equal(posts[0].label, "named.bin");
    assert.equal("label" in posts[1], false);
    const keys = lab.requests.filter((request) => request.method === "POST" && request.url === "/api/riemann/uploads").map((request) => request.headers["idempotency-key"]);
    assert.notEqual(keys[0], keys[1], "a different body is a new key");
    const text = textOf(lab.draw());
    assert.match(text, /did not accept the file name as a label \(SPEC_INVALID: label is not accepted\), so it was stored without one/);
  } finally { lab.restore(); }

  const named = await mountLab({
    search: "view=data",
    routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, readyCapabilities()) : url.startsWith("/api/riemann/artifacts") ? respond(200, { items: [{ ...artifact, label: "journey-6mb.bin", createdAt: "2026-12-01T13:33:00Z", provenance: null }] }) : respond(200, { items: [] }),
  });
  try {
    await settle(named);
    const card = renderedNodes(named.draw(), (node) => node.type === "li" && /journey-6mb\.bin/.test(renderedText(node)))[0];
    assert.ok(card, "the card shows the uploaded name");
    assert.match(textOf(card), /^\s*journey-6mb\.bin /, "and leads with it");
  } finally { named.restore(); }
});

test("the fixture form gives every field a short name of its own and attaches its help as a description", async () => {
  const lab = await mountLab({
    search: "view=data",
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities());
      if (url === "/api/riemann/fixtures/generators") return respond(200, { items: [{ generatorId: "random-bytes", version: 1, family: "random", description: "Seeded random bytes from a generator.", maxBytes: "1048576" }] });
      return respond(200, { items: [] });
    },
  });
  try {
    await settle(lab);
    await pressIn(lab, "Create fixture");
    const tree = lab.draw();
    const form = renderedNodes(tree, (node) => node.props?.id === "riemann-fixture-form")[0];
    const labels = renderedNodes(form, (node) => node.type === "label" && node.props.htmlFor);
    const names = new Map(labels.map((label) => [label.props.htmlFor, renderedText(label).trim()]));
    assert.deepEqual([...names.values()], ["Generator", "Seed", "Size (bytes)"], "each name is short and its own");
    assert.equal(new Set(names.values()).size, names.size, "accessible names are unique");
    const fields = renderedNodes(form, (node) => (node.type === "input" || node.type === "select") && node.props.id);
    assert.equal(fields.length, 3);
    for (const field of fields) {
      assert.ok(names.has(field.props.id), `${field.props.id} is named by its label`);
      assert.doesNotMatch(names.get(field.props.id), /generator .*bytes|same bytes|whole number/i, "help text is not part of the name");
      const help = renderedNodes(form, (node) => node.props?.id === field.props["aria-describedby"])[0];
      assert.ok(help && renderedText(help).trim().length > 0, `${field.props.id} carries its help as a description`);
      assert.notEqual(help.type, "label");
    }
    assert.doesNotMatch(names.get("riemann-fixture-seed"), /generator/i, "the Seed field's name no longer contains 'generator'");
    assert.equal(renderedNodes(form, (node) => node.type === "label" && renderedNodes(node, (child) => child.type === "input" || child.type === "select").length > 0).length, 0, "no label wraps a field and its help");
  } finally { lab.restore(); }
});

test("a terminal run reads Finished, never its last stage; progress names its own unit", () => {
  const base = { state: "completed", stage: "publishing", stopRequested: false };
  assert.equal(vm.stageText(base), "Finished");
  assert.equal(vm.stageText({ ...base, stageLabel: null }), "Finished");
  assert.equal(vm.stageText({ ...base, state: "failed" }), "Ended (failed)");
  assert.equal(vm.stageText({ ...base, state: "running", stageLabel: "Decrypting" }), "Decrypting", "an active run shows the server's words");
  assert.equal(vm.stageText({ ...base, state: "running", stage: "decoding" }), "decoding");
  assert.equal(vm.stageText({ ...base, state: "queued", stage: null }), "Not reported");
  const restore = { processedBytes: "2099280", totalBytes: "2099280" };
  assert.equal(vm.formatProgress({ ...restore, progressUnit: "ciphertext-bytes" }), "2,099,280 ciphertext bytes read of 2,099,280");
  assert.equal(vm.formatProgress({ ...restore, progressUnit: "source-bytes" }), "2,099,280 source bytes read of 2,099,280");
  assert.equal(vm.formatProgress({ processedBytes: "12", totalBytes: "40", progressUnit: "trials" }), "12 trials run of 40");
  assert.equal(vm.formatProgress({ processedBytes: "100", totalBytes: null, progressUnit: "zeros" }), "100 zeros found; total not known");
  assert.equal(vm.formatProgress({ ...restore }), "2,099,280 bytes processed of 2,099,280", "an older server without a unit keeps the neutral words");
  assert.equal(vm.formatProgress({ ...restore, progressUnit: "parsecs" }), "2,099,280 bytes processed of 2,099,280", "an unknown unit is not repeated");
  const parsed = vm.parseRunView({ run: { ...packRun, progressUnit: "ciphertext-bytes", stageLabel: null } });
  assert.equal(parsed.progressUnit, "ciphertext-bytes");
});

test("the verification side panel is the plan until a run finishes, then that run's own evidence — never a contradiction", () => {
  const envelope = { available: true, reason: null };
  const plan = vm.verificationPanel(null, envelope);
  assert.equal(plan.mode, "plan");
  assert.equal(plan.title, "What will be verified");
  assert.ok(plan.rows.every((row) => row.label !== "Not run" && row.label !== "Passed"), "a plan never reads as a result");
  const running = vm.verificationPanel(vm.parseRunView({ run: { ...packRun, state: "running", evidence: { integrity: "passed" } } }), envelope);
  assert.equal(running.mode, "plan", "an active run has no result yet");
  const done = vm.parseRunView({ run: { ...packRun, evidence: { integrity: "passed", bitExactRoundTrip: "passed", envelopeAuthentication: "not_applicable" } } });
  const result = vm.verificationPanel(done, envelope);
  assert.equal(result.mode, "result");
  assert.equal(result.runId, packRun.runId);
  assert.deepEqual(result.rows.map((row) => row.label), vm.runEvidenceRows(done, envelope).map((row) => row.label), "the same rows as the result");
  assert.deepEqual(result.rows.map((row) => row.label), ["Passed", "Passed", "Not applicable"]);
  const noAge = vm.verificationPanel(null, { available: false, reason: "age is not installed on this host" });
  assert.equal(noAge.rows[2].label, "Unavailable");
  assert.equal(noAge.rows[2].detail, "age is not installed on this host");
});

const ARITH_RUN = "5a5a5a5a-5d6e-4f70-8a91-b2c3d4e5f607";
const protocolLanes = (extra = []) => ({
  lanes: [
    { hypothesisId: "H-CMP-1", available: true, reason: null, kind: "dataset-arms", protocol: { summary: "Matched arms.", developmentScope: "Development: train and development.", heldOutScope: "Qualification: held_out only." } },
    { hypothesisId: "H-ARITH-1", available: true, reason: null, kind: "frozen-protocol", protocol: { summary: "Certified Schoenfeld enclosures of ψ(x) against an exact sieve.", developmentScope: "Development: the frozen checkpoints up to x = 10^7.", heldOutScope: "Qualification: the frozen held-out sample in (10^7, 10^9]." } },
    { hypothesisId: "H-CRYPTO-1", available: false, reason: "Closed: no construction (P10 disposition, 2026-12-01)", kind: null, protocol: null },
    ...extra,
  ],
});

test("a frozen-protocol lane sends only purpose, seed and budget — experiment, then its run under the previewed key — and a closed question offers nothing to press", async () => {
  const runView = { ...benchRun, runId: ARITH_RUN, jobId: ARITH_RUN, attemptId: ARITH_RUN, state: "queued", stage: null, stageLabel: "Waiting in the shared lane", hypothesisId: "H-ARITH-1", progressUnit: "trials", datasetRevisionId: null };
  const lab = await mountLab({
    search: "view=experiments&hypothesis=H-ARITH-1",
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities({ experiments: protocolLanes() }));
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [] });
      if (method === "POST" && url === "/api/riemann/experiments") return respond(201, { experimentRevision: { experimentRevisionId: EXPERIMENT_REVISION } });
      if (method === "POST" && url === `/api/riemann/experiments/${EXPERIMENT_REVISION}/runs`) return respond(202, { run: runView });
      if (url === `/api/riemann/runs/${ARITH_RUN}`) return respond(200, { run: runView });
      if (url.startsWith(`/api/riemann/runs/${ARITH_RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: false });
      return respond(200, { items: [] });
    },
  });
  try {
    await settle(lab);
    let text = textOf(lab.draw());
    assert.match(text, /Frozen protocol offered on this host/);
    assert.match(text, /Certified Schoenfeld enclosures of ψ\(x\) against an exact sieve\./, "the protocol summary, in the route's words");
    assert.match(text, /Development: the frozen checkpoints up to x = 10\^7\./);
    assert.doesNotMatch(text, /Dataset revision|Production arms|Timed repetitions/, "no dataset or arms for a frozen protocol");
    const purpose = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).trim() === "Qualification (held-out, once)")[0];
    purpose.props.onClick();
    text = textOf(lab.draw());
    assert.match(text, /Qualification: the frozen held-out sample in \(10\^7, 10\^9\]\. The held-out data is meant to be read once: the server records the access/, "qualification explains the once-only access");
    renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).trim() === "Development")[0].props.onClick();
    await pressIn(lab, "Preview frozen request");
    const frozen = renderedText(renderedNodes(lab.draw(), (node) => node.type === "pre" && node.props["aria-label"] === "Frozen experiment request")[0]);
    const body = JSON.parse(frozen.slice(frozen.indexOf("{"), frozen.indexOf("\n\nthen POST")));
    const key = /Idempotency-Key: (\S+)/.exec(frozen)[1];
    assert.deepEqual(body, { apiVersion: "riemann-api/v1", hypothesisId: "H-ARITH-1", purpose: "development", seed: "1", budget: { profileId: "baseline-cpu/v1" } });
    assert.equal(lab.requests.filter((request) => request.method === "POST").length, 0, "a preview sends nothing");
    await pressIn(lab, "Submit governed run");
    const registered = lab.requests.find((request) => request.method === "POST" && request.url === "/api/riemann/experiments");
    assert.deepEqual(JSON.parse(registered.body), body, "exactly the previewed body");
    const admitted = lab.requests.find((request) => request.method === "POST" && request.url === `/api/riemann/experiments/${EXPERIMENT_REVISION}/runs`);
    assert.equal(admitted.headers["idempotency-key"], key);
    assert.deepEqual(JSON.parse(admitted.body), { apiVersion: "riemann-api/v1" });
    lab.draw();
    await lab.runtime.flushEffects();
    text = textOf(lab.draw());
    assert.match(text, /H-ARITH-1 run/);
    assert.match(text, /Stage Waiting in the shared lane/);
  } finally { lab.restore(); }

  const closed = await mountLab({ search: "view=experiments&hypothesis=H-CRYPTO-1", routes: (method, url) => url === "/api/riemann/capabilities" ? respond(200, readyCapabilities({ experiments: protocolLanes() })) : respond(200, { items: [] }) });
  try {
    await settle(closed);
    const tree = closed.draw();
    assert.match(textOf(tree), /This question is closed/);
    assert.match(textOf(tree), /Closed: no construction \(P10 disposition, 2026-12-01\)/, "the lane's own closed reason");
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && /Submit|Preview/.test(renderedText(node))).length, 0, "nothing to press for a closed question");
  } finally { closed.restore(); }
  assert.equal(bench.buildProtocolExperimentRequest({ hypothesisId: "H-ARITH-1", purpose: "development", seed: "has space", profileId: "baseline-cpu/v1" }).ok, false);
  assert.equal(bench.buildProtocolExperimentRequest({ hypothesisId: "H-ARITH-1", purpose: "development", seed: "s".repeat(129), profileId: "baseline-cpu/v1" }).ok, false, "a protocol seed is at most 128 characters, as the route admits");
});

const arithReport = {
  schema: "riemann-arith-report/v1", banner: "DEVELOPMENT MEASUREMENT — not qualification.", runLabel: "dev",
  hypothesis: { id: "H-ARITH-1", version: 1, frozenAt: "2026-12-01", statement: "For a finite task — certify an interval containing ψ(x).", stoppingRule: "Stop at budget.", notAClaimOf: ["An exact prime count"] },
  descriptor: { split: "development", seed: "1" }, outcome: "completed", truncatedBy: null, heldOutAccess: null,
  summary: {
    protocolId: "h-arith-1/v1", split: "development", limit: 10000000, checkpointsPlanned: 120, checkpointsRun: 120, verdicts: { certified_contains: 117, out_of_scope: 3 }, theoremAtX: { holds: 117, below_scope: 3 },
    firstFailure: null, stoppedBy: "completed", maxAbsNormalizedErrorApprox: { value: 0.0123, x: 1000 },
    coverage: { range: "[73.2, 10^7]", blocks: 400, certified: 398, indeterminate: 2, outOfScope: 0, minUpperMarginApprox: null, minLowerMarginApprox: null, indeterminateSamples: [] },
    timing: { sweepNs: 1, logEvaluations: 2, candidateNsMedian: 3, candidateNsMax: 4, isolatedControl: [{ x: 10000000, ns: 512000000, logEvaluations: 664579 }] },
    widthsAtDecades: [{ x: 1000, candidateWidthApprox: 41.2, controlWidthUpper: "1e-30" }], peakRssBytes: 104857600,
  },
  trials: { count: 120, ndjsonSha256: "9".repeat(64), droppedForOutputBudget: false },
  claims: { performance: "none", promotion: "none_defined", note: "Correctness first; no performance, speedup or RH claim follows from this report." },
};

test("a frozen-protocol report renders its own fields and tables, pages its raw trials and never invents a comparison", async () => {
  const view = laneReport.parseLaneReport({ report: arithReport });
  assert.equal(view.schema, "riemann-arith-report/v1");
  assert.deepEqual(view.tables.map((table) => table.title), ["Verdicts at the checkpoints", "The theorem's condition at each checkpoint", "Enclosure widths at decades", "Exact control, timed in isolation"]);
  assert.deepEqual(view.tables[0].rows, [["certified contains", "117"], ["out of scope", "3"]]);
  assert.equal(laneReport.parseLaneReport({ report: report() }), null, "a benchmark report is not read as a lane report");
  const spectral = laneReport.parseLaneReport({ schema: "riemann-spectral-report/v1", hypothesis: { id: "H-SPEC-1" }, outcome: "completed", summary: {
    hypothesisResult: "not_supported", heldOutLosses: 3, development: { trials: 10, failed: 0 }, heldOut: { trials: 4, failed: 0, selected: [], matched: [] }, stoppedBy: null,
    verdicts: [{ family: "chirp", designedControl: false, zetaConfig: { basis: "zeta", k: 8, blockSize: 1024, scale: 1 }, zetaBytes: 1200, matched: [{ basis: "lpc", config: { basis: "lpc", k: 8, blockSize: 1024, scale: null }, bytes: 1100, zetaMinusControl: 100, ratio: 1.0909, outcome: "zeta_loses" }], supported: false }],
    selections: [], families: [] } });
  const perFamily = spectral.tables.find((table) => table.id === "spectral-verdicts");
  assert.deepEqual(perFamily.rows[0], ["chirp", "no", "zeta · k 8 · block 1,024 · f 1", "1,200", "lpc", "lpc · k 8 · block 1,024", "1,100", "100", "1.0909", "zeta loses", "no"]);
  assert.match(laneReport.laneTrialsCsv([{ a: 1, b: { c: "=x" } }, { a: null }]), /^a,b\.c\r\n1,"'=x"\r\n,\r\n$/, "flattened columns; a missing value is an empty cell and a formula is neutralised");

  const runView = { ...benchRun, runId: ARITH_RUN, jobId: ARITH_RUN, attemptId: ARITH_RUN, state: "completed", hypothesisId: "H-ARITH-1", progressUnit: "trials" };
  const trial = { schema: "riemann-arith-trial/v1", x: 1000, correctness: { verdict: "certified_contains", theoremAtX: "holds" }, cost: { candidateNs: 1200, controlSweepNs: 3400 } };
  const lab = await mountLab({
    search: `view=compare&run=${ARITH_RUN}`,
    routes: (method, url) => {
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities({ experiments: protocolLanes() }));
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [runView] });
      if (url === `/api/riemann/runs/${ARITH_RUN}/report`) return respond(200, { report: arithReport });
      if (url.startsWith(`/api/riemann/runs/${ARITH_RUN}/trials`)) return respond(200, { items: [trial, { ...trial, x: 2000 }], nextAfter: url.includes("after=") ? null : 2 });
      if (url === `/api/riemann/runs/${ARITH_RUN}`) return respond(200, { run: runView });
      if (url.startsWith(`/api/riemann/runs/${ARITH_RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: true });
      return respond(200, { items: [] });
    },
  });
  try {
    await settle(lab);
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    await settle(lab);
    const tree = lab.draw();
    const text = textOf(tree);
    assert.match(text, /Experiment · H-ARITH-1 \(frozen protocol\)/, "the run list names what ran");
    assert.match(text, /Every planned trial ran/);
    assert.match(text, /DEVELOPMENT MEASUREMENT — not qualification\./);
    assert.match(text, /Verdicts at the checkpoints/);
    assert.match(text, /certified contains 117/);
    assert.match(text, /Checkpoints run 120 of 120 planned/);
    assert.match(text, /Correctness first; no performance, speedup or RH claim follows from this report\./);
    assert.match(text, /Raw trials \( ?120 recorded ?\)/);
    assert.match(text, /correctness\.verdict/, "trial columns are the record's own fields");
    assert.doesNotMatch(text, /winner|faster than|speedup of/i);
    assert.ok(lab.requests.every((request) => request.method === "GET"));
    assert.ok(lab.requests.some((request) => request.url === `/api/riemann/runs/${ARITH_RUN}/trials?limit=50`));
    await pressIn(lab, "Next page →");
    await settle(lab);
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    assert.ok(lab.requests.some((request) => request.url === `/api/riemann/runs/${ARITH_RUN}/trials?limit=50&after=2`), "the next page continues after the last record");
    assert.equal(renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).trim() === "Download raw trials (CSV)").length, 1);
  } finally { lab.restore(); }
});

const ZETA_RUN = "2e2e2e2e-5d6e-4f70-8a91-b2c3d4e5f607";
const computedZeros = (extraItems = []) => ({
  zeros: {
    runId: ZETA_RUN, completedAt: "2026-12-01T14:00:00Z", count: 12, maxT: "56.446247697", method: "riemann-siegel (Gabcke bound)", maxUncertainty: "1e-9",
    countChecks: [{ T: 50, formulaN: "10", foundN: "10", ok: true }],
    items: [
      { index: 1, t: "14.134725141734", uncertainty: "1e-9" }, { index: 2, t: "21.022039638771", uncertainty: "1e-9" }, { index: 3, t: "25.01085758", uncertainty: "1e-12" },
      ...extraItems,
      { index: 11, t: "52.970321477", uncertainty: "1e-9" }, { index: 12, t: "56.446247697", uncertainty: "1e-9" },
    ],
    artifactId: "77777777-2222-4333-8444-555555555555",
  },
  primeCounts: null,
});

test("the computed-atlas summary parses honestly: agreement is judged against each zero's own uncertainty, and an unexpected body is unreadable", () => {
  const parsed = atlasUi.parseComputedAtlas(computedZeros());
  const agreement = atlasUi.zeroAgreement(parsed.zeros);
  assert.deepEqual(agreement.map((row) => [row.index, row.agrees]), [[1, true], [2, true], [3, false]], "a value outside its own uncertainty (+10⁻¹²) is Outside, never rounded into agreement");
  assert.equal(atlasUi.parseComputedAtlas({ zeros: null, primeCounts: null }).zeros, null);
  assert.equal(atlasUi.parseComputedAtlas({ items: [] }), null, "an unexpected body is unreadable, not empty");
  assert.deepEqual(atlasUi.buildZeroComputation("100"), { ok: true, request: { apiVersion: "riemann-api/v1", kind: "zeta-zeros", count: "100" } }, "a count is a decimal Count string, as the route requires");
  assert.equal(atlasUi.buildZeroComputation("9").ok, false);
  assert.equal(atlasUi.buildZeroComputation("10001").ok, false);
});

// ── Layout containment, verdict-first lane reports, atlas alignment and the inspector's local check (2026-12-01) ──

/** Every rendered host node with its ancestors, in document order. */
function walkWithAncestors(tree) {
  const out = [];
  (function walk(node, ancestors) {
    if (Array.isArray(node)) return node.forEach((child) => walk(child, ancestors));
    if (!node || typeof node !== "object") return;
    out.push({ node, ancestors });
    walk(node.props.children, [...ancestors, node]);
  })(tree, []);
  return out;
}
const classes = (node) => String(node.props?.className ?? "").split(/\s+/).filter(Boolean);

const SPEC_RUN = "6b6b6b6b-5d6e-4f70-8a91-b2c3d4e5f607";
const matchedRow = (basis, bytes, ratio, outcome) => ({ basis, config: { basis, k: 4, blockSize: 1024, scale: null }, bytes, zetaMinusControl: 0, ratio, outcome });
const spectralReport = {
  schema: "riemann-spectral-report/v1", banner: null, runLabel: "qualification",
  hypothesis: { id: "H-SPEC-1", version: 1, statement: "A zeta-frequency predictor reduces residual bytes on held-out signals.", stoppingRule: "Stop at budget or on a held-out loss to any matched control.", notAClaimOf: ["A codec eligible for v1"] },
  outcome: "completed", heldOutAccess: null,
  summary: {
    hypothesisResult: "not_supported", heldOutLosses: 3, stoppedBy: null, development: { trials: 10, failed: 0 },
    heldOut: { trials: 4, failed: 0, selected: [{ family: "sines-i16", basis: "zeta", config: { basis: "zeta", k: 4, blockSize: 1024, scale: 0.5 }, heldOutBytes: 839854, heldOutInputBytes: 786432, files: 3 }], matched: [] },
    protocol: { verdictRule: "Supported on a family only if zeta's held-out bytes are strictly lower than every matched control." },
    verdicts: [
      { family: "zeta-designed-i16", designedControl: true, zetaConfig: { basis: "zeta", k: 4, blockSize: 1024, scale: 1 }, zetaBytes: 263420, supported: true, matched: [matchedRow("lpc", 365182, 0.7213382, "zeta_wins"), matchedRow("raw-zstd", 726025, 0.36282, "zeta_wins")] },
      { family: "sines-i16", designedControl: false, zetaConfig: { basis: "zeta", k: 4, blockSize: 1024, scale: 0.5 }, zetaBytes: 839854, supported: false, matched: [
        matchedRow("dct", 840016, 0.9998071465305423, "zeta_wins"), matchedRow("lpc", 520441, 1.613735274507581, "zeta_loses"), matchedRow("raw-zstd", 764411, 1.098694288805368, "zeta_loses"), matchedRow("random", 839811, 1.0000512019966397, "zeta_loses"),
      ] },
    ],
    selections: [{ family: "sines-i16", basis: "zeta", config: { basis: "zeta", k: 4, blockSize: 1024, scale: 0.5 }, developmentBytes: 1, developmentInputBytes: 2 }],
    families: [],
  },
  trials: { count: 4, ndjsonSha256: "8".repeat(64) },
  claims: { performance: "none" }, limitations: ["Synthetic families only."],
};

test("lane reports lead with their verdict and a compact summary; every detail table sits behind a closed disclosure", async () => {
  const spectral = laneReport.parseLaneReport({ report: spectralReport });
  assert.equal(spectral.verdict.headline, "Hypothesis not supported");
  assert.deepEqual(spectral.verdict.facts.map(([label]) => label), ["Held-out losses", "Held-out pass", "Stopping rule (frozen)", "Verdict rule (frozen)"]);
  assert.match(spectral.verdict.facts[0][1], /^3 /);
  assert.equal(spectral.verdict.facts[2][1], "Stop at budget or on a held-out loss to any matched control.");
  assert.deepEqual(spectral.verdict.summary.rows, [
    ["sines-i16", "839,854", "lpc: 520,441", "1.6137", "764,411", "1.0987", "3 of 4", "no"],
    ["zeta-designed-i16 (designed control: harness check)", "263,420", "lpc: 365,182", "0.7213", "726,025", "0.3628", "0 of 2", "yes (harness check, not evidence)"],
  ], "zeta against its fewest-bytes matched control and raw-zstd, the designed control last and labelled as the harness check");
  assert.ok(spectral.tables.some((table) => table.title === "Selected on development only"), "development selections stay reachable");

  const arith = laneReport.parseLaneReport({ report: { ...arithReport, summary: { ...arithReport.summary, verdicts: { contained: 65 }, checkpointsRun: 65, checkpointsPlanned: 65,
    coverage: { ...arithReport.summary.coverage, blocks: 1375882, indeterminate: 0, minLowerMarginApprox: { atStart: "9999907/1", value: 30376.87 }, minUpperMarginApprox: { atStart: "10719259/1", value: 32641.48 } },
    widthsAtDecades: [{ x: 1000, candidateWidthApprox: 41.2, controlWidthUpper: "1e-30" }, { x: 1000000000, candidateWidthApprox: 1080703.44, controlWidthUpper: "0.000000000000000000054211" }] } } });
  assert.equal(arith.verdict.headline, "No enclosure failure: contained 65 of 65");
  const arithFacts = Object.fromEntries(arith.verdict.facts);
  assert.equal(arithFacts.Indeterminate, "0 of 1,375,882 blocks over [73.2, 10^7]");
  assert.equal(arithFacts["Smallest margin (approx.)"], "lower 30376.87 (block from 9,999,907); upper 32641.48 (block from 10,719,259)");
  assert.equal(arithFacts["Width at the top x (1,000,000,000)"], "enclosure ≈ 1080703.44; exact control ≤ 0.000000000000000000054211", "the largest x, not the first row");
  assert.equal(arithFacts["Stopping rule (frozen)"], "Stop at budget.");

  const stats = (answered, correct, incorrect, refused, medianTimeNs) => ({ answered, correct, incorrect, refused, agreementOnly: 0, medianTimeNs, maxTimeNs: 1, medianModmul: 0, meanBases: 0 });
  const prim = laneReport.parseLaneReport({ report: { schema: "riemann-arith-report/v1", hypothesis: { id: "H-PRIM-1", stoppingRule: "Stop at the first disagreement." }, outcome: "completed", summary: {
    trialsRun: 40, failures: 0, firstFailure: null, stoppedBy: "completed",
    cells: [
      { band: 40, class: "prime", trials: 20, byMethod: { "miller-bach": stats(20, 20, 0, 0, 300), probabilistic: stats(20, 20, 0, 0, 50) }, truthBasis: {} },
      { band: 40, class: "carmichael", trials: 20, byMethod: { "miller-bach": stats(20, 19, 1, 0, 100), probabilistic: stats(18, 18, 0, 2, 50) }, truthBasis: {} },
    ] } } });
  assert.equal(prim.verdict.headline, "No correctness failure in 40 trials");
  assert.deepEqual(prim.verdict.summary.rows, [["40", "miller-bach", "40", "40", "39", "1", "0", "100 – 300"], ["40", "probabilistic", "40", "38", "38", "0", "2", "50"]], "counts summed over classes; median time as the per-class range, never a median of medians");
  assert.ok(prim.tables.some((table) => table.id === "prim-methods"), "the per-class cells stay reachable");

  const lab = await mountLab({
    search: `view=compare&run=${SPEC_RUN}`,
    routes: (method, url) => {
      const runView = { ...benchRun, runId: SPEC_RUN, jobId: SPEC_RUN, attemptId: SPEC_RUN, state: "completed", hypothesisId: "H-SPEC-1", progressUnit: "trials" };
      if (url === "/api/riemann/capabilities") return respond(200, readyCapabilities({ experiments: protocolLanes() }));
      if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [packRun, runView] });
      if (url === `/api/riemann/runs/${SPEC_RUN}/report`) return respond(200, { report: spectralReport });
      if (url.startsWith(`/api/riemann/runs/${SPEC_RUN}/trials`)) return respond(200, { items: [{ family: "sines-i16", bytes: 1 }], nextAfter: null });
      if (url === `/api/riemann/runs/${SPEC_RUN}`) return respond(200, { run: runView });
      if (url.startsWith(`/api/riemann/runs/${SPEC_RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: true });
      return respond(200, { items: [] });
    },
  });
  try {
    await settle(lab);
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
    await settle(lab);
    const tree = lab.draw();
    const nodes = walkWithAncestors(tree);
    const verdictAt = nodes.findIndex(({ node }) => node.type === "h3" && renderedText(node).trim() === "Hypothesis not supported");
    const firstTable = nodes.findIndex(({ node, ancestors }) => node.type === "table" && ancestors.some((a) => a.props?.["data-riemann-verdict"] !== undefined || a.type === "details"));
    assert.ok(verdictAt >= 0, "the verdict is drawn");
    assert.ok(verdictAt < firstTable, "the verdict comes before any table of the report");
    const details = nodes.filter(({ node }) => node.type === "details");
    assert.ok(details.length >= 5, "run record, each detail table, raw trials and claims are disclosures");
    assert.ok(details.every(({ node }) => !node.props.open), "every disclosure is closed by default");
    for (const title of ["Selected on development only", "Held-out result per family, against each matched control", "The single held-out pass", "Raw trials \\( ?4 recorded ?\\)", "Run record", "Claims and limitations"]) {
      assert.ok(details.some(({ node }) => new RegExp(title).test(textOf(renderedNodes(node, (n) => n.type === "summary")))), `${title} is behind a disclosure`);
    }
    const loose = nodes.filter(({ node, ancestors }) => node.type === "table" && !ancestors.some((a) => a.type === "details" || a.props?.["data-riemann-verdict"] !== undefined));
    assert.deepEqual(loose.map(({ node }) => textOf(renderedNodes(node, (n) => n.type === "caption"))), ["Exact recorded values per completed pack run"], "outside the disclosures only the verdict's summary and the pack-run table remain");
    assert.ok(lab.requests.every((request) => request.method === "GET"));

    /* Containment at 390 px: an absolutely positioned sr-only label is clipped by a sideways scroller only when the
       scroller is its containing block. Without `relative` the "Actions" header escaped to x = 713 on a 390 px page. */
    const scrollers = nodes.filter(({ node }) => classes(node).includes("overflow-x-auto") && renderedNodes(node, (n) => n.type === "table").length > 0);
    assert.ok(scrollers.length >= 3);
    assert.ok(scrollers.every(({ node }) => classes(node).includes("relative") && classes(node).includes("max-w-full")), "every Riemann table scroller is a containing block");
    const hidden = nodes.filter(({ node, ancestors }) => classes(node).includes("sr-only") && ancestors.some((a) => a.type === "table"));
    assert.ok(hidden.some(({ node }) => renderedText(node).trim() === "Actions"), "the measured overflowing label is rendered");
    for (const { ancestors } of hidden) {
      const scroller = [...ancestors].reverse().find((a) => classes(a).includes("overflow-x-auto"));
      assert.ok(scroller && classes(scroller).includes("relative"), "each sr-only table label is inside a positioned scroller");
    }
  } finally { lab.restore(); }
});

test("the published-versus-computed check reports the zero computed here when there is one, and nothing when not", async () => {
  const zeros = (items) => atlasUi.parseComputedAtlas({ zeros: { ...computedZeros().zeros, items }, primeCounts: null }).zeros;
  assert.equal(atlasUi.zeroLocalCheck(zeros([{ index: 1, t: "14.13472514173469", uncertainty: "8.029132914089132e-13" }]), 1),
    "Computed here: agrees with the published value within its uncertainty (|Δ| = 6.89e-13 ≤ 8.03e-13), run 2e2e2e2e. Neither the published nor the computed value is a proof of RH.");
  assert.match(atlasUi.zeroLocalCheck(zeros([{ index: 3, t: "25.01085758", uncertainty: "1e-12" }]), 3), /^Computed here: differs from the published value by more than its uncertainty and the table's 10⁻¹² truncation \(\|Δ\| = 1\.45e-10 > 1\.00e-12 \+ 1e-12\), run 2e2e2e2e\. Neither the published nor the computed value is a proof of RH\.$/);
  assert.match(atlasUi.zeroLocalCheck(zeros([{ index: 2, t: "21.0220396387715", uncertainty: "1e-14" }]), 2), /within its uncertainty plus the table's 10⁻¹² truncation \(\|Δ\| = 5\.01e-13 ≤ 1\.00e-14 \+ 1e-12\)/);
  assert.match(atlasUi.zeroLocalCheck(zeros([{ index: 2, t: "21.022039638771" }]), 2), /the run recorded no uncertainty, so agreement is not judged/);
  assert.equal(atlasUi.zeroLocalCheck(zeros([{ index: 2, t: "21.022039638771", uncertainty: "1e-9" }]), 1), null, "no computed zero with that index: the reference note stands");
  assert.equal(atlasUi.zeroLocalCheck(null, 1), null);

});

// ── The post-quantum hybrid envelope profile (age-mlkem768x25519/v1, 2026-12-02) ───────────────────────────────

test("Exports: the post-quantum profile refuses a classical recipient still selected, and previews envelope.profileId age-mlkem768x25519/v1 with post-quantum recipients only", async () => {
  const ID_P = "dddddddd-1111-4222-8333-444444444444";
  const REC_P = "dddddddd-5555-4666-8777-888888888888";
  const REC_Q = "eeeeeeee-5555-4666-8777-888888888888";
  const AGE_P = `age1pq1${"q".repeat(1952)}`;
  const AGE_Q = `age1pq1${"p".repeat(1952)}`;
  const identityP = { identityId: ID_P, label: "pq recovery P", recipient: AGE_P, fingerprint: "4".repeat(64), synthetic: true, createdAt: "2026-12-02T10:00:00Z", kind: "mlkem768x25519" };
  const recipients = [
    recipientRecord(REC_A, AGE_A, "1".repeat(64), "recovery A"),
    recipientRecord(REC_P, AGE_P, "4".repeat(64), "pq recovery P"),
    recipientRecord(REC_Q, AGE_Q, "5".repeat(64), "pq colleague Q"),
  ];
  const caps = (pqAvailable) => readyCapabilities({
    operations: [{ operation: "pack", available: true }, { operation: "restore", available: true }],
    envelope: {
      profileId: "age-x25519/v1", available: true, reason: null, version: "v1.3.2",
      profiles: [{ profileId: "age-x25519/v1", available: true, reason: null }, { profileId: "age-mlkem768x25519/v1", available: pqAvailable, reason: pqAvailable ? null : "The pinned age reports v1.2.1; the hybrid post-quantum profile needs v1.3.2 or later." }],
    },
    identities: { count: 2, hasRecoveryIdentity: true },
  });
  const routesFor = (pqAvailable) => (method, url) => {
    if (url === "/api/riemann/capabilities") return respond(200, caps(pqAvailable));
    if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
    if (url === "/api/riemann/artifacts?kind=opaque-source&limit=100") return respond(200, { items: [fixtureArtifact], nextCursor: null });
    if (url.startsWith("/api/riemann/artifacts?kind=zre")) return respond(200, { items: [], nextCursor: null });
    if (url === "/api/riemann/identities" && method === "GET") return respond(200, { items: [identityA, identityP] });
    if (url === "/api/riemann/recipients" && method === "GET") return respond(200, { items: recipients });
    return respond(404, { error: { code: "NOT_FOUND", message: url } });
  };
  const profileRadio = (tree, label) => renderedNodes(tree, (node) => node.type === "button" && node.props.role === "radio" && renderedText(node).replace(/\s+/g, " ").trim().startsWith(label))[0];
  const encryptOn = async (lab) => {
    const toggle = renderedNodes(lab.draw(), (node) => node.type === "input" && node.props.type === "checkbox" && node.props["aria-describedby"] === "riemann-envelope-reason")[0];
    toggle.props.onChange({ currentTarget: { checked: true } });
    await settle(lab);
  };

  // Not offered by the host: the option is disabled with the route's reason.
  const off = await mountLab({ search: "view=exports", routes: routesFor(false) });
  try {
    await settle(off);
    await encryptOn(off);
    assert.equal(profileRadio(off.draw(), "Post-quantum hybrid (ML-KEM-768 + X25519)").props.disabled, true);
    assert.match(textOf(off.draw()), /Unavailable: The pinned age reports v1\.2\.1; the hybrid post-quantum profile needs v1\.3\.2 or later\./);
  } finally { off.restore(); }

  const lab = await mountLab({ search: "view=exports", routes: routesFor(true) });
  try {
    await settle(lab);
    await encryptOn(lab);
    // Classical first: recovery A selects its own classical recipient.
    const [classicalIdentity] = renderedNodes(lab.draw(), (node) => node.props?.role === "radio" && /^recovery A/.test(renderedText(node).trim()));
    await classicalIdentity.props.onClick();
    await settle(lab);
    // Switch to the hybrid profile: the classical identity is cleared; the classical recipient stays selected and flagged.
    let tree = lab.draw();
    assert.match(textOf(tree), /Upstream age's own hybrid mode \(age v1\.3\+\); every recipient and the recovery identity must then be post-quantum \(age1pq1…\)\./);
    await profileRadio(tree, "Post-quantum hybrid (ML-KEM-768 + X25519)").props.onClick();
    await settle(lab);
    tree = lab.draw();
    assert.equal(profileRadio(tree, "Post-quantum hybrid (ML-KEM-768 + X25519)").props["aria-checked"], true);
    assert.match(textOf(tree), /recovery A — classical X25519: not allowed with the post-quantum profile; untick it/);
    assert.equal(renderedNodes(tree, (node) => node.props?.role === "radio" && /^recovery A/.test(renderedText(node).trim())).length, 0, "the classical identity is not offered as the post-quantum recovery identity");
    const [pqIdentity] = renderedNodes(tree, (node) => node.props?.role === "radio" && /^pq recovery P/.test(renderedText(node).trim()));
    await pqIdentity.props.onClick();
    await settle(lab);
    await pressIn(lab, "Preview request");
    tree = lab.draw();
    assert.match(textOf(tree), /Unavailable: recovery A is a classical X25519 recipient; with the post-quantum hybrid profile every recipient must be post-quantum \(age1pq1…\)\./);
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Create export" && node.props.disabled !== true).length, 0, "nothing can be sent with the classical recipient selected");
    assert.ok(lab.requests.every((r) => r.method === "GET"), "nothing was sent");

    // Untick the classical recipient and add the post-quantum colleague: the frozen body carries the hybrid profile.
    for (const label of ["recovery A", "pq colleague Q"]) {
      const row = renderedNodes(lab.draw(), (node) => node.type === "label" && renderedText(node).replace(/\s+/g, " ").trim().startsWith(label))[0];
      assert.ok(row, label);
      renderedNodes(row, (node) => node.type === "input")[0].props.onChange();
      await settle(lab);
    }
    await pressIn(lab, "Preview request");
    tree = lab.draw();
    const frozen = renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Frozen pack request")[0];
    const previewText = renderedText(frozen);
    const body = JSON.parse(previewText.slice(previewText.indexOf("{")));
    assert.deepEqual(body.envelope, { profileId: "age-mlkem768x25519/v1", recipientIds: [REC_P, REC_Q].sort() });
    assert.equal(body.decryptionIdentityId, ID_P);
    assert.match(textOf(tree), /Protection Encrypted for 2 recipients · age v1 \(age-mlkem768x25519\/v1\)/);
    assert.equal(renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Create export" && node.props.disabled !== true).length, 1);
  } finally { lab.restore(); }
});
