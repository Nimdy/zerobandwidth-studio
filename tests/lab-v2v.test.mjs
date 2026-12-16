/**
 * VIDEO → VIDEO ON ANY CLIP (plan step 10).
 *
 * Driven through the real planner, the real chain orchestrator, the real Lab
 * admission saga (compiled against the real templates and catalog) and the
 * real ffmpeg, on synthetic clips in the isolated output root. No GPU: a
 * window's Run is admitted into the real ledger and then settled by the test.
 *
 * Held here, break-tested 2026-09-26:
 *  - the words a window's COMPILED GRAPH binds are exactly the typed bytes;
 *    the effect's trained word is a hint and is never inserted (break:
 *    prepend the trigger to the chain's prompt in lab-v2v-server);
 *  - a silent clip is accepted through a derived copy with a silent track, the
 *    source's and the copy's digests are both recorded, and the result stays
 *    silent (break: skip the derived copy, and the cut refuses the clip);
 *  - the pre-render plan counts windows and latent positions against the
 *    ceiling, and refuses an empty instruction;
 *  - while the ceiling is unmeasured (2026-12-09, its own 32,640 positions) a
 *    whole clip is refused and only a first-window-only job runs, its one Run
 *    admitted at the Lab's door as the watched window.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { fileSha256, writeClip } from "./lab-media-fixtures.mjs";

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const v2v = await import("@/lib/lab/lab-v2v-server");
const chains = await import("@/lib/lab/lab-chain-server");
const chainStore = await import("@/lib/lab/lab-chain-store");
const tools = await import("@/lib/lab/lab-tools-server");
const lab = await import("@/lib/lab/lab-run-server");
const inputs = await import("@/lib/lab/lab-inputs-server");
const media = await import("@/lib/lab/lab-media-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { compileWorkflowPackage } = await import("@/lib/comfy/workflow-package-server");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

const templatesDir = path.resolve(import.meta.dirname, "..", "templates");
const { LAB_MODES } = await import("@/lib/lab/lab-modes");
/* The two chain tests hold the words and the silent track, not the ceiling: they run under it as measured, whatever its status today. */
const MEASURED = { ...LAB_MODES.v2v.latentCeiling, status: "measured" };
const AS_MEASURED = { ceiling: () => MEASURED };
const REAL_ADMIT = (request) => lab.admitLabRuns(request, {
  latentCeiling: (mode) => (mode === "v2v" ? MEASURED : LAB_MODES[mode].latentCeiling),
  ensureWorker: () => undefined,
  hardwareProfileId: () => "dgx-spark",
  compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }),
});
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
/* Words a composer would "fix", and no trained word at all. */
const WORDS = "  The street, soft as a memory;\nkeep the lamp — café neon, 夜.  ";

async function upload(options) {
  const clip = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "clip.mp4", ...options });
  const stored = await inputs.storeLabVideoFile(clip.path, "mp4");
  return { clip, stored, source: { kind: "upload", sha256: stored.sha256 } };
}

function startWithoutLoop(input) {
  return tools.startLabChain({ ...input, start: () => undefined });
}

test("a window's compiled graph binds exactly the typed words; the trained word is a hint, never inserted", async () => {
  const { source } = await upload({ frames: 25 });
  const request = { source, engineId: "deblur", prompt: WORDS, shortSide: 544, loraStrength: 1, seed: 1234 };
  const plan = await v2v.planLabV2v(request, AS_MEASURED);
  assert.equal(plan.refusal, null, plan.refusal ?? "");
  assert.equal(plan.engine.triggerHint, "DEBLUR", "the trained word is offered as a hint");
  assert.equal(plan.prompt.sha256, sha(WORDS));
  assert.equal(plan.windows.length, 1, "25 frames is 8n+1: one pass");

  const chain = await v2v.admitLabV2v({ ...request, planSha256: plan.planSha256 }, { ...AS_MEASURED, start: startWithoutLoop });
  let admitted = null;
  await chains.runLabChain(chain.chainId, {
    admit: async (labRequest) => {
      const result = await REAL_ADMIT(labRequest);
      admitted = result[0].runId;
      return result;
    },
    /* The test is the worker: the Run is stopped once it is queued, so the chain ends without a GPU. */
    getJob: (id) => ({ ...jobs.getJob(id), status: "stopped" }),
    sleep: async () => undefined,
    pollMs: 0,
  });
  assert.ok(admitted, "the window was admitted through the real Lab saga");
  const job = jobs.getJob(admitted);
  assert.equal(job.resourceType, "lab-run");
  assert.equal(job.payload.intent.mode, "v2v");
  assert.equal(job.payload.package.artifactId, "ltx25-ic-lora-deblur", "House: the production graph");
  const receipt = readGenerationReceipt(admitted);
  const graph = receipt.links["submitted-graph"].latestEvent.payload.candidateGraph;
  const slot = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === "ltx25-ic-lora-deblur").declaredSlots.find((entry) => entry.id === "prompt");
  let bound = graph;
  for (const segment of slot.path) bound = bound[segment];
  assert.equal(sha(bound), sha(WORDS), "the compiled graph's prompt is the typed bytes: no DEBLUR, no trim");
  assert.equal(bound.includes("DEBLUR"), false);
  assert.equal(chainStore.readLabChainForWorker(chain.chainId).status, "stopped");

  /* An empty instruction is refused: the Lab never fills the box for you. */
  const empty = await v2v.planLabV2v({ ...request, prompt: "   " });
  assert.match(empty.refusal, /Type the instruction/);
  assert.equal(empty.planSha256, null);
});

test("a silent clip runs through a derived copy with a silent track, both digests recorded, and the result stays silent", async () => {
  const { clip, stored, source } = await upload({ frames: 25, audio: false });
  const request = { source, engineId: "deblur", prompt: "DEBLUR the street.", shortSide: 544, loraStrength: 1, seed: 7 };
  const plan = await v2v.planLabV2v(request, AS_MEASURED);
  assert.equal(plan.silentSource, true);
  assert.deepEqual(plan.outputSize, { width: 960, height: 544 });
  const chain = await v2v.admitLabV2v({ ...request, planSha256: plan.planSha256 }, { ...AS_MEASURED, start: startWithoutLoop });

  /* The "model's" output: the window's frames at the generation size, with the audio the graph round-trips. */
  const windowOut = await writeClip({ subfolder: `lab-test/${randomUUID()}`, filename: "window_00001_.mp4", width: 960, height: 544, frames: 25, audio: true });
  const admitted = [];
  await chains.runLabChain(chain.chainId, {
    admit: async (labRequest) => {
      const runId = randomUUID();
      admitted.push({ runId, labRequest });
      return [{ runId, status: "queued", seed: 7, packageId: labRequest.packageId }];
    },
    getJob: (id) => ({ id, status: "succeeded", stopRequested: false, lastError: null }),
    readRun: (id) => ({ runId: id, output: { ref: windowOut.ref, sha256: windowOut.sha256, byteLength: windowOut.byteLength, mediaKind: "video" } }),
    sleep: async () => undefined,
    pollMs: 0,
  });
  const done = chainStore.readLabChainForWorker(chain.chainId);
  assert.equal(done.status, "completed", done.error ?? "");
  assert.equal(done.source.input.sha256, stored.sha256, "the source's digest");
  assert.ok(done.result.derivedSilent, "the derived copy's digest");
  assert.notEqual(done.result.derivedSilent.sha256, stored.sha256);
  const cut = await inputs.resolveLabInput(admitted[0].labRequest.inputs[0]);
  assert.ok((await media.probeLabVideo(cut.path)).audioCodec, "the window was cut from the copy that has a track");
  assert.equal(admitted[0].labRequest.prompt, "DEBLUR the street.", "what was typed, trained word included because it was typed");
  const resultPath = path.join(process.env.COMFY_OUTPUT_DIR, done.result.output.ref.subfolder, done.result.output.ref.filename);
  assert.equal(await media.encodedAudioSha256(resultPath), null, "the result stays silent: the derived track is not carried");
  const probe = await media.probeLabVideo(resultPath);
  assert.deepEqual([probe.width, probe.height, probe.frames], [960, 544, 25]);
  assert.deepEqual(done.result.playable.ref, done.result.output.ref);
  assert.equal(await fileSha256(clip.path), clip.sha256, "the silent source is untouched");
  await fs.rm(path.dirname(windowOut.path), { recursive: true, force: true });
});

test("the pre-render plan counts windows and latent positions against the ceiling; while it is unmeasured only the watched first window runs", async () => {
  const { source } = await upload({ frames: 130 });
  const base = { source, engineId: "deblur-crf12", prompt: "sharp", shortSide: 1088, loraStrength: 1.2, seed: 3 };
  /* 1088 was refused outright under the production ceiling (25 frames a pass); its own ceiling is one 121-frame window there. */
  const plan = await v2v.planLabV2v(base, AS_MEASURED);
  assert.equal(plan.refusal, null, plan.refusal ?? "");
  assert.equal(plan.engine.packageId, "ltx25-ic-lora-deblur-crf12", "the CRF-12 save is its own package");
  assert.equal(plan.ceiling.positions, 32640, "16 latent frames x 34 x 60");
  assert.equal(plan.windowFrames, 121);
  assert.ok(plan.windows.length > 1, "130 frames at 1088 is more than one pass");
  assert.ok(plan.largestWindowPositions <= 32640);
  assert.equal(plan.windows.at(-1).startFrame + plan.windows.at(-1).frames, 130);
  assert.equal(plan.firstWindowOnly, false);
  const first = await v2v.planLabV2v({ ...base, firstWindowOnly: true }, AS_MEASURED);
  assert.deepEqual(first.windows, [plan.windows[0]], "first window only: exactly the whole plan's first window");
  assert.notEqual(first.planSha256, plan.planSha256, "and its own plan, so Render cannot swap one for the other");

  /* Unmeasured: a whole clip is refused by name; the first window alone is admitted, through the plan and at the Lab's door. */
  const unmeasured = { ...MEASURED, status: "unmeasured" };
  const whole = await v2v.planLabV2v(base, { ceiling: () => unmeasured });
  assert.match(whole.refusal, /Video → Video's window ceiling is unmeasured \(32,640 latent positions, one watched window\)\..* only "First window only" runs; a whole clip is not admitted\./);
  assert.equal(whole.planSha256, null);
  const watched = await v2v.planLabV2v({ ...base, firstWindowOnly: true }, { ceiling: () => unmeasured });
  assert.equal(watched.refusal, null, watched.refusal ?? "");
  assert.equal(watched.windows.length, 1);
  const chain = await v2v.admitLabV2v({ ...base, firstWindowOnly: true, planSha256: watched.planSha256 }, { ceiling: () => unmeasured, start: startWithoutLoop });
  assert.equal(chain.spec.firstWindowOnly, true);
  assert.match(chain.spec.label, /· 1088px · first window$/);
  let admitted = null;
  await chains.runLabChain(chain.chainId, {
    /* The chain hands the door its scope (the watched window) as the third argument; passed on untouched. */
    admit: async (labRequest, _overrides, scope) => {
      const result = await lab.admitLabRuns(labRequest, {
        ensureWorker: () => undefined,
        hardwareProfileId: () => "dgx-spark",
        compile: (input) => compileWorkflowPackage(input, { workflowsDir: templatesDir }),
        latentCeiling: (mode) => (mode === "v2v" ? unmeasured : LAB_MODES[mode].latentCeiling),
      }, scope);
      admitted = result[0].runId;
      return result;
    },
    getJob: (id) => ({ ...jobs.getJob(id), status: "stopped" }),
    sleep: async () => undefined,
    pollMs: 0,
  });
  const settled = chainStore.readLabChainForWorker(chain.chainId);
  assert.ok(admitted, `the Lab's door admits the watched window of an unmeasured ceiling (chain ${settled.status}: ${settled.error})`);
  assert.throws(() => v2v.parseLabV2vRequest({ ...base, firstWindowOnly: "yes" }), /firstWindowOnly is true or false/);
  /* With nothing injected the plan reads the mode's own ceiling. */
  assert.deepEqual((await v2v.planLabV2v({ ...base, firstWindowOnly: true })).ceiling.status, LAB_MODES.v2v.latentCeiling.status);
  /* A size the effect was not trained at is refused by name, and so is a picture. */
  const wrongSize = await v2v.planLabV2v({ source, engineId: "deblur", prompt: "sharp", shortSide: 576, loraStrength: 1, seed: 3 });
  assert.match(wrongSize.refusal, /Deblur offers generation size 544, 704, 1088; 576 is not one of them/);
  /* The x2 upscaler's rearrange needs both latent sides even: 704 gives this 16:9 clip a 39-wide latent, 1088 a 60-wide one. */
  const odd = await v2v.planLabV2v({ source, engineId: "pixel-upscaler-x2", prompt: "sharp", shortSide: 704, loraStrength: 1, seed: 3 });
  assert.match(odd.refusal, /odd latent side/);
  const even = await v2v.planLabV2v({ source, engineId: "pixel-upscaler-x2", prompt: "sharp", shortSide: 1088, loraStrength: 1, seed: 3 }, AS_MEASURED);
  assert.equal(even.refusal, null, "an even latent passes the rearrange check, and 1088 now holds a 121-frame window");
  /* A ceiling too small for one cut window still refuses by name (the production clip effects' 8,236 at 1088). */
  const tight = await v2v.planLabV2v({ source, engineId: "pixel-upscaler-x2", prompt: "sharp", shortSide: 1088, loraStrength: 1, seed: 3 }, { ceiling: () => ({ ...MEASURED, positions: 8236 }) });
  assert.match(tight.refusal, /At 1088px one pass holds only 25 frames under the 8,236-position ceiling, too short to cut into 49-frame windows/);
});

test("with no size chosen the plan starts at the clip's own size, and the digest is the one that size names", async () => {
  const { source } = await upload({ frames: 25, width: 1216, height: 704 });
  const request = { source, engineId: "day-to-night", prompt: "change from day to night", shortSide: null, loraStrength: 1, seed: 3 };
  const plan = await v2v.planLabV2v(request, AS_MEASURED);
  assert.equal(plan.refusal, null);
  assert.deepEqual([plan.slotValues.shortSide, plan.defaultShortSide, plan.outputSize], [704, 704, { width: 1216, height: 704 }]);
  const named = await v2v.planLabV2v({ ...request, shortSide: 704 }, AS_MEASURED);
  assert.equal(named.planSha256, plan.planSha256, "the page sends the size the plan showed and the plan still matches");
  const chosen = await v2v.planLabV2v({ ...request, shortSide: 448 }, AS_MEASURED);
  assert.deepEqual([chosen.slotValues.shortSide, chosen.defaultShortSide, chosen.outputSize], [448, 704, { width: 768, height: 448 }], "the artist's own size wins");
});
