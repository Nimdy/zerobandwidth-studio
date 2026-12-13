import "server-only";
import { comfyMemoryPolicyFromArgv } from "@/lib/lab/comfy-runtime-policy";

import { readTrainingRun } from "@/lib/training/training-run-store";
import { readAdapter } from "@/lib/adapters/adapter-store";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { readLabRun } from "@/lib/lab/lab-store";
import { readGenerationReceipt } from "@/lib/receipts/read";
import { labRecipeFromReceipt } from "@/lib/lab/lab-recipe";
import { compareLabRecipes } from "@/lib/lab/lab-compare";
import { listLabVerdictsForRun } from "@/lib/lab/lab-verdict-server";
import { labPackageBinding, labPackageHouseValues } from "@/lib/lab/lab-package-bindings";
import { labSlotRules, type LabSlotValue } from "@/lib/lab/lab-modes";
import { LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID, LTX25_LAB_T2V_ADAPTER_PACKAGE_ID } from "@/lib/comfy/ltx25-lab-adapter-packages";

/**
 * The two ordinary text-to-video adapter forks a Judge take may come from; research and instrumented graphs are evidence
 * only. New takes are prepared on the distilled fork alone (owner, 2026-11-13): it is where the Studio renders, and the
 * owner-accepted Bandwidth adapter of 2026-10-12 (959ae8d3, trained on the dev INT8) was judged there. The dev fork's
 * case rested on Bandwidth's distilled takes drawing a man, which was the missing pronoun (LTX_2_5_REFERENCE §6). Dev
 * takes made in the meantime stay listed; the dev fork stays selectable in the Lab's Text → Video.
 */
const ORDINARY_JUDGE_PACKAGES: readonly string[] = [LTX25_LAB_T2V_ADAPTER_PACKAGE_ID, LTX25_LAB_DEV_T2V_ADAPTER_PACKAGE_ID];
import { isControlledTrainingStrengthPair, trainingEvaluationTake, type TrainingEvaluation, type TrainingEvaluationTake } from "@/lib/training/training-evaluation";

/** Identity of a known recorded policy, with only its observation time excluded.
 * The complete original policy remains in each receipt-derived recipe. Unknown
 * or future shapes are not evidence that two executions used the same policy.
 */
function knownPolicyIdentity(value: unknown): { id: string; argv: string; source: "system-stats"; detail: null } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join("|") !== "argv|detail|id|observedAt|source"
    || row.source !== "system-stats" || row.detail !== null || typeof row.argv !== "string" || row.argv.length === 0
    || /[\u0000-\u001f\u007f]/.test(row.argv) || typeof row.observedAt !== "string") return null;
  const timestamp = Date.parse(row.observedAt);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== row.observedAt) return null;
  const parsed = comfyMemoryPolicyFromArgv(row.argv.split(/\s+/), row.observedAt);
  if (parsed.id === "unknown" || parsed.id !== row.id || parsed.argv !== row.argv) return null;
  return { id: parsed.id, argv: row.argv, source: "system-stats", detail: null };
}

/** A bounded read of existing receipts and judgments. Opening Judge never renders, scores or approves anything. */
export function readTrainingEvaluation(runId: string, checkpointSha?: string): TrainingEvaluation | null {
  const run = readTrainingRun(runId);
  if (!run) return null;
  const checkpointRows = Array.isArray(run.record.checkpoints) ? run.record.checkpoints as { sha256?: string }[] : [];
  const adapters = [...new Set(checkpointRows.map((entry) => entry.sha256).filter((sha): sha is string => typeof sha === "string"))]
    .flatMap((sha) => { const adapter = readAdapter(sha); return adapter?.provenance.trainingRunId === runId ? [adapter] : []; });
  const finalSha = Array.isArray(run.record.checkpoints) ? (run.record.checkpoints as { file?: string; sha256?: string }[]).find((entry) => entry.file === "lora.safetensors")?.sha256 : null;
  const selected = checkpointSha ? adapters.find((entry) => entry.sha256 === checkpointSha) : adapters.find((entry) => entry.sha256 === finalSha)
    ?? [...adapters].sort((a, b) => (b.provenance.checkpointStep ?? Number.MAX_SAFE_INTEGER) - (a.provenance.checkpointStep ?? Number.MAX_SAFE_INTEGER))[0];
  if (checkpointSha && !selected) throw new Error("This checkpoint does not belong to the selected training run.");
  const prompts = run.previewPlan?.cells ?? [];
  const shas = new Set(selected ? [selected.sha256] : []);
  const limits: string[] = ["Side-by-side review of completed Lab takes; trainer previews are not scored.", "No aggregate likeness score. A saved comparison is the artist's judgment of that pair.", "Matching words and seeds alone do not establish a controlled comparison; every pair is checked against both receipts."];
  const judgePackageId = LTX25_LAB_T2V_ADAPTER_PACKAGE_ID;
  limits.push("New takes are prepared on the distilled text-to-video fork, where the Studio renders. Takes made on the dev (guided) fork stay listed, and that fork stays in Text → Video for a deliberate comparison.");
  const execution = new Map<string, string>();
  const cells = prompts.map((cell) => {
    const rows = readExistingCockpitDb((db) => db.prepare(
      "SELECT lab.run_id AS id FROM lab_runs lab JOIN cockpit_jobs job ON job.id=lab.run_id WHERE lab.mode='t2v' AND lab.prompt=? AND job.status='succeeded' ORDER BY lab.created_at DESC LIMIT 200",
    ).all(cell.prompt)) as { id: string }[] | null;
    if (rows?.length === 200) limits.push(`Search for ${cell.label} is limited to its newest 200 completed takes.`);
    const takes: TrainingEvaluationTake[] = [];
    for (const { id } of rows ?? []) {
      const lab = readLabRun(id);
      if (!lab || lab.trashedAt || lab.purgedAt || !lab.output) continue;
      const receipt = readGenerationReceipt(id);
      const recipe = labRecipeFromReceipt(receipt, { comfyMemoryPolicy: lab.memoryPolicy });
      const found = trainingEvaluationTake(recipe, shas);
      if (found && recipe.prompt === cell.prompt && found.seed === cell.seed
        && recipe.outputs.some((output) => output.sha256 === lab.output?.sha256)) {
        takes.push(found);
        const payload = receipt.links["workflow-package"]?.latestEvent?.payload as Record<string, unknown> | undefined;
        const source = (payload?.resource as { sourceSnapshot?: Record<string, unknown> } | undefined)?.sourceSnapshot;
        const manifest = payload?.modelManifest as { manifestSha256?: unknown } | undefined;
        const policyIdentity = knownPolicyIdentity(lab.memoryPolicy);
        if (recipe.packageId !== null && ORDINARY_JUDGE_PACKAGES.includes(recipe.packageId) && source?.version === 1 && source.kind === "lab-run"
          && source.earlyFaceObservation === undefined && typeof manifest?.manifestSha256 === "string" && /^[a-f0-9]{64}$/.test(manifest.manifestSha256) && policyIdentity) {
          execution.set(id, stableJsonSha256({ manifest: manifest.manifestSha256, memoryPolicy: policyIdentity, sourceVersion: 1 }));
        }
      }
    }
    // A preparation reuses this checkpoint's actual ordinary two-stage recipe when available.
    // Research/instrumented graphs are shown as evidence but never silently converted to ordinary ones.
    const source = takes.find((take) => take.recipe.packageId === judgePackageId) ?? null;
    const target = labPackageBinding("t2v", judgePackageId);
    let prepare: TrainingEvaluation["cells"][number]["prepare"] = null;
    let preparationRefusal: string | null = null;
    if (!selected) preparationRefusal = "No registered checkpoint for this run yet.";
    else if (!["candidate", "available"].includes(selected.state)) preparationRefusal = `This checkpoint is ${selected.state}; it cannot start new takes.`;
    else if ("refusal" in target) preparationRefusal = target.refusal;
    else if (source && source.recipe.revisionId !== target.binding.revisionId) preparationRefusal = "The recorded package revision has changed; inspect its receipt before making a new comparison.";
    else {
      const rules = labSlotRules("t2v", { declaredSlotIds: target.binding.declaredSlots.map((slot) => slot.id), engineId: target.binding.engine.id });
      const house = labPackageHouseValues("t2v", target.binding.packageId);
      const slotValues: Record<string, LabSlotValue> = {};
      if (source && typeof source.recipe.bindings.find((binding) => binding.slot === "negativePrompt")?.value !== "string") preparationRefusal = "The recorded take has no readable negative prompt binding; open its receipt before preparing a comparison.";
      for (const rule of rules) {
        if (rule.group === "subject") continue;
        const saved = source?.recipe.bindings.find((binding) => binding.slot === rule.id)?.value;
        if (source && typeof saved !== "number" && typeof saved !== "string") preparationRefusal = `The recorded take has no readable ${rule.id} binding; open its receipt before preparing a comparison.`;
        const value = source ? saved : house[rule.id] ?? rule.default;
        if (typeof value === "number" || typeof value === "string") slotValues[rule.id] = value;
      }
      if (!preparationRefusal) prepare = {
        packageId: target.binding.packageId, expectedRevision: target.binding.revisionId, prompt: cell.prompt,
        negativePrompt: String(source?.recipe.bindings.find((binding) => binding.slot === "negativePrompt")?.value ?? "") || null,
        seed: cell.seed, slotValues, sourceRunId: source?.runId ?? null,
      };
    }
    return { index: cell.index, label: cell.label, prompt: cell.prompt, seed: cell.seed, takes, prepare, preparationRefusal };
  });
  const pairs: TrainingEvaluation["pairs"][number][] = [];
  for (const cell of cells) {
    // Keep the page and export bounded; older takes remain available in Runs and their receipts.
    if (cell.takes.length > 12) limits.push(`Pair counts for ${cell.label} cover the newest 12 matching takes; completed-take counts include every match in the bounded search.`);
    const takes = cell.takes.slice(0, 12);
    for (let a = 0; a < takes.length; a += 1) for (let b = a + 1; b < takes.length; b += 1) {
      const left = takes[a], right = takes[b];
      const comparison = compareLabRecipes(left.recipe, right.recipe);
      const sameExecution = Boolean(execution.get(left.runId) && execution.get(left.runId) === execution.get(right.runId));
      const controlledStrength = sameExecution && isControlledTrainingStrengthPair(comparison);
      pairs.push({ a: left.runId, b: right.runId, comparison, controlledStrength, scope: controlledStrength
        ? "Same ordinary package, model manifest and recorded memory policy; only strength differs. This does not certify rendering determinism or likeness."
        : "Graph comparison only; a controlled strength comparison with matching recorded execution is not established." });
    }
  }
  const takeIds = new Set(cells.flatMap((cell) => cell.takes.map((take) => take.runId)));
  const judgments = [...new Map([...takeIds].flatMap((id) => listLabVerdictsForRun(id))
    .filter((verdict) => takeIds.has(verdict.runA) && takeIds.has(verdict.runB)).map((verdict) => [verdict.verdictId, verdict])).values()];
  return {
    version: 1, runId,
    checkpoint: selected ? { sha256: selected.sha256, step: selected.provenance.checkpointStep, state: selected.state } : null,
    cells, pairs, judgments,
    coverage: {
      completedTakes: takeIds.size, distinctSeeds: new Set(cells.flatMap((cell) => cell.takes.map((take) => take.seed))).size,
      controlledStrengthPairs: pairs.filter((pair) => pair.controlledStrength).length,
      judgedPairs: new Set(judgments.map((verdict) => [verdict.runA, verdict.runB].sort().join(":"))).size,
    },
    limits: [...new Set(limits)],
  };
}
