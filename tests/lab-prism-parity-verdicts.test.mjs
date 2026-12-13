/**
 * EACH PRISM LANE'S PARITY VERDICT IS DATA THE PRODUCT READS, AND NOTHING IS
 * CALLED OBSERVATIONAL WITHOUT ITS OWN PASS (2026-09-27, Visualize v2 #1).
 *
 *  1. each committed verdict file is the harness's own bytes: it re-hashes to
 *     the SHA-256 and size recorded beside it (read on the Spark: i2v
 *     7f3fb8d1... from ~/prism-parity-i2v-v3-2026-09-27, a2v 2842180f... from
 *     ~/prism-parity-a2v-v3-2026-09-27), and the record read from it names the
 *     five Runs, their revisions and digests, the pack, the seeds and the
 *     policy the gate ran;
 *  2. a take is observational only for the package, revision, pack and
 *     stream its lane's verdict certifies, with its tensors re-hashed; any
 *     difference is an "unverified observation", the break-test is never
 *     observational, a lane with no verdict of its own is pending, and one
 *     lane's PASS never covers the other;
 *  3. a PASS scoped to video makes no audio claim: on i2v the audio is "not
 *     certified: LTX audio does not reproduce run to run", on a2v the clip is
 *     the song, whatever a verdict's scope says;
 *  4. a file that is not this lane's prism-parity/v3 verdict certifies nothing;
 *  5. the Lab form's engine notes are READ from the records;
 *  6. a verdict certifies only the arms its gate ran and the memory policy it
 *     ran under (review of 5edb2a10): both v3 gates ran DEAF alone, so a
 *     five-arm take's MUTE, NEGATIVE, PROBE and UNPROMPTED are "unverified
 *     observation (arm not exercised by the parity gate)"; its real pass (and
 *     DEAF with it) stays observational only on its own evidence, its decoded
 *     planes being the gate twin's byte for byte (Run db86e194's are the a2v
 *     twin's, 4633d0d59230); a take under another memory policy is unverified.
 *
 * Break-tested 2026-09-27, each restored after: dropping the revision
 * comparison from `labPrismCertification` fails "only the certified revision";
 * letting `labPrismParityRecords` fall back to another lane's verdict fails
 * "an i2v PASS never covers the a2v lane, nor an a2v PASS the i2v lane";
 * ignoring `clipAudioFromSampler` for a video+audio PASS fails "the a2v lane's
 * audio is the song"; making the engine note a fixed string fails "the engine
 * notes read the records". And 2026-09-28 (review of 5edb2a10): every arm
 * standing where the real pass stands, ignoring the arms a take ran beyond
 * the gate's, accepting any planes digest as the twin's, and reading the
 * exercised arms from the slot flags without the manifest each fail test 6 or
 * 4; dropping the memory-policy comparison fails test 2.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const verdicts = await import("@/lib/lab/prism-parity-verdicts");
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const { LAB_MODES } = await import("@/lib/lab/lab-modes");
const { WORKFLOW_CATALOG_MANIFEST } = await import("@/lib/comfy/workflow-catalog-manifest");

const I2V_SOURCE = verdicts.LAB_PRISM_VERDICT_SOURCES.find((source) => source.lane === "i2v");
/* Since 2026-11-11 a lane holds one verdict per cockpit-taps pack: these tests read the 2026-09-27 files' own records. */
const I2V_HISTORICAL = verdicts.labPrismParityRecord("i2v", verdicts.labPrismParityRecords([I2V_SOURCE], []));
const A2V_HISTORICAL = verdicts.labPrismParityRecord("a2v", verdicts.labPrismParityRecords([verdicts.LAB_PRISM_VERDICT_SOURCES.find((source) => source.lane === "a2v")], []));
const I2V_JSON = JSON.parse(readFileSync(I2V_SOURCE.path, "utf8"));
const PACK = "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8";
const PRISM_REVISION = `${prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_I2V_SOURCE_SHA256}`;
const CERTIFIED = Object.freeze({ packageId: prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID, revisionId: PRISM_REVISION, tapsPackSha256: PACK, tapsVerified: true, arms: ["deaf"], memoryPolicy: "studio", decodedPlanesSha256: null });
const FIVE_ARMS = Object.freeze(prism.LAB_PRISM_ARMS.map((arm) => arm.arm));

const withJson = (mutate) => {
  const json = structuredClone(I2V_JSON);
  mutate(json);
  return { ...I2V_SOURCE, json };
};

test("the committed i2v verdict is the harness's own bytes, and its record names the gate's five Runs", () => {
  const bytes = readFileSync(I2V_SOURCE.path);
  assert.equal(bytes.length, I2V_SOURCE.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), I2V_SOURCE.sha256);
  assert.equal(I2V_SOURCE.sha256, "7f3fb8d115b9d73677c9692c67cce6f9581938843c9b6ea7db290cb11952a1f7", "the SHA read on the Spark");
  assert.deepEqual(JSON.parse(bytes.toString("utf8")), I2V_SOURCE.json, "the product reads exactly the committed file");

  const record = I2V_HISTORICAL;
  assert.deepEqual(record.problems, []);
  assert.equal(record.state, "pass");
  assert.equal(record.verdict, "PASS");
  assert.equal(record.scope, "video");
  assert.deepEqual(record.streams, ["video"]);
  assert.equal(record.audioReproducible, false);
  assert.match(record.audioStatement, /^not reproducible across runs of one recipe \(twin b72f17f7/);
  assert.deepEqual(record.certifies, [prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID]);
  assert.equal(record.certifiedRevision, PRISM_REVISION);
  assert.equal(record.cockpitTapsSha256, PACK);
  assert.equal(record.memoryPolicy, "studio");
  assert.equal(record.finishedAt, "2026-09-27T23:31:35Z");
  assert.deepEqual(record.verdictFile, { path: I2V_SOURCE.path, sha256: I2V_SOURCE.sha256, bytes: I2V_SOURCE.bytes, sparkPath: I2V_SOURCE.sparkPath });
  const runs = Object.fromEntries(record.runs.map((run) => [run.role, run]));
  const twin = "ltx25-lab-i2v-two-stage@sha256:28543b136e54d476288be13e3e14d95dd0e3413c7454118fa9c45f531387e454";
  const expected = {
    twin: ["fa9ffdfc-764c-488a-aead-d97564dbcb63", twin, null],
    observe: ["a458f04a-fe11-48d2-bf95-4f6016017ead", PRISM_REVISION, PACK],
    arm: ["2245e3ae-f2cd-4676-8121-57d596693e17", PRISM_REVISION, PACK],
    breaktest: ["1488704f-9b57-4198-b35d-e140d14e4126", `${prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_I2V_BREAKTEST_SOURCE_SHA256}`, PACK],
    repeat: ["475b1e80-ce42-4f67-b964-19de0a1bfa91", twin, null],
  };
  assert.deepEqual(Object.keys(runs).sort(), Object.keys(expected).sort());
  for (const [role, [runId, revision, pack]] of Object.entries(expected)) {
    assert.equal(runs[role].runId, runId, role);
    assert.equal(runs[role].revision, revision, role);
    assert.equal(runs[role].tapsPack, pack, role);
    assert.deepEqual(runs[role].seeds, [424242, 42], role);
    assert.equal(runs[role].memoryPolicy, "studio", role);
    assert.match(runs[role].videoDigest, role === "breaktest" ? /^408fbf1554f0833d/ : /^4f2f6eff7e8da490/, `${role}: the decoded video digest`);
  }
  assert.equal(runs.arm.arms.prismArmDeaf, 1, "the arm take ran DEAF");
  assert.deepEqual(record.exercisedArms, ["deaf"], "and DEAF alone: the only arm this verdict says anything about");
  assert.notEqual(runs.twin.audioDigest, runs.repeat.audioDigest, "the twin's own audio did not reproduce");
});

test("the verdict certifies the prism revision the catalog pins today", () => {
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID);
  assert.equal(
    `${entry.id}@sha256:${entry.expectedRawSha256}`,
    verdicts.labPrismParityRecord("i2v").certifiedRevision,
    "the i2v prism's template changed since its gate ran: its takes are unverified observations until the gate runs again (scripts/lab-prism-parity.py --lane i2v) and its verdict file is recorded",
  );
});

test("a take is observational only for the package, revision, pack and stream its own lane's verdict certifies", () => {
  const exact = verdicts.labPrismCertification(CERTIFIED);
  assert.equal(exact.lane, "i2v");
  assert.equal(exact.video.standing, "observational");
  assert.match(exact.video.reason, /prism-parity\/v3 PASS scoped to video, finished 2026-09-27T23:31:35Z, verdict file sha256 7f3fb8d115b9; one picture at seeds 424242\/42, a one-seed gate/);
  const cases = {
    "only the certified revision": { ...CERTIFIED, revisionId: `${prism.LTX25_LAB_PRISM_I2V_PACKAGE_ID}@sha256:${"0".repeat(64)}` },
    "a take whose receipt names no revision": { ...CERTIFIED, revisionId: null },
    "only the certified cockpit-taps pack": { ...CERTIFIED, tapsPackSha256: "f".repeat(64) },
    "a manifest naming no pack": { ...CERTIFIED, tapsPackSha256: null },
    "tensors the cockpit could not re-hash": { ...CERTIFIED, tapsVerified: false },
    "a package no gate owns": { ...CERTIFIED, packageId: "ltx25-lab-i2v-two-stage" },
    "another memory policy than the gate ran under": { ...CERTIFIED, memoryPolicy: "lowvram" },
    "a Run that records no memory policy": { ...CERTIFIED, memoryPolicy: null },
  };
  for (const [name, facts] of Object.entries(cases)) {
    const standing = verdicts.labPrismCertification(facts);
    assert.equal(standing.video.standing, "unverified-observation", name);
    assert.equal(standing.video.label, "unverified observation", name);
    assert.equal(standing.audio.standing, "unverified-observation", name);
    assert.equal(standing.arms.deaf.standing, "unverified-observation", `${name}: and so is its DEAF lane`);
  }
  assert.match(verdicts.labPrismCertification(cases["another memory policy than the gate ran under"]).video.reason, /ran under the studio memory policy; this take ran under lowvram/);
  const broken = verdicts.labPrismCertification({ ...CERTIFIED, packageId: prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID, revisionId: `${prism.LTX25_LAB_PRISM_I2V_BREAKTEST_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_I2V_BREAKTEST_SOURCE_SHA256}` });
  assert.equal(broken.video.standing, "never-observational");
  assert.equal(broken.audio.standing, "never-observational");
});

test("the a2v verdict is its own lane's: a PASS scoped to video, its audio not assessed, on its own five Runs", () => {
  const source = verdicts.LAB_PRISM_VERDICT_SOURCES.find((entry) => entry.lane === "a2v");
  const bytes = readFileSync(source.path);
  assert.equal(bytes.length, source.bytes);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), source.sha256);
  assert.equal(source.sha256, "2842180f2497e6b3f168e551e61da2a3df1b6e7aaf5f89d7640b60da097c67b7", "the SHA read on the Spark");
  const record = A2V_HISTORICAL;
  assert.deepEqual(record.problems, []);
  assert.equal(record.state, "pass");
  assert.equal(record.scope, "video");
  assert.deepEqual(record.streams, ["video"]);
  assert.equal(record.audioReproducible, null, "never assessed: the clip carries the song");
  assert.match(record.audioStatement, /^not assessed: the a2v clip's audio is its input song/);
  assert.deepEqual(record.certifies, [prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID]);
  assert.equal(record.certifiedRevision, `${prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_A2V_SOURCE_SHA256}`);
  assert.equal(record.cockpitTapsSha256, PACK);
  assert.equal(record.finishedAt, "2026-09-28T00:05:48Z");
  assert.equal(record.request.songSha256, "4d7d5babbabca5b7ede3d3a544230eca8254bbe46f16cb5e780c98156c854c5e");
  assert.equal(record.request.audioStartSeconds, 19.1404);
  const runs = Object.fromEntries(record.runs.map((run) => [run.role, run.runId]));
  assert.deepEqual(runs, {
    twin: "0ec6e6cd-19ae-4c5e-85e6-a80457c798e6",
    observe: "c1c84de7-ff02-4389-9ba7-3c9c4936646c",
    arm: "614fa874-3be4-45c6-ad92-d87aff81f7f6",
    breaktest: "6c3e7181-9f2d-4e87-8b28-f6ee391300ef",
    repeat: "d967067c-1fed-4800-a2a8-6531968f3516",
  });
  for (const run of record.runs) assert.match(run.videoDigest, run.role === "breaktest" ? /^fcb4c25c2d8a294d/ : /^4633d0d592303e25/, run.role);
  const entry = WORKFLOW_CATALOG_MANIFEST.find((candidate) => candidate.id === prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID);
  assert.equal(`${entry.id}@sha256:${entry.expectedRawSha256}`, record.certifiedRevision, "the a2v prism's template changed since its gate ran");
  assert.deepEqual(record.exercisedArms, ["deaf"], "the a2v gate ran DEAF alone too");
  assert.equal(record.memoryPolicy, "studio");
  const standing = verdicts.labPrismCertification({ ...CERTIFIED, packageId: prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, revisionId: record.certifiedRevision });
  assert.equal(standing.video.standing, "observational");
  assert.match(standing.video.reason, /finished 2026-09-28T00:05:48Z, verdict file sha256 2842180f2497/);
  assert.equal(standing.audio.label, "not certified: this lane's clip carries your song, not the sampler's audio");
});

test("an i2v PASS never covers the a2v lane, nor an a2v PASS the i2v lane: a lane without its own verdict is pending", () => {
  const onlyI2v = verdicts.labPrismParityRecords([I2V_SOURCE], []);
  assert.equal(verdicts.labPrismParityRecord("a2v", onlyI2v).state, "pending");
  assert.doesNotMatch(verdicts.labPrismGateSentence("a2v", onlyI2v), /Parity gate PASS|observational at/);
  assert.match(verdicts.labPrismGateSentence("a2v", onlyI2v), /Parity gate pending .*unverified observation, never observational/);
  const a2vFacts = { ...CERTIFIED, packageId: prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, revisionId: `${prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID}@sha256:${prism.LTX25_LAB_PRISM_A2V_SOURCE_SHA256}` };
  const pending = verdicts.labPrismCertification(a2vFacts, onlyI2v);
  assert.equal(pending.video.standing, "unverified-observation");
  assert.match(pending.video.reason, /a2v lane's own parity gate .* pending/);
  const onlyA2v = verdicts.labPrismParityRecords(verdicts.LAB_PRISM_VERDICT_SOURCES.filter((source) => source.lane === "a2v"), []);
  assert.equal(verdicts.labPrismParityRecord("i2v", onlyA2v).state, "pending");
  assert.equal(verdicts.labPrismCertification(CERTIFIED, onlyA2v).video.standing, "unverified-observation");
  const waiting = verdicts.labPrismParityRecords([I2V_SOURCE], [{ lane: "a2v", sparkDir: "~/gate", startedAt: "2026-09-27T23:33:23Z", note: "running" }]);
  assert.deepEqual(verdicts.labPrismParityRecord("a2v", waiting).pending, { sparkDir: "~/gate", startedAt: "2026-09-27T23:33:23Z", note: "running" });
});

test("a PASS scoped to video makes no audio claim; the a2v lane's audio is the song whatever the scope", () => {
  const exact = verdicts.labPrismCertification(CERTIFIED);
  assert.equal(exact.audio.standing, "unverified-observation");
  assert.equal(exact.audio.label, "not certified: LTX audio does not reproduce run to run");
  /* A synthetic video+audio PASS on i2v does certify the audio. */
  const both = verdicts.labPrismParityRecords([withJson((json) => { json.scope = "video+audio"; json.checks.audioReproducible = true; })], []);
  assert.equal(verdicts.labPrismCertification(CERTIFIED, both).audio.standing, "observational");
  /* The same verdict moved onto the a2v lane still certifies no audio: the clip carries the song. */
  const a2vGate = prism.LAB_PRISM_GATES.find((gate) => gate.lane === "a2v");
  const a2vBoth = verdicts.labPrismParityRecords([{
    ...withJson((json) => {
      json.scope = "video+audio";
      json.gated = { ...json.gated, lane: "a2v", prism: a2vGate.prism, twin: a2vGate.twin, breakTest: a2vGate.breakTest, expectedRevisions: { ...json.gated.expectedRevisions, observe: `${a2vGate.prism}@sha256:${prism.LTX25_LAB_PRISM_A2V_SOURCE_SHA256}` } };
      json.certifies = [a2vGate.prism];
    }),
    lane: "a2v",
  }], []);
  const song = verdicts.labPrismCertification({ ...CERTIFIED, packageId: a2vGate.prism, revisionId: `${a2vGate.prism}@sha256:${prism.LTX25_LAB_PRISM_A2V_SOURCE_SHA256}` }, a2vBoth);
  assert.equal(song.video.standing, "observational");
  assert.equal(song.audio.standing, "unverified-observation");
  assert.equal(song.audio.label, "not certified: this lane's clip carries your song, not the sampler's audio");
});

test("a file that is not this lane's prism-parity/v3 verdict certifies nothing", () => {
  const bad = {
    "an older schema": (json) => { json.schema = "prism-parity/v2"; },
    "another lane's gate": (json) => { json.gated.lane = "a2v"; },
    "another prism": (json) => { json.gated.prism = "ltx25-lab-prism-a2v"; },
    "a PASS certifying nothing": (json) => { json.certifies = []; },
    "a PASS with no scope": (json) => { json.scope = null; },
    "a PASS with no pack": (json) => { delete json.gated.cockpitTaps; },
    "a run with no revision": (json) => { delete json.runs.observe.expectedRevision; },
    "a verdict the harness never writes": (json) => { json.verdict = "PROBABLY"; },
    "a PASS whose arm take ran no arm": (json) => { json.runs.arm.arms.prismArmDeaf = 0; },
    "a PASS whose arm take recorded no arm": (json) => { json.runs.arm.taps.arms = []; },
    "a PASS naming no memory policy": (json) => { delete json.runs.observe.memoryPolicy; },
  };
  for (const [name, mutate] of Object.entries(bad)) {
    const records = verdicts.labPrismParityRecords([withJson(mutate)], []);
    const record = verdicts.labPrismParityRecord("i2v", records);
    assert.equal(record.state, "invalid", name);
    assert.ok(record.problems.length > 0, name);
    assert.equal(verdicts.labPrismCertification(CERTIFIED, records).video.standing, "unverified-observation", name);
    assert.doesNotMatch(verdicts.labPrismGateSentence("i2v", records), /Parity gate PASS/, name);
  }
  const failed = verdicts.labPrismParityRecords([withJson((json) => { json.verdict = "FAIL"; json.reason = "the observed take decoded differently"; })], []);
  assert.equal(verdicts.labPrismParityRecord("i2v", failed).state, "fail");
  assert.equal(verdicts.labPrismCertification(CERTIFIED, failed).video.standing, "unverified-observation");
  assert.match(verdicts.labPrismGateSentence("i2v", failed), /^Parity gate FAIL \(the observed take decoded differently\), so its tensors are an unverified observation/);
});

test("the engine notes read the records: each lane's current PASS names its scope, seed, revision and pack, and only a video+audio scope claims audio", () => {
  const engine = (id) => LAB_MODES.i2v.engines.find((candidate) => candidate.id === id);
  const i2v = engine("ltx-lab-prism").note;
  assert.ok(i2v.includes(verdicts.labPrismGateSentence("i2v")), "the i2v note carries the record's own sentence");
  /* Since 2026-11-11 the lanes' current gates are the cockpit-taps d51515ad re-runs (lib/lab/prism-parity/*-2026-11-11.verdict.json). */
  assert.match(i2v, /Parity gate PASS \(prism-parity\/v3 PASS scoped to video\+audio, finished 2026-11-11T19:40:44Z, verdict file sha256 ee71217031f1/);
  assert.match(i2v, /one picture at seeds 424242\/42, a one-seed gate/);
  assert.match(i2v, /its video and audio taps are observational at ltx25-lab-prism-i2v-two-stage revision 4907ff40dfe3 with cockpit-taps d51515ad8f74/);
  assert.doesNotMatch(i2v, /No audio claim/, "this gate's twin reproduced its audio and the break-test's differed: scope video+audio");
  assert.match(i2v, /under the studio memory policy, for DEAF, the only arm the gate ran; MUTE, UNPROMPTED, NEGATIVE, PROBE are unverified observations \(arm not exercised by the parity gate\)/);
  assert.match(i2v, /DEAF means deaf to the sound the model is inventing: this lane never hears your song/);
  assert.match(i2v, /one-step counterfactuals on the real take/);
  const a2v = engine("ltx-lab-prism-a2v").note;
  assert.ok(a2v.includes(verdicts.labPrismGateSentence("a2v")), "the a2v note carries its own lane's sentence");
  assert.match(a2v, /Parity gate PASS \(prism-parity\/v3 PASS scoped to video, finished 2026-11-11T19:53:33Z, verdict file sha256 ebbdde520f60/);
  assert.match(a2v, /with cockpit-taps d51515ad8f74/);
  assert.match(a2v, /its video taps are observational at ltx25-lab-prism-a2v revision 52d9b7f3b831/);
  assert.match(a2v, /No audio claim: this lane's clip carries your song, not the sampler's audio, so no verdict covers the audio taps\./);
  assert.match(a2v, /DEAF means deaf to your song/);
});

test("a verdict certifies only the arms its gate ran: a five-arm take's other arms are never observational, and its real pass needs its own planes", () => {
  const a2v = A2V_HISTORICAL;
  const a2vTwin = a2v.runs.find((run) => run.role === "twin").videoDigest;
  const a2vFacts = { ...CERTIFIED, packageId: prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID, revisionId: a2v.certifiedRevision };

  /* Run db86e194: all five arms, its decoded planes the a2v twin's (4633d0d59230, read from its own receipt). */
  const db86 = verdicts.labPrismCertification({ ...a2vFacts, arms: ["deaf", "mute", "negative", "probe", "unprompted"], decodedPlanesSha256: a2vTwin });
  assert.equal(db86.video.standing, "observational", "its real pass stands on its own planes");
  assert.equal(db86.video.label, verdicts.LAB_PRISM_OBSERVATIONAL_BY_PLANES);
  assert.match(db86.video.reason, /also ran MUTE, NEGATIVE, PROBE, UNPROMPTED, which no gate has exercised \(the a2v gate ran DEAF under the studio memory policy\)/);
  assert.match(db86.video.reason, /decoded video planes \(sha256 4633d0d59230\) are the gate twin's \(Run 0ec6e6cd, 4633d0d59230\)/, "the digest is cited as the evidence");
  assert.deepEqual(db86.arms.deaf, db86.video, "DEAF, the arm the gate ran, stands with the real pass");
  for (const arm of ["mute", "probe", "unprompted", "negative"]) {
    assert.equal(db86.arms[arm].standing, "unverified-observation", arm);
    assert.equal(db86.arms[arm].label, "unverified observation (arm not exercised by the parity gate)", arm);
    assert.match(db86.arms[arm].reason, new RegExp(`${arm.toUpperCase()} was never run under it`), arm);
  }

  /* The same five arms without that evidence: nothing is observational. */
  for (const [name, decodedPlanesSha256] of Object.entries({ "planes never measured": null, "planes that are not the twin's": "0".repeat(64) })) {
    const standing = verdicts.labPrismCertification({ ...a2vFacts, arms: FIVE_ARMS, decodedPlanesSha256 });
    assert.equal(standing.video.standing, "unverified-observation", name);
    for (const arm of FIVE_ARMS) assert.notEqual(standing.arms[arm].standing, "observational", `${name}: ${arm}`);
  }

  /* On the i2v lane too, and a single unexercised arm is enough. */
  const probeOnly = verdicts.labPrismCertification({ ...CERTIFIED, arms: ["probe"] });
  assert.equal(probeOnly.video.standing, "unverified-observation");
  assert.equal(probeOnly.arms.probe.label, "unverified observation (arm not exercised by the parity gate)");
  const deafOnly = verdicts.labPrismCertification(CERTIFIED);
  assert.equal(deafOnly.arms.deaf.standing, "observational", "the arm the gate ran, on the revision it certifies");
  assert.equal(deafOnly.video.label, verdicts.LAB_PRISM_OBSERVATIONAL_VIDEO);

  /* A synthetic video+audio PASS still makes no audio claim for a take that ran arms it did not. */
  const both = verdicts.labPrismParityRecords([withJson((json) => { json.scope = "video+audio"; json.checks.audioReproducible = true; })], []);
  const i2vTwin = I2V_HISTORICAL.runs.find((run) => run.role === "twin").videoDigest;
  assert.equal(verdicts.labPrismCertification({ ...CERTIFIED, arms: FIVE_ARMS, decodedPlanesSha256: i2vTwin }, both).audio.standing, "unverified-observation");

  /* A gate that ran more arms certifies them. */
  const wider = verdicts.labPrismParityRecords([withJson((json) => { json.runs.arm.arms.prismArmProbe = 1; json.runs.arm.taps.arms = ["deaf", "probe"]; })], []);
  assert.deepEqual(verdicts.labPrismParityRecord("i2v", wider).exercisedArms, ["deaf", "probe"]);
  const covered = verdicts.labPrismCertification({ ...CERTIFIED, arms: ["deaf", "probe"] }, wider);
  assert.equal(covered.arms.probe.standing, "observational");
  assert.equal(covered.video.label, verdicts.LAB_PRISM_OBSERVATIONAL_VIDEO);
  assert.match(verdicts.labPrismGateSentence("i2v", wider), /for DEAF, PROBE, the only arms the gate ran; MUTE, UNPROMPTED, NEGATIVE are unverified observations \(arm not exercised by the parity gate\)/);
});


test("dynamic adapter parity cannot import or inherit package-wide certification before exact configuration matching exists", () => {
  const gate = prism.LAB_PRISM_GATES.find(g => g.lane === "t2v-adapter");
  const json = structuredClone(I2V_JSON);
  json.gated = { ...json.gated, lane: gate.lane, twin: gate.twin, prism: gate.prism, breakTest: gate.breakTest };
  for (const role of verdicts.LAB_PRISM_PARITY_ROLES) {
    const id = role === "twin" || role === "repeat" ? gate.twin : role === "breaktest" ? gate.breakTest : gate.prism;
    const revision = `${id}@sha256:${"a".repeat(64)}`;
    json.runs[role].packageId = id; json.runs[role].expectedRevision = revision; json.gated.expectedRevisions[role] = revision;
  }
  json.certifies = [gate.prism];
  const record = verdicts.parseLabPrismParityVerdict({ ...I2V_SOURCE, lane: gate.lane, json });
  assert.equal(record.state, "invalid"); assert.deepEqual(record.streams, []);
  assert.ok(record.problems.some(p => p.includes("per-Run manifest and binding comparison")));
  // Even an injected pre-parsed pass cannot bypass the take-side scope boundary.
  const pretendedPass = { ...record, state: "pass", problems: [], streams: ["video"] };
  const standing = verdicts.labPrismCertification({ ...CERTIFIED, packageId: gate.prism, revisionId: record.certifiedRevision }, [pretendedPass]);
  assert.equal(standing.video.standing, "unverified-observation"); assert.equal(standing.audio.standing, "unverified-observation");
  assert.match(standing.video.reason, /another adapter, strength or configuration cannot inherit/);
  assert.equal(verdicts.labPrismParityRecord(gate.lane).state, "pending");
});


test('historical image-to-video PASS remains readable but cannot qualify an early-face observer workload',()=>{
 assert.equal(verdicts.labPrismCertification(CERTIFIED).video.standing,'observational');
 const value=verdicts.labPrismCertification({...CERTIFIED,earlyFaceObservationRequested:true});
 assert.equal(value.video.standing,'unverified-observation');assert.equal(value.arms.deaf.standing,'unverified-observation');assert.match(value.video.reason,/additional workload/);
});
