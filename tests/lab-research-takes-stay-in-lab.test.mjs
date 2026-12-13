/**
 * A RESEARCH TAKE NEVER LEAVES THE LAB (issue #18, owner 2026-12-11).
 *
 * A research view generator's take is machine-generated research material (lib/lab/lab-research-runs.ts): never a
 * tool's source, a saved frame, a shot's picture or training material, whether or not its generator is still
 * installed. Each surface that could carry a Lab take out of the Lab refuses it by name, before reading a byte:
 *   - the tool-source resolver and the source listing (lib/lab/lab-sources-server.ts);
 *   - Use this frame (lib/lab/lab-take-frame-server.ts);
 *   - Send to shot (lib/lab/lab-send-to-shot-server.ts);
 *   - a training set's take item (lib/training/training-materialize-server.ts).
 * The take here is named only by the research mode or the research package mark, so this holds in a public tree too.
 *
 * Break-tested 2026-12-11 on the Spark: each guard removed in turn turned its test red (the surface went on to read the
 * take, or listed it); restored.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const RUN_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OTHER_ID = "aaaaaaaa-bbbb-4ccc-8ddd-ffffffffffff";
const take = (over = {}) => ({
  runId: RUN_ID, mode: "research", packageId: "acme-view-generator-research-v1", status: "succeeded", prompt: "words",
  createdAt: "2026-12-11T00:00:00.000Z",
  output: { mediaKind: "video", sha256: "a".repeat(64), ref: { filename: "research.mp4", subfolder: "video/lab", type: "output" } },
  ...over,
});
const ordinary = take({ runId: OTHER_ID, mode: "i2v", packageId: "ltx25-lab-i2v-two-stage" });

const realStore = await import("@/lib/lab/lab-store");
mock.module("@/lib/lab/lab-store", { namedExports: {
  ...realStore,
  readLabRun: (runId) => (runId === RUN_ID ? take() : runId === OTHER_ID ? ordinary : null),
  listLabRuns: () => [take(), take({ runId: "aaaaaaaa-bbbb-4ccc-8ddd-000000000001", mode: "i2v" }), ordinary],
} });

const { resolveLabSource, listLabSources } = await import("@/lib/lab/lab-sources-server");
const { saveLabTakeFrame } = await import("@/lib/lab/lab-take-frame-server");
const { resolveLabPicture } = await import("@/lib/lab/lab-send-to-shot-server");
const { itemSourcePath } = await import("@/lib/training/training-materialize-server");

const RESEARCH = /research view-generation take: machine-generated research material/;

test("a research take is never a tool's source, and the source listing leaves it out", async () => {
  await assert.rejects(resolveLabSource({ kind: "lab-run", runId: RUN_ID }), (error) => RESEARCH.test(error.message) && error.status === 409);
  const listed = (await listLabSources()).labRuns.map((run) => run.runId);
  assert.deepEqual(listed, [OTHER_ID], "the research takes (by mode, and by package mark outside the mode) are left out; the ordinary one stays");
});

test("Use this frame refuses a research take before probing it", async () => {
  let probed = false;
  await assert.rejects(
    saveLabTakeFrame(RUN_ID, 0, { readRun: () => take(), probe: async () => { probed = true; return { frames: 65 }; } }),
    (error) => RESEARCH.test(error.message) && error.status === 409,
  );
  await assert.rejects(
    saveLabTakeFrame(RUN_ID, 0, { readRun: () => take({ mode: "v2v" }), probe: async () => { probed = true; return { frames: 65 }; } }),
    RESEARCH,
  );
  assert.equal(probed, false);
});

test("Send to shot refuses a research take", async () => {
  await assert.rejects(
    resolveLabPicture({ kind: "lab-run", runId: RUN_ID }, { readRun: () => take({ output: { ...take().output, mediaKind: "image", ref: { filename: "x.png", subfolder: "", type: "output" } } }) }),
    (error) => RESEARCH.test(error.message) && error.status === 409,
  );
});

test("a training set's take item refuses a research take", async () => {
  await assert.rejects(
    itemSourcePath({ position: 3, kind: "lab-take", source: { runId: RUN_ID, takeSha256: "a".repeat(64) }, bytesSha256: "a".repeat(64) }),
    (error) => /Item 3: That Lab Run is a research view-generation take/.test(error.message),
  );
});
