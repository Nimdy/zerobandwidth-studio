import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LTX_PACKAGE_IDS,
  LTX_OFFERED_PACKAGE_IDS,
  ltxPackageRetirementReason,
  LTX_MOTION_CAPABILITIES,
  isLtxPackageId,
  ltxMotionConfigurationForPackage,
  ltxPackageIsMasterEncodeRevision,
  ltxPackageIsTwoStage,
  ltxPackageUsesMsrReferences,
  ltxPackageUsesReferenceSheet,
  ltxPackageUsesReferenceOnly,
  resolveLtxMotionConfiguration,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import {
  LTX_RENDER_BUDGETS,
  ltxBudgetForPackage,
  ltxPackageForBudget,
  ltxSingleStageBudgetRefusal,
} from "@/lib/projects/ltx-render-budget";
import { ltxClipDims } from "@/lib/comfy/clip-dims";

const supported = [
  ["animate", "native", false, "ltx25-i2v"],
  ["animate", "upscaled", false, "ltx25-i2v-two-stage"],
  ["animate", "upscaled", true, "ltx25-i2v-two-stage-temporal"],
  ["multi-subject", "native", false, "ltx25-msr-i2v"],
  ["multi-subject", "upscaled", false, "ltx25-msr-two-stage"],
  ["reference-sheet", "native", false, "ltx25-ingredients"],
  ["slow-motion", "upscaled", false, "ltx25-i2v-speed"],
  ["bridge", "upscaled", false, "ltx25-i2v-bridge"],
  ["cinemagraph", "native", false, "ltx25-i2v-cinemagraph"],
  ["audio-to-video", "upscaled", false, "ltx25-a2v"],
];

test("motion capabilities select the exact graph for each supported size and temporal choice", () => {
  assert.deepEqual(LTX_MOTION_CAPABILITIES.map(({ id }) => id), ["animate", "multi-subject", "reference-sheet", "slow-motion", "bridge", "cinemagraph", "audio-to-video"]);
  for (const [capability, outputSize, temporal2x, packageId] of supported) {
    const configuration = { capability, outputSize, temporal2x };
    assert.deepEqual(resolveLtxMotionConfiguration(configuration), { ok: true, packageId });
    assert.deepEqual(ltxMotionConfigurationForPackage(packageId), configuration);
  }
});

test("unsupported motion combinations refuse instead of switching family, size or temporal choice", () => {
  for (const capability of ["animate", "multi-subject", "reference-sheet", "reference-only", "slow-motion", "bridge", "cinemagraph", "audio-to-video"]) {
    for (const outputSize of ["native", "upscaled"]) {
      for (const temporal2x of [false, true]) {
        if (supported.some(([c, s, t]) => c === capability && s === outputSize && t === temporal2x)) continue;
        const result = resolveLtxMotionConfiguration({ capability, outputSize, temporal2x });
        assert.equal(result.ok, false, JSON.stringify({ capability, outputSize, temporal2x }));
        assert.equal(Object.hasOwn(result, "packageId"), false, "a refusal must not supply a fallback graph");
        assert.match(result.reason, /Native|temporal 2x|Upscaled|retired/i);
      }
    }
  }
});

test("all package pins round-trip unchanged while unknown display values remain unknown", () => {
  /* The CRF-12 master-encode revisions are chosen by the MACHINE, never by a
   * menu, so they sit outside the menu set exactly as BF16 does; the host
   * resolver's own test file (spark-master-encode.test.mjs) owns them. The trained-adapter lane is chosen by the
   * Film shot's adapter rule, never by a menu (tests/film-adapter-lane.test.mjs owns it), and the menu must not
   * return it: its triple is the two-stage lane's, which the resolver returns first. */
  const menuIds = LTX_PACKAGE_IDS.filter((id) => id !== "ltx25-i2v-two-stage-bf16" && id !== "ltx25-i2v-two-stage-adapter" && !ltxPackageIsMasterEncodeRevision(id));
  assert.equal(resolveLtxMotionConfiguration(ltxMotionConfigurationForPackage("ltx25-i2v-two-stage-adapter")).packageId, "ltx25-i2v-two-stage",
    "the adapter lane's own configuration resolves to the two-stage lane: no menu choice reaches it");
  assert.deepEqual([...menuIds].sort(), [...supported.map((row) => row[3]), "ltx25-ingredients-reference-only"].sort());
  for (const [, , , packageId] of supported) {
    assert.equal(isLtxPackageId(packageId), true);
    assert.equal(resolveLtxPackageId({ shotPackageId: packageId, projectPackageId: "ltx25-i2v" }), packageId);
    assert.equal(resolveLtxPackageId({ projectPackageId: packageId }), packageId);
    assert.equal(resolveLtxMotionConfiguration(ltxMotionConfigurationForPackage(packageId)).packageId, packageId);
  }
  for (const unknown of [null, undefined, "ltx23-i2v", "unknown", "__proto__"]) {
    assert.equal(ltxMotionConfigurationForPackage(unknown), null);
  }
  assert.equal(resolveLtxPackageId({}), "ltx25-i2v-two-stage", "the existing unpinned default remains unchanged");
  assert.equal(
    resolveLtxPackageId({ hardwareProfileId: "rtx5090" }),
    "ltx25-i2v-two-stage",
    "5090 unpinned stays INT8 two-stage",
  );
  /*
   * Spark unpinned is still INT8 two-stage — the official BF16 pair OOMs on the
   * GB10 (2026-09-14). With its encode switch on (COCKPIT_ENCODE_PROFILE=
   * spark-master, opt-in until measured) the same lane is saved through its
   * CRF-12 master-encode revision, which loads exactly the same INT8 weights.
   */
  assert.equal(
    resolveLtxPackageId({ hardwareProfileId: "dgx-spark" }),
    "ltx25-i2v-two-stage",
    "Spark unpinned is INT8 two-stage: the official BF16 pair OOMs on the GB10 (2026-09-14)",
  );
  assert.equal(
    resolveLtxPackageId({ hardwareProfileId: "dgx-spark", masterEncode: "crf12" }),
    "ltx25-i2v-two-stage-crf12",
    "with the switch on, the INT8 two-stage lane at its CRF-12 master encode",
  );
  assert.equal(ltxMotionConfigurationForPackage("ltx25-i2v-two-stage-crf12").capability, "animate");
  assert.equal(
    resolveLtxPackageId({ shotPackageId: "ltx25-i2v-two-stage", hardwareProfileId: "dgx-spark", masterEncode: "crf12" }),
    "ltx25-i2v-two-stage-crf12",
    "an explicit INT8 two-stage pin on the Spark is still the INT8 lane, never BF16",
  );
  assert.equal(
    resolveLtxPackageId({ shotPackageId: "ltx25-i2v-two-stage", hardwareProfileId: "dgx-spark" }),
    "ltx25-i2v-two-stage",
    "with the encode switch off, the Spark renders the 5090's exact two-stage bytes, so that recipe can still be A/B'd",
  );
});

test("capability selection and budget callers agree with existing reference roles and executable geometry", () => {
  for (const [capability, outputSize, , packageId] of supported) {
    const budgetId = ltxBudgetForPackage(packageId);
    assert.equal(budgetId, outputSize === "upscaled" ? "upscaled-2x" : "native");
    const pixels = LTX_RENDER_BUDGETS[budgetId].targetPixels;
    assert.equal(ltxPackageForBudget({ resolvedPackageId: packageId, budgetTargetPixels: pixels }), null);
    assert.equal(ltxSingleStageBudgetRefusal(pixels, packageId), null);
    assert.equal(ltxPackageForBudget({ resolvedPackageId: packageId, budgetTargetPixels: null }), null);
    assert.equal(ltxPackageUsesMsrReferences(packageId), capability === "multi-subject");
    assert.equal(ltxPackageUsesReferenceSheet(packageId), capability === "reference-sheet");
    assert.equal(ltxPackageUsesReferenceOnly(packageId), capability === "reference-only");
    assert.equal(ltxPackageIsTwoStage(packageId), outputSize === "upscaled");
    const dimensions = ltxClipDims(1920, 1088, pixels);
    assert.deepEqual(dimensions, outputSize === "upscaled" ? { width: 1920, height: 1088 } : { width: 960, height: 544 });
    assert.equal(dimensions.width % (ltxPackageIsTwoStage(packageId) ? 64 : 32), 0);
    assert.equal(dimensions.height % (ltxPackageIsTwoStage(packageId) ? 64 : 32), 0);
  }
});


test("retired Ingredients pins remain decodable but cannot resolve to a new motion selection", () => {
  const packageId = "ltx25-ingredients-reference-only";
  assert.equal(isLtxPackageId(packageId), true);
  assert.equal(LTX_OFFERED_PACKAGE_IDS.includes(packageId), false);
  assert.equal(resolveLtxPackageId({ shotPackageId: packageId, projectPackageId: "ltx25-i2v" }), packageId);
  assert.equal(resolveLtxPackageId({ projectPackageId: packageId }), packageId);
  assert.deepEqual(ltxMotionConfigurationForPackage(packageId), { capability: "reference-only", outputSize: "native", temporal2x: false });
  assert.equal(ltxPackageUsesReferenceOnly(packageId), true);
  assert.match(ltxPackageRetirementReason(packageId), /retired/i);
  const result = resolveLtxMotionConfiguration(ltxMotionConfigurationForPackage(packageId));
  assert.equal(result.ok, false);
  assert.match(result.reason, /retired/i);
  assert.equal(Object.hasOwn(result, "packageId"), false);
  for (const [, , , activeId] of supported) assert.equal(ltxPackageRetirementReason(activeId), null);
  assert.equal(ltxPackageRetirementReason("unknown"), null);
});
