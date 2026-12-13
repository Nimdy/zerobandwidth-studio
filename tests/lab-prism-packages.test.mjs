/**
 * THE PRISM'S PACKAGES ARE LAB PACKAGES, IN EVERY REGISTRY A LAB PACKAGE NEEDS
 * (2026-09-27, Visualize v2 #1).
 *
 * AGENTS.md: "a new lane must be in three registries, and the gate checks none
 * of them". For a SHOT lane those are CANDIDATE_RECIPES, ACCEPTED_LTX_PACKAGE_IDS
 * and the catalog. A Lab package is deliberately in neither shot registry
 * (tests/lab-package-not-shot-selectable.test.mjs holds that for these three
 * too); its three are the catalog (sovereign, execution), the Lab's mode
 * registry and the host scope. This checks all three for every prism package,
 * and then drives the real admission saga, which is what actually refuses a
 * package missing from any of them:
 *
 *  - an arm is a named value (0 or 1) that binds its own switch, and the Lab
 *    fork, which has no arms, refuses one by name;
 *  - the audio-to-video lanes take a start picture AND a song, in that order,
 *    staged whole, and admission refuses a slice that would run past the end
 *    of the song (ComfyUI's trim clamps and the model would invent the tail),
 *    with the production lane's own `ltxAudioSliceRefusal`.
 *
 * Break-tested 2026-09-27: deleting the `refuseAudioSlicePastSong` call in
 * lib/lab/lab-run-server.ts admits the overrunning slice and fails the song
 * test; letting `resolveInputs` compare against the engine's single
 * `inputMediaKind` again refuses every song ("Input 2 is a song") and fails it
 * too; emptying the i2v prism engine's package list in LAB_MODES fails the
 * registry, offer, arm and song tests; restored each time. After the review
 * of prism-parity/v3: setting the a2v gate's `clipAudioFromSampler` true fails
 * the template trace (its clip audio reads CreateVideo <- TrimAudioDuration <-
 * LoadAudio, the song); restored.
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
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const inputs = await import("@/lib/lab/lab-inputs-server");
const modes = await import("@/lib/lab/lab-modes");
const bindings = await import("@/lib/lab/lab-package-bindings");
const jobs = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");
const { workflowPackageHosts, workflowPackagesHostRefusal } = await import("@/lib/system/hardware/workflow-hosts");
const { resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");

const NO_KICK = { ensureWorker: () => undefined, hardwareProfileId: () => "dgx-spark" };
const GEOMETRY = { width: 1920, height: 1088, durationSeconds: 1, fps: 24 };

const entryOf = (id) => WORKFLOW_CATALOG_MANIFEST.find((entry) => entry.id === id);
const revision = (id) => `${id}@sha256:${entryOf(id).expectedRawSha256}`;
const candidateGraph = (runId) => readGenerationReceipt(runId).links["submitted-graph"].latestEvent.payload.candidateGraph;

async function picture(rgb) {
  const bytes = await sharp({ create: { width: 64, height: 36, channels: 3, background: rgb } }).png().toBuffer();
  return inputs.storeLabImageBytes(new Uint8Array(bytes), "image/png");
}

/** A real WAV of `seconds` of tone, uploaded the way the route uploads one: streamed. */
async function song(seconds, frequency = 440) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, `song-${frequency}-${seconds}.wav`);
  await execFileP(await resolveFfmpeg(), ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${frequency}:sample_rate=48000:duration=${seconds}`, file], { timeout: 30_000 });
  const bytes = await fs.readFile(file);
  return inputs.storeLabAudioStream(new Blob([bytes]).stream(), "audio/wav");
}

const PARENTS = {
  [prism.LTX25_LAB_PRISM_T2V_PACKAGE_ID]: "ltx25-lab-t2v-two-stage",
  [prism.LTX25_LAB_PRISM_T2V_BREAKTEST_PACKAGE_ID]: "ltx25-lab-t2v-two-stage",
  [prism.LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID]: "ltx25-lab-t2v-two-stage-adapter",
  [prism.LTX25_LAB_PRISM_T2V_ADAPTER_BREAKTEST_PACKAGE_ID]: "ltx25-lab-t2v-two-stage-adapter",
  [prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID]: "ltx25-lab-i2v-two-stage",
  [prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID]: "ltx25-lab-i2v-two-stage",
  [prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID]: "ltx25-a2v",
  [prism.LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID]: "ltx25-a2v",
};

test("every prism package is in the catalog, the Lab's mode registry and the host scope, and binds on the Spark alone", () => {
  assert.deepEqual([...prism.LTX25_LAB_PRISM_PACKAGE_IDS].sort(), Object.keys(PARENTS).sort());
  for (const packageId of prism.LTX25_LAB_PRISM_PACKAGE_IDS) {
    const entry = entryOf(packageId);
    assert.ok(entry, `${packageId} is in the catalog`);
    assert.equal(entry.operationalStatus, "sovereign", packageId);
    assert.equal(entry.artifactRole, "execution", packageId);
    assert.equal(entry.format, "api", packageId);
    assert.equal(entry.provenanceClass, "fork", packageId);
    assert.deepEqual(entry.modelManifest, entryOf(PARENTS[packageId]).modelManifest, `${packageId} loads its parent's weights`);
    assert.match(entry.sourceProvenance.label, /cockpit-taps/, `${packageId} says it needs the node pack`);
    assert.deepEqual(workflowPackageHosts(packageId), ["dgx-spark"], `${packageId} is Spark-only`);
    assert.ok(modes.labPackageIds().includes(packageId), `${packageId} is offered by the Lab`);
    const placed = modes.labEngineForPackage(packageId.includes("-t2v-") ? "t2v" : "i2v", packageId);
    assert.ok(placed, `${packageId} has an image-to-video engine`);
    const bound = bindings.labPackageBinding(packageId.includes("-t2v-") ? "t2v" : "i2v", packageId);
    assert.ok("binding" in bound, `${packageId}: ${bound.refusal ?? ""}`);
    assert.equal(bound.binding.guardianEngine, "ltx");
    assert.ok(workflowPackagesHostRefusal(placed.engine.label, [packageId], "rtx5090"), `${packageId} is refused on the 5090`);
    assert.equal(workflowPackagesHostRefusal(placed.engine.label, [packageId], "dgx-spark"), null);
  }
  const a2v = bindings.labPackageBinding("i2v", prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID).binding;
  assert.deepEqual(a2v.inputs, [
    { slotId: "referenceImage", role: "start-image", mediaKind: "image" },
    { slotId: "audioReference", role: "song-slice", mediaKind: "audio" },
  ], "a start picture, then the song, as ltx25-a2v declares them");
  const production = bindings.labPackageBinding("i2v", "ltx25-a2v").binding;
  assert.deepEqual(production.inputs, a2v.inputs, "the untapped control binds the same inputs");
  assert.deepEqual(bindings.labPackageBinding("i2v", prism.LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID).binding.inputs, a2v.inputs, "and so does its break-test");
});

test("every prism package belongs to exactly one lane's gate, whose twin, prism and break-test are all Lab-runnable on the Spark", () => {
  const lanes = prism.LAB_PRISM_GATES.map((gate) => gate.lane);
  assert.deepEqual(lanes, ["i2v", "a2v", "t2v", "t2v-adapter"]);
  for (const packageId of prism.LTX25_LAB_PRISM_PACKAGE_IDS) {
    const owners = prism.LAB_PRISM_GATES.filter((gate) => gate.prism === packageId || gate.breakTest === packageId);
    assert.equal(owners.length, 1, `${packageId} is in exactly one gate`);
    assert.equal(prism.labPrismGateFor(packageId), owners[0]);
  }
  for (const gate of prism.LAB_PRISM_GATES) {
    assert.equal(PARENTS[gate.prism], gate.twin, `${gate.lane}: the twin is the prism's own parent`);
    assert.equal(PARENTS[gate.breakTest], gate.twin, `${gate.lane}: and the break-test's`);
    for (const packageId of [gate.twin, gate.prism, gate.breakTest]) {
      assert.ok("binding" in bindings.labPackageBinding(packageId.includes("-t2v-") ? "t2v" : "i2v", packageId), `${gate.lane}: ${packageId} is admitted by the Lab`);
    }
  }
  assert.equal(prism.labPrismGateFor("ltx25-lab-i2v-two-stage"), null, "an untapped twin belongs to no gate as a prism");
});

/*
 * Where the clip's sound comes from, followed by link from CreateVideo's `audio` input: the sampler's
 * audio (LTXVSeparateAVLatent output 1, through LTXVAudioVAEDecode) or a loaded song passed through.
 * The parity gate compares audio only in the first case, so the gate's fact is read off the graphs.
 */
function clipAudioSource(graph, packageId) {
  const creates = Object.entries(graph).filter(([, node]) => node.class_type === "CreateVideo");
  assert.equal(creates.length, 1, `${packageId}: one CreateVideo`);
  const route = [`${creates[0][0]} CreateVideo`];
  let link = creates[0][1].inputs.audio;
  while (Array.isArray(link)) {
    const [id, output] = link;
    const node = graph[String(id)];
    route.push(`${id} ${node.class_type}[${output}]`);
    if (node.class_type === "LTXVSeparateAVLatent") return { sampled: output === 1, route: route.join(" <- ") };
    if (node.class_type === "LoadAudio") return { sampled: false, route: route.join(" <- ") };
    link = node.inputs.audio ?? node.inputs.samples;
  }
  return assert.fail(`${packageId}: CreateVideo's audio reaches neither the sampler nor a loaded song: ${route.join(" <- ")}`);
}

test("each gate's clipAudioFromSampler is what its three graphs say: the i2v fork's clip carries the sampled audio, the a2v lane's the song", async () => {
  for (const gate of prism.LAB_PRISM_GATES) {
    for (const packageId of [gate.twin, gate.prism, gate.breakTest]) {
      const graph = JSON.parse(await fs.readFile(path.join("templates", `${packageId}.json`), "utf8"));
      const { sampled, route } = clipAudioSource(graph, packageId);
      assert.equal(sampled, gate.clipAudioFromSampler, `${gate.lane}: ${packageId}'s clip audio is ${route}`);
    }
  }
  assert.deepEqual(prism.LAB_PRISM_GATES.map((gate) => [gate.lane, gate.clipAudioFromSampler]), [["i2v", true], ["a2v", false], ["t2v", true], ["t2v-adapter", true]]);
});

test("the Spark's offer shows each prism with every arm off at House, and the break-test with NEGATIVE on", () => {
  const i2v = bindings.labModeOffers("dgx-spark").find((offer) => offer.mode === "i2v");
  const houseOf = (engineId, inputCount) => {
    const engine = i2v.engines.find((candidate) => candidate.id === engineId);
    assert.ok(engine?.offeredHere, `${engineId} is offered on the Spark: ${engine?.refusal ?? "missing"}`);
    return Object.fromEntries(engine.packages[inputCount].slots.map((slot) => [slot.id, slot.house]));
  };
  const observed = houseOf("ltx-lab-prism", 1);
  const broken = houseOf("ltx-lab-prism-breaktest", 1);
  const song = houseOf("ltx-lab-prism-a2v", 2);
  const songBroken = houseOf("ltx-lab-prism-a2v-breaktest", 2);
  for (const arm of prism.LAB_PRISM_ARMS) {
    assert.equal(observed[arm.slotId], 0, `${arm.slotId} is off at House`);
    assert.equal(song[arm.slotId], 0, `${arm.slotId} is off at House on a2v`);
    assert.equal(broken[arm.slotId], arm.arm === "negative" ? 1 : 0, `${arm.slotId} on the break-test`);
    assert.equal(songBroken[arm.slotId], arm.arm === "negative" ? 1 : 0, `${arm.slotId} on the a2v break-test`);
  }
  assert.equal(song.audioStartSeconds, 0);
  const upstream = i2v.engines.find((candidate) => candidate.id === "ltx-lab");
  assert.ok(!upstream.packages[1].slots.some((slot) => slot.id.startsWith("prismArm")), "the Lab fork shows no arm");
  assert.equal(bindings.labModeOffers("rtx5090").find((offer) => offer.mode === "i2v").engines.find((engine) => engine.id === "ltx-lab-prism").offeredHere, false);
});

test("an arm is a named 0 or 1 that binds its own switch; any other value, or an arm on the Lab fork, is refused by name", async () => {
  const start = await picture({ r: 10, g: 200, b: 30 });
  const base = {
    mode: "i2v",
    packageId: prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID,
    expectedRevision: revision(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID),
    prompt: "a kettle begins to whistle",
    inputs: [start.sha256],
    seeds: [424242],
  };
  const [deaf] = await lab.admitLabRuns(contract.parseLabRunRequest({ ...base, slotValues: { ...GEOMETRY, prismArmDeaf: 1 } }), NO_KICK);
  const graph = candidateGraph(deaf.runId);
  assert.equal(graph["1210"].inputs.value, 1, "DEAF's switch is on");
  for (const id of ["1211", "1212", "1213", "1214"]) assert.equal(graph[id].inputs.value, 0, `${id} left out binds House (off)`);
  assert.equal(graph["1022"].class_type, "CockpitObservingGuider");
  assert.equal(graph["1109"].inputs.noise_seed, 42, "the fork's own stage-2 seed, as its twin binds it");
  assert.equal(graph["1025"].inputs.noise_seed, 424242);
  assert.equal(jobs.getJob(deaf.runId).payload.engine, "ltx");

  const before = jobs.listActiveWorkflowPackageJobs().length;
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({ ...base, slotValues: { ...GEOMETRY, prismArmDeaf: 2 } }), NO_KICK),
    /Prism arm: DEAF must be one of: off, on/,
  );
  await assert.rejects(
    lab.admitLabRuns(contract.parseLabRunRequest({
      ...base,
      packageId: "ltx25-lab-i2v-two-stage",
      expectedRevision: revision("ltx25-lab-i2v-two-stage"),
      slotValues: { ...GEOMETRY, prismArmDeaf: 1 },
    }), NO_KICK),
    /declares no slot for prismArmDeaf/,
  );
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "a refusal leaves no Run");
});

test("the audio-to-video lanes take a picture and a song in that order, and a slice past the end of the song is refused", async () => {
  const start = await picture({ r: 70, g: 20, b: 120 });
  const track = await song(3);
  assert.equal(track.mediaKind, "audio");
  assert.ok(track.seconds > 2.9 && track.seconds < 3.1, `the song's decoded length is measured (${track.seconds})`);
  const request = (packageId, extra = {}) => contract.parseLabRunRequest({
    mode: "i2v",
    packageId,
    expectedRevision: revision(packageId),
    prompt: "the bass drops",
    inputs: [start.sha256, track.sha256],
    slotValues: { ...GEOMETRY, audioStartSeconds: 0.5 },
    seeds: [424242],
    ...extra,
  });
  for (const packageId of ["ltx25-a2v", prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID]) {
    const [run] = await lab.admitLabRuns(request(packageId), NO_KICK);
    const graph = candidateGraph(run.runId);
    assert.equal(graph["1301"].inputs.start_index, 0.5, `${packageId}: the slice starts where it was asked to`);
    assert.match(graph["1300"].inputs.audio, new RegExp(`song-slice-0-${track.sha256}\\.wav$`), `${packageId}: LoadAudio reads the Run's own staged song`);
    assert.match(graph["1000"].inputs.image, new RegExp(`start-image-0-${start.sha256}\\.png$`));
    const staged = readGenerationReceipt(run.runId).artifacts.inputs.map((binding) => [binding.role, binding.mediaKind, binding.identity?.sha256]);
    assert.deepEqual(staged.sort(), [["song-slice", "audio", track.sha256], ["start-image", "image", start.sha256]].sort(), `${packageId}: both inputs are receipted by bytes`);
  }
  const before = jobs.listActiveWorkflowPackageJobs().length;
  /* 2.5 s + the 25-frame take the graph renders at 24 fps (1.04 s) runs past the 3 s song. */
  await assert.rejects(
    lab.admitLabRuns(request(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, { slotValues: { ...GEOMETRY, audioStartSeconds: 2.5 } }), NO_KICK),
    /starts at 2\.50s and runs 1\.04s, which is past the end of/,
  );
  await assert.rejects(
    lab.admitLabRuns(request(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, { inputs: [track.sha256, start.sha256] }), NO_KICK),
    /Input 1 is a song; this engine takes a picture there/,
  );
  await assert.rejects(
    lab.admitLabRuns(request(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, { inputs: [start.sha256] }), NO_KICK),
    /takes 2 inputs, in order: a picture, a song; the request carries 1/,
  );
  await assert.rejects(
    lab.admitLabRuns(request(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, { inputs: [track.sha256], slotValues: GEOMETRY }), NO_KICK),
    /Input 1 is a song; this engine takes a picture there/,
    "a song is never a start picture",
  );
  assert.equal(jobs.listActiveWorkflowPackageJobs().length, before, "no refused request left a Run");
});

test("a song upload is kept only when it decodes to audio, and the Lab's tools will not cut one", async () => {
  await assert.rejects(inputs.storeLabAudioStream(new Blob([new Uint8Array([1, 2, 3, 4])]).stream(), "audio/wav"), /could not be decoded as audio/);
  await assert.rejects(inputs.storeLabAudioStream(new Blob([new Uint8Array([1])]).stream(), "text/plain"), /Upload an MP3, WAV, FLAC/);
  const track = await song(1, 660);
  const stored = await inputs.resolveLabInput(track.sha256);
  assert.equal(stored.mediaKind, "audio");
  const { resolveLabSource } = await import("@/lib/lab/lab-sources-server");
  await assert.rejects(resolveLabSource({ kind: "upload", sha256: track.sha256 }), /is a song; the Lab's tools take a picture or a clip/);
});
