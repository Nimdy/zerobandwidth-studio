/**
 * THE ATTENTION RECEIPT READERS KNOW WHICH COMFYUI GENERATION PRODUCED THE EVIDENCE (2026-11-11).
 *
 * PR #110 ported the attention sidecars to ComfyUI v0.45.0 but left two receipt-side copies of their pinned ComfyUI
 * sources at v0.34.0 (prism-picture-text-witness.ts PICTURE_TEXT_BRIDGE_SOURCE_PINS, prism-picture-text-attention.ts
 * PICTURE_TEXT_SOURCE_PINS). The live attention-v4 Run 8f690971 captured and witnessed both stages, and its receipt
 * refused the evidence: "Bridge source pins differ". The readers now choose the table by the parent cockpit-taps pack
 * the declared runtime names (3cb2c28a -> v0.34.0, d51515ad -> v0.45.0, anything else refused).
 *
 * Evidence: the REAL stage-1 descriptor that Run wrote (tests/fixtures/prism-attention-v045-live-stage1-descriptor.json,
 * byte-identical, sha256 2320a1c7...), and the existing v0.34.0 CPU witness and capture fixtures. Also holds that the
 * 2026-11-11 Prism parity verdicts certify cockpit-taps d51515ad takes while 3cb2c28a takes keep their 2026-09-27
 * verdicts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const { parsePrismAttentionRaw } = await import("@/lib/receipts/prism-attention");
const witness = await import("@/lib/lab/prism-picture-text-witness");
const capture = await import("@/lib/lab/prism-picture-text-attention");
const { LTX25_LAB_ATTENTION_V4_COMFY_V045_DECLARATION: v045 } = await import("@/lib/comfy/ltx25-lab-attention-comfy-v045-declarations");
const { LTX25_LAB_ATTENTION_V4_DECLARATION: v034 } = await import("@/lib/comfy/ltx25-lab-attention-v4-declaration");
const verdicts = await import("@/lib/lab/prism-parity-verdicts");
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const { cpuWitness } = await import("./fixtures/prism-picture-text-witness-cpu.mjs");
const { cpuCapture } = await import("./fixtures/prism-picture-text-cpu.mjs");
const { POST } = await import("@/app/api/lab/runs/[id]/prism/attention/route");

const V034 = capture.PICTURE_TEXT_PARENT_PACK_COMFY_V034, V045 = capture.PICTURE_TEXT_PARENT_PACK_COMFY_V045;
const LIVE = readFileSync("tests/fixtures/prism-attention-v045-live-stage1-descriptor.json");
const LIVE_WITNESS = JSON.parse(LIVE.toString("utf8")).attentionWitness;
const edited = (edit) => { const w = structuredClone(LIVE_WITNESS); edit(w.witness); return w; };
const pythonDict = (file, name) => {
  const run = spawnSync("python3", ["-B", "-c", "import ast,json,sys\nfor n in ast.parse(open(sys.argv[1]).read()).body:\n  if isinstance(n,ast.Assign) and any(getattr(t,'id',None)==sys.argv[2] for t in n.targets): print(json.dumps(ast.literal_eval(n.value)))", file, name], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

test("the corrected readers accept real ComfyUI v0.45.0 evidence and still refuse every incorrect identity", async () => {
  /* The v0.45.0 tables are the ported sidecars' own pins, for all four versions. */
  for (const v of [1, 2, 3, 4]) {
    assert.deepEqual(witness.PICTURE_TEXT_BRIDGE_SOURCE_PINS_COMFY_V045, pythonDict(`comfy-nodes/cockpit-attention-v${v}/bridge.py`, "BRIDGE_PINNED_SOURCES"), `v${v} bridge`);
    assert.deepEqual(capture.PICTURE_TEXT_SOURCE_PINS_COMFY_V045, pythonDict(`comfy-nodes/cockpit-attention-v${v}/observer.py`, "PINNED_SOURCES"), `v${v} observer`);
  }
  assert.equal(createHash("sha256").update(LIVE).digest("hex"), "2320a1c71c7654158d0c17d5db421212370cad30f90d382f977c180c15735a66");

  /* ACCEPT: the live Run's descriptor under the runtime its receipt declares (what the receipt refused before the fix). */
  const raw = parsePrismAttentionRaw(LIVE, v045.runtime);
  assert.equal(raw.descriptor.attentionWitness.status, "witnessed");
  assert.equal(raw.descriptor.attentionWitness.witness.capture.status, "captured");
  assert.equal(witness.parseUnboundPictureTextWitness(LIVE_WITNESS, V045).status, "witnessed");

  /* REFUSE: the same evidence under the v0.34.0 runtime, the historical default, or an unknown generation. */
  assert.throws(() => parsePrismAttentionRaw(LIVE, v034.runtime), /runtime pack differs/);
  assert.throws(() => witness.parseUnboundPictureTextWitness(LIVE_WITNESS), /Bridge source pins differ/);
  assert.throws(() => witness.parseUnboundPictureTextWitness(LIVE_WITNESS, V034), /Bridge source pins differ/);
  assert.throws(() => witness.parseUnboundPictureTextWitness(LIVE_WITNESS, "f".repeat(64)), /Unknown cockpit-taps generation/);

  /* REFUSE mixed identities inside one witness. */
  assert.throws(() => witness.parseUnboundPictureTextWitness(edited((w) => { w.sources["comfy/samplers.py"] = witness.PICTURE_TEXT_BRIDGE_SOURCE_PINS["comfy/samplers.py"]; }), V045), /Bridge source pins differ/);
  assert.throws(() => witness.parseUnboundPictureTextWitness(edited((w) => { w.contextTransform.formula.sourceSha256 = witness.PICTURE_TEXT_BRIDGE_SOURCE_PINS["comfy/ldm/lightricks/model.py"]; }), V045), /ADaLN formula source differs/);
  assert.throws(() => witness.parseUnboundPictureTextWitness(edited((w) => { w.capture.sources["comfy/ldm/modules/attention.py"] = capture.PICTURE_TEXT_SOURCE_PINS["comfy/ldm/modules/attention.py"]; }), V045), /Attention source\/pack pins differ/);
  assert.throws(() => witness.parseUnboundPictureTextWitness(edited((w) => { w.capture.pack.parentPackSha256 = V034; w.capture.sources = { ...capture.PICTURE_TEXT_SOURCE_PINS }; }), V045), /different cockpit-taps generations/);

  /* PRESERVE: historical v0.34.0 evidence reads exactly as before, and only as v0.34.0. */
  assert.equal(witness.parsePictureTextWitness(cpuWitness).status, "witnessed");
  assert.equal(witness.parsePictureTextWitness(cpuWitness, V034).status, "witnessed");
  assert.throws(() => witness.parsePictureTextWitness(cpuWitness, V045), /Bridge source pins differ/);
  assert.equal(capture.parsePictureTextCapture(cpuCapture).status, cpuCapture.status);
  assert.throws(() => capture.parsePictureTextCapture({ ...cpuCapture, pack: { ...cpuCapture.pack, parentPackSha256: V045 } }), /Attention source\/pack pins differ/);

  /* The verdicts: each certifies its own cockpit-taps pack; a 3cb2c28a take keeps its 2026-09-27 certification. */
  const take = { packageId: prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, revisionId: `${prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_I2V_SOURCE_SHA256}`, tapsVerified: true, arms: ["deaf"], memoryPolicy: "studio", decodedPlanesSha256: null };
  const now = verdicts.labPrismCertification({ ...take, tapsPackSha256: V045 }), then = verdicts.labPrismCertification({ ...take, tapsPackSha256: V034 });
  assert.equal(now.video.standing, "observational"); assert.match(now.video.reason, /verdict file sha256 ee71217031f1/);
  assert.equal(now.audio.standing, "observational", "the 2026-11-11 i2v gate passed with scope video+audio");
  assert.equal(then.video.standing, "observational"); assert.match(then.video.reason, /verdict file sha256 7f3fb8d115b9/);
  assert.equal(verdicts.labPrismCertification({ ...take, tapsPackSha256: "f".repeat(64) }).video.standing, "unverified-observation");
  for (const source of verdicts.LAB_PRISM_VERDICT_SOURCES) {
    const bytes = readFileSync(source.path);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256, source.path);
    assert.equal(bytes.length, source.bytes, source.path);
  }

  /* The retained-evidence POST re-runs only the settle recorder, only for a known succeeded attention Run. */
  const post = (id, query = "") => POST({ nextUrl: new URL(`http://127.0.0.1/api/lab/runs/${id}/prism/attention${query}`) }, { params: Promise.resolve({ id }) });
  assert.equal((await post("not-a-run")).status, 400);
  assert.equal((await post("8f690971-d422-483b-ac01-9561bc186793", "?force=1")).status, 400);
  assert.equal((await post("8f690971-d422-483b-ac01-9561bc186793")).status, 404, "an isolated test database holds no such Run");
});
