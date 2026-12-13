import { LTX25_LAB_ATTENTION_PACKAGES } from "./ltx25-lab-attention-package";
import { LTX25_LAB_ATTENTION_V2_PACKAGES } from "./ltx25-lab-attention-v2-package";
import { LTX25_LAB_ATTENTION_V3_PACKAGES } from "./ltx25-lab-attention-v3-package";
import { LTX25_LAB_ATTENTION_V4_PACKAGES } from "./ltx25-lab-attention-v4-package";
import { LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS } from "@/lib/lab/lab-attention-slots";
export { LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS } from "@/lib/lab/lab-attention-slots";

/**
 * SPARSE ATTENTION RESEARCH ON COMFYUI v0.45.0 (2026-11-11).
 *
 * The same four instruments as v1-v4, ported to ComfyUI v0.45.0 (989d93d0): the sidecars'
 * source pins, their parent cockpit-taps identity and one new observer guard changed, so each
 * pack has a new identity. Each graph here is its frozen v1-v4 graph with only manifest node
 * 1230's two expected pack identities replaced (scripts/derive-lab-attention-comfy-v045-
 * templates.mjs). Slots, artifacts and the model manifest are the frozen package's. The
 * v1-v4 packages keep their bytes and declarations, so their recorded Runs still fold.
 * Wiring authority only: no execution parity, identity or semantic claim is inherited.
 */
export const LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256 = "d51515ad8f74fb7407c5f89720e864954189d376f460bcdf8d9561291d9e6fb1";
/* Pinned one constant per hash so scripts/hash-workflow-package.mjs verify registers each template and its graph. */
export const LTX25_LAB_ATTENTION_V1_COMFY_V045_SOURCE_SHA256 = "d13a15cc227971f7af855e9faa434373419fc6f65092ea8249fb7e1fe15b9732";
export const LTX25_LAB_ATTENTION_V1_COMFY_V045_SOURCE_GRAPH_SHA256 = "875d6394365a264e5ab4f57d627464cec47ff6dc316cec31689b4df18ac8b798";
export const LTX25_LAB_ATTENTION_V1_COMFY_V045_SIDECAR_SHA256 = "0efc64d34839b36babd7e798ecf994e31a5e72d6dfb9f8beea045a43b9a7247b";
export const LTX25_LAB_ATTENTION_V2_COMFY_V045_SOURCE_SHA256 = "f3d5e0b65f6ad932f06b28b107cb22abdc2827c3b553cd92fc849e4f9e7e277f";
export const LTX25_LAB_ATTENTION_V2_COMFY_V045_SOURCE_GRAPH_SHA256 = "2c1bb93f4af960c87a8524913dbc6336bfeb229f5c333c3e2a1285909cf21e8c";
export const LTX25_LAB_ATTENTION_V2_COMFY_V045_SIDECAR_SHA256 = "d3a9efaf9984194e00384cc37a91554c122ff27b5f481ec0feeb35918b03d220";
export const LTX25_LAB_ATTENTION_V3_COMFY_V045_SOURCE_SHA256 = "b6ee406b15056b0594e82ebe5b3d9f03bc804c60a0f48e57f4d452651abceba2";
export const LTX25_LAB_ATTENTION_V3_COMFY_V045_SOURCE_GRAPH_SHA256 = "dcb49f41f3d065935f99da67222eab2d49db1b3377a3becdb11faea5f223a614";
export const LTX25_LAB_ATTENTION_V3_COMFY_V045_SIDECAR_SHA256 = "a6fbff68a72780d44906414385fc0869e87804f81f8eee21367f73a88723ac38";
export const LTX25_LAB_ATTENTION_V4_COMFY_V045_SOURCE_SHA256 = "488a3c3c91fedaa3e8cfdb42f320c6bf0882cf90ac665b5c83bbaf91762fc283";
export const LTX25_LAB_ATTENTION_V4_COMFY_V045_SOURCE_GRAPH_SHA256 = "84e83d56112fcf72d2304e51d3638efe2e876880f6754d364505569597840bd8";
export const LTX25_LAB_ATTENTION_V4_COMFY_V045_SIDECAR_SHA256 = "e803161b207136346e6cbfd4b1724dfe4b639939224a7108508648f3daee6afb";
export const LTX25_LAB_ATTENTION_COMFY_V045_REVISIONS = Object.freeze([
  Object.freeze({ version: 1 as const, frozen: LTX25_LAB_ATTENTION_PACKAGES[0], sidecarSha256: LTX25_LAB_ATTENTION_V1_COMFY_V045_SIDECAR_SHA256,
    sourceSha256: LTX25_LAB_ATTENTION_V1_COMFY_V045_SOURCE_SHA256, sourceGraphSha256: LTX25_LAB_ATTENTION_V1_COMFY_V045_SOURCE_GRAPH_SHA256 }),
  Object.freeze({ version: 2 as const, frozen: LTX25_LAB_ATTENTION_V2_PACKAGES[0], sidecarSha256: LTX25_LAB_ATTENTION_V2_COMFY_V045_SIDECAR_SHA256,
    sourceSha256: LTX25_LAB_ATTENTION_V2_COMFY_V045_SOURCE_SHA256, sourceGraphSha256: LTX25_LAB_ATTENTION_V2_COMFY_V045_SOURCE_GRAPH_SHA256 }),
  Object.freeze({ version: 3 as const, frozen: LTX25_LAB_ATTENTION_V3_PACKAGES[0], sidecarSha256: LTX25_LAB_ATTENTION_V3_COMFY_V045_SIDECAR_SHA256,
    sourceSha256: LTX25_LAB_ATTENTION_V3_COMFY_V045_SOURCE_SHA256, sourceGraphSha256: LTX25_LAB_ATTENTION_V3_COMFY_V045_SOURCE_GRAPH_SHA256 }),
  Object.freeze({ version: 4 as const, frozen: LTX25_LAB_ATTENTION_V4_PACKAGES[0], sidecarSha256: LTX25_LAB_ATTENTION_V4_COMFY_V045_SIDECAR_SHA256,
    sourceSha256: LTX25_LAB_ATTENTION_V4_COMFY_V045_SOURCE_SHA256, sourceGraphSha256: LTX25_LAB_ATTENTION_V4_COMFY_V045_SOURCE_GRAPH_SHA256 }),
]);
export const LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES = Object.freeze(LTX25_LAB_ATTENTION_COMFY_V045_REVISIONS.map(({ version, frozen, sourceSha256, sourceGraphSha256 }) => Object.freeze({
  ...frozen,
  packageId: LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS[version - 1],
  parentPackageId: frozen.packageId,
  displayName: `R&D Lab · Sparse attention research v${version} · ComfyUI v0.45.0 · LTX 2.5 text to video + adapter (Spark)`,
  relativePath: `ltx25-lab-prism-attention-t2v-adapter-v${version}-comfy-v045.json`,
  sourceSha256,
  sourceGraphSha256,
  provenanceLabel: `Derived by scripts/derive-lab-attention-comfy-v045-templates.mjs from the frozen v${version} graph bytes; only the manifest's expected cockpit-attention-v${version} and parent cockpit-taps identities name the ComfyUI v0.45.0 ports. Same instrument; no inherited execution parity or face/identity claim.`,
})));
