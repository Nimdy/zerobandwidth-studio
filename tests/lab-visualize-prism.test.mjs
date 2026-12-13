/**
 * THE PRISM LAYER IN VISUALIZE (Visualize v2 #1, slice 2, 2026-09-27).
 *
 * The Prism route derives every number from a take's own re-hashed tap
 * tensors and carries the take's standing under its lane's recorded parity
 * verdict (tests/lab-prism-derive-route.test.mjs). This holds what the take
 * view does with that answer, through the real modules and components, on the
 * REAL route answers for Run 2245e3ae (the i2v gate's DEAF take) and Run
 * db86e194 (an a2v take with all five arms), committed under
 * tests/fixtures/lab-prism-view/ (numbers, hashes and labels; no words):
 *
 *   1. the layer's own selftest holds, and each of its checks fails on the
 *      defect it names (a broken function handed to it);
 *   2. the lanes on the real take reproduce the route's numbers and the first
 *      look's known answer, each beside the real guess's own step (the ruler),
 *      stage 1's eight steps then stage 2's three, each with its own σ;
 *   3. the verdict chip and the standing are the recorded data's: PASS scoped to
 *      video, pending, or none; a take the route calls an unverified
 *      observation is never printed as observational, whatever its lane's
 *      verdict;
 *   4. every lane says what it is: a one-step counterfactual on the real take,
 *      intervention or outside the distilled model's cfg-1 use; on an i2v take
 *      DEAF is deaf to the sound the model is inventing and no song is drawn;
 *      the audio stream carries its "not certified" words; two arms that print
 *      the same numbers are said to be one result;
 *   5. the tab asks for the Prism only for a take made on a Prism package, by
 *      GET, and a take without taps shows nothing new;
 *   6. in the Prism view v1's keys move the Prism (a step, a latent frame, an
 *      arm, the first step), a step is a HARD CUT across stages, and a new
 *      step never shows the previous step's picture under its name;
 *   7. the Prism stage is v1's stage box: the same fit, every row an item of
 *      the held column, nothing but the picture gives;
 *   8. the loader asks the route one thing at a time, the picture's first, and
 *      keeps no failure;
 *   9. a Prism link round-trips, and a link naming what the take did not record
 *      opens on what it did;
 *  10. a saved Prism frame's stamp carries the standing and the labels, built
 *      from the answer alone (which holds no words);
 *  11. (review of b761dcea) each arm's lane carries ITS OWN standing: on the
 *      five-arm take only DEAF, the arm the a2v gate ran, is observational, and
 *      the stage's standing line names the chosen arm's; every arm's label is
 *      read from prismArmLabel itself, on both lanes, not from a fixture; a cut
 *      to a step in memory paints its planes in the render that shows it; no row
 *      of the held column comes and goes with latent frame 0 or a refused read;
 *      and every frame of a Save loop names its own step's σ, standing and
 *      tensors, not the first step's.
 *
 * Break-tested 2026-09-27, each mutation applied to the source, this file run,
 * and the source restored (scratchpad mutate.py):
 *   - prismVerdictChip giving a lane PASS's take the standing "observational"
 *     whatever the route said fails test 3 (the unverified take printed
 *     "observational"), and through the layer's selftest 1, 5, 6 and 7 (a
 *     failed selftest draws no Prism);
 *   - usePrismData relabelling the last step's answers with the new step's
 *     name while its own are read fails test 6 at the held hard cut;
 *   - prismMove wrapping from stage 2's last step to stage 1's first fails 1,
 *     and through the selftest 5, 6 and 7;
 *   - the tab asking /prism for every take fails test 5;
 *   - prismRuler preferring the step INTO the step fails 1 and 2 (and 5-7);
 *   - the loader pumping a second read while one is in flight fails test 8;
 *   - PrismPanel drawing the song note on an i2v take fails test 4;
 *   - the layer's root without stage-fit:contents, and min-h-0 on the step
 *     scrubber's row, each fail test 7;
 *   - prismPlayNext cutting to a step whose tensors are not yet read fails
 *     the play test (a recorded loop showed "reading" quadrants before it).
 *
 * Break-tested 2026-09-28 (the review's findings, scratchpad
 * prism-view3/mutate.py, each restored): the layer's standing line or a
 * panel lane printing the real pass's standing for every arm fails 11 (per-arm
 * standing); PROBE tagged outside cfg 1, or no arm a text arm, fails the label
 * test; usePrismData reading a step's answers only in an effect fails the
 * in-memory cut test, and keeping the last step's answers under a new step's
 * name fails 6; frame 0's caveat or a read error back as a readout line fails
 * 7, and so does the chosen arm's standing line or the readout's beat line
 * without stage-fit:truncate (a line that wraps with the arm); the Save loop
 * stamping every frame with its first step's lines fails the loop test.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

const view = await import("@/lib/lab/viz/prism-view");
const { createPrismLoader } = await import("@/lib/lab/viz/prism-loader");
const { parseVisualizeLink, visualizeHref, formatPrismLink, parsePrismLink } = await import("@/lib/lab/viz/viz-link");
const { benchModelFromReceipt } = await import("@/lib/lab/viz/bench-model");
const { projectLabFlightSpans } = await import("@/lib/lab/viz/flight-spans");

const I2V = JSON.parse(readFileSync("tests/fixtures/lab-prism-view/index-2245e3ae-i2v-deaf.json", "utf8"));
const A2V = JSON.parse(readFileSync("tests/fixtures/lab-prism-view/index-db86e194-a2v-five-arms.json", "utf8"));
const PLACEHOLDER_PROMPT = "A placeholder prompt for the Prism test: nobody's words.";
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const sig3 = (value) => Number(value.toPrecision(3));
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

// ---------------------------------------------------------------- 1. selftest

test("the layer's selftest holds, and each check fails on the defect it names", () => {
  const clean = view.prismViewSelftest();
  assert.equal(clean.ok, true, JSON.stringify(clean.checks.filter((entry) => !entry.ok)));
  assert.ok(clean.checks.length >= 9);
  const impl = view.PRISM_VIEW_IMPL;
  const failsOn = (broken, name) => {
    const result = view.prismViewSelftest({ ...impl, ...broken });
    assert.equal(result.ok, false, `${name}: the broken function passed`);
    const failed = result.checks.filter((entry) => !entry.ok).map((entry) => entry.name);
    assert.ok(failed.some((entry) => entry.startsWith(name)), `${name}: failed ${failed.join(" | ")}`);
  };
  failsOn({ prismSteps: (index) => [...impl.prismSteps(index)].sort((a, b) => (b.sigma ?? 0) - (a.sigma ?? 0)) }, "steps");
  /* Wrapping from the last step to the first: a cut that is not the take's order. */
  failsOn({
    prismMove: (index, selection, action) => {
      if (action.kind !== "step" || action.big) return impl.prismMove(index, selection, action);
      const steps = impl.prismSteps(index);
      const here = steps.findIndex((entry) => entry.stage === selection.stage && entry.step === selection.step);
      return view.withStep(index, selection, steps[(here + action.direction + steps.length) % steps.length]);
    },
  }, "hard cuts");
  /* The ruler read INTO the step everywhere it exists. */
  failsOn({
    prismLane: (index, arm) => {
      const lane = impl.prismLane(index, arm);
      return { ...lane, points: lane.points.map((point) => ({ ...point, ruler: index.stages.find((stage) => stage.stage === point.step.stage).steps[point.step.step].ruler.intoStep ?? point.ruler })) };
    },
  }, "ruler");
  /* Arms matched by their files' SHA-256, which differ by the arm's name in each file's header. */
  failsOn({
    prismMatchingArms: (index) => {
      const arms = index.arms.map((entry) => entry.arm);
      const pairs = [];
      for (let a = 0; a < arms.length; a += 1) {
        for (let b = a + 1; b < arms.length; b += 1) {
          if (index.stages.every((stage) => stage.steps.every((step) => step.arms[arms[a]]?.sha256 === step.arms[arms[b]]?.sha256))) pairs.push([arms[a], arms[b]]);
        }
      }
      return pairs;
    },
  }, "matching arms");
  failsOn({ prismMapScale: (index, arm) => index.stages.at(-1).steps.at(-1).arms[arm].map.p995 }, "scale");
  failsOn({ paintPrismMap: (values, shape, frame, scale, ramp) => impl.paintPrismMap(values, shape, Math.max(0, frame - 1), scale, ramp) }, "paint");
  failsOn({ paintPrismDepiction: (rgb, shape, frame) => impl.paintPrismDepiction(rgb, shape, 0) }, "depiction");
  failsOn({ prismRamp: () => (t) => (t < 0.5 ? [255, 255, 0] : [0, 0, 255]) }, "ramp");
  failsOn({ prismVerdictChip: (index) => ({ ...impl.prismVerdictChip(index), standing: { standing: "observational", label: "observational", reason: "" }, tone: "good" }) }, "verdict");
});

// ---------------------------------------------------------------- 2. the real take's lanes

test("the real take's lanes reproduce the route's numbers and the known answer, each beside one real step", () => {
  const index = view.readPrismIndex(I2V);
  const steps = view.prismSteps(index);
  assert.deepEqual(steps.map((entry) => `${entry.stage}:${entry.step}`), [...Array.from({ length: 8 }, (_, k) => `stage1:${k}`), "stage2:0", "stage2:1", "stage2:2"], "stage 1's eight steps, then stage 2's three");
  assert.equal(view.prismStepSigmaText(steps[5]), "σ 0.909375 → 0.725", "each step's own two σ, as the tap recorded them");
  assert.equal(view.prismStepSigmaText(steps[0]), "σ 1.0 → 0.99375");
  assert.equal(view.prismStepSigmaText(steps[10]), "σ 0.4219 → 0.0");
  const lane = view.prismLane(index, "deaf");
  const at = (stage, step) => lane.points.find((point) => point.step.stage === stage && point.step.step === step);
  /* The first look's known answer (the main session's numpy, prism-look/look.py). */
  assert.equal(sig3(at("stage1", 0).relL2), 0.239);
  assert.equal(sig3(at("stage1", 4).relL2), 0.233);
  assert.equal(sig3(at("stage1", 7).relL2), 0.0519);
  assert.equal(sig3(at("stage2", 0).relL2), 0.0936);
  assert.equal(sig3(at("stage2", 2).relL2), 0.0334);
  assert.equal(sig3(at("stage1", 0).audioRel), 0.175);
  /* One real step: out of the step, into it at a stage's last step. */
  assert.deepEqual([at("stage1", 0).rulerSide, at("stage1", 7).rulerSide, at("stage2", 2).rulerSide], ["out of", "into", "into"]);
  assert.equal(sig3(at("stage1", 4).ruler), 0.387);
  assert.equal(Number(at("stage1", 4).ofRealStep.toFixed(2)), 0.6, "DEAF at step 5 moves the guess 0.60 of one real step");
  const scale = view.prismLaneScale([lane]);
  assert.ok(scale >= 0.4217 && scale < 0.43, `one scale for the lane and its ruler: ${scale}`);
  const readout = view.prismReadout(index, { stage: "stage1", step: 4, arm: "deaf", latentFrame: 15 });
  assert.equal(readout.beat, "PRISM · DEAF · stage 1 step 5 of 8 · σ 0.975 → 0.909375 · latent frame 15 (frames 113–120)");
  assert.match(readout.clock, /^‖deaf − real‖\/‖real‖ 0\.233 · one real step 0\.387 \(out of\), 0\.60 of it$/);
});

// ---------------------------------------------------------------- 3. verdict and standing

async function panel(index, selection) {
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/prism-panel"] });
  const { PrismPanel } = await runtime.load("@/components/rnd/lab/viz/prism-panel");
  const tree = runtime.render(PrismPanel, { index, selection, onSelect: () => undefined });
  runtime.dispose();
  return tree;
}

test("the verdict chip and the standing are the recorded data's; an unverified take is never printed as observational", async () => {
  const pass = view.readPrismIndex(I2V);
  const chip = view.prismVerdictChip(pass);
  assert.equal(chip.state, "pass");
  assert.equal(chip.text, "i2v gate PASS · scope video");
  assert.equal(chip.standing.label, "observational (parity gate PASS, video)");
  assert.match(chip.detail, /ltx25-lab-prism-i2v-two-stage at ltx25-lab-prism-i2v-two-stage@sha256:4907ff40/);
  assert.match(chip.detail, /verdict file sha256 7f3fb8d115b9/, "the recorded verdict file's own digest");
  const passTree = text(await panel(pass, view.prismDefaultSelection(pass)));
  assert.match(passTree, /this take's video: observational \(parity gate PASS, video\)/);
  assert.match(passTree, /fa9ffdfc/, "the verdict's Runs, as recorded");

  /* The route's answer for a take whose revision its lane's PASS does not certify. */
  const notCertified = { standing: "unverified-observation", label: "unverified observation", reason: "The verdict certifies ltx25-lab-prism-i2v-two-stage at 4907ff40dfe3; this take ran 000000000000." };
  const unverified = view.readPrismIndex({
    ...I2V,
    standing: { video: notCertified, audio: { ...notCertified, reason: "same" }, arms: { deaf: notCertified } },
  });
  const unverifiedChip = view.prismVerdictChip(unverified);
  assert.equal(unverifiedChip.text, "i2v gate PASS · scope video", "the lane's verdict is still its verdict");
  assert.equal(unverifiedChip.tone, "warm");
  const unverifiedText = text(await panel(unverified, view.prismDefaultSelection(unverified)));
  assert.match(unverifiedText, /this take's video: unverified observation/);
  assert.doesNotMatch(unverifiedText, /observational \(/, "no tensor of an unverified take is called observational");

  const pending = view.readPrismIndex({ ...I2V, standing: unverified.standing, verdict: { ...I2V.verdict, state: "pending", verdict: null, scope: null, streams: [], runs: [], verdictFile: null, pending: { sparkDir: "~/x", startedAt: null, note: "the gate is running" } } });
  assert.equal(view.prismVerdictChip(pending).text, "i2v gate pending");
  const none = view.readPrismIndex({ ...I2V, lane: null, verdict: null, standing: unverified.standing });
  assert.equal(view.prismVerdictChip(none).state, "none");
  assert.equal(view.prismVerdictChip(none).text, "no recorded parity gate for this take");

  const never = { standing: "never-observational", label: "never observational: the parity gate's break-test", reason: "x" };
  const breakTest = view.readPrismIndex({ ...I2V, standing: { video: never, audio: never, arms: { deaf: never } } });
  assert.equal(view.prismVerdictChip(breakTest).tone, "danger");

  assert.throws(() => view.readPrismIndex({ ...I2V, standing: { video: { standing: "observational" } } }), /standing is not one the route writes/, "a malformed standing is refused, never drawn");
  assert.throws(() => view.readPrismIndex({ ...I2V, standing: { video: I2V.standing.video, audio: I2V.standing.audio } }), /no standing per arm/, "an answer with no standing per arm is refused, never drawn under the take's");
  assert.throws(() => view.readPrismIndex({ ...A2V, standing: { ...A2V.standing, arms: { deaf: A2V.standing.arms.deaf } } }), /mute arm's's standing|mute arm's standing/, "nor one missing an arm it lists");
});

test("each arm's lane carries its own standing: on the five-arm take only DEAF, the arm the gate ran, is observational", async () => {
  const a2v = view.readPrismIndex(A2V);
  assert.deepEqual(a2v.verdict.exercisedArms, ["deaf"], "the a2v gate ran DEAF alone");
  assert.equal(a2v.standing.video.label, "observational (parity gate PASS, video; this take's planes are the twin's)", "the real pass stands on its own planes");
  assert.match(a2v.standing.video.reason, /decoded video planes \(sha256 4633d0d59230\) are the gate twin's/);
  const tree = await panel(a2v, view.prismDefaultSelection(a2v));
  const lanes = renderedNodes(tree, (node) => node.props?.["data-prism-lane"] !== undefined);
  const standingOf = (lane) => renderedNodes(lane, (node) => node.props?.["data-prism-arm-standing"] !== undefined)[0];
  for (const lane of lanes) {
    const arm = lane.props["data-prism-lane"];
    const node = standingOf(lane);
    if (arm === "deaf") {
      assert.equal(node.props["data-prism-arm-standing"], "observational", arm);
      assert.equal(text(node), "observational (parity gate PASS, video; this take's planes are the twin's)", arm);
    } else {
      assert.equal(node.props["data-prism-arm-standing"], "unverified-observation", arm);
      assert.equal(text(node), "unverified observation (arm not exercised by the parity gate)", arm);
    }
  }
  assert.match(text(tree), /The gate ran DEAF under the studio memory policy ?: an arm it never ran is an unverified observation here/);

  /* The stage's standing line names the chosen arm's standing beside the real pass's, never the real pass's alone. */
  const runtime = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/prism-layer"] });
  const { PrismStageColumn } = await runtime.load("@/components/rnd/lab/viz/prism-layer");
  const loader = createPrismLoader({ map: () => new Promise(() => {}), depiction: () => new Promise(() => {}) });
  const line = (arm) => {
    const layer = runtime.render(PrismStageColumn, { index: a2v, selection: { ...view.prismDefaultSelection(a2v), arm }, loader, aspect: 16 / 9, apiRef: { current: null }, onSelect: () => undefined });
    return renderedNodes(layer, (node) => node.props?.["data-prism-standing-line"] !== undefined)[0];
  };
  const probe = line("probe");
  assert.equal(probe.props["data-prism-standing-line"], "unverified-observation");
  assert.match(text(probe), /These tensors: the real pass observational \(parity gate PASS, video; this take's planes are the twin's\) PROBE unverified observation \(arm not exercised by the parity gate\) · intervention/);
  assert.equal(line("deaf").props["data-prism-standing-line"], "observational");
  runtime.dispose();
  loader.dispose();
});

test("every arm's label is the code's, on both lanes: DEAF, MUTE and PROBE intervene, UNPROMPTED and NEGATIVE are text arms outside cfg 1", async () => {
  const { prismArmLabel } = await import("@/lib/lab/viz/prism-labels");
  const { LAB_PRISM_ARMS } = await import("@/lib/comfy/ltx25-lab-prism-packages");
  assert.deepEqual(LAB_PRISM_ARMS.map((arm) => arm.arm).sort(), ["deaf", "mute", "negative", "probe", "unprompted"], "a new arm must be named here before it is labelled");
  const INTERVENTION = ["deaf", "mute", "probe"];
  for (const lane of ["i2v", "a2v"]) {
    for (const { arm } of LAB_PRISM_ARMS) {
      const label = prismArmLabel(arm, lane);
      const what = `${lane} ${arm}`;
      assert.equal(label.arm, arm, what);
      assert.equal(label.tag, INTERVENTION.includes(arm) ? "intervention" : "outside the distilled model's cfg-1 use", what);
      assert.equal(label.textArm, !INTERVENTION.includes(arm), `${what}: only the text arms carry words`);
      assert.equal(label.oneStep, "one-step counterfactual on the real take", what);
    }
  }
  assert.match(prismArmLabel("deaf", "i2v").meaning, /^deaf to the sound the model is inventing: a2v cross-attention off; this lane never hears your song$/);
  assert.match(prismArmLabel("deaf", "a2v").meaning, /^deaf to your song: a2v cross-attention off/);
  assert.doesNotMatch(prismArmLabel("deaf", "i2v").meaning, /your song:/);
  assert.equal(prismArmLabel("rogue", "i2v").tag, "unknown arm", "an arm this build does not know is never tagged as one it does");
  /* And the panel prints the text-arm sentence from that flag, on the code's labels (not the fixture's). */
  const a2v = view.readPrismIndex({ ...A2V, arms: A2V.arms.map((entry) => prismArmLabel(entry.arm, "a2v")) });
  const tree = await panel(a2v, view.prismDefaultSelection(a2v));
  for (const lane of renderedNodes(tree, (node) => node.props?.["data-prism-lane"] !== undefined)) {
    const arm = lane.props["data-prism-lane"];
    const says = /its words never leave the take and never reach an export/.test(text(lane));
    assert.equal(says, !INTERVENTION.includes(arm), arm);
  }
});

// ---------------------------------------------------------------- 4. what each lane says

test("every lane says what it is, DEAF on an i2v take is deaf to the invented sound, and no song is drawn under it", async () => {
  const i2v = view.readPrismIndex(I2V);
  const i2vTree = await panel(i2v, view.prismDefaultSelection(i2v));
  const i2vText = text(i2vTree);
  assert.equal(renderedNodes(i2vTree, (node) => node.props?.["data-prism-lane"] !== undefined).length, 1, "one lane per arm the take recorded");
  assert.match(i2vText, /deaf to the sound the model is inventing/);
  assert.match(i2vText, /one-step counterfactual on the real take/);
  assert.equal(renderedNodes(i2vTree, (node) => node.props?.["data-prism-tag"] === "intervention").length, 1);
  assert.equal(renderedNodes(i2vTree, (node) => node.props?.["data-prism-song"] === "none").length, 1, "no song is drawn on an i2v take");
  assert.doesNotMatch(i2vText, /song is its fixed input/);
  assert.match(i2vText, /not certified: LTX audio does not reproduce run to run/, "the audio stream's standing, in the verdict's own terms");
  assert.match(i2vText, /one take at one seed \(stage1 424242, stage2 42\)/);
  assert.match(i2vText, /depiction \(latent2rgb\), not a decode/);

  const a2v = view.readPrismIndex(A2V);
  const a2vTree = await panel(a2v, view.prismDefaultSelection(a2v));
  const a2vText = text(a2vTree);
  const lanes = renderedNodes(a2vTree, (node) => node.props?.["data-prism-lane"] !== undefined);
  assert.deepEqual(lanes.map((node) => node.props["data-prism-lane"]), ["deaf", "mute", "negative", "probe", "unprompted"], "one lane per arm, in the take's order");
  for (const lane of lanes) {
    const tag = renderedNodes(lane, (node) => node.props?.["data-prism-tag"] !== undefined)[0].props["data-prism-tag"];
    const arm = lane.props["data-prism-lane"];
    assert.equal(tag, ["unprompted", "negative"].includes(arm) ? "outside the distilled model's cfg-1 use" : "intervention", arm);
    assert.match(text(lane), /one-step counterfactual on the real take/, arm);
    if (["unprompted", "negative"].includes(arm)) assert.match(text(lane), /its words never leave the take and never reach an export/, arm);
  }
  assert.match(a2vText, /deaf to your song/);
  assert.equal(renderedNodes(a2vTree, (node) => node.props?.["data-prism-song"] === "a2v").length, 1);
  assert.match(a2vText, /An a2v take's song is its fixed input/);
  assert.match(a2vText, /no song is drawn here/, "the song may be drawn on an a2v take, and this slice says it is not drawn yet");
  assert.match(a2vText, /not certified: this lane's clip carries your song/);
  assert.deepEqual(view.prismMatchingArms(a2v), [["negative", "unprompted"]], "on this take NEGATIVE printed UNPROMPTED's numbers at every step");
  assert.match(a2vText, /NEGATIVE and UNPROMPTED print the same numbers at every step/);
  assert.match(a2vText, /equal numbers are what is shown, not equal tensors/);
});

// ---------------------------------------------------------------- 5 and 6. the tab

const RUN = "2245e3ae-f2cd-4676-8121-57d596693e17";

function bench(packageId) {
  const graph = JSON.parse(readFileSync("templates/ltx25-lab-i2v-two-stage.json", "utf8"));
  graph["1007"].inputs.text = PLACEHOLDER_PROMPT;
  const receipt = {
    status: "available", runId: RUN, run: null, evidenceEpoch: null, history: [], artifacts: { inputs: [], outputs: [] }, unavailableReason: null, message: null,
    links: { "executed-graph": { state: "present", latestEvent: { payload: { graph, graphSha256: "f".repeat(64) } } } },
  };
  return {
    runId: RUN, mode: "i2v", packageId, revisionId: `${packageId}@sha256:1`, status: "succeeded", runSeed: 424242,
    createdAt: "2026-09-27T00:00:00Z", startedAt: null, finishedAt: null,
    model: benchModelFromReceipt(receipt),
    manifest: { sha256: "c".repeat(64), artifacts: [], totalBytes: 1 },
    output: { sha256: "e".repeat(64), byteLength: 1, mediaKind: "video", probe: { width: 1920, height: 1088, frames: 121, fps: 24, videoCodec: "h264", pixelFormat: "yuv420p", audioCodec: "aac" }, probeError: null },
    telemetry: { memory: null, engine: null, source: "x" },
    floors: null, memoryPolicy: null, receiptWindow: null,
  };
}

function meta() {
  return {
    runId: RUN, outputSha256: "e".repeat(64), version: 1, width: 1920, height: 1088, frames: 121, probeFrames: 121, fps: 24, pixelFormat: "yuv420p",
    decode: { width: 480, height: 272, filter: "area", pixelFormat: "rgb24" },
    lattice: { gridWidth: 60, gridHeight: 34, latentFrames: 16, grouping: "0, then 8k-7..8k", bytes: 60 * 34 * 16 * 3 },
    atlas: { tileWidth: 240, tileHeight: 136, columns: 15, rows: 9, frames: 121, stride: 1, quality: 85, width: 3600, height: 1224 },
    frameMeans: Array.from({ length: 121 }, () => [10, 20, 30]), luma: Array.from({ length: 121 }, () => 18), meanAbsDelta: [null, ...Array.from({ length: 120 }, () => 1)], computedMs: 1,
  };
}

/** Every request the tab sends, answered from fixtures; the Prism's map and depictions are synthetic bytes of the stage's shape. */
function interceptHttp({ packageId, prism, hold = null, fail = null }) {
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method ?? "GET").toUpperCase() });
    if (hold && hold.pattern.test(url)) await hold.until;
    if (fail && fail.test(url)) return new Response(JSON.stringify({ error: "arm-deaf/eval-004.safetensors no longer re-hashes to the SHA-256 its receipt records, so it is not served." }), { status: 409, headers: { "content-type": "application/json" } });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("/api/lab/runs?")) return json({ runs: [] });
    if (url.endsWith("/bench")) return json(bench(packageId));
    if (url.endsWith("/flight")) {
      return json({
        runId: RUN, runStatus: "succeeded", record: "none", source: "none", label: "no timeline recorded", provenance: "nothing recorded",
        expiresAt: null, clock: "cockpit", t0: null, events: 0, capped: false, projection: projectLabFlightSpans([]), receiptWindow: null, check: null,
        coverage: { checked: false, basis: "no graph", expected: 0, accounted: 0, missing: [] }, gaps: [],
      });
    }
    if (url.includes("/pixels?kind=meta")) return json(meta());
    if (url.includes("/pixels?kind=lattice")) return new Response(new Uint8Array(60 * 34 * 16 * 3), { status: 200, headers: { "x-lattice-dims": "16,34,60,3" } });
    if (url.endsWith("/prism")) return prism ? json(prism) : json({ error: "That Lab Run's receipt holds no Prism taps." }, 404);
    const kind = /[?&]kind=(map|depiction)/.exec(url)?.[1];
    if (kind && prism) {
      const stage = /[?&]stage=(stage\d)/.exec(url)[1];
      const grid = prism.stages.find((entry) => entry.stage === stage).grid;
      const count = grid.frames * grid.height * grid.width;
      return kind === "map"
        ? new Response(new Float32Array(count).fill(0.1).buffer, { status: 200, headers: { "x-prism-shape": `${grid.frames},${grid.height},${grid.width}` } })
        : new Response(new Uint8Array(count * 3).fill(90), { status: 200, headers: { "x-prism-shape": `${grid.frames},${grid.height},${grid.width},3` } });
    }
    return new Response("{}", { status: 404 });
  };
  return requests;
}

const PRISM_CLIENT = [
  "@/components/rnd/lab/viz/visualize-tab",
  "@/components/rnd/lab/viz/prism-layer",
  "@/components/rnd/lab/viz/prism-controls",
  "@/components/rnd/lab/viz/prism-panel",
];

async function openTab(t, { packageId, prism, initialPrism = null, hold = null, fail = null }) {
  const requests = interceptHttp({ packageId, prism, hold, fail });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: PRISM_CLIENT });
  t.after(() => runtime.dispose());
  const { LabVisualizeTab } = await runtime.load("@/components/rnd/lab/viz/visualize-tab");
  const props = { initialRunId: RUN, initialMoment: { regime: "make", seconds: 3 }, initialPrism };
  const settle = async () => {
    for (let round = 0; round < 6; round += 1) {
      runtime.render(LabVisualizeTab, props);
      await runtime.flushEffects();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  await settle();
  return { requests, settle, draw: () => runtime.render(LabVisualizeTab, props) };
}

const viewRadios = (tree) => renderedNodes(tree, (node) => node.type === "button" && node.props.role === "radio" && node.props.title && /^(Develop|Film|Block|Prism)$/.test(text(node).trim()));

test("the tab asks for the Prism only for a take made on a Prism package, by GET, and a take without taps shows nothing new", async (t) => {
  const plain = await openTab(t, { packageId: "ltx25-lab-i2v-two-stage", prism: I2V });
  assert.ok(!plain.requests.some((request) => request.url.includes("/prism")), "a take on a plain package never asks for the Prism");
  assert.deepEqual(viewRadios(plain.draw()).map((node) => text(node).trim()), ["Develop", "Film", "Block"]);

  const untapped = await openTab(t, { packageId: "ltx25-lab-prism-i2v-two-stage", prism: null });
  assert.equal(untapped.requests.filter((request) => request.url.endsWith("/prism")).length, 1, "a Prism package's take is asked once");
  const untappedTree = untapped.draw();
  assert.deepEqual(viewRadios(untappedTree).map((node) => text(node).trim()), ["Develop", "Film", "Block"], "whose receipt holds no taps: nothing new");
  assert.doesNotMatch(text(untappedTree), /Prism/);

  const tapped = await openTab(t, { packageId: "ltx25-lab-prism-i2v-two-stage", prism: I2V });
  assert.deepEqual(viewRadios(tapped.draw()).map((node) => text(node).trim()), ["Develop", "Film", "Block", "Prism"]);
  assert.deepEqual([...new Set(tapped.requests.map((request) => request.method))], ["GET"]);
  assert.equal(renderedNodes(tapped.draw(), (node) => node.props?.["aria-label"] === "Counterfactual Prism").length, 0, "the Prism's lanes wait for its view");
});

test("in the Prism view v1's keys move the Prism, a step is a hard cut across stages, and a new step never shows the last one's picture", async (t) => {
  /* Stage 2's first step is held from the start, so nothing of it is in memory when the cut reaches it (the reads behind would otherwise have fetched it). */
  let release;
  const hold = { pattern: /stage=stage2&step=0&/, until: new Promise((resolve) => { release = resolve; }) };
  const { draw, settle, requests } = await openTab(t, { packageId: "ltx25-lab-prism-a2v", prism: A2V, initialPrism: { stage: "stage1", step: 7, arm: "deaf", latentFrame: 15 }, hold });
  const checkedStep = () => {
    const radio = renderedNodes(draw(), (node) => node.type === "button" && node.props.role === "radio" && node.props["aria-checked"] === true && /^stage \d step/.test(node.props.title ?? ""))[0];
    return radio?.props.title.replace(/:.*/, "");
  };
  const chosenFrame = () => renderedNodes(draw(), (node) => node.type === "button" && node.props["aria-pressed"] === true && /^latent frame/.test(node.props["aria-label"] ?? ""))[0]?.props["aria-label"].replace(/ \(.*/, "");
  const chosenArm = () => renderedNodes(draw(), (node) => node.props?.["data-prism-lane"] !== undefined && /border-accent/.test(node.props.className))[0]?.props["data-prism-lane"];
  const stagePlanes = () => renderedNodes(draw(), (node) => node.type === "opaque-component" && /prism-stage:PrismStage$/.test(node.props.component))[0]?.props;
  assert.equal(viewRadios(draw()).find((node) => node.props["aria-checked"])?.props.title.startsWith("PRISM"), true, "the link opened the Prism view");
  assert.equal(checkedStep(), "stage 1 step 8 of 8");
  assert.equal(chosenFrame(), "latent frame 15");
  assert.equal(chosenArm(), "deaf");
  assert.ok(stagePlanes()?.planes, "the step's own tensors arrived and were painted");

  const root = renderedNodes(draw(), (node) => typeof node.props?.onKeyDown === "function" && node.props["aria-label"]?.startsWith("Visualize one take"))[0];
  assert.match(root.props["aria-label"], /Prism view/);
  const press = (key, shiftKey = false) => renderedNodes(draw(), (node) => typeof node.props?.onKeyDown === "function" && node.props["aria-label"]?.startsWith("Visualize one take"))[0]
    .props.onKeyDown({ key, target: { tagName: "DIV", getAttribute: () => null }, preventDefault() {}, shiftKey, metaKey: false, ctrlKey: false, altKey: false });

  /* The next step's answers are held: the cut must show nothing for it, never stage 1's picture under stage 2's name. */
  press("ArrowRight");
  assert.equal(checkedStep(), "stage 2 step 1 of 3", "→ from stage 1's last step cuts to stage 2's first");
  /* The effects run (as React runs them after the commit) while the step's reads are still held. */
  await settle();
  assert.equal(stagePlanes()?.planes, null, "while its tensors are read the new step shows nothing, not the old step's picture");
  assert.match(stagePlanes()?.status ?? "", /reading stage 2 step 1/);
  release();
  await settle();
  assert.ok(stagePlanes()?.planes, "and its own picture once they arrive");

  press("ArrowRight", true);
  assert.equal(chosenFrame(), "latent frame 15", "Shift → at the last latent frame holds");
  press("ArrowLeft", true);
  assert.equal(chosenFrame(), "latent frame 14", "Shift ← a latent frame");
  press("3");
  assert.equal(chosenArm(), "negative", "3 the third arm's lane");
  press("R");
  assert.equal(checkedStep(), "stage 1 step 1 of 8", "R the first step");
  press("ArrowLeft");
  assert.equal(checkedStep(), "stage 1 step 1 of 8", "← at the first step holds: no wrap");
  await settle();
  assert.ok(requests.some((request) => /\/prism\?kind=map&stage=stage1&step=0&arm=negative$/.test(request.url)), "the arm's map at that step was read");
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"], "and every read was a GET");
});

test("playing the steps holds each drawn step, cuts only to a step already read, and ends at the take's last", () => {
  const index = view.readPrismIndex(I2V);
  const at = { stage: "stage1", step: 7, arm: "deaf", latentFrame: 3 };
  const ready = () => true;
  assert.equal(view.prismPlayNext(index, at, { heldMs: 500, dwellMs: 1400, ready }), "wait", "held less than its dwell");
  assert.equal(view.prismPlayNext(index, at, { heldMs: 1500, dwellMs: 1400, ready: () => false }), "wait", "the next step's tensors are not read: no cut onto \"reading\"");
  assert.deepEqual(view.prismPlayNext(index, at, { heldMs: 1500, dwellMs: 1400, ready }), { ...at, stage: "stage2", step: 0 }, "then a hard cut from stage 1's last step to stage 2's first");
  assert.equal(view.prismPlayNext(index, { ...at, stage: "stage2", step: 2 }, { heldMs: 99_999, dwellMs: 1400, ready }), "end", "and no wrap at the take's last step");
});

test("a cut to a step already in memory paints that step's planes in the render that shows it, never \"reading\" first", async (t) => {
  const index = view.readPrismIndex(I2V);
  const grid = (stage) => index.stages.find((entry) => entry.stage === stage).grid;
  /* Every answer is filled with its own step's number, so a plane says which step it was painted from. */
  const loader = createPrismLoader({
    map: async (stage, step) => { const g = grid(stage); return { values: new Float32Array(g.frames * g.height * g.width).fill(0.01 * (step + 1)), shape: g }; },
    depiction: async (stage, step) => { const g = grid(stage); return { rgb: new Uint8Array(g.frames * g.height * g.width * 3).fill(10 + step), shape: g }; },
  });
  t.after(() => loader.dispose());
  for (const step of [3, 4]) {
    for (const request of [{ kind: "map", stage: "stage1", step, arm: "deaf" }, { kind: "depiction", stage: "stage1", step, of: "real" }, { kind: "depiction", stage: "stage1", step, of: "deaf" }]) await loader.now(request);
  }
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/prism-layer"] });
  t.after(() => runtime.dispose());
  const { PrismStageColumn } = await runtime.load("@/components/rnd/lab/viz/prism-layer");
  const at = (step) => runtime.render(PrismStageColumn, { index, selection: { stage: "stage1", step, arm: "deaf", latentFrame: 5 }, loader, aspect: 1920 / 1088, apiRef: { current: null }, onSelect: () => undefined });
  const stageProps = (tree) => renderedNodes(tree, (node) => node.type === "opaque-component" && /prism-stage:PrismStage$/.test(node.props.component))[0].props;
  const first = stageProps(at(3));
  assert.ok(first.planes, "the first render of a step in memory already carries its planes");
  assert.equal(first.planes.real.data[0], 13, "stage 1 step 4's own depiction");
  await runtime.flushEffects();
  /* The cut: the very next render, before any effect has run. */
  const cut = stageProps(at(4));
  assert.ok(cut.planes, "the render that shows the cut carries the new step's planes: the stage never paints \"reading\" for a step in memory");
  assert.equal(cut.planes.real.data[0], 14, "and they are stage 1 step 5's, never step 4's under step 5's name");
});

// ---------------------------------------------------------------- 7. v1's stage box

test("the Prism stage is v1's stage box: the same fit, every row an item of the held column, only the picture gives", async (t) => {
  const { draw } = await openTab(t, { packageId: "ltx25-lab-prism-i2v-two-stage", prism: I2V, initialPrism: { stage: "stage1", step: 4, arm: "deaf", latentFrame: 15 } });
  const roots = await componentRuntime({ clientModules: ["@/components/rnd/lab/viz/prism-stage", "@/components/rnd/lab/viz/prism-controls"] });
  t.after(() => roots.dispose());
  const words = (node) => String(node?.props?.className ?? "").split(/\s+/).filter(Boolean);
  const children = (node) => [node?.props?.children].flat(Infinity).filter((child) => child && typeof child === "object");
  /* A component row is read by its own root element, as tests/lab-visualize-stage-fit.test.mjs reads v1's. */
  const rootOf = async (node) => {
    if (node.type !== "opaque-component") return node;
    const [specifier, name] = node.props.component.split(":");
    const { component, ...props } = node.props;
    return roots.render((await roots.load(specifier))[name], { ...props, apiRef: props.apiRef ?? { current: null } });
  };
  /* The column's flex items: a display: contents box is no box, its children stand in its place. */
  const flexItems = async (container) => {
    const items = [];
    for (const child of children(container)) {
      const root = await rootOf(child);
      if (words(root).includes("stage-fit:contents")) items.push(...(await flexItems(root)));
      else items.push(root);
    }
    return items;
  };
  const column = renderedNodes(draw(), (node) => node.props?.["data-stage-column"] !== undefined)[0];
  const [inner, ...more] = children(column);
  assert.deepEqual(more, [], "the column holds one box");
  assert.ok(words(inner).includes("stage-fit:min-h-0"), "which may shrink to the column");
  const items = (await flexItems(inner)).filter((node) => !words(node).includes("absolute") && node.type !== "video");
  const fit = items.find((node) => node.props?.["data-stage-fit"] !== undefined);
  assert.ok(fit, "the Prism picture's fit box is one of the column's rows, through display: contents boxes only");
  for (const word of ["stage-fit:h-[calc((100cqw_-_2px)/var(--stage-aspect)_+_2px)]", "stage-fit:min-h-[10rem]", "stage-fit:[container-type:size]"]) assert.ok(words(fit).includes(word), `the Block's own fit: ${word}`);
  const stage = renderedNodes(await rootOf(renderedNodes(inner, (node) => /prism-stage:PrismStage$/.test(node.props?.component ?? ""))[0]), (node) => node.props?.["data-prism-stage"] !== undefined)[0];
  assert.equal(stage.props.style["--stage-aspect"], String(1920 / 1088), "at the take's own shape, as the Block's stage");
  const box = renderedNodes(fit, (node) => node !== fit && typeof node.type === "string" && words(node).includes("border"))[0];
  assert.ok(words(box).includes("stage-fit:w-[min(100cqw,calc((100cqh_-_2px)*var(--stage-aspect)_+_2px))]"), "its width the smaller of the column's width and its height at the take's shape");
  const picture = renderedNodes(box, (node) => words(node).includes("aspect-(--stage-aspect)"))[0];
  assert.ok(picture && words(picture).includes("w-full"), "the picture keeps the take's shape and fills its box");
  for (const label of ["Prism transport", undefined]) assert.ok(items.some((node) => node.props?.["aria-label"] === label || (label === undefined && node.props?.role === "radiogroup")), `a row: ${label ?? "the step scrubber"}`);
  const rows = items.filter((node) => node !== fit);
  assert.ok(rows.length >= 6, `the readout, the standing, the scrubber, the strip, the legend, the tags, the transport and the keys are rows: ${rows.length}`);
  const offenders = rows.filter((node) => words(node).some((word) => /(?:^|:)(?:min-h-|max-h-|flex-1$|flex-auto$|grow$|overflow-(?:auto|hidden|scroll|[xy]-(?:auto|hidden|scroll))$)/.test(word)));
  assert.deepEqual(offenders.map((node) => words(node).join(" ")), [], "no Prism row may shrink under its content, carry a floor, scroll itself or grow: only the picture gives");

  /*
   * NO ROW COMES AND GOES WITH THE SELECTION. Latent frame 0's caveat and a step that cannot be read were extra
   * lines of the readout row, so choosing frame 0 took their height from the fit box and the picture shrank
   * (review of b761dcea: 745.6x422.5 to 693.5x393.0 at 1440x900). Every row but the picture's own box has the
   * same elements at latent frame 15, at latent frame 0, and on a step whose read was refused.
   */
  /* The rows' elements, by type and nesting (a chosen bar's ring or a tone is a class, never a line). */
  const shape = (node) => (node && typeof node === "object" ? `${node.type}[${children(node).map(shape).join(",")}]` : "");
  const rowsAt = async (options) => {
    const opened = await openTab(t, { packageId: "ltx25-lab-prism-i2v-two-stage", prism: I2V, ...options });
    const tree = opened.draw();
    const inner = children(renderedNodes(tree, (node) => node.props?.["data-stage-column"] !== undefined)[0])[0];
    const all = (await flexItems(inner)).filter((node) => !words(node).includes("absolute") && node.type !== "video");
    const stageNode = renderedNodes(tree, (node) => node.type === "opaque-component" && /prism-stage:PrismStage$/.test(node.props.component))[0];
    const raw = all.filter((node) => node.props?.["data-stage-fit"] === undefined);
    return { rows: raw.map(shape), raw, stage: stageNode.props };
  };
  const at15 = await rowsAt({ initialPrism: { stage: "stage1", step: 4, arm: "deaf", latentFrame: 15 } });
  const at0 = await rowsAt({ initialPrism: { stage: "stage1", step: 4, arm: "deaf", latentFrame: 0 } });
  const refused = await rowsAt({ initialPrism: { stage: "stage1", step: 4, arm: "deaf", latentFrame: 15 }, fail: /kind=map&stage=stage1&step=4&/ });
  assert.ok(at15.stage.planes && at0.stage.planes, "both frames drawn");
  assert.equal(refused.stage.planes, null, "the refused step draws no picture");
  assert.deepEqual(at0.rows, at15.rows, "latent frame 0 adds no row and no line to any row");
  assert.deepEqual(refused.rows, at15.rows, "a refused read adds no row and no line to any row");
  assert.match(at0.stage.labels.caveat, /^Latent frame 0 is the take's frame 0 alone: the fixed map draws it in other colours than the rest, so compare frame 0 with frame 0\.$/, "frame 0's caveat is drawn in the picture");
  assert.equal(at15.stage.labels.caveat, null);
  assert.match(refused.stage.status, /^The Prism could not read this step: .*no longer re-hashes/, "and the refusal is said in the picture's quadrants, in the route's words");

  /*
   * NOR A LINE COMES AND GOES WITH THE ARM. A row whose words change length with the selection (the readout, the
   * standing of the chosen arm) holds every line to one line where the stage is held (stage-fit:truncate, the whole
   * sentence in its title): wrapped, a longer label took a line from the picture each time the arm changed
   * (1280x720, Run db86e194: 401.5 to 374.1 px, measured in Chromium).
   */
  const unclamped = (node, clamped = false) => {
    if (!node || typeof node !== "object") return [];
    const here = clamped || words(node).includes("stage-fit:truncate");
    const direct = [node.props?.children].flat(Infinity).some((child) => typeof child === "string" || typeof child === "number");
    return [...(direct && !here ? [node] : []), ...children(node).flatMap((child) => unclamped(child, here))];
  };
  const a2vAt = (arm, step) => rowsAt({ packageId: "ltx25-lab-prism-a2v", prism: A2V, initialPrism: { stage: step < 8 ? "stage1" : "stage2", step: step % 8, arm, latentFrame: 15 } });
  const selections = [await a2vAt("deaf", 4), await a2vAt("unprompted", 4), await a2vAt("probe", 10)];
  assert.deepEqual(selections[1].rows, selections[0].rows, "another arm adds no row and no element");
  let varying = 0;
  selections[0].raw.forEach((row, n) => {
    const lengths = new Set(selections.map((entry) => text(entry.raw[n]).length));
    if (lengths.size === 1) return;
    varying += 1;
    assert.deepEqual(unclamped(row).map((node) => `${node.type}: ${text(node).slice(0, 60)}`), [], `a row whose words change length with the selection is held to one line a line: ${text(row).slice(0, 80)}`);
  });
  assert.ok(varying >= 2, `the readout and the standing change with the arm and the step (${varying} rows did)`);
});

// ---------------------------------------------------------------- 8. the loader

test("the loader asks one thing at a time, the picture's first, and keeps no failure", async () => {
  const log = [];
  let inFlight = 0;
  let peak = 0;
  let failNext = true;
  const answer = (label) => new Promise((resolve, reject) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    log.push(label);
    setImmediate(() => {
      inFlight -= 1;
      if (label === "map:stage1:3:deaf" && failNext) { failNext = false; reject(new Error("409 changed")); return; }
      resolve({ label });
    });
  });
  const loader = createPrismLoader({
    map: (stage, step, arm) => answer(`map:${stage}:${step}:${arm}`),
    depiction: (stage, step, of) => answer(`depiction:${stage}:${step}:${of}`),
  });
  loader.later([1, 2, 3, 4].map((step) => ({ kind: "map", stage: "stage1", step, arm: "deaf" })));
  const now = loader.now({ kind: "depiction", stage: "stage2", step: 0, of: "real" });
  await now;
  assert.equal(log[0], "map:stage1:1:deaf", "the read already on the wire finishes");
  assert.equal(log[1], "depiction:stage2:0:real", "then the picture's, ahead of everything queued behind");
  for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(peak, 1, "never two at once: the route derives one thing at a time");
  assert.equal(loader.peek({ kind: "map", stage: "stage1", step: 3, arm: "deaf" }), undefined, "a refused read is not kept");
  await assert.doesNotReject(loader.now({ kind: "map", stage: "stage1", step: 3, arm: "deaf" }), "asking again asks the route again");
  assert.equal(log.filter((label) => label === "map:stage1:3:deaf").length, 2);
  loader.later([{ kind: "map", stage: "stage2", step: 1, arm: "mute" }, { kind: "map", stage: "stage2", step: 2, arm: "mute" }]);
  loader.dropLater();
  for (let tick = 0; tick < 10; tick += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(log.filter((label) => label.endsWith(":mute")).length <= 1, "a new arm drops the old arm's queue");
  loader.dispose();
});

// ---------------------------------------------------------------- 9. the link

test("a Prism link round-trips, and a link naming what the take did not record opens on what it did", () => {
  const link = { stage: "stage2", step: 1, arm: "deaf", latentFrame: 9 };
  assert.equal(formatPrismLink(link), "stage2.1.deaf.9");
  assert.deepEqual(parsePrismLink("stage2.1.deaf.9"), link);
  const href = visualizeHref({ runId: RUN, prism: formatPrismLink(link) });
  assert.equal(href, `/rnd?tab=visualize&run=${RUN}&p=stage2.1.deaf.9`);
  const params = Object.fromEntries(new URL(`http://x${href}`).searchParams);
  assert.deepEqual(parseVisualizeLink(params).prism, link);
  assert.equal(parseVisualizeLink({ p: "stage2.1.deaf.9" }).prism ?? null, null, "a Prism place without a take is nothing");
  assert.ok(!("prism" in parseVisualizeLink({ run: RUN })), "a link without one carries no Prism key (the film link's shape is unchanged)");
  for (const bad of ["stage2.1.DEAF.9", "stage2.1.deaf", "stage2.-1.deaf.9", "x.1.deaf.9", "stage2.1.de af.9"]) assert.equal(parsePrismLink(bad), null, bad);

  const index = view.readPrismIndex(I2V);
  assert.deepEqual(view.prismDefaultSelection(index, link), link);
  assert.deepEqual(view.prismDefaultSelection(index, { ...link, step: 9 }).step, 0, "a step the take did not record opens on its first");
  assert.equal(view.prismDefaultSelection(index, { ...link, arm: "mute" }).arm, "deaf", "an arm it did not record opens on its first arm");
  const fallback = view.prismDefaultSelection(index, { ...link, latentFrame: 99 });
  const profile = index.stages[1].steps[1].arms.deaf.perLatentFrame;
  assert.equal(fallback.latentFrame, profile.indexOf(Math.max(...profile)), "a latent frame it does not have opens where the change is largest");
});

// ---------------------------------------------------------------- 10. the stamp

test("a saved Prism frame's stamp carries the standing, the labels and the tensors' digests, from the answer alone", () => {
  const index = view.readPrismIndex(A2V);
  const lines = view.prismStampLines(index, { stage: "stage1", step: 4, arm: "negative", latentFrame: 0 }, { loopSeconds: 10 });
  const all = lines.join("\n");
  assert.match(all, /Run db86e194-dab7-486b-a4d3-a4f72dfbb75b · ltx25-lab-prism-a2v · stage 1 step 5\/8 σ 0\.975 → 0\.909375 · NEGATIVE · latent frame 0 \+ 10 s of the steps played as hard cuts/);
  assert.match(all, /outside the distilled model's cfg-1 use · one-step counterfactual on the real take/);
  assert.match(all, /video: observational \(parity gate PASS, video; this take's planes are the twin's\) \(a2v gate PASS · scope video\) · NEGATIVE: unverified observation \(arm not exercised by the parity gate\)/);
  assert.match(all, /audio: not certified: this lane's clip carries your song/);
  assert.match(all, /tensor taps re-hashed: real [0-9a-f]{12} · negative 86d16982d0ec/);
  assert.match(all, /depiction \(latent2rgb\), not a decode/);
  assert.match(all, /one take at one seed/);
  assert.doesNotMatch(all, new RegExp(PLACEHOLDER_PROMPT.slice(0, 20)), "a take's words are not in the answer, so they are not on the frame");
});

test("Save loop stamps every frame with the step that frame shows: its σ and its tensors' digests, not the first step's", async (t) => {
  const { draw, settle } = await openTab(t, { packageId: "ltx25-lab-prism-a2v", prism: A2V, initialPrism: { stage: "stage1", step: 7, arm: "deaf", latentFrame: 15 } });
  /* The browser's part, stood in for: a 2D context that records what is written on the file's frames, and a recorder that records nothing. */
  const written = [];
  const ctx = { font: "", fillStyle: "", textBaseline: "", measureText: (line) => ({ width: line.length * 7 }), fillText: (line) => { written.push(line); }, fillRect() {}, drawImage() {} };
  const previous = { document: globalThis.document, MediaRecorder: globalThis.MediaRecorder };
  globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, captureStream: () => ({}) }) };
  globalThis.MediaRecorder = class {
    static isTypeSupported(mime) { return mime === "video/webm"; }
    constructor() { this.state = "inactive"; this.mimeType = "video/webm"; }
    start() { this.state = "recording"; }
    stop() { this.state = "inactive"; }
  };
  t.after(() => { globalThis.document = previous.document; globalThis.MediaRecorder = previous.MediaRecorder; });
  /* The loop's ten seconds, and the steps' own timer, are not waited for: every step here is chosen by a key. */
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const stage = renderedNodes(draw(), (node) => node.type === "opaque-component" && /prism-stage:PrismStage$/.test(node.props.component))[0];
  let mirror = null;
  stage.props.apiRef.current = {
    snapshot: () => null,
    mirror(target) { mirror = target; return () => { mirror = null; }; },
    canvasSize: () => ({ width: 1100, height: 620 }),
    readout: () => ({ beat: "the readout", clock: "its clock" }),
  };
  const transport = renderedNodes(draw(), (node) => node.props?.["aria-label"] === "Prism transport")[0];
  renderedNodes(transport, (node) => node.type === "button" && text(node).trim() === "Save loop")[0].props.onClick();
  await settle();
  assert.equal(typeof mirror, "function", "the loop mirrors the stage");
  const frame = () => { written.length = 0; mirror({}); return written.join(" "); };
  const digests = (stage, step, arm) => {
    const entry = A2V.stages.find((candidate) => candidate.stage === stage).steps[step];
    return `real ${entry.real.sha256.slice(0, 12)} · ${arm} ${entry.arms[arm].sha256.slice(0, 12)}`;
  };
  const first = frame();
  assert.match(first, /stage 1 step 8\/8 σ 0\.421875 → 0\.0 · DEAF/);
  assert.ok(first.includes(digests("stage1", 7, "deaf")), "the first frame names stage 1 step 8's tensors");

  const press = (key) => renderedNodes(draw(), (node) => typeof node.props?.onKeyDown === "function" && node.props["aria-label"]?.startsWith("Visualize one take"))[0]
    .props.onKeyDown({ key, target: { tagName: "DIV", getAttribute: () => null }, preventDefault() {}, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false });
  press("ArrowRight");
  await settle();
  const cut = frame();
  assert.match(cut, /stage 2 step 1\/3 σ 0\.85 → 0\.725 · DEAF/, "a frame after the cut names its own step and σ");
  assert.ok(cut.includes(digests("stage2", 0, "deaf")), "and the two tensors it shows");
  assert.ok(!cut.includes(digests("stage1", 7, "deaf")), "never the first step's");
  assert.doesNotMatch(cut, /stage 1 step 8\/8/);
  press("2");
  await settle();
  const mute = frame();
  assert.ok(mute.includes(digests("stage2", 0, "mute")), "another arm, its own tensors");
  assert.match(mute, /MUTE: unverified observation \(arm not exercised by the parity gate\)/, "and its own standing");
});


for (const standing of ["observational", "unverified-observation"]) {
  test(`an observed take without comparison arms displays its receipt standing: ${standing}`, async t => {
    const index = structuredClone(I2V);
    index.packageId = "ltx25-lab-prism-t2v-two-stage";
    index.lane = "t2v";
    index.arms = [];
    index.standing.arms = {};
    index.standing.video = { standing, label: `recorded ${standing}`, reason: "Exact configuration receipt evidence for this take only." };
    for (const stage of index.stages) for (const step of stage.steps) step.arms = {};
    const { draw, requests } = await openTab(t, { packageId: index.packageId, prism: index, initialPrism: { stage: "stage1", step: 1, arm: "real", latentFrame: 0 } });
    const tree = draw();
    const cards = renderedNodes(tree, node => node.props?.["data-prism-standing"] !== undefined);
    assert.equal(cards.length, 1, "zero comparison arms must not hide the recorded verdict");
    assert.equal(cards[0].props["data-prism-standing"], standing);
    assert.match(text(tree), /Exact configuration receipt evidence for this take only/);
    assert.match(text(tree), /Audio stream: not certified/);
    assert.deepEqual(viewRadios(tree).map(node => text(node).trim()), ["Develop", "Film", "Block"], "no comparison renderer or fabricated arm");
    assert.equal(requests.some(request => /kind=(?:map|depiction)/.test(request.url)), false);
    assert.deepEqual([...new Set(requests.map(request => request.method))], ["GET"]);
  });
}
