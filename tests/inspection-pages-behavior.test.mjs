import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText, renderedNodes, renderedButton, clickRendered } from "./component-runtime.mjs";

const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const system = {
  gpu: { available: true, name: "Fixture GPU", utilGpu: 12 },
  hardware: { cpu: { loadPct: 11, load1: 1, cores: 8, model: "Fixture CPU" }, ram: { usedGB: 4, totalGB: 16, usedPct: 25 }, disk: null },
  services: [{ id: "brain", name: "Fixture Brain", description: "CPU service", port: 8090, installed: true, running: true, setupHint: "setup" }], busy: null,
};
const telemetry = {
  generatedAt: "2026-09-07T10:00:00Z", schemaVersion: "1", recovery: { evidenceEpoch: "fixture", quarantinedRecommendationRecords: 0 },
  renders: [], gate: { total: 0, pass: 0, fail: 0, retakes: 0, savedByRetake: 0, recent: [] }, vlm: { scores: [], recent: [] }, clips: [],
  intelligence: { attempts: 0, succeeded: 0, failed: 0, stopped: 0, gpuSeconds: 0, wastedSeconds: 0, topFailures: [], byEngine: [], preferenceEvents: 0, recentPreferences: [] },
  forensics: { cases: [], watchCount: 0, criticalCount: 0 },
  insights: { clusters: [], deadLetters: [], calibration: [], hotspots: [], drift: [], observedNextAttemptOutcomes: [] },
};
const strangerCase = {
  id: "attempt-stranger", kind: "keyframe", scope: "project", run: null, priority: "critical", category: "failure", title: "Unrelated case", summary: "Unrelated shot evidence",
  projectId: "other-project", projectName: "Other project", shotId: "other-shot", shotLabel: "Other shot", stage: "keyframe", status: "failed", engine: "fixture", method: null,
  templateId: null, at: "2026-09-07T10:00:00Z", seconds: 1, queueSeconds: 0, dimensions: null, seed: null, qualityTier: null, evidence: [], recommendations: [], prompt: "Unrelated prompt",
  negativePrompt: null, context: {}, measurements: {}, workflow: { hash: null, templateId: null, nodeCount: 0, nodeTypes: {}, graph: null }, knobs: {}, artifacts: [],
  keyframeRef: null, clipRef: null, retakes: [], recommendationStates: {}, siblings: [],
};
function telemetryWindow(t, search = "") {
  installGlobal(t, "window", { location: { search, href: `http://cockpit.invalid/telemetry${search}` }, history: { replaceState() {} } });
}
function installGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
}

/* The System page draws its tiles and service cards from components of its own; they execute with it. */
const SYSTEM_PARTS = ["@/components/system/hardware-tiles", "@/components/system/service-card"];

async function pollingPage(t, specifier, name, props, initialResponse) {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: [specifier, ...(specifier === "@/app/system/page" ? SYSTEM_PARTS : [])] });
  t.after(() => runtime.dispose());
  const intervals = [];
  t.mock.method(globalThis, "setInterval", (callback) => { intervals.push(callback); return intervals.length; });
  t.mock.method(globalThis, "clearInterval", () => {});
  let answer = initialResponse;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url, init }); return typeof answer === "function" ? answer(url, init) : answer.clone(); });
  const Component = (await runtime.load(specifier))[name];
  const draw = () => runtime.render(Component, props);
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  return { runtime, draw, intervals, calls, answer: (value) => { answer = value; }, tick: async () => { await intervals[0](); await runtime.flushEffects(); } };
}

test("Models refresh keeps the last inventory and exposes an HTTP failure, then recovers", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/models-browser"] });
  t.after(() => runtime.dispose());
  const { ModelsBrowser } = await runtime.load("@/components/models-browser");
  const props = { initialModels: { checkpoints: ["known-model.safetensors"] }, online: true, comfyUrl: "http://comfy.invalid" };
  let next = response({ error: "model index unavailable" }, 503);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "/api/models");
    assert.equal(init?.method, undefined, "refresh never submits work");
    return next;
  });
  const draw = () => runtime.render(ModelsBrowser, props);
  await clickRendered(renderedButton(draw(), "↻ Refresh"));
  assert.match(renderedText(draw()), /known-model\.safetensors/);
  assert.match(renderedText(renderedNodes(draw(), (n) => n.props.role === "alert")), /503/);
  next = response({ online: true, models: { vae: ["recovered.safetensors"] } });
  await clickRendered(renderedButton(draw(), "↻ Refresh"));
  assert.match(renderedText(draw()), /recovered\.safetensors/);
  assert.equal(renderedNodes(draw(), (n) => n.props.role === "alert").length, 0);
});

test("Models rejects malformed success responses without losing usable inventory", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/models-browser"] });
  t.after(() => runtime.dispose());
  const { ModelsBrowser } = await runtime.load("@/components/models-browser");
  const props = { initialModels: { vae: ["retained.safetensors"] }, online: true, comfyUrl: "http://comfy.invalid" };
  t.mock.method(globalThis, "fetch", async () => response({ online: true, models: { vae: null } }));
  const draw = () => runtime.render(ModelsBrowser, props);
  await clickRendered(renderedButton(draw(), "↻ Refresh"));
  assert.match(renderedText(draw()), /retained\.safetensors/);
  assert.match(renderedText(renderedNodes(draw(), (n) => n.props.role === "alert")), /invalid model inventory/i);
});

test("System reports a failed refresh while retaining service controls and clears the warning on recovery", async (t) => {
  const page = await pollingPage(t, "@/app/system/page", "default", {}, response(system));
  assert.match(renderedText(page.draw()), /Fixture Brain/);
  page.answer(response({ error: "status unavailable" }, 503)); await page.tick();
  assert.match(renderedText(page.draw()), /Fixture Brain/);
  assert.match(renderedText(renderedNodes(page.draw(), (n) => n.props.role === "alert")), /503/);
  page.answer(response(system)); await page.tick();
  assert.equal(renderedNodes(page.draw(), (n) => n.props.role === "alert").length, 0);
  assert.ok(page.calls.every(({ init }) => !init?.method), "mount and poll never manage a service");
});

test("System loading does not diagnose a GPU failure, and an inactive worker does not claim an empty queue", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/app/system/page", ...SYSTEM_PARTS] });
  t.after(() => runtime.dispose());
  const Component = (await runtime.load("@/app/system/page")).default;
  assert.doesNotMatch(renderedText(runtime.render(Component, {})), /nvidia-smi not answering|GPU unavailable/);
  const page = await pollingPage(t, "@/app/system/page", "default", {}, response({ ...system, workers: { gpu: { running: false, generation: 2, supersedes: 0 } } }));
  assert.match(renderedText(page.draw()), /not running/);
  assert.ok(!renderedNodes(page.draw(), (n) => /queue drained/.test(n.props.title ?? "")).length);
});

test("Logs keeps the last events visible after a refused refresh and recovers on the next poll", async (t) => {
  const payload = { events: [{ ts: "2026-09-07T10:00:00Z", project: "Fixture", message: "Retained event", kind: "render", level: "info" }], jobs: [], comfy: [], writes: [] };
  const page = await pollingPage(t, "@/components/logs-view", "LogsView", { initial: payload }, response(payload));
  page.answer(response({ error: "logs unavailable" }, 503)); await page.tick();
  assert.match(renderedText(page.draw()), /Retained event/);
  assert.match(renderedText(renderedNodes(page.draw(), (n) => n.props.role === "alert")), /503/);
  page.answer(response(payload)); await page.tick();
  assert.equal(renderedNodes(page.draw(), (n) => n.props.role === "alert").length, 0);
});

test("Telemetry reports failed background refreshes while retaining evidence and clears the warning after recovery", async (t) => {
  telemetryWindow(t);
  const page = await pollingPage(t, "@/components/telemetry/telemetry-dashboard", "TelemetryDashboard", {}, response(telemetry));
  page.answer(response({ error: "telemetry unavailable" }, 503)); await page.tick();
  assert.match(renderedText(page.draw()), /Forensic analysis/);
  assert.match(renderedText(renderedNodes(page.draw(), (n) => n.props.role === "alert")), /503/);
  page.answer(response(telemetry)); await page.tick();
  assert.equal(renderedNodes(page.draw(), (n) => n.props.role === "alert").length, 0);
});

test("Telemetry missing Shot deep links remain unresolved across polls until an explicit case selection", async (t) => {
  telemetryWindow(t, "?shot=missing-shot");
  const page = await pollingPage(t, "@/components/telemetry/telemetry-dashboard", "TelemetryDashboard", {}, response({ ...telemetry, forensics: { cases: [strangerCase], watchCount: 1, criticalCount: 1 } }));
  const caseHeadings = () => renderedNodes(page.draw(), (n) => n.type === "h3" && renderedText(n) === "Unrelated case");
  assert.match(renderedText(page.draw()), /No case file for that shot/);
  assert.equal(caseHeadings().length, 0, "an unresolved Shot must not display another Shot's case file");
  await page.tick(); page.draw(); await page.runtime.flushEffects();
  assert.equal(caseHeadings().length, 0, "a later poll must not resolve the miss to a stranger");
  const choice = renderedNodes(page.draw(), (n) => n.type === "button" && renderedText(n).includes("Unrelated case"));
  assert.equal(choice.length, 1, "the queue remains inspectable");
  await clickRendered(choice[0]);
  assert.equal(caseHeadings().length, 1, "deliberately choosing a case opens that case");
  assert.doesNotMatch(renderedText(page.draw()), /No case file for that shot/);
});

test("Telemetry missing exact Run links do not auto-select a different Run", async (t) => {
  telemetryWindow(t, "?case=missing-attempt");
  const page = await pollingPage(t, "@/components/telemetry/telemetry-dashboard", "TelemetryDashboard", {}, response({ ...telemetry, forensics: { cases: [strangerCase], watchCount: 1, criticalCount: 1 } }));
  assert.match(renderedText(page.draw()), /requested case is not available/i);
  assert.equal(renderedNodes(page.draw(), (n) => n.type === "h3" && renderedText(n) === "Unrelated case").length, 0);
  assert.equal(page.calls[0].url, "/api/telemetry?case=missing-attempt");
});

test("Monitor never calls an unread queue empty or its GPU free", async (t) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/monitor"] });
  t.after(() => runtime.dispose());
  const { Monitor } = await runtime.load("@/components/monitor");
  const draw = () => runtime.render(Monitor, {});
  await clickRendered(renderedNodes(draw(), (n) => n.type === "button" && n.props.title === "System monitor. Click for details")[0]);
  assert.match(renderedText(draw()), /Reading work queue/);
  assert.doesNotMatch(renderedText(draw()), /GPU is free|empty; no guarded work/);
});

async function openMonitor(t, queueAnswer, external = () => assert.fail("Unexpected external transport")) {
  let page;
  t.after(() => page?.runtime.dispose());
  installGlobal(t, "document", { addEventListener() {}, removeEventListener() {} });
  installGlobal(t, "EventSource", class { close() {} });
  page = await pollingPage(t, "@/components/monitor", "Monitor", {}, (url, init) => {
    if (url === "/api/gpu") return response({ available: false });
    if (url === "/api/status") return response({ batch: null, separation: null, gpuJob: null });
    if (url !== "/api/queue") return external(url, init);
    return queueAnswer(init);
  });
  await clickRendered(renderedNodes(page.draw(), (n) => n.type === "button" && n.props.title === "System monitor. Click for details")[0]);
  page.draw(); await page.runtime.flushEffects();
  return page;
}

test("Monitor reports a refused release-stuck action instead of claiming everything is clean", async (t) => {
  const page = await openMonitor(t, (init) => init?.method === "POST" ? response({ error: "active work owns this project" }, 409) : response({ items: [], comfyReachable: true }));
  await clickRendered(renderedButton(page.draw(), "Release stuck"));
  assert.match(renderedText(page.draw()), /release refused: active work owns this project/);
  assert.doesNotMatch(renderedText(page.draw()), /all clean/);
  const posts = page.calls.filter(({ init }) => init?.method === "POST");
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].init.body), { action: "sweep" });
});

for (const status of [200, 503]) test(`Monitor treats incomplete queue response ${status} as unknown`, async (t) => {
  const page = await openMonitor(t, () => response({ error: "queue unavailable" }, status));
  assert.match(renderedText(page.draw()), /queue unavailable/);
  assert.doesNotMatch(renderedText(page.draw()), /empty; no guarded work/);
});

test("System refuses an incomplete success response without dropping the last status", async (t) => {
  const page = await pollingPage(t, "@/app/system/page", "default", {}, response(system));
  page.answer(response({ hardware: { cpu: null } })); await page.tick();
  assert.match(renderedText(page.draw()), /Fixture Brain/);
  assert.match(renderedText(renderedNodes(page.draw(), (n) => n.props.role === "alert")), /Invalid system status/);
});

test("Logs filters, searches and pauses its stream through the rendered controls", async (t) => {
  const payload = { events: [
    { ts: "2026-09-07T10:00:00Z", project: "Fixture", message: "Render warning", kind: "render", level: "error", jobId: "run-a", receiptPath: "/runs/run-a" },
    { ts: "2026-09-07T10:00:00Z", project: "Fixture", message: "Export completed", kind: "export", level: "good", jobId: "run-b" },
  ], jobs: [], comfy: [], writes: [] };
  const page = await pollingPage(t, "@/components/logs-view", "LogsView", { initial: payload }, response(payload));
  const level = (label) => {
    const found = renderedNodes(page.draw(), (n) => n.type === "button" && n.props["aria-pressed"] !== undefined && renderedText(n).replace(/\s+/g, " ").trim().startsWith(`${label} `));
    assert.equal(found.length, 1, `one ${label} level filter`);
    return found[0];
  };
  await clickRendered(level("Done"));
  assert.match(renderedText(page.draw()), /Render warning/); assert.doesNotMatch(renderedText(page.draw()), /Export completed/);
  assert.equal(level("Done").props["aria-pressed"], false);
  await clickRendered(level("Done"));
  renderedNodes(page.draw(), (n) => n.type === "input")[0].props.onChange({ target: { value: "run-b" } });
  assert.match(renderedText(page.draw()), /Export completed/); assert.doesNotMatch(renderedText(page.draw()), /Render warning/);
  assert.ok(!renderedNodes(page.draw(), (n) => n.type === "a" && n.props.href === "/runs/run-b").length, "a job without a recorded receipt is not a receipt link");
  await clickRendered(renderedButton(page.draw(), "Pause updates")); page.draw(); await page.runtime.flushEffects();
  assert.equal(renderedButton(page.draw(), "Resume updates").props["aria-pressed"], true);
});

test("Monitor stop submits the selected job once and keeps the stopping row until the ledger settles", async (t) => {
  const row = { jobId: "fixture-job", kind: "keyframe", status: "running", jobClass: "gpu" };
  const page = await openMonitor(t, (init) => init?.method === "POST" ? response({ killed: true }) : response({ items: [row], comfyReachable: true }));
  await clickRendered(renderedButton(page.draw(), "✕"));
  assert.match(renderedText(page.draw()), /keyframe.*stopping/);
  assert.equal(renderedButton(page.draw(), "✕").props.disabled, true);
  const posts = page.calls.filter(({ init }) => init?.method === "POST");
  assert.deepEqual(posts.map(({ init }) => JSON.parse(init.body)), [{ action: "kill", jobId: "fixture-job" }]);
});

test("Storage opens a typed confirmation for the displayed project and cancellation never deletes", async (t) => {
  const storage = { disk: { totalBytes: 1000, usedBytes: 400, freeBytes: 600 }, projectBytes: 100, projects: [{ id: "storage-fixture", name: "Storage fixture", slug: "fixture", shots: 1, bytes: 100, files: 1, updatedAt: "2026-09-07" }] };
  const page = await pollingPage(t, "@/components/storage-panel", "StoragePanel", {}, response(storage));
  await clickRendered(renderedButton(page.draw(), "Manage space"));
  assert.match(renderedText(page.draw()), /Storage fixture/);
  await clickRendered(renderedButton(page.draw(), "Delete"));
  assert.equal(renderedButton(page.draw(), "Delete forever").props.disabled, true);
  await clickRendered(renderedButton(page.draw(), "Cancel"));
  assert.equal(renderedNodes(page.draw(), (n) => n.type === "button" && renderedText(n) === "Delete forever").length, 0);
  assert.ok(page.calls.every(({ url, init }) => url === "/api/storage" && !init?.method));
});

test("Telemetry honors an exact existing case, shows its prompt and copies that case's JSON", async (t) => {
  telemetryWindow(t, "?case=attempt-second");
  let copied;
  installGlobal(t, "navigator", { clipboard: { writeText: async (value) => { copied = value; } } });
  const wanted = { ...strangerCase, id: "attempt-second", title: "Requested case", prompt: "Exact requested prompt" };
  const page = await pollingPage(t, "@/components/telemetry/telemetry-dashboard", "TelemetryDashboard", {}, response({ ...telemetry, forensics: { cases: [strangerCase, wanted], watchCount: 2, criticalCount: 2 } }));
  assert.equal(renderedNodes(page.draw(), (n) => n.type === "h3" && renderedText(n) === "Requested case").length, 1);
  await clickRendered(renderedButton(page.draw(), "Prompt"));
  assert.match(renderedText(page.draw()), /Exact requested prompt/);
  await clickRendered(renderedButton(page.draw(), "Copy case JSON"));
  assert.deepEqual(JSON.parse(copied), wanted);
  assert.match(renderedText(page.draw()), /case file copied as JSON/);
});

test("GlassBox opens only the recorded case href, with a keyboard link for the same attempt", async (t) => {
  telemetryWindow(t);
  installGlobal(t, "EventSource", class { close() {} });
  const snapshot = { ts: "2026-09-07T10:00:00Z", nodes: [
    { id: "job:durable-job", label: "Recorded job", x: 0.25, y: 0.5, kind: "render", caseHref: "/telemetry?case=different-attempt" },
    { id: "job:no-attempt", label: "Unrecorded job", x: 0.75, y: 0.5, kind: "render" },
  ], edges: [], signals: [], stats: { activeJobs: 2, queuedJobs: 0, runningJobs: 2, traceReceipts: 1 }, bridge: { comfyOnline: true, url: "http://comfy.invalid" } };
  const page = await pollingPage(t, "@/components/glass-box", "GlassBox", {}, response(snapshot));
  const canvas = renderedNodes(page.draw(), (n) => n.type === "canvas")[0];
  canvas.props.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100 }), style: {}, getContext: () => null };
  // y is a fraction of the map's base height (lib/trace/topology.ts TRACE_BASE_HEIGHT, 420px).
  canvas.props.onClick({ clientX: 25, clientY: 210 });
  assert.equal(window.location.href, "/telemetry?case=different-attempt");
  canvas.props.onClick({ clientX: 75, clientY: 210 });
  assert.equal(window.location.href, "/telemetry?case=different-attempt", "a job without an attempt does not invent a case URL");
  assert.deepEqual(renderedNodes(page.draw(), (n) => n.type === "a").map((n) => n.props.href), ["/telemetry?case=different-attempt"]);
});

test("GlassBox preserves the last trace and reports a failed snapshot refresh", async (t) => {
  installGlobal(t, "EventSource", class { close() {} });
  const snapshot = { ts: "2026-09-07T10:00:00Z", nodes: [], edges: [], signals: [], stats: { activeJobs: 2, queuedJobs: 0, runningJobs: 2, traceReceipts: 1 }, bridge: { comfyOnline: true, url: "http://comfy.invalid" } };
  const page = await pollingPage(t, "@/components/glass-box", "GlassBox", {}, response(snapshot));
  page.answer(response({ error: "trace unavailable" }, 503)); await page.tick();
  assert.match(renderedText(page.draw()), /2\s+active/);
  assert.match(renderedText(renderedNodes(page.draw(), (n) => n.props.role === "alert")), /503/);
});

test("Monitor shows the actual queue route's skipped sweep instead of claiming all clean", async (t) => {
  const { register } = await import("node:module");
  register(`data:text/javascript,${encodeURIComponent('export function resolve(s,c,n) { return n(s === "next/server" ? "next/server.js" : s,c); }')}`, import.meta.url);
  const { POST } = await import("../app/api/queue/route.ts");
  const page = await openMonitor(t, (init) => init?.method === "POST"
    ? POST(new Request("http://cockpit.invalid/api/queue", { ...init }))
    : response({ items: [], comfyReachable: false }), (url, init) => {
      assert.ok(String(url).endsWith("/queue"));
      assert.ok(!init?.method || init.method === "GET");
      return response({ error: "fixture Comfy transport unavailable" }, 503);
    });
  await clickRendered(renderedButton(page.draw(), "Release stuck"));
  assert.match(renderedText(page.draw()), /release skipped: ComfyUI queue state could not be verified/);
  assert.doesNotMatch(renderedText(page.draw()), /all clean/);
});
