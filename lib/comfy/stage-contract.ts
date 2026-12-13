/**
 * Stage-contract validation. Node-type + model checks tell you a template's
 * nodes exist in ComfyUI; they DON'T tell you the template still exposes the
 * exact node ids + input names the render core patches (pipeline-controls.ts).
 * An imported or hand-edited template can pass node/model validation and then
 * fail at render time when `set()` can't find node "57:3".inputs.seed.
 *
 * This is a STATIC check (template JSON vs the control maps) — no ComfyUI
 * needed — so a broken control mapping surfaces at setup, not mid-render. Pure +
 * client-safe.
 */
import {
  LTX25_I2V,
  QWEN_EDIT,
  Z_IMAGE,
} from "./pipeline-controls";

export interface ContractCheck {
  /** The control name from the map (e.g. "seed", "extendSeeds[0]"). */
  control: string;
  nodeId: string;
  input: string;
  /** True when the node exists AND declares that input. */
  present: boolean;
  reason?: string;
}

export interface StageContract {
  /** Template id this stage maps to. */
  stage: string;
  label: string;
  checks: ContractCheck[];
  missing: number;
  ok: boolean;
}

type Ctrl = { id: string; input: string };

const STAGE_MAPS: { id: string; label: string; map: Record<string, unknown> }[] = [
  { id: Z_IMAGE.template, label: "Z-Image keyframe", map: Z_IMAGE },
  // LTX + Qwen carry the loosely-typed helper nodes (Primitive*, RandomNoise)
  // that renumber on re-import — the exact 4835-class stale-id risk. They MUST
  // be in the net.
  { id: LTX25_I2V.template, label: "LTX 2.5 · cinematic motion", map: LTX25_I2V },
  { id: QWEN_EDIT.template, label: "Qwen-Image-Edit · identity keyframe", map: QWEN_EDIT },
];

function isCtrl(v: unknown): v is Ctrl {
  return (
    !!v &&
    typeof v === "object" &&
    typeof (v as { id?: unknown }).id === "string" &&
    typeof (v as { input?: unknown }).input === "string"
  );
}

/** Flatten a control map into individual (control, {id,input}) points. */
function flattenControls(map: Record<string, unknown>): { control: string; ctrl: Ctrl }[] {
  const out: { control: string; ctrl: Ctrl }[] = [];
  for (const [key, val] of Object.entries(map)) {
    if (key === "template") continue; // the template id, not a control
    if (Array.isArray(val)) {
      val.forEach((c, i) => {
        if (isCtrl(c)) out.push({ control: `${key}[${i}]`, ctrl: c });
      });
    } else if (isCtrl(val)) {
      out.push({ control: key, ctrl: val });
    }
  }
  return out;
}

/** The render stage a template id maps to, or null if it isn't a stage template. */
export function stageMapFor(templateId: string): (typeof STAGE_MAPS)[number] | null {
  return STAGE_MAPS.find((s) => s.id === templateId) ?? null;
}

/**
 * Check every control point the render core needs against the template graph.
 * Returns null for templates that aren't one of the pipeline stages.
 */
export function validateStageContract(
  templateId: string,
  workflow: Record<string, unknown>,
): StageContract | null {
  const stage = stageMapFor(templateId);
  if (!stage) return null;
  const checks: ContractCheck[] = flattenControls(stage.map).map(({ control, ctrl }) => {
    const node = workflow[ctrl.id] as { inputs?: Record<string, unknown> } | undefined;
    let present = false;
    let reason: string | undefined;
    if (!node || typeof node !== "object") {
      reason = `node "${ctrl.id}" is missing`;
    } else if (!node.inputs || typeof node.inputs !== "object" || !(ctrl.input in node.inputs)) {
      reason = `node "${ctrl.id}" has no input "${ctrl.input}"`;
    } else {
      present = true;
    }
    return { control, nodeId: ctrl.id, input: ctrl.input, present, reason };
  });
  const missing = checks.filter((c) => !c.present).length;
  return { stage: stage.id, label: stage.label, checks, missing, ok: missing === 0 };
}
