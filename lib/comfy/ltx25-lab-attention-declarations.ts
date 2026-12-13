import { LTX25_LAB_ATTENTION_DECLARATION } from "./ltx25-lab-attention-declaration";
import { LTX25_LAB_ATTENTION_V2_DECLARATION } from "./ltx25-lab-attention-v2-declaration";
import { LTX25_LAB_ATTENTION_V3_DECLARATION } from "./ltx25-lab-attention-v3-declaration";
import { LTX25_LAB_ATTENTION_V4_DECLARATION } from "./ltx25-lab-attention-v4-declaration";
import { LTX25_LAB_ATTENTION_COMFY_V045_DECLARATIONS } from "./ltx25-lab-attention-comfy-v045-declarations";

/** Exact supported pairs only; historical declarations are never replaced by today's preferred engine. */
const DECLARATIONS = Object.freeze([LTX25_LAB_ATTENTION_DECLARATION, LTX25_LAB_ATTENTION_V2_DECLARATION, LTX25_LAB_ATTENTION_V3_DECLARATION, LTX25_LAB_ATTENTION_V4_DECLARATION,
  /* ComfyUI v0.45.0 runtime revisions (2026-11-11), additive. */
  ...LTX25_LAB_ATTENTION_COMFY_V045_DECLARATIONS]);
export function attentionPackageDeclaration(packageId: unknown, revisionId: unknown) {
  if (typeof packageId !== "string" || typeof revisionId !== "string") return null;
  const found = DECLARATIONS.filter(value => value.packageId === packageId && value.revisionId === revisionId);
  return found.length === 1 ? found[0] : null;
}
