import { LTX25_LAB_ATTENTION_PACKAGES } from "./ltx25-lab-attention-package";
import { LTX25_LAB_ATTENTION_V2_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export { LTX25_LAB_ATTENTION_V2_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export const LTX25_LAB_ATTENTION_V2_SOURCE_SHA256 = "cfb7ad47c54cf1f45c707f32abdb28282c68515c117ac96210f61d204fe54d54";
export const LTX25_LAB_ATTENTION_V2_SOURCE_GRAPH_SHA256 = "2e46fca72aa44e0c9ed6d99d9f8fcd27280b25ff1beab222baa2e111efb83826";
export const LTX25_LAB_ATTENTION_V2_SIDECAR_SHA256 = "1ca154ad4cbc4357359395b79acda99882db9a2425304751eaa91527d6106852";
export { LTX25_LAB_ATTENTION_PARENT_PACK_SHA256 as LTX25_LAB_ATTENTION_V2_PARENT_PACK_SHA256 } from "./ltx25-lab-attention-package";
const v1 = LTX25_LAB_ATTENTION_PACKAGES[0];
/** Additive revision. V1 template/declaration and all receipt-bound bytes remain frozen. */
export const LTX25_LAB_ATTENTION_V2_PACKAGES = Object.freeze([Object.freeze({
 ...v1, packageId: LTX25_LAB_ATTENTION_V2_PACKAGE_ID, parentPackageId: v1.packageId,
 displayName: "R&D Lab · Sparse attention research v2 · LTX 2.5 text to video + adapter (Spark)",
 relativePath: "ltx25-lab-prism-attention-t2v-adapter-v2.json",
 sourceSha256: LTX25_LAB_ATTENTION_V2_SOURCE_SHA256,
 sourceGraphSha256: LTX25_LAB_ATTENTION_V2_SOURCE_GRAPH_SHA256,
 provenanceLabel: "Derived by scripts/derive-lab-attention-v2-template.mjs from frozen v1 graph bytes; cockpit-attention-v2 and unchanged parent taps. Separate research revision; no inherited execution parity or face/identity claim.",
})]);
