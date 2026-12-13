import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedText } from "./component-runtime.mjs";
import { C2PA_FAILURE_EXPLANATION } from "@/lib/forensics/source-eligibility-types";
import { VISUAL_CONTINUITY_PREREQUISITE } from "@/lib/forensics/visual-continuity-types";

// The workspace's side of the four walkthrough corrections: instrument guidance states the same reasons the
// admission boundary enforces, and a failed C2PA receipt is explained from its own retained stderr.
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const artifact = (n, byteLength, role = "encoded-original", storage = "originals") => ({ id: id(n), sha256: "a".repeat(64), byteLength, role, storage, objectKey: `k/${n}` });
const evidence = (n, declaredMime, byteLength) => ({ schema: "forensic-evidence/v1", id: id(n), caseId: id(1), original: artifact(100 + n, byteLength), originalFilename: `source-${n}`, declaredMime, receivedAt: "2026-10-31T00:00:00.000Z" });
const tool = toolId => ({ id: toolId, label: toolId, family: "F", description: "", surface: "generic", analyzerIds: [toolId], available: true, qualification: "descriptive", reason: null });
const detail = { case: { id: id(1), status: "open" }, evidence: [], experiments: [], attempts: [], receipts: [], audit: [], acquisitions: [] };

test("instrument guidance states each walkthrough reason before anything runs", async () => {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/forensics/analyst-tools"] });
  const { toolGuidance } = await runtime.load("@/components/rnd/forensics/analyst-tools");
  const wav = evidence(2, "audio/wav", 57600044), mkv = evidence(3, "video/x-matroska", 45202555), jpg = evidence(4, "image/jpeg", 19539754);
  assert.equal(toolGuidance(tool("visual-continuity"), mkv, [], detail).eligibility, VISUAL_CONTINUITY_PREREQUISITE);
  assert.equal(toolGuidance(tool("jpeg-structure"), wav, [], detail).eligibility,
    "JPEG Structure requires JPEG-encoded evidence; this source is declared as audio. Admission checks the actual bytes. The original remains preserved.");
  assert.match(toolGuidance(tool("jpeg-structure"), evidence(5, "image/jpeg", 40 * 1024 ** 2), [], detail).eligibility, /^Over .+ limit for jpeg-structure\. The original remains preserved\.$/, "an actual JPEG keeps the byte limit");
  assert.match(toolGuidance(tool("c2pa"), wav, [], detail).eligibility, /^The installed C2PA reader opens JPEG, PNG, WebP and MP4 only\. .*says nothing about whether credentials exist\.$/);
  assert.match(toolGuidance(tool("pixel-domain"), jpg, [], detail).eligibility, /^Pixel Structure supports at most 4,194,304 pixels and 4,096 per side; admission reads the image header/);
  const inspected = { ...detail, receipts: [{ analyzer: { id: "video-inspection" }, completion: "complete", inputs: [mkv.original] }] };
  assert.notEqual(toolGuidance(tool("visual-continuity"), mkv, [], inspected).eligibility, VISUAL_CONTINUITY_PREREQUISITE, "the prerequisite clears once a complete inspection exists");
  runtime.dispose();
});

async function note({ stderrText, derivations }) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/forensics/c2pa-failure-note"] });
  const { C2paFailureNote } = await runtime.load("@/components/rnd/forensics/c2pa-failure-note");
  const receipt = { id: id(30), attemptId: id(31), analyzer: { id: "c2pa" }, completion: "failed" }, calls = [], previous = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, text: async () => stderrText }; };
  try {
    const render = () => runtime.render(C2paFailureNote, { receipt, derivations, caseId: id(1) });
    render(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve));
    return { text: renderedText(render()), calls };
  } finally { globalThis.fetch = previous; runtime.dispose(); }
}

test("a failed C2PA receipt is explained from its own retained stderr, never as absent or invalid credentials", async () => {
  const stderr = { attemptId: id(31), outputName: "command-01.stderr", output: artifact(40, 675, "analysis-report", "derived") };
  const stdout = { attemptId: id(31), outputName: "command-01.stdout", output: artifact(41, 0, "analysis-report", "derived") };
  const unsupported = await note({ stderrText: "RuntimeError: Unsupported C2PA input signature; no extension-based assumption\n", derivations: [stdout, stderr] });
  assert.equal(unsupported.text, C2PA_FAILURE_EXPLANATION["unsupported-format"]);
  assert.deepEqual(unsupported.calls.map(c => c.url), [`/api/forensics/artifacts/${id(40)}?caseId=${id(1)}`], "it reads the stderr output, not stdout");
  const failed = await note({ stderrText: "RuntimeError: C2PA stream allocation failed\n", derivations: [stderr] });
  assert.equal(failed.text, C2PA_FAILURE_EXPLANATION["reader-failed"]);
  const missing = await note({ stderrText: "unused", derivations: [] });
  assert.deepEqual([missing.text, missing.calls.length], [C2PA_FAILURE_EXPLANATION["reader-failed"], 0]);
  for (const text of Object.values(C2PA_FAILURE_EXPLANATION)) assert.doesNotMatch(text, /(?<!not a finding that )credentials are (absent|invalid)/);
});
