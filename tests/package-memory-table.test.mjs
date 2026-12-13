import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { groupExecutionMemoryObservations } from "@/lib/receipts/execution-memory-observations";
import { MEMORY_PACKAGE, memoryRow } from "./execution-memory-observation-fixtures.mjs";

const text = tree => renderedText(tree).replace(/\s+/g, " ");
function report(rows = [memoryRow()]) {
  return { version: 1, status: "available", packageId: MEMORY_PACKAGE, readAt: "2026-09-30T12:00:00.000Z", reason: null,
    groups: groupExecutionMemoryObservations(rows), scan: { limit: 25, asOfSequence: 100, beforeSequence: null,
      nextBeforeSequence: 10, candidateEvents: rows.length, verifiedObservations: rows.length, distinctRunsRead: rows.length,
      excludedEvents: 0, unreadableEvents: 0, unreadableRuns: [] } };
}
async function mount(handler, packageId = MEMORY_PACKAGE) {
  const requests = [], restore = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => { requests.push({ url: String(url), method: init.method ?? "GET", cache: init.cache }); return handler(String(url)); };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/package-memory-table"] });
  const { PackageMemoryTable } = await runtime.load("@/components/rnd/lab/package-memory-table");
  const draw = () => runtime.render(PackageMemoryTable, { packageId });
  return { runtime, requests, draw, restore: () => { globalThis.fetch = restore; runtime.dispose(); } };
}

test("memory table reads only on demand, keeps zero/missing and engine/Run outcomes distinct, and follows the anchored GET cursor", async () => {
  const row = memoryRow(); row.observation.outcome = "failed"; row.runStatus = "cancelled";
  row.observation.workload.bound.frameCount = null;
  row.observation.baseline.hostMemAvailableBytes = null;
  const first = report([row]);
  const older = report([]); older.scan.beforeSequence = 10; older.scan.nextBeforeSequence = null;
  const client = await mount(url => Response.json(url.includes("?") ? older : first));
  try {
    client.draw(); await client.runtime.flushEffects(); assert.deepEqual(client.requests, []);
    await clickRendered(renderedButton(client.draw(), "Read memory observations"));
    await client.runtime.flushEffects();
    let tree = client.draw();
    assert.match(text(tree), /failed execution · current Run cancelled/);
    assert.match(text(tree), /0\.000 GiB swap free, lowest/);
    assert.match(text(tree), /unrecorded before submit/);
    assert.match(text(tree), /bound frame count unrecorded/);
    assert.match(text(tree), /Incomplete provenance/);
    assert.ok(renderedNodes(tree, node => node.type === "a").some(node => node.props.href === `/runs/${row.runId}`));
    await clickRendered(renderedButton(tree, "Read older observations"));
    await client.runtime.flushEffects(); tree = client.draw();
    assert.equal(client.requests[1].url, `/api/lab/engines/${MEMORY_PACKAGE}/memory?asOf=100&before=10`);
    assert.match(text(tree), /Historical Runs without recorded observations remain unmeasured/);
    assert.match(text(tree), /Earlier pages are not included/);
    assert.ok(client.requests.every(request => request.method === "GET" && request.cache === "no-store"));
  } finally { client.restore(); }
});

test("failed memory read retains the visible page and explains unavailable evidence instead of showing empty history", async () => {
  let fail = false;
  const client = await mount(() => fail ? Response.json({ status: "unavailable", reason: "Receipt schema unavailable" }, { status: 503 }) : Response.json(report()));
  try {
    await clickRendered(renderedButton(client.draw(), "Read memory observations")); await client.runtime.flushEffects();
    fail = true;
    await clickRendered(renderedButton(client.draw(), "Read latest memory observations")); await client.runtime.flushEffects();
    const tree = client.draw();
    assert.match(text(tree), /Receipt schema unavailable Showing the previous page/);
    assert.match(text(tree), /100\.000 GiB/);
    assert.ok(renderedNodes(tree, node => node.props.role === "alert").length);
  } finally { client.restore(); }
});


import { selectedAdapterCapabilityFixture } from "./capability-selected-adapter-fixture.mjs";
import { declareWorkflowCapability, evaluateWorkflowCapability } from "@/lib/system/hardware/capability-requirements";
function capabilityFixture() {
  const f = selectedAdapterCapabilityFixture(), p = f.row.observation;
  const modelManifest = f.receipt.history[0].payload.modelManifest;
  const requirements = declareWorkflowCapability({ ...f.source.manifest, revisionVerified: true,
    revisionId: p.workload.revisionId, modelManifest: f.source.modelManifest }, null, { runId: f.runId, modelManifest });
  const evaluation = evaluateWorkflowCapability({ requirements, rig: p.rig, geometry: p.workload.bound,
    policy: { packageAllowed: true, generationAllowed: true, reason: null },
    runtime: { revisionId: p.workload.revisionId, state: "unknown", reason: "Node names alone do not verify execution." },
    files: modelManifest.artifacts.map(a => ({ locator: a.locator, state: "unknown", sha256: null, byteLength: null })), evidence: [f.row] });
  const capability = { version: 1, status: "available", packageId: f.packageId, runId: f.runId,
    readAt: "2026-09-30T00:00:00.000Z", reason: null, revisionId: p.workload.revisionId,
    modelManifestSha256: modelManifest.manifestSha256, adapterFiles: modelManifest.artifacts.filter(a => a.role === "subject-adapter"),
    observations: [{ eventId: f.row.eventId, evaluation }], limits: [] };
  return { ...f, capability, memory: { ...report([f.row]), packageId: f.packageId } };
}

test("configuration inspection is an explicit GET for the selected Run and separates success from unverified current bytes", async () => {
  const f = capabilityFixture();
  const client = await mount(url => Response.json(url.includes("/capability?") ? f.capability : f.memory), f.packageId);
  try {
    client.draw(); await client.runtime.flushEffects(); assert.deepEqual(client.requests, []);
    await clickRendered(renderedButton(client.draw(), "Read memory observations")); await client.runtime.flushEffects();
    assert.equal(client.requests.length, 1, "reading observations must not probe capabilities");
    await clickRendered(renderedButton(client.draw(), "Check this configuration here")); await client.runtime.flushEffects();
    const tree = client.draw();
    assert.equal(client.requests[1].url, `/api/lab/engines/${f.packageId}/capability?runId=${f.runId}`);
    assert.match(text(tree), /Successful execution witnessed for the recorded scope/);
    assert.match(text(tree), /Current requirements: not established as met/);
    assert.match(text(tree), /Historical success does not verify current file bytes/);
    assert.match(text(tree), /Unrecorded: bound.frameCount, rig.swapTotalBytes, rig.driverVersion/);
    assert.match(text(tree), new RegExp(`Selected Run adapter: loras/cockpit/${"9".repeat(64)}.safetensors`));
    assert.match(text(tree), /154 retained/);
    assert.ok(client.requests.every(request => request.method === "GET" && request.cache === "no-store"));
    assert.equal(renderedButton(tree, "Check this configuration here").props.disabled, false);
  } finally { client.restore(); }
});

test("failed reinspection retains historical success and current-file uncertainty without disabling retry", async () => {
  const f = capabilityFixture(); let fail = false;
  const client = await mount(url => url.includes("/capability?") && fail
    ? Response.json({ status: "unavailable", reason: "Current inventory unavailable" }, { status: 503 })
    : Response.json(url.includes("/capability?") ? f.capability : f.memory), f.packageId);
  try {
    await clickRendered(renderedButton(client.draw(), "Read memory observations")); await client.runtime.flushEffects();
    await clickRendered(renderedButton(client.draw(), "Check this configuration here")); await client.runtime.flushEffects(); fail = true;
    await clickRendered(renderedButton(client.draw(), "Check this configuration here")); await client.runtime.flushEffects();
    const tree = client.draw(); assert.match(text(tree), /Current inventory unavailable Previous inspection retained/);
    assert.match(text(tree), /Successful execution witnessed/); assert.match(text(tree), /exact current bytes are unverified/);
    assert.equal(renderedButton(tree, "Check this configuration here").props.disabled, false);
  } finally { client.restore(); }
});

test("a capability response for another Run is rejected", async () => {
  const f = capabilityFixture(); f.capability.runId = "22222222-2222-4222-8222-222222222222";
  const client = await mount(url => Response.json(url.includes("/capability?") ? f.capability : f.memory), f.packageId);
  try {
    await clickRendered(renderedButton(client.draw(), "Read memory observations")); await client.runtime.flushEffects();
    await clickRendered(renderedButton(client.draw(), "Check this configuration here")); await client.runtime.flushEffects();
    const tree = client.draw(); assert.match(text(tree), /Capability inspection returned another configuration/);
    assert.doesNotMatch(text(tree), /Successful execution witnessed for the recorded scope/);
    assert.equal(renderedButton(tree, "Check this configuration here").props.disabled, false);
  } finally { client.restore(); }
});

test("late inspection for a replaced memory row cannot label the new Run", async () => {
  const first = capabilityFixture(), next = capabilityFixture();
  next.row.runId = next.row.observation.runId = next.capability.runId = "22222222-2222-4222-8222-222222222222";
  next.row.eventId = "next-memory-event"; next.memory = { ...report([next.row]), packageId: next.packageId };
  let resolveOld, current = first.memory;
  const client = await mount(url => url.includes("/capability?") ? new Promise(resolve => { resolveOld = resolve; }) : Response.json(current), first.packageId);
  try {
    await clickRendered(renderedButton(client.draw(), "Read memory observations")); await client.runtime.flushEffects();
    await clickRendered(renderedButton(client.draw(), "Check this configuration here"));
    assert.equal(typeof resolveOld, "function");
    current = next.memory;
    await clickRendered(renderedButton(client.draw(), "Read latest memory observations")); await client.runtime.flushEffects();
    client.draw(); await client.runtime.flushEffects();
    resolveOld(Response.json(first.capability)); await client.runtime.flushEffects();
    const tree = client.draw(); assert.match(text(tree), /22222222/); assert.doesNotMatch(text(tree), /Successful execution witnessed/);
    assert.equal(renderedButton(tree, "Check this configuration here").props.disabled, false);
  } finally { client.restore(); }
});
