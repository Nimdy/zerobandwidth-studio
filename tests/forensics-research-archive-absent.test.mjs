import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// A fresh installation has no LEGO 30K research archive and no browser derivative. Both routes must say so
// (200, available:false, with a reason), like /camera-recovery, instead of failing with a 500.
const root = await mkdtemp(path.join(os.tmpdir(), "research-archive-absent-"));
process.env.FORENSICS_RESEARCH_SCENE_ARCHIVE = path.join(root, "no-scene-archive");
process.env.FORENSICS_RESEARCH_BROWSER_ASSET_ROOT = path.join(root, "no-browser-asset");
const { GET: sceneGET } = await import("../app/api/forensics/research-scenes/[sceneId]/route.ts");
const { GET: assetGET } = await import("../app/api/forensics/research-scenes/[sceneId]/browser-asset/route.ts");
const params = sceneId => ({ params: Promise.resolve({ sceneId }) });
const request = url => new Request(`http://127.0.0.1:3000${url}`);

test.after(() => rm(root, { recursive: true, force: true }));

test("an absent LEGO 30K research archive is reported unavailable with a reason, not a server error", async () => {
  const response = await sceneGET(request("/api/forensics/research-scenes/lego-30k"), params("lego-30k"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.available, false);
  assert.match(body.reason, /LEGO 30K research archive is not present on this host/);
  assert.equal(body.cameras, undefined, "nothing from the archive is substituted");
});

test("an absent browser research derivative is reported unavailable with a reason, not a server error", async () => {
  const response = await assetGET(request("/api/forensics/research-scenes/lego-30k/browser-asset"), params("lego-30k"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ["available", "reason"]);
  assert.equal(body.available, false);
  assert.match(body.reason, /browser research asset is not present on this host/);
});

test("an unknown scene stays 404 and a present-but-wrong archive is still refused, never reported absent", async () => {
  assert.equal((await sceneGET(request("/api/forensics/research-scenes/other"), params("other"))).status, 404);
  assert.equal((await assetGET(request("/api/forensics/research-scenes/other/browser-asset"), params("other"))).status, 404);
  // A file where the derivative directory should be is not absence: the integrity refusal (409) stands.
  await writeFile(path.join(root, "no-browser-asset"), "not a directory");
  try {
    const response = await assetGET(request("/api/forensics/research-scenes/lego-30k/browser-asset"), params("lego-30k"));
    assert.equal(response.status, 409);
    assert.notEqual((await response.json()).available, false);
  } finally { await rm(path.join(root, "no-browser-asset"), { force: true }); }
});

/*
 * UI review (2026-12-12): with the archive absent, Analyze still offered "LEGO Gaussian scene" as available and its
 * panel showed the scene's figures and "Enter the 3D workspace"; the asset routes answered a 500. The page now reads
 * the archive's presence (one lstat), the tool is unavailable with the reason, the panel says what is missing and
 * offers no entry, and the asset routes answer 404 with the reason.
 * Break-tests (2026-12-12, each turned the named test red; restored): the tool's `available: true` restored ->
 * "Analyze offers the LEGO scene only where its archive is"; the panel's entry ungated -> "the scene panel";
 * the asset route's absent branch dropped -> "the archive's asset routes".
 */
const { GET: imageGET } = await import("../app/api/forensics/research-scenes/[sceneId]/assets/[cameraId]/[kind]/route.ts");
const { GET: plyGET } = await import("../app/api/forensics/research-scenes/[sceneId]/browser-asset/model.ply/route.ts");
const { legoResearchArchivePresence } = await import("@/lib/forensics/research-scene");
const { componentRuntime, renderedNodes, renderedText } = await import("./component-runtime.mjs");
const runtime = await componentRuntime({ clientModules: ["@/components/rnd/forensics/analyst-tools", "@/components/rnd/forensics/analyst-panels"] });
test.after(() => runtime.dispose());
const { analystTools } = await runtime.load("@/components/rnd/forensics/analyst-tools");
const binding = JSON.parse(await (await import("node:fs/promises")).readFile(path.join(process.cwd(), "lib/forensics/research-scenes/lego-30k.json"), "utf8"));

test("the archive's asset routes answer 404 with the reason when it is not on this host, never a 500", async () => {
  const camera = binding.cameras[0].id;
  const image = await imageGET(request(`/api/forensics/research-scenes/lego-30k/assets/${camera}/original`), { params: Promise.resolve({ sceneId: "lego-30k", cameraId: camera, kind: "original" }) });
  assert.equal(image.status, 404);
  const imageBody = await image.json();
  assert.equal(imageBody.available, false);
  assert.match(imageBody.reason, /LEGO 30K research archive is not present on this host/);
  const ply = await plyGET(request("/api/forensics/research-scenes/lego-30k/browser-asset/model.ply"), params("lego-30k"));
  assert.equal(ply.status, 404);
  assert.match((await ply.json()).reason, /browser research asset is not present on this host/);
});

test("Analyze offers the LEGO scene only where its archive is, and says why not", async () => {
  const absent = await legoResearchArchivePresence();
  assert.deepEqual(absent, { available: false, reason: "The LEGO 30K research archive is not present on this host." });
  const lego = (presence) => analystTools([], null, presence).find((tool) => tool.id === "lego-scene");
  assert.equal(lego(absent).available, false);
  assert.equal(lego(absent).reason, absent.reason);
  assert.equal(lego(null).available, false, "a presence nobody read is never shown as available");
  const present = await mkdtemp(path.join(os.tmpdir(), "a-scene-archive-"));
  test.after(() => rm(present, { recursive: true, force: true }));
  const here = await legoResearchArchivePresence(present);
  assert.deepEqual(here, { available: true, reason: null });
  assert.equal(lego(here).available, true);
  assert.equal(lego(here).reason, null);
});

test("the scene panel: absent, it says what is missing and offers no entry; present, it offers the workspace", async () => {
  {
    const { AnalysisSurface } = await runtime.load("@/components/rnd/forensics/analyst-panels");
    const draw = (presence) => {
      const tools = analystTools([], null, presence), tool = tools.find((entry) => entry.id === "lego-scene");
      const w = { tool, tools, tab: "analyze", detail: null, analyzers: [], caseId: "", evidenceId: "", selectedReceipt: "", busy: null };
      return runtime.render(AnalysisSurface, { workspace: w });
    };
    const entry = (tree) => renderedNodes(tree, (node) => node.type === "opaque-component" && /research-scene-viewer:ResearchSceneWorkbench$/.test(node.props.component)).length;
    const absentTree = draw({ available: false, reason: "The LEGO 30K research archive is not present on this host." });
    assert.equal(entry(absentTree), 0, "no way into a workspace that cannot open");
    const [note] = renderedNodes(absentTree, (node) => node.props?.["data-scene-absent"] !== undefined);
    assert.match(renderedText(note).replace(/\s+/g, " "), /not present on this host\. The figures below are its registered identity, recorded where it was made; nothing here was read from the archive/);
    const presentTree = draw({ available: true, reason: null });
    assert.equal(entry(presentTree), 1);
    assert.equal(renderedNodes(presentTree, (node) => node.props?.["data-scene-absent"] !== undefined).length, 0);
  }
});
