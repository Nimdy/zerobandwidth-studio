import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText, renderedNodes, renderedButton, clickRendered } from "./component-runtime.mjs";
import { filterLogEvents, recentFailures, relativeTime } from "@/lib/trace/log-view-model";

/**
 * THE LOGS PAGE, DRIVEN THROUGH ITS RENDERED CONTROLS (2026-11-16): the header
 * says what is happening and what failed; the stream filters by level, by who
 * wrote it and by words; a row opens to its ids; pause stops the polling; the
 * map's list explains a part on focus. Every request the page makes is a GET.
 */

const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ago = (ms) => new Date(Date.now() - ms).toISOString();

function installGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  t.after(() => (old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]));
}

async function mount(t, specifiers, name, props, answer) {
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: specifiers });
  t.after(() => runtime.dispose());
  const intervals = [];
  const cleared = [];
  t.mock.method(globalThis, "setInterval", (callback, ms) => { intervals.push({ callback, ms }); return intervals.length; });
  t.mock.method(globalThis, "clearInterval", (id) => { cleared.push(id); });
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url: String(url), init }); return answer(String(url), init); });
  const Component = (await runtime.load(specifiers[0]))[name];
  const draw = () => runtime.render(Component, props);
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  return { runtime, draw, intervals, cleared, calls, settle: async () => { draw(); await runtime.flushEffects(); draw(); } };
}

const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
/** The event stream itself, apart from the header that also quotes the latest failure. */
const stream = (tree) => renderedNodes(tree, (n) => n.type === "ol" && n.props["aria-label"] === "Events, newest first")[0];
const pressable = (tree, startsWith) => {
  const found = renderedNodes(tree, (n) => n.type === "button" && n.props["aria-pressed"] !== undefined && text(n).trim().startsWith(startsWith));
  assert.equal(found.length, 1, `one pressable "${startsWith}…"`);
  return found[0];
};

const EVENTS = [
  { id: "r1", ts: ago(60_000), project: "Night Drive", projectId: "night-drive", message: "render-stage failed", label: "ledger.job.failed", origin: "ledger", source: "trace", kind: "errors", level: "error", jobId: "run-a", receiptPath: "/runs/run-a", promptId: "prompt-a", path: ["gpu-worker", "ledger"], detail: { error: "CUDA out of memory" } },
  { id: "r2", ts: ago(120_000), project: "Night Drive", projectId: "night-drive", message: "ComfyUI prompt completed", label: "comfy.comfy.success", origin: "comfy", source: "trace", kind: "render", level: "good", promptId: "prompt-b", path: ["comfy-exec", "output", "store"] },
  { ts: ago(180_000), project: "Night Drive", message: "Shot 3 renamed", kind: "project", level: "info", source: "activity", origin: "activity" },
  { id: "r4", ts: ago(240_000), project: "trace", message: "Waiting for host RAM before ltx", label: "model.model.free", origin: "model", source: "trace", kind: "render", level: "warn", path: ["model-residency", "host"] },
];
const JOBS = [
  { id: "run-a", kind: "render-stage", status: "failed", stage: "clip", attempts: 2, error: "CUDA out of memory", project: "Night Drive", projectId: "night-drive", shotId: "s3", resourceType: null, resourceId: null, receiptPath: "/runs/run-a", createdAt: ago(90_000), seconds: 41 },
  { id: "run-c", kind: "render-stage", status: "running", stage: "clip", attempts: 1, error: null, project: "Night Drive", projectId: "night-drive", shotId: "s4", resourceType: null, resourceId: null, receiptPath: null, createdAt: ago(10_000), seconds: null },
];
const PAYLOAD = { events: EVENTS, jobs: JOBS, comfy: ["Prompt executed in 41.2 seconds", "Traceback (most recent call last):"], writes: ["write db.json"] };

test("Logs says what is happening now and what failed in the last hour, and one press shows only the errors", async (t) => {
  const page = await mount(t, ["@/components/logs-view"], "LogsView", { initial: PAYLOAD }, () => response(PAYLOAD));
  const tree = page.draw();
  assert.equal(text(renderedNodes(tree, (n) => n.props["data-logs-now"] !== undefined)).trim(), "1 clip rendering", "the running clip, counted the way a person says it");
  assert.equal(renderedNodes(tree, (n) => n.props["data-logs-failures"] !== undefined)[0].props["data-logs-failures"], 1, "the failed job and its own error event count once");
  assert.match(text(tree), /Latest, 1 min ago: Clip for Night Drive failed: CUDA out of memory/, "the failure in the job list's own plain words");
  await clickRendered(renderedButton(page.draw(), "Show only errors"));
  const after = page.draw();
  assert.equal(pressable(after, "Errors").props["aria-pressed"], true);
  for (const label of ["Warnings", "Done", "Info"]) assert.equal(pressable(after, label).props["aria-pressed"], false, `${label} is switched off`);
  assert.match(text(stream(after)), /render-stage failed/);
  assert.doesNotMatch(text(stream(after)), /ComfyUI prompt completed|Shot 3 renamed|Waiting for host RAM/);
});

test("Logs filters by level, by who wrote it and by words, and a row opens to its exact time, ids and path", async (t) => {
  const page = await mount(t, ["@/components/logs-view"], "LogsView", { initial: PAYLOAD }, () => response(PAYLOAD));
  assert.match(text(pressable(page.draw(), "Warnings")), /Warnings 1/, "each level says how many events it holds");
  await clickRendered(pressable(page.draw(), "Info"));
  assert.doesNotMatch(text(stream(page.draw())), /Shot 3 renamed/, "switching Info off hides the activity line");
  await clickRendered(pressable(page.draw(), "Info"));

  const writer = renderedNodes(page.draw(), (n) => n.type === "select" && n.props["aria-label"] === "Who wrote it")[0];
  assert.deepEqual(renderedNodes(writer, (n) => n.type === "option").map((n) => n.props.value), ["all", "comfy", "ledger", "model", "activity"], "everyone, then one choice per writer present");
  writer.props.onChange({ target: { value: "model" } });
  assert.match(text(stream(page.draw())), /Waiting for host RAM/);
  assert.doesNotMatch(text(stream(page.draw())), /render-stage failed|ComfyUI prompt completed/);
  writer.props.onChange({ target: { value: "all" } });

  renderedNodes(page.draw(), (n) => n.type === "input" && n.props.type === "search")[0].props.onChange({ target: { value: "prompt-b" } });
  assert.match(text(stream(page.draw())), /ComfyUI prompt completed/);
  assert.doesNotMatch(text(stream(page.draw())), /render-stage failed/, "a search by a ComfyUI prompt id finds its event only");
  renderedNodes(page.draw(), (n) => n.type === "input" && n.props.type === "search")[0].props.onChange({ target: { value: "" } });

  const row = renderedNodes(page.draw(), (n) => n.type === "button" && n.props["aria-expanded"] === false && /render-stage failed/.test(text(n)))[0];
  await clickRendered(row);
  const open = page.draw();
  assert.equal(renderedNodes(open, (n) => n.type === "button" && n.props["aria-expanded"] === true).length, 1);
  assert.ok(renderedNodes(open, (n) => n.type === "a" && n.props.href === "/runs/run-a" && /Run run-a/.test(text(n))).length >= 1, "the Run links to its receipt");
  assert.ok(renderedNodes(open, (n) => n.type === "a" && n.props.href === "/projects/night-drive").length === 1, "the project links to its page");
  assert.match(text(open), /GPU worker → Job ledger/, "the path it travelled, in the parts' plain names");
  assert.match(text(open), /CUDA out of memory/, "the recorded detail of an error");
  assert.match(text(open), /ComfyUI prompt prompt-a/);
});

test("an opened row stays open while newer events arrive above it", async (t) => {
  let payload = PAYLOAD;
  const page = await mount(t, ["@/components/logs-view"], "LogsView", { initial: PAYLOAD }, () => response(payload));
  const activity = renderedNodes(page.draw(), (n) => n.type === "button" && n.props["aria-expanded"] === false && /Shot 3 renamed/.test(text(n)))[0];
  await clickRendered(activity);
  payload = { ...PAYLOAD, events: [{ ts: new Date().toISOString(), project: "Night Drive", message: "A newer line", kind: "project", level: "info", source: "activity", origin: "activity" }, ...EVENTS] };
  await page.intervals[0].callback();
  await page.settle();
  const open = renderedNodes(page.draw(), (n) => n.type === "button" && n.props["aria-expanded"] === true);
  assert.equal(open.length, 1);
  assert.match(text(open[0]), /Shot 3 renamed/, "the same activity line, not whichever row moved into its place");
});

test("Logs pauses and resumes its polling, and every request it makes is a read", async (t) => {
  const page = await mount(t, ["@/components/logs-view"], "LogsView", { initial: PAYLOAD }, () => response(PAYLOAD));
  assert.equal(page.intervals.length, 1, "one poll while live");
  assert.equal(page.intervals[0].ms, 4000, "the existing four-second cadence");
  await clickRendered(renderedButton(page.draw(), "Pause updates"));
  await page.settle();
  assert.deepEqual(page.cleared, [1], "pausing stops the poll");
  assert.match(text(page.draw()), /Paused/);
  await clickRendered(renderedButton(page.draw(), "Resume updates"));
  await page.settle();
  assert.equal(page.intervals.length, 2, "resuming polls again");
  assert.ok(page.calls.length >= 2);
  assert.ok(page.calls.every(({ url, init }) => url === "/api/logs" && !init?.method), "the Logs page only reads");
});

test("Logs takes its header from the pipeline map's snapshot once it arrives", async (t) => {
  installGlobal(t, "EventSource", class { close() {} });
  const snapshot = {
    ts: new Date().toISOString(), nodes: [{ id: "trainer", label: "Trainer", title: "Trainer", about: "Trains LoRA adapters.", x: 0.5, y: 0.5, kind: "compute", stage: "run", status: "busy", sub: "Bandwidth · step 1200 of 2000" }],
    edges: [], signals: [], now: [{ id: "job:t", text: "Training Bandwidth · step 1200 of 2000", nodeId: "trainer", tone: "accent" }],
    stats: { activeJobs: 1, queuedJobs: 0, runningJobs: 1, traceReceipts: 0 }, bridge: { comfyOnline: true, url: "" },
  };
  const quiet = { ...PAYLOAD, jobs: [] };
  const page = await mount(t, ["@/components/logs-view", "@/components/glass-box"], "LogsView", { initial: quiet }, (url) => response(url === "/api/trace" ? snapshot : quiet));
  await page.settle();
  assert.equal(text(renderedNodes(page.draw(), (n) => n.props["data-logs-now"] !== undefined)).trim(), "Training Bandwidth · step 1200 of 2000");
  assert.ok(page.calls.every(({ init }) => !init?.method), "neither the page nor the map writes");
});

test("the map's list explains a part on focus, and says so when motion is reduced", async (t) => {
  installGlobal(t, "EventSource", class { close() {} });
  installGlobal(t, "window", { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }), location: { href: "" } });
  const snapshot = {
    ts: new Date().toISOString(), edges: [], signals: [], now: [],
    nodes: [{ id: "planner", label: "Planner brain", title: "Planner brain (35B)", about: "The large local model that writes planning passes.", x: 0.23, y: 0.08, kind: "compute", stage: "think", status: "offline", sub: "35B · offline", last: { ts: new Date().toISOString(), message: "Planner brain started", level: "good", kind: "planning.planner.started" } }],
    stats: { activeJobs: 0, queuedJobs: 0, runningJobs: 0, traceReceipts: 1 }, bridge: { comfyOnline: false, url: "" },
  };
  const page = await mount(t, ["@/components/glass-box"], "GlassBox", {}, () => response(snapshot));
  await page.settle();
  assert.match(text(page.draw()), /motion is reduced, so parts glow instead of dots moving/);
  const part = renderedNodes(page.draw(), (n) => n.type === "button" && /Planner brain \(35B\)/.test(text(n)))[0];
  assert.match(text(part), /offline: 35B · offline/, "the list says each part's state in words");
  part.props.onFocus();
  const focused = page.draw();
  const aside = renderedNodes(focused, (n) => n.type === "aside")[0];
  assert.match(text(aside), /The large local model that writes planning passes/);
  assert.match(text(aside), /Last signal just now: Planner brain started/, "the last signal through it, and when");
  part.props.onBlur();
  assert.doesNotMatch(text(renderedNodes(page.draw(), (n) => n.type === "aside")[0]), /writes planning passes/);
});

test("the stream's filter, failure count and clock are plain functions of the loaded rows", () => {
  const now = Date.now();
  assert.equal(relativeTime(new Date(now - 5_000).toISOString(), now), "just now");
  assert.equal(relativeTime(new Date(now - 3 * 60_000).toISOString(), now), "3 min ago");
  assert.deepEqual(filterLogEvents(EVENTS, { levels: [], origin: "all", query: "" }), [], "no level switched on shows nothing");
  assert.equal(filterLogEvents(EVENTS, { levels: ["error", "warn", "good", "info"], origin: "all", query: "night prompt-a" }).length, 1, "every word must match");
  const failures = recentFailures(EVENTS, [...JOBS, { ...JOBS[0], id: "old", createdAt: new Date(now - 2 * 3600_000).toISOString() }], now);
  assert.equal(failures.count, 1, "an hour-old failure is not recent, and a failed job with its own error event counts once");
});
