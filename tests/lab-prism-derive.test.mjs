/**
 * THE PRISM'S ARITHMETIC CHECKS ITSELF, AGREES WITH AN INDEPENDENT NUMPY
 * IMPLEMENTATION, AND DEPICTS A LATENT EXACTLY AS COMFYUI'S OWN PREVIEWER DOES
 * (2026-09-27, Visualize v2 #1).
 *
 *  1. `prismDerivationSelftest` holds on the shipped derivation, and FAILS,
 *     naming the right check, for each deliberate mistake handed to it:
 *     measuring against the arm instead of the real prediction, dividing the
 *     map by the arm's median, a signed "distance", a sign-blind direction,
 *     a ruler divided by the later guess, a rounded depiction;
 *  2. on the committed fixture (tests/fixtures/lab-prism-derive, written by
 *     scripts/lab-prism-derive-reference.py --fixture: three steps of a real
 *     and an arm stream, [1, 128, 3, 2, 3], with a per-channel grade and a
 *     delta that grows along the clip), every quantity equals the numpy
 *     reference's, and the swap property holds on it: the sign-free map is
 *     bit-identical with real and arm exchanged, the direction flips;
 *  3. the depiction equals ComfyUI's own Latent2RGBPreviewer with the LTXAV
 *     latent format (the fixture's bytes, made in ComfyUI's venv), and the
 *     table in lib/lab/viz/ltxav-latent-rgb.ts is ComfyUI's, checked against
 *     the fixture and, where ComfyUI's venv is present, against ComfyUI live;
 *  4. a file that is not a readable safetensors is refused, never guessed at.
 *
 * The real Run 2245e3ae's known answer (the main session's first look, to 3
 * significant figures) is reproduced by scripts/lab-prism-derive-known-answer.mjs
 * on the tap files themselves; they are 342 MB and stay out of the repo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { comfyPackNotRun, comfyPackPython } from "./comfyui-pack-host.mjs";

const derive = await import("@/lib/lab/viz/prism-derive");
const table = await import("@/lib/lab/viz/ltxav-latent-rgb");

const FIXTURE = "tests/fixtures/lab-prism-derive";
const expected = JSON.parse(readFileSync(path.join(FIXTURE, "expected.json"), "utf8"));
const load = (name) => derive.parseSafetensors(new Uint8Array(readFileSync(path.join(FIXTURE, name))));
const steps = [0, 1, 2].map((k) => ({
  real: load(`real-eval-00${k}.safetensors`),
  arm: load(`arm-eval-00${k}.safetensors`),
}));
const video = (tensors) => derive.asVideoLatent(tensors.get("pred/video"));

function close(actual, wanted, what, tolerance = 1e-9) {
  if (wanted === null) {
    assert.equal(actual, null, what);
    return;
  }
  assert.equal(typeof actual, "number", what);
  assert.ok(Math.abs(actual - wanted) <= tolerance * Math.max(1, Math.abs(wanted)), `${what}: ${actual} against ${wanted}`);
}

test("the derivation's selftest holds, and fails on each deliberate mistake, naming it", () => {
  const good = derive.prismDerivationSelftest();
  assert.equal(good.ok, true, good.checks.filter((check) => !check.ok).map((check) => `${check.name}: ${check.detail}`).join("; "));
  assert.equal(good.checks.length, 8);
  const impl = derive.PRISM_DERIVATION_IMPL;
  const failing = (mutant) => derive.prismDerivationSelftest({ ...impl, ...mutant }).checks.filter((check) => !check.ok).map((check) => check.name.split(":")[0]);
  const againstArm = (input) => {
    const step = impl.deriveArmStep(input);
    return { ...step, relL2: derive.relativeChange(input.arm.data, input.real.data) };
  };
  assert.ok(failing({ deriveArmStep: againstArm }).includes("gain"), "a delta measured against the arm");
  const mapOverArm = (input) => {
    const step = impl.deriveArmStep(input);
    const armScale = derive.medianOf(derive.tokenNorms(input.arm));
    return { ...step, map: { ...step.map, median: step.map.median * step.map.scale / armScale } };
  };
  assert.ok(failing({ deriveArmStep: mapOverArm }).includes("gain"), "a map divided by the arm's median");
  const signed = (a, b) => {
    const out = new Float64Array(a.frames * a.height * a.width);
    const tokens = out.length;
    for (let i = 0; i < a.data.length; i += 1) out[i % tokens] += b.data[i] - a.data[i];
    return out;
  };
  assert.ok(failing({ tokenDeltaNorms: signed }).includes("swap"), "a signed token distance");
  const blind = (...args) => Math.abs(impl.directionCosine(...args));
  assert.ok(failing({ directionCosine: blind }).includes("swap"), "a direction that cannot see its sign");
  const laterBase = (previous, current, next) => ({
    intoStep: previous ? derive.relativeChange(current.data, previous.data) : null,
    outOfStep: next ? derive.relativeChange(next.data, current.data) : null,
  });
  assert.ok(failing({ realStepRuler: laterBase }).includes("ruler"), "a ruler divided by the later guess");
  const rounded = (latent) => {
    const exact = impl.latentRgb(latent);
    const tokens = latent.frames * latent.height * latent.width;
    const out = new Uint8Array(exact.length);
    for (let n = 0; n < tokens; n += 1) {
      for (let k = 0; k < 3; k += 1) {
        let value = table.LTXAV_LATENT_RGB_BIAS[k];
        for (let c = 0; c < latent.channels; c += 1) value += latent.data[c * tokens + n] * table.LTXAV_LATENT_RGB_FACTORS[c][k];
        out[3 * n + k] = Math.round(Math.min(1, Math.max(0, (value + 1) / 2)) * 255);
      }
    }
    return out;
  };
  assert.ok(failing({ latentRgb: rounded }).includes("depiction"), "a depiction that rounds where ComfyUI truncates");
});

test("on the committed fixture every quantity equals the independent numpy reference", () => {
  assert.equal(expected.schema, "lab-prism-derive-fixture/v1");
  for (const [k, step] of steps.entries()) {
    const want = expected.steps[k];
    const real = video(step.real);
    const arm = video(step.arm);
    const previous = k > 0 ? video(steps[k - 1].real) : null;
    const next = k < 2 ? video(steps[k + 1].real) : null;
    const got = derive.deriveArmStep({ real, arm, realAudio: step.real.get("pred/audio").data, armAudio: step.arm.get("pred/audio").data, previousReal: previous, nextReal: next });
    const what = `step ${k}`;
    close(got.relL2, want.relL2, `${what} relL2`);
    close(got.audioRel, want.audioRel, `${what} audioRel`);
    got.perLatentFrame.forEach((value, t) => close(value, want.perLatentFrame[t], `${what} latent frame ${t}`));
    close(got.channelConstant.normShare, want.channelConstant.normShare, `${what} channel-constant norm share`);
    close(got.channelConstant.energyShare, want.channelConstant.energyShare, `${what} channel-constant energy share`);
    for (const key of ["scale", "max", "median", "p995", "top10EnergyShare"]) close(got.map[key], want.map[key], `${what} map ${key}`, key === "max" ? 1e-6 : 1e-9);
    assert.equal(got.map.values.length, want.map.values.length);
    got.map.values.forEach((value, n) => close(value, want.map.values[n], `${what} token ${n}`, 1e-6));
    close(got.direction.intoStep, want.direction.intoStep, `${what} direction into`);
    close(got.direction.outOfStep, want.direction.outOfStep, `${what} direction out of`);
    const ruler = derive.realStepRuler(previous, real, next);
    close(ruler.intoStep, want.ruler.intoStep, `${what} ruler into`);
    close(ruler.outOfStep, want.ruler.outOfStep, `${what} ruler out of`);
    /* The swap: the sign-free map cannot see it, the direction can. */
    const forward = derive.tokenDeltaNorms(real, arm);
    const backward = derive.tokenDeltaNorms(arm, real);
    assert.deepEqual(Array.from(backward), Array.from(forward), `${what}: the sign-free delta is bit-identical swapped`);
    if (previous) {
      const along = derive.directionCosine(real, arm, previous, real);
      assert.equal(derive.directionCosine(arm, real, previous, real), -along, `${what}: the direction flips swapped`);
      assert.notEqual(along, 0);
    }
  }
  /* The fixture's delta grows along the clip, as the real Run's does: the last latent frame moves most. */
  const first = expected.steps[0].perLatentFrame;
  assert.ok(first[2] > first[0] && first[2] > first[1]);
});

test("the depiction is ComfyUI's own LTXAV Latent2RGB preview, and the table is ComfyUI's", () => {
  assert.equal(expected.comfyui.format, "comfy.latent_formats.LTXAV");
  assert.equal(expected.comfyui.latentFormatsSha256, table.LTXAV_LATENT_RGB_SOURCE.fileSha256);
  assert.equal(expected.comfyui.version, table.LTXAV_LATENT_RGB_SOURCE.comfyui);
  assert.deepEqual(table.LTXAV_LATENT_RGB_FACTORS.map((row) => [...row]), expected.ltxavFactors);
  assert.deepEqual([...table.LTXAV_LATENT_RGB_BIAS], expected.ltxavBias);
  for (const [k, step] of steps.entries()) {
    for (const which of ["real", "arm"]) {
      const latent = video(step[which]);
      const mine = derive.latentRgb(latent);
      const theirs = expected.steps[k].depiction[which];
      assert.equal(mine.length, theirs.length);
      /* ComfyUI sums in float32 in its own order; a byte may differ only where the exact value sits on a boundary. */
      const tokens = latent.frames * latent.height * latent.width;
      let equal = 0;
      for (let i = 0; i < mine.length; i += 1) {
        if (mine[i] === theirs[i]) {
          equal += 1;
          continue;
        }
        const n = Math.floor(i / 3);
        const channel = i % 3;
        let exact = table.LTXAV_LATENT_RGB_BIAS[channel];
        for (let c = 0; c < latent.channels; c += 1) exact += latent.data[c * tokens + n] * table.LTXAV_LATENT_RGB_FACTORS[c][channel];
        const scaled = Math.min(1, Math.max(0, (exact + 1) / 2)) * 255;
        assert.ok(Math.abs(mine[i] - theirs[i]) === 1 && Math.abs(scaled - Math.round(scaled)) < 1e-4, `step ${k} ${which} byte ${i}: ${mine[i]} against ComfyUI's ${theirs[i]} (exact ${scaled})`);
      }
      assert.ok(equal >= mine.length - 1, `step ${k} ${which}: ${mine.length - equal} bytes differ from ComfyUI's`);
    }
  }
  const python = comfyPackPython();
  if (python === null) {
    comfyPackNotRun("the live comparison of the LTXAV table with ComfyUI's own");
    return;
  }
  // This CPU fixture supplies capability evidence instead of probing the driver.
  // The reference's bytes and arithmetic remain the independently pinned owner.
  const cpuReference = `import runpy,sys\nfrom unittest.mock import patch\nimport torch\navailability=torch.cuda.is_available\nsys.argv=['scripts/lab-prism-derive-reference.py','--factors']\nexit_code=0\nwith patch('torch.cuda.is_available',return_value=False):\n try:runpy.run_path(sys.argv[0],run_name='__main__')\n except SystemExit as result:exit_code=result.code\nassert torch.cuda.is_available is availability\nsys.exit(exit_code)\n`;
  const live = spawnSync(python, ["-c", cpuReference], { encoding: "utf8", env: { ...process.env, CUDA_VISIBLE_DEVICES: "", PYTHONDONTWRITEBYTECODE: "1" }, timeout: 120_000 });
  assert.equal(live.status, 0, live.stderr.slice(-2000));
  const comfy = JSON.parse(live.stdout.trim().split("\n").at(-1));
  assert.deepEqual(table.LTXAV_LATENT_RGB_FACTORS.map((row) => [...row]), comfy.factors, "the table is ComfyUI's, live");
  assert.deepEqual([...table.LTXAV_LATENT_RGB_BIAS], comfy.bias);
  assert.equal(comfy.comfyui.latentFormatsSha256, table.LTXAV_LATENT_RGB_SOURCE.fileSha256, "the ComfyUI this host runs is the one the table names");
});

test("a file that is not a readable safetensors is refused, never guessed at", () => {
  const good = new Uint8Array(readFileSync(path.join(FIXTURE, "real-eval-000.safetensors")));
  assert.equal(derive.parseSafetensors(good).get("pred/video").shape.join(","), "1,128,3,2,3");
  const truncated = good.subarray(0, good.length - 4);
  assert.throws(() => derive.parseSafetensors(truncated), derive.PrismTensorError, "a file cut short");
  const hugeHeader = good.slice();
  new DataView(hugeHeader.buffer).setBigUint64(0, 1n << 40n, true);
  assert.throws(() => derive.parseSafetensors(hugeHeader), /header length is out of range/);
  const garbled = good.slice();
  garbled[9] = 0x7b;
  garbled[10] = 0x7b;
  assert.throws(() => derive.parseSafetensors(garbled), /header is not JSON/);
  const header = new TextEncoder().encode(JSON.stringify({ x: { dtype: "I64", shape: [1], data_offsets: [0, 8] } }));
  const odd = new Uint8Array(8 + header.length + 8);
  new DataView(odd.buffer).setBigUint64(0, BigInt(header.length), true);
  odd.set(header, 8);
  assert.throws(() => derive.parseSafetensors(odd), /dtype "I64" is not F32, F16 or BF16/);
  assert.throws(() => derive.asVideoLatent(derive.parseSafetensors(good).get("pred/audio")), /not \[1, channels, frames, height, width\]/);
});
