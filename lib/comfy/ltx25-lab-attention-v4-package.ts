import { LTX25_LAB_ATTENTION_V3_PACKAGES } from "./ltx25-lab-attention-v3-package";
import { LTX25_LAB_ATTENTION_V4_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export { LTX25_LAB_ATTENTION_V4_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export const LTX25_LAB_ATTENTION_V4_SOURCE_SHA256 = "ddb8f9b2b7b8561e2d410960da3a08ae05aee3809ab6369b5b46184444767ec6";
export const LTX25_LAB_ATTENTION_V4_SOURCE_GRAPH_SHA256 = "1f1be2e2a4ac9dcc3b4d4c7291aabaeba9a2f72e63a9a806246fb716af4eed3d";
export const LTX25_LAB_ATTENTION_V4_SIDECAR_SHA256 = "668482c37a059e7d68d7e86e3792d9b9201c12b76632b5b771377bd10c8e0642";
export { LTX25_LAB_ATTENTION_V3_PARENT_PACK_SHA256 as LTX25_LAB_ATTENTION_V4_PARENT_PACK_SHA256 } from "./ltx25-lab-attention-v3-package";
const v3 = LTX25_LAB_ATTENTION_V3_PACKAGES[0];
/** Additive production-model witness revision. V1/V2/V3 artifacts and receipt-bound bytes remain frozen. */
export const LTX25_LAB_ATTENTION_V4_PACKAGES = Object.freeze([Object.freeze({
 ...v3, packageId: LTX25_LAB_ATTENTION_V4_PACKAGE_ID, parentPackageId: v3.packageId,
 displayName: "R&D Lab · Sparse attention research v4 · LTX 2.5 text to video + adapter (Spark)",
 relativePath: "ltx25-lab-prism-attention-t2v-adapter-v4.json",
 sourceSha256: LTX25_LAB_ATTENTION_V4_SOURCE_SHA256,
 sourceGraphSha256: LTX25_LAB_ATTENTION_V4_SOURCE_GRAPH_SHA256,
 provenanceLabel: "Derived by scripts/derive-lab-attention-v4-template.mjs from frozen v3 graph bytes; cockpit-attention-v4 and unchanged parent taps. Separate research revision; no inherited execution parity or face/identity claim.",
})]);
