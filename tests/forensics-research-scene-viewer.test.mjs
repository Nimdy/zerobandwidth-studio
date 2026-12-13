import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { RESEARCH_NAVIGATION_LIMITS } from "@/lib/forensics/research-scene-navigation";

const endpoint = "/api/forensics/research-scenes/lego-30k";
const hash = letter => letter.repeat(64);
const asset = (camera, kind, letter) => ({ url: `${endpoint}/assets/${encodeURIComponent(camera)}/${kind}`, sha256: hash(letter), byteLength: 100, role: kind === "original" ? "SYNTHETIC_SOURCE" : "SYNTHESIZED_VIEW" });
function fixture(enabled = false) {
  const cameras = ["train", "test"].map((split, index) => ({ id: `${split}:r_0`, split, label: "r_0", width: 800, height: 800, K: [1000, 0, 400, 0, 1000, 400, 0, 0, 1], w2c: [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 4, 0, 0, 0, 1], metadataSha256: hash("a"), source: asset(`${split}:r_0`, "original", index ? "b" : "c"), retained: Object.fromEntries(["prediction", "residual", "depth", "alpha"].map(kind => [kind, asset(`${split}:r_0`, kind, "d")])) }));
  return { schema: "forensic-research-scene/v1", id: "lego-30k", label: "LEGO research fixture", sourceRole: "SYNTHETIC_SOURCE", modelRole: "RESEARCH_RECONSTRUCTION", qualification: "UNQUALIFIED", uncertainty: "UNKNOWN", checkpoint: { sha256: "ab2111eb526715f773ef5b4927c3a34751e86eb2520a083b0a1544b82d5a9e30", count: 286285, shDegree: 3, step: 30000, byteLength: 67567109 }, configuration: { sha256: hash("e"), value: {} }, cameras, navigation: { enabled, reason: enabled ? null : "Disabled pending controlled deployment.", center: [0, 0, 0], limits: { ...RESEARCH_NAVIGATION_LIMITS, width: 512, height: 512, debounceMs: 400 } }, renderer: { id: "retained-gsplat", sourceSha256: hash("f"), gsplatVersion: "1.6.0", shDegree: 3 }, provenance: { archive: "verified fixture", bindingSha256: hash("a"), cameraConvention: "OpenCV w2c; Blender Y/Z flip", imageTreatment: "White RGBA composite", producerFiles: {}, historicalApplicationReceipt: null, heldOutExcludedFromTraining: true, heldOutPolicy: "Report only after final checkpoint." }, evaluation: { sha256: hash("a"), iteration: 30000, train: {}, validation: {}, test: {} }, limitations: ["Synthetic source; no physical geometry qualification."] };
}
async function viewer(scene = fixture(), mountEffects = false) {
  const runtime = await componentRuntime({ mountEffects, clientModules: ["@/components/rnd/forensics/research-reference-viewer"] });
  const { GovernedResearchReferenceViewer } = await runtime.load("@/components/rnd/forensics/research-reference-viewer");
  return { runtime, scene, render: () => runtime.render(GovernedResearchReferenceViewer, { scene }) };
}

test("disabled research viewer exposes historical comparisons without disguising them as live Gaussian navigation", async () => {
  const oldFetch = globalThis.fetch, calls = []; globalThis.fetch = async (...args) => { calls.push(args); throw new Error("Unexpected request"); };
  const v = await viewer();
  try {
    const tree = v.render(), text = renderedText(tree);
    assert.equal(renderedButton(tree, "Render navigation view").props.disabled, true);
    assert.match(text, /No new Gaussian navigation view has been rendered/);
    assert.match(text, /SYNTHETIC_SOURCE/); assert.match(text, /RESEARCH_RECONSTRUCTION/); assert.match(text, /UNQUALIFIED/); assert.match(text, /uncertainty UNKNOWN/);
    const viewport = renderedNodes(tree, node => node.props["aria-label"] === "Interactive Gaussian radiance viewport")[0];
    assert.equal(renderedNodes(viewport, node => node.type === "img").length, 0);
    assert.equal(renderedNodes(viewport, node => node.props["aria-label"] === "Source-camera positions and frustums").length, 1);
    assert.ok(renderedNodes(tree, node => node.type === "img").some(node => node.props.src === v.scene.cameras[0].retained.prediction.url));
    const original = renderedNodes(tree, node => node.type === "img" && node.props.src === v.scene.cameras[0].source.url)[0];
    assert.equal(original.props.style.background, "#fff");
    assert.match(text, /Original RGBA bytes displayed over white/);
    assert.deepEqual(calls, []);
  } finally { v.runtime.dispose(); globalThis.fetch = oldFetch; }
});

test("source-camera selection binds the corresponding original, retained prediction and diagnostics", async () => {
  const v = await viewer();
  try {
    let tree = v.render(); await clickRendered(renderedButton(tree, "TEST r_0")); tree = v.render();
    const urls = renderedNodes(tree, node => node.type === "img").map(node => node.props.src), camera = v.scene.cameras[1];
    assert.ok(urls.includes(camera.source.url));
    for (const kind of ["prediction", "residual", "depth", "alpha"]) assert.ok(urls.includes(camera.retained[kind].url));
    assert.ok(!urls.includes(v.scene.cameras[0].source.url));
    const text = renderedText(tree);
    assert.match(text, /Per-image normalized residual/); assert.match(text, /Percentile-scaled/); assert.match(text, /not measured physical first-hit depth/); assert.match(text, /Clipped alpha/); assert.match(text, /Historical application receipt: none recorded/);
  } finally { v.runtime.dispose(); }
});

test("untrusted artifact URLs are not placed in research image elements", async () => {
  const scene = fixture(); scene.cameras[0].source.url = "https://untrusted.example/original.png";
  const v = await viewer(scene);
  try { assert.ok(renderedNodes(v.render(), node => node.type === "img").every(node => node.props.src.startsWith(`${endpoint}/`))); }
  finally { v.runtime.dispose(); }
});

test("late polling from a manually settled old view cannot clear cancellation ownership of its successor", async () => {
  const scene = fixture(true); scene.navigation.limits.debounceMs = 1;
  const v = await viewer(scene, true), oldFetch = globalThis.fetch, posted = [], deleted = [];
  let oldGetCount = 0, resolveOldPoll;
  const oldPoll = new Promise(resolve => { resolveOldPoll = resolve; });
  const response = (job, status) => Response.json({ jobId: job.requestId, requestId: job.requestId, status });
  const waitFor = async condition => { for (let i = 0; i < 200 && !condition(); i++) await new Promise(resolve => setTimeout(resolve, 10)); assert.ok(condition(), "expected render lifecycle state"); };
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === "POST") { const job = JSON.parse(options.body); posted.push(job); return response(job, "pending"); }
    const id = new URL(url, "http://fixture").pathname.split("/").at(-1), job = posted.find(item => item.requestId === id);
    assert.ok(job, "poll and cancel retain their admitted job identity");
    if (options.method === "DELETE") { deleted.push(id); return response(job, "pending"); }
    if (job === posted[0] && ++oldGetCount === 1) return oldPoll;
    return response(job, "cancelled");
  };
  try {
    let tree = v.render(); await v.runtime.flushEffects();
    await clickRendered(renderedButton(tree, "Render navigation view")); v.render(); await v.runtime.flushEffects();
    await waitFor(() => oldGetCount === 1);
    tree = v.render(); await clickRendered(renderedButton(tree, "Stop navigation")); v.render(); await v.runtime.flushEffects();
    tree = v.render(); await clickRendered(renderedButton(tree, "Check render settlement")); tree = v.render();
    await clickRendered(renderedButton(tree, "Render navigation view")); v.render(); await v.runtime.flushEffects();
    await waitFor(() => posted.length === 2);
    resolveOldPoll(response(posted[0], "cancelled")); await new Promise(resolve => setTimeout(resolve, 10));
    tree = v.render(); await clickRendered(renderedButton(tree, "Stop navigation")); v.render(); await v.runtime.flushEffects();
    assert.ok(deleted.includes(posted[1].requestId), "the old polling promise must not erase the new job's cancellation handle");
    await waitFor(() => renderedNodes(v.render(), node => node.type === "button" && renderedText(node).trim() === "Render navigation view" && !node.props.disabled).length === 1);
  } finally { resolveOldPoll(response(posted[0] ?? { requestId: "unused" }, "cancelled")); v.runtime.dispose(); globalThis.fetch = oldFetch; }
});
