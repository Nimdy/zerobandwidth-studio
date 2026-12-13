/**
 * A PRISM TAKE'S TENSORS GO INTO ITS RECEIPT, RE-HASHED, AND COME BACK OUT
 * ONLY AS THOSE BYTES (2026-09-27, Visualize v2 #1 and C4).
 *
 * Through the real admission saga, the real worker (ComfyUI and the GPU
 * stubbed at the worker's own seams), the real Lab adapter and receipt ledger,
 * and a tap folder written by the REAL cockpit-taps pack
 * (comfy-nodes/tests/make_tap_session.py samples a tiny LTXAV through
 * CockpitLatentTap around CockpitObservingGuider with DEAF on, then runs
 * CockpitTapManifest), so the cockpit reads what the pack really writes:
 *
 *  1. the manifest node's history declaration does not confuse the one video
 *     output, and at settle the receipt gains `measurements:lab-bench:v1`
 *     (the decoded-planes digest) and `measurements:cockpit-taps:v1` naming
 *     every tensor file by the SHA the cockpit computed itself;
 *  2. a tensor file changed after the pack hashed it is named as a problem,
 *     never adopted as verified;
 *  3. a prism take with no tap folder (the pack was not loaded) records WHY
 *     as a failed measurement and still settles: evidence about a take never
 *     decides whether the take is adopted;
 *  4. the pixels route serves a tap only as the bytes the receipt names: 200
 *     and an immutable ETag, 304 on it, 400 for a path the receipt does not
 *     list (a traversal included), 409 when the bytes changed, 410 when
 *     retention removed them;
 *  5. the untapped Lab fork's take gets the digest too, and no taps event;
 *  6. each prism receipt's `observational` label names its own lane's gate
 *     (its twin, its break-test, `--lane`), so an i2v PASS never reads as
 *     covering the a2v lane; and, per stream (`observationalStreams`,
 *     prism-parity/v3), a PASS scoped to video never reads as covering the
 *     audio tensors (tests/lab-prism-parity-harness.test.mjs ties the scope
 *     words to the harness's own), and on the a2v lane, whose clip carries
 *     the song rather than the sampler's audio, no PASS does.
 *
 * Break-tested 2026-09-27: letting `readLabPrismTaps` trust the manifest's
 * own SHA instead of re-hashing each file adopts the changed file as
 * verified and fails test 2; serving a tap without re-hashing it fails test 4
 * on the 409; making `recordLabSettleEvidence` rethrow fails test 3 (the Run
 * no longer settles); restored each time. After the review of 2026-09-27:
 * restoring the one lane-agnostic sentence (the gate named without a lane or a
 * package) fails the first test (and the pixels test, which reads its take)
 * and "a prism receipt's observational label". After the review of v3
 * (2026-09-27): giving the a2v prism's audio tensors the "video+audio" scope
 * again fails "a prism receipt's observational label" on the a2v stream.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { GEOMETRY, admit: admitTake, comfyPackNotRun, drainQueue, settle: settleTake, sha, takeClip, writeTapSession } = await import("./lab-prism-fixtures.mjs");
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const jobs = await import("@/lib/projects/gpu-job-store");
const { readGenerationReceipt } = await import("@/lib/receipts/read");
const { decodedMediaDigest } = await import("@/lib/lab/lab-decoded-planes-server");
const { labPrismTapsLimits, labPrismTapsResponse, LAB_PRISM_TAPS_EVENT_KEY } = await import("@/lib/lab/lab-prism-taps-server");
const { LAB_BENCH_EVENT_KEY, LAB_PRISM_TAPS_FAILURE_EVENT_KEY } = await import("@/lib/lab/lab-settle-evidence-server");
const route = await import("@/app/api/lab/runs/[id]/pixels/route");
const { comfyPackPython } = await import("./comfyui-pack-host.mjs");

const admit = async (packageId, slotValues = GEOMETRY) => (await admitTake(packageId, { slotValues })).runId;
const settle = async (runId, outputs) => ({ outcome: await settleTake(runId, outputs) });

const eventOf = (runId, eventKey) => readGenerationReceipt(runId).history.find((event) => event.eventKey === eventKey) ?? null;
const tapsValue = (runId) => eventOf(runId, LAB_PRISM_TAPS_EVENT_KEY)?.payload.measurements[0].value ?? null;
const tapRoot = (runId) => path.join(process.env.COMFY_OUTPUT_DIR, "cockpit-taps", runId);

let adopted = null;

test("a prism take settles with its decoded-planes digest and every tap tensor re-hashed into its receipt", async () => {
  await drainQueue();
  const runId = await admit(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, { ...GEOMETRY, prismArmDeaf: 1 });
  const declared = writeTapSession(runId);
  if (declared === null) {
    comfyPackNotRun("the adoption of a tap folder the real pack wrote");
    await drainQueue();
    return;
  }
  const clip = await takeClip(runId);
  const { outcome } = await settle(runId, {
    "1001": { images: [clip], animated: [true] },
    /* The manifest node's declaration, exactly as the pack returned it: JSON and safetensors, never a video. */
    "1230": declared.ui,
  });
  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(runId).status, "succeeded");

  const receipt = readGenerationReceipt(runId);
  const outputs = receipt.artifacts.outputs.filter((binding) => binding.state === "present");
  assert.equal(outputs.length, 1, "one declared output, the clip");
  const clipSha = outputs[0].identity.sha256;

  const bench = eventOf(runId, LAB_BENCH_EVENT_KEY);
  assert.equal(bench?.state, "present");
  assert.equal(bench.payload.artifactSha256, clipSha, "bound to the take the receipt holds");
  const expected = await decodedMediaDigest(path.join(process.env.COMFY_OUTPUT_DIR, clip.subfolder, clip.filename));
  const [planes, audio] = bench.payload.measurements;
  assert.equal(planes.name, "decodedPlanesSha256");
  assert.equal(planes.value.sha256, expected.video.sha256);
  assert.equal(planes.value.frames, 25);
  assert.equal(audio.value.sha256, expected.audio.sha256);

  const taps = eventOf(runId, LAB_PRISM_TAPS_EVENT_KEY);
  assert.equal(taps?.state, "present");
  assert.equal(taps.payload.artifactSha256, clipSha);
  const value = taps.payload.measurements[0].value;
  assert.equal(value.cockpitVerified, true, value.cockpitProblems.join("; "));
  assert.deepEqual(value.cockpitProblems, []);
  assert.equal(value.packVerified, true);
  assert.deepEqual(value.arms, ["deaf"]);
  const tensorEntries = declared.ui.cockpit_taps.filter((entry) => entry.kind === "tensor");
  assert.equal(value.files.length, tensorEntries.length, "every tensor the pack declared");
  for (const entry of tensorEntries) {
    const file = value.files.find((candidate) => candidate.path === `${entry.subfolder.replace(/^cockpit-taps\//, "")}/${entry.filename}`);
    assert.ok(file, `${entry.subfolder}/${entry.filename} is in the receipt`);
    const bytes = await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, entry.subfolder, entry.filename));
    assert.equal(file.sha256, sha(bytes), "the SHA is the file's own");
    assert.equal(file.sha256, entry.sha256, "and the pack's");
  }
  const manifestEntry = declared.ui.cockpit_taps.find((entry) => entry.kind === "manifest");
  assert.equal(value.manifest.sha256, manifestEntry.sha256, "the manifest file is bound too");
  assert.ok(value.streams.some((stream) => stream.stream === "arm-deaf" && stream.armKind === "intervention"));
  assert.ok(value.streams.some((stream) => stream.stream === "tap"));
  assert.equal(value.totalBytes, value.files.reduce((sum, file) => sum + file.bytes, 0));
  const limits = taps.payload.measurements[0].visibilityLimits;
  assert.match(limits.observational, /^Not observational until the i2v lane's own parity gate \(scripts\/lab-prism-parity\.py --lane i2v\)/);
  /* Per stream (prism-parity/v3): the adopted receipt itself says a PASS scoped to video covers no audio tensor. */
  assert.deepEqual(limits.observationalStreams.video.coveredByScopes, ["video", "video+audio"]);
  assert.deepEqual(limits.observationalStreams.audio.coveredByScopes, ["video+audio"]);
  assert.deepEqual(limits.gate, { lane: "i2v", twin: "ltx25-lab-i2v-two-stage", prism: prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, breakTest: prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID, package: prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID });
  adopted = { runId, value };
});

test("a tensor changed after the pack hashed it is named, never adopted as verified", async () => {
  await drainQueue();
  const runId = await admit(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID);
  const declared = writeTapSession(runId);
  if (declared === null) {
    comfyPackNotRun("the changed-tensor check on a tap folder the real pack wrote");
    await drainQueue();
    return;
  }
  const victim = declared.ui.cockpit_taps.find((entry) => entry.kind === "tensor" && entry.stream === "arm-real");
  const file = path.join(process.env.COMFY_OUTPUT_DIR, victim.subfolder, victim.filename);
  const bytes = await fs.readFile(file);
  bytes[bytes.length - 1] ^= 0xff;
  await fs.writeFile(file, bytes);
  const { outcome } = await settle(runId, { "1001": { images: [await takeClip(runId)], animated: [true] }, "1230": declared.ui });
  assert.equal(outcome, "settled");
  const value = tapsValue(runId);
  assert.equal(value.cockpitVerified, false);
  assert.ok(
    value.cockpitProblems.some((problem) => problem.includes(victim.filename) && /does not re-hash/.test(problem)),
    value.cockpitProblems.join("; "),
  );
});

test("a prism take with no tap folder records why, and still settles", async () => {
  await drainQueue();
  const runId = await admit(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID);
  const { outcome } = await settle(runId, { "1001": { images: [await takeClip(runId)], animated: [true] } });
  assert.equal(outcome, "settled");
  assert.equal(jobs.getJob(runId).status, "succeeded", "evidence about the take does not decide its adoption");
  assert.equal(eventOf(runId, LAB_PRISM_TAPS_EVENT_KEY), null);
  const failed = eventOf(runId, LAB_PRISM_TAPS_FAILURE_EVENT_KEY);
  assert.equal(failed?.state, "failed");
  assert.match(failed.payload.reason, /no manifest\.json under cockpit-taps\/.*the pack did not run in this prompt/);
  assert.equal(eventOf(runId, LAB_BENCH_EVENT_KEY)?.state, "present", "the digest is still measured");
});

test("the pixels route serves a tap only as the bytes the receipt names", async () => {
  if (!adopted && comfyPackPython() === null) {
    comfyPackNotRun("serving the taps the first test would have adopted");
    return;
  }
  assert.ok(adopted, "the first test adopted a take");
  const { runId, value } = adopted;
  const file = value.files.find((entry) => entry.stream === "arm-deaf");
  const absolute = path.join(tapRoot(runId), ...file.path.split("/").slice(1));
  const ask = (kind, extra = "") => {
    const url = `http://cockpit.test/api/lab/runs/${runId}/pixels?kind=${kind}${extra}`;
    return route.GET(Object.assign(new Request(url), { nextUrl: new URL(url) }), { params: Promise.resolve({ id: runId }) });
  };

  const listing = await ask("taps");
  assert.equal(listing.status, 200);
  const body = await listing.json();
  assert.equal(body.files.length, value.files.length);
  assert.ok(body.files.every((entry) => entry.onDisk === true));

  const served = await ask("tap", `&path=${encodeURIComponent(file.path)}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("etag"), `"${file.sha256}"`);
  assert.equal(sha(Buffer.from(await served.arrayBuffer())), file.sha256);
  assert.equal((await labPrismTapsResponse(runId, "tap", file.path, `"${file.sha256}"`)).status, 304);

  assert.equal((await ask("tap", `&path=${encodeURIComponent(`${runId}/stage1/../../etc/passwd`)}`)).status, 400, "a traversal is not a listed path");
  assert.equal((await ask("tap", `&path=${encodeURIComponent(`${runId}/stage1/arm-deaf/eval-999.safetensors`)}`)).status, 400, "nor is a file the receipt never saw");
  assert.equal((await ask("tap")).status, 400, "a tap needs its path");

  const original = await fs.readFile(absolute);
  const changed = Buffer.from(original);
  changed[changed.length - 1] ^= 0x01;
  await fs.writeFile(absolute, changed);
  const tampered = await ask("tap", `&path=${encodeURIComponent(file.path)}`);
  assert.equal(tampered.status, 409, "bytes that no longer re-hash are not served");
  await fs.rm(absolute);
  const pruned = await ask("tap", `&path=${encodeURIComponent(file.path)}`);
  assert.equal(pruned.status, 410);
  assert.match((await pruned.json()).error, /prunes the oldest tap folders past its budget/);
  const relisted = await (await ask("taps")).json();
  assert.equal(relisted.files.find((entry) => entry.path === file.path).onDisk, false, "the listing marks it pruned");
  await fs.writeFile(absolute, original);

  assert.equal((await labPrismTapsResponse(randomUUID(), "taps", null, null)).status, 404, "a Run with no taps in its receipt");
});

test("a prism receipt's observational label names its OWN lane's gate: an i2v PASS never reads as covering the a2v lane", () => {
  const i2v = labPrismTapsLimits(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID);
  const a2v = labPrismTapsLimits(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID);
  assert.match(a2v.observational, /the a2v lane's own parity gate \(scripts\/lab-prism-parity\.py --lane a2v\)/);
  assert.match(a2v.observational, /ltx25-lab-prism-a2v decode to the same planes as its untapped twin ltx25-a2v/);
  assert.match(a2v.observational, /break-test ltx25-lab-prism-a2v-breaktest not to\. A verdict for another lane or package covers nothing here\./);
  assert.doesNotMatch(a2v.observational, /i2v|ltx25-lab-i2v-two-stage/, "the a2v label names nothing of the i2v gate");
  assert.doesNotMatch(i2v.observational, /a2v/, "and the other way round");
  assert.equal(a2v.gate.lane, "a2v");
  for (const breakTest of [prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID, prism.LTX25_LAB_PRISM_A2V_BREAKTEST_PACKAGE_ID]) {
    assert.match(labPrismTapsLimits(breakTest).observational, /^Never observational: .* is the (i2v|a2v) lane's parity-gate break-test/, breakTest);
  }
  assert.equal(labPrismTapsLimits("ltx25-lab-i2v-two-stage").gate, null, "a package in no gate is certified by none");
  assert.match(i2v.observational, /a PASS scoped "video" covers the video tensors alone and says NOTHING about the audio tensors/, "the sentence says what a video-only PASS covers");
  /* The a2v clip's audio is the song (LoadAudio, TrimAudioDuration, CreateVideo): its gate's audio digest cannot see the taps. */
  assert.match(a2v.observational, /NO verdict of this gate covers the audio tensors, whatever its scope, because the a2v lane's clip carries its input song/);
  assert.deepEqual(a2v.observationalStreams.audio.coveredByScopes, [], "no verdict covers the a2v audio tensors");
  assert.deepEqual(i2v.observationalStreams.audio.coveredByScopes, ["video+audio"], "the i2v fork's only under a video+audio PASS");
  assert.deepEqual(a2v.observationalStreams.video.coveredByScopes, ["video", "video+audio"], "the a2v video tensors are covered as the i2v fork's are");
  assert.deepEqual(labPrismTapsLimits(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID), a2v, "deterministic per package: a replay of adoption appends nothing new");
});

test("the untapped Lab fork's take gets the digest and no taps event", async () => {
  await drainQueue();
  const runId = await admit("ltx25-lab-i2v-two-stage");
  const { outcome } = await settle(runId, { "1001": { images: [await takeClip(runId)], animated: [true] } });
  assert.equal(outcome, "settled");
  assert.equal(eventOf(runId, LAB_BENCH_EVENT_KEY)?.state, "present");
  assert.equal(eventOf(runId, LAB_PRISM_TAPS_EVENT_KEY), null);
  assert.equal(eventOf(runId, LAB_PRISM_TAPS_FAILURE_EVENT_KEY), null, "an untapped package is not asked for taps");
});
