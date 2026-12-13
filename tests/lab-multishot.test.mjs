/**
 * NATIVE MULTI-SHOT, PHASE 1 (2026-12-09): the Generation Lab's multi-shot lane
 * (lib/comfy/ltx25-lab-multishot-packages.ts, lib/lab/lab-multishot.ts).
 *
 * Held here, against the real code, the real catalog and templates, real
 * receipts and the isolated ledger; no GPU, no ComfyUI, no worker:
 *  - the plan places each shot at the latent frame the KJ node writes it to
 *    (index // 8), and refuses an off-grid, out-of-order or too-late start, a
 *    wrong number of starts and a shot count outside 2-4, by name, clamping
 *    nothing (break: drop the `raw <= before` or the `lastLatent - 1` check);
 *  - each template on disk is exactly its derivation from the bridge's bytes,
 *    and the derivation refuses a parent of any other shape;
 *  - each package is in the catalog (sovereign, its hash the bytes'), in the
 *    i2v mode's multi-shot engine by picture count, and on the Spark alone;
 *  - an admitted Run's COMPILED graph carries the count, every still's link,
 *    strength 0.8, shot 1 at frame 0 and each later shot at the artist's frame
 *    on BOTH inserts (1017 and 1106), the stage-2 frame derived from the
 *    stage-1 one, and the prompt's exact bytes;
 *  - a Run whose cuts the plan refuses is refused at the Lab's door before
 *    anything is admitted (break: drop the refuseMultishotOutsideTake call from
 *    admitOne: the out-of-order and too-late Runs are then admitted, since the
 *    slot rules alone check only the grid and the 20 s ceiling).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const sharp = (await import("sharp")).default;
const { resetRuntimePolicyCache } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const jobs = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { LAB_MODES } = await import("@/lib/lab/lab-modes");
const { workflowPackageHosts, workflowPackageRunsOn } = await import("@/lib/system/hardware/workflow-hosts");
const multishot = await import("@/lib/lab/lab-multishot");
const packages = await import("@/lib/comfy/ltx25-lab-multishot-packages");
const derive = await import("../scripts/derive-lab-multishot-templates.mjs");

const TEMPLATES = path.resolve(import.meta.dirname, "..", "templates");
const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
/* 5 s at 24 fps: 1 + floor(120 / 8) x 8 = 121 frames, 16 latent frames (0..15). */
const GEOMETRY = { width: 1024, height: 576, durationSeconds: 5, fps: 24 };
const PROMPT = "Shot 1: she opens the door.  Cut to shot 2: the hall, empty;\nshot 3 — café neon, 夜.";
const sha = (text) => createHash("sha256").update(text).digest("hex");

const revision = (id) => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
};
const candidateGraph = (runId) => readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload.candidateGraph;

async function picture(rgb) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}
async function stills(count) {
  const made = [];
  for (let k = 0; k < count; k += 1) made.push(await picture({ r: 40 * (k + 1), g: 200 - 40 * k, b: 90 }));
  return made;
}

const request = (count, pictures, starts, extra = {}) => contract.parseLabRunRequest({
  mode: "i2v",
  packageId: packages.LTX25_LAB_MULTISHOT_PACKAGE_IDS[count],
  expectedRevision: revision(packages.LTX25_LAB_MULTISHOT_PACKAGE_IDS[count]),
  prompt: PROMPT,
  inputs: pictures.map((entry) => entry.sha256),
  slotValues: { ...GEOMETRY, ...starts },
  seeds: [424242],
  ...extra,
});

/* ---------------------------------------------------------------- the plan */

test("the plan places each shot at the latent frame the node writes it to, with its own length", () => {
  const planned = multishot.planLabMultishot({ durationSeconds: 5, fps: 24, startFrames: [40, 80] }, 3);
  assert.ok(!("refusal" in planned), planned.refusal);
  assert.equal(planned.frames, 121);
  assert.deepEqual(
    planned.shots.map((shot) => [shot.shot, shot.startFrame, shot.latentIndex, shot.frames]),
    [[1, 0, 0, 40], [2, 40, 5, 40], [3, 80, 10, 41]],
    "shot 1 at frame 0; every start is index // 8; the last shot runs to the take's end",
  );
  assert.deepEqual(planned.shots.map((shot) => shot.startSeconds), [0, 40 / 24, 80 / 24]);
  /* The last start that leaves a latent frame after it: (16 - 1 - 1) x 8 = 112 on a 121-frame take. */
  const latest = multishot.planLabMultishot({ durationSeconds: 5, fps: 24, startFrames: [112] }, 2);
  assert.deepEqual(latest.shots.map((shot) => [shot.startFrame, shot.latentIndex, shot.frames]), [[0, 0, 112], [112, 14, 9]]);
  /* Four shots on the model's 20 s ceiling at 24 fps: 481 frames. */
  const long = multishot.planLabMultishot({ durationSeconds: 20, fps: 24, startFrames: [120, 240, 360] }, 4);
  assert.deepEqual([long.frames, ...long.shots.map((shot) => shot.latentIndex)], [481, 0, 15, 30, 45]);
});

test("the plan refuses each wrong start by name, and clamps or rounds nothing", () => {
  const refusal = (startFrames, shots, length = { durationSeconds: 5, fps: 24 }) => {
    const planned = multishot.planLabMultishot({ ...length, startFrames }, shots);
    assert.ok("refusal" in planned, `expected a refusal for ${JSON.stringify([startFrames, shots, length])}`);
    return planned.refusal;
  };
  assert.match(refusal([44], 2), /^Shot 2 starts at frame 44, which is not on the model's 8-frame grid \(its still would land at frame 40\)\. Choose 40 or 48\.$/);
  assert.match(refusal([40, 40], 3), /^Shot 3 starts at frame 40, not after shot 2's start \(frame 40\)\.$/);
  assert.match(refusal([48, 40], 3), /^Shot 3 starts at frame 40, not after shot 2's start \(frame 48\)\.$/);
  assert.match(refusal([120], 2), /^Shot 2 starts at frame 120, too late for a 121-frame take: the last start that leaves the shot frames of its own is frame 112\.$/);
  assert.match(refusal([40.5], 2), /^Shot 2's start must be a whole frame number\.$/);
  assert.match(refusal(["40"], 2), /^Shot 2's start must be a whole frame number\.$/);
  assert.match(refusal([undefined], 2), /^Shot 2's start must be a whole frame number\.$/);
  assert.match(refusal([40], 3), /^3 shots need 2 start frames \(shots 2 to 3\); 1 were given\.$/);
  assert.match(refusal([], 1), /2 to 4 shots, one still each; 1 were given/);
  assert.match(refusal([8, 16, 24, 32], 5), /2 to 4 shots, one still each; 5 were given/);
  assert.match(refusal([40], 2, { durationSeconds: 5, fps: 23.976 }), /whole-number frame rate/);
  assert.match(refusal([40], 2, { durationSeconds: 0, fps: 24 }), /needs its length/);
});

/* ---------------------------------------------------------------- the templates */

test("each template on disk is exactly its derivation from the bridge's bytes", async () => {
  const parentText = await fs.readFile(path.join(TEMPLATES, derive.MULTISHOT_PARENT), "utf8");
  for (const { count, file } of derive.MULTISHOT_TEMPLATES) {
    const onDisk = await fs.readFile(path.join(TEMPLATES, file), "utf8");
    assert.equal(sha(onDisk), sha(derive.deriveMultishotTemplateText(parentText, count)), file);
    const graph = JSON.parse(onDisk);
    for (const insert of ["1017", "1106"]) {
      const node = graph[insert].inputs;
      assert.equal(graph[insert].class_type, "LTXVImgToVideoInplaceKJ");
      assert.equal(node.num_images, String(count), `${file} ${insert}`);
      for (let k = 1; k <= count; k += 1) {
        assert.deepEqual(node[`num_images.image_${k}`], [derive.MULTISHOT_PREPROCESS[k], 0]);
        assert.equal(node[`num_images.strength_${k}`], 0.8);
        assert.equal(node[`num_images.index_${k}`], 24 * (k - 1), "the template's own frames: 0, 24, 48, 72 (each latent-exact)");
      }
      assert.equal(node[`num_images.image_${count + 1}`], undefined, "no input past the count");
    }
    /* Shots 3-4 load, resize and preprocess on copies of the bridge's shot-2 path, relinked to their own nodes. */
    for (let k = 3; k <= count; k += 1) {
      assert.equal(graph[derive.MULTISHOT_LOAD[k]].class_type, "LoadImage");
      assert.deepEqual(graph[derive.MULTISHOT_RESIZE[k]].inputs.input, [derive.MULTISHOT_LOAD[k], 0]);
      assert.deepEqual(graph[derive.MULTISHOT_PREPROCESS[k]].inputs.image, [derive.MULTISHOT_RESIZE[k], 0]);
      assert.deepEqual({ ...graph[derive.MULTISHOT_RESIZE[k]].inputs, input: null }, { ...graph["1210"].inputs, input: null }, "the same resize literals as shot 2's");
    }
    /* Every other node is the bridge's, byte for byte. */
    const parent = JSON.parse(parentText);
    const added = new Set(["1300", "1310", "1318", "1400", "1410", "1418"]);
    const changed = Object.keys(graph).filter((id) => !added.has(id) && JSON.stringify(graph[id]) !== JSON.stringify(parent[id]));
    assert.deepEqual(changed.sort(), ["1017", "1106"], file);
    assert.deepEqual(Object.keys(graph).filter((id) => !Object.hasOwn(parent, id)).sort(), [...added].filter((id) => Number(id[1]) <= count).sort());
  }
});

test("the derivation refuses a parent of any other shape, and a picture count outside 2-4", async () => {
  const parentText = await fs.readFile(path.join(TEMPLATES, derive.MULTISHOT_PARENT), "utf8");
  const altered = (edit) => { const graph = JSON.parse(parentText); edit(graph); return JSON.stringify(graph); };
  assert.throws(() => derive.deriveMultishotTemplateText(altered((graph) => { graph["1017"].inputs.num_images = "3"; }), 2), /node 1017 inserts 3 images, not the bridge's 2/);
  assert.throws(() => derive.deriveMultishotTemplateText(altered((graph) => { graph["1106"].inputs["num_images.index_2"] = 96; }), 3), /node 1106's index_2 is not the bridge's -1/);
  assert.throws(() => derive.deriveMultishotTemplateText(altered((graph) => { graph["1106"].class_type = "LTXVImgToVideoInplace"; }), 2), /node 1106 is LTXVImgToVideoInplace, not LTXVImgToVideoInplaceKJ/);
  assert.throws(() => derive.deriveMultishotTemplateText(altered((graph) => { graph["1300"] = graph["1200"]; }), 3), /the parent already has a node 1300/);
  assert.throws(() => derive.deriveMultishotTemplateText(parentText, 1), /1 pictures: the Lab's multi-shot graphs carry 2 to 4/);
  assert.throws(() => derive.deriveMultishotTemplateText(parentText, 5), /5 pictures/);
});

/* ---------------------------------------------------------------- the registries */

test("each package is in the catalog, in the multi-shot engine by picture count, and on the Spark alone", async () => {
  const engine = LAB_MODES.i2v.engines.find((candidate) => candidate.id === "ltx-lab-multishot");
  assert.deepEqual(engine.packagesByInputCount, [null, null, "ltx25-lab-i2v-multishot-2", "ltx25-lab-i2v-multishot-3", "ltx25-lab-i2v-multishot-4"]);
  assert.deepEqual(engine.inputRoles, ["start-image", "shot-2-image", "shot-3-image", "shot-4-image"]);
  assert.equal(engine.multishot, true);
  for (const count of [2, 3, 4]) {
    const id = packages.LTX25_LAB_MULTISHOT_PACKAGE_IDS[count];
    const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
    assert.equal(entry.operationalStatus, "sovereign", id);
    assert.equal(entry.expectedRawSha256, sha(await fs.readFile(path.join(TEMPLATES, `${id}.json`))), `${id}: the pinned hash is the bytes'`);
    assert.deepEqual(workflowPackageHosts(id), ["dgx-spark"]);
    assert.equal(workflowPackageRunsOn(id, "rtx-5090"), false);
    /* Each later shot has a still, a resize and a start on each insert; the bridge's end-picture slots are gone. */
    const slots = Object.fromEntries(entry.declaredSlots.map((slot) => [slot.id, slot.path.join(" ")]));
    for (let k = 2; k <= 4; k += 1) {
      assert.equal(slots[`shot${k}StartFrame`], k <= count ? `1017 inputs num_images.index_${k}` : undefined, `${id} shot ${k}`);
      assert.equal(slots[`shot${k}StartFrameStage2`], k <= count ? `1106 inputs num_images.index_${k}` : undefined);
      assert.equal(slots[`shot${k}Image`], k <= count ? `1${k}00 inputs image` : undefined);
    }
    for (const gone of ["endImage", "endReferenceLongestSide", "endFrameStrength"]) assert.equal(slots[gone], undefined, `${id} has no ${gone}`);
  }
});

/* ---------------------------------------------------------------- the door */

test("an admitted multi-shot Run's compiled graph writes every still at its shot's frame on both stages", async () => {
  for (const count of [2, 3, 4]) {
    const pictures = await stills(count);
    const starts = Object.fromEntries([[2, 40], [3, 72], [4, 104]].filter(([k]) => k <= count).map(([k, frame]) => [`shot${k}StartFrame`, frame]));
    const [admitted] = await lab.admitLabRuns(request(count, pictures, starts), NO_KICK);
    const job = jobs.getJob(admitted.runId);
    assert.equal(job.status, "queued");
    const bound = Object.fromEntries(job.payload.bindings.map((binding) => [binding.slotId, binding.value]));
    assert.equal(sha(bound.prompt), sha(PROMPT), "the paragraph is bound as typed");
    const graph = candidateGraph(admitted.runId);
    const expected = [0, 40, 72, 104].slice(0, count);
    for (const insert of ["1017", "1106"]) {
      const node = graph[insert].inputs;
      assert.equal(node.num_images, String(count));
      assert.deepEqual(Array.from({ length: count }, (_, i) => node[`num_images.index_${i + 1}`]), expected, `${count} shots, ${insert}`);
      assert.deepEqual(Array.from({ length: count }, (_, i) => node[`num_images.strength_${i + 1}`]), Array(count).fill(0.8));
      assert.deepEqual(Array.from({ length: count }, (_, i) => node[`num_images.image_${i + 1}`]), [["1018", 0], ["1218", 0], ["1318", 0], ["1418", 0]].slice(0, count));
    }
    for (let k = 2; k <= count; k += 1) assert.equal(bound[`shot${k}StartFrameStage2`], bound[`shot${k}StartFrame`], "stage 2 is derived from the artist's stage-1 frame");
    const promptSlot = WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === packages.LTX25_LAB_MULTISHOT_PACKAGE_IDS[count]).declaredSlots.find((slot) => slot.id === "prompt");
    assert.equal(sha(promptSlot.path.reduce((value, segment) => value[segment], graph)), sha(PROMPT), "the compiled graph carries the paragraph's exact bytes");
    /* Every still is the Run's own, content-addressed, each in its shot's role and LoadImage. */
    const receipt = readGenerationReceipt(admitted.runId);
    const byRole = Object.fromEntries(receipt.artifacts.inputs.map((binding) => [binding.role, binding.identity.sha256]));
    assert.deepEqual(["start-image", "shot-2-image", "shot-3-image", "shot-4-image"].slice(0, count).map((role) => byRole[role]), pictures.map((entry) => entry.sha256));
    const loads = ["1000", "1200", "1300", "1400"].slice(0, count).map((id) => graph[id].inputs.image);
    assert.equal(new Set(loads).size, count, "each shot loads its own file");
    /* Each later still is resized like shot 1's. */
    for (let k = 2; k <= count; k += 1) assert.equal(graph[`1${k}10`].inputs["resize_type.longer_size"], graph["1010"].inputs["resize_type.longer_size"]);
  }
});

test("cuts the plan refuses are refused at the Lab's door by name, and nothing is admitted", async () => {
  const pictures = await stills(3);
  const queued = () => jobs.listActiveWorkflowPackageJobs().length;
  const before = queued();
  const refused = async (starts, pattern) => {
    await assert.rejects(lab.admitLabRuns(request(3, pictures, starts), NO_KICK), (error) => {
      assert.equal(error.status, 400);
      assert.match(error.message, pattern);
      return true;
    });
  };
  /* The door's own refusals: the slot rules pass these (on the grid, under 20 s). */
  await refused({ shot2StartFrame: 80, shot3StartFrame: 40 }, /^Shot 3 starts at frame 40, not after shot 2's start \(frame 80\)\.$/);
  await refused({ shot2StartFrame: 40, shot3StartFrame: 120 }, /^Shot 3 starts at frame 120, too late for a 121-frame take/);
  /* The slot rules' own: off the grid, missing (no default), and a knob the package does not declare. */
  await refused({ shot2StartFrame: 44, shot3StartFrame: 80 }, /Shot 2 starts at frame/);
  await refused({ shot2StartFrame: 40 }, /Shot 3 starts at frame: explicitly choose a value/);
  await refused({ shot2StartFrame: 40, shot3StartFrame: 80, shot4StartFrame: 104 }, /declares no slot for shot4StartFrame/);
  await refused({ shot2StartFrame: 40, shot3StartFrame: 80, shot2StartFrameStage2: 48 }, /shot2StartFrameStage2/);
  /* Picture counts the engine has no graph for. */
  await assert.rejects(lab.admitLabRuns(request(3, pictures.slice(0, 2), { shot2StartFrame: 40, shot3StartFrame: 80 }), NO_KICK), /takes 3/);
  assert.equal(queued(), before, "nothing was admitted");
});
