import type { GenerationReceiptProjection, JsonValue } from "@/lib/receipts/types";
import { labLatentFrames } from "@/lib/lab/lab-windows";
import { evaluateGraphInput, isGraphLink, type GraphLike } from "@/lib/lab/viz/graph-math";

/**
 * THE BENCH MODEL: what one Lab Run's receipt says about how it was made
 * (Visualize plan, step 1). Pure and client-safe.
 *
 * Everything here is READ FROM THE GRAPH THAT RAN (the receipt's executed
 * graph; the submitted one only while the Run has not executed) by following
 * its links, never by node id and never from a template:
 *
 *   - a stage is a node whose `sigmas` input is a link (SamplerCustomAdvanced);
 *     its noise ladder is the node that link names. A `ManualSigmas` there is
 *     a LITERAL ladder, parsed exactly; anything else (the dev lane's
 *     `LTXVScheduler`) is COMPUTED in-graph and is returned as its parameters,
 *     never as an invented ladder. A ManualSigmas nothing links to is not a
 *     ladder of this Run.
 *   - stages are ordered by the latent flowing between them: a stage whose
 *     latent comes (through upsampling and conditioning nodes) from another
 *     stage's output runs after it.
 *   - the keyframe lock of a stage is the `LTXVImgToVideoInplace` on its
 *     latent path: ComfyUI multiplies slab 0's noise mask by `1 - strength`
 *     (comfy_extras/nodes_lt.py:174), so 0.7 leaves slab 0 at 0.3 and 1 locks
 *     it; a bypassed node (text to video) locks nothing.
 *   - the latent grid of the first stage is the `EmptyLTXVLatentVideo` its
 *     latent starts from, evaluated through the graph's own primitives and
 *     math (lib/lab/viz/graph-math.ts); a later stage behind a latent
 *     upsampler is that grid times the factor its model file names, and says
 *     so. A size the graph only learns at run time (the x2 upscaler reads it
 *     off the source clip) is `null` here and comes from the output file.
 */

export interface BenchNode {
  readonly id: string;
  readonly classType: string;
  readonly title: string | null;
  /** Literal inputs; links are in `links`. */
  readonly literals: Readonly<Record<string, JsonValue>>;
  readonly links: Readonly<Record<string, { readonly node: string; readonly slot: number }>>;
}

export type BenchLadder =
  | { readonly kind: "literal"; readonly nodeId: string; readonly classType: string; readonly sigmas: readonly number[]; readonly text: string }
  | { readonly kind: "computed"; readonly nodeId: string; readonly classType: string; readonly params: Readonly<Record<string, JsonValue>> }
  | { readonly kind: "unresolved"; readonly nodeId: string | null; readonly classType: string | null; readonly reason: string };

export interface BenchGrid {
  /** Latent width and height (pixels / 32) and latent frames (1 + floor((frames - 1) / 8)). */
  readonly width: number;
  readonly height: number;
  readonly latentFrames: number;
  readonly positions: number;
  /** Pixel size the latent decodes to. */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  readonly frames: number;
  readonly source: "graph" | "upsampled";
  readonly detail: string;
}

export interface BenchStage {
  /** 1-based, in the order the latent flows. */
  readonly index: number;
  readonly samplerNodeId: string;
  readonly samplerClassType: string;
  readonly ladder: BenchLadder;
  /** Denoising steps: a literal ladder's length minus one, or a computed ladder's `steps`. */
  readonly steps: number | null;
  readonly samplerName: string | null;
  readonly seed: { readonly nodeId: string; readonly value: number } | null;
  readonly guider: { readonly nodeId: string; readonly classType: string; readonly literals: Readonly<Record<string, JsonValue>> } | null;
  /** The image conditioning on this stage's latent path, and the noise mask it leaves slab 0. */
  readonly keyframe: { readonly nodeId: string; readonly strength: number | null; readonly bypass: boolean; readonly slab0Mask: number | null } | null;
  readonly upsampler: { readonly nodeId: string; readonly modelName: string | null; readonly factor: number | null } | null;
  /** The stage whose output this stage's latent starts from. */
  readonly after: string | null;
  readonly grid: BenchGrid | null;
}

export interface BenchModel {
  readonly graphSource: "executed" | "submitted" | null;
  readonly graphSha256: string | null;
  readonly nodes: readonly BenchNode[];
  readonly stages: readonly BenchStage[];
  readonly decode: BenchNode | null;
  readonly save: BenchNode | null;
  readonly createVideo: { readonly nodeId: string; readonly fps: number | null; readonly bitDepth: number | null } | null;
  /** The frame count the graph asks for, evaluated from its own nodes; null when only the run knows it. */
  readonly frames: number | null;
  /** The exact text the prompt slot received, and the node it reached. */
  readonly prompt: { readonly text: string | null; readonly nodeId: string | null };
  readonly bindings: readonly { readonly slot: string; readonly value: JsonValue }[];
}

/* Inputs a latent travels through between an empty latent, conditioning, the upsampler and a sampler. */
const LATENT_INPUTS = ["latent_image", "latent", "samples", "video_latent", "av_latent"] as const;
const LATENT_DOWNSCALE = 32;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** The graph a receipt's evidence carries: executed when present, otherwise the submitted (or candidate) graph. */
export function benchReceiptGraph(receipt: GenerationReceiptProjection): { graph: GraphLike | null; source: BenchModel["graphSource"]; sha256: string | null } {
  const executed = receipt.links?.["executed-graph"];
  const executedPayload = executed?.state === "present" ? object(executed.latestEvent?.payload) : null;
  const executedGraph = object(executedPayload?.graph);
  if (executedGraph) {
    return { graph: executedGraph, source: "executed", sha256: typeof executedPayload?.graphSha256 === "string" ? executedPayload.graphSha256 : null };
  }
  const submittedPayload = object(receipt.links?.["submitted-graph"]?.latestEvent?.payload);
  const submitted = object(submittedPayload?.graph) ?? object(submittedPayload?.candidateGraph);
  if (submitted) {
    const sha = submittedPayload?.graphSha256 ?? submittedPayload?.candidateGraphSha256;
    return { graph: submitted, source: "submitted", sha256: typeof sha === "string" ? sha : null };
  }
  return { graph: null, source: null, sha256: null };
}

export function benchNodes(graph: GraphLike): BenchNode[] {
  return Object.entries(graph)
    .flatMap(([id, raw]) => {
      const node = object(raw);
      if (!node || typeof node.class_type !== "string") return [];
      const inputs = object(node.inputs) ?? {};
      const literals: Record<string, JsonValue> = {};
      const links: Record<string, { node: string; slot: number }> = {};
      for (const [key, value] of Object.entries(inputs)) {
        if (isGraphLink(value)) links[key] = { node: value[0], slot: value[1] };
        else literals[key] = value as JsonValue;
      }
      const meta = object(node._meta);
      return [{
        id,
        classType: node.class_type,
        title: typeof meta?.title === "string" ? meta.title : null,
        literals: Object.freeze(literals),
        links: Object.freeze(links),
      }];
    })
    .sort((left, right) => left.id.localeCompare(right.id, "en", { numeric: true }));
}

/** A ManualSigmas string, parsed exactly; null when any entry is not a number. */
export function parseSigmaLadder(text: string): number[] | null {
  const parts = text.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
  if (parts.length < 2) return null;
  const values = parts.map((part) => (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(part) ? Number(part) : Number.NaN));
  return values.every((value) => Number.isFinite(value)) ? values : null;
}

function ladderFor(byId: ReadonlyMap<string, BenchNode>, sampler: BenchNode): BenchLadder {
  const link = sampler.links.sigmas;
  if (!link) return { kind: "unresolved", nodeId: null, classType: null, reason: "the sampler's sigmas input is not linked" };
  const source = byId.get(link.node);
  if (!source) return { kind: "unresolved", nodeId: link.node, classType: null, reason: `node ${link.node} is not in the graph` };
  if (source.classType === "ManualSigmas") {
    const text = source.literals.sigmas;
    const sigmas = typeof text === "string" ? parseSigmaLadder(text) : null;
    return sigmas && typeof text === "string"
      ? { kind: "literal", nodeId: source.id, classType: source.classType, sigmas: Object.freeze(sigmas), text }
      : { kind: "unresolved", nodeId: source.id, classType: source.classType, reason: "its sigmas are not a literal list of numbers" };
  }
  return { kind: "computed", nodeId: source.id, classType: source.classType, params: source.literals };
}

interface LatentPath {
  readonly after: string | null;
  readonly keyframe: BenchNode | null;
  readonly upsampler: BenchNode | null;
  readonly empty: BenchNode | null;
}

/**
 * Walk a sampler's latent back to where it starts: the first stage it meets
 * (then stop: that stage's own conditioning is not this one's), the image
 * conditioning, the latent upsampler and the empty latent on the way.
 */
function latentPath(byId: ReadonlyMap<string, BenchNode>, sampler: BenchNode, isStage: (node: BenchNode) => boolean): LatentPath {
  let after: string | null = null;
  let keyframe: BenchNode | null = null;
  let upsampler: BenchNode | null = null;
  let empty: BenchNode | null = null;
  const queue: string[] = [];
  const seen = new Set<string>([sampler.id]);
  const start = sampler.links.latent_image;
  if (start) queue.push(start.node);
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (!node) continue;
    if (isStage(node)) {
      after ??= node.id;
      continue;
    }
    if (!keyframe && /^LTXVImgToVideo/.test(node.classType)) keyframe = node;
    if (!upsampler && node.classType === "LTXVLatentUpsampler") upsampler = node;
    if (!empty && node.classType === "EmptyLTXVLatentVideo") empty = node;
    for (const input of LATENT_INPUTS) {
      const link = node.links[input];
      if (link) queue.push(link.node);
    }
  }
  return { after, keyframe, upsampler, empty };
}

function gridFromEmpty(graph: GraphLike, empty: BenchNode): BenchGrid | null {
  const inputs = object(object(graph[empty.id])?.inputs) ?? {};
  const width = evaluateGraphInput(graph, inputs.width);
  const height = evaluateGraphInput(graph, inputs.height);
  const length = evaluateGraphInput(graph, inputs.length);
  if (width === null || height === null || length === null || width < LATENT_DOWNSCALE || height < LATENT_DOWNSCALE || length < 1) return null;
  const w = Math.floor(width / LATENT_DOWNSCALE);
  const h = Math.floor(height / LATENT_DOWNSCALE);
  const latentFrames = labLatentFrames(length);
  return {
    width: w,
    height: h,
    latentFrames,
    positions: w * h * latentFrames,
    pixelWidth: w * LATENT_DOWNSCALE,
    pixelHeight: h * LATENT_DOWNSCALE,
    frames: length,
    source: "graph",
    detail: `${empty.classType} node ${empty.id}: ${width} x ${height}, ${length} frames, evaluated from the graph's own nodes`,
  };
}

function upsamplerFactor(node: BenchNode, byId: ReadonlyMap<string, BenchNode>): { modelName: string | null; factor: number | null } {
  const link = node.links.upscale_model;
  const loader = link ? byId.get(link.node) : undefined;
  const name = loader?.literals.model_name;
  const modelName = typeof name === "string" ? name : null;
  const match = modelName ? /(?:^|[-_])x(\d)(?:[-_.]|$)/i.exec(modelName) : null;
  return { modelName, factor: match ? Number(match[1]) : null };
}

function stageSeed(byId: ReadonlyMap<string, BenchNode>, graph: GraphLike, sampler: BenchNode): BenchStage["seed"] {
  const link = sampler.links.noise;
  const noise = link ? byId.get(link.node) : undefined;
  if (!noise) return null;
  const inputs = object(object(graph[noise.id])?.inputs) ?? {};
  const value = evaluateGraphInput(graph, inputs.noise_seed ?? inputs.seed);
  return value === null ? null : { nodeId: noise.id, value };
}

/** Build the bench model from a Generation Receipt. */
export function benchModelFromReceipt(receipt: GenerationReceiptProjection): BenchModel {
  const { graph, source, sha256 } = benchReceiptGraph(receipt);
  const bindingsPayload = object(receipt.links?.["declared-bindings"]?.latestEvent?.payload);
  const slots = Array.isArray(bindingsPayload?.slots) ? bindingsPayload!.slots as unknown[] : [];
  const bindings = slots.flatMap((raw) => {
    const slot = object(raw);
    return slot && typeof slot.name === "string" ? [{ slot: slot.name, value: (slot.expected ?? null) as JsonValue, path: slot.path }] : [];
  });
  const promptBinding = bindings.find((binding) => binding.slot === "prompt");
  const promptPath = Array.isArray(promptBinding?.path) ? promptBinding!.path as unknown[] : [];
  const prompt = {
    text: typeof promptBinding?.value === "string" ? promptBinding.value : null,
    nodeId: typeof promptPath[0] === "string" ? promptPath[0] : null,
  };
  const publicBindings = Object.freeze(bindings.map(({ slot, value }) => ({ slot, value })));
  if (!graph) {
    return { graphSource: null, graphSha256: null, nodes: [], stages: [], decode: null, save: null, createVideo: null, frames: null, prompt, bindings: publicBindings };
  }
  const nodes = benchNodes(graph);
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const isStage = (node: BenchNode) => Boolean(node.links.sigmas);
  const samplers = nodes.filter(isStage);
  const paths = new Map(samplers.map((sampler) => [sampler.id, latentPath(byId, sampler, isStage)]));

  /* Latent order: a stage after the stage its latent comes from; ties by node id. */
  const depth = (id: string, seen: Set<string> = new Set()): number => {
    const after = paths.get(id)?.after ?? null;
    if (!after || seen.has(after)) return 0;
    return 1 + depth(after, new Set(seen).add(id));
  };
  const ordered = [...samplers].sort((left, right) => depth(left.id) - depth(right.id) || left.id.localeCompare(right.id, "en", { numeric: true }));

  const stages: BenchStage[] = [];
  for (const [position, sampler] of ordered.entries()) {
    const path = paths.get(sampler.id)!;
    const ladder = ladderFor(byId, sampler);
    const samplerNode = sampler.links.sampler ? byId.get(sampler.links.sampler.node) : undefined;
    const guiderNode = sampler.links.guider ? byId.get(sampler.links.guider.node) : undefined;
    const keyframe = path.keyframe
      ? (() => {
          const strength = numeric(path.keyframe!.literals.strength);
          const bypass = path.keyframe!.literals.bypass === true;
          return { nodeId: path.keyframe!.id, strength, bypass, slab0Mask: bypass || strength === null ? null : 1 - strength };
        })()
      : null;
    const upsampler = path.upsampler ? { nodeId: path.upsampler.id, ...upsamplerFactor(path.upsampler, byId) } : null;
    let grid: BenchGrid | null = null;
    if (!path.after && path.empty) grid = gridFromEmpty(graph, path.empty);
    else if (path.after) {
      const previous = stages.find((stage) => stage.samplerNodeId === path.after)?.grid ?? null;
      if (previous && upsampler?.factor) {
        const factor = upsampler.factor;
        grid = {
          ...previous,
          width: previous.width * factor,
          height: previous.height * factor,
          positions: previous.width * factor * previous.height * factor * previous.latentFrames,
          pixelWidth: previous.pixelWidth * factor,
          pixelHeight: previous.pixelHeight * factor,
          source: "upsampled",
          detail: `stage ${stages.find((stage) => stage.samplerNodeId === path.after)?.index} grid x ${factor}, the factor the upsampler's model file names (${upsampler.modelName})`,
        };
      } else if (previous && !upsampler) {
        grid = { ...previous, detail: `the same latent as stage ${stages.find((stage) => stage.samplerNodeId === path.after)?.index}` };
      }
    }
    const samplerName = samplerNode?.literals.sampler_name;
    stages.push({
      index: position + 1,
      samplerNodeId: sampler.id,
      samplerClassType: sampler.classType,
      ladder,
      steps: ladder.kind === "literal" ? ladder.sigmas.length - 1 : ladder.kind === "computed" ? numeric(ladder.params.steps) : null,
      samplerName: typeof samplerName === "string" ? samplerName : null,
      seed: stageSeed(byId, graph, sampler),
      guider: guiderNode ? { nodeId: guiderNode.id, classType: guiderNode.classType, literals: guiderNode.literals } : null,
      keyframe,
      upsampler,
      after: path.after,
      grid,
    });
  }

  const decode = nodes.find((node) => /^VAEDecode/.test(node.classType)) ?? null;
  const save = nodes.find((node) => /^Save(Video|Image|Animated)/.test(node.classType)) ?? null;
  const create = nodes.find((node) => node.classType === "CreateVideo") ?? null;
  const createInputs = create ? object(object(graph[create.id])?.inputs) ?? {} : {};
  const firstGrid = stages[0]?.grid ?? null;
  return {
    graphSource: source,
    graphSha256: sha256,
    nodes,
    stages,
    decode,
    save,
    createVideo: create ? { nodeId: create.id, fps: evaluateGraphInput(graph, createInputs.fps), bitDepth: numeric(create.literals.bit_depth) } : null,
    frames: firstGrid?.frames ?? null,
    prompt,
    bindings: publicBindings,
  };
}
