/**
 * EVERY TAKE SAYS WHICH LANE MADE IT, in the order that keeps it honest.
 *
 * Every package the Lab offers today gets a live lane (never "retired"); both
 * break-test packages are named break-tests, NOT Prism, although their engine
 * ids contain "prism" (their takes are never a result); a made-up id is
 * retired. Break-test: move the prism rule above the break-test rule; the
 * break-test packages go red. Every image package reads apart on its tile
 * (review, 2026-09-28: four klein packages all read "FLUX.2 KLEIN BA…").
 * Break-test: draw the engine's label as the chip; the chips run long.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { labTakeLane, LAB_TAKE_LANE_ORDER, LAB_STATUS_TONE, labTakeTilePackage, labTakeMiddleCut } = await import("@/lib/lab/lab-take-lanes");
const { LAB_MODE_IDS, LAB_MODES, labPackageIds } = await import("@/lib/lab/lab-modes");

const modeOf = (packageId) => LAB_MODE_IDS.find((mode) => LAB_MODES[mode].engines.some((engine) => engine.packagesByInputCount.includes(packageId)));

test("every package the Lab offers has a live lane", () => {
  const ids = labPackageIds();
  assert.ok(ids.length >= 40, `the Lab offers its packages (${ids.length})`);
  for (const packageId of ids) {
    const lane = labTakeLane(modeOf(packageId), packageId);
    assert.notEqual(lane.lane, "retired", `${packageId} is offered today`);
    assert.ok(LAB_TAKE_LANE_ORDER.includes(lane.lane));
    assert.ok(lane.chip.length > 0);
  }
});

test("both break-test packages are break-tests, never Prism, and say they are never a result", () => {
  for (const packageId of ["ltx25-lab-prism-i2v-two-stage-breaktest", "ltx25-lab-prism-a2v-breaktest"]) {
    const lane = labTakeLane("i2v", packageId);
    assert.equal(lane.lane, "breaktest", packageId);
    assert.equal(lane.chip, "BREAK-TEST · never a result");
    assert.equal(lane.tone, "danger");
  }
  assert.equal(labTakeLane("i2v", "ltx25-lab-prism-i2v-two-stage").lane, "prism");
  assert.equal(labTakeLane("i2v", "ltx25-lab-prism-a2v").lane, "prism");
});

test("the other lanes, and a retired or unknown package", () => {
  assert.equal(labTakeLane("i2v", "ltx25-lab-dev-i2v-two-stage").lane, "dev");
  assert.equal(labTakeLane("t2v", "ltx25-lab-dev-t2v-two-stage").lane, "dev");
  assert.deepEqual(labTakeLane("image", "z-image-turbo"), { lane: "image", chip: "Z-Turbo", tone: "muted" });
  assert.equal(labTakeLane("upscale", "ltx25-lab-pixel-upscaler-x2").lane, "tool");
  assert.equal(labTakeLane("v2v", "ltx25-ic-lora-deblur").chip, "WINDOW");
  assert.equal(labTakeLane("i2v", "ltx25-lab-i2v-two-stage").lane, "lab");
  assert.equal(labTakeLane("t2v", "ltx25-lab-t2v-two-stage").lane, "lab");
  assert.equal(labTakeLane("i2v", "ltx25-i2v-two-stage").lane, "production");
  assert.equal(labTakeLane("i2v", "ltx25-a2v").lane, "production");
  assert.deepEqual(labTakeLane("i2v", "ltx25-lab-i2v-two-stage-v0-retired"), { lane: "retired", chip: "RETIRED PACKAGE", tone: "muted" });
  assert.equal(labTakeLane("bogus-mode", "z-image-turbo").lane, "retired");
  assert.equal(labTakeLane("t2v", "ltx25-i2v-two-stage").lane, "retired", "a package in a mode that never offered it");
});

test("a research view-generation take is named research, never retired, whether or not its engine is loaded here", () => {
  /* The browser never holds the research engines (their switch is server-only), so before this a research take read
     "RETIRED PACKAGE" on every tile (UI review, 2026-12-12). Break-test: drop the research rule; these go "retired". */
  const research = { lane: "research", chip: "RESEARCH", tone: "violet" };
  assert.deepEqual(labTakeLane("research", "ltx25-lab-layout-to-render-research-v1-icguide"), research);
  assert.deepEqual(labTakeLane("research", "some-generator-no-longer-installed"), research, "the research mode alone marks it");
  assert.deepEqual(labTakeLane("i2v", "ltx25-lab-something-research-v2"), research, "the research package mark alone marks it");
  assert.ok(LAB_TAKE_LANE_ORDER.includes("research"));
  assert.equal(labTakeLane("i2v", "ltx25-lab-i2v-two-stage-v0-retired").lane, "retired", "a retired non-research package is still retired");
});

test("the status tones are the run card's own", () => {
  assert.deepEqual(LAB_STATUS_TONE, { succeeded: "text-good", failed: "text-danger", stopped: "text-muted", running: "text-accent", claimed: "text-accent", queued: "text-warm", admitting: "text-warm" });
});

test("every image package reads apart on its tile: a short engine chip, and which graph ran in the package slot", () => {
  const images = LAB_MODES.image.engines.flatMap((engine) => engine.packagesByInputCount.filter(Boolean));
  assert.ok(images.length >= 14, images.join(", "));
  const drawn = images.map((packageId) => {
    const lane = labTakeLane("image", packageId);
    return { packageId, chip: lane.chip, slot: labTakeTilePackage("image", packageId) };
  });
  assert.equal(new Set(drawn.map((entry) => `${entry.chip} ${entry.slot}`)).size, images.length, JSON.stringify(drawn));
  assert.ok(drawn.every((entry) => entry.chip.length <= 10), `every chip fits the tile: ${drawn.map((entry) => entry.chip).join(", ")}`);
  const two = drawn.find((entry) => entry.packageId === "flux2-klein-base-4b-edit-two-reference");
  const one = drawn.find((entry) => entry.packageId === "flux2-klein-base-4b-edit");
  assert.deepEqual([two.chip, two.slot, one.slot], ["klein base", "2 refs", "1 ref"]);
  assert.ok(drawn.every((entry) => entry.slot.length <= 6), `every graph name fits beside a ten-digit seed at 1440: ${[...new Set(drawn.map((entry) => entry.slot))].join(", ")}`);
  assert.equal(labTakeTilePackage("i2v", "ltx25-lab-prism-i2v-two-stage"), "lab-prism-i2v-two-stage", "every other lane keeps its short package");
});

test("a long engine id is cut in its middle, keeping the words that tell two apart", () => {
  assert.deepEqual(labTakeMiddleCut("lab-prism-i2v-two-stage-breaktest"), { head: "lab-prism-i2v-two", tail: "-stage-breaktest" });
  assert.deepEqual(labTakeMiddleCut("flux2-klein-base-4b-edit-two-reference"), { head: "flux2-klein-base-4b-edit", tail: "-two-reference" });
  assert.deepEqual(labTakeMiddleCut("z-image-turbo"), { head: "z-image-turbo", tail: "" }, "a short id is left whole");
  const unbroken = labTakeMiddleCut("abcdefghijklmnopqrstuvwxyz");
  assert.equal(unbroken.head + unbroken.tail, "abcdefghijklmnopqrstuvwxyz");
  assert.equal(unbroken.tail.length, 12);
});
