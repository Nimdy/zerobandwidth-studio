"use client";
import { useState } from "react";
import { Button, PanelTitle } from "@/components/ui/primitives";
import { Modal } from "@/components/ui/overlay";
import type { TrainingRunSummary } from "@/components/rnd/lab/train/use-train-data";
/** Only this explicit click admits a child Run; no mount effect or implicit retry. */
export function ExtendTrainingSheet({ open, onClose, run, onExtended }: { open: boolean; onClose: () => void; run: TrainingRunSummary; onExtended: (runId: string) => Promise<void> }) {
  const [additional, setAdditional] = useState(""); const [pending, setPending] = useState(false); const [admitted, setAdmitted] = useState<string | null>(null); const [error, setError] = useState<string | null>(null);
  const checkpoints = Array.isArray(run.run.record.checkpoints) ? run.run.record.checkpoints as { file?: string; sha256?: string }[] : [];
  const final = checkpoints.find(row => row.file === "lora.safetensors"); const steps = Number(additional);
  const valid = /^\d+$/.test(additional) && Number.isSafeInteger(steps) && steps > 0 && steps <= 100_000 && run.status === "succeeded" && typeof final?.sha256 === "string";
  const attempts = Array.isArray(run.run.record.attempts) ? run.run.record.attempts as { timing?: { sPerStepMedian?: unknown } }[] : [];
  const observedRate = [...attempts].reverse().map(a => a.timing?.sPerStepMedian).find((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0);
  const extend = async () => {
    if (!valid || pending || admitted) return; setPending(true); setError(null);
    try {
      const response = await fetch(`/api/training/runs/${run.run.runId}/extend`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ additionalSteps: steps, expectedCheckpointSha256: final!.sha256 }) });
      const body = await response.json() as { error?: string; run?: { runId?: string } };
      if (!response.ok || !body.run?.runId) throw new Error(body.error ?? "Continuation was not admitted.");
      setAdmitted(body.run.runId); await onExtended(body.run.runId); onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setPending(false); }
  };
  return <Modal open={open} onClose={() => { if (!pending) onClose(); }} labelledBy="extend-training-title" className="max-w-lg">
    <div className="space-y-3 p-4">
      <PanelTitle as="h2" id="extend-training-title">Extend training · {run.run.subjectName}</PanelTitle>
      <p className="text-sm text-muted">Continue the final weights and optimizer in a new Run. The completed Run stays available. Its frozen pictures, captions, learning rate and preview plan carry forward.</p>
      <p className="text-meta text-muted">Random state and data order restart. This is not an exact replay of uninterrupted training. More steps may improve or overfit the subject; compare the new result before using it.</p>
      <label className="block text-sm">Additional steps<input className="mt-1 w-full rounded border border-line bg-bg p-2" type="number" min={1} max={100000} step={1} value={additional} disabled={pending} onChange={event => setAdditional(event.target.value)} /></label>
      {valid && <p className="text-meta text-muted">{run.run.recipe.steps} → {run.run.recipe.steps + steps} total steps · learning rate {run.run.recipe.learningRate}</p>}
      {valid && observedRate && <p className="text-meta text-muted">About {Math.ceil(steps * observedRate / 60)} {Math.ceil(steps * observedRate / 60) === 1 ? "minute" : "minutes"} of training steps at this Run’s measured median of {observedRate} seconds/step. Loading and previews add time; their continuation overhead is unmeasured.</p>}
      {admitted && <p role="status" className="text-sm">The child Run was queued. No second request will be sent from this sheet.</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex flex-wrap gap-2"><Button disabled={pending} onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid || pending || Boolean(admitted)} onClick={() => { void extend(); }}>{pending ? "Checking continuation…" : "Start additional training"}</Button></div>
    </div>
  </Modal>;
}
