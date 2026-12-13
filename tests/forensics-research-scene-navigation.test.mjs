import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_RESEARCH_NAVIGATION, RESEARCH_NAVIGATION_LIMITS, boundedResearchNavigation, validateResearchNavigation, researchCameraPose, researchCameraCenter, researchCameraFrustum, projectResearchPoint, ResearchRenderCoordinator } from "@/lib/forensics/research-scene-navigation";
import { canonicalForensicJson } from "@/lib/forensics/canonical";

const source = { width: 800, height: 800, K: [1000, 0, 400, 0, 1000, 400, 0, 0, 1], w2c: [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 4, 0, 0, 0, 1] };
const near = (actual, expected, tolerance = 1e-10) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < tolerance, `${actual} != ${expected}`));
const tick = () => new Promise(resolve => setTimeout(resolve, 5));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test("zero navigation preserves the supplied source pose and scales the original calibration", () => {
  const before = structuredClone(source), camera = researchCameraPose(source, DEFAULT_RESEARCH_NAVIGATION, 512, 512, [0, 0, 0]);
  assert.deepEqual(camera.w2c, source.w2c); assert.notEqual(camera.w2c, source.w2c);
  near(camera.K, [640, 0, 256, 0, 640, 256, 0, 0, 1]);
  near(researchCameraCenter(camera), [0, 0, 4]);
  near(projectResearchPoint([0, 0, 0], camera), [256, 256]);
  assert.deepEqual(source, before);
});

test("orbit, pan, dolly and roll move the actual requested camera while preserving a proper rotation", () => {
  const nav = { yaw: 0.7, pitch: 0.4, roll: -0.3, panX: 0.2, panY: -0.1, zoom: 1.5 };
  const moved = researchCameraPose(source, nav, 512, 512, [0, 0, 0]);
  assert.notDeepEqual(moved.w2c, source.w2c);
  const axes = [0, 1, 2].map(i => moved.w2c.slice(4 * i, 4 * i + 3));
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) assert.ok(Math.abs(dot(axes[i], axes[j]) - Number(i === j)) < 1e-12);
  const center = researchCameraCenter(moved);
  near([0, 1, 2].map(i => dot(axes[i], center) + moved.w2c[4 * i + 3]), [0, 0, 0]);
  const dolly = researchCameraPose(source, { ...DEFAULT_RESEARCH_NAVIGATION, zoom: 2 }, 512, 512, [0, 0, 0]);
  near(researchCameraCenter(dolly), [0, 0, 2]);
  const pan = researchCameraPose(source, { ...DEFAULT_RESEARCH_NAVIGATION, panX: 0.3, panY: 0.2 }, 512, 512, [0, 0, 0]);
  near(researchCameraCenter(pan), [0.3, 0.2, 4]);
  const symmetric = researchCameraPose(source, { ...DEFAULT_RESEARCH_NAVIGATION, yaw: 0.7 }, 512, 512, [0, 0, 0]);
  assert.doesNotThrow(() => canonicalForensicJson(symmetric));
  assert.ok(symmetric.w2c.every(value => !Object.is(value, -0)));
});

test("camera frustums agree with perspective calibration and points behind the camera remain unavailable", () => {
  const camera = researchCameraPose(source, DEFAULT_RESEARCH_NAVIGATION, 512, 512, [0, 0, 0]);
  const corners = researchCameraFrustum(camera, 0.2);
  near(projectResearchPoint(corners[0], camera), [0, 0]);
  near(projectResearchPoint(corners[2], camera), [512, 512]);
  assert.equal(projectResearchPoint([0, 0, 5], camera), null);
});

test("navigation rejects unknown fields, non-finite values, excess pan radius, rotation corruption and unsafe dimensions", () => {
  for (const bad of [{ ...DEFAULT_RESEARCH_NAVIGATION, file: "/tmp/model.pt" }, { ...DEFAULT_RESEARCH_NAVIGATION, yaw: NaN }, { ...DEFAULT_RESEARCH_NAVIGATION, yaw: -0 }, { ...DEFAULT_RESEARCH_NAVIGATION, zoom: 0 }, { ...DEFAULT_RESEARCH_NAVIGATION, panX: 1.5, panY: 1.5 }, { ...DEFAULT_RESEARCH_NAVIGATION, roll: 4 }]) assert.throws(() => validateResearchNavigation(bad));
  const clamped = boundedResearchNavigation({ yaw: 9, pitch: -9, roll: 9, panX: 9, panY: 9, zoom: 10 });
  assert.equal(clamped.yaw, RESEARCH_NAVIGATION_LIMITS.yaw); assert.equal(clamped.zoom, 2); assert.ok(Math.hypot(clamped.panX, clamped.panY) <= 1.5 + 1e-12);
  for (const width of [0, 63, 801, NaN, 100.5]) assert.throws(() => researchCameraPose(source, DEFAULT_RESEARCH_NAVIGATION, width, 512, [0, 0, 0]));
  const bad = structuredClone(source); bad.w2c[0] = -1;
  assert.throws(() => researchCameraPose(bad, DEFAULT_RESEARCH_NAVIGATION, 512, 512, [0, 0, 0]), /handedness/);
});

test("rapid navigation requests debounce to one admitted operation", async () => {
  const executed = [], published = [];
  const queue = new ResearchRenderCoordinator(async request => { executed.push(request); return request; }, (result, request) => published.push([result, request]), error => { throw error; }, 1);
  queue.request("a"); queue.request("b"); queue.request("c"); await tick();
  assert.deepEqual(executed, ["c"]); assert.deepEqual(published, [["c", "c"]]); queue.dispose();
});

test("one active render settles before the latest pending view starts and stale pixels are never published", async () => {
  const first = deferred(), second = deferred(), calls = [], published = [];
  let active = 0, peak = 0;
  const queue = new ResearchRenderCoordinator(async request => { calls.push(request); peak = Math.max(peak, ++active); try { return await (request === "first" ? first : second).promise; } finally { active--; } }, (result, request) => published.push([result, request]), error => { throw error; }, 1);
  queue.request("first"); await tick(); queue.request("discarded"); queue.request("latest"); await tick();
  assert.deepEqual(calls, ["first"]);
  first.resolve("old pixels"); await tick(); assert.deepEqual(calls, ["first", "latest"]); assert.deepEqual(published, []);
  second.resolve("current pixels"); await tick(); assert.equal(peak, 1); assert.deepEqual(published, [["current pixels", "latest"]]); queue.dispose();
});

test("a failed admission stops queued successors instead of rescuing or retrying automatically", async () => {
  const first = deferred(), calls = [], failures = [], published = [];
  const queue = new ResearchRenderCoordinator(async request => { calls.push(request); return first.promise; }, result => published.push(result), error => failures.push(error.message), 1);
  queue.request("first"); await tick(); queue.request("pending"); await tick(); first.reject(new Error("guardian refusal")); await tick();
  assert.deepEqual(calls, ["first"]); assert.deepEqual(failures, ["guardian refusal"]); assert.deepEqual(published, []); queue.dispose();
});

test("closing a viewer invalidates delayed requests and late render results", async () => {
  const first = deferred(), calls = [], published = [];
  const queue = new ResearchRenderCoordinator(async request => { calls.push(request); return first.promise; }, result => published.push(result), error => { throw error; }, 1);
  queue.request("first"); await tick(); queue.request("pending"); queue.dispose(); first.resolve("late pixels"); await tick();
  assert.deepEqual(calls, ["first"]); assert.deepEqual(published, []); assert.throws(() => queue.request("closed"), /closed/);
});
