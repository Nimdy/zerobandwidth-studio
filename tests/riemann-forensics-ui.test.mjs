/**
 * RIEMANN LAB × FORENSICS, RENDERED (P12): the Exports input source "Forensics export (finalized)" and the three
 * verification rows of a wrapped-export restore. The mounted RiemannLab is driven through its real controls with fetch
 * intercepted (tests/component-runtime.mjs); the routes themselves are exercised in tests/riemann-forensics-wrapper.
 *
 * Held here: choosing the Forensics source reads only the existing Forensics listing (cases, then one case's recorded
 * exports) — nothing is written until the operator presses Use as input, which sends exactly the previewed resolve
 * body and key; every unavailable state is named; and a restore's rows keep envelope, parent equality and the original
 * verifier apart, with "valid" only when the latter two passed and the verifier's own limitation shown verbatim.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const fw = await import("@/lib/riemann/ui/forensic-wrapper");

const CLIENT_MODULES = [
  "@/components/rnd/riemann/riemann-lab", "@/components/rnd/riemann/use-riemann-lab", "@/components/rnd/riemann/riemann-kit",
  "@/components/rnd/riemann/riemann-atlas", "@/components/rnd/riemann/riemann-overview", "@/components/rnd/riemann/riemann-data",
  "@/components/rnd/riemann/riemann-experiments", "@/components/rnd/riemann/riemann-compare", "@/components/rnd/riemann/riemann-exports",
  "@/components/rnd/riemann/riemann-evidence", "@/components/rnd/riemann/riemann-forensic-input",
  "@/components/rnd/riemann/riemann-instruments", "@/components/rnd/riemann/use-riemann-results",
];
const RUN = "3f1c2a4b-5d6e-4f70-8a91-b2c3d4e5f607";
const CASE = "c0c0c0c0-1111-4222-8333-444444444444";
const EXPORT = "e0e0e0e0-1111-4222-8333-444444444444";
const REF = "f0f0f0f0-1111-4222-8333-444444444444";
const ARCHIVE = "a".repeat(64);
const LIMITS = "Integrity relative to this package, not acquisition authenticity, trusted time, or legal chain of custody.";

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const capabilities = { apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "restore", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
  envelope: { available: false, reason: "age is not installed on this host" } };
const caseDetail = { case: { id: CASE, title: "Harbour case", status: "open" }, evidence: [], experiments: [], attempts: [], receipts: [], acquisitions: [],
  audit: [
    { id: "11111111-1111-4111-8111-111111111111", caseId: CASE, kind: "case-created", subjectId: CASE, actor: "cockpit", at: "2026-12-01T09:00:00Z", details: {} },
    { id: "22222222-1111-4111-8111-111111111111", caseId: CASE, kind: "export-created", subjectId: EXPORT, actor: "cockpit", at: "2026-12-01T10:00:00Z", details: { receiptId: "33333333-1111-4111-8111-111111111111", sha256: ARCHIVE, byteLength: 40960, includeOriginals: false } },
  ] };

async function mount(routes, search = "view=exports") {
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
  draw(); await runtime.flushEffects(); await runtime.flushEffects();
  return { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
}
async function settle(lab) {
  for (let i = 0; i < 3; i += 1) { lab.draw(); await lab.runtime.flushEffects(); for (let j = 0; j < 6; j += 1) await new Promise((r) => setImmediate(r)); }
}
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
async function press(lab, label) {
  const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
  assert.ok(button, `an enabled "${label}"`);
  await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await settle(lab);
}

test("Exports resolves a finalized Forensics export as an input: existing Forensics reads only, then exactly the previewed resolve", async () => {
  const resolved = { apiVersion: "riemann-api/v1", requestId: "r", registered: true,
    artifact: { artifactId: REF, sha256: ARCHIVE, byteLength: "40960", kind: "forensic-export", owner: "forensics" },
    source: { owner: "forensics", exportId: EXPORT, caseId: CASE, receiptId: "33333333-1111-4111-8111-111111111111", archiveSha256: ARCHIVE, byteLength: "40960", includeOriginals: false, exportCreatedAt: "2026-12-01T10:00:00Z", finalized: true } };
  const lab = await mount((method, url) => {
    if (url === "/api/riemann/capabilities") return respond(200, capabilities);
    if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
    if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [], nextCursor: null });
    if (url === "/api/forensics/cases") return respond(200, { cases: [{ id: CASE, title: "Harbour case", status: "open" }] });
    if (url === `/api/forensics/cases/${CASE}`) return respond(200, caseDetail);
    if (url === "/api/riemann/inputs/resolve" && method === "POST") return respond(200, resolved);
    return respond(404, { error: { code: "NOT_FOUND", message: url } });
  });
  try {
    await settle(lab);
    assert.ok(!lab.requests.some((r) => r.url.startsWith("/api/forensics")), "nothing is read from Forensics until the source is chosen");
    await press(lab, "Forensics export (finalized)");
    let tree = lab.draw();
    const select = renderedNodes(tree, (node) => node.type === "select" && renderedNodes(node, (child) => child.type === "option" && child.props.value === CASE).length > 0)[0];
    assert.ok(select, "the case is offered");
    await select.props.onChange({ currentTarget: { value: CASE } });
    await settle(lab);
    tree = lab.draw();
    const radio = renderedNodes(tree, (node) => node.props?.role === "radio" && new RegExp(EXPORT).test(renderedText(node)))[0];
    assert.ok(radio, "the export the case recorded is listed");
    assert.match(renderedText(radio), /originals omitted/);
    await radio.props.onClick();
    await settle(lab);
    tree = lab.draw();
    const preview = renderedText(renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Exactly what Use as input sends")[0]);
    const key = /Idempotency-Key: (\S+)/.exec(preview)[1];
    const body = JSON.parse(preview.slice(preview.indexOf("{")));
    assert.deepEqual(body, { apiVersion: "riemann-api/v1", owner: "forensics", exportId: EXPORT, expectedSha256: ARCHIVE });
    assert.ok(lab.requests.every((r) => r.method === "GET"), "choosing reads only");
    await press(lab, "Use as input");
    const sent = lab.requests.filter((r) => r.method === "POST");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, "/api/riemann/inputs/resolve");
    assert.deepEqual(JSON.parse(sent[0].body), body);
    assert.equal(sent[0].headers["idempotency-key"], key);
    const text = textOf(lab.draw());
    assert.match(text, /verified, not copied/);
    assert.match(text, new RegExp(`Chosen input: Forensics export ${EXPORT.slice(0, 8)} · SHA-256 ${ARCHIVE}`));
    await press(lab, "Preview request");
    const packPreview = renderedText(renderedNodes(lab.draw(), (node) => node.type === "pre" && node.props["aria-label"] === "Frozen pack request")[0]);
    assert.deepEqual(JSON.parse(packPreview.slice(packPreview.indexOf("{"))).input, { artifactId: REF, expectedSha256: ARCHIVE }, "the pack names the reference, never a path");
  } finally { lab.restore(); }
});

test("the Forensics source names every unavailable state: no cases, an unreadable listing, a case with no export, a refused resolve", async () => {
  const states = [
    [(url) => url === "/api/forensics/cases" ? respond(200, { cases: [] }) : null, /no Forensics cases on this server/],
    [(url) => url === "/api/forensics/cases" ? respond(403, { error: "Cross-site request refused." }) : null, /Forensics cases could not be read Cross-site request refused\./],
  ];
  for (const [route, expected] of states) {
    const lab = await mount((method, url) => route(url) ?? (url === "/api/riemann/capabilities" ? respond(200, capabilities) : respond(200, { items: [], nextCursor: null })));
    try {
      await settle(lab);
      await press(lab, "Forensics export (finalized)");
      assert.match(textOf(lab.draw()), expected);
    } finally { lab.restore(); }
  }
  const lab = await mount((method, url) => {
    if (url === "/api/riemann/capabilities") return respond(200, capabilities);
    if (url === "/api/forensics/cases") return respond(200, { cases: [{ id: CASE, title: "Harbour case", status: "open" }, { id: EXPORT, title: "Empty case", status: "open" }] });
    if (url === `/api/forensics/cases/${EXPORT}`) return respond(200, { ...caseDetail, audit: [] });
    if (url === `/api/forensics/cases/${CASE}`) return respond(200, caseDetail);
    if (url === "/api/riemann/inputs/resolve") return respond(404, { apiVersion: "riemann-api/v1", requestId: "r", error: { code: "NOT_FOUND", message: "No finalized Forensics export has that ID.", details: { reason: "not_finalized" } } });
    return respond(200, { items: [], nextCursor: null });
  });
  try {
    await settle(lab);
    await press(lab, "Forensics export (finalized)");
    const select = () => renderedNodes(lab.draw(), (node) => node.type === "select" && renderedNodes(node, (c) => c.type === "option" && c.props.value === CASE).length > 0)[0];
    await select().props.onChange({ currentTarget: { value: EXPORT } });
    await settle(lab);
    assert.match(textOf(lab.draw()), /this case has no finalized export yet/);
    await select().props.onChange({ currentTarget: { value: CASE } });
    await settle(lab);
    await renderedNodes(lab.draw(), (node) => node.props?.role === "radio" && new RegExp(EXPORT).test(renderedText(node)))[0].props.onClick();
    await settle(lab);
    await press(lab, "Use as input");
    assert.match(textOf(lab.draw()), /Not resolved NOT_FOUND: No finalized Forensics export has that ID\./);
    assert.doesNotMatch(textOf(lab.draw()), /Chosen input/);
  } finally { lab.restore(); }
});

const restoreRun = (forensicRestore, state = "completed") => ({
  schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), state, stage: "publishing", stopRequested: false, revision: 6,
  processedBytes: "1300", totalBytes: "1300", receiptId: RUN, createdAt: "t", updatedAt: "t", operation: "restore", decryptionIdentityId: null,
  input: { artifactId: "99999999-2222-4333-8444-555555555555", sha256: "7".repeat(64), byteLength: "1300", kind: "zre-age" },
  output: state === "completed" ? { artifactId: "12121212-2222-4333-8444-555555555555", sha256: ARCHIVE, byteLength: "40960", kind: "restored-file", owner: "riemann" } : null,
  reason: state === "completed" ? null : { code: "INTEGRITY_FAILED", message: "The original Forensics verifier rejected the restored bundle; nothing was published.", retryable: false, retryAfterMs: null, stage: "verifying", details: { reason: "forensic_verifier_rejected" } },
  evidence: { integrity: "passed", envelopeAuthentication: "passed", bitExactRoundTrip: "passed" },
  forensicRestore,
});
const record = (verifier, parent = "passed") => ({
  schema: "riemann-forensic-restore-verification/v1", parent: { owner: "forensics", exportId: EXPORT, archiveSha256: ARCHIVE },
  envelopeAuthentication: { state: "passed" },
  parentHashEquality: { state: parent, expectedSha256: ARCHIVE, observedSha256: parent === "passed" ? ARCHIVE : "b".repeat(64) },
  originalVerifier: verifier, bundleValid: parent === "passed" && verifier.state === "passed",
});

test("a wrapped-export restore shows three separate rows; the envelope never makes it valid, the verifier's limitation is verbatim", async () => {
  const passed = fw.forensicRestoreView({ forensicRestore: record({ state: "passed", report: { status: "verified", filesVerified: 9, originalsOmitted: ["x"] }, limitations: LIMITS }) });
  assert.deepEqual(passed.rows.map((r) => [r.id, r.label]), [["envelopeAuthentication", "Passed"], ["parentHashEquality", "Passed"], ["originalVerifier", "Passed"]]);
  assert.equal(passed.valid, true);
  assert.equal(passed.verifierLimitations, LIMITS);
  const rejected = fw.forensicRestoreView({ forensicRestore: record({ state: "failed", error: "manifest hash mismatch", limitations: null }) });
  assert.equal(rejected.valid, false, "envelope and parent passed, verifier failed: not valid");
  assert.match(rejected.rows[2].detail, /manifest hash mismatch/);
  const forged = fw.forensicRestoreView({ forensicRestore: { ...record({ state: "failed" }), bundleValid: true } });
  assert.equal(forged.valid, false, "a record claiming validity without the verifier's pass is not shown valid");
  assert.equal(fw.forensicRestoreView({ forensicRestore: record({ state: "not_run" }, "failed") }).rows[2].label, "Not run");
  assert.equal(fw.forensicRestoreView({}), null);

  for (const [run, expect] of [
    [restoreRun(record({ state: "passed", report: { status: "verified", filesVerified: 9, originalsOmitted: [] }, limitations: LIMITS })), [/Envelope authentication \S Passed/, /Byte-exact parent export \S Passed/, /Original Forensics verifier \S Passed/, /Bundle valid/, new RegExp(`Verifier's own limitation: ${LIMITS.replace(/[.,]/g, "\\$&")}`)]],
    [restoreRun(record({ state: "failed", error: "manifest hash mismatch" }), "failed"), [/Envelope authentication \S Passed/, /Original Forensics verifier \S Failed/, /Bundle not valid/, /Nothing was produced: no restored file was published by this run\./]],
  ]) {
    const lab = await mount((method, url) => url === "/api/riemann/capabilities" ? respond(200, capabilities) : url.startsWith("/api/riemann/runs?") ? respond(200, { items: [run] }) : url === `/api/riemann/runs/${RUN}` ? respond(200, { run }) : url.startsWith("/api/riemann/runs/") ? respond(200, { events: [], nextSequence: null, terminal: true }) : respond(200, { items: [] }), `view=exports&run=${RUN}`);
    try {
      await settle(lab);
      const text = textOf(lab.draw());
      for (const pattern of expect) assert.match(text, pattern);
    } finally { lab.restore(); }
  }
});
