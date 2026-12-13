/**
 * THE TWO LIP-SYNC LAB FORKS OF THE a2v LANE, THROUGH THE REAL ADMISSION SAGA
 * (2026-11-23, lip-sync U4 and U5).
 *
 * Against the real catalog, templates, Lab input store, adapter registry,
 * ledger and receipts (ComfyUI unreachable, the worker never kicked):
 *
 *  - `ltx25-lab-a2v-modality` takes a start picture and a song or line, in
 *    that order, like `ltx25-a2v`; its stage-1 modality scale binds node 2301
 *    and only there, its House is the template's reference 3, and a scale
 *    outside 1-10 is refused by name, as is the scale on the production lane,
 *    which declares no such slot;
 *  - `ltx25-lab-a2v-adapter` binds a registered adapter at node 2201 on BOTH
 *    guiders with the line frozen as on its parent, and a Run whose words do
 *    not call the adapter's trigger is refused, never patched: the Lab adds
 *    nothing to the words;
 *  - both forks keep the a2v door: a slice that would run past the end of the
 *    song is refused before any Run exists.
 *
 * Break-tested 2026-11-23, each restored: removing the modalityScale rule
 * from the Image -> Video mode's artist slots refuses the scale ("does not let
 * the artist set") and fails the first test; making
 * `labAdapterAdmissionRefusal` answer null admits the a2v adapter Run without
 * its trigger and fails the second; deleting the `refuseAudioSlicePastSong`
 * call admits the overrunning slice and fails the third.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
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
const adapterStore = await import("@/lib/adapters/adapter-store");
const { adapterLocator, adapterLoraName } = await import("@/lib/adapters/adapter-registry");
const { LTX25_LAB_A2V_MODALITY_PACKAGE_ID } = await import("@/lib/comfy/ltx25-lab-packages");
const { LTX25_LAB_A2V_ADAPTER_PACKAGE_ID } = await import("@/lib/comfy/ltx25-lab-adapter-packages");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 1, fps: 24 };
const MODALITY = LTX25_LAB_A2V_MODALITY_PACKAGE_ID;
const ADAPTER = LTX25_LAB_A2V_ADAPTER_PACKAGE_ID;

const revision = (id) => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === id);
  return `${entry.id}@sha256:${entry.expectedRawSha256}`;
};
const candidateGraph = (runId) => readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload.candidateGraph;

async function picture(rgb) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

/** A real WAV of `seconds` of tone, streamed in the way the Lab's route stores a line. */
async function line(seconds, frequency) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, `line-${frequency}-${seconds}.wav`);
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${frequency}:sample_rate=48000:duration=${seconds}`, file], { timeout: 30_000 });
  return inputs.storeLabAudioStream(new Blob([await fs.readFile(file)]).stream(), "audio/wav");
}

/** One registered candidate adapter (trigger "bndwdth"), the shape the adapter import writes; registered once per process. */
const ADAPTER_SHA = "a2".repeat(32);
function registeredAdapter() {
  if (adapterStore.readAdapter(ADAPTER_SHA)) return ADAPTER_SHA;
  const at = "2026-11-23T12:00:00.000Z";
  adapterStore.insertAdapter({
    sha256: ADAPTER_SHA,
    byteLength: 327_287_760,
    locator: adapterLocator(ADAPTER_SHA),
    subject: "Bandwidth",
    engineFamily: "ltx25-22b",
    baseSha256: "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b",
    trigger: "bndwdth",
    licence: "ltx-2.x-community",
    state: "candidate",
    stateReason: "imported",
    stateChangedAt: at,
    provenance: { path: "ai-toolkit/runs/a2v-test/a2v-test.safetensors", trainingRunId: "a2v-test", checkpointStep: 30, datasetSha256: null, recipeSha256: null },
    header: { headerLength: 132040, tensors: 960, ranks: [32], dtypes: ["BF16"], targets: 480, audioTargets: 0, metadata: {} },
    keyMap: { source: "test", bases: [] },
    importedAt: at,
  });
  return ADAPTER_SHA;
}
const adapterValues = () => ({ adapter: adapterLoraName(registeredAdapter()), adapterStrength: 1 });

const request = (packageId, start, track, extra = {}) => contract.parseLabRunRequest({
  mode: "i2v",
  packageId,
  expectedRevision: revision(packageId),
  prompt: "The woman talks to someone just out of frame.",
  inputs: [start.sha256, track.sha256],
  slotValues: { ...GEOMETRY, audioStartSeconds: 0.25 },
  seeds: [424242],
  ...extra,
});

test("the modality fork binds a picture and a line, its scale reaches node 2301 alone, and a scale it cannot take is refused by name", async () => {
  const start = await picture({ r: 90, g: 90, b: 90 });
  const track = await line(3, 220);
  const [house] = await lab.admitLabRuns(request(MODALITY, start, track), NO_KICK);
  const houseGraph = candidateGraph(house.runId);
  assert.equal(houseGraph["2301"].class_type, "LTXVModalityGuidance");
  assert.equal(houseGraph["2301"].inputs.modality_scale, 3, "a Run that leaves the scale out binds the template's reference 3");
  assert.deepEqual(houseGraph["1022"].inputs.model, ["2301", 0], "stage 1 is guided");
  assert.deepEqual(houseGraph["1110"].inputs.model, ["1002", 0], "stage 2 is not");
  assert.equal(houseGraph["1301"].inputs.start_index, 0.25, "the slice starts where it was asked to");
  assert.match(houseGraph["1300"].inputs.audio, new RegExp(`song-slice-0-${track.sha256}\\.wav$`), "LoadAudio reads the Run's own staged line");
  assert.equal(houseGraph["1007"].inputs.text, "The woman talks to someone just out of frame.", "the words exactly as typed");
  assert.equal(jobs.getJob(house.runId).payload.engine, "ltx");
  const staged = readGenerationReceipt(house.runId).artifacts.inputs.map((binding) => [binding.role, binding.mediaKind, binding.identity?.sha256]).sort();
  assert.deepEqual(staged, [["song-slice", "audio", track.sha256], ["start-image", "image", start.sha256]].sort(), "both inputs are receipted by bytes");

  const [moved] = await lab.admitLabRuns(request(MODALITY, start, track, { slotValues: { ...GEOMETRY, audioStartSeconds: 0.25, modalityScale: 1.5 } }), NO_KICK);
  assert.equal(candidateGraph(moved.runId)["2301"].inputs.modality_scale, 1.5);

  const before = jobs.listActiveWorkflowPackageJobs().length;
  for (const scale of [0.5, 11]) {
    await assert.rejects(
      lab.admitLabRuns(request(MODALITY, start, track, { slotValues: { ...GEOMETRY, audioStartSeconds: 0.25, modalityScale: scale } }), NO_KICK),
      /Stage-1 modality guidance \(a2v\) must be between 1 and 10/,
      `scale ${scale}`,
    );
  }
  await assert.rejects(
    lab.admitLabRuns(request("ltx25-a2v", start, track, { slotValues: { ...GEOMETRY, audioStartSeconds: 0.25, modalityScale: 3 } }), NO_KICK),
    /declares no slot for modalityScale/,
    "the production lane has no modality node to bind",
  );
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "a refusal leaves no Run");
});

test("the adapter fork binds a registered adapter on both guiders with the line frozen, and words without its trigger are refused", async () => {
  const start = await picture({ r: 40, g: 60, b: 80 });
  const track = await line(3, 330);
  const sha256 = registeredAdapter();
  const slotValues = { ...GEOMETRY, audioStartSeconds: 0.25, ...adapterValues() };
  const [admitted] = await lab.admitLabRuns(request(ADAPTER, start, track, { prompt: "bndwdth talks to someone just out of frame, her lips shaping each word.", slotValues }), NO_KICK);
  const graph = candidateGraph(admitted.runId);
  assert.deepEqual(graph["2201"].inputs, { lora_name: `cockpit/${sha256}.safetensors`, strength_model: 1, model: ["1002", 0] });
  assert.deepEqual(graph["1022"].inputs.model, ["2201", 0]);
  assert.deepEqual(graph["1110"].inputs.model, ["2201", 0]);
  assert.deepEqual(graph["1020"].inputs.audio_latent, ["1305", 0], "stage 1 hears the frozen line");
  assert.deepEqual(graph["1107"].inputs.audio_latent, ["1307", 0], "and so does stage 2");
  assert.equal(graph["1007"].inputs.text, "bndwdth talks to someone just out of frame, her lips shaping each word.", "nothing added to the words");
  const manifest = jobs.getJob(admitted.runId).payload.modelManifest;
  assert.deepEqual(manifest.artifacts.at(-1).uses, [{ nodeId: "2201", classType: "LoraLoaderModelOnly", input: "lora_name" }], "the adapter's bytes are in this Run's manifest");
  assert.equal(manifest.artifacts.at(-1).sha256, sha256);

  const before = jobs.listActiveWorkflowPackageJobs().length;
  await assert.rejects(
    lab.admitLabRuns(request(ADAPTER, start, track, { prompt: "The woman talks to someone just out of frame.", slotValues }), NO_KICK),
    /answers to "bndwdth", and your words do not contain it as a word of its own/,
    "the trigger is required in the words, never appended",
  );
  await assert.rejects(
    lab.admitLabRuns(request(ADAPTER, start, track, { prompt: "bndwdth talks.", slotValues: { ...GEOMETRY, audioStartSeconds: 0.25 } }), NO_KICK),
    /choose a registered adapter/,
    "the fork renders only with an adapter",
  );
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "a refusal leaves no Run");
});

test("both forks keep the a2v door: a slice past the end of the song or line is refused before any Run exists", async () => {
  const start = await picture({ r: 120, g: 30, b: 30 });
  const track = await line(3, 440);
  const before = jobs.listActiveWorkflowPackageJobs().length;
  for (const packageId of [MODALITY, ADAPTER]) {
    const who = packageId === ADAPTER ? adapterValues() : {};
    const words = { prompt: "bndwdth talks to someone just out of frame." };
    /* 2.5 s + the 25-frame take the graph renders at 24 fps (1.04 s) runs past the 3 s line. */
    await assert.rejects(
      lab.admitLabRuns(request(packageId, start, track, { ...words, slotValues: { ...GEOMETRY, audioStartSeconds: 2.5, ...who } }), NO_KICK),
      /starts at 2\.50s and runs 1\.04s, which is past the end of/,
      packageId,
    );
    await assert.rejects(
      lab.admitLabRuns(request(packageId, start, track, { ...words, inputs: [track.sha256, start.sha256], slotValues: { ...GEOMETRY, audioStartSeconds: 0.25, ...who } }), NO_KICK),
      /Input 1 is a song; this engine takes a picture there/,
      `${packageId}: the picture comes first`,
    );
  }
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no refused request left a Run");
});
