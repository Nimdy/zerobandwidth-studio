import "server-only";
import { readTrainingRunView } from "@/lib/training/training-job-server";
import { readTrainingEvaluation } from "@/lib/training/training-evaluation-server";
import { readAdapter } from "@/lib/adapters/adapter-store";
import { projectTrainingReport } from "@/lib/training/training-report";

/** Reads exact checkpoint IDs, avoiding the registry list's global 200-row window. No trainer, model or audit execution. */
export function readTrainingReport(runId: string) {
  const view = readTrainingRunView(runId);
  if (!view) return null;
  const checkpoints = Array.isArray(view.run.record.checkpoints) ? view.run.record.checkpoints : [];
  const hashes = [...new Set(checkpoints.flatMap((value: unknown) => {
    const hash = value && typeof value === "object" && "sha256" in value ? value.sha256 : null;
    return typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash) ? [hash] : [];
  }))];
  const adapters = hashes.flatMap((hash) => { const adapter = readAdapter(hash); return adapter ? [adapter] : []; });
  return projectTrainingReport(view.run, adapters, view.attempts, readTrainingEvaluation(runId));
}
