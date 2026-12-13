import type { WorkflowDeclaredSlot } from "./workflow-catalog-types";
import { LTX25_LAB_PRISM_PACKAGES, LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID } from "./ltx25-lab-prism-packages";
import { LTX25_LAB_ATTENTION_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export { LTX25_LAB_ATTENTION_PACKAGE_ID } from "@/lib/lab/lab-attention-slots";
export const LTX25_LAB_ATTENTION_SOURCE_SHA256 = "e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476";
export const LTX25_LAB_ATTENTION_SOURCE_GRAPH_SHA256 = "a59f4fded96d60bb9e6d9e701af2756dee3706b1c9940d9c9dfdc023cf494039";
export const LTX25_LAB_ATTENTION_SIDECAR_SHA256 = "d73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd";
export const LTX25_LAB_ATTENTION_PARENT_PACK_SHA256 = "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8";
const parent = LTX25_LAB_PRISM_PACKAGES.find(entry => entry.packageId === LTX25_LAB_PRISM_T2V_ADAPTER_PACKAGE_ID)!;
const slot = (id: string, label: string, node: string, field: string, valueKind: "text" | "integer"): WorkflowDeclaredSlot => Object.freeze({
 id, label, path: Object.freeze([node, "inputs", field]), valueKind,
 description: "Explicit sparse attention research selection; no default, dense map, identity or parity claim.",
});
export const LTX25_LAB_ATTENTION_SELECTION_SLOTS: readonly WorkflowDeclaredSlot[] = Object.freeze([
 slot("attentionSpans", "Exact prompt spans (JSON)", "1007", "spans_json", "text"),
 ...([1, 2] as const).flatMap(stage => {
  const node = stage === 1 ? "1022" : "1110";
  return [slot(`attentionStage${stage}Block`, `Stage ${stage} block index`, node, "block_index", "integer"),
   slot(`attentionStage${stage}Callback`, `Stage ${stage} callback index`, node, "callback_index", "integer"),
   slot(`attentionStage${stage}Rows`, `Stage ${stage} sparse query rows (JSON)`, node, "query_rows_json", "text")];
 }),
]);
/** Wiring authority only. Historical counterfactual and face-workload gates never include this package. */
export const LTX25_LAB_ATTENTION_PACKAGES = Object.freeze([Object.freeze({
 ...parent, packageId: LTX25_LAB_ATTENTION_PACKAGE_ID, parentPackageId: parent.packageId,
 displayName: "R&D Lab · Sparse attention research · LTX 2.5 text to video + adapter (Spark)",
 relativePath: "ltx25-lab-prism-attention-t2v-adapter-v1.json",
 sourceSha256: LTX25_LAB_ATTENTION_SOURCE_SHA256, sourceGraphSha256: LTX25_LAB_ATTENTION_SOURCE_GRAPH_SHA256,
 declaredSlots: Object.freeze([...parent.declaredSlots, ...LTX25_LAB_ATTENTION_SELECTION_SLOTS]),
 declaredArtifacts: Object.freeze(parent.declaredArtifacts.map(artifact => Object.freeze({...artifact, description: "Output from the explicitly selected sparse attention research package; no existing Prism parity qualification."}))),
 provenanceLabel: "Derived by scripts/derive-lab-attention-template.mjs from the exact pinned Prism adapter graph; independent cockpit-attention-v1 sidecar and unchanged parent taps, no GPU parity established.",
})]);
