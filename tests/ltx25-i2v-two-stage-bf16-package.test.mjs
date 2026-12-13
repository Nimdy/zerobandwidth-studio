import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  LTX_TWO_STAGE_BF16_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  ltxPackageIsTwoStage,
  ltxPackageUsesSparkBf16Weights,
  resolveLtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import {
  LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST_SHA256,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256,
  LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256,
} from "@/lib/comfy/ltx25-i2v-two-stage-bf16-package";
import { LTX25_I2V_TWO_STAGE_SOURCE_SHA256 } from "@/lib/comfy/ltx25-i2v-two-stage-package";
import { WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION } from "@/lib/comfy/workflow-catalog-types";

test("BF16 two-stage is a new pin beside INT8, not an edit of the 5090 package", async () => {
  const raw = await readFile(
    path.join(import.meta.dirname, "..", "templates", "ltx25-i2v-two-stage-bf16.json"),
  );
  assert.equal(createHash("sha256").update(raw).digest("hex"), LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256);
  assert.equal(stableJsonSha256(JSON.parse(raw.toString("utf8"))), LTX25_I2V_TWO_STAGE_BF16_SOURCE_GRAPH_SHA256);
  assert.notEqual(LTX25_I2V_TWO_STAGE_BF16_SOURCE_SHA256, LTX25_I2V_TWO_STAGE_SOURCE_SHA256);
  const graph = JSON.parse(raw.toString("utf8"));
  assert.equal(graph["1002"].inputs.unet_name, "ltx-2.5-22b-distilled-transformer-bf16.safetensors");
  assert.equal(graph["1005"].inputs.clip_name, "gemma4-12b-with-proj-ltx-2.5-bf16.safetensors");
  assert.equal(ltxPackageIsTwoStage(LTX_TWO_STAGE_BF16_PACKAGE_ID), true);
  assert.equal(ltxPackageUsesSparkBf16Weights(LTX_TWO_STAGE_BF16_PACKAGE_ID), true);
  assert.equal(ltxPackageUsesSparkBf16Weights(LTX_TWO_STAGE_PACKAGE_ID), false);
  assert.equal(
    LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST.version,
    WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION,
  );
  assert.equal(
    stableJsonSha256({
      version: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST.version,
      artifacts: LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST.artifacts,
    }),
    LTX25_I2V_TWO_STAGE_BF16_MODEL_MANIFEST_SHA256,
  );
  assert.equal(resolveLtxPackageId({ hardwareProfileId: "rtx5090" }), LTX_TWO_STAGE_PACKAGE_ID);
  /* BF16 OOMs on the Spark's default path; it is an explicit pin only. The
   * default is the INT8 two-stage lane, and with the encode switch on it is
   * that lane's CRF-12 master encode: INT8 either way. */
  assert.equal(resolveLtxPackageId({ hardwareProfileId: "dgx-spark" }), LTX_TWO_STAGE_PACKAGE_ID);
  assert.equal(resolveLtxPackageId({ hardwareProfileId: "dgx-spark", masterEncode: "crf12" }), `${LTX_TWO_STAGE_PACKAGE_ID}-crf12`);
  for (const masterEncode of [undefined, "codec-default", "crf12"]) {
    assert.equal(ltxPackageUsesSparkBf16Weights(resolveLtxPackageId({ hardwareProfileId: "dgx-spark", masterEncode })), false, "the Spark default never loads BF16");
  }
  assert.equal(resolveLtxPackageId({ shotPackageId: LTX_TWO_STAGE_BF16_PACKAGE_ID, hardwareProfileId: "dgx-spark" }), LTX_TWO_STAGE_BF16_PACKAGE_ID, "a BF16 pin still resolves");
});
