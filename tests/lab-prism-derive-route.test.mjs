/**
 * THE PRISM ROUTE DERIVES ONLY FROM TAPS THAT RE-HASH, CARRIES ITS LANE'S
 * STANDING ON EVERY ANSWER, AND SAYS NO WORDS
 * (`GET /api/lab/runs/[id]/prism`, 2026-09-27, Visualize v2 #1).
 *
 *  1. the index derives every step of every arm from the tap files, equal to
 *     the numpy reference on the committed fixture, with the real ruler beside
 *     each arm and the labels (one-step counterfactual, intervention, depiction
 *     not a decode, one seed, no song on an i2v take, DEAF deaf to the sound
 *     the model is inventing);
 *  2. one step, its map (Float32) and its depictions (ComfyUI's LTXAV preview
 *     bytes) answer exactly the reference's values, and 304 on their ETag;
 *  3. a tampered tap byte is refused (409), cold AND after the step was
 *     cached, AND after the step was cached when the tamperer set the file's
 *     mtime back (utime: only the change time, the inode and the device
 *     notice); a pruned file answers 410; a stage, step, arm or picture the
 *     take did not record is a 400; nothing is derived from the untouched
 *     steps' neighbours that changed;
 *  4. the standing is the lane verdict's, per take: a revision the verdict does
 *     not certify is an "unverified observation", an a2v take stands on the a2v
 *     verdict (there DEAF is deaf to your song, the song may be drawn and the
 *     audio is never certified), the break-test is never observational, and
 *     the ETag moves when the standing does; a receipt whose adoption could
 *     not re-hash its tensors (cockpitVerified: false) is an unverified
 *     observation, whatever else matches; another memory policy too; and per
 *     ARM: an arm the gate never ran is "unverified observation (arm not
 *     exercised by the parity gate)" on the index, and on its step, map and
 *     depiction's X-Prism-Standing, and the take's real pass then stands only
 *     on its own decoded planes being the gate twin's;
 *  5. while the derivation's selftest fails, nothing is derived (500);
 *  6. a real prism take (admitted through the real saga, its taps written by
 *     the REAL cockpit-taps pack and adopted into its real receipt) answers
 *     through the route, and its prompt never appears in any answer.
 *
 * Break-tested 2026-09-27, each restored after: serving a cached step without
 * checking its files' stamps fails test 3 on the warm 409; `readLabPrismTapBytes`
 * skipping its re-hash fails test 3 on the cold 409; dropping
 * `requireSelftest` fails test 5; building the standing from a fixed
 * "observational" fails test 4. And 2026-09-28 (review of b761dcea):
 * `labPrismTapStampHolds` without the change time fails test 3 on the
 * utime-restored flip; `tapsVerified: true` in place of the receipt's
 * `cockpitVerified` fails the adoption re-hash test; an arm's step, map and
 * depiction carrying the real pass's X-Prism-Standing fails the per-arm test;
 * dropping the memory-policy comparison fails test 4.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs, readFileSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

process.env.COMFY_URL = "http://127.0.0.1:9";
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { GEOMETRY, admit: admitTake, comfyPackNotRun, drainQueue, settle: settleTake, takeClip, writeTapSession } = await import("./lab-prism-fixtures.mjs");
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const server = await import("@/lib/lab/lab-prism-derive-server");
const derive = await import("@/lib/lab/viz/prism-derive");
const route = await import("@/app/api/lab/runs/[id]/prism/route");

const FIXTURE = "tests/fixtures/lab-prism-derive";
const expected = JSON.parse(readFileSync(path.join(FIXTURE, "expected.json"), "utf8"));
const PACK = "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8";
const PRISM_REVISION = `${prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_I2V_SOURCE_SHA256}`;
const SIGMAS = [1, 0.7, 0.4, 0];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const tapRoot = () => path.join(process.env.COMFY_OUTPUT_DIR, "cockpit-taps");

/** A session laid out exactly as cockpit-taps lays one out, from the fixture's files, and the receipt value adoption would write for it. */
async function session(arms = ["deaf"]) {
  const runId = randomUUID();
  const files = [];
  for (const arm of ["real", ...arms]) {
    for (const k of [0, 1, 2]) {
      const bytes = await fs.readFile(path.join(FIXTURE, `${arm === "real" ? "real" : "arm"}-eval-00${k}.safetensors`));
      const relative = `${runId}/stage1/arm-${arm}/eval-00${k}.safetensors`;
      await fs.mkdir(path.join(tapRoot(), path.dirname(relative)), { recursive: true });
      await fs.writeFile(path.join(tapRoot(), relative), bytes);
      files.push({
        path: relative, sha256: sha(bytes), bytes: bytes.length, label: "stage1", stream: `arm-${arm}`, step: k, eval: k, sigma: SIGMAS[k], arm,
        tensors: { "pred/video": { dtype: "float32", shape: [1, 128, 3, 2, 3] }, "pred/audio": { dtype: "float32", shape: [1, 8, 6, 4] } },
      });
    }
  }
  const stream = (arm) => ({ label: "stage1", stream: `arm-${arm}`, kind: "guider", arm, evals: 3, fileCount: 3, sigmas: SIGMAS, seed: 424242, complete: true });
  const value = {
    schema: "cockpit-taps/v1", session: runId, pack: { name: "cockpit-taps", sha256: PACK }, packVerified: true, cockpitVerified: true,
    cockpitProblems: [], arms, streams: [...arms.map(stream), stream("real")], files, retentionMaxBytes: 1024,
  };
  return { runId, value, file: (arm, k) => path.join(tapRoot(), `${runId}/stage1/arm-${arm}/eval-00${k}.safetensors`) };
}

const take = (overrides = {}) => ({ packageId: prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, revisionId: PRISM_REVISION, width: 96, height: 64, memoryPolicy: "studio", decodedPlanesSha256: null, ...overrides });
const depsFor = (s, takeOverrides = {}, more = {}) => ({
  readTaps: (id) => (id === s.runId ? { artifactSha256: "c".repeat(64), value: s.value } : null),
  readTake: () => take(takeOverrides),
  ...more,
});
const ask = (s, query = {}, deps = depsFor(s), ifNoneMatch = null) =>
  server.labPrismDeriveResponse(s.runId, { kind: "index", stage: null, step: null, arm: null, of: null, ...query }, ifNoneMatch, deps);
const near = (actual, wanted, what, tolerance = 1e-6) => {
  if (wanted === null) return assert.equal(actual, null, what);
  assert.ok(Math.abs(actual - wanted) <= tolerance * Math.max(1, Math.abs(wanted)), `${what}: ${actual} against ${wanted}`);
};
const floats = async (response) => {
  const bytes = new Uint8Array(await response.arrayBuffer());
  const view = new DataView(bytes.buffer);
  return Array.from({ length: bytes.length / 4 }, (_, i) => view.getFloat32(4 * i, true));
};

test("the index derives every step of every arm from the taps, with the real ruler beside it and the labels", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session();
  const response = await ask(s);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal(response.headers.get("cache-control"), "private, no-cache");
  const body = await response.json();
  assert.equal(body.lane, "i2v");
  assert.equal(body.schema, "prism-derivation/v1");
  assert.deepEqual(body.problems, []);
  assert.equal(body.standing.video.standing, "observational");
  assert.equal(body.standing.audio.label, "not certified: LTX audio does not reproduce run to run");
  assert.equal(body.verdict.verdictFile.sha256, "7f3fb8d115b9d73677c9692c67cce6f9581938843c9b6ea7db290cb11952a1f7");
  assert.equal(body.labels.oneStep, "one-step counterfactual on the real take");
  assert.equal(body.labels.depiction, "depiction (latent2rgb), not a decode");
  assert.match(body.labels.depictionFrameZero, /^latent frame 0 holds the take's first frame alone/);
  assert.match(body.labels.seed, /one take at one seed \(stage1 424242\): a one-seed result until it holds on a second/);
  assert.equal(body.labels.song.drawn, false, "no song is drawn under an i2v take");
  assert.deepEqual(body.arms.map((arm) => [arm.arm, arm.tag, arm.oneStep]), [["deaf", "intervention", "one-step counterfactual on the real take"]]);
  assert.match(body.arms[0].meaning, /^deaf to the sound the model is inventing/);
  const [stage] = body.stages;
  assert.equal(stage.stage, "stage1");
  assert.deepEqual(stage.grid, { frames: 3, height: 2, width: 3 });
  assert.deepEqual(stage.cellPixels, { width: 32, height: 32 });
  assert.deepEqual(stage.sigmas, SIGMAS);
  for (const [k, step] of stage.steps.entries()) {
    const want = expected.steps[k];
    assert.equal(step.sigma, SIGMAS[k]);
    assert.equal(step.sigmaNext, SIGMAS[k + 1]);
    near(step.ruler.intoStep, want.ruler.intoStep, `step ${k} ruler into`);
    near(step.ruler.outOfStep, want.ruler.outOfStep, `step ${k} ruler out of`);
    const deaf = step.arms.deaf;
    near(deaf.relL2, want.relL2, `step ${k} relL2`);
    near(deaf.audioRel, want.audioRel, `step ${k} audioRel`);
    assert.equal(deaf.audioStanding, "not certified: LTX audio does not reproduce run to run");
    near(deaf.channelConstant.normShare, want.channelConstant.normShare, `step ${k} channel constant`);
    near(deaf.map.max, want.map.max, `step ${k} map max`);
    near(deaf.direction.intoStep, want.direction.intoStep, `step ${k} direction into`);
    deaf.perLatentFrame.forEach((value, t) => near(value, want.perLatentFrame[t], `step ${k} frame ${t}`));
  }
});

test("one step, its token map and its depictions answer the reference's values, and 304 on their ETag", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session();
  const step = await ask(s, { kind: "step", stage: "stage1", step: "1", arm: "deaf" });
  assert.equal(step.status, 200, await step.clone().text());
  assert.equal(step.headers.get("x-prism-standing"), "observational (parity gate PASS, video)");
  assert.equal(step.headers.get("x-prism-one-step"), "one-step counterfactual on the real take");
  const body = await step.json();
  near(body.relL2, expected.steps[1].relL2, "relL2");
  assert.equal(body.sources.arm.path, `${s.runId}/stage1/arm-deaf/eval-001.safetensors`);
  assert.equal(body.sources.previousReal.path, `${s.runId}/stage1/arm-real/eval-000.safetensors`);
  assert.deepEqual(body.grid, { frames: 3, height: 2, width: 3 });

  const map = await ask(s, { kind: "map", stage: "stage1", step: "1", arm: "deaf" });
  assert.equal(map.status, 200);
  assert.equal(map.headers.get("x-prism-shape"), "3,2,3");
  near(Number(map.headers.get("x-prism-scale")), expected.steps[1].map.scale, "map scale");
  const values = await floats(map);
  assert.equal(values.length, 18);
  values.forEach((value, n) => near(value, expected.steps[1].map.values[n], `token ${n}`));

  for (const of of ["real", "deaf"]) {
    const picture = await ask(s, { kind: "depiction", stage: "stage1", step: "2", of });
    assert.equal(picture.status, 200, `${of}: ${await picture.clone().text()}`);
    assert.equal(picture.headers.get("x-prism-depiction"), "depiction (latent2rgb), not a decode");
    assert.equal(picture.headers.get("x-prism-shape"), "3,2,3,3");
    assert.deepEqual(Array.from(new Uint8Array(await picture.arrayBuffer())), expected.steps[2].depiction[of === "real" ? "real" : "arm"], `${of}: ComfyUI's own preview bytes`);
  }
  const again = await ask(s, { kind: "step", stage: "stage1", step: "1", arm: "deaf" }, depsFor(s), step.headers.get("etag"));
  assert.equal(again.status, 304);
  const index = await ask(s);
  assert.equal((await ask(s, {}, depsFor(s), index.headers.get("etag"))).status, 304);
});

test("a tampered tap byte is refused cold and after caching; a pruned file answers 410; an unrecorded address is a 400", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session();
  const asked = (step) => ask(s, { kind: "step", stage: "stage1", step: String(step), arm: "deaf" });
  assert.equal((await asked(1)).status, 200, "step 1 derived and cached");
  const target = s.file("deaf", 1);
  const original = await fs.readFile(target);
  const tampered = Buffer.from(original);
  tampered[tampered.length - 5] ^= 0x01;
  await fs.writeFile(target, tampered);
  const warm = await asked(1);
  assert.equal(warm.status, 409, "the cached step is not served over a changed file");
  assert.match((await warm.json()).error, /arm-deaf\/eval-001\.safetensors no longer re-hashes/);
  assert.equal((await ask(s)).status, 409, "nor is the index");
  assert.equal((await asked(0)).status, 200, "a step that reads none of the changed bytes still answers");
  await fs.writeFile(target, original);
  assert.equal((await asked(1)).status, 200, "the restored bytes re-hash and answer again");

  /*
   * The same flip with the mtime set back (utime, as `touch -r` or `cp -p` would): size, mtime, inode and
   * device are exactly what the verified read saw, and only the change time, which user space cannot set,
   * moves. The file's mtime is first set to a whole second, so setting it back is exact to the nanosecond
   * (utimes takes a double), and the flip waits out a tick of the kernel's coarse clock.
   */
  const WHOLE = 1_790_000_000;
  await fs.utimes(target, WHOLE, WHOLE);
  assert.equal((await asked(1)).status, 200, "cached again from the restored bytes, at a whole-second mtime");
  const map = () => ask(s, { kind: "map", stage: "stage1", step: "1", arm: "deaf" });
  assert.equal((await map()).status, 200, "and its map cached");
  assert.equal((await ask(s)).status, 200, "and the index");
  const before = await fs.stat(target, { bigint: true });
  await new Promise((resolve) => setTimeout(resolve, 30));
  await fs.writeFile(target, tampered);
  await fs.utimes(target, WHOLE, WHOLE);
  const after = await fs.stat(target, { bigint: true });
  assert.deepEqual([after.size, after.mtimeNs, after.ino, after.dev], [before.size, before.mtimeNs, before.ino, before.dev], "size, mtime, inode and device are what the read saw");
  assert.notEqual(after.ctimeNs, before.ctimeNs, "only the change time moved");
  assert.equal((await asked(1)).status, 409, "a flip with its mtime restored is refused from the cache");
  assert.equal((await map()).status, 409, "and so is its map");
  assert.equal((await ask(s)).status, 409, "and the index");
  await fs.writeFile(target, original);
  assert.equal((await asked(1)).status, 200, "and the restored bytes answer again");

  server.resetLabPrismDeriveCache();
  const cold = await session();
  const coldTarget = cold.file("deaf", 2);
  const coldBytes = Buffer.from(await fs.readFile(coldTarget));
  coldBytes[coldBytes.length - 1] ^= 0x80;
  await fs.writeFile(coldTarget, coldBytes);
  const refused = await ask(cold, { kind: "step", stage: "stage1", step: "2", arm: "deaf" });
  assert.equal(refused.status, 409, "a byte changed before any derivation is refused");
  assert.equal((await ask(cold, { kind: "depiction", stage: "stage1", step: "2", of: "deaf" })).status, 409, "and never depicted");

  await fs.rm(s.file("real", 2));
  assert.equal((await asked(2)).status, 410, "a pruned real prediction");
  assert.equal((await asked(1)).status, 410, "step 1's direction needs step 2's real prediction, and it is gone");

  const bad = {
    "an unrecorded stage": { kind: "step", stage: "stage2", step: "0", arm: "deaf" },
    "a step past the stage": { kind: "step", stage: "stage1", step: "3", arm: "deaf" },
    "a step that is not a number": { kind: "step", stage: "stage1", step: "1e1", arm: "deaf" },
    "an arm the take did not run": { kind: "step", stage: "stage1", step: "0", arm: "mute" },
    "the real stream as an arm": { kind: "map", stage: "stage1", step: "0", arm: "real" },
    "a picture of nothing": { kind: "depiction", stage: "stage1", step: "0", of: "../../etc" },
  };
  const fresh = await session();
  for (const [name, query] of Object.entries(bad)) assert.equal((await ask(fresh, query)).status, 400, name);
  assert.equal((await server.labPrismDeriveResponse(randomUUID(), { kind: "index", stage: null, step: null, arm: null, of: null }, null, depsFor(fresh))).status, 404, "a Run with no taps");
});

test("the standing on every answer is the lane verdict's, for this take", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session();
  const certified = await ask(s);
  const other = depsFor(s, { revisionId: `${prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID}@sha256:${"1".repeat(64)}` });
  const unverified = await ask(s, {}, other);
  const body = await unverified.json();
  assert.equal(body.standing.video.standing, "unverified-observation");
  assert.equal(body.standing.video.label, "unverified observation");
  assert.notEqual(unverified.headers.get("etag"), certified.headers.get("etag"), "the ETag moves with the standing");
  assert.equal((await ask(s, { kind: "step", stage: "stage1", step: "0", arm: "deaf" }, other)).headers.get("x-prism-standing"), "unverified observation");

  const a2v = await (await ask(s, {}, depsFor(s, { packageId: prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, revisionId: `${prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_A2V_SOURCE_SHA256}` }))).json();
  assert.equal(a2v.lane, "a2v");
  assert.equal(a2v.verdict.verdictFile.sha256, "2842180f2497e6b3f168e551e61da2a3df1b6e7aaf5f89d7640b60da097c67b7", "the a2v lane's own verdict");
  assert.equal(a2v.standing.video.standing, "observational");
  assert.equal(a2v.standing.audio.label, "not certified: this lane's clip carries your song, not the sampler's audio");
  assert.match(a2v.arms[0].meaning, /^deaf to your song/);
  assert.equal(a2v.labels.song.drawn, true, "only an a2v take has a song to draw");

  const broken = await (await ask(s, {}, depsFor(s, { packageId: prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID }))).json();
  assert.equal(broken.standing.video.standing, "never-observational");
  assert.equal(broken.standing.arms.deaf.standing, "never-observational");

  const policy = await (await ask(s, {}, depsFor(s, { memoryPolicy: "lowvram" }))).json();
  assert.equal(policy.standing.video.standing, "unverified-observation", "another memory policy than the gate ran under");
  assert.match(policy.standing.video.reason, /ran under the studio memory policy; this take ran under lowvram/);
  assert.equal(policy.verdict.memoryPolicy, "studio");
  assert.deepEqual(policy.verdict.exercisedArms, ["deaf"]);
});

test("a take whose adoption could not re-hash its tensors is an unverified observation, however well the rest matches", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session();
  const certified = await (await ask(s)).json();
  assert.equal(certified.standing.video.standing, "observational", "the same take, re-hashed at adoption");
  const unhashed = { ...s, value: { ...s.value, cockpitVerified: false, cockpitProblems: ["stage1/arm-deaf/eval-001.safetensors: changed before adoption"] } };
  const response = await ask(unhashed, {}, depsFor(unhashed));
  assert.equal(response.status, 200, "its tensors that re-hash NOW are still served");
  const body = await response.json();
  assert.equal(body.standing.video.standing, "unverified-observation");
  assert.equal(body.standing.video.label, "unverified observation");
  assert.equal(body.standing.video.reason, "The cockpit could not re-hash every tensor this take's manifest names when it adopted them.");
  assert.equal(body.standing.arms.deaf.standing, "unverified-observation", "nor its arm");
  const step = await ask(unhashed, { kind: "step", stage: "stage1", step: "0", arm: "deaf" }, depsFor(unhashed));
  assert.equal(step.headers.get("x-prism-standing"), "unverified observation");
});

test("each arm carries its own standing: one the gate never ran is never observational, and the real pass then needs its own planes", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session(["deaf", "probe"]);
  const twin = (await (await ask(await session())).json()).verdict.runs.find((run) => run.role === "twin").video;
  assert.match(twin, /^4f2f6eff7e8da490/, "the i2v gate twin's decoded planes, as the verdict records them");

  const unmeasured = await (await ask(s)).json();
  assert.equal(unmeasured.standing.video.standing, "unverified-observation", "PROBE ran and nothing shows the real pass is the twin's");
  assert.equal(unmeasured.standing.arms.probe.label, "unverified observation (arm not exercised by the parity gate)");
  assert.equal(unmeasured.standing.arms.deaf.standing, "unverified-observation");

  const planes = depsFor(s, { decodedPlanesSha256: twin });
  const matched = await (await ask(s, {}, planes)).json();
  assert.equal(matched.standing.video.standing, "observational");
  assert.equal(matched.standing.video.label, "observational (parity gate PASS, video; this take's planes are the twin's)");
  assert.match(matched.standing.video.reason, /also ran PROBE, which no gate has exercised .* decoded video planes \(sha256 4f2f6eff7e8d\) are the gate twin's \(Run fa9ffdfc/);
  assert.equal(matched.standing.arms.deaf.standing, "observational", "DEAF, the arm the gate ran");
  assert.equal(matched.standing.arms.probe.standing, "unverified-observation", "PROBE never is");
  assert.equal(matched.standing.arms.probe.label, "unverified observation (arm not exercised by the parity gate)");
  const header = async (query) => (await ask(s, query, planes)).headers.get("x-prism-standing");
  assert.equal(await header({ kind: "step", stage: "stage1", step: "0", arm: "probe" }), "unverified observation (arm not exercised by the parity gate)");
  assert.equal(await header({ kind: "map", stage: "stage1", step: "0", arm: "probe" }), "unverified observation (arm not exercised by the parity gate)");
  assert.equal(await header({ kind: "depiction", stage: "stage1", step: "0", of: "probe" }), "unverified observation (arm not exercised by the parity gate)");
  assert.equal(await header({ kind: "step", stage: "stage1", step: "0", arm: "deaf" }), "observational (parity gate PASS, video; this take's planes are the twin's)");
  assert.equal(await header({ kind: "depiction", stage: "stage1", step: "0", of: "real" }), "observational (parity gate PASS, video; this take's planes are the twin's)");
  const step = await (await ask(s, { kind: "step", stage: "stage1", step: "0", arm: "probe" }, planes)).json();
  assert.equal(step.standing.arm.label, "unverified observation (arm not exercised by the parity gate)", "the step answer names its arm's standing");
});

test("while the derivation's selftest fails, nothing is derived", async () => {
  server.resetLabPrismDeriveCache();
  const s = await session();
  const failing = () => ({ ok: false, version: "prism-derivation/v1", checks: [{ name: "gain: measured against the arm", ok: false, detail: "relL2 0.0909, not 0.1" }] });
  for (const query of [{}, { kind: "step", stage: "stage1", step: "0", arm: "deaf" }, { kind: "depiction", stage: "stage1", step: "0", of: "real" }]) {
    const refused = await ask(s, query, depsFor(s, {}, { selftest: failing }));
    assert.equal(refused.status, 500, JSON.stringify(query));
    assert.match((await refused.json()).error, /failed its own selftest and derives nothing: gain: measured against the arm \(relL2 0\.0909, not 0\.1\)/);
  }
  const selftest = await (await ask(s, { kind: "selftest" })).json();
  assert.equal(selftest.ok, true, "the shipped derivation passes its own");
  assert.equal(selftest.checks.length, 8);
});

test("a real prism take, adopted from what the real pack wrote, answers through the route, and its words never leave it", async () => {
  await drainQueue();
  server.resetLabPrismDeriveCache();
  const canary = `prism canary ${randomUUID()}`;
  const { runId } = await admitTake(prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, { slotValues: { ...GEOMETRY, prismArmDeaf: 1 }, prompt: canary });
  const declared = writeTapSession(runId);
  if (declared === null) {
    comfyPackNotRun("the Prism route on a tap folder the real pack wrote");
    await drainQueue();
    return;
  }
  const clip = await takeClip(runId);
  assert.equal(await settleTake(runId, { "1001": { images: [clip], animated: [true] }, "1230": declared.ui }), "settled");
  const get = (query) => {
    const url = `http://localhost/api/lab/runs/${runId}/prism${query}`;
    return route.GET(Object.assign(new Request(url), { nextUrl: new URL(url) }), { params: Promise.resolve({ id: runId }) });
  };
  const index = await get("");
  const text = await index.text();
  assert.equal(index.status, 200, text);
  assert.ok(!text.includes(canary) && !text.includes("prism canary"), "the prompt is in no answer");
  const body = JSON.parse(text);
  assert.equal(body.lane, "i2v");
  assert.equal(body.packageId, prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID);
  assert.equal(body.revisionId, PRISM_REVISION, "read from the take's own receipt");
  assert.deepEqual(body.stages.map((stage) => stage.stage), ["stage1", "stage2"]);
  assert.deepEqual(body.arms.map((arm) => arm.arm), ["deaf"]);
  for (const stage of body.stages) {
    assert.ok(stage.steps.length > 0);
    for (const step of stage.steps) {
      assert.equal(typeof step.arms.deaf.relL2, "number", `${stage.stage} step ${step.step}`);
      assert.ok(step.arms.deaf.relL2 >= 0);
    }
  }
  const step = await get("?stage=stage1&step=0&arm=deaf");
  const stepText = await step.text();
  assert.equal(step.status, 200, stepText);
  assert.ok(!stepText.includes(canary));
  const picture = await get("?kind=depiction&stage=stage2&step=0&of=real");
  assert.equal(picture.status, 200);
  assert.equal(picture.headers.get("x-prism-depiction"), "depiction (latent2rgb), not a decode");
  assert.equal((await get("?kind=bogus")).status, 400);
  /* The derivation of the real pack's files agrees with deriving them by hand here. */
  const file = body.stages[0].steps[0];
  const real = derive.asVideoLatent(derive.parseSafetensors(new Uint8Array(await fs.readFile(path.join(tapRoot(), file.real.path)))).get("pred/video"));
  const deafPath = file.real.path.replace("/arm-real/", "/arm-deaf/");
  const deaf = derive.asVideoLatent(derive.parseSafetensors(new Uint8Array(await fs.readFile(path.join(tapRoot(), deafPath)))).get("pred/video"));
  near(file.arms.deaf.relL2, derive.relativeChange(real.data, deaf.data), "stage1 step 0 relL2");
  await drainQueue();
});
