#!/usr/bin/env node
/**
 * THE PRISM'S KNOWN ANSWER, REPRODUCED ON THE REAL TAKE (2026-09-27).
 *
 * The first look at a Prism take (Run 2245e3ae, the i2v gate's DEAF arm,
 * seeds 424242/42) measured, with numpy, the relative L2 of the deaf guess
 * against the real one over the whole video latent, the audio stream's
 * relative change, the real guess's own movement, and how much of the delta
 * is a per-channel constant. This runs the COCKPIT's derivation, through the
 * route's own server function (lib/lab/lab-prism-derive-server.ts, the same
 * re-hashing reader, the same verdict standing), on those tap files, and
 * holds every number to that answer at 3 significant figures.
 *
 *   node --experimental-strip-types --conditions react-server \
 *     --import ./scripts/register-path-aliases.mjs scripts/lab-prism-derive-known-answer.mjs \
 *     --taps <kind=taps JSON> --receipt <receipt JSON> --output-dir <dir holding cockpit-taps/>
 *
 * `--taps` is `GET /api/lab/runs/<id>/pixels?kind=taps` saved to a file, and
 * `--receipt` is `GET /api/receipts/<id>`; `--run`, optional, is
 * `GET /api/lab/runs/<id>` (its memory policy: without it the standing
 * printed is "unverified observation", the numbers are the same); the tap files are fetched by
 * `?kind=tap&path=...` into <output-dir>/cockpit-taps/<id>/... . Every file's
 * SHA-256 is checked against the receipt's before anything is derived.
 * Set COCKPIT_DB_PATH and COMFY_OUTPUT_DIR to a sandbox: nothing is written,
 * and no real data directory is read.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []));
for (const required of ["taps", "receipt", "output-dir"]) {
  if (!args[required]) {
    console.error(`usage: lab-prism-derive-known-answer.mjs --taps FILE --receipt FILE --output-dir DIR (missing --${required})`);
    process.exit(2);
  }
}

/** The first look's numbers (the main session, 2026-09-27, prism-look/look.py). */
const KNOWN = Object.freeze({
  runId: "2245e3ae-f2cd-4676-8121-57d596693e17",
  arm: "deaf",
  relL2: { "stage1:0": 0.2393, "stage1:4": 0.2326, "stage1:7": 0.0519, "stage2:0": 0.0936, "stage2:2": 0.0334 },
  audioRel: { "stage1:0": 0.1746, "stage1:4": 0.1013, "stage1:7": 0.0135, "stage2:0": 0.0663, "stage2:2": 0.0122 },
  realMoves: { "stage1:0->4": 0.5448, "stage1:4->7": 0.4942 },
  /* "Only ~10% of the eval4 delta is a per-channel constant": the norm share, one significant figure. */
  channelConstantNormShareStage1Eval4: 0.1,
});

const sig3 = (value) => Number(value.toPrecision(3));
const sig1 = (value) => Number(value.toPrecision(1));
const taps = JSON.parse(readFileSync(args.taps, "utf8"));
const receipt = JSON.parse(readFileSync(args.receipt, "utf8"));
const runId = taps.runId;
if (runId !== KNOWN.runId) {
  console.error(`the known answer is for Run ${KNOWN.runId}, not ${runId}`);
  process.exit(2);
}
const measurement = receipt.history.find((event) => event.eventKey === "measurements:cockpit-taps:v1" && event.state === "present");
const receiptFiles = measurement.payload.measurements[0].value.files;
const tapRoot = path.join(args["output-dir"], "cockpit-taps");
let checked = 0;
for (const file of receiptFiles) {
  const bytes = readFileSync(path.join(tapRoot, ...file.path.split("/")));
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== file.sha256) {
    console.error(`${file.path} does not re-hash to the receipt's ${file.sha256}`);
    process.exit(1);
  }
  checked += 1;
}
console.log(`${checked} tap files re-hash to Run ${runId}'s receipt`);

const { labPrismDecodedPlanesSha256, labPrismDeriveResponse, resetLabPrismDeriveCache } = await import("@/lib/lab/lab-prism-derive-server");
const { relativeChange, parseSafetensors } = await import("@/lib/lab/viz/prism-derive");
resetLabPrismDeriveCache();
const packagePayload = receipt.links["workflow-package"].latestEvent.payload;
const deps = {
  readTaps: (id) => (id === runId ? { artifactSha256: measurement.payload.artifactSha256, value: measurement.payload.measurements[0].value } : null),
  readTake: () => ({
    packageId: packagePayload.packageId,
    revisionId: packagePayload.revisionId,
    width: 1920,
    height: 1088,
    memoryPolicy: args.run ? JSON.parse(readFileSync(args.run, "utf8")).run?.memoryPolicy?.id ?? null : null,
    decodedPlanesSha256: labPrismDecodedPlanesSha256(receipt, measurement.payload.artifactSha256),
  }),
  outputDir: args["output-dir"],
};
const started = Date.now();
const response = await labPrismDeriveResponse(runId, { kind: "index", stage: null, step: null, arm: null, of: null }, null, deps);
if (response.status !== 200) {
  console.error(`the index answered ${response.status}: ${await response.text()}`);
  process.exit(1);
}
const index = await response.json();
console.log(`index derived in ${Date.now() - started} ms; lane ${index.lane}; video ${index.standing.video.label}; audio ${index.standing.audio.label}`);
console.log(`seed: ${index.labels.seed}`);

const failures = [];
const expect = (what, got, want, round = sig3) => {
  const ok = typeof got === "number" && round(got) === round(want);
  console.log(`${ok ? "ok  " : "FAIL"} ${what.padEnd(40)} derived ${typeof got === "number" ? got.toFixed(6) : got}  known ${want}`);
  if (!ok) failures.push(what);
};
const stepOf = (stage, step) => index.stages.find((entry) => entry.stage === stage).steps[step];
for (const [key, want] of Object.entries(KNOWN.relL2)) {
  const [stage, step] = key.split(":");
  expect(`${key} relL2 ||deaf-real||/||real||`, stepOf(stage, Number(step)).arms.deaf.relL2, want);
}
for (const [key, want] of Object.entries(KNOWN.audioRel)) {
  const [stage, step] = key.split(":");
  expect(`${key} audio relative change`, stepOf(stage, Number(step)).arms.deaf.audioRel, want);
}
/* The real guess's own movement across steps the first look spanned (not adjacent), by the derivation's own function. */
const realVideo = (step) => parseSafetensors(new Uint8Array(readFileSync(path.join(tapRoot, ...stepOf("stage1", step).real.path.split("/"))))).get("pred/video").data;
for (const [key, want] of Object.entries(KNOWN.realMoves)) {
  const [from, to] = key.split(":")[1].split("->").map(Number);
  expect(`${key} real guess moves`, relativeChange(realVideo(from), realVideo(to)), want);
}
expect("stage1:4 channel-constant norm share", stepOf("stage1", 4).arms.deaf.channelConstant.normShare, KNOWN.channelConstantNormShareStage1Eval4, sig1);
/*
 * "The delta grows along the clip (latent frame 0, pinned to the keyframe, least)." Measured per latent
 * frame here, the growth holds at stage 1 step 4, and frame 0 is least at stage 2, where the keyframe is
 * pinned; at stage 1 steps 0 and 4 it is NOT (frames 1-2 are, frame 0 is about 0.15): stage 1 still
 * predicts the first frame (its mask is not a full pin), which the first look's sentence ran together.
 */
const growth = stepOf("stage1", 4).arms.deaf.perLatentFrame;
const quarter = Math.floor(growth.length / 4);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const [head, tail] = [mean(growth.slice(0, quarter)), mean(growth.slice(-quarter))];
console.log(`${tail > 2 * head ? "ok  " : "FAIL"} stage1:4 the delta grows along the clip: first quarter ${head.toFixed(3)}, last quarter ${tail.toFixed(3)}`);
if (!(tail > 2 * head)) failures.push("growth along the clip");
for (const step of [0, 2]) {
  const frames = stepOf("stage2", step).arms.deaf.perLatentFrame;
  const least = frames.indexOf(Math.min(...frames));
  console.log(`${least === 0 ? "ok  " : "FAIL"} stage2:${step} latent frame 0 (the pinned keyframe) is least: ${frames[0].toFixed(3)} against a median ${[...frames].sort((a, b) => a - b)[frames.length >> 1].toFixed(3)}`);
  if (least !== 0) failures.push(`stage2:${step} frame 0 least`);
}
for (const step of [0, 4]) {
  const frames = stepOf("stage1", step).arms.deaf.perLatentFrame;
  console.log(`note stage1:${step} frame 0 is ${frames[0].toFixed(3)}, least is frame ${frames.indexOf(Math.min(...frames))} at ${Math.min(...frames).toFixed(3)}: stage 1 still predicts the first frame`);
}

console.log("\nper step (arm deaf): relL2 | audio | ruler into / out of | direction into / out of | channel-constant norm share | map max, top-tenth energy");
for (const stage of index.stages) {
  for (const step of stage.steps) {
    const deaf = step.arms.deaf;
    console.log(`${stage.stage} step ${step.step} sigma ${step.sigma}: ${deaf.relL2.toFixed(4)} | ${deaf.audioRel.toFixed(4)} | ${step.ruler.intoStep?.toFixed(4) ?? "  -   "} / ${step.ruler.outOfStep?.toFixed(4) ?? "  -   "} | ${deaf.direction.intoStep?.toFixed(3) ?? "  -  "} / ${deaf.direction.outOfStep?.toFixed(3) ?? "  -  "} | ${deaf.channelConstant.normShare.toFixed(3)} | ${deaf.map.max.toFixed(3)}, ${deaf.map.top10EnergyShare.toFixed(3)}`);
  }
}
if (failures.length) {
  console.error(`\nKNOWN ANSWER NOT REPRODUCED: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("\nKNOWN ANSWER REPRODUCED to 3 significant figures");
