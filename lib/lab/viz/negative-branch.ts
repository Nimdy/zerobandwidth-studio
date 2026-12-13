import type { BenchModel, BenchNode } from "@/lib/lab/viz/bench-model";
import { evaluateGraphInput, type GraphLike } from "@/lib/lab/viz/graph-math";

/**
 * THE BRANCH THAT NEVER RAN (Visualize v2, Prism beat 1; pure, client-safe).
 *
 * Every house LTX clip binds the project's negative preset into a text
 * encoder (node 1008 in the two-stage graphs), wired through
 * `LTXVConditioning` to the `negative` input of BOTH `CFGGuider`s, and both
 * guiders run at cfg 1. ComfyUI's sampling function then drops the negative
 * before the model is called: `if math.isclose(cond_scale, 1.0) and
 * model_options.get("disable_cfg1_optimization", False) == False: uncond_ =
 * None` (comfy/samplers.py:610, ComfyUI 0.34.0). So the negative costs its
 * text encode and nothing else, and adds nothing to the take (MEASURED_REFERENCE
 * §8w/§8ar: filled against empty rendered pixel-identical).
 *
 * This module reads that accounting from the graph that ran, by link, never
 * by node id: for each stage, the guider its sampler links to, its cfg
 * (evaluated from the graph's own nodes), the text encoder its `negative`
 * input comes from (through conditioning nodes, following the output slot:
 * slot 0 is the positive, slot 1 the negative), and how many negative passes
 * that makes over the stage's steps. It says what it cannot see: a custom
 * node on the model path could set `disable_cfg1_optimization`, so the model
 * path is listed, and the ComfyUI 0.34.0 core classes known to set it are
 * named; a guider class other than `CFGGuider` has its own rules and gets no
 * count. The negative text itself is never returned, only its length: it is
 * the artist's preset.
 *
 * The encode time comes from the flight record: the span of the negative's
 * text encoder, which may hold a model load (the first encode loads the text
 * encoder); where the Run's seal holds a log-ring load line inside that span,
 * it says so, and otherwise it says that this is not recorded.
 */

/** ComfyUI 0.34.0 core classes that turn the cfg-1 shortcut off (grep of comfy/ and comfy_extras/, 2026-09-27). */
export const CFG1_SHORTCUT_OFF_MODEL_CLASSES: readonly string[] = Object.freeze(["SelfAttentionGuidance", "NAGuidance"]);
export const CFG1_SHORTCUT_OFF_SAMPLER = /(_cfg_pp$|^res_multistep_cfg_pp$|^gradient_estimation_cfg_pp$)/;
export const CFG1_SHORTCUT_SOURCE = "comfy/samplers.py:610 (ComfyUI 0.34.0): at cfg 1 the negative is set to None before the model is called, unless the model options carry disable_cfg1_optimization";

export interface NegativeBranchStage {
  readonly index: number;
  readonly samplerNodeId: string;
  readonly guider: { readonly nodeId: string; readonly classType: string; readonly cfg: number | null } | null;
  readonly steps: number | null;
  /** Negative (unconditional) forward passes the stage made; null when this cannot be said from the graph. */
  readonly negativePasses: number | null;
  readonly rule: string;
  /** The model path back from the guider, loader last: where a custom patch could hide. */
  readonly modelPath: readonly string[];
  readonly negative: {
    readonly encoderNodeId: string;
    readonly encoderClass: string;
    /** Characters in the bound negative text; null when the text is not a literal. Never the words. */
    readonly textChars: number | null;
    readonly via: readonly string[];
  } | null;
}

export interface NegativeBranchEncode {
  readonly nodeId: string;
  readonly classType: string;
  readonly durationMs: number | null;
  readonly cached: boolean;
  /** Where the span came from: the flight record's own label. */
  readonly source: string;
  /** A log-ring load line inside the span, when the seal holds one; "not recorded" when there is no seal log. */
  readonly load: { readonly kind: "held"; readonly line: string } | { readonly kind: "none-in-log" } | { readonly kind: "not recorded" };
}

export interface NegativeBranch {
  readonly stages: readonly NegativeBranchStage[];
  readonly totalSteps: number | null;
  /** Null when any stage's count is unknown. */
  readonly totalNegativePasses: number | null;
  /** The stages' negatives come from one encoder. */
  readonly sharedEncoder: boolean;
  readonly encode: NegativeBranchEncode | null;
  readonly source: string;
}

/** The minimal flight record this reads (the route's record, or null). */
export interface NegativeBranchFlight {
  readonly label: string;
  readonly t0: string | null;
  readonly projection: { readonly spans: readonly { readonly nodeId: string; readonly startMs: number; readonly endMs: number | null; readonly durationMs: number | null; readonly cached: boolean }[] };
  readonly seal?: { readonly log: readonly { readonly tMs: number; readonly kind: string; readonly line: string }[] } | null;
}

function graphOf(nodes: readonly BenchNode[]): GraphLike {
  const graph: Record<string, unknown> = {};
  for (const node of nodes) {
    const inputs: Record<string, unknown> = { ...node.literals };
    for (const [key, link] of Object.entries(node.links)) inputs[key] = [link.node, link.slot];
    graph[node.id] = { class_type: node.classType, inputs };
  }
  return graph;
}

/** Follow a conditioning link back to the text encoder that made it; `via` lists the nodes passed. */
function encoderFor(byId: ReadonlyMap<string, BenchNode>, start: { node: string; slot: number } | undefined): NegativeBranchStage["negative"] {
  const via: string[] = [];
  let at = start;
  for (let hops = 0; at && hops < 16; hops += 1) {
    const node = byId.get(at.node);
    if (!node) return null;
    if (/TextEncode/.test(node.classType)) {
      const text = node.literals.text;
      return { encoderNodeId: node.id, encoderClass: node.classType, textChars: typeof text === "string" ? [...text].length : null, via };
    }
    via.push(`${node.id} ${node.classType}`);
    if (node.links.positive && node.links.negative) at = at.slot === 1 ? node.links.negative : at.slot === 0 ? node.links.positive : undefined;
    else at = node.links.conditioning ?? node.links.negative;
  }
  return null;
}

function modelPath(byId: ReadonlyMap<string, BenchNode>, guider: BenchNode): string[] {
  const path: string[] = [];
  let at = guider.links.model;
  for (let hops = 0; at && hops < 32; hops += 1) {
    const node = byId.get(at.node);
    if (!node) break;
    path.push(node.classType);
    at = node.links.model;
  }
  return path;
}

function isOne(value: number): boolean {
  /* Python's math.isclose default: rel_tol 1e-9. */
  return Math.abs(value - 1) <= 1e-9 * Math.max(Math.abs(value), 1);
}

export function negativeBranchAccounting(model: BenchModel, flight: NegativeBranchFlight | null): NegativeBranch {
  const byId = new Map(model.nodes.map((node) => [node.id, node]));
  const graph = graphOf(model.nodes);
  const stages: NegativeBranchStage[] = model.stages.map((stage) => {
    const guiderNode = stage.guider ? byId.get(stage.guider.nodeId) ?? null : null;
    if (!guiderNode) {
      return { index: stage.index, samplerNodeId: stage.samplerNodeId, guider: null, steps: stage.steps, negativePasses: null, rule: "the sampler's guider is not in the graph", modelPath: [], negative: null };
    }
    const cfgInput = (graph[guiderNode.id] as { inputs: Record<string, unknown> }).inputs.cfg;
    const cfg = cfgInput === undefined ? null : evaluateGraphInput(graph, cfgInput);
    const path = modelPath(byId, guiderNode);
    const negative = encoderFor(byId, guiderNode.links.negative);
    const setters = path.filter((classType) => CFG1_SHORTCUT_OFF_MODEL_CLASSES.includes(classType));
    const samplerOff = stage.samplerName !== null && CFG1_SHORTCUT_OFF_SAMPLER.test(stage.samplerName);
    let negativePasses: number | null = null;
    let rule: string;
    if (guiderNode.classType !== "CFGGuider") {
      rule = `${guiderNode.classType} has its own guidance rules; its negative passes are not counted here`;
    } else if (cfg === null) {
      rule = "the guider's cfg could not be evaluated from the graph";
    } else if (!isOne(cfg)) {
      negativePasses = stage.steps;
      rule = `cfg ${cfg}: ComfyUI runs the negative beside the positive at every step`;
    } else if (setters.length > 0 || samplerOff) {
      negativePasses = stage.steps;
      rule = `cfg 1, but ${setters.length > 0 ? `${setters.join(", ")} on the model path` : `the sampler ${stage.samplerName}`} turns the cfg-1 shortcut off: the negative runs at every step`;
    } else {
      negativePasses = stage.steps === null ? null : 0;
      rule = `cfg 1: ComfyUI drops the negative before the model is called, every step (comfy/samplers.py:610, 0.34.0); none of its core classes that turn that off (${CFG1_SHORTCUT_OFF_MODEL_CLASSES.join(", ")}, a *_cfg_pp sampler) is on this stage's path, and a custom node that did would not show here`;
    }
    return {
      index: stage.index,
      samplerNodeId: stage.samplerNodeId,
      guider: { nodeId: guiderNode.id, classType: guiderNode.classType, cfg },
      steps: stage.steps,
      negativePasses,
      rule,
      modelPath: path,
      negative,
    };
  });

  const steps = stages.map((stage) => stage.steps);
  const totalSteps = steps.every((value): value is number => value !== null) && steps.length > 0 ? steps.reduce((sum, value) => sum + value, 0) : null;
  const passes = stages.map((stage) => stage.negativePasses);
  const totalNegativePasses = passes.every((value): value is number => value !== null) && passes.length > 0 ? passes.reduce((sum, value) => sum + value, 0) : null;
  const encoders = [...new Set(stages.map((stage) => stage.negative?.encoderNodeId).filter((id): id is string => Boolean(id)))];

  let encode: NegativeBranchEncode | null = null;
  if (encoders.length > 0) {
    const nodeId = encoders[0];
    const span = flight?.projection.spans.find((candidate) => candidate.nodeId === nodeId) ?? null;
    const t0 = flight?.t0 ? Date.parse(flight.t0) : null;
    let load: NegativeBranchEncode["load"] = { kind: "not recorded" };
    const log = flight?.seal?.log ?? null;
    if (span && log && t0 !== null && span.endMs !== null && !span.cached) {
      const from = t0 + span.startMs;
      const to = t0 + span.endMs;
      const inside = log.find((line) => (line.kind === "load-requested" || line.kind === "loaded") && line.tMs >= from && line.tMs <= to);
      load = inside ? { kind: "held", line: inside.line } : { kind: "none-in-log" };
    }
    encode = {
      nodeId,
      classType: byId.get(nodeId)?.classType ?? "unknown",
      durationMs: span ? span.durationMs : null,
      cached: span?.cached ?? false,
      source: span ? flight!.label : flight ? `${flight.label}: no span for node ${nodeId}` : "no flight record",
      load,
    };
  }
  return {
    stages,
    totalSteps,
    totalNegativePasses,
    sharedEncoder: encoders.length === 1 && stages.filter((stage) => stage.negative).length > 1,
    encode,
    source: `the ${model.graphSource ?? "unknown"} graph in the receipt, followed by link`,
  };
}
