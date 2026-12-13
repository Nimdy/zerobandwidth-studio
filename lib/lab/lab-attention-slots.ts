import { LTX25_LAB_STAGE2_LADDERS } from "@/lib/comfy/ltx25-lab-packages";
import { parseAttentionSelection, type AttentionSelection } from "./prism-attention-selection";

/** Separate family: no historical Prism parity gate covers these bytes. */
export const LTX25_LAB_ATTENTION_PACKAGE_ID = "ltx25-lab-prism-attention-t2v-adapter-v1";
export const LTX25_LAB_ATTENTION_V2_PACKAGE_ID = "ltx25-lab-prism-attention-t2v-adapter-v2";
export const LTX25_LAB_ATTENTION_V3_PACKAGE_ID = "ltx25-lab-prism-attention-t2v-adapter-v3";
export const LTX25_LAB_ATTENTION_V4_PACKAGE_ID = "ltx25-lab-prism-attention-t2v-adapter-v4";
/**
 * ComfyUI v0.45.0 runtime revisions (2026-11-11): the same four instruments, ported to the
 * v0.45.0 sources and so carrying new pack identities. The ids above stay bound to the
 * v0.34.0-era packs, for their recorded Runs and for a v0.34.0 rollback.
 */
export const LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS = Object.freeze([
  "ltx25-lab-prism-attention-t2v-adapter-v1-comfy-v045",
  "ltx25-lab-prism-attention-t2v-adapter-v2-comfy-v045",
  "ltx25-lab-prism-attention-t2v-adapter-v3-comfy-v045",
  "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045",
] as const);
/** Exact versioned family membership; no prefix match or implicit revision upgrade. */
export function isLabAttentionPackageId(value: unknown): boolean {
  return value === LTX25_LAB_ATTENTION_PACKAGE_ID || value === LTX25_LAB_ATTENTION_V2_PACKAGE_ID || value === LTX25_LAB_ATTENTION_V3_PACKAGE_ID || value === LTX25_LAB_ATTENTION_V4_PACKAGE_ID ||
    (LTX25_LAB_ATTENTION_COMFY_V045_PACKAGE_IDS as readonly unknown[]).includes(value);
}
export const LAB_ATTENTION_SLOT_IDS = Object.freeze([
  "attentionSpans", "attentionStage1Block", "attentionStage1Callback", "attentionStage1Rows",
  "attentionStage2Block", "attentionStage2Callback", "attentionStage2Rows",
] as const);
export function attentionSlotStringLimit(packageId: string, id: string): number {
  if (!isLabAttentionPackageId(packageId)) return 512;
  return id === "attentionSpans" ? 16384 : id === "attentionStage1Rows" || id === "attentionStage2Rows" ? 4096 : 512;
}
export function attentionStage2CallbackMax(ladder: unknown): number {
  const known = LTX25_LAB_STAGE2_LADDERS.find(entry => entry.sigmas === ladder);
  if (!known) throw new Error("Attention selection: choose a shipped stage-2 ladder");
  return (known.sigmas.match(/[-+]?(?:\d*\.*\d+)/g) ?? []).length - 2;
}
/** Values remain raw and ordered; parsing never canonicalizes the bound strings. */
export function parseLabAttentionSelections(prompt: string, values: Readonly<Record<string, unknown>>): { stage1: AttentionSelection; stage2: AttentionSelection } {
  for (const id of LAB_ATTENTION_SLOT_IDS) if (!Object.hasOwn(values, id) || values[id] === undefined || values[id] === "") throw new Error(`Attention selection: explicitly choose ${id}; no House/default selection exists`);
  const stage = (n: 1 | 2, maxCallbackIndex: number) => parseAttentionSelection(prompt, values.attentionSpans, {
    block_index: values[`attentionStage${n}Block`], callback_index: values[`attentionStage${n}Callback`], query_rows_json: values[`attentionStage${n}Rows`],
  }, { maxBlockIndex: 47, maxCallbackIndex });
  return { stage1: stage(1, 7), stage2: stage(2, attentionStage2CallbackMax(values.stage2Ladder)) };
}
