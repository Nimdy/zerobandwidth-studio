import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, renderedButton, clickRendered } from "./component-runtime.mjs";
import { syntheticLegoScene } from "./fixtures/research-scene-lego.mjs";
import { absent, ready, recoveryList, SYN1_ID, SYN1B_ID, syntheticArcRecoveryView, syntheticRecoveryView } from "./fixtures/camera-recovery-view.mjs";

const ROOT = "@/components/rnd/forensics/scene-workspace";
const MODULES = [`${ROOT}/forensic-scene-workspace`, `${ROOT}/scene-side-panel`, `${ROOT}/scene-inspector`, `${ROOT}/scene-modes`];
const text = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const viewports = tree => renderedNodes(tree, n => n.type === "opaque-component" && n.props.component === "@/components/rnd/forensics/research-gaussian-viewport:ResearchGaussianViewport");
const tab = (tree, label) => renderedNodes(tree, n => n.type === "button" && n.props.role === "tab" && text(n) === label)[0];

const SCENE_READ = { url: "/api/forensics/research-scenes/lego-30k", method: "GET" }, RECOVERY_READ = { url: "/api/forensics/research-scenes/lego-30k/camera-recovery", method: "GET" };
const NO_RECOVERY = recoveryList(absent(SYN1_ID, "SYN-1"), absent(SYN1B_ID, "SYN-1b"));

async function workspace(t, { scene = syntheticLegoScene(), recovery = NO_RECOVERY, props = {} } = {}) {
  const calls = [], urls = [], listeners = new Set(), oldWindow = globalThis.window, oldFetch = globalThis.fetch;
  globalThis.window = { innerWidth: 1920, addEventListener(type, fn) { if (type === "keydown") listeners.add(fn); }, removeEventListener(type, fn) { if (type === "keydown") listeners.delete(fn); },
    location: { pathname: "/rnd/forensics/scene/lego-30k" }, history: { state: null, replaceState(_s, _t, url) { urls.push(url); } } };
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), method: init.method ?? "GET" }); return Response.json(String(url) === RECOVERY_READ.url ? recovery : scene); };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: MODULES }), module = await runtime.load(MODULES[0]);
  const all = { initialMode: null, initialCamera: null, ...props };
  const flush = async () => { runtime.render(module.ForensicSceneWorkspace, all); await runtime.flushEffects(); return runtime.render(module.ForensicSceneWorkspace, all); };
  t.after(() => { runtime.dispose(); globalThis.fetch = oldFetch; if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
  let tree = await flush(); tree = await flush();
  // A key pressed with focus wherever the browser left it (here <body>), as the window delivers it.
  const press = (key, { tagName = "BODY", defaultPrevented = false } = {}) => {
    const event = { key, target: { tagName, isContentEditable: false }, defaultPrevented, metaKey: false, ctrlKey: false, altKey: false, preventDefault() { event.defaultPrevented = true; } };
    for (const fn of [...listeners]) fn(event); return event;
  };
  return { runtime, calls, urls, flush, press, tree: () => tree, render: async () => (tree = await flush()) };
}

test("opening the workspace reads the retained scene and the SYN-1 record once each and nothing else: no render job, no write, no case request", async t => {
  const w = await workspace(t);
  assert.deepEqual(w.calls, [SCENE_READ, RECOVERY_READ]);
  const tree = w.tree();
  assert.equal(viewports(tree).length, 1);
  assert.match(text(tree), /Experimental \/ unqualified/i); assert.match(text(tree), /Uncertainty UNKNOWN/); assert.match(text(tree), /not an evidence receipt/i);
  assert.deepEqual(["Scene", "Cameras", "Compare", "Hypothesis lab"].map(label => tab(tree, label)?.props["aria-selected"]), [true, false, false, false]);
  const layers = viewports(tree)[0].props.layers;
  assert.deepEqual({ ...layers }, { reconstruction: true, positions: false, frustums: false, path: false, photo: false, selectedFrustum: false, recovered: false, residuals: false, sparse: false }, "a clean reconstructed view by default");
  assert.match(text(tree), /Recorded annotations/); assert.match(text(tree), /No annotation is recorded for this scene/);
  assert.match(text(tree), /No independently measured ground truth is recorded/);
  const disabled = renderedNodes(tree, n => n.type === "input" && n.props.role === "switch" && n.props.disabled === true).length;
  assert.equal(disabled, 6, "annotations, ground truth, the unselected photograph and the three SYN-1 layers (no record here) cannot be switched on");
});

test("an absent SYN-1 record is stated where it would appear, its layers stay off with the reason, and the retained scene is unaffected", async t => {
  const w = await workspace(t); w.press("i"); const tree = await w.render();
  assert.equal(viewports(tree).length, 1); assert.equal(viewports(tree)[0].props.recovery, null);
  assert.match(text(tree), /Image-only recovery · SYN-1b .*The SYN-1b run archive is not present on this host/);
  assert.match(text(tree), /Image-only camera recovery The SYN-1b run archive is not present on this host/, "the scene summary says so too");
  for (const label of ["Image-only recovered cameras", "Recovery residuals", "F4 sparse points"]) {
    const row = renderedNodes(tree, n => n.type === "li" && n.props["data-available"] === false && text(n).startsWith(label))[0];
    assert.ok(row, label); assert.match(text(row), /Unavailable\. The SYN-1b run archive is not present/);
  }
  assert.equal(renderedNodes(tree, n => n.type === "button" && text(n) === "Show on the scene").length, 0, "nothing offers to draw what is not there");
});

test("a refused SYN-1 record (wrong contract) is reported as unavailable, never drawn", async t => {
  const view = syntheticRecoveryView(); view.standing.reconstruction = "GENERATOR_CAMERAS";
  const w = await workspace(t, { recovery: recoveryList(ready(view)) }); const tree = w.tree();
  assert.equal(viewports(tree)[0].props.recovery, null);
  assert.match(text(tree), /Camera recovery record differs from the SYN-1 contract/);
});

test("SYN-1 draws F4's image-only cameras beside the oracle, filters to the supplied photographs, and keeps F4's estimate apart from the oracle", async t => {
  const w = await workspace(t, { recovery: recoveryList(ready(syntheticRecoveryView())) });
  let tree = w.tree();
  assert.match(text(tree), /2 of 3 supplied photographs registered · centre error 0\.1% of the camera radius \(fit to 3 ?\)/);
  assert.equal(viewports(tree)[0].props.layers.recovered, false, "drawn only on request");
  await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n) === "Show on the scene")[0]); tree = await w.render();
  const view = viewports(tree)[0].props;
  assert.deepEqual([view.layers.recovered, view.layers.residuals, view.layers.sparse], [true, true, true]);
  assert.deepEqual(view.recovery.cameras.map(c => [c.cameraId, c.aligned !== null]), [["train:r_1", true], ["train:r_2", true], ["train:r_3", false]]);
  assert.deepEqual(view.recovery.points, [0, 0, 0, .1, .2, .3]);

  // The estimated arm recovered too few to align: its layers go off with the reason, and nothing stands in for it.
  await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n) === "Estimated focal")[0]); tree = await w.render();
  assert.equal(viewports(tree)[0].props.recovery, null); assert.equal(viewports(tree)[0].props.layers.recovered, false);
  assert.match(text(tree), /F4 recovered 2 of 3 cameras: too few to place them in scene coordinates/);
  await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n) === "F4 default")[0]); tree = await w.render();

  await clickRendered(tab(tree, "Cameras")); tree = await w.render();
  const chip = renderedNodes(tree, n => n.type === "button" && n.props["data-split"] === "syn1")[0];
  assert.match(text(chip), /SYN-1 3 supplied · 2 recovered/);
  await clickRendered(chip); tree = await w.render();
  const rows = renderedNodes(tree, n => n.type === "button" && typeof n.props["data-camera"] === "string");
  assert.deepEqual(rows.map(r => r.props["data-camera"]), ["train:r_1", "train:r_2", "train:r_3"]);
  assert.deepEqual(rows.map(r => renderedNodes(r, m => m.type === "span" && m.props["data-tone"]).map(m => text(m))[0]), ["recovered", "recovered", "not registered"]);

  await clickRendered(rows[0]); tree = await w.render();
  assert.match(text(tree), /Supplied calibration ?\. The camera pose came with the synthetic dataset/, "the supplied pose keeps its own standing");
  assert.match(text(tree), /Image-only recovery · SYN-1 · F4 default policy \(assumed intrinsics\) Recovered by F4 from pixels alone/);
  assert.match(text(tree), /Focal, F4 \/ generator 960 \/ 1111 px/);
  assert.match(text(tree), /F4 matched this photograph with r_2 \(236\)/);
  assert.match(text(tree), /Estimate: F4 scene-geometry receipt 5b925609 ?…, from the photographs alone/);
  assert.match(text(tree), /Oracle: the generator camera, opened only after every run had finished/);
  await clickRendered(rows[2]); tree = await w.render();
  assert.match(text(tree), /Supplied, not registered ?\. F4 recovered no pose: No reference pose registered/);
  assert.match(text(tree), /F4 matched this photograph with no other supplied photograph at 15 or more geometric inliers/);
  assert.deepEqual(w.calls, [SCENE_READ, RECOVERY_READ], "inspecting SYN-1 makes no further request");
});

test("the scene summary reports SYN-1 with its limits: what F4 was given, the repeat, reference-only bounds and a labelled post-hoc diagnostic", async t => {
  const w = await workspace(t, { recovery: recoveryList(ready(syntheticRecoveryView())) }); w.press("i"); const tree = await w.render();
  const summary = text(renderedNodes(tree, n => n.type === "section" && n.props["aria-label"] === "Image-only camera recovery" && /F4 was given/.test(text(n)))[0]);
  assert.match(summary, /F4 was given 3 TRAIN photographs and nothing else: no camera pose, no focal length, no checkpoint/);
  assert.match(summary, /Relative pose not evaluable/); assert.match(summary, /reference only, not a pass mark/);
  assert.match(summary, /Repeat: the default arm run twice produced byte-identical geometry/);
  assert.match(summary, /Why so few registered · post-hoc POST-HOC diagnostic; not a preregistered metric/);
});

test("a scene record that differs from the retained binding is refused and never drawn", async t => {
  const scene = syntheticLegoScene(); scene.cameras.length = 399;
  const w = await workspace(t, { scene });
  assert.equal(viewports(w.tree()).length, 0);
  assert.match(text(w.tree()), /Research scene identity differs from the retained LEGO 30K binding/);
});

test("camera mode shows the selected camera's photograph, standing and an evidence chain that records no observation, finding or report", async t => {
  const w = await workspace(t);
  await clickRendered(tab(w.tree(), "Cameras")); let tree = await w.render();
  assert.equal(tab(tree, "Cameras").props["aria-selected"], true);
  assert.equal(viewports(tree)[0].props.layers.positions, true, "cameras are the subject of this mode");
  assert.equal(viewports(tree)[0].props.layers.selectedFrustum, true);
  assert.match(text(tree), /TRAIN r_2/); assert.match(text(tree), /Contributed to the reconstruction/); assert.match(text(tree), /Supplied calibration/);
  const chain = renderedNodes(tree, n => n.type === "ol" && renderedNodes(n, m => m.type === "li" && m.props["data-status"]).length === 7)[0];
  assert.ok(chain, "a seven-step evidence chain is rendered");
  assert.deepEqual(renderedNodes(chain, m => m.type === "li" && m.props["data-status"]).map(m => m.props["data-status"]), ["recorded", "recorded", "recorded", "recorded", "none", "none", "none"]);
  await clickRendered(renderedNodes(tree, n => n.type === "button" && n.props["data-camera"] === "test:r_150")[0]); tree = await w.render();
  assert.match(text(tree), /Withheld from the reconstruction/);
  assert.match(text(tree), /UNKNOWN No per-camera measurement was retained|historical, iteration/i);
  assert.equal(viewports(tree)[0].props.cameraId, "test:r_150", "selecting a camera moves the view to it");
  assert.match(w.urls.at(-1), /mode=cameras&camera=test%3Ar_150/);
  assert.deepEqual(w.calls, [SCENE_READ, RECOVERY_READ], "camera inspection performs no request of its own");
});

test("compare mode keeps the one recorded state live and says the second state is unavailable, with every control disabled and a reason", async t => {
  const w = await workspace(t);
  await clickRendered(tab(w.tree(), "Compare")); const tree = await w.render();
  assert.equal(viewports(tree).length, 1, "no second scene is drawn");
  assert.match(text(tree), /State A LEGO 30K the only recorded state/);
  assert.match(text(tree), /No second recorded state/); assert.match(text(tree), /Comparison unavailable/);
  assert.match(text(tree), /Registration uncertainty UNKNOWN/);
  const controls = renderedNodes(tree, n => n.type === "button" && /Synchronize viewpoints|Overlay states|Recorded changes|Coverage limits/.test(text(n)));
  assert.equal(controls.length, 4); assert.ok(controls.every(c => c.props.disabled === true && c.props["aria-describedby"]));
});

test("the hypothesis lab separates the five standings, holds no hypothesis and offers no enabled speculative tool", async t => {
  const w = await workspace(t, { props: { initialMode: "hypothesis" } });
  const tree = w.tree();
  assert.equal(tab(tree, "Hypothesis lab").props["aria-selected"], true);
  const ladder = renderedNodes(tree, n => n.type === "ol" && n.props["aria-label"] === "Evidence standing, strongest first")[0];
  const tiers = renderedNodes(ladder, n => n.type === "li" && typeof n.props["data-tier"] === "string");
  assert.deepEqual([...new Set(tiers.map(n => n.props["data-tier"]))], ["observed", "reconstructed", "inferred", "hypothetical", "unknown"]);
  assert.match(text(tiers.find(n => n.props["data-tier"] === "hypothetical")), /No hypothesis is recorded for this scene/);
  for (const label of [/Propose a scene completion/, /Place a hypothetical object/]) assert.equal(renderedNodes(tree, n => n.type === "button" && label.test(text(n)))[0].props.disabled, true);
  assert.equal(viewports(tree)[0].props.layers.photo, false, "no photograph or outline is drawn into the speculative view");
  assert.match(text(tree), /no hypothesis is drawn/i);
});

test("an unknown camera in the address is ignored rather than invented", async t => {
  const w = await workspace(t, { props: { initialMode: "cameras", initialCamera: "test:r_999" } });
  assert.equal(viewports(w.tree())[0].props.cameraId, "train:r_2");
  assert.match(w.urls.at(-1), /camera=train%3Ar_2/);
});


test("shortcuts still work after focus falls to the page body, and never fire while typing or for a key already handled", async t => {
  // A control that unmounts (Return to 3D) leaves focus on <body>; the browser acceptance found the mode keys dead there.
  const w = await workspace(t);
  assert.equal(w.press("2").defaultPrevented, true); let tree = await w.render();
  assert.equal(tab(tree, "Cameras").props["aria-selected"], true);
  w.press("]"); tree = await w.render();
  assert.equal(viewports(tree)[0].props.cameraId, "train:r_3", "] steps to the next listed camera");
  w.press("3", { tagName: "INPUT" }); tree = await w.render();
  assert.equal(tab(tree, "Cameras").props["aria-selected"], true, "typing a digit into the camera search changes nothing");
  w.press("3", { defaultPrevented: true }); tree = await w.render();
  assert.equal(tab(tree, "Cameras").props["aria-selected"], true, "a key another control already handled is left alone");
  w.press("4"); tree = await w.render();
  assert.equal(tab(tree, "Hypothesis lab").props["aria-selected"], true);
  assert.deepEqual(w.calls, [SCENE_READ, RECOVERY_READ], "shortcuts perform no request");
});

test("SYN-1 and SYN-1b are separate selectable records: one drawn at a time, compared side by side with their different coverage", async t => {
  const w = await workspace(t, { recovery: recoveryList(ready(syntheticRecoveryView()), ready(syntheticArcRecoveryView())) });
  let tree = w.tree();
  const choice = label => renderedNodes(tree, n => n.type === "button" && text(n) === label)[0];
  assert.deepEqual(["SYN-1 · ring", "SYN-1b · dense arc"].map(label => choice(label)?.props["aria-pressed"]), [false, true], "the newest experiment is drawn first");
  assert.match(text(tree), /3 TEST-split views along one 28° arc \(endpoints 28° apart\)/);
  assert.match(text(tree), /Post-hoc: r_12 registered with a wrong pose and distorts this alignment; refitted to r_10, r_11 the others agree within 0\.028 units/);
  await clickRendered(renderedNodes(tree, n => n.type === "button" && text(n) === "Show on the scene")[0]); tree = await w.render();
  assert.deepEqual(viewports(tree)[0].props.recovery.cameras.map(c => c.cameraId), ["test:r_10", "test:r_11", "test:r_12"]);
  await clickRendered(choice("SYN-1 · ring")); tree = await w.render();
  assert.deepEqual(viewports(tree)[0].props.recovery.cameras.map(c => c.cameraId), ["train:r_1", "train:r_2", "train:r_3"], "switching swaps the drawn set; the two are never merged");
  assert.match(text(tree), /3 TRAIN views around a 360° ring/);

  w.press("i"); tree = await w.render();
  const compared = text(renderedNodes(tree, n => n.type === "section" && n.props["aria-label"] === "Camera-recovery experiments compared")[0]);
  assert.match(compared, /Photographs 3 TRAIN 3 TEST-split/); assert.match(compared, /Coverage 360° ring 28° arc, endpoints 28° apart/);
  assert.match(compared, /F4 default 2 \/ 3 3 \/ 3/); assert.match(compared, /Estimated focal 2 \/ 3 failed/); assert.match(compared, /Decision — partial improvement/);
  assert.match(compared, /adds no coverage of the rest of the ring/);

  await clickRendered(choice("SYN-1b · dense arc")); tree = await w.render();
  const summary = text(renderedNodes(tree, n => n.type === "section" && n.props["aria-label"] === "Image-only camera recovery" && /F4 was given/.test(text(n)))[0]);
  assert.match(summary, /F4 was given 3 TEST-split photographs and nothing else/);
  assert.match(summary, /Solver-estimated intrinsics ?: failed Forensic validation or execution failed; no unverified output was sealed/);
  assert.match(summary, /Preregistered decision: partial improvement \(read from A-default ?\)/);
  assert.match(summary, /2 of 2 adjacent pairs reach 15 inliers; 0 of those have an unregistered camera/);
  assert.match(summary, /global rotation of that same centre-based similarity, so they are not independent of it/);
  assert.match(summary, /sparse point 328 carries COLMAP's invalid-point sentinel/);

  await clickRendered(tab(tree, "Cameras")); tree = await w.render();
  await clickRendered(renderedNodes(tree, n => n.type === "button" && n.props["data-split"] === "syn1")[0]); tree = await w.render();
  const rows = renderedNodes(tree, n => n.type === "button" && typeof n.props["data-camera"] === "string");
  assert.deepEqual(rows.map(r => r.props["data-camera"]), ["test:r_10", "test:r_11", "test:r_12"]);
  assert.deepEqual(rows.map(r => renderedNodes(r, m => m.type === "span" && m.props["data-tone"]).map(m => text(m))[0]), ["recovered", "recovered", "wrong pose"], "the post-hoc wrong pose is not shown as recovered");
  await clickRendered(rows[0]); tree = await w.render();
  assert.match(text(tree), /Withheld from the reconstruction/, "the Gaussian role of a TEST view is unchanged");
  assert.match(text(tree), /Image-only recovery · SYN-1b · F4 default policy \(assumed intrinsics\) Roles ?\. TEST: withheld from the historical Gaussian reconstruction's training .* not untouched evaluation holdouts for this research track/);
  assert.match(text(tree), /Post-hoc With the alignment refitted to the contiguous run r_10–r_11 \(2 cameras\), this camera is 0\.021 units and 0\.87° from its generator camera/);
  await clickRendered(rows[2]); tree = await w.render();
  assert.match(text(tree), /Post-hoc With the alignment refitted to the contiguous run r_10–r_11, this camera lands 8\.28 units from its generator position, nearest r_10, 167° off: F4 registered it with a wrong pose/);
  assert.deepEqual(w.calls, [SCENE_READ, RECOVERY_READ], "selecting experiments and cameras makes no further request");
});
