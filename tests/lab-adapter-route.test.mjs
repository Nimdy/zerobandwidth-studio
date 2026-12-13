/**
 * WHO'S IN IT, AS DATA (2026-09-28, #181 Phase 3): the Lab's mode registry
 * offers the four adapter forks, their two subject slots appear only on them,
 * and the video page's route sends a take with an adapter to the right fork
 * or refuses by name where no adapter graph exists.
 *
 * Break-tested 2026-09-28, each restored: routing an adapter choice through
 * the ordinary route (dropping `if (choice.adapter)`) sends the take to a
 * package with no adapter slot and fails the first two tests; accepting any
 * string in the adapter rule fails the rule test.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";

const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const { labVideoRoute } = await import("@/lib/lab/lab-video-presets");
const { LAB_MODES, labEngineForPackage, labPackageIds, resolveLabSlotValues } = await import("@/lib/lab/lab-modes");
const { labModeOffers, labPackageHouseValues, labPackageBinding } = await import("@/lib/lab/lab-package-bindings");
const adapterPackages = await import("@/lib/comfy/ltx25-lab-adapter-packages");

const choice = (overrides) => ({ mode: "t2v", lane: "two-stage", precision: "int8", preset: "house", inputCount: 0, adapter: true, ...overrides });

test("an adapter routes every two-stage preset to its fork, INT8 or BF16, image or text", () => {
  assert.deepEqual(labVideoRoute(choice({})).engineId, "ltx-lab-t2v-adapter");
  assert.equal(labVideoRoute(choice({})).editable, false);
  assert.deepEqual(labVideoRoute(choice({})).presetValues, {});
  assert.match(labVideoRoute(choice({})).note, /production has no adapter lane/);
  assert.deepEqual(labVideoRoute(choice({ masterEncode: "crf12" })).presetValues, { saveCrf: 12 }, "production's own switch, as on text to video");
  assert.equal(labVideoRoute(choice({ precision: "bf16" })).engineId, "ltx-lab-t2v-adapter-bf16");
  assert.equal(labVideoRoute(choice({ preset: "custom" })).editable, true);
  assert.equal(labVideoRoute(choice({ preset: "max" })).engineId, "ltx-lab-t2v-adapter", "Max is House while no rung is promoted");
  assert.equal(labVideoRoute(choice({ mode: "i2v", inputCount: 1 })).engineId, "ltx-lab-adapter");
  assert.equal(labVideoRoute(choice({ mode: "i2v", inputCount: 1, precision: "bf16" })).engineId, "ltx-lab-adapter-bf16");
  assert.equal(labVideoRoute(choice({ adapter: false })).engineId, "ltx-lab-t2v", "Nobody is the plain fork");
});

test("where no adapter graph exists the route refuses by name instead of dropping the adapter", () => {
  /* 2026-11-13: dev text to video HAS one (an adapter trained on dev is judged there); dev image to video does not. */
  assert.equal(labVideoRoute(choice({ lane: "dev", preset: "dev-comfy" })).engineId, "ltx-lab-dev-t2v-adapter");
  assert.match(labVideoRoute(choice({ lane: "dev", preset: "dev-comfy", mode: "i2v", inputCount: 1 })).refusal, /adapter graph is text to video only/);
  assert.match(labVideoRoute(choice({ lane: "native", mode: "i2v", inputCount: 1 })).refusal, /only on the two-stage lane/);
  assert.match(labVideoRoute(choice({ preset: "dev-python" })).refusal, /belong to the dev \(guided\) lane/);
  assert.match(labVideoRoute(choice({ mode: "i2v", inputCount: 2 })).refusal, /no first-and-last graph with an adapter/);
  assert.match(labVideoRoute(choice({ mode: "i2v", inputCount: 0 })).refusal, /Add a start picture/);
});

test("the registry offers the four forks on the Spark, with the subject slots on them and nowhere else", () => {
  for (const [mode, id, engineId] of [
    ["i2v", adapterPackages.LTX25_LAB_I2V_ADAPTER_PACKAGE_ID, "ltx-lab-adapter"],
    ["i2v", adapterPackages.LTX25_LAB_I2V_BF16_ADAPTER_PACKAGE_ID, "ltx-lab-adapter-bf16"],
    ["t2v", adapterPackages.LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, "ltx-lab-t2v-adapter"],
    ["t2v", adapterPackages.LTX25_LAB_T2V_BF16_ADAPTER_PACKAGE_ID, "ltx-lab-t2v-adapter-bf16"],
    ["t2v", adapterPackages.LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID, "ltx-lab-dev-t2v-adapter"],
    /* 2026-11-23 (lip-sync U5): the audio-to-video lane with one adapter; API-only like ltx-a2v, never on the page's picker. */
    ["i2v", adapterPackages.LTX25_LAB_A2V_ADAPTER_PACKAGE_ID, "ltx-lab-a2v-adapter"],
  ]) {
    assert.equal(labEngineForPackage(mode, id)?.engine.id, engineId);
    assert.ok(labPackageIds().includes(id));
  }
  const offers = labModeOffers("dgx-spark");
  for (const offer of offers.filter((entry) => entry.mode === "i2v" || entry.mode === "t2v")) {
    for (const engine of offer.engines) {
      const subject = engine.packages.flatMap((entry) => entry?.slots ?? []).filter((slot) => slot.rule.group === "subject").map((slot) => slot.id);
      if (engine.id.includes("adapter")) {
        assert.equal(engine.offeredHere, true, engine.id);
        assert.deepEqual([...new Set(subject)], ["adapter", "adapterStrength"], engine.id);
        assert.match(engine.encoderDisclosure, /trigger reaches the model only if you typed it/);
      } else {
        assert.deepEqual(subject, [], `${engine.id} shows no adapter control`);
      }
    }
  }
  assert.deepEqual(Object.keys(labPackageHouseValues("t2v", adapterPackages.LTX25_LAB_T2V_ADAPTER_PACKAGE_ID)).filter((id) => id.startsWith("adapter")), [], "a preset never sets who is in the take");
  assert.equal(LAB_MODES.v2v.artistSlots.some((rule) => rule.id === "adapter"), false);
  assert.equal(labModeOffers("rtx5090").find((offer) => offer.mode === "t2v").engines.find((engine) => engine.id === "ltx-lab-t2v-adapter").offeredHere, false, "DGX Spark only");
});

test("the adapter rule accepts only an adapter's content-addressed name, and the strength its bounds", () => {
  const binding = labPackageBinding("t2v", adapterPackages.LTX25_LAB_T2V_ADAPTER_PACKAGE_ID).binding;
  assert.ok(binding);
  const scope = { declaredSlotIds: binding.declaredSlots.map((slot) => slot.id), engineId: binding.engine.id };
  const base = { width: 1280, height: 704, durationSeconds: 5, fps: 24 };
  const sha = "c".repeat(64);
  assert.match(resolveLabSlotValues("t2v", base, scope).refusal, /choose a registered adapter/);
  assert.match(resolveLabSlotValues("t2v", { ...base, adapter: "ltx-2.5-22b-lora-cinemagraph-0.9.safetensors" }, scope).refusal, /cockpit\/<sha256>\.safetensors/);
  assert.match(resolveLabSlotValues("t2v", { ...base, adapter: `cockpit/${sha.toUpperCase()}.safetensors` }, scope).refusal, /cockpit\/<sha256>/);
  const ok = resolveLabSlotValues("t2v", { ...base, adapter: `cockpit/${sha}.safetensors` }, scope);
  assert.equal(ok.values.adapter, `cockpit/${sha}.safetensors`);
  assert.equal(ok.values.adapterStrength, 1, "strength defaults to 1");
  assert.match(resolveLabSlotValues("t2v", { ...base, adapter: `cockpit/${sha}.safetensors`, adapterStrength: 2.5 }, scope).refusal, /between 0 and 2/);
  assert.equal(resolveLabSlotValues("t2v", { ...base, adapter: `cockpit/${sha}.safetensors`, adapterStrength: 0 }, scope).values.adapterStrength, 0, "0 is the passthrough T0b compares");
});
