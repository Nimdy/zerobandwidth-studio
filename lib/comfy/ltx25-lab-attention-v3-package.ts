import { LTX25_LAB_ATTENTION_V2_PACKAGES } from "./ltx25-lab-attention-v2-package";
import { LTX25_LAB_ATTENTION_V3_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export { LTX25_LAB_ATTENTION_V3_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export const LTX25_LAB_ATTENTION_V3_SOURCE_SHA256 = "4f053085c71d8122c8453bf1779cabcb8e5127dad4aef8283b8d06addc4de0aa";
export const LTX25_LAB_ATTENTION_V3_SOURCE_GRAPH_SHA256 = "ef2097422eaa3b18de6718164444d835d54e24321131e29d059d404e4611dae1";
export const LTX25_LAB_ATTENTION_V3_SIDECAR_SHA256 = "9ae9144dcc4f85dd0e7339e7f5a8b923bfbb2f34ba75201441751992763fca11";
export { LTX25_LAB_ATTENTION_V2_PARENT_PACK_SHA256 as LTX25_LAB_ATTENTION_V3_PARENT_PACK_SHA256 } from "./ltx25-lab-attention-v2-package";
const v2 = LTX25_LAB_ATTENTION_V2_PACKAGES[0];
/** Additive wire-contract correction. V1/V2 artifacts and receipt-bound bytes remain frozen. */
export const LTX25_LAB_ATTENTION_V3_PACKAGES = Object.freeze([Object.freeze({
 ...v2, packageId: LTX25_LAB_ATTENTION_V3_PACKAGE_ID, parentPackageId: v2.packageId,
 displayName: "R&D Lab · Sparse attention research v3 · LTX 2.5 text to video + adapter (Spark)",
 relativePath: "ltx25-lab-prism-attention-t2v-adapter-v3.json",
 sourceSha256: LTX25_LAB_ATTENTION_V3_SOURCE_SHA256,
 sourceGraphSha256: LTX25_LAB_ATTENTION_V3_SOURCE_GRAPH_SHA256,
 provenanceLabel: "Derived by scripts/derive-lab-attention-v3-template.mjs from frozen v2 graph bytes; cockpit-attention-v3 and unchanged parent taps. Separate research revision; no inherited execution parity or face/identity claim.",
})]);
