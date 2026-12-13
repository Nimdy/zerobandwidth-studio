/**
 * A RESEARCH TAKE IS NEVER OFFERED AS A TOOL'S SOURCE (UI review, 2026-12-12).
 *
 * The server refuses a research view-generation take as a tool's source (lib/lab/lab-sources-server.ts,
 * isResearchLabRun), but Retake and Extend's clip bin read the newest finished clips without that rule and listed the
 * research takes first: a pick that looked fine and could only be refused at Render. The bin now leaves them out, and
 * the lock it shares with "Search every Lab clip…" excludes the research mode on the server too.
 * Break-test: drop the bin's isResearchLabRun filter and the research clip is offered again.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const run = (n, mode, packageId) => ({
  runId: id(n), mode, packageId, prompt: `take ${n}`, promptPreview: `take ${n}`, status: "succeeded", createdAt: "2026-12-12T00:00:00.000Z",
  output: { ref: { filename: `t${n}.mp4`, subfolder: "video/lab", type: "output" }, sha256: String(n % 10).repeat(64), mediaKind: "video" },
});

test("Retake and Extend's clip bin offers no research take, and its lock excludes the research mode", async () => {
  const oldFetch = globalThis.fetch, requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (String(url).startsWith("/api/lab/runs?")) return Response.json({ runs: [
      run(1, "research", "ltx25-lab-layout-to-render-research-v1-icguide"),
      run(2, "i2v", "ltx25-i2v-two-stage"),
      run(3, "i2v", "ltx25-lab-something-research-v2"),
    ], total: 3 });
    throw new Error(`unexpected ${url}`);
  };
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/source-picker"] });
  try {
    const { LabSourcePicker } = await runtime.load("@/components/rnd/lab/source-picker");
    const draw = () => runtime.render(LabSourcePicker, { accept: "video", projectSources: false, value: null, onChange: () => {}, idPrefix: "rt" });
    draw(); await runtime.flushEffects(); await new Promise((resolve) => setImmediate(resolve)); draw(); await runtime.flushEffects();
    const tree = draw();
    const offered = renderedNodes(tree, (node) => node.type === "button" && typeof node.props["data-source-choice"] === "string").map((node) => node.props["data-source-choice"]);
    assert.equal(offered.length, 1, `only the non-research clip is offered: ${offered.join(", ")}`);
    assert.ok(offered[0].includes(id(2)));
    const listed = requests.find((url) => url.startsWith("/api/lab/runs?"));
    assert.ok(listed, "the bin read the newest clips");
    assert.equal(new URL(listed, "http://x").searchParams.get("lock"), "is:succeeded is:video -mode:research");
    const [picker] = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/take-browser/take-picker:LabTakePicker");
    if (picker) assert.equal(picker.props.lock, "is:succeeded is:video -mode:research", "Search every Lab clip… shares the lock");
  } finally { runtime.dispose(); globalThis.fetch = oldFetch; }
});
