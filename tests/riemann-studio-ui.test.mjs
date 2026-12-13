/**
 * RIEMANN × STUDIO, RENDERED (P11-T02/T07): the explicit "Archive with ZRE…" entry points on the Studio surfaces where
 * the artifacts live (a shot's still and clip, the exported master), and the Riemann Exports "Studio artifact" source
 * they open. Components run through tests/component-runtime.mjs with fetch intercepted; the routes themselves are
 * exercised in tests/spark/riemann-studio-artifacts.test.mjs.
 *
 * Held here: an entry point is a plain link to the Exports workbench naming the artifact's Studio identity (rendering
 * it fetches and writes nothing); following it only READS (projects, the project's artifacts, the artifact's hash) and
 * shows the exact resolve request; nothing is copied until "Use as input" and that press sends exactly the previewed
 * body under the previewed key; the manual-only policy is stated; and Data's "Choose Studio artifact" opens it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";

const links = await import("@/lib/riemann/ui/links");
const refs = await import("@/lib/riemann/integrations/studio-ref");

const CLIENT_MODULES = [
  "@/components/rnd/riemann/riemann-lab", "@/components/rnd/riemann/use-riemann-lab", "@/components/rnd/riemann/riemann-kit",
  "@/components/rnd/riemann/riemann-atlas", "@/components/rnd/riemann/riemann-overview", "@/components/rnd/riemann/riemann-data",
  "@/components/rnd/riemann/riemann-experiments", "@/components/rnd/riemann/riemann-compare", "@/components/rnd/riemann/riemann-exports",
  "@/components/rnd/riemann/riemann-evidence", "@/components/rnd/riemann/riemann-forensic-input", "@/components/rnd/riemann/riemann-studio-input",
  "@/components/rnd/riemann/riemann-instruments", "@/components/rnd/riemann/use-riemann-results",
];
const PROJECT = "5a5a5a5a-1111-4222-8333-444444444444";
const SHOT = "6b6b6b6b-1111-4222-8333-444444444444";
const ARTIFACT = "7c7c7c7c-1111-4222-8333-444444444444";
const SHA = "b".repeat(64);
const SOURCE = `studio:shot-still:${PROJECT}:${SHOT}`;

function respond(status, body) {
  return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
const capabilities = { apiVersion: "riemann-api/v1", requestId: "r", enabled: true, host: { id: "dgx-spark", label: "DGX Spark", qualified: true },
  operations: [{ operation: "pack", available: true }, { operation: "restore", available: true }],
  codecs: [{ codecId: "raw/v1", available: true }, { codecId: "zstd/v1", levels: [1, 3, 9], available: true }],
  envelope: { available: false, reason: "age is not installed on this host" } };
const excluded = [{ kind: "model-weights", reason: "Model files are byte-locked to what a loader reads; P11-T04 is a separate experiment." }];
const projects = { apiVersion: "riemann-api/v1", requestId: "r", projects: [{ projectId: PROJECT, name: "Deep Core", shotCount: 1 }], excluded };
const sources = { apiVersion: "riemann-api/v1", requestId: "r", project: { projectId: PROJECT, name: "Deep Core" }, excluded, sources: [
  { source: SOURCE, kind: "shot-still", kindLabel: "Shot still", label: "Shot still · Opening · Deep Core", fileName: "a_00001_.png", byteLength: "2258034", available: true, reason: null },
  { source: `studio:shot-clip:${PROJECT}:${SHOT}`, kind: "shot-clip", kindLabel: "Shot clip", label: "Shot clip · Opening · Deep Core", fileName: "a_00001_.mp4", byteLength: null, available: false, reason: "The file is not on disk." },
] };
const detail = { apiVersion: "riemann-api/v1", requestId: "r", source: { source: SOURCE, kind: "shot-still", kindLabel: "Shot still", owner: "the project's shot record (Shot.keyframe)", label: "Shot still · Opening · Deep Core",
  projectId: PROJECT, projectName: "Deep Core", shotId: SHOT, shotLabel: "Opening", runId: null, fileName: "a_00001_.png", extension: "png", mediaType: "image/png", sha256: SHA, byteLength: "2258034", resolvedArtifactId: null } };

async function mount(routes, search) {
  const requests = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const method = init.method ?? "GET";
    requests.push({ method, url: String(url), headers: init.headers ?? {}, body: init.body });
    return routes(method, String(url), init);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, searchParams: search, clientModules: CLIENT_MODULES });
  const { RiemannLab } = await runtime.load("@/components/rnd/riemann/riemann-lab");
  const draw = () => runtime.render(RiemannLab, { initial: links.parseRiemannLink(new URLSearchParams(search)) });
  draw(); await runtime.flushEffects(); await runtime.flushEffects();
  return { runtime, draw, requests, restore: () => { runtime.dispose(); globalThis.fetch = realFetch; } };
}
async function settle(lab) {
  for (let i = 0; i < 4; i += 1) { lab.draw(); await lab.runtime.flushEffects(); for (let j = 0; j < 6; j += 1) await new Promise((r) => setImmediate(r)); }
}
const textOf = (tree) => renderedText(tree).replace(/\s+/g, " ");
async function press(lab, label) {
  const [button] = renderedNodes(lab.draw(), (node) => node.type === "button" && renderedText(node).replace(/\s+/g, " ").trim() === label && node.props.disabled !== true);
  assert.ok(button, `an enabled "${label}"`);
  await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
  await settle(lab);
}
function studioRoutes(method, url) {
  if (url === "/api/riemann/capabilities") return respond(200, capabilities);
  if (url.startsWith("/api/riemann/runs?")) return respond(200, { items: [], nextCursor: null });
  if (url.startsWith("/api/riemann/artifacts")) return respond(200, { items: [], nextCursor: null });
  if (url === "/api/riemann/inputs/studio") return respond(200, projects);
  if (url === `/api/riemann/inputs/studio?projectId=${PROJECT}`) return respond(200, sources);
  if (url === `/api/riemann/inputs/studio?source=${encodeURIComponent(SOURCE)}`) return respond(200, detail);
  if (url === "/api/riemann/inputs/resolve" && method === "POST") {
    return respond(200, { apiVersion: "riemann-api/v1", requestId: "r", registered: true, artifact: { artifactId: ARTIFACT, sha256: SHA, byteLength: "2258034", kind: "opaque-source", owner: "studio" }, source: { ...detail.source, copied: true } });
  }
  return respond(200, { items: [], nextCursor: null });
}

test("an Archive with ZRE deep link preselects the Studio artifact, reads only, and copies nothing until Use as input sends exactly the preview", async () => {
  const lab = await mount(studioRoutes, `view=exports&source=${encodeURIComponent(SOURCE)}`);
  try {
    await settle(lab);
    let tree = lab.draw();
    let text = textOf(tree);
    assert.match(text, /Manual only: nothing in Studio is archived automatically/, "the manual opt-in policy is stated where the archive happens");
    assert.match(text, /Not offered: model weights\s*\.\s*Model files are byte-locked/, "excluded kinds are named with their reason");
    assert.match(text, new RegExp(`SHA-256 \\(read now\\)\\s*${SHA}`));
    assert.ok(lab.requests.every((r) => r.method === "GET"), "following the link reads only");
    assert.ok(lab.requests.some((r) => r.url === `/api/riemann/inputs/studio?source=${encodeURIComponent(SOURCE)}`), "the preselected artifact is described through its owner");
    const unavailable = renderedNodes(tree, (node) => node.props?.role === "radio" && /a_00001_\.mp4/.test(renderedText(node)))[0];
    assert.equal(unavailable?.props.disabled, true, "an artifact whose file is gone is listed as unavailable");
    assert.match(renderedText(unavailable), /unavailable: The file is not on disk\./);
    const preview = renderedText(renderedNodes(tree, (node) => node.type === "pre" && node.props["aria-label"] === "Exactly what Use as input sends")[0]);
    const key = /Idempotency-Key: (\S+)/.exec(preview)[1];
    const body = JSON.parse(preview.slice(preview.indexOf("{")));
    assert.deepEqual(body, { apiVersion: "riemann-api/v1", owner: "studio", source: SOURCE, expectedSha256: SHA }, "a Studio identity and a digest, never a path");
    await press(lab, "Use as input");
    const sent = lab.requests.filter((r) => r.method === "POST");
    assert.equal(sent.length, 1, "one write: the resolve, and no run is queued");
    assert.equal(sent[0].url, "/api/riemann/inputs/resolve");
    assert.deepEqual(JSON.parse(sent[0].body), body);
    assert.equal(sent[0].headers["idempotency-key"], key);
    text = textOf(lab.draw());
    assert.match(text, /the original is unchanged/);
    assert.match(text, new RegExp(`Chosen input: Shot still · Opening · Deep Core · SHA-256 ${SHA}`));
    assert.ok(!lab.requests.some((r) => r.url.startsWith("/api/riemann/runs") && r.method === "POST"), "nothing is queued until Create export");
  } finally { lab.restore(); }
});

test("Data's Choose Studio artifact opens the Exports workbench on the Studio picker; without pack it stays unavailable with its reason", async () => {
  const lab = await mount(studioRoutes, "view=data");
  try {
    await settle(lab);
    await press(lab, "Choose Studio artifact");
    const text = textOf(lab.draw());
    assert.match(text, /Studio project/, "the Studio picker is open");
    assert.ok(lab.requests.some((r) => r.url === "/api/riemann/inputs/studio"));
    assert.ok(lab.requests.every((r) => r.method === "GET"));
  } finally { lab.restore(); }
  const off = await mount((method, url) => url === "/api/riemann/capabilities" ? respond(200, { ...capabilities, operations: [{ operation: "pack", available: false, reason: "Packing is paused here." }] }) : studioRoutes(method, url), "view=data");
  try {
    await settle(off);
    const tree = off.draw();
    const [button] = renderedNodes(tree, (node) => node.type === "button" && renderedText(node).trim() === "Choose Studio artifact");
    assert.equal(button.props.disabled, true);
    assert.match(textOf(tree), /Unavailable: Packing is paused here\./);
  } finally { off.restore(); }
});

test("the Studio surfaces offer Archive with ZRE… as plain links naming the artifact; rendering them fetches and writes nothing", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => { calls.push({ url: String(url), method: init.method ?? "GET" }); return respond(200, {}); });
  const runtime = await componentRuntime(); t.after(() => runtime.dispose());
  const master = ref("master.mp4", `export/${PROJECT}`);
  const shot = { ...mkShot({ id: SHOT, keyframe: ref("still.png", "keyframe"), clip: ref("clip.mp4", "video"), clipRunId: "run-1", status: "completed", stage: "done", width: 1920, height: 1088 }) };
  const project = { ...mkProject([shot], { id: PROJECT, castPolicy: "none" }), finalCut: { ref: master, createdAt: "2026-12-01T11:00:00.000Z", enhanced: false, clipCount: 1 } };

  const { FinalCutCard } = await runtime.load("@/components/final-cut-card");
  const cut = runtime.render(FinalCutCard, { project, onUpdated() {} });
  const [masterLink] = renderedNodes(cut, (node) => node.type === "a" && node.props["data-zre-archive"] === "project-master");
  assert.ok(masterLink, "the master card offers Archive with ZRE…");
  assert.equal(masterLink.props.href, refs.studioArchiveHref({ kind: "project-master", projectId: PROJECT, shotId: null, runId: null }));
  assert.equal(renderedText(masterLink).trim(), "Archive with ZRE…");
  assert.equal(masterLink.props.onClick, undefined, "a link, not an action");

  const { readLtxShotWorkflowPackages } = await import("@/lib/projects/ltx-shot-package-server");
  const { ShotCard } = await runtime.load("@/components/shot-card");
  const props = { project, shot, artistMotionOnly: true, ltxWorkflowPackages: await readLtxShotWorkflowPackages(), onUpdated() {}, onDeleted() {}, onProjectUpdated() {} };
  let tree = runtime.render(ShotCard, props);
  const expand = renderedNodes(tree, (node) => node.props["aria-label"] === "Expand")[0];
  if (expand) await expand.props.onClick();
  tree = runtime.render(ShotCard, props);
  const archive = new Map(renderedNodes(tree, (node) => node.type === "a" && typeof node.props["data-zre-archive"] === "string").map((node) => [node.props["data-zre-archive"], node.props.href]));
  assert.equal(archive.get("shot-still"), refs.studioArchiveHref({ kind: "shot-still", projectId: PROJECT, shotId: SHOT, runId: null }));
  assert.equal(archive.get("shot-clip"), refs.studioArchiveHref({ kind: "shot-clip", projectId: PROJECT, shotId: SHOT, runId: null }));
  for (const href of archive.values()) assert.equal(links.parseRiemannLink(new URL(`http://x${href}`).searchParams).view, "exports");
  assert.ok(calls.every((c) => c.method === "GET"), "rendering the entry points wrote nothing");
  assert.ok(!calls.some((c) => c.url.startsWith("/api/riemann")), "and asked Riemann nothing");
});
