import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { sha256Hex } from "@/lib/comfy/template-parity";
import { createServerOwnedLtxReferenceChaosIntent } from "@/lib/projects/run-evidence";
import { createLtxReferenceJobSnapshot } from "@/lib/projects/ltx-reference-snapshot";
import { ltxReferenceOutputPrefix } from "@/lib/projects/ltx-reference-contract";

export const SHEET_PACKAGE = "ltx25-ingredients-reference-only";
export function sheetFixture(packageId = SHEET_PACKAGE, options = {}) {
  const runId = options.runId ?? "11111111-1111-4111-8111-111111111111";
  const identity = options.identity ?? { sha256: "a".repeat(64), byteLength: 1234 };
  const source = ref("reviewed-sheet.png", "sheets");
  const frozen = { filename: `ltx_reference_${runId}.png`, subfolder: "", type: "input" };
  const shot = { ...mkShot({ id: options.shotId ?? "sheet-shot", keyframe: null, prompt: "  The left subject steps into the place on the right.\n", width: 960, height: 544, fps: 24, durationSeconds: 5, ltxRenderBudgetId: "native", ltxPackageId: packageId }),
    ltxRenderBudgetId: "native", ltxPackageId: packageId, motionEngine: "ltx",
    ingredientsReferenceSheet: { version: 1, ref: source, ...identity, width: 960, height: 544 } };
  const project = mkProject([shot], { id: "sheet-project", slug: "sheet-project", ltxRenderBudgetId: "native" });
  const current = { workflowPackageId: packageId, runId, recordedAt: "2026-09-08T00:00:00.000Z", projectId: project.id, shotId: shot.id,
    prompt: shot.prompt, referenceImage: frozen.filename, seed: shot.seed, outputPrefix: ltxReferenceOutputPrefix(project, shot),
    frozenReferenceSha256: identity.sha256, frozenReferenceByteLength: identity.byteLength,
    promptAuthorship: { version: 1, projectId: project.id, shotId: shot.id, kind: "exact", state: "exact", currentPromptSha256: sha256Hex(shot.prompt) } };
  const evidence = createServerOwnedLtxReferenceChaosIntent({ current });
  const snapshot = createLtxReferenceJobSnapshot(project, shot, identity, frozen, evidence, { kind: "shot-reference-sheet" }, source);
  return { project, shot, source, frozen, identity, current, evidence, snapshot };
}

/** Reconstruct the catalog status frozen by completed September 8 receipts.
 * Graph bytes, hashes, slots and model declarations still come from the exact
 * registered source. This fixture never changes the live catalog or permits a
 * new preparation with its current retired status.
 */
export async function readHistoricalSheetSource() {
  const source = await readWorkflowCatalogSource(SHEET_PACKAGE);
  return { ...source, manifest: { ...source.manifest, operationalStatus: "sovereign" } };
}
