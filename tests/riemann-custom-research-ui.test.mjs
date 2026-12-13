/**
 * EXPERIMENTS → CUSTOM RESEARCH, mounted (2026-12-01).
 *
 * The real RiemannLab is driven through its controls with every route intercepted: the custom mode is reached from the
 * hypothesis rail's own entry, Preview asks the server for the exact frozen configuration and writes nothing, Freeze
 * sends exactly the previewed body, Run and Reproduce admit runs of the frozen revision under fresh keys, a sweep's
 * points are run together, Clone prefills a new revision with its parent, and Export downloads the configuration with
 * the verified report and every trial — all GETs. Nothing is sent before the operator's press.
 */
import { test } from "node:test";
import { readdirSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const links = await import("@/lib/riemann/ui/links");
const CLIENT_MODULES = readdirSync(path.join(process.cwd(), "components/rnd/riemann"))
  .filter((name) => /\.tsx?$/.test(name)).map((name) => `@/components/rnd/riemann/${name.replace(/\.tsx?$/, "")}`);

const uuid = (n) => `${String(n).padStart(8, "0")}-1111-4222-8333-444444444444`;
const REV = uuid(31);
const REV2 = uuid(32);
const RUN = uuid(41);
const SHA = "c".repeat(64);
const SHA2 = "d".repeat(64);

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const capabilities = { apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "benchmark", available: true }], codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
  envelope: { available: false, reason: "age is not installed" }, fixtures: { available: true, generators: 0 }, experiments: { lanes: [] } };

function customItem(id, sha, extra = {}) {
  const config = { schema: "riemann-custom-experiment-config/v1", kind: "custom-operator", operatorId: "H-NQR-1", budget: { profileId: "baseline-cpu/v1" } };
  return {
    experimentRevisionId: id, hypothesisId: "U-nqr-small", kind: "custom", method: "operator", userDefined: true, qualification: false,
    userHypothesis: { id: "U-nqr-small", title: "n(q) far below the bound", statement: "The stop ratio stays below one.", stoppingRule: "One run." },
    configSha256: sha, purpose: "development", evaluation: "development", splits: ["development"], criteria: [{ metric: "violations", comparator: "==", threshold: 0, scope: "aggregate" }],
    budget: { profileId: "baseline-cpu/v1" }, seed: "1", parentExperimentRevisionId: null, operatorId: "H-NQR-1", parameters: { exhaustiveLimit: 1000, samplesPerGroup: 16 },
    sweep: null, datasetRevisionId: null, candidateArmId: null, baselineArmId: null, controlArmIds: [], repetitions: null, config, createdAt: "2026-12-01T20:00:00Z", ...extra,
  };
}

async function mount(routes) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
  };
  const search = "view=experiments&hypothesis=custom";
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const initial = links.parseRiemannLink(new URLSearchParams(search));
  const draw = () => runtime.render(RiemannLab, { initial });
  draw();
  await runtime.flushEffects();
  await runtime.flushEffects();
  return { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
}
const settle = async (lab) => { for (let i = 0; i < 3; i += 1) { lab.draw(); await lab.runtime.flushEffects(); } };
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
const tick = async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

test("custom research: preview writes nothing and names the SHA-256; freeze sends exactly the previewed body; run, reproduce, clone and export use the existing routes", async () => {
  let frozen = false;
  let runs = [];
  const lab = await mount((method, url, init) => {
    if (url === "/api/riemann/capabilities") return respond(200, capabilities);
    if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: runs, nextCursor: null });
    if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [], nextCursor: null });
    if (url === "/api/riemann/datasets" || url === "/api/riemann/fixtures/generators") return respond(200, { items: [] });
    if (method === "GET" && url.startsWith("/api/riemann/experiments?")) return respond(200, { items: frozen ? [customItem(REV, SHA), customItem(REV2, SHA2, { parentExperimentRevisionId: REV, parameters: { exhaustiveLimit: 2000, samplesPerGroup: 16 } })] : [], nextCursor: null });
    if (method === "GET" && url.startsWith("/api/riemann/results")) return respond(200, { items: runs.length ? [{ runId: RUN, kind: "experiment", lane: "U-nqr-small", hypothesisId: "U-nqr-small", purpose: "development", executionState: "completed", hypothesisResult: null, reportVerified: true, headline: [], userDefined: true, userCriterion: { verdict: "met", basis: "b" } }] : [], nextCursor: null });
    if (method === "POST" && url === "/api/riemann/experiments") {
      const body = JSON.parse(init.body);
      if (body.preview === true) return respond(200, { preview: { method: "operator", hypothesisId: "U-nqr-small", revisions: [{ configSha256: SHA, existingRevisionId: null, config: { sweep: null } }] } });
      frozen = true;
      return respond(201, { experimentRevision: { experimentRevisionId: REV, configSha256: SHA }, experimentRevisions: [{ experimentRevisionId: REV, configSha256: SHA }] });
    }
    if (method === "POST" && url === `/api/riemann/experiments/${REV}/runs`) {
      runs = [{ schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), state: "completed", stage: null, stopRequested: false, revision: 3, processedBytes: "4", totalBytes: "4", receiptId: null, reason: null, createdAt: "t", updatedAt: "2026-12-01T20:01:00Z", operation: "benchmark", experimentRevisionId: REV, hypothesisId: "U-nqr-small" }];
      return respond(202, { run: runs[0] });
    }
    if (url === `/api/riemann/runs/${RUN}`) return respond(200, { run: runs[0] });
    if (url.startsWith(`/api/riemann/runs/${RUN}/events`)) return respond(200, { events: [], nextSequence: null, terminal: true });
    if (url === `/api/riemann/runs/${RUN}/report`) return respond(200, { report: { schema: "riemann-conseq-report/v1", outcome: "completed", wallNs: 1e9, summary: { instances: 10, verdicts: { within_bound: 10, bound_violated: 0, undecided: 0, method_disagreement: 0 }, groups: [{ maxRatioApprox: 0.2 }] } }, reportSha256: "f".repeat(64), artifactId: uuid(51), trialCount: 1 });
    if (url.startsWith(`/api/riemann/runs/${RUN}/trials`)) return respond(200, { items: [{ index: 0, schema: "riemann-conseq-trial/v1" }], nextAfter: null, trialCount: 1 });
    return respond(404, { error: { code: "NOT_FOUND", message: url } });
  });
  const saved = [];
  const realDocument = globalThis.document;
  const realCreate = URL.createObjectURL;
  globalThis.document = { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} }, getElementById: () => null };
  URL.createObjectURL = (blob) => { saved.push(blob); return "blob:x"; };
  try {
    await settle(lab);
    let tree = lab.draw();
    assert.match(textOf(tree), /Your own question, on the Lab's registered methods\./);
    const rail = renderedNodes(tree, (n) => n.type === "button" && /Custom research/.test(renderedText(n)));
    assert.equal(rail[0].props["aria-pressed"], true, "the rail's custom entry is the open one");
    const press = async (label) => {
      const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
      assert.ok(button, `an enabled "${label}"`);
      await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
      await tick();
      await settle(lab);
    };
    const type = (id, value) => {
      const [field] = renderedNodes(lab.draw(), (node) => (node.type === "input" || node.type === "textarea" || node.type === "select") && node.props.id === id);
      assert.ok(field, id);
      field.props.onChange({ currentTarget: { value }, target: { value } });
    };
    await press("Arithmetic operator");
    type("riemann-custom-id", "U-nqr-small");
    type("riemann-custom-title", "n(q) far below the bound");
    type("riemann-custom-statement", "The stop ratio stays below one.");
    type("riemann-custom-param-exhaustiveLimit", "1000");
    assert.equal(lab.requests.filter((r) => r.method === "POST").length, 0, "typing sends nothing");
    await press("Preview frozen configuration");
    const previewPost = lab.requests.filter((r) => r.method === "POST" && r.url === "/api/riemann/experiments");
    assert.equal(previewPost.length, 1);
    const previewBody = JSON.parse(previewPost[0].body);
    assert.equal(previewBody.preview, true);
    assert.equal(previewBody.custom.method, "operator");
    assert.equal(previewBody.custom.operatorId, "H-NQR-1");
    assert.deepEqual(previewBody.custom.parameters, { exhaustiveLimit: 1000, samplesPerGroup: 16 });
    assert.equal(previewBody.custom.hypothesis.id, "U-nqr-small");
    tree = lab.draw();
    assert.match(textOf(tree), new RegExp(`config SHA-256 ${SHA}`));
    await press("Freeze revision");
    const freezePost = lab.requests.filter((r) => r.method === "POST" && r.url === "/api/riemann/experiments")[1];
    const { preview, ...rest } = previewBody;
    assert.equal(preview, true);
    assert.deepEqual(JSON.parse(freezePost.body), rest, "Freeze sends exactly the previewed body");
    assert.match(freezePost.headers["idempotency-key"], /^riemann-ui-/);
    tree = lab.draw();
    assert.match(textOf(tree), /each configuration SHA-256 identical to the preview/);
    assert.match(textOf(tree), /U-nqr-small · 00000031/);
    await press("Run this revision");
    const runPost = lab.requests.find((r) => r.method === "POST" && r.url === `/api/riemann/experiments/${REV}/runs`);
    assert.deepEqual(JSON.parse(runPost.body), { apiVersion: "riemann-api/v1" });
    await settle(lab);
    tree = lab.draw();
    // The status line follows the admitted run's recorded state (walkthrough defect 5): never "Run admitted." once it ended.
    assert.match(textOf(tree), /Run 00000041: Completed\./);
    assert.doesNotMatch(textOf(tree), /Run admitted\./);
    // The monitor names the run by the operator's own U- hypothesis from the frozen revision, never "Benchmark run".
    const heading = renderedNodes(tree, (n) => n.type === "h3" && n.props.id === "riemann-step-run")[0];
    assert.equal(renderedText(heading).trim(), "n(q) far below the bound · U-nqr-small run (user-defined)");
    assert.match(textOf(tree), /Criterion met \(user-defined\)/);
    assert.doesNotMatch(textOf(tree), /Qualified|Supported/);
    await press("Reproduce (run this revision again)");
    const runPosts = lab.requests.filter((r) => r.method === "POST" && r.url === `/api/riemann/experiments/${REV}/runs`);
    assert.equal(runPosts.length, 2);
    assert.notEqual(runPosts[0].headers["idempotency-key"], runPosts[1].headers["idempotency-key"], "a reproduction is a new run under a fresh key");
    const before = lab.requests.filter((r) => r.method !== "GET").length;
    await press("Export configuration and evidence");
    assert.equal(lab.requests.filter((r) => r.method !== "GET").length, before, "export only reads");
    assert.equal(saved.length, 1);
    const bundle = JSON.parse(await saved[0].text());
    assert.equal(bundle.schema, "riemann-custom-export/v1");
    assert.equal(bundle.configSha256, SHA);
    assert.equal(bundle.runId, RUN);
    assert.equal(bundle.trialCount, 1);
    assert.equal(bundle.verdict.verdict, "met");
    assert.equal(bundle.verdict.qualified, false);
    await press("Clone into a new revision");
    tree = lab.draw();
    assert.match(textOf(tree), /Cloning a revision/);
    const [title] = renderedNodes(tree, (n) => n.type === "input" && n.props.id === "riemann-custom-title");
    assert.equal(title.props.value, "n(q) far below the bound", "the form is prefilled from the revision");
    const [revButton] = renderedNodes(tree, (n) => n.type === "button" && /00000032/.test(renderedText(n)));
    await revButton.props.onClick({});
    await settle(lab);
    assert.match(textOf(lab.draw()), new RegExp(`${REV} \\(cloned from\\)`), "a clone names its parent");
  } finally {
    globalThis.document = realDocument;
    URL.createObjectURL = realCreate;
    lab.restore();
  }
});

test("custom research: a sweep's points are run together, and an invalid draft sends nothing", async () => {
  const sweepItems = [0, 1].map((i) => customItem(uuid(60 + i), String(i).repeat(64), { sweep: { parameter: "exhaustiveLimit", values: [1000, 2000], pointIndex: i, sweepSha256: "a".repeat(64) }, parameters: { exhaustiveLimit: 1000 * (i + 1), samplesPerGroup: 16 } }));
  const lab = await mount((method, url) => {
    if (url === "/api/riemann/capabilities") return respond(200, capabilities);
    if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
    if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [], nextCursor: null });
    if (url === "/api/riemann/datasets" || url === "/api/riemann/fixtures/generators") return respond(200, { items: [] });
    if (method === "GET" && url.startsWith("/api/riemann/experiments?")) return respond(200, { items: sweepItems, nextCursor: null });
    if (method === "GET" && url.startsWith("/api/riemann/results")) return respond(200, { items: [], nextCursor: null });
    if (method === "POST" && /\/api\/riemann\/experiments\/[0-9a-f-]+\/runs$/.test(url)) return respond(202, { run: { schema: "riemann-run-view/v1", runId: RUN, jobId: RUN, attemptId: RUN, specSha256: "e".repeat(64), state: "queued", stage: null, stopRequested: false, revision: 1, processedBytes: "0", totalBytes: null, receiptId: null, reason: null, createdAt: "t", updatedAt: "t", operation: "benchmark" } });
    if (url.startsWith(`/api/riemann/runs/${RUN}`)) return respond(200, { run: { runId: RUN, state: "queued" }, events: [], terminal: false });
    return respond(404, { error: { code: "NOT_FOUND", message: url } });
  });
  try {
    await settle(lab);
    await tick();
    await settle(lab);
    const tree = lab.draw();
    const preview = renderedNodes(tree, (n) => n.type === "button" && renderedText(n).trim() === "Preview frozen configuration");
    assert.equal(preview.length, 1);
    assert.equal(preview[0].props.disabled, true, "an incomplete draft cannot be previewed");
    assert.match(textOf(tree), /hypothesis\.id must be U- followed by/);
    const [all] = renderedNodes(tree, (n) => n.type === "button" && /^Run every sweep point \(\s*2\s*\)$/.test(renderedText(n).replace(/\s+/g, " ").trim()));
    assert.ok(all, "a sweep revision offers its points together");
    await all.props.onClick({});
    await tick();
    const posts = lab.requests.filter((r) => r.method === "POST");
    assert.deepEqual(posts.map((r) => r.url), sweepItems.map((r) => `/api/riemann/experiments/${r.experimentRevisionId}/runs`));
    assert.equal(new Set(posts.map((r) => r.headers["idempotency-key"])).size, 2);
  } finally { lab.restore(); }
});
