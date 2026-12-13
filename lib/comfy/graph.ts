/**
 * Parse a ComfyUI API-format workflow into a renderable pipeline flow.
 * Client-safe (pure, no `server-only`) so both the API layer and the browser
 * can use it.
 */

export type NodeCategory =
  | "load"
  | "cond"
  | "sample"
  | "latent"
  | "decode"
  | "output"
  | "param"
  | "image"
  | "audio"
  | "other";

export interface FlowLiteral {
  key: string;
  value: string;
}

export interface FlowNode {
  id: string;
  classType: string;
  title: string;
  category: NodeCategory;
  /** Column (topological depth from sources). */
  layer: number;
  /** Row within the column. */
  row: number;
  literals: FlowLiteral[];
}

export interface FlowEdge {
  from: string;
  to: string;
  /**
   * The input SLOT on `to` that this link feeds — "model", "positive",
   * "latent_image", "vae".
   *
   * Without it an edge says only THAT two nodes connect, never WHY, and a
   * forty-node graph becomes a shape rather than a trace. The value is already
   * in hand while edges are built (it is the key of the input being read) and
   * was simply being dropped by iterating `Object.values`.
   */
  inputKey: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  layerCount: number;
}

export interface ModelRef {
  nodeId: string;
  classType: string;
  key: string;
  value: string;
}

interface RawNode {
  inputs?: Record<string, unknown>;
  class_type?: string;
  _meta?: { title?: string };
}

/** Keys whose string values name a model file. */
const MODEL_KEYS = new Set([
  "ckpt_name",
  "unet_name",
  "lora_name",
  "vae_name",
  "clip_name",
  "clip_name1",
  "clip_name2",
  "text_encoder",
  "model_name",
  "gguf_name",
  "audio_encoder_name",
  "control_net_name",
  "style_model_name",
]);

const MODEL_EXT = /\.(safetensors|ckpt|gguf|pt|pth|bin|sft)$/i;

/** Map a class_type to a coarse pipeline category (for colouring/grouping). */
export function categoryOf(classType: string): NodeCategory {
  const c = classType;
  if (/^LoadImage/.test(c)) return "image";
  if (/^LoadAudio|AudioEncoder/.test(c)) return "audio";
  if (/Loader|Checkpoint|^Load|UNETLoader/.test(c)) return "load";
  if (/TextEncode|Conditioning|CLIPTextEncode|CropGuides|ZeroOut/.test(c))
    return "cond";
  if (/KSampler|Sampler|Guider|RandomNoise|ManualSigmas|Sigmas|Scheduler|CFG|ModelSampling/.test(c))
    return "sample";
  if (/VAEDecode|Decode/.test(c)) return "decode";
  if (/SaveVideo|SaveImage|CreateVideo|Preview/.test(c)) return "output";
  if (/Latent|EmptyImage|EmptySD3|VAEEncode|ImageScale|Resize|Upsampl|Concat|Cut/.test(c))
    return "latent";
  if (/Primitive|Int|Float|Boolean|String|Math|Expression|Switch/.test(c))
    return "param";
  return "other";
}

export const CATEGORY_LABEL: Record<NodeCategory, string> = {
  load: "Loader",
  cond: "Conditioning",
  sample: "Sampling",
  latent: "Latent",
  decode: "Decode",
  output: "Output",
  param: "Parameter",
  image: "Image in",
  audio: "Audio in",
  other: "Node",
};

function literalsOf(inputs: Record<string, unknown>): FlowLiteral[] {
  const out: FlowLiteral[] = [];
  for (const [key, value] of Object.entries(inputs)) {
    if (Array.isArray(value)) continue; // connection, not a literal
    if (value === null || typeof value === "object") continue;
    let str = String(value);
    if (str.length > 80) str = str.slice(0, 77) + "…";
    out.push({ key, value: str });
  }
  return out;
}

/** Build the flow graph (nodes + edges + layered layout). */
export function parseWorkflow(workflow: unknown): FlowGraph {
  const raw = (workflow ?? {}) as Record<string, RawNode>;
  const ids = Object.keys(raw).filter(
    (id) => raw[id] && typeof raw[id] === "object" && raw[id].class_type,
  );

  const edges: FlowEdge[] = [];
  const deps = new Map<string, Set<string>>(); // node -> upstream node ids
  for (const id of ids) deps.set(id, new Set());

  for (const id of ids) {
    const inputs = raw[id].inputs ?? {};
    for (const [inputKey, value] of Object.entries(inputs)) {
      if (Array.isArray(value) && typeof value[0] === "string") {
        const src = value[0];
        if (raw[src]) {
          edges.push({ from: src, to: id, inputKey });
          deps.get(id)!.add(src);
        }
      }
    }
  }

  // Longest-path layering from sources, with cycle guard.
  const layer = new Map<string, number>();
  const visiting = new Set<string>();
  function computeLayer(id: string): number {
    if (layer.has(id)) return layer.get(id)!;
    if (visiting.has(id)) return 0; // cycle: break
    visiting.add(id);
    let max = -1;
    for (const dep of deps.get(id) ?? []) {
      max = Math.max(max, computeLayer(dep));
    }
    visiting.delete(id);
    const l = max + 1;
    layer.set(id, l);
    return l;
  }
  for (const id of ids) computeLayer(id);

  // Row = order within each layer (stable by id).
  const rowCounter = new Map<number, number>();
  const sorted = [...ids].sort((a, b) => {
    const la = layer.get(a)!;
    const lb = layer.get(b)!;
    return la - lb || a.localeCompare(b);
  });

  const nodes: FlowNode[] = sorted.map((id) => {
    const l = layer.get(id)!;
    const row = rowCounter.get(l) ?? 0;
    rowCounter.set(l, row + 1);
    const classType = raw[id].class_type ?? "Unknown";
    return {
      id,
      classType,
      title: raw[id]._meta?.title || classType,
      category: categoryOf(classType),
      layer: l,
      row,
      literals: literalsOf(raw[id].inputs ?? {}),
    };
  });

  const layerCount = nodes.reduce((m, n) => Math.max(m, n.layer + 1), 0);
  return { nodes, edges, layerCount };
}

/** Extract the model-file references (for validation / display). */
export function extractModels(workflow: unknown): ModelRef[] {
  const raw = (workflow ?? {}) as Record<string, RawNode>;
  const out: ModelRef[] = [];
  for (const [id, node] of Object.entries(raw)) {
    if (!node || typeof node !== "object" || !node.class_type) continue;
    const inputs = node.inputs ?? {};
    for (const [key, value] of Object.entries(inputs)) {
      if (typeof value !== "string") continue;
      if (MODEL_KEYS.has(key) || MODEL_EXT.test(value)) {
        out.push({ nodeId: id, classType: node.class_type, key, value });
      }
    }
  }
  return out;
}

/**
 * Collect every model filename ComfyUI currently offers, by scanning the combo
 * option lists in /object_info. Used to check whether a template's models exist.
 * Handles both legacy `[ [..files..], {} ]` and newer `[ "COMBO", {options:[]} ]`.
 */
export function availableModelFiles(
  objectInfo: Record<string, unknown> | null | undefined,
): Set<string> {
  const files = new Set<string>();
  const consider = (v: unknown) => {
    if (typeof v === "string" && MODEL_EXT.test(v)) files.add(v);
  };
  for (const node of Object.values(objectInfo ?? {})) {
    const input = (node as { input?: { required?: unknown; optional?: unknown } })
      ?.input;
    const groups = [input?.required, input?.optional];
    for (const group of groups) {
      if (!group || typeof group !== "object") continue;
      for (const spec of Object.values(group as Record<string, unknown>)) {
        if (!Array.isArray(spec)) continue;
        if (Array.isArray(spec[0])) spec[0].forEach(consider);
        const second = spec[1] as { options?: unknown } | undefined;
        if (second && Array.isArray(second.options)) second.options.forEach(consider);
      }
    }
  }
  return files;
}

/** Distinct class types used in the workflow. */
export function nodeTypes(workflow: unknown): string[] {
  const raw = (workflow ?? {}) as Record<string, RawNode>;
  return [
    ...new Set(
      Object.values(raw)
        .map((n) => n?.class_type)
        .filter((c): c is string => typeof c === "string"),
    ),
  ].sort();
}
