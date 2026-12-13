import type { LabBench } from "@/lib/lab/viz/bench-types";
import type { BenchStage } from "@/lib/lab/viz/bench-model";
import { gibText } from "@/lib/lab/viz/bench-telemetry";
import type { LabProvenanceKind } from "@/lib/lab/viz/provenance";
import { stagePlan } from "@/lib/lab/viz/stage-plan";

/**
 * THE SPEC CARD AND ITS ONE COPYABLE BENCHMARK LINE (pure, client-safe).
 *
 * Built only from recorded fields. A field nothing recorded prints
 * `not recorded`, in the row and in the line, and is never inferred from a
 * neighbour: the precision is not read off a weights file's name, the fps is
 * not assumed to be 24, the memory is not estimated from the manifest. Each
 * row names the writer it came from, so a reader can check it.
 */

export const NOT_RECORDED = "not recorded";

export interface BenchSpecRow {
  readonly label: string;
  readonly value: string;
  readonly recorded: boolean;
  readonly provenance: LabProvenanceKind;
  readonly detail: string;
}

function thousands(value: number): string {
  return value.toLocaleString("en-US");
}

function stageText(stage: BenchStage): string {
  const ladder = stage.ladder;
  const steps = stage.steps === null ? `steps ${NOT_RECORDED}` : `${stage.steps} steps`;
  const sampler = stage.samplerName ?? `sampler ${NOT_RECORDED}`;
  const sigmas = ladder.kind === "literal"
    ? `σ ${ladder.sigmas[0]}→${ladder.sigmas[ladder.sigmas.length - 1]}`
    : ladder.kind === "computed"
      ? `σ computed in-graph by ${ladder.classType} (${NOT_RECORDED})`
      : `σ ${NOT_RECORDED}`;
  const grid = stage.grid
    ? `${stage.grid.width}x${stage.grid.height}x${stage.grid.latentFrames}=${thousands(stage.grid.positions)} pos`
    : "positions sized at run time";
  return `S${stage.index} ${steps} ${sampler} ${sigmas} ${grid}`;
}

function recorded(label: string, value: string | null, provenance: LabProvenanceKind, detail: string): BenchSpecRow {
  return { label, value: value ?? NOT_RECORDED, recorded: value !== null, provenance, detail };
}

/** The card's rows, in reading order. */
export function benchSpecRows(bench: LabBench): BenchSpecRow[] {
  const probe = bench.output?.probe ?? null;
  const engine = bench.telemetry.engine;
  const memory = bench.telemetry.memory;
  const rows: BenchSpecRow[] = [
    recorded("Run", `${bench.runId} · ${bench.mode} · ${bench.status}`, "run", "the Lab Run's row in lab_runs"),
    recorded("Package", bench.revisionId ?? bench.packageId, "receipt", "the receipt's workflow-package event"),
    recorded("Graph", bench.model.graphSha256 ? `${bench.model.graphSource} · sha256 ${bench.model.graphSha256}` : null, "receipt", "the executed graph ComfyUI reported, or the submitted one before it ran"),
    recorded("Output", probe ? `${probe.width}x${probe.height} · ${probe.frames} frames @ ${probe.fps} fps · ${probe.videoCodec} ${probe.pixelFormat ?? ""}`.trim() : null, "measurement", "ffmpeg read of the output file"),
    recorded("Output sha256", bench.output?.sha256 ?? null, "receipt", "the receipt's output artifact"),
  ];
  for (const stage of bench.model.stages) {
    rows.push(recorded(`Stage ${stage.index}`, stageText(stage), "receipt", `sampler node ${stage.samplerNodeId}; ladder ${stage.ladder.nodeId ?? NOT_RECORDED}${stage.grid ? `; ${stage.grid.detail}` : ""}`));
    if (stage.ladder.kind === "literal") rows.push(recorded(`Stage ${stage.index} σ`, stage.ladder.text, "receipt", `ManualSigmas node ${stage.ladder.nodeId}, by the sampler's sigmas link`));
    if (stage.ladder.kind === "computed") rows.push(recorded(`Stage ${stage.index} schedule`, `${stage.ladder.classType} ${JSON.stringify(stage.ladder.params)}`, "receipt", "parameters only: the σ values are computed inside the graph and were not recorded"));
    rows.push(recorded(`Stage ${stage.index} seed`, stage.seed ? `${stage.seed.value} (node ${stage.seed.nodeId})` : null, "receipt", "the executed graph's noise node"));
    if (stage.keyframe) {
      rows.push(recorded(
        `Stage ${stage.index} keyframe`,
        stage.keyframe.bypass ? "bypassed (no image lock)" : stage.keyframe.slab0Mask === null ? null : `strength ${stage.keyframe.strength} · slab 0 noise mask ${Number(stage.keyframe.slab0Mask.toFixed(4))}`,
        "receipt",
        `node ${stage.keyframe.nodeId}; mask = 1 - strength (comfy_extras/nodes_lt.py:174)`,
      ));
    }
    if (stage.upsampler) rows.push(recorded(`Stage ${stage.index} upsampler`, stage.upsampler.modelName, "receipt", `node ${stage.upsampler.nodeId}`));
  }
  const plan = stagePlan(bench);
  if (plan) {
    const grid = plan.grid;
    rows.push(recorded(
      "Latent drawn",
      `${grid.width}x${grid.height}x${grid.latentFrames} = ${thousands(grid.width * grid.height * grid.latentFrames)} positions${plan.parent ? ` (stage 1 ${plan.parent.width}x${plan.parent.height}x${grid.latentFrames} = ${thousands(plan.parentPositions!)}, split x${plan.parent.factor})` : ""}`,
      plan.gridSource === "receipt" ? "receipt" : "measurement",
      plan.gridSource === "receipt" ? "the last stage's grid, evaluated from the graph" : "the graph sizes its latent at run time: the output file's width and height over 32, its frames' latent count",
    ));
  }
  rows.push(recorded("Run seed", String(bench.runSeed), "run", "lab_runs.seed, what the Run was asked for (each stage's executed seed is the receipt's, above)"));
  if (bench.model.decode) {
    const literals = bench.model.decode.literals;
    const tiles = ["tile_size", "overlap", "temporal_size", "temporal_overlap"].filter((key) => key in literals).map((key) => `${key}=${String(literals[key])}`).join(" ");
    rows.push(recorded("Decode", `${bench.model.decode.classType}${tiles ? ` ${tiles}` : ""}`, "receipt", `node ${bench.model.decode.id}`));
  }
  rows.push(recorded("Weights", bench.manifest.totalBytes === null ? null : `${(bench.manifest.totalBytes / 1e9).toFixed(1)} GB in ${bench.manifest.artifacts.length} files`, "receipt", "the model manifest's byte lengths: the files, not what was resident"));
  rows.push(recorded("Manifest sha256", bench.manifest.sha256, "receipt", "the receipt's workflow-package event"));
  rows.push(recorded("ComfyUI", engine?.comfyuiVersion ?? null, "telemetry", "the Run's telemetry context (engine)"));
  rows.push(recorded("PyTorch", engine?.pytorchVersion ?? null, "telemetry", "the Run's telemetry context (engine)"));
  rows.push(recorded("Device", engine?.device ?? null, "telemetry", "the Run's telemetry context (engine)"));
  rows.push(recorded("ComfyUI argv", engine?.argv ?? null, "telemetry", "the Run's telemetry context (engine)"));
  rows.push(recorded("Memory policy", bench.memoryPolicy?.id ?? null, "run", "the policy the guardian read when the model loaded, as the worker settled it on the Run's result in lab_runs (not the receipt)"));
  rows.push(recorded("ComfyUI window", bench.receiptWindow ? `${(bench.receiptWindow.ms / 1000).toFixed(1)} s` : null, "receipt", "accepted to terminal, as the worker recorded them (polled once a second)"));
  rows.push(recorded("MemAvailable", memory?.preSubmitMemAvailableMb != null && memory.minMemAvailableMb != null
    ? `${gibText(memory.preSubmitMemAvailableMb)} at submit → ${gibText(memory.minMemAvailableMb)} lowest (drew ${gibText(memory.preSubmitMemAvailableMb - memory.minMemAvailableMb)}${memory.peaksAreBoxWide ? ", box-wide" : ""})`
    : null, "telemetry", "extremes only: /proc/meminfo at each status poll; when the lowest came was not recorded"));
  rows.push(recorded("SwapFree lowest", memory?.minSwapFreeMb != null ? gibText(memory.minSwapFreeMb) : null, "telemetry", "the lowest SwapFree any status poll saw"));
  rows.push(recorded("Load floor", bench.floors ? `${gibText(bench.floors.engineMinFreeBytes / 1_048_576)} (${bench.floors.engineRule}; this build)` : null, "code", bench.floors?.note ?? "the guardian's engine floor for this Run's load, as this build computes it"));
  rows.push(recorded("Host floor", bench.floors ? `${bench.floors.hostMinAvailableGb} GiB (${bench.floors.hostRule}; this build)` : null, "code", bench.floors?.note ?? "the guardian's host floor, as this build reads it"));
  return rows;
}

/** One line a developer can paste: the same fields, `not recorded` where nothing recorded one. */
export function benchLine(bench: LabBench): string {
  const probe = bench.output?.probe ?? null;
  const engine = bench.telemetry.engine;
  const memory = bench.telemetry.memory;
  const parts = [
    `ZeroBandwidth Lab ${bench.mode}`,
    bench.revisionId ?? bench.packageId,
    probe ? `${probe.width}x${probe.height} ${probe.frames}f@${probe.fps}` : `output ${NOT_RECORDED}`,
    ...bench.model.stages.map(stageText),
    `seeds run ${bench.runSeed}${bench.model.stages.map((stage) => ` S${stage.index} ${stage.seed ? stage.seed.value : NOT_RECORDED}`).join("")}`,
    `ComfyUI ${engine?.comfyuiVersion ?? NOT_RECORDED}`,
    `torch ${engine?.pytorchVersion ?? NOT_RECORDED}`,
    `device ${engine?.device ?? NOT_RECORDED}`,
    `policy ${bench.memoryPolicy?.id ?? NOT_RECORDED}`,
    `ComfyUI window ${bench.receiptWindow ? `${(bench.receiptWindow.ms / 1000).toFixed(1)} s` : NOT_RECORDED}`,
    memory?.preSubmitMemAvailableMb != null && memory.minMemAvailableMb != null
      ? `MemAvailable ${gibText(memory.preSubmitMemAvailableMb)}→${gibText(memory.minMemAvailableMb)} (drew ${gibText(memory.preSubmitMemAvailableMb - memory.minMemAvailableMb)}${memory.peaksAreBoxWide ? " box-wide" : ""})`
      : `MemAvailable ${NOT_RECORDED}`,
    `out sha256 ${bench.output?.sha256 ?? NOT_RECORDED}`,
  ];
  return parts.join(" · ");
}
