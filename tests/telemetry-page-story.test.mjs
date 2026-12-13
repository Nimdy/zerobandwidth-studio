/**
 * THE TELEMETRY PAGE TELLS ONE STORY, AND TELLS IT TRUE (owner, 2026-11-17: "a completely overhaul and redesign of the
 * telemetry page"). The redesign arranges GET /api/telemetry as a headline, charts and a case-file timeline. These
 * hold what that arrangement must not get wrong: a count is never claimed for time the answer does not reach, a clip
 * the Lab recorded under the keyframe stage is still a clip, an outlier cannot flatten the scale, an engine keeps its
 * colour whatever else is drawn, the evidence strip never hides that evidence may be incomplete, and every chart's
 * click still opens the exact case (or says it cannot) through the dashboard's one selection guard.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText, renderedNodes, renderedButton, clickRendered } from "./component-runtime.mjs";
import {
  clipFileWords,
  dayGroups,
  durationScale,
  engineSeries,
  newestReviewShot,
  renderMedium,
  renderTimeline,
  telemetryHeadline,
} from "@/lib/telemetry/telemetry-view";

const HOUR = 3_600_000;
const NOW = new Date(2026, 10, 17, 15, 0, 0).getTime();
const iso = (ms) => new Date(ms).toISOString();
const render = (over) => ({ id: "r", kind: "render-stage", stage: "keyframe", status: "succeeded", shotId: null, projectId: null, shotLabel: null, projectName: null, engine: "z-image", seconds: 60, attempts: 0, at: iso(NOW - HOUR), error: null, ...over });

test("a clip is read from its stage or from a video engine, so a Lab video recorded under keyframe is still a clip", () => {
  assert.equal(renderMedium({ stage: "clip", engine: "z-image" }), "clip");
  assert.equal(renderMedium({ stage: "keyframe", engine: "ltx" }), "clip", "the Lab records LTX videos under the keyframe stage");
  assert.equal(renderMedium({ stage: "keyframe", engine: "wan" }), "clip");
  assert.equal(renderMedium({ stage: "keyframe", engine: "z-image" }), "still");
  assert.equal(renderMedium({ stage: null, engine: null }), "still");
});

test("the headline counts only what the answer reaches, and says when the week is a floor", () => {
  const renders = [
    render({ id: "a", at: iso(NOW - 2 * HOUR), seconds: 30 }),
    render({ id: "b", at: iso(NOW - 3 * HOUR), seconds: 90 }),
    render({ id: "c", at: iso(NOW - 3 * 24 * HOUR), engine: "ltx", seconds: 300 }),
    render({ id: "d", at: iso(NOW - 4 * HOUR), status: "stopped", seconds: 5 }),
    render({ id: "e", at: iso(NOW - 5 * HOUR), status: "running", seconds: null }),
  ];
  const open = telemetryHeadline(renders, NOW, 200);
  assert.equal(open.count, 5);
  assert.equal(open.today, 4);
  assert.equal(open.week, 5);
  assert.equal(open.capped, false);
  assert.equal(open.weekPartial, false);
  assert.equal(open.running, 1);
  assert.equal(open.troubled, 1, "a stopped render is trouble");
  assert.equal(open.still.median, 60, "the typical still is the median of FINISHED stills only (30 and 90)");
  assert.equal(open.clip.median, 300);
  assert.equal(open.days.length, 7);
  assert.equal(open.days[6].renders, 4, "today is the last of the seven days");

  const full = telemetryHeadline(renders, NOW, 5);
  assert.equal(full.capped, true, "a full window means older renders exist beyond it");
  assert.equal(full.weekPartial, true, "the window starts inside the week, so the week's count is at least, not exactly");
});

test("rendered again counts a subject twice only as the same kind, and never a Lab Run (its own subject)", () => {
  const renders = [
    render({ id: "k1", shotId: "shot-a", stage: "keyframe" }),
    render({ id: "k2", shotId: "shot-a", stage: "keyframe" }),
    render({ id: "c1", shotId: "shot-b", stage: "keyframe" }),
    render({ id: "c2", shotId: "shot-b", stage: "clip", engine: "ltx-template-reference" }),
    render({ id: "lab-1", shotId: "lab-1", engine: "ltx" }),
  ];
  const h = telemetryHeadline(renders, NOW, 200);
  assert.deepEqual(h.rerendered, { shots: 1, of: 2 }, "shot-a's two stills count; shot-b's still and clip do not; the Lab Run is not a subject");
});

test("one slow outlier cannot flatten the scale: it sits at the top edge, marked, with its real time kept", () => {
  const values = [...Array.from({ length: 40 }, (_, i) => 150 + i * 5), 4300];
  const scale = durationScale(values);
  assert.ok(scale.max < 4300, `the scale stops above the rest (${scale.max})`);
  assert.ok(scale.max >= 345, "and still reaches every ordinary render");
  assert.equal(scale.ticks[0], 0);
  const model = renderTimeline(values.map((seconds, i) => render({ id: `r${i}`, engine: "ltx", seconds, at: iso(NOW - (i + 1) * HOUR) })), NOW);
  const clips = model.facets.find((facet) => facet.medium === "clip");
  const outlier = clips.points.find((point) => point.seconds === 4300);
  assert.equal(outlier.beyond, true);
  assert.equal(outlier.y, 1);
  assert.equal(clips.beyond, 1);
  assert.equal(durationScale([30, 40, 50, 60]).max, 60, "with no outlier the scale reaches the slowest render");
});

test("an engine keeps its colour whatever else is drawn, and an unnamed engine is Other, never a new hue", () => {
  const alone = renderTimeline([render({ id: "x", engine: "ltx" })], NOW);
  const crowd = renderTimeline([render({ id: "y", engine: "z-image" }), render({ id: "x", engine: "ltx" }), render({ id: "z", engine: "qwen-image-edit" })], NOW);
  const color = (model, id) => model.facets.flatMap((facet) => facet.points).find((point) => point.id === id).series.color;
  assert.equal(color(alone, "x"), color(crowd, "x"));
  assert.equal(engineSeries("qwen-image-edit").key, "other");
  assert.equal(engineSeries("wan-2").key, "other");
  assert.equal(crowd.series.find((series) => series.key === "other").engines.join(), "qwen-image-edit", "Other names what it holds");
});

test("a critic score bin opens the newest review in it, as the canvas did", () => {
  const recent = [{ score: 7.2, shotId: "old" }, { score: 3, shotId: "low" }, { score: 6.6, shotId: "new" }];
  assert.equal(newestReviewShot(recent, 6), "new", "7.2 and 6.6 both round to 7; the newer wins");
  assert.equal(newestReviewShot(recent, 2), "low");
  assert.equal(newestReviewShot(recent, 9), null);
});

test("case files read as a day-by-day timeline whatever order the priority queue sends them in", () => {
  const groups = dayGroups([
    { id: "critical-old", at: iso(NOW - 26 * HOUR) },
    { id: "today-late", at: iso(NOW - HOUR) },
    { id: "today-early", at: iso(NOW - 5 * HOUR) },
  ], NOW);
  assert.deepEqual(groups.map((group) => group.label), ["Today", "Yesterday"]);
  assert.deepEqual(groups[0].items.map((item) => item.id), ["today-late", "today-early"]);
  assert.deepEqual(clipFileWords("her-look_ltx_reference_00002_.mp4"), { name: "her look", take: 2 });
});

// ── The page itself ─────────────────────────────────────────────────────────

const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const kase = (over) => ({
  id: "attempt-a", kind: "keyframe", scope: "project", run: null, priority: "info", category: "baseline", title: "Case file · Shot A", summary: "No anomaly detected in the captured measurements.",
  projectId: "project-a", projectName: "Project A", shotId: "shot-a", shotLabel: "Shot A", stage: "keyframe", status: "succeeded", engine: "z-image", method: null,
  templateId: null, at: iso(NOW - HOUR), seconds: 12, queueSeconds: 0, dimensions: null, seed: null, qualityTier: null, evidence: ["No anomaly detected in the captured measurements."], recommendations: [], prompt: "A prompt",
  negativePrompt: null, context: {}, measurements: {}, workflow: { hash: null, templateId: null, nodeCount: 0, nodeTypes: {}, graph: null }, knobs: {}, artifacts: [],
  keyframeRef: null, clipRef: null, retakes: [], recommendationStates: {}, siblings: [], ...over,
});
const payload = (over = {}) => ({
  generatedAt: iso(NOW), schemaVersion: "1",
  recovery: { active: true, evidenceEpoch: "fixture-epoch", legacyJsonlImport: "quarantined", generatedRecommendations: "quarantined", recommendationActions: "quarantined", nextAttemptAnalysis: "confounded-observation-only", quarantinedRecommendationRecords: 0 },
  renders: [render({ id: "attempt-a", shotId: "shot-a", shotLabel: "Shot A" }), render({ id: "attempt-gone", shotId: "shot-gone", shotLabel: "Gone shot", at: iso(NOW - 2 * HOUR) })],
  gate: { total: 0, pass: 0, fail: 0, retakes: 0, savedByRetake: 0, recent: [] }, vlm: { scores: [], recent: [] }, clips: [],
  intelligence: { attempts: 2, succeeded: 2, failed: 0, stopped: 0, gpuSeconds: 120, wastedSeconds: 0, topFailures: [], byEngine: [], preferenceEvents: 0, recentPreferences: [] },
  forensics: { cases: [kase()], watchCount: 0, criticalCount: 0 },
  insights: { clusters: [], deadLetters: [], calibration: [], hotspots: [], drift: [], observedNextAttemptOutcomes: [] },
  ...over,
});

function installGlobal(t, name, value) {
  const old = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
}

async function telemetryPage(t, body) {
  installGlobal(t, "window", { location: { search: "", href: "http://cockpit.invalid/telemetry" }, history: { replaceState() {} } });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/telemetry/telemetry-dashboard"] });
  t.after(() => runtime.dispose());
  t.mock.method(globalThis, "setInterval", () => 1);
  t.mock.method(globalThis, "clearInterval", () => {});
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => { calls.push({ url, init }); return response(body); });
  const { TelemetryDashboard } = await runtime.load("@/components/telemetry/telemetry-dashboard");
  const draw = () => runtime.render(TelemetryDashboard, {});
  draw(); await runtime.flushEffects(); draw(); await runtime.flushEffects();
  return { draw, calls };
}

const caseHeading = (tree, title) => renderedNodes(tree, (n) => n.type === "h3" && renderedText(n) === title);

test("the evidence strip keeps the quarantine and a failed write in plain words, with the raw detail behind a disclosure", async (t) => {
  const page = await telemetryPage(t, payload({
    insights: { clusters: [], calibration: [], hotspots: [], drift: [], observedNextAttemptOutcomes: [],
      deadLetters: [{ site: "fixture-worker.clip-metrics", count: 2, lastError: "UNIQUE constraint failed: fixture", lastAt: iso(NOW - HOUR) }] },
  }));
  const tree = page.draw();
  const strip = renderedNodes(tree, (n) => n.type === "section" && n.props["aria-label"] === "What this evidence can be trusted for")[0];
  assert.ok(strip, "the strip is on the page");
  const words = renderedText(strip);
  assert.match(words, /Read-only/);
  assert.match(words, /paused/);
  assert.match(words, /evidence below may be incomplete/, "a failed write is never hidden");
  const disclosures = renderedNodes(strip, (n) => n.type === "details");
  assert.equal(disclosures.length, 2, "each state keeps its raw detail one click away");
  assert.match(renderedText(disclosures[0]), /fixture-epoch/);
  assert.match(renderedText(disclosures[0]), /recommendation actions\s+quarantined/);
  assert.match(renderedText(disclosures[1]), /UNIQUE constraint failed: fixture/);
  assert.ok(page.calls.every(({ init }) => !init?.method), "the page only reads");
});

test("the render table opens the exact case, and an attempt outside the case window is reported, never substituted", async (t) => {
  const page = await telemetryPage(t, payload());
  const tableButtons = () => renderedNodes(page.draw(), (n) => n.type === "button" && renderedText(n) === "Case file");
  assert.equal(tableButtons().length, 2, "one per render in the table view");
  assert.equal(caseHeading(page.draw(), "Shot A").length, 1, "the newest case opens by default");
  await clickRendered(tableButtons()[1]);
  assert.match(renderedText(page.draw()), /outside the current case window/, "the gone attempt says so");
  assert.equal(caseHeading(page.draw(), "Shot A").length, 1, "and no other case is put in its place");
});

test("a gate decision opens its Shot's case through the one resolver, and a missing Shot is said, not swapped", async (t) => {
  const page = await telemetryPage(t, payload({
    gate: { total: 2, pass: 1, fail: 1, retakes: 1, savedByRetake: 0, recent: [
      { id: "g1", verdict: "fail", score: 0.2, attempt: 0, reasons: ["too dark"], shotId: "shot-gone", at: iso(NOW - 2 * HOUR) },
      { id: "g2", verdict: "pass", score: 0.9, attempt: 1, reasons: [], shotId: "shot-a", at: iso(NOW - HOUR) },
    ] },
    intelligence: { attempts: 2, succeeded: 2, failed: 0, stopped: 0, gpuSeconds: 120, wastedSeconds: 0, topFailures: [{ reason: "too dark", count: 1 }], byEngine: [], preferenceEvents: 0, recentPreferences: [] },
  }));
  const decisions = () => renderedNodes(page.draw(), (n) => n.type === "button" && /Open the shot's case file/.test(n.props["aria-label"] ?? ""));
  assert.equal(decisions().length, 2);
  await clickRendered(decisions()[0]);
  assert.match(renderedText(page.draw()), /No case file for that shot/);
  await clickRendered(decisions()[1]);
  assert.equal(caseHeading(page.draw(), "Shot A").length, 1);
  assert.doesNotMatch(renderedText(page.draw()), /No case file for that shot/);
});

test("a section with nothing in it collapses into one honest line saying when it will appear", async (t) => {
  const page = await telemetryPage(t, payload());
  const tree = page.draw();
  assert.equal(renderedNodes(tree, (n) => n.props?.["aria-labelledby"] === "telemetry-quality").length, 0, "no empty quality-check boxes");
  assert.equal(renderedNodes(tree, (n) => n.props?.["aria-labelledby"] === "telemetry-motion").length, 0, "no empty motion chart");
  const text = renderedText(tree);
  assert.match(text, /Not measured yet/);
  assert.match(text, /QA gate outcomes\s+appear when the gate checks/);
  assert.match(text, /Critic scores\s+appear when the vision critic scores a still/);
  assert.match(text, /Clip motion\s+appears when a finished clip is measured/);
});
