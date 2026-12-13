import type { LabRecipe } from "@/lib/lab/lab-recipe";
import type { LabRecipeComparison } from "@/lib/lab/lab-compare";
import type { LabVerdictRecord } from "@/lib/lab/lab-verdicts";
import type { LabSlotValue } from "@/lib/lab/lab-modes";
import { adapterShaFromLoraName } from "@/lib/adapters/adapter-registry";

/** Completed Lab takes, separate from the trainer's sampler previews. No quality is inferred from loss. */
export interface TrainingEvaluationTake {
  readonly runId: string;
  readonly createdAt: string;
  readonly adapterSha256: string;
  readonly strength: number;
  readonly seed: number;
  readonly recipe: LabRecipe;
}

export interface TrainingEvaluation {
  readonly version: 1;
  readonly runId: string;
  readonly checkpoint: { readonly sha256: string; readonly step: number | null; readonly state: string } | null;
  readonly cells: readonly {
    readonly index: number;
    readonly label: string;
    readonly prompt: string;
    readonly seed: number;
    readonly takes: readonly TrainingEvaluationTake[];
    readonly prepare: {
      readonly packageId: string;
      readonly expectedRevision: string;
      readonly prompt: string;
      readonly negativePrompt: string | null;
      readonly seed: number;
      readonly slotValues: Readonly<Record<string, LabSlotValue>>;
      readonly sourceRunId: string | null;
    } | null;
    readonly preparationRefusal: string | null;
  }[];
  readonly pairs: readonly { readonly a: string; readonly b: string; readonly comparison: LabRecipeComparison; readonly controlledStrength: boolean; readonly scope: string }[];
  readonly judgments: readonly LabVerdictRecord[];
  readonly coverage: { readonly completedTakes: number; readonly distinctSeeds: number; readonly controlledStrengthPairs: number; readonly judgedPairs: number };
  readonly limits: readonly string[];
}

/** A candidate is credited only when the EXECUTED graph agrees with its receipt's bound fields. */
export function trainingEvaluationTake(recipe: LabRecipe, checkpointShas: ReadonlySet<string>): TrainingEvaluationTake | null {
  if (!recipe.available || recipe.status !== "succeeded" || recipe.graphSource !== "executed" || !recipe.outputs.length) return null;
  const bound = (name: string) => recipe.bindings.find((binding) => binding.slot === name);
  const fields = recipe.bindings.map((binding) => binding.slot);
  if (new Set(fields).size !== fields.length || ["prompt", "seed", "adapter", "adapterStrength"].some((field) => !fields.includes(field))) return null;
  const facts = [...recipe.weights, ...recipe.sampling, ...recipe.conditioning, ...recipe.output, ...recipe.other];
  for (const field of fields) {
    const binding = bound(field);
    const path = binding?.path;
    if (!binding || !path || path.length !== 3 || path[1] !== "inputs") return null;
    if (facts.find((fact) => fact.nodeId === path[0])?.literals[String(path[2])] !== binding.value) return null;
  }
  const adapter = bound("adapter")?.value;
  const sha = typeof adapter === "string" ? adapterShaFromLoraName(adapter) : null;
  const seed = bound("seed")?.value;
  const strength = bound("adapterStrength")?.value;
  if (recipe.prompt !== bound("prompt")?.value || !sha || !checkpointShas.has(sha) || typeof seed !== "number" || !Number.isInteger(seed)
    || typeof strength !== "number" || !Number.isFinite(strength) || strength < 0 || strength > 2) return null;
  return { runId: recipe.runId, createdAt: recipe.createdAt ?? "", adapterSha256: sha, strength, seed, recipe };
}

/** Only same-graph, one-strength differences count as controlled strength evidence. */
export function isControlledTrainingStrengthPair(comparison: LabRecipeComparison): boolean {
  return comparison.verdict === "controlled" && comparison.differences.filter((entry) => entry.counted).length === 1
    && comparison.differences.find((entry) => entry.counted)?.knob === "slot:adapterStrength";
}
