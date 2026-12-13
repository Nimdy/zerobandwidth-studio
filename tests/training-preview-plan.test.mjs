/**
 * THE PREVIEW PLAN (Training Studio B6-B8, issue #181): which steps
 * ai-toolkit samples, the config block the plan becomes, what a Start refuses
 * in it, and what it costs. Pure, plus one run of the real supervisor over
 * the fake trainer, which samples exactly where ai-toolkit ecee894 does, to
 * hold `previewSteps` to the trainer's own behaviour rather than to itself.
 *
 * What is held:
 *   1. the steps: every / every other / ends, with and without step 0, a
 *      resume never re-sampling its start or step 0; and the fake trainer,
 *      given the compiled config, samples exactly those steps;
 *   2. with no plan the config is BYTE-FOR-BYTE what every v1 run wrote
 *      (tests/fixtures/trainer/aitk-config-v1-golden.json, captured from the
 *      config writer before previews existed), so a stopped v1 run resumes;
 *   3. with a plan: sampling on, the cells' words and seeds in order, 9-frame
 *      clips (MEASURED_REFERENCE §8cj: one frame ignored the words at 3 of 7
 *      seeds), CFG 3, 20 steps, no first_sample block, trigger_word still null;
 *   4. every refusal: a held-out cell without the trigger, a bleed cell
 *      holding it (any case, any sub-word), a memorization cell that is not a
 *      train caption byte for byte, more than 8 cells, "--" (ai-toolkit reads
 *      a flag), spaces around the words (ai-toolkit strips them), a seed that
 *      is -1 or not whole, a house value changed, cells out of order;
 *   5. the cost: points x cells x the scaled estimate (58.6 s in run 209a154c
 *      x 68.5/37.5 for 9 frames, +-10%), or this run's own median still once
 *      there is one.
 *
 * Break-tested 2026-09-28, each by hand, seen red, restored:
 *   - the "--" refusal removed: test 4 fails;
 *   - the no-plan sample block with its keys in another order: test 2 fails;
 *   - `previewSteps` counting a resume's start step (`>=` for `>`): test 1
 *     fails (ai-toolkit never samples a launch's first step, and the fake
 *     trainer follows it).
 *   - (review of the Studio, 2026-09-28) an off plan's cells checked like an
 *     on plan's: test 4 fails (a Start with previews off refused for a
 *     judging cell without the trigger, although nothing would be drawn).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { readJsonl, runFolder, sandbox, startSupervisor, writeSpec } from "./training-fixtures.mjs";

const { previewSteps, parsePreviewPlan, aitkSampleConfig, previewCost, previewSupervisorSpec, PREVIEW_HOUSE } = await import("@/lib/training/training-preview-plan");
const { trainingRecipe, TRAINING_RECIPES } = await import("@/lib/training/training-recipes");
const { trainerBackend } = await import("@/lib/training/trainer-backends");

const V2 = trainingRecipe("ltx25-subject-clips121-v2");
const SMOKE = trainingRecipe("ltx25-subject-smoke-30");
const TRIGGER = "bndw";
const SET = { trigger: TRIGGER, trainCaptions: ["bndw on a rain rooftop at night", "bndw, close, neon light"] };

function plan(overrides = {}, cells = null) {
  return {
    version: 1, density: "every", step0: true, ...PREVIEW_HOUSE,
    cells: cells ?? [
      { index: 0, prompt: "bndw stands in the unworldly matrix world", seed: 424242, label: "matrix", purpose: "held-out", source: "typed" },
      { index: 1, prompt: "bndw dances in the massive rave crowd", seed: 77, label: "rave", purpose: "held-out", source: "from-take:34adb79b-0000-4000-8000-000000000000" },
    ],
    ...overrides,
  };
}

function parsed(value) {
  const result = parsePreviewPlan(value, SET);
  assert.deepEqual(result.refusals, [], JSON.stringify(result.refusals));
  return result.plan;
}

test("1. the steps ai-toolkit samples, and the fake trainer samples exactly those from the compiled config", async () => {
  const every = parsed(plan());
  assert.deepEqual(previewSteps(every, V2), [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000], "11 columns");
  assert.deepEqual(previewSteps(parsed(plan({ density: "every-other" })), V2), [0, 200, 400, 600, 800, 1000]);
  assert.deepEqual(previewSteps(parsed(plan({ density: "ends" })), V2), [0, 1000]);
  assert.deepEqual(previewSteps(parsed(plan({ step0: false })), V2), [100, 200, 300, 400, 500, 600, 700, 800, 900, 1000]);
  assert.deepEqual(previewSteps(every, V2, 400), [500, 600, 700, 800, 900, 1000], "a resume from 400 samples neither 0 nor 400 again");
  assert.deepEqual(previewSteps(parsed(plan({ density: "off" })), V2), []);
  assert.deepEqual(previewSteps(null, V2), []);
  assert.deepEqual(previewSupervisorSpec(every, V2), { cells: 2, sampleEvery: 100, step0: true, final: true });

  // The trainer's own behaviour: the smoke recipe, every other save point, no step 0.
  const smokePlan = parsed(plan({ density: "every-other", step0: false }));
  const expected = previewSteps(smokePlan, SMOKE);
  assert.deepEqual(expected, [20, 30]);
  const backend = trainerBackend("ai-toolkit");
  const root = await sandbox("plan-steps");
  const runDir = await runFolder(root, { steps: 30, saveEvery: 10 });
  const compiled = backend.config({ install: backend.install(root), recipe: SMOKE, runDir, stillsDir: path.join(runDir, "dataset", "stills"), clipsDir: null, previewPlan: smokePlan });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(path.join(runDir, "config.json"), JSON.stringify(compiled.json, null, 1));
  await writeSpec(runDir, { launchId: "steps", fake: { step_s: 0.01, sample_s: 0.01 }, previews: previewSupervisorSpec(smokePlan, SMOKE) });
  await startSupervisor(runDir).exited;
  const drawn = [...new Set((await readJsonl(path.join(runDir, "samples.jsonl"))).map((row) => row.step))];
  assert.deepEqual(drawn, expected, "the steps the trainer sampled are the steps the plan says");
});

test("2. with no plan the config is byte-for-byte what every v1 run wrote, so a stopped v1 run still resumes", () => {
  const golden = JSON.parse(readFileSync(path.join(process.cwd(), "tests", "fixtures", "trainer", "aitk-config-v1-golden.json"), "utf8"));
  const backend = trainerBackend("ai-toolkit");
  const install = backend.install("/trainers");
  const runDir = "/trainers/runs/00000000-0000-4000-8000-000000000000";
  /* ai-toolkit's v1 recipes: the golden configs are theirs (the ltx-trainer recipes have a config of their own). */
  const v1 = TRAINING_RECIPES.filter((recipe) => recipe.version === 1 && recipe.backend === "ai-toolkit");
  assert.equal(v1.length, 3);
  for (const recipe of v1) {
    for (const previewPlan of [undefined, null, parsed(plan({ density: "off" }))]) {
      const config = backend.config({ install, recipe, runDir, stillsDir: `${runDir}/dataset/stills`, clipsDir: recipe.clipFrames ? `${runDir}/dataset/clips` : null, previewPlan });
      assert.equal(JSON.stringify(config.json, null, 1), golden[recipe.id], `${recipe.id} with ${previewPlan === undefined ? "no" : previewPlan === null ? "a null" : "an off"} plan`);
    }
  }
});

test("3. a plan's config: sampling on, its words and seeds in order, 9-frame clips at CFG 3 and 20 steps (§8cj), no first_sample, trigger_word null", () => {
  const p = parsed(plan({ step0: false }));
  const block = aitkSampleConfig(p, V2);
  assert.deepEqual(block.train, { disable_sampling: false, skip_first_sample: true, force_first_sample: false });
  assert.deepEqual(block.sample, {
    sampler: "flowmatch", sample_every: 100, width: 960, height: 544, num_frames: 9, fps: 24, format: "png",
    guidance_scale: 3, sample_steps: 20, walk_seed: false, network_multiplier: 1, neg: "",
    samples: [{ prompt: "bndw stands in the unworldly matrix world", seed: 424242 }, { prompt: "bndw dances in the massive rave crowd", seed: 77 }],
  });
  const backend = trainerBackend("ai-toolkit");
  const config = backend.config({ install: backend.install("/t"), recipe: V2, runDir: "/t/runs/x", stillsDir: "/t/runs/x/dataset/stills", clipsDir: "/t/runs/x/dataset/clips", previewPlan: p });
  const process0 = config.json.config.process[0];
  assert.equal(process0.trigger_word, null, "nothing is added to a caption or a preview prompt");
  assert.equal("first_sample" in process0, false);
  assert.deepEqual(process0.sample.samples.map((sample) => sample.prompt), p.cells.map((cell) => cell.prompt), "the words, byte for byte");
  assert.equal(process0.save.save_every, 100);
  assert.equal(process0.save.max_step_saves_to_keep, 11, "every checkpoint is kept");
});

test("4. every refusal, in its own words; a good plan keeps only the fields the server stores", () => {
  const refusals = (value) => parsePreviewPlan(value, SET).refusals.map((refusal) => refusal.code);
  const cell = (extra) => ({ index: 0, prompt: "bndw walks in neon rain", seed: 1, label: "", purpose: "held-out", source: "typed", ...extra });
  assert.deepEqual(refusals(plan({}, [cell({ prompt: "a woman walks in neon rain" })])), ["preview-held-out-trigger"]);
  assert.deepEqual(refusals(plan({}, [cell({ purpose: "bleed", prompt: "A woman walks, BNDWx style" })])), ["preview-bleed-trigger"], "any case, any sub-word");
  assert.deepEqual(refusals(plan({}, [cell({ purpose: "bleed", prompt: "A woman walks in neon rain" })])), []);
  assert.deepEqual(refusals(plan({}, [cell({ purpose: "memorization", prompt: "bndw on a rain rooftop at night " })])), ["preview-space", "preview-memorization-caption"]);
  assert.deepEqual(refusals(plan({}, [cell({ purpose: "memorization", prompt: "bndw on a rain rooftop at night" })])), []);
  assert.deepEqual(refusals(plan({}, [cell({ prompt: "bndw walks in neon rain --w 64" })])), ["preview-flag"]);
  assert.deepEqual(refusals(plan({}, [cell({ prompt: " bndw walks in neon rain" })])), ["preview-space"]);
  assert.deepEqual(refusals(plan({}, [cell({ seed: -1 })])), ["preview-seed"]);
  assert.deepEqual(refusals(plan({}, [cell({ seed: 1.5 })])), ["preview-seed"]);
  assert.deepEqual(refusals(plan({}, [cell({ index: 1 })])), ["preview-cell-index"]);
  assert.deepEqual(refusals(plan({}, Array.from({ length: 9 }, (_, index) => cell({ index })))), ["preview-cells-max"]);
  assert.deepEqual(refusals(plan({ width: 1024 })), ["preview-house"]);
  assert.deepEqual(refusals(plan({ density: "sometimes" })), ["preview-density"]);
  assert.deepEqual(refusals(plan({}, [])), ["preview-cells-none"]);
  assert.deepEqual(refusals(plan({ density: "off" }, [])), []);
  // Previews off samples nothing (sampling disabled), so a judging cell still without the trigger refuses nothing, and no cell is stored.
  const off = parsePreviewPlan(plan({ density: "off", step0: false }, [cell({ prompt: "a woman walks in neon rain" })]), SET);
  assert.deepEqual(off.refusals, [], "an off plan is not refused for a cell it will never draw");
  assert.deepEqual(off.plan.cells, []);
  assert.equal(aitkSampleConfig(off.plan, V2).train.disable_sampling, true);
  assert.match(parsePreviewPlan(plan({}, [cell({ prompt: "bndw walks --seed 3" })]), SET).refusals[0].message, /reads everything after "--" in a sample prompt as a flag/);

  const good = parsePreviewPlan({ ...plan(), extra: "dropped", cells: plan().cells.map((entry) => ({ ...entry, note: "dropped too" })) }, SET);
  assert.deepEqual(good.refusals, []);
  assert.deepEqual(Object.keys(good.plan).sort(), ["cells", "density", "frames", "guidance", "height", "sampler", "step0", "steps", "version", "width"]);
  assert.deepEqual(Object.keys(good.plan.cells[0]).sort(), ["index", "label", "prompt", "purpose", "seed", "source"]);
  assert.equal(parsePreviewPlan(undefined, SET).plan, null, "no plan is no previews");
});

test("5. the cost: points x cells x seconds a still, by arithmetic until the run measures its own", () => {
  const p = parsed(plan({}, Array.from({ length: 4 }, (_, index) => ({ index, prompt: `bndw cell ${index}`, seed: index, label: "", purpose: "held-out", source: "typed" }))));
  const arithmetic = previewCost(p, V2);
  assert.equal(arithmetic.points, 11);
  assert.equal(arithmetic.stills, 44);
  assert.equal(arithmetic.basis, "arithmetic");
  // §8cj: 58.6 s a 1-frame preview inside run 209a154c, scaled by the probe's 68.5 / 37.5 s for 9 frames, +-10%.
  const point = (58.6 * 68.5) / 37.5;
  assert.ok(Math.abs(arithmetic.lowS - 44 * point * 0.9) < 1e-6, `${arithmetic.lowS}`);
  assert.ok(Math.abs(arithmetic.highS - 44 * point * 1.1) < 1e-6, `${arithmetic.highS}`);
  assert.match(arithmetic.arithmetic, /not yet timed in a run/);
  const measured = previewCost(p, V2, 100);
  assert.equal(measured.basis, "measured");
  assert.equal(measured.lowS, 4400);
  assert.equal(measured.highS, 4400);
});
