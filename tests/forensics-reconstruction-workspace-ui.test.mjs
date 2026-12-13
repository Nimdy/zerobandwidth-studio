import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { INITIALIZATION, NOT_REGISTERED, REJECTED, reconstruction, trainedSplat } from "./fixtures/scene-source-reconstruction.mjs";

const { GET: sourceGET } = await import("../app/api/forensics/cases/[id]/reconstructions/[receiptId]/route.ts");
const { GET: viewsGET, POST: viewsPOST } = await import("../app/api/forensics/cases/[id]/reconstructions/[receiptId]/views/route.ts");

const ROOT = "@/components/rnd/forensics/scene-workspace";
const MODULES = [`${ROOT}/forensic-scene-workspace`, `${ROOT}/reconstruction-workspace`, `${ROOT}/source-identity`];
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const viewport = tree => renderedNodes(tree, n => n.type === "opaque-component" && n.props.component === `${ROOT}/reconstruction-viewport:ReconstructionViewport`)[0];
const r = await reconstruction("Harbour wall");

/** The workspace mounted on the real routes: every fetch is answered by the route handler it names, as the browser's would be. */
async function workspace(t, source = { kind: "case-reconstruction", caseId: r.case.id, receiptId: r.receipt.id }) {
  const calls = [], oldWindow = globalThis.window, oldFetch = globalThis.fetch; let pending = 0;
  globalThis.window = { innerWidth: 1920, addEventListener() {}, removeEventListener() {}, location: { pathname: `/rnd/forensics/scene/case/${r.case.id}/${r.receipt.id}` }, history: { state: null, replaceState() {} } };
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET", request = new Request(`http://127.0.0.1:3000${url}`, init), match = /^\/api\/forensics\/cases\/([^/]+)\/reconstructions\/([^/]+)(\/views)?$/.exec(String(url));
    calls.push({ url: String(url), method, body: init.body ? JSON.parse(init.body) : undefined });
    if (!match) return Response.json({ error: "not stubbed" }, { status: 599 });
    const params = { params: Promise.resolve({ id: match[1], receiptId: match[2] }) };
    pending++;
    try { return await (match[3] ? (method === "POST" ? viewsPOST(request, params) : viewsGET(request, params)) : sourceGET(request, params)); }
    finally { setTimeout(() => { pending--; }, 5); }
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: MODULES }), module = await runtime.load(MODULES[0]);
  const props = { source, initialCamera: null };
  // Render, commit effects and let the routes answer, until no request is in flight and the stage is mounted.
  const render = async () => {
    let tree;
    for (let i = 0; i < 200; i++) {
      runtime.render(module.ForensicSceneWorkspace, props); await runtime.flushEffects(); await new Promise(resolve => setTimeout(resolve, 10));
      tree = runtime.render(module.ForensicSceneWorkspace, props);
      if (!pending && i > 1 && (source.kind !== "case-reconstruction" || viewport(tree))) break;
    }
    return tree;
  };
  t.after(() => { runtime.dispose(); globalThis.fetch = oldFetch; if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  let tree = await render();
  return { calls, tree: () => tree, render: async () => (tree = await render()) };
}

test("opening a case reconstruction reads its source and saved views only, and shows every photograph with its standing", async t => {
  const w = await workspace(t), tree = w.tree(), all = text(tree);
  assert.deepEqual(w.calls.map(c => [c.method, c.url]), [["GET", `/api/forensics/cases/${r.case.id}/reconstructions/${r.receipt.id}`], ["GET", `/api/forensics/cases/${r.case.id}/reconstructions/${r.receipt.id}/views`]]);
  assert.match(all, /Case reconstruction · Harbour wall/);
  assert.match(all, /Photographs observed/); assert.match(all, /Geometry estimated · relative scale/); assert.match(all, /Unsupported areas unknown/);
  assert.match(all, new RegExp(`receipt ${r.receipt.id.slice(0, 8)}`), "the source identity names its receipt");
  const v = viewport(tree);
  assert.ok(v, "the reconstruction viewport is mounted");
  assert.deepEqual([...v.props.models], [true, true], "both models are their own layers, both on");
  assert.deepEqual({ ...v.props.layers }, { splat: false, photos: true, cameras: true, points: true, weakPoints: true, guard: true }, "nothing was trained from this reconstruction, so its splat layer is off");
  assert.equal(v.props.overlay, null);
  // No splat: the view opens on Fit, as before, and there is no starting viewpoint to return to.
  assert.equal(v.props.opening, null);
  v.props.onStatus({ phase: "ready", message: "Reconstruction ready", backend: "WebGL · graphics device" });
  const ready = await w.render();
  assert.equal(renderedNodes(ready, n => n.type === "button" && n.props["data-opening-view"] !== undefined).length, 0);
  assert.ok(renderedButton(ready, "Fit"), "Fit is offered");
  // Photos tab: five with cameras (one flagged), two outside every model with their reasons.
  assert.match(all, /5 of 7 photographs have a recovered camera · 2 outside every model/);
  assert.equal(renderedNodes(tree, n => n.type === "button" && n.props["data-guard"] === true).length, 2, "the flagged photograph is marked in the grid and the filmstrip");
  const outside = renderedNodes(tree, n => n.type === "li" && typeof n.props["data-outcome"] === "string");
  assert.deepEqual(outside.map(n => n.props["data-outcome"]), ["not-registered", "rejected"]);
  assert.ok(text(outside[0]).includes(NOT_REGISTERED)); assert.ok(text(outside[1]).includes(REJECTED));
  // The guard reads in words with the recorded thresholds; the policy key names never reach the artist.
  const rule = renderedNodes(tree, n => n.type === "p" && n.props["data-guard-rule"] === "worded");
  assert.equal(rule.length, 1, "the summary states the guard rule");
  assert.ok(text(rule[0]).includes("at least 30 3D points") && text(rule[0]).includes("within 60 degrees"), text(rule[0]));
  assert.doesNotMatch(all, /guardMinSharedPoints|guardMaxViewAngleDegrees/);
});

test("the layers tab keeps observed, estimated, weakly supported, unknown and hypothetical apart, and each model toggles alone", async t => {
  const w = await workspace(t);
  await clickRendered(renderedNodes(w.tree(), n => n.type === "button" && n.props.role === "tab" && text(n) === "Layers")[0]);
  let tree = await w.render();
  const rows = renderedNodes(tree, n => n.type === "li" && typeof n.props["data-layer"] === "string");
  assert.deepEqual(rows.map(n => [n.props["data-layer"], n.props["data-tier"]]), [["splat", "appearance"], ["photos", "observed"], ["cameras", "reconstructed"], ["points", "reconstructed"], ["weakPoints", "inferred"], ["guard", "inferred"]]);
  assert.match(text(rows[4]), /^Inferred · weakly supported points/);
  const ladder = renderedNodes(tree, n => n.type === "li" && n.props["data-tier"] === "hypothetical")[0];
  assert.match(text(ladder), /Hypothetical none None\. Nothing speculative/);
  assert.match(text(renderedNodes(tree, n => n.type === "li" && n.props["data-tier"] === "unknown" && !n.props["data-layer"])[0]), /Every area without photographic support/);
  // Each model shows the initialization thresholds that started it: the recorded step and both numbers.
  const inits = [0, 1].map(i => renderedNodes(renderedNodes(tree, n => n.type === "li" && n.props["data-model"] === i)[0], n => n.type === "p" && n.props["data-init-step"] !== undefined)[0]);
  assert.deepEqual(inits.map(p => p.props["data-init-step"]), INITIALIZATION.map(x => x.relaxationStep));
  inits.forEach((p, i) => { const s = text(p); assert.ok(s.includes(`${INITIALIZATION[i].initMinNumInliers} inliers`) && new RegExp(`\\b${INITIALIZATION[i].initMinTriAngleDegrees}\\s*°`).test(s), s); });
  const model1 = renderedNodes(tree, n => n.type === "li" && n.props["data-model"] === 1)[0], toggle = renderedNodes(model1, n => n.type === "input")[0];
  toggle.props.onChange({ target: { checked: false } });
  tree = await w.render();
  assert.deepEqual([...viewport(tree).props.models], [true, false], "model 1 is hidden on its own; model 0 is untouched");
});

test("a bound splat is its own layer and standing, on by default under the cameras and points, with its receipt and bytes named", async t => {
  const s = await reconstruction("Splat harbour"), trained = await trainedSplat(s, { count: 12 });
  const w = await workspace(t, { kind: "case-reconstruction", caseId: s.case.id, receiptId: s.receipt.id });
  let tree = w.tree();
  assert.ok(w.calls.every(c => c.method === "GET" && !c.url.includes("/splat")), "the page itself writes nothing and fetches no splat; the viewport streams it");
  const v = viewport(tree);
  assert.equal(v.props.layers.splat, true); assert.equal(v.props.layers.points, true); assert.equal(v.props.layers.cameras, true);
  assert.equal(v.props.layers.photos, false, "over a splat the photo quads start off (the switch stays); without one they start on");
  assert.equal(v.props.source.splat.receiptId, trained.receipt.id);
  assert.equal(typeof v.props.onSplatStatus, "function");
  // It opens inside the scene on photograph 1's camera (every camera sees all four points; the earliest wins), its recorded
  // pose and intrinsics, orbiting the points' median depth in front of it, with no photograph laid over it.
  const camera0 = v.props.source.models[0].cameras[0];
  assert.equal(v.props.opening.camera, camera0); assert.equal(camera0.frameId, s.frames[0].id);
  assert.ok(Math.abs(v.props.opening.pivotDepth - 4.05) < 1e-9); v.props.opening.pivot.forEach((p, i) => assert.ok(Math.abs(p - [0, 0, .05][i]) < 1e-9));
  assert.equal(v.props.overlay, null);
  v.props.onStatus({ phase: "ready", message: "Reconstruction ready", backend: "WebGL · graphics device" }); tree = await w.render();
  const start = renderedNodes(tree, n => n.type === "button" && n.props["data-opening-view"] === s.frames[0].id)[0];
  assert.ok(start, "a reset back to the starting viewpoint is offered"); assert.match(text(start), /^Start view$/); assert.match(start.props.title, /photograph 1's camera, without the photograph/);
  assert.ok(renderedButton(tree, "Fit"), "Fit still frames everything");
  await clickRendered(start); tree = await w.render();
  assert.equal(viewport(tree).props.overlay, null, "returning to the start lays no photograph over the view");
  const chip = renderedNodes(tree, n => n.type === "li" && n.props["data-tone"] === "appearance")[0];
  assert.ok(chip, "the top bar carries the splat's own standing chip");
  assert.match(text(chip), /Splat · appearance/); assert.match(chip.props.title, /appearance at estimated poses, not a measurement/);
  const summary = renderedNodes(tree, n => n.type === "section" && n.props["data-splat"] === "bound")[0];
  assert.ok(summary, "the summary names the bound splat");
  assert.match(text(summary), /Appearance at estimated poses, not a measurement ?\. Fitted to the training photographs/);
  assert.ok(text(summary).includes(trained.receipt.id) && text(summary).includes(trained.plyArtifact.sha256) && text(summary).includes("12 · SH degree 3"));
  await clickRendered(renderedNodes(tree, n => n.type === "button" && n.props.role === "tab" && text(n) === "Layers")[0]);
  tree = await w.render();
  const row = renderedNodes(tree, n => n.type === "li" && n.props["data-layer"] === "splat")[0];
  assert.equal(row.props["data-tier"], "appearance"); assert.equal(row.props["data-available"], true);
  assert.match(text(row), /^Gaussian splat 12 Gaussians fitted/);
  const ladder = renderedNodes(tree, n => n.type === "li" && n.props["data-tier"] === "appearance" && !n.props["data-layer"])[0];
  assert.match(text(ladder), /^Appearance 1 Gaussian splat · 12 Gaussians/);
  // Switching the splat off leaves the cameras and points on.
  renderedNodes(row, n => n.type === "input")[0].props.onChange({ target: { checked: false } });
  tree = await w.render();
  assert.deepEqual([viewport(tree).props.layers.splat, viewport(tree).props.layers.cameras, viewport(tree).props.layers.points], [false, true, true]);
});

test("look through a photograph's camera overlays that photograph with an opacity slider, and saving the camera writes one view", async t => {
  const w = await workspace(t);
  await clickRendered(renderedNodes(w.tree(), n => n.type === "button" && n.props["aria-current"] !== undefined && renderedNodes(n, x => x.type === "img" && x.props.alt === "Photograph 2").length && !n.props.title)[0]);
  let tree = await w.render();
  await clickRendered(renderedButton(tree, "Look through this camera"));
  tree = await w.render();
  const photo = r.frames[1].sourceIdentity.displayArtifactId;
  assert.deepEqual(viewport(tree).props.overlay, { url: `/api/forensics/artifacts/${photo}?caseId=${r.case.id}&display=png`, opacity: .6 });
  assert.equal(viewport(tree).props.selectedFrameId, r.frames[1].id);
  viewport(tree).props.onAligned(true); tree = await w.render();
  assert.match(text(tree), /Looking through/);
  const slider = renderedNodes(tree, n => n.type === "input" && n.props.type === "range")[0];
  slider.props.onChange({ target: { value: "25" } }); tree = await w.render();
  assert.equal(viewport(tree).props.overlay.opacity, .25);
  const name = renderedNodes(tree, n => n.type === "input" && n.props.placeholder === "Name this view")[0];
  name.props.onChange({ target: { value: "Quay from photo 2" } }); tree = await w.render();
  await clickRendered(renderedButton(tree, "Save this camera as a view"));
  tree = await w.render();
  const writes = w.calls.filter(c => c.method !== "GET");
  assert.deepEqual(writes.map(c => c.body), [{ name: "Quay from photo 2", origin: "recovered-camera", modelIndex: 0, frameId: r.frames[1].id }]);
  assert.match(text(tree), /Quay from photo 2/);
  assert.match(text(tree), /Recovered camera/);
});
