import { test } from "node:test";
import assert from "node:assert/strict";
import binding from "../lib/forensics/research-scenes/lego-30k.json" with { type: "json" };
import { researchPerCameraMeasurements } from "../lib/forensics/research-scene-measurements.ts";

function fixture() {
  const data = { iteration: 30000 };
  for (const [key, split, count, name] of [["train", "train", 8, "train"], ["val", "validation", 8, "val"], ["heldOut", "test", 200, "test"]]) {
    data[key] = { n: count, ssim: 0.99, psnrDb: 40, nMAE: 0.01,
      perView: binding.cameras.filter(camera => camera.split === split).slice(0, count).map((camera, i) => ({
        name: `${name}:${i}:${camera.id.split(":")[1]}.png`, split: name, pixelCount: camera.width * camera.height,
        ssim: 0.8 + i / 2000, psnrDb: 30 + i / 200, nMAE: 0.02 + i / 20000,
      })) };
  }
  return data;
}

test("per-camera measurements retain their own numbers and evaluation binding, leaving unmeasured views absent", () => {
  const evaluation = fixture(), rows = researchPerCameraMeasurements(evaluation, binding.cameras, binding.evaluation.sha256);
  assert.equal(Object.keys(rows).length, 216);
  assert.equal(rows["train:r_2"].ssim, evaluation.train.perView[2].ssim);
  assert.notEqual(rows["train:r_2"].ssim, evaluation.train.ssim);
  assert.equal(rows["train:r_2"].scope, "historical-per-camera");
  assert.equal(rows["train:r_2"].evaluationSha256, binding.evaluation.sha256);
  assert.equal(rows["train:r_99"], undefined);
  assert.equal(rows["test:r_199"].nMAE, evaluation.heldOut.perView[199].nMAE);
});

test("duplicate, cross-split, invalid and unbound historical observations are rejected", () => {
  for (const mutate of [
    data => { data.train.perView[1].name = data.train.perView[0].name; },
    data => { data.train.perView[0].split = "test"; },
    data => { data.train.perView[0].pixelCount--; },
    data => { data.val.perView[0].ssim = NaN; },
    data => { data.heldOut.n--; },
  ]) {
    const data = fixture(); mutate(data);
    assert.throws(() => researchPerCameraMeasurements(data, binding.cameras, binding.evaluation.sha256));
  }
  assert.throws(() => researchPerCameraMeasurements(fixture(), binding.cameras, "unbound"));
});
